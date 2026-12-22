#!/usr/bin/env node

import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildObstacles, type ObstacleBuildOptions } from './lib/obstacles/obstacle-builder.ts';

async function main() {
    const options: ObstacleBuildOptions = { output: 'dist' };
    for (const arg of process.argv.slice(2)) {
        if (arg === '--help' || arg === '-h') {
            console.log(`Usage: node --import=tsx build-obstacles.ts [options]

Builds the FAA's full daily obstacle snapshot, independent of the chart cycle.

  --output=DIR   Build root (default: dist)
  --source=FILE  Local DAILY_DOF_CSV.ZIP; no network requests
  --help, -h     Show this help

Publishes DIR/charts/obstacles/manifest.json, compressed GeoJSON and a filtered numeric index.
Online builds check source freshness and cache ZIPs under DIR/obstacles/.`);
            return;
        }
        if (arg.startsWith('--output=')) options.output = arg.slice('--output='.length);
        else if (arg.startsWith('--source=')) options.sourceFile = arg.slice('--source='.length);
        else throw new Error(`Unknown option: ${arg}`);
    }
    if (!options.output.trim()) throw new Error('--output must not be empty');
    if (options.sourceFile !== undefined && !options.sourceFile.trim()) throw new Error('--source must not be empty');
    await buildObstacles(options);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
