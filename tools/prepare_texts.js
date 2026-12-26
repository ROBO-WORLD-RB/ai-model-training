// Builds the two public-domain built-in texts from the downloaded sources.
//
//   node tools/prepare_texts.js [--shakespeare path] [--aesop path]
//
// Defaults: tools/sources/shakespeare/input.txt (the "Tiny Shakespeare" file) and
// tools/sources/aesop/21-0.txt (Project Gutenberg ebook 21). The downloads are read as data only.
// What is removed, and why, is recorded in tools/sources/README.md.
'use strict';
const fs = require('fs'), path = require('path');
const engineFactory = require('../site/assets/js/mfs-engine.js');
const { writeTextFile } = require('./_write.js');
const E = engineFactory(Float32Array);
const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : dflt; };

function norm(t) {
  t = t.replace(/\uFEFF/g, '').replace(/\r\n?/g, '\n');
  // typographic punctuation becomes ASCII, so the three built-in texts share one small alphabet
  const map = [['\u2018', "'"], ['\u2019', "'"], ['\u201C', '"'], ['\u201D', '"'], ['\u2014', '--'], ['\u2013', '-'], ['\u2026', '...'], ['\u00A0', ' ']];
  for (const [a, b] of map) t = t.split(a).join(b);
  return t.replace(/[ \t]+\n/g, '\n');
}
function between(t, startMark, endMark) {
  const a = t.indexOf(startMark), b = t.indexOf(endMark);
  if (a < 0 || b < 0 || b <= a) throw new Error('marker not found: ' + (a < 0 ? startMark : endMark));
  return t.slice(a, b);
}

// Romeo and Juliet: from the Prince's first speech to the end of the play.
// Seven speeches with the plainest bawdy wordplay are left out whole (speaker line included). Much else of that kind remains.
const SHAKESPEARE_CUT = /\b(maidenhead|medlar|bawd|whore|poperin)/i;
function shakespeare(file) {
  const t = norm(fs.readFileSync(file, 'utf8'));
  const play = between(t, 'SAMPSON:\nGregory', 'WARWICK:\nI wonder how the king escaped our hands').trim();
  const from = play.indexOf('PRINCE:\nRebellious subjects');
  if (from < 0) throw new Error('the Prince\'s first speech was not found');
  const speeches = play.slice(from).split('\n\n'), kept = [], cut = [];
  for (const s of speeches) { if (SHAKESPEARE_CUT.test(s)) cut.push(s.split('\n').slice(0, 2).join(' / ')); else kept.push(s); }
  return { text: kept.join('\n\n') + '\n', skippedChars: from, cut };
}

// Aesop: the fables only. Hard line breaks inside paragraphs are joined; footnote marks removed.
const AESOP_CUT = ['The Aethiop', 'The Bitch and Her Whelps'];
function aesop(file) {
  const t = norm(fs.readFileSync(file, 'utf8'));
  const body = between(t, 'The Wolf And The Lamb', 'LIFE OF AESOP').trim();
  const paras = [];
  for (const p of body.split(/\n\s*\n+/)) {
    const joined = p.split('\n').map(s => s.trim()).filter(Boolean).join(' ').replace(/\s*\[\d+\]/g, '');
    if (joined) paras.push(joined);
  }
  // A title is a short paragraph with no sentence punctuation. A fable runs from its title to the next title.
  const isTitle = p => p.length < 70 && !/[.!?"]$/.test(p) && /^[A-Z]/.test(p);
  const kept = [], cut = [];
  let dropping = false;
  for (const p of paras) {
    if (isTitle(p)) { dropping = AESOP_CUT.indexOf(p) !== -1; if (dropping) cut.push(p); }
    if (!dropping) kept.push(p);
  }
  if (cut.length !== AESOP_CUT.length) throw new Error('expected to leave out ' + AESOP_CUT.length + ' fables, found ' + cut.length);
  return { text: kept.join('\n\n') + '\n', cut, titles: kept.filter(isTitle).length };
}

if (require.main === module) {
  const root = path.join(__dirname, '..');
  const sh = shakespeare(arg('--shakespeare', path.join(__dirname, 'sources/shakespeare/input.txt')));
  const ae = aesop(arg('--aesop', path.join(__dirname, 'sources/aesop/21-0.txt')));
  const alphabet = new Set(E.ALPHABET);
  for (const [name, r] of [['shakespeare', sh], ['aesop', ae]]) {
    const extra = Array.from(new Set(r.text)).filter(c => !alphabet.has(c));
    if (extra.length) throw new Error(name + ' has characters outside the shared alphabet: ' + JSON.stringify(extra));
    const c = E.clean(r.text);
    console.log(name, 'chars', r.text.length, 'hash', E.fnv1a(r.text), 'cleaning changes', JSON.stringify(c.counts));
    console.log('  left out:', JSON.stringify(r.cut));
  }
  writeTextFile(path.join(root, 'site/assets/data/text-shakespeare.js'), 'shakespeare', {
    id: 'shakespeare', title: 'Romeo and Juliet', author: 'William Shakespeare', year: 1597,
    origin: 'The Romeo and Juliet part of the public-domain "Tiny Shakespeare" file. The play was first printed in 1597.',
    licence: 'Public domain', synthetic: false,
    madeHow: 'The text starts at the Prince\'s first speech. ' + sh.cut.length + ' speeches are left out. The rest is the full play, including its jokes and its violence.',
    prompt: 'ROMEO:\n' }, sh.text);
  writeTextFile(path.join(root, 'site/assets/data/text-aesop.js'), 'aesop', {
    id: 'aesop', title: 'Aesop\'s Fables', author: 'translated by George Fyler Townsend', year: 1867,
    origin: 'Project Gutenberg ebook 21, the Townsend translation (1867 edition).',
    licence: 'Public domain', synthetic: false,
    madeHow: 'The fables only: the header, licence, preface, life of Aesop and footnotes are removed, and line breaks inside paragraphs are joined. ' + ae.cut.length + ' of the fables are left out.',
    prompt: 'The ' }, ae.text);
}
module.exports = { shakespeare, aesop };
