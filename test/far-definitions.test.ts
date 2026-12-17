import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import xpath from 'xpath';
import { FAR_SUPPLEMENTS, normalizeFarSupplement } from '../lib/far-supplements.ts';
import { renderXmlToHtml } from '../lib/site-generator.ts';
import { preparePartHtmlForSplitShell } from '../lib/site.ts';
import { filterFarXmlByKeepParts, parseXml } from '../lib/xml-transform.ts';

const compact = (text: string) => text.replace(/\s+/g, '');
const fixturePath = new URL('fixtures/far-definitions.xml', import.meta.url);

async function render(xml: string, t) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'far-definition-test-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const xmlPath = path.join(root, 'source.xml');
    const htmlPath = path.join(root, 'page.html');
    await fs.writeFile(xmlPath, xml);
    await renderXmlToHtml({ xmlPath, htmlPath, xslPath: new URL('../cfr-ecfr.xsl', import.meta.url).pathname });
    const dom = new JSDOM(preparePartHtmlForSplitShell(await fs.readFile(htmlPath, 'utf8')), { runScripts: 'outside-only' });
    t.after(() => dom.window.close());
    await new Promise(resolve => dom.window.addEventListener('load', resolve, { once: true }));
    dom.window.eval(await fs.readFile(new URL('../node_modules/js-treeview/dist/treeview.min.js', import.meta.url), 'utf8'));
    for (const script of dom.window.document.querySelectorAll('script:not([src])')) dom.window.eval(script.textContent);
    return dom;
}

for (const [partIndex, sectionNumber, count] of [[0, '830.2', 9], [1, '1552.3', 18]] as const) {
    test(`${sectionNumber} renders every definition as a separate tree item in source order`, async t => {
        const sourceDoc = parseXml(await fs.readFile(fixturePath, 'utf8'));
        const section = xpath.select1(`//DIV8[@N='${sectionNumber}']`, sourceDoc);
        const paragraphs = xpath.select('./P', section);
        const expectedTerms = xpath.select('./P/I[1]', section).map(term => term.textContent);
        const source = FAR_SUPPLEMENTS[partIndex];
        const xml = normalizeFarSupplement(`<DIV5 TYPE="PART" N="${source.part}"><HEAD>PART ${source.part}</HEAD>${section.toString()}</DIV5>`, source,
            { sourceType: 'ecfr', date: '2026-12-14', year: null });
        const dom = await render(xml, t);
        const rendered = dom.window.document.getElementById(`seqnum${sectionNumber}`);
        const roots = JSON.parse(JSON.stringify(dom.window.__FAR_TREE_JSON[0].nodes));
        assert.equal(roots.length, count);
        assert.deepEqual(roots.map(node => node.marker), expectedTerms);
        assert.equal(rendered.querySelectorAll(':scope > p:not(.x-small)').length, 1, 'the introduction remains above the tree');
        const displayedText = [...rendered.querySelectorAll('p.p:not(.x-small), .tree-leaf-text')].map(node => node.textContent).join('');
        assert.equal(compact(displayedText), compact(paragraphs.map(node => node.textContent).join('')), 'all paragraph text stays in source order');

        if (sectionNumber === '830.2') {
            const serious = roots.find(node => node.marker === 'Serious injury');
            assert.deepEqual(serious.children.map(node => node.marker), ['(1)', '(2)', '(3)', '(4)', '(5)']);
            assert.equal(roots.find(node => node.marker === 'Unmanned aircraft accident').children.length, 2);
        } else {
            assert.equal(roots.find(node => node.marker === 'Flight training provider').children.length, 3);
            const recurrent = roots.find(node => node.marker === 'Recurrent training');
            assert.deepEqual(recurrent.children.map(node => node.marker), ['(1)', '(2)']);
            assert.deepEqual(recurrent.children.map(node => node.children.map(child => child.marker)), [['(i)', '(ii)'], ['(i)', '(ii)']]);
        }
        assert.ok(rendered.querySelector('.tree-child-leaves.hidden'), 'subclauses initially collapse');
        rendered.querySelector('.reg-tree-btn').click();
        assert.equal(rendered.querySelectorAll('.tree-child-leaves.hidden').length, 0);
        rendered.querySelectorAll('.reg-tree-btn')[1].click();
        assert.ok(rendered.querySelector('.tree-child-leaves.hidden'));
    });
}

test('annual definitions nest under their numbered introduction and resume the enclosing list', async t => {
    const xml = filterFarXmlByKeepParts(`<ROOT><PART><EAR>Pt. 61</EAR><SECTION>
        <SECTNO>§ 61.1</SECTNO><SUBJECT>Applicability and definitions.</SUBJECT>
        <P>(a) General requirements.</P><P>(b) For the purpose of this part:</P>
        <P><E T="03">Accredited</E> has the same meaning as defined elsewhere.</P>
        <FP><E T="03">Authorized instructor</E> means—</FP>
        <P>(i) First qualification.</P><P>(ii) Second qualification.</P>
        <P><E T="03">Training device</E> means a device.</P>
        <P>(c) Other requirements.</P>
        </SECTION></PART></ROOT>`);
    assert.equal(filterFarXmlByKeepParts(xml), xml, 'normalization is idempotent');
    const dom = await render(xml, t);
    const roots = JSON.parse(JSON.stringify(dom.window.__FAR_TREE_JSON[0].nodes));
    assert.deepEqual(roots.map(node => node.marker), ['(a)', '(b)', '(c)']);
    assert.deepEqual(roots[1].children.map(node => node.marker), ['Accredited', 'Authorized instructor', 'Training device']);
    assert.deepEqual(roots[1].children[1].children.map(node => node.marker), ['(i)', '(ii)']);
    assert.deepEqual(roots[1].children[1].children.map(node => node.level), [3, 3]);
});

for (const [before, ambiguous, after] of [['h', 'i', 'j'], ['u', 'v', 'w'], ['w', 'x', 'y']]) {
    test(`definitions under (${before}) resume the outer (${ambiguous}) and (${after}) clauses`, async t => {
        const xml = filterFarXmlByKeepParts(`<ROOT><PART><EAR>Pt. 61</EAR><SECTION>
            <SECTNO>§ 61.1</SECTNO><SUBJECT>Requirements.</SUBJECT>
            <P>(${before}) Definitions. For purposes of this section:</P>
            <P><I>Certificate</I> means the applicable certificate.</P>
            <P>(${ambiguous}) Other requirements.</P>
            <P><I>The applicant</I> includes a copy with the application.</P>
            <P>(${after}) Further requirements.</P>
            </SECTION></PART></ROOT>`);
        const doc = parseXml(xml);
        assert.equal(filterFarXmlByKeepParts(xml), xml, 'outer-list normalization remains idempotent');
        assert.deepEqual(xpath.select('//P/@DEFINITION-TERM', doc).map(node => node.value), ['Certificate']);
        assert.deepEqual(xpath.select('//P/@LEVEL', doc).map(node => node.value), ['1', '2', '1', '1']);
        const dom = await render(xml, t);
        const roots = JSON.parse(JSON.stringify(dom.window.__FAR_TREE_JSON)).flatMap(tree => tree.nodes);
        assert.ok(roots.some(node => node.marker === `(${ambiguous})`));
        assert.equal(roots.find(node => node.marker === `(${before})`).children[0].marker, 'Certificate');
    });
}

test('Roman definition clauses remain nested before an ambiguous outer clause resumes', async t => {
    const xml = filterFarXmlByKeepParts(`<ROOT><PART><EAR>Pt. 61</EAR><SECTION>
        <SECTNO>§ 61.1</SECTNO><SUBJECT>Requirements.</SUBJECT>
        <P>(h) Definitions. For purposes of this section:</P>
        <P><I>Instructor</I> means—</P><P>(i) First condition.</P><P>(ii) Second condition.</P>
        <P>(i) Other requirements.</P><P>(j) Final requirements.</P>
        </SECTION></PART></ROOT>`);
    const dom = await render(xml, t);
    const roots = JSON.parse(JSON.stringify(dom.window.__FAR_TREE_JSON)).flatMap(tree => tree.nodes);
    assert.deepEqual(roots.map(node => node.marker), ['(h)', '(i)', '(j)']);
    assert.deepEqual(roots[0].children[0].children.map(node => node.marker), ['(i)', '(ii)']);
});

for (const [outer, resume, roman] of [['u', 'v', ['i', 'ii', 'iii', 'iv', 'v', 'vi']],
    ['w', 'x', ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x', 'xi']]] as const) {
    test(`Roman (${resume}) continues a definition before the outer (${resume}) resumes`, () => {
        const xml = filterFarXmlByKeepParts(`<ROOT><PART><EAR>Pt. 61</EAR><SECTION>
            <SECTNO>§ 61.1</SECTNO><SUBJECT>Requirements.</SUBJECT>
            <P>(${outer}) Definitions.</P><P><I>Certificate</I> means a document.</P>
            ${roman.map(marker => `<P>(${marker}) A condition.</P>`).join('')}
            <P>(${resume}) Other requirements.</P></SECTION></PART></ROOT>`);
        assert.deepEqual(xpath.select('//P/@LEVEL', parseXml(xml)).map(node => node.value),
            ['1', '2', ...roman.map(() => '3'), '1']);
        assert.equal(filterFarXmlByKeepParts(xml), xml);
    });
}

test('alphabetic clauses inside a definition preserve their own ambiguous letters', () => {
    const xml = filterFarXmlByKeepParts(`<ROOT><PART><EAR>Pt. 61</EAR><SECTION>
        <SECTNO>§ 61.1</SECTNO><SUBJECT>Requirements.</SUBJECT>
        <P>(a) Definitions.</P><P><I>Certificate</I> means a document:</P>
        <P>(h) One condition.</P><P>(i) Another condition.</P><P>(j) A final condition.</P>
        <P>(b) Other requirements.</P></SECTION></PART></ROOT>`);
    assert.deepEqual(xpath.select('//P/@LEVEL', parseXml(xml)).map(node => node.value), ['1', '2', '3', '3', '3', '1']);
});

test('definition headings and ordinary prose retain their text and positions', async t => {
    const xml = filterFarXmlByKeepParts(`<ROOT><PART><EAR>Pt. 1</EAR><SECTION>
        <SECTNO>§ 1.1</SECTNO><SUBJECT>General definitions.</SUBJECT>
        <P>Definitions follow.</P>
        <P><I>Category:</I></P><P>(1) First category.</P>
        <P><I>Fireproof—</I></P><P>(1) First condition.</P>
        <P><I>Route</I> is a designated path.</P>
        <P><I>Purpose.</I> This is ordinary explanatory prose.</P>
        <NOTE><P>An intervening note.</P></NOTE>
        <P><I>Aircraft</I> means a device. References to paragraph (a) of this section remain intact.</P>
        <P>The term <I>means</I> does not make this a definition.</P>
        </SECTION></PART></ROOT>`);
    const dom = await render(xml, t);
    const trees = JSON.parse(JSON.stringify(dom.window.__FAR_TREE_JSON));
    assert.deepEqual(trees.flatMap(tree => tree.nodes.map(node => node.marker)), ['Category', 'Fireproof', 'Route', 'Aircraft']);
    const section = dom.window.document.getElementById('seqnum1.1');
    const texts = [...section.querySelectorAll('p.p, .tree-leaf-text')].map(node => node.textContent);
    assert.deepEqual(texts.map(text => text.replace(/\s+/g, ' ').trim()), [
        'Definitions follow.', 'Category:', '(1) First category.',
        'Fireproof—', '(1) First condition.', 'Route is a designated path.',
        'Purpose. This is ordinary explanatory prose.', 'An intervening note.',
        'Aircraft means a device. References to paragraph (a) of this section remain intact.',
        'The term means does not make this a definition.'
    ]);
});

test('qualified and partly formatted terms become individual definitions without changing punctuation', async t => {
    const paragraphs = `<P><I>Approved</I>, unless used with reference to another person, means approved by the FAA.</P>
        <P><I>Category A,</I> with respect to transport category rotorcraft, means multiengine rotorcraft.</P>
        <P><I>Alert Area.</I> An alert area is established to inform pilots.</P>
        <P><I>Final approach fix (FAF)</I> defines the beginning of the final approach segment.</P>
        <P><I>Synthetic vision</I> system means an electronic means to display an image.</P>
        <P><I>Maximum speed, V</I><E T="52">FC</E>/M<E T="52">FC</E> means a speed.</P>
        <P><I>Rated 2 <FR>1/2</FR>-minute OEI power</I>, with respect to engines, means the approved power.</P>
        <P><I>External-load attaching means</I> means the structural components used to attach an external load.</P>
        <P>(xiii)-(xiv) [Reserved]</P>`;
    const xml = filterFarXmlByKeepParts(`<ROOT><PART><EAR>Pt. 1</EAR><SECTION>
        <SECTNO>§ 1.1</SECTNO><SUBJECT>General definitions.</SUBJECT>${paragraphs}</SECTION></PART></ROOT>`);
    const terms = xpath.select('//P/@DEFINITION-TERM', parseXml(xml)).map(node => node.value);
    assert.deepEqual(terms, ['Approved', 'Category A', 'Alert Area', 'Final approach fix (FAF)',
        'Synthetic vision system', 'Maximum speed, VFC/MFC', 'Rated 2 1/2-minute OEI power', 'External-load attaching means']);
    const dom = await render(xml, t);
    const texts = [...dom.window.document.querySelectorAll('.tree-leaf-text')].map(node => node.textContent);
    assert.equal(texts[0], 'Approved, unless used with reference to another person, means approved by the FAA.');
    assert.equal(texts[2], 'Alert Area. An alert area is established to inform pilots.');
    assert.equal(texts.at(-1), '(xiii)-(xiv) [Reserved]');
    assert.equal(compact(texts.join('')), compact(parseXml(`<ROOT>${paragraphs}</ROOT>`).documentElement.textContent));
});

test('ordinary italicized prose cannot open or extend a definition block', () => {
    const xml = filterFarXmlByKeepParts(`<ROOT><PART><EAR>Pt. 61</EAR><SECTION>
        <SECTNO>§ 61.1</SECTNO><SUBJECT>Application requirements.</SUBJECT>
        <P><I>The applicant</I> includes a copy of the certificate with the application.</P>
        <P>(a) Definitions. For purposes of this section:</P>
        <P><I>Certificate</I> means the applicable certificate.</P>
        <P>(b) Application procedures.</P>
        <P><I>The applicant</I> includes supporting records with the application.</P>
        </SECTION></PART></ROOT>`);
    assert.deepEqual(xpath.select('//P/@DEFINITION-TERM', parseXml(xml)).map(node => node.value), ['Certificate']);
});

test('a mixed section heading does not extend a closed definition block', () => {
    const xml = filterFarXmlByKeepParts(`<ROOT><PART><EAR>Pt. 61</EAR><SECTION>
        <SECTNO>§ 61.1</SECTNO><SUBJECT>Applicability and definitions.</SUBJECT>
        <P>(h) Definitions.</P><P><I>Certificate</I> means the applicable certificate.</P>
        <P>(i) Application procedures.</P><P><I>The applicant</I> includes supporting records.</P>
        <P>(j) Definitions for a separate procedure:</P><P><I>Record</I> means a record.</P>
        </SECTION></PART></ROOT>`);
    assert.deepEqual(xpath.select('//P/@DEFINITION-TERM', parseXml(xml)).map(node => node.value), ['Certificate', 'Record']);
    assert.equal(filterFarXmlByKeepParts(xml), xml);
});

test('an unmarked list between definitions keeps its numbered clauses as siblings', async t => {
    const xml = filterFarXmlByKeepParts(`<ROOT><PART><EAR>Pt. 97</EAR><SECTION>
        <SECTNO>§ 97.3</SECTNO><SUBJECT>Symbols and terms used in procedures.</SUBJECT>
        <P><I>Category</I> means one of these categories:</P><P>(1) First category.</P><P>(2) Second category.</P>
        <P><I>Approach procedure segments</I> for which altitudes and paths are prescribed are as follows—</P>
        <P>(1) Initial approach.</P><P>(2) Intermediate approach.</P><P>(3) Final approach.</P>
        <P><I>Ceiling</I> means the ceiling.</P>
        </SECTION></PART></ROOT>`);
    const dom = await render(xml, t);
    const roots = JSON.parse(JSON.stringify(dom.window.__FAR_TREE_JSON)).flatMap(tree => tree.nodes);
    assert.deepEqual(roots.map(node => node.marker), ['Category', '', 'Ceiling']);
    assert.deepEqual(roots[1].children.map(node => node.marker), ['(1)', '(2)', '(3)']);
    assert.ok(roots[1].children.every(node => node.children.length === 0));
});

test('numbered trees across tables and notes match the generator before the supplements were added', async t => {
    const source = await fs.readFile(new URL('fixtures/far-numbered-regression.xml', import.meta.url), 'utf8');
    const expected = JSON.parse(await fs.readFile(new URL('fixtures/far-numbered-regression.json', import.meta.url), 'utf8'));
    const dom = await render(filterFarXmlByKeepParts(source), t);
    const trees = JSON.parse(JSON.stringify(dom.window.__FAR_TREE_JSON));
    const clean = node => ({ name: compact(node.name), marker: node.marker, children: node.children.map(clean) });
    for (const section of expected.sections) {
        const number = section.section.replace('seqnum', '');
        const nodes = trees.filter(tree => tree.section_no === `§ ${number}`).flatMap(tree => tree.nodes).map(clean);
        assert.deepEqual(nodes, section.nodes, `Baseline tree changed in § ${number}`);
    }
});

test('source definition variants retain every term and the enclosing numbered paragraph', async t => {
    const xml = filterFarXmlByKeepParts(await fs.readFile(new URL('fixtures/far-definition-variants.xml', import.meta.url), 'utf8'));
    assert.equal(filterFarXmlByKeepParts(xml), xml, 'definition normalization remains idempotent');
    const dom = await render(xml, t);
    const trees = JSON.parse(JSON.stringify(dom.window.__FAR_TREE_JSON));
    const expected = [
        ['1.2', '', 119], ['91.227', '(a)', 9], ['91.1057', '(a)', 9],
        ['105.3', '', 20], ['121.431', '(b)', 3], ['142.3', '', 12]
    ] as const;
    for (const [section, parentMarker, count] of expected) {
        const roots = trees.filter(tree => tree.section_no === `§ ${section}`).flatMap(tree => tree.nodes);
        const definitions = parentMarker ? roots.find(node => node.marker === parentMarker)?.children : roots;
        assert.equal(definitions?.length, count, `Definition count under ${section}${parentMarker}`);
        assert.ok(definitions.every(node => node.marker && !node.marker.startsWith('(')), `Each term is an item in ${section}`);
    }
    const symbols = trees.filter(tree => tree.section_no === '§ 1.2').flatMap(tree => tree.nodes.map(node => node.marker));
    assert.ok(symbols.includes('EWIS'));
    assert.ok(symbols.includes('VTOSS'));
    assert.ok(symbols.includes('V2min'));
    const adsb = trees.find(tree => tree.section_no === '§ 91.227').nodes[0].children;
    assert.deepEqual(adsb.map(node => node.marker), ['ADS-B Out', 'Navigation Accuracy Category for Position (NACP)',
        'Navigation Accuracy Category for Velocity (NACV)', 'Navigation Integrity Category (NIC)', 'Position Source',
        'Source Integrity Level (SIL)', 'System Design Assurance (SDA)', 'Total latency', 'Uncompensated latency']);
});
