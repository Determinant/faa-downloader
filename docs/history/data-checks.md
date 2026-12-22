# Historical data checks

These examples document why the [current checks](../update-cycles.md)
distinguish editions, source identities and observation dates. Counts apply
to the recorded inputs only.

## AQ database changes

The snapshot inspected on September 16, 2026 was 93.0 MB compressed / 309.9 MB
SQLite. Its export is 9.04 MB gzip / 67.6 MB JSON, with 397,685 routes across
197,421 directional pairs. Sizes will change with later source snapshots.

On September 19, 2026, AQ replaced the legacy snapshot with a new export using
`route_type = 'filed'` instead of `'f'`. The snapshot inspected at 23:25 UTC was
35,383,766 bytes compressed and contained 125,612 filed rows, compared with
434,314 filed rows in the preserved February 13 snapshot (93,023,126 bytes
compressed). Both label formats are supported.

The new `_routes_publish_meta` table declares `window_days = 30` and selects
source summaries whose `last_seen` falls within that window. Its available rows
had last-seen dates September 15–19, despite some first-seen dates reaching back
to February 2025. This is a change in upstream selection, not a complete
replacement for the old history; use counts are still source aggregates, not
verified 30-day flight counts. Each public export reflects one source snapshot.
Retaining older sources does not merge their counts into the current export.

## Terminal data corrections

1. **Silent loss of every approach.** A local build without `FAACIFP18` previously
   succeeded and replaced `nav/` with a SID/STAR-only file. CIFP is now mandatory;
   missing input, a wrong edition, malformed coding or a missing coded family
   fails before replacing the previous bundle. There is no implicit partial mode.
2. **Different handling of terminal families.** CIFP PD/PE records were not
   exported. Departures and arrivals now use the same scoped facility index and
   leg decoder as PF/HF approaches. NASR filing topology remains unchanged and
   separate from coded, airport-specific branches.
3. **Unexplained source losses.** `NOT ASSIGNED` NASR rows now remain in an
   `excluded` ledger with their original fields. Empty routes, unassociated
   bodies, disagreements with the served-airport list and unresolved CIFP
   references have explicit diagnostics. They are not repaired by guessing.
4. **Insufficient validation.** All six NASR terminal tables require their
   schemas, including header-only tables. Orphan airport/body joins, duplicate
   associations, ambiguous bodies and duplicate point/leg sequences fail.
   CIFP orphan continuations and malformed numeric/altitude fields also fail.
   Conflicting facility definitions remain unresolved, independent of record
   order; identical definitions are harmless.
5. **Incomplete provenance and publication checks.** The manifest now records
   CIFP provenance, terminal bytes/hash and coverage. Source/exported leg counts
   must reconcile for every coded family; NASR rows must reach the output or the
   exclusion ledger. A navigation build lock covers source acquisition through
   publication and pruning.

## Verification against FAA cycle 2609

The review used the complete local FAA sources effective 2026-09-03, not only a
KVGT fixture. All existing fields in the current parser's 10,234 approaches and
1,849 NASR filing records were preserved. New fields are additive.

| Family | Procedures | Primary legs exported / in source |
| --- | ---: | ---: |
| Coded departures | 2,193 | 34,309 / 34,309 |
| Coded arrivals | 1,916 | 44,563 / 44,563 |
| Coded approaches | 10,234 | 122,204 / 122,204 |
| NASR departures | 1,159 | Filing topology, not coded legs |
| NASR arrivals | 690 | Filing topology, not coded legs |

All 201,076 primary legs and 6,744 continuation records are exported. Indexing
airport-reference records resolved 646 of the former 648 unresolved reference
occurrences: these were parser omissions, not missing FAA coordinates. The two
remaining references are PGSN Q07-Z's blank-section SN reference and KDAF R36's
absent CMY NDB. Neither is guessed from a similar identifier.

NASR diagnostics include 30 uncoded departure BASE rows (36 excluded
rows across all tables), 117 filing records without route sequences, 11 bodies
without airport associations and 10 airport/base-list discrepancies. The
unavailable-approach ledger is empty for
this edition but is exercised by regression tests.

The client's national audit offers 19,927 SID paths, 10,429 STAR paths and 37,836
approach entries. Every exported SID/STAR branch reaches a selectable path and
all 10,234 approaches have an entry. Geometry/source review diagnostics remain
on 93 SID choices and 201 approach choices, separately from 11,878 SID/STAR
choices with intentional manual endings. Source accounting is not a geometry
certification. Reproduce the report from the ZLayer repository with:

```sh
node --import=tsx tools/audit-terminal-coverage.mjs /path/to/cycle/nav /tmp/terminal-audit.json
```

Regression tests cover KVGT, real SID/STAR runway/transition branches, heliport
scoping, separate ILS DME antennas, missing and conflicting references, duplicate
legs, orphan continuations, incomplete families, local ZIP acquisition and
preservation of the entire previous navigation directory after build failure.

## FAR paragraph fixtures

The December 2026 regression fixtures record expected trees for 11 sections where tables, notes, or prose intervene between numbered clauses. The fixture includes two reviewed corrections to the original baseline. In § 91.175, (i) follows (h) at the same level. In § 91.607, the introduction to the table no longer contains (b) through (d). Other fixtures cover footnotes, compound labels, italic subclauses, embedded definition lists, outer alphabetic clauses after a list, genuine Roman subclauses, source formatting variants, and ordinary prose that must not become a definition. The checker itself has negative tests for missing text, appendices, word boundaries, vendor changes, broken generation links, and invalid expectations.

The pre-supplement generator used for the December 2026 comparison is
commit `604195318bcac5d1fbbba01f577be103c92d91b8`.

## Origin of the clipping defect

The reported Las Vegas and McCall gaps date to the nationwide IFR-low expansion
in `22e5caf` (September 15, 2026), which introduced the L07/L09 and L11/L13
community corners and joined them in the FAA Lambert projection. All 37 low-sheet
corner records remained identical through `24c3e2a`, the last revision before the
measured-frame correction. IFR-high imported its 12 corner records in `9b8b719`
(September 22); those also remained unchanged. Earlier limited IFR coverage does
not establish the history of these newly added sheet joins.

The affected published manifest was generated September 23, 2026, at
12:10:58.998 UTC (SHA-256
`aea8f8323fd08bbb2ecef6781f45a63d33c8f81ba4b7b70aa24cfed783fdae7e`).
The October 1 build/cache refactoring and October 5 native GDAL worker migration
did not introduce these gaps. The Git dates establish when the defective masks
entered the code; the manifest establishes the affected published artifact, not
an exact first-deployment timestamp.

## September 3, 2026 audit

The October 6 investigation matched all 162 source hashes and all sheet identities
to the then-published package manifest. Its scope included 58 sectionals,
37 IFR-low sheets, 12 IFR-high sheets, 34 TACs and 21 flyways. TACs, flyways and
island panels have intentional disjoint coverage; they are not expected to form
a nationwide continuous base.

The old IFR-low masks contained nine enclosed holes, including the reported
L07/L09 seam north of Las Vegas and the L11/L13 seam south of McCall. The problem
was source clipping: a nationwide zoom-8 alpha scan found no missing interior
pixels inside the existing masks in any of the five families. The 58 sectional
footprints had no enclosed holes or nearby disconnected joins. IFR-high had no
enclosed holes, but the H01/H03 join had an open gap near the western edge.

Remeasuring all IFR frames closes the reported gaps and the other recoverable
seams, including the IFR-high candidates. The enclosed IFR-low gap area falls
from approximately 18,687 to 188 square kilometres. The remaining two thin
separations lie outside every neighboring printed frame:

| Source join | Approximate extent | Maximum width |
| --- | --- | --- |
| L07/L08/L09 near JONOT, northeast of Las Vegas | 114.183–114.141°W, 36.599–36.606°N | 0.17 NM |
| Primarily L29/L30, with L28/L34 closing the ends | 83.034–76.720°W, 40.363–41.173°N | 0.20 NM |

These limits were checked against the original FAA TIFFs. Extending those masks
farther begins retaining unprinted collar space and footer labels. Preserve and
report the source limits rather than asserting that every source join is seamless.
The wider Las Vegas and McCall gaps were clipping defects; their small residuals
when removing the border were the stroke's thickness, not evidence of a datum or
georeferencing error.
