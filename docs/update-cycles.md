# Update cycles and manual maintenance

The scheduler runs seven daily jobs, two monthly reader jobs and one monthly
maintenance job. **Glide is entirely manual.** Local commands only prepare
files. See the [build guide](../README.md#choose-a-build) to run one yourself.

## Daily checks

A check can finish successfully with the same edition and the same files.
The following table describes what an online run checks before reusing work.

| Product | Edition or source | What the job checks |
| --- | --- | --- |
| [Airspace](airspace.md) | Two independent AIS layers | ArcGIS edit times and complete object ID sets |
| [Obstacles](obstacles.md) | Daily DOF snapshot | Strong ETag and Last-Modified for one ZIP |
| [Filed routes](route-history.md) | Aeronautic AQ snapshot | Database ETag and matching navigation edition |
| [Navigation](navigation.md) | 28-day AIRAC | NASR ZIPs, CIFP header and source dates |
| [d-TPP](procedures.md) | 28-day catalog | XML, regional books, change notice and Pacific volume |
| [Chart Supplement](procedures.md#chart-supplement-airport-pages) | 28-day catalog | XML and nine books, often valid for 56 days |
| [VFR and IFR](charts.md) | Normally 56 days | FAA listings, ZIPs and verified tile receipts |

Airspace can change independently of chart dates. Unchanged layers reuse
verified geometry. A change triggers full acquisition of the affected data.
Chart jobs may still transfer files when a server ignores conditional requests.
Only changed inputs or invalid receipts require the corresponding downstream work.

## Dates and dependencies

Use the **09:01 UTC** cutoff to select the effective FAA edition. A run fixes
the cutoff at startup. A newer file can appear before it takes effect.

For example, on December 21, 2026, navigation and d-TPP used the November 26
edition. d-TPP still referenced October 29 books plus a November 26 change
notice. The raster edition also began October 29. A client choosing November 26
for every file would miss the charts.

- **Navigation** checks the 28-day subscription. AWY, PFR, DP and STAR can
  carry the preceding 56-day edition on a change notice.
- **d-TPP** requires matching navigation for a scheduled release. A same-date
  terminal data correction waits for a catalog with matching associations.
  Follow each book URL, including references to an older edition or the
  Pacific book under Chart Supplement.
- **AQ** can update only the history in matching navigation. If that edition
  is missing, the job saves the export for the next navigation run. Navigation
  can initially ship without history.

### Which timestamp should I read?

| Question | Check |
| --- | --- |
| Did the job finish? | Job log, airspace `checkedAt` or the feed's `last-check.json` |
| Which edition applies? | `effectiveDate` and, where present, exclusive `expirationDate` |
| Did the source change? | Its ETag, source digest or upstream edit time |
| How recent are the filed routes? | AQ `observationRange` |
| When were these files built? | `generatedAt`, which can survive an unchanged check |
| Which dates can a client load? | The product's own date list in the live `cycles.json` |

## Monthly readers

| UTC schedule | Source check | Network cost |
| --- | --- | --- |
| FAR, day 1 | Independent eCFR dates for titles 14 and 49, plus GovInfo graphics | Reuse verified XML and ZIP bytes while source metadata matches |
| AIM, day 2 | Crawl pages and linked assets, including same-URL corrections | Read the site each time. Strong ETags can save binary transfers |

The host passes `--published=HASH` for the last verified live release to
`build:reader`. An equal fingerprint skips rendering. A changed release gets
a precache check, an atomic site switch and public HTTPS verification.
A failed probe restores the previous release. Only a verified release
advances the live fingerprint.

For a source check without rendering, choose one command.

```sh
npm run check:updates -- --product=far
npm run check:updates -- --product=aim
```

Inspect `dist/checks/<product>.json`. Acknowledge a reviewed fingerprint
by repeating the check with `--reviewed=HASH`. This checks the source again,
including the full AIM scan. The acknowledgement only affects the local
report. See [reader builds](readers.md) for staging and offline checks.

## Monthly maintenance

On day 1, maintenance checks terrain source revisions, the bundled World
Magnetic Model (WMM) and disk use by retained AQ databases. It leaves the
public products in place.

**Prerequisite** — provide a chart root containing `terrain/manifest.json`
and the provenance file it references. The default is `dist/charts/`.
To check an existing origin mounted elsewhere, pass its chart root.

```sh
npm run check:updates -- --product=maintenance --origin=/path/to/charts
```

Read `dist/checks/maintenance.json`. The scheduled job also passes
`--prune-private` with a separate read-only origin. That option removes
expired private editions after the checks succeed. Omit it for diagnosis.

| Review | Action |
| --- | --- |
| [Terrain](terrain.md) | Check added, changed and removed tiles, including XML-only changes. Review custom region changes separately. Rebuild manually. |
| [WMM](navigation.md#geographic-magnetic-variation) | Review warnings in the final 180 days of validity. Verify replacement coefficients and rebuild navigation. |
| [AQ](route-history.md) | Check snapshot count and bytes. A newer snapshot can cover fewer observations. |

## Manual work

- [Glide](glide.md) has no automatic source check, rebuild or publication.
  Review input inventories and screening rules before starting a full run.
  An obstacle refresh alone leaves existing Glide results untouched.
- [Chart cutlines](chart-seams.md) need review when sheet borders or
  insets change. Verify the resulting imagery.
- [Approach matches](terminal-data.md) require edition-specific evidence in
  `data/approach-associations/<date>.json`. Recheck it after CIFP or XML changes.

## Retention and publication

Running `npm run build:charts -- --product=NAME` writes `dist/checks/NAME.json`
and leaves the local index alone. The publisher verifies that receipt, copies
referenced files, switches product pointers and updates the live index last.
When adding a date, the publisher keeps the two most recent dates for that
product and preserves the other lists. Never overwrite the public `cycles.json`
with a local copy.

By default, a successful combined build or scheduled maintenance retains
two completed local editions **per product**. The standalone navigation
builder also prunes its own editions. Follow retained catalogs across dates
before removing any book. Older clients can still hold earlier manifests,
so public retention is independent. See [chart storage](charts.md#storage-and-migration).

## Source references

The FAA describes the [d-TPP and paper TPP schedules](https://www.faa.gov/air_traffic/flight_info/aeronav/Digital_Products/dtpp/),
the [AIS current and pending datasets](https://aeronav.faa.gov/Open_Data_Supp/Data_Dictionary.pdf#page=2),
the [28-day NASR subscription](https://www.faa.gov/air_traffic/flight_info/aeronav/aero_data/NASR_Subscription/)
and the [Daily DOF](https://www.faa.gov/air_traffic/flight_info/aeronav/digital_products/dailydof/).
