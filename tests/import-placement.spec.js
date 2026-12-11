import { test, expect } from '@playwright/test';

async function ready(page) {
  await page.goto('/');
  await page.waitForFunction(() => window.SnapPartApp && window.SnapPartApp.ready());
  await expect(page.getByTestId('part-count')).toHaveText('0');
}


test('a second import lands in free space instead of on top of the first', async ({ page }) => {
  await ready(page);
  const result = await page.evaluate(async () => {
    const enc = (text) => new TextEncoder().encode(text);
    const settle = () => new Promise((resolve) => setTimeout(resolve, 300));
    const stl = (function box() {
      const v = [[0, 0, 0], [20, 0, 0], [20, 20, 0], [0, 20, 0], [0, 0, 20], [20, 0, 20], [20, 20, 20], [0, 20, 20]];
      const t = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [3, 7, 6], [3, 6, 2], [1, 2, 6], [1, 6, 5], [0, 4, 7], [0, 7, 3]];
      let out = 'solid b\n';
      t.forEach((tri) => { out += 'facet normal 0 0 0\n outer loop\n'; tri.forEach((i) => { out += '  vertex ' + v[i].join(' ') + '\n'; }); out += ' endloop\nendfacet\n'; });
      return out + 'endsolid b\n';
    })();
    await window.SnapPartApp.importBytes('one.stl', enc(stl));
    await settle();
    await window.SnapPartApp.importBytes('two.stl', enc(stl));
    await settle();
    await window.SnapPartApp.importBytes('three.stl', enc(stl));
    await settle();
    return window.SnapPartApp.getParts().map((p) => window.SnapPartMesh.worldBounds(p));
  });
  expect(result).toHaveLength(3);
  for (let i = 0; i < result.length; i++) {
    for (let j = i + 1; j < result.length; j++) {
      const a = result[i];
      const b = result[j];
      const overlap = a.min[0] < b.max[0] && a.max[0] > b.min[0] && a.min[2] < b.max[2] && a.max[2] > b.min[2];
      expect(overlap, 'parts ' + i + ' and ' + j + ' overlap').toBe(false);
    }
  }
});

test('an import taller than the build height is scaled to fit it', async ({ page }) => {
  await ready(page);
  const result = await page.evaluate(async () => {
    const v = [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0], [0, 0, 600], [10, 0, 600], [10, 10, 600], [0, 10, 600]];
    const t = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [3, 7, 6], [3, 6, 2], [1, 2, 6], [1, 6, 5], [0, 4, 7], [0, 7, 3]];
    let out = 'solid tall\n';
    t.forEach((tri) => { out += 'facet normal 0 0 0\n outer loop\n'; tri.forEach((i) => { out += '  vertex ' + v[i].join(' ') + '\n'; }); out += ' endloop\nendfacet\n'; });
    out += 'endsolid tall\n';
    // 600 mm tall is far over the default bed height (325 mm).
    await window.SnapPartApp.importBytes('tall.stl', new TextEncoder().encode(out));
    await new Promise((resolve) => setTimeout(resolve, 300));
    const box = window.SnapPartMesh.worldBounds(window.SnapPartApp.getParts()[0]);
    return { height: box.max[1] - box.min[1] };
  });
  expect(result.height).toBeLessThanOrEqual(325);
  expect(result.height).toBeGreaterThan(300);
});

test('a 3MF with a single-quoted unit attribute is converted to millimetres', async ({ page }) => {
  await ready(page);
  const result = await page.evaluate(async () => {
    const fflate = window.fflate;
    const model = `<?xml version="1.0" encoding="UTF-8"?>
<model unit='inch' xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources>
<object id="1" type="model"><mesh><vertices>
<vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="1" y="1" z="0"/><vertex x="0" y="1" z="0"/>
<vertex x="0" y="0" z="1"/><vertex x="1" y="0" z="1"/><vertex x="1" y="1" z="1"/><vertex x="0" y="1" z="1"/>
</vertices><triangles>
<triangle v1="0" v2="1" v3="2"/><triangle v1="0" v2="2" v3="3"/><triangle v1="4" v2="6" v3="5"/><triangle v1="4" v2="7" v3="6"/>
<triangle v1="0" v2="4" v3="5"/><triangle v1="0" v2="5" v3="1"/><triangle v1="3" v2="2" v3="6"/><triangle v1="3" v2="6" v3="7"/>
<triangle v1="1" v2="5" v3="6"/><triangle v1="1" v2="6" v3="2"/><triangle v1="0" v2="3" v3="7"/><triangle v1="0" v2="7" v3="4"/>
</triangles></mesh></object></resources><build><item objectid="1"/></build></model>`;
    const files = {};
    files['[Content_Types].xml'] = fflate.strToU8('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>');
    files['_rels/.rels'] = fflate.strToU8('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>');
    files['3D/3dmodel.model'] = fflate.strToU8(model);
    const parsed = window.SnapPartMesh.parseFile('inch.3mf', fflate.zipSync(files), { w: 300, d: 300, h: 300 });
    return parsed.parts.map((p) => [p.w, p.h, p.d]);
  });
  expect(result).toHaveLength(1);
  for (const value of result[0]) expect(value).toBeCloseTo(25.4, 0);
});

test('adding shapes one after another never puts one exactly on top of another', async ({ page }) => {
  await ready(page);
  await page.getByTestId('tool-add').click();
  for (let i = 0; i < 8; i++) {
    await page.getByTestId('add-shape').click();
    await page.waitForTimeout(120);
  }
  const boxes = await page.evaluate(() => window.SnapPartApp.getParts().map((part) => window.SnapPartMesh.worldBounds(part)));
  expect(boxes).toHaveLength(8);
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      const same = [0, 1, 2].every((k) => Math.abs(a.min[k] - b.min[k]) < 0.01 && Math.abs(a.max[k] - b.max[k]) < 0.01);
      expect(same, 'shapes ' + i + ' and ' + j + ' sit on the same spot').toBe(false);
      const overlap = a.min[0] < b.max[0] && a.max[0] > b.min[0] && a.min[2] < b.max[2] && a.max[2] > b.min[2];
      expect(overlap, 'shapes ' + i + ' and ' + j + ' overlap').toBe(false);
    }
  }
});

test('each part gets its own depth offset so shared faces do not flicker', async ({ page }) => {
  await ready(page);
  await page.evaluate(() => window.SnapPartApp.seedParts([
    { name: 'A', shape: 'box', w: 20, d: 20, h: 10, x: 0, z: 0 },
    { name: 'B', shape: 'box', w: 20, d: 20, h: 10, x: 0, z: 0 },
  ]));
  const offsets = await page.evaluate(() => window.SnapPartApp.partDepthOffsets());
  expect(offsets).toHaveLength(2);
  expect(offsets[1]).toBeLessThan(offsets[0]);
});
