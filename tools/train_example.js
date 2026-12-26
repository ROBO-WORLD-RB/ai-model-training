// Trains the shipped example model with the site's own JavaScript engine and records its history.
//
//   node tools/train_example.js                 train 6,000 steps and write site/assets/data/example-model.js
//   node tools/train_example.js --check-prefix  re-train the first 300 steps and compare them with the shipped record;
//                                               also re-score the shipped weights (about 15 seconds)
//   node tools/train_example.js --check         re-train everything and require a byte-identical file (about 3 minutes)
//
// The result is byte-reproducible on the same major version of Node. Math.exp, log, tanh and cos are not
// guaranteed to round identically across JavaScript engines, so the file records the Node version it was made on.
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const engineFactory = require('../site/assets/js/mfs-engine.js');
const OUT = path.join(__dirname, '..', 'site', 'assets', 'data', 'example-model.js');
const CFG = { ctx: 32, width: 32, heads: 4, layers: 2 }, SEED = 1337, STEPS = 6000, MARKS = [0, 50, 150, 400, 1200, 6000];
const HYPER = { steps: STEPS, batch: 8, peakLr: 0.006 };
const r5 = x => Math.round(x * 1e5) / 1e5, r4 = x => Math.round(x * 1e4) / 1e4;

function loadData(file) {
  const ctx = {}; ctx.self = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: file });
  return ctx.MFS.data;
}
function train(upTo, quiet) {
  const E = engineFactory(Float32Array), S = E.Session();
  S.setBuiltins([loadData(path.join(__dirname, '..', 'site', 'assets', 'data', 'text-synth.js')).texts.synth]);
  const text = S.setText({ textId: 'synth' });
  const made = S.createModel({ cfg: CFG, seed: SEED });
  const hist = { train: { steps: [], loss: [] }, heldOut: { steps: [], loss: [] } }, samples = [], wordShare = [];
  const onEvent = e => {
    if (e.type === 'trainPoint') { hist.train.steps.push(e.step); hist.train.loss.push(r5(e.loss)); }
    else if (e.type === 'heldOut') { hist.heldOut.steps.push(e.step); hist.heldOut.loss.push(r5(e.loss)); }
    else if (e.type === 'sample') samples.push({ step: e.step, text: e.text, ids: e.ids, probs: e.probs.map(r4), promptLen: e.promptLen });
  };
  const t0 = Date.now(); let last = null, stepSeconds = 0;
  const measure = () => { const ev = S.run(S.evaluate()); wordShare.push({ step: ev.step, share: ev.wordShare === null ? null : r4(ev.wordShare), words: ev.words }); return ev; };
  last = measure();
  for (const mark of MARKS.filter(s => s > 0 && s < upTo).concat([upTo])) {
    const r = S.run(S.train({ steps: mark - S.model.step, hyper: HYPER, sampleEveryMs: 0, sampleAtSteps: MARKS, sampleLen: 64, temperature: 0.8 }), onEvent);
    stepSeconds += r.seconds;
    last = measure();
    if (!quiet) console.log('step', String(mark).padStart(5), 'unseen-text loss', last.heldOut.toFixed(4), 'real-word share', last.wordShare, ((Date.now() - t0) / 1000).toFixed(1) + ' s');
  }
  return { E, S, text, made, hist, samples, wordShare, last, stepSeconds };
}
// Three more recorded measurements for the story's "On this device" panels. None of them changes the shipped weights.
function extras(run) {
  const E = run.E, texts = loadData(path.join(__dirname, '..', 'site', 'assets', 'data', 'text-synth.js')).texts;
  Object.assign(texts, loadData(path.join(__dirname, '..', 'site', 'assets', 'data', 'text-shakespeare.js')).texts);
  // 1. the very first training step: loss on one batch before and after the adjustment
  const A = E.Session(); A.setBuiltins([texts.synth]); A.setText({ textId: 'synth' }); A.createModel({ cfg: CFG, seed: SEED }); A.setHyper(HYPER);
  const st = A.step();
  const firstStep = { lossBefore: r5(st.lossBefore), lossAfter: r5(st.lossAfter) };
  // 2. the finished model with 8-bit weights
  const file = E.toFile(run.S.model.cfg, run.S.itos, E.flatWeights(run.S.model), 'f32', {});
  const Bq = E.Session(); Bq.setBuiltins([texts.synth, texts.shakespeare]);
  Bq.restore({ file, step: STEPS, textId: 'synth', hyper: HYPER, seed: SEED });
  const q = Bq.run(Bq.quantize());
  const quant = { step: q.step, bytesF32: q.bytesF32, bytesQ8: q.bytesQ8, fileF32: q.fileF32, fileQ8: q.fileQ8, heldOutF32: r5(q.heldOutF32), heldOutQ8: r5(q.heldOutQ8) };
  // 3. 300 more steps on Romeo and Juliet
  Bq.setText({ textId: 'shakespeare', forModel: true });
  const f = Bq.run(Bq.fineTune({ steps: 300, lr: 0.002 }));
  const side = x => ({ lossFirst: r5(x.lossFirst), lossSecond: r5(x.lossSecond), sample: { step: x.sample.step, text: x.sample.text, probs: x.sample.probs.map(r4), promptLen: x.sample.promptLen } });
  const fineTune = { steps: f.done, lr: f.lr, startStep: f.startStep, step: f.step, firstId: 'synth', secondId: 'shakespeare', before: side(f.before), after: side(f.after),
    secondBaselines: { uniform: r5(f.secondBaselines.uniform), unigram: r5(f.secondBaselines.unigram), bigram: r5(f.secondBaselines.bigram) } };
  return { firstStep, quant, fineTune };
}
function build(run) {
  const { E, S, hist, samples, wordShare, last, text } = run;
  // the final heldOut event of the run and the evaluation agree; the chart's endpoint is that value
  const prov = { madeBy: 'tools', engine: 'js', textId: 'synth', textTitle: text.title, textChars: text.chars, textHash: text.hash, seed: SEED,
    steps: S.model.step, batch: HYPER.batch, peakLr: HYPER.peakLr, heldOutLoss: r5(last.heldOut), node: process.versions.node.split('.')[0] };
  const data = { model: E.toFile(S.model.cfg, S.itos, E.flatWeights(S.model), 'f32', prov), cfg: S.model.cfg, seed: SEED, hyper: HYPER, textId: 'synth',
    history: { train: hist.train, heldOut: hist.heldOut,
      baselines: { uniform: r5(last.baselines.uniform), unigram: r5(last.baselines.unigram), bigram: r5(last.baselines.bigram) },
      final: { step: last.step, heldOut: r5(last.heldOut), train: r5(last.train), wordShare: r4(last.wordShare), words: last.words, wordShareStart: r4(last.wordShareStart) } },
    samples, wordShare, extras: extras(run) };
  return '/* Generated by tools/train_example.js with the site\'s own engine. Reproduce: node tools/train_example.js --check */\n' +
    '(function (root) {\n  root.MFS = root.MFS || {};\n  root.MFS.data = root.MFS.data || {};\n  root.MFS.data.example = ' + JSON.stringify(data) + ';\n})(typeof self !== "undefined" ? self : globalThis);\n';
}
function same(a, b, what) { if (a === undefined || JSON.stringify(a) !== JSON.stringify(b)) { console.error('MISMATCH: ' + what + '\n  recorded ' + String(JSON.stringify(b)).slice(0, 300) + '\n  now      ' + String(JSON.stringify(a)).slice(0, 300)); process.exitCode = 1; return false; } return true; }

const mode = process.argv[2] || '';
if (mode === '--check-prefix') {
  const shipped = loadData(OUT).example, run = train(300, true);
  let ok = true;
  for (const s of [100, 200, 300]) ok = same(run.hist.heldOut.loss[run.hist.heldOut.steps.indexOf(s)], shipped.history.heldOut.loss[shipped.history.heldOut.steps.indexOf(s)], 'unseen-text loss at step ' + s) && ok;
  ok = same(run.hist.train.loss.slice(0, 30), shipped.history.train.loss.slice(0, 30), 'training-text loss, steps 10 to 300') && ok;
  for (const s of [0, 50, 150]) ok = same(run.samples.find(x => x.step === s), shipped.samples.find(x => x.step === s), 'sample at step ' + s) && ok;
  const E = engineFactory(Float32Array), S = E.Session();
  S.setBuiltins([loadData(path.join(__dirname, '..', 'site', 'assets', 'data', 'text-synth.js')).texts.synth]);
  S.restore({ file: shipped.model, step: shipped.model.provenance.steps, textId: 'synth', hyper: shipped.hyper, seed: shipped.seed, fromSeed: true });
  const ev = S.run(S.evaluate());
  ok = same(r5(ev.heldOut), shipped.history.final.heldOut, 'unseen-text loss of the shipped weights') && ok;
  ok = same(r5(ev.heldOut), shipped.model.provenance.heldOutLoss, 'the loss recorded inside the model file') && ok;
  ok = same(r4(ev.wordShare), shipped.history.final.wordShare, 'real-word share of the shipped weights') && ok;
  console.log(ok ? 'check-prefix: the first 300 steps, three samples and the shipped weights\' scores all match the record' : 'check-prefix: FAILED');
} else if (mode === '--check') {
  const run = train(STEPS, true), text = build(run);
  if (text === fs.readFileSync(OUT, 'utf8')) console.log('check: re-training gave a byte-identical example-model.js (' + text.length + ' bytes)');
  else { console.error('check: FAILED, the re-trained file differs from the shipped one'); process.exitCode = 1; }
} else {
  const run = train(STEPS, false), text = build(run);
  fs.writeFileSync(OUT, text);
  const f = run.last;
  console.log('wrote', OUT, text.length, 'bytes');
  console.log('example model: ' + run.made.params + ' parameters, ' + STEPS + ' steps in ' + run.stepSeconds.toFixed(1) + ' s of training (' + (STEPS / run.stepSeconds).toFixed(1) + ' steps/s incl. quick evaluations)');
  console.log('unseen-text loss ' + f.heldOut.toFixed(4) + ', training-text loss ' + f.train.toFixed(4) + ', baselines ' + JSON.stringify(f.baselines) + ', real-word share ' + f.wordShare.toFixed(4) + ' over ' + f.words + ' words (start ' + f.wordShareStart + ')');
  for (const s of run.samples) console.log(String(s.step).padStart(5), JSON.stringify(s.text.slice(0, 60)));
  const x = extras(run);
  console.log('first step', JSON.stringify(x.firstStep)); console.log('8-bit', JSON.stringify(x.quant));
  console.log('fine-tune before', x.fineTune.before.lossFirst, x.fineTune.before.lossSecond, JSON.stringify(x.fineTune.before.sample.text));
  console.log('fine-tune after ', x.fineTune.after.lossFirst, x.fineTune.after.lossSecond, JSON.stringify(x.fineTune.after.sample.text), 'pair-counting on second text', x.fineTune.secondBaselines.bigram);
}
