/* Model from scratch: the story's live parts.
 * The first screen's rows and its one moment of motion, the two inline demos (tokens in stage 4,
 * generation in stage 12), and the "On this device" panels beside each stage. The panels show the
 * recorded example run until the visitor has results of their own, and each says which it is showing.
 */
(function (root) {
  'use strict';
  const MFS = root.MFS, $ = MFS.$, el = MFS.el, fmt = MFS.fmt, R = MFS.runner, C = MFS.charts;
  const S = MFS.story = {};
  let chart7 = null, bars8 = null, bars10 = null, scale1 = null, gen12 = null;

  function tag(id, live) { const t = $(id); if (t) { t.textContent = live ? 'live' : 'recorded'; t.dataset.kind = live ? 'live' : 'recorded'; } }
  function text(id, s) { const e = $(id); if (e) e.textContent = s; return e; }
  function rows(id, list) {
    const table = $(id); if (!table) return;
    const body = MFS.clear(table.tBodies[0]);
    for (const r of list) body.appendChild(el('tr', null, [el('td', null, r[0]), el('td', 'r', r[1])]));
  }

  // ---------------------------------------------------------------- first screen
  S.heroBars = function () {
    const ex = MFS.data.example, ol = $('proof');
    if (!ex || !ol) return;
    for (const li of ol.querySelectorAll('.row')) {
      const s = ex.samples.find(function (x) { return String(x.step) === li.dataset.step; });
      if (!s) continue;
      const t = li.querySelector('.t'), shown = Array.from(s.text).slice(0, 30);
      C.printRow(t, shown, s.probs, s.promptLen, false);
      t.setAttribute('aria-hidden', 'true');
      const vh = li.querySelector('.vh');
      if (!vh.dataset.done) { vh.textContent = shown.join('') + '. ' + vh.textContent; vh.dataset.done = '1'; }
    }
  };
  // The one orchestrated moment: the last row is written live by the example model, over about 1.2 seconds.
  S.heroLive = async function () {
    const L = MFS.lab, ex = MFS.data.example, li = $('proof') && $('proof').querySelector('.row[data-step="6000"]'), last = $('hero-cap-last');
    if (!li || !last || !(L.path === 'example' && L.recorded)) return;
    const t = li.querySelector('.t'), queue = [], probs = [];
    last.textContent = 'Rows one to four were recorded by our training script. The last row is being written now, in your browser.';
    let ended = false, timer = null, text = '';
    const finish = function () {
      if (timer) clearInterval(timer);
      while (queue.length) t.appendChild(queue.shift());
      last.textContent = 'Rows one to four were recorded by our training script. The last row was written just now, in your browser.';
      li.querySelector('.vh').textContent = text + '. After 6,000 training steps the model was ' + Math.round(100 * C.meanSure(probs)) + '% sure of each letter on average.';
      li.dataset.live = '1';
    };
    const onEvent = function (e) {
      if (e.type === 'prompt') { MFS.clear(t); text = e.text; for (const ch of Array.from(e.text)) t.appendChild(C.charSpan(ch, null, false)); }
      else if (e.type === 'token') { queue.push(C.charSpan(e.text, e.p, false)); probs.push(e.p); text += e.text; }
    };
    if (!MFS.env.reducedMotion) timer = setInterval(function () { if (queue.length) t.appendChild(queue.shift()); else if (ended) finish(); }, 46);
    try { await R.call('generate', { prompt: ex.samples[0].text.slice(0, ex.samples[0].promptLen), n: 26, temperature: 0.8, topK: 0, seed: ex.seed, stream: 0 }, onEvent); }
    catch (e) { queue.length = 0; if (timer) clearInterval(timer); S.heroBars(); last.textContent = 'All five rows were recorded by our training script.'; return; }
    ended = true;
    if (MFS.env.reducedMotion) finish();
  };

  // ---------------------------------------------------------------- "On this device" panels
  S.chart = function (d) { if (chart7) chart7.update(d); };
  S.setSummary = function (L) {
    const m = L.model, t = L.text, live = !(L.recorded && L.path === 'example'), res = L.results || {};
    if (!m || !t) return;
    // 1: scale
    if ($('d1-scale')) { if (!scale1) scale1 = C.scale($('d1-scale')); if (L.scaleRows) scale1.update({ rows: L.scaleRows }); }
    // 2: the chosen text
    const meta = t.textId !== 'custom' && MFS.data.texts ? MFS.data.texts[t.textId] : null;
    text('d2-title', meta ? meta.title + ' (' + meta.author + ', ' + meta.year + ')' : 'Your own text');
    text('d2-origin', meta ? meta.origin : 'Typed, pasted or dropped into this page. It has not left your device.');
    text('d2-size', fmt.int(t.chars) + ' characters after cleaning');
    text('d2-sample', t.sample.slice(0, 220));
    // 3: cleaning and the split
    const c = t.clean;
    rows('d3-table', [['Repeated paragraphs removed', fmt.int(c.duplicates)], ['Spaces removed from line ends', fmt.int(c.trailingSpaces)], ['Extra blank lines removed', fmt.int(c.blankLines)],
      ['Control characters removed', fmt.int(c.controls)], ['Line endings made uniform', fmt.int(c.lineEndings)], ['Characters kept', fmt.int(c.charsAfter)],
      ['For training (nine tenths)', fmt.int(t.nTrain)], ['Held back as unseen text', fmt.int(t.nHeld)]]);
    // 4: vocabulary
    text('d4-line', 'The current model knows ' + m.itos.length + ' tokens: ' + (m.itos.length - 1) + ' characters and one for anything unknown.');
    // 5: weights per part, and text from random weights
    if (m.perTensor) {
      const sum = function (re) { let n = 0; for (const x of m.perTensor) if (re.test(x.name)) n += x.count; return n; };
      rows('d5-table', [['Token and position tables', fmt.int(sum(/^w[tp]e$/))], ['Attention', fmt.int(sum(/\.attn\./))], ['Small networks', fmt.int(sum(/\.mlp\./))],
        ['Rescaling steps', fmt.int(sum(/ln[12f]\./))], ['Output table', fmt.int(sum(/^head\.w$/))], ['Total weights', fmt.int(m.params)]]);
    }
    const first = L.samples && L.samples.length && L.samples[0].step === 0 ? L.samples[0] : null, noise = $('d5-noise');
    if (noise && first) { MFS.clear(noise).appendChild(L.sampleRow(first, '0')); tag('d5-tag', live); }
    // 6: measured speed
    const sp = L.speed;
    if (sp) text('d6-line', fmt.rate(sp.stepsPerSec) + ' training steps each second, measured just now on this device' + (sp.tokensPerSec ? ' (' + fmt.int(sp.tokensPerSec) + ' characters of text each second)' : '') + (sp.genTokensPerSec ? '. When writing: about ' + fmt.int(sp.genTokensPerSec) + ' characters each second.' : '.'));
    else text('d6-line', 'Not measured yet on this device. Step 6 of the lab measures it.');
    // 7: one step, and the run
    const st = res.step;
    if (st) text('d7-step', (st.recorded ? 'Recorded: on its first training step the example model\'s loss on one batch went from ' : 'Your last single step: the loss on its batch went from ') + fmt.fixed(st.lossBefore, 4) + ' to ' + fmt.fixed(st.lossAfter, 4) + '.');
    tag('d7-tag', live);
    // 8: evaluation
    const ev = res.eval;
    if ($('d8-bars') && ev) {
      if (!bars8) bars8 = C.bars($('d8-bars'));
      bars8.update({ max: ev.baselines.uniform * 1.02, rows: [
        { label: 'Loss on training text', value: ev.train, text: fmt.fixed(ev.train, 2), kind: 'train' },
        { label: 'Loss on unseen text', value: ev.heldOut, text: fmt.fixed(ev.heldOut, 2), kind: 'model' },
        { label: MFS.labels.bigram, value: ev.baselines.bigram, text: fmt.fixed(ev.baselines.bigram, 2) },
        { label: MFS.labels.unigram, value: ev.baselines.unigram, text: fmt.fixed(ev.baselines.unigram, 2) },
        { label: MFS.labels.uniform, value: ev.baselines.uniform, text: fmt.fixed(ev.baselines.uniform, 2) }] });
      text('d8-line', ev.wordShare === null ? 'The real-word measure does not apply to this text.' : Math.round(100 * ev.wordShare) + ' of every 100 words this model writes are words from its text.');
      tag('d8-tag', !ev.recorded);
    }
    // 9: a second text
    const ft = res.fineTune, r9 = $('d9-rows');
    if (r9 && ft) {
      MFS.clear(r9); r9.appendChild(L.sampleRow(ft.before.sample, 'before')); r9.appendChild(L.sampleRow(ft.after.sample, 'after'));
      rows('d9-table', [[ft.firstTitle + ', before', fmt.fixed(ft.before.lossFirst, 2)], [ft.firstTitle + ', after', fmt.fixed(ft.after.lossFirst, 2)],
        [ft.secondTitle + ', before', fmt.fixed(ft.before.lossSecond, 2)], [ft.secondTitle + ', after', fmt.fixed(ft.after.lossSecond, 2)]]);
      tag('d9-tag', !ft.recorded);
    }
    // 10: 8-bit weights
    const q = res.quant;
    if ($('d10-bars') && q) {
      if (!bars10) bars10 = C.bars($('d10-bars'));
      bars10.update({ max: q.bytesF32, rows: [{ label: '32-bit weights', value: q.bytesF32, text: fmt.int(q.bytesF32) + ' bytes', kind: 'train' }, { label: '8-bit weights', value: q.bytesQ8, text: fmt.int(q.bytesQ8) + ' bytes', kind: 'model' }] });
      text('d10-line', 'Loss on unseen text: ' + fmt.fixed(q.heldOutF32, 4) + ' before, ' + fmt.fixed(q.heldOutQ8, 4) + ' after.');
      tag('d10-tag', !q.recorded);
    }
    // 11: the file, read back
    if ($('d11-table') && L.ckpt) {
      const itos = m.itos;
      rows('d11-table', [['format', 'mfs-model, version 1'], ['config', 'vocab ' + m.cfg.vocab + ', ctx ' + m.cfg.ctx + ', width ' + m.cfg.width + ', heads ' + m.cfg.heads + ', layers ' + m.cfg.layers],
        ['tokenizer', itos.length + ' entries'], ['tensors', (m.perTensor ? m.perTensor.length : 0) + ' tables, ' + fmt.int(m.params) + ' numbers'], ['steps', fmt.int(L.ckpt.step)], ['size as 32-bit', fmt.int(4 * m.params) + ' bytes of weights']]);
      tag('d11-tag', live);
    }
    tag('d1-tag', live); tag('d2-tag', live || t.textId !== 'synth'); tag('d3-tag', true); tag('d5-tag', live); tag('d6-tag', true);
  };

  S.init = function () {
    const L = MFS.lab;
    S.heroBars();
    if ($('d7-chart')) chart7 = C.loss($('d7-chart'));
    if ($('s4-input')) { L.makeTok('s4'); L.onEnter('s4-input', function () {}); }
    if ($('s12-prompt')) {
      gen12 = L.gens.s12 = L.makeGen('s12', true);
      $('s12-go').addEventListener('click', function () { gen12.run(0, false); });
      L.onEnter('s12-prompt', function () { gen12.run(0, false); });
      $('s12-one').addEventListener('click', function () { gen12.run(1, true); });
      $('s12-stop').addEventListener('click', function () { R.call('stop', {}).catch(function () {}); });
      $('s12-temp').addEventListener('input', function () { $('s12-temp-out').textContent = Number(this.value).toFixed(2); });
      $('s12-temp-out').textContent = Number($('s12-temp').value).toFixed(2);
    }
  };
})(typeof self !== 'undefined' ? self : globalThis);
