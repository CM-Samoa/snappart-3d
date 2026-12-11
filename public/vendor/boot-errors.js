/* SnapPart 3D startup errors. Copyright 2026 CM Polvado. Apache-2.0. */
(function () {
  var errors = [];
  window.__snappartErrors = errors;

  function show(text) {
    var el = document.getElementById('snappart-boot-error');
    if (!el) {
      el = document.createElement('div');
      el.id = 'snappart-boot-error';
      el.setAttribute('role', 'alert');
      el.style.position = 'fixed';
      el.style.left = '24px';
      el.style.right = '24px';
      el.style.top = '24px';
      el.style.bottom = '24px';
      el.style.zIndex = '2147483646';
      el.style.overflow = 'auto';
      el.style.padding = '16px';
      el.style.background = '#1e293b';
      el.style.color = '#fecaca';
      el.style.border = '1px solid #f87171';
      el.style.borderRadius = '12px';
      el.style.font = '13px/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      el.style.whiteSpace = 'pre-wrap';
      (document.body || document.documentElement).appendChild(el);
    }
    el.textContent += String(text) + '\n';
  }

  function report(kind, message) {
    try {
      var internals = window.__TAURI_INTERNALS__;
      if (!internals || typeof internals.invoke !== 'function') return;
      var pending = internals.invoke('boot_report', {
        kind: String(kind).slice(0, 40),
        message: String(message).slice(0, 4000),
      });
      if (pending && typeof pending.then === 'function') {
        pending.then(function () {}, function () {});
      }
    } catch (err) {}
  }

  function isResizeObserverNoise(text) {
    var value = String(text || '');
    return value.indexOf('ResizeObserver loop limit exceeded') >= 0
      || value.indexOf('ResizeObserver loop completed with undelivered notifications') >= 0;
  }

  function note(text) {
    var line = String(text);
    if (isResizeObserverNoise(line)) return;
    errors.push(line);
    show(line);
    report('error', line);
  }

  window.addEventListener('error', function (event) {
    var target = event.target;
    if (target && target !== window && (target.src || target.href)) {
      note('Failed to load ' + (target.src || target.href));
      return;
    }
    if (isResizeObserverNoise(event && event.message)) return;
    var message = event.message || 'Script error';
    if (event.filename) message += '\n' + event.filename + ':' + event.lineno + ':' + event.colno;
    if (event.error && event.error.stack) message += '\n' + event.error.stack;
    note(message);
  }, true);

  window.addEventListener('unhandledrejection', function (event) {
    var reason = event.reason;
    var text = reason && (reason.stack || reason.message) ? (reason.stack || reason.message) : String(reason);
    note(text);
  });

  var originalError = console.error;
  console.error = function () {
    var parts = [];
    for (var i = 0; i < arguments.length; i++) parts.push(String(arguments[i]));
    var text = parts.join(' ');
    if (!isResizeObserverNoise(text)) note(text);
    return originalError.apply(console, arguments);
  };

  function watch() {
    var tries = 0;
    function tick() {
      tries += 1;
      var toolbar = document.querySelector('[data-testid="tool-add"]');
      var viewport = document.querySelector('[data-testid="viewport"]');
      var canvas = document.querySelector('canvas');
      var bed = 0;
      var mesh = false;
      try {
        bed = window.SnapPartApp && window.SnapPartApp.bedCount ? window.SnapPartApp.bedCount() : 0;
      } catch (err) {}
      try {
        mesh = !!(window.SnapPartApp && window.SnapPartApp.ready && window.SnapPartApp.ready());
      } catch (err) {}
      if (toolbar && viewport && canvas && bed > 0 && mesh && errors.length === 0) {
        report('ready', 'toolbar=1 viewport=1 canvas=1 bed=' + bed + ' errors=0');
        return;
      }
      if (tries >= 150) {
        var summary = 'init timeout toolbar=' + (toolbar ? 1 : 0) +
          ' viewport=' + (viewport ? 1 : 0) +
          ' canvas=' + (canvas ? 1 : 0) +
          ' bed=' + bed +
          ' mesh=' + (mesh ? 1 : 0) +
          ' errors=' + errors.length;
        show(summary);
        report('error', summary);
        return;
      }
      setTimeout(tick, 200);
    }
    setTimeout(tick, 200);
  }

  window.SnapPartBoot = { show: show, report: report, watch: watch };
})();
