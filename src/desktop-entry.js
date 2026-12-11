import { open } from '@tauri-apps/plugin-dialog';
import { readFile } from '@tauri-apps/plugin-fs';
import { invoke, Channel } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';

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
    return { ok: false, status: 0, text: '', error: aborted ? 'timeout' : 'network', kind: aborted ? 'timeout' : 'refused' };
  } finally {
    clearTimeout(timer);
  }
}

// Reads the body as it arrives and hands each piece to onChunk.
async function browserStream(url, opts, onChunk) {
  const timeoutMs = opts.timeoutMs || 600000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: opts.method || 'GET',
      headers: opts.headers || {},
      body: opts.body,
      signal: controller.signal,
    });
    if (!res.ok || !res.body || !res.body.getReader) {
      const text = await res.text();
      if (res.ok && text) onChunk(text);
      return { ok: res.ok, status: res.status, text: res.ok ? '' : text };
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    for (;;) {
      const piece = await reader.read();
      if (piece.done) break;
      const text = decoder.decode(piece.value, { stream: true });
      if (text) onChunk(text);
    }
    const rest = decoder.decode();
    if (rest) onChunk(rest);
    return { ok: true, status: res.status, text: '' };
  } catch (err) {
    const aborted = err && (err.name === 'AbortError' || err.name === 'TimeoutError');
    return { ok: false, status: 0, text: '', error: aborted ? 'timeout' : 'network', kind: aborted ? 'timeout' : 'refused' };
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
      timeoutSecs: options.timeoutMs ? Math.ceil(options.timeoutMs / 1000) : null,
    });
    return {
      ok: !!(reply && reply.ok),
      status: reply && reply.status ? reply.status : 0,
      text: reply && reply.text ? reply.text : '',
      error: reply && reply.error ? reply.error : '',
      kind: reply && reply.kind ? reply.kind : '',
    };
  } catch (err) {
    const message = err && err.message ? String(err.message) : 'network';
    const timedOut = /timeout|timed out/i.test(message);
    return { ok: false, status: 0, text: '', error: timedOut ? 'timeout' : message, kind: timedOut ? 'timeout' : 'other' };
  }
}

// Like http, but the reply body is delivered to opts.onChunk piece by piece.
async function stream(url, opts) {
  const options = opts || {};
  const onChunk = typeof options.onChunk === 'function' ? options.onChunk : () => {};
  if (!isTauri()) return browserStream(url, options, onChunk);
  try {
    let finished;
    const ended = new Promise((resolve) => { finished = resolve; });
    const channel = new Channel();
    channel.onmessage = (msg) => {
      if (!msg) return;
      if (msg.chunk) { try { onChunk(String(msg.chunk)); } catch (err) { /* the page's handler must not break the stream */ } }
      if (msg.done) finished();
    };
    const reply = await invoke('http_stream', {
      method: options.method || 'GET',
      url: String(url),
      headers: options.headers || {},
      body: options.body == null ? null : String(options.body),
      timeoutSecs: Math.ceil((options.timeoutMs || 600000) / 1000),
      onChunk: channel,
    });
    // The last pieces can arrive just after the command returns. Wait for the end marker.
    await Promise.race([ended, new Promise((resolve) => setTimeout(resolve, 3000))]);
    return {
      ok: !!(reply && reply.ok),
      status: reply && reply.status ? reply.status : 0,
      text: reply && reply.text ? reply.text : '',
      error: reply && reply.error ? reply.error : '',
      kind: reply && reply.kind ? reply.kind : '',
    };
  } catch (err) {
    const message = err && err.message ? String(err.message) : 'network';
    const timedOut = /timeout|timed out/i.test(message);
    return { ok: false, status: 0, text: '', error: timedOut ? 'timeout' : message, kind: timedOut ? 'timeout' : 'other' };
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

// Project files. Rust remembers the project the person last opened or saved, so a plain Save writes there again
// without a dialog. The page never names a path to write; it can only ask to open a file from the recent list.
async function saveProject(defaultName, bytes, opts) {
  if (!isTauri()) return null;
  const options = opts || {};
  let chosen = null;
  if (options.reuse) {
    chosen = await invoke('reuse_saved_path');
  }
  if (!chosen) {
    chosen = await invoke('pick_export_path', {
      defaultName: String(defaultName || 'SnapPart3D_Project.snappart'),
      filterName: 'SnapPart project',
      extensions: ['snappart'],
    });
  }
  if (!chosen) return null;
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  await invoke('write_export', data);
  return chosen;
}

async function openProject(path) {
  if (!isTauri()) return null;
  const reply = await invoke('open_project', { path: path || null });
  const bytes = reply instanceof ArrayBuffer ? new Uint8Array(reply) : new Uint8Array(reply || []);
  if (!bytes.length) return null;
  const where = await invoke('last_project_path');
  return { name: fileName(where || 'project.snappart'), path: where || '', bytes };
}

async function recentProjects() {
  if (!isTauri()) return [];
  try {
    const list = await invoke('recent_projects');
    return Array.isArray(list) ? list.map((item) => ({ path: String(item), name: fileName(item) })) : [];
  } catch (err) {
    return [];
  }
}

async function forgetProject() {
  if (!isTauri()) return;
  try { await invoke('forget_project'); } catch (err) { /* nothing was remembered */ }
}

// The window's close button. The page can hold the close while it asks about unsaved changes.
async function onCloseRequested(handler) {
  if (!isTauri()) return () => {};
  try {
    return await getCurrentWindow().onCloseRequested(handler);
  } catch (err) {
    return () => {};
  }
}

async function closeWindow() {
  if (!isTauri()) return false;
  await getCurrentWindow().close();
  return true;
}

async function destroyWindow() {
  if (!isTauri()) return false;
  await getCurrentWindow().destroy();
  return true;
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
  stream,
  readBytes,
  testConfig,
  saveBytes,
  openFile,
  saveProject,
  openProject,
  recentProjects,
  forgetProject,
  onCloseRequested,
  closeWindow,
  destroyWindow,
  keySet,
  keyGet,
  keyClear,
};
