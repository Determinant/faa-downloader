#!/usr/bin/env node

import fs from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';
import { hasErrorCode } from './lib/shared/errors.ts';
import { airacCycleForDate, majorCycleEffectiveDate, faaEffectiveDate } from './lib/shared/faa-effective-date.ts';
import { pdfBookFolder } from './lib/charts/pdf-layout.ts';
import { acquireChartBuildLock } from './lib/shared/chart-build-lock.ts';
import { migratePdfBooks } from './clean-generated.ts';
import { prepareProcedureCatalog } from './build-procedures.ts';
import { buildChartSupplements } from './build-chart-supplements.ts';
import { buildChartPackages, readOfflineRegions } from './build-chart-packages.ts';
import { buildNasrData } from './download-nasr.ts';
import { buildObstacles } from './lib/obstacles/obstacle-builder.ts';
import { buildChartCycles } from './build-chart-cycles.ts';
import {
    configuredRasterFilenames, discoverCharts,
    type ChartCandidate,
    type ChartExtraction,
    type ChartGroup
} from './lib/charts/chart-discovery.ts';
import {
    DEFAULT_DOWNLOAD_CONCURRENCY,
    DEFAULT_TILE_CONCURRENCY,
    mapWithConcurrency,
    parseConcurrency
} from './lib/shared/concurrency.ts';
import {
    tileCharts,
    tileMbtilesFromTiff,
    verifyGdalTools
} from './lib/charts/chart-tiler.ts';
import { downloadUserAgent, downloadFile } from './lib/shared/http-download.ts';
import { validatePdfFile } from './lib/charts/pdf.ts';
import { extractZipEntry, listZipEntries, validateZipArchive } from './lib/shared/zip.ts';
import { chartCyclePaths } from './lib/charts/chart-paths.ts';
import { migrateChartSources } from './lib/charts/chart-source-layout.ts';
import { buildFingerprint, isRecord, matchesArtifacts, readJson } from './lib/shared/build-cache.ts';
import { sha256File, writeFileAtomic } from './lib/shared/fs-utils.ts';
import { DEFAULT_RETAIN_CHART_CYCLES, parseRetainChartCycles, pruneChartCycles } from './lib/charts/chart-retention.ts';
import { productCycleWindow } from './lib/shared/cycle-retention.ts';

const DEFAULT_OUTPUT = 'dist';

type Options = {
    output: string;
    help: boolean;
    tile?: string;
    force: boolean;
    independentFeeds?: boolean;
    product?: 'raster' | 'nav' | 'tpp' | 'cs';
    concurrency: number;
    tileConcurrency: number;
    regions?: string;
    retainCycles?: number;
};

type ChartDownload = {
    candidate: ChartCandidate;
    localPath: string;
};

function parseArgs(argv: string[]): Options {
    const options: Options = {
        output: DEFAULT_OUTPUT,
        help: false,
        force: false,
        concurrency: DEFAULT_DOWNLOAD_CONCURRENCY,
        tileConcurrency: DEFAULT_TILE_CONCURRENCY
    };

    for (const arg of argv) {
        if (arg === '--help' || arg === '-h') {
            options.help = true;
        } else if (arg.startsWith('--output=')) {
            options.output = arg.slice('--output='.length);
        } else if (arg.startsWith('--tile=')) {
            options.tile = arg.slice('--tile='.length);
        } else if (arg.startsWith('--regions=')) {
            options.regions = arg.slice('--regions='.length);
        } else if (arg.startsWith('--retain-cycles=')) {
            options.retainCycles = parseRetainChartCycles(arg.slice('--retain-cycles='.length));
        } else if (arg.startsWith('--product=')) {
            const product = arg.slice('--product='.length);
            if (product !== 'raster' && product !== 'nav' && product !== 'tpp' && product !== 'cs') {
                throw new Error('Choose raster, nav, tpp or cs');
            }
            options.product = product;
        } else if (arg === '--independent-feeds') {
            options.independentFeeds = true;
        } else if (arg === '--force') {
            options.force = true;
        } else if (arg.startsWith('--concurrency=')) {
            options.concurrency = parseConcurrency(
                arg.slice('--concurrency='.length),
                '--concurrency'
            );
        } else if (arg.startsWith('--tile-concurrency=')) {
            options.tileConcurrency = parseConcurrency(
                arg.slice('--tile-concurrency='.length),
                '--tile-concurrency'
            );
        } else {
            throw new Error(`Unknown argument: ${arg}`);
        }
    }

    if (!options.output.trim()) {
        throw new Error('--output must not be empty');
    }
    if (options.tile !== undefined && !options.tile.trim()) {
        throw new Error('--tile must not be empty');
    }
    if (options.regions !== undefined && !options.regions.trim()) throw new Error('--regions must not be empty');
    return options;
}

function printHelp(): void {
    console.log(`Usage: node --import=tsx download-charts.ts [options]

Downloads current FAA charts, produces spatial/zoom WebP MBTiles, and builds navigation metadata
including the NOAA WMM geographic magnetic variation model and FAA daily obstacles.

Options:
  --product=NAME        Only raster, nav, tpp or cs. Uses prepared history for nav.
  --independent-feeds   Use prepared AQ history and leave DOF to its own job
  --output=DIR          Build root (default: dist)
  --tile=FILE           Convert one TIFF into the chart build cache
  --force               Rebuild MBTiles, packages, and Chart Supplement indexes
  --concurrency=N       Parallel downloads, 1-16 (default: ${DEFAULT_DOWNLOAD_CONCURRENCY})
  --tile-concurrency=N  Parallel MBTiles builds, 1-16 (default: ${DEFAULT_TILE_CONCURRENCY})
  --regions=FILE        Optional named offline region bounds (JSON)
  --retain-cycles=N     Keep N editions per product (default: ${DEFAULT_RETAIN_CHART_CYCLES}); preserve referenced PDFs
  --help, -h            Show this help

Output layout:
  DIR/charts/      Published PDFs and data grouped by publication date
  DIR/sources/YYYY-MM-DD/charts/ Extracted source GeoTIFFs
  DIR/sources/YYYY-MM-DD/{tpp,cs}/ Revalidated source PDFs
  DIR/zips/        Downloaded source ZIP archives grouped by publication date
  DIR/mbtiles/YYYY-MM-DD/        Intermediate sheet MBTiles, receipts, and chart-manifest.json
  DIR/charts/YYYY-MM-DD/mbtiles/ Spatial/zoom delivery archives and manifest.json
  DIR/charts/YYYY-MM-DD/nav/   NASR map data, routes, and geographic magnetic model
  DIR/sources/YYYY-MM-DD/nav/  Reusable FAA navigation source inputs
  DIR/charts/YYYY-MM-DD/tpp/   TPP books, airport/procedure catalog, and PDF page index
  DIR/charts/YYYY-MM-DD/cs/    Chart Supplement books and airport page catalog
  DIR/charts/obstacles/       Daily obstacle GeoJSON and source metadata

Example:
  npm run build:charts
`);
}

function normalizeArchivePath(value: string): string {
    return value.replaceAll('\\', '/').replaceAll(' ', '_').replace(/^\/+/, '');
}

async function validateChartDownload(filePath: string, destination: string): Promise<void> {
    const extension = path.extname(destination).toLowerCase();
    if (extension === '.zip') {
        await validateZipArchive(filePath);
        return;
    }
    if (extension === '.pdf') {
        await validatePdfFile(filePath);
        return;
    }
    throw new Error(`Unsupported chart download type: ${destination}`);
}

async function extractChart(
    archivePath: string,
    chartRoot: string,
    date: string,
    extractions: ChartExtraction[],
    sourceSha256: string
): Promise<void> {
    const directory = chartCyclePaths(path.dirname(chartRoot), date).sourceDirectory;
    const receiptFile = path.join(directory, `${path.basename(archivePath)}.extract.json`);
    const inputSha256 = buildFingerprint({ version: 1, sourceSha256, extractions });
    const receipt = await readJson(receiptFile);
    if (isRecord(receipt) && receipt.inputSha256 === inputSha256 && Array.isArray(receipt.files) &&
        receipt.files.length === extractions.length &&
        receipt.files.every((file, index) => isRecord(file) && file.file === extractions[index].filename) &&
        await matchesArtifacts(directory, receipt.files)) return;
    console.log(`extracting "${archivePath}"`);
    const entries = await listZipEntries(archivePath);
    const files: Array<{ file: string; bytes: number; sha256: string }> = [];
    for (const { sourceName, filename } of extractions) {
        if (path.basename(filename) !== filename || !filename.endsWith('.tif')) {
            throw new Error(`Unsafe chart extraction filename: ${filename}`);
        }
        const matches = entries.filter(entry => normalizeArchivePath(entry) === sourceName);
        if (matches.length !== 1) {
            throw new Error(
                `${path.basename(archivePath)} contains ${matches.length} entries for ${sourceName}`
            );
        }
        const chartFilePath = path.join(chartCyclePaths(path.dirname(chartRoot), date).sourceDirectory, filename);
        await extractZipEntry(archivePath, matches[0], chartFilePath);
        files.push({ file: filename, bytes: (await fs.stat(chartFilePath)).size, sha256: await sha256File(chartFilePath) });
    }
    await writeFileAtomic(receiptFile, JSON.stringify({ inputSha256, files }));
}

function createDownloadPlan(
    groups: ChartGroup[],
    sourceRoot: string,
    downloadRoot: string
): ChartDownload[] {
    const downloads: ChartDownload[] = [];
    for (const group of groups) {
        for (const [region, listing] of Object.entries(group.files)) {
            const candidate = listing.current;
            if (!candidate) {
                console.warn(`no current chart found for ${group.prefix}/${region}`);
                continue;
            }
            const extension = candidate.extractions ? 'zip' : 'pdf';
            const destinationRoot = candidate.extractions ? downloadRoot : sourceRoot;
            const filename = `${group.prefix}-${region.toLowerCase()}.${extension}`;
            const folder = extension === 'pdf' ? pdfBookFolder(filename) : undefined;
            if (extension === 'pdf' && !folder) throw new Error(`Unrecognized PDF chart family: ${filename}`);
            downloads.push({
                candidate,
                localPath: path.join(
                    destinationRoot,
                    candidate.date,
                    ...(folder ? [folder] : []),
                    filename
                )
            });
        }
    }
    return downloads;
}

export async function downloadChartFiles(
    groups: ChartGroup[], output: string, concurrency = DEFAULT_DOWNLOAD_CONCURRENCY
): Promise<void> {
    const outputRoot = path.resolve(output);
    const chartRoot = path.join(outputRoot, 'charts');
    const downloadRoot = path.join(outputRoot, 'zips');
    await fs.mkdir(chartRoot, { recursive: true });
    await fs.mkdir(downloadRoot, { recursive: true });
    const downloads = createDownloadPlan(groups, path.join(outputRoot, 'sources'), downloadRoot);
    console.log(`Acquiring ${downloads.length} chart files with concurrency ${concurrency}`);
    await mapWithConcurrency(downloads, concurrency, async download => {
        const release = await acquireChartBuildLock(download.localPath);
        try {
            if (!download.candidate.extractions) {
                const filename = path.basename(download.localPath);
                const legacy = path.join(chartRoot, download.candidate.date, pdfBookFolder(filename)!, filename);
                // Seed existing validators without another full transfer. downloadFile
                // replaces sources by rename; it never writes through this legacy link.
                try { await fs.link(legacy, download.localPath); }
                catch (error) { if (!hasErrorCode(error, 'EEXIST', 'ENOENT')) throw error; }
            }
            const result = await downloadFile(download.candidate.url, download.localPath, {
                userAgent: downloadUserAgent('chart'), validate: validateChartDownload, revalidate: true,
                validationKey: download.candidate.extractions ? 'zip-v1' : 'pdf-v1',
                metadataFile: path.join(outputRoot, 'sources', download.candidate.date, `${path.basename(download.localPath)}.http.json`)
            });
            if (result.available && download.candidate.extractions) {
                await extractChart(download.localPath, chartRoot, download.candidate.date, download.candidate.extractions, result.sha256);
            }
        } finally { await release(); }
    });
}

export async function buildCharts(options: Options): Promise<void> {
    const retainCycles = options.retainCycles ?? DEFAULT_RETAIN_CHART_CYCLES;
    parseRetainChartCycles(String(retainCycles));
    const release = await acquireChartBuildLock(path.resolve(options.output, '.charts'));
    try { await buildChartsLocked({ ...options, retainCycles }); }
    finally { await release(); }
}

type BuildOptions = Options & { retainCycles: number };

async function buildChartsLocked(options: BuildOptions): Promise<void> {
    // Select every cycle-dependent feed at the same 0901Z cutoff, even across a cycle boundary.
    const today = faaEffectiveDate();
    const outputRoot = path.resolve(options.output);
    const chartRoot = path.join(outputRoot, 'charts');
    const downloadRoot = path.join(outputRoot, 'zips');

    const { product } = options;
    const { effectiveDate } = airacCycleForDate(today);
    const procedures = !product || product === 'tpp'
        ? await prepareProcedureCatalog({ output: outputRoot, today, requireComplete: true }) : undefined;
    await fs.mkdir(chartRoot, { recursive: true });
    if (!product) await migratePdfBooks(outputRoot);
    if (!product || product === 'raster') {
        await fs.mkdir(downloadRoot, { recursive: true });
        await migrateChartSources(chartRoot);
    }
    if (product !== 'nav') {
        const groups = await discoverCharts({ today, product });
        await downloadChartFiles(groups, outputRoot, options.concurrency);
        if (!product || product === 'raster') await buildRaster(options, today, groups);
    }
    if (!product || product === 'nav') {
        await buildNasrData({ output: options.output, concurrency: options.concurrency, today,
            retainCycles: options.retainCycles, prune: false, preparedHistory: !!product || options.independentFeeds });
    }
    if (procedures) {
        const catalog = await procedures.build();
        if (product && !catalog.associations) throw new Error('TPP requires matching navigation for ' + effectiveDate);
    }
    if (!product || product === 'cs') {
        await buildChartSupplements({ output: options.output, effectiveDate, force: options.force, requireComplete: true });
    }
    if (product) {
        // A private build may be ahead of the origin. Never infer public cycles from this tree.
        const date = product === 'raster' ? majorCycleEffectiveDate(today) : effectiveDate;
        const pointer = path.join(chartRoot, date, product === 'raster' ? 'mbtiles' : product,
            product === 'cs' ? 'catalog.json' : 'manifest.json');
        const receipt = path.join(outputRoot, 'checks', product + '.json');
        await fs.mkdir(path.dirname(receipt), { recursive: true });
        await writeFileAtomic(receipt, JSON.stringify({ product, date, sha256: await sha256File(pointer) }) + '\n');
        return;
    }
    if (!options.independentFeeds) await buildObstacles({ output: options.output });
    await pruneChartCycles(outputRoot, options.retainCycles, effectiveDate);
    await buildChartCycles(options.output);
    console.log(`Charts are ready under ${chartRoot}`);
}

async function buildRaster(options: BuildOptions, today: string, groups: ChartGroup[]) {
    const outputRoot = path.resolve(options.output);
    const chartRoot = path.join(outputRoot, 'charts');
    const rasterEditions = groups.flatMap(group => Object.values(group.files)
        .flatMap(listing => listing.current?.extractions ? [listing.current.date] : []));
    const rasterWindow = await productCycleWindow(outputRoot, 'mbtiles', options.retainCycles, today, rasterEditions);

    await tileCharts(chartRoot, options.force, options.tileConcurrency, rasterWindow);
    for (const date of new Set(rasterEditions)) {
        const file = path.join(chartCyclePaths(outputRoot, date).cacheDirectory, 'chart-manifest.json');
        const manifest = await readJson(file);
        const expected = configuredRasterFilenames().map(name => name.replace(/\.tif$/, '.mbtiles'));
        if (!isRecord(manifest) || manifest.effectiveDate !== date || !Array.isArray(manifest.charts) ||
            !isDeepStrictEqual(manifest.charts.map(chart => chart.file).sort(), expected.sort())) {
            throw new Error(`Incomplete national raster coverage for ${date}`);
        }
    }
    await buildChartPackages(options.output, options.regions, options.force, rasterWindow);
}

async function main(): Promise<void> {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) {
        printHelp();
    } else if (options.tile) {
        await verifyGdalTools();
        await tileMbtilesFromTiff(path.resolve(options.tile), options.force);
    } else {
        // Reject a bad region file before starting lengthy downloads or GDAL work.
        if (!options.product || options.product === 'raster') await readOfflineRegions(options.regions);
        await buildCharts(options);
    }
}

const entryPath = process.argv[1] ? pathToFileURL(process.argv[1]).href : '';
if (import.meta.url === entryPath) {
    main().catch(error => {
        console.error('❌ Error:', error);
        process.exitCode = 1;
    });
}
