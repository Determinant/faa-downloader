# Glide delivery formats

The [manual builder](glide.md#outputs) saves polygon shards and stages a
shared delivery separately. The two formats have different manifests and
consumers. Keep them in distinct output roots.

| Version | Meaning |
| --- | --- |
| Engine v1 | Analysis label and `glide-cache/analysis-v1/` |
| Source schema 8 or 9 | Polygon records accepted for repacking. New records use 9. |
| Polygon assembly version 3 | Internal `deliveryVersion` in [assembly checkpoints](../lib/glide/glide-assembly-resume.ts) |
| Shared delivery schema 1 | Public archives, region inventories and density overviews |

## Repack and verify

Start with the [repack and verification commands](glide.md#repackage-a-completed-publication).

The packager first copies and verifies a pinned input under
`OUTPUT/glide-package-cache/inputs/<manifest-sha>/`. Subsequent edits to original
files cannot affect that snapshot. The input manifest remains untouched.

Repacking preserves every coordinate delta, ring/hole, qualification, elevation,
available slope, flag, tier and multiplicity exactly as stored. Original IDs
remain `sourceShardSha256:recordIndex`. It does not clip at tile/state boundaries,
merge, simplify, reproject or requantize detail. Existing generalization cannot be
recovered from an already published feed. Numeric overview is an approximation.

Rerun the same command to resume interrupted work or repair missing outputs.
Verified detail blocks, overview masks and density tiles are reusable checkpoints.
Their identities include the shared chart tile-grid implementation, so grid changes
invalidate affected payloads without invalidating analysis.
`--force-packaging` regenerates those outputs using the same pinned geometry.
It never reruns analysis or assembly. `--concurrency=1..8` controls packaging
workers (default 4). Missing, corrupt, unsupported or incomplete input stops the
run. There is no automatic `--rebuild`.

`--regions=FILE` accepts the existing offline region format, an array of
`{id,title,bounds:[[west,south,east,north],...]}`. Default definitions come from
`data/terrain-regions.json`. Use split rectangles around the date line. Region
changes reuse the same encoded payloads. `--overview-zoom=10|11` selects the
finest density level. Compare runs using the same input and cache to reuse detail.

The report in `OUTPUT/glide-package-cache/report.json` lists source and snapshot hashes,
active and retained bytes, component totals, block size/complexity percentiles,
overview levels, large singletons, exact-detail digest, and stage counts including
zero downloads and zero analyzed chunks. This report stays outside the delivery.
The digest hashes each source's ordered `[originalId, tuple]` lines, then hashes
the source digest strings in input-manifest order. Exact equality is checked
against the input while encoding and reusing blocks. `--verify` independently
checks the final delivery graph, hashes, decoded bounds/counts and ID uniqueness.

## Shared glide delivery v1

The discovery discriminator is `product: "glide-packages", schemaVersion: 1`.
It is independent of `source.schemaVersion` (8 or 9), the original engine label,
`overview.version` and `packagingSha256`. `source` retains original rules and
metadata. Root `inputSha256` identifies the pinned publication, while
`source.inputSha256` remains its historical build identity. `generatedAt` retains
the source's calculation timestamp so identical fixed-input runs are deterministic.

```text
charts/glide/
  manifest.json
  snapshots/<sha256>.json
  indexes/<sha256>.json
  regions/<sha256>.json
  dependencies/<sha256>.json       # larger region inventories
  detail/<sha256>.gld
  overview/<sha256>.glo
  coverage/<sha256>.json
  provenance/<sha256>.json
```

Artifacts have `{file,bytes,sha256}` descriptors. Files are immutable and shared
across regions. A snapshot is byte-identical to discovery. Compute the discovery
SHA to find its snapshot. All artifacts precede the atomic discovery switch.
Root indexes reference bounded spatial pages rather than every polygon block.
Index pages contain archives, their actual bounds and block directories. Archive
and page bounds enclose every whole polygon, including cross-tile polygons.

Whole polygons receive one storage owner using their qualification midpoint's
z10 tile. Archives group nearby tiles using the chart grid's 8 × 8 roots and split
at size limits. Region selection uses actual archive bounds, not just owner tiles.
It can intentionally overfetch nearby blocks while retaining every intersecting
polygon without duplicating its storage.

| Unit | Version-1 bound |
| --- | --- |
| Complete active release | `< 5,000,000,000` bytes |
| Archive | 2 MiB including header/directory |
| Directory | 256 KiB, at most 512 blocks (publisher groups at most 128) |
| Ordinary detail block | 256 KiB gzip, 1 MiB raw, 65,536 vertices, 16,384 rings, 4,096 records |
| Explicit large singleton | 1,792 KiB gzip, 8 MiB raw, 524,288 vertices, 65,536 rings, exactly one record |
| Index/dependency page | 512 KiB, at most 512 archive/file entries |
| Region inventory | 512 KiB, larger file lists use dependency pages |
| Overview block | One 256 × 256 tile, 196,608 raw bytes |

An indivisible polygon exceeding ordinary raw/complexity limits can be marked
`oversized: true` and placed alone in its archive within the larger bound. The
national input contains such records. Silently changing their boundaries would
violate exact repacking. Clients must schedule these exceptional reads explicitly.
Records above the hard bounds fail publication rather than being discarded.

### Archive and block decoding

Serve `.gld` and `.glo` containers without outer compression.

| Bytes | Contents |
| --- | --- |
| 0–7 | ASCII `GLIDEP01` |
| 8–11 | Length of the JSON directory in bytes, unsigned little-endian integer |
| 12–15 | Reserved, all zero |

The UTF-8 JSON array immediately follows the
16-byte prefix. Its offsets start at zero relative to the payload after the
directory. Spatial index offsets and `readArchiveDirectory()` results are absolute
archive byte offsets. Payloads are contiguous independent gzip members.

Validate header/version, directory bounds, block counts/sizes and offsets before
reading or allocating. Read the selected member with `Blob.slice` or an equivalent
range operation, verify compressed length/SHA, inflate with the declared raw bound,
then check decoded counts/bounds. Neighboring members do not need decompression.
Do not apply HTTP `Content-Encoding: gzip` to the container.

Detail members use `{source,indices,areas}` to store the original shard SHA,
record indices and [unchanged tuples](#legacy-polygon-consumer-contract). Directory entries carry
schema, tile, actual bounds, compressed/raw sizes, SHA, records, vertices, rings,
tier counts and optional `oversized`. Index pages repeat the same entries with
absolute offsets. Geometry decoding remains independent of archive boundaries.

The [committed client fixture](../test/fixtures/glide-delivery-v1/README.md)
includes a complete manifest graph, shared regions, exact expected records,
holes and both tiers. The encoder/reader and independent verifier are in
`lib/glide/glide-package-archive.ts` and `lib/glide/glide-package-verify.ts`.

### Numeric overview

Each tile stores `[preferred, bestEffortOnly, prepared]` as three interleaved
unsigned bytes per pixel, row-major from north to south. Divide by 255 for sampled ground-area
fractions. Palette and opacity belong to the client. Preferred wins overlap,
including overlap across source shards. Holes remain excluded. The invariant is
`preferred + bestEffortOnly <= prepared <= 255`.

Use fixed Web Mercator tiles, 256 pixels square, zooms 0–10 by default. Zoom 11 is
optional. At the finest level, scan conversion samples 4 × 4 subcell centers per
pixel, unions tier masks before counting, and weights subrows by their spherical
ground area. Parents use area-weighted Float64 values, not previously rounded
bytes. Each published level is independently quantized, avoiding cumulative
rounding. Very small densities can still round to zero.

Prepared pixels describe source-region rectangles plus represented polygon
samples, **not per-pixel source completeness**. Prepared empty tiles are included.
An empty tile cannot establish whether the surface is usable. Outside prepared coverage is
unavailable. Original missing-evidence flags and provenance remain authoritative.

Read the [overview sampling measurements](history/glide.md#overview-sampling)
before interpreting density at low zoom. Inspect the detail layer for narrow
openings that the overview can miss.

### Region caching, retention and rollout

For a pinned region inventory, enumerate its inline `files`, or load all
`filePages` and enumerate their `files`. Save the inventory, dependency pages,
listed local index pages, shared archives, coverage and provenance. This closure
includes all advertised overview levels and detail, regardless of the viewport.
`downloadBytes` counts that closure once. The pinned root/snapshot is release-level
metadata, shared by region plans and accounted in the release total.

Coverage is `available`, `partial` or `unavailable` relative to declared source
rectangles. It is separate from dependency completeness. Alaska/Hawaii remain
unavailable for a CONUS source. Selection has no outward glide-range buffer beyond
the existing region envelopes. An origin at the border may require neighboring
regions for its full reachability area.

Save the selected snapshot with each offline plan. Protect files referenced
by other regions, staged downloads and earlier plans. Verify offline reload,
interrupted upgrades and overlapping-region removal in the client.

### Export an active release

Shared delivery cleanup preserves **all committed snapshots** and their dependencies.
It removes only failed/unreferenced artifacts. Reusing an output can therefore
retain extra generations beyond the active release budget. To obtain a clean
active-only export, choose a destination with no existing `charts/glide/`.

```sh
npm run build:glide-packages -- \
  --output=dist/glide-packaging-test --export-active=dist/glide-active-export
```

This verifies and copies just the active graph, without build caches or historical
snapshots. Exported artifact directories use mode `0755` and files use `0644` so
the web server can read them. For manual uploads, use
`rsync -rpt --chmod=Du=rwx,Dgo=rx,Fu=rw,Fgo=r --delay-updates`, upload immutable
files before `manifest.json`, and omit `--delete`. The permissions option also
repairs an existing destination created from a private temporary directory.
Cleanup preserves pinned releases. Before activation, verify that the target
ZLayer version can read the release and download offline regions.

## Legacy polygon consumer contract

Schema **9**, `status: experimental-candidates`,
`geometryMeaning: generalized-candidate-area`. ZLayer also reads legacy schemas
4–8 under their original dimensional/flag restrictions.

Each gzip file contains a JSON array of records in this format.

```text
[
  [lon1E6, lat1E6, lon2E6, lat2E6, widthFt, usableLengthFt, maximumElevationM, tier,
   alongGradePermille, crossGradePermille],
  [[lon0E6, lat0E6, deltaLon1E6, deltaLat1E6, ...], ...],
  flags
]
```

The first tuple is a contained qualification witness, not display geometry.
Coordinates are integer millionths of a degree. Elevation is the ceiling of the
maximum over the witness and numerical end allowance, in source MSL metres.
It is not the height of every point in the polygon. Wire tier **1 = purple**,
**2 = green**. These identifiers are not quality-priority ranks. The last two
integers are signed overall grades in per-mille (divide by 10 for percent),
along endpoint 1→2 and perpendicular to it. Legacy tuples contain eight values.
Schema 9 requires ten. Builder v1 remains the stable pre-release label.

The second item is a Polygon, exterior ring first then holes. Start each ring at
`(0,0)`, cumulatively add each integer pair and divide by 1e6. The closing vertex
is implicit. Render the supplied connected area, not a rectangle from the witness.

The manifest lists these `flags` values in `flagBits`.

| Bit value | Meaning |
| --- | --- |
| 1 | Cultivated surface, crop condition unverified |
| 2 | Shrub surface unverified |
| 4 | Broader shrub band (requires 2) |
| 8 | Canopy-model disagreement supported by independent open-ground evidence |
| 16 | Sloped or uneven ground |
| 32 | Developed open space |
| 64 | Reduced building or barrier setback |
| 128 | Bare or mixed surface unverified |
| 256 | Constrained fit or reduced ground clearance |
| 512 | Reduced obstacle exclusion |
| 1024 | Corroborated land-cover disagreement (purple only) |

Only crop bit 1 may appear on green. A purple fit shorter than 1,500 ft or narrower
than 100 ft must carry bit 256. Merging preserves compatible quality flags and
propagates crop uncertainty. Reject unsupported bits. A clear bit only rules
out that specific compromise. Surface condition remains unverified.

### Bounded spatial shards

One degree is an **assembly grouping**, not a guaranteed one-file delivery unit.
[glide-shards.ts](../lib/glide/glide-shards.ts) streams ordered regional spools into
merge batches targeting at most **8 MiB raw / 100,000 records**. A single original
polygon is indivisible and may exceed that merge target. Final file limits still
apply. Compatible patches are dissolved within each batch.

Assembly checks originals before union and checks the exact delivered polygons.
New analysis also checks validity and full-width fit containment **after** E6
rounding at both simplification stages. If a simplification fails those checks,
it retains the preceding screened outline and validates that fallback too. This
avoids creating precision defects that would later need lossy assembly cleanup.
Valid originals stay unchanged. For an invalid original, interpret its shell and
exclusion rings separately, make their topology valid, and subtract all exclusions.
Try that geometry at delivery precision, then an inward adjustment of one or two
coordinate-grid units if necessary. Accept exactly one connected polygon only when the final
encoded geometry is valid, remains inside that reference, intersects no exclusion,
contains the **full original fit**. Disconnected pieces without that fit are
removed. The display simplifier's 2% budget does not prevent cleanup of invalid
topology. If no valid piece contains the full fit, omit that invalid patch.
Every cleaned or omitted patch is logged with its fit and, for retained patches,
measured area loss. Stored analysis, fit metadata and flags remain unchanged.
Union operates on the cleaned copies, so it cannot restore discarded ground.
Unsupported defects and unrelated tool/I/O errors still stop delivery.

Assembly uses the merged polygons' GeoPackage R-tree to shortlist qualifications,
then applies the exact midpoint containment and quality ordering. An unmatched
union component is explicitly rejected or recovered from originals. A join must
never silently omit it. Valid-input cases in [glide-merge.ts](../lib/glide/glide-merge.ts)
are checked against the reference merger for identical polygons and delivery bytes.

A collection that exceeds **16 MiB raw**, **2 MiB gzip**, or **100,000 records** is
recursively split by the median qualification midpoint along its widest spatial
axis. Whole polygons retain their fits. If union creates an oversized or invalid
polygon, replace only that polygon with validated original patches of the same
quality whose bounds overlap it. Bounds include every possible contributor,
even when its fit midpoint lies elsewhere. Apply the same precision checks to
any invalid original needed by this fallback. A collapsed ring or unmatched
component uses the same polygon-local fallback. A null union uses validated
originals from the affected quality group. Missing replacements, an original
that exceeds a shard limit, and unrelated tool/I/O errors still fail explicitly.

All delivered polygons pass GEOS validation after encoding, including recovered
originals and cached merges. Polygon assembly version 3 preserves analysis identities.
Version-2 gzip batches and legacy merges are reusable after their original patches
validate. Batches containing invalid originals must be recomputed. An old union
could appear valid after silently omitting a disconnected component. Successful
new batches and completed groups remain resumable. The previous publication
remains intact until every group succeeds. Shard IDs are opaque. Clients must use
the manifest's actual polygon bounds, which can overlap and include halos.

Consumers union loaded areas across file boundaries, retaining quality flags,
so bounded server-side merge batches do not introduce visible internal outlines.
The manifest records hashes, raw/compressed bytes, counts, tier counts, provenance,
rules and assessed center coverage. ZLayer selects intersecting shards along the
route ±20 NM and retains decoded results across pan/zoom. It loads bounded local
subsets. The manifest
currently supports at most **10,000 shards**. An aggregate delivery budget is optional.

An absent shard inside coverage means no selected candidates, not certified
unusable land. Outside coverage means unassessed. Even an assessed rectangle can
contain unknown source pixels. No rasters, imagery, per-cell suitability grid or
hazard dataset is shipped with the polygons.
