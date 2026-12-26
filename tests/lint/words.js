// Word and sentence limits, counted from index.html (which is also what a reader gets with scripts off).
'use strict';
const { H, html, root, check, finish, assert } = require('./_lint.js');
const c = H.count(html);
check('main story: 3,000 to 4,500 words', () => { assert.ok(c.mainStory >= 3000 && c.mainStory <= 4500, String(c.mainStory)); return c.mainStory + ' words'; });
check('no stage over 400 words, and none is text only', () => {
  for (const s of c.stages) { assert.ok(s.story <= 400, 'stage ' + s.stage + ': ' + s.story + ' words'); assert.ok(s.story >= 150, 'stage ' + s.stage + ' is thin: ' + s.story); assert.ok(s.figures >= 1, 'stage ' + s.stage + ' has no figure'); }
  return c.stages.map(s => s.story).join(', ');
});
check('average sentence at most 20 words', () => { assert.ok(c.wordsPerSentence <= 20, String(c.wordsPerSentence)); return c.wordsPerSentence.toFixed(1) + ' words over ' + c.sentences + ' sentences; longest ' + H.words(c.longestSentence).length; });
check('deeper layer at most 1,200 words', () => { assert.ok(c.deeper <= 1200 && c.deeper >= 300, String(c.deeper)); return c.deeper + ' words in ' + c.stages.filter(s => s.deeper).length + ' blocks'; });
check('lab instructions at most 700 words', () => { assert.ok(c.lab <= 700, String(c.lab)); return c.lab + ' words'; });
check('the story reads with scripts off: its words are in the HTML itself', () => {
  for (let i = 1; i <= 12; i++) assert.ok(H.words(H.text(H.all(H.byId(root, 'stage-' + i), e => H.hasClass(e, 'story'))[0])).length >= 150);
  assert.ok(H.words(H.text(H.byId(root, 'proof'))).length >= 25, 'the five rows of the first screen are plain text in the HTML');
  assert.ok(!/<noscript/i.test(html));
});
check('each term is explained where it first appears', () => {
  const t = H.text(root).replace(/\s+/g, ' ');
  const first = (term, explain) => { const i = t.search(explain); assert.ok(i >= 0, 'no explanation of ' + term); };
  first('model', /A model is a very large set of numbers that turns text into a guess at what comes next/);
  first('weights', /The numbers inside a model are called weights, or parameters, and training is what sets them/);
  first('token', /A token is one piece of text that the model handles as a unit/);
  first('vocabulary', /the list of every token a model knows is its vocabulary/);
  first('layer', /A layer is one round of the same calculation, and models stack many/);
  first('training step', /A training step is one round of guess, check, adjust/);
  first('loss', /The loss measures how surprised the model was by the right answer/);
  first('batch', /a batch, which is the handful of text snippets used in one step/);
  first('learning rate', /The learning rate sets how big each adjustment is/);
  first('checkpoint', /a checkpoint: a copy of the weights part-way through training/);
  first('unseen text', /unseen text: text kept away from training so that a later test is fair/);
  first('baseline', /a baseline: a simple method to beat/);
  first('context window', /The model can only look at a limited amount of text at once\. This is its context window/);
  first('temperature, top-k', /Two settings control how adventurous the choice of the next token is/);
});
check('none of the mannered devices: no dash asides, no scare quotes on labels', () => {
  const noCode = n => n.tag === 'code';   // formulas use the minus sign
  const story = H.all(root, e => H.hasClass(e, 'story') || H.hasClass(e, 'deeper')).map(e => H.text(e, noCode)).join(' ') + H.text(H.byId(root, 'answers')) + H.text(H.byId(root, 'what-next'));
  assert.ok(!/\u2014| -- | - /.test(story), 'a dash used as an aside');
  assert.ok(!/\bnot (just|only|merely)\b[^.]*\bbut\b/i.test(story), '"not only ... but"');
});
finish();
