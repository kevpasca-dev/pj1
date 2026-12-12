import {
  estimatePose,
  FACE_QUALITY_RULES,
  type FaceLandmarks5,
  type FacePose,
  poseMatches,
} from '@hris/shared';

/** Titik 2D dalam piksel frame video (tidak dicerminkan). */
export type Point2D = readonly [number, number];

export interface DetectedFace {
  /** [x, y, lebar, tinggi] dalam piksel frame. */
  box: readonly [number, number, number, number];
  landmarks: FaceLandmarks5;
  /** Skor ekspresi MediaPipe (0–1), bila tersedia: rata-rata kedua mata/sudut bibir. */
  blendshapes?: { blink: number; smile: number };
}

export interface FrameObservation {
  faces: readonly DetectedFace[];
  frameWidth: number;
  frameHeight: number;
  /** Rata-rata kecerahan area wajah (0–255), bila diukur. */
  brightness?: number;
}

export const FrameIssue = {
  NO_FACE: 'NO_FACE',
  MULTIPLE_FACES: 'MULTIPLE_FACES',
  TOO_FAR: 'TOO_FAR',
  TOO_CLOSE: 'TOO_CLOSE',
  NOT_CENTERED: 'NOT_CENTERED',
  TOO_DARK: 'TOO_DARK',
  TOO_BRIGHT: 'TOO_BRIGHT',
  TILTED: 'TILTED',
  LOOK_STRAIGHT: 'LOOK_STRAIGHT',
  TURN_LEFT: 'TURN_LEFT',
  TURN_RIGHT: 'TURN_RIGHT',
} as const;
export type FrameIssue = (typeof FrameIssue)[keyof typeof FrameIssue];

/** Pesan panduan di layar, berurutan dari yang paling penting. */
export const FRAME_ISSUE_MESSAGE: Record<FrameIssue, string> = {
  NO_FACE: 'Arahkan wajah ke kamera',
  MULTIPLE_FACES: 'Pastikan hanya ada satu wajah',
  TOO_FAR: 'Dekatkan wajah ke kamera',
  TOO_CLOSE: 'Jauhkan sedikit wajah dari kamera',
  NOT_CENTERED: 'Posisikan wajah di tengah bingkai',
  TOO_DARK: 'Cari tempat yang lebih terang',
  TOO_BRIGHT: 'Terlalu silau — hindari cahaya dari belakang',
  TILTED: 'Tegakkan kepala',
  LOOK_STRAIGHT: 'Lihat lurus ke kamera',
  TURN_LEFT: 'Tolehkan kepala sedikit ke kiri',
  TURN_RIGHT: 'Tolehkan kepala sedikit ke kanan',
};

/** Batas panduan di klien — sedikit lebih ketat dari server agar foto pasti lolos. */
export const CLIENT_FRAME_RULES = {
  /** Lebar wajah relatif terhadap sisi terpendek frame. */
  minFaceRatio: 0.28,
  maxFaceRatio: 0.75,
  /** Pusat wajah harus berada dalam ±toleransi dari tengah frame (relatif). */
  centerTolerance: 0.18,
  minBrightness: FACE_QUALITY_RULES.minBrightness + 10,
  maxBrightness: FACE_QUALITY_RULES.maxBrightness - 10,
  maxRollDeg: 15,
} as const;

export interface FrameAssessment {
  /** Siap diambil: tidak ada masalah. */
  ready: boolean;
  issues: FrameIssue[];
  /** Pesan untuk masalah terpenting, atau pesan siap. */
  message: string;
  yawDeg: number | null;
  rollDeg: number | null;
  /** 0–1: seberapa dekat ke kondisi siap (untuk indikator kualitas). */
  score: number;
}

/**
 * Nilai satu frame kamera untuk panduan real-time (T-05.10). Memakai estimasi pose yang
 * sama dengan server (`estimatePose`) sehingga "depan/kiri/kanan" konsisten.
 */
export function assessFrame(observation: FrameObservation, pose: FacePose): FrameAssessment {
  const rules = CLIENT_FRAME_RULES;
  const { faces, frameWidth, frameHeight } = observation;
  if (faces.length === 0) return result([FrameIssue.NO_FACE], null, null, 0);
  if (faces.length > 1) return result([FrameIssue.MULTIPLE_FACES], null, null, 0.1);

  const face = faces[0]!;
  const issues: FrameIssue[] = [];
  const [x, y, w, h] = face.box;
  const shortSide = Math.min(frameWidth, frameHeight);
  const ratio = w / shortSide;
  if (ratio < rules.minFaceRatio) issues.push(FrameIssue.TOO_FAR);
  if (ratio > rules.maxFaceRatio) issues.push(FrameIssue.TOO_CLOSE);
  const cx = (x + w / 2) / frameWidth - 0.5;
  const cy = (y + h / 2) / frameHeight - 0.5;
  if (Math.abs(cx) > rules.centerTolerance || Math.abs(cy) > rules.centerTolerance) {
    issues.push(FrameIssue.NOT_CENTERED);
  }
  if (observation.brightness !== undefined) {
    if (observation.brightness < rules.minBrightness) issues.push(FrameIssue.TOO_DARK);
    if (observation.brightness > rules.maxBrightness) issues.push(FrameIssue.TOO_BRIGHT);
  }

  const { yawDeg, rollDeg } = estimatePose(face.landmarks);
  if (Math.abs(rollDeg) > rules.maxRollDeg) issues.push(FrameIssue.TILTED);
  if (!poseMatches(pose, yawDeg)) {
    issues.push(
      pose === 'FRONT'
        ? FrameIssue.LOOK_STRAIGHT
        : pose === 'LEFT'
          ? FrameIssue.TURN_LEFT
          : FrameIssue.TURN_RIGHT,
    );
  }
  // Skor sederhana: tiap masalah mengurangi kualitas.
  const score = Math.max(0, 1 - issues.length * 0.25);
  return result(issues, yawDeg, rollDeg, score);
}

function result(
  issues: FrameIssue[],
  yawDeg: number | null,
  rollDeg: number | null,
  score: number,
): FrameAssessment {
  return {
    ready: issues.length === 0,
    issues,
    message: issues.length ? FRAME_ISSUE_MESSAGE[issues[0]!] : 'Tahan posisi…',
    yawDeg,
    rollDeg,
    score: issues.length ? score : 1,
  };
}

/**
 * Indeks landmark MediaPipe Face Mesh → 5 titik ala YuNet/ArcFace (gambar tidak dicerminkan):
 * mata di sisi kiri gambar (mata kanan orang), mata kanan gambar, ujung hidung, sudut mulut.
 */
const MESH_EYE_LEFT_IMAGE = [33, 133] as const;
const MESH_EYE_RIGHT_IMAGE = [362, 263] as const;
const MESH_NOSE_TIP = 1;
const MESH_MOUTH_LEFT_IMAGE = 61;
const MESH_MOUTH_RIGHT_IMAGE = 291;

/** Ubah 478 landmark ternormalisasi (0–1) MediaPipe menjadi kotak & 5 titik dalam piksel. */
export function faceFromMesh(
  mesh: readonly { x: number; y: number }[],
  frameWidth: number,
  frameHeight: number,
): DetectedFace | null {
  if (mesh.length < 300) return null;
  const px = (i: number): Point2D => [mesh[i]!.x * frameWidth, mesh[i]!.y * frameHeight];
  const avg = (a: Point2D, b: Point2D): Point2D => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of mesh) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  return {
    box: [
      minX * frameWidth,
      minY * frameHeight,
      (maxX - minX) * frameWidth,
      (maxY - minY) * frameHeight,
    ],
    landmarks: [
      avg(px(MESH_EYE_LEFT_IMAGE[0]), px(MESH_EYE_LEFT_IMAGE[1])),
      avg(px(MESH_EYE_RIGHT_IMAGE[0]), px(MESH_EYE_RIGHT_IMAGE[1])),
      px(MESH_NOSE_TIP),
      px(MESH_MOUTH_LEFT_IMAGE),
      px(MESH_MOUTH_RIGHT_IMAGE),
    ],
  };
}
