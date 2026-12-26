// Speed criteria, timed in headless Chrome.
//   node tests/page/speed.spec.js            first loss point, the default run, Pause in both modes, the throttled estimate
//   node tests/page/speed.spec.js --slow     also: the whole default run in fallback mode with the page throttled 4x
'use strict';
const U = require('./_util.js'), { check, assert } = U;
const SLOW = process.argv.includes('--slow');
const lab = (page, expr) => page.evaluate('(() => { const L = MFS.lab; return ' + expr + '; })()');
// Records when each sample arrives, and returns the longest wait between two of them while training ran.
const watchSamples = page => page.evaluate(() => { window.__s = []; MFS.runner.on('sample', () => window.__s.push(performance.now())); });
const longestWait = page => page.evaluate(() => { let worst = 0, at = 0; for (let i = 1; i < window.__s.length; i++) { const d = window.__s[i] - window.__s[i - 1]; if (d > worst) { worst = d; at = i + 1; } } return { worst, count: window.__s.length, at }; });
// Clicks a button and resolves with the milliseconds until the run state reads `want`.
const clickUntil = (page, id, want) => page.evaluate(([id, want]) => new Promise(resolve => {
  const t0 = performance.now(); document.getElementById(id).click();
  const iv = setInterval(() => { if (document.getElementById('run-state').dataset.state === want) { clearInterval(iv); resolve(performance.now() - t0); } }, 4);
}), [id, want]);
async function pauseCheck(page, limit, label) {
  await page.waitForFunction(() => MFS.lab.state === 'running' && MFS.lab.step >= 45, null, { timeout: 120000 });
  const ms = await clickUntil(page, 'btn-pause', 'paused');
  const step = await lab(page, 'L.step'); await page.waitForTimeout(600);
  assert.strictEqual(await lab(page, 'L.step'), step, 'no later step is reported after the pause');
  assert.strictEqual(await lab(page, 'L.ckpt.step'), step, 'a checkpoint was taken at the pause');
  console.log('     ' + label + ': Pause took ' + ms.toFixed(0) + ' ms (limit ' + limit + ')');
  assert.ok(ms <= limit, 'pause took ' + ms + ' ms');
}

(async () => {
  const srv = await U.serve(), browser = await U.launch();
  await check('worker: first loss point within 3 s, the default run within 60 s, and it ends at a prompt box', async () => {
    const { page, errors, context } = await U.open(browser, srv.url);
    assert.strictEqual(await lab(page, 'MFS.runner.mode'), 'worker');
    await watchSamples(page);
    const t0 = Date.now(); await page.click('#btn-one');
    await page.waitForFunction(() => MFS.lab.path === 'one' && MFS.lab.history.heldOut.steps.length >= 1 && document.querySelectorAll('#run-chart circle').length >= 1, null, { timeout: 20000 });
    const first = Date.now() - t0;
    await page.waitForFunction(() => /left/.test(document.getElementById('run-progress').textContent), null, { timeout: 20000 });
    const estimate = Date.now() - t0, line = await page.textContent('#run-progress');
    assert.ok(/Step [\d,]+ of 1,200\. About \d+ (seconds|minutes) left\. [\d.]+ steps each second on this device\./.test(line), line);
    // a new sample at least every 5 seconds
    await U.waitState(page, 'complete', 120000);
    const total = Date.now() - t0, r = await lab(page, '({ step: L.step, held: L.history.heldOut.loss.slice(-1)[0], start: L.startLoss, ev: L.results.eval, secs: L.runSeconds, samples: L.samples.map(s => s.step), sps: L.speed.stepsPerSec })');
    console.log('     first loss point ' + first + ' ms; estimate shown after ' + estimate + ' ms; click to complete ' + (total / 1000).toFixed(1) + ' s (page says ' + r.secs.toFixed(1) + ' s); ' + r.sps.toFixed(1) + ' steps/s');
    console.log('     loss ' + r.start.toFixed(3) + ' -> ' + r.held.toFixed(4) + ' (pair counting ' + r.ev.baselines.bigram.toFixed(3) + '); real-word share ' + r.ev.wordShareStart + ' -> ' + r.ev.wordShare.toFixed(3) + ' over ' + r.ev.words + ' words; ' + r.samples.length + ' samples at steps ' + r.samples.join(' '));
    assert.ok(first <= 3000, 'first loss point after ' + first + ' ms');
    assert.ok(total <= 60000, 'run took ' + total + ' ms');
    assert.strictEqual(r.step, 1200); assert.strictEqual(r.held, r.ev.heldOut, 'the chart endpoint is the full evaluation');
    assert.ok(r.held < r.ev.baselines.bigram && r.ev.wordShare >= 0.4 && r.ev.wordShareStart < 0.1);
    const w = await longestWait(page);
    console.log('     ' + w.count + ' samples; the longest wait between two was ' + (w.worst / 1000).toFixed(2) + ' s (before sample ' + w.at + ')');
    assert.ok(w.count >= 5 && w.worst <= 5000, 'a new sample at least every 5 seconds');
    const done = await page.textContent('#run-done');
    assert.ok(/^Done in \d+ seconds: 1,200 steps of 256 characters each\. \d+ of every 100 words/.test(done) && /cannot answer questions/.test(done), done);
    assert.ok(await page.isVisible('#run-prompt'));
    assert.strictEqual(await page.textContent('#btn-one'), 'Train again from random weights: this replaces your model', 'a second press is labelled for what it costs');
    assert.strictEqual(await page.evaluate(() => document.activeElement.id), 'btn-one', 'completion does not move focus');
    assert.deepStrictEqual(errors, []);
    await context.close();
  });
  await check('worker: Pause acts within 300 ms, generation works while paused, Resume continues', async () => {
    const { page, errors, context } = await U.open(browser, srv.url);
    await page.click('#btn-one');
    await pauseCheck(page, 300, 'worker');
    await page.fill('#run-prompt', 'The cat'); await page.click('#run-go');
    await page.waitForFunction(() => document.getElementById('run-out').dataset.tokens === '100', null, { timeout: 20000 });
    const before = await lab(page, 'L.step');
    await page.click('#btn-pause');
    await page.waitForFunction(s => MFS.lab.state === 'running' && MFS.lab.step > s + 5, before, { timeout: 20000 });
    await pauseCheck(page, 300, 'worker, second pause');
    assert.deepStrictEqual(errors, []);
    await context.close();
  });
  await check('fallback: Pause acts within 300 ms', async () => {
    const { page, errors, context } = await U.open(browser, srv.url + '?worker=off');
    assert.strictEqual(await lab(page, 'MFS.runner.mode'), 'page');
    await page.click('#btn-one');
    await pauseCheck(page, 300, 'fallback');
    assert.deepStrictEqual(errors, []);
    await context.close();
  });
  await check('fallback, CPU throttled 4x: an estimate within 10 s and Pause within 1 s' + (SLOW ? ', and the whole run within 4 minutes' : ''), async () => {
    const { page, errors, context } = await U.open(browser, srv.url + '?worker=off', { throttle: 4, readyTimeout: 120000 });
    await watchSamples(page);
    const t0 = Date.now(); await page.click('#btn-one');
    await page.waitForFunction(() => /left/.test(document.getElementById('run-progress').textContent), null, { timeout: 60000 });
    const estimate = Date.now() - t0;
    console.log('     throttled: estimate shown after ' + estimate + ' ms: ' + await page.textContent('#run-progress'));
    assert.ok(estimate <= 10000, 'estimate after ' + estimate + ' ms');
    if (!SLOW) { await pauseCheck(page, 1000, 'throttled fallback'); assert.deepStrictEqual(errors, []); await context.close(); return; }
    await U.waitState(page, 'complete', 400000);
    const total = Date.now() - t0, r = await lab(page, '({ step: L.step, held: L.history.heldOut.loss.slice(-1)[0], share: L.results.eval.wordShare, samples: L.samples.length, secs: L.runSeconds })');
    console.log('     throttled 4x, fallback: click to complete ' + (total / 1000).toFixed(1) + ' s; unseen-text loss ' + r.held.toFixed(4) + '; real-word share ' + r.share.toFixed(3) + '; ' + r.samples + ' samples');
    assert.ok(total <= 240000, 'throttled run took ' + total + ' ms');
    const w = await longestWait(page);
    console.log('     ' + w.count + ' samples; the longest wait between two was ' + (w.worst / 1000).toFixed(2) + ' s (before sample ' + w.at + ')');
    assert.ok(w.worst <= 5000, 'a new sample at least every 5 seconds');
    assert.deepStrictEqual(errors, []);
    await context.close();
  });
  if (SLOW) await check('fallback, CPU throttled 4x: Pause within 1 s', async () => {
    const { page, errors, context } = await U.open(browser, srv.url + '?worker=off', { throttle: 4, readyTimeout: 120000 });
    await page.click('#btn-one');
    await pauseCheck(page, 1000, 'throttled fallback');
    assert.deepStrictEqual(errors, []);
    await context.close();
  });
  await browser.close(); await srv.close();
  U.finish();
})();
