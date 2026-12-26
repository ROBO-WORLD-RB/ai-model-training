// One check per lab action (stages 1 to 12), each asserting something the engine computed.
'use strict';
const U = require('./_util.js'), { check, assert } = U, fs = require('fs'), os = require('os'), path = require('path');
const filler = require('../engine/_load.js').filler;
const L = (page, expr) => page.evaluate('(() => { const L = MFS.lab; return ' + expr + '; })()');
const text = (page, sel) => page.textContent(sel);
const idle = page => page.waitForFunction(() => !MFS.lab.busy && MFS.lab.state !== 'running', null, { timeout: 120000 });
const probs = page => page.evaluate(() => MFS.runner.call('nextProbs', { prompt: 'The goat ' }).then(r => r.top.map(t => [t.id, t.p])));

(async () => {
  const srv = await U.serve(), browser = await U.launch();
  const { page, errors, context } = await U.open(browser, srv.url);

  await check('1 scale: the lab model sits on the strip with its real parameter count', async () => {
    assert.ok((await text(page, '#l1-scale .bar-row:first-child')).includes('30,528'));
    const w1 = await page.evaluate(() => document.querySelector('#l1-scale .bar-fill').style.width);
    await page.check('#p-medium'); await page.click('#btn-create'); await idle(page);
    assert.ok((await text(page, '#l1-scale .bar-row:first-child')).includes('64,224'));
    const w2 = await page.evaluate(() => document.querySelector('#l1-scale .bar-fill').style.width);
    assert.ok(parseFloat(w2) > parseFloat(w1), w1 + ' -> ' + w2);
  });

  await check('2 choose a text: origin, size and sample change with the choice; your own text is accepted', async () => {
    await page.check('#t-aesop'); await page.waitForFunction(() => MFS.lab.text.textId === 'aesop');
    const info = await text(page, '#text-info');
    assert.ok(info.includes('Aesop\'s Fables') && info.includes('Townsend') && info.includes('187,685 characters') && info.includes('Public domain'), info);
    assert.ok((await text(page, '#text-sample')).startsWith('The Wolf And The Lamb'));
    await page.check('#t-own'); assert.ok(await page.isVisible('#own-text'));
    await page.fill('#own-text', 'Kɛkɛ yɛ dɛŋ. ' + filler(3000));
    await page.click('#btn-use-own'); await page.waitForFunction(() => MFS.lab.text.textId === 'custom');
    assert.ok((await text(page, '#text-info')).includes('Your own text'));
    assert.strictEqual(await L(page, 'L.private'), true);
    assert.ok((await text(page, '#text-note')).includes('3,013 characters'));
    await page.fill('#own-text', 'too short'); await page.click('#btn-use-own');
    await page.waitForFunction(() => /at least 2,000/.test(document.getElementById('text-note').textContent));
    assert.strictEqual(await L(page, 'L.text.chars'), 3013, 'a refused text leaves the current one in place');
  });

  await check('3 clean and split: counts of what cleaning removed, and the split', async () => {
    const para = 'This paragraph is long enough to count as a repeat when seen twice.';
    // through the file input, because a text box turns every line ending into a plain line feed before the page sees it
    await page.setInputFiles('#own-file', { name: 'messy.txt', mimeType: 'text/plain', buffer: Buffer.from('\uFEFFOne\ttwo  \r\nthree\rfour\u0007 \n\n\n\n' + para + '\n\n' + para + '\n\n' + filler(3000), 'utf8') });
    await page.waitForFunction(() => MFS.lab.text.clean.duplicates === 1);
    assert.ok((await text(page, '#text-note')).startsWith('Read the file.'));
    const rows = await page.$$eval('#clean-table tbody tr', trs => trs.map(tr => [tr.cells[0].textContent, tr.cells[1].textContent]));
    const get = label => rows.find(r => r[0].startsWith(label))[1];
    if (process.env.MFS_DEBUG) console.log(JSON.stringify(rows));
    assert.deepStrictEqual([get('Line endings'), get('Tabs'), get('Invisible control'), get('Spaces removed'), get('Extra blank'), get('Repeated paragraphs')], ['2', '1', '1', '3', '2', '1']);   // the byte-order mark is dropped when the browser decodes the file, so one control character is left
    const n = await L(page, 'L.text.chars');
    assert.ok((await text(page, '#split-line')).includes(Math.floor(0.9 * n).toLocaleString('en-US')) && (await text(page, '#split-line')).includes((n - Math.floor(0.9 * n)).toLocaleString('en-US')));
    await page.check('#t-synth'); await page.waitForFunction(() => MFS.lab.text.textId === 'synth');
    const synth = await page.$$eval('#clean-table tbody tr', trs => trs.map(tr => tr.cells[0].textContent + '=' + tr.cells[1].textContent).join('; '));
    assert.ok(synth.includes('Repeated paragraphs removed=15') && synth.includes('Characters after cleaning=120,048') && synth.includes('Characters before cleaning=123,248'), synth);
    assert.ok((await text(page, '#split-line')).includes('108,043') && (await text(page, '#split-line')).includes('12,005'));
  });

  await check('4 tokens: typing shows each character\'s token number, and unknown characters are flagged', async () => {
    await page.check('#p-small'); await page.click('#btn-create'); await idle(page);
    await page.fill('#l4-input', 'Hi ɛ!');
    const ids = await page.evaluate(() => document.getElementById('l4-out').dataset.ids);
    const want = await page.evaluate(() => Array.from(MFS.E.encode('Hi ɛ!', MFS.E.makeStoi(MFS.lab.model.itos))).join(' '));
    assert.strictEqual(ids, want); assert.strictEqual(ids.split(' ')[3], '0');
    assert.strictEqual(await page.locator('#l4-out .chip').count(), 5);
    assert.strictEqual(await page.locator('#l4-out .chip.unk').count(), 1);
    assert.ok((await text(page, '#l4-note')).includes('1 character is not in this model\'s vocabulary'));
    assert.ok((await text(page, '#vocab-line')).includes('vocabulary of 66 tokens'));
    assert.strictEqual(await page.locator('#vocab-chips .chip').count(), 66);
  });

  await check('5 size and create: parameters per part add up, and a fresh model writes noise', async () => {
    await page.check('#p-custom'); await page.selectOption('#m-width', '48'); await page.selectOption('#m-layers', '1'); await page.selectOption('#m-heads', '2'); await page.selectOption('#m-ctx', '16');
    const want = await page.evaluate(() => MFS.E.countParams({ vocab: 66, ctx: 16, width: 48, heads: 2, layers: 1, mlp: 4 }));
    assert.ok((await text(page, '#size-line')).includes(want.toLocaleString('en-US')));
    await page.click('#btn-create'); await idle(page);
    const rows = await page.$$eval('#parts-table tbody tr', trs => trs.map(tr => Number(tr.cells[1].textContent.replace(/,/g, ''))));
    assert.strictEqual(rows[rows.length - 1], want); assert.strictEqual(rows.slice(0, -1).reduce((a, b) => a + b, 0), want);
    assert.deepStrictEqual(await L(page, 'L.model.cfg'), { vocab: 66, ctx: 16, width: 48, heads: 2, layers: 1, mlp: 4 });
    await page.click('#btn-noise');
    await page.waitForFunction(() => document.querySelectorAll('#noise-out .ch').length === 64);
    const noise = await text(page, '#noise-out');
    const sure = await page.evaluate(() => { const hs = Array.from(document.querySelectorAll('#noise-out .ch:not(.given)')).map(e => parseFloat(e.style.getPropertyValue('--h'))); return hs.reduce((a, b) => a + b, 0) / hs.length; });
    assert.ok(noise.startsWith('The ') && sure < 1, 'noise has almost no confidence bars: mean height ' + sure);
    await page.check('#p-small'); await page.click('#btn-create'); await idle(page);
    assert.strictEqual(await L(page, 'L.model.params'), 30528);
  });

  await check('6 speed: the measured steps per second appear and the model is untouched', async () => {
    const before = await probs(page);
    await page.evaluate(() => { MFS.lab.speed = null; });
    await page.click('#btn-bench'); await page.waitForFunction(() => MFS.lab.speed && MFS.lab.speed.source === 'bench' && !MFS.lab.busy);
    const line = await text(page, '#bench-line'), sps = await L(page, 'L.speed.stepsPerSec');
    assert.ok(/^[\d.]+ steps each second on this device: [\d,]+ characters of training text each second\. When writing, about [\d,]+ characters each second\./.test(line), line);
    assert.ok(sps > 1 && sps < 2000);
    assert.deepStrictEqual(await probs(page), before);
  });

  await check('7 train: one step moves the loss; a run draws the chart and the samples; reset and train more work', async () => {
    await page.click('#btn-step'); await page.waitForFunction(() => MFS.lab.step === 1 && !MFS.lab.busy);
    const st = await L(page, 'L.results.step');
    assert.ok(Number.isFinite(st.lossBefore) && Number.isFinite(st.lossAfter) && st.lossAfter !== st.lossBefore && st.lossAfter < st.lossBefore, JSON.stringify(st));
    assert.ok((await text(page, '#step-result')).includes(st.lossBefore.toFixed(4)) && (await text(page, '#step-result')).includes(st.lossAfter.toFixed(4)));
    assert.strictEqual((await U.state(page)).state, 'paused');
    await page.click('#btn-reset'); await idle(page);
    assert.strictEqual(await L(page, 'L.step'), 0); assert.strictEqual((await U.state(page)).state, 'none');
    await page.fill('#h-steps', '150'); await page.click('#btn-start');
    await U.waitState(page, 'complete', 60000);
    const r = await L(page, '({ step: L.step, train: L.history.train.loss, held: L.history.heldOut, samples: L.samples.length, ck: L.ckpt.step })');
    assert.strictEqual(r.step, 150); assert.strictEqual(r.ck, 150); assert.strictEqual(r.train.length, 15);
    assert.deepStrictEqual(r.held.steps, [0, 100, 150]); assert.ok(r.held.loss[2] < r.held.loss[0] - 1 && r.train[14] < r.train[0]);
    assert.ok(await page.locator('#run-chart path.c-held').count() === 1 && await page.locator('#run-chart path.c-train').count() === 1);
    assert.ok(await page.locator('#run-timeline .row').count() === r.samples && r.samples >= 2);
    assert.ok((await text(page, '#run-chart-text')).includes('After 150 steps the loss on unseen text is ' + r.held.loss[2].toFixed(2)));
    assert.strictEqual(await page.locator('#run-chart-rows tr').count(), 3);
    assert.ok((await text(page, '#run-ckpt')).includes('Checkpoint saved at step 150'));
    await page.click('#btn-more'); await page.waitForFunction(() => MFS.lab.state === 'running');
    await U.waitState(page, 'complete', 60000);
    assert.strictEqual(await L(page, 'L.step'), 450);
    assert.ok(await L(page, 'L.history.heldOut.loss.slice(-1)[0]') < r.held.loss[2]);
    for (const [id, value, words] of [['h-lr', '0.5', 'learning rate must be a number from 0.00001 to 0.1'], ['h-steps', '0', 'Planned steps must be a whole number from 1 to 100,000'], ['h-steps', '12.5', 'whole number']]) {
      const old = await page.inputValue('#' + id);
      await page.fill('#' + id, value); await page.click('#btn-step');
      await page.waitForFunction(w => document.getElementById('train-note').textContent.includes(w), words);
      assert.strictEqual(await L(page, 'L.step'), 450, 'an out-of-range entry starts nothing'); await page.fill('#' + id, old);
    }
  });

  await check('8 evaluate: training loss, unseen-text loss, three baselines and the real-word share', async () => {
    await page.click('#btn-eval'); await page.waitForFunction(() => MFS.lab.results.eval && MFS.lab.results.eval.step === 450 && !MFS.lab.busy, null, { timeout: 60000 });
    const ev = await L(page, 'L.results.eval');
    assert.ok(ev.heldOut < ev.baselines.bigram && ev.baselines.bigram < ev.baselines.unigram && ev.baselines.unigram < ev.baselines.uniform, JSON.stringify(ev));
    assert.ok(Math.abs(ev.baselines.bigram - 2.1444) < 0.001 && ev.wordShare >= 0 && ev.wordShare <= 1 && ev.words > 50 && ev.wordShareStart === 0, JSON.stringify(ev));
    const bars = await page.$$eval('#eval-bars .bar-row', rows => rows.map(r => r.textContent));
    assert.strictEqual(bars.length, 5);
    assert.ok(bars[1].includes('Loss on unseen text') && bars[1].includes(ev.heldOut.toFixed(3)) && bars[2].includes('Guessing from the character before') && bars[4].includes('4.190'));
    assert.ok((await text(page, '#eval-line')).includes('beats all three ways of guessing'));
    assert.strictEqual(await L(page, 'L.history.heldOut.loss.slice(-1)[0]'), ev.heldOut, 'the chart endpoint is the full evaluation');
  });

  await check('9 second text: 300 more steps lower the loss on it and raise the loss on the first', async () => {
    await page.selectOption('#ft-text', 'shakespeare'); await page.click('#btn-finetune');
    await page.waitForFunction(() => MFS.lab.results.fineTune && !MFS.lab.results.fineTune.recorded && !MFS.lab.busy, null, { timeout: 90000 });
    const f = await L(page, 'L.results.fineTune');
    assert.strictEqual(await L(page, 'L.step'), 750); assert.strictEqual(f.done, 300);
    assert.ok(f.after.lossSecond < f.before.lossSecond - 0.3 && f.after.lossFirst > f.before.lossFirst, JSON.stringify([f.before.lossFirst, f.after.lossFirst, f.before.lossSecond, f.after.lossSecond]));
    const cells = await page.$$eval('#ft-table tbody tr', trs => trs.map(tr => Array.from(tr.cells).map(c => c.textContent)));
    assert.ok(cells[1][0].includes('Romeo and Juliet') && cells[1][1] === f.before.lossSecond.toFixed(3) && cells[1][2] === f.after.lossSecond.toFixed(3));
    assert.strictEqual(await page.locator('#ft-rows .row').count(), 2);
    assert.notStrictEqual(f.before.sample.text, f.after.sample.text);
    assert.ok((await text(page, '#ft-line')).includes('It is not alignment'));
    assert.strictEqual(await L(page, 'L.private'), false);
  });

  await check('10 8-bit: a quarter of the bytes, and a measured loss beside the original', async () => {
    const before = await probs(page);
    await page.click('#btn-quant'); await page.waitForFunction(() => MFS.lab.results.quant && !MFS.lab.results.quant.recorded && !MFS.lab.busy, null, { timeout: 60000 });
    const q = await L(page, 'L.results.quant');
    assert.strictEqual(q.bytesF32, 4 * 30528); assert.strictEqual(q.bytesQ8, 30528 + 8 * 27); assert.ok(2 * q.bytesQ8 <= q.bytesF32);
    assert.ok(Number.isFinite(q.heldOutQ8) && q.heldOutQ8 !== q.heldOutF32 && Math.abs(q.heldOutQ8 - q.heldOutF32) < 0.05, JSON.stringify(q));
    assert.ok((await text(page, '#quant-bars')).includes('122,112 bytes') && (await text(page, '#quant-bars')).includes('30,744 bytes'));
    assert.ok((await text(page, '#quant-line')).includes(q.heldOutQ8.toFixed(4)));
    assert.deepStrictEqual(await probs(page), before, 'the model itself stays at 32 bits');
  });

  let saved = null;
  await check('11 save, inspect, load: the saved file loads back to the same next-token probabilities', async () => {
    assert.ok(await page.isVisible('#btn-save-model'), 'on a normal host the save button is shown');
    const before = await probs(page);
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#btn-save-model')]);
    assert.strictEqual(download.suggestedFilename(), 'model-30528-step750.json');
    const file = path.join(os.tmpdir(), 'mfs-saved-' + Date.now() + '.json'); await download.saveAs(file);
    saved = fs.readFileSync(file, 'utf8'); const obj = JSON.parse(saved);
    assert.strictEqual(obj.format, 'mfs-model'); assert.strictEqual(obj.provenance.steps, 750); assert.strictEqual(obj.tensors.length, 27); assert.strictEqual(obj.provenance.madeBy, 'lab');
    await page.click('#btn-inspect');
    const ins = await text(page, '#inspect-table');
    assert.ok(ins.includes('mfs-model, version 1') && ins.includes('30,528 numbers in 27 named tables') && ins.includes('750 steps') && ins.includes(saved.length.toLocaleString('en-US') + ' characters'), ins);
    await page.selectOption('#save-enc', 'q8');
    const [d2] = await Promise.all([page.waitForEvent('download'), page.click('#btn-save-model')]);
    const f2 = path.join(os.tmpdir(), 'mfs-saved-q8-' + Date.now() + '.json'); await d2.saveAs(f2);
    assert.ok(d2.suggestedFilename().endsWith('-8bit.json') && fs.statSync(f2).size * 3 < saved.length, 'the 8-bit file is much smaller');
    await page.selectOption('#save-enc', 'f32');
    await page.click('#btn-create'); await idle(page);
    assert.notDeepStrictEqual(await probs(page), before);
    await page.setInputFiles('#model-file', file);
    await page.waitForFunction(() => /Loaded a model with 30,528 weights, trained for 750 steps/.test(document.getElementById('load-note').textContent));
    assert.deepStrictEqual(await probs(page), before);
    assert.strictEqual(await L(page, 'L.step'), 750); assert.strictEqual(await L(page, 'L.private'), true, 'a loaded file makes the session private');
    // copy: the clipboard is refused here, so the text is put in a box and selected
    await page.click('#btn-copy-model');
    await page.waitForFunction(() => /Copied\.|Press Ctrl\+C/.test(document.getElementById('save-note').textContent));
    if ((await text(page, '#save-note')).includes('Press Ctrl+C')) assert.strictEqual(JSON.parse(await page.inputValue('#model-copy-box')).provenance.steps, 750);
    // a damaged file is refused and the model stays
    const bad = path.join(os.tmpdir(), 'mfs-bad-' + Date.now() + '.json'); fs.writeFileSync(bad, saved.replace('"version":1', '"version":2'));
    await page.setInputFiles('#model-file', bad);
    await page.waitForFunction(() => /not a version 1 model file.*The current model is unchanged/.test(document.getElementById('load-note').textContent));
    assert.deepStrictEqual(await probs(page), before);
    await page.click('#btn-example'); await page.waitForFunction(() => MFS.lab.path === 'example' && MFS.lab.step === 6000 && !MFS.lab.busy);
    assert.strictEqual(await L(page, 'L.private'), false);
  });

  await check('12 generate: token by token, candidates with probabilities, temperature and top-k', async () => {
    await page.fill('#l12-prompt', 'The farmer '); await page.fill('#l12-n', '40');
    await page.evaluate(() => { const r = document.getElementById('l12-temp'); r.value = '0'; r.dispatchEvent(new Event('input')); });
    await page.click('#l12-go'); await page.waitForFunction(() => document.getElementById('l12-out').dataset.tokens === '40');
    const a = await text(page, '#l12-out');
    await page.evaluate(() => { delete document.getElementById('l12-out').dataset.tokens; });
    await page.click('#l12-go'); await page.waitForFunction(() => document.getElementById('l12-out').dataset.tokens === '40');
    assert.strictEqual(await text(page, '#l12-out'), a, 'temperature 0 always takes the likeliest token');
    assert.ok(a.startsWith('The farmer ') && Array.from(a).length === 51);
    assert.strictEqual(await page.locator('#l12-cands .cand').count(), 8);
    assert.strictEqual(await page.locator('#l12-cands .cand.picked').count(), 1);
    assert.strictEqual(await page.locator('#l12-cands .cand:not(.off)').count(), 1, 'at temperature 0 only the chosen token has any chance');
    await page.evaluate(() => { const r = document.getElementById('l12-temp'); r.value = '1.5'; r.dispatchEvent(new Event('input')); });
    assert.strictEqual(await text(page, '#l12-temp-out'), '1.50');
    await page.fill('#l12-topk', '3');
    await page.click('#l12-one'); await page.waitForFunction(n => document.querySelectorAll('#l12-out .ch').length === n + 1, 51);
    assert.strictEqual(await page.locator('#l12-cands .cand:not(.off)').count(), 3, 'top-k 3 leaves three candidates');
    const shares = await page.$$eval('#l12-cands .cand .bar-value', es => es.map(e => parseFloat(e.textContent)));
    assert.ok(shares.every((v, i) => i === 0 || v <= shares[i - 1] + 1e-9) && shares[0] > 0);
    await page.fill('#l12-topk', '0'); await page.fill('#l12-n', '2000');
    await page.click('#l12-go'); await page.waitForFunction(() => document.querySelectorAll('#l12-out .ch').length > 60);
    await page.click('#l12-stop'); await page.waitForFunction(() => document.getElementById('l12-stop').disabled);
    const n = await page.locator('#l12-out .ch').count(); assert.ok(n < 2011, 'Stop ended the generation early: ' + n);
    await page.fill('#l12-prompt', ''); await page.fill('#l12-n', '5'); await page.click('#l12-go');
    await page.waitForFunction(() => document.getElementById('l12-prompt').value === 'The ');
    assert.ok((await text(page, '#l12-note')).includes('The prompt was empty'));
    await page.fill('#l12-n', '5000'); await page.click('#l12-go');
    await page.waitForFunction(() => /Tokens to generate must be a whole number from 1 to 2,000/.test(document.getElementById('l12-note').textContent));
  });

  await check('no console errors during the twelve actions', async () => { assert.deepStrictEqual(errors, []); });
  await context.close(); await browser.close(); await srv.close();
  U.finish();
})();
