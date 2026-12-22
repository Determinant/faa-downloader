import { JSDOM } from 'jsdom';
import { AIM_TREE_CSS } from './aim-tree.ts';
import { FAR_NARROW_BREAKPOINT } from './config.ts';
import { FAR_APPEARANCE, farThemeHead } from './far-theme.ts';
import { relativeOutputReference } from '../shared/fs-utils.ts';
import {
    READER_BACKDROP, READER_DRAWER_JS, READER_MENU_BUTTON, READER_MENU_CLOSE, READER_SHELL_CSS,
    READER_TREE_CONTROLS_CSS, readerSearchControls
} from './reader-shell.ts';

export function aimEdition(cover: string): string {
    const info = JSDOM.fragment(cover).querySelector('.publication-info-left');
    if (!info) return '';
    const lines = [...info.querySelectorAll('p')].map(p => p.textContent.trim());
    return lines.filter(line => /^(Effective|Change):/i.test(line))
        .map(line => line.replace(/^Change:\s*/i, '')).join(' · ');
}

function prepareSidebar(doc: Document, file: string) {
    const sidebar = doc.querySelector('.navigation-container');
    const panel = sidebar?.querySelector('[data-panel="menu"]');
    const form = doc.querySelector('#search_form');
    if (!sidebar || !panel || !form) return false;

    // Keep the FAA topic tree, its expansion/scroll state and the original links.
    // atc-nav.js initializes that tree only when the original toolbar toggle exists.
    doc.querySelector('.toolbar')?.setAttribute('hidden', '');
    sidebar.id = 'sidebar';
    sidebar.setAttribute('role', 'complementary');
    sidebar.setAttribute('aria-label', 'Table of contents and search');
    panel.id = 'toc';
    form.classList.add('search-field');
    form.setAttribute('role', 'search');
    form.innerHTML = readerSearchControls('AIM');
    sidebar.replaceChildren(panel);
    sidebar.insertAdjacentHTML('afterbegin', `<div class="sidebar-head">
        <div id="searchPanel"><div id="searchStatus" aria-live="polite"></div></div>
        ${READER_MENU_CLOSE}
    </div><ol id="searchResults"></ol>`);
    sidebar.querySelector('#searchPanel')!.prepend(form);

    const current = relativeOutputReference(file, file);
    for (const link of panel.querySelectorAll('a.nav-link[href]')) {
        const href = link.getAttribute('href') || '';
        if (href === current) {
            link.setAttribute('aria-current', 'page');
            link.closest('.nav-item')?.classList.add('is-current-page');
        }
        const chapter = /(?:^|\/)chap_(\d+)\.html$/.exec(href);
        if (chapter) {
            link.parentElement?.querySelector('.nav-toggle')?.setAttribute('aria-label', `Toggle Chapter ${chapter[1]} sections`);
            link.insertAdjacentHTML('afterbegin', `<span class="heading-ref">Chapter ${chapter[1]}</span> `);
        }
    }

    // Keep the numbered directory directly accessible on the cover, even without JS.
    const directory = doc.querySelector('.navbar-dropdown');
    const cover = doc.querySelector('.publication-summary')?.closest('main');
    if (directory && cover) {
        directory.className = 'chapter-directory';
        directory.setAttribute('role', 'navigation');
        directory.setAttribute('aria-label', 'AIM by Chapter Number');
        for (const link of directory.querySelectorAll('a')) link.removeAttribute('class');
        cover.after(directory);
    }
    for (const link of doc.querySelectorAll('.navbar-end > a[href]')) {
        link.className = 'source-link';
        sidebar.append(link);
    }
    doc.body.insertAdjacentHTML('beforeend', `<script>(function () {${READER_DRAWER_JS}}());</script>
        <script src="${relativeOutputReference(file, 'aim-search.js')}"></script>`);
    return true;
}

export function applyAimTheme(html: string, file: string, edition = '') {
    const dom = new JSDOM(html);
    try {
        const doc: Document = dom.window.document;
        for (const link of doc.head.querySelectorAll('link[href]')) {
            if (/^https:\/\/fonts\.(?:googleapis|gstatic)\.com(?:\/|$)/i.test(link.getAttribute('href') || '')) link.remove();
        }
        for (const meta of doc.head.querySelectorAll('meta[name="theme-color"]')) meta.remove();

        const ref = (target: string) => relativeOutputReference(file, target);
        doc.head.insertAdjacentHTML('beforeend', `
            ${farThemeHead(ref('vendor'), { reader: 'aim' })}
            <link rel="stylesheet" href="${ref('aim-theme.css')}">`);

        const header = doc.querySelector('header.header');
        const navbarBrand = header?.querySelector('.navbar-brand');
        const drawer = header && prepareSidebar(doc, file);
        const bar = `<a class="brand" href="${ref('index.html')}" aria-label="AIM home">
            <img src="${ref('icons/aim-192.png')}" alt="AIM">
            <span><span class="full-name">Aeronautical Information Manual</span><span class="short-name">AIM</span></span>
          </a>${FAR_APPEARANCE}${drawer ? READER_MENU_BUTTON : ''}`;
        if (drawer) {
            header.classList.add('topbar');
            header.innerHTML = bar;
            header.insertAdjacentHTML('afterend', READER_BACKDROP);
        } else if (navbarBrand) {
            navbarBrand.insertAdjacentHTML('beforeend', FAR_APPEARANCE);
        } else {
            doc.body.insertAdjacentHTML('afterbegin', `<header class="header topbar">${bar}</header>`);
        }
        const brand = doc.querySelector('.topbar .brand');
        if (brand && edition) {
            const label = doc.createElement('span');
            label.className = 'edition';
            label.textContent = edition;
            brand.after(label);
        }

        // FAA marks only some wide tables as scrollable. Keep real tables and captions.
        for (const table of doc.querySelectorAll('main table')) {
            if (table.closest('.table-scroll-box')) continue;
            table.insertAdjacentHTML('beforebegin',
                '<div class="table-scroll-box" role="region" tabindex="0" aria-label="Scrollable table"></div>');
            table.previousElementSibling!.append(table);
        }
        if (doc.querySelector('main ol.ol > li > ol.ol')) {
            doc.body.insertAdjacentHTML('beforeend', `<script src="${ref('aim-tree.js')}"></script>`);
        }
        return dom.serialize();
    } finally {
        dom.window.close();
    }
}

// Load after the publication CSS so FAA list counters, figure sizing and alignment
// continue to follow the source, including the six levels of paragraph numbering.
export const AIM_THEME_CSS = `/* Generated by download-aim.ts. */
${READER_SHELL_CSS}
:root {
  font-size: 100%;
  --color-text: var(--text-primary);
  --color-link: var(--text-action);
  --color-link-hover: var(--text-emphasis);
  --color-bg-light: var(--surface-panel);
  --color-border: var(--rule);
  --color-footer-bg: var(--surface-panel);
  --color-footer-text: var(--text-muted);
  --navbar-height: calc(65px + env(safe-area-inset-top));
}
html, body { height: auto; }
body { margin: 0; padding: 0; font: 400 1rem/1.65 var(--font-ui); color: var(--text-prose); }
body.toc-open { overflow: hidden; }
.topbar { position: sticky; top: 0; z-index: 3; }
.brand { text-decoration: none; font-weight: 700; }
.brand:hover { text-decoration: none; }
.brand .short-name, .toolbar[hidden] { display: none; }
@media (min-width: 320px) and (max-width: 440px) { .brand .short-name { display: inline; } }
@media (max-width: ${FAR_NARROW_BREAKPOINT}px) {
  :root { --navbar-height: calc(57px + env(safe-area-inset-top)); }
}
@media (min-width: ${FAR_NARROW_BREAKPOINT + 1}px) {
  .main-wrapper { display: flex; }
  #sidebar {
    flex: none; position: sticky; top: var(--navbar-height); align-self: flex-start;
    width: clamp(300px, 28vw, 390px); height: calc(100vh - var(--navbar-height));
    height: calc(100dvh - var(--navbar-height));
  }
}
.search-field { flex: 1; min-width: 0; margin: 0; }
.search-open {
  display: grid; place-items: center; flex: none; width: 38px; height: 38px; padding: 0; margin: 0 -10px;
  background: transparent; border: 0; border-radius: 6px; color: var(--text-secondary);
}
.search-open:hover { background: var(--surface-hover); }
#searchResults .search-result { color: inherit; text-decoration: none; }
#toc { font-family: inherit; height: auto; }
#toc .nav-menu { line-height: inherit; padding: 0; }
#toc h3.title { padding: 0; color: var(--text-muted); font-size: 13px; }
#toc .nav-item { margin: 0; }
#toc .nav-item[data-depth="0"] { border-top: 1px solid var(--rule); margin-top: 8px; padding-top: 8px; }
#toc .nav-item[data-depth="1"] { display: grid; grid-template-columns: 32px minmax(0, 1fr); align-items: center; }
#toc .nav-text { display: none; }
#toc .nav-toggle {
  position: static; width: 32px; height: 40px; margin: 0; border-radius: 6px;
  color: var(--text-muted); background: transparent;
}
#toc .nav-toggle::before { color: inherit; font-size: 11px; }
#toc .nav-toggle:hover { background: var(--surface-hover); }
#toc .nav-toggle:focus-visible { outline: 2px solid var(--focus-ring); }
#toc .nav-toggle ~ ul { grid-column: 2; margin: 4px 0 0 8px; padding-left: 6px; border-left: 1px solid var(--rule); }
#toc :is([data-depth="0"], [data-depth="1"]) > a { font-size: 13px; font-weight: 700; }
#toc .heading-ref { display: block; font-size: 12px; margin-bottom: 0.2rem; }
.source-link { border-top: 1px solid var(--rule); padding: 12px 16px; color: var(--text-emphasis); font-weight: 700; }

#main {
  flex: 1; min-width: 0; width: auto; margin: 0; font: inherit;
  padding: clamp(1rem, 3vw, 2.25rem) clamp(1rem, 4vw, 3.5rem) 4rem;
}
main { max-width: 54rem; margin: 0 auto; overflow-wrap: anywhere; }
main [id] { scroll-margin-top: calc(var(--navbar-height) + 1rem); }
/* The source navigation script briefly paints hash targets pale yellow. */
:root[data-theme="dark"] main [id][style*="background-color:"] { background-color: var(--surface-selected) !important; }
#aim-body main :is(h1,h2,h3,h4,h5,h6) {
  font-family: inherit; text-align: left; color: var(--text-heading); line-height: 1.4; text-wrap: pretty;
}
#aim-body main h1, #aim-body main h2.section-title { margin: 0 0 1rem; font-size: clamp(1.25rem, 2.5vw, 1.65rem); }
#aim-body main h1.chapter-title { margin: 0 0 0.25rem; font-size: 0.8125rem; color: var(--text-muted); letter-spacing: 0.045em; }
#aim-body main h4.paragraph-title {
  border-top: 1px solid var(--rule); padding-top: 1.25rem; margin: 1.25rem 0 0.75rem;
  font-size: 1.125rem; color: var(--text-emphasis);
}
main .body > .p { margin: 0.6rem 0; }
main a { text-underline-offset: 0.16em; }
main .ol > li::marker, main .ol > li::before { color: var(--text-emphasis); }
/* FAA's fixed 2em box can split a bold counter. Let it grow to the left of the text. */
#main ol.ol > li::before {
  left: auto; right: 100%; width: max-content; padding-right: 0.4em;
  white-space: nowrap; overflow-wrap: normal;
}
#main ol:is(.level-four, .level-six):has(> li:nth-child(10)) { padding-left: 2.75em; }
${READER_TREE_CONTROLS_CSS}
${AIM_TREE_CSS}
main :is(.note-box,.reference-box,.example-box,.phraseology-box,.interpretation-box,.footnote-box,.caution-box,.warning-box) {
  border-radius: 8px; border-left: 3px solid var(--border-control); background: var(--surface-panel);
  font-size: 0.9375rem; color: var(--text-prose);
}
#aim-body main .block-title { color: var(--text-emphasis); }
main .reference-box { font-size: 0.875rem; color: var(--text-secondary); }
main .caution-box { border-color: #d29522; }
main .warning-box { border-color: #db5757; }
main .table-scroll-box { overflow-x: auto; max-width: 100%; margin: 0.85rem 0; }
main table.table { font-size: 0.9rem; line-height: 1.5; margin: 0 auto; overflow-wrap: normal; }
main table :is(th,td) { background: transparent; border-color: var(--border-subtle); padding: 0.4rem 0.6rem; }
main table tbody tr:nth-child(even) { background: var(--surface-panel); }
main table th, main table thead td { background: var(--surface-control); }
main img { background: white; }
main img.image, main figure img { border-color: var(--border-subtle); }
main :is(figcaption,caption) { color: var(--text-secondary); }

main .publication-description, main .publication-summary p { font-family: inherit; color: inherit; }
main .publication-summary {
  background: var(--surface-panel); border: 1px solid var(--rule);
  border-left: 3px solid var(--border-control); border-radius: 8px; color: var(--text-secondary);
}
main .publication-summary > div { min-width: 0; }
.chapter-directory {
  margin: 2rem auto 0; max-width: 54rem; display: grid; column-gap: 2rem;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 21rem), 1fr));
}
.chapter-directory a {
  display: block; padding: 0.8rem 0.5rem; border-top: 1px solid var(--rule);
  font-size: 0.9375rem; font-weight: 700; line-height: 1.5; color: var(--text-emphasis);
}
main .collapsible-section { border-top: 1px solid var(--rule); padding: 0.5rem 0; }
main .section-header { font: 700 1rem/1.5 var(--font-ui); max-width: none; }
main .section-toggle { min-width: 36px; min-height: 44px; color: var(--text-muted); }
main .section-number { color: var(--text-muted); font-size: 0.875rem; margin-right: 0.6rem; }
main .section-header a { text-decoration: none; }
main .paragraph-list li { font-family: inherit; }
main .paragraph-list a { display: block; padding: 0.35rem 0.5rem; border-radius: 6px; color: var(--text-secondary); }
main .section-header:hover, main .paragraph-list a:hover, .chapter-directory a:hover { background: var(--surface-hover); }
.main-footer { border-top: 1px solid var(--rule); }
.main-footer .footer-items { font-family: inherit; font-size: 0.8125rem; }
.usa-pagination a { display: inline-block; padding: 0.6rem 1rem; border-radius: 7px; color: var(--text-action); }
.usa-pagination a:hover { background: var(--surface-hover); }
`;
