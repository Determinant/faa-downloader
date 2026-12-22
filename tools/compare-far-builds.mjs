import fs from 'node:fs/promises';
import { compareFarBuilds } from '../lib/readers/far-regression.ts';

const [baseline, candidate, output, expectedPath] = process.argv.slice(2);
if (!baseline || !candidate || !output) {
    throw new Error('Usage: node tools/compare-far-builds.mjs BASELINE_DIR CANDIDATE_DIR REPORT_JSON [EXPECTED_DIFFERENCES_JSON]');
}

const expected = expectedPath ? JSON.parse(await fs.readFile(expectedPath, 'utf8')) : [];
const report = await compareFarBuilds(baseline, candidate, expected);
await fs.writeFile(output, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ ...report, changes: report.changes.map(({ kind, file, section }) => ({ kind, file, section })) }, null, 2));
if (!report.passed) process.exitCode = 1;
