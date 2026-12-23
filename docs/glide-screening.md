# Glide screening and inputs

See the [manual build guide](glide.md) for commands and the
[delivery reference](glide-delivery.md) for encoded records. The screening
policy lives in [glide-model.ts](../lib/glide/glide-model.ts).

## How candidates qualify

Find a straight fit in each connected opening, then display the surrounding
screened ground. The stored **qualification** (or witness) records that fit.

| Criterion | Green (preferred) | Purple (local last resort) |
| --- | --- | --- |
| Fit, length × width | At least **2,000 × 200 ft** | Target **1,500 × 100 ft**, minimum **600 × 60 ft** |
| Cover | Grass, pasture or crops with ≤5% canopy and 0% impervious cover | Adds conditional shrub, bare and developed-open cases |
| Terrain | Grade ≤2% with strict relief limits | Gentler ≤6% or broader ≤12% grade with bounded undulation and relief |
| Hazards | Buffered exclusions | Some smaller setbacks with full wire buffers and positional uncertainty |

1. **Screen cover, terrain, then hazards.** Reject unsuitable or unknown ground
   early. Missing required evidence cannot qualify it.
2. **Find each opening's own fit.** Prefer gentler terrain, then wider purple
   fits. Check whole rectangles with bounded heading refinement and early exits.
   Distant better fields never suppress local options. There is no national quota,
   global top-N selection or requirement to produce a candidate in every region.
3. **Display only connected ground in the qualifying terrain band.** Removing
   rougher connections can detach pieces. Each must independently qualify again.
   Green qualifies separately and draws above overlapping purple.
4. **Simplify after qualification.** Trim jagged edges and eligible tiny holes
   under full-fit, topology, area and shape checks. The early 10 m pass can bevel
   corners. The later pass pins surviving main shape points. Hazard, rejected-cover
   and unknown-terrain holes stay protected.

Poor nearby alternatives never relax required-data, unresolved-forest or terrain
exclusions, and purple fallback criteria never promote ground into green.

Save completed chunks, then assemble and publish polygons with qualifications,
compromise flags and provenance. These are experimental ground candidates, not
runways or aircraft stopping-distance calculations. Wind, aircraft performance,
approach clearance, actual vegetation and surface condition remain unverified.
Airport infields are included, so patch counts are not counts of independent
off-airport alternatives. Reachability is calculated separately by ZLayer.

## Screening criteria

### Land cover and vegetation

- Green accepts NLCD grass/herbaceous (71), pasture/hay (81) and cultivated land
  (82), Science TCC canopy **≤5%**, and impervious cover **0%**. Cultivated ground
  is flagged. Crop type and seasonal crop height are not classified.
- Purple also considers developed open space (21), bare substrate (31) and
  shrubland (52). More developed classes (22–24) need independent mapped or
  fine-raster open-ground corroboration. Water, wetland, unknown required cover
  and mapped excluded ground remain rejected. Conflicting forest evidence is
  handled only under the narrow corroboration rules below.
- Canopy **>5–20%** and impervious cover **>5–50%** require that corroboration and
  remain purple. Impervious cover **>0–5%** is purple without that extra evidence.
  Nothing above the respective 20%/50% ceilings passes. These are modeled pixel
  fractions, not proof that a particular landing line is free of trees/buildings.
- Positive corroboration comes from mapped grass/open ground or native WorldCover
  grass/crop pixels. Bare/beach evidence additionally needs NLCD bare evidence.
  WorldCover tree and water/wetland/mangrove flags are reduced independently by
  maximum. Water exclusions always win. A mapped beach label alone is insufficient.
- A coarse NLCD forest cell can be recovered only with **both** mapped grass/open
  ground and fine-raster grass/crop evidence, **≤5% canopy**, **≤5% impervious**,
  and no fine-raster or mapped exclusion. An older fine-raster tree classification
  can be recovered only with NLCD grass/pasture/crop, mapped grass/open ground,
  those same low canopy/impervious limits, and strictly newer NLCD, canopy and
  mapped-source dates. Missing dates never establish newer evidence. Both cases
  stay purple with flag **1024**. Source dates do not prove an individual mapped
  feature was recently surveyed. Mapped forest/wetland and fine water still win.
- Shrubland needs **both** RCMAP shrub cover and modeled mean height. Nested
  bands are **≤10% / 30 cm**, **≤20% / 50 cm**, and **≤60% / 100 cm**. All shrub
  areas remain purple, even with a long fit. Broader bands carry another flag.
  Height is the mean of the shrub-covered portion, not the tallest plant and
  not height multiplied by cover fraction. Missing paired data leaves shrubland
  unassessed. The manifest marks regions without both shrub source families.
  This is a regional availability flag, not a per-pixel completeness claim.

Classify source pixels before reprojection. Reduce eligibility by minimum and
exclusions by maximum, retaining excluded contributors instead of averaging
class codes. Use unmasked Science TCC. Processed NLCD tree cover masks
agricultural land to zero. The source models
can still miss individual trees, ditches, rocks, fences, trellises or changed crops.
There is no satellite-image analysis or computer vision in this build.

### Terrain and evenness

The landing analysis uses a **10 m metric grid** and bare-earth DEM source pixels
**≤12 m**, retaining the minimum and maximum contributing elevations. It does not
use the coarser maximum-elevation tiles published for the terrain/glide-range
plugins. Cover products can have native pixels up to 40 m. The automatic cover
products are generally 30 m, with supplemental WorldCover at 10 m.

- Green requires **≤2% neighboring-cell grade**, **≤0.5 m within-cell relief**,
  and **≤2 m total relief over the 3×3 neighborhood**. Grade uses the midpoint
  of each cell's retained elevation interval. Relief checks retain its extrema.
- Purple fits a least-squares plane to nine interval midpoints. The gentler band
  allows **≤6% grade / 0.75 m maximum plane residual**. The broader band allows
  **≤12% / 1.5 m**. Thus a steady hillside and an abrupt local break are assessed
  separately. Every contributing neighborhood cell must have known elevation.
- Native extrema remain checked in both purple bands. Let `span` be the sum of
  absolute fitted rises along the two 10 m cell axes, `R` the band's residual
  limit, and `C` its within-cell allowance (**1 m**, then **1.5 m**). Require
  `cellMax − cellMin ≤ C + span` and
  `neighborhoodMax − neighborhoodMin ≤ 2×span + 2×R + C`.
  The plane measures the DEM. It does not smooth or replace those elevations.

This detects modeled landform and relief, not wheel-scale surface smoothness.
No reduction method can retain an obstacle or bump absent from the source DEM.

### Hazards and margins

These distances precede the **1.01 numerical margin** and all-touched hazard
rasterization. Excluded cells can overlap across sources. Count the union.

| Hazard | Green | Purple |
| --- | --- | --- |
| Identified building footprint | 30 m | 20 m |
| Mapped ground barrier | 60 m | 10 m |
| Untyped building inventory | 60 m | 60 m |
| Power, communication or aerialway line, including distribution lines | 60 m | 60 m |
| Water | 30 m | 5 m |
| Road, rail or unknown transport class | 30 m | 30 m |
| Typed path | 10 m | 0 m |
| Steps | 10 m | 10 m |
| Identified ordinary point obstacle, base distance | 100 m | 30 m |
| Crane | 150 m | 150 m |
| Generic tower, potentially guyed mast or unknown obstacle type | 610 m | 610 m |

Ordinary point obstacles include buildings, control and transmission towers,
poles, tanks, fences, solar arrays, bridges and wind turbines. Mapped crane tags
override a generic class. Roads remain excluded.

For each point obstacle, take the larger of the base distance and **1.5 × AGL
height**, then add the full reported positional allowance. When accuracy is
missing, assume **30 m** for identified mapped sources and **1 NM** for FAA or
unspecified sources. Only identified sources can use the reduced purple base distance for
ordinary structures. Untyped sources keep 100 m. Both tiers use the full
positional allowance.

Buffers over **10 km** stop the build. Source queries extend **12 km** beyond
ownership bounds. Detailed analysis includes a **1.6 km halo** and hazards
outside the chunk whose buffers reach its grid.

Mapped wetlands, glaciers, scree, reefs and excluded land-use polygons also
block ground. Their mapped boundaries and completeness can be wrong. Absence
from a layer is not evidence of absence on the ground.

### Fit and displayed area

Four-connected eligible cells form patches. Touching only at a corner does not
join them. The optimistic size precheck may admit more possibilities, but cannot
approve any landing. Final search checks the **whole oriented footprint**, not
just its centerline or axis-aligned bounding box. It tries the component's
principal direction, cardinal directions, 10° heading steps and local 2°/4°
refinements. Parallel lines are sampled every 5 m and runs every 10 m.

Within each purple patch, search gentler terrain at 100 ft, then 60 ft width,
followed by the broader terrain at those widths. Among inspected fits, score
`min(lengthFt, 1500) × sqrt(widthFt)`, divided by 1.3 for the broader terrain band.
Stop at the first target-sized fit in preference order. The score ranks the
inspected options only. It cannot establish an optimum or predict landing success.

There is no extra operational end reserve (`endClearanceFt = 0`). A 1% numerical
margin and 2 m numerical end allowance remain. Green adds 10 m cover-boundary
clearance around the fit. Purple can use zero extra cover clearance and flags
that compromise. Hazard buffers remain separate. The inspected straight run is
capped at 2,000 m. The saved witness need not be the longest possible fit.

A center sample checks one full 10 m segment. If a purple patch has no
ordinary fit, the search can recover the checked half-segment at each end.
It first rechecks the entire rectangle with its margins. For example, a
continuous 190 × 30 m opening can yield a 604 × 60 ft fit. An intervening
exclusion still splits the run.

If that fails, try a minimum-length rectangle along the patch’s principal
axis. Check the centroid and offsets of ±1.25 m and ±2.5 m along that axis.
Each test uses the same width, terrain, exclusion and margin checks. This
bounded search can still miss a narrow opening between samples.

Each witness also retains its overall along/across grade, fitted to the existing
DEM interval midpoints within the inspected footprint. This adds no raster pass.
It is rounded to 0.1 percentage point and shown on inspection. It is not a maximum
local slope, recommended approach direction, or aircraft stopping calculation.
The local grade, residual and elevation-extrema checks still apply.

Local checkpoints record cell flags and crop counts for the nominal fit.
The preview and review report distinguish reduced obstacle exclusions inside
the fit from those elsewhere in its patch. Missing evidence stays unknown.
Published flags still describe the entire patch.

On the 10 m grid, review shows the largest adjacent elevation change and the
largest deviation from the midpoint of two opposite neighbors. The latter
distinguishes alternating relief from a constant slope. Peak local cross grade
uses adjacent right triangles projected across the fit. It can exceed the
3 × 3 plane grade. These diagnostics use cell elevation midpoints and do not
change tiers. They stay out of published shards.

### Display simplification

After qualification, polygonize connected ground and preserve a contained
qualification. Apply a 1 m inward buffer, then apply the practical early
**10 m topology-preserving simplification**, clipped to that inset geometry.
Accept only a valid single polygon retaining the complete qualification and
losing at most **2% of its input area**. Otherwise keep the inset input. Compute
the candidate once in a materialized SQL query before checking it. This reduces
raster stair steps before exporting vertices to JavaScript. It can bevel corners
within the tolerance. Exact preservation of every original corner is not required.

The following local display pass marks shape anchors on this generalized input.
Compact holes of at most **2,500 m² / 80 m span** may be omitted within a cumulative **2% area** budget
only when their bounding boxes contain no hazard, rejected cover, unknown DEM
or terrain that fails both purple bands. Small holes on otherwise eligible
terrain may disappear. A failed terrain cell keeps its hole visible.

Pin the outer boundary's north/south/east/west extent points and persistent turns
of **30° or more**, looking **80 m along the original boundary** on each side.
Also pin shallow corners of at least 1° between straight reaches, allowing 25 cm
of coordinate noise. These anchors protect broad bends, narrow-arm tips and
connection mouths even when their area is small relative to the whole region.

Only short inward shortcuts may change the remaining boundary. A changed edge
must span **at most 80 m** and stay within **15 m** of every skipped original
vertex. Exactly collinear vertices may be removed over longer straight runs.
Larger or long narrow holes keep their outlines from the early pass. Only compact
holes within the **2,500 m² / 80 m** limits receive local outline simplification. These
shortcuts enlarge exclusions rather than fill them. Cosmetic hole removal uses
the separate evidence checks above. Smaller holes and then the outer boundary
share a **2% removed-area budget**. Work per ring is bounded.

Accept only a valid single polygon inside the hole-filtered input, with the
full original witness retained and at most 2% net area change relative to this
pass's input. A rejected candidate retains the input. The two reduction passes
have separate 2% limits. The local pass preserves the anchors left by the early
10 m generalization instead of imposing exact original-vertex preservation.
Each SQL candidate is materialized once. Geometry checks use metric coordinates.
GeoJSON exports round to six decimal degrees. The displayed fill
is a generalized candidate area. It is not a clearance mask or evidence that
all points/headings within it qualify. See
[glide-areas.ts](../lib/glide/glide-areas.ts) and
[glide-display.ts](../lib/glide/glide-display.ts).

### Efficiency

The screening optimizations retain fit dimensions, terrain bands, hazard setbacks,
heading order, **5 m line spacing** and early exits.

- Skip rectangle lookup construction when no component can qualify. Omit a
  duplicate zero-margin cover check only after proving the fit mask already has
  known eligible cover. Positive margins and inconsistent masks keep that check.
- When terrain masks are identical, share their lookup and skip the repeated
  lower-ranked search. Lazily reuse raw centerline runs across widths for the
  same component, mask and heading, with a bounded cache. Every width still gets
  its exact footprint check.
- Skip components wholly outside chunk ownership. Preserve complete crossing
  components and their halo. The longest-run diagnostic excludes wholly external
  components.
- Buffer features with equal green/purple clearances once for both masks.
  Different clearances retain separate evaluations. Mixed sources use three
  raster passes to avoid duplicate geometry buffering. That tradeoff is not a
  universal speedup. Constant differing setbacks, including building footprints,
  still use two passes. Source loss counts measure the union of overlapping subsets.
- Compute each polygon-reduction candidate once in materialized SQL. Early
  outline reduction saves later vertex work under the shape checks above.

The [display benchmark](history/glide.md#geometry-performance-check) measured
one geometry stage. Measure fresh chunks separately from cache hits. Regional
complexity, source acquisition and final assembly all affect elapsed time.

Display generation currently shares the analysis checkpoint. Code-only display
changes take effect for newly calculated chunks. Use `--rebuild` or deliberately
bump the analysis revision to regenerate all outlines. Display rule changes also
invalidate analysis unless an exact compatibility migration is provided. Existing
publications and exact repackaging do not change until explicitly rebuilt.

## Processing flow and automatic inputs

1. Discover source versions and regional coverage. Classify cover first and run
   an optimistic regional presence check, including analysis halos. Empty regions
   skip later acquisition. Normal CONUS selection currently has 1,107 regions.
   `--estimate` reports the actual selected count without downloading inputs.
2. Assemble native cover/canopy/impervious evidence and optional corroboration.
   Reject chunks whose connected cover cannot possibly fit the purple minimum.
3. Reduce precision DEM to minima/maxima, calculate terrain bands once, and run
   another necessary size check. Rejected chunks skip hazard acquisition.
4. Acquire/validate hazards once per surviving region. Apply their buffered masks
   to the already computed surface, then search green and purple fits.
5. Save each completed chunk and diagnostics atomically. Polygonize and generalize
   qualified connected ground. Candidate-center ownership prevents neighboring
   chunks from owning the same fit.
6. Merge compatible candidate patches in bounded batches, partition delivery
   files as needed, validate source identities again and atomically publish the
   manifest. Only compact geometry, flags and metadata are delivered.

### Source families

- **USGS 3DEP 1/3-arc-second DEM** — catalog-discovered native-pixel windows,
  pinned with source identities. Metadata must declare metres and a
  non-ellipsoidal vertical datum. Missing precision coverage stays unassessed.
- **Annual NLCD cover/impervious** — latest discovered numerical MRLC WCS layers,
  native aligned 30 m subsets. XML/HTML error responses with HTTP 200 are retried
  and then fail. They cannot become empty or eligible ground.
- **USFS Science TCC** — unmasked canopy cover on the source’s native 30 m grid.
  If the image catalog returns ArcGIS code 499 (token required), read only the
  requested windows from the latest [Forest Service Science CONUS archive](https://data.fs.usda.gov/geodata/rastergateway/treecanopycover/index.php).
  The archive uses a different Albers projection. Verify its grid, numeric
  encoding, NoData and ETag. Processed NLCD canopy cannot replace Science TCC.
- **RCMAP shrub cover/height** — paired latest-year numerical subsets where shrub
  evidence is needed. The service supplies 30 m Web Mercator pixels. Outside its
  western footprint it cannot approve shrubland.
- **ESA WorldCover 2021 v200** — native 10 m COG subsets for open-ground
  corroboration and independent tree/water/wetland exclusions. Its age remains
  a source limitation, even when newer NLCD agrees.
- **Overture** — a pinned release of buildings, water, road/rail, power and other
  infrastructure, obstacles, land use and selected `land` features. Ground
  positives include mapped grass/open uses and beaches. Explicit exclusions win.
  Display-generalized `land_cover` polygons are not used as tree evidence.
- **FAA Daily DOF** — reuse the ordinary obstacle downloader's ZIP and prepared
  snapshot in `obstacles/` and `charts/obstacles/`. Glide builds a derived spatial
  index keyed by that snapshot, rather than downloading/converting DOF twice.

Successful empty vector queries are valid. Failed or skipped required queries
cannot approve candidates. Vector subsets stream through indexed GeoPackages and
GeoJSONSeq instead of loading an entire regional feature collection into memory.
Source attributions, dates, identities and interpretations are retained in
published provenance. Local file paths are omitted.

MRLC/RCMAP `GetCoverage` requests retry HTTP 404 up to **three attempts**, waiting
**5 then 10 seconds**. A 404 from these dynamically generated subsets can be
temporary. It does not by itself establish rate limiting (HTTP 429). A persistent
404 still stops acquisition and is never cached as missing/clear cover. Ordinary
file downloads retain their existing 404 behavior. This retry change preserves
source identities and completed analysis checkpoints.

## Optional custom source inventory

`--sources=FILE` replaces automatic acquisition for local data or reproducible
fixtures. It cannot accompany `--bbox`. See
[glide-sources.example.json](../data/glide-sources.example.json). Its placeholder
paths are not needed for a normal build.

Each region has nonoverlapping candidate-center `bounds` and `coverageBounds`
extending at least 12 km farther, in `[west,south,east,north]` WGS84 coordinates.
Every asset records name, date and attribution. Local paths are relative to the
inventory. Remote HTTPS inputs require pinned `sha256` and `bytes`. Sources must
retain their attribution/license obligations, including those of upstream maps.

Required raster families are `elevation`, `landcover`, `canopy` and `impervious`.
Required vectors are `buildings`, `powerlines`, `obstacles`, `water`, `roads`.
All vector families must have been acquired across the claimed coverage. Empty
means a successful empty query, not an omitted acquisition.

Raster assets must be self-contained, north-up, single-band GeoTIFFs without
scale/offset, with embedded validity masks/NoData and georeferencing. No external
sidecars or externally referenced VRTs. DEM values are metres MSL in a consistent
non-ellipsoidal datum. Datum conversion is the inventory producer's responsibility.
Numerical cover encodings and source-resolution limits match the criteria above.

Optional `shrubCover` and `shrubHeight` must be supplied together, aligned in
meaning/date. Without them shrubland cannot pass. `shrubTreeCover` remains readable
in legacy inventories but cannot override Science TCC. Optional `fineLandcover`
uses native WorldCover classes at ≤12 m. Optional `ground` assets declare
`groundSource: mapped` and `groundClass` **1 open / 2 bare-beach / 3 excluded**.
Positive mapped ground is inset by half the cell diagonal plus 0.1 m. Exclusions
expand 5 m and win overlaps. Bare corroboration still needs NLCD bare evidence.

Vectors use one valid georeferenced GeoJSON or GeoPackage layer per asset.
Retain obstacle `structureType`, AGL `heightAglFt`/`heightM`, and
`horizontalAccuracyCode`/`horizontalAccuracyM`. Declare
`obstacleSource: mapped | faa-dof`, `buildingSource: footprint | ground-barrier`,
and `roadSource: typed` when applicable. Untyped inventories keep conservative
interpretations. Null geometry or invalid/missing required products fail the build.

## Repeatable geographic review

Run `npm run review:glide` to read committed checkpoints without acquiring sources
or running terrain analysis. The six windows in
[data/glide-review-scenes.json](../data/glide-review-scenes.json) cover East Bay,
SF coast, LA, Key West, Salida and Leadville. Outputs are
`dist/glide-preview/review/report.json`, one GeoJSON per scene, and saved samples
in the existing preview dashboard's sample selector.

The report measures the clipped polygon **union** in an equal-area projection,
so overlapping chunks do not inflate square kilometres. Counts, flags and
1 NM groups use fit centers within the scene, including its west and south
edges only. `visiblePatches` also counts neighboring outlines returned by the
preview. Probes and clipped area still use all visible outlines.
Groups are a geographic diagnostic, **not independently usable alternatives**.
The 1 km gap sample covers the entire review rectangle, including water and
unassessed pixels. It must not be called a land-coverage percentage or a glide
calculation. Actual terrain-aware arrival planning belongs in ZLayer.

Compare the Key West island and Boca Chica vicinity counts separately. Also
check LA’s coastal strip against the Sepulveda Basin. These windows are
approximate. An airport-adjacent cluster may offer few distinct options.

Open-water probes should have no candidates. Manually recheck the Bay pond
edge, the archived East Bay fit and the missed coastal opening. A point
inside an outline does not establish a full-width fit. Bare-looking pixels
outside mapped water or wetlands can still be unsuitable.
Neither a higher coverage percentage nor relaxing terrain criteria resolves
missing or inaccurate wetland, tree or obstacle data. No location-specific
acceptance overrides are used to make the reference scenes look better.

During a rebuild these reports can contain checkpoints from the previous
screening implementation. Their timestamp records the review time, not proof
that every input was re-screened. Re-run the review after the build completes.

ZLayer retains each qualification and its flags for **Inspect landing area** in
the map menu. The selected fit's midpoint and maximum fit elevation drive one
on-demand reverse glide calculation, sharing the airport terrain engine and its
500 ft arrival reserve. The panel measures route distance inside that footprint.
This is straight-line, still-air arrival coverage. Approach alignment, surface
condition and stopping performance remain separate. The static green/purple
patch fill continues to mean prepared surface candidates, not reachable ground.
