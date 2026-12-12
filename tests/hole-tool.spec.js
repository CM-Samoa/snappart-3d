import { test, expect } from '@playwright/test';

async function boot(page) {
  await page.goto('/');
  await page.waitForFunction(() => window.SnapPartApp && window.SnapPartApp.ready());
  await page.getByTestId('tool-add').click();
  await page.getByTestId('field-Width (X)').fill('40');
  await page.getByTestId('field-Depth (Z)').fill('50');
  await page.getByTestId('field-Height (Y)').fill('30');
  await page.getByTestId('shape-box').click();
  await page.getByTestId('add-shape').click();
  await expect(page.getByTestId('part-count')).toHaveText('1');
  await page.getByTestId('tool-hole').click();
}

const features = (page) => page.evaluate(() => window.SnapPartApp.getParts()[0].features);

test('the hole tool opens with help text, a live preview and every fastener size', async ({ page }) => {
  await boot(page);
  await expect(page.getByTestId('hole-help')).toContainText('Click any face');
  const options = await page.getByTestId('fastener-preset').locator('option').allTextContents();
  for (const name of ['Metric M2', 'Metric M2.5', 'Metric M3', 'Metric M4', 'Metric M5', 'Metric M6', 'Metric M8', 'Metric M10', 'Metric M12', 'SAE #2', 'SAE #4', 'SAE #6', 'SAE #8', 'SAE #10', 'SAE 1/4"', 'SAE 5/16"', 'SAE 3/8"', 'SAE 1/2"']) {
    expect(options).toContain(name);
  }
  await expect(page.getByTestId('hole-length-help')).toContainText('Use a M4');
});

test('hole direction buttons bore along X, Y and Z', async ({ page }) => {
  await boot(page);
  for (const [axis, check] of [['x', (d) => Math.abs(d[0]) === 1], ['y', (d) => Math.abs(d[1]) === 1], ['z', (d) => Math.abs(d[2]) === 1]]) {
    await page.getByTestId('hole-axis-' + axis).click();
    await page.getByRole('button', { name: 'Apply Hole / Mount' }).click();
    const list = await features(page);
    expect(check(list[list.length - 1].dir)).toBe(true);
  }
  expect((await features(page)).length).toBe(3);
  const tris = await page.evaluate(() => window.SnapPartApp.renderedStats().reduce((s, i) => s + i.triangles, 0));
  expect(tris).toBeGreaterThan(36);
});

test('fastener size, fit, head and nut pocket fill in the feature', async ({ page }) => {
  await boot(page);
  await page.getByTestId('fastener-preset').selectOption('M3');
  await expect(page.getByTestId('field-Hole Width / Diameter (or Drag Ring)')).toHaveValue('3.4');
  await page.getByTestId('fastener-fit').selectOption('tap');
  await expect(page.getByTestId('field-Hole Width / Diameter (or Drag Ring)')).toHaveValue('2.5');
  await page.getByTestId('fastener-fit').selectOption('thread');
  await expect(page.getByTestId('field-Thread pitch')).toBeVisible();
  await page.getByTestId('hole-head-counterbore').click();
  await page.getByTestId('hole-nut-toggle').click();
  await page.getByTestId('hole-nut-square').click();
  await page.getByRole('button', { name: 'Apply Hole / Mount' }).click();
  const [feat] = await features(page);
  expect(feat.thread.major).toBe(3);
  expect(feat.thread.pitch).toBe(0.5);
  expect(feat.head.kind).toBe('counterbore');
  expect(feat.nut.shape).toBe('square');
  await expect.poll(() => page.evaluate(() => window.SnapPartApp.renderedStats().reduce((s, i) => s + i.triangles, 0))).toBeGreaterThan(800);
});

test('clicking a vertical wall aims the hole into that wall', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => window.SnapPartApp.setCameraAngles({ phi: 1.2, theta: 0 }));
  // Front wall (+Z side) of the 40 x 30 x 50 box, halfway up.
  const at = await page.evaluate(() => window.SnapPartApp.screenPointOfPart(0, [0, 15, 24]));
  await page.mouse.click(at.x, at.y);
  await page.getByRole('button', { name: 'Apply Hole / Mount' }).click();
  const [feat] = await features(page);
  expect(feat.dir[2]).toBeLessThan(-0.9);
  expect(feat.origin[2]).toBeGreaterThan(24);
  // The same click with the Y axis forced still goes along Y.
  await page.getByTestId('hole-axis-y').click();
  await page.getByRole('button', { name: 'Apply Hole / Mount' }).click();
  const list = await features(page);
  expect(Math.abs(list[1].dir[1])).toBe(1);
});

test('indent tool: a click on a vertical wall puts the pocket there and the position sliders move it', async ({ page }) => {
  await boot(page);
  await page.getByTestId('tool-indent').click();
  await page.evaluate(() => window.SnapPartApp.setCameraAngles({ phi: 1.2, theta: 0 }));
  const at = await page.evaluate(() => window.SnapPartApp.screenPointOfPart(0, [0, 15, 24]));
  await page.mouse.click(at.x, at.y);
  await expect(page.getByTestId('indent-y')).toBeVisible();
  await expect(page.getByTestId('indent-x')).toBeVisible();
  await expect(page.getByTestId('indent-z')).toHaveCount(0);
  await page.getByTestId('indent-y').fill('9');
  await page.getByTestId('indent-y').press('Enter');
  await page.getByRole('button', { name: 'Apply Indent / Pocket Dip' }).click();
  const [ind] = await page.evaluate(() => window.SnapPartApp.getParts()[0].indents);
  expect(ind.normal[2]).toBeGreaterThan(0.9);
  expect(ind.origin[1]).toBeCloseTo(9, 0);
  const tris = await page.evaluate(() => window.SnapPartApp.renderedStats().reduce((s, i) => s + i.triangles, 0));
  expect(tris).toBeGreaterThan(12);
});
