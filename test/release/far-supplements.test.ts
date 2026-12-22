import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';
import { element } from '../helpers/dom.ts';
import { mockFetch } from '../helpers/fetch.ts';
import { JSDOM } from 'jsdom';
import { prepareReader } from '../../tools/build-reader.ts';
import { checkUpdates } from '../../tools/check-updates.ts';
import { KEEP_PART_NUMBERS, parseCliArgs } from '../../lib/readers/config.ts';
import {
    FAR_SUPPLEMENTS, loadFarSupplements, normalizeFarSupplement, selectFarSupplements
} from '../../lib/readers/far-supplements.ts';
import { indexFarParts } from '../../lib/readers/xml-index.ts';

const execFileAsync = promisify(execFile);
const repository = new URL('../../', import.meta.url).pathname;
function headingLines(heading: Element) {
    const copy = heading.cloneNode(true) as Element;
    copy.querySelectorAll('[hidden], .heading-break').forEach(node => node.remove());
    return [...copy.children].map(node => node.textContent.trim());
}
const fixtures = [
    { part: '61', section: '61.1', heading: 'Certification', subject: 'Applicability', text: 'Pilot certification fixture.', volume: '1' },
    { part: '830', section: '830.5', heading: 'Accident reporting', subject: 'Immediate notification', text: 'Accident notification fixture.', volume: '7' },
    { part: '1552', section: '1552.31', heading: 'Flight training security program', subject: 'Security threat assessment', text: 'Flight training security fixture.', volume: '9' }
];

type Fixture = typeof fixtures[number];

function ecfrPart(fixture: Fixture) {
    return `<DIV5 TYPE="PART" N="${fixture.part}" VOLUME="${fixture.volume}"><HEAD>PART ${fixture.part}—${fixture.heading}</HEAD>`
        + `<DIV6 TYPE="SUBPART" N="A"><HEAD>Subpart A—General</HEAD>`
        + `<DIV8 TYPE="SECTION" N="${fixture.section}"><HEAD>§ ${fixture.section} ${fixture.subject}.</HEAD>`
        + `<P>(a) ${fixture.text}</P></DIV8></DIV6></DIV5>`;
}

function annualPart(fixture: Fixture) {
    return `<PART><EAR>Pt. ${fixture.part}</EAR><HD>PART ${fixture.part}—${fixture.heading}</HD>`
        + `<CONTENTS><SUBPART><HD>Subpart A—General</HD><SECTNO>${fixture.section}</SECTNO><SUBJECT>${fixture.subject}.</SUBJECT></SUBPART></CONTENTS>`
        + `<SUBPART><HD>Subpart A—General</HD><SECTION><SECTNO>§ ${fixture.section}</SECTNO>`
        + `<SUBJECT>${fixture.subject}.</SUBJECT><P>(a) ${fixture.text}</P></SECTION></SUBPART></PART>`;
}

function annualSource(fixture: Fixture, title = 49, date = '2025-10-01') {
    return `<CFRGRANULE><FDSYS><CFRTITLE>${title}</CFRTITLE><DATE>${date}</DATE></FDSYS>${annualPart(fixture)}</CFRGRANULE>`;
}

function selected(args: string[] = []) {
    return selectFarSupplements(parseCliArgs(args), 14, 'I');
}

test('empty FAR paths cannot silently fall back to downloads or the working directory', () => {
    for (const option of ['--source-xml', '--graphics-zip', '--release-dir']) {
        assert.throws(() => parseCliArgs([option + '=']), /requires a value/);
    }
});

test('default supplements match ASA FAR/AIM and local builds cannot silently fetch or omit them', () => {
    assert.deepEqual(selected().map(source => source.part), ['830', '1552']);
    assert.deepEqual(selected(['--no-supplements']), []);
    assert.throws(() => selected(['--source-xml=faa.xml']), /require --ntsb-xml and --tsa-xml/);
    assert.throws(() => selected(['--source-xml=faa.xml', '--ntsb-xml=ntsb.xml']), /require --ntsb-xml and --tsa-xml/);
    assert.equal(selected(['--source-xml=faa.xml', '--ntsb-xml=ntsb.xml', '--tsa-xml=tsa.xml']).length, 2);
    assert.deepEqual(selected(['--source-xml=faa.xml', '--no-supplements']), []);
    assert.throws(() => selected(['--ntsb-xml=ntsb.xml', '--no-supplements']), /cannot be combined/);
    assert.deepEqual(selectFarSupplements(parseCliArgs([]), 49, 'VIII'), []);
});

test('eCFR supplements fetch only the requested parts using Title 49 publication dates', async t => {
    const urls: string[] = [];
    mockFetch(t, async url => {
        urls.push(url);
        if (url.endsWith('titles.json')) {
            return Response.json({ titles: [{ number: 14, up_to_date_as_of: '2026-08-06' }, { number: 49, up_to_date_as_of: '2026-08-05' }] });
        }
        const part = new URL(url).searchParams.get('part');
        const fixture = fixtures.find(item => item.part === part);
        assert.ok(fixture);
        return new Response(ecfrPart(fixture), { headers: { 'Content-Type': 'application/xml' } });
    });
    const result = await loadFarSupplements(selected(), { sourceType: 'ecfr', explicitDate: null, year: null });
    assert.deepEqual(urls.slice(1).sort(), [
        'https://www.ecfr.gov/api/versioner/v1/full/2026-08-05/title-49.xml?chapter=VIII&part=830',
        'https://www.ecfr.gov/api/versioner/v1/full/2026-08-05/title-49.xml?chapter=XII&part=1552'
    ]);
    assert.match(result[0].farXml, /eCFR snapshot dated 2026-08-05/);
    urls.length = 0;
    await loadFarSupplements(selected(), { sourceType: 'ecfr', explicitDate: '2026-07-01', year: null });
    assert.equal(urls.length, 2);
    assert.ok(urls.every(url => url.includes('/2026-07-01/')));
});

test('annual supplements use part granules in the selected year and retain October edition dates', async t => {
    const urls: string[] = [];
    mockFetch(t, async url => {
        urls.push(url);
        const fixture = url.includes('part830') ? fixtures[1] : fixtures[2];
        return new Response(annualSource(fixture), { headers: { 'Content-Type': 'application/xml' } });
    });
    const result = await loadFarSupplements(selected(), { sourceType: 'annual', explicitDate: null, year: '2025' });
    assert.deepEqual(urls.sort(), [
        'https://www.govinfo.gov/content/pkg/CFR-2025-title49-vol7/xml/CFR-2025-title49-vol7-part830.xml',
        'https://www.govinfo.gov/content/pkg/CFR-2025-title49-vol9/xml/CFR-2025-title49-vol9-part1552.xml'
    ]);
    assert.ok(result.every(source => source.farXml.includes('Annual CFR 2025, dated 2025-10-01')));
});

test('wrong, empty, and mismatched-edition sources fail instead of publishing a partial supplement', () => {
    const source = FAR_SUPPLEMENTS[0];
    const options = { sourceType: 'ecfr', date: 'local source', year: null } as const;
    assert.throws(() => normalizeFarSupplement(ecfrPart(fixtures[2]), source, options), /exactly one NTSB Part 830/);
    assert.throws(() => normalizeFarSupplement('<DIV5 TYPE="PART" N="830"><HEAD>Part 830</HEAD></DIV5>', source, options), /Missing or empty/);
    assert.throws(() => normalizeFarSupplement(annualSource(fixtures[1], 14), source, { ...options, sourceType: 'annual' }), /must be Title 49/);
    assert.throws(() => normalizeFarSupplement(annualSource(fixtures[1]), source, { ...options, sourceType: 'annual', year: '2026' }), /does not match annual year/);
    const annual = annualSource(fixtures[1]).replace('</CFRGRANULE>', `${annualPart(fixtures[2])}</CFRGRANULE>`);
    assert.deepEqual(indexFarParts(normalizeFarSupplement(annual, source, { ...options, sourceType: 'annual' })).map(part => part.partNumber), ['830']);
});

for (const sourceType of ['ecfr', 'annual']) {
    test(`${sourceType} CLI build includes labeled supplements in navigation, search, pages, and offline cache without network access`, async t => {
        const root = await fs.mkdtemp(path.join(os.tmpdir(), 'far-supplements-'));
        t.after(() => fs.rm(root, { recursive: true, force: true }));
        const files = ['faa.xml', 'ntsb.xml', 'tsa.xml'].map(file => path.join(root, file));
        const primary = sourceType === 'ecfr'
            ? `<ROOT><DIV1 TYPE="TITLE" N="14"><HEAD>Title 14—Aeronautics and Space</HEAD><DIV3 TYPE="CHAPTER" N="I"><HEAD>FAA</HEAD>${ecfrPart(fixtures[0])}</DIV3></DIV1></ROOT>`
            : annualSource(fixtures[0], 14, '2025-01-01');
        await Promise.all(files.map((file, index) => fs.writeFile(file, index === 0 ? primary
            : sourceType === 'ecfr' ? ecfrPart(fixtures[index]) : annualSource(fixtures[index]))));
        const guard = path.join(root, 'no-network.mjs');
        await fs.writeFile(guard, 'globalThis.fetch = () => { throw new Error("Unexpected network access"); };');
        const output = path.join(root, 'site');
        await execFileAsync(process.execPath, [
            '--import=tsx', `--import=${guard}`, 'build-far.ts', `--source=${sourceType}`,
            `--source-xml=${files[0]}`, `--ntsb-xml=${files[1]}`, `--tsa-xml=${files[2]}`,
            ...(sourceType === 'annual' ? ['--year=2025'] : []), '--vols=1',
            `--combined=${output}/combined.xml`, `--far=${output}/far.xml`, `--html=${output}/index.html`
        ], { cwd: repository });

        const html = await fs.readFile(path.join(output, 'index.html'), 'utf8');
        const worker = await fs.readFile(path.join(output, 'service-worker.js'), 'utf8');
        const dom = new JSDOM(html, { url: 'https://example.test/index.html', runScripts: 'dangerously' });
        t.after(() => dom.window.close());
        const document = dom.window.document;
        const payload: { search: { sectno: string; partHeading: string }[] } =
            JSON.parse(element(document, '#partPayload').textContent);
        assert.deepEqual(headingLines(element(document, '.toc-part-title a')), ['PART 61', 'Certification']);
        assert.deepEqual(headingLines(element(document, '.toc-subpart-title')), ['Subpart A', 'General']);
        for (const [index, agency] of ['NTSB', 'TSA'].entries()) {
            const fixture = fixtures[index + 1];
            const label = `${agency} — 49 CFR Part ${fixture.part}`;
            const nav = element<HTMLAnchorElement>(document, `.toc-part-title a[href*="part-${fixture.part}.html"]`);
            assert.match(nav.textContent, new RegExp(label));
            const expected = [`${agency} 49 CFR PART ${fixture.part}`, fixture.heading];
            assert.deepEqual(headingLines(nav), expected);
            const href = new URL(nav.href);
            assert.ok(worker.includes(href.pathname.slice(1)), 'part is precached');
            const page = new JSDOM(await fs.readFile(path.join(output, href.pathname), 'utf8'));
            assert.match(element(page.window.document, 'article h1').textContent, new RegExp(`${agency} — 49 CFR`));
            assert.deepEqual(headingLines(element(page.window.document, 'article h1')), expected);
            assert.deepEqual(headingLines(element(page.window.document, 'article h2')), ['Subpart A', 'General']);
            assert.match(element(page.window.document, '#meta').textContent, /Title 49/);
            assert.ok(page.window.document.getElementById(`seqnum${fixture.section}`));
            page.window.close();
            assert.ok(payload.search.some(entry => entry.sectno === `§ ${fixture.section}` && entry.partHeading.startsWith(label)));
            const input = element<HTMLInputElement>(document, '#searchInput');
            input.value = `${agency} ${fixture.part}`;
            input.dispatchEvent(new dom.window.Event('input'));
            await new Promise(resolve => dom.window.setTimeout(resolve, 150));
            assert.equal(element(document, '.search-result-context').textContent,
                `${agency} 49 CFR Part ${fixture.part} · ${fixture.heading} · Subpart A · General`);
            assert.match(document.querySelector('.search-result-title')?.textContent || '', new RegExp(fixture.section.replace('.', '\\.')));
            assert.equal(await fs.readFile(path.join(output, 'sources', FAR_SUPPLEMENTS[index].filename), 'utf8'), await fs.readFile(files[index + 1], 'utf8'));
        }
        assert.match(element(document, '#meta').textContent, sourceType === 'annual' ? /2025-10-01/ : /snapshot date not specified/);
        assert.match(element(document, '#meta').textContent, /Scope: Volumes 1; parts 61\s/);
    });
}

test('monthly FAR runs the production CLI using checked sources and suppresses unchanged releases', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'far-monthly-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const parts = [...KEEP_PART_NUMBERS].map(part => ecfrPart({ ...fixtures[0], part, section: part + '.1' }));
    const chapter = '<DIV1 TYPE="TITLE" N="14"><HEAD>Title 14</HEAD><DIV3 TYPE="CHAPTER" N="I"><HEAD>FAA</HEAD>'
        + parts.join('') + '</DIV3></DIV1>';
    const graphics = Buffer.from([80, 75, 3, 4]);
    let downloads = 0;
    mockFetch(t, async (input, init) => {
        const url = new URL(input);
        if (url.pathname.endsWith('titles.json')) return Response.json({ titles: [
            { number: 14, up_to_date_as_of: '2026-11-26' }, { number: 49, up_to_date_as_of: '2026-11-25' }
        ] });
        if (url.pathname.endsWith('graphics.zip')) return new Response(init.method === 'HEAD' ? null : graphics,
            { headers: { 'last-modified': 'Tue, 24 Nov 2026 00:00:00 GMT', 'content-length': String(graphics.length) } });
        downloads++;
        if (url.pathname.endsWith('title-14.xml')) return new Response(chapter);
        const fixture = fixtures.find(row => row.part === url.searchParams.get('part'));
        assert.ok(fixture);
        return new Response(ecfrPart(fixture));
    });
    const candidate = await prepareReader(root, 'far');
    assert.equal(candidate.changed, true);
    assert.equal(downloads, 3);
    const site = path.join(root, 'readers/far/site');
    const worker = await fs.readFile(path.join(site, 'service-worker.js'), 'utf8');
    assert.match(worker, /far-parts\/part-1552.html/);
    assert.match(await fs.readFile(path.join(site, 'index.html'), 'utf8'), /2026-11-26/);
    assert.ok((await fs.readdir(site, { recursive: true })).every(name => !/\.(xml|zip)$/.test(name)));
    assert.equal((await prepareReader(root, 'far', candidate.fingerprint)).changed, false);
    assert.equal(downloads, 3);
    const manual = await checkUpdates({ output: root, product: 'far' });
    assert.ok('fingerprint' in manual && manual.fingerprint === candidate.fingerprint);
});
