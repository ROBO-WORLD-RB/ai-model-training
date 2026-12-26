// The engine's source text must run with nothing around it: that is what the Blob worker is built from.
'use strict';
const test = require('node:test'), assert = require('node:assert'), vm = require('vm');
const { engineFactory, filler } = require('./_load.js');

test('engineFactory.toString() trains in an empty context with the same losses', () => {
  const text = filler(6000);
  const script = 'var E = (' + engineFactory.toString() + ')(Float32Array); var S = E.Session(); S.setText({text: TEXT});' +
    'S.createModel({cfg: {ctx: 32, width: 32, heads: 4, layers: 2}, seed: 1337});' +
    'var R = S.run(S.train({steps: 20, hyper: {steps: 1200}, sampleEveryMs: 0})); JSON.stringify(R.losses)';
  const inside = JSON.parse(vm.runInNewContext(script, { TEXT: text }));
  const E = engineFactory(Float32Array), S = E.Session();
  S.setText({ text });
  S.createModel({ cfg: { ctx: 32, width: 32, heads: 4, layers: 2 }, seed: 1337 });
  const outside = S.run(S.train({ steps: 20, hyper: { steps: 1200 }, sampleEveryMs: 0 })).losses;
  assert.strictEqual(inside.length, 20);
  assert.deepStrictEqual(inside, outside);
});

test('the engine source names no host object without a typeof guard', () => {
  const src = engineFactory.toString();
  for (const name of ['window', 'document', 'postMessage', 'importScripts', 'fetch', 'XMLHttpRequest', 'localStorage', 'atob', 'btoa', 'require', 'process', 'eval', 'new Function'])
    assert.ok(!new RegExp('(^|[^.\\w])' + name.replace(' ', '\\s+') + '\\b').test(src), name + ' appears in the engine');
});
