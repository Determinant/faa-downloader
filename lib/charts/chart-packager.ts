import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import type { ChartManifest } from './chart-tiler.ts';
import { acquireChartBuildLock, processIsRunning } from '../shared/chart-build-lock.ts';
import { compositeTile } from './chart-package-images.ts';
import { PackageSource } from './chart-package-source.ts';
import {
    packageId, packageRoot, regionArchives, tileBounds, tileRange,
    type ChartPackageArchive, type ChartOfflineRegion, type Tile
} from './chart-package-grid.ts';
import { mapWithConcurrency } from '../shared/concurrency.ts';
import { sha256File } from '../shared/fs-utils.ts';
import { buildFingerprint, readCachedJson, writeCachedJson } from '../shared/build-cache.ts';
import type { ChartKind } from './chart-definitions.ts';
import { validateRegions, type OfflineRegionDefinition } from '../shared/offline-regions.ts';

export { validateRegions } from '../shared/offline-regions.ts';
export type { OfflineRegionDefinition } from '../shared/offline-regions.ts';
export type ChartPackageManifest = Omit<ChartManifest, 'schemaVersion'> & {
    schemaVersion: 2;
    packagingVersion: 1;
    maximumArchiveBytes: number;
    archives: ChartPackageArchive[];
    regions: ChartOfflineRegion[];
};
type EncodedTile = Tile & { data: Buffer };
export const MAXIMUM_ARCHIVE_BYTES = 4 * 1024 * 1024;
// Bump when packaging algorithms or encoding settings change.
const PACKAGING_VERSION = 1;

async function prunePackages(output: string, archives: ChartPackageArchive[]): Promise<void> {
    const keep = new Set(archives.map(archive => archive.file));
    for (const name of await fs.readdir(output)) {
        if (/-[a-f0-9]{64}\.mbtiles$/.test(name) && !keep.has(name)) {
            await fs.rm(path.join(output, name));
        }
    }
}

async function removeAbandonedPackageWork(directory: string): Promise<void> {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
        // Legacy directories have no owner, so their safety cannot be inferred.
        const match = entry.isDirectory() && entry.name.match(/^\.packages-work-([1-9]\d*)-[a-zA-Z0-9]{6}$/);
        if (!match) continue;
        const pid = Number(match[1]);
        if (Number.isSafeInteger(pid) && !processIsRunning(pid, (await fs.stat(path.join(directory, entry.name))).mtimeMs)) {
            // Names are unique to an invocation and never reused. Concurrent
            // packagers targeting other outputs may reap the same dead owner.
            await fs.rm(path.join(directory, entry.name), { recursive: true, force: true });
        }
    }
}

// Sheet archives remain reusable build inputs outside charts/. Only output is
// published; the original chart list supplies coverage and provenance.
export async function packageChartCycle(
    directory: string,
    output: string,
    options: { maximumArchiveBytes?: number; regions?: OfflineRegionDefinition[]; force?: boolean } = {}
): Promise<ChartPackageManifest> {
    const maximumBytes = options.maximumArchiveBytes ?? MAXIMUM_ARCHIVE_BYTES;
    if (!Number.isSafeInteger(maximumBytes) || maximumBytes < 32_768) {
        throw new Error('maximumArchiveBytes must be an integer of at least 32768');
    }
    assert.notEqual(path.resolve(directory), path.resolve(output), 'Input and delivery directories must differ');
    await fs.mkdir(output, { recursive: true });
    const release = await acquireChartBuildLock(path.join(output, 'packages'));
    let scratch: string | undefined;
    let work: DatabaseSync | undefined;
    const sources: PackageSource[] = [];
    try {
        await removeAbandonedPackageWork(directory);
        const manifest: ChartManifest = JSON.parse(await fs.readFile(path.join(directory, 'chart-manifest.json'), 'utf8'));
        assert.equal(manifest.schemaVersion, 1, 'Expected a verified sheet manifest');
        assert.ok(manifest.charts.length > 0, 'No chart sheets to package');
        assert.equal(new Set(manifest.charts.map(chart => chart.id)).size, manifest.charts.length);
        const footprints = manifest.charts.map(chart => ({
            id: chart.id, title: chart.title, bounds: [chart.bounds]
        }));
        validateRegions(footprints);
        const regions = options.regions ?? footprints;
        if (options.regions !== undefined) validateRegions(options.regions);
        const { generatedAt: _generatedAt, ...inputs } = manifest;
        const inputSha256 = buildFingerprint({ packagingVersion: PACKAGING_VERSION, inputs, regions, maximumBytes });
        const manifestFile = path.join(output, 'manifest.json');
        const receiptFile = path.join(directory,
            `chart-packages-${buildFingerprint(path.relative(directory, path.resolve(output))).slice(0, 16)}.build.json`);
        // Publish ownership in the mkdir itself, before any SQLite files or
        // source hard links exist, so interruption cannot leave an ownerless pin.
        scratch = await fs.mkdtemp(path.join(directory, `.packages-work-${process.pid}-`));
        const snapshots = path.join(scratch, 'sources');
        await fs.mkdir(snapshots);
        const charts = [...manifest.charts].sort((a, b) => a.id.localeCompare(b.id));
        for (const chart of charts) {
            assert.ok(['vfr-sectional', 'vfr-terminal', 'vfr-flyway', 'ifr-low', 'ifr-high'].includes(chart.kind),
                `Unknown chart kind: ${chart.kind}`);
            assert.ok(Number.isInteger(chart.minZoom) && chart.minZoom >= 0 &&
                Number.isInteger(chart.maxZoom) && chart.maxZoom >= chart.minZoom && chart.maxZoom <= 24,
            `Invalid zoom range: ${chart.id}`);
            assert.equal(chart.file, `${chart.id}.mbtiles`);
            assert.equal(path.basename(chart.file), chart.file, 'Unsafe chart filename');
            // Tilers replace sheets by rename. Pin the inode before verification
            // so hashing and SQLite always read the same version during a rebuild.
            const file = path.join(snapshots, chart.file);
            await fs.link(path.join(directory, chart.file), file);
            assert.equal((await fs.stat(file)).size, chart.byteLength, `Stale chart: ${chart.id}`);
            assert.equal(await sha256File(file), chart.sha256, `Stale chart: ${chart.id}`);
        }
        if (!options.force) {
            let existing = await readCachedJson<ChartPackageManifest>(manifestFile, receiptFile, inputSha256);
            let previousReceipt: string | undefined;
            if (!existing) {
                for (const name of await fs.readdir(directory)) {
                    if (!/^chart-packages-[a-f0-9]{16}\.build\.json$/.test(name)) continue;
                    const candidate = path.join(directory, name);
                    if (candidate === receiptFile) continue;
                    existing = await readCachedJson<ChartPackageManifest>(manifestFile, candidate, inputSha256);
                    if (existing) { previousReceipt = candidate; break; }
                }
            }
            if (existing && await verifyPackages(output, existing.archives)) {
                if (previousReceipt) await fs.copyFile(previousReceipt, receiptFile);
                await prunePackages(output, existing.archives);
                console.log(`Chart packages for ${manifest.effectiveDate} are already current`);
                return existing;
            }
        }
        work = new DatabaseSync(path.join(scratch, 'work.sqlite'));
        work.exec(`PRAGMA journal_mode=OFF; PRAGMA cache_size=-16384;
            CREATE TABLE overviews(source TEXT,z INTEGER,x INTEGER,y INTEGER,data BLOB,PRIMARY KEY(source,z,x,y)) WITHOUT ROWID;
            CREATE TABLE coverage(kind TEXT,z INTEGER,bx INTEGER,by INTEGER,x INTEGER,y INTEGER,
                PRIMARY KEY(kind,z,bx,by,x,y)) WITHOUT ROWID;`);
        const add = work.prepare('INSERT OR IGNORE INTO coverage VALUES (?,?,?,?,?,?)');
        for (const chart of charts) {
            const source = new PackageSource(chart, path.join(snapshots, chart.file), work);
            sources.push(source);
            await source.prepare();
            work.exec('BEGIN');
            // Include transparent boundary cells too. Their explicit index entries
            // prevent a clipped-away native tile being filled by a coarser parent.
            for (let z = 0; z <= chart.maxZoom; z += 1) {
                const [x0, y0, x1, y1] = tileRange(chart.bounds, z);
                for (let x = x0; x <= x1; x += 1) for (let y = y0; y <= y1; y += 1) {
                    add.run(chart.kind, z, Math.floor(x / 8), Math.floor(y / 8), x, y);
                }
            }
            work.exec('COMMIT');
        }

        const archives: ChartPackageArchive[] = [];
        const groups = work.prepare('SELECT kind,z,bx,by FROM coverage GROUP BY kind,z,bx,by ORDER BY kind,z,bx,by');
        const coordinates = work.prepare('SELECT x,y FROM coverage WHERE kind=? AND z=? AND bx=? AND by=?');
        let count = 0;
        for (const group of groups.iterate()) {
            const kind = group.kind as ChartKind;
            const z = Number(group.z);
            const relevant = sources.filter(source => source.chart.kind === kind);
            const tiles = await mapWithConcurrency(coordinates.all(kind, z, group.bx, group.by), 4, async row => {
                const tile = { z, x: Number(row.x), y: Number(row.y) };
                const parts = await Promise.all(relevant.map(source => source.tile(tile)));
                return { ...tile, data: await compositeTile(parts.filter(part => part !== undefined)) };
            });
            await writeShard(tiles, kind, packageRoot(tiles[0]), scratch, output, maximumBytes, archives);
            if (++count % 100 === 0) console.log(`Packaged ${count} spatial/zoom blocks (${archives.length} files)`);
        }
        const result: ChartPackageManifest = {
            ...manifest, schemaVersion: 2, packagingVersion: PACKAGING_VERSION,
            generatedAt: new Date().toISOString(), maximumArchiveBytes: maximumBytes,
            archives,
            regions: regions.map(region => ({ ...region, archiveIds: regionArchives(region.bounds, archives) }))
        };
        // Immutable, content-addressed files are present before the pointer changes.
        await writeCachedJson(manifestFile, receiptFile, inputSha256, result);
        await prunePackages(output, archives);
        return result;
    } finally {
        try {
            for (const source of sources) source.close();
            work?.close();
            if (scratch) await fs.rm(scratch, { recursive: true, force: true });
        } finally { await release(); }
    }
}

async function verifyPackages(output: string, archives: ChartPackageArchive[]): Promise<boolean> {
    for (const archive of archives) {
        const file = path.join(output, archive.file);
        try {
            assert.equal((await fs.stat(file)).size, archive.byteLength, `Corrupt existing package: ${archive.file}`);
            assert.equal(await sha256File(file), archive.sha256, `Corrupt existing package: ${archive.file}`);
        } catch (error) {
            if (error.code === 'ENOENT') return false;
            throw error;
        }
    }
    return true;
}

async function writeShard(
    tiles: EncodedTile[], kind: ChartKind, root: Tile, scratch: string, output: string,
    maximumBytes: number, archives: ChartPackageArchive[]
): Promise<void> {
    if (tiles.length === 0) return;
    const zoom = tiles[0].z;
    const id = packageId(kind, zoom, root);
    const temporary = path.join(scratch, `${id}.mbtiles`);
    const db = new DatabaseSync(temporary);
    const bounds = tileBounds(root);
    try {
        db.exec(`PRAGMA journal_mode=OFF;
            CREATE TABLE metadata(name TEXT PRIMARY KEY,value TEXT);
            CREATE TABLE tiles(zoom_level INTEGER,tile_column INTEGER,tile_row INTEGER,tile_data BLOB,
                PRIMARY KEY(zoom_level,tile_column,tile_row)); BEGIN;`);
        const metadata = db.prepare('INSERT INTO metadata VALUES (?,?)');
        for (const [name, value] of Object.entries({
            name: id, type: 'overlay', version: '1.3', format: 'webp',
            bounds: bounds.join(','), minzoom: String(zoom), maxzoom: String(zoom)
        })) metadata.run(name, value);
        const add = db.prepare('INSERT INTO tiles VALUES (?,?,?,?)');
        for (const tile of tiles) add.run(zoom, tile.x, 2 ** zoom - 1 - tile.y, tile.data);
        db.exec('COMMIT');
    } finally { db.close(); }
    const byteLength = (await fs.stat(temporary)).size;
    if (byteLength > maximumBytes) {
        await fs.rm(temporary);
        if (root.z === zoom) throw new Error(`A single tile exceeds the archive budget: ${id}`);
        const span = 2 ** (zoom - root.z - 1);
        for (let dy = 0; dy < 2; dy += 1) for (let dx = 0; dx < 2; dx += 1) {
            const child = { z: root.z + 1, x: root.x * 2 + dx, y: root.y * 2 + dy };
            await writeShard(tiles.filter(tile => Math.floor(tile.x / span) === child.x &&
                Math.floor(tile.y / span) === child.y), kind, child, scratch, output, maximumBytes, archives);
        }
        return;
    }
    const sha256 = await sha256File(temporary);
    const file = `${id}-${sha256}.mbtiles`;
    try { await fs.link(temporary, path.join(output, file)); }
    catch (error) {
        if (error.code !== 'EEXIST') throw error;
        assert.equal(await sha256File(path.join(output, file)), sha256, 'Corrupt existing package');
    }
    await fs.rm(temporary);
    const span = 2 ** (zoom - root.z);
    let mask = 0n;
    for (const tile of tiles) mask |= 1n << BigInt((tile.y - root.y * span) * span + tile.x - root.x * span);
    archives.push({ id, kind, file, zoom, root, bounds, tileMask: mask.toString(16), byteLength, sha256 });
}
