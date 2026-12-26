// Runs the kit README's five commands, exactly as written, in a copy of kit/, and checks what they produce:
// the files, the learning criteria for the quick preset (from evaluate.py --json), and a served reply.
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { spawnSync, spawn } = require('child_process');
const assert = require('node:assert');
const KIT = path.join(__dirname, '..', 'kit');

function commands() {
  const readme = fs.readFileSync(path.join(KIT, 'README.md'), 'utf8');
  const section = readme.slice(readme.indexOf('## The five commands'), readme.indexOf('## Your own text'));
  const out = [];
  for (const m of section.matchAll(/```\n(python (prepare|train|evaluate|sample|serve)\.py[^\n]*)\n```/g)) out.push({ line: m[1], name: m[2] });
  return out;
}
function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const name of fs.readdirSync(from)) {
    if (name === '__pycache__' || /^run/.test(name)) continue;
    const a = path.join(from, name), b = path.join(to, name);
    if (fs.statSync(a).isDirectory()) copyDir(a, b); else fs.copyFileSync(a, b);
  }
}
const post = (port, body) => new Promise((resolve, reject) => {
  const data = Buffer.from(JSON.stringify(body));
  const req = http.request({ host: '127.0.0.1', port, path: '/generate', method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': data.length } }, res => {
    let s = ''; res.on('data', c => { s += c; }); res.on('end', () => resolve({ status: res.statusCode, body: s }));
  });
  req.on('error', reject); req.end(data);
});

(async () => {
  const cmds = commands(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mfs-kit-readme-')), t0 = Date.now();
  assert.deepStrictEqual(cmds.map(c => c.name), ['prepare', 'train', 'evaluate', 'sample', 'serve'], 'the README gives the five commands in stage order');
  copyDir(KIT, dir);
  const times = {};
  try {
    for (const c of cmds.slice(0, 4)) {
      const t = Date.now(), r = spawnSync(c.line, { cwd: dir, shell: true, encoding: 'utf8', timeout: 480000 });
      times[c.name] = (Date.now() - t) / 1000;
      assert.strictEqual(r.status, 0, c.line + '\n' + r.stderr);
      console.log('ok   ' + c.line + '   (' + times[c.name].toFixed(1) + ' s)');
      if (c.name === 'prepare') assert.ok(/Split: 108043 for training, 12005 held back/.test(r.stdout) && fs.existsSync(path.join(dir, 'run', 'data.json')));
      if (c.name === 'train') { assert.ok(/Model: 30528 weights/.test(r.stdout) && /Done: 1200 steps/.test(r.stdout)); for (const f of ['ckpt.pt', 'model.json', 'log.csv']) assert.ok(fs.existsSync(path.join(dir, 'run', f)), f); }
      if (c.name === 'evaluate') assert.ok(/Loss on unseen text \(held-out\):\s+\d\.\d{4}/.test(r.stdout) && /Real words: \d+ of every 100/.test(r.stdout), r.stdout);
      if (c.name === 'sample') assert.ok(r.stdout.startsWith('The ') && Array.from(r.stdout.trimEnd()).length >= 150, r.stdout);
    }
    // the learning criterion, from the kit's own measures
    const ev = spawnSync('python evaluate.py --run run --json', { cwd: dir, shell: true, encoding: 'utf8', timeout: 120000 });
    assert.strictEqual(ev.status, 0, ev.stderr);
    const m = JSON.parse(ev.stdout), b = m.baselines;
    console.log('     quick preset: unseen-text loss ' + m.heldOut.toFixed(4) + ', pair counting ' + b.bigram.toFixed(4) + ', by frequency ' + b.unigram.toFixed(4) + ', equal ' + b.uniform.toFixed(4) + ', real-word share ' + m.wordShare.toFixed(3) + ' over ' + m.words + ' words');
    assert.ok(m.heldOut < b.bigram && b.bigram < b.unigram && b.unigram < b.uniform, 'the model beats pair counting, which beats the other two');
    assert.ok(m.wordShare >= 0.40, 'real-word share ' + m.wordShare);
    assert.strictEqual(m.parameters, 30528);
    const st = spawnSync('python -c "import json,torch,model as M,evaluate as E; d=json.load(open(\'run/data.json\',encoding=\'utf-8\')); torch.manual_seed(1337); m=M.GPT({\'vocab\':66,\'ctx\':32,\'width\':32,\'heads\':4,\'layers\':2,\'mlp\':4}); print(json.dumps(E.measure(m, M.CharTokenizer(d[\'itos\']), d, 8)[\'wordShare\']))"', { cwd: dir, shell: true, encoding: 'utf8', timeout: 120000 });
    assert.strictEqual(st.status, 0, st.stderr);
    console.log('     real-word share of an untrained model: ' + st.stdout.trim());
    assert.ok(Number(st.stdout) < 0.10, 'share at the start ' + st.stdout);
    // the model file made by the kit loads in the site's engine
    const E = require(path.join(__dirname, '..', 'site', 'assets', 'js', 'mfs-engine.js'))(Float32Array);
    const v = E.validateFile(fs.readFileSync(path.join(dir, 'run', 'model.json'), 'utf8'));
    assert.strictEqual(v.ok, true, v.error); assert.strictEqual(v.flat.length, 30528); assert.strictEqual(v.provenance.madeBy, 'kit');
    // serve
    const serve = cmds[4], t = Date.now();
    const child = spawn(serve.line, { cwd: dir, shell: true, detached: true });
    let out = ''; child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; });
    try {
      for (let i = 0; i < 150 && !/Serving on http:\/\/127\.0\.0\.1:8000/.test(out); i++) await new Promise(r => setTimeout(r, 100));
      assert.ok(/Serving on http:\/\/127\.0\.0\.1:8000/.test(out), 'the server started: ' + out);
      const r = await post(8000, { prompt: 'The ', tokens: 80 });
      times.serve = (Date.now() - t) / 1000;
      const reply = JSON.parse(r.body);
      assert.strictEqual(r.status, 200); assert.strictEqual(Array.from(reply.text).length, 80); assert.strictEqual(reply.tokens, 80);
      console.log('ok   ' + serve.line + '   (answered after ' + times.serve.toFixed(1) + ' s): ' + JSON.stringify(reply.text.slice(0, 50)));
    } finally { try { process.kill(-child.pid, 'SIGTERM'); } catch (e) { /* already stopped */ } }
    const total = (Date.now() - t0) / 1000;
    console.log('     all five commands and the checks: ' + total.toFixed(1) + ' s (limit 600)');
    assert.ok(total <= 600);
    console.log('# kit README: passed');
  } catch (e) { console.log('FAIL kit README\n     ' + String(e && e.stack || e).split('\n').slice(0, 6).join('\n     ')); process.exitCode = 1; }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
})();
