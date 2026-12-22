// Independent check for the default eCFR site. Read the retained source and
// the running page separately, without using far.xml or the marker parser.
import fs from 'node:fs/promises';
import path from 'node:path';
import { KEEP_PART_NUMBERS } from '../lib/readers/config.ts';
import { FAR_SUPPLEMENTS } from '../lib/readers/far-supplements.ts';
import { pageSnapshot, shellSnapshot } from '../lib/readers/far-regression.ts';
import { parseXml } from '../lib/readers/xml-transform.ts';
import { getElementChildren, normalizeWhitespace } from '../lib/readers/xml-utils.ts';

const directory = path.resolve(process.argv[2] || 'dist/far');
const sources = path.resolve(process.argv[3] || directory);
const readXml = async file => parseXml(await fs.readFile(path.join(sources, file), 'utf8'));
const compact = text => text.replace(/\s+/g, '');
const issues = [];
const review = [];
const counts = { parts: 0, sections: 0, paragraphs: 0, markers: 0, definitions: 0 };
const { pages } = await shellSnapshot(directory);
const chapter = await readXml('combined.xml');
const parts = Array.from(chapter.getElementsByTagName('DIV5'))
    .filter(part => part.getAttribute('TYPE') === 'PART' && KEEP_PART_NUMBERS.has(part.getAttribute('N')));
for (const source of FAR_SUPPLEMENTS) {
    const doc = await readXml(path.join('sources', source.filename));
    parts.push(...Array.from(doc.getElementsByTagName('DIV5')).filter(part => part.getAttribute('N') === source.part));
}

// Intentionally narrow to the conventions of the retained eCFR sources.
// Count leading compounds and clauses after punctuation, excluding references
// like "section 1.(a)", "paragraphs (1)-(3)" and parenthesized acronyms.
function sourceLabels(section) {
    const labels = [];
    const leads = new Set();
    for (const p of getElementChildren(section)) {
        if (!/^(?:P2?|FP(?:-1|-2|-DASH|1-2)?|PSPACE)$/.test(p.nodeName)) continue;
        counts.paragraphs++;
        const text = normalizeWhitespace(p.textContent);
        if (!labels.length || /\bare as follows[—:]$/i.test(text)) leads.add(compact(text));
        const term = getElementChildren(p)[0];
        if (term && ((term.nodeName === 'I' && text.startsWith(normalizeWhitespace(term.textContent)))
            || (term.nodeName === 'E' && ['52', '54'].includes(term.getAttribute('T')) && /^[A-Z]$/.test(p.firstChild.textContent.trim())))) {
            // A list introduction between terms, as in § 97.3, is not a term.
            if (!/\bare as follows[—:]$/i.test(text) || /\bmeans\b/i.test(text)) {
                labels.push({ definition: compact(text), start: compact(term.textContent).replace(/[,:.—-]$/, '') });
            }
        }
        const prefix = text.match(/^(?:\(\w+\)\s*)+/)?.[0] || '';
        labels.push(...(prefix.match(/\(\w+\)/g) || []));
        for (const match of text.matchAll(/(?:[:;—!?]|\.\s|(?<!\))-)(?:\s*(?:and|or))?\s*(\((?:[a-zA-Z]|[ivx]+|\d{1,2})\))(?=\s|$)/g)) {
            labels.push(match[1]);
        }
    }
    return { labels, leads };
}

const roman = ['', 'x', 'xx', 'xxx', 'xl', 'l', 'lx', 'lxx', 'lxxx', 'xc']
    .flatMap(tens => ['', 'i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix'].map(ones => tens + ones)).slice(1);
function* walk(nodes, parent, leads) {
    const first = nodes.find(node => node.marker.startsWith('('))?.marker;
    const sequence = first === '(a)' ? 'abcdefghijklmnopqrstuvwxyz' : first === '(A)' ? 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
        : /^\(\d+\)$/.test(first) ? null : roman;
    let index = 0;
    for (const node of nodes) {
        if (node.marker) yield node.marker;
        if (node.marker.startsWith('(')) {
            counts.markers++;
            const expected = '(' + (sequence ? sequence[index] : index + 1) + ')';
            if (node.marker !== expected) review.push(parent + ' expected ' + expected + ', found ' + node.marker);
            // A reserved range occupies several positions in the list.
            const range = node.name.match(/^\(\w+\)[–-]\((\w+)\)\[Reserved\]/i);
            const last = range?.[1] || node.marker.slice(1, -1);
            index = sequence ? sequence.indexOf(last) + 1 : Number(last);
        } else if (node.marker) counts.definitions++;
        else if (!leads.has(node.name)) issues.push(parent + ' unexpected unnumbered parent ' + node.name.slice(0, 45));
        yield* walk(node.children, parent + node.marker, leads);
    }
}

const expectedParts = new Set([...KEEP_PART_NUMBERS, ...FAR_SUPPLEMENTS.map(source => source.part)]);
for (const part of parts) {
    const number = part.getAttribute('N');
    const file = 'part-' + number + '.html';
    if (!expectedParts.delete(number) || !pages.has(file)) {
        issues.push('Duplicate or missing part ' + number);
        continue;
    }
    const page = await pageSnapshot(directory, pages.get(file));
    pages.delete(file);
    counts.parts++;
    const sections = Array.from(part.getElementsByTagName('DIV8')).filter(section => section.getAttribute('TYPE') === 'SECTION');
    if (sections.length !== page.sections.length) issues.push(file + ' section count differs');
    if (page.expectedRenderedText !== page.renderedText) issues.push(file + ' text changed during rendering');
    for (const [index, section] of sections.entries()) {
        const id = section.getAttribute('N');
        const actual = page.sections[index];
        counts.sections++;
        if (actual?.id !== 'seqnum' + id || page.renderedIds[index] !== actual.id) {
            issues.push(id + ' missing or out of order');
            continue;
        }
        if (compact(section.textContent) !== compact(actual.renderedText) || actual.text !== actual.renderedText) {
            issues.push(id + ' source text differs');
        }
        const { labels: expected, leads } = sourceLabels(section);
        const labels = [...walk(actual.nodes, id, leads)];
        const mismatch = expected.findIndex((label, i) => typeof label === 'string' ? label !== labels[i]
            : !labels[i] || !label.definition.startsWith(compact(labels[i])) || !compact(labels[i]).includes(label.start));
        if (mismatch >= 0 || labels.length !== expected.length) {
            issues.push(id + ' label mismatch at position ' + ((mismatch < 0 ? expected.length : mismatch) + 1)
                + ' (' + expected.length + ' expected, ' + labels.length + ' found)');
        }
    }
}
for (const number of expectedParts) issues.push('Missing source for part ' + number);
for (const file of pages.keys()) issues.push('Unexpected page ' + file);
console.log(JSON.stringify({ ...counts, issues, review }, null, 2));
if (issues.length) process.exitCode = 1;
