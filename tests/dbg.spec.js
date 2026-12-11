import { test } from '@playwright/test';
test('dbg', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 760 });
  await page.goto('/');
  await page.waitForFunction(() => window.SnapPartApp && window.SnapPartApp.ready());
  await page.getByTestId('tool-add').click();
  const m = () => page.evaluate(() => { const r = (id) => { const e = document.querySelector('[data-testid="' + id + '"]'); return e ? e.getBoundingClientRect().toJSON() : null; }; return { dock: r('dock'), footer: r('timeline'), vh: innerHeight }; });
  console.log('docked', JSON.stringify(await m()));
  await page.getByTestId('tool-hole').click();
  console.log('hole docked', JSON.stringify(await m()));
  await page.getByTestId('tools-header').dblclick();
  console.log('floating', JSON.stringify(await m()));
  await page.screenshot({ path: '/tmp/claude-0/s/713469537498/scratchpad/dbg.png' });
});
