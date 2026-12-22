# NASR airports and navigation data

The navigation stage downloads the FAA's current 28-day NASR CSV groups for airports
and landing facilities (`APT`), fixes/reporting points/waypoints (`FIX`), NAVAIDs
(`NAV`), airport frequencies (`FRQ`), airways (`AWY`), preferred/TEC routes (`PFR`), and departure/arrival
procedures (`DP`/`STAR`). It generates compact GeoJSON for selectable map points
and JSON for route records.

`terminal-procedures.json` (`ZLayerTerminalProcedures`, manifest product
`terminal-procedures`) preserves assigned FAA computer identifiers, served airports,
body/transition routes, airport/runway associations, ordered typed points, ICAO
regions and explicit next-point links. Empty BASE tables fail the build before
committing the navigation manifest. `NOT ASSIGNED` procedures are excluded. Empty route/airport
associations remain empty, never inferred. These are **waypoint sequences**, not
ARINC flight-guidance legs: no vector/turn geometry or altitude/speed constraints
are synthesized. Cache the national file once per export. Rebuild with
`npm run build:nav` and upload the complete cycle's `nav/` directory. MBTiles and
plate books do not need rebuilding. Local `--source-dir` builds now also require
the `DP` and `STAR` CSV ZIPs.

## CIFP and terminal procedures

All navigation builds require the matching [FAA CIFP](https://www.faa.gov/air_traffic/flight_info/aeronav/digital_products/cifp/)
edition and add `approaches: ZLayerApproachRoutes` to `terminal-procedures.json`.
Online builds download CIFP. Local builds require `FAACIFP18` or the matching
`CIFP_YYMMDD.zip` in `--source-dir`. Missing input fails before committing the navigation manifest.
The ARINC 424-18 parser checks the file header cycle, record lengths and coordinate
ranges before publication, and retains airport-scoped
published entry transitions, common/final and missed legs, fix/runway coordinates,
fix roles, RF centers, AF DME antenna centers and radii (`radiusNm`), and hold direction.
The additive `metadata.schemaVersion: 2` export also preserves source branch/sequence
IDs, waypoint descriptors, altitude conditions, theta/rho, and scoped recommended
navaid/localizer references with station declination and separate VOR/DME positions.
ILS references also retain separate DME antenna coordinates from an unambiguous
airport-associated D record matched by airport, ICAO region and identifier.
Missing or conflicting DME records never fall back to the localizer position.
Airport magnetic variation and explicitly true courses retain their reference.
Holding inbound courses, distance legs and timed legs (`holdMinutes`) are retained.
Time is never treated as distance. Missed segments keep their path terminators,
including altitude-terminated climbs without fixed endpoints.
AF radii come from the coded rho field, separately from leg distance. The center
uses the DME antenna coordinates even when offset from the VOR. Missing fixes and variable-termination
legs have no invented coordinates. Unresolved references retain their identity.
Multiple or missing main branches are retained in the `unavailable` ledger with
their source legs instead of disappearing from the export. For a
local build, use the matching extracted `FAACIFP18` or dated CIFP ZIP. The same
parser also exports airport-specific SID/STAR branches as `codedProcedures`,
separately from the existing NASR filing topology. Excluded NASR records and
unresolved references retain explicit diagnostics, and source/exported record
counts must reconcile before publication. The manifest records CIFP provenance,
terminal-file bytes/hash and coverage. Navigation builds are serialized through
publication and pruning. Republish the complete `nav/` bundle and manifest to
enable approach entry selection in clients. Chart/PDF builds need no change.
See [terminal data architecture, review and verification](terminal-data.md).

## Airports and runways

`airports.geojson` includes the FAA location and ICAO identifiers, facility type,
public/private use, status, elevation, tower type, chart name, NOTAM identifier, and a
runway summary. Runways include dimensions/surface plus `ends[]` joined from
`APT_RWY_END.csv` by site number, facility type, and runway ID. Each end preserves its
identifier, published `trueHeadingDeg`, and `trafficPattern` (`left`/`right`). Blank
headings and pattern flags remain absent. Matching-cycle CIFP primary PG runway records
add `magneticHeadingDeg` from the published magnetic bearing (columns 28–31,
tenths of a degree), joined by ICAO airport identifier, or the published FAA identifier
when ICAO is absent, and the exact runway-end identifier. Only CIFP's `RW` prefix is
removed: suffixes such as `08G`, `032`, and `18W`, and named ends such as `N` or `NE`,
are preserved. Airport prefixes and runway bearings are never inferred.
Blank, non-magnetic, invalid, or conflicting bearings remain absent. Runway numbers
are never used to estimate headings. This supplies magnetic headings even where
NASR true alignment is blank, including KSLI. The airport artifact hash and source
metadata cover this enrichment. Rebuild with `npm run build:nav` (or the full
`npm run build:charts` pipeline), then upload the dated `nav/` artifacts before its
`manifest.json`, preserving earlier immutable files.

Airport `responsibleArtcc` preserves `APT_BASE.csv` `RESP_ARTCC_ID` for regional
NOTAM lookup, independently of radio assignments. It is the responsible Center,
not a geometric boundary or a derived FIR/ICAO alias. Missing values stay absent.
The additive field requires rebuilding and publishing the hashed airport export.
The navigation builder version invalidates older projection receipts, so a warm
`build:nav` also includes this field without manually deleting source caches.

## Frequencies

Airport radio records come from `FRQ.csv`, with `frequencyMHz`, published `use`,
`sector`, `hours`, and `remarks`. `frequencies[]` retains only ATIS/D-ATIS,
AWOS/ASOS, Tower, CTAF, and Ground: older PWAs strictly validate those service
types. Optional `terminalFrequencies[]` adds `CLEARANCE`, `APPROACH`, `DEPARTURE`,
and `APPROACH/DEPARTURE`. Old clients ignore this property, while newer clients
display both lists together. Optional `centerFrequencies[]` adds `CENTER`. Never
expand either previous list's service enum, since existing PWAs validate both.
Terminal and Center records also include optional `facilityId` and `facilityName`.
The name uses the provider's own published radio call when available, falling
back to its official facility name. Primary approach calls repeated on serviced
airport rows can belong to a different provider. They are not blindly applied to
secondary, departure or Center channels. Conflicting names are not guessed.
RCAG/ARTCC rows join only their explicitly serviced airports. RCAG records carry
the owning `ARTCC_OR_FSS_ID`, with the Center name resolved by that exact ID from
APT's `RESP_ARTCC_ID`/`ARTCC_NAME` or the Center's own FRQ record. The remote site
stays in `use`. `sector` retains the published LOW/HIGH/other altitude designation.
An airport's responsible Center or a nearby transmitter does not establish an
airport frequency assignment. Unknown Center names retain the identifier.
This additive extension keeps the existing navigation manifest version, paths,
and product IDs. Normal hashed artifact names and digests change with the content.
Publish artifacts before the manifest and retain prior immutable files as usual.
Explicit `CD/P`, `CD/S`, pre-taxi/pre-departure clearance,
`APCH/P`, `APCH/S`, `DEP/P`, `DEP/S`, and `APCH/DEP/P` or `/S` uses are recognized.
Combined uses remain one record, preserving source-row coverage counts. Raw use
qualifiers such as `IC` remain available to clients. Named procedure frequencies,
ambiguous abbreviations, and approach/departure roles mentioned only in remarks
are not inferred as these services.
`hours` is the source `TOWER_HRS` text: it describes the tower even when repeated
on an ATIS or Ground record. It is not a service-specific operating schedule.
The join uses the **serviced** FAA identifier, state, country, and facility type,
including AWOS/ASOS records associated with that airport. Ambiguous matches are
omitted. Exact duplicates are removed. Distinct sectors and restrictions remain.
UNICOM and approach channels are not substituted for CTAF. Rebuild and upload the
cycle's `nav/` directory to expose frequencies. No chart or plate rebuild is needed.

## Fixes, airways and preferred routes

The `fixes` product contains the complete FIX group, including VFR waypoints.
Select VFR waypoints with the FAA's `FIX_USE_CODE=VFR` field instead of by identifier
prefix alone. The FAA specifies VFR
waypoint names beginning with `VP`, but the prefix is not a safe converse test because
some `VP...` identifiers are used for instrument procedures.

`airways.json` has type `ZLayerAirways`. `preferred-routes.json` has type
`ZLayerPreferredRoutes`, cycle/source `metadata`,
and a national `routes[]` array built from `PFR_BASE.csv` and `PFR_SEG.csv`. The
navigation manifest lists it as product `preferred-routes`. Each route's stable
`id` combines its `originId`, `destinationId`, `routeType`, and `routeNumber`, so
multiple routes for an airport pair and the reverse direction remain distinct.
All published PFR types are retained, including TEC, high/low preferred routes,
preferred-direction routes, and North American Routes (NAR). Endpoints use the FAA
identifiers as published. NAR endpoints can be fixes or navigation facilities.

Records preserve the FAA `route` string, TEC `designator`, endpoint city/state/country,
`area`, `altitude`, `aircraft`, `hours`, and `direction` descriptions, plus NAR fields
(`narType`, `inlandFix`, `coastalFix`, `narDestination`). Keep restrictions such as `PQ70` and `J110M90` as text.
Optional blank fields are omitted. Ordered `segments[]` retain the FAA sequence,
value, type, state/country/ICAO region, NAVAID type, and next-segment value. Routes
without segment records are retained with an empty array. Route geometry is not
inferred. Duplicate route identities, duplicate segment sequences, orphan segments,
missing effective dates, and unexpected source editions fail the build before replacing
the navigation export.

The complete national file can be cached once per cycle for offline airport-pair
lookup. Consumers should map ICAO airport codes to FAA identifiers using the airport
data and display the published conditions alongside each result. The full PFR source
ZIP, including its layout documentation and `PFR_RMT_FMT.csv`, is retained in `sources/<cycle>/nav/`.

Airway `segments[]` preserve FAA `AWY_SEG_GAP_FLAG` as boolean `gap`. Consumers
must not connect across a segment with `gap: true`, or assume connectivity from
`AIRWAY_STRING` alone. Rebuild and upload `nav/` when migrating an older export
without gap flags. This does not require rebuilding any chart imagery.

VOR-family navaids preserve the station's published magnetic alignment as
`stationDeclinationDeg`, from `NAV_BASE.csv` fields `MAG_VARN` and `MAG_VARN_HEMIS`
(east positive, west negative). Missing or invalid values stay absent. A missing
field never means zero variation. Consumers can calculate magnetic radials from
this existing navigation export while offline, without a magnetic-model service.
This field is included automatically by `npm run build:charts` through its normal
NASR stage, and by `npm run build:nav`. It requires no separate build or data product.

## Navigation manifest and effective dates

`nav/manifest.json` uses schema version 3. It records source identities, wire SHA-256,
UTF-8 `JSON.stringify(parsedDocument)` SHA-256, byte sizes, counts, and terminal
coverage. Product filenames include their wire digest. The short names in this
section identify products, not paths clients should construct. Always resolve files
through the manifest. The builder publishes immutable files before atomically
replacing this single manifest. The local builder then removes unreferenced files.
Upload the files before uploading the manifest.
An external directory sync is not the publisher's atomic commit.

The generated navigation layout is organized by data role, not FAA input feed.
The fixes product includes `vfrWaypointCount`. It contains all FIX records, and
consumers derive VFR waypoints from records with `kind: "vfr-waypoint"`.
NASR and CIFP identities remain in provenance for traceability. Terminal filing
sequences and coded legs stay as separate fields because they have different
meaning and cannot be joined safely by name alone. The consumer can adapt these
published fields without preserving the original FAA file layout.

All required NASR tables validate headers, nonempty input and every row's edition.
APT, FRQ, FIX and NAV must match the selected 28-day subscription cycle. AWY, PFR,
DP and STAR use the corresponding 56-day major edition, as documented in the FAA's
CSV_README.pdf and [change-notice README](https://nfdc.faa.gov/webContent/28DaySub/2026-10-01/README.txt).
For example, the October 1, 2026 subscription carries September 3 enroute rows.
Product `effectiveDate` identifies the enclosing subscription. Each NASR entry in
the manifest's `sourceArchives` records its own source `effectiveDate`. Older,
future, mixed or missing row dates still fail validation.
`sources/<cycle>/nav/coverage.json` accounts for each table's source/export/exclusion
rows and retains excluded records with reasons. The original CIFP input is kept in
the same local source cache. Empty core map products cannot publish. The current
and previous NASR cycles are retained by default.

After rebuilding navigation, run `npm run build:procedures` for the same edition.
The TPP catalog publishes associations tied to the exact terminal JSON and FAA XML
identities, including unmatched charts and explicit parallel-runway choices. PDF page
indexes are reused when source bytes and books are unchanged. Reviewed exceptions
live in `data/approach-associations/YYYY-MM-DD.json`, with source hashes and plate/fix
evidence. They never carry forward to another edition automatically. Standalone plate
builds still work before navigation is available, with association status unavailable.
The TPP manifest also uses immutable filenames and a single manifest commit. The
local builder removes older catalogs after the commit.

## Geographic magnetic variation

`npm run build:charts` and `npm run build:nav` also publish
the `magnetic-model` product in `charts/YYYY-MM-DD/nav/manifest.json`
in the existing navigation manifest. It contains the global **WMM2025** model
from [NOAA NCEI and the British Geological Survey](https://www.ncei.noaa.gov/products/world-magnetic-model).
Consumers can calculate local magnetic variation from geographic position and date,
including offline. VOR station alignment remains in the navaid records.

The authoritative 4.6 KB `data/WMM2025.COF` is pinned in the repository and
checksum-validated before export. Local `--source-dir` builds include the same
model without network access. It participates in the navigation bundle's existing
staging, atomic replacement, cycle retention, and upload process. No additional
build command, dependency, tile rebuild, or live lookup service is needed.

The JSON contract uses `type: "ZLayerMagneticModel"` and `schemaVersion: 1`.

- `effectiveDate` identifies the enclosing FAA cycle. Model validity is separately
  `[validFrom, validUntil)`: **2025-01-01 through 2029-12-31**, with `epoch: 2025`.
  A newer chart edition or rebuild does not extend this interval. Consumers must
  check the evaluation date and avoid presenting an expired model as current.
- `coefficients` contains 90 tuples through degree/order 12. `coefficientFields`
  defines their order: `[n, m, g, h, gDot, hDot]`. Main-field terms are in nT.
  Annual changes are in nT/year. Coefficients use Schmidt semi-normalization.
- Evaluate with WGS84 geodetic latitude/longitude, height above the ellipsoid, and
  decimal year. `referenceRadiusKm` is the model's 6371.2 km spherical reference
  radius. This is the complete coefficient model, requiring a WMM evaluator in
  the consumer. The JSON is not a grid of precomputed degree values.
- Resulting declination is east-positive: `magnetic = wrap360(true - declination)`.
  Apply the same local variation to displayed heading, track, and desired course.
  Keep route geometry in true coordinates. Consumers should respect WMM's polar
  blackout/caution zones when presenting magnetic bearings.
- `source` records the provider, official download URL, original filename, and
  original coefficient SHA-256. The manifest entry also records the exported JSON
  `bytes` and `sha256`. `count` is the number of coefficient tuples.

To update the model, replace the official coefficient file, its identity/checksum
and validity constants in `lib/nav/magnetic-model.ts`, the published-value tests, and
the third-party notice. Verify against NOAA's release before publishing. Then rebuild
navigation and upload the complete cycle's `nav/` directory. Client URLs use the
product's content-addressed filename. See [third-party notices](../THIRD_PARTY_NOTICES.md).

## Rebuilding navigation

~~~bash
npm run build:nav
~~~

For an offline rebuild, provide all eight NASR ZIPs (APT, FRQ, FIX, NAV, AWY, PFR,
DP and STAR) and the matching CIFP input in the source directory.

~~~bash
npm run build:nav -- --source-dir=/path/to/zips --cycle=YYYY-MM-DD
~~~

`--cycle` is required for local sources and rejected without `--source-dir`.
Online builds always select the current effective FAA cycle. Local builds include
route history only when `--route-history-source` is also supplied.

For [historical filed routes](route-history.md), run `npm run build:history` separately when preparing data for a scheduled navigation build. To include a saved AQ snapshot in a local build, supply the SQLite file or its zstd archive.

~~~bash
npm run build:nav -- --source-dir=/path/to/zips --cycle=YYYY-MM-DD --route-history-source=/path/to/routes.sqlite.zst
~~~
