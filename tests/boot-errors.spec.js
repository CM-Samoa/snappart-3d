import { test, expect } from '@playwright/test';

async function ready(page) {
  await page.goto('/');
  await page.waitForFunction(() => window.SnapPartApp && window.SnapPartApp.ready());
  await page.waitForFunction(() => window.SnapPartApp.bedCount() > 0);
}

const overlay = (page) => page.locator('#snappart-boot-error');

// The init check polls every 200 ms for 30 seconds. Run its timers at once so
// the whole check finishes in about a second.
async function runInitCheck(page, beforeCheck) {
  await page.evaluate((prepare) => {
    // eslint-disable-next-line no-new-func
    new Function(prepare)();
    window.__realSetTimeout = window.setTimeout;
    window.setTimeout = (fn) => window.__realSetTimeout(fn, 0);
    window.SnapPartBoot.watch();
  }, beforeCheck);
  await page.waitForTimeout(3000);
  await page.evaluate(() => { window.setTimeout = window.__realSetTimeout; });
}

test('console.error and unhandled rejections are recorded but do not cover the window', async ({ page }) => {
  await ready(page);
  await page.evaluate(() => {
    console.error('a harmless library warning');
    Promise.reject(new Error('a rejected promise nobody caught'));
  });
  await expect.poll(() => page.evaluate(() => window.__snappartErrors.join('\n'))).toContain('a rejected promise nobody caught');
  const recorded = await page.evaluate(() => window.__snappartErrors.join('\n'));
  expect(recorded).toContain('a harmless library warning');
  await expect(overlay(page)).toHaveCount(0);
  await expect(page.getByTestId('tool-add')).toBeVisible();
});

test('an uncaught error opens the overlay and it can be dismissed', async ({ page }) => {
  await ready(page);
  await page.evaluate(() => {
    window.dispatchEvent(new ErrorEvent('error', {
      message: 'a real uncaught failure',
      filename: 'app.js',
      lineno: 1,
      colno: 1,
      error: new Error('a real uncaught failure'),
    }));
  });
  await expect(overlay(page)).toBeVisible();
  await expect(overlay(page)).toContainText('a real uncaught failure');
  await expect(page.locator('#snappart-boot-error-copy')).toBeVisible();
  await page.locator('#snappart-boot-error-dismiss').click();
  await expect(overlay(page)).toHaveCount(0);

  // The same error repeating stays quiet after Dismiss.
  await page.evaluate(() => {
    window.dispatchEvent(new ErrorEvent('error', { message: 'a real uncaught failure', lineno: 1, colno: 1 }));
  });
  await expect(overlay(page)).toHaveCount(0);

  // A different serious error opens the overlay again, showing only the new one.
  await page.evaluate(() => {
    window.dispatchEvent(new ErrorEvent('error', { message: 'a second uncaught failure', lineno: 1, colno: 1 }));
  });
  await expect(overlay(page)).toBeVisible();
  await expect(overlay(page)).toContainText('a second uncaught failure');
  await expect(overlay(page)).not.toContainText('a real uncaught failure');
  const recorded = await page.evaluate(() => window.__snappartErrors.join('\n'));
  expect(recorded).toContain('a second uncaught failure');
  await page.locator('#snappart-boot-error-dismiss').click();
  await expect(overlay(page)).toHaveCount(0);
  await page.getByTestId('tool-add').click();
  await expect(page.getByTestId('add-shape')).toBeVisible();
});

test('the 30 second init check does not cover a working app that logged an error', async ({ page }) => {
  await ready(page);
  await runInitCheck(page, "console.error('logged before the check finishes');");
  await expect(overlay(page)).toHaveCount(0);
  await expect(page.getByTestId('tool-add')).toBeVisible();
});

test('the 30 second init check still reports an app that did not start', async ({ page }) => {
  await ready(page);
  await runInitCheck(page, "document.querySelector('canvas').remove();");
  await expect(overlay(page)).toBeVisible();
  await expect(overlay(page)).toContainText('could not finish starting');
  await expect(overlay(page)).toContainText('init timeout');
  await expect(overlay(page)).toContainText('canvas=0');
});
