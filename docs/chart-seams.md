# Chart cutlines and seam verification

The tiler removes collars, scale rulers and displaced insets before reprojection.
The delivery packager composites those already-clipped sheets. It cannot restore
imagery removed by a source cutline. Keep FAA georeferencing and chart-family
identity intact. Do not fill a hole with another chart family, shift a sheet to
hide it, or stretch nearby chart content across missing coverage.

## IFR printed frames

`lib/charts/ifr-neatlines.ts` records the reviewed September 3, 2026 frames for every
configured CONUS IFR sheet (37 low and 12 high). Each record retains the reference
TIFF's SHA-256, image dimensions, measured pixel/line bounds and WGS84 corners.
The source FAA raster's affine transform includes rotation. The tiler joins these
corners in the FAA Lambert projection, so edges follow the straight printed frame
instead of geographic-coordinate chords that curve through the collar.

Keep the full black frame stroke. Adjacent sheets commonly meet within that
stroke. Discarding it creates a transparent strip even when the FAA printed
frames overlap. This deliberately leaves a visible printed border at some joins.
Scale rulers and footer labels remain excluded. No source georeferencing or
imagery is synthesized to hide a seam.

Each new IFR sheet requires a reviewed frame. Measured frames override
the community IFR corners.

## Community and Flyway cutlines

[chartmaker-cutlines.ts](../lib/charts/chartmaker-cutlines.ts) contains
141 cutlines imported from the pinned N129BZ/chartmaker shapefiles.
Sectionals and TACs use these definitions with local inset corrections.
Ordinary builds use the checked-in coordinates. To review an import, use
a clean checkout at the pinned commit. Run the first command to compare.
The second replaces the generated file and leaves measured IFR frames intact.

```bash
npm run chart-cutlines -- --chartmaker=/path/to/chartmaker
npm run chart-cutlines -- --chartmaker=/path/to/chartmaker --write
```

Flyway cutlines are measured from the FAA source images in `lib/charts/chart-definitions.ts`.
The sampled Flyway boundaries record their source pixel vertices there. Sample each
edge at quarter intervals and transform those pixel/line positions with
`gdaltransform -t_srs EPSG:4326 path/to/source-FLY.tif` to reproduce their WGS84 coordinates.
Miami's TAC and Flyway boundaries follow the main map around the displaced Florida
Keys inset. Puerto Rico's TAC also overrides the community outline to remove insets.
Detroit and Seattle exclude their inset and legend columns. The archive-content
fixture in `test/fixtures/vfr-terminal-2026-09-03.json` records every TAC archive's
TIFF members for extraction coverage checks.

## Check the reference data

Run from the repository root with the original reference TIFFs available.

```bash
npm run check:chart-neatlines -- \
  --sources=dist/sources/2026-09-03/charts \
  --output=tmp/ifr-neatlines.json
```

The check verifies all 49 source hashes and dimensions, maps the active cutline
back to source pixels using the complete affine transform, and reads long image
strips along all four sides to confirm they follow actual printed border ink.
It rejects a different edition instead of treating it as the reviewed reference.
The report is evidence for those exact inputs, not proof about a later edition.

For a new review, inspect the main-map border at native source resolution,
including rotated sheets and the split L06 panels. Record the source hash and
pixel bounds. Use `gdaltransform` to convert the four pixel/line corners.

```bash
gdaltransform -t_srs EPSG:4326 path/to/ifr-enroute-low-l09.tif
```

Supply the corner pixel/line pairs on standard input in top-left, top-right,
bottom-right, bottom-left order. Update the reference record only after reviewing
the source strips and the resulting mosaic. Do not copy old inset coordinates or
apply a blanket geographic buffer. Some older masks clipped valid content while
others already included parts of the collar.

`test/unit/chart-seams.test.ts` checks independently recorded recovered-gap locations,
all sectional footprint samples, the two documented source separations, and the
rotated-source transform. The reference image check supplements these fast tests.

See the [clipping defect and measured audit](history/data-checks.md#origin-of-the-clipping-defect)
for the original cases and test inputs.

## Rebuild and publication

Measured coordinates and their provenance participate in each sheet's build
configuration hash, so existing IFR receipts become stale automatically. VFR
receipts remain reusable. Rebuild sheets, regenerate the verified sheet manifest,
and then regenerate the spatial/zoom packages. A manifest-only refresh cannot
repair old imagery. `npm run build:charts -- --product=raster` performs those stages in order.
See the [chart guide](charts.md#tiling-a-local-tiff).

Verify the rebuilt alpha masks and native tile inventory before publishing.
Upload all immutable replacement packages before switching the delivery manifest.
Retain older published archives for open clients and saved offline snapshots.
Browsing clients discover the same-cycle correction through normal manifest
revalidation. Saved regional snapshots retain their prior identities until updated.
