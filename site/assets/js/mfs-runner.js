/* Model from scratch: the runner.
 * Starts the engine in a Blob worker, or on this page in short time slices when a worker cannot start,
 * and gives the rest of the page one asynchronous interface to both:
 *
 *   MFS.runner.start()            -> Promise<{mode: "worker" | "page"}>
 *   MFS.runner.call(type, data, onEvent)   -> Promise<result>; rejects with {code, message}
 *   MFS.runner.on(type, fn)       events: progress, trainPoint, heldOut, sample, checkpoint, token, prompt, workerLost
 */
(function (root) {
  'use strict';
  const MFS = root.MFS = root.MFS || {};

  // Runs inside the worker. E is the engine. It refers to nothing else.
  function workerShell(E) {
    var host = E.createHost(function (message, transfer) { self.postMessage(message, transfer || []); }, { sliceMs: 30 });
    self.onmessage = function (event) { host.handle(event.data); };
    self.postMessage({ type: 'ready' });
  }
  function workerSource() { return 'var E=(' + MFS.engineFactory.toString() + ')(Float32Array);(' + workerShell.toString() + ')(E)'; }

  const listeners = {}, pending = new Map(), watchers = new Map();
  let nextId = 1, worker = null, host = null, url = null;

  function deliver(msg) {
    if (msg && typeof msg.ok === 'boolean') {       // a reply; events carry a type and no "ok" (a token event has its own id field)
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id); watchers.delete(msg.id);
      if (msg.ok) p.resolve(msg.result); else p.reject(msg.error);
      return;
    }
    const mine = msg && watchers.get(msg.req);
    if (mine) mine(msg);
    const fns = msg && listeners[msg.type];
    if (fns) for (const fn of fns) fn(msg);
  }
  function startFallback() {
    worker = null;
    if (!MFS.E) MFS.E = MFS.engineFactory(Float32Array);
    host = MFS.E.createHost(deliver, { sliceMs: 12, progressMs: 250 });   // on the page itself, fewer screen updates leave more time for training
    runner.mode = 'page';
  }
  function builtins() { const t = (MFS.data && MFS.data.texts) || {}; return Object.keys(t).map(function (k) { return t[k]; }); }
  function workerFailed() {
    if (!worker) return;
    try { worker.terminate(); } catch (e) { /* already gone */ }
    const lost = Array.from(pending.values());
    pending.clear(); watchers.clear();
    startFallback();
    runner.call('init', { texts: builtins() }).then(function () {
      for (const p of lost) p.reject({ code: 'worker-lost', message: 'The background worker stopped.' });
      deliver({ type: 'workerLost' });
    });
  }

  const runner = MFS.runner = {
    mode: null,
    workerSource: workerSource,
    start: function () {
      const boot = new Promise(function (resolve) {
        if (MFS.env.forceFallback || typeof root.Worker !== 'function' || typeof root.Blob !== 'function' || !root.URL || !root.URL.createObjectURL) { startFallback(); resolve(); return; }
        let settled = false;
        const give = function (ok) {
          if (settled) return; settled = true; clearTimeout(timer);
          if (ok) { runner.mode = 'worker'; worker.onmessage = function (e) { deliver(e.data); }; worker.onerror = function (e) { if (e && e.preventDefault) e.preventDefault(); workerFailed(); }; }
          else { try { if (worker) worker.terminate(); } catch (e) { /* ignore */ } startFallback(); }
          resolve();
        };
        const timer = setTimeout(function () { give(false); }, 1500);
        try {
          url = root.URL.createObjectURL(new root.Blob([workerSource()], { type: 'text/javascript' }));
          worker = new root.Worker(url);
          worker.onmessage = function (e) { if (e.data && e.data.type === 'ready') give(true); };
          worker.onerror = function (e) { if (e && e.preventDefault) e.preventDefault(); give(false); };
        } catch (e) { give(false); }
      });
      return boot.then(function () { return runner.call('init', { texts: builtins() }); }).then(function () { return { mode: runner.mode }; });
    },
    // onEvent, if given, receives the events that belong to this call (tokens of one generation, for example).
    call: function (type, data, onEvent) {
      return new Promise(function (resolve, reject) {
        const id = nextId++, msg = Object.assign({}, data, { id: id, type: type });
        pending.set(id, { resolve: resolve, reject: reject });
        if (onEvent) watchers.set(id, onEvent);
        if (worker) { try { worker.postMessage(msg); } catch (e) { pending.delete(id); reject({ code: 'error', message: String(e && e.message || e) }); } }
        else if (host) host.handle(msg);
        else { pending.delete(id); reject({ code: 'not-started', message: 'The engine has not started yet.' }); }
      });
    },
    on: function (type, fn) { (listeners[type] = listeners[type] || []).push(fn); }
  };
})(typeof self !== 'undefined' ? self : globalThis);
