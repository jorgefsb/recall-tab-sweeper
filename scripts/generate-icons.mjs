import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "public", "icons");

function crc32(buffer) {
  let crc = ~0;
  for (const byte of buffer) {
    crc ^= byte;
    for (let i = 0; i < 8; i += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return ~crc >>> 0;
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])));
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePng(size, paint) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y += 1) {
    const row = y * (size * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < size; x += 1) {
      const [r, g, b, a] = paint(x, y, size);
      const i = row + 1 + x * 4;
      raw[i] = r;
      raw[i + 1] = g;
      raw[i + 2] = b;
      raw[i + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return png;
}

function paintIcon(x, y, size) {
  const nx = (x + 0.5) / size;
  const ny = (y + 0.5) / size;
  const bg = [12, 16, 23, 255];
  const accent = [77, 141, 255, 255];
  const paper = [232, 238, 247, 255];
  const ok = [61, 207, 142, 255];

  const inRoundRect = (px, py, x0, y0, x1, y1, r) => {
    const cx = Math.min(Math.max(px, x0 + r), x1 - r);
    const cy = Math.min(Math.max(py, y0 + r), y1 - r);
    const dx = px < x0 + r || px > x1 - r ? px - cx : 0;
    const dy = py < y0 + r || py > y1 - r ? py - cy : 0;
    if (px < x0 || px > x1 || py < y0 || py > y1) return false;
    return dx * dx + dy * dy <= r * r;
  };

  if (!inRoundRect(nx, ny, 0.06, 0.06, 0.94, 0.94, 0.18)) return [0, 0, 0, 0];
  if (!inRoundRect(nx, ny, 0.08, 0.08, 0.92, 0.92, 0.16)) return accent;

  let pixel = bg;
  const tabs = [
    [0.18, 0.22, 0.62, 0.38],
    [0.22, 0.36, 0.7, 0.52],
    [0.26, 0.5, 0.78, 0.66],
  ];
  for (const [x0, y0, x1, y1] of tabs) {
    if (inRoundRect(nx, ny, x0, y0, x1, y1, 0.04)) pixel = paper;
  }
  const dx = nx - 0.72;
  const dy = ny - 0.72;
  if (dx * dx + dy * dy < 0.16 * 0.16) pixel = ok;
  if (dx * dx + dy * dy < 0.07 * 0.07) pixel = paper;
  return pixel;
}

mkdirSync(outDir, { recursive: true });
for (const size of [16, 32, 48, 128]) {
  const png = encodePng(size, paintIcon);
  const file = join(outDir, `icon${size}.png`);
  writeFileSync(file, png);
  const hash = createHash("sha256").update(png).digest("hex").slice(0, 8);
  console.log(`wrote ${file} (${png.length} bytes, ${hash})`);
}
