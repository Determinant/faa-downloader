# Build commands and data sources

Start with [one product](../README.md#choose-a-build) or use this page to
work from existing files. Run commands from the repository root. For scripts
that accept a build root, append `-- --output=DIR` to use it instead of `dist/`.
Keep trial builds separate from existing coverage.

## Tools and prerequisites

All commands use Node.js 24+ and `npm ci`. Install the additional tools on PATH
for the work you plan to run.

| Task | Tools |
| --- | --- |
| FAR HTML and graphics | `xsltproc` from libxslt and `unzip` |
| NASR, CIFP, obstacles and raster archives | `unzip` |
| Chart tiles | GDAL with WebP and MBTiles, including `gdalinfo`, `gdal_translate`, `gdalwarp` and `gdaladdo` |
| Terrain | GDAL with GeoTIFF and ENVI, including `gdalbuildvrt` |
| Glide analysis | [GDAL, OGR and source requirements](glide.md#running-the-builder) |
| Full test suite | Build tools, `zip` for fixtures and `openssl` for the local HTTPS test |

On NixOS, use `nix-shell -p libxslt gdal unzip zip openssl`.

### GDAL

The [worker pool](../lib/shared/gdal.ts) loads the installed GDAL library with
`koffi`. Keep the CLI and library versions aligned. Use `GDAL_LIBRARY` for an
explicit library path, `GDAL_BACKEND=native` to require the library or
`GDAL_BACKEND=cli` for the slower command-line fallback.

## Rebuild from existing files

Choose the smallest operation that matches the inputs on disk. The
[publisher](update-cycles.md#retention-and-publication) maintains the public
chart index separately.

| Task | Required local files | Command |
| --- | --- | --- |
| Refresh the local date lists | Product manifests or catalogs | `npm run build:chart-cycles` |
| Rebuild one sheet | Reviewed GeoTIFF | `npm run build:charts -- --tile=PATH` |
| Verify sheet metadata | TIFFs, sheet MBTiles and receipts | `npm run build:chart-manifests` |
| Package offline regions | Verified sheets and sheet manifest | `npm run build:chart-packages` |
| Index d-TPP pages | Local books for page targets | `npm run build:procedures` |
| Index Supplement pages | Regional PDF books | `npm run build:supplements` |

The two PDF commands can fetch XML. For offline use, add `-- --source-xml=FILE`.
For complete book downloads, use the [dated builds](procedures.md#build).
Manifest verification can [move old layouts](charts.md#storage-and-migration).

- [Navigation](navigation.md#rebuilding-navigation) needs eight NASR ZIPs
  and matching CIFP. Add a local AQ file to include history.
- [FAR](readers.md#far-source-options) can reuse retained XML and graphics.
- [Terrain](terrain.md#detecting-updates-and-resuming-builds) can rebuild
  from verified source files.
- [Glide](glide.md#repackage-a-completed-publication) can repackage an
  existing publication without downloading sources or screening again.

## Tests

| Command | Coverage |
| --- | --- |
| `npm run check` | TypeScript including unused locals and parameters |
| `npm run test:unit` | Parsing, calculations and small fixtures |
| `npm run test:integration` | Files, downloads, readers and GDAL |
| `npm run test:slow` | More expensive Glide and terrain fixtures |
| `npm run test:release` | Release validation, interruptions, cache reuse and rollover |
| `npm test` | All four suites |

The Glide preview and GDAL HTTPS tests start temporary servers on
`127.0.0.1`. Run them where local listeners are allowed.

The separate private checkout uses `npm --prefix ops run check` and
`npm --prefix ops test` from the application root.

### Cycle rollover tests

`npm run test:rollover` replays a full edition, a change notice, the next full
edition and a fresh notice-cycle install. Saved and modeled listings, a
prepared tile and small NASR, CIFP, XML, ZIP and PDF fixtures stand in for
national downloads. The suite checks cross-edition references, missing
downloads, interruption before publication and retries.

## Troubleshooting

| Symptom | Check first |
| --- | --- |
| A product built successfully but the date list is missing | Single-product commands write receipts. Run `npm run build:chart-cycles` for a local index. |
| TPP cannot find matching navigation | Run `npm run build:charts -- --product=nav` for the same edition and output root. |
| Maintenance cannot read `terrain/manifest.json` | [Point it at a chart root](update-cycles.md#monthly-maintenance) with terrain and provenance. |
| WebP or MBTiles driver error | Check `gdalinfo --formats`. |
| Reader works online only | Serve the complete site on localhost or HTTPS and [verify offline installation](readers.md#verify-the-offline-sites). |

## Data sources

- FAR current snapshots — [eCFR](https://www.ecfr.gov/)
- FAR annual editions — [GovInfo CFR collection](https://www.govinfo.gov/app/collection/cfr)
- AIM — [FAA AIM HTML publication](https://www.faa.gov/air_traffic/publications/atpubs/aim_html/)
- Charts — [FAA Aeronautical Information Services](https://aeronav.faa.gov/)
- Airports/navigation — [FAA 28-day NASR Subscription](https://www.faa.gov/air_traffic/flight_info/aeronav/aero_data/NASR_Subscription/)
- Obstacles — [FAA Daily Digital Obstacle File](https://www.faa.gov/air_traffic/flight_info/aeronav/digital_products/dailydof/)
- Procedures — [FAA digital TPP](https://www.faa.gov/air_traffic/flight_info/aeronav/digital_products/dtpp/)
- Historical filed-route frequencies — [Aeronautic AQ](https://aq.aeronautic.ai/), from its public [SQLite snapshot](https://aeronautiql.s3.amazonaws.com/databases/routes.sqlite.zst)

See [chart seam verification](chart-seams.md) for cutline sources and checks,
[terrain](terrain.md) for USGS data and [Glide inputs](glide-screening.md#processing-flow-and-automatic-inputs)
for land cover, vegetation and hazards. See [third-party notices](../THIRD_PARTY_NOTICES.md)
for license terms.
