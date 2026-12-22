# FAA Downloader

Build offline FAR and AIM readers, charts and navigation data for ZLayer.
These are personal reference copies. Use current official FAA publications
and notices for operational decisions.

## Getting started

Use Node.js 24 or newer and npm. From the repository root, install dependencies
and run the quick checks. These steps require no FAA downloads.

```sh
npm ci
npm run check
npm run test:unit
```

For a first online build, try `npm run build:airspace`. It checks both FAA
layers and writes `dist/charts/airspace/manifest.json` and its data files.
No chart build is required. See [tools and prerequisites](docs/commands.md)
before building PDFs, rasters or readers.

## Choose a build

These commands work **locally** under `dist/`. Publishing is a separate step.
The [update guide](docs/update-cycles.md) explains check costs, effective
dates and manual reviews.

### Products checked daily

A daily check can reuse the current edition. Build navigation before d-TPP.

| Product | Run from the repository root | What to expect |
| --- | --- | --- |
| [Airspace](docs/airspace.md) | `npm run build:airspace` | Class B/C/D and special-use airspace |
| [Obstacles](docs/obstacles.md) | `npm run build:obstacles` | Daily DOF snapshot and index |
| [Filed routes](docs/route-history.md) | `npm run build:history` | Prepare AQ history for matching navigation |
| [Navigation](docs/navigation.md) | `npm run build:charts -- --product=nav` | NASR, CIFP, WMM and any prepared history |
| [d-TPP](docs/procedures.md) | `npm run build:charts -- --product=tpp` | Requires navigation for the same edition |
| [Chart Supplement](docs/procedures.md#chart-supplement-airport-pages) | `npm run build:charts -- --product=cs` | Books and airport page catalog |
| [VFR and IFR charts](docs/charts.md) | `npm run build:charts -- --product=raster` | Large downloads and GDAL tiling |

Each of the four `--product` commands writes one dated product and a receipt
in `dist/checks/`. To update the local index in `dist/charts/cycles.json`,
run `npm run build:chart-cycles`.

For a **combined build**, `npm run build:charts` runs all four dated products,
filed routes and obstacles, then refreshes the local index. Run airspace
separately. With [existing inputs](docs/commands.md#rebuild-from-existing-files)
you can reindex PDFs, repair a tile or assemble packages individually.

### Monthly readers and manual builds

| Product | Local site or estimate | Scheduled work |
| --- | --- | --- |
| [FAR](docs/readers.md#far-pwa) | `npm run build:far -- --release-dir=dist/far-site` | Check and publish changes on day 1 |
| [AIM](docs/readers.md#aim-mirror) | `npm run build:aim` | Check and publish changes on day 2 |
| [Terrain](docs/terrain.md) | `npm run build:terrain -- --estimate` | Monthly inventory check. Rebuild manually. |
| [Glide](docs/glide.md) | `npm run build:glide -- --estimate` | Manual only. The estimate downloads no inputs. |

Use a fresh FAR release directory each time. AIM replaces its local mirror.
Even a [source-only check](docs/readers.md) scans AIM pages and linked assets.

[Monthly maintenance](docs/update-cycles.md#monthly-maintenance) checks terrain,
the World Magnetic Model (WMM) and AQ storage. It requires an existing terrain
manifest and source inventory.

## Development

Run `npm run check`, `npm test` and `git diff --check` before deployment.
For focused runs, see the [test suites](docs/commands.md#tests). Root scripts
and `tools/` are entry points. Product modules live under `lib/`, shared utilities
under `lib/shared/`, reviewed inputs under `data/` and fixtures under `test/fixtures/`.

The private `ops/` checkout has separate tests and its own Git history.
Deployment uses the committed versions of both repositories.

[Data sources](docs/commands.md#data-sources) · [Third-party notices](THIRD_PARTY_NOTICES.md)
