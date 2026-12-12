import sharp from 'sharp';

/** PRNG deterministik (mulberry32) agar gambar uji selalu sama. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export interface TestImageOptions {
  /** "Identitas": pola dasar kotak-kotak. Seed sama = orang yang sama untuk model sintetis. */
  seed: number;
  /** Seed derau per foto (foto berbeda dari orang yang sama). */
  noiseSeed?: number;
  /** Simpangan derau per piksel. */
  noise?: number;
  brightness?: number;
  contrast?: number;
  blur?: number;
  width?: number;
  height?: number;
  /** Warna seragam (tanpa pola) → model sintetis tidak menemukan wajah. */
  flat?: boolean;
  format?: 'png' | 'jpeg';
  /**
   * Simulasi menoleh untuk model sintetis: blok penanda 8×8 di pojok kiri atas
   * (merah = ke kiri karyawan, biru = ke kanan). Gunakan format PNG.
   */
  turn?: 'LEFT' | 'RIGHT';
}

/** Warna penanda arah toleh (dibaca `SyntheticFaceModels`). */
export const SYNTHETIC_TURN_MARKER = {
  LEFT: [255, 0, 0],
  RIGHT: [0, 0, 255],
} as const;
const MARKER_SIZE = 8;

/**
 * Gambar uji untuk model sintetis (BUKAN foto wajah): pola kotak 16 px acak + derau.
 * Dipakai unit test & e2e untuk menguji alur kualitas/enrollment tanpa data biometrik.
 */
export async function makeTestImage(options: TestImageOptions): Promise<Buffer> {
  const {
    seed,
    noiseSeed = seed * 31 + 7,
    noise = 6,
    brightness = 128,
    contrast = 60,
    blur,
    width = 480,
    height = 480,
    flat = false,
    format = 'png',
  } = options;
  const cell = 16;
  const pattern = seededRandom(seed);
  const cols = Math.ceil(width / cell);
  const rows = Math.ceil(height / cell);
  const cells = Array.from({ length: cols * rows }, () => pattern() * 2 - 1);
  const jitter = seededRandom(noiseSeed);
  const data = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const base = flat ? 0 : cells[Math.floor(y / cell) * cols + Math.floor(x / cell)]! * contrast;
      const n = flat ? 0 : (jitter() * 2 - 1) * noise;
      const value = Math.max(0, Math.min(255, Math.round(brightness + base + n)));
      const i = (y * width + x) * 3;
      const marker =
        options.turn && x < MARKER_SIZE && y < MARKER_SIZE
          ? SYNTHETIC_TURN_MARKER[options.turn]
          : null;
      data[i] = marker ? marker[0] : value;
      data[i + 1] = marker ? marker[1] : value;
      data[i + 2] = marker ? marker[2] : value;
    }
  }
  let image = sharp(data, { raw: { width, height, channels: 3 } });
  if (blur) image = image.blur(blur);
  return format === 'png' ? image.png().toBuffer() : image.jpeg({ quality: 92 }).toBuffer();
}
