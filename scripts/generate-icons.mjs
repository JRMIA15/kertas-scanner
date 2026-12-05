import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const iconsDir = path.resolve(__dirname, '..', 'public', 'icons');
fs.mkdirSync(iconsDir, { recursive: true });

// Pure Node PNG encoder (RGBA -> zlib deflate -> PNG chunks)
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter none
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }
  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function fillRect(buf, size, x0, y0, w, h, color) {
  const xEnd = Math.min(size, Math.round(x0 + w));
  const yEnd = Math.min(size, Math.round(y0 + h));
  const xStart = Math.max(0, Math.round(x0));
  const yStart = Math.max(0, Math.round(y0));
  for (let y = yStart; y < yEnd; y++) {
    for (let x = xStart; x < xEnd; x++) {
      const idx = (y * size + x) * 4;
      buf[idx] = color[0];
      buf[idx + 1] = color[1];
      buf[idx + 2] = color[2];
      buf[idx + 3] = color[3];
    }
  }
}

function renderKertasIcon(size, maskable = false) {
  const rgba = Buffer.alloc(size * size * 4);
  const bg = [247, 244, 238, 255]; // #F7F4EE Paper
  const sheet = [255, 255, 255, 255]; // #FFFFFF
  const ink = [24, 22, 20, 255]; // #181614 Ink
  const stamp = [194, 59, 34, 255]; // #C23B22 Stamp Red
  const border = [221, 214, 202, 255]; // #DDD6CA

  // Fill background
  fillRect(rgba, size, 0, 0, size, size, bg);

  const pad = maskable ? size * 0.2 : size * 0.14;
  const box = size - pad * 2;
  const stroke = Math.max(3, Math.round(box * 0.08));
  const arm = Math.round(box * 0.24);

  // Paper sheet inside registration brackets
  const sheetPad = Math.round(box * 0.15);
  const sx = pad + sheetPad;
  const sy = pad + sheetPad * 0.7;
  const sw = box - sheetPad * 2;
  const sh = box - sheetPad * 1.4;
  fillRect(rgba, size, sx - 2, sy - 2, sw + 4, sh + 4, border);
  fillRect(rgba, size, sx, sy, sw, sh, sheet);

  // Clean document lines on sheet
  const lineX = sx + sw * 0.18;
  const lineW = sw * 0.64;
  const lineH = Math.max(2, Math.round(size * 0.025));
  fillRect(rgba, size, lineX, sy + sh * 0.28, lineW * 0.55, lineH, ink);
  fillRect(rgba, size, lineX, sy + sh * 0.44, lineW, lineH, ink);
  fillRect(rgba, size, lineX, sy + sh * 0.58, lineW * 0.85, lineH, ink);

  // Vermilion scan beam bar across document
  const beamH = Math.max(3, Math.round(size * 0.036));
  fillRect(rgba, size, sx - stroke * 0.5, sy + sh * 0.74, sw + stroke, beamH, stamp);

  // 4 Registration Corner Brackets (┌ ┐ └ ┘)
  // Top-left (ink)
  fillRect(rgba, size, pad, pad, arm, stroke, ink);
  fillRect(rgba, size, pad, pad, stroke, arm, ink);
  // Top-right (ink)
  fillRect(rgba, size, pad + box - arm, pad, arm, stroke, ink);
  fillRect(rgba, size, pad + box - stroke, pad, stroke, arm, ink);
  // Bottom-left (ink)
  fillRect(rgba, size, pad, pad + box - stroke, arm, stroke, ink);
  fillRect(rgba, size, pad, pad + box - arm, stroke, arm, ink);
  // Bottom-right (stamp red accent)
  fillRect(rgba, size, pad + box - arm, pad + box - stroke, arm, stroke, stamp);
  fillRect(rgba, size, pad + box - stroke, pad + box - arm, stroke, arm, stamp);

  return encodePng(size, size, rgba);
}

const targets = [
  { file: 'apple-touch-icon-180.png', size: 180, maskable: false },
  { file: 'icon-192.png', size: 192, maskable: false },
  { file: 'icon-512.png', size: 512, maskable: false },
  { file: 'icon-maskable-512.png', size: 512, maskable: true },
];

for (const t of targets) {
  const png = renderKertasIcon(t.size, t.maskable);
  fs.writeFileSync(path.join(iconsDir, t.file), png);
  console.log(`[generate-icons] Wrote ${t.file} (${t.size}x${t.size})`);
}
