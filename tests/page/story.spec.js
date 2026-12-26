// The story's live parts: the first screen, the two inline demonstrations, the "On this device" panels,
// and how fast the page becomes readable on a slow connection.
'use strict';
const U = require('./_util.js'), { check, assert } = U;

(async () => {
  const browser = await U.launch();

  await check('on a 1.6 megabit connection the story is readable within 3 s and the first row is written live within 15 s', async () => {
    const srv = await U.serve({ throttleBps: 1.6e6 });
    const context = await browser.newContext({ viewport: { width: 360, height: 640 } }), page = await context.newPage(), errors = [];
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); }); page.on('pageerror', e => errors.push(e.message));
    const t0 = Date.now(); await page.goto(srv.url, { waitUntil: 'commit' });
    await page.waitForFunction(() => performance.getEntriesByName('first-contentful-paint').length > 0 && document.getElementById('stage-12') && document.getElementById('privacy'), null, { timeout: 20000 });
    const fcp = await page.evaluate(() => performance.getEntriesByName('first-contentful-paint')[0].startTime), text = Date.now() - t0;
    await page.waitForFunction(() => { const li = document.querySelector('#proof .row[data-step="6000"]'); return li && li.dataset.live === '1'; }, null, { timeout: 40000 });
    const live = Date.now() - t0;
    console.log('     first paint ' + (fcp / 1000).toFixed(2) + ' s; whole story in the page after ' + (text / 1000).toFixed(2) + ' s; live row done after ' + (live / 1000).toFixed(1) + ' s');
    assert.ok(text <= 3000, 'story text after ' + text + ' ms'); assert.ok(live <= 15000, 'live row after ' + live + ' ms');
    assert.deepStrictEqual(errors, []);
    await context.close(); await srv.close();
  });

  const srv = await U.serve();
  const { page, errors, context } = await U.open(browser, srv.url);

  await check('first screen: five rows with bars, the last one written live by the example model', async () => {
    assert.strictEqual(await page.locator('#proof .row').count(), 5);
    await page.waitForFunction(() => document.querySelector('#proof .row[data-step="6000"]').dataset.live === '1');
    assert.strictEqual(await page.locator('#proof .row .ch').count(), 150);
    const bars = await page.$$eval('#proof .row', rows => rows.map(r => { const hs = Array.from(r.querySelectorAll('.ch:not(.given)')).map(e => parseFloat(e.style.getPropertyValue('--h'))); return hs.reduce((a, b) => a + b, 0) / hs.length; }));
    assert.ok(bars[0] < 0.5 && bars[4] > 3 && bars[4] > bars[2] && bars[2] > bars[0], 'bars grow with training: ' + bars.map(b => b.toFixed(2)).join(' '));
    assert.strictEqual(await page.getAttribute('#proof .row[data-step="6000"]', 'data-live'), '1');
    assert.strictEqual(await page.textContent('#hero-cap-last'), 'Rows one to four were recorded by our training script. The last row was written just now, in your browser.');
    assert.ok(/After 6,000 training steps the model was \d+% sure of each letter on average\./.test(await page.textContent('#proof .row[data-step="6000"] .vh')));
    assert.strictEqual(Array.from(await page.textContent('#proof .row[data-step="6000"] .t')).length, 30);
  });

  await check('stage 4: typing shows tokens and their numbers', async () => {
    assert.strictEqual(await page.getAttribute('#s4-out', 'data-ids'), '33 47 44 2 42 40 59');
    await page.fill('#s4-input', 'A cat!');
    assert.strictEqual(await page.getAttribute('#s4-out', 'data-ids'), '14 2 42 40 59 3');
    assert.strictEqual(await page.locator('#s4-out .chip').count(), 6);
    await page.fill('#s4-input', 'ɛ');
    assert.ok((await page.textContent('#s4-note')).includes('not in this model\'s vocabulary'));
  });

  await check('stage 12: generate, add one token, candidates, stop', async () => {
    await page.fill('#s12-prompt', 'The old '); await page.fill('#s12-n', '50'); await page.click('#s12-go');
    await page.waitForFunction(() => document.getElementById('s12-out').dataset.tokens === '50');
    assert.strictEqual(await page.locator('#s12-out .ch').count(), 58);
    assert.strictEqual(await page.locator('#s12-cands .cand').count(), 8);
    await page.click('#s12-one'); await page.waitForFunction(() => document.querySelectorAll('#s12-out .ch').length === 59);
    const picked = await page.textContent('#s12-cands .cand.picked .tok');
    const lastCh = await page.evaluate(() => { const c = document.querySelectorAll('#s12-out .ch'); return c[c.length - 1].textContent; });
    assert.strictEqual(picked === 'space' ? ' ' : picked === 'new line' ? '\n' : picked, lastCh, 'the highlighted candidate is the token that was added');
    await page.evaluate(() => { const r = document.getElementById('s12-temp'); r.value = '0'; r.dispatchEvent(new Event('input')); });
    assert.strictEqual(await page.textContent('#s12-temp-out'), '0.00');
    await page.fill('#s12-n', '2000'); await page.click('#s12-go');
    await page.waitForFunction(() => document.querySelectorAll('#s12-out .ch').length > 40);
    await page.click('#s12-stop'); await page.waitForFunction(() => document.getElementById('s12-stop').disabled);
    assert.ok(await page.locator('#s12-out .ch').count() < 2008);
  });

  await check('the device panels show the recorded example, then the visitor\'s own run, and say which', async () => {
    const tags = async () => page.$$eval('.device .tag', ts => ts.map(t => t.id + '=' + t.textContent).filter(s => !s.startsWith('=')));
    assert.deepStrictEqual(await tags(), ['d1-tag=recorded', 'd2-tag=recorded', 'd3-tag=live', 'd5-tag=recorded', 'd6-tag=live', 'd7-tag=recorded', 'd8-tag=recorded', 'd9-tag=recorded', 'd10-tag=recorded', 'd11-tag=recorded']);
    assert.ok((await page.textContent('#d1-scale')).includes('30,528') && (await page.textContent('#d1-scale')).includes('671 billion'));
    assert.strictEqual(await page.locator('#d1-scale .scale-row').count(), 6);
    assert.ok((await page.textContent('#d2-size')).includes('120,048 characters'));
    assert.ok((await page.textContent('#d3-table')).includes('15') && (await page.textContent('#d3-table')).includes('108,043'));
    assert.ok((await page.textContent('#d5-table')).includes('30,528'));
    assert.ok(/steps each second, measured just now on this device/.test(await page.textContent('#d6-line')));
    assert.ok((await page.textContent('#d7-step')).includes('4.1896') && (await page.textContent('#d7-step')).includes('4.1430'));
    assert.ok(await page.locator('#d7-chart path.c-held').count() === 1);
    assert.strictEqual(await page.locator('#d8-bars .bar-row').count(), 5);
    assert.ok((await page.textContent('#d8-line')).includes('94 of every 100 words'));
    assert.strictEqual(await page.locator('#d9-rows .row').count(), 2);
    assert.ok((await page.textContent('#d9-table')).includes('6.37') && (await page.textContent('#d9-table')).includes('2.26'));
    assert.ok((await page.textContent('#d10-bars')).includes('122,112 bytes') && (await page.textContent('#d10-line')).includes('0.7939'));
    assert.ok((await page.textContent('#d11-table')).includes('mfs-model, version 1') && (await page.textContent('#d11-table')).includes('27 tables'));
    await page.click('#btn-create'); await page.waitForFunction(() => MFS.lab.step === 0 && MFS.lab.path === 'full' && !MFS.lab.busy);
    await page.fill('#h-steps', '100'); await page.click('#btn-start'); await U.waitState(page, 'complete', 60000);
    const now = await tags();
    for (const t of ['d1-tag=live', 'd5-tag=live', 'd7-tag=live', 'd8-tag=live', 'd11-tag=live']) assert.ok(now.includes(t), t + ' in ' + now.join(' '));
    assert.ok((await page.textContent('#d11-table')).includes('100'));
    assert.strictEqual(await page.locator('#d5-noise .row').count(), 1, 'text from random weights, from this run');
    assert.ok(/of every 100 words this model writes/.test(await page.textContent('#d8-line')));
    await page.click('#btn-step'); await page.waitForFunction(() => MFS.lab.step === 101 && !MFS.lab.busy);
    assert.ok((await page.textContent('#d7-step')).startsWith('Your last single step'));
  });

  await check('no console errors in the story', async () => { assert.deepStrictEqual(errors, []); });
  await context.close(); await srv.close(); await browser.close();
  U.finish();
})();
