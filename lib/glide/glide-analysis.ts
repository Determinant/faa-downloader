import { FT, GLIDE_RULES as RULES, type GlideCorridor, type GlideGrid } from './glide-model.ts';
import { findGroundCorridors, type GroundComponent } from './glide-search.ts';
import type { GlideSurface } from './glide-raster.ts';

/** Preparation diagnostics only; never included in delivered shards. Counts include the analysis halo. */
export type GlideScreening = {
    cells: number; known: number; cover: number; coverMargin: number;
    hazardFree: number; terrain: number; width: number; longestUsableFt: number;
    skipped?: 'cover' | 'terrain';
    /** Counts overlap between sources; denominator is terrain-passing cells before hazards. */
    hazardLosses?: { source: string; cells: number }[];
};

export function glideCoverClear(surface: Pick<GlideSurface, 'known' | 'cover'>,
    width: number, height: number, stats?: GlideScreening): Uint8Array {
    if (surface.known.length !== width * height || surface.cover.length !== width * height) throw new Error('Glide cover/grid dimensions differ');
    if (stats) { stats.known = 0; stats.cover = 0; stats.coverMargin = 0; }
    const cover = surface.cover.slice();
    for (let i = 0; i < cover.length; i++) {
        cover[i] = Number(surface.known[i] && cover[i]);
        if (stats) { stats.known += Number(Boolean(surface.known[i])); stats.cover += cover[i]; }
    }
    // Cover clearance is checked around the oriented fit itself. Rounding it
    // into a second isotropic erosion used to reject adequately wide strips.
    if (stats) stats.coverMargin = stats.cover;
    return cover;
}

/** No interpolation of rejected cover, NoData, or local elevation extrema into clear ground. */
export function glideTerrainClear(surface: Pick<GlideSurface, 'known' | 'elevationMin' | 'elevationMax' | 'hazards'>,
    width: number, height: number, cover: Uint8Array, stats?: GlideScreening): Uint8Array {
    const { known, elevationMin: low, elevationMax: high, hazards } = surface;
    const clear = new Uint8Array(known.length);
    const neighbors: { offset: number; rise: number }[] = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (dx || dy) {
        neighbors.push({ offset: dy * width + dx, rise: RULES.maxGrade * Math.hypot(dx, dy) * RULES.cellM / RULES.metricMargin });
    }
    for (let y = 1; y + 1 < height; y++) for (let x = 1; x + 1 < width; x++) {
        const i = y * width + x;
        if (!cover[i]) continue;
        if (hazards[i]) continue;
        if (stats) stats.hazardFree++;
        if (!Number.isFinite(low[i]) || !Number.isFinite(high[i]) ||
            high[i] < low[i] || high[i] - low[i] > RULES.maxCellReliefM) continue;
        let acceptable = true, minimum = low[i], maximum = high[i];
        const center = (high[i] + low[i]) / 2;
        for (const { offset, rise } of neighbors) {
            const j = i + offset;
            if (!known[j] || !Number.isFinite(low[j]) || !Number.isFinite(high[j])) { acceptable = false; break; }
            // Estimate grade between cell centers. Comparing opposite interval
            // extrema also charged within-cell relief against this 10 m run,
            // rejecting smooth slopes below the configured grade. Keep extrema
            // separately for both relief checks and the delivered maximum height.
            if (Math.abs(center - (high[j] + low[j]) / 2) > rise) {
                acceptable = false; break;
            }
            minimum = Math.min(minimum, low[j]); maximum = Math.max(maximum, high[j]);
        }
        if (acceptable && maximum - minimum <= RULES.maxNeighborhoodReliefM) {
            clear[i] = 1;
            if (stats) stats.terrain++;
        }
    }
    return clear;
}

/** 0 rejected, 1 strict, 2 rolling open ground, 3 more constrained landform.
 * A plane measures grade and undulation separately; it never changes elevations.
 * All native extrema and all nine known cells are required. */
export function glideTerrainBands(surface: Pick<GlideSurface, 'known' | 'elevationMin' | 'elevationMax' | 'hazards'>,
    width: number, height: number, cover: Uint8Array): Uint8Array {
    const bands = glideTerrainClear(surface, width, height, cover);
    const { known, elevationMin: low, elevationMax: high, hazards } = surface;
    const offsets: { offset: number; dx: number; dy: number }[] = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) offsets.push({ offset: dy * width + dx, dx, dy });
    const z = new Float64Array(9);
    for (let y = 1; y + 1 < height; y++) for (let x = 1; x + 1 < width; x++) {
        const i = y * width + x;
        if (bands[i] || !cover[i] || hazards[i]) continue;
        let sum = 0, sx = 0, sy = 0, valid = true, minimum = Infinity, maximum = -Infinity;
        for (let k = 0; k < offsets.length; k++) {
            const { offset, dx, dy } = offsets[k], j = i + offset;
            if (!known[j] || !Number.isFinite(low[j]) || !Number.isFinite(high[j]) || high[j] < low[j]) { valid = false; break; }
            z[k] = (low[j] + high[j]) / 2;
            sum += z[k]; sx += dx * z[k]; sy += dy * z[k];
            minimum = Math.min(minimum, low[j]); maximum = Math.max(maximum, high[j]);
        }
        if (!valid) continue;
        // Symmetric 3×3 least squares: each axis has sum(offset²) = 6.
        const cx = sx / 6, cy = sy / 6, mean = sum / 9;
        const grade = Math.hypot(cx, cy) * RULES.metricMargin / RULES.cellM;
        const span = Math.abs(cx) + Math.abs(cy);
        let residual = 0;
        for (let k = 0; k < offsets.length; k++) {
            const { dx, dy } = offsets[k];
            residual = Math.max(residual, Math.abs(z[k] - mean - cx * dx - cy * dy));
        }
        const band = RULES.fallbackTerrain.findIndex(limit => grade <= limit.maxGrade &&
            residual <= limit.maxResidualM && high[i] - low[i] <= limit.maxCellResidualM + span &&
            maximum - minimum <= 2 * span + 2 * limit.maxResidualM + limit.maxCellResidualM);
        if (band >= 0) bands[i] = band + 2;
    }
    return bands;
}

/** Necessary length check only: disconnected small patches cannot hold a straight landing run. */
export function glideLongComponents(clear: Uint8Array, width: number, height: number): boolean {
    const required = (RULES.tiers[0].minimumLengthFt * FT * RULES.metricMargin +
        2 * (RULES.endClearanceFt * FT * RULES.metricMargin + 2)) / RULES.cellM;
    const queue = new Uint32Array(clear.length);
    for (let i = 0; i < clear.length; i++) {
        if (clear[i] !== 1) continue;
        let head = 0, tail = 1, minX = i % width, maxX = minX, minY = Math.floor(i / width), maxY = minY;
        queue[0] = i; clear[i] = 2;
        while (head < tail) {
            const j = queue[head++], x = j % width, y = Math.floor(j / width);
            minX = Math.min(minX, x); maxX = Math.max(maxX, x);
            minY = Math.min(minY, y); maxY = Math.max(maxY, y);
            if ((maxX - minX + 1) ** 2 + (maxY - minY + 1) ** 2 >= required ** 2) {
                // This pass can only reject. Once one connected patch might fit,
                // let the later straight-fit proof decide; no need to flood all
                // remaining fields twice before terrain/hazard screening.
                for (let k = 0; k < clear.length; k++) if (clear[k] === 2) clear[k] = 1;
                return true;
            }
            for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
                const xx = x + dx, yy = y + dy, k = yy * width + xx;
                if (xx >= 0 && xx < width && yy >= 0 && yy < height && clear[k] === 1) {
                    clear[k] = 2; queue[tail++] = k;
                }
            }
        }
        // Include complete cell footprints. A large bounding box can be a false
        // positive (e.g. a bent valley); only the final straight sweeps can accept it.
        for (let j = 0; j < tail; j++) clear[queue[j]] = 0;
    }
    for (let i = 0; i < clear.length; i++) if (clear[i]) clear[i] = 1;
    return false;
}

type LandingGround = { labels: Uint32Array; qualifications: Map<number, GlideCorridor>; flags: Map<number, number> };

export function surfaceFlagsAt(surface: GlideSurface, i: number): number {
    return (surface.cropDependent[i] ? 1 : 0) |
        (surface.shrubBand?.[i] ? surface.shrubBand[i] === 1 ? 2 : 6 : 0) |
        ((surface.terrainBand?.[i] ?? 1) > 1 ? 16 : 0) |
        (surface.urban?.[i] ? 32 : 0) | (surface.mixedOpen?.[i] ? 128 : 0) |
        (surface.buildingFallback?.[i] ? 64 : 0) | (surface.canopyUncertain?.[i] ? 8 : 0) |
        (surface.clearanceFallback?.[i] ? 256 : 0) | (surface.obstacleUncertain?.[i] ? 512 : 0) |
        (surface.coverUncertain?.[i] ? 1024 : 0);
}

// Reuse the caller's queue for both labeling and recovery. Diagonal
// contact alone cannot connect two areas across excluded ground.
function collectComponent(seed: number, width: number, queue: Uint32Array, claim: (i: number) => boolean) {
    let size = 0;
    const visit = (i: number) => { if (claim(i)) queue[size++] = i; };
    visit(seed);
    for (let head = 0; head < size; head++) {
        const i = queue[head], x = i % width;
        if (x) visit(i - 1);
        if (x + 1 < width) visit(i + 1);
        if (i >= width) visit(i - width);
        if (i + width < queue.length) visit(i + width);
    }
    return size;
}

/** The displayed object is connected screened ground; the straight fit is only its qualification. */
export function findGlideLandingGround(surface: GlideSurface, grid: GlideGrid, stats?: GlideScreening, alreadyQualified?: Uint8Array): LandingGround {
    const { width, height } = grid;
    if (stats && !surface.screenedGround) Object.assign(stats, { cells: width * height, known: 0, cover: 0, coverMargin: 0,
        hazardFree: 0, terrain: 0, width: 0, longestUsableFt: 0, skipped: undefined });
    if (stats) { stats.width = 0; stats.longestUsableFt = 0; stats.skipped = undefined; }
    const ground = surface.screenedGround ?? glideTerrainClear(surface, width, height, glideCoverClear(surface, width, height, stats), stats);
    const labels = new Uint32Array(ground.length), queue = new Uint32Array(ground.length);
    const patches: GroundComponent[] = [];
    const minimumSpan = ((surface.minimumLengthFt ?? RULES.tiers[0].minimumLengthFt) + 2 * RULES.endClearanceFt) * FT * RULES.metricMargin / grid.cell;
    let count = 0;
    const flags = new Map<number, number>();
    for (let i = 0; i < ground.length; i++) {
        if (!ground[i] || labels[i]) continue;
        const label = ++count;
        const patch = { label, left: width, top: height, right: 0, bottom: 0 };
        let surfaceFlags = (surface.fitWidthFt ?? RULES.widthFt) < RULES.widthFt ? 256 : 0,
            uncovered = false, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
        const tail = collectComponent(i, width, queue, j => {
            if (!ground[j] || labels[j]) return false;
            labels[j] = label;
            const x = j % width, y = Math.floor(j / width);
            if (!alreadyQualified?.[j]) uncovered = true;
            sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
            patch.left = Math.min(patch.left, x); patch.top = Math.min(patch.top, y);
            patch.right = Math.max(patch.right, x + 1); patch.bottom = Math.max(patch.bottom, y + 1);
            surfaceFlags |= surfaceFlagsAt(surface, j);
            return true;
        });
        flags.set(label, surfaceFlags);
        const angle = (Math.atan2(2 * (sxy - sx * sy / tail), sxx - sx * sx / tail - syy + sy * sy / tail) * 90 / Math.PI + 180) % 180;
        if (uncovered && tail >= minimumSpan * (surface.alternativeWidthFt ?? surface.fitWidthFt ?? RULES.widthFt) * FT * RULES.metricMargin / grid.cell &&
            patch.right > patch.left && Math.hypot(patch.right - patch.left, patch.bottom - patch.top) >= minimumSpan) {
            patches.push({ ...patch, angle, cx: sx / tail + 0.5, cy: sy / tail + 0.5, fallback: Boolean(surfaceFlags & ~1) });
        }
    }
    const qualifications = new Map<number, GlideCorridor>();
    const limits = new Map<number, number>();
    for (const { label, record, terrainLimit } of findGroundCorridors(surface, grid, ground, labels, patches, stats)) {
        // Surface uncertainty cannot be promoted by a long straight fit.
        if (flags.get(label)! & ~1) record[7] = 1;
        qualifications.set(label, record);
        limits.set(label, terrainLimit);
    }
    // Do not grow a gentler witness into a steeper/bumpier hillside just because
    // they touch. Polygonization also removes separated lobes without a witness.
    let trimmed = false;
    for (let i = 0; i < labels.length; i++) {
        if (!qualifications.has(labels[i])) labels[i] = 0;
        else if ((surface.terrainBand?.[i] ?? 1) > limits.get(labels[i])!) { labels[i] = 0; trimmed = true; }
    }
    if (trimmed) {
        // Removing a broader-terrain connection may split a qualified parent.
        // Keep its witness's component and re-search every other surviving one.
        // Recovery contains only bands <=2, so it cannot trim again: one bounded
        // additional search, no repeated raster preparation or polygonization.
        const [west, north] = grid.coordinate(0, 0), [east, south] = grid.coordinate(1, 1);
        const witnessCells = new Map([...qualifications].map(([label, q]) => [label,
            Math.floor(((q[1] + q[3]) / 2e6 - north) / (south - north)) * width +
            Math.floor(((q[0] + q[2]) / 2e6 - west) / (east - west))]));
        const seen = new Uint8Array(labels.length), recovery = new Uint8Array(labels.length);
        for (let i = 0; i < labels.length; i++) {
            const label = labels[i];
            if (!label || seen[i] || limits.get(label) !== 2) continue;
            let containsWitness = false, componentFlags = 256;
            const tail = collectComponent(i, width, queue, j => {
                if (labels[j] !== label || seen[j]) return false;
                seen[j] = 1;
                containsWitness ||= j === witnessCells.get(label);
                componentFlags |= surfaceFlagsAt(surface, j);
                return true;
            });
            if (containsWitness) flags.set(label, componentFlags);
            else for (let k = 0; k < tail; k++) { recovery[queue[k]] = 1; labels[queue[k]] = 0; }
        }
        if (recovery.some(Boolean)) {
            const recoveredStats = stats && { ...stats };
            const recovered = findGlideLandingGround({ ...surface, screenedGround: recovery }, grid, recoveredStats, alreadyQualified);
            for (const [label, q] of recovered.qualifications) {
                qualifications.set(count + label, q); flags.set(count + label, recovered.flags.get(label)!);
            }
            for (let i = 0; i < labels.length; i++) if (recovered.labels[i]) labels[i] = count + recovered.labels[i];
            if (stats) stats.longestUsableFt = Math.max(stats.longestUsableFt, recoveredStats!.longestUsableFt);
        }
    }
    if (stats) stats.width = labels.reduce((sum, label) => sum + Number(label > 0), 0);
    return { labels, qualifications, flags };
}
