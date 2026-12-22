import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { buildReaderManifest } from '../../lib/readers/pwa.ts';
import { addAimPwaSupport, writeAimAsset } from '../../lib/readers/aim-mirror.ts';
import { addLocalSearchSupport } from '../../lib/readers/aim-search.ts';
import { AIM_THEME_CSS, applyAimTheme } from '../../lib/readers/aim-theme.ts';
import { AIM_TREE_JS } from '../../lib/readers/aim-tree.ts';
import { FAR_CANVAS } from '../../lib/readers/far-theme.ts';

const page = `<!doctype html><html><head><meta charset="UTF-8"><title>Navigation Aids</title>
  <link rel="preconnect" href="https://fonts.gstatic.com">
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Roboto">
  <link rel="stylesheet" href="./css/atc-main.css">
  <meta name="theme-color" content="#075b73">
  </head><body id="aim-body">
  <header class="header"><div class="navbar-brand">
    <form id="search_form" action="https://search.usa.gov/search"><input id="search-input" name="query"></form>
  </div><div class="navbar-end"><div class="navbar-dropdown"><a href="./chap_1.html">Chapter 1. Air Navigation</a></div>
    <a href="https://www.faa.gov/air_traffic/publications/">ATPUBS</a></div></header>
  <div class="main-wrapper"><div class="navigation-container"><div data-panel="menu">
    <nav class="nav-menu"><ul><li class="nav-item" data-depth="1"><button class="nav-toggle"></button>
      <a class="nav-link" href="./chap_1.html">Air Navigation</a>
      <ul><li class="nav-item" data-depth="2"><a class="nav-link" href="./chap1_section_1.html">Navigation Aids</a></li></ul>
    </li></ul></nav>
  </div></div>
  <div id="main"><div class="toolbar"><button class="navigation-toggle"></button></div>
  <main><h1 class="chapter-title">Chapter 1. Air Navigation</h1><h2 class="section-title">Section 1. Navigation Aids</h2>
    <h4 id="1-1-1" class="paragraph-title">1-1-1. General</h4>
    <ol class="ol level-one"><li><a href="#1-1-1">General</a>
      <ol class="ol level-two"><li id="first-child">Radio navigation</li></ol>
    </li></ol>
    <aside class="note-box"><p class="block-title">NOTE-</p></aside>
    <table><caption>Volumes</caption><tbody><tr><td>VOR</td></tr></tbody></table>
    <div class="table-scroll-box"><table><tbody><tr><td>NDB</td></tr></tbody></table></div>
    <img src="./images/diagram.png" alt="Diagram">
  </main></div></div></body></html>`;

test('AIM keeps the current paragraph and search text when changing appearance or closing the drawer', async t => {
    const html = applyAimTheme(page, 'chap1_section_1.html');
    const dom = new JSDOM(html, {
        url: 'https://example.test/aim/chap1_section_1.html#1-1-1', runScripts: 'dangerously',
        beforeParse(win) {
            Object.defineProperty(win, 'innerWidth', { value: 320 });
            win.localStorage.setItem('aim-ui:appearance', 'dark');
            win.localStorage.setItem('far-ui:appearance', 'dark');
        }
    });
    const { window } = dom;
    const doc = window.document;
    t.after(() => window.close());
    await new Promise(resolve => window.addEventListener('DOMContentLoaded', resolve, { once: true }));
    assert.equal(doc.querySelector('.appearance input:checked').value, 'dark');
    const heading = doc.getElementById('1-1-1');
    assert.equal(heading.textContent, '1-1-1. General');
    assert.equal(doc.querySelector('ol.level-one a').hash, '#1-1-1');
    assert.equal(doc.querySelectorAll('main .table-scroll-box').length, 2);
    assert.equal(doc.querySelector('main .table-scroll-box caption').textContent, 'Volumes');
    assert.equal(doc.querySelector('main img').getAttribute('src'), './images/diagram.png');
    assert.equal(doc.querySelector('#toc .heading-ref').textContent, 'Chapter 1');
    assert.equal(doc.querySelector('#toc .is-current-page a[aria-current]').textContent, 'Navigation Aids');
    assert.equal(doc.querySelector('.source-link').textContent, 'ATPUBS');
    assert.equal(doc.querySelectorAll('meta[name="theme-color"]').length, 1);
    assert.equal(doc.documentElement.dataset.theme, 'dark');
    assert.equal(doc.querySelector('meta[name="theme-color"]').content, FAR_CANVAS.dark);
    const input = doc.querySelector('#sidebar #search-input');
    const toggle = doc.getElementById('mobileTocToggle');
    toggle.click();
    assert.equal(doc.activeElement, doc.getElementById('sidebarClose'));
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    input.value = 'VOR';
    doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }));
    assert.equal(doc.getElementById('sidebar').getAttribute('aria-hidden'), 'true');
    doc.querySelector('.appearance input[value="light"]').click();
    assert.equal(window.localStorage.getItem('aim-ui:appearance'), 'light');
    assert.equal(window.localStorage.getItem('far-ui:appearance'), 'dark');
    assert.equal(doc.querySelector('meta[name="theme-color"]').content, FAR_CANVAS.light);
    assert.equal(window.location.hash, '#1-1-1');
    assert.equal(input.value, 'VOR');
    assert.equal(doc.getElementById('1-1-1'), heading);
});

test('AIM keeps parenthesized and bracketed counters together while list text wraps', t => {
    // jsdom cannot lay out ::before. Apply the marker rules to a stand-in span.
    const lists = ['three', 'four', 'five', 'six'].map(level =>
        `<ol class="ol level-${level}">${'<li><span class="counter"></span>Text</li>'.repeat(10)}</ol>`);
    const { window } = new JSDOM(`<style>
        main li { overflow-wrap: anywhere; }
        .usa-content ol.ol > li::before { position: absolute; left: -2em; width: 2em; }
        ${AIM_THEME_CSS}
    </style><div id="main" class="usa-content"><main>${lists.join('')}</main></div>`.replaceAll('::before', ' > .counter'));
    t.after(() => window.close());
    for (const item of window.document.querySelectorAll('li:last-child')) {
        const marker = window.getComputedStyle(item.querySelector('.counter'));
        assert.equal(marker.whiteSpace, 'nowrap');
        assert.equal(marker.width, 'max-content');
        assert.equal(marker.left, 'auto');
        assert.equal(marker.right, '100%');
        assert.equal(window.getComputedStyle(item).overflowWrap, 'anywhere');
        assert.notEqual(window.getComputedStyle(item).whiteSpace, 'nowrap');
        if (item.parentElement.matches('.level-four, .level-six')) {
            assert.equal(window.getComputedStyle(item.parentElement).paddingLeft, '2.75em');
        }
    }
});

test('AIM tree lines start at the parent row, span notes and stop at the last sibling', t => {
    const { window } = new JSDOM(`<style>${AIM_THEME_CSS}</style><main id="main">
        <ol class="ol level-one">
          <li>Parent text<aside class="note-box">Note</aside>
            <ol class="ol level-four">${'<li>Nested text</li>'.repeat(10)}</ol>
          </li>
          <li>Last item</li>
        </ol>
    </main>`, { runScripts: 'outside-only' });
    t.after(() => window.close());
    window.eval(AIM_TREE_JS);
    const doc = window.document;
    // jsdom has no layout engine. Check which line rules apply at each level.
    const rules = [...doc.styleSheets[0].cssRules].filter(rule => rule.selectorText);
    const hasLine = (node, pseudo, property) => rules.some(rule =>
        rule.selectorText.endsWith(pseudo) && rule.style.getPropertyValue(property) &&
        node.matches(rule.selectorText.replaceAll(pseudo, '')));
    const root = doc.querySelector('.aim-tree');
    const nested = root.querySelector('.aim-children');
    const parent = root.firstElementChild;
    assert.ok(hasLine(root, '::before', 'border-left'));
    assert.ok(!hasLine(nested, '::before', 'border-left'));
    parent.querySelector('.tree-expando').click();
    assert.ok(hasLine(nested, '::before', 'border-left'));
    assert.equal(window.getComputedStyle(parent).position, 'relative');
    assert.equal(window.getComputedStyle(nested).position, 'static');
    for (const list of [root, nested]) {
        assert.ok(hasLine(list.firstElementChild, '::after', 'border-top'));
        assert.ok(!hasLine(list.firstElementChild, '::after', 'border-left'));
        assert.ok(hasLine(list.lastElementChild, '::after', 'border-left'));
    }
    const markerSpace = list => parseFloat(window.getComputedStyle(list).getPropertyValue('--marker-space'));
    const wide = markerSpace(nested);
    assert.ok(wide >= 2.75, 'room for the complete (10) marker');
    nested.lastElementChild.remove();
    assert.ok(markerSpace(nested) < wide);
    assert.ok(markerSpace(root) < markerSpace(nested), 'short markers keep a compact gutter');
});

test('AIM trees keep FAA lists, notes, cross-references and markup in place across all six levels', t => {
    const levels = ['one', 'two', 'three', 'four', 'five', 'six'];
    const nested = levels.reduceRight((content, level) =>
        `<ol class="ol level-${level}"><li id="${level}"><strong>${level}</strong> text${content}</li>
        <li>Other item</li></ol>`, '<figure id="chart"><img alt="Profile" src="chart.png"></figure>');
    const { window } = new JSDOM(`<style>${AIM_THEME_CSS}</style><div id="main"><main>
        <h4 class="paragraph-title" id="1-1-1">General</h4>
        <p><a href="#chart">See chart</a></p>${nested}
        <h4 class="paragraph-title" id="1-1-2">Other</h4>
        <ol class="ol level-one"><li>Other branch <a href="#1-1-1">Reference</a><aside class="note-box"><div>
          <ol class="ol level-two"><li>Note detail</li></ol></div></aside>
          <ol class="ol level-two" id="existing"><li>Other detail</li></ol>
        </li></ol>
        <ol class="ol level-one"><li>Flat list</li></ol>
    </main></div>`, { runScripts: 'outside-only', url: 'https://example.test/aim/chapter.html#four' });
    t.after(() => window.close());
    const doc = window.document;
    const main = doc.querySelector('main');
    const source = main.textContent;
    const items = [...main.querySelectorAll('ol, li, strong, a, figure, img, aside')];
    const parents = items.map(node => node.parentNode);
    const byId = id => doc.getElementById(id);
    const link = main.querySelector('a');
    // The original FAA handler measures the target before pushState, without a hashchange.
    let visibleOnClick = false;
    link.addEventListener('click', event => {
        event.preventDefault();
        visibleOnClick = !byId('chart').closest('[hidden]');
    });
    window.eval(AIM_TREE_JS);
    assert.equal(main.querySelectorAll('.reg-tree-toolbar').length, 2);
    assert.equal(main.querySelectorAll('.tree-expando').length, 6);
    assert.equal(main.querySelector('aside .tree-expando, aside [hidden]'), null);
    const tree = main.querySelector('.aim-tree');
    const [expand, collapse] = main.querySelectorAll('.reg-tree-btn');
    const toggle = tree.querySelector('.tree-expando');
    assert.equal(window.getComputedStyle(toggle).position, 'absolute');
    assert.equal(byId('four').closest('[hidden]'), null);
    assert.ok(byId('five').closest('[hidden]'));
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    toggle.click();
    assert.equal(toggle.value, '+');
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.ok(byId(toggle.getAttribute('aria-controls')).hidden);
    toggle.click();
    assert.equal(byId('four').closest('[hidden]'), null);
    assert.ok(byId('five').closest('[hidden]'), 'the nested state survives a parent toggle');
    byId('one').querySelector('strong').click();
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    expand.click();
    assert.equal(tree.querySelector('[hidden]'), null);
    assert.ok(byId('existing').hidden, 'the other paragraph is independent');
    const reference = main.querySelector('li a');
    reference.addEventListener('click', event => event.preventDefault());
    reference.click();
    assert.ok(byId('existing').hidden, 'following a cross-reference must not toggle its parent');
    collapse.click();
    assert.equal(tree.querySelectorAll('[hidden]').length, 5);
    link.click();
    assert.ok(visibleOnClick);
    collapse.click();
    byId('six').parentElement.dispatchEvent(new window.Event('beforematch', { bubbles: true }));
    assert.equal(byId('six').closest('[hidden]'), null);
    assert.equal(main.textContent, source);
    const enhanced = [...main.querySelectorAll('ol, li, strong, a, figure, img, aside')];
    assert.equal(enhanced.length, items.length);
    items.forEach((node, i) => {
        assert.equal(enhanced[i], node);
        assert.equal(node.parentNode, parents[i]);
    });
});

async function buildAimFixture(t: TestContext) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'aim-theme-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const files = ['index.html', 'sections/chap1_section_1.html'];
    await fs.mkdir(path.join(root, 'sections'));
    await fs.writeFile(path.join(root, files[0]), page.replace(/<main>[\s\S]*?<\/main>/,
        `<main><h1>AIM</h1><div class="publication-summary"><div class="publication-info-left">
            <p><strong>Effective:</strong> 7/9/2026</p><p><strong>Change:</strong> Change 3</p>
        </div></div></main>`));
    await fs.writeFile(path.join(root, files[1]), page);
    const { searchFiles, entryCount } = await addLocalSearchSupport(root, files);
    assert.equal(entryCount, 1);
    await addAimPwaSupport(root, [...files, ...searchFiles], new Date().toISOString());
    return { root, files };
}

test('AIM sidebar searches on demand from a nested local page and restores the same topic tree', async t => {
    const { root, files } = await buildAimFixture(t);
    await fs.mkdir(path.join(root, 'sections/css'));
    await fs.writeFile(path.join(root, 'sections/css/atc-main.css'), '#search-input { width: 200px; }');
    const { window } = await JSDOM.fromFile(path.join(root, files[1]), {
        runScripts: 'dangerously', resources: 'usable',
        beforeParse(win) { Object.defineProperty(win, 'innerWidth', { value: 375 }); }
    });
    t.after(() => window.close());
    const doc = window.document;
    await new Promise(resolve => window.addEventListener('load', resolve, { once: true }));
    const input = doc.getElementById('search-input');
    const clear = doc.getElementById('searchClear');
    const toc = doc.getElementById('toc');
    const results = doc.getElementById('searchResults');
    const type = value => {
        input.value = value;
        input.dispatchEvent(new window.Event('input'));
    };
    doc.getElementById('mobileTocToggle').click();
    assert.equal(input.previousElementSibling.type, 'submit');
    assert.equal(input.nextElementSibling, clear);
    assert.equal(input.placeholder, 'Section, topic, or phrase…');
    assert.equal(clear.hidden, true);
    assert.equal(window.AIM_SEARCH_DOCUMENTS, undefined);
    assert.ok(doc.getElementById('first-child').closest('[hidden]'));
    type('NDB');
    await t.waitFor(() => assert.ok(results.querySelector('.search-result-title')));
    const link = results.querySelector('a');
    assert.equal(link.href, doc.URL + '#1-1-1');
    assert.equal(link.querySelector('.search-result-title').textContent, '1-1-1. General');
    assert.match(link.querySelector('.search-result-context').textContent, /Air Navigation/);
    assert.match(link.querySelector('.search-result-snippet').textContent, /NDB/);
    assert.equal(doc.getElementById('searchStatus').textContent, '1 result');
    assert.equal(window.getComputedStyle(toc).display, 'none');
    assert.equal(clear.hidden, false);
    clear.click();
    assert.equal(input.value, '');
    assert.equal(doc.activeElement, input);
    assert.equal(results.childElementCount, 0);
    assert.equal(doc.getElementById('toc'), toc);
    assert.notEqual(window.getComputedStyle(toc).display, 'none');

    type('absentzzzz');
    await t.waitFor(() => assert.equal(doc.getElementById('searchStatus').textContent, '0 results'));
    type('1-1-1');
    input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
    await t.waitFor(() => assert.equal(window.location.hash, '#1-1-1'));
    await t.waitFor(() => assert.equal(doc.getElementById('first-child').closest('[hidden]'), null));
    assert.equal(doc.getElementById('mobileTocToggle').getAttribute('aria-expanded'), 'false');
    assert.equal(doc.querySelectorAll('script[src$="aim-search-index.js"]').length, 1);
});

test('AIM bundles the same fonts and appearance on the cover, direct links and local search, including offline queries', async t => {
    const { root, files } = await buildAimFixture(t);
    const read = (file: string) => fs.readFile(path.join(root, file), 'utf8');
    const worker = await read('service-worker.js');
    assert.equal(buildReaderManifest('aim').background_color, FAR_CANVAS.light);
    assert.equal(buildReaderManifest('aim').theme_color, FAR_CANVAS.light);
    assert.match(await read('vendor/B612-LICENSE.txt'), /SIL Open Font License/);
    assert.match(await read('aim-theme.css'), /var\(--text-prose\)/);
    for (const file of [...files, 'search.html']) {
        const html = await read(file);
        const dom = new JSDOM(html, { url: 'file:///aim/' + file, runScripts: 'dangerously' });
        t.after(() => dom.window.close());
        const doc = dom.window.document;
        assert.doesNotMatch(html, /fonts\.(?:googleapis|gstatic)\.com/);
        assert.equal(doc.querySelector('link[href$="aim-theme.css"]').href, 'file:///aim/aim-theme.css');
        assert.equal(doc.querySelector('.brand img').src, 'file:///aim/icons/aim-192.png');
        assert.equal(doc.querySelector('.edition').textContent, 'Effective: 7/9/2026 · Change 3');
        assert.equal(doc.querySelector('#search_form').action, 'file:///aim/search.html');
        if (file === 'index.html') assert.equal(doc.querySelector('.chapter-directory a').textContent, 'Chapter 1. Air Navigation');
        assert.equal(doc.documentElement.dataset.theme, 'light');
        doc.querySelector('.appearance input[value="dark"]').click();
        assert.equal(doc.documentElement.dataset.theme, 'dark');
        const fonts = [...html.matchAll(/url\("([^"]+\.woff2)"\)/g)];
        assert.equal(fonts.length, 4);
        for (const [, href] of fonts) {
            const font = new URL(href, doc.URL).pathname.slice('/aim/'.length);
            assert.ok(worker.includes(`"./${font}"`));
            assert.ok((await fs.stat(path.join(root, font))).size > 0);
        }
    }
    assert.ok(worker.includes('"./aim-theme.css"'));
    assert.ok(worker.includes('"./aim-tree.js"'));
    assert.equal(await read('aim-tree.js'), AIM_TREE_JS);
    const listeners = new Map<string, (event: object) => void>();
    const origin = 'https://example.test';
    const keys = new Set(['aim-shell-old', 'far-shell-active']);
    const cached = new Set<string>();
    vm.runInNewContext(worker, {
        self: {
            location: { origin }, skipWaiting() {}, clients: { claim() {} },
            addEventListener: (event: string, handler: (event: object) => void) => listeners.set(event, handler)
        },
        URL, fetch: async () => { throw new Error('offline'); },
        caches: {
            async open(key: string) {
                keys.add(key);
                return { addAll: (refs: string[]) => refs.forEach(ref => cached.add(new URL(ref, origin).href)) };
            },
            keys: async () => [...keys],
            delete: async (key: string) => keys.delete(key),
            async match(request: Request, options?: CacheQueryOptions) {
                const url = new URL(request.url);
                if (options?.ignoreSearch) url.search = '';
                if (cached.has(url.href)) return url.pathname;
            }
        }
    });
    for (const event of ['install', 'activate']) {
        await new Promise(resolve => listeners.get(event)({ waitUntil: resolve }));
    }
    assert.equal(keys.size, 2);
    assert.ok(keys.has('far-shell-active'));
    assert.ok(!keys.has('aim-shell-old'));
    const response = await new Promise(resolve => listeners.get('fetch')({
        request: { url: origin + '/search.html?query=VOR', method: 'GET', mode: 'navigate' },
        respondWith: resolve
    }));
    assert.equal(response, '/search.html');
});

test('AIM figures can reuse storage while backups and equal-length revisions stay independent', async t => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aim-asset-'));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    const original = path.join(dir, 'previous'), copy = path.join(dir, 'copy'), revised = path.join(dir, 'revised');
    const bytes = Buffer.alloc(8192, 1), update = Buffer.alloc(8192, 2);
    await fs.writeFile(original, bytes);
    await writeAimAsset(copy, bytes, original);
    await writeAimAsset(revised, update, original);
    assert.deepEqual(await fs.readFile(copy), bytes);
    assert.deepEqual(await fs.readFile(revised), update);
    assert.notEqual((await fs.stat(original)).ino, (await fs.stat(copy)).ino);
    await fs.writeFile(copy, update);
    assert.deepEqual(await fs.readFile(original), bytes);
});
