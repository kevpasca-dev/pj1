'use client';

import {
  advanceLiveness,
  CAMERA_ERROR_MESSAGE,
  createLivenessState,
  FaceGuideOverlay,
  type GuideTone,
  type LivenessState,
  livenessDone,
  livenessScore,
  markCaptured,
  useCamera,
  useFaceDetection,
} from '@hris/face-client';
import type { AttendanceChallenge, LivenessFrameLabel } from '@hris/shared';
import { Button } from '@hris/ui';
import { useEffect, useRef, useState } from 'react';
import { newIdempotencyKey } from '@/lib/hris/attendance-ui';

export interface FlowResult<T> {
  ok?: boolean;
  data?: T;
  error?: string;
  code?: string;
  details?: string[];
}

interface Shot {
  label: LivenessFrameLabel;
  blob: Blob;
}

type Phase = 'idle' | 'preparing' | 'liveness' | 'submitting' | 'done';

export interface FaceCheckFlowProps<T> {
  /** Ambil tantangan (nonce + aksi) dari server. */
  challenge: () => Promise<FlowResult<AttendanceChallenge>>;
  /** Kirim frame; FormData sudah berisi nonce, idempotencyKey, frameLabels, frames. */
  submit: (formData: FormData) => Promise<FlowResult<T>>;
  /** Langkah persiapan (mis. ambil GPS) → field tambahan, atau pesan kesalahan. */
  prepare?: () => Promise<Record<string, string> | { error: string }>;
  onResult: (result: FlowResult<T>) => void;
  startLabel: string;
  /** Mulai otomatis (kiosk) — kamera tetap menyala antar-percobaan. */
  autoStart?: boolean;
  /** Teks di layar saat menunggu. */
  idleHint?: string;
  large?: boolean;
}

/**
 * Alur absen wajah (T-06.01–T-06.03 sisi klien): nonce → kamera → tantangan liveness acak →
 * kirim frame. Tanpa model deteksi di browser, pengguna memotret tiap langkah secara manual.
 */
export function FaceCheckFlow<T>({
  challenge,
  submit,
  prepare,
  onResult,
  startLabel,
  autoStart = false,
  idleHint,
  large = false,
}: FaceCheckFlowProps<T>) {
  const camera = useCamera({ width: 960, height: 720 });
  const active = camera.status === 'active';
  const [phase, setPhase] = useState<Phase>('idle');
  // Kiosk: deteksi juga berjalan saat menunggu, agar tantangan diminta begitu wajah muncul.
  const detection = useFaceDetection(camera.videoRef, {
    enabled: active && (phase === 'liveness' || (autoStart && phase === 'idle')),
  });
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<LivenessState | null>(null);
  const stateRef = useRef<LivenessState | null>(null);
  const shotsRef = useRef<Shot[]>([]);
  const nonceRef = useRef<string | null>(null);
  const extraRef = useRef<Record<string, string>>({});
  const capturingRef = useRef(false);
  const manual = detection.status === 'error';

  async function begin() {
    setError(null);
    setPhase('preparing');
    setMessage('Menyiapkan…');
    if (camera.status !== 'active') void camera.start();
    if (prepare) {
      setMessage('Mengambil lokasi…');
      const extra = await prepare();
      if ('error' in extra) {
        fail(extra.error as string);
        return;
      }
      extraRef.current = extra;
    }
    setMessage('Meminta tantangan…');
    const ch = await challenge();
    if (!ch.ok || !ch.data) {
      fail(ch.error ?? 'Tantangan gagal dibuat. Coba lagi.');
      return;
    }
    nonceRef.current = ch.data.nonce;
    shotsRef.current = [];
    const initial = createLivenessState(ch.data.actions);
    stateRef.current = initial;
    setState(initial);
    setMessage(initial.steps[0]!.instruction);
    setPhase('liveness');
  }

  function fail(text: string) {
    setError(text);
    setPhase('idle');
    setState(null);
    stateRef.current = null;
  }

  useEffect(() => {
    if (autoStart) void camera.start();
    return () => camera.stop();
    // Kamera dinyalakan sekali (kiosk) dan dimatikan saat komponen dilepas.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Kiosk: pesan galat tampil sebentar lalu kembali menunggu wajah berikutnya.
  useEffect(() => {
    if (!autoStart || !error) return;
    const timer = setTimeout(() => setError(null), 4000);
    return () => clearTimeout(timer);
  }, [autoStart, error]);

  async function capture(label: LivenessFrameLabel) {
    capturingRef.current = true;
    try {
      const blob = await camera.capture({ maxSide: 720, quality: 0.85 });
      shotsRef.current = [...shotsRef.current, { label, blob }];
      const next = markCaptured(stateRef.current!, performance.now());
      stateRef.current = next;
      setState(next);
      if (livenessDone(next)) {
        await send(next);
      } else {
        setMessage(next.steps[next.index]!.instruction);
      }
    } catch {
      fail('Foto gagal diambil dari kamera. Coba lagi.');
    } finally {
      capturingRef.current = false;
    }
  }

  // Tiap frame deteksi: majukan state machine liveness.
  useEffect(() => {
    if (autoStart && phase === 'idle' && !error && detection.frame?.faces.length === 1) {
      // Ditunda agar tidak memanggil setState sinkron di dalam effect.
      const timer = setTimeout(() => void begin(), 0);
      return () => clearTimeout(timer);
    }
    const current = stateRef.current;
    if (phase !== 'liveness' || !current || manual || !detection.frame || capturingRef.current)
      return;
    const update = advanceLiveness(current, detection.frame, performance.now());
    stateRef.current = update.state;
    if (update.state.failed) {
      fail(update.state.failed);
      return;
    }
    setMessage(update.message);
    if (update.capture) void capture(update.capture);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detection.frame]);

  async function send(final: LivenessState) {
    setPhase('submitting');
    setMessage('Memverifikasi wajah…');
    const formData = new FormData();
    formData.set('nonce', nonceRef.current!);
    formData.set('frameLabels', shotsRef.current.map((s) => s.label).join(','));
    const score = manual ? null : livenessScore(final);
    if (score !== null) formData.set('clientLiveness', String(score));
    for (const [k, v] of Object.entries(extraRef.current)) formData.set(k, v);
    shotsRef.current.forEach((s, i) => formData.append('frames', s.blob, `frame-${i + 1}.jpg`));
    const key = newIdempotencyKey();
    formData.set('idempotencyKey', key);
    let result = await submit(formData).catch(() => null);
    // Satu kali kirim ulang dengan kunci yang sama bila jaringan putus.
    if (!result) result = await submit(formData).catch(() => null);
    const final2 = result ?? { error: 'Koneksi terputus. Periksa jaringan lalu coba lagi.' };
    setPhase(autoStart ? 'idle' : 'done');
    setState(null);
    stateRef.current = null;
    if (!autoStart) camera.stop();
    onResult(final2);
  }

  const step = state && !livenessDone(state) ? state.steps[state.index] : null;
  const tone: GuideTone =
    phase === 'submitting'
      ? 'success'
      : phase === 'liveness'
        ? state?.hold
          ? 'ready'
          : 'warning'
        : 'idle';
  const overlayMessage =
    phase === 'liveness' && detection.status === 'loading'
      ? 'Menyiapkan deteksi wajah…'
      : manual && step
        ? `${step.instruction} — lalu tekan "Ambil foto"`
        : (message ?? idleHint ?? 'Arahkan wajah ke kamera');
  const cameraError =
    camera.status === 'denied' || camera.status === 'unavailable' || camera.status === 'error'
      ? CAMERA_ERROR_MESSAGE[camera.status]
      : null;
  const busy = phase === 'preparing' || phase === 'liveness' || phase === 'submitting';

  return (
    <div className="space-y-3">
      <div
        className={`relative mx-auto aspect-[4/3] w-full overflow-hidden rounded-xl bg-black ${
          large ? 'max-w-3xl' : 'max-w-lg'
        }`}
      >
        <video
          ref={camera.videoRef}
          className="h-full w-full -scale-x-100 object-cover"
          playsInline
          muted
        />
        {active && phase !== 'idle' && phase !== 'done' ? (
          <FaceGuideOverlay
            tone={tone}
            message={overlayMessage}
            hint={
              state
                ? `Langkah ${Math.min(state.index + 1, state.steps.length)} dari ${state.steps.length}`
                : undefined
            }
          />
        ) : (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center text-white">
            {cameraError ? <p className="text-sm">{cameraError}</p> : null}
            {!cameraError && phase === 'preparing' ? <p className="text-sm">{message}</p> : null}
            {!cameraError && (phase === 'idle' || phase === 'done') && idleHint ? (
              <p className={large ? 'text-xl' : 'text-sm'}>{idleHint}</p>
            ) : null}
            {!autoStart && (phase === 'idle' || phase === 'done') ? (
              <Button size="lg" onClick={() => void begin()}>
                {startLabel}
              </Button>
            ) : null}
          </div>
        )}
      </div>

      {phase === 'liveness' && manual && step ? (
        <div className="flex justify-center">
          <Button onClick={() => void capture(step.label)}>Ambil foto</Button>
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="bg-destructive/10 text-destructive space-y-2 rounded-md p-3 text-sm"
        >
          <p>{error}</p>
          <Button size="sm" variant="outline" onClick={() => void begin()} disabled={busy}>
            Coba lagi
          </Button>
        </div>
      ) : null}
    </div>
  );
}
