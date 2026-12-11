import { open } from '@tauri-apps/plugin-dialog';
import { readFile } from '@tauri-apps/plugin-fs';
import { invoke } from '@tauri-apps/api/core';

function isTauri() {
  return typeof globalThis !== 'undefined' && !!globalThis.__TAURI_INTERNALS__;
}

function fileName(path) {
  const parts = String(path).split(/[/\\]/);
  return parts[parts.length - 1] || 'model';
}

async function browserHttp(url, opts) {
  const timeoutMs = opts.timeoutMs || 20000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: opts.method || 'GET',
      headers: opts.headers || {},
      body: opts.body,
      signal: controller.signal,
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text };
  } catch (err) {
    const aborted = err && (err.name === 'AbortError' || err.name === 'TimeoutError');
    return { ok: false, status: 0, text: '', error: aborted ? 'timeout' : 'network' };
  } finally {
    clearTimeout(timer);
  }
}

async function http(url, opts) {
  const options = opts || {};
  if (!isTauri()) return browserHttp(url, options);
  try {
    const reply = await invoke('http_request', {
      method: options.method || 'GET',
      url: String(url),
      headers: options.headers || {},
      body: options.body == null ? null : String(options.body),
    });
    return {
      ok: !!(reply && reply.ok),
      status: reply && reply.status ? reply.status : 0,
      text: reply && reply.text ? reply.text : '',
      error: reply && reply.error ? reply.error : '',
    };
  } catch (err) {
    const message = err && err.message ? String(err.message) : 'network';
    const timedOut = /timeout|timed out/i.test(message);
    return { ok: false, status: 0, text: '', error: timedOut ? 'timeout' : message };
  }
}

async function readBytes(path) {
  const bytes = await readFile(path);
  return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
}

async function testConfig() {
  if (!isTauri()) return { fixtures: '', ollama: '' };
  try {
    const cfg = await invoke('packaged_test_config');
    return {
      fixtures: cfg && cfg.fixtures ? cfg.fixtures : '',
      ollama: cfg && cfg.ollama ? cfg.ollama : '',
    };
  } catch (err) {
    return { fixtures: '', ollama: '' };
  }
}

// The packaged-app test can name the file to import. Exports have no page-level
// bypass: the page cannot choose where a file is written (see pick_export_path).
function testDialogPath(kind) {
  const hook = globalThis.__snappartTestDialog;
  if (!hook || hook.enabled !== true) return '';
  if (kind === 'import') return hook.importPath || '';
  return '';
}

async function saveBytes(defaultName, bytes, filters) {
  if (!isTauri()) return null;
  const filter = (filters && filters[0]) || {};
  // Rust shows the save dialog and remembers the chosen path. write_export can
  // only write to that path, so the page never passes a path of its own.
  const chosen = await invoke('pick_export_path', {
    defaultName: String(defaultName || 'SnapPart3D_Export'),
    filterName: String(filter.name || 'Files'),
    extensions: Array.isArray(filter.extensions) ? filter.extensions : [],
  });
  if (!chosen) return null;
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  // A Uint8Array goes over IPC as the raw request body, not a JSON array of numbers.
  await invoke('write_export', data);
  return chosen;
}

async function openFile() {
  if (!isTauri()) return null;
  const path = await open({
    title: 'SnapPart Import',
    multiple: false,
    filters: [{ name: '3D model', extensions: ['stl', '3mf', 'obj'] }],
  });
  const chosen = (path && !Array.isArray(path)) ? path : testDialogPath('import');
  if (!chosen) return null;
  const bytes = await readFile(chosen);
  return { name: fileName(chosen), bytes };
}

async function keySet(account, secret) {
  if (!isTauri()) return { ok: false, error: 'keychain-unavailable' };
  try {
    await invoke('key_set', { account, secret });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: 'keychain-unavailable' };
  }
}

async function keyGet(account) {
  if (!isTauri()) return { ok: false, error: 'keychain-unavailable' };
  try {
    const value = await invoke('key_get', { account });
    return { ok: true, value };
  } catch (err) {
    return { ok: false, error: 'keychain-unavailable' };
  }
}

async function keyClear(account) {
  if (!isTauri()) return { ok: false, error: 'keychain-unavailable' };
  try {
    await invoke('key_clear', { account });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: 'keychain-unavailable' };
  }
}

globalThis.SnapPartDesktop = {
  isTauri,
  http,
  readBytes,
  testConfig,
  saveBytes,
  openFile,
  keySet,
  keyGet,
  keyClear,
};
