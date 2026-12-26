/* Model from scratch: the lab.
 * One state object (MFS.lab), a small state machine for the training run
 * (none -> running <-> paused -> complete, or diverged), and the twelve steps' controls.
 * All computing goes through MFS.runner. Everything that came from a visitor or a file
 * reaches the page through textContent.
 */
(function (root) {
  'use strict';
  const MFS = root.MFS, $ = MFS.$, el = MFS.el, fmt = MFS.fmt, say = MFS.say, R = MFS.runner, C = MFS.charts;
  const PRESETS = {
    small: { width: 32, layers: 2, heads: 4, ctx: 32, peakLr: 0.006 },
    medium: { width: 48, layers: 2, heads: 4, ctx: 32, peakLr: 0.006 },
    large: { width: 64, layers: 3, heads: 4, ctx: 48, peakLr: 0.004 }
  };
  const BUILTIN = { synth: 1, aesop: 1, shakespeare: 1 };
  const NOTES = {
    restored: function (n) { return 'Restored at step ' + fmt.int(n) + '. The optimiser\'s memory was reset.'; },
    cleared: 'Your own text, and the model trained on it, are never saved. This page update cleared them.',
    diverged: 'The loss stopped being a number, which usually means the learning rate is too high. Reset the model and try a lower rate.',
    nonFinite: 'This model\'s numbers have grown too large to use. Load or create another model.',
    workerLost: 'The background worker stopped. It may have run out of memory. The lab is back on the example model.'
  };

  const L = MFS.lab = {
    state: 'none', busy: false, finishing: false, private: false, path: 'example', recorded: true,
    text: null, model: null, seed: 1337, hyper: { peakLr: 0.006, batch: 8, steps: 1200 },
    step: 0, history: null, baselines: null, samples: [], results: {}, ckpt: null, progress: null,
    startLoss: null, runSeconds: null, speed: null, ownText: null, ownName: null, note: ''
  };
  let chart = null, chartText = null, drawTimer = null, clickAt = 0;
  const gens = {};

  function blankHistory() { return { train: { steps: [], loss: [] }, heldOut: { steps: [], loss: [] } }; }
  function message(e) { return (e && e.message) || 'Something went wrong. Try again.'; }
  function textLabel(t) {
    if (!t) return 'no text';
    if (t.textId === 'synth') return 'simple made-up sentences, written by our own script';
    if (t.textId === 'custom') return 'your own text';
    return t.title;
  }
  function story() { if (MFS.story && MFS.story.setSummary) MFS.story.setSummary(L); }

  // ---------------------------------------------------------------- reading the form
  // Returns a number, or throws an error whose message says what is allowed. Nothing is corrected silently.
  function readNumber(id, name, min, max, whole) {
    const raw = $(id).value.trim(), v = Number(raw);
    if (raw === '' || !isFinite(v) || v < min || v > max || (whole && Math.floor(v) !== v))
      throw new Error(name + ' must be a ' + (whole ? 'whole number' : 'number') + ' from ' + (whole ? fmt.int(min) : min) + ' to ' + (whole ? fmt.int(max) : max) + '.');
    return v;
  }
  function readHyper() {
    return { peakLr: readNumber('h-lr', 'The learning rate', 0.00001, 0.1, false), batch: Number($('h-batch').value), steps: readNumber('h-steps', 'Planned steps', 1, 100000, true) };
  }
  function readCfg() { return { width: Number($('m-width').value), layers: Number($('m-layers').value), heads: Number($('m-heads').value), ctx: Number($('m-ctx').value) }; }
  function writeCfg(c) { $('m-width').value = String(c.width); $('m-layers').value = String(c.layers); $('m-heads').value = String(c.heads); $('m-ctx').value = String(c.ctx); }
  function chosenPreset() { for (const k of ['small', 'medium', 'large', 'custom']) if ($('p-' + k).checked) return k; return 'custom'; }

  // ---------------------------------------------------------------- rendering
  function setState(s) { L.state = s; render(); }
  function render() { renderStatus(); renderRun(); updateControls(); story(); }

  function modelLine() {
    if (!L.model) return 'No model yet.';
    const example = L.recorded && L.path === 'example' ? ' This is the recorded example model.' : '';
    return fmt.int(L.model.params) + ' weights, ' + fmt.int(L.step) + ' training steps so far.' + example + ' Text: ' + textLabel(L.text) + '.';
  }
  function renderStatus() {
    const mode = R.mode === 'worker' ? 'Training runs in a background worker.' : 'Training runs on this page (no background worker here). The page may respond more slowly.';
    $('lab-status').textContent = mode + ' Model: ' + modelLine();
    $('lab-status').dataset.mode = R.mode || '';
    const words = { none: 'Not trained yet', running: L.finishing ? 'Measuring the finished model' : 'Training', paused: 'Paused', complete: 'Run complete', diverged: 'Stopped' };
    const rs = $('run-state');
    rs.dataset.state = L.state; rs.dataset.step = String(L.step); rs.dataset.busy = L.busy ? '1' : '0';
    rs.textContent = words[L.state] + ' at step ' + fmt.int(L.step) + (L.model ? ' of a planned ' + fmt.int(L.hyper.steps) + '.' : '.') + (L.state === 'diverged' ? ' ' + NOTES.diverged : '');
    say($('lab-note'), L.note, L.noteKind);
  }
  function renderRun() {
    const tag = $('run-tag'), live = !(L.recorded && L.path === 'example');
    tag.textContent = live ? 'live' : 'recorded'; tag.dataset.kind = live ? 'live' : 'recorded';
    const t = L.text, p = L.progress;
    const about = t ? fmt.int(t.chars) + ' characters of ' + textLabel(t) : 'no text';
    if (!live) $('run-what-text').textContent = 'The example model: ' + fmt.int(L.model ? L.model.params : 0) + ' weights, trained for ' + fmt.int(L.step) + ' steps on simple made-up sentences by our training script. Press the button to train your own from random weights.';
    else if (L.state === 'running') $('run-what-text').textContent = 'Training on ' + about + '.';
    else if (L.step === 0) $('run-what-text').textContent = 'Your model has random weights and has not been trained yet. Its text: ' + about + '.';
    else $('run-what-text').textContent = 'Your model after ' + fmt.int(L.step) + ' training steps. Current text: ' + about + '.';
    let line = '';
    if (L.state === 'running' && L.finishing) line = 'Step ' + fmt.int(L.step) + ' of ' + fmt.int(L.hyper.steps) + '. Training is done. Measuring the finished model.';
    else if (L.state === 'running' && p) line = 'Step ' + fmt.int(p.step) + ' of ' + fmt.int(Math.max(L.hyper.steps, p.step + p.of - p.done)) + '. ' + (p.etaSec === null ? 'Measuring this device\'s speed.' : 'About ' + fmt.seconds(p.etaSec) + ' left. ' + fmt.rate(p.stepsPerSec) + ' steps each second on this device.');
    else if (L.state === 'running') line = 'Starting.';
    else if (L.state === 'paused') line = 'Paused at step ' + fmt.int(L.step) + ' of ' + fmt.int(L.hyper.steps) + '.';
    else if (L.state === 'diverged') line = NOTES.diverged;
    $('run-progress').textContent = line;
    const h = L.history, lastTrain = h && h.train.loss.length ? h.train.loss[h.train.loss.length - 1] : null, lastHeld = h && h.heldOut.loss.length ? h.heldOut.loss[h.heldOut.loss.length - 1] : null;
    const cur = (L.state === 'running' && p) ? p.loss : (lastHeld !== null ? lastHeld : lastTrain);
    let lossLine = '';
    if (cur !== null && isFinite(cur)) {
      lossLine = 'Loss ' + fmt.loss(cur) + '. Lower is better: loss measures how surprised the model is by the next character.';
      if (L.startLoss !== null && L.model) lossLine += ' It started at ' + fmt.loss(L.startLoss) + (Math.abs(L.startLoss - Math.log(L.model.cfg.vocab)) < 0.05 * Math.log(L.model.cfg.vocab) ? ', which is pure guessing.' : '.');
    }
    $('run-loss').textContent = lossLine;
    $('run-ckpt').textContent = L.ckpt && live && L.step > 0 ? 'Checkpoint saved at step ' + fmt.int(L.ckpt.step) + '. A checkpoint is a copy of the weights, kept in this page\'s memory.' : '';
    const done = $('run-done'), ev = L.results.eval;
    if (L.state === 'complete' && live && ev && ev.step === L.step) {
      let s = (L.runSeconds !== null ? 'Done in ' + fmt.seconds(L.runSeconds) + ': ' : 'Done: ') + fmt.int(L.step) + ' steps of ' + fmt.int(L.hyper.batch * L.model.cfg.ctx) + ' characters each. ';
      if (ev.wordShare === null) s += 'The real-word measure does not apply to this text. ';
      else {
        s += Math.round(100 * ev.wordShare) + ' of every 100 words it now writes are words from the text';
        s += ev.wordShareStart === null ? '. ' : ev.wordShareStart === 0 ? '; at the start none were. ' : '; at the start ' + Math.round(100 * ev.wordShareStart) + ' were. ';
        s += ev.wordShare >= 0.4 ? 'It has learned spelling and some word order. ' : 'It has started to learn which letters follow which. ';
      }
      s += 'It does not know what the words mean, and it cannot answer questions. Type the start of a sentence.';
      done.textContent = s; done.hidden = false;
    } else done.hidden = true;
  }
  function chartData() {
    const h = L.history || blankHistory();
    return { train: h.train, heldOut: h.heldOut, baselines: L.baselines, planned: L.hyper.steps, vocab: L.model ? L.model.cfg.vocab : 66, title: L.recorded && L.path === 'example' ? 'the recorded example run' : 'your run' };
  }
  let storyDrawn = 0;
  function drawChart(now) {
    if (drawTimer && !now) return;
    const go = function () {
      drawTimer = null; const d = chartData();
      if (chart) chart.update(d);
      if (chartText) chartText.update(d, now);
      // the second copy of the chart, in stage 7, follows more slowly
      if (MFS.story && MFS.story.chart && (now || Date.now() - storyDrawn > 3000)) { storyDrawn = Date.now(); MFS.story.chart(d); }
    };
    if (now) { if (drawTimer) { clearTimeout(drawTimer); } go(); } else drawTimer = setTimeout(go, R.mode === 'page' ? 1000 : 200);
  }
  function sampleRow(s, label) {
    const chars = Array.from(s.text), t = el('span', 't');
    C.printRow(t, chars, s.probs, s.promptLen, false);
    t.setAttribute('aria-hidden', 'true');
    const sure = Math.round(100 * C.meanSure(s.probs));
    return el('li', 'row', [el('span', 'n', label === undefined ? fmt.int(s.step) : label), t, el('span', 'vh', s.text.replace(/\n/g, ' ') + '. After ' + fmt.int(s.step) + ' steps the model was ' + sure + '% sure of each letter on average.')]);
  }
  function renderTimeline() {
    const ol = MFS.clear($('run-timeline'));
    for (const s of L.samples) ol.appendChild(sampleRow(s));
  }
  function addSample(s) {
    L.samples.push({ step: s.step, text: s.text, probs: s.probs, promptLen: s.promptLen });
    if (L.samples.length > 40) L.samples = L.samples.filter(function (_, i, a) { return i === 0 || i === a.length - 1 || i % 2 === 0; });
    renderTimeline();
  }
  function row(tbody, a, b, cls) { tbody.appendChild(el('tr', null, [el(cls === 'h' ? 'th' : 'td', null, a), el('td', cls === 'r' ? 'r' : null, b)])); }

  function renderText() {
    const t = L.text; if (!t) return;
    const info = MFS.clear($('text-info').tBodies[0]), meta = t.textId !== 'custom' && MFS.data.texts ? MFS.data.texts[t.textId] : null;
    row(info, 'Title', meta ? meta.title : 'Your own text');
    if (meta) { row(info, 'By', meta.author + ', ' + meta.year); row(info, 'Where it comes from', meta.origin); row(info, 'How we prepared it', meta.madeHow); row(info, 'Licence', meta.licence); }
    row(info, 'Size after cleaning', fmt.int(t.chars) + ' characters, ' + fmt.int(t.distinct) + ' different ones');
    $('text-sample').textContent = t.sample;
    const c = t.clean, body = MFS.clear($('clean-table').tBodies[0]);
    const lines = [['Characters before cleaning', c.charsBefore], ['Broken characters replaced', c.surrogates], ['Characters joined into their standard form', c.recomposed],
      ['Line endings made uniform', c.lineEndings], ['Tabs turned into spaces', c.tabs], ['Invisible control characters removed', c.controls],
      ['Spaces removed from the ends of lines', c.trailingSpaces], ['Extra blank lines removed', c.blankLines], ['Repeated paragraphs removed', c.duplicates], ['Characters after cleaning', c.charsAfter]];
    for (const ln of lines) row(body, ln[0], fmt.int(ln[1]), 'r');
    $('split-line').textContent = 'Split: the first ' + fmt.int(t.nTrain) + ' characters are for training. The last ' + fmt.int(t.nHeld) + ' (one tenth) are held back as unseen text, so that the test in step 8 is fair.';
    renderVocab();
  }
  function renderVocab() {
    const t = L.text, itos = L.model ? L.model.itos : (t ? t.itos : null);
    if (!itos) return;
    let s = 'One token per character. This ' + (L.model ? 'model' : 'text') + ' has a vocabulary of ' + itos.length + ' tokens: ' + (itos.length - 1) + ' characters and one token for anything unknown.';
    const unk = t ? (L.model && t.unknownForModel ? t.unknownForModel : t.unknown) : null;
    if (unk && unk.total > 0) s += ' The text has ' + fmt.int(unk.total) + ' characters (' + fmt.int(unk.distinct) + ' different ones) outside the vocabulary. Each becomes the unknown token.';
    else if (unk) s += ' Every character of the text is in the vocabulary.';
    $('vocab-line').textContent = s;
    const ul = MFS.clear($('vocab-chips'));
    for (let i = 0; i < itos.length; i++) ul.appendChild(chip(i === 0 ? null : itos[i], i));
    for (const k in toks) toks[k]();
  }
  function shown(ch) { return ch === ' ' ? 'space' : ch === '\n' ? 'new line' : ch; }
  function chip(ch, id) { const c = el('li', 'chip' + (ch === null ? ' unk' : ''), [el('span', null, ch === null ? 'unknown' : shown(ch)), el('small', null, String(id))]); return c; }
  function renderParts() {
    const m = L.model, body = MFS.clear($('parts-table').tBodies[0]); if (!m || !m.perTensor) return;
    const sum = function (re) { let n = 0; for (const t of m.perTensor) if (re.test(t.name)) n += t.count; return n; };
    row(body, 'Token table: one row of ' + m.cfg.width + ' numbers per token', fmt.int(sum(/^wte$/)), 'r');
    row(body, 'Position table: one row per place in the context', fmt.int(sum(/^wpe$/)), 'r');
    row(body, 'Attention, in ' + m.cfg.layers + (m.cfg.layers === 1 ? ' layer' : ' layers'), fmt.int(sum(/\.attn\./)), 'r');
    row(body, 'The small networks after attention', fmt.int(sum(/\.mlp\./)), 'r');
    row(body, 'Rescaling steps (normalisation)', fmt.int(sum(/ln[12f]\./)), 'r');
    row(body, 'Output table: one score per token', fmt.int(sum(/^head\.w$/)), 'r');
    row(body, 'Total', fmt.int(m.params), 'r');
  }
  function renderSize() {
    const c = readCfg(), V = L.text ? L.text.vocab : 66;
    const n = MFS.E.countParams({ vocab: V, ctx: c.ctx, width: c.width, heads: c.heads, layers: c.layers, mlp: 4 });
    $('size-line').textContent = 'A model of this size has ' + fmt.int(n) + ' weights with the current text\'s ' + V + ' tokens.';
  }
  function renderScale() {
    const rows = [];
    if (L.model) rows.push({ label: 'The model in this lab', value: L.model.params, text: fmt.int(L.model.params), kind: 'model' });
    for (const d of document.querySelectorAll('#stage-1 [data-params]')) rows.push({ label: d.dataset.label, value: Number(d.dataset.params), text: fmt.big(Number(d.dataset.params)) });
    if (!L.scale) L.scale = C.scale($('l1-scale'));
    L.scale.update({ rows: rows });
    L.scaleRows = rows;
  }
  function renderEval() {
    const r = L.results.eval, host = $('eval-bars');
    if (!r) { MFS.clear(host); $('eval-line').textContent = ''; return; }
    if (!L.evalBars) L.evalBars = C.bars(host);
    const max = Math.max(r.baselines.uniform, r.heldOut, r.train) * 1.02;
    L.evalBars.update({ max: max, rows: [
      { label: 'Loss on training text', value: r.train, text: fmt.fixed(r.train, 3), kind: 'train' },
      { label: 'Loss on unseen text (held-out)', value: r.heldOut, text: fmt.fixed(r.heldOut, 3), kind: 'model' },
      { label: C_LABEL.bigram + ' (pair counts)', value: r.baselines.bigram, text: fmt.fixed(r.baselines.bigram, 3) },
      { label: C_LABEL.unigram, value: r.baselines.unigram, text: fmt.fixed(r.baselines.unigram, 3) },
      { label: C_LABEL.uniform, value: r.baselines.uniform, text: fmt.fixed(r.baselines.uniform, 3) }] });
    let s = (r.recorded ? 'Recorded for the example model at step ' : 'Measured at step ') + fmt.int(r.step) + '. ';
    s += r.heldOut < r.baselines.bigram ? 'The model beats all three ways of guessing. ' : r.heldOut < r.baselines.unigram ? 'The model beats two of the three ways of guessing. ' : r.heldOut < r.baselines.uniform ? 'The model beats only blind guessing so far. ' : 'The model is no better than blind guessing yet. ';
    s += r.wordShare === null ? 'The real-word measure does not apply to this text.' : Math.round(100 * r.wordShare) + ' of every 100 words it writes are words from the text' + (r.words ? ' (counted over ' + fmt.int(r.words) + ' words).' : '.');
    $('eval-line').textContent = s;
  }
  const C_LABEL = MFS.labels;
  function renderFt() {
    const r = L.results.fineTune, box = $('ft-result');
    if (!r) { box.hidden = true; return; }
    box.hidden = false;
    const body = MFS.clear($('ft-table').tBodies[0]), cell = function (a, b, c) { body.appendChild(el('tr', null, [el('td', null, a), el('td', 'r', b), el('td', 'r', c)])); };
    cell('The first text: ' + r.firstTitle, fmt.fixed(r.before.lossFirst, 3), fmt.fixed(r.after.lossFirst, 3));
    cell('The second text: ' + r.secondTitle, fmt.fixed(r.before.lossSecond, 3), fmt.fixed(r.after.lossSecond, 3));
    const ol = MFS.clear($('ft-rows'));
    ol.appendChild(sampleRow(r.before.sample, 'before')); ol.appendChild(sampleRow(r.after.sample, 'after'));
    $('ft-line').textContent = (r.recorded ? 'Recorded for the example model: ' : '') + fmt.int(r.steps) + ' more steps on the second text. The model now writes more like the second text, and it has lost some of the first. Guessing from the character before scores ' + fmt.fixed(r.secondBaselines.bigram, 3) + ' on the second text. This is a change of style from more data. It is not alignment.';
  }
  function renderQuant() {
    const r = L.results.quant, host = $('quant-bars');
    if (!r) { MFS.clear(host); $('quant-line').textContent = ''; return; }
    if (!L.quantBars) L.quantBars = C.bars(host);
    L.quantBars.update({ max: r.bytesF32, rows: [
      { label: 'Weights at 32 bits', value: r.bytesF32, text: fmt.int(r.bytesF32) + ' bytes', kind: 'train' },
      { label: 'Weights at 8 bits', value: r.bytesQ8, text: fmt.int(r.bytesQ8) + ' bytes', kind: 'model' }] });
    const d = r.heldOutQ8 - r.heldOutF32;
    $('quant-line').textContent = (r.recorded ? 'Recorded for the example model. ' : '') + 'Loss on unseen text: ' + fmt.fixed(r.heldOutF32, 4) + ' at 32 bits, ' + fmt.fixed(r.heldOutQ8, 4) + ' at 8 bits (' + (d >= 0 ? 'worse by ' : 'better by ') + fmt.fixed(Math.abs(d), 4) + '). As saved files: ' + fmt.int(r.fileF32) + ' and ' + fmt.int(r.fileQ8) + ' characters. Your model itself stays at 32 bits.';
  }
  function renderAll() { renderText(); renderParts(); renderSize(); renderScale(); renderEval(); renderFt(); renderQuant(); renderTimeline(); drawChart(true); render(); }

  function updateControls() {
    const running = L.state === 'running', idle = !running && !L.busy, has = !!L.model, bad = L.state === 'diverged';
    const set = function (ids, disabled) { for (const id of ids) { const e = $(id); if (e) e.disabled = disabled; } };
    // The three buttons a visitor presses and then waits on keep keyboard focus: they are marked aria-disabled, not disabled.
    const soft = function (id, off) { const e = $(id); if (off) e.setAttribute('aria-disabled', 'true'); else e.removeAttribute('aria-disabled'); };
    set(['t-synth', 't-aesop', 't-shakespeare', 't-own', 'own-text', 'own-file', 'btn-use-own', 'p-small', 'p-medium', 'p-large', 'p-custom', 'btn-create', 'btn-reset', 'model-file', 'btn-example'], !idle);
    soft('btn-one', !idle);
    // Once the lab holds a model the visitor trained or loaded, the one button says what a second press costs.
    if (!running && !L.busy) {
      const one = L.model && !(L.recorded && L.path === 'example') && L.step > 0 ? 'Train again from random weights: this replaces your model' : 'Train a model now';
      if ($('btn-one').textContent !== one) $('btn-one').textContent = one;
    }
    const custom = chosenPreset() === 'custom';
    set(['m-width', 'm-layers', 'm-heads', 'm-ctx'], !idle || !custom);
    set(['h-lr', 'h-batch', 'h-steps', 'm-seed'], !idle);
    set(['btn-bench', 'btn-eval', 'btn-quant', 'btn-finetune', 'ft-text', 'btn-step'], !idle || !has || bad);
    soft('btn-start', !idle || !has || bad || L.state === 'complete');
    set(['btn-more'], !idle || !has || L.state !== 'complete');
    set(['btn-noise', 'btn-copy-model', 'btn-inspect', 'btn-save-model', 'save-enc'], !has || !L.ckpt);
    const pause = $('btn-pause');
    soft('btn-pause', L.pausing || !((running && !L.finishing) || (L.state === 'paused' && !L.busy)));
    pause.textContent = L.state === 'paused' ? 'Resume' : 'Pause';
    $('btn-start').textContent = L.state === 'paused' ? 'Resume training' : 'Start training';
    stepStates();
  }
  // Each of the twelve steps is "ready" or "done". Results that come with the example model say "recorded".
  function stepStates() {
    const r = L.results, rec = L.recorded && L.path === 'example';
    const done = [!!L.model, !!L.text, !!L.text, !!L.model, !!L.model, !!L.speed, L.step > 0, !!r.eval, !!r.fineTune, !!r.quant, !!r.file, !!r.generated];
    const recorded = [false, false, false, false, rec, false, rec, !!(r.eval && r.eval.recorded), !!(r.fineTune && r.fineTune.recorded), !!(r.quant && r.quant.recorded), false, false];
    for (let i = 0; i < 12; i++) {
      const t = $('ls' + (i + 1) + '-state'); if (!t) continue;
      t.textContent = !done[i] ? 'ready' : recorded[i] ? 'recorded' : 'done';
      t.dataset.kind = done[i] && !recorded[i] ? 'live' : 'recorded';
    }
  }

  // ---------------------------------------------------------------- engine events
  function onProgress(e) { if (e.fineTune) { say($('ft-note'), 'Step ' + e.done + ' of ' + e.of + ' on the second text. Loss ' + fmt.loss(e.loss) + '.'); return; } L.progress = e; L.step = e.step; renderRun(); }
  function onTrainPoint(e) { L.history.train.steps.push(e.step); L.history.train.loss.push(e.loss); drawChart(false); }
  function onHeldOut(e) {
    const h = L.history.heldOut, n = h.steps.length;
    if (n && h.steps[n - 1] === e.step) h.loss[n - 1] = e.loss; else { h.steps.push(e.step); h.loss.push(e.loss); }
    if (L.startLoss === null && e.step === 0) L.startLoss = e.loss;
    drawChart(e.full || n === 0); renderStatus();
  }
  function onCheckpoint(e) { L.ckpt = { step: e.step, weights: e.weights }; if (L.state !== 'running') L.step = e.step; renderRun(); }

  // ---------------------------------------------------------------- actions
  function adoptText(t) { L.text = t; L.private = L.private || !!t.private; renderText(); renderSize(); }
  function adoptModel(r, keepHistory) {
    L.model = { params: r.params, cfg: r.cfg, perTensor: r.perTensor || (L.model && L.model.params === r.params ? L.model.perTensor : null), itos: r.itos };
    L.step = r.step || 0; L.private = !!r.private;
    if (r.weights) L.ckpt = { step: L.step, weights: r.weights };
    if (r.baselines) L.baselines = r.baselines;
    if (!keepHistory) { L.history = blankHistory(); L.samples = []; L.results = {}; L.progress = null; L.startLoss = null; L.runSeconds = null; }
    L.recorded = false;
  }
  async function chooseText(id) {
    say($('text-note'), '');
    try { adoptText(await R.call('setText', { textId: id })); if (L.model) L.baselines = await R.call('baselines', {}); drawChart(true); }
    catch (e) { say($('text-note'), message(e), 'error'); }
    render();
  }
  async function useOwn(text, name) {
    if (typeof text !== 'string' || text.length === 0) { say($('text-note'), 'There is no text in the box yet. Type or paste at least 2,000 characters.', 'error'); return false; }
    if (text.length > MFS.E.LIMITS.pasteUnits) { say($('text-note'), 'This text is too long. The lab accepts up to 2,000,000 characters.', 'error'); return false; }
    L.private = true;
    try {
      adoptText(await R.call('setText', { text: text }));
      L.ownText = text;
      say($('text-note'), (name ? 'Read the file. ' : '') + 'Using your text: ' + fmt.int(L.text.chars) + ' characters after cleaning. It stays in this page.', 'good');
      if (L.model) L.baselines = await R.call('baselines', {});
      drawChart(true); render(); return true;
    } catch (e) { say($('text-note'), message(e), 'error'); render(); return false; }
  }
  async function readFile(file, kind) { // size is checked before anything is read
    const note = kind === 'model' ? $('load-note') : $('text-note');
    if (!file) return null;
    if (file.size > MFS.E.LIMITS.fileBytes) { say(note, kind === 'model' ? 'This file is larger than 8 MB, which is the most a model file may be. The current model is unchanged.' : 'This file is larger than 8 MB. The lab reads text files up to 8 MB.', 'error'); return null; }
    let text;
    try { text = await file.text(); } catch (e) { say(note, 'The file could not be read.', 'error'); return null; }
    if (kind === 'text' && MFS.E.looksBinary(text)) { say(note, 'This does not look like plain text. Choose a .txt file, or paste the text itself.', 'error'); return null; }
    return text;
  }
  async function createModel(cfg, seedField) {
    say($('create-note'), ''); say($('train-note'), '');
    let seed;
    try { seed = seedField === undefined ? readNumber('m-seed', 'The seed', 0, 4294967295, true) : seedField; } catch (e) { say($('create-note'), message(e), 'error'); say($('train-note'), message(e), 'error'); return false; }
    const wasBusy = L.busy; L.busy = true; updateControls();
    try {
      const r = await R.call('createModel', { cfg: cfg, seed: seed });
      adoptModel(r, false); L.seed = seed; L.path = L.path === 'one' ? 'one' : 'full'; L.state = 'none'; L.note = '';
      MFS.clear($('noise-out')); $('noise-cap').textContent = ''; for (const k in gens) gens[k].reset();
      let made = 'Created a model with ' + fmt.int(r.params) + ' random weights.';
      if (L.path !== 'one') {   // measure a few steps now, so the time a run will take is known before it starts
        try {
          const b = await R.call('bench', { steps: 4 }), planned = Number($('h-steps').value);
          L.speed = { stepsPerSec: b.stepsPerSec, tokensPerSec: b.tokensPerSec, genTokensPerSec: b.genTokensPerSec, batch: b.batch, ctx: b.ctx, source: 'bench' };
          if (planned >= 1 && planned <= 100000) made += ' On this device, ' + fmt.int(planned) + ' training steps of it will take about ' + fmt.seconds(planned / b.stepsPerSec) + '.';
          renderBench();
        } catch (e) { /* the run itself will measure the speed */ }
      }
      say($('create-note'), made, 'good');
      L.busy = wasBusy; renderAll(); return true;
    } catch (e) { L.busy = wasBusy; say($('create-note'), message(e), 'error'); render(); return false; }
  }
  async function startRun(steps, fromOne) {
    say($('train-note'), '');
    let hyper;
    try { hyper = readHyper(); } catch (e) { say($('train-note'), message(e), 'error'); return; }
    if (!L.model || !L.text) { say($('train-note'), 'Choose a text and create a model first.', 'error'); return; }
    L.hyper = hyper;
    if (steps === undefined) steps = Math.max(1, hyper.steps - L.step);
    if (!fromOne) clickAt = performance.now();
    L.runSeconds = null; L.finishing = false; L.note = ''; L.progress = null;
    if (L.text.textId === 'custom') L.private = true;
    setState('running');
    let r;
    try { r = await R.call('train', { steps: steps, hyper: hyper, evalEvery: 100, sampleEveryMs: 4000, sampleLen: 48, temperature: 0.8 }, function (e) { if (e.type === 'sample') addSample(e); }); }
    catch (e) { say($('train-note'), message(e), 'error'); setState(L.step > 0 ? 'paused' : 'none'); return; }
    L.step = r.step; L.hyper.batch = hyper.batch; L.lastRun = { losses: r.losses, reason: r.reason, done: r.done };
    if (r.stepsPerSec) L.speed = { stepsPerSec: r.stepsPerSec, batch: hyper.batch, ctx: L.model.cfg.ctx, source: 'run' };
    if (r.reason === 'diverged') { drawChart(true); setState('diverged'); return; }
    if (r.reason === 'paused') { drawChart(true); setState('paused'); return; }
    L.finishing = true; render();
    try { L.results.eval = await R.call('evaluate', {}); L.baselines = L.results.eval.baselines; } catch (e) { say($('train-note'), message(e), 'error'); }
    L.finishing = false; L.runSeconds = (performance.now() - clickAt) / 1000;
    renderEval(); drawChart(true);
    setState('complete');
    $('run-announce').textContent = 'Training finished after ' + fmt.int(L.step) + ' steps.';
  }
  async function oneButton() {
    if (L.state === 'running' || L.busy) return;
    clickAt = performance.now(); L.path = 'one';
    $('t-synth').checked = true; $('own-box').hidden = true; $('p-small').checked = true; writeCfg(PRESETS.small);
    $('h-lr').value = '0.006'; $('h-batch').value = '8'; $('h-steps').value = '1200'; $('m-seed').value = '1337';
    L.busy = true; updateControls();
    try { adoptText(await R.call('setText', { textId: 'synth' })); } catch (e) { L.busy = false; say($('lab-note'), message(e), 'error'); render(); return; }
    L.private = false;
    const ok = await createModel(PRESETS.small, 1337);
    L.busy = false;
    if (!ok) { render(); return; }
    await startRun(1200, true);
  }
  async function pauseOrResume() {
    if (L.state === 'running') { L.pausing = true; updateControls(); try { await R.call('pause', {}); } catch (e) { /* the run's own reply reports the state */ } L.pausing = false; updateControls(); }
    else if (L.state === 'paused') startRun();
  }
  async function singleStep() {
    say($('train-note'), '');
    let hyper; try { hyper = readHyper(); } catch (e) { say($('train-note'), message(e), 'error'); return; }
    L.busy = true; updateControls();
    try {
      await R.call('setHyper', { hyper: hyper }); L.hyper = hyper;
      const r = await R.call('step', {});
      L.step = r.step; L.ckpt = { step: r.step, weights: r.weights }; L.recorded = false; if (L.path === 'example') L.path = 'full';
      L.results.step = { step: r.step, lossBefore: r.lossBefore, lossAfter: r.lossAfter, lr: r.lr, recorded: false };
      $('step-result').textContent = 'Step ' + fmt.int(r.step) + ': the loss on this batch of ' + fmt.int(r.batch * r.ctx) + ' characters was ' + fmt.fixed(r.lossBefore, 4) + ' before the adjustment and ' + fmt.fixed(r.lossAfter, 4) + ' after it.';
      if (L.state === 'none') L.state = 'paused';
    } catch (e) { if (e && e.code === 'diverged') L.state = 'diverged'; else say($('train-note'), message(e), 'error'); }
    L.busy = false; render();
  }
  // Runs one training-class job with the controls locked. Returns the reply, or null after showing the error.
  async function job(type, payload, noteId, working, onEvent) {
    const note = $(noteId);
    L.busy = true; updateControls(); say(note, working);
    try { const r = await R.call(type, payload || {}, onEvent); say(note, ''); return r; }
    catch (e) { say(note, e && e.code === 'non-finite' ? NOTES.nonFinite : message(e), 'error'); return null; }
    finally { L.busy = false; render(); }
  }
  async function evaluate() {
    const r = await job('evaluate', {}, 'eval-note', 'Measuring. This reads all of the unseen text, then writes 1,200 characters to count real words.');
    if (!r) return;
    L.results.eval = r; L.baselines = r.baselines; renderEval(); drawChart(true); story();
  }
  async function bench() {
    const r = await job('bench', { steps: 20 }, 'bench-note', 'Timing 20 training steps.');
    if (!r) return;
    L.speed = { stepsPerSec: r.stepsPerSec, tokensPerSec: r.tokensPerSec, genTokensPerSec: r.genTokensPerSec, batch: r.batch, ctx: r.ctx, source: 'bench' };
    renderBench(); story();
  }
  function renderBench() {
    const s = L.speed; if (!s) { $('bench-line').textContent = ''; return; }
    let t = fmt.rate(s.stepsPerSec) + ' steps each second on this device';
    if (s.tokensPerSec) t += ': ' + fmt.int(s.tokensPerSec) + ' characters of training text each second';
    if (s.genTokensPerSec) t += '. When writing, about ' + fmt.int(s.genTokensPerSec) + ' characters each second';
    t += '. At this speed the planned ' + fmt.int(L.hyper.steps) + ' steps take about ' + fmt.seconds(L.hyper.steps / s.stepsPerSec) + '.';
    $('bench-line').textContent = t;
  }
  async function quant() {
    const r = await job('quantize', {}, 'quant-note', 'Rounding a copy of the weights and scoring it.');
    if (!r) return;
    L.results.quant = r; renderQuant(); story();
  }
  async function fineTune() {
    const id = $('ft-text').value, note = $('ft-note');
    L.busy = true; updateControls(); say(note, 'Reading the second text.');
    try {
      let reply;
      if (id === 'own') {
        const text = L.ownText !== null ? L.ownText : $('own-text').value;
        if (!text) throw new Error('There is no text of your own yet. Put one in the box in step 2 first.');
        if (text.length > MFS.E.LIMITS.pasteUnits) throw new Error('This text is too long. The lab accepts up to 2,000,000 characters.');
        L.private = true;
        reply = await R.call('setText', { text: text, forModel: true });
      } else reply = await R.call('setText', { textId: id, forModel: true });
      const before = L.step;
      const r = await R.call('fineTune', { steps: 300, lr: 0.002 });
      L.step = r.step; L.private = L.private || !!r.private; L.recorded = false; if (L.path === 'example') L.path = 'full';
      if (r.reason === 'diverged') { L.state = 'diverged'; say(note, NOTES.diverged, 'error'); }
      else {
        r.recorded = false; r.steps = r.done; L.results.fineTune = r; L.results.eval = null; L.results.quant = null;
        say(note, 'Done: steps ' + fmt.int(before + 1) + ' to ' + fmt.int(r.step) + ' used the second text.' + (reply.unknown.total ? ' ' + fmt.int(reply.unknown.total) + ' of its characters were new to this model and became the unknown token.' : ''), 'good');
        renderFt(); renderEval(); renderQuant(); drawChart(true);
      }
    } catch (e) { say(note, message(e), 'error'); }
    L.busy = false; render();
  }

  // ---------------------------------------------------------------- stage 11: the file
  function provenance() {
    const t = L.text, p = { madeBy: 'lab', engine: 'js', textId: t.textId, textTitle: t.textId === 'custom' ? 'Your own text' : t.title, textChars: t.chars, textHash: t.hash,
      seed: L.seed, steps: L.ckpt.step, batch: L.hyper.batch, peakLr: L.hyper.peakLr, created: new Date().toISOString().slice(0, 19) + 'Z' };
    const ev = L.results.eval; if (ev && ev.step === L.ckpt.step && !ev.recorded) p.heldOutLoss = ev.heldOut;
    return p;
  }
  function fileObject(encoding) {
    if (!L.model || !L.ckpt) throw new Error('There is no model to save yet.');
    return MFS.E.toFile(L.model.cfg, L.model.itos, L.ckpt.weights, encoding, provenance());
  }
  function fileJson() { const json = JSON.stringify(fileObject($('save-enc').value === 'q8' ? 'q8' : 'f32')); L.results.file = true; stepStates(); return json; }
  function fileName() { return 'model-' + (L.model ? L.model.params : 0) + '-step' + (L.ckpt ? L.ckpt.step : 0) + ($('save-enc').value === 'q8' ? '-8bit' : '') + '.json'; }
  function inspect() {
    let json; try { json = fileJson(); } catch (e) { say($('save-note'), message(e), 'error'); return; }
    const v = MFS.E.validateFile(json), body = MFS.clear($('inspect-table').tBodies[0]);
    if (!v.ok) { say($('save-note'), v.error, 'error'); return; }
    const f = JSON.parse(json);
    row(body, 'Format and version', f.format + ', version ' + f.version);
    row(body, 'Size of the file', fmt.int(json.length) + ' characters');
    row(body, 'Model settings', 'vocabulary ' + v.cfg.vocab + ', context ' + v.cfg.ctx + ', width ' + v.cfg.width + ', heads ' + v.cfg.heads + ', layers ' + v.cfg.layers);
    row(body, 'Vocabulary', v.itos.length + ' tokens, starting: ' + v.itos.slice(1, 9).map(shown).join(' '));
    row(body, 'Weights', fmt.int(v.flat.length) + ' numbers in ' + f.tensors.length + ' named tables, stored as ' + (v.encoding === 'q8' ? '8-bit codes' : '32-bit numbers'));
    row(body, 'First table', f.tensors[0].name + ', ' + f.tensors[0].shape.join(' by ') + ', begins ' + Array.from(v.flat.subarray(0, 3)).map(function (x) { return x.toFixed(4); }).join(', '));
    const p = v.provenance;
    row(body, 'Where it came from', 'made by the ' + p.madeBy + ' on ' + (p.textTitle || 'an unnamed text') + ', ' + fmt.int(p.steps || 0) + ' steps, seed ' + p.seed);
    row(body, 'What is not in it', 'No code. A model file holds only numbers and labels, and this lab checks every one before it loads a file.');
    story();
  }
  async function loadModelText(text, size) {
    const note = $('load-note');
    L.busy = true; updateControls(); say(note, 'Checking the file.');
    try {
      const r = await R.call('loadModel', { file: text, size: size });
      adoptModel(r, false); L.seed = r.seed; L.path = 'full'; L.private = true;
      L.state = r.step > 0 ? 'complete' : 'none';
      if (r.batchLowered) $('h-batch').value = String(r.batch);
      L.hyper.batch = r.batch;
      const m = MFS.E.createModel(r.cfg, 0, { blank: true });
      L.model.perTensor = m.names.map(function (k) { return { name: k, shape: m.shape[k], count: m.p[k].length }; });
      for (const k in gens) gens[k].reset();
      say(note, 'Loaded a model with ' + fmt.int(r.params) + ' weights, trained for ' + fmt.int(r.step) + ' steps.' + (r.unknown.total ? ' ' + fmt.int(r.unknown.total) + ' characters of the current text are outside its vocabulary.' : '') + (r.batchLowered ? ' Its context is long, so the batch size was lowered to ' + r.batch + '.' : ''), 'good');
      renderAll();
    } catch (e) { say(note, message(e) + ' The current model is unchanged.', 'error'); }
    L.busy = false; render();
  }
  // Loads the shipped example model and its recorded run. This is how the lab opens.
  async function loadExample(note, kind) {
    const ex = MFS.data.example;
    const r = await R.call('restore', { file: ex.model, step: ex.model.provenance.steps, textId: ex.textId, hyper: ex.hyper, seed: ex.seed, fromSeed: true });
    L.text = r.text; L.private = false; L.recorded = true; L.path = 'example'; L.seed = ex.seed;
    L.model = { params: r.params, cfg: r.cfg, perTensor: r.perTensor, itos: r.itos };
    L.step = r.step; L.baselines = ex.history.baselines;
    L.history = { train: { steps: ex.history.train.steps.slice(), loss: ex.history.train.loss.slice() }, heldOut: { steps: ex.history.heldOut.steps.slice(), loss: ex.history.heldOut.loss.slice() } };
    L.samples = ex.samples.map(function (s) { return { step: s.step, text: Array.from(s.text).slice(0, s.promptLen + 48).join(''), probs: s.probs.slice(0, 48), promptLen: s.promptLen }; });
    const f = ex.history.final, x = ex.extras, t = MFS.data.texts;
    L.results = { eval: { step: f.step, heldOut: f.heldOut, train: f.train, baselines: ex.history.baselines, wordShare: f.wordShare, words: f.words, wordShareStart: f.wordShareStart, recorded: true },
      quant: Object.assign({ recorded: true }, x.quant),
      fineTune: Object.assign({ recorded: true, firstTitle: t[x.fineTune.firstId].title, secondTitle: t[x.fineTune.secondId].title }, x.fineTune),
      step: { step: 1, lossBefore: x.firstStep.lossBefore, lossAfter: x.firstStep.lossAfter, recorded: true } };
    L.ckpt = { step: r.step, weights: MFS.E.validateFile(ex.model).flat };
    L.startLoss = ex.history.heldOut.loss[0]; L.progress = null; L.runSeconds = null; L.state = 'complete';
    L.hyper = { peakLr: 0.006, batch: 8, steps: 1200 };
    await R.call('setHyper', { hyper: L.hyper });
    L.note = note || ''; L.noteKind = kind;
    $('t-synth').checked = true; $('own-box').hidden = true;
    $('step-result').textContent = '';
    for (const k in gens) gens[k].reset();
    // step 5 opens on what this model wrote before any training (recorded), so the box is never an empty shell
    const s0 = ex.samples[0], noise = MFS.clear($('noise-out'));
    C.printRow(noise, Array.from(s0.text), s0.probs, s0.promptLen, true);
    $('noise-cap').textContent = 'Recorded: what the example model wrote at step 0, before any training.';
    renderAll();
  }
  // Fills the three prompt boxes with a first piece of writing from the current model, so each opens in a working state.
  L.fillDemos = async function () {
    const model = L.model;
    for (const k of ['run', 'l12', 's12']) {
      if (L.state === 'running' || L.busy || L.model !== model || !model) return;   // the visitor has already started something
      if (gens[k]) await gens[k].run(k === 'run' ? 100 : 0, false);
    }
  };

  // ---------------------------------------------------------------- generators (stage 12, lab step 12, the run panel)
  // Enter in a text box does what the button beside it does.
  function onEnter(id, fn) { $(id).addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); fn(); } }); }
  function makeGen(p, full) {
    const out = $(p + '-out'), note = $(p + '-note'), box = $(p + '-prompt'), cands = full ? $(p + '-cands') : null;
    let stream = 0, busy = false, shownText = '';
    const g = {
      reset: function () { MFS.clear(out); if (cands) MFS.clear(cands); shownText = ''; say(note, ''); },
      // n tokens after the prompt. With append, the text already shown is the prompt and one more token is added.
      run: async function (n, append) {
        if (busy) return;
        say(note, '');
        let temperature = 0.8, topK = 0, prompt = append && shownText ? shownText : box.value;
        try {
          if (MFS.E.countCodePoints(prompt) > 2000) throw new Error(append ? 'The text is now 2,000 characters long, which is the most a prompt may be. Press Generate to start again.' : 'The prompt may be at most 2,000 characters long.');
          if (full) {
            if (!append) n = readNumber(p + '-n', 'Tokens to generate', 1, 2000, true);
            temperature = Number($(p + '-temp').value);
            topK = readNumber(p + '-topk', 'Top-k', 0, L.model ? L.model.cfg.vocab : 256, true);
          }
        } catch (e) { say(note, message(e), 'error'); return; }
        busy = true; if (full) { $(p + '-stop').disabled = false; }
        const fresh = !(append && shownText);
        if (fresh) { MFS.clear(out); shownText = ''; }
        const onEvent = function (e) {
          if (e.type === 'prompt') {
            if (e.replaced) { box.value = e.text; say(note, 'The prompt was empty, so the text\'s usual opening was used.'); }
            if (fresh) { for (const ch of Array.from(e.text)) out.appendChild(C.charSpan(ch, null, true)); shownText = e.text; }
          } else if (e.type === 'token') {
            out.appendChild(C.charSpan(e.text, e.p, true)); shownText += e.text;
            if (cands) drawCands(cands, e);
          }
        };
        try { const r = await R.call('generate', { prompt: prompt, n: n, temperature: temperature, topK: topK, seed: L.seed, stream: ++stream }, onEvent); out.dataset.tokens = String(r.tokens); out.dataset.step = String(r.step); L.results.generated = true; stepStates(); }
        catch (e) { say(note, e && e.code === 'non-finite' ? NOTES.nonFinite : message(e), 'error'); }
        busy = false; if (full) $(p + '-stop').disabled = true;
      }
    };
    return g;
  }
  function drawCands(host, e) {
    MFS.clear(host);
    for (const c of e.top) {
      const fill = el('span', 'bar-fill bar-model'); fill.style.width = (100 * c.pUsed).toFixed(1) + '%';
      const r = el('div', 'cand' + (c.pUsed === 0 ? ' off' : '') + (c.id === e.id ? ' picked' : ''), [el('span', 'tok', c.id === 0 ? 'unknown' : shown(c.text)), el('span', 'bar-track', [fill]), el('span', 'bar-value', (100 * c.p).toFixed(1) + '%')]);
      host.appendChild(r);
    }
    host.dataset.picked = e.text; host.dataset.p = String(e.p);
  }
  // A box that shows what its text becomes: one chip per token, with the token's number.
  const toks = {};
  function makeTok(p) {
    const input = $(p + '-input'), out = $(p + '-out'), note = $(p + '-note');
    const draw = function () {
      if (!L.model) return;
      const stoi = MFS.E.makeStoi(L.model.itos), chars = Array.from(input.value).slice(0, 300);
      MFS.clear(out); let unknown = 0;
      for (const ch of chars) { const id = stoi.get(ch); if (id === undefined) unknown++; out.appendChild(chip(id === undefined ? null : ch, id === undefined ? 0 : id)); }
      out.dataset.ids = chars.map(function (ch) { const id = stoi.get(ch); return id === undefined ? 0 : id; }).join(' ');
      say(note, unknown ? unknown + (unknown === 1 ? ' character is' : ' characters are') + ' not in this model\'s vocabulary. Each becomes the unknown token, number 0.' : '');
    };
    input.addEventListener('input', draw);
    toks[p] = draw;
    return draw;
  }
  L.makeGen = makeGen; L.makeTok = makeTok; L.onEnter = onEnter; L.sampleRow = sampleRow; L.render = function () { render(); };

  // ---------------------------------------------------------------- snapshot (never free text, never anything made from the visitor's text)
  function thinLine(line, upTo, max) {
    const xs = [], ys = [];
    for (let i = 0; i < line.steps.length; i++) if (line.steps[i] <= upTo) { xs.push(line.steps[i]); ys.push(line.loss[i]); }
    if (xs.length <= max) return { steps: xs, loss: ys };
    const ox = [], oy = [], k = (xs.length - 1) / (max - 1);
    for (let i = 0; i < max; i++) { const j = Math.round(i * k); ox.push(xs[j]); oy.push(ys[j]); }
    return { steps: ox, loss: oy };
  }
  function serialize() {
    const cfg = L.model ? { ctx: L.model.cfg.ctx, width: L.model.cfg.width, heads: L.model.cfg.heads, layers: L.model.cfg.layers } : null;
    const hyper = { peakLr: L.hyper.peakLr, batch: L.hyper.batch, steps: L.hyper.steps };
    if (L.private || !L.text || !BUILTIN[L.text.textId]) return { private: true, cfg: cfg, seed: L.seed, hyper: hyper };
    if (L.path === 'example' || !L.model || !L.ckpt) return { private: false, path: 'example', cfg: cfg, seed: L.seed, hyper: hyper };
    const upTo = L.ckpt.step, ev = L.results.eval;
    const out = { private: false, path: L.path, textId: L.text.textId, cfg: cfg, seed: L.seed, hyper: hyper, runState: L.state, step: upTo,
      history: { train: thinLine(L.history.train, upTo, 600), heldOut: thinLine(L.history.heldOut, upTo, 600) },
      samples: L.samples.filter(function (s) { return s.step <= upTo; }).slice(-40), baselines: L.baselines, startLoss: L.startLoss,
      results: { eval: ev && !ev.recorded && ev.step === upTo ? { step: ev.step, heldOut: ev.heldOut, train: ev.train, baselines: ev.baselines, wordShare: ev.wordShare, words: ev.words, wordShareStart: ev.wordShareStart } : null } };
    const file = MFS.E.toFile(L.model.cfg, L.model.itos, L.ckpt.weights, 'f32', { madeBy: 'lab', engine: 'js', textId: L.text.textId, seed: L.seed, steps: upTo });
    let size = 0; for (const t of file.tensors) size += t.data.length;
    if (size <= 1500000) out.model = file;
    return out;
  }
  // Everything in a snapshot is untrusted: own properties only, types checked, the model through the validator.
  const has = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); };
  const fin = function (x) { return typeof x === 'number' && isFinite(x); };
  function goodLine(l) { return l && typeof l === 'object' && Array.isArray(l.steps) && Array.isArray(l.loss) && l.steps.length === l.loss.length && l.steps.length <= 600 && l.steps.every(fin) && l.loss.every(fin); }
  async function restore(saved) {
    const s = saved && typeof saved === 'object' && has(saved, 'lab') ? saved.lab : null;
    if (!s || typeof s !== 'object') return false;
    if (s.private === true) { await loadExample(NOTES.cleared, 'warn'); return true; }
    if (!has(s, 'model') || !s.model || !has(BUILTIN, String(s.textId)) || !Number.isInteger(s.step) || s.step < 0) return false;
    const v = MFS.E.validateFile(s.model);
    if (!v.ok || !goodLine(s.history && s.history.train) || !goodLine(s.history && s.history.heldOut)) return false;
    const hy = s.hyper || {}, hyper = { peakLr: fin(hy.peakLr) && hy.peakLr >= 0.00001 && hy.peakLr <= 0.1 ? hy.peakLr : 0.006, batch: [4, 8, 16].indexOf(hy.batch) !== -1 ? hy.batch : 8, steps: Number.isInteger(hy.steps) && hy.steps >= 1 && hy.steps <= 100000 ? hy.steps : 1200 };
    const seed = Number.isInteger(s.seed) && s.seed >= 0 && s.seed <= 4294967295 ? s.seed : 1337;
    const r = await R.call('restore', { file: s.model, step: s.step, textId: s.textId, hyper: hyper, seed: seed, fromSeed: true });
    L.text = r.text; L.private = false; L.recorded = false; L.path = s.path === 'one' ? 'one' : 'full'; L.seed = seed; L.hyper = hyper;
    L.model = { params: r.params, cfg: r.cfg, perTensor: r.perTensor, itos: r.itos };
    L.step = r.step; L.baselines = r.baselines; L.ckpt = { step: r.step, weights: v.flat };
    L.history = { train: { steps: s.history.train.steps.slice(), loss: s.history.train.loss.slice() }, heldOut: { steps: s.history.heldOut.steps.slice(), loss: s.history.heldOut.loss.slice() } };
    L.samples = [];
    if (Array.isArray(s.samples)) for (const x of s.samples.slice(0, 40)) {
      if (x && typeof x.text === 'string' && x.text.length <= 400 && Number.isInteger(x.step) && Number.isInteger(x.promptLen) && Array.isArray(x.probs) && x.probs.length <= 400 && x.probs.every(fin))
        L.samples.push({ step: x.step, text: x.text, probs: x.probs.slice(), promptLen: x.promptLen });
    }
    L.results = {}; L.startLoss = fin(s.startLoss) ? s.startLoss : null; L.progress = null; L.runSeconds = null;
    const e = s.results && s.results.eval;
    if (e && typeof e === 'object' && e.step === r.step && fin(e.heldOut) && fin(e.train) && e.baselines && fin(e.baselines.uniform) && fin(e.baselines.unigram) && fin(e.baselines.bigram) && (e.wordShare === null || fin(e.wordShare)))
      L.results.eval = { step: e.step, heldOut: e.heldOut, train: e.train, baselines: { uniform: e.baselines.uniform, unigram: e.baselines.unigram, bigram: e.baselines.bigram }, wordShare: e.wordShare, words: fin(e.words) ? e.words : 0, wordShareStart: fin(e.wordShareStart) ? e.wordShareStart : null };
    L.state = s.runState === 'complete' ? 'complete' : (r.step > 0 ? 'paused' : 'none');
    // A run restored at step 0 is simply a fresh model: nothing was reset, so nothing is said.
    L.note = r.step > 0 ? NOTES.restored(r.step) : ''; L.noteKind = r.step > 0 ? 'warn' : undefined;
    $('t-' + s.textId).checked = true; $('own-box').hidden = true;   // the other controls keep the values the visitor left in them
    renderAll();
    return true;
  }

  // ---------------------------------------------------------------- start
  L.oneButton = oneButton;
  L.init = async function (saved) {
    chart = C.loss($('run-chart')); chartText = C.lossText($('run-chart-text'), $('run-chart-rows'));
    $('btn-one').disabled = false; $('btn-pause').disabled = false;   // the page ships them disabled, for readers without scripts
    L.history = blankHistory();
    R.on('progress', onProgress); R.on('trainPoint', onTrainPoint); R.on('heldOut', onHeldOut); R.on('checkpoint', onCheckpoint);
    R.on('workerLost', function () { L.busy = false; L.finishing = false; loadExample(NOTES.workerLost, 'error'); });

    const live = function (fn) { return function () { if (this.getAttribute('aria-disabled') !== 'true') fn(); }; };
    // A press that lands while the page is still measuring this device at start-up is kept, not lost.
    $('btn-one').addEventListener('click', function () { if (this.getAttribute('aria-disabled') !== 'true') oneButton(); else if (L.starting) { L.queued = true; say($('lab-note'), 'Starting in a moment.'); } });
    $('btn-pause').addEventListener('click', live(pauseOrResume));
    for (const id of ['synth', 'aesop', 'shakespeare']) $('t-' + id).addEventListener('change', function () { $('own-box').hidden = true; chooseText(id); });
    $('t-own').addEventListener('change', function () { $('own-box').hidden = false; $('own-text').focus(); });
    $('btn-use-own').addEventListener('click', function () { useOwn($('own-text').value); });
    $('own-file').addEventListener('change', async function () { const t = await readFile(this.files[0], 'text'); if (t !== null) useOwn(t, true); });
    const drop = function (zone, handler) {
      zone.addEventListener('dragover', function (e) { e.preventDefault(); zone.classList.add('over'); });
      zone.addEventListener('dragleave', function () { zone.classList.remove('over'); });
      zone.addEventListener('drop', function (e) { e.preventDefault(); zone.classList.remove('over'); if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) handler(e.dataTransfer.files[0]); });
    };
    drop($('own-drop'), async function (file) { if (L.state === 'running' || L.busy) return; const t = await readFile(file, 'text'); if (t !== null) useOwn(t, true); });
    drop($('model-drop'), async function (file) { if (L.state === 'running' || L.busy) return; const t = await readFile(file, 'model'); if (t !== null) loadModelText(t, file.size); });
    $('model-file').addEventListener('change', async function () { const f = this.files[0], t = await readFile(f, 'model'); if (t !== null) loadModelText(t, f.size); this.value = ''; });

    for (const k of ['small', 'medium', 'large']) $('p-' + k).addEventListener('change', function () { writeCfg(PRESETS[k]); $('h-lr').value = String(PRESETS[k].peakLr); renderSize(); updateControls(); });
    $('p-custom').addEventListener('change', function () { updateControls(); });
    for (const id of ['m-width', 'm-layers', 'm-heads', 'm-ctx']) $(id).addEventListener('change', renderSize);
    $('btn-create').addEventListener('click', function () { L.path = 'full'; createModel(readCfg()); });
    $('btn-reset').addEventListener('click', function () { if (L.model) { L.path = 'full'; createModel({ width: L.model.cfg.width, layers: L.model.cfg.layers, heads: L.model.cfg.heads, ctx: L.model.cfg.ctx }); } });
    const noise = { busy: false };
    $('btn-noise').addEventListener('click', async function () {
      if (noise.busy) return; noise.busy = true;
      const out = MFS.clear($('noise-out'));
      try {
        await R.call('generate', { prompt: L.text ? L.text.prompt : '', n: 60, temperature: 1, topK: 0, seed: L.seed, stream: 99 }, function (e) { if (e.type === 'prompt') for (const ch of Array.from(e.text)) out.appendChild(C.charSpan(ch, null, true)); else if (e.type === 'token') out.appendChild(C.charSpan(e.text, e.p, true)); });
        out.dataset.step = String(L.step);
        $('noise-cap').textContent = 'Live: written just now by the current model, after ' + fmt.int(L.step) + ' training steps.';
      }
      catch (e) { say($('create-note'), e && e.code === 'non-finite' ? NOTES.nonFinite : message(e), 'error'); }
      noise.busy = false;
    });
    $('btn-bench').addEventListener('click', bench);
    $('btn-step').addEventListener('click', singleStep);
    $('btn-start').addEventListener('click', live(function () { startRun(); }));
    $('btn-more').addEventListener('click', function () { startRun(300); });
    $('btn-eval').addEventListener('click', evaluate);
    $('btn-finetune').addEventListener('click', fineTune);
    $('btn-quant').addEventListener('click', quant);
    $('btn-inspect').addEventListener('click', inspect);
    $('btn-example').addEventListener('click', function () { loadExample('', undefined); });
    MFS.save.offer($('btn-save-model'), { filename: fileName, getData: fileJson, type: 'application/json', note: $('save-note') });
    MFS.copy($('btn-copy-model'), fileJson, $('model-copy-box'), $('save-note'));

    gens.run = makeGen('run', false); gens.l12 = makeGen('l12', true);
    // No <form> and no submit anywhere: a sandboxed frame without allow-forms blocks submission before any event.
    $('run-go').addEventListener('click', function () { gens.run.run(100, false); });
    onEnter('run-prompt', function () { gens.run.run(100, false); });
    $('l12-go').addEventListener('click', function () { gens.l12.run(0, false); });
    onEnter('l12-prompt', function () { gens.l12.run(0, false); });
    $('l12-one').addEventListener('click', function () { gens.l12.run(1, true); });
    $('l12-stop').addEventListener('click', function () { R.call('stop', {}).catch(function () {}); });
    $('l12-temp').addEventListener('input', function () { $('l12-temp-out').textContent = Number(this.value).toFixed(2); });
    onEnter('l4-input', function () {});   // the token view follows every keystroke already
    makeTok('l4');
    $('l12-temp-out').textContent = Number($('l12-temp').value).toFixed(2);
    $('own-box').hidden = !$('t-own').checked;

    let restored = false;
    try { restored = await restore(saved); } catch (e) { restored = false; }
    if (!restored) await loadExample('', undefined);
    MFS.state.register('lab', serialize);
    renderBench();
  };
  // Start-up only: measure this device once, then run the one button if it was pressed meanwhile.
  L.measure = async function () {
    L.starting = true;
    try { await bench(); } finally { L.starting = false; }
    if (L.queued) { L.queued = false; say($('lab-note'), ''); oneButton(); }
  };
  L.gens = gens;
})(typeof self !== 'undefined' ? self : globalThis);
