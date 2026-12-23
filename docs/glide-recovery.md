# Glide recovery and checkpoints

For routine restarts, use the [manual build guide](glide.md#resume-analysis).
Stop other builders in the same output root before repairing it. Keep the
existing cache until you have verified the replacement.

## Resume an older assembly

Use [assembly-only mode](glide.md#resume-an-interrupted-assembly) after
screening completes. New runs save `glide-cache/assembly-input.json`
before assembly, including provenance, chunk references and spool hashes.

For completed runs from before that inventory existed, the first assembly-only
invocation adopts the saved `analysis-v1/area-chunks/` and `ground-rejections/`
receipts. It requires exactly one checkpoint for every chunk of each included
region, checks polygon bytes against their receipts, and pins the selected inputs.
For an older custom/bounded run, supply the original `--sources=FILE` or `--bbox` on
that first invocation. Subsequent resumes use the pinned inventory. Regions with
no checkpoints remain unassessed. This older-run recovery records that historical
per-region source associations were not retained. It does not invent source
provenance or export a complete historical frozen snapshot. It can still publish
and package the recovered polygons. Keep the selected cache files until assembly
finishes. `--rebuild`, `--refresh-sources`, `--estimate`, `--concurrency`, and
`--region-concurrency` cannot be combined with this mode.

## Test final assembly without screening

For an interrupted build with a pinned `glide-cache/assembly-input.json`, inspect
every remaining assembly batch and collect all failures in one pass.

```sh
npm run audit:glide-assembly -- --assembly-concurrency=8
```

This uses the production assembler, saves successful gzip/group checkpoints for
the next resume, and writes `glide-cache/assembly-audit.json`. It does not publish
a manifest or read/download source assets. A failed batch does not prevent later
batches or groups from being checked, and a group with any failure never gets a
completion receipt. Exit status is nonzero if the report contains failures.
Existing completed groups are reused after their artifact hashes are checked.
Use `--output=ROOT` to select a different saved build.

## Rebuild selected chunks from cached sources

When exact per-region source metadata is available, a targeted plan can replay
specific analysis chunks and retain the rest of the assembly inventory.

```sh
node --import=tsx tools/glide-rebuild-chunks.ts --plan=dist/glide-cache/targeted-rebuild/plan.json --concurrency=16
npm run build:glide -- --assembly-only --skip-packaging --assembly-concurrency=16
```

The plan contains `schemaVersion: 1`, the pinned manifest's `inputSha256`, selected
chunk IDs in `chunks`, and resolved source `regions`. Every selected chunk's
historical source fingerprint must match, and source bytes are verified before
analysis. This command never discovers or downloads sources. Missing metadata
must be reconstructed and fingerprint-verified first. Directory names alone do
not establish which inputs produced a chunk.

Results are staged with receipts. Every original fit and its flags must survive,
and every replacement polygon must pass validation. Only after all selected
chunks succeed does the tool replace the pinned inventory and refresh the normal
analysis cache. The prior inventory and changed analysis files are backed up under
`glide-cache/targeted-rebuild/`. Assembly then reuses unaffected groups and batches.

## Reassemble a frozen analysis

Normal analysis builds now export a complete immutable snapshot and
`glide-cache/frozen/latest.json`, enumerating qualified original chunk patches,
verified empty chunks, historical rules/provenance and a frozen assembly baseline.
Select an immutable `*.analysis.json` when comparing several runs.

```sh
npm run build:glide-packages -- \
  --input=dist/glide-cache/frozen/latest.json \
  --reassemble --output=dist/glide-assembly-test
```

This explicit mode requires GDAL and runs/reuses final merge and assembly, then
packages its result. It does not acquire sources or screen terrain/cover/hazards.
Its cache key includes the selected snapshot, assembly implementation and GDAL
versions. It never substitutes the current screening rules for historical ones.
`--force-packaging` leaves completed assembly checkpoints reusable.

Assembly may change record boundaries, representative qualifications and IDs.
The report compares baseline/output record, ring, hole, vertex and tier counts,
plus order-independent fingerprints of exact records, boundary encodings, holes,
qualifications/flags and feature IDs. Encoding differences do not necessarily
mean different ground coverage. This is not a geometric-union equivalence test.
Lossless packaging starts from the newly assembled records in this mode.

An old `analysis-vN/` folder alone cannot establish a complete historical
snapshot. For completed chunks, [resume an older assembly](#resume-an-older-assembly).
For [exact repacking](glide.md#repackage-a-completed-publication), use the
published manifest. Recovery provenance is separate from the complete
historical inventory used by `--reassemble`.

## Parallelism and GDAL

| Option | Scope | Default upper bound |
| --- | --- | --- |
| `--concurrency=1..16` | Shared chunk workers | 16, half the logical CPUs and one worker per 4 GiB available RAM |
| `--region-concurrency=1..16` | Regions in flight | 8, worker count and one region per 8 GiB available RAM |
| `--assembly-concurrency=1..16` | Final assembly groups and GDAL pool | 4 or the region count, whichever is lower |

Each default uses the tightest limit, with at least one worker. Screening
workers exit before assembly starts. Changing the assembly limit preserves
analysis, merge and gzip checkpoints. A region waiting for hazards releases
its CPU slot without repeating terrain screening.

Remote DEM reads and local work have separate bounded GDAL pools. DuckDB
initializes extensions before concurrent GDAL startup. See [GDAL configuration](commands.md#gdal)
for the library and CLI options. TLS verification uses `CURL_CA_BUNDLE` or
`SSL_CERT_FILE` first, then `NIX_SSL_CERT_FILE` or an available host CA bundle.

## Build and cache behavior

- Source downloads and derived native masks have verified cache identities.
  Chunk checkpoints live in `glide-cache/analysis-v1/area-chunks/` and
  `ground-rejections/`. Receipts verify their input identity and output bytes.
- Analysis keys include source hashes/interpretation/coverage, rules, tool
  versions, chunk geometry and the explicit analysis revision from
  [glide-identity.ts](../lib/glide/glide-identity.ts). Ground-only rejection keys omit
  hazard identities. Full candidate keys include them. Only land-cover, fine-cover,
  canopy and mapped-ground dates affect these keys, because their relative recency
  affects cover reconciliation. Other dates remain in provenance.
- Revision 2 reruns candidate searches, including earlier searches that found
  nothing. Verified cover prechecks and pre-search terrain rejections retain
  revision 1 identities. Only those stages can reuse the October 3 legacy
  receipts or older all-dates keys. Original source downloads remain reusable.
- Assembly-only can finish a pinned revision 1 publication. A targeted rebuild
  requires matching analysis revisions. Recovery without an inventory records
  an unknown revision and incomplete source history.
- Bump `GLIDE_ANALYSIS_REVISION` in [glide-identity.ts](../lib/glide/glide-identity.ts)
  deliberately when changed analysis semantics invalidate saved results. Compatible
  performance edits leave it unchanged. Advance `PRECHECK_REVISION` when the
  early rejection logic changes. This revision is independent of public
  engine **v1**, record schema **9**, and delivery schema **1**.
  The historical v20→v1 label reset changed neither screening rules nor record
  encoding. Repackaging older publications preserves their original engine label.
- Each chunk is saved as it completes, before regional/final assembly. A later
  download or packaging failure does **not** require starting analysis over.
  Use `--assembly-only` once analysis is complete. Earlier failures can resume
  with the normal command, which reuses unchanged completed chunks. An already
  running process keeps its loaded code until restarted.
- Packaging has a separate identity. A shard-layout change rebuilds assembly
  without invalidating terrain/cover/hazard checkpoints. Merged batches are also
  checkpointed in `analysis-v1/area-shards/`.
- Finished gzip shards and their batch/group receipts persist in
  `analysis-v1/assembly/`, outside the temporary work directory. Each batch is
  committed before progress is reported. A restart verifies checksums and reuses
  completed groups without parsing, merging or compressing their polygons again.
  An interrupted group resumes from its saved gzip batches. Existing merge-only
  checkpoints need one encoding pass to populate this cache. Missing or corrupt
  gzip files are regenerated from verified merged polygons where available.
- The assembler processes regional spools in stable region and chunk order.
  Analysis temporary files are removed after use. A failed
  build drains active jobs and retains committed checkpoints and the previous
  published manifest.
- Content-addressed artifacts are published before the manifest swap. Old
  generations remain until `npm run clean:generated` verifies the active manifest
  and removes unreferenced managed files. Cached source originals remain.

For implementation details, see [fit and connected-ground search](../lib/glide/glide-analysis.ts),
[raster and hazard screening](../lib/glide/glide-raster.ts),
[polygon generation](../lib/glide/glide-areas.ts), and [display cleanup](../lib/glide/glide-display.ts).

### Restart limitations

Automatic discovery selects sources again on each run. The Overture/FAA
snapshot is held within that process, but a restart does **not** pin the preceding
run's source snapshot. FAA acquisition checks the provider even without
`--refresh-sources`. A changed source file checksum invalidates dependent chunks.
Ground-only rejections remain reusable when their own inputs still match.

A reordered upstream feature list can change a checksum even when every
feature is unchanged. The analysis revision controls code changes. It does
not pin automatic sources across restarts. Never bypass source verification.

### Reading progress

Progress percentages count completed **regions**, not estimated elapsed time.
Assembly logs distinguish `reused completed group`, reused gzip batches, reused
merged polygons, and newly merged/encoded batches, with elapsed time. The group
counter starts at zero on each run while cached groups are verified. It does not
mean their work is being repeated. Source/chunk verification and spool creation
still precede assembly, and new unions still require GDAL processing.
Per-chunk percentages use the whole analysis grid including halo and water.
Treat `qualified ground` as a grid-wide measure. The longest inspected
run can lie in the halo and is not an exhaustive maximum. Largest hazard losses
are counted against terrain-passing cells, overlap, and are diagnostic only.
Zero candidates can mean missing required coverage or rejection at one of these
stages. A zero count cannot rule out real options.
