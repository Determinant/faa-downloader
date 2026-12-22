import fs from 'fs/promises';

async function resolveLatestDateForTitle(titleNumber) {
    return (await resolveTitleDates([titleNumber]))[titleNumber];
}

export async function resolveTitleDates(numbers: number[]): Promise<Record<number, string>> {
    const url = 'https://www.ecfr.gov/api/versioner/v1/titles.json';
    const res = await fetch(url);
    if (!res.ok) {
        throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
    }
    const payload = await res.json();
    const titles = payload?.titles || [];
    return Object.fromEntries(numbers.map(number => {
        const date = titles.find(item => Number(item.number) === number)?.up_to_date_as_of;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
            throw new Error(`Could not resolve up_to_date_as_of for title ${number}`);
        }
        return [number, date];
    }));
}

function looksLikeEcfrXml(payload) {
    return /<ECFR[\s>]/.test(payload) || /<DIV[0-9][\s>]/.test(payload);
}

function looksLikeAnnualCfrXml(payload) {
    return /<(?:CFRGRANULE|ROOT|PART|CHAPTER|SUBCHAP)\b/.test(payload);
}

async function fetchEcfrChapterXml({ date, title, chapter, part = '' }) {
    const url = `https://www.ecfr.gov/api/versioner/v1/full/${date}/title-${title}.xml?chapter=${chapter}`
        + (part ? `&part=${part}` : '');
    const res = await fetch(url);
    const body = await res.text();
    const contentType = (res.headers.get('content-type') || '').toLowerCase();

    if (!res.ok) {
        throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
    }
    if (/text\/html/.test(contentType)) {
        throw new Error(`Unexpected HTML payload from ${url}`);
    }
    if (!looksLikeEcfrXml(body)) {
        const preview = body.slice(0, 200).replace(/\s+/g, ' ');
        throw new Error(`Unexpected payload from ${url}: ${preview}`);
    }

    return body;
}

function stripGovInfoGranuleRoots(xml) {
    return String(xml || '')
        .replace(/<\?xml[\s\S]*?\?>\s*/g, '')
        .replace(/<CFRGRANULE[^>]*>\s*/g, '')
        .replace(/<\/CFRGRANULE>\s*/g, '');
}

function buildAnnualCfrVolumeUrl({ year, title, chapter, volume, part = '' }) {
    const chapterCode = String(chapter || '').trim();
    const granule = part ? `part${part}` : `chap${chapterCode}`;
    return `https://www.govinfo.gov/content/pkg/CFR-${year}-title${title}-vol${volume}/xml/CFR-${year}-title${title}-vol${volume}-${granule}.xml`;
}

async function fetchAnnualCfrVolumeXml({ year, title, chapter, volume, part = '' }) {
    const url = buildAnnualCfrVolumeUrl({ year, title, chapter, volume, part });
    const res = await fetch(url);
    const body = await res.text();
    const contentType = (res.headers.get('content-type') || '').toLowerCase();

    if (!res.ok) {
        if (res.status === 404) {
            throw new Error(
                `GovInfo has no annual CFR file for ${year}, Title ${title}, volume ${volume}, Chapter ${chapter}: ${url}. `
                + 'The annual volume may not have been published yet; use --source=ecfr for a current snapshot or choose an available annual year.'
            );
        }
        throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
    }
    if (/text\/html/.test(contentType)) {
        throw new Error(`Unexpected HTML payload from ${url}`);
    }
    if (!looksLikeAnnualCfrXml(body)) {
        const preview = body.slice(0, 200).replace(/\s+/g, ' ');
        throw new Error(`Unexpected payload from ${url}: ${preview}`);
    }

    return body;
}

async function fetchAnnualCfrCombinedXml({ year, title, chapter, volumeSet, part = '' }) {
    const xmls = [];
    const volumes = Array.from(volumeSet).sort((a, b) => Number(a) - Number(b));
    for (const volume of volumes) {
        console.log(`📥 Fetching annual CFR vol ${volume}...`);
        const xml = await fetchAnnualCfrVolumeXml({ year, title, chapter, volume, part });
        xmls.push(xml);
    }
    return `<ROOT>\n${xmls.map(stripGovInfoGranuleRoots).join('\n')}\n</ROOT>`;
}

async function loadEcfrSourceXml({ sourceXmlPath, date, title, chapter, part = '' }) {
    if (!sourceXmlPath) {
        return fetchEcfrChapterXml({ date, title, chapter, part });
    }
    const chapterXml = await fs.readFile(sourceXmlPath, 'utf8');
    if (!looksLikeEcfrXml(chapterXml)) {
        throw new Error(`--source-xml does not look like eCFR XML: ${sourceXmlPath}`);
    }
    console.log(`📦 Source XML: ${sourceXmlPath}`);
    return chapterXml;
}

async function loadAnnualSourceXml({ sourceXmlPath, year, title, chapter, volumeSet, part = '' }) {
    if (sourceXmlPath) {
        const annualXml = await fs.readFile(sourceXmlPath, 'utf8');
        if (!looksLikeAnnualCfrXml(annualXml)) {
            throw new Error(`--source-xml does not look like annual CFR XML: ${sourceXmlPath}`);
        }
        console.log(`📦 Source XML: ${sourceXmlPath}`);
        return annualXml;
    }
    if (!year) {
        throw new Error('--year is required with --source=annual unless --source-xml is provided.');
    }
    return fetchAnnualCfrCombinedXml({ year, title, chapter, volumeSet, part });
}

export {
    resolveLatestDateForTitle,
    looksLikeEcfrXml,
    looksLikeAnnualCfrXml,
    fetchEcfrChapterXml,
    buildAnnualCfrVolumeUrl,
    fetchAnnualCfrVolumeXml,
    fetchAnnualCfrCombinedXml,
    loadEcfrSourceXml,
    loadAnnualSourceXml
};
