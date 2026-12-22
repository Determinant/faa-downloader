import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import xpath from 'xpath';
import { FAR_SUPPLEMENTS, normalizeFarSupplement } from '../../lib/readers/far-supplements.ts';
import { renderXmlToHtml } from '../../lib/readers/site-generator.ts';
import { preparePartHtmlForSplitShell } from '../../lib/readers/site.ts';
import { filterFarXmlByKeepParts, parseXml } from '../../lib/readers/xml-transform.ts';

const compact = (text: string) => text.replace(/\s+/g, '');
const fixturePath = new URL('../fixtures/far-definitions.xml', import.meta.url);

async function render(xml: string, t) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'far-definition-test-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const xmlPath = path.join(root, 'source.xml');
    const htmlPath = path.join(root, 'page.html');
    await fs.writeFile(xmlPath, xml);
    await renderXmlToHtml({ xmlPath, htmlPath, xslPath: new URL('../../cfr-ecfr.xsl', import.meta.url).pathname });
    const dom = new JSDOM(preparePartHtmlForSplitShell(await fs.readFile(htmlPath, 'utf8')), { runScripts: 'outside-only' });
    t.after(() => dom.window.close());
    await new Promise(resolve => dom.window.addEventListener('load', resolve, { once: true }));
    dom.window.eval(await fs.readFile(new URL('../../node_modules/js-treeview/dist/treeview.min.js', import.meta.url), 'utf8'));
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

test('only citation separators become line breaks in headings', async t => {
    const { window } = await render(`<ROOT><PART><EAR>Pt. 91</EAR><HD>PART 91—First—Second</HD>
        <SUBPART><HD>Subpart AA—Operations—Exceptions</HD>
          <SECTION><SECTNO>§ 91.1</SECTNO><SUBJECT>Airplane—eligibility.</SUBJECT><P>Text—unchanged.</P></SECTION>
        </SUBPART>
        <SUBPART><HD>Subparts B—C [Reserved]</HD></SUBPART>
        <APPENDIX><EAR>Appendix A to Part 91</EAR><HD>Appendix A to Part 91—Category II—Equipment</HD>
          <HD1>Attachment 4 to Appendix A to Part 91—Figure A4E—Sample Statement—Certificate</HD1>
          <HD1>Section I—Test requirements</HD1><HD1>Table 1—Limitations</HD1>
          <HD1>Section 9. Automatic Dependent Surveillance—Broadcast Out</HD1>
        </APPENDIX>
        <APPENDIX><EAR>Appendixes B - C</EAR><HD>Appendixes B—C [Reserved]</HD></APPENDIX>
        </PART></ROOT>`, t);
    const article = window.document.querySelector('article');
    const visible = article.cloneNode(true);
    visible.querySelectorAll('[hidden], .heading-break').forEach(node => node.remove());
    assert.equal(article.querySelector('h1').textContent, 'Pt. 91 — PART 91—First—Second');
    assert.equal(visible.querySelector('h1 .heading-ref').textContent, 'PART 91');
    assert.equal(visible.querySelector('h1 .heading-name').textContent, 'First—Second');
    assert.equal(visible.querySelector('h2 .heading-name').textContent, 'Operations—Exceptions');
    assert.equal(visible.querySelectorAll('h2')[1].textContent, 'Subparts B—C [Reserved]');
    assert.equal(visible.querySelector('h4 .heading-name').textContent, 'Category II—Equipment');
    assert.equal(visible.querySelectorAll('h4')[1].textContent, 'Appendixes B—C [Reserved]');
    const [attachment, section, table, term] = visible.querySelectorAll('.appendix h2');
    assert.equal(attachment.querySelector('.heading-detail').textContent, 'Figure A4E');
    assert.equal(attachment.querySelector('.heading-name').textContent, 'Sample Statement—Certificate');
    assert.equal(section.querySelector('.heading-ref').textContent, 'Section I');
    assert.equal(table.querySelector('.heading-ref').textContent, 'Table 1');
    assert.equal(term.textContent, 'Section 9. Automatic Dependent Surveillance—Broadcast Out');
    assert.equal(visible.querySelector('.section-title').textContent, '§ 91.1 Airplane—eligibility.');
    assert.equal(visible.querySelector('.p').textContent, 'Text—unchanged.');
});

test('tree branches end at the last sibling and keep expandable and plain markers aligned', async t => {
    const xml = filterFarXmlByKeepParts(`<ROOT><PART><EAR>Pt. 61</EAR><SECTION>
        <SECTNO>§ 61.1</SECTNO><SUBJECT>Applicability.</SUBJECT>
        <P>(a) First.</P><P>(1) Nested.</P><P>(i) Detail.</P>
        <P>(2) Another item.</P><P>(b) Second.</P>
        </SECTION></PART></ROOT>`);
    const { window } = await render(xml, t);
    const tree = window.document.querySelector('.reg-tree-view');
    const style = node => window.getComputedStyle(node);
    // jsdom exposes the generated CSS rules but does not render pseudo-elements.
    const rules = [...window.document.styleSheets].flatMap(sheet => [...sheet.cssRules]);
    const hasConnector = (leaf, pseudo, border) => rules.some(rule =>
        rule.style?.getPropertyValue(border) && rule.selectorText?.split(',').some(selector =>
            selector.endsWith(pseudo) && leaf.matches(selector.slice(0, -pseudo.length).trim())));
    const checkAlignment = () => {
        for (const group of [tree, tree.querySelector('.tree-child-leaves')]) {
            const [expandable, plain] = group.querySelectorAll(':scope > .tree-leaf > .tree-leaf-content');
            assert.ok(hasConnector(expandable.parentElement, '::before', 'border-bottom'));
            assert.ok(hasConnector(plain.parentElement, '::before', 'border-bottom'));
            assert.ok(hasConnector(expandable.parentElement, '::after', 'border-left'));
            assert.ok(!hasConnector(plain.parentElement, '::after', 'border-left'));
            const control = expandable.querySelector('.tree-expando:not(.hidden)');
            assert.ok(plain.querySelector('.tree-expando.hidden'));
            assert.equal(style(control).position, 'absolute');
            assert.match(style(control).left, /^(?:calc\()?-[0-9]/, 'control sits left of the marker');
            assert.equal(style(expandable.querySelector('.tree-leaf-text')).marginLeft,
                style(plain.querySelector('.tree-leaf-text')).marginLeft);
        }
    };
    checkAlignment();
    window.document.querySelector('.reg-tree-btn').click();
    checkAlignment();
});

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

test('NTSB footnotes and amendment links never become parents of operative clauses', async t => {
    const xml = normalizeFarSupplement(`<DIV5 TYPE="PART" N="830"><HEAD>PART 830</HEAD>
        <DIV8 TYPE="SECTION" N="830.5"><HEAD>§ 830.5 Notification.</HEAD>
          <P>Notify the office<SU>1</SU> when:</P><FTNT><P><SU>1</SU> Contact information.</P></FTNT>
          <P>(a) Incidents:</P><P>(1) An incident.</P><P>(b) Overdue aircraft.</P>
        </DIV8>
        <DIV8 TYPE="SECTION" N="830.15"><HEAD>§ 830.15 Reports.</HEAD>
          <XREF>Link to an amendment.</XREF><P>(a) Reports.<SU>2</SU></P>
          <FTNT><P><SU>2</SU> Forms are available.</P></FTNT>
          <P>(b) Statement.</P><P>(c) Where to file.</P>
        </DIV8></DIV5>`, FAR_SUPPLEMENTS[0], { sourceType: 'ecfr', date: '2026-12-14', year: null });
    const dom = await render(xml, t);
    const trees = JSON.parse(JSON.stringify(dom.window.__FAR_TREE_JSON));
    assert.deepEqual(trees.map(tree => tree.nodes.map(node => node.marker)), [['(a)', '(b)'], ['(a)', '(b)', '(c)']]);
    assert.equal(trees[0].nodes[0].children[0].marker, '(1)');
    const items = dom.window.document.querySelectorAll('.tree-leaf-text, .note p');
    assert.equal(dom.window.document.querySelector('.tree-leaf-text sup').textContent, '2');
    assert.deepEqual([...items].map(item => item.textContent.trim()), [
        '1 Contact information.', '(a) Incidents:', '(1) An incident.', '(b) Overdue aircraft.',
        '(a) Reports.2', '2 Forms are available.', '(b) Statement.', '(c) Where to file.'
    ]);
});

test('compound markers create distinct parents, including across a return from a Roman list', async t => {
    const xml = filterFarXmlByKeepParts(`<ROOT><PART><EAR>Pt. 91</EAR><SECTION>
        <SECTNO>§ 91.146</SECTNO>
        <P>(g) Previous.</P><P>(h)(1) First.</P><P>(2)(i) Nested.</P><P>(ii) Also nested.</P>
        <P>(i) (1) Resume.</P><P>(2) Second.</P><P>(j). Final.</P>
        </SECTION></PART></ROOT>`);
    assert.equal(filterFarXmlByKeepParts(xml), xml);
    const dom = await render(xml, t);
    const roots = JSON.parse(JSON.stringify(dom.window.__FAR_TREE_JSON[0].nodes));
    assert.deepEqual(roots.map(n => n.marker), ['(g)', '(h)', '(i)', '(j)']);
    assert.deepEqual(roots[1].children.map(n => n.marker), ['(1)', '(2)']);
    assert.deepEqual(roots[1].children[1].children.map(n => n.name), ['(i) Nested.', '(ii) Also nested.']);
    assert.deepEqual(roots[2].children.map(n => n.name), ['(1) Resume.', '(2) Second.']);
    assert.equal(roots[3].name, '(j). Final.');
});

test('italic numbers and Romans use levels five and six and return to ordinary siblings', async t => {
    const xml = filterFarXmlByKeepParts(`<ROOT><PART><EAR>Pt. 91</EAR><SECTION>
        <SECTNO>§ 91.107</SECTNO>
        <P>(h) Requirements:</P><P>(1) Labels:</P><P>(i) First:</P><P>(A) One:</P>
        <P>(<I>1</I>) First label:</P><P>(<I>i</I>) Text.</P><P>(<E T="03">ii</E>) More.</P>
        <P>(<E T="03">2</E>) Second label.</P><P>(B) Two.</P><P>(ii) Second.</P>
        <P>(iii) Third.</P><P>(iv) Fourth:</P><P>(A) Example:</P><P>(<I>1</I>) Detail.</P>
        <P>(v) Fifth.</P>
        <P>(2) Further labels.</P><P>(i) Other requirements.</P>
        </SECTION></PART></ROOT>`);
    assert.deepEqual(xpath.select('//P/@LEVEL', parseXml(xml)).map(node => Number(node.value)),
        [1, 2, 3, 4, 5, 6, 6, 5, 4, 3, 3, 3, 4, 5, 3, 2, 1]);
    const dom = await render(xml, t);
    const roots = JSON.parse(JSON.stringify(dom.window.__FAR_TREE_JSON[0].nodes));
    assert.deepEqual(roots.map(n => n.marker), ['(h)', '(i)']);
    const labels = roots[0].children[0].children[0].children[0].children;
    assert.deepEqual(labels.map(n => n.marker), ['(1)', '(2)']);
    assert.deepEqual(labels[0].children.map(n => n.marker), ['(i)', '(ii)']);
    assert.deepEqual([...dom.window.document.querySelectorAll('.reg-marker em')].map(node => node.textContent),
        ['1', 'i', 'ii', '2', '1']);
});

test('compound clauses keep inline markup and images in their original leaf', async t => {
    const xml = filterFarXmlByKeepParts('<ROOT><PART><EAR>Pt. 61</EAR><SECTION><SECTNO>§ 61.1</SECTNO>' +
        '<P>(a)(1) See <I>diagram</I> V<SUB>A</SUB>.<img src="/graphics/example.gif"/></P>' +
        '<P>(2) Next.</P></SECTION></PART></ROOT>');
    const { window } = await render(xml, t);
    const rows = window.document.querySelectorAll('.tree-leaf-text');
    assert.equal(rows[0].textContent, '(a)');
    assert.equal(rows[1].querySelector('em').textContent, 'diagram');
    assert.equal(rows[1].querySelector('sub').textContent, 'A');
    assert.ok(rows[1].querySelector('img[src$="example.gif"]'));
    assert.equal(rows[2].textContent, '(2) Next.');
});

test('non-markers stay prose and a cross-reference cannot hide a later inline clause', async t => {
    const xml = filterFarXmlByKeepParts(`<ROOT><PART><EAR>Pt. 61</EAR><SECTION>
        <SECTNO>§ 61.1</SECTNO><P>(a) See paragraph (b) of this section. (1) Subclause.</P>
        <P>U.S. contact information.</P><P>(202) 267-1000</P><P>(2026) Annual edition.</P>
        <P>(civil) Parenthetical text.</P><P>(b) See paragraphs (a)(1) through (a)(4) of this section.</P>
        </SECTION></PART></ROOT>`);
    assert.equal(filterFarXmlByKeepParts(xml), xml);
    const dom = await render(xml, t);
    const roots = JSON.parse(JSON.stringify(dom.window.__FAR_TREE_JSON[0].nodes));
    assert.deepEqual(roots.map(n => n.marker), ['(a)', '(b)']);
    assert.equal(roots[0].name, '(a) See paragraph (b) of this section.');
    assert.deepEqual(roots[0].children.map(n => n.name), ['(1) Subclause.']);
    assert.equal(dom.window.document.querySelectorAll('.tree-leaf').length, 3);
    assert.equal(dom.window.document.querySelectorAll('section.section p').length, 4);
});

test('numbered trees keep source order across tables and notes, with two reviewed baseline corrections', async t => {
    const source = await fs.readFile(new URL('../fixtures/far-numbered-regression.xml', import.meta.url), 'utf8');
    const expected = JSON.parse(await fs.readFile(new URL('../fixtures/far-numbered-regression.json', import.meta.url), 'utf8'));
    const sourceDoc = parseXml(source);
    const dom = await render(filterFarXmlByKeepParts(source), t);
    const trees = JSON.parse(JSON.stringify(dom.window.__FAR_TREE_JSON));
    const clean = node => ({ name: compact(node.name), marker: node.marker, children: node.children.map(clean) });
    for (const section of expected.sections) {
        const number = section.section.replace('seqnum', '');
        const nodes = trees.filter(tree => tree.section_no === `§ ${number}`).flatMap(tree => tree.nodes).map(clean);
        // Retain the historical fixture. In § 91.175 the table is (h)(2)
        // and the following (i) is a sibling of (h). In § 91.607 the prose
        // introducing the table does not introduce a new list of (b)–(d).
        if (number === '91.175') {
            const h = section.nodes.findIndex(node => node.marker === '(h)');
            const table = section.nodes[h].children[1];
            table.marker = '(2)';
            section.nodes.splice(h + 1, 0, ...table.children.splice(0));
        }
        if (number === '91.607') section.nodes.splice(1, 1, ...section.nodes[1].children);
        assert.deepEqual(nodes, section.nodes, `Baseline tree changed in § ${number}`);
        const rendered = dom.window.document.getElementById(section.section).cloneNode(true);
        rendered.querySelectorAll('.reg-tree-toolbar, .tree-expando').forEach(control => control.remove());
        const original = xpath.select1(`//SECTION[SECTNO="§ ${number}"]`, sourceDoc);
        assert.equal(compact(rendered.textContent), compact(original.textContent), `Text moved in § ${number}`);
    }
});

test('source definition variants retain every term and the enclosing numbered paragraph', async t => {
    const xml = filterFarXmlByKeepParts(await fs.readFile(new URL('../fixtures/far-definition-variants.xml', import.meta.url), 'utf8'));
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
