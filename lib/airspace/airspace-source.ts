import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { AIRSPACE_LIMITS, AIRSPACE_SOURCES, isAirspaceFeature, normalizeAirspace,
    type AirspaceFeature, type AirspaceSnapshot, type AirspaceSource } from './airspace.ts';
import { buildFingerprint, isRecord, readCachedJson, writeCachedJson } from '../shared/build-cache.ts';
import { mapWithConcurrency } from '../shared/concurrency.ts';
import { downloadUserAgent } from '../shared/http-download.ts';

type Source = typeof AIRSPACE_SOURCES[number];
const PAGE_SIZE = 50;
class AirspacePageSizeError extends Error {}

async function retryDelay(interval: string | null | undefined) {
    const requested = interval && /^\d+$/.test(interval.trim()) ? Number(interval) * 1000
        : interval ? Date.parse(interval) - Date.now() : NaN;
    const wait = Number.isNaN(requested) ? 60_000 : Math.max(1000, requested);
    if (wait > 120_000) throw new Error('FAA airspace retry interval exceeds the 120-second retry budget; defer this build');
    console.log(`FAA airspace request delayed; retrying after ${Math.ceil(wait / 1000)} seconds`);
    await delay(wait);
}

async function json(url: string, fetcher: typeof fetch, maxBytes: number, attempt = 0): Promise<unknown> {
    const response = await fetcher(url, { headers: { 'user-agent': downloadUserAgent('airspace'), 'cache-control': 'no-cache' },
        signal: AbortSignal.timeout(120_000) });
    if (!response.ok) {
        await response.body?.cancel();
        if ([429, 502, 503, 504].includes(response.status) && attempt < 4) {
            await retryDelay(response.headers.get('retry-after'));
            return json(url, fetcher, maxBytes, attempt + 1);
        }
        throw new Error(`FAA airspace request failed (${response.status}): ${url}`);
    }
    if (!response.body) throw new Error('FAA airspace response has no body');
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    for await (const chunk of response.body) {
        bytes += chunk.byteLength;
        if (bytes > maxBytes) throw new AirspacePageSizeError('FAA airspace response exceeds its byte limit');
        chunks.push(chunk);
    }
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (isRecord(value) && isRecord(value.error) && value.error.code === 429 && attempt < 4) {
        const seconds = JSON.stringify(value.error).match(/Retry after (\d+) sec/i)?.[1];
        await retryDelay(response.headers.get('retry-after') ?? seconds);
        return json(url, fetcher, maxBytes, attempt + 1);
    }
    if (!isRecord(value) || value.error) throw new Error(`FAA airspace returned an invalid response: ${url}`);
    return value;
}

async function edition(source: Source, fetcher: typeof fetch) {
    const value = await json(`${source.url}?f=json`, fetcher, 1024 * 1024);
    if (!isRecord(value) || value.name !== source.id || !isRecord(value.editingInfo) ||
        !Number.isSafeInteger(value.editingInfo.lastEditDate) || Number(value.editingInfo.lastEditDate) <= 0) {
        throw new Error(`FAA airspace has no valid edition: ${source.id}`);
    }
    return Number(value.editingInfo.lastEditDate);
}

async function objectIds(source: Source, fetcher: typeof fetch) {
    const params = new URLSearchParams({ f: 'json', where: source.where, returnIdsOnly: 'true' });
    const value = await json(`${source.url}/query?${params}`, fetcher, 1024 * 1024);
    if (!isRecord(value) || value.objectIdFieldName !== 'OBJECTID' || !Array.isArray(value.objectIds) ||
        !value.objectIds.length || value.objectIds.length > AIRSPACE_LIMITS.records ||
        value.exceededTransferLimit === true || !value.objectIds.every(id => Number.isSafeInteger(id) && id > 0) ||
        new Set(value.objectIds).size !== value.objectIds.length) throw new Error(`Incomplete FAA airspace object index: ${source.id}`);
    return (value.objectIds as number[]).sort((a, b) => a - b);
}

/** Enumerate every object before paging, then recheck both complete source identities. */
export async function acquireAirspace(cache: string, fetcher = globalThis.fetch): Promise<AirspaceSnapshot> {
    await fs.mkdir(cache, { recursive: true });
    const before = await Promise.all(AIRSPACE_SOURCES.map(async source => ({ updatedAt: await edition(source, fetcher),
        ids: await objectIds(source, fetcher) })));
    const prepared = await mapWithConcurrency(AIRSPACE_SOURCES, 2, async (source, index) => {
        const { updatedAt, ids } = before[index];
        const fingerprint = buildFingerprint({ version: 1, source, updatedAt, ids });
        const file = path.join(cache, `${source.id}.json`), receipt = `${file}.build.json`;
        const saved = await readCachedJson<AirspaceSource>(file, receipt, fingerprint);
        if (saved && saved.id === source.id && saved.url === source.url && saved.updatedAt === updatedAt &&
            saved.features?.length === ids.length && saved.features.every((feature, i) => feature.attributes.OBJECTID === ids[i])) {
            normalizeAirspace(saved);
            return { data: saved, file, receipt, fingerprint };
        }
        const features: AirspaceFeature[] = [];
        let totalBytes = 0;
        console.log(`Acquiring ${source.id}: ${ids.length} volumes`);
        const readPage = async (requested: number[]): Promise<AirspaceFeature[]> => {
            const params = new URLSearchParams({ f: 'json', where: source.where, objectIds: requested.join(','),
                outFields: '*', outSR: '4326', returnGeometry: 'true', orderByFields: 'OBJECTID' });
            let page: unknown;
            try { page = await json(`${source.url}/query?${params}`, fetcher, 32 * 1024 * 1024); }
            catch (error) {
                if (!(error instanceof AirspacePageSizeError) || requested.length === 1) throw error;
                const middle = Math.ceil(requested.length / 2);
                return [...await readPage(requested.slice(0, middle)), ...await readPage(requested.slice(middle))];
            }
            if (!isRecord(page) || page.exceededTransferLimit === true || !Array.isArray(page.features) ||
                page.features.length !== requested.length || !page.features.every(isAirspaceFeature)) {
                throw new Error(`Incomplete FAA airspace page: ${source.id}`);
            }
            const ordered = (page.features as AirspaceFeature[]).sort((a, b) => Number(a.attributes.OBJECTID) - Number(b.attributes.OBJECTID));
            if (ordered.some((feature, i) => feature.attributes.OBJECTID !== requested[i])) throw new Error(`FAA airspace page identity mismatch: ${source.id}`);
            totalBytes += Buffer.byteLength(JSON.stringify(page));
            if (totalBytes > AIRSPACE_LIMITS.sourceBytes) throw new Error('FAA airspace source exceeds its byte limit');
            return ordered;
        };
        for (let start = 0; start < ids.length; start += PAGE_SIZE) {
            features.push(...await readPage(ids.slice(start, start + PAGE_SIZE)));
        }
        const data: AirspaceSource = { id: source.id, url: source.url, updatedAt, features };
        normalizeAirspace(data);
        console.log(`Acquired ${source.id}: ${features.length} volumes, ${totalBytes} source bytes`);
        return { data, file, receipt, fingerprint };
    });
    for (const [index, source] of AIRSPACE_SOURCES.entries()) {
        const ids = await objectIds(source, fetcher), updatedAt = await edition(source, fetcher);
        if (updatedAt !== before[index].updatedAt || JSON.stringify(ids) !== JSON.stringify(before[index].ids)) {
            throw new Error(`FAA airspace changed during acquisition: ${source.id}`);
        }
    }
    for (const item of prepared) await writeCachedJson(item.file, item.receipt, item.fingerprint, item.data);
    return { schemaVersion: 1, checkedAt: new Date().toISOString(), sources: prepared.map(item => item.data) };
}
