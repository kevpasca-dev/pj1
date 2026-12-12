import { writeFileSync } from 'node:fs';

/** PRNG deterministik (mulberry32), sama dengan generator gambar uji API. */
function seededRandom(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/**
 * Video Y4M untuk kamera palsu Chromium (`--use-file-for-fake-video-capture`): pola kotak-kotak
 * abu-abu + derau per frame. Ini BUKAN wajah; mesin `FACE_ENGINE=synthetic` menganggap gambar
 * berpola sebagai "wajah" sehingga alur kamera bisa diuji tanpa data biometrik.
 */
export function writeFakeVideo(
  path: string,
  { width = 480, height = 360, frames = 15, seed = 7 } = {},
) {
  const cell = 16;
  const cols = Math.ceil(width / cell);
  const pattern = seededRandom(seed);
  const cells = Array.from({ length: cols * Math.ceil(height / cell) }, () => pattern() * 2 - 1);
  const header = Buffer.from(`YUV4MPEG2 W${width} H${height} F15:1 Ip A1:1 C420jpeg\n`);
  const chroma = Buffer.alloc((width / 2) * (height / 2) * 2, 128);
  const parts: Buffer[] = [header];
  for (let f = 0; f < frames; f++) {
    const noise = seededRandom(seed * 100 + f);
    const luma = Buffer.alloc(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const base = cells[Math.floor(y / cell) * cols + Math.floor(x / cell)]! * 60;
        luma[y * width + x] = Math.max(
          0,
          Math.min(255, Math.round(128 + base + (noise() * 2 - 1) * 6)),
        );
      }
    }
    parts.push(Buffer.from('FRAME\n'), luma, chroma);
  }
  writeFileSync(path, Buffer.concat(parts));
}
