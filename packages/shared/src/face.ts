import { FacePose } from './enums';

// ----------------------------------------------------------------- Persetujuan (consent)

/**
 * Versi teks persetujuan biometrik. Naikkan setiap kali teks berubah: karyawan
 * dengan persetujuan versi lama diminta menyetujui ulang sebelum enrollment.
 */
export const FACE_CONSENT_VERSION = '2026-12';

/** Teks persetujuan yang ditampilkan & di-hash (SHA-256) sebagai bukti isi yang disetujui. */
export const FACE_CONSENT_TEXT = `PERSETUJUAN PEMROSESAN DATA BIOMETRIK WAJAH

Dengan menyetujui pernyataan ini, saya memberikan persetujuan kepada perusahaan untuk memproses data biometrik wajah saya dengan ketentuan berikut:

1. Tujuan. Data wajah hanya dipakai untuk memverifikasi kehadiran (absensi) saya dan mencegah titip absen. Data tidak dipakai untuk tujuan lain tanpa persetujuan saya.
2. Data yang diproses. Foto wajah saat pendaftaran diubah menjadi templat numerik (embedding) yang disimpan terenkripsi. Foto pendaftaran tidak disimpan permanen; foto sementara untuk peninjauan HR dihapus setelah ditinjau. Foto saat absen disimpan sebagai bukti sesuai masa retensi yang ditetapkan perusahaan.
3. Akses. Data hanya dapat diakses sistem absensi dan petugas HR yang berwenang. Setiap akses sensitif dicatat dalam audit log.
4. Hak saya. Saya dapat menarik persetujuan kapan saja melalui aplikasi. Templat wajah saya akan dihapus dan saya beralih ke metode absen cadangan (PIN/QR + foto atau input HR).
5. Penghapusan. Templat wajah dihapus saat saya menarik persetujuan, saat HR mereset data wajah, atau saat hubungan kerja berakhir.
6. Dasar hukum. Pemrosesan ini mengikuti Undang-Undang Nomor 27 Tahun 2022 tentang Pelindungan Data Pribadi, yang menggolongkan data biometrik sebagai data pribadi spesifik.

Saya menyatakan telah membaca, memahami, dan menyetujui pemrosesan data biometrik wajah saya sebagaimana dijelaskan di atas.`;

// ----------------------------------------------------------------- Kualitas foto

/**
 * Batas pemeriksaan kualitas foto wajah (T-05.03). Dipakai server (penentu akhir)
 * dan klien (indikator real-time) agar panduan di layar sesuai dengan penilaian server.
 */
export const FACE_QUALITY_RULES = {
  /** Lebar wajah minimal (piksel gambar asli). */
  minFacePx: 80,
  /** Lebar wajah minimal relatif terhadap sisi terpendek gambar. */
  minFaceRatio: 0.15,
  /** Skor detektor minimal. */
  minDetectionScore: 0.8,
  /** Rata-rata kecerahan (0–255) wajah yang diterima. */
  minBrightness: 50,
  maxBrightness: 210,
  /** Varians Laplacian minimal pada crop wajah 112×112 (makin kecil = makin buram). */
  minSharpness: 40,
  /** Sudut toleh (yaw) & miring (roll) maksimal, derajat. */
  maxYawDeg: 40,
  maxRollDeg: 25,
  /** Foto "depan" harus |yaw| ≤ nilai ini; foto kiri/kanan harus menoleh minimal sebesar ini. */
  frontMaxYawDeg: 12,
} as const;

export const FaceQualityIssue = {
  INVALID_IMAGE: 'INVALID_IMAGE',
  NO_FACE: 'NO_FACE',
  MULTIPLE_FACES: 'MULTIPLE_FACES',
  FACE_TOO_SMALL: 'FACE_TOO_SMALL',
  FACE_CUT_OFF: 'FACE_CUT_OFF',
  LOW_CONFIDENCE: 'LOW_CONFIDENCE',
  TOO_DARK: 'TOO_DARK',
  TOO_BRIGHT: 'TOO_BRIGHT',
  BLURRY: 'BLURRY',
  POSE_TOO_LARGE: 'POSE_TOO_LARGE',
  WRONG_POSE: 'WRONG_POSE',
} as const;
export type FaceQualityIssue = (typeof FaceQualityIssue)[keyof typeof FaceQualityIssue];

export const FACE_QUALITY_MESSAGE: Record<FaceQualityIssue, string> = {
  INVALID_IMAGE: 'Gambar tidak dapat dibaca',
  NO_FACE: 'Wajah tidak terdeteksi',
  MULTIPLE_FACES: 'Terdeteksi lebih dari satu wajah',
  FACE_TOO_SMALL: 'Wajah terlalu kecil — dekatkan kamera',
  FACE_CUT_OFF: 'Wajah terpotong di tepi gambar',
  LOW_CONFIDENCE: 'Wajah kurang jelas (tertutup atau terhalang)',
  TOO_DARK: 'Pencahayaan terlalu gelap',
  TOO_BRIGHT: 'Pencahayaan terlalu terang',
  BLURRY: 'Foto buram — tahan kamera agar diam',
  POSE_TOO_LARGE: 'Kepala terlalu menoleh atau miring',
  WRONG_POSE: 'Arah wajah tidak sesuai instruksi',
};

/**
 * 5 titik wajah [x, y] berurutan seperti YuNet/ArcFace: mata di sisi kiri gambar, mata di sisi
 * kanan gambar, ujung hidung, sudut mulut kiri gambar, sudut mulut kanan gambar.
 */
export type FaceLandmarks5 = readonly [
  readonly [number, number],
  readonly [number, number],
  readonly [number, number],
  readonly [number, number],
  readonly [number, number],
];

export interface FacePoseEstimate {
  /** Positif = karyawan menoleh ke kirinya (hidung bergeser ke kanan gambar yang tidak dicerminkan). */
  yawDeg: number;
  /** Kemiringan garis mata terhadap horizontal. */
  rollDeg: number;
}

const toDeg = (rad: number) => (rad * 180) / Math.PI;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * Perkiraan kasar arah kepala dari 5 titik wajah (gambar TIDAK dicerminkan).
 * Pergeseran hidung dari tengah kedua mata, relatif terhadap jarak antarmata,
 * ≈ ½·sin(yaw) untuk wajah rata-rata.
 */
export function estimatePose(landmarks: FaceLandmarks5): FacePoseEstimate {
  const [eyeA, eyeB, nose] = landmarks;
  const [left, right] = eyeA[0] <= eyeB[0] ? [eyeA, eyeB] : [eyeB, eyeA];
  const dx = right[0] - left[0];
  const dy = right[1] - left[1];
  const eyeDist = Math.hypot(dx, dy) || 1;
  // Proyeksikan hidung ke sumbu garis mata agar roll tidak memengaruhi yaw.
  const midX = (left[0] + right[0]) / 2;
  const midY = (left[1] + right[1]) / 2;
  const offset = ((nose[0] - midX) * dx + (nose[1] - midY) * dy) / eyeDist;
  return {
    yawDeg: toDeg(Math.asin(clamp((2 * offset) / eyeDist, -1, 1))),
    rollDeg: toDeg(Math.atan2(dy, dx)),
  };
}

/** Apakah arah wajah cocok dengan pose yang diminta (dengan toleransi). */
export function poseMatches(requested: FacePose, yawDeg: number): boolean {
  const { frontMaxYawDeg, maxYawDeg } = FACE_QUALITY_RULES;
  switch (requested) {
    case FacePose.FRONT:
      return Math.abs(yawDeg) <= frontMaxYawDeg;
    case FacePose.LEFT:
      return yawDeg >= frontMaxYawDeg * 0.5 && yawDeg <= maxYawDeg;
    case FacePose.RIGHT:
      return yawDeg <= -frontMaxYawDeg * 0.5 && yawDeg >= -maxYawDeg;
  }
}

/**
 * Pemeriksaan longgar di server: tolak hanya bila arah wajah jelas bertentangan dengan
 * instruksi. Estimasi yaw dari 5 titik cukup kasar, jadi panduan ketat (`poseMatches`)
 * dilakukan di klien saat pengambilan foto.
 */
export function poseContradicts(requested: FacePose, yawDeg: number): boolean {
  const { frontMaxYawDeg } = FACE_QUALITY_RULES;
  switch (requested) {
    case FacePose.FRONT:
      return Math.abs(yawDeg) > frontMaxYawDeg * 2;
    case FacePose.LEFT:
      return yawDeg < -frontMaxYawDeg;
    case FacePose.RIGHT:
      return yawDeg > frontMaxYawDeg;
  }
}

// ----------------------------------------------------------------- Vektor embedding

type Vector = ArrayLike<number>;

/** Normalisasi L2 (panjang vektor = 1). Vektor nol dikembalikan apa adanya. */
export function l2Normalize(vector: Vector): Float32Array {
  let sum = 0;
  for (let i = 0; i < vector.length; i++) sum += vector[i]! * vector[i]!;
  const norm = Math.sqrt(sum);
  const result = new Float32Array(vector.length);
  for (let i = 0; i < vector.length; i++) result[i] = norm > 0 ? vector[i]! / norm : 0;
  return result;
}

/** Cosine similarity (−1..1). Untuk vektor ternormalisasi sama dengan dot product. */
export function cosineSimilarity(a: Vector, b: Vector): number {
  if (a.length !== b.length) throw new RangeError('Dimensi embedding berbeda');
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return na > 0 && nb > 0 ? dot / Math.sqrt(na * nb) : 0;
}

/** Rata-rata beberapa embedding lalu dinormalisasi (prototipe wajah satu orang). */
export function meanEmbedding(vectors: readonly Vector[]): Float32Array {
  if (vectors.length === 0) throw new RangeError('Minimal satu embedding');
  const dim = vectors[0]!.length;
  const sum = new Float32Array(dim);
  for (const v of vectors) {
    if (v.length !== dim) throw new RangeError('Dimensi embedding berbeda');
    for (let i = 0; i < dim; i++) sum[i] = sum[i]! + v[i]!;
  }
  return l2Normalize(sum);
}
