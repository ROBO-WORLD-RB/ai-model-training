// Short texts and edges (R-01, R-11 to R-15).
'use strict';
const test = require('node:test'), assert = require('node:assert');
const { engineFactory, filler } = require('./_load.js');
const E = engineFactory(Float32Array);
const code = fn => { try { fn(); return null; } catch (e) { return e.code; } };

test('a 2,000-character text gives finite losses and baselines', () => {
  for (const [ctx, batch] of [[32, 8], [64, 16], [128, 8]]) {
    const S = E.Session(); const r = S.setText({ text: filler(2000) });
    assert.strictEqual(r.chars, 2000); assert.strictEqual(r.nTrain, 1800); assert.strictEqual(r.nHeld, 200);
    S.createModel({ cfg: { ctx, width: 16, heads: 2, layers: 1 }, seed: 1 });
    S.setHyper({ batch });
    const tr = S.run(S.train({ steps: 3, hyper: { steps: 3 }, sampleEveryMs: 0 }));
    assert.strictEqual(tr.reason, 'complete');
    const ev = S.run(S.evaluate());
    for (const v of [ev.heldOut, ev.train, ev.baselines.uniform, ev.baselines.unigram, ev.baselines.bigram]) assert.ok(Number.isFinite(v), 'ctx ' + ctx + ': ' + JSON.stringify(ev));
    const q = S.run(S.quantize());
    assert.ok(Number.isFinite(q.heldOutQ8));
  }
  const pl = E.evalPlan(200, 8, 32, false);
  assert.deepStrictEqual([pl.nwin, pl.EB, pl.nb], [6, 6, 1]);
});

test('a text under 2,000 characters after cleaning is refused, and so is an oversize one', () => {
  const S = E.Session();
  assert.strictEqual(code(() => S.setText({ text: filler(1999) })), 'too-short');
  assert.strictEqual(code(() => S.setText({ text: 'a\u0000b'.repeat(1000) })), 'not-text');
  assert.strictEqual(code(() => S.setText({ text: 'ab'.repeat(2000001) })), 'too-large');
});

test('the last token of the data can be a target', () => {
  const data = Int32Array.from({ length: 40 }, (_, i) => i), idx = new Int32Array(8), tgt = new Int32Array(8);
  let max = 0; const rand = E.mulberry32(1);
  for (let i = 0; i < 2000; i++) { E.sampleBatch(data, 1, 8, rand, idx, tgt); max = Math.max(max, tgt[7]); }
  assert.strictEqual(max, 39);
});

test('an empty prompt uses the default prompt', () => {
  const S = E.Session(); S.setText({ text: filler(3000) });
  S.createModel({ cfg: { ctx: 16, width: 16, heads: 2, layers: 1 }, seed: 5 });
  const events = []; const r = S.run(S.generate({ prompt: '', n: 5, temperature: 1 }), e => events.push(e));
  assert.strictEqual(events[0].type, 'prompt'); assert.strictEqual(events[0].replaced, true);
  assert.strictEqual(r.prompt, filler(3000).slice(0, 4)); assert.strictEqual(r.tokens, 5);
  assert.strictEqual(events.filter(e => e.type === 'token').length, 5);
});

test('an overflowing model stops generation with non-finite', () => {
  const S = E.Session(); S.setText({ text: filler(3000) });
  S.createModel({ cfg: { ctx: 16, width: 16, heads: 2, layers: 1 }, seed: 5 });
  S.model.p['head.w'].fill(1e30); S.model.p['lnf.g'].fill(1e30);
  for (const o of [{ temperature: 1 }, { temperature: 0 }, { temperature: 1, topK: 3 }])
    assert.strictEqual(code(() => S.run(S.generate(Object.assign({ prompt: 'the', n: 5 }, o)))), 'non-finite');
});

test('a loss that is not finite stops the run with diverged before any update', () => {
  const S = E.Session(); S.setText({ text: filler(3000) });
  S.createModel({ cfg: { ctx: 16, width: 16, heads: 2, layers: 1 }, seed: 5 });
  S.run(S.train({ steps: 2, hyper: { steps: 50 }, sampleEveryMs: 0 }));
  S.model.p['head.w'][3] = NaN;
  const before = Float32Array.from(S.model.p.wte), step = S.model.step;
  const r = S.run(S.train({ steps: 10, hyper: { steps: 50 }, sampleEveryMs: 0 }));
  assert.strictEqual(r.reason, 'diverged'); assert.strictEqual(r.done, 0); assert.strictEqual(S.model.step, step);
  assert.deepStrictEqual(Float32Array.from(S.model.p.wte), before);
  assert.strictEqual(code(() => S.step()), 'diverged');
});

test('top-k ties, k at the edges, and greedy choice', () => {
  const m = E.createModel({ vocab: 6, ctx: 4, width: 8, heads: 2, layers: 1, mlp: 4 }, 1);
  m.p['head.w'].fill(0);
  const picks = k => { const c = [0, 0, 0, 0, 0, 0], rand = E.mulberry32(3); for (let i = 0; i < 3000; i++) c[E.generateStep(m, [1], 1, k, rand).id]++; return c; };
  const k2 = picks(2); assert.ok(k2[0] > 1300 && k2[1] > 1300 && k2[0] + k2[1] === 3000);
  for (const k of [0, 6, 99]) assert.ok(picks(k).every(n => n > 400), 'k=' + k);
  const g = E.generateStep(m, [1], 0, 0, null);
  assert.strictEqual(g.id, 0); assert.strictEqual(g.pUsed, 1); assert.ok(Math.abs(g.p - 1 / 6) < 1e-9);
  const r = E.generateStep(m, [1], 1, 2, E.mulberry32(1));
  assert.ok(Math.abs(r.pUsed - 0.5) < 1e-9); assert.strictEqual(r.top.length, 6);
  assert.strictEqual(r.top[2].pUsed, 0); assert.ok(Math.abs(r.top[2].p - 1 / 6) < 1e-9);
});

test('the largest seed works and gives its own stream', () => {
  const S = E.Session(); S.setText({ text: filler(3000) });
  S.createModel({ cfg: { ctx: 16, width: 16, heads: 2, layers: 1 }, seed: 4294967295 });
  const a = S.run(S.train({ steps: 5, hyper: { steps: 5 }, sampleEveryMs: 0 })).losses;
  assert.ok(a.every(Number.isFinite));
  assert.strictEqual(E.sampleSeed(4294967295, 6000, 7), (4294967295 + 1000003 * 6001 + 7919 * 7) % 4294967296);
  const seen = new Set();
  for (let step = 0; step <= 6000; step++) for (let k = 0; k < 8; k++) seen.add(E.sampleSeed(1337, step, k));
  assert.strictEqual(seen.size, 6001 * 8); assert.ok(!seen.has(1337) && !seen.has(1338));
});

test('out-of-range inputs are refused, not corrected', () => {
  const S = E.Session(); S.setText({ text: filler(3000) });
  const cfg = { ctx: 16, width: 16, heads: 2, layers: 1 };
  for (const bad of [{ ctx: 4 }, { ctx: 129 }, { width: 15 }, { width: 200 }, { width: 18, heads: 4 }, { heads: 3 }, { layers: 0 }, { layers: 7 }, { ctx: 16.5 }, { width: 'wide' }])
    assert.strictEqual(code(() => S.createModel({ cfg: Object.assign({}, cfg, bad), seed: 1 })), 'range', JSON.stringify(bad));
  for (const seed of [-1, 4294967296, 1.5, NaN, '7']) assert.strictEqual(code(() => S.createModel({ cfg, seed })), 'range', 'seed ' + seed);
  S.createModel({ cfg, seed: 1 });
  for (const h of [{ peakLr: 0 }, { peakLr: 0.2 }, { peakLr: NaN }, { steps: 0 }, { steps: 100001 }, { steps: 2.5 }, { batch: 5 }, { batch: 32 }])
    assert.strictEqual(code(() => S.run(S.train({ steps: 1, hyper: h }))), 'range', JSON.stringify(h));
  for (const g of [{ n: 0 }, { n: 2001 }, { temperature: -0.1 }, { temperature: 2.1 }, { topK: -1 }, { topK: 9999 }, { topK: 1.5 }, { prompt: 'x'.repeat(2001) }])
    assert.strictEqual(code(() => S.run(S.generate(Object.assign({ prompt: 'the', n: 3 }, g)))), 'range', JSON.stringify(g));
  assert.strictEqual(code(() => E.Session().createModel({ cfg, seed: 1 })), 'no-text');
});

test('the reported probabilities are the model\'s own', () => {
  const S = E.Session(); S.setText({ text: filler(3000) });
  S.createModel({ cfg: { ctx: 16, width: 16, heads: 2, layers: 1 }, seed: 9 });
  const ev = []; S.run(S.generate({ prompt: 'the ', n: 6, temperature: 0.5, topK: 3 }), e => ev.push(e));
  for (const t of ev.filter(e => e.type === 'token')) {
    assert.strictEqual(t.top.length, 8);
    const used = t.top.reduce((a, c) => a + c.pUsed, 0), kept = t.top.filter(c => c.pUsed > 0).length;
    assert.strictEqual(kept, 3); assert.ok(Math.abs(used - 1) < 1e-9);
    assert.ok(t.top.every((c, i) => i === 0 || c.p <= t.top[i - 1].p + 1e-12));
    assert.ok(t.p > 0 && t.p <= 1 && t.pUsed > 0);
  }
});

test('at the end of a run the last sample is reported before the full evaluation', () => {
  // On a slow device the full evaluation takes a second or more. The wait for a new sample must not include it.
  const S = E.Session(); S.setText({ text: filler(3000) });
  S.createModel({ cfg: { ctx: 16, width: 16, heads: 2, layers: 1 }, seed: 5 });
  const seen = [];
  const r = S.run(S.train({ steps: 6, hyper: { steps: 6 }, sampleEveryMs: 3600000, sampleLen: 8 }), e => { if (e.type === 'sample' || e.type === 'heldOut') seen.push(e.type + '@' + e.step + (e.full ? ':full' : '')); });
  assert.strictEqual(r.reason, 'complete');
  assert.deepStrictEqual(seen, ['heldOut@0', 'sample@0', 'sample@6', 'heldOut@6:full']);
});
