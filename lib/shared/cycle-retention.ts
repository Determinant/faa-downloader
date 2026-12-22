import fs from 'node:fs/promises';
import path from 'node:path';
import { hasErrorCode } from './errors.ts';
import { isRecord, matchesArtifacts, readJson } from './build-cache.ts';

export const DEFAULT_RETAIN_CYCLES = 2;
export type CycleProduct = 'nav' | 'mbtiles' | 'tpp' | 'cs';
export type CycleWindow = { through: string; oldest?: string };

export function parseRetainCycles(value: string): number {
    const count = Number(value);
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(count) || count < 1) {
        throw new Error('--retain-cycles must be a positive integer');
    }
    return count;
}

export function isCycle(value: string): boolean {
    const date = new Date(`${value}T00:00:00Z`);
    return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(date.getTime()) &&
        date.toISOString().slice(0, 10) === value;
}

export function includesCycle(window: CycleWindow, cycle: string): boolean {
    return cycle <= window.through && (!window.oldest || cycle >= window.oldest);
}

/** Pending editions can bound work, but only published editions authorize deletion. */
export async function productCycleWindow(output: string, product: CycleProduct, retain: number,
    through: string, pending: Iterable<string> = []): Promise<CycleWindow> {
    parseRetainCycles(String(retain));
    if (!isCycle(through)) throw new Error(`Invalid retention cutoff: ${through}`);
    const root = path.join(output, 'charts');
    const entries = await fs.readdir(root, { withFileTypes: true }).catch(error => {
        if (hasErrorCode(error, 'ENOENT')) return [];
        throw error;
    });
    const completed = new Set([...pending].filter(cycle => isCycle(cycle) && cycle <= through));
    for (const entry of entries) {
        if (!entry.isDirectory() || !isCycle(entry.name) || entry.name > through) continue;
        const pointer = path.join(root, entry.name, product, product === 'cs' ? 'catalog.json' : 'manifest.json');
        const published = await fs.lstat(pointer).catch(error => {
            if (hasErrorCode(error, 'ENOENT')) return undefined;
            throw error;
        });
        if (published?.isFile()) completed.add(entry.name);
    }
    const newest = [...completed].sort().reverse().slice(0, retain);
    if (product === 'nav' && newest.length === retain) {
        for (const cycle of newest) await verifyNavigation(path.join(root, cycle, product), cycle);
    }
    return { through, oldest: newest[retain - 1] };
}

export async function verifyNavigation(directory: string, cycle: string): Promise<void> {
    const pointer = path.join(directory, 'manifest.json');
    const invalid = new Error(`Invalid retained navigation: ${pointer}`);
    if (!(await fs.lstat(directory)).isDirectory() || !(await fs.lstat(pointer)).isFile()) throw invalid;
    const manifest = await readJson(pointer);
    if (!isRecord(manifest) || manifest.schemaVersion !== 3 || manifest.effectiveDate !== cycle ||
        !Array.isArray(manifest.products)) throw invalid;
    const required = new Set(['airports', 'fixes', 'navaids', 'airways', 'preferred-routes',
        'terminal-procedures', 'magnetic-model']);
    const files = new Set<string>(), ids = new Set<string>();
    for (const product of manifest.products) {
        if (!isRecord(product) || typeof product.id !== 'string' || ids.has(product.id) ||
            typeof product.file !== 'string' || path.basename(product.file) !== product.file ||
            files.has(product.file) || !(Number(product.bytes) > 0) ||
            !(await fs.lstat(path.join(directory, product.file)).catch(error => {
                if (!hasErrorCode(error, 'ENOENT')) throw error;
                return undefined;
            }))?.isFile()) throw invalid;
        required.delete(product.id);
        files.add(product.file);
        ids.add(product.id);
    }
    if (required.size || !await matchesArtifacts(directory, manifest.products)) throw invalid;
}
