<?xml version="1.0" encoding="UTF-8"?>
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
  <xsl:output method="html" encoding="UTF-8" omit-xml-declaration="yes" indent="no"/>
  <xsl:strip-space elements="*"/>

  <xsl:template match="/">
    <html lang="en">
      <head>
        <meta charset="utf-8"/>
        <meta name="viewport" content="width=device-width, initial-scale=1"/>
        <title>FAR</title>
        <link rel="stylesheet" href="vendor/js-treeview.min.css"/>
        <script src="vendor/js-treeview.min.js"></script>
        <style>
          body { margin: 0; font: 400 1rem/1.65 var(--font-ui, system-ui, sans-serif); }
          #layout { display: flex; min-height: 100vh; }
          #sidebar { width: 320px; flex: none; border-right: 1px solid var(--rule); background: var(--surface-panel); padding: 1rem; overflow-y: auto; }
          #main { flex: 1; min-width: 0; padding: clamp(1rem, 3vw, 2.25rem) clamp(1rem, 4vw, 3.5rem) 4rem; }
          article { max-width: 54rem; margin: 0 auto; overflow-wrap: anywhere; color: var(--text-prose); }
          #meta { margin-bottom: 1rem; color: var(--text-secondary); }
          #toc, #toc ul { list-style: none; margin: 0; padding: 0; }
          #toc li { margin: 0.25rem 0; }
          a { color: var(--text-action); }
          #toc a { text-decoration: none; }
          #toc a:hover { text-decoration: underline; }
          .toc-part-title { font-weight: 700; }
          .toc-subpart-title { margin: 0.5rem 0 0 0.65rem; font-weight: 700; color: var(--text-secondary); }
          .toc-subjgrp-title { margin: 0.25rem 0 0 1.25rem; font-style: italic; color: var(--text-muted); }
          .toc-section { margin-left: 1.25rem; }
          .toc-subjgrp-section { margin-left: 1.85rem; }
          h1, h2, h3, h4, .section-title { color: var(--text-heading); line-height: 1.4; text-wrap: pretty; }
          h1 { margin: 0 0 1rem; font-size: clamp(1.25rem, 2.5vw, 1.65rem); }
          h2 { margin: 1.75rem 0 0.5rem; font-size: 1.25rem; color: var(--text-emphasis); }
          h3 { margin: 1rem 0 0.4rem; font-size: 1.1rem; }
          h4 { margin: 0.5rem 0; font-size: 1rem; }
          article .heading-ref { display: block; }
          article .heading-name { margin-top: 0.25rem; }
          .heading-detail { display: inline-block; margin-left: 0.65em; padding-left: 0.65em; border-left: 1px solid var(--border-subtle); }
          h1 .heading-name { text-wrap: balance; }
          .authority { margin: 0.45rem 0; font-size: 0.875rem; color: var(--text-muted); }
          .authority .label { color: var(--text-secondary); font-weight: 700; }
          .section { margin-top: 1.25rem; padding-top: 1.25rem; border-top: 1px solid var(--rule); }
          .section-title { margin-bottom: 0.75rem; font-size: 1.125rem; font-weight: 700; }
          .section:target { border-color: var(--border-control); }
          .section:target > .section-title { color: var(--text-emphasis); }
          .p { margin: 0.6rem 0; }
          .note, .appendix { margin: 1rem 0; padding: 0.75rem 1rem; background: var(--surface-panel); border-radius: 8px; }
          .note { border-left: 3px solid var(--border-control); }
          .note .p { margin: 0.25rem 0; }
          .appendix { border: 1px solid var(--rule); }
          .x-small { font-size: 0.8125rem; color: var(--text-muted); }
          .extract { margin: 0.75rem 0 0.75rem 1rem; padding-left: 0.85rem; border-left: 2px solid var(--border-subtle); }
          .math { margin: 0.5rem 0; text-align: center; }
          .cfr-table-wrap { max-width: 100%; overflow-x: auto; margin: 0.85rem 0; }
          table { border-collapse: collapse; width: 100%; font-size: 0.9rem; line-height: 1.5; overflow-wrap: normal; }
          caption { text-align: left; font-weight: 700; margin-bottom: 0.4rem; }
          th, td { border: 1px solid var(--border-subtle); padding: 0.4rem 0.6rem; vertical-align: top; }
          th { background: var(--surface-control); font-weight: 700; }
          tbody tr:nth-child(even) { background: var(--surface-panel); }
          img { max-width: 100%; height: auto; display: block; margin: 0.65rem 0; background: white; }
          .reg-tree-wrap { margin: 0.5rem 0 1rem; }
          .reg-tree-wrap:not(:has(.tree-child-leaves)) .reg-tree-toolbar { display: none; }
          .reg-tree-view {
            --tree-gutter: 2rem;
            --tree-arm: 0.75rem;
            --tree-offset: calc(var(--tree-arm) + var(--tree-gutter));
            --tree-line: 1px solid var(--border-subtle);
            padding-left: calc(var(--tree-offset) + 0.2rem);
          }
          :root[data-theme="dark"] .reg-tree-view { --tree-line: 1px solid var(--border-control); }
          .section:not(:has(.tree-child-leaves)) .reg-tree-view { --tree-gutter: 0.35rem; }
          .reg-tree-view .hidden { display: none !important; visibility: hidden; }
          .reg-tree-view .tree-child-leaves { margin-left: 0; padding-left: 2.25rem; }
          /* Join at the center of the first line. Padding keeps adjacent vertical segments connected. */
          .reg-tree-view .tree-leaf {
            --row-gap: 0.55rem;
            --join: calc(var(--row-gap) + 0.825rem);
            position: relative; display: flow-root; padding-top: var(--row-gap);
          }
          .reg-tree-view > .tree-leaf:first-child { --row-gap: 0rem; }
          .reg-tree-view .tree-leaf::before,
          .reg-tree-view .tree-leaf:not(:last-child)::after {
            content: ''; position: absolute; left: calc(-1 * var(--tree-offset));
            border-left: var(--tree-line); box-sizing: border-box; pointer-events: none;
          }
          .reg-tree-view .tree-leaf::before {
            top: 0; height: var(--join); width: calc(var(--tree-offset) - 0.35rem);
            border-bottom: var(--tree-line);
          }
          .reg-tree-view > .tree-leaf:first-child::before { border-left: 0; }
          .reg-tree-view > .tree-leaf:only-child::before { content: none; }
          .reg-tree-view .tree-leaf:has(> .tree-child-leaves)::before { width: var(--tree-arm); }
          /* Only siblings continue the vertical line past the elbow, including beside open subtrees. */
          .reg-tree-view .tree-leaf:not(:last-child)::after { top: var(--join); bottom: 0; }
          .reg-tree-view .tree-leaf-content { position: relative; }
          .reg-tree-view .tree-leaf .tree-expando {
            display: grid; place-items: center; left: calc(-1 * var(--tree-gutter)); top: 0.1rem; float: none;
          }
          .reg-tree-view .tree-leaf .tree-leaf-text { float: none; margin: 0; cursor: text; color: var(--text-prose); }
          .reg-tree-view .tree-expando:not(.hidden) + .tree-leaf-text { cursor: pointer; }
          /* TreeView expects the row text itself to receive the click. */
          .reg-tree-view .tree-leaf-text > * { pointer-events: none; }
          .reg-tree-view .reg-marker { color: var(--text-emphasis); font-weight: 700; }
          @media (max-width: 520px) {
            #main { padding: 16px max(14px, env(safe-area-inset-right)) calc(32px + env(safe-area-inset-bottom)) max(14px, env(safe-area-inset-left)); }
            .note, .appendix { padding: 0.6rem; }
            .reg-tree-view { --tree-gutter: 1.75rem; --tree-arm: 0.5rem; }
            .reg-tree-view .tree-child-leaves { padding-left: var(--tree-gutter); }
          }
        </style>
      </head>
      <body>
        <div id="layout">
          <aside id="sidebar">
            <div id="meta">
              <div class="meta-line">
                <strong>Title <xsl:value-of select="(/CFRDOC/FDSYS/CFRTITLE | /ROOT/FDSYS/CFRTITLE)[1]"/></strong>
                <xsl:if test="(/CFRDOC/FDSYS/TITLE | /ROOT/FDSYS/TITLE)[1]">
                  <xsl:text> — </xsl:text>
                  <xsl:value-of select="(/CFRDOC/FDSYS/TITLE | /ROOT/FDSYS/TITLE)[1]"/>
                </xsl:if>
              </div>
              <div class="meta-line">
                <xsl:text>Date: </xsl:text>
                <xsl:value-of select="(/CFRDOC/FDSYS/DATE | /ROOT/FDSYS/DATE)[1]"/>
              </div>
            </div>

            <ul id="toc">
              <xsl:apply-templates select="//PART" mode="toc"/>
            </ul>
          </aside>

          <main id="main">
            <xsl:apply-templates select="//PART" mode="content"/>
          </main>
        </div>

        <script>
          (function () {
            function normalizeText(value) {
              return (value || '').replace(/\s+/g, ' ').trim();
            }

            // Only normalized source paragraphs have levels. Re-parsing
            // display text here would turn rejected markers back into clauses.
            function paragraphLevel(node) {
              var match = node.className.match(/(?:^|\s)level-(\d+)(?:\s|$)/);
              return match ? Number(match[1]) : null;
            }

            function buildTreeData(paragraphNodes) {
              var roots = [];
              var stack = [];
              var usedNodes = [];
              var levelShift = 0;

              function appendItem(name, marker, level) {
                level = Math.max(1, Math.min(level, stack.length + 1));
                var item = {
                  name: name,
                  marker: marker,
                  text: normalizeText(name.slice(marker.length)),
                  level: level,
                  expanded: false,
                  children: []
                };
                stack.length = level - 1;
                var siblings = stack.length ? stack[stack.length - 1].children : roots;
                siblings.push(item);
                stack.push(item);
              }

              paragraphNodes.forEach(function (pNode, index) {
                var level = paragraphLevel(pNode);
                if (level === null) return;
                var rawText = normalizeText(pNode.textContent);
                if (!rawText) return;

                var term = pNode.getAttribute('data-definition-term');
                var markers = term ? [term] : (pNode.getAttribute('data-markers') || '').split(' ');
                var firstLevel = level - markers.length + 1;

                // Only opening prose can introduce a list. A continuation
                // between numbered clauses must not reparent later siblings.
                var lead = paragraphNodes[index - 1];
                if (!usedNodes.length &amp;&amp; !term &amp;&amp; lead &amp;&amp; lead.nextElementSibling === pNode) {
                  var intro = normalizeText(lead.textContent);
                  if (intro &amp;&amp; !/^\[[^\]]+\]$/.test(intro)) {
                    appendItem(intro, '', 1);
                    usedNodes.push({ paragraph: lead, markers: [''] });
                    levelShift = 2 - firstLevel;
                  }
                }

                // (a)(1) introduces both (a) and its first child. A later
                // (2) belongs beside (1), not under the preceding letter.
                markers.forEach(function (marker, offset) {
                  var name = offset === markers.length - 1 ? rawText : marker;
                  appendItem(name, marker, firstLevel + offset + levelShift);
                  rawText = normalizeText(rawText.slice(marker.length));
                });
                usedNodes.push({ paragraph: pNode, markers: markers });
              });

              return { nodes: roots, usedNodes: usedNodes };
            }

            function collectSectionParagraphGroups(section) {
              // Definition lists need separate blocks around intervening prose.
              // Preserve the existing numbered-tree grouping everywhere else:
              // a table or note must not detach subsequent clauses from a parent.
              if (!section.querySelector('[data-definition-term]')) {
                return [Array.prototype.filter.call(section.children, function (child) {
                  return child.classList.contains('p') &amp;&amp; !child.classList.contains('x-small');
                })];
              }
              var groups = [];
              var nodes = [];
              var lead = null;
              function flush() {
                if (nodes.length) groups.push(nodes);
                nodes = [];
              }
              Array.prototype.forEach.call(section.childNodes, function (child) {
                if (child.nodeType !== 1) return;
                var paragraph = child.classList.contains('p') &amp;&amp; !child.classList.contains('x-small');
                if (!paragraph) {
                  flush();
                  lead = null;
                } else if (paragraphLevel(child) === null) {
                  flush();
                  lead = child;
                } else {
                  if (!nodes.length &amp;&amp; lead &amp;&amp; !child.hasAttribute('data-definition-term')) nodes.push(lead);
                  lead = null;
                  nodes.push(child);
                }
              });
              flush();
              return groups;
            }

            function sectionMeta(section) {
              var titleNode = section.querySelector('.section-title');
              var heading = normalizeText(titleNode ? titleNode.textContent : '');
              var match = heading.match(/^(§?\s*[0-9A-Za-z.\-]+)\s+(.*)$/);
              if (!match) {
                return { section_no: heading, subject: '' };
              }
              return { section_no: match[1], subject: normalizeText(match[2]) };
            }

            // A label may span inline elements such as an italic digit. Move the
            // original nodes so italics, footnote numbers and images survive.
            function takeMarker(paragraph, marker) {
              var label = document.createElement('span');
              label.className = 'reg-marker';
              var first = paragraph.firstChild;
              if (first.nodeType === 3 &amp;&amp; first.data.trimStart().startsWith(marker)) {
                label.textContent = marker;
                first.data = first.data.trimStart().slice(marker.length);
                return label;
              }
              var remaining = marker.replace(/\s/g, '').length;
              var texts = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
              for (var node = texts.nextNode(); node; node = texts.nextNode()) {
                for (var i = 0; i &lt; node.length; i++) {
                  if (/\s/.test(node.data[i])) continue;
                  remaining--;
                  if (remaining > 0) continue;
                  var range = document.createRange();
                  range.setStart(paragraph, 0);
                  range.setEnd(node, i + 1);
                  label.appendChild(range.extractContents());
                  return label;
                }
              }
            }

            function renderTreeForParagraphs(section, index, allParagraphs) {
              var treeBuilt = buildTreeData(allParagraphs);
              var treeData = treeBuilt.nodes;
              var usedNodes = treeBuilt.usedNodes;
              if (treeData.length === 0 || usedNodes.length === 0) return;

              var treeId = 'reg-tree-' + index;
              var meta = sectionMeta(section);
              var treeJson = {
                id: treeId,
                section_no: meta.section_no,
                subject: meta.subject,
                nodes: treeData
              };

              if (!window.__FAR_TREE_JSON) window.__FAR_TREE_JSON = [];
              window.__FAR_TREE_JSON.push(treeJson);

              var wrapper = document.createElement('div');
              wrapper.className = 'reg-tree-wrap';
              wrapper.setAttribute('data-reg-tree-id', treeId);

              var toolbar = document.createElement('div');
              toolbar.className = 'reg-tree-toolbar';

              var expandBtn = document.createElement('button');
              expandBtn.className = 'reg-tree-btn';
              expandBtn.type = 'button';
              expandBtn.textContent = 'Expand';

              var collapseBtn = document.createElement('button');
              collapseBtn.className = 'reg-tree-btn';
              collapseBtn.type = 'button';
              collapseBtn.textContent = 'Collapse';

              toolbar.appendChild(expandBtn);
              toolbar.appendChild(collapseBtn);
              wrapper.appendChild(toolbar);

              var treeHost = document.createElement('div');
              treeHost.className = 'reg-tree-view';
              treeHost.id = treeId;
              wrapper.appendChild(treeHost);

              section.insertBefore(wrapper, usedNodes[0].paragraph);
              var tree = new TreeView(treeData, treeId);

              // TreeView emits leaves in source order. Keep intervening
              // tables, notes and continuation prose at their original break,
              // before the next clause, without making them tree parents.
              var leaves = treeHost.querySelectorAll('.tree-leaf');
              var leafIndex = 0;
              usedNodes.forEach(function (entry, index) {
                var paragraph = entry.paragraph;
                var next = usedNodes[index + 1];
                var leaf = leaves[leafIndex + entry.markers.length - 1];
                var children = leaf.children[1] || null;
                while (next &amp;&amp; paragraph.nextSibling &amp;&amp; paragraph.nextSibling !== next.paragraph) {
                  leaf.insertBefore(paragraph.nextSibling, children);
                }
                paragraph.remove();
                var text;
                entry.markers.forEach(function (marker) {
                  text = leaves[leafIndex++].querySelector('.tree-leaf-text');
                  text.replaceChildren();
                  if (marker) text.appendChild(takeMarker(paragraph, marker));
                });
                while (paragraph.firstChild) text.appendChild(paragraph.firstChild);
              });

              tree.collapseAll();

              expandBtn.addEventListener('click', function () {
                tree.expandAll();
              });
              collapseBtn.addEventListener('click', function () {
                tree.collapseAll();
              });
            }

            function renderTreeForSection(section, index) {
              var groups = collectSectionParagraphGroups(section);
              groups.forEach(function (paragraphs, groupIndex) {
                renderTreeForParagraphs(section, index + '-' + (groupIndex + 1), paragraphs);
              });
            }

            function initRegTrees() {
              if (typeof TreeView !== 'function') return;
              var sections = document.querySelectorAll('section.section');
              Array.prototype.forEach.call(sections, function (section, idx) {
                renderTreeForSection(section, idx + 1);
              });
            }

            if (document.readyState === 'loading') {
              document.addEventListener('DOMContentLoaded', initRegTrees);
            } else {
              initRegTrees();
            }
          }());
        </script>
      </body>
    </html>
  </xsl:template>

  <xsl:template name="seq-id">
    <xsl:param name="sect"/>
    <xsl:value-of select="translate(normalize-space($sect), '§ &#x2009;', '')"/>
  </xsl:template>

  <!-- The citation is often present in both EAR and HD. Keep the source
       string intact and let the displayed citation come from HD when possible. -->
  <xsl:template name="labelled-heading">
    <xsl:variable name="ear" select="normalize-space(EAR)"/>
    <xsl:variable name="hd" select="normalize-space(HD)"/>
    <xsl:variable name="prefix" select="normalize-space(substring-before($hd, '—'))"/>
    <xsl:variable name="label">
      <xsl:choose>
        <xsl:when test="self::PART and (starts-with($ear, 'Pt. ') or starts-with($ear, 'Part '))">PART <xsl:value-of select="substring-after($ear, ' ')"/></xsl:when>
        <xsl:otherwise><xsl:value-of select="$ear"/></xsl:otherwise>
      </xsl:choose>
    </xsl:variable>
    <xsl:variable name="subpart" select="substring-after($prefix, 'Subpart ')"/>
    <xsl:variable name="split" select="string($prefix) and normalize-space(substring-after($hd, '—')) and
      ($prefix = $label or (self::PART and translate($prefix, 'part', 'PART') = $label) or
       (self::SUBPART and starts-with($prefix, 'Subpart ') and $subpart and
       not(translate($subpart, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', ''))))"/>
    <xsl:variable name="duplicate" select="$hd = $ear or $hd = $label or $hd = concat($label, ' [Reserved]') or
      (starts-with($ear, 'Appendixes ') and translate($hd, '— ', '-') = concat(translate($ear, ' ', ''), '[Reserved]'))"/>
    <xsl:choose>
      <xsl:when test="not($hd) and not(@AGENCY)"><xsl:value-of select="$ear"/></xsl:when>
      <xsl:when test="self::SUBPART and not($split)"><xsl:value-of select="$hd"/></xsl:when>
      <xsl:when test="$duplicate and not(@AGENCY)">
        <span hidden="hidden"><xsl:value-of select="$ear"/><xsl:text> — </xsl:text></span>
        <xsl:value-of select="$hd"/>
      </xsl:when>
      <xsl:otherwise>
        <span class="heading-ref">
          <xsl:if test="@AGENCY">
            <span class="heading-agency"><xsl:value-of select="@AGENCY"/></span>
            <xsl:text> </xsl:text><span hidden="hidden"><xsl:text>— </xsl:text></span>
            <xsl:value-of select="@CFR-TITLE"/><xsl:text> CFR </xsl:text>
          </xsl:if>
          <xsl:if test="not(self::SUBPART)">
            <span>
              <xsl:if test="$split or $duplicate"><xsl:attribute name="hidden">hidden</xsl:attribute></xsl:if>
              <xsl:value-of select="$ear"/>
            </span>
            <xsl:if test="$hd"><span hidden="hidden"><xsl:text> — </xsl:text></span></xsl:if>
          </xsl:if>
          <xsl:if test="$split">
            <xsl:value-of select="substring-before($hd, '—')"/>
            <span class="heading-break">—</span>
          </xsl:if>
        </span>
        <span class="heading-name">
          <xsl:choose>
            <xsl:when test="$split"><xsl:value-of select="substring-after($hd, '—')"/></xsl:when>
            <xsl:otherwise><xsl:value-of select="$hd"/></xsl:otherwise>
          </xsl:choose>
        </span>
      </xsl:otherwise>
    </xsl:choose>
  </xsl:template>

  <xsl:template match="PART" mode="toc">
    <li>
      <div class="toc-part-title"><xsl:call-template name="labelled-heading"/></div>
      <ul>
        <xsl:apply-templates select="CONTENTS" mode="toc"/>
      </ul>
    </li>
  </xsl:template>

  <xsl:template match="CONTENTS" mode="toc">
    <xsl:for-each select="SECTNO">
      <li class="toc-section">
        <a>
          <xsl:attribute name="href">
            <xsl:text>#seqnum</xsl:text>
            <xsl:call-template name="seq-id">
              <xsl:with-param name="sect" select="."/>
            </xsl:call-template>
          </xsl:attribute>
          <xsl:value-of select="normalize-space(.)"/>
          <xsl:if test="normalize-space(following-sibling::SUBJECT[1])">
            <xsl:text> </xsl:text>
            <xsl:value-of select="normalize-space(following-sibling::SUBJECT[1])"/>
          </xsl:if>
        </a>
      </li>
    </xsl:for-each>

    <xsl:for-each select="SUBPART">
      <li class="toc-subpart-title"><xsl:call-template name="labelled-heading"/></li>
      <xsl:for-each select="SECTNO">
        <li class="toc-section">
          <a>
            <xsl:attribute name="href">
              <xsl:text>#seqnum</xsl:text>
              <xsl:call-template name="seq-id">
                <xsl:with-param name="sect" select="."/>
              </xsl:call-template>
            </xsl:attribute>
            <xsl:value-of select="normalize-space(.)"/>
            <xsl:if test="normalize-space(following-sibling::SUBJECT[1])">
              <xsl:text> </xsl:text>
              <xsl:value-of select="normalize-space(following-sibling::SUBJECT[1])"/>
            </xsl:if>
          </a>
        </li>
      </xsl:for-each>

      <xsl:for-each select="SUBJGRP">
        <li class="toc-subjgrp-title">
          <xsl:value-of select="normalize-space(HD)"/>
        </li>
        <xsl:for-each select="SECTNO">
          <li class="toc-subjgrp-section">
            <a>
              <xsl:attribute name="href">
                <xsl:text>#seqnum</xsl:text>
                <xsl:call-template name="seq-id">
                  <xsl:with-param name="sect" select="."/>
                </xsl:call-template>
              </xsl:attribute>
              <xsl:value-of select="normalize-space(.)"/>
              <xsl:if test="normalize-space(following-sibling::SUBJECT[1])">
                <xsl:text> </xsl:text>
                <xsl:value-of select="normalize-space(following-sibling::SUBJECT[1])"/>
              </xsl:if>
            </a>
          </li>
        </xsl:for-each>
      </xsl:for-each>
    </xsl:for-each>
  </xsl:template>

  <xsl:template match="PART" mode="content">
    <article>
      <h1><xsl:call-template name="labelled-heading"/></h1>
      <xsl:if test="@SOURCE-DESCRIPTION">
        <div class="authority"><xsl:value-of select="@SOURCE-DESCRIPTION"/></div>
      </xsl:if>

      <xsl:apply-templates select="AUTH | SOURCE | EDNOTE | EFFDNOT | NOTE | APPRO" mode="content"/>
      <xsl:apply-templates select="SUBPART | SUBJGRP | SECTION | APPENDIX" mode="content"/>
    </article>
  </xsl:template>

  <xsl:template match="AUTH | SOURCE" mode="content">
    <div class="authority">
      <span class="label">
        <xsl:value-of select="normalize-space(HD)"/>
      </span>
      <xsl:text> </xsl:text>
      <xsl:for-each select="P">
        <xsl:if test="position() &gt; 1">
          <xsl:text> </xsl:text>
        </xsl:if>
        <xsl:value-of select="normalize-space(.)"/>
      </xsl:for-each>
    </div>
  </xsl:template>

  <xsl:template match="SUBPART" mode="content">
    <section>
      <h2><xsl:call-template name="labelled-heading"/></h2>
      <xsl:apply-templates select="AUTH | SOURCE | EDNOTE | EFFDNOT | NOTE | APPRO | SUBJGRP | SECTION | APPENDIX" mode="content"/>
    </section>
  </xsl:template>

  <xsl:template match="SUBJGRP" mode="content">
    <section>
      <h3><xsl:value-of select="normalize-space(HD)"/></h3>
      <xsl:apply-templates select="SECTION | APPENDIX" mode="content"/>
    </section>
  </xsl:template>

  <xsl:template match="SECTION" mode="content">
    <xsl:variable name="sectno" select="normalize-space(SECTNO)"/>
    <xsl:variable name="subject" select="normalize-space(SUBJECT)"/>
    <section class="section">
      <xsl:attribute name="id">
        <xsl:text>seqnum</xsl:text>
        <xsl:call-template name="seq-id">
          <xsl:with-param name="sect" select="$sectno"/>
        </xsl:call-template>
      </xsl:attribute>
      <div class="section-title">
        <xsl:value-of select="$sectno"/>
        <xsl:if test="$subject != ''">
          <xsl:text> </xsl:text>
          <xsl:value-of select="$subject"/>
        </xsl:if>
      </div>
      <xsl:apply-templates select="node()[not(self::SECTNO or self::SUBJECT)]" mode="content"/>
    </section>
  </xsl:template>

  <xsl:template match="P | P2 | FP | FP-1 | FP-2 | FP-DASH | FP1-2 | PSPACE" mode="content">
    <p class="p">
      <xsl:if test="@DEFINITION-TERM">
        <xsl:attribute name="data-definition-term"><xsl:value-of select="@DEFINITION-TERM"/></xsl:attribute>
      </xsl:if>
      <xsl:if test="@MARKERS">
        <xsl:attribute name="data-markers"><xsl:value-of select="@MARKERS"/></xsl:attribute>
      </xsl:if>
      <xsl:if test="@LEVEL">
        <xsl:attribute name="class">
          <xsl:text>p level-</xsl:text>
          <xsl:value-of select="@LEVEL"/>
        </xsl:attribute>
      </xsl:if>
      <xsl:apply-templates mode="content"/>
    </p>
  </xsl:template>

  <xsl:template match="NOTE | EDNOTE | EFFDNOT | APPRO | FTNT" mode="content">
    <div class="note">
      <div class="x-small"><strong><xsl:value-of select="normalize-space(HED)"/></strong></div>
      <xsl:apply-templates select="node()[not(self::HED)]" mode="content"/>
    </div>
  </xsl:template>

  <xsl:template match="APPENDIX" mode="content">
    <section class="appendix">
      <h4><xsl:call-template name="labelled-heading"/></h4>
      <xsl:apply-templates select="node()[not(self::EAR or self::HD)]" mode="content"/>
    </section>
  </xsl:template>

  <xsl:template match="XREF" mode="content">
    <p class="p x-small">
      <xsl:value-of select="normalize-space(.)"/>
    </p>
  </xsl:template>

  <xsl:template match="CITA | SECAUTH" mode="content">
    <p class="p x-small">
      <xsl:apply-templates mode="content"/>
    </p>
  </xsl:template>

  <xsl:template match="EXTRACT" mode="content">
    <div class="extract">
      <xsl:apply-templates mode="content"/>
    </div>
  </xsl:template>

  <xsl:template match="MATH" mode="content">
    <div class="math">
      <xsl:apply-templates mode="content"/>
    </div>
  </xsl:template>

  <xsl:template match="HD1" mode="content">
    <!-- Only split recognized appendix references. A dash in a term or in
         the title itself remains part of the name, even after a figure ID. -->
    <xsl:variable name="ref" select="normalize-space(substring-before(., '—'))"/>
    <xsl:variable name="id" select="substring-after($ref, ' ')"/>
    <xsl:variable name="title" select="substring-after(., '—')"/>
    <xsl:variable name="attachment" select="starts-with($ref, 'Attachment ') and
      number(substring-before($id, ' to Appendix ')) and number(substring-after($id, ' to Part '))"/>
    <xsl:variable name="table" select="starts-with($ref, 'Table ') and number($id)"/>
    <xsl:variable name="section" select="starts-with($ref, 'Section ') and $id and not(translate($id, 'IVXLCDM', ''))"/>
    <xsl:variable name="figure" select="normalize-space(substring-before($title, '—'))"/>
    <xsl:variable name="hasFigure" select="$attachment and starts-with($figure, 'Figure ') and
      not(translate(substring-after($figure, 'Figure '), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', '')) and
      normalize-space(substring-after($title, '—'))"/>
    <h2>
      <xsl:choose>
        <xsl:when test="not(*) and normalize-space($title) and ($attachment or $table or $section)">
          <span class="heading-ref">
            <xsl:value-of select="substring-before(., '—')"/><span class="heading-break">—</span>
            <xsl:if test="$hasFigure">
              <span class="heading-detail"><xsl:value-of select="substring-before($title, '—')"/></span>
              <span class="heading-break">—</span>
            </xsl:if>
          </span>
          <span class="heading-name">
            <xsl:choose>
              <xsl:when test="$hasFigure"><xsl:value-of select="substring-after($title, '—')"/></xsl:when>
              <xsl:otherwise><xsl:value-of select="$title"/></xsl:otherwise>
            </xsl:choose>
          </span>
        </xsl:when>
        <xsl:otherwise><xsl:apply-templates mode="content"/></xsl:otherwise>
      </xsl:choose>
    </h2>
  </xsl:template>

  <xsl:template match="HD2" mode="content">
    <h3><xsl:apply-templates mode="content"/></h3>
  </xsl:template>

  <xsl:template match="HD3" mode="content">
    <h4><xsl:apply-templates mode="content"/></h4>
  </xsl:template>

  <xsl:template match="TABLE" mode="content">
    <div class="cfr-table-wrap">
      <table>
        <xsl:copy-of select="@*"/>
        <xsl:apply-templates mode="content"/>
      </table>
    </div>
  </xsl:template>

  <xsl:template match="DIV | THEAD | TBODY | TFOOT | TR | TH | TD | CAPTION" mode="content">
    <xsl:element name="{translate(name(), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz')}">
      <xsl:copy-of select="@*"/>
      <xsl:apply-templates mode="content"/>
    </xsl:element>
  </xsl:template>

  <xsl:template match="br" mode="content">
    <br/>
  </xsl:template>

  <xsl:template match="img" mode="content">
    <img>
      <xsl:attribute name="src">
        <xsl:choose>
          <xsl:when test="starts-with(@src, '/graphics/')">
            <xsl:text>https://www.ecfr.gov</xsl:text>
            <xsl:value-of select="@src"/>
          </xsl:when>
          <xsl:otherwise>
            <xsl:value-of select="@src"/>
          </xsl:otherwise>
        </xsl:choose>
      </xsl:attribute>
      <xsl:attribute name="alt"></xsl:attribute>
    </img>
  </xsl:template>

  <xsl:template match="I | em | E[@T='03']" mode="content">
    <em><xsl:apply-templates mode="content"/></em>
  </xsl:template>

  <xsl:template match="B | strong" mode="content">
    <strong><xsl:apply-templates mode="content"/></strong>
  </xsl:template>

  <xsl:template match="SUP | sup | SU" mode="content">
    <sup><xsl:apply-templates mode="content"/></sup>
  </xsl:template>

  <xsl:template match="SUB | sub" mode="content">
    <sub><xsl:apply-templates mode="content"/></sub>
  </xsl:template>

  <xsl:template match="U" mode="content">
    <u><xsl:apply-templates mode="content"/></u>
  </xsl:template>

  <xsl:template match="E | FR" mode="content">
    <span>
      <xsl:apply-templates mode="content"/>
    </span>
  </xsl:template>

  <xsl:template match="text()" mode="content">
    <xsl:value-of select="."/>
  </xsl:template>

  <xsl:template match="*" mode="content">
    <xsl:apply-templates mode="content"/>
  </xsl:template>
</xsl:stylesheet>
