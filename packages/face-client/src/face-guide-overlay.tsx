'use client';

export type GuideTone = 'idle' | 'warning' | 'ready' | 'success';

const STROKE: Record<GuideTone, string> = {
  idle: 'rgba(255,255,255,0.7)',
  warning: '#f59e0b',
  ready: '#22c55e',
  success: '#22c55e',
};

/**
 * Bingkai oval panduan posisi wajah di atas video, dengan pesan & indikator kualitas.
 * Letakkan di dalam elemen `relative` yang sama dengan `<video>`.
 */
export function FaceGuideOverlay({
  tone,
  message,
  quality,
  hint,
}: {
  tone: GuideTone;
  message: string;
  /** 0–1, ditampilkan sebagai bar. */
  quality?: number;
  /** Teks kecil di atas, mis. "Foto 2 dari 3 — menoleh ke kiri". */
  hint?: string;
}) {
  return (
    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-between p-3">
      <svg
        className="absolute inset-0 h-full w-full"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <defs>
          <mask id="face-guide-mask">
            <rect width="100" height="100" fill="white" />
            <ellipse cx="50" cy="47" rx="22" ry="32" fill="black" />
          </mask>
        </defs>
        <rect width="100" height="100" fill="rgba(0,0,0,0.45)" mask="url(#face-guide-mask)" />
        <ellipse
          cx="50"
          cy="47"
          rx="22"
          ry="32"
          fill="none"
          stroke={STROKE[tone]}
          strokeWidth="0.8"
          vectorEffect="non-scaling-stroke"
          style={{ strokeWidth: 3 }}
        />
      </svg>
      {hint ? (
        <p className="relative rounded-full bg-black/60 px-3 py-1 text-xs font-medium text-white">
          {hint}
        </p>
      ) : (
        <span />
      )}
      <div className="relative flex w-full max-w-xs flex-col items-center gap-2">
        <p
          role="status"
          aria-live="polite"
          className="rounded-md bg-black/70 px-3 py-1.5 text-center text-sm font-medium text-white"
        >
          {message}
        </p>
        {quality !== undefined ? (
          <div
            className="h-1.5 w-full overflow-hidden rounded-full bg-white/30"
            role="meter"
            aria-label="Kualitas posisi wajah"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(quality * 100)}
          >
            <div
              className="h-full rounded-full transition-all"
              style={{ width: `${Math.round(quality * 100)}%`, background: STROKE[tone] }}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}
