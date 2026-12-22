import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { mockFetch } from '../helpers/fetch.ts';
import { prepareReader } from '../../tools/build-reader.ts';
import { aimPageDigest, checkFar, inspectAim } from '../../lib/readers/reader-sources.ts';
import { checkUpdates, terrainChanges } from '../../tools/check-updates.ts';
import type { TerrainInput, TerrainProduct } from '../../lib/terrain/terrain-source.ts';

async function fixture(t: TestContext) {
    const output = await fs.mkdtemp(path.join(os.tmpdir(), 'faa-check-'));
    t.after(() => fs.rm(output, { recursive: true, force: true }));
    return output;
}

test('FAR distinguishes title dates, content changes and failed checks', async t => {
    const output = await fixture(t);
    const check = (reviewed?: string) => checkUpdates({ output, product: 'far', reviewed });
    let date = '2026-09-03', text = 'first', downloads = 0, fail = false;
    mockFetch(t, async (url, init) => {
        if (url.endsWith('titles.json')) return Response.json({ titles: [
            { number: 14, up_to_date_as_of: '2026-09-03' }, { number: 49, up_to_date_as_of: date }
        ] });
        if (url.includes('graphics.zip')) return new Response(init?.method === 'HEAD' ? null : Buffer.from([80, 75, 3, 4]),
            { headers: { 'last-modified': 'Mon, 14 Dec 2026 22:21:26 GMT', 'content-length': '4' } });
        downloads++;
        return new Response(fail ? 'bad payload' : '<DIV1>' + text + '</DIV1>');
    });
    const first = await check();
    assert.ok('fingerprint' in first);
    assert.equal(downloads, 3);
    assert.deepEqual((await check(first.fingerprint)).review, []);
    date = '2026-09-04';
    assert.deepEqual((await check()).review, []);
    assert.equal(downloads, 5);
    date = '2026-09-05'; text = 'revision';
    assert.deepEqual((await check()).review, ['far']);
    assert.deepEqual((await check()).review, ['far']);
    const file = path.join(output, 'checks/far.json'), before = await fs.readFile(file);
    date = '2026-09-06'; fail = true;
    await assert.rejects(check(), /Unexpected payload/);
    assert.deepEqual(await fs.readFile(file), before);
});

test('AIM ignores delivery scripts but detects changes to figures and text', () => {
    const body = '<main>Text<img src="1.png"></main>';
    assert.equal(aimPageDigest(body), aimPageDigest('<script>var edge = 1</script>' + body));
    assert.notEqual(aimPageDigest(body), aimPageDigest(body.replace('1.png', '2.png')));
    assert.throws(() => aimPageDigest('<html>Error</html>'), /Missing AIM/);
});

test('AIM same-edition page changes require a new review', async t => {
    const output = await fixture(t);
    const check = (reviewed?: string) => checkUpdates({ output, product: 'aim', reviewed });
    let content = 'A';
    const page = (main: string) => '<html><head><title>AIM</title></head><body>' +
        '<header class="header"><form id="search_form"></form></header>' +
        '<div class="navigation-container"><div data-panel="menu"></div></div>' +
        '<main>' + main + '</main></body></html>';
    mockFetch(t, async url => new Response(url.endsWith('style.css') ? 'main{}'
        : url.endsWith('index.html') ? page('<link href="style.css"><div class="publication-info-left">' +
            '<p>Effective: 7/9/2026</p><p>Change: Change 3</p></div><a href="chapter.html">1</a>') : page(content)));
    const first = await check();
    assert.ok('fingerprint' in first);
    assert.deepEqual((await check(first.fingerprint)).review, []);
    const candidate = await prepareReader(output, 'aim');
    assert.equal(candidate.fingerprint, first.fingerprint);
    const site = path.join(output, 'readers/aim/site');
    await check(first.fingerprint);
    await fs.access(path.join(site, 'aim-search-index.js'));
    await assert.rejects(fs.access(path.join(site, 'download-manifest.json')), /ENOENT/);
    assert.equal((await prepareReader(output, 'aim', candidate.fingerprint)).changed, false);
    content = 'B';
    await assert.rejects(check(first.fingerprint), /Review must name/);
    assert.deepEqual((await check()).review, ['aim']);
});

test('terrain checks distinguish XML-only corrections, new tiles and removed tiles', () => {
    const item = { id: 'a', etag: '1', byteLength: 20, url: 'a', metadata: { url: 'xml', etag: '1', byteLength: 30 } };
    const previous = [item, { ...item, id: 'gone' }] as TerrainInput[];
    const current = [item, { ...item, id: 'new' }] as TerrainProduct[];
    assert.deepEqual(terrainChanges(previous, current), { total: 2, changed: ['new'], removed: ['gone'] });
    current[0] = { ...current[0], metadata: { ...current[0].metadata, etag: '2' } };
    assert.deepEqual(terrainChanges(previous, current).changed, ['a', 'new']);
    assert.throws(() => terrainChanges(previous, [current[0], current[0]]), /Invalid terrain inventory/);
});

test('scheduled FAR shares one date lookup and repairs missing or corrupt inputs even on a warm check', async t => {
    const dir = await fixture(t);
    let titles = 0, xml = 0, graphics = 0;
    mockFetch(t, async (url, init) => {
        if (url.endsWith('titles.json')) {
            titles++;
            return Response.json({ titles: [14, 49].map(number => ({ number, up_to_date_as_of: '2026-11-26' })) });
        }
        if (url.includes('graphics.zip')) {
            if (init.method !== 'HEAD') graphics++;
            return new Response(init.method === 'HEAD' ? null : Buffer.from([80, 75, 3, 4]),
                { headers: { 'last-modified': 'Mon, 14 Dec 2026 22:21:26 GMT', 'content-length': '4' } });
        }
        xml++;
        return new Response('<DIV1>content</DIV1>');
    });
    const first = await checkFar(undefined, dir);
    assert.deepEqual(await checkFar(first, dir), first);
    assert.deepEqual([titles, xml, graphics], [2, 3, 1]);
    await fs.writeFile(path.join(dir, '14.xml'), 'damaged');
    await fs.writeFile(path.join(dir, 'graphics.zip'), '1234');
    assert.deepEqual(await checkFar(first, dir), first);
    assert.deepEqual([titles, xml, graphics], [3, 4, 2]);
});

test('AIM monthly scan reuses validated assets and detects a same-URL change before rendering', async t => {
    const dir = await fixture(t);
    let version = 'a', cached = 0;
    mockFetch(t, async (url, init) => {
        if (url.endsWith('index.html')) return new Response(
            '<main><div class="publication-info-left"><p>Effective: 7/9/2026</p></div><a href="chapter.html">A</a></main>');
        // A generic MIME type must not hide links in an HTML page.
        if (url.endsWith('chapter.html')) return new Response('<main><img src="figure.svg"></main>',
            { headers: { 'content-type': 'application/octet-stream' } });
        const etag = '"' + version + '"';
        if (new Headers(init.headers).get('if-none-match') === etag) {
            cached++;
            return new Response(null, { status: 304 });
        }
        return new Response('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><title>' +
            version + '</title></svg>', { headers: { etag, 'content-type': 'image/svg+xml' } });
    });
    const first = await inspectAim(dir);
    assert.deepEqual(await inspectAim(dir), first);
    assert.equal(cached, 1);

    const inputs = path.join(dir, 'inputs');
    const metadata = (await fs.readdir(inputs)).find(name => name.endsWith('.json'));
    assert.ok(metadata);
    const file = path.join(inputs, metadata);
    const valid = JSON.parse(await fs.readFile(file, 'utf8'));
    await fs.writeFile(file, JSON.stringify({ ...valid, contentType: null }));
    assert.deepEqual(await inspectAim(dir), first);
    assert.equal(cached, 1, 'invalid metadata must force a full fetch');
    assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')), valid);

    version = 'b';
    const updated = await inspectAim(dir);
    assert.deepEqual(first.snapshot.pages, updated.snapshot.pages);
    assert.notDeepEqual(first.snapshot.assets, updated.snapshot.assets);
    assert.notEqual(first.fingerprint, updated.fingerprint);
    assert.deepEqual(await fs.readdir(dir), ['inputs']);
});
