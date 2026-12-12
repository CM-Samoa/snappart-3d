/* SnapPart 3D interface. Copyright 2026 CM Polvado. Apache-2.0. */
    const { useState, useEffect, useRef, useCallback } = React;

    // =========================================================================
    // CONSTANTS & PRESETS
    // =========================================================================

    const PRINTER_BEDS = {
      x2d: { name: 'Bambu Lab X2D', w: 325, d: 320, h: 325 },
      std: { name: 'Standard Bed (220×220)', w: 220, d: 220, h: 250 },
      large: { name: 'Large Format (350×320)', w: 350, d: 320, h: 325 }
    };

    // three.js gives a directional light a shadow camera that is only 10 units
    // wide, and this scene is measured in millimeters. Size it to the build volume
    // so shadows cover the whole plate, and add a depth bias and a normal bias so
    // flat faces do not shadow themselves in stripes (shadow acne).
    const fitShadowToBed = (light, bed) => {
      const reach = Math.hypot(bed.w / 2, bed.d / 2, bed.h) + 20;
      const shadow = light.shadow;
      shadow.camera.left = -reach;
      shadow.camera.right = reach;
      shadow.camera.top = reach;
      shadow.camera.bottom = -reach;
      shadow.camera.near = 1;
      shadow.camera.far = light.position.length() + reach + 20;
      shadow.camera.updateProjectionMatrix();
      shadow.bias = -0.0005;
      shadow.normalBias = 0.5;
    };

    const APP_THEMES = {
      slate: {
        label: 'Dark Slate',
        sceneBg: 0x080c14,
        plateBg: 0x111827,
        gridMajor: 0x334155,
        gridMinor: 0x1e293b,
        border: 0x38bdf8
      },
      daylight: {
        label: 'Daylight',
        sceneBg: 0xe6ecf3,
        plateBg: 0xcbd5e1,
        gridMajor: 0x64748b,
        gridMinor: 0x94a3b8,
        border: 0x0284c7
      },
      blueprint: {
        label: 'Blueprint',
        sceneBg: 0x061529,
        plateBg: 0x0a2140,
        gridMajor: 0x38bdf8,
        gridMinor: 0x164e87,
        border: 0x7dd3fc
      }
    };

    // Fastener sizes live in one table: public/vendor/snappart-fasteners.js.
    const APP_VERSION = '0.1.6';
    const FAST = window.SnapPartFasteners;
    const FASTENER_IDS = FAST.TABLE.map((row) => row.id);

    // Which way a hole goes. 'normal' bores straight into the clicked face; x, y and z bore along that axis from the clicked side.
    function holeDirectionOf(params, part) {
      const n = params.faceNormal || [0, 1, 0];
      const origin = params.origin || [0, part ? part.h : 0, 0];
      const axes = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
      const a = axes[params.axis];
      if (!a) {
        const len = Math.hypot(n[0], n[1], n[2]) || 1;
        return [-n[0] / len, -n[1] / len, -n[2] / len];
      }
      const dot = n[0] * a[0] + n[1] * a[1] + n[2] * a[2];
      let sign;
      if (Math.abs(dot) > 0.2) sign = dot > 0 ? -1 : 1;
      else {
        const c = [0, part ? part.h / 2 : 0, 0];
        const toward = (c[0] - origin[0]) * a[0] + (c[1] - origin[1]) * a[1] + (c[2] - origin[2]) * a[2];
        sign = toward >= 0 ? 1 : -1;
      }
      return [a[0] * sign, a[1] * sign, a[2] * sign];
    }

    // Sizes that follow the chosen fastener until the person edits them.
    function fastenerDefaults(id, fit, series) {
      const row = FAST.BY_ID[id];
      if (!row) return {};
      const spec = FAST.spec(id, fit, series);
      const pocket = FAST.pocketSizes(row, 0.2);
      return {
        diameter: +spec.diameter.toFixed(2),
        pitch: spec.pitch,
        threadDepth: +(row.major * 2).toFixed(1),
        cbDia: pocket.counterboreDia, cbDepth: pocket.counterboreDepth,
        csDia: pocket.countersinkDia, csAngle: row.flatAngle,
        nutAcross: pocket.hexAF, nutDepth: pocket.nutDepth,
      };
    }

    // Where a click or drag landed on a part, as a hole origin (part-local) and the face normal there.
    function holePickFromHit(part, hit) {
      const local = window.SnapPartMesh.worldToLocal(part, hit.point);
      let normal = [0, 1, 0];
      if (hit.face && hit.face.normal) {
        const nw = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
        const nl = window.SnapPartMesh.rotateXYZInverse(nw.x, nw.y, nw.z, part.rx, part.ry, part.rz);
        const len = Math.hypot(nl[0], nl[1], nl[2]) || 1;
        normal = [nl[0] / len, nl[1] / len, nl[2] / len];
      }
      return { partId: part.id, origin: local.map((v) => +v.toFixed(2)), faceNormal: normal };
    }

    // A group sitting on a part's face: y points out of the face, the part's own rotation applied. Anything added to
    // frame.drill is placed in that face's coordinates.
    function buildFaceFrame(part, origin, normal) {
      const pivot = new THREE.Group();
      pivot.position.set(part.x, (part.y || 0) + part.h / 2, part.z);
      pivot.rotation.set(THREE.MathUtils.degToRad(part.rx || 0), THREE.MathUtils.degToRad(part.ry || 0), THREE.MathUtils.degToRad(part.rz || 0), 'XYZ');
      const inner = new THREE.Group();
      inner.position.set(0, -part.h / 2, 0);
      pivot.add(inner);
      const y = new THREE.Vector3(normal[0], normal[1], normal[2]).normalize();
      const helper = Math.abs(y.y) > 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
      const x = new THREE.Vector3().crossVectors(y, helper).normalize();
      const z = new THREE.Vector3().crossVectors(x, y);
      const drill = new THREE.Group();
      drill.matrixAutoUpdate = false;
      drill.matrix.makeBasis(x, y, z);
      drill.matrix.setPosition(new THREE.Vector3(origin[0], origin[1], origin[2]));
      inner.add(drill);
      return { group: pivot, drill };
    }

    // Live preview of an outside thread: the real thread solid, drawn over the part.
    let threadPreviewKey = '';
    let threadPreviewMesh = null;
    function buildThreadPreview(part, th) {
      const key = JSON.stringify([part.w, part.d, part.h, th]);
      if (key !== threadPreviewKey) {
        threadPreviewKey = key;
        try { threadPreviewMesh = window.SnapPartMesh.threadPreviewMesh(part, th); } catch (err) { threadPreviewMesh = null; }
      }
      const pivot = new THREE.Group();
      pivot.position.set(part.x, (part.y || 0) + part.h / 2, part.z);
      pivot.rotation.set(THREE.MathUtils.degToRad(part.rx || 0), THREE.MathUtils.degToRad(part.ry || 0), THREE.MathUtils.degToRad(part.rz || 0), 'XYZ');
      const inner = new THREE.Group();
      inner.position.set(0, -part.h / 2, 0);
      pivot.add(inner);
      if (threadPreviewMesh && threadPreviewMesh.indices.length) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(threadPreviewMesh.positions), 3));
        geo.setIndex(new THREE.BufferAttribute(new Uint32Array(threadPreviewMesh.indices), 1));
        geo.computeVertexNormals();
        const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0x7c2d12, transparent: true, opacity: 0.85, depthTest: false, depthWrite: false }));
        mesh.renderOrder = 20;
        mesh.userData = { threadPreview: true };
        inner.add(mesh);
      }
      return { group: pivot, ok: !!threadPreviewMesh };
    }

    // Live preview of the hole in the 3D view: bore, thread, head recess and nut pocket, placed on the part.
    function buildHolePreview(hp, part, origin, dir, line) {
      const pivot = new THREE.Group();
      pivot.position.set(part.x, (part.y || 0) + part.h / 2, part.z);
      pivot.rotation.set(THREE.MathUtils.degToRad(part.rx || 0), THREE.MathUtils.degToRad(part.ry || 0), THREE.MathUtils.degToRad(part.rz || 0), 'XYZ');
      const inner = new THREE.Group();
      inner.position.set(0, -part.h / 2, 0);
      pivot.add(inner);
      const z = new THREE.Vector3(dir[0], dir[1], dir[2]).normalize();
      const helper = Math.abs(z.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
      const x = new THREE.Vector3().crossVectors(helper, z).normalize();
      const y = new THREE.Vector3().crossVectors(z, x);
      const tIn = line ? line.tMin : 0;
      const thickness = line ? line.thickness : part.h;
      const entry = new THREE.Vector3(origin[0], origin[1], origin[2]).addScaledVector(z, tIn);
      const drill = new THREE.Group();
      drill.matrixAutoUpdate = false;
      drill.matrix.makeBasis(x, y, z);
      drill.matrix.setPosition(entry);
      inner.add(drill);

      const soft = (color, opacity) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthTest: false, depthWrite: false });
      const along = (rBack, rFront, z0, z1, segs, material, spin) => {
        const geo = new THREE.CylinderGeometry(rFront, rBack, Math.max(0.01, z1 - z0), segs || 40);
        geo.rotateX(Math.PI / 2);
        if (spin) geo.rotateZ(spin);
        const mesh = new THREE.Mesh(geo, material);
        mesh.position.z = (z0 + z1) / 2;
        mesh.renderOrder = 20;
        return mesh;
      };
      const R = Math.max(0.3, hp.diameter / 2);
      const blind = hp.type === 'blind';
      const depth = blind ? Math.max(0.5, Math.min(hp.depth || 5, thickness)) : thickness;
      const sides = hp.shape === 'polygon' ? Math.max(3, Math.min(12, hp.sides || 6)) : 40;
      drill.add(along(R, R, -0.4, depth, sides, soft(0xf43f5e, 0.55)));
      if (hp.fit === 'thread' && hp.preset !== 'custom' && FAST.BY_ID[hp.preset]) {
        const row = FAST.BY_ID[hp.preset];
        const td = Math.min(depth, hp.threadDepth || depth);
        drill.add(along(row.major / 2, row.major / 2, 0, td, 40, soft(0xfda4af, 0.28)));
      }
      if (hp.head === 'counterbore') {
        drill.add(along(hp.cbDia / 2, hp.cbDia / 2, -0.4, Math.min(hp.cbDepth, thickness), 40, soft(0xfb923c, 0.4)));
      } else if (hp.head === 'countersink' && hp.csDia > hp.diameter) {
        const half = (hp.csAngle || 90) / 2 * Math.PI / 180;
        const cone = Math.min(thickness, (hp.csDia / 2 - R) / Math.tan(half));
        drill.add(along(hp.csDia / 2, R, 0, cone, 40, soft(0xfb923c, 0.4)));
      }
      if (hp.nut) {
        const nd = Math.min(hp.nutDepth, thickness);
        const z0 = hp.nutSide === 'exit' ? thickness - nd : -0.4;
        const z1 = hp.nutSide === 'exit' ? thickness + 0.4 : nd;
        let pocket;
        if (hp.nutShape === 'square') {
          pocket = new THREE.Mesh(new THREE.BoxGeometry(hp.nutAcross, hp.nutAcross, z1 - z0), soft(0x38bdf8, 0.4));
          pocket.position.z = (z0 + z1) / 2;
          pocket.renderOrder = 20;
        } else {
          const rc = hp.nutAcross / Math.cos(Math.PI / 6) / 2;
          pocket = along(rc, rc, z0, z1, 6, soft(0x38bdf8, 0.4), Math.PI / 2);
        }
        if (hp.nutRot) pocket.rotation.z = THREE.MathUtils.degToRad(hp.nutRot);
        drill.add(pocket);
      }
      const knob = new THREE.Mesh(new THREE.SphereGeometry(Math.max(1.6, R * 0.6), 14, 14), new THREE.MeshBasicMaterial({ color: 0xfbbf24, depthTest: false }));
      knob.renderOrder = 30;
      knob.userData = { handleType: 'holeMove' };
      drill.add(knob);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(R + 1.8, 0.7, 10, 32), new THREE.MeshBasicMaterial({ color: 0xfda4af, depthTest: false }));
      ring.renderOrder = 30;
      ring.userData = { handleType: 'holeResize' };
      drill.add(ring);
      return { group: pivot, handles: [knob, ring] };
    }

    const TOOL_BANNERS = {
      select: 'Drag parts to stack on top/below, drag any tool window header to move it, or right-click for actions.',
      add: 'Spawn a shape preset or import a real .STL file onto your build plate.',
      merge: 'Select multiple pieces (or stack them first), then click Merge into One Solid.',
      stretch: 'Drag arrows, click a spot on the part to drop a Stretch Plane, or type exact sizes.',
      rotate: 'Drag the colored X/Y/Z rings on the model, slide X/Y/Z angles, or snap to 5°/15°/45°/90°.',
      cut: 'Click, hold, and slide the glowing slicer plane directly on the 3D model, then click Split.',
      hole: 'Click any face to place, drag the center handle to move, or drag the ring to size hole width.',
      indent: 'Click the top surface to place an Indent / Pocket Dip, drag handles to widen/lengthen/deepen, or pick inverse bevel/rounded walls.',
      bevel: 'Drag the purple corner handle on the 3D part or use the slider/input to set edge radius.',
      hollow: 'Drag the cyan cross-section handle on the 3D part to slide wall thickness or rib spacing.',
      mirror: 'Duplicate an exact copy or create a symmetrical left/right mirror part in 1 click.',
      export: 'Verify printer bed fit, check Any-Printer Safe tolerances, and export .3MF or .STL.'
    };

    // =========================================================================
    // REUSABLE PAIRED SLIDER + DIRECT NUMERIC INPUT COMPONENT
    // =========================================================================

    function SliderWithInput({
      label,
      valueMm,
      minMm,
      maxMm,
      stepMm = 0.5,
      unit = 'mm',
      isRawUnit = false,
      suffix = '',
      accentClass = 'text-sky-300',
      onChangeMm,
      testId,
      decimals
    }) {
      const factor = isRawUnit ? 1 : (unit === 'in' ? 1 / 25.4 : 1);
      const places = decimals != null ? (isRawUnit ? decimals : (unit === 'in' ? decimals + 2 : decimals)) : (isRawUnit ? 1 : (unit === 'in' ? 3 : 1));
      const displayVal = +(valueMm * factor).toFixed(places);
      const displayMin = +(minMm * factor).toFixed(places);
      const displayMax = +(maxMm * factor).toFixed(places);
      const displayStep = +(stepMm * factor).toFixed(isRawUnit ? 1 : (unit === 'in' ? 3 : 2));

      const [draft, setDraft] = useState(String(displayVal));

      useEffect(() => {
        setDraft(String(displayVal));
      }, [displayVal]);

      const commitTyped = (rawStr) => {
        const parsed = parseFloat(rawStr);
        if (!isNaN(parsed)) {
          const backToMm = parsed / factor;
          const clamped = Math.max(minMm, Math.min(maxMm, backToMm));
          onChangeMm(clamped);
        } else {
          setDraft(String(displayVal));
        }
      };

      return (
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-300 text-[11px] font-medium truncate">{label}</span>
            <div className="flex items-center bg-slate-950 border border-slate-700/90 focus-within:border-sky-400 rounded-lg px-2 py-0.5">
              <input
                type="number"
                data-testid={`field-${label}`}
                step={displayStep || 0.1}
                min={displayMin}
                max={displayMax}
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value);
                  const val = parseFloat(e.target.value);
                  if (!isNaN(val)) {
                    const mmVal = Math.max(minMm, Math.min(maxMm, val / factor));
                    onChangeMm(mmVal);
                  }
                }}
                onBlur={(e) => commitTyped(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); commitTyped(e.target.value); } }}
                className={`w-16 bg-transparent text-right font-mono-num text-xs font-semibold focus:outline-none ${accentClass}`}
              />
              <span className="text-[10px] text-slate-400 ml-1 font-mono-num">
                {suffix || (isRawUnit ? '' : unit)}
              </span>
            </div>
          </div>
          <input
            type="range"
            data-testid={testId || ('range-' + label)}
            min={minMm}
            max={maxMm}
            step={stepMm}
            value={Math.max(minMm, Math.min(maxMm, valueMm))}
            onChange={(e) => onChangeMm(parseFloat(e.target.value))}
            className="w-full h-1.5 bg-slate-800 rounded-lg"
          />
        </div>
      );
    }

    // =========================================================================
    // MAIN SNAPBUILD 3D APPLICATION
    // =========================================================================

    const SHORTCUT_ACTIONS = [
      { id: 'undo', label: 'Undo', combos: ['Ctrl+Z'] },
      { id: 'redo', label: 'Redo', combos: ['Ctrl+Y', 'Ctrl+Shift+Z'] },
      { id: 'copy', label: 'Copy', combos: ['Ctrl+C'] },
      { id: 'paste', label: 'Paste', combos: ['Ctrl+V'] },
      { id: 'duplicate', label: 'Duplicate', combos: ['Ctrl+D'] },
      { id: 'selectAll', label: 'Select all', combos: ['Ctrl+A'] },
      { id: 'cancel', label: 'Deselect or cancel the tool', combos: ['Esc'] },
      { id: 'delete', label: 'Delete', combos: ['Delete', 'Backspace'] },
      { id: 'apply', label: 'Apply', combos: ['Enter'] },
      { id: 'move', label: 'Move', combos: ['M', 'W'] },
      { id: 'rotate', label: 'Rotate', combos: ['R', 'E'] },
      { id: 'scale', label: 'Scale', combos: ['S'] },
      { id: 'frame', label: 'Frame selection', combos: ['F'] },
      { id: 'viewTop', label: 'Top view', combos: ['1', 'Numpad1'] },
      { id: 'viewFront', label: 'Front view', combos: ['2', 'Numpad2'] },
      { id: 'viewRight', label: 'Right view', combos: ['3', 'Numpad3'] },
      { id: 'viewIso', label: 'Isometric view', combos: ['4', 'Numpad4'] },
      { id: 'combine', label: 'Combine', combos: ['Ctrl+G'] },
      { id: 'hole', label: 'Hole', combos: ['H'] },
      { id: 'thread', label: 'Add thread', combos: ['T'] },
      { id: 'cut', label: 'Cut / split', combos: ['C'] },
      { id: 'indent', label: 'Indent', combos: ['I'] },
      { id: 'bevel', label: 'Round edges', combos: ['B'] },
      { id: 'hollow', label: 'Hollow', combos: ['K'] },
      { id: 'mirror', label: 'Mirror', combos: ['X'] },
      { id: 'new', label: 'New project', combos: ['Ctrl+N'] },
      { id: 'open', label: 'Open project', combos: ['Ctrl+O'] },
      { id: 'save', label: 'Save project', combos: ['Ctrl+S'] },
      { id: 'saveAs', label: 'Save project as', combos: ['Ctrl+Shift+S'] },
      { id: 'export', label: 'Export', combos: ['Ctrl+E'] },
      { id: 'nudgeLeft', label: 'Nudge left', combos: ['ArrowLeft'] },
      { id: 'nudgeRight', label: 'Nudge right', combos: ['ArrowRight'] },
      { id: 'nudgeForward', label: 'Nudge forward', combos: ['ArrowUp'] },
      { id: 'nudgeBack', label: 'Nudge back', combos: ['ArrowDown'] },
      { id: 'nudgeLeftBig', label: 'Nudge left, large step', combos: ['Shift+ArrowLeft'] },
      { id: 'nudgeRightBig', label: 'Nudge right, large step', combos: ['Shift+ArrowRight'] },
      { id: 'nudgeForwardBig', label: 'Nudge forward, large step', combos: ['Shift+ArrowUp'] },
      { id: 'nudgeBackBig', label: 'Nudge back, large step', combos: ['Shift+ArrowDown'] },
      { id: 'layFlat', label: 'Lay flat', combos: ['L'] },
      { id: 'import', label: 'Import', combos: ['Ctrl+I'] },
      { id: 'cheat', label: 'Shortcut cheat sheet', combos: ['?'] }
    ];

    function defaultShortcutMap() {
      const map = {};
      SHORTCUT_ACTIONS.forEach((action) => { map[action.id] = action.combos.slice(); });
      return map;
    }

    function loadShortcutMap() {
      const map = defaultShortcutMap();
      try {
        const saved = JSON.parse(localStorage.getItem('snappart.shortcuts') || 'null');
        if (!saved || typeof saved !== 'object') return map;
        SHORTCUT_ACTIONS.forEach((action) => {
          if (Array.isArray(saved[action.id])) map[action.id] = saved[action.id].map(String);
        });
      } catch (err) { /* keep defaults */ }
      return map;
    }

    function eventCombo(e) {
      const key = e.key;
      if (!key || key === 'Control' || key === 'Shift' || key === 'Alt' || key === 'Meta') return '';
      const mods = [];
      if (e.ctrlKey || e.metaKey) mods.push('Ctrl');
      if (e.altKey) mods.push('Alt');
      let main = key;
      if (e.code && e.code.indexOf('Numpad') === 0) main = e.code;
      else if (main === ' ') main = 'Space';
      else if (main === 'Escape') main = 'Esc';
      else if (main.length === 1) main = main.toUpperCase();
      if (e.shiftKey && main !== '?') mods.push('Shift');
      return mods.concat(main).join('+');
    }

    function snapshotParts(parts) {
      return JSON.stringify(parts || [], (key, value) => (ArrayBuffer.isView(value) ? Array.from(value) : value));
    }

    function sceneStamp(parts) {
      return (parts || []).map((part) => ({
        id: part.id,
        name: part.name,
        shape: part.shape,
        x: part.x, y: part.y, z: part.z,
        rx: part.rx || 0, ry: part.ry || 0, rz: part.rz || 0,
        w: part.w, h: part.h, d: part.d,
        features: (part.features || []).length,
        indents: (part.indents || []).length,
        hollow: part.hollow ? part.hollow.mode : '',
        tris: part.mesh && part.mesh.indices ? part.mesh.indices.length / 3 : 0
      }));
    }

    function SnapBuildApp() {
      const [theme, setTheme] = useState('slate'); // 'slate' | 'daylight' | 'blueprint'
      const [unit, setUnit] = useState('mm');
      const [bedKey, setBedKey] = useState('x2d');
      const [magnetSnap, setMagnetSnap] = useState(true);
      const [safeMode, setSafeMode] = useState(true);
      const [showGrid, setShowGrid] = useState(true);
      const [gridSpacing, setGridSpacing] = useState(10); // 10 | 5 | 2 mm
      const [xrayMode, setXrayMode] = useState(false);
      const [stackMode, setStackMode] = useState('top'); // 'top' | 'below' | 'bed'
      const [handPanMode, setHandPanMode] = useState(false);
      // File menu and the open project
      const [docName, setDocName] = useState('Untitled');
      const [docPath, setDocPath] = useState('');
      const [docDirty, setDocDirty] = useState(false);
      const [fileMenuOpen, setFileMenuOpen] = useState(false);
      const [recentFiles, setRecentFiles] = useState([]);
      const [unsavedAsk, setUnsavedAsk] = useState(null);
      const docMountedRef = useRef(false);
      const docQuietRef = useRef(false);
      const docRef = useRef({ dirty: false, path: '', name: 'Untitled' });
      docRef.current = { dirty: docDirty, path: docPath, name: docName };
      const [camSettings, setCamSettings] = useState(() => {
        const base = { zoomSpeed: 1, panSpeed: 1 };
        try {
          const saved = JSON.parse(localStorage.getItem('snappart.camera') || 'null');
          if (saved) {
            const z = Number(saved.zoomSpeed);
            const pn = Number(saved.panSpeed);
            if (z >= 0.2 && z <= 4) base.zoomSpeed = z;
            if (pn >= 0.2 && pn <= 4) base.panSpeed = pn;
          }
        } catch (err) { /* keep defaults */ }
        return base;
      });
      const [camPanelOpen, setCamPanelOpen] = useState(false);
      useEffect(() => {
        try { localStorage.setItem('snappart.camera', JSON.stringify(camSettings)); } catch (err) { /* storage full */ }
      }, [camSettings]);
      const [activeTool, setActiveTool] = useState('select');
      const [contextMenu, setContextMenu] = useState(null);

      // Movable, Resizable & Edge-Auto-Sizing Tool Menus State
      const [inspectorLayout, setInspectorLayout] = useState({
        floating: false,
        autoH: true,
        x: Math.max(20, window.innerWidth - 404),
        y: 76,
        w: 384,
        h: Math.max(360, window.innerHeight - 96)
      });
      const [stackPillPos, setStackPillPos] = useState({ x: 16, y: 112 });
      // Which snap target the dragged panel is over: 'dock', 'ai', 'edge' or null.
      const [dockHint, setDockHint] = useState(null);
      const [aiPanelPos, setAiPanelPos] = useState({
        x: Math.max(20, window.innerWidth - 740),
        y: 76,
        w: 320,
        h: 330
      });
      const inspectorLayoutRef = useRef(null);
      const ollamaOpenRef = useRef(false);
      const panelDragRef = useRef(null);
      const panelResizeRef = useRef(null);

      const nextId = () => `part_${idCounterRef.current++}`;

      const fmtDim = (mmVal, decimals = 1) => {
        if (unit === 'in') {
          return (mmVal / 25.4).toFixed(decimals === 0 ? 2 : decimals);
        }
        return Number(mmVal).toFixed(decimals);
      };

      const showToast = useCallback((msg) => {
        setToastMsg(msg);
        clearTimeout(window._snapToastTimer);
        window._snapToastTimer = setTimeout(() => setToastMsg(null), 2600);
      }, []);

      const [parts, setParts] = useState([]);
      const [selectedIds, setSelectedIds] = useState([]);
      const historySeq = useRef(1);
      const historyRef = useRef([{ id: 1, label: 'Empty plate', icon: '●', parts: '[]' }]);
      const cursorRef = useRef(0);
      const gestureRef = useRef(null);
      const keepRef = useRef(false);
      const restoreRef = useRef(false);
      const [historyTick, setHistoryTick] = useState(0);
      const [historyLimit, setHistoryLimit] = useState(() => {
        const saved = Number(localStorage.getItem('snappart.historyLimit'));
        return saved >= 10 && saved <= 300 ? saved : 80;
      });
      const limitRef = useRef(historyLimit);
      limitRef.current = historyLimit;
      const [shortcutMap, setShortcutMap] = useState(loadShortcutMap);
      const shortcutMapRef = useRef(shortcutMap);
      shortcutMapRef.current = shortcutMap;
      const [shortcutsOpen, setShortcutsOpen] = useState(false);
      const [cheatOpen, setCheatOpen] = useState(false);
      const [captureId, setCaptureId] = useState(null);
      const [shortcutConflict, setShortcutConflict] = useState(null);
      const captureRef = useRef(null);
      captureRef.current = captureId;
      const clipboardRef = useRef([]);

      const [toastMsg, setToastMsg] = useState(null);
      const [dropActive, setDropActive] = useState(false);
      // 'ok', 'unavailable' (WebGL could not start) or 'lost' (the GPU reset the context).
      const [glStatus, setGlStatus] = useState('ok');
      // In the stacked dock: show both sections, or give one of them the whole column.
      const [dockView, setDockView] = useState('both');
      const [snapHud, setSnapHud] = useState(null);
      const [showExportModal, setShowExportModal] = useState(false);

      // Add Shape Parameters
      const [addParams, setAddParams] = useState({ shape: 'box', w: 64, d: 44, h: 20 });

      // Stretch Tool
      const [stretchParams, setStretchParams] = useState({
        mode: 'middle',
        planeAxis: 'x',
        planePos: 0,
        planeStretchDelta: 24,
        clickToPlacePlane: false
      });

      // Rotate Tool
      const [rotateParams, setRotateParams] = useState({
        snapEnabled: true,
        snapStep: 15
      });

      // Cut / Split Tool
      const [cutParams, setCutParams] = useState({
        orientation: 'vertical',
        shape: 'straight',
        offset: 0,
        angle: 0,
        joint: 'friction',
        pinCount: 2,
        clearance: 0.35
      });

      // Hole & Mount Tool
      const [holeParams, setHoleParams] = useState(() => ({
        type: 'through',
        depth: 8,
        preset: 'M4',
        fit: 'normal',
        series: 'coarse',
        shape: 'round',
        sides: 6,
        head: 'none',
        nut: false,
        nutShape: 'hex',
        nutSide: 'exit',
        nutRot: 0,
        axis: 'normal',
        partId: null,
        origin: null,
        faceNormal: [0, 1, 0],
        ...fastenerDefaults('M4', 'normal', 'coarse'),
      }));

      // Outside threads on cylinders
      const [threadParams, setThreadParams] = useState({
        preset: 'M6', series: 'coarse', fit: 'normal', diameter: 6, pitch: null, length: 12, start: 'top', offset: 0,
      });

      // Indent / Pocket Dip Tool
      const [indentParams, setIndentParams] = useState({
        shape: 'rect',
        profile: 'chamfer',
        w: 32,
        d: 22,
        depth: 4.0,
        edgeRadius: 2.0,
        partId: null,
        origin: null,
        faceNormal: [0, 1, 0]
      });

      // Round / Bevel Tool
      const [bevelParams, setBevelParams] = useState({
        style: 'round',
        radius: 2.5
      });

      // Hollow & Rib Tool
      const [hollowParams, setHollowParams] = useState({
        mode: 'hollow',
        wall: 2.4,
        ribCount: 3
      });

      // Local Ollama AI Drawer State
      const [ollamaOpen, setOllamaOpen] = useState(false);
      ollamaOpenRef.current = ollamaOpen;
      const [panelsStacked, setPanelsStacked] = useState(() => {
        try { return localStorage.getItem('snappart.panels') === 'stacked'; } catch (err) { return false; }
      });
      const [ollamaUrl, setOllamaUrl] = useState('http://localhost:11434');
      const [ollamaModels, setOllamaModels] = useState([]);
      const [selectedModel, setSelectedModel] = useState('');
      const [ollamaStatus, setOllamaStatus] = useState('offline');
      const [aiPrompt, setAiPrompt] = useState('');
      const [aiLogs, setAiLogs] = useState([
        { role: 'assistant', text: 'Select any object and tell me what to change (e.g., "make it 90mm wide", "add a 30x20x4mm chamfered pocket indent", "hollow with 2.4mm walls", "round edges 3mm", or "add an M5 hole").' }
      ]);
      const [aiBusy, setAiBusy] = useState(false);
      // How far a running AI request is: { startedAt, phase: 'waiting' | 'thinking' | 'writing', thinkingChars, contentChars }.
      const [aiProgress, setAiProgress] = useState(null);
      const [aiTick, setAiTick] = useState(0);
      // One notice instead of the same failure over and over.
      const [aiFailNotice, setAiFailNotice] = useState(null);
      const aiFailRef = useRef({ message: '', count: 0 });
      const aiRunRef = useRef(0);
      const [aiSettingsOpen, setAiSettingsOpen] = useState(false);
      const [aiKey, setAiKey] = useState('');
      const [showAiKey, setShowAiKey] = useState(false);
      const [aiKeyStore, setAiKeyStore] = useState('local');
      const [aiModelChoices, setAiModelChoices] = useState([]);
      const [aiSettingsMsg, setAiSettingsMsg] = useState('');
      const [aiImage, setAiImage] = useState(null);
      const [meshEpoch, setMeshEpoch] = useState(0);
      const [aiSettings, setAiSettings] = useState(() => {
        try {
          const saved = JSON.parse(localStorage.getItem('snappart.ai.settings') || 'null');
          if (saved && saved.providerId) return saved;
        } catch (err) { /* keep defaults */ }
        return { providerId: 'ollama', urls: {}, models: {} };
      });

      // Three.js Refs
      const mountRef = useRef(null);
      const fileInputRef = useRef(null);
      const projectInputRef = useRef(null);
      const closeGuardRef = useRef(null);
      const aiImageInputRef = useRef(null);
      const importBytesRef = useRef(async () => null);
      const keyLightRef = useRef(null);
      const sceneRef = useRef(null);
      const cameraRef = useRef(null);
      const rendererRef = useRef(null);
      const glLoseRef = useRef(null);
      const bedGroupRef = useRef(null);
      const partsGroupRef = useRef(null);
      const gizmoGroupRef = useRef(null);
      const snapGroupRef = useRef(null);
      const gizmoHandlesRef = useRef([]);
      const idCounterRef = useRef(1);

      const camStateRef = useRef({
        target: new THREE.Vector3(0, 14, 0),
        radius: 315,
        theta: Math.PI / 4,
        phi: Math.PI / 3.15,
        // Where wheel zoom and panning are heading. The camera glides toward these.
        goalRadius: null,
        goalTarget: null,
      });

      const stateRef = useRef({});
      const actionsRef = useRef({});
      stateRef.current = {
        theme, unit, bedKey, magnetSnap, safeMode, showGrid, gridSpacing, xrayMode,
        stackMode, handPanMode, camSettings, threadParams, activeTool, parts, selectedIds,
        stretchParams, rotateParams, cutParams, holeParams, indentParams, bevelParams, hollowParams,
        addParams, showExportModal, aiSettingsOpen, shortcutsOpen, cheatOpen, aiSettings, aiKey, aiImage
      };

      // Sync body CSS class & Three.js scene background when theme mood changes
      useEffect(() => {
        document.body.classList.remove('theme-daylight', 'theme-blueprint');
        if (theme === 'daylight') document.body.classList.add('theme-daylight');
        if (theme === 'blueprint') document.body.classList.add('theme-blueprint');

        const tCfg = APP_THEMES[theme] || APP_THEMES.slate;
        if (sceneRef.current) {
          sceneRef.current.background = new THREE.Color(tCfg.sceneBg);
          sceneRef.current.fog = new THREE.FogExp2(tCfg.sceneBg, 0.00075);
        }
      }, [theme]);

      useEffect(() => {
        let live = true;
        const ready = window.SnapPartManifoldReady;
        if (ready && ready.then) {
          ready.then(() => { if (live) setMeshEpoch((n) => n + 1); }).catch(() => {
            showToast('3D modeling tools failed to start.');
          });
        }
        return () => { live = false; };
      }, [showToast]);

      useEffect(() => {
        try { localStorage.setItem('snappart.ai.settings', JSON.stringify(aiSettings)); } catch (err) { /* storage full */ }
      }, [aiSettings]);

      useEffect(() => {
        try { localStorage.setItem('snappart.panels', panelsStacked ? 'stacked' : 'split'); } catch (err) { /* storage full */ }
      }, [panelsStacked]);

      useEffect(() => {
        let live = true;
        const provider = aiSettings.providerId || 'ollama';
        const stored = localStorage.getItem('snappart.ai.key.' + provider) || '';
        setAiKey(stored);
        setAiKeyStore(stored ? 'local' : 'none');
        const desktop = window.SnapPartDesktop;
        if (desktop && desktop.isTauri()) {
          desktop.keyGet(provider).then((result) => {
            if (!live || !result || !result.ok || !result.value) return;
            setAiKey(result.value);
            setAiKeyStore('keychain');
            try { localStorage.removeItem('snappart.ai.key.' + provider); } catch (err) { /* ignore */ }
          });
        }
        return () => { live = false; };
      }, [aiSettings.providerId]);

      // Any change to the plate marks the project as unsaved. Loading a project or starting a new one sets docQuietRef first,
      // so that the very change that loaded it does not count.
      useEffect(() => {
        if (!docMountedRef.current) { docMountedRef.current = true; return; }
        if (docQuietRef.current) { docQuietRef.current = false; return; }
        setDocDirty(true);
      }, [parts, bedKey]);

      useEffect(() => {
        if (!fileMenuOpen) return undefined;
        const onEsc = (e) => { if (e.key === 'Escape') setFileMenuOpen(false); };
        window.addEventListener('keydown', onEsc);
        return () => window.removeEventListener('keydown', onEsc);
      }, [fileMenuOpen]);

      useEffect(() => {
        document.title = (docDirty ? '\u2022 ' : '') + docName + ' \u2014 SnapPart 3D';
      }, [docName, docDirty]);

      useEffect(() => {
        refreshRecent();
        const desktop = window.SnapPartDesktop;
        let live = true;
        let off = null;
        if (desktop && desktop.isTauri() && desktop.onCloseRequested) {
          desktop.onCloseRequested((event) => (closeGuardRef.current ? closeGuardRef.current(event) : undefined)).then((unlisten) => {
            if (live) off = unlisten; else if (unlisten) unlisten();
          });
        }
        return () => { live = false; if (off) off(); };
      }, []);

      useEffect(() => {
        document.documentElement.dataset.lastToast = toastMsg || '';
        document.documentElement.dataset.partCount = String(parts.length);
      }, [toastMsg, parts.length]);

      useEffect(() => {
        const typingTarget = (el) => {
          if (!el) return false;
          const tag = el.tagName;
          return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
        };
        const onKeyDown = (e) => {
          const actions = actionsRef.current;
          if (captureRef.current) {
            const combo = eventCombo(e);
            if (!combo) return;
            e.preventDefault();
            e.stopPropagation();
            if (combo === 'Esc') {
              actions.cancelCapture && actions.cancelCapture();
              return;
            }
            actions.assignShortcut && actions.assignShortcut(captureRef.current, combo);
            return;
          }
          const combo = eventCombo(e);
          if (!combo) return;
          const map = shortcutMapRef.current || {};
          let actionId = '';
          SHORTCUT_ACTIONS.forEach((action) => {
            if (actionId) return;
            if ((map[action.id] || []).indexOf(combo) >= 0) actionId = action.id;
          });
          if (!actionId) return;
          // New, Open and Save work from inside a number box too.
          const fileAction = actionId === 'new' || actionId === 'open' || actionId === 'save' || actionId === 'saveAs';
          if (typingTarget(e.target) && !fileAction) return;
          if (e.repeat && actionId !== 'undo' && actionId !== 'redo' && actionId.indexOf('nudge') !== 0) return;
          e.preventDefault();
          if (actions.runShortcut) actions.runShortcut(actionId, e);
        };
        const onKeyUp = (e) => {
          if (!e.key || e.key.indexOf('Arrow') !== 0) return;
          if (actionsRef.current.closeHistory) {
            setTimeout(() => actionsRef.current.closeHistory && actionsRef.current.closeHistory(), 0);
          }
        };
        window.addEventListener('keydown', onKeyDown);
        window.addEventListener('keyup', onKeyUp);
        return () => {
          window.removeEventListener('keydown', onKeyDown);
          window.removeEventListener('keyup', onKeyUp);
        };
      }, []);

      // Dropping a model file on the window imports it. The desktop window turns
      // off Tauri's own file drop (dragDropEnabled is false), so without these
      // handlers the webview would open the dropped file and replace the app.
      useEffect(() => {
        const hasFiles = (e) => {
          const types = e.dataTransfer && e.dataTransfer.types;
          if (!types) return false;
          for (let i = 0; i < types.length; i++) {
            if (types[i] === 'Files') return true;
          }
          return false;
        };
        let depth = 0;
        const onDragEnter = (e) => {
          if (!hasFiles(e)) return;
          e.preventDefault();
          depth += 1;
          setDropActive(true);
        };
        const onDragOver = (e) => {
          if (!hasFiles(e)) return;
          e.preventDefault();
          if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
        };
        const onDragLeave = (e) => {
          if (!hasFiles(e)) return;
          depth = Math.max(0, depth - 1);
          if (depth === 0) setDropActive(false);
        };
        const onDrop = async (e) => {
          if (!hasFiles(e)) return;
          e.preventDefault();
          depth = 0;
          setDropActive(false);
          // Read the list now: the browser empties it once this handler returns.
          const files = Array.from(e.dataTransfer.files || []);
          for (const file of files) {
            try {
              const bytes = new Uint8Array(await file.arrayBuffer());
              await importBytesRef.current(file.name, bytes);
            } catch (err) {
              showToast('Could not read ' + file.name + '.');
            }
          }
        };
        window.addEventListener('dragenter', onDragEnter);
        window.addEventListener('dragover', onDragOver);
        window.addEventListener('dragleave', onDragLeave);
        window.addEventListener('drop', onDrop);
        return () => {
          window.removeEventListener('dragenter', onDragEnter);
          window.removeEventListener('dragover', onDragOver);
          window.removeEventListener('dragleave', onDragLeave);
          window.removeEventListener('drop', onDrop);
        };
      }, [showToast]);

      const primaryPart = parts.find(p => p.id === selectedIds[selectedIds.length - 1]) || null;

      // =========================================================================
      // MOVABLE, RESIZABLE & EDGE-AUTO-SIZING TOOL PANEL ENGINE
      // =========================================================================

      inspectorLayoutRef.current = inspectorLayout;
      const PANEL_TOUCH = { touchAction: 'none' };
      const DRAG_THRESHOLD = 5;

      // Keep the pointer stream on the grabbed element, so a drag that leaves the
      // window, or a touch that the system takes over, still ends cleanly.
      const capturePointer = (e) => {
        try {
          if (e.currentTarget && e.currentTarget.setPointerCapture && e.pointerId != null) {
            e.currentTarget.setPointerCapture(e.pointerId);
          }
        } catch (err) { /* synthetic events have no active pointer */ }
      };

      // The real on-screen box of a panel. The stored x, y and width of a docked
      // panel are stale (it sits in the layout, not at those numbers), so drags and
      // undocking start from where the panel actually is.
      const panelRect = (key) => {
        const id = key === 'inspector' ? 'dock' : key === 'aiPanel' ? 'ai-floating' : null;
        const node = id ? document.querySelector('[data-testid="' + id + '"]') : null;
        return node ? node.getBoundingClientRect() : null;
      };

      // Lowest y a floating panel may reach: just above the history bar at the bottom of the window.
      const bottomLimit = () => {
        const bar = document.querySelector('[data-testid="timeline"]');
        const top = bar ? bar.getBoundingClientRect().top : window.innerHeight - 64;
        return Math.round(top - 8);
      };

      const startPanelDrag = (e, targetKey, currentX, currentY, widthPx = 360) => {
        if (e.button != null && e.button > 0) return;
        if (e.target.closest('button') || e.target.closest('input') || e.target.closest('select')) return;
        e.preventDefault();
        e.stopPropagation();
        capturePointer(e);
        const rect = panelRect(targetKey);
        panelDragRef.current = {
          targetKey,
          startMouseX: e.clientX,
          startMouseY: e.clientY,
          origX: rect ? rect.left : currentX,
          origY: rect ? rect.top : currentY,
          origW: rect ? rect.width : widthPx,
          origH: rect ? rect.height : 0,
          widthPx: rect ? rect.width : widthPx,
          moved: false
        };
      };

      // Grab bars on all four edges and four corners of a floating panel.
      const resizeHandles = (key, layout, tone) => {
        const hover = tone === 'purple' ? 'hover:bg-purple-400/50' : 'hover:bg-sky-400/50';
        const bars = [
          ['n', 'left-3 right-3 top-0 h-1.5 cursor-ns-resize', 'Drag top edge'],
          ['s', 'left-3 right-3 bottom-0 h-1.5 cursor-ns-resize', 'Drag bottom edge'],
          ['w', 'left-0 top-3 bottom-3 w-1.5 cursor-ew-resize', 'Drag left edge'],
          ['e', 'right-0 top-3 bottom-3 w-1.5 cursor-ew-resize', 'Drag right edge'],
        ];
        const corners = [
          ['nw', 'left-0 top-0 cursor-nwse-resize'],
          ['ne', 'right-0 top-0 cursor-nesw-resize'],
          ['sw', 'left-0 bottom-0 cursor-nesw-resize'],
          ['se', 'right-0 bottom-0 cursor-nwse-resize'],
        ];
        return (
          <>
            {bars.map(([dir, cls, title]) => (
              <div key={dir} data-testid={'resize-' + key + '-' + dir} onPointerDown={(e) => startPanelResize(e, key, dir, layout)} style={PANEL_TOUCH}
                title={title + ' to resize'} className={`absolute ${cls} ${hover} transition z-40`} />
            ))}
            {corners.map(([dir, cls]) => (
              <div key={dir} data-testid={'resize-' + key + '-' + dir} onPointerDown={(e) => startPanelResize(e, key, dir, layout)} style={PANEL_TOUCH}
                title="Drag corner to resize" className={`absolute ${cls} w-3.5 h-3.5 ${hover} transition z-40`} />
            ))}
          </>
        );
      };

      const startPanelResize = (e, targetKey, direction, currentLayout) => {
        if (e.button != null && e.button > 0) return;
        e.preventDefault();
        e.stopPropagation();
        capturePointer(e);
        const rect = panelRect(targetKey);
        panelResizeRef.current = {
          targetKey,
          direction,
          startMouseX: e.clientX,
          startMouseY: e.clientY,
          origX: rect ? rect.left : currentLayout.x,
          origY: rect ? rect.top : currentLayout.y,
          origW: rect ? rect.width : currentLayout.w,
          origH: rect ? rect.height : currentLayout.h
        };
      };

      // Double-clicking the header floats or docks the panel. Floating starts from
      // where the panel is now and is sized to stay inside the window.
      const toggleDockFloat = () => {
        setInspectorLayout(prev => {
          if (prev.floating) return { ...prev, floating: false };
          const rect = panelRect('inspector');
          const y = Math.max(66, Math.min(rect ? rect.top : prev.y, bottomLimit() - 220));
          const w = Math.min(rect ? rect.width : prev.w, window.innerWidth - 16);
          const x = Math.max(8, Math.min(window.innerWidth - w - 8, rect ? rect.left : prev.x));
          // Floats at the size of its contents, never taller than the room above the history bar.
          return { ...prev, floating: true, autoH: true, x: Math.round(x), y: Math.round(y), w: Math.round(w) };
        });
      };

      useEffect(() => {
        const onMove = (e) => {
          const res = panelResizeRef.current;
          if (res) {
            const dx = e.clientX - res.startMouseX;
            const dy = e.clientY - res.startMouseY;
            const minW = 280;
            const minH = 160;
            const docked = res.targetKey === 'inspector' && !inspectorLayoutRef.current.floating;
            if (docked) {
              const maxW = Math.min(680, window.innerWidth - 40);
              const w = res.direction.includes('w') ? res.origW - dx : res.origW + dx;
              setInspectorLayout(prev => ({ ...prev, w: Math.round(Math.max(minW, Math.min(maxW, w))) }));
              return;
            }
            // Any edge or corner: the edge that is not being dragged stays where it is.
            const dir = res.direction;
            let left = res.origX;
            let right = res.origX + res.origW;
            let top = res.origY;
            let bottom = res.origY + res.origH;
            if (dir.includes('e')) right = Math.max(left + minW, Math.min(window.innerWidth - 8, right + dx));
            if (dir.includes('w')) left = Math.max(8, Math.min(right - minW, left + dx));
            if (dir.includes('s')) bottom = Math.max(top + minH, Math.min(bottomLimit(), bottom + dy));
            if (dir.includes('n')) top = Math.max(66, Math.min(bottom - minH, top + dy));
            const heightChanged = dir.includes('n') || dir.includes('s');
            const next = { x: Math.round(left), y: Math.round(top), w: Math.round(right - left), h: Math.round(bottom - top) };
            if (res.targetKey === 'inspector') {
              setInspectorLayout(prev => ({ ...prev, ...next, autoH: heightChanged ? false : prev.autoH }));
            } else if (res.targetKey === 'aiPanel') {
              setAiPanelPos(prev => ({ ...prev, ...next }));
            }
            return;
          }

          const drag = panelDragRef.current;
          if (!drag) return;
          const dx = e.clientX - drag.startMouseX;
          const dy = e.clientY - drag.startMouseY;
          // A click on the header must not undock or move the panel.
          if (!drag.moved) {
            if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
            drag.moved = true;
          }
          const maxW = window.innerWidth - Math.min(drag.widthPx, 240);
          const maxH = bottomLimit() - 80;
          const nextX = Math.max(8, Math.min(maxW, drag.origX + dx));
          const nextY = Math.max(66, Math.min(maxH, drag.origY + dy));

          // Light up the thing the panel would snap onto if let go here.
          const over = (id, pad) => {
            const node = document.querySelector('[data-testid="' + id + '"]');
            if (!node) return false;
            const b = node.getBoundingClientRect();
            return e.clientX >= b.left - pad && e.clientX <= b.right + pad && e.clientY >= b.top - pad && e.clientY <= b.bottom + pad;
          };
          let hint = null;
          if (drag.targetKey === 'aiPanel' && over('dock', 24)) hint = 'dock';
          else if (drag.targetKey === 'inspector' && over('ai-floating', 24)) hint = 'ai';
          else if (drag.targetKey !== 'stackPill' && (e.clientX >= window.innerWidth - 28 || e.clientX <= 24)) hint = 'edge';
          setDockHint(prev => (prev === hint ? prev : hint));

          if (drag.targetKey === 'inspector') {
            setInspectorLayout(prev => {
              const baseW = prev.floating ? prev.w : Math.min(drag.origW || prev.w, window.innerWidth - 16);
              const room = Math.max(160, bottomLimit() - nextY);
              return { ...prev, floating: true, autoH: prev.floating ? prev.autoH : true, x: nextX, y: nextY, w: Math.round(baseW), h: Math.min(prev.floating ? prev.h : (drag.origH || prev.h), room) };
            });
          } else if (drag.targetKey === 'stackPill') {
            setStackPillPos({ x: nextX, y: nextY });
          } else if (drag.targetKey === 'aiPanel') {
            setAiPanelPos(prev => ({ ...prev, x: nextX, y: nextY, h: Math.max(200, Math.min(prev.h, bottomLimit() - nextY)) }));
          }
        };

        const onUp = (e) => {
          panelResizeRef.current = null;
          const drag = panelDragRef.current;
          setDockHint(null);
          if (!drag) return;
          // A cancelled pointer (touch taken over, window lost focus) just stops. A
          // click that never moved past the threshold must not dock or snap either.
          if (e && (e.type === 'pointercancel' || e.type === 'blur' || e.type === 'lostpointercapture') || !drag.moved) {
            panelDragRef.current = null;
            return;
          }
          const over = (id, pad) => {
            const node = document.querySelector('[data-testid="' + id + '"]');
            if (!node || !e) return false;
            const b = node.getBoundingClientRect();
            return e.clientX >= b.left - pad && e.clientX <= b.right + pad && e.clientY >= b.top - pad && e.clientY <= b.bottom + pad;
          };

          if (drag.targetKey === 'inspector') {
            // Let go over the floating AI panel and the two stack together.
            if (over('ai-floating', 24) && ollamaOpenRef.current) setPanelsStacked(true);
            setInspectorLayout(prev => {
              if (prev.floating && prev.x + prev.w >= window.innerWidth - 32) {
                return { ...prev, floating: false, w: Math.min(440, Math.max(320, prev.w)) };
              }
              if (prev.floating && prev.x <= 24) {
                const y = 76;
                return { ...prev, floating: true, autoH: false, x: 12, y, h: Math.max(220, bottomLimit() - y) };
              }
              return prev;
            });
          } else if (drag.targetKey === 'aiPanel') {
            // Anywhere over the dock, with a margin, snaps AI Help into it.
            if (over('dock', 24)) setPanelsStacked(true);
            setAiPanelPos(prev => {
              let snappedX = prev.x;
              let snappedH = prev.h;
              if (prev.x + prev.w >= window.innerWidth - 28) {
                snappedX = Math.max(12, window.innerWidth - prev.w - 12);
              } else if (prev.x <= 24) {
                snappedX = 12;
              }
              if (prev.y + prev.h >= bottomLimit() - 28) {
                snappedH = Math.max(240, bottomLimit() - prev.y);
              }
              return { ...prev, x: snappedX, h: snappedH };
            });
          }
          panelDragRef.current = null;
        };

        // Keep a floating panel fully inside the window after the window changes size.
        const fitPanel = (prev) => {
          const w = Math.min(prev.w, Math.max(200, window.innerWidth - 16));
          const x = Math.max(8, Math.min(window.innerWidth - w - 8, prev.x));
          const y = Math.max(66, Math.min(Math.max(66, window.innerHeight - 160), prev.y));
          const room = Math.max(160, bottomLimit() - y);
          const h = Math.min(prev.h, room);
          return { ...prev, x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
        };
        const onWindowResize = () => {
          setInspectorLayout(prev => (prev.floating ? fitPanel(prev) : prev));
          setAiPanelPos(prev => fitPanel(prev));
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
        window.addEventListener('blur', onUp);
        window.addEventListener('resize', onWindowResize);
        return () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
          window.removeEventListener('blur', onUp);
          window.removeEventListener('resize', onWindowResize);
        };
      }, []);

      const resetAllPanelPositions = () => {
        setInspectorLayout({
          floating: false,
          autoH: true,
          x: Math.max(20, window.innerWidth - 404),
          y: 76,
          w: 384,
          h: Math.max(240, bottomLimit() - 76)
        });
        setStackPillPos({ x: 16, y: 112 });
        setAiPanelPos({
          x: Math.max(20, window.innerWidth - 740),
          y: 76,
          w: 320,
          h: 330
        });
        showToast('Reset all tool windows & sizes to default');
      };

      // =========================================================================
      // UNDO / REDO & SAMPLE SCENE
      // =========================================================================

      const publishHistory = useCallback(() => setHistoryTick((n) => n + 1), []);

      const notePartIds = (list) => {
        (list || []).forEach((part) => {
          const n = Number(String(part.id || '').replace(/\D/g, ''));
          if (n >= idCounterRef.current) idCounterRef.current = n + 1;
        });
      };

      const openHistoryStep = useCallback((label, icon, keep) => {
        if (gestureRef.current && keepRef.current && keep) return;
        if (cursorRef.current < historyRef.current.length - 1) {
          historyRef.current = historyRef.current.slice(0, cursorRef.current + 1);
        }
        const id = ++historySeq.current;
        const step = { id, label: label || 'Edit', icon: icon || '•', parts: snapshotParts(stateRef.current.parts) };
        let next = historyRef.current.concat(step);
        const limit = limitRef.current || 80;
        if (next.length > limit) next = next.slice(next.length - limit);
        historyRef.current = next;
        cursorRef.current = next.length - 1;
        gestureRef.current = { id };
        keepRef.current = !!keep;
        publishHistory();
      }, [publishHistory]);

      const pushUndo = useCallback((label, icon, keep) => {
        openHistoryStep(label, icon, keep);
      }, [openHistoryStep]);

      const closeHistory = useCallback(() => {
        const gesture = gestureRef.current;
        keepRef.current = false;
        if (!gesture) return;
        const steps = historyRef.current;
        const index = steps.findIndex((step) => step.id === gesture.id);
        const prev = index > 0 ? steps[index - 1] : null;
        if (index >= 0 && prev && steps[index].parts === prev.parts) {
          historyRef.current = steps.filter((step) => step.id !== gesture.id);
          cursorRef.current = historyRef.current.length - 1;
        }
        gestureRef.current = null;
        publishHistory();
      }, [publishHistory]);

      const scrubHistory = useCallback((index) => {
        const steps = historyRef.current;
        if (index < 0 || index >= steps.length || index === cursorRef.current) return;
        gestureRef.current = null;
        keepRef.current = false;
        cursorRef.current = index;
        restoreRef.current = true;
        const restored = JSON.parse(steps[index].parts);
        notePartIds(restored);
        setParts(restored);
        setSelectedIds(restored.length ? [restored[restored.length - 1].id] : []);
        publishHistory();
      }, [publishHistory]);

      const undo = () => scrubHistory(cursorRef.current - 1);
      const redo = () => scrubHistory(cursorRef.current + 1);

      useEffect(() => {
        if (restoreRef.current) {
          restoreRef.current = false;
          return;
        }
        const gesture = gestureRef.current;
        if (!gesture) return;
        const json = snapshotParts(parts);
        historyRef.current = historyRef.current.map((step) => (step.id === gesture.id ? { ...step, parts: json } : step));
        if (!keepRef.current) {
          const steps = historyRef.current;
          const index = steps.findIndex((step) => step.id === gesture.id);
          const prev = index > 0 ? steps[index - 1] : null;
          if (index >= 0 && prev && steps[index].parts === prev.parts) {
            historyRef.current = steps.filter((step) => step.id !== gesture.id);
            cursorRef.current = historyRef.current.length - 1;
          }
          gestureRef.current = null;
        }
        publishHistory();
      }, [parts, publishHistory]);

      useEffect(() => {
        try { localStorage.setItem('snappart.historyLimit', String(historyLimit)); } catch (err) { /* storage full */ }
        if (historyRef.current.length > historyLimit) {
          historyRef.current = historyRef.current.slice(historyRef.current.length - historyLimit);
          cursorRef.current = Math.min(cursorRef.current, historyRef.current.length - 1);
          publishHistory();
        }
      }, [historyLimit, publishHistory]);

      const clearPlate = () => {
        if (!stateRef.current.parts.length) return;
        pushUndo('Clear plate', '○');
        setParts([]);
        setSelectedIds([]);
        showToast('Cleared the build plate');
      };

      // =========================================================================
      // ROTATION HELPERS (CENTER-PRESERVING X/Y/Z & SNAP TO NEAREST FACE)
      // =========================================================================

      const getRotatedHalfExtents = (part, rxDeg = part.rx || 0, ryDeg = part.ry || 0, rzDeg = part.rz || 0) => {
        const euler = new THREE.Euler(
          THREE.MathUtils.degToRad(rxDeg),
          THREE.MathUtils.degToRad(ryDeg),
          THREE.MathUtils.degToRad(rzDeg),
          'XYZ'
        );
        const m = new THREE.Matrix4().makeRotationFromEuler(euler);
        const e = m.elements;
        const hw = part.w / 2, hh = part.h / 2, hd = part.d / 2;
        return {
          hx: Math.abs(e[0]) * hw + Math.abs(e[4]) * hh + Math.abs(e[8]) * hd,
          hy: Math.abs(e[1]) * hw + Math.abs(e[5]) * hh + Math.abs(e[9]) * hd,
          hz: Math.abs(e[2]) * hw + Math.abs(e[6]) * hh + Math.abs(e[10]) * hd
        };
      };

      const updatePartRotation = (partId, axisKey, rawDeg, recordHistory = false) => {
        const rp = stateRef.current.rotateParams;
        let deg = rawDeg;
        if (rp.snapEnabled && rp.snapStep > 0) {
          deg = Math.round(deg / rp.snapStep) * rp.snapStep;
        }
        deg = +(((deg + 180) % 360 + 360) % 360 - 180).toFixed(1);
        if (recordHistory) pushUndo('Rotate', '↻');
        setParts(prev => prev.map(p => (p.id === partId ? { ...p, [axisKey]: deg } : p)));
      };

      const snapRotationToNearestFace = (partId) => {
        const p = stateRef.current.parts.find(item => item.id === partId);
        if (!p) return;
        pushUndo('Lay flat', '▭');
        const snap90 = (val) => {
          const snapped = Math.round((val || 0) / 90) * 90;
          return ((snapped + 180) % 360 + 360) % 360 - 180;
        };
        const rx = snap90(p.rx);
        const ry = snap90(p.ry);
        const rz = snap90(p.rz);
        const ext = getRotatedHalfExtents(p, rx, ry, rz);
        const restY = Math.max(0, +(ext.hy - p.h / 2).toFixed(2));
        setParts(prev => prev.map(item => (item.id === partId ? { ...item, rx, ry, rz, y: restY } : item)));
        showToast('Snapped flat to nearest 90° face on bed');
      };

      // =========================================================================
      // THREE.JS INITIALIZATION & LAPTOP TRACKPAD GESTURES
      // =========================================================================

      // Smooth zoom and pan. Input moves the goal; every frame the camera closes part of the gap.
      const camBasis = (c) => {
        const forward = new THREE.Vector3(
          -Math.sin(c.phi) * Math.sin(c.theta),
          -Math.cos(c.phi),
          -Math.sin(c.phi) * Math.cos(c.theta)
        );
        const right = new THREE.Vector3(Math.cos(c.theta), 0, -Math.sin(c.theta));
        const up = new THREE.Vector3().crossVectors(right, forward).normalize();
        return { forward, right, up };
      };
      const camGoal = () => {
        const c = camStateRef.current;
        if (c.goalRadius == null) c.goalRadius = c.radius;
        if (!c.goalTarget) c.goalTarget = c.target.clone();
        return c;
      };
      const clearCamGoal = () => {
        const c = camStateRef.current;
        c.goalRadius = null;
        c.goalTarget = null;
      };
      // Point under a screen position, on the plane through the goal target that faces the camera.
      const pointUnderCursor = (clientX, clientY, c) => {
        const cam = cameraRef.current;
        const dom = mountRef.current;
        if (!cam || !dom) return null;
        const rect = dom.getBoundingClientRect();
        const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
        const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
        const basis = camBasis(c);
        const goalTarget = c.goalTarget || c.target;
        const goalRadius = c.goalRadius == null ? c.radius : c.goalRadius;
        const eye = goalTarget.clone().addScaledVector(basis.forward, -goalRadius);
        const halfH = Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2);
        const dir = basis.forward.clone()
          .addScaledVector(basis.right, ndcX * halfH * cam.aspect)
          .addScaledVector(basis.up, ndcY * halfH)
          .normalize();
        const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(basis.forward.clone().negate(), goalTarget);
        const hit = new THREE.Vector3();
        return new THREE.Ray(eye, dir).intersectPlane(plane, hit) ? hit : null;
      };
      // Scale the view about the point under the cursor so that point stays where it is on screen.
      const zoomBy = (factor, clientX, clientY) => {
        const c = camGoal();
        const nextRadius = Math.max(20, Math.min(1800, c.goalRadius * factor));
        const real = nextRadius / c.goalRadius;
        const point = pointUnderCursor(clientX, clientY, c);
        if (point) {
          const offset = c.goalTarget.clone().sub(point);
          c.goalTarget.copy(point).addScaledVector(offset, real);
        }
        c.goalRadius = nextRadius;
      };
      const panBy = (dxPx, dyPx) => {
        const c = camGoal();
        const cam = cameraRef.current;
        const dom = mountRef.current;
        if (!cam || !dom) return;
        const basis = camBasis(c);
        const perPixel = (2 * c.goalRadius * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2)) / Math.max(200, dom.clientHeight);
        const speed = stateRef.current.camSettings ? stateRef.current.camSettings.panSpeed : 1;
        c.goalTarget.addScaledVector(basis.right, -dxPx * perPixel * speed);
        c.goalTarget.addScaledVector(basis.up, dyPx * perPixel * speed);
      };
      let lastCamStep = 0;
      const stepCamera = () => {
        const c = camStateRef.current;
        if (c.goalRadius == null && !c.goalTarget) { lastCamStep = 0; return; }
        const now = performance.now();
        const dt = lastCamStep ? Math.min(0.1, (now - lastCamStep) / 1000) : 1 / 60;
        lastCamStep = now;
        const k = 1 - Math.exp(-dt / 0.075);
        let moving = false;
        if (c.goalRadius != null) {
          const gap = c.goalRadius - c.radius;
          if (Math.abs(gap) < 0.05) { c.radius = c.goalRadius; c.goalRadius = null; } else { c.radius += gap * k; moving = true; }
        }
        if (c.goalTarget) {
          const gap = c.goalTarget.clone().sub(c.target);
          if (gap.length() < 0.02) { c.target.copy(c.goalTarget); c.goalTarget = null; } else { c.target.addScaledVector(gap, k); moving = true; }
        }
        updateCamera();
        if (!moving) lastCamStep = 0;
      };

      // XYZ orientation indicator: a small overlay that follows the camera.
      const AXIS_DEFS = [
        { id: 'x', sign: 1, v: [1, 0, 0], color: '#ef4444', label: 'X', theta: Math.PI / 2, phi: Math.PI / 2 },
        { id: '-x', sign: -1, v: [-1, 0, 0], color: '#ef4444', label: '-X', theta: -Math.PI / 2, phi: Math.PI / 2 },
        { id: 'y', sign: 1, v: [0, 1, 0], color: '#22c55e', label: 'Y', theta: null, phi: 0.05 },
        { id: '-y', sign: -1, v: [0, -1, 0], color: '#22c55e', label: '-Y', theta: null, phi: Math.PI - 0.05 },
        { id: 'z', sign: 1, v: [0, 0, 1], color: '#3b82f6', label: 'Z', theta: 0, phi: Math.PI / 2 },
        { id: '-z', sign: -1, v: [0, 0, -1], color: '#3b82f6', label: '-Z', theta: Math.PI, phi: Math.PI / 2 },
      ];
      const axisGizmoRef = useRef({});
      const updateAxisGizmo = (cam) => {
        const els = axisGizmoRef.current;
        if (!cam || !els) return;
        const e = cam.matrixWorld.elements;
        AXIS_DEFS.forEach((def) => {
          const el = els[def.id];
          if (!el) return;
          const v = def.v;
          const sx = v[0] * e[0] + v[1] * e[1] + v[2] * e[2];
          const sy = -(v[0] * e[4] + v[1] * e[5] + v[2] * e[6]);
          const depth = v[0] * e[8] + v[1] * e[9] + v[2] * e[10];
          const x = 50 + sx * 30;
          const y = 50 + sy * 30;
          el.line.setAttribute('x2', x.toFixed(1));
          el.line.setAttribute('y2', y.toFixed(1));
          el.dot.setAttribute('transform', 'translate(' + x.toFixed(1) + ' ' + y.toFixed(1) + ')');
          el.dot.setAttribute('opacity', depth >= -0.05 ? '1' : '0.55');
          el.dot.dataset.sx = x.toFixed(1);
          el.dot.dataset.sy = y.toFixed(1);
          el.dot.dataset.depth = depth.toFixed(3);
        });
      };
      const snapViewToAxis = (def) => {
        const c = camStateRef.current;
        if (def.theta != null) c.theta = def.theta;
        c.phi = def.phi;
        updateCamera();
      };

      const updateCamera = useCallback(() => {
        const cam = cameraRef.current;
        if (!cam) return;
        const c = camStateRef.current;
        // Full orbit: from straight above to straight below the plate.
        c.phi = Math.max(0.05, Math.min(Math.PI - 0.05, c.phi));
        c.radius = Math.max(20, Math.min(1800, c.radius));
        cam.position.x = c.target.x + c.radius * Math.sin(c.phi) * Math.sin(c.theta);
        cam.position.y = c.target.y + c.radius * Math.cos(c.phi);
        cam.position.z = c.target.z + c.radius * Math.sin(c.phi) * Math.cos(c.theta);
        cam.lookAt(c.target);
        // Seen from underneath, the plate turns see-through so the bottom of a part
        // can be inspected.
        const bedNode = bedGroupRef.current;
        if (bedNode) {
          const under = cam.position.y < 0;
          bedNode.children.forEach((node) => {
            if (!node.userData || !node.userData.isBed || !node.material) return;
            node.material.transparent = under;
            node.material.opacity = under ? 0.16 : 1;
            node.material.depthWrite = !under;
          });
        }
      }, []);

      const setCameraPreset = (preset) => {
        const c = camStateRef.current;
        clearCamGoal();
        c.target.set(0, 14, 0);
        if (preset === 'front') { c.theta = 0; c.phi = Math.PI / 2 - 0.05; c.radius = 300; }
        else if (preset === 'top') { c.theta = 0; c.phi = 0.12; c.radius = 335; }
        else if (preset === 'side') { c.theta = Math.PI / 2; c.phi = Math.PI / 2 - 0.05; c.radius = 300; }
        else { c.theta = Math.PI / 4; c.phi = Math.PI / 3.15; c.radius = 315; }
        updateCamera();
      };

      useEffect(() => {
        const container = mountRef.current;
        if (!container) return;

        const scene = new THREE.Scene();
        scene.background = new THREE.Color(0x080c14);
        scene.fog = new THREE.FogExp2(0x080c14, 0.00075);

        const startW = container.clientWidth || 800;
        const startH = container.clientHeight || 600;
        const camera = new THREE.PerspectiveCamera(42, startW / startH, 0.5, 5000);
        let renderer;
        const failGl = (err) => {
          const detail = err && err.message ? String(err.message) : 'WebGL could not start';
          setGlStatus('unavailable');
          if (window.SnapPartBoot && window.SnapPartBoot.report) window.SnapPartBoot.report('error', 'webgl unavailable: ' + detail);
        };
        try {
          renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
        } catch (err) {
          // Retry once without antialiasing and the GPU preference, which is enough
          // to start on some remote desktops and older drivers.
          try {
            renderer = new THREE.WebGLRenderer({ antialias: false });
          } catch (second) {
            failGl(second);
            return;
          }
        }
        if (!renderer.getContext()) {
          failGl(null);
          return;
        }
        setGlStatus('ok');
        renderer.setSize(startW, startH);
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        container.appendChild(renderer.domElement);

        scene.add(new THREE.AmbientLight(0xdbeafe, 0.65));
        const keyLight = new THREE.DirectionalLight(0xffffff, 0.85);
        keyLight.position.set(170, 290, 190);
        keyLight.castShadow = true;
        keyLight.shadow.mapSize.width = 2048;
        keyLight.shadow.mapSize.height = 2048;
        fitShadowToBed(keyLight, PRINTER_BEDS[bedKey] || PRINTER_BEDS.std);
        keyLightRef.current = keyLight;
        scene.add(keyLight);

        const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.35);
        rimLight.position.set(-180, 130, -160);
        scene.add(rimLight);

        const bedGroup = new THREE.Group();
        const partsGroup = new THREE.Group();
        const gizmoGroup = new THREE.Group();
        const snapGroup = new THREE.Group();
        scene.add(bedGroup, partsGroup, gizmoGroup, snapGroup);

        sceneRef.current = scene;
        cameraRef.current = camera;
        rendererRef.current = renderer;
        bedGroupRef.current = bedGroup;
        partsGroupRef.current = partsGroup;
        gizmoGroupRef.current = gizmoGroup;
        snapGroupRef.current = snapGroup;

        updateCamera();

        let animId;
        let contextLost = false;
        const animate = () => {
          animId = requestAnimationFrame(animate);
          if (!contextLost) renderer.render(scene, camera);
          stepCamera();
          updateAxisGizmo(camera);
        };
        animate();
        const onContextLost = (event) => {
          // Without preventDefault the browser never restores the context.
          event.preventDefault();
          contextLost = true;
          setGlStatus('lost');
          if (window.SnapPartBoot && window.SnapPartBoot.report) window.SnapPartBoot.report('error', 'webgl context lost');
        };
        const onContextRestored = () => {
          contextLost = false;
          setGlStatus('ok');
        };
        glLoseRef.current = renderer.getContext().getExtension('WEBGL_lose_context');
        renderer.domElement.addEventListener('webglcontextlost', onContextLost, false);
        renderer.domElement.addEventListener('webglcontextrestored', onContextRestored, false);

        renderer.domElement.style.width = '100%';
        renderer.domElement.style.height = '100%';
        let resizeFrame = 0;
        let lastResizeW = 0;
        let lastResizeH = 0;
        let lastRatio = 0;
        const handleResize = () => {
          if (resizeFrame) cancelAnimationFrame(resizeFrame);
          resizeFrame = requestAnimationFrame(() => {
            resizeFrame = 0;
            const width = container.clientWidth;
            const height = container.clientHeight;
            const ratio = Math.min(window.devicePixelRatio || 1, 2);
            // Moving the window to a screen with a different scale changes the pixel
            // ratio but not the size, so the ratio is part of the dedupe.
            if (!width || !height || (width === lastResizeW && height === lastResizeH && ratio === lastRatio)) return;
            lastResizeW = width;
            lastResizeH = height;
            lastRatio = ratio;
            camera.aspect = width / height;
            camera.updateProjectionMatrix();
            renderer.setPixelRatio(ratio);
            renderer.setSize(width, height, false);
          });
        };
        handleResize();
        window.addEventListener('resize', handleResize);
        const resizeObserver = new ResizeObserver(handleResize);
        resizeObserver.observe(container);
        // A resolution media query fires when the pixel ratio changes, for example
        // when the window moves to another monitor or the display scale is changed.
        let ratioQuery = null;
        const watchRatio = () => {
          if (ratioQuery) ratioQuery.removeEventListener('change', onRatioChange);
          ratioQuery = window.matchMedia ? window.matchMedia('(resolution: ' + (window.devicePixelRatio || 1) + 'dppx)') : null;
          if (ratioQuery) ratioQuery.addEventListener('change', onRatioChange);
        };
        const onRatioChange = () => {
          handleResize();
          watchRatio();
        };
        watchRatio();

        return () => {
          cancelAnimationFrame(animId);
          keyLightRef.current = null;
          renderer.domElement.removeEventListener('webglcontextlost', onContextLost, false);
          renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored, false);
          if (ratioQuery) ratioQuery.removeEventListener('change', onRatioChange);
          window.removeEventListener('resize', handleResize);
          resizeObserver.disconnect();
          scene.traverse((node) => {
            if (node.geometry && node.geometry.dispose) node.geometry.dispose();
            const material = node.material;
            if (Array.isArray(material)) material.forEach((item) => item && item.dispose && item.dispose());
            else if (material && material.dispose) material.dispose();
          });
          renderer.dispose();
          if (renderer.forceContextLoss) renderer.forceContextLoss();
          if (renderer.domElement.parentNode === container) {
            container.removeChild(renderer.domElement);
          }
        };
      }, [updateCamera]);

      // Rebuild Printer Bed + Toggleable Grid
      useEffect(() => {
        const bedGroup = bedGroupRef.current;
        if (!bedGroup) return;
        while (bedGroup.children.length) {
          const child = bedGroup.children[0];
          bedGroup.remove(child);
          child.traverse((node) => {
            if (node.geometry && node.geometry.dispose) node.geometry.dispose();
            const material = node.material;
            if (Array.isArray(material)) material.forEach((item) => item && item.dispose && item.dispose());
            else if (material && material.dispose) material.dispose();
          });
        }

        const bed = PRINTER_BEDS[bedKey];
        if (keyLightRef.current) fitShadowToBed(keyLightRef.current, bed);
        const tCfg = APP_THEMES[theme] || APP_THEMES.slate;
        const plate = new THREE.Mesh(
          new THREE.BoxGeometry(bed.w, 3, bed.d),
          new THREE.MeshStandardMaterial({ color: tCfg.plateBg, roughness: 0.78, metalness: 0.14 })
        );
        plate.position.y = -1.5;
        plate.receiveShadow = true;
        plate.userData.isBed = true;
        bedGroup.add(plate);
        updateCamera();

        if (showGrid) {
          const divisions = Math.max(4, Math.round(bed.w / gridSpacing));
          const grid = new THREE.GridHelper(bed.w, divisions, tCfg.gridMajor, tCfg.gridMinor);
          grid.scale.z = bed.d / bed.w;
          grid.position.y = 0.05;
          bedGroup.add(grid);
        }

        const borderPts = [
          new THREE.Vector3(-bed.w / 2, 0.25, -bed.d / 2),
          new THREE.Vector3(bed.w / 2, 0.25, -bed.d / 2),
          new THREE.Vector3(bed.w / 2, 0.25, bed.d / 2),
          new THREE.Vector3(-bed.w / 2, 0.25, bed.d / 2),
          new THREE.Vector3(-bed.w / 2, 0.25, -bed.d / 2)
        ];
        bedGroup.add(new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(borderPts),
          new THREE.LineBasicMaterial({ color: tCfg.border })
        ));
      }, [bedKey, showGrid, gridSpacing, theme, updateCamera]);

      // =========================================================================
      // BUILD 3D MESHES & DIRECT SLIDE GIZMOS
      // =========================================================================

      const buildIndentPocketVisual = (ind, part, isPreview = false) => {
        const indGroup = new THREE.Group();
        const iw = Math.min(part.w - 3, Math.max(4, ind.w));
        const id = Math.min(part.d - 3, Math.max(4, ind.d));
        const depth = Math.min(part.h - 1.2, Math.max(0.8, ind.depth));
        const cx = Math.max(-part.w / 2 + iw / 2 + 1, Math.min(part.w / 2 - iw / 2 - 1, ind.offsetX || 0));
        const cz = Math.max(-part.d / 2 + id / 2 + 1, Math.min(part.d / 2 - id / 2 - 1, ind.offsetZ || 0));

        const baseColor = new THREE.Color(part.color);
        const floorColor = isPreview ? new THREE.Color(0xf97316) : baseColor.clone().multiplyScalar(0.42);
        const slopeColor = isPreview ? new THREE.Color(0xfbbf24) : baseColor.clone().multiplyScalar(0.66);

        const wallInset = ind.profile === 'straight'
          ? 0
          : Math.min(iw * 0.36, id * 0.36, Math.max(0.8, ind.edgeRadius || depth * 0.75));
        const botW = Math.max(2, iw - wallInset * 2);
        const botD = Math.max(2, id - wallInset * 2);

        if (ind.shape === 'circle') {
          const topR = Math.min(iw, id) / 2;
          const botR = Math.max(1, topR - wallInset);
          const cavityGeo = new THREE.CylinderGeometry(botR, topR, depth, 32, 1, true);
          const cavityMat = new THREE.MeshStandardMaterial({
            color: slopeColor,
            roughness: 0.45,
            side: THREE.BackSide,
            transparent: isPreview,
            opacity: isPreview ? 0.65 : 1
          });
          const cavityWall = new THREE.Mesh(cavityGeo, cavityMat);
          cavityWall.position.y = part.h - depth / 2 + 0.05;
          indGroup.add(cavityWall);

          const floorDisc = new THREE.Mesh(
            new THREE.CircleGeometry(botR, 32),
            new THREE.MeshStandardMaterial({ color: floorColor, roughness: 0.55 })
          );
          floorDisc.rotation.x = -Math.PI / 2;
          floorDisc.position.y = part.h - depth + 0.08;
          indGroup.add(floorDisc);
        } else {
          // Rectangular or Pill Pocket Dip with Inverse Bevel / Chamfer or Rounded Bowl Slope
          const floorGeo = new THREE.BoxGeometry(botW, 0.3, botD);
          const floorMesh = new THREE.Mesh(
            floorGeo,
            new THREE.MeshStandardMaterial({
              color: floorColor,
              roughness: 0.55,
              transparent: isPreview,
              opacity: isPreview ? 0.75 : 1
            })
          );
          floorMesh.position.y = part.h - depth + 0.15;
          indGroup.add(floorMesh);

          // 4 Sloped / Chamfered / Rounded Interior Wall Panels
          const wallMat = new THREE.MeshStandardMaterial({
            color: slopeColor,
            roughness: 0.42,
            side: THREE.DoubleSide,
            transparent: isPreview,
            opacity: isPreview ? 0.58 : 1
          });

          const buildQuad = (pts) => {
            const g = new THREE.BufferGeometry();
            const verts = new Float32Array([
              ...pts[0], ...pts[1], ...pts[2],
              ...pts[0], ...pts[2], ...pts[3]
            ]);
            g.setAttribute('position', new THREE.BufferAttribute(verts, 3));
            g.computeVertexNormals();
            return new THREE.Mesh(g, wallMat);
          };

          const yTop = part.h + 0.06;
          const yBot = part.h - depth + 0.15;
          const tL = -iw / 2, tR = iw / 2, tF = id / 2, tB = -id / 2;
          const bL = -botW / 2, bR = botW / 2, bF = botD / 2, bB = -botD / 2;

          // Front, Back, Left, Right inverse-bevel slopes
          indGroup.add(buildQuad([[tL, yTop, tF], [tR, yTop, tF], [bR, yBot, bF], [bL, yBot, bF]]));
          indGroup.add(buildQuad([[tR, yTop, tB], [tL, yTop, tB], [bL, yBot, bB], [bR, yBot, bB]]));
          indGroup.add(buildQuad([[tL, yTop, tB], [tL, yTop, tF], [bL, yBot, bF], [bL, yBot, bB]]));
          indGroup.add(buildQuad([[tR, yTop, tF], [tR, yTop, tB], [bR, yBot, bB], [bR, yBot, bF]]));

          // Extra rounded mid-step ring when profile is 'rounded'
          if (ind.profile === 'rounded') {
            const midRing = new THREE.LineSegments(
              new THREE.EdgesGeometry(new THREE.BoxGeometry((iw + botW) / 2, 0.1, (id + botD) / 2)),
              new THREE.LineBasicMaterial({ color: isPreview ? 0xfef08a : 0x38bdf8 })
            );
            midRing.position.y = (yTop + yBot) / 2;
            indGroup.add(midRing);
          }
        }

        // Crisp rim outline on top surface
        const rimGeo = ind.shape === 'circle'
          ? new THREE.EdgesGeometry(new THREE.CylinderGeometry(Math.min(iw, id) / 2, Math.min(iw, id) / 2, 0.1, 32))
          : new THREE.EdgesGeometry(new THREE.BoxGeometry(iw, 0.1, id));
        const rimLine = new THREE.LineSegments(
          rimGeo,
          new THREE.LineBasicMaterial({ color: isPreview ? 0xfb923c : 0x0f172a })
        );
        rimLine.position.y = part.h + 0.12;
        indGroup.add(rimLine);

        indGroup.position.set(cx, 0, cz);
        return indGroup;
      };

      const rebuildSceneAndGizmos = useCallback(() => {
        const partsGroup = partsGroupRef.current;
        const gizmoGroup = gizmoGroupRef.current;
        if (!partsGroup || !gizmoGroup) return;

        const releaseNode = (rootNode) => {
          rootNode.traverse((node) => {
            if (node.geometry && node.geometry.dispose) node.geometry.dispose();
            const material = node.material;
            if (Array.isArray(material)) material.forEach((item) => item && item.dispose && item.dispose());
            else if (material && material.dispose) material.dispose();
          });
        };
        while (partsGroup.children.length) {
          const child = partsGroup.children[0];
          partsGroup.remove(child);
          releaseNode(child);
        }
        while (gizmoGroup.children.length) {
          const child = gizmoGroup.children[0];
          gizmoGroup.remove(child);
          releaseNode(child);
        }
        gizmoHandlesRef.current = [];

        parts.forEach((part, partOrder) => {
          const group = new THREE.Group();
          group.userData.partId = part.id;
          const isSelected = selectedIds.includes(part.id);

          const mat = new THREE.MeshStandardMaterial({
            color: new THREE.Color(part.color),
            roughness: 0.36,
            metalness: 0.12,
            transparent: xrayMode,
            opacity: xrayMode ? 0.36 : 1.0,
            depthWrite: !xrayMode,
            // Parts that share a face (stacked, or deliberately overlapped) would
            // fight over it frame to frame. A tiny depth nudge per part makes the
            // later part win every time, so the face is steady instead of striped.
            polygonOffset: true,
            polygonOffsetFactor: 0,
            polygonOffsetUnits: -(partOrder + 1),
            emissive: isSelected ? new THREE.Color(0x0c4a6e) : new THREE.Color(0x000000),
            emissiveIntensity: isSelected ? 0.55 : 0
          });

          let mesh;
          let usedSolid = false;
          const drawn = window.SnapPartMesh && window.SnapPartMesh.displayTriangles
            ? window.SnapPartMesh.displayTriangles(part)
            : null;
          if (drawn && drawn.positions && drawn.indices && drawn.indices.length >= 3) {
            usedSolid = true;
            const count = drawn.indices.length;
            const flat = new Float32Array(count * 3);
            for (let i = 0; i < count; i++) {
              const vi = drawn.indices[i] * 3;
              flat[i * 3] = drawn.positions[vi];
              flat[i * 3 + 1] = drawn.positions[vi + 1];
              flat[i * 3 + 2] = drawn.positions[vi + 2];
            }
            const geo = new THREE.BufferGeometry();
            geo.setAttribute('position', new THREE.BufferAttribute(flat, 3));
            geo.computeVertexNormals();
            mesh = new THREE.Mesh(geo, mat);
            mesh.userData.triangles = count / 3;
            mesh.userData.solid = !!drawn.solid;
          } else if (part.shape === 'mesh') {
            mesh = null;
          } else if (part.shape === 'cylinder') {
            const r = Math.min(part.w, part.d) / 2;
            mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, part.h, 36), mat);
            mesh.position.y = part.h / 2;
          } else if (part.shape === 'tube') {
            const outerR = Math.min(part.w, part.d) / 2;
            const innerR = Math.max(3, outerR * 0.56);
            const s = new THREE.Shape();
            s.absarc(0, 0, outerR, 0, Math.PI * 2, false);
            const hPath = new THREE.Path();
            hPath.absarc(0, 0, innerR, 0, Math.PI * 2, true);
            s.holes.push(hPath);
            const geo = new THREE.ExtrudeGeometry(s, { depth: part.h, bevelEnabled: false, curveSegments: 32 });
            geo.rotateX(-Math.PI / 2);
            mesh = new THREE.Mesh(geo, mat);
          } else if (part.shape === 'bracket') {
            const t = Math.min(8, part.h * 0.35, part.d * 0.35);
            const s = new THREE.Shape();
            s.moveTo(-part.d / 2, 0);
            s.lineTo(part.d / 2, 0);
            s.lineTo(part.d / 2, t);
            s.lineTo(-part.d / 2 + t, t);
            s.lineTo(-part.d / 2 + t, part.h);
            s.lineTo(-part.d / 2, part.h);
            s.closePath();
            const geo = new THREE.ExtrudeGeometry(s, { depth: part.w, bevelEnabled: false });
            geo.rotateY(Math.PI / 2);
            geo.translate(-part.w / 2, 0, 0);
            mesh = new THREE.Mesh(geo, mat);
          } else if (part.hollow && part.hollow.mode === 'hollow') {
            const wall = Math.min(part.hollow.wall, part.w * 0.25, part.d * 0.25);
            const outer = new THREE.Shape();
            outer.moveTo(-part.w / 2, -part.d / 2);
            outer.lineTo(part.w / 2, -part.d / 2);
            outer.lineTo(part.w / 2, part.d / 2);
            outer.lineTo(-part.w / 2, part.d / 2);
            outer.closePath();
            const inner = new THREE.Path();
            inner.moveTo(-part.w / 2 + wall, -part.d / 2 + wall);
            inner.lineTo(-part.w / 2 + wall, part.d / 2 - wall);
            inner.lineTo(part.w / 2 - wall, part.d / 2 - wall);
            inner.lineTo(part.w / 2 - wall, -part.d / 2 + wall);
            inner.closePath();
            outer.holes.push(inner);

            const wallsGeo = new THREE.ExtrudeGeometry(outer, { depth: Math.max(1, part.h - wall), bevelEnabled: false });
            wallsGeo.rotateX(-Math.PI / 2);
            wallsGeo.translate(0, wall, 0);
            mesh = new THREE.Mesh(wallsGeo, mat);

            const floor = new THREE.Mesh(new THREE.BoxGeometry(part.w, wall, part.d), mat);
            floor.position.y = wall / 2;
            floor.castShadow = true;
            floor.receiveShadow = true;
            floor.userData.partId = part.id;
            group.add(floor);
          } else if (part.bevel) {
            const r = Math.min(part.bevel.radius, part.w * 0.2, part.d * 0.2, part.h * 0.35);
            const wi = Math.max(2, part.w - r * 2);
            const di = Math.max(2, part.d - r * 2);
            const s = new THREE.Shape();
            s.moveTo(-wi / 2, -di / 2);
            s.lineTo(wi / 2, -di / 2);
            s.lineTo(wi / 2, di / 2);
            s.lineTo(-wi / 2, di / 2);
            s.closePath();
            const geo = new THREE.ExtrudeGeometry(s, {
              depth: Math.max(1, part.h - r * 2),
              bevelEnabled: true,
              bevelThickness: r,
              bevelSize: r,
              bevelSegments: part.bevel.style === 'round' ? 5 : 1
            });
            geo.rotateX(-Math.PI / 2);
            geo.translate(0, r, 0);
            mesh = new THREE.Mesh(geo, mat);
          } else {
            mesh = new THREE.Mesh(new THREE.BoxGeometry(part.w, part.h, part.d), mat);
            mesh.position.y = part.h / 2;
          }

          if (mesh) {
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            mesh.userData.partId = part.id;
            mesh.userData.role = 'part';
            group.add(mesh);
          }

          if (!usedSolid && part.hollow && part.hollow.mode === 'rib') {
            const count = part.hollow.ribCount || 3;
            const ribMat = new THREE.MeshStandardMaterial({ color: 0x22d3ee, roughness: 0.4 });
            for (let i = 1; i <= count; i++) {
              const rx = -part.w / 2 + (part.w / (count + 1)) * i;
              const rib = new THREE.Mesh(new THREE.BoxGeometry(2.4, part.h * 0.75, part.d * 0.92), ribMat);
              rib.position.set(rx, part.h * 0.375 + 0.4, 0);
              group.add(rib);
            }
          }

          if (!usedSolid) (part.indents || []).forEach(ind => {
            if (!ind.origin) group.add(buildIndentPocketVisual(ind, part, false));
          });

          if (!usedSolid) part.features.forEach(feat => {
            const diam = feat.diameter || 4.2;
            const cx = Math.max(-part.w / 2 + diam / 2 + 1, Math.min(part.w / 2 - diam / 2 - 1, feat.offsetX || 0));
            const cz = Math.max(-part.d / 2 + diam / 2 + 1, Math.min(part.d / 2 - diam / 2 - 1, feat.offsetZ || 0));

            if (feat.type === 'boss') {
              const boss = new THREE.Mesh(
                new THREE.CylinderGeometry(diam * 1.15, diam * 1.3, 8, 24),
                new THREE.MeshStandardMaterial({ color: 0xf43f5e, roughness: 0.35 })
              );
              boss.position.set(cx, part.h + 4, cz);
              group.add(boss);
            } else {
              const hole = new THREE.Mesh(
                new THREE.CylinderGeometry(diam / 2, diam / 2, part.h + 0.8, 24),
                new THREE.MeshBasicMaterial({ color: 0x060911 })
              );
              hole.position.set(cx, part.h / 2, cz);
              group.add(hole);

              const ring = new THREE.Mesh(
                new THREE.RingGeometry(diam / 2, feat.type === 'countersink' ? diam * 0.92 : diam * 0.68, 24),
                new THREE.MeshBasicMaterial({ color: 0xf43f5e, side: THREE.DoubleSide })
              );
              ring.rotation.x = -Math.PI / 2;
              ring.position.set(cx, part.h + 0.25, cz);
              group.add(ring);
            }
          });

          if (!usedSolid) part.pins.forEach(pin => {
            const pinGeo = new THREE.CylinderGeometry(2.1, 2.3, 7, 16);
            if (pin.axis === 'y') {
              pinGeo.rotateZ(Math.PI / 2);
            }
            const pinMesh = new THREE.Mesh(
              pinGeo,
              new THREE.MeshStandardMaterial({ color: 0x10b981, roughness: 0.3 })
            );
            pinMesh.position.set(pin.x, pin.y, pin.z);
            group.add(pinMesh);
          });

          if ((isSelected || theme === 'blueprint') && mesh && mesh.geometry) {
            const edges = new THREE.EdgesGeometry(mesh.geometry);
            const wire = new THREE.LineSegments(
              edges,
              new THREE.LineBasicMaterial({ color: isSelected ? 0x38bdf8 : 0x7dd3fc })
            );
            wire.position.copy(mesh.position);
            wire.userData.role = 'outline';
            group.add(wire);
          }

          // Center-preserving X/Y/Z rotation around the object's center
          const pivotWrapper = new THREE.Group();
          group.position.set(0, -part.h / 2, 0);
          pivotWrapper.add(group);
          pivotWrapper.position.set(part.x, (part.y || 0) + part.h / 2, part.z);
          pivotWrapper.rotation.set(
            THREE.MathUtils.degToRad(part.rx || 0),
            THREE.MathUtils.degToRad(part.ry || 0),
            THREE.MathUtils.degToRad(part.rz || 0),
            'XYZ'
          );
          partsGroup.add(pivotWrapper);
        });

        // =====================================================================
        // DIRECT CLICK-HOLD-AND-SLIDE 3D HANDLES FOR ACTIVE TOOL
        // =====================================================================
        const target = parts.find(p => p.id === selectedIds[selectedIds.length - 1]);
        if (!target) return;

        const baseY = target.y || 0;
        const centerY = baseY + target.h / 2;

        // 0. ROTATE TOOL
        if (activeTool === 'rotate') {
          const ringR = Math.max(target.w, target.d, target.h) * 0.65 + 14;
          const makeRotRing = (axisKey, colorHex, eulerRot) => {
            const torus = new THREE.Mesh(
              new THREE.TorusGeometry(ringR, 1.35, 14, 64),
              new THREE.MeshBasicMaterial({ color: colorHex })
            );
            torus.position.set(target.x, centerY, target.z);
            torus.rotation.set(eulerRot.x, eulerRot.y, eulerRot.z);
            torus.userData = { handleType: 'rotateRing', axisKey };
            gizmoGroup.add(torus);
            gizmoHandlesRef.current.push(torus);
          };
          makeRotRing('rx', 0xf43f5e, new THREE.Euler(0, Math.PI / 2, 0));
          makeRotRing('ry', 0x10b981, new THREE.Euler(Math.PI / 2, 0, 0));
          makeRotRing('rz', 0x38bdf8, new THREE.Euler(0, 0, 0));
        }

        // 1. CUT / SPLIT TOOL
        if (activeTool === 'cut') {
          const isHoriz = cutParams.orientation === 'horizontal';
          const planeW = isHoriz ? target.w + 26 : target.d + 28;
          const planeH = isHoriz ? target.d + 26 : target.h + 24;
          const planeGeo = new THREE.PlaneGeometry(planeW, planeH);
          const planeMesh = new THREE.Mesh(
            planeGeo,
            new THREE.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.35, side: THREE.DoubleSide })
          );

          if (isHoriz) {
            const cutY = baseY + Math.max(3, Math.min(target.h - 3, target.h / 2 + cutParams.offset));
            planeMesh.position.set(target.x, cutY, target.z);
            planeMesh.rotation.x = Math.PI / 2;
          } else {
            const cutX = target.x + Math.max(-target.w / 2 + 4, Math.min(target.w / 2 - 4, cutParams.offset));
            planeMesh.position.set(cutX, centerY, target.z);
            planeMesh.rotation.y = Math.PI / 2 + THREE.MathUtils.degToRad(cutParams.angle);
          }

          planeMesh.userData = { handleType: 'cutSlide' };
          gizmoGroup.add(planeMesh);
          gizmoHandlesRef.current.push(planeMesh);

          const border = new THREE.LineSegments(
            new THREE.EdgesGeometry(planeGeo),
            new THREE.LineBasicMaterial({ color: 0xfbbf24 })
          );
          border.position.copy(planeMesh.position);
          border.rotation.copy(planeMesh.rotation);
          gizmoGroup.add(border);

          const grip = new THREE.Mesh(
            new THREE.SphereGeometry(4.2, 18, 18),
            new THREE.MeshBasicMaterial({ color: 0xfbbf24 })
          );
          grip.position.set(
            planeMesh.position.x,
            isHoriz ? planeMesh.position.y : baseY + target.h + 10,
            isHoriz ? target.z + target.d / 2 + 12 : target.z
          );
          grip.userData = { handleType: 'cutSlide' };
          gizmoGroup.add(grip);
          gizmoHandlesRef.current.push(grip);
        }

        // 2. STRETCH TOOL
        if (activeTool === 'stretch') {
          if (stretchParams.mode === 'plane') {
            const axis = stretchParams.planeAxis;
            const limit = axis === 'x' ? target.w / 2 - 2 : axis === 'z' ? target.d / 2 - 2 : target.h / 2 - 1;
            const clampedPos = Math.max(-limit, Math.min(limit, stretchParams.planePos));

            const pGeo = axis === 'y'
              ? new THREE.PlaneGeometry(target.w + 24, target.d + 24)
              : new THREE.PlaneGeometry(axis === 'x' ? target.d + 24 : target.w + 24, target.h + 20);
            const pMesh = new THREE.Mesh(
              pGeo,
              new THREE.MeshBasicMaterial({ color: 0x10b981, transparent: true, opacity: 0.36, side: THREE.DoubleSide })
            );
            pMesh.position.set(
              axis === 'x' ? target.x + clampedPos : target.x,
              axis === 'y' ? centerY + clampedPos : centerY,
              axis === 'z' ? target.z + clampedPos : target.z
            );
            if (axis === 'x') pMesh.rotation.y = Math.PI / 2;
            if (axis === 'y') pMesh.rotation.x = Math.PI / 2;
            pMesh.userData = { handleType: 'stretchPlaneSlide' };
            gizmoGroup.add(pMesh);
            gizmoHandlesRef.current.push(pMesh);

            const extLen = Math.max(4, stretchParams.planeStretchDelta);
            const ghostGeo = axis === 'x'
              ? new THREE.BoxGeometry(extLen, target.h + 0.6, target.d + 0.6)
              : axis === 'z'
              ? new THREE.BoxGeometry(target.w + 0.6, target.h + 0.6, extLen)
              : new THREE.BoxGeometry(target.w + 0.6, extLen, target.d + 0.6);
            const ghostMesh = new THREE.Mesh(
              ghostGeo,
              new THREE.MeshBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.25 })
            );
            ghostMesh.position.set(
              axis === 'x' ? target.x + target.w / 2 + extLen / 2 : target.x,
              axis === 'y' ? baseY + target.h + extLen / 2 : centerY,
              axis === 'z' ? target.z + target.d / 2 + extLen / 2 : target.z
            );
            gizmoGroup.add(ghostMesh);

            const pullKnob = new THREE.Mesh(
              new THREE.ConeGeometry(4.8, 12, 16),
              new THREE.MeshBasicMaterial({ color: 0x10b981 })
            );
            if (axis === 'x') {
              pullKnob.rotation.z = -Math.PI / 2;
              pullKnob.position.set(target.x + target.w / 2 + extLen + 6, centerY, target.z);
            } else if (axis === 'z') {
              pullKnob.rotation.x = Math.PI / 2;
              pullKnob.position.set(target.x, centerY, target.z + target.d / 2 + extLen + 6);
            } else {
              pullKnob.position.set(target.x, baseY + target.h + extLen + 6, target.z);
            }
            pullKnob.userData = { handleType: 'stretchPlanePull' };
            gizmoGroup.add(pullKnob);
            gizmoHandlesRef.current.push(pullKnob);
          } else {
            const makeArrow = (axis, dir, pos, rot) => {
              const g = new THREE.Group();
              const cone = new THREE.Mesh(new THREE.ConeGeometry(4.5, 11, 16), new THREE.MeshBasicMaterial({ color: 0x10b981 }));
              cone.position.y = 7;
              const stem = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 9, 12), new THREE.MeshBasicMaterial({ color: 0x10b981 }));
              g.add(cone, stem);
              g.position.copy(pos);
              g.rotation.set(rot.x, rot.y, rot.z);
              const uData = { handleType: 'stretchArrow', axis, dir };
              cone.userData = uData;
              stem.userData = uData;
              gizmoGroup.add(g);
              gizmoHandlesRef.current.push(cone, stem);
            };
            makeArrow('w', 1, new THREE.Vector3(target.x + target.w / 2 + 10, centerY, target.z), new THREE.Euler(0, 0, -Math.PI / 2));
            makeArrow('w', -1, new THREE.Vector3(target.x - target.w / 2 - 10, centerY, target.z), new THREE.Euler(0, 0, Math.PI / 2));
            makeArrow('d', 1, new THREE.Vector3(target.x, centerY, target.z + target.d / 2 + 10), new THREE.Euler(Math.PI / 2, 0, 0));
            makeArrow('d', -1, new THREE.Vector3(target.x, centerY, target.z - target.d / 2 - 10), new THREE.Euler(-Math.PI / 2, 0, 0));
            makeArrow('h', 1, new THREE.Vector3(target.x, baseY + target.h + 10, target.z), new THREE.Euler(0, 0, 0));
            [[1, 1], [1, -1], [-1, 1], [-1, -1]].forEach(([sx, sz]) => {
              const knob = new THREE.Mesh(
                new THREE.SphereGeometry(4.2, 12, 12),
                new THREE.MeshBasicMaterial({ color: 0xfbbf24 })
              );
              knob.position.set(target.x + sx * target.w / 2, baseY + target.h, target.z + sz * target.d / 2);
              knob.userData = { handleType: 'stretchCorner', axis: 'w', dir: 1, sx, sz };
              gizmoGroup.add(knob);
              gizmoHandlesRef.current.push(knob);
            });
          }
        }

        // 3. HOLE & MOUNT TOOL: live preview of the whole hole, drag the amber ball over the part to move it
        if (activeTool === 'hole') {
          const hp = holeParams.partId === target.id && holeParams.origin ? holeParams : { ...holeParams, origin: [0, target.h, 0], faceNormal: [0, 1, 0] };
          const dir = holeDirectionOf(hp, target);
          let line = null;
          try { line = window.SnapPartMesh.holeLine(target, hp.origin, dir); } catch (err) { line = null; }
          const built = buildHolePreview(hp, target, hp.origin, dir, line);
          gizmoGroup.add(built.group);
          built.handles.forEach((h) => gizmoHandlesRef.current.push(h));
        }

        // 3A. OUTSIDE THREAD TOOL: the real thread shape, shown before it is applied
        if (activeTool === 'thread' && (target.shape === 'cylinder' || target.shape === 'tube')) {
          const dims = threadDims(threadParams, target);
          const preview = buildThreadPreview(target, {
            major: dims.ext.major, minor: dims.ext.minor, pitch: dims.ext.pitch, length: dims.length, start: threadParams.start, offset: dims.offset,
          });
          gizmoGroup.add(preview.group);
        }

        // 3B. INDENT / POCKET DIP TOOL: live pocket preview on whichever face was picked, with widen, lengthen, deepen and move handles
        if (activeTool === 'indent') {
          const ip = indentParams.partId === target.id && indentParams.origin ? indentParams : { ...indentParams, origin: [0, target.h, 0], faceNormal: [0, 1, 0] };
          const frame = buildFaceFrame(target, ip.origin, ip.faceNormal);
          const iw = Math.max(4, ip.w);
          const id = Math.max(4, ip.d);
          const depth = Math.max(0.8, ip.depth);
          const fake = { w: 2000, d: 2000, h: 2000, color: target.color };
          const previewGroup = buildIndentPocketVisual({ ...ip, w: iw, d: id, depth, offsetX: 0, offsetZ: 0 }, fake, true);
          previewGroup.position.y = -2000;
          frame.drill.add(previewGroup);
          const mk = (geo, color, pos, type) => {
            const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, depthTest: false }));
            m.position.set(pos[0], pos[1], pos[2]);
            m.renderOrder = 30;
            m.userData = { handleType: type };
            frame.drill.add(m);
            gizmoHandlesRef.current.push(m);
            return m;
          };
          mk(new THREE.SphereGeometry(3.4, 16, 16), 0xf97316, [0, -Math.min(depth, 6) + 1.5, 0], 'indentMove');
          mk(new THREE.BoxGeometry(3.2, 6.5, 3.2), 0xfbbf24, [iw / 2, 1.2, 0], 'indentWiden');
          mk(new THREE.BoxGeometry(3.2, 6.5, 3.2), 0xfbbf24, [0, 1.2, id / 2], 'indentLengthen');
          const cone = mk(new THREE.ConeGeometry(3.6, 8, 16), 0xfb7185, [0, 6, 0], 'indentDeepen');
          cone.rotation.x = Math.PI;
          gizmoGroup.add(frame.group);
        }

        // 4. HOLLOW & RIB TOOL
        if (activeTool === 'hollow') {
          const knob = new THREE.Mesh(
            new THREE.SphereGeometry(4.2, 16, 16),
            new THREE.MeshBasicMaterial({ color: 0x22d3ee })
          );
          knob.position.set(target.x + target.w / 2 - hollowParams.wall, baseY + target.h + 3, target.z);
          knob.userData = { handleType: 'hollowSlide' };
          gizmoGroup.add(knob);
          gizmoHandlesRef.current.push(knob);
        }

        // 5. ROUND / BEVEL TOOL
        if (activeTool === 'bevel') {
          const knob = new THREE.Mesh(
            new THREE.SphereGeometry(4.2, 16, 16),
            new THREE.MeshBasicMaterial({ color: 0xc084fc })
          );
          knob.position.set(target.x + target.w / 2, baseY + target.h, target.z + target.d / 2);
          knob.userData = { handleType: 'bevelSlide' };
          gizmoGroup.add(knob);
          gizmoHandlesRef.current.push(knob);
        }
      }, [parts, selectedIds, activeTool, xrayMode, theme, cutParams, stretchParams, holeParams, indentParams, threadParams, hollowParams, bevelParams, meshEpoch]);

      useEffect(() => {
        rebuildSceneAndGizmos();
      }, [rebuildSceneAndGizmos]);

      // =========================================================================
      // POINTER INTERACTIONS: STACKING, TRACKPAD, SLIDE HANDLES & RIGHT-CLICK
      // =========================================================================

      useEffect(() => {
        const renderer = rendererRef.current;
        const camera = cameraRef.current;
        if (!renderer || !camera) return;
        const dom = renderer.domElement;

        const raycaster = new THREE.Raycaster();
        const pointer = new THREE.Vector2();
        const bedPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

        let mode = null;
        let boxStart = null;
        let boxRect = null;
        const selectionBox = document.createElement('div');
        selectionBox.setAttribute('data-testid', 'box-select');
        selectionBox.style.display = 'none';
        selectionBox.style.position = 'fixed';
        selectionBox.style.border = '1px solid #38bdf8';
        selectionBox.style.background = 'rgba(56, 189, 248, 0.15)';
        selectionBox.style.zIndex = '40';
        selectionBox.style.pointerEvents = 'none';
        document.body.appendChild(selectionBox);
        let prevX = 0, prevY = 0;
        let activePartId = null;
        let activeHandle = null;
        let dragOffset = new THREE.Vector3();
        // The drag plane stays at the height where the part was grabbed. It used to
        // follow the part's own height, so stacking moved the plane, the cursor hit
        // moved with it, the part slid off the stack, dropped, and the cycle repeated.
        let rightMoved = 0;
        let zoomAnchor = null;
        let dragPlaneY = 0;
        let dragTargetId = null;

        const getNDC = (clientX, clientY) => {
          const rect = dom.getBoundingClientRect();
          pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
          pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
        };

        const onContextMenu = (e) => {
          e.preventDefault();
          // Alt + right-drag is a zoom, and a drag that moved is not a click.
          if (e.altKey || rightMoved > 4) { rightMoved = 0; return; }
          getNDC(e.clientX, e.clientY);
          raycaster.setFromCamera(pointer, camera);

          const hits = raycaster.intersectObjects(partsGroupRef.current.children, true);
          if (hits.length) {
            let obj = hits[0].object;
            while (obj && !obj.userData.partId) obj = obj.parent;
            const partId = obj?.userData?.partId;
            if (partId) {
              setSelectedIds([partId]);
              setContextMenu({
                x: Math.min(e.clientX, window.innerWidth - 235),
                y: Math.min(e.clientY, window.innerHeight - 380),
                type: 'part',
                partId,
                worldPos: hits[0].point
              });
              return;
            }
          }

          const pt = new THREE.Vector3();
          raycaster.ray.intersectPlane(bedPlane, pt);
          setContextMenu({
            x: Math.min(e.clientX, window.innerWidth - 235),
            y: Math.min(e.clientY, window.innerHeight - 300),
            type: 'bed',
            worldPos: pt
          });
        };

        const onPointerDown = (e) => {
          setContextMenu(null);
          prevX = e.clientX;
          prevY = e.clientY;
          getNDC(e.clientX, e.clientY);
          raycaster.setFromCamera(pointer, camera);

          rightMoved = 0;
          if ((e.button === 2 && e.altKey) || (e.button === 1 && e.ctrlKey)) {
            // Hold-and-drag zoom: Alt + right-drag, or Ctrl + middle-drag. Drag up to zoom in.
            e.preventDefault();
            mode = 'zoomDrag';
            zoomAnchor = { x: e.clientX, y: e.clientY };
            return;
          }
          if (e.button === 2) { mode = 'orbit'; return; }
          if (e.button === 1 || stateRef.current.handPanMode) { mode = 'pan'; return; }

          if (gizmoHandlesRef.current.length) {
            const gHits = raycaster.intersectObjects(gizmoHandlesRef.current, true);
            if (gHits.length) {
              activeHandle = gHits[0].object.userData;
              mode = 'slideHandle';
              if (activeHandle.handleType === 'stretchArrow' || activeHandle.handleType === 'rotateRing') {
                const rotating = activeHandle.handleType === 'rotateRing';
                pushUndo(rotating ? 'Rotate' : 'Stretch', rotating ? '↻' : '↔', true);
              }
              return;
            }
          }

          const hits = raycaster.intersectObjects(partsGroupRef.current.children, true);
          if (hits.length) {
            let obj = hits[0].object;
            while (obj && !obj.userData.partId) obj = obj.parent;
            const hitId = obj?.userData?.partId;
            if (hitId) {
              const s = stateRef.current;

              if (s.activeTool === 'stretch' && s.stretchParams.mode === 'plane' && s.stretchParams.clickToPlacePlane) {
                const target = s.parts.find(p => p.id === hitId);
                if (target) {
                  const pt = hits[0].point;
                  const local = window.SnapPartMesh.worldToLocal(target, pt);
                  let axis = 'y';
                  let pos = local[1];
                  const face = hits[0].face;
                  if (face && face.normal) {
                    const n = face.normal.clone().transformDirection(hits[0].object.matrixWorld);
                    const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
                    if (ax >= ay && ax >= az) { axis = 'x'; pos = local[0]; }
                    else if (az >= ax && az >= ay) { axis = 'z'; pos = local[2]; }
                  }
                  setSelectedIds([hitId]);
                  setStretchParams(prev => ({
                    ...prev,
                    planeAxis: axis,
                    planePos: +pos.toFixed(1),
                    clickToPlacePlane: false
                  }));
                  showToast(`Placed ${axis.toUpperCase()} stretch plane at ${pos.toFixed(1)} mm`);
                  return;
                }
              }

              if (s.activeTool === 'hole') {
                const target = s.parts.find(p => p.id === hitId);
                if (target) {
                  setSelectedIds([hitId]);
                  setHoleParams(prev => ({ ...prev, ...holePickFromHit(target, hits[0]) }));
                  return;
                }
              }

              if (s.activeTool === 'indent') {
                const target = s.parts.find(p => p.id === hitId);
                if (target) {
                  setSelectedIds([hitId]);
                  setIndentParams(prev => ({ ...prev, ...holePickFromHit(target, hits[0]) }));
                  return;
                }
              }

              if (s.activeTool === 'merge' || e.shiftKey || e.ctrlKey || e.metaKey) {
                setSelectedIds(prev => prev.includes(hitId) ? prev.filter(id => id !== hitId) : [...prev, hitId]);
                return;
              }

              setSelectedIds([hitId]);
              activePartId = hitId;
              const moving = s.parts.find(p => p.id === hitId);
              if (!moving) return;
              dragPlaneY = hits[0].point.y;
              dragTargetId = null;
              const planeAtY = new THREE.Plane(new THREE.Vector3(0, 1, 0), -dragPlaneY);
              const hitPt = new THREE.Vector3();
              if (!raycaster.ray.intersectPlane(planeAtY, hitPt)) return;
              dragOffset.set(moving.x - hitPt.x, 0, moving.z - hitPt.z);
              pushUndo('Move', '↔', true);
              mode = 'dragPart';
              return;
            }
          }

          if ((e.shiftKey || e.ctrlKey || e.metaKey) && e.button === 0) {
            mode = 'boxSelect';
            boxStart = { x: e.clientX, y: e.clientY };
            boxRect = { x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY };
            selectionBox.style.display = 'block';
            selectionBox.style.left = e.clientX + 'px';
            selectionBox.style.top = e.clientY + 'px';
            selectionBox.style.width = '0px';
            selectionBox.style.height = '0px';
            return;
          }
          mode = 'orbit';
        };

        const onPointerMove = (e) => {
          window.__snappartLastX = e.clientX;
          window.__snappartLastY = e.clientY;
          if (!mode) return;
          const dx = e.clientX - prevX;
          const dy = e.clientY - prevY;
          const fromX = prevX;
          const fromY = prevY;
          prevX = e.clientX;
          prevY = e.clientY;
          const c = camStateRef.current;

          if (mode === 'zoomDrag' || mode === 'orbit') rightMoved += Math.abs(dx) + Math.abs(dy);
          if (mode === 'zoomDrag') {
            const speed = stateRef.current.camSettings ? stateRef.current.camSettings.zoomSpeed : 1;
            if (zoomAnchor) zoomBy(Math.exp(dy * 0.006 * speed), zoomAnchor.x, zoomAnchor.y);
            return;
          }
          if (mode === 'orbit') {
            c.theta -= dx * 0.0075;
            c.phi -= dy * 0.0075;
            updateCamera();
            return;
          }

          if (mode === 'boxSelect' && boxStart) {
            boxRect = {
              x0: Math.min(boxStart.x, e.clientX),
              y0: Math.min(boxStart.y, e.clientY),
              x1: Math.max(boxStart.x, e.clientX),
              y1: Math.max(boxStart.y, e.clientY),
            };
            selectionBox.style.left = boxRect.x0 + 'px';
            selectionBox.style.top = boxRect.y0 + 'px';
            selectionBox.style.width = (boxRect.x1 - boxRect.x0) + 'px';
            selectionBox.style.height = (boxRect.y1 - boxRect.y0) + 'px';
            return;
          }

          if (mode === 'pan') {
            panBy(dx, dy);
            return;
          }

          const s = stateRef.current;
          const target = s.parts.find(p => p.id === s.selectedIds[s.selectedIds.length - 1]);

          if (mode === 'slideHandle' && activeHandle && target) {
            if (activeHandle.handleType === 'rotateRing') {
              const axisKey = activeHandle.axisKey;
              const cam = cameraRef.current;
              const dom = mountRef.current;
              const rect = dom.getBoundingClientRect();
              const center = new THREE.Vector3(target.x, (target.y || 0) + target.h / 2, target.z);
              const projected = center.clone().project(cam);
              const cx = (projected.x * 0.5 + 0.5) * rect.width + rect.left;
              const cy = (-projected.y * 0.5 + 0.5) * rect.height + rect.top;
              let sweep = Math.atan2(e.clientY - cy, e.clientX - cx) - Math.atan2(fromY - cy, fromX - cx);
              if (sweep > Math.PI) sweep -= Math.PI * 2;
              if (sweep < -Math.PI) sweep += Math.PI * 2;
              const toCamera = [cam.position.x - center.x, cam.position.y - center.y, cam.position.z - center.z];
              const rawDelta = window.SnapPartMesh.dragRotationDelta(target, axisKey, sweep * 180 / Math.PI, toCamera);
              setParts(prev => prev.map(p => {
                if (p.id !== target.id) return p;
                let nextVal = (p[axisKey] || 0) + rawDelta;
                if (s.rotateParams.snapEnabled && s.rotateParams.snapStep > 0) {
                  nextVal = Math.round(nextVal / s.rotateParams.snapStep) * s.rotateParams.snapStep;
                }
                nextVal = +(((nextVal + 180) % 360 + 360) % 360 - 180).toFixed(1);
                return { ...p, [axisKey]: nextVal };
              }));
            } else if (activeHandle.handleType === 'cutSlide') {
              if (s.cutParams.orientation === 'horizontal') {
                const maxOff = target.h / 2;
                setCutParams(prev => ({
                  ...prev,
                  offset: +Math.max(-maxOff, Math.min(maxOff, prev.offset - dy * 0.35)).toFixed(1)
                }));
              } else {
                const maxOff = target.w / 2;
                setCutParams(prev => ({
                  ...prev,
                  offset: +Math.max(-maxOff, Math.min(maxOff, prev.offset + dx * 0.4)).toFixed(1)
                }));
              }
            } else if (activeHandle.handleType === 'stretchArrow' || activeHandle.handleType === 'stretchCorner') {
              const cam = cameraRef.current;
              const dom = mountRef.current;
              const rect = dom.getBoundingClientRect();
              const axis = activeHandle.axis || 'w';
              const dir = activeHandle.dir || 1;
              const worldDir = new THREE.Vector3(axis === 'w' ? dir : 0, axis === 'h' ? dir : 0, axis === 'd' ? dir : 0);
              const origin = new THREE.Vector3(target.x, (target.y || 0) + target.h / 2, target.z);
              const a = origin.clone().project(cam);
              const b = origin.clone().add(worldDir).project(cam);
              const anx = b.x - a.x;
              const any = b.y - a.y;
              const dnx = dx / (rect.width / 2);
              const dny = -dy / (rect.height / 2);
              const len2 = anx * anx + any * any || 1;
              const delta = (dnx * anx + dny * any) / len2;
              if (activeHandle.handleType === 'stretchCorner') {
                const scale = Math.max(0.2, 1 + delta / Math.max(target.w, target.d, target.h, 1));
                setParts(prev => prev.map(p => {
                  if (p.id !== target.id) return p;
                  const w = +Math.max(2, p.w * scale).toFixed(1);
                  const d = +Math.max(2, p.d * scale).toFixed(1);
                  const h = +Math.max(1, p.h * scale).toFixed(1);
                  return {
                    ...p,
                    w, d, h,
                    x: +(p.x + (w - p.w) / 2 * (activeHandle.sx || 1)).toFixed(2),
                    z: +(p.z + (d - p.d) / 2 * (activeHandle.sz || 1)).toFixed(2)
                  };
                }));
                return;
              }
              setParts(prev => prev.map(p => {
                if (p.id !== target.id) return p;
                const oldVal = p[activeHandle.axis];
                const limits = p.shape === 'mesh'
                  ? { w: [0.2, 4000], d: [0.2, 4000], h: [0.2, 4000] }
                  : { w: [10, 340], d: [10, 320], h: [2, 250] };
                const pair = limits[activeHandle.axis] || [1, 4000];
                const nextVal = +Math.max(pair[0], Math.min(pair[1], oldVal + delta)).toFixed(1);
                const actualDelta = nextVal - oldVal;
                const anchor = dir > 0 ? 1 : -1;
                const moved = {
                  x: axis === 'w' ? p.x + actualDelta / 2 * anchor : p.x,
                  z: axis === 'd' ? p.z + actualDelta / 2 * anchor : p.z
                };
                const shift = (value) => value > 0 ? value + actualDelta / 2 : value < 0 ? value - actualDelta / 2 : 0;
                const updatedFeatures = (s.stretchParams.mode === 'middle' && (activeHandle.axis === 'w' || activeHandle.axis === 'd'))
                  ? p.features.map(f => ({
                      ...f,
                      offsetX: activeHandle.axis === 'w' ? shift(f.offsetX) : f.offsetX,
                      offsetZ: activeHandle.axis === 'd' ? shift(f.offsetZ) : f.offsetZ,
                    }))
                  : p.features;
                const updatedIndents = (s.stretchParams.mode === 'middle' && (activeHandle.axis === 'w' || activeHandle.axis === 'd'))
                  ? (p.indents || []).map(ind => ({
                      ...ind,
                      offsetX: activeHandle.axis === 'w' ? shift(ind.offsetX || 0) : ind.offsetX,
                      offsetZ: activeHandle.axis === 'd' ? shift(ind.offsetZ || 0) : ind.offsetZ,
                    }))
                  : p.indents;
                return { ...p, [activeHandle.axis]: nextVal, x: +moved.x.toFixed(2), z: +moved.z.toFixed(2), features: updatedFeatures, indents: updatedIndents };
              }));
            } else if (activeHandle.handleType === 'stretchPlaneSlide') {
              const axis = s.stretchParams.planeAxis;
              const limit = axis === 'x' ? target.w / 2 - 2 : axis === 'z' ? target.d / 2 - 2 : target.h / 2 - 1;
              const delta = axis === 'y' ? -dy * 0.35 : dx * 0.4;
              setStretchParams(prev => ({
                ...prev,
                planePos: +Math.max(-limit, Math.min(limit, prev.planePos + delta)).toFixed(1)
              }));
            } else if (activeHandle.handleType === 'stretchPlanePull') {
              const delta = s.stretchParams.planeAxis === 'y' ? -dy * 0.45 : (dx - dy) * 0.45;
              setStretchParams(prev => ({
                ...prev,
                planeStretchDelta: +Math.max(2, Math.min(180, prev.planeStretchDelta + delta)).toFixed(1)
              }));
            } else if (activeHandle.handleType === 'holeMove') {
              getNDC(e.clientX, e.clientY);
              raycaster.setFromCamera(pointer, cameraRef.current);
              const over = raycaster.intersectObjects(partsGroupRef.current.children, true).find((h) => {
                let o = h.object;
                while (o && !o.userData.partId) o = o.parent;
                return o && o.userData.partId === target.id;
              });
              if (over) setHoleParams(prev => ({ ...prev, ...holePickFromHit(target, over) }));
            } else if (activeHandle.handleType === 'holeResize') {
              const maxD = Math.min(target.w, target.d) - 4;
              setHoleParams(prev => ({
                ...prev,
                preset: 'custom',
                diameter: +Math.max(1.5, Math.min(maxD, prev.diameter + (dx - dy) * 0.25)).toFixed(1)
              }));
            } else if (activeHandle.handleType === 'indentMove') {
              getNDC(e.clientX, e.clientY);
              raycaster.setFromCamera(pointer, cameraRef.current);
              const over = raycaster.intersectObjects(partsGroupRef.current.children, true).find((h) => {
                let o = h.object;
                while (o && !o.userData.partId) o = o.parent;
                return o && o.userData.partId === target.id;
              });
              if (over) setIndentParams(prev => ({ ...prev, ...holePickFromHit(target, over) }));
            } else if (activeHandle.handleType === 'indentWiden') {
              setIndentParams(prev => ({
                ...prev,
                w: +Math.max(4, Math.min(Math.max(target.w, target.d, target.h) - 3, prev.w + dx * 0.45)).toFixed(1)
              }));
            } else if (activeHandle.handleType === 'indentLengthen') {
              setIndentParams(prev => ({
                ...prev,
                d: +Math.max(4, Math.min(Math.max(target.w, target.d, target.h) - 3, prev.d + dy * 0.45)).toFixed(1)
              }));
            } else if (activeHandle.handleType === 'indentDeepen') {
              setIndentParams(prev => ({
                ...prev,
                depth: +Math.max(0.8, Math.min(Math.max(target.w, target.d, target.h) - 1.2, prev.depth + dy * 0.25)).toFixed(1)
              }));
            } else if (activeHandle.handleType === 'hollowSlide') {
              setHollowParams(prev => ({
                ...prev,
                wall: +Math.max(1.2, Math.min(10, prev.wall - dx * 0.15)).toFixed(1)
              }));
            } else if (activeHandle.handleType === 'bevelSlide') {
              setBevelParams(prev => ({
                ...prev,
                radius: +Math.max(0.5, Math.min(12, prev.radius + (dx - dy) * 0.15)).toFixed(1)
              }));
            }
            return;
          }

          if (mode === 'dragPart' && activePartId) {
            const moving = s.parts.find(p => p.id === activePartId);
            if (!moving) return;

            getNDC(e.clientX, e.clientY);
            raycaster.setFromCamera(pointer, camera);
            const planeAtY = new THREE.Plane(new THREE.Vector3(0, 1, 0), -dragPlaneY);
            const hitPt = new THREE.Vector3();
            if (!raycaster.ray.intersectPlane(planeAtY, hitPt)) return;

            const nx = hitPt.x + dragOffset.x;
            const nz = hitPt.z + dragOffset.z;
            const placed = window.SnapPartMesh.placeDrag(moving, nx, nz, s.parts, {
              magnetSnap: s.magnetSnap,
              stackMode: s.stackMode,
              targetId: dragTargetId,
            });
            dragTargetId = placed.targetId;

            while (snapGroupRef.current.children.length) {
              const old = snapGroupRef.current.children[0];
              snapGroupRef.current.remove(old);
              if (old.geometry) old.geometry.dispose();
              if (old.material && old.material.dispose) old.material.dispose();
            }
            if (placed.hud && placed.hud.indexOf('Centerline') === 0) {
              const lineMat = new THREE.LineBasicMaterial({ color: 0x38bdf8 });
              const horizontal = placed.hud.indexOf('X:') !== -1;
              snapGroupRef.current.add(new THREE.Line(
                new THREE.BufferGeometry().setFromPoints(horizontal
                  ? [new THREE.Vector3(0, 0.4, -150), new THREE.Vector3(0, 0.4, 150)]
                  : [new THREE.Vector3(-150, 0.4, 0), new THREE.Vector3(150, 0.4, 0)]),
                lineMat
              ));
            }
            setSnapHud(placed.hud);
            setParts(prev => prev.map(p => {
              if (p.id === moving.id) return { ...p, x: placed.x, y: placed.y, z: placed.z };
              const lift = placed.lifts.find(item => item.id === p.id);
              return lift ? { ...p, y: lift.y } : p;
            }));
          }
        };

        const onPointerUp = () => {
          if (mode === 'boxSelect' && boxRect) {
            const picked = [];
            const domRect = dom.getBoundingClientRect();
            stateRef.current.parts.forEach((part) => {
              const corners = [
                [-part.w / 2, 0, -part.d / 2],
                [part.w / 2, part.h, part.d / 2],
                [0, part.h / 2, 0],
              ];
              const hit = corners.some((corner) => {
                const turned = window.SnapPartMesh.rotateXYZ(corner[0], corner[1] - part.h / 2, corner[2], part.rx, part.ry, part.rz);
                const world = new THREE.Vector3(
                  turned[0] + (part.x || 0),
                  turned[1] + (part.y || 0) + part.h / 2,
                  turned[2] + (part.z || 0)
                );
                const projected = world.project(camera);
                const sx = (projected.x * 0.5 + 0.5) * domRect.width + domRect.left;
                const sy = (-projected.y * 0.5 + 0.5) * domRect.height + domRect.top;
                return sx >= boxRect.x0 && sx <= boxRect.x1 && sy >= boxRect.y0 && sy <= boxRect.y1;
              });
              if (hit) picked.push(part.id);
            });
            if (picked.length) setSelectedIds(picked);
          }
          selectionBox.style.display = 'none';
          boxStart = null;
          boxRect = null;
          mode = null;
          activePartId = null;
          activeHandle = null;
          setTimeout(() => {
            if (actionsRef.current.closeHistory) actionsRef.current.closeHistory();
          }, 0);
          setSnapHud(null);
          if (snapGroupRef.current) {
            while (snapGroupRef.current.children.length) {
              const old = snapGroupRef.current.children[0];
              snapGroupRef.current.remove(old);
              if (old.geometry) old.geometry.dispose();
              if (old.material && old.material.dispose) old.material.dispose();
            }
          }
        };

        const onWheel = (e) => {
          e.preventDefault();
          const settings = stateRef.current.camSettings || { zoomSpeed: 1, panSpeed: 1 };
          // Line-based wheels report small numbers; scale them to pixels.
          const unit = e.deltaMode === 1 ? 16 : (e.deltaMode === 2 ? 400 : 1);

          if (e.shiftKey) {
            panBy(-(e.deltaX || 0) * unit * 0.6, -(e.deltaY || 0) * unit * 0.6);
            return;
          }

          // Small steps: one wheel notch is about 11 percent, and the camera glides there.
          const delta = Math.max(-120, Math.min(120, e.deltaY * unit));
          zoomBy(Math.exp(delta * 0.0011 * settings.zoomSpeed), e.clientX, e.clientY);
        };

        dom.addEventListener('contextmenu', onContextMenu);
        dom.addEventListener('pointerdown', onPointerDown);
        window.addEventListener('pointermove', onPointerMove);
        window.addEventListener('pointerup', onPointerUp);
        dom.addEventListener('wheel', onWheel, { passive: false });

        return () => {
          dom.removeEventListener('contextmenu', onContextMenu);
          dom.removeEventListener('pointerdown', onPointerDown);
          window.removeEventListener('pointermove', onPointerMove);
          window.removeEventListener('pointerup', onPointerUp);
          dom.removeEventListener('wheel', onWheel);
          selectionBox.remove();
        };
      }, [pushUndo, updateCamera, showToast]);

      // =========================================================================
      // MODELING OPERATIONS
      // =========================================================================

      const addShapeToBed = (shape, dims = addParams, customPos = null) => {
        const names = { box: 'Solid Block', cylinder: 'Cylinder', tube: 'Hollow Sleeve', bracket: 'L-Bracket' };
        pushUndo('Add ' + (names[shape] || 'part'), '+');
        const colors = [0x38bdf8, 0x818cf8, 0x34d399, 0xf472b6, 0xfbbf24];
        // New shapes used to cycle through three fixed spots, so the fourth one
        // landed exactly on the first. Identical boxes on the same spot share every
        // face, and the graphics card draws those faces as flickering stripes.
        // Take the usual spot when it is free, otherwise the nearest free one.
        let spot;
        if (customPos) {
          spot = { x: +customPos.x.toFixed(1), z: +customPos.z.toFixed(1) };
        } else {
          const usual = { x: (parts.length % 3 - 1) * 38, z: 52 };
          const bedNow = PRINTER_BEDS[stateRef.current.bedKey] || PRINTER_BEDS.std;
          const found = window.SnapPartMesh && window.SnapPartMesh.findFreeSpot
            ? window.SnapPartMesh.findFreeSpot(dims.w, dims.d, bedNow, parts, usual)
            : usual;
          spot = { x: +found.x.toFixed(1), z: +found.z.toFixed(1) };
        }
        const newPart = {
          id: nextId(),
          name: `${names[shape] || 'Part'} ${idCounterRef.current}`,
          shape,
          w: dims.w,
          d: dims.d,
          h: dims.h,
          x: spot.x,
          y: 0,
          z: spot.z,
          rx: 0,
          ry: 0,
          rz: 0,
          color: colors[parts.length % colors.length],
          bevel: null,
          hollow: null,
          features: [],
          indents: [],
          pins: []
        };
        setParts(prev => [...prev, newPart]);
        setSelectedIds([newPart.id]);
        showToast(`Added ${newPart.name} to bed`);
      };

      const stackSelectedRelativeToTarget = (direction) => {
        if (!primaryPart || parts.length < 2) {
          showToast('Need at least 2 parts on the bed to stack');
          return;
        }
        const anchor = parts.find(p => p.id !== primaryPart.id);
        if (!anchor) return;
        pushUndo('Stack', '↕');
        if (direction === 'top') {
          setParts(prev => prev.map(p => p.id === primaryPart.id ? {
            ...p, x: anchor.x, z: anchor.z, y: (anchor.y || 0) + anchor.h
          } : p));
          showToast(`Stacked ${primaryPart.name} on top of ${anchor.name}`);
        } else {
          const anchorY = anchor.y || 0;
          if (anchorY >= primaryPart.h) {
            setParts(prev => prev.map(p => p.id === primaryPart.id ? {
              ...p, x: anchor.x, z: anchor.z, y: anchorY - primaryPart.h
            } : p));
          } else {
            const lift = primaryPart.h - anchorY;
            setParts(prev => prev.map(p => {
              if (p.id === primaryPart.id) return { ...p, x: anchor.x, z: anchor.z, y: 0 };
              if (p.id === anchor.id) return { ...p, y: anchorY + lift };
              return p;
            }));
          }
          showToast(`Placed ${primaryPart.name} below ${anchor.name}`);
        }
      };

      const mergeSelectedParts = () => {
        if (stateRef.current.selectedIds.length < 2) {
          showToast('Select at least 2 pieces to merge');
          return;
        }
        const live = stateRef.current;
        const selected = live.parts.filter(p => live.selectedIds.includes(p.id));
        if (!window.SnapPartMesh || !window.SnapPartMesh.isReady()) {
          showToast('Modeling tools are still starting. Try the merge again in a moment.');
          return;
        }
        const spec = window.SnapPartMesh.mergeParts(selected);
        if (!spec) {
          showToast(window.SnapPartMeshError || 'Could not fuse those parts into one solid.');
          return;
        }
        pushUndo('Combine', '⧉');
        const merged = { ...spec, id: nextId() };
        setParts(prev => [...prev.filter(p => !selectedIds.includes(p.id)), merged]);
        setSelectedIds([merged.id]);
        setActiveTool('select');
        showToast(`Merged ${selected.length} pieces into one solid`);
      };

      const applyStretchPlane = () => {
        if (!primaryPart) return;
        const delta = stretchParams.planeStretchDelta;
        if (delta <= 0) return;
        pushUndo('Stretch', '↔');
        const axis = stretchParams.planeAxis;
        const planePos = stretchParams.planePos;

        setParts(prev => prev.map(p => {
          if (p.id !== primaryPart.id) return p;
          if (axis === 'x') {
            const newW = +(p.w + delta).toFixed(1);
            const updatedFeatures = p.features.map(f => ({
              ...f,
              offsetX: f.offsetX >= planePos ? +(f.offsetX + delta / 2).toFixed(1) : +(f.offsetX - delta / 2).toFixed(1)
            }));
            return { ...p, w: newW, features: updatedFeatures };
          } else if (axis === 'z') {
            const newD = +(p.d + delta).toFixed(1);
            const updatedFeatures = p.features.map(f => ({
              ...f,
              offsetZ: f.offsetZ >= planePos ? +(f.offsetZ + delta / 2).toFixed(1) : +(f.offsetZ - delta / 2).toFixed(1)
            }));
            return { ...p, d: newD, features: updatedFeatures };
          } else {
            const newH = +(p.h + delta).toFixed(1);
            const updatedPins = (p.pins || []).map(pin => ({
              ...pin,
              y: pin.y >= (p.h / 2 + planePos) ? +(pin.y + delta).toFixed(1) : pin.y
            }));
            return { ...p, h: newH, pins: updatedPins };
          }
        }));
        showToast(`Stretched ${delta.toFixed(1)} mm across ${axis.toUpperCase()} plane`);
      };

      const executeCutSplit = () => {
        if (!primaryPart) return;
        const isHoriz = cutParams.orientation === 'horizontal';
        if (isHoriz) {
          const botH = +(primaryPart.h / 2 + cutParams.offset).toFixed(1);
          const topH = +(primaryPart.h - botH).toFixed(1);
          if (botH < 3 || topH < 3) {
            showToast('Slide horizontal slicer away from top/bottom faces first');
            return;
          }
        } else {
          const leftW = +(primaryPart.w / 2 + cutParams.offset).toFixed(1);
          const rightW = +(primaryPart.w - leftW).toFixed(1);
          if (leftW < 5 || rightW < 5) {
            showToast('Slide vertical slicer away from outer edges first');
            return;
          }
        }
        if (!window.SnapPartMesh || !window.SnapPartMesh.isReady()) {
          showToast('Modeling tools are still starting. Try the split again in a moment.');
          return;
        }
        const specs = window.SnapPartMesh.splitPart(primaryPart, cutParams);
        if (!specs) {
          showToast('Could not split that solid. Move the slicer and try again.');
          return;
        }
        pushUndo('Cut', '✂');
        const made = specs.map(spec => ({ ...spec, id: nextId() }));
        setParts(prev => [...prev.filter(p => p.id !== primaryPart.id), ...made]);
        setSelectedIds(made.map(p => p.id));
        showToast(isHoriz ? 'Split horizontally into two solids' : 'Split vertically into two solids');
      };

      const holeFeatureFrom = (hp, part) => {
        const placed = hp.partId === part.id && hp.origin;
        const origin = placed ? hp.origin : [0, part.h, 0];
        const params = placed ? hp : { ...hp, faceNormal: [0, 1, 0] };
        const dir = holeDirectionOf(params, part);
        const row = FAST.BY_ID[hp.preset];
        const threaded = !!row && hp.fit === 'thread' && hp.shape !== 'polygon';
        const feat = {
          type: hp.type === 'blind' ? 'blind' : 'through',
          diameter: +hp.diameter,
          origin: origin.map((v) => +v),
          dir: dir.map((v) => +v.toFixed(5)),
          preset: hp.preset,
          fit: hp.fit,
        };
        if (feat.type === 'blind') feat.depth = +hp.depth;
        if (hp.shape && hp.shape !== 'round') { feat.shape = hp.shape; feat.sides = hp.sides; }
        if (threaded) {
          feat.thread = { pitch: +hp.pitch, major: row.major, minor: +(row.major - 1.082532 * hp.pitch).toFixed(3), depth: +hp.threadDepth };
          feat.diameter = feat.thread.minor;
        }
        if (hp.head === 'counterbore') feat.head = { kind: 'counterbore', dia: +hp.cbDia, depth: +hp.cbDepth };
        else if (hp.head === 'countersink') feat.head = { kind: 'countersink', dia: +hp.csDia, angle: +hp.csAngle };
        if (hp.nut) feat.nut = { shape: hp.nutShape, across: +hp.nutAcross, depth: +hp.nutDepth, side: hp.nutSide, rot: +hp.nutRot || 0 };
        return feat;
      };

      const applyHoleFeature = () => {
        if (!primaryPart) return;
        const feat = holeFeatureFrom(holeParams, primaryPart);
        pushUndo('Hole', '◎');
        setParts(prev => prev.map(p => p.id === primaryPart.id ? {
          ...p,
          features: [...p.features, feat]
        } : p));
        const where = feat.dir[1] < -0.9 ? 'down' : feat.dir[1] > 0.9 ? 'up' : Math.abs(feat.dir[0]) > 0.9 ? 'along X' : Math.abs(feat.dir[2]) > 0.9 ? 'along Z' : 'at an angle';
        showToast(`Applied ${feat.diameter.toFixed(1)} mm ${feat.thread ? 'threaded ' : ''}${feat.type} hole ${where}`);
      };

      // Outside thread: the dimensions come from the shared fastener table, then the print fit is taken off.
      const threadDims = (tp, part) => {
        const ext = FAST.externalThread({ id: tp.preset, series: tp.series, fit: tp.fit, diameter: tp.diameter, pitch: tp.pitch });
        const total = part ? part.h : 1000;
        const length = Math.max(0.5, Math.min(Number(tp.length) || 10, total));
        const offset = Math.max(0, Math.min(Number(tp.offset) || 0, total - length));
        return { ext, length, offset };
      };
      const applyThreadFeature = () => {
        const part = stateRef.current.parts.find(q => q.id === stateRef.current.selectedIds[stateRef.current.selectedIds.length - 1]);
        if (!part || !(part.shape === 'cylinder' || part.shape === 'tube')) { showToast('Select a cylinder or tube to add a thread.'); return; }
        const { ext, length, offset } = threadDims(stateRef.current.threadParams, part);
        const tp = stateRef.current.threadParams;
        const record = {
          id: tp.preset, series: tp.series, fit: tp.fit, nominal: ext.nominalMajor,
          major: ext.major, minor: ext.minor, pitch: +ext.pitch.toFixed(4),
          length: +length.toFixed(3), start: tp.start, offset: +offset.toFixed(3),
        };
        pushUndo('Thread', '⌇');
        setParts(prev => prev.map(q => q.id === part.id ? { ...q, threads: [...(q.threads || []), record] } : q));
        showToast('Added ' + (tp.preset === 'custom' ? ext.nominalMajor + ' mm' : tp.preset) + ' x ' + record.pitch + ' thread, ' + record.length + ' mm long');
      };

      const applyIndentFeature = () => {
        if (!primaryPart) return;
        const ip = indentParams;
        const placed = ip.partId === primaryPart.id && ip.origin;
        const biggest = Math.max(primaryPart.w, primaryPart.d, primaryPart.h);
        const made = {
          shape: ip.shape,
          profile: ip.profile,
          w: Math.min(biggest - 1, Math.max(4, ip.w)),
          d: Math.min(biggest - 1, Math.max(4, ip.d)),
          depth: Math.min(biggest - 1.2, Math.max(0.8, ip.depth)),
          edgeRadius: ip.edgeRadius,
          origin: (placed ? ip.origin : [0, primaryPart.h, 0]).map((v) => +v),
          normal: (placed ? ip.faceNormal : [0, 1, 0]).map((v) => +(+v).toFixed(5)),
        };
        pushUndo('Indent', '⌴');
        setParts(prev => prev.map(p => p.id === primaryPart.id ? {
          ...p,
          indents: [...(p.indents || []), made]
        } : p));
        showToast(`Applied ${made.w}×${made.d}×${made.depth} mm ${made.profile} pocket`);
      };

      const clearAllIndents = () => {
        if (!primaryPart) return;
        pushUndo('Clear indents', '○');
        setParts(prev => prev.map(p => p.id === primaryPart.id ? { ...p, indents: [] } : p));
        showToast('Cleared pocket indents on selected part');
      };

      const applyBevelFeature = () => {
        if (!primaryPart) return;
        pushUndo('Round edges', '╭');
        setParts(prev => prev.map(p => p.id === primaryPart.id ? {
          ...p,
          bevel: { ...bevelParams }
        } : p));
        showToast(`Applied ${bevelParams.radius.toFixed(1)} mm ${bevelParams.style}`);
      };

      const applyHollowFeature = () => {
        if (!primaryPart) return;
        pushUndo('Hollow', '回');
        const wallVal = safeMode ? +(Math.round(hollowParams.wall / 0.4) * 0.4).toFixed(1) : hollowParams.wall;
        setParts(prev => prev.map(p => p.id === primaryPart.id ? {
          ...p,
          hollow: { ...hollowParams, wall: Math.max(1.2, wallVal) }
        } : p));
        showToast(hollowParams.mode === 'hollow' ? `Hollowed (${wallVal} mm nozzle-multiple wall)` : `Added ${hollowParams.ribCount} ribs`);
      };

      const deleteSelected = () => {
        const ids = stateRef.current.selectedIds || [];
        if (!ids.length) return;
        pushUndo('Delete', '⌫');
        setParts(prev => prev.filter(p => !ids.includes(p.id)));
        setSelectedIds([]);
        showToast(ids.length > 1 ? `Deleted ${ids.length} parts` : 'Deleted selected part');
      };

      const duplicateOrMirror = (axis) => {
        if (!primaryPart) return;
        pushUndo(axis ? 'Mirror' : 'Duplicate', '⧉');
        const copy = {
          ...primaryPart,
          id: nextId(),
          name: `${primaryPart.name} (${axis ? 'Mirror ' + axis.toUpperCase() : 'Copy'})`,
          x: axis === 'x' ? primaryPart.x + primaryPart.w + 14 : primaryPart.x + 18,
          z: axis === 'z' ? primaryPart.z + primaryPart.d + 14 : primaryPart.z + 18,
          features: (primaryPart.features || []).map(f => {
            if (f.origin) {
              const flip = axis === 'x' ? 0 : axis === 'z' ? 2 : -1;
              if (flip < 0) return { ...f, origin: f.origin.slice(), dir: f.dir.slice() };
              const origin = f.origin.slice();
              const dir = f.dir.slice();
              origin[flip] = -origin[flip];
              dir[flip] = -dir[flip];
              return { ...f, origin, dir };
            }
            return {
              ...f,
              offsetX: axis === 'x' ? -f.offsetX : f.offsetX,
              offsetZ: axis === 'z' ? -f.offsetZ : f.offsetZ
            };
          }),
          indents: (primaryPart.indents || []).map(ind => {
            if (ind.origin) {
              const flip = axis === 'x' ? 0 : axis === 'z' ? 2 : -1;
              const origin = ind.origin.slice();
              const normal = ind.normal.slice();
              if (flip >= 0) { origin[flip] = -origin[flip]; normal[flip] = -normal[flip]; }
              return { ...ind, origin, normal };
            }
            return {
              ...ind,
              offsetX: axis === 'x' ? -ind.offsetX : ind.offsetX,
              offsetZ: axis === 'z' ? -ind.offsetZ : ind.offsetZ
            };
          }),
          pins: (primaryPart.pins || []).map(pin => ({ ...pin })),
          mesh: primaryPart.mesh ? {
            positions: primaryPart.mesh.positions.slice(),
            indices: primaryPart.mesh.indices.slice(),
          } : undefined,
          base: primaryPart.base ? { ...primaryPart.base } : undefined,
        };
        if (axis && copy.shape === 'mesh' && copy.mesh) {
          const positions = copy.mesh.positions.slice();
          const indices = copy.mesh.indices.slice();
          if (axis === 'x') {
            for (let i = 0; i < positions.length; i += 3) positions[i] = -positions[i];
          } else if (axis === 'z') {
            for (let i = 2; i < positions.length; i += 3) positions[i] = -positions[i];
          }
          for (let i = 0; i < indices.length; i += 3) {
            const swap = indices[i + 1];
            indices[i + 1] = indices[i + 2];
            indices[i + 2] = swap;
          }
          copy.mesh = { positions, indices };
        }
        setParts(prev => [...prev, copy]);
        setSelectedIds([copy.id]);
        showToast(`Created ${copy.name}`);
      };

      const bytesFromFile = async (file) => {
        const buffer = await file.arrayBuffer();
        return new Uint8Array(buffer);
      };

      const importBytes = async (filename, bytes) => {
        const bed = PRINTER_BEDS[stateRef.current.bedKey] || PRINTER_BEDS.std;
        const parsed = window.SnapPartMesh.parseFile(filename, bytes, bed, stateRef.current.parts);
        if (!parsed || parsed.error) {
          showToast(parsed && parsed.error ? parsed.error : 'Could not read that file.');
          return parsed;
        }
        pushUndo('Import', '↓');
        const made = parsed.parts.map((spec) => ({ ...spec, id: nextId() }));
        setParts(prev => [...prev, ...made]);
        setSelectedIds(made.map(p => p.id));
        showToast(parsed.message);
        return parsed;
      };
      importBytesRef.current = importBytes;

      const handleImportFile = async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          await importBytes(file.name, await bytesFromFile(file));
        } catch (err) {
          showToast('Could not read that file.');
        }
        e.target.value = '';
      };

      const requestImport = async () => {
        const desktop = window.SnapPartDesktop;
        if (desktop && desktop.isTauri()) {
          try {
            const picked = await desktop.openFile();
            if (picked && picked.bytes) await importBytes(picked.name, picked.bytes);
          } catch (err) {
            showToast(err && err.message ? String(err.message) : 'Could not open that file.');
          }
          return;
        }
        fileInputRef.current?.click();
      };

      const saveBytes = async (filename, bytes, mime, filters) => {
        const desktop = window.SnapPartDesktop;
        if (desktop && desktop.isTauri()) {
          const path = await desktop.saveBytes(filename, bytes, filters);
          if (path) showToast('Saved ' + filename);
          return path;
        }
        const blob = new Blob([bytes], { type: mime });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1500);
        showToast('Saved ' + filename);
        return filename;
      };

      const downloadSTL = async () => {
        if (!stateRef.current.parts.length) {
          showToast('Add a part before exporting.');
          return;
        }
        if (!window.SnapPartMesh || !window.SnapPartMesh.isReady()) {
          showToast('Modeling tools are still starting. Try the export again in a moment.');
          return;
        }
        const plate = stateRef.current.parts;
        const bytes = window.SnapPartMesh.exportSTL(plate);
        const warning = window.SnapPartMesh.takeExportWarning ? window.SnapPartMesh.takeExportWarning() : '';
        if (!bytes) {
          showToast(window.SnapPartMeshError || 'Could not build a solid for the STL export.');
          return;
        }
        try {
          const saved = await saveBytes('SnapPart3D_Model.stl', bytes, 'model/stl', [{ name: 'STL mesh', extensions: ['stl'] }]);
          if (saved) showToast(warning ? 'Saved STL. ' + warning : 'Saved SnapPart3D_Model.stl');
        } catch (err) {
          showToast(err && err.message ? String(err.message) : 'Could not write the STL file.');
        }
      };

      const download3MF = async () => {
        if (!stateRef.current.parts.length) {
          showToast('Add a part before exporting.');
          return;
        }
        if (!window.SnapPartMesh || !window.SnapPartMesh.isReady()) {
          showToast('Modeling tools are still starting. Try the export again in a moment.');
          return;
        }
        const plate = stateRef.current.parts;
        const bytes = window.SnapPartMesh.export3MF(plate);
        const warning = window.SnapPartMesh.takeExportWarning ? window.SnapPartMesh.takeExportWarning() : '';
        if (!bytes) {
          showToast(window.SnapPartMeshError || 'Could not build a solid for the 3MF export.');
          return;
        }
        try {
          const saved = await saveBytes('SnapPart3D_Plate.3mf', bytes, 'model/3mf', [{ name: '3MF', extensions: ['3mf'] }]);
          if (saved) showToast(warning ? 'Saved 3MF. ' + warning : 'Saved SnapPart3D_Plate.3mf');
        } catch (err) {
          showToast(err && err.message ? String(err.message) : 'Could not write the 3MF file.');
        }
      };

      const currentPreset = () => window.SnapPartAI.presetById(aiSettings.providerId);
      const currentBaseUrl = () => {
        const preset = currentPreset();
        const edited = aiSettings.urls && aiSettings.urls[preset.id];
        return (edited != null && edited !== '') ? edited : preset.baseUrl;
      };
      const currentModel = () => (aiSettings.models && aiSettings.models[aiSettings.providerId]) || selectedModel || '';

      const aiHttp = (url, opts) => {
        const desktop = window.SnapPartDesktop;
        if (desktop && desktop.http) return desktop.http(url, opts);
        return fetch(url).then(async (res) => ({ ok: res.ok, status: res.status, text: await res.text() })).catch(() => ({ ok: false, status: 0, text: '', error: 'network' }));
      };

      const aiTimeoutSec = Math.max(30, Math.min(3600, Math.round(Number(aiSettings.timeoutSec) || 600)));
      const aiStream = (url, opts) => {
        const desktop = window.SnapPartDesktop;
        if (desktop && desktop.stream) return desktop.stream(url, opts);
        return aiHttp(url, opts);
      };

      useEffect(() => {
        if (!aiBusy) setAiProgress(null);
      }, [aiBusy]);

      useEffect(() => {
        if (!aiBusy) return undefined;
        const timer = setInterval(() => setAiTick((n) => n + 1), 1000);
        return () => clearInterval(timer);
      }, [aiBusy]);

      const aiStatusNode = () => {
        if (!aiBusy) return null;
        const secs = aiProgress ? Math.max(0, Math.round((Date.now() - aiProgress.startedAt) / 1000)) : 0;
        const phase = aiProgress ? aiProgress.phase : 'waiting';
        const text = phase === 'thinking'
          ? `Thinking… ${aiProgress.thinkingChars} characters of reasoning so far`
          : phase === 'writing'
            ? 'Writing the answer…'
            : 'Waiting for the model to start. A large model on a CPU can take a few minutes.';
        return (
          <div data-testid="ai-thinking" data-stamp={aiTick} className="p-2 rounded-xl bg-purple-950/50 border border-purple-500/40 text-purple-100 flex items-center gap-2">
            <span className="inline-block w-2.5 h-2.5 rounded-full bg-purple-300 animate-pulse shrink-0" />
            <span className="flex-1 min-w-0">{text} <span className="text-purple-300/80">({secs} s of {aiTimeoutSec} s)</span></span>
            <button data-testid="ai-stop" type="button" onClick={stopAiWait} className="px-2 py-0.5 rounded border border-purple-400 text-[10px] shrink-0">Stop waiting</button>
          </div>
        );
      };

      const aiNoticeNode = () => (aiFailNotice ? (
        <div data-testid="ai-fail-notice" className="p-2 rounded-xl bg-amber-950/60 border border-amber-500/50 text-amber-100">
          <div className="font-semibold">AI help is not working ({aiFailNotice.count} tries failed)</div>
          <div className="mt-0.5">{aiFailNotice.message}</div>
          <div className="mt-1 flex gap-1.5">
            <button type="button" onClick={connectOllama} className="px-2 py-0.5 rounded border border-amber-400 text-[10px]">Check connection</button>
            <button type="button" onClick={() => { setAiFailNotice(null); aiFailRef.current = { message: '', count: 0 }; }} className="px-2 py-0.5 rounded border border-slate-500 text-[10px]">Dismiss</button>
          </div>
        </div>
      ) : null);

      const stopAiWait = () => {
        aiRunRef.current += 1;
        setAiBusy(false);
        setAiProgress(null);
        setAiLogs(prev => [...prev, { role: 'assistant', text: 'Stopped waiting. The model may still be working on it in the background.' }]);
      };

      const connectOllama = async () => {
        const preset = currentPreset();
        const result = await window.SnapPartAI.listModels({
          preset,
          baseUrl: currentBaseUrl(),
          apiKey: aiKey,
          desktop: !!(window.SnapPartDesktop && window.SnapPartDesktop.isTauri()),
          http: aiHttp,
          timeoutMs: 8000,
        });
        if (!result.ok) {
          setOllamaStatus('offline');
          setAiSettingsMsg(result.message);
          showToast(result.message);
          return;
        }
        setOllamaModels(result.models);
        setAiModelChoices(result.models);
        if (result.models.length && !currentModel()) {
          setSelectedModel(result.models[0]);
          setAiSettings(prev => ({ ...prev, models: { ...prev.models, [preset.id]: result.models[0] } }));
        }
        setOllamaStatus('connected');
        setAiSettingsMsg(result.message);
        showToast(result.message);
      };

      const saveAiKey = async (secret) => {
        const provider = aiSettings.providerId || 'ollama';
        const desktop = window.SnapPartDesktop;
        if (desktop && desktop.isTauri()) {
          const stored = secret ? await desktop.keySet(provider, secret) : await desktop.keyClear(provider);
          if (stored && stored.ok) {
            try { localStorage.removeItem('snappart.ai.key.' + provider); } catch (err) { /* ignore */ }
            setAiKeyStore(secret ? 'keychain' : 'none');
            setAiKey(secret);
            setAiSettingsMsg(secret ? 'Key saved in the OS keychain on this computer.' : 'Key removed.');
            return;
          }
        }
        try {
          if (secret) localStorage.setItem('snappart.ai.key.' + provider, secret);
          else localStorage.removeItem('snappart.ai.key.' + provider);
        } catch (err) { /* ignore */ }
        setAiKey(secret);
        setAiKeyStore(secret ? 'local' : 'none');
        setAiSettingsMsg(secret
          ? 'Key saved in local app storage on this computer. It is not sent anywhere except the provider you choose.'
          : 'Key removed.');
      };

      const applyAiMutationToSelected = (target, ops) => {
        if (!target) return null;
        let updated = {
          ...target,
          features: [...(target.features || [])],
          indents: [...(target.indents || [])],
          pins: [...(target.pins || [])]
        };
        const changes = [];

        if (typeof ops.w === 'number' && ops.w > 4) {
          const delta = ops.w - updated.w;
          updated.features = updated.features.map(f => ({
            ...f,
            offsetX: f.offsetX > 0 ? +(f.offsetX + delta / 2).toFixed(1) : f.offsetX < 0 ? +(f.offsetX - delta / 2).toFixed(1) : 0
          }));
          updated.w = +Math.max(8, Math.min(340, ops.w)).toFixed(1);
          changes.push(`width → ${updated.w} mm`);
        }
        if (typeof ops.d === 'number' && ops.d > 4) {
          updated.d = +Math.max(8, Math.min(320, ops.d)).toFixed(1);
          changes.push(`depth → ${updated.d} mm`);
        }
        if (typeof ops.h === 'number' && ops.h > 1) {
          updated.h = +Math.max(2, Math.min(250, ops.h)).toFixed(1);
          changes.push(`height → ${updated.h} mm`);
        }
        if (ops.shape && ['box', 'cylinder', 'tube', 'bracket'].includes(ops.shape)) {
          updated.shape = ops.shape;
          changes.push(`shape → ${ops.shape}`);
        }
        if (typeof ops.rx === 'number') { updated.rx = ops.rx; changes.push(`rotate X → ${ops.rx}°`); }
        if (typeof ops.ry === 'number') { updated.ry = ops.ry; changes.push(`rotate Y → ${ops.ry}°`); }
        if (typeof ops.rz === 'number') { updated.rz = ops.rz; changes.push(`rotate Z → ${ops.rz}°`); }

        if (ops.bevel) {
          updated.bevel = {
            style: ops.bevel.style === 'bevel' ? 'bevel' : 'round',
            radius: Math.max(0.5, Math.min(12, Number(ops.bevel.radius) || 2.5))
          };
          changes.push(`${updated.bevel.style} (${updated.bevel.radius} mm)`);
        }
        if (ops.hollow) {
          if (ops.hollow.mode === 'solid') {
            updated.hollow = null;
            changes.push('made solid');
          } else if (ops.hollow.mode === 'rib') {
            const count = Math.max(1, Math.min(8, Math.round(Number(ops.hollow.ribCount) || 3)));
            updated.hollow = { mode: 'rib', wall: updated.hollow?.wall || 2.4, ribCount: count };
            changes.push(`added ${count} reinforcing ribs`);
          } else {
            const wall = Math.max(1.2, Math.min(12, Number(ops.hollow.wall) || 2.4));
            updated.hollow = { mode: 'hollow', wall, ribCount: 3 };
            changes.push(`hollowed (${wall} mm wall)`);
          }
        }
        if (ops.addIndent) {
          const iw = Math.min(updated.w - 3, Math.max(4, Number(ops.addIndent.w) || Math.round(updated.w * 0.5)));
          const id = Math.min(updated.d - 3, Math.max(4, Number(ops.addIndent.d) || Math.round(updated.d * 0.5)));
          const depth = Math.min(updated.h - 1.2, Math.max(0.8, Number(ops.addIndent.depth) || 3.5));
          const profile = ['straight', 'chamfer', 'rounded'].includes(ops.addIndent.profile) ? ops.addIndent.profile : 'chamfer';
          const shape = ['rect', 'pill', 'circle'].includes(ops.addIndent.shape) ? ops.addIndent.shape : 'rect';
          updated.indents.push({
            shape,
            profile,
            w: iw,
            d: id,
            depth,
            edgeRadius: 2.0,
            offsetX: Number(ops.addIndent.offsetX) || 0,
            offsetZ: Number(ops.addIndent.offsetZ) || 0
          });
          changes.push(`added ${iw}×${id}×${depth} mm ${profile} pocket indent`);
        }
        if (ops.addHole) {
          const diam = Math.max(1.5, Math.min(Math.min(updated.w, updated.d) - 2, Number(ops.addHole.diameter) || 5.2));
          const type = ['through', 'countersink', 'slot', 'boss'].includes(ops.addHole.type) ? ops.addHole.type : 'through';
          updated.features.push({
            type,
            preset: ops.addHole.preset || 'custom',
            diameter: diam,
            offsetX: Number(ops.addHole.offsetX) || 0,
            offsetZ: Number(ops.addHole.offsetZ) || 0
          });
          changes.push(`added ${diam} mm ${type}`);
        }
        if (ops.clearHoles) {
          updated.features = [];
          changes.push('removed all holes');
        }
        if (ops.color) {
          updated.color = ops.color;
          changes.push('updated color');
        }

        return { updated, changes };
      };

      const parseNaturalLanguageEdit = (prompt, target) => {
        const lower = prompt.toLowerCase();
        const ops = {};

        if (lower.includes('indent') || lower.includes('pocket') || lower.includes('dip') || lower.includes('recess')) {
          const triple = lower.match(/(\d+(?:\.\d+)?)\s*(?:mm)?\s*(?:x|×|by)\s*(\d+(?:\.\d+)?)\s*(?:mm)?\s*(?:x|×|by)\s*(\d+(?:\.\d+)?)/);
          const double = lower.match(/(\d+(?:\.\d+)?)\s*(?:mm)?\s*(?:x|×|by)\s*(\d+(?:\.\d+)?)/);
          const profile = lower.includes('round') ? 'rounded' : lower.includes('straight') ? 'straight' : 'chamfer';
          const shape = lower.includes('circle') || lower.includes('round pocket') ? 'circle' : 'rect';
          ops.addIndent = {
            shape,
            profile,
            w: triple ? parseFloat(triple[1]) : double ? parseFloat(double[1]) : Math.round(target.w * 0.55),
            d: triple ? parseFloat(triple[2]) : double ? parseFloat(double[2]) : Math.round(target.d * 0.55),
            depth: triple ? parseFloat(triple[3]) : 3.5,
            offsetX: 0,
            offsetZ: 0
          };
          return ops;
        }

        const tripleMatch = lower.match(/(\d+(?:\.\d+)?)\s*(?:mm)?\s*(?:x|×|by)\s*(\d+(?:\.\d+)?)\s*(?:mm)?\s*(?:x|×|by)\s*(\d+(?:\.\d+)?)/);
        if (tripleMatch) {
          ops.w = parseFloat(tripleMatch[1]);
          ops.d = parseFloat(tripleMatch[2]);
          ops.h = parseFloat(tripleMatch[3]);
        } else {
          const doubleMatch = lower.match(/(\d+(?:\.\d+)?)\s*(?:mm)?\s*(?:x|×|by)\s*(\d+(?:\.\d+)?)/);
          if (doubleMatch) {
            ops.w = parseFloat(doubleMatch[1]);
            ops.d = parseFloat(doubleMatch[2]);
          }
        }

        const wBefore = lower.match(/(\d+(?:\.\d+)?)\s*(?:mm)?\s*(?:wide|width|long)\b/);
        const wSet = lower.match(/(?:width|length|wide|long)\s*(?:to|of|=|:)?\s*(\d+(?:\.\d+)?)\s*(?:mm)?/);
        const wDelta = lower.match(/(?:wider|longer|stretch|extend)\s*(?:by)?\s*(\d+(?:\.\d+)?)\s*(?:mm)?/);
        const wShrink = lower.match(/(?:narrower|shorter|shrink width)\s*(?:by)?\s*(\d+(?:\.\d+)?)\s*(?:mm)?/);
        if (wSet) ops.w = parseFloat(wSet[1]);
        else if (wBefore) ops.w = parseFloat(wBefore[1]);
        else if (wDelta) ops.w = target.w + parseFloat(wDelta[1]);
        else if (wShrink) ops.w = Math.max(10, target.w - parseFloat(wShrink[1]));
        else if (lower.includes('wider') || lower.includes('longer') || lower.includes('stretch')) ops.w = target.w + 25;

        const dSet = lower.match(/(?:depth|deep)\s*(?:to|of|=|:)?\s*(\d+(?:\.\d+)?)\s*(?:mm)?/);
        const dDelta = lower.match(/(?:deeper)\s*(?:by)?\s*(\d+(?:\.\d+)?)\s*(?:mm)?/);
        if (dSet) ops.d = parseFloat(dSet[1]);
        else if (dDelta) ops.d = target.d + parseFloat(dDelta[1]);

        const hBefore = lower.match(/(\d+(?:\.\d+)?)\s*(?:mm)?\s*(?:tall|high|thick)\b/);
        const hSet = lower.match(/(?:height|tall|thick|thickness)\s*(?:to|of|=|:)?\s*(\d+(?:\.\d+)?)\s*(?:mm)?/);
        const hDelta = lower.match(/(?:taller|higher|thicker)\s*(?:by)?\s*(\d+(?:\.\d+)?)\s*(?:mm)?/);
        const hShrink = lower.match(/(?:shorter|thinner|flatter)\s*(?:by)?\s*(\d+(?:\.\d+)?)\s*(?:mm)?/);
        if (hSet && !lower.includes('wall')) ops.h = parseFloat(hSet[1]);
        else if (hBefore && !lower.includes('wall')) ops.h = parseFloat(hBefore[1]);
        else if (hDelta && !lower.includes('wall')) ops.h = target.h + parseFloat(hDelta[1]);
        else if (hShrink && !lower.includes('wall')) ops.h = Math.max(3, target.h - parseFloat(hShrink[1]));
        else if (lower.includes('taller')) ops.h = target.h + 15;

        if (lower.includes('cylinder') || lower.includes('round post')) ops.shape = 'cylinder';
        else if (lower.includes('tube') || lower.includes('sleeve') || lower.includes('ring')) ops.shape = 'tube';
        else if (lower.includes('bracket') || lower.includes('l-shape')) ops.shape = 'bracket';
        else if (lower.includes('box') || lower.includes('block') || lower.includes('rectangle')) ops.shape = 'box';

        if (lower.includes('rotate') || lower.includes('turn') || lower.includes('tilt') || lower.includes('flip')) {
          const degMatch = lower.match(/(-?\d+(?:\.\d+)?)\s*(?:deg|°)?/);
          const deg = degMatch ? parseFloat(degMatch[1]) : 90;
          if (lower.includes('x')) ops.rx = +(((target.rx || 0) + deg) % 360).toFixed(1);
          else if (lower.includes('z')) ops.rz = +(((target.rz || 0) + deg) % 360).toFixed(1);
          else ops.ry = +(((target.ry || 0) + deg) % 360).toFixed(1);
        }

        if (lower.includes('round') || lower.includes('fillet') || lower.includes('bevel') || lower.includes('chamfer')) {
          const rMatch = lower.match(/(\d+(?:\.\d+)?)\s*mm/);
          ops.bevel = {
            style: (lower.includes('bevel') || lower.includes('chamfer')) ? 'bevel' : 'round',
            radius: rMatch ? parseFloat(rMatch[1]) : 2.5
          };
        }

        if (lower.includes('solid') && !lower.includes('box')) {
          ops.hollow = { mode: 'solid' };
        } else if (lower.includes('rib')) {
          const ribMatch = lower.match(/(\d+)\s*rib/);
          ops.hollow = { mode: 'rib', ribCount: ribMatch ? parseInt(ribMatch[1], 10) : 3 };
        } else if (lower.includes('hollow') || lower.includes('shell')) {
          const wallMatch = lower.match(/(\d+(?:\.\d+)?)\s*mm/);
          ops.hollow = { mode: 'hollow', wall: wallMatch ? parseFloat(wallMatch[1]) : 2.4 };
        }

        if (lower.includes('remove hole') || lower.includes('clear hole') || lower.includes('delete hole')) {
          ops.clearHoles = true;
        } else if (lower.includes('hole') || lower.includes('slot') || lower.includes('boss') || lower.includes('countersink')) {
          let diam = 5.2;
          let preset = 'custom';
          if (lower.includes('m3')) { diam = 3.2; preset = 'M3'; }
          else if (lower.includes('m4')) { diam = 4.2; preset = 'M4'; }
          else if (lower.includes('m5')) { diam = 5.2; preset = 'M5'; }
          else if (lower.includes('1/4')) { diam = 6.5; preset = '1/4-20'; }
          else {
            const dMatch = lower.match(/(\d+(?:\.\d+)?)\s*mm/);
            if (dMatch) diam = parseFloat(dMatch[1]);
          }
          const hType = lower.includes('countersink') ? 'countersink'
            : lower.includes('slot') ? 'slot'
            : lower.includes('boss') ? 'boss'
            : 'through';
          ops.addHole = { type: hType, preset, diameter: diam, offsetX: 0, offsetZ: 0 };
        }

        const colorMap = { red: 0xf43f5e, blue: 0x38bdf8, green: 0x10b981, orange: 0xf97316, purple: 0xa855f7, yellow: 0xfbbf24 };
        Object.entries(colorMap).forEach(([cName, hex]) => {
          if (lower.includes(cName)) ops.color = hex;
        });

        return ops;
      };

      const runAiCommand = async () => {
        const prompt = aiPrompt.trim();
        if (!prompt) return;
        setAiLogs(prev => [...prev, { role: 'user', text: prompt }]);
        setAiPrompt('');

        if (!primaryPart) {
          setAiLogs(prev => [...prev, { role: 'assistant', text: 'Click any 3D object on the build plate first so I know which part to modify.' }]);
          return;
        }

        setAiBusy(true);
        aiRunRef.current += 1;
        const runId = aiRunRef.current;
        setAiProgress({ startedAt: Date.now(), phase: 'waiting', thinkingChars: 0, contentChars: 0 });
        const target = primaryPart;
        const lower = prompt.toLowerCase();
        let llmOps = null;
        let llmReply = '';

        let providerNote = '';
        const modelName = currentModel();
        if (modelName) {
          const systemInstruction = `You are a 3D CAD geometry engine for SnapPart 3D. Modify ONLY the selected part: ${JSON.stringify(target)}.
Return ONLY a valid JSON object (no markdown) with optional fields:
{"w": number, "d": number, "h": number, "shape": "box"|"cylinder"|"tube"|"bracket", "rx": number, "ry": number, "rz": number, "bevel": {"style":"round"|"bevel","radius":number}, "hollow": {"mode":"hollow"|"rib"|"solid","wall":number,"ribCount":number}, "addIndent": {"shape":"rect"|"pill"|"circle","profile":"straight"|"chamfer"|"rounded","w":number,"d":number,"depth":number,"offsetX":number,"offsetZ":number}, "addHole": {"type":"through"|"countersink"|"slot"|"boss","diameter":number,"offsetX":number,"offsetZ":number}, "clearHoles": boolean, "summary": "short confirmation"}.`;
          const result = await window.SnapPartAI.complete({
            preset: currentPreset(),
            baseUrl: currentBaseUrl(),
            apiKey: aiKey,
            model: modelName,
            system: systemInstruction,
            prompt,
            image: aiImage,
            desktop: !!(window.SnapPartDesktop && window.SnapPartDesktop.isTauri()),
            http: aiHttp,
            stream: aiStream,
            timeoutMs: aiTimeoutSec * 1000,
            onProgress: (p) => {
              if (aiRunRef.current !== runId) return;
              setAiProgress(prev => ({ startedAt: prev ? prev.startedAt : Date.now(), phase: p.phase, thinkingChars: p.thinkingChars, contentChars: p.contentChars }));
            },
          });
          // The person pressed Stop waiting: drop the late answer.
          if (aiRunRef.current !== runId) return;
          if (result.ok) {
            llmOps = result.ops;
            llmReply = [result.note, result.summary].filter(Boolean).join(' ');
            setOllamaStatus('connected');
            aiFailRef.current = { message: '', count: 0 };
            setAiFailNotice(null);
          } else {
            providerNote = result.message || 'The AI provider could not complete that request.';
            setOllamaStatus('offline');
            const same = aiFailRef.current.message === providerNote;
            aiFailRef.current = { message: providerNote, count: same ? aiFailRef.current.count + 1 : 1 };
            // Three in a row: one notice that keeps the count, not the same line again each time.
            if (aiFailRef.current.count >= 3) {
              setAiFailNotice({ message: providerNote, count: aiFailRef.current.count });
              providerNote = '';
            }
          }
        }

        if (lower.includes('stack') || lower.includes('on top')) {
          stackSelectedRelativeToTarget('top');
          setAiLogs(prev => [...prev, { role: 'assistant', text: llmReply || `Stacked "${target.name}" flush on top of the neighboring part.` }]);
          setAiBusy(false);
          return;
        }
        if (lower.includes('below') || lower.includes('under')) {
          stackSelectedRelativeToTarget('below');
          setAiLogs(prev => [...prev, { role: 'assistant', text: llmReply || `Placed "${target.name}" directly underneath the target part.` }]);
          setAiBusy(false);
          return;
        }
        if (lower.includes('split') || lower.includes('cut in half')) {
          executeCutSplit();
          setAiLogs(prev => [...prev, { role: 'assistant', text: llmReply || `Split "${target.name}" into two pieces with friction-fit alignment pins.` }]);
          setAiBusy(false);
          return;
        }
        if (lower.includes('snap flat') || lower.includes('lay flat') || lower.includes('on bed')) {
          snapRotationToNearestFace(target.id);
          setAiLogs(prev => [...prev, { role: 'assistant', text: llmReply || `Snapped "${target.name}" flat onto the build plate.` }]);
          setAiBusy(false);
          return;
        }
        if (lower.includes('duplicate') || lower.includes('copy') || lower.includes('mirror')) {
          duplicateOrMirror(lower.includes('mirror') ? 'x' : null);
          setAiLogs(prev => [...prev, { role: 'assistant', text: llmReply || `Created a copy of "${target.name}" on the build plate.` }]);
          setAiBusy(false);
          return;
        }

        const parsedOps = llmOps || parseNaturalLanguageEdit(prompt, target);
        const result = applyAiMutationToSelected(target, parsedOps);

        if (result && result.changes.length > 0) {
          pushUndo('Edit', '✦');
          setParts(prev => prev.map(p => p.id === target.id ? result.updated : p));
          const summaryText = llmReply || `Updated "${target.name}": ${result.changes.join(', ')}.`;
          setAiLogs(prev => [...prev, { role: 'assistant', text: summaryText }]);
          showToast(`AI updated ${target.name}`);
        } else {
          setAiLogs(prev => [
            ...prev,
            {
              role: 'assistant',
              text: providerNote || (aiFailRef.current.count >= 3 ? 'Still not connected, see the notice above.' : `Selected "${target.name}" (${target.w}×${target.d}×${target.h} mm). Try specifying a change like "make it 95mm wide", "add a 30x20x4mm pocket indent", "hollow with 2mm walls", or "add an M5 hole".`)
            }
          ]);
        }

        setAiBusy(false);
      };

      const bed = PRINTER_BEDS[bedKey];
      const oversizedParts = parts.filter(p => p.w > bed.w || p.d > bed.d || p.h > bed.h);

      const tools = [
        { id: 'add', label: 'Import / Add', icon: '+' },
        { id: 'merge', label: 'Combine', icon: '⧉' },
        { id: 'stretch', label: 'Stretch', icon: '↔' },
        { id: 'rotate', label: 'Rotate', icon: '↻' },
        { id: 'cut', label: 'Cut / Split', icon: '✂' },
        { id: 'hole', label: 'Hole & Mount', icon: '◎' },
        { id: 'thread', label: 'Add Thread', icon: '⌇' },
        { id: 'indent', label: 'Indent / Dip', icon: '⌴' },
        { id: 'bevel', label: 'Round / Bevel', icon: '╭' },
        { id: 'hollow', label: 'Hollow & Rib', icon: '回' },
        { id: 'mirror', label: 'Mirror / Copy', icon: '⇄' }
      ];

      const selectedParts = () => {
        const live = stateRef.current;
        return live.parts.filter((part) => live.selectedIds.includes(part.id));
      };

      const clonePart = (part, dx, dz) => {
        const copy = JSON.parse(snapshotParts([part]))[0];
        copy.id = nextId();
        copy.name = part.name + ' (Copy)';
        copy.x = +((part.x || 0) + dx).toFixed(2);
        copy.z = +((part.z || 0) + dz).toFixed(2);
        return copy;
      };

      const duplicateSelected = () => {
        const chosen = selectedParts();
        if (!chosen.length) {
          showToast('Select a part to duplicate.');
          return;
        }
        pushUndo('Duplicate', '⧉');
        const copies = chosen.map((part, index) => clonePart(part, 18, 18 + index));
        setParts((prev) => prev.concat(copies));
        setSelectedIds(copies.map((part) => part.id));
        showToast(copies.length > 1 ? 'Duplicated ' + copies.length + ' parts' : 'Duplicated ' + copies[0].name);
      };

      const copySelected = () => {
        const chosen = selectedParts();
        if (!chosen.length) {
          showToast('Select a part to copy.');
          return;
        }
        clipboardRef.current = JSON.parse(snapshotParts(chosen));
        showToast('Copied ' + chosen.length + (chosen.length === 1 ? ' part' : ' parts'));
      };

      const pasteClipboard = () => {
        const chosen = clipboardRef.current || [];
        if (!chosen.length) {
          showToast('Copy a part first.');
          return;
        }
        pushUndo('Paste', '⎘');
        const copies = chosen.map((part, index) => clonePart(part, 18, 18 + index));
        setParts((prev) => prev.concat(copies));
        setSelectedIds(copies.map((part) => part.id));
        showToast('Pasted ' + copies.length + (copies.length === 1 ? ' part' : ' parts'));
      };

      const nudgeSelected = (dx, dz) => {
        const ids = stateRef.current.selectedIds || [];
        if (!ids.length) return;
        pushUndo('Nudge', '→', true);
        setParts((prev) => prev.map((part) => (ids.includes(part.id) ? {
          ...part,
          x: +((part.x || 0) + dx).toFixed(2),
          z: +((part.z || 0) + dz).toFixed(2)
        } : part)));
      };

      const frameSelection = () => {
        const live = stateRef.current;
        const list = live.selectedIds.length ? live.parts.filter((part) => live.selectedIds.includes(part.id)) : live.parts;
        if (!list.length) {
          setCameraPreset('iso');
          return;
        }
        let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
        list.forEach((part) => {
          const box = window.SnapPartMesh && window.SnapPartMesh.worldBounds ? window.SnapPartMesh.worldBounds(part) : null;
          if (box) {
            minX = Math.min(minX, box.min[0]); maxX = Math.max(maxX, box.max[0]);
            minY = Math.min(minY, box.min[1]); maxY = Math.max(maxY, box.max[1]);
            minZ = Math.min(minZ, box.min[2]); maxZ = Math.max(maxZ, box.max[2]);
            return;
          }
          minX = Math.min(minX, part.x - part.w / 2); maxX = Math.max(maxX, part.x + part.w / 2);
          minY = Math.min(minY, part.y || 0); maxY = Math.max(maxY, (part.y || 0) + part.h);
          minZ = Math.min(minZ, part.z - part.d / 2); maxZ = Math.max(maxZ, part.z + part.d / 2);
        });
        const c = camStateRef.current;
        c.target.set((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
        c.radius = Math.max(80, Math.max(maxX - minX, maxY - minY, maxZ - minZ) * 2.4);
        updateCamera();
      };

      const layFlatSelected = () => {
        const ids = stateRef.current.selectedIds || [];
        if (!ids.length) return;
        const snap90 = (val) => {
          const snapped = Math.round((val || 0) / 90) * 90;
          return ((snapped + 180) % 360 + 360) % 360 - 180;
        };
        pushUndo('Lay flat', '▭');
        setParts((prev) => prev.map((part) => {
          if (!ids.includes(part.id)) return part;
          const rx = snap90(part.rx);
          const ry = snap90(part.ry);
          const rz = snap90(part.rz);
          const ext = getRotatedHalfExtents(part, rx, ry, rz);
          const restY = Math.max(0, +(ext.hy - part.h / 2).toFixed(2));
          return { ...part, rx, ry, rz, y: restY };
        }));
        showToast('Laid the selection flat on the bed');
      };

      // =========================================================================
      // PROJECT FILES: New, Open, Save, Save As, Recent, Exit
      // =========================================================================

      const PROJECT_FORMAT = 'snappart-3d-project';
      const projectStem = (name) => String(name || 'SnapPart3D_Project').replace(/\.(snappart|json)$/i, '') || 'SnapPart3D_Project';

      const buildProjectBytes = () => {
        const live = stateRef.current;
        const cam = camStateRef.current;
        const project = {
          format: PROJECT_FORMAT,
          version: 2,
          app: APP_VERSION,
          savedAt: new Date().toISOString(),
          bedKey: live.bedKey,
          unit: live.unit,
          parts: JSON.parse(snapshotParts(live.parts)),
          selectedIds: live.selectedIds.slice(),
          tools: {
            active: live.activeTool,
            add: live.addParams, stretch: live.stretchParams, rotate: live.rotateParams, cut: live.cutParams,
            hole: live.holeParams, thread: live.threadParams, indent: live.indentParams,
            bevel: live.bevelParams, hollow: live.hollowParams,
          },
          view: {
            theme: live.theme, showGrid: live.showGrid, gridSpacing: live.gridSpacing, xrayMode: live.xrayMode,
            magnetSnap: live.magnetSnap, safeMode: live.safeMode, stackMode: live.stackMode,
            camera: { target: [cam.target.x, cam.target.y, cam.target.z], radius: cam.radius, theta: cam.theta, phi: cam.phi },
          },
        };
        return new TextEncoder().encode(JSON.stringify(project));
      };

      const refreshRecent = async () => {
        const desktop = window.SnapPartDesktop;
        if (desktop && desktop.isTauri() && desktop.recentProjects) {
          setRecentFiles(await desktop.recentProjects());
        }
      };

      const markSaved = (name, path) => {
        setDocName(name);
        setDocPath(path || '');
        setDocDirty(false);
        docRef.current = { dirty: false, path: path || '', name };
      };

      // Replace the whole scene. history, selection, tool settings and the camera come with it.
      const applyProject = (data, name, path) => {
        const cleanParts = (data.parts || []).filter((part) => part && typeof part === 'object' && part.id && part.w > 0 && part.d > 0 && part.h > 0);
        historyRef.current = [{ id: ++historySeq.current, label: 'Opened ' + name, icon: '●', parts: JSON.stringify(cleanParts) }];
        cursorRef.current = 0;
        gestureRef.current = null;
        keepRef.current = false;
        restoreRef.current = true;
        notePartIds(cleanParts);
        docQuietRef.current = true;
        setParts(cleanParts);
        const known = new Set(cleanParts.map((part) => part.id));
        setSelectedIds((data.selectedIds || []).filter((id) => known.has(id)));
        if (data.bedKey && PRINTER_BEDS[data.bedKey]) setBedKey(data.bedKey);
        if (data.unit === 'in' || data.unit === 'mm') setUnit(data.unit);
        const tools = data.tools || {};
        const merge = (setter, saved) => { if (saved && typeof saved === 'object') setter(prev => ({ ...prev, ...saved })); };
        merge(setAddParams, tools.add); merge(setStretchParams, tools.stretch); merge(setRotateParams, tools.rotate);
        merge(setCutParams, tools.cut); merge(setHoleParams, tools.hole); merge(setThreadParams, tools.thread);
        merge(setIndentParams, tools.indent); merge(setBevelParams, tools.bevel); merge(setHollowParams, tools.hollow);
        if (typeof tools.active === 'string' && tools.active) setActiveTool(tools.active);
        const view = data.view || {};
        if (typeof view.theme === 'string') setTheme(view.theme);
        if (typeof view.showGrid === 'boolean') setShowGrid(view.showGrid);
        if (typeof view.xrayMode === 'boolean') setXrayMode(view.xrayMode);
        if (typeof view.magnetSnap === 'boolean') setMagnetSnap(view.magnetSnap);
        if (typeof view.safeMode === 'boolean') setSafeMode(view.safeMode);
        if (typeof view.stackMode === 'string') setStackMode(view.stackMode);
        if (view.gridSpacing > 0) setGridSpacing(view.gridSpacing);
        if (view.camera && Array.isArray(view.camera.target)) {
          const c = camStateRef.current;
          clearCamGoal();
          c.target.set(+view.camera.target[0] || 0, +view.camera.target[1] || 0, +view.camera.target[2] || 0);
          c.radius = +view.camera.radius || c.radius;
          c.theta = +view.camera.theta || 0;
          c.phi = +view.camera.phi || c.phi;
          updateCamera();
        }
        publishHistory();
        markSaved(name, path);
      };

      const loadProjectBytes = (name, path, bytes) => {
        let data;
        try {
          data = JSON.parse(new TextDecoder('utf-8').decode(bytes));
        } catch (err) {
          showToast('That file is not a SnapPart project.');
          return false;
        }
        const known = data && (data.format === PROJECT_FORMAT || data.format === 'snappart-project');
        if (!known || !Array.isArray(data.parts)) {
          showToast('That file is not a SnapPart project.');
          return false;
        }
        if (data.version > 2) {
          showToast('That project was made by a newer SnapPart. Update the app to open it.');
          return false;
        }
        applyProject(data, name, path);
        showToast('Opened ' + name);
        return true;
      };

      // Ask before throwing away unsaved work. Resolves true when it is fine to go on.
      const needsSave = () => {
        const doc = docRef.current;
        return doc.dirty && (stateRef.current.parts.length > 0 || !!doc.path);
      };
      const askUnsaved = (action) => new Promise((resolve) => {
        setUnsavedAsk({ action, resolve });
      });
      const confirmDiscard = async (action) => {
        if (!needsSave()) return true;
        const answer = await askUnsaved(action);
        setUnsavedAsk(null);
        if (answer === 'cancel') return false;
        if (answer === 'save') return await saveProject(false);
        return true;
      };

      const saveProject = async (asNew) => {
        if (!window.SnapPartMesh || !stateRef.current.parts) return false;
        const bytes = buildProjectBytes();
        const stem = projectStem(docRef.current.name === 'Untitled' ? 'SnapPart3D_Project' : docRef.current.name);
        const desktop = window.SnapPartDesktop;
        try {
          if (desktop && desktop.isTauri()) {
            const path = await desktop.saveProject(stem + '.snappart', bytes, { reuse: !asNew && !!docRef.current.path });
            if (!path) return false;
            const label = String(path).split(/[/\\]/).pop();
            markSaved(label, path);
            showToast('Saved ' + label);
            refreshRecent();
            return true;
          }
          const blob = new Blob([bytes], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = stem + '.snappart';
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1500);
          markSaved(stem + '.snappart', '');
          showToast('Saved ' + stem + '.snappart');
          return true;
        } catch (err) {
          showToast(err && err.message ? String(err.message) : (typeof err === 'string' ? err : 'Could not save the project.'));
          return false;
        }
      };

      const newProject = async () => {
        setFileMenuOpen(false);
        if (!(await confirmDiscard('start a new project'))) return;
        historyRef.current = [{ id: ++historySeq.current, label: 'Empty plate', icon: '●', parts: '[]' }];
        cursorRef.current = 0;
        gestureRef.current = null;
        keepRef.current = false;
        restoreRef.current = true;
        docQuietRef.current = true;
        setParts([]);
        setSelectedIds([]);
        setActiveTool('select');
        setCameraPreset('iso');
        publishHistory();
        markSaved('Untitled', '');
        const desktop = window.SnapPartDesktop;
        if (desktop && desktop.isTauri()) desktop.forgetProject();
        showToast('New project');
      };

      const openProjectFile = async (recentPath) => {
        setFileMenuOpen(false);
        if (!(await confirmDiscard('open another project'))) return;
        const desktop = window.SnapPartDesktop;
        if (desktop && desktop.isTauri()) {
          try {
            const picked = await desktop.openProject(recentPath || null);
            if (picked) {
              loadProjectBytes(picked.name, picked.path, picked.bytes);
              refreshRecent();
            }
          } catch (err) {
            showToast(err && err.message ? String(err.message) : (typeof err === 'string' ? err : 'Could not open that project.'));
            refreshRecent();
          }
          return;
        }
        if (projectInputRef.current) projectInputRef.current.click();
      };

      const handleProjectFile = async (e) => {
        const file = e.target.files && e.target.files[0];
        e.target.value = '';
        if (!file) return;
        try {
          loadProjectBytes(file.name, '', new Uint8Array(await file.arrayBuffer()));
        } catch (err) {
          showToast('Could not read that file.');
        }
      };

      const exitApp = async () => {
        setFileMenuOpen(false);
        if (!(await confirmDiscard('exit'))) return;
        const desktop = window.SnapPartDesktop;
        if (desktop && desktop.isTauri()) {
          try { await desktop.destroyWindow(); } catch (err) { showToast('Could not close the window.'); }
          return;
        }
        window.__snappartExitRequested = true;
        showToast('Close this browser tab to exit.');
        try { window.close(); } catch (err) { /* the browser decides */ }
      };

      // The window's close button asks too. Everything it needs is read from refs, so one listener is enough.
      closeGuardRef.current = async (event) => {
        if (!needsSave()) return;
        event.preventDefault();
        const answer = await askUnsaved('close');
        setUnsavedAsk(null);
        if (answer === 'cancel') return;
        if (answer === 'save' && !(await saveProject(false))) return;
        const desktop = window.SnapPartDesktop;
        if (desktop && desktop.destroyWindow) await desktop.destroyWindow();
      };

      const persistShortcuts = (next) => {
        setShortcutMap(next);
        try { localStorage.setItem('snappart.shortcuts', JSON.stringify(next)); } catch (err) { /* storage full */ }
      };

      const assignShortcut = (actionId, combo) => {
        const owner = SHORTCUT_ACTIONS.find((action) => action.id !== actionId && (shortcutMapRef.current[action.id] || []).indexOf(combo) >= 0);
        if (owner) {
          setShortcutConflict({ actionId, combo, ownerId: owner.id, ownerLabel: owner.label });
          return;
        }
        persistShortcuts({ ...shortcutMapRef.current, [actionId]: [combo] });
        setCaptureId(null);
        setShortcutConflict(null);
        showToast('Bound ' + combo);
      };

      const replaceShortcut = () => {
        if (!shortcutConflict) return;
        const next = { ...shortcutMapRef.current };
        SHORTCUT_ACTIONS.forEach((action) => {
          next[action.id] = (next[action.id] || []).filter((item) => item !== shortcutConflict.combo);
        });
        next[shortcutConflict.actionId] = [shortcutConflict.combo];
        persistShortcuts(next);
        setCaptureId(null);
        setShortcutConflict(null);
        showToast('Bound ' + shortcutConflict.combo);
      };

      const applyContext = () => {
        const s = stateRef.current;
        if (s.showExportModal || s.aiSettingsOpen || s.shortcutsOpen || s.cheatOpen) return;
        const tool = s.activeTool;
        if (tool === 'hole') applyHoleFeature();
        else if (tool === 'thread') applyThreadFeature();
        else if (tool === 'indent') applyIndentFeature();
        else if (tool === 'bevel') applyBevelFeature();
        else if (tool === 'hollow') applyHollowFeature();
        else if (tool === 'cut') executeCutSplit();
        else if (tool === 'stretch' && s.stretchParams.mode === 'plane') applyStretchPlane();
        else if (tool === 'rotate' && s.selectedIds.length) snapRotationToNearestFace(s.selectedIds[s.selectedIds.length - 1]);
        else if (tool === 'mirror') duplicateOrMirror(null);
        else if (tool === 'add') addShapeToBed(s.addParams.shape, s.addParams);
      };

      const runShortcut = (actionId, event) => {
        const live = stateRef.current;
        if (live.shortcutsOpen && actionId !== 'cancel') return;
        if (actionId === 'undo') undo();
        else if (actionId === 'redo') redo();
        else if (actionId === 'copy') copySelected();
        else if (actionId === 'paste') pasteClipboard();
        else if (actionId === 'duplicate') duplicateSelected();
        else if (actionId === 'selectAll') setSelectedIds(live.parts.map((part) => part.id));
        else if (actionId === 'cancel') {
          if (captureRef.current) { setCaptureId(null); setShortcutConflict(null); return; }
          if (live.cheatOpen) { setCheatOpen(false); return; }
          if (live.shortcutsOpen) { setShortcutsOpen(false); setCaptureId(null); setShortcutConflict(null); return; }
          if (live.showExportModal) { setShowExportModal(false); return; }
          if (live.aiSettingsOpen) { setAiSettingsOpen(false); return; }
          if (live.activeTool && live.activeTool !== 'select') { setActiveTool('select'); showToast('Canceled the tool'); return; }
          setSelectedIds([]);
        } else if (actionId === 'delete') deleteSelected();
        else if (actionId === 'apply') {
          if (event && event.target && event.target.closest && event.target.closest('button')) return;
          applyContext();
        } else if (actionId === 'move') { setActiveTool('select'); showToast('Move: drag a part on the bed'); }
        else if (actionId === 'rotate') setActiveTool('rotate');
        else if (actionId === 'scale') setActiveTool('stretch');
        else if (actionId === 'frame') frameSelection();
        else if (actionId === 'viewTop') setCameraPreset('top');
        else if (actionId === 'viewFront') setCameraPreset('front');
        else if (actionId === 'viewRight') setCameraPreset('side');
        else if (actionId === 'viewIso') setCameraPreset('iso');
        else if (actionId === 'combine') mergeSelectedParts();
        else if (actionId === 'hole') setActiveTool('hole');
        else if (actionId === 'cut') setActiveTool('cut');
        else if (actionId === 'thread') setActiveTool('thread');
        else if (actionId === 'indent') setActiveTool('indent');
        else if (actionId === 'bevel') setActiveTool('bevel');
        else if (actionId === 'hollow') setActiveTool('hollow');
        else if (actionId === 'mirror') setActiveTool('mirror');
        else if (actionId === 'new') newProject();
        else if (actionId === 'open') openProjectFile();
        else if (actionId === 'save') saveProject(false);
        else if (actionId === 'saveAs') saveProject(true);
        else if (actionId === 'export') setShowExportModal(true);
        else if (actionId === 'nudgeLeft') nudgeSelected(-1, 0);
        else if (actionId === 'nudgeRight') nudgeSelected(1, 0);
        else if (actionId === 'nudgeForward') nudgeSelected(0, -1);
        else if (actionId === 'nudgeBack') nudgeSelected(0, 1);
        else if (actionId === 'nudgeLeftBig') nudgeSelected(-10, 0);
        else if (actionId === 'nudgeRightBig') nudgeSelected(10, 0);
        else if (actionId === 'nudgeForwardBig') nudgeSelected(0, -10);
        else if (actionId === 'nudgeBackBig') nudgeSelected(0, 10);
        else if (actionId === 'layFlat') layFlatSelected();
        else if (actionId === 'import') requestImport();
        else if (actionId === 'cheat') setCheatOpen((open) => !open);
      };

      actionsRef.current = {
        deleteSelected,
        applyContext,
        closeHistory,
        runShortcut,
        assignShortcut,
        cancelCapture() { setCaptureId(null); setShortcutConflict(null); }
      };
      window.SnapPartApp = {
        getParts: () => stateRef.current.parts,
        partCount: () => stateRef.current.parts.length,
        scenePartCount: () => (partsGroupRef.current ? partsGroupRef.current.children.length : 0),
        bedCount: () => (bedGroupRef.current ? bedGroupRef.current.children.length : 0),
        exportSTL: () => window.SnapPartMesh.exportSTL(stateRef.current.parts),
        export3MF: () => window.SnapPartMesh.export3MF(stateRef.current.parts),
        importBytes: (name, bytes) => importBytesRef.current(name, bytes),
        importPath: async (filePath) => {
          const desktop = window.SnapPartDesktop;
          if (!desktop || !desktop.readBytes) return { error: 'File reading is only available in the desktop app.' };
          try {
            const bytes = await desktop.readBytes(filePath);
            const name = String(filePath).split(/[/\\]/).pop() || 'model';
            const parsed = await importBytesRef.current(name, bytes);
            if (!parsed || parsed.error) return { error: parsed && parsed.error ? parsed.error : 'Could not read that file.' };
            return { ok: true, message: parsed.message, count: parsed.parts.length };
          } catch (err) {
            const message = err && err.message ? String(err.message) : 'Could not open that file.';
            showToast(message);
            return { error: message };
          }
        },
        seedParts: (specs) => new Promise((resolve) => {
          const made = (specs || []).map((spec) => Object.assign({
            features: [], indents: [], pins: [], bevel: null, hollow: null,
            rx: 0, ry: 0, rz: 0, y: 0, x: 0, z: 0, color: 0x38bdf8,
          }, spec, { id: nextId() }));
          setParts(made);
          setSelectedIds(made.map((item) => item.id));
          setTimeout(() => resolve(made.map((item) => item.id)), 30);
        }),
        combineSelected: () => mergeSelectedParts(),
        gpuInfo: () => {
          const renderer = rendererRef.current;
          if (!renderer) return null;
          const gl = renderer.getContext();
          const ext = gl.getExtension('WEBGL_debug_renderer_info');
          return {
            renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
            vendor: ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
            version: gl.getParameter(gl.VERSION),
            depthBits: gl.getParameter(gl.DEPTH_BITS),
            samples: gl.getParameter(gl.SAMPLES),
            webgl2: !!renderer.capabilities.isWebGL2,
            precision: renderer.capabilities.precision,
          };
        },
        // Diagnostic hook for the packaged-app stripe test: switch shadows and
        // related depth settings live without rebuilding the scene.
        renderDebug: (opts) => {
          const renderer = rendererRef.current;
          const light = keyLightRef.current;
          const root = partsGroupRef.current;
          if (!renderer || !light) return false;
          const o = opts || {};
          if (o.shadows != null) {
            renderer.shadowMap.enabled = !!o.shadows;
            light.castShadow = !!o.shadows;
          }
          if (o.shadowType) {
            renderer.shadowMap.type = { basic: THREE.BasicShadowMap, pcf: THREE.PCFShadowMap, pcfsoft: THREE.PCFSoftShadowMap }[o.shadowType];
          }
          if (o.bias != null) light.shadow.bias = o.bias;
          if (o.normalBias != null) light.shadow.normalBias = o.normalBias;
          if (light.shadow.map) { light.shadow.map.dispose(); light.shadow.map = null; }
          if (root) {
            root.traverse((node) => {
              if (!node.isMesh) return;
              const mats = Array.isArray(node.material) ? node.material : [node.material];
              mats.forEach((m) => {
                if (o.partOffset != null) m.polygonOffset = !!o.partOffset;
                if (o.flatShading != null) m.flatShading = !!o.flatShading;
                m.needsUpdate = true;
              });
            });
          }
          return true;
        },
        clearParts: () => { setParts([]); setSelectedIds([]); },
        selectNone: () => setSelectedIds([]),
        // Screen position (client pixels) of a point given in a part's own coordinates. Used by tests to click a chosen face.
        screenPointOfPart: (index, local) => {
          const part = stateRef.current.parts[index];
          if (!part) return null;
          const r = window.SnapPartMesh.rotateXYZ(local[0], local[1] - part.h / 2, local[2], part.rx, part.ry, part.rz);
          cameraRef.current.updateMatrixWorld(true);
          const v = new THREE.Vector3(r[0] + (part.x || 0), r[1] + (part.y || 0) + part.h / 2, r[2] + (part.z || 0)).project(cameraRef.current);
          const rect = mountRef.current.getBoundingClientRect();
          return { x: (v.x * 0.5 + 0.5) * rect.width + rect.left, y: (-v.y * 0.5 + 0.5) * rect.height + rect.top };
        },
        threadPreviewInfo: () => {
          let meshes = 0;
          let triangles = 0;
          if (gizmoGroupRef.current) {
            gizmoGroupRef.current.traverse((node) => {
              if (node.userData && node.userData.threadPreview && node.geometry) {
                meshes += 1;
                triangles += node.geometry.index ? node.geometry.index.count / 3 : 0;
              }
            });
          }
          return { meshes, triangles };
        },
        cameraState: () => {
          const c = camStateRef.current;
          return {
            radius: c.radius, goalRadius: c.goalRadius, theta: c.theta, phi: c.phi,
            target: [c.target.x, c.target.y, c.target.z],
            goalTarget: c.goalTarget ? [c.goalTarget.x, c.goalTarget.y, c.goalTarget.z] : null,
            settings: stateRef.current.camSettings,
          };
        },
        setCameraAngles: (angles) => {
          const c = camStateRef.current;
          if (angles.phi != null) c.phi = angles.phi;
          if (angles.theta != null) c.theta = angles.theta;
          updateCamera();
          const plateNode = bedGroupRef.current && bedGroupRef.current.children.find((n) => n.userData && n.userData.isBed);
          return {
            phi: c.phi,
            theta: c.theta,
            cameraY: cameraRef.current.position.y,
            plateOpacity: plateNode ? plateNode.material.opacity : null,
          };
        },
        partDepthOffsets: () => {
          const rootNode = partsGroupRef.current;
          const out = [];
          if (!rootNode) return out;
          rootNode.traverse((node) => {
            if (!node.isMesh || node.userData.role !== 'part') return;
            const m = Array.isArray(node.material) ? node.material[0] : node.material;
            if (m && m.polygonOffset) out.push(m.polygonOffsetUnits);
          });
          return out;
        },
        glStatus: () => glStatus,
        loseContext: () => {
          const ext = glLoseRef.current;
          if (!ext) return false;
          ext.loseContext();
          return true;
        },
        restoreContext: () => {
          const ext = glLoseRef.current;
          if (!ext) return false;
          ext.restoreContext();
          return true;
        },
        renderedStats: () => {
          const rootNode = partsGroupRef.current;
          if (!rootNode) return [];
          const stats = [];
          rootNode.traverse((node) => {
            if (!node.isMesh || node.userData.role !== 'part') return;
            let owner = node;
            while (owner && owner.userData.partId == null) owner = owner.parent;
            const attr = node.geometry && node.geometry.getAttribute && node.geometry.getAttribute('position');
            stats.push({
              id: owner ? owner.userData.partId : null,
              triangles: node.userData.triangles || (attr ? attr.count / 3 : 0),
              solid: !!node.userData.solid,
            });
          });
          return stats;
        },
        screenPoint: (index) => {
          const part = stateRef.current.parts[index];
          const camera = cameraRef.current;
          const dom = document.querySelector('[data-testid="viewport"]');
          if (!part || !camera || !dom) return null;
          const world = new THREE.Vector3(part.x || 0, (part.y || 0) + part.h / 2, part.z || 0);
          const projected = world.project(camera);
          const rect = dom.getBoundingClientRect();
          return {
            x: Math.round((projected.x * 0.5 + 0.5) * rect.width),
            y: Math.round((-projected.y * 0.5 + 0.5) * rect.height),
          };
        },
        history: () => historyRef.current.map((step) => {
          const stored = JSON.parse(step.parts);
          return { label: step.label, icon: step.icon, count: stored.length, stamp: sceneStamp(stored) };
        }),
        historyIndex: () => cursorRef.current,
        bindings: () => shortcutMapRef.current,
        sceneStamp: () => sceneStamp(stateRef.current.parts),
        ready: () => !!(window.SnapPartMesh && window.SnapPartMesh.isReady()),
      };

      const preset = currentPreset();
      const storedUrls = aiSettings.urls || {};
      const baseUrlValue = Object.keys(storedUrls).indexOf(preset.id) >= 0 ? storedUrls[preset.id] : preset.baseUrl;

      return (
        <div className="h-screen w-screen flex flex-col bg-[#080c14] text-slate-100 overflow-hidden" onClick={() => contextMenu && setContextMenu(null)}>
          <input ref={fileInputRef} data-testid="file-input" type="file" accept=".stl,.3mf,.obj,model/stl,model/3mf" onChange={handleImportFile} className="hidden" />
          <input ref={projectInputRef} data-testid="project-input" type="file" accept=".snappart,.json,application/json" onChange={handleProjectFile} className="hidden" />
          {unsavedAsk && (
            <div data-testid="unsaved-dialog" className="fixed inset-0 z-[70] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
              <div role="dialog" aria-modal="true" className="w-full max-w-sm glass-panel border border-slate-600 rounded-2xl p-5 shadow-2xl space-y-3">
                <div className="text-sm font-bold text-white">Save changes to {docName}?</div>
                <p className="text-xs text-slate-300">You have unsaved changes. Do you want to save them before you {unsavedAsk.action}?</p>
                <div className="flex flex-wrap justify-end gap-2 pt-1">
                  <button data-testid="unsaved-cancel" autoFocus onClick={() => unsavedAsk.resolve('cancel')} className="px-3 py-1.5 rounded-lg border border-slate-600 text-slate-200 text-xs hover:bg-slate-800">Cancel</button>
                  <button data-testid="unsaved-discard" onClick={() => unsavedAsk.resolve('discard')} className="px-3 py-1.5 rounded-lg border border-rose-500/70 text-rose-200 text-xs hover:bg-rose-950/50">Don't save</button>
                  <button data-testid="unsaved-save" onClick={() => unsavedAsk.resolve('save')} className="px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-bold">Save</button>
                </div>
              </div>
            </div>
          )}
          <input ref={aiImageInputRef} data-testid="ai-image" type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={(e) => {
            const file = e.target.files && e.target.files[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = () => {
              const text = String(reader.result || '');
              const comma = text.indexOf(',');
              setAiImage({ name: file.name, mediaType: file.type || 'image/png', base64: comma >= 0 ? text.slice(comma + 1) : text });
            };
            reader.readAsDataURL(file);
            e.target.value = '';
          }} />

          {/* 1. TOP ACTION BAR */}
          <header className="h-16 bg-slate-900/95 border-b border-slate-800 px-3 flex items-center justify-between gap-2 z-30 shrink-0">
            <div className="flex items-center gap-2 shrink-0">
              <div className="flex items-center gap-2 pr-2 border-r border-slate-800">
                <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-sky-400 to-blue-600 flex items-center justify-center font-bold text-white shadow-md shadow-sky-500/20">
                  SP
                </div>
                <div className="hidden xl:block">
                  <div className="text-sm font-bold tracking-tight text-white leading-none">SnapPart 3D</div>
                  <div className="text-[10px] text-sky-400 font-medium mt-0.5">Zero-Guesswork CAD</div>
                </div>
              </div>

              <div className="relative">
                <button
                  data-testid="menu-file"
                  aria-haspopup="menu"
                  aria-expanded={fileMenuOpen}
                  onClick={() => { setFileMenuOpen(o => !o); refreshRecent(); }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${fileMenuOpen ? 'bg-sky-500/20 text-sky-200 border-sky-500/50' : 'bg-slate-950 text-slate-200 border-slate-800 hover:text-white hover:bg-slate-800'}`}
                >
                  File
                </button>
                {fileMenuOpen && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={() => setFileMenuOpen(false)}></div>
                    <div data-testid="file-menu" role="menu" className="absolute left-0 top-full mt-1.5 z-50 w-72 glass-panel border border-slate-700 rounded-2xl shadow-2xl py-1.5 text-xs">
                      {(() => {
                        const hint = (id) => (shortcutMap[id] || [])[0] || '';
                        const item = (testid, label, onClick, shortcutId, disabled) => (
                          <button key={testid} role="menuitem" data-testid={testid} disabled={disabled} onClick={onClick} className="w-full px-3 py-1.5 text-left hover:bg-slate-800 text-slate-200 flex items-center justify-between gap-3 disabled:opacity-40">
                            <span>{label}</span><span className="text-[10px] text-slate-500 font-mono-num">{shortcutId ? hint(shortcutId) : ''}</span>
                          </button>
                        );
                        const isDesktop = !!(window.SnapPartDesktop && window.SnapPartDesktop.isTauri());
                        return (
                          <>
                            {item('file-new', 'New', () => newProject(), 'new')}
                            {item('file-open', 'Open...', () => openProjectFile(), 'open')}
                            <div className="my-1 border-t border-slate-800"></div>
                            {item('file-save', 'Save', () => { setFileMenuOpen(false); saveProject(false); }, 'save')}
                            {item('file-saveas', 'Save As...', () => { setFileMenuOpen(false); saveProject(true); }, 'saveAs')}
                            <div className="my-1 border-t border-slate-800"></div>
                            {item('file-import', 'Import STL, 3MF, OBJ...', () => { setFileMenuOpen(false); requestImport(); }, 'import')}
                            {item('file-export-stl', 'Export STL...', () => { setFileMenuOpen(false); downloadSTL(); })}
                            {item('file-export-3mf', 'Export 3MF...', () => { setFileMenuOpen(false); download3MF(); })}
                            <div className="my-1 border-t border-slate-800"></div>
                            <div className="px-3 py-1 text-[10px] uppercase tracking-wider text-slate-500">Recent Files</div>
                            <div data-testid="recent-files">
                              {recentFiles.length === 0 && (
                                <div className="px-3 py-1.5 text-slate-500">{isDesktop ? 'No recent projects yet' : 'Recent files are kept by the desktop app'}</div>
                              )}
                              {recentFiles.map((file, index) => (
                                <button key={file.path} role="menuitem" data-testid={'recent-' + index} title={file.path} onClick={() => openProjectFile(file.path)} className="w-full px-3 py-1.5 text-left hover:bg-slate-800 text-slate-200 truncate">{file.name}</button>
                              ))}
                            </div>
                            <div className="my-1 border-t border-slate-800"></div>
                            {item('file-exit', 'Exit', () => exitApp())}
                          </>
                        );
                      })()}
                    </div>
                  </>
                )}
              </div>
              <div data-testid="doc-name" title={docPath || docName} className="hidden lg:flex items-center gap-1 max-w-[150px] text-[11px] text-slate-300">
                <span className="truncate">{docName}</span>
                {docDirty && <span data-testid="doc-dirty" className="text-amber-400" title="Unsaved changes">●</span>}
              </div>

              <div className="flex items-center bg-slate-950 border border-slate-800 rounded-lg p-0.5">
                <button data-testid="undo" onClick={undo} disabled={cursorRef.current <= 0} className="px-2 py-1.5 rounded-md text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-35">
                  Undo
                </button>
                <button data-testid="redo" onClick={redo} disabled={cursorRef.current >= historyRef.current.length - 1} className="px-2 py-1.5 rounded-md text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-35">
                  Redo
                </button>
                <button data-testid="open-shortcuts" onClick={() => { setShortcutsOpen(true); setCaptureId(null); setShortcutConflict(null); }} className="px-2 py-1.5 rounded-md text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-800">
                  Shortcuts
                </button>
              </div>

              <div className="flex items-center bg-slate-950 border border-slate-800 rounded-lg p-0.5 text-xs font-mono-num">
                <button onClick={() => setUnit('mm')} className={`px-2 py-1 rounded-md font-semibold ${unit === 'mm' ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400'}`}>mm</button>
                <button onClick={() => setUnit('in')} className={`px-2 py-1 rounded-md font-semibold ${unit === 'in' ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400'}`}>in</button>
              </div>
            </div>

            <nav className="flex items-center gap-1 overflow-x-auto py-1 px-1">
              {tools.map(t => (
                <button
                  key={t.id}
                  data-testid={`tool-${t.id}`}
                  onClick={() => setActiveTool(t.id)}
                  className={`flex flex-col items-center justify-center px-2.5 py-1.5 rounded-xl border transition min-w-[64px] ${
                    activeTool === t.id
                      ? 'bg-sky-500/20 border-sky-400 text-white shadow-lg shadow-sky-500/15'
                      : 'border-transparent hover:bg-slate-800/80 text-slate-300 hover:text-white'
                  }`}
                >
                  <span className="text-sm font-bold leading-none mb-1 text-sky-400">{t.icon}</span>
                  <span className="text-[11px] font-medium whitespace-nowrap">{t.label}</span>
                </button>
              ))}
              <button
                data-testid="open-export"
                onClick={() => setShowExportModal(true)}
                className="flex flex-col items-center justify-center px-3 py-1.5 rounded-xl border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 text-sky-200 transition min-w-[64px]"
              >
                <span className="text-sm font-bold leading-none mb-1 text-sky-400">⤓</span>
                <span className="text-[11px] font-semibold whitespace-nowrap">Export</span>
              </button>
            </nav>

            <div className="flex items-center gap-1.5 shrink-0">
              {/* Triple-Theme Mood Switcher */}
              <div className="flex items-center bg-slate-950 border border-slate-800 rounded-lg p-0.5 text-[11px]" title="Switch studio mood theme">
                {[
                  { id: 'slate', label: 'Slate', dot: 'bg-slate-400' },
                  { id: 'daylight', label: 'Light', dot: 'bg-amber-400' },
                  { id: 'blueprint', label: 'Blueprint', dot: 'bg-sky-400' }
                ].map(t => (
                  <button
                    key={t.id}
                    onClick={() => { setTheme(t.id); showToast(`Switched mood to ${APP_THEMES[t.id].label}`); }}
                    className={`px-2 py-1 rounded-md font-medium flex items-center gap-1 transition ${
                      theme === t.id
                        ? 'bg-sky-500/20 text-sky-300 font-semibold'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${t.dot}`}></span>
                    <span className="hidden sm:inline">{t.label}</span>
                  </button>
                ))}
              </div>

              <button
                onClick={() => setSafeMode(s => !s)}
                title="Any-Printer Zero-Adjustment Safe Mode"
                className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium transition ${
                  safeMode ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300' : 'border-slate-700 bg-slate-900 text-slate-400'
                }`}
              >
                Safe Print: <strong className="font-bold">{safeMode ? 'ON' : 'OFF'}</strong>
              </button>

              <button
                data-testid="snap-toggle"
                onClick={() => setMagnetSnap(m => !m)}
                className={`hidden md:flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition ${
                  magnetSnap ? 'border-sky-500/50 bg-sky-500/15 text-sky-300' : 'border-slate-700 bg-slate-900 text-slate-400'
                }`}
              >
                Snap: <strong className="font-bold">{magnetSnap ? 'ON' : 'OFF'}</strong>
              </button>

              <button
                data-testid="open-ai"
                onClick={() => setOllamaOpen(o => !o)}
                className="px-2.5 py-1.5 rounded-lg border border-purple-500/50 bg-purple-500/15 hover:bg-purple-500/25 text-purple-200 text-xs font-semibold flex items-center gap-1.5 transition"
              >
                <span className={`w-2 h-2 rounded-full ${ollamaStatus === 'connected' ? 'bg-emerald-400' : 'bg-purple-400'}`}></span>
                <span>AI Help</span>
              </button>
            </div>
          </header>

          {/* MAIN WORKSPACE */}
          <main className="relative flex-1 w-full h-full overflow-hidden flex">
            {/* 2. LIVE ACTION BANNER */}
            <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 pointer-events-none max-w-[90vw] sm:max-w-2xl">
              <div className="glass-panel border border-slate-700/80 shadow-xl rounded-full px-4 py-1.5 flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-sky-400 animate-pulse shrink-0"></span>
                <p className="text-xs font-medium text-slate-100 truncate">
                  {TOOL_BANNERS[activeTool] || TOOL_BANNERS.select}
                </p>
              </div>
            </div>

            {/* CLICK-AND-DRAG MOVABLE STACKING MODE PILL */}
            <div
              style={{ left: stackPillPos.x, top: stackPillPos.y }}
              className="fixed z-20 glass-panel border border-slate-700/90 rounded-2xl p-2 shadow-xl"
            >
              <div
                onPointerDown={(e) => startPanelDrag(e, 'stackPill', stackPillPos.x, stackPillPos.y, 260)} style={PANEL_TOUCH}
                title="Click and drag to move this panel"
                className="flex items-center justify-between gap-2 text-[10px] uppercase tracking-wider text-slate-400 font-semibold px-1.5 pb-1 cursor-grab active:cursor-grabbing"
              >
                <span>⋮⋮ Drag Stacking Behavior</span>
              </div>
              <div className="flex items-center gap-1 text-[11px]">
                {[
                  { id: 'top', label: 'Stack On Top' },
                  { id: 'below', label: 'Place Below' },
                  { id: 'bed', label: 'Bed Only' }
                ].map(opt => (
                  <button
                    key={opt.id}
                    onClick={() => setStackMode(opt.id)}
                    className={`px-2 py-1 rounded-lg font-medium transition ${
                      stackMode === opt.id
                        ? 'bg-sky-500/25 text-sky-200 border border-sky-400/50'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* LIVE STACK / SNAP HUD */}
            {snapHud && (
              <div className="absolute bottom-16 left-4 z-20 glass-panel border border-sky-500/60 rounded-xl px-3 py-1.5 shadow-lg pointer-events-none">
                <div className="flex items-center gap-2 text-xs text-sky-300 font-medium">
                  <span className="w-2 h-2 rounded-full bg-sky-400"></span>
                  <span>{snapHud}</span>
                </div>
              </div>
            )}

            {/* 3. 3D BUILD VIEWPORT */}
            <div ref={mountRef} data-testid="viewport" title="Wheel zoom, Alt + right-drag or Ctrl + middle-drag zoom, right-drag orbit, middle-drag or Shift + wheel pan" className="flex-1 h-full w-full relative cursor-grab active:cursor-grabbing">
              {glStatus !== 'ok' && (
                <div data-testid="gl-status" role="alert" className="absolute inset-0 flex items-center justify-center z-30 bg-slate-950/90">
                  <div className="glass-panel border border-rose-500/60 rounded-2xl px-5 py-4 text-center max-w-md">
                    <div className="text-sm font-semibold text-white">
                      {glStatus === 'lost' ? 'The 3D view was interrupted' : '3D graphics are not available'}
                    </div>
                    <p className="text-xs text-slate-300 mt-1">
                      {glStatus === 'lost'
                        ? 'The graphics driver reset. The view will come back by itself in a moment. If it does not, close and reopen SnapPart 3D.'
                        : 'SnapPart 3D could not start WebGL on this computer. Update your graphics driver, turn off any remote-desktop GPU limits, then restart the app.'}
                    </p>
                  </div>
                </div>
              )}
              {parts.length === 0 && (
                <div data-testid="empty-hint" className="absolute inset-0 flex items-center justify-center pointer-events-none z-10">
                  <div className="glass-panel border border-slate-700 rounded-2xl px-5 py-4 text-center max-w-sm">
                    <div className="text-sm font-semibold text-white">Build plate is empty</div>
                    <p className="text-xs text-slate-400 mt-1">Add a shape, or import an STL, 3MF, or OBJ file.</p>
                  </div>
                </div>
              )}
            </div>

            {/* XYZ ORIENTATION GIZMO: follows the camera; click an axis to look along it */}
            <div data-testid="axis-gizmo" className="absolute bottom-16 left-4 z-20 w-[100px] h-[100px] rounded-2xl glass-panel border border-slate-700/80 shadow-xl select-none" title="Click an axis to snap the view to it">
              <svg viewBox="0 0 100 100" width="100" height="100">
                {AXIS_DEFS.map((def) => (
                  <line key={def.id + '-l'} ref={(n) => { axisGizmoRef.current[def.id] = Object.assign(axisGizmoRef.current[def.id] || {}, { line: n }); }} x1="50" y1="50" x2="50" y2="50" stroke={def.color} strokeWidth={def.sign > 0 ? 2.5 : 1} strokeOpacity={def.sign > 0 ? 1 : 0.45} />
                ))}
                {AXIS_DEFS.map((def) => (
                  <g key={def.id + '-d'} data-testid={'axis-' + def.id} ref={(n) => { axisGizmoRef.current[def.id] = Object.assign(axisGizmoRef.current[def.id] || {}, { dot: n }); }} onClick={() => snapViewToAxis(def)} style={{ cursor: 'pointer' }} transform="translate(50 50)">
                    <circle r={def.sign > 0 ? 9 : 6} fill={def.color} fillOpacity={def.sign > 0 ? 1 : 0.35} stroke={def.color} />
                    {def.sign > 0 && <text textAnchor="middle" dominantBaseline="central" fontSize="10" fontWeight="700" fill="#fff" style={{ pointerEvents: 'none' }}>{def.label}</text>}
                  </g>
                ))}
              </svg>
            </div>

            {/* BOTTOM-LEFT CAMERA + GRID + X-RAY VIEWPORT CONTROLS */}
            <div className="absolute bottom-4 left-4 z-20 flex flex-wrap items-center gap-1 glass-panel border border-slate-700/80 rounded-2xl p-1.5 shadow-xl">
              {['front', 'top', 'side', 'iso'].map(v => (
                <button key={v} onClick={() => setCameraPreset(v)} className="px-2.5 py-1 rounded-xl text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-800 capitalize">
                  {v === 'iso' ? 'Reset' : v}
                </button>
              ))}
              <div className="w-px h-5 bg-slate-700 mx-0.5"></div>
              <button
                onClick={() => setHandPanMode(p => !p)}
                className={`px-2.5 py-1 rounded-xl text-xs font-medium transition ${handPanMode ? 'bg-sky-500/25 text-sky-300' : 'text-slate-300 hover:text-white hover:bg-slate-800'}`}
              >
                Pan
              </button>
              <button onClick={() => { clearCamGoal(); camStateRef.current.radius -= 35; updateCamera(); }} className="w-7 h-7 rounded-xl text-sm font-bold text-slate-300 hover:text-white hover:bg-slate-800">+</button>
              <button onClick={() => { clearCamGoal(); camStateRef.current.radius += 35; updateCamera(); }} className="w-7 h-7 rounded-xl text-sm font-bold text-slate-300 hover:text-white hover:bg-slate-800">−</button>
              <div className="w-px h-5 bg-slate-700 mx-0.5"></div>
              <div className="relative">
                <button
                  data-testid="camera-settings-open"
                  onClick={() => setCamPanelOpen(o => !o)}
                  title="Camera controls and sensitivity"
                  className={`px-2.5 py-1 rounded-xl text-xs font-medium transition ${camPanelOpen ? 'bg-sky-500/25 text-sky-300' : 'text-slate-300 hover:text-white hover:bg-slate-800'}`}
                >
                  Camera
                </button>
                {camPanelOpen && (
                  <div data-testid="camera-settings" className="absolute bottom-full left-0 mb-2 w-72 glass-panel border border-slate-700 rounded-2xl p-3 shadow-2xl text-xs text-slate-300 space-y-2.5 z-30">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-white">Camera</span>
                      <button type="button" onClick={() => setCamPanelOpen(false)} className="text-slate-400 hover:text-white px-1" aria-label="Close camera settings">✕</button>
                    </div>
                    <label className="block">Zoom speed <strong data-testid="cam-zoom-value" className="text-sky-300">{camSettings.zoomSpeed.toFixed(2)}×</strong>
                      <input data-testid="cam-zoom-speed" type="range" min="0.2" max="4" step="0.05" value={camSettings.zoomSpeed} onChange={(e) => setCamSettings(prev => ({ ...prev, zoomSpeed: Number(e.target.value) }))} className="w-full" />
                    </label>
                    <label className="block">Pan speed <strong data-testid="cam-pan-value" className="text-sky-300">{camSettings.panSpeed.toFixed(2)}×</strong>
                      <input data-testid="cam-pan-speed" type="range" min="0.2" max="4" step="0.05" value={camSettings.panSpeed} onChange={(e) => setCamSettings(prev => ({ ...prev, panSpeed: Number(e.target.value) }))} className="w-full" />
                    </label>
                    <button data-testid="cam-reset" type="button" onClick={() => setCamSettings({ zoomSpeed: 1, panSpeed: 1 })} className="px-2 py-1 rounded-lg border border-slate-600 hover:bg-slate-800">Reset to 1×</button>
                    <ul data-testid="camera-help" className="text-[11px] text-slate-400 space-y-0.5 border-t border-slate-700 pt-2">
                      <li><strong className="text-slate-200">Wheel / pinch:</strong> zoom toward the cursor</li>
                      <li><strong className="text-slate-200">Alt + right-drag:</strong> zoom (drag up = in)</li>
                      <li><strong className="text-slate-200">Ctrl + middle-drag:</strong> zoom (drag up = in)</li>
                      <li><strong className="text-slate-200">Right-drag:</strong> orbit</li>
                      <li><strong className="text-slate-200">Middle-drag or Pan button:</strong> pan</li>
                      <li><strong className="text-slate-200">Shift + wheel:</strong> pan</li>
                    </ul>
                  </div>
                )}
              </div>
              <div className="w-px h-5 bg-slate-700 mx-0.5"></div>
              <button
                onClick={() => setShowGrid(g => !g)}
                title="Turn build-plate grid on or off"
                className={`px-2.5 py-1 rounded-xl text-xs font-medium transition ${showGrid ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400 hover:text-white hover:bg-slate-800'}`}
              >
                Grid: <strong>{showGrid ? 'ON' : 'OFF'}</strong>
              </button>
              {showGrid && (
                <select
                  value={gridSpacing}
                  onChange={(e) => setGridSpacing(Number(e.target.value))}
                  title="Bed grid square spacing"
                  className="bg-slate-900 border border-slate-700 rounded-lg px-1.5 py-1 text-[11px] font-mono-num text-slate-200 focus:outline-none"
                >
                  <option value={10}>10mm</option>
                  <option value={5}>5mm</option>
                  <option value={2}>2mm</option>
                </select>
              )}
              <button
                onClick={() => setXrayMode(x => !x)}
                title="See through outer walls to inspect internal holes & pins"
                className={`px-2.5 py-1 rounded-xl text-xs font-medium transition ${xrayMode ? 'bg-cyan-500/25 text-cyan-200' : 'text-slate-400 hover:text-white hover:bg-slate-800'}`}
              >
                X-Ray: <strong>{xrayMode ? 'ON' : 'OFF'}</strong>
              </button>
            </div>

            {/* TRACKPAD & MOUSE GESTURE HINT */}
            <div className="hidden xl:flex absolute bottom-4 left-1/2 -translate-x-1/2 z-10 pointer-events-none text-[11px] text-slate-400 bg-slate-950/75 border border-slate-800 rounded-full px-3.5 py-1 gap-2.5">
              <span><strong className="text-slate-200">2-Finger Drag:</strong> Orbit</span>
              <span>•</span>
              <span><strong className="text-slate-200">Shift + 2-Finger:</strong> Pan</span>
              <span>•</span>
              <span><strong className="text-slate-200">Scroll / Pinch:</strong> Zoom</span>
              <span>•</span>
              <span><strong className="text-slate-200">Alt + Right-Drag:</strong> Zoom</span>
              <span>•</span>
              <span><strong className="text-slate-200">Right-Click:</strong> Menu</span>
            </div>

            {/* RIGHT-CLICK CONTEXT MENU */}
            {contextMenu && (
              <div
                data-testid="context-menu"
                style={{ left: contextMenu.x, top: contextMenu.y }}
                onClick={(e) => e.stopPropagation()}
                className="fixed z-50 w-56 glass-panel border border-slate-700 rounded-2xl shadow-2xl py-1.5 text-xs overflow-hidden"
              >
                {contextMenu.type === 'part' ? (
                  <>
                    <div className="px-3 py-1.5 border-b border-slate-800 text-[10px] font-semibold uppercase tracking-wider text-sky-400 truncate">
                      {parts.find(p => p.id === contextMenu.partId)?.name || 'Selected Object'}
                    </div>
                    <button onClick={() => { stackSelectedRelativeToTarget('top'); setContextMenu(null); }} className="w-full px-3 py-1.5 text-left hover:bg-slate-800 text-slate-200 flex justify-between">
                      <span>Stack On Top</span><span className="text-sky-400">↑</span>
                    </button>
                    <button onClick={() => { stackSelectedRelativeToTarget('below'); setContextMenu(null); }} className="w-full px-3 py-1.5 text-left hover:bg-slate-800 text-slate-200 flex justify-between">
                      <span>Place Below Object</span><span className="text-sky-400">↓</span>
                    </button>
                    <div className="my-1 border-t border-slate-800"></div>
                    <button onClick={() => { setActiveTool('stretch'); setContextMenu(null); }} className="w-full px-3 py-1.5 text-left hover:bg-slate-800 text-slate-200">Stretch / Resize</button>
                    <button onClick={() => { setActiveTool('rotate'); setContextMenu(null); }} className="w-full px-3 py-1.5 text-left hover:bg-slate-800 text-slate-200">Rotate (X / Y / Z)</button>
                    <button onClick={() => { setActiveTool('cut'); setContextMenu(null); }} className="w-full px-3 py-1.5 text-left hover:bg-slate-800 text-slate-200">Cut / Split Here</button>
                    <button onClick={() => { setActiveTool('hole'); setContextMenu(null); }} className="w-full px-3 py-1.5 text-left hover:bg-slate-800 text-slate-200">Add Hole / Mount</button>
                    {(() => { const hit = parts.find(q => q.id === contextMenu.partId); return hit && (hit.shape === 'cylinder' || hit.shape === 'tube') ? (
                      <button data-testid="ctx-add-thread" onClick={() => { setActiveTool('thread'); setContextMenu(null); }} className="w-full px-3 py-1.5 text-left hover:bg-slate-800 text-amber-300 font-medium">Add Thread</button>
                    ) : null; })()}
                    <button onClick={() => { setActiveTool('indent'); setContextMenu(null); }} className="w-full px-3 py-1.5 text-left hover:bg-slate-800 text-orange-300 font-medium">Add Indent / Pocket Dip</button>
                    <button onClick={() => { setActiveTool('hollow'); setContextMenu(null); }} className="w-full px-3 py-1.5 text-left hover:bg-slate-800 text-slate-200">Hollow / Reinforce Ribs</button>
                    <button onClick={() => { setActiveTool('bevel'); setContextMenu(null); }} className="w-full px-3 py-1.5 text-left hover:bg-slate-800 text-slate-200">Round / Bevel Edges</button>
                    <div className="my-1 border-t border-slate-800"></div>
                    <button onClick={() => { snapRotationToNearestFace(contextMenu.partId); setContextMenu(null); }} className="w-full px-3 py-1.5 text-left hover:bg-slate-800 text-emerald-300 font-medium">
                      Snap to Bed / Nearest Face
                    </button>
                    <button onClick={() => { duplicateOrMirror(null); setContextMenu(null); }} className="w-full px-3 py-1.5 text-left hover:bg-slate-800 text-slate-200">Duplicate Copy</button>
                    <button onClick={() => {
                      pushUndo('Delete', '⌫');
                      setParts(prev => prev.filter(p => p.id !== contextMenu.partId));
                      setSelectedIds([]);
                      setContextMenu(null);
                      showToast('Deleted object');
                    }} className="w-full px-3 py-1.5 text-left hover:bg-rose-500/20 text-rose-300">
                      Delete Object
                    </button>
                  </>
                ) : (
                  <>
                    <div className="px-3 py-1.5 border-b border-slate-800 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Printer Bed Actions
                    </div>
                    <button onClick={() => { addShapeToBed('box', { w: 60, d: 40, h: 20 }, contextMenu.worldPos); setContextMenu(null); }} className="w-full px-3 py-1.5 text-left hover:bg-slate-800 text-slate-200">+ Add Solid Box Here</button>
                    <button onClick={() => { addShapeToBed('cylinder', { w: 40, d: 40, h: 28 }, contextMenu.worldPos); setContextMenu(null); }} className="w-full px-3 py-1.5 text-left hover:bg-slate-800 text-slate-200">+ Add Cylinder Here</button>
                    <button onClick={() => { addShapeToBed('bracket', { w: 45, d: 35, h: 35 }, contextMenu.worldPos); setContextMenu(null); }} className="w-full px-3 py-1.5 text-left hover:bg-slate-800 text-slate-200">+ Add L-Bracket Here</button>
                    <div className="my-1 border-t border-slate-800"></div>
                    <button onClick={() => { setShowGrid(g => !g); setContextMenu(null); }} className="w-full px-3 py-1.5 text-left hover:bg-slate-800 text-slate-200">
                      {showGrid ? 'Hide Bed Grid' : 'Show Bed Grid'}
                    </button>
                    <button onClick={() => { setXrayMode(x => !x); setContextMenu(null); }} className="w-full px-3 py-1.5 text-left hover:bg-slate-800 text-slate-200">
                      {xrayMode ? 'Disable X-Ray View' : 'Enable X-Ray View'}
                    </button>
                    <button onClick={() => { requestImport(); setContextMenu(null); }} className="w-full px-3 py-1.5 text-left hover:bg-slate-800 text-slate-200">
                      Import STL, 3MF, or OBJ…
                    </button>
                    <button onClick={() => { resetAllPanelPositions(); setContextMenu(null); }} className="w-full px-3 py-1.5 text-left hover:bg-slate-800 text-slate-200">
                      Reset Tool Window Sizes
                    </button>
                    <button onClick={() => { setCameraPreset('iso'); setContextMenu(null); }} className="w-full px-3 py-1.5 text-left hover:bg-slate-800 text-slate-200">
                      Reset Camera View
                    </button>
                  </>
                )}
              </div>
            )}

            {/* 4. MOVABLE, RESIZABLE & DOCKABLE RIGHT CONTEXT INSPECTOR */}
            <aside
              data-testid="dock"
              style={
                inspectorLayout.floating
                  ? (inspectorLayout.autoH
                    // Fits its contents, up to the room above the history bar. The tool body scrolls inside when it needs more.
                    ? { left: inspectorLayout.x, top: inspectorLayout.y, width: inspectorLayout.w, maxHeight: Math.max(160, bottomLimit() - inspectorLayout.y) }
                    : { left: inspectorLayout.x, top: inspectorLayout.y, width: inspectorLayout.w, height: Math.min(inspectorLayout.h, Math.max(160, bottomLimit() - inspectorLayout.y)) })
                  : { width: inspectorLayout.w }
              }
              className={`${
                inspectorLayout.floating
                  ? 'fixed z-30 rounded-2xl border border-slate-700/90 shadow-2xl'
                  : 'relative max-w-[92vw] h-full border-l border-slate-800 z-20 shrink-0'
              } ${dockHint === 'dock' || dockHint === 'edge' && !inspectorLayout.floating ? 'ring-4 ring-sky-400/80' : ''} glass-panel flex flex-col overflow-hidden`}
            >
              {dockHint === 'dock' && (
                <div data-testid="dock-hint" className="absolute inset-0 z-50 pointer-events-none flex items-center justify-center bg-sky-500/15 text-sky-100 font-bold text-sm text-center px-6">
                  Release to dock AI Help here
                </div>
              )}
              <div
                data-testid="dock-resize"
                onPointerDown={(e) => startPanelResize(e, 'inspector', 'w', inspectorLayout)} style={PANEL_TOUCH}
                title="Drag edge to resize the docked panels together"
                className="absolute left-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-sky-400/50 transition z-40"
              />

              <div
                onPointerDown={(e) => startPanelDrag(e, 'inspector', inspectorLayout.x, inspectorLayout.y, inspectorLayout.w)} style={PANEL_TOUCH}
                onDoubleClick={toggleDockFloat}
                data-testid="tools-header"
                title="Drag header to move (drag to screen edge to auto-fit & dock)"
                className="px-4 py-3 border-b border-slate-800 bg-slate-900/70 flex items-center justify-between cursor-grab active:cursor-grabbing"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-slate-500 text-sm leading-none">⋮⋮</span>
                  <div className="min-w-0">
                    <h2 className="text-sm font-bold text-white capitalize truncate">
                      {activeTool === 'select' ? (primaryPart?.name || 'Workspace') : activeTool === 'indent' ? 'Indent / Pocket Dip' : `${activeTool} Tool`}
                    </h2>
                    <p className="text-[11px] text-slate-400 truncate">
                      {inspectorLayout.floating ? 'Drag any edge or corner to resize • Drag to the screen edge, or press Dock' : 'Drag this title bar away, or press Undock, to float it'}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {inspectorLayout.floating ? (
                    <button
                      data-testid="dock-button"
                      onClick={() => setInspectorLayout(prev => ({ ...prev, floating: false, w: 384 }))}
                      title="Dock back to right sidebar"
                      className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[10px] font-semibold text-sky-300"
                    >
                      Dock
                    </button>
                  ) : (
                    <button
                      data-testid="undock-button"
                      onClick={toggleDockFloat}
                      title="Float this panel so you can move and resize it"
                      className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[10px] font-semibold text-sky-300"
                    >
                      Undock
                    </button>
                  )}
                  <button
                    data-testid="close-tool"
                    onClick={() => setActiveTool('select')}
                    title="Close active tool"
                    className="w-7 h-7 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white flex items-center justify-center"
                  >
                    ✕
                  </button>
                </div>
              </div>
              {panelsStacked && (
                <div data-testid="panel-tabs" role="tablist" className="flex items-center gap-1 px-3 py-1 border-b border-slate-800 bg-slate-950">
                  <button data-testid="dock-tab-tools" type="button" role="tab" aria-selected={dockView !== 'ai'}
                    onClick={() => setDockView(dockView === 'tools' ? 'both' : 'tools')}
                    className={`px-2 py-0.5 rounded text-[11px] ${dockView !== 'ai' ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400 hover:text-white'}`}>Tools</button>
                  <button data-testid="dock-tab-ai" type="button" role="tab" aria-selected={ollamaOpen && dockView !== 'tools'}
                    onClick={() => {
                      if (!ollamaOpen) { setOllamaOpen(true); setDockView('both'); return; }
                      setDockView(dockView === 'ai' ? 'both' : 'ai');
                    }}
                    className={`px-2 py-0.5 rounded text-[11px] ${ollamaOpen && dockView !== 'tools' ? 'bg-purple-500/20 text-purple-300' : 'text-slate-400 hover:text-white'}`}>AI</button>
                  <button data-testid="split-panels" type="button" onClick={() => setPanelsStacked(false)} className="ml-auto text-[11px] text-slate-400">Split</button>
                </div>
              )}

              <div data-testid="dock-body" className={`${panelsStacked && ollamaOpen && dockView === 'ai' ? 'hidden' : 'flex-1'} min-h-0 overflow-y-auto p-4 space-y-4 text-xs`}>
                {/* ADD / IMPORT TOOL */}
                {activeTool === 'add' && (
                  <>
                    <div className="grid grid-cols-2 gap-1.5">
                      {[
                        { id: 'box', label: 'Solid Box' },
                        { id: 'cylinder', label: 'Cylinder' },
                        { id: 'tube', label: 'Hollow Sleeve' },
                        { id: 'bracket', label: 'L-Bracket' }
                      ].map(s => (
                        <button
                          key={s.id}
                          data-testid={`shape-${s.id}`}
                          onClick={() => setAddParams(prev => ({ ...prev, shape: s.id }))}
                          className={`p-2 rounded-xl border text-left font-medium transition ${
                            addParams.shape === s.id ? 'border-sky-400 bg-sky-500/20 text-white' : 'border-slate-800 bg-slate-900/70 text-slate-300'
                          }`}
                        >
                          {s.label}
                        </button>
                      ))}
                    </div>

                    <div className="space-y-3 pt-2 border-t border-slate-800">
                      <SliderWithInput label="Width (X)" valueMm={addParams.w} minMm={10} maxMm={220} unit={unit} onChangeMm={v => setAddParams(p => ({ ...p, w: +v.toFixed(1) }))} />
                      <SliderWithInput label="Depth (Z)" valueMm={addParams.d} minMm={10} maxMm={220} unit={unit} onChangeMm={v => setAddParams(p => ({ ...p, d: +v.toFixed(1) }))} />
                      <SliderWithInput label="Height (Y)" valueMm={addParams.h} minMm={2} maxMm={160} unit={unit} onChangeMm={v => setAddParams(p => ({ ...p, h: +v.toFixed(1) }))} />
                    </div>

                    <button data-testid="add-shape" onClick={() => addShapeToBed(addParams.shape)} className="w-full py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold">
                      + Add Shape to Bed
                    </button>

                    <div className="pt-2 border-t border-slate-800">
                      <button data-testid="import-file" onClick={requestImport} className="w-full py-2 rounded-xl border border-slate-700 hover:border-sky-400 bg-slate-900 text-slate-200 font-medium">
                        Import STL, 3MF, or OBJ
                      </button>
                    </div>
                  </>
                )}

                {/* COMBINE / MERGE */}
                {activeTool === 'merge' && (
                  <>
                    <div className="p-3 rounded-xl bg-indigo-500/10 border border-indigo-500/30 text-indigo-200">
                      <div className="font-semibold mb-1">{selectedIds.length} Piece(s) Selected</div>
                      <p className="text-[11px] opacity-85">Stack pieces on top or below each other first, then fuse them into one watertight solid.</p>
                    </div>
                    <button onClick={() => setSelectedIds(parts.map(p => p.id))} className="w-full py-2 rounded-xl border border-slate-700 hover:bg-slate-800 text-slate-200">
                      Select All Parts ({parts.length})
                    </button>
                    <button data-testid="combine" onClick={mergeSelectedParts} disabled={selectedIds.length < 2} className="w-full py-2.5 rounded-xl bg-indigo-500 hover:bg-indigo-400 disabled:opacity-40 text-white font-bold">
                      Merge into One Solid
                    </button>
                  </>
                )}

                {/* STRETCH & CLICK-A-SPOT STRETCH PLANE */}
                {activeTool === 'stretch' && primaryPart && (
                  <>
                    <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-2">
                      <div className="text-[11px] font-semibold text-emerald-300">Stretch Mode</div>
                      <div className="grid grid-cols-3 gap-1 bg-slate-950 p-1 rounded-lg">
                        {[
                          { id: 'middle', label: 'Middle' },
                          { id: 'all', label: 'All' },
                          { id: 'plane', label: 'Stretch Plane' }
                        ].map(m => (
                          <button
                            key={m.id}
                            onClick={() => setStretchParams(p => ({ ...p, mode: m.id }))}
                            className={`py-1.5 px-1.5 rounded-md text-[11px] font-medium transition ${
                              stretchParams.mode === m.id ? 'bg-emerald-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-white'
                            }`}
                          >
                            {m.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {stretchParams.mode === 'plane' ? (
                      <div className="space-y-3 p-3 rounded-xl bg-slate-900/90 border border-slate-800">
                        <button
                          onClick={() => setStretchParams(p => ({ ...p, clickToPlacePlane: !p.clickToPlacePlane }))}
                          className={`w-full py-2 rounded-xl font-semibold border transition ${
                            stretchParams.clickToPlacePlane
                              ? 'bg-emerald-500 text-slate-950 border-emerald-400 animate-pulse'
                              : 'bg-emerald-500/15 text-emerald-200 border-emerald-500/40 hover:bg-emerald-500/25'
                          }`}
                        >
                          {stretchParams.clickToPlacePlane ? 'Click Anywhere on 3D Object Now…' : 'Click Spot on Object for Plane'}
                        </button>
                        <div className="grid grid-cols-3 gap-1.5">
                          <button onClick={() => setStretchParams(p => ({ ...p, planeAxis: 'x', planePos: 0 }))} className={`py-1.5 rounded-lg border font-medium ${stretchParams.planeAxis === 'x' ? 'border-emerald-400 bg-emerald-500/20 text-white' : 'border-slate-800 text-slate-400'}`}>Plane X</button>
                          <button onClick={() => setStretchParams(p => ({ ...p, planeAxis: 'y', planePos: 0 }))} className={`py-1.5 rounded-lg border font-medium ${stretchParams.planeAxis === 'y' ? 'border-emerald-400 bg-emerald-500/20 text-white' : 'border-slate-800 text-slate-400'}`}>Plane Y</button>
                          <button onClick={() => setStretchParams(p => ({ ...p, planeAxis: 'z', planePos: 0 }))} className={`py-1.5 rounded-lg border font-medium ${stretchParams.planeAxis === 'z' ? 'border-emerald-400 bg-emerald-500/20 text-white' : 'border-slate-800 text-slate-400'}`}>Plane Z</button>
                        </div>

                        <SliderWithInput
                          label="Plane Position (or Slide Plane)"
                          valueMm={stretchParams.planePos}
                          minMm={stretchParams.planeAxis === 'x' ? -(primaryPart.w / 2 - 2) : stretchParams.planeAxis === 'z' ? -(primaryPart.d / 2 - 2) : -(primaryPart.h / 2 - 1)}
                          maxMm={stretchParams.planeAxis === 'x' ? (primaryPart.w / 2 - 2) : stretchParams.planeAxis === 'z' ? (primaryPart.d / 2 - 2) : (primaryPart.h / 2 - 1)}
                          unit={unit}
                          accentClass="text-emerald-300"
                          onChangeMm={v => setStretchParams(p => ({ ...p, planePos: +v.toFixed(1) }))}
                        />

                        <SliderWithInput
                          label="Stretch Extension Amount"
                          valueMm={stretchParams.planeStretchDelta}
                          minMm={1}
                          maxMm={180}
                          unit={unit}
                          accentClass="text-emerald-300"
                          onChangeMm={v => setStretchParams(p => ({ ...p, planeStretchDelta: +v.toFixed(1) }))}
                        />

                        <button onClick={applyStretchPlane} className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold">
                          Apply Stretch from Plane
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <SliderWithInput
                          label="Width (X)"
                          valueMm={primaryPart.w}
                          minMm={10}
                          maxMm={340}
                          unit={unit}
                          accentClass="text-emerald-300"
                          onChangeMm={v => {
                            const delta = v - primaryPart.w;
                            setParts(prev => prev.map(p => p.id === primaryPart.id ? {
                              ...p,
                              w: +v.toFixed(1),
                              features: stretchParams.mode === 'middle'
                                ? p.features.map(f => ({ ...f, offsetX: f.offsetX > 0 ? f.offsetX + delta / 2 : f.offsetX < 0 ? f.offsetX - delta / 2 : 0 }))
                                : p.features
                            } : p));
                          }}
                        />
                        <SliderWithInput
                          label="Depth (Z)"
                          valueMm={primaryPart.d}
                          minMm={10}
                          maxMm={320}
                          unit={unit}
                          accentClass="text-emerald-300"
                          onChangeMm={v => setParts(prev => prev.map(p => p.id === primaryPart.id ? { ...p, d: +v.toFixed(1) } : p))}
                        />
                        <SliderWithInput
                          label="Height (Y)"
                          valueMm={primaryPart.h}
                          minMm={2}
                          maxMm={250}
                          unit={unit}
                          accentClass="text-emerald-300"
                          onChangeMm={v => setParts(prev => prev.map(p => p.id === primaryPart.id ? { ...p, h: +v.toFixed(1) } : p))}
                        />
                      </div>
                    )}
                  </>
                )}

                {/* ROTATE TOOL */}
                {activeTool === 'rotate' && primaryPart && (
                  <>
                    <div className="p-2.5 rounded-xl bg-sky-500/10 border border-sky-500/30 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold text-sky-300">Angle Snap Presets</span>
                        <button
                          data-testid="rotate-snap"
                          onClick={() => setRotateParams(p => ({ ...p, snapEnabled: !p.snapEnabled }))}
                          className={`px-2 py-0.5 rounded-md text-[10px] font-bold border transition ${
                            rotateParams.snapEnabled
                              ? 'bg-sky-500/25 text-sky-200 border-sky-400/50'
                              : 'bg-slate-900 text-slate-400 border-slate-700'
                          }`}
                        >
                          Snap: {rotateParams.snapEnabled ? 'ON' : 'OFF'}
                        </button>
                      </div>
                      <div className="grid grid-cols-4 gap-1">
                        {[5, 15, 45, 90].map(deg => (
                          <button
                            key={deg}
                            onClick={() => setRotateParams({ snapEnabled: true, snapStep: deg })}
                            className={`py-1.5 rounded-lg border font-mono-num font-semibold transition ${
                              rotateParams.snapEnabled && rotateParams.snapStep === deg
                                ? 'border-sky-400 bg-sky-500/25 text-white'
                                : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
                            }`}
                          >
                            {deg}°
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-3 pt-1">
                      <SliderWithInput
                        label="Rotate X (Pitch — Red Ring)"
                        valueMm={primaryPart.rx || 0}
                        minMm={-180}
                        maxMm={180}
                        stepMm={rotateParams.snapEnabled ? rotateParams.snapStep : 1}
                        isRawUnit={true}
                        suffix="°"
                        accentClass="text-rose-300"
                        onChangeMm={v => updatePartRotation(primaryPart.id, 'rx', v, false)}
                      />
                      <SliderWithInput
                        label="Rotate Y (Yaw — Green Ring)"
                        valueMm={primaryPart.ry || 0}
                        minMm={-180}
                        maxMm={180}
                        stepMm={rotateParams.snapEnabled ? rotateParams.snapStep : 1}
                        isRawUnit={true}
                        suffix="°"
                        accentClass="text-emerald-300"
                        onChangeMm={v => updatePartRotation(primaryPart.id, 'ry', v, false)}
                      />
                      <SliderWithInput
                        label="Rotate Z (Roll — Blue Ring)"
                        valueMm={primaryPart.rz || 0}
                        minMm={-180}
                        maxMm={180}
                        stepMm={rotateParams.snapEnabled ? rotateParams.snapStep : 1}
                        isRawUnit={true}
                        suffix="°"
                        accentClass="text-sky-300"
                        onChangeMm={v => updatePartRotation(primaryPart.id, 'rz', v, false)}
                      />
                    </div>

                    <div className="grid grid-cols-3 gap-1.5 pt-1">
                      <button
                        onClick={() => updatePartRotation(primaryPart.id, 'ry', (primaryPart.ry || 0) - 90, true)}
                        className="py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-slate-200 font-mono-num"
                      >
                        −90° Y
                      </button>
                      <button
                        onClick={() => {
                          pushUndo('Reset rotation', '↻');
                          setParts(prev => prev.map(p => p.id === primaryPart.id ? { ...p, rx: 0, ry: 0, rz: 0 } : p));
                          showToast('Reset rotation to 0°, 0°, 0°');
                        }}
                        className="py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-slate-300 font-medium"
                      >
                        Reset 0°
                      </button>
                      <button
                        onClick={() => updatePartRotation(primaryPart.id, 'ry', (primaryPart.ry || 0) + 90, true)}
                        className="py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-slate-200 font-mono-num"
                      >
                        +90° Y
                      </button>
                      <button
                        data-testid="rotate-z-90"
                        onClick={() => updatePartRotation(primaryPart.id, 'rz', (primaryPart.rz || 0) + 90, true)}
                        className="py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-slate-200 font-mono-num col-span-3"
                      >
                        +90° Z
                      </button>
                    </div>

                    <button
                      data-testid="snap-to-bed"
                      onClick={() => snapRotationToNearestFace(primaryPart.id)}
                      className="w-full py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold shadow-lg shadow-sky-500/20"
                    >
                      Snap to Bed / Nearest Face
                    </button>
                  </>
                )}

                {/* CUT / SPLIT TOOL */}
                {activeTool === 'cut' && primaryPart && (
                  <>
                    <div>
                      <div className="text-slate-300 font-medium mb-1.5">Slicer Direction (Click & Slide in 3D)</div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          onClick={() => setCutParams(p => ({ ...p, orientation: 'vertical', offset: 0 }))}
                          className={`py-2 rounded-xl border font-medium ${cutParams.orientation === 'vertical' ? 'border-amber-400 bg-amber-500/20 text-amber-200' : 'border-slate-800 bg-slate-900 text-slate-400'}`}
                        >
                          Vertical Slice (X)
                        </button>
                        <button
                          onClick={() => setCutParams(p => ({ ...p, orientation: 'horizontal', offset: 0 }))}
                          className={`py-2 rounded-xl border font-medium ${cutParams.orientation === 'horizontal' ? 'border-amber-400 bg-amber-500/20 text-amber-200' : 'border-slate-800 bg-slate-900 text-slate-400'}`}
                        >
                          Horizontal Slice (Y)
                        </button>
                      </div>
                    </div>

                    <SliderWithInput
                      label={cutParams.orientation === 'horizontal' ? 'Vertical Height Offset' : 'Horizontal Slide Offset'}
                      testId="cut-offset"
                      valueMm={cutParams.offset}
                      minMm={cutParams.orientation === 'horizontal' ? -primaryPart.h / 2 : -primaryPart.w / 2}
                      maxMm={cutParams.orientation === 'horizontal' ? primaryPart.h / 2 : primaryPart.w / 2}
                      unit={unit}
                      accentClass="text-amber-300"
                      onChangeMm={v => setCutParams(p => ({ ...p, offset: +v.toFixed(1) }))}
                    />

                    <div className="pt-2 border-t border-slate-800 space-y-2.5">
                      <div className="text-slate-300 font-medium">Joint & Alignment Fit</div>
                      <div className="grid grid-cols-3 gap-1">
                        {[
                          { id: 'friction', label: 'Friction Pegs' },
                          { id: 'pins', label: 'Smooth Pins' },
                          { id: 'none', label: 'Flat Cut' }
                        ].map(j => (
                          <button
                            key={j.id}
                            onClick={() => setCutParams(p => ({ ...p, joint: j.id }))}
                            className={`py-1.5 rounded-lg border font-medium ${cutParams.joint === j.id ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200' : 'border-slate-800 bg-slate-900 text-slate-400'}`}
                          >
                            {j.label}
                          </button>
                        ))}
                      </div>

                      {cutParams.joint !== 'none' && (
                        <SliderWithInput
                          label="Any-Printer Clearance Gap"
                          valueMm={cutParams.clearance}
                          minMm={0.1}
                          maxMm={0.6}
                          stepMm={0.05}
                          unit="mm"
                          accentClass="text-emerald-300"
                          onChangeMm={v => setCutParams(p => ({ ...p, clearance: +v.toFixed(2) }))}
                        />
                      )}
                    </div>

                    <button onClick={executeCutSplit} className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold">
                      Split Part Now
                    </button>
                  </>
                )}

                {/* HOLE & MOUNT TOOL */}
                {activeTool === 'hole' && primaryPart && (() => {
                  const hp = holeParams;
                  const placed = hp.partId === primaryPart.id && hp.origin;
                  const origin = placed ? hp.origin : [0, primaryPart.h, 0];
                  const dir = holeDirectionOf(placed ? hp : { ...hp, faceNormal: [0, 1, 0] }, primaryPart);
                  let line = null;
                  try { line = window.SnapPartMesh.holeLine(primaryPart, origin, dir); } catch (err) { line = null; }
                  const row = FAST.BY_ID[hp.preset];
                  const standard = !!row;
                  const thickness = line ? line.thickness : primaryPart.h;
                  const help = standard ? FAST.lengthHelper({
                    id: hp.preset,
                    thickness: hp.type === 'blind' ? Math.min(thickness, hp.depth) : thickness,
                    head: hp.head,
                    headDepth: hp.head === 'counterbore' ? hp.cbDepth : hp.head === 'countersink' ? Math.max(0, (hp.csDia - hp.diameter) / 2 / Math.tan(((hp.csAngle || 90) / 2) * Math.PI / 180)) : 0,
                    nut: hp.nut, nutSide: hp.nutSide, nutDepth: hp.nutDepth,
                    thread: hp.fit === 'thread', threadDepth: hp.threadDepth,
                  }) : { text: 'Pick a fastener size to see which bolt length fits.' };
                  const sel = 'mt-1 w-full bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-white';
                  const chip = (on, tone) => `py-1.5 px-2 rounded-lg border font-medium ${on ? (tone || 'border-rose-400 bg-rose-500/20 text-rose-200') : 'border-slate-800 bg-slate-900 text-slate-400'}`;
                  const setFastener = (id, fit, series) => {
                    if (id === 'custom') { setHoleParams(p => ({ ...p, preset: 'custom', fit: 'normal' })); return; }
                    setHoleParams(p => ({ ...p, preset: id, fit, series, ...fastenerDefaults(id, fit, series), head: p.head, nut: p.nut }));
                  };
                  const dirName = Math.abs(dir[0]) > 0.99 ? (dir[0] > 0 ? '+X' : '−X') : Math.abs(dir[1]) > 0.99 ? (dir[1] > 0 ? '+Y (up)' : '−Y (down)') : Math.abs(dir[2]) > 0.99 ? (dir[2] > 0 ? '+Z' : '−Z') : 'angled';
                  return (
                  <>
                    <div data-testid="hole-help" className="text-[11px] leading-snug text-slate-400 bg-slate-900/70 border border-slate-800 rounded-lg px-2 py-1.5">
                      Click any face of the part to place the hole. The preview shows what will be cut. Press Apply to cut it.
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      <button data-testid="hole-type-through" onClick={() => setHoleParams(p => ({ ...p, type: 'through' }))} className={chip(hp.type === 'through')}>Through hole</button>
                      <button data-testid="hole-type-blind" onClick={() => setHoleParams(p => ({ ...p, type: 'blind' }))} className={chip(hp.type === 'blind')}>Blind (set depth)</button>
                    </div>
                    {hp.type === 'blind' && (
                      <SliderWithInput
                        label="Hole depth"
                        valueMm={hp.depth}
                        minMm={0.5}
                        maxMm={Math.max(1, +(thickness - 0.2).toFixed(1))}
                        stepMm={0.1}
                        unit={unit}
                        accentClass="text-rose-300"
                        onChangeMm={v => setHoleParams(p => ({ ...p, depth: +v.toFixed(1) }))}
                      />
                    )}

                    <div className="grid grid-cols-2 gap-2">
                      <label className="text-[11px] text-slate-400">Size
                        <select data-testid="fastener-preset" value={hp.preset || 'custom'} onChange={(e) => setFastener(e.target.value, hp.fit === 'tap' || hp.fit === 'thread' ? hp.fit : (hp.fit || 'normal'), hp.series || 'coarse')} className={sel}>
                          <option value="custom">Custom diameter</option>
                          <optgroup label="Metric">
                            {FAST.TABLE.filter(r => r.system === 'metric').map((r) => <option key={r.id} value={r.id}>{FAST.label(r)}</option>)}
                          </optgroup>
                          <optgroup label="SAE / inch">
                            {FAST.TABLE.filter(r => r.system === 'imperial').map((r) => <option key={r.id} value={r.id}>{FAST.label(r)}</option>)}
                          </optgroup>
                        </select>
                      </label>
                      <label className="text-[11px] text-slate-400">Fit
                        <select data-testid="fastener-fit" disabled={!standard} value={hp.fit || 'normal'} onChange={(e) => setFastener(hp.preset, e.target.value, hp.series || 'coarse')} className={sel + ' disabled:opacity-40'}>
                          <option value="close">Clearance, close</option>
                          <option value="normal">Clearance, normal</option>
                          <option value="loose">Clearance, loose</option>
                          <option value="tap">Tap drill size</option>
                          <option value="thread">Threaded (modelled)</option>
                        </select>
                      </label>
                      <label className="text-[11px] text-slate-400">Thread series
                        <select data-testid="fastener-pitch" disabled={!standard} value={hp.series || 'coarse'} onChange={(e) => setFastener(hp.preset, hp.fit || 'normal', e.target.value)} className={sel + ' disabled:opacity-40'}>
                          <option value="coarse">{row && row.system === 'imperial' ? 'UNC (coarse)' : 'Coarse'}</option>
                          <option value="fine">{row && row.system === 'imperial' ? 'UNF (fine)' : 'Fine'}</option>
                        </select>
                      </label>
                      <label className="text-[11px] text-slate-400">Shape
                        <select data-testid="hole-shape" value={hp.shape || 'round'} onChange={(e) => setHoleParams(p => ({ ...p, shape: e.target.value, sides: e.target.value === 'polygon' ? (p.sides || 6) : p.sides }))} className={sel}>
                          <option value="round">Round</option>
                          <option value="polygon">Polygon</option>
                        </select>
                      </label>
                    </div>
                    {(hp.shape === 'polygon') && (
                      <label className="text-[11px] text-slate-400 block">Sides
                        <select data-testid="hole-sides" value={hp.sides || 6} onChange={(e) => setHoleParams(p => ({ ...p, sides: Number(e.target.value) }))} className={sel}>
                          {[[3, 'Triangle'], [4, 'Square'], [5, 'Pentagon'], [6, 'Hexagon'], [8, 'Octagon'], [12, '12 sides']].map(([n, name]) => <option key={n} value={n}>{name}</option>)}
                        </select>
                      </label>
                    )}

                    <SliderWithInput
                      label="Hole Width / Diameter (or Drag Ring)"
                      valueMm={hp.diameter}
                      minMm={1.5}
                      maxMm={Math.max(4, Math.min(primaryPart.w, primaryPart.d, primaryPart.h) * 0.95)}
                      stepMm={0.1}
                      unit={unit}
                      accentClass="text-rose-300"
                      onChangeMm={v => setHoleParams(p => ({ ...p, preset: 'custom', fit: 'normal', diameter: +v.toFixed(2) }))}
                    />
                    {standard && hp.fit === 'thread' && (
                      <div className="space-y-3 border-l-2 border-rose-500/40 pl-2">
                        <SliderWithInput
                          label="Thread pitch"
                          valueMm={hp.pitch}
                          minMm={0.2}
                          maxMm={3}
                          stepMm={0.05}
                          unit={unit}
                          accentClass="text-rose-300"
                          onChangeMm={v => setHoleParams(p => ({ ...p, pitch: +v.toFixed(3), diameter: +(row.major - 1.082532 * v).toFixed(2) }))}
                        />
                        <SliderWithInput
                          label="Thread depth"
                          valueMm={Math.min(hp.threadDepth, hp.type === 'blind' ? hp.depth : thickness)}
                          minMm={1}
                          maxMm={Math.max(2, +(hp.type === 'blind' ? hp.depth : thickness).toFixed(1))}
                          stepMm={0.5}
                          unit={unit}
                          accentClass="text-rose-300"
                          onChangeMm={v => setHoleParams(p => ({ ...p, threadDepth: +v.toFixed(1) }))}
                        />
                        <div className="text-[10px] text-slate-500">Modelled right-hand thread, {FAST.label(row)}: major {row.major} mm, pitch {(+hp.pitch).toFixed(3)} mm. Larger models take a moment to build.</div>
                      </div>
                    )}

                    <div>
                      <div className="text-slate-300 font-medium mb-1">Screw head</div>
                      <div className="grid grid-cols-3 gap-1.5">
                        <button data-testid="hole-head-none" onClick={() => setHoleParams(p => ({ ...p, head: 'none' }))} className={chip(hp.head === 'none', 'border-orange-400 bg-orange-500/20 text-orange-200')}>Plain</button>
                        <button data-testid="hole-head-counterbore" onClick={() => setHoleParams(p => ({ ...p, head: 'counterbore' }))} className={chip(hp.head === 'counterbore', 'border-orange-400 bg-orange-500/20 text-orange-200')}>Counterbore</button>
                        <button data-testid="hole-head-countersink" onClick={() => setHoleParams(p => ({ ...p, head: 'countersink' }))} className={chip(hp.head === 'countersink', 'border-orange-400 bg-orange-500/20 text-orange-200')}>Countersink</button>
                      </div>
                      <div className="text-[10px] text-slate-500 mt-1">Counterbore fits a socket head cap screw. Countersink fits a flat head screw ({row ? row.flatAngle : 90}°).</div>
                    </div>
                    {hp.head === 'counterbore' && (
                      <div className="space-y-3">
                        <SliderWithInput label="Counterbore diameter" valueMm={hp.cbDia} minMm={hp.diameter + 0.5} maxMm={Math.max(hp.diameter + 1, Math.min(primaryPart.w, primaryPart.d) - 2)} stepMm={0.1} unit={unit} accentClass="text-orange-300" onChangeMm={v => setHoleParams(p => ({ ...p, cbDia: +v.toFixed(2) }))} />
                        <SliderWithInput label="Counterbore depth" valueMm={hp.cbDepth} minMm={0.5} maxMm={Math.max(1, +(thickness - 0.5).toFixed(1))} stepMm={0.1} unit={unit} accentClass="text-orange-300" onChangeMm={v => setHoleParams(p => ({ ...p, cbDepth: +v.toFixed(2) }))} />
                      </div>
                    )}
                    {hp.head === 'countersink' && (
                      <div className="space-y-3">
                        <SliderWithInput label="Countersink diameter" valueMm={hp.csDia} minMm={hp.diameter + 0.5} maxMm={Math.max(hp.diameter + 1, Math.min(primaryPart.w, primaryPart.d) - 2)} stepMm={0.1} unit={unit} accentClass="text-orange-300" onChangeMm={v => setHoleParams(p => ({ ...p, csDia: +v.toFixed(2) }))} />
                        <div className="grid grid-cols-2 gap-1.5">
                          {[82, 90].map((a) => <button key={a} data-testid={'hole-cs-angle-' + a} onClick={() => setHoleParams(p => ({ ...p, csAngle: a }))} className={chip(hp.csAngle === a, 'border-orange-400 bg-orange-500/20 text-orange-200')}>{a}° {a === 90 ? '(metric)' : '(SAE)'}</button>)}
                        </div>
                      </div>
                    )}

                    <div>
                      <button data-testid="hole-nut-toggle" onClick={() => setHoleParams(p => ({ ...p, nut: !p.nut }))} className={'w-full ' + chip(hp.nut, 'border-sky-400 bg-sky-500/20 text-sky-200')}>{hp.nut ? 'Nut pocket on' : 'Add a nut pocket'}</button>
                    </div>
                    {hp.nut && (
                      <div className="space-y-3">
                        <div className="grid grid-cols-2 gap-1.5">
                          <button data-testid="hole-nut-hex" onClick={() => setHoleParams(p => ({ ...p, nutShape: 'hex', nutAcross: row ? FAST.pocketSizes(row, 0.2).hexAF : p.nutAcross }))} className={chip(hp.nutShape === 'hex', 'border-sky-400 bg-sky-500/20 text-sky-200')}>Hex nut</button>
                          <button data-testid="hole-nut-square" onClick={() => setHoleParams(p => ({ ...p, nutShape: 'square', nutAcross: row ? FAST.pocketSizes(row, 0.2).squareAF : p.nutAcross }))} className={chip(hp.nutShape === 'square', 'border-sky-400 bg-sky-500/20 text-sky-200')}>Square nut</button>
                          <button data-testid="hole-nut-entry" onClick={() => setHoleParams(p => ({ ...p, nutSide: 'entry' }))} className={chip(hp.nutSide === 'entry', 'border-sky-400 bg-sky-500/20 text-sky-200')}>Entry side</button>
                          <button data-testid="hole-nut-exit" onClick={() => setHoleParams(p => ({ ...p, nutSide: 'exit' }))} className={chip(hp.nutSide === 'exit', 'border-sky-400 bg-sky-500/20 text-sky-200')}>Far side</button>
                        </div>
                        <SliderWithInput label="Nut pocket width (across flats)" valueMm={hp.nutAcross} minMm={2} maxMm={Math.max(4, Math.min(primaryPart.w, primaryPart.d) - 2)} stepMm={0.1} unit={unit} accentClass="text-sky-300" onChangeMm={v => setHoleParams(p => ({ ...p, nutAcross: +v.toFixed(2) }))} />
                        <SliderWithInput label="Nut pocket depth" valueMm={hp.nutDepth} minMm={0.8} maxMm={Math.max(1.5, +(thickness - 0.5).toFixed(1))} stepMm={0.1} unit={unit} accentClass="text-sky-300" onChangeMm={v => setHoleParams(p => ({ ...p, nutDepth: +v.toFixed(2) }))} />
                        <SliderWithInput label="Nut pocket turn" valueMm={hp.nutRot || 0} minMm={0} maxMm={60} stepMm={1} isRawUnit suffix="°" accentClass="text-sky-300" onChangeMm={v => setHoleParams(p => ({ ...p, nutRot: Math.round(v) }))} />
                      </div>
                    )}

                    <div>
                      <div className="text-slate-300 font-medium mb-1">Direction <span className="text-slate-500 font-normal">({dirName})</span></div>
                      <div className="grid grid-cols-4 gap-1.5">
                        {[['normal', 'Into face'], ['x', 'X'], ['y', 'Y'], ['z', 'Z']].map(([id, name]) => (
                          <button key={id} data-testid={'hole-axis-' + id} onClick={() => setHoleParams(p => ({ ...p, axis: id }))} className={chip(hp.axis === id, 'border-emerald-400 bg-emerald-500/20 text-emerald-200')}>{name}</button>
                        ))}
                      </div>
                    </div>
                    <div className="space-y-3">
                      <SliderWithInput label="Hole X" valueMm={origin[0]} minMm={-primaryPart.w / 2} maxMm={primaryPart.w / 2} stepMm={0.1} unit={unit} accentClass="text-rose-300" onChangeMm={v => setHoleParams(p => ({ ...p, partId: primaryPart.id, origin: [+v.toFixed(2), origin[1], origin[2]], faceNormal: placed ? p.faceNormal : [0, 1, 0] }))} />
                      <SliderWithInput label="Hole Y (height)" valueMm={origin[1]} minMm={0} maxMm={primaryPart.h} stepMm={0.1} unit={unit} accentClass="text-rose-300" onChangeMm={v => setHoleParams(p => ({ ...p, partId: primaryPart.id, origin: [origin[0], +v.toFixed(2), origin[2]], faceNormal: placed ? p.faceNormal : [0, 1, 0] }))} />
                      <SliderWithInput label="Hole Z" valueMm={origin[2]} minMm={-primaryPart.d / 2} maxMm={primaryPart.d / 2} stepMm={0.1} unit={unit} accentClass="text-rose-300" onChangeMm={v => setHoleParams(p => ({ ...p, partId: primaryPart.id, origin: [origin[0], origin[1], +v.toFixed(2)], faceNormal: placed ? p.faceNormal : [0, 1, 0] }))} />
                    </div>

                    <div data-testid="hole-length-help" className="text-[11px] leading-snug text-emerald-200 bg-emerald-950/40 border border-emerald-800/60 rounded-lg px-2 py-1.5">
                      {help.text}
                    </div>

                    <button onClick={applyHoleFeature} className="w-full py-2.5 rounded-xl bg-rose-500 hover:bg-rose-400 text-white font-bold">
                      Apply Hole / Mount
                    </button>
                  </>
                  );
                })()}

                {/* OUTSIDE THREAD TOOL */}
                {activeTool === 'thread' && (() => {
                  const tp = threadParams;
                  const isRound = !!primaryPart && (primaryPart.shape === 'cylinder' || primaryPart.shape === 'tube');
                  const dims = threadDims(tp, primaryPart);
                  const ext = dims.ext;
                  const row = FAST.BY_ID[tp.preset];
                  const sel = 'mt-1 w-full bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-white';
                  const chip = (on) => `py-1.5 px-2 rounded-lg border font-medium ${on ? 'border-amber-400 bg-amber-500/20 text-amber-200' : 'border-slate-800 bg-slate-900 text-slate-400'}`;
                  const setSize = (id) => setThreadParams(p => ({ ...p, preset: id, pitch: null, diameter: id === 'custom' ? p.diameter : FAST.BY_ID[id].major }));
                  const cylinderDia = primaryPart ? Math.min(primaryPart.w, primaryPart.d) : 0;
                  const tooThin = isRound && cylinderDia < ext.major - 0.05;
                  const tooFat = isRound && cylinderDia > ext.nominalMajor + 0.6;
                  return (
                  <>
                    <div data-testid="thread-help" className="text-[11px] leading-snug text-slate-400 bg-slate-900/70 border border-slate-800 rounded-lg px-2 py-1.5">
                      Select a cylinder or tube, pick a size, and set where the thread starts. The orange preview is the real thread. Press Apply to cut it.
                    </div>
                    {!isRound && (
                      <div data-testid="thread-need-cylinder" className="text-[11px] text-amber-200 bg-amber-950/40 border border-amber-800/60 rounded-lg px-2 py-1.5">
                        Select a cylinder or tube first. Add one from Import / Add, then come back here.
                      </div>
                    )}
                    <div className="grid grid-cols-2 gap-2">
                      <label className="text-[11px] text-slate-400">Size
                        <select data-testid="thread-preset" value={tp.preset} onChange={(e) => setSize(e.target.value)} className={sel}>
                          <option value="custom">Custom diameter</option>
                          <optgroup label="Metric">
                            {FAST.TABLE.filter(r => r.system === 'metric').map((r) => <option key={r.id} value={r.id}>{FAST.label(r)}</option>)}
                          </optgroup>
                          <optgroup label="SAE / inch">
                            {FAST.TABLE.filter(r => r.system === 'imperial').map((r) => <option key={r.id} value={r.id}>{FAST.label(r)}</option>)}
                          </optgroup>
                        </select>
                      </label>
                      <label className="text-[11px] text-slate-400">Thread series
                        <select data-testid="thread-series" disabled={!row} value={tp.series} onChange={(e) => setThreadParams(p => ({ ...p, series: e.target.value, pitch: null }))} className={sel + ' disabled:opacity-40'}>
                          <option value="coarse">{row && row.system === 'imperial' ? 'UNC (coarse)' : 'Coarse'}</option>
                          <option value="fine">{row && row.system === 'imperial' ? 'UNF (fine)' : 'Fine'}</option>
                        </select>
                      </label>
                      <label className="text-[11px] text-slate-400 col-span-2">3D-print fit
                        <select data-testid="thread-fit" value={tp.fit} onChange={(e) => setThreadParams(p => ({ ...p, fit: e.target.value }))} className={sel}>
                          <option value="loose">Loose (turns freely, {FAST.THREAD_FIT.loose} mm smaller)</option>
                          <option value="normal">Normal ({FAST.THREAD_FIT.normal} mm smaller)</option>
                          <option value="snug">Snug ({FAST.THREAD_FIT.snug} mm smaller)</option>
                        </select>
                      </label>
                    </div>
                    {tp.preset === 'custom' && (
                      <SliderWithInput label="Thread diameter" valueMm={tp.diameter} minMm={1.5} maxMm={60} stepMm={0.1} unit={unit} accentClass="text-amber-300" onChangeMm={v => setThreadParams(p => ({ ...p, diameter: +v.toFixed(2), pitch: p.pitch }))} />
                    )}
                    <SliderWithInput label="Thread pitch" decimals={2} valueMm={+ext.pitch.toFixed(3)} minMm={0.25} maxMm={6} stepMm={0.05} unit={unit} accentClass="text-amber-300" onChangeMm={v => setThreadParams(p => ({ ...p, pitch: +v.toFixed(3) }))} />
                    <SliderWithInput label="Thread length" valueMm={+dims.length.toFixed(2)} minMm={0.5} maxMm={Math.max(1, primaryPart ? primaryPart.h : 50)} stepMm={0.5} unit={unit} accentClass="text-amber-300" onChangeMm={v => setThreadParams(p => ({ ...p, length: +v.toFixed(2) }))} />
                    <div className="grid grid-cols-2 gap-1.5">
                      <button data-testid="thread-start-top" onClick={() => setThreadParams(p => ({ ...p, start: 'top' }))} className={chip(tp.start === 'top')}>Start at top</button>
                      <button data-testid="thread-start-bottom" onClick={() => setThreadParams(p => ({ ...p, start: 'bottom' }))} className={chip(tp.start === 'bottom')}>Start at bottom</button>
                    </div>
                    <SliderWithInput label="Start offset from that end" valueMm={+dims.offset.toFixed(2)} minMm={0} maxMm={Math.max(0.1, primaryPart ? +(primaryPart.h - dims.length).toFixed(2) : 50)} stepMm={0.5} unit={unit} accentClass="text-amber-300" onChangeMm={v => setThreadParams(p => ({ ...p, offset: +v.toFixed(2) }))} />
                    <div data-testid="thread-info" className="text-[11px] leading-snug text-emerald-200 bg-emerald-950/40 border border-emerald-800/60 rounded-lg px-2 py-1.5">
                      {tp.preset === 'custom' ? ext.nominalMajor + ' mm' : FAST.label(row)} x {ext.pitch.toFixed(2)} mm pitch. Printed outside diameter {ext.major.toFixed(2)} mm, root {ext.minor.toFixed(2)} mm: it fits a printed {tp.preset === 'custom' ? 'hole made for ' + ext.nominalMajor + ' mm' : 'threaded ' + tp.preset + ' hole'} with the {tp.fit} fit.
                    </div>
                    {tooThin && (
                      <div data-testid="thread-warning" className="text-[11px] text-amber-200 bg-amber-950/40 border border-amber-800/60 rounded-lg px-2 py-1.5 space-y-1">
                        <div>This cylinder is {cylinderDia.toFixed(1)} mm across, thinner than the {ext.major.toFixed(2)} mm thread, so the crests would be cut flat.</div>
                        <button data-testid="thread-fit-cylinder" type="button" onClick={() => { pushUndo('Resize cylinder', '↔'); setParts(prev => prev.map(q => q.id === primaryPart.id ? { ...q, w: +ext.major.toFixed(2), d: +ext.major.toFixed(2) } : q)); }} className="px-2 py-1 rounded border border-amber-400 text-amber-100">Make the cylinder {ext.major.toFixed(2)} mm</button>
                      </div>
                    )}
                    {tooFat && (
                      <div data-testid="thread-note" className="text-[11px] text-slate-400">The cylinder is wider than the thread, so the thread area is cut down to {ext.major.toFixed(2)} mm and the rest stays full size.</div>
                    )}
                    {primaryPart && (primaryPart.threads || []).length > 0 && (
                      <button data-testid="thread-clear" type="button" onClick={() => { pushUndo('Remove threads', '⌇'); setParts(prev => prev.map(q => q.id === primaryPart.id ? { ...q, threads: [] } : q)); showToast('Removed the threads from this part'); }} className="w-full py-1.5 rounded-lg border border-slate-600 text-slate-300 hover:bg-slate-800">Remove {(primaryPart.threads || []).length} thread{(primaryPart.threads || []).length === 1 ? '' : 's'} from this part</button>
                    )}
                    <button data-testid="thread-apply" disabled={!isRound} onClick={applyThreadFeature} className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold disabled:opacity-40">
                      Apply Thread
                    </button>
                  </>
                  );
                })()}

                {/* INDENT / POCKET DIP TOOL */}
                {activeTool === 'indent' && primaryPart && (
                  <>
                    <div>
                      <div className="text-slate-300 font-medium mb-1">Pocket / Dip Shape</div>
                      <div className="grid grid-cols-3 gap-1.5">
                        {[
                          { id: 'rect', label: 'Rect Pocket' },
                          { id: 'pill', label: 'Pill / Tray' },
                          { id: 'circle', label: 'Circle Dip' }
                        ].map(s => (
                          <button
                            key={s.id}
                            onClick={() => setIndentParams(p => ({ ...p, shape: s.id }))}
                            className={`py-1.5 px-2 rounded-lg border font-medium ${
                              indentParams.shape === s.id
                                ? 'border-orange-400 bg-orange-500/20 text-orange-200'
                                : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
                            }`}
                          >
                            {s.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <div className="text-slate-300 font-medium mb-1">Wall Profile (Inverse Bevel / Dip)</div>
                      <div className="grid grid-cols-3 gap-1.5">
                        {[
                          { id: 'chamfer', label: 'Inverse Bevel' },
                          { id: 'rounded', label: 'Rounded Bowl' },
                          { id: 'straight', label: 'Straight Wall' }
                        ].map(pr => (
                          <button
                            key={pr.id}
                            onClick={() => setIndentParams(p => ({ ...p, profile: pr.id }))}
                            className={`py-1.5 px-2 rounded-lg border font-medium ${
                              indentParams.profile === pr.id
                                ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                                : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
                            }`}
                          >
                            {pr.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-3 pt-1">
                      <SliderWithInput
                        label="Pocket Width (X — Drag Amber Tab)"
                        valueMm={Math.min(Math.max(primaryPart.w, primaryPart.d, primaryPart.h) - 3, indentParams.w)}
                        minMm={4}
                        maxMm={Math.max(5, Math.max(primaryPart.w, primaryPart.d, primaryPart.h) - 3)}
                        stepMm={0.5}
                        unit={unit}
                        accentClass="text-orange-300"
                        onChangeMm={v => setIndentParams(p => ({ ...p, w: +v.toFixed(1) }))}
                      />
                      <SliderWithInput
                        label="Pocket Length (Z — Drag Front Tab)"
                        valueMm={Math.min(Math.max(primaryPart.w, primaryPart.d, primaryPart.h) - 3, indentParams.d)}
                        minMm={4}
                        maxMm={Math.max(5, Math.max(primaryPart.w, primaryPart.d, primaryPart.h) - 3)}
                        stepMm={0.5}
                        unit={unit}
                        accentClass="text-orange-300"
                        onChangeMm={v => setIndentParams(p => ({ ...p, d: +v.toFixed(1) }))}
                      />
                      <SliderWithInput
                        label="Dip Depth (Y — Drag Top Cone)"
                        valueMm={Math.min(Math.max(primaryPart.w, primaryPart.d, primaryPart.h) - 1.2, indentParams.depth)}
                        minMm={0.8}
                        maxMm={Math.max(1.2, Math.max(primaryPart.w, primaryPart.d, primaryPart.h) - 1.2)}
                        stepMm={0.2}
                        unit={unit}
                        accentClass="text-rose-300"
                        onChangeMm={v => setIndentParams(p => ({ ...p, depth: +v.toFixed(1) }))}
                      />
                      {indentParams.profile !== 'straight' && (
                        <SliderWithInput
                          label={indentParams.profile === 'chamfer' ? 'Inverse Bevel Slope Width' : 'Bowl Fillet Radius'}
                          valueMm={indentParams.edgeRadius}
                          minMm={0.4}
                          maxMm={10}
                          stepMm={0.2}
                          unit={unit}
                          accentClass="text-amber-300"
                          onChangeMm={v => setIndentParams(p => ({ ...p, edgeRadius: +v.toFixed(1) }))}
                        />
                      )}
                    </div>
                    {(() => {
                      const ip = indentParams;
                      const placed = ip.partId === primaryPart.id && ip.origin;
                      const origin = placed ? ip.origin : [0, primaryPart.h, 0];
                      const n = placed ? ip.faceNormal : [0, 1, 0];
                      const upd = (i) => (v) => setIndentParams(p => {
                        const o = origin.slice();
                        o[i] = +v.toFixed(2);
                        return { ...p, partId: primaryPart.id, origin: o, faceNormal: placed ? p.faceNormal : [0, 1, 0] };
                      });
                      const rows = [
                        { i: 0, label: 'Position X', testId: 'indent-x', min: -primaryPart.w / 2, max: primaryPart.w / 2 },
                        { i: 1, label: 'Position Y (height)', testId: 'indent-y', min: 0, max: primaryPart.h },
                        { i: 2, label: 'Position Z', testId: 'indent-z', min: -primaryPart.d / 2, max: primaryPart.d / 2 },
                      ].filter((r) => Math.abs(n[r.i]) < 0.7);
                      return (
                        <div className="space-y-3">
                          <div className="text-[11px] text-slate-500">Click any face, including a side wall, to put the pocket there. Slide the pocket across that face:</div>
                          {rows.map((r) => (
                            <SliderWithInput key={r.testId} label={r.label} testId={r.testId} valueMm={origin[r.i]} minMm={r.min} maxMm={r.max} stepMm={0.1} unit={unit} accentClass="text-orange-300" onChangeMm={upd(r.i)} />
                          ))}
                        </div>
                      );
                    })()}

                    <button onClick={applyIndentFeature} className="w-full py-2.5 rounded-xl bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold shadow-lg shadow-orange-500/20">
                      Apply Indent / Pocket Dip
                    </button>

                    {(primaryPart.indents || []).length > 0 && (
                      <button onClick={clearAllIndents} className="w-full py-2 rounded-xl border border-slate-700 hover:bg-slate-800 text-slate-300 font-medium">
                        Clear Existing Pockets ({primaryPart.indents.length})
                      </button>
                    )}
                  </>
                )}

                {/* ROUND / BEVEL TOOL */}
                {activeTool === 'bevel' && primaryPart && (
                  <>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button onClick={() => setBevelParams(p => ({ ...p, style: 'round' }))} className={`py-2 rounded-xl border font-medium ${bevelParams.style === 'round' ? 'border-purple-400 bg-purple-500/20 text-purple-200' : 'border-slate-800 bg-slate-900 text-slate-400'}`}>Round (Fillet)</button>
                      <button onClick={() => setBevelParams(p => ({ ...p, style: 'bevel' }))} className={`py-2 rounded-xl border font-medium ${bevelParams.style === 'bevel' ? 'border-purple-400 bg-purple-500/20 text-purple-200' : 'border-slate-800 bg-slate-900 text-slate-400'}`}>Bevel (Chamfer)</button>
                    </div>
                    <SliderWithInput
                      label="Edge Radius (or Drag Corner Sphere)"
                      valueMm={bevelParams.radius}
                      minMm={0.5}
                      maxMm={12}
                      stepMm={0.5}
                      unit={unit}
                      accentClass="text-purple-300"
                      onChangeMm={v => setBevelParams(p => ({ ...p, radius: +v.toFixed(1) }))}
                    />
                    <button onClick={applyBevelFeature} className="w-full py-2.5 rounded-xl bg-purple-500 hover:bg-purple-400 text-white font-bold">
                      Apply Edge Finish
                    </button>
                  </>
                )}

                {/* HOLLOW & RIB TOOL */}
                {activeTool === 'hollow' && primaryPart && (
                  <>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button onClick={() => setHollowParams(p => ({ ...p, mode: 'hollow' }))} className={`py-2 rounded-xl border font-medium ${hollowParams.mode === 'hollow' ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200' : 'border-slate-800 bg-slate-900 text-slate-400'}`}>Hollow Shell</button>
                      <button onClick={() => setHollowParams(p => ({ ...p, mode: 'rib' }))} className={`py-2 rounded-xl border font-medium ${hollowParams.mode === 'rib' ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200' : 'border-slate-800 bg-slate-900 text-slate-400'}`}>Reinforcing Ribs</button>
                    </div>
                    {hollowParams.mode === 'hollow' ? (
                      <SliderWithInput
                        label="Wall Thickness (or Drag Cyan Sphere)"
                        valueMm={hollowParams.wall}
                        minMm={1.2}
                        maxMm={10}
                        stepMm={0.4}
                        unit={unit}
                        accentClass="text-cyan-300"
                        onChangeMm={v => setHollowParams(p => ({ ...p, wall: +v.toFixed(1) }))}
                      />
                    ) : (
                      <SliderWithInput
                        label="Number of Ribs"
                        valueMm={hollowParams.ribCount}
                        minMm={1}
                        maxMm={8}
                        stepMm={1}
                        isRawUnit={true}
                        suffix="ribs"
                        accentClass="text-cyan-300"
                        onChangeMm={v => setHollowParams(p => ({ ...p, ribCount: Math.round(v) }))}
                      />
                    )}
                    <button onClick={applyHollowFeature} className="w-full py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold">
                      Apply {hollowParams.mode === 'hollow' ? 'Hollow Shell' : 'Reinforcing Ribs'}
                    </button>
                  </>
                )}

                {/* MIRROR / COPY TOOL */}
                {activeTool === 'mirror' && primaryPart && (
                  <div className="space-y-2">
                    <button onClick={() => duplicateOrMirror(null)} className="w-full py-2.5 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 font-bold">Duplicate Exact Copy</button>
                    <button onClick={() => duplicateOrMirror('x')} className="w-full py-2.5 rounded-xl border border-teal-500/50 bg-teal-500/15 text-teal-200 font-semibold">Mirror Left / Right (X)</button>
                    <button onClick={() => duplicateOrMirror('z')} className="w-full py-2.5 rounded-xl border border-teal-500/50 bg-teal-500/15 text-teal-200 font-semibold">Mirror Front / Back (Z)</button>
                  </div>
                )}

                {/* DEFAULT SELECTED OBJECT SUMMARY & LIVE DIMENSION SLIDERS */}
                {activeTool === 'select' && primaryPart && (
                  <>
                    <div className="space-y-3">
                      <SliderWithInput
                        label="Width (X)"
                        valueMm={primaryPart.w}
                        minMm={10}
                        maxMm={340}
                        unit={unit}
                        onChangeMm={v => setParts(prev => prev.map(p => p.id === primaryPart.id ? { ...p, w: +v.toFixed(1) } : p))}
                      />
                      <SliderWithInput
                        label="Depth (Z)"
                        valueMm={primaryPart.d}
                        minMm={10}
                        maxMm={320}
                        unit={unit}
                        onChangeMm={v => setParts(prev => prev.map(p => p.id === primaryPart.id ? { ...p, d: +v.toFixed(1) } : p))}
                      />
                      <SliderWithInput
                        label="Height (Y)"
                        valueMm={primaryPart.h}
                        minMm={2}
                        maxMm={250}
                        unit={unit}
                        onChangeMm={v => setParts(prev => prev.map(p => p.id === primaryPart.id ? { ...p, h: +v.toFixed(1) } : p))}
                      />
                    </div>

                    <div className="pt-2 border-t border-slate-800 space-y-1.5">
                      <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Stack & Quick Tools</div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button onClick={() => stackSelectedRelativeToTarget('top')} className="py-2 px-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-sky-300 font-medium">
                          Stack On Top
                        </button>
                        <button onClick={() => stackSelectedRelativeToTarget('below')} className="py-2 px-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-sky-300 font-medium">
                          Place Below
                        </button>
                      </div>
                      <button onClick={() => setActiveTool('indent')} className="w-full py-2 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-orange-300 font-medium flex items-center justify-between">
                        <span>Add Indent / Pocket Dip</span>
                        <span>→</span>
                      </button>
                      <button onClick={() => setActiveTool('rotate')} className="w-full py-2 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 font-medium flex items-center justify-between">
                        <span>Rotate X / Y / Z ({primaryPart.rx || 0}°, {primaryPart.ry || 0}°, {primaryPart.rz || 0}°)</span>
                        <span className="text-sky-400">→</span>
                      </button>
                    </div>
                  </>
                )}
              </div>

              {/* SCENE PARTS FOOTER */}
              <div className="border-t border-slate-800 p-3 bg-slate-950/75 max-h-40 overflow-y-auto">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Parts (<span data-testid="part-count">{parts.length}</span>)</span>
                  {parts.length > 0 ? (
                    <button data-testid="clear-plate" onClick={clearPlate} className="text-[11px] text-sky-400 hover:text-sky-300 underline">Clear plate</button>
                  ) : (
                    <span className="text-[11px] text-slate-500">Empty</span>
                  )}
                </div>
                <div className="space-y-1">
                  {parts.map(p => (
                    <button
                      key={p.id}
                      data-testid={'part-' + p.id}
                      onClick={(e) => {
                        if (e.shiftKey || e.ctrlKey || e.metaKey) {
                          setSelectedIds((prev) => prev.includes(p.id) ? prev.filter((id) => id !== p.id) : [...prev, p.id]);
                        } else {
                          setSelectedIds([p.id]);
                        }
                      }}
                      className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-left text-xs ${
                        selectedIds.includes(p.id) ? 'bg-sky-500/20 text-sky-200 border border-sky-500/40' : 'hover:bg-slate-800/80 text-slate-300'
                      }`}
                    >
                      <span className="truncate font-medium">{p.name}</span>
                      <span className="text-[10px] font-mono-num text-slate-400 ml-2 shrink-0">{fmtDim(p.w, 0)}×{fmtDim(p.d, 0)}</span>
                    </button>
                  ))}
                </div>
              </div>

              {inspectorLayout.floating && resizeHandles('inspector', inspectorLayout, 'sky')}
              {panelsStacked && ollamaOpen && (
              <div
                data-testid="ai-docked"
                style={dockView === 'ai' ? undefined : { flex: '0 0 auto', height: '40%', minHeight: 200, maxHeight: '60%' }}
                className={`${dockView === 'tools' ? 'hidden' : dockView === 'ai' ? 'flex-1' : ''} border-t border-purple-500/40 flex flex-col overflow-hidden bg-slate-950/40`}
              >
                <div data-testid="ai-panel-header" className="px-3 py-2 border-b border-purple-500/30 flex items-center justify-between shrink-0">
                  <span className="text-xs font-bold text-purple-200 flex items-center gap-2">AI Help
                    <button data-testid="ai-undock" type="button" onClick={() => setPanelsStacked(false)} title="Pull AI Help out into its own window" className="px-2 py-0.5 rounded border border-purple-400 text-[10px] font-semibold">Undock</button>
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button data-testid="ai-settings-open" onClick={() => setAiSettingsOpen(true)} title="AI provider settings" className="px-1.5 py-0.5 rounded bg-purple-500/30 hover:bg-purple-500/50 text-[11px] text-white">⚙</button>
                    <button data-testid="ai-connect" onClick={connectOllama} className="px-2 py-0.5 rounded bg-purple-500/30 hover:bg-purple-500/50 text-[10px] font-semibold text-white">
                      {ollamaStatus === 'connected' ? 'Connected' : 'Connect'}
                    </button>
                    <button data-testid="ai-docked-close" type="button" onClick={() => setOllamaOpen(false)} title="Close AI Help" className="text-purple-300 hover:text-white text-xs px-1">✕</button>
                  </div>
                </div>
                <div className="p-3 flex-1 overflow-y-auto space-y-2 text-xs min-h-0">
                  {aiLogs.map((m, idx) => (
                    <div data-testid="ai-log" key={idx} className={`p-2 rounded-xl ${m.role === 'user' ? 'bg-sky-500/20 text-sky-100 ml-6' : 'bg-slate-900 text-slate-200 mr-4 border border-slate-800'}`}>
                      {m.text}
                    </div>
                  ))}
                  {aiNoticeNode()}
                  {aiStatusNode()}
                </div>
                <div className="p-2 border-t border-slate-800 flex gap-1.5 shrink-0">
                  <input
                    data-testid="ai-input"
                    type="text"
                    value={aiPrompt}
                    onChange={e => setAiPrompt(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') { e.stopPropagation(); runAiCommand(); } }}
                    placeholder={primaryPart ? `Modify ${primaryPart.name}...` : 'Select an object first...'}
                    className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:border-purple-400"
                  />
                  <button data-testid="ai-run" onClick={runAiCommand} disabled={aiBusy} className="px-3 py-1.5 rounded-lg bg-purple-500 hover:bg-purple-400 text-white text-xs font-bold">
                    Run
                  </button>
                </div>
              </div>
            )}
            </aside>

            {/* CLICK-AND-DRAG MOVABLE & RESIZABLE LOCAL OLLAMA AI DRAWER */}
            {ollamaOpen && !panelsStacked && (
              <div
                data-testid="ai-floating"
                style={{ left: aiPanelPos.x, top: aiPanelPos.y, width: aiPanelPos.w, height: Math.min(aiPanelPos.h, Math.max(200, bottomLimit() - aiPanelPos.y)) }}
                className={`fixed z-30 glass-panel border ${dockHint === 'ai' ? 'border-sky-400 ring-4 ring-sky-400/80' : 'border-purple-500/50'} rounded-2xl shadow-2xl flex flex-col overflow-hidden`}
              >
                {dockHint === 'ai' && (
                  <div className="absolute inset-0 z-50 pointer-events-none flex items-center justify-center bg-sky-500/15 text-sky-100 font-bold text-sm text-center px-6">Release to stack the tools with AI Help</div>
                )}
                <div
                  onPointerDown={(e) => startPanelDrag(e, 'aiPanel', aiPanelPos.x, aiPanelPos.y, aiPanelPos.w)} style={PANEL_TOUCH}
                  data-testid="ai-panel-header"
                  title="Drag this header onto the tool dock to snap AI Help into the column."
                  className="px-3.5 py-2.5 bg-purple-950/50 border-b border-purple-500/30 flex items-center justify-between cursor-grab active:cursor-grabbing shrink-0"
                >
                  <span className="text-xs font-bold text-purple-200 flex items-center gap-1.5">
                    <span data-testid="ai-panel-grip" className="text-purple-400">⋮⋮</span> AI Help
                    <button data-testid="stack-panels" type="button" onClick={() => setPanelsStacked(true)} className="ml-2 px-2 py-0.5 rounded border border-purple-400 text-[10px]">Stack</button>
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button data-testid="ai-settings-open" onClick={() => setAiSettingsOpen(true)} title="AI provider settings" className="px-1.5 py-0.5 rounded bg-purple-500/30 hover:bg-purple-500/50 text-[11px] text-white">⚙</button>
                    <button data-testid="ai-connect" onClick={connectOllama} className="px-2 py-0.5 rounded bg-purple-500/30 hover:bg-purple-500/50 text-[10px] font-semibold text-white">
                      {ollamaStatus === 'connected' ? 'Connected' : 'Connect'}
                    </button>
                    <button onClick={() => setOllamaOpen(false)} className="text-purple-300 hover:text-white text-xs px-1">
                      ✕
                    </button>
                  </div>
                </div>
                <div className="px-3 py-1.5 bg-slate-950/90 border-b border-slate-800/90 flex items-center justify-between text-[11px] shrink-0">
                  <span className="text-slate-400">Target Object:</span>
                  <span className="font-semibold text-sky-300 truncate max-w-[180px]">
                    {primaryPart ? `${primaryPart.name} (${primaryPart.w}×${primaryPart.d}×${primaryPart.h})` : 'None selected'}
                  </span>
                </div>
                <div className="p-3 flex-1 overflow-y-auto space-y-2 text-xs">
                  {aiLogs.map((m, idx) => (
                    <div data-testid="ai-log" key={idx} className={`p-2 rounded-xl ${m.role === 'user' ? 'bg-sky-500/20 text-sky-100 ml-6' : 'bg-slate-900 text-slate-200 mr-4 border border-slate-800'}`}>
                      {m.text}
                    </div>
                  ))}
                  {aiNoticeNode()}
                  {aiStatusNode()}
                </div>
                <div className="p-2 border-t border-slate-800 flex gap-1.5 shrink-0">
                  <input
                    data-testid="ai-input"
                    type="text"
                    value={aiPrompt}
                    onChange={e => setAiPrompt(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') { e.stopPropagation(); runAiCommand(); } }}
                    placeholder={primaryPart ? `Modify ${primaryPart.name}...` : 'Select an object first...'}
                    className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:border-purple-400"
                  />
                  <button data-testid="ai-run" onClick={runAiCommand} disabled={aiBusy} className="px-3 py-1.5 rounded-lg bg-purple-500 hover:bg-purple-400 text-white text-xs font-bold">
                    Run
                  </button>
                </div>

                {resizeHandles('aiPanel', aiPanelPos, 'purple')}
              </div>
            )}

            {aiSettingsOpen && (
              <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4" data-testid="ai-settings">
                <div className="w-full max-w-md glass-panel border border-purple-500/40 rounded-2xl p-5 shadow-2xl space-y-3 text-xs">
                  <div className="flex items-center justify-between">
                    <h3 className="text-base font-bold text-white">AI provider</h3>
                    <button data-testid="close-ai-settings" onClick={() => setAiSettingsOpen(false)} className="w-8 h-8 rounded-lg hover:bg-slate-800 text-slate-300 hover:text-white text-sm">✕</button>
                  </div>
                  <label className="block text-slate-400">Provider
                    <select data-testid="ai-provider" value={preset.id} onChange={(e) => { setAiSettings(prev => ({ ...prev, providerId: e.target.value })); setOllamaStatus('offline'); setAiSettingsMsg(''); }} className="mt-1 w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white">
                      {window.SnapPartAI.PRESETS.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
                    </select>
                  </label>
                  <p className="text-slate-400">{preset.hint}</p>
                  <label className="block text-slate-400">Base URL
                    <input data-testid="ai-base-url" value={baseUrlValue} onChange={(e) => setAiSettings(prev => ({ ...prev, urls: { ...prev.urls, [preset.id]: e.target.value } }))} placeholder="http://100.66.193.22:11434" className="mt-1 w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white" />
                    <span data-testid="ai-effective-url" className="block mt-1 text-[11px] text-slate-500">Calls go to: {window.SnapPartAI.normalizeBase(preset, currentBaseUrl()) || '(enter a Base URL)'}</span>
                  </label>
                  <label className="block text-slate-400">{preset.needsKey ? 'API key' : 'API key (optional)'}
                    <span className="mt-1 flex gap-1.5">
                      <input data-testid="ai-key" type={showAiKey ? 'text' : 'password'} value={aiKey} onChange={(e) => setAiKey(e.target.value)} autoComplete="off" placeholder={preset.needsKey ? '' : 'Not required'} className="flex-1 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white" />
                      <button type="button" onClick={() => setShowAiKey(v => !v)} className="px-2 rounded-xl border border-slate-700 text-slate-300">{showAiKey ? 'Hide' : 'Show'}</button>
                    </span>
                  </label>
                  <div className="flex gap-1.5">
                    <button type="button" onClick={() => saveAiKey(aiKey)} className="px-3 py-1.5 rounded-lg bg-purple-500 text-white font-semibold">Save key</button>
                    <button data-testid="ai-clear-key" type="button" onClick={() => saveAiKey('')} className="px-3 py-1.5 rounded-lg border border-slate-600 text-slate-200">Clear key</button>
                  </div>
                  <p className="text-slate-500">Keys stay on this computer. The desktop app uses the OS keychain when it can. A browser keeps the key in local storage. Keys are never written to the log.</p>
                  <p className="text-slate-500">{window.SnapPartDesktop && window.SnapPartDesktop.isTauri() ? 'Requests go out through the desktop app, so browser blocks do not apply.' : 'This browser calls the provider directly. Some providers block that. The desktop app does not have the same limit.'} {aiKeyStore === 'keychain' ? 'This key is in the OS keychain.' : aiKeyStore === 'local' ? 'This key is in local storage.' : ''}</p>
                  <label className="block text-slate-400">Model
                    <input data-testid="ai-model" list="ai-model-list" value={currentModel()} onChange={(e) => { const value = e.target.value; setSelectedModel(value); setAiSettings(prev => ({ ...prev, models: { ...prev.models, [preset.id]: value } })); }} className="mt-1 w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white" />
                    <datalist id="ai-model-list">{aiModelChoices.map(name => <option key={name} value={name} />)}</datalist>
                  </label>
                  <label className="block text-slate-400">Request timeout (seconds, 30 to 3600)
                    <input data-testid="ai-timeout" type="number" min="30" max="3600" step="30" value={aiSettings.timeoutSec == null ? 600 : aiSettings.timeoutSec} onChange={(e) => { const v = e.target.value; setAiSettings(prev => ({ ...prev, timeoutSec: v === '' ? '' : Number(v) })); }} className="mt-1 w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white" />
                    <span className="block mt-1 text-slate-500">How long to wait for an answer. Large models on a CPU can need several minutes. Currently {aiTimeoutSec} s.</span>
                  </label>
                  <div className="flex gap-1.5">
                    <button data-testid="ai-refresh-models" type="button" onClick={connectOllama} className="px-3 py-1.5 rounded-lg border border-purple-400 text-purple-100">Refresh models</button>
                    <button data-testid="ai-test" type="button" onClick={connectOllama} className="px-3 py-1.5 rounded-lg bg-purple-500 text-white font-semibold">Test connection</button>
                    <button type="button" onClick={() => aiImageInputRef.current && aiImageInputRef.current.click()} className="px-3 py-1.5 rounded-lg border border-slate-600 text-slate-200">Attach image</button>
                  </div>
                  {aiImage && <p className="text-slate-300">Image attached: {aiImage.name} <button type="button" className="underline" onClick={() => setAiImage(null)}>Remove</button></p>}
                  <p data-testid="ai-test-result" className="text-slate-200 min-h-[1.25rem]">{aiSettingsMsg}</p>
                </div>
              </div>
            )}

            {/* EXPORT & BED CHECK MODAL */}
            {showExportModal && (
              <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
                <div className="w-full max-w-md glass-panel border border-slate-700 rounded-2xl p-5 shadow-2xl space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-base font-bold text-white">Print-Ready Export & Bed Check</h3>
                    <button data-testid="close-export" onClick={() => setShowExportModal(false)} className="w-8 h-8 rounded-lg hover:bg-slate-800 text-slate-300 hover:text-white text-sm">✕</button>
                  </div>

                  <div>
                    <label className="text-xs text-slate-400 block mb-1">Target 3D Printer Bed Size</label>
                    <select value={bedKey} onChange={e => setBedKey(e.target.value)} className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white">
                      {Object.entries(PRINTER_BEDS).map(([k, v]) => (
                        <option key={k} value={k}>{v.name} — {v.w}×{v.d}×{v.h} mm</option>
                      ))}
                    </select>
                  </div>

                  <div className={`p-3 rounded-xl border text-xs ${oversizedParts.length === 0 ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-200' : 'bg-amber-500/15 border-amber-500/50 text-amber-200'}`}>
                    {oversizedParts.length === 0
                      ? `✓ All ${parts.length} part(s) fit cleanly inside the ${bed.name} build volume with Any-Printer Safe tolerances.`
                      : `⚠ ${oversizedParts[0].name} exceeds bed limits. Use Cut / Split to divide it.`}
                  </div>

                  <p className="text-[11px] text-slate-400">Files are millimeters, Z up, and include holes, pockets, shells, and edge breaks in the mesh.</p>
                  <div className="grid grid-cols-2 gap-2.5 pt-1">
                    <button data-testid="export-3mf" onClick={download3MF} className="py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-xs">
                      Export Plate .3MF
                    </button>
                    <button data-testid="export-stl" onClick={downloadSTL} className="py-2.5 rounded-xl border border-slate-600 hover:border-sky-400 bg-slate-900 text-white font-semibold text-xs">
                      Download .STL
                    </button>
                  </div>
                </div>
              </div>
            )}

            {dropActive && (
              <div data-testid="drop-overlay" className="fixed inset-0 z-[60] pointer-events-none flex items-center justify-center bg-sky-500/10 border-4 border-dashed border-sky-400/70">
                <div className="px-5 py-3 rounded-2xl bg-slate-900/95 border border-sky-400 text-sky-100 text-sm font-semibold shadow-2xl">
                  Drop an STL, 3MF or OBJ file to import it
                </div>
              </div>
            )}

            {/* TOAST NOTIFICATION */}
            {toastMsg && (
              <div className="fixed bottom-24 right-6 z-50 pointer-events-none">
                <div className="bg-slate-900 border border-sky-500/50 text-slate-100 px-4 py-2 rounded-xl shadow-2xl flex items-center gap-2 text-xs font-medium">
                  <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
                  <span>{toastMsg}</span>
                </div>
              </div>
            )}
          </main>
          <footer data-testid="timeline" data-stamp={historyTick} className="h-16 shrink-0 border-t border-slate-800 bg-slate-950 flex items-center gap-2 px-3 z-30">
            <div className="shrink-0 w-28">
              <div className="text-[10px] uppercase tracking-wider text-slate-500">History</div>
              <div data-testid="timeline-label" className="text-xs text-slate-200 truncate">{historyRef.current[cursorRef.current] ? historyRef.current[cursorRef.current].label : ''}</div>
            </div>
            <input
              data-testid="timeline-scrub"
              type="range"
              min={0}
              max={Math.max(0, historyRef.current.length - 1)}
              value={cursorRef.current}
              onChange={(e) => scrubHistory(Number(e.target.value))}
              className="w-24 shrink-0 accent-sky-400"
            />
            <div className="flex-1 flex items-stretch gap-1 overflow-x-auto py-1">
              {historyRef.current.map((step, index) => (
                <button
                  key={step.id}
                  data-testid={'timeline-step-' + index}
                  onClick={() => scrubHistory(index)}
                  className={`shrink-0 px-2 py-1 rounded-lg border text-left min-w-[4.5rem] ${index === cursorRef.current ? 'border-sky-400 bg-sky-500/20 text-sky-100' : index > cursorRef.current ? 'border-slate-800 text-slate-600' : 'border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-600'}`}
                >
                  <div className="text-sm leading-none">{step.icon}</div>
                  <div className="text-[10px] truncate max-w-[7rem]">{step.label}</div>
                </button>
              ))}
            </div>
            <label className="shrink-0 text-[10px] text-slate-400 flex items-center gap-1">
              Limit
              <input
                data-testid="history-limit"
                type="number"
                min={10}
                max={300}
                value={historyLimit}
                onChange={(e) => setHistoryLimit(Math.max(10, Math.min(300, Number(e.target.value) || 80)))}
                className="w-14 bg-slate-900 border border-slate-700 rounded px-1 py-0.5 text-xs text-slate-200"
              />
            </label>
          </footer>
          {cheatOpen && (
            <div data-testid="cheat-sheet" className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-6" onClick={() => setCheatOpen(false)}>
              <div className="bg-slate-900 border border-slate-700 rounded-2xl p-5 max-w-xl w-full max-h-[80vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
                <div className="flex items-center justify-between mb-3">
                  <h2 className="text-lg font-semibold text-white">Keyboard shortcuts</h2>
                  <button onClick={() => setCheatOpen(false)} className="text-slate-400 hover:text-white">Esc</button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-xs">
                  {SHORTCUT_ACTIONS.map((action) => (
                    <div key={action.id} className="flex items-center justify-between gap-2 py-1 border-b border-slate-800">
                      <span className="text-slate-300">{action.label}</span>
                      <span className="font-mono text-sky-300">{(shortcutMap[action.id] || []).join(' / ') || 'none'}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
          {shortcutsOpen && (
            <div data-testid="shortcut-settings" className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-6">
              <div className="bg-slate-900 border border-slate-700 rounded-2xl p-5 max-w-2xl w-full max-h-[80vh] overflow-y-auto">
                <div className="flex items-center justify-between mb-1">
                  <h2 className="text-lg font-semibold text-white">Settings</h2>
                  <button data-testid="close-shortcuts" type="button" onClick={() => { setShortcutsOpen(false); setCaptureId(null); setShortcutConflict(null); }} className="w-8 h-8 rounded-lg hover:bg-slate-800 text-slate-300 hover:text-white text-sm">✕</button>
                </div>
                <p className="text-xs text-slate-400 mb-3">Keyboard shortcuts. Click an action, then press the new key combination. Shortcuts stay on this computer and do not run while typing in a field.</p>
                {shortcutConflict && (
                  <div data-testid="shortcut-conflict" className="mb-3 rounded-xl border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-xs text-amber-100 flex items-center justify-between gap-2">
                    <span>{shortcutConflict.combo} is already used by {shortcutConflict.ownerLabel}.</span>
                    <span className="flex gap-2">
                      <button data-testid="shortcut-replace" onClick={replaceShortcut} className="px-2 py-1 rounded bg-amber-400 text-slate-950 font-semibold">Replace</button>
                      <button onClick={() => setShortcutConflict(null)} className="px-2 py-1 rounded border border-slate-600">Cancel</button>
                    </span>
                  </div>
                )}
                <div className="space-y-1">
                  {SHORTCUT_ACTIONS.map((action) => (
                    <button
                      key={action.id}
                      data-testid={'bind-' + action.id}
                      onClick={() => { setCaptureId(action.id); setShortcutConflict(null); }}
                      className={`w-full flex items-center justify-between gap-3 px-3 py-2 rounded-lg border text-left text-xs ${captureId === action.id ? 'border-sky-400 bg-sky-500/15' : 'border-slate-800 hover:border-slate-600'}`}
                    >
                      <span className="text-slate-200">{action.label}</span>
                      <span className="font-mono text-sky-300">{captureId === action.id ? 'Press a key…' : ((shortcutMap[action.id] || []).join(' / ') || 'Unbound')}</span>
                    </button>
                  ))}
                </div>
                <div className="mt-4 flex items-center justify-between">
                  <button
                    data-testid="shortcut-reset"
                    onClick={() => { persistShortcuts(defaultShortcutMap()); setCaptureId(null); setShortcutConflict(null); showToast('Restored the default shortcuts'); }}
                    className="px-3 py-2 rounded-lg border border-slate-600 text-xs text-slate-200"
                  >
                    Reset to defaults
                  </button>
                  <span data-testid="shortcut-capture" className="text-xs text-slate-400">{captureId ? 'Listening for ' + (SHORTCUT_ACTIONS.find((action) => action.id === captureId) || {}).label : ''}</span>
                </div>
              </div>
            </div>
          )}
        </div>
      );
    }

    const root = ReactDOM.createRoot(document.getElementById('root'));
    root.render(<SnapBuildApp />);
    if (window.SnapPartBoot) window.SnapPartBoot.watch();
  