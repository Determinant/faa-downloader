# FAA chart imagery and the local collection

For VFR and IFR imagery, build `raster`. This downloads the selected ZIPs,
extracts GeoTIFFs, renders sheet MBTiles with GDAL and packages them for
offline regions. Allow space for both the input cache and delivery files.

```sh
npm run build:charts -- --product=raster
```

For a **combined local collection**, run `npm run build:charts`. It includes
[navigation](navigation.md), [filed routes](route-history.md), [d-TPP and
Chart Supplement](procedures.md), [obstacles](obstacles.md) and a local
`cycles.json`. Add `-- --independent-feeds` to use prepared history and leave
obstacles to a separate job. [Airspace](airspace.md) always runs separately.

## Which files should I use?

The [daily jobs](update-cycles.md#daily-checks) select an effective edition
for each product. A directory date does not guarantee that all products exist.
Read the matching list in `dist/charts/cycles.json`, then open its first
eligible date and follow the exact filenames in that product's manifest.

| Product | Index field | Path below `dist/charts/<date>/` |
| --- | --- | --- |
| Imagery | `rasterCycles` | `mbtiles/manifest.json` |
| Navigation | `navCycles` | `nav/manifest.json` |
| Procedures | `tppCycles` | `tpp/manifest.json` |
| Supplements | `supplementCycles` | `cs/catalog.json` |

`cycles` is the union of those lists, newest first. Empty directories and
cached books alone add no dates. Resolve PDF URLs relative to their catalog
even when they point to a different date or product.

**After a single-product build**, check `dist/checks/<product>.json`.
Run `npm run build:chart-cycles` if you need a local discovery index.
The public [ZLayer chart feed](https://charts.tedyin.com/charts/) gets its
index from the [publisher](update-cycles.md#retention-and-publication).

## Downloads and recovery

Downloads and tiling each default to four workers. Adjust them independently
with `--concurrency=8 --tile-concurrency=4`. Stop competing builders before
cleanup or manual repair. Interrupted downloads stay in `.part` files and
resume when the server supports ranges for the same source version.

- `checking` means revalidation. `source unchanged` confirms reuse.
  An unchanged strong ETag and full length can avoid a redundant body even
  when a server returns HTTP 200. A weak tag or date alone is insufficient.
- Changed source bytes trigger downstream work. Without validators the
  downloader must fetch the file again. A failed replacement leaves the
  last valid download in place.
- Receipts bind input, output and configuration hashes. A warm build checks
  those identities before reusing TIFFs, MBTiles or packages. A missing
  tool or a corrupt archive stops validation. Inspect that error before
  forcing a rebuild.

### Tiling a local TIFF

Run the stages below in order after a sheet repair. For a stale receipt,
render the affected sheet again. Add `--force` to force a fresh render.

```sh
npm run build:charts -- --tile=dist/sources/YYYY-MM-DD/charts/chart.tif
npm run build:chart-manifests
npm run build:chart-packages
```

The manifest step reads actual sheet bounds and zoom limits with `gdalinfo`.
It requires matching source TIFFs and receipts. Packaging needs verified
sheet MBTiles and their manifest. Neither step downloads new editions.

## Storage and migration

Paths below are relative to the output root. Keep the private build tree
separate from the origin.

| Path | Contents |
| --- | --- |
| `charts/<date>/mbtiles/` | Delivery archives and their manifest |
| `mbtiles/<date>/` | Private sheet archives, receipts, `chart-manifest.json` and work files |
| `sources/<date>/` | Private TIFFs, source PDFs and navigation inputs |
| `zips/` | Download cache |
| `checks/` | Build receipts for the host publisher |

`build:chart-manifests` can relocate old sheet caches and flatten a nested
`mbtiles/packages/` directory. Conflicts stop the move. If validation stops
after a move, repair the sheet at its new path. Use `npm run clean:generated`
only on local build output to migrate or compact older layouts.

A combined run prunes after all stages succeed, then refreshes the index.
Set `--retain-cycles=3` to keep three completed editions per product.
More than three directories may remain because retained catalogs can still
need older books and their sources. See [retention rules](update-cycles.md#retention-and-publication).

## Spatial packages and offline regions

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

The schema 2 manifest lists file digests, sparse tile masks, source coverage
and named regions. A region includes every intersecting package at every
available zoom. Overlapping regions share files. These dependencies cover
imagery only.

Use `npm run build:chart-packages -- --regions=regions.json` for custom areas.
The combined builder accepts the same option. Each rectangle lists west,
south, east and north. Split regions crossing the date line into two rectangles.

```json
[{"id":"trip","title":"Trip area","bounds":[[-123,37,-122,38]]}]
```

Packaging is a separate, restartable stage. Reruns verify source and delivery-file
sizes and SHA-256 hashes, then reuse packages when sheet metadata, regions, archive
size limits, and the packaging version match. A refreshed source-manifest timestamp
alone does not trigger composition or rewrite the delivery manifest. Local receipts
also verify the delivery manifest itself. Missing outputs rebuild. Corrupt existing
archives fail verification. Use `npm run build:chart-packages -- --force` to recompose
verified inputs explicitly. Full chart builds apply the same checks to each cached
cycle, including older cycles.

Upload immutable packages before replacing the manifest. The local builder
can remove unreferenced packages after the switch. Retain files needed by
older clients on the public server.

Packaging work directories include the owning process ID. A retry removes directories
left by terminated processes, including their temporary source hard links, while keeping
live packagers' work. Older `.packages-work-*` directories without a process ID have
no verifiable owner and must be removed manually after all packagers have stopped.

## Coverage and cutlines

The configured raster footprint includes every FAA Sectional, all 34 Terminal Area
(TAC) sheets and 21 Flyway (FLY) sheets, and the main L01-L36 Low and H01-H12 High
conterminous U.S. IFR Enroute sheets. That gives 162 independently trimmed rasters in total.
Low and High publish as separate `ifr-low` and `ifr-high` tile layers, both included
in offline region dependencies wherever they intersect the region. The 30 TAC archives
include paired terminal sheets for Anchorage/Fairbanks, Denver/Colorado Springs,
Seattle/Portland, and Tampa/Orlando. Flyways are extracted only where the FAA provides
a georeferenced FLY sheet. The unreferenced Anchorage Graphic and New York VFR
Planning Charts images are excluded, as are displaced insets within chart sheets.
Multi-raster products and antimeridian-crossing panels are split into independently
trimmed MBTiles where required.

The TypeScript tiler clips charts to reviewed neatlines, expands palette
imagery when necessary, uses Lanczos reprojection and overview sampling, writes
quality-92 WebP MBTiles, and builds every display zoom ahead of publication. Browsers
read and cache these static artifacts. All rendering happens at build time.
Overview levels extend through factor 128 so high-density clients can retain
2× chart sampling at the widest supported map view.

See [cutline sources and seam checks](chart-seams.md) before adding a sheet
or changing a border. Repackaging cannot restore pixels removed during tiling.
