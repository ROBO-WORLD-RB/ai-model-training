// Shared by the page tests: a small static server that can set headers and logs every request,
// the browser launch, and helpers that wait on the lab's own state attributes.
'use strict';
const http = require('http'), fs = require('fs'), path = require('path');
// Change these two paths if Playwright or Chrome live elsewhere on your machine.
const PLAYWRIGHT = process.env.MFS_PLAYWRIGHT || '/opt/npm-tools/node_modules/playwright', CHROME = process.env.MFS_CHROME || '/usr/bin/google-chrome';
const { chromium } = require(PLAYWRIGHT);
const SITE = path.join(__dirname, '..', '..', 'site');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };

// opts: {prefix: '/nested/path', headers: {...} or (urlPath) => ({...}), extra: {'/path': {type, body}}, throttleBps}
function serve(opts) {
  opts = opts || {};
  const prefix = opts.prefix || '', requests = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    requests.push({ method: req.method, path: url.pathname, time: Date.now() });
    const extra = opts.extra && opts.extra[url.pathname];
    if (extra) { res.writeHead(200, Object.assign({ 'Content-Type': extra.type }, extra.headers || {})); res.end(extra.body); return; }
    if (!url.pathname.startsWith(prefix + '/')) { res.writeHead(404); res.end('not found'); return; }
    let rel = decodeURIComponent(url.pathname.slice(prefix.length + 1)) || 'index.html';
    const file = path.join(SITE, rel);
    if (!file.startsWith(SITE) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
    const head = Object.assign({ 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' },
      typeof opts.headers === 'function' ? opts.headers(url.pathname) : opts.headers || {});
    const body = fs.readFileSync(file);
    res.writeHead(200, head);
    if (!opts.throttleBps) { res.end(body); return; }
    queue.push({ res, body, o: 0 }); pump();
  });
  // One shared bandwidth limit for every connection: each 50 ms tick sends bps/8/20 bytes in all, shared out in turn.
  const queue = []; let timer = null;
  function pump() {
    if (timer) return;
    timer = setInterval(() => {
      let budget = Math.floor(opts.throttleBps / 8 / 20);
      while (budget > 0 && queue.length) {
        const share = Math.max(256, Math.ceil(budget / queue.length)), q = queue.shift(), n = Math.min(share, budget, q.body.length - q.o);
        q.res.write(q.body.subarray(q.o, q.o + n)); q.o += n; budget -= n;
        if (q.o >= q.body.length) q.res.end(); else queue.push(q);
      }
      if (!queue.length) { clearInterval(timer); timer = null; }
    }, 50);
  }
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => {
    const port = server.address().port;
    resolve({ port, origin: 'http://127.0.0.1:' + port, url: 'http://127.0.0.1:' + port + prefix + '/index.html', requests, close: () => new Promise(r => server.close(r)) });
  }));
}
async function launch() {
  // The browser is cut off from every host but this machine, so that neither the page nor Chrome's own
  // background services can reach the network during a test.
  return chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--disable-background-networking', '--disable-sync', '--disable-component-update', '--no-first-run', '--disable-default-apps',
    '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'] });
}
// A page that records console errors and page errors. Returns {page, errors}.
async function open(browser, url, opts) {
  opts = opts || {};
  const context = await browser.newContext({ viewport: opts.viewport || { width: 1280, height: 900 }, colorScheme: opts.colorScheme || 'light', reducedMotion: opts.reducedMotion || 'no-preference', hasTouch: !!opts.touch, acceptDownloads: true });
  const page = await context.newPage(), errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  if (opts.init) await page.addInitScript(opts.init);
  if (opts.throttle) { const cdp = await context.newCDPSession(page); await cdp.send('Emulation.setCPUThrottlingRate', { rate: opts.throttle }); }
  await page.goto(url, { waitUntil: 'load' });
  if (opts.ready !== false) await ready(page, opts.readyTimeout);
  return { page, errors, context };
}
const ready = (page, timeout) => page.waitForFunction(() => document.documentElement.dataset.boot === 'ready', null, { timeout: timeout || 60000 });
const state = page => page.evaluate(() => { const e = document.getElementById('run-state'); return { state: e.dataset.state, step: Number(e.dataset.step), busy: e.dataset.busy === '1' }; });
const waitState = (page, s, timeout) => page.waitForFunction(want => { const e = document.getElementById('run-state'); return e.dataset.state === want && e.dataset.busy === '0'; }, s, { timeout: timeout || 120000 });
const idle = (page, timeout) => page.waitForFunction(() => { const e = document.getElementById('run-state'); return e.dataset.busy === '0' && e.dataset.state !== 'running'; }, null, { timeout: timeout || 120000 });
// Runs fn(t) as one named check, prints the result and counts failures.
const results = { pass: 0, fail: 0 };
async function check(name, fn) {
  if (process.env.MFS_ONLY && !name.includes(process.env.MFS_ONLY)) return;   // run one check by part of its name
  const t0 = Date.now();
  try { await fn(); results.pass++; console.log('ok   ' + name + ' (' + ((Date.now() - t0) / 1000).toFixed(1) + ' s)'); }
  catch (e) { results.fail++; console.log('FAIL ' + name + '\n     ' + String(e && e.stack || e).split('\n').slice(0, 14).map(l => l.slice(0, 400)).join('\n     ')); }
}
function finish() {
  console.log('# ' + results.pass + ' passed, ' + results.fail + ' failed'); process.exitCode = results.fail ? 1 : 0;
  // A check that fails half-way can leave its own test server listening, which would keep this process alive.
  // The timer fires only in that case (it does not itself keep the process alive).
  setTimeout(() => process.exit(results.fail ? 1 : 0), 1500).unref();
}
const assert = require('node:assert');
module.exports = { serve, launch, open, ready, state, waitState, idle, check, finish, assert, SITE, results };
