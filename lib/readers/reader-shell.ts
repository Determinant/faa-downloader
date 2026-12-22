import { FAR_NARROW_BREAKPOINT } from './config.ts';

// FAR uses js-treeview rows. AIM keeps the publication's nested ordered lists.
export const READER_TREE_CONTROLS_CSS = `
    .reg-tree-toolbar { display: flex; gap: 6px; margin: 0 0 12px; }
    .reg-tree-btn {
      border: 1px solid var(--border-control); background: var(--surface-control); color: var(--text-secondary);
      border-radius: 6px; padding: 4px 12px; font: 400 0.8125rem/1.4 var(--font-ui); min-height: 32px;
    }
    .reg-tree-view .tree-leaf .tree-expando, .aim-tree .tree-expando {
      position: absolute; width: 1.45rem; height: 1.45rem; font: 700 1rem/1 var(--font-ui);
      background: var(--surface-control); border: 1px solid var(--border-control);
      border-radius: 5px; color: var(--text-emphasis);
    }
    .reg-tree-btn:hover, .reg-tree-view .tree-leaf .tree-expando:hover, .aim-tree .tree-expando:hover {
      background: var(--surface-hover); color: var(--text-primary);
    }
    @media (pointer: coarse) { .reg-tree-btn { min-height: 44px; } }
`;

export function readerSearchControls(reader: 'FAR' | 'AIM', { fullPage = false } = {}) {
    const icon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>';
    const leading = reader === 'AIM'
        ? `<button type="submit" class="search-open" aria-label="Open search results">${icon}</button>`
        : icon;
    const input = reader === 'AIM' ? 'id="search-input" name="query"' : 'id="searchInput"';
    return `${leading}
              <input ${input} aria-label="Search ${reader}" type="search" inputmode="search" enterkeyhint="search" autocomplete="off" spellcheck="false" placeholder="Section, topic, or phrase…" aria-controls="${fullPage ? 'aim-search-results' : 'searchResults'}" aria-describedby="${fullPage ? 'aim-search-status' : 'searchStatus'}">
              <button id="searchClear" class="search-clear" type="button" aria-label="Clear search" hidden>×</button>`;
}

export const READER_SHELL_CSS = `
    .topbar {
      grid-column: 1 / -1; display: flex; align-items: center; gap: 12px;
      padding: calc(10px + env(safe-area-inset-top)) max(18px, env(safe-area-inset-right)) 10px max(18px, env(safe-area-inset-left));
      background: var(--surface-panel); border-bottom: 1px solid var(--rule);
    }
    .brand { display: flex; gap: 12px; align-items: center; margin-right: auto; font-size: 17px; line-height: 1.25; text-wrap: balance; color: var(--text-heading); }
    .brand img { flex: none; width: 42px; height: 42px; outline: 1px solid var(--rule); outline-offset: -1px; border-radius: 10px; }
    .edition { color: var(--text-muted); font-size: 13px; margin-right: 8px; }
    .menu-button, #sidebarBackdrop { display: none; }
    #sidebar {
      display: flex; flex-direction: column; min-height: 0; min-width: 0; overflow-wrap: anywhere;
      font-size: 14px; line-height: 1.5; color: var(--text-secondary);
      background: var(--surface-panel); border-right: 1px solid var(--rule);
      padding-left: env(safe-area-inset-left);
    }
    .sidebar-head { display: flex; gap: 8px; align-items: flex-start; padding: 16px 14px 12px; }
    #searchPanel { flex: 1; min-width: 0; }
    .search-field {
      display: flex; min-height: 44px; align-items: center; gap: 9px; padding: 0 3px 0 11px;
      border: 1px solid var(--border-control); border-radius: 7px; background: var(--surface-dialog);
    }
    .search-field:focus-within { border-color: var(--focus-ring); box-shadow: 0 0 0 1px var(--focus-ring); }
    .search-field svg { flex: none; width: 18px; height: 18px; color: var(--text-muted); }
    :is(#searchInput, #search-input) { width: 100%; min-width: 0; min-height: 42px; border: none; outline: none; padding: 0; color: var(--text-primary); background: transparent; font-size: 16px; }
    :is(#searchInput, #search-input)::placeholder { color: var(--text-muted); opacity: 1; }
    .menu-button, .search-clear { flex: none; width: 44px; height: 44px; padding: 0; color: var(--text-primary); line-height: 1; font-size: 22px; border-radius: 7px; border: 0; background: var(--surface-control); }
    .search-clear { height: 38px; width: 38px; color: var(--text-secondary); background: transparent; }
    .menu-button:hover, .search-clear:hover { background: var(--surface-hover); }
    #sidebar ul, #searchResults { list-style: none; margin: 0; padding: 0; }
    #sidebar #toc, #searchResults { flex: 1; overflow-y: auto; overscroll-behavior: contain; padding: 0 12px 16px; scrollbar-gutter: stable; }
    :is(#searchInput, #search-input)::-webkit-search-cancel-button { -webkit-appearance: none; appearance: none; display: none; }
    #searchStatus:not(:empty) { margin-top: 10px; color: var(--text-muted); font-size: 13px; }
    #searchResults, #sidebar.searching #toc { display: none; }
    #sidebar.searching #searchResults { display: block; }
    .search-result { display: block; width: 100%; text-align: left; border: 1px solid var(--rule); border-radius: 8px; background: var(--surface-dialog); padding: 12px; margin: 2px 0 8px; overflow-wrap: anywhere; }
    .search-result:hover, .search-result:focus-visible { border-color: var(--text-action); background: var(--surface-selected); }
    .search-result-title { display: block; color: var(--text-emphasis); font-weight: 700; }
    .search-result-context { display: block; margin-top: 4px; color: var(--text-secondary); font-size: 12px; }
    .search-result-snippet { display: block; margin-top: 6px; }
    .toc-part-block + .toc-part-block { border-top: 1px solid var(--rule); margin-top: 12px; padding-top: 12px; }
    #toc a { display: block; border-radius: 6px; padding: 6px 9px; text-decoration: none; color: var(--text-secondary); }
    #toc .toc-part-title a { font-weight: 700; font-size: 13px; color: var(--text-heading); }
    #toc a:hover { background: var(--surface-hover); color: var(--text-primary); }
    #toc a[aria-current] { color: var(--text-emphasis); background: var(--surface-selected); box-shadow: inset 3px 0 var(--text-action); }
    #toc .toc-sublist { margin: 5px 0 0 9px; padding-left: 6px; border-left: 1px solid var(--rule); }
    @media (max-width: ${FAR_NARROW_BREAKPOINT}px) {
      .edition { display: none; }
      .topbar { gap: 8px; padding: calc(6px + env(safe-area-inset-top)) max(10px, env(safe-area-inset-right)) 6px max(10px, env(safe-area-inset-left)); }
      .brand { gap: 8px; font-size: 14px; }
      .brand img { width: 38px; height: 38px; }
      .menu-button { display: grid; place-items: center; }
      #sidebar { position: fixed; z-index: 30; inset: 0 auto 0 0; width: min(94vw, 380px); padding-top: env(safe-area-inset-top); transform: translateX(-105%); visibility: hidden; transition: transform 180ms ease, visibility 180ms ease; }
      body.toc-open #sidebar { transform: translateX(0); visibility: visible; }
      #sidebarBackdrop { position: fixed; inset: 0; z-index: 20; display: block; background: rgba(2, 8, 16, 0.6); opacity: 0; pointer-events: none; transition: opacity 180ms ease; }
      body.toc-open #sidebarBackdrop { opacity: 1; pointer-events: auto; }
      #toc a { padding-block: 11px; }
    }
    @media (max-width: 440px) { .brand .full-name { display: none; } }
    @media (max-width: 319px) { .brand span { display: none; } }
    @media (prefers-reduced-motion: reduce) { #sidebar, #sidebarBackdrop { transition: none; } }
`;

export const READER_MENU_BUTTON = `<button id="mobileTocToggle" class="menu-button" type="button" aria-label="Open table of contents and search" aria-controls="sidebar" aria-expanded="false">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 6h18M3 12h18M3 18h18"/></svg>
        </button>`;
export const READER_MENU_CLOSE = `<button id="sidebarClose" class="menu-button" type="button" aria-label="Close table of contents">×</button>`;
export const READER_BACKDROP = `<div id="sidebarBackdrop" aria-hidden="true"></div>`;

export const READER_DRAWER_JS = `
      var sidebar = document.getElementById('sidebar');
      var backdrop = document.getElementById('sidebarBackdrop');
      var tocToggle = document.getElementById('mobileTocToggle');
      var closeButton = document.getElementById('sidebarClose');
      var narrowQuery = window.matchMedia ? window.matchMedia('(max-width: ${FAR_NARROW_BREAKPOINT}px)') : null;
      var lastDrawerTrigger = null;

      function isNarrow() {
        return narrowQuery ? narrowQuery.matches : window.innerWidth <= ${FAR_NARROW_BREAKPOINT};
      }

      function setDrawer(open) {
        if (!isNarrow()) return;
        if (open) lastDrawerTrigger = tocToggle;
        document.body.classList.toggle('toc-open', open);
        tocToggle && tocToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
        sidebar.setAttribute('aria-hidden', open ? 'false' : 'true');
        if (!open && lastDrawerTrigger && typeof lastDrawerTrigger.focus === 'function') {
          var trigger = lastDrawerTrigger;
          lastDrawerTrigger = null;
          window.setTimeout(function () { trigger.focus(); }, 0);
        }
      }

      function closeDrawer() {
        setDrawer(false);
      }

      function openDrawer() {
        setDrawer(true);
        if (isNarrow()) closeButton.focus();
      }

      if (isNarrow()) sidebar.setAttribute('aria-hidden', 'true');

      tocToggle && tocToggle.addEventListener('click', openDrawer);
      closeButton && closeButton.addEventListener('click', closeDrawer);
      backdrop && backdrop.addEventListener('click', closeDrawer);
      document.addEventListener('keydown', function (event) {
        if (event.key === 'Escape') closeDrawer();
      });
      window.addEventListener('resize', function () {
        if (!isNarrow()) {
          document.body.classList.remove('toc-open');
          tocToggle.setAttribute('aria-expanded', 'false');
          sidebar.setAttribute('aria-hidden', 'false');
        } else if (!document.body.classList.contains('toc-open')) {
          sidebar.setAttribute('aria-hidden', 'true');
        }
      });
`;
