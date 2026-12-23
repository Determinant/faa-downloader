import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { DuckDBInstance } from '@duckdb/node-api';
import { GlideVectorDownloader } from '../../lib/glide/glide-vector-download.ts';
import type { Bounds } from '../../lib/glide/glide-model.ts';
import { DAILY_DOF_URL } from '../../lib/obstacles/obstacle-builder.ts';
import { archive, csv, record, setup } from '../fixtures/obstacles.ts';

let hasGdal = true;
try { execFileSync('ogr2ogr', ['--version'], { stdio: 'ignore' }); } catch { hasGdal = false; }
const bounds: Bounds = [-117, 36, -116, 37];
const stac = 'https://stac.overturemaps.org/';

// Keep the FAA ZIP, spatial subset and cache real. Only remote HTTP and the
// DuckDB extension boundary are replaced, so tests need no extension installs.
async function fixture(t: TestContext) {
    const dir = await setup(t);
    const body = await archive(dir, csv(record(), record({ OAS: '06-000002', LONDEC: '-123.000000' })));
    const state = { release: '2026-10-01.0', modified: 'Fri, 18 Sep 2026 03:31:59 GMT',
        invalid: '', copies: 0, downloads: 0, catalogs: 0, imports: 0 };
    t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
        if (url === DAILY_DOF_URL) {
            const headers = { etag: '"dof"', 'last-modified': state.modified, 'content-length': String(body.length) };
            if (init?.method === 'HEAD') return new Response(null, { headers });
            state.downloads++;
            return new Response(Uint8Array.from(body), { headers });
        }
        const release = stac + state.release + '/';
        if (url === stac + 'catalog.json') {
            const link = { href: release + 'catalog.json', rel: 'child', latest: true };
            return Response.json({ latest: state.release, links: state.invalid === 'ambiguous' ? [link, link] : [link] });
        }
        assert.ok(url.startsWith(release));
        const [theme, type, part] = url.slice(release.length).split('/');
        if (part === 'collection.json') {
            state.catalogs++;
            const links = ['near', 'far'].map(id => ({ rel: 'item', href: `${release}${theme}/${type}/${id}` }));
            return Response.json({ links, 'partition:file_count': state.invalid === 'incomplete' ? 3 : links.length });
        }
        const file = state.invalid === 'duplicate' ? 'same' : part;
        const href = `https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/release/${state.release}/theme=${theme}/type=${type}/${file}.parquet`;
        const bbox = part === 'near' ? [-120, 35, -116.5, 38] : [-10, 50, 10, 55];
        return Response.json({ bbox: state.invalid === 'bbox' ? [1, 2] : bbox, assets: { aws: { href } } });
    });
    t.mock.method(DuckDBInstance, 'create', async () => ({
        closeSync() {},
        async connect() {
            return { closeSync() {}, async run(sql: string) {
                if (sql.includes('read_parquet')) {
                    assert.ok(sql.includes('/near.parquet') && !sql.includes('/far.parquet'));
                }
                if (sql.startsWith('CREATE TEMP')) state.imports++;
                const file = sql.match(/ TO '([^']+)' WITH \(FORMAT GDAL/)?.[1];
                if (!file) return;
                state.copies++;
                if (state.invalid === 'copy') throw new Error('Interrupted vector export');
                await fs.writeFile(file, 'fixture');
            } };
        }
    }));
    const create = async () => {
        const source = await GlideVectorDownloader.create(path.join(dir.root, 'cache'), dir.output);
        t.after(() => source.close());
        return source;
    };
    return { state, create };
}

test('Glide shares one release and DOF snapshot, repairs changed subsets and tracks a new release',
    { skip: !hasGdal }, async t => {
        const { state, create } = await fixture(t);
        const source = await create();
        assert.equal(state.downloads, 0);
        const [ground, hazards] = await Promise.all([source.downloadGround(bounds), source.download(bounds)]);
        assert.deepEqual(ground.map(a => a.groundSource), ['mapped', 'mapped']);
        assert.deepEqual(hazards.buildings.map(a => a.buildingSource), ['footprint', 'ground-barrier']);
        assert.deepEqual(hazards.obstacles.map(a => a.obstacleSource), ['faa-dof', 'mapped']);
        assert.equal(hazards.roads[0].roadSource, 'typed');
        const dof = hazards.obstacles[0];
        assert.equal(JSON.parse(await fs.readFile(dof.file, 'utf8')).features.length, 1);
        assert.equal(state.imports, 1);
        const copies = state.copies, catalogs = state.catalogs;
        await fs.writeFile(hazards.water[0].file, 'corrupt');
        state.modified = 'Sat, 19 Sep 2026 03:31:59 GMT';
        const repaired = await (await create()).download(bounds);
        assert.equal(state.copies, copies + 1);
        assert.equal(state.catalogs, catalogs);
        assert.equal(state.downloads, 1);
        assert.equal(repaired.obstacles[0].file, dof.file);
        assert.equal(repaired.obstacles[0].date, '2026-09-19');
        assert.equal(state.imports, 1, 'cached infrastructure needs no new import');
        state.release = '2026-11-01.0';
        const changed = await (await create()).download(bounds);
        assert.notEqual(changed.roads[0].file, repaired.roads[0].file);
        assert.equal(changed.roads[0].revision, state.release);
    });

test('incomplete or duplicate Overture metadata cannot become a cached empty layer', { skip: !hasGdal }, async t => {
    const { state, create } = await fixture(t);
    for (const [fault, reason] of [['ambiguous', /unambiguous/], ['incomplete', /Incomplete/],
        ['bbox', /footprint/], ['duplicate', /Duplicate/]] as const) {
        state.invalid = fault;
        await assert.rejects((await create()).downloadGround(bounds), reason);
    }
    assert.equal(state.copies, 0);
    const source = await create();
    state.invalid = 'copy';
    await assert.rejects(source.downloadGround(bounds), /Interrupted/);
    state.invalid = '';
    assert.equal((await source.downloadGround(bounds)).length, 2, 'failed export releases the only connection');
});
