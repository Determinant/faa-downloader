# d-TPP procedure catalog

Status: implemented

`faa-regs` builds the cycle-versioned procedure feed used by ZLayers. Downstream
clients do not need to parse FAA HTML/XML or split the combined TPP PDFs.

## Build

```bash
npm run build:procedures
npm run build:procedures -- --source-xml=/path/to/d-TPP_Metafile.xml
```

`build:charts` runs this stage automatically. A local source XML makes the standalone
build network-free. The standalone stage indexes TPP books already present under
`sources/<cycle>/tpp/` and the Pacific book under `sources/<cycle>/cs/`; it does not
download them. Legacy fixed-name books under the same `charts/` folders are also
accepted, with downloaded sources taking precedence within each edition. Without
local books, the catalog still includes individual plate URLs, and its manifest
reports unindexed procedures.

Online builds derive the dated XML URL from the 28-day AIRAC schedule and the
0901Z effective-time cutoff. They do not depend on the FAA search page retaining
the preceding edition's link during rollover. The XML's cycle, start date, end
date, and 0901Z timestamps must match the selected edition; missing or invalid
XML fails the build without substituting another cycle.

XML is cached under `sources/<effective-date>/tpp/d-tpp_Metafile.xml`, with
conditional revalidation for same-edition corrections and retries for transient
download failures. `build:charts` validates and retains this input before chart
downloads and tiling, then indexes the downloaded books after navigation finishes.
A build crossing 0901Z keeps its startup edition and validated XML. Source-cache
updates and catalog publication have separate per-cycle locks.

To finish the metadata stages after an earlier run failed at procedures, use the
effective date printed by that run's completed navigation stage:

```bash
npm run build:procedures -- --effective-date=2026-09-03
npm run build:supplements -- --effective-date=2026-09-03
npm run build:obstacles
npm run build:chart-cycles
```

This reuses the existing books and navigation output. A normal `build:charts`
rerun also reuses verified downloads and tiles, but selects the current edition.

SID/STAR waypoint sequences belong to `build:nav` and its `terminal-procedures`
manifest product in `nav/`. This stage owns the plate catalog and PDF page targets in `tpp/`.

## Output

```text
dist/charts/<effective-date>/tpp/
├── tpp-*.<sha256>.pdf
├── catalog.<sha256>.json
└── manifest.json
```

The catalog contains every FAA airport and active procedure record for the cycle.
It excludes records marked deleted and the FAA's `DELETED_JOB.PDF` and
`DEL_APT_SERVED.PDF` placeholders, including those with a blank action flag. It keeps
all procedure-record fields, including unknown fields, and adds:

- a stable record ID and normalized product kind;
- a canonical FAA individual-PDF URL;
- the exact named destination used by shared PDFs; and
- a combined-volume ID and verified zero-based PDF page index when available.

The manifest names the current catalog and records cycle dates, source and volume
SHA-256 hashes, counts, and schema and builder versions. Resolve the catalog through
the manifest. Its indexed and unindexed counts make partial regional builds explicit.
The builder publishes the immutable catalog before atomically replacing the manifest,
then removes earlier same-cycle catalog files from local output. A per-cycle lock
serializes publication and cleanup. PDF hashes are checked again after page indexing.

## Page targets

The FAA `bvpage` value is a printed page label, not a PDF page index. The builder reads
the combined TPP page geometry, matches the printed label at the physical page edge,
and publishes the zero-based index. It also locates each airport's first page in shared
sections for takeoff minima, textual ODPs, DVAs, alternate/radar minima, hot spots, and
LAHSO material.

FAA metadata volume `AK-1` uses the `tpp-ak.pdf` source, and `PC-1` uses `cs-pac.pdf`.
Published URLs include each book's content hash and resolve through `catalog.volumes`.
Pacific procedures use the supplement's terminal-procedure section headers for page
labels, so they cannot collide with the supplement's other numbered sections.

At the intervening 28-day change notice, the downloader retains the regional base
books and downloads `CN.pdf` into the new cycle's source cache, publishing it as
`tpp-cn.<sha256>.pdf`. When FAA XML supplies
`cnpage` or `cnsection`, the procedure's `volumeTarget.volumeId` is `CN`; its page
index resolves against that cycle's notice. Unchanged procedures keep their base
book targets. Resolve the target's volume ID through `catalog.volumes`, since one
airport can have procedures in both the regional book and the notice. Prior-cycle
notices are never reused. Without a local current notice, these targets remain
unindexed and retain their current individual FAA PDF URLs.

Route-to-plate associations use the same-cycle terminal export from navigation
manifest versions 2 and 3. The shared-fixes layout in version 3 does not change the
terminal product or its identity checks. Manual association reviews remain tied
to their exact edition and input hashes.

IAPs, airport diagrams, SIDs, charted ODPs, and STARs normally carry direct printed
page targets. Some military-only products have no combined-volume fields; those retain
their individual FAA PDF URL and have a null volume target. Any advertised target that
cannot be resolved makes the build fail.

### Inconsistent bound sections

When an available book cannot resolve a shared textual section, the builder can
use that edition's individual PDF named by the validated FAA XML. This follows
FAA's [d-TPP product description](https://www.faa.gov/air_traffic/flight_info/aeronav/digital_products/dtpp/):
textual minima are independently supplied as multi-page PDFs, and d-TPP editions
incorporate intervening changes. The [metafile definitions](https://aeronav.faa.gov/dtpp/Metafile_XML_Definitions.pdf)
distinguish individual filenames from bound-page and section targets. These sources
establish product identity; the verification and fallback policy below is ours.

The XML supplies the effective interval, filename, airport and section. For
shared MIN/HOT/LAH records with no printed page, the builder checks the
individual PDF's exact airport destination against the first matching entry
in that section. Some PDFs omit destinations for one or all airports. For
those entries the existing section and airport lookup supplies the page.
A conflicting destination, missing airport or unresolved printed-page target
stops publication. The builder never guesses another filename or airport.

For section L (takeoff minimums and diverse vector areas), every page needs
a single L label, a takeoff heading and a footer identifying the airport's
region. The builder checks embedded section labels against printed labels
when both exist. It reads the two rotated margin stamps independently of
PDF text order and compares the parsed dates and regions. Both stamps must
agree. Date-only stamps must match the XML cycle exactly. Regional stamps
and Alaska's date-only stamps can also cover the corresponding 56-day base
edition. A conflicting footer always fails, even on a page with correct dates.
Other shared sections still require regional stamps covering the edition.
Only individual PDFs use the separate layout cache version.

Online builds conditionally revalidate those individual PDFs under
`sources/<effective-date>/tpp/individual/<PDF_NAME>`. Offline `--source-xml` builds
use only files already present at that path. Supplemental document IDs beginning
with `DTPP` resolve through the existing `catalog.volumes` contract; original XML
fields, individual URLs and raw PDF bytes remain intact. The publication remains
atomic, failed recovery keeps the preceding manifest, and unchanged verified
results retain their catalog timestamp. Repaired bound books take precedence on
the next build. Supplemental inputs are revalidated even when the XML and base
book hashes have not changed.

The October 29, 2026 EC3 capture exercises 165 unresolved entries from a misplaced
NE4 section and their recovery from the corrected EC3 individual PDF. The
November 26 test reuses the identical airport targets and page bodies with
the new margins, checking the full page index against the SHA-256 recorded
from the FAA's cycle 2612 EC3TO.PDF. The same tests cover missing and
conflicting metadata, source corrections, offline recovery and publication
retention. These captures exercise two editions of one region. They do
not establish nationwide coverage. See `test/procedure-sections.test.ts`.

The builder copies each selected source into an independent snapshot before hashing
and indexing it, using a filesystem reflink when available. Publication uses a
hash-named PDF; an existing file must match that identity. The original PDF bytes
are preserved without splitting or rewriting. Old snapshots remain available after
same-edition corrections and failed builds, including books carried into a later
catalog. Indexing never selects old hash-named snapshots as current source inputs.
ZLayer opens the indexed page and caches the complete book on demand.

Only available source books (or legacy fixed-name published books) are indexed.
This keeps a partial regional chart build valid while the nationwide individual-PDF
catalog remains complete.

## Chart Supplement airport pages

`npm run build:supplements -- --effective-date=YYYY-MM-DD` builds
`dist/charts/YYYY-MM-DD/cs/catalog.json` from existing regional source books and FAA's
small `afd_<edition>.xml` airport index. `build:charts` runs it automatically after
the TPP catalog. `--source-xml=PATH` supports offline builds; downloaded XML is cached
under `dist/supplements/`, outside the published chart tree.

Reruns hash the selected books and XML and verify the catalog against a local build
receipt before reusing it. Unchanged inputs skip directory-page scanning and leave
the catalog untouched. Changes to the available books, their contents or paths, the
XML, or the builder version require indexing again. Missing or modified catalogs
are rebuilt. `--force` explicitly rescans the books. Receipts also live under
`dist/supplements/` and do not need to be published. A per-cycle lock protects the
catalog and receipt from concurrent builders or cleanup.

The exporter verifies the PDF cover and XML effective dates, resolves printed page
numbers only inside the airport/facility-directory section, and fails on missing or
ambiguous targets. This avoids confusing Pacific's restarted terminal-procedure
numbering with its airport directory. NAVAID-only records and separate notice PDFs
are not airport entry points. Border airports may have an entry in two books.

The catalog carries the CS edition's own 56-day interval, exact zero-based page
indexes, and whole-book sizes and SHA-256 hashes. It includes airports without TPP
procedures. Upload referenced hash-named PDF snapshots before replacing this JSON
file; no MBTiles rebuild is needed. ZLayer loads the small catalog when Plates opens,
and only downloads a regional book when its Chart Supplement row is selected.
