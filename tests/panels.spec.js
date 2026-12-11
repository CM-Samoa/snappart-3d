import { test, expect } from '@playwright/test';

async function ready(page) {
  await page.goto('/');
  await page.waitForFunction(() => window.SnapPartApp && window.SnapPartApp.ready());
  await page.getByTestId('tool-add').click();
}

const box = (page, id) => page.getByTestId(id).boundingBox();

test('clicking the dock header does not undock it, and a small drag does not make it jump', async ({ page }) => {
  await ready(page);
  const before = await box(page, 'dock');
  const header = await box(page, 'tools-header');
  const x = header.x + header.width / 2;
  const y = header.y + header.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 2, y + 2);
  await page.mouse.up();
  const clicked = await box(page, 'dock');
  expect(Math.abs(clicked.x - before.x)).toBeLessThan(1);
  expect(Math.abs(clicked.width - before.width)).toBeLessThan(1);

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 150, y + 20, { steps: 8 });
  await page.mouse.up();
  const dragged = await box(page, 'dock');
  // It follows the pointer from where it was. It does not jump to stale numbers.
  expect(Math.abs(dragged.x - (before.x - 150))).toBeLessThan(4);
  expect(Math.abs(dragged.width - before.width)).toBeLessThan(4);
});

test('double-clicking the dock header floats it inside the window', async ({ page }) => {
  await ready(page);
  const header = await box(page, 'tools-header');
  await page.getByTestId('tools-header').dblclick({ position: { x: header.width / 2, y: header.height / 2 } });
  const floated = await box(page, 'dock');
  const size = page.viewportSize();
  expect(floated.y + floated.height).toBeLessThanOrEqual(size.height - 10);
  expect(floated.x).toBeGreaterThanOrEqual(0);
  expect(floated.x + floated.width).toBeLessThanOrEqual(size.width);
});

test('resizing a floating panel from its left edge keeps the right edge fixed', async ({ page }) => {
  await ready(page);
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.getByTestId('open-ai').click();
  const panel = page.getByTestId('ai-panel-header').locator('xpath=..');
  // Move it near the left side first, where the old clamp let the width and the
  // position disagree.
  const grip = await box(page, 'ai-panel-grip');
  const first = await panel.boundingBox();
  await page.mouse.move(grip.x + 4, grip.y + 4);
  await page.mouse.down();
  await page.mouse.move(grip.x + 4 - (first.x - 140), grip.y + 4 + 40, { steps: 8 });
  await page.mouse.up();
  const start = await panel.boundingBox();
  const rightEdge = start.x + start.width;
  const handle = { x: start.x + 1, y: start.y + start.height / 2 };
  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down();
  // Drag far past the window's left edge, where the old code let the width keep
  // growing after the position stopped moving.
  await page.mouse.move(-400, handle.y, { steps: 8 });
  await page.mouse.up();
  const after = await panel.boundingBox();
  expect(Math.abs(after.x + after.width - rightEdge)).toBeLessThan(3);
  expect(after.x).toBeGreaterThanOrEqual(7);
});

test('a cancelled pointer ends the panel drag', async ({ page }) => {
  await ready(page);
  await page.getByTestId('open-ai').click();
  const grip = await box(page, 'ai-panel-grip');
  await page.mouse.move(grip.x + 4, grip.y + 4);
  await page.mouse.down();
  await page.mouse.move(grip.x - 60, grip.y + 60, { steps: 5 });
  await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true })));
  const held = await box(page, 'ai-panel-header');
  await page.mouse.move(grip.x - 260, grip.y + 160, { steps: 5 });
  const later = await box(page, 'ai-panel-header');
  expect(Math.abs(later.x - held.x)).toBeLessThan(2);
  expect(Math.abs(later.y - held.y)).toBeLessThan(2);
  await page.mouse.up();
});

test('stacked AI Help has real tabs, a close button and does not take half the dock', async ({ page }) => {
  await ready(page);
  await page.getByTestId('open-ai').click();
  await page.getByTestId('stack-panels').click();
  await expect(page.getByTestId('ai-docked')).toBeVisible();
  const dock = await box(page, 'dock');
  const ai = await box(page, 'ai-docked');
  expect(ai.height).toBeLessThan(dock.height * 0.62);
  expect(ai.height).toBeGreaterThan(190);

  // The tabs are buttons now.
  await expect(page.getByTestId('dock-tab-tools')).toHaveJSProperty('tagName', 'BUTTON');
  await page.getByTestId('dock-tab-ai').click();
  await expect(page.getByTestId('ai-docked')).toBeVisible();
  const full = await box(page, 'ai-docked');
  expect(full.height).toBeGreaterThan(ai.height + 100);
  await page.getByTestId('dock-tab-tools').click();
  await expect(page.getByTestId('ai-docked')).toBeHidden();
  await page.getByTestId('dock-tab-tools').click();
  await expect(page.getByTestId('ai-docked')).toBeVisible();

  await page.getByTestId('ai-docked-close').click();
  await expect(page.getByTestId('ai-docked')).toHaveCount(0);
});

// ---- Round 3: sizing, all-edge resize, snap and undock ---------------------------------------

const rectOf = (page, id) => page.evaluate((testId) => {
  const node = document.querySelector('[data-testid="' + testId + '"]');
  return node ? node.getBoundingClientRect().toJSON() : null;
}, id);

test('a floating tool panel stays above the history bar and scrolls inside when it is too tall', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 620 });
  await ready(page);
  await page.getByTestId('shape-box').click();
  await page.getByTestId('add-shape').click();
  await page.getByTestId('tool-hole').click();
  await page.getByTestId('undock-button').click();
  const dock = await rectOf(page, 'dock');
  const bar = await rectOf(page, 'timeline');
  expect(dock.bottom).toBeLessThanOrEqual(bar.top);
  const scroll = await page.getByTestId('dock-body').evaluate((el) => ({ sh: el.scrollHeight, ch: el.clientHeight }));
  expect(scroll.sh).toBeGreaterThan(scroll.ch);
  // The last control can be reached by scrolling inside the panel.
  const apply = page.getByRole('button', { name: 'Apply Hole / Mount' });
  await apply.scrollIntoViewIfNeeded();
  const applyBox = await apply.boundingBox();
  expect(applyBox.y + applyBox.height).toBeLessThanOrEqual(bar.top + 1);
  // Moving it down does not push it past the bar either.
  const header = await box(page, 'tools-header');
  await page.mouse.move(header.x + 40, header.y + 10);
  await page.mouse.down();
  await page.mouse.move(header.x + 40, 560, { steps: 6 });
  await page.mouse.up();
  const moved = await rectOf(page, 'dock');
  expect(moved.bottom).toBeLessThanOrEqual(bar.top + 1);
});

test('a small tool panel is only as tall as its contents when it floats', async ({ page }) => {
  await ready(page);
  await page.getByTestId('tool-mirror').click();
  const docked = await rectOf(page, 'dock');
  await page.getByTestId('undock-button').click();
  const floated = await rectOf(page, 'dock');
  expect(floated.height).toBeLessThan(docked.height - 60);
});

test('a floating panel resizes from every edge and corner', async ({ page }) => {
  await ready(page);
  await page.getByTestId('undock-button').click();
  const grab = async (dir, dx, dy) => {
    const before = await rectOf(page, 'dock');
    const h = await rectOf(page, 'resize-inspector-' + dir);
    const x = h.left + h.width / 2;
    const y = h.top + h.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 6 });
    await page.mouse.up();
    return { before, after: await rectOf(page, 'dock') };
  };
  let r = await grab('e', -40, 0);
  expect(r.after.width).toBeCloseTo(r.before.width - 40, -1);
  expect(r.after.left).toBeCloseTo(r.before.left, 0);
  r = await grab('w', 40, 0);
  expect(r.after.right).toBeCloseTo(r.before.right, 0);
  expect(r.after.width).toBeCloseTo(r.before.width - 40, -1);
  r = await grab('s', 0, -60);
  expect(r.after.top).toBeCloseTo(r.before.top, 0);
  expect(r.after.height).toBeCloseTo(r.before.height - 60, -1);
  r = await grab('n', 0, 30);
  expect(r.after.bottom).toBeCloseTo(r.before.bottom, 0);
  expect(r.after.height).toBeCloseTo(r.before.height - 30, -1);
  r = await grab('nw', -30, -0);
  expect(r.after.right).toBeCloseTo(r.before.right, 0);
  expect(r.after.width).toBeGreaterThan(r.before.width + 20);
  r = await grab('se', -20, 0);
  expect(r.after.left).toBeCloseTo(r.before.left, 0);
  expect(r.after.width).toBeLessThan(r.before.width - 10);
  r = await grab('ne', 0, 0);
  expect(r.after.left).toBeCloseTo(r.before.left, 0);
  r = await grab('sw', 0, 0);
  expect(r.after.right).toBeCloseTo(r.before.right, 0);
});

test('dragging AI Help over the dock shows a snap hint and snaps it in, and Undock pulls it back out', async ({ page }) => {
  await ready(page);
  await page.getByTestId('open-ai').click();
  const grip = await box(page, 'ai-panel-grip');
  await page.mouse.move(grip.x + 4, grip.y + 4);
  await page.mouse.down();
  const dock = await rectOf(page, 'dock');
  // Just inside the dock's left margin, not dead centre.
  await page.mouse.move(dock.left + 30, dock.top + 200, { steps: 10 });
  await expect(page.getByTestId('dock-hint')).toBeVisible();
  await page.mouse.up();
  await expect(page.getByTestId('ai-docked')).toBeVisible();
  await expect(page.getByTestId('dock-hint')).toHaveCount(0);
  await page.getByTestId('ai-undock').click();
  await expect(page.getByTestId('ai-docked')).toHaveCount(0);
  await expect(page.getByTestId('ai-floating')).toBeVisible();
});

test('the AI panel also stays above the history bar', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 600 });
  await ready(page);
  await page.getByTestId('open-ai').click();
  const ai = await rectOf(page, 'ai-floating');
  const bar = await rectOf(page, 'timeline');
  expect(ai.bottom).toBeLessThanOrEqual(bar.top);
});
