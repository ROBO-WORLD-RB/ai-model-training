// Counts the words of the page by part, from index.html, and checks nothing: tests/lint/words.js sets the limits.
//
//   node tools/count_words.js
//
// "Main story" is what a first-time reader is meant to read: the first screen, the opening answers,
// the twelve stages' own text, What next and Privacy. The deeper blocks, the figures beside each stage,
// the lab and the kit are counted separately.
'use strict';
const fs = require('fs'), path = require('path');
const FILE = path.join(__dirname, '..', 'site', 'index.html');
const VOID = new Set(['meta', 'link', 'input', 'br', 'hr', 'img', 'source', 'wbr']);

// A small parser for this project's own tidy HTML. Returns the root node; throws on a mismatched tag.
function parse(html) {
  const root = { tag: '#root', attrs: {}, children: [], parent: null }; let cur = root;
  const re = /<!--[\s\S]*?-->|<!DOCTYPE[^>]*>|<\/([a-zA-Z][\w-]*)\s*>|<([a-zA-Z][\w-]*)((?:\s+[\w:-]+(?:="[^"]*")?)*)\s*(\/?)>|[^<]+/g;
  let m, last = 0;
  while ((m = re.exec(html))) {
    if (m.index !== last) throw new Error('unparsed text at ' + last + ': ' + JSON.stringify(html.slice(last, last + 60)));
    last = re.lastIndex;
    const tok = m[0];
    if (tok.startsWith('<!--') || tok.startsWith('<!DOCTYPE')) continue;
    if (m[1]) { if (cur.tag !== m[1]) throw new Error('closing </' + m[1] + '> does not match <' + cur.tag + '> near ' + JSON.stringify(html.slice(Math.max(0, m.index - 80), m.index))); cur = cur.parent; continue; }
    if (m[2]) {
      const attrs = {}; let a; const ar = /([\w:-]+)(?:="([^"]*)")?/g;
      while ((a = ar.exec(m[3]))) attrs[a[1]] = a[2] === undefined ? '' : a[2].replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
      const node = { tag: m[2], attrs, children: [], parent: cur };
      cur.children.push(node);
      if (!m[4] && !VOID.has(m[2])) cur = node;
      continue;
    }
    cur.children.push({ text: tok.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"'), parent: cur });
  }
  if (last !== html.length) throw new Error('unparsed tail');
  if (cur !== root) throw new Error('unclosed <' + cur.tag + '>');
  return root;
}
function walk(node, fn) { fn(node); if (node.children) for (const c of node.children) walk(c, fn); }
function all(node, test) { const out = []; walk(node, n => { if (n.tag && test(n)) out.push(n); }); return out; }
const hasClass = (n, c) => !!n.attrs && (' ' + (n.attrs.class || '') + ' ').includes(' ' + c + ' ');
const byId = (root, id) => all(root, n => n.attrs.id === id)[0];
// Visible text of a node. skip(n) leaves a subtree out.
function text(node, skip) {
  let s = '';
  (function go(n) {
    if (n.text !== undefined) { s += n.text; return; }
    if (n.tag === 'svg' || n.tag === 'script' || n.tag === 'style' || (skip && skip(n))) return;
    for (const c of n.children) go(c);
    if (/^(p|li|h1|h2|h3|div|dt|dd|tr|td|th|section|figcaption|caption|label|button|option|legend)$/.test(n.tag)) s += '\n';
  })(node);
  return s;
}
const words = s => (s.match(/[A-Za-z0-9][A-Za-z0-9'%,.$-]*/g) || []).filter(w => /[A-Za-z0-9]/.test(w));
function sentences(s) { return s.split(/(?<=[.!?])\s+|\n+/).map(x => x.trim()).filter(x => words(x).length > 0); }

function count(html) {
  const root = parse(html), out = { stages: [] };
  const isVh = n => hasClass(n, 'vh'), w = (n, skip) => words(text(n, skip)).length;
  const hero = byId(root, 'top'), answers = byId(root, 'answers');
  out.firstScreen = w(hero, isVh); out.answers = w(answers, isVh);
  let storyText = text(hero, isVh) + text(answers, isVh);
  for (let i = 1; i <= 12; i++) {
    const st = byId(root, 'stage-' + i), story = all(st, n => hasClass(n, 'story'))[0];
    const deeper = all(st, n => hasClass(n, 'deeper')), device = all(st, n => hasClass(n, 'device'))[0], ind = all(st, n => hasClass(n, 'industrial'))[0];
    out.stages.push({ stage: i, story: w(story, isVh), deeper: deeper.reduce((a, d) => a + w(d), 0), industrial: ind ? w(ind) : 0, device: device ? w(device) : 0, figures: all(st, n => n.tag === 'figure' || hasClass(n, 'stack')).length + (device ? 1 : 0) });
    storyText += text(story, isVh);
  }
  out.whatNext = w(byId(root, 'what-next')); out.privacy = w(byId(root, 'privacy'));
  storyText += text(byId(root, 'what-next')) + text(byId(root, 'privacy'));
  out.mainStory = out.firstScreen + out.answers + out.stages.reduce((a, s) => a + s.story, 0) + out.whatNext + out.privacy;
  out.deeper = out.stages.reduce((a, s) => a + s.deeper, 0);
  const sents = sentences(storyText);
  out.sentences = sents.length; out.wordsPerSentence = sents.reduce((a, s) => a + words(s).length, 0) / sents.length;
  out.longestSentence = sents.reduce((a, s) => words(s).length > words(a).length ? s : a, '');
  // lab instructions: the sentences that tell a visitor what to do (paragraphs and list items), not the names of controls
  const lab = byId(root, 'lab');
  out.lab = all(lab, n => (n.tag === 'p' || n.tag === 'li') && !all(lab, g => hasClass(g, 'gap')).some(g => { let x = n; while (x) { if (x === g) return true; x = x.parent; } return false; })).reduce((a, n) => a + w(n), 0);
  out.labControls = w(lab, n => hasClass(n, 'gap') || n.tag === 'table') - out.lab;
  out.kit = w(byId(root, 'kit')); out.sources = w(byId(root, 'sources'));
  return out;
}
if (require.main === module) {
  const c = count(fs.readFileSync(FILE, 'utf8'));
  console.log('main story ' + c.mainStory + ' words (first screen ' + c.firstScreen + ', opening answers ' + c.answers + ', stages ' + c.stages.reduce((a, s) => a + s.story, 0) + ', what next ' + c.whatNext + ', privacy ' + c.privacy + ')');
  console.log('sentences ' + c.sentences + ', average ' + c.wordsPerSentence.toFixed(1) + ' words; longest ' + words(c.longestSentence).length + ' words');
  for (const s of c.stages) console.log('  stage ' + String(s.stage).padStart(2) + ': story ' + String(s.story).padStart(3) + ', deeper ' + String(s.deeper).padStart(3) + ', figures at industrial scale ' + String(s.industrial).padStart(3) + ', device panel ' + String(s.device).padStart(3));
  console.log('deeper layer ' + c.deeper + ' words; lab instructions ' + c.lab + ' (plus ' + c.labControls + ' words naming controls); kit section ' + c.kit + '; sources ' + c.sources);
}
module.exports = { parse, walk, all, hasClass, byId, text, words, sentences, count, FILE };
