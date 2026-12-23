import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';
import { findGlideLandingGround } from '../../lib/glide/glide-analysis.ts';
import { field, glideSearchCases, searchSnapshot } from '../fixtures/glide-search-inputs.ts';

// Captured from the implementation immediately before search reuse/halo pruning.
// Freeze complete qualifications, quality flags and every output cell label.
const expected = JSON.parse(await fs.readFile(new URL('../fixtures/glide-search-before.json', import.meta.url), 'utf8'));
for (const { name, grid, surface } of glideSearchCases()) {
    test(`search optimization preserves ${name}`, () => {
        assert.deepEqual(searchSnapshot(findGlideLandingGround(surface, grid)), expected[name]);
    });
}

test('short fallback fits survive angle and subcell offsets but never cross an exclusion', () => {
    // Mark every 10 m cell touched by a 190 × 25 m opening. The rasterized
    // outline is deliberately generous. Only search discretization is tested.
    const { grid, surface } = field(60, 60);
    const mask = surface.screenedGround!;
    surface.terrainBand!.fill(1);
    surface.hazards.fill(0);
    for (let degrees = 0; degrees < 90; degrees++) {
        const t = degrees * Math.PI / 180, dx = Math.cos(t), dy = Math.sin(t);
        const half = 9.5, radius = 1.25, padding = (dx + dy) / 2;
        for (const [a, b] of [[0, 0], [0.25, 0.25], [0.5, 0.5], [0.75, 0.75], [0.5, 0]]) {
            const cx = 30 + a, cy = 30 + b;
            for (let i = 0; i < mask.length; i++) {
                const x = i % 60 + 0.5 - cx, y = Math.floor(i / 60) + 0.5 - cy;
                mask[i] = Number(Math.abs(x) < dx * half + dy * radius + 0.5 &&
                    Math.abs(y) < dy * half + dx * radius + 0.5 &&
                    Math.abs(x * dx + y * dy) < half + padding && Math.abs(y * dx - x * dy) < radius + padding);
            }
            const [q] = findGlideLandingGround(surface, grid).qualifications.values();
            assert.ok(q && q[4] >= 60 && q[5] >= 600 && q[7] === 1, `${degrees}° at ${a},${b}`);
            mask[30 * 60 + 30] = 0;
            assert.equal(findGlideLandingGround(surface, grid).qualifications.size, 0);
        }
    }
});
