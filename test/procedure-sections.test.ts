import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { buildProcedureCatalog } from '../build-procedures.ts';
import { parseProcedureCatalog, resolveVolumePageIndexes } from '../lib/procedures.ts';
import { individualSectionId, resolveIndividualSection } from '../lib/procedure-sections.ts';
import { sha256File } from '../lib/fs-utils.ts';

const XML = await fs.readFile(new URL('./fixtures/procedure-catalog.xml', import.meta.url), 'utf8');
const fixture = new URL('./fixtures/ec3-section-2026-10-29/', import.meta.url);

test('captured misplaced EC3 section recovers every XML target from the separately published current section', async () => {
    const catalog = parseProcedureCatalog(await fs.readFile(new URL('catalog.xml', fixture), 'utf8'), 'captured', 'test');
    const bound = JSON.parse(await fs.readFile(new URL('ec3-pages.json', fixture), 'utf8'));
    const individual = JSON.parse(await fs.readFile(new URL('ec3-takeoff-pages.json', fixture), 'utf8'));
    assert.deepEqual(resolveVolumePageIndexes(catalog, 'EC3', bound), { resolved: 0, unresolved: 165 });
    const recovered = resolveIndividualSection(catalog, 'EC3TO.PDF', individual);
    assert.equal(recovered.length, 165);
    assert.ok(recovered.every(item => item.pageIndex >= 0 && item.pageIndex < 77));
    assert.equal(new Set(recovered.map(item => item.procedure.id)).size, 165);
    assert.ok(catalog.airports.every(airport => airport.procedures.every(p => p.volumeTarget.pageIndex === null)), 'proof planning does not mutate source metadata');
    assert.deepEqual(resolveIndividualSection(catalog, 'OTHER.PDF', individual), []);
});

test('November d-TPP separates the EC-3 takeoff heading from both date stamps on every page', async () => {
    // The 2612 XML has the same 165 airport/section targets. Only the side
    // stamps changed in the PDF.js index, so reuse the captured 2611 body.
    const xml = (await fs.readFile(new URL('catalog.xml', fixture), 'utf8'))
        .replace('cycle="2611"', 'cycle="2612"')
        .replace('from_edate="0901Z  10/29/26"', 'from_edate="0901Z  11/26/26"')
        .replace('to_edate="0901Z  11/26/26"', 'to_edate="0901Z  12/24/26"');
    const catalog = parseProcedureCatalog(xml, 'captured', 'test');
    const stamp = '26 NOV 2026 to 24 DEC 2026';
    const pages = JSON.parse((await fs.readFile(new URL('ec3-takeoff-pages.json', fixture), 'utf8'))
        .replaceAll('CORRECTED COPY: EC-3, 29 OCT 26 to 24 DEC 26', stamp));
    // Independently computed from https://aeronav.faa.gov/d-tpp/2612/EC3TO.PDF
    assert.equal(createHash('sha256').update(JSON.stringify(pages)).digest('hex'),
        '180d3ce82b2f7b1f1c82617e11195daa962e5c381156783ba665ff74a28eb9d6');
    const resolved = resolveIndividualSection(catalog, 'EC3TO.PDF', pages);
    assert.equal(new Set(resolved.map(entry => entry.procedure.id)).size, 165);
    assert.equal(resolved.find(entry => entry.procedure.namedDestination === '(ALN)')?.pageIndex, 0);

    const last = pages.at(-1);
    for (const text of [
        last.text.replace('EC-3', 'NE-4'),
        last.text.replace('EC-3', '') + ' EC-3',
        last.text.replace('TAKEOFF MINS', 'ALTERNATE MINS'),
        last.text.replace(stamp, ''),
        last.text.replace(stamp, '29 OCT 2026 to 26 NOV 2026'),
        last.text.replaceAll('26 NOV', '31 NOV'),
        last.text.replaceAll('24 DEC', '23 DEC'),
        last.text.replace(stamp, 'NE-4, ' + stamp),
        last.text.replace('EC-3', 'NE-4').replaceAll(stamp, 'EC-3, ' + stamp),
    ]) {
        const invalid = [...pages.slice(0, -1), { ...last, text }];
        assert.deepEqual(resolveIndividualSection(catalog, 'EC3TO.PDF', invalid), []);
    }
});

test('section fallback generalizes across regions while rejecting wrong regions, dates, sections, airports and unsupported products', () => {
    for (const region of ['SW2', 'NE4', 'EC3', 'NC1']) {
        const catalog = parseProcedureCatalog(XML.replace('SW-2', region).replace('SW2TO.PDF', `${region}TO.PDF`), 'test', 'hash');
        const page = { pageIndex: 7, pageLabels: ['L13'], text: `HAYWARD EXEC (HWD) ${region}, 03 SEP 26 to 29 OCT 26` };
        const name = `${region}TO.PDF`;
        assert.equal(resolveIndividualSection(catalog, name, [page]).length, 1);
        for (const bad of [
            { ...page, pageLabels: ['M13'] },
            { ...page, text: page.text.replace('(HWD)', '(BAD)') },
            { ...page, text: page.text.replace(region + ',', 'XX1,') },
            { ...page, text: page.text.replace('03 SEP', '04 SEP') },
            { ...page, text: page.text.replace('29 OCT', '30 SEP') },
            { ...page, text: page.text.replace('03 SEP', '31 SEP') },
            { ...page, text: 'HAYWARD EXEC (HWD)' },
            { ...page, text: page.text + ' XX1, 03 SEP 26 to 29 OCT 26' },
        ]) assert.deepEqual(resolveIndividualSection(catalog, name, [bad]), [], JSON.stringify(bad));
        const unsupported = structuredClone(catalog);
        unsupported.airports[0].procedures[0].source.chartCode = 'NEW';
        assert.deepEqual(resolveIndividualSection(unsupported, name, [page]), []);
        assert.deepEqual(resolveIndividualSection(catalog, name, [page, {
            ...page, pageIndex: 8, pageLabels: ['L14'], text: 'OTHER AIRPORT (BAD) XX1, 03 SEP 26 to 29 OCT 26',
        }]), [], 'a matching first page cannot conceal a wrong continuation page');
    }
});

function sectionPdf(region = 'SW2', airport = 'HWD', end = '29 OCT 26', extra = '') {
    const text = `BT /F1 7 Tf 188 580 Td (L13) Tj ET\nBT /F1 7 Tf 40 300 Td (HAYWARD EXEC \\(${airport}\\)) Tj ET\n` +
        `BT /F1 7 Tf 30 100 Td (${region}, 03 SEP 26 to ${end}${extra}) Tj ET\n`;
    const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [4 0 R] /Count 1 >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 387 594] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>',
        `<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}endstream`];
    let pdf = '%PDF-1.4\n'; const offsets = [0];
    for (const [i, object] of objects.entries()) { offsets.push(Buffer.byteLength(pdf)); pdf += `${i + 1} 0 obj\n${object}\nendobj\n`; }
    const xref = Buffer.byteLength(pdf);
    pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n` + offsets.slice(1).map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('');
    return `${pdf}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}

test('offline section recovery publishes immutable source bytes, preserves failures, reuses unchanged results and returns to repaired books', async t => {
    const output = await fs.mkdtemp(path.join(os.tmpdir(), 'faa-section-')); t.after(() => fs.rm(output, { recursive: true, force: true }));
    t.mock.method(globalThis, 'fetch', () => { throw new Error('offline build must not fetch'); });
    const root = path.join(output, 'sources/2026-09-03/tpp'), published = path.join(output, 'charts/2026-09-03/tpp');
    await fs.mkdir(path.join(root, 'individual'), { recursive: true });
    const sourceXml = path.join(output, 'source.xml'); await fs.writeFile(sourceXml, XML);
    const book = await fs.readFile(new URL('./fixtures/procedure-volume.pdf', import.meta.url), 'utf8');
    // Same byte lengths preserve this fixture's PDF cross-reference offsets.
    await fs.writeFile(path.join(root, 'tpp-sw2.pdf'), book.replaceAll('HWD', 'BAD'));
    const options = { output, sourceXml };
    await assert.rejects(buildProcedureCatalog(options), /1 PDF page targets could not be resolved/);
    const source = path.join(root, 'individual/SW2TO.PDF'); await fs.writeFile(source, sectionPdf());
    const first = await buildProcedureCatalog(options), target = first.airports[0].procedures[0].volumeTarget;
    assert.equal(target.volumeId, individualSectionId('SW2TO.PDF')); assert.equal(target.pageIndex, 0);
    assert.deepEqual(first.volumes.map(v => v.resolvedTargetCount).sort(), [1, 2]);
    const section = first.volumes.find(v => v.id === target.volumeId)!;
    assert.equal(await sha256File(path.join(published, section.url)), await sha256File(source));
    assert.deepEqual(await buildProcedureCatalog(options), first, 'unchanged verified fallback preserves catalog and clocks');
    const manifest = await fs.readFile(path.join(published, 'manifest.json'), 'utf8');
    await fs.writeFile(source, sectionPdf('NE4'));
    await assert.rejects(buildProcedureCatalog(options), /1 PDF page targets could not be resolved/);
    assert.equal(await fs.readFile(path.join(published, 'manifest.json'), 'utf8'), manifest);
    assert.equal(await sha256File(path.join(published, section.url)), section.sha256, 'failed source correction cannot change published bytes');
    await fs.writeFile(path.join(root, 'tpp-sw2.pdf'), book);
    const repaired = await buildProcedureCatalog(options);
    assert.equal(repaired.volumes.length, 1); assert.equal(repaired.airports[0].procedures[0].volumeTarget.volumeId, 'SW2');
});

test('online recovery revalidates the XML-listed section and publishes same-edition corrections', async t => {
    const output = await fs.mkdtemp(path.join(os.tmpdir(), 'faa-section-online-')); t.after(() => fs.rm(output, { recursive: true, force: true }));
    const root = path.join(output, 'sources/2026-09-03/tpp'); await fs.mkdir(root, { recursive: true });
    const book = await fs.readFile(new URL('./fixtures/procedure-volume.pdf', import.meta.url), 'utf8');
    await fs.writeFile(path.join(root, 'tpp-sw2.pdf'), book.replaceAll('HWD', 'BAD'));
    let revision = '', reads = 0;
    t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
        const url = String(input);
        if (url.endsWith('/xml_data/d-tpp_Metafile.xml')) return new Response(XML);
        assert.equal(url, 'https://aeronav.faa.gov/d-tpp/2609/SW2TO.PDF'); reads++;
        return new Response(sectionPdf('SW2', 'HWD', '29 OCT 26', revision));
    });
    const options = { output, effectiveDate: '2026-09-03' };
    const first = await buildProcedureCatalog(options); revision = ' CORRECTED';
    const corrected = await buildProcedureCatalog(options); assert.equal(reads, 2);
    assert.notEqual(first.volumes.find(v => v.id.startsWith('DTPP')).sha256, corrected.volumes.find(v => v.id.startsWith('DTPP')).sha256);
    assert.deepEqual(first.airports, corrected.airports, 'source correction does not rewrite procedure records');
});
