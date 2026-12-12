import {
  estimatePose,
  FACE_QUALITY_RULES,
  type FacePose,
  FaceQualityIssue,
  poseContradicts,
} from '@hris/shared';
import type { FaceDetection } from './yunet.js';

export interface FaceQualityMetrics {
  faceWidthPx: number;
  detectionScore: number;
  /** Rata-rata kecerahan crop wajah (0–255). */
  brightness: number;
  /** Varians Laplacian crop wajah 112×112. */
  sharpness: number;
  yawDeg: number;
  rollDeg: number;
}

export interface FaceQualityReport {
  issues: FaceQualityIssue[];
  /** 0–1; makin tinggi makin baik. */
  score: number;
  metrics: FaceQualityMetrics | null;
}

/** Wajah utama = kotak terbesar. */
export function primaryFace(detections: readonly FaceDetection[]): FaceDetection | undefined {
  return [...detections].sort((a, b) => b.box[2] * b.box[3] - a.box[2] * a.box[3])[0];
}

/**
 * Wajah lain dianggap "orang kedua" bila cukup yakin dan cukup besar; wajah kecil
 * jauh di latar belakang diabaikan agar foto di ruang kerja tidak selalu gagal.
 */
function countSignificantFaces(detections: readonly FaceDetection[], primary: FaceDetection) {
  const rules = FACE_QUALITY_RULES;
  return detections.filter(
    (d) =>
      d === primary || (d.score >= rules.minDetectionScore && d.box[2] >= primary.box[2] * 0.5),
  ).length;
}

/**
 * Pemeriksaan kualitas foto (T-05.03): jumlah wajah, ukuran, terpotong, keyakinan detektor
 * (wajah tertutup masker/kacamata hitam biasanya menurunkan skor), pencahayaan,
 * ketajaman, dan arah kepala.
 */
export function assessFaceQuality(input: {
  detections: readonly FaceDetection[];
  imageWidth: number;
  imageHeight: number;
  /** Statistik crop wajah ter-align; null bila tidak ada wajah. */
  crop: { brightness: number; sharpness: number } | null;
  requestedPose?: FacePose;
}): FaceQualityReport {
  const rules = FACE_QUALITY_RULES;
  const face = primaryFace(input.detections);
  if (!face || !input.crop) {
    return { issues: [FaceQualityIssue.NO_FACE], score: 0, metrics: null };
  }

  const issues: FaceQualityIssue[] = [];
  const [x, y, w, h] = face.box;
  const pose = estimatePose(face.landmarks);
  const metrics: FaceQualityMetrics = {
    faceWidthPx: w,
    detectionScore: face.score,
    brightness: input.crop.brightness,
    sharpness: input.crop.sharpness,
    yawDeg: pose.yawDeg,
    rollDeg: pose.rollDeg,
  };

  if (countSignificantFaces(input.detections, face) > 1)
    issues.push(FaceQualityIssue.MULTIPLE_FACES);

  const shortSide = Math.min(input.imageWidth, input.imageHeight);
  if (w < rules.minFacePx || w < shortSide * rules.minFaceRatio) {
    issues.push(FaceQualityIssue.FACE_TOO_SMALL);
  }
  const margin = 0.05 * w;
  if (
    x < -margin ||
    y < -margin ||
    x + w > input.imageWidth + margin ||
    y + h > input.imageHeight + margin
  ) {
    issues.push(FaceQualityIssue.FACE_CUT_OFF);
  }
  if (face.score < rules.minDetectionScore) issues.push(FaceQualityIssue.LOW_CONFIDENCE);
  if (metrics.brightness < rules.minBrightness) issues.push(FaceQualityIssue.TOO_DARK);
  if (metrics.brightness > rules.maxBrightness) issues.push(FaceQualityIssue.TOO_BRIGHT);
  if (metrics.sharpness < rules.minSharpness) issues.push(FaceQualityIssue.BLURRY);
  if (Math.abs(pose.yawDeg) > rules.maxYawDeg || Math.abs(pose.rollDeg) > rules.maxRollDeg) {
    issues.push(FaceQualityIssue.POSE_TOO_LARGE);
  } else if (input.requestedPose && poseContradicts(input.requestedPose, pose.yawDeg)) {
    issues.push(FaceQualityIssue.WRONG_POSE);
  }

  const range = rules.maxBrightness - rules.minBrightness;
  const brightnessScore = Math.max(
    0,
    1 - Math.abs(metrics.brightness - (rules.minBrightness + range / 2)) / range,
  );
  const components = [
    Math.min(1, w / (rules.minFacePx * 2)),
    face.score,
    brightnessScore,
    Math.min(1, metrics.sharpness / (rules.minSharpness * 4)),
    1 - Math.min(1, Math.abs(pose.rollDeg) / 90),
  ];
  const score =
    components.reduce((sum, v) => sum + Math.max(0, Math.min(1, v)), 0) / components.length;
  return { issues, score: Math.round(score * 1000) / 1000, metrics };
}
