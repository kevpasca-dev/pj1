'use client';

import type { FaceLandmarker } from '@mediapipe/tasks-vision';
import { type RefObject, useEffect, useRef, useState } from 'react';
import { type DetectedFace, faceFromMesh } from './frame-quality';
import { measureBrightness } from './use-camera';

/** Versi paket terpasang; berkas WASM di CDN harus sama persis. */
const TASKS_VISION_VERSION = '1.4.0';

export const DEFAULT_FACE_ASSETS = {
  wasmUrl: `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${TASKS_VISION_VERSION}/wasm`,
  modelUrl:
    'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
} as const;

export type FaceDetectionStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface FaceDetectionFrame {
  faces: DetectedFace[];
  frameWidth: number;
  frameHeight: number;
  brightness?: number;
  timestamp: number;
}

export interface UseFaceDetectionOptions {
  enabled: boolean;
  /** Folder WASM `@mediapipe/tasks-vision` (bisa di-host sendiri). */
  wasmUrl?: string;
  /** Berkas model `face_landmarker.task`. */
  modelUrl?: string;
  /** Jeda antardeteksi (ms) untuk menghemat baterai. */
  intervalMs?: number;
}

/** Ringkas blendshape MediaPipe menjadi skor kedip & senyum. */
export function blendshapeScores(categories: readonly { categoryName: string; score: number }[]) {
  const score = (name: string) => categories.find((c) => c.categoryName === name)?.score ?? 0;
  return {
    blink: (score('eyeBlinkLeft') + score('eyeBlinkRight')) / 2,
    smile: (score('mouthSmileLeft') + score('mouthSmileRight')) / 2,
  };
}

let landmarkerPromise: Promise<FaceLandmarker> | null = null;

async function loadLandmarker(wasmUrl: string, modelUrl: string): Promise<FaceLandmarker> {
  landmarkerPromise ??= (async () => {
    const { FaceLandmarker, FilesetResolver } = await import('@mediapipe/tasks-vision');
    const fileset = await FilesetResolver.forVisionTasks(wasmUrl);
    const create = (delegate: 'GPU' | 'CPU') =>
      FaceLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: modelUrl, delegate },
        runningMode: 'VIDEO',
        numFaces: 2,
        // Untuk liveness (kedip/senyum).
        outputFaceBlendshapes: true,
      });
    try {
      return await create('GPU');
    } catch {
      return await create('CPU');
    }
  })().catch((error: unknown) => {
    landmarkerPromise = null;
    throw error;
  });
  return landmarkerPromise;
}

/**
 * Deteksi wajah real-time di browser dengan MediaPipe Face Landmarker. Hasilnya HANYA untuk
 * panduan & indikator kualitas; verifikasi sebenarnya tetap di server (PRD §8.3).
 */
export function useFaceDetection(
  videoRef: RefObject<HTMLVideoElement | null>,
  options: UseFaceDetectionOptions,
) {
  const {
    enabled,
    wasmUrl = DEFAULT_FACE_ASSETS.wasmUrl,
    modelUrl = DEFAULT_FACE_ASSETS.modelUrl,
    intervalMs = 120,
  } = options;
  // Hanya hasil pemuatan (async); 'idle'/'loading' diturunkan dari `enabled`.
  const [loadResult, setLoadResult] = useState<'ready' | 'error' | null>(null);
  const [frame, setFrame] = useState<FaceDetectionFrame | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastVideoTime = -1;

    void loadLandmarker(wasmUrl, modelUrl)
      .then((landmarker) => {
        if (cancelled) return;
        setLoadResult('ready');
        canvasRef.current ??= document.createElement('canvas');
        const tick = () => {
          if (cancelled) return;
          const video = videoRef.current;
          if (video && video.readyState >= 2 && video.currentTime !== lastVideoTime) {
            lastVideoTime = video.currentTime;
            const now = performance.now();
            const result = landmarker.detectForVideo(video, now);
            const width = video.videoWidth;
            const height = video.videoHeight;
            const faces = result.faceLandmarks
              .map((mesh, i) => {
                const face = faceFromMesh(mesh, width, height);
                const categories = result.faceBlendshapes?.[i]?.categories;
                if (face && categories) face.blendshapes = blendshapeScores(categories);
                return face;
              })
              .filter((f): f is DetectedFace => f !== null);
            setFrame({
              faces,
              frameWidth: width,
              frameHeight: height,
              brightness:
                faces.length === 1
                  ? measureBrightness(video, faces[0]!.box, canvasRef.current!)
                  : undefined,
              timestamp: now,
            });
          }
          timer = setTimeout(tick, intervalMs);
        };
        tick();
      })
      .catch(() => {
        if (!cancelled) setLoadResult('error');
      });

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [enabled, wasmUrl, modelUrl, intervalMs, videoRef]);

  const status: FaceDetectionStatus = enabled ? (loadResult ?? 'loading') : 'idle';
  return { status, frame: enabled ? frame : null };
}
