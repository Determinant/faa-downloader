import fs from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { auditGlideObstacles } from '../lib/glide/glide-obstacle-audit.ts';

const { values } = parseArgs({ options: {
    glide: { type: 'string', default: 'dist/charts/glide/manifest.json' },
    obstacles: { type: 'string', default: 'dist/charts/obstacles/manifest.json' },
    scenes: { type: 'string' }
} });
const scenes = values.scenes !== undefined ? JSON.parse(await fs.readFile(values.scenes, 'utf8')) : undefined;
console.log(JSON.stringify(await auditGlideObstacles(values.glide, values.obstacles, scenes), null, 2));
