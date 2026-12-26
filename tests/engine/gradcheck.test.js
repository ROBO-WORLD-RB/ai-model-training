// Analytic gradients against central finite differences, in double precision, on every parameter tensor.
'use strict';
const test = require('node:test'), assert = require('node:assert');
const { engineFactory } = require('./_load.js');

test('gradients match finite differences for every tensor', () => {
  const E = engineFactory(Float64Array);
  const cfg = { vocab: 11, ctx: 6, width: 8, heads: 2, layers: 2, mlp: 4 };
  const m = E.createModel(cfg, 7, { randomAll: true });
  const B = 3, T = 5, rand = E.mulberry32(99), idx = new Int32Array(B * T), tgt = new Int32Array(B * T);
  for (let i = 0; i < B * T; i++) { idx[i] = Math.floor(rand() * cfg.vocab); tgt[i] = Math.floor(rand() * cfg.vocab); }
  E.forward(m, idx, B, T, tgt); E.backward(m, idx, B, T, tgt);
  const analytic = {}; for (const k of m.names) analytic[k] = Float64Array.from(m.g[k]);
  let worst = 0, bad = 0, checked = 0;
  for (const k of m.names) {
    const p = m.p[k]; let sd = 0, sa = 0, sn = 0;
    for (let i = 0; i < p.length; i++) {
      const old = p[i], h = 1e-5;
      p[i] = old + h; const lp = E.forward(m, idx, B, T, tgt);
      p[i] = old - h; const lm = E.forward(m, idx, B, T, tgt);
      p[i] = old;
      const num = (lp - lm) / (2 * h), a = analytic[k][i], d = Math.abs(a - num);
      sd += d * d; sa += a * a; sn += num * num; checked++;
      if (d > 1e-7 && d / (Math.abs(a) + Math.abs(num)) > 1e-4) bad++;
    }
    const rel = Math.sqrt(sd) / Math.max(1e-30, Math.sqrt(sa) + Math.sqrt(sn));
    assert.ok(rel <= 1e-4, k + ': tensor-level relative error ' + rel);
    assert.ok(Math.sqrt(sa) > 0, k + ' has a non-zero gradient');
    worst = Math.max(worst, rel);
  }
  assert.strictEqual(bad, 0, 'elements outside both tolerances');
  console.log('gradcheck: ' + m.names.length + ' tensors, ' + checked + ' elements, worst tensor-level relative error ' + worst.toExponential(2));
});
