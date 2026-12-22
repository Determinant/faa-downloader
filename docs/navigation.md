# NASR airports and navigation data

Build one edition of airports, radio frequencies, fixes, navaids, airways,
preferred routes, terminal procedures and the magnetic model. Start here
for navigation data. For PDF pages, see [d-TPP](procedures.md).

## Rebuilding navigation

Choose how to handle [filed-route history](route-history.md).

| Goal | Command | History behavior |
| --- | --- | --- |
| Build online with history | `npm run build:nav` | Fetch the AQ snapshot as part of the build |
| Run the scheduled navigation stage locally | `npm run build:charts -- --product=nav` | Use prepared same-edition history if available |
| Refresh history separately | `npm run build:history` | Prepare the export and update eligible navigation |

For an **offline build**, put the APT, FRQ, FIX, NAV, AWY, PFR, DP and STAR
ZIPs in one directory with the matching [FAA CIFP](https://www.faa.gov/air_traffic/flight_info/aeronav/digital_products/cifp/).
Use `FAACIFP18` or `CIFP_YYMMDD.zip`. The extracted file takes precedence.

```sh
npm run build:nav -- --source-dir=/path/to/zips --cycle=YYYY-MM-DD
```

Supply `--cycle` only with `--source-dir`. Add `--route-history-source=FILE`
to include local SQLite or zstd-compressed SQLite data. Otherwise the offline
build omits history. Missing inputs stop the build without a network fallback.

## Navigation manifest and effective dates

Open `dist/charts/<date>/nav/manifest.json`. Schema 3 records byte counts,
SHA-256 of the wire bytes and the UTF-8 serialized parsed document, coverage
and source identities. The short names below describe products. Resolve each
actual digest-bearing filename through the manifest.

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

## Cache and recovery

The builder checks downloads and projection receipts separately from AQ.
A history-only change can reuse the verified NASR and CIFP export. Rerun
the same command after failure. The manifest switches only after validation.
Keep the old immutable files available to clients when publishing the bundle.

For a scheduled update, run navigation before d-TPP. If the terminal JSON
changes within an edition, [the publisher waits for matching associations](update-cycles.md#dates-and-dependencies).
Review exceptions in `data/approach-associations/<date>.json` against the
exact terminal and XML hashes. See [a reviewed edition](../data/approach-associations/2026-09-03.json)
and the [terminal data guide](terminal-data.md) for checks and regression fixtures.

## CIFP and terminal procedures

The ARINC 424-18 parser checks the header cycle, record lengths and coordinate
ranges. `terminal-procedures.json` separates NASR filing sequences from CIFP
coded legs. Match by published identity. Names alone can be ambiguous.

- `procedures` contains NASR filing routes with assigned identifiers, served
  airports, body and transition sequences, runway associations and typed
  points. Empty source tables stop the build. `NOT ASSIGNED` rows are excluded.
- `codedProcedures` contains airport-specific SID and STAR branches.
- `approaches` retains entry transitions, final and missed legs, fix roles,
  runway coordinates, RF centers, DME references and hold direction.
  The `unavailable` ledger preserves missing or ambiguous main branches.

The `metadata.schemaVersion: 2` export also preserves source branch/sequence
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

## Airports and runways

`airports.geojson` includes the FAA location and ICAO identifiers, facility type,
public/private use, status, elevation, tower type, chart name, NOTAM identifier, and a
runway summary. Runways include dimensions/surface plus `ends[]` joined from
`APT_RWY_END.csv` by site number, facility type, and runway ID. Each end preserves its
identifier, published `trueHeadingDeg`, and `trafficPattern` (`left`/`right`). Blank
headings and pattern flags remain absent.

Matching-cycle CIFP primary PG runway records
add `magneticHeadingDeg` from the published magnetic bearing (columns 28–31,
tenths of a degree), joined by ICAO airport identifier, or the published FAA identifier
when ICAO is absent, and the exact runway-end identifier. Only CIFP's `RW` prefix is
removed. Suffixes such as `08G`, `032`, and `18W`, and named ends such as `N` or `NE`,
are preserved. Airport prefixes and runway bearings are never inferred.
Blank, non-magnetic, invalid, or conflicting bearings remain absent. Runway numbers
are never used to estimate headings.

`responsibleArtcc` preserves `APT_BASE.csv` field `RESP_ARTCC_ID` for regional
NOTAM lookup. It does not establish a geometric boundary or a radio
assignment. Missing identifiers remain absent.

## Frequencies

Each `FRQ.csv` record retains `frequencyMHz`, published `use`, `sector`,
`hours` and `remarks`. The arrays are separate for client compatibility.

| Field | Services |
| --- | --- |
| `frequencies` | ATIS/D-ATIS, AWOS/ASOS, Tower, CTAF and Ground |
| `terminalFrequencies` | Clearance, Approach, Departure and combined Approach/Departure |
| `centerFrequencies` | Center |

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

Explicit `CD/P`, `CD/S`, pre-taxi/pre-departure clearance,
`APCH/P`, `APCH/S`, `DEP/P`, `DEP/S`, and `APCH/DEP/P` or `/S` uses are recognized.
Combined uses remain one record, preserving source-row coverage counts. Raw use
qualifiers such as `IC` remain available to clients. Named procedure frequencies,
ambiguous abbreviations, and approach/departure roles mentioned only in remarks
are not inferred as these services.

`hours` is the source `TOWER_HRS` text. It describes the tower even when repeated
on an ATIS or Ground record. It is not a service-specific operating schedule.
The join uses the **serviced** FAA identifier, state, country, and facility type,
including AWOS/ASOS records associated with that airport. Ambiguous matches are
omitted. Exact duplicates are removed. Distinct sectors and restrictions remain.
UNICOM and approach channels cannot substitute for CTAF.

## Fixes, airways and preferred routes

- The `fixes` export includes all FIX records and `vfrWaypointCount`.
  Select `kind: "vfr-waypoint"` from `FIX_USE_CODE=VFR`. The `VP` prefix alone
  also matches some instrument identifiers.
- In `ZLayerAirways`, `segments[].gap` preserves `AWY_SEG_GAP_FLAG`. A true
  flag marks a break even if `AIRWAY_STRING` looks continuous.
- VOR stations retain `stationDeclinationDeg` from `MAG_VARN` and
  `MAG_VARN_HEMIS`, east positive. Missing values stay absent.

### Preferred routes

`preferred-routes.json` has type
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

## Geographic magnetic variation

Navigation includes the global **WMM2025** [NOAA and BGS model](https://www.ncei.noaa.gov/products/world-magnetic-model)
as `magnetic-model`. The builder verifies the pinned `data/WMM2025.COF` checksum
for both local and online builds. VOR station alignment remains a separate
field in the navaid data.

The JSON contract uses `type: "ZLayerMagneticModel"` and `schemaVersion: 1`.

- `effectiveDate` identifies the enclosing FAA cycle. The model interval
  `[validFrom, validUntil)` covers **2025-01-01 through 2029-12-31** with `epoch: 2025`.
  A newer chart edition or rebuild does not extend this interval. Consumers must
  check the evaluation date and avoid presenting an expired model as current.
- `coefficients` contains 90 tuples through degree/order 12. `coefficientFields`
  defines the order as `[n, m, g, h, gDot, hDot]`. Main-field terms are in nT.
  Annual changes are in nT/year. Coefficients use Schmidt semi-normalization.
- Evaluate with WGS84 geodetic latitude/longitude, height above the ellipsoid, and
  decimal year. `referenceRadiusKm` is the model's 6371.2 km spherical reference
  radius. This is the complete coefficient model, requiring a WMM evaluator in
  the consumer. The JSON is not a grid of precomputed degree values.
- Use east-positive declination in `magnetic = wrap360(true - declination)`.
  Apply the same local variation to displayed heading, track, and desired course.
  Keep route geometry in true coordinates. Consumers should respect WMM's polar
  blackout/caution zones when presenting magnetic bearings.
- `source` records the provider, official download URL, original filename, and
  original coefficient SHA-256. The manifest entry also records the exported JSON
  `bytes` and `sha256`. `count` is the number of coefficient tuples.

To update the model, replace the official coefficient file, its identity/checksum
and validity constants in `lib/nav/magnetic-model.ts`, the published-value tests, and
the third-party notice. Verify against NOAA's release before publishing.
Bump the navigation builder version for new inputs. Then rebuild
navigation and upload the complete cycle's `nav/` directory. Client URLs use the
product's content-addressed filename. See [third-party notices](../THIRD_PARTY_NOTICES.md).
