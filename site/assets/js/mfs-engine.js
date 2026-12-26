/* Model from scratch: the engine.
 *
 * One self-contained function. It refers to nothing outside itself, so the same source text
 * runs on the page, in Node (tests and tools) and inside a Blob worker built from
 * engineFactory.toString(). It holds everything that computes:
 *
 *   text      clean, buildVocab, encode, decode
 *   model     createModel, forward, backward, adamw, lrAt
 *   use       generateStep, evalLoss, baselines, wordShare, quantize
 *   files     toFile, fromFile, validateFile
 *   Session   holds a text, a model and a run, and exposes long operations as jobs
 *   createHost  the message loop shared by the worker and the main-thread fallback
 *
 * Tensors are flat and row-major. A linear weight is [out, in], as in PyTorch.
 * The maths is written out in full in the site's "Deeper" blocks.
 */
(function (root) {
  function engineFactory(ArrayType) {
    'use strict';
    const AT = ArrayType || Float32Array;
    const KAPPA = Math.sqrt(2 / Math.PI), GELU_C = 0.044715;
    const BETA1 = 0.9, BETA2 = 0.99, ADAM_EPS = 1e-8, DECAY = 0.01, WARMUP = 20;
    const ALPHABET = '\n !"\'(),-.:;?ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
    const LIMITS = {
      vocab: [2, 256], ctx: [8, 128], width: [16, 128], layers: [1, 6], heads: [1, 2, 4, 8],
      peakLr: [0.00001, 0.1], steps: [1, 100000], seed: [0, 4294967295], temperature: [0, 2],
      tokens: [1, 2000], promptChars: 2000, textMin: 2000, textMax: 2000000, pasteUnits: 4000000,
      fileBytes: 8 * 1024 * 1024, weight: 10000, batch: [4, 8, 16]
    };

    function fail(code, message) { const e = new Error(message); e.code = code; throw e; }
    function now() { return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now(); }
    function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined; }
    function isObj(x) { return Object.prototype.toString.call(x) === '[object Object]'; }
    function isInt(x) { return typeof x === 'number' && isFinite(x) && Math.floor(x) === x; }

    // ---------------------------------------------------------------- random numbers (S4.10)
    function mulberry32(a) {
      return function () {
        a |= 0; a = a + 0x6D2B79F5 | 0;
        let t = Math.imul(a ^ a >>> 15, 1 | a);
        t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
        return ((t ^ t >>> 14) >>> 0) / 4294967296;
      };
    }
    function makeNormal(rand) { // Box-Muller, one value per pair
      return function () {
        let u = 0; while (u === 0) u = rand();
        const v = rand();
        return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
      };
    }
    function sampleSeed(seed, step, stream) { return (seed + 1000003 * (step + 1) + 7919 * stream) >>> 0; }

    // ---------------------------------------------------------------- text: cleaning and tokens (S4.11)
    function countMatches(s, re) { const m = s.match(re); return m ? m.length : 0; }
    function countCodePoints(s) { let n = 0; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c >= 0xD800 && c <= 0xDBFF && i + 1 < s.length) { const d = s.charCodeAt(i + 1); if (d >= 0xDC00 && d <= 0xDFFF) i++; } n++; } return n; }

    // True when a decoded file does not look like plain text.
    function looksBinary(text) {
      if (text.indexOf('\u0000') !== -1) return true;
      const bad = countMatches(text, /\uFFFD/g);
      return bad > 0 && bad > 0.01 * text.length;
    }

    function clean(raw) {
      const counts = { charsBefore: countCodePoints(raw), surrogates: 0, recomposed: 0, lineEndings: 0, tabs: 0, controls: 0,
        trailingSpaces: 0, blankLines: 0, duplicates: 0, duplicateChars: 0, charsAfter: 0 };
      let t = raw;
      // 1. lone surrogates, then NFC
      counts.surrogates = countMatches(t, /[\uD800-\uDFFF]/gu);
      if (counts.surrogates) t = t.replace(/[\uD800-\uDFFF]/gu, '\uFFFD');
      const nfc = t.normalize('NFC');
      if (nfc !== t) { counts.recomposed = Math.max(1, countCodePoints(t) - countCodePoints(nfc)); t = nfc; }
      // 2. line endings
      counts.lineEndings = countMatches(t, /\r\n?/g);
      if (counts.lineEndings) t = t.replace(/\r\n?/g, '\n');
      // 3. tabs and other control characters
      counts.tabs = countMatches(t, /\t/g);
      if (counts.tabs) t = t.replace(/\t/g, ' ');
      const ctl = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\uFEFF]/g;
      counts.controls = countMatches(t, ctl);
      if (counts.controls) t = t.replace(ctl, '');
      // 4. spaces at line ends, runs of blank lines
      let before = t.length;
      t = t.replace(/ +(?=\n)/g, '').replace(/ +$/, '');
      counts.trailingSpaces = before - t.length;
      before = t.length;
      t = t.replace(/\n{3,}/g, '\n\n');
      counts.blankLines = before - t.length;
      // 5. repeated paragraphs
      const paras = t.split('\n\n'), seen = new Set(), kept = [];
      for (let i = 0; i < paras.length; i++) {
        const p = paras[i], key = p.replace(/\n+$/, '');
        if (key.length >= 40 && countCodePoints(key) >= 40) {
          if (seen.has(key)) { counts.duplicates++; counts.duplicateChars += countCodePoints(p) + 2; continue; }
          seen.add(key);
        }
        kept.push(p);
      }
      if (counts.duplicates) {
        t = kept.join('\n\n');
        if (paras[paras.length - 1] !== kept[kept.length - 1] && /\n$/.test(paras[paras.length - 1]) && !/\n$/.test(t)) t += '\n';
      }
      counts.charsAfter = countCodePoints(t);
      return { text: t, counts: counts };
    }

    function builtinVocab() { return ['<unk>'].concat(Array.from(ALPHABET).sort(function (a, b) { return a.codePointAt(0) - b.codePointAt(0); })); }

    // The 255 most frequent code points of a text, sorted by code point, after <unk> at id 0.
    function buildVocab(text) {
      const freq = new Map();
      for (const ch of text) freq.set(ch, (freq.get(ch) || 0) + 1);
      const all = Array.from(freq.entries());
      all.sort(function (a, b) { return b[1] - a[1] || a[0].codePointAt(0) - b[0].codePointAt(0); });
      const kept = all.slice(0, 255).map(function (e) { return e[0]; });
      kept.sort(function (a, b) { return a.codePointAt(0) - b.codePointAt(0); });
      return { itos: ['<unk>'].concat(kept), distinct: all.length };
    }
    function makeStoi(itos) { const m = new Map(); for (let i = 1; i < itos.length; i++) m.set(itos[i], i); return m; }
    function encode(text, stoi) {
      const out = new Int32Array(countCodePoints(text)); let n = 0;
      for (const ch of text) { const id = stoi.get(ch); out[n++] = id === undefined ? 0 : id; }
      return out;
    }
    function decode(ids, itos) { let s = ''; for (let i = 0; i < ids.length; i++) s += ids[i] === 0 ? '\uFFFD' : itos[ids[i]]; return s; }
    function countUnknown(text, stoi) {
      const seen = new Set(); let total = 0;
      for (const ch of text) if (!stoi.has(ch)) { total++; seen.add(ch); }
      return { distinct: seen.size, total: total };
    }
    function fnv1a(text) { // 32-bit FNV-1a over the UTF-8 bytes
      let h = 0x811c9dc5;
      const eat = function (b) { h ^= b; h = Math.imul(h, 0x01000193) >>> 0; };
      for (const ch of text) {
        const c = ch.codePointAt(0);
        if (c < 0x80) eat(c);
        else if (c < 0x800) { eat(0xC0 | c >> 6); eat(0x80 | c & 63); }
        else if (c < 0x10000) { eat(0xE0 | c >> 12); eat(0x80 | c >> 6 & 63); eat(0x80 | c & 63); }
        else { eat(0xF0 | c >> 18); eat(0x80 | c >> 12 & 63); eat(0x80 | c >> 6 & 63); eat(0x80 | c & 63); }
      }
      return ('0000000' + h.toString(16)).slice(-8);
    }

    // ---------------------------------------------------------------- model (S4.1)
    function checkCfg(c) {
      if (!isObj(c)) return 'The model settings are missing.';
      const cfg = {};
      for (const k of ['vocab', 'ctx', 'width', 'heads', 'layers', 'mlp']) {
        const v = own(c, k);
        if (!isInt(v)) return 'The model setting "' + k + '" must be a whole number.';
        cfg[k] = v | 0;
      }
      if (cfg.vocab < 2 || cfg.vocab > 256) return 'The vocabulary must have 2 to 256 tokens. This one has ' + cfg.vocab + '.';
      if (cfg.ctx < 8 || cfg.ctx > 128) return 'The context must be 8 to 128 tokens. This one is ' + cfg.ctx + '.';
      if (LIMITS.heads.indexOf(cfg.heads) === -1) return 'The number of heads must be 1, 2, 4 or 8. This one is ' + cfg.heads + '.';
      if (cfg.width < 16 || cfg.width > 128 || cfg.width % cfg.heads !== 0) return 'The width must be 16 to 128 and divide evenly by the number of heads. This one is ' + cfg.width + ' with ' + cfg.heads + ' heads.';
      if (cfg.layers < 1 || cfg.layers > 6) return 'The model must have 1 to 6 layers. This one has ' + cfg.layers + '.';
      if (cfg.mlp !== 4) return 'The MLP ratio must be 4. This one is ' + cfg.mlp + '.';
      return cfg;
    }

    // Canonical parameter order: the file format, the optimiser and the tests all use it.
    function paramSpec(cfg) {
      const V = cfg.vocab, C = cfg.width, L = cfg.layers, F = cfg.mlp * C;
      const s = 1 / (3 * Math.sqrt(C)), sp = s / Math.sqrt(2 * L);
      const spec = [['wte', [V, C], s, true], ['wpe', [cfg.ctx, C], s, true]];
      for (let l = 0; l < L; l++) {
        const p = 'h' + l + '.';
        spec.push([p + 'ln1.g', [C], 'ones', false], [p + 'ln1.b', [C], 'zeros', false],
          [p + 'attn.qkv.w', [3 * C, C], s, true],
          [p + 'attn.proj.w', [C, C], sp, true], [p + 'attn.proj.b', [C], 'zeros', false],
          [p + 'ln2.g', [C], 'ones', false], [p + 'ln2.b', [C], 'zeros', false],
          [p + 'mlp.fc.w', [F, C], s, true], [p + 'mlp.fc.b', [F], 'zeros', false],
          [p + 'mlp.proj.w', [C, F], sp, true], [p + 'mlp.proj.b', [C], 'zeros', false]);
      }
      spec.push(['lnf.g', [C], 'ones', false], ['lnf.b', [C], 'zeros', false], ['head.w', [V, C], s, true]);
      return spec;
    }
    function countParams(cfg) { let n = 0; for (const e of paramSpec(cfg)) n += e[1].reduce(function (a, b) { return a * b; }, 1); return n; }

    // opts.randomAll (tests only) gives every tensor random values so that no gradient is trivially zero.
    // opts.blank skips the random draw (the weights are about to be overwritten).
    function createModel(cfgIn, seed, opts) {
      opts = opts || {};
      // Every size becomes an int32 here. Sizes that arrive as doubles (from form fields or JSON) make the
      // index arithmetic of the hot loops run in floating point: measured 1.6 times slower.
      const cfg = { vocab: cfgIn.vocab | 0, ctx: cfgIn.ctx | 0, width: cfgIn.width | 0, heads: cfgIn.heads | 0, layers: cfgIn.layers | 0, mlp: cfgIn.mlp | 0 };
      const normal = makeNormal(mulberry32(seed >>> 0));
      const m = { cfg: cfg, names: [], p: {}, g: {}, m1: {}, m2: {}, decay: {}, shape: {}, nparams: 0, step: 0, optSteps: 0, p1: 1, p2: 1, ws: {}, wsOrder: [] };
      for (const e of paramSpec(cfg)) {
        const name = e[0], shape = e[1], init = e[2];
        const n = shape.reduce(function (a, b) { return a * b; }, 1), a = new AT(n);
        if (opts.randomAll) { for (let i = 0; i < n; i++) a[i] = (init === 'ones' ? 1 : 0) + 0.3 * normal(); }
        else if (init === 'ones') a.fill(1);
        else if (init !== 'zeros' && !opts.blank) for (let i = 0; i < n; i++) a[i] = init * normal();
        m.names.push(name); m.p[name] = a; m.g[name] = new AT(n); m.m1[name] = new AT(n); m.m2[name] = new AT(n);
        m.decay[name] = e[3]; m.shape[name] = shape; m.nparams += n;
      }
      return m;
    }
    function resetOptimiser(m) { for (const k of m.names) { m.m1[k].fill(0); m.m2[k].fill(0); } m.p1 = 1; m.p2 = 1; m.optSteps = 0; }
    function flatWeights(m) { const out = new Float32Array(m.nparams); let o = 0; for (const k of m.names) { out.set(m.p[k], o); o += m.p[k].length; } return out; }
    function setFlatWeights(m, flat) { let o = 0; for (const k of m.names) { const p = m.p[k]; for (let i = 0; i < p.length; i++) p[i] = flat[o + i]; o += p.length; } }

    // Scratch buffers for one batch size. At most three are kept (training, evaluation, and 1 for generation).
    function workspace(m, B) {
      if (m.ws[B]) return m.ws[B];
      const c = m.cfg, V = c.vocab, T = c.ctx, C = c.width, H = c.heads, L = c.layers, F = c.mlp * C, N = B * T;
      const A = function (n) { return new AT(n); };
      const ws = { x: A(N * C), dx: A(N * C), xf: A(N * C), xhf: A(N * C), rsf: A(N), logits: A(N * V), probs: A(N * V),
        dA: A(N * C), dQKV: A(N * 3 * C), dO: A(N * C), dH: A(N * F), dAtt: A(T), layers: [] };
      for (let l = 0; l < L; l++) ws.layers.push({ a: A(N * C), xh1: A(N * C), rs1: A(N), qkv: A(N * 3 * C), att: A(B * H * T * T), o: A(N * C),
        mm: A(N * C), xh2: A(N * C), rs2: A(N), hpre: A(N * F), th: A(N * F), hact: A(N * F) });
      m.ws[B] = ws; m.wsOrder.push(B);
      while (m.wsOrder.length > 3) { const i = m.wsOrder[0] === 1 ? 1 : 0; delete m.ws[m.wsOrder[i]]; m.wsOrder.splice(i, 1); }
      return ws;
    }

    // ---------------------------------------------------------------- kernels
    // y[n,o] = b[o] + sum_i x[n,i] W[o,i]. With add, the result is added into y (the residual stream).
    // Four output rows per pass: one load of x[n,i] feeds four products.
    function linear(x, W, b, y, N, nin, nout, add) {
      const o4 = nout & ~3;
      for (let n = 0; n < N; n++) {
        const xo = n * nin, yo = n * nout; let o = 0;
        for (; o < o4; o += 4) {
          const w0 = o * nin, w1 = w0 + nin, w2 = w1 + nin, w3 = w2 + nin;
          let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
          if (b) { s0 = b[o]; s1 = b[o + 1]; s2 = b[o + 2]; s3 = b[o + 3]; }
          for (let i = 0; i < nin; i++) { const xi = x[xo + i]; s0 += xi * W[w0 + i]; s1 += xi * W[w1 + i]; s2 += xi * W[w2 + i]; s3 += xi * W[w3 + i]; }
          if (add) { y[yo + o] += s0; y[yo + o + 1] += s1; y[yo + o + 2] += s2; y[yo + o + 3] += s3; }
          else { y[yo + o] = s0; y[yo + o + 1] = s1; y[yo + o + 2] = s2; y[yo + o + 3] = s3; }
        }
        for (; o < nout; o++) {
          const wo = o * nin; let s = b ? b[o] : 0;
          for (let i = 0; i < nin; i++) s += x[xo + i] * W[wo + i];
          if (add) y[yo + o] += s; else y[yo + o] = s;
        }
      }
    }
    // dW[o,i] += dy[n,o] x[n,i];  db[o] += dy[n,o];  dx[n,i] = sum_o dy[n,o] W[o,i]  (dx is overwritten)
    function linearBack(x, dy, W, dW, db, dx, N, nin, nout) {
      const o4 = nout & ~3;
      dx.fill(0, 0, N * nin);
      for (let n = 0; n < N; n++) {
        const xo = n * nin, yo = n * nout; let o = 0;
        for (; o < o4; o += 4) {
          const g0 = dy[yo + o], g1 = dy[yo + o + 1], g2 = dy[yo + o + 2], g3 = dy[yo + o + 3];
          const w0 = o * nin, w1 = w0 + nin, w2 = w1 + nin, w3 = w2 + nin;
          if (db) { db[o] += g0; db[o + 1] += g1; db[o + 2] += g2; db[o + 3] += g3; }
          for (let i = 0; i < nin; i++) {
            const xi = x[xo + i];
            dx[xo + i] += g0 * W[w0 + i] + g1 * W[w1 + i] + g2 * W[w2 + i] + g3 * W[w3 + i];
            dW[w0 + i] += g0 * xi; dW[w1 + i] += g1 * xi; dW[w2 + i] += g2 * xi; dW[w3 + i] += g3 * xi;
          }
        }
        for (; o < nout; o++) {
          const g = dy[yo + o], wo = o * nin;
          if (db) db[o] += g;
          for (let i = 0; i < nin; i++) { dW[wo + i] += g * x[xo + i]; dx[xo + i] += g * W[wo + i]; }
        }
      }
    }
    // y = g * (x - mean) / sqrt(var + 1e-5) + b. Caches the normalised row and 1/sqrt(var + 1e-5).
    function layerNorm(x, g, b, y, xh, rs, N, C) {
      for (let n = 0; n < N; n++) {
        const o = n * C; let mu = 0;
        for (let i = 0; i < C; i++) mu += x[o + i];
        mu /= C; let v = 0;
        for (let i = 0; i < C; i++) { const d = x[o + i] - mu; v += d * d; }
        const r = 1 / Math.sqrt(v / C + 1e-5); rs[n] = r;
        for (let i = 0; i < C; i++) { const h = (x[o + i] - mu) * r; xh[o + i] = h; y[o + i] = g[i] * h + b[i]; }
      }
    }
    function layerNormBack(dy, xh, rs, g, dg, db, dx, N, C, add) {
      for (let n = 0; n < N; n++) {
        const o = n * C; let s1 = 0, s2 = 0;
        for (let i = 0; i < C; i++) { const d = dy[o + i], h = xh[o + i], dh = d * g[i]; dg[i] += d * h; db[i] += d; s1 += dh; s2 += dh * h; }
        s1 /= C; s2 /= C; const r = rs[n];
        for (let i = 0; i < C; i++) { const v = r * (dy[o + i] * g[i] - s1 - xh[o + i] * s2); if (add) dx[o + i] += v; else dx[o + i] = v; }
      }
    }
    // qkv [N,3C] -> att [B,H,T,T] (lower triangle only: the causal mask), o [N,C]
    function attention(qkv, att, o, B, T, C, H) {
      const D = C / H, scale = 1 / Math.sqrt(D), C3 = 3 * C;
      o.fill(0, 0, B * T * C);
      for (let b = 0; b < B; b++) for (let h = 0; h < H; h++) {
        const hd = h * D, ab = (b * H + h) * T * T;
        for (let t = 0; t < T; t++) {
          const qo = (b * T + t) * C3 + hd, ar = ab + t * T; let mx = -Infinity;
          for (let u = 0; u <= t; u++) {
            const ko = (b * T + u) * C3 + C + hd; let s = 0;
            for (let d = 0; d < D; d++) s += qkv[qo + d] * qkv[ko + d];
            s *= scale; att[ar + u] = s; if (s > mx) mx = s;
          }
          let z = 0;
          for (let u = 0; u <= t; u++) { const e = Math.exp(att[ar + u] - mx); att[ar + u] = e; z += e; }
          const oo = (b * T + t) * C + hd;
          for (let u = 0; u <= t; u++) {
            const p = att[ar + u] / z; att[ar + u] = p;
            const vo = (b * T + u) * C3 + 2 * C + hd;
            for (let d = 0; d < D; d++) o[oo + d] += p * qkv[vo + d];
          }
        }
      }
    }
    function attentionBack(dO, qkv, att, dQKV, dAtt, B, T, C, H) {
      const D = C / H, scale = 1 / Math.sqrt(D), C3 = 3 * C;
      dQKV.fill(0, 0, B * T * C3);
      for (let b = 0; b < B; b++) for (let h = 0; h < H; h++) {
        const hd = h * D, ab = (b * H + h) * T * T;
        for (let t = 0; t < T; t++) {
          const ar = ab + t * T, oo = (b * T + t) * C + hd, qo = (b * T + t) * C3 + hd; let dot = 0;
          for (let u = 0; u <= t; u++) {
            const p = att[ar + u], vo = (b * T + u) * C3 + 2 * C + hd; let dp = 0;
            for (let d = 0; d < D; d++) { const g = dO[oo + d]; dp += g * qkv[vo + d]; dQKV[vo + d] += p * g; }
            dAtt[u] = dp; dot += p * dp;
          }
          for (let u = 0; u <= t; u++) {
            const ds = att[ar + u] * (dAtt[u] - dot) * scale, ko = (b * T + u) * C3 + C + hd;
            for (let d = 0; d < D; d++) { dQKV[qo + d] += ds * qkv[ko + d]; dQKV[ko + d] += ds * qkv[qo + d]; }
          }
        }
      }
    }

    // ---------------------------------------------------------------- forward and backward (S4.2, S4.3)
    // idx and targets are Int32Array [B*T]. Returns the mean loss, or NaN when there are no targets.
    function forward(m, idx, B, T, targets) {
      B |= 0; T |= 0;
      const c0 = m.cfg, V = c0.vocab, C = c0.width, H = c0.heads, L = c0.layers, F = c0.mlp * C, N = B * T, P = m.p, ws = workspace(m, B);
      const x = ws.x, wte = P.wte, wpe = P.wpe;
      for (let n = 0; n < N; n++) { const eo = idx[n] * C, po = (n % T) * C, o = n * C; for (let i = 0; i < C; i++) x[o + i] = wte[eo + i] + wpe[po + i]; }
      for (let l = 0; l < L; l++) {
        const c = ws.layers[l], p = 'h' + l + '.';
        layerNorm(x, P[p + 'ln1.g'], P[p + 'ln1.b'], c.a, c.xh1, c.rs1, N, C);
        linear(c.a, P[p + 'attn.qkv.w'], null, c.qkv, N, C, 3 * C, false);
        attention(c.qkv, c.att, c.o, B, T, C, H);
        linear(c.o, P[p + 'attn.proj.w'], P[p + 'attn.proj.b'], x, N, C, C, true);
        layerNorm(x, P[p + 'ln2.g'], P[p + 'ln2.b'], c.mm, c.xh2, c.rs2, N, C);
        linear(c.mm, P[p + 'mlp.fc.w'], P[p + 'mlp.fc.b'], c.hpre, N, C, F, false);
        const hp = c.hpre, th = c.th, ha = c.hact;
        for (let i = 0, n = N * F; i < n; i++) { const v = hp[i], t = Math.tanh(KAPPA * (v + GELU_C * v * v * v)); th[i] = t; ha[i] = 0.5 * v * (1 + t); }
        linear(c.hact, P[p + 'mlp.proj.w'], P[p + 'mlp.proj.b'], x, N, F, C, true);
      }
      layerNorm(x, P['lnf.g'], P['lnf.b'], ws.xf, ws.xhf, ws.rsf, N, C);
      linear(ws.xf, P['head.w'], null, ws.logits, N, C, V, false);
      if (!targets) return NaN;
      const lg = ws.logits, pr = ws.probs; let loss = 0;
      for (let n = 0; n < N; n++) {
        const o = n * V; let mx = -Infinity;
        for (let v = 0; v < V; v++) if (lg[o + v] > mx) mx = lg[o + v];
        let z = 0; for (let v = 0; v < V; v++) { const e = Math.exp(lg[o + v] - mx); pr[o + v] = e; z += e; }
        for (let v = 0; v < V; v++) pr[o + v] /= z;
        loss += Math.log(z) + mx - lg[o + targets[n]];
      }
      return loss / N;
    }

    // Call straight after forward(..., targets). Fills m.g. It overwrites the cached probabilities,
    // so every backward needs its own forward first.
    function backward(m, idx, B, T, targets) {
      B |= 0; T |= 0;
      const c0 = m.cfg, V = c0.vocab, C = c0.width, H = c0.heads, L = c0.layers, F = c0.mlp * C, N = B * T, P = m.p, G = m.g, ws = workspace(m, B);
      for (const k of m.names) G[k].fill(0);
      const dl = ws.probs, inv = 1 / N;
      for (let n = 0; n < N; n++) { const o = n * V; dl[o + targets[n]] -= 1; for (let v = 0; v < V; v++) dl[o + v] *= inv; }
      linearBack(ws.xf, dl, P['head.w'], G['head.w'], null, ws.dA, N, C, V);
      const dx = ws.dx;
      layerNormBack(ws.dA, ws.xhf, ws.rsf, P['lnf.g'], G['lnf.g'], G['lnf.b'], dx, N, C, false);
      for (let l = L - 1; l >= 0; l--) {
        const c = ws.layers[l], p = 'h' + l + '.';
        linearBack(c.hact, dx, P[p + 'mlp.proj.w'], G[p + 'mlp.proj.w'], G[p + 'mlp.proj.b'], ws.dH, N, F, C);
        const dH = ws.dH, hp = c.hpre, th = c.th;
        for (let i = 0, n = N * F; i < n; i++) { const v = hp[i], t = th[i]; dH[i] *= 0.5 * (1 + t) + 0.5 * v * (1 - t * t) * KAPPA * (1 + 3 * GELU_C * v * v); }
        linearBack(c.mm, dH, P[p + 'mlp.fc.w'], G[p + 'mlp.fc.w'], G[p + 'mlp.fc.b'], ws.dA, N, C, F);
        layerNormBack(ws.dA, c.xh2, c.rs2, P[p + 'ln2.g'], G[p + 'ln2.g'], G[p + 'ln2.b'], dx, N, C, true);
        linearBack(c.o, dx, P[p + 'attn.proj.w'], G[p + 'attn.proj.w'], G[p + 'attn.proj.b'], ws.dO, N, C, C);
        attentionBack(ws.dO, c.qkv, c.att, ws.dQKV, ws.dAtt, B, T, C, H);
        linearBack(c.a, ws.dQKV, P[p + 'attn.qkv.w'], G[p + 'attn.qkv.w'], null, ws.dA, N, C, 3 * C);
        layerNormBack(ws.dA, c.xh1, c.rs1, P[p + 'ln1.g'], G[p + 'ln1.g'], G[p + 'ln1.b'], dx, N, C, true);
      }
      const gwte = G.wte, gwpe = G.wpe;
      for (let n = 0; n < N; n++) { const eo = idx[n] * C, po = (n % T) * C, o = n * C; for (let i = 0; i < C; i++) { const g = dx[o + i]; gwte[eo + i] += g; gwpe[po + i] += g; } }
    }

    // ---------------------------------------------------------------- optimiser and schedule (S4.4)
    function gradNorm(m) { let s = 0; for (const k of m.names) { const g = m.g[k]; for (let i = 0; i < g.length; i++) s += g[i] * g[i]; } return Math.sqrt(s); }

    // Clip the whole gradient to norm 1 (PyTorch's clip_grad_norm_), then one AdamW update (PyTorch semantics).
    function adamw(m, lr, wd) {
      if (wd === undefined) wd = DECAY;
      const scale = Math.min(1, 1 / (gradNorm(m) + 1e-6));
      m.p1 *= BETA1; m.p2 *= BETA2; m.optSteps++;
      const stepSize = lr / (1 - m.p1), rc2 = 1 / Math.sqrt(1 - m.p2);
      for (const k of m.names) {
        const p = m.p[k], g = m.g[k], a = m.m1[k], v = m.m2[k], keep = m.decay[k] ? 1 - lr * wd : 1;
        for (let i = 0, n = p.length; i < n; i++) {
          const gi = g[i] * scale;
          const ai = a[i] = BETA1 * a[i] + (1 - BETA1) * gi;
          const vi = v[i] = BETA2 * v[i] + (1 - BETA2) * gi * gi;
          p[i] = p[i] * keep - stepSize * ai / (Math.sqrt(vi) * rc2 + ADAM_EPS);
        }
      }
    }

    // Learning rate for step index s (0-based) of a run planned for S steps: warm-up, cosine, then the floor.
    function lrAt(s, S, peak) {
      const floor = 0.1 * peak;
      if (s < WARMUP) return peak * (s + 1) / WARMUP;
      if (s >= S) return floor;
      return floor + 0.5 * (peak - floor) * (1 + Math.cos(Math.PI * (s - WARMUP) / (S - WARMUP)));
    }

    // ---------------------------------------------------------------- batches and evaluation (S4.5)
    function sampleBatch(data, B, T, rand, idx, tgt) {
      B |= 0; T |= 0;
      const span = data.length - T;
      for (let b = 0; b < B; b++) { const off = Math.floor(rand() * span); for (let t = 0; t < T; t++) { idx[b * T + t] = data[off + t]; tgt[b * T + t] = data[off + t + 1]; } }
    }
    function evalPlan(len, B, T, quick) {
      const nwin = Math.floor((len - 1) / T), EB = Math.min(B, nwin), nb = Math.floor(nwin / EB);
      const nq = quick ? Math.min(16, nb) : nb, stride = quick ? Math.max(1, Math.floor(nwin / (nq * EB))) : 1;
      return { nwin: nwin, EB: EB, nb: nb, n: nq, stride: stride, targets: nb * EB * T };
    }
    // A job: one batch per unit. Returns the mean loss, or null if halt() said to stop.
    function* evalJob(m, data, B, T, quick, halt) {
      B |= 0; T |= 0;
      const pl = evalPlan(data.length, B, T, quick), EB = pl.EB;
      const idx = new Int32Array(EB * T), tgt = new Int32Array(EB * T);
      let loss = 0;
      for (let k = 0; k < pl.n; k++) {
        if (halt && halt()) return null;
        for (let b = 0; b < EB; b++) { const off = ((k * EB + b) * pl.stride) * T; for (let t = 0; t < T; t++) { idx[b * T + t] = data[off + t]; tgt[b * T + t] = data[off + t + 1]; } }
        loss += forward(m, idx, EB, T, tgt);
        yield null;
      }
      return loss / pl.n;
    }
    function drain(gen, onEvent) { for (;;) { const r = gen.next(); if (r.done) return r.value; if (r.value && onEvent) for (const e of r.value) onEvent(e); } }
    function evalLoss(m, data, B, T, quick) { return drain(evalJob(m, data, B, T, quick, null)); }

    // ---------------------------------------------------------------- baselines (S4.8)
    function baselines(train, held, V, M) {
      const a = 0.1, uni = new Float64Array(V).fill(a), big = new Float64Array(V * V).fill(a), rows = new Float64Array(V).fill(a * V);
      for (let i = 0; i < train.length; i++) uni[train[i]]++;
      for (let i = 0; i + 1 < train.length; i++) { big[train[i] * V + train[i + 1]]++; rows[train[i]]++; }
      const tot = train.length + a * V; let lu = 0, lb = 0;
      for (let i = 1; i <= M; i++) { lu -= Math.log(uni[held[i]] / tot); lb -= Math.log(big[held[i - 1] * V + held[i]] / rows[held[i - 1]]); }
      return { uniform: Math.log(V), unigram: lu / M, bigram: lb / M };
    }

    // ---------------------------------------------------------------- sampling (S4.6)
    // One token from the model. ids is an array of token ids (any length; the last ctx are used).
    // Returns {id, p, pUsed, top} or null when a logit is not a finite number.
    function generateStep(m, ids, temperature, topK, rand) {
      const V = m.cfg.vocab, ctx = m.cfg.ctx, T = Math.min(ids.length, ctx), start = ids.length - T;
      if (!m.gen) m.gen = { idx: new Int32Array(ctx), order: new Int32Array(V), p: new Float64Array(V), w: new Float64Array(V) };
      const G = m.gen, idx = G.idx, order = G.order, p = G.p, w = G.w;
      for (let t = 0; t < T; t++) idx[t] = ids[start + t];
      forward(m, idx, 1, T, null);
      const lg = workspace(m, 1).logits, lo = (T - 1) * V;
      let mx = -Infinity, arg = 0, z = 0;
      for (let v = 0; v < V; v++) { const x = lg[lo + v]; if (!(x - x === 0)) return null; if (x > mx) { mx = x; arg = v; } order[v] = v; }
      for (let v = 0; v < V; v++) { p[v] = Math.exp(lg[lo + v] - mx); z += p[v]; }
      for (let v = 0; v < V; v++) p[v] /= z;
      order.sort(function (a, b) { return lg[lo + b] - lg[lo + a] || a - b; });
      let pick = arg, zu = 1;
      w.fill(0);
      if (temperature <= 0) w[arg] = 1;
      else {
        const useK = topK > 0 && topK < V, keep = useK ? topK : V;
        zu = 0;
        for (let j = 0; j < keep; j++) { const v = useK ? order[j] : j; w[v] = Math.exp((lg[lo + v] - mx) / temperature); zu += w[v]; }
        let r = rand() * zu; pick = useK ? order[keep - 1] : V - 1;
        for (let j = 0; j < keep; j++) { const v = useK ? order[j] : j; r -= w[v]; if (r < 0) { pick = v; break; } }
      }
      const top = [];
      for (let j = 0; j < Math.min(8, V); j++) { const v = order[j]; top.push({ id: v, p: p[v], pUsed: w[v] / zu }); }
      return { id: pick, p: p[pick], pUsed: w[pick] / zu, top: top };
    }

    // ---------------------------------------------------------------- real-word share (S4.9)
    function wordList(text) { const out = [], ws = text.match(/[\p{L}\p{M}]+/gu) || []; for (const w of ws) if (countCodePoints(w) >= 3) out.push(w.toLowerCase()); return out; }
    function spaceShare(text) { const n = countCodePoints(text); return n ? countMatches(text, /[ \n]/g) / n : 0; }
    // samples: generated strings (without their prompts). reference: a Set of lower-case words.
    function wordShare(samples, reference, trainSpaceShare) {
      let total = 0, found = 0;
      for (const s of samples) {
        let ws = s.match(/[\p{L}\p{M}]+/gu) || [];
        if (/[\p{L}\p{M}]$/u.test(s)) ws = ws.slice(0, -1);
        for (const w of ws) if (countCodePoints(w) >= 3) { total++; if (reference.has(w.toLowerCase())) found++; }
      }
      const ok = total >= 20 && reference.size >= 50 && trainSpaceShare >= 0.08;
      return { share: ok ? found / total : null, words: total, found: found };
    }

    // ---------------------------------------------------------------- 8-bit weights (S4.7)
    function quantize(w) {
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < w.length; i++) { const x = w[i]; if (x < lo) lo = x; if (x > hi) hi = x; }
      const scale = (hi - lo) / 255, q = new Uint8Array(w.length);
      if (scale !== 0) for (let i = 0; i < w.length; i++) q[i] = Math.min(255, Math.max(0, Math.floor((w[i] - lo) / scale + 0.5)));
      return { lo: lo, scale: scale, q: q };
    }
    function dequantize(q, lo, scale, out) { for (let i = 0; i < q.length; i++) out[i] = lo + q[i] * scale; return out; }

    // ---------------------------------------------------------------- model files (S5.1, S5.2)
    const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    function b64encode(bytes) {
      const parts = []; let s = '';
      for (let i = 0; i < bytes.length; i += 3) {
        const a = bytes[i], b = i + 1 < bytes.length ? bytes[i + 1] : 0, c = i + 2 < bytes.length ? bytes[i + 2] : 0;
        s += B64[a >> 2] + B64[(a & 3) << 4 | b >> 4] + (i + 1 < bytes.length ? B64[(b & 15) << 2 | c >> 6] : '=') + (i + 2 < bytes.length ? B64[c & 63] : '=');
        if (s.length >= 8192) { parts.push(s); s = ''; }
      }
      parts.push(s);
      return parts.join('');
    }
    let B64REV = null;
    function b64decode(str, nbytes) { // returns null on any character outside the alphabet
      if (!B64REV) { B64REV = new Int16Array(128).fill(-1); for (let i = 0; i < 64; i++) B64REV[B64.charCodeAt(i)] = i; }
      const out = new Uint8Array(nbytes); let o = 0;
      for (let i = 0; i < str.length; i += 4) {
        const q = [0, 0, 0, 0];
        for (let j = 0; j < 4; j++) {
          const ch = str.charCodeAt(i + j);
          if (ch === 61 && i + 4 >= str.length && j >= 2) { q[j] = 0; continue; }
          const v = ch < 128 ? B64REV[ch] : -1;
          if (v < 0) return null;
          q[j] = v;
        }
        const n = q[0] << 18 | q[1] << 12 | q[2] << 6 | q[3];
        if (o < nbytes) out[o++] = n >> 16 & 255;
        if (o < nbytes) out[o++] = n >> 8 & 255;
        if (o < nbytes) out[o++] = n & 255;
      }
      return o === nbytes ? out : null;
    }
    function b64len(nbytes) { return 4 * Math.ceil(nbytes / 3); }
    function f32bytes(arr) { const out = new Uint8Array(arr.length * 4), dv = new DataView(out.buffer); for (let i = 0; i < arr.length; i++) dv.setFloat32(i * 4, arr[i], true); return out; }

    const PROV_KEYS = ['madeBy', 'engine', 'textId', 'textTitle', 'textChars', 'textHash', 'seed', 'steps', 'batch', 'peakLr', 'heldOutLoss', 'created', 'node'];
    function cleanProvenance(p) {
      const out = {};
      if (!isObj(p)) return out;
      for (const k of PROV_KEYS) {
        const v = own(p, k);
        if (typeof v === 'string') out[k] = v.slice(0, 200);
        else if (typeof v === 'number' && isFinite(v)) out[k] = v;
      }
      return out;
    }

    // flat: all weights in canonical order. Returns the plain object that JSON.stringify turns into a model file.
    function toFile(cfg, itos, flat, encoding, provenance) {
      const tensors = []; let o = 0;
      for (const e of paramSpec(cfg)) {
        const n = e[1].reduce(function (a, b) { return a * b; }, 1), w = flat.subarray(o, o + n); o += n;
        if (encoding === 'q8') { const r = quantize(w); tensors.push({ name: e[0], shape: e[1], lo: r.lo, scale: r.scale, data: b64encode(r.q) }); }
        else tensors.push({ name: e[0], shape: e[1], data: b64encode(f32bytes(w)) });
      }
      return { format: 'mfs-model', version: 1,
        config: { vocab: cfg.vocab, ctx: cfg.ctx, width: cfg.width, heads: cfg.heads, layers: cfg.layers, mlp: cfg.mlp },
        tokenizer: { type: 'char', itos: itos.slice() }, encoding: encoding === 'q8' ? 'q8' : 'f32', tensors: tensors,
        provenance: cleanProvenance(provenance) };
    }

    // input: a JSON string or an already parsed object. byteSize: the file's size if known.
    // Returns {ok: true, cfg, itos, flat, encoding, provenance} or {ok: false, error}. Nothing outside is changed.
    function validateFile(input, byteSize) {
      const bad = function (msg) { return { ok: false, error: msg }; };
      if ((typeof byteSize === 'number' && byteSize > LIMITS.fileBytes) || (typeof input === 'string' && input.length > LIMITS.fileBytes)) return bad('This file is larger than 8 MB, which is the most a model file may be.');
      let f = input;
      if (typeof input === 'string') { try { f = JSON.parse(input); } catch (e) { return bad('This is not a JSON file, or it is cut short.'); } }
      if (!isObj(f)) return bad('This is not a model file: its top level is not an object.');
      if (own(f, 'format') !== 'mfs-model' || own(f, 'version') !== 1) return bad('This is not a version 1 model file from Model from scratch.');
      const cfg = checkCfg(own(f, 'config'));
      if (typeof cfg === 'string') return bad(cfg);
      const tok = own(f, 'tokenizer'), itosIn = isObj(tok) ? own(tok, 'itos') : undefined;
      if (!Array.isArray(itosIn) || itosIn.length !== cfg.vocab) return bad('The vocabulary list must have exactly ' + cfg.vocab + ' entries.');
      if (itosIn[0] !== '<unk>') return bad('The first vocabulary entry must be <unk>.');
      const itos = ['<unk>'], seen = new Set();
      for (let i = 1; i < itosIn.length; i++) {
        const s = itosIn[i];
        if (typeof s !== 'string' || s.length < 1 || s.length > 2 || countCodePoints(s) !== 1 || /[\uD800-\uDFFF]/u.test(s)) return bad('Vocabulary entry ' + i + ' is not a single character.');
        if (seen.has(s)) return bad('Vocabulary entry ' + i + ' repeats an earlier entry.');
        seen.add(s); itos.push(s);
      }
      const encoding = own(f, 'encoding');
      if (encoding !== 'f32' && encoding !== 'q8') return bad('The weight encoding must be f32 or q8.');
      const tensors = own(f, 'tensors'), spec = paramSpec(cfg);
      if (!Array.isArray(tensors) || tensors.length !== spec.length) return bad('The file must hold exactly ' + spec.length + ' tensors for this model size.');
      let total = 0;
      for (let i = 0; i < spec.length; i++) {
        const t = tensors[i], want = spec[i];
        if (!isObj(t) || own(t, 'name') !== want[0]) return bad('Tensor ' + (i + 1) + ' should be "' + want[0] + '".');
        const sh = own(t, 'shape');
        if (!Array.isArray(sh) || sh.length !== want[1].length || sh.some(function (v, j) { return v !== want[1][j]; })) return bad('Tensor "' + want[0] + '" has the wrong shape. It should be [' + want[1].join(', ') + '].');
        const n = want[1].reduce(function (a, b) { return a * b; }, 1), data = own(t, 'data');
        if (typeof data !== 'string' || data.length !== b64len(encoding === 'q8' ? n : 4 * n)) return bad('Tensor "' + want[0] + '" holds the wrong amount of data.');
        if (encoding === 'q8') {
          const lo = own(t, 'lo'), sc = own(t, 'scale');
          if (typeof lo !== 'number' || !isFinite(lo) || typeof sc !== 'number' || !isFinite(sc) || sc < 0) return bad('Tensor "' + want[0] + '" has a missing or invalid range (lo, scale).');
        }
        total += n;
      }
      const flat = new Float32Array(total); let o = 0;
      for (let i = 0; i < spec.length; i++) {
        const t = tensors[i], n = spec[i][1].reduce(function (a, b) { return a * b; }, 1);
        const bytes = b64decode(own(t, 'data'), encoding === 'q8' ? n : 4 * n);
        if (!bytes) return bad('Tensor "' + spec[i][0] + '" is not valid base64.');
        if (encoding === 'q8') dequantize(bytes, own(t, 'lo'), own(t, 'scale'), flat.subarray(o, o + n));
        else { const dv = new DataView(bytes.buffer); for (let j = 0; j < n; j++) flat[o + j] = dv.getFloat32(j * 4, true); }
        for (let j = 0; j < n; j++) { const v = flat[o + j]; if (!(v - v === 0) || v > LIMITS.weight || v < -LIMITS.weight) return bad('Tensor "' + spec[i][0] + '" holds a value that is not a number, or is larger than 10,000.'); }
        o += n;
      }
      return { ok: true, cfg: cfg, itos: itos, flat: flat, encoding: encoding, provenance: cleanProvenance(own(f, 'provenance')) };
    }
    // Builds a model from a validated file. Throws with code "invalid" and the validator's message.
    function fromFile(input, byteSize) {
      const v = validateFile(input, byteSize);
      if (!v.ok) fail('invalid', v.error);
      const m = createModel(v.cfg, 0, { blank: true });
      setFlatWeights(m, v.flat);
      return { model: m, itos: v.itos, provenance: v.provenance, encoding: v.encoding };
    }

    // ---------------------------------------------------------------- Session
    // Holds a text, a model and a run. Long operations are generator functions ("jobs"): each next()
    // does one unit of work (a training step, an evaluation batch, a generated token) and yields
    // either null or a list of events. The final value is the reply.
    function Session() {
      const S = { builtins: {}, text: null, ft: null, model: null, itos: null, stoi: null, ids: null, seed: 1337, initSeed: null,
        hyper: { peakLr: 0.006, batch: 8, steps: 1200 }, rand: null, priv: false, pauseFlag: false, stopFlag: false,
        bidx: null, btgt: null, started: false, share0: undefined, lastFull: null };

      function num(v, lo, hi, what) { if (typeof v !== 'number' || !(v >= lo && v <= hi)) fail('range', what + ' must be a number from ' + lo + ' to ' + hi + '.'); return v; }
      function int(v, lo, hi, what) { if (!isInt(v) || v < lo || v > hi) fail('range', what + ' must be a whole number from ' + lo + ' to ' + hi + '.'); return v; }
      function needModel() { if (!S.model) fail('no-model', 'There is no model yet. Create one first.'); return S.model; }
      function needText() { if (!S.text) fail('no-text', 'There is no text yet. Choose one first.'); return S.text; }

      function prepText(o) {
        let raw, rec;
        if (typeof o.text === 'string') {
          if (o.text.length > LIMITS.pasteUnits) fail('too-large', 'This text is too long. The lab accepts up to 2,000,000 characters.');
          if (looksBinary(o.text)) fail('not-text', 'This does not look like plain text. Choose a .txt file, or paste the text itself.');
          raw = o.text; rec = { id: 'custom', title: 'Your own text', builtin: false, prompt: null };
        } else {
          const b = own(S.builtins, String(o.textId));
          if (!b) fail('no-text', 'Unknown built-in text.');
          raw = b.text; rec = { id: b.id, title: b.title, builtin: true, prompt: b.prompt };
        }
        const c = clean(raw);
        const n = c.counts.charsAfter;
        if (n < LIMITS.textMin) fail('too-short', 'After cleaning, this text has ' + n + ' characters. The lab needs at least 2,000.');
        if (n > LIMITS.textMax) fail('too-large', 'After cleaning, this text has ' + n + ' characters. The lab accepts up to 2,000,000.');
        rec.clean = c.text; rec.counts = c.counts; rec.n = n; rec.nTrain = Math.floor(0.9 * n); rec.nHeld = n - rec.nTrain;
        let off = 0, k = 0;
        while (k < rec.nTrain) { const cu = c.text.charCodeAt(off); off += (cu >= 0xD800 && cu <= 0xDBFF && off + 1 < c.text.length && (c.text.charCodeAt(off + 1) & 0xFC00) === 0xDC00) ? 2 : 1; k++; }
        rec.trainText = c.text.slice(0, off);
        if (rec.builtin) { rec.itos = builtinVocab(); rec.distinct = buildVocab(c.text).distinct; }
        else { const v = buildVocab(rec.trainText); rec.itos = v.itos; rec.distinct = buildVocab(c.text).distinct; }
        rec.stoi = makeStoi(rec.itos);
        if (rec.prompt === null) rec.prompt = Array.from(c.text.slice(0, 16)).slice(0, 4).join('');
        rec.spaceShare = spaceShare(rec.trainText); rec.words = null; rec.hash = fnv1a(c.text);
        return rec;
      }
      function refWords(rec) { if (!rec.words) rec.words = new Set(wordList(rec.trainText)); return rec.words; }
      function encodeFor(rec) { const ids = encode(rec.clean, S.stoi); return { ids: ids, train: ids.subarray(0, rec.nTrain), held: ids.subarray(rec.nTrain) }; }
      function reencode() { if (S.text && S.stoi) S.ids = encodeFor(S.text); }
      function batchStream() { S.rand = mulberry32((S.seed + 1 + Math.imul(S.model.step, 1000003)) >>> 0); }
      function textReply(rec, stoi) {
        return { textId: rec.id, title: rec.title, clean: rec.counts, chars: rec.n, vocab: rec.itos.length, itos: rec.itos, distinct: rec.distinct,
          unknown: countUnknown(rec.clean, stoi), nTrain: rec.nTrain, nHeld: rec.nHeld, sample: rec.clean.slice(0, 400), prompt: rec.prompt,
          hash: rec.hash, private: S.priv };
      }

      S.setBuiltins = function (list) { for (const b of list) if (b && typeof b.id === 'string') S.builtins[b.id] = b; };

      S.setText = function (o) {
        const rec = prepText(o || {});
        if (o.forModel) {
          needModel();
          S.ft = rec; if (!rec.builtin) S.priv = true;
          return textReply(rec, S.stoi);
        }
        S.text = rec; if (!rec.builtin) S.priv = true;
        reencode();
        const reply = textReply(rec, rec.stoi);
        reply.unknownForModel = S.stoi ? countUnknown(rec.clean, S.stoi) : null;
        return reply;
      };

      function adopt(m, itos) { S.model = m; S.itos = itos; S.stoi = makeStoi(itos); S.ft = null; S.started = false; S.share0 = undefined; S.lastFull = null; reencode(); }

      S.createModel = function (o) {
        const text = needText();
        const c = Object.assign({}, o && o.cfg, { vocab: text.itos.length, mlp: 4 });
        for (const k of ['ctx', 'width', 'heads', 'layers']) if (typeof c[k] === 'string' && /^\d+$/.test(c[k])) c[k] = Number(c[k]);
        const cfg = checkCfg(c);
        if (typeof cfg === 'string') fail('range', cfg);
        const seed = int(o.seed === undefined ? 1337 : o.seed, 0, 4294967295, 'The seed');
        const m = createModel(cfg, seed);
        S.seed = seed; S.initSeed = seed; S.priv = !text.builtin;
        adopt(m, text.itos.slice());
        batchStream();
        return { params: m.nparams, cfg: m.cfg, perTensor: m.names.map(function (k) { return { name: k, shape: m.shape[k], count: m.p[k].length }; }), private: S.priv, step: 0,
          itos: S.itos, seed: seed, baselines: S.baselines(), weights: flatWeights(m) };
      };

      function fitBatch(ctx) { let lowered = false; while (S.hyper.batch * ctx > 1024 && S.hyper.batch > 4) { S.hyper.batch = S.hyper.batch / 2; lowered = true; } return lowered; }

      S.loadModel = function (o) {
        const r = fromFile(o.file, o.size);
        const st = r.provenance.steps;
        r.model.step = isInt(st) && st >= 0 && st <= 10000000 ? st : 0;
        S.seed = isInt(r.provenance.seed) && r.provenance.seed >= 0 && r.provenance.seed <= 4294967295 ? r.provenance.seed : 1337;
        S.initSeed = null; S.priv = true;
        adopt(r.model, r.itos);
        const lowered = fitBatch(r.model.cfg.ctx);
        batchStream();
        return { params: r.model.nparams, cfg: r.model.cfg, itos: r.itos, encoding: r.encoding, provenance: r.provenance, step: r.model.step,
          unknown: S.text ? countUnknown(S.text.clean, S.stoi) : { distinct: 0, total: 0 }, batch: S.hyper.batch, batchLowered: lowered, private: true,
          seed: S.seed, baselines: S.text ? S.baselines() : null, weights: flatWeights(r.model) };
      };

      // Loads a model that comes from the page's own data: the shipped example, or a checkpoint of a built-in text.
      S.restore = function (o) {
        const r = fromFile(o.file);
        const rec = (S.text && S.text.id === o.textId && S.text.builtin) ? S.text : prepText({ textId: o.textId });
        r.model.step = int(o.step, 0, 10000000, 'The step');
        if (o.hyper) applyHyper(o.hyper);
        S.text = rec; S.priv = false;
        S.seed = isInt(o.seed) && o.seed >= 0 && o.seed <= 4294967295 ? o.seed : 1337;
        S.initSeed = o.fromSeed ? S.seed : null;
        adopt(r.model, r.itos);
        fitBatch(r.model.cfg.ctx);
        S.started = true;
        batchStream();
        return { params: r.model.nparams, cfg: r.model.cfg, itos: r.itos, step: r.model.step, text: textReply(rec, S.stoi), private: false, baselines: S.baselines(),
          perTensor: r.model.names.map(function (k) { return { name: k, shape: r.model.shape[k], count: r.model.p[k].length }; }) };
      };

      function applyHyper(h) {
        if (!h) return S.hyper;
        const out = { peakLr: S.hyper.peakLr, batch: S.hyper.batch, steps: S.hyper.steps };
        if (h.peakLr !== undefined) out.peakLr = num(h.peakLr, 0.00001, 0.1, 'The learning rate');
        if (h.batch !== undefined) { if (LIMITS.batch.indexOf(h.batch) === -1) fail('range', 'The batch size must be 4, 8 or 16.'); out.batch = h.batch | 0; }
        if (h.steps !== undefined) out.steps = int(h.steps, 1, 100000, 'The planned number of steps');
        S.hyper = out;
        if (S.model) fitBatch(S.model.cfg.ctx);
        return S.hyper;
      }
      S.setHyper = function (h) { return applyHyper(h); };
      // The three simple baselines for the current text, scored on the same targets as the full unseen-text loss.
      S.baselines = function () {
        const m = needModel(); needText();
        const pl = evalPlan(S.ids.held.length, S.hyper.batch, m.cfg.ctx, false);
        return baselines(S.ids.train, S.ids.held, m.cfg.vocab, pl.targets);
      };

      function buffers(B, T) { if (!S.bidx || S.bidx.length !== B * T) { S.bidx = new Int32Array(B * T); S.btgt = new Int32Array(B * T); } }
      // One training step on `data`. Returns the loss, or NaN (and changes nothing) if the loss is not finite.
      function trainStep(m, data, lr) {
        const B = S.hyper.batch, T = m.cfg.ctx; buffers(B, T);
        sampleBatch(data, B, T, S.rand, S.bidx, S.btgt);
        const loss = forward(m, S.bidx, B, T, S.btgt);
        if (!(loss - loss === 0)) return NaN;
        backward(m, S.bidx, B, T, S.btgt);
        adamw(m, lr);
        m.step++;
        return loss;
      }

      function promptIds(text) { let ids = encode(typeof text === 'string' ? text : '', S.stoi); if (ids.length === 0) ids = encode(needText().prompt, S.stoi); return Array.from(ids); }
      // A job: prompt plus n tokens from one sampling stream. Returns {step, text, ids, probs, promptLen} or null if halted.
      function* sampleJob(m, pids, n, temperature, seed, halt) {
        const rand = mulberry32(seed), ids = pids.slice(), probs = [];
        for (let i = 0; i < n; i++) {
          if (halt && halt()) return null;
          const r = generateStep(m, ids, temperature, 0, rand);
          if (!r) return null;
          ids.push(r.id); probs.push(r.p);
          yield null;
        }
        return { step: m.step, text: decode(ids, S.itos), ids: ids, probs: probs, promptLen: pids.length };
      }
      // A job: the real-word share of model m, measured as S4.9 says.
      function* shareJob(m, step) {
        const text = needText(), pids = promptIds(text.prompt), outs = [];
        for (let k = 0; k < 8; k++) {
          const r = yield* sampleJob(m, pids, 150, 1.0, sampleSeed(S.seed, step, k), null);
          if (!r) return { share: null, words: 0, found: 0 };
          outs.push(decode(r.ids.slice(pids.length), S.itos));
        }
        return wordShare(outs, refWords(text), text.spaceShare);
      }

      S.step = function () {
        const m = needModel(); needText();
        const lr = lrAt(m.step, S.hyper.steps, S.hyper.peakLr);
        if (!S.text.builtin) S.priv = true;
        const before = trainStep(m, S.ids.train, lr);
        if (!(before - before === 0)) fail('diverged', 'The loss stopped being a number.');
        const after = forward(m, S.bidx, S.hyper.batch, m.cfg.ctx, S.btgt);
        S.started = true; S.lastFull = null;
        return { step: m.step, lr: lr, lossBefore: before, lossAfter: after, batch: S.hyper.batch, ctx: m.cfg.ctx, weights: flatWeights(m) };
      };

      // o: {steps, hyper, evalEvery, sampleEveryMs, sampleAtSteps, prompt, sampleLen, temperature}
      S.train = function* (o) {
        o = o || {};
        const m = needModel(), text = needText();
        const hy = applyHyper(o.hyper);
        const steps = int(o.steps, 1, 100000, 'The number of steps');
        const evalEvery = o.evalEvery === undefined ? 100 : int(o.evalEvery, 1, 100000, 'evalEvery');
        const everyMs = o.sampleEveryMs === undefined ? 4000 : num(o.sampleEveryMs, 0, 3600000, 'sampleEveryMs');
        const sLen = o.sampleLen === undefined ? 48 : int(o.sampleLen, 1, 2000, 'sampleLen');
        const temp = o.temperature === undefined ? 0.8 : num(o.temperature, 0, 2, 'The temperature');
        const at = Array.isArray(o.sampleAtSteps) ? o.sampleAtSteps : [];
        const pids = promptIds(o.prompt === undefined ? text.prompt : o.prompt);
        const T = m.cfg.ctx, data = S.ids.train, held = S.ids.held;
        const halt = function () { return S.pauseFlag; };
        S.pauseFlag = false; S.lastFull = null;
        if (!text.builtin) S.priv = true;
        let reason = null, done = 0, acc = 0, accN = 0, lastSample = now();
        const losses = [], t0 = now(); let tSteps = 0;
        // samples are timed from the start of the one before, so that a slow device still shows one every `everyMs` or so
        const sample = function* (ev) { lastSample = now(); const s = yield* sampleJob(m, pids, sLen, temp, sampleSeed(S.seed, m.step, 0), halt); if (s) { s.type = 'sample'; ev.push(s); } };
        if (!S.started) {
          const ev = [];
          const q = yield* evalJob(m, held, hy.batch, T, true, halt);
          if (q !== null) ev.push({ type: 'heldOut', step: m.step, loss: q, full: false });
          if (everyMs > 0 || at.indexOf(m.step) !== -1) yield* sample(ev);
          S.started = true;
          yield ev;
        }
        while (done < steps) {
          if (S.pauseFlag) { reason = 'paused'; break; }
          const ts = now(), lr = lrAt(m.step, hy.steps, hy.peakLr);
          const loss = trainStep(m, data, lr);
          if (!(loss - loss === 0)) { reason = 'diverged'; break; }
          tSteps += now() - ts; done++; losses.push(loss); acc += loss; accN++;
          const ev = [];
          const left = steps - done, sps = done / (tSteps / 1000);
          ev.push({ type: 'progress', step: m.step, loss: loss, lr: lr, done: done, of: steps, stepsPerSec: sps, etaSec: done >= 20 ? left * ((now() - t0) / 1000) / done : null });
          if (m.step % 10 === 0) { ev.push({ type: 'trainPoint', step: m.step, loss: acc / accN }); acc = 0; accN = 0; }
          if (m.step % evalEvery === 0 && done < steps) {
            const q = yield* evalJob(m, held, hy.batch, T, true, halt);
            if (q !== null) { ev.push({ type: 'heldOut', step: m.step, loss: q, full: false }); ev.push({ type: 'checkpoint', step: m.step, weights: flatWeights(m) }); }
          }
          if (at.indexOf(m.step) !== -1 || (everyMs > 0 && now() - lastSample >= everyMs && done < steps)) yield* sample(ev);
          yield ev;
        }
        const ev = [];
        if (reason === null) reason = m.step >= hy.steps ? 'complete' : 'paused';
        if (reason === 'complete') {
          // The last sample is written and reported before the full evaluation. On a slow device that evaluation
          // takes a second or more, and the wait for a new sample must not include it.
          if (everyMs > 0 && at.indexOf(m.step) === -1) { S.pauseFlag = false; const last = []; yield* sample(last); if (last.length) yield last; }
          const full = yield* evalJob(m, held, hy.batch, T, false, null);
          S.lastFull = { step: m.step, loss: full, batch: hy.batch };
          ev.push({ type: 'heldOut', step: m.step, loss: full, full: true });
        } else if (reason === 'paused' && m.step % evalEvery === 0 && !S.pauseFlag) {
          const q = yield* evalJob(m, held, hy.batch, T, true, null);
          ev.push({ type: 'heldOut', step: m.step, loss: q, full: false });
        }
        if (reason !== 'diverged') ev.push({ type: 'checkpoint', step: m.step, weights: flatWeights(m) });
        S.pauseFlag = false;
        yield ev;
        return { step: m.step, reason: reason, done: done, losses: losses, stepsPerSec: done ? done / (tSteps / 1000) : null, seconds: (now() - t0) / 1000 };
      };

      // Stage 9: continue on a second text at a constant rate with a fresh optimiser.
      S.fineTune = function* (o) {
        o = o || {};
        const m = needModel(), text = needText();
        if (!S.ft) fail('no-text', 'Choose a second text first.');
        const steps = o.steps === undefined ? 300 : int(o.steps, 1, 100000, 'The number of steps');
        const lr = o.lr === undefined ? 0.002 : num(o.lr, 0.00001, 0.1, 'The learning rate');
        const T = m.cfg.ctx, B = S.hyper.batch, ft = S.ft, d2 = encodeFor(ft);
        const pids = promptIds(o.prompt === undefined ? text.prompt : o.prompt), seed = sampleSeed(S.seed, m.step, 0);
        const halt = function () { return S.pauseFlag; };
        S.pauseFlag = false; S.lastFull = null;
        if (!ft.builtin || !text.builtin) S.priv = true;
        const measure = function* () {
          const a = yield* evalJob(m, S.ids.held, B, T, false, null), b = yield* evalJob(m, d2.held, B, T, false, null);
          const s = yield* sampleJob(m, pids, 64, 0.8, seed, null);
          return { lossFirst: a, lossSecond: b, sample: s };
        };
        const before = yield* measure();
        resetOptimiser(m);
        let reason = null, done = 0; const t0 = now(), startStep = m.step;
        while (done < steps) {
          if (halt()) { reason = 'paused'; break; }
          const loss = trainStep(m, d2.train, lr);
          if (!(loss - loss === 0)) { reason = 'diverged'; break; }
          done++;
          yield [{ type: 'progress', step: m.step, loss: loss, lr: lr, done: done, of: steps, stepsPerSec: done / ((now() - t0) / 1000), etaSec: done >= 20 ? (steps - done) * ((now() - t0) / 1000) / done : null, fineTune: true }];
        }
        if (reason === null) reason = 'complete';
        if (reason === 'diverged') return { step: m.step, reason: reason, done: done };
        S.pauseFlag = false;
        const after = yield* measure();
        const pl = evalPlan(d2.held.length, B, T, false);
        yield [{ type: 'heldOut', step: m.step, loss: after.lossFirst, full: true }, { type: 'checkpoint', step: m.step, weights: flatWeights(m) }];
        S.lastFull = { step: m.step, loss: after.lossFirst, batch: B };
        return { step: m.step, startStep: startStep, reason: reason, done: done, lr: lr, before: before, after: after, firstTitle: text.title, secondTitle: ft.title,
          secondBaselines: baselines(d2.train, d2.held, m.cfg.vocab, pl.targets), unknown: countUnknown(ft.clean, S.stoi), seconds: (now() - t0) / 1000, private: S.priv };
      };

      S.evaluate = function* () {
        const m = needModel(), text = needText(), T = m.cfg.ctx, B = S.hyper.batch;
        // a run that has just completed already scored all of the unseen text: the weights have not changed since
        const fresh = S.lastFull && S.lastFull.step === m.step && S.lastFull.batch === B;
        const heldOut = fresh ? S.lastFull.loss : yield* evalJob(m, S.ids.held, B, T, false, null);
        S.lastFull = { step: m.step, loss: heldOut, batch: B };
        yield [{ type: 'heldOut', step: m.step, loss: heldOut, full: true }];
        const train = yield* evalJob(m, S.ids.train.subarray(0, text.nHeld), B, T, false, null);
        const pl = evalPlan(S.ids.held.length, B, T, false);
        const base = baselines(S.ids.train, S.ids.held, m.cfg.vocab, pl.targets);
        yield null;
        const ws = yield* shareJob(m, m.step);
        if (S.share0 === undefined && S.initSeed !== null) {
          if (m.step === 0) S.share0 = ws;
          else { const fresh = createModel(m.cfg, S.initSeed); S.share0 = yield* shareJob(fresh, 0); }
        }
        const s0 = S.share0 || null;
        return { step: m.step, heldOut: heldOut, train: train, baselines: base, wordShare: ws.share, words: ws.words, found: ws.found,
          wordShareStart: s0 ? s0.share : null, wordsStart: s0 ? s0.words : null, heldTokens: pl.targets };
      };

      // o: {prompt, n, temperature, topK, seed, stream}
      S.generate = function* (o) {
        o = o || {};
        const m = needModel();
        const n = int(o.n === undefined ? 100 : o.n, 1, 2000, 'The number of tokens');
        const temp = num(o.temperature === undefined ? 0.8 : o.temperature, 0, 2, 'The temperature');
        const topK = int(o.topK === undefined ? 0 : o.topK, 0, m.cfg.vocab, 'Top-k');
        const prompt = typeof o.prompt === 'string' ? o.prompt : '';
        if (countCodePoints(prompt) > LIMITS.promptChars) fail('range', 'The prompt may be at most 2,000 characters long.');
        const seed = o.seed === undefined ? S.seed : int(o.seed, 0, 4294967295, 'The seed');
        const stream = o.stream === undefined ? 0 : int(o.stream, 0, 1000000, 'The stream');
        let ids = Array.from(encode(prompt, S.stoi)), used = prompt;
        if (ids.length === 0) { used = needText().prompt; ids = Array.from(encode(used, S.stoi)); }
        const rand = mulberry32(sampleSeed(seed, m.step, stream)), start = ids.length;
        S.stopFlag = false;
        yield [{ type: 'prompt', text: used, replaced: used !== prompt, unknown: ids.filter(function (i) { return i === 0; }).length }];
        let stopped = false;
        for (let i = 0; i < n; i++) {
          if (S.stopFlag) { stopped = true; break; }
          const r = generateStep(m, ids, temp, topK, rand);
          if (!r) fail('non-finite', 'This model\'s numbers have grown too large to use.');
          ids.push(r.id);
          const top = r.top.map(function (t) { return { id: t.id, text: S.itos[t.id], p: t.p, pUsed: t.pUsed }; });
          yield [{ type: 'token', index: i, id: r.id, text: r.id === 0 ? '\uFFFD' : S.itos[r.id], p: r.p, pUsed: r.pUsed, top: top }];
        }
        S.stopFlag = false;
        return { text: decode(ids.slice(start), S.itos), prompt: used, tokens: ids.length - start, stopped: stopped, step: m.step };
      };

      // Stage 6: times full training steps and generation on a scratch model of the same size. The real model is untouched.
      S.bench = function* (o) {
        const m = needModel(), text = needText(), n = int(o && o.steps !== undefined ? o.steps : 20, 2, 200, 'The number of steps');
        const B = S.hyper.batch, T = m.cfg.ctx, tmp = createModel(m.cfg, 1), rand = mulberry32(12345);
        const idx = new Int32Array(B * T), tgt = new Int32Array(B * T);
        const one = function () { sampleBatch(S.ids.train, B, T, rand, idx, tgt); forward(tmp, idx, B, T, tgt); backward(tmp, idx, B, T, tgt); adamw(tmp, 0.001); };
        one(); yield null;
        let ms = 0;
        for (let i = 0; i < n; i++) { const t = now(); one(); ms += now() - t; yield null; }
        const ids = Array.from(S.ids.train.subarray(0, T)), g = mulberry32(1); let gms = 0; const gn = 30;
        generateStep(tmp, ids, 1, 0, g); yield null;
        for (let i = 0; i < gn; i++) { const t = now(); generateStep(tmp, ids, 1, 0, g); gms += now() - t; if (i % 5 === 4) yield null; }
        const msPerStep = ms / n;
        return { msPerStep: msPerStep, stepsPerSec: 1000 / msPerStep, tokensPerSec: B * T * 1000 / msPerStep, genTokensPerSec: 1000 / (gms / gn), batch: B, ctx: T, params: m.nparams, title: text.title };
      };

      // Stage 10: the same model with 8-bit weights, scored on the same unseen text.
      S.quantize = function* (o) {
        const m = needModel(); needText();
        const T = m.cfg.ctx, B = S.hyper.batch, flat = flatWeights(m);
        const heldOutF32 = yield* evalJob(m, S.ids.held, B, T, false, null);
        const tmp = createModel(m.cfg, 0, { blank: true });
        for (const k of m.names) { const r = quantize(m.p[k]); dequantize(r.q, r.lo, r.scale, tmp.p[k]); }
        yield null;
        const heldOutQ8 = yield* evalJob(tmp, S.ids.held, B, T, false, null);
        const f32 = JSON.stringify(toFile(m.cfg, S.itos, flat, 'f32', {})).length; yield null;
        const q8 = JSON.stringify(toFile(m.cfg, S.itos, flat, 'q8', {})).length;
        if (o && o.apply) { for (const k of m.names) m.p[k].set(tmp.p[k]); S.lastFull = null; }
        return { step: m.step, bytesF32: 4 * m.nparams, bytesQ8: m.nparams + 8 * m.names.length, fileF32: f32, fileQ8: q8, heldOutF32: heldOutF32, heldOutQ8: heldOutQ8, applied: !!(o && o.apply) };
      };

      S.provenance = function (created) {
        const text = needText(), m = needModel();
        const p = { madeBy: 'lab', engine: 'js', textId: text.id, textTitle: text.title, textChars: text.n, textHash: text.hash, seed: S.seed, steps: m.step, batch: S.hyper.batch, peakLr: S.hyper.peakLr };
        if (S.lastFull && S.lastFull.step === m.step) p.heldOutLoss = S.lastFull.loss;
        if (created) p.created = created;
        return p;
      };
      S.exportFile = function (o) {
        const m = needModel(), enc = o && o.encoding === 'q8' ? 'q8' : 'f32';
        const json = JSON.stringify(toFile(m.cfg, S.itos, flatWeights(m), enc, S.provenance(new Date().toISOString().slice(0, 19) + 'Z')));
        return { json: json, encoding: enc, chars: json.length, step: m.step };
      };
      // The model's own probabilities for the token after `prompt` (used by tests to compare two models exactly).
      S.nextProbs = function (o) {
        const m = needModel(), r = generateStep(m, promptIds(o && o.prompt), 0, 0, null);
        if (!r) fail('non-finite', 'This model\'s numbers have grown too large to use.');
        return { step: m.step, top: r.top.map(function (t) { return { id: t.id, text: S.itos[t.id], p: t.p }; }) };
      };
      S.info = function () {
        const m = S.model;
        return { hasModel: !!m, step: m ? m.step : 0, cfg: m ? m.cfg : null, params: m ? m.nparams : 0, hyper: S.hyper, seed: S.seed, private: S.priv,
          textId: S.text ? S.text.id : null, title: S.text ? S.text.title : null };
      };
      S.run = function (gen, onEvent) { return drain(gen, onEvent); };
      return S;
    }

    // ---------------------------------------------------------------- host: the message loop
    // The Blob worker and the main-thread fallback both run this. post(message, transferList) delivers
    // replies ({id, ok, result | error}) and events ({type, ...}). One training-class job runs at a time;
    // a generate job may run between its units.
    function createHost(post, opts) {
      const sliceMs = (opts && opts.sliceMs) || 30, progressMs = (opts && opts.progressMs) || 50, S = Session();
      const JOBS = { train: 1, fineTune: 1, evaluate: 1, quantize: 1, bench: 1 };
      let main = null, gen = null, scheduled = false, chan = null, pendingProgress = null, lastProgress = 0, pauseWaiters = [];

      function reply(id, result) { const w = result && result.weights; post({ id: id, ok: true, result: result }, w && w.buffer ? [w.buffer] : undefined); }
      function refuse(id, e) { post({ id: id, ok: false, error: { code: (e && e.code) || 'error', message: (e && e.message) || String(e) } }); }
      function emit(e) {
        if (e.type === 'progress') { pendingProgress = e; if (now() - lastProgress >= progressMs) flush(); return; }
        if (e.type === 'checkpoint') post(e, [e.weights.buffer]); else post(e, undefined);
      }
      function flush() { if (pendingProgress) { post(pendingProgress); pendingProgress = null; lastProgress = now(); } }
      function advance(job) { // one unit; returns true when the job has ended
        let r;
        try { r = job.gen.next(); } catch (e) { flush(); refuse(job.id, e); return true; }
        if (r.done) { flush(); reply(job.id, r.value); return true; }
        if (r.value) for (const e of r.value) { e.req = job.id; emit(e); }
        return false;
      }
      function pump() {
        scheduled = false;
        const t0 = now();
        do {
          if (!main && !gen) break;
          if (gen && advance(gen)) gen = null;
          if (main && advance(main)) { main = null; const w = pauseWaiters; pauseWaiters = []; for (const id of w) reply(id, { step: S.model ? S.model.step : 0 }); }
        } while (now() - t0 < sliceMs);
        if (main || gen) schedule();
      }
      function schedule() {
        if (scheduled) return;
        scheduled = true;
        if (typeof MessageChannel !== 'undefined') {
          if (!chan) { chan = new MessageChannel(); chan.port1.onmessage = pump; }
          chan.port2.postMessage(0);
        } else setTimeout(pump, 0);
      }
      function handle(msg) {
        const id = msg.id, type = msg.type;
        try {
          if (JOBS[type] === 1) {
            if (main) fail('busy', 'Another job is still running. Wait for it to finish, or pause it.');
            main = { id: id, gen: S[type](msg) }; schedule(); return;
          }
          if (type === 'generate') {
            if (gen) { for (let i = 0; i < 3; i++) { S.stopFlag = true; if (advance(gen)) break; } gen = null; }
            gen = { id: id, gen: S.generate(msg) }; schedule(); return;
          }
          if (type === 'pause') { if (main) { S.pauseFlag = true; pauseWaiters.push(id); } else reply(id, { step: S.model ? S.model.step : 0 }); return; }
          if (type === 'stop') { if (gen) S.stopFlag = true; reply(id, {}); return; }
          if (type === 'init') { S.setBuiltins(msg.texts || []); reply(id, {}); return; }
          if (type === 'info') { reply(id, S.info()); return; }
          if (type === 'setHyper') { reply(id, S.setHyper(msg.hyper)); return; }
          const BLOCKED = { setText: 1, createModel: 1, loadModel: 1, restore: 1, step: 1 };
          if (BLOCKED[type] === 1 && main) fail('busy', 'Another job is still running. Wait for it to finish, or pause it.');
          if (type === 'setText') { reply(id, S.setText(msg)); return; }
          if (type === 'createModel') { reply(id, S.createModel(msg)); return; }
          if (type === 'loadModel') { reply(id, S.loadModel(msg)); return; }
          if (type === 'restore') { reply(id, S.restore(msg)); return; }
          if (type === 'step') { reply(id, S.step()); return; }
          if (type === 'export') { reply(id, S.exportFile(msg)); return; }
          if (type === 'nextProbs') { reply(id, S.nextProbs(msg)); return; }
          if (type === 'baselines') { reply(id, S.baselines()); return; }
          fail('unknown', 'Unknown request: ' + type);
        } catch (e) { refuse(id, e); }
      }
      return { handle: handle, session: S };
    }

    return { LIMITS: LIMITS, ALPHABET: ALPHABET, mulberry32: mulberry32, makeNormal: makeNormal, sampleSeed: sampleSeed,
      clean: clean, looksBinary: looksBinary, countCodePoints: countCodePoints, builtinVocab: builtinVocab, buildVocab: buildVocab, makeStoi: makeStoi,
      encode: encode, decode: decode, countUnknown: countUnknown, fnv1a: fnv1a,
      checkCfg: checkCfg, paramSpec: paramSpec, countParams: countParams, createModel: createModel, resetOptimiser: resetOptimiser,
      flatWeights: flatWeights, setFlatWeights: setFlatWeights, forward: forward, backward: backward, gradNorm: gradNorm, adamw: adamw, lrAt: lrAt,
      sampleBatch: sampleBatch, evalPlan: evalPlan, evalJob: evalJob, evalLoss: evalLoss, baselines: baselines, generateStep: generateStep,
      wordList: wordList, wordShare: wordShare, quantize: quantize, dequantize: dequantize, b64encode: b64encode, b64decode: b64decode,
      toFile: toFile, fromFile: fromFile, validateFile: validateFile, Session: Session, createHost: createHost, drain: drain };
  }

  root.MFS = root.MFS || {};
  root.MFS.engineFactory = engineFactory;
  if (typeof module !== 'undefined' && module.exports) module.exports = engineFactory;
})(typeof self !== 'undefined' ? self : globalThis);
