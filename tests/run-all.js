// Runs every test suite in order and exits non-zero if any fails.
//
//   node tests/run-all.js            the fast suites (about 8 minutes on two cores)
//   node tests/run-all.js --slow     also: the throttled full run, a full re-training of the example model,
//                                    the kit's own quick-run test and the timing guard (about 8 minutes more)
//   node tests/run-all.js --only=page    run only the suites whose name contains "page" (or "engine", "kit", "lint", ...)
//
// Needs Node 22, Python 3 with PyTorch, Google Chrome at /usr/bin/google-chrome and Playwright at
// /opt/npm-tools/node_modules/playwright (see tests/page/_util.js to point it elsewhere), and `npm install` in tests/.
'use strict';
const { spawnSync } = require('child_process'), path = require('path'), fs = require('fs');
const ROOT = path.join(__dirname, '..'), SLOW = process.argv.includes('--slow');
const only = (process.argv.find(a => a.startsWith('--only=')) || '').slice(7);
const env = Object.assign({}, process.env, SLOW ? { MFS_SLOW: '1' } : {});
const engine = fs.readdirSync(path.join(__dirname, 'engine')).filter(f => f.endsWith('.test.js')).sort().map(f => 'tests/engine/' + f);
const page = n => ['page: ' + n, 'node', ['tests/page/' + n + '.spec.js'].concat(SLOW && n === 'speed' ? ['--slow'] : []), ROOT];

const suites = [
  ['engine: unit tests (gradients, sanity, sizes, files, text, edges, the default run, parity fixture)', 'node', ['--test'].concat(engine), ROOT],
  ['tools: the packed kit is up to date', 'node', ['tools/pack_kit.js', '--check'], ROOT],
  ['tools: the example model reproduces (first 300 steps and the shipped weights\' scores)', 'node', ['tools/train_example.js', '--check-prefix'], ROOT],
  SLOW ? ['tools: the example model reproduces byte for byte (all 6,000 steps)', 'node', ['tools/train_example.js', '--check'], ROOT] : null,
  ['kit: unit tests' + (SLOW ? ' with the full quick run' : ''), 'python3', ['-m', 'unittest', 'discover', '-s', 'tests'], path.join(ROOT, 'kit')],
  ['kit: the README\'s five commands, as written', 'node', ['tests/kit-readme.js'], ROOT],
  ['lint: document rules', 'node', ['tests/lint/html.js'], ROOT],
  ['lint: fact trail', 'node', ['tests/lint/facts.js'], ROOT],
  ['lint: words', 'node', ['tests/lint/words.js'], ROOT],
  ['lint: weight and files', 'node', ['tests/lint/weight.js'], ROOT],
  ['lint: nothing unfinished', 'node', ['tests/lint/todo.js'], ROOT],
  ['lint: contrast', 'node', ['tests/lint/contrast.js'], ROOT],
  page('actions'), page('story'), page('determinism'), page('speed'), page('hosting'), page('privacy'), page('snapshot'), page('kit'), page('a11y'), page('responsive')
].filter(Boolean).filter(s => !only || s[0].includes(only));

const t0 = Date.now(); let failed = 0;
const NOISE = /agent-proxy|accounts\.google\.com|Allowed domains|allowed officially|\.ccr\/README|Free plan/;
for (const [name, cmd, args, cwd] of suites) {
  const t = Date.now(), r = spawnSync(cmd, args, { cwd, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 30 * 60 * 1000 });
  const out = ((r.stdout || '') + (r.stderr || '')).split('\n').filter(l => !NOISE.test(l));
  const ok = r.status === 0;
  if (!ok) failed++;
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + '  (' + ((Date.now() - t) / 1000).toFixed(1) + ' s)');
  // always show the measured lines; on failure show the end of the output
  const measured = out.filter(l => /^# (tests|pass|fail|skipped) |^# \d+ passed|^ {5}\S|^# (gradcheck|default run|memorise|int32|parity)|^(gradcheck|check-prefix|check:|kit-files)|^Ran \d+ tests|^OK|^parity:|kit quick run/.test(l));
  for (const l of (ok ? measured : out.slice(-40))) console.log('        ' + l.slice(0, 400));
}
console.log((failed ? 'FAILED: ' + failed + ' of ' : 'ALL PASSED: ') + suites.length + ' suites' + (SLOW ? ' (with the slow checks)' : '') + ' in ' + ((Date.now() - t0) / 1000).toFixed(0) + ' s');
process.exit(failed ? 1 : 0);
