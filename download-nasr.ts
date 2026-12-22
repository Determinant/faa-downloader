#!/usr/bin/env node

import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { buildFingerprint, matchesArtifacts, readCachedJson, recordCachedJson } from './lib/shared/build-cache.ts';
import { faaEffectiveDate } from './lib/shared/faa-effective-date.ts';
import { DEFAULT_DOWNLOAD_CONCURRENCY, parseConcurrency } from './lib/shared/concurrency.ts';
import { NASR_INDEX_URL, acquireNasrArchives, readNasrInputs } from './lib/nav/nasr-source.ts';
import { sha256File, writeFileAtomic } from './lib/shared/fs-utils.ts';
import { pruneGeneration, publishGeneration, stageJson } from './lib/shared/publication.ts';
import { migrateNavSources, navSourceDirectory } from './lib/nav/nav-source-layout.ts';
import { buildNasrProducts } from './lib/nav/nasr.ts';
import { nasrGroupEffectiveDate } from './lib/nav/nasr-cycle.ts';
import { stageHistory } from './build-history.ts';
import { buildMagneticModel } from './lib/nav/magnetic-model.ts';
import { buildTerminalBundle } from './lib/nav/terminal-bundle.ts';
import { addCifpRunwayHeadings } from './lib/nav/runway-headings.ts';
import { acquireCifp } from './lib/nav/cifp-source.ts';
import { acquireChartBuildLock } from './lib/shared/chart-build-lock.ts';
import { DEFAULT_RETAIN_CYCLES, isCycle, parseRetainCycles, productCycleWindow } from './lib/shared/cycle-retention.ts';

// Bump when navigation projection rules or bundled magnetic-model inputs change.
const NAVIGATION_BUILDER_VERSION = 2;
type Options = {
    output: string;
    retainCycles: number;
    help: boolean;
    concurrency: number;
    sourceDir?: string;
    routeHistorySource?: string;
    preparedHistory?: boolean;
    cycle?: string;
    today?: string;
    prune?: boolean;
};

export function parseArgs(argv: string[]): Options {
    const options: Options = {
        output: 'dist',
        retainCycles: DEFAULT_RETAIN_CYCLES,
        concurrency: DEFAULT_DOWNLOAD_CONCURRENCY,
        help: false
    };
    for (const arg of argv) {
        if (arg === '--help' || arg === '-h') options.help = true;
        else if (arg.startsWith('--output=')) options.output = arg.slice('--output='.length);
        else if (arg.startsWith('--retain-cycles=')) {
            options.retainCycles = parseRetainCycles(arg.slice('--retain-cycles='.length));
        }
        else if (arg.startsWith('--concurrency=')) {
            options.concurrency = parseConcurrency(
                arg.slice('--concurrency='.length),
                '--concurrency'
            );
        }
        else if (arg.startsWith('--source-dir=')) options.sourceDir = arg.slice('--source-dir='.length);
        else if (arg.startsWith('--route-history-source=')) options.routeHistorySource = arg.slice('--route-history-source='.length);
        else if (arg.startsWith('--cycle=')) options.cycle = arg.slice('--cycle='.length);
        else throw new Error(`Unknown argument: ${arg}`);
    }
    validateOptions(options);
    return options;
}

function validateOptions(options: Options): void {
    if (!options.output.trim()) throw new Error('--output must not be empty');
    if (!Number.isSafeInteger(options.retainCycles) || options.retainCycles < 1) {
        throw new Error('--retain-cycles must be a positive integer');
    }
    if (options.sourceDir !== undefined && !options.sourceDir.trim()) {
        throw new Error('--source-dir must not be empty');
    }
    if (options.routeHistorySource !== undefined && !options.routeHistorySource.trim()) {
        throw new Error('--route-history-source must not be empty');
    }
    if (options.cycle !== undefined) {
        if (!isCycle(options.cycle)) {
            throw new Error('--cycle must be a valid YYYY-MM-DD date');
        }
        if (!options.sourceDir) {
            throw new Error('--cycle requires --source-dir; online builds select the current FAA cycle');
        }
    }
    if (options.sourceDir && !options.cycle) {
        throw new Error('--cycle is required with --source-dir');
    }
}

function printHelp(): void {
    console.log(`Usage: npm run build:nav -- [options]

Builds the navigation bundle: FAA NASR map points, airways, preferred routes,
terminal procedure sequences and CIFP approaches, NOAA WMM geographic magnetic variation model,
and Aeronautic AQ historical filed routes.
Online builds download the current FAA cycle and AQ snapshot. Local builds use
all eight CSV ZIP groups and include history only with --route-history-source.
Local builds require FAACIFP18 or the matching CIFP_YYMMDD.zip in --source-dir.
Missing terminal sources fail the build and preserve the existing nav/ bundle.
Publishes immutable files, then switches nav/manifest.json after all products succeed.

Options:
  --output=DIR        Build root (default: dist)
  --retain-cycles=N   Keep N NASR cycles (default: 2)
  --concurrency=N     Parallel downloads, 1-16 (default: ${DEFAULT_DOWNLOAD_CONCURRENCY})
  --source-dir=DIR    Use local APT/FRQ/FIX/NAV/AWY/PFR/DP/STAR ZIP archives instead of downloading
  --route-history-source=FILE  Use a local Aeronautic AQ .sqlite or .sqlite.zst
  --cycle=YYYY-MM-DD  Local effective date; required with and only valid with --source-dir
  --help, -h          Show this help

Output layout:
  DIR/charts/YYYY-MM-DD/nav/   Map points, routes, magnetic model, history, and manifest
  DIR/sources/YYYY-MM-DD/nav/  Reusable FAA navigation source inputs
`);
}

export async function pruneNasrCycles(
    chartRoot: string,
    retainCycles: number,
    preserveCycle?: string
): Promise<void> {
    if (!Number.isSafeInteger(retainCycles) || retainCycles < 1) {
        throw new Error('retainCycles must be a positive integer');
    }

    const outputRoot = path.dirname(chartRoot);
    const { oldest } = await productCycleWindow(outputRoot, 'nav', retainCycles, preserveCycle ?? faaEffectiveDate());
    if (!oldest) return;

    // A source cache may outlive its published cycle, or share a cycle with other products.
    const stale: string[] = [];
    for (const root of [chartRoot, path.join(outputRoot, 'sources')]) {
        let entries;
        try {
            entries = await fs.readdir(root, { withFileTypes: true });
        } catch (error) {
            if (error.code === 'ENOENT') continue;
            throw error;
        }
        for (const entry of entries) {
            if (!entry.isDirectory() || !isCycle(entry.name) || entry.name >= oldest) continue;
            const directory = path.join(root, entry.name, 'nav');
            try {
                if ((await fs.lstat(directory)).isDirectory()) stale.push(directory);
            } catch (error) {
                if (error.code !== 'ENOENT') throw error;
            }
        }
    }
    for (const directory of stale) {
        await fs.rm(directory, { recursive: true, force: true });
        await fs.rmdir(path.dirname(directory)).catch(error => {
            if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error;
        });
        console.log(`removed stale NASR directory "${directory}"`);
    }
}

type NasrBuildOptions = Pick<Options, 'output' | 'sourceDir' | 'cycle' | 'routeHistorySource' | 'preparedHistory' | 'today' | 'prune'> & {
    retainCycles?: number;
    concurrency?: number;
};

export async function buildNasrData(options: NasrBuildOptions): Promise<void> {
    const buildOptions: Options = {
        ...options,
        output: options.output ?? 'dist',
        retainCycles: options.retainCycles ?? DEFAULT_RETAIN_CYCLES,
        concurrency: parseConcurrency(
            options.concurrency ?? DEFAULT_DOWNLOAD_CONCURRENCY
        ),
        help: false
    };
    validateOptions(buildOptions);
    const outputRoot = path.resolve(buildOptions.output);
    const chartRoot = path.join(outputRoot, 'charts');
    await fs.mkdir(chartRoot, { recursive: true });

    const release = await acquireChartBuildLock(path.join(chartRoot, '.navigation'));
    try {
        if (buildOptions.sourceDir && buildOptions.cycle &&
            path.resolve(buildOptions.sourceDir) === path.join(chartRoot, buildOptions.cycle, 'nasr')) {
            buildOptions.sourceDir = navSourceDirectory(outputRoot, buildOptions.cycle);
        }
        await migrateNavSources(outputRoot);
        await buildNavigationCycle(buildOptions, outputRoot, chartRoot);
    } finally {
        await release();
    }
}

async function buildNavigationCycle(buildOptions: Options, outputRoot: string, chartRoot: string): Promise<void> {
    const { cycle, archives } = await acquireNasrArchives(outputRoot, buildOptions);
    const sourceRoot = navSourceDirectory(outputRoot, cycle);
    const cycleDirectory = path.join(chartRoot, cycle);

    await fs.mkdir(cycleDirectory, { recursive: true });
    const stagingDirectory = await fs.mkdtemp(path.join(cycleDirectory, '.nav-build-'));

    const navigationDirectory = path.join(cycleDirectory, 'nav');
    const manifestFile = path.join(navigationDirectory, 'manifest.json');
    const receipt = path.join(sourceRoot, 'navigation.build.json');
    try {
        const cifp = await acquireCifp(cycle, sourceRoot, buildOptions.sourceDir);
        const sourceArchives = [...await Promise.all(archives.map(async ({ group, url, file }) => ({
            group, effectiveDate: nasrGroupEffectiveDate(cycle, group), url,
            filename: path.basename(file), sha256: await sha256File(file)
        }))), cifp.source];
        const inputSha256 = buildFingerprint({ builder: NAVIGATION_BUILDER_VERSION, cycle, sourceArchives });
        type Product = { id: string; file: string; bytes: number; sha256: string; [key: string]: unknown };
        type Manifest = { schemaVersion: number; effectiveDate: string; generatedAt: string; source: string;
            sourceArchives: typeof sourceArchives; products: Product[] };
        const previous = await readCachedJson<Manifest>(manifestFile, receipt, inputSha256);
        let artifacts = previous?.products.filter(product => product.id !== 'route-history');
        if (!artifacts || !await matchesArtifacts(navigationDirectory, artifacts)) {
            const inputs = await readNasrInputs(archives, outputRoot);
            const products = buildNasrProducts(inputs);
            for (const [name, count] of [['airports', products.airports.features.length], ['fixes', products.fixes.features.length],
                ['navaids', products.navaids.features.length], ['airways', products.airways.airways.length]] as const) {
                if (!count) throw new Error(`NASR projection contains no ${name}; inspect source validation and exclusions before publishing`);
            }
            if (products.effectiveDate !== cycle) {
                throw new Error(
                    `NASR page cycle ${cycle} does not match CSV effective date ${products.effectiveDate}`
                );
            }
            const terminal = buildTerminalBundle(inputs, cifp.text, products.effectiveDate, cifp.source);
            addCifpRunwayHeadings(products.airports, cifp.text);
            const magneticModel = await buildMagneticModel(products.effectiveDate);
            const magneticModelFile = 'magnetic-model.json';

            const definitions = [
                ['airports', 'airports.geojson', products.airports, products.airports.features.length],
                ['fixes', 'fixes.geojson', products.fixes, products.fixes.features.length],
                ['navaids', 'navaids.geojson', products.navaids, products.navaids.features.length],
                ['airways', 'airways.json', products.airways, products.airways.airways.length],
                ['preferred-routes', 'preferred-routes.json', products.preferredRoutes, products.preferredRoutes.routes.length],
                ['terminal-procedures', 'terminal-procedures.json', terminal, terminal.procedures.length],
                ['magnetic-model', magneticModelFile, magneticModel, magneticModel.coefficients.length],
            ] as const;
            artifacts = await Promise.all(definitions.map(async ([id, name, data, count]) => ({
                id, count, ...await stageJson(stagingDirectory, name, data),
                ...(id === 'fixes' ? { vfrWaypointCount: products.fixes.features.filter(
                    feature => feature.properties.kind === 'vfr-waypoint').length } : {}),
                ...(id === 'terminal-procedures' ? { schemaVersion: 2, coverage: terminal.coverage } : {}),
                ...(id === 'magnetic-model' ? { model: magneticModel.model, validFrom: magneticModel.validFrom,
                    validUntil: magneticModel.validUntil, source: magneticModel.source } : {}),
            })));
            await writeFileAtomic(path.join(sourceRoot, 'coverage.json'),
                `${JSON.stringify({ effectiveDate: products.effectiveDate,
                    tables: products.coverage, excluded: products.excluded })}\n`);
        } else {
            console.log(`NASR navigation products for ${cycle} are already current`);
        }

        let history: Product | undefined = await stageHistory(stagingDirectory, {
            outputRoot, effectiveDate: cycle, sourceFile: buildOptions.routeHistorySource,
            offline: Boolean(buildOptions.sourceDir), preparedOnly: buildOptions.preparedHistory
        });
        if (!history && buildOptions.preparedHistory) {
            // Preserve previously published history for this edition when the independent
            // producer was interrupted. A new cycle can ship without the optional feed.
            const retained = previous?.products.find(product => product.id === 'route-history');
            if (retained && await matchesArtifacts(navigationDirectory, [retained])) history = retained;
            console.warn(`No prepared AQ for ${cycle}: ${history ? 'retaining verified history' : 'omitting optional history'}`);
        }

        const manifest: Manifest = {
            schemaVersion: 3,
            effectiveDate: cycle,
            generatedAt: new Date().toISOString(),
            source: NASR_INDEX_URL,
            sourceArchives,
            products: [
                ...artifacts,
                ...(history ? [history] : [])
            ]
        };
        const unchanged = previous && isDeepStrictEqual({ ...previous, generatedAt: '' }, { ...manifest, generatedAt: '' }) &&
            await matchesArtifacts(navigationDirectory, manifest.products);
        if (!unchanged) {
            await publishGeneration(stagingDirectory, navigationDirectory, manifest);
            await recordCachedJson(manifestFile, receipt, inputSha256);
        }
        await pruneGeneration(navigationDirectory, manifest.products.map(product => product.file));
        if (buildOptions.prune !== false) await pruneNasrCycles(chartRoot, buildOptions.retainCycles, cycle);

        console.log(`NASR navigation data is ready under ${navigationDirectory}`);
    } finally {
        await fs.rm(stagingDirectory, { recursive: true, force: true });
    }
}

async function main(): Promise<void> {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) printHelp();
    else await buildNasrData(options);
}

const entryPath = process.argv[1] ? pathToFileURL(process.argv[1]).href : '';
if (import.meta.url === entryPath) {
    main().catch(error => {
        console.error('❌ Error:', error);
        process.exitCode = 1;
    });
}
