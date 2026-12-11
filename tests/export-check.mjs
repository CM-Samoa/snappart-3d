import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import vm from 'vm';
import Module from 'manifold-3d';

const wasm = await Module({ wasmBinary: fs.readFileSync('node_modules/manifold-3d/manifold.wasm') });
wasm.setup();
globalThis.SnapPartWasm = wasm;
vm.runInThisContext('(function(){\n' + fs.readFileSync('public/vendor/fflate.min.js', 'utf8') + '\n}).call(globalThis);');
vm.runInThisContext('(function(){\n' + fs.readFileSync('public/vendor/snappart-mesh.js', 'utf8') + '\n}).call(globalThis);');
const api = globalThis.SnapPartMesh;

function part(overrides) {
  return Object.assign({
    shape: 'box', w: 40, h: 24, d: 30, x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0,
    features: [], indents: [], pins: [], bevel: null, hollow: null,
  }, overrides);
}

const plate = [
  part({ name: 'Box', x: -50, w: 36, h: 20, d: 28 }),
  part({ name: 'Hollow', x: 50, w: 40, h: 24, d: 30, hollow: { mode: 'hollow', wall: 2.4 } }),
];
function volumeOf(mesh) {
  const p = mesh.positions;
  const idx = mesh.indices;
  let volume = 0;
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
    volume += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]);
    volume += p[a + 1] * (p[b + 2] * p[c] - p[b] * p[c + 2]);
    volume += p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  return Math.abs(volume / 6);
}

const twin = api.buildLocal(part({ w: 40, h: 24, d: 30 }));
const hollow = api.buildLocal(plate[1]);
if (!twin || !hollow) throw new Error('hollow or box did not build: ' + globalThis.SnapPartMeshError);
const solidVolume = volumeOf(twin);
const hollowVolume = volumeOf(hollow);
if (!(hollowVolume < solidVolume * 0.85)) throw new Error('hollow volume did not drop: ' + hollowVolume + ' vs ' + solidVolume);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'snappart-export-'));
const stl = path.join(dir, 'plate.stl');
const mf = path.join(dir, 'plate.3mf');
fs.writeFileSync(stl, api.exportSTL(plate));
fs.writeFileSync(mf, api.export3MF(plate));
const warning = api.takeExportWarning();
if (warning) throw new Error('app-created parts should not need the raw export fallback: ' + warning);
const check = spawnSync('python3', ['tests/validate_export.py', 'stl', stl], { stdio: 'inherit' });
if (check.status !== 0) process.exit(check.status || 1);
const check3 = spawnSync('python3', ['tests/validate_export.py', '3mf', mf], { stdio: 'inherit' });
if (check3.status !== 0) process.exit(check3.status || 1);
const savedZip = globalThis.fflate;
delete globalThis.fflate;
const stored = api.export3MF(plate);
globalThis.fflate = savedZip;
if (!stored || stored[0] !== 0x50 || stored[1] !== 0x4b) throw new Error('3MF fallback zip is not a zip');
const open = part({
  name: 'Open',
  shape: 'mesh',
  w: 10, h: 10, d: 1,
  base: { w: 10, h: 10, d: 1 },
  mesh: { positions: [0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 0, 10, 0, 0, 0, 10, 0], indices: [0, 1, 2, 3, 4, 5] },
});
const raw = api.exportSTL([open]);
const openWarning = api.takeExportWarning();
if (!raw) throw new Error('open mesh export returned nothing');
if (!openWarning || openWarning.indexOf('Open') < 0) throw new Error('open mesh export did not warn: ' + openWarning);
const holed = part({ name: 'Holed', x: 90, z: -30, features: [{ type: 'through', diameter: 6, offsetX: 0, offsetZ: 0 }] });
const halves = api.splitPart(part({ name: 'Cut', x: -90, z: -40 }), { orientation: 'vertical', offset: 4, joint: 'none' });
if (!halves) throw new Error('split failed: ' + globalThis.SnapPartMeshError);
const merged = api.mergeParts([
  part({ name: 'A', x: 0, z: 90, w: 24, h: 16, d: 24 }),
  part({ name: 'B', x: 18, z: 90, w: 24, h: 16, d: 24 }),
]);
if (!merged) throw new Error('merge failed: ' + globalThis.SnapPartMeshError);
const scene = [plate[0], plate[1], holed, halves[0], halves[1], merged];
const sceneStl = path.join(dir, 'scene.stl');
const sceneMf = path.join(dir, 'scene.3mf');
fs.writeFileSync(sceneStl, api.exportSTL(scene));
fs.writeFileSync(sceneMf, api.export3MF(scene));
const sceneWarning = api.takeExportWarning();
if (sceneWarning) throw new Error('modeled parts needed the raw fallback: ' + sceneWarning);
for (const pair of [['stl', sceneStl], ['3mf', sceneMf]]) {
  const result = spawnSync('python3', ['tests/validate_export.py', pair[0], pair[1], '6'], { stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status || 1);
}
console.log('export checks passed');
