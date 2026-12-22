import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { JSDOM, ResourceLoader } from 'jsdom';
import sharp from 'sharp';
import { generateSplitPartSite } from '../../lib/readers/site-generator.ts';
import { buildSplitIndexHtml } from '../../lib/readers/site-shell.ts';

const site = 'https://example.test/far/';
const key = 'far-ui:appearance';

function checkTheme(doc, theme) {
    const canvas = theme === 'light' ? '#f7faff' : '#16181b';
    assert.equal(doc.documentElement.dataset.theme, theme);
    assert.equal(doc.querySelectorAll('meta[name="theme-color"]').length, 1);
    assert.equal(doc.querySelector('meta[name="theme-color"]').content, canvas);
    assert.equal(doc.querySelector('.appearance input:checked').value, theme);
    const styles = doc.defaultView.getComputedStyle(doc.documentElement);
    assert.equal(styles.getPropertyValue('--surface-canvas'), canvas);
    assert.equal(styles.getPropertyValue('color-scheme'), theme);
    assert.equal(styles.getPropertyValue('--surface-selected'), theme === 'light' ? '#dbeae8' : '#383c41');
    assert.equal(styles.getPropertyValue('--text-action'), theme === 'light' ? '#074c44' : '#c3c8ce');
    // jsdom leaves custom properties in computed colors unresolved.
    function textColor(node) {
        const resolve = value => value.replace(/var\((--[\w-]+)\)/g, (_, key) => styles.getPropertyValue(key));
        return resolve(resolve(doc.defaultView.getComputedStyle(node).color));
    }
    const paragraph = doc.querySelector('article .tree-leaf-text');
    if (paragraph) {
        assert.equal(textColor(paragraph), theme === 'light' ? '#1b242b' : '#c8ccd0');
        assert.equal(textColor(doc.querySelector('article h2')), theme === 'light' ? '#074c44' : '#deddda');
    }
    if (theme === 'dark' && doc.querySelector('#toc a[aria-current]')) {
        assert.equal(textColor(doc.querySelector('#toc a[aria-current]')), '#deddda');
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
        fetch(url) {
            assert.ok(url.startsWith(site));
            return fs.readFile(path.join(root, new URL(url).pathname.slice('/far/'.length)));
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
    const frame = doc.querySelector('iframe');
    const reader = frame.contentDocument;
    checkTheme(doc, 'light');
    checkTheme(reader, 'light');
    assert.ok(reader.documentElement.hasAttribute('data-embedded'));
    assert.equal(frame.contentWindow.getComputedStyle(reader.querySelector('.appearance')).display, 'none');
    assert.equal(doc.querySelector('#toc a[aria-current]').href, frame.src);

    reader.querySelector('.reg-tree-btn').click();
    const branch = reader.querySelector('.tree-child-leaves');
    const input = doc.querySelector('#searchInput');
    input.value = '61.1';
    const hash = window.location.hash;
    for (const theme of ['dark', 'light', 'dark']) {
        doc.querySelector(`.appearance input[value="${theme}"]`).click();
        checkTheme(doc, theme);
        checkTheme(reader, theme);
        assert.equal(window.localStorage.getItem(key), theme);
        assert.equal(window.location.hash, hash);
        assert.equal(input.value, '61.1');
        assert.equal(frame.contentDocument, reader);
        assert.ok(branch.isConnected && !branch.classList.contains('hidden'));
    }

    const loaded = new Promise(resolve => frame.addEventListener('load', resolve, { once: true }));
    doc.querySelector('#toc a[href*="#seqnum"]').click();
    await loaded;
    assert.equal(frame.contentWindow.location.hash, '#seqnum61.1');
    checkTheme(frame.contentDocument, 'dark');
    assert.equal(doc.querySelector('#toc a[aria-current]').href, frame.src);
    doc.querySelector('.appearance input[value="light"]').click();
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
    part.querySelector('.appearance input[value="light"]').click();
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
    assert.equal(doc.querySelector('link[rel="icon"]').href, site + 'icons/far-icon.svg');
    assert.equal(doc.querySelector('.brand img').src, site + 'icons/far-192.png');
    assert.equal(doc.querySelector('link[rel="apple-touch-icon"]').href, site + 'icons/apple-touch-icon.png');
    assert.ok(worker.includes('"./icons/far-icon.svg"'));
    for (const { src, sizes } of [...manifest.icons, { src: 'icons/apple-touch-icon.png', sizes: '180x180' }]) {
        const icon = await sharp(path.join(root, src)).metadata();
        assert.equal(icon.format, 'png');
        assert.equal(`${icon.width}x${icon.height}`, sizes);
        assert.ok(worker.includes(`"./${src}"`));
    }
    for (const page of [doc, frame.contentDocument, part]) {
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
        assert.equal(dom.window.document.querySelector('iframe').getAttribute('src'), expected);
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
    doc.querySelector('.appearance input[value="dark"]').click();
    const toggle = doc.querySelector('#mobileTocToggle');
    toggle.click();
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(doc.activeElement, doc.querySelector('#sidebarClose'));
    doc.querySelector('#sidebarClose').click();
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(doc.querySelector('#sidebar').getAttribute('aria-hidden'), 'true');
    checkTheme(doc, 'dark');
    assert.equal(dom.window.location.hash, '#target=' + encodeURIComponent(href));
});
