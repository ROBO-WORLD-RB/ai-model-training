// The kit section: the viewer shows each file exactly, Copy works, and the ZIP matches kit/ byte for byte.
'use strict';
const U = require('./_util.js'), { check, assert } = U, fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');
const pack = require('../../tools/pack_kit.js');
const KIT = path.join(__dirname, '..', '..', 'kit');

(async () => {
  const srv = await U.serve(), browser = await U.launch();
  const { page, errors, context } = await U.open(browser, srv.url);
  const files = pack.files();
  await check('kit-files.js is up to date with kit/', async () => {
    assert.strictEqual(fs.readFileSync(path.join(U.SITE, 'assets', 'data', 'kit-files.js'), 'utf8'), pack.build());
    assert.ok(files.length >= 15 && files.every(f => !/__pycache__|\.pyc$|\.pt$|^run/.test(f.path)));
    for (const need of ['README.md', 'LICENSE', 'model.py', 'prepare.py', 'train.py', 'evaluate.py', 'sample.py', 'serve.py', 'data/sample.txt', 'tests/test_parity.py']) assert.ok(files.some(f => f.path === need), need);
  });
  await check('the viewer shows every file exactly as it is on disk, as text', async () => {
    const options = await page.$$eval('#kit-file option', os => os.map(o => o.value));
    assert.deepStrictEqual(options, files.map(f => f.path));
    assert.strictEqual(await page.inputValue('#kit-file'), 'README.md');
    for (const f of files) {
      await page.selectOption('#kit-file', f.path);
      const shown = await page.evaluate(() => document.getElementById('kit-code').textContent);
      assert.strictEqual(shown, fs.readFileSync(path.join(KIT, f.path), 'utf8'), f.path);
    }
    assert.strictEqual(await page.locator('#kit-code *').count(), 0, 'file text is never turned into markup');
  });
  await check('Copy gives the chosen file (or the manual fallback with the same text)', async () => {
    await page.selectOption('#kit-file', 'model.py');
    await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
    await page.click('#btn-copy-kit');
    await page.waitForFunction(() => /Copied\.|Press Ctrl\+C/.test(document.getElementById('kit-note').textContent));
    const note = await page.textContent('#kit-note'), want = fs.readFileSync(path.join(KIT, 'model.py'), 'utf8');
    if (note.includes('Copied')) assert.strictEqual(await page.evaluate(() => navigator.clipboard.readText()), want);
    else assert.strictEqual(await page.inputValue('#kit-copy-box'), want);
  });
  await check('Save all as ZIP: a standard tool extracts it and every file matches kit/ byte for byte', async () => {
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#btn-save-kit')]);
    assert.strictEqual(download.suggestedFilename(), 'model-from-scratch-kit.zip');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mfs-zip-')), zip = path.join(dir, 'kit.zip');
    await download.saveAs(zip);
    assert.ok(/No errors detected/.test(execFileSync('unzip', ['-t', zip], { encoding: 'utf8' })));
    execFileSync('unzip', ['-q', zip, '-d', dir]);
    const root = path.join(dir, 'model-from-scratch-kit');
    const listed = execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8' }).trim().split('\n');
    assert.deepStrictEqual(listed, files.map(f => 'model-from-scratch-kit/' + f.path));
    for (const f of files) assert.ok(fs.readFileSync(path.join(root, f.path)).equals(fs.readFileSync(path.join(KIT, f.path))), f.path);
    console.log('     ' + files.length + ' files, ZIP of ' + fs.statSync(zip).size + ' bytes');
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await check('no console errors in the kit section', async () => { assert.deepStrictEqual(errors, []); });
  await context.close(); await browser.close(); await srv.close();
  U.finish();
})();
