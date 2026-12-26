// Colour contrast, computed from the tokens in site.css (WCAG 2.x relative luminance).
'use strict';
const { SITE, check, finish, assert, fs, path } = require('./_lint.js');
const css = fs.readFileSync(path.join(SITE, 'assets', 'css', 'site.css'), 'utf8');
const lum = h => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const tokens = block => { const t = {}; for (const m of block.matchAll(/--([\w-]+):\s*(#[0-9A-Fa-f]{6})\s*;/g)) t[m[1]] = m[2]; return t; };
const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')));
const media = css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf(':root[data-theme="dark"]'));
const dark = tokens(css.slice(css.indexOf(':root[data-theme="dark"]'), css.indexOf('/* ------------------------------------------------------------------ base')));
check('the theme blocks are set up as the platform asks', () => {
  assert.ok(/^:root \{\s+color-scheme: light;/m.test(css) && media.includes(':root:not([data-theme="light"])') && media.includes('color-scheme: dark'));
  assert.deepStrictEqual(tokens(media), dark, 'the two dark blocks must be identical');
  assert.strictEqual(Object.keys(light).length, 14); assert.deepStrictEqual(Object.keys(dark), Object.keys(light));
  assert.ok(/body \{[^}]*background: var\(--paper\)/.test(css));
  const raw = css.slice(css.indexOf('/* ------------------------------------------------------------------ base')).match(/#[0-9A-Fa-f]{3,8}\b/g);
  assert.strictEqual(raw, null, 'every colour outside the token blocks comes from a token');
});
for (const [name, t] of [['light', light], ['dark', dark]]) {
  check(name + ' theme: text colours reach 4.5 to 1 on paper, band and surface; borders reach 3 to 1', () => {
    let worst = 99, where = '';
    for (const fg of ['ink', 'ink-2', 'accent', 'mark', 'good', 'warn', 'critical']) for (const bg of ['paper', 'band', 'surface']) {
      const r = ratio(t[fg], t[bg]); if (r < worst) { worst = r; where = fg + ' on ' + bg; }
      assert.ok(r >= 4.5, fg + ' on ' + bg + ': ' + r.toFixed(2));
    }
    for (const bg of ['paper', 'band', 'surface']) assert.ok(ratio(t.edge, t[bg]) >= 3, 'edge on ' + bg + ': ' + ratio(t.edge, t[bg]).toFixed(2));
    assert.ok(ratio(t['on-accent'], t.accent) >= 4.5); assert.ok(ratio(t.ink, t['accent-soft']) >= 7); assert.ok(ratio(t['ink-2'], t['accent-soft']) >= 4.5);
    assert.ok(ratio(t.accent, t['accent-soft']) >= 3, 'accent outline on accent-soft');
    return 'lowest text contrast ' + worst.toFixed(2) + ' (' + where + ')';
  });
}
finish();
