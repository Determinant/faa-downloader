#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { readJson, readRecordedJson, recordCachedJson } from './lib/shared/build-cache.ts';
import { acquireChartBuildLock } from './lib/shared/chart-build-lock.ts';
import { verifyNavigation } from './lib/shared/cycle-retention.ts';
import { airacCycleForDate, faaEffectiveDate } from './lib/shared/faa-effective-date.ts';
import { writeFileAtomic } from './lib/shared/fs-utils.ts';
import { navSourceDirectory } from './lib/nav/nav-source-layout.ts';
import { publishGeneration, pruneGeneration, stageArtifact, type Artifact } from './lib/shared/publication.ts';
import { buildRouteHistory } from './lib/nav/route-history.ts';

export async function stageHistory(staging: string, options: Omit<Parameters<typeof buildRouteHistory>[0], 'destination'>) {
    const name = 'route-history.json.gz', destination = path.join(staging, name);
    const history = await buildRouteHistory({ ...options, destination });
    if (!history) return;
    const identity = await stageArtifact(staging, name, await fs.readFile(destination));
    await fs.rm(destination);
    return { id: 'route-history', compression: 'gzip', ...history, ...identity };
}

type Navigation = { effectiveDate: string; generatedAt: string; products: (Artifact & { id: string })[] };
function withoutHistory({ generatedAt, products, ...edition }: Navigation) {
    return { ...edition, products: products.filter(product => product.id !== 'route-history') };
}

/** Prepare even when the new cycle has no nav yet. Never let this job switch
 * the FAA inputs or the terminal data referenced by the public TPP catalog. */
export async function buildHistory(options: { output: string; today?: string; origin?: string; sourceFile?: string }) {
    const outputRoot = path.resolve(options.output);
    const { effectiveDate } = airacCycleForDate(options.today ?? faaEffectiveDate());
    const charts = path.join(outputRoot, 'charts');
    await fs.mkdir(charts, { recursive: true });
    const release = await acquireChartBuildLock(path.join(charts, '.navigation'));
    let staging: string | undefined;
    try {
        staging = await fs.mkdtemp(path.join(outputRoot, '.history-'));
        const history = await stageHistory(staging, { outputRoot, effectiveDate, sourceFile: options.sourceFile });
        if (!history) throw new Error('Missing AQ export');
        const directory = path.join(charts, effectiveDate, 'nav');
        const file = path.join(directory, 'manifest.json');
        const receipt = path.join(navSourceDirectory(outputRoot, effectiveDate), 'navigation.build.json');
        const recorded = await readRecordedJson<Navigation>(file, receipt);
        let ready = Boolean(recorded);
        if (recorded) await verifyNavigation(directory, effectiveDate);
        if (recorded && options.origin) {
            const live = await readJson(path.resolve(options.origin, effectiveDate, 'nav/manifest.json')) as Navigation;
            const index = await readJson(path.resolve(options.origin, 'cycles.json')) as { navCycles: string[] };
            ready = index?.navCycles?.includes(effectiveDate) && live &&
                isDeepStrictEqual(withoutHistory(live), withoutHistory(recorded.value));
        }
        if (ready) {
            const previous = recorded.value;
            const products = [...withoutHistory(previous).products, history];
            if (!isDeepStrictEqual(products, previous.products)) {
                await publishGeneration(staging, directory, { ...previous, generatedAt: new Date().toISOString(), products });
                await recordCachedJson(file, receipt, recorded.inputSha256);
                await pruneGeneration(directory, products.map(product => product.file));
            }
        } else console.log(`AQ prepared for ${effectiveDate}, awaiting matching FAA navigation`);
        await writeFileAtomic(path.join(outputRoot, 'route-history/last-check.json'), JSON.stringify({
            effectiveDate, checkedAt: new Date().toISOString(), source: history.source, ready: Boolean(ready)
        }));
        return ready ? effectiveDate : '';
    } finally {
        try { if (staging) await fs.rm(staging, { recursive: true, force: true }); }
        finally { await release(); }
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    const { values } = parseArgs({ options: {
        output: { type: 'string', default: 'dist' }, origin: { type: 'string' }, help: { type: 'boolean', short: 'h' }
    } });
    if (values.help) console.log('npm run build:history -- [--output=dist] [--origin=READ_ONLY_CHARTS]');
    else {
        if (!values.output.trim()) throw new Error('--output must not be empty');
        await buildHistory({ output: values.output, origin: values.origin });
    }
}
