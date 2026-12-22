import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import test from 'node:test';
import { buildAirspace } from '../../build-airspace.ts';
import { AIRSPACE_SOURCES, airspaceLimit, normalizeAirspace, type AirspaceSnapshot } from '../../lib/airspace/airspace.ts';
import { sha256File } from '../../lib/shared/fs-utils.ts';

const capture = async (name: string) => JSON.parse(await fs.readFile(new URL(`../fixtures/airspace/${name}.json`, import.meta.url), 'utf8'));
async function snapshot(): Promise<AirspaceSnapshot> {
    return { schemaVersion: 1, checkedAt: '2026-12-14T00:00:00.000Z', sources: await Promise.all(AIRSPACE_SOURCES.map(async (source, i) =>
        ({ id: source.id, url: source.url, updatedAt: 1793274474770, features: (await capture(i ? 'sua' : 'class')).features }))) };
}

test('captured FAA airspace retains shelves, holes, source attributes, AGL, FL and exclusion sectors', async () => {
    const raw = await snapshot(), classes = normalizeAirspace(raw.sources[0]), sua = normalizeAirspace(raw.sources[1]);
    assert.equal(classes[0].floor?.reference, 'AGL'); assert.equal(classes[0].floor?.value, 0);
    assert.equal(classes[1].floor?.value, 1500); assert.equal(classes[1].floor?.reference, 'MSL');
    assert.deepEqual(classes[0].rings, raw.sources[0].features[0].geometry.rings);
    assert.deepEqual(classes[0].attributes, raw.sources[0].features[0].attributes);
    assert.equal(sua[2].ceiling?.label, 'FL180 (exclusive)'); assert.equal(sua[3].floor?.reference, 'AGL');
    assert.equal(sua[3].floor?.value, 1500); assert.equal(sua[3].schedule, 'INTERMITTENT BY NOTAM');
    const excluded = normalizeAirspace({ ...raw.sources[0], features: (await capture('class-exclusion')).features })[0];
    assert.equal(excluded.exclusion, true); assert.equal(excluded.ceiling?.value, 3300); assert.equal(excluded.floor?.label, 'SFC');
    assert.equal(airspaceLimit({ LOWER_CODE: 'SFC', LOWER_VAL: null, LOWER_UOM: 'FT' }, 'LOWER'), null);
    assert.equal(airspaceLimit({ LOWER_CODE: 'MSL', LOWER_VAL: '', LOWER_UOM: 'FT' }, 'LOWER'), null);
    assert.equal(airspaceLimit({ UPPER_CODE: 'UNLTD' }, 'UPPER')?.reference, 'UNL');
    assert.throws(() => normalizeAirspace({ ...raw.sources[0], features: [raw.sources[0].features[0], raw.sources[0].features[0]] }), /Duplicate/);
});

test('long FAA retry intervals defer acquisition without retrying early or replacing the published manifest', async t => {
    const output = await fs.mkdtemp(path.join(os.tmpdir(), 'airspace-retry-'));
    t.after(() => fs.rm(output, { recursive: true, force: true }));
    const sourceFile = path.join(output, 'snapshot.json');
    await fs.writeFile(sourceFile, JSON.stringify(await snapshot()));
    await buildAirspace({ output, sourceFile });
    const manifestFile = path.join(output, 'charts/airspace/manifest.json');
    const previous = await fs.readFile(manifestFile, 'utf8');
    for (const response of [
        () => new Response(null, { status: 429, headers: { 'retry-after': '900' } }),
        () => new Response(null, { status: 503, headers: { 'retry-after': new Date(Date.now() + 900_000).toUTCString() } }),
        () => Response.json({ error: { code: 429, details: ['Retry after 900 sec.'] } }),
    ]) {
        const requests: string[] = [];
        await assert.rejects(buildAirspace({ output, fetch: async input => { requests.push(String(input)); return response(); } }),
            /retry interval exceeds.*defer this build/);
        assert.deepEqual(requests, AIRSPACE_SOURCES.map(source => `${source.url}?f=json`));
        assert.equal(await fs.readFile(manifestFile, 'utf8'), previous);
    }
});

test('complete acquisition, checked source reuse and atomic publication preserve source identities and old files', async t => {
    const output = await fs.mkdtemp(path.join(os.tmpdir(), 'airspace-build-'));
    t.after(() => fs.rm(output, { recursive: true, force: true }));
    const raw = await snapshot(), seed = raw.sources[0].features[0];
    raw.sources[0].features = Array.from({ length: 201 }, (_, i) => ({ ...seed,
        attributes: { ...seed.attributes, OBJECTID: i + 1, GLOBAL_ID: `class-${i + 1}` } }));
    let queries = 0, broken = '', metadata = 0, version = 0, limited = false;
    const fetcher: typeof fetch = async input => {
        const url = new URL(String(input)), index = url.pathname.includes('Special_Use_Airspace') ? 1 : 0;
        const source = raw.sources[index];
        if (!url.pathname.endsWith('/query')) {
            metadata++;
            return Response.json({ name: source.id, editingInfo: { lastEditDate: source.updatedAt + version +
                (broken === 'edition' && metadata > 2 ? 1 : 0) } });
        }
        if (url.searchParams.has('returnIdsOnly')) return Response.json({ objectIdFieldName: 'OBJECTID',
            objectIds: source.features.map(f => f.attributes.OBJECTID) });
        if (!limited) { limited = true; return Response.json({ error: { code: 429, details: ['Retry after 1 sec.'] } }); }
        queries++;
        const selection = url.searchParams.get('objectIds');
        assert.ok(selection);
        const ids = selection.split(',').map(Number);
        const features = source.features.filter(f => ids.includes(Number(f.attributes.OBJECTID)));
        return Response.json({ features: broken === 'missing' ? features.slice(1) : features,
            exceededTransferLimit: broken === 'truncated' });
    };
    const first = await buildAirspace({ output, fetch: fetcher });
    const firstQueries = queries; assert.ok(firstQueries > 2);
    const delivered = [];
    assert.ok(first.datasets.filter(d => d.source.id === 'Class_Airspace').length > 1);
    for (const dataset of first.datasets) {
        const file = path.join(output, 'charts/airspace', dataset.file);
        assert.equal(await sha256File(file), dataset.sha256);
        const decoded = gunzipSync(await fs.readFile(file));
        assert.equal(decoded.length, dataset.uncompressedBytes);
        const document = JSON.parse(decoded.toString());
        assert.equal(document.volumes.length, dataset.count); assert.deepEqual(document.source, dataset.source);
        assert.ok(dataset.count <= 128);
        for (const volume of document.volumes) {
            assert.ok(volume.bounds[0] >= dataset.bounds[0] && volume.bounds[1] >= dataset.bounds[1] &&
                volume.bounds[2] <= dataset.bounds[2] && volume.bounds[3] <= dataset.bounds[3]);
            delivered.push(volume);
        }
    }
    assert.deepEqual(delivered.sort((a, b) => a.id.localeCompare(b.id)),
        raw.sources.flatMap(normalizeAirspace).sort((a, b) => a.id.localeCompare(b.id)));
    for (const source of first.sources) assert.equal(first.datasets.filter(d => d.source.id === source.id)
        .reduce((sum, d) => sum + d.count, 0), source.count);
    const second = await buildAirspace({ output, fetch: fetcher });
    assert.equal(queries, firstQueries); assert.deepEqual(second.datasets, first.datasets); assert.equal(second.generatedAt, first.generatedAt);
    const manifestFile = path.join(output, 'charts/airspace/manifest.json'), previous = await fs.readFile(manifestFile, 'utf8');
    for (broken of ['missing', 'truncated', 'edition']) {
        version++; metadata = 0;
        await assert.rejects(buildAirspace({ output, fetch: fetcher }), /Incomplete|changed during/);
        assert.equal(await fs.readFile(manifestFile, 'utf8'), previous);
    }
    broken = ''; version++; metadata = 0;
    const corrected = await buildAirspace({ output, fetch: fetcher });
    assert.notEqual(corrected.datasets[0].sha256, first.datasets[0].sha256);
    await fs.access(path.join(output, 'charts/airspace', first.datasets[0].file));
    const local = path.join(output, 'snapshot.json');
    await fs.writeFile(local, JSON.stringify(raw));
    const offline = await buildAirspace({ output, sourceFile: local, fetch: async () => { throw new Error('Must stay offline'); } });
    assert.equal(offline.checkedAt, raw.checkedAt);
    await fs.writeFile(local, JSON.stringify({ ...raw, sources: [raw.sources[0]] }));
    await assert.rejects(buildAirspace({ output, sourceFile: local }), /incomplete/);
    assert.deepEqual(JSON.parse(await fs.readFile(manifestFile, 'utf8')), offline);
});
