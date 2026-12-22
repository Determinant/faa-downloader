#!/usr/bin/env node
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import sharp from 'sharp';
import { downloadAim } from '../download-aim.ts';
import { aimEdition } from '../lib/aim-theme.ts';
import { buildFingerprint, readJson } from '../lib/build-cache.ts';
import { KEEP_PART_NUMBERS } from '../lib/config.ts';
import { sha256File, writeFileAtomic } from '../lib/fs-utils.ts';
import { aimPageDigest, checkFar } from './check-updates.ts';

const baseUrl = new URL('https://www.faa.gov/air_traffic/publications/atpubs/aim_html/');

export async function aimSnapshot(directory: string, files: string[]) {
    const edition = aimEdition(await fs.readFile(path.join(directory, 'index.html'), 'utf8'));
    if (!/^Effective:/i.test(edition)) throw new Error('Missing AIM edition');
    const pages: Record<string, string> = {}, assets: Record<string, string> = {};
    for (const name of [...files].sort()) {
        const file = path.join(directory, name);
        if (name.endsWith('.html')) {
            pages[name] = aimPageDigest(await fs.readFile(file, 'utf8'));
        } else {
            if (!(await fs.stat(file)).size) throw new Error('Empty AIM asset ' + name);
            if (/\.(png|svg|jpeg|jpg|gif)$/i.test(name)) await sharp(file).metadata();
            assets[name] = await sha256File(file);
        }
    }
    if (!pages['index.html'] || Object.keys(pages).length < 2 || !Object.keys(assets).length) {
        throw new Error('Incomplete AIM source inventory');
    }
    return { edition, pages, assets };
}

async function checkSearch(product: string, site: string) {
    const html = await fs.readFile(path.join(site, 'index.html'), 'utf8');
    if (product === 'aim') {
        const manifest = JSON.parse(await fs.readFile(path.join(site, 'download-manifest.json'), 'utf8'));
        const search = await fs.readFile(path.join(site, 'aim-search-index.js'), 'utf8');
        const rows = JSON.parse(search.slice(search.indexOf('['), search.lastIndexOf(']') + 1));
        if (!rows.length || rows.length !== manifest.localSearch.entryCount || !html.includes('aim-search.js')) {
            throw new Error('Incomplete AIM search');
        }
        await fs.unlink(path.join(site, 'download-manifest.json'));
    } else {
        const payload = html.match(/<script id="partPayload" type="application\/json">([\s\S]*?)<\/script>/);
        const rows = JSON.parse(payload?.[1] ?? '{}').search;
        for (const number of [...KEEP_PART_NUMBERS, '830', '1552']) {
            const page = 'far-parts/part-' + number + '.html';
            const body = await fs.readFile(path.join(site, page), 'utf8');
            if (!body.includes('<article') || !rows?.some(row => row.target.startsWith(page + '#'))) {
                throw new Error('Incomplete FAR part or search ' + number);
            }
        }
    }
}

/** The host supplies the source identity of the *live* release. A rehearsal,
 * failed build or manual check never advances that identity. */
export async function prepareReader(output: string, product: string, published?: string) {
    if (product !== 'far' && product !== 'aim') throw new Error('Choose far or aim');
    const root = path.resolve(output, 'readers', product);
    const cache = path.join(root, 'inputs'), site = path.join(root, 'site'), report = path.join(root, 'candidate.json');
    await fs.mkdir(root, { recursive: true });
    const previous = await readJson(report) as { snapshot?: Awaited<ReturnType<typeof checkFar>> };
    await fs.rm(site, { force: true, recursive: true });
    let snapshot: unknown, fingerprint: string;
    if (product === 'far') {
        const far = await checkFar(previous?.snapshot, cache);
        snapshot = far;
        fingerprint = buildFingerprint([far.xml, far.graphics.sha256]);
        if (fingerprint !== published) {
            // Intermediate XML and copies of the supplemental inputs are only
            // needed while rendering. The verified source cache survives.
            const scratch = await fs.mkdtemp(path.join(root, '.xml-'));
            try {
                const { stdout } = await promisify(execFile)(process.execPath, [
                    '--import=tsx', 'build-far.ts', '--date=' + far.dates[14], '--supplement-date=' + far.dates[49],
                    '--source-xml=' + path.join(cache, '14.xml'), '--ntsb-xml=' + path.join(cache, '830.xml'),
                    '--tsa-xml=' + path.join(cache, '1552.xml'), '--graphics-zip=' + path.join(cache, 'graphics.zip'),
                    '--combined=' + path.join(scratch, 'combined.xml'), '--far=' + path.join(scratch, 'far.xml'),
                    '--html=' + path.join(scratch, 'index.html'), '--release-dir=' + site
                ]);
                console.log(stdout);
            } finally {
                await fs.rm(scratch, { recursive: true, force: true });
            }
        }
    } else {
        await downloadAim({ baseUrl, output: site, concurrency: 4, clean: false, cache,
            async inspect(directory, files) {
                snapshot = await aimSnapshot(directory, files);
                fingerprint = buildFingerprint(snapshot);
                return fingerprint !== published;
            }
        });
    }
    const changed = fingerprint !== published;
    if (changed) await checkSearch(product, site);
    const candidate = { product, checkedAt: new Date().toISOString(), fingerprint, changed, snapshot };
    await writeFileAtomic(report, JSON.stringify(candidate, null, 2) + '\n');
    console.log(product, fingerprint, changed ? 'candidate ready' : 'unchanged');
    return candidate;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    const { values } = parseArgs({ options: { output: { type: 'string', default: 'dist' },
        product: { type: 'string' }, published: { type: 'string' } } });
    await prepareReader(values.output, values.product, values.published);
}
