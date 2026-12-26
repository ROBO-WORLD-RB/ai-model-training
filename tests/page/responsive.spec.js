// Responsive layout from 320 to 1920 px: no sideways scroll, no clipped text, the first-screen rule, touch-sized controls.
'use strict';
const U = require('./_util.js'), { check, assert } = U;

// Collects layout problems inside the page.
function audit() {
  const out = { sideways: document.documentElement.scrollWidth - window.innerWidth, clipped: [], outside: [], small: [] };
  const scrolls = e => { for (let p = e; p && p !== document.body; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll') return true; } return false; };
  for (const e of document.querySelectorAll('main *, nav *, footer *')) {
    const cs = getComputedStyle(e), r = e.getBoundingClientRect();
    if (cs.display === 'none' || cs.visibility === 'hidden' || r.width === 0 || e.closest('svg') || e.classList.contains('vh') || e.closest('.vh')) continue;
    const name = e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (e.className && typeof e.className === 'string' ? '.' + e.className.split(' ')[0] : '');
    if (r.right > window.innerWidth + 1 && !scrolls(e)) out.outside.push(name + ' right=' + Math.round(r.right));
    const own = Array.from(e.childNodes).some(n => n.nodeType === 3 && n.textContent.trim());
    const ownScroll = cs.overflowX === 'auto' || cs.overflowX === 'scroll';   // a box that scrolls inside itself clips nothing
    if (own && !ownScroll && (cs.overflowX === 'hidden' || cs.overflowX === 'clip' || cs.whiteSpace === 'pre' || cs.whiteSpace === 'nowrap') && e.scrollWidth > e.clientWidth + 1 && cs.display !== 'inline') out.clipped.push(name + ' ' + e.scrollWidth + '>' + e.clientWidth);
  }
  for (const t of document.querySelectorAll('#proof .row .t')) if (t.scrollWidth > t.clientWidth + 1) out.clipped.push('hero row ' + t.scrollWidth + '>' + t.clientWidth);
  for (const e of document.querySelectorAll('main .btn, main select, main input[type="number"], main input[type="text"], main input[type="range"], main input[type="file"], main textarea, main label.choice')) {
    const r = e.getBoundingClientRect(); if (r.width === 0) continue;
    if (r.height < 43.5) out.small.push((e.id || e.getAttribute('for')) + ' ' + Math.round(r.height));
  }
  out.strip = Array.from(document.querySelectorAll('.strip a')).map(a => { const r = a.getBoundingClientRect(); return Math.min(r.width, r.height); }).reduce((a, b) => Math.min(a, b), 99);
  return out;
}

(async () => {
  const srv = await U.serve(), browser = await U.launch();
  for (const [w, h] of [[320, 568], [360, 640], [400, 800], [768, 1024], [1080, 800], [1920, 1080]]) {
    await check(w + ' px wide: no sideways scroll, nothing clipped or off the page' + (w <= 768 ? ', controls at least 44 px tall' : ''), async () => {
      const { page, errors, context } = await U.open(browser, srv.url, { viewport: { width: w, height: h }, touch: w <= 768 });
      await page.waitForFunction(() => document.querySelector('#proof .row[data-step="6000"]').dataset.live === '1');
      await page.check('#t-own');                                   // show the box for your own text as well
      let a = await page.evaluate(audit);
      assert.ok(a.sideways <= 0, 'the page scrolls sideways by ' + a.sideways + ' px');
      assert.deepStrictEqual(a.outside.slice(0, 6), []); assert.deepStrictEqual(a.clipped.slice(0, 6), []);
      if (w <= 768) assert.deepStrictEqual(a.small, []);
      assert.ok(a.strip >= 24, 'stage links are at least 24 px: ' + a.strip);
      // and with a finished run, results and a long generation on screen
      await page.check('#t-synth'); await page.waitForFunction(() => MFS.lab.text.textId === 'synth');
      await page.click('#btn-create'); await page.waitForFunction(() => MFS.lab.step === 0 && MFS.lab.path === 'full' && !MFS.lab.busy);
      await page.fill('#h-steps', '40'); await page.click('#btn-start'); await U.waitState(page, 'complete', 60000);
      await page.click('#btn-inspect'); await page.click('#btn-quant'); await page.waitForFunction(() => MFS.lab.results.quant && !MFS.lab.busy, null, { timeout: 60000 });
      await page.selectOption('#ft-text', 'aesop'); await page.click('#btn-finetune');
      await page.waitForFunction(() => MFS.lab.results.fineTune && !MFS.lab.results.fineTune.recorded && !MFS.lab.busy, null, { timeout: 90000 });
      await page.fill('#l12-n', '300'); await page.click('#l12-go'); await page.waitForFunction(() => document.getElementById('l12-out').dataset.tokens === '300');
      await page.selectOption('#kit-file', 'train.py');
      a = await page.evaluate(audit);
      assert.ok(a.sideways <= 0, 'after a run the page scrolls sideways by ' + a.sideways + ' px');
      assert.deepStrictEqual(a.outside.slice(0, 6), []); assert.deepStrictEqual(a.clipped.slice(0, 6), []);
      assert.deepStrictEqual(errors, []);
      await context.close();
    });
  }
  for (const [w, h] of [[360, 640], [320, 568]]) {
    await check('first screen at ' + w + ' x ' + h + ': name, thesis, five rows of real output and both links, with no scrolling', async () => {
      const { page, context } = await U.open(browser, srv.url, { viewport: { width: w, height: h }, touch: true });
      await page.waitForFunction(() => document.querySelector('#proof .row[data-step="6000"]').dataset.live === '1');
      const m = await page.evaluate(() => { const b = s => Math.round(document.querySelector(s).getBoundingClientRect().bottom), t = s => Math.round(document.querySelector(s).getBoundingClientRect().top);
        return { scrollY: window.scrollY, strip: b('.strip'), h1: b('h1'), h1Lines: Math.round(document.querySelector('h1').getBoundingClientRect().height / (parseFloat(getComputedStyle(document.querySelector('h1')).fontSize) * 1.15)), thesis: b('.thesis'), rows: b('#proof'), cap: b('#hero-cap'), links: b('.hero .go'), linkTop: t('.hero .go'),
          rowH: Array.from(document.querySelectorAll('#proof .row')).map(r => Math.round(r.getBoundingClientRect().height)), clipped: Array.from(document.querySelectorAll('#proof .row .t')).filter(e => e.scrollWidth > e.clientWidth + 1).length,
          font: getComputedStyle(document.querySelector('#proof .row .t')).fontSize, btn: Math.round(document.querySelector('.hero .btn').getBoundingClientRect().height) }; });
      console.log('     ' + w + ' x ' + h + ': strip ends at ' + m.strip + ', name ' + m.h1 + ' (' + m.h1Lines + ' line), thesis ' + m.thesis + ', rows ' + m.rows + ', caption ' + m.cap + ', links end at ' + m.links + ' of ' + h + '; rows ' + m.rowH.join('/') + ' px; machine text ' + m.font);
      assert.strictEqual(m.scrollY, 0); assert.strictEqual(m.clipped, 0, 'no row is clipped'); assert.strictEqual(m.h1Lines, 1, 'the name fits on one line');
      assert.ok(m.links <= h, 'the two links end at ' + m.links + ', below the fold of ' + h);
      assert.ok(m.btn >= 44); assert.ok(parseFloat(m.font) >= 12);
      await context.close();
    });
  }
  await check('reduced motion: the first screen shows its final state at once and nothing animates', async () => {
    const { page, context } = await U.open(browser, srv.url, { reducedMotion: 'reduce' });
    assert.strictEqual(await page.getAttribute('#proof .row[data-step="6000"]', 'data-live'), '1');
    assert.strictEqual(await page.locator('#proof .row[data-step="6000"] .ch').count(), 30);
    const moving = await page.evaluate(() => Array.from(document.querySelectorAll('main *')).filter(e => { const c = getComputedStyle(e); return (c.animationName !== 'none' && c.animationDuration !== '0s') || (c.transitionDuration !== '0s' && c.transitionProperty !== 'none' && c.transitionProperty !== 'all'); }).length);
    assert.strictEqual(moving, 0);
    await context.close();
  });
  await check('nothing waits for a scroll: every section is visible as loaded, and the lab opens in a working state', async () => {
    const { page, context } = await U.open(browser, srv.url);
    const hidden = await page.evaluate(() => Array.from(document.querySelectorAll('main section, main header, main figure, main .device, main .lstep')).filter(e => { const c = getComputedStyle(e); return c.opacity !== '1' || c.visibility !== 'visible' || c.display === 'none'; }).map(e => e.id || e.className));
    assert.deepStrictEqual(hidden, []);
    assert.strictEqual(await page.evaluate(() => typeof IntersectionObserver === 'function' && /IntersectionObserver/.test(Array.from(document.scripts).map(s => s.src).join(' '))), false);
    for (const sel of ['#run-timeline .row', '#run-chart circle', '#l12-out .ch', '#s12-out .ch', '#run-out .ch', '#noise-out .ch', '#l1-scale .bar-row', '#eval-bars .bar-row', '#quant-bars .bar-row', '#ft-rows .row', '#parts-table tbody tr', '#clean-table tbody tr', '#vocab-chips .chip', '#l4-out .chip', '#s4-out .chip', '#d8-bars .bar-row', '#kit-file option'])
      assert.ok(await page.locator(sel).count() >= 1, sel + ' is filled when the page has loaded');
    assert.ok((await page.textContent('#kit-code')).startsWith('# Model from scratch: the kit'));
    assert.ok((await page.textContent('#noise-cap')).startsWith('Recorded:'));
    await context.close();
  });
  await browser.close(); await srv.close();
  U.finish();
})();
