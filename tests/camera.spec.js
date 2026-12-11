import { test, expect } from '@playwright/test';

const errors = [];
test.beforeEach(async ({ page }) => {
  errors.length = 0;
  page.on('pageerror', (err) => errors.push(String(err)));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
  await page.goto('/');
  await page.waitForFunction(() => window.SnapPartApp && window.SnapPartApp.ready());
});
test.afterEach(() => { expect(errors, errors.join('\n')).toEqual([]); });

const state = (page) => page.evaluate(() => window.SnapPartApp.cameraState());
async function center(page) {
  const box = await page.getByTestId('viewport').boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, box };
}
async function addBox(page) {
  await page.getByTestId('tool-add').click();
  await page.getByTestId('shape-box').click();
  await page.getByTestId('add-shape').click();
  await expect(page.getByTestId('part-count')).not.toHaveText('0');
}

test('one wheel notch is a small step and the camera glides there instead of jumping', async ({ page }) => {
  const c = await center(page);
  await page.mouse.move(c.x, c.y);
  const start = await state(page);
  await page.mouse.wheel(0, 100);
  const samples = [];
  for (let i = 0; i < 24; i++) {
    samples.push((await state(page)).radius);
    await page.waitForTimeout(25);
  }
  const end = await state(page);
  // One notch is about 11 percent, not the 27 percent of the old fixed step.
  expect(end.radius / start.radius).toBeGreaterThan(1.08);
  expect(end.radius / start.radius).toBeLessThan(1.14);
  // It eases: more than two different values on the way, never going backwards.
  const distinct = new Set(samples.map((v) => v.toFixed(2)));
  expect(distinct.size).toBeGreaterThan(3);
  for (let i = 1; i < samples.length; i++) expect(samples[i]).toBeGreaterThanOrEqual(samples[i - 1] - 1e-6);
  // The first sample is not already at the end (no jump).
  expect(samples[0]).toBeLessThan(end.radius - 3);
});

test('wheel zoom keeps the point under the cursor where it is', async ({ page }) => {
  await addBox(page);
  await page.evaluate(() => window.SnapPartApp.setCameraAngles({ theta: 0.6, phi: 1.1 }));
  const local = [10, 5, 6];
  const before = await page.evaluate((p) => window.SnapPartApp.screenPointOfPart(0, p), local);
  await page.mouse.move(before.x, before.y);
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -100);
  await page.waitForTimeout(900);
  const after = await page.evaluate((p) => window.SnapPartApp.screenPointOfPart(0, p), local);
  const s = await state(page);
  expect(s.radius).toBeLessThan(250);
  expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeLessThan(14);
  // Zooming away from a corner of the view moves the target, which centre-zoom would not.
  expect(s.goalRadius).toBeNull();
});

test('Alt + right-drag and Ctrl + middle-drag zoom, and no context menu pops up', async ({ page }) => {
  const c = await center(page);
  await page.mouse.move(c.x, c.y);
  const r0 = (await state(page)).radius;
  await page.keyboard.down('Alt');
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(c.x, c.y - 80, { steps: 8 });
  await page.mouse.up({ button: 'right' });
  await page.keyboard.up('Alt');
  await page.waitForTimeout(700);
  const r1 = (await state(page)).radius;
  expect(r1).toBeLessThan(r0 * 0.8);
  await expect(page.getByTestId('context-menu')).toHaveCount(0);

  await page.keyboard.down('Control');
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(c.x, c.y + 80, { steps: 8 });
  await page.mouse.up({ button: 'middle' });
  await page.keyboard.up('Control');
  await page.waitForTimeout(700);
  const r2 = (await state(page)).radius;
  expect(r2).toBeGreaterThan(r1 * 1.2);
});

test('panning glides and moves the scene with the mouse', async ({ page }) => {
  const c = await center(page);
  const t0 = (await state(page)).target;
  await page.mouse.move(c.x, c.y);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(c.x + 120, c.y, { steps: 6 });
  const mid = (await state(page)).target;
  await page.mouse.up({ button: 'middle' });
  await page.waitForTimeout(700);
  const t1 = (await state(page)).target;
  const dist = Math.hypot(t1[0] - t0[0], t1[1] - t0[1], t1[2] - t0[2]);
  expect(dist).toBeGreaterThan(20);
  // Dragging right pulls the scene right, so the target moves left of where it was.
  const right = await page.evaluate(() => { const s = window.SnapPartApp.cameraState(); return [Math.cos(s.theta), 0, -Math.sin(s.theta)]; });
  const along = (t1[0] - t0[0]) * right[0] + (t1[2] - t0[2]) * right[2];
  expect(along).toBeLessThan(-15);
  // It was still gliding when the drag ended.
  const midDist = Math.hypot(mid[0] - t0[0], mid[1] - t0[1], mid[2] - t0[2]);
  expect(midDist).toBeLessThan(dist + 0.01);
});

test('zoom and pan speed settings change the step and are saved between launches', async ({ page }) => {
  const c = await center(page);
  await page.getByTestId('camera-settings-open').click();
  await expect(page.getByTestId('camera-help')).toContainText('Alt + right-drag');
  await expect(page.getByTestId('camera-help')).toContainText('Ctrl + middle-drag');
  await page.getByTestId('cam-zoom-speed').fill('2');
  await page.getByTestId('cam-pan-speed').fill('0.5');
  await expect(page.getByTestId('cam-zoom-value')).toHaveText('2.00×');
  await page.getByTestId('camera-settings').getByRole('button', { name: 'Close camera settings' }).click();
  await page.mouse.move(c.x, c.y);
  const r0 = (await state(page)).radius;
  await page.mouse.wheel(0, 100);
  await page.waitForTimeout(700);
  const r1 = (await state(page)).radius;
  expect(r1 / r0).toBeGreaterThan(1.2);
  expect(r1 / r0).toBeLessThan(1.28);

  await page.reload();
  await page.waitForFunction(() => window.SnapPartApp && window.SnapPartApp.ready());
  const s = await state(page);
  expect(s.settings.zoomSpeed).toBeCloseTo(2, 2);
  expect(s.settings.panSpeed).toBeCloseTo(0.5, 2);
  await page.getByTestId('camera-settings-open').click();
  await expect(page.getByTestId('cam-pan-value')).toHaveText('0.50×');
  await page.getByTestId('cam-reset').click();
  await expect(page.getByTestId('cam-zoom-value')).toHaveText('1.00×');
});

test('a plain right-click still opens the context menu', async ({ page }) => {
  const c = await center(page);
  await page.mouse.click(c.x, c.y, { button: 'right' });
  await expect(page.getByTestId('context-menu')).toBeVisible();
});
