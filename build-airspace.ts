#!/usr/bin/env node

import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { acquireChartBuildLock } from './lib/shared/chart-build-lock.ts';
import { buildFingerprint, matchesArtifacts, readCachedJson, writeCachedJson } from './lib/shared/build-cache.ts';
import { publishGeneration, stageArtifact, type Artifact } from './lib/shared/publication.ts';
import { AIRSPACE_LIMITS, isAirspaceSnapshot, normalizeAirspace, type AirspaceSource, type AirspaceVolume } from './lib/airspace/airspace.ts';
import { acquireAirspace } from './lib/airspace/airspace-source.ts';

export type AirspaceSourceIdentity = { id: AirspaceSource['id']; url: string; updatedAt: number; sha256: string; count: number };
export type AirspaceDataset = Artifact & { source: AirspaceSourceIdentity; format: 'zlayer-airspace'; compression: 'gzip';
    bounds: [number, number, number, number]; uncompressedBytes: number; count: number };
export type AirspaceManifest = { schemaVersion: 1; type: 'ZLayerAirspaceManifest'; generatedAt: string; checkedAt: string;
    horizontalDatum: 'WGS84'; sources: AirspaceSourceIdentity[]; datasets: AirspaceDataset[] };

/** Whole polygons stay intact. Geographic buckets keep route downloads local. */
async function stageAirspace(directory: string, source: AirspaceSourceIdentity, volumes: AirspaceVolume[]): Promise<AirspaceDataset[]> {
    const groups = new Map<string, AirspaceVolume[]>(), datasets: AirspaceDataset[] = [];
    for (const volume of volumes) {
        const [west, south, east, north] = volume.bounds;
        const cell = `${Math.min(35, Math.floor(((west + east) / 2 + 180) / 10))}-${Math.min(17, Math.floor(((south + north) / 2 + 90) / 10))}`;
        const group = groups.get(cell) ?? []; group.push(volume); groups.set(cell, group);
    }
    const stage = async (key: string, records: AirspaceVolume[]) => {
        const document = { schemaVersion: 1, type: 'ZLayerAirspace', source, volumes: records };
        const raw = Buffer.from(`${JSON.stringify(document)}\n`);
        const compressed = raw.length <= AIRSPACE_LIMITS.rawBytes ? gzipSync(raw, { level: 9 }) : undefined;
        if (!compressed || compressed.length > AIRSPACE_LIMITS.bytes || records.length > 128) {
            if (records.length === 1) throw new Error(`Airspace polygon exceeds delivery limits: ${records[0].id}`);
            const middle = Math.ceil(records.length / 2);
            await stage(`${key}-0`, records.slice(0, middle)); await stage(`${key}-1`, records.slice(middle));
            return;
        }
        const artifact = await stageArtifact(directory, `airspace-${source.id === 'Class_Airspace' ? 'class' : 'sua'}-${key}.json.gz`, compressed);
        const bounds: AirspaceDataset['bounds'] = [Math.min(...records.map(v => v.bounds[0])), Math.min(...records.map(v => v.bounds[1])),
            Math.max(...records.map(v => v.bounds[2])), Math.max(...records.map(v => v.bounds[3]))];
        datasets.push({ ...artifact, source, bounds, format: 'zlayer-airspace', compression: 'gzip', uncompressedBytes: raw.length, count: records.length });
    };
    for (const [key, records] of [...groups].sort(([a], [b]) => a < b ? -1 : 1)) await stage(key, records);
    return datasets;
}

export async function buildAirspace(options: { output: string; sourceFile?: string; fetch?: typeof globalThis.fetch }) {
    const output = path.resolve(options.output), cache = path.join(output, 'airspace-cache');
    const target = path.join(output, 'charts', 'airspace'), receipt = path.join(cache, 'manifest.build.json');
    const manifestFile = path.join(target, 'manifest.json');
    const release = await acquireChartBuildLock(cache);
    let work: string | undefined;
    try {
        let snapshot: unknown;
        if (options.sourceFile) {
            if ((await fs.stat(options.sourceFile)).size > AIRSPACE_LIMITS.sourceBytes) throw new Error('Airspace snapshot exceeds its byte limit');
            snapshot = JSON.parse(await fs.readFile(options.sourceFile, 'utf8'));
        } else snapshot = await acquireAirspace(cache, options.fetch);
        if (!isAirspaceSnapshot(snapshot)) throw new Error('Invalid or incomplete FAA airspace source snapshot');
        const sources: AirspaceSourceIdentity[] = snapshot.sources.map(source => ({ id: source.id, url: source.url,
            updatedAt: source.updatedAt, sha256: buildFingerprint(source), count: source.features.length }));
        const fingerprint = buildFingerprint({ builder: 2, sources });
        const cached = await readCachedJson<AirspaceManifest>(manifestFile, receipt, fingerprint);
        if (cached && await matchesArtifacts(target, cached.datasets)) {
            const manifest = { ...cached, checkedAt: snapshot.checkedAt };
            await writeCachedJson(manifestFile, receipt, fingerprint, manifest);
            console.log('Airspace is already current; source check refreshed');
            return manifest;
        }
        await fs.mkdir(path.dirname(target), { recursive: true });
        work = await fs.mkdtemp(path.join(path.dirname(target), '.airspace-'));
        const datasets: AirspaceDataset[] = [];
        for (const [i, source] of snapshot.sources.entries()) {
            const volumes = normalizeAirspace(source);
            datasets.push(...await stageAirspace(work, sources[i], volumes));
        }
        if (datasets.length > 512) throw new Error('Airspace exceeds the package limit');
        const manifest: AirspaceManifest = { schemaVersion: 1, type: 'ZLayerAirspaceManifest', generatedAt: new Date().toISOString(),
            checkedAt: snapshot.checkedAt, horizontalDatum: 'WGS84', sources, datasets };
        await publishGeneration(work, target, manifest);
        await writeCachedJson(manifestFile, receipt, fingerprint, manifest);
        // Keep immutable predecessors for readers which acquired the prior manifest.
        console.log(`Airspace ready: ${datasets.reduce((n, d) => n + d.count, 0)} volumes, ${datasets.reduce((n, d) => n + d.bytes, 0)} compressed bytes`);
        return manifest;
    } finally {
        if (work) await fs.rm(work, { recursive: true, force: true });
        await release();
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    const options: Parameters<typeof buildAirspace>[0] = { output: 'dist' };
    for (const arg of process.argv.slice(2)) {
        if (arg === '--help' || arg === '-h') {
            console.log('Usage: build-airspace.ts [--output=dist] [--source=SNAPSHOT.json]\nBuilds complete FAA Class B/C/D and SUA, independently of chart editions.');
            process.exit(0);
        }
        if (arg.startsWith('--output=')) options.output = arg.slice('--output='.length);
        else if (arg.startsWith('--source=')) options.sourceFile = arg.slice('--source='.length);
        else throw new Error(`Unknown argument: ${arg}`);
    }
    if (!options.output.trim() || options.sourceFile !== undefined && !options.sourceFile.trim()) throw new Error('Build paths must not be empty');
    await buildAirspace(options);
}
