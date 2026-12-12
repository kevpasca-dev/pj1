import {
  estimatePose,
  LIVENESS_ACTION_INSTRUCTION,
  type LivenessAction,
  type LivenessFrameLabel,
} from '@hris/shared';
import { assessFrame, type FrameObservation } from './frame-quality';

/**
 * Liveness aktif di browser (T-06.02): pengguna mengikuti tantangan acak dari server (kedip,
 * senyum, toleh). Klien menentukan KAPAN frame diambil dan memberi skor bantu; keputusan tetap
 * di server (konsistensi wajah antar-frame, arah toleh, nonce sekali pakai).
 */
export const LIVENESS_RULES = {
  /** Skor blendshape mata tertutup / terbuka kembali (0–1). */
  blinkClosed: 0.5,
  blinkOpen: 0.25,
  smile: 0.55,
  /** Selisih yaw dari frame depan (derajat) — server mensyaratkan ≥ 12°. */
  turnDeg: 16,
  /** Frame berturut-turut yang memenuhi syarat sebelum diambil. */
  holdFrames: 3,
  /** Batas waktu per langkah. */
  stepTimeoutMs: 10_000,
} as const;

export interface LivenessStep {
  label: LivenessFrameLabel;
  instruction: string;
}

export interface LivenessState {
  steps: LivenessStep[];
  /** Indeks langkah aktif; = steps.length bila selesai. */
  index: number;
  hold: number;
  stepStartedAt: number | null;
  baselineYaw: number | null;
  blinkClosedSeen: boolean;
  /** Keyakinan per aksi (0–1), untuk skor klien. */
  confidences: number[];
  /** Puncak sinyal selama langkah berjalan. */
  peak: number;
  failed: string | null;
}

export interface LivenessUpdate {
  state: LivenessState;
  /** Label frame yang harus diambil SEKARANG (lalu panggil `markCaptured`). */
  capture: LivenessFrameLabel | null;
  message: string;
}

export function createLivenessState(actions: readonly LivenessAction[]): LivenessState {
  return {
    steps: [
      { label: 'NEUTRAL', instruction: 'Lihat lurus ke kamera' },
      ...actions.map((action) => ({
        label: action,
        instruction: LIVENESS_ACTION_INSTRUCTION[action],
      })),
    ],
    index: 0,
    hold: 0,
    stepStartedAt: null,
    baselineYaw: null,
    blinkClosedSeen: false,
    confidences: [],
    peak: 0,
    failed: null,
  };
}

export const livenessDone = (state: LivenessState) => state.index >= state.steps.length;

/** Rata-rata keyakinan aksi; null bila belum ada aksi yang selesai. */
export function livenessScore(state: LivenessState): number | null {
  if (!state.confidences.length) return null;
  const mean = state.confidences.reduce((a, b) => a + b, 0) / state.confidences.length;
  return Math.round(mean * 1000) / 1000;
}

/**
 * Proses satu frame deteksi. Murni (tanpa efek samping) agar mudah diuji: komponen
 * memanggilnya tiap frame dan memotret bila `capture` terisi.
 */
export function advanceLiveness(
  state: LivenessState,
  observation: FrameObservation,
  now: number,
): LivenessUpdate {
  if (state.failed || livenessDone(state)) {
    return { state, capture: null, message: state.failed ?? 'Selesai' };
  }
  const step = state.steps[state.index]!;
  const started = state.stepStartedAt ?? now;
  if (now - started > LIVENESS_RULES.stepTimeoutMs) {
    const failed = `Waktu habis untuk langkah "${step.instruction}". Coba lagi.`;
    return { state: { ...state, failed }, capture: null, message: failed };
  }
  const next: LivenessState = { ...state, stepStartedAt: started };

  if (step.label === 'NEUTRAL') {
    const assessment = assessFrame(observation, 'FRONT');
    next.hold = assessment.ready ? state.hold + 1 : 0;
    if (next.hold >= LIVENESS_RULES.holdFrames) {
      next.baselineYaw = assessment.yawDeg;
      return { state: next, capture: 'NEUTRAL', message: 'Tahan…' };
    }
    return { state: next, capture: null, message: assessment.message };
  }

  // Langkah aksi: cukup satu wajah terlihat (kualitas penuh tidak disyaratkan saat bergerak).
  if (observation.faces.length !== 1) {
    next.hold = 0;
    return {
      state: next,
      capture: null,
      message: observation.faces.length
        ? 'Pastikan hanya ada satu wajah'
        : 'Arahkan wajah ke kamera',
    };
  }
  const face = observation.faces[0]!;
  const { yawDeg } = estimatePose(face.landmarks);
  const delta = yawDeg - (state.baselineYaw ?? 0);
  let satisfied = false;
  let signal = 0;
  switch (step.label) {
    case 'TURN_LEFT':
      // Konvensi pose: yaw positif = menoleh ke kiri pengguna (gambar tidak dicerminkan).
      signal = Math.max(0, delta) / 25;
      satisfied = delta >= LIVENESS_RULES.turnDeg;
      break;
    case 'TURN_RIGHT':
      signal = Math.max(0, -delta) / 25;
      satisfied = -delta >= LIVENESS_RULES.turnDeg;
      break;
    case 'SMILE': {
      const smile = face.blendshapes?.smile;
      signal = smile === undefined ? 0.5 : smile / 0.8;
      satisfied = smile === undefined ? true : smile >= LIVENESS_RULES.smile;
      break;
    }
    case 'BLINK': {
      const blink = face.blendshapes?.blink;
      if (blink === undefined) {
        signal = 0.5;
        satisfied = true;
        break;
      }
      signal = blink / 0.8;
      if (blink >= LIVENESS_RULES.blinkClosed) next.blinkClosedSeen = true;
      // Ambil setelah mata terbuka lagi: wajah tetap jelas untuk server.
      satisfied = next.blinkClosedSeen && blink <= LIVENESS_RULES.blinkOpen;
      break;
    }
  }
  next.peak = Math.max(state.peak, Math.min(1, signal));
  next.hold = satisfied ? state.hold + 1 : 0;
  const needed = step.label === 'BLINK' ? 1 : LIVENESS_RULES.holdFrames;
  if (next.hold >= needed) return { state: next, capture: step.label, message: 'Bagus!' };
  return { state: next, capture: null, message: step.instruction };
}

/** Tandai frame langkah aktif sudah diambil, lanjut ke langkah berikutnya. */
export function markCaptured(state: LivenessState, now: number): LivenessState {
  const step = state.steps[state.index];
  if (!step) return state;
  return {
    ...state,
    index: state.index + 1,
    hold: 0,
    stepStartedAt: now,
    blinkClosedSeen: false,
    peak: 0,
    confidences: step.label === 'NEUTRAL' ? state.confidences : [...state.confidences, state.peak],
  };
}
