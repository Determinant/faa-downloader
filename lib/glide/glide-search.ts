import { FT, GLIDE_RULES as RULES, inside, lengthTier, type GlideCorridor, type GlideGrid } from './glide-model.ts';
import { glideRectangleChecker } from './glide-fit.ts';
import type { GlideScreening } from './glide-analysis.ts';
import type { GlideSurface } from './glide-raster.ts';

type Candidate = { ax: number; ay: number; bx: number; by: number; lengthFt: number; widthFt: number; terrainLimit: number };
export type GroundComponent = { label: number; left: number; top: number; right: number; bottom: number; angle: number; cx: number; cy: number; fallback: boolean };

function geographicDistance(a: [number, number], b: [number, number]): number {
    const rad = Math.PI / 180, dlat = (b[1] - a[1]) * rad, dlon = (b[0] - a[0]) * rad;
    const h = Math.sin(dlat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dlon / 2) ** 2;
    return 6371008.8 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function measureFit(candidate: Candidate, surface: GlideSurface, grid: GlideGrid, reserve: number, minimumFt: number): GlideCorridor | undefined {
    const { width, height, cell } = grid;
    const { ax, ay, bx, by, widthFt } = candidate;
    const a = grid.coordinate(ax, ay).map(v => Math.round(v * 1e6)) as [number, number];
    const b = grid.coordinate(bx, by).map(v => Math.round(v * 1e6)) as [number, number];
    // Quantization never promotes a length into a higher tier.
    const lengthFt = Math.min(candidate.lengthFt,
        Math.floor((geographicDistance([a[0] / 1e6, a[1] / 1e6], [b[0] / 1e6, b[1] / 1e6]) - 1) / FT));
    const tier = lengthTier(lengthFt);
    if (!tier || lengthFt < minimumFt) return;
    const length = Math.hypot(bx - ax, by - ay), dx = (bx - ax) / length, dy = (by - ay) / length;
    const radius = widthFt * FT / 2 * RULES.metricMargin / cell;
    const cellProjection = (Math.abs(dx) + Math.abs(dy)) / 2;
    let elevation = -Infinity;
    let samples = 0, sx = 0, sy = 0, sz = 0, sxx = 0, syy = 0, sxy = 0, sxz = 0, syz = 0;
    const mx = (ax + bx) / 2, my = (ay + by) / 2;
    const rx = Math.abs(dx) * (length / 2 + reserve) + Math.abs(dy) * radius;
    const ry = Math.abs(dy) * (length / 2 + reserve) + Math.abs(dx) * radius;
    for (let y = Math.max(0, Math.floor(my - ry)); y < Math.min(height, Math.ceil(my + ry)); y++) {
        for (let x = Math.max(0, Math.floor(mx - rx)); x < Math.min(width, Math.ceil(mx + rx)); x++) {
            const along = (x + 0.5 - ax) * dx + (y + 0.5 - ay) * dy;
            const across = -(x + 0.5 - ax) * dy + (y + 0.5 - ay) * dx;
            if (along >= -reserve - cellProjection && along <= length + reserve + cellProjection && Math.abs(across) <= radius + cellProjection) {
                elevation = Math.max(elevation, surface.elevationMax[y * width + x]);
                const px = (along - length / 2) * cell, py = across * cell;
                const z = (surface.elevationMin[y * width + x] + surface.elevationMax[y * width + x]) / 2;
                samples++; sx += px; sy += py; sz += z;
                sxx += px * px; syy += py * py; sxy += px * py; sxz += px * z; syz += py * z;
            }
        }
    }
    if (!Number.isFinite(elevation)) throw new Error('Unknown elevation in retained glide corridor');
    // Overall least-squares grade of the inspected footprint, not maximum
    // local grade or a recommended landing direction. Local screening above
    // remains responsible for undulation and elevation extrema.
    const xx = sxx - sx * sx / samples, yy = syy - sy * sy / samples, xy = sxy - sx * sy / samples;
    const xz = sxz - sx * sz / samples, yz = syz - sy * sz / samples, determinant = xx * yy - xy * xy;
    if (!(determinant > 0)) throw new Error('Degenerate glide fit grade');
    return [...a, ...b, widthFt, lengthFt, Math.ceil(elevation), tier,
        Math.round(1000 * (xz * yy - yz * xy) / determinant), Math.round(1000 * (yz * xx - xz * xy) / determinant)];
}

function searchPolicy(surface: GlideSurface, grid: GlideGrid, clear: Uint8Array) {
    const { width, height, cell } = grid;
    const widths = [surface.fitWidthFt ?? RULES.widthFt];
    if (surface.alternativeWidthFt) widths.push(surface.alternativeWidthFt);
    const stripClear = glideRectangleChecker(clear, width, height);
    // Search gentler openings first inside each component, then the broader
    // landform only when the local target is unavailable. Reuse two integral
    // masks for all patches/headings; never run another raster/GDAL pass.
    let differentTerrain = false;
    const gentle = surface.alternativeWidthFt && surface.terrainBand ?
        Uint8Array.from(clear, (value, i) => {
            const eligible = Number(value && surface.terrainBand![i] <= 2);
            if (value && !eligible) differentTerrain = true;
            return eligible;
        }) : undefined;
    const gentleCheck = gentle && differentTerrain ? glideRectangleChecker(gentle, width, height) : stripClear;
    const coverMargin = (surface.coverClearanceM ?? RULES.coverBoundaryClearanceM) * RULES.metricMargin / cell;

    // At zero extra margin, a full-width fit already proves cover clearance if
    // its mask is a subset of known eligible cover. Verify once, including for
    // caller-supplied screened masks; otherwise retain the independent check.
    const coverClear = coverMargin === 0 && clear.every((value, i) => !value || surface.known[i] && surface.cover[i]) ?
        undefined : glideRectangleChecker(Uint8Array.from(surface.cover, (v, i) => Number(Boolean(v && surface.known[i]))), width, height);
    const reserve = (RULES.endClearanceFt * FT * RULES.metricMargin + 2) / cell;
    const maxLength = RULES.maxUsableLengthM * RULES.metricMargin / cell;
    const minimumFt = surface.minimumLengthFt ?? RULES.tiers[0].minimumLengthFt;
    const minimum = minimumFt * FT * RULES.metricMargin / cell;
    // Each center sample checks a full cell along the heading. Allow purple
    // near-misses to use the two checked half-cells at the ends of a run.
    const endCredit = surface.alternativeWidthFt ? 1 : 0;
    const preferred = RULES.tiers[1].minimumLengthFt + Math.ceil(1 / FT);

    // Local ranking only: every disconnected patch can retain its own best
    // witness. Length is rewarded up to the target, then width; no distant field
    // can suppress the sole opening in another valley. Do not imply a probability.
    const score = (c: Candidate) => Math.min(c.lengthFt, surface.targetLengthFt ?? preferred) * Math.sqrt(c.widthFt) /
        (c.terrainLimit === 3 ? 1.3 : 1);
    const limits = !gentle ? [Infinity] : differentTerrain ? [2, 3] : [2];
    const choices = limits.flatMap(terrainLimit => widths.map(widthFt => {
        const mask = terrainLimit === 2 ? gentle! : clear;
        const check = terrainLimit === 2 ? gentleCheck : stripClear;
        const radius = (widthFt * FT / 2 * RULES.metricMargin + RULES.areaInsetM + 1) / cell;
        const fits = (x: number, y: number, dx: number, dy: number, half: number) =>
            check(x, y, dx, dy, half, radius) &&
            (!coverClear || coverClear(x, y, dx, dy, half + coverMargin, radius + coverMargin));
        return { mask, fits, widthFt, terrainLimit };
    }));
    return { choices, minimum, minimumFt, reserve, maxLength, endCredit, preferred, score };
}

type SearchPolicy = ReturnType<typeof searchPolicy>;

// Cache only the raw centerline runs across widths. A cached run must still
// pass the full rectangle checks for its requested width.
function componentSweeps(patch: GroundComponent, grid: GlideGrid, labels: Uint32Array, policy: SearchPolicy) {
    const { width, height } = grid;
    const corners = [[0, 0], [width, 0], [0, height], [width, height]];
    const box = [[patch.left, patch.top], [patch.right, patch.top], [patch.left, patch.bottom], [patch.right, patch.bottom]];
    const cache = new Map<number, Map<number, number[]>>();
    let previousMask: Uint8Array | undefined, remaining = 0;
    const required = policy.minimum + 2 * policy.reserve;
    return function* sweep(angle: number, mask: Uint8Array) {
        const theta = angle * Math.PI / 180, dx = Math.cos(theta), dy = Math.sin(theta);
        const along = ([x, y]: number[]) => x * dx + y * dy, across = ([x, y]: number[]) => -x * dy + y * dx;
        const pp = box.map(along), qq = box.map(across);
        const p0 = Math.min(...corners.map(along)) + 0.5, q0 = Math.min(...corners.map(across)) + 0.5;
        const start = p0 + Math.max(0, Math.ceil(Math.min(...pp) - p0));
        const end = Math.max(...pp), limit = Math.max(...qq);
        // The two widths for each terrain mask are always adjacent.
        if (mask !== previousMask) {
            cache.clear();
            previousMask = mask;
            remaining = policy.endCredit ? 2 * 1024 * 1024 : 0;
        }
        let lines = cache.get(angle);
        if (!lines && remaining >= 128) {
            cache.set(angle, lines = new Map());
            remaining -= 128;
        }
        for (let q = q0 + Math.max(0, Math.ceil((Math.min(...qq) - q0) * 2)) / 2; q < limit; q += 0.5) {
            let runs = lines?.get(q);
            if (!runs) {
                runs = [];
                let first: number | undefined;
                // The extra sample closes the final run.
                for (let p = start; p <= end + 1; p++) {
                    const x = Math.floor(p * dx - q * dy), y = Math.floor(p * dy + q * dx);
                    if (p <= end && x >= patch.left && x < patch.right && y >= patch.top && y < patch.bottom &&
                        mask[y * width + x] && labels[y * width + x] === patch.label) {
                        first ??= p;
                    } else if (first !== undefined) {
                        if (p - 1 - first + policy.endCredit >= required) runs.push(first, p - 1);
                        first = undefined;
                    }
                }
                const bytes = 128 + runs.length * 8;
                if (lines && bytes <= remaining) { lines.set(q, runs); remaining -= bytes; }
            }
            if (runs.length) yield { dx, dy, q, runs };
        }
    };
}

// A clear centerline can still cross a narrow gap. Split it wherever a
// full-width sample fails, preserving the original run for angle refinement.
function* checkedRuns(runs: number[], clear: (p: number) => boolean) {
    for (let i = 0; i < runs.length; i += 2) {
        const first = runs[i], last = runs[i + 1];
        let start: number | undefined;
        for (let p = first; p <= last + 1; p++) {
            if (p <= last && clear(p)) { start ??= p; continue; }
            if (start !== undefined) yield { left: start, right: p - 1, span: last - first };
            start = undefined;
        }
    }
}

function searchComponent(patch: GroundComponent, grid: GlideGrid, labels: Uint32Array, policy: SearchPolicy,
    target: number, stats?: GlideScreening) {
    const { minimum, minimumFt, reserve, maxLength, score, endCredit } = policy;
    const feet = (cells: number) => Math.floor(cells * grid.cell / RULES.metricMargin / FT);
    const owns = (x: number, y: number) => labels[Math.floor(y) * grid.width + Math.floor(x)] === patch.label &&
        inside(grid.bounds, ...grid.coordinate(x, y));
    const sweep = componentSweeps(patch, grid, labels, policy);
    const headings = new Set([patch.angle, 0, 90]);
    for (let a = 0; a < 180; a += RULES.headingStepDegrees) headings.add(a);
    let best: Candidate | undefined, short: Candidate | undefined;
    const better = (next: Candidate, old?: Candidate) => !old || score(next) > score(old) ||
        score(next) === score(old) && next.lengthFt > old.lengthFt ? next : old;

    for (const { mask, fits, widthFt, terrainLimit } of policy.choices) {
        let bestAngle = patch.angle, bestRun = 0;
        for (const coarse of [true, false]) {
            const angles = coarse ? headings : [-4, -2, 2, 4].map(d => (bestAngle + d + 180) % 180);
            for (const angle of angles) for (const { dx, dy, q, runs } of sweep(angle, mask)) {
                const x = (p: number) => p * dx - q * dy, y = (p: number) => p * dy + q * dx;
                const clear = (p: number) => fits(x(p), y(p), dx, dy, 0.5);
                for (const { left, right, span } of checkedRuns(runs, clear)) {
                    let usable = right - left - 2 * reserve;
                    if (coarse && span >= minimum + 2 * reserve && usable > bestRun) {
                        bestRun = usable; bestAngle = angle;
                    }
                    if (stats) stats.longestUsableFt = Math.max(stats.longestUsableFt, feet(usable));
                    const rescue = usable < minimum;
                    if (rescue) {
                        // Recheck the whole rectangle before using checked half-cells at both ends.
                        if (best || usable + endCredit < minimum) continue;
                        const mid = (left + right) / 2;
                        if (!fits(x(mid), y(mid), dx, dy, (right - left + 1) / 2)) continue;
                        usable += endCredit;
                    }
                    const length = Math.min(usable, maxLength), count = Math.ceil(usable / maxLength);
                    for (let k = 0; k < count; k++) {
                        const offset = count === 1 ? 0 : k * (usable - length) / (count - 1);
                        const a = left + reserve + offset - (rescue ? endCredit / 2 : 0), b = a + length;
                        if (!owns(x((a + b) / 2), y((a + b) / 2))) continue;
                        const fit = { ax: x(a), ay: y(a), bx: x(b), by: y(b), lengthFt: feet(length), widthFt, terrainLimit };
                        if (rescue) short = better(fit, short);
                        else best = better(fit, best);
                    }
                }
                if (best && best.lengthFt >= target) return best;
            }
        }
    }
    if (best || short || !endCredit) return best ?? short;

    // A short opening may fall between samples. Try the centroid and
    // four nearby centers along the principal axis, with all margins intact.
    const theta = patch.angle * Math.PI / 180, dx = Math.cos(theta), dy = Math.sin(theta);
    const half = minimum / 2;
    for (const { fits, widthFt, terrainLimit } of policy.choices) {
        for (const shift of [0, -0.125, 0.125, -0.25, 0.25]) {
            const cx = patch.cx + shift * dx, cy = patch.cy + shift * dy;
            if (!owns(cx, cy) || !fits(cx, cy, dx, dy, half + reserve)) continue;
            return { ax: cx - dx * half, ay: cy - dy * half, bx: cx + dx * half, by: cy + dy * half,
                lengthFt: minimumFt, widthFt, terrainLimit };
        }
    }
}

export function* findGroundCorridors(surface: GlideSurface, grid: GlideGrid, clear: Uint8Array, labels: Uint32Array,
    patches: GroundComponent[], stats?: GlideScreening) {
    if (!patches.length) return;
    const policy = searchPolicy(surface, grid, clear);
    for (const patch of patches) {
        const [left, bottom] = grid.coordinate(patch.left, patch.bottom);
        const [right, top] = grid.coordinate(patch.right, patch.top);
        if (right < grid.bounds[0] || left > grid.bounds[2] || top < grid.bounds[1] || bottom > grid.bounds[3]) continue;
        const small = Math.hypot(patch.right - patch.left, patch.bottom - patch.top) * grid.cell / FT < policy.preferred;
        const target = surface.targetLengthFt ? surface.targetLengthFt + Math.ceil(1 / FT) :
            patch.fallback || small ? policy.minimumFt + Math.ceil(1 / FT) : policy.preferred;
        const candidate = searchComponent(patch, grid, labels, policy, target, stats);
        if (!candidate) continue;
        const record = measureFit(candidate, surface, grid, policy.reserve, policy.minimumFt);
        if (!record) continue;
        if (stats) stats.longestUsableFt = Math.max(stats.longestUsableFt, record[5]);
        yield { label: patch.label, record, terrainLimit: candidate.terrainLimit };
    }
}
