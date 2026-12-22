# d-TPP and Chart Supplement

Use the dated builds for complete editions, or the catalog tools to index
PDFs already on disk. These products provide page targets for ZLayer.
[Navigation](navigation.md) supplies the coded flight procedures.

## Build

Pick the product you need. For the scheduled d-TPP build, first prepare
matching navigation in the same output root.

```sh
npm run build:charts -- --product=nav
npm run build:charts -- --product=tpp
```

For a complete Chart Supplement edition, run `npm run build:charts -- --product=cs`
independently. It downloads all nine regional books. d-TPP uses 25 regional
books, the applicable change notice and the shared Pacific Supplement.

### Reindex existing books

```sh
npm run build:procedures -- --source-xml=/path/to/d-TPP_Metafile.xml
npm run build:supplements -- --source-xml=/path/to/afd.xml --effective-date=YYYY-MM-DD
```

Omit `--source-xml` to fetch the relevant XML online. Neither catalog tool
downloads the regional books. The procedure builder uses
`dist/sources/<date>/tpp/` and the Pacific book in `dist/sources/<date>/cs/`.
It also reads older fixed-name books under `dist/charts/` when needed.
Missing books leave individual FAA plate URLs and unindexed records in the
standalone catalog. Missing navigation leaves associations unavailable.

## Update and recovery

The [edition cutoff](update-cycles.md#dates-and-dependencies) applies to
the whole run. The builder validates the dated XML cycle and timestamps
before downloading charts. It caches the XML at
`dist/sources/<date>/tpp/d-tpp_Metafile.xml` and rechecks same-date corrections.

If indexing fails, correct the input and rerun the failed product. To repair
only local metadata, use `npm run build:procedures -- --effective-date=YYYY-MM-DD`
with the completed navigation edition. Run `npm run build:chart-cycles` if
the local discovery index needs updating. Only the dated product command
writes the receipt for scheduled publication.

## Output

```text
dist/charts/<effective-date>/tpp/
├── tpp-*.<sha256>.pdf
├── catalog.<sha256>.json
└── manifest.json
```

The catalog contains every FAA airport and active procedure record for the cycle.
It excludes records marked deleted and the FAA's `DELETED_JOB.PDF` and
`DEL_APT_SERVED.PDF` placeholders, including those with a blank action flag. The catalog
preserves all procedure fields, including unknown ones. Each record adds
a stable ID, normalized product kind, canonical individual FAA PDF URL and
exact named destination for shared PDFs. Where available, it also gives
a combined-volume ID and verified zero-based page index.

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
`cnpage` or `cnsection`, the procedure's `volumeTarget.volumeId` is `CN`. Its page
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
page targets. Some military-only products have no combined-volume fields. Those retain
their individual FAA PDF URL and have a null volume target. Any advertised target that
cannot be resolved makes the build fail.

### Inconsistent bound sections

When an available book cannot resolve a shared textual section, the builder can
use that edition's individual PDF named by the validated FAA XML. The
[FAA product description](https://www.faa.gov/air_traffic/flight_info/aeronav/digital_products/dtpp/)
explains how d-TPP incorporates changes and supplies textual minima as
separate multi-page PDFs. The [metafile definitions](https://aeronav.faa.gov/dtpp/Metafile_XML_Definitions.pdf)
distinguish individual filenames from bound-page and section targets. These sources
establish product identity. The builder applies its own fallback rules.

The XML supplies the effective interval, filename, airport and section.
Recovery applies only to shared MIN/HOT/LAH records without a printed page.
The same lookup used for bound books finds the first page with the printed
section label and airport identifier. Embedded PDF labels and bookmarks
play no role in that lookup. Every affected airport must resolve before
the builder can publish the section.

For section L (takeoff minimums and diverse vector areas), every page needs
a single printed L label, a takeoff heading and a footer identifying the
airport's region. The builder reads the two rotated margin stamps independently
of PDF text order and compares the parsed dates and regions. Both stamps must
agree. Date-only stamps must match the XML cycle exactly. Regional stamps
and Alaska's date-only stamps can also cover the corresponding 56-day base
edition. A conflicting footer always fails, even on a page with correct dates.
Other shared sections still require regional stamps covering the edition.
Only individual PDFs use the separate layout cache version.

Online builds conditionally revalidate those individual PDFs under
`sources/<effective-date>/tpp/individual/<PDF_NAME>`. Offline `--source-xml` builds
use only files already present at that path. Supplemental document IDs beginning
with `DTPP` resolve through the existing `catalog.volumes` contract. Original XML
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
not establish nationwide coverage. See `test/integration/procedure-sections.test.ts`.

The builder copies each selected source into an independent snapshot before hashing
and indexing it, using a filesystem reflink when available. Publication uses a
hash-named PDF. An existing file must match that identity. The original PDF bytes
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
the TPP catalog. `--source-xml=PATH` supports offline builds. Downloaded XML is cached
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
file. No MBTiles rebuild is needed. ZLayer loads the small catalog when Plates opens,
and only downloads a regional book when its Chart Supplement row is selected.
