// The learning criterion: the default run, exactly as the one button starts it, in Node.
'use strict';
const test = require('node:test'), assert = require('node:assert');
const { engineFactory, loadData, DEFAULT_CFG } = require('./_load.js');

test('the default run beats the baselines and learns real words', () => {
  const E = engineFactory(Float32Array), S = E.Session();
  S.setBuiltins([loadData(['text-synth.js']).texts.synth]);
  S.setText({ textId: 'synth' });
  const made = S.createModel({ cfg: DEFAULT_CFG, seed: 1337 });
  assert.strictEqual(made.params, 30528);
  const start = S.run(S.evaluate());
  const points = [];
  const t0 = Date.now();
  const r = S.run(S.train({ steps: 1200, hyper: { steps: 1200, batch: 8, peakLr: 0.006 }, sampleEveryMs: 0 }), e => { if (e.type === 'heldOut') points.push(e); });
  const secs = (Date.now() - t0) / 1000;
  const end = S.run(S.evaluate());
  console.log('default run: ' + secs.toFixed(1) + ' s for 1,200 steps (' + r.stepsPerSec.toFixed(1) + ' steps/s); loss at step 0 ' + start.heldOut.toFixed(4) +
    '; unseen-text loss ' + end.heldOut.toFixed(4) + '; training-text loss ' + end.train.toFixed(4) + '; baselines ' + JSON.stringify(end.baselines) +
    '; real-word share ' + start.wordShare.toFixed(3) + ' -> ' + end.wordShare.toFixed(3) + ' over ' + end.words + ' words');
  assert.strictEqual(r.reason, 'complete'); assert.strictEqual(r.step, 1200);
  assert.ok(Math.abs(start.heldOut - Math.log(66)) / Math.log(66) < 0.05);
  assert.ok(end.heldOut < end.baselines.bigram && end.baselines.bigram < end.baselines.unigram && end.baselines.unigram < end.baselines.uniform);
  assert.ok(start.wordShare < 0.10, 'share at step 0: ' + start.wordShare);
  assert.ok(end.wordShare >= 0.40, 'share at the end: ' + end.wordShare);
  assert.strictEqual(end.wordShareStart, start.wordShare, 'the start share is recomputed from the seed exactly');
  assert.strictEqual(points.length, 13); assert.strictEqual(points[12].full, true);
  assert.strictEqual(points[12].loss, end.heldOut, 'the chart endpoint is the full evaluation');
});
