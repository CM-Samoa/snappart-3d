import { test, expect } from '@playwright/test';

const ASCII_STL = 'solid sample\nfacet normal 0 0 1\n outer loop\n  vertex 0 0 0\n  vertex 8 0 0\n  vertex 0 0 5\n endloop\nendfacet\nendsolid sample\n';

async function ready(page) {
  await page.goto('/');
  await page.waitForFunction(() => window.SnapPartApp && window.SnapPartApp.ready());
  await expect(page.getByTestId('part-count')).toHaveText('0');
}

// Dispatches the drag events a file drop produces and reports whether the drop
// was cancelled. An uncancelled file drop makes the webview open the file and
// replace the app.
async function dropFile(page, name, text) {
  return page.evaluate(({ name, text }) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([text], name));
    const fire = (type) => {
      const event = new DragEvent(type, { dataTransfer: transfer, bubbles: true, cancelable: true });
      document.body.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const entered = fire('dragenter');
    const over = fire('dragover');
    const dropped = fire('drop');
    return { entered, over, dropped };
  }, { name, text });
}

test('dropping a model file imports it and does not navigate away', async ({ page }) => {
  await ready(page);
  const result = await dropFile(page, 'dropped.stl', ASCII_STL);
  expect(result.entered).toBe(true);
  expect(result.over).toBe(true);
  expect(result.dropped).toBe(true);
  await expect(page.getByTestId('part-count')).toHaveText('1');
  await expect(page.getByTestId('drop-overlay')).toHaveCount(0);
  expect(page.url()).toMatch(/127\.0\.0\.1:1420\/?$/);
});

test('dropping an unsupported file is cancelled and reported, not opened', async ({ page }) => {
  await ready(page);
  const result = await dropFile(page, 'notes.txt', 'hello');
  expect(result.dropped).toBe(true);
  await expect(page.getByTestId('part-count')).toHaveText('0');
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.lastToast)).toContain("Can't import this file type");
  expect(page.url()).toMatch(/127\.0\.0\.1:1420\/?$/);
});

test('the drop overlay shows while a file is dragged over the window and clears on drop', async ({ page }) => {
  await ready(page);
  await page.evaluate(({ name, text }) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([text], name));
    window.__dropTransfer = transfer;
    document.body.dispatchEvent(new DragEvent('dragenter', { dataTransfer: transfer, bubbles: true, cancelable: true }));
  }, { name: 'dropped.stl', text: ASCII_STL });
  await expect(page.getByTestId('drop-overlay')).toBeVisible();
  await page.evaluate(() => {
    document.body.dispatchEvent(new DragEvent('drop', { dataTransfer: window.__dropTransfer, bubbles: true, cancelable: true }));
  });
  await expect(page.getByTestId('drop-overlay')).toHaveCount(0);
  await expect(page.getByTestId('part-count')).toHaveText('1');
});

// Real 3MF files from the 3MF Consortium samples (BSD-2), not slicer exports.
import fs from 'fs';
for (const [file, minParts] of [['box_prod.3mf', 1], ['multiple_cylinders.3mf', 2], ['cube_gears_prod_req.3mf', 10], ['components.3mf', 1]]) {
  test('imports 3MF ' + file + ' through a drop', async ({ page }) => {
    await ready(page);
    const bytes = Array.from(fs.readFileSync('tests/fixtures/3mf/' + file));
    await page.evaluate(({ bytes, file }) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([new Uint8Array(bytes)], file));
      for (const type of ['dragenter', 'dragover', 'drop']) {
        document.body.dispatchEvent(new DragEvent(type, { dataTransfer: transfer, bubbles: true, cancelable: true }));
      }
    }, { bytes, file });
    await expect.poll(async () => Number(await page.getByTestId('part-count').textContent())).toBeGreaterThanOrEqual(minParts);
    const toast = await page.evaluate(() => document.documentElement.dataset.lastToast || '');
    expect(toast).not.toContain('Could not read');
  });
}
