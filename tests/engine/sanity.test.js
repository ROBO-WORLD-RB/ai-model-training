// Two sanity checks: a fresh model scores close to ln(V), and the engine can memorise one batch.
'use strict';
const test = require('node:test'), assert = require('node:assert');
const { engineFactory } = require('./_load.js');
const E = engineFactory(Float32Array);

function batch(cfg, B, T, seed) {
  const rand = E.mulberry32(seed), idx = new Int32Array(B * T), tgt = new Int32Array(B * T);
  for (let i = 0; i < B * T; i++) { idx[i] = Math.floor(rand() * cfg.vocab); tgt[i] = Math.floor(rand() * cfg.vocab); }
  return { idx, tgt };
}

test('a fresh model loses about ln(V)', () => {
  const cfg = { vocab: 66, ctx: 32, width: 32, heads: 4, layers: 2, mlp: 4 };
  for (const seed of [1337, 1, 2]) {
    const m = E.createModel(cfg, seed), b = batch(cfg, 8, 32, seed + 5);
    const loss = E.forward(m, b.idx, 8, 32, b.tgt);
    assert.ok(Math.abs(loss - Math.log(66)) / Math.log(66) < 0.05, 'seed ' + seed + ': ' + loss);
  }
});

test('one batch is memorised below 0.1 within 400 steps', () => {
  const cfg = { vocab: 66, ctx: 32, width: 32, heads: 4, layers: 2, mlp: 4 };
  const m = E.createModel(cfg, 1337), b = batch(cfg, 4, 16, 3);
  let loss = Infinity, steps = 0;
  while (steps < 400 && loss >= 0.1) {
    loss = E.forward(m, b.idx, 4, 16, b.tgt);
    E.backward(m, b.idx, 4, 16, b.tgt);
    E.adamw(m, E.lrAt(steps, 400, 0.006));
    steps++;
  }
  loss = E.forward(m, b.idx, 4, 16, b.tgt);
  console.log('memorise: loss ' + loss.toFixed(4) + ' after ' + steps + ' steps');
  assert.ok(loss < 0.1, 'loss ' + loss + ' after ' + steps + ' steps');
});

test('the schedule has the specified edges', () => {
  const peak = 0.006, S = 1200;
  assert.strictEqual(E.lrAt(0, S, peak), peak / 20);
  assert.strictEqual(E.lrAt(19, S, peak), peak);
  assert.ok(Math.abs(E.lrAt(20, S, peak) - peak) < 1e-15);
  assert.ok(E.lrAt(1199, S, peak) > 0.1 * peak && E.lrAt(1199, S, peak) < 0.1001 * peak);
  assert.ok(Math.abs(E.lrAt(1200, S, peak) - 0.1 * peak) < 1e-15 && Math.abs(E.lrAt(99999, S, peak) - 0.1 * peak) < 1e-15);
  for (const s of [0, 5, 9, 10, 19, 20, 21]) for (const total of [1, 10, 20, 21]) assert.ok(Number.isFinite(E.lrAt(s, total, peak)), 's=' + s + ' S=' + total);
  assert.ok(Math.abs(E.lrAt(20, 10, peak) - 0.1 * peak) < 1e-15);
});

test('clipping equals clip_grad_norm_ and the optimiser keeps running products', () => {
  const cfg = { vocab: 12, ctx: 8, width: 16, heads: 2, layers: 1, mlp: 4 };
  const m = E.createModel(cfg, 3), b = batch(cfg, 2, 8, 9);
  E.forward(m, b.idx, 2, 8, b.tgt); E.backward(m, b.idx, 2, 8, b.tgt);
  const norm = E.gradNorm(m), before = Float32Array.from(m.p['head.w']), g = Float32Array.from(m.g['head.w']);
  E.adamw(m, 0.01);
  assert.strictEqual(m.optSteps, 1); assert.ok(Math.abs(m.p1 - 0.9) < 1e-15 && Math.abs(m.p2 - 0.99) < 1e-15);
  const scale = Math.min(1, 1 / (norm + 1e-6));
  // first AdamW step: m/(1-b1) = g, sqrt(v/(1-b2)) = |g|, so the update is lr * sign(g) for any g well above eps
  let checked = 0;
  for (let i = 0; i < before.length; i++) {
    const gi = g[i] * scale; if (Math.abs(gi) < 1e-5) continue;
    const want = before[i] * (1 - 0.01 * 0.01) - 0.01 * gi / (Math.abs(gi) + 1e-8);
    assert.ok(Math.abs(m.p['head.w'][i] - want) < 2e-6, 'element ' + i); checked++;
  }
  assert.ok(checked > 50);
  E.resetOptimiser(m); assert.strictEqual(m.p1, 1); assert.strictEqual(m.optSteps, 0);
});
