import { test, expect } from '@playwright/test';

test('a WebGL failure shows a clear message instead of a blank viewport', async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
      if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') return null;
      return original.call(this, type, ...rest);
    };
  });
  await page.goto('/');
  await expect(page.getByTestId('gl-status')).toBeVisible();
  await expect(page.getByTestId('gl-status')).toContainText('3D graphics are not available');
  // The toolbar still works so the person is not locked out of the app.
  await expect(page.getByTestId('tool-add')).toBeVisible();
});

test('losing and restoring the WebGL context shows a message and recovers', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.SnapPartApp && window.SnapPartApp.ready());
  await expect(page.getByTestId('gl-status')).toHaveCount(0);
  expect(await page.evaluate(() => window.SnapPartApp.loseContext())).toBe(true);
  await expect(page.getByTestId('gl-status')).toContainText('interrupted');
  expect(await page.evaluate(() => window.SnapPartApp.restoreContext())).toBe(true);
  await expect(page.getByTestId('gl-status')).toHaveCount(0);
  const hasBed = await page.evaluate(() => window.SnapPartApp.bedCount() > 0);
  expect(hasBed).toBe(true);
});

test('changing the display pixel ratio resizes the canvas backing store', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.SnapPartApp && window.SnapPartApp.ready());
  const width = () => page.evaluate(() => document.querySelector('canvas').width);
  const before = await width();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  // The window size did not change, only the ratio; a resize event must still apply it.
  await page.evaluate(() => window.dispatchEvent(new Event('resize')));
  await expect.poll(width, { timeout: 10000 }).toBeGreaterThan(before * 1.5);
});
