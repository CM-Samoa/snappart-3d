import { chromium } from '@playwright/test';
import { spawnSync } from 'child_process';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { assess } from './check-screenshot.mjs';

const root = path.resolve('dist');
const shot = path.resolve('test-results/production.png');
const CSP = [
  "default-src 'self'",
  "connect-src 'self' http: https:",
  "script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval' 'nonce-snappart'",
  "style-src 'self' 'nonce-styletest'",
  "style-src-attr 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "worker-src 'self' blob:",
].join('; ');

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
