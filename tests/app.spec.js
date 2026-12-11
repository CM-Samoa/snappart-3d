import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const errors = [];
let allowMiss = false;

function track(page) {
  errors.length = 0;
  allowMiss = false;
  page.on('response', (res) => {
    if (res.status() >= 400) errors.push('HTTP ' + res.status() + ' ' + res.url());
  });
  page.on('pageerror', (err) => errors.push(String(err)));
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    if (allowMiss && /Failed to load resource|ERR_CONNECTION_REFUSED|11434/.test(text)) return;
    errors.push(text);
  });
}

async function ready(page) {
  await page.goto('/');
  await page.waitForFunction(() => window.SnapPartApp && window.SnapPartApp.ready());
  await expect(page.getByTestId('part-count')).toHaveText('0');
  await expect(page.getByTestId('empty-hint')).toBeVisible();
}

async function pressEnter(page) {
  await page.evaluate(() => {
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  });
  await page.keyboard.press('Enter');
}

async function addShape(page, shape, size) {
  await page.getByTestId('tool-add').click();
  if (size) {
    await page.getByTestId('field-Width (X)').fill(String(size.w));
    await page.getByTestId('field-Depth (Z)').fill(String(size.d));
    await page.getByTestId('field-Height (Y)').fill(String(size.h));
  }
  await page.getByTestId('shape-' + shape).click();
  await page.getByTestId('add-shape').click();
  await expect(page.getByTestId('part-count')).not.toHaveText('0');
}

function validate(file, spec) {
  const out = execFileSync('python3', ['tests/validate_mesh.py', file, JSON.stringify(spec)], { encoding: 'utf8' });
  return JSON.parse(out);
}

async function saveExport(page, kind) {
  const payload = await page.evaluate((which) => {
    const bytes = which === 'stl' ? window.SnapPartApp.exportSTL() : window.SnapPartApp.export3MF();
    if (!bytes) return null;
    let text = '';
    for (let i = 0; i < bytes.length; i++) text += String.fromCharCode(bytes[i]);
    return btoa(text);
  }, kind);
  expect(payload).toBeTruthy();
  const buf = Buffer.from(payload, 'base64');
  const file = path.join(os.tmpdir(), 'snappart-' + Date.now() + '-' + Math.random().toString(16).slice(2) + '.' + kind);
  fs.writeFileSync(file, buf);
  return file;
}

function listen(handler) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Headers', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        handler(req, res, body);
      });
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

test.beforeEach(async ({ page }) => {
  track(page);
  await ready(page);
});

test.afterEach(() => {
  expect(errors, errors.join('\n')).toEqual([]);
});

test('starts with an empty plate and a visible bed', async ({ page }) => {
  const counts = await page.evaluate(() => ({
    parts: window.SnapPartApp.partCount(),
    scene: window.SnapPartApp.scenePartCount(),
    bed: window.SnapPartApp.bedCount(),
  }));
  expect(counts.parts).toBe(0);
  expect(counts.scene).toBe(0);
  expect(counts.bed).toBeGreaterThan(0);
});

test('adds each shape and exports watertight millimeter geometry', async ({ page }) => {
  const shapes = [
    ['box', { w: 40, d: 30, h: 20 }, [40, 30, 20]],
    ['cylinder', { w: 40, d: 40, h: 18 }, [40, 40, 18]],
    ['tube', { w: 40, d: 40, h: 18 }, [40, 40, 18]],
    ['bracket', { w: 36, d: 28, h: 22 }, [36, 28, 22]],
  ];
  for (const [shape, size, extents] of shapes) {
    await page.getByTestId('clear-plate').click({ timeout: 1000 }).catch(() => {});
    if (await page.getByTestId('part-count').textContent() !== '0') {
      await page.evaluate(() => window.SnapPartApp.getParts());
    }
    await addShape(page, shape, size);
    const file = await saveExport(page, 'stl');
    const report = validate(file, { watertight: true, winding: true, extents, tol: 0.8, min_faces: 8, volume_gt: 10 });
    expect(report.watertight).toBe(true);
    fs.unlinkSync(file);
    await page.evaluate(() => {
      const ids = window.SnapPartApp.getParts().map((part) => part.id);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
    });
    await page.keyboard.press('Delete');
    await expect(page.getByTestId('part-count')).toHaveText('0');
  }
});

test('typed size, rotate, and snap-to-bed update the part', async ({ page }) => {
  await addShape(page, 'box', { w: 40, d: 44, h: 20 });
  await page.getByTestId('close-tool').click();
  await page.getByTestId('field-Width (X)').fill('55');
  await page.getByTestId('field-Width (X)').press('Enter');
  await expect.poll(async () => page.evaluate(() => window.SnapPartApp.getParts()[0].w)).toBeCloseTo(55, 0);
  await page.getByTestId('tool-rotate').click();
  await page.getByTestId('rotate-snap').click();
  await page.getByTestId('field-Rotate X (Pitch — Red Ring)').fill('80');
  await page.getByTestId('snap-to-bed').click();
  const posed = await page.evaluate(() => {
    const part = window.SnapPartApp.getParts()[0];
    return { rx: part.rx, y: part.y };
  });
  expect(posed.rx).toBe(90);
  expect(posed.y).toBeGreaterThan(5);
});

test('hole, hollow, indent, bevel, and stretch change the solid', async ({ page }) => {
  await addShape(page, 'box', { w: 40, d: 30, h: 20 });
  const plain = await saveExport(page, 'stl');
  const plainReport = validate(plain, { watertight: true, winding: true, extents: [40, 30, 20], tol: 0.4 });

  await page.getByTestId('tool-hole').click();
  await pressEnter(page);
  await expect.poll(async () => page.evaluate(() => window.SnapPartApp.getParts()[0].features.length)).toBe(1);
  const holed = await saveExport(page, 'stl');
  const holeReport = validate(holed, {
    watertight: true,
    winding: true,
    min_faces: plainReport.faces + 1,
    volume_lt: plainReport.volume - 1,
  });
  expect(holeReport.faces).toBeGreaterThan(plainReport.faces);

  await page.getByTestId('undo').click();
  await page.getByTestId('tool-hollow').click();
  await pressEnter(page);
  const hollowFile = await saveExport(page, 'stl');
  validate(hollowFile, { watertight: true, winding: true, volume_lt: plainReport.volume * 0.95, min_faces: plainReport.faces + 1 });

  await page.getByTestId('undo').click();
  await page.getByTestId('tool-indent').click();
  await pressEnter(page);
  const indentFile = await saveExport(page, 'stl');
  validate(indentFile, { watertight: true, winding: true, volume_lt: plainReport.volume - 1 });

  await page.getByTestId('undo').click();
  await page.getByTestId('tool-bevel').click();
  await pressEnter(page);
  const bevelFile = await saveExport(page, 'stl');
  validate(bevelFile, { watertight: true, winding: true, volume_lt: plainReport.volume - 1, min_faces: plainReport.faces + 1 });

  await page.getByTestId('undo').click();
  await page.getByTestId('tool-stretch').click();
  await page.getByRole('button', { name: 'Stretch Plane' }).click();
  await page.getByRole('button', { name: 'Apply Stretch from Plane' }).click();
  await expect.poll(async () => page.evaluate(() => window.SnapPartApp.getParts()[0].w)).toBeGreaterThan(40);

  const mf = await saveExport(page, '3mf');
  validate(mf, { watertight: true, winding: true, min_faces: 8 });
  fs.unlinkSync(plain);
  fs.unlinkSync(holed);
  fs.unlinkSync(hollowFile);
  fs.unlinkSync(indentFile);
  fs.unlinkSync(bevelFile);
  fs.unlinkSync(mf);
});

test('delete, backspace, and enter ignore text fields', async ({ page }) => {
  await addShape(page, 'box', { w: 30, d: 24, h: 12 });
  await page.getByTestId('open-ai').click();
  await page.getByTestId('ai-input').click();
  await page.keyboard.type('keep');
  await page.keyboard.press('Backspace');
  await expect(page.getByTestId('part-count')).toHaveText('1');
  await page.getByTestId('tool-hole').click();
  await page.getByTestId('field-Hole Width / Diameter (or Drag Ring)').click();
  await page.keyboard.press('Enter');
  await expect.poll(async () => page.evaluate(() => window.SnapPartApp.getParts()[0].features.length)).toBe(0);
  await page.locator('body').click({ position: { x: 8, y: 8 } });
  await page.keyboard.press('Delete');
  await expect(page.getByTestId('part-count')).toHaveText('0');
  await page.getByTestId('undo').click();
  await expect(page.getByTestId('part-count')).toHaveText('1');
  await page.getByTestId('redo').click();
  await expect(page.getByTestId('part-count')).toHaveText('0');
});

test('snap math centers and stacks', async ({ page }) => {
  const result = await page.evaluate(() => {
    const center = window.SnapPartMesh.placeDrag(
      { id: 'a', w: 20, d: 20, h: 10, y: 0 },
      4, 20,
      [],
      { magnetSnap: true, stackMode: 'bed' }
    );
    const stack = window.SnapPartMesh.placeDrag(
      { id: 'a', name: 'A', w: 20, d: 20, h: 10, y: 0 },
      2, 2,
      [{ id: 'b', name: 'Base', x: 0, y: 0, z: 0, w: 40, d: 40, h: 6 }],
      { magnetSnap: true, stackMode: 'top' }
    );
    return { center, stack };
  });
  expect(result.center.x).toBe(0);
  expect(result.stack.y).toBe(6);
  await page.getByTestId('snap-toggle').click();
  await expect(page.getByTestId('snap-toggle')).toContainText('OFF');
});

test('imports binary and ASCII STL, 3MF, and OBJ, and round-trips', async ({ page }) => {
  const imported = await page.evaluate(async () => {
    function b64(bytes) {
      let text = '';
      for (let i = 0; i < bytes.length; i++) text += String.fromCharCode(bytes[i]);
      return btoa(text);
    }
    const ascii = `solid sample\nfacet normal 0 0 1\n outer loop\n  vertex 0 0 0\n  vertex 12 0 0\n  vertex 0 0 8\n endloop\nendfacet\nendsolid sample\n`;
    const asciiBytes = new TextEncoder().encode(ascii);
    const tri = new ArrayBuffer(84 + 50);
    const view = new DataView(tri);
    const header = 'solid-looking binary header';
    for (let i = 0; i < header.length; i++) view.setUint8(i, header.charCodeAt(i));
    view.setUint32(80, 1, true);
    view.setFloat32(84 + 12, 0, true);
    view.setFloat32(84 + 24, 9, true);
    view.setFloat32(84 + 28, 4, true);
    view.setFloat32(84 + 40, 3, true);
    const binaryResult = window.SnapPartMesh.parseFile('marked.stl', tri, { w: 220, d: 220, h: 250 });
    const asciiResult = window.SnapPartMesh.parseFile('plate.stl', asciiBytes, { w: 220, d: 220, h: 250 });
    const obj = 'o sample\nv 0 0 0\nv 5 0 0\nv 0 6 0\nf 1 2 3\n';
    const objResult = window.SnapPartMesh.parseFile('sample.obj', new TextEncoder().encode(obj), { w: 220, d: 220, h: 250 });
    const bad = window.SnapPartMesh.parseFile('notes.txt', new Uint8Array([65, 66]), { w: 220, d: 220, h: 250 });
    const cube = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="inch" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
<resources>
<object id="1" type="model"><mesh>
<vertices>
<vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="1" y="1" z="0"/><vertex x="0" y="1" z="0"/>
<vertex x="0" y="0" z="1"/><vertex x="1" y="0" z="1"/><vertex x="1" y="1" z="1"/><vertex x="0" y="1" z="1"/>
</vertices>
<triangles>
<triangle v1="0" v2="1" v3="2"/><triangle v1="0" v2="2" v3="3"/>
<triangle v1="4" v2="6" v3="5"/><triangle v1="4" v2="7" v3="6"/>
<triangle v1="0" v2="4" v3="5"/><triangle v1="0" v2="5" v3="1"/>
<triangle v1="3" v2="2" v3="6"/><triangle v1="3" v2="6" v3="7"/>
<triangle v1="1" v2="5" v3="6"/><triangle v1="1" v2="6" v3="2"/>
<triangle v1="0" v2="3" v3="7"/><triangle v1="0" v2="7" v3="4"/>
</triangles>
</mesh></object>
<object id="2" type="model"><mesh>
<vertices>
<vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="1" y="1" z="0"/><vertex x="0" y="1" z="0"/>
<vertex x="0" y="0" z="1"/><vertex x="1" y="0" z="1"/><vertex x="1" y="1" z="1"/><vertex x="0" y="1" z="1"/>
</vertices>
<triangles>
<triangle v1="0" v2="1" v3="2"/><triangle v1="0" v2="2" v3="3"/>
<triangle v1="4" v2="6" v3="5"/><triangle v1="4" v2="7" v3="6"/>
<triangle v1="0" v2="4" v3="5"/><triangle v1="0" v2="5" v3="1"/>
<triangle v1="3" v2="2" v3="6"/><triangle v1="3" v2="6" v3="7"/>
<triangle v1="1" v2="5" v3="6"/><triangle v1="1" v2="6" v3="2"/>
<triangle v1="0" v2="3" v3="7"/><triangle v1="0" v2="7" v3="4"/>
</triangles>
</mesh></object>
<object id="3" type="model"><components><component objectid="1" transform="1 0 0 0 1 0 0 0 1 0 0 2"/></components></object>
</resources>
<build><item objectid="2" transform="1 0 0 0 1 0 0 0 1 3 0 0"/><item objectid="3"/></build>
</model>`;
    const files = {};
    files['[Content_Types].xml'] = fflate.strToU8('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>');
    files['_rels/.rels'] = fflate.strToU8('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>');
    files['3D/3dmodel.model'] = fflate.strToU8(cube);
    const zipped = fflate.zipSync(files);
    const mf = window.SnapPartMesh.parseFile('two.3mf', zipped, { w: 300, d: 300, h: 300 });
    return {
      binaryTris: binaryResult.parts[0].mesh.indices.length / 3,
      binaryVerts: binaryResult.parts[0].mesh.positions.length / 3,
      asciiTris: asciiResult.parts[0].mesh.indices.length / 3,
      objTris: objResult.parts[0].mesh.indices.length / 3,
      bad: bad.error,
      mfCount: mf.parts.length,
      mfTris: mf.parts.map((item) => item.mesh.indices.length / 3),
      mfSize: mf.parts.map((item) => [item.w, item.h, item.d]),
      mfX: mf.parts.map((item) => item.x),
    };
  });
  expect(imported.binaryTris).toBe(1);
  expect(imported.binaryVerts).toBe(3);
  expect(imported.asciiTris).toBe(1);
  expect(imported.objTris).toBe(1);
  expect(imported.bad).toMatch(/STL, 3MF, or OBJ/);
  expect(imported.mfCount).toBe(2);
  expect(imported.mfTris).toEqual([12, 12]);
  for (const size of imported.mfSize) {
    for (const value of size) expect(value).toBeCloseTo(25.4, 0);
  }
  expect(Math.abs(imported.mfX[0] - imported.mfX[1])).toBeGreaterThan(40);

  await page.evaluate(async () => {
    const parsed = window.SnapPartMesh.parseFile('marked.stl', (() => {
      const tri = new ArrayBuffer(84 + 50);
      const view = new DataView(tri);
      view.setUint32(80, 1, true);
      view.setFloat32(84 + 24, 10, true);
      view.setFloat32(84 + 40, 6, true);
      return tri;
    })(), { w: 220, d: 220, h: 250 });
    await window.SnapPartApp.importBytes('marked.stl', new Uint8Array(new ArrayBuffer(0)));
  });
  const fileInput = path.join(os.tmpdir(), 'sample-ascii.stl');
  fs.writeFileSync(fileInput, 'solid sample\nfacet normal 0 0 1\n outer loop\n  vertex 0 0 0\n  vertex 8 0 0\n  vertex 0 0 5\n endloop\nendfacet\nendsolid sample\n');
  await page.getByTestId('file-input').setInputFiles(fileInput);
  await expect(page.getByTestId('part-count')).toHaveText('1');
  await page.keyboard.press('Delete');

  await addShape(page, 'box', { w: 24, d: 16, h: 10 });
  await page.getByTestId('tool-hole').click();
  await pressEnter(page);
  const before = await page.evaluate(() => {
    const bytes = window.SnapPartApp.exportSTL();
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return view.getUint32(80, true);
  });
  expect(before).toBeGreaterThan(12);
  const exported = await saveExport(page, 'stl');
  await page.keyboard.press('Delete');
  await page.getByTestId('file-input').setInputFiles(exported);
  await expect(page.getByTestId('part-count')).toHaveText('1');
  const after = await page.evaluate(() => window.SnapPartApp.getParts()[0].mesh.indices.length / 3);
  expect(after).toBe(before);
  fs.unlinkSync(exported);
  fs.unlinkSync(fileInput);
});

test('built-in editor works when Ollama is absent, and mocks answer', async ({ page }) => {
  allowMiss = true;
  await addShape(page, 'box', { w: 40, d: 20, h: 12 });
  await page.getByTestId('open-ai').click();
  await page.getByTestId('ai-connect').click();
  await expect.poll(async () => page.evaluate(() => document.documentElement.dataset.lastToast || '')).toMatch(/reach|Ollama|browser|start/i);

  await page.getByTestId('ai-input').fill('make it 90mm wide');
  await page.getByTestId('ai-input').press('Enter');
  await expect.poll(async () => page.evaluate(() => window.SnapPartApp.getParts()[0].w)).toBeCloseTo(90, 0);

  const openai = await listen((req, res, body) => {
    if (req.url.endsWith('/models')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'mock-vision' }] }));
      return;
    }
    const parsed = JSON.parse(body || '{}');
    const content = JSON.stringify({ w: 70, summary: 'Width set to 70 mm' });
    const sawImage = JSON.stringify(parsed).includes('image_url');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      choices: [{ message: { content: sawImage ? JSON.stringify({ h: 15, summary: 'Saw the image' }) : content } }],
    }));
  });
  const openaiPort = openai.address().port;
  await page.getByTestId('ai-settings-open').click();
  await page.getByTestId('ai-provider').selectOption('openai');
  await page.getByTestId('ai-base-url').fill('http://127.0.0.1:' + openaiPort + '/v1');
  await page.getByTestId('ai-key').fill('sk-test-secret-value');
  await page.getByRole('button', { name: 'Save key' }).click();
  await page.getByTestId('ai-model').fill('mock-vision');
  await page.getByTestId('ai-test').click();
  await expect(page.getByTestId('ai-test-result')).toContainText(/Found|Connected|model/i);
  await page.getByTestId('ai-settings').getByRole('button', { name: '✕' }).click();
  await page.getByTestId('ai-input').fill('set the width');
  await page.getByTestId('ai-run').click();
  await expect.poll(async () => page.evaluate(() => window.SnapPartApp.getParts()[0].w)).toBeCloseTo(70, 0);
  const leaked = errors.some((line) => line.includes('sk-test-secret-value'));
  expect(leaked).toBe(false);
  openai.close();

  const anthropic = await listen((req, res, body) => {
    if (!req.headers['x-api-key'] || !req.headers['anthropic-version'] || !req.headers['anthropic-dangerous-direct-browser-access']) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'missing headers' } }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ content: [{ type: 'text', text: JSON.stringify({ h: 9, summary: 'Height set to 9 mm' }) }] }));
  });
  const anthropicPort = anthropic.address().port;
  await page.getByTestId('ai-settings-open').click();
  await page.getByTestId('ai-provider').selectOption('anthropic');
  await page.getByTestId('ai-base-url').fill('http://127.0.0.1:' + anthropicPort);
  await page.getByTestId('ai-key').fill('ant-test-key');
  await page.getByRole('button', { name: 'Save key' }).click();
  await page.getByTestId('ai-model').fill('claude-test');
  await page.getByTestId('ai-settings').getByRole('button', { name: '✕' }).click();
  await page.getByTestId('ai-input').fill('change the height');
  await page.getByTestId('ai-run').click();
  await expect.poll(async () => page.evaluate(() => window.SnapPartApp.getParts()[0].h)).toBeCloseTo(9, 0);
  anthropic.close();
});

test('shortcuts, rebinding, and the history timeline restore the scene', async ({ page }) => {
  await addShape(page, 'box', { w: 20, d: 20, h: 10 });
  await page.keyboard.press('Control+D');
  await expect(page.getByTestId('part-count')).toHaveText('2');
  const duplicated = await page.evaluate(() => window.SnapPartApp.sceneStamp());
  await page.keyboard.press('Control+Z');
  await expect(page.getByTestId('part-count')).toHaveText('1');
  await page.keyboard.press('Control+Shift+Z');
  await expect(page.getByTestId('part-count')).toHaveText('2');
  await page.getByTestId('timeline-step-0').click();
  await expect(page.getByTestId('part-count')).toHaveText('0');
  await page.getByTestId('timeline-step-2').click();
  expect(await page.evaluate(() => window.SnapPartApp.sceneStamp())).toEqual(duplicated);

  await page.getByTestId('timeline-step-1').click();
  await expect(page.getByTestId('part-count')).toHaveText('1');
  await page.keyboard.press('h');
  await pressEnter(page);
  await expect.poll(async () => page.evaluate(() => window.SnapPartApp.getParts()[0].features.length)).toBe(1);
  const holedTris = await page.evaluate(() => window.SnapPartApp.renderedStats().reduce((sum, item) => sum + item.triangles, 0));
  await page.getByTestId('timeline-step-1').click();
  await expect.poll(async () => page.evaluate(() => window.SnapPartApp.getParts()[0].features.length)).toBe(0);
  await expect.poll(async () => page.evaluate(() => window.SnapPartApp.renderedStats().reduce((sum, item) => sum + item.triangles, 0))).toBeLessThan(holedTris);
  const labels = await page.evaluate(() => window.SnapPartApp.history().map((step) => step.label));
  expect(labels).toContain('Hole');

  await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); });
  await page.keyboard.press('Delete');
  expect(await page.evaluate(() => window.SnapPartApp.history().map((step) => step.label))).toEqual(['Empty plate', 'Add Solid Block', 'Delete']);

  await page.keyboard.press('Control+Z');
  await page.getByTestId('open-ai').click();
  await page.getByTestId('ai-input').click();
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Control+D');
  await expect(page.getByTestId('part-count')).toHaveText('1');

  await page.getByTestId('history-limit').fill('40');
  await page.getByTestId('open-shortcuts').click();
  await page.getByTestId('bind-duplicate').click();
  await page.keyboard.press('Control+Z');
  await expect(page.getByTestId('shortcut-conflict')).toContainText('Undo');
  await page.getByTestId('bind-duplicate').click();
  await page.keyboard.press('Control+B');
  await expect(page.getByTestId('bind-duplicate')).toContainText('Ctrl+B');
  await page.getByTestId('shortcut-settings').getByRole('button', { name: '✕' }).click();
  await expect(page.getByTestId('shortcut-settings')).toBeHidden();
  await page.keyboard.press('?');
  await expect(page.getByTestId('cheat-sheet')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.reload();
  await page.waitForFunction(() => window.SnapPartApp && window.SnapPartApp.ready());
  await addShape(page, 'box', { w: 20, d: 20, h: 10 });
  await page.keyboard.press('Control+D');
  await expect(page.getByTestId('part-count')).toHaveText('1');
  await page.keyboard.press('Control+B');
  await expect(page.getByTestId('part-count')).toHaveText('2');
  await page.getByTestId('open-shortcuts').click();
  await expect(page.getByTestId('bind-duplicate')).toContainText('Ctrl+B');
  await expect(page.getByTestId('history-limit')).toHaveValue('40');
});
