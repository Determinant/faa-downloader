# Published airspace

The airspace builder prepares complete FAA Class B/C/D and special-use airspace
(including MOAs) for route profile intersections. It runs independently with:

```bash
npm run build:airspace -- --output=dist
```

This product has its own source identity, independent of the selected NASR/chart
cycle. It publishes `charts/airspace/manifest.json` and immutable geographic gzip JSON
packages for controlled airspace and SUA. No chart, navigation or PDF
build is required. Source caches and build receipts stay in `airspace-cache/`,
outside the publishable `charts/` tree. Full-build cycle cleanup leaves this
feed-wide directory alone. `build:charts` does not check or build airspace;
automation schedules this product separately so chart/PDF failures cannot stop
airspace checks, and FAA airspace failures cannot stop chart builds.

## Acquisition and recovery

`lib/airspace/airspace-source.ts` reads FAA's public `Class_Airspace/FeatureServer/0` and
`Special_Use_Airspace/FeatureServer/0` on its ArcGIS service. Controlled airspace
requires `TYPE_CODE=CLASS` and `CLASS IN ('B','C','D')`. Every SUA record is retained.
The FAA's source update timestamps do not establish a NASR effective date,
expiration date, tower schedule or current activation status.

The builder records both source editions, enumerates their full object-ID sets,
and requests at most 50 known objects per page. Every returned page must contain
exactly its requested IDs and cannot claim truncation. Oversized responses split
the requested ID batch; transient server errors and rate limits receive up to four
retries with bounded delays. Retry intervals expressed as seconds, HTTP dates or
ArcGIS rate-limit details are honored. A requested wait longer than the
120-second retry budget stops the build, preserving the previous publication,
instead of retrying FAA early. Both complete ID sets and edition timestamps are
rechecked after all acquisition. Empty sources, duplicate
identities, malformed geometry, unknown class/exclusion metadata and a source
change abort publication. There are at most two concurrent source acquisitions,
120-second request deadlines, 32 MiB per geometry response, 256 MiB source bytes,
10,000 records and eight million vertices per source.

Unchanged editions and object-ID sets reuse authenticated local source snapshots.
The parser and publication version participate in the build receipt, and the
published manifest and all output files must still match their recorded hashes
before preparation is skipped. A successful check refreshes `checkedAt` while
retaining `generatedAt` and immutable file identities when content is unchanged.
Failures leave the previous manifest intact. Payloads become visible before the
atomic manifest replacement; immutable predecessors remain available for readers
holding the previous manifest.

For a reproducible offline build, `--source=SNAPSHOT.json` accepts schema 1:
`{schemaVersion:1, checkedAt, sources:[{id,url,updatedAt,features}, ...]}`.
The two source entries use the order and URLs in `AIRSPACE_SOURCES`; `features`
are the original Esri records. `checkedAt` is the capture time and is not advanced
by an offline rebuild. Local source builds never contact FAA.

## Wire contract

The schema-1 `ZLayerAirspaceManifest` contains `horizontalDatum: WGS84`,
`generatedAt`, `checkedAt`, exactly two `sources` ordered Class then SUA, and up to
512 `datasets`. Dataset counts sum to each complete source count.
Each dataset declares its immutable `file`, compressed `bytes` and `sha256`,
`uncompressedBytes`, `count`, conservative longitude/latitude `bounds`, `format: zlayer-airspace`, `compression: gzip`, and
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
holes. A conservative longitude/latitude `bounds` supports cheap route filtering;
dateline polygons use a world-spanning longitude envelope without changing rings.
Clients must authenticate the compressed bytes and match the document's source
identity and count to the manifest before accepting any volume.

Normalized floor and ceiling limits retain a numeric value, reference and label:
MSL feet; AGL feet (including zero SFC); nominal flight levels; or unlimited upper
limits. Exclusive/above-only qualifiers remain in labels and raw attributes.
Unknown or absent limits are null, never zero. `EXCLUSION=1` preserves the record's
own remaining airspace volume; it does not subtract that entire record from other
airspace. The profile owns terrain-dependent AGL conversion and intersection.
Activation, NOTAM changes, TFRs, Class A/E/G, TRSAs and Mode C veils are separate.

## Publication and verification

Publish only the `airspace` scope after a targeted build. Upload all referenced
payloads successfully before switching `manifest.json`; retain remote files and
leave dated products and `cycles.json` untouched. The private operations uploader
implements this scope under the existing build/publication lock.
Chart publication excludes the airspace directory, preventing an unrelated chart
run from republishing an older local airspace manifest. Unchanged source checks
only require publication of the refreshed manifest; immutable geometry is reused.

`test/integration/airspace.test.ts` covers captured FAA semantics, exact page completeness,
same-edition reuse, edition changes, failed-build preservation, rate-limit recovery,
spatial package completeness and offline input.
ZLayer's contract probe additionally feeds this builder's actual output through
the client guards; its loader tests verify authentication and offline reuse.
