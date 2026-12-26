// Model files: round trips, 8-bit weights, and every refusal of S5.2.
'use strict';
const test = require('node:test'), assert = require('node:assert');
const { engineFactory, filler } = require('./_load.js');
const E = engineFactory(Float32Array);

function session() {
  const S = E.Session(); S.setText({ text: filler(3000) });
  S.createModel({ cfg: { ctx: 8, width: 16, heads: 2, layers: 1 }, seed: 11 });
  S.run(S.train({ steps: 5, hyper: { steps: 5 }, sampleEveryMs: 0 }));
  return S;
}
const S0 = session();
const good = enc => JSON.parse(S0.exportFile({ encoding: enc }).json);
const setF32 = (file, tensor, index, value) => {
  const t = file.tensors[tensor], n = t.shape.reduce((a, b) => a * b, 1), bytes = Buffer.from(t.data, 'base64');
  assert.strictEqual(bytes.length, 4 * n); bytes.writeFloatLE(value, 4 * index); t.data = bytes.toString('base64');
};

// Each entry: [name, a function that damages a good file (or returns a JSON string), the words the message must contain]
const REFUSALS = [
  ['truncated JSON', () => JSON.stringify(good('f32')).slice(0, 5000), 'not a JSON file'],
  ['top level is a list', () => [good('f32')], 'top level is not an object'],
  ['wrong format name', f => { f.format = 'other'; }, 'version 1 model file'],
  ['wrong version', f => { f.version = 2; }, 'version 1 model file'],
  ['vocabulary of 300', f => { f.config.vocab = 300; }, 'vocabulary must have 2 to 256'],
  ['context of 4', f => { f.config.ctx = 4; }, 'context must be 8 to 128'],
  ['width not divisible by heads', f => { f.config.width = 18; f.config.heads = 4; }, 'divide evenly'],
  ['three heads', f => { f.config.heads = 3; }, 'heads must be 1, 2, 4 or 8'],
  ['nine layers', f => { f.config.layers = 9; }, '1 to 6 layers'],
  ['MLP ratio 2', f => { f.config.mlp = 2; }, 'MLP ratio must be 4'],
  ['a size that is not a whole number', f => { f.config.ctx = 8.5; }, 'whole number'],
  ['a size given as text', f => { f.config.width = '16'; }, 'whole number'],
  ['vocabulary list of the wrong length', f => { f.tokenizer.itos.pop(); }, 'exactly'],
  ['first entry is not <unk>', f => { f.tokenizer.itos[0] = 'x'; }, 'must be <unk>'],
  ['a lone surrogate in the vocabulary', f => { f.tokenizer.itos[3] = '\uD800'; }, 'not a single character'],
  ['a two-character vocabulary entry', f => { f.tokenizer.itos[3] = 'ab'; }, 'not a single character'],
  ['a repeated vocabulary entry', f => { f.tokenizer.itos[3] = f.tokenizer.itos[2]; }, 'repeats'],
  ['unknown encoding', f => { f.encoding = 'f64'; }, 'f32 or q8'],
  ['missing tensor', f => { f.tensors.pop(); }, 'exactly'],
  ['tensors out of order', f => { const t = f.tensors[0]; f.tensors[0] = f.tensors[1]; f.tensors[1] = t; }, 'should be "wte"'],
  ['wrong shape', f => { f.tensors[2].shape = [1, 16]; }, 'wrong shape'],
  ['data of the wrong length', f => { f.tensors[0].data = f.tensors[0].data.slice(4); }, 'wrong amount of data'],
  ['data that is not base64', f => { f.tensors[0].data = '!' + f.tensors[0].data.slice(1); }, 'not valid base64'],
  ['a NaN weight', f => { setF32(f, 0, 7, NaN); }, 'not a number'],
  ['an infinite weight', f => { setF32(f, 4, 0, Infinity); }, 'not a number'],
  ['a weight of one million', f => { setF32(f, 4, 3, 1e6); }, 'larger than 10,000'],
  ['q8 with a negative scale', f => { f.tensors[0].scale = -0.01; }, 'invalid range', 'q8'],
  ['q8 with a missing range', f => { delete f.tensors[0].lo; }, 'invalid range', 'q8'],
  ['q8 whose range decodes past 10,000', f => { f.tensors[0].scale = 1000; }, 'larger than 10,000', 'q8'],
  ['9 MB of padding', f => { f.padding = 'x'.repeat(9 * 1024 * 1024); }, 'larger than 8 MB']
];

test('an f32 file round-trips exactly', () => {
  const file = good('f32'), v = E.validateFile(JSON.stringify(file));
  assert.strictEqual(v.ok, true);
  assert.deepStrictEqual(v.flat, E.flatWeights(S0.model));
  assert.deepStrictEqual(v.cfg, S0.model.cfg); assert.deepStrictEqual(v.itos, S0.itos);
  assert.strictEqual(file.tensors.length, S0.model.names.length);
  assert.deepStrictEqual(file.tensors.map(t => t.name), S0.model.names);
  assert.strictEqual(v.provenance.madeBy, 'lab'); assert.strictEqual(v.provenance.steps, 5);
});

test('a q8 file is within half a step, and the ends of each range are exact', () => {
  const file = good('q8'), v = E.validateFile(file); assert.strictEqual(v.ok, true);
  let o = 0;
  for (const t of file.tensors) {
    const w = S0.model.p[t.name], codes = Buffer.from(t.data, 'base64'); assert.strictEqual(codes.length, w.length);
    let lo = Infinity, hi = -Infinity; for (const x of w) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
    if (t.scale === 0) assert.ok(codes.every(c => c === 0), t.name + ': a constant tensor has all codes 0');
    else { assert.strictEqual(codes[w.indexOf(lo)], 0); assert.strictEqual(codes[w.indexOf(hi)], 255); }
    for (let i = 0; i < w.length; i++) assert.ok(Math.abs(v.flat[o + i] - w[i]) <= t.scale / 2 + 1e-7, t.name + '[' + i + ']');
    o += w.length;
  }
  const names = file.tensors.filter(t => t.scale === 0).map(t => t.name);
  assert.ok(names.includes('lnf.g') || names.length === 0);
  const fresh = E.createModel(S0.model.cfg, 1), q = E.quantize(fresh.p['lnf.g']);
  assert.strictEqual(q.scale, 0); assert.ok(q.q.every(c => c === 0));
  assert.deepStrictEqual(Array.from(E.quantize(new Float32Array([0, 255, 0.5, 1.5, 2.5, 254.5])).q), [0, 255, 1, 2, 3, 255]);
});

for (const [name, damage, words, enc] of REFUSALS) {
  test('refused: ' + name, () => {
    const S = session(), before = E.flatWeights(S.model), model = S.model, itos = S.itos;
    const file = good(enc || 'f32'); const out = damage(file); const input = out === undefined ? JSON.stringify(file) : (typeof out === 'string' ? out : JSON.stringify(out));
    const v = E.validateFile(input);
    assert.strictEqual(v.ok, false); assert.ok(v.error.includes(words), v.error);
    let err = null; try { S.loadModel({ file: input }); } catch (e) { err = e; }
    assert.ok(err && err.code === 'invalid' && err.message === v.error);
    assert.strictEqual(S.model, model); assert.strictEqual(S.itos, itos); assert.deepStrictEqual(E.flatWeights(S.model), before);
  });
}

test('a file over 8 MB is refused by its size alone', () => {
  assert.ok(E.validateFile('{}', 9 * 1024 * 1024).error.includes('larger than 8 MB'));
});

test('hostile keys pollute nothing', () => {
  const f = good('f32'); f.provenance.evil = 'x'; f.provenance.textTitle = '<img src=x onerror=1>'.repeat(40);
  const json = JSON.stringify(f);
  const hostile = '{"__proto__": {"polluted": 1}, "constructor": {"prototype": {"polluted": 1}}, ' +
    json.slice(1).replace('"config":{', '"config":{"__proto__": {"polluted": 1, "vocab": 300}, "constructor": {"prototype": {"polluted": 1}}, ')
      .replace('"provenance":{', '"provenance":{"__proto__": {"polluted": 1}, ');
  assert.ok(hostile.includes('"config":{"__proto__"') && hostile.includes('"provenance":{"__proto__"'));
  const S = session(), r = S.loadModel({ file: hostile });
  assert.strictEqual(r.private, true); assert.deepStrictEqual(r.cfg, S0.model.cfg);
  assert.strictEqual(({}).polluted, undefined); assert.strictEqual(Object.prototype.polluted, undefined);
  assert.strictEqual(r.provenance.evil, undefined); assert.strictEqual(r.provenance.textTitle.length, 200);
  assert.strictEqual(Object.getPrototypeOf(r.provenance), Object.prototype);
  assert.deepStrictEqual(E.flatWeights(S.model), E.flatWeights(S0.model));
});

test('a loaded model predicts exactly as the saved one, and a larger context lowers the batch', () => {
  const S = session(), a = S0.nextProbs({ prompt: 'the river' });
  S.loadModel({ file: S0.exportFile({ encoding: 'f32' }).json });
  assert.deepStrictEqual(S.nextProbs({ prompt: 'the river' }).top, a.top);
  const big = E.Session(); big.setText({ text: filler(3000) }); big.createModel({ cfg: { ctx: 128, width: 16, heads: 2, layers: 1 }, seed: 1 });
  const S2 = session(); S2.setHyper({ batch: 16 });
  const r = S2.loadModel({ file: big.exportFile({}).json });
  assert.strictEqual(r.batchLowered, true); assert.strictEqual(r.batch, 8);
});

test('quantize reports sizes and both losses and leaves the model float32', () => {
  const S = session(), before = E.flatWeights(S.model), q = S.run(S.quantize());
  assert.strictEqual(q.bytesF32, 4 * S.model.nparams); assert.strictEqual(q.bytesQ8, S.model.nparams + 8 * S.model.names.length);
  assert.ok(q.bytesQ8 * 2 <= q.bytesF32 && q.fileQ8 < q.fileF32);
  assert.ok(Number.isFinite(q.heldOutF32) && Number.isFinite(q.heldOutQ8) && Math.abs(q.heldOutQ8 - q.heldOutF32) < 0.05);
  assert.deepStrictEqual(E.flatWeights(S.model), before);
  const applied = S.run(S.quantize({ apply: true }));
  assert.strictEqual(applied.applied, true); assert.notDeepStrictEqual(E.flatWeights(S.model), before);
  assert.strictEqual(S.run(S.evaluate()).heldOut, applied.heldOutQ8);
});
