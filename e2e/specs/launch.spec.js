import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { logScreenshot } from '../png-log.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const fixtureDir = path.join(os.homedir(), 'snappart-fixtures');

describe('SnapPart 3D packaged app', () => {
  it('shows the toolbar and the bed without console errors', async () => {
    try { await browser.setWindowRect(0, 0, 2560, 1440); } catch (err) { /* the driver may clamp the size */ }
    try { await browser.maximizeWindow(); } catch (err) { /* the runner may already be full screen */ }
    await browser.waitUntil(async () => {
      const state = await browser.execute(() => {
        const app = window.SnapPartApp;
        return {
          toolbar: !!document.querySelector('[data-testid="tool-add"]'),
          viewport: !!document.querySelector('[data-testid="viewport"]'),
          canvas: !!document.querySelector('canvas'),
          bed: app && app.bedCount ? app.bedCount() : 0,
          ready: !!(app && app.ready && app.ready()),
          errors: window.__snappartErrors || [],
        };
      });
      if (state.errors.length) {
        throw new Error(state.errors.join('\n'));
      }
      return state.toolbar && state.viewport && state.canvas && state.bed > 0 && state.ready;
    }, {
      timeout: 60000,
      interval: 500,
      timeoutMsg: 'The packaged window did not render the toolbar and bed',
    });
  });

  it('clicks through hollow, hole, cut, combine, import, drag, export, and Ollama', async () => {
    const shotDir = path.join(root, 'e2e', 'shots');
    const outDir = path.join(os.homedir(), 'snappart-export');
    fs.rmSync(shotDir, { recursive: true, force: true });
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.mkdirSync(shotDir, { recursive: true });
    fs.mkdirSync(outDir, { recursive: true });
    fs.rmSync(fixtureDir, { recursive: true, force: true });
    fs.mkdirSync(fixtureDir, { recursive: true });
    fs.copyFileSync(path.join(root, 'tests', 'fixtures', 'cylinder-binary.stl'), path.join(fixtureDir, 'cylinder-binary.stl'));
    let shotIndex = 0;

    async function shot(name) {
      shotIndex += 1;
      const file = path.join(shotDir, String(shotIndex).padStart(2, '0') + '-' + name + '.png');
      await browser.saveScreenshot(file);
      console.log('screenshot ' + file);
      if (/combine|import|hollow|hole/.test(name)) logScreenshot(name, file);
    }

    async function clickId(id) {
      const el = await $('[data-testid="' + id + '"]');
      await el.waitForClickable({ timeout: 20000 });
      await el.click();
    }

    async function clickText(text) {
      const el = await $('button=' + text);
      await el.waitForClickable({ timeout: 15000 });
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

    async function partIds() {
      return browser.execute(() => window.SnapPartApp.getParts().map((part) => part.id));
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
          else reject(new Error('The file dialog helper exited with ' + code));
        });
      });
    }

    try { await browser.setWindowRect(0, 0, 2560, 1440); } catch (err) { /* the driver may clamp the size */ }
    try { await browser.maximizeWindow(); } catch (err) { /* the runner may already be full screen */ }
    await browser.execute(() => {
      window.dispatchEvent(new ErrorEvent('error', {
        message: 'ResizeObserver loop completed with undelivered notifications.',
        filename: location.href,
        lineno: 0,
        colno: 0,
      }));
      window.dispatchEvent(new ErrorEvent('error', {
        message: 'ResizeObserver loop limit exceeded',
        lineno: 0,
        colno: 0,
      }));
    });
    const overlay = await $('#snappart-boot-error');
    if (await overlay.isExisting()) {
      throw new Error('ResizeObserver warning opened the error overlay: ' + await overlay.getText());
    }
    const noted = await browser.execute(() => (window.__snappartErrors || []).join('\n'));
    if (noted.indexOf('ResizeObserver') >= 0) throw new Error('ResizeObserver warning was recorded: ' + noted);
    const toolbar = await $('[data-testid="tool-add"]');
    if (!(await toolbar.isDisplayed())) throw new Error('the toolbar was not usable after the ResizeObserver warning');
    await shot('no-resize-observer-overlay');
    await shot('empty-plate');
    await clickId('tool-add');
    await clickId('add-shape');
    await waitCount(1);
    await shot('after-add-box');
    await clickId('tool-hollow');
    await clickText('Apply Hollow Shell');
    await browser.waitUntil(async () => browser.execute(() => {
      const part = window.SnapPartApp.getParts()[0];
      return !!(part && part.hollow && part.hollow.mode === 'hollow');
    }), { timeout: 10000, timeoutMsg: 'hollow was not applied' });
    await shot('after-hollow');

    await clickId('tool-add');
    await clickId('add-shape');
    await waitCount(2);
    await clickId('tool-hole');
    await clickText('Apply Hole / Mount');
    await browser.waitUntil(async () => browser.execute(() => {
      const part = window.SnapPartApp.getParts()[1];
      return !!(part && part.features && part.features.length);
    }), { timeout: 10000, timeoutMsg: 'hole was not applied' });
    await shot('after-hole');

    await clickId('tool-add');
    await clickId('add-shape');
    await waitCount(3);
    await clickId('tool-cut');
    const slider = await $('input[type="range"]');
    await slider.waitForDisplayed({ timeout: 10000 });
    const before = Number(await slider.getValue());
    await browser.action('pointer')
      .move({ origin: slider, x: -30, y: 0 })
      .down({ button: 0 })
      .pause(80)
      .move({ origin: slider, x: 40, y: 0, duration: 400 })
      .up({ button: 0 })
      .perform();
    const after = Number(await slider.getValue());
    if (after === before) throw new Error('cut slider did not move: ' + before);
    await shot('cut-slider');
    await clickText('Flat Cut');
    await clickText('Split Part Now');
    await waitCount(4);
    await shot('after-cut');

    await clickId('tool-add');
    await clickId('add-shape');
    await clickId('add-shape');
    await waitCount(6);
    const ids = await partIds();
    const leftId = ids[ids.length - 2];
    const rightId = ids[ids.length - 1];
    await clickId('part-' + leftId);
    const right = await $('[data-testid="part-' + rightId + '"]');
    await right.waitForClickable({ timeout: 10000 });
    const rightIdRaw = await right.elementId;
    await browser.performActions([
      {
        type: 'key',
        id: 'keyboard',
        actions: [
          { type: 'keyDown', value: '\uE008' },
          { type: 'pause', duration: 40 },
          { type: 'pause', duration: 40 },
          { type: 'keyUp', value: '\uE008' },
        ],
      },
      {
        type: 'pointer',
        id: 'mouse',
        parameters: { pointerType: 'mouse' },
        actions: [
          { type: 'pointerMove', duration: 0, origin: { 'element-6066-11e4-a52e-4f735466cecf': rightIdRaw }, x: 0, y: 0 },
          { type: 'pointerDown', button: 0 },
          { type: 'pointerUp', button: 0 },
          { type: 'pause', duration: 40 },
        ],
      },
    ]);
    await browser.releaseActions();
    await shot('multi-select');
    const beforeCombine = await browser.execute((left, right) => {
      const parts = window.SnapPartApp.getParts();
      const a = parts.find((part) => part.id === left);
      const b = parts.find((part) => part.id === right);
      return { a: window.SnapPartMesh.worldBounds(a), b: window.SnapPartMesh.worldBounds(b) };
    }, leftId, rightId);
    await clickId('tool-merge');
    const combine = await $('[data-testid="combine"]');
    await combine.waitForExist({ timeout: 10000 });
    if (!(await combine.isEnabled())) throw new Error('shift-click did not select two parts');
    await combine.click();
    await waitCount(5);
    const combined = await browser.execute((before) => {
      const mesh = window.SnapPartApp.getParts().find((part) => part.name === 'Merged Solid');
      const box = mesh && window.SnapPartMesh.worldBounds(mesh);
      if (!mesh || !box || !before.a || !before.b) return { error: 'missing merged solid' };
      const min = [0, 1, 2].map((i) => Math.min(before.a.min[i], before.b.min[i]));
      const max = [0, 1, 2].map((i) => Math.max(before.a.max[i], before.b.max[i]));
      const delta = [0, 1, 2].map((i) => Math.max(Math.abs(box.min[i] - min[i]), Math.abs(box.max[i] - max[i])));
      return { delta, box, min, max };
    }, beforeCombine);
    if (!combined || combined.error || combined.delta.some((n) => n > 1.5)) {
      throw new Error('combine did not keep the parts in place ' + JSON.stringify(combined));
    }
    await shot('after-combine');

    const stlPath = path.join(outDir, 'SnapPart3D_Model.stl');
    const mfPath = path.join(outDir, 'SnapPart3D_Plate.3mf');
    const importPath = path.join(fixtureDir, 'cylinder-binary.stl');
    await browser.execute((chosenImport, chosenStl, chosen3mf) => {
      window.__snappartTestDialog = {
        enabled: true,
        importPath: chosenImport,
      };
    }, importPath, stlPath, mfPath);
    await clickId('tool-add');
    const dialog = armDialog('Open', path.join(shotDir, 'dialog-import.png'));
    await clickId('import-file');
    await waitExit(dialog);
    if (!fs.existsSync(path.join(shotDir, 'dialog-import.png'))) throw new Error('import dialog screenshot was not saved');
    try {
      await waitCount(6);
    } catch (err) {
      const info = await browser.execute(() => ({
        toast: document.documentElement.dataset.lastToast || '',
        names: window.SnapPartApp.getParts().map((part) => part.name),
      }));
      throw new Error('import did not add a part. toast=' + info.toast + ' parts=' + info.names.join(', '));
    }
    const imported = await browser.execute(() => {
      const parts = window.SnapPartApp.getParts();
      const mesh = parts[parts.length - 1];
      const stats = window.SnapPartApp.renderedStats();
      const drawn = stats.find((item) => item.id === mesh.id);
      const box = window.SnapPartMesh.worldBounds(mesh);
      return {
        triangles: drawn ? drawn.triangles : 0,
        width: box ? box.max[0] - box.min[0] : 0,
        height: box ? box.max[1] - box.min[1] : 0,
      };
    });
    if (imported.triangles < 80) throw new Error('imported cylinder rendered ' + imported.triangles + ' triangles');
    if (Math.abs(imported.height - 30) > 2 || Math.abs(imported.width - 20) > 2) {
      throw new Error('imported bounds ' + JSON.stringify(imported));
    }
    await shot('after-import');

    const beforeX = await browser.execute(() => window.SnapPartApp.getParts()[5].x);
    const point = await browser.execute(() => window.SnapPartApp.screenPoint(5));
    const viewport = await $('[data-testid="viewport"]');
    const size = await viewport.getSize();
    if (!point) throw new Error('could not project the imported part');
    const originX = Math.round(point.x - size.width / 2);
    const originY = Math.round(point.y - size.height / 2);
    await browser.action('pointer')
      .move({ origin: viewport, x: originX, y: originY })
      .down({ button: 0 })
      .pause(100)
      .move({ origin: viewport, x: originX + 120, y: originY, duration: 500 })
      .up({ button: 0 })
      .perform();
    await browser.pause(300);
    const afterX = await browser.execute(() => window.SnapPartApp.getParts()[5].x);
    if (Math.abs(afterX - beforeX) < 1) throw new Error('drag did not move the part: ' + beforeX + ' -> ' + afterX);
    await shot('after-drag');

    const count = await partCount();
    const saveStl = armDialog('Save', path.join(shotDir, 'dialog-export-stl.png'));
    await clickId('open-export');
    await clickId('export-stl');
    await waitExit(saveStl);
    try {
      await browser.waitUntil(() => fs.existsSync(stlPath) && fs.statSync(stlPath).size > 200, { timeout: 15000 });
    } catch (err) {
      const info = await browser.execute(() => ({
        toast: document.documentElement.dataset.lastToast || '',
        errors: window.__snappartErrors || [],
      }));
      throw new Error('STL was not written. toast=' + info.toast + ' errors=' + info.errors.join(' | ') + ' dir=' + JSON.stringify(fs.readdirSync(outDir)));
    }
    await shot('after-stl-export');
    const save3mf = armDialog('Save', path.join(shotDir, 'dialog-export-3mf.png'));
    await clickId('export-3mf');
    await waitExit(save3mf);
    await browser.waitUntil(() => fs.existsSync(mfPath) && fs.statSync(mfPath).size > 200, {
      timeout: 15000,
      timeoutMsg: '3MF was not written',
    });
    await shot('after-3mf-export');
    const checker = spawn('python', [path.join(root, 'tests', 'validate_export.py'), 'stl', stlPath, String(count)], { stdio: 'inherit' });
    await waitExit(checker);
    const checker3 = spawn('python', [path.join(root, 'tests', 'validate_export.py'), '3mf', mfPath, String(count)], { stdio: 'inherit' });
    await waitExit(checker3);

    await clickId('close-export');
    await clickId('open-ai');
    await clickId('ai-settings-open');
    await shot('settings-before-models');
    const provider = await $('select[data-testid="ai-provider"]');
    await provider.selectByAttribute('value', 'ollama');
    const keyLabel = await $('label*=API key').getText();
    if (keyLabel.indexOf('optional') < 0) throw new Error('Ollama key label was not optional: ' + keyLabel);
    await $('input[data-testid="ai-base-url"]').setValue('http://127.0.0.1:18114/v1/');
    await $('input[data-testid="ai-key"]').setValue('');
    await clickId('ai-refresh-models');
    await browser.waitUntil(async () => {
      const text = await $('p[data-testid="ai-test-result"]').getText();
      return text.indexOf('Found') >= 0 || text.indexOf('gemma4:12b') >= 0;
    }, { timeout: 20000, timeoutMsg: 'Ollama models did not appear' });
    const model = await $('input[data-testid="ai-model"]').getValue();
    if (model !== 'gemma4:12b') throw new Error('model field is ' + model);
    await shot('settings-models');
    await clickId('close-ai-settings');

    await clickId('tool-rotate');
    await clickId('rotate-z-90');
    const rolled = await browser.execute(() => window.SnapPartApp.getParts().find((part) => Math.abs(part.rz || 0) > 1));
    if (!rolled) throw new Error('Z snap did not rotate a part');
    await shot('rotate-z');

    await clickId('tool-hole');
    const fastener = await $('select[data-testid="fastener-preset"]');
    await fastener.selectByAttribute('value', 'M6');
    await browser.waitUntil(async () => {
      const diameter = await browser.execute(() => {
        const live = document.querySelector('[data-testid="field-Hole Width / Diameter (or Drag Ring)"]');
        return live ? Number(live.value) : 0;
      });
      return Math.abs(diameter - 6.6) < 0.2;
    }, { timeout: 8000, timeoutMsg: 'M6 normal clearance was not applied' });
    const shape = await $('select[data-testid="hole-shape"]');
    await shape.selectByAttribute('value', 'polygon');
    const sides = await $('select[data-testid="hole-sides"]');
    await sides.selectByAttribute('value', '6');
    await shot('hole-fastener');

    await clickId('tool-cut');
    const cut = await $('[data-testid="cut-offset"]');
    const span = await browser.execute(() => {
      const slider = document.querySelector('[data-testid="cut-offset"]');
      const part = window.SnapPartApp.getParts()[0];
      return { min: Number(slider.min), max: Number(slider.max), width: part.w };
    });
    if (!(span.max > 8 && span.min < -8)) throw new Error('cut slider does not cover the part: ' + JSON.stringify(span));
    await shot('cut-full-span');

    await clickId('tool-indent');
    const indentX = await $('[data-testid="indent-x"]');
    await indentX.setValue('3');
    await shot('indent-y');

    await clickId('tool-stretch');
    await shot('stretch-handles');

    const landing = await browser.execute(() => {
      const hollow = window.SnapPartApp.getParts().find((part) => part.hollow);
      if (!hollow || !window.SnapPartMesh.placeDrag) return null;
      const probe = { id: 'probe', name: 'probe', w: 6, d: 6, h: 4, y: 0, shape: 'box' };
      return window.SnapPartMesh.placeDrag(probe, hollow.x, hollow.z, [hollow], { stackMode: 'top', magnetSnap: false });
    });
    if (!landing || landing.y <= 0 || landing.y > 8) throw new Error('hollow landing height was ' + JSON.stringify(landing));
    await shot('hollow-landing');

    const aiHead = await $('[data-testid="ai-panel-header"]');
    if (!(await aiHead.isExisting()) || !(await aiHead.isDisplayed())) await clickId('open-ai');
    const grip = await $('[data-testid="ai-panel-grip"]');
    const dock = await $('[data-testid="dock"]');
    await grip.waitForDisplayed({ timeout: 10000 });
    await dock.waitForDisplayed({ timeout: 10000 });
    const dockSize = await dock.getSize();
    await browser.action('pointer')
      .move({ origin: grip, x: 0, y: 0 })
      .down({ button: 0 })
      .pause(80)
      .move({ origin: dock, x: Math.round(dockSize.width / 2), y: 48, duration: 500 })
      .up({ button: 0 })
      .perform();
    const docked = await $('[data-testid="ai-docked"]');
    await docked.waitForDisplayed({ timeout: 8000 });
    const inside = await browser.execute(() => {
      const dockNode = document.querySelector('[data-testid="dock"]');
      const ai = document.querySelector('[data-testid="ai-docked"]');
      return !!(dockNode && ai && dockNode.contains(ai));
    });
    if (!inside) throw new Error('AI Help did not snap into the tool dock');
    const dockBefore = await browser.execute(() => {
      const width = (id) => document.querySelector('[data-testid="' + id + '"]').getBoundingClientRect().width;
      return { dock: width('dock'), tools: width('tools-header'), ai: width('ai-docked') };
    });
    const handle = await $('[data-testid="dock-resize"]');
    await browser.action('pointer')
      .move({ origin: handle, x: 0, y: 40 })
      .down({ button: 0 })
      .pause(60)
      .move({ origin: handle, x: -120, y: 40, duration: 400 })
      .up({ button: 0 })
      .perform();
    await browser.pause(200);
    const dockAfter = await browser.execute(() => {
      const width = (id) => document.querySelector('[data-testid="' + id + '"]').getBoundingClientRect().width;
      return { dock: width('dock'), tools: width('tools-header'), ai: width('ai-docked') };
    });
    if (dockAfter.dock < dockBefore.dock + 40 || dockAfter.tools < dockBefore.tools + 40 || dockAfter.ai < dockBefore.ai + 40) {
      throw new Error('docked panels did not resize together ' + JSON.stringify({ before: dockBefore, after: dockAfter }));
    }
    await shot('docked-panels');

    // File menu in the real app: Save As writes a project file, New clears the plate, Recent Files opens it again,
    // and Ctrl+S saves to the same file without a dialog.
    const projectFile = path.join(outDir, 'SnapPart3D_Project.snappart');
    const partsBeforeSave = await partCount();
    if (partsBeforeSave < 1) throw new Error('no parts to save as a project');
    const projectDialog = armDialog('Save', path.join(shotDir, 'dialog-save-project.png'));
    await clickId('menu-file');
    await shot('file-menu');
    await clickId('file-saveas');
    await waitExit(projectDialog);
    await browser.waitUntil(() => fs.existsSync(projectFile) && fs.statSync(projectFile).size > 200, {
      timeout: 15000,
      timeoutMsg: 'The project file was not written',
    });
    const savedProject = JSON.parse(fs.readFileSync(projectFile, 'utf8'));
    if (savedProject.format !== 'snappart-3d-project' || savedProject.parts.length !== partsBeforeSave) {
      throw new Error('project file content is wrong: ' + savedProject.format + ' ' + savedProject.parts.length + ' parts, expected ' + partsBeforeSave);
    }
    const stillDirty = await browser.execute(() => !!document.querySelector('[data-testid="doc-dirty"]'));
    if (stillDirty) throw new Error('the project is still marked unsaved after Save As');
    await clickId('menu-file');
    await clickId('file-new');
    await waitCount(0);
    await clickId('menu-file');
    await $('[data-testid="recent-0"]').waitForDisplayed({ timeout: 10000 });
    await clickId('recent-0');
    await waitCount(partsBeforeSave);
    await shot('project-reopened');
    const reopenedName = await $('[data-testid="doc-name"]').getText();
    if (reopenedName.indexOf('SnapPart3D_Project.snappart') < 0) throw new Error('document name after reopening was ' + reopenedName);
    await clickId('tool-add');
    await clickId('add-shape');
    await waitCount(partsBeforeSave + 1);
    await browser.execute(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }));
    });
    await browser.waitUntil(() => {
      try { return JSON.parse(fs.readFileSync(projectFile, 'utf8')).parts.length === partsBeforeSave + 1; } catch (err) { return false; }
    }, { timeout: 15000, timeoutMsg: 'Ctrl+S did not write to the same project file' });
  });
});
