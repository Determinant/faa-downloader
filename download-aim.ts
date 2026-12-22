#!/usr/bin/env node

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AIM_BASE_URL, downloadAim } from './lib/readers/aim-mirror.ts';

const DEFAULT_OUTPUT = 'dist/aim';
const DEFAULT_CONCURRENCY = 6;

function parseArgs(argv: string[]) {
    const args = {
        baseUrl: AIM_BASE_URL,
        output: DEFAULT_OUTPUT,
        concurrency: DEFAULT_CONCURRENCY,
        clean: false,
        help: false
    };

    for (const arg of argv) {
        if (arg === '--clean') {
            args.clean = true;
        } else if (arg === '--help' || arg === '-h') {
            args.help = true;
        } else if (arg.startsWith('--base-url=')) {
            args.baseUrl = arg.slice('--base-url='.length);
        } else if (arg.startsWith('--output=')) {
            args.output = arg.slice('--output='.length);
        } else if (arg.startsWith('--concurrency=')) {
            args.concurrency = Number(arg.slice('--concurrency='.length));
        } else {
            throw new Error(`Unknown argument: ${arg}`);
        }
    }

    if (!Number.isInteger(args.concurrency) || args.concurrency < 1 || args.concurrency > 32) {
        throw new Error('--concurrency must be an integer from 1 to 32');
    }

    return args;
}

function printHelp() {
    console.log(`Usage: node --import=tsx download-aim.ts [options]

Downloads the FAA AIM HTML site and its local assets into a staged local mirror.

Options:
  --output=DIR          Output directory (default: dist/aim)
  --base-url=URL       FAA AIM root URL
  --concurrency=N      Parallel downloads, 1-32 (default: 6)
  --clean              Replace an existing output directory after a successful download
  --help, -h           Show this help

Example:
  npm run build:aim
`);
}

function normalizeBaseUrl(raw: string) {
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol)) {
        throw new Error(`Unsupported base URL protocol: ${url.protocol}`);
    }
    if (!url.pathname.endsWith('/')) url.pathname += '/';
    url.search = '';
    url.hash = '';
    return url;
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    if (args.help) {
        printHelp();
        return;
    }

    const baseUrl = normalizeBaseUrl(args.baseUrl);
    if (!baseUrl.pathname.endsWith('/aim_html/')) {
        console.warn(`Warning: base URL does not look like FAA AIM HTML: ${baseUrl.href}`);
    }

    console.log(`Source: ${baseUrl.href}`);
    console.log(`Output: ${path.resolve(args.output)}`);
    await downloadAim({ ...args, baseUrl });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main().catch((error) => {
        console.error(`Error: ${error.message}`);
        process.exitCode = 1;
    });
}
