import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const fixtureDir = path.join(os.homedir(), 'snappart-fixtures');

const KEYS = {
  Control: '\uE009',
  Shift: '\uE008',
  Escape: '\uE00C',
  ArrowLeft: '\uE012',
  ArrowRight: '\uE014',
};

function keyValue(name) {
  return KEYS[name] || name;
}

describe('SnapPart 3D shortcuts and history', () => {
  it('rebinding survives a restart and the timeline restores the scene', async () => {
    const shotDir = path.join(root, 'e2e', 'shots');
    fs.mkdirSync(shotDir, { recursive: true });
    fs.mkdirSync(fixtureDir, { recursive: true });
    fs.copyFileSync(path.join(root, 'tests', 'fixtures', 'cylinder-binary.stl'), path.join(fixtureDir, 'cylinder-binary.stl'));
    let shotIndex = 0;

    async function shot(name) {
      shotIndex += 1;
      const file = path.join(shotDir, 'keys-' + String(shotIndex).padStart(2, '0') + '-' + name + '.png');
      await browser.saveScreenshot(file);
      console.log('screenshot ' + file);
    }

    async function chord(names) {
      const down = names.map((name) => ({ type: 'keyDown', value: keyValue(name) }));
      const up = names.slice().reverse().map((name) => ({ type: 'keyUp', value: keyValue(name) }));
      await browser.performActions([{ type: 'key', id: 'keyboard', actions: down.concat(up) }]);
      await browser.releaseActions();
    }

    async function clickId(id) {
      const el = await $('[data-testid="' + id + '"]');
      await el.waitForClickable({ timeout: 20000 });
      await el.click();
    }

    async function partCount() {
      return browser.execute(() => window.SnapPartApp.partCount());
    }

    async function waitCount(count) {
      await browser.waitUntil(async () => (await partCount()) === count, {
        timeout: 20000,
        timeoutMsg: 'expected ' + count + ' parts, saw ' + (await partCount()),
      });
    }

    function armDialog(kind, shotPath) {
      return spawn('powershell.exe', [
        '-NoProfile', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File',
        path.join(root, 'e2e', 'shot-dialog.ps1'),
        '-Kind', kind, '-Shot', shotPath,
      ], { stdio: 'inherit' });
    }

    function waitExit(child) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          child.kill();
          reject(new Error('The file dialog was not completed.'));
        }, 30000);
        child.on('exit', (code) => {
          clearTimeout(timer);
          if (code === 0) resolve();
          else reject(new Error('dialog helper exit ' + code));
        });
      });
    }

    await browser.waitUntil(async () => browser.execute(() => !!(window.SnapPartApp && window.SnapPartApp.ready && window.SnapPartApp.ready())), {
      timeout: 60000,
      interval: 500,
    });
    const clearer = await $('[data-testid="clear-plate"]');
    if (await clearer.isExisting() && await clearer.isDisplayed()) {
      await clearer.click();
      await waitCount(0);
    }
    await shot('empty');
    await clickId('tool-add');
    await clickId('add-shape');
    await waitCount(1);
    const first = await browser.execute(() => window.SnapPartApp.sceneStamp());
    await chord(['Control', 'd']);
    await waitCount(2);
    const two = await browser.execute(() => window.SnapPartApp.sceneStamp());
    await shot('duplicated');
    await chord(['Control', 'z']);
    await waitCount(1);
    await chord(['Control', 'y']);
    await waitCount(2);
    if (JSON.stringify(await browser.execute(() => window.SnapPartApp.sceneStamp())) !== JSON.stringify(two)) {
      throw new Error('redo did not restore the duplicated scene');
    }

    await chord(['Control', 'a']);
    await chord(['Control', 'g']);
    await waitCount(1);
    const combined = await browser.execute(() => window.SnapPartApp.sceneStamp());
    if (combined[0].shape !== 'mesh' || combined[0].tris < 4) throw new Error('combine did not keep a mesh ' + JSON.stringify(combined));
    await shot('combined');
    const back = await browser.execute(() => window.SnapPartApp.history().findIndex((step) => step.count === 2));
    await clickId('timeline-step-' + back);
    await waitCount(2);
    if (JSON.stringify(await browser.execute(() => window.SnapPartApp.sceneStamp())) !== JSON.stringify(two)) {
      throw new Error('timeline did not restore the two parts');
    }
    await shot('scrubbed-back');

    await clickId('timeline-step-1');
    await waitCount(1);
    if (JSON.stringify(await browser.execute(() => window.SnapPartApp.sceneStamp())) !== JSON.stringify(first)) {
      throw new Error('timeline did not restore the first part');
    }
    const plainTris = await browser.execute(() => window.SnapPartApp.renderedStats().reduce((sum, item) => sum + item.triangles, 0));
    await chord(['h']);
    const apply = await $('button=Apply Hole / Mount');
    await apply.waitForClickable({ timeout: 10000 });
    await apply.click();
    await browser.waitUntil(async () => browser.execute(() => window.SnapPartApp.getParts()[0].features.length === 1), { timeout: 10000 });
    const holedTris = await browser.execute(() => window.SnapPartApp.renderedStats().reduce((sum, item) => sum + item.triangles, 0));
    if (holedTris <= plainTris) throw new Error('hole did not add triangles ' + plainTris + ' -> ' + holedTris);
    await shot('holed');
    await clickId('timeline-step-1');
    await browser.waitUntil(async () => browser.execute(() => window.SnapPartApp.getParts()[0].features.length === 0), { timeout: 10000 });
    const restoredTris = await browser.execute(() => window.SnapPartApp.renderedStats().reduce((sum, item) => sum + item.triangles, 0));
    if (restoredTris !== plainTris) throw new Error('scrub did not restore triangles ' + restoredTris + ' vs ' + plainTris);

    await clickId('tool-cut');
    const flat = await $('button=Flat Cut');
    await flat.click();
    const split = await $('button=Split Part Now');
    await split.click();
    await waitCount(2);
    await shot('cut');
    await clickId('timeline-step-1');
    await waitCount(1);

    const beforeX = await browser.execute(() => window.SnapPartApp.getParts()[0].x);
    await chord(['ArrowRight']);
    await browser.waitUntil(async () => browser.execute((start) => Math.abs(window.SnapPartApp.getParts()[0].x - start - 1) < 0.01, beforeX), { timeout: 5000 });
    await chord(['Shift', 'ArrowRight']);
    await browser.waitUntil(async () => browser.execute((start) => Math.abs(window.SnapPartApp.getParts()[0].x - start - 11) < 0.01, beforeX), { timeout: 5000 });
    await shot('nudged');

    await clickId('tool-add');
    await browser.execute((chosen) => {
      window.__snappartTestDialog = { enabled: true, importPath: chosen, exportStl: '', export3mf: '' };
    }, path.join(fixtureDir, 'cylinder-binary.stl'));
    const dialog = armDialog('Open', path.join(shotDir, 'keys-dialog-import.png'));
    await clickId('import-file');
    await waitExit(dialog);
    await waitCount(2);
    const imported = await browser.execute(() => window.SnapPartApp.renderedStats().reduce((sum, item) => sum + item.triangles, 0));
    if (imported < plainTris + 80) throw new Error('import did not add the cylinder mesh ' + imported);
    await shot('imported');
    const importIndex = await browser.execute(() => {
      const steps = window.SnapPartApp.history();
      return steps.findIndex((step) => step.label === 'Import');
    });
    await clickId('timeline-step-' + Math.max(0, importIndex - 1));
    await waitCount(1);
    await clickId('add-shape');
    await waitCount(2);
    const labels = await browser.execute(() => window.SnapPartApp.history().map((step) => step.label));
    if (labels.indexOf('Import') >= 0) throw new Error('a new edit did not replace the future import step: ' + labels.join(', '));
    await shot('replaced-future');

    const scrub = await $('[data-testid="timeline-scrub"]');
    await browser.action('pointer')
      .move({ origin: scrub, x: 30, y: 0 })
      .down({ button: 0 })
      .pause(80)
      .move({ origin: scrub, x: -30, y: 0, duration: 400 })
      .up({ button: 0 })
      .perform();
    await shot('scrub-drag');

    await clickId('open-shortcuts');
    await shot('shortcuts');
    await clickId('bind-duplicate');
    await chord(['Control', 'b']);
    const bound = await $('[data-testid="bind-duplicate"]').getText();
    if (bound.indexOf('Ctrl+B') < 0) throw new Error('duplicate was not rebound: ' + bound);
    await $('[data-testid="shortcut-settings"] button=✕').click();
    await browser.execute(() => location.reload());
    await browser.waitUntil(async () => browser.execute(() => !!(window.SnapPartApp && window.SnapPartApp.ready && window.SnapPartApp.ready())), {
      timeout: 60000,
      interval: 500,
    });
    await clickId('tool-add');
    await clickId('add-shape');
    await waitCount(1);
    await chord(['Control', 'd']);
    await browser.pause(300);
    if (await browser.execute(() => window.SnapPartApp.partCount()) !== 1) throw new Error('the old duplicate shortcut still fired');
    await chord(['Control', 'b']);
    await waitCount(2);
    await clickId('open-shortcuts');
    const persisted = await $('[data-testid="bind-duplicate"]').getText();
    if (persisted.indexOf('Ctrl+B') < 0) throw new Error('the binding did not survive restart: ' + persisted);
    await shot('rebound-after-restart');
    await $('[data-testid="shortcut-settings"] button=✕').click();
    await chord(['?']);
    const sheet = await $('[data-testid="cheat-sheet"]');
    await sheet.waitForDisplayed({ timeout: 5000 });
    await shot('cheat-sheet');
  });
});
