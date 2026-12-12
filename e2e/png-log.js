import { deflateSync } from 'zlib';
import { readPng } from '../tests/check-screenshot.mjs';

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


// Print a half-size copy of a screenshot into the job log. Artifact downloads are
// not reachable from every machine, but job logs are.
export function logScreenshot(name, file) {
  const png = readPng(file);
  const w = Math.floor(png.width / 2);
  const h = Math.floor(png.height / 2);
  const out = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 3; c++) {
        let sum = 0;
        for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) sum += png.pixels[((y * 2 + dy) * png.width + (x * 2 + dx)) * 3 + c];
        out[(y * w + x) * 3 + c] = sum >> 2;
      }
    }
  }
  const b64 = encodePng(w, h, out).toString('base64');
  for (let i = 0, part = 0; i < b64.length; i += 50000, part++) console.log('SHOT-PNG ' + name + ' ' + part + ' ' + b64.slice(i, i + 50000));
}
