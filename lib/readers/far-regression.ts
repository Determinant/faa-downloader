import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { errorMessage } from '../shared/errors.ts';

type DifferenceKind = 'tree' | 'rendered-section' | 'rendered-part';
type Difference = { kind: DifferenceKind; file: string; section: string; before: unknown; after: unknown };
type Expectation = { kind?: DifferenceKind; file: string; section: string; before: string; after: string; reason: string };

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const normalize = (text: string) => text.replace(/\s+/g, ' ').trim();
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const blockTags = new Set(['ARTICLE', 'SECTION', 'DIV', 'P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
    'UL', 'OL', 'LI', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TD', 'TH', 'BLOCKQUOTE', 'PRE', 'BR', 'HR']);

// Preserve word boundaries and inline adjacency (including subscripts), while
// treating paragraph and tree-label boundaries alike. Controls are not prose.
function contentText(root: Element, outsideSections = false, expandMarkers = false): string {
    function visit(node: Node): string {
        if (node.nodeType === 3) return node.textContent || '';
        if (node.nodeType !== 1) return '';
        const element = node as Element;
        if (element.matches('script,style,.reg-tree-toolbar,.tree-expando')) return '';
        if (outsideSections && element.matches('section.section')) return ` [section:${element.id}] `;
        let text = Array.from(element.childNodes, visit).join('');
        // Rendering a compound paragraph creates one label per marker. Only
        // account for that block boundary at the start of the source paragraph.
        // Keep the actual source comparison and prose (including cites) exact.
        if (expandMarkers && element.tagName === 'P') {
            const markers = element.getAttribute('data-markers');
            if (markers?.includes(' ')) {
                text = text.replace(/^\s*(?:\([A-Za-z0-9]+\)){2,}/, prefix =>
                    prefix.trim().replaceAll(')(', ') (') === markers ? markers : prefix);
            }
        }
        return blockTags.has(element.tagName) || element.matches('.tree-leaf-text') ? ` ${text} ` : text;
    }
    return normalize(visit(root));
}

export type TreeNode = { name: string; marker: string; children: TreeNode[] };
type RenderedNode = Omit<TreeNode, 'children'> & { level: number; children: RenderedNode[] };
type RenderedTree = { id: string; section_no: string; nodes: RenderedNode[] };

export function renderedTrees(dom: JSDOM): RenderedTree[] {
    return dom.window.__FAR_TREE_JSON || [];
}

// Reviewed snapshots store text without whitespace. contentText checks word boundaries separately.
export function cleanTree(node: TreeNode): TreeNode {
    return { name: node.name.replace(/\s+/g, ''), marker: node.marker, children: node.children.map(cleanTree) };
}

function localTarget(directory: string, page: string, target: string): string {
    const url = new URL(target, pathToFileURL(page));
    if (url.protocol !== 'file:') throw new Error(`Nonlocal asset: ${target}`);
    const filename = fileURLToPath(url);
    const relative = path.relative(directory, filename);
    if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
        throw new Error(`Asset outside build directory: ${target}`);
    }
    return filename;
}

function stableTarget(value: string): string {
    return value.replace(/generation-[^/]+\//g, '').replace(/\?v=\d+/g, '');
}

export async function shellSnapshot(directory: string) {
    const index = path.join(directory, 'index.html');
    const dom = new JSDOM(await fs.readFile(index, 'utf8'));
    try {
        const document = dom.window.document as Document;
        const pages = new Map<string, string>();
        for (const link of document.querySelectorAll('#sidebar .toc-part-title a[href]')) {
            const filename = localTarget(directory, index, link.getAttribute('href')!);
            const name = path.basename(filename);
            if (!/^part-.*\.html$/.test(name) || pages.has(name)) throw new Error(`Invalid or duplicate part link: ${name}`);
            pages.set(name, filename);
        }
        if (!pages.size) throw new Error(`No part links in ${index}`);
        const payload = JSON.parse(document.getElementById('partPayload')?.textContent || '{}');
        if (!Array.isArray(payload.search)) throw new Error(`Missing search payload in ${index}`);
        const search = payload.search.map((item: { target: string }) => ({ ...item, target: stableTarget(item.target) }));
        const nav = Array.from(document.querySelectorAll('#sidebar a[href]'), link => ({
            text: normalize(link.textContent), href: stableTarget(link.getAttribute('href')!)
        }));
        return { pages, search, nav };
    } finally {
        dom.window.close();
    }
}

export async function pageSnapshot(directory: string, filename: string) {
    const dom = new JSDOM(await fs.readFile(filename, 'utf8'), { runScripts: 'outside-only' });
    try {
        await new Promise(resolve => dom.window.addEventListener('load', resolve, { once: true }));
        const document = dom.window.document as Document;
        let article = document.querySelector('article');
        if (!article) throw new Error(`Missing regulation article in ${filename}`);
        const sourceText = contentText(article);
        const expectedRenderedText = article.querySelector('[data-markers*=" "]')
            ? contentText(article, false, true) : sourceText;
        const sections = Array.from(article.querySelectorAll('section.section'), element => ({
            id: element.id, text: contentText(element, false, true),
            terms: Array.from(element.querySelectorAll('[data-definition-term]'), term => term.getAttribute('data-definition-term'))
        }));
        const ids = sections.map(section => section.id);
        if (ids.some(id => !id) || new Set(ids).size !== ids.length) throw new Error(`Missing or duplicate section IDs in ${filename}`);
        // Execute the local classic scripts referenced by this page, in order.
        // Never substitute the other build's vendor implementation.
        for (const script of document.querySelectorAll('script')) {
            const type = script.getAttribute('type');
            if (type && !['text/javascript', 'application/javascript'].includes(type)) {
                if (type === 'module') throw new Error(`Module scripts are unsupported: ${filename}`);
                continue;
            }
            const src = script.getAttribute('src');
            const code = src ? await fs.readFile(localTarget(directory, filename, src), 'utf8') : script.textContent;
            dom.window.eval(code);
        }
        article = document.querySelector('article');
        if (!article) throw new Error(`Renderer removed the regulation article: ${filename}`);
        const trees = new Map(renderedTrees(dom).map(tree => [tree.id, tree.nodes.map(cleanTree)]));
        return {
            sourceText, expectedRenderedText, renderedText: contentText(article), outsideText: contentText(article, true),
            renderedIds: Array.from(article.querySelectorAll('section.section'), section => section.id),
            sections: sections.map(section => {
                const element = document.getElementById(section.id);
                return { ...section, renderedText: element ? contentText(element) : '',
                    nodes: element ? Array.from(element.querySelectorAll('.reg-tree-wrap')).flatMap(tree =>
                        trees.get(tree.getAttribute('data-reg-tree-id') || '') || []) : [] };
            })
        };
    } finally {
        dom.window.close();
    }
}

function differenceKey(entry: Pick<Expectation, 'kind' | 'file' | 'section' | 'before' | 'after'>): string {
    return JSON.stringify([entry.kind || 'tree', entry.file, entry.section, entry.before, entry.after]);
}

export async function compareFarBuilds(baseline: string, candidate: string, expected: Expectation[] = []) {
    baseline = path.resolve(baseline);
    candidate = path.resolve(candidate);
    const changes: Difference[] = [];
    const report = {
        pages: 0, addedPages: 0, sections: 0, unchangedTrees: 0, changedTrees: 0,
        missing: [] as { file: string; detail: string }[],
        sourceChanges: [] as { file: string }[],
        definitionTextErrors: [] as { file: string; section: string }[],
        searchEqual: false, navigationEqual: false, errors: [] as string[], changes,
        differences: [] as Omit<Expectation, 'reason'>[],
        unexpectedDifferences: [] as Omit<Expectation, 'reason'>[], staleExpectations: [] as Expectation[], passed: false
    };
    try {
        const beforeShell = await shellSnapshot(baseline);
        const afterShell = await shellSnapshot(candidate);
        const additions = new Set([...afterShell.pages.keys()].filter(file => !beforeShell.pages.has(file)));
        const allowedAdditions = new Set(['part-830.html', 'part-1552.html']);
        for (const file of additions) {
            if (!allowedAdditions.has(file)) report.missing.push({ file, detail: 'Unexpected additional part' });
        }
        const existing = (item: { target: string } | { href: string }) =>
            !additions.has(path.basename(('target' in item ? item.target : item.href).split('#')[0].split('?')[0]));
        report.searchEqual = equal(beforeShell.search, afterShell.search.filter(existing));
        report.navigationEqual = equal(beforeShell.nav, afterShell.nav.filter(existing));

        for (const file of new Set([...beforeShell.pages.keys(), ...afterShell.pages.keys()])) {
            const afterPath = afterShell.pages.get(file);
            if (!afterPath) {
                report.missing.push({ file, detail: 'Missing part' });
                continue;
            }
            const after = await pageSnapshot(candidate, afterPath);
            for (const section of after.sections) {
                if (section.terms.length && section.text !== section.renderedText) {
                    report.definitionTextErrors.push({ file, section: section.id });
                }
            }
            const beforePath = beforeShell.pages.get(file);
            if (!beforePath) {
                report.addedPages++;
                if (after.expectedRenderedText !== after.renderedText) report.errors.push(`Added part changes text during rendering: ${file}`);
                continue;
            }
            const before = await pageSnapshot(baseline, beforePath);
            report.pages++;
            if (before.sourceText !== after.sourceText) report.sourceChanges.push({ file });
            if (!equal(before.sections.map(section => section.id), after.sections.map(section => section.id))
                || !equal(before.renderedIds, after.renderedIds)) {
                report.missing.push({ file, detail: 'Section IDs or order changed' });
            }
            if (before.outsideText !== after.outsideText) changes.push({ kind: 'rendered-part', file, section: '', before: before.outsideText, after: after.outsideText });
            const afterSections = new Map(after.sections.map(section => [section.id, section]));
            for (const a of before.sections) {
                const b = afterSections.get(a.id);
                if (!b) continue;
                report.sections++;
                if (a.renderedText !== b.renderedText) changes.push({ kind: 'rendered-section', file, section: a.id, before: a.renderedText, after: b.renderedText });
                if (!equal(a.nodes, b.nodes)) {
                    report.changedTrees++;
                    changes.push({ kind: 'tree', file, section: a.id, before: a.nodes, after: b.nodes });
                } else report.unchangedTrees++;
            }
        }
        report.differences = changes.map(item => ({ ...item, before: hash(item.before), after: hash(item.after) }));
        const expectedKeys = new Set<string>();
        for (const entry of expected) {
            if (!entry.reason?.trim() || !['tree', 'rendered-section', 'rendered-part'].includes(entry.kind || 'tree')
                || !/^[a-f0-9]{64}$/.test(entry.before) || !/^[a-f0-9]{64}$/.test(entry.after)) {
                throw new Error('Each expectation needs a supported kind, exact hashes, and a review reason');
            }
            const key = differenceKey(entry);
            if (expectedKeys.has(key)) throw new Error(`Duplicate expectation: ${entry.file} ${entry.section}`);
            expectedKeys.add(key);
        }
        const actualKeys = new Set(report.differences.map(differenceKey));
        report.unexpectedDifferences = report.differences.filter(item => !expectedKeys.has(differenceKey(item)));
        report.staleExpectations = expected.filter(item => !actualKeys.has(differenceKey(item)));
    } catch (error) {
        report.errors.push(errorMessage(error));
    }
    report.passed = !report.errors.length && !report.missing.length && !report.sourceChanges.length
        && !report.definitionTextErrors.length && report.searchEqual && report.navigationEqual
        && !report.unexpectedDifferences.length && !report.staleExpectations.length;
    return report;
}
