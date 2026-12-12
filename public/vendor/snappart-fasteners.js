/* Fastener data for the hole tool. One table, one source of truth. Copyright 2026 CM Polvado. Apache-2.0.
 *
 * Sources (millimetres unless a name ends in In):
 *   Metric thread pitch ............ ISO 261 (coarse and fine series)
 *   Clearance holes ................ ISO 273 (close, medium=normal, coarse=loose)
 *   Socket head cap screw .......... ISO 4762 (head diameter dk, head height k = nominal d)
 *   Countersunk socket screw ....... ISO 10642 (dk theoretical, 90 degree head). The standard starts at M3;
 *                                    M2 and M2.5 use 2.2 x d and are marked approx.
 *   Hex nut ........................ ISO 4032 (s across flats, m thickness)
 *   Square nut ..................... DIN 557 (M3 to M12). M2 and M2.5 reuse the hex size and are marked approx.
 *   Inch threads ................... ASME B1.1 (UNC and UNF, threads per inch), major diameters in inches
 *   Inch socket head cap screw ..... ASME B18.3 (head diameter A max, height H = nominal)
 *   Inch flat head socket screw .... ASME B18.3 table 2A, head diameter A max, 82 degree head
 *                                    (values from torqbolt.com's copy of the table)
 *   Inch clearance holes ........... ASME B18.2.8 (close, normal, loose)
 *   Inch hex nuts .................. ASME B18.2.2 and B18.6.3 nominal across flats and thickness
 */
(function (root) {
  const IN = 25.4;

  function metric(id, major, coarse, fine, close, normal, loose, dk, k, dkFlat, flatApprox, nutS, nutM, sqS, sqM, sqApprox) {
    return {
      id, system: 'metric', major, coarse, fine, close, normal, loose,
      tap: +(major - coarse).toFixed(3),
      headDia: dk, headHeight: k, flatDia: dkFlat, flatAngle: 90, flatApprox: !!flatApprox,
      nutAF: nutS, nutT: nutM, sqAF: sqS, sqT: sqM, sqApprox: !!sqApprox,
    };
  }

  function inch(id, majorIn, uncTpi, unfTpi, tapDrillIn, closeIn, normalIn, looseIn, headIn, flatIn, nutAFIn, nutTIn) {
    const major = +(majorIn * IN).toFixed(3);
    return {
      id, system: 'imperial', major,
      coarse: +(IN / uncTpi).toFixed(4), fine: +(IN / unfTpi).toFixed(4),
      uncTpi, unfTpi,
      close: +(closeIn * IN).toFixed(3), normal: +(normalIn * IN).toFixed(3), loose: +(looseIn * IN).toFixed(3),
      tap: +(tapDrillIn * IN).toFixed(3),
      headDia: +(headIn * IN).toFixed(3), headHeight: major,
      flatDia: +(flatIn * IN).toFixed(3), flatAngle: 82, flatApprox: false,
      nutAF: +(nutAFIn * IN).toFixed(3), nutT: +(nutTIn * IN).toFixed(3),
      sqAF: +(nutAFIn * IN).toFixed(3), sqT: +(nutTIn * IN).toFixed(3), sqApprox: true,
    };
  }

  const TABLE = [
    //     id      d     coarse fine  close normal loose  dk    k     dkFlat  approx  nutS nutM sqS  sqM  sqApprox
    metric('M2',   2,    0.4,   0.25, 2.2,  2.4,  2.6,   3.8,  2,    4.4,    true,   4,   1.6, 4,   1.6, true),
    metric('M2.5', 2.5,  0.45,  0.35, 2.7,  2.9,  3.1,   4.5,  2.5,  5.5,    true,   5,   2,   5,   2,   true),
    metric('M3',   3,    0.5,   0.35, 3.2,  3.4,  3.6,   5.5,  3,    6.72,   false,  5.5, 2.4, 5.5, 2.4),
    metric('M4',   4,    0.7,   0.5,  4.3,  4.5,  4.8,   7,    4,    8.96,   false,  7,   3.2, 7,   3.2),
    metric('M5',   5,    0.8,   0.5,  5.3,  5.5,  5.8,   8.5,  5,    11.2,   false,  8,   4.7, 8,   4),
    metric('M6',   6,    1,     0.75, 6.4,  6.6,  7,     10,   6,    13.44,  false,  10,  5.2, 10,  5),
    metric('M8',   8,    1.25,  1,    8.4,  9,    10,    13,   8,    17.92,  false,  13,  6.8, 13,  6.5),
    metric('M10',  10,   1.5,   1.25, 10.5, 11,   12,    16,   10,   22.4,   false,  16,  8.4, 17,  8),
    metric('M12',  12,   1.75,  1.5,  13,   13.5, 14.5,  18,   12,   26.88,  false,  18,  10.8, 19, 10),
    //   id     d in    UNC UNF  tap in  close  normal loose  head   flat  nutAF   nutT
    inch('#2',  0.086,  56, 64,  0.070,  0.089, 0.094, 0.099, 0.140, 0.197, 0.1875, 0.0625),
    inch('#4',  0.112,  40, 48,  0.089,  0.116, 0.120, 0.128, 0.183, 0.255, 0.25,   0.09375),
    inch('#6',  0.138,  32, 40,  0.1065, 0.144, 0.149, 0.157, 0.226, 0.307, 0.3125, 0.109375),
    inch('#8',  0.164,  32, 36,  0.136,  0.169, 0.177, 0.185, 0.270, 0.359, 0.34375, 0.125),
    inch('#10', 0.190,  24, 32,  0.1495, 0.195, 0.201, 0.213, 0.312, 0.411, 0.375,  0.125),
    inch('1/4', 0.25,   20, 28,  0.201,  0.257, 0.266, 0.281, 0.375, 0.531, 0.4375, 0.21875),
    inch('5/16', 0.3125, 18, 24, 0.257,  0.323, 0.332, 0.348, 0.469, 0.656, 0.5,    0.265625),
    inch('3/8', 0.375,  16, 24,  0.3125, 0.386, 0.397, 0.413, 0.562, 0.781, 0.5625, 0.328125),
    inch('1/2', 0.5,    13, 20,  0.4219, 0.515, 0.531, 0.547, 0.750, 0.938, 0.75,   0.4375),
  ];

  const BY_ID = {};
  TABLE.forEach((row) => { BY_ID[row.id] = row; });

  // The label shown in menus.
  function label(row) {
    return row.system === 'metric' ? 'Metric ' + row.id : 'SAE ' + (row.id.charAt(0) === '#' ? row.id : row.id + '"');
  }

  const SCREW_LENGTHS_MM = [4, 5, 6, 8, 10, 12, 14, 16, 18, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 80, 90, 100, 110, 120];
  const SCREW_LENGTHS_IN = [0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 2.75, 3, 3.5, 4];

  // Everything the hole tool needs for one fastener, one fit, one pitch series.
  function spec(id, fit, series) {
    const row = BY_ID[id];
    if (!row) return null;
    const pitch = series === 'fine' ? row.fine : row.coarse;
    const minor = +(row.major - 1.082532 * pitch).toFixed(3);
    const clearance = fit === 'close' || fit === 'loose' || fit === 'normal' ? row[fit] : row.normal;
    const hexAcross = row.nutAF / Math.cos(Math.PI / 6);
    return {
      id: row.id, system: row.system, major: row.major, pitch, minor, clearance, tapDrill: row.tap,
      diameter: fit === 'tap' ? row.tap : fit === 'thread' ? minor : clearance,
      headDia: row.headDia, headHeight: row.headHeight,
      flatDia: row.flatDia, flatAngle: row.flatAngle,
      nutAF: row.nutAF, nutT: row.nutT, nutCorners: hexAcross,
      sqAF: row.sqAF, sqT: row.sqT,
    };
  }

  // Sizes that print well need a little room around a nut or a head.
  function pocketSizes(row, clearance) {
    const c = clearance == null ? 0.2 : clearance;
    return {
      counterboreDia: +(row.headDia + 2 * c + 0.2).toFixed(2),
      counterboreDepth: +(row.headHeight + c).toFixed(2),
      countersinkDia: +(row.flatDia + 2 * c).toFixed(2),
      hexAF: +(row.nutAF + 2 * c).toFixed(2),
      squareAF: +(row.sqAF + 2 * c).toFixed(2),
      nutDepth: +(Math.max(row.nutT, row.sqT) + c).toFixed(2),
    };
  }

  // Which standard bolt length fits a part this thick. All lengths are in the part's own units, millimetres.
  function lengthHelper(opts) {
    const row = BY_ID[opts.id];
    const thickness = Number(opts.thickness) || 0;
    if (!row || thickness <= 0) return { text: '', length: null };
    const list = row.system === 'metric' ? SCREW_LENGTHS_MM : SCREW_LENGTHS_IN.map((v) => v * IN);
    const show = (mm) => (row.system === 'metric' ? (+mm.toFixed(0)) + ' mm' : (+(mm / IN).toFixed(3)) + ' in');
    const head = opts.head === 'counterbore' ? Number(opts.headDepth) || row.headHeight : opts.head === 'countersink' ? Number(opts.headDepth) || 0 : 0;
    const label = row.system === 'metric' ? row.id : row.id;
    const pick = (low, high) => {
      let found = null;
      list.forEach((mm) => { if (mm <= high + 0.01 && mm >= low - 0.01) found = mm; });
      return found;
    };
    if (opts.thread) {
      // The screw goes into the thread from the other part. Aim for 1.5 x d of engagement and never past the bottom.
      const depth = Math.min(thickness, Number(opts.threadDepth) || thickness);
      const engage = 1.5 * row.major;
      const usable = Math.max(0, depth);
      const best = pick(0, usable);
      const text = usable < engage
        ? 'Thread is ' + usable.toFixed(1) + ' mm deep. A ' + label + ' needs about ' + engage.toFixed(1) + ' mm of engagement, so make the part thicker or the thread deeper.'
        : 'Thread is ' + usable.toFixed(1) + ' mm deep. A ' + label + ' screw can go in up to ' + (best ? show(best) : 'its shortest standard length') + ' of thread (about ' + engage.toFixed(1) + ' mm needed).';
      return { text, length: best, engagement: engage };
    }
    // Clearance hole: the screw runs from the head to the end of the part, or into a nut sitting in a pocket.
    const grip = thickness - head;
    let low = 0;
    let high = grip;
    if (opts.nut && opts.nutSide === 'exit') {
      const pocket = Number(opts.nutDepth) || row.nutT;
      low = grip - pocket + row.nutT;
    } else if (opts.nut) {
      low = grip;
    }
    low = Math.max(0, low);
    const best = pick(low, high);
    let text;
    if (best) text = 'Part is ' + thickness.toFixed(1) + ' mm thick here. Use a ' + label + ' x ' + show(best) + ' screw' + (opts.nut ? ' (reaches through the nut)' : '') + '.';
    else if (grip <= 0) text = 'Part is only ' + thickness.toFixed(1) + ' mm thick here, less than the head recess.';
    else text = 'Part is ' + thickness.toFixed(1) + ' mm thick here. No standard ' + label + ' length fits between ' + low.toFixed(1) + ' and ' + high.toFixed(1) + ' mm.';
    return { text, length: best, grip, minLength: low };
  }

  // ISO 60 degree thread profile used for modelled threads. Returns the void radius at a point u (0 to 1) along one pitch
  // for an internal thread: major radius at the root (width P/8), minor radius at the crest (width P/4).
  function threadRadius(u, major, minor, pitch) {
    const R = major / 2;
    const r1 = minor / 2;
    let t = u - Math.round(u);
    t = Math.abs(t);
    const flatRoot = 1 / 16;
    const flatCrest = 3 / 8;
    if (t <= flatRoot) return R;
    if (t >= flatCrest) return r1;
    return R - (R - r1) * (t - flatRoot) / (flatCrest - flatRoot);
  }

  // Outside (bolt) threads for printing. A printed bolt has to fit a printed hole of the same nominal size, and the hole's
  // modelled thread is cut at the nominal profile with no clearance, so the bolt gives up room all the way round.
  // The numbers are the total (diametral) reduction of both the major and the minor diameter, in millimetres.
  const THREAD_FIT = { snug: 0.2, normal: 0.35, loose: 0.5 };

  // Dimensions of an outside thread for one standard size (or a custom diameter) and fit.
  //   nominal major ........ the table's major diameter, or the custom diameter
  //   pitch ................ the table's coarse or fine pitch, or an override
  //   minor (basic) ........ d - 1.22687 P, the ISO 262 external root diameter
  //   major / minor ........ the printed values: the nominal ones minus the fit allowance
  function externalThread(opts) {
    const fit = THREAD_FIT[opts.fit] != null ? opts.fit : 'normal';
    const row = opts.id && opts.id !== 'custom' ? BY_ID[opts.id] : null;
    let nominal = row ? row.major : Number(opts.diameter);
    if (!(nominal > 0)) nominal = 6;
    let pitch = Number(opts.pitch);
    if (!(pitch > 0)) {
      if (row) pitch = opts.series === 'fine' ? row.fine : row.coarse;
      else pitch = defaultPitchFor(nominal);
    }
    const allowance = THREAD_FIT[fit];
    const minorBasic = +(nominal - 1.22687 * pitch).toFixed(4);
    return {
      id: row ? row.id : 'custom', system: row ? row.system : 'metric', fit, allowance,
      nominalMajor: nominal, pitch, minorBasic,
      major: +(nominal - allowance).toFixed(4),
      minor: +(minorBasic - allowance).toFixed(4),
    };
  }

  // ISO coarse pitch of the nearest metric size, so a custom diameter starts with a sensible pitch.
  function defaultPitchFor(diameter) {
    let best = null;
    TABLE.forEach((row) => {
      if (row.system !== 'metric') return;
      if (!best || Math.abs(row.major - diameter) < Math.abs(best.major - diameter)) best = row;
    });
    if (diameter > 12) return +(Math.min(4, 1.75 + (diameter - 12) * 0.12)).toFixed(2);
    return best ? best.coarse : 1;
  }

  // Void radius of an internal thread with the clearance of this bolt removed: the outside thread radius at u.
  function boltRadius(u, thread) {
    return threadRadius(u, thread.major, thread.minor, thread.pitch);
  }

  root.SnapPartFasteners = {
    THREAD_FIT, externalThread, defaultPitchFor, boltRadius,
    TABLE, BY_ID, IN, SCREW_LENGTHS_MM, SCREW_LENGTHS_IN,
    label, spec, pocketSizes, lengthHelper, threadRadius,
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
