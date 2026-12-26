// Done means done: no TODOs or placeholders, and no control without a handler and a test.
'use strict';
const { H, ROOT, SITE, root, check, finish, assert, fs, path, files } = require('./_lint.js');
const read = (dir, re) => files(path.join(ROOT, dir), '').filter(f => re.test(f)).map(f => ({ f: dir + '/' + f, s: fs.readFileSync(path.join(ROOT, dir, f), 'utf8') }));
check('no TODO, FIXME or placeholder text in site/ or kit/', () => {
  const src = read('site', /\.(html|css|js)$/).filter(x => !/assets\/data\/(text-|example-model|kit-files)/.test(x.f)).concat(read('kit', /\.(py|md)$/));
  for (const x of src) for (const w of [/\bTODO\b/, /\bFIXME\b/, /\bXXX\b/, /lorem ipsum/i, /\bTBD\b/, /coming soon/i, /not implemented/i, /placeholder/i]) assert.ok(!w.test(x.s), x.f + ' contains ' + w);
  return src.length + ' files';
});
check('every button has a handler in the scripts and appears in a page test', () => {
  const js = read('site/assets/js', /\.js$/).map(x => x.s).join('\n'), tests = read('tests/page', /\.spec\.js$/).map(x => x.s).join('\n');
  const buttons = H.all(root, e => e.tag === 'button');
  for (const b of buttons) {
    const id = b.attrs.id, form = b.attrs.type === 'submit' ? (function up(n) { return !n ? null : n.tag === 'form' ? n : up(n.parent); })(b) : null;
    if (form) assert.ok(js.includes("$('" + form.attrs.id + "').addEventListener('submit'"), 'no submit handler for #' + form.attrs.id);
    else assert.ok(new RegExp("\\$\\('" + id + "'\\)(\\.addEventListener\\('click'|, \\{|, )").test(js), 'no click handler for #' + id);
    assert.ok(tests.includes('#' + id), 'no page test touches #' + id);
  }
  for (const c of H.all(root, e => ['input', 'select', 'textarea'].includes(e.tag))) assert.ok(js.includes("'" + c.attrs.id + "'") || /^(l12|s12)-(n|temp|topk|prompt)$/.test(c.attrs.id) || /^(l4|s4)-input$/.test(c.attrs.id) || /^run-prompt$/.test(c.attrs.id), 'the scripts never read #' + c.attrs.id);
  return buttons.length + ' buttons';
});
check('every id the scripts look up exists in the page', () => {
  const ids = new Set(H.all(root, e => e.attrs.id !== undefined).map(e => e.attrs.id));
  const js = read('site/assets/js', /\.js$/);
  for (const x of js) for (const m of x.s.matchAll(/\$\('([\w-]+)'\)/g)) assert.ok(ids.has(m[1]), x.f + ' looks for #' + m[1]);
  for (const x of js) for (const m of x.s.matchAll(/(?:text|tag|rows)\('(d\d+-[\w-]+)'/g)) assert.ok(ids.has(m[1]), x.f + ' looks for #' + m[1]);
});
finish();
