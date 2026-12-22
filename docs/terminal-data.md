# Terminal data build and review

The navigation build publishes one complete terminal edition. `download-charts.ts`
and `download-nasr.ts` both use this path. An approach chart in the TPP catalog
does not establish that its coded procedure exists in the navigation bundle.

Follow the [navigation build instructions](navigation.md#rebuilding-navigation).
A complete bundle requires the matching CIFP edition, including all three
coded procedure families. Missing inputs stop the build before the previous
bundle can be replaced. For chart page numbers, see [d-TPP](procedures.md).

## Ownership

| Module | Responsibility |
| --- | --- |
| `lib/nav/nasr-source.ts` | Select the subscription, validate all eight ZIPs and extract the required CSV tables. |
| `lib/nav/cifp-source.ts` | Fetch dated CIFP online or read the matching local ZIP or text file. Record archive and decoded-file hashes. |
| `lib/nav/cifp.ts` | Validate the edition and fixed-width records, index facilities and decode all three procedure families. |
| `lib/nav/approach-routes.ts` | Export approaches and record missing or ambiguous main branches in the unavailable ledger. |
| `lib/nav/terminal-procedures.ts` | Check NASR DP/STAR tables and joins. Preserve filing identities, runway associations and waypoint topology. |
| `lib/nav/terminal-bundle.ts` | Require all three coded families, assemble the output and reconcile source/exported records. |
| `download-nasr.ts` | Serialize builds, stage all navigation products, commit their manifest, then prune unreferenced files. |
| `lib/charts/procedures.ts`, `build-procedures.ts` | Build the independent d-TPP chart catalog and PDF targets, including IAP, DP/ODP and STR/STAR records. |

The chart parser handles deleted records, amendments, FAA computer codes and
edition-specific PDF targets. Matching names alone cannot establish a link
between NASR filing routes and CIFP coded legs.

## Output and compatibility

`terminal-procedures.json` retains `type: ZLayerTerminalProcedures`, its existing
`procedures` filing-route array, and `approaches: ZLayerApproachRoutes` schema 2.
The manifest's `count` still counts NASR filing records, as existing clients expect.
The export also preserves the following data.

- `codedProcedures` contains airport-specific SID/STAR branches, route types,
  transition identifiers and coded legs.
- `sources` and `coverage` identify the CIFP input and count records by family.
- `excluded`, `sourceRows` and `diagnostics` account for unresolved data.
- `sourceFix` preserves the original identity of a leg with unresolved coordinates.
- Coded departures retain surveyed runway thresholds. The facility index
  includes PA/HA airport-reference coordinates.
- Coded legs keep speed, RNP, vertical angle, transition altitude, RF arc radius,
  turn validity, GNSS/FMS, route qualifiers and source altitude descriptions.
- `continuations` stay with their primary legs and preserve all 132 characters
  along with decoded W authorization and service names. Orphan, duplicate, mismatched and
  declared-but-missing continuations fail validation.
- The original CIFP ZIP or text file is retained in `dist/sources/<cycle>/nav/`,
  with decoded-file hashes in the navigation manifest. Supporting records and
  fields beyond the current projection remain available locally for audit.

ZLayer uses coded SID/STAR branches in the runway and transition picker, map,
saved routes and navlog. Filing routes remain available for older clients and
pasted strings. Clients share one national terminal file.

### Coverage limits

This export supports planning. W continuations describe service availability.
Numerical minima, some constraints and supporting ARINC records are outside
the export. FAA's CIFP readme lists exclusions including CAT II/III, PRM, GLS,
visual approaches, alternate missed approaches, some military data and
generally converging approaches. Check the ZIP's omission workbook as well.
Source counts alone cannot establish chart completeness or path geometry.

## Verification

Check the current cycle's `sources/<date>/nav/coverage.json` and manifest
against the source counts. Review excluded rows and unresolved references.
Use [cycle 2609](history/data-checks.md#verification-against-faa-cycle-2609)
as a worked audit example.

Upload the complete generated cycle's `nav/` directory and its matching manifest.
Do not upload only the terminal JSON. Existing pinned offline snapshots retain
their edition and must be refreshed through the client's normal download flow.
Neither code changes nor a successful local rebuild updates a hosted feed.
