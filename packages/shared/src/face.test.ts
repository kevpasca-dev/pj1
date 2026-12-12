import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from './constants';
import {
  FACE_CONSENT_TEXT,
  FACE_CONSENT_VERSION,
  cosineSimilarity,
  estimatePose,
  type FaceLandmarks5,
  l2Normalize,
  meanEmbedding,
  poseContradicts,
  poseMatches,
} from './face';
import {
  enrollFaceSchema,
  faceConsentSchema,
  listFaceEnrollmentsQuerySchema,
} from './schemas/face';

/** Landmark sintetis: mata 40 px terpisah, hidung bergeser `noseShift` px, garis mata miring `tilt` px. */
function landmarks(noseShift = 0, tilt = 0): FaceLandmarks5 {
  return [
    [80, 100],
    [120, 100 + tilt],
    [100 + noseShift, 125 + tilt / 2],
    [85, 145],
    [115, 145],
  ];
}

describe('estimatePose', () => {
  it('wajah lurus → yaw & roll ≈ 0', () => {
    const pose = estimatePose(landmarks());
    expect(Math.abs(pose.yawDeg)).toBeLessThan(0.01);
    expect(Math.abs(pose.rollDeg)).toBeLessThan(0.01);
  });

  it('hidung bergeser ke kanan gambar → yaw positif (menoleh ke kiri karyawan)', () => {
    // offset 10 px dari jarak mata 40 px → sin(yaw) = 0,5 → 30°
    expect(estimatePose(landmarks(10)).yawDeg).toBeCloseTo(30, 0);
    expect(estimatePose(landmarks(-10)).yawDeg).toBeCloseTo(-30, 0);
  });

  it('menghitung roll dari garis mata & tidak terpengaruh urutan mata', () => {
    expect(estimatePose(landmarks(0, 40)).rollDeg).toBeCloseTo(45, 0);
    const [a, b, ...rest] = landmarks(10);
    expect(estimatePose([b, a, ...rest]).yawDeg).toBeCloseTo(30, 0);
  });
});

describe('poseMatches', () => {
  it('memeriksa arah sesuai instruksi', () => {
    expect(poseMatches('FRONT', 5)).toBe(true);
    expect(poseMatches('FRONT', 20)).toBe(false);
    expect(poseMatches('LEFT', 20)).toBe(true);
    expect(poseMatches('LEFT', -20)).toBe(false);
    expect(poseMatches('RIGHT', -20)).toBe(true);
    expect(poseMatches('RIGHT', -60)).toBe(false);
  });
});

describe('poseContradicts (server, longgar)', () => {
  it('hanya menolak arah yang jelas berlawanan', () => {
    expect(poseContradicts('LEFT', 0)).toBe(false);
    expect(poseContradicts('LEFT', -20)).toBe(true);
    expect(poseContradicts('RIGHT', 20)).toBe(true);
    expect(poseContradicts('FRONT', 20)).toBe(false);
    expect(poseContradicts('FRONT', 30)).toBe(true);
  });
});

describe('vektor embedding', () => {
  it('l2Normalize menghasilkan panjang 1', () => {
    const v = l2Normalize([3, 4]);
    expect(Array.from(v)).toEqual([0.6000000238418579, 0.800000011920929]);
    expect(Array.from(l2Normalize([0, 0]))).toEqual([0, 0]);
  });

  it('cosineSimilarity: identik 1, berlawanan −1, tegak lurus 0', () => {
    expect(cosineSimilarity([1, 2, 3], [2, 4, 6])).toBeCloseTo(1);
    expect(cosineSimilarity([1, 0], [-1, 0])).toBeCloseTo(-1);
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0);
    expect(() => cosineSimilarity([1], [1, 2])).toThrow(RangeError);
  });

  it('meanEmbedding adalah rata-rata ternormalisasi', () => {
    const mean = meanEmbedding([
      [1, 0],
      [0, 1],
    ]);
    expect(mean[0]).toBeCloseTo(Math.SQRT1_2);
    expect(mean[1]).toBeCloseTo(Math.SQRT1_2);
  });
});

describe('skema wajah', () => {
  it('consent memakai versi & teks yang tidak kosong', () => {
    expect(FACE_CONSENT_VERSION).toMatch(/^\d{4}-\d{2}$/);
    expect(FACE_CONSENT_TEXT).toContain('Pelindungan Data Pribadi');
    expect(faceConsentSchema.safeParse({ version: FACE_CONSENT_VERSION }).success).toBe(true);
  });

  it('enroll: pose dipisah koma & divalidasi', () => {
    expect(enrollFaceSchema.parse({ poses: 'front, LEFT,right' }).poses).toEqual([
      'FRONT',
      'LEFT',
      'RIGHT',
    ]);
    expect(enrollFaceSchema.safeParse({ poses: 'FRONT,UP' }).success).toBe(false);
  });

  it('daftar enrollment default menampilkan yang menunggu review', () => {
    expect(listFaceEnrollmentsQuerySchema.parse({}).status).toBe('PENDING');
    expect(listFaceEnrollmentsQuerySchema.parse({ duplicate: 'true' }).duplicate).toBe(true);
  });

  it('dimensi embedding default mengikuti SFace (128)', () => {
    expect(DEFAULT_SETTINGS.face.embeddingDimensions).toBe(128);
  });
});
