import xpath from 'xpath';
import type { FarArgs, FarSourceType } from './config.ts';
import {
    loadAnnualSourceXml,
    loadEcfrSourceXml,
    resolveLatestDateForTitle
} from './sources.ts';
import {
    convertEcfrToGovInfoLikeXml,
    filterFarXmlByKeepParts,
    parseXml,
    resolveAnnualDisplayDate,
    serializeXml
} from './xml-transform.ts';
import { normalizeWhitespace } from './xml-utils.ts';

// The Title 49 additions in ASA's standard FAR/AIM, separate from FAA parts.
export const FAR_SUPPLEMENTS = [
    { agency: 'NTSB', agencyName: 'National Transportation Safety Board', chapter: 'VIII', part: '830', volume: '7', option: '--ntsb-xml', filename: 'ntsb-830.xml' },
    { agency: 'TSA', agencyName: 'Transportation Security Administration', chapter: 'XII', part: '1552', volume: '9', option: '--tsa-xml', filename: 'tsa-1552.xml' }
] as const;

type Supplement = typeof FAR_SUPPLEMENTS[number];
type SupplementSource = Supplement & { sourceXmlPath?: string };
type Edition = { sourceType: FarSourceType; year: string | null };

export function selectFarSupplements(args: FarArgs, title: number, chapter: string): SupplementSource[] {
    const localSources = FAR_SUPPLEMENTS.filter(source => args[source.option]);
    if (args.flags.has('--no-supplements')) {
        if (localSources.length) throw new Error('--no-supplements cannot be combined with --ntsb-xml or --tsa-xml.');
        return [];
    }
    if (title !== 14 || chapter !== 'I') {
        if (localSources.length) throw new Error('NTSB/TSA supplements require --title=14 --chapter=I.');
        return [];
    }
    if (args['--source-xml'] && localSources.length !== FAR_SUPPLEMENTS.length) {
        throw new Error('Local --source-xml builds require --ntsb-xml and --tsa-xml, or --no-supplements for an FAA-only build. No supplemental sources will be downloaded.');
    }
    return FAR_SUPPLEMENTS.map(source => ({ ...source, sourceXmlPath: args[source.option] }));
}

export function normalizeFarSupplement(
    sourceXml: string, source: Supplement, { sourceType, date, year }: Edition & { date: string }
) {
    const sourceDoc = parseXml(sourceXml);
    const title = normalizeWhitespace(xpath.select1('string(//FDSYS/CFRTITLE | //DIV1[@TYPE="TITLE"]/@N)', sourceDoc));
    if (title && title !== '49') throw new Error(`${source.agency} source must be Title 49, received Title ${title}.`);

    let normalizedXml;
    let sourceDescription;
    if (sourceType === 'ecfr') {
        const parts = xpath.select(`//DIV5[@TYPE="PART" and @N="${source.part}"]`, sourceDoc);
        if (parts.length !== 1) throw new Error(`Expected exactly one ${source.agency} Part ${source.part} in source XML.`);
        // The eCFR part endpoint returns a bare DIV5, without title/chapter
        // ancestors. Supply those known source identities for the converter.
        const wrapper = parseXml(`<ROOT><DIV1 TYPE="TITLE" N="49"><HEAD>Title 49—Transportation</HEAD>`
            + `<DIV3 TYPE="CHAPTER" N="${source.chapter}"><HEAD>CHAPTER ${source.chapter}—${source.agencyName}</HEAD>`
            + '</DIV3></DIV1></ROOT>');
        xpath.select1('//DIV3', wrapper)!.appendChild(wrapper.importNode(parts[0], true));
        normalizedXml = convertEcfrToGovInfoLikeXml(serializeXml(wrapper), {
            titleNumber: 49, chapterCode: source.chapter, date, volumeSet: new Set([source.volume])
        });
        sourceDescription = date === 'local source'
            ? 'eCFR source XML (snapshot date not specified)'
            : `eCFR snapshot dated ${date}`;
    } else {
        normalizedXml = filterFarXmlByKeepParts(sourceXml, new Set([source.part]));
        const editionDate = resolveAnnualDisplayDate({ explicitDate: null, year: null, annualCombinedXml: sourceXml });
        if (year && editionDate !== 'unknown' && !editionDate.startsWith(`${year}-`)) {
            throw new Error(`${source.agency} source date ${editionDate} does not match annual year ${year}.`);
        }
        sourceDescription = `Annual CFR${year ? ` ${year}` : ''}`
            + (editionDate !== 'unknown' ? `, dated ${editionDate}` : ', edition date not specified');
    }

    const normalized = parseXml(normalizedXml);
    const parts = xpath.select('//PART[not(RESERVED)]', normalized);
    if (parts.length !== 1 || !xpath.select('.//SECTION', parts[0]).length) {
        throw new Error(`Missing or empty ${source.agency} Part ${source.part} in source XML.`);
    }
    const part = parts[0];
    part.setAttribute('CFR-TITLE', '49');
    part.setAttribute('AGENCY', source.agency);
    part.setAttribute('SOURCE-DESCRIPTION', sourceDescription);

    const output = parseXml('<CFRDOC/>');
    const metadata = xpath.select1('//FDSYS', normalized);
    if (metadata) output.documentElement.appendChild(output.importNode(metadata, true));
    output.documentElement.appendChild(output.importNode(part, true));
    return serializeXml(output);
}

export async function loadFarSupplements(
    sources: SupplementSource[], { sourceType, explicitDate, year }: Edition & { explicitDate: string | null }
) {
    if (!sources.length) return [];
    const date = sourceType === 'ecfr'
        ? explicitDate || (sources.some(source => !source.sourceXmlPath) ? await resolveLatestDateForTitle(49) : 'local source')
        : '';
    return Promise.all(sources.map(async source => {
        console.log(`📚 ${source.agency}: 49 CFR Part ${source.part}`);
        const options = { ...source, title: 49, date, year, volumeSet: new Set([source.volume]) };
        const sourceXml = sourceType === 'ecfr'
            ? await loadEcfrSourceXml(options)
            : await loadAnnualSourceXml(options);
        // A local eCFR file without an explicit date must not inherit the
        // publication date of a different, downloaded source.
        const sourceDate = source.sourceXmlPath && !explicitDate ? 'local source' : date;
        return {
            ...source,
            sourceXml,
            farXml: normalizeFarSupplement(sourceXml, source, { sourceType, date: sourceDate, year })
        };
    }));
}

export function mergeFarSupplements(farXml: string, supplements: { farXml: string }[]) {
    if (!supplements.length) return farXml;
    const doc = parseXml(farXml);
    for (const supplement of supplements) {
        const wrapper = doc.createElement('SUPPLEMENT');
        wrapper.appendChild(doc.importNode(parseXml(supplement.farXml).documentElement, true));
        doc.documentElement.appendChild(wrapper);
    }
    return serializeXml(doc);
}
