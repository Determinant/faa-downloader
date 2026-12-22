/** Each object is assigned its 1-based position. Object 1 is the catalog. */
export function pdfDocument(objects: string[]): string {
    let pdf = '%PDF-1.4\n';
    const offsets = [0];
    for (const [index, object] of objects.entries()) {
        offsets.push(Buffer.byteLength(pdf));
        pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    }
    const xref = Buffer.byteLength(pdf);
    pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
    for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
    return `${pdf}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}

export const pdfStream = (text: string) => `<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}endstream`;

/** Three printed pages, optionally with the Chart Supplement directory outline. */
export function chartBook(pages: [string, string, string], supplement: boolean): string {
    const page = (contents: number) => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 405 612] /Resources << /Font << /F1 6 0 R >> >> /Contents ${contents} 0 R >>`;
    return pdfDocument([
        `<< /Type /Catalog /Pages 2 0 R${supplement ? ' /Outlines 10 0 R' : ''} >>`,
        '<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 >>',
        page(7), page(8), page(9),
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
        ...pages.map(pdfStream),
        ...(supplement ? [
            '<< /Type /Outlines /First 11 0 R /Last 12 0 R /Count 2 >>',
            '<< /Title (SECTION 2: DIRECTORY) /Parent 10 0 R /Next 12 0 R /Dest [4 0 R /Fit] >>',
            '<< /Title (SECTION 3: OTHER) /Parent 10 0 R /Prev 11 0 R /Dest [5 0 R /Fit] >>'
        ] : [])
    ]);
}
