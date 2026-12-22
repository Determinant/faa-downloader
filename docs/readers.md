# FAR and AIM readers

The [monthly jobs](update-cycles.md#monthly-readers) check source fingerprints. The commands below build individual sites locally.

## FAR PWA

`npm run build:far` fetches the current eCFR XML for Title 14, filters it to the configured volumes and parts, and generates a split FAR site under dist/far/. The default Title 14, Chapter I build also includes the two Title 49 additions in ASA's standard FAR/AIM: **NTSB Part 830** (accident/incident notification and reporting) and **TSA Part 1552** (flight-training security).

These appear with their agency and Title 49 citation in navigation, page headings, and search results. They use the same full-text search and offline caching as FAA parts. Each supplemental source has its own displayed date. Current eCFR builds resolve Title 49's latest available date separately from Title 14, while an explicit `--date` applies to both titles unless `--supplement-date` overrides the Title 49 date. Annual builds fetch the same `--year` for all sources and retain Title 49's October edition date. FAA `--vols` filtering does not exclude the Title 49 supplements.

The shared paragraph parser handles eCFR and annual CFR formatting. It recognizes formatted terms in definition lists, compound labels such as `(a)(1)`, and italicized subclauses below capital letters. The rendered tree uses those labels and levels directly. Footnotes, tables, and intervening prose stay in source order.

Run `node tools/audit-far-paragraphs.mjs dist/far` after a default eCFR build to check the rendered sections against the retained Title 14 and Title 49 XML. Inspect any numbering gaps in the report against the source.

Before publishing parser or renderer changes, follow the [FAR regression checks](far-regression.md), including a comparison against the previous generator using the same source snapshot.

### Local build files

- index.html, the PWA shell and entry point
- far-parts/, with HTML part pages and retained generations for existing links
- vendor/, locally bundled TreeView assets, B612 fonts, and the font license
- manifest.webmanifest, icons, and service-worker.js
- normalized and combined XML build intermediates
- sources/ntsb-830.xml and sources/tsa-1552.xml, retained for local rebuilds

The FAR reader uses ZLayer's B612 typeface and opens in light mode by default. Choose **Light** or **Dark** in the top bar to update the reader and navigation without losing your place. FAR remembers this preference separately from ZLayer when browser storage is available. Direct part links also have the appearance controls. The service worker caches the fonts for offline reading.

The reader and contents show the citation above the title when a part, subpart, or appendix heading starts with a recognized identifier. The display omits repeated labels and uses a line break for the structural separator. Ranges, section subjects, and punctuation within titles and paragraphs retain their original text. Search indexes the complete headings.

On phones and small tablets, open the menu at the top right for the table of contents and search. **Sources and scope** at the bottom of the sidebar lists the source dates and included parts. MiniSearch searches the embedded text locally without a search server or CDN.

### FAR publication and offline use

The primary site for the [FAR reader](https://far.zlayer.fly/) is `far.zlayer.fly`. Use the existing builder with a fresh release directory.

~~~bash
npm run build:far -- --release-dir=dist/far-site
~~~

Serve the **contents of `dist/far-site/`** at the site root. Each part has one HTML file with stable links for navigation, search and bookmarks. The XML, source archives and local build history stay in `dist/far/`. Audit the release with `node tools/audit-far-paragraphs.mjs dist/far-site dist/far`. Choose a fresh directory for each subsequent release.

The default eCFR build takes the referenced GIFs from the [GovInfo Title 14 graphics archive](https://www.govinfo.gov/bulkdata/ECFR/title-14). The service worker caches them with the shell, part pages, embedded search index, fonts, icons and scripts. Test on localhost or HTTPS. Allow the initial install to finish online, then disconnect, reopen the root, search for a section and check a figure in Part 60. An installation on another origin needs a fresh install on the new site.

FAR and AIM have separate origins and manifest IDs. If you installed either reader from the chart host, open its new site while online and install it there. Check offline access before removing your old installation. The FAR reader recognizes section bookmarks that include an older build's generation and timestamp.

### FAR source options

Forward options to `build-far.ts` after `--`.

~~~bash
npm run build:far -- --source=ecfr --vols=1,2,3
npm run build:far -- --source=annual --year=2025
npm run build:far -- --source-xml=combined-ecfr.xml --ntsb-xml=ntsb-830.xml --tsa-xml=tsa-1552.xml --date=2026-04-30
npm run build:far -- --source-xml=combined-ecfr.xml --no-supplements
~~~

The builder accepts these options.

~~~text
--source=ecfr|annual
--date=YYYY-MM-DD
--supplement-date=YYYY-MM-DD
--year=YYYY
--vols=1,2,3
--title=14
--chapter=I
--source-xml=FILE
--graphics-zip=FILE
--ntsb-xml=FILE
--tsa-xml=FILE
--no-supplements
--combined=FILE
--far=FILE
--html=FILE
--xsl=FILE
--parts-dir=DIR
--release-dir=NEW_DIRECTORY
--help / -h
~~~

The default XSLT template is cfr-ecfr.xsl at the repository root. It is a source asset used during the build, not generated output.

For a fully local FAR build, provide `--source-xml`, `--ntsb-xml`, and `--tsa-xml` in the selected source format (`ecfr` or `annual`). Add `--date` when the eCFR snapshot date is known. Reuse `dist/far/combined.xml`, `dist/far/sources/ntsb-830.xml` and `dist/far/sources/tsa-1552.xml` from a previous build. For snapshots with figures, the builder reads `dist/far/sources/ECFR-title14-graphics.zip` or the archive specified by `--graphics-zip`. Missing figures fail the build. Local rebuilds require no network access. Use `--no-supplements` for an intentional FAA-only build. Custom title/chapter builds omit these supplements automatically.

## AIM mirror

The primary site for the [AIM reader](https://aim.zlayer.fly/) is `aim.zlayer.fly`. Its aircraft and open manual distinguish it from FAR's aircraft and scales. Both apps use the same navy and ivory palette for their icons.

`npm run build:aim` downloads the FAA AIM HTML pages and same-site assets into dist/aim/. It rewrites local links so the mirror can be browsed from its index.html entry point, replaces the FAA-hosted search form with an offline full-text search of the downloaded manual, and adds install metadata, icons, and a service worker.

Each build applies the FAR reader's B612 typography, light and dark palettes, and navigation controls to the downloaded pages and local search. AIM starts in light mode and remembers its own **Light** or **Dark** setting when browser storage is available. On narrow screens, the menu opens the chapter list and search. The numbered chapter links are also on the home page.

The mirror keeps the FAA's paragraph anchors, list numbering, illustrations and external publication links. The service worker caches the complete manual, including the figures under `images/`, the reader stylesheet and the local fonts under `vendor/`. The reader does not request Google Fonts.

Nested paragraphs start collapsed. Use **+** or **−** beside an item, or **Expand** and **Collapse** above the list to change all its branches. Opening a paragraph from search expands its contents. Links to individual items open the enclosing branches. Printing includes the full text, and all lists remain readable with JavaScript disabled.

Type a paragraph number, topic or phrase to see matching passages in the sidebar. Press **Enter** to open the first match, or choose **×** to return to the chapter list. The magnifying glass opens a separate results page whose URL includes the query. Existing `search.html?query=…` bookmarks still work.

The sidebar loads the bundled MiniSearch library and index on the first search. Search also works when you open the files directly from disk. Service worker installation requires localhost or HTTPS.

### AIM download options

~~~bash
node --import=tsx download-aim.ts --help
~~~

Set the number of concurrent downloads with `--concurrency`.

~~~bash
npm run build:aim -- --concurrency=8
~~~

The `--clean` option replaces an existing mirror only after a successful staged
download. Each replacement leaves a hidden sibling backup for manual recovery.
The builder does not expire those backups.
