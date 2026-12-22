# FAR generation regression checks

Compare the previous generator and the candidate using the **same XML sources and date**. Build the baseline in an isolated directory; do not overwrite the working tree or fetch a newer snapshot for either side. The pre-supplement generator used for the December 2026 comparison is commit `604195318bcac5d1fbbba01f577be103c92d91b8`.

Run the focused checks before publication:

```sh
npm run check
node --import=tsx --test test/unit/core.test.ts test/integration/far-definitions.test.ts test/release/far-regression.test.ts test/release/far-supplements.test.ts test/integration/far-theme.test.ts test/unit/search.test.ts test/release/site-publication.test.ts
node tools/audit-far-paragraphs.mjs CANDIDATE_SITE
node tools/compare-far-builds.mjs BASELINE_SITE CANDIDATE_SITE comparison.json
```

For a standalone release, use the same graphics archive for both builds. Run `node tools/audit-far-paragraphs.mjs dist/far-site dist/far` to compare the release pages directly with the private XML inputs. Use `dist/far-site` as the candidate in the comparison.

The paragraph audit is for a default eCFR build with all selected FAA parts and both Title 49 supplements. It reads `combined.xml` and the two files under `sources/` independently of the generator's marker parser. It checks section IDs and order, section text, paragraph markers, formatted term prefixes, and unnumbered parents against the rendered site. It ignores whitespace when comparing XML with HTML and preserves word boundaries when comparing HTML before and after the page scripts run. A compound prefix can gain a space between its separate tree labels.

Entries in `issues` fail the audit. Inspect `review` separately for breaks in sibling numbering. A gap can originate in the source. In the 2026-12-14 snapshot the first child of § 91.107(a)(3)(iii)(B)(3) is already labeled (ii). Leave source numbering intact. The audit recognizes the conventions in this snapshot. Check new formatting against the original XML before changing the audit.

The comparison follows the part links in each site's shell and executes each page's own local scripts in JSDOM. It compares the complete regulation article's source text, section IDs and order, rendered section text and trees, and rendered text outside numbered sections, including appendices, headings, and authority/source notices. It also checks navigation and search entries. Whitespace is normalized while preserving word boundaries. Generated directory names and cache-busting timestamps are normalized. NTSB 830 and TSA 1552 are permitted additions when absent from the baseline; once present, they receive the same comparisons as the FAA parts. Added parts are checked for text preservation during rendering.

Any tree or rendered-text difference fails the comparison by default, including changes to ordinary prose with unchanged tree JSON. Review the full before/after values in the report's `changes` array. For intentional differences, a fourth argument can supply an array of exact expectations with `kind`, `file`, `section`, `before`, `after`, and a nonempty `reason`. The kinds are `tree`, `rendered-section`, and `rendered-part`; the last uses an empty `section`. Older expectations without `kind` mean `tree`. The hashes in `differences` are SHA-256 hashes of the JSON-serialized before/after values. Tree fingerprints retain their original whitespace convention, with rendered text checked separately.

Only record an expectation after checking the change against the XML source. Unexpected differences, stale or duplicate expectations, source-text changes, definition text loss, missing pages, and runtime failures all fail the comparison. A tree expectation does not excuse a rendered-text change in the same section. Check definition parents and subclauses against the XML source as well as the counts.

The December 2026 regression fixtures retain the old generator's trees for 11 sections where tables, notes, or prose intervene between numbered clauses. The test applies two reviewed corrections. In § 91.175, (i) follows (h) at the same level. In § 91.607, the introduction to the table no longer contains (b) through (d). Other fixtures cover footnotes, compound labels, italic subclauses, embedded definition lists, outer alphabetic clauses after a list, genuine Roman subclauses, source formatting variants, and ordinary prose that must not become a definition. The checker itself has negative tests for missing text, appendices, word boundaries, vendor changes, broken generation links, and invalid expectations.

These checks compare synchronous DOM content and tree structure; they do not verify CSS layout, visibility, or all browser behavior. They are regression checks, not proof of universally correct interpretation of CFR prose. Existing ambiguous-marker behavior must be distinguished from new changes.

Publish only after the comparisons and focused tests pass. Verify the public assets against the checked build and exercise the repaired client trees. Keep the previous published directory as a rollback backup.
