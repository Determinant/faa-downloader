# Glide landing-area preparation

**Manual only.** A full run can take a long time. If you already have
polygons, [repackage them](#repackage-a-completed-publication) without
repeating source acquisition or screening.

The builder identifies experimental ground candidates for the Glide Planner.
Green marks preferred ground and purple marks conditional alternatives.
Screening cannot verify actual surface condition, approach clearance or
aircraft performance. ZLayer calculates reachability separately.

| What do you have? | Start here |
| --- | --- |
| No prior run | [Estimate or try a small area](#running-the-builder) |
| Incomplete analysis | [Resume the same build](#resume-analysis) |
| Completed chunks, interrupted merge or gzip | [Resume assembly](#resume-an-interrupted-assembly) |
| Completed polygon manifest and shards | [Repackage](#repackage-a-completed-publication) |
| Published polygons and a newer FAA obstacle file | [Check obstacle changes](#check-obstacle-changes) |
| Saved checkpoints to inspect | [Preview and review](#interactive-preview) |
| A damaged batch, old inventory or selected chunks to replay | [Advanced recovery](glide-recovery.md) |

For implementation details, see the [screening rules and sources](glide-screening.md),
[delivery formats](glide-delivery.md) and [historical measurements](history/glide.md).

## Running the builder

Use Node.js 24+ and GDAL 3.11+ with GeoTIFF, ENVI, GeoJSON/GeoJSONSeq,
GeoPackage, SQLite SQL and GEOS. DuckDB downloads its signed HTTP and
spatial extensions into the preparation cache on first use.

**Estimate first.** This counts regions and chunks, shows worker limits and
reports the delivery budget. It downloads no inputs. Actual output size,
candidate count and runtime depend on the sources.

```sh
npm run build:glide -- --estimate
```

For a small trial, keep `--output` separate. A bounded run replaces that
output's coverage with the specified area. Bounds are west, south, east, north.

```sh
npm run build:glide -- --bbox=-122.1,38.0,-122.0,38.1 --output=dist/glide-trial
```

For a **full contiguous US run**, execute `npm run build:glide`. The builder
acquires [automatic sources](glide-screening.md#processing-flow-and-automatic-inputs)
unless you supply [a custom inventory](glide-screening.md#optional-custom-source-inventory).
Review inputs and rule changes manually before starting. A separate obstacle
update does not refresh existing Glide results.

## Outputs

All paths are relative to the selected build root, normally `dist/`.

| Path | Contents |
| --- | --- |
| `glide-cache/` | Private sources, analysis checkpoints and assembly inventory |
| `charts/glide/` | Polygon manifest, provenance and gzip shards |
| `glide-packages/charts/glide/` | Separately staged shared delivery |
| `glide-preview/` | Local review reports and samples |

The shared delivery must stay **below 5,000,000,000 bytes** for the entire
active release. Caches and retained snapshots can be much larger. Use
`--max-bytes=BYTES` to tighten the budget, `--packages-output=ROOT` for a
separate staging root or `--skip-packaging` to stop after polygon assembly.
A stage that exceeds its budget retains its previous publication.

## Resume analysis

Stop the previous process and rerun the original command with the same
coverage and output root. Leave off `--rebuild` and `--refresh-sources`.
Completed chunks whose input identities still match are reusable.
Unfinished preparation may repeat.

### Source identity on restart

An ordinary restart checks upstream sources again, including FAA data.
A matching filename or feature count does not guarantee identical bytes.
A changed checksum can invalidate dependent chunks. See [cache identities](glide-recovery.md#build-and-cache-behavior)
for the exact reuse rules.

- `--refresh-sources` reacquires cached cover and map subsets, including
  corrections under an existing release label.
- `--rebuild` repeats screening using verified inputs. Reserve it for an
  intentional new analysis.
- `--assembly-only` bypasses discovery and screening once analysis is complete.

## Resume an interrupted assembly

```sh
npm run build:glide -- --assembly-only --skip-packaging
```

Use the original `--output` if different from `dist/`. With the saved
`glide-cache/assembly-input.json`, this reuses verified groups and gzip
batches, then writes the polygon manifest. Omit `--skip-packaging` to run
packaging afterwards. Missing or corrupt required analysis stops the run.

Without the inventory, [check the recovery requirements](glide-recovery.md#resume-an-older-assembly)
first. Digest-only checkpoints cannot establish the analyzed bounds.

## Repackage a completed publication

Use Node.js 24+ and a complete schema 8 or 9 polygon publication, including
provenance and all referenced shards. Default repackaging needs no GDAL,
original source data or screening. Keep input and output roots separate.

```sh
npm run build:glide-packages -- \
  --input=dist/charts/glide/manifest.json \
  --output=dist/glide-packaging-test

npm run build:glide-packages -- \
  --verify --output=dist/glide-packaging-test
```

The verified result is in `dist/glide-packaging-test/charts/glide/`.
Inspect `dist/glide-packaging-test/glide-package-cache/report.json` for
active bytes and the exact-detail digest. Rerun the first command to resume.
`--force-packaging` rebuilds packages from pinned geometry. It leaves
screening and assembly untouched.

See [verification and export](glide-delivery.md#repack-and-verify) for
region definitions, budgets, archive formats and active-only export.

## Check obstacle changes

Run this read-only check after refreshing the obstacles product. Both manifests,
Glide provenance and the selected shards must be available locally.

```sh
npm run --silent audit:glide-obstacles -- --scenes=data/glide-review-scenes.json > glide-audit.json
```

Omit `--scenes` to scan the whole publication. Use `--glide=<manifest.json>`
and `--obstacles=<manifest.json>` for inputs outside `dist/charts/`.
The audit verifies both datasets and compares FAA points against stored fit
rectangles using the current screening buffers. Each hit identifies the shard,
zero-based record index and obstacle. A hit calls for review, even if the
point itself lies outside the fit. This check does not reassess wires,
terrain, surface conditions, approach paths or alternate headings.
It never triggers a rebuild or publication.

## Interactive preview

Run `npm run preview:glide` and open [the local map](http://127.0.0.1:4177/).
For the trial above, run `npm run preview:glide -- --output=dist/glide-trial`.
Change the port with `--port=NUMBER`.

The preview refreshes every 30 seconds. Overview dots count saved chunks.
Zoom in and turn on the grid to see verified analysis bounds. Older results
without bounds can still show polygons. Expect overlap until the final merge.

Select a patch to inspect dimensions and flags. **In fit** marks evidence
inside the qualifying rectangle. **Area only** marks evidence elsewhere in
the patch. Unqualified flags describe the patch as a whole. Background maps
need internet. Historical samples are separate from live checkpoints.

Run `npm run review:glide` to generate a report and GeoJSON from saved
checkpoints. During a rebuild some checkpoints may still come from an
earlier run. Repeat the [geographic review](glide-screening.md#repeatable-geographic-review)
after completion.
