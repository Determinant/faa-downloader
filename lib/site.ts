import fs from 'fs/promises';
import path from 'path';
import { FAR_APPEARANCE, FAR_FONTS, farThemeHead } from './far-theme.ts';
import { READER_TREE_CONTROLS_CSS } from './reader-shell.ts';
import {
    TREEVIEW_VENDOR_JS_SRC,
    TREEVIEW_VENDOR_JS_DST,
    TREEVIEW_VENDOR_CSS_SRC,
    TREEVIEW_VENDOR_CSS_DST,
    MINISEARCH_VENDOR_JS_SRC
} from './config.ts';
export { buildSplitIndexHtml } from './site-shell.ts';

async function readVendorText(file: string) {
    // These upstream source maps are not shipped with the offline reader.
    return (await fs.readFile(file, 'utf8')).replace(/(?:\/\/# sourceMappingURL=\S+|\/\*# sourceMappingURL=\S+ \*\/)\s*$/, '');
}

async function ensureFarVendorAssets(baseDir = '.') {
    const vendorDir = path.resolve(baseDir, path.dirname(TREEVIEW_VENDOR_JS_DST));
    await fs.mkdir(vendorDir, { recursive: true });
    const files: string[] = [];
    for (const [source, target] of [
        [TREEVIEW_VENDOR_JS_SRC, TREEVIEW_VENDOR_JS_DST],
        [TREEVIEW_VENDOR_CSS_SRC, TREEVIEW_VENDOR_CSS_DST]
    ]) {
        const dest = path.resolve(baseDir, target);
        await fs.writeFile(dest, await readVendorText(source));
        files.push(dest);
    }
    files.push(...await copyReaderFonts(vendorDir));
    return { files, searchVendorJs: await readVendorText(MINISEARCH_VENDOR_JS_SRC) };
}

export async function copyReaderFonts(vendorDir: string) {
    await fs.mkdir(vendorDir, { recursive: true });
    const files: string[] = [];
    const fontRoot = 'node_modules/@fontsource/b612';
    for (const { file } of FAR_FONTS) {
        const dest = path.join(vendorDir, file);
        await fs.copyFile(path.join(fontRoot, 'files', file), dest);
        files.push(dest);
    }
    const license = path.join(vendorDir, 'B612-LICENSE.txt');
    await fs.copyFile(path.join(fontRoot, 'LICENSE'), license);
    return [...files, license];
}

async function readMiniSearchVendorAsset() {
    return fs.readFile(MINISEARCH_VENDOR_JS_SRC, 'utf8');
}

function normalizeRawTextBlocks(html) {
    return String(html || '').replace(/<(script|style)\b([^>]*)>([\s\S]*?)<\/\1>/gi, (_full, tag, attrs, body) => {
        // In raw-text elements, entity refs are not decoded by browsers.
        // Decode only angle entities that break emitted CSS/JS operators.
        let normalizedBody = body
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>');

        if (String(tag).toLowerCase() === 'script') {
            // Ensure decoded content cannot accidentally terminate the script tag.
            normalizedBody = normalizedBody.replace(/<\/script/gi, '<\\/script');
        }

        return `<${tag}${attrs}>${normalizedBody}</${tag}>`;
    });
}

function preparePartHtmlForSplitShell(html, vendorHref = 'vendor') {
    const source = normalizeRawTextBlocks(html);
    const prefix = String(vendorHref || 'vendor').replace(/\/+$/g, '');
    const withVendorPath = source
        .replace(/^<html\b/i, '<!doctype html>\n<html')
        .replace(/(href|src)="vendor\/(js-treeview\.min\.(?:css|js))"/g, (_, attr, file) =>
            `${attr}="${prefix}/${file}"`);
    return withVendorPath
        .replace('</title>', () => `</title>${farThemeHead(prefix, { part: true })}`)
        .replace('</head>', `<style>
          ${READER_TREE_CONTROLS_CSS}
          #layout { display: block; }
          #sidebar, :root[data-embedded] .appearance { display: none; }
          .appearance { justify-content: flex-end; padding: 10px 16px 0; }
        </style></head>`)
        .replace('<body>', `<body>${FAR_APPEARANCE}`);
}

export {
    ensureFarVendorAssets,
    readMiniSearchVendorAsset,
    preparePartHtmlForSplitShell
};
