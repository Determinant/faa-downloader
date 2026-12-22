import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { hasErrorCode } from './errors.ts';

const LEGACY_WRITE_GRACE_MS = 60_000;

export function processIsRunning(pid: number, lockCreatedAtMs?: number): boolean {
    try {
        process.kill(pid, 0);
        // A PID can be reused after a killed builder (or in a new process namespace).
        // procfs ctime marks creation of the current process, unlike the reused PID.
        if (lockCreatedAtMs !== undefined && process.platform === 'linux') {
            try {
                const startedAt = statSync(`/proc/${pid}`).ctimeMs;
                if (startedAt > lockCreatedAtMs + 1000) return false;
            } catch (error) { if (hasErrorCode(error, 'ENOENT')) return false; }
        }
        return true;
    } catch (error) {
        return !hasErrorCode(error, 'ESRCH');
    }
}

function busy(basePath: string, pid?: number): Error {
    return new Error(`Chart build already in progress for ${path.basename(basePath)}` +
        (pid === undefined ? '' : ` (pid ${pid})`));
}

async function removeOwner(lockPath: string, marker: string): Promise<void> {
    try {
        await fs.unlink(path.join(lockPath, marker));
    } catch (error) {
        if (!hasErrorCode(error, 'ENOENT')) throw error;
    }
    try {
        // A new owner always has a different marker and a nonempty directory.
        // A delayed release/reaper therefore cannot remove its lock.
        await fs.rmdir(lockPath);
    } catch (error) {
        if (!hasErrorCode(error, 'ENOENT', 'ENOTEMPTY', 'EEXIST', 'ENOTDIR')) throw error;
    }
}

async function recoverLegacyLock(lockPath: string, basePath: string): Promise<void> {
    let text: string;
    let stat: Awaited<ReturnType<typeof fs.stat>>;
    try {
        text = await fs.readFile(lockPath, 'utf8');
        stat = await fs.stat(lockPath);
    } catch (error) {
        if (hasErrorCode(error, 'ENOENT', 'EISDIR')) return;
        throw error;
    }
    if (stat.isDirectory()) return;
    let owner: { pid?: number; token?: string } | undefined;
    try { owner = JSON.parse(text); }
    catch (error) { if (!(error instanceof SyntaxError)) throw error; }
    const pid = owner?.pid;
    if (pid !== undefined && Number.isSafeInteger(pid) && pid > 0 && typeof owner?.token === 'string' && owner.token) {
        if (processIsRunning(pid, stat.mtimeMs)) throw busy(basePath, pid);
    } else if (Date.now() - stat.mtimeMs < LEGACY_WRITE_GRACE_MS) {
        throw busy(basePath);
    }
    try {
        // Updated builders publish directories. unlink cannot remove one even
        // if another contender replaced this legacy file after we read it.
        await fs.unlink(lockPath);
    } catch (error) {
        if (!hasErrorCode(error, 'ENOENT', 'EISDIR')) throw error;
    }
}

/** An interrupted acquisition can leave a pending directory outside the live lock. */
export async function recoverPendingChartLock(lockPath: string): Promise<void> {
    let entries: string[], stat: Awaited<ReturnType<typeof fs.stat>>;
    try { entries = await fs.readdir(lockPath); stat = await fs.stat(lockPath); }
    catch (error) { if (hasErrorCode(error, 'ENOENT')) return; throw error; }
    if (!entries.length) {
        if (Date.now() - stat.mtimeMs < LEGACY_WRITE_GRACE_MS) throw busy(lockPath);
        await fs.rmdir(lockPath);
        return;
    }
    const match = entries.length === 1 && entries[0].match(/^([1-9]\d*)-[a-f0-9-]{36}\.json$/);
    if (!match) throw new Error(`Invalid chart build lock: ${lockPath}`);
    const pid = Number(match[1]);
    if (processIsRunning(pid, stat.mtimeMs)) throw busy(lockPath, pid);
    await removeOwner(lockPath, entries[0]);
}

export async function acquireChartBuildLock(basePath: string): Promise<() => Promise<void>> {
    const lockPath = `${basePath}.build.lock`;
    const owner = { pid: process.pid, token: randomUUID() };
    const marker = `${owner.pid}-${owner.token}.json`;
    // A new cycle may be reconciled before it has any raster sources.
    await fs.mkdir(path.dirname(lockPath), { recursive: true });
    const pending = await fs.mkdtemp(`${lockPath}.pending-`);
    let acquired = false;
    try {
        await fs.writeFile(path.join(pending, marker), `${JSON.stringify(owner)}\n`, { mode: 0o600 });
        for (let attempt = 0; attempt < 4; attempt += 1) {
            try {
                // Publish a fully initialized, nonempty directory atomically.
                // rename can replace an empty directory left by interrupted cleanup.
                await fs.rename(pending, lockPath);
                acquired = true;
                return () => removeOwner(lockPath, marker);
            } catch (error) {
                if (!hasErrorCode(error, 'EEXIST', 'ENOTEMPTY', 'ENOTDIR')) throw error;
            }
            let entries: string[];
            try {
                entries = await fs.readdir(lockPath);
            } catch (error) {
                if (hasErrorCode(error, 'ENOENT')) continue;
                if (!hasErrorCode(error, 'ENOTDIR')) throw error;
                await recoverLegacyLock(lockPath, basePath);
                continue;
            }
            if (entries.length === 0) continue;
            const match = entries.length === 1 && entries[0].match(/^([1-9]\d*)-[a-f0-9-]{36}\.json$/);
            const pid = match ? Number(match[1]) : NaN;
            if (!Number.isSafeInteger(pid)) throw new Error(`Invalid chart build lock: ${lockPath}`);
            if (processIsRunning(pid, (await fs.stat(lockPath)).mtimeMs)) throw busy(basePath, pid);
            await removeOwner(lockPath, entries[0]);
        }
        throw new Error(`Could not acquire chart build lock for ${path.basename(basePath)}`);
    } finally {
        if (!acquired) await fs.rm(pending, { recursive: true, force: true });
    }
}
