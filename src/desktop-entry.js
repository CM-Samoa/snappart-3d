import { fetch as tauriFetch } from '@tauri-apps/plugin-http';
import { save, open } from '@tauri-apps/plugin-dialog';
import { writeFile, readFile } from '@tauri-apps/plugin-fs';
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
  const timeoutMs = options.timeoutMs || 20000;
  try {
    const res = await tauriFetch(url, {
      method: options.method || 'GET',
      headers: options.headers || {},
      body: options.body,
      connectTimeout: timeoutMs,
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text };
  } catch (err) {
    const message = err && err.message ? String(err.message) : '';
    const timedOut = /timeout|timed out/i.test(message);
    return { ok: false, status: 0, text: '', error: timedOut ? 'timeout' : 'network' };
  }
}

async function saveBytes(defaultName, bytes, filters) {
  if (!isTauri()) return null;
  const path = await save({
    defaultPath: defaultName,
    filters: filters || [],
  });
  if (!path) return null;
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  await writeFile(path, data);
  return path;
}

async function openFile() {
  if (!isTauri()) return null;
  const path = await open({
    multiple: false,
    filters: [{ name: '3D model', extensions: ['stl', '3mf', 'obj'] }],
  });
  if (!path || Array.isArray(path)) return null;
  const bytes = await readFile(path);
  return { name: fileName(path), bytes };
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
  saveBytes,
  openFile,
  keySet,
  keyGet,
  keyClear,
};
