import fs from 'fs';
import path from 'path';
import { deflateSync } from 'zlib';
import { fileURLToPath } from 'url';
import { readPng } from '../../tests/check-screenshot.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

// Minimal PNG writer so a crop of each render can be printed into the CI log.
// The artifact download host is not reachable from every machine, but job logs are.
function crc32(buf) {
  let c;
  let crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePng(width, height, rgb) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 3 + 1)] = 0;
    rgb.copy(raw, y * (width * 3 + 1) + 1, y * width * 3, (y + 1) * width * 3);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

// Stripes are high-frequency luma changes inside a flat-coloured face. Measure the
// mean absolute difference between each pixel and the average of its neighbours,
// counting only pixels that are part-coloured (bright), so edges against the dark
// background do not dominate.
function stripeScore(png, box) {
  const { width, pixels } = png;
  let sum = 0;
  let n = 0;
  const luma = (x, y) => {
    const i = (y * width + x) * 3;
    return 0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2];
  };
  for (let y = box.y + 1; y < box.y + box.h - 1; y++) {
    for (let x = box.x + 1; x < box.x + box.w - 1; x++) {
      const c = luma(x, y);
      if (c < 60) continue;
      const around = (luma(x - 1, y) + luma(x + 1, y) + luma(x, y - 1) + luma(x, y + 1)) / 4;
      if (Math.abs(around - c) > 40) continue; // a real silhouette edge, not a stripe
      sum += Math.abs(c - around);
      n += 1;
    }
  }
  return { score: n ? sum / n : 0, samples: n };
}

describe('SnapPart 3D face striping', () => {
  it('renders one merged part cleanly with and without shadows', async () => {
    const dir = path.join(root, 'e2e', 'shots', 'stripes');
    fs.mkdirSync(dir, { recursive: true });
    try { await browser.setWindowRect(0, 0, 2560, 1440); } catch (err) { /* may be clamped */ }
    await browser.waitUntil(() => browser.execute(() => !!(window.SnapPartApp && window.SnapPartApp.ready && window.SnapPartApp.ready())), { timeout: 60000 });

    const gpu = await browser.execute(() => window.SnapPartApp.gpuInfo());
    console.log('STRIPE-GPU ' + JSON.stringify(gpu));

    async function scene(lift) {
      await browser.execute(() => window.SnapPartApp.clearParts());
      await browser.pause(300);
      await browser.execute((y) => window.SnapPartApp.seedParts([
        { name: 'A', shape: 'box', w: 40, d: 30, h: 20, x: -10, z: 0, y },
        { name: 'B', shape: 'box', w: 30, d: 40, h: 14, x: 12, z: 6, y },
      ]), lift);
      await browser.execute(() => window.SnapPartApp.combineSelected());
      await browser.waitUntil(() => browser.execute(() => window.SnapPartApp.getParts().some((p) => p.name === 'Merged Solid')), { timeout: 20000 });
      await browser.execute(() => window.SnapPartApp.selectNone());
      await browser.pause(500);
    }

    async function measure(name) {
      await browser.pause(400);
      const file = path.join(dir, name + '.png');
      await browser.saveScreenshot(file);
      const png = readPng(file);
      const point = await browser.execute(() => window.SnapPartApp.screenPoint(0));
      const viewport = await $('[data-testid="viewport"]');
      const loc = await viewport.getLocation();
      const ratio = png.width / (await browser.execute(() => window.innerWidth));
      const cx = Math.round((loc.x + point.x) * ratio);
      const cy = Math.round((loc.y + point.y) * ratio);
      const w = 360;
      const h = 280;
      const box = { x: Math.max(0, cx - w / 2), y: Math.max(0, cy - h / 2), w, h };
      const stats = stripeScore(png, box);
      const crop = Buffer.alloc(box.w * box.h * 3);
      for (let y = 0; y < box.h; y++) {
        png.pixels.copy(crop, y * box.w * 3, ((box.y + y) * png.width + box.x) * 3, ((box.y + y) * png.width + box.x + box.w) * 3);
      }
      const b64 = encodePng(box.w, box.h, crop).toString('base64');
      console.log('STRIPE-RESULT ' + name + ' score=' + stats.score.toFixed(3) + ' samples=' + stats.samples);
      for (let i = 0, part = 0; i < b64.length; i += 50000, part++) {
        console.log('STRIPE-PNG ' + name + ' ' + part + ' ' + b64.slice(i, i + 50000));
      }
      return stats;
    }

    await scene(0);
    const results = {};
    results.shadowsOn = await measure('1-shadows-on');
    await browser.execute(() => window.SnapPartApp.renderDebug({ shadows: false }));
    results.shadowsOff = await measure('2-shadows-off');
    await browser.execute(() => window.SnapPartApp.renderDebug({ shadows: true, bias: 0, normalBias: 0 }));
    results.noBias = await measure('3-shadows-no-bias');
    await browser.execute(() => window.SnapPartApp.renderDebug({ shadows: true, bias: -0.0005, normalBias: 0.5, shadowType: 'basic' }));
    results.basicShadow = await measure('4-basic-shadow-map');
    await browser.execute(() => window.SnapPartApp.renderDebug({ shadows: true, shadowType: 'pcfsoft', polygonOffset: true }));
    results.polygonOffset = await measure('5-polygon-offset');
    await browser.execute(() => window.SnapPartApp.renderDebug({ shadows: true, polygonOffset: false }));
    await scene(8);
    await browser.execute(() => window.SnapPartApp.renderDebug({ shadows: true }));
    results.lifted = await measure('6-lifted-off-plate-shadows-on');
    await browser.execute(() => window.SnapPartApp.renderDebug({ shadows: false }));
    results.liftedOff = await measure('7-lifted-off-plate-shadows-off');
    console.log('STRIPE-SUMMARY ' + JSON.stringify(Object.fromEntries(Object.entries(results).map(([k, v]) => [k, +v.score.toFixed(3)]))));
  });
});
