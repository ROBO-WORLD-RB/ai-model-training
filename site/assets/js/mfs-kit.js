/* Model from scratch: the kit viewer.
 * Shows each file of the Python kit as text, copies it, and saves the whole kit as one ZIP built in the browser.
 * The files arrive as strings in assets/data/kit-files.js, which tools/pack_kit.js writes from kit/.
 */
(function (root) {
  'use strict';
  const MFS = root.MFS, $ = MFS.$;
  MFS.kit = {
    init: function () {
      const files = (MFS.data.kit && MFS.data.kit.files) || [], select = $('kit-file'), code = $('kit-code');
      if (!select || !code) return;
      const text = function (path) { const f = files.find(function (x) { return x.path === path; }); return f ? f.text : ''; };
      const show = function () { code.textContent = text(select.value); code.scrollTop = 0; MFS.say($('kit-note'), ''); $('kit-copy-box').hidden = true; };
      MFS.clear(select);
      for (const f of files) { const o = MFS.el('option', null, f.path); o.value = f.path; select.appendChild(o); }
      if (files.some(function (f) { return f.path === 'README.md'; })) select.value = 'README.md';
      select.addEventListener('change', show);
      show();
      MFS.copy($('btn-copy-kit'), function () { return text(select.value); }, $('kit-copy-box'), $('kit-note'));
      MFS.save.offer($('btn-save-kit'), { filename: 'model-from-scratch-kit.zip', type: 'application/zip', note: $('kit-note'),
        getData: function () { return MFS.zip(files.map(function (f) { return { path: 'model-from-scratch-kit/' + f.path, text: f.text }; })); } });
    }
  };
})(typeof self !== 'undefined' ? self : globalThis);
