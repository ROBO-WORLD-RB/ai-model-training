// Shared helpers for the engine tests.
'use strict';
const path = require('path');
const engineFactory = require(path.join(__dirname, '..', '..', 'site', 'assets', 'js', 'mfs-engine.js'));
const SITE = path.join(__dirname, '..', '..', 'site');

// A deterministic plain-English filler text of exactly n characters, one paragraph, no repeats to remove.
function filler(n, seed) {
  const E = engineFactory(Float32Array), rand = E.mulberry32(seed || 7);
  const words = ['the', 'river', 'runs', 'past', 'a', 'small', 'bridge', 'and', 'two', 'goats', 'watch', 'old', 'boats', 'drift', 'under', 'green', 'trees', 'while', 'children', 'sing'];
  let s = '';
  while (s.length < n) s += words[Math.floor(rand() * words.length)] + (rand() < 0.12 ? '. ' : ' ');
  return s.slice(0, n - 1) + '.';
}
// Loads the site's data files (they assign into MFS.data) without a browser.
function loadData(names) {
  const vm = require('vm'), fs = require('fs');
  const ctx = { MFS: { data: {} } }; ctx.window = ctx; ctx.self = ctx;
  vm.createContext(ctx);
  for (const n of names) vm.runInContext(fs.readFileSync(path.join(SITE, 'assets', 'data', n), 'utf8'), ctx, { filename: n });
  return ctx.MFS.data;
}
const DEFAULT_CFG = { ctx: 32, width: 32, heads: 4, layers: 2 };
module.exports = { engineFactory, filler, loadData, SITE, DEFAULT_CFG };
