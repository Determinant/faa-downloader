# FAA charts

`npm run build:charts` discovers the latest available FAA editions, downloads PDFs and ZIP archives, extracts the required GeoTIFFs, creates trimmed per-sheet WebP MBTiles, stitches spatial/zoom delivery packages, and builds the current NASR, geographic magnetic model, historical filed routes, d-TPP, Chart Supplement metadata, and daily obstacles. Airspace checking and preparation run separately with `npm run build:airspace`, so failures in either product do not block the other's build.

Scheduled builds use separate `npm run build:charts -- --product=NAME` jobs
for `nav`, `cs`, `tpp` and `raster`. History, airspace and obstacles run
independently. See [update cycles](update-cycles.md) for publication,
monthly reader builds and manual products.

The combined local build also checks the [daily obstacle feed](obstacles.md).
Use `--independent-feeds` with the combined command to reuse prepared route
history and leave obstacles to a separate job.
Use `npm run build:obstacles` to refresh only that dataset, or append
`-- --source=/path/to/DAILY_DOF_CSV.ZIP` for a fully local build.

See [d-TPP and Chart Supplement](procedures.md) for XML-only builds, individual page targets and Pacific coverage. See [navigation](navigation.md) for NASR, CIFP and the magnetic model.

## Coverage and downloads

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
the FAA server supports byte ranges. Use separate limits for downloads and rendering, as in this command.

~~~bash
npm run build:charts -- --concurrency=8 --tile-concurrency=4
~~~

## Retention

Successful full chart builds retain **two editions per product** by default.
Use `npm run build:charts -- --retain-cycles=3` to change the limit for both
navigation and charts. Raster delivery packages, intermediate sheet MBTiles,
source GeoTIFFs and ZIPs age out together using completed raster editions.
TPP and Chart Supplement catalogs use their own publication dates. Empty or
incomplete newer directories do not displace completed editions.

Navigation and chart/PDF cleanup runs after every full-build stage succeeds, before `cycles.json` is
regenerated. It follows the retained TPP and supplement catalogs, preserving exact
older PDF dependencies and their source PDFs, including Pacific supplement books
used by TPP. Consequently more than two dated directories can remain: 28-day
catalog revisions and 56-day raster/base-book editions are different products.
Prior PDF snapshots within the retained dates remain available for saved URLs.
Build planning excludes raster editions that will expire after the pending edition
succeeds. It does not delete those editions early. Abandoned locks are recovered
using their process owners. ZIP validators, obsolete supplement XML, and PDF page
indexes age out with their products and references.
Terrain, daily obstacles, and route-history source snapshots have independent
lifetimes and are unaffected by this cycle limit.

Full chart builds serialize through a build-root lock. Run standalone builders,
cleanup, and uploads separately from full builds. Scheduled chart jobs share
an external publication lock. This retention applies to the local output on the builder.
Public files remain available to older clients. Standalone `build:nav` prunes
navigation and its source cache after success. Other individual builders and
`clean:generated` leave chart-cycle retention to maintenance.

## Publication layout

ZLayer consumes the products published at `https://charts.tedyin.com/charts/`. Follow each product’s manifest and effective date.

The combined builder writes `dist/charts/cycles.json` beside the dated directories, containing
`schemaVersion`, `generatedAt`, and a `cycles` array of ISO dates, newest first.
Only dates with a product pointer are listed. The `navCycles`, `tppCycles` and
`supplementCycles` arrays identify navigation, procedure and supplement dates.
The `rasterCycles` array lists the subset with raster manifests, so consumers can
skip raster requests for navigation/TPP-only change notices. It is derived from
published manifest files and refreshes when those files appear or disappear,
even if the dated directories stay the same. Older consumers can ignore it.
Run `npm run build:chart-cycles` to refresh just this index from existing output
without downloading or rendering charts. Publish it after the dated files.

Dated directories are not standalone copies of every product. On a 28-day change
notice, navigation and the TPP catalog advance while raster charts and regional
PDF books remain under their 56-day publication date. TPP and Chart Supplement
catalogs use relative URLs to those books. Retain the directories they reference.
The current TPP change notice publishes as `tpp/tpp-cn.<sha256>.pdf`.
Changed procedure targets point into that notice instead of the older base book.
Raster consumers must select the newest available MBTiles manifest independently
of the navigation cycle, within the raster edition's validity interval.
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
├── mbtiles/                         # local build cache, private
│   └── YYYY-MM-DD/
│       ├── <sheet>.mbtiles
│       ├── <sheet>.mbtiles.build.json
│       ├── chart-packages-<output-id>.build.json
│       └── chart-manifest.json
├── sources/                         # local downloaded/extracted inputs, private
│   └── YYYY-MM-DD/
│       ├── charts/
│       │   └── *.tif
│       ├── tpp/                     # source PDFs, d-TPP XML
│       ├── cs/                      # source PDFs
│       └── nav/
│           ├── *_CSV.zip
│           ├── CIFP_*.zip (or local FAACIFP18)
│           └── coverage.json
├── supplements/                     # local XML and index-build cache, private
│   ├── afd_<edition>.xml
│   └── YYYY-MM-DD.build.json
├── pdf-indexes/                      # verified per-book page indexes, private
│   └── <pdf-sha256>.{tpp,cs}.json     # plus .build.json receipts
├── route-history/                   # local AQ snapshot cache, private
│   └── <etag-sha256>.sqlite.zst
├── obstacles/                       # local daily FAA ZIP cache, private
│   └── <etag-sha256>.zip
├── airspace-cache/                  # local FAA source snapshots/receipts, private
├── terrain-cache/                   # local USGS sources and batch receipts, private
└── zips/                            # local source cache, private
    └── YYYY-MM-DD/
        └── *.zip
~~~

Resolve navigation and TPP filenames through their manifests. Builders keep only the
current metadata generation in local output. PDF versions remain within the edition
retention window or while referenced by a retained catalog.
Run `npm run clean:generated` once to migrate and compact output from older builds.
It does not download source data.

## Revalidation and receipts

Online builds revalidate dated PDFs, ZIPs (including NASR and CIFP), and Chart
Supplement XML with ETag or Last-Modified, so same-edition corrections are rebuilt.
Unchanged responses reuse local bytes. When FAA returns `200` despite a conditional
request, a matching strong ETag and full byte length let the downloader cancel the
redundant body and reuse the validated local file. Weak tags or matching dates alone
do not qualify. `checking` in the log means revalidation. `source unchanged` confirms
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

Navigation receipts separate FAA projection inputs from daily route history.
Unchanged NASR/CIFP data skips CSV parsing and projection even when history changes.
History and obstacles reuse verified compressed exports when their source identities
and builder versions match. Navigation, obstacle, and cycle manifests retain their
timestamps and bytes when their content is unchanged. These shortcuts still verify
cached inputs/outputs and check online source freshness. Builders must bump their
cache/parser version when changing projection rules or bundled model inputs.

PDF indexing snapshots a new source into its hash-named publication. Corrections
publish a new URL without replacing books referenced by earlier catalogs or saved
regions. Failed indexing leaves the previous publication usable. Legacy fixed-name
books are preserved, and existing downloads seed the source cache before revalidation.
Automatic PDF migration only relocates legacy layout references. Normal reruns can
repair catalogs after an interrupted build. Explicit `clean:generated` still audits
published identities. Retain older server files and upload books before catalogs.

Automatic edition selection uses the FAA's 09:01 UTC changeover, with one cutoff
pinned across the chart, navigation and procedure build. The 28/56-day NASR rules
remain strict publication-schedule checks. Arbitrary older rows are not accepted.
Rolling obstacle and route-history sources are independently checked for updates.
Each MBTiles file has a build receipt containing source, output, and
tiler-configuration hashes. Cached tiles are reused only while that receipt still
matches. Generated chart data is ignored by Git because a complete collection is
several gigabytes. The chart builder produces the data. It does not provide a
chart-viewer PWA.

## Storage and migration

Per-sheet archives, receipts, build manifests and temporary files live
under `dist/mbtiles/YYYY-MM-DD/`, alongside the `dist/zips/` source cache. Only the small
delivery archives and their `manifest.json` live in `dist/charts/YYYY-MM-DD/mbtiles/`.
Published PDF snapshots live in the cycle's `tpp/` and `cs/` folders. Mutable source
PDFs and TIFFs are kept under `sources/`.
The per-chart lock directory remains beside the source TIFF during a build and is
removed when the operation finishes. Its owner marker is published atomically.
Retries reclaim dead owners without deleting another builder's lock. Legacy empty
or malformed lock files can be reclaimed after a one-minute write grace period.

To reorganize a completed build whose receipts still match the current tiler configuration,
run `npm run build:chart-manifests`. It relocates old sheet archives and receipts into
the separate build cache, verifies their hashes, and flattens existing `mbtiles/packages/`
delivery files into the cycle's `mbtiles/` directory. File content identities and region
dependencies do not change. Bounds and zoom limits are read from the generated MBTiles,
including curved IFR edges and each sheet's actual resolution. They are not inferred
from cutline corners or chart-family defaults. This requires `gdalinfo` but does not
render tiles. Normal chart builds relocate caches too. Conflicting old and new files
cause an error rather than overwriting either copy. Wait for running builders to finish
and run migration on local build output, not an actively served directory. Upload
`charts/` without filtering out delivery MBTiles. `dist/sources/`, `dist/mbtiles/`, and
`dist/zips/` stay local. Delivery files must arrive before their manifest
even with asynchronous syncing. ZLayer reads `mbtiles/manifest.json`, with fallbacks
for older published layouts. If packages do not exist yet, or imagery/region definitions
changed, follow the manifest command with `npm run build:chart-packages`.

For a stale sheet receipt, rebuild the affected sheet with `npm run build:charts -- --tile=PATH`, then rerun `build:chart-manifests` and `build:chart-packages`. A full `build:charts` also rebuilds stale sheets.

## Spatial/zoom packages and offline regions

`npm run build:charts` includes packaging after sheet tiling. Use the following command to repackage verified sheets without downloading sources or rerunning GDAL.

~~~bash
npm run build:chart-packages
~~~

The packager pins each input with a temporary hard link before verifying its byte
length, SHA-256, and native zoom range against
`dist/mbtiles/YYYY-MM-DD/chart-manifest.json`. It stitches each chart family in stable sheet-ID order,
generates missing overviews down to zoom 0, and partitions the mosaic by zoom and
spatial grid. Each archive contains only one zoom and at most an 8×8 tile block.
Blocks exceeding 4 MiB, including SQLite overhead, split spatially until they fit.
Low-resolution sheets retain their native maximum. Finer neighboring coverage can
use their resampled underlay without upscaling the entire country. Missing native
cells remain transparent. A lone existing WebP tile is reused without recompression.
Composited tiles use quality-92 WebP.

`charts/YYYY-MM-DD/mbtiles/manifest.json` (schema 2) indexes file identities, sparse tile masks, source
coverage/provenance, and named offline regions. Region downloads include **all**
intersecting packages at **every** available zoom, not merely the current viewport.
Regions share package references, so neighboring downloads reuse identical files.
The physical split is a zoom-dependent geographic grid. Regions are logical download
groups rather than another copy of the imagery. Browsers still cache complete files,
never individual tiles or SQLite pages at the origin.

By default, named regions use the source chart footprints. Supply your own named
regions for states or trip areas with `--regions` on either build command.

~~~bash
npm run build:chart-packages -- --regions=regions.json
~~~

The JSON is an array of `{ "id": "trip-area", "title": "Trip area", "bounds":
[[west, south, east, north]] }`. Coordinates are longitude/latitude. Multiple rectangles
are supported. Antimeridian regions use separate rectangles on either side of ±180°.
These are chart-imagery dependencies within published coverage, not a promise of
navigation, procedures, weather, basemap availability, or a completed offline-download UI.

Packaging is a separate, restartable stage. Reruns verify source and delivery-file
sizes and SHA-256 hashes, then reuse packages when sheet metadata, regions, archive
size limits, and the packaging version match. A refreshed source-manifest timestamp
alone does not trigger composition or rewrite the delivery manifest. Local receipts
also verify the delivery manifest itself. Missing outputs rebuild. Corrupt existing
archives fail verification. Use `npm run build:chart-packages -- --force` to recompose
verified inputs explicitly. Full chart builds apply the same checks to each cached
cycle, including older cycles.

Package filenames contain their content hash. Unchanged outputs reuse the same
identity. The local index is replaced atomically
only after every referenced file is present. Upload package files **before** their
manifest. The local builder removes unreferenced old packages after switching the
manifest. For current ZLayers imagery
delivery, upload `charts/YYYY-MM-DD/mbtiles/`. The larger per-sheet archives stay in
the separate build cache and are not additional downloads required by the package feed.

Packaging work directories include the owning process ID. A retry removes directories
left by terminated processes, including their temporary source hard links, while keeping
live packagers' work. Older `.packages-work-*` directories without a process ID have
no verifiable owner and must be removed manually after all packagers have stopped.

Offline region downloads use the same files with bounded concurrency and per-file
retry/resume accounting. This preserves browsing-cache reuse and deduplicates overlapping
regions.

### Tiling a local TIFF

~~~bash
npm run build:charts -- --tile=dist/sources/YYYY-MM-DD/charts/chart.tif
~~~

Add `--force` to rebuild an existing MBTiles file. Rebuilds are staged and replaced
atomically, so the previous chart remains usable if GDAL fails. The original FAA PDF
and GeoTIFF stay unchanged. MBTiles are static display derivatives.

The TypeScript tiler clips charts to reviewed neatlines, expands palette
imagery when necessary, uses Lanczos reprojection and overview sampling, writes
quality-92 WebP MBTiles, and builds every display zoom ahead of publication. Browsers
read and cache these static artifacts. All rendering happens at build time.
Overview levels extend through factor 128 so high-density clients can retain
2× chart sampling at the widest supported map view.

The 141 retained community cutlines are generated from the pinned N129BZ/chartmaker
shapefiles. Current IFR definitions override those older community corners with
the measured frames in `lib/charts/ifr-neatlines.ts`. Verify or refresh the community
cutlines from a clean checkout at the pinned commit. This preserves the measured frames. The generated coordinates
are checked in, so ordinary download and tile builds do not use chartmaker or require
its checkout.

~~~bash
npm run chart-cutlines -- --chartmaker=/path/to/chartmaker
npm run chart-cutlines -- --chartmaker=/path/to/chartmaker --write
~~~

Flyway cutlines are measured from the FAA source images in `lib/charts/chart-definitions.ts`.
The sampled Flyway boundaries record their source pixel vertices there. Sample each
edge at quarter intervals and transform those pixel/line positions with
`gdaltransform -t_srs EPSG:4326 <source-FLY.tif>` to reproduce their WGS84 coordinates.
Miami's TAC and Flyway boundaries follow the main map around the displaced Florida
Keys inset. Puerto Rico's TAC also overrides the community outline to remove insets.
Detroit and Seattle exclude their inset and legend columns. The archive-content
fixture in `test/fixtures/vfr-terminal-2026-09-03.json` records every TAC archive's
TIFF members for extraction coverage checks.
