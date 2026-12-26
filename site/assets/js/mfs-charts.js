/* Model from scratch: charts and the machine's printed rows.
 * No canvas. The loss chart is an inline SVG built here; bars and the scale strip are HTML elements
 * sized by CSS. Every colour is a CSS variable, so a theme change needs no redraw.
 */
(function (root) {
  'use strict';
  const MFS = root.MFS, doc = root.document, el = MFS.el, fmt = MFS.fmt;
  const NS = 'http://www.w3.org/2000/svg';
  function svgEl(tag, attrs, text) { const e = doc.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (text !== undefined) e.textContent = text; return e; }
  const LABELS = { uniform: 'Guessing every character equally', unigram: 'Guessing by how common each character is', bigram: 'Guessing from the character before' };
  MFS.labels = LABELS;

  function niceStep(span) { for (const s of [10, 20, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000, 25000, 50000]) if (span / s <= 6) return s; return 100000; }
  function thin(xs, ys, max) { // at most `max` points, keeping the first and last
    if (xs.length <= max) return [xs, ys];
    const ox = [], oy = [], k = (xs.length - 1) / (max - 1);
    for (let i = 0; i < max; i++) { const j = Math.round(i * k); ox.push(xs[j]); oy.push(ys[j]); }
    return [ox, oy];
  }

  // data: {train: {steps, loss}, heldOut: {steps, loss}, baselines: {uniform, unigram, bigram} | null, planned, vocab, title}
  MFS.charts = {};
  MFS.charts.loss = function (host) {
    let data = null, width = 0;
    const svg = svgEl('svg', { role: 'img', class: 'loss-svg' });
    host.appendChild(svg);
    function draw() {
      if (!width) width = Math.floor(host.clientWidth);   // measured once here, then kept current by the observer below
      const w = width;
      if (!data || w < 120) return;
      const h = w < 480 ? 244 : 304, L = 30, R = 18, T = 12, B = 44, pw = w - L - R, ph = h - T - B;
      const yMax = Math.floor(Math.log(data.vocab || 66)) + 1;
      const last = Math.max(data.train.steps.length ? data.train.steps[data.train.steps.length - 1] : 0, data.heldOut.steps.length ? data.heldOut.steps[data.heldOut.steps.length - 1] : 0);
      const xMax = Math.max(data.planned || 0, last, 10);
      const X = function (s) { return L + pw * s / xMax; }, Y = function (v) { return T + ph * (1 - Math.min(v, yMax) / yMax); };
      MFS.clear(svg);
      svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h); svg.setAttribute('width', w); svg.setAttribute('height', h);
      for (let v = 0; v <= yMax; v++) {
        svg.appendChild(svgEl('line', { x1: L, x2: w - R, y1: Y(v), y2: Y(v), class: v === 0 ? 'c-axis' : 'c-grid' }));
        svg.appendChild(svgEl('text', { x: L - 6, y: Y(v) + 4, 'text-anchor': 'end', class: 'c-text' }, String(v)));
      }
      const st = niceStep(xMax);
      for (let s = 0; s <= xMax; s += st) {
        svg.appendChild(svgEl('line', { x1: X(s), x2: X(s), y1: T + ph, y2: T + ph + 4, class: 'c-axis' }));
        svg.appendChild(svgEl('text', { x: X(s), y: T + ph + 18, 'text-anchor': s === 0 ? 'start' : 'middle', class: 'c-text' }, fmt.int(s)));
      }
      svg.appendChild(svgEl('text', { x: w - R, y: h - 6, 'text-anchor': 'end', class: 'c-text c-strong' }, 'training steps'));
      svg.appendChild(svgEl('text', { x: L + 4, y: T + 8, class: 'c-text c-strong' }, 'loss'));
      if (data.baselines) {
        const styles = { uniform: '1 4', unigram: '7 3 1 3', bigram: '6 4' };
        for (const k of ['uniform', 'unigram', 'bigram']) {
          const v = data.baselines[k]; if (typeof v !== 'number' || !isFinite(v)) continue;
          svg.appendChild(svgEl('line', { x1: L, x2: w - R, y1: Y(v), y2: Y(v), class: 'c-base', 'stroke-dasharray': styles[k] }));
          svg.appendChild(svgEl('text', { x: w - R - 2, y: Y(v) - 5, 'text-anchor': 'end', class: 'c-text' }, LABELS[k] + ' ' + fmt.loss(v)));
        }
      }
      const path = function (xs, ys) { let d = ''; for (let i = 0; i < xs.length; i++) d += (i ? 'L' : 'M') + X(xs[i]).toFixed(1) + ' ' + Y(ys[i]).toFixed(1); return d; };
      const tr = thin(data.train.steps, data.train.loss, 400);
      if (tr[0].length > 1) svg.appendChild(svgEl('path', { d: path(tr[0], tr[1]), class: 'c-train' }));
      const hs = data.heldOut.steps, hl = data.heldOut.loss;
      if (hs.length) {
        if (hs.length > 1) svg.appendChild(svgEl('path', { d: path(hs, hl), class: 'c-held' }));
        const every = Math.ceil(hs.length / 30);
        for (let i = 0; i < hs.length; i++) if (i % every === 0 || i === hs.length - 1) svg.appendChild(svgEl('circle', { cx: X(hs[i]).toFixed(1), cy: Y(hl[i]).toFixed(1), r: i === hs.length - 1 ? 4.5 : 3, class: i === hs.length - 1 ? 'c-end' : 'c-ring' }));
        const ex = X(hs[hs.length - 1]), ey = Y(hl[hl.length - 1]);
        // The value label waits until the curve is a fifth of the way along: before that it would sit on the steep part of the line.
        if (ex >= L + 0.2 * (w - R - L)) svg.appendChild(svgEl('text', { x: Math.max(L + 30, ex - 8), y: Math.max(T + 12, ey - 10), 'text-anchor': 'end', class: 'c-text c-endlabel' }, fmt.loss(hl[hl.length - 1])));
      }
      svg.setAttribute('aria-label', 'Loss chart for ' + (data.title || 'the current run') + '. ' + MFS.charts.lossSentence(data));
    }
    if (typeof root.ResizeObserver === 'function') new root.ResizeObserver(function (entries) { const w = Math.floor(entries[0].contentRect.width); if (w !== width) { width = w; draw(); } }).observe(host);
    else root.addEventListener('resize', function () { width = 0; draw(); });
    return { update: function (d) { data = d; draw(); } };
  };
  MFS.charts.lossSentence = function (d) {
    const hs = d.heldOut.steps, hl = d.heldOut.loss, ts = d.train.steps, tl = d.train.loss;
    if (!hs.length && !ts.length) return 'No training has run yet.';
    let s = '';
    if (hs.length) s += 'After ' + fmt.int(hs[hs.length - 1]) + ' steps the loss on unseen text is ' + fmt.loss(hl[hl.length - 1]) + (hs.length > 1 ? ', down from ' + fmt.loss(hl[0]) + ' at step ' + fmt.int(hs[0]) : '') + '. ';
    if (ts.length) s += 'The loss on training text is ' + fmt.loss(tl[tl.length - 1]) + ' at step ' + fmt.int(ts[ts.length - 1]) + '. ';
    if (d.baselines) s += 'Guessing from the character before scores ' + fmt.loss(d.baselines.bigram) + '.';
    return s.trim();
  };
  // The chart's text equivalent: a sentence (at most one update every 2 seconds) and the last six unseen-text points.
  MFS.charts.lossText = function (sentenceEl, tableBody) {
    let lastAt = 0, timer = null, latest = null;
    function write() {
      timer = null; lastAt = Date.now();
      const d = latest; if (!d) return;
      sentenceEl.textContent = MFS.charts.lossSentence(d);
      MFS.clear(tableBody);
      const n = d.heldOut.steps.length;
      for (let i = Math.max(0, n - 6); i < n; i++) tableBody.appendChild(el('tr', null, [el('td', null, fmt.int(d.heldOut.steps[i])), el('td', null, fmt.loss(d.heldOut.loss[i]))]));
    }
    return { update: function (d, now) { latest = d; if (now || Date.now() - lastAt >= 2000) { if (timer) { clearTimeout(timer); } write(); } else if (!timer) timer = setTimeout(write, 2000 - (Date.now() - lastAt)); } };
  };

  // Horizontal bars with visible numbers. data: {max, rows: [{label, value, text, kind}]}
  MFS.charts.bars = function (host) {
    return { update: function (d) {
      MFS.clear(host);
      for (const r of d.rows) {
        const fill = el('span', 'bar-fill' + (r.kind ? ' bar-' + r.kind : ''));
        fill.style.width = Math.max(0.5, Math.min(100, 100 * r.value / d.max)).toFixed(2) + '%';
        host.appendChild(el('div', 'bar-row', [el('span', 'bar-label', r.label), el('span', 'bar-track', [fill]), el('span', 'bar-value', r.text)]));
      }
    } };
  };

  // A logarithmic strip from ten thousand to one trillion. data: {rows: [{label, value, text, kind}]}
  MFS.charts.scale = function (host) {
    const LO = 4, HI = 12;
    return { update: function (d) {
      MFS.clear(host);
      for (const r of d.rows) {
        const fill = el('span', 'bar-fill' + (r.kind ? ' bar-' + r.kind : ''));
        fill.style.width = Math.max(0.5, Math.min(100, 100 * (Math.log10(r.value) - LO) / (HI - LO))).toFixed(2) + '%';
        host.appendChild(el('div', 'bar-row scale-row', [el('span', 'bar-label', r.label), el('span', 'bar-track', [fill]), el('span', 'bar-value', r.text)]));
      }
      const ticks = el('div', 'bar-row scale-ticks', [el('span', 'bar-label', ''), el('span', 'scale-axis', [el('span', null, '10 thousand'), el('span', null, '100 million'), el('span', null, '1 trillion')]), el('span', 'bar-value', '')]);
      ticks.setAttribute('aria-hidden', 'true');
      host.appendChild(ticks);
    } };
  };

  // One printed row of model output: a character per span, with a confidence bar under each generated one.
  // chars: array of single-character strings; probs: the model's own probability per generated character;
  // promptLen: how many leading characters were given, not generated. inline: keep line breaks as line breaks.
  MFS.charts.printRow = function (target, chars, probs, promptLen, inline) {
    MFS.clear(target);
    for (let i = 0; i < chars.length; i++) target.appendChild(MFS.charts.charSpan(chars[i], i < promptLen ? null : probs[i - promptLen], inline));
  };
  MFS.charts.charSpan = function (ch, p, inline) {
    const nl = ch === '\n';
    const s = el('span', 'ch' + (p === null || p === undefined ? ' given' : '') + (nl ? ' nl' : ''), nl && !inline ? '\u00B6' : ch);
    if (p !== null && p !== undefined) s.style.setProperty('--h', Math.round(6 * Math.max(0, Math.min(1, p))) + 'px');
    return s;
  };
  MFS.charts.meanSure = function (probs) { if (!probs || !probs.length) return 0; let s = 0; for (const p of probs) s += p; return s / probs.length; };
})(typeof self !== 'undefined' ? self : globalThis);
