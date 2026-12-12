import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const errors = [];
test.beforeEach(async ({ page }) => {
  errors.length = 0;
  page.on('pageerror', (err) => errors.push(String(err)));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
  await page.goto('/');
  await page.waitForFunction(() => window.SnapPartApp && window.SnapPartApp.ready());
});
test.afterEach(() => { expect(errors, errors.join('\n')).toEqual([]); });

async function addShape(page, shape, size) {
  await page.getByTestId('tool-add').click();
  await page.getByTestId('field-Width (X)').fill(String(size.w));
  await page.getByTestId('field-Depth (Z)').fill(String(size.d));
  await page.getByTestId('field-Height (Y)').fill(String(size.h));
  await page.getByTestId('shape-' + shape).click();
  await page.getByTestId('add-shape').click();
  await expect(page.getByTestId('part-count')).not.toHaveText('0');
}

async function exportStl(page) {
  const payload = await page.evaluate(() => {
    const bytes = window.SnapPartApp.exportSTL();
    let text = '';
    for (let i = 0; i < bytes.length; i++) text += String.fromCharCode(bytes[i]);
    return btoa(text);
  });
  const file = path.join(os.tmpdir(), 'thread-' + Date.now() + '.stl');
  fs.writeFileSync(file, Buffer.from(payload, 'base64'));
  return file;
}

test('Add Thread: size list, pitch, fit, start end and a live preview', async ({ page }) => {
  await addShape(page, 'cylinder', { w: 10, d: 10, h: 30 });
  await page.getByTestId('tool-thread').click();
  await expect(page.getByTestId('thread-help')).toBeVisible();
  const options = await page.getByTestId('thread-preset').locator('option').allInnerTexts();
  for (const id of ['M2', 'M2.5', 'M3', 'M4', 'M5', 'M6', 'M8', 'M10', 'M12']) expect(options).toContain('Metric ' + id);
  for (const id of ['#2', '#4', '#6', '#8', '#10', '1/4"', '5/16"', '3/8"', '1/2"']) expect(options).toContain('SAE ' + id);
  expect(options).toContain('Custom diameter');

  await page.getByTestId('thread-preset').selectOption('M6');
  await expect(page.getByTestId('thread-info')).toContainText('Metric M6 x 1.00 mm pitch');
  await expect(page.getByTestId('field-Thread pitch')).toHaveValue('1');
  await page.getByTestId('thread-series').selectOption('fine');
  await expect(page.getByTestId('field-Thread pitch')).toHaveValue('0.75');
  await page.getByTestId('thread-preset').selectOption('1/4');
  await expect(page.getByTestId('thread-series').locator('option').first()).toHaveText('UNC (coarse)');
  await page.getByTestId('thread-series').selectOption('coarse');
  await expect(page.getByTestId('field-Thread pitch')).toHaveValue('1.27');
  await page.getByTestId('thread-preset').selectOption('M6');
  await page.getByTestId('thread-series').selectOption('coarse');

  await page.getByTestId('thread-fit').selectOption('snug');
  await expect(page.getByTestId('thread-info')).toContainText('5.80 mm');
  await page.getByTestId('thread-fit').selectOption('loose');
  await expect(page.getByTestId('thread-info')).toContainText('5.50 mm');
  await page.getByTestId('thread-fit').selectOption('normal');
  await expect(page.getByTestId('thread-info')).toContainText('5.65 mm');
  // The cylinder is 10 mm and the printed thread is 5.65 mm: no warning, just a note that the rest stays full size.
  await expect(page.getByTestId('thread-warning')).toHaveCount(0);

  await page.getByTestId('field-Thread length').fill('14');
  await page.getByTestId('thread-start-bottom').click();
  await page.getByTestId('field-Start offset from that end').fill('3');
  await expect.poll(() => page.evaluate(() => window.SnapPartApp.threadPreviewInfo().triangles)).toBeGreaterThan(500);
  const info = await page.evaluate(() => window.SnapPartApp.threadPreviewInfo());
  expect(info.meshes).toBe(1);
  // The part is not changed until Apply.
  expect(await page.evaluate(() => (window.SnapPartApp.getParts()[0].threads || []).length)).toBe(0);

  await page.getByTestId('thread-apply').click();
  const part = await page.evaluate(() => window.SnapPartApp.getParts()[0]);
  expect(part.threads).toHaveLength(1);
  const th = part.threads[0];
  expect(th.id).toBe('M6');
  expect(th.pitch).toBeCloseTo(1, 3);
  expect(th.major).toBeCloseTo(5.65, 3);
  expect(th.minor).toBeCloseTo(6 - 1.22687 - 0.35, 3);
  expect(th.length).toBe(14);
  expect(th.start).toBe('bottom');
  expect(th.offset).toBe(3);
  // The real mesh has a thread, and it exports as a watertight STL.
  const file = await exportStl(page);
  const report = JSON.parse(execFileSync('python3', ['tests/validate_mesh.py', file, JSON.stringify({ watertight: true, winding: true, extents: [10, 10, 30], tol: 0.6, min_faces: 500, volume_gt: 10 })], { encoding: 'utf8' }));
  expect(report.watertight).toBe(true);
  fs.unlinkSync(file);
  // 3MF export works with the thread too.
  const bytes = await page.evaluate(() => window.SnapPartApp.export3MF().length);
  expect(bytes).toBeGreaterThan(5000);
  // Undo takes the thread back off.
  await page.keyboard.press('Control+z');
  await expect.poll(() => page.evaluate(() => (window.SnapPartApp.getParts()[0].threads || []).length)).toBe(0);
});

test('Add Thread warns when the cylinder is thinner than the thread and can resize it', async ({ page }) => {
  await addShape(page, 'cylinder', { w: 10, d: 10, h: 20 });
  await page.getByTestId('tool-thread').click();
  await expect(page.getByTestId('thread-help')).toBeVisible();
  await page.getByTestId('thread-preset').selectOption('M12');
  await expect(page.getByTestId('thread-warning')).toBeVisible();
  await page.getByTestId('thread-fit-cylinder').click();
  await expect.poll(() => page.evaluate(() => window.SnapPartApp.getParts()[0].w)).toBeCloseTo(11.65, 2);
  await expect(page.getByTestId('thread-warning')).toHaveCount(0);
});

test('Add Thread needs a cylinder, and a custom diameter works', async ({ page }) => {
  await addShape(page, 'box', { w: 20, d: 20, h: 10 });
  await page.getByTestId('tool-thread').click();
  await expect(page.getByTestId('thread-need-cylinder')).toBeVisible();
  await expect(page.getByTestId('thread-apply')).toBeDisabled();
  await page.keyboard.press('Delete');
  await addShape(page, 'tube', { w: 20, d: 20, h: 25 });
  await page.getByTestId('tool-thread').click();
  await expect(page.getByTestId('thread-need-cylinder')).toHaveCount(0);
  await page.getByTestId('thread-preset').selectOption('custom');
  await page.getByTestId('field-Thread diameter').fill('18');
  await page.getByTestId('field-Thread pitch').fill('2');
  await page.getByTestId('thread-apply').click();
  const th = await page.evaluate(() => window.SnapPartApp.getParts()[0].threads[0]);
  expect(th.nominal).toBe(18);
  expect(th.pitch).toBeCloseTo(2, 3);
  expect(th.major).toBeCloseTo(17.65, 3);
});

test('right-click on a cylinder offers Add Thread', async ({ page }) => {
  await addShape(page, 'cylinder', { w: 20, d: 20, h: 25 });
  const point = await page.evaluate(() => window.SnapPartApp.screenPointOfPart(0, [0, 12, 0]));
  await page.mouse.click(point.x, point.y, { button: 'right' });
  await expect(page.getByTestId('ctx-add-thread')).toBeVisible();
  await page.getByTestId('ctx-add-thread').click();
  await expect(page.getByTestId('thread-help')).toBeVisible();
});
