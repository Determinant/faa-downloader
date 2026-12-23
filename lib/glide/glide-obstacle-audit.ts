import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';
import type { ObstacleManifest } from '../obstacles/obstacle-builder.ts';
import type { ObstacleFeature } from '../obstacles/obstacles.ts';
import { digest, hash, intersects, validateSource, validBounds } from './glide-delivery.ts';
import { expandBounds, FT, GLIDE_RULES, inside, type Bounds } from './glide-model.ts';
import { readSourceShard } from './glide-package-input.ts';
import { hazardBuffer } from './glide-raster.ts';

type Scene = { id: string; bounds: Bounds };
type Point = { id: string; lon: number; lat: number; verified: boolean; actionDate: string; structureType: string;
    preferred: number; fallback: number };
type Hit = { fit: string; scenes?: string[]; tier: number; obstacle: string; structureType: string; verified: boolean;
    actionDate: string; separationM: number; bufferM: number; insideFit: boolean };
const bin = (x: number) => Math.floor(x * 40);
const key = (x: number, y: number) => x * 20000 + y;

// Consume the compact FeatureCollection produced by writeObstacleGeoJson.
// A feature delimiter cannot occur inside a JSON string without escaping.
// Verify framing and totals so a format change cannot silently drop points.
async function indexObstacles(file: string) {
    const manifest: ObstacleManifest = JSON.parse(await fs.readFile(file, 'utf8'));
    const d = manifest.dataset;
    if (manifest.schemaVersion !== 1 || manifest.horizontalDatum !== 'WGS84' || d?.format !== 'geojson' ||
        d.compression !== 'gzip' || !digest(d.sha256) || d.path !== `obstacles-${d.sha256}.geojson.gz` ||
        !Number.isSafeInteger(d.count) || d.count < 1) throw new Error('Invalid obstacle manifest');
    const bytes = await fs.readFile(path.join(path.dirname(file), d.path));
    if (bytes.length !== d.bytes || hash(bytes) !== d.sha256) throw new Error('Obstacle dataset changed');
    const bins = new Map<number, Point[]>();
    let maximum = 0, count = 0, verified = 0, size = 0;
    const add = (json: string) => {
        const feature: ObstacleFeature = JSON.parse(json);
        const { id, geometry, properties: p } = feature;
        if (feature.type !== 'Feature' || !id || geometry?.type !== 'Point' || typeof p?.verified !== 'boolean' ||
            !Number.isFinite(p.heightAglFt) || !p.structureType || !p.actionDate) throw new Error('Invalid DOF feature');
        const [lon, lat] = geometry.coordinates;
        if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90) throw new Error('Invalid DOF coordinates');
        const preferred = hazardBuffer('obstacles', p, 'faa-dof'), fallback = hazardBuffer('obstacles', p, 'faa-dof', true);
        const k = key(bin(lon), bin(lat)), list = bins.get(k) ?? [];
        list.push({ id, lon, lat, verified: p.verified, structureType: p.structureType, actionDate: p.actionDate, preferred, fallback });
        bins.set(k, list);
        maximum = Math.max(maximum, preferred, fallback);
        count++; verified += Number(p.verified);
    };
    const header = '{"type":"FeatureCollection","features":[', separator = ',{"type":"Feature",';
    let pending = '', started = false;
    const stream = Readable.from([bytes]).pipe(createGunzip()).setEncoding('utf8');
    for await (const chunk of stream) {
        size += Buffer.byteLength(chunk);
        pending += chunk;
        if (!started) {
            if (pending.length < header.length) continue;
            if (!pending.startsWith(header)) throw new Error('Invalid DOF header');
            pending = pending.slice(header.length);
            started = true;
        }
        let offset = 0, next: number;
        while ((next = pending.indexOf(separator, offset)) !== -1) {
            add(pending.slice(offset, next));
            offset = next + 1;
        }
        pending = pending.slice(offset);
        if (pending.length > 65536 || size > d.uncompressedBytes) throw new Error('Unexpected DOF feature size');
    }
    if (!started || !pending.endsWith(']}\n')) throw new Error('Truncated DOF collection');
    add(pending.slice(0, -3));
    if (count !== d.count || verified !== d.verifiedCount || count - verified !== d.unverifiedCount || size !== d.uncompressedBytes) {
        throw new Error('DOF totals disagree with manifest');
    }
    return { bins, maximum, dataset: { sha256: d.sha256, count, lastModified: manifest.source.lastModified } };
}

/** Diagnostic only. Reapply current point setbacks to the nominal rectangle,
 * including its ends and corners. No inference about flight paths or reach. */
export async function auditGlideObstacles(glide: string, obstacles: string, scenes?: Scene[]) {
    const bytes = await fs.readFile(glide), manifest: unknown = JSON.parse(bytes.toString());
    validateSource(manifest);
    if (scenes && (!Array.isArray(scenes) || !scenes.length || scenes.some(s => !s?.id || !validBounds(s.bounds)) ||
        new Set(scenes.map(s => s.id)).size !== scenes.length)) throw new Error('Invalid audit scenes');
    const input = { directory: path.dirname(glide), sourceFile: glide, manifest, manifestSha256: hash(bytes) };
    const provenance = await fs.readFile(path.join(input.directory, manifest.provenance.file));
    if (hash(provenance) !== manifest.provenance.sha256 || provenance.length !== manifest.provenance.bytes) {
        throw new Error('Glide provenance changed');
    }
    const history = JSON.parse(provenance.toString());
    const { bins, maximum, dataset } = await indexObstacles(obstacles);
    const regions = scenes?.map(s => ({ id: s.id, bounds: s.bounds, preferred: 0, purple: 0, affected: 0 }));
    const hits: Hit[] = [];
    let shards = 0, inspected = 0, preferred = 0, purple = 0, affected = 0;
    for (const shard of manifest.shards) {
        if (regions && !regions.some(s => intersects(shard.bounds, s.bounds))) continue;
        const areas = await readSourceShard(input, shard);
        shards++; inspected += areas.length;
        for (const [index, [q]] of areas.entries()) {
            const lon = (q[0] + q[2]) / 2e6, lat = (q[1] + q[3]) / 2e6;
            const selected = regions?.filter(s => inside(s.bounds, lon, lat));
            if (selected && !selected.length) continue;
            const tier = q[7], fit = `${shard.id}:${index}`;
            if (tier === 2) preferred++; else purple++;
            const sy = 6371008.8 * Math.PI / 180, sx = sy * Math.cos(lat * Math.PI / 180);
            const u = (q[2] - q[0]) * sx / 1e6, v = (q[3] - q[1]) * sy / 1e6, span = Math.hypot(u, v);
            const half = q[5] * FT / 2, radius = q[4] * FT / 2;
            if (!span || 2 * half > GLIDE_RULES.maxUsableLengthM || q[4] > GLIDE_RULES.widthFt) throw new Error(`Invalid fit dimensions ${fit}`);
            // Query beyond scene and shard edges. A point outside either
            // window can still overlap the furthest corner of this fit.
            const [w, s, e, n] = expandBounds([lon, lat, lon, lat], maximum + Math.hypot(half, radius));
            const start = hits.length;
            for (let x = bin(w); x <= bin(e); x++) for (let y = bin(s); y <= bin(n); y++) {
                for (const p of bins.get(key(x, y)) ?? []) {
                    const a = (p.lon - lon) * sx, b = (p.lat - lat) * sy;
                    const along = Math.abs(a * u + b * v) / span - half, across = Math.abs(b * u - a * v) / span - radius;
                    const separationM = Math.hypot(Math.max(0, along), Math.max(0, across));
                    const bufferM = tier === 2 ? p.preferred : p.fallback;
                    if (separationM <= bufferM) hits.push({ fit, tier, scenes: selected?.map(s => s.id), obstacle: p.id, structureType: p.structureType,
                        verified: p.verified, actionDate: p.actionDate, separationM, bufferM, insideFit: separationM === 0 });
                }
            }
            const overlap = Number(hits.length > start);
            affected += overlap;
            for (const region of selected ?? []) {
                if (tier === 2) region.preferred++; else region.purple++;
                region.affected += overlap;
            }
        }
    }
    return { glide: { sha256: input.manifestSha256, generatedAt: manifest.generatedAt,
        analysisRevision: history.analysisRevision ?? null,
        sourceInventoryAvailable: history.sourceInventoryAvailable ?? history.recovery?.sourceInventoryAvailable ?? null },
        obstacles: dataset, currentRulesSha256: hash(JSON.stringify(GLIDE_RULES)),
        shards, inspected, preferred, purple, affected, affectedObstacles: new Set(hits.map(h => h.obstacle)).size, regions, hits };
}
