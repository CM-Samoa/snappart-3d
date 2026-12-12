import { chromium } from '@playwright/test';
import { spawnSync } from 'child_process';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { assess } from './check-screenshot.mjs';

const root = path.resolve('dist');
const shot = path.resolve('test-results/production.png');
// Test the policy the app ships. Tauri adds a nonce to inline scripts and styles at
// build time, so the test adds nonce sources to the same policy. ipc: entries are
// harmless in a browser and stay in so the policy under test is the real one.
const shipped = JSON.parse(fs.readFileSync(path.resolve('src-tauri/tauri.conf.json'), 'utf8')).app.security.csp;
const CSP = shipped
  .replace("script-src 'self'", "script-src 'self' 'nonce-snappart'")
  .replace("style-src 'self'", "style-src 'self' 'nonce-styletest'");
// 'unsafe-eval' stays: manifold-3d's WebAssembly glue builds functions with new
// Function, and the modeling tools do not start without it (checked by dropping it).
if (/(^|[\s;])https?:([\s;]|$)|\*/.test(CSP)) throw new Error('the shipped CSP allows open network access: ' + CSP);
for (const need of ["object-src 'none'", "base-uri 'none'", "form-action 'none'"]) {
  if (!CSP.includes(need)) throw new Error('the shipped CSP is missing ' + need);
}

if (!fs.existsSync(path.join(root, 'index.html'))) {
  const built = spawnSync('npm', ['run', 'build'], { stdio: 'inherit', shell: true });
  if (built.status !== 0) process.exit(built.status || 1);
}

fs.mkdirSync(path.dirname(shot), { recursive: true });

const server = http.createServer((req, res) => {
  let urlPath = decodeURIComponent(req.url.split('?')[0]);
  if (urlPath === '/') urlPath = '/index.html';
  const file = path.join(root, urlPath);
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404);
    res.end('missing');
    return;
  }
  const ext = path.extname(file);
  const types = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.wasm': 'application/wasm',
    '.png': 'image/png',
  };
  const headers = { 'Content-Type': types[ext] || 'application/octet-stream' };
  if (ext === '.html') headers['Content-Security-Policy'] = CSP;
  res.writeHead(200, headers);
  fs.createReadStream(file).pipe(res);
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const launchOptions = {
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
};
if (!process.env.CI) launchOptions.channel = 'chrome';
const browser = await chromium.launch(launchOptions);
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const problems = [];
page.on('pageerror', (err) => problems.push(String(err)));
page.on('console', (msg) => {
  if (msg.type() === 'error') problems.push(msg.text());
});
page.on('response', (res) => {
  if (res.status() >= 400) problems.push('HTTP ' + res.status() + ' ' + res.url());
});

let failed = false;
try {
  await page.goto('http://127.0.0.1:' + port + '/', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => {
    const app = window.SnapPartApp;
    return app && app.ready && app.ready() && app.bedCount() > 0 && document.querySelector('[data-testid="tool-add"]');
  }, null, { timeout: 30000 });
  const state = await page.evaluate(() => {
    const aside = document.querySelector('aside');
    const header = document.querySelector('header');
    return {
      toolbar: !!document.querySelector('[data-testid="tool-add"]'),
      viewport: !!document.querySelector('[data-testid="viewport"]'),
      canvas: !!document.querySelector('canvas'),
      bed: window.SnapPartApp.bedCount(),
      overlay: !!document.getElementById('snappart-boot-error'),
      errors: window.__snappartErrors || [],
      asideWidth: aside ? getComputedStyle(aside).width : '',
      headerHeight: header ? getComputedStyle(header).height : '',
    };
  });
  if (!state.toolbar || !state.viewport || !state.canvas || state.bed < 1) {
    problems.push('toolbar or bed missing ' + JSON.stringify(state));
  }
  if (state.overlay) problems.push('error overlay is visible');
  if (state.errors.length) problems.push(state.errors.join('\n'));
  if (state.asideWidth !== '384px') problems.push('inspector width is ' + state.asideWidth);
  if (state.headerHeight !== '64px') problems.push('toolbar height is ' + state.headerHeight);
  // Real work under the shipped policy: modeling uses WebAssembly and an export
  // builds a file. Neither may be blocked.
  const work = await page.evaluate(async () => {
    const app = window.SnapPartApp;
    await app.seedParts([
      { name: 'A', shape: 'box', w: 30, d: 20, h: 12, x: -6 },
      { name: 'B', shape: 'box', w: 20, d: 30, h: 8, x: 8, z: 4 },
    ]);
    await app.combineSelected();
    await new Promise((resolve) => setTimeout(resolve, 400));
    const merged = app.getParts().find((part) => part.name === 'Merged Solid');
    const stl = app.exportSTL();
    return { merged: !!merged, bytes: stl ? stl.length : 0 };
  });
  if (!work.merged || work.bytes < 200) problems.push('modeling or export failed under the CSP ' + JSON.stringify(work));
  // The webview must not be able to reach the network on its own.
  const reachable = await page.evaluate(() => fetch('https://example.com/', { mode: 'no-cors' }).then(() => true, () => false));
  if (reachable) problems.push('the CSP let the page fetch https://example.com');
  const blocked = problems.filter((item) => /Content Security Policy|Refused to connect/.test(item));
  for (const item of blocked) {
    const at = problems.indexOf(item);
    if (/example\.com/.test(item)) problems.splice(at, 1);
  }
  await page.screenshot({ path: shot });
  const pixels = assess(shot);
  console.log(JSON.stringify(pixels));
  if (!pixels.ok) problems.push(pixels.reason);
} catch (err) {
  problems.push(String(err));
  failed = true;
}

await browser.close();
server.close();
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
if (failed) process.exit(1);
console.log('production CSP render ok');
