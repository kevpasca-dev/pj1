import {
  cosineSimilarity,
  FACE_QUALITY_RULES,
  type FaceQualityIssue,
  type LivenessAction,
  type LivenessFrameLabel,
} from '@hris/shared';
import type { FaceAnalysis } from '../face/core/pipeline.js';

export interface AnalyzedFrame {
  label: LivenessFrameLabel;
  analysis: FaceAnalysis;
}

export type LivenessFailure = 'FACE_QUALITY' | 'LIVENESS_FAILED' | 'SPOOF_SUSPECTED';

export interface LivenessResult {
  passed: boolean;
  /** 0–1 (gabungan pemeriksaan server & skor klien). */
  score: number;
  failure: LivenessFailure | null;
  /** Rincian untuk log/debug, mis. "TURN_LEFT: yaw 3° (min 12°)". */
  details: string[];
  /** Embedding frame depan (untuk pencocokan). */
  embedding: Float32Array | null;
  /** Kemiripan minimum antar-frame terhadap frame depan. */
  consistency: number | null;
}

/** Skor anti-spoof pasif dari model (mis. MiniFASNet) bila terpasang; null = tidak tersedia. */
export interface PassiveAntiSpoof {
  readonly name: string;
  score(frame: Buffer): Promise<number | null>;
}

export const NO_PASSIVE_ANTI_SPOOF: PassiveAntiSpoof = {
  name: 'none',
  score: async () => null,
};

/** Perubahan yaw minimal (derajat) frame toleh terhadap frame depan. */
export const MIN_TURN_DELTA_DEG = FACE_QUALITY_RULES.frontMaxYawDeg;
/** Di atas kemiripan ini dengan pose & cahaya identik → kemungkinan gambar statis diputar ulang. */
export const STATIC_SIMILARITY = 0.9995;
/** Bobot skor klien (deteksi kedip/senyum hanya bisa dinilai di klien). */
const CLIENT_WEIGHT = 0.3;

const FATAL_ISSUES: readonly FaceQualityIssue[] = ['INVALID_IMAGE', 'NO_FACE', 'MULTIPLE_FACES'];

/**
 * Verifikasi liveness di server (T-06.03): urutan frame sesuai tantangan, satu wajah per
 * frame, wajah konsisten antar-frame (orang yang sama), arah toleh benar-benar berubah, dan
 * frame tidak identik (bukan foto statis). Kedip/senyum tidak terukur dari 5 titik wajah,
 * sehingga mengandalkan skor klien + anti-spoof pasif (bila ada model).
 */
export function evaluateLiveness(input: {
  frames: readonly AnalyzedFrame[];
  actions: readonly LivenessAction[];
  clientScore?: number;
  passiveScores?: readonly (number | null)[];
  consistencyThreshold: number;
}): LivenessResult {
  const details: string[] = [];
  const expected: LivenessFrameLabel[] = ['NEUTRAL', ...input.actions];
  const fail = (
    failure: LivenessFailure,
    detail: string,
    embedding: Float32Array | null = null,
  ) => ({
    passed: false,
    score: 0,
    failure,
    details: [...details, detail],
    embedding,
    consistency: null,
  });

  if (
    input.frames.length !== expected.length ||
    input.frames.some((f, i) => f.label !== expected[i])
  ) {
    return fail('LIVENESS_FAILED', `urutan frame tidak sesuai tantangan (${expected.join(',')})`);
  }

  const neutral = input.frames[0]!;
  if (neutral.analysis.quality.issues.length > 0 || !neutral.analysis.embedding) {
    return fail('FACE_QUALITY', `frame depan: ${neutral.analysis.quality.issues.join(',')}`);
  }
  const neutralYaw = neutral.analysis.quality.metrics!.yawDeg;
  const neutralBrightness = neutral.analysis.quality.metrics!.brightness;

  let consistency = 1;
  let allStatic = input.frames.length > 1;
  const measured: { label: LivenessFrameLabel; yawDelta: number }[] = [];
  for (const frame of input.frames.slice(1)) {
    const { quality, embedding } = frame.analysis;
    const fatal = quality.issues.find((i) => FATAL_ISSUES.includes(i));
    if (fatal || !embedding || !quality.metrics) {
      return fail('LIVENESS_FAILED', `${frame.label}: ${fatal ?? 'wajah tidak terdeteksi'}`);
    }
    const similarity = cosineSimilarity(neutral.analysis.embedding, embedding);
    consistency = Math.min(consistency, similarity);
    if (similarity < input.consistencyThreshold) {
      return fail(
        'SPOOF_SUSPECTED',
        `${frame.label}: wajah berbeda dari frame depan (${similarity.toFixed(3)})`,
      );
    }
    const yawDelta = quality.metrics.yawDeg - neutralYaw;
    measured.push({ label: frame.label, yawDelta });
    const identical =
      similarity >= STATIC_SIMILARITY &&
      Math.abs(yawDelta) < 0.5 &&
      Math.abs(quality.metrics.brightness - neutralBrightness) < 0.5;
    if (!identical) allStatic = false;
  }
  // Frame identik = bukti spoof terkuat; diperiksa sebelum gerakan.
  if (allStatic) return fail('SPOOF_SUSPECTED', 'semua frame identik (gambar statis)');

  for (const frame of measured) {
    const { yawDelta } = frame;
    if (frame.label === 'TURN_LEFT' && yawDelta < MIN_TURN_DELTA_DEG) {
      return fail(
        'LIVENESS_FAILED',
        `TURN_LEFT: yaw +${yawDelta.toFixed(1)}° (min ${MIN_TURN_DELTA_DEG}°)`,
      );
    }
    if (frame.label === 'TURN_RIGHT' && yawDelta > -MIN_TURN_DELTA_DEG) {
      return fail(
        'LIVENESS_FAILED',
        `TURN_RIGHT: yaw ${yawDelta.toFixed(1)}° (min −${MIN_TURN_DELTA_DEG}°)`,
      );
    }
  }

  const passive = (input.passiveScores ?? []).filter((s): s is number => s !== null);
  const passiveScore = passive.length ? Math.min(...passive) : null;
  if (passiveScore !== null) details.push(`anti-spoof pasif ${passiveScore.toFixed(3)}`);

  // Server: semua pemeriksaan lolos = 1. Klien default 0,5 bila tidak melapor.
  const client = input.clientScore ?? 0.5;
  let score = (1 - CLIENT_WEIGHT) * 1 + CLIENT_WEIGHT * client;
  if (passiveScore !== null) score = Math.min(score, passiveScore);
  details.push(`konsistensi ${consistency.toFixed(3)}, klien ${client.toFixed(2)}`);
  return {
    passed: true,
    score: Math.round(score * 1000) / 1000,
    failure: null,
    details,
    embedding: neutral.analysis.embedding,
    consistency: Math.round(consistency * 1000) / 1000,
  };
}
