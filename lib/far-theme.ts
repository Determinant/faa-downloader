// Both readers share ZLayer's light palette and a quieter dark palette for reading.
export const FAR_CANVAS = { dark: '#16181b', light: '#f7faff' };

export const FAR_FONTS = [400, 700].flatMap(weight => ['normal', 'italic'].map(style => ({
    weight, style, file: `b612-latin-${weight}-${style}.woff2`
})));

export const FAR_APPEARANCE = `<fieldset class="appearance" aria-label="Appearance">
    <label><input type="radio" name="appearance" value="light" checked>
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/></svg>
      <span>Light</span>
    </label>
    <label><input type="radio" name="appearance" value="dark">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.7 14A9 9 0 0 1 10 3.3 9 9 0 1 0 20.7 14Z"/></svg>
      <span>Dark</span>
    </label>
  </fieldset>`;

export function farThemeHead(vendor: string, { part = false, reader = 'far' }: {
    part?: boolean;
    reader?: 'far' | 'aim';
} = {}) {
    return `<meta name="theme-color" content="${FAR_CANVAS.light}">
  <style>
    ${FAR_FONTS.map(({ weight, style, file }) =>
        `@font-face { font-family: B612; font-weight: ${weight}; font-style: ${style}; font-display: swap; src: url("${vendor}/${file}") format("woff2"); }`).join('\n    ')}
    :root {
      color-scheme: light;
      --surface-canvas: ${FAR_CANVAS.light}; --surface-panel: #f2f8ff; --surface-dialog: #f4f9ff;
      --surface-control: #e6eff7; --surface-hover: #dde9f0; --surface-selected: #dbeae8;
      --text-primary: #1b242b; --text-secondary: #2f414e; --text-muted: #3f5565; --text-action: #074c44;
      --text-heading: var(--text-primary); --text-prose: var(--text-primary); --text-emphasis: var(--text-action);
      --border-control: #84929b; --border-subtle: #9aa8b4; --rule: rgba(32,54,67,.17); --focus-ring: #1a6b64;
      --font-ui: B612, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: var(--surface-canvas); color: var(--text-primary);
      font-family: var(--font-ui); font-synthesis: none; text-rendering: optimizeLegibility;
    }
    :root[data-theme="dark"] {
      color-scheme: dark;
      --surface-canvas: ${FAR_CANVAS.dark}; --surface-panel: #1e2023; --surface-dialog: #191b1e;
      --surface-control: #292c30; --surface-hover: #303338; --surface-selected: #383c41;
      --text-primary: #e4e5e6; --text-secondary: #c2c5c9; --text-muted: #aaadb2; --text-action: #c3c8ce;
      --text-heading: #deddda; --text-prose: #c8ccd0; --text-emphasis: var(--text-heading);
      --border-control: #5b6067; --border-subtle: #404348; --rule: rgba(208,211,216,.17); --focus-ring: #d1d5da;
    }
    :root[data-theme="dark"] ::selection { background: #4c5158; color: #f7f7f7; }
    * { box-sizing: border-box; scrollbar-color: var(--border-control) transparent; scrollbar-width: thin; }
    button, input { font: inherit; color: inherit; }
    button, summary { cursor: pointer; }
    :focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
    .heading-ref {
      font-size: 0.8125rem; line-height: 1.45; font-weight: 700; letter-spacing: 0.045em;
      color: var(--text-muted); font-variant-numeric: tabular-nums;
    }
    .heading-agency { padding-right: 0.65em; margin-right: 0.4em; border-right: 1px solid var(--border-subtle); }
    .heading-break { position: absolute; width: 1px; height: 1px; clip-path: inset(50%); overflow: hidden; }
    .heading-name { display: block; text-wrap: pretty; }
    .heading-ref:empty { display: none; }
    .toc-part-title .heading-ref, .toc-subpart-title .heading-ref { font-size: 0.75rem; }
    .toc-part-title .heading-name { margin-top: 0.2rem; }
    .toc-subpart-title .heading-name { color: var(--text-secondary); }
    .appearance { display: flex; flex: none; gap: 4px; min-width: 0; border: 0; margin: 0; padding: 0; }
    .appearance label {
      position: relative; display: flex; align-items: center; justify-content: center; gap: 7px;
      min-width: 44px; min-height: 44px; padding: 0 12px; font: 400 15px/1.4 var(--font-ui);
      cursor: pointer; color: var(--text-secondary); background: var(--surface-control);
      border: 1px solid transparent; border-radius: 7px;
    }
    .appearance input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
    .appearance svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; }
    .appearance label:hover { background: var(--surface-hover); }
    .appearance label:has(:checked) { background: var(--surface-selected); color: var(--text-action); border-color: currentColor; }
    .appearance label:has(:focus-visible) { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
    @media (max-width: 560px) {
      .appearance label { padding: 0 8px; }
      .appearance span { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    }
  </style>
  <script>
    (function () {
      var root = document.documentElement;
      var key = '${reader}-ui:appearance';
      var colors = ${JSON.stringify(FAR_CANVAS)};
      var embedded = ${part} && window.parent !== window;
      if (embedded) root.setAttribute('data-embedded', '');

      function syncControls(doc) {
        doc.querySelectorAll('.appearance input').forEach(function (input) {
          input.checked = input.value === doc.documentElement.dataset.theme;
        });
      }

      function paint(doc, theme) {
        doc.documentElement.dataset.theme = theme;
        var meta = doc.querySelector('meta[name="theme-color"]');
        if (meta) meta.content = colors[theme];
        syncControls(doc);
      }

      function syncReader() {
        var reader = document.querySelector('iframe[name="partView"]');
        if (!reader || !reader.contentWindow) return;
        // Restyle the existing document in the same turn, including open clauses.
        var doc = reader.contentDocument;
        if (doc && doc.documentElement) {
          paint(doc, root.dataset.theme);
          return;
        }
        // Browsers can isolate local files even when both pages are in the same directory.
        var opaque = location.protocol === 'file:' || location.origin === 'null';
        reader.contentWindow.postMessage({ farTheme: root.dataset.theme }, opaque ? '*' : location.origin);
      }

      function apply(value) {
        paint(document, value === 'dark' ? 'dark' : 'light');
        syncReader();
      }

      var initial;
      try {
        if (embedded) initial = window.parent.document.documentElement.dataset.theme;
      } catch (error) {}
      try {
        if (!initial) initial = localStorage.getItem(key);
      } catch (error) {}
      apply(initial);
      document.addEventListener('DOMContentLoaded', function () { syncControls(document); });

      if (embedded) {
        window.addEventListener('message', function (event) {
          if (event.source !== window.parent) return;
          if (event.origin !== location.origin && location.protocol !== 'file:') return;
          var theme = event.data && event.data.farTheme;
          if (theme === 'dark' || theme === 'light') apply(theme);
        });
        return;
      }
      document.addEventListener('change', function (event) {
        if (!event.target.matches('.appearance input:checked')) return;
        apply(event.target.value);
        try { localStorage.setItem(key, root.dataset.theme); } catch (error) {}
      });
      window.addEventListener('storage', function (event) {
        if (event.key === key || event.key === null) apply(event.newValue);
      });
      document.addEventListener('load', function (event) {
        if (event.target.name === 'partView') syncReader();
      }, true);
    }());
  </script>`;
}
