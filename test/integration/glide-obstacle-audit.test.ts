import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { createGlideManifest } from '../../lib/glide/glide-assembly-resume.ts';
import { hash, jsonBytes } from '../../lib/glide/glide-delivery.ts';
import type { Bounds } from '../../lib/glide/glide-model.ts';
import { auditGlideObstacles } from '../../lib/glide/glide-obstacle-audit.ts';

test('audit includes off-scene DOF points, applies tier setbacks, and refuses incomplete input', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'glide-audit-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const glide = path.join(root, 'glide.json'), obstacles = path.join(root, 'dof.json');
    const bounds: Bounds = [-0.01, -0.01, 0.01, 0.01];
    const history = jsonBytes({ recovery: { sourceInventoryAvailable: false } });
    await fs.writeFile(path.join(root, 'source.json'), history);
    const source = createGlideManifest(hash('input'), { file: 'source.json', bytes: history.length, sha256: hash(history) },
        [{ id: 'area', bounds }]);
    const raw = jsonBytes([1, 2].map(tier => [[-3000, 0, 3000, 0, tier === 1 ? 60 : 200, 2100, 0, tier, 0, 0],
        [[-4000, -400, 8000, 0, 0, 800, -8000, 0]], 0]));
    const compressed = gzipSync(raw), sha256 = hash(compressed), file = `${sha256}.glide.gz`;
    await fs.writeFile(path.join(root, file), compressed);
    source.shards.push({ id: 'shard', bounds, sha256, file, count: 2, tiers: [1, 1], bytes: compressed.length, rawBytes: raw.length });
    await fs.writeFile(glide, jsonBytes(source));
    const point = (id: string, lon: number, lat: number) => ({ type: 'Feature', id, geometry: { type: 'Point', coordinates: [lon, lat] },
        properties: { verified: true, structureType: 'TANK', heightAglFt: 10, horizontalAccuracyCode: '1', actionDate: '2026-12-01' } });
    const distant = Array.from({ length: 200 }, (_, i) => point(`far-${i}`, 1, 1));
    const features = [point('inside', 0, 0), ...distant, point('side', 0, .0011), point('end', .0031, 0), point('corner', .0037, .0011)];
    const json = jsonBytes({ type: 'FeatureCollection', features }), bytes = gzipSync(json);
    const dataset = { path: `obstacles-${hash(bytes)}.geojson.gz`, sha256: hash(bytes), format: 'geojson', compression: 'gzip',
        bytes: bytes.length, uncompressedBytes: json.length, count: features.length, verifiedCount: features.length, unverifiedCount: 0 };
    const manifest = { schemaVersion: 1, horizontalDatum: 'WGS84', dataset, source: { lastModified: '2026-12-01' } };
    await fs.writeFile(obstacles, jsonBytes(manifest));
    await fs.writeFile(path.join(root, dataset.path), bytes);
    const scenes = [{ id: 'small', bounds: [0, 0, .0001, .0001] as Bounds }];
    const audit = await auditGlideObstacles(glide, obstacles, scenes);
    assert.equal(audit.glide.analysisRevision, null);
    assert.equal(audit.glide.sourceInventoryAvailable, false);
    assert.deepEqual(audit.hits[0].scenes, ['small']);
    assert.equal(audit.affected, 2);
    assert.equal(audit.regions![0].affected, 2);
    assert.equal(audit.affectedObstacles, 3);
    assert.deepEqual(audit.hits.map(h => [h.tier, h.obstacle, h.insideFit]), [
        [1, 'inside', true], [1, 'end', false], [2, 'inside', true], [2, 'side', false], [2, 'end', false]
    ]);
    await fs.writeFile(path.join(root, file), 'corrupt');
    await assert.rejects(auditGlideObstacles(glide, obstacles), /shard changed/);
    dataset.count++;
    await fs.writeFile(obstacles, jsonBytes(manifest));
    await assert.rejects(auditGlideObstacles(glide, obstacles), /DOF totals/);
    await fs.writeFile(path.join(root, dataset.path), 'corrupt');
    await assert.rejects(auditGlideObstacles(glide, obstacles), /dataset changed/);
});
