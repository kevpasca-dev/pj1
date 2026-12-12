import { FACE_QUALITY_RULES } from '@hris/shared';
import { describe, expect, it } from 'vitest';
import type { Point } from './geometry.js';
import { assessFaceQuality } from './quality.js';
import type { FaceDetection } from './yunet.js';

/** Wajah frontal 200 px di (x, y); `noseShift` memiringkan yaw. */
function face(x = 200, y = 150, size = 200, score = 0.95, noseShift = 0): FaceDetection {
  const p = (dx: number, dy: number): Point => [x + dx * size, y + dy * size];
  return {
    box: [x, y, size, size],
    score,
    landmarks: [p(0.33, 0.4), p(0.67, 0.4), p(0.5 + noseShift, 0.6), p(0.37, 0.8), p(0.63, 0.8)],
  };
}

const goodCrop = { brightness: 130, sharpness: 300 };
const base = { imageWidth: 640, imageHeight: 480, crop: goodCrop };

describe('assessFaceQuality', () => {
  it('foto baik → tanpa masalah & skor tinggi', () => {
    const report = assessFaceQuality({ ...base, detections: [face()], requestedPose: 'FRONT' });
    expect(report.issues).toEqual([]);
    expect(report.score).toBeGreaterThan(0.8);
    expect(report.metrics?.yawDeg).toBeCloseTo(0, 5);
  });

  it('tanpa wajah', () => {
    expect(assessFaceQuality({ ...base, detections: [], crop: null }).issues).toEqual(['NO_FACE']);
  });

  it('dua wajah besar → MULTIPLE_FACES; wajah kecil di latar diabaikan', () => {
    const two = assessFaceQuality({ ...base, detections: [face(), face(420, 150, 150)] });
    expect(two.issues).toContain('MULTIPLE_FACES');
    const background = assessFaceQuality({ ...base, detections: [face(), face(10, 10, 40)] });
    expect(background.issues).not.toContain('MULTIPLE_FACES');
  });

  it('wajah kecil, terpotong, skor rendah', () => {
    expect(assessFaceQuality({ ...base, detections: [face(10, 10, 60)] }).issues).toContain(
      'FACE_TOO_SMALL',
    );
    expect(assessFaceQuality({ ...base, detections: [face(500, 150, 200)] }).issues).toContain(
      'FACE_CUT_OFF',
    );
    expect(assessFaceQuality({ ...base, detections: [face(200, 150, 200, 0.6)] }).issues).toContain(
      'LOW_CONFIDENCE',
    );
  });

  it('pencahayaan & ketajaman', () => {
    const issues = (crop: { brightness: number; sharpness: number }) =>
      assessFaceQuality({ ...base, crop, detections: [face()] }).issues;
    expect(issues({ brightness: 20, sharpness: 300 })).toEqual(['TOO_DARK']);
    expect(issues({ brightness: 240, sharpness: 300 })).toEqual(['TOO_BRIGHT']);
    expect(issues({ brightness: 130, sharpness: FACE_QUALITY_RULES.minSharpness - 1 })).toEqual([
      'BLURRY',
    ]);
  });

  it('arah kepala: terlalu menoleh, atau tidak sesuai instruksi', () => {
    // noseShift 0,2 dari jarak mata 0,34 → sin(yaw) ≈ 1,18 → dibatasi 90°
    const tooMuch = assessFaceQuality({ ...base, detections: [face(200, 150, 200, 0.95, 0.2)] });
    expect(tooMuch.issues).toContain('POSE_TOO_LARGE');
    // noseShift 0,06 → yaw ≈ 20,7° (menoleh ke kiri karyawan)
    const left = face(200, 150, 200, 0.95, 0.06);
    expect(
      assessFaceQuality({ ...base, detections: [left], requestedPose: 'LEFT' }).issues,
    ).toEqual([]);
    expect(
      assessFaceQuality({ ...base, detections: [left], requestedPose: 'RIGHT' }).issues,
    ).toEqual(['WRONG_POSE']);
  });
});
