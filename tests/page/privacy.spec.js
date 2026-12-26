// Privacy and untrusted input: what the page requests, what it stores, and how it treats what a visitor gives it.
'use strict';
const U = require('./_util.js'), { check, assert } = U;
const filler = require('../engine/_load.js').filler;

// Runs before the page's scripts: records every attempt to store anything.
function watchStorage() {
  window.__stored = [];
  const note = what => window.__stored.push(what);
  for (const m of ['setItem', 'getItem', 'removeItem', 'clear', 'key']) { const f = Storage.prototype[m]; Storage.prototype[m] = function () { note('storage.' + m); return f.apply(this, arguments); }; }
  if (window.indexedDB) { const open = IDBFactory.prototype.open; IDBFactory.prototype.open = function () { note('indexedDB.open'); return open.apply(this, arguments); }; }
  if (window.caches) { const open = CacheStorage.prototype.open; CacheStorage.prototype.open = function () { note('caches.open'); return open.apply(this, arguments); }; }
  const d = Object.getOwnPropertyDescriptor(Document.prototype, 'cookie');
  Object.defineProperty(document, 'cookie', { get: function () { return d.get.call(document); }, set: function (v) { note('cookie'); d.set.call(document, v); } });
  for (const m of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource']) { const f = window[m]; if (f) window[m] = function () { note(m); return Reflect.construct ? (m === 'fetch' ? f.apply(window, arguments) : Reflect.construct(f, arguments)) : null; }; }
  const beacon = navigator.sendBeacon; if (beacon) navigator.sendBeacon = function () { note('sendBeacon'); return false; };
}

(async () => {
  const srv = await U.serve(), browser = await U.launch();
  const { page, errors, context } = await U.open(browser, srv.url, { init: watchStorage });
  const seen = []; page.on('request', r => seen.push(r.url()));
  const MARK = 'ZEBRAQUARTZ', HOSTILE = '<img src=x onerror="window.__xss=1"><script>window.__xss=2</script>&amp;';

  await check('loading requests only the site\'s own files, each once, and nothing from another host', async () => {
    await page.evaluate(() => document.fonts.ready);
    const paths = srv.requests.map(r => r.path);
    for (const p of paths) assert.ok(/^\/(index\.html|assets\/(css|js|data|fonts)\/[\w.-]+\.(css|js|woff2))$/.test(p), 'unexpected request: ' + p);
    assert.strictEqual(new Set(paths).size, paths.length, 'no file is requested twice');
    assert.ok(paths.includes('/assets/fonts/martian-mono-latin-wdth-normal.woff2') && paths.includes('/assets/fonts/atkinson-hyperlegible-next-latin-wght-normal.woff2'), 'both typefaces are loaded at boot');
    console.log('     ' + paths.length + ' requests at load, all to ' + srv.origin);
  });

  const atLoad = srv.requests.length;
  await check('a full session (paste, train, generate, save, copy) makes no request at all', async () => {
    await page.check('#t-own');
    await page.fill('#own-text', MARK + ' ' + HOSTILE + ' ' + filler(4000));
    await page.click('#btn-use-own'); await page.waitForFunction(() => MFS.lab.text.textId === 'custom');
    await page.click('#btn-create'); await page.waitForFunction(() => MFS.lab.step === 0 && MFS.lab.path === 'full' && !MFS.lab.busy);
    await page.fill('#h-steps', '60'); await page.click('#btn-start');
    await U.waitState(page, 'complete', 60000);
    await page.fill('#l12-prompt', MARK + HOSTILE); await page.fill('#l12-n', '30'); await page.click('#l12-go');
    await page.waitForFunction(() => document.getElementById('l12-out').dataset.tokens === '30');
    await page.fill('#l4-input', HOSTILE);
    const [d1] = await Promise.all([page.waitForEvent('download'), page.click('#btn-save-model')]); await d1.path();
    const [d2] = await Promise.all([page.waitForEvent('download'), page.click('#btn-save-kit')]); await d2.path();
    await page.click('#btn-copy-model'); await page.click('#btn-inspect'); await page.click('#btn-eval');
    await page.waitForFunction(() => MFS.lab.results.eval && !MFS.lab.busy, null, { timeout: 60000 });
    await page.locator('#sources').scrollIntoViewIfNeeded(); await page.waitForTimeout(1200);
    assert.strictEqual(srv.requests.length, atLoad, 'requests after load: ' + JSON.stringify(srv.requests.slice(atLoad)));
    const outside = seen.filter(u => !u.startsWith('blob:') && !u.startsWith('data:'));
    assert.deepStrictEqual(outside, [], 'the page itself asked for: ' + outside.join(', '));
  });

  await check('no cookies, no storage, and none of fetch, XMLHttpRequest, WebSocket, EventSource or sendBeacon is called', async () => {
    assert.strictEqual(await page.evaluate(() => document.cookie), '');
    assert.deepStrictEqual(await page.evaluate(() => window.__stored), []);
    assert.strictEqual(await page.evaluate(() => { try { return localStorage.length + sessionStorage.length; } catch (e) { return 0; } }), 0);
    assert.strictEqual((await context.cookies()).length, 0);
  });

  await check('markup in pasted text, in a prompt and in the token box is shown as text and never runs', async () => {
    assert.strictEqual(await page.evaluate(() => window.__xss), undefined);
    assert.ok((await page.textContent('#text-sample')).includes('<img src=x onerror="window.__xss=1"><script>window.__xss=2</script>&amp;'));
    assert.ok((await page.textContent('#l12-out')).startsWith(MARK + '<img src=x'));
    for (const sel of ['#text-sample', '#l12-out', '#l4-out', '#run-timeline', '#inspect-table', '#text-info']) {
      assert.strictEqual(await page.locator(sel + ' img, ' + sel + ' script').count(), 0, sel);
    }
    assert.ok(await page.locator('#l4-out .chip').count() >= 20);
  });

  await check('an oversize paste, a file that is not text and a file over 8 MB are refused with their reasons', async () => {
    const before = await page.evaluate(() => MFS.lab.text.hash);
    await page.evaluate(() => { document.getElementById('own-text').value = 'ab'.repeat(2000001); });
    await page.click('#btn-use-own');
    await page.waitForFunction(() => document.getElementById('text-note').textContent === 'This text is too long. The lab accepts up to 2,000,000 characters.');
    await page.evaluate(() => { document.getElementById('own-text').value = ''; });
    await page.setInputFiles('#own-file', { name: 'picture.txt', mimeType: 'text/plain', buffer: Buffer.concat([Buffer.from('PNG'), Buffer.alloc(3000, 0), Buffer.from(filler(3000))]) });
    await page.waitForFunction(() => document.getElementById('text-note').textContent.startsWith('This does not look like plain text.'));
    await page.setInputFiles('#own-file', { name: 'huge.txt', mimeType: 'text/plain', buffer: Buffer.alloc(8 * 1024 * 1024 + 1, 97) });
    await page.waitForFunction(() => document.getElementById('text-note').textContent === 'This file is larger than 8 MB. The lab reads text files up to 8 MB.');
    await page.setInputFiles('#model-file', { name: 'huge.json', mimeType: 'application/json', buffer: Buffer.alloc(8 * 1024 * 1024 + 1, 32) });
    await page.waitForFunction(() => document.getElementById('load-note').textContent.startsWith('This file is larger than 8 MB'));
    await page.setInputFiles('#model-file', { name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"format":"mfs-model","version":1,"config":{"vocab":300,"ctx":32,"width":32,"heads":4,"layers":2,"mlp":4}}') });
    await page.waitForFunction(() => /vocabulary must have 2 to 256 tokens.*The current model is unchanged\./.test(document.getElementById('load-note').textContent));
    assert.strictEqual(await page.evaluate(() => MFS.lab.text.hash), before, 'the current text is untouched');
    assert.strictEqual(await page.evaluate(() => MFS.lab.step), 60, 'the current model is untouched');
  });

  await check('the privacy statement says exactly this', async () => {
    const t = (await page.textContent('#privacy')).replace(/\s+/g, ' ');
    assert.ok(t.includes('This page makes no network requests after it has loaded. It uses no analytics, trackers or cookies, and it stores nothing on your device. It never sends or saves what you type, paste or drop into it, or a model trained on your own text. That also means a page update or a reload clears them.'), t);
  });

  await check('no console errors during the session', async () => { assert.deepStrictEqual(errors, []); });
  await context.close(); await browser.close(); await srv.close();
  U.finish();
})();
