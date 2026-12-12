'use client';

import {
  ATTENDANCE_FLAG_LABEL,
  ATTENDANCE_METHOD_LABEL,
  ATTENDANCE_STATUS_LABEL,
  type AttendanceFlag,
} from '@hris/shared';
import { buttonVariants, Card } from '@hris/ui';
import Link from 'next/link';
import { useState } from 'react';
import { Badge } from '@/components/fields';
import { FaceCheckFlow, type FlowResult } from '@/components/face-check-flow';
import {
  formatDuration,
  formatTime,
  minuteToTime,
  readLocation,
  STATUS_TONE,
} from '@/lib/hris/attendance-ui';
import type { AttendanceSubmitResult, AttendanceToday } from '@/lib/hris/types';
import { attendanceChallengeAction, faceAttendanceAction } from './actions';
import { FallbackForm } from './fallback-form';

type Tab = 'face' | 'fallback';

/** Panel absen hari ini (T-06.13): status, tombol check-in/out wajah, absen cadangan. */
export function AttendancePanel({ today }: { today: AttendanceToday }) {
  const faceReady =
    today.methods.face && today.face.status === 'ACTIVE' && today.face.engine === 'ready';
  const fallbackAvailable = today.methods.pinPhoto || today.methods.qrPhoto;
  const [tab, setTab] = useState<Tab>(faceReady || !fallbackAvailable ? 'face' : 'fallback');
  const [result, setResult] = useState<FlowResult<AttendanceSubmitResult> | null>(null);
  const type = today.nextAction === 'OUT' ? 'OUT' : 'IN';
  const { schedule, attendance } = today;

  async function prepareLocation(): Promise<Record<string, string> | { error: string }> {
    try {
      const location = await readLocation();
      return {
        latitude: String(location.latitude),
        longitude: String(location.longitude),
        accuracy: String(location.accuracy),
      };
    } catch (error) {
      // Lokasi wajib kecuali hari WFH; server memutuskan.
      if (schedule.remote.allowed) return {};
      return { error: (error as Error).message };
    }
  }

  return (
    <div className="space-y-4">
      <Card className="grid gap-4 p-4 sm:grid-cols-3">
        <div>
          <p className="text-muted-foreground text-xs">Jadwal hari ini</p>
          {schedule.shift ? (
            <p className="font-medium">
              {schedule.shift.name} · {minuteToTime(schedule.shift.startMinute)}–
              {minuteToTime(schedule.shift.endMinute)}
            </p>
          ) : (
            <p className="font-medium">
              {schedule.holiday ? `Libur: ${schedule.holiday.name}` : 'Tidak ada jadwal kerja'}
            </p>
          )}
          {schedule.remote.allowed ? <Badge tone="info">Boleh WFH</Badge> : null}
        </div>
        <div>
          <p className="text-muted-foreground text-xs">Masuk / Pulang</p>
          <p className="font-medium tabular-nums">
            {formatTime(attendance?.checkInAt)} / {formatTime(attendance?.checkOutAt)}
          </p>
          {attendance ? (
            <Badge tone={STATUS_TONE[attendance.status]}>
              {ATTENDANCE_STATUS_LABEL[attendance.status]}
              {attendance.lateMinutes ? ` ${attendance.lateMinutes} menit` : ''}
            </Badge>
          ) : null}
        </div>
        <div>
          <p className="text-muted-foreground text-xs">Lokasi kerja</p>
          <p className="font-medium">{today.workLocation?.name ?? 'Belum ditentukan'}</p>
          {attendance?.workMinutes ? (
            <p className="text-muted-foreground text-xs">
              Durasi {formatDuration(attendance.workMinutes)}
            </p>
          ) : null}
        </div>
      </Card>

      {today.pending.length ? (
        <p className="rounded-md bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
          {today.pending.length} absen menunggu review atasan/HR.
        </p>
      ) : null}

      {today.device.bindingEnabled && !today.device.trusted ? (
        <p className="bg-destructive/10 text-destructive rounded-md px-3 py-2 text-sm">
          Perangkat ini belum disetujui HR untuk absen. Hubungi HR atau gunakan perangkat terdaftar.
        </p>
      ) : null}

      {today.nextAction === 'DONE' ? (
        <Card className="p-6 text-center">
          <p className="text-lg font-medium">Absensi hari ini sudah lengkap. Terima kasih!</p>
        </Card>
      ) : (
        <Card className="space-y-4 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">{type === 'IN' ? 'Check-in' : 'Check-out'}</h2>
            <nav className="flex gap-1" aria-label="Metode absen">
              <button
                type="button"
                onClick={() => setTab('face')}
                aria-current={tab === 'face' ? 'page' : undefined}
                className={buttonVariants({
                  variant: tab === 'face' ? 'default' : 'outline',
                  size: 'sm',
                })}
              >
                Wajah
              </button>
              {fallbackAvailable ? (
                <button
                  type="button"
                  onClick={() => setTab('fallback')}
                  aria-current={tab === 'fallback' ? 'page' : undefined}
                  className={buttonVariants({
                    variant: tab === 'fallback' ? 'default' : 'outline',
                    size: 'sm',
                  })}
                >
                  Cadangan (PIN/QR)
                </button>
              ) : null}
            </nav>
          </div>

          {tab === 'face' ? (
            faceReady ? (
              <FaceCheckFlow<AttendanceSubmitResult>
                key={type}
                startLabel={type === 'IN' ? 'Mulai check-in' : 'Mulai check-out'}
                idleHint="Ikuti instruksi di layar: lihat ke kamera lalu lakukan gerakan yang diminta."
                prepare={prepareLocation}
                challenge={attendanceChallengeAction}
                submit={(formData) => faceAttendanceAction(type, formData)}
                onResult={setResult}
              />
            ) : (
              <FaceUnavailable today={today} />
            )
          ) : (
            <FallbackForm
              type={type}
              today={today}
              onResult={setResult}
              prepareLocation={prepareLocation}
            />
          )}
        </Card>
      )}

      {result ? <ResultCard result={result} /> : null}
    </div>
  );
}

function FaceUnavailable({ today }: { today: AttendanceToday }) {
  if (!today.methods.face) {
    return (
      <p className="text-muted-foreground text-sm">Absen wajah dinonaktifkan oleh perusahaan.</p>
    );
  }
  if (today.face.engine !== 'ready') {
    return (
      <p className="text-muted-foreground text-sm">
        Layanan pengenalan wajah sedang tidak tersedia. Gunakan absen cadangan (PIN/QR).
      </p>
    );
  }
  return (
    <div className="space-y-2 text-sm">
      <p>
        {today.face.status === 'PENDING'
          ? 'Pendaftaran wajah Anda masih menunggu persetujuan HR.'
          : 'Wajah Anda belum terdaftar.'}
      </p>
      <Link href="/wajah-saya" className={buttonVariants({ size: 'sm' })}>
        Buka Wajah Saya
      </Link>
    </div>
  );
}

export function ResultCard({ result }: { result: FlowResult<AttendanceSubmitResult> }) {
  if (!result.ok || !result.data) {
    return (
      <div role="alert" className="bg-destructive/10 text-destructive rounded-xl border p-4">
        <p className="font-medium">Absen gagal</p>
        <p className="text-sm">{result.error}</p>
        {result.details?.length ? (
          <ul className="mt-1 list-disc pl-5 text-xs">
            {result.details.map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ul>
        ) : null}
      </div>
    );
  }
  const data = result.data;
  const pending = data.result === 'PENDING_REVIEW';
  return (
    <div
      role="status"
      className={`rounded-xl border p-4 ${pending ? 'bg-amber-500/10' : 'bg-emerald-500/10'}`}
    >
      <p className="font-medium">{data.message}</p>
      <p className="text-muted-foreground text-sm">
        {data.type === 'IN' ? 'Masuk' : 'Pulang'} {formatTime(data.occurredAt)} WIB ·{' '}
        {ATTENDANCE_METHOD_LABEL[data.method]}
        {data.faceScore !== null ? ` · kecocokan ${Math.round(data.faceScore * 100)}%` : ''}
      </p>
      {data.flags.length ? (
        <div className="mt-2 flex flex-wrap gap-1">
          {data.flags.map((f) => (
            <Badge key={f} tone="neutral">
              {ATTENDANCE_FLAG_LABEL[f as AttendanceFlag] ?? f}
            </Badge>
          ))}
        </div>
      ) : null}
    </div>
  );
}
