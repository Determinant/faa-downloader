import { createHash } from 'node:crypto';
import { findAirportSectionPage, type IndexedPdfPage, type ProcedureCatalog, type ProcedureRecord } from './procedures.ts';
import type { SectionLayout } from './procedure-section-layout.ts';

export type SectionPage = IndexedPdfPage & { layout?: SectionLayout; destinations?: string[] };
type ResolvedPage = { procedure: ProcedureRecord; pageIndex: number };

/** XML owns the edition, airport, section and filename. Only shared sections
 * without printed page numbers can use an individual FAA document. */
export function resolveIndividualSection(catalog: ProcedureCatalog, pdfName: string, pages: SectionPage[],
    report?: (reason: string) => void): ResolvedPage[] {
    const selected = catalog.airports.flatMap(airport => airport.procedures
        .filter(procedure => procedure.pdfName === pdfName && procedure.volumeTarget?.pageIndex === null)
        .map(procedure => ({ airport, procedure })));
    if (!selected.length || selected.some(({ procedure }) =>
        !procedure.namedDestination || !['MIN', 'HOT', 'LAH'].includes(procedure.source.chartCode) ||
        !procedure.volumeTarget?.section || procedure.volumeTarget.printedPage)) return [];
    const region = selected[0].airport.volumeId;
    if (!pages.length || selected.some(item => item.airport.volumeId !== region)) return [];
    const takeoff = selected.some(({ procedure }) => procedure.volumeTarget!.section === 'L');
    if (takeoff && selected.some(({ procedure }) => procedure.volumeTarget!.section !== 'L' ||
        !['takeoff-minimums', 'diverse-vector-area'].includes(procedure.kind))) return [];
    const destinations = new Map<string, number>();
    for (const page of pages) {
        if (!sectionCoversEdition(page, region, catalog, takeoff)) {
            report?.(`Page ${page.pageIndex + 1} failed section, region or date checks for ${region}`);
            return [];
        }
        for (const name of page.destinations ?? []) {
            if (destinations.has(name)) return [];
            destinations.set(name, page.pageIndex);
        }
    }

    const resolved: ResolvedPage[] = [];
    for (const { airport, procedure } of selected) {
        const bookmark = destinations.get(procedure.namedDestination!);
        const first = findAirportSectionPage(pages, procedure.volumeTarget!.section, airport);
        if (first === null || (bookmark !== undefined && bookmark !== first)) {
            report?.(`Missing or conflicting page for ${airport.id}`);
            return [];
        }
        resolved.push({ procedure, pageIndex: bookmark ?? first });
    }
    return resolved;
}

export const individualSectionId = (pdfName: string) =>
    'DTPP' + createHash('sha256').update(pdfName).digest('hex').slice(0, 16).toUpperCase();

const STAMP = /\b(?:([A-Z]{2}(?:-?\d)?)\s*,\s*)?(\d{1,2})\s*([A-Z]{3})\s*(\d{4}|\d{2})\s*(?:to|-)\s*(\d{1,2})\s*([A-Z]{3})\s*(\d{4}|\d{2})\b/gi;

function sectionCoversEdition(page: SectionPage, region: string, catalog: ProcedureCatalog, takeoff: boolean): boolean {
    const { effectiveDate, expirationDate } = catalog;
    if (!takeoff) {
        // Other textual sections still require explicit regional side stamps.
        const stamps = [...page.text.matchAll(STAMP)].map(parseStamp);
        return stamps.length > 0 && stamps.every(stamp =>
            stamp?.region === region && stamp.start <= effectiveDate && stamp.end >= expirationDate);
    }

    // The incorrect bound EC3 section even has EC-3 dates on NE-4 pages.
    // Check the regional footer independently of both margin stamps.
    const layout = page.layout;
    if (!layout || page.pageLabels.length !== 1 || !/^L\d+$/.test(page.pageLabels[0])) return false;
    const footer = layout.footers.filter(line => line.startsWith('TAKEOFFMINS'));
    const printed = region === 'AK1' ? 'AK' : region;
    const footerRegion = /^TAKEOFFMINS([A-Z]{2}(?:-?\d)?)$/.exec(footer[0])?.[1].replace('-', '');
    if (layout.headers.filter(line => line === 'TAKEOFFMINS').length !== 1 ||
        footer.length !== 1 || footerRegion !== printed) return false;

    const left = marginStamp(layout.left), right = marginStamp(layout.right);
    if (!left || !right || left.region !== right.region || left.start !== right.start || left.end !== right.end) return false;
    if (left.region && left.region !== printed) return false;
    if (left.start === effectiveDate && left.end === expirationDate) return true;
    // Corrected regional stamps and Alaska's date-only stamps can span a
    // full base edition. One boundary must coincide with this 28-day cycle.
    return Boolean(left.region || printed === 'AK') &&
        Date.parse(left.end) - Date.parse(left.start) === 56 * 86_400_000 &&
        (left.start === effectiveDate || left.end === expirationDate);
}

function marginStamp(text: string) {
    const value = text.replace(/^CORRECTEDCOPY:/, '');
    const [match] = value.matchAll(STAMP);
    if (match?.[0] === value) return parseStamp(match);
}

function parseStamp(match: RegExpMatchArray) {
    const [, id, d1, m1, y1, d2, m2, y2] = match;
    const start = date(d1, m1, y1), end = date(d2, m2, y2);
    if (start && end && start < end) return { region: id?.replace('-', ''), start, end };
}

function date(day: string, month: string, year: string): string | null {
    const index = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'].indexOf(month.toUpperCase());
    if (index < 0) return null;
    const result = `${year.length === 2 ? '20' : ''}${year}-${String(index + 1).padStart(2, '0')}-${day.padStart(2, '0')}`;
    const parsed = new Date(result + 'T00:00:00Z');
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === result ? result : null;
}
