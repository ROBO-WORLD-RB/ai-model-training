// Accessibility: an automated scan in both themes, a keyboard-only walk through the lab, and the chart's text equivalent.
'use strict';
const U = require('./_util.js'), { check, assert } = U, fs = require('fs'), path = require('path');
const AXE = fs.readFileSync(path.join(__dirname, '..', 'node_modules', 'axe-core', 'axe.min.js'), 'utf8');

async function scan(page, label) {
  await page.evaluate(AXE);
  await page.evaluate(() => window.scrollTo(0, 0));   // otherwise whatever sits under the sticky stage strip counts as an obscured target
  const r = await page.evaluate(() => window.axe.run(document, { resultTypes: ['violations'], runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } }));
  const bad = r.violations.filter(v => v.impact === 'serious' || v.impact === 'critical');
  const minor = r.violations.filter(v => v.impact !== 'serious' && v.impact !== 'critical');
  console.log('     ' + label + ': ' + r.passes.length + ' rules passed, ' + bad.length + ' serious or critical, ' + minor.length + ' lesser' + (minor.length ? ' (' + minor.map(v => v.id + ' x' + v.nodes.length).join(', ') + ')' : ''));
  assert.deepStrictEqual(bad.map(v => v.id + ' (' + v.impact + '): ' + v.nodes.slice(0, 3).map(n => n.target.join(' ') + ' :: ' + String(n.failureSummary).replace(/\s+/g, ' ').slice(0, 260)).join(' | ')), []);
}
// Presses Tab (or Shift+Tab) until the element with this id has focus. Fails if it is not reached.
async function tabTo(page, id, back, limit) {
  for (let i = 0; i < (limit || 220); i++) {
    if (await page.evaluate(() => document.activeElement && document.activeElement.id) === id) return i;
    await page.keyboard.press(back ? 'Shift+Tab' : 'Tab');
  }
  if (await page.evaluate(() => document.activeElement && document.activeElement.id) === id) return limit || 220;
  throw new Error('the keyboard never reached #' + id + '; focus is on #' + await page.evaluate(() => document.activeElement && (document.activeElement.id || document.activeElement.tagName)));
}
const focusRing = page => page.evaluate(() => { const s = getComputedStyle(document.activeElement); return s.outlineStyle + ' ' + s.outlineWidth; });

(async () => {
  const srv = await U.serve(), browser = await U.launch();

  for (const [name, opts, attr] of [['light theme', { colorScheme: 'light' }, null], ['dark theme (system setting)', { colorScheme: 'dark' }, null], ['dark theme (set by the viewer on a light system)', { colorScheme: 'light' }, 'dark'],
    ['light theme on a 360 px phone', { colorScheme: 'light', viewport: { width: 360, height: 640 }, touch: true }, null], ['dark theme on a 360 px phone', { colorScheme: 'dark', viewport: { width: 360, height: 640 }, touch: true }, null]]) {
    await check('automated scan, ' + name + ': no serious or critical issue', async () => {
      const { page, errors, context } = await U.open(browser, srv.url, opts);
      if (attr) await page.evaluate(a => document.documentElement.setAttribute('data-theme', a), attr);
      const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      assert.strictEqual(bg, name.startsWith('light') ? 'rgb(246, 248, 244)' : 'rgb(14, 20, 17)', 'the theme is applied: ' + bg);
      await scan(page, 'as loaded');
      // and again with results on screen: a short run, the evaluation bars, the 8-bit bars, an error note, your-own-text box
      await page.click('#btn-create'); await page.waitForFunction(() => MFS.lab.step === 0 && MFS.lab.path === 'full' && !MFS.lab.busy);
      await page.fill('#h-steps', '60'); await page.click('#btn-start'); await U.waitState(page, 'complete', 60000);
      await page.click('#btn-quant'); await page.waitForFunction(() => MFS.lab.results.quant && !MFS.lab.busy, null, { timeout: 60000 });
      await page.check('#t-own'); await page.click('#btn-use-own'); await page.click('#btn-inspect');
      await page.fill('#l12-n', '0'); await page.click('#l12-go'); await page.fill('#l12-n', '40'); await page.click('#l12-go');
      await page.waitForFunction(() => document.getElementById('l12-out').dataset.tokens === '40');
      await scan(page, 'after a run');
      assert.deepStrictEqual(errors, []);
      await context.close();
    });
  }

  await check('a viewer\'s light setting wins over a dark system, and colours come from the tokens in both', async () => {
    const { page, context } = await U.open(browser, srv.url, { colorScheme: 'dark' });
    const read = () => page.evaluate(() => ({ body: getComputedStyle(document.body).backgroundColor, line: getComputedStyle(document.querySelector('#run-chart .c-held')).stroke, bar: getComputedStyle(document.querySelector('#proof .ch:not(.given)'), '::after').backgroundColor, scheme: getComputedStyle(document.documentElement).colorScheme }));
    const dark = await read();
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
    const light = await read();
    assert.deepStrictEqual(dark, { body: 'rgb(14, 20, 17)', line: 'rgb(157, 178, 255)', bar: 'rgb(157, 178, 255)', scheme: 'dark' });
    assert.deepStrictEqual(light, { body: 'rgb(246, 248, 244)', line: 'rgb(27, 63, 191)', bar: 'rgb(27, 63, 191)', scheme: 'light' });
    await context.close();
  });

  await check('keyboard only: choose a text, train, pause, generate, open a kit file', async () => {
    const { page, errors, context } = await U.open(browser, srv.url);
    await page.keyboard.press('Tab');
    assert.strictEqual(await page.evaluate(() => document.activeElement.className), 'skip', 'the first Tab lands on the skip link');
    assert.ok(await page.evaluate(() => document.activeElement.getBoundingClientRect().top >= 0), 'and the skip link is on screen');
    await page.keyboard.press('Enter');
    assert.ok(await page.evaluate(() => location.hash === '#lab' && document.getElementById('lab').getBoundingClientRect().top < 200));
    // choose a text with the arrow keys
    await tabTo(page, 't-synth'); assert.ok(/solid 2px/.test(await focusRing(page)), 'visible focus on the radio');
    await page.keyboard.press('ArrowDown');
    await page.waitForFunction(() => MFS.lab.text.textId === 'aesop');
    await page.keyboard.press('ArrowUp');
    await page.waitForFunction(() => MFS.lab.text.textId === 'synth');
    // create a model and start training
    await tabTo(page, 'btn-create'); assert.ok(/solid 2px/.test(await focusRing(page)));
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => MFS.lab.step === 0 && MFS.lab.path === 'full' && !MFS.lab.busy);
    await tabTo(page, 'btn-start'); await page.keyboard.press('Enter');
    await page.waitForFunction(() => MFS.lab.state === 'running' && MFS.lab.step >= 30, null, { timeout: 30000 });
    assert.strictEqual(await page.evaluate(() => document.activeElement.id), 'btn-start', 'focus stays where the visitor left it');
    // pause
    const back = await tabTo(page, 'btn-pause', true); await page.keyboard.press('Enter');
    await U.waitState(page, 'paused');
    assert.strictEqual(await page.evaluate(() => document.activeElement.id), 'btn-pause'); assert.strictEqual(await page.textContent('#btn-pause'), 'Resume');
    // generate from the prompt box under the run panel
    await tabTo(page, 'run-prompt'); await page.keyboard.press('Control+A'); await page.keyboard.type('The goat '); await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.getElementById('run-out').dataset.tokens === '100' && document.getElementById('run-out').textContent.startsWith('The goat '));
    // open a kit file
    const fwd = await tabTo(page, 'kit-file', false, 400); assert.ok(/solid 2px/.test(await focusRing(page)));
    const before = await page.textContent('#kit-code');
    await page.keyboard.press('ArrowDown');
    await page.waitForFunction(b => document.getElementById('kit-code').textContent !== b, before);
    assert.strictEqual(await page.inputValue('#kit-file'), 'LICENSE');
    await page.keyboard.press('Tab'); assert.strictEqual(await page.evaluate(() => document.activeElement.id), 'btn-copy-kit');
    console.log('     ' + back + ' Shift+Tab presses back to Pause; ' + fwd + ' Tab presses from the prompt box to the kit');
    assert.deepStrictEqual(errors, []);
    await context.close();
  });

  await check('the chart has a text equivalent that updates, and its lines differ by more than colour', async () => {
    const { page, context } = await U.open(browser, srv.url);
    const lines = await page.evaluate(() => { const g = s => { const e = document.querySelector('#run-chart ' + s), c = getComputedStyle(e); return { w: c.strokeWidth, dash: e.getAttribute('stroke-dasharray') }; };
      return { held: g('.c-held'), train: g('.c-train'), bases: Array.from(document.querySelectorAll('#run-chart .c-base')).map(e => e.getAttribute('stroke-dasharray')), rings: document.querySelectorAll('#run-chart .c-ring').length, role: document.querySelector('#run-chart svg').getAttribute('role'), label: document.querySelector('#run-chart svg').getAttribute('aria-label') }; });
    assert.strictEqual(lines.held.w, '2.5px'); assert.strictEqual(lines.train.w, '1px'); assert.ok(lines.rings >= 10, 'the unseen-text line carries ring markers');
    assert.strictEqual(new Set(lines.bases).size, 3, 'three baselines, three dash patterns'); assert.strictEqual(lines.role, 'img');
    assert.ok(/^Loss chart for the recorded example run\. After 6,000 steps the loss on unseen text is 0\.79/.test(lines.label), lines.label);
    assert.strictEqual(await page.getAttribute('#run-chart-text', 'aria-live'), 'polite');
    const first = await page.textContent('#run-chart-text');
    await page.click('#btn-create'); await page.waitForFunction(() => MFS.lab.step === 0 && MFS.lab.path === 'full' && !MFS.lab.busy);
    await page.fill('#h-steps', '200'); await page.click('#btn-start'); await U.waitState(page, 'complete', 60000);
    const after = await page.textContent('#run-chart-text');
    assert.ok(after !== first && /^After 200 steps the loss on unseen text is \d\.\d\d, down from 4\.\d\d at step 0\./.test(after), after);
    assert.strictEqual(await page.locator('#run-chart-rows tr').count(), 3);
    assert.strictEqual(await page.textContent('#run-announce'), 'Training finished after 200 steps.');
    for (const sel of ['#proof', '#run-timeline']) assert.ok(await page.locator(sel + ' .row .vh').count() >= 3, 'rows carry a sentence for screen readers');
    await context.close();
  });

  await browser.close(); await srv.close();
  U.finish();
})();
