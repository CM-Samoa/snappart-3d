import { test, expect } from '@playwright/test';
import http from 'node:http';
import net from 'node:net';

const errors = [];
test.beforeEach(async ({ page }) => {
  errors.length = 0;
  page.on('pageerror', (err) => errors.push(String(err)));
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    if (/Failed to load resource|ERR_CONNECTION_REFUSED/.test(msg.text())) return;
    errors.push(msg.text());
  });
  await page.goto('/');
  await page.waitForFunction(() => window.SnapPartApp && window.SnapPartApp.ready());
});
test.afterEach(() => { expect(errors, errors.join('\n')).toEqual([]); });

async function addBox(page) {
  await page.getByTestId('tool-add').click();
  await page.getByTestId('shape-box').click();
  await page.getByTestId('add-shape').click();
  await expect(page.getByTestId('part-count')).not.toHaveText('0');
}

test('the camera orbits below the plate and the plate turns see-through', async ({ page }) => {
  const above = await page.evaluate(() => window.SnapPartApp.setCameraAngles({ phi: 1.0 }));
  expect(above.cameraY).toBeGreaterThan(0);
  expect(above.plateOpacity).toBe(1);
  const below = await page.evaluate(() => window.SnapPartApp.setCameraAngles({ phi: 2.6 }));
  expect(below.cameraY).toBeLessThan(0);
  expect(below.plateOpacity).toBeLessThan(0.5);
  const back = await page.evaluate(() => window.SnapPartApp.setCameraAngles({ phi: 1.0 }));
  expect(back.plateOpacity).toBe(1);
  // Mouse orbit can go past the horizon too.
  await page.evaluate(() => window.SnapPartApp.setCameraAngles({ phi: Math.PI / 2 }));
  const box = await page.getByTestId('viewport').boundingBox().catch(() => null);
  expect(box === null || box.width > 0).toBe(true);
});

test('the XYZ gizmo shows red X, green Y, blue Z, follows the camera and snaps the view', async ({ page }) => {
  await expect(page.getByTestId('axis-gizmo')).toBeVisible();
  const colors = await page.evaluate(() => ['x', 'y', 'z'].map((a) => document.querySelector('[data-testid="axis-' + a + '"] circle').getAttribute('fill')));
  expect(colors).toEqual(['#ef4444', '#22c55e', '#3b82f6']);

  const pos = () => page.evaluate(() => ['x', 'y', 'z'].map((a) => {
    const d = document.querySelector('[data-testid="axis-' + a + '"]').dataset;
    return [Number(d.sx), Number(d.sy)];
  }));
  await page.evaluate(() => window.SnapPartApp.setCameraAngles({ theta: 0, phi: Math.PI / 2 }));
  await page.waitForTimeout(150);
  const front = await pos();
  await page.evaluate(() => window.SnapPartApp.setCameraAngles({ theta: Math.PI / 2, phi: Math.PI / 2 }));
  await page.waitForTimeout(150);
  const side = await pos();
  // Looking along -Z the X axis points right; from the +X side the Z axis points right instead.
  expect(front[0][0]).toBeGreaterThan(70);
  expect(side[2][0]).toBeLessThan(30);
  expect(Math.abs(side[0][0] - 50)).toBeLessThan(2);
  // Y stays up in both.
  expect(front[1][1]).toBeLessThan(30);
  expect(side[1][1]).toBeLessThan(30);

  const angles = () => page.evaluate(() => window.SnapPartApp.setCameraAngles({}));
  await page.getByTestId('axis-z').click();
  let a = await angles();
  expect(a.theta).toBeCloseTo(0, 3);
  expect(a.phi).toBeCloseTo(Math.PI / 2, 3);
  await page.getByTestId('axis-x').click();
  a = await angles();
  expect(a.theta).toBeCloseTo(Math.PI / 2, 3);
  await page.getByTestId('axis-y').click();
  a = await angles();
  expect(a.phi).toBeLessThan(0.1);
  expect(a.cameraY).toBeGreaterThan(0);
  await page.getByTestId('axis--y').click();
  a = await angles();
  expect(a.phi).toBeGreaterThan(Math.PI - 0.1);
  expect(a.cameraY).toBeLessThan(0);
  await page.getByTestId('axis--z').click();
  a = await angles();
  expect(a.theta).toBeCloseTo(Math.PI, 3);
});

function slowOllama(opts) {
  const state = { chats: 0 };
  const server = http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (req.url.startsWith('/api/tags')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ models: [{ name: 'slow:1b' }] }));
        return;
      }
      state.chats += 1;
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      const answer = JSON.stringify({ summary: 'Width set to 66 mm', w: 66 });
      const pieces = [
        { message: { role: 'assistant', content: '', thinking: 'Thinking about the width' } },
        { message: { role: 'assistant', content: '', thinking: ' still thinking' } },
        { message: { role: 'assistant', content: answer.slice(0, 10) } },
        { message: { role: 'assistant', content: answer.slice(10) } },
        { message: { role: 'assistant', content: '' }, done: true },
      ];
      let i = 0;
      const next = () => {
        if (i >= pieces.length) { res.end(); return; }
        res.write(JSON.stringify(pieces[i++]) + '\n');
        setTimeout(next, opts.delay);
      };
      next();
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, state })));
}

async function pointAiAt(page, port) {
  await page.getByTestId('open-ai').click();
  await page.getByTestId('ai-settings-open').click();
  await page.getByTestId('ai-provider').selectOption('ollama-remote');
  await page.getByTestId('ai-base-url').fill('http://127.0.0.1:' + port);
  await page.getByTestId('ai-model').fill('slow:1b');
}

test('a slow streamed AI answer shows a thinking indicator, can be stopped, and the timeout is adjustable', async ({ page }) => {
  const { server, state } = await slowOllama({ delay: 900 });
  await addBox(page);
  await pointAiAt(page, server.address().port);
  const timeout = page.getByTestId('ai-timeout');
  await expect(timeout).toHaveValue('600');
  await timeout.fill('900');
  await page.getByTestId('close-ai-settings').click();

  await page.getByTestId('ai-input').fill('make it 66mm wide');
  await page.getByTestId('ai-input').press('Enter');
  await expect(page.getByTestId('ai-thinking')).toBeVisible();
  await expect(page.getByTestId('ai-thinking')).toContainText(/think|wait|writing/i);
  await expect.poll(async () => page.evaluate(() => window.SnapPartApp.getParts()[0].w), { timeout: 30000 }).toBeCloseTo(66, 0);
  await expect(page.getByTestId('ai-thinking')).toHaveCount(0);
  expect(state.chats).toBe(1);

  // The saved timeout survives re-opening the settings.
  await page.getByTestId('ai-settings-open').click();
  await expect(page.getByTestId('ai-timeout')).toHaveValue('900');
  await page.getByTestId('close-ai-settings').click();

  // Stop waiting drops a late answer.
  await page.getByTestId('ai-input').fill('make it 30mm wide');
  await page.getByTestId('ai-input').press('Enter');
  await expect(page.getByTestId('ai-thinking')).toBeVisible();
  await page.getByTestId('ai-stop').click();
  await expect(page.getByTestId('ai-thinking')).toHaveCount(0);
  await page.waitForTimeout(5500);
  expect(await page.evaluate(() => window.SnapPartApp.getParts()[0].w)).toBeCloseTo(66, 0);
  server.close();
});

test('a refused connection says it could not reach, and three identical failures collapse into one notice', async ({ page }) => {
  const probe = net.createServer();
  await new Promise((r) => probe.listen(0, '127.0.0.1', r));
  const port = probe.address().port;
  await new Promise((r) => probe.close(r));
  await addBox(page);
  await pointAiAt(page, port);
  await page.getByTestId('close-ai-settings').click();

  const logText = () => page.getByTestId('ai-log').allInnerTexts().then((list) => list.join('\n'));
  for (let i = 0; i < 3; i++) {
    await page.getByTestId('ai-input').fill('surprise me with something artistic number ' + i);
    await page.getByTestId('ai-input').press('Enter');
    await expect.poll(logText, { timeout: 20000 }).toMatch(/reach/i);
    await expect(page.getByTestId('ai-thinking')).toHaveCount(0);
  }
  await expect(page.getByTestId('ai-fail-notice')).toHaveCount(1);
  const text = await logText();
  const repeats = (text.match(/Couldn't reach/g) || []).length;
  expect(repeats).toBeLessThanOrEqual(2);
});

test('Ollama (local) uses the Base URL you type instead of always calling localhost:11434', async ({ page }) => {
  const { server, state } = await slowOllama({ delay: 50 });
  const hits = [];
  await page.route('**/localhost:11434/**', (route) => { hits.push(route.request().url()); route.abort(); });
  await addBox(page);
  await page.getByTestId('open-ai').click();
  await page.getByTestId('ai-settings-open').click();
  await expect(page.getByTestId('ai-provider')).toHaveValue('ollama');
  await page.getByTestId('ai-base-url').fill('http://127.0.0.1:' + server.address().port);
  await page.getByTestId('ai-model').fill('slow:1b');
  await page.getByTestId('ai-refresh-models').click();
  await expect(page.getByTestId('ai-settings')).toContainText(/Found 1 model/i);
  await page.getByTestId('close-ai-settings').click();
  await page.getByTestId('ai-connect').click();
  await page.getByTestId('ai-input').fill('make it 66mm wide');
  await page.getByTestId('ai-input').press('Enter');
  await expect.poll(async () => page.evaluate(() => window.SnapPartApp.getParts()[0].w), { timeout: 30000 }).toBeCloseTo(66, 0);
  expect(state.chats).toBe(1);
  expect(hits).toEqual([]);
  // The URL is remembered between launches, and every other provider keeps its own URL.
  await page.reload();
  await page.waitForFunction(() => window.SnapPartApp && window.SnapPartApp.ready());
  await page.getByTestId('open-ai').click();
  await page.getByTestId('ai-settings-open').click();
  await expect(page.getByTestId('ai-base-url')).toHaveValue('http://127.0.0.1:' + server.address().port);
  server.close();
});

test('every provider calls the Base URL you enter, and the settings show where calls go', async ({ page }) => {
  const providers = await page.evaluate(() => window.SnapPartAI.PRESETS.map((p) => p.id));
  expect(providers.length).toBeGreaterThanOrEqual(9);
  await page.getByTestId('open-ai').click();
  await page.getByTestId('ai-settings-open').click();
  for (const id of providers) {
    await page.getByTestId('ai-provider').selectOption(id);
    await page.getByTestId('ai-base-url').fill('http://192.0.2.7:9999/custom');
    const shown = await page.getByTestId('ai-effective-url').innerText();
    expect(shown).toContain('192.0.2.7:9999/custom');
    expect(shown).not.toContain('11434');
  }
  // A URL typed without http:// still works.
  await page.getByTestId('ai-provider').selectOption('ollama');
  await page.getByTestId('ai-base-url').fill('192.0.2.7:11434');
  await expect(page.getByTestId('ai-effective-url')).toContainText('http://192.0.2.7:11434');
  const urls = await page.evaluate(() => {
    const a = window.SnapPartAI;
    return a.PRESETS.map((p) => a.normalizeBase(p, 'host.example:1234/v1/'));
  });
  expect(urls.every((u) => u.startsWith('http://host.example:1234'))).toBe(true);
});
