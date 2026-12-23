import timers from 'node:timers/promises';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { buildFingerprint } from '../../lib/shared/build-cache.ts';
import { cachedGlideSource, withGlideSourceCache } from '../../lib/glide/glide-download.ts';
import { downloadGlideCover, GlideElevationDownloader, glideNativeWindow, type CoverService } from '../../lib/glide/glide-raster-download.ts';
import { discoverGlideCanopy, downloadGlideCanopy } from '../../lib/glide/glide-canopy.ts';
import { discoverGlideShrub, downloadGlideShrub } from '../../lib/glide/glide-shrub.ts';
import { GlideFineCoverDownloader } from '../../lib/glide/glide-fine-cover.ts';
import { createDefaultGlideSources } from '../../lib/glide/glide-defaults.ts';
import { terrainCommand } from '../../lib/terrain/terrain-raster.ts';
import { expandBounds, GLIDE_RULES, type Bounds } from '../../lib/glide/glide-model.ts';
import { GdalPool } from '../../lib/shared/gdal.ts';
import { downloadFile, DownloadHttpError } from '../../lib/shared/http-download.ts';

let hasGdal = true;
try {
    execFileSync('ogr2ogr', ['--version'], { stdio: 'ignore' });
    execFileSync('gdal_create', ['--version'], { stdio: 'ignore' });
} catch { hasGdal = false; }
const gdal = { skip: hasGdal ? false : 'Requires GDAL' };
async function temporaryCache(t: TestContext) {
    const cache = await fs.mkdtemp(path.join(os.tmpdir(), 'glide-acquire-'));
    t.after(() => fs.rm(cache, { recursive: true, force: true }));
    return cache;
}

const service: CoverService = { endpoint: 'https://example.test/wcs', coverage: 'landcover',
    time: '2025-01-01T00:00:00.000Z', revision: 'fixture', srs: 'EPSG:5070',
    origin: [-2415570, 3314790], spacing: [30, -30], extent: [-2415585, 164805, 2384415, 3314805] };
const bounds: Bounds = [-98, 26, -97.995, 26.005];
const description = `<CoverageDescription xmlns="http://www.opengis.net/wcs" xmlns:gml="http://www.opengis.net/gml">
    <CoverageOffering><name>cover</name><domainSet><spatialDomain><gml:RectifiedGrid srsName="EPSG:5070">
    <gml:limits><gml:GridEnvelope><gml:low>0 0</gml:low><gml:high>159999 104999</gml:high></gml:GridEnvelope></gml:limits>
    <gml:origin><gml:pos>-2415570 3314790</gml:pos></gml:origin><gml:offsetVector>30 0</gml:offsetVector>
    <gml:offsetVector>0 -30</gml:offsetVector></gml:RectifiedGrid></spatialDomain><temporalDomain>
    <gml:timePosition>2025-01-01T00:00:00.000Z</gml:timePosition></temporalDomain></domainSet></CoverageOffering></CoverageDescription>`;

async function raster(directory: string, window: Bounds, code = 81, srs = 'EPSG:5070', type = 'Byte', noData = 255): Promise<Buffer> {
    const file = path.join(directory, 'fixture.tif');
    await terrainCommand('gdal_create', ['-q', '-of', 'GTiff', '-ot', type, '-burn', String(code), '-a_nodata', String(noData),
        '-outsize', String((window[2] - window[0]) / 30), String((window[3] - window[1]) / 30),
        '-a_ullr', String(window[0]), String(window[3]), String(window[2]), String(window[1]), '-a_srs', srs, file]);
    return fs.readFile(file);
}

test('offshore regions outside the published grid make no GetCoverage request or assessed coverage',
    gdal, async t => {
        const cache = await temporaryCache(t);
        const requests: string[] = [];
        t.mock.method(globalThis, 'fetch', async (url: string) => {
            requests.push(url);
            assert.equal(new URL(url).searchParams.get('request'), 'DescribeCoverage');
            return new Response(description);
        });
        const messages: string[] = [];
        const provider = await createDefaultGlideSources(cache, { concurrency: 2, log: message => messages.push(message) });
        t.after(() => provider.close());
        const area = { id: 'conus-w125-n32', bounds: [-125, 32, -124, 33] as Bounds,
            coverageBounds: [-125.2, 31.8, -123.8, 33.2] as Bounds };
        const results = await Promise.all([provider.load(area, 0, 2), provider.load({ ...area, id: 'second' }, 1, 2)]);
        assert.deepEqual(results, [undefined, undefined]);
        assert.equal(requests.length, 2);
        assert.ok(messages.some(message => message.includes('outside published MRLC landcover grid; left unassessed')));
    });

test('automatic cover rejection resumes from its receipt without rebuilding masks or acquiring DEM/hazards',
    gdal, async t => {
        const output = await temporaryCache(t);
        const pool = await GdalPool.create(1);
        t.after(() => pool.close());
        await pool.run(async () => {
            const window = await glideNativeWindow(expandBounds(bounds, GLIDE_RULES.analysisHaloM + 100), service, output);
            const bytes = await raster(output, window, 11);
            let downloads = 0;
            t.mock.method(globalThis, 'fetch', async (url: string) => {
                const request = new URL(url).searchParams.get('request');
                if (request === 'DescribeCoverage') return new Response(description);
                assert.equal(request, 'GetCoverage', 'Rejected cover must not acquire other source families');
                downloads++;
                return new Response(Uint8Array.from(bytes));
            });
            const provider = await createDefaultGlideSources(output, { log: () => {} });
            t.after(() => provider.close());
            const area = { id: 'fixture', bounds, coverageBounds: expandBounds(bounds, GLIDE_RULES.inventoryHaloM + 10) };
            const first = await provider.load(area, 0, 1);
            assert.equal(first && 'screenedOut' in first && first.screenedOut, 'cover');
            const automatic = path.join(output, 'glide-cache', 'automatic');
            const masks: string[] = [];
            for (const file of await fs.readdir(automatic)) if (file.endsWith('.tif.json')) {
                const asset = JSON.parse(await fs.readFile(path.join(automatic, file), 'utf8'));
                if (asset.name === 'landcover eligibility mask') masks.push(asset.file);
            }
            assert.equal(masks.length, 1);
            await fs.rm(masks[0]);
            assert.deepEqual(await provider.load(area, 0, 1), first);
            await assert.rejects(fs.stat(masks[0]), { code: 'ENOENT' });
            assert.equal(downloads, 1);
        });
    });

test('concurrent source builds share work and failures, then permit a clean retry and explicit refresh', async t => {
    const cache = await temporaryCache(t);
    const description = { name: 'Fixture', date: '2026-01-01', attribution: 'Fixture' };
    let calls = 0;
    const failing = async (file: string) => {
        calls++;
        await fs.writeFile(file, 'partial');
        throw new Error('Fixture interrupted download');
    };
    const failed = await Promise.allSettled(Array.from({ length: 4 }, () =>
        cachedGlideSource(cache, { fixture: 1 }, description, 'tif', failing)));
    assert.equal(calls, 1);
    for (const result of failed) {
        assert.equal(result.status, 'rejected');
        if (result.status === 'rejected') assert.match(result.reason.message, /Fixture interrupted download/);
    }
    assert.deepEqual(await fs.readdir(path.join(cache, 'automatic')), []);
    const build = async (file: string) => { calls++; await fs.writeFile(file, `snapshot-${calls}`); };
    const recovered = await Promise.all(Array.from({ length: 4 }, () =>
        cachedGlideSource(cache, { fixture: 1 }, description, 'tif', build)));
    assert.equal(calls, 2);
    for (const asset of recovered) assert.deepEqual(asset, recovered[0]);
    const [cached, refreshed, alsoRefreshed] = await Promise.all([
        cachedGlideSource(cache, { fixture: 1 }, description, 'tif', build),
        cachedGlideSource(cache, { fixture: 1 }, description, 'tif', build, true),
        cachedGlideSource(cache, { fixture: 1 }, description, 'tif', build, true)
    ]);
    assert.equal(calls, 3);
    assert.equal(cached.sha256, recovered[0].sha256);
    assert.notEqual(refreshed.sha256, cached.sha256);
    assert.deepEqual(refreshed, alsoRefreshed);
});

test('per-build verification reuse detects same-size edits, deletion, and explicit refresh', async t => {
    const cache = await temporaryCache(t);
    await withGlideSourceCache(async () => {
        let builds = 0;
        const load = (refresh = false) => cachedGlideSource(cache, { fixture: 'verification' },
            { name: 'Fixture', date: '2026-01-01', attribution: 'Fixture' }, 'tif',
            async file => { await fs.writeFile(file, `valid${++builds}`); }, refresh);
        const first = await load();
        await load(); await load();
        assert.equal(builds, 1);
        const stat = await fs.stat(first.file);
        await fs.writeFile(first.file, 'broken');
        await fs.utimes(first.file, stat.atime, stat.mtime);
        const repaired = await load();
        assert.equal(builds, 2, 'same length and restored mtime cannot hide changed content');
        assert.notEqual(repaired.sha256, first.sha256);
        await fs.rm(first.file);
        await load();
        assert.equal(builds, 3);
        await load(true);
        assert.equal(builds, 4);
    });
});

function recordRetryDelays(t: TestContext) {
    const delays: number[] = [];
    t.mock.method(timers, 'setTimeout', async (ms: number) => { delays.push(ms); });
    return delays;
}

test('boundary cover windows clip to the original pixel grid and retry HTTP-200 XML before accepting a TIFF',
    gdal, async t => {
        const cache = await temporaryCache(t);
        const window = await glideNativeWindow(bounds, service, cache);
        const clipped: Bounds = [window[0] + 60, window[1], window[2], window[3]];
        const bytes = await raster(cache, clipped);
        const delays = recordRetryDelays(t);
        const edge = { ...service, extent: [clipped[0], service.extent[1], service.extent[2], service.extent[3]] as Bounds };
        let attempts = 0;
        t.mock.method(globalThis, 'fetch', async (url: string) => {
            const query = new URL(url).searchParams;
            assert.equal(query.get('bbox'), clipped.join(','));
            assert.equal(query.get('resx'), '30');
            return ++attempts === 1 ? new Response('<ServiceExceptionReport><ServiceException>Temporary reader failure</ServiceException></ServiceExceptionReport>')
                : new Response(Uint8Array.from(bytes));
        });
        const asset = await downloadGlideCover('landcover', edge, bounds, cache);
        assert.ok(asset);
        assert.deepEqual(delays, [500]);
        assert.equal(attempts, 2);
        assert.deepEqual(await fs.readFile(asset.file), bytes);
        assert.equal(await downloadGlideCover('landcover', edge, bounds, cache).then(value => value?.sha256), asset.sha256);
        assert.equal(attempts, 2, 'verified source is reused');
    });

test('in-bounds service exceptions remain failures after bounded retries and leave no reusable source',
    gdal, async t => {
        const cache = await temporaryCache(t);
        let attempts = 0;
        const delays = recordRetryDelays(t);
        t.mock.method(globalThis, 'fetch', async () => {
            attempts++;
            return new Response('<ServiceExceptionReport><ServiceException>No raster data found in the request</ServiceException></ServiceExceptionReport>');
        });
        await assert.rejects(downloadGlideCover('landcover', service, bounds, cache), /MRLC landcover returned a non-TIFF response: No raster data found/);
        assert.deepEqual(delays, [500, 1000]);
        assert.equal(attempts, 3);
        assert.ok((await fs.readdir(path.join(cache, 'automatic'))).every(name => !name.endsWith('.tif') && !name.endsWith('.tif.json')));
    });

test('MRLC retries a temporary 404 for the same URL and caches only the validated raster',
    gdal, async t => {
        const cache = await temporaryCache(t);
        const window = await glideNativeWindow(bounds, service, cache), bytes = await raster(cache, window);
        const urls: string[] = [];
        const delays = recordRetryDelays(t);
        t.mock.method(globalThis, 'fetch', async (url: string) => {
            urls.push(url);
            return urls.length === 1 ? new Response('Temporary coverage failure', { status: 404 }) :
                new Response(Uint8Array.from(bytes));
        });
        const result = await downloadGlideCover('landcover', service, bounds, cache);
        assert.ok(result);
        assert.deepEqual(delays, [5000]);
        assert.equal(urls.length, 2);
        assert.equal(urls[0], urls[1], 'retry keeps the exact source window and date');
        assert.deepEqual(await fs.readFile(result.file), bytes);
        assert.equal((await downloadGlideCover('landcover', service, bounds, cache))?.sha256, result.sha256);
        assert.equal(urls.length, 2, 'restart reuses the successful verified download');
    });

test('MRLC persistent 404 stops after three attempts without a reusable source',
    gdal, async t => {
        const cache = await temporaryCache(t);
        let attempts = 0;
        const delays = recordRetryDelays(t);
        t.mock.method(globalThis, 'fetch', async () => { attempts++; return new Response('Not found', { status: 404 }); });
        await assert.rejects(downloadGlideCover('shrubHeight', service, bounds, cache), error => {
            assert.ok(error instanceof DownloadHttpError);
            assert.equal(error.status, 404);
            return true;
        });
        assert.deepEqual(delays, [5000, 10000]);
        assert.equal(attempts, 3);
        assert.ok((await fs.readdir(path.join(cache, 'automatic'))).every(name => !name.endsWith('.tif') && !name.endsWith('.tif.json')));
    });

test('ordinary file 404 retains fail-fast and explicit skip behavior', async t => {
    const cache = await temporaryCache(t);
    let attempts = 0;
    const options = { userAgent: 'fixture', logger: { log() {}, warn() {} },
        fetch: (async () => { attempts++; return new Response('Not found', { status: 404 }); }) as typeof fetch };
    const url = 'https://example.test/missing.tif', file = path.join(cache, 'missing.tif');
    await assert.rejects(downloadFile(url, file, options), error => {
        assert.ok(error instanceof DownloadHttpError); assert.equal(error.status, 404); assert.equal(error.url, url); return true;
    });
    assert.equal(attempts, 1);
    assert.deepEqual(await downloadFile(url, file, { ...options, skipNotFound: true }), { available: false });
    assert.equal(attempts, 2);
});

test('adding grid bounds preserves source identity and reuses existing larger-window checkpoints',
    gdal, async t => {
        const cache = await temporaryCache(t);
        const previousBounds: Bounds = [-98.01, 25.99, -97.98, 26.02];
        const window = await glideNativeWindow(previousBounds, service, cache);
        const bytes = await raster(cache, window);
        const { extent: _extent, ...legacyService } = service;
        const inputs = { builder: 1, service: legacyService, window };
        const old = await cachedGlideSource(cache, inputs, { name: 'legacy cover', date: '2025-01-01', attribution: 'Fixture' },
            'tif', file => fs.writeFile(file, bytes));
        t.mock.method(globalThis, 'fetch', async () => { assert.fail('A matching old source must not be downloaded again'); });
        const reused = await downloadGlideCover('landcover', service, bounds, cache, false, previousBounds);
        assert.equal(reused?.file, old.file);
        assert.equal(path.basename(reused!.file), `${buildFingerprint(inputs)}.tif`);
        assert.equal((await downloadGlideCover('landcover', service, previousBounds, cache))?.file, old.file);
    });

test('Science TCC locks the selected annual raster and rejects a shifted export', gdal, async t => {
    const cache = await temporaryCache(t);
    let shift = 0;
    t.mock.method(globalThis, 'fetch', async (href: string) => {
        const { pathname, searchParams } = new URL(href);
        if (pathname.endsWith('/query')) return Response.json({ features: [{ attributes: {
            objectid: 123, name: 'Science_TCC_CONUS_2025', beginyear: 2025, endyear: 2025, category: 1 } }] });
        if (pathname.endsWith('/123/info')) return Response.json({ pixelSizeX: 30, pixelSizeY: 30,
            bandCount: 1, pixelType: 'U16', extent: { xmin: -3000000, ymin: -3000000, xmax: 3000000,
                ymax: 3000000, spatialReference: { wkid: 102008 } } });
        assert.deepEqual(JSON.parse(searchParams.get('mosaicRule')!).lockRasterIds, [123]);
        assert.equal(searchParams.get('interpolation'), 'RSP_NearestNeighbor');
        const [w, s, e, n] = searchParams.get('bbox')!.split(',').map(Number);
        const bytes = await raster(cache, [w + shift, s, e + shift, n], 5, 'ESRI:102008', 'UInt16');
        return new Response(Uint8Array.from(bytes));
    });
    const service = await discoverGlideCanopy();
    const [first] = await downloadGlideCanopy(service, bounds, cache);
    shift = 15;
    await assert.rejects(downloadGlideCanopy(service, bounds, cache, true), /alignment/);
    assert.deepEqual(await downloadGlideCanopy(service, bounds, cache), [first]);
});

test('token-only USFS catalog uses a version-locked Science archive and never substitutes processed canopy', gdal, async t => {
    const cache = await temporaryCache(t);
    let code = 499, etag = '"v1"', listing = 'docs/v2025-6/science_tcc_conus_2025_v2025-6_wgs84.zip';
    t.mock.method(globalThis, 'fetch', async (href: string, init?: RequestInit) => {
        if (href.includes('/query?')) return Response.json({ error: { code } });
        if (href.endsWith('index.php')) return new Response(listing);
        assert.equal(init?.method, 'HEAD');
        return new Response(null, { headers: { 'accept-ranges': 'bytes', etag } });
    });
    const service = await discoverGlideCanopy();
    let downloads = 0;
    const read = async (command: string, args: string[]) => {
        assert.equal(command, 'gdal_translate');
        assert.equal(JSON.parse(args[args.indexOf('GDAL_HTTP_HEADERS') + 1]), `If-Match: ${etag}`);
        assert.match(args.at(-2)!, /science_tcc_conus_wgs84_v2025-6_20250101_20251231\.tif$/);
        const [w, n, e, s] = args.slice(args.indexOf('-projwin') + 1).map(Number);
        // Match the published GeoTIFF, including its explicit base CRS authority.
        const crs = 'PROJCS["Albers",GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],' +
            'PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433],AUTHORITY["EPSG","4326"]],' +
            'PROJECTION["Albers_Conic_Equal_Area"],PARAMETER["latitude_of_center",23],PARAMETER["longitude_of_center",-96],' +
            'PARAMETER["standard_parallel_1",29.5],PARAMETER["standard_parallel_2",45.5],UNIT["metre",1]]';
        await fs.writeFile(args.at(-1)!, await raster(cache, [w, s, e, n], 2, crs));
        downloads++;
        return '';
    };
    const [first] = await downloadGlideCanopy(service, bounds, cache, false, read);
    assert.deepEqual(await downloadGlideCanopy(service, bounds, cache, false, read), [first]);
    assert.equal(downloads, 1);
    etag = '"v2"';
    const [next] = await downloadGlideCanopy(await discoverGlideCanopy(), bounds, cache, false, read);
    assert.notEqual(first.file, next.file);
    etag = 'W/"weak"';
    await assert.rejects(discoverGlideCanopy(), /strong ETag/);
    listing = listing.replace('science_tcc', 'nlcd_tcc');
    await assert.rejects(discoverGlideCanopy(), /Science TCC CONUS archive/);
    code = 500;
    await assert.rejects(discoverGlideCanopy(), /Incomplete/);
});

test('3DEP pins the raster and vertical metadata together, including XML-only revisions', gdal, async t => {
    const cache = await temporaryCache(t);
    let xmlTag = '', units = 'meters', downloads = 0;
    t.mock.method(globalThis, 'fetch', async (href: string, init?: RequestInit) => {
        const url = new URL(href);
        if (url.pathname.endsWith('.xml')) {
            assert.equal(new Headers(init?.headers).get('if-match'), xmlTag);
            return new Response(`<metadata><altdatum>NAVD88</altdatum><altunits>${units}</altunits></metadata>`,
                { headers: { etag: xmlTag } });
        }
        const prefix = url.searchParams.get('prefix');
        const item = (ext: string, tag: string) => `<Contents><Key>${prefix}USGS_13_n27w098.${ext}</Key><ETag>${tag}</ETag>` +
            '<LastModified>2026-10-01T00:00:00Z</LastModified><Size>500</Size></Contents>';
        return new Response(`<ListBucketResult><Prefix>${prefix}</Prefix><IsTruncated>false</IsTruncated>` +
            item('tif', '"dem"') + (xmlTag ? item('xml', xmlTag) : '') + '</ListBucketResult>');
    });
    const fetcher = () => new GlideElevationDownloader(async (_, args) => {
        assert.equal(JSON.parse(args[args.indexOf('GDAL_HTTP_HEADERS') + 1]), 'If-Match: "dem"');
        const i = args.indexOf('-projwin');
        await terrainCommand('gdal_create', ['-q', '-ot', 'Float32', '-burn', '80', '-outsize', '60', '60', '-a_srs', 'EPSG:4326',
            '-a_ullr', ...args.slice(i + 1, i + 5), args.at(-1)!]);
        downloads++;
        return '';
    });
    await assert.rejects(fetcher().download(bounds, cache), /vertical metadata missing/);
    xmlTag = '"xml-1"';
    const first = await fetcher().download(bounds, cache);
    assert.deepEqual(await fetcher().download(bounds, cache), first);
    assert.equal(downloads, 1);
    xmlTag = '"xml-2"';
    units = 'feet';
    await assert.rejects(fetcher().download(bounds, cache), /elevations in metres/);
    assert.equal(downloads, 1);
    units = 'meters';
    assert.notEqual((await fetcher().download(bounds, cache))[0].file, first[0].file);
    assert.equal(downloads, 2);
});

test('WorldCover checks listing identity, clips tile edges, and reuses only the matching revision', gdal, async t => {
    const cache = await temporaryCache(t);
    const window: Bounds = [-96.001, 26, -95.999, 26.001];
    let truncated = false, etag = '"abc"', count = 0;
    t.mock.method(globalThis, 'fetch', async (href: string) => {
        const key = new URL(href).searchParams.get('prefix');
        const item = key?.includes('N24W099') ? `<Contents><Key>${key}</Key><ETag>${etag}</ETag></Contents>` : '';
        return new Response(`<ListBucketResult><Prefix>${key}</Prefix><IsTruncated>${truncated}</IsTruncated>${item}</ListBucketResult>`);
    });
    const fetcher = () => new GlideFineCoverDownloader(async (_, args) => {
        count++;
        const i = args.indexOf('-projwin');
        assert.deepEqual(args.slice(i + 1, i + 5).map(Number), [-96.001, 26.001, -96, 26]);
        assert.equal(JSON.parse(args[args.indexOf('GDAL_HTTP_HEADERS') + 1]), `If-Match: ${etag}`);
        await terrainCommand('gdal_create', ['-q', '-ot', 'Byte', '-burn', '30', '-outsize', '12', '12', '-a_srs', 'EPSG:4326',
            '-a_ullr', ...args.slice(i + 1, i + 5), args.at(-1)!]);
        return '';
    });
    const first = await fetcher().download(window, cache);
    assert.equal(first.length, 1, 'missing ocean tile produces no raster');
    assert.deepEqual(await fetcher().download(window, cache), first);
    assert.equal(count, 1);
    etag = '"revised"';
    assert.notEqual((await fetcher().download(window, cache))[0].file, first[0].file);
    etag = '';
    await assert.rejects(fetcher().download(window, cache), /identity/);
    truncated = true;
    await assert.rejects(fetcher().download(window, cache), /Incomplete/);
});

test('RCMAP requires paired dates, aligned grids and distinct cover and height encodings', gdal, async t => {
    const cache = await temporaryCache(t);
    let olderHeight = false, downloads = 0;
    t.mock.method(globalThis, 'fetch', async (href: string) => {
        const { pathname, searchParams } = new URL(href), height = pathname.includes('shrub-height');
        if (searchParams.get('request') === 'DescribeCoverage') {
            const layer = pathname.split('/')[2];
            const xml = description.replace('EPSG:5070', 'EPSG:3857').replace('-2415570 3314790', '-13000000 5000000')
                .replace('>cover<', `>${layer}:${layer.slice(5)}<`);
            return new Response(height && olderHeight ? xml.replace('2025-', '2024-') : xml);
        }
        downloads++;
        const box = searchParams.get('bbox')!.split(',').map(Number) as Bounds;
        return new Response(Uint8Array.from(await raster(cache, box, 1, 'EPSG:3857', height ? 'UInt16' : 'Byte', height ? 501 : 101)));
    });
    const services = await discoverGlideShrub();
    const pair = await downloadGlideShrub(services, bounds, cache);
    assert.equal(pair.shrubHeight?.length, 1);
    assert.equal(pair.shrubCover?.length, 1);
    assert.deepEqual(await downloadGlideShrub(services, [-72, 26, -71, 27], cache), {});
    assert.equal(downloads, 2);
    olderHeight = true;
    await assert.rejects(discoverGlideShrub(), /same year/);
});
