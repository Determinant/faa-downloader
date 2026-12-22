# Historical filed-route frequencies

This export counts filed routes by directional endpoint pair and engine class.
A count describes source observations. It cannot establish an ATC clearance.

## Build

```sh
npm run build:history
```

The [daily history job](update-cycles.md#dates-and-dependencies) checks the
[Aeronautic AQ database](https://aq.aeronautic.ai/api/databases/versions)
and prepares the [compressed snapshot](https://aeronautiql.s3.amazonaws.com/databases/routes.sqlite.zst)
for the current navigation edition. To include a saved database in a fully
offline build, see [navigation inputs](navigation.md#rebuilding-navigation).

## Check the result

Read `dist/route-history/last-check.json` after a successful check.

- `ready: false` means the export is prepared in `dist/sources/<date>/nav/`
  and awaits eligible navigation. A subsequent `build:charts -- --product=nav`
  can use it.
- `ready: true` means the matching local navigation bundle can carry the
  history export. The scheduler also passes `--origin=/read-only/charts`
  to require the date in the live `navCycles` list and matching FAA products.
  Only that date's navigation directory is eligible for upload.

The chart edition identifies the bundle. Check `observationRange` for
the dates actually covered. Each export reflects one source snapshot.
See [historical AQ measurements](history/data-checks.md#aq-database-changes)
for an example of a newer snapshot containing less data.

## Cache and recovery

The downloaded zstd file is cached in `dist/route-history/`, keyed by the upstream
ETag. Each online AQ check looks for a new version. Downloads use `If-Match`, including
resumed transfers, to avoid combining versions. Completed source snapshots are
retained. A newer upstream version can contain less history than its predecessor.
A successful export removes only obsolete partial downloads. Interrupted downloads
remain resumable, while fully downloaded files that fail validation are removed.
The existing build lock protects the cache through download and cleanup.
Concurrent online history builds sharing an output root fail fast and can be retried.
Decompressed SQLite files are temporary. Custom `--output` roots move the cache
along with the chart output.

Source/download/schema failures stop an online build before `nav/manifest.json`
is replaced. There is no background collector or credential file.

## Export format

```text
dist/charts/YYYY-MM-DD/nav/route-history.json.<SHA256>.gz
```

Resolve the filename through `nav/manifest.json`. It appears there as `route-history`, with `compression: "gzip"`,
`count` (directional endpoint pairs), `routeCount`, compressed `bytes`,
`uncompressedBytes`, `source`, and `observationRange`. Consumers should download
and cache the compressed bytes and decompress them as gzip before parsing JSON.
This needs no browser SQLite reader. The source SQLite is not published under
`charts/`.

### Example document

```json
{
  "type": "ZLayerRouteHistory",
  "version": 1,
  "effectiveDate": "2026-09-03",
  "source": {
    "name": "Aeronautic AQ",
    "url": "https://aq.aeronautic.ai/",
    "downloadUrl": "https://aeronautiql.s3.amazonaws.com/databases/routes.sqlite.zst",
    "etag": "\"upstream-etag\"",
    "lastModified": "2026-02-13T21:38:12.000Z",
    "sha256": "SHA-256 of the uncompressed source SQLite"
  },
  "countBasis": "source-filed-route-use-count",
  "observationRange": { "firstSeen": "2025-02-14", "lastSeen": "2026-01-27" },
  "pairs": [{
    "origin": "KSBA",
    "destination": "KSMO",
    "totalCount": 144,
    "routes": [{
      "route": "KSBA KSMO",
      "count": 114,
      "engineCounts": { "Piston": 75, "Unknown": 39 },
      "firstSeen": "2025-05-08",
      "lastSeen": "2026-01-25"
    }]
  }]
}
```

- Only positive `use_count` records with `route_type = 'f'`
  or `route_type = 'filed'` from `sfdps_routes_by_type` are included. Preferred
  records (`p` / `preferred`) are excluded. Current FAA preferred/TEC
  routes remain in `preferred-routes.json`.
- Identical route strings within a directional pair are grouped across engine
  classes. `count` sums source use counts. `engineCounts` retains the breakdown.
  Empty/missing engine classes become `Unknown`. These are not independently
  verified distinct-flight or ATC-clearance counts.
- `totalCount` sums **all** exported routes for that pair. Use it as the denominator
  for relative frequency even when displaying just the most common routes.
  For an engine filter, sum that engine's counts across all routes instead.
- Pairs are sorted by endpoint. Routes are sorted by descending count, then route
  string. Endpoints and route strings are preserved as supplied. Some source
  endpoints are fixes or coordinates. Consumers should match airport identifiers
  using NASR aliases.
- First/last observation dates are UTC calendar days. They describe the source
  history, not a fixed observation window or continuous coverage. `effectiveDate`
  identifies the packaging cycle only. Aggregates cannot yield recent 15/30-day
  counts or prove that a route was cleared by ATC.
