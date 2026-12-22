import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import sharp from 'sharp';
import { AIM_BASE_URL, downloadAim } from './aim-mirror.ts';
import { aimEdition } from './aim-theme.ts';
import { buildFingerprint, matchesFile } from '../shared/build-cache.ts';
import { FAR_SUPPLEMENTS } from './far-supplements.ts';
import { writeFileAtomic, sha256File } from '../shared/fs-utils.ts';
import { FAR_GRAPHICS_URL, fetchEcfrChapterXml, resolveTitleDates } from './sources.ts';
import { downloadUserAgent } from '../shared/http-download.ts';

const sha = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
async function request(url: string | URL, method = 'GET') {
    const response = await fetch(url, { method, headers: { 'user-agent': downloadUserAgent('update check') },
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

async function aimSnapshot(directory: string, files: string[]) {
    const edition = aimEdition(await fs.readFile(path.join(directory, 'index.html'), 'utf8'));
    if (!/^Effective:/i.test(edition)) throw new Error('Missing AIM edition');
    const pages: Record<string, string> = {}, assets: Record<string, string> = {};
    for (const name of files) {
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

// A diagnostic and a release traverse the same inputs. Only a changed
// release renders the staged mirror. A diagnostic never replaces a site.
export async function inspectAim(root: string, release?: { site: string; published?: string }) {
    let result: { snapshot: Awaited<ReturnType<typeof aimSnapshot>>; fingerprint: string } | undefined;
    await downloadAim({ baseUrl: new URL(AIM_BASE_URL), output: release?.site ?? path.join(root, '.inspect'),
        concurrency: 4, clean: false, cache: path.join(root, 'inputs'),
        async inspect(directory, files) {
            const snapshot = await aimSnapshot(directory, files);
            const fingerprint = buildFingerprint(snapshot);
            result = { snapshot, fingerprint };
            return !!release && fingerprint !== release.published;
        }
    });
    if (!result) throw new Error('Missing AIM inspection result');
    return result;
}

export type FarSnapshot = { dates: Record<number, string>; xml: Record<string, string>; graphics: {
    modified: string; bytes: number; sha256: string } };

export async function checkFar(previous?: FarSnapshot, cache?: string): Promise<FarSnapshot> {
    const dates = await resolveTitleDates([14, 49]);
    if (cache) await fs.mkdir(cache, { recursive: true });
    const xml: Record<string, string> = {};
    for (const source of [{ title: 14, chapter: 'I', part: '' }, ...FAR_SUPPLEMENTS.map(s => ({ ...s, title: 49 }))]) {
        const key = [source.title, source.chapter, source.part].filter(Boolean).join('/');
        const date = dates[source.title];
        const file = cache && path.join(cache, (source.part || '14') + '.xml');
        const prior = previous?.dates[source.title] === date && previous.xml[key];
        if (prior && (!file || await sha256File(file).catch(() => '') === prior)) {
            xml[key] = prior;
        } else {
            const content = await fetchEcfrChapterXml({ ...source, date });
            xml[key] = sha(content);
            if (file) await writeFileAtomic(file, content);
        }
    }
    const head = await request(FAR_GRAPHICS_URL, 'HEAD');
    const modified = head.headers.get('last-modified'), bytes = Number(head.headers.get('content-length'));
    if (!modified || !Number.isFinite(Date.parse(modified)) || !Number.isSafeInteger(bytes) || bytes <= 0) {
        throw new Error('Missing GovInfo graphics metadata');
    }
    let sha256 = previous?.graphics?.sha256;
    const archive = cache && path.join(cache, 'graphics.zip');
    if (!previous || !sha256 || previous.graphics.modified !== modified || previous.graphics.bytes !== bytes ||
        (archive && !await matchesFile(archive, { sha256, bytes }))) {
        const zip = Buffer.from(await (await request(FAR_GRAPHICS_URL)).arrayBuffer());
        if (zip.length !== bytes || zip.readUInt32LE(0) !== 0x04034b50) throw new Error('Invalid GovInfo graphics archive');
        sha256 = sha(zip);
        if (archive) await writeFileAtomic(archive, zip);
    }
    return { dates, xml, graphics: { modified, bytes, sha256 } };
}

export async function inspectFar(previous?: FarSnapshot, cache?: string) {
    const snapshot = await checkFar(previous, cache);
    // A newer eCFR availability date can describe identical chapter bytes.
    return { snapshot, fingerprint: buildFingerprint([snapshot.xml, snapshot.graphics.sha256]) };
}
