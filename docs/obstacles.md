# Daily obstacles

Build the full [FAA Daily DOF snapshot](https://aeronav.faa.gov/Obst_Data/DAILY_DOF_CSV.ZIP)
and a smaller index for obstacles at least 500 ft AGL. The data includes
verified and unverified records and limited coverage outside the US.
See the [FAA format and coverage notes](https://www.faa.gov/air_traffic/flight_info/aeronav/digital_products/dailydof/).

```sh
npm run build:obstacles
```

For an offline run, add `-- --source=/path/to/DAILY_DOF_CSV.ZIP`.
Both modes need `unzip`. The [daily job](update-cycles.md#daily-checks)
runs independently of chart editions. The combined chart build also
prepares obstacles. A manual Glide build may reuse the verified snapshot.
An obstacle check alone does not run Glide.

## Outputs

- `dist/charts/obstacles/manifest.json` points to both immutable files.
- `dist/obstacles/last-check.json` records the online check.
- `dist/obstacles/` holds the private download cache.

## Refresh and failure behavior

Every online run revalidates the source's ETag and Last-Modified metadata. Downloads
and resumed transfers use `If-Match` to pin the source version. The private cache
stores `dist/obstacles/<etag-sha256>.zip` and drops superseded ZIPs after a
successful publication.

The converter streams the FAA's Windows-1252 CSV into UTF-8 gzip GeoJSON. It validates
archive integrity, required columns, unique OAS identifiers, coordinates, numeric
units, codes, and dates. A malformed record fails the build with its source line
number. Publication happens only after the complete dataset passes validation.
Download or conversion failures preserve the previous public directory. Concurrent
obstacle builds sharing an output root are guarded by the existing build-lock helper.
Dependent builders consume the verified snapshot under that lock. Glide then
reuses its own cached spatial index and performs landing-area screening separately.

Each source update replaces the full snapshot, including removals.
Upload both immutable artifacts **before** `manifest.json`.
The local builder removes older snapshots after switching the manifest.
Publish the obstacles directory independently of `cycles.json`. Clients
should use `source.lastModified` for source freshness.

## Manifest and GeoJSON

| Manifest field | Meaning |
| --- | --- |
| `schemaVersion` | `1` |
| `generatedAt` | UTC build time |
| `source` | FAA source/page URLs, CSV encoding, and SHA-256 of the source ZIP |
| `source.lastModified`, `source.etag` | Upstream HTTP metadata for the downloaded version. Local files can omit these fields. |
| `source.filename` | Local ZIP basename, when `--source` is used |
| `horizontalDatum` | `WGS84` |
| `dataset.path` | `obstacles-<sha256>.geojson.gz`, relative to the manifest |
| `dataset.format`, `dataset.compression` | `geojson`, `gzip` |
| `dataset.sha256`, `dataset.bytes` | Checksum and size of the compressed artifact |
| `dataset.uncompressedBytes` | UTF-8 GeoJSON size before compression |
| `dataset.count`, `dataset.verifiedCount`, `dataset.unverifiedCount` | Counts of records, independent of structure quantities |
| `dataset.bbox` | `[west, south, east, north]` in decimal degrees |

The data is a GeoJSON `FeatureCollection` of WGS84 points with coordinates in
`[longitude, latitude]` order. Each feature's string `id` is the FAA OAS identifier.

| Property | Meaning |
| --- | --- |
| `verified` | `true` for FAA status `O`, `false` for `U` |
| `country`, `state`, `city` | Trimmed FAA location fields. Missing state or city is `null`. |
| `structureType`, `quantity` | FAA structure type and integer quantity |
| `heightAglFt` | Integer height above ground in feet, including zero |
| `elevationMslFt` | Integer elevation above mean sea level in feet, including negative elevations |
| `lightingCode`, `markingCode` | Original FAA codes, including `N` (none) and `U` (unknown) |
| `horizontalAccuracyCode`, `verticalAccuracyCode` | Original accuracy categories, or `null` when absent. `9`/`I` mean unknown. |
| `faaStudyNumber` | FAA study identifier, or `null` when absent |
| `actionCode`, `actionDate` | FAA add/change code and record action date converted from Julian to `YYYY-MM-DD` |

## Filtered numeric index for ZLayer

The manifest's `index` entry gives the format `zlayer-obstructions`, version 1,
path `obstacles-index-<sha256>.bin`, SHA-256, byte length and retained count.
`index.source` repeats `dataset.sha256`, `dataset.count` and `source.lastModified`
when available. Glide uses the full GeoJSON.

The converter validates all CSV rows and duplicate IDs before filtering for the
index, including rows below 500 feet AGL. Both files are written during one source
traversal, with a bounded numeric output buffer. Invalid or duplicate dropped rows
still fail publication. The build receipt verifies both files before reuse.

All multibyte fields are little-endian. The 8-byte header stores the version
(UInt32, 1) and count (UInt32). Records follow in source order without
coordinate quantization.
A source with no qualifying records produces the header alone.

| Byte offset in each 34-byte record | Type | Value |
| --- | --- | --- |
| 0 | Float64 | Base-36 OAS ID with the hyphen removed |
| 8 | Float64 | Longitude |
| 16 | Float64 | Latitude |
| 24 | Int32 | Height AGL in feet |
| 28 | Int32 | Elevation MSL in feet |
| 32 | UInt8 | Symbol ordinal |
| 33 | UInt8 | Verified (0 or 1) |

The symbol ordinal is `shape * 4 + group * 2 + strobe`.

- Shape is 0 for low, 1 for tall (at least 1,000 ft) or 2 for wind. The
  case-insensitive prefixes `WINDMILL` and `WIND TURBINE` take precedence.
- Set group to 1 for a quantity above 1 and strobe to 1 for lighting H or S.

Changes to fields, height thresholds or symbols require a new format
version coordinated with ZLayer. The builder exports all qualifying records. Clients must
check allocation limits. ZLayer rejects indices over 8 MiB (246,723 records).
