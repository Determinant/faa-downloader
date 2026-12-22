# FAA Downloader

FAA Downloader is a collection of build tools for creating local, offline-friendly copies of FAA reference material:

- FAR: a responsive, searchable PWA generated from Title 14 CFR plus NTSB and TSA pilot regulations in Title 49.
- AIM: a local mirror of the FAA Aeronautical Information Manual HTML site.
- Charts: a downloader and GDAL-based tiler for current FAA aeronautical charts,
  plus NASR navigation data, airspace, daily obstacles, a d-TPP procedure catalog, and Chart Supplement page indexes.

The generated data is intended for personal reference and offline use. It is not an official FAA publication and should not replace current FAA source material, notices, or operational requirements.

## What it builds

See [Update cycles and manual maintenance](docs/update-cycles.md) for the daily
checks, edition rules, source dates and products that need a separate release.

| Command | Product | Output |
| --- | --- | --- |
| npm run build:far | FAR PWA from the current eCFR snapshot | dist/far/ |
| npm run build:aim | Offline-capable AIM mirror | dist/aim/ |
| npm run build:charts | Charts, MBTiles, navigation, daily obstacles, historical filed routes, procedures, and Chart Supplement indexes | dist/charts/ |
| npm run build:history | Independent AQ history preparation and same-cycle navigation refresh | dist/route-history/ and matching nav directory |
| npm run build:obstacles | Independent daily DOF check | dist/charts/obstacles/ |
| npm run check:updates | Check sources for manual releases | dist/checks/ |
| npm run build:airspace | Independent Class B/C/D and special-use airspace check | dist/charts/airspace/ |
| npm run build:terrain | USGS elevation packages | dist/charts/terrain/ |
| npm run build:glide | Experimental landing areas and separately staged shared packages | dist/charts/glide/ and dist/glide-packages/charts/glide/ |

Run only the product you need, or build them into the shared dist/ directory.
`build:far` builds FAR only. `build:charts` includes the chart metadata and packaging
stages automatically; no follow-up build commands are needed.
It also writes `dist/charts/cycles.json` beside the dated directories, containing
`schemaVersion`, `generatedAt`, and a `cycles` array of ISO dates, newest first.
Only dates with a product pointer are listed. The `navCycles`, `tppCycles` and
`supplementCycles` arrays identify navigation, procedure and supplement dates.
The `rasterCycles` array lists the subset with raster manifests, so consumers can
skip raster requests for navigation/TPP-only change notices. It is derived from
published manifest files and refreshes when those files appear or disappear,
even if the dated directories stay the same. Older consumers can ignore it.
Run `npm run build:chart-cycles` to refresh just this index from existing output
without downloading or rendering charts. Publish it after the dated files.
Historical filed-route frequencies are packaged during the navigation stage.
Daily obstacles are published separately at `charts/obstacles/manifest.json`, with
their own source timestamp independent of the chart/NASR cycle.
Published B/C/D and SUA airspace likewise has its own source identity at
`charts/airspace/manifest.json`. Its separate `build:airspace` command checks for
changes independently of chart builds; see [airspace preparation and delivery](docs/airspace.md).

## Data sources

- FAR current snapshots: [eCFR](https://www.ecfr.gov/)
- FAR annual editions: [GovInfo CFR collection](https://www.govinfo.gov/app/collection/cfr)
- AIM: [FAA AIM HTML publication](https://www.faa.gov/air_traffic/publications/atpubs/aim_html/)
- Charts: [FAA Aeronautical Information Services](https://aeronav.faa.gov/)
- Airports/navigation: [FAA 28-day NASR Subscription](https://www.faa.gov/air_traffic/flight_info/aeronav/aero_data/NASR_Subscription/)
- Obstacles: [FAA Daily Digital Obstacle File](https://www.faa.gov/air_traffic/flight_info/aeronav/digital_products/dailydof/)
- Procedures: [FAA digital TPP](https://www.faa.gov/air_traffic/flight_info/aeronav/digital_products/dtpp/)
- Historical filed-route frequencies: [Aeronautic AQ](https://aq.aeronautic.ai/), from its public [SQLite snapshot](https://aeronautiql.s3.amazonaws.com/databases/routes.sqlite.zst)

The source date and scope are written into the generated FAR interface. Chart downloads are selected from the latest available FAA directory entries. A missing configured raster aborts discovery; a missing PDF volume produces a warning. A listed file that fails to download aborts the build.

FAA chart GeoTIFFs contain the entire printed sheet, including collars, legends, and
insets that are not part of the accurately georeferenced main chart. The chart builder
clips every configured VFR and IFR raster to a reviewed neatline before reprojection
and MBTiles generation. The sectional and TAC cutlines are adapted
from the MIT-licensed [N129BZ/chartmaker](https://github.com/N129BZ/chartmaker)
project, with local inset corrections for the Miami and Puerto Rico TACs.
All 49 CONUS IFR low/high frames are measured from the FAA 2026-09-03 GeoTIFFs.
They retain the printed black border while excluding the surrounding scale rulers;
insetting the mask inside that thick border creates geographic gaps between sheets.
IFR corners are joined in the FAA raster's Lambert projection so wide edges
follow the printed frame. See [chart seam verification](docs/chart-seams.md) for
source identities, reference checks and the remaining source gaps. Flyway neatlines were
measured against the FAA 2026-09-03 rasters. A new VFR or IFR raster intentionally
fails tiling until its cutline is reviewed and added.
See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for the retained license notice.

## Quick start

Requirements:

- Node.js 24 or newer (the packager uses built-in SQLite)
- npm
- unzip on PATH for safe archive validation and extraction
- zip on PATH for NASR and obstacle build test fixtures
- xsltproc on PATH for FAR generation
- GDAL CLI tools on PATH for chart tiling: gdalinfo, gdal_translate, gdalwarp, and gdaladdo
  (manifest-only refreshes also use gdalinfo to read archive bounds and zoom limits)
- Standalone terrain builds also use gdalbuildvrt and GDAL's GeoTIFF/ENVI drivers
- Standalone glide preparation also uses ogrinfo, ogr2ogr, gdal_rasterize, and GDAL's SQLite/GEOS support

Charts and glide share `lib/shared/gdal.ts`: bounded persistent Node workers call the
installed GDAL library through `koffi`, without Python or a bundled GDAL copy.
Matching library/tool versions preserve existing glide checkpoints. Discovery
is automatic; `GDAL_LIBRARY` can select a library explicitly, `GDAL_BACKEND=native`
requires it, and `GDAL_BACKEND=cli` selects the slower command-line fallback.

Install dependencies and run the checks:

~~~bash
npm ci
npm run check
npm test
~~~

Build a product:

~~~bash
npm run build:far      # FAR PWA
npm run build:aim      # AIM mirror
npm run build:charts   # Charts, MBTiles, navigation, daily obstacles, procedures, and CS indexes
npm run build:airspace # Independent FAA airspace check and preparation
~~~

On NixOS, the external command-line prerequisites can be provided with:

~~~bash
nix-shell -p libxslt gdal unzip zip
~~~

## Targeted rebuilds and maintenance

Use these when updating one stage. The standalone commands and `build:charts`
share the same builders; standalone stages require the inputs described below.
Paths are relative to `dist/` (or the selected `--output` root).

| Command | Inputs | Output and responsibility |
| --- | --- | --- |
| npm run build:nav | Downloads current NASR groups and AQ history, or uses explicit local sources | Publishes the complete cycle's `charts/<cycle>/nav/` bundle: map points, airways, preferred routes, SID/STAR sequences, and route history |
| npm run build:obstacles | Downloads the full FAA Daily DOF CSV ZIP, or uses `--source=FILE` | Publishes `charts/obstacles/manifest.json` and a compressed GeoJSON snapshot, independent of chart cycles |
| npm run build:airspace | Acquires complete FAA Class B/C/D and SUA with verified source editions, or uses `--source=SNAPSHOT.json` | Publishes immutable compressed volumes and `charts/airspace/manifest.json`, independently of chart cycles ([contract](docs/airspace.md)) |
| npm run build:terrain | Checks current USGS 3DEP GeoTIFF revisions and downloads changed files, or imports local GeoTIFFs | Publishes paired 2.45-arc-second maximum and interpolated-surface elevation packages plus source provenance at `charts/terrain/`; independent of chart cycles; run `--estimate` for uncompressed geometry ([details](docs/terrain.md)) |
| npm run build:glide | Automatically acquires CONUS elevation, cover, vegetation and mapped/FAA hazards; optional `--bbox` or `--sources` | Experimental connected landing areas: green ≥2,000 × 200 ft; purple targets 1,500 × 100 ft, down to 600 × 60 ft. See the [strategy and limits](docs/glide.md#current-strategy), [shape simplification](docs/glide.md#fit-and-displayed-area) and [resume caveat](docs/glide.md#source-identity-on-restart). |
| npm run build:glide-packages -- --input=dist/charts/glide/manifest.json --output=dist/glide-packaging-test | Repackages completed schema-8/9 polygons from any engine version; no source downloads or screening | Shared region archives, exact detail and numeric overview below 5 GB, staged separately for the future client integration; `--verify --output=ROOT` checks the completed release ([commands and format](docs/glide.md#repackage-a-completed-publication)) |
| npm run preview:glide | Reads completed glide checkpoints while a build runs | Local interactive map at http://127.0.0.1:4177/ with satellite/street backgrounds, tier filters, inspection, and GeoJSON export ([details](docs/glide.md#interactive-preview)) |
| npm run build:procedures | Downloads d-TPP XML or uses `--source-xml`; indexes any existing TPP PDFs | Publishes `charts/<cycle>/tpp/` with plate URLs and available PDF page targets; does not download the books |
| npm run build:supplements | Existing regional Chart Supplement PDFs plus cached/downloaded XML or `--source-xml` | Publishes `charts/<cycle>/cs/` airport page indexes; does not download the books |
| npm run build:chart-packages | Verified sheet MBTiles and their manifests in `mbtiles/<cycle>/` | Publishes delivery archives and offline region indexes in `charts/<cycle>/mbtiles/` |
| npm run build:chart-manifests | Existing sheet MBTiles, receipts, and source TIFFs | Verifies sheets and refreshes `mbtiles/<cycle>/chart-manifest.json`; also migrates legacy sheet and delivery layouts |
| npm run chart-cutlines | Reviewed chartmaker source and checked-in cutlines | Verifies or regenerates source coordinates during development |
| npm run check:chart-neatlines -- --sources=DIR | Reviewed September 3, 2026 IFR GeoTIFFs | Checks all 49 current IFR frames against source hashes, pixel coordinates and actual border ink |

`build:nav` owns the navigation data; `build:procedures` owns the plate catalog and
page indexes. Manifest maintenance can move legacy files and should run on local
build output before upload. See the migration instructions below.

The former `build` and `build:nasr` commands are now `build:far` and `build:nav`,
respectively. Update existing automation to use the explicit names.

Single-sheet tiling uses `npm run build:charts -- --tile=PATH` (the former
`tile:chart` alias). Use `build:aim` for AIM updates; the former `download-aim`
alias's create-only behavior is available through
`node --import=tsx download-aim.ts --output=dist/aim`.

## FAR PWA

npm run build:far fetches the current eCFR XML for Title 14, filters it to the configured volumes and parts, and generates a split FAR site under dist/far/. The default Title 14, Chapter I build also includes the two Title 49 additions in ASA's standard FAR/AIM: **NTSB Part 830** (accident/incident notification and reporting) and **TSA Part 1552** (flight-training security).

These appear with their agency and Title 49 citation in navigation, page headings, and search results. They use the same full-text search and offline caching as FAA parts. Each supplemental source has its own displayed date; current eCFR builds resolve Title 49's latest available date separately from Title 14, while an explicit `--date` applies to both titles. Annual builds fetch the same `--year` for all sources and retain Title 49's October edition date. FAA `--vols` filtering does not exclude the Title 49 supplements.

The shared paragraph parser handles eCFR and annual CFR formatting. It recognizes formatted terms in definition lists, compound labels such as `(a)(1)`, and italicized subclauses below capital letters. The rendered tree uses those labels and levels directly. Footnotes, tables, and intervening prose stay in source order.

Run `node tools/audit-far-paragraphs.mjs dist/far` after a default eCFR build to check the rendered sections against the retained Title 14 and Title 49 XML. Inspect any numbering gaps in the report against the source.

Before publishing parser or renderer changes, follow the [FAR regression checks](docs/far-regression.md), including a comparison against the previous generator using the same source snapshot.

The output includes:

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

The npm script accepts the same options as build-far.ts through npm argument forwarding:

~~~bash
npm run build:far -- --source=ecfr --vols=1,2,3
npm run build:far -- --source=annual --year=2025
npm run build:far -- --source-xml=combined-ecfr.xml --ntsb-xml=ntsb-830.xml --tsa-xml=tsa-1552.xml --date=2026-04-30
npm run build:far -- --source-xml=combined-ecfr.xml --no-supplements
~~~

Useful options:

~~~text
--source=ecfr|annual
--date=YYYY-MM-DD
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

npm run build:aim downloads the FAA AIM HTML pages and same-site assets into dist/aim/. It rewrites local links so the mirror can be browsed from its index.html entry point, replaces the FAA-hosted search form with an offline full-text search of the downloaded manual, and adds install metadata, icons, and a service worker.

Each build applies the FAR reader's B612 typography, light and dark palettes, and navigation controls to the downloaded pages and local search. AIM starts in light mode and remembers its own **Light** or **Dark** setting when browser storage is available. On narrow screens, the menu opens the chapter list and search. The numbered chapter links are also on the home page.

The mirror keeps the FAA's paragraph anchors, list numbering, illustrations and external publication links. The service worker caches the complete manual, including the figures under `images/`, the reader stylesheet and the local fonts under `vendor/`. The reader does not request Google Fonts.

Nested paragraphs start collapsed. Use **+** or **−** beside an item, or **Expand** and **Collapse** above the list to change all its branches. Opening a paragraph from search expands its contents. Links to individual items open the enclosing branches. Printing includes the full text, and all lists remain readable with JavaScript disabled.

Type a paragraph number, topic or phrase to see matching passages in the sidebar. Press **Enter** to open the first match, or choose **×** to return to the chapter list. The magnifying glass opens a separate results page whose URL includes the query. Existing `search.html?query=…` bookmarks still work.

The sidebar loads the bundled MiniSearch library and index on the first search. Search also works when you open the files directly from disk. Service worker installation requires localhost or HTTPS.

Options are available with:

~~~bash
node --import=tsx download-aim.ts --help
~~~

For example:

~~~bash
npm run build:aim -- --concurrency=8
~~~

The `--clean` option replaces an existing mirror only after a successful staged
download. Each replacement leaves a hidden sibling backup for manual recovery.
The builder does not expire those backups.

## FAA charts

npm run build:charts discovers the latest available FAA editions, downloads PDFs and ZIP archives, extracts the required GeoTIFFs, creates trimmed per-sheet WebP MBTiles, stitches spatial/zoom delivery packages, and builds the current NASR, geographic magnetic model, historical filed routes, d-TPP, Chart Supplement metadata, and daily obstacles. Airspace checking and preparation run separately with `npm run build:airspace`, so failures in either product do not block the other's build.

Scheduled builds use separate `npm run build:charts -- --product=NAME` jobs
for `nav`, `cs`, `tpp` and `raster`. History, airspace and obstacles run
independently. See [update cycles](docs/update-cycles.md) for publication,
monthly reader builds and manual products.

The obstacle stage checks the FAA's daily snapshot on every normal chart build,
reusing the downloaded ZIP only when its source ETag is unchanged. A daily run of
`build:charts` therefore refreshes obstacles without waiting for a chart cycle.
Use `npm run build:obstacles` to refresh only that dataset, or append
`-- --source=/path/to/DAILY_DOF_CSV.ZIP` for a fully local build.
See [Daily obstacles](docs/obstacles.md) for the schema and publication contract.

The selected PDF coverage includes all 25 TPP volumes: AK, EC1–EC3, NC1–NC3,
NE1–NE4, NW1, SC1–SC5, SE1–SE4, and SW1–SW4. It also includes all nine
Chart Supplements: AK, EC, NC, NE, NW, PAC, SC, SE, and SW. Pacific terminal
procedures are included in Chart Supplement Pacific. Downloads use fixed names in
`sources/<cycle>/tpp/` and `sources/<cycle>/cs/`. Published books use
`tpp-<volume>.<sha256>.pdf` and `cs-<region>.<sha256>.pdf` in the corresponding
`charts/<cycle>/` directories. Catalogs supply their exact relative URLs.

The configured raster footprint includes every FAA Sectional, all 34 Terminal Area
(TAC) sheets and 21 Flyway (FLY) sheets, and the main L01-L36 Low and H01-H12 High
conterminous U.S. IFR Enroute sheets: 162 independently trimmed rasters in total.
Low and High publish as separate `ifr-low` and `ifr-high` tile layers, both included
in offline region dependencies wherever they intersect the region. The 30 TAC archives
include paired terminal sheets for Anchorage/Fairbanks, Denver/Colorado Springs,
Seattle/Portland, and Tampa/Orlando. Flyways are extracted only where the FAA provides
a georeferenced FLY sheet. The unreferenced Anchorage Graphic and New York VFR
Planning Charts images are excluded, as are displaced insets within chart sheets.
Multi-raster products and antimeridian-crossing panels are split into independently
trimmed MBTiles where required.

The downloader and MBTiles renderer each use four concurrent workers by default.
Downloads stream to `.part` files, report progress, and resume after interruption when
the FAA server supports byte ranges. Tune network and rendering concurrency independently
when needed:

~~~bash
npm run build:charts -- --concurrency=8 --tile-concurrency=4
~~~

Successful full chart builds retain **two editions per product** by default.
Use `npm run build:charts -- --retain-cycles=3` to change the limit for both
navigation and charts. Raster delivery packages, intermediate sheet MBTiles,
source GeoTIFFs and ZIPs age out together using completed raster editions;
TPP and Chart Supplement catalogs use their own publication dates. Empty or
incomplete newer directories do not displace completed editions.

Navigation and chart/PDF cleanup runs after every full-build stage succeeds, before `cycles.json` is
regenerated. It follows the retained TPP and supplement catalogs, preserving exact
older PDF dependencies and their source PDFs, including Pacific supplement books
used by TPP. Consequently more than two dated directories can remain: 28-day
catalog revisions and 56-day raster/base-book editions are different products.
Prior PDF snapshots within the retained dates remain available for saved URLs.
Build planning excludes raster editions that will expire after the pending edition
succeeds; it does not delete those editions early. Abandoned locks are recovered
using their process owners. ZIP validators, obsolete supplement XML, and PDF page
indexes age out with their products and references.
Terrain, daily obstacles, and route-history source snapshots have independent
lifetimes and are unaffected by this cycle limit.

Full chart builds serialize through a build-root lock. Run standalone builders,
cleanup, and uploads separately from full builds. The scheduled jobs share
an external publication lock. This retention applies to the local output on the builder.
The separate operations uploader preserves older destination files, so it does
not enforce this limit on the published origin. Standalone builders and `clean:generated` do not run
the chart-cycle cleanup. Standalone `build:nav` applies the completed-edition rule
to navigation and its source cache after its own successful publication.

Commit changes before deploying the builder. Deploy the recorded commit from a clean
checkout or a `git archive` of that commit, and verify the installed files against
it. Do not deploy uncommitted working-tree changes.

Private deployment automation lives in an independently versioned, ignored
`ops/` checkout inside this repository. It is not a submodule and is not included
in application source exports. Run its checks separately with `npm --prefix ops run check`
and `npm --prefix ops test`; the application test command covers only the
application's `test/` directory. Installed-host details and deployment instructions
belong in that private checkout.

This repository is also the build and maintenance source for the chart artifacts
published at `https://charts.tedyin.com/charts/`. Downstream applications such as
ZLayer should consume those published artifacts together with explicit FAA edition and
build provenance rather than treating the site as an unrelated third-party source.

Chart output is organized by publication date; daily obstacles have a rolling snapshot:

Dated directories are not standalone copies of every product. On a 28-day change
notice, navigation and the TPP catalog advance while raster charts and regional
PDF books remain under their 56-day publication date. TPP and Chart Supplement
catalogs use relative URLs to those books; retain the directories they reference.
The current TPP change notice publishes as `tpp/tpp-cn.<sha256>.pdf`.
Changed procedure targets point into that notice instead of the older base book.
Raster consumers must select the newest available MBTiles manifest independently
of the navigation cycle, within the raster edition's validity interval;
`cycles.json` lists publication dates, not complete bundles, and `rasterCycles`
identifies dates with raster manifests.

~~~text
dist/
├── charts/
│   ├── cycles.json
│   ├── obstacles/
│   │   ├── obstacles-<sha256>.geojson.gz
│   │   └── manifest.json
│   ├── airspace/
│   │   ├── airspace-{class,sua}-<cell>.json.<sha256>.gz
│   │   └── manifest.json
│   ├── terrain/
│   │   ├── <sha256>.dem
│   │   ├── <sha256>.terrain
│   │   ├── <sha256>.terrain-sources.json
│   │   └── manifest.json
│   └── YYYY-MM-DD/
│       ├── mbtiles/
│       │   ├── <kind>-z<zoom>-r<depth>-<x>-<y>-<sha256>.mbtiles
│       │   └── manifest.json
│       ├── nav/
│       │   ├── <manifest-listed product files>
│       │   └── manifest.json
│       ├── cs/
│       │   ├── cs-*.<sha256>.pdf
│       │   └── catalog.json
│       └── tpp/
│           ├── tpp-*.<sha256>.pdf
│           ├── catalog.<sha256>.json
│           └── manifest.json
├── mbtiles/                         # local build cache; do not upload
│   └── YYYY-MM-DD/
│       ├── <sheet>.mbtiles
│       ├── <sheet>.mbtiles.build.json
│       ├── chart-packages-<output-id>.build.json
│       └── chart-manifest.json
├── sources/                         # local downloaded/extracted inputs; do not upload
│   └── YYYY-MM-DD/
│       ├── charts/
│       │   └── *.tif
│       ├── tpp/                     # source PDFs, d-TPP XML
│       ├── cs/                      # source PDFs
│       └── nav/
│           ├── *_CSV.zip
│           ├── CIFP_*.zip (or local FAACIFP18)
│           └── coverage.json
├── supplements/                     # local XML and index-build cache; do not upload
│   ├── afd_<edition>.xml
│   └── YYYY-MM-DD.build.json
├── pdf-indexes/                      # verified per-book page indexes; do not upload
│   └── <pdf-sha256>.{tpp,cs}.json     # plus .build.json receipts
├── route-history/                   # local AQ snapshot cache; do not upload
│   └── <etag-sha256>.sqlite.zst
├── obstacles/                       # local daily FAA ZIP cache; do not upload
│   └── <etag-sha256>.zip
├── airspace-cache/                  # local FAA source snapshots/receipts; do not upload
├── terrain-cache/                   # local USGS sources and batch receipts; do not upload
└── zips/                            # local source cache; do not upload
    └── YYYY-MM-DD/
        └── *.zip
~~~

Resolve navigation and TPP filenames through their manifests. Builders keep only the
current metadata generation in local output; PDF versions remain within the edition
retention window or while referenced by a retained catalog.
Run `npm run clean:generated` once to migrate and compact output from older builds;
it does not download source data.

Online builds revalidate dated PDFs, ZIPs (including NASR and CIFP), and Chart
Supplement XML with ETag or Last-Modified, so same-edition corrections are rebuilt.
Unchanged responses reuse local bytes. When FAA returns `200` despite a conditional
request, a matching strong ETag and full byte length let the downloader cancel the
redundant body and reuse the validated local file. Weak tags or matching dates alone
do not qualify. `checking` in the log means revalidation; `source unchanged` confirms
reuse. Files cached before HTTP validators were
recorded, or sources without validators, must be downloaded again to establish
their current contents. Interrupted transfers resume only against the same source
version. Failed downloads or invalid replacements retain the last good file and
fail the build. HTTP validators stay in local build/source caches, outside published
PDF directories. Explicit local-source builds remain offline.

Downloads report whether the bytes changed. Pure format validators reuse checks
only after verifying the cached file's SHA-256. Operational validation failures
(such as an unavailable tool or an I/O error) stop the build without replacing the
cache. An invalid cache also stays on disk until its replacement passes validation.

Warm chart runs verify extraction receipts and keep unchanged GeoTIFFs in place.
PDF page indexes are cached per book digest and parser version, independently of
the XML/catalog revision, so notice cycles can reuse base-book indexes. Existing
PDF snapshots are verified and reused without another copy. Procedure catalog
reuse requires the published catalog bytes to match their manifest identity.

Navigation receipts separate FAA projection inputs from daily route history;
unchanged NASR/CIFP data skips CSV parsing and projection even when history changes.
History and obstacles reuse verified compressed exports when their source identities
and builder versions match. Navigation, obstacle, and cycle manifests retain their
timestamps and bytes when their content is unchanged. These shortcuts still verify
cached inputs/outputs and check online source freshness. Builders must bump their
cache/parser version when changing projection rules or bundled model inputs.

PDF indexing snapshots a new source into its hash-named publication. Corrections
publish a new URL without replacing books referenced by earlier catalogs or saved
regions; failed indexing leaves the previous publication usable. Legacy fixed-name
books are preserved, and existing downloads seed the source cache before revalidation.
Automatic PDF migration only relocates legacy layout references; normal reruns can
repair catalogs after an interrupted build. Explicit `clean:generated` still audits
published identities. Retain older server files and upload books before catalogs.

Automatic edition selection uses the FAA's 09:01 UTC changeover, with one cutoff
pinned across the chart, navigation and procedure build. The 28/56-day NASR rules
remain strict publication-schedule checks; arbitrary older rows are not accepted.
Rolling obstacle and route-history sources are independently checked for updates.
Each MBTiles file has a build receipt containing source, output, and
tiler-configuration hashes; cached tiles are reused only while that receipt still
matches. Generated chart data is ignored by Git because a complete collection is
several gigabytes. The chart builder produces the data; it does not provide a
chart-viewer PWA.

Large per-sheet archives, receipts, build manifests, and GDAL/packaging work files live
under `dist/mbtiles/YYYY-MM-DD/`, alongside the `dist/zips/` source cache. Only the small
delivery archives and their `manifest.json` live in `dist/charts/YYYY-MM-DD/mbtiles/`.
Published PDF snapshots live in the cycle's `tpp/` and `cs/` folders; mutable source
PDFs and TIFFs are kept under `sources/`.
The per-chart lock directory remains beside the source TIFF during a build and is
removed when the operation finishes. Its owner marker is published atomically;
retries reclaim dead owners without deleting another builder's lock. Legacy empty
or malformed lock files can be reclaimed after a one-minute write grace period.

To reorganize a completed build whose receipts still match the current tiler configuration,
run `npm run build:chart-manifests`. It relocates old sheet archives and receipts into
the separate build cache, verifies their hashes, and flattens existing `mbtiles/packages/`
delivery files into the cycle's `mbtiles/` directory. File content identities and region
dependencies do not change. Bounds and zoom limits are read from the generated MBTiles,
including curved IFR edges and each sheet's actual resolution; they are not inferred
from cutline corners or chart-family defaults. This requires `gdalinfo` but does not
render tiles. Normal chart builds relocate caches too. Conflicting old and new files
cause an error rather than overwriting either copy. Wait for running builders to finish
and run migration on local build output, not an actively served directory. Upload
`charts/` without filtering out delivery MBTiles; `dist/sources/`, `dist/mbtiles/`, and
`dist/zips/` stay local. Delivery files must arrive before their manifest
even with asynchronous syncing. ZLayers reads `mbtiles/manifest.json`, with fallbacks
for older published layouts. If packages do not exist yet, or imagery/region definitions
changed, follow the manifest command with `npm run build:chart-packages`.

Upgrading from builds made before the measured IFR frame correction requires rebuilding
all 37 low and 12 high IFR sheets. Their old receipts are intentionally invalid:
a manifest refresh cannot correct the imagery. The earlier Lambert projection change
also required rebuilding L02–L04 in the former default coverage. Run
`npm run build:charts -- --tile=dist/sources/YYYY-MM-DD/charts/ifr-enroute-low-l02.tif`
for each affected sheet, then rerun `build:chart-manifests` and `build:chart-packages`.
Alternatively, `npm run build:charts` rebuilds stale sheets as part of the full pipeline.
If a manifest refresh has already stopped on a stale receipt, its completed file moves
are retained and the rebuild commands use the relocated cache safely.

### Spatial/zoom packages and offline regions

`npm run build:charts` includes packaging after sheet tiling. To repackage existing,
verified sheet MBTiles without downloading sources or rerunning GDAL:

~~~bash
npm run build:chart-packages
~~~

The packager pins each input with a temporary hard link before verifying its byte
length, SHA-256, and native zoom range against
`dist/mbtiles/YYYY-MM-DD/chart-manifest.json`. It stitches each chart family in stable sheet-ID order,
generates missing overviews down to zoom 0, and partitions the mosaic by zoom and
spatial grid. Each archive contains only one zoom and at most an 8×8 tile block.
Blocks exceeding 4 MiB, including SQLite overhead, split spatially until they fit.
Low-resolution sheets retain their native maximum; finer neighboring coverage can
use their resampled underlay without upscaling the entire country. Missing native
cells remain transparent. A lone existing WebP tile is reused without recompression;
composited tiles use quality-92 WebP.

`charts/YYYY-MM-DD/mbtiles/manifest.json` (schema 2) indexes file identities, sparse tile masks, source
coverage/provenance, and named offline regions. Region downloads include **all**
intersecting packages at **every** available zoom, not merely the current viewport.
Regions share package references, so neighboring downloads reuse identical files.
The physical split is a zoom-dependent geographic grid; regions are logical download
groups rather than another copy of the imagery. Browsers still cache complete files,
never individual tiles or SQLite pages at the origin.

By default, named regions use the source chart footprints. Supply your own named
regions (for example, states or trip areas) with the same option on either build command:

~~~bash
npm run build:chart-packages -- --regions=regions.json
~~~

The JSON is an array of `{ "id": "trip-area", "title": "Trip area", "bounds":
[[west, south, east, north]] }`. Coordinates are longitude/latitude. Multiple rectangles
are supported; antimeridian regions use separate rectangles on either side of ±180°.
These are chart-imagery dependencies within published coverage, not a promise of
navigation, procedures, weather, basemap availability, or a completed offline-download UI.

Packaging is a separate, restartable stage. Reruns verify source and delivery-file
sizes and SHA-256 hashes, then reuse packages when sheet metadata, regions, archive
size limits, and the packaging version match. A refreshed source-manifest timestamp
alone does not trigger composition or rewrite the delivery manifest. Local receipts
also verify the delivery manifest itself. Missing outputs rebuild; corrupt existing
archives fail verification. Use `npm run build:chart-packages -- --force` to recompose
verified inputs explicitly. Full chart builds apply the same checks to each cached
cycle, including older cycles.

Package filenames contain their content hash; unchanged outputs reuse the same
identity. The local index is replaced atomically
only after every referenced file is present. Upload package files **before** their
manifest. The local builder removes unreferenced old packages after switching the
manifest. For current ZLayers imagery
delivery, upload `charts/YYYY-MM-DD/mbtiles/`; the larger per-sheet archives stay in
the separate build cache and are not additional downloads required by the package feed.

Packaging work directories include the owning process ID. A retry removes directories
left by terminated processes, including their temporary source hard links, while keeping
live packagers' work. Older `.packages-work-*` directories without a process ID have
no verifiable owner and must be removed manually after all packagers have stopped.

Offline region downloads use the same files with bounded concurrency and per-file
retry/resume accounting. This preserves browsing-cache reuse and deduplicates overlapping
regions. A future bulk-transfer bundle could transport those same files if measurements
justify it; it should not introduce a second large regional MBTiles storage format.

To tile one existing TIFF without downloading anything:

~~~bash
npm run build:charts -- --tile=dist/sources/YYYY-MM-DD/charts/chart.tif
~~~

Add `--force` to rebuild an existing MBTiles file. Rebuilds are staged and replaced
atomically, so the previous chart remains usable if GDAL fails. The original FAA PDF
and GeoTIFF stay unchanged; MBTiles are static display derivatives.

The TypeScript tiler clips charts to reviewed neatlines, expands palette
imagery when necessary, uses Lanczos reprojection and overview sampling, writes
quality-92 WebP MBTiles, and builds every display zoom ahead of publication. Browsers
read and cache these static artifacts. All rendering happens at build time.
Overview levels extend through factor 128 so high-density clients can retain
2× chart sampling at the widest supported map view.

The 141 retained community cutlines are generated from the pinned N129BZ/chartmaker
shapefiles. Current IFR definitions override those older community corners with
the measured frames in `lib/charts/ifr-neatlines.ts`; regenerating the community module
does not replace those corrections. Verify
or refresh them from a clean checkout at the pinned commit. The generated coordinates
are checked in, so ordinary download and tile builds do not use chartmaker or require
its checkout:

~~~bash
npm run chart-cutlines -- --chartmaker=/path/to/chartmaker
npm run chart-cutlines -- --chartmaker=/path/to/chartmaker --write
~~~

Flyway cutlines are measured from the FAA source images in `lib/charts/chart-definitions.ts`.
The sampled Flyway boundaries record their source pixel vertices there. Sample each
edge at quarter intervals and transform those pixel/line positions with
`gdaltransform -t_srs EPSG:4326 <source-FLY.tif>` to reproduce their WGS84 coordinates.
Miami's TAC and Flyway boundaries follow the main map around the displaced Florida
Keys inset. Puerto Rico's TAC also overrides the community outline to remove insets;
Detroit and Seattle exclude their inset and legend columns. The archive-content
fixture in `test/fixtures/vfr-terminal-2026-09-03.json` records every TAC archive's
TIFF members for extraction coverage checks.

### NASR airports and navigation data

The chart build also downloads the FAA's current 28-day NASR CSV groups for airports
and landing facilities (`APT`), fixes/reporting points/waypoints (`FIX`), NAVAIDs
(`NAV`), airport frequencies (`FRQ`), airways (`AWY`), preferred/TEC routes (`PFR`), and departure/arrival
procedures (`DP`/`STAR`). It generates compact GeoJSON for selectable map points
and JSON for route records.

`terminal-procedures.json` (`ZLayerTerminalProcedures`, manifest product
`terminal-procedures`) preserves assigned FAA computer identifiers, served airports,
body/transition routes, airport/runway associations, ordered typed points, ICAO
regions and explicit next-point links. Empty BASE tables fail the build before
committing the navigation manifest. `NOT ASSIGNED` procedures are excluded; empty route/airport
associations remain empty, never inferred. These are **waypoint sequences**, not
ARINC flight-guidance legs: no vector/turn geometry or altitude/speed constraints
are synthesized. Cache the national file once per export. Rebuild with
`npm run build:nav` and upload the complete cycle's `nav/` directory; MBTiles and
plate books do not need rebuilding. Local `--source-dir` builds now also require
the `DP` and `STAR` CSV ZIPs.

All navigation builds require the matching [FAA CIFP](https://www.faa.gov/air_traffic/flight_info/aeronav/digital_products/cifp/)
edition and add `approaches: ZLayerApproachRoutes` to `terminal-procedures.json`.
Online builds download CIFP; local builds require `FAACIFP18` or the matching
`CIFP_YYMMDD.zip` in `--source-dir`. Missing input fails before committing the navigation manifest.
The ARINC 424-18 parser checks the file header cycle, record lengths and coordinate
ranges before publication, and retains airport-scoped
published entry transitions, common/final and missed legs, fix/runway coordinates,
fix roles, RF centers, AF DME antenna centers and radii (`radiusNm`), and hold direction.
The additive `metadata.schemaVersion: 2` export also preserves source branch/sequence
IDs, waypoint descriptors, altitude conditions, theta/rho, and scoped recommended
navaid/localizer references with station declination and separate VOR/DME positions.
ILS references also retain separate DME antenna coordinates from an unambiguous
airport-associated D record matched by airport, ICAO region and identifier.
Missing or conflicting DME records never fall back to the localizer position.
Airport magnetic variation and explicitly true courses retain their reference.
Holding inbound courses, distance legs and timed legs (`holdMinutes`) are retained;
time is never treated as distance. Missed segments keep their path terminators,
including altitude-terminated climbs without fixed endpoints.
AF radii come from the coded rho field, separately from leg distance; the center
uses the DME antenna coordinates even when offset from the VOR. Missing fixes and variable-termination
legs have no invented coordinates. Unresolved references retain their identity.
Multiple or missing main branches are retained in the `unavailable` ledger with
their source legs instead of disappearing from the export. For a
local build, use the matching extracted `FAACIFP18` or dated CIFP ZIP. The same
parser also exports airport-specific SID/STAR branches as `codedProcedures`,
separately from the existing NASR filing topology. Excluded NASR records and
unresolved references retain explicit diagnostics, and source/exported record
counts must reconcile before publication. The manifest records CIFP provenance,
terminal-file bytes/hash and coverage. Navigation builds are serialized through
publication and pruning. Republish the complete `nav/` bundle and manifest to
enable approach entry selection in clients. Chart/PDF builds need no change.
See [terminal data architecture, review and verification](docs/terminal-data.md).

`airports.geojson` includes the FAA location and ICAO identifiers, facility type,
public/private use, status, elevation, tower type, chart name, NOTAM identifier, and a
runway summary. Runways include dimensions/surface plus `ends[]` joined from
`APT_RWY_END.csv` by site number, facility type, and runway ID. Each end preserves its
identifier, published `trueHeadingDeg`, and `trafficPattern` (`left`/`right`). Blank
headings and pattern flags remain absent. Matching-cycle CIFP primary PG runway records
add `magneticHeadingDeg` from the published magnetic bearing (columns 28–31,
tenths of a degree), joined by ICAO airport identifier, or the published FAA identifier
when ICAO is absent, and the exact runway-end identifier. Only CIFP's `RW` prefix is
removed: suffixes such as `08G`, `032`, and `18W`, and named ends such as `N` or `NE`,
are preserved. Airport prefixes and runway bearings are never inferred.
Blank, non-magnetic, invalid, or conflicting bearings remain absent; runway numbers
are never used to estimate headings. This supplies magnetic headings even where
NASR true alignment is blank, including KSLI. The airport artifact hash and source
metadata cover this enrichment. Rebuild with `npm run build:nav` (or the full
`npm run build:charts` pipeline), then upload the dated `nav/` artifacts before its
`manifest.json`, preserving earlier immutable files.

Airport `responsibleArtcc` preserves `APT_BASE.csv` `RESP_ARTCC_ID` for regional
NOTAM lookup, independently of radio assignments. It is the responsible Center,
not a geometric boundary or a derived FIR/ICAO alias. Missing values stay absent.
The additive field requires rebuilding and publishing the hashed airport export.
The navigation builder version invalidates older projection receipts, so a warm
`build:nav` also includes this field without manually deleting source caches.

Airport radio records come from `FRQ.csv`, with `frequencyMHz`, published `use`,
`sector`, `hours`, and `remarks`. `frequencies[]` retains only ATIS/D-ATIS,
AWOS/ASOS, Tower, CTAF, and Ground: older PWAs strictly validate those service
types. Optional `terminalFrequencies[]` adds `CLEARANCE`, `APPROACH`, `DEPARTURE`,
and `APPROACH/DEPARTURE`; old clients ignore this property, while newer clients
display both lists together. Optional `centerFrequencies[]` adds `CENTER`; never
expand either previous list's service enum, since existing PWAs validate both.
Terminal and Center records also include optional `facilityId` and `facilityName`.
The name uses the provider's own published radio call when available, falling
back to its official facility name. Primary approach calls repeated on serviced
airport rows can belong to a different provider; they are not blindly applied to
secondary, departure or Center channels. Conflicting names are not guessed.
RCAG/ARTCC rows join only their explicitly serviced airports. RCAG records carry
the owning `ARTCC_OR_FSS_ID`, with the Center name resolved by that exact ID from
APT's `RESP_ARTCC_ID`/`ARTCC_NAME` or the Center's own FRQ record. The remote site
stays in `use`; `sector` retains the published LOW/HIGH/other altitude designation.
An airport's responsible Center or a nearby transmitter does not establish an
airport frequency assignment. Unknown Center names retain the identifier.
This additive extension keeps the existing navigation manifest version, paths,
and product IDs. Normal hashed artifact names and digests change with the content;
publish artifacts before the manifest and retain prior immutable files as usual.
Explicit `CD/P`, `CD/S`, pre-taxi/pre-departure clearance,
`APCH/P`, `APCH/S`, `DEP/P`, `DEP/S`, and `APCH/DEP/P` or `/S` uses are recognized.
Combined uses remain one record, preserving source-row coverage counts; raw use
qualifiers such as `IC` remain available to clients. Named procedure frequencies,
ambiguous abbreviations, and approach/departure roles mentioned only in remarks
are not inferred as these services.
`hours` is the source `TOWER_HRS` text: it describes the tower even when repeated
on an ATIS or Ground record. It is not a service-specific operating schedule.
The join uses the **serviced** FAA identifier, state, country, and facility type,
including AWOS/ASOS records associated with that airport. Ambiguous matches are
omitted. Exact duplicates are removed; distinct sectors and restrictions remain.
UNICOM and approach channels are not substituted for CTAF. Rebuild and upload the
cycle's `nav/` directory to expose frequencies; no chart or plate rebuild is needed.
The `fixes` product contains the complete FIX group, including VFR waypoints.
Select VFR waypoints with the FAA's `FIX_USE_CODE=VFR` field instead of by identifier
prefix alone. The FAA specifies VFR
waypoint names beginning with `VP`, but the prefix is not a safe converse test because
some `VP...` identifiers are used for instrument procedures.

`airways.json` has type `ZLayerAirways`. `preferred-routes.json` has type
`ZLayerPreferredRoutes`, cycle/source `metadata`,
and a national `routes[]` array built from `PFR_BASE.csv` and `PFR_SEG.csv`. The
navigation manifest lists it as product `preferred-routes`. Each route's stable
`id` combines its `originId`, `destinationId`, `routeType`, and `routeNumber`, so
multiple routes for an airport pair and the reverse direction remain distinct.
All published PFR types are retained, including TEC, high/low preferred routes,
preferred-direction routes, and North American Routes (NAR). Endpoints use the FAA
identifiers as published; NAR endpoints can be fixes or navigation facilities.

Records preserve the FAA `route` string, TEC `designator`, endpoint city/state/country,
`area`, `altitude`, `aircraft`, `hours`, and `direction` descriptions, plus NAR fields
(`narType`, `inlandFix`, `coastalFix`, `narDestination`). Restrictions remain text:
for example `PQ70` and `J110M90` must not be interpreted as numeric altitudes.
Optional blank fields are omitted. Ordered `segments[]` retain the FAA sequence,
value, type, state/country/ICAO region, NAVAID type, and next-segment value. Routes
without segment records are retained with an empty array; route geometry is not
inferred. Duplicate route identities, duplicate segment sequences, orphan segments,
missing effective dates, and unexpected source editions fail the build before replacing
the navigation export.

The complete national file can be cached once per cycle for offline airport-pair
lookup. Consumers should map ICAO airport codes to FAA identifiers using the airport
data and display the published conditions alongside each result. The full PFR source
ZIP, including its layout documentation and `PFR_RMT_FMT.csv`, is retained in `sources/<cycle>/nav/`.

`nav/manifest.json` uses schema version 3. It records source identities, wire SHA-256,
UTF-8 `JSON.stringify(parsedDocument)` SHA-256, byte sizes, counts, and terminal
coverage. Product filenames include their wire digest; the short names in this
section identify products, not paths clients should construct. Always resolve files
through the manifest. The builder publishes immutable files before atomically
replacing this single manifest. The local builder then removes unreferenced files.
Upload the files before uploading the manifest;
an external directory sync is not the publisher's atomic commit.

The generated navigation layout is organized by data role, not FAA input feed.
The fixes product includes `vfrWaypointCount`; it contains all FIX records, and
consumers derive VFR waypoints from records with `kind: "vfr-waypoint"`.
NASR and CIFP identities remain in provenance for traceability. Terminal filing
sequences and coded legs stay as separate fields because they have different
meaning and cannot be joined safely by name alone. The consumer can adapt these
published fields without preserving the original FAA file layout.

All required NASR tables validate headers, nonempty input and every row's edition.
APT, FRQ, FIX and NAV must match the selected 28-day subscription cycle. AWY, PFR,
DP and STAR use the corresponding 56-day major edition, as documented in the FAA's
CSV_README.pdf and [change-notice README](https://nfdc.faa.gov/webContent/28DaySub/2026-10-01/README.txt).
For example, the October 1, 2026 subscription carries September 3 enroute rows.
Product `effectiveDate` identifies the enclosing subscription; each NASR entry in
the manifest's `sourceArchives` records its own source `effectiveDate`. Older,
future, mixed or missing row dates still fail validation.
`sources/<cycle>/nav/coverage.json` accounts for each table's source/export/exclusion
rows and retains excluded records with reasons. The original CIFP input is kept in
the same local source cache. Empty core map products cannot publish. The current
and previous NASR cycles are retained by default.

After rebuilding navigation, run `npm run build:procedures` for the same edition.
The TPP catalog publishes associations tied to the exact terminal JSON and FAA XML
identities, including unmatched charts and explicit parallel-runway choices. PDF page
indexes are reused when source bytes and books are unchanged. Reviewed exceptions
live in `data/approach-associations/YYYY-MM-DD.json`, with source hashes and plate/fix
evidence; they never carry forward to another edition automatically. Standalone plate
builds still work before navigation is available, with association status unavailable.
The TPP manifest also uses immutable filenames and a single manifest commit; the
local builder removes older catalogs after the commit.

Run `npm run build:supplements` once to publish schema version 3 supplement coverage.
The catalog includes entries from each available regional book. Raster chart products and PDF
books do not need to be regenerated for these contract updates.

Airway `segments[]` preserve FAA `AWY_SEG_GAP_FLAG` as boolean `gap`. Consumers
must not connect across a segment with `gap: true`, or assume connectivity from
`AIRWAY_STRING` alone. Rebuild and upload `nav/` when migrating an older export
without gap flags; this does not require rebuilding any chart imagery.

VOR-family navaids preserve the station's published magnetic alignment as
`stationDeclinationDeg`, from `NAV_BASE.csv` fields `MAG_VARN` and `MAG_VARN_HEMIS`
(east positive, west negative). Missing or invalid values stay absent; a missing
field never means zero variation. Consumers can calculate magnetic radials from
this existing navigation export while offline, without a magnetic-model service.
This field is included automatically by `npm run build:charts` through its normal
NASR stage, and by `npm run build:nav`; it requires no separate build or data product.
Rebuild and publish the complete cycle's `nav/` bundle, including its refreshed
`manifest.json`, when upgrading an older export. The manifest's new `generatedAt`
value versions client URLs; already saved snapshots retain their original data until refreshed.

### Geographic magnetic variation

`npm run build:charts` and `npm run build:nav` also publish
the `magnetic-model` product in `charts/YYYY-MM-DD/nav/manifest.json`
in the existing navigation manifest. It contains the global **WMM2025** model
from [NOAA NCEI and the British Geological Survey](https://www.ncei.noaa.gov/products/world-magnetic-model).
Consumers can calculate local magnetic variation from geographic position and date,
including offline. VOR station alignment remains in the navaid records.

The authoritative 4.6 KB `data/WMM2025.COF` is pinned in the repository and
checksum-validated before export. Local `--source-dir` builds include the same
model without network access. It participates in the navigation bundle's existing
staging, atomic replacement, cycle retention, and upload process. No additional
build command, dependency, tile rebuild, or live lookup service is needed.

The JSON contract is `type: "ZLayerMagneticModel"`, `schemaVersion: 1`:

- `effectiveDate` identifies the enclosing FAA cycle. Model validity is separately
  `[validFrom, validUntil)`: **2025-01-01 through 2029-12-31**, with `epoch: 2025`.
  A newer chart edition or rebuild does not extend this interval. Consumers must
  check the evaluation date and avoid presenting an expired model as current.
- `coefficients` contains 90 tuples through degree/order 12. `coefficientFields`
  defines their order: `[n, m, g, h, gDot, hDot]`. Main-field terms are in nT;
  annual changes are in nT/year. Coefficients use Schmidt semi-normalization.
- Evaluate with WGS84 geodetic latitude/longitude, height above the ellipsoid, and
  decimal year. `referenceRadiusKm` is the model's 6371.2 km spherical reference
  radius. This is the complete coefficient model, requiring a WMM evaluator in
  the consumer; the JSON is not a grid of precomputed degree values.
- Resulting declination is east-positive: `magnetic = wrap360(true - declination)`.
  Apply the same local variation to displayed heading, track, and desired course;
  keep route geometry in true coordinates. Consumers should respect WMM's polar
  blackout/caution zones when presenting magnetic bearings.
- `source` records the provider, official download URL, original filename, and
  original coefficient SHA-256. The manifest entry also records the exported JSON
  `bytes` and `sha256`; `count` is the number of coefficient tuples.

To update the model, replace the official coefficient file, its identity/checksum
and validity constants in `lib/nav/magnetic-model.ts`, the published-value tests, and
the third-party notice. Verify against NOAA's release before publishing. Then rebuild
navigation and upload the complete cycle's `nav/` directory; client URLs use the
product's content-addressed filename. See [third-party notices](THIRD_PARTY_NOTICES.md).

To rebuild the complete navigation bundle:

~~~bash
npm run build:nav
~~~

For an offline/local rebuild, provide previously downloaded ZIPs for all eight groups
(APT, FRQ, FIX, NAV, AWY, PFR, DP, and STAR):

~~~bash
npm run build:nav -- --source-dir=/path/to/zips --cycle=YYYY-MM-DD
~~~

`--cycle` is required for local sources and rejected without `--source-dir`.
Online builds always select the current effective FAA cycle. Local builds include
route history only when `--route-history-source` is also supplied.

### Procedures

The procedure builder reads the FAA d-TPP metafile and catalogs every airport record,
including IAPs, airport diagrams, SIDs, charted and textual ODPs, STARs, takeoff and
alternate minima, DVAs, radar minima, hot spots, and uncommon FAA product codes.
Deleted procedures and FAA deletion placeholders are excluded from the current feed.

The chart build validates d-TPP XML before downloading or tiling charts, using the
AIRAC edition effective at its startup 0901Z cutoff. It requests the dated XML
directly, so early FAA search-page rollover cannot drop the selected edition.
See [Procedure builds and recovery](docs/procedures.md#build) to resume the metadata
stages from existing charts and navigation after an interrupted run.

Each entry has its FAA individual-PDF URL. When a downloaded electronic TPP volume
contains the product, it also has a verified zero-based page index. Shared products
such as takeoff minima are resolved to the first page for that airport. The original
PDF files are read and checksummed but never rewritten.

To use a saved FAA metafile without network access:

~~~bash
npm run build:procedures -- --source-xml=/path/to/d-TPP_Metafile.xml
~~~

The chart downloader selects all 25 combined TPP volumes. The standalone procedure
builder also indexes Pacific procedures in Chart Supplement Pacific. It indexes
whichever volumes are available locally; the nationwide catalog and
individual FAA PDF URLs remain complete even with only a subset of the volume PDFs.

### Chart Supplement airport pages

`npm run build:supplements` indexes airport entries in existing regional books.
It verifies the selected PDFs, FAA XML, and existing catalog before reusing page
indexes; unchanged builds skip directory-page scanning and preserve the catalog.
New or removed books, changed PDFs or XML, and builder-version changes invalidate
the cache. Use `--force` to rescan explicitly. See [docs/procedures.md](docs/procedures.md)
for offline XML input, cycle selection, and the catalog format.

### Historical filed routes

`npm run build:charts` and `npm run build:nav` download Aeronautic AQ's public
`routes.sqlite.zst` snapshot and package a gzip route-history product in the current
chart cycle. No account, API key, queue, or separate collection process is needed.
The source download is cached under `dist/route-history/` and refreshed when its
ETag changes. Completed source snapshots are retained because newer versions can
contain less history. Only the compact gzip export goes into `charts/`; geometry blobs and
SQLite indexes stay out of the offline package. Node's built-in zstd support handles
decompression, so no additional package or command-line tool is required.

This is **historical filed-route frequency**, not verified ATC clearance history.
The export preserves the source observation dates, use counts, and engine-class
counts. It includes all filed history available in the selected snapshot; aggregated
counts cannot be turned into a rolling 15- or 30-day sample. A current chart cycle
does not imply current route observations. The snapshot inspected September 16,
2026 had observations through January 27. On September 19, the provider changed
the filed-route label from `f` to `filed` and published a smaller snapshot selected
by recent `last_seen` dates. Both labels are supported; older snapshots remain
available locally and are not merged into the current export. See
[docs/route-history.md](docs/route-history.md) for the format and source changes.

Local NASR builds stay offline. To include history with `--source-dir`, supply a
previously downloaded SQLite or zstd-compressed SQLite file:

~~~bash
npm run build:nav -- --source-dir=/path/to/zips --cycle=YYYY-MM-DD --route-history-source=/path/to/routes.sqlite.zst
~~~

Without that option, local builds omit history. Normal online builds fail on source
or data errors before committing the navigation manifest, preserving the previously published files.

## Repository layout

~~~text
build-far.ts          FAR source/build entry point
build-chart-manifests.ts  Chart build-receipt verification and manifest entry point
build-procedures.ts   d-TPP catalog and combined-volume page-index entry point
download-aim.ts       AIM mirror entry point
download-charts.ts    Chart download and MBTiles entry point
download-nasr.ts      NASR download and normalized navigation-data entry point
cfr-ecfr.xsl           FAR XML-to-HTML source template
lib/                   FAR parsing, transformation, site, and PWA modules
test/                  Automated tests
dist/                  Generated products; ignored by Git
~~~

## Development

Run the normal validation commands before making a commit:

~~~bash
npm run check
npm test
git diff --check
~~~

Cycle rollover can be tested on any date without waiting for FAA publication:

~~~bash
npm run test:rollover
~~~

This offline integration suite replays saved FAA directory listings with small
NASR/CIFP, XML, ZIP and PDF fixtures. It runs September 3 → October 1 change
notice → October 29 full edition, plus a fresh October install. The October 29
listings are modeled from the recorded publication formats. It checks discovery,
downloads, extraction, packaging, navigation and PDF catalogs together, including
carried-over source dates, cross-cycle file hashes, missing downloads, an
interruption before manifest publication, and successful retries. Every network
request must match a fixture. A single prepared tile replaces GDAL rendering;
the suite does not render nationwide rasters or rebuild daily obstacles/terrain.
It is also included in `npm test`. The normal chart build pins one selection
cutoff at startup so its stages cannot switch cycles across 09:01 UTC.

Build outputs, chart archives, and downloaded chart data are intentionally not committed. The source repository contains the builders, templates, tests, and configuration needed to reproduce them.

## Troubleshooting

xsltproc: command not found

- Install/provide libxslt and ensure xsltproc is on PATH.

GDAL driver error for WebP or MBTiles

- Install GDAL with WebP and MBTiles support.
- Confirm with gdalinfo --formats.

FAR part pages return 404 after deployment

- Check that the entire `--release-dir` output is served at the root of `far.zlayer.fly`, including `far-parts/`, `graphics/`, `vendor/`, the manifest, service worker and icons.

The AIM service worker does not install

- Serve dist/aim/ through localhost or HTTPS. Service workers do not install from file:// URLs.

Network or DNS errors

- Retry the build, or use FAR --source-xml mode with a local XML snapshot.
