'use client';

import { Button } from '@hris/ui';
import QRCode from 'qrcode';
import { useCallback, useEffect, useState } from 'react';
import { FaceCheckFlow, type FlowResult } from '@/components/face-check-flow';
import { formatTime } from '@/lib/hris/attendance-ui';
import type { AttendanceSubmitResult, KioskInfo } from '@/lib/hris/types';
import { kioskChallengeAction, kioskIdentifyAction, kioskQrAction } from '../absensi/actions';

const RESULT_VISIBLE_MS = 5000;

/** Layar kiosk (T-06.11): identifikasi wajah 1:N otomatis + QR dinamis untuk absen cadangan. */
export function KioskScreen({ info }: { info: KioskInfo }) {
  const [result, setResult] = useState<FlowResult<AttendanceSubmitResult> | null>(null);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setResult(null), RESULT_VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [result]);

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <div className="space-y-4">
        <div className="flex items-baseline justify-between">
          <div>
            <p className="text-2xl font-semibold">{info.location.name}</p>
            <p className="text-muted-foreground">{info.company.name}</p>
          </div>
          <p className="text-4xl font-semibold tabular-nums">
            {new Intl.DateTimeFormat('id-ID', {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
              timeZone: info.timeZone,
            }).format(now)}
          </p>
        </div>
        {info.engine !== 'ready' || !info.methods.kiosk ? (
          <p className="bg-destructive/10 text-destructive rounded-md p-4">
            {info.methods.kiosk
              ? 'Layanan pengenalan wajah belum siap. Karyawan dapat memakai QR di samping.'
              : 'Mode kiosk dinonaktifkan oleh perusahaan.'}
          </p>
        ) : (
          <FaceCheckFlow<AttendanceSubmitResult>
            autoStart
            large
            startLabel="Mulai"
            idleHint="Berdiri di depan kamera untuk absen"
            challenge={kioskChallengeAction}
            submit={kioskIdentifyAction}
            onResult={setResult}
          />
        )}
        {result ? <KioskResult result={result} /> : null}
      </div>
      {info.methods.qrPhoto ? <RotatingQr /> : null}
    </div>
  );
}

function KioskResult({ result }: { result: FlowResult<AttendanceSubmitResult> }) {
  if (!result.ok || !result.data) {
    return (
      <div
        role="alert"
        className="bg-destructive/10 text-destructive rounded-xl p-6 text-center text-xl"
      >
        {result.error}
      </div>
    );
  }
  const data = result.data;
  return (
    <div role="status" className="rounded-xl bg-emerald-500/15 p-6 text-center">
      <p className="text-3xl font-semibold">{data.employee?.fullName}</p>
      <p className="text-xl">
        {data.type === 'IN' ? 'Masuk' : 'Pulang'} pukul {formatTime(data.occurredAt)}
      </p>
      <p className="text-muted-foreground">{data.message}</p>
    </div>
  );
}

function RotatingQr() {
  const [qr, setQr] = useState<{ image: string; expiresAt: number; rotateSec: number } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [remaining, setRemaining] = useState(0);

  const load = useCallback(async () => {
    const response = await kioskQrAction();
    if (!response.ok || !response.data) {
      setError(response.error ?? 'QR gagal dimuat');
      return;
    }
    setError(null);
    const image = await QRCode.toDataURL(response.data.token, {
      margin: 1,
      width: 320,
      errorCorrectionLevel: 'M',
    });
    setQr({
      image,
      expiresAt: new Date(response.data.expiresAt).getTime(),
      rotateSec: response.data.rotateSec,
    });
  }, []);

  useEffect(() => {
    // Muat pertama setelah mount (bukan sinkron di dalam effect).
    const first = setTimeout(() => void load(), 0);
    return () => clearTimeout(first);
  }, [load]);

  useEffect(() => {
    if (!qr) return;
    const tick = setInterval(() => {
      const left = Math.max(0, Math.ceil((qr.expiresAt - Date.now()) / 1000));
      setRemaining(left);
      if (left === 0) void load();
    }, 500);
    return () => clearInterval(tick);
  }, [qr, load]);

  return (
    <aside className="space-y-2 rounded-xl border p-4 text-center">
      <h2 className="font-semibold">Absen cadangan</h2>
      <p className="text-muted-foreground text-sm">
        Wajah tidak terbaca? Pindai QR ini dari menu Absensi → Cadangan di ponsel Anda.
      </p>
      {qr ? (
        // eslint-disable-next-line @next/next/no-img-element -- data URL QR lokal
        <img
          src={qr.image}
          alt="QR absen cadangan"
          className="mx-auto w-full max-w-[280px] bg-white p-2"
        />
      ) : (
        <div className="bg-muted mx-auto aspect-square w-full max-w-[280px] animate-pulse rounded" />
      )}
      {error ? (
        <div className="space-y-2">
          <p className="text-destructive text-sm">{error}</p>
          <Button size="sm" variant="outline" onClick={() => void load()}>
            Muat ulang
          </Button>
        </div>
      ) : (
        <p className="text-muted-foreground text-xs tabular-nums">
          Berganti dalam {remaining} detik
        </p>
      )}
    </aside>
  );
}
