/* SnapPart 3D mesh import, solids, and export. Copyright 2026 CM Polvado. Apache-2.0. */
(function (root) {
  'use strict';

  const UNIT_TO_MM = {
    micron: 0.001,
    millimeter: 1,
    centimeter: 10,
    inch: 25.4,
    foot: 304.8,
    meter: 1000,
  };

  const cache = new Map();

  function wasmApi() {
    return root.SnapPartWasm || null;
  }

  function isReady() {
    return !!wasmApi();
  }

  function bucket() {
    const items = [];
    return {
      keep(value) {
        if (value) items.push(value);
        return value;
      },
      free() {
        for (let i = items.length - 1; i >= 0; i--) {
          try { items[i].delete(); } catch (err) { /* already released */ }
        }
        items.length = 0;
      },
    };
  }

  function rotateXYZ(x, y, z, rxDeg, ryDeg, rzDeg) {
    const rx = (rxDeg || 0) * Math.PI / 180;
    const ry = (ryDeg || 0) * Math.PI / 180;
    const rz = (rzDeg || 0) * Math.PI / 180;
    const a = Math.cos(rx);
    const b = Math.sin(rx);
    const c = Math.cos(ry);
    const d = Math.sin(ry);
    const e = Math.cos(rz);
    const f = Math.sin(rz);
    const ae = a * e;
    const af = a * f;
    const be = b * e;
    const bf = b * f;
    const m00 = c * e;
    const m01 = -c * f;
    const m02 = d;
    const m10 = af + be * d;
    const m11 = ae - bf * d;
    const m12 = -b * c;
    const m20 = bf - ae * d;
    const m21 = be + af * d;
    const m22 = a * c;
    return [
      m00 * x + m01 * y + m02 * z,
      m10 * x + m11 * y + m12 * z,
      m20 * x + m21 * y + m22 * z,
    ];
  }

  // Which way a rotate-ring drag should turn the part. The mouse sweep is measured
  // on screen (y pointing down), so a counter-clockwise drag has a negative sweep.
  // A positive angle turns the part counter-clockwise when its axis points at the
  // camera and clockwise when it points away, so the sign depends on the camera.
  function rotationAxisOf(part, axisKey) {
    if (axisKey === 'rx') return [1, 0, 0];
    if (axisKey === 'ry') return rotateXYZ(0, 1, 0, part.rx || 0, 0, 0);
    return rotateXYZ(0, 0, 1, part.rx || 0, part.ry || 0, 0);
  }

  function dragRotationDelta(part, axisKey, sweepDeg, toCamera) {
    const axis = rotationAxisOf(part, axisKey);
    const facing = axis[0] * toCamera[0] + axis[1] * toCamera[1] + axis[2] * toCamera[2];
    return -sweepDeg * (facing >= 0 ? 1 : -1);
  }

  function rotateXYZInverse(x, y, z, rxDeg, ryDeg, rzDeg) {
    const rx = (rxDeg || 0) * Math.PI / 180;
    const ry = (ryDeg || 0) * Math.PI / 180;
    const rz = (rzDeg || 0) * Math.PI / 180;
    const a = Math.cos(rx);
    const b = Math.sin(rx);
    const c = Math.cos(ry);
    const d = Math.sin(ry);
    const e = Math.cos(rz);
    const f = Math.sin(rz);
    const ae = a * e;
    const af = a * f;
    const be = b * e;
    const bf = b * f;
    const m00 = c * e;
    const m01 = -c * f;
    const m02 = d;
    const m10 = af + be * d;
    const m11 = ae - bf * d;
    const m12 = -b * c;
    const m20 = bf - ae * d;
    const m21 = be + af * d;
    const m22 = a * c;
    return [
      m00 * x + m10 * y + m20 * z,
      m01 * x + m11 * y + m21 * z,
      m02 * x + m12 * y + m22 * z,
    ];
  }

  function worldToLocal(part, point) {
    const cx = part.x || 0;
    const cy = (part.y || 0) + part.h / 2;
    const cz = part.z || 0;
    const turned = rotateXYZInverse(point.x - cx, point.y - cy, point.z - cz, part.rx, part.ry, part.rz);
    return [turned[0], turned[1] + part.h / 2, turned[2]];
  }

  // Hash every number in a mesh. The cache key used to sample about 80 values,
  // so two different meshes (or a mirrored copy) with the same size and counts
  // could share one cache entry and show, merge or export the wrong geometry.
  // Two 32-bit hashes of the full contents make an accidental match negligible.
  const hashBuffer = new ArrayBuffer(4);
  const hashFloat = new Float32Array(hashBuffer);
  const hashBits = new Uint32Array(hashBuffer);
  const meshHashes = new WeakMap();

  function hashArray(arr, asFloat) {
    let h1 = 2166136261;
    let h2 = 0x9747b28c;
    const count = arr ? arr.length : 0;
    for (let i = 0; i < count; i++) {
      let bits;
      if (asFloat) {
        hashFloat[0] = arr[i];
        bits = hashBits[0];
      } else {
        bits = arr[i] >>> 0;
      }
      h1 = Math.imul(h1 ^ bits, 16777619);
      h2 = Math.imul(h2 ^ bits, 0x5bd1e995);
      h2 ^= h2 >>> 15;
    }
    return (h1 >>> 0).toString(36) + '.' + (h2 >>> 0).toString(36);
  }

  // Hashing a large mesh takes a few milliseconds, so remember the result for
  // each mesh object. It is recomputed when the position or index array is
  // replaced or changes length.
  function meshSignature(mesh) {
    if (!mesh) return '';
    const positions = mesh.positions || [];
    const indices = mesh.indices || [];
    const hit = meshHashes.get(mesh);
    if (hit && hit.positions === positions && hit.indices === indices
      && hit.positionCount === positions.length && hit.indexCount === indices.length) {
      return hit.key;
    }
    const key = positions.length + ':' + hashArray(positions, true) + '/' + indices.length + ':' + hashArray(indices, false);
    meshHashes.set(mesh, {
      positions,
      indices,
      positionCount: positions.length,
      indexCount: indices.length,
      key,
    });
    return key;
  }

  function signature(part) {
    return JSON.stringify({
      shape: part.shape,
      w: part.w,
      d: part.d,
      h: part.h,
      base: part.base || null,
      features: part.features || [],
      indents: part.indents || [],
      threads: part.threads || [],
      hollow: part.hollow || null,
      bevel: part.bevel || null,
      pins: part.pins || [],
      mesh: meshSignature(part.mesh),
    });
  }

  // Least-recently-used cache. Reads move an entry to the newest slot, so a scene
  // with more parts than slots keeps the ones that are actually being drawn.
  const CACHE_LIMIT = 128;
  const cacheCounters = { hits: 0, misses: 0, evictions: 0 };

  function recall(key) {
    if (!cache.has(key)) {
      cacheCounters.misses += 1;
      return undefined;
    }
    const value = cache.get(key);
    cache.delete(key);
    cache.set(key, value);
    cacheCounters.hits += 1;
    return value;
  }

  function remember(key, value) {
    cache.delete(key);
    cache.set(key, value);
    while (cache.size > CACHE_LIMIT) {
      const oldest = cache.keys().next().value;
      cache.delete(oldest);
      cacheCounters.evictions += 1;
    }
    return value;
  }

  function signedVolume(positions, indices) {
    let volume = 0;
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i] * 3;
      const b = indices[i + 1] * 3;
      const c = indices[i + 2] * 3;
      const ax = positions[a], ay = positions[a + 1], az = positions[a + 2];
    const bx = positions[b], by = positions[b + 1], bz = positions[b + 2];
    const cx = positions[c], cy = positions[c + 1], cz = positions[c + 2];
    volume += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
    }
    return volume / 6;
  }

  function extract(solid) {
    if (!solid || solid.isEmpty()) return null;
    const mesh = solid.getMesh();
    const stride = mesh.numProp || 3;
    const src = mesh.vertProperties;
    const positions = new Float32Array(mesh.numVert * 3);
    for (let i = 0; i < mesh.numVert; i++) {
      positions[i * 3] = src[i * stride];
      positions[i * 3 + 1] = src[i * stride + 1];
      positions[i * 3 + 2] = src[i * stride + 2];
    }
    const indices = new Uint32Array(mesh.triVerts);
    if (signedVolume(positions, indices) < 0) {
      for (let i = 0; i < indices.length; i += 3) {
        const swap = indices[i + 1];
        indices[i + 1] = indices[i + 2];
        indices[i + 2] = swap;
      }
    }
    return { positions, indices };
  }

  function cylY(Manifold, track, height, radiusLow, radiusHigh, yCenter, x, z, segments) {
    let shape = track.keep(Manifold.cylinder(height, radiusLow, radiusHigh, segments || 48, true));
    shape = track.keep(shape.rotate(90, 0, 0));
    shape = track.keep(shape.translate([x || 0, yCenter, z || 0]));
    return shape;
  }

  function scaledMesh(part) {
    const src = part.mesh.positions;
    const sx = part.base && part.base.w ? part.w / part.base.w : 1;
    const sy = part.base && part.base.h ? part.h / part.base.h : 1;
    const sz = part.base && part.base.d ? part.d / part.base.d : 1;
    const positions = new Float32Array(src.length);
    for (let i = 0; i < src.length; i += 3) {
      positions[i] = src[i] * sx;
      positions[i + 1] = src[i + 1] * sy;
      positions[i + 2] = src[i + 2] * sz;
    }
    let indices = part.mesh.indices;
    if (!indices || !indices.length) {
      indices = new Uint32Array(positions.length / 3);
      for (let i = 0; i < indices.length; i++) indices[i] = i;
    } else if (!(indices instanceof Uint32Array)) {
      indices = new Uint32Array(indices);
    }
    return { positions, indices };
  }

  // Merge vertices that sit within 0.001 of each other. Coordinates are rounded to
  // integers and hashed into an open-addressing table, so there are no string keys
  // and no per-vertex allocations. Large imports used to spend seconds here.
  function weldTriangles(positions, indices) {
    const count = positions.length / 3;
    let size = 16;
    while (size < count * 2) size <<= 1;
    const mask = size - 1;
    const table = new Int32Array(size).fill(-1);
    const qx = new Int32Array(count);
    const qy = new Int32Array(count);
    const qz = new Int32Array(count);
    const unique = new Float32Array(positions.length);
    const remap = new Uint32Array(count);
    let used = 0;
    for (let v = 0; v < count; v++) {
      const x = positions[v * 3];
      const y = positions[v * 3 + 1];
      const z = positions[v * 3 + 2];
      const ix = Math.round(x * 1000) | 0;
      const iy = Math.round(y * 1000) | 0;
      const iz = Math.round(z * 1000) | 0;
      let slot = (Math.imul(ix, 73856093) ^ Math.imul(iy, 19349663) ^ Math.imul(iz, 83492791)) & mask;
      let id = -1;
      for (;;) {
        const found = table[slot];
        if (found < 0) break;
        if (qx[found] === ix && qy[found] === iy && qz[found] === iz) { id = found; break; }
        slot = (slot + 1) & mask;
      }
      if (id < 0) {
        id = used++;
        table[slot] = id;
        qx[id] = ix; qy[id] = iy; qz[id] = iz;
        unique[id * 3] = x; unique[id * 3 + 1] = y; unique[id * 3 + 2] = z;
      }
      remap[v] = id;
    }
    const tris = new Uint32Array(indices.length);
    let written = 0;
    for (let i = 0; i < indices.length; i += 3) {
      const a = remap[indices[i]];
      const b = remap[indices[i + 1]];
      const c = remap[indices[i + 2]];
      if (a !== b && b !== c && a !== c) {
        tris[written++] = a;
        tris[written++] = b;
        tris[written++] = c;
      }
    }
    if (written < 3) return null;
    return { positions: unique.slice(0, used * 3), indices: tris.slice(0, written) };
  }

  function displayTriangles(part) {
    const solid = buildLocal(part);
    if (solid && solid.indices && solid.indices.length >= 3) {
      return { positions: solid.positions, indices: solid.indices, solid: true };
    }
    if (part && part.shape === 'mesh' && part.mesh && part.mesh.positions && part.mesh.positions.length >= 9) {
      const raw = scaledMesh(part);
      if (raw.indices.length >= 3) return { positions: raw.positions, indices: raw.indices, solid: false };
    }
    return null;
  }

  function worldBounds(part) {
    const mesh = displayTriangles(part);
    if (!mesh) return null;
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    const pos = mesh.positions;
    const idx = mesh.indices;
    for (let i = 0; i < idx.length; i++) {
      const vi = idx[i] * 3;
      const point = localToWorld(part, pos[vi], pos[vi + 1], pos[vi + 2]);
      minX = Math.min(minX, point[0]); maxX = Math.max(maxX, point[0]);
      minY = Math.min(minY, point[1]); maxY = Math.max(maxY, point[1]);
      minZ = Math.min(minZ, point[2]); maxZ = Math.max(maxZ, point[2]);
    }
    return {
      min: [minX, minY, minZ],
      max: [maxX, maxY, maxZ],
      triangles: idx.length / 3,
      solid: !!mesh.solid,
    };
  }

  function baseSolid(part, Manifold, track) {
    const w = part.w;
    const h = part.h;
    const d = part.d;
    if (part.shape === 'mesh' && part.mesh && part.mesh.positions && part.mesh.positions.length >= 9) {
      const raw = scaledMesh(part);
      const welded = weldTriangles(raw.positions, raw.indices);
      if (!welded || welded.indices.length < 3) return null;
      const Mesh = wasmApi().Mesh;
      const mesh = new Mesh({
        numProp: 3,
        vertProperties: welded.positions,
        triVerts: welded.indices,
      });
      return track.keep(Manifold.ofMesh(mesh));
    }
    if (part.shape === 'cylinder') {
      const radius = Math.min(w, d) / 2;
      return cylY(Manifold, track, h, radius, radius, h / 2, 0, 0, 64);
    }
    if (part.shape === 'tube') {
      const radius = Math.min(w, d) / 2;
      const inner = Math.max(0.8, radius * 0.56);
      const outer = cylY(Manifold, track, h, radius, radius, h / 2, 0, 0, 64);
      const hole = cylY(Manifold, track, h + 2, inner, inner, h / 2, 0, 0, 48);
      return track.keep(outer.subtract(hole));
    }
    if (part.shape === 'bracket') {
      const t = Math.max(1.2, Math.min(8, h * 0.35, d * 0.35, h * 0.8, d * 0.8));
      let foot = track.keep(Manifold.cube([w, t, d], true));
      foot = track.keep(foot.translate([0, t / 2, 0]));
      let wall = track.keep(Manifold.cube([w, h, t], true));
      wall = track.keep(wall.translate([0, h / 2, -d / 2 + t / 2]));
      return track.keep(foot.add(wall));
    }
    let box = track.keep(Manifold.cube([w, h, d], true));
    box = track.keep(box.translate([0, h / 2, 0]));
    return box;
  }

  function chamferBox(solid, part, radius, Manifold, track) {
    const w = part.w;
    const h = part.h;
    const d = part.d;
    const r = Math.max(0.2, Math.min(radius, w * 0.2, d * 0.2, h * 0.35));
    const s2 = r * Math.SQRT2;
    const cutters = [
      [w + 2, s2, s2, 45, 0, 0, 0, h, d / 2],
      [w + 2, s2, s2, 45, 0, 0, 0, h, -d / 2],
      [w + 2, s2, s2, 45, 0, 0, 0, 0, d / 2],
      [w + 2, s2, s2, 45, 0, 0, 0, 0, -d / 2],
      [s2, s2, d + 2, 0, 0, 45, w / 2, h, 0],
      [s2, s2, d + 2, 0, 0, 45, -w / 2, h, 0],
      [s2, s2, d + 2, 0, 0, 45, w / 2, 0, 0],
      [s2, s2, d + 2, 0, 0, 45, -w / 2, 0, 0],
      [s2, h + 2, s2, 0, 45, 0, w / 2, h / 2, d / 2],
      [s2, h + 2, s2, 0, 45, 0, w / 2, h / 2, -d / 2],
      [s2, h + 2, s2, 0, 45, 0, -w / 2, h / 2, d / 2],
      [s2, h + 2, s2, 0, 45, 0, -w / 2, h / 2, -d / 2],
    ];
    let current = solid;
    for (let i = 0; i < cutters.length; i++) {
      const spec = cutters[i];
      let cutter = track.keep(Manifold.cube([spec[0], spec[1], spec[2]], true));
      cutter = track.keep(cutter.rotate(spec[3], spec[4], spec[5]));
      cutter = track.keep(cutter.translate([spec[6], spec[7], spec[8]]));
      const next = track.keep(current.subtract(cutter));
      if (!next.isEmpty()) current = next;
    }
    return current;
  }

  function roundBox(solid, part, radius, Manifold, track) {
    const w = part.w;
    const h = part.h;
    const d = part.d;
    const r = Math.max(0.3, Math.min(radius, w * 0.2, d * 0.2, h * 0.3));
    const edges = [
      { size: [w + 2, r, r], pos: [0, h - r / 2, d / 2 - r / 2], cyl: [0, h - r, d / 2 - r], along: 'x' },
      { size: [w + 2, r, r], pos: [0, h - r / 2, -d / 2 + r / 2], cyl: [0, h - r, -d / 2 + r], along: 'x' },
      { size: [w + 2, r, r], pos: [0, r / 2, d / 2 - r / 2], cyl: [0, r, d / 2 - r], along: 'x' },
      { size: [w + 2, r, r], pos: [0, r / 2, -d / 2 + r / 2], cyl: [0, r, -d / 2 + r], along: 'x' },
      { size: [r, r, d + 2], pos: [w / 2 - r / 2, h - r / 2, 0], cyl: [w / 2 - r, h - r, 0], along: 'z' },
      { size: [r, r, d + 2], pos: [-w / 2 + r / 2, h - r / 2, 0], cyl: [-w / 2 + r, h - r, 0], along: 'z' },
      { size: [r, r, d + 2], pos: [w / 2 - r / 2, r / 2, 0], cyl: [w / 2 - r, r, 0], along: 'z' },
      { size: [r, r, d + 2], pos: [-w / 2 + r / 2, r / 2, 0], cyl: [-w / 2 + r, r, 0], along: 'z' },
      { size: [r, h + 2, r], pos: [w / 2 - r / 2, h / 2, d / 2 - r / 2], cyl: [w / 2 - r, h / 2, d / 2 - r], along: 'y' },
      { size: [r, h + 2, r], pos: [w / 2 - r / 2, h / 2, -d / 2 + r / 2], cyl: [w / 2 - r, h / 2, -d / 2 + r], along: 'y' },
      { size: [r, h + 2, r], pos: [-w / 2 + r / 2, h / 2, d / 2 - r / 2], cyl: [-w / 2 + r, h / 2, d / 2 - r], along: 'y' },
      { size: [r, h + 2, r], pos: [-w / 2 + r / 2, h / 2, -d / 2 + r / 2], cyl: [-w / 2 + r, h / 2, -d / 2 + r], along: 'y' },
    ];
    let current = solid;
    for (let i = 0; i < edges.length; i++) {
      const edge = edges[i];
      let block = track.keep(Manifold.cube(edge.size, true));
      block = track.keep(block.translate([edge.pos[0], edge.pos[1], edge.pos[2]]));
      const length = edge.along === 'x' ? w + 4 : edge.along === 'z' ? d + 4 : h + 4;
      let round = track.keep(Manifold.cylinder(length, r, r, 24, true));
      if (edge.along === 'x') round = track.keep(round.rotate(0, 90, 0));
      if (edge.along === 'y') round = track.keep(round.rotate(90, 0, 0));
      round = track.keep(round.translate([edge.cyl[0], edge.cyl[1], edge.cyl[2]]));
      const cutter = track.keep(block.subtract(round));
      if (cutter.isEmpty()) continue;
      const next = track.keep(current.subtract(cutter));
      if (!next.isEmpty()) current = next;
    }
    return current;
  }

  function applyBevel(solid, part, Manifold, track) {
    if (!part.bevel || part.shape === 'mesh') return solid;
    const radius = Number(part.bevel.radius) || 0;
    if (radius <= 0) return solid;
    if (part.shape === 'box') {
      return part.bevel.style === 'round'
        ? roundBox(solid, part, radius, Manifold, track)
        : chamferBox(solid, part, radius, Manifold, track);
    }
    const r = Math.max(0.3, Math.min(radius, Math.min(part.w, part.d) * 0.15, part.h * 0.3));
    const radiusOuter = Math.min(part.w, part.d) / 2;
    if (part.shape === 'cylinder' || part.shape === 'tube') {
      let current = solid;
      [part.h - r, r].forEach((y) => {
        let ring = cylY(Manifold, track, r * 2, radiusOuter + r, radiusOuter + r, y, 0, 0, 48);
        let keep = cylY(Manifold, track, r * 4, Math.max(0.4, radiusOuter - r), Math.max(0.4, radiusOuter - r), y, 0, 0, 48);
        const cutter = track.keep(ring.subtract(keep));
        if (!cutter.isEmpty()) {
          const next = track.keep(current.subtract(cutter));
          if (!next.isEmpty()) current = next;
        }
      });
      return current;
    }
    return chamferBox(solid, part, radius, Manifold, track);
  }

  function applyHollow(solid, part, Manifold, track) {
    if (!part.hollow) return solid;
    const wall = Math.max(0.8, Math.min(part.hollow.wall || 2.4, part.w * 0.45, part.d * 0.45, part.h * 0.8));
    const iw = Math.max(0.4, part.w - 2 * wall);
    const id = Math.max(0.4, part.d - 2 * wall);
    // The cutter rises above the top, so the opening is a rim and the shell stays a closed solid.
    const cutterH = part.h - wall + 2;
    let inner = track.keep(Manifold.cube([iw, cutterH, id], true));
    inner = track.keep(inner.translate([0, wall + cutterH / 2, 0]));
    let current = track.keep(solid.subtract(inner));
    if (current.isEmpty()) return solid;
    if (part.hollow.mode === 'rib') {
      const count = Math.max(1, Math.min(8, Math.round(part.hollow.ribCount || 3)));
      const ribT = Math.min(2.4, iw * 0.35);
      for (let i = 1; i <= count; i++) {
        const rx = -iw / 2 + (iw / (count + 1)) * i;
        let rib = track.keep(Manifold.cube([ribT, Math.max(0.8, part.h - wall * 0.4), Math.max(0.8, part.d - wall)], true));
        rib = track.keep(rib.translate([rx, (part.h - wall * 0.4) / 2 + wall * 0.15, 0]));
        const next = track.keep(current.add(rib));
        if (!next.isEmpty()) current = next;
      }
    }
    return current;
  }

  function indentCutter(ind, iw, idp, depth, er, ox, oz, surfaceY, Manifold, track) {
      let cutter = null;
      if (ind.shape === 'circle' || (ind.shape === 'pill' && Math.abs(iw - idp) < 0.8)) {
        const radius = Math.min(iw, idp) / 2;
        cutter = cylY(Manifold, track, depth + 1.2, radius, radius, surfaceY - depth / 2 + 0.5, ox, oz, 40);
      } else if (ind.shape === 'pill') {
        const alongX = iw >= idp;
        const radius = (alongX ? idp : iw) / 2;
        const span = Math.max(0.2, Math.abs(iw - idp));
        let mid = track.keep(Manifold.cube([alongX ? span : radius * 2, depth + 1.2, alongX ? radius * 2 : span], true));
        mid = track.keep(mid.translate([ox, surfaceY - depth / 2 + 0.5, oz]));
        const endA = cylY(Manifold, track, depth + 1.2, radius, radius, surfaceY - depth / 2 + 0.5, ox + (alongX ? -span / 2 : 0), oz + (alongX ? 0 : -span / 2), 32);
        const endB = cylY(Manifold, track, depth + 1.2, radius, radius, surfaceY - depth / 2 + 0.5, ox + (alongX ? span / 2 : 0), oz + (alongX ? 0 : span / 2), 32);
        cutter = track.keep(mid.add(endA).add(endB));
      } else if ((ind.profile === 'chamfer' || ind.profile === 'rounded') && er >= 0.2) {
        const shrink = ind.profile === 'rounded' ? er * 0.85 : er;
        const bw = Math.max(0.6, iw - shrink * 2);
        const bd = Math.max(0.6, idp - shrink * 2);
        let bottom = track.keep(Manifold.cube([bw, 0.3, bd], true));
        bottom = track.keep(bottom.translate([ox, surfaceY - depth, oz]));
        let top = track.keep(Manifold.cube([iw, 0.3, idp], true));
        top = track.keep(top.translate([ox, surfaceY + 0.15, oz]));
        if (ind.profile === 'rounded') {
          let mid = track.keep(Manifold.cube([(bw + iw) / 2, 0.3, (bd + idp) / 2], true));
          mid = track.keep(mid.translate([ox, surfaceY - depth * 0.45, oz]));
          cutter = track.keep(Manifold.hull([bottom, mid, top]));
        } else {
          cutter = track.keep(Manifold.hull([bottom, top]));
        }
      } else {
        cutter = track.keep(Manifold.cube([iw, depth + 1.2, idp], true));
        cutter = track.keep(cutter.translate([ox, surfaceY - depth / 2 + 0.5, oz]));
      }
      return cutter;
  }

  function applyIndents(solid, part, Manifold, track) {
    const indents = part.indents || [];
    let current = solid;
    let baseMesh = null;
    for (let n = 0; n < indents.length; n++) {
      const ind = indents[n];
      if (ind.origin && ind.origin.length === 3 && ind.normal) {
        // Pocket on any face: built flat on a plane, then laid onto the face it was placed on.
        if (!baseMesh) baseMesh = extract(solid);
        if (!baseMesh) continue;
        const normal = unit3(ind.normal);
        const hits = lineHits(baseMesh.positions, baseMesh.indices, ind.origin, normal);
        if (!hits.length) continue;
        let surface = -Infinity;
        let back = Infinity;
        hits.forEach((t) => { if (t > surface) surface = t; if (t < back) back = t; });
        const thickness = surface - back;
        const iw = Math.max(1, ind.w || 4);
        const idp = Math.max(1, ind.d || 4);
        const depth = Math.min(Math.max(0.4, ind.depth || 1), Math.max(0.4, thickness - 0.4));
        const er = Math.max(0, Math.min(ind.edgeRadius || 0, iw * 0.45, idp * 0.45, depth * 0.8));
        const cutter = indentCutter(ind, iw, idp, depth, er, 0, 0, 0, Manifold, track);
        if (!cutter || cutter.isEmpty()) continue;
        const entry = [ind.origin[0] + normal[0] * surface, ind.origin[1] + normal[1] * surface, ind.origin[2] + normal[2] * surface];
        const placed = track.keep(cutter.transform(faceMatrix(entry, normal)));
        const next = track.keep(current.subtract(placed));
        if (!next.isEmpty()) current = next;
        continue;
      }
      const iw = Math.min(part.w - 1, Math.max(1, ind.w || 4));
      const idp = Math.min(part.d - 1, Math.max(1, ind.d || 4));
      const depth = Math.min(part.h - 0.4, Math.max(0.4, ind.depth || 1));
      const maxX = Math.max(0, part.w / 2 - iw / 2);
      const maxZ = Math.max(0, part.d / 2 - idp / 2);
      const ox = Math.max(-maxX, Math.min(maxX, ind.offsetX || 0));
      const oz = Math.max(-maxZ, Math.min(maxZ, ind.offsetZ || 0));
      const er = Math.max(0, Math.min(ind.edgeRadius || 0, iw * 0.45, idp * 0.45, depth * 0.8));
      const cutter = indentCutter(ind, iw, idp, depth, er, ox, oz, part.h, Manifold, track);
      if (cutter && !cutter.isEmpty()) {
        const next = track.keep(current.subtract(cutter));
        if (!next.isEmpty()) current = next;
      }
    }
    return current;
  }

  // Maps a flat pocket (y is the way out of the part, x and z lie in the face) onto a face with the given outward normal.
  function faceMatrix(entry, normal) {
    const y = unit3(normal);
    const helper = Math.abs(y[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0];
    const x = unit3(cross3(y, helper));
    const z = cross3(x, y);
    return [x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, entry[0], entry[1], entry[2], 1];
  }

  // ---- Holes along any axis -------------------------------------------------
  // Ray against a triangle soup. Returns every hit as a distance along the line,
  // in both directions, so a line placed anywhere on the part gives its entry and exit.
  function lineHits(positions, indices, origin, dir) {
    const hits = [];
    const ox = origin[0], oy = origin[1], oz = origin[2];
    const dx = dir[0], dy = dir[1], dz = dir[2];
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
      const e1x = positions[b] - positions[a], e1y = positions[b + 1] - positions[a + 1], e1z = positions[b + 2] - positions[a + 2];
      const e2x = positions[c] - positions[a], e2y = positions[c + 1] - positions[a + 1], e2z = positions[c + 2] - positions[a + 2];
      const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
      const det = e1x * px + e1y * py + e1z * pz;
      if (Math.abs(det) < 1e-12) continue;
      const inv = 1 / det;
      const tx = ox - positions[a], ty = oy - positions[a + 1], tz = oz - positions[a + 2];
      const u = (tx * px + ty * py + tz * pz) * inv;
      if (u < -1e-9 || u > 1 + 1e-9) continue;
      const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
      const v = (dx * qx + dy * qy + dz * qz) * inv;
      if (v < -1e-9 || u + v > 1 + 1e-9) continue;
      hits.push((e2x * qx + e2y * qy + e2z * qz) * inv);
    }
    return hits;
  }

  function unit3(v) {
    const len = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / len, v[1] / len, v[2] / len];
  }

  function cross3(a, b) {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  }

  // Column-major 4x4 that maps the cutter frame (z is the drill direction, z = 0 at the entry) onto the part.
  function drillMatrix(entry, dir) {
    const z = unit3(dir);
    const helper = Math.abs(z[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const x = unit3(cross3(helper, z));
    const y = cross3(z, x);
    return [x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, entry[0], entry[1], entry[2], 1];
  }

  function wasmCircleLoop(points, radiusAt) {
    const loop = [];
    for (let k = 0; k < points; k++) {
      const theta = (k / points) * Math.PI * 2;
      const r = radiusAt(k / points);
      loop.push([r * Math.cos(theta), r * Math.sin(theta)]);
    }
    return loop;
  }

  // Void of a real internal thread: the cross-section's radius follows the thread profile
  // around the circle, and twisting it one turn per pitch turns that into a helix.
  function threadCutter(Manifold, wasm, track, thread, z0, length) {
    const F = root.SnapPartFasteners;
    const pitch = Math.max(0.2, Number(thread.pitch) || 1);
    const major = Number(thread.major);
    const minor = Number(thread.minor);
    const loop = wasmCircleLoop(96, (u) => (F ? F.threadRadius(u, major, minor, pitch) : minor / 2));
    const section = track.keep(new wasm.CrossSection([loop], 'Positive'));
    const turns = length / pitch;
    const divisions = Math.max(2, Math.min(900, Math.ceil(turns * 18)));
    let body = track.keep(Manifold.extrude(section, length, divisions, 360 * turns));
    body = track.keep(body.translate([0, 0, z0]));
    return body;
  }

  function lineThroughPart(part, solidMesh, origin, dir) {
    const hits = lineHits(solidMesh.positions, solidMesh.indices, origin, dir);
    if (!hits.length) return null;
    let tMin = Infinity, tMax = -Infinity;
    hits.forEach((t) => { if (t < tMin) tMin = t; if (t > tMax) tMax = t; });
    return { tMin, tMax, thickness: tMax - tMin };
  }

  function holeCutter(feat, line, Manifold, wasm, track) {
    const diam = Math.max(0.6, Number(feat.diameter) || 4);
    const R = diam / 2;
    const T = line.thickness;
    const blind = feat.type === 'blind';
    const depth = blind ? Math.max(0.5, Math.min(Number(feat.depth) || 5, T - 0.2)) : T;
    const parts = [];
    const sides = feat.shape === 'polygon' ? Math.max(3, Math.min(12, Math.round(feat.sides || 6))) : 64;
    const thread = feat.thread && feat.thread.pitch && feat.shape !== 'polygon' ? feat.thread : null;
    if (thread) {
      const threadDepth = Math.max(0.5, Math.min(Number(thread.depth) || depth, depth));
      parts.push(threadCutter(Manifold, wasm, track, thread, -1, threadDepth + 1));
      if (depth > threadDepth + 0.01) {
        const rMin = Number(thread.minor) / 2;
        let core = track.keep(Manifold.cylinder(depth - threadDepth + 0.01, rMin, rMin, 48, false));
        core = track.keep(core.translate([0, 0, threadDepth - 0.01]));
        parts.push(core);
      }
      if (!blind) {
        const rMin = Number(thread.minor) / 2;
        let tail = track.keep(Manifold.cylinder(1.5, rMin, rMin, 48, false));
        tail = track.keep(tail.translate([0, 0, depth - 0.01]));
        parts.push(tail);
      }
    } else {
      let body = track.keep(Manifold.cylinder(depth + (blind ? 1 : 2), R, R, sides, false));
      body = track.keep(body.translate([0, 0, -1]));
      if (feat.shape === 'ellipse' && feat.diameterY && feat.diameterY !== diam) {
        body = track.keep(body.scale([1, Math.max(0.2, feat.diameterY / diam), 1]));
      }
      parts.push(body);
    }
    const head = feat.head;
    if (head && head.kind === 'counterbore' && head.dia > diam) {
      const depthCb = Math.max(0.3, Math.min(Number(head.depth) || 3, T - 0.2));
      let bore = track.keep(Manifold.cylinder(depthCb + 1, head.dia / 2, head.dia / 2, 64, false));
      bore = track.keep(bore.translate([0, 0, -1]));
      parts.push(bore);
    } else if (head && head.kind === 'countersink' && head.dia > diam) {
      const half = (Math.max(30, Math.min(140, Number(head.angle) || 90)) / 2) * Math.PI / 180;
      const rTop = head.dia / 2;
      const coneDepth = Math.min(T - 0.2, (rTop - R) / Math.tan(half));
      const rOuter = rTop + Math.tan(half);
      let cone = track.keep(Manifold.cylinder(coneDepth + 1, rOuter, R, 64, false));
      cone = track.keep(cone.translate([0, 0, -1]));
      parts.push(cone);
    }
    const nut = feat.nut;
    if (nut && nut.across > 0 && nut.depth > 0) {
      const nutDepth = Math.min(nut.depth, T - 0.2);
      const fromExit = nut.side === 'exit';
      const z0 = fromExit ? T - nutDepth : -1;
      let pocket;
      if (nut.shape === 'square') {
        pocket = track.keep(Manifold.cube([nut.across, nut.across, nutDepth + 1], true));
        pocket = track.keep(pocket.translate([0, 0, (nutDepth + 1) / 2]));
      } else {
        const rc = nut.across / Math.cos(Math.PI / 6) / 2;
        pocket = track.keep(Manifold.cylinder(nutDepth + 1, rc, rc, 6, false));
      }
      if (nut.rot) pocket = track.keep(pocket.rotate(0, 0, nut.rot));
      pocket = track.keep(pocket.translate([0, 0, z0]));
      parts.push(pocket);
    }
    return parts.length === 1 ? parts[0] : track.keep(Manifold.union(parts));
  }

  function applyHoleV2(current, feat, base, Manifold, wasm, track) {
    const dir = unit3(feat.dir || [0, -1, 0]);
    const origin = feat.origin;
    const line = lineThroughPart(null, base, origin, dir);
    if (!line || line.thickness < 0.3) return current;
    const cutter = holeCutter(feat, line, Manifold, wasm, track);
    const entry = [origin[0] + dir[0] * line.tMin, origin[1] + dir[1] * line.tMin, origin[2] + dir[2] * line.tMin];
    const placed = track.keep(cutter.transform(drillMatrix(entry, dir)));
    const next = track.keep(current.subtract(placed));
    return next.isEmpty() ? current : next;
  }

  // Thickness of the part along a line, for the length helper and the preview.
  function holeLine(part, origin, dir) {
    const local = buildLocal(Object.assign({}, part, { features: [], pins: [] }));
    if (!local) return null;
    const line = lineThroughPart(part, { positions: local.positions, indices: local.indices }, origin, unit3(dir));
    return line;
  }

  function applyHoles(solid, part, Manifold, track) {
    const features = part.features || [];
    let current = solid;
    let baseMesh = null;
    for (let n = 0; n < features.length; n++) {
      const feat = features[n];
      if (feat.origin && feat.origin.length === 3) {
        if (!baseMesh) baseMesh = extract(solid);
        if (!baseMesh) continue;
        current = applyHoleV2(current, feat, baseMesh, Manifold, wasmApi(), track);
        continue;
      }
      const diam = Math.max(0.6, Number(feat.diameter) || 4);
      const radius = diam / 2;
      const maxX = Math.max(0, part.w / 2 - radius - 0.2);
      const maxZ = Math.max(0, part.d / 2 - radius - 0.2);
      const ox = Math.max(-maxX, Math.min(maxX, feat.offsetX || 0));
      const oz = Math.max(-maxZ, Math.min(maxZ, feat.offsetZ || 0));
      const type = feat.type || 'through';
      if (type === 'boss') {
        const bossH = 8;
        const outer = Math.max(radius + 1.2, diam * 1.15);
        const boss = cylY(Manifold, track, bossH, outer, outer * 1.05, part.h + bossH / 2, ox, oz, 32);
        current = track.keep(current.add(boss));
        const holeH = bossH - 1.2;
        const hole = cylY(Manifold, track, holeH, radius, radius, part.h + 1.4 + holeH / 2, ox, oz, 32);
        const next = track.keep(current.subtract(hole));
        if (!next.isEmpty()) current = next;
        continue;
      }
      let cutter;
      if (type === 'slot') {
        const length = Math.max(diam + 1, diam * 2.2);
        const span = Math.max(0.2, length - diam);
        let mid = track.keep(Manifold.cube([span, part.h + 2, diam], true));
        mid = track.keep(mid.translate([ox, part.h / 2, oz]));
        const left = cylY(Manifold, track, part.h + 2, radius, radius, part.h / 2, ox - span / 2, oz, 32);
        const right = cylY(Manifold, track, part.h + 2, radius, radius, part.h / 2, ox + span / 2, oz, 32);
        cutter = track.keep(mid.add(left).add(right));
      } else {
        const sides = feat.shape === 'polygon' ? Math.max(3, Math.min(12, Math.round(feat.sides || 6))) : 48;
        cutter = cylY(Manifold, track, part.h + 2, radius, radius, part.h / 2, ox, oz, sides);
        if (feat.shape === 'ellipse' && feat.diameterY && feat.diameterY !== diam) {
          cutter = track.keep(cutter.scale([1, 1, Math.max(0.2, feat.diameterY / diam)]));
        }
        if (type === 'countersink') {
          const sinkH = Math.min(part.h * 0.4, Math.max(0.8, diam * 0.45));
          const outerR = Math.max(radius + 0.6, diam * 0.85);
          const cone = cylY(Manifold, track, sinkH, radius, outerR, part.h - sinkH / 2 + 0.15, ox, oz, 40);
          cutter = track.keep(cutter.add(cone));
        }
      }
      const next = track.keep(current.subtract(cutter));
      if (!next.isEmpty()) current = next;
    }
    return current;
  }

  // Where an outside thread sits on the part's own Y axis: from the bottom or from the top, with an offset and a length.
  function threadZone(part, th) {
    const total = Math.max(0.1, part.h);
    const length = Math.max(0.5, Math.min(Number(th.length) || total, total));
    const offset = Math.max(0, Math.min(Number(th.offset) || 0, total - length));
    const y0 = th.start === 'top' ? total - offset - length : offset;
    return { y0, y1: y0 + length, length };
  }

  // The solid of an outside thread, standing on z = 0 and rising to z = length, one twist per pitch.
  function boltThreadSolid(Manifold, wasm, track, th, length) {
    const F = root.SnapPartFasteners;
    const pitch = Math.max(0.2, Number(th.pitch) || 1);
    const loop = wasmCircleLoop(96, (u) => (F ? F.boltRadius(u, th) : th.major / 2));
    const section = track.keep(new wasm.CrossSection([loop], 'Positive'));
    const turns = length / pitch;
    const divisions = Math.max(2, Math.min(900, Math.ceil(turns * 18)));
    return track.keep(Manifold.extrude(section, length, divisions, 360 * turns));
  }

  // Real thread geometry: everything in the thread zone that lies outside the thread profile is removed.
  function applyThreads(solid, part, Manifold, track) {
    const threads = part.threads || [];
    if (!threads.length) return solid;
    const wasm = wasmApi();
    let current = solid;
    for (let n = 0; n < threads.length; n++) {
      const th = threads[n];
      if (!(Number(th.major) > 0) || !(Number(th.minor) > 0) || !(Number(th.pitch) > 0)) continue;
      const zone = threadZone(part, th);
      const reach = Math.max(part.w, part.d) / 2 + 1;
      let sleeve = track.keep(Manifold.cylinder(zone.length, reach, reach, 64, false));
      const profile = boltThreadSolid(Manifold, wasm, track, th, zone.length + 0.0);
      sleeve = track.keep(sleeve.subtract(profile));
      // z is the thread axis in the cutter frame; the part's axis is Y.
      sleeve = track.keep(sleeve.rotate(-90, 0, 0));
      sleeve = track.keep(sleeve.translate([0, zone.y0, 0]));
      const next = track.keep(current.subtract(sleeve));
      if (!next.isEmpty()) current = next;
    }
    return current;
  }

  // Just the thread solid in the part's local frame, for the live preview.
  function threadPreviewMesh(part, th) {
    if (!isReady()) return null;
    const wasm = wasmApi();
    const Manifold = wasm.Manifold;
    const track = bucket();
    try {
      const zone = threadZone(part, th);
      let body = boltThreadSolid(Manifold, wasm, track, th, zone.length);
      body = track.keep(body.rotate(-90, 0, 0));
      body = track.keep(body.translate([0, zone.y0, 0]));
      return extract(body);
    } catch (err) {
      return null;
    } finally {
      track.free();
    }
  }

  function applyPins(solid, part, Manifold, track) {
    const pins = part.pins || [];
    let current = solid;
    for (let i = 0; i < pins.length; i++) {
      const pin = pins[i];
      let shape = track.keep(Manifold.cylinder(7, 2.3, 2.1, 16, true));
      if (pin.axis === 'y') shape = track.keep(shape.rotate(0, 0, 90));
      else shape = track.keep(shape.rotate(90, 0, 0));
      shape = track.keep(shape.translate([pin.x || 0, pin.y || 0, pin.z || 0]));
      const next = track.keep(current.add(shape));
      if (!next.isEmpty()) current = next;
    }
    return current;
  }

  function buildFresh(part) {
    const wasm = wasmApi();
    if (!wasm) return null;
    const Manifold = wasm.Manifold;
    const track = bucket();
    try {
      let solid = baseSolid(part, Manifold, track);
      if (!solid || solid.isEmpty()) return null;
      solid = applyThreads(solid, part, Manifold, track);
      solid = applyBevel(solid, part, Manifold, track);
      solid = applyHollow(solid, part, Manifold, track);
      solid = applyIndents(solid, part, Manifold, track);
      solid = applyHoles(solid, part, Manifold, track);
      solid = applyPins(solid, part, Manifold, track);
      const baked = extract(solid);
      return baked;
    } catch (err) {
      root.SnapPartMeshError = err && err.message ? String(err.message) : 'solid-failed';
      return null;
    } finally {
      track.free();
    }
  }

  function buildLocal(part) {
    if (!part || !isReady()) return null;
    const key = signature(part);
    const hit = recall(key);
    if (hit !== undefined) return hit;
    const baked = buildFresh(part);
    if (!baked) return null;
    return remember(key, baked);
  }

  function localToWorld(part, x, y, z) {
    const shifted = rotateXYZ(x, y - part.h / 2, z, part.rx, part.ry, part.rz);
    return [
      shifted[0] + (part.x || 0),
      shifted[1] + (part.y || 0) + part.h / 2,
      shifted[2] + (part.z || 0),
    ];
  }

  function worldTriangles(part, local) {
    const tris = [];
    const positions = local.positions;
    const indices = local.indices;
    for (let i = 0; i < indices.length; i += 3) {
      const face = [];
      let area = 0;
      for (let k = 0; k < 3; k++) {
        const vi = indices[i + k] * 3;
        face.push(localToWorld(part, positions[vi], positions[vi + 1], positions[vi + 2]));
      }
      const abx = face[1][0] - face[0][0];
      const aby = face[1][1] - face[0][1];
      const abz = face[1][2] - face[0][2];
      const acx = face[2][0] - face[0][0];
      const acy = face[2][1] - face[0][1];
      const acz = face[2][2] - face[0][2];
      area = Math.hypot(aby * acz - abz * acy, abz * acx - abx * acz, abx * acy - aby * acx);
      if (area > 1e-8) tris.push(face);
    }
    return tris;
  }

  function toZUp(point) {
    return [point[0], -point[2], point[1]];
  }

  function faceNormal(a, b, c) {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    return [nx / len, ny / len, nz / len];
  }

  function noteExportWarning(part) {
    const name = part && part.name ? part.name : 'A part';
    const line = name + ' was not a closed solid, so its triangles were written directly.';
    if (!root.SnapPartExportWarning) root.SnapPartExportWarning = line;
    else if (root.SnapPartExportWarning.indexOf(line) < 0) root.SnapPartExportWarning += ' ' + line;
  }

  function exportGeometry(part) {
    let local = null;
    try {
      local = buildLocal(part);
    } catch (err) {
      root.SnapPartMeshError = err && err.message ? String(err.message) : 'solid-failed';
    }
    if (local && local.indices && local.indices.length >= 3) return local;
    if (part && part.shape === 'mesh' && part.mesh && part.mesh.positions && part.mesh.positions.length >= 9) {
      noteExportWarning(part);
      const raw = scaledMesh(part);
      return weldTriangles(raw.positions, raw.indices) || raw;
    }
    return null;
  }

  function takeExportWarning() {
    const message = root.SnapPartExportWarning || '';
    root.SnapPartExportWarning = '';
    return message;
  }

  function collectTriangles(parts) {
    const all = [];
    (parts || []).forEach((part) => {
      const local = exportGeometry(part);
      if (!local) return;
      worldTriangles(part, local).forEach((face) => {
        all.push([toZUp(face[0]), toZUp(face[1]), toZUp(face[2])]);
      });
    });
    return all;
  }

  function exportSTL(parts) {
    const tris = collectTriangles(parts);
    if (!tris.length) return null;
    const buffer = new ArrayBuffer(84 + tris.length * 50);
    const view = new DataView(buffer);
    const header = 'SnapPart 3D binary STL';
    for (let i = 0; i < 80; i++) view.setUint8(i, i < header.length ? header.charCodeAt(i) : 0);
    view.setUint32(80, tris.length, true);
    let offset = 84;
    tris.forEach((face) => {
      const normal = faceNormal(face[0], face[1], face[2]);
      view.setFloat32(offset, normal[0], true);
      view.setFloat32(offset + 4, normal[1], true);
      view.setFloat32(offset + 8, normal[2], true);
      for (let v = 0; v < 3; v++) {
        view.setFloat32(offset + 12 + v * 12, face[v][0], true);
        view.setFloat32(offset + 16 + v * 12, face[v][1], true);
        view.setFloat32(offset + 20 + v * 12, face[v][2], true);
      }
      view.setUint16(offset + 48, 0, true);
      offset += 50;
    });
    return new Uint8Array(buffer);
  }

  function num(value) {
    if (!Number.isFinite(value)) return '0';
    const rounded = Math.round(value * 10000) / 10000;
    return String(rounded);
  }

  function crc32(bytes) {
    if (!crc32.table) {
      const table = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        table[n] = c >>> 0;
      }
      crc32.table = table;
    }
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) crc = crc32.table[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }

  function storeZip(entries) {
    const names = Object.keys(entries);
    const locals = [];
    const central = [];
    let offset = 0;
    names.forEach((name) => {
      const data = entries[name];
      const nameBytes = new TextEncoder().encode(name);
      const crc = crc32(data);
      const local = new Uint8Array(30 + nameBytes.length + data.length);
      const view = new DataView(local.buffer);
      view.setUint32(0, 0x04034b50, true);
      view.setUint16(4, 20, true);
      view.setUint32(14, crc, true);
      view.setUint32(18, data.length, true);
      view.setUint32(22, data.length, true);
      view.setUint16(26, nameBytes.length, true);
      local.set(nameBytes, 30);
      local.set(data, 30 + nameBytes.length);
      locals.push(local);
      const head = new Uint8Array(46 + nameBytes.length);
      const headView = new DataView(head.buffer);
      headView.setUint32(0, 0x02014b50, true);
      headView.setUint16(4, 20, true);
      headView.setUint16(6, 20, true);
      headView.setUint32(16, crc, true);
      headView.setUint32(20, data.length, true);
      headView.setUint32(24, data.length, true);
      headView.setUint16(28, nameBytes.length, true);
      headView.setUint32(42, offset, true);
      head.set(nameBytes, 46);
      central.push(head);
      offset += local.length;
    });
    const centralSize = central.reduce((sum, chunk) => sum + chunk.length, 0);
    const end = new Uint8Array(22);
    const endView = new DataView(end.buffer);
    endView.setUint32(0, 0x06054b50, true);
    endView.setUint16(8, names.length, true);
    endView.setUint16(10, names.length, true);
    endView.setUint32(12, centralSize, true);
    endView.setUint32(16, offset, true);
    const out = new Uint8Array(offset + centralSize + end.length);
    let cursor = 0;
    locals.concat(central, [end]).forEach((chunk) => {
      out.set(chunk, cursor);
      cursor += chunk.length;
    });
    return out;
  }

  function export3MF(parts) {
    const fflate = root.fflate;
    const objects = [];
    (parts || []).forEach((part) => {
      const local = exportGeometry(part);
      if (!local) return;
      const positions = local.positions;
      const indices = local.indices;
      const verts = [];
      const tris = [];
      const map = new Map();
      function addVertex(x, y, z) {
        const point = localToWorld(part, x, y, z);
        const file = toZUp(point);
        const key = num(file[0]) + ' ' + num(file[1]) + ' ' + num(file[2]);
        if (map.has(key)) return map.get(key);
        const id = verts.length;
        verts.push(file);
        map.set(key, id);
        return id;
      }
      for (let i = 0; i < indices.length; i += 3) {
        const ids = [];
        for (let k = 0; k < 3; k++) {
          const vi = indices[i + k] * 3;
          ids.push(addVertex(positions[vi], positions[vi + 1], positions[vi + 2]));
        }
        if (ids[0] !== ids[1] && ids[1] !== ids[2] && ids[0] !== ids[2]) tris.push(ids);
      }
      if (tris.length) objects.push({ verts, tris });
    });
    if (!objects.length) return null;
    let resources = '';
    let build = '';
    objects.forEach((object, index) => {
      const id = index + 1;
      let vertices = '';
      object.verts.forEach((vertex) => {
        vertices += '<vertex x="' + num(vertex[0]) + '" y="' + num(vertex[1]) + '" z="' + num(vertex[2]) + '"/>';
      });
      let triangles = '';
      object.tris.forEach((tri) => {
        triangles += '<triangle v1="' + tri[0] + '" v2="' + tri[1] + '" v3="' + tri[2] + '"/>';
      });
      resources += '<object id="' + id + '" type="model"><mesh><vertices>' + vertices + '</vertices><triangles>' + triangles + '</triangles></mesh></object>';
      build += '<item objectid="' + id + '"/>';
    });
    const model = '<?xml version="1.0" encoding="UTF-8"?>' +
      '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">' +
      '<metadata name="Application">SnapPart 3D</metadata>' +
      '<metadata name="Title">SnapPart 3D</metadata>' +
      '<resources>' + resources + '</resources><build>' + build + '</build></model>';
    const contentTypes = '<?xml version="1.0" encoding="UTF-8"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>' +
      '</Types>';
    const rels = '<?xml version="1.0" encoding="UTF-8"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>' +
      '</Relationships>';
    const encode = fflate && fflate.strToU8 ? (text) => fflate.strToU8(text) : (text) => new TextEncoder().encode(text);
    const files = {
      '[Content_Types].xml': encode(contentTypes),
      '_rels/.rels': encode(rels),
      '3D/3dmodel.model': encode(model),
    };
    if (fflate && fflate.zipSync) return fflate.zipSync(files);
    return storeZip(files);
  }

  function meshPartFromSolid(solid, name, color, anchor) {
    const baked = extract(solid);
    if (!baked) return null;
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    const pos = baked.positions;
    for (let i = 0; i < pos.length; i += 3) {
      minX = Math.min(minX, pos[i]); maxX = Math.max(maxX, pos[i]);
      minY = Math.min(minY, pos[i + 1]); maxY = Math.max(maxY, pos[i + 1]);
      minZ = Math.min(minZ, pos[i + 2]); maxZ = Math.max(maxZ, pos[i + 2]);
    }
    const cx = (minX + maxX) / 2;
    const cz = (minZ + maxZ) / 2;
    const w = Math.max(0.2, maxX - minX);
    const h = Math.max(0.2, maxY - minY);
    const d = Math.max(0.2, maxZ - minZ);
    const positions = [];
    for (let i = 0; i < pos.length; i += 3) {
      positions.push(pos[i] - cx, pos[i + 1] - minY, pos[i + 2] - cz);
    }
    const off = rotateXYZ(cx, 0, cz, anchor.rx, anchor.ry, anchor.rz);
    return {
      name,
      shape: 'mesh',
      w, h, d,
      x: (anchor.x || 0) + off[0],
      y: anchor.dropToBed ? 0 : (anchor.y || 0) + minY,
      z: (anchor.z || 0) + off[2],
      rx: anchor.rx || 0,
      ry: anchor.ry || 0,
      rz: anchor.rz || 0,
      color,
      bevel: null,
      hollow: null,
      features: [],
      indents: [],
      pins: [],
      base: { w, h, d },
      mesh: { positions, indices: Array.from(baked.indices) },
    };
  }

  function splitPart(part, params) {
    const wasm = wasmApi();
    if (!wasm || !part) return null;
    const Manifold = wasm.Manifold;
    const track = bucket();
    try {
      const local = buildLocal(part);
      if (!local) return null;
      const mesh = new wasm.Mesh({
        numProp: 3,
        vertProperties: local.positions,
        triVerts: local.indices,
      });
      let solid = track.keep(Manifold.ofMesh(mesh));
      const horizontal = params.orientation === 'horizontal';
      const offset = Number(params.offset) || 0;
      const normal = horizontal ? [0, 1, 0] : [1, 0, 0];
      const plane = horizontal ? part.h / 2 + offset : offset;
      const halves = solid.splitByPlane(normal, plane);
      halves.forEach((half) => track.keep(half));
      const positive = halves[0];
      const negative = halves[1];
      if (!positive || !negative || positive.isEmpty() || negative.isEmpty()) return null;
      let topOrRight = positive;
      let bottomOrLeft = negative;
      if (params.joint !== 'none') {
        const count = Math.max(1, Math.min(6, Math.round(params.pinCount || 2)));
        const clearance = Math.max(0, Number(params.clearance) || 0);
        for (let i = 1; i <= count; i++) {
          let pin;
          let socket;
          if (horizontal) {
            const px = -part.w / 2 + (part.w / (count + 1)) * i;
            const py = plane + 2.5;
            pin = track.keep(Manifold.cylinder(7, 2.3, 2.1, 16, true));
            pin = track.keep(pin.rotate(90, 0, 0));
            pin = track.keep(pin.translate([px, py, 0]));
            socket = track.keep(Manifold.cylinder(8, 2.3 + clearance, 2.1 + clearance, 16, true));
            socket = track.keep(socket.rotate(90, 0, 0));
            socket = track.keep(socket.translate([px, py, 0]));
          } else {
            const pz = -part.d / 2 + (part.d / (count + 1)) * i;
            const px = plane + 3;
            pin = track.keep(Manifold.cylinder(7, 2.3, 2.1, 16, true));
            pin = track.keep(pin.rotate(0, 90, 0));
            pin = track.keep(pin.translate([px, part.h / 2, pz]));
            socket = track.keep(Manifold.cylinder(8, 2.3 + clearance, 2.1 + clearance, 16, true));
            socket = track.keep(socket.rotate(0, 90, 0));
            socket = track.keep(socket.translate([px, part.h / 2, pz]));
          }
          const withPin = track.keep(bottomOrLeft.add(pin));
          const withSocket = track.keep(topOrRight.subtract(socket));
          if (!withPin.isEmpty()) bottomOrLeft = withPin;
          if (!withSocket.isEmpty()) topOrRight = withSocket;
        }
      }
      const gap = 12;
      const left = meshPartFromSolid(bottomOrLeft, part.name + (horizontal ? ' (Bottom)' : ' (Left)'), 0x38bdf8, {
        x: (part.x || 0) - gap / 2, y: 0, z: part.z, rx: part.rx, ry: part.ry, rz: part.rz, dropToBed: true,
      });
      const right = meshPartFromSolid(topOrRight, part.name + (horizontal ? ' (Top)' : ' (Right)'), 0xf97316, {
        x: (part.x || 0) + gap / 2, y: 0, z: part.z, rx: part.rx, ry: part.ry, rz: part.rz, dropToBed: true,
      });
      if (!left || !right) return null;
      return [left, right];
    } catch (err) {
      root.SnapPartMeshError = err && err.message ? String(err.message) : 'split-failed';
      return null;
    } finally {
      track.free();
    }
  }

  // The merged part keeps the colour of the biggest piece that went into it.
  function largestPartColor(parts) {
    let best = null;
    let bestVolume = -1;
    parts.forEach((part) => {
      const volume = Math.max(0, part.w || 0) * Math.max(0, part.h || 0) * Math.max(0, part.d || 0);
      if (part.color != null && volume > bestVolume) {
        best = part.color;
        bestVolume = volume;
      }
    });
    return best == null ? 0x60a5fa : best;
  }

  function mergeParts(parts) {
    const wasm = wasmApi();
    if (!wasm || !parts || parts.length < 2) return null;
    const Manifold = wasm.Manifold;
    const track = bucket();
    try {
      let acc = null;
      for (let n = 0; n < parts.length; n++) {
        const part = parts[n];
        const local = buildLocal(part);
        if (!local) {
          root.SnapPartMeshError = (part.name || 'A part') + ' is not a closed solid, so the pieces were not combined.';
          return null;
        }
        const positions = new Float32Array(local.positions.length);
        for (let i = 0; i < local.positions.length; i += 3) {
          const world = localToWorld(part, local.positions[i], local.positions[i + 1], local.positions[i + 2]);
          positions[i] = world[0];
          positions[i + 1] = world[1];
          positions[i + 2] = world[2];
        }
        const mesh = new wasm.Mesh({
          numProp: 3,
          vertProperties: positions,
          triVerts: local.indices instanceof Uint32Array ? local.indices : new Uint32Array(local.indices),
        });
        const solid = track.keep(Manifold.ofMesh(mesh));
        acc = acc ? track.keep(acc.add(solid)) : solid;
      }
      if (!acc || acc.isEmpty()) return null;
      return meshPartFromSolid(acc, 'Merged Solid', largestPartColor(parts), { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, dropToBed: false });
    } catch (err) {
      root.SnapPartMeshError = err && err.message ? String(err.message) : 'merge-failed';
      return null;
    } finally {
      track.free();
    }
  }

  function surfaceY(part, x, z) {
    const mesh = displayTriangles(part);
    if (!mesh) return null;
    const pos = mesh.positions;
    const idx = mesh.indices;
    let best = null;
    for (let i = 0; i < idx.length; i += 3) {
      const pts = [0, 1, 2].map((k) => {
        const vi = idx[i + k] * 3;
        return localToWorld(part, pos[vi], pos[vi + 1], pos[vi + 2]);
      });
      const ax = pts[0][0], az = pts[0][2], bx = pts[1][0], bz = pts[1][2], cx = pts[2][0], cz = pts[2][2];
      const denom = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(denom) < 1e-8) continue;
      const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / denom;
      const v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / denom;
      if (u < -0.001 || v < -0.001 || u + v > 1.001) continue;
      const y = pts[0][1] * u + pts[1][1] * v + pts[2][1] * (1 - u - v);
      if (best == null || y > best) best = y;
    }
    return best;
  }

  function placeDrag(moving, nx, nz, parts, opts) {
    const magnet = !opts || opts.magnetSnap !== false;
    const mode = (opts && opts.stackMode) || 'top';
    let x = nx;
    let z = nz;
    let y = moving.y || 0;
    let hud = null;
    const lifts = [];
    if (magnet) {
      if (Math.abs(x) < 6.5) {
        x = 0;
        hud = 'Centerline X: 0.0 mm';
      }
      if (Math.abs(z) < 6.5) {
        z = 0;
        hud = 'Centerline Z: 0.0 mm';
      }
    }
    let stacked = null;
    let best = Infinity;
    (parts || []).forEach((other) => {
      if (!other || other.id === moving.id) return;
      // Hysteresis: a part that is already the stack target is kept until the
      // moving part is clearly off it (6 mm of slack), while a new target needs a
      // clear overlap (2 mm). Without the gap, a part resting near an edge
      // flipped between "on top" and "on the plate" on every mouse move.
      const slack = opts && opts.targetId != null && opts.targetId === other.id ? 4 : -2;
      const overlapX = Math.abs(x - other.x) < (other.w / 2 + moving.w / 2 + slack);
      const overlapZ = Math.abs(z - other.z) < (other.d / 2 + moving.d / 2 + slack);
      if (!overlapX || !overlapZ) return;
      let dist = (x - other.x) * (x - other.x) + (z - other.z) * (z - other.z);
      if (slack > 0) dist -= 1e6;
      if (dist < best) {
        best = dist;
        stacked = other;
      }
    });
    if (stacked && mode !== 'bed') {
      if (magnet && Math.abs(x - stacked.x) < 7) x = stacked.x;
      if (magnet && Math.abs(z - stacked.z) < 7) z = stacked.z;
      if (mode === 'top') {
        const hit = surfaceY(stacked, x, z);
        y = hit == null ? (stacked.y || 0) + stacked.h : hit;
        hud = 'Stacked on ' + stacked.name + ' (Y = ' + y.toFixed(1) + ' mm)';
      } else if (mode === 'below') {
        const otherY = stacked.y || 0;
        if (otherY >= moving.h) {
          y = otherY - moving.h;
          hud = 'Placed underneath ' + stacked.name + ' (Y = ' + y.toFixed(1) + ' mm)';
        } else {
          y = 0;
          lifts.push({ id: stacked.id, y: otherY + (moving.h - otherY) });
          hud = 'Placed below ' + stacked.name + ' (lifted ' + stacked.name + ' onto top)';
        }
      }
    } else {
      y = 0;
    }
    return { x, y, z, hud, lifts, targetId: stacked && mode !== 'bed' ? stacked.id : null };
  }

  function toBuffer(data) {
    if (data instanceof ArrayBuffer) return data;
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  }

  function disposeGroup(group) {
    if (!group || !group.traverse) return;
    group.traverse((node) => {
      if (node.geometry && node.geometry.dispose) node.geometry.dispose();
      const material = node.material;
      if (Array.isArray(material)) material.forEach((item) => item && item.dispose && item.dispose());
      else if (material && material.dispose) material.dispose();
    });
  }

  function readUnitScale(buffer) {
    const fflate = root.fflate;
    if (!fflate) return 1;
    try {
      const files = fflate.unzipSync(new Uint8Array(buffer));
      const names = Object.keys(files);
      for (let i = 0; i < names.length; i++) {
        if (!/\.model$/i.test(names[i])) continue;
        const text = fflate.strFromU8(files[names[i]]);
        const match = text.match(/<model\b[^>]*?\bunit\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
        const unit = match ? String(match[1] != null ? match[1] : match[2]).trim().toLowerCase() : '';
        if (unit && UNIT_TO_MM[unit] != null) return UNIT_TO_MM[unit];
      }
    } catch (err) { /* loader will report the failure */ }
    return 1;
  }

  // ---- 3MF reader (core + Production Extension) ----------------------------
  // Slicers such as Bambu Studio and PrusaSlicer write the root model with
  // <component p:path="/3D/Objects/x.model" objectid="1"/> entries and keep the
  // meshes in separate model files. three's loader does not follow those, so this
  // reader resolves them itself. It works on text only, so it also runs in node.
  function xmlAttrs(tag) {
    const attrs = {};
    const re = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let m;
    while ((m = re.exec(tag))) attrs[m[1].toLowerCase()] = m[2] != null ? m[2] : m[3];
    return attrs;
  }

  function attrPath(attrs) {
    const p = attrs['p:path'] || attrs.path;
    return p ? String(p).replace(/^\/+/, '') : '';
  }

  function matrixFrom(text) {
    if (!text) return null;
    const n = String(text).trim().split(/\s+/).map(Number);
    if (n.length !== 12 || n.some((v) => !isFinite(v))) return null;
    return n;
  }

  // 3MF transforms are row-vector: p' = p * M, with M's last row the translation.
  function applyMatrix(m, x, y, z) {
    return [
      x * m[0] + y * m[3] + z * m[6] + m[9],
      x * m[1] + y * m[4] + z * m[7] + m[10],
      x * m[2] + y * m[5] + z * m[8] + m[11],
    ];
  }

  function multiplyMatrix(a, b) {
    // Result of applying a first, then b.
    const A = a || [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
    const B = b || [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
    const out = new Array(12);
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        out[r * 3 + c] = A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c];
      }
    }
    for (let c = 0; c < 3; c++) {
      out[9 + c] = A[9] * B[c] + A[10] * B[3 + c] + A[11] * B[6 + c] + B[9 + c];
    }
    return out;
  }

  function determinant3(m) {
    return m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
  }

  function parseModelText(text, path, store) {
    const unitMatch = text.match(/<model\b[^>]*?\bunit\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const unit = unitMatch ? String(unitMatch[1] != null ? unitMatch[1] : unitMatch[2]).trim().toLowerCase() : '';
    const scale = unit && UNIT_TO_MM[unit] != null ? UNIT_TO_MM[unit] : 1;
    const objectRe = /<object\b([^>]*?)(?:\/>|>([\s\S]*?)<\/object>)/gi;
    let match;
    while ((match = objectRe.exec(text))) {
      const attrs = xmlAttrs(match[1]);
      const body = match[2] || '';
      const entry = { id: attrs.id, type: (attrs.type || 'model').toLowerCase(), scale, positions: null, triangles: null, components: [] };
      const meshMatch = body.match(/<mesh\b[\s\S]*?<\/mesh>/i);
      if (meshMatch) {
        const mesh = meshMatch[0];
        const vertices = [];
        const vRe = /<vertex\b([^>]*?)\/?>/gi;
        let v;
        while ((v = vRe.exec(mesh))) {
          const a = xmlAttrs(v[1]);
          vertices.push(Number(a.x), Number(a.y), Number(a.z));
        }
        const tris = [];
        const tRe = /<triangle\b([^>]*?)\/?>/gi;
        let t;
        while ((t = tRe.exec(mesh))) {
          const a = xmlAttrs(t[1]);
          tris.push(Number(a.v1), Number(a.v2), Number(a.v3));
        }
        entry.positions = vertices;
        entry.triangles = tris;
      }
      const cRe = /<component\b([^>]*?)\/?>/gi;
      let c;
      while ((c = cRe.exec(body))) {
        const a = xmlAttrs(c[1]);
        entry.components.push({ id: a.objectid, path: attrPath(a), transform: matrixFrom(a.transform) });
      }
      store[path + '|' + attrs.id] = entry;
    }
  }

  function parse3MF(files, baseName) {
    const fflate = root.fflate;
    const textOf = (name) => fflate.strFromU8(files[name]);
    const names = Object.keys(files);
    const lookup = {};
    names.forEach((n) => { lookup[n.replace(/^\/+/, '').toLowerCase()] = n; });
    const fileFor = (path) => lookup[String(path).replace(/^\/+/, '').toLowerCase()];

    let rootPath = '';
    const relsName = fileFor('_rels/.rels');
    if (relsName) {
      const rels = textOf(relsName);
      const relRe = /<Relationship\b([^>]*?)\/?>/gi;
      let r;
      while ((r = relRe.exec(rels))) {
        const a = xmlAttrs(r[1]);
        if (a.type && /3dmodel$/i.test(a.type) && a.target) { rootPath = String(a.target).replace(/^\/+/, ''); break; }
      }
    }
    if (!rootPath || !fileFor(rootPath)) rootPath = '3D/3dmodel.model';
    if (!fileFor(rootPath)) {
      const first = names.find((n) => /\.model$/i.test(n));
      if (!first) return null;
      rootPath = first.replace(/^\/+/, '');
    }

    const store = {};
    const loaded = {};
    const loadModel = (path) => {
      const key = String(path).replace(/^\/+/, '');
      if (loaded[key]) return;
      loaded[key] = true;
      const name = fileFor(key);
      if (!name) return;
      parseModelText(textOf(name), key, store);
    };
    loadModel(rootPath);
    const rootText = textOf(fileFor(rootPath));
    // Pull in every model file the root points at, plus any others in the archive.
    names.forEach((n) => { if (/\.model$/i.test(n)) loadModel(n); });

    const buildMatch = rootText.match(/<build\b[^>]*>([\s\S]*?)<\/build>/i);
    const items = [];
    if (buildMatch) {
      const itemRe = /<item\b([^>]*?)\/?>/gi;
      let it;
      while ((it = itemRe.exec(buildMatch[1]))) {
        const a = xmlAttrs(it[1]);
        if (a.printable === '0') continue;
        items.push({ id: a.objectid, path: attrPath(a) || rootPath, transform: matrixFrom(a.transform) });
      }
    }
    if (!items.length) {
      Object.keys(store).forEach((key) => {
        if (key.indexOf(rootPath + '|') !== 0) return;
        const entry = store[key];
        if (entry.type === 'model' || entry.type === 'solidsupport') items.push({ id: entry.id, path: rootPath, transform: null });
      });
    }

    const objects = [];
    items.forEach((item, index) => {
      const positions = [];
      const indices = [];
      const emit = (entry, matrix, depth) => {
        const total = multiplyMatrix(matrix, null);
        if (entry.positions && entry.triangles) {
          const flip = determinant3(total) < 0;
          const base = positions.length / 3;
          const count = entry.positions.length / 3;
          for (let i = 0; i < count; i++) {
            const p = applyMatrix(total, entry.positions[i * 3], entry.positions[i * 3 + 1], entry.positions[i * 3 + 2]);
            // Convert z-up to the editor's y-up, and millimetres.
            const s = entry.scale;
            positions.push(p[0] * s, p[2] * s, -p[1] * s);
          }
          for (let i = 0; i + 2 < entry.triangles.length; i += 3) {
            const a = entry.triangles[i];
            const b = entry.triangles[i + 1];
            const c = entry.triangles[i + 2];
            if (!(a >= 0 && b >= 0 && c >= 0 && a < count && b < count && c < count)) continue;
            if (flip) indices.push(base + a, base + c, base + b);
            else indices.push(base + a, base + b, base + c);
          }
        }
        if (depth > 16) return;
        entry.components.forEach((comp) => {
          const path = comp.path || entry.__path;
          const child = store[(comp.path || entry.__path) + '|' + comp.id];
          if (!child) return;
          child.__path = path;
          emit(child, multiplyMatrix(comp.transform, total), depth + 1);
        });
      };
      const entry = store[item.path + '|' + item.id];
      if (!entry || entry.type === 'support') return;
      entry.__path = item.path;
      emit(entry, item.transform, 0);
      if (positions.length >= 9 && indices.length >= 3) {
        objects.push({ name: items.length > 1 ? baseName + ' ' + (index + 1) : baseName, positions, indices, color: null });
      }
    });
    return objects;
  }

  function zUpToYUp(x, y, z) {
    return [x, z, -y];
  }

  function harvest(rootObject, axis, scale) {
    const meshes = [];
    function walk(node) {
      if (node.isMesh && node.geometry && node.geometry.getAttribute('position')) meshes.push(node);
      (node.children || []).forEach(walk);
    }
    walk(rootObject);
    // Size the output once and fill it by index. Pushing three numbers per vertex
    // and cloning every geometry made big imports freeze the window.
    let vertexTotal = 0;
    let indexTotal = 0;
    meshes.forEach((mesh) => {
      const attr = mesh.geometry.getAttribute('position');
      vertexTotal += attr.count;
      indexTotal += mesh.geometry.index ? mesh.geometry.index.count : attr.count;
    });
    // These stay plain arrays: the undo history snapshots parts with JSON.stringify.
    const positions = new Array(vertexTotal * 3);
    const indices = new Array(indexTotal);
    let color = null;
    let vOut = 0;
    let iOut = 0;
    meshes.forEach((mesh) => {
      const geometry = mesh.geometry;
      const attr = geometry.getAttribute('position');
      mesh.updateWorldMatrix(true, false);
      const m = mesh.matrixWorld.elements;
      const base = vOut;
      for (let i = 0; i < attr.count; i++) {
        const px = attr.getX(i);
        const py = attr.getY(i);
        const pz = attr.getZ(i);
        const w = 1 / (m[3] * px + m[7] * py + m[11] * pz + m[15]);
        let x = (m[0] * px + m[4] * py + m[8] * pz + m[12]) * w * scale;
        let y = (m[1] * px + m[5] * py + m[9] * pz + m[13]) * w * scale;
        let z = (m[2] * px + m[6] * py + m[10] * pz + m[14]) * w * scale;
        if (axis === 'zup') {
          const t = y;
          y = z;
          z = -t;
        }
        positions[vOut * 3] = x;
        positions[vOut * 3 + 1] = y;
        positions[vOut * 3 + 2] = z;
        vOut += 1;
      }
      if (geometry.index) {
        const index = geometry.index;
        for (let i = 0; i < index.count; i++) indices[iOut++] = index.getX(i) + base;
      } else {
        for (let i = 0; i < attr.count; i++) indices[iOut++] = base + i;
      }
      if (color == null && mesh.material && mesh.material.color && mesh.material.color.getHex) {
        color = mesh.material.color.getHex();
      }
    });
    return { positions, indices, color };
  }

  // Footprint of a part on the plate, using its real mesh bounds when it has them.
  function footprintOf(part) {
    let box = null;
    try { box = worldBounds(part); } catch (err) { box = null; }
    if (box) return { minX: box.min[0], maxX: box.max[0], minZ: box.min[2], maxZ: box.max[2] };
    const hw = (part.w || 0) / 2;
    const hd = (part.d || 0) / 2;
    return { minX: (part.x || 0) - hw, maxX: (part.x || 0) + hw, minZ: (part.z || 0) - hd, maxZ: (part.z || 0) + hd };
  }

  // Find the plate position closest to the centre where a footprint of the given
  // size does not overlap anything already on the plate. Falls back to the centre
  // when the plate is full, so an import is never lost.
  function freeSpot(width, depth, bed, existing, target) {
    const goal = target || { x: 0, z: 0 };
    const parts = (existing || []).filter((part) => part && part.w > 0 && part.d > 0);
    if (!parts.length) return { x: goal.x, z: goal.z, moved: false };
    const boxes = parts.map(footprintOf);
    const gap = 3;
    const halfW = (bed.w || 220) / 2;
    const halfD = (bed.d || 220) / 2;
    const free = (x, z) => {
      if (x - width / 2 < -halfW || x + width / 2 > halfW || z - depth / 2 < -halfD || z + depth / 2 > halfD) return false;
      for (let i = 0; i < boxes.length; i++) {
        const b = boxes[i];
        if (x + width / 2 + gap > b.minX && x - width / 2 - gap < b.maxX && z + depth / 2 + gap > b.minZ && z - depth / 2 - gap < b.maxZ) return false;
      }
      return true;
    };
    if (free(goal.x, goal.z)) return { x: goal.x, z: goal.z, moved: false };
    const step = 5;
    let best = null;
    let bestDist = Infinity;
    for (let x = -halfW; x <= halfW; x += step) {
      for (let z = -halfD; z <= halfD; z += step) {
        const dist = (x - goal.x) * (x - goal.x) + (z - goal.z) * (z - goal.z);
        if (dist < bestDist && free(x, z)) {
          best = { x, z };
          bestDist = dist;
        }
      }
    }
    return best ? { x: best.x, z: best.z, moved: true } : { x: goal.x, z: goal.z, moved: false };
  }

  function placeOnBed(objects, bed, existing) {
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    objects.forEach((object) => {
      const pos = object.positions;
      for (let i = 0; i < pos.length; i += 3) {
        minX = Math.min(minX, pos[i]); maxX = Math.max(maxX, pos[i]);
        minY = Math.min(minY, pos[i + 1]); maxY = Math.max(maxY, pos[i + 1]);
        minZ = Math.min(minZ, pos[i + 2]); maxZ = Math.max(maxZ, pos[i + 2]);
      }
    });
    if (!Number.isFinite(minX)) return { parts: [], scaled: false };
    const sizeX = maxX - minX;
    const sizeY = maxY - minY;
    const sizeZ = maxZ - minZ;
    // Fit the whole import inside the plate footprint and under the build height.
    const bedW = bed.w || 220;
    const bedD = bed.d || 220;
    const bedH = bed.h || 250;
    let fit = 1;
    if (sizeX > 0) fit = Math.min(fit, (bedW * 0.92) / sizeX);
    if (sizeZ > 0) fit = Math.min(fit, (bedD * 0.92) / sizeZ);
    if (sizeY > 0) fit = Math.min(fit, (bedH * 0.98) / sizeY);
    const cx = (minX + maxX) / 2;
    const cz = (minZ + maxZ) / 2;
    const spot = freeSpot(sizeX * fit, sizeZ * fit, bed, existing);
    objects.forEach((object) => {
      const pos = object.positions;
      for (let i = 0; i < pos.length; i += 3) {
        pos[i] = (pos[i] - cx) * fit + spot.x;
        pos[i + 1] = (pos[i + 1] - minY) * fit;
        pos[i + 2] = (pos[i + 2] - cz) * fit + spot.z;
      }
    });
    const palette = [0x38bdf8, 0x818cf8, 0x34d399, 0xf472b6, 0xfbbf24, 0xf97316];
    const parts = objects.map((object, index) => {
      let pMinX = Infinity, pMinY = Infinity, pMinZ = Infinity, pMaxX = -Infinity, pMaxY = -Infinity, pMaxZ = -Infinity;
      for (let i = 0; i < object.positions.length; i += 3) {
        pMinX = Math.min(pMinX, object.positions[i]); pMaxX = Math.max(pMaxX, object.positions[i]);
        pMinY = Math.min(pMinY, object.positions[i + 1]); pMaxY = Math.max(pMaxY, object.positions[i + 1]);
        pMinZ = Math.min(pMinZ, object.positions[i + 2]); pMaxZ = Math.max(pMaxZ, object.positions[i + 2]);
      }
      const w = Math.max(0.2, pMaxX - pMinX);
      const h = Math.max(0.2, pMaxY - pMinY);
      const d = Math.max(0.2, pMaxZ - pMinZ);
      const pcx = (pMinX + pMaxX) / 2;
      const pcz = (pMinZ + pMaxZ) / 2;
      const local = [];
      for (let i = 0; i < object.positions.length; i += 3) {
        local.push(object.positions[i] - pcx, object.positions[i + 1] - pMinY, object.positions[i + 2] - pcz);
      }
      return {
        name: object.name,
        shape: 'mesh',
        w, h, d,
        x: pcx,
        y: pMinY,
        z: pcz,
        rx: 0, ry: 0, rz: 0,
        color: object.color == null ? palette[index % palette.length] : object.color,
        bevel: null,
        hollow: null,
        features: [],
        indents: [],
        pins: [],
        base: { w, h, d },
        mesh: { positions: local, indices: object.indices },
      };
    });
    return { parts, scaled: fit !== 1, scale: fit, moved: spot.moved };
  }

  function groupToObjects(group, axis, scale, baseName, perChild) {
    const nodes = perChild ? (group.children || []) : [group];
    const objects = [];
    nodes.forEach((node, index) => {
      const harvested = harvest(node, axis, scale);
      if (harvested.positions.length < 9) return;
      objects.push({
        name: nodes.length > 1 ? baseName + ' ' + (index + 1) : baseName,
        positions: harvested.positions,
        indices: harvested.indices,
        color: harvested.color,
      });
    });
    return objects;
  }

  function extensionOf(name) {
    const match = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/);
    return match ? match[1] : '';
  }

  function baseNameOf(name) {
    return String(name || 'Imported').replace(/\.[^.]+$/, '') || 'Imported';
  }

  function parseFile(filename, data, bed, existing) {
    const THREE = root.THREE;
    const ext = extensionOf(filename);
    if (ext !== 'stl' && ext !== '3mf' && ext !== 'obj') {
      return { error: "Can't import this file type. Use STL, 3MF, or OBJ." };
    }
    if (!THREE) return { error: 'The 3D tools are still loading. Try the import again.' };
    const bedSize = bed || { w: 220, d: 220, h: 250 };
    const buffer = toBuffer(data);
    try {
      let objects = [];
      if (ext === 'stl') {
        const geometry = new THREE.STLLoader().parse(buffer);
        const mesh = new THREE.Mesh(geometry);
        objects = groupToObjects(mesh, 'zup', 1, baseNameOf(filename), false);
        geometry.dispose();
      } else if (ext === 'obj') {
        const text = new TextDecoder().decode(new Uint8Array(buffer));
        const group = new THREE.OBJLoader().parse(text);
        objects = groupToObjects(group, 'yup', 1, baseNameOf(filename), true);
        if (!objects.length) objects = groupToObjects(group, 'yup', 1, baseNameOf(filename), false);
        disposeGroup(group);
      } else {
        let own = null;
        try {
          if (root.fflate) own = parse3MF(root.fflate.unzipSync(new Uint8Array(buffer)), baseNameOf(filename));
        } catch (err) { own = null; }
        if (own && own.length) {
          objects = own;
        } else {
          const scale = readUnitScale(buffer);
          const group = new THREE.ThreeMFLoader().parse(buffer);
          objects = groupToObjects(group, 'zup', scale, baseNameOf(filename), true);
          disposeGroup(group);
        }
      }
      if (!objects.length) return { error: 'That file did not contain a 3D mesh.' };
      const placed = placeOnBed(objects, bedSize, existing);
      let triangles = 0;
      placed.parts.forEach((part) => { triangles += part.mesh.indices.length / 3; });
      const scaledNote = (placed.scaled ? ' Scaled to fit the build plate.' : '') + (placed.moved ? ' Placed in free space.' : '');
      return {
        parts: placed.parts,
        message: 'Imported ' + filename + ' (' + placed.parts.length + ' part' + (placed.parts.length === 1 ? '' : 's') + ', ' + triangles + ' triangles).' + scaledNote,
      };
    } catch (err) {
      return { error: 'Could not read that file. It may be damaged or not a mesh.' };
    }
  }

  root.SnapPartMesh = {
    isReady,
    buildLocal,
    exportSTL,
    export3MF,
    splitPart,
    mergeParts,
    placeDrag,
    surfaceY,
    parseFile,
    parse3MF,
    holeLine,
    threadPreviewMesh,
    threadZone,
    lineHits,
    findFreeSpot: freeSpot,
    takeExportWarning,
    displayTriangles,
    worldBounds,
    worldToLocal,
    rotateXYZ,
    rotationAxisOf,
    rotateXYZInverse,
    dragRotationDelta,
    clearCache() { cache.clear(); cacheCounters.hits = 0; cacheCounters.misses = 0; cacheCounters.evictions = 0; },
    cacheStats() { return { size: cache.size, limit: CACHE_LIMIT, hits: cacheCounters.hits, misses: cacheCounters.misses, evictions: cacheCounters.evictions }; },
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
