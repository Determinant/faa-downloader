import fs from 'fs/promises';
import path from 'path';
import { randomUUID } from 'node:crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import sharp from 'sharp';
import { buildSinglePartFarXmlByIndex, parseXml, stripXmlDeclaration } from './xml-transform.ts';
import {
    extractPartEntries,
    extractNavigationParts,
    extractSearchEntries,
    seqnumIdFromSectno
} from './xml-index.ts';
import { addPwaMetadata, writeFarPwaFiles } from './pwa.ts';
import { downloadFile } from '../shared/http-download.ts';
import { extractZipEntry, validateZipArchive } from '../shared/zip.ts';
import { fileExists, isStrictChildPath, toPosixPath, writeFileAtomic } from '../shared/fs-utils.ts';
import { ensureFarVendorAssets, preparePartHtmlForSplitShell } from './site.ts';
import { buildSplitIndexHtml } from './site-shell.ts';

const execFileAsync = promisify(execFile);
const generationName = () => `generation-${randomUUID()}`;

async function writeGraphics(names: Set<string>, archive: string, fetchGraphics: boolean, outputDir: string) {
    const files: string[] = [];
    if (!names.size) return files;
    if (fetchGraphics) {
        await downloadFile('https://www.govinfo.gov/bulkdata/ECFR/title-14/ECFR-title14-graphics.zip', archive, {
            userAgent: 'faa-downloader/build-far', revalidate: true, validate: validateZipArchive
        });
    } else if (!archive || !(await fileExists(archive))) {
        throw new Error('This local FAR snapshot has images. Provide the matching GovInfo --graphics-zip archive.');
    }
    for (const name of names) {
        const file = path.join(outputDir, 'graphics', name);
        await extractZipEntry(archive, name, file);
        if ((await sharp(file).metadata()).format !== 'gif') throw new Error(`Invalid FAR graphic ${name}`);
        files.push(file);
    }
    return files;
}

async function refreshFlatPartPages(directory, generationDirectory, parts, assetRoot) {
    const filenames = new Set();
    const flatRoot = path.posix.dirname(assetRoot);
    for (const part of parts) {
        const filename = `${part.basename}.html`;
        const alias = path.join(directory, filename);
        filenames.add(filename);
        const source = await fs.readFile(path.join(generationDirectory, filename), 'utf8');
        const page = source.replace(/<head>[\s\S]*?<\/head>/i, head =>
            head.replaceAll(`${assetRoot}/vendor/`, `${flatRoot}/vendor/`))
            .replaceAll(`<img src="${assetRoot}/graphics/`, `<img src="${flatRoot}/graphics/`);
        await writeFileAtomic(alias, page);
    }
    return filenames;
}

async function pruneObsoleteFlatPartPages(directory, currentPages) {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
        if (entry.isFile() && /^part-[a-z0-9._-]+\.html$/.test(entry.name) && !currentPages.has(entry.name)) {
            await fs.rm(path.join(directory, entry.name));
        }
    }
}

async function renderXmlToHtml({ xslPath, xmlPath, htmlPath }) {
    const { stdout } = await execFileAsync('xsltproc', [xslPath, xmlPath], {
        encoding: 'utf8',
        maxBuffer: 128 * 1024 * 1024
    });
    await writeFileAtomic(htmlPath, stdout, 'utf8');
}

async function generateSplitPartSite({ farXml, htmlPath, xslPath, title, chapter, sourceDescription, scopeDescription, partsDirArg,
    release = false, graphicsZip = '', fetchGraphics = false }) {
    const htmlDir = path.dirname(htmlPath);
    const baseName = path.basename(htmlPath, path.extname(htmlPath));
    const outputDir = path.resolve(htmlDir);
    const defaultPartsDir = path.join(outputDir, `${baseName}-parts`);
    const configuredPartsDir = partsDirArg ? path.resolve(partsDirArg) : defaultPartsDir;
    if (!isStrictChildPath(outputDir, configuredPartsDir)) {
        throw new Error(`--parts-dir must be a child directory of the HTML output directory: ${outputDir}`);
    }

    const finalPartsDir = configuredPartsDir;
    const generationDir = release ? finalPartsDir : path.join(finalPartsDir, generationName());
    const partsDir = await fs.mkdtemp(
        path.join(path.dirname(configuredPartsDir), `.${baseName}-parts-build-`)
    );
    const partsDirName = toPosixPath(path.relative(outputDir, finalPartsDir));
    const generationHref = toPosixPath(path.relative(outputDir, generationDir));
    const assetRoot = toPosixPath(path.relative(generationDir, outputDir));

    try {
        const { files: vendorFiles, searchVendorJs } = await ensureFarVendorAssets(outputDir);
        // Parse the normalized FAR once for all index/navigation/search data.
        // Part rendering still reparses each isolated part below by design.
        const farDoc = parseXml(farXml);
        const entries = extractPartEntries(farDoc);
        const navParts = extractNavigationParts(farDoc, entries);
        const buildNonce = String(Date.now());
        if (entries.length === 0) throw new Error('No PART nodes found in FAR XML; cannot split by part.');

        const publicParts = [];
        const graphics = new Set<string>();
        for (const entry of entries) {
            const partXml = buildSinglePartFarXmlByIndex(farXml, entry.index);
            const htmlFileName = `${entry.basename}.html`;
            const xmlOut = path.join(partsDir, `.tmp-${entry.basename}.xml`);
            const htmlOut = path.join(partsDir, htmlFileName);
            const href = `${generationHref}/${htmlFileName}` + (release ? '' : `?v=${buildNonce}`);

            await writeFileAtomic(xmlOut, stripXmlDeclaration(partXml), 'utf8');
            await renderXmlToHtml({ xslPath, xmlPath: xmlOut, htmlPath: htmlOut });
            await fs.rm(xmlOut, { force: true });
            const renderedHtml = await fs.readFile(htmlOut, 'utf8');
            const preparedSplitHtml = preparePartHtmlForSplitShell(renderedHtml, `${assetRoot}/vendor`)
                .replace(/<img\b[^>]*>/gi, tag => {
                    const match = tag.match(/ src="https:\/\/www\.ecfr\.gov\/graphics\/([a-zA-Z0-9._-]+\.gif)"/);
                    if (!match) throw new Error(`Unsupported graphic in ${htmlFileName}: ${tag}`);
                    graphics.add(match[1]);
                    return tag.replace('https://www.ecfr.gov/graphics/', `${assetRoot}/graphics/`);
                });
            await writeFileAtomic(htmlOut, preparedSplitHtml, 'utf8');
            publicParts.push({ ...entry, href });
        }

        const graphicFiles = await writeGraphics(graphics, graphicsZip, fetchGraphics, outputDir);
        // Publish a complete generation before switching the shell. The old
        // shell keeps its pages until the new one has been committed.
        await fs.chmod(partsDir, 0o755);
        if (!release) await fs.mkdir(finalPartsDir, { recursive: true });
        await fs.rename(partsDir, generationDir);

        const hrefByIndex = new Map(publicParts.map(part => [part.index, part.href]));
        const navWithHrefs = navParts.map(part => ({
            ...part,
            href: hrefByIndex.get(part.index)
        }));
        const primaryParts = publicParts.filter(part => !part.cfrTitle || part.cfrTitle === String(title));
        const renderedScopeDescription = `${scopeDescription}; parts ${primaryParts.map(part => part.partNumber).join(', ')}`;
        const searchEntries = extractSearchEntries(farDoc).flatMap(entry => {
            const part = publicParts[entry.partIndex];
            if (!part) return [];
            return [{
                target: `${part.href}#seqnum${seqnumIdFromSectno(entry.sectno)}`,
                sectno: entry.sectno,
                subject: entry.subject,
                partHeading: entry.partHeading || part.heading || part.ear,
                subpart: entry.subpart,
                subjectGroup: entry.subjectGroup,
                text: entry.text
            }];
        });
        await fs.rm(path.join(htmlDir, 'far-search.json'), { force: true });

        const defaultTarget = publicParts[0].href;
        const indexHtml = buildSplitIndexHtml({ title: String(title), chapter: String(chapter), sourceDescription, scopeDescription: renderedScopeDescription, parts: navWithHrefs, defaultSrc: defaultTarget, searchEntries, searchVendorJs });
        const pwaPartFiles = [
            ...vendorFiles,
            ...graphicFiles,
            ...publicParts.map(part => path.join(generationDir, `${part.basename}.html`))
        ];
        const pwa = await writeFarPwaFiles({ htmlDir, shellFileName: path.basename(htmlPath), partFiles: pwaPartFiles, buildVersion: buildNonce });
        await writeFileAtomic(htmlPath, addPwaMetadata(indexHtml, pwa), 'utf8');
        // Keep direct part URLs working for existing bookmarks and old shells.
        if (!release) {
            const currentPages = await refreshFlatPartPages(finalPartsDir, generationDir, publicParts, assetRoot);
            await pruneObsoleteFlatPartPages(finalPartsDir, currentPages);
        }

        return { partsDirName, partsDir: finalPartsDir, partCount: publicParts.length, graphicsCount: graphics.size };
    } finally {
        // A failed shell write may leave an updated service worker referring to
        // the new pages. Keep any published generation until a later success.
        await fs.rm(partsDir, { recursive: true, force: true }).catch(() => {});
    }
}

export { generateSplitPartSite, renderXmlToHtml };
