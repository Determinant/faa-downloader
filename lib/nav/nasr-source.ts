import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { matchesFile } from '../shared/build-cache.ts';
import { mapWithConcurrency } from '../shared/concurrency.ts';
import { airacCycleForDate, faaEffectiveDate } from '../shared/faa-effective-date.ts';
import { copyFileAtomic, sha256File } from '../shared/fs-utils.ts';
import { downloadFile, downloadUserAgent } from '../shared/http-download.ts';
import { extractZipEntry, listZipEntries, validateZipArchive } from '../shared/zip.ts';
import { navSourceDirectory } from './nav-source-layout.ts';
import type { NasrInput } from './nasr.ts';
import type { TerminalProcedureInput } from './terminal-procedures.ts';

export const NASR_INDEX_URL =
    'https://www.faa.gov/air_traffic/flight_info/aeronav/aero_data/NASR_Subscription/';
type NasrInputs = NasrInput & TerminalProcedureInput;
export type NasrGroup = typeof GROUPS[number];
type Archive = { group: NasrGroup; file: string; url: string };
type SourceOptions = { concurrency: number; today?: string; sourceDir?: string; cycle?: string };

const TABLES = {
    airports: ['APT', 'APT_BASE.csv'],
    runways: ['APT', 'APT_RWY.csv'],
    runwayEnds: ['APT', 'APT_RWY_END.csv'],
    frequencies: ['FRQ', 'FRQ.csv'],
    fixes: ['FIX', 'FIX_BASE.csv'],
    navaids: ['NAV', 'NAV_BASE.csv'],
    airways: ['AWY', 'AWY_BASE.csv'],
    airwaySegments: ['AWY', 'AWY_SEG_ALT.csv'],
    preferredRoutes: ['PFR', 'PFR_BASE.csv'],
    preferredRouteSegments: ['PFR', 'PFR_SEG.csv'],
    departures: ['DP', 'DP_BASE.csv'],
    departureAirports: ['DP', 'DP_APT.csv'],
    departureRoutes: ['DP', 'DP_RTE.csv'],
    arrivals: ['STAR', 'STAR_BASE.csv'],
    arrivalAirports: ['STAR', 'STAR_APT.csv'],
    arrivalRoutes: ['STAR', 'STAR_RTE.csv']
} as const satisfies Record<keyof NasrInputs, readonly [string, string]>;
const GROUPS = [...new Set(Object.values(TABLES).map(([group]) => group))];
const CSV_LINK = new RegExp('_(' + GROUPS.join('|') + ')_CSV[.]zip(?:$|[?#])', 'i');

async function fetchText(url: string): Promise<string> {
    const response = await fetch(url, {
        signal: AbortSignal.timeout(120_000),
        headers: { 'user-agent': downloadUserAgent('nasr') }
    });
    if (!response.ok) {
        throw new Error(`FAA request failed (${response.status} ${response.statusText}): ${url}`);
    }
    return response.text();
}

export function discoverCurrentNasrCycle(
    html: string,
    baseUrl = NASR_INDEX_URL,
    today = faaEffectiveDate()
): { cycle: string; url: string } {
    const expectedCycle = airacCycleForDate(today).effectiveDate;
    const dom = new JSDOM(html, { url: baseUrl });
    const anchors = Array.from(dom.window.document.querySelectorAll('a')) as HTMLAnchorElement[];
    const candidates = anchors
        .map(anchor => new URL(String(anchor.getAttribute('href') || ''), baseUrl))
        .flatMap(url => {
            const match = url.pathname.match(/\/NASR_Subscription\/(\d{4}-\d{2}-\d{2})\/?$/);
            return match && match[1] === expectedCycle ? [{ cycle: match[1], url: url.href }] : [];
        });

    if (!candidates[0]) throw new Error(`FAA NASR page contains no current effective cycle for ${today}: expected ${expectedCycle}`);
    return candidates[0];
}

export function discoverNasrGroupUrls(
    html: string,
    baseUrl: string
): Record<NasrGroup, string> {
    const dom = new JSDOM(html, { url: baseUrl });
    const found = new Map<NasrGroup, string>();
    const anchors = Array.from(dom.window.document.querySelectorAll('a')) as HTMLAnchorElement[];
    for (const anchor of anchors) {
        const href = String(anchor.getAttribute('href') || '');
        const match = href.match(CSV_LINK);
        if (!match) continue;
        const group = match[1].toUpperCase() as NasrGroup;
        found.set(group, new URL(href, baseUrl).href);
    }
    const missing = GROUPS.filter(group => !found.has(group));
    if (missing.length > 0) throw new Error(`FAA NASR cycle is missing CSV groups: ${missing.join(', ')}`);
    return Object.fromEntries(GROUPS.map(group => [group, found.get(group)])) as Record<NasrGroup, string>;
}

export async function downloadNasrFile(url: string, destination: string): Promise<void> {
    await downloadFile(url, destination, {
        userAgent: downloadUserAgent('nasr'),
        revalidate: true,
        validationKey: 'zip-v1',
        validate: validateZipArchive
    });
}

function findLocalArchive(sourceDir: string, filenames: string[], group: NasrGroup): string {
    const pattern = new RegExp(`(?:^|_)${group}(?:_CSV)?\\.zip$`, 'i');
    const matches = filenames.filter(name => pattern.test(name));
    if (matches.length !== 1) throw new Error(`Expected one ${group} CSV ZIP in ${sourceDir}; found ${matches.length}`);
    return path.join(sourceDir, matches[0]);
}

export async function acquireNasrArchives(outputRoot: string, options: SourceOptions) {
    if (options.sourceDir) {
        const cycle = options.cycle;
        if (!cycle) throw new Error('--cycle is required with --source-dir');
        const directory = navSourceDirectory(outputRoot, cycle);
        await fs.mkdir(directory, { recursive: true });
        const sourceDir = path.resolve(options.sourceDir);
        const filenames = (await fs.readdir(sourceDir, { withFileTypes: true }))
            .filter(entry => entry.isFile()).map(entry => entry.name);
        const archives: Archive[] = [];
        for (const group of GROUPS) {
            const source = findLocalArchive(sourceDir, filenames, group);
            const file = path.join(directory, path.basename(source));
            if (source !== file) {
                const identity = { bytes: (await fs.stat(source)).size, sha256: await sha256File(source) };
                if (!await matchesFile(file, identity)) await copyFileAtomic(source, file);
            }
            archives.push({ group, file, url: pathToFileURL(source).href });
        }
        return { cycle, archives };
    }

    const index = await fetchText(NASR_INDEX_URL);
    const { cycle, url } = discoverCurrentNasrCycle(index, NASR_INDEX_URL, options.today);
    const urls = discoverNasrGroupUrls(await fetchText(url), url);
    const directory = navSourceDirectory(outputRoot, cycle);
    await fs.mkdir(directory, { recursive: true });
    const archives = await mapWithConcurrency(GROUPS, options.concurrency, async group => {
        const file = path.join(directory, path.basename(new URL(urls[group]).pathname));
        await downloadNasrFile(urls[group], file);
        return { group, file, url: urls[group] };
    });
    return { cycle, archives };
}

/** Only unpack on a projection cache miss. Keep the CSVs outside the publication tree. */
export async function readNasrInputs(archives: Archive[], outputRoot: string) {
    const work = await fs.mkdtemp(path.join(outputRoot, '.nasr-source-'));
    try {
        for (const { group, file } of archives) {
            await validateZipArchive(file);
            const entries = await listZipEntries(file);
            for (const [source, filename] of Object.values(TABLES)) {
                if (source !== group) continue;
                const count = entries.filter(entry => entry === filename).length;
                if (count !== 1) throw new Error(`${path.basename(file)} contains ${count} entries for ${filename}`);
                await extractZipEntry(file, filename, path.join(work, filename));
            }
        }
        const csv = await Promise.all(Object.entries(TABLES).map(async ([key, [, name]]) =>
            [key, await fs.readFile(path.join(work, name), 'utf8')] as const));
        return Object.fromEntries(csv) as NasrInputs;
    } finally {
        await fs.rm(work, { recursive: true, force: true });
    }
}
