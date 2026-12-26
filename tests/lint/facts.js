// The fact trail: every figure about the world carries a fact number, every fact number exists in the
// fact sheet, and every one has a link in Sources.
'use strict';
const { H, ROOT, root, check, finish, assert, fs, path, ancestors } = require('./_lint.js');
const SHEET = path.join(ROOT, 'tools', 'sources', '02_facts.md'), ORIGINAL = path.join(ROOT, '..', 'pipeline', '02_facts.md');
const sheet = fs.readFileSync(SHEET, 'utf8');
const known = new Set(Array.from(sheet.matchAll(/^\*\*(F-[\w]+-\d+)\*\*/gm)).map(m => m[1]));
const marked = H.all(root, e => 'data-fact' in e.attrs);
const used = new Set(); for (const e of marked) for (const id of e.attrs['data-fact'].split(/\s+/)) used.add(id);
const sources = H.all(H.byId(root, 'sources'), e => e.tag === 'li');

check('the project\'s copy of the fact sheet is the pipeline\'s', () => {
  if (!fs.existsSync(ORIGINAL)) return 'pipeline copy not present here; skipped';
  assert.strictEqual(sheet, fs.readFileSync(ORIGINAL, 'utf8'));
  return known.size + ' entries';
});
check('every fact number used on the page exists in the fact sheet', () => {
  for (const id of used) assert.ok(known.has(id), id + ' is not in the fact sheet');
  assert.ok(used.size >= 55, 'only ' + used.size + ' facts are used');
  return used.size + ' of ' + known.size + ' entries used, on ' + marked.length + ' elements';
});
check('every fact number used has a link in Sources, and every source lists its numbers', () => {
  const linked = new Set();
  for (const li of sources) {
    const ids = li.attrs['data-ids'].split(/\s+/), links = H.all(li, e => e.tag === 'a' && /^https:\/\//.test(e.attrs.href));
    assert.ok(links.length >= 1, 'a source without a link: ' + H.text(li).slice(0, 50));
    assert.strictEqual(H.text(H.all(li, e => H.hasClass(e, 'ids'))[0]).trim(), ids.join(', '));
    for (const id of ids) { assert.ok(known.has(id), id); linked.add(id); }
    for (const a of links) assert.ok(sheet.includes(a.attrs.href.replace(/\/$/, '')), 'this link is not in the fact sheet: ' + a.attrs.href);
  }
  for (const id of used) assert.ok(linked.has(id), id + ' has no entry in Sources');
  for (const id of linked) assert.ok(used.has(id), id + ' is listed in Sources but used nowhere on the page');
  assert.ok(H.text(H.byId(root, 'sources')).includes('26 December 2026'), 'the date read is stated');
  return sources.length + ' sources';
});
check('no figure without a fact number: every digit in the story is marked as a sourced fact or as our own measurement', () => {
  const zones = [H.byId(root, 'answers'), H.byId(root, 'what-next')].concat(H.all(root, e => H.hasClass(e, 'story') || H.hasClass(e, 'industrial') || H.hasClass(e, 'deeper') || H.hasClass(e, 'device') || H.hasClass(e, 'gap')))
    .concat(H.all(root, e => e.tag === 'figure'));
  const loose = [];
  for (const z of zones) H.walk(z, n => {
    if (n.text === undefined || !/\d/.test(n.text)) return;
    const up = ancestors(n);
    if (up.some(a => 'data-fact' in a.attrs || 'data-own' in a.attrs)) return;
    if (up.some(a => a.tag === 'svg' || H.hasClass(a, 'vh') || H.hasClass(a, 'to-lab') || H.hasClass(a, 'rail') || a.tag === 'code' || a.tag === 'label' || a.tag === 'output' || a.tag === 'input' || a.tag === 'button' || a.tag === 'h2' || a.tag === 'h3')) return;
    if (n.parent.tag === 'b' && H.hasClass(n.parent.parent.parent, 'ladder')) return;   // the rung numbers of the ladder
    if (/^\s*(Stage|stage|step|Step) \d+\s*$/.test(n.text) || up.some(a => a.tag === 'a' && /^#(stage|lab-step)-\d+$/.test(a.attrs.href || ''))) return;
    if (/^[^\d]*\bstage \d+\b[^\d]*$/i.test(n.text)) return;                      // "as stage 2 showed"
    loose.push(n.text.trim().slice(0, 90));
  });
  assert.deepStrictEqual(loose.slice(0, 12), []);
});
check('contested topics name their sources in the sentence itself', () => {
  const t = H.text(H.byId(root, 'stage-2')) + H.text(H.byId(root, 'stage-6')) + H.text(H.byId(root, 'stage-9'));
  for (const w of ['TIME reported', 'Sama replied', 'OpenAI said', 'As of December 2026', 'Developers say it is fair use', 'That is a company measuring itself', 'The AI Index estimates', 'That is contested', 'The same paper states limits']) assert.ok(t.includes(w), w);
});
check('dated claims carry their date', () => {
  const t = H.text(H.byId(root, 'stage-1')) + H.text(H.byId(root, 'stage-6')) + H.text(H.byId(root, 'stage-12')) + H.text(H.byId(root, 'answers'));
  for (const w of ['In 2025, companies produced', 'Stanford\'s AI Index 2026', 'in 2025, about 1.5%', 'by 2030', 'some commercial models in 2026', 'by July 2024']) assert.ok((t + H.text(H.byId(root, 'stage-11'))).includes(w), w);
});
finish();
