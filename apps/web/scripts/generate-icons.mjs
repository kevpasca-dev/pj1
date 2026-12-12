/* eslint-disable no-console -- skrip CLI */
/**
 * Membuat ikon PWA (T-12.08) tanpa dependensi: PNG ditulis langsung dengan zlib bawaan Node.
 * Motif: bingkai pindai + tanda centang (absen wajah) di atas warna utama tema.
 *   node scripts/generate-icons.mjs   → public/icons/*.png + public/icons/icon.svg
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');
// --primary di packages/ui/src/theme.css: oklch(0.45 0.13 255) ≈ #1f5a9e.
const BG = [0x1f, 0x5a, 0x9e];
const FG = [0xff, 0xff, 0xff];

// Bentuk dalam koordinat satuan (0..1), dipakai bersama oleh PNG dan SVG.
const STROKE = 0.06;
const BRACKETS = [
  // [x1, y1, x2, y2]: dua ruas per sudut
  [0.28, 0.36, 0.28, 0.28],
  [0.28, 0.28, 0.36, 0.28],
  [0.64, 0.28, 0.72, 0.28],
  [0.72, 0.28, 0.72, 0.36],
  [0.72, 0.64, 0.72, 0.72],
  [0.72, 0.72, 0.64, 0.72],
  [0.36, 0.72, 0.28, 0.72],
  [0.28, 0.72, 0.28, 0.64],
];
const CHECK = [
  [0.38, 0.51, 0.46, 0.59],
  [0.46, 0.59, 0.63, 0.42],
];

function segDist(px, py, [x1, y1, x2, y2]) {
  const dx = x2 - x1,
    dy = y2 - y1;
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function roundRectDist(px, py, radius) {
  const qx = Math.abs(px - 0.5) - (0.5 - radius);
  const qy = Math.abs(py - 0.5) - (0.5 - radius);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
}

/** scale < 1 mengecilkan motif (ikon maskable: isi harus di zona aman 80%). */
function render(size, { radius, scale }) {
  const SS = 4; // supersampling 4×4 untuk anti-alias
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      let bgCov = 0,
        fgCov = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const u = (x + (sx + 0.5) / SS) / size;
          const v = (y + (sy + 0.5) / SS) / size;
          if (roundRectDist(u, v, radius) > 0) continue;
          bgCov++;
          const mu = 0.5 + (u - 0.5) / scale,
            mv = 0.5 + (v - 0.5) / scale;
          const d = Math.min(...[...BRACKETS, ...CHECK].map((s) => segDist(mu, mv, s)));
          if (d <= STROKE / 2) fgCov++;
        }
      }
      const n = SS * SS,
        a = bgCov / n,
        f = bgCov ? fgCov / bgCov : 0;
      const o = y * (size * 4 + 1) + 1 + x * 4;
      for (let c = 0; c < 3; c++) raw[o + c] = Math.round(BG[c] * (1 - f) + FG[c] * f);
      raw[o + 3] = Math.round(a * 255);
    }
  }
  return png(size, raw);
}

const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc32 = (buf) => {
  let c = -1;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function png(size, raw) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 6, 0, 0, 0], 8); // 8-bit RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function svg() {
  const hex = `#${BG.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
  const p = (n) => +(n * 512).toFixed(2);
  const lines = [...BRACKETS, ...CHECK]
    .map(([x1, y1, x2, y2]) => `<line x1="${p(x1)}" y1="${p(y1)}" x2="${p(x2)}" y2="${p(y2)}"/>`)
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="${p(0.22)}" fill="${hex}"/><g stroke="#fff" stroke-width="${p(STROKE)}" stroke-linecap="round" stroke-linejoin="round">${lines}</g></svg>\n`;
}

mkdirSync(OUT, { recursive: true });
const files = {
  'icon-192.png': render(192, { radius: 0.22, scale: 1 }),
  'icon-512.png': render(512, { radius: 0.22, scale: 1 }),
  'maskable-512.png': render(512, { radius: 0, scale: 0.8 }),
  'apple-touch-icon.png': render(180, { radius: 0, scale: 0.9 }),
  'icon.svg': svg(),
};
for (const [name, data] of Object.entries(files)) {
  writeFileSync(join(OUT, name), data);
  console.log(`public/icons/${name} (${data.length} B)`);
}
