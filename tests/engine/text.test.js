// Cleaning, vocabulary, tokens and the real-word share.
'use strict';
const test = require('node:test'), assert = require('node:assert');
const { engineFactory, loadData, filler } = require('./_load.js');
const E = engineFactory(Float32Array);
const texts = loadData(['text-synth.js', 'text-aesop.js', 'text-shakespeare.js']).texts;

test('each cleaning step counts what it removed', () => {
  const para = 'This paragraph is long enough to count as a repeat when seen twice.';
  const raw = '\uFEFFOne\ttwo  \r\nthree\rfour\u0007 \n\n\n\n' + para + '\n\n' + para + '\n\nshort\n\nshort\n\ne\u0301 \uD83D \uDE00 end\n';
  const r = E.clean(raw), c = r.counts;
  assert.strictEqual(r.text, 'One two\nthree\nfour\n\n' + para + '\n\nshort\n\nshort\n\n\u00E9 \uFFFD \uFFFD end\n');
  assert.deepStrictEqual([c.surrogates, c.recomposed, c.lineEndings, c.tabs, c.controls, c.trailingSpaces, c.blankLines, c.duplicates],
    [2, 1, 2, 1, 2, 3, 2, 1]);
  assert.strictEqual(c.charsAfter, E.countCodePoints(r.text));
  assert.strictEqual(E.clean(r.text).text, r.text, 'cleaning twice changes nothing more');
});

test('the synthetic text with its mess cleans to exactly the clean text', () => {
  const s = texts.synth, r = E.clean(s.text);
  assert.strictEqual(r.text.length, 120048);
  assert.strictEqual(r.counts.charsAfter, 120048);
  assert.strictEqual(E.fnv1a(r.text), s.cleanHash);
  assert.strictEqual(E.fnv1a(r.text), 'c8bab959');
  assert.strictEqual(r.counts.duplicates, 15);
  assert.ok(r.counts.controls > 0 && r.counts.trailingSpaces > 0 && r.counts.blankLines > 0 && r.counts.lineEndings > 0);
  assert.strictEqual(r.text, require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'kit', 'data', 'sample.txt'), 'utf8'));
});

test('the three built-in texts share the 65-character alphabet', () => {
  const vocab = E.builtinVocab();
  assert.strictEqual(vocab.length, 66); assert.strictEqual(vocab[0], '<unk>'); assert.strictEqual(vocab[1], '\n');
  const stoi = E.makeStoi(vocab);
  for (const id of ['synth', 'aesop', 'shakespeare']) {
    const c = E.clean(texts[id].text).text;
    assert.deepStrictEqual(E.countUnknown(c, stoi), { distinct: 0, total: 0 }, id);
    assert.ok(E.encode(texts[id].prompt, stoi).every(i => i > 0), id + ' prompt');
  }
  assert.strictEqual(E.clean(texts.aesop.text).text, texts.aesop.text);
  assert.strictEqual(E.clean(texts.shakespeare.text).text, texts.shakespeare.text);
});

test('any script survives encode and decode, and rare characters are counted', () => {
  const line = 'K\u025Bk\u025B y\u025B d\u025B\u014B, \u0254 \u014B \u0926\u0947\u0935\u0928\u093E\u0917\u0930\u0940 \uD83D\uDE00 \u4F60\u597D. ';
  const text = line.repeat(60) + 'zq\u2603';
  const v = E.buildVocab(text), stoi = E.makeStoi(v.itos);
  assert.strictEqual(v.itos[0], '<unk>');
  for (let i = 2; i < v.itos.length; i++) assert.ok(v.itos[i].codePointAt(0) > v.itos[i - 1].codePointAt(0), 'sorted by code point');
  const ids = E.encode(text, stoi);
  assert.strictEqual(ids.length, E.countCodePoints(text));
  assert.strictEqual(E.decode(ids, v.itos), text);
  assert.ok(stoi.has('\uD83D\uDE00') && stoi.has('\u025B') && stoi.has('\u0947'));
  // more than 255 distinct characters: the rarest fall out and are counted
  let many = text; for (let i = 0; i < 300; i++) many += String.fromCodePoint(0x4E00 + i);
  const v2 = E.buildVocab(many), stoi2 = E.makeStoi(v2.itos);
  assert.strictEqual(v2.itos.length, 256); assert.ok(v2.distinct > 255);
  const unk = E.countUnknown(many, stoi2);
  assert.strictEqual(unk.distinct, v2.distinct - 255); assert.strictEqual(unk.total, unk.distinct);
  const back = E.decode(E.encode(many, stoi2), v2.itos);
  assert.strictEqual(E.countCodePoints(back), E.countCodePoints(many));
  assert.strictEqual((back.match(/\uFFFD/g) || []).length, unk.total);
  // ties in frequency: the lower code point is kept
  assert.ok(stoi2.has(String.fromCodePoint(0x4E00)) && !stoi2.has(String.fromCodePoint(0x4E00 + 299)));
});

test('a custom text in another script trains and generates', () => {
  const line = 'K\u025Bk\u025B y\u025B d\u025B\u014B, \u0254 \u014B \u0926\u0947\u0935\u0928\u093E\u0917\u0930\u0940 \uD83D\uDE00 \u4F60\u597D. ';
  const S = E.Session(); const r = S.setText({ text: line.repeat(80) });
  assert.strictEqual(r.private, true); assert.ok(r.vocab > 20 && r.unknown.total === 0);
  S.createModel({ cfg: { ctx: 16, width: 16, heads: 2, layers: 1 }, seed: 1 });
  const tr = S.run(S.train({ steps: 30, hyper: { steps: 30 }, sampleEveryMs: 0 }));
  assert.ok(tr.losses[29] < tr.losses[0]);
  const g = S.run(S.generate({ prompt: 'K\u025B', n: 20, temperature: 0.8 }));
  assert.strictEqual(E.countCodePoints(g.text), 20);
});

test('real-word share: combining marks stay inside words', () => {
  const ref = new Set(E.wordList('the caf\u0065\u0301 is open and the \u0915\u093F\u0924\u093E\u092C is here'));
  assert.ok(ref.has('caf\u0065\u0301') && ref.has('\u0915\u093F\u0924\u093E\u092C') && ref.has('open') && !ref.has('is'));
  const r = E.wordShare(['the caf\u0065\u0301 is open and zzzq here \u0915\u093F\u0924\u093E\u092C cut'], ref, 0.2);
  assert.strictEqual(r.words, 7); assert.strictEqual(r.found, 6);      // "cut" at the end is dropped
  assert.strictEqual(r.share, null, 'fewer than 20 words is not applicable');
  const many = E.wordShare([('open here zzzq ').repeat(10) + '.'], new Set(Array.from({ length: 60 }, (_, i) => 'word' + i).concat(['open', 'here'])), 0.2);
  assert.strictEqual(many.words, 30); assert.ok(Math.abs(many.share - 2 / 3) < 1e-12);
});

test('real-word share is not applicable for text without spaces', () => {
  const S = E.Session();
  let t = ''; const rand = E.mulberry32(4); while (t.length < 4000) t += String.fromCodePoint(0x4E00 + Math.floor(rand() * 40));
  S.setText({ text: t });
  S.createModel({ cfg: { ctx: 16, width: 16, heads: 2, layers: 1 }, seed: 1 });
  const ev = S.run(S.evaluate());
  assert.strictEqual(ev.wordShare, null); assert.ok(Number.isFinite(ev.heldOut));
  const S2 = E.Session(); S2.setText({ text: filler(4000) });
  S2.createModel({ cfg: { ctx: 16, width: 16, heads: 2, layers: 1 }, seed: 1 });
  assert.strictEqual(S2.run(S2.evaluate()).wordShare, null, 'a reference set under 50 words is not applicable');
});

test('baselines are ordered on the built-in synthetic text and match a direct count', () => {
  const S = E.Session(); S.setBuiltins([texts.synth]); S.setText({ textId: 'synth' });
  S.createModel({ cfg: { ctx: 32, width: 32, heads: 4, layers: 2 }, seed: 1337 });
  const pl = E.evalPlan(S.ids.held.length, 8, 32, false);
  const b = E.baselines(S.ids.train, S.ids.held, 66, pl.targets);
  assert.ok(b.bigram < b.unigram && b.unigram < b.uniform, JSON.stringify(b));
  assert.ok(Math.abs(b.uniform - Math.log(66)) < 1e-12);
  assert.ok(Math.abs(b.unigram - 3.001) < 0.01 && Math.abs(b.bigram - 2.145) < 0.01, JSON.stringify(b));
});
