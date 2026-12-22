import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { errorMessage, hasErrorCode } from '../shared/errors.ts';
import { addLocalSearchSupport } from './aim-search.ts';
import { AIM_THEME_CSS, aimEdition, applyAimTheme } from './aim-theme.ts';
import { AIM_TREE_JS } from './aim-tree.ts';
import { writeAimPwaFiles } from './pwa.ts';
import { copyReaderFonts } from './site.ts';
import { relativeOutputReference, writeFileAtomic } from '../shared/fs-utils.ts';
import { isRecord, matchesFile, readJson } from '../shared/build-cache.ts';
import { mapWithConcurrency } from '../shared/concurrency.ts';
import { downloadUserAgent } from '../shared/http-download.ts';

export const AIM_BASE_URL = 'https://www.faa.gov/air_traffic/publications/atpubs/aim_html/';
const MAX_RETRIES = 3;

function isTextResource(url: URL, contentType: string) {
    return /^text\//i.test(contentType) || /\.(?:html?|css|js|svg|xml)$/i.test(url.pathname);
}

function decodeReference(raw: string) {
    return raw
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .trim();
}

function localUrl(raw: string, sourceUrl: URL, baseUrl: URL) {
    const ref = decodeReference(raw);
    if (!ref || ref.startsWith('#') || ref.startsWith('data:') || ref.startsWith('mailto:') || ref.startsWith('javascript:')) {
        return null;
    }

    let url;
    try {
        url = new URL(ref, sourceUrl);
    } catch {
        return null;
    }

    if (url.origin !== baseUrl.origin || !url.pathname.startsWith(baseUrl.pathname)) {
        return null;
    }

    // Fragments and query strings do not identify separate static files here.
    // Dropping them also prevents one download per in-page bookmark.
    url.search = '';
    url.hash = '';
    return url;
}

function relativeFilePath(url: URL, baseUrl: URL) {
    let relative = url.pathname.slice(baseUrl.pathname.length);
    if (!relative || relative.endsWith('/')) relative += 'index.html';

    try {
        relative = decodeURIComponent(relative);
    } catch {
        throw new Error(`Cannot decode FAA AIM path: ${url.pathname}`);
    }

    const normalized = path.posix.normalize(relative);
    if (normalized === '.' || normalized.startsWith('../') || normalized.includes('/../') || normalized.startsWith('/')) {
        throw new Error(`Unsafe FAA AIM path: ${url.pathname}`);
    }

    return normalized;
}

function toLocalReference(raw: string, sourceUrl: URL, sourceFile: string, baseUrl: URL) {
    const ref = decodeReference(raw);
    let fragment = '';
    try {
        fragment = new URL(ref, sourceUrl).hash;
    } catch {
        // localUrl() below will reject the reference as well.
    }

    const targetUrl = localUrl(ref, sourceUrl, baseUrl);
    if (!targetUrl) return raw;

    const targetFile = relativeFilePath(targetUrl, baseUrl);
    return `${relativeOutputReference(sourceFile, targetFile)}${fragment}`;
}

function mapSrcsetCandidates(raw: string, mapper: (url: string) => string) {
    return String(raw || '').split(',').map((candidate) => {
        const leading = candidate.match(/^\s*/)?.[0] || '';
        const trimmed = candidate.trim();
        if (!trimmed) return candidate;

        const match = trimmed.match(/^(\S+)([\s\S]*)$/);
        if (!match) return candidate;
        return `${leading}${mapper(match[1])}${match[2]}`;
    }).join(',');
}

export function rewriteLocalReferences(text: string, sourceUrl: URL, sourceFile: string, baseUrl: URL) {
    let rewritten = text.replace(/\b(href|src|action)=(['"])(.*?)\2/gi, (_match, attribute, quote, raw) => {
        const replacement = toLocalReference(raw, sourceUrl, sourceFile, baseUrl);
        return `${attribute}=${quote}${replacement}${quote}`;
    });

    rewritten = rewritten.replace(/\bsrcset=(['"])(.*?)\1/gi, (_match, quote, raw) => {
        const replacement = mapSrcsetCandidates(raw, (candidate) => toLocalReference(candidate, sourceUrl, sourceFile, baseUrl));
        return `srcset=${quote}${replacement}${quote}`;
    });

    rewritten = rewritten.replace(/url\((\s*)(['"]?)([^)'"\s]+)\2(\s*)\)/gi, (_match, leading, quote, raw, trailing) => {
        const replacement = toLocalReference(raw, sourceUrl, sourceFile, baseUrl);
        return `url(${leading}${quote}${replacement}${quote}${trailing})`;
    });

    rewritten = rewritten.replace(/@import\s+(['"])(.*?)\1/gi, (_match, quote, raw) => {
        const replacement = toLocalReference(raw, sourceUrl, sourceFile, baseUrl);
        return `@import ${quote}${replacement}${quote}`;
    });

    return rewritten;
}

export function findReferences(text: string, sourceUrl: URL, baseUrl: URL): Set<string> {
    const references = new Set<string>();
    const add = (raw: string) => {
        const url = localUrl(raw, sourceUrl, baseUrl);
        if (url) references.add(url.href);
    };

    for (const match of text.matchAll(/\b(?:href|src|action)=(['"])(.*?)\1/gi)) add(match[2]);
    for (const match of text.matchAll(/\bsrcset=(['"])(.*?)\1/gi)) {
        for (const candidate of String(match[2]).split(',')) {
            const url = candidate.trim().split(/\s+/, 1)[0];
            if (url) add(url);
        }
    }
    for (const match of text.matchAll(/url\(\s*(['"]?)([^)'"\s]+)\1\s*\)/gi)) add(match[2]);
    for (const match of text.matchAll(/@import\s+(['"])(.*?)\1/gi)) add(match[2]);

    return references;
}

function outputPathFor(filePath: string, stagingDir: string) {
    const absolute = path.resolve(stagingDir, filePath);
    const root = path.resolve(stagingDir) + path.sep;
    if (!absolute.startsWith(root)) throw new Error(`Refusing to write outside staging directory: ${filePath}`);
    return absolute;
}

export async function addAimPwaSupport(stagingDir: string, downloadedFiles: string[], downloadedAt: string) {
    const fonts = await copyReaderFonts(path.join(stagingDir, 'vendor'));
    await fs.writeFile(path.join(stagingDir, 'aim-theme.css'), AIM_THEME_CSS);
    await fs.writeFile(path.join(stagingDir, 'aim-tree.js'), AIM_TREE_JS);
    const themeFiles = ['aim-theme.css', 'aim-tree.js', ...fonts.map(file => `vendor/${path.basename(file)}`)];
    const assets = await writeAimPwaFiles(stagingDir, [...downloadedFiles, ...themeFiles], downloadedAt);

    const pwaMarker = '<!-- AIM PWA support -->';
    const edition = aimEdition(await fs.readFile(path.join(stagingDir, 'index.html'), 'utf8'));
    for (const file of downloadedFiles.filter((candidate) => candidate.endsWith('.html'))) {
        const filePath = path.join(stagingDir, file);
        let html = await fs.readFile(filePath, 'utf8');
        if (html.includes(pwaMarker)) continue;

        const manifestRef = relativeOutputReference(file, 'manifest.webmanifest');
        const faviconRef = relativeOutputReference(file, 'icons/aim-icon.svg');
        const iconRef = relativeOutputReference(file, 'icons/apple-touch-icon.png');
        const workerRef = relativeOutputReference(file, 'service-worker.js');
        const head = `${pwaMarker}
<link rel="manifest" href="${manifestRef}">
<link rel="icon" href="${faviconRef}" type="image/svg+xml" sizes="any">
<link rel="apple-touch-icon" href="${iconRef}">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="AIM">
`;
        const worker = `${pwaMarker}
<script>
if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('${workerRef}'));
}
</script>
`;

        if (!/<\/head>/i.test(html) || !/<\/body>/i.test(html)) {
            throw new Error(`Cannot add PWA metadata to ${file}`);
        }
        html = applyAimTheme(html, file, edition);
        html = html.replace(/<\/head>/i, `${head}</head>`);
        html = html.replace(/<\/body>/i, `${worker}</body>`);
        await fs.writeFile(filePath, html);
    }

    return [...themeFiles, ...assets];
}

async function fetchResource(url: URL, cache?: string) {
    // Only strong validators can substitute for fetching a binary again.
    const cacheFile = cache && /\.(png|svg|jpg|gif|woff2?)$/i.test(url.pathname)
        ? path.join(cache, createHash('sha256').update(url.href).digest('hex')) : undefined;
    const prior = cacheFile ? await readJson(cacheFile + '.json') : undefined;
    const cached = cacheFile && isRecord(prior) && typeof prior.etag === 'string' && /^"[^"]+"$/.test(prior.etag)
        && typeof prior.contentType === 'string' && await matchesFile(cacheFile, prior)
        ? { file: cacheFile, tag: prior.etag, contentType: prior.contentType } : undefined;
    let lastError;
    for (let attempt = 1; attempt <= MAX_RETRIES; attempt += 1) {
        try {
            const response = await fetch(url, {
                headers: { 'user-agent': downloadUserAgent('aim'), ...(cached ? { 'if-none-match': cached.tag } : {}) },
                signal: AbortSignal.timeout(60_000)
            });
            if (cached && response.status === 304) {
                return { bytes: await fs.readFile(cached.file), contentType: cached.contentType };
            }
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const bytes = new Uint8Array(await response.arrayBuffer());
            const contentType = response.headers.get('content-type') || '';
            const etag = response.headers.get('etag');
            if (cacheFile && etag && /^"[^"]+"$/.test(etag)) {
                await writeFileAtomic(cacheFile, bytes);
                await writeFileAtomic(cacheFile + '.json', JSON.stringify({ etag, contentType, bytes: bytes.length,
                    sha256: createHash('sha256').update(bytes).digest('hex') }));
            }
            return { bytes, contentType };
        } catch (error) {
            lastError = error;
            if (attempt < MAX_RETRIES) await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
        }
    }
    throw new Error(`${url.href}: ${errorMessage(lastError)}`);
}

// Keep the rollback copy independently writable. Filesystems that support
// reflinks can share unchanged figures without sharing mutable inodes.
export async function writeAimAsset(destination: string, bytes: Uint8Array, previous?: string) {
    if (previous && bytes.byteLength >= 4096) {
        try {
            const info = await fs.lstat(previous);
            if (info.isFile() && info.size === bytes.byteLength) {
                await fs.copyFile(previous, destination, fs.constants.COPYFILE_FICLONE_FORCE);
                if ((await fs.readFile(destination)).equals(bytes)) {
                    await fs.chmod(destination, 0o644);
                    return;
                }
                await fs.unlink(destination);
            }
        } catch (error) {
            if (!hasErrorCode(error, 'ENOENT', 'ENOTDIR', 'ENOSYS', 'ENOTSUP', 'EOPNOTSUPP', 'EINVAL', 'EXDEV', 'ENOTTY')) throw error;
        }
    }
    await fs.writeFile(destination, bytes);
}

export async function downloadAim({ baseUrl, output, concurrency, clean, cache = undefined, inspect = undefined }:
    { baseUrl: URL; output: string; concurrency: number; clean: boolean; cache?: string;
        inspect?: (directory: string, files: string[]) => Promise<boolean> }) {
    const outputPath = path.resolve(output);
    const parentDir = path.dirname(outputPath);
    let outputExists = true;
    try {
        await fs.access(outputPath);
    } catch (error) {
        if (hasErrorCode(error, 'ENOENT')) outputExists = false;
        else throw error;
    }
    if (outputExists && !clean) {
        throw new Error(`Output directory already exists: ${outputPath}. Use --clean to replace it.`);
    }

    await fs.mkdir(parentDir, { recursive: true });
    const stagingDir = await fs.mkdtemp(path.join(parentDir, `.${path.basename(outputPath)}-download-`));
    const seedUrl = new URL('index.html', baseUrl);
    const pending: string[] = [seedUrl.href];
    const seen = new Set<string>();
    let downloaded = 0;
    let totalBytes = 0;
    let backupPath = null;
    let installedOutput = false;

    try {
        while (pending.length > 0) {
            const batch: Array<{ url: URL; filePath: string }> = [];
            while (batch.length < concurrency && pending.length > 0) {
                const url = new URL(pending.shift()!);
                const filePath = relativeFilePath(url, baseUrl);
                if (!seen.has(filePath)) {
                    seen.add(filePath);
                    batch.push({ url, filePath });
                }
            }

            const results = await mapWithConcurrency(batch, concurrency, async ({ url, filePath }) => {
                const resource = await fetchResource(url, cache);
                const text = isTextResource(url, resource.contentType)
                    ? new TextDecoder().decode(resource.bytes)
                    : null;
                const outputBytes = text === null
                    ? resource.bytes
                    : new TextEncoder().encode(rewriteLocalReferences(text, url, filePath, baseUrl));
                const destination = outputPathFor(filePath, stagingDir);
                await fs.mkdir(path.dirname(destination), { recursive: true });
                await writeAimAsset(destination, outputBytes,
                    outputExists && text === null ? outputPathFor(filePath, outputPath) : undefined);

                return {
                    bytes: outputBytes.byteLength,
                    links: text === null ? undefined : findReferences(text, url, baseUrl)
                };
            });

            for (const result of results) {
                downloaded += 1;
                totalBytes += result.bytes;
                if (result.links) pending.push(...result.links);
            }

            console.log(`Downloaded ${downloaded} file${downloaded === 1 ? '' : 's'} (${(totalBytes / 1048576).toFixed(1)} MiB)`);
        }

        if (inspect && !await inspect(stagingDir, [...seen].sort())) {
            await fs.rm(stagingDir, { recursive: true, force: true });
            return;
        }
        const downloadedAt = new Date().toISOString();
        const localSearch = await addLocalSearchSupport(stagingDir, [...seen]);
        const siteFiles = [...seen, ...localSearch.searchFiles];
        const pwaFiles = await addAimPwaSupport(stagingDir, siteFiles, downloadedAt);
        const manifest = {
            source: baseUrl.href,
            downloadedAt,
            files: [...seen].sort(),
            fileCount: seen.size,
            bytes: totalBytes,
            localSearch: {
                entryCount: localSearch.entryCount,
                files: localSearch.searchFiles
            },
            pwaFiles
        };
        await fs.writeFile(path.join(stagingDir, 'download-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

        // mkdtemp() creates the staging root as 0700. Normalize it before the
        // atomic install so the web server can traverse the published mirror.
        await fs.chmod(stagingDir, 0o755);

        if (outputExists) {
            // Keep the backup beside the output so the final rename stays on
            // one filesystem. This also makes replacement recoverable if the
            // caller wants to restore the previous mirror manually.
            backupPath = path.join(parentDir, `.${path.basename(outputPath)}-backup-${Date.now()}`);
            await fs.rename(outputPath, backupPath);
        }

        await fs.rename(stagingDir, outputPath);
        installedOutput = true;
        console.log(`Wrote ${downloaded} files to ${outputPath}`);
        if (backupPath) console.log(`Previous mirror preserved at ${backupPath}`);
    } catch (error) {
        await fs.rm(stagingDir, { recursive: true, force: true });
        if (backupPath && !installedOutput) {
            try {
                await fs.access(outputPath);
            } catch {
                try {
                    await fs.rename(backupPath, outputPath);
                    console.warn(`Restored previous AIM mirror at ${outputPath}`);
                } catch (restoreError) {
                    console.error(`⚠️ Could not restore previous AIM mirror: ${errorMessage(restoreError)}`);
                }
            }
        }
        throw error;
    }
}
