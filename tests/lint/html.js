// Document rules (specification S6.0): what index.html must and must not contain.
'use strict';
const { H, SITE, html, root, check, finish, assert, fs, path, ancestors } = require('./_lint.js');
const els = H.all(root, () => true), ids = els.filter(e => e.attrs.id !== undefined).map(e => e.attrs.id);
const RESERVED = ['settings', 'sidebar', 'customize', 'upgrade', 'downloads'];

check('the document starts correctly and parses with every tag closed', () => {
  assert.ok(html.startsWith('<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>'));
  return els.length + ' elements';
});
check('title: a real name of two to four words, with nothing after a dash or colon', () => {
  const t = H.text(H.all(root, e => e.tag === 'title')[0]).trim();
  assert.strictEqual(t, 'Model from scratch'); assert.ok(t.split(' ').length >= 2 && t.split(' ').length <= 4 && !/[-:|]/.test(t));
});
check('claude:search comes straight after the title: two to four sentences, under 600 characters', () => {
  const m = html.match(/<title>[^<]*<\/title>\n<meta name="claude:search" content="([^"]*)">/);
  assert.ok(m, 'the meta tag must be the element right after <title>');
  const n = m[1].split(/(?<=[.!?])\s+/).length;
  assert.ok(m[1].length < 600 && m[1].length > 200, m[1].length + ' characters'); assert.ok(n >= 2 && n <= 4, n + ' sentences');
  return m[1].length + ' characters, ' + n + ' sentences';
});
check('viewport without viewport-fit; description; data: icon; two relative stylesheets', () => {
  const metas = H.all(root, e => e.tag === 'meta'), links = H.all(root, e => e.tag === 'link');
  assert.strictEqual(metas.find(m => m.attrs.name === 'viewport').attrs.content, 'width=device-width, initial-scale=1');
  assert.ok(metas.find(m => m.attrs.name === 'description').attrs.content.length > 60);
  assert.ok(links.find(l => l.attrs.rel === 'icon').attrs.href.startsWith('data:image/svg+xml,'));
  assert.deepStrictEqual(links.filter(l => l.attrs.rel === 'stylesheet').map(l => l.attrs.href), ['assets/css/fonts.css', 'assets/css/site.css']);
});
check('no inline code: no script body, no on... attribute, no style attribute, no style element', () => {
  for (const e of els) {
    assert.notStrictEqual(e.tag, 'style', 'a <style> element');
    if (e.tag === 'script') assert.ok(e.attrs.src && e.children.length === 0 && 'defer' in e.attrs, 'scripts are external and deferred');
    for (const a of Object.keys(e.attrs)) { assert.ok(!/^on/i.test(a), '<' + e.tag + ' ' + a + '>'); assert.notStrictEqual(a, 'style', '<' + e.tag + ' style>'); }
  }
});
check('scripts load in the specified order', () => {
  assert.deepStrictEqual(H.all(root, e => e.tag === 'script').map(s => s.attrs.src.replace('assets/', '')),
    ['js/mfs-core.js', 'js/mfs-engine.js', 'data/example-model.js', 'js/mfs-runner.js', 'js/mfs-charts.js', 'js/mfs-story.js', 'data/text-synth.js', 'data/text-aesop.js', 'data/text-shakespeare.js', 'js/mfs-lab.js', 'data/kit-files.js', 'js/mfs-kit.js', 'js/mfs-boot.js']);
});
check('ids are unique, none is reserved, and every control has one', () => {
  assert.strictEqual(new Set(ids).size, ids.length, 'duplicate: ' + ids.filter((x, i) => ids.indexOf(x) !== i).join(', '));
  for (const id of ids) { assert.ok(!RESERVED.includes(id) && !id.startsWith('comment-'), 'reserved id ' + id); assert.ok(/^[A-Za-z][A-Za-z0-9-]*$/.test(id), 'id ' + id); }
  for (const e of els) if (['input', 'select', 'textarea', 'button'].includes(e.tag)) assert.ok(e.attrs.id, '<' + e.tag + '> without an id: ' + H.text(e).slice(0, 40));
  return ids.length + ' ids';
});
check('the required sections exist and every in-page link resolves', () => {
  const need = ['top', 'lab', 'kit', 'what-next', 'sources', 'privacy'];
  for (let i = 1; i <= 12; i++) need.push('stage-' + i, 'lab-step-' + i);
  for (const id of need) assert.ok(ids.includes(id), 'missing #' + id);
  for (const a of H.all(root, e => e.tag === 'a')) {
    const h = a.attrs.href; assert.ok(h, 'a link without href');
    if (h.startsWith('#')) { assert.ok(ids.includes(h.slice(1)), 'dead link ' + h); assert.ok(!RESERVED.includes(h.slice(1)) && !h.startsWith('#comment-')); }
  }
  for (let i = 1; i <= 12; i++) {
    assert.ok(H.all(H.byId(root, 'stage-' + i), e => e.tag === 'a' && e.attrs.href === '#lab-step-' + i).length === 1, 'stage ' + i + ' links to its lab step');
    assert.ok(H.all(H.byId(root, 'lab-step-' + i), e => e.tag === 'a' && e.attrs.href === '#stage-' + i).length === 1, 'lab step ' + i + ' links back');
  }
  const strip = H.all(root, e => e.tag === 'nav')[0];
  assert.deepStrictEqual(H.all(strip, e => e.tag === 'a').map(a => a.attrs.href), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(i => '#stage-' + i).concat(['#lab']));
});
check('every URL is relative with no leading slash; links out are plain https links', () => {
  let out = 0;
  for (const e of els) for (const k of ['src', 'href']) {
    const u = e.attrs[k]; if (u === undefined) continue;
    if (e.tag === 'a' && /^https:\/\//.test(u)) { out++; assert.ok(!('target' in e.attrs) && !('rel' in e.attrs), 'links out are plain in the markup'); continue; }
    assert.ok(u.startsWith('#') || u.startsWith('data:') || /^assets\/[\w./-]+$/.test(u), k + '="' + u + '"');
  }
  return out + ' links to other sites';
});
check('there is no Paste button, and no form submits anywhere', () => {
  for (const b of H.all(root, e => e.tag === 'button')) { assert.ok(!/paste/i.test(H.text(b)), 'a Paste button'); assert.strictEqual(b.attrs.type, 'button', 'every button is type="button": #' + b.attrs.id); }
  // No <form> at all: a sandboxed frame without allow-forms blocks a submission before any script sees it.
  assert.strictEqual(H.all(root, e => e.tag === 'form').length, 0, 'the page has no form element');
});
check('every control has a label', () => {
  const labels = new Set(H.all(root, e => e.tag === 'label').map(l => l.attrs.for));
  for (const e of H.all(root, x => ['input', 'select', 'textarea'].includes(x.tag))) assert.ok(labels.has(e.attrs.id) || e.attrs['aria-label'], 'no label for #' + e.attrs.id);
  for (const l of labels) assert.ok(ids.includes(l), 'label for a missing control: ' + l);
});
check('the first screen\'s rows equal the recorded samples', () => {
  const rows = require('../../tools/hero_rows.js'), want = rows.rows(rows.example());
  const got = H.all(H.byId(root, 'proof'), e => e.tag === 'li');
  assert.strictEqual(got.length, 5);
  want.forEach((w, i) => {
    assert.strictEqual(got[i].attrs['data-step'], String(w.step));
    assert.strictEqual(H.text(H.all(got[i], e => H.hasClass(e, 't'))[0]).replace(/\n$/, ''), w.text.replace(/\n/g, '\u00B6'), 'row ' + w.step);
    assert.ok(H.text(H.all(got[i], e => H.hasClass(e, 'vh'))[0]).includes('was ' + w.sure + '% sure'), 'row ' + w.step + ' average');
    assert.strictEqual(Array.from(w.text).length, 30);
  });
  assert.ok(html.includes('One real model, made of 30,528 numbers'));
});
check('diagrams: four hand-drawn SVGs, each with a role, a label and a caption, and nothing executable inside', () => {
  const svgs = H.all(root, e => e.tag === 'svg');
  assert.strictEqual(svgs.length, 4);
  for (const s of svgs) {
    assert.strictEqual(s.attrs.role, 'img'); assert.ok(s.attrs['aria-label'].length > 80 && s.attrs.viewBox);
    assert.strictEqual(H.all(s, e => ['script', 'style', 'foreignObject'].includes(e.tag)).length, 0);
    const fig = ancestors(s).find(a => a.tag === 'figure'); assert.ok(fig && H.all(fig, e => e.tag === 'figcaption').length === 1);
    assert.ok(H.text(H.all(fig, e => e.tag === 'figcaption')[0]).includes('diagram'), 'labelled as a diagram');
    assert.ok(H.all(s, e => e.tag === 'text').length >= 8);
  }
  assert.deepStrictEqual(svgs.map(s => ancestors(s).find(a => a.tag === 'section' && /^stage-/.test(a.attrs.id)).attrs.id), ['stage-4', 'stage-5', 'stage-7', 'stage-12']);
  // the stage 4 diagram shows the real token numbers of "The cat"
  const E = require(path.join(SITE, 'assets', 'js', 'mfs-engine.js'))(Float32Array);
  const want = Array.from(E.encode('The cat', E.makeStoi(E.builtinVocab()))).map(String);
  const shown = H.all(svgs[0], e => e.tag === 'text').map(t => H.text(t).trim()).filter(t => /^\d+$/.test(t));
  assert.deepStrictEqual(shown.slice(0, 7), want);
});
check('every stage has a story, figures at industrial scale, a device panel, and its figure', () => {
  const deeper = [];
  for (let i = 1; i <= 12; i++) {
    const st = H.byId(root, 'stage-' + i);
    for (const c of ['story', 'industrial', 'device']) assert.strictEqual(H.all(st, e => H.hasClass(e, c)).length, 1, 'stage ' + i + ' .' + c);
    assert.ok(H.all(st, e => e.tag === 'h3' && H.text(e).includes('On this device')).length === 1 && H.all(st, e => e.tag === 'h3' && H.text(e).includes('At industrial scale')).length === 1);
    if (H.all(st, e => H.hasClass(e, 'deeper')).length) deeper.push(i);
    assert.ok(H.all(H.all(st, e => H.hasClass(e, 'device'))[0], e => H.hasClass(e, 'tag')).length === 1, 'stage ' + i + ' says whether its panel is live or recorded');
  }
  assert.deepStrictEqual(deeper, [4, 5, 7, 8, 10, 12]);
});
check('the page\'s own text stays inside the two fonts\' character sets', () => {
  const bad = new Set();
  for (const ch of html) { const c = ch.codePointAt(0); if (!(c === 10 || (c >= 0x20 && c <= 0x7E) || (c >= 0xA0 && c <= 0xFF && c !== 0xAD && c !== 0xB5))) bad.add('U+' + c.toString(16).toUpperCase()); }
  assert.deepStrictEqual(Array.from(bad), []);
});
check('the privacy statement and the paste note are present word for word', () => {
  assert.ok(H.text(H.byId(root, 'privacy')).includes('This page makes no network requests after it has loaded. It uses no analytics, trackers or cookies, and it stores nothing on your device. It never sends or saves what you type, paste or drop into it, or a model trained on your own text. That also means a page update or a reload clears them.'));
  assert.ok(H.text(H.byId(root, 'lab-step-2')).includes('This page never sends or saves what you paste (see Privacy). Characters outside the page\'s fonts are shown in your device\'s own font.'));
  assert.ok(H.text(H.byId(root, 'answers')).includes('A model is the way it is because of four things: the text it learned from, the task it was trained on, the tuning that came after, and the settings used when it answers.'));
  assert.ok(H.text(H.byId(root, 'top')).includes('Every AI model starts as noise. Training turns it into language.'));
});
finish();
