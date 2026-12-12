'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

export type CameraStatus = 'idle' | 'starting' | 'active' | 'denied' | 'unavailable' | 'error';

export interface UseCameraOptions {
  facingMode?: 'user' | 'environment';
  width?: number;
  height?: number;
}

export interface CaptureOptions {
  /** Sisi terpanjang hasil foto (piksel). */
  maxSide?: number;
  /** Kualitas JPEG 0–1. */
  quality?: number;
}

export const CAMERA_ERROR_MESSAGE: Record<
  Exclude<CameraStatus, 'idle' | 'starting' | 'active'>,
  string
> = {
  denied: 'Izin kamera ditolak. Izinkan akses kamera di pengaturan browser, lalu coba lagi.',
  unavailable: 'Kamera tidak ditemukan atau browser tidak mendukung kamera (butuh HTTPS).',
  error: 'Kamera gagal dinyalakan. Tutup aplikasi lain yang memakai kamera lalu coba lagi.',
};

/**
 * Hook kamera (getUserMedia). Video ditampilkan dicerminkan lewat CSS bila perlu, tetapi foto
 * yang diambil TIDAK dicerminkan agar arah kiri/kanan sama dengan penilaian server.
 */
export function useCamera(options: UseCameraOptions = {}) {
  const { facingMode = 'user', width = 1280, height = 720 } = options;
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [status, setStatus] = useState<CameraStatus>('idle');

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setStatus('idle');
  }, []);

  const start = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setStatus('unavailable');
      return;
    }
    setStatus('starting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode, width: { ideal: width }, height: { ideal: height } },
      });
      streamRef.current = stream;
      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        video.muted = true;
        video.playsInline = true;
        await video.play();
      }
      setStatus('active');
    } catch (error) {
      const name = error instanceof DOMException ? error.name : '';
      setStatus(
        name === 'NotAllowedError' || name === 'SecurityError'
          ? 'denied'
          : name === 'NotFoundError' || name === 'OverconstrainedError'
            ? 'unavailable'
            : 'error',
      );
    }
  }, [facingMode, width, height]);

  /** Ambil satu frame sebagai JPEG (tidak dicerminkan). */
  const capture = useCallback(async (opts: CaptureOptions = {}): Promise<Blob> => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) throw new Error('Kamera belum siap');
    const maxSide = opts.maxSide ?? 960;
    const scale = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas tidak didukung');
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    return new Promise((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('Gagal mengambil foto'))),
        'image/jpeg',
        opts.quality ?? 0.9,
      ),
    );
  }, []);

  useEffect(() => stop, [stop]);

  return { videoRef, status, start, stop, capture };
}

/** Rata-rata kecerahan (0–255) area `box` pada frame video, diukur pada kanvas kecil. */
export function measureBrightness(
  video: HTMLVideoElement,
  box: readonly [number, number, number, number],
  canvas: HTMLCanvasElement,
): number | undefined {
  const size = 24;
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context || box[2] <= 0 || box[3] <= 0) return undefined;
  context.drawImage(video, box[0], box[1], box[2], box[3], 0, 0, size, size);
  const { data } = context.getImageData(0, 0, size, size);
  let sum = 0;
  for (let i = 0; i < data.length; i += 4) {
    sum += 0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!;
  }
  return sum / (size * size);
}
