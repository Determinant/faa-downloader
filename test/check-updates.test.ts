import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { aimPageDigest, checkUpdates, terrainChanges } from '../tools/check-updates.ts';
import type { TerrainInput, TerrainProduct } from '../lib/terrain-source.ts';

async function fixture(t: TestContext) {
    const output = await fs.mkdtemp(path.join(os.tmpdir(), 'faa-check-'));
    t.after(() => fs.rm(output, { recursive: true, force: true }));
    return output;
}

test('FAR distinguishes title dates, content changes and failed checks', async t => {
    const output = await fixture(t);
    const check = (reviewed?: string) => checkUpdates({ output, product: 'far', reviewed });
    let date = '2026-09-03', text = 'first', downloads = 0, fail = false;
    t.mock.method(globalThis, 'fetch', async (url, init) => {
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
    t.mock.method(globalThis, 'fetch', async url => new Response(String(url).endsWith('index.html')
        ? '<main><div class="publication-info-left"><p>Effective: 7/9/2026</p><p>Change: Change 3</p></div><a href="chapter.html">1</a></main>'
        : '<html><main>' + content + '</main></html>'));
    const first = await check();
    assert.ok('fingerprint' in first);
    assert.deepEqual((await check(first.fingerprint)).review, []);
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
