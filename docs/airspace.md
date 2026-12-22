# Airspace

Build FAA Class B, C and D and special-use airspace (SUA, including MOAs)
for route profiles. No raster, navigation or PDF build is required.

```sh
npm run build:airspace
```

The [daily check](update-cycles.md#daily-checks) reads both layers independently
of the chart edition. Look in `dist/charts/airspace/manifest.json` for
`checkedAt` and the two `sources[].updatedAt` values. A successful online
check can advance `checkedAt` while keeping the same geometry and `generatedAt`.
ArcGIS edit times do not establish current activation or expiration.

## Inputs and recovery

For an offline build, use `npm run build:airspace -- --source=SNAPSHOT.json`.
A schema 1 snapshot has `schemaVersion`, the original `checkedAt` and an
ordered `sources` array. Each entry supplies `id`, `url`, `updatedAt` and the
original Esri `features`. Use the order and URLs in
[AIRSPACE_SOURCES](../lib/airspace/airspace.ts). An offline build
preserves the capture time and makes no FAA requests.

Keep `dist/airspace-cache/` private. Matching source timestamps and object
IDs allow reuse of verified snapshots. Preparation also checks parser and
publication versions and all output hashes. Rerun after a failure. The
previous manifest stays intact.

## Publication and verification

Publish only `charts/airspace/`. Transfer immutable data before the manifest
and keep earlier files for clients using previous manifests. Dated products
and `cycles.json` are independent. The [airspace tests](../test/integration/airspace.test.ts)
cover acquisition, rate limits, validation, reuse and offline inputs.

## Acquisition limits

`lib/airspace/airspace-source.ts` reads FAA's public `Class_Airspace/FeatureServer/0` and
`Special_Use_Airspace/FeatureServer/0` on its ArcGIS service. Controlled airspace
requires `TYPE_CODE=CLASS` and `CLASS IN ('B','C','D')`. Every SUA record is retained.

The builder records both source editions, enumerates their full object-ID sets,
and requests at most 50 known objects per page. Every returned page must contain
exactly its requested IDs and cannot claim truncation. Oversized responses split
the requested ID batch. Transient server errors and rate limits receive up to four
retries with bounded delays. Retry intervals expressed as seconds, HTTP dates or
ArcGIS rate-limit details are honored. A requested wait longer than the
120-second retry budget stops the build and preserves the previous publication.

The builder rechecks both ID sets and edition timestamps after acquisition.
Empty sources, duplicate identities, malformed geometry, unknown class or
exclusion metadata and source changes abort publication. There are at most two concurrent source acquisitions,
120-second request deadlines, 32 MiB per geometry response, 256 MiB source bytes,
10,000 records and eight million vertices per source.

## Wire contract

The schema-1 `ZLayerAirspaceManifest` contains `horizontalDatum: WGS84`,
`generatedAt`, `checkedAt`, exactly two `sources` ordered Class then SUA, and up to
512 `datasets`. Dataset counts sum to each complete source count.
Each dataset declares its immutable `file`, compressed `bytes` and `sha256`,
`uncompressedBytes`, `count`, conservative longitude/latitude `bounds`,
`format: zlayer-airspace`, `compression: gzip`, and
`source: {id,url,updatedAt,sha256,count}`. The source digest hashes the canonical
JSON source snapshot including its complete original geometry and attributes.
Whole volumes are grouped by the 10-degree cell containing their bounding-box
center. Groups split deterministically until each package has at most 128 volumes,
4 MiB compressed and 16 MiB decoded. Package bounds enclose every contained
volume, including volumes extending beyond their assigned cell. Clients fetch
only packages whose bounds intersect their route. Geometry is never simplified,
clipped or duplicated across packages. An individually oversized volume fails
publication instead of silently losing geometry.

Each file contains `{schemaVersion:1,type:'ZLayerAirspace',source,volumes}`.
Every volume retains its source-scoped GLOBAL_ID, name, class/type, sector,
schedule, remarks, exclusion flag, original attributes and polygon rings with
holes. A conservative longitude/latitude `bounds` supports cheap route filtering.
Dateline polygons use a world-spanning longitude envelope without changing rings.
Clients must authenticate the compressed bytes and match the document's source
identity and count to the manifest before accepting any volume.

Floor and ceiling limits keep their value, reference and label. They can use
MSL feet, AGL feet (including zero SFC), nominal flight levels or an unlimited
ceiling. Exclusive/above-only qualifiers remain in labels and raw attributes.
Unknown or absent limits are null, never zero. `EXCLUSION=1` preserves the record's
own remaining airspace volume. Other records keep their own geometry.
The route profile handles terrain-dependent AGL conversion and intersection.
Activation, NOTAM changes, TFRs, Class A/E/G, TRSAs and Mode C veils are separate.
