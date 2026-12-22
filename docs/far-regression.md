# FAR regression checks

Compare two generators using identical XML, source dates and graphics.
Keep the baseline in a separate directory. For a default eCFR build,
follow the [reader guide](readers.md#far-pwa) to create a fresh candidate
at `dist/far-site/` and retain the XML in `dist/far/`.

## Run the checks

```sh
npm run check
node --import=tsx --test test/unit/core.test.ts test/unit/search.test.ts \
  test/integration/far-*.test.ts test/release/far-*.test.ts \
  test/release/site-publication.test.ts
node tools/audit-far-paragraphs.mjs dist/far-site dist/far
node tools/compare-far-builds.mjs /path/to/baseline dist/far-site comparison.json
```

## Read the paragraph audit

The audit reads `combined.xml` and the two Title 49 inputs in `sources/`
independently of the generator's parser. It checks section IDs and order,
text, paragraph markers, formatted terms and unnumbered parents.

- `issues` fail the audit. Compare the rendered page with the XML.
- `review` flags numbering gaps. In the December 14, 2026 snapshot,
  § 91.107(a)(3)(iii)(B)(3) already starts at (ii). Preserve source numbering.

The XML comparison ignores whitespace. The before-and-after HTML comparison
preserves word boundaries. A compound prefix can gain a space between labels.

## Review the comparison

The comparison runs each site's own scripts in JSDOM. It checks source and
rendered text, section trees, appendices, headings, notices, navigation and
search. It normalizes generated directories and cache-busting timestamps.
If a baseline predates Parts 830 and 1552, additions are allowed and still
checked for text preservation.

Inspect `changes` in `comparison.json`. A rendered-text difference can fail
even when the tree matches. Review every intentional change against the XML
before adding an expectations file as the fourth argument.

Each expectation needs `kind`, `file`, `section`, `before`, `after` and a
nonempty `reason`. Use `tree`, `rendered-section` or `rendered-part`. For a
whole part, use an empty section. The hashes in `differences` are SHA-256
of the JSON-serialized values. Missing kinds default to `tree`.

Unexpected changes, stale or duplicate expectations, source-text changes,
definition loss, missing pages and runtime failures stop the comparison.
See [regression fixtures](history/data-checks.md#far-paragraph-fixtures)
for examples. After the checks pass, [test both layout and offline behavior](readers.md#verify-the-offline-sites)
in a browser. JSDOM cannot verify visual layout.
