// The three hosting contexts: a static host in a nested path, file://, and an emulated artifact frame
// (sandboxed iframe, strict content security policy, failing storage, a stub window.claude).
'use strict';
const U = require('./_util.js'), { check, assert } = U, path = require('path');
const CSP = "default-src 'none'; script-src 'self' blob:; style-src 'self'; font-src 'self' data:; img-src data: blob:; worker-src blob:";

// Runs in every frame before the page's scripts. In the framed page it installs the stub host.
function stubHost(kind) {
  if (window.top === window) return;
  window.__calls = { dialogs: [], saves: [], anchors: 0, use: [] };
  for (const name of ['alert', 'confirm', 'prompt', 'print', 'open']) window[name] = function () { window.__calls.dialogs.push(name); return null; };
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () { if (this.hasAttribute('download')) window.__calls.anchors++; return click.apply(this, arguments); };
  const handle = { save: function (o) { window.__calls.saves.push({ filename: o.filename, size: typeof o.data === 'string' ? o.data.length : o.data.byteLength, head: typeof o.data === 'string' ? o.data.slice(0, 40) : Array.from(new Uint8Array(o.data.buffer || o.data).subarray(0, 4)) });
    return kind === 'rejects' ? Promise.reject({ code: 'declined', message: 'declined by the viewer' }) : Promise.resolve(); } };
  window.claude = {
    use: function (name) { window.__calls.use.push(name); return new Promise(function (resolve) { if (kind === 'null') resolve(null); else setTimeout(function () { resolve(handle); }, kind === 'late' ? 2500 : 50); }); },
    hot: { snapshot: function (fn) { window.__snapshot = fn; } }
  };
}

async function framed(browser, srv, kind) {
  const context = await browser.newContext({ viewport: { width: 1100, height: 900 }, acceptDownloads: true });
  const page = await context.newPage(), errors = [], downloads = [];
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('download', d => downloads.push(d.suggestedFilename()));
  await page.addInitScript(stubHost, kind);
  await page.goto(srv.origin + '/frame.html');
  const frame = page.frames().find(f => /\/site\/index\.html/.test(f.url()));
  await frame.waitForFunction(() => document.documentElement.dataset.boot === 'ready', null, { timeout: 60000 });
  return { page, frame, errors, downloads, context };
}

(async () => {
  const browser = await U.launch();

  await check('static host: the site loads from a nested path with relative URLs only', async () => {
    const srv = await U.serve({ prefix: '/classes/2026/ai' });
    const { page, errors, context } = await U.open(browser, srv.url);
    assert.strictEqual(await page.evaluate(() => MFS.runner.mode), 'worker');
    assert.ok(srv.requests.length >= 15 && srv.requests.every(r => r.path.startsWith('/classes/2026/ai/')), JSON.stringify(srv.requests.filter(r => !r.path.startsWith('/classes/2026/ai/'))));
    assert.strictEqual(await page.evaluate(() => document.fonts.check('13px "Martian Mono"') && document.fonts.check('16px "Atkinson Hyperlegible Next"')), true);
    assert.ok(await page.isVisible('#btn-save-model') && await page.isVisible('#btn-save-kit'), 'save buttons show on a normal host');
    const links = await page.$$eval('a[href^="https://"]', as => as.map(a => a.target + '|' + a.rel));
    assert.ok(links.length >= 20 && links.every(l => l === '_blank|noopener'), 'links to other sites open in a new tab');
    assert.strictEqual(await page.evaluate(() => typeof window.claude), 'undefined');
    assert.deepStrictEqual(errors, []);
    await context.close(); await srv.close();
  });

  await check('file://: the page works when opened straight from disk', async () => {
    const { page, errors, context } = await U.open(browser, 'file://' + path.join(U.SITE, 'index.html'));
    assert.strictEqual(await page.evaluate(() => MFS.env.file), true);
    assert.ok((await page.textContent('#lab-status')).startsWith('Training runs in a background worker.'));
    // the live row is printed one character every 46 ms and may still be printing when the lab reports ready
    await page.waitForFunction(() => document.querySelector('#proof .row[data-step="6000"]').dataset.live === '1', null, { timeout: 20000 });
    assert.strictEqual(await page.textContent('#proof .row[data-step="6000"] .t'), 'The eager is driver. Our drive');
    await page.fill('#run-prompt', 'The goat '); await page.click('#run-go');
    await page.waitForFunction(() => document.getElementById('run-out').dataset.tokens === '100');
    const [d] = await Promise.all([page.waitForEvent('download'), page.click('#btn-save-kit')]);
    assert.strictEqual(d.suggestedFilename(), 'model-from-scratch-kit.zip');
    assert.deepStrictEqual(errors, []);
    await context.close();
  });

  // A sandboxed frame has no origin of its own, so the browser treats its font requests as cross-origin: the host must
  // answer them with Access-Control-Allow-Origin, or the fonts must be data: URIs (tools/inline_fonts.js; checked below).
  const FRAME = { type: 'text/html; charset=utf-8', body: '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Host</title><link rel="icon" href="data:,"></head><body><iframe title="artifact" sandbox="allow-scripts" src="/site/index.html" width="1000" height="800"></iframe></body></html>' };
  const srv = await U.serve({ prefix: '/site', headers: p => /index\.html$/.test(p) ? { 'Content-Security-Policy': CSP } : /\.woff2$/.test(p) ? { 'Access-Control-Allow-Origin': '*' } : {}, extra: { '/frame.html': FRAME } });

  await check('artifact frame, downloads handle arrives late: saves go through the handle, never through a link', async () => {
    const { page, frame, errors, downloads, context } = await framed(browser, srv, 'late');
    assert.strictEqual(await frame.evaluate(() => MFS.env.artifact), true);
    assert.strictEqual(await frame.evaluate(() => { try { window.localStorage.getItem('x'); return 'readable'; } catch (e) { return 'throws'; } }), 'throws', 'storage throws in the sandboxed frame');
    const mode = await frame.evaluate(() => MFS.runner.mode), status = await frame.textContent('#lab-status');
    assert.ok(mode === 'worker' ? status.startsWith('Training runs in a background worker.') : status.startsWith('Training runs on this page'), status);
    console.log('     runner mode inside the sandboxed frame: ' + mode);
    // the frame booted in under 2.5 s, so the handle has not arrived yet
    if (await frame.evaluate(() => !MFS.save.handle)) assert.ok(await frame.isHidden('#btn-save-model') && await frame.isHidden('#btn-save-kit'), 'hidden until the handle resolves');
    assert.ok(await frame.isVisible('#btn-copy-model') && await frame.isVisible('#btn-copy-kit'), 'Copy is always there');
    await frame.waitForFunction(() => !!MFS.save.handle, null, { timeout: 10000 });
    assert.ok(await frame.isVisible('#btn-save-model') && await frame.isVisible('#btn-save-kit'));
    // training works in the frame
    await frame.click('#btn-create'); await frame.waitForFunction(() => MFS.lab.step === 0 && MFS.lab.path === 'full' && !MFS.lab.busy);
    await frame.fill('#h-steps', '40'); await frame.click('#btn-start');
    await frame.waitForFunction(() => MFS.lab.state === 'complete' && !MFS.lab.busy, null, { timeout: 60000 });
    assert.strictEqual(await frame.evaluate(() => MFS.lab.step), 40);
    await frame.click('#btn-save-model'); await frame.waitForFunction(() => window.__calls.saves.length === 1);
    await frame.click('#btn-save-kit'); await frame.waitForFunction(() => window.__calls.saves.length === 2);
    const calls = await frame.evaluate(() => window.__calls);
    assert.strictEqual(calls.saves[0].filename, 'model-30528-step40.json'); assert.ok(calls.saves[0].head.startsWith('{"format":"mfs-model"'));
    assert.strictEqual(calls.saves[1].filename, 'model-from-scratch-kit.zip'); assert.deepStrictEqual(calls.saves[1].head, [0x50, 0x4B, 3, 4]);
    assert.deepStrictEqual(calls.use, ['downloads']); assert.deepStrictEqual(calls.dialogs, []); assert.strictEqual(calls.anchors, 0);
    assert.deepStrictEqual(downloads, []);
    assert.ok((await frame.textContent('#save-note')).startsWith('Saved model-30528-step40.json'));
    const links = await frame.$$eval('a[href^="https://"]', as => as.map(a => a.target + '|' + a.rel));
    assert.ok(links.length >= 20 && links.every(l => l === '|'), 'links out stay plain inside the frame');
    assert.strictEqual(typeof await frame.evaluate(() => window.__snapshot()), 'object', 'the snapshot callback is registered and synchronous');
    assert.deepStrictEqual(errors, []);
    await context.close();
  });

  // The frame grants scripts only (no allow-forms): a form submission would be blocked there before any event is sent.
  await check('artifact frame, sandbox="allow-scripts" only: type a prompt and press Generate, by button and by Enter, in all three places', async () => {
    const { frame, errors, context } = await framed(browser, srv, 'late');
    assert.strictEqual(await frame.evaluate(() => document.querySelectorAll('form, [type=submit]').length), 0, 'the page has no form and no submit button');
    const done = (id, start) => frame.waitForFunction(([id, start]) => { const o = document.getElementById(id + '-out'), stop = document.getElementById(id + '-stop'); return o.textContent.startsWith(start) && o.textContent.length >= start.length + 90 && (!stop || stop.disabled); }, [id, start], { timeout: 60000 });
    for (const id of ['run', 's12', 'l12']) {
      await frame.fill('#' + id + '-prompt', 'The goat'); await frame.click('#' + id + '-go'); await done(id, 'The goat');
      await frame.fill('#' + id + '-prompt', 'The hen'); await frame.press('#' + id + '-prompt', 'Enter'); await done(id, 'The hen');
    }
    // Enter in the two token boxes changes nothing and blocks nothing
    for (const id of ['s4-input', 'l4-input']) { await frame.fill('#' + id, 'The cat'); await frame.press('#' + id, 'Enter'); }
    assert.deepStrictEqual(errors, []);
    await context.close();
  });

  await check('artifact frame, no downloads handle: save buttons stay hidden and Copy still works', async () => {
    const { frame, errors, downloads, context } = await framed(browser, srv, 'null');
    await frame.waitForTimeout(500);
    assert.ok(await frame.isHidden('#btn-save-model') && await frame.isHidden('#btn-save-kit'));
    await frame.click('#btn-copy-model');
    await frame.waitForFunction(() => /Copied\.|Press Ctrl\+C or long-press to copy\./.test(document.getElementById('save-note').textContent));
    if ((await frame.textContent('#save-note')).includes('Press Ctrl+C')) {
      assert.ok(await frame.isVisible('#model-copy-box'));
      assert.strictEqual(JSON.parse(await frame.inputValue('#model-copy-box')).format, 'mfs-model');
      assert.strictEqual(await frame.evaluate(() => document.activeElement.id), 'model-copy-box', 'the text is selected for copying by hand');
    }
    const calls = await frame.evaluate(() => window.__calls);
    assert.deepStrictEqual(calls.saves, []); assert.deepStrictEqual(calls.dialogs, []); assert.strictEqual(calls.anchors, 0); assert.deepStrictEqual(downloads, []);
    assert.deepStrictEqual(errors, []);
    await context.close();
  });

  await check('artifact frame, the handle rejects: one quiet line, no retry, no link download', async () => {
    const { frame, errors, downloads, context } = await framed(browser, srv, 'rejects');
    await frame.waitForFunction(() => !!MFS.save.handle);
    await frame.click('#btn-save-model');
    await frame.waitForFunction(() => document.getElementById('save-note').textContent === 'The save was cancelled.');
    await frame.waitForTimeout(400);
    const calls = await frame.evaluate(() => window.__calls);
    assert.strictEqual(calls.saves.length, 1, 'no automatic retry'); assert.strictEqual(calls.anchors, 0); assert.deepStrictEqual(calls.dialogs, []); assert.deepStrictEqual(downloads, []);
    assert.deepStrictEqual(errors, []);
    await context.close();
  });

  await check('artifact frame, fonts as data: URIs: both typefaces load with no cross-origin header from the host', async () => {
    const inlined = require('../../tools/inline_fonts.js').build();
    const srv2 = await U.serve({ prefix: '/site', headers: p => /index\.html$/.test(p) ? { 'Content-Security-Policy': CSP } : {},
      extra: { '/frame.html': FRAME, '/site/assets/css/fonts.css': { type: 'text/css; charset=utf-8', body: inlined } } });
    const { frame, errors, context } = await framed(browser, srv2, 'null');
    await frame.evaluate(() => document.fonts.ready);
    assert.strictEqual(await frame.evaluate(() => document.fonts.check('13px "Martian Mono"') && document.fonts.check('600 16px "Atkinson Hyperlegible Next"')), true);
    assert.ok(!srv2.requests.some(r => /\.woff2$/.test(r.path)), 'no font file is requested');
    assert.deepStrictEqual(errors, []);
    await context.close(); await srv2.close();
  });

  await srv.close(); await browser.close();
  U.finish();
})();
