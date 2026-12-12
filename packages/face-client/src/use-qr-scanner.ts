'use client';

import { type RefObject, useEffect, useState } from 'react';

export interface UseQrScannerOptions {
  enabled: boolean;
  /** Hanya teks dengan awalan ini yang diterima (mis. "HRISQR1."). */
  prefix?: string;
  intervalMs?: number;
}

/**
 * Pindai QR dari video kamera (jsQR, berjalan di browser). Mengembalikan teks QR pertama yang
 * cocok; pemindaian berhenti setelah ditemukan sampai `reset()` dipanggil.
 */
export function useQrScanner(
  videoRef: RefObject<HTMLVideoElement | null>,
  { enabled, prefix, intervalMs = 250 }: UseQrScannerOptions,
) {
  const [value, setValue] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled || value) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { willReadFrequently: true });

    void import('jsqr').then(({ default: jsQR }) => {
      const tick = () => {
        if (cancelled) return;
        const video = videoRef.current;
        if (context && video && video.readyState >= 2 && video.videoWidth) {
          // Perkecil agar ringan; QR di layar kiosk cukup besar.
          const scale = Math.min(1, 640 / video.videoWidth);
          canvas.width = Math.round(video.videoWidth * scale);
          canvas.height = Math.round(video.videoHeight * scale);
          context.drawImage(video, 0, 0, canvas.width, canvas.height);
          const image = context.getImageData(0, 0, canvas.width, canvas.height);
          const code = jsQR(image.data, image.width, image.height, {
            inversionAttempts: 'dontInvert',
          });
          if (code?.data && (!prefix || code.data.startsWith(prefix))) {
            setValue(code.data);
            return;
          }
        }
        timer = setTimeout(tick, intervalMs);
      };
      tick();
    });

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [enabled, value, prefix, intervalMs, videoRef]);

  return { value: enabled ? value : null, reset: () => setValue(null) };
}
