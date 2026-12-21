# Update cycles and manual maintenance

Four independent daily builds check airspace, charts (including d-TPP),
filed routes (AQ) and obstacles (DOF). The scheduler lives outside the
application. All commands build local output. Publication is a separate step.

## Which date answers which question?

| Question | Evidence |
| --- | --- |
| When did a check succeed? | The job log, airspace `checkedAt` and private `obstacles/last-check.json` and `route-history/last-check.json`. An offline airspace snapshot retains its original capture time. |
| Which edition applies? | The product's `effectiveDate` and, where supplied, exclusive `expirationDate`. For live FAA cycle selection the cutoff is 09:01 UTC. |
| Which source changed? | Source dates, XML and archive hashes, ETags, model validity or observation range, depending on the product. |
| When was this output assembled? | `generatedAt`. It can remain unchanged across successful checks or advance after a rebuild of the same edition. |
| What can a client load? | The product manifest or catalog and its exact file references. `cycles.json` lists dates with a product pointer. Its subsets are `rasterCycles`, `navCycles`, `tppCycles` and `supplementCycles`. Empty directories and bare book caches are ignored. |

For example, on 2026-12-21 the active AIRAC edition was 2612, starting
November 26. Its d-TPP catalog used October 29 regional books, the November 26
change notice and supplemental pages. Its Chart Supplement catalog referenced
the October 29 edition. The raster edition also began October 29. The next
AIRAC edition, 2613, starts December 24 at 09:01 UTC. Advance publication
lets the builder validate inputs ahead of that date without activating them.

## Automated checks

| Product | Version and scope | What to verify |
| --- | --- | --- |
| [Airspace](airspace.md) | Independent `build:airspace`. FAA AIS normally republishes current enroute data on the 56-day schedule. Class B/C/D and SUA each have an ArcGIS edit time and object inventory. | Compare both `sources[].updatedAt` values and `checkedAt`. Reuse validated packages on unchanged checks. An edit timestamp provides no activation or expiration time. |
| VFR, IFR and MBTiles | The latest eligible FAA listing for each raster family, normally every 56 days. ZIPs, TIFFs and sheet MBTiles stay in the build cache. | Verify the expected date and coverage of each family, then the delivery archives and region references. Overlapping regions share archives. |
| [Navigation](terminal-data.md) | APT, FRQ, FIX, NAV and CIFP follow 28-day editions. AWY, PFR, DP and STAR rows carry the preceding 56-day edition on notice cycles. | Compare the selected cycle with CSV group dates and the CIFP header. NASR filing routes, coded legs and plate pages serve different purposes. |
| [d-TPP](procedures.md) | A 28-day XML catalog. The 56-day regional books can be supplemented by a mid-cycle change notice. The Pacific book belongs to Chart Supplement. | Follow the manifest to the catalog and its book URLs. Check unindexed and unresolved page counts separately from approach-to-CIFP matches. |
| Chart Supplement | The full build writes a catalog for each d-TPP revision. The XML and PDF validity interval can span two revisions. | Confirm all nine regions for national coverage and check PDF dates against XML. Resolve relative URLs from the catalog directory. |
| [Filed routes](route-history.md) | The scheduled `build:history` checks the AQ snapshot. It can change within one FAA cycle. | Use the source timestamp and `observationRange`. The cycle in the URL identifies the bundle. Older snapshots can contain different history. |
| [Daily obstacles](obstacles.md) | The scheduled `build:obstacles` checks the FAA Daily DOF using a strong ETag and Last-Modified. The full GeoJSON and the smaller index for obstacles at least 500 ft AGL derive from one ZIP. | Compare the upstream validators and the index's source identity. Check the job log if the FAA timestamp stays unchanged. |

The national builder [pins the cutoff](../download-charts.ts) before
downloading. It requires the expected 56-day raster edition, all configured
sheets, all 25 regional procedure books and nine supplements. On a notice
cycle it also requires the current CN. Missing book targets stop publication.
Individual pages without a book target remain valid. Standalone commands
support regional subsets and XML-only procedure catalogs.

The scheduler passes `--independent-feeds` to `build:charts`. The default
local command still runs all stages including AQ and DOF. Airspace always
runs separately. A scheduled chart job uses verified same-cycle AQ data,
retains verified previous history for that cycle on a cache miss, or omits
the optional feed. On a new date the AQ job prepares its export before
navigation exists. A later AQ job can publish a nav-only update once the
public and private FAA inputs and terminal data agree.

## Manual products and inputs

The scheduler runs `npm run check:updates -- --product=far` daily, `aim`
weekly and `maintenance` monthly. Reports live in `dist/checks/`. For a
different chart root use `--origin=DIR`. These checks never replace a reader,
terrain, Glide or WMM. A reader's `review` flag persists across successful
checks until the reviewed source fingerprint is acknowledged by rerunning
the check with `--reviewed=HASH`. Save the report with the release. A source
check failure preserves the previous successful report.

| Product or input | Trigger for review | Refresh and verify |
| --- | --- | --- |
| FAR | Compare the [eCFR title dates](https://www.ecfr.gov/api/versioner/v1/titles.json) for 14 and 49 independently. The check hashes the selected XML when dates advance and the GovInfo ZIP when its validators change. | Run `build:far` with a fresh `--release-dir`. Record the actual XML and graphics inputs, review [rendering regressions](far-regression.md) and publish only the release. Annual CFR follows the chosen year and each title's edition date. |
| AIM | Check the FAA [effective date and change number](https://www.faa.gov/air_traffic/publications/atpubs/aim_html/index.html) and the HTML pages linked by the contents. Compare the main publication markup independently of injected delivery scripts. Review figures and other assets separately. | Run `build:aim`. Check the displayed edition, search, figures and worker precache. Exclude `download-manifest.json` and sibling backups. Unchanged binary assets can share copy-on-write storage on supported filesystems. The download time records retrieval. |
| [Terrain](terrain.md) | Compare the USGS current inventory with published provenance monthly. A missing XML validator requires review. Review changes to `data/terrain-regions.json` separately. | Run online `build:terrain` for the complete intended coverage. Check the source list, XML metadata and both maximum and surface grids. Estimate, offline and reuse modes cannot check upstream freshness. |
| [Glide](glide.md) | The monthly check flags missing regional source inventories and changed rules. Review releases of elevation, cover, vegetation, mapping and hazard inputs manually. A DOF refresh alone leaves existing candidates unchanged. | Run `build:glide` for fresh analysis. Use `--refresh-sources` for corrected cached subsets. Preserve the input inventory, review coverage and stage shared packages separately. Assembly-only and packaging runs reuse analysis. |
| WMM | Verify the bundled coefficients monthly and flag the last 180 days of validity. WMM-2025 is valid up to 2030-01-01 exclusive in the [model export](../lib/magnetic-model.ts). | Review the replacement coefficients, expected hash, model metadata and validity dates before expiry. Bump the nav builder version when changing bundled inputs and rebuild nav. |
| [Chart cutlines](chart-seams.md) | Check each new raster edition for changed sheets, frames, insets or seams. | Review the pinned chartmaker inputs and measured IFR frames separately. Regenerate only with reviewed inputs and verify the resulting imagery. |
| [Reviewed approach matches](../lib/approach-associations.ts) | Review ambiguous and unmatched cases by edition. | Record evidence under `data/approach-associations/<date>.json` for the matching CIFP and XML digests. Recheck after either source changes. Old reviews do not carry forward. |

## Retention and publication

- A successful full build normally keeps two completed editions **per product**
  locally. Follow every retained catalog across dates and product directories
  before assessing PDF usage. An older book can still be required by a newer
  catalog or an offline reader.
- Use `build:chart-manifests`, `build:chart-packages` and `build:chart-cycles`
  to regenerate derived output from existing inputs. These commands do not
  check FAA for new editions. `clean:generated` performs local maintenance
  and does not enforce retention on a public origin.
- Inventory files by URL, then group identical bytes by SHA-256. A duplicate
  digest measures potential storage savings. A missing reference from today's
  manifests says nothing about clients holding yesterday's manifest.
- Publish immutable payloads first, then product pointers, then the discovery
  index. Keep independent product scopes separate. Check each public pointer
  against the intended release and verify its dependencies.

The FAA describes the [d-TPP and paper TPP schedules](https://www.faa.gov/air_traffic/flight_info/aeronav/Digital_Products/dtpp/),
the [AIS current and pending datasets](https://aeronav.faa.gov/Open_Data_Supp/Data_Dictionary.pdf#page=2),
the [28-day NASR subscription](https://www.faa.gov/air_traffic/flight_info/aeronav/aero_data/NASR_Subscription/)
and the [Daily DOF](https://www.faa.gov/air_traffic/flight_info/aeronav/digital_products/dailydof/).
