// Prints the five rows of the first screen as HTML, from the recorded example model.
// Paste the output into index.html (between the "hero rows" comments) after re-training the example.
// tests/lint/html.js fails if the page and the record disagree.
//
//   node tools/hero_rows.js
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
function example() {
  const ctx = {}; ctx.self = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'site', 'assets', 'data', 'example-model.js'), 'utf8'), ctx);
  return ctx.MFS.data.example;
}
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const STEPS = [0, 50, 400, 1200, 6000], CHARS = 30;
function rows(ex) {
  return STEPS.map(step => {
    const s = ex.samples.find(x => x.step === step);
    const chars = Array.from(s.text).slice(0, CHARS), probs = s.probs.slice(0, CHARS - s.promptLen);
    const sure = Math.round(100 * probs.reduce((a, b) => a + b, 0) / probs.length);
    const n = step.toLocaleString('en-US');
    return { step, text: chars.join(''), sure,
      html: '<li class="row" data-step="' + step + '"><span class="n">' + n + '</span><span class="t">' + esc(chars.join('').replace(/\n/g, '\u00B6')) +
        '</span><span class="vh">After ' + n + ' training steps the model was ' + sure + '% sure of each letter on average.</span></li>' };
  });
}
if (require.main === module) for (const r of rows(example())) console.log(r.html);
module.exports = { rows, example, STEPS, CHARS };
