# Terrain packages

Prepare maximum and interpolated surface elevation grids from
[USGS 3DEP](https://www.usgs.gov/3d-elevation-program) 1-arc-second GeoTIFFs.
The [monthly check](update-cycles.md#monthly-maintenance) compares the source
inventory. Running the builder is a separate manual operation.

## Estimate and build

Start with an estimate. It calculates uncompressed grid storage without
contacting USGS or writing files. Source GeoTIFFs require additional space.

```sh
npm run build:terrain -- --estimate
```

Run `npm run build:terrain` for the full selection. For a **trial**, use
a separate output directory. A smaller selection replaces local coverage
and removes files outside that selection.

```sh
npm run build:terrain -- --regions=regions.json --output=dist/terrain-trial
```

Requires Node.js 24+ and GDAL with `gdalinfo`, `gdalbuildvrt`, `gdalwarp`, and the
GeoTIFF/ENVI drivers on PATH. Tests with synthetic GeoTIFFs also use `gdal_translate`.

## Inputs and outputs

The default `data/terrain-regions.json` contains the same Census-derived state and
territory envelopes as ZLayer's `src/offline/regions.ts`. Keep the definitions
synchronized when region coverage changes. Alaska has separate envelopes on the
two sides of the date line. For a trial, save this array as `regions.json`.

```json
[{"id":"sample","title":"Sample","bounds":[[-122.01,37.01,-122.009,37.011]]}]
```

The builder selects current `USGS_1_*` tiles from the
[USGS directory](https://prd-tnm.s3.amazonaws.com/index.html?prefix=StagedProducts/Elevation/1/TIFF/current/)
linked by [The National Map](https://www.usgs.gov/the-national-map-data-delivery/gis-data-download).
Online builds report source bytes before downloading. Published packages
retain the credit “3DEP data courtesy of the U.S. Geological Survey”.

## Storage and publication

Delivery files go under `dist/charts/terrain/`.

| File | Contents |
| --- | --- |
| `<sha256>.dem` | Compressed elevation archive |
| `<sha256>.terrain` | Spatial index |
| `<sha256>.terrain-sources.json` | Source and processing provenance |
| `manifest.json` | Current coverage pointer |

Local inputs, receipts, and batch checkpoints live under `dist/terrain-cache/`.
The build lock is outside the delivery tree. Upload all immutable delivery files
before `manifest.json`.
Enable the same cross-origin GET/HEAD access as other chart archives. Immutable
files may use long-lived HTTP caching. The manifest must be revalidatable. Serve
`.dem` as octet-stream and `.terrain` as JSON or octet-stream. Do not apply
`Content-Encoding: gzip` to DEM containers.

Use the complete intended region list when updating deployed coverage.
Clients discover terrain independently of FAA chart cycles. Older offline
selections retain their saved resolution until refreshed.

## Detecting updates and resuming builds

Every online run reads the paginated USGS object listing, which supplies each
GeoTIFF and metadata XML file's ETag, byte length, and last-modified time. There is
no interval during which source freshness checks are silently skipped.

- An unchanged URL, strong ETag, and size reuse the existing file after verifying
  its local SHA-256. ETags are opaque version identifiers, not assumed to be MD5s.
- Changed or newly available files are downloaded with `If-Match` to pin the
  discovered revision. The shared streaming downloader retries transient failures
  and resumes partial transfers. Each partial belongs to one exact object version.
- XML metadata revisions are checked independently. A metadata-only update does
  not redownload the GeoTIFF or rerun elevation processing.
- Raster and XML footprints must match the named one-degree tile, allowing a
  one-arc-minute border margin, including on cache reuse. Border widths vary,
  and some XML retains a wider legacy border. Discovery uses that conservative
  envelope. Measured raster bounds determine build dependencies and recorded
  source coverage.
- Source files and completed output batches are checkpointed immediately. A later
  failure leaves the published manifest intact. Rerunning reuses completed work.
- Output batch fingerprints include source content hashes, geometry, the GDAL
  version, and a processing version. Only affected batches are rebuilt. Damaged
  output archives or build metadata are repaired from verified source files.
- If nothing changed, the published manifest and its `generatedAt` are preserved.
  A successful run still logs the freshness check and reuse counts.

The object listing and small metadata requests consume network traffic. Verified,
unchanged GeoTIFF bodies are not fetched again. Published immutable outputs are
compacted to the current manifest. Downloaded source revisions remain in the local
cache.

Use `--source-concurrency=4` for concurrent online input checks and
`--concurrency=1` for rendering. Both accept 1 to 16. These defaults limit
memory and CPU use. Higher rendering concurrency isolates GDAL scratch files
per batch, waits for all children at each level and preserves the same hashes.
Each completed batch is checkpointed for restart. The source inventory includes
separate XML and GeoTIFF ETags and lengths for lightweight update checks.

`--rebuild` regenerates derived packages while still reusing verified, current
GeoTIFFs. `--source-directory=DIR` imports local `.tif`/`.tiff` files with matching
FGDC `.xml` sidecars and performs no network requests. Local imports require the
same single-band, north-up NAD83 elevation-in-metres format as the USGS standard
product. Their content hashes detect changes. `--output=DIR` changes the build root.
Use `--reuse-current-sources` to verify the source files named by the current
terrain provenance and rebuild packages entirely from the local USGS cache.
`--source-provenance=FILE` selects a saved provenance file explicitly.

## Elevation processing and provenance

Numeric source elevations are mosaicked and reduced using GDAL's **maximum**
resampler onto an EPSG:4326 geographic grid anchored at longitude -180, latitude
90. Level 11 has 2.45-arc-second cells. Levels 10 through 1 double cell spacing at
each step. These levels are geographic overview levels, not Web Mercator zooms.
The same angular spacing applies in Alaska and the contiguous states.

Each output cell retains the maximum contributing valid source elevation, rounded
**upward** to the next whole metre (less than one metre of additional quantization).
Mosaics use the finest input resolution, and source overviews are disabled, so
neither an adjacent coarser raster nor averaged overviews remove source peaks
before the maximum reduction. This preserves peaks available in the 30-metre source.
Missing features cannot be recovered.
Processing groups up to 8×8 native tiles per GDAL call and extracts 2×2 archives.
GDAL runs only at the finest, 2.45-arc-second level. Coarser levels take the maximum
of each 2×2 group of child cells, preserving peaks without rereading the source
GeoTIFFs. Missing child archives remain NoData, so overview coverage follows the
packaged finest-level coverage. Completed batches are reported immediately.
Long-running raster batches also report elapsed time every 30 seconds.
Source NoData and uncovered areas use the reserved int16 value -32768. Padded cells
past the date line or poles remain missing. Unknown ocean/cross-border cells are
not invented as zero elevation. Coverage envelopes describe packaged grids, not a
promise that every sample inside them has USGS data.

Each archive also has an optional `surface` descriptor (`file`, `sha256`, `byteLength`)
pointing to a second `ZDEM0002` archive with identical zoom/x/y geometry. These heights
use GDAL bilinear resampling and nearest-metre quantization at the native level.
Coarser surface levels average four children, retaining NoData if any contributor is
unknown. Contour geometry and its band fills should use the same interpolated surface.
Sampled highs and viewport shading use the original maximum archive. Both files are
verified during checkpoint reuse. Damaged surface files are rebuilt too.

The schema and original maximum files remain compatible with existing readers.
Readers without surface support ignore the optional descriptor. Updated offline
downloaders must include the companion in their saved file plans. Rebuild terrain
and publish all new immutable files before replacing the manifest to enable the
surface data. Existing saved maximum-only terrain continues to work.

Source vertical datums are recorded from each USGS metadata XML. Heights retain
those native orthometric references, in metres. Convert to feet after decoding.
Horizontal reprojection explicitly disables automatic vertical shifts. This does **not**
normalize all regional datums to one geoid model. Ellipsoidal heights and metadata
with unknown/missing units are rejected. See the
[USGS datum documentation](https://www.usgs.gov/faqs/what-projection-horizontal-datum-vertical-datum-and-resolution-a-usgs-digital-elevation-model).

Each build publishes an immutable `<sha256>.terrain-sources.json` provenance file
containing source URLs, ETags, modification times, SHA-256 checksums, metadata
checksums, declared vertical datums, and processing details. The manifest references
this file by hash and byte length so the large inventory stays out of discovery.

## Delivery format, version 2

The manifest and indexes declare `schemaVersion: 2`, `encoding: int16-metres-gzip`,
`grid: EPSG:4326`, `resolutionArcSeconds: 2.45`, `minZoom: 1`, and `maxZoom: 11`.
At level `z`, cell spacing is `2.45 / 3600 * 2 ** (11 - z)` degrees in both axes.
Tile `(x, y)` starts at `(-180 + x * 256 * spacing, 90 - y * 256 * spacing)`.
The last tiles are padded where the global extent does not divide into whole tiles.

Each shard records `zoom`, `x`, `y` (aligned to 64 native tiles), `file`, `sha256`,
and `byteLength`. Each `.terrain` index contains at most 1,024 archive records.
Archives have even `x`/`y` origins and content-addressed `.dem` filenames.

A DEM contains four 256×256 grids in NW, NE, SW, SE order. Its 56-byte header starts
with ASCII `ZDEM0002`, then little-endian uint32 `zoom`, `x`, `y`, count `4`, and four
absolute uint32 offset/length pairs. The contiguous payloads are independent gzip
streams of 65,536 little-endian int16 metre values. Missing samples are -32768.
Archives are bounded to 2 MiB and indexes to 512 KiB.

ZLayer converts geographic elevations into the requested display tile in its
worker. Close-up map zooms reuse the same 2.45-arc-second data. Display pixel
footprints retain maxima from intersecting native cells. Higher display zooms do
not require additional packages. A bounded 8 MiB decoded geographic cache allows
neighbouring display tiles to share source grids.

Clients need support for 2.45 arc-seconds at level 11 before switching from
4.9 arc-seconds at level 10. Levels 1–10 retain their geometry. Source
GeoTIFFs can be reused. The browser generates route-dependent contours.

`test/slow/terrain.test.ts` exercises peak-preserving GDAL conversion, exact angular spacing, quadrant ordering,
negative/missing samples, source revision detection, unchanged and metadata-only
runs, selective rebuilds, interrupted updates, cache repair, local inputs, and
date-line selection. GDAL integration tests report an explicit skip if the CLI
tools are absent. Network tests use a simulated USGS object store.
