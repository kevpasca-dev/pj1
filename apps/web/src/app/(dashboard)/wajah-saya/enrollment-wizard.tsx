'use client';

import {
  assessFrame,
  CAMERA_ERROR_MESSAGE,
  FaceGuideOverlay,
  type GuideTone,
  useCamera,
  useFaceDetection,
} from '@hris/face-client';
import { FACE_POSE_LABEL, type FacePose } from '@hris/shared';
import { Button } from '@hris/ui';
import { useEffect, useRef, useState, useTransition } from 'react';
import { FormMessage } from '@/components/form-field';
import { enrollFaceAction, type FaceActionState } from '../wajah/actions';

/** Urutan langkah wizard (T-05.10). */
const STEPS: { pose: FacePose; instruction: string }[] = [
  { pose: 'FRONT', instruction: 'Lihat lurus ke kamera' },
  { pose: 'LEFT', instruction: 'Tolehkan kepala sedikit ke kiri Anda' },
  { pose: 'RIGHT', instruction: 'Tolehkan kepala sedikit ke kanan Anda' },
];

/** Frame berturut-turut yang harus "siap" sebelum foto diambil otomatis. */
const STABLE_FRAMES = 6;

interface Shot {
  pose: FacePose;
  blob: Blob;
  url: string;
}

export function EnrollmentWizard({
  employeeId,
  onDone,
}: {
  /** Diisi saat HR mendampingi pendaftaran karyawan lain. */
  employeeId?: string;
  onDone?: (state: FaceActionState) => void;
}) {
  const camera = useCamera();
  const active = camera.status === 'active';
  const detection = useFaceDetection(camera.videoRef, { enabled: active });
  const [shots, setShots] = useState<Shot[]>([]);
  const [result, setResult] = useState<FaceActionState | null>(null);
  const [pending, startTransition] = useTransition();
  const stableRef = useRef(0);
  const capturingRef = useRef(false);

  const step = STEPS[shots.length];
  const finished = shots.length >= STEPS.length;
  const assessment = step && detection.frame ? assessFrame(detection.frame, step.pose) : null;
  // Tanpa deteksi di browser (model gagal dimuat), pengguna memotret manual.
  const manual = detection.status === 'error';

  useEffect(() => {
    if (!step || !assessment || manual) return;
    stableRef.current = assessment.ready ? stableRef.current + 1 : 0;
    if (stableRef.current >= STABLE_FRAMES && !capturingRef.current) {
      stableRef.current = 0;
      void takePhoto(step.pose);
    }
    // takePhoto stabil per render; dipicu oleh frame baru.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detection.frame]);

  useEffect(
    () => () => {
      shots.forEach((s) => URL.revokeObjectURL(s.url));
    },
    // Hanya saat unmount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  async function takePhoto(pose: FacePose) {
    capturingRef.current = true;
    try {
      const blob = await camera.capture({ maxSide: 960, quality: 0.88 });
      setShots((prev) =>
        prev.length < STEPS.length
          ? [...prev, { pose, blob, url: URL.createObjectURL(blob) }]
          : prev,
      );
    } finally {
      capturingRef.current = false;
    }
  }

  function retake(index: number) {
    setShots((prev) => {
      prev.slice(index).forEach((s) => URL.revokeObjectURL(s.url));
      return prev.slice(0, index);
    });
    setResult(null);
    if (!active) void camera.start();
  }

  useEffect(() => {
    if (finished) camera.stop();
  }, [finished, camera]);

  function submit() {
    const formData = new FormData();
    formData.set('poses', shots.map((s) => s.pose).join(','));
    if (employeeId) formData.set('employeeId', employeeId);
    shots.forEach((s, i) => formData.append('photos', s.blob, `wajah-${i + 1}.jpg`));
    startTransition(async () => {
      const response = await enrollFaceAction(formData);
      setResult(response);
      if (response.ok) onDone?.(response);
    });
  }

  const tone: GuideTone = !assessment ? 'idle' : assessment.ready ? 'ready' : 'warning';
  const message =
    detection.status === 'loading'
      ? 'Menyiapkan deteksi wajah…'
      : manual
        ? `${step?.instruction ?? ''} — lalu tekan "Ambil foto"`
        : (assessment?.message ?? 'Arahkan wajah ke kamera');

  return (
    <div className="space-y-4">
      <ol className="flex gap-2" aria-label="Langkah pengambilan foto">
        {STEPS.map((s, i) => (
          <li
            key={s.pose}
            className={`flex-1 rounded-md border px-3 py-2 text-center text-xs ${
              i < shots.length
                ? 'border-emerald-500/50 bg-emerald-500/10'
                : i === shots.length
                  ? 'border-primary bg-primary/10 font-medium'
                  : 'text-muted-foreground'
            }`}
            aria-current={i === shots.length ? 'step' : undefined}
          >
            {i + 1}. {FACE_POSE_LABEL[s.pose]}
          </li>
        ))}
      </ol>

      {!finished ? (
        <div className="relative mx-auto aspect-[4/3] w-full max-w-lg overflow-hidden rounded-xl bg-black">
          {/* Pratinjau dicerminkan agar natural; foto yang dikirim tidak dicerminkan. */}
          <video
            ref={camera.videoRef}
            className="h-full w-full -scale-x-100 object-cover"
            playsInline
            muted
          />
          {active ? (
            <FaceGuideOverlay
              tone={tone}
              message={message}
              quality={manual ? undefined : (assessment?.score ?? 0)}
              hint={
                step
                  ? `Foto ${shots.length + 1} dari ${STEPS.length} — ${step.instruction}`
                  : undefined
              }
            />
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center text-white">
              {camera.status === 'denied' ||
              camera.status === 'unavailable' ||
              camera.status === 'error' ? (
                <p className="text-sm">{CAMERA_ERROR_MESSAGE[camera.status]}</p>
              ) : (
                <p className="text-sm">
                  Pastikan wajah terang, tanpa masker/kacamata hitam, dan hanya Anda di depan
                  kamera.
                </p>
              )}
              <Button onClick={() => void camera.start()} disabled={camera.status === 'starting'}>
                {camera.status === 'starting' ? 'Menyalakan kamera…' : 'Nyalakan kamera'}
              </Button>
            </div>
          )}
        </div>
      ) : null}

      {active && step && manual ? (
        <div className="flex justify-center">
          <Button onClick={() => void takePhoto(step.pose)}>Ambil foto</Button>
        </div>
      ) : null}

      {shots.length ? (
        <ul className="grid grid-cols-3 gap-3">
          {shots.map((s, i) => (
            <li key={s.url} className="space-y-1 text-center">
              {/* eslint-disable-next-line @next/next/no-img-element -- blob URL lokal */}
              <img
                src={s.url}
                alt={`Foto ${FACE_POSE_LABEL[s.pose]}`}
                className="aspect-[4/3] w-full -scale-x-100 rounded-md object-cover"
              />
              <p className="text-xs">{FACE_POSE_LABEL[s.pose]}</p>
              <button
                type="button"
                className="text-primary text-xs underline"
                onClick={() => retake(i)}
                disabled={pending}
              >
                Ulangi dari sini
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {result?.error ? (
        <FormMessage type="error">
          <p>{result.error}</p>
          {result.details?.length ? (
            <ul className="mt-1 list-disc pl-5">
              {result.details.map((d) => (
                <li key={d}>
                  {d.replace(/^photos\.(\d+): /, (_, n: string) => `Foto ${Number(n) + 1}: `)}
                </li>
              ))}
            </ul>
          ) : null}
        </FormMessage>
      ) : null}
      {result?.ok ? <FormMessage type="success">{result.message}</FormMessage> : null}

      {finished && !result?.ok ? (
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={() => retake(0)} disabled={pending}>
            Ulangi semua
          </Button>
          <Button onClick={submit} disabled={pending}>
            {pending ? 'Memproses wajah…' : 'Kirim pendaftaran'}
          </Button>
        </div>
      ) : null}

      <p className="text-muted-foreground text-xs">
        Deteksi di browser hanya untuk panduan. Kualitas foto diperiksa ulang di server.
      </p>
    </div>
  );
}
