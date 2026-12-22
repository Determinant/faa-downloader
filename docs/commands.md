# Build commands and data sources

Run commands from the repository root. See the [update schedule](update-cycles.md) for automatic jobs and the [local setup](../README.md#getting-started) for dependencies.

## Targeted rebuilds and maintenance

Use these when updating one stage. The standalone commands and `build:charts`
share the same builders. Individual stages require the inputs listed here.
Paths are relative to `dist/` (or the selected `--output` root).

| Command | Inputs | Output and responsibility |
| --- | --- | --- |
| npm run build:nav | Downloads current NASR groups and AQ history, or uses explicit local sources | Publishes the complete cycle's `charts/<cycle>/nav/` bundle: map points, airways, preferred routes, SID/STAR sequences, and route history |
| npm run build:obstacles | Downloads the full FAA Daily DOF CSV ZIP, or uses `--source=FILE` | Publishes `charts/obstacles/manifest.json` and a compressed GeoJSON snapshot, independent of chart cycles |
| npm run build:airspace | Acquires complete FAA Class B/C/D and SUA with verified source editions, or uses `--source=SNAPSHOT.json` | Publishes immutable compressed volumes and `charts/airspace/manifest.json`, independently of chart cycles ([contract](airspace.md)) |
| npm run build:terrain | Checks current USGS 3DEP GeoTIFF revisions and downloads changed files, or imports local GeoTIFFs | Publishes paired 2.45-arc-second maximum and interpolated-surface elevation packages plus source provenance at `charts/terrain/`. Independent of chart cycles. Run `--estimate` for uncompressed geometry ([details](terrain.md)) |
| npm run build:glide | Automatically acquires CONUS elevation, cover, vegetation and mapped/FAA hazards with optional `--bbox` or `--sources` | Experimental connected landing areas. Green requires ≥2,000 × 200 ft. Purple targets 1,500 × 100 ft, down to 600 × 60 ft. See the [strategy and limits](glide.md#current-strategy), [shape simplification](glide.md#fit-and-displayed-area) and [resume caveat](glide.md#source-identity-on-restart). |
| npm run build:glide-packages -- --input=dist/charts/glide/manifest.json --output=dist/glide-packaging-test | Repackages completed schema-8/9 polygons from any engine version without source downloads or screening | Shared region archives, exact detail and numeric overview below 5 GB, staged separately. Use `--verify --output=ROOT` to check the completed release ([commands and format](glide.md#repackage-a-completed-publication)) |
| npm run preview:glide | Reads completed glide checkpoints while a build runs | Local interactive map at http://127.0.0.1:4177/ with satellite/street backgrounds, tier filters, inspection, and GeoJSON export ([details](glide.md#interactive-preview)) |
| npm run build:procedures | Downloads d-TPP XML or uses `--source-xml`. Indexes any existing TPP PDFs | Publishes `charts/<cycle>/tpp/` with plate URLs and available PDF page targets using local books |
| npm run build:supplements | Existing regional Chart Supplement PDFs plus cached/downloaded XML or `--source-xml` | Publishes `charts/<cycle>/cs/` airport page indexes using local books |
| npm run build:chart-packages | Verified sheet MBTiles and their manifests in `mbtiles/<cycle>/` | Publishes delivery archives and offline region indexes in `charts/<cycle>/mbtiles/` |
| npm run build:chart-manifests | Existing sheet MBTiles, receipts, and source TIFFs | Verifies sheets and refreshes `mbtiles/<cycle>/chart-manifest.json` and migrates legacy sheet and delivery layouts |
| npm run chart-cutlines | Reviewed chartmaker source and checked-in cutlines | Verifies or regenerates source coordinates during development |
| npm run check:chart-neatlines -- --sources=DIR | Reviewed September 3, 2026 IFR GeoTIFFs | Checks all 49 current IFR frames against source hashes, pixel coordinates and actual border ink |

Use `npm run build:charts -- --tile=PATH` for a single sheet. Run [layout migrations](charts.md#storage-and-migration) on local output before uploading.

## Data sources

- FAR current snapshots — [eCFR](https://www.ecfr.gov/)
- FAR annual editions — [GovInfo CFR collection](https://www.govinfo.gov/app/collection/cfr)
- AIM — [FAA AIM HTML publication](https://www.faa.gov/air_traffic/publications/atpubs/aim_html/)
- Charts — [FAA Aeronautical Information Services](https://aeronav.faa.gov/)
- Airports/navigation — [FAA 28-day NASR Subscription](https://www.faa.gov/air_traffic/flight_info/aeronav/aero_data/NASR_Subscription/)
- Obstacles — [FAA Daily Digital Obstacle File](https://www.faa.gov/air_traffic/flight_info/aeronav/digital_products/dailydof/)
- Procedures — [FAA digital TPP](https://www.faa.gov/air_traffic/flight_info/aeronav/digital_products/dtpp/)
- Historical filed-route frequencies — [Aeronautic AQ](https://aq.aeronautic.ai/), from its public [SQLite snapshot](https://aeronautiql.s3.amazonaws.com/databases/routes.sqlite.zst)

The FAR site displays the selected source date and scope. Chart jobs use the latest eligible FAA edition. Missing required rasters or books stop the affected national build. Standalone catalog tools support local subsets.

FAA chart GeoTIFFs contain the entire printed sheet, including collars, legends, and
insets that are not part of the accurately georeferenced main chart. The chart builder
clips every configured VFR and IFR raster to a reviewed neatline before reprojection
and MBTiles generation. The sectional and TAC cutlines are adapted
from the MIT-licensed [N129BZ/chartmaker](https://github.com/N129BZ/chartmaker)
project, with local inset corrections for the Miami and Puerto Rico TACs.
All 49 CONUS IFR low/high frames are measured from the FAA 2026-09-03 GeoTIFFs.
They retain the printed black border while excluding the surrounding scale rulers.
Insetting the mask inside that thick border creates geographic gaps between sheets.
IFR corners are joined in the FAA raster's Lambert projection so wide edges
follow the printed frame. See [chart seam verification](chart-seams.md) for
source identities, reference checks and the remaining source gaps. Flyway neatlines were
measured against the FAA 2026-09-03 rasters. A new VFR or IFR raster intentionally
fails tiling until its cutline is reviewed and added.
See [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) for the retained license notice.

## GDAL

Charts and glide share `lib/shared/gdal.ts`. Bounded persistent Node workers call the
installed GDAL library through `koffi`, without Python or a bundled GDAL copy.
Matching library/tool versions preserve existing glide checkpoints. Discovery
is automatic. `GDAL_LIBRARY` can select a library explicitly, `GDAL_BACKEND=native`
requires it, and `GDAL_BACKEND=cli` selects the slower command-line fallback.

## Cycle rollover tests

`npm run test:rollover` replays saved FAA directory listings with small
NASR/CIFP, XML, ZIP and PDF fixtures. It runs September 3 → October 1 change
notice → October 29 full edition, plus a fresh October install. The October 29
listings are modeled from the recorded publication formats. It checks discovery,
downloads, extraction, packaging, navigation and PDF catalogs together, including
carried-over source dates, cross-cycle file hashes, missing downloads, an
interruption before manifest publication, and successful retries. Every network
request must match a fixture. A single prepared tile replaces GDAL rendering.
The suite does not render nationwide rasters or rebuild daily obstacles/terrain.
It is also included in `npm test`. The normal chart build pins one selection
cutoff at startup so its stages cannot switch cycles across 09:01 UTC.

## Troubleshooting

| Symptom | Action |
| --- | --- |
| Missing xsltproc | Install libxslt and check PATH. |
| GDAL driver error | Check `gdalinfo --formats` for WebP and MBTiles support. |
| FAR part links return 404 | Serve the complete release directory at the reader root, including graphics, icons and vendor assets. |
| AIM worker fails to install | Serve the site through localhost or HTTPS. Service workers require a secure context. |
| Network error | Retry or use local [reader sources](readers.md#far-source-options). |
