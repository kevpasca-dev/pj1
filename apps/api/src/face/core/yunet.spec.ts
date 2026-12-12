import { describe, expect, it } from 'vitest';
import {
  decodeYunet,
  type FaceDetection,
  letterbox,
  nonMaxSuppression,
  rescaleDetection,
  toYunetTensor,
  YUNET_STRIDES,
} from './yunet.js';

/** Keluaran YuNet palsu: semua sel skor 0 kecuali satu sel pada stride tertentu. */
function fakeOutputs(size: number, hit: { stride: number; row: number; col: number }) {
  const outputs: Record<string, { data: Float32Array }> = {};
  for (const stride of YUNET_STRIDES) {
    const n = (size / stride) ** 2;
    const cls = new Float32Array(n);
    const obj = new Float32Array(n);
    const bbox = new Float32Array(n * 4);
    const kps = new Float32Array(n * 10);
    if (stride === hit.stride) {
      const idx = hit.row * (size / stride) + hit.col;
      cls[idx] = 0.9;
      obj[idx] = 0.9;
      bbox.set([0.5, 0.5, Math.log(4), Math.log(5)], idx * 4); // pusat sel, 4×5 sel
      kps.set([0, 0, 1, 0, 0.5, 0.5, 0, 1, 1, 1], idx * 10);
    }
    Object.assign(outputs, {
      [`cls_${stride}`]: { data: cls },
      [`obj_${stride}`]: { data: obj },
      [`bbox_${stride}`]: { data: bbox },
      [`kps_${stride}`]: { data: kps },
    });
  }
  return outputs;
}

describe('decodeYunet', () => {
  it('mengubah sel berskor tinggi menjadi kotak & landmark', () => {
    const dets = decodeYunet(fakeOutputs(64, { stride: 16, row: 2, col: 1 }), 64);
    expect(dets).toHaveLength(1);
    const [det] = dets;
    expect(det!.score).toBeCloseTo(0.9);
    // pusat (1.5, 2.5)·16 = (24, 40); ukuran 64×80
    [24 - 32, 40 - 40, 64, 80].forEach((v, i) => expect(det!.box[i]).toBeCloseTo(v, 4));
    expect(det!.landmarks[0]).toEqual([16, 32]);
    expect(det!.landmarks[2]).toEqual([24, 40]);
  });

  it('mengabaikan skor di bawah ambang & melempar bila keluaran tidak lengkap', () => {
    expect(decodeYunet(fakeOutputs(64, { stride: 8, row: 0, col: 0 }), 64, 0.95)).toHaveLength(0);
    expect(() => decodeYunet({}, 64)).toThrow(/stride 8/);
  });
});

describe('nonMaxSuppression', () => {
  const det = (x: number, score: number): FaceDetection => ({
    box: [x, 0, 100, 100],
    score,
    landmarks: [
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
    ],
  });

  it('membuang kotak tumpang tindih dan mempertahankan skor tertinggi', () => {
    const kept = nonMaxSuppression([det(0, 0.7), det(5, 0.9), det(300, 0.8)]);
    expect(kept.map((d) => d.score)).toEqual([0.9, 0.8]);
  });
});

describe('letterbox & tensor', () => {
  it('menskalakan sisi terpanjang ke ukuran input', () => {
    expect(letterbox(1280, 720, 640)).toEqual({ scale: 0.5, width: 640, height: 360 });
  });

  it('tensor berurutan BGR CHW dan sisa area hitam', () => {
    const rgb = new Uint8Array([10, 20, 30]); // 1×1 piksel
    const tensor = toYunetTensor(rgb, 1, 1, 32);
    const plane = 32 * 32;
    expect([tensor[0], tensor[plane], tensor[2 * plane]]).toEqual([30, 20, 10]);
    expect(tensor[1]).toBe(0);
  });

  it('rescaleDetection mengembalikan ke koordinat asli', () => {
    const det: FaceDetection = {
      box: [10, 20, 30, 40],
      score: 1,
      landmarks: [
        [10, 10],
        [20, 10],
        [15, 15],
        [12, 20],
        [18, 20],
      ],
    };
    const back = rescaleDetection(det, 0.5);
    expect(back.box).toEqual([20, 40, 60, 80]);
    expect(back.landmarks[2]).toEqual([30, 30]);
  });
});
