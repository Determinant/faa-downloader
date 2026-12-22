import fs from 'node:fs/promises';
import { downloadUserAgent } from '../shared/http-download.ts';

export const FAR_GRAPHICS_URL = 'https://www.govinfo.gov/bulkdata/ECFR/title-14/ECFR-title14-graphics.zip';

const FAR_HEADERS = { 'user-agent': downloadUserAgent('far') };

type Chapter = { title: number; chapter: string; part?: string };
type EcfrChapter = Chapter & { date: string };
type AnnualVolume = Chapter & { year: string; volume: string };
type AnnualSource = Chapter & { year: string | null; volumeSet: ReadonlySet<string>; sourceXmlPath?: string };
type XmlCheck = (body: string) => boolean;

export async function resolveLatestDateForTitle(titleNumber: number) {
    return (await resolveTitleDates([titleNumber]))[titleNumber];
}

export async function resolveTitleDates(numbers: number[]): Promise<Record<number, string>> {
    const url = 'https://www.ecfr.gov/api/versioner/v1/titles.json';
    const res = await fetch(url, { headers: FAR_HEADERS });
    if (!res.ok) {
        throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
    }
    const payload = await res.json();
    const titles: { number: number | string; up_to_date_as_of?: string }[] =
        Array.isArray(payload?.titles) ? payload.titles : [];
    return Object.fromEntries(numbers.map(number => {
        const date = titles.find(item => Number(item?.number) === number)?.up_to_date_as_of;
        if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
            throw new Error(`Could not resolve up_to_date_as_of for title ${number}`);
        }
        return [number, date];
    }));
}

function looksLikeEcfrXml(payload: string) {
    return /<ECFR[\s>]/.test(payload) || /<DIV[0-9][\s>]/.test(payload);
}

function looksLikeAnnualCfrXml(payload: string) {
    return /<(?:CFRGRANULE|ROOT|PART|CHAPTER|SUBCHAP)\b/.test(payload);
}

export async function fetchEcfrChapterXml({ date, title, chapter, part }: EcfrChapter) {
    const url = `https://www.ecfr.gov/api/versioner/v1/full/${date}/title-${title}.xml?chapter=${chapter}`
        + (part ? `&part=${part}` : '');
    return fetchXml(url, looksLikeEcfrXml);
}

async function fetchXml(url: string, matches: XmlCheck, missingMessage?: string) {
    const res = await fetch(url, { headers: FAR_HEADERS });
    const body = await res.text();
    if (res.status === 404 && missingMessage) throw new Error(missingMessage);
    if (!res.ok) {
        throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
    }
    if (/text\/html/i.test(res.headers.get('content-type') || '')) {
        throw new Error(`Unexpected HTML payload from ${url}`);
    }
    if (!matches(body)) {
        const preview = body.slice(0, 200).replace(/\s+/g, ' ');
        throw new Error(`Unexpected payload from ${url}: ${preview}`);
    }

    return body;
}

function stripGovInfoGranuleRoots(xml: string) {
    return String(xml || '')
        .replace(/<\?xml[\s\S]*?\?>\s*/g, '')
        .replace(/<CFRGRANULE[^>]*>\s*/g, '')
        .replace(/<\/CFRGRANULE>\s*/g, '');
}

export function buildAnnualCfrVolumeUrl({ year, title, chapter, volume, part }: AnnualVolume) {
    const chapterCode = String(chapter || '').trim();
    const granule = part ? `part${part}` : `chap${chapterCode}`;
    return `https://www.govinfo.gov/content/pkg/CFR-${year}-title${title}-vol${volume}/xml/CFR-${year}-title${title}-vol${volume}-${granule}.xml`;
}

export function fetchAnnualCfrVolumeXml(source: AnnualVolume) {
    const { year, title, volume, chapter } = source;
    const url = buildAnnualCfrVolumeUrl(source);
    return fetchXml(url, looksLikeAnnualCfrXml,
        `GovInfo has no annual CFR file for ${year}, Title ${title}, volume ${volume}, Chapter ${chapter}: ${url}. `
        + 'The annual volume may not have been published yet; use --source=ecfr for a current snapshot or choose an available annual year.');
}

async function readSourceXml(file: string, matches: XmlCheck, label: string) {
    const xml = await fs.readFile(file, 'utf8');
    if (!matches(xml)) throw new Error(`--source-xml does not look like ${label} XML: ${file}`);
    console.log(`📦 Source XML: ${file}`);
    return xml;
}

export function loadEcfrSourceXml(source: EcfrChapter & { sourceXmlPath?: string }) {
    return source.sourceXmlPath
        ? readSourceXml(source.sourceXmlPath, looksLikeEcfrXml, 'eCFR')
        : fetchEcfrChapterXml(source);
}

export async function loadAnnualSourceXml({ sourceXmlPath, year, title, chapter, volumeSet, part }: AnnualSource) {
    if (sourceXmlPath) return readSourceXml(sourceXmlPath, looksLikeAnnualCfrXml, 'annual CFR');
    if (!year) {
        throw new Error('--year is required with --source=annual unless --source-xml is provided.');
    }
    const xmls: string[] = [];
    const volumes = Array.from(volumeSet).sort((a, b) => Number(a) - Number(b));
    for (const volume of volumes) {
        console.log(`📥 Fetching annual CFR vol ${volume}...`);
        const xml = await fetchAnnualCfrVolumeXml({ year, title, chapter, volume, part });
        xmls.push(xml);
    }
    return `<ROOT>\n${xmls.map(stripGovInfoGranuleRoots).join('\n')}\n</ROOT>`;
}
