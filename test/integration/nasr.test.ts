import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { NavigationManifest } from '../../lib/nav/navigation-manifest.ts';
import { byId } from '../helpers/lookup.ts';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync } from 'node:zlib';
import { promisify } from 'node:util';
import { pruneChartCycles } from '../../lib/charts/chart-retention.ts';
import { buildNasrData, parseArgs, pruneNasrCycles } from '../../download-nasr.ts';
import { discoverCurrentNasrCycle, discoverNasrGroupUrls, downloadNasrFile } from '../../lib/nav/nasr-source.ts';
import type { buildTerminalBundle } from '../../lib/nav/terminal-bundle.ts';
import { buildNasrProducts, type NasrFeatureCollection } from '../../lib/nav/nasr.ts';
import {
    csv, preferredSegmentHeaders, segmentRow,
    frequencyHeaders, frequencyRow, recordCsv, preferredRouteInput
} from '../helpers/nasr-fixtures.ts';

test('NASR discovery selects the latest effective cycle and all required groups', () => {
    const index = `
        <a href="2026-08-06/">Archive</a>
        <a href="2026-09-03/">Current</a>
        <a href="2026-10-01/">Preview</a>`;
    assert.deepEqual(
        discoverCurrentNasrCycle(index, 'https://www.faa.gov/NASR_Subscription/', '2026-09-12'),
        {
            cycle: '2026-09-03',
            url: 'https://www.faa.gov/NASR_Subscription/2026-09-03/'
        }
    );

    const cycle = ['APT', 'FRQ', 'FIX', 'NAV', 'AWY', 'PFR', 'DP', 'STAR']
        .map(group => `<a href="https://nfdc.faa.gov/data_2026_${group}_CSV.zip">${group}</a>`)
        .join('');
    assert.deepEqual(
        discoverNasrGroupUrls(cycle, 'https://www.faa.gov/cycle/'),
        {
            APT: 'https://nfdc.faa.gov/data_2026_APT_CSV.zip',
            FRQ: 'https://nfdc.faa.gov/data_2026_FRQ_CSV.zip',
            FIX: 'https://nfdc.faa.gov/data_2026_FIX_CSV.zip',
            NAV: 'https://nfdc.faa.gov/data_2026_NAV_CSV.zip',
            AWY: 'https://nfdc.faa.gov/data_2026_AWY_CSV.zip',
            PFR: 'https://nfdc.faa.gov/data_2026_PFR_CSV.zip',
            DP: 'https://nfdc.faa.gov/data_2026_DP_CSV.zip',
            STAR: 'https://nfdc.faa.gov/data_2026_STAR_CSV.zip'
        }
    );
    assert.throws(
        () => discoverNasrGroupUrls(cycle.replace(/<a[^>]*>PFR<\/a>/, ''), 'https://www.faa.gov/cycle/'),
        /missing CSV groups: PFR/
    );
});

test('navigation builds reject invalid options before fetching or creating output', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'faa-nav-options-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const output = path.join(root, 'output');
    let requests = 0;
    t.mock.method(globalThis, 'fetch', async () => {
        requests++;
        throw new Error('Unexpected network request');
    });
    const cases: [Partial<Parameters<typeof buildNasrData>[0]>, RegExp][] = [
        [{ cycle: '2026-09-03' }, /--cycle requires --source-dir/],
        [{ sourceDir: root }, /--cycle is required with --source-dir/],
        [{ sourceDir: root, cycle: '2026-02-30' }, /valid YYYY-MM-DD date/],
        [{ sourceDir: root, cycle: '2026-13-01' }, /valid YYYY-MM-DD date/],
        [{ sourceDir: root, cycle: 'bad-date' }, /valid YYYY-MM-DD date/],
        [{ sourceDir: ' ' }, /--source-dir must not be empty/],
        [{ routeHistorySource: ' ' }, /--route-history-source must not be empty/],
        [{ retainCycles: 0 }, /--retain-cycles must be a positive integer/],
        [{ output: ' ' }, /--output must not be empty/],
        [{ output: '' }, /--output must not be empty/]
    ];
    for (const [options, expected] of cases) {
        await assert.rejects(buildNasrData({ output, ...options }), expected);
    }
    assert.equal(requests, 0);
    assert.deepEqual(await fs.readdir(root), []);
});

test('navigation CLI rejects an online cycle override before starting a build', () => {
    assert.throws(() => parseArgs([
        '--output=/tmp/faa-nav-cli-output', '--cycle=2026-09-03'
    ]), /--cycle requires --source-dir/);
});

async function writeNavigation(directory: string, cycle: string) {
    const products = [];
    for (const id of ['airports', 'fixes', 'navaids', 'airways', 'preferred-routes', 'terminal-procedures', 'magnetic-model']) {
        const file = id + '.json';
        await fs.writeFile(path.join(directory, file), id);
        products.push({ id, file, bytes: id.length, sha256: createHash('sha256').update(id).digest('hex') });
    }
    await fs.writeFile(path.join(directory, 'manifest.json'), JSON.stringify({ schemaVersion: 3, effectiveDate: cycle, products }));
}

test('damaged retained navigation stops both cleanup paths before deletion', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'retained-nav-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const charts = path.join(root, 'charts'), current = '2026-09-03';
    for (const cycle of ['2026-07-09', '2026-08-06', current]) {
        const directory = path.join(charts, cycle, 'nav');
        await fs.mkdir(directory, { recursive: true });
        await writeNavigation(directory, cycle);
    }
    for (const file of ['airports.json', 'manifest.json']) {
        await fs.writeFile(path.join(charts, current, 'nav', file), 'corrupt!');
        await assert.rejects(pruneNasrCycles(charts, 2, current), /Invalid retained navigation/);
        await assert.rejects(pruneChartCycles(root, 2, current), /Invalid retained navigation/);
        await fs.access(path.join(charts, '2026-07-09/nav/manifest.json'));
    }
});

test('NASR retention removes only stale nested data from chart cycle directories', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'faa-nasr-retention-'));
    const charts = path.join(root, 'charts');
    try {
        for (const cycle of ['2026-07-09', '2026-08-06', '2026-09-03']) {
            await fs.mkdir(path.join(charts, cycle, 'nav'), { recursive: true });
            await fs.mkdir(path.join(root, 'sources', cycle, 'nav'), { recursive: true });
            await writeNavigation(path.join(charts, cycle, 'nav'), cycle);
            await fs.writeFile(path.join(root, 'sources', cycle, 'nav', 'APT_CSV.zip'), cycle);
        }
        await fs.writeFile(path.join(charts, '2026-07-09', 'tpp-sw1.pdf'), '%PDF-test');

        const sourceOnly = path.join(root, 'sources', '2026-06-11');
        await fs.mkdir(path.join(sourceOnly, 'nav'), { recursive: true });
        await fs.mkdir(path.join(sourceOnly, 'tpp'));
        await pruneNasrCycles(charts, 2, '2026-09-03');

        await assert.rejects(fs.access(path.join(sourceOnly, 'nav')), /ENOENT/);
        await fs.access(path.join(sourceOnly, 'tpp'));

        await assert.rejects(fs.access(path.join(charts, '2026-07-09', 'nav')), /ENOENT/);
        await assert.rejects(fs.access(path.join(root, 'sources', '2026-07-09', 'nav')), /ENOENT/);
        await fs.access(path.join(charts, '2026-07-09', 'tpp-sw1.pdf'));
        await fs.access(path.join(charts, '2026-08-06', 'nav', 'manifest.json'));
        await fs.access(path.join(root, 'sources', '2026-09-03', 'nav', 'APT_CSV.zip'));
    } finally {
        await fs.rm(root, { recursive: true, force: true });
    }
});

test('NASR retention of an explicitly built older cycle leaves newer and incomplete cycles alone', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'faa-nasr-retention-preserve-'));
    const charts = path.join(root, 'charts');
    try {
        for (const cycle of ['2026-07-09', '2026-08-06', '2026-09-03']) {
            await fs.mkdir(path.join(charts, cycle, 'nav'), { recursive: true });
            await fs.mkdir(path.join(root, 'sources', cycle, 'nav'), { recursive: true });
        }

        await pruneNasrCycles(charts, 2, '2026-07-09');

        await fs.access(path.join(charts, '2026-07-09', 'nav'));
        await fs.access(path.join(charts, '2026-08-06', 'nav'));
        await fs.access(path.join(root, 'sources', '2026-09-03', 'nav'));
    } finally {
        await fs.rm(root, { recursive: true, force: true });
    }
});

test('future or unfinished NASR sources cannot displace the previous completed cycle', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'faa-nasr-future-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    for (const cycle of ['2026-09-03', '2026-10-01']) {
        const directory = path.join(root, 'charts', cycle, 'nav');
        await fs.mkdir(directory, { recursive: true });
        await writeNavigation(directory, cycle);
    }
    await fs.mkdir(path.join(root, 'sources/2026-10-29/nav'), { recursive: true });
    await pruneNasrCycles(path.join(root, 'charts'), 2, '2026-10-01');
    await fs.access(path.join(root, 'charts/2026-09-03/nav/manifest.json'));
    await fs.access(path.join(root, 'sources/2026-10-29/nav'));
});

test('NASR downloader replaces a corrupt cache and removes an invalid response', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'faa-nasr-download-'));
    const destination = path.join(root, 'APT_CSV.zip');
    const originalFetch = globalThis.fetch;
    let requests = 0;
    try {
        await fs.writeFile(destination, 'corrupt cached archive');
        globalThis.fetch = async () => {
            requests += 1;
            return new Response('corrupt downloaded archive');
        };

        await assert.rejects(
            downloadNasrFile('https://example.test/APT_CSV.zip', destination),
            /unzip/
        );
        assert.equal(requests, 1);
        assert.equal(await fs.readFile(destination, 'utf8'), 'corrupt cached archive');
        await assert.rejects(fs.access(`${destination}.part`), /ENOENT/);
    } finally {
        globalThis.fetch = originalFetch;
        await fs.rm(root, { recursive: true, force: true });
    }
});

test('NASR cycle build packages navigation, CIFP approaches, magnetic model and filed history offline and atomically', async t => {
    t.mock.method(globalThis, 'fetch', () => { throw new Error('Local navigation builds must stay offline'); });
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'faa-nasr-pfr-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const sourceDir = path.join(root, 'sources');
    await fs.mkdir(sourceDir);
    await fs.copyFile(new URL('../fixtures/terminal-cifp.txt', import.meta.url), path.join(sourceDir, 'FAACIFP18'));
    const input = preferredRouteInput({
        frequencies: recordCsv(frequencyHeaders, [frequencyRow, { ...frequencyRow, FREQ: '132.9', FREQ_USE: 'CD/P' }]),
        airports: csv(
            ['EFF_DATE', 'SITE_NO', 'SITE_TYPE_CODE', 'ARPT_ID', 'ICAO_ID', 'STATE_CODE', 'COUNTRY_CODE',
                'LAT_DECIMAL', 'LONG_DECIMAL'],
            [
                ['2026/09/03', '00001.', 'A', 'SBA', 'KSBA', 'CA', 'US', 34.4278, -119.84],
                ['2026/09/03', '00002.', 'A', 'SMO', 'KSMO', 'CA', 'US', 34.015, -118.4511]
            ]
        ),
        navaids: csv(
            ['EFF_DATE', 'NAV_ID', 'NAV_TYPE', 'LAT_DECIMAL', 'LONG_DECIMAL', 'MAG_VARN', 'MAG_VARN_HEMIS'],
            [
                ['2026/09/03', 'EAST', 'VOR/DME', 34.2, -119.1, 15, 'E'],
                ['2026/09/03', 'WEST', 'VORTAC', 37.5, -77.3, 10, 'W'],
                ['2026/09/03', 'ZERO', 'VOR', 40, -90, 0, ''],
                ['2026/09/03', 'MISSING', 'VOR', 39, -89, '', '']
            ]
        )
    });
    const terminal = JSON.parse(await fs.readFile(new URL('../fixtures/terminal-procedures.json', import.meta.url), 'utf8'));
    const files: Record<string, string> = {
        'APT_BASE.csv': input.airports, 'APT_RWY.csv': input.runways, 'APT_RWY_END.csv': input.runwayEnds,
        'FRQ.csv': input.frequencies, 'FIX_BASE.csv': input.fixes, 'NAV_BASE.csv': input.navaids,
        'AWY_BASE.csv': input.airways, 'AWY_SEG_ALT.csv': input.airwaySegments,
        'PFR_BASE.csv': input.preferredRoutes, 'PFR_SEG.csv': input.preferredRouteSegments,
        'DP_BASE.csv': terminal.departures, 'DP_APT.csv': terminal.departureAirports, 'DP_RTE.csv': terminal.departureRoutes,
        'STAR_BASE.csv': terminal.arrivals, 'STAR_APT.csv': terminal.arrivalAirports, 'STAR_RTE.csv': terminal.arrivalRoutes
    };
    for (const [name, contents] of Object.entries(files)) await fs.writeFile(path.join(sourceDir, name), contents);
    const archive = async (group: string) => promisify(execFile)('zip', [
        '-q', `${group}_CSV.zip`, ...Object.keys(files).filter(name => name.startsWith(`${group}_`) || name === `${group}.csv`)
    ], { cwd: sourceDir });
    for (const group of ['APT', 'FRQ', 'FIX', 'NAV', 'AWY', 'PFR', 'DP', 'STAR']) await archive(group);
    const routeHistorySource = path.join(root, 'routes.sqlite');
    const database = new DatabaseSync(routeHistorySource);
    database.exec(await fs.readFile(new URL('../fixtures/route-history.sql', import.meta.url), 'utf8'));
    database.close();
    const options = { output: path.join(root, 'output'), sourceDir, cycle: '2026-09-03', routeHistorySource };
    await buildNasrData(options);
    const cycleDir = path.join(options.output, 'charts', options.cycle);
    const nav = path.join(cycleDir, 'nav');
    const originalManifest = await fs.readFile(path.join(nav, 'manifest.json'), 'utf8');
    const manifest: NavigationManifest = JSON.parse(originalManifest);
    const airportData: NasrFeatureCollection = JSON.parse(await fs.readFile(path.join(nav, byId(manifest.products, 'airports').file), 'utf8'));
    assert.deepEqual(airportData.features.map(feature => feature.properties.frequencies), [
        [{ type: 'TOWER', frequencyMHz: 119.7, use: 'LCL/P' }], []
    ]);
    assert.deepEqual(airportData.features.map(feature => feature.properties.terminalFrequencies), [
        [{ type: 'CLEARANCE', frequencyMHz: 132.9, use: 'CD/P' }], undefined
    ]);
    assert.equal(manifest.sourceArchives.find(source => source.group === 'FRQ')?.filename, 'FRQ_CSV.zip');
    const fixesProduct = byId(manifest.products, 'fixes');
    const fixesData: NasrFeatureCollection = JSON.parse(await fs.readFile(path.join(nav, fixesProduct.file), 'utf8'));
    assert.equal(fixesProduct.vfrWaypointCount,
        fixesData.features.filter(feature => feature.properties.kind === 'vfr-waypoint').length);
    const magneticProduct = byId(manifest.products, 'magnetic-model');
    assert.match(magneticProduct.file, /^magnetic-model\.[a-f0-9]{64}\.json$/);
    assert.equal(magneticProduct.count, 90);
    assert.equal(magneticProduct.model, 'WMM-2025');
    const modelBytes = await fs.readFile(path.join(nav, magneticProduct.file));
    assert.equal(magneticProduct.bytes, modelBytes.length);
    assert.equal(magneticProduct.sha256, createHash('sha256').update(modelBytes).digest('hex'));
    const magneticModel = JSON.parse(modelBytes.toString());
    assert.equal(magneticModel.type, 'ZLayerMagneticModel');
    assert.equal(magneticModel.effectiveDate, options.cycle);
    assert.equal(magneticModel.coverage, 'global');
    assert.equal(magneticModel.coefficients.length, magneticProduct.count);
    assert.equal(magneticProduct.validFrom, '2025-01-01');
    assert.equal(magneticProduct.validUntil, '2030-01-01');
    assert.equal(magneticModel.validUntil, magneticProduct.validUntil);
    assert.deepEqual(magneticProduct.source, magneticModel.source);
    assert.equal(magneticModel.source.sha256,
        'dfa8597825af4e0b87ff4198a5b4fb661b3c49f4cd090cd0164e0259b075582f');
    const navaidProduct = byId(manifest.products, 'navaids');
    assert.equal(navaidProduct.count, 4);
    assert.match(navaidProduct.file, /^navaids\.[a-f0-9]{64}\.geojson$/);
    const navaidData: NasrFeatureCollection = JSON.parse(await fs.readFile(path.join(nav, navaidProduct.file), 'utf8'));
    assert.deepEqual(navaidData.features.map(feature => feature.properties.stationDeclinationDeg), [15, -10, 0, undefined]);
    assert.equal(Object.hasOwn(navaidData.features[3].properties, 'stationDeclinationDeg'), false);
    const terminalProduct = byId(manifest.products, 'terminal-procedures');
    const terminalBytes = await fs.readFile(path.join(nav, terminalProduct.file));
    assert.equal(terminalProduct.count, 2);
    assert.equal(terminalProduct.bytes, terminalBytes.length);
    assert.equal(terminalProduct.sha256, createHash('sha256').update(terminalBytes).digest('hex'));
    const cifpSource = manifest.sourceArchives.find(source => source.group === 'CIFP');
    assert.ok(cifpSource);
    assert.equal(cifpSource.recordFile.sha256, createHash('sha256')
        .update(await fs.readFile(path.join(sourceDir, 'FAACIFP18'))).digest('hex'));
    const procedureData: ReturnType<typeof buildTerminalBundle> = JSON.parse(terminalBytes.toString('utf8'));
    assert.deepEqual(procedureData.procedures.map(procedure => procedure.ident), ['SPTNS1', 'OHSEA3']);
    assert.equal(procedureData.approaches.type, 'ZLayerApproachRoutes');
    assert.equal(procedureData.approaches.metadata.effectiveDate, '2026-09-03');
    assert.equal(procedureData.approaches.procedures.length, 7);
    assert.ok(procedureData.approaches.procedures.some(procedure => procedure.id === 'KVGT:I12L'));
    assert.ok(procedureData.codedProcedures.procedures.some(procedure => procedure.kind === 'departure'));
    assert.ok(procedureData.codedProcedures.procedures.some(procedure => procedure.kind === 'arrival'));
    assert.deepEqual(terminalProduct.coverage, procedureData.coverage);
    assert.equal(byId(procedureData.approaches.procedures, 'KSFO:I28R').final.at(-1)?.fix?.ident, 'VIKYU');
    const approach = byId(procedureData.approaches.procedures, 'KSNS:I31');
    const arc = byId(approach.transitions, 'SNS2').legs.find(leg => leg.path === 'AF');
    assert.ok(arc);
    assert.equal(arc.radiusNm, 22);
    assert.deepEqual(arc.center, [-121.60318333333333, 36.66383888888889]);
    const historyProduct = byId(manifest.products, 'route-history');
    assert.match(historyProduct.file, /^route-history\.json\.[a-f0-9]{64}\.gz$/);
    assert.equal(historyProduct.compression, 'gzip');
    assert.equal(historyProduct.count, 2);
    const originalHistory = await fs.readFile(path.join(nav, historyProduct.file));
    assert.equal(originalHistory.length, historyProduct.bytes);
    const history = JSON.parse(gunzipSync(originalHistory).toString());
    assert.equal(history.type, 'ZLayerRouteHistory');
    assert.equal(history.version, 1);
    assert.equal(history.effectiveDate, options.cycle);
    assert.equal(history.countBasis, 'source-filed-route-use-count');
    assert.equal(history.observationRange.lastSeen, '2026-01-25');
    assert.equal(byId(manifest.products, 'preferred-routes').count, 1);
    const source = manifest.sourceArchives.find(source => source.group === 'PFR');
    assert.ok(source);
    assert.equal(source.filename, 'PFR_CSV.zip');
    assert.match(source.url, /PFR_CSV\.zip$/);
    const bytes = await fs.readFile(path.join(options.output, 'sources', options.cycle, 'nav', source.filename));
    assert.equal(source.sha256, createHash('sha256').update(bytes).digest('hex'));
    const originalRoutes = await fs.readFile(path.join(nav, byId(manifest.products, 'preferred-routes').file), 'utf8');
    assert.deepEqual(JSON.parse(originalRoutes), buildNasrProducts(input).preferredRoutes);
    const snapshot = new Map(await Promise.all((await fs.readdir(nav)).map(async name =>
        [name, await fs.readFile(path.join(nav, name))] as const)));
    const assertUnchanged = async () => {
        assert.deepEqual((await fs.readdir(nav)).sort(), [...snapshot.keys()].sort());
        for (const [name, bytes] of snapshot) assert.deepEqual(await fs.readFile(path.join(nav, name)), bytes, name);
        assert.deepEqual((await fs.readdir(cycleDir)).sort(), ['nav']);
    };

    const cifpFile = path.join(sourceDir, 'FAACIFP18'), cifp = await fs.readFile(cifpFile, 'utf8');
    await fs.rm(cifpFile);
    await assert.rejects(buildNasrData(options), /CIFP is required/);
    await assertUnchanged();
    await fs.writeFile(cifpFile, cifp);

    const truncatedCifp = cifp.split('\n').map(line => line.slice(6, 10) === 'KSFO' &&
        line.slice(13, 19).trim() === 'I28R' && line.slice(29, 34) === 'AXMUL' && line.slice(47, 49) === 'CF'
        ? line.slice(0, -1) : line).join('\n');
    await fs.writeFile(cifpFile, truncatedCifp);
    await assert.rejects(buildNasrData(options), /CIFP record.*132/);
    await assertUnchanged();
    await fs.writeFile(cifpFile, cifp);

    for (const [group, expected] of [
        ['FRQ', /FRQ.csv contains no frequency records/],
        ['DP', /BASE\.csv contains no procedures/],
        ['STAR', /BASE\.csv contains no procedures/]
    ] as const) {
        const names = Object.keys(files).filter(name => name.startsWith(`${group}_`) || name === `${group}.csv`);
        for (const name of names) await fs.writeFile(path.join(sourceDir, name), files[name].split('\n')[0] + '\n');
        await archive(group);
        await assert.rejects(buildNasrData(options), expected);
        await assertUnchanged();
        for (const name of names) await fs.writeFile(path.join(sourceDir, name), files[name]);
        await archive(group);
    }

    await fs.rename(routeHistorySource, `${routeHistorySource}.saved`);
    await fs.writeFile(routeHistorySource, 'invalid database');
    await assert.rejects(buildNasrData(options), /not a database/);
    await assertUnchanged();
    await fs.rename(`${routeHistorySource}.saved`, routeHistorySource);

    await fs.writeFile(path.join(sourceDir, 'PFR_SEG.csv'), recordCsv(preferredSegmentHeaders, [
        { ...segmentRow, ROUTE_NO: 99 }
    ]));
    await archive('PFR');
    await assert.rejects(buildNasrData(options), /no parent route/);
    await assertUnchanged();

    // A change notice refreshes the four 28-day groups while retaining the
    // preceding major cycle's AWY/PFR/DP/STAR archives and row dates.
    await fs.writeFile(path.join(sourceDir, 'PFR_SEG.csv'), files['PFR_SEG.csv']);
    await archive('PFR');
    for (const group of ['APT', 'FRQ', 'FIX', 'NAV']) {
        for (const [name, contents] of Object.entries(files)) {
            if (name.startsWith(`${group}_`) || name === `${group}.csv`) {
                await fs.writeFile(path.join(sourceDir, name), contents.replaceAll('2026/09/03', '2026/10/01'));
            }
        }
        await archive(group);
    }
    const noticeOptions = { ...options, cycle: '2026-10-01' };
    const noticeNav = path.join(options.output, 'charts', noticeOptions.cycle, 'nav');
    // CIFP must still match the 28-day subscription, even with carried DP/STAR.
    await assert.rejects(buildNasrData(noticeOptions), /CIFP header does not match/);
    await assert.rejects(fs.access(noticeNav), { code: 'ENOENT' });
    await assertUnchanged();
    await fs.writeFile(cifpFile, cifp.slice(0, 35) + '2610' + cifp.slice(39));
    await buildNasrData(noticeOptions);
    const noticeManifest: NavigationManifest = JSON.parse(await fs.readFile(path.join(noticeNav, 'manifest.json'), 'utf8'));
    assert.equal(noticeManifest.effectiveDate, '2026-10-01');
    assert.deepEqual(Object.fromEntries(noticeManifest.sourceArchives.filter(source => source.group !== 'CIFP')
        .map(source => [source.group, source.effectiveDate])), {
        APT: '2026-10-01', FRQ: '2026-10-01', FIX: '2026-10-01', NAV: '2026-10-01',
        AWY: '2026-09-03', PFR: '2026-09-03', DP: '2026-09-03', STAR: '2026-09-03'
    });
    const noticeTerminal = JSON.parse(await fs.readFile(path.join(noticeNav,
        byId(noticeManifest.products, 'terminal-procedures').file), 'utf8'));
    assert.equal(noticeTerminal.approaches.metadata.effectiveDate, '2026-10-01');
    assert.deepEqual(noticeTerminal.procedures, procedureData.procedures);
    await assertUnchanged();
});
