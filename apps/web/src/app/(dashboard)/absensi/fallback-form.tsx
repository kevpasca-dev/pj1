'use client';

import {
  CAMERA_ERROR_MESSAGE,
  type CameraStatus,
  useCamera,
  useQrScanner,
} from '@hris/face-client';
import { Button, Input, Label } from '@hris/ui';
import Link from 'next/link';
import { useEffect, useState, useTransition } from 'react';
import { Textarea } from '@/components/fields';
import type { FlowResult } from '@/components/face-check-flow';
import { newIdempotencyKey } from '@/lib/hris/attendance-ui';
import type { AttendanceSubmitResult, AttendanceToday } from '@/lib/hris/types';
import { fallbackAttendanceAction } from './actions';

const QR_PREFIX = 'HRISQR1.';

/**
 * Absen cadangan (T-06.10): PIN pribadi atau pindai QR dinamis di layar kiosk, ditambah selfie.
 * Hasilnya selalu menunggu review atasan/HR.
 */
export function FallbackForm({
  type,
  today,
  onResult,
  prepareLocation,
}: {
  type: 'IN' | 'OUT';
  today: AttendanceToday;
  onResult: (result: FlowResult<AttendanceSubmitResult>) => void;
  prepareLocation: () => Promise<Record<string, string> | { error: string }>;
}) {
  const [method, setMethod] = useState<'PIN' | 'QR'>(today.methods.pinPhoto ? 'PIN' : 'QR');
  const [pin, setPin] = useState('');
  const [note, setNote] = useState('');
  const [qrToken, setQrToken] = useState<string | null>(null);
  const [selfie, setSelfie] = useState<{ blob: Blob; url: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => () => (selfie ? URL.revokeObjectURL(selfie.url) : undefined), [selfie]);

  function submit() {
    setError(null);
    if (method === 'PIN' && !/^\d{6}$/.test(pin)) {
      setError('PIN terdiri dari 6 angka');
      return;
    }
    if (method === 'QR' && !qrToken) {
      setError('Pindai QR di layar kiosk terlebih dahulu');
      return;
    }
    if (!selfie) {
      setError('Ambil selfie terlebih dahulu');
      return;
    }
    startTransition(async () => {
      const location = await prepareLocation();
      // QR membuktikan kehadiran di lokasi → GPS boleh tidak ada.
      if ('error' in location && method === 'PIN') {
        setError(location.error as string);
        return;
      }
      const formData = new FormData();
      formData.set('type', type);
      formData.set('method', method);
      formData.set('idempotencyKey', newIdempotencyKey());
      if (method === 'PIN') formData.set('pin', pin);
      if (method === 'QR' && qrToken) formData.set('qrToken', qrToken);
      if (note.trim()) formData.set('note', note.trim());
      if (!('error' in location)) for (const [k, v] of Object.entries(location)) formData.set(k, v);
      formData.set('photo', selfie.blob, 'selfie.jpg');
      const result = await fallbackAttendanceAction(formData);
      onResult(result);
      if (result.ok) {
        setPin('');
        setQrToken(null);
        setSelfie(null);
        setNote('');
      }
    });
  }

  return (
    <div className="space-y-4">
      <p className="text-muted-foreground text-sm">
        Gunakan bila absen wajah tidak memungkinkan. Absen cadangan akan ditinjau atasan/HR sebelum
        tercatat.
      </p>
      <div className="flex gap-2" role="radiogroup" aria-label="Metode cadangan">
        {today.methods.pinPhoto ? (
          <Button
            type="button"
            size="sm"
            variant={method === 'PIN' ? 'default' : 'outline'}
            onClick={() => setMethod('PIN')}
            role="radio"
            aria-checked={method === 'PIN'}
          >
            PIN + selfie
          </Button>
        ) : null}
        {today.methods.qrPhoto ? (
          <Button
            type="button"
            size="sm"
            variant={method === 'QR' ? 'default' : 'outline'}
            onClick={() => setMethod('QR')}
            role="radio"
            aria-checked={method === 'QR'}
          >
            QR kiosk + selfie
          </Button>
        ) : null}
      </div>

      {method === 'PIN' ? (
        today.pinSet ? (
          <div className="max-w-xs space-y-1">
            <Label htmlFor="attendance-pin">PIN absen</Label>
            <Input
              id="attendance-pin"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              maxLength={6}
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
            />
          </div>
        ) : (
          <p className="text-sm">
            Anda belum membuat PIN absen.{' '}
            <Link href="/profil#pin-absen" className="text-primary underline">
              Buat PIN di Profil
            </Link>
            .
          </p>
        )
      ) : qrToken ? (
        <p className="text-sm">
          QR terbaca ✓{' '}
          <button type="button" className="text-primary underline" onClick={() => setQrToken(null)}>
            Pindai ulang
          </button>
        </p>
      ) : (
        <QrStep onScan={setQrToken} />
      )}

      {selfie ? (
        <div className="space-y-1">
          {/* eslint-disable-next-line @next/next/no-img-element -- blob URL lokal */}
          <img
            src={selfie.url}
            alt="Selfie"
            className="h-40 w-40 -scale-x-100 rounded-md object-cover"
          />
          <button
            type="button"
            className="text-primary text-xs underline"
            onClick={() => setSelfie(null)}
          >
            Ambil ulang
          </button>
        </div>
      ) : method === 'QR' && !qrToken ? null : (
        <SelfieStep onCapture={(blob) => setSelfie({ blob, url: URL.createObjectURL(blob) })} />
      )}

      <div className="max-w-md space-y-1">
        <Label htmlFor="fallback-note">Keterangan (opsional)</Label>
        <Textarea
          id="fallback-note"
          maxLength={500}
          placeholder="Mis. kamera tidak bisa mengenali wajah karena cahaya"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>

      {error ? (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      ) : null}
      <Button onClick={submit} disabled={pending || (method === 'PIN' && !today.pinSet)}>
        {pending ? 'Mengirim…' : `Kirim ${type === 'IN' ? 'check-in' : 'check-out'} cadangan`}
      </Button>
    </div>
  );
}

function QrStep({ onScan }: { onScan: (token: string) => void }) {
  const camera = useCamera({ facingMode: 'environment', width: 1280, height: 720 });
  const scanner = useQrScanner(camera.videoRef, {
    enabled: camera.status === 'active',
    prefix: QR_PREFIX,
  });

  // `camera` berganti identitas tiap render; pakai `stop` (stabil) agar cleanup tidak mematikan
  // kamera setiap kali status berubah.
  const { stop } = camera;
  useEffect(() => {
    if (scanner.value) {
      stop();
      onScan(scanner.value);
    }
  }, [scanner.value, stop, onScan]);
  useEffect(() => stop, [stop]);

  return (
    <CameraBox
      videoRef={camera.videoRef}
      status={camera.status}
      onStart={() => void camera.start()}
      startLabel="Pindai QR kiosk"
      hint="Arahkan kamera ke QR di layar kiosk"
    />
  );
}

function SelfieStep({ onCapture }: { onCapture: (blob: Blob) => void }) {
  const camera = useCamera({ width: 960, height: 720 });
  const { stop } = camera;
  useEffect(() => stop, [stop]);
  return (
    <div className="space-y-2">
      <CameraBox
        videoRef={camera.videoRef}
        status={camera.status}
        onStart={() => void camera.start()}
        startLabel="Nyalakan kamera selfie"
        mirror
      />
      {camera.status === 'active' ? (
        <Button
          type="button"
          variant="outline"
          onClick={async () => {
            const blob = await camera.capture({ maxSide: 720, quality: 0.85 });
            camera.stop();
            onCapture(blob);
          }}
        >
          Ambil selfie
        </Button>
      ) : null}
    </div>
  );
}

function CameraBox({
  videoRef,
  status,
  onStart,
  startLabel,
  hint,
  mirror = false,
}: {
  videoRef: ReturnType<typeof useCamera>['videoRef'];
  status: CameraStatus;
  onStart: () => void;
  startLabel: string;
  hint?: string;
  mirror?: boolean;
}) {
  const failed =
    status === 'denied' || status === 'unavailable' || status === 'error'
      ? CAMERA_ERROR_MESSAGE[status]
      : null;
  return (
    <div className="relative aspect-[4/3] w-full max-w-sm overflow-hidden rounded-xl bg-black">
      <video
        ref={videoRef}
        className={`h-full w-full object-cover ${mirror ? '-scale-x-100' : ''}`}
        playsInline
        muted
      />
      {status !== 'active' ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-white">
          {failed ? <p className="text-sm">{failed}</p> : null}
          <Button size="sm" onClick={onStart} disabled={status === 'starting'}>
            {startLabel}
          </Button>
        </div>
      ) : hint ? (
        <p className="absolute inset-x-0 bottom-0 bg-black/60 p-2 text-center text-xs text-white">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
