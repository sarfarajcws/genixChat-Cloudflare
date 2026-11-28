#!/usr/bin/env node
/**
 * Generates the PWA icons (PNG) from the Genix logo geometry, with no dependencies.
 *   node scripts/generate-icons.mjs
 * Output: public/icons/{icon-192.png, icon-512.png, icon-maskable-512.png, apple-touch-icon.png}
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const outDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../public/icons");
mkdirSync(outDir, { recursive: true });

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const BG = hex("#0B0F14");
const TILE = hex("#18212B");
const ACCENT = hex("#38BDF8");
const PRIMARY = hex("#2563EB");

// ---- logo geometry (32×32 design grid, same as favicon.svg) ----
const seg = (x1, y1, x2, y2) => ({ kind: "seg", x1, y1, x2, y2 });
const arc = (cx, cy, r, a0, a1) => ({ kind: "arc", cx, cy, r, a0, a1 });
const DEG = Math.PI / 180;
const OUTLINE = [
  seg(12.5, 8, 19.5, 8),
  arc(19.5, 11.5, 3.5, -90 * DEG, 0),
  seg(23, 11.5, 23, 16.5),
  arc(19.5, 16.5, 3.5, 0, 90 * DEG),
  seg(19.5, 20, 15, 20),
  seg(15, 20, 10.8, 23.4),
  seg(10.8, 23.4, 9, 22.6),
  seg(9, 22.6, 9, 11.5),
  arc(12.5, 11.5, 3.5, 180 * DEG, 270 * DEG),
];
const DOTS = [
  [13, 14],
  [16, 14],
  [19, 14],
];

function distToSeg(px, py, { x1, y1, x2, y2 }) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function distToArc(px, py, { cx, cy, r, a0, a1 }) {
  let a = Math.atan2(py - cy, px - cx);
  const norm = (x) => ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const span = norm(a1 - a0);
  if (norm(a - a0) <= span) return Math.abs(Math.hypot(px - cx, py - cy) - r);
  const e0 = [cx + r * Math.cos(a0), cy + r * Math.sin(a0)];
  const e1 = [cx + r * Math.cos(a1), cy + r * Math.sin(a1)];
  a = null;
  return Math.min(Math.hypot(px - e0[0], py - e0[1]), Math.hypot(px - e1[0], py - e1[1]));
}

const inRoundRect = (x, y, x0, y0, x1, y1, r) => {
  const cx = Math.max(x0 + r, Math.min(x1 - r, x));
  const cy = Math.max(y0 + r, Math.min(y1 - r, y));
  return Math.hypot(x - cx, y - cy) <= r && x >= x0 && x <= x1 && y >= y0 && y <= y1;
};

/** Color of a point in logo space (null = transparent). */
function logoColor(u, v, { tile }) {
  if (DOTS.some(([x, y]) => Math.hypot(u - x, v - y) <= 1.4)) return PRIMARY;
  const d = Math.min(...OUTLINE.map((s) => (s.kind === "seg" ? distToSeg(u, v, s) : distToArc(u, v, s))));
  if (d <= 1) return ACCENT;
  if (tile && inRoundRect(u, v, 0, 0, 32, 32, 9)) return TILE;
  return null;
}

/**
 * @param size   output pixels
 * @param opts.fill   full-bleed background color (maskable / apple) or null (transparent corners)
 * @param opts.scale  logo size relative to the canvas (maskable icons keep a safe zone)
 */
function render(size, { fill = null, scale = 1, tile = true } = {}) {
  const SS = 4; // supersampling
  const px = Buffer.alloc(size * size * 4);
  const logoPx = size * scale;
  const offset = (size - logoPx) / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const fx = x + (sx + 0.5) / SS;
          const fy = y + (sy + 0.5) / SS;
          const u = ((fx - offset) / logoPx) * 32;
          const v = ((fy - offset) / logoPx) * 32;
          const c = u >= 0 && u <= 32 && v >= 0 && v <= 32 ? logoColor(u, v, { tile }) : null;
          const col = c ?? fill;
          if (col) {
            r += col[0];
            g += col[1];
            b += col[2];
            a += 255;
          }
        }
      }
      const n = SS * SS;
      const i = (y * size + x) * 4;
      const alpha = a / n;
      px[i] = alpha ? Math.round((r / n) * (255 / alpha)) : 0;
      px[i + 1] = alpha ? Math.round((g / n) * (255 / alpha)) : 0;
      px[i + 2] = alpha ? Math.round((b / n) * (255 / alpha)) : 0;
      px[i + 3] = Math.round(alpha);
    }
  }
  return encodePng(size, size, px);
}

// ---- minimal PNG encoder ----
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

function encodePng(width, height, rgba) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6; // RGBA
  const rows = [];
  for (let y = 0; y < height; y++) rows.push(Buffer.from([0]), rgba.subarray(y * width * 4, (y + 1) * width * 4));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(Buffer.concat(rows), { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const outputs = {
  "icon-192.png": render(192),
  "icon-512.png": render(512),
  // Maskable: full-bleed background, logo inside the 80% safe zone.
  "icon-maskable-512.png": render(512, { fill: BG, scale: 0.72, tile: false }),
  // iOS applies its own corner mask; use an opaque background.
  "apple-touch-icon.png": render(180, { fill: BG, scale: 0.86 }),
};
for (const [name, png] of Object.entries(outputs)) {
  writeFileSync(path.join(outDir, name), png);
  console.log(`wrote public/icons/${name} (${png.length} bytes)`);
}
