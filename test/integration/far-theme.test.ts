import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { element } from '../helpers/dom.ts';
import { JSDOM, ResourceLoader } from 'jsdom';
import sharp from 'sharp';
import { generateSplitPartSite } from '../../lib/readers/site-generator.ts';
import { buildSplitIndexHtml } from '../../lib/readers/site-shell.ts';

const site = 'https://example.test/far/';
const key = 'far-ui:appearance';

function checkTheme(doc: Document | null, theme: string) {
    assert.ok(doc?.defaultView);
    const view = doc.defaultView;
    const canvas = theme === 'light' ? '#f7faff' : '#16181b';
    assert.equal(doc.documentElement.dataset.theme, theme);
    assert.equal(doc.querySelectorAll('meta[name="theme-color"]').length, 1);
    assert.equal(element<HTMLMetaElement>(doc, 'meta[name="theme-color"]').content, canvas);
    assert.equal(element<HTMLInputElement>(doc, '.appearance input:checked').value, theme);
    const styles = view.getComputedStyle(doc.documentElement);
    assert.equal(styles.getPropertyValue('--surface-canvas'), canvas);
    assert.equal(styles.getPropertyValue('color-scheme'), theme);
    assert.equal(styles.getPropertyValue('--surface-selected'), theme === 'light' ? '#dbeae8' : '#383c41');
    assert.equal(styles.getPropertyValue('--text-action'), theme === 'light' ? '#074c44' : '#c3c8ce');
    // jsdom leaves custom properties in computed colors unresolved.
    function textColor(node: Element) {
        const resolve = (value: string) => value.replace(/var\((--[\w-]+)\)/g, (_, key) => styles.getPropertyValue(key));
        return resolve(resolve(view.getComputedStyle(node).color));
    }
    const paragraph = doc.querySelector('article .tree-leaf-text');
    if (paragraph) {
        assert.equal(textColor(paragraph), theme === 'light' ? '#1b242b' : '#c8ccd0');
        assert.equal(textColor(element(doc, 'article h2')), theme === 'light' ? '#074c44' : '#deddda');
    }
    if (theme === 'dark' && doc.querySelector('#toc a[aria-current]')) {
        assert.equal(textColor(element<HTMLAnchorElement>(doc, '#toc a[aria-current]')), '#deddda');
    }
}

test('FAR keeps the reader, open clauses and search in place when changing appearance', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'far-theme-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const htmlPath = path.join(root, 'index.html');
    await generateSplitPartSite({
        farXml: `<FAR><PART><EAR>Part 61</EAR><HD>Certification</HD>
            <CONTENTS><SUBPART><HD>Subpart A—General</HD>
            <SECTNO>§ 61.1</SECTNO><SUBJECT>Applicability</SUBJECT></SUBPART></CONTENTS>
            <SUBPART><HD>Subpart A—General</HD>
            <SECTION><SECTNO>§ 61.1</SECTNO><SUBJECT>Applicability</SUBJECT>
            <P LEVEL="1" MARKERS="(a)">(a) First.</P><P LEVEL="2" MARKERS="(1)">(1) Nested.</P>
            </SECTION></SUBPART></PART></FAR>`,
        htmlPath, xslPath: new URL('../../cfr-ecfr.xsl', import.meta.url).pathname,
        title: 14, chapter: 'I', sourceDescription: 'test', scopeDescription: 'test', partsDirArg: undefined
    });
    class LocalPages extends ResourceLoader {
        fetch(url: string) {
            assert.ok(url.startsWith(site));
            const controller = new AbortController();
            const file = path.join(root, new URL(url).pathname.slice('/far/'.length));
            return Object.assign(fs.readFile(file, { signal: controller.signal }), { abort: () => controller.abort() });
        }
    }
    const shell = await fs.readFile(htmlPath, 'utf8');
    const dom = new JSDOM(shell, {
        url: site + 'index.html', runScripts: 'dangerously', resources: new LocalPages()
    });
    const { window } = dom;
    t.after(() => window.close());
    await new Promise(resolve => window.addEventListener('load', resolve, { once: true }));
    const doc = window.document;
    const frame = element<HTMLIFrameElement>(doc, 'iframe');
    const reader = frame.contentDocument;
    assert.ok(reader && frame.contentWindow);
    checkTheme(doc, 'light');
    checkTheme(reader, 'light');
    assert.ok(reader.documentElement.hasAttribute('data-embedded'));
    assert.equal(frame.contentWindow.getComputedStyle(element(reader, '.appearance')).display, 'none');
    assert.equal(element<HTMLAnchorElement>(doc, '#toc a[aria-current]').href, frame.src);

    element(reader, '.reg-tree-btn').click();
    const branch = element(reader, '.tree-child-leaves');
    const input = element<HTMLInputElement>(doc, '#searchInput');
    input.value = '61.1';
    const hash = window.location.hash;
    for (const theme of ['dark', 'light', 'dark']) {
        element<HTMLInputElement>(doc, `.appearance input[value="${theme}"]`).click();
        checkTheme(doc, theme);
        checkTheme(reader, theme);
        assert.equal(window.localStorage.getItem(key), theme);
        assert.equal(window.location.hash, hash);
        assert.equal(input.value, '61.1');
        assert.equal(frame.contentDocument, reader);
        assert.ok(branch.isConnected && !branch.classList.contains('hidden'));
    }

    const loaded = new Promise(resolve => frame.addEventListener('load', resolve, { once: true }));
    element(doc, '#toc a[href*="#seqnum"]').click();
    await loaded;
    assert.equal(frame.contentWindow.location.hash, '#seqnum61.1');
    checkTheme(frame.contentDocument, 'dark');
    assert.equal(element<HTMLAnchorElement>(doc, '#toc a[aria-current]').href, frame.src);
    element<HTMLInputElement>(doc, '.appearance input[value="light"]').click();
    checkTheme(frame.contentDocument, 'light');
    assert.equal(frame.contentWindow.location.hash, '#seqnum61.1');

    const flatPage = await fs.readFile(path.join(root, 'index-parts/part-61.html'), 'utf8');
    const direct = new JSDOM(flatPage, {
        url: site + 'index-parts/part-61.html', runScripts: 'dangerously', resources: new LocalPages(),
        beforeParse(win) { win.localStorage.setItem(key, 'dark'); }
    });
    t.after(() => direct.window.close());
    await new Promise(resolve => direct.window.addEventListener('load', resolve, { once: true }));
    const part = direct.window.document;
    checkTheme(part, 'dark');
    assert.ok(!part.documentElement.hasAttribute('data-embedded'));
    assert.ok(part.querySelector('.tree-child-leaves'));
    element<HTMLInputElement>(part, '.appearance input[value="light"]').click();
    checkTheme(part, 'light');
    window.dispatchEvent(new window.StorageEvent('storage', { key, newValue: 'dark' }));
    checkTheme(doc, 'dark');
    checkTheme(frame.contentDocument, 'dark');
    window.dispatchEvent(new window.StorageEvent('storage', { key, newValue: null }));
    checkTheme(doc, 'light');
    checkTheme(frame.contentDocument, 'light');

    const worker = await fs.readFile(path.join(root, 'service-worker.js'), 'utf8');
    const manifest = JSON.parse(await fs.readFile(path.join(root, 'manifest.webmanifest'), 'utf8'));
    assert.equal(manifest.theme_color, '#f7faff');
    assert.equal(manifest.background_color, manifest.theme_color);
    assert.equal(element<HTMLLinkElement>(doc, 'link[rel="icon"]').href, site + 'icons/far-icon.svg');
    assert.equal(element<HTMLImageElement>(doc, '.brand img').src, site + 'icons/far-192.png');
    assert.equal(element<HTMLLinkElement>(doc, 'link[rel="apple-touch-icon"]').href, site + 'icons/apple-touch-icon.png');
    assert.ok(worker.includes('"./icons/far-icon.svg"'));
    for (const { src, sizes } of [...manifest.icons, { src: 'icons/apple-touch-icon.png', sizes: '180x180' }]) {
        const icon = await sharp(path.join(root, src)).metadata();
        assert.equal(icon.format, 'png');
        assert.equal(`${icon.width}x${icon.height}`, sizes);
        assert.ok(worker.includes(`"./${src}"`));
    }
    for (const page of [doc, frame.contentDocument, part]) {
        assert.ok(page);
        const urls = [...page.head.textContent.matchAll(/url\("([^"]+\.woff2)"\)/g)];
        assert.equal(urls.length, 4);
        for (const [, src] of urls) {
            const url = new URL(src, page.URL);
            assert.ok(url.href.startsWith(site + 'vendor/'));
            const file = url.href.slice(site.length);
            assert.ok(worker.includes('"./' + file + '"'));
            assert.ok((await fs.stat(path.join(root, file))).size > 0);
        }
    }
    assert.match(await fs.readFile(path.join(root, 'vendor/B612-LICENSE.txt'), 'utf8'), /SIL Open Font License/);
});

test('old FAR bookmarks resolve to listed sections on the primary site', () => {
    const part = 'far-parts/part-61.html';
    const html = buildSplitIndexHtml({
        title: '14', chapter: 'I', sourceDescription: 'test', scopeDescription: 'test',
        parts: [{ href: part, ear: 'Part 61', topSections: [{ sectno: '§ 61.57' }], subparts: [] }],
        defaultSrc: part
    });
    const generation = 'generation-3a798d7a-a6bd-4f56-9dce-fa0c76046996';
    for (const [old, expected] of [
        [`far-parts/${generation}/part-61.html?v=1797541555692#seqnum61.57`, part + '#seqnum61.57'],
        [part + '?v=123#seqnum61.57', part + '#seqnum61.57'],
        [`far-parts/${generation}/part-61.html?v=123#seqnum61.999`, part],
        ['https://example.com/part-61.html#seqnum61.57', part]
    ]) {
        const dom = new JSDOM(html, {
            url: 'https://far.zlayer.fly/#target=' + encodeURIComponent(old), runScripts: 'dangerously'
        });
        assert.equal(element<HTMLIFrameElement>(dom.window.document, 'iframe').getAttribute('src'), expected);
        assert.equal(dom.window.location.hash, '#target=' + encodeURIComponent(expected));
        dom.window.close();
    }
});

test('FAR keeps the current local file target with blocked storage and the narrow drawer', async t => {
    const href = 'index-parts/part-61.html';
    const dom = new JSDOM(buildSplitIndexHtml({
        title: '14', chapter: 'I', sourceDescription: 'test', scopeDescription: 'test',
        parts: [{ href, ear: 'Part 61', topSections: [], subparts: [] }], defaultSrc: href
    }), {
        url: 'file:///far/index.html', runScripts: 'dangerously',
        beforeParse(win) {
            Object.defineProperty(win, 'innerWidth', { value: 320 });
            Object.defineProperty(win, 'localStorage', { get() { throw new Error('blocked'); } });
        }
    });
    t.after(() => dom.window.close());
    const doc = dom.window.document;
    assert.equal(dom.window.location.hash, '#target=' + encodeURIComponent(href));
    checkTheme(doc, 'light');
    element<HTMLInputElement>(doc, '.appearance input[value="dark"]').click();
    const toggle = element(doc, '#mobileTocToggle');
    toggle.click();
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(doc.activeElement, element(doc, '#sidebarClose'));
    element(doc, '#sidebarClose').click();
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(element(doc, '#sidebar').getAttribute('aria-hidden'), 'true');
    checkTheme(doc, 'dark');
    assert.equal(dom.window.location.hash, '#target=' + encodeURIComponent(href));
});
