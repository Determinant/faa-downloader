# FAA Downloader

Build offline reference sites for FAR and AIM, plus chart and navigation data
for ZLayer. The outputs are for personal reference. Use current official FAA
publications and notices for operational decisions.

## Getting started

Use Node.js 24 or newer, npm, zip, unzip and xsltproc. Chart and terrain builds
need GDAL with GeoTIFF, ENVI, WebP and MBTiles support. Glide also uses
OGR, SQLite and GEOS. On NixOS, run `nix-shell -p libxslt gdal unzip zip`.

```sh
npm ci
npm run check
npm run test:unit
```

Run a single product from the repository root. For example, this checks both
FAA airspace layers and prepares the local airspace package.

```sh
npm run build:airspace
```

Output goes under `dist/`. Local commands leave the public sites untouched.
See [commands and prerequisites](docs/commands.md) for required inputs,
offline builds, GDAL configuration and troubleshooting.

## Products and schedules

The check frequency and the effective date answer different questions.
A successful daily check often reuses an existing edition. The
[update guide](docs/update-cycles.md) explains the 09:01 UTC cutoff, release
checks, source fingerprints, retention and dependencies across editions.

| Product | Scheduled check | Local command |
| --- | --- | --- |
| [Airspace](docs/airspace.md) | Daily | `npm run build:airspace` |
| [Obstacles](docs/obstacles.md) | Daily | `npm run build:obstacles` |
| [Filed routes](docs/route-history.md) | Daily | `npm run build:history` |
| [Navigation](docs/navigation.md) | Daily | `npm run build:charts -- --product=nav` |
| [Chart Supplement](docs/procedures.md#chart-supplement-airport-pages) | Daily | `npm run build:charts -- --product=cs` |
| [d-TPP](docs/procedures.md) | Daily | `npm run build:charts -- --product=tpp` |
| [VFR and IFR charts](docs/charts.md) | Daily | `npm run build:charts -- --product=raster` |
| [FAR](docs/readers.md#far-pwa) | Monthly on day 1 | `npm run build:reader -- --product=far` |
| [AIM](docs/readers.md#aim-mirror) | Monthly on day 2 | `npm run build:reader -- --product=aim` |
| [Terrain](docs/terrain.md) and [WMM](docs/navigation.md#geographic-magnetic-variation) | Monthly inventory and validity checks | `npm run check:updates -- --product=maintenance` |
| [Glide](docs/glide.md) | Manual only | `npm run build:glide` |

For a combined local build, `npm run build:charts` runs the dated products,
filed routes and obstacles. Each scheduled job has its own publication scope.
Prepare navigation before d-TPP so that chart associations can use matching
[terminal procedures](docs/terminal-data.md). Use the product dates in
`dist/charts/cycles.json` and follow the files named by each manifest.

The monthly reader commands prepare candidates under `dist/readers/`.
For standalone sites use `npm run build:far -- --release-dir=dist/far-site`
with a fresh destination or `npm run build:aim`. Keep source and intermediate
files private. See [reader publication](docs/readers.md) and
[FAR regression checks](docs/far-regression.md).

## Development

Root TypeScript files and `tools/` provide command entry points. Each product
has a directory under `lib/`. Common file, download, scheduling and GDAL
utilities live in `lib/shared/`. Source definitions and reviewed inputs live
in `data/`. Test fixtures and helpers are under `test/`.

| Command | Coverage |
| --- | --- |
| `npm run check` | TypeScript checks, including unused locals and parameters |
| `npm run test:unit` | Parsing, calculations, source rules and small fixtures |
| `npm run test:integration` | Filesystem, downloader, reader and GDAL integration |
| `npm run test:slow` | Computationally intensive Glide and terrain fixtures |
| `npm run test:release` | Release validation, interruptions, cache reuse and edition changes |
| `npm run test:rollover` | [Offline edition replay](docs/commands.md#cycle-rollover-tests) from the release suite |
| `npm test` | All four suites |

Before deploying, run `npm run check`, `npm test` and `git diff --check`.
The optional private `ops/` checkout has its own Git history and tests.
Run `npm --prefix ops run check` and `npm --prefix ops test` there.
Deployment uses both committed revisions.

See [data sources](docs/commands.md#data-sources) and
[third-party notices](THIRD_PARTY_NOTICES.md).
