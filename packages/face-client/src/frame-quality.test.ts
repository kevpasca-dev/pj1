import { describe, expect, it } from 'vitest';
import { assessFrame, type DetectedFace, faceFromMesh } from './frame-quality';

/** Wajah 300 px di tengah frame 640×480; `noseShift` (px) memutar yaw. */
function face(options: { x?: number; y?: number; size?: number; noseShift?: number } = {}) {
  const { x = 170, y = 90, size = 300, noseShift = 0 } = options;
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
  } as DetectedFace;
}

const frame = (faces: DetectedFace[], brightness = 130) => ({
  faces,
  frameWidth: 640,
  frameHeight: 480,
  brightness,
});

describe('assessFrame', () => {
  it('wajah lurus di tengah → siap untuk foto depan', () => {
    const result = assessFrame(frame([face()]), 'FRONT');
    expect(result.ready).toBe(true);
    expect(result.score).toBe(1);
    expect(result.yawDeg).toBeCloseTo(0, 5);
  });

  it('tanpa wajah / dua wajah', () => {
    expect(assessFrame(frame([]), 'FRONT').issues).toEqual(['NO_FACE']);
    expect(assessFrame(frame([face(), face()]), 'FRONT').message).toMatch(/satu wajah/);
  });

  it('jarak, posisi & cahaya', () => {
    expect(assessFrame(frame([face({ size: 80, x: 280, y: 200 })]), 'FRONT').issues).toContain(
      'TOO_FAR',
    );
    expect(assessFrame(frame([face({ x: 0, y: 0, size: 200 })]), 'FRONT').issues).toContain(
      'NOT_CENTERED',
    );
    expect(assessFrame(frame([face()], 30), 'FRONT').issues).toEqual(['TOO_DARK']);
  });

  it('panduan menoleh sesuai langkah wizard', () => {
    // noseShift 30 px dengan jarak mata 102 px → yaw ≈ 36° (menoleh ke kiri karyawan)
    const left = face({ noseShift: 30 });
    expect(assessFrame(frame([left]), 'LEFT').ready).toBe(true);
    expect(assessFrame(frame([left]), 'FRONT').issues).toEqual(['LOOK_STRAIGHT']);
    expect(assessFrame(frame([face()]), 'RIGHT').issues).toEqual(['TURN_RIGHT']);
  });
});

describe('faceFromMesh', () => {
  it('mengubah landmark ternormalisasi menjadi kotak & 5 titik piksel', () => {
    const mesh = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }));
    mesh[10] = { x: 0.25, y: 0.2 };
    mesh[152] = { x: 0.75, y: 0.9 };
    mesh[1] = { x: 0.5, y: 0.6 };
    const result = faceFromMesh(mesh, 640, 480)!;
    expect(result.box).toEqual([160, 96, 320, 336]);
    expect(result.landmarks[2]).toEqual([320, 288]);
    expect(faceFromMesh([], 640, 480)).toBeNull();
  });
});
