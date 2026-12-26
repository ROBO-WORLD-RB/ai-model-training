// Generates the synthetic built-in text: simple English sentences from the small grammar below.
// Nothing is copied from any source. The same seed always gives the same text.
//
//   node tools/make_synthetic_text.js            writes site/assets/data/text-synth.js and kit/data/sample.txt
//
// The site's copy carries deliberate mess (repeated paragraphs, trailing spaces, stray control
// characters, extra blank lines, mixed line endings) so that the cleaning stage has real work to do.
// Cleaning it must give back the clean text exactly; this script checks that before it writes.
'use strict';
const fs = require('fs'), path = require('path');
const engineFactory = require('../site/assets/js/mfs-engine.js');
const { writeTextFile } = require('./_write.js');
const E = engineFactory(Float32Array);
const TARGET = 120000, SEED = 20261226, MESS_SEED = 4711;

function generate(target, seed) {
  const rnd = E.mulberry32(seed);
  const pick = a => a[Math.floor(rnd() * a.length)];
  const chance = p => rnd() < p;
  // [singular, plural]
  const BEINGS = [['cat','cats'],['dog','dogs'],['goat','goats'],['hen','hens'],['bird','birds'],['horse','horses'],['farmer','farmers'],['baker','bakers'],['teacher','teachers'],['child','children'],['sister','sisters'],['brother','brothers'],['weaver','weavers'],['driver','drivers'],['owl','owls'],['ant','ants'],['fisher','fishers'],['trader','traders'],['singer','singers'],['painter','painters'],['neighbour','neighbours'],['student','students'],['doctor','doctors'],['uncle','uncles']];
  const THINGS = [['basket','baskets'],['drum','drums'],['book','books'],['lamp','lamps'],['boat','boats'],['kite','kites'],['stone','stones'],['egg','eggs'],['orange','oranges'],['letter','letters'],['bell','bells'],['rope','ropes'],['mango','mangoes'],['key','keys'],['cup','cups'],['umbrella','umbrellas'],['ladder','ladders'],['blanket','blankets'],['onion','onions'],['map','maps']];
  const PLACES = ['river','market','hill','road','field','school','garden','bridge','village','forest','well','harbour','kitchen','station','library','workshop'];
  const ADJ_BEING = ['small','big','old','young','quiet','happy','tired','clever','kind','hungry','slow','quick','careful','brave','gentle','eager'];
  const ADJ_THING = ['small','big','old','new','red','blue','green','yellow','orange','empty','bright','heavy','wooden','open'];
  // [third person singular, plural]
  const VT_BEING = [['sees','see'],['follows','follow'],['helps','help'],['likes','like'],['calls','call'],['watches','watch'],['meets','meet'],['thanks','thank'],['greets','greet'],['teaches','teach']];
  const VT_THING = [['sees','see'],['finds','find'],['carries','carry'],['likes','like'],['brings','bring'],['counts','count'],['mends','mend'],['borrows','borrow'],['paints','paint'],['sells','sell'],['buys','buy'],['washes','wash']];
  const VI_MOVE = [['runs','run'],['walks','walk'],['jumps','jump'],['dances','dance'],['hurries','hurry']];
  const VI_STAY = [['sleeps','sleep'],['sings','sing'],['waits','wait'],['rests','rest'],['plays','play'],['works','work'],['listens','listen'],['laughs','laugh']];
  const PREP_MOVE = ['towards','across','past','to','around'];
  const PREP_STAY = ['near','behind','beside','at','by','in'];
  const TIME = ['In the morning','At noon','In the evening','At night','Every day','Today','After the rain','Before sunrise','On market day','After school'];
  const DET_SG = ['the','the','a','a','one','this','that','my','our','every'];
  const DET_PL = ['the','the','two','three','some','many','these','our','four'];
  const CONJ = ['and','but','while','so'];
  const an = w => /^[aeiou]/.test(w) ? 'an' : 'a';
  function np(kind, plural) {
    const noun = pick(kind)[plural ? 1 : 0];
    const adj = chance(0.45) ? pick(kind === BEINGS ? ADJ_BEING : ADJ_THING) : null;
    let det = pick(plural ? DET_PL : DET_SG);
    if (det === 'a') det = an(adj || noun);
    return [det, adj, noun].filter(Boolean).join(' ');
  }
  function place() { let det = pick(['the', 'the', 'the', 'a', 'our', 'that']); const adj = chance(0.25) ? pick(ADJ_THING) : null; const n = pick(PLACES); if (det === 'a') det = an(adj || n); return [det, adj, n].filter(Boolean).join(' '); }
  function clause() {
    const plural = chance(0.4), k = plural ? 1 : 0;
    const subj = np(BEINGS, plural);
    const r = rnd();
    let vp;
    if (r < 0.25) vp = pick(VT_BEING)[k] + ' ' + np(BEINGS, chance(0.35));
    else if (r < 0.5) vp = pick(VT_THING)[k] + ' ' + np(THINGS, chance(0.4)) + (chance(0.3) ? ' ' + pick(PREP_STAY) + ' ' + place() : '');
    else if (r < 0.65) vp = pick(VI_MOVE)[k] + ' ' + pick(PREP_MOVE) + ' ' + place();
    else if (r < 0.85) vp = pick(VI_STAY)[k] + (chance(0.7) ? ' ' + pick(PREP_STAY) + ' ' + place() : '');
    else vp = (plural ? 'are ' : 'is ') + pick(ADJ_BEING);
    return subj + ' ' + vp;
  }
  const cap = s => s[0].toUpperCase() + s.slice(1);
  function sentence() {
    const r = rnd();
    if (r < 0.22) return pick(TIME) + ', ' + clause() + '.';
    if (r < 0.42) return cap(clause()) + ' ' + pick(CONJ) + ' ' + clause() + '.';
    return cap(clause()) + '.';
  }
  const paras = []; let n = 0;
  while (n < target) { const k = 3 + Math.floor(rnd() * 4); const s = []; for (let i = 0; i < k; i++) s.push(sentence()); const p = s.join(' '); paras.push(p); n += p.length + 2; }
  return paras;
}

// Adds the mess. Returns the messy text and what was added.
function addMess(paras, seed) {
  const rnd = E.mulberry32(seed), int = n => Math.floor(rnd() * n);
  const list = paras.map(p => ({ text: p, sep: '\n\n' }));
  const added = { repeatedParagraphs: 15, trailingSpaces: 0, tabs: 0, controls: 0, extraLineBreaks: 0, windowsLineEndings: 0 };
  for (let i = 0; i < 15; i++) { const from = int(Math.floor(list.length / 2)); const at = from + 1 + int(list.length - from - 2); list.splice(at, 0, { text: list[from].text, sep: '\n\n' }); }
  for (let i = 0; i < 40; i++) { const p = list[int(list.length)]; const k = 1 + int(3); p.text += ' '.repeat(k); added.trailingSpaces += k; }
  for (let i = 0; i < 6; i++) { const p = list[int(list.length)]; p.text += '\t'; added.tabs++; }
  const CTL = ['\u0007', '\u000C', '\u001B', '\u0085'];
  for (let i = 0; i < 8; i++) { const p = list[int(list.length)]; const at = int(p.text.length); p.text = p.text.slice(0, at) + CTL[i % 4] + p.text.slice(at); added.controls++; }
  for (let i = 0; i < 25; i++) { const p = list[int(list.length - 1)]; if (p.sep === '\n\n') { const k = 1 + int(2); p.sep = '\n\n' + '\n'.repeat(k); added.extraLineBreaks += k; } }
  for (let i = 0; i < 30; i++) { const p = list[int(list.length - 1)]; if (p.sep === '\n\n') { p.sep = '\r\n\r\n'; added.windowsLineEndings += 2; } }
  list[list.length - 1].sep = '\n';
  added.controls++; // the byte-order mark below
  return { text: '\uFEFF' + list.map(p => p.text + p.sep).join(''), added };
}

if (require.main === module) {
  const paras = generate(TARGET, SEED), clean = paras.join('\n\n') + '\n';
  const mess = addMess(paras, MESS_SEED), back = E.clean(mess.text);
  if (back.text !== clean) throw new Error('cleaning the messy text did not give back the clean text');
  if (E.clean(clean).text !== clean) throw new Error('the clean text is not a fixed point of cleaning');
  const words = new Set(clean.toLowerCase().match(/[a-z]+/g));
  const meta = { id: 'synth', title: 'Made-up sentences', author: 'this site\'s own script', year: 2026,
    origin: 'Generated by tools/make_synthetic_text.js from a small grammar of ' + words.size + ' words. Nothing is copied from any source.',
    licence: 'MIT, like the rest of this site', synthetic: true,
    madeHow: 'A seeded script picks words to fill simple sentence patterns. We then added deliberate mess for the cleaning stage to remove: 15 repeated paragraphs, trailing spaces, a few stray control characters, extra blank lines and mixed line endings.',
    prompt: 'The ', cleanChars: clean.length, cleanHash: E.fnv1a(clean), messAdded: mess.added };
  const root = path.join(__dirname, '..');
  writeTextFile(path.join(root, 'site/assets/data/text-synth.js'), 'synth', meta, mess.text);
  fs.writeFileSync(path.join(root, 'kit/data/sample.txt'), clean);
  console.log('clean chars', clean.length, 'hash', E.fnv1a(clean), 'paragraphs', paras.length, 'distinct words', words.size, 'messy chars', mess.text.length);
  console.log('mess added', JSON.stringify(mess.added)); console.log('cleaning removed', JSON.stringify(back.counts));
}
module.exports = { generate, addMess, TARGET, SEED, MESS_SEED };
