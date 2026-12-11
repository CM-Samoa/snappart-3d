/* SnapPart 3D startup errors. Copyright 2026 CM Polvado. Apache-2.0. */
(function () {
  var errors = [];
  window.__snappartErrors = errors;

  // Messages that were on screen when the person pressed Dismiss. The same error
  // repeating stays quiet, but a different serious error opens the overlay again.
  var dismissedKeys = {};
  var shownKeys = [];
  var MAX_SHOWN = 12;

  function keyOf(text) {
    return String(text).split('\n')[0].slice(0, 300);
  }

  function dismiss() {
    for (var i = 0; i < shownKeys.length; i++) dismissedKeys[shownKeys[i]] = true;
    shownKeys = [];
    var el = document.getElementById('snappart-boot-error');
    if (el && el.parentNode) el.parentNode.removeChild(el);
  }

  function makeButton(label, onClick) {
    var button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.style.padding = '4px 12px';
    button.style.border = '1px solid #f87171';
    button.style.borderRadius = '8px';
    button.style.background = 'transparent';
    button.style.color = '#fecaca';
    button.style.font = 'inherit';
    button.style.cursor = 'pointer';
    button.addEventListener('click', onClick);
    return button;
  }

  function copyDetails(button) {
    var text = errors.join('\n\n');
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () {
          button.textContent = 'Copied';
        }, function () {
          button.textContent = 'Copy failed';
        });
        return;
      }
    } catch (err) {}
    button.textContent = 'Copy failed';
  }

  // The overlay covers the whole window, so it can always be closed. Closing it
  // silences only the messages that were showing. A different serious error opens
  // it again. Every error is still recorded in window.__snappartErrors and written
  // to the boot log.
  function show(text) {
    var key = keyOf(text);
    if (dismissedKeys[key]) return;
    if (shownKeys.indexOf(key) >= 0) return;
    if (shownKeys.length >= MAX_SHOWN) return;
    shownKeys.push(key);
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
      el.style.display = 'flex';
      el.style.flexDirection = 'column';
      el.style.padding = '16px';
      el.style.background = '#1e293b';
      el.style.color = '#fecaca';
      el.style.border = '1px solid #f87171';
      el.style.borderRadius = '12px';
      el.style.font = '13px/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

      var bar = document.createElement('div');
      bar.style.display = 'flex';
      bar.style.alignItems = 'center';
      bar.style.gap = '8px';
      bar.style.marginBottom = '12px';
      var title = document.createElement('strong');
      title.textContent = 'SnapPart 3D hit a problem';
      title.style.flex = '1';
      bar.appendChild(title);
      var copy = makeButton('Copy details', function () { copyDetails(copy); });
      copy.id = 'snappart-boot-error-copy';
      bar.appendChild(copy);
      var close = makeButton('Dismiss', dismiss);
      close.id = 'snappart-boot-error-dismiss';
      bar.appendChild(close);
      el.appendChild(bar);

      var body = document.createElement('div');
      body.id = 'snappart-boot-error-text';
      body.style.flex = '1';
      body.style.overflow = 'auto';
      body.style.whiteSpace = 'pre-wrap';
      el.appendChild(body);
      (document.body || document.documentElement).appendChild(el);
    }
    var textBox = document.getElementById('snappart-boot-error-text');
    if (textBox) textBox.textContent += String(text) + '\n';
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

  // Every error is recorded and reported. Only uncaught errors and failed
  // resource loads also open the overlay. A console.error call or an unhandled
  // promise rejection is often harmless, and covering the window for it left
  // people unable to use a working app.
  function note(text, openOverlay) {
    var line = String(text);
    if (isResizeObserverNoise(line)) return;
    errors.push(line);
    if (openOverlay) show(line);
    report('error', line);
  }

  window.addEventListener('error', function (event) {
    var target = event.target;
    if (target && target !== window && (target.src || target.href)) {
      note('Failed to load ' + (target.src || target.href), true);
      return;
    }
    if (isResizeObserverNoise(event && event.message)) return;
    var message = event.message || 'Script error';
    if (event.filename) message += '\n' + event.filename + ':' + event.lineno + ':' + event.colno;
    if (event.error && event.error.stack) message += '\n' + event.error.stack;
    note(message, true);
  }, true);

  window.addEventListener('unhandledrejection', function (event) {
    var reason = event.reason;
    var text = reason && (reason.stack || reason.message) ? (reason.stack || reason.message) : String(reason);
    note(text, false);
  });

  var originalError = console.error;
  console.error = function () {
    var parts = [];
    for (var i = 0; i < arguments.length; i++) parts.push(String(arguments[i]));
    var text = parts.join(' ');
    if (!isResizeObserverNoise(text)) note(text, false);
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
        var up = !!(toolbar && viewport && canvas && bed > 0 && mesh);
        var summary = 'init timeout toolbar=' + (toolbar ? 1 : 0) +
          ' viewport=' + (viewport ? 1 : 0) +
          ' canvas=' + (canvas ? 1 : 0) +
          ' bed=' + bed +
          ' mesh=' + (mesh ? 1 : 0) +
          ' errors=' + errors.length;
        // Only cover the window when the app really did not start. If it is up and
        // an earlier error was merely recorded, just log the summary.
        if (!up) {
          show('SnapPart 3D could not finish starting. Close and reopen the app. If this keeps happening, choose Copy details and send them to support.\n' + summary);
        }
        report('error', summary);
        return;
      }
      setTimeout(tick, 200);
    }
    setTimeout(tick, 200);
  }

  window.SnapPartBoot = { show: show, dismiss: dismiss, report: report, watch: watch };
})();
