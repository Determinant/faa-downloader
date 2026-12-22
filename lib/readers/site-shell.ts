import { FAR_APPEARANCE, farThemeHead } from './far-theme.ts';
import { FAR_NARROW_BREAKPOINT } from './config.ts';
import { READER_BACKDROP, READER_DRAWER_JS, READER_MENU_BUTTON, READER_MENU_CLOSE, READER_SHELL_CSS, readerSearchControls } from './reader-shell.ts';
import { LOCAL_SEARCH_CLIENT_CORE_JS } from './local-search-client.ts';
import { type FarSearchEntry, seqnumIdFromSectno } from './xml-index.ts';

type Section = { sectno: string; subject?: string };
type SubjectGroup = { title: string; sections: Section[] };
type SidebarPart = {
    href: string; ear: string; heading?: string; label?: string; partNumber?: string;
    agency?: string; cfrTitle?: string; sourceDescription?: string;
    topSections: Section[]; topSubjectGroups?: SubjectGroup[];
    subparts: (SubjectGroup & { subjgrps: SubjectGroup[] })[];
};
type Edition = { title: string; chapter: string; sourceDescription: string; scopeDescription: string };
type ShellOptions = Edition & {
    parts: SidebarPart[]; defaultSrc: string;
    searchEntries?: (FarSearchEntry & { target: string })[]; searchVendorJs?: string;
};

function escapeHtml(value?: string) {
    return String(value || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function inlineScript(code: string) {
    return `<script type="text/javascript">\n${String(code || '').replace(/<\/script/gi, '<\\/script')}\n</script>`;
}

function renderNavSectionLink(href: string, section: Section, className = '') {
    const subjectTail = section.subject ? ` ${section.subject}` : '';
    return `<li${className ? ` class="${className}"` : ''}><a href="${escapeHtml(href)}#seqnum${escapeHtml(seqnumIdFromSectno(section.sectno))}" target="partView">${escapeHtml(section.sectno + subjectTail)}</a></li>`;
}

function agencyPrefix(part: SidebarPart) {
    if (!part.agency) return '';
    return `<span class="heading-agency">${escapeHtml(part.agency)}</span> <span hidden>— </span>${escapeHtml(part.cfrTitle)} CFR `;
}

function renderPartHeading(part: SidebarPart) {
    const agency = agencyPrefix(part);
    const alias = part.agency ? `Part ${part.partNumber}` : part.label || part.ear;
    if (!part.heading) return agency + escapeHtml(alias);
    const match = /^(PART (\d+))—(.+)$/i.exec(part.heading);
    const number = /^(?:Pt\.|Part) (\d+)$/i.exec(alias)?.[1];
    const split = match && match[2] === number;
    // Prefer the citation from the source heading over a repeated navigation alias.
    const prefix = split ? `<span hidden>${escapeHtml(alias)} — </span>${escapeHtml(match[1])}<span class="heading-break">—</span>`
        : `${escapeHtml(alias)}<span hidden> — </span>`;
    return `<span class="heading-ref">${agency}${prefix}</span><span class="heading-name">${escapeHtml(split ? match[3] : part.heading)}</span>`;
}

function renderSubpartHeading(title: string) {
    const match = /^(Subpart [A-Z0-9]+)—(.+)$/.exec(title);
    if (!match) return escapeHtml(title);
    return `<span class="heading-ref">${escapeHtml(match[1])}<span class="heading-break">—</span></span><span class="heading-name">${escapeHtml(match[2])}</span>`;
}

const SHELL_LAYOUT_CSS = `
${READER_SHELL_CSS}
    html, body { margin: 0; height: 100%; overflow: hidden; }
    #layout {
      display: grid; height: 100vh; height: 100dvh;
      grid-template-columns: clamp(300px, 28vw, 390px) minmax(0, 1fr);
      grid-template-rows: auto minmax(0, 1fr);
    }
    .toc-subpart-title, .toc-subjgrp-title { margin: 10px 8px 4px; font-size: 13px; color: var(--text-muted); font-weight: 700; }
    .toc-subjgrp-title { font-style: italic; }
    #meta { max-height: 46%; overflow: auto; border-top: 1px solid var(--rule); padding: 0 16px env(safe-area-inset-bottom); font-size: 13px; color: var(--text-muted); }
    #meta summary { padding: 12px 0; font-size: 14px; font-weight: 700; color: var(--text-emphasis); }
    #meta div { margin-bottom: 8px; }
    #meta strong { color: var(--text-secondary); }
    #main { min-width: 0; min-height: 0; }
    #main iframe { width: 100%; height: 100%; border: 0; display: block; background: var(--surface-canvas); }
    @media (max-width: ${FAR_NARROW_BREAKPOINT}px) {
      #layout { grid-template-columns: minmax(0, 1fr); }
    }
`;

function buildShellSidebarHtml({
    title, chapter, sourceDescription, scopeDescription, itemHtml, supplementalParts
}: Edition & { itemHtml: string; supplementalParts: SidebarPart[] }) {
    return `
      <header class="topbar">
        <strong class="brand"><img src="./icons/far-192.png" alt="FAR"><span><span class="full-name">Federal Aviation </span>Regulations</span></strong>
        <span class="edition">${escapeHtml(sourceDescription)}</span>
        ${FAR_APPEARANCE}
        ${READER_MENU_BUTTON}
      </header>
      ${READER_BACKDROP}
      <aside id="sidebar" aria-label="Table of contents and search">
        <div class="sidebar-head">
          <div id="searchPanel" role="search">
            <div class="search-field">
              ${readerSearchControls('FAR')}
            </div>
            <div id="searchStatus" aria-live="polite"></div>
          </div>
          ${READER_MENU_CLOSE}
        </div>
        <ol id="searchResults"></ol>
        <ul id="toc">
${itemHtml}
        </ul>
        <details id="meta">
          <summary>Sources and scope</summary>
            <div><strong>Title ${escapeHtml(title)}</strong>, Chapter ${escapeHtml(chapter)}</div>
            <div>Source: ${escapeHtml(sourceDescription)}</div>
            <div>Scope: ${escapeHtml(scopeDescription)}</div>
${supplementalParts.map(part => `            <div><strong>${agencyPrefix(part)}Part ${escapeHtml(part.partNumber)}</strong>: ${escapeHtml(part.sourceDescription)}</div>`).join('\n')}
        </details>
      </aside>`;
}

const SHELL_SEARCH_SCRIPT = `  <script>
    (function () {
${READER_DRAWER_JS}
      window.__FAR_CLOSE_DRAWER = closeDrawer;
      window.__FAR_OPEN_DRAWER = openDrawer;
      var input = document.getElementById('searchInput');
      var clearButton = document.getElementById('searchClear');
      var status = document.getElementById('searchStatus');
      var resultsList = document.getElementById('searchResults');
      var payloadNode = document.getElementById('partPayload');
      if (!sidebar || !input || !resultsList) return;

      var payload = {};
      try {
        payload = JSON.parse(payloadNode ? payloadNode.textContent : '{}');
      } catch (err) {
        payload = {};
      }

      var documents = (payload && Array.isArray(payload.search)) ? payload.search : [];
      var docsByPath = (payload && payload.parts) ? payload.parts : {};
      var searchTimer = null;
      var hydrated = false;
      var hydrationPromise = null;
      var searchEngine = null;
      var searchContentAvailable = documents.some(function (entry) { return String(entry.text || '').trim().length > 0; });

${LOCAL_SEARCH_CLIENT_CORE_JS}

      function targetPath(target) {
        return String(target || '').split('#')[0];
      }

      function sourceForPath(path) {
        if (Object.prototype.hasOwnProperty.call(docsByPath, path)) {
          return Promise.resolve(docsByPath[path]);
        }

        var keys = Object.keys(docsByPath);
        for (var i = 0; i < keys.length; i += 1) {
          if (targetPath(keys[i]) === path) return Promise.resolve(docsByPath[keys[i]]);
        }

        if (typeof window.fetch !== 'function') return Promise.resolve('');
        return window.fetch(path).then(function (response) {
          return response.ok ? response.text() : '';
        }).catch(function () {
          return '';
        });
      }

      function buildSearchEngine() {
        searchEngine = buildLocalSearchEngine(documents.map(function (entry, index) {
          return {
            id: index,
            target: entry.target,
            sectno: entry.sectno,
            subject: entry.subject,
            partHeading: entry.partHeading,
            subpart: entry.subpart,
            subjectGroup: entry.subjectGroup,
            title: [entry.sectno, entry.subject].filter(Boolean).join(' '),
            context: [entry.partHeading, entry.subpart, entry.subjectGroup].filter(Boolean).join(' · '),
            text: entry.text || ''
          };
        }), ['target', 'sectno', 'subject', 'partHeading', 'subpart', 'subjectGroup', 'title', 'context', 'text']);
      }

      function hydrateFromPartPages() {
        var paths = Object.create(null);
        documents.forEach(function (entry) {
          var path = targetPath(entry.target);
          if (path) paths[path] = true;
        });

        var parser = typeof window.DOMParser === 'function' ? new DOMParser() : null;
        return Promise.all(Object.keys(paths).map(function (path) {
          return sourceForPath(path).then(function (source) {
            if (!parser || !source) return { path: path, document: null };
            try {
              return { path: path, document: parser.parseFromString(source, 'text/html') };
            } catch (err) {
              return { path: path, document: null };
            }
          });
        })).then(function (parsedParts) {
          var documentsByPath = Object.create(null);
          parsedParts.forEach(function (item) { documentsByPath[item.path] = item.document; });

          documents.forEach(function (entry) {
            var partDocument = documentsByPath[targetPath(entry.target)];
            var hash = String(entry.target || '').split('#')[1] || '';
            var section = partDocument && hash ? partDocument.getElementById(hash) : null;
            entry.text = section ? section.textContent : '';
          });
          return documents.some(function (entry) { return String(entry.text || '').trim().length > 0; });
        });
      }

      function hydrateDocuments() {
        if (searchContentAvailable) {
          return Promise.resolve().then(function () {
            buildSearchEngine();
            hydrated = true;
          });
        }

        return hydrateFromPartPages().then(function (loadedFromParts) {
          searchContentAvailable = loadedFromParts;
          buildSearchEngine();
          hydrated = true;
        });
      }

      function ensureHydrated() {
        if (hydrated) return Promise.resolve();
        if (!hydrationPromise) {
          status.textContent = 'Preparing local search…';
          hydrationPromise = hydrateDocuments().catch(function () {
            hydrated = true;
          });
        }
        return hydrationPromise;
      }

      // Compact the displayed path only. MiniSearch still indexes the complete source headings.
      function displayContext(result) {
        var part = (result.partHeading || '')
          .replace(/^([A-Z]+) — (\\d+ CFR Part (\\d+)) — PART \\3—/, '$1 $2 · ')
          .replace(/^PART (\\d+)—/, 'Part $1 · ');
        var subpart = (result.subpart || '').replace(/^(Subpart [A-Z0-9]+)—/, '$1 · ');
        return [part, subpart, result.subjectGroup].filter(Boolean).join(' · ');
      }

      function search(value) {
        var raw = String(value || '').trim();
        clearButton.hidden = !raw;
        if (!raw) {
          sidebar.classList.remove('searching');
          status.textContent = '';
          resultsList.replaceChildren();
          return;
        }

        sidebar.classList.add('searching');
        var tokens = queryTokens(raw);
        if (tokens.length === 0) {
          status.textContent = 'Keep typing to search.';
          resultsList.replaceChildren();
          return;
        }

        if (!hydrated) {
          ensureHydrated().then(function () {
            if (input.value.trim() === raw) search(input.value);
          });
          return;
        }

        if (!searchEngine) {
          status.textContent = 'Search is unavailable.';
          resultsList.replaceChildren();
          return;
        }

        var matches = rankLocalSearchResults(searchEngine, raw).slice(0, LOCAL_SEARCH_RESULT_LIMIT);
        status.textContent = searchContentAvailable
          ? matches.length + (matches.length === 1 ? ' result' : ' results')
          : 'Full-text search data is unavailable. Rebuild the FAR site.';
        resultsList.replaceChildren();

        matches.forEach(function (match) {
          var result = match.result;
          var item = document.createElement('li');
          var button = document.createElement('button');
          button.type = 'button';
          button.className = 'search-result';

          fillSidebarResult(button, result.title, displayContext(result), searchResultSnippet(result.text, tokens));

          button.addEventListener('click', function () {
            if (typeof window.__FAR_NAVIGATE === 'function') window.__FAR_NAVIGATE(result.target);
            closeDrawer();
          });
          item.appendChild(button);
          resultsList.appendChild(item);
        });
      }

      input.addEventListener('input', function () {
        if (searchTimer) window.clearTimeout(searchTimer);
        var value = input.value;
        searchTimer = window.setTimeout(function () { search(value); }, 90);
      });
      input.addEventListener('keydown', function (event) {
        if (event.key !== 'Enter') return;
        var first = resultsList.querySelector('.search-result');
        if (first) {
          event.preventDefault();
          first.click();
        }
      });
      clearButton && clearButton.addEventListener('click', function () {
        input.value = '';
        input.focus();
        search('');
      });
    }());
  </script>`;

function renderSubjectGroups(href: string, groups: SubjectGroup[], indent: string) {
    return groups.map(group => {
        const links = group.sections.map(section =>
            indent + '    ' + renderNavSectionLink(href, section, 'toc-subjgrp-section')).join('\n');
        return `${indent}<li class="toc-subjgrp-block">\n` +
            `${indent}  <div class="toc-subjgrp-title">${escapeHtml(group.title)}</div>\n` +
            `${indent}  <ul class="toc-subjgrp-list">\n${links}\n${indent}  </ul>\n` +
            `${indent}</li>`;
    }).join('\n');
}

function buildSidebarItemsHtml(parts: SidebarPart[]) {
    return parts.map(part => {
        const topSectionItems = part.topSections.map(sec => `              ${renderNavSectionLink(part.href, sec)}`).join('\n');
        const topSubjectGroupItems = renderSubjectGroups(part.href, part.topSubjectGroups || [], ' '.repeat(14));
        const subpartItems = part.subparts.map(subpart => {
            const sections = subpart.sections.map(sec => `                  ${renderNavSectionLink(part.href, sec, 'toc-subpart-section')}`).join('\n');
            const subjgrpItems = renderSubjectGroups(part.href, subpart.subjgrps, ' '.repeat(18));
            return `              <li class="toc-subpart-block">\n` +
                `                <div class="toc-subpart-title">${renderSubpartHeading(subpart.title)}</div>\n` +
                `                <ul class="toc-subpart-list">\n` +
                `${sections}${sections && subjgrpItems ? '\n' : ''}${subjgrpItems}\n` +
                `                </ul>\n` +
                `              </li>`;
        }).join('\n');

        return `          <li class="toc-part-block">\n` +
            `            <div class="toc-part-title"><a href="${escapeHtml(part.href)}" target="partView">${renderPartHeading(part)}</a></div>\n` +
            `            <ul class="toc-sublist">\n` +
            `${topSectionItems}${topSectionItems && (topSubjectGroupItems || subpartItems) ? '\n' : ''}${topSubjectGroupItems}${topSubjectGroupItems && subpartItems ? '\n' : ''}${subpartItems}\n` +
            `            </ul>\n` +
            `          </li>`;
    }).join('\n');
}

export function buildSplitIndexHtml({
    title, chapter, sourceDescription, scopeDescription, parts, defaultSrc, searchEntries = [], searchVendorJs = ''
}: ShellOptions) {
    const itemHtml = buildSidebarItemsHtml(parts);
    const supplementalParts = parts.filter(part => part.cfrTitle && part.cfrTitle !== String(title));
    const payloadJson = JSON.stringify({ search: searchEntries }).replace(/<\/script/gi, '<\\/script');

    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>FAR by Part</title>
  ${farThemeHead('./vendor')}
  <style>
${SHELL_LAYOUT_CSS}
  </style>
</head>
<body>
  <div id="layout">
${buildShellSidebarHtml({ title, chapter, sourceDescription, scopeDescription, itemHtml, supplementalParts })}
    <main id="main">
      <iframe name="partView" title="Regulations" src="${escapeHtml(defaultSrc)}" loading="eager"></iframe>
    </main>
  </div>
  <script id="partPayload" type="application/json">${payloadJson}</script>
  ${inlineScript(searchVendorJs)}
  <script>
    (function () {
      var iframe = document.querySelector('iframe[name="partView"]');
      if (!iframe) return;

      var navLinks = Array.prototype.slice.call(
        document.querySelectorAll('#sidebar a[target="partView"]')
      );
      var HASH_PREFIX = '#target=';
      var allowedTargets = Object.create(null);
      var currentLink;

      function canonicalizeTarget(target) {
        var value = String(target || '').trim();
        if (!value) return '';
        while (value.indexOf('./') === 0) value = value.slice(2);
        while (value.charAt(0) === '/') value = value.slice(1);
        return value;
      }

      function splitTarget(target) {
        var canonical = canonicalizeTarget(target);
        if (!canonical) return { target: '', path: '', hash: '' };
        var hashIndex = canonical.indexOf('#');
        if (hashIndex === -1) return { target: canonical, path: canonical, hash: '' };
        return {
          target: canonical,
          path: canonical.slice(0, hashIndex),
          hash: canonical.slice(hashIndex)
        };
      }

      navLinks.forEach(function (link) {
        var href = canonicalizeTarget(link.getAttribute('href') || '');
        if (href) allowedTargets[href] = link;
      });

      function isAllowedTarget(target) {
        var parsed = splitTarget(target);
        if (!parsed.target) return false;
        return !!allowedTargets[parsed.target];
      }

      function buildHash(target) {
        return HASH_PREFIX + encodeURIComponent(canonicalizeTarget(target));
      }

      function parseHashTarget(hash) {
        if (!hash) return null;
        if (hash.indexOf(HASH_PREFIX) === 0) {
          try {
            var decoded = canonicalizeTarget(decodeURIComponent(hash.slice(HASH_PREFIX.length)));
            // Old chart-host bookmarks include a build directory and timestamp.
            // Resolve them only to a page and section present in this edition.
            if (!isAllowedTarget(decoded)) {
              decoded = decoded.replace(
                /^far-parts\\/(?:generation-[a-f0-9-]{36}\\/)?(part-\\d+\\.html)(?:\\?v=\\d+)?(?=#|$)/,
                'far-parts/$1'
              );
            }
            return isAllowedTarget(decoded) ? decoded : null;
          } catch (err) {
            return null;
          }
        }

        // Backward compatibility: allow direct section hash like #seqnum61.57
        if (hash.indexOf('#seqnum') === 0) {
          for (var i = 0; i < navLinks.length; i += 1) {
            var href = canonicalizeTarget(navLinks[i].getAttribute('href') || '');
            if (!href) continue;
            var hashIndex = href.indexOf('#');
            if (hashIndex === -1) continue;
            if (href.slice(hashIndex) === hash) return href;
          }
        }
        return null;
      }

      function setShellHash(target, replaceOnly) {
        var canonical = canonicalizeTarget(target);
        if (!canonical) return;
        if (!isAllowedTarget(canonical)) return;
        var wanted = buildHash(canonical);
        if (window.location.hash === wanted) return;
        if (replaceOnly && window.history && typeof window.history.replaceState === 'function') {
          try {
            window.history.replaceState(null, '', wanted);
          } catch (error) {
            // Local file origins can reject replaceState even for a fragment.
            if (error.name !== 'SecurityError') throw error;
            window.location.replace(wanted);
          }
          return;
        }
        window.location.hash = wanted;
      }

      function setFrameHash(hash) {
        try {
          if (!iframe.contentWindow || !iframe.contentWindow.location) return;
          if (!hash) {
            iframe.contentWindow.location.hash = '';
            if (typeof iframe.contentWindow.scrollTo === 'function') {
              iframe.contentWindow.scrollTo(0, 0);
            }
            return;
          }
          iframe.contentWindow.location.hash = hash;
        } catch (err) {
          // Ignore cross-context issues.
        }
      }

      function loadTarget(target) {
        var parsed = splitTarget(target);
        if (!parsed.target) return false;
        if (!isAllowedTarget(parsed.target)) return false;

        if (currentLink) currentLink.removeAttribute('aria-current');
        currentLink = allowedTargets[parsed.target];
        currentLink.setAttribute('aria-current', 'location');
        if (canonicalizeTarget(iframe.getAttribute('src') || '') !== parsed.target) {
          iframe.setAttribute('src', parsed.target);
        }
        return true;
      }

      function loadFromHash() {
        var target = parseHashTarget(window.location.hash);
        if (!target || !loadTarget(target)) return false;
        setShellHash(target, true);
        return true;
      }

      function relativeTargetFromIframeLocation() {
        try {
          var frameUrl = new URL(iframe.contentWindow.location.href, window.location.href);
          var shellUrl = new URL(window.location.href);
          var baseDir = shellUrl.pathname.replace(/[^/]*$/, '/');
          var relPath = frameUrl.pathname;
          if (relPath.indexOf(baseDir) === 0) {
            relPath = relPath.slice(baseDir.length);
          } else if (relPath.charAt(0) === '/') {
            relPath = relPath.slice(1);
          }
          var candidate = canonicalizeTarget(relPath + (frameUrl.search || '') + (frameUrl.hash || ''));
          return isAllowedTarget(candidate) ? candidate : '';
        } catch (err) {
          var fallback = canonicalizeTarget(iframe.getAttribute('src') || '');
          return isAllowedTarget(fallback) ? fallback : '';
        }
      }

      navLinks.forEach(function (link) {
        link.addEventListener('click', function (event) {
          event.preventDefault();
          var href = canonicalizeTarget(link.getAttribute('href') || '');
          if (!href) return;
          if (!loadTarget(href)) return;
          setShellHash(href, false);
          if (typeof window.__FAR_CLOSE_DRAWER === 'function') window.__FAR_CLOSE_DRAWER();
        });
      });

      window.__FAR_NAVIGATE = function (target) {
        var href = canonicalizeTarget(target);
        if (!href || !loadTarget(href)) return false;
        setShellHash(href, false);
        return true;
      };

      window.addEventListener('hashchange', function () {
        loadFromHash();
      });

      iframe.addEventListener('load', function () {
        var target = relativeTargetFromIframeLocation();
        if (target) setShellHash(target, true);
      });

      if (!loadFromHash()) {
        var initial = canonicalizeTarget(iframe.getAttribute('src') || '');
        if (initial && loadTarget(initial)) {
          setShellHash(initial, true);
        }
      }
    }());
  </script>
${SHELL_SEARCH_SCRIPT}
</body>
</html>`;
}
