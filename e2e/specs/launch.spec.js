import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const fixtureDir = path.join(os.homedir(), 'snappart-fixtures');

describe('SnapPart 3D packaged app', () => {
  it('shows the toolbar and the bed without console errors', async () => {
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

  it('imports real meshes, combines them in place, and talks to Ollama without a key', async () => {
    fs.rmSync(fixtureDir, { recursive: true, force: true });
    fs.mkdirSync(fixtureDir, { recursive: true });
    for (const name of ['cylinder-binary.stl', 'cylinder-ascii.stl', 'wedge.obj', 'plate.3mf']) {
      fs.copyFileSync(path.join(root, 'tests', 'fixtures', name), path.join(fixtureDir, name));
    }
    const report = await browser.execute(async (dir) => {
      return window.SnapPartChecks.runOnce({
        fixtures: dir,
        ollama: 'http://127.0.0.1:18114/v1/',
      });
    }, fixtureDir);
    if (!report.ok) throw new Error(report.lines.join('\n'));
    const text = report.lines.join('\n');
    expect(text).toContain('import-ok cylinder-binary.stl');
    expect(text).toContain('import-ok cylinder-ascii.stl');
    expect(text).toContain('import-ok wedge.obj');
    expect(text).toContain('import-ok plate.3mf');
    expect(text).toContain('merge-ok');
    expect(text).toContain('gemma4:12b');
    expect(text).toContain('ollama-ok');

    const errors = await browser.execute(() => window.__snappartErrors || []);
    const real = errors.filter((line) => !/Failed to load resource|ERR_CONNECTION_REFUSED|18114/.test(line));
    expect(real).toEqual([]);

    await $('button[data-testid="open-ai"]').click();
    await $('button[data-testid="ai-settings-open"]').click();
    const provider = await $('select[data-testid="ai-provider"]');
    await provider.selectByAttribute('value', 'ollama');
    const keyLabel = await $('label*=API key').getText();
    expect(keyLabel).toContain('optional');
    const url = await $('input[data-testid="ai-base-url"]');
    await url.setValue('http://127.0.0.1:18114/v1/');
    const key = await $('input[data-testid="ai-key"]');
    await key.setValue('');
    await $('button[data-testid="ai-refresh-models"]').click();
    await browser.waitUntil(async () => (await $('p[data-testid="ai-test-result"]').getText()).includes('gemma4:12b')
      || (await $('p[data-testid="ai-test-result"]').getText()).includes('Found'), { timeout: 20000 });
    const result = await $('p[data-testid="ai-test-result"]').getText();
    expect(result).toMatch(/gemma4:12b|Found/);
  });
});
