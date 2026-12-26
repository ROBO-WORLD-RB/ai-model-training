// The state snapshot handed to the host on a page update: what it restores, and what it must never contain.
'use strict';
const U = require('./_util.js'), { check, assert } = U;
const filler = require('../engine/_load.js').filler;

// Stub of the host's hot-reload interface. `saved` is what the earlier copy of the page handed over.
function stubHot(saved) {
  const viaReady = saved && saved.__viaReady; if (viaReady) delete saved.__viaReady;
  window.claude = { hot: { snapshot: function (fn) { window.__snapshot = fn; } } };
  if (viaReady) window.claude.hot.ready = function (start) { setTimeout(function () { start(saved); start(saved); }, 30); };   // a host that calls twice
  else if (saved !== undefined) window.claude.hot.data = saved;
}
const openWith = (browser, url, saved) => U.open(browser, url, { init: [stubHot, saved].length ? undefined : undefined }).catch(() => null);

(async () => {
  const srv = await U.serve(), browser = await U.launch();
  const load = async saved => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage(), errors = [];
    page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));
    await page.addInitScript(stubHot, saved);
    await page.goto(srv.url); await U.ready(page);
    return { page, errors, context };
  };
  const probs = page => page.evaluate(() => MFS.runner.call('nextProbs', { prompt: 'The goat ' }).then(r => r.top.map(t => [t.id, t.p])));
  const snap = page => page.evaluate(() => JSON.parse(JSON.stringify(window.__snapshot())));

  await check('1 a run on a built-in text comes back paused at its checkpoint, with the same model', async () => {
    const a = await load(undefined);
    assert.strictEqual((await snap(a.page)).lab.path, 'example');
    await a.page.click('#btn-one');
    await a.page.waitForFunction(() => MFS.lab.state === 'running' && MFS.lab.step >= 300, null, { timeout: 60000 });
    await a.page.click('#btn-pause'); await U.waitState(a.page, 'paused');
    await a.page.fill('#h-steps', '1500'); await a.page.selectOption('#h-batch', '8');
    await a.page.fill('#run-prompt', 'SECRETPROMPT');
    const before = await probs(a.page), step = await a.page.evaluate(() => MFS.lab.step), s = await snap(a.page);
    const json = JSON.stringify(s);
    assert.strictEqual(s.v, 1); assert.strictEqual(s.lab.private, false); assert.strictEqual(s.lab.step, step); assert.strictEqual(s.lab.runState, 'paused'); assert.strictEqual(s.lab.textId, 'synth');
    assert.strictEqual(s.lab.model.format, 'mfs-model'); assert.ok(s.lab.history.heldOut.steps.length >= 4 && s.lab.history.train.steps.length <= 600 && s.lab.samples.length <= 40);
    assert.strictEqual(s.fields['h-steps'], 1500); assert.strictEqual(s.fields['t-synth'], true); assert.strictEqual(s.fields['h-batch'], '8');
    for (const id of ['run-prompt', 'own-text', 'l4-input', 'l12-prompt', 'model-copy-box', 'kit-copy-box', 'own-file', 'model-file']) assert.ok(!(id in s.fields), id + ' is never in the snapshot');
    assert.ok(!json.includes('SECRETPROMPT'));
    assert.ok(json.length < 400000, 'snapshot of ' + json.length + ' characters');
    assert.deepStrictEqual(a.errors, []); await a.context.close();
    const b = await load(s);
    assert.strictEqual(await b.page.evaluate(() => MFS.lab.step), step);
    assert.strictEqual((await U.state(b.page)).state, 'paused');
    assert.deepStrictEqual(await probs(b.page), before, 'the same next-token probabilities');
    assert.strictEqual(await b.page.textContent('#lab-note'), 'Restored at step ' + step.toLocaleString('en-US') + '. The optimiser\'s memory was reset.');
    assert.strictEqual(await b.page.inputValue('#h-steps'), '1500'); assert.strictEqual(await b.page.inputValue('#run-prompt'), 'The ');
    assert.strictEqual(await b.page.locator('#run-timeline .row').count(), s.lab.samples.length);
    assert.strictEqual(await b.page.textContent('#hero-cap-last'), 'All five rows were recorded by our training script.', 'the first screen makes no live claim about a restored model');
    await b.page.click('#btn-pause');   // Resume
    await b.page.waitForFunction(s0 => MFS.lab.state === 'running' && MFS.lab.step > s0 + 20, step, { timeout: 30000 });
    await b.page.click('#btn-pause'); await U.waitState(b.page, 'paused');
    assert.deepStrictEqual(b.errors, []); await b.context.close();
    console.log('     paused at step ' + step + '; snapshot ' + json.length + ' characters');
  });

  await check('2 a session on the visitor\'s own text leaves nothing of it in the snapshot', async () => {
    const a = await load(undefined), MARK = 'ZEBRAQUARTZ', PROMPT = 'XYLOPHONEPROMPT';
    await a.page.check('#t-own'); await a.page.fill('#own-text', (MARK + ' ') .repeat(30) + filler(3000));
    await a.page.click('#btn-use-own'); await a.page.waitForFunction(() => MFS.lab.text.textId === 'custom');
    await a.page.click('#btn-create'); await a.page.waitForFunction(() => MFS.lab.step === 0 && MFS.lab.path === 'full' && !MFS.lab.busy);
    await a.page.fill('#h-steps', '120'); await a.page.click('#btn-start'); await U.waitState(a.page, 'complete', 60000);
    await a.page.fill('#l12-prompt', PROMPT); await a.page.fill('#l12-n', '20'); await a.page.click('#l12-go');
    await a.page.waitForFunction(() => document.getElementById('l12-out').dataset.tokens === '20');
    await a.page.fill('#l4-input', PROMPT);
    const s = await snap(a.page), json = JSON.stringify(s);
    assert.deepStrictEqual(Object.keys(s.lab).sort(), ['cfg', 'hyper', 'private', 'seed']); assert.strictEqual(s.lab.private, true);
    for (const word of [MARK, PROMPT, 'itos', '"model"', 'history', 'samples', 'tensors', 'river']) assert.ok(!json.includes(word), 'the snapshot must not contain ' + word);
    // a model file loaded from disk is private too, even on a built-in text
    await a.page.click('#btn-example'); await a.page.waitForFunction(() => MFS.lab.path === 'example' && !MFS.lab.busy);
    assert.strictEqual((await snap(a.page)).lab.private, false);
    const file = await a.page.evaluate(() => JSON.stringify(MFS.data.example.model));
    await a.page.setInputFiles('#model-file', { name: 'm.json', mimeType: 'application/json', buffer: Buffer.from(file) });
    await a.page.waitForFunction(() => /Loaded a model/.test(document.getElementById('load-note').textContent));
    const s2 = await snap(a.page);
    assert.deepStrictEqual(Object.keys(s2.lab).sort(), ['cfg', 'hyper', 'private', 'seed']);
    // fine-tuning the example on the visitor's text is private as well
    await a.page.click('#btn-example'); await a.page.waitForFunction(() => MFS.lab.path === 'example' && !MFS.lab.busy && MFS.lab.private === false);
    await a.page.selectOption('#ft-text', 'own'); await a.page.click('#btn-finetune');
    await a.page.waitForFunction(() => MFS.lab.results.fineTune && !MFS.lab.results.fineTune.recorded && !MFS.lab.busy, null, { timeout: 90000 });
    const s3 = await snap(a.page); assert.strictEqual(s3.lab.private, true); assert.ok(!JSON.stringify(s3).includes(MARK));
    assert.deepStrictEqual(a.errors, []); await a.context.close();
    const b = await load(s);
    assert.strictEqual(await b.page.textContent('#lab-note'), 'Your own text, and the model trained on it, are never saved. This page update cleared them.');
    assert.strictEqual(await b.page.evaluate(() => MFS.lab.path), 'example'); assert.strictEqual(await b.page.evaluate(() => MFS.lab.step), 6000);
    assert.strictEqual(await b.page.inputValue('#own-text'), ''); assert.strictEqual(await b.page.inputValue('#l12-prompt'), 'The ');
    assert.deepStrictEqual(b.errors, []); await b.context.close();
  });

  await check('3 malformed snapshots are ignored and the page starts fresh', async () => {
    const good = JSON.parse(await (async () => { const a = await load(undefined); const m = await a.page.evaluate(() => JSON.stringify(MFS.data.example.model)); await a.context.close(); return m; })());
    const line = { steps: [0, 100], loss: [4.2, 2.1] };
    const cases = [null, 7, 'text', [], { lab: 5 }, { v: 1, fields: 'x', lab: { private: false, model: { format: 'mfs-model' }, textId: 'synth', step: 3 } },
      { lab: { private: false, model: good, textId: 'synth', step: -4, history: { train: line, heldOut: line } } },
      { lab: { private: false, model: good, textId: '__proto__', step: 10, history: { train: line, heldOut: line } } },
      { lab: { private: false, model: good, textId: 'synth', step: 10, history: { train: { steps: [1], loss: ['<b>'] }, heldOut: line } } },
      { lab: { private: false, model: Object.assign({}, good, { tensors: good.tensors.slice(1) }), textId: 'synth', step: 10, history: { train: line, heldOut: line } } },
      { fields: { 'h-steps': 99999999, 'h-lr': 'DROP TABLE', 'm-width': '9999', 't-own': 'yes', '__proto__': { x: 1 } }, lab: { private: 'yes' } },
      // a well-formed body under another version number, or under none, is not read: only version 1 is
      { v: 2, fields: { 'h-steps': 300 }, lab: { private: false, path: 'full', model: good, textId: 'synth', step: 10, history: { train: line, heldOut: line } } },
      { fields: { 'h-steps': 300 }, lab: { private: false, path: 'full', model: good, textId: 'synth', step: 10, history: { train: line, heldOut: line } } }];
    for (const c of cases) {
      const b = await load(c);
      assert.strictEqual(await b.page.evaluate(() => MFS.lab.path), 'example', JSON.stringify(c).slice(0, 80));
      assert.strictEqual(await b.page.evaluate(() => MFS.lab.step), 6000);
      assert.strictEqual(await b.page.inputValue('#h-steps'), '1200'); assert.strictEqual(await b.page.inputValue('#h-lr'), '0.006'); assert.strictEqual(await b.page.inputValue('#m-width'), '32');
      assert.strictEqual(await b.page.evaluate(() => ({}).x), undefined);
      assert.deepStrictEqual(b.errors, [], JSON.stringify(c).slice(0, 80)); await b.context.close();
    }
    console.log('     ' + cases.length + ' malformed snapshots ignored');
  });

  await check('4 a host that hands the snapshot over through hot.ready, and calls twice, starts the page once', async () => {
    const b = await load({ __viaReady: true, v: 1, fields: { 'h-steps': 777 } });
    assert.strictEqual(await b.page.inputValue('#h-steps'), '777');
    assert.strictEqual(await b.page.evaluate(() => MFS.lab.path), 'example');
    assert.strictEqual(await b.page.locator('#run-timeline .row').count(), 6, 'the timeline was built once');
    assert.deepStrictEqual(b.errors, []); await b.context.close();
  });

  await browser.close(); await srv.close();
  U.finish();
})();
