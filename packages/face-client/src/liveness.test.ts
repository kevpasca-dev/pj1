import { describe, expect, it } from 'vitest';
import type { DetectedFace } from './frame-quality';
import {
  advanceLiveness,
  createLivenessState,
  LIVENESS_RULES,
  type LivenessState,
  livenessDone,
  livenessScore,
  markCaptured,
} from './liveness';
import { blendshapeScores } from './use-face-detection';

/** Wajah 300 px di tengah frame 640×480; `noseShift` (px) memutar yaw (positif = ke kiri pengguna). */
function face(noseShift = 0, blendshapes?: { blink: number; smile: number }): DetectedFace {
  const x = 170;
  const y = 90;
  const size = 300;
  const p = (dx: number, dy: number) => [x + dx * size, y + dy * size] as const;
  return {
    box: [x, y, size, size],
    landmarks: [
      p(0.33, 0.4),
      p(0.67, 0.4),
      [x + 0.5 * size + noseShift, y + 0.6 * size],
      p(0.37, 0.8),
      p(0.63, 0.8),
    ],
    blendshapes,
  };
}
const obs = (f: DetectedFace | null) => ({
  faces: f ? [f] : [],
  frameWidth: 640,
  frameHeight: 480,
  brightness: 130,
});

/** Jalankan urutan frame; potret otomatis saat diminta. */
function run(state: LivenessState, frames: (DetectedFace | null)[], start = 0) {
  const captured: string[] = [];
  let t = start;
  for (const f of frames) {
    t += 100;
    const update = advanceLiveness(state, obs(f), t);
    state = update.state;
    if (update.capture) {
      captured.push(update.capture);
      state = markCaptured(state, t);
    }
  }
  return { state, captured, t };
}

const hold = (f: DetectedFace, n = LIVENESS_RULES.holdFrames) => Array.from({ length: n }, () => f);

describe('liveness klien', () => {
  it('depan → toleh kiri → kedip: semua frame diambil, skor dihitung', () => {
    const neutral = face(0, { blink: 0.05, smile: 0.1 });
    const { state, captured } = run(createLivenessState(['TURN_LEFT', 'BLINK']), [
      ...hold(neutral),
      face(10), // belum cukup menoleh
      ...hold(face(70)),
      face(0, { blink: 0.8, smile: 0 }),
      face(0, { blink: 0.1, smile: 0 }),
    ]);
    expect(captured).toEqual(['NEUTRAL', 'TURN_LEFT', 'BLINK']);
    expect(livenessDone(state)).toBe(true);
    expect(livenessScore(state)).toBeGreaterThan(0.9);
  });

  it('arah toleh salah tidak diterima; senyum butuh skor cukup', () => {
    const { captured } = run(createLivenessState(['TURN_RIGHT', 'SMILE']), [
      ...hold(face()),
      ...hold(face(70)), // ke kiri, bukan kanan
      ...hold(face(-70)),
      ...hold(face(0, { blink: 0, smile: 0.3 })),
      ...hold(face(0, { blink: 0, smile: 0.7 })),
    ]);
    expect(captured).toEqual(['NEUTRAL', 'TURN_RIGHT', 'SMILE']);
  });

  it('kedip harus tertutup lalu terbuka; tanpa wajah menahan langkah', () => {
    const { captured } = run(createLivenessState(['BLINK']), [
      ...hold(face()),
      face(0, { blink: 0.1, smile: 0 }),
      null,
      face(0, { blink: 0.1, smile: 0 }),
    ]);
    expect(captured).toEqual(['NEUTRAL']);
  });

  it('waktu habis per langkah', () => {
    let state = createLivenessState(['SMILE']);
    state = advanceLiveness(state, obs(null), 0).state;
    const update = advanceLiveness(state, obs(null), LIVENESS_RULES.stepTimeoutMs + 1);
    expect(update.state.failed).toMatch(/Waktu habis/);
  });

  it('ringkasan blendshape', () => {
    expect(
      blendshapeScores([
        { categoryName: 'eyeBlinkLeft', score: 0.8 },
        { categoryName: 'eyeBlinkRight', score: 0.6 },
        { categoryName: 'mouthSmileLeft', score: 0.2 },
      ]),
    ).toEqual({ blink: 0.7, smile: 0.1 });
  });
});
