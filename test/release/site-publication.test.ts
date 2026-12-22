import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import vm from 'node:vm';
import { generateSplitPartSite } from '../../lib/readers/site-generator.ts';

const xslPath = new URL('../../cfr-ecfr.xsl', import.meta.url).pathname;
const farXml = (text: string) => `<FAR><PART><EAR>Part 61</EAR><HD>Certification</HD><SECTION>` +
    `<SECTNO>§ 61.1</SECTNO><SUBJECT>Applicability</SUBJECT><P>${text}</P></SECTION></PART></FAR>`;

test('FAR part generations keep the previous shell usable until the new shell is committed', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'faa-far-generation-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const htmlPath = path.join(root, 'index.html');
    const partsDir = path.join(root, 'index-parts');
    const build = (text: string) => generateSplitPartSite({
        farXml: farXml(text), htmlPath, xslPath, title: 14, chapter: 'I',
        sourceDescription: 'test', scopeDescription: 'test', partsDirArg: undefined
    });
    const linkedGeneration = (html: string) => {
        const match = html.match(/index-parts\/(generation-[a-f0-9-]{36})\/part-61\.html\?v=/);
        assert.ok(match, 'shell links to its part generation');
        return match[1];
    };

    await build('Original text.');
    const oldHtml = await fs.readFile(htmlPath, 'utf8');
    const oldGeneration = linkedGeneration(oldHtml);
    const oldPage = path.join(partsDir, oldGeneration, 'part-61.html');
    assert.match(await fs.readFile(oldPage, 'utf8'), /Original text/);
    assert.match(await fs.readFile(path.join(partsDir, 'part-61.html'), 'utf8'), /Original text/);

    const rename = fs.rename.bind(fs);
    t.mock.method(fs, 'rename', async (source: string, destination: string) => {
        if (destination === htmlPath) throw new Error('injected shell publish failure');
        return rename(source, destination);
    });
    try {
        await assert.rejects(build('Unpublished text.'), /injected shell publish failure/);
    } finally {
        t.mock.restoreAll();
    }
    assert.equal(await fs.readFile(htmlPath, 'utf8'), oldHtml);
    assert.match(await fs.readFile(oldPage, 'utf8'), /Original text/);
    assert.match(await fs.readFile(path.join(partsDir, 'part-61.html'), 'utf8'), /Original text/);

    await build('Updated text.');
    const newHtml = await fs.readFile(htmlPath, 'utf8');
    const newGeneration = linkedGeneration(newHtml);
    assert.notEqual(newGeneration, oldGeneration);
    const generations = (await fs.readdir(partsDir)).filter(name => name.startsWith('generation-'));
    assert.equal(generations.length, 3);
    assert.ok(generations.includes(oldGeneration));
    assert.ok(generations.includes(newGeneration));
    assert.match(await fs.readFile(oldPage, 'utf8'), /Original text/);
    const newPage = await fs.readFile(path.join(partsDir, newGeneration, 'part-61.html'), 'utf8');
    assert.match(newPage, /Updated text/);
    assert.match(await fs.readFile(path.join(partsDir, 'part-61.html'), 'utf8'), /Updated text/);
    assert.match(newPage, /\.\.\/\.\.\/vendor\/js-treeview\.min\.css/);
    assert.match(await fs.readFile(path.join(root, 'service-worker.js'), 'utf8'),
        new RegExp(`index-parts/${newGeneration}/part-61\\.html`));
});

test('FAR release serves the root, direct part links and figures from the installed cache', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'faa-far-offline-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const site = path.join(root, 'site');
    const graphicsZip = path.join(root, 'graphics.zip');
    const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64');
    await fs.writeFile(path.join(root, 'example.gif'), gif);
    await promisify(execFile)('zip', ['-q', graphicsZip, 'example.gif'], { cwd: root });
    const build = async (name: string) => {
        const source = path.join(root, 'source.xml');
        await fs.writeFile(source, farXml(`(a) Text <img src="/graphics/${name}.gif"/>`));
        await promisify(execFile)(process.execPath, [
            '--import=tsx', 'build-far.ts', '--source=annual', '--no-supplements', `--source-xml=${source}`,
            `--html=${root}/index.html`, `--combined=${root}/combined.xml`, `--far=${root}/far.xml`,
            `--graphics-zip=${graphicsZip}`, `--release-dir=${site}`
        ], { cwd: new URL('../../', import.meta.url) });
    };
    await assert.rejects(build('missing'), { code: 1 });
    await assert.rejects(fs.access(site), { code: 'ENOENT' });
    await build('example');
    await assert.rejects(build('example'), { code: 1 });

    const base = 'https://far.zlayer.fly/';
    const entries = new Map<string, Buffer>();
    const handlers = {};
    const cache = {
        async addAll(refs) {
            for (const ref of refs) {
                const url = new URL(ref, base);
                assert.equal(url.origin + '/', base);
                entries.set(url.pathname, await fs.readFile(path.join(site, ref)));
            }
        },
        match: (req, options) => {
            assert.equal(options.ignoreSearch, true);
            return entries.get(new URL(req.url || req, base).pathname);
        }
    };
    let serverStatus = 0;
    vm.runInNewContext(await fs.readFile(path.join(site, 'service-worker.js'), 'utf8'), {
        URL, Response, fetch: async () => {
            if (!serverStatus) throw new Error('offline');
            return new Response(null, { status: serverStatus });
        },
        caches: { open: async () => cache, keys: async () => [] },
        self: { location: new URL('service-worker.js', base), clients: { claim() {} }, skipWaiting() {},
            addEventListener: (type, callback) => { handlers[type] = callback; } }
    });
    for (const event of ['install', 'activate']) await new Promise(resolve => handlers[event]({ waitUntil: resolve }));
    const offline = (file, destination) => new Promise<any>(resolve => handlers['fetch']({
        request: { url: base + file, method: 'GET', destination }, respondWith: resolve
    }));
    const shell = await offline('', 'document');
    assert.match(shell.toString(), /href="far-parts\/part-61\.html"/);
    // The bookmark reader recognizes old generation names. Published URLs
    // in navigation, the iframe and the search index must stay stable.
    assert.doesNotMatch(shell.toString(), /sourceMappingURL/);
    for (const [, target] of shell.toString().matchAll(/"((?:\.\/)?far-parts\/[^"]+)"/g)) {
        assert.match(target, /^far-parts\/part-61\.html(?:#seqnum61\.1)?$/);
    }
    assert.equal(await offline('index.html', 'document'), shell);
    const page = await offline('far-parts/part-61.html?bookmark=1', 'iframe');
    assert.match(page.toString(), /src="\.\.\/graphics\/example\.gif"/);
    assert.deepEqual(await offline('graphics/example.gif', 'image'), gif);
    assert.equal((await offline('missing.html', 'iframe')).type, 'error');
    serverStatus = 503;
    assert.equal(await offline('', 'document'), shell);
    assert.equal(await offline('far-parts/part-61.html', 'iframe'), page);
    serverStatus = 404;
    assert.equal((await offline('far-parts/part-61.html', 'iframe')).status, 404);
    const files = await fs.readdir(site, { recursive: true, withFileTypes: true });
    assert.equal(files.filter(file => file.isFile()).length, entries.size);
});
