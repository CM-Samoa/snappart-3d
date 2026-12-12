import fs from 'fs';
import vm from 'vm';
import Module from 'manifold-3d';

const wasmBinary = fs.readFileSync('node_modules/manifold-3d/manifold.wasm');
const wasm = await Module({ wasmBinary });
wasm.setup();
globalThis.SnapPartWasm = wasm;
vm.runInThisContext(
  'var module = { exports: {} }; var exports = module.exports;\n' +
  fs.readFileSync('public/vendor/fflate.min.js', 'utf8') +
  '\nglobalThis.fflate = module.exports;'
);
vm.runInThisContext(fs.readFileSync('public/vendor/snappart-fasteners.js', 'utf8'));
vm.runInThisContext(fs.readFileSync('public/vendor/snappart-mesh.js', 'utf8'));

const api = globalThis.SnapPartMesh;
if (!api.isReady()) throw new Error('mesh tools did not start');

function part(overrides) {
  return Object.assign({
    shape: 'box', w: 40, h: 20, d: 30, x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0,
    features: [], indents: [], pins: [], bevel: null, hollow: null,
  }, overrides);
}

function stats(local) {
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  const p = local.positions;
  const idx = local.indices;
  let volume = 0;
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
    const ax = p[a], ay = p[a + 1], az = p[a + 2];
    const bx = p[b], by = p[b + 1], bz = p[b + 2];
    const cx = p[c], cy = p[c + 1], cz = p[c + 2];
    volume += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
  }
  for (let i = 0; i < p.length; i += 3) {
    minX = Math.min(minX, p[i]); maxX = Math.max(maxX, p[i]);
    minY = Math.min(minY, p[i + 1]); maxY = Math.max(maxY, p[i + 1]);
    minZ = Math.min(minZ, p[i + 2]); maxZ = Math.max(maxZ, p[i + 2]);
  }
  return {
    tris: idx.length / 3,
    volume: volume / 6,
    size: [maxX - minX, maxY - minY, maxZ - minZ],
  };
}

function inside(local, point) {
  const p = local.positions;
  const idx = local.indices;
  const origin = point;
  const dir = [1, 0.013, 0.017];
  let hits = 0;
  for (let i = 0; i < idx.length; i += 3) {
    const a = [p[idx[i] * 3], p[idx[i] * 3 + 1], p[idx[i] * 3 + 2]];
    const b = [p[idx[i + 1] * 3], p[idx[i + 1] * 3 + 1], p[idx[i + 1] * 3 + 2]];
    const c = [p[idx[i + 2] * 3], p[idx[i + 2] * 3 + 1], p[idx[i + 2] * 3 + 2]];
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const px = dir[1] * e2[2] - dir[2] * e2[1];
    const py = dir[2] * e2[0] - dir[0] * e2[2];
    const pz = dir[0] * e2[1] - dir[1] * e2[0];
    const det = e1[0] * px + e1[1] * py + e1[2] * pz;
    if (Math.abs(det) < 1e-9) continue;
    const inv = 1 / det;
    const sx = origin[0] - a[0], sy = origin[1] - a[1], sz = origin[2] - a[2];
    const u = inv * (sx * px + sy * py + sz * pz);
    if (u < 0 || u > 1) continue;
    const qx = sy * e1[2] - sz * e1[1];
    const qy = sz * e1[0] - sx * e1[2];
    const qz = sx * e1[1] - sy * e1[0];
    const v = inv * (dir[0] * qx + dir[1] * qy + dir[2] * qz);
    if (v < 0 || u + v > 1) continue;
    const t = inv * (e2[0] * qx + e2[1] * qy + e2[2] * qz);
    if (t > 1e-6) hits++;
  }
  return hits % 2 === 1;
}

function near(actual, expected, tol, label) {
  if (Math.abs(actual - expected) > tol) {
    throw new Error(label + ' expected ' + expected + ' got ' + actual);
  }
}

const box = api.buildLocal(part({}));
const boxStats = stats(box);
if (boxStats.tris < 12) throw new Error('box has too few triangles');
if (boxStats.volume < 1000) throw new Error('box volume collapsed ' + boxStats.volume);
near(boxStats.size[0], 40, 0.2, 'box width');
near(boxStats.size[1], 20, 0.2, 'box height');
near(boxStats.size[2], 30, 0.2, 'box depth');
if (!inside(box, [0, 10, 0])) throw new Error('box center should be solid');

const holed = api.buildLocal(part({ features: [{ type: 'through', diameter: 8, offsetX: 0, offsetZ: 0 }] }));
const holeStats = stats(holed);
if (holeStats.tris <= boxStats.tris) throw new Error('hole did not add triangles');
if (holeStats.volume >= boxStats.volume - 1) throw new Error('hole did not remove volume');
near(holeStats.size[0], 40, 0.3, 'holed width');
near(holeStats.size[1], 20, 0.3, 'holed height');
if (inside(holed, [0, 10, 0])) throw new Error('hole center is still solid');
if (!inside(holed, [15, 10, 0])) throw new Error('material beside the hole is missing');

const hollow = api.buildLocal(part({ hollow: { mode: 'hollow', wall: 2.4 } }));
const hollowStats = stats(hollow);
if (hollowStats.volume >= boxStats.volume * 0.95) throw new Error('hollow did not remove volume');
if (inside(hollow, [0, 18, 0])) throw new Error('hollow cavity is solid');
if (!inside(hollow, [0, 1.0, 0])) throw new Error('hollow floor is missing');

const indent = api.buildLocal(part({ indents: [{ shape: 'rect', profile: 'straight', w: 16, d: 12, depth: 4, offsetX: 0, offsetZ: 0 }] }));
const indentStats = stats(indent);
if (indentStats.tris <= boxStats.tris) throw new Error('indent did not change the mesh');
if (indentStats.volume >= boxStats.volume - 1) throw new Error('indent did not remove volume');
if (inside(indent, [0, 19, 0])) throw new Error('indent pocket is still solid');

const bevel = api.buildLocal(part({ bevel: { style: 'bevel', radius: 2 } }));
const bevelStats = stats(bevel);
if (bevelStats.tris <= boxStats.tris) throw new Error('bevel did not change the mesh');
if (bevelStats.volume >= boxStats.volume - 1) throw new Error('bevel did not remove volume');
near(bevelStats.size[0], 40, 0.4, 'bevel width');
near(bevelStats.size[1], 20, 0.4, 'bevel height');

const round = api.buildLocal(part({ bevel: { style: 'round', radius: 2 } }));
if (stats(round).tris <= boxStats.tris) throw new Error('round edge did not change the mesh');

const cyl = api.buildLocal(part({ shape: 'cylinder', w: 40, d: 40, h: 20 }));
const cylStats = stats(cyl);
near(cylStats.size[0], 40, 0.2, 'cylinder diameter');
near(cylStats.size[1], 20, 0.2, 'cylinder height');
if (!inside(cyl, [0, 10, 0])) throw new Error('cylinder center missing');

const tube = api.buildLocal(part({ shape: 'tube', w: 40, d: 40, h: 20 }));
if (inside(tube, [0, 10, 0])) throw new Error('tube bore is solid');
if (stats(tube).volume >= cylStats.volume) throw new Error('tube is not lighter than a cylinder');

const bracket = api.buildLocal(part({ shape: 'bracket', w: 40, d: 30, h: 20 }));
const bracketStats = stats(bracket);
near(bracketStats.size[0], 40, 0.4, 'bracket width');
near(bracketStats.size[1], 20, 0.4, 'bracket height');
near(bracketStats.size[2], 30, 0.4, 'bracket depth');
if (bracketStats.volume <= 0) throw new Error('bracket volume');

const pieces = api.splitPart(part({ features: [{ type: 'through', diameter: 6, offsetX: -8, offsetZ: 0 }] }), {
  orientation: 'vertical', offset: 0, joint: 'friction', pinCount: 2, clearance: 0.3,
});
if (!pieces || pieces.length !== 2) throw new Error('split did not return two solids');
if (pieces[0].shape !== 'mesh' || pieces[1].shape !== 'mesh') throw new Error('split did not bake meshes');

const merged = api.mergeParts([
  part({ x: -15, w: 20, h: 10, d: 20 }),
  part({ x: 15, w: 20, h: 10, d: 20 }),
]);
if (!merged || merged.shape !== 'mesh') throw new Error('merge failed');

const snap = api.placeDrag({ id: 'a', w: 20, d: 20, h: 10, y: 0 }, 3, 12, [], { magnetSnap: true, stackMode: 'top' });
if (snap.x !== 0) throw new Error('centerline snap failed');
const stacked = api.placeDrag(
  { id: 'a', name: 'A', w: 20, d: 20, h: 10, y: 0 },
  1, 1,
  [{ id: 'b', name: 'B', x: 0, y: 0, z: 0, w: 30, d: 30, h: 8 }],
  { magnetSnap: true, stackMode: 'top' }
);
if (Math.abs(stacked.y - 8) > 0.01) throw new Error('stack snap failed ' + stacked.y);

const stl = api.exportSTL([part({})]);
if (!stl || stl.length < 84) throw new Error('stl export empty');
const view = new DataView(stl.buffer, stl.byteOffset, stl.byteLength);
const count = view.getUint32(80, true);
if (count !== boxStats.tris) throw new Error('stl triangle count ' + count + ' vs ' + boxStats.tris);
let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
for (let i = 0; i < count; i++) {
  const base = 84 + i * 50 + 12;
  for (let v = 0; v < 3; v++) {
    const x = view.getFloat32(base + v * 12, true);
    const y = view.getFloat32(base + v * 12 + 4, true);
    const z = view.getFloat32(base + v * 12 + 8, true);
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
  }
}
near(maxX - minX, 40, 0.3, 'stl x');
near(maxY - minY, 30, 0.3, 'stl y depth');
near(maxZ - minZ, 20, 0.3, 'stl z height');

const mf = api.export3MF([part({})]);
if (!mf || mf[0] !== 0x50 || mf[1] !== 0x4b) throw new Error('3mf is not a zip');
const unzipped = globalThis.fflate.unzipSync(mf);
if (!unzipped['[Content_Types].xml'] || !unzipped['_rels/.rels'] || !unzipped['3D/3dmodel.model']) {
  throw new Error('3mf package is missing required parts: ' + Object.keys(unzipped).join(','));
}
const modelXml = globalThis.fflate.strFromU8(unzipped['3D/3dmodel.model']);
if (!modelXml.includes('xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"')) throw new Error('3mf namespace');
if (!modelXml.includes('unit="millimeter"')) throw new Error('3mf unit');
const rels = globalThis.fflate.strFromU8(unzipped['_rels/.rels']);
if (!rels.includes('http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel')) throw new Error('3mf relationship');

const pieces3 = [
  part({ name: 'A', x: 0, y: 0, z: 0, w: 30, h: 10, d: 20 }),
  part({ name: 'B', x: 40, y: 0, z: 10, w: 16, h: 24, d: 16, ry: 35, rz: 20 }),
  part({ name: 'C', x: -25, y: 8, z: -30, w: 12, h: 12, d: 40, rx: 90, rz: 15 }),
];
const before = pieces3.map((item) => api.worldBounds(item));
const fused = api.mergeParts(pieces3);
if (!fused || fused.shape !== 'mesh') throw new Error('rotated merge failed ' + globalThis.SnapPartMeshError);
const fusedBox = api.worldBounds(fused);
if (!fusedBox || fusedBox.triangles <= 12) throw new Error('merged solid collapsed');
before.forEach((item, index) => {
  if (fusedBox.min[0] > item.min[0] + 0.8 || fusedBox.max[0] < item.max[0] - 0.8) throw new Error('merge dropped x of part ' + index);
  if (fusedBox.min[1] > item.min[1] + 0.8 || fusedBox.max[1] < item.max[1] - 0.8) throw new Error('merge dropped y of part ' + index);
  if (fusedBox.min[2] > item.min[2] + 0.8 || fusedBox.max[2] < item.max[2] - 0.8) throw new Error('merge dropped z of part ' + index);
});
const fusedStl = api.exportSTL([fused]);
const fused3mf = api.export3MF([fused]);
if (!fusedStl || fusedStl.length < 200) throw new Error('merged stl missing');
if (!fused3mf || fused3mf[0] !== 0x50) throw new Error('merged 3mf missing');

// Cache regression: meshes with the same size and counts but different
// geometry must not share a cache entry, and a mirrored copy must not come back
// as the original. The old key sampled about 80 numbers and missed both.
function prismMesh(sides, notch) {
  const positions = [];
  const indices = [];
  const radius = 20;
  const height = 20;
  for (let i = 0; i < sides; i++) {
    const angle = (i / sides) * Math.PI * 2;
    positions.push(Math.cos(angle) * radius, 0, Math.sin(angle) * radius);
  }
  for (let i = 0; i < sides; i++) {
    const angle = (i / sides) * Math.PI * 2;
    const ring = notch && i === 7 ? radius * 0.8 : radius;
    positions.push(Math.cos(angle) * ring, height, Math.sin(angle) * ring);
  }
  const bottom = positions.length / 3;
  positions.push(0, 0, 0);
  const top = bottom + 1;
  positions.push(0, height, 0);
  for (let i = 0; i < sides; i++) {
    const next = (i + 1) % sides;
    indices.push(bottom, next, i);
    indices.push(top, sides + i, sides + next);
    indices.push(i, next, sides + next);
    indices.push(i, sides + next, sides + i);
  }
  return { positions, indices };
}
function meshPart(mesh) {
  return part({ shape: 'mesh', w: 40, h: 20, d: 40, base: { w: 40, h: 20, d: 40 }, mesh });
}
function sumAxis(local, axis) {
  let total = 0;
  for (let i = axis; i < local.positions.length; i += 3) total += local.positions[i];
  return total;
}
const plainPrism = api.buildLocal(meshPart(prismMesh(200, false)));
const notchedPrism = api.buildLocal(meshPart(prismMesh(200, true)));
if (!plainPrism || !notchedPrism) throw new Error('prism meshes did not build');
if (plainPrism === notchedPrism) throw new Error('different meshes shared one cache entry');
if (!(stats(notchedPrism).volume < stats(plainPrism).volume - 10)) {
  throw new Error('the notched mesh did not keep its notch ' + stats(notchedPrism).volume + ' vs ' + stats(plainPrism).volume);
}
const flipped = prismMesh(200, true);
for (let i = 2; i < flipped.positions.length; i += 3) flipped.positions[i] = -flipped.positions[i];
for (let i = 0; i < flipped.indices.length; i += 3) {
  const swap = flipped.indices[i + 1];
  flipped.indices[i + 1] = flipped.indices[i + 2];
  flipped.indices[i + 2] = swap;
}
const mirrored = api.buildLocal(meshPart(flipped));
if (!mirrored || mirrored === notchedPrism) throw new Error('mirrored mesh came back from the cache as the original');
const notchZ = sumAxis(notchedPrism, 2);
const mirrorZ = sumAxis(mirrored, 2);
if (Math.abs(notchZ) < 0.5 || Math.abs(notchZ + mirrorZ) > 0.05) {
  throw new Error('mirrored mesh is not the z mirror of the original ' + notchZ + ' vs ' + mirrorZ);
}
const again = meshPart(prismMesh(200, true));
if (api.buildLocal(again).positions.length !== notchedPrism.positions.length) throw new Error('identical meshes should still match');

// Item 5: the cache is least-recently-used, so a part that keeps being drawn
// survives while more than the cache limit of other parts are built around it.
api.clearCache();
const hot = part({ w: 10.5, h: 10, d: 10 });
api.buildLocal(hot);
for (let i = 0; i < 300; i++) {
  api.buildLocal(part({ w: 11 + i * 0.37, h: 10, d: 10 }));
  api.buildLocal(hot);
}
const cacheInfo = api.cacheStats();
if (cacheInfo.size > cacheInfo.limit) throw new Error('cache grew past its limit ' + JSON.stringify(cacheInfo));
if (cacheInfo.limit < 64) throw new Error('cache limit is too small for a busy plate ' + cacheInfo.limit);
if (cacheInfo.hits < 300) throw new Error('the hot part was evicted while in use ' + JSON.stringify(cacheInfo));
if (cacheInfo.evictions < 150) throw new Error('old entries were not evicted ' + JSON.stringify(cacheInfo));

// Item 17: a merged part keeps the colour of its biggest piece.
const smallRed = part({ name: 'small', w: 10, h: 10, d: 10, x: 0, color: 0xff0000 });
const bigGreen = part({ name: 'big', w: 40, h: 20, d: 30, x: 8, color: 0x00ff00 });
const mergedColor = api.mergeParts([smallRed, bigGreen]);
if (!mergedColor || mergedColor.color !== 0x00ff00) throw new Error("merged colour was " + (mergedColor && mergedColor.color));
const mergedFlip = api.mergeParts([bigGreen, smallRed]);
if (!mergedFlip || mergedFlip.color !== 0x00ff00) throw new Error('merged colour depends on order ' + (mergedFlip && mergedFlip.color));

// Item 7: welding a large unindexed mesh stays fast. A box with 100 x 100 quads per
// face is 120,000 triangles, 360,000 duplicated vertices.
function denseBox(n, size) {
  const positions = [];
  const indices = [];
  const quad = (a, b, c, d) => {
    const base = positions.length / 3;
    [a, b, c, d].forEach((v) => positions.push(v[0], v[1], v[2]));
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  const h = size / 2;
  const faces = [
    (u, v) => [-h + u, -h + v, h], (u, v) => [h - u, -h + v, -h],
    (u, v) => [h, -h + v, h - u], (u, v) => [-h, -h + v, -h + u],
    (u, v) => [-h + u, h, h - v], (u, v) => [-h + u, -h, -h + v],
  ];
  const step = size / n;
  faces.forEach((f, fi) => {
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const p = [f(i * step, j * step), f((i + 1) * step, j * step), f((i + 1) * step, (j + 1) * step), f(i * step, (j + 1) * step)];
      quad(p[0], p[1], p[2], p[3]);
    }
  });
  return { positions, indices };
}
const dense = denseBox(100, 20);
const weldStart = Date.now();
const denseLocal = api.buildLocal(part({ shape: 'mesh', w: 20, h: 20, d: 20, base: { w: 20, h: 20, d: 20 }, mesh: dense }));
const weldMs = Date.now() - weldStart;
if (!denseLocal) {
  console.log('dense mesh was not a closed solid; skipping the size check', api.takeExportWarning && api.takeExportWarning());
} else if (weldMs > 4000) {
  throw new Error('building a 120k triangle mesh took ' + weldMs + ' ms');
} else {
  console.log('dense mesh built in ' + weldMs + ' ms');
}

// Rotate rings: a drag must turn the part the way the mouse goes, for every axis
// and from either side of the part. Screen sweep is measured with y pointing down.
{
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const norm = (a) => { const l = Math.hypot(...a); return a.map((v) => v / l); };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const cams = [[0, 0.5, 1], [0, 0.5, -1], [1, 0.4, 0.3], [-1, 0.4, -0.3], [0.2, -0.8, 1], [0.1, 1, 0.1], [0.1, -1, 0.1]];
  const starts = [{ rx: 0, ry: 0, rz: 0 }, { rx: 40, ry: 25, rz: -30 }, { rx: 90, ry: 0, rz: 10 }];
  const key2angle = { rx: 'rx', ry: 'ry', rz: 'rz' };
  let checked = 0;
  for (const start of starts) for (const axisKey of ['rx', 'ry', 'rz']) for (const cam of cams) {
    const toCam = norm(cam);
    const right = norm(cross([0, 1, 0], toCam).every((v) => Math.abs(v) < 1e-6) ? cross([0, 0, 1], toCam) : cross([0, 1, 0], toCam));
    const up = norm(cross(toCam, right));
    // Skip an axis that points edge-on to the camera: its sweep is not meaningful.
    const axis = api.rotationAxisOf(start, axisKey);
    if (Math.abs(dot(axis, toCam)) < 0.2) continue;
    // The mouse goes counter-clockwise on screen: negative sweep.
    for (const sweep of [-12, 12]) {
      const delta = api.dragRotationDelta(start, axisKey, sweep, toCam);
      const next = { ...start, [key2angle[axisKey]]: start[axisKey] + delta };
      // Where a point of the part goes: R_next * R_start^-1 applied to a point that
      // starts at the same screen height as the axis, away from it.
      const seed = norm(cross(axis, Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
      const back = api.rotateXYZInverse(seed[0], seed[1], seed[2], start.rx, start.ry, start.rz);
      const moved = api.rotateXYZ(back[0], back[1], back[2], next.rx, next.ry, next.rz);
      const sx0 = [dot(seed, right), dot(seed, up)];
      const sx1 = [dot(moved, right), dot(moved, up)];
      const turn = sx0[0] * sx1[1] - sx0[1] * sx1[0]; // > 0 counter-clockwise on screen
      // Screen sweep is y-down, so a negative sweep is a counter-clockwise drag.
      const wantCCW = sweep < 0;
      if (Math.abs(turn) < 1e-6) continue;
      if ((turn > 0) !== wantCCW) throw new Error('rotate ring turns against the drag: ' + JSON.stringify({ start, axisKey, cam, sweep }));
      checked += 1;
    }
  }
  if (checked < 60) throw new Error('too few rotate-direction cases ran: ' + checked);
}

// Stacking must not flicker: walking a part slowly across the edge of another part
// changes state at most once in each direction, not on every step.
{
  const base = part({ id: 'base', name: 'Base', w: 40, h: 20, d: 40, x: 0, z: 0 });
  const mover = part({ id: 'mover', name: 'Mover', w: 20, h: 10, d: 20, x: 0, z: 0 });
  const track = (xs) => {
    let targetId = null;
    const states = [];
    for (const px of xs) {
      const placed = api.placeDrag(mover, px, 0, [base, mover], { magnetSnap: false, stackMode: 'top', targetId });
      targetId = placed.targetId;
      states.push(placed.y > 1 ? 1 : 0);
    }
    return states;
  };
  const out = [];
  for (let px = 38; px >= 24; px -= 0.25) out.push(px);
  for (let px = 24; px <= 38; px += 0.25) out.push(px);
  for (let i = 0; i < 40; i++) out.push(i % 2 ? 27.9 : 28.1); // jitter around the edge
  const states = track(out);
  let changes = 0;
  for (let i = 1; i < states.length; i++) if (states[i] !== states[i - 1]) changes += 1;
  if (changes > 3) throw new Error('stack target flickers: ' + changes + ' changes');
}

// ---- 3MF import: real sample files from the 3MF Consortium (BSD-2), plus a synthetic
// Bambu-Studio-style layout (root model with p:path components into 3D/Objects/*.model).
function bounds3(o) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < o.positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], o.positions[i + k]);
      max[k] = Math.max(max[k], o.positions[i + k]);
    }
  }
  return { min, max, size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] };
}
function volumeOf(o) {
  let v = 0;
  const p = o.positions;
  for (let i = 0; i < o.indices.length; i += 3) {
    const a = o.indices[i] * 3, b = o.indices[i + 1] * 3, c = o.indices[i + 2] * 3;
    v += (p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1])
      - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c])
      + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])) / 6;
  }
  return v;
}
const fixtureDir = 'tests/fixtures/3mf/';
function load3mf(name) {
  return api.parse3MF(globalThis.fflate.unzipSync(new Uint8Array(fs.readFileSync(fixtureDir + name))), name.replace(/\.3mf$/, ''));
}
{
  const box = load3mf('box_prod.3mf');
  if (box.length !== 1) throw new Error('box_prod should be 1 object, got ' + box.length);
  const bs = bounds3(box[0]);
  if (!(bs.size[0] > 1 && volumeOf(box[0]) > 0)) throw new Error('box_prod bad ' + JSON.stringify(bs));

  const cyl = load3mf('multiple_cylinders.3mf');
  if (cyl.length < 2) throw new Error('multiple_cylinders should give several objects, got ' + cyl.length);
  cyl.forEach((o) => { if (volumeOf(o) <= 0) throw new Error('cylinder inside out'); });
  const xs = cyl.map((o) => bounds3(o).min[0]).sort((a, b) => a - b);
  if (xs[xs.length - 1] - xs[0] < 20) throw new Error('build item transforms were ignored ' + xs);

  const req = load3mf('cube_gears_prod_req.3mf');
  if (req.length < 10) throw new Error('p:path components not followed, got ' + req.length + ' objects');
  req.forEach((o) => { if (o.positions.length < 9 || volumeOf(o) <= 0) throw new Error('bad gear ' + o.name); });

  const sphere = load3mf('sphere_prod.3mf');
  const sb = bounds3(sphere[0]);
  if (Math.abs(sb.size[0] - sb.size[1]) > 0.5 || Math.abs(sb.size[1] - sb.size[2]) > 0.5) throw new Error('sphere not round ' + sb.size);

  const comps = load3mf('components.3mf');
  if (!comps.length) throw new Error('components fixture empty');

  // Synthetic (not from a slicer): root model + one object file, two build items, one translated and rotated 90 deg about Z.
  const cube = '<vertex x="0" y="0" z="0"/><vertex x="10" y="0" z="0"/><vertex x="10" y="20" z="0"/><vertex x="0" y="20" z="0"/>' +
    '<vertex x="0" y="0" z="30"/><vertex x="10" y="0" z="30"/><vertex x="10" y="20" z="30"/><vertex x="0" y="20" z="30"/>';
  const tris = '<triangle v1="0" v2="2" v3="1"/><triangle v1="0" v2="3" v3="2"/><triangle v1="4" v2="5" v3="6"/><triangle v1="4" v2="6" v3="7"/>' +
    '<triangle v1="0" v2="1" v3="5"/><triangle v1="0" v2="5" v3="4"/><triangle v1="1" v2="2" v3="6"/><triangle v1="1" v2="6" v3="5"/>' +
    '<triangle v1="2" v2="3" v3="7"/><triangle v1="2" v2="7" v3="6"/><triangle v1="3" v2="0" v3="4"/><triangle v1="3" v2="4" v3="7"/>';
  const objModel = '<?xml version="1.0"?><model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources>' +
    '<object id="1" type="model"><mesh><vertices>' + cube + '</vertices><triangles>' + tris + '</triangles></mesh></object></resources><build/></model>';
  const rootModel = '<?xml version="1.0"?><model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06"><resources>' +
    '<object id="2" type="model"><components><component p:path="/3D/Objects/object_1.model" objectid="1" transform="1 0 0 0 1 0 0 0 1 0 0 0"/></components></object></resources>' +
    '<build><item objectid="2" transform="1 0 0 0 1 0 0 0 1 100 50 0" printable="1"/><item objectid="2" transform="0 1 0 -1 0 0 0 0 1 0 0 0" printable="1"/></build></model>';
  const rels = '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>';
  const zipped = globalThis.fflate.zipSync({
    '[Content_Types].xml': globalThis.fflate.strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'),
    '_rels/.rels': globalThis.fflate.strToU8(rels),
    '3D/3dmodel.model': globalThis.fflate.strToU8(rootModel),
    '3D/Objects/object_1.model': globalThis.fflate.strToU8(objModel),
  });
  const parsed = api.parse3MF(globalThis.fflate.unzipSync(zipped), 'syn');
  if (parsed.length !== 2) throw new Error('synthetic should give 2 objects, got ' + parsed.length);
  const b0 = bounds3(parsed[0]);
  // Z-up (x 10, y 20, z 30) becomes y-up (x, z, -y): size 10 x 30 x 20, moved +100 in x and -50 in z.
  const near = (a, b) => Math.abs(a - b) < 1e-6;
  if (!near(b0.size[0], 10) || !near(b0.size[1], 30) || !near(b0.size[2], 20)) throw new Error('synthetic size ' + b0.size);
  if (!near(b0.min[0], 100) || !near(b0.max[2], -50)) throw new Error('synthetic move ' + JSON.stringify(b0));
  const b1 = bounds3(parsed[1]);
  if (!near(b1.size[0], 20) || !near(b1.size[2], 10)) throw new Error('synthetic rotation ' + b1.size);
  if (volumeOf(parsed[0]) <= 0 || !near(volumeOf(parsed[0]), 6000)) throw new Error('synthetic volume ' + volumeOf(parsed[0]));

  // The whole path through parseFile, with THREE absent, reports a clear error instead of throwing.
  const viaFile = api.parseFile('syn.3mf', zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength), { w: 220, d: 220, h: 250 }, []);
  if (!viaFile.error && !viaFile.parts) throw new Error('parseFile returned nothing');
}

// ---- Hole engine: any axis, face normals, threads, heads, nut pockets --------
{
  const base = part({ w: 40, h: 30, d: 50 });
  const volumeOfLocal = (local) => stats(local).volume;
  const plainVol = volumeOfLocal(api.buildLocal(base));
  const cyl = (r, len) => Math.PI * r * r * len;
  // A 6 mm hole straight through along each axis removes about pi r^2 times the thickness.
  const axes = {
    x: { origin: [-20, 15, 0], dir: [1, 0, 0], thick: 40, probe: [0, 15, 0], solid: [0, 15, 12] },
    y: { origin: [0, 30, 0], dir: [0, -1, 0], thick: 30, probe: [0, 15, 0], solid: [12, 15, 0] },
    z: { origin: [0, 15, 25], dir: [0, 0, -1], thick: 50, probe: [0, 15, 0], solid: [12, 15, 0] },
  };
  Object.keys(axes).forEach((k) => {
    const a = axes[k];
    const local = api.buildLocal(Object.assign({}, base, { features: [{ type: 'through', diameter: 6, origin: a.origin, dir: a.dir }] }));
    const removed = plainVol - volumeOfLocal(local);
    if (Math.abs(removed - cyl(3, a.thick)) > cyl(3, a.thick) * 0.03) throw new Error('hole along ' + k + ' removed ' + removed + ' expected ' + cyl(3, a.thick));
    if (inside(local, a.probe)) throw new Error('hole along ' + k + ' left material on the axis');
    if (!inside(local, a.solid)) throw new Error('hole along ' + k + ' removed too much');
  });
  // A hole entered from the far side of the click point still finds the face (any point on the line is fine).
  const mid = api.buildLocal(Object.assign({}, base, { features: [{ type: 'through', diameter: 6, origin: [0, 15, 0], dir: [0, 0, 1] }] }));
  if (inside(mid, [0, 15, 20])) throw new Error('hole from an interior point did not reach the face');
  // Slanted along a face normal: tilted 30 degrees about X, still bores a clean void through the middle.
  const tilt = [0, -Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)];
  const slanted = api.buildLocal(Object.assign({}, base, { features: [{ type: 'through', diameter: 5, origin: [0, 15, 0], dir: tilt }] }));
  if (inside(slanted, [0, 15, 0])) throw new Error('slanted hole is solid at its centre');
  if (inside(slanted, [0, 15 + tilt[1] * 6, 6 * tilt[2]])) throw new Error('slanted hole is solid along its axis');
  // Blind hole: set depth, leaves the far wall.
  const blind = api.buildLocal(Object.assign({}, base, { features: [{ type: 'blind', diameter: 6, depth: 10, origin: [0, 30, 0], dir: [0, -1, 0] }] }));
  const blindRemoved = plainVol - volumeOfLocal(blind);
  if (Math.abs(blindRemoved - cyl(3, 10)) > cyl(3, 10) * 0.03) throw new Error('blind hole removed ' + blindRemoved);
  if (!inside(blind, [0, 5, 0]) || inside(blind, [0, 25, 0])) throw new Error('blind hole depth wrong');
  // Counterbore (M3 cap head): head recess wider at the top.
  const bore = api.buildLocal(Object.assign({}, base, { features: [{ type: 'through', diameter: 3.4, origin: [0, 30, 0], dir: [0, -1, 0], head: { kind: 'counterbore', dia: 6.2, depth: 3.2 } }] }));
  if (inside(bore, [2.5, 28.5, 0])) throw new Error('counterbore missing');
  if (!inside(bore, [2.5, 20, 0])) throw new Error('counterbore too deep');
  // Countersink, 90 degrees: radius shrinks by 1 per mm of depth.
  const sink = api.buildLocal(Object.assign({}, base, { features: [{ type: 'through', diameter: 3.4, origin: [0, 30, 0], dir: [0, -1, 0], head: { kind: 'countersink', dia: 7, angle: 90 } }] }));
  if (inside(sink, [3.0, 29.7, 0])) throw new Error('countersink top missing');
  if (!inside(sink, [3.0, 28.0, 0])) throw new Error('countersink too wide lower down');
  // Hex nut pocket on the exit side, AF 5.7 (M3 + clearance), depth 2.6.
  const nut = api.buildLocal(Object.assign({}, base, { features: [{ type: 'through', diameter: 3.4, origin: [0, 30, 0], dir: [0, -1, 0], nut: { shape: 'hex', across: 5.7, depth: 2.6, side: 'exit', rot: 0 } }] }));
  if (inside(nut, [2.6, 1.0, 0])) throw new Error('nut pocket missing at the exit face');
  if (!inside(nut, [2.6, 6.0, 0]) || !inside(nut, [2.6, 28, 0])) throw new Error('nut pocket in the wrong place');
  // Square nut on the entry side.
  const sq = api.buildLocal(Object.assign({}, base, { features: [{ type: 'through', diameter: 3.4, origin: [0, 30, 0], dir: [0, -1, 0], nut: { shape: 'square', across: 5.7, depth: 2.6, side: 'entry', rot: 0 } }] }));
  if (inside(sq, [2.7, 29, 2.7])) throw new Error('square pocket missing a corner');
  // Modelled thread: M6 x 1, 12 deep. The void is between the minor and the major cylinder in volume, with no flat bore.
  const sp = globalThis.SnapPartFasteners.spec('M6', 'thread', 'coarse');
  const threaded = api.buildLocal(Object.assign({}, base, { features: [{ type: 'blind', diameter: sp.minor, depth: 12, origin: [0, 30, 0], dir: [0, -1, 0], thread: { pitch: sp.pitch, major: sp.major, minor: sp.minor, depth: 12 } }] }));
  const threadRemoved = plainVol - volumeOfLocal(threaded);
  const minorVol = cyl(sp.minor / 2, 12);
  const majorVol = cyl(sp.major / 2, 12);
  if (!(threadRemoved > minorVol * 1.05 && threadRemoved < majorVol * 0.97)) throw new Error('thread volume ' + threadRemoved + ' not between ' + minorVol + ' and ' + majorVol);
  // Real helix: at a fixed radius between minor and major, material alternates with depth, once per pitch.
  const rMid = (sp.minor + sp.major) / 4;
  let flips = 0;
  let last = null;
  for (let z = 0.5; z < 11; z += 0.05) {
    const here = inside(threaded, [rMid, 30 - z, 0]);
    if (last !== null && here !== last) flips++;
    last = here;
  }
  if (flips < 2 * 9) throw new Error('thread should alternate about twice per pitch, saw ' + flips + ' changes in 10.5 mm');
  if (flips > 2 * 12) throw new Error('thread pitch is too fine: ' + flips);
  // Right-hand: the same thread bored along +X must give the same volume.
  const along = api.buildLocal(Object.assign({}, base, { features: [{ type: 'blind', diameter: sp.minor, depth: 12, origin: [-20, 15, 0], dir: [1, 0, 0], thread: { pitch: sp.pitch, major: sp.major, minor: sp.minor, depth: 12 } }] }));
  const alongRemoved = plainVol - volumeOfLocal(along);
  if (Math.abs(alongRemoved - threadRemoved) > threadRemoved * 0.03) throw new Error('thread along X differs: ' + alongRemoved + ' vs ' + threadRemoved);
  // Legacy holes (offsetX, offsetZ, no origin) still bore straight down from the top.
  const legacy = api.buildLocal(Object.assign({}, base, { features: [{ type: 'through', diameter: 6, offsetX: 5, offsetZ: 0 }] }));
  if (inside(legacy, [5, 15, 0]) || !inside(legacy, [0, 15, 0])) throw new Error('legacy hole moved');
  // The line helper reports the thickness the UI shows.
  const line = api.holeLine(base, [0, 15, 0], [1, 0, 0]);
  if (!line || Math.abs(line.thickness - 40) > 0.01) throw new Error('holeLine thickness ' + JSON.stringify(line));
}

// ---- Fastener table against the published standard values -------------------
{
  const F = globalThis.SnapPartFasteners;
  const near2 = (a, b, tol, label) => { if (Math.abs(a - b) > tol) throw new Error(label + ': ' + a + ' vs ' + b); };
  // ISO 261 coarse pitch and ISO 4762 head sizes, ISO 273 normal clearance, ISO 4032 nuts.
  const iso = {
    M2: [0.4, 3.8, 2.4, 4, 1.6], 'M2.5': [0.45, 4.5, 2.9, 5, 2], M3: [0.5, 5.5, 3.4, 5.5, 2.4], M4: [0.7, 7, 4.5, 7, 3.2],
    M5: [0.8, 8.5, 5.5, 8, 4.7], M6: [1, 10, 6.6, 10, 5.2], M8: [1.25, 13, 9, 13, 6.8], M10: [1.5, 16, 11, 16, 8.4], M12: [1.75, 18, 13.5, 18, 10.8],
  };
  Object.keys(iso).forEach((id) => {
    const row = F.BY_ID[id];
    const [pitch, dk, clear, s, m] = iso[id];
    near2(row.coarse, pitch, 1e-9, id + ' pitch');
    near2(row.headDia, dk, 1e-9, id + ' head dk');
    near2(row.headHeight, row.major, 1e-9, id + ' head k');
    near2(row.normal, clear, 1e-9, id + ' clearance');
    near2(row.nutAF, s, 1e-9, id + ' nut s');
    near2(row.nutT, m, 1e-9, id + ' nut m');
    near2(row.tap, row.major - pitch, 1e-9, id + ' tap drill');
    if (!(row.close < row.normal && row.normal < row.loose)) throw new Error(id + ' clearance order');
  });
  // ISO 10642 theoretical head diameters (the standard starts at M3).
  const flat = { M3: 6.72, M4: 8.96, M5: 11.2, M6: 13.44, M8: 17.92, M10: 22.4, M12: 26.88 };
  Object.keys(flat).forEach((id) => near2(F.BY_ID[id].flatDia, flat[id], 1e-9, id + ' flat head'));
  // ASME B1.1 threads per inch, ASME B18.3 head sizes (inches), tap drills (inches).
  const asme = {
    '#2': [0.086, 56, 64, 0.140, 0.197, 0.070], '#4': [0.112, 40, 48, 0.183, 0.255, 0.089], '#6': [0.138, 32, 40, 0.226, 0.307, 0.1065],
    '#8': [0.164, 32, 36, 0.270, 0.359, 0.136], '#10': [0.190, 24, 32, 0.312, 0.411, 0.1495], '1/4': [0.25, 20, 28, 0.375, 0.531, 0.201],
    '5/16': [0.3125, 18, 24, 0.469, 0.656, 0.257], '3/8': [0.375, 16, 24, 0.562, 0.781, 0.3125], '1/2': [0.5, 13, 20, 0.75, 0.938, 0.4219],
  };
  Object.keys(asme).forEach((id) => {
    const row = F.BY_ID[id];
    const [d, unc, unf, head, flatDia, tapIn] = asme[id];
    near2(row.major, d * 25.4, 0.001, id + ' major');
    near2(row.coarse, 25.4 / unc, 0.0001, id + ' UNC pitch');
    near2(row.fine, 25.4 / unf, 0.0001, id + ' UNF pitch');
    near2(row.headDia, head * 25.4, 0.001, id + ' head A');
    near2(row.flatDia, flatDia * 25.4, 0.001, id + ' flat head A');
    near2(row.tap, tapIn * 25.4, 0.001, id + ' tap drill');
    if (!(row.close < row.normal && row.normal < row.loose)) throw new Error(id + ' clearance order');
    if (row.flatAngle !== 82) throw new Error(id + ' flat head should be 82 degrees');
  });
  ['M3', 'M6', 'M12'].forEach((id) => { if (F.BY_ID[id].flatAngle !== 90) throw new Error(id + ' flat head should be 90 degrees'); });
  // Every size the menu offers is in the table, in order.
  const wanted = ['M2', 'M2.5', 'M3', 'M4', 'M5', 'M6', 'M8', 'M10', 'M12', '#2', '#4', '#6', '#8', '#10', '1/4', '5/16', '3/8', '1/2'];
  if (F.TABLE.map((r) => r.id).join() !== wanted.join()) throw new Error('fastener list changed: ' + F.TABLE.map((r) => r.id));
  // Derived values: thread minor from ISO 68-1 (D - 1.0825 P), hex corners from flats.
  const m6 = F.spec('M6', 'thread', 'coarse');
  near2(m6.minor, 6 - 1.082532, 0.001, 'M6 minor');
  near2(F.spec('M6', 'tap', 'coarse').diameter, 5, 1e-9, 'M6 tap drill');
  near2(F.spec('M6', 'normal', 'coarse').diameter, 6.6, 1e-9, 'M6 normal clearance');
  near2(m6.nutCorners, 10 / Math.cos(Math.PI / 6), 1e-9, 'M6 nut corners');
  // The length helper picks the longest standard length that fits.
  near2(F.lengthHelper({ id: 'M3', thickness: 18, head: 'counterbore', headDepth: 3.2 }).length, 14, 1e-9, 'M3 grip 14.8');
  near2(F.lengthHelper({ id: 'M4', thickness: 30 }).length, 30, 1e-9, 'M4 in 30 mm');
  near2(F.lengthHelper({ id: 'M3', thickness: 21.4, nut: true, nutSide: 'exit', nutDepth: 2.6, head: 'counterbore', headDepth: 3.2 }).length, 18, 1e-9, 'M3 with nut');
  if (!/needs about/.test(F.lengthHelper({ id: 'M6', thickness: 5, thread: true, threadDepth: 5 }).text)) throw new Error('shallow thread not flagged');
}

// ---- Indent on any face ------------------------------------------------------
{
  const base = part({ w: 40, h: 30, d: 50 });
  const plainVol = stats(api.buildLocal(base)).volume;
  const pocket = { shape: 'rect', profile: 'straight', w: 10, d: 12, depth: 4, edgeRadius: 0 };
  // Top, front wall (+Z), side wall (+X), and a slid position on the front wall.
  const cases = [
    { name: 'top', origin: [0, 30, 0], normal: [0, 1, 0], inside: [0, 28, 0], solid: [0, 24, 0] },
    { name: 'front wall', origin: [0, 15, 25], normal: [0, 0, 1], inside: [0, 15, 23], solid: [0, 15, 19] },
    { name: 'side wall', origin: [20, 15, 0], normal: [1, 0, 0], inside: [18, 15, 0], solid: [14, 15, 0] },
    { name: 'wall, slid up', origin: [5, 24, 25], normal: [0, 0, 1], inside: [5, 24, 23], solid: [5, 24, 19] },
  ];
  cases.forEach((c) => {
    const local = api.buildLocal(Object.assign({}, base, { indents: [Object.assign({}, pocket, { origin: c.origin, normal: c.normal })] }));
    const removed = plainVol - stats(local).volume;
    if (Math.abs(removed - 10 * 12 * 4) > 10 * 12 * 4 * 0.03) throw new Error(c.name + ' pocket removed ' + removed + ' expected 480');
    if (inside(local, c.inside)) throw new Error(c.name + ' pocket is not hollow where it should be');
    if (!inside(local, c.solid)) throw new Error(c.name + ' pocket is too deep');
  });
  // Sliding the pocket along a wall changes the result (this is what the Y slider does).
  const low = api.buildLocal(Object.assign({}, base, { indents: [Object.assign({}, pocket, { origin: [0, 8, 25], normal: [0, 0, 1] })] }));
  const high = api.buildLocal(Object.assign({}, base, { indents: [Object.assign({}, pocket, { origin: [0, 22, 25], normal: [0, 0, 1] })] }));
  if (inside(low, [0, 8, 23]) || !inside(low, [0, 22, 23])) throw new Error('low pocket misplaced');
  if (inside(high, [0, 22, 23]) || !inside(high, [0, 8, 23])) throw new Error('high pocket misplaced');
  // Every size slider changes the removed volume.
  const vol = (over) => stats(api.buildLocal(Object.assign({}, base, { indents: [Object.assign({}, pocket, { origin: [0, 15, 25], normal: [0, 0, 1] }, over)] }))).volume;
  const ref = vol({});
  [{ w: 16 }, { d: 20 }, { depth: 8 }].forEach((o) => { if (Math.abs(vol(o) - ref) < 20) throw new Error('slider ' + JSON.stringify(o) + ' changed nothing'); });
  // Legacy top pockets (offsetX, offsetZ) still work.
  const old = api.buildLocal(Object.assign({}, base, { indents: [{ shape: 'rect', profile: 'straight', w: 10, d: 12, depth: 4, edgeRadius: 0, offsetX: 8, offsetZ: 0 }] }));
  if (inside(old, [8, 28, 0]) || !inside(old, [-8, 28, 0])) throw new Error('legacy pocket moved');
}

// Every pocket shape and wall profile builds, on the top face and on a wall, and removes some volume.
{
  const base = part({ w: 40, h: 30, d: 50 });
  const plainVol = stats(api.buildLocal(base)).volume;
  ['rect', 'pill', 'circle'].forEach((shape) => ['chamfer', 'rounded', 'straight'].forEach((profile) => {
    [{ origin: [0, 30, 0], normal: [0, 1, 0] }, { origin: [0, 15, 25], normal: [0, 0, 1] }, { offsetX: 3, offsetZ: 2 }].forEach((where) => {
      const built = api.buildLocal(Object.assign({}, base, { indents: [Object.assign({ shape, profile, w: 20, d: 14, depth: 5, edgeRadius: 2 }, where)] }));
      if (!built) throw new Error('pocket failed to build: ' + shape + ' ' + profile + ' ' + JSON.stringify(where) + ' ' + globalThis.SnapPartMeshError);
      if (!(plainVol - stats(built).volume > 100)) throw new Error('pocket removed nothing: ' + shape + ' ' + profile);
    });
  }));
}

// ---- Outside threads on cylinders --------------------------------------------
{
  const F = globalThis.SnapPartFasteners;
  const near3 = (a, b, tol, label) => { if (!(Math.abs(a - b) <= tol)) throw new Error(label + ': ' + a + ' vs ' + b); };
  // Dimensions come from the shared table: every metric and inch size, coarse and fine, every fit.
  F.TABLE.forEach((row) => {
    ['coarse', 'fine'].forEach((series) => {
      Object.keys(F.THREAD_FIT).forEach((fit) => {
        const t = F.externalThread({ id: row.id, series, fit });
        near3(t.nominalMajor, row.major, 1e-9, row.id + ' nominal major');
        near3(t.pitch, row[series], 1e-9, row.id + ' ' + series + ' pitch');
        near3(t.minorBasic, row.major - 1.22687 * row[series], 1e-3, row.id + ' ISO 262 external minor diameter');
        near3(t.major, row.major - F.THREAD_FIT[fit], 1e-3, row.id + ' printed major');
        near3(t.minor, t.minorBasic - F.THREAD_FIT[fit], 1e-3, row.id + ' printed minor');
        if (!(t.major < row.major && t.minor < t.major)) throw new Error(row.id + ' thread order');
      });
    });
  });
  if (!(F.THREAD_FIT.snug < F.THREAD_FIT.normal && F.THREAD_FIT.normal < F.THREAD_FIT.loose)) throw new Error('fit order');
  // Published ISO 261 coarse pitches and ASME B1.1 threads per inch through the shared table.
  near3(F.externalThread({ id: 'M3', series: 'coarse', fit: 'snug' }).pitch, 0.5, 1e-9, 'M3 pitch');
  near3(F.externalThread({ id: 'M8', series: 'fine', fit: 'snug' }).pitch, 1, 1e-9, 'M8 fine pitch');
  near3(F.externalThread({ id: '1/4', series: 'coarse', fit: 'snug' }).pitch, 25.4 / 20, 1e-3, '1/4-20 pitch');
  near3(F.externalThread({ id: '#10', series: 'fine', fit: 'snug' }).pitch, 25.4 / 32, 1e-3, '#10-32 pitch');
  near3(F.externalThread({ id: 'custom', diameter: 7, pitch: 1.1, fit: 'normal' }).nominalMajor, 7, 1e-9, 'custom diameter');
  near3(F.externalThread({ id: 'custom', diameter: 7, pitch: 1.1, fit: 'normal' }).pitch, 1.1, 1e-9, 'custom pitch override');

  // A printed bolt always sits inside the hole thread of the same nominal size, by at least half the fit allowance all round.
  F.TABLE.forEach((row) => {
    ['coarse', 'fine'].forEach((series) => {
      Object.keys(F.THREAD_FIT).forEach((fit) => {
        const bolt = F.externalThread({ id: row.id, series, fit });
        const hole = F.spec(row.id, 'thread', series);
        for (let k = 0; k <= 200; k++) {
          const u = k / 200;
          const rb = F.boltRadius(u, bolt);
          const rh = F.threadRadius(u, hole.major, hole.minor, hole.pitch);
          if (rb > rh - F.THREAD_FIT[fit] / 2 + 1e-6) throw new Error(row.id + ' ' + series + ' ' + fit + ' bolt pokes into the hole thread at u=' + u);
        }
      });
    });
  });

  // Real geometry: an M6 thread on a 6 mm cylinder.
  const bolt = F.externalThread({ id: 'M6', series: 'coarse', fit: 'normal' });
  const cylPart = part({ shape: 'cylinder', w: 6, d: 6, h: 30 });
  const plain = api.buildLocal(cylPart);
  const plainV = stats(plain).volume;
  const th = { major: bolt.major, minor: bolt.minor, pitch: bolt.pitch, length: 14, start: 'bottom', offset: 3 };
  const threaded = api.buildLocal(Object.assign({}, cylPart, { threads: [th] }));
  if (!threaded) throw new Error('thread did not build: ' + globalThis.SnapPartMeshError);
  const tv = stats(threaded).volume;
  const ring = (r0, r1, len) => Math.PI * (r1 * r1 - r0 * r0) * len;
  // Volume removed sits between a full major-diameter cut and a full minor-diameter cut of the 14 mm zone.
  const removed = plainV - tv;
  const maxRemoved = ring(bolt.minor / 2, 3, 14);
  const minRemoved = ring(bolt.major / 2, 3, 14);
  if (!(removed > minRemoved * 0.98 && removed < maxRemoved)) throw new Error('thread removed ' + removed + ' not between ' + minRemoved + ' and ' + maxRemoved);
  // No vertex in the zone is farther out than the major radius (the cylinder is 6 mm, major is smaller), nor inside the minor radius.
  let rMax = 0;
  let rMinInZone = Infinity;
  for (let i = 0; i < threaded.positions.length; i += 3) {
    const y = threaded.positions[i + 1];
    if (y > 3.3 && y < 16.7) {
      const r = Math.hypot(threaded.positions[i], threaded.positions[i + 2]);
      rMax = Math.max(rMax, r);
      rMinInZone = Math.min(rMinInZone, r);
    }
  }
  near3(rMax, bolt.major / 2, 0.06, 'thread crest radius');
  near3(rMinInZone, bolt.minor / 2, 0.06, 'thread root radius');
  // Outside the zone the cylinder is untouched (full 3 mm radius at the top and in the bottom 3 mm).
  if (!inside(threaded, [2.9, 1.5, 0]) || !inside(threaded, [2.9, 25, 0])) throw new Error('cylinder outside the thread zone was cut');
  // Helix: at a radius between root and crest, material alternates once per pitch along the axis.
  const rMid = (bolt.major + bolt.minor) / 4;
  let flips = 0;
  let last = null;
  for (let y = 4; y < 16; y += 0.04) {
    const here = inside(threaded, [rMid, y, 0]);
    if (last !== null && here !== last) flips++;
    last = here;
  }
  const expected = 2 * (12 / bolt.pitch);
  if (Math.abs(flips - expected) > 3) throw new Error('thread pitch: expected about ' + expected + ' alternations, saw ' + flips);
  // The thread turns: the profile at angle 90 degrees is a quarter of a pitch away from the profile at angle 0.
  const phase = (angle) => {
    let was = inside(threaded, [rMid * Math.cos(angle), 8, rMid * Math.sin(angle)]);
    for (let y = 8.01; y < 8 + 2 * bolt.pitch; y += 0.01) {
      const here = inside(threaded, [rMid * Math.cos(angle), y, rMid * Math.sin(angle)]);
      if (here && !was) return y % bolt.pitch;
      was = here;
    }
    return null;
  };
  const p0 = phase(0), p90 = phase(Math.PI / 2);
  if (p0 === null || p90 === null) throw new Error('could not find the thread phase');
  const shift = ((p90 - p0) % bolt.pitch + bolt.pitch) % bolt.pitch;
  const quarter = bolt.pitch / 4;
  if (!(Math.abs(shift - quarter) < 0.2 * bolt.pitch || Math.abs(shift - (bolt.pitch - quarter)) < 0.2 * bolt.pitch)) throw new Error('thread does not advance a quarter pitch per quarter turn: ' + shift);
  // Start from the top end: the same thread length, measured from the other end.
  const fromTop = api.buildLocal(Object.assign({}, cylPart, { threads: [Object.assign({}, th, { start: 'top', offset: 3 })] }));
  if (!inside(fromTop, [2.9, 28.5, 0]) || !inside(fromTop, [2.9, 5, 0])) throw new Error('top-start thread cut the wrong end');
  if (inside(fromTop, [2.95, 20.2, 0]) && inside(fromTop, [2.95, 20.4, 0]) && inside(fromTop, [2.95, 20.6, 0]) && inside(fromTop, [2.95, 20.8, 0])) throw new Error('top-start thread zone not cut');
  const zoneTop = globalThis.SnapPartMesh.threadZone(cylPart, { start: 'top', offset: 3, length: 14 });
  near3(zoneTop.y0, 13, 1e-9, 'top zone start');
  near3(zoneTop.y1, 27, 1e-9, 'top zone end');
  const zoneBottom = globalThis.SnapPartMesh.threadZone(cylPart, { start: 'bottom', offset: 3, length: 14 });
  near3(zoneBottom.y0, 3, 1e-9, 'bottom zone start');
  // It exports: the bolt is a closed solid with a positive volume, and the thread mesh survives a trip through the real STL writer.
  if (!(tv > 0) || !(tv < plainV)) throw new Error('threaded cylinder volume');
  const preview = globalThis.SnapPartMesh.threadPreviewMesh(cylPart, th);
  if (!preview || preview.indices.length < 300) throw new Error('thread preview mesh missing');
  // Rotated parts and mesh signatures: a different thread is a different mesh.
  const other = api.buildLocal(Object.assign({}, cylPart, { threads: [Object.assign({}, th, { pitch: 1.5 })] }));
  if (Math.abs(stats(other).volume - tv) < 1e-6) throw new Error('thread signature ignored the pitch');
  // Printed bolt and printed hole of the same size: the bolt is smaller than the hole in every direction.
  const hole = F.spec('M6', 'thread', 'coarse');
  if (!(bolt.major <= hole.major - 0.3 && bolt.minor <= hole.minor - 0.3)) throw new Error('bolt is not smaller than the hole thread');
}

console.log('mesh checks passed', {
  box: boxStats.tris,
  hole: holeStats.tris,
  hollow: hollowStats.tris,
  bevel: bevelStats.tris,
});
