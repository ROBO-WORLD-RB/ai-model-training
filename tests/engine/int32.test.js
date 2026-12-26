// Sizes that arrive as text (form fields, JSON) must become integers and give bit-identical results.
'use strict';
const test = require('node:test'), assert = require('node:assert');
const { engineFactory, filler } = require('./_load.js');

function run(cfg, steps) {
  const E = engineFactory(Float32Array), S = E.Session();
  S.setText({ text: filler(6000) });
  const made = S.createModel({ cfg, seed: 42 });
  const t0 = process.hrtime.bigint();
  const r = S.run(S.train({ steps, hyper: { steps, batch: 8, peakLr: 0.006 }, sampleEveryMs: 0 }));
  return { cfg: made.cfg, losses: r.losses, ms: Number(process.hrtime.bigint() - t0) / 1e6 };
}

test('sizes given as strings behave exactly like numbers', () => {
  const a = run({ ctx: 32, width: 32, heads: 4, layers: 2 }, 12);
  const b = run({ ctx: '32', width: '32', heads: '4', layers: '2' }, 12);
  for (const k of ['vocab', 'ctx', 'width', 'heads', 'layers', 'mlp']) assert.ok(Number.isInteger(b.cfg[k]), k + ' is an integer');
  assert.deepStrictEqual(b.cfg, a.cfg);
  assert.deepStrictEqual(b.losses, a.losses);
  const E = engineFactory(Float32Array);
  const m = E.createModel({ vocab: '20', ctx: '8', width: '16', heads: '2', layers: '1', mlp: '4' }, 1);
  assert.deepStrictEqual(m.cfg, { vocab: 20, ctx: 8, width: 16, heads: 2, layers: 1, mlp: 4 });
});

test('string sizes are as fast as numbers (slow suite only)', { skip: process.env.MFS_SLOW !== '1' }, () => {
  const times = { num: [], str: [] };
  run({ ctx: 32, width: 32, heads: 4, layers: 2 }, 30);
  for (let i = 0; i < 3; i++) {
    times.num.push(run({ ctx: 32, width: 32, heads: 4, layers: 2 }, 120).ms);
    times.str.push(run({ ctx: '32', width: '32', heads: '4', layers: '2' }, 120).ms);
  }
  const med = a => a.slice().sort((x, y) => x - y)[1];
  const ratio = med(times.str) / med(times.num);
  console.log('int32 timing: numbers ' + med(times.num).toFixed(0) + ' ms, strings ' + med(times.str).toFixed(0) + ' ms, ratio ' + ratio.toFixed(3));
  assert.ok(ratio < 1.25 && ratio > 0.75, 'ratio ' + ratio);
});
