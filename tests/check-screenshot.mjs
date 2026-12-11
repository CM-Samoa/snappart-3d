import { readFileSync } from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import { inflateSync } from 'zlib';

export function readPng(file) {
  const buf = readFileSync(file);
  if (buf.toString('ascii', 1, 4) !== 'PNG') throw new Error('Not a PNG: ' + file);
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idat = [];
  while (offset + 8 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const data = buf.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }
  if (bitDepth !== 8 || interlace !== 0 || (colorType !== 2 && colorType !== 6)) {
    throw new Error('Unsupported PNG ' + width + 'x' + height + ' depth ' + bitDepth + ' type ' + colorType);
  }
  const channels = colorType === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const pixels = Buffer.alloc(width * height * 3);
  let src = 0;
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[src++];
    const row = Buffer.from(raw.subarray(src, src + stride));
    src += stride;
    for (let i = 0; i < stride; i++) {
      const left = i >= channels ? row[i - channels] : 0;
      const up = prev[i];
      const ul = i >= channels ? prev[i - channels] : 0;
      if (filter === 1) row[i] = (row[i] + left) & 255;
      else if (filter === 2) row[i] = (row[i] + up) & 255;
      else if (filter === 3) row[i] = (row[i] + ((left + up) >> 1)) & 255;
      else if (filter === 4) {
        const paeth = left + up - ul;
        const pa = Math.abs(paeth - left);
        const pb = Math.abs(paeth - up);
        const pc = Math.abs(paeth - ul);
        const pred = pa <= pb && pa <= pc ? left : pb <= pc ? up : ul;
        row[i] = (row[i] + pred) & 255;
      } else if (filter !== 0) {
        throw new Error('Bad PNG filter ' + filter);
      }
    }
    prev = row;
    for (let x = 0; x < width; x++) {
      const s = x * channels;
      const d = (y * width + x) * 3;
      pixels[d] = row[s];
      pixels[d + 1] = row[s + 1];
      pixels[d + 2] = row[s + 2];
    }
  }
  return { width, height, pixels };
}

export function assess(file, options = {}) {
  const cropTop = options.cropTop || 0;
  const { width, height, pixels } = readPng(file);
  const y0 = Math.min(Math.max(cropTop, 0), height - 1);
  const x0 = Math.min(4, width - 1);
  const x1 = Math.max(x0 + 1, width - 4);
  const y1 = Math.max(y0 + 1, height - 4);
  let total = 0;
  let light = 0;
  let different = 0;
  let cyan = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * width + x) * 3;
      const r = pixels[i];
      const g = pixels[i + 1];
      const b = pixels[i + 2];
      total++;
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (luma > 170) light++;
      const dist = Math.max(Math.abs(r - 8), Math.abs(g - 12), Math.abs(b - 20));
      if (dist > 36) different++;
      if (b > 90 && b > r + 25 && g > r + 10) cyan++;
    }
  }
  const lightFraction = total ? light / total : 0;
  const differentFraction = total ? different / total : 0;
  const cyanFraction = total ? cyan / total : 0;
  const ok = lightFraction >= 0.002 && differentFraction >= 0.03 && cyanFraction >= 0.004;
  return {
    ok,
    width,
    height,
    lightFraction,
    differentFraction,
    cyanFraction,
    reason: ok
      ? ''
      : 'The window content looks blank. light=' + lightFraction.toFixed(4) +
        ' different=' + differentFraction.toFixed(4) +
        ' cyan=' + cyanFraction.toFixed(4),
  };
}

const invoked = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (invoked) {
  const args = process.argv.slice(2);
  let cropTop = 0;
  const files = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--crop-top') cropTop = Number(args[++i] || 0);
    else files.push(args[i]);
  }
  const file = files[0];
  if (!file) {
    console.error('Usage: node tests/check-screenshot.mjs <image.png> [--crop-top 38]');
    process.exit(2);
  }
  const result = assess(file, { cropTop });
  console.log(JSON.stringify(result));
  if (!result.ok) {
    console.error(result.reason);
    process.exit(1);
  }
}
