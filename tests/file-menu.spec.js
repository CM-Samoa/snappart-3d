import { test, expect } from '@playwright/test';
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
  if (size) {
    await page.getByTestId('field-Width (X)').fill(String(size.w));
    await page.getByTestId('field-Depth (Z)').fill(String(size.d));
    await page.getByTestId('field-Height (Y)').fill(String(size.h));
  }
  await page.getByTestId('shape-' + shape).click();
  await page.getByTestId('add-shape').click();
}

async function saveViaMenu(page, item) {
  await page.getByTestId('menu-file').click();
  const download = page.waitForEvent('download');
  await page.getByTestId(item).click();
  const file = await download;
  const target = path.join(os.tmpdir(), 'proj-' + Date.now() + '-' + Math.random().toString(16).slice(2) + '-' + file.suggestedFilename());
  await file.saveAs(target);
  return { name: file.suggestedFilename(), target };
}

const stlBytes = (page) => page.evaluate(() => Array.from(window.SnapPartApp.exportSTL()));

test('File menu has New, Open, Save, Save As, Import, Export, Recent Files and Exit with shortcuts', async ({ page }) => {
  await page.getByTestId('menu-file').click();
  const menu = page.getByTestId('file-menu');
  for (const label of ['New', 'Open...', 'Save', 'Save As...', 'Import STL, 3MF, OBJ...', 'Export STL...', 'Export 3MF...', 'Recent Files', 'Exit']) {
    await expect(menu).toContainText(label);
  }
  await expect(page.getByTestId('file-new')).toContainText('Ctrl+N');
  await expect(page.getByTestId('file-open')).toContainText('Ctrl+O');
  await expect(page.getByTestId('file-save')).toContainText('Ctrl+S');
  await expect(page.getByTestId('file-saveas')).toContainText('Ctrl+Shift+S');
  await expect(page.getByTestId('recent-files')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByTestId('menu-file').click();
  await page.mouse.click(700, 500);
  await expect(page.getByTestId('file-menu')).toHaveCount(0);
});

test('a project keeps every part, its tool features, the tool settings, the view, and reopens exactly', async ({ page }) => {
  // A cylinder with a thread, a box with a hole and an indent, and an imported mesh.
  await addShape(page, 'cylinder', { w: 12, d: 12, h: 30 });
  await page.getByTestId('tool-thread').click();
  await page.getByTestId('thread-preset').selectOption('M10');
  await page.getByTestId('thread-fit').selectOption('snug');
  await page.getByTestId('thread-apply').click();
  await addShape(page, 'box', { w: 40, d: 30, h: 20 });
  await page.getByTestId('tool-hole').click();
  await page.getByTestId('fastener-preset').selectOption('M5');
  await page.getByRole('button', { name: 'Apply Hole / Mount' }).click();
  await page.getByTestId('tool-indent').click();
  await page.getByRole('button', { name: 'Apply Indent / Pocket Dip' }).click();
  await page.getByTestId('file-input').setInputFiles('tests/fixtures/cylinder-binary.stl');
  await expect(page.getByTestId('part-count')).toHaveText('3');
  // Tool settings and the view that must come back.
  await page.getByTestId('tool-thread').click();
  await page.getByTestId('thread-preset').selectOption('1/4');
  await page.getByTestId('thread-series').selectOption('fine');
  await page.getByTestId('thread-start-bottom').click();
  await page.evaluate(() => window.SnapPartApp.setCameraAngles({ theta: 1.234, phi: 0.9 }));

  const before = await page.evaluate(() => ({
    parts: JSON.stringify(window.SnapPartApp.getParts()),
    selected: window.SnapPartApp.getSelectedIds ? window.SnapPartApp.getSelectedIds() : null,
    camera: window.SnapPartApp.cameraState(),
  }));
  const stlBefore = await stlBytes(page);
  expect(JSON.parse(before.parts).filter((p) => p.threads && p.threads.length)).toHaveLength(1);
  expect(JSON.parse(before.parts).filter((p) => p.features && p.features.length)).toHaveLength(1);
  expect(JSON.parse(before.parts).filter((p) => p.indents && p.indents.length)).toHaveLength(1);
  expect(JSON.parse(before.parts).filter((p) => p.shape === 'mesh')).toHaveLength(1);

  const saved = await saveViaMenu(page, 'file-save');
  expect(saved.name).toBe('SnapPart3D_Project.snappart');
  const project = JSON.parse(fs.readFileSync(saved.target, 'utf8'));
  expect(project.format).toBe('snappart-3d-project');
  expect(project.version).toBe(2);
  expect(project.parts).toHaveLength(3);
  expect(project.tools.thread.preset).toBe('1/4');
  expect(project.view.camera.theta).toBeCloseTo(1.234, 3);
  await expect(page.getByTestId('doc-dirty')).toHaveCount(0);

  // Start over, then open the file.
  await page.getByTestId('menu-file').click();
  await page.getByTestId('file-new').click();
  await expect(page.getByTestId('part-count')).toHaveText('0');
  await page.evaluate(() => window.SnapPartApp.setCameraAngles({ theta: 0, phi: 1.5 }));
  await page.getByTestId('menu-file').click();
  await page.getByTestId('file-open').click();
  await page.getByTestId('project-input').setInputFiles(saved.target);
  await expect(page.getByTestId('part-count')).toHaveText('3');

  const after = await page.evaluate(() => ({
    parts: JSON.stringify(window.SnapPartApp.getParts()),
    camera: window.SnapPartApp.cameraState(),
  }));
  // Every part, field for field, including the imported mesh, features, indents and threads.
  expect(after.parts).toBe(before.parts);
  expect(await stlBytes(page)).toEqual(stlBefore);
  expect(after.camera.theta).toBeCloseTo(1.234, 3);
  expect(after.camera.phi).toBeCloseTo(0.9, 3);
  await page.getByTestId('tool-thread').click();
  await expect(page.getByTestId('thread-preset')).toHaveValue('1/4');
  await expect(page.getByTestId('thread-series')).toHaveValue('fine');
  await expect(page.getByTestId('doc-name')).toContainText('SnapPart3D_Project.snappart');
  await expect(page.getByTestId('doc-dirty')).toHaveCount(0);
  // Undo history starts clean after opening, and editing again marks it unsaved.
  await expect(page.getByTestId('undo')).toBeDisabled();
  await page.keyboard.press('Delete');
  await expect(page.getByTestId('doc-dirty')).toBeVisible();
});

test('unsaved changes are asked about on New, Open and Exit, and Cancel keeps everything', async ({ page }) => {
  await addShape(page, 'box', { w: 30, d: 30, h: 10 });
  await expect(page.getByTestId('doc-dirty')).toBeVisible();

  await page.getByTestId('menu-file').click();
  await page.getByTestId('file-new').click();
  await expect(page.getByTestId('unsaved-dialog')).toBeVisible();
  await expect(page.getByTestId('unsaved-dialog')).toContainText('start a new project');
  await page.getByTestId('unsaved-cancel').click();
  await expect(page.getByTestId('unsaved-dialog')).toHaveCount(0);
  await expect(page.getByTestId('part-count')).toHaveText('1');

  await page.getByTestId('menu-file').click();
  await page.getByTestId('file-open').click();
  await expect(page.getByTestId('unsaved-dialog')).toContainText('open another project');
  await page.getByTestId('unsaved-cancel').click();
  await expect(page.getByTestId('part-count')).toHaveText('1');

  await page.getByTestId('menu-file').click();
  await page.getByTestId('file-exit').click();
  await expect(page.getByTestId('unsaved-dialog')).toContainText('exit');
  await page.getByTestId('unsaved-cancel').click();
  await expect(page.getByTestId('part-count')).toHaveText('1');

  // Save from the prompt: the file is written and then the new project starts.
  await page.getByTestId('menu-file').click();
  const download = page.waitForEvent('download');
  await page.getByTestId('file-new').click();
  await page.getByTestId('unsaved-save').click();
  await download;
  await expect(page.getByTestId('part-count')).toHaveText('0');
  await expect(page.getByTestId('doc-name')).toContainText('Untitled');

  // Don't save: discards and goes on.
  await addShape(page, 'box', { w: 30, d: 30, h: 10 });
  await page.getByTestId('menu-file').click();
  await page.getByTestId('file-new').click();
  await page.getByTestId('unsaved-discard').click();
  await expect(page.getByTestId('part-count')).toHaveText('0');

  // A saved, unchanged project does not ask.
  await addShape(page, 'box', { w: 30, d: 30, h: 10 });
  await saveViaMenu(page, 'file-save');
  await page.getByTestId('menu-file').click();
  await page.getByTestId('file-new').click();
  await expect(page.getByTestId('unsaved-dialog')).toHaveCount(0);
  await expect(page.getByTestId('part-count')).toHaveText('0');
});

test('Ctrl+N, Ctrl+O, Ctrl+S and Ctrl+Shift+S work, also from inside a number box', async ({ page }) => {
  await addShape(page, 'box', { w: 30, d: 30, h: 10 });
  // Ctrl+S from inside a text box.
  await page.getByTestId('tool-add').click();
  await page.getByTestId('field-Width (X)').focus();
  let download = page.waitForEvent('download');
  await page.keyboard.press('Control+s');
  expect((await download).suggestedFilename()).toBe('SnapPart3D_Project.snappart');
  await expect(page.getByTestId('doc-dirty')).toHaveCount(0);
  download = page.waitForEvent('download');
  await page.keyboard.press('Control+Shift+S');
  await download;
  await page.evaluate(() => {
    window.__openClicks = 0;
    document.querySelector('[data-testid="project-input"]').addEventListener('click', () => { window.__openClicks += 1; });
  });
  await page.keyboard.press('Control+o');
  await expect.poll(() => page.evaluate(() => window.__openClicks)).toBe(1);
  await page.getByTestId('viewport').click({ position: { x: 20, y: 20 } });
  await addShape(page, 'box', { w: 20, d: 20, h: 8 });
  await expect(page.getByTestId('doc-dirty')).toBeVisible();
  await page.keyboard.press('Control+n');
  await expect(page.getByTestId('unsaved-dialog')).toBeVisible();
  await page.getByTestId('unsaved-discard').click();
  await expect(page.getByTestId('part-count')).toHaveText('0');
});

test('old .json projects open, and a file that is not a project is refused without touching the scene', async ({ page }) => {
  await addShape(page, 'box', { w: 30, d: 30, h: 10 });
  const legacy = path.join(os.tmpdir(), 'legacy-' + Date.now() + '.json');
  const parts = await page.evaluate(() => JSON.parse(JSON.stringify(window.SnapPartApp.getParts())));
  fs.writeFileSync(legacy, JSON.stringify({ format: 'snappart-project', version: 1, bedKey: 'std', unit: 'mm', parts }));
  const junk = path.join(os.tmpdir(), 'junk-' + Date.now() + '.snappart');
  fs.writeFileSync(junk, 'this is not json');
  await page.getByTestId('menu-file').click();
  await page.getByTestId('file-new').click();
  await page.getByTestId('unsaved-discard').click();
  await page.getByTestId('project-input').setInputFiles(junk);
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.lastToast)).toContain('not a SnapPart project');
  await expect(page.getByTestId('part-count')).toHaveText('0');
  await page.getByTestId('project-input').setInputFiles(legacy);
  await expect(page.getByTestId('part-count')).toHaveText('1');
  await expect(page.getByTestId('doc-name')).toContainText('legacy-');
});
