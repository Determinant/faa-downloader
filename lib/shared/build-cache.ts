import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { hasErrorCode } from './errors.ts';
import { sha256File, writeFileAtomic } from './fs-utils.ts';

export type FileIdentity = { bytes: number; sha256: string };

export function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Parsing alone establishes no schema or content identity. */
export async function readJson(file: string): Promise<unknown> {
    try { return JSON.parse(await fs.readFile(file, 'utf8')); }
    catch (error) {
        if (hasErrorCode(error, 'ENOENT') || error instanceof SyntaxError) return;
        throw error;
    }
}

/** Missing or damaged cache entries are misses; filesystem failures remain errors. */
export async function matchesFile(file: string, identity: unknown): Promise<boolean> {
    if (!isRecord(identity) || !Number.isSafeInteger(identity.bytes) || Number(identity.bytes) < 0 ||
        typeof identity.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(identity.sha256)) return false;
    try {
        const stat = await fs.stat(file);
        return stat.isFile() && stat.size === identity.bytes && await sha256File(file) === identity.sha256;
    } catch (error) { if (hasErrorCode(error, 'ENOENT')) return false; throw error; }
}

export async function matchesArtifacts(directory: string, artifacts: unknown): Promise<boolean> {
    if (!Array.isArray(artifacts) || !artifacts.length) return false;
    for (const artifact of artifacts) {
        if (!isRecord(artifact) || typeof artifact.file !== 'string' || path.basename(artifact.file) !== artifact.file ||
            !await matchesFile(path.join(directory, artifact.file), artifact)) return false;
    }
    return true;
}

/** Verify the delivered bytes; callers still establish the document's schema. */
export async function readVerifiedJson(file: string, identity: unknown): Promise<unknown> {
    if (!isRecord(identity) || typeof identity.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(identity.sha256)) return;
    try {
        const contents = await fs.readFile(file);
        if (contents.length !== identity.bytes || createHash('sha256').update(contents).digest('hex') !== identity.sha256) return;
        return JSON.parse(contents.toString('utf8'));
    } catch (error) {
        if (hasErrorCode(error, 'ENOENT') || error instanceof SyntaxError) return;
        throw error;
    }
}

export function buildFingerprint(inputs: unknown): string {
    return checksum(JSON.stringify(inputs));
}

function checksum(contents: string): string {
    return createHash('sha256').update(contents).digest('hex');
}

// Receipts stay in the local build cache. Verify the published JSON itself before
// trusting its file identities or page indexes, including after an interrupted build.
// T is the caller's versioned output schema; this verifies bytes, not that schema.
export async function readCachedJson<T>(file: string, receiptFile: string, inputSha256: string): Promise<T | undefined> {
    try {
        const receipt = JSON.parse(await fs.readFile(receiptFile, 'utf8'));
        if (receipt?.schemaVersion !== 1 || receipt.inputSha256 !== inputSha256) return;
        const contents = await fs.readFile(file, 'utf8');
        if (checksum(contents) !== receipt.outputSha256) return;
        return JSON.parse(contents);
    } catch (error) {
        if (hasErrorCode(error, 'ENOENT') || error instanceof SyntaxError) return;
        throw error;
    }
}

// Small structured keys let offline readers verify the inputs (e.g. exact
// analysis bounds). Existing digest-only receipts keep their original format.
type CacheKey = string | Record<string, unknown>;
async function writeReceipt(file: string, key: CacheKey, outputSha256: string) {
    const input = typeof key === 'string' ? { inputSha256: key } : { inputSha256: buildFingerprint(key), inputs: key };
    await writeFileAtomic(file, JSON.stringify({ schemaVersion: 1, ...input, outputSha256 }) + '\n');
}

export async function writeCachedJson(file: string, receiptFile: string, key: CacheKey, value: unknown): Promise<void> {
    const contents = `${JSON.stringify(value)}\n`;
    await writeFileAtomic(file, contents);
    await writeReceipt(receiptFile, key, checksum(contents));
}

/** Record an already atomically published document without rewriting it. */
export async function recordCachedJson(file: string, receiptFile: string, key: CacheKey): Promise<void> {
    await writeReceipt(receiptFile, key, await sha256File(file));
}

/** A separately scheduled producer has already selected the input version.
 * Verify its output without treating that version as a new upstream check. */
export async function readRecordedJson<T>(file: string, receiptFile: string) {
    const receipt = await readJson(receiptFile);
    if (!isRecord(receipt) || typeof receipt.inputSha256 !== 'string' ||
        !/^[a-f0-9]{64}$/.test(receipt.inputSha256)) return;
    const value = await readCachedJson<T>(file, receiptFile, receipt.inputSha256);
    if (value) return { value, inputSha256: receipt.inputSha256 };
}
