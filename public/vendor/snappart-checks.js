/* Packaged-app checks. They run only when SNAPPART_FIXTURES is set. Copyright 2026 CM Polvado. Apache-2.0. */
(function () {
  function report(kind, message) {
    if (window.SnapPartBoot && window.SnapPartBoot.report) window.SnapPartBoot.report(kind, message);
  }

  function joinPath(dir, name) {
    const slash = String(dir).indexOf('\\') >= 0 ? '\\' : '/';
    return String(dir).replace(/[\\/]+$/, '') + slash + name;
  }

  function wait(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function waitRendered(count) {
    for (let i = 0; i < 200; i++) {
      const stats = window.SnapPartApp.renderedStats();
      if (stats.length >= count && stats.every((item) => item.triangles > 0)) return stats;
      await wait(50);
    }
    return window.SnapPartApp.renderedStats();
  }

  function boundsOf(part) {
    return window.SnapPartMesh.worldBounds(part);
  }

  function nearly(actual, expected, tol, label, lines) {
    if (Math.abs(actual - expected) > tol) {
      lines.push('mismatch ' + label + ' expected ' + expected + ' got ' + actual);
      return false;
    }
    return true;
  }

  async function checkFile(dir, name, expect, lines) {
    window.SnapPartApp.clearParts();
    await wait(40);
    const imported = await window.SnapPartApp.importPath(joinPath(dir, name));
    if (!imported || imported.error) {
      lines.push('import-fail ' + name + ' ' + (imported && imported.error));
      return false;
    }
    const stats = await waitRendered(expect.parts || 1);
    const parts = window.SnapPartApp.getParts();
    let ok = true;
    if (parts.length !== (expect.parts || 1)) {
      lines.push('import-fail ' + name + ' parts=' + parts.length);
      ok = false;
    }
    const rendered = stats.reduce((sum, item) => sum + item.triangles, 0);
    if (rendered < expect.minTriangles) {
      lines.push('import-fail ' + name + ' rendered=' + rendered);
      ok = false;
    }
    if (expect.exactTriangles && rendered !== expect.exactTriangles) {
      lines.push('import-fail ' + name + ' rendered=' + rendered);
      ok = false;
    }
    const boxes = parts.map((part) => boundsOf(part));
    const summary = parts.map((part, index) => {
      const box = boxes[index];
      const tri = stats[index] ? stats[index].triangles : 0;
      if (!box) return 'missing';
      return 'tris=' + tri + ' min=' + box.min.map((n) => n.toFixed(2)).join(',') + ' max=' + box.max.map((n) => n.toFixed(2)).join(',');
    }).join(' | ');
    if (expect.height && boxes[0]) ok = nearly(boxes[0].max[1] - boxes[0].min[1], expect.height, expect.tol || 1.2, name + ' height', lines) && ok;
    if (expect.width && boxes[0]) ok = nearly(boxes[0].max[0] - boxes[0].min[0], expect.width, expect.tol || 1.2, name + ' width', lines) && ok;
    if (expect.separated && parts.length >= 2) {
      const gap = Math.abs(parts[0].x - parts[1].x);
      if (gap < 10) {
        lines.push('import-fail ' + name + ' separation=' + gap);
        ok = false;
      }
    }
    const line = (ok ? 'import-ok ' : 'import-bad ') + name + ' ' + summary;
    lines.push(line);
    report(ok ? 'check' : 'error', line);
    await wait(900);
    return ok;
  }

  async function checkMerge(lines) {
    const ids = await window.SnapPartApp.seedParts([
      { name: 'A', shape: 'box', w: 30, h: 10, d: 20, x: 0, y: 0, z: 0, color: 0x38bdf8 },
      { name: 'B', shape: 'box', w: 16, h: 24, d: 16, x: 40, y: 0, z: 10, ry: 35, rz: 20, color: 0x34d399 },
      { name: 'C', shape: 'box', w: 12, h: 12, d: 40, x: -25, y: 8, z: -30, rx: 90, rz: 15, color: 0xf97316 },
    ]);
    await wait(80);
    const before = window.SnapPartApp.getParts().map((part) => boundsOf(part));
    window.SnapPartApp.combineSelected();
    await wait(80);
    const after = window.SnapPartApp.getParts();
    const stats = await waitRendered(1);
    if (after.length !== 1 || !after[0] || after[0].shape !== 'mesh') {
      lines.push('merge-fail parts=' + after.length);
      return false;
    }
    const box = boundsOf(after[0]);
    const rendered = stats.reduce((sum, item) => sum + item.triangles, 0);
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    before.forEach((item) => {
      if (!item) return;
      minX = Math.min(minX, item.min[0]); maxX = Math.max(maxX, item.max[0]);
      minY = Math.min(minY, item.min[1]); maxY = Math.max(maxY, item.max[1]);
      minZ = Math.min(minZ, item.min[2]); maxZ = Math.max(maxZ, item.max[2]);
    });
    const ok = box
      && rendered > 12
      && Math.abs(box.min[0] - minX) < 1.5
      && Math.abs(box.max[0] - maxX) < 1.5
      && Math.abs(box.min[1] - minY) < 1.5
      && Math.abs(box.max[1] - maxY) < 1.5
      && Math.abs(box.min[2] - minZ) < 1.5
      && Math.abs(box.max[2] - maxZ) < 1.5;
    const line = (ok ? 'merge-ok ' : 'merge-fail ') + 'parts=1 tris=' + rendered
      + ' min=' + (box ? box.min.map((n) => n.toFixed(2)).join(',') : '')
      + ' max=' + (box ? box.max.map((n) => n.toFixed(2)).join(',') : '')
      + ' ids=' + ids.length;
    lines.push(line);
    report(ok ? 'check' : 'error', line);
    await wait(900);
    const moved = Object.assign({}, after[0], { x: after[0].x + 15 });
    const movedBox = boundsOf(moved);
    if (!movedBox || Math.abs((movedBox.min[0] - box.min[0]) - 15) > 1) {
      lines.push('merge-fail move dx=' + (movedBox ? (movedBox.min[0] - box.min[0]) : 'none'));
      return false;
    }
    const stl = window.SnapPartMesh.exportSTL(after);
    const mf = window.SnapPartMesh.export3MF(after);
    if (!stl || stl.length < 200 || !mf || mf[0] !== 0x50) {
      lines.push('merge-fail export');
      return false;
    }
    return ok;
  }

  async function checkOllama(base, lines) {
    const preset = window.SnapPartAI.presetById('ollama');
    const url = window.SnapPartAI.normalizeBase(preset, base);
    const listed = await window.SnapPartAI.listModels({
      preset,
      baseUrl: url,
      apiKey: '',
      desktop: true,
      http: window.SnapPartDesktop.http,
    });
    if (!listed.ok || listed.models.indexOf('gemma4:12b') < 0) {
      lines.push('ollama-fail ' + (listed.message || 'no models') + ' models=' + (listed.models || []).join(','));
      return false;
    }
    const chat = await window.SnapPartAI.complete({
      preset,
      baseUrl: url,
      apiKey: '',
      model: 'gemma4:12b',
      prompt: 'make it 55mm wide',
      system: 'Reply with JSON only.',
      desktop: true,
      http: window.SnapPartDesktop.http,
      stream: window.SnapPartDesktop.stream,
      timeoutMs: 120000,
      onProgress: (p) => { if (p.phase && lines.indexOf('ollama-phase-' + p.phase) < 0) lines.push('ollama-phase-' + p.phase); },
    });
    const summary = chat && (chat.summary || '');
    const width = chat && chat.ops && chat.ops.w;
    const streamed = lines.indexOf('ollama-phase-thinking') >= 0 && lines.indexOf('ollama-phase-writing') >= 0;
    const ok = !!(chat && chat.ok && width === 55 && streamed);
    const line = (ok ? 'ollama-ok ' : 'ollama-fail ') + 'models=' + listed.models.join(',') + ' reply=' + summary + ' w=' + width + ' streamed=' + streamed;
    lines.push(line);
    report(ok ? 'check' : 'error', line);
    await wait(900);
    return ok;
  }

  async function runOnce(cfg) {
    const lines = [];
    const dir = cfg && cfg.fixtures;
    if (!dir) {
      lines.push('error fixtures missing');
      return { ok: false, lines };
    }
    let ok = true;
    ok = await checkFile(dir, 'cylinder-binary.stl', { parts: 1, minTriangles: 80, height: 30, width: 20, tol: 1.5 }, lines) && ok;
    ok = await checkFile(dir, 'cylinder-ascii.stl', { parts: 1, minTriangles: 24, height: 18, width: 16, tol: 1.5 }, lines) && ok;
    ok = await checkFile(dir, 'wedge.obj', { parts: 1, exactTriangles: 4, minTriangles: 4 }, lines) && ok;
    ok = await checkFile(dir, 'plate.3mf', { parts: 2, minTriangles: 24, separated: true }, lines) && ok;
    ok = await checkMerge(lines) && ok;
    if (cfg.ollama) ok = await checkOllama(cfg.ollama, lines) && ok;
    if (!ok) report('error', 'packaged checks failed');
    else report('check', 'packaged checks passed');
    return { ok, lines };
  }

  async function auto() {
    for (let i = 0; i < 80; i++) {
      if (window.SnapPartApp && window.SnapPartApp.ready && window.SnapPartApp.ready() && window.SnapPartDesktop && window.SnapPartDesktop.testConfig) break;
      await wait(100);
    }
    if (!window.SnapPartDesktop || !window.SnapPartDesktop.isTauri || !window.SnapPartDesktop.isTauri()) return;
    const cfg = await window.SnapPartDesktop.testConfig();
    if (!cfg || !cfg.fixtures) return;
    try {
      const result = await runOnce(cfg);
      if (!result.ok) report('error', result.lines.filter((line) => line.indexOf('fail') >= 0).join(' | '));
    } catch (err) {
      report('error', err && err.stack ? err.stack : String(err));
    }
  }

  window.SnapPartChecks = { runOnce, auto };
  auto();
})();
