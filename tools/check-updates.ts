#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { hasErrorCode } from '../lib/shared/errors.ts';
import { readJson, readVerifiedJson } from '../lib/shared/build-cache.ts';
import { pruneChartCycles, DEFAULT_RETAIN_CHART_CYCLES } from '../lib/charts/chart-retention.ts';
import { faaEffectiveDate } from '../lib/shared/faa-effective-date.ts';
import { inspectAim, inspectFar, type FarSnapshot } from '../lib/readers/reader-sources.ts';
import { writeFileAtomic } from '../lib/shared/fs-utils.ts';
import { buildMagneticModel } from '../lib/nav/magnetic-model.ts';
import { discoverTerrainProducts, type TerrainProduct, type TerrainInput } from '../lib/terrain/terrain-source.ts';

export function terrainChanges(previous: Omit<TerrainInput, 'file'>[], current: TerrainProduct[]) {
    const before = new Map(previous.map(s => [s.id, s]));
    const ids = new Set(current.map(s => s.id));
    if (!previous.length || !current.length || before.size !== previous.length || ids.size !== current.length) {
        throw new Error('Invalid terrain inventory');
    }
    const changed = current.filter(s => {
        const old = before.get(s.id);
        return !old || s.url !== old.url || s.etag !== old.etag || s.byteLength !== old.byteLength ||
            s.metadata.url !== old.metadata.url || s.metadata.etag !== old.metadata.etag ||
            s.metadata.byteLength !== old.metadata.byteLength;
    });
    return { total: ids.size, changed: changed.map(s => s.id), removed: [...before.keys()].filter(id => !ids.has(id)) };
}

async function provenance(root: string) {
    const directory = path.join(root, 'terrain');
    const manifest = JSON.parse(await fs.readFile(path.join(directory, 'manifest.json'), 'utf8'));
    const { file, sha256, bytes, byteLength } = manifest.provenance;
    if (path.basename(file) !== file) throw new Error('Invalid provenance path');
    const data = await readVerifiedJson(path.join(directory, file), { sha256, bytes: bytes ?? byteLength });
    if (!data) throw new Error(`Invalid terrain provenance`);
    return data as { sources: TerrainInput[] };
}

async function maintenance(output: string, origin: string, checkedAt: string) {
    const regions = JSON.parse(await fs.readFile(new URL('../data/terrain-regions.json', import.meta.url), 'utf8'));
    const elevation = await provenance(origin);
    const terrain = terrainChanges(elevation.sources, await discoverTerrainProducts(regions));
    const { model, validFrom, validUntil } = await buildMagneticModel(checkedAt.slice(0, 10));
    const aq = { snapshots: 0, bytes: 0 };
    const directory = path.join(output, 'route-history');
    for (const file of await fs.readdir(directory).catch(error => {
        if (hasErrorCode(error, 'ENOENT')) return [];
        throw error;
    })) {
        if (!/^[a-f0-9]{64}\.sqlite\.zst$/.test(file)) continue;
        aq.snapshots++;
        aq.bytes += (await fs.stat(path.join(directory, file))).size;
    }
    const review = [];
    if (terrain.changed.length || terrain.removed.length) review.push('terrain');
    if (checkedAt < validFrom || Date.parse(validUntil) - Date.parse(checkedAt) <= 180 * 86400000) review.push('wmm');
    return { checkedAt, terrain,
        magnetic: { model, validFrom, validUntil }, aq, review };
}

export async function checkUpdates({ output, product, origin = path.join(output, 'charts'), reviewed }:
    { output: string; product: string; origin?: string; reviewed?: string }) {
    if (!['aim', 'far', 'maintenance'].includes(product)) throw new Error('Choose far, aim or maintenance');
    const file = path.join(output, 'checks', product + '.json');
    const previous = await readJson(file) as { snapshot?: FarSnapshot; fingerprint: string; accepted?: string };
    const checkedAt = new Date().toISOString();
    async function readerCheck() {
        const { snapshot, fingerprint } = product === 'aim'
            ? await inspectAim(path.resolve(output, 'readers', 'aim'))
            : await inspectFar(previous?.snapshot);
        if (reviewed && (reviewed !== fingerprint || reviewed !== previous?.fingerprint)) {
            throw new Error('Review must name the last observed and still current content fingerprint');
        }
        const accepted = reviewed ?? previous?.accepted;
        return { checkedAt, snapshot, fingerprint, accepted, review: accepted === fingerprint ? [] : [product] };
    }
    const report = product === 'maintenance' ? await maintenance(output, origin, checkedAt) : await readerCheck();
    await writeFileAtomic(file, JSON.stringify(report, null, 2) + '\n');
    console.log(`${product} checked at ${checkedAt}, report ${file}`);
    if (report.review.length) console.warn('Review required:', report.review.join(', '));
    return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    const { values } = parseArgs({ options: { output: { type: 'string', default: 'dist' }, origin: { type: 'string' },
        product: { type: 'string' }, 'prune-private': { type: 'boolean' }, reviewed: { type: 'string' }, help: { type: 'boolean', short: 'h' } } });
    if (values.help) console.log('npm run check:updates -- --product=far|aim|maintenance [--origin=CHARTS] [--reviewed=HASH]');
    else {
        if (values['prune-private'] && (values.product !== 'maintenance' || !values.origin ||
            path.resolve(values.origin) === path.resolve(values.output, 'charts'))) {
            throw new Error('Private retention requires maintenance and a separate public origin');
        }
        await checkUpdates({ ...values, product: values.product ?? '' });
        if (values['prune-private']) {
            await pruneChartCycles(values.output, DEFAULT_RETAIN_CHART_CYCLES, faaEffectiveDate());
        }
    }
}
