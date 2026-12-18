import type { PdfTextItem } from './procedures.ts';

// Cache page observations, never an edition-specific acceptance decision.
export type SectionLayout = {
    headers: string[];
    footers: string[];
    left: string;
    right: string;
};

export type SectionItem = PdfTextItem & { vertical: number };

function compact(text: string): string {
    return text.toUpperCase().replace(/[\u2010-\u2015\u2212]/g, '-').replace(/\s+/g, '');
}

/** PDF.js reports content-stream order. Reassemble narrow edge rows by
 * baseline and each rotated margin in its own reading direction. */
export function sectionLayout(items: SectionItem[], width: number, height: number): SectionLayout {
    const rows: SectionItem[][] = [];
    const edge = items.filter(item => !item.vertical && (item.y < height * 0.12 || item.y > height * 0.88));
    for (const item of edge.sort((a, b) => a.y - b.y)) {
        const row = rows.at(-1);
        // The footer's region and title have slightly different baselines.
        if (row && item.y - row[0].y <= height * 0.005) row.push(item);
        else rows.push([item]);
    }

    const read = (row: SectionItem[]) => compact(row.map(item => item.text).join(''));
    const lines = (top: boolean) => rows.filter(row => (row[0].y > height / 2) === top)
        .map(row => read(row.sort((a, b) => a.x - b.x)));
    const margin = (direction: -1 | 1) => read(items.filter(item => item.vertical === direction &&
        (direction < 0 ? item.x < width * 0.05 : item.x > width * 0.95))
        .sort((a, b) => direction * (a.y - b.y)));
    return { headers: lines(true), footers: lines(false), left: margin(-1), right: margin(1) };
}
