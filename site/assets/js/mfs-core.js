/* Model from scratch: shared helpers.
 * Creates the one global namespace (MFS) and holds what every other script needs:
 * environment flags, number formatting, small DOM helpers, saving and copying files,
 * a store-only ZIP writer, and the registry behind the page's state snapshot.
 */
(function (root) {
  'use strict';
  const MFS = root.MFS = root.MFS || {};
  MFS.data = MFS.data || {};
  const doc = root.document, hasDom = typeof doc !== 'undefined';

  // ---------------------------------------------------------------- environment
  MFS.env = {
    artifact: typeof root.claude !== 'undefined',                     // inside the artifact frame
    file: hasDom && root.location.protocol === 'file:',
    forceFallback: hasDom && /[?&]worker=off\b/.test(root.location.search),   // test hook
    reducedMotion: hasDom && !!root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches
  };

  // ---------------------------------------------------------------- formatting
  const nf = new Intl.NumberFormat('en-US');
  MFS.fmt = {
    int: function (n) { return nf.format(Math.round(n)); },
    fixed: function (x, d) { return (typeof x === 'number' && isFinite(x)) ? x.toFixed(d === undefined ? 2 : d) : 'n/a'; },
    loss: function (x) { return (typeof x === 'number' && isFinite(x)) ? x.toFixed(2) : 'n/a'; },
    pct: function (x) { return Math.round(100 * x) + '%'; },
    bytes: function (n) { return n < 1000 ? n + ' bytes' : n < 1e6 ? (n / 1000).toFixed(n < 1e4 ? 1 : 0) + ' KB' : (n / 1e6).toFixed(1) + ' MB'; },
    seconds: function (s) {
      s = Math.max(0, Math.round(s));
      if (s < 90) return s + (s === 1 ? ' second' : ' seconds');
      const m = Math.round(s / 60);
      return m < 90 ? m + ' minutes' : (s / 3600).toFixed(1) + ' hours';
    },
    big: function (n) {   // 405000000000 -> "405 billion"
      if (n >= 1e12) return +(n / 1e12).toPrecision(3) + ' trillion';
      if (n >= 1e9) return +(n / 1e9).toPrecision(3) + ' billion';
      if (n >= 1e6) return +(n / 1e6).toPrecision(3) + ' million';
      return nf.format(n);
    },
    rate: function (x) { return x >= 20 ? String(Math.round(x)) : x >= 2 ? x.toFixed(1) : x.toFixed(2); }
  };

  // ---------------------------------------------------------------- DOM helpers
  MFS.$ = function (id) { return doc.getElementById(id); };
  // el('span', 'cls', 'text') or el('div', 'cls', [children]). Text always goes in through textContent.
  MFS.el = function (tag, cls, content) {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (typeof content === 'string' || typeof content === 'number') e.textContent = String(content);
    else if (Array.isArray(content)) for (const c of content) if (c) e.appendChild(typeof c === 'string' ? doc.createTextNode(c) : c);
    return e;
  };
  MFS.clear = function (e) { while (e.firstChild) e.removeChild(e.firstChild); return e; };
  MFS.say = function (e, text, kind) { if (!e) return; e.textContent = text || ''; e.hidden = !text; if (kind) e.dataset.kind = kind; else delete e.dataset.kind; };

  // ---------------------------------------------------------------- saving files (three hosting contexts)
  const SAVE_ERRORS = {
    declined: 'The save was cancelled.',
    rate_limited: 'Too many saves in a short time. Wait a moment, then try again.',
    rejected_extension: 'This kind of file cannot be saved here. Use Copy instead.',
    too_large: 'This file is too large to save here. Use Copy instead.'
  };
  MFS.save = {
    handle: null, buttons: [],
    // Called once at boot. In the artifact frame every save button stays hidden until the downloads handle arrives.
    init: function () {
      const self = this;
      if (!MFS.env.artifact) { self.show(); return; }
      const use = root.claude && root.claude.use;
      if (typeof use !== 'function') return;
      let p;
      try { p = use.call(root.claude, 'downloads'); } catch (e) { return; }
      Promise.resolve(p).then(function (dl) { if (dl && typeof dl.save === 'function') { self.handle = dl; self.show(); } }).catch(function () {});
    },
    show: function () { for (const b of this.buttons) b.hidden = false; this.shown = true; },
    // opts: {filename (string or function), getData (returns string, Uint8Array or a promise of one), type, note (element)}
    offer: function (button, opts) {
      const self = this;
      this.buttons.push(button);
      button.hidden = !this.shown;
      button.addEventListener('click', async function () {
        let data, name;
        try { data = await opts.getData(); name = typeof opts.filename === 'function' ? opts.filename() : opts.filename; }
        catch (e) { MFS.say(opts.note, (e && e.message) || 'There is nothing to save yet.', 'error'); return; }
        if (MFS.env.artifact) {
          if (!self.handle) return;
          try { await self.handle.save({ filename: name, data: data }); MFS.say(opts.note, 'Saved ' + name + '.'); }
          catch (e) { MFS.say(opts.note, SAVE_ERRORS[e && e.code] || 'Saving is not available here. Use Copy instead.', 'error'); }
          return;
        }
        const url = URL.createObjectURL(new Blob([data], { type: opts.type || 'application/octet-stream' }));
        const a = doc.createElement('a');
        a.href = url; a.download = name; a.hidden = true;
        doc.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
        MFS.say(opts.note, 'Saved ' + name + '.');
      });
    }
  };

  // ---------------------------------------------------------------- copying
  // On refusal the text goes into fallbackEl (a read-only textarea), selected, with instructions.
  MFS.copy = function (button, getText, fallbackEl, noteEl) {
    button.addEventListener('click', function () {
      let text;
      try { text = getText(); } catch (e) { MFS.say(noteEl, (e && e.message) || 'There is nothing to copy yet.', 'error'); return; }
      const manual = function () {
        if (fallbackEl) { fallbackEl.value = text; fallbackEl.hidden = false; fallbackEl.focus(); fallbackEl.select(); }
        MFS.say(noteEl, 'Press Ctrl+C or long-press to copy.');
      };
      let p = null;
      // Where the frame's policy forbids clipboard writes, asking would only log an error: go straight to copying by hand.
      const policy = doc.featurePolicy || doc.permissionsPolicy;
      const allowed = !(policy && typeof policy.allowsFeature === 'function' && !policy.allowsFeature('clipboard-write'));
      try { if (allowed && root.navigator.clipboard && root.navigator.clipboard.writeText) p = root.navigator.clipboard.writeText(text); } catch (e) { p = null; }
      if (!p) { manual(); return; }
      p.then(function () { MFS.say(noteEl, 'Copied.'); }, manual);
    });
  };

  // ---------------------------------------------------------------- ZIP (store only)
  let crcTable = null;
  function crc32(bytes) {
    if (!crcTable) { crcTable = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c >>> 0; } }
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  // files: [{path, text}] -> Uint8Array. No compression, UTF-8 names, one fixed timestamp (26 December 2026, 12:00).
  MFS.zip = function (files) {
    const enc = new TextEncoder(), DATE = ((2026 - 1980) << 9) | (12 << 5) | 26, TIME = 12 << 11;
    const entries = files.map(function (f) { const data = enc.encode(f.text); return { name: enc.encode(f.path), data: data, crc: crc32(data) }; });
    let size = 22; for (const e of entries) size += 30 + e.name.length + e.data.length + 46 + e.name.length;
    const out = new Uint8Array(size), dv = new DataView(out.buffer); let o = 0;
    const header = function (e, central, offset) {
      dv.setUint32(o, central ? 0x02014b50 : 0x04034b50, true); o += 4;
      if (central) { dv.setUint16(o, 20, true); o += 2; }
      dv.setUint16(o, 20, true); dv.setUint16(o + 2, 0x0800, true); dv.setUint16(o + 4, 0, true); dv.setUint16(o + 6, TIME, true); dv.setUint16(o + 8, DATE, true);
      dv.setUint32(o + 10, e.crc, true); dv.setUint32(o + 14, e.data.length, true); dv.setUint32(o + 18, e.data.length, true);
      dv.setUint16(o + 22, e.name.length, true); dv.setUint16(o + 24, 0, true); o += 26;
      if (central) { dv.setUint16(o, 0, true); dv.setUint16(o + 2, 0, true); dv.setUint16(o + 4, 0, true); dv.setUint32(o + 6, 0, true); dv.setUint32(o + 10, offset, true); o += 14; }
      out.set(e.name, o); o += e.name.length;
    };
    for (const e of entries) { e.offset = o; header(e, false, 0); out.set(e.data, o); o += e.data.length; }
    const cdStart = o;
    for (const e of entries) header(e, true, e.offset);
    const cdSize = o - cdStart;
    dv.setUint32(o, 0x06054b50, true); dv.setUint16(o + 8, entries.length, true); dv.setUint16(o + 10, entries.length, true);
    dv.setUint32(o + 12, cdSize, true); dv.setUint32(o + 16, cdStart, true);
    return out;
  };
  MFS.crc32 = crc32;

  // ---------------------------------------------------------------- state snapshot
  // The snapshot holds number, range, checkbox and radio inputs and selects: never a text box (see Privacy).
  const FIELD_TYPES = { number: 1, range: 1, checkbox: 1, radio: 1 };
  function controls() {
    const out = [];
    for (const c of doc.querySelectorAll('input[id], select[id]')) if (c.tagName === 'SELECT' || FIELD_TYPES[c.type] === 1) out.push(c);
    return out;
  }
  MFS.state = {
    parts: {},
    register: function (key, get) { this.parts[key] = get; },
    serialize: function () {
      const fields = {};
      for (const c of controls()) fields[c.id] = (c.type === 'checkbox' || c.type === 'radio') ? c.checked : c.tagName === 'SELECT' ? c.value : Number(c.value);
      const out = { v: 1, fields: fields };
      for (const key of Object.keys(this.parts)) { try { out[key] = this.parts[key](); } catch (e) { /* a part that cannot serialise is left out */ } }
      return out;
    },
    // Walks the page's own controls, never the snapshot's keys. Anything of the wrong type or out of range is skipped.
    applyFields: function (saved) {
      const fields = saved && Object.prototype.hasOwnProperty.call(saved, 'fields') ? saved.fields : null;
      if (!fields || typeof fields !== 'object') return;
      for (const c of controls()) {
        if (!Object.prototype.hasOwnProperty.call(fields, c.id)) continue;
        const v = fields[c.id];
        if (c.type === 'checkbox' || c.type === 'radio') { if (typeof v === 'boolean') c.checked = v; }
        else if (c.tagName === 'SELECT') { if (typeof v === 'string' && Array.prototype.some.call(c.options, function (o) { return o.value === v; })) c.value = v; }
        else if (typeof v === 'number' && isFinite(v) && (c.min === '' || v >= Number(c.min)) && (c.max === '' || v <= Number(c.max))) c.value = String(v);
      }
    }
  };
})(typeof self !== 'undefined' ? self : globalThis);
