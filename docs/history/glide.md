# Glide measurements and experiments

These results describe specific inputs and implementation versions. For
current commands, use [Glide preparation](../glide.md). For the data format,
see [shared delivery](../glide-delivery.md). The [October 2026 client prototype](glide-client-performance-handoff.md)
has separate rendering measurements.

## December 23, 2026 · short purple fits

This comparison with `49707c5` measures the search on a **substitute cover mask**. USGS MRLC returned HTTP 500 during cover acquisition. We used
an identical test mask for both searches across the [six review windows](../../data/glide-review-scenes.json).

The 31 chunks used 10 m grids and the usual halos. We reduced USGS 3DEP
1/3 arc-second elevation to native extrema and used ESA WorldCover 2021
v200 grassland and cropland, plus bare ground for purple. This substituted
for NLCD, canopy, shrub and mapped-ground reconciliation. We applied the
regular hazard masks with Overture 2026-12-16.0 and FAA DOF 2026-12-22.

| Window | Chunks | Green, both | Purple before | Purple after | 1 NM groups, both tiers |
| --- | ---: | ---: | ---: | ---: | ---: |
| East Bay | 9 | 0 | 163 | 181 | 39 → 43 |
| SF coast | 4 | 0 | 34 | 37 | 9 → 10 |
| LA basin | 8 | 1 | 130 | 141 | 25 → 25 |
| Salida | 4 | 11 | 385 | 403 | 9 → 9 |
| Leadville | 4 | 9 | 349 | 370 | 22 → 22 |
| Key West | 2 | 0 | 13 | 13 | 2 → 2 |

Every original pre-merge record survived unchanged. All 71 additions
measured 604 ft long. Of these, 64 were 60 ft wide and seven were 100 ft
wide. After merging within each window and degree shard, 1,093 records
became 1,163. The merged polygons passed geometry validation.

Local cross grade exceeded 6% on 40 additions and 12% on one. This
diagnostic uses adjacent cells and differs from the 3 × 3 fitted plane.
Twelve Key West fit centers were in the Boca Chica vicinity window.
Counts cannot establish independent options, safety or injury outcomes.

Separately, the [read-only obstacle audit](../glide.md#check-obstacle-changes)
checked the October 4 published fits against the December 22 DOF. None of
784 fit centers in these six windows had a buffer overlap. Three additional
agricultural windows had 20 affected fits among 31,730. The 42 pairs involved
28 distinct points. No point itself lay inside a fit. The publication's
original source inventory was incomplete, so these are review leads.

## Overview sampling

Run `npm run measure:glide-overview` for the analytic sampling probe: 600 m long
rectangles at 25°, 40° and 49° latitude, with twelve grid alignments. For 300 m
width, maximum area error before byte quantization is about 9.6% at z10 and 3.9%
at z11. At 18.288 m width, some z10 alignments disappear entirely; the tested z11
maximum error is still about 84.9%. These are synthetic sampling measurements,
not national accuracy estimates. The z10 default is for broad density browsing;
detail supplies precise narrow openings. No mobile-device performance claim is
established by publisher tests.

## National packaging measurement

The 2026-10-03 schema-8 publication, input SHA
`9e835a53f71b857a1ed10269cb84f51c300be6f78172eee868b398faa991381f`,
was repackaged with default regions and overview z0–10:

| Component | Active bytes |
| --- | ---: |
| Detail archives, including directories | 3,875,402,209 |
| Overview archives, including directories | 313,486,630 |
| Indexes, regions, coverage, provenance, discovery and snapshot | 110,466,333 |
| **Complete active release** | **4,299,355,172** |

All **5,857,373** input records are retained exactly, across **69,640** detail
blocks. There are **16,050** overview tiles and **2,832** shared archives in total.
Median detail raw size is **266,009 bytes**; p95 is **403,293 bytes**. The 294 large
singletons have an observed maximum of **390,254 vertices** and **2,488,054 raw
bytes**. No detail record exceeds the declared exception bounds.

Compressed detail members alone grew from 3,813,597,769 to 3,849,414,945 bytes
(about 0.94%); archive directories and the overview/index products account for
the remaining growth. The overview exceeds the initial 150 MB planning target,
but the complete release stays about 700 MB below the strict 5 GB ceiling. These
measurements apply to this frozen input; future datasets and z11 must pass their
own full-release size check. No phone rendering timings were measured here.

## Reference coverage and remaining limitations

A predecessor of the current strategy was reviewed on **31 chunks across six scenes** on
2026-10-02, before the v1 label reset. Exact bounds, source identities, code hashes,
reports, replay evidence and screenshots are in
`dist/glide-preview/v20-review/`; matching v1 samples are in the dashboard.

| Scene | Purple areas | Marked known-land area | Sampled land within 3 NM of a witness |
| --- | ---: | ---: | ---: |
| Oakland–Concord / East Bay | 160 | 0.77% | 99.6% |
| SF coast | 28 | 0.72% | 93.0% |
| LA basins/coast | 93 | 0.54% | 84.7% |
| Key West / surroundings | 6 | 0.49% | 91.2% |
| Salida / Arkansas Valley | 370 | 7.35% | 98.1% |
| Leadville valley | 179 | 2.72% | 92.2% |

Proximity uses a 500 m known-land sample and distance to a qualification midpoint;
it is **not glide reachability** and ignores terrain barriers/approaches. These
selected scenes do not estimate national coverage or validate actual landability.
Green witnesses, flags and polygon coordinates were unchanged in that strategy
comparison. The six samples together compressed to about 276 KiB; national size
has not been established by those samples.

Key West has one short off-airport candidate (636 × 100 ft) on the north side;
the other five are Boca Chica infields. Smathers Beach still has none. A narrow
Bay pond-edge candidate remains suspect against the aerial background: source
bare classification lies outside mapped wetland/water exclusions. Adding mapped
wetlands removed other candidates but did not resolve that boundary disagreement.
These counterexamples remain in the gallery. More candidates alone do not prove
better recommendations, and purple must continue to communicate uncertainty.

### Geometry performance check

On 2026-10-03, replaying display reduction on three already processed local
chunks (269 polygons, 85,649 input vertices) gave the following results. Each
timing is the median of three runs with persistent native GDAL; source acquisition,
raster screening, fit search and final assembly are excluded. All holes were
protected because a cached polygon alone cannot establish why a hole exists.

| Chunk | Previous display time | Updated display time | Previous / updated vertices |
| --- | ---: | ---: | ---: |
| `conus-w100-n26--793-211` | 380 ms | 97 ms | 12,153 / 9,802 |
| `conus-w86-n30--688-242` | 193 ms | 55 ms | 6,543 / 5,534 |
| `conus-w99-n30--792-247` | 2,141 ms | 281 ms | 66,806 / 61,245 |

With the [shape protections](../glide-screening.md#fit-and-displayed-area), this sample's display pass was about **6.3×
faster**, with **10.4% fewer vertices** and **7.3% less gzip JSON** than the original
clipped topology simplifier. All 269 records, 1,161 holes,
qualification tuples and flags remained. These are incremental reductions on
already generalized inputs, not estimates of national build time or final package
size. Replaying already generalized inputs cannot restore previously removed
shape vertices or measure the cost of early polygon simplification. The repeated
display simplify/intersection evaluations were avoidable work; the early 10 m
polygon reduction now runs once per candidate. The 10 m raster preparation and
full-footprint searches still run independently.

### Completed publication and screening refinement

The earlier national schema-8 publication completed. Its original and interrupted
stricter-run checkpoints may be mixed, as recorded for that first upload.
Those historical samples are not evidence of current-policy coverage.

The changes from **`glide/obstacle-screening`** are now incorporated into the main
working tree, with corrected ordinary-obstacle classification, connected-opening
recovery and corroborated cover disagreement handling. Green criteria and purple
minimum dimensions, terrain bands and shrub bands have not changed.

Those screening refinements required new analysis; the crane query change also
invalidated its affected mapped subsets. That historical mixed-policy exception
does not authorize arbitrary old checkpoints today. Current reuse follows the
[explicit revision and pinned compatibility profile](../glide-recovery.md#build-and-cache-behavior),
plus matching source identities. Code edits alone no longer trigger reanalysis.
Existing published data stays readable until replacement analysis, assembly and
atomic publication succeed.

### Refinement spot checks

One existing 1/8-degree chunk per scene was reprocessed from cached published
sources without changing production checkpoints. Counts below are qualified
polygon records before assembly, not land coverage or independent landing options.
The baseline is the completed build's possibly mixed-policy checkpoint.

- East Bay hills (`conus-w123-n37--977-303`): **20 → 12**.
- SF coast (`conus-w123-n37--980-302`): **7 → 5**.
- LA basin (`conus-w119-n34--948-273`): **27 → 20**.
- Key West (`conus-w82-n24--655-196`): **0 → 0**. FAA obstacle buffers exclude
  9,105 of the 9,743 cover-eligible grid cells; exclusion counts include the halo
  and overlap other hazard sources. No candidate was manufactured to fill this gap.
- Colorado/Salida (`conus-w107-n38--849-308`): **212 → 199**, including one
  corroborated cover-disagreement patch.
- Colorado/Leadville (`conus-w107-n39--851-314`): **26 → 26**.

These results include the restored obstacle policy and other refinements together;
they do not isolate the connected-opening fix or predict national coverage.
A separate regression checks two fields connected through broader terrain: both
surviving gentle openings retain independent fits, while an undersized detached
remnant remains unmarked. Green thresholds and purple floors stay unchanged.

Saved `refinement-*` samples are in `dist/glide-preview/samples/` and appear in
the existing dashboard after reload. Raw before/after counts and overlapping
polygon-area sums are in `dist/glide-preview/refinement-report.json`; those sums
are not union area or a coverage percentage. No national rebuild was run for this
review, and the completed publication's manifest checksum is unchanged.

## Proposed experiments

Investigate specific missing openings before changing
thresholds. The existing 10 m corroboration can still lose openings to coarse
forest/canopy evidence or a missing mapped-open annotation. Test recovery rules
separately: low-canopy openings without a positive mapped-grass annotation, then
corroborated forest disagreements within the existing purple canopy allowance.
These are experiments, not current policy. Recovered ground should remain purple;
required evidence, explicit exclusions, terrain, hazards and full-fit checks still
apply. Cases beyond those canopy limits need evidence locating the trees within
the coarse pixel, rather than a blanket threshold increase.

Review a small, repeatable set of missing openings and inspect both recovered fits
and unwanted additions. Success means more useful places for an unfamiliar pilot
to consider, with understandable compromises; measured improvement should guide
further changes.
