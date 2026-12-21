#!/usr/bin/env node
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { JSDOM } from 'jsdom';
import { findReferences } from '../download-aim.ts';
import { aimEdition } from '../lib/aim-theme.ts';
import { readJson, readVerifiedJson, buildFingerprint } from '../lib/build-cache.ts';
import { mapWithConcurrency } from '../lib/concurrency.ts';
import { FAR_SUPPLEMENTS } from '../lib/far-supplements.ts';
import { writeFileAtomic } from '../lib/fs-utils.ts';
import { GLIDE_RULES } from '../lib/glide-model.ts';
import { buildMagneticModel } from '../lib/magnetic-model.ts';
import { fetchEcfrChapterXml, resolveLatestDateForTitle } from '../lib/sources.ts';
import { discoverTerrainProducts, type TerrainProduct, type TerrainInput } from '../lib/terrain-source.ts';

const sha = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const aim = new URL('https://www.faa.gov/air_traffic/publications/atpubs/aim_html/');
const graphics = 'https://www.govinfo.gov/bulkdata/ECFR/title-14/ECFR-title14-graphics.zip';
async function request(url: string | URL, method = 'GET') {
    const response = await fetch(url, { method, headers: { 'user-agent': 'faa-downloader update check/1.0' },
        signal: AbortSignal.timeout(120_000) });
    if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
    return response;
}

// The FAA edge injects location-specific scripts into otherwise identical pages.
// Hash the publication itself, including markup, links and figure references.
export function aimPageDigest(html: string): string {
    const main = JSDOM.fragment(html).querySelector('main');
    if (!main) throw new Error('Missing AIM publication content');
    for (const element of main.querySelectorAll('script, noscript')) element.remove();
    return sha(main.outerHTML);
}

async function checkAim() {
    const url = new URL('index.html', aim);
    const cover = await (await request(url)).text();
    const edition = aimEdition(cover);
    if (!/^Effective:/i.test(edition)) throw new Error('Missing AIM effective date');
    const links = [...findReferences(cover, url, aim)].filter(href => href.startsWith(aim.href) &&
        href !== url.href && href.endsWith('.html')).sort();
    if (!links.length) throw new Error('Empty AIM contents');
    const pages = await mapWithConcurrency(links, 3, async href => {
        const html = await (await request(href)).text();
        if (!/<html\b/i.test(html)) throw new Error(`Invalid AIM page: ${href}`);
        return [href.slice(aim.href.length), aimPageDigest(html)];
    });
    return { edition, cover: aimPageDigest(cover), pages: Object.fromEntries(pages) };
}

type FarSnapshot = { dates: Record<number, string>; xml: Record<string, string>; graphics: {
    modified: string; bytes: number; sha256: string } };

async function checkFar(previous?: FarSnapshot): Promise<FarSnapshot> {
    const dates = { 14: await resolveLatestDateForTitle(14), 49: await resolveLatestDateForTitle(49) };
    const xml: Record<string, string> = {};
    for (const source of [{ title: 14, chapter: 'I', part: '' }, ...FAR_SUPPLEMENTS.map(s => ({ ...s, title: 49 }))]) {
        const key = [source.title, source.chapter, source.part].filter(Boolean).join('/');
        const date = dates[source.title];
        xml[key] = previous?.dates[source.title] === date && previous.xml[key] ? previous.xml[key]
            : sha(await fetchEcfrChapterXml({ ...source, date }));
    }
    const head = await request(graphics, 'HEAD');
    const modified = head.headers.get('last-modified'), bytes = Number(head.headers.get('content-length'));
    if (!modified || !Number.isFinite(Date.parse(modified)) || !Number.isSafeInteger(bytes) || bytes <= 0) {
        throw new Error('Missing GovInfo graphics metadata');
    }
    let sha256 = previous?.graphics?.sha256;
    if (!sha256 || previous.graphics.modified !== modified || previous.graphics.bytes !== bytes) {
        const zip = Buffer.from(await (await request(graphics)).arrayBuffer());
        if (zip.length !== bytes || zip.readUInt32LE(0) !== 0x04034b50) throw new Error('Invalid GovInfo graphics archive');
        sha256 = sha(zip);
    }
    return { dates, xml, graphics: { modified, bytes, sha256 } };
}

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

async function provenance(root: string, family: 'terrain' | 'glide') {
    const directory = path.join(root, family);
    const manifest = JSON.parse(await fs.readFile(path.join(directory, 'manifest.json'), 'utf8'));
    const { file, sha256, bytes, byteLength } = manifest.provenance;
    if (path.basename(file) !== file) throw new Error('Invalid provenance path');
    const data = await readVerifiedJson(path.join(directory, file), { sha256, bytes: bytes ?? byteLength });
    if (!data) throw new Error(`Invalid ${family} provenance`);
    return { manifest, data: data as {
        sources?: Omit<TerrainInput, 'file'>[]; recovery?: { sourceInventoryAvailable?: boolean };
        regions?: { sources: Record<string, { sha256: string; bytes: number }[]> }[];
    } };
}

async function maintenance(output: string, origin: string, checkedAt: string) {
    const regions = JSON.parse(await fs.readFile(new URL('../data/terrain-regions.json', import.meta.url), 'utf8'));
    const elevation = await provenance(origin, 'terrain'), glide = await provenance(origin, 'glide');
    const terrain = terrainChanges(elevation.data.sources, await discoverTerrainProducts(regions));
    const sourceInventoryAvailable = glide.data.recovery?.sourceInventoryAvailable !== false &&
        Boolean(glide.data.regions?.length) && glide.data.regions.every(region => region.sources &&
            Object.keys(region.sources).length && Object.values(region.sources).every(assets =>
                assets.every(asset => /^[a-f0-9]{64}$/.test(asset.sha256) && asset.bytes > 0)));
    const rulesChanged = !isDeepStrictEqual(glide.manifest.rules, GLIDE_RULES);
    const { model, validFrom, validUntil } = await buildMagneticModel(checkedAt.slice(0, 10));
    const aq = { snapshots: 0, bytes: 0 };
    const directory = path.join(output, 'route-history');
    for (const file of await fs.readdir(directory).catch(error => {
        if (error.code === 'ENOENT') return [];
        throw error;
    })) {
        if (!/^[a-f0-9]{64}\.sqlite\.zst$/.test(file)) continue;
        aq.snapshots++;
        aq.bytes += (await fs.stat(path.join(directory, file))).size;
    }
    const review = [];
    if (terrain.changed.length || terrain.removed.length) review.push('terrain');
    if (!sourceInventoryAvailable || rulesChanged) review.push('glide');
    if (checkedAt < validFrom || Date.parse(validUntil) - Date.parse(checkedAt) <= 180 * 86400000) review.push('wmm');
    return { checkedAt, terrain, glide: { generatedAt: glide.manifest.generatedAt, sourceInventoryAvailable, rulesChanged },
        magnetic: { model, validFrom, validUntil }, aq, review };
}

export async function checkUpdates({ output, product, origin = path.join(output, 'charts'), reviewed }:
    { output: string; product: string; origin?: string; reviewed?: string }) {
    if (!['aim', 'far', 'maintenance'].includes(product)) throw new Error('Choose far, aim or maintenance');
    const file = path.join(output, 'checks', product + '.json');
    const previous = await readJson(file) as { snapshot?: FarSnapshot; fingerprint: string; accepted?: string };
    const checkedAt = new Date().toISOString();
    async function readerCheck() {
        const snapshot = product === 'aim' ? await checkAim() : await checkFar(previous?.snapshot);
        // A later eCFR availability date can describe identical chapter and part bytes.
        const fingerprint = buildFingerprint('xml' in snapshot ? [snapshot.xml, snapshot.graphics.sha256] : snapshot);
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
        product: { type: 'string' }, reviewed: { type: 'string' }, help: { type: 'boolean', short: 'h' } } });
    if (values.help) console.log('npm run check:updates -- --product=far|aim|maintenance [--origin=CHARTS] [--reviewed=HASH]');
    else await checkUpdates({ ...values, product: values.product });
}
