import { createHash } from 'node:crypto';
import { resolveVolumePageIndexes, type IndexedPdfPage, type ProcedureCatalog, type ProcedureRecord } from './procedures.ts';

/** Individual d-TPP textual sections are independent publications. Their FAA
 * XML filename, regional side identifier, dates and airport entry must agree;
 * a similarly numbered page in another region is never a replacement. */
export function resolveIndividualSection(catalog: ProcedureCatalog, pdfName: string, pages: IndexedPdfPage[]):
    { procedure: ProcedureRecord; pageIndex: number }[] {
    const selected = catalog.airports.flatMap(airport => airport.procedures
        .filter(procedure => procedure.pdfName === pdfName && procedure.volumeTarget?.pageIndex === null)
        .map(procedure => ({ airport, procedure })));
    if (!selected.length || selected.some(({ procedure }) =>
        !procedure.namedDestination || !['MIN', 'HOT', 'LAH'].includes(procedure.source.chartCode) ||
        !procedure.volumeTarget?.section || procedure.volumeTarget.printedPage)) return [];
    const regions = new Set(selected.map(item => item.airport.volumeId));
    if (regions.size !== 1 || !pages.length || pages.some(page => !sectionCoversEdition(page.text, [...regions][0], catalog))) return [];
    const ids = new Set(selected.map(item => item.procedure.id));
    const candidate = { ...catalog, airports: catalog.airports.map(airport => ({ ...airport,
        procedures: structuredClone(airport.procedures.filter(procedure => ids.has(procedure.id))) })) };
    for (const volume of new Set(selected.map(item => item.procedure.volumeTarget!.volumeId))) {
        if (resolveVolumePageIndexes(candidate, volume, pages).unresolved) return [];
    }
    const resolved = new Map(candidate.airports.flatMap(airport => airport.procedures)
        .map(procedure => [procedure.id, procedure.volumeTarget!.pageIndex!]));
    return selected.flatMap(({ procedure }) => {
        const pageIndex = resolved.get(procedure.id)!;
        const page = pages.find(page => page.pageIndex === pageIndex);
        if (!page) return [];
        return [{ procedure, pageIndex }];
    });
}

export const individualSectionId = (pdfName: string) =>
    'DTPP' + createHash('sha256').update(pdfName).digest('hex').slice(0, 16).toUpperCase();

function sectionCoversEdition(text: string, region: string, catalog: ProcedureCatalog): boolean {
    const matches = [...text.matchAll(/\b([A-Z]{2}(?:-?\d)?)\s*,\s*(\d{1,2})\s*([A-Z]{3})\s*(\d{4}|\d{2})\s*(?:to|-)\s*(\d{1,2})\s*([A-Z]{3})\s*(\d{4}|\d{2})\b/gi)];
    return matches.length > 0 && matches.every(match => {
        const start = date(match[2], match[3], match[4]), end = date(match[5], match[6], match[7]);
        return match[1].replace('-', '').toUpperCase() === region && start !== null && end !== null &&
            start <= catalog.effectiveDate && end >= catalog.expirationDate && start < end;
    });
}

function date(day: string, month: string, year: string): string | null {
    const index = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'].indexOf(month.toUpperCase());
    if (index < 0) return null;
    const result = `${year.length === 2 ? '20' : ''}${year}-${String(index + 1).padStart(2, '0')}-${day.padStart(2, '0')}`;
    const parsed = new Date(result + 'T00:00:00Z');
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === result ? result : null;
}
