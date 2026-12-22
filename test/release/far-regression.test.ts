import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import test, { type TestContext } from 'node:test';
import { errorCode } from '../../lib/shared/errors.ts';
import type { compareFarBuilds } from '../../lib/readers/far-regression.ts';

const execFileAsync = promisify(execFile);
const cli = new URL('../../tools/compare-far-builds.mjs', import.meta.url).pathname;
const article = `<article><h1>Part 61</h1><div class="authority">Authority notice.</div>
    <section class="section" id="seqnum61.1"><h2>§ 61.1 Requirements.</h2>
    <p id="prose">This is not allowed.</p></section>
    <section class="appendix"><h2>Appendix A</h2><p>Required appendix content.</p></section></article>`;

async function fixture(t: TestContext, candidateArticle = article, script = '', vendor = '') {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'far-regression-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    for (const name of ['baseline', 'candidate']) {
        const directory = path.join(root, name);
        await fs.mkdir(path.join(directory, 'far-parts'), { recursive: true });
        await fs.mkdir(path.join(directory, 'vendor'));
        await fs.writeFile(path.join(directory, 'vendor/js-treeview.min.js'), name === 'candidate' ? vendor : '');
        await fs.writeFile(path.join(directory, 'far-parts/part-61.html'), `<!doctype html><html><body>
            ${name === 'candidate' ? candidateArticle : article}
            <script src="../vendor/js-treeview.min.js"></script>
            <script>${name === 'candidate' ? script : ''}</script></body></html>`);
        await fs.writeFile(path.join(directory, 'index.html'), `<div id="sidebar"><div class="toc-part-title">
            <a href="far-parts/part-61.html">Part 61</a></div></div>
            <script id="partPayload" type="application/json">{"search":[]}</script>`);
    }
    const reportPath = path.join(root, 'report.json');
    const run = async (expectedPath?: string) => {
        let code = 0;
        try {
            await execFileAsync(process.execPath, ['--import=tsx', cli, path.join(root, 'baseline'),
                path.join(root, 'candidate'), reportPath, ...(expectedPath ? [expectedPath] : [])]);
        } catch (error) {
            const status = errorCode(error);
            if (typeof status !== 'number') throw error;
            code = status;
        }
        const report: Awaited<ReturnType<typeof compareFarBuilds>> = JSON.parse(await fs.readFile(reportPath, 'utf8'));
        return { code, report };
    };
    return { root, run };
}

test('identical regulation pages pass the comparison', async t => {
    const { run } = await fixture(t);
    assert.equal((await run()).code, 0);
});

test('removing ordinary prose at runtime fails even when tree JSON is unchanged', async t => {
    const { run } = await fixture(t, article, "document.getElementById('prose').remove();");
    assert.notEqual((await run()).code, 0);
});

test('removing an appendix fails even when numbered sections are unchanged', async t => {
    const { run } = await fixture(t, article.replace(/<section class="appendix">[\s\S]*?<\/section>/, ''));
    assert.notEqual((await run()).code, 0);
});

test('moving an authority notice at runtime fails', async t => {
    const { run } = await fixture(t, article,
        "document.querySelector('article').append(document.querySelector('.authority'));");
    assert.notEqual((await run()).code, 0);
});

test('word boundaries are preserved by source comparison', async t => {
    const { run } = await fixture(t, article.replace('not allowed', 'notallowed'));
    assert.notEqual((await run()).code, 0);
});

test('definition text checks allow a compound marker boundary only at the paragraph start', async t => {
    const body = article.replace('<p id="prose">This is not allowed.</p>',
        '<p data-definition-term="Term">Term means an item.</p><p id="prose" data-markers="(b) (1)">(b)(1) See (a)(1).</p>');
    for (const [rendered, errors] of [['(b) (1) See (a)(1).', 0], ['(b) (1) See (a) (1).', 1], ['(b) See (a)(1).', 1]]) {
        const { run } = await fixture(t, body, `document.getElementById('prose').textContent = '${rendered}';`);
        const { report } = await run();
        assert.deepEqual(report.errors, []);
        assert.equal(report.definitionTextErrors.length, errors);
        assert.equal(report.sourceChanges.length, 1);
    }
});

test('the candidate uses its own vendor runtime', async t => {
    const { run } = await fixture(t, article, '', "document.getElementById('prose').remove();");
    assert.notEqual((await run()).code, 0);
});

test('removing an appendix at runtime fails', async t => {
    const { run } = await fixture(t, article, "document.querySelector('.appendix').remove();");
    const { code, report } = await run();
    assert.notEqual(code, 0);
    assert.equal(report.unexpectedDifferences[0].kind, 'rendered-part');
});

test('a reviewed rendered change requires exact hashes and a reason', async t => {
    const { root, run } = await fixture(t, article, "document.getElementById('prose').textContent = 'Corrected prose.';");
    const first = await run();
    assert.equal(first.report.differences.length, 1);
    const expected = first.report.differences.map(entry => ({ ...entry, reason: 'Synthetic correction reviewed in this test.' }));
    const expectedPath = path.join(root, 'expected.json');
    await fs.writeFile(expectedPath, JSON.stringify(expected));
    assert.equal((await run(expectedPath)).code, 0);

    await fs.writeFile(expectedPath, JSON.stringify([{ ...expected[0], after: '0'.repeat(64) }]));
    const wrongHash = await run(expectedPath);
    assert.notEqual(wrongHash.code, 0);
    assert.equal(wrongHash.report.unexpectedDifferences.length, 1);
    assert.equal(wrongHash.report.staleExpectations.length, 1);

    await fs.writeFile(expectedPath, JSON.stringify([{ ...expected[0], reason: '' }]));
    assert.notEqual((await run(expectedPath)).code, 0);
    await fs.writeFile(expectedPath, JSON.stringify([expected[0], expected[0]]));
    assert.notEqual((await run(expectedPath)).code, 0);
});

test('stale expectations cannot pass an unchanged build', async t => {
    const { root, run } = await fixture(t);
    const expectedPath = path.join(root, 'expected.json');
    await fs.writeFile(expectedPath, JSON.stringify([{ file: 'part-61.html', section: 'seqnum61.1',
        before: '0'.repeat(64), after: '1'.repeat(64), reason: 'A stale tree review.' }]));
    const { code, report } = await run(expectedPath);
    assert.notEqual(code, 0);
    assert.equal(report.staleExpectations.length, 1);
});

test('the comparison follows shell links to generated pages instead of flat aliases', async t => {
    const { root, run } = await fixture(t);
    const directory = path.join(root, 'candidate');
    const pagePath = path.join(directory, 'far-parts/generation-test/part-61.html');
    await fs.mkdir(path.dirname(pagePath));
    const html = (await fs.readFile(path.join(directory, 'far-parts/part-61.html'), 'utf8'))
        .replace('../vendor/', '../../vendor/');
    await fs.writeFile(pagePath, html);
    const shellPath = path.join(directory, 'index.html');
    await fs.writeFile(shellPath, (await fs.readFile(shellPath, 'utf8')).replace('far-parts/part-61', 'far-parts/generation-test/part-61'));
    assert.equal((await run()).code, 0);
    await fs.writeFile(pagePath, html.replace('Required appendix content.', 'Incorrect appendix.'));
    assert.notEqual((await run()).code, 0);
    await fs.unlink(pagePath);
    assert.notEqual((await run()).code, 0);
});

test('supplements are checked when added and when already present in the baseline', async t => {
    const { root, run } = await fixture(t);
    for (const name of ['candidate', 'baseline']) {
        const directory = path.join(root, name);
        const shellPath = path.join(directory, 'index.html');
        const links = ['830', '1552'].map(part => `<div class="toc-part-title"><a href="far-parts/part-${part}.html">Part ${part}</a></div>`).join('');
        await fs.writeFile(shellPath, (await fs.readFile(shellPath, 'utf8')).replace('<div id="sidebar">', `<div id="sidebar">${links}`));
        for (const part of ['830', '1552']) {
            await fs.copyFile(path.join(directory, 'far-parts/part-61.html'), path.join(directory, `far-parts/part-${part}.html`));
        }
        const { code, report } = await run();
        assert.equal(code, 0);
        assert.equal(report.pages, name === 'candidate' ? 1 : 3);
        assert.equal(report.addedPages, name === 'candidate' ? 2 : 0);
    }
    const supplement = path.join(root, 'candidate/far-parts/part-830.html');
    await fs.writeFile(supplement, (await fs.readFile(supplement, 'utf8')).replace('not allowed', 'allowed'));
    assert.notEqual((await run()).code, 0);
});

test('runtime failures produce a failed report', async t => {
    const { run } = await fixture(t, article, "throw new Error('Broken renderer');");
    const { code, report } = await run();
    assert.notEqual(code, 0);
    assert.match(report.errors[0], /Broken renderer/);
});

test('removing the complete article at runtime fails', async t => {
    const { run } = await fixture(t, article, "document.querySelector('article').remove();");
    assert.notEqual((await run()).code, 0);
});
