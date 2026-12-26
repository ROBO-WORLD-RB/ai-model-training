// Shared by the lint scripts: the parsed page, a tiny check runner.
'use strict';
const fs = require('fs'), path = require('path');
const H = require('../../tools/count_words.js');
const ROOT = path.join(__dirname, '..', '..'), SITE = path.join(ROOT, 'site');
const html = fs.readFileSync(path.join(SITE, 'index.html'), 'utf8');
let pass = 0, fail = 0;
function check(name, fn) {
  try { const note = fn(); pass++; console.log('ok   ' + name + (note ? ' (' + note + ')' : '')); }
  catch (e) { fail++; console.log('FAIL ' + name + '\n     ' + String(e && e.message || e).split('\n').slice(0, 8).map(l => l.slice(0, 300)).join('\n     ')); }
}
function finish() { console.log('# ' + pass + ' passed, ' + fail + ' failed'); process.exitCode = fail ? 1 : 0; }
function files(dir, rel) { let out = []; for (const n of fs.readdirSync(dir).sort()) { const f = path.join(dir, n), r = rel ? rel + '/' + n : n; if (fs.statSync(f).isDirectory()) out = out.concat(files(f, r)); else out.push(r); } return out; }
const ancestors = n => { const out = []; for (let x = n.parent; x; x = x.parent) out.push(x); return out; };
module.exports = { H, ROOT, SITE, html, root: H.parse(html), check, finish, files, ancestors, assert: require('node:assert'), fs, path };
