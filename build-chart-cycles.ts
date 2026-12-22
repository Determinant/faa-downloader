#!/usr/bin/env node

import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { hasErrorCode } from './lib/shared/errors.ts';
import { writeFileAtomic } from './lib/shared/fs-utils.ts';
import { isRecord, readJson } from './lib/shared/build-cache.ts';
import { isCycle } from './lib/shared/cycle-retention.ts';
import { isDeepStrictEqual } from 'node:util';

type ChartCycleIndex = { schemaVersion: number; generatedAt: string; cycles: string[]; rasterCycles: string[];
    navCycles: string[]; tppCycles: string[]; supplementCycles: string[] };

const rasterManifests = ['mbtiles/manifest.json', 'mbtiles/packages/manifest.json',
    'mbtiles/chart-manifest.json', 'chart-manifest.json'];

async function hasPointer(directory: string, name: string): Promise<boolean> {
    try {
        const parts = name.split('/');
        const file = parts.pop()!;
        for (const part of parts) {
            directory = path.join(directory, part);
            if (!(await fs.lstat(directory)).isDirectory()) return false;
        }
        return (await fs.lstat(path.join(directory, file))).isFile();
    } catch (error) {
        if (hasErrorCode(error, 'ENOENT', 'ENOTDIR')) return false;
        throw error;
    }
}

export async function buildChartCycles(output = 'dist'): Promise<ChartCycleIndex> {
    const root = path.resolve(output, 'charts');
    const entries = await fs.readdir(root, { withFileTypes: true });
    const products = { rasterCycles: rasterManifests, navCycles: ['nav/manifest.json'],
        tppCycles: ['tpp/manifest.json'], supplementCycles: ['cs/catalog.json'] };
    const inventory: Omit<ChartCycleIndex, 'schemaVersion' | 'generatedAt'> = {
        cycles: [], rasterCycles: [], navCycles: [], tppCycles: [], supplementCycles: []
    };
    for (const cycle of entries.filter(entry => entry.isDirectory() && isCycle(entry.name))
        .map(entry => entry.name).sort().reverse()) {
        let available = false;
        for (const product of Object.keys(products) as (keyof typeof products)[]) {
            for (const name of products[product]) {
                if (!await hasPointer(path.join(root, cycle), name)) continue;
                inventory[product].push(cycle);
                available = true;
                break;
            }
        }
        if (available) inventory.cycles.push(cycle);
    }
    const previous = await readJson(path.join(root, 'cycles.json'));
    if (isRecord(previous) && previous.schemaVersion === 1 && typeof previous.generatedAt === 'string' &&
        Number.isFinite(Date.parse(previous.generatedAt)) &&
        Object.entries(inventory).every(([key, dates]) => isDeepStrictEqual(previous[key], dates))) {
        return previous as ChartCycleIndex;
    }
    const index = { schemaVersion: 1, generatedAt: new Date().toISOString(), ...inventory };
    await writeFileAtomic(path.join(root, 'cycles.json'), `${JSON.stringify(index, null, 2)}\n`);
    return index;
}

async function main(): Promise<void> {
    let output = 'dist';
    let help = false;
    for (const argument of process.argv.slice(2)) {
        if (argument.startsWith('--output=')) output = argument.slice('--output='.length);
        else if (argument === '--help' || argument === '-h') help = true;
        else throw new Error(`Unknown argument: ${argument}`);
    }
    if (help) {
        console.log(`Usage: npm run build:chart-cycles -- [--output=DIR]

Write DIR/charts/cycles.json with dates by available product (default: dist).
No downloads or tile rendering are performed. Publish dated files before this index.`);
        return;
    }
    if (!output.trim()) throw new Error('--output must not be empty');
    const index = await buildChartCycles(output);
    console.log(`Published cycle index: ${index.cycles.join(', ')}`);
}

const entryPath = process.argv[1] ? pathToFileURL(process.argv[1]).href : '';
if (import.meta.url === entryPath) {
    main().catch(error => {
        console.error('❌ Error:', error);
        process.exitCode = 1;
    });
}
