import { surfaceFlagsAt } from './glide-analysis.ts';
import { FT, type GlideCorridor, type GlideGrid } from './glide-model.ts';
import type { GlideSurface } from './glide-raster.ts';

export type GlideFitReview = {
    cells: number; cropCells: number; cellFlags?: number;
    maxStepM: number; maxMidpointDeviationM: number; maxCrossGradePercent: number;
};

/** Review the stored fit only, after selection. A connected component may
 * include other fields. No interpolation across excluded or off-fit cells. */
export function reviewGlideFit(surface: GlideSurface, grid: GlideGrid, q: GlideCorridor): GlideFitReview {
    const { cell, width, height } = grid;
    const [west, north] = grid.coordinate(0, 0), [east, south] = grid.coordinate(1, 1);
    const ax = (q[0] / 1e6 - west) / (east - west), ay = (q[1] / 1e6 - north) / (south - north);
    const bx = (q[2] / 1e6 - west) / (east - west), by = (q[3] / 1e6 - north) / (south - north);
    const span = Math.hypot(bx - ax, by - ay), dx = (bx - ax) / span, dy = (by - ay) / span;
    const cx = (ax + bx) / 2, cy = (ay + by) / 2, half = q[5] * FT / (2 * cell), radius = q[4] * FT / (2 * cell);
    const rx = Math.abs(dx) * half + Math.abs(dy) * radius, ry = Math.abs(dy) * half + Math.abs(dx) * radius;
    const projection = (Math.abs(dx) + Math.abs(dy)) / 2;
    const elevations = new Map<number, number>();
    let cropCells = 0, cellFlags = 0;
    for (let y = Math.floor(cy - ry); y < Math.ceil(cy + ry); y++) {
        for (let x = Math.floor(cx - rx); x < Math.ceil(cx + rx); x++) {
            const u = x + 0.5 - cx, v = y + 0.5 - cy;
            if (Math.abs(u * dx + v * dy) > half + projection || Math.abs(v * dx - u * dy) > radius + projection) continue;
            const i = y * width + x, z = (surface.elevationMin[i] + surface.elevationMax[i]) / 2;
            if (x < 0 || x >= width || y < 0 || y >= height || !surface.known[i] || !Number.isFinite(z)) {
                throw new Error('Missing terrain in selected glide fit');
            }
            elevations.set(i, z);
            cellFlags |= surfaceFlagsAt(surface, i);
            if (surface.cropDependent[i]) cropCells++;
        }
    }
    // Adjacent differences expose alternating relief that cancels out of
    // whole-fit grades. A constant planar slope has zero midpoint deviation.
    let step = 0, deviation = 0, cross = 0;
    for (const [i, z] of elevations) {
        const x = i % width;
        const left = x ? elevations.get(i - 1) : undefined, right = x + 1 < width ? elevations.get(i + 1) : undefined;
        const up = elevations.get(i - width), down = elevations.get(i + width);
        if (left !== undefined) step = Math.max(step, Math.abs(z - left));
        if (up !== undefined) step = Math.max(step, Math.abs(z - up));
        if (left !== undefined && right !== undefined) deviation = Math.max(deviation, Math.abs(z - (left + right) / 2));
        if (up !== undefined && down !== undefined) deviation = Math.max(deviation, Math.abs(z - (up + down) / 2));
        // Project each available right triangle's gradient onto the cross axis.
        for (const sx of [z - (left ?? NaN), (right ?? NaN) - z]) {
            for (const sy of [z - (up ?? NaN), (down ?? NaN) - z]) {
                if (Number.isFinite(sx + sy)) cross = Math.max(cross, Math.abs(sy * dx - sx * dy));
            }
        }
    }
    if (!elevations.size) throw new Error('Empty glide fit footprint');
    return { cells: elevations.size, cropCells, cellFlags, maxStepM: Math.round(step * 100) / 100,
        maxMidpointDeviationM: Math.round(deviation * 100) / 100, maxCrossGradePercent: Math.round(1000 * cross / cell) / 10 };
}
