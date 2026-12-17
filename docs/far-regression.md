# FAR generation regression checks

Compare the previous generator and the candidate using the **same XML sources and date**. Build the baseline in an isolated directory; do not overwrite the working tree or fetch a newer snapshot for either side. The pre-supplement generator used for the December 2026 comparison is commit `604195318bcac5d1fbbba01f577be103c92d91b8`.

Run the focused checks before publication:

```sh
npm run check
node --import=tsx --test test/core.test.ts test/far-definitions.test.ts test/far-regression.test.ts test/far-supplements.test.ts test/search.test.ts test/site-publication.test.ts
node tools/compare-far-builds.mjs BASELINE_SITE CANDIDATE_SITE comparison.json
```

The comparison follows the part links in each site's shell and executes each page's own local scripts in JSDOM. It compares the complete regulation article's source text, section IDs and order, rendered section text and trees, and rendered text outside numbered sections, including appendices, headings, and authority/source notices. It also checks navigation and search entries. Whitespace is normalized while preserving word boundaries. Generated directory names and cache-busting timestamps are normalized. NTSB 830 and TSA 1552 are permitted additions when absent from the baseline; once present, they receive the same comparisons as the FAA parts. Added parts are checked for text preservation during rendering.

Any tree or rendered-text difference fails the comparison by default, including changes to ordinary prose with unchanged tree JSON. Review the full before/after values in the report's `changes` array. For intentional differences, a fourth argument can supply an array of exact expectations with `kind`, `file`, `section`, `before`, `after`, and a nonempty `reason`. The kinds are `tree`, `rendered-section`, and `rendered-part`; the last uses an empty `section`. Older expectations without `kind` mean `tree`. The hashes in `differences` are SHA-256 hashes of the JSON-serialized before/after values. Tree fingerprints retain their original whitespace convention, with rendered text checked separately.

Only record an expectation after checking the change against the XML source. Unexpected differences, stale or duplicate expectations, source-text changes, definition text loss, missing pages, and runtime failures all fail the comparison. A tree expectation does not excuse a rendered-text change in the same section. Check definition parents and subclauses against the XML source as well as the counts.

The December 2026 regression fixtures retain the old generator's trees for 11 sections where tables, notes, or prose intervene between numbered clauses. Other fixtures cover embedded definition lists, outer alphabetic clauses after a list, genuine Roman subclauses, source formatting variants, and ordinary prose that must not become a definition. The checker itself has negative tests for missing text, appendices, word boundaries, vendor changes, broken generation links, and invalid expectations.

These checks compare synchronous DOM content and tree structure; they do not verify CSS layout, visibility, or all browser behavior. They are regression checks, not proof of universally correct interpretation of CFR prose. Existing ambiguous-marker behavior must be distinguished from new changes.

Publish only after the comparisons and focused tests pass. Verify the public assets against the checked build and exercise the repaired client trees. Keep the previous published directory as a rollback backup.
