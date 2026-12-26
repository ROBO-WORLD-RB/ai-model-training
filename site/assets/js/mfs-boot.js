/* Model from scratch: start-up.
 * Nothing computes until start() runs. It loads both typefaces (so no font is fetched later), starts the
 * engine, opens the lab on the example model, lets the first screen write its live row, and registers the
 * page's state snapshot. `saved` is whatever an earlier copy of this page handed over; it is untrusted.
 */
(function (root) {
  'use strict';
  const MFS = root.MFS, doc = root.document;
  let started = false;

  function start(saved) {
    if (started) return;            // idempotent: a host may call it more than once
    started = true;
    // Only a version 1 snapshot is read. Anything else, a later version included, is treated as no snapshot.
    if (!saved || typeof saved !== 'object' || !Object.prototype.hasOwnProperty.call(saved, 'v') || saved.v !== 1) saved = {};
    MFS.E = MFS.engineFactory(Float32Array);
    if (doc.fonts && doc.fonts.load) {
      for (const f of ['400 16px "Atkinson Hyperlegible Next"', '600 16px "Atkinson Hyperlegible Next"', '400 13px "Martian Mono"', '600 16px "Martian Mono"']) { try { doc.fonts.load(f).catch(function () {}); } catch (e) { /* the fallback stack is used */ } }
    }
    // Outside the artifact frame, links to other sites open in a new tab.
    if (!MFS.env.artifact) for (const a of doc.querySelectorAll('a[href^="https://"], a[href^="http://"]')) { a.target = '_blank'; a.rel = 'noopener'; }
    MFS.save.init();
    MFS.state.applyFields(saved);
    MFS.story.init();
    if (MFS.kit) MFS.kit.init();
    doc.documentElement.dataset.boot = 'starting';
    MFS.runner.start()
      .then(function () { return MFS.lab.init(saved); })
      .then(function () { doc.documentElement.dataset.boot = 'lab'; return MFS.story.heroLive(); })
      .then(function () { MFS.lab.starting = true; MFS.lab.render(); return MFS.lab.fillDemos(); })
      .then(function () { return MFS.lab.state === 'running' || MFS.lab.busy ? null : MFS.lab.measure(); })
      .then(function () { MFS.lab.starting = false; })
      .then(function () { doc.documentElement.dataset.boot = 'ready'; })
      .catch(function (e) {
        doc.documentElement.dataset.boot = 'failed';
        MFS.say(MFS.$('lab-note'), 'The lab could not start: ' + ((e && e.message) || 'unknown error') + ' The story above still reads without it.', 'error');
      });
    const hot = root.claude && root.claude.hot;
    if (hot && typeof hot.snapshot === 'function') { try { hot.snapshot(function () { return MFS.state.serialize(); }); } catch (e) { /* no snapshot here */ } }
  }

  if (root.claude?.hot?.ready) root.claude.hot.ready(start);
  else start(root.claude?.hot?.data ?? {});
})(typeof self !== 'undefined' ? self : globalThis);
