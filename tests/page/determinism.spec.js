// The worker and the main-thread fallback must compute the same thing, from http:// and from file://.
// Also: a long job on the page itself must never freeze it.
'use strict';
const U = require('./_util.js'), { check, assert } = U, path = require('path');

async function run200(browser, url, opts) {
  const { page, errors, context } = await U.open(browser, url, opts || {});
  const mode = await page.evaluate(() => MFS.runner.mode), status = await page.textContent('#lab-status');
  await page.click('#btn-create');
  await page.waitForFunction(() => MFS.lab.step === 0 && MFS.lab.path === 'full' && !MFS.lab.busy);
  await page.fill('#h-steps', '200');
  await page.click('#btn-start');
  await U.waitState(page, 'complete', 120000);
  const r = await page.evaluate(() => ({ losses: MFS.lab.lastRun.losses, train: MFS.lab.history.train.loss, held: MFS.lab.history.heldOut.loss, steps: MFS.lab.history.heldOut.steps,
    ev: MFS.lab.results.eval, weights: Array.from(MFS.lab.ckpt.weights.subarray(0, 200)), samples0: MFS.lab.samples[0].text }));
  await context.close();
  return { mode, status, errors, r };
}

(async () => {
  const srv = await U.serve(), browser = await U.launch();
  let ref = null;
  await check('worker over http: 200 steps', async () => {
    ref = await run200(browser, srv.url);
    assert.strictEqual(ref.mode, 'worker'); assert.ok(ref.status.startsWith('Training runs in a background worker.'), ref.status);
    assert.strictEqual(ref.r.losses.length, 200); assert.deepStrictEqual(ref.r.steps, [0, 100, 200]);
    assert.ok(ref.r.losses.every(Number.isFinite) && ref.r.losses[199] < ref.r.losses[0]);
    assert.deepStrictEqual(ref.errors, []);
    console.log('     loss ' + ref.r.losses[0].toFixed(4) + ' -> ' + ref.r.losses[199].toFixed(4) + '; unseen-text loss after 200 steps ' + ref.r.held[2].toFixed(4));
  });
  const same = (a, label) => {
    assert.deepStrictEqual(a.r.losses, ref.r.losses, label + ': every training loss');
    assert.deepStrictEqual(a.r.held, ref.r.held, label + ': unseen-text losses');
    assert.deepStrictEqual(a.r.train, ref.r.train, label + ': chart points');
    assert.deepStrictEqual(a.r.weights, ref.r.weights, label + ': weights');
    assert.deepStrictEqual(a.r.ev, ref.r.ev, label + ': evaluation');
    assert.strictEqual(a.r.samples0, ref.r.samples0, label + ': first sample');
    assert.deepStrictEqual(a.errors, []);
  };
  await check('fallback (?worker=off) gives the worker\'s loss history and names its mode', async () => {
    const a = await run200(browser, srv.url + '?worker=off');
    assert.strictEqual(a.mode, 'page'); assert.ok(a.status.startsWith('Training runs on this page (no background worker here).'), a.status);
    same(a, 'fallback');
  });
  await check('with window.Worker deleted the page falls back and still matches', async () => {
    const a = await run200(browser, srv.url, { init: () => { delete window.Worker; } });
    assert.strictEqual(a.mode, 'page'); same(a, 'no Worker');
  });
  await check('a worker that never answers is replaced by the fallback within the time limit', async () => {
    const a = await run200(browser, srv.url, { init: () => { window.Worker = function () { this.postMessage = function () {}; this.terminate = function () {}; }; } });
    assert.strictEqual(a.mode, 'page'); same(a, 'silent Worker');
  });
  const fileUrl = 'file://' + path.join(U.SITE, 'index.html');
  await check('file://: the Blob worker starts and matches', async () => {
    const a = await run200(browser, fileUrl);
    assert.strictEqual(a.mode, 'worker'); same(a, 'file worker');
  });
  await check('file:// with the fallback matches', async () => {
    const a = await run200(browser, fileUrl + '?worker=off');
    assert.strictEqual(a.mode, 'page'); same(a, 'file fallback');
  });
  await check('jobs: evaluating on the page itself, throttled 4x, never stalls it for more than 400 ms', async () => {
    const { page, errors, context } = await U.open(browser, srv.url + '?worker=off', { throttle: 4, readyTimeout: 120000 });
    await page.evaluate(() => { window.__gap = 0; let last = performance.now(); setInterval(() => { const n = performance.now(); window.__gap = Math.max(window.__gap, n - last); last = n; }, 50); });
    await page.waitForTimeout(300);
    await page.evaluate(() => { window.__gap = 0; });
    await page.click('#btn-eval');
    await page.waitForFunction(() => MFS.lab.busy === true);
    await page.waitForFunction(() => MFS.lab.busy === false && MFS.lab.results.eval && !MFS.lab.results.eval.recorded, null, { timeout: 120000 });
    const gap = await page.evaluate(() => window.__gap);
    console.log('     longest stall of a 50 ms timer during evaluate: ' + gap.toFixed(0) + ' ms');
    assert.ok(gap <= 400, 'stall of ' + gap + ' ms');
    await page.evaluate(() => { window.__gap = 0; });
    await page.click('#btn-quant');
    await page.waitForFunction(() => MFS.lab.results.quant && !MFS.lab.results.quant.recorded, null, { timeout: 120000 });
    await page.click('#btn-bench');
    await page.waitForFunction(() => MFS.lab.busy === true); await page.waitForFunction(() => MFS.lab.busy === false, null, { timeout: 120000 });
    const gap2 = await page.evaluate(() => window.__gap);
    console.log('     during the 8-bit comparison and the speed measurement: ' + gap2.toFixed(0) + ' ms');
    assert.ok(gap2 <= 400, 'stall of ' + gap2 + ' ms');
    assert.deepStrictEqual(errors, []);
    await context.close();
  });
  await browser.close(); await srv.close();
  U.finish();
})();
