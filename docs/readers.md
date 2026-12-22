# FAR and AIM readers

Choose a standalone build for a local site. For the [monthly workflow](update-cycles.md#monthly-readers),
use a source check or a staged candidate. None of these commands switches
the public site.

| Goal | FAR | AIM |
| --- | --- | --- |
| Standalone site | `npm run build:far` | `npm run build:aim` |
| Source check only | `npm run check:updates -- --product=far` | `npm run check:updates -- --product=aim` |
| Staged candidate | `npm run build:reader -- --product=far` | `npm run build:reader -- --product=aim` |

## FAR PWA

Build a fresh, self-contained release and audit it against its inputs.
Install `xsltproc` and `unzip` first.

```sh
npm run build:far -- --release-dir=dist/far-site
node tools/audit-far-paragraphs.mjs dist/far-site dist/far
```

Choose a new release directory each time. Serve its **contents** at the
[FAR site root](https://far.zlayer.fly/). Stable `far-parts/` links support
bookmarks, navigation and search. Keep `dist/far/` private. It contains
the XML, source archives and local history. Without `--release-dir`, open
`dist/far/index.html` for local review.

The default eCFR build selects Title 14, Chapter I, volumes 1–3 and adds
NTSB Part 830 and TSA Part 1552 from Title 49. Each agency and source date
appears in the reader. The builder takes referenced figures from the
[GovInfo graphics archive](https://www.govinfo.gov/bulkdata/ECFR/title-14).
For parser or renderer changes, run the [FAR regression checks](far-regression.md).

### FAR source options

| Option | Effect |
| --- | --- |
| `--date=YYYY-MM-DD` | Pin both eCFR dates. By default each title uses its own latest date. |
| `--supplement-date=YYYY-MM-DD` | Override the Title 49 eCFR date |
| `--source=annual --year=2025` | Use annual CFR editions from the same year, retaining each title's edition date |
| `--vols=1,2,3` | Select Title 14 volumes independently of the supplements |
| `--no-supplements` | Build FAA parts only. Custom title or chapter selections also omit supplements. |

To reproduce a local snapshot, supply matching XML and graphics. Run from
a working directory with a separate copy of the original inputs.

```sh
npm run build:far -- \
  --source-xml=/path/to/combined.xml \
  --ntsb-xml=/path/to/sources/ntsb-830.xml \
  --tsa-xml=/path/to/sources/tsa-1552.xml \
  --graphics-zip=/path/to/sources/ECFR-title14-graphics.zip \
  --date=YYYY-MM-DD --supplement-date=YYYY-MM-DD
```

Use the same source format for all XML files. For an annual snapshot, use
the annual source and year options in place of the dates. Missing figures
stop the build. Run `npm run build:far -- --help` for all output options.

## AIM mirror

```sh
npm run build:aim
```

The downloader follows same-site links, rewrites local references, builds
a full-text index and retains FAA paragraph links, lists and illustrations.
The npm command includes `--clean`. It replaces `dist/aim/` only after a
successful staged download. Hidden sibling backups remain until you remove
them. Use `-- --concurrency=8` to adjust parallel downloads.

Serve the contents of `dist/aim/` at the [AIM site root](https://aim.zlayer.fly/).
Exclude `download-manifest.json` and any backup directories. To create a
mirror without replacing an existing directory, run
`node --import=tsx download-aim.ts --output=dist/aim-trial`.

## Candidate files and reuse

A diagnostic writes `dist/checks/<product>.json` and leaves any staged
site intact. A candidate run clears the previous staging directory first.
Under `dist/readers/<product>/` it keeps verified source files in `inputs/`,
records the check in `candidate.json` and creates `site/` only for a changed
candidate. Without a live fingerprint the builder renders a candidate.

For a failed check, inspect the source or validation error and rerun the
same command. Only the host publisher can activate a candidate or update
the live fingerprint.

## Verify the offline sites

Install each site separately over HTTPS or localhost. Wait for the initial
install to finish, disconnect and reopen the root.

- **FAR** — search for a section, open a direct part link, check a figure in
  Part 60 and confirm both Title 49 supplements appear. Older generation
  bookmarks should still open the corresponding part.
- **AIM** — search by paragraph number and phrase. Open a nested result
  and check its enclosing branches, illustrations and table of contents.
  The search index loads on first use. Printing includes collapsed text.
- **Both** — verify local B612 fonts, menu and search on a narrow screen.
  Each site stores its own light or dark preference.
