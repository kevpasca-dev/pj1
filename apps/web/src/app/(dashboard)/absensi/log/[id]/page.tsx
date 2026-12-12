import {
  ATTENDANCE_FLAG_LABEL,
  ATTENDANCE_LOG_RESULT_LABEL,
  ATTENDANCE_METHOD_LABEL,
  ATTENDANCE_REJECT_MESSAGE,
  type AttendanceFlag,
  type AttendanceRejectReason,
} from '@hris/shared';
import { Card } from '@hris/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { Badge, PageHeader, PageSkeleton } from '@/components/fields';
import { apiFetch, requireSession } from '@/lib/auth/session';
import { RESULT_TONE } from '@/lib/hris/attendance-ui';
import { formatDate, formatDateTime } from '@/lib/hris/format';
import type { AttendanceLogDetail } from '@/lib/hris/types';

export const metadata: Metadata = { title: 'Detail log absen' };

export default function AttendanceLogPage({ params }: PageProps<'/absensi/log/[id]'>) {
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader
        title="Detail log absen"
        description="Bukti percobaan absen: waktu, lokasi, skor, dan foto."
      />
      <Suspense fallback={<PageSkeleton />}>
        <Detail params={params} />
      </Suspense>
    </div>
  );
}

async function Detail({ params }: { params: PageProps<'/absensi/log/[id]'>['params'] }) {
  const session = await requireSession();
  const { id } = await params;
  const result = await apiFetch<AttendanceLogDetail>(
    `/attendance/logs/${encodeURIComponent(id)}`,
    {},
    session,
  );
  if (!result.ok) {
    return (
      <p role="alert" className="text-destructive text-sm">
        {result.error.message}
      </p>
    );
  }
  const log = result.data;
  const rows: [string, React.ReactNode][] = [
    [
      'Karyawan',
      log.employee ? `${log.employee.fullName} (${log.employee.employeeNo})` : 'Tidak dikenali',
    ],
    ['Jenis', log.type === 'IN' ? 'Masuk (check-in)' : 'Pulang (check-out)'],
    ['Waktu', formatDateTime(log.occurredAt)],
    ['Tanggal kerja', formatDate(log.workDate)],
    ['Metode', ATTENDANCE_METHOD_LABEL[log.method]],
    ['Lokasi kerja', log.workLocation?.name ?? '—'],
    [
      'Koordinat',
      log.latitude !== null && log.longitude !== null ? (
        <a
          className="text-primary underline"
          href={`https://www.openstreetmap.org/?mlat=${log.latitude}&mlon=${log.longitude}#map=18/${log.latitude}/${log.longitude}`}
          target="_blank"
          rel="noreferrer"
        >
          {log.latitude.toFixed(6)}, {log.longitude.toFixed(6)}
        </a>
      ) : (
        '—'
      ),
    ],
    ['Akurasi GPS', log.accuracyM !== null ? `±${log.accuracyM} m` : '—'],
    ['Jarak ke lokasi', log.distanceM !== null ? `${log.distanceM} m` : '—'],
    ['Kecocokan wajah', log.faceScore !== null ? `${Math.round(log.faceScore * 100)}%` : '—'],
    ['Skor liveness', log.livenessScore !== null ? `${Math.round(log.livenessScore * 100)}%` : '—'],
    [
      'Perangkat',
      log.device
        ? `${log.device.name}${log.device.isTrusted ? ' (dipercaya)' : ''}`
        : (log.kioskUser?.email ?? '—'),
    ],
    ['IP', log.ip ?? '—'],
    [
      'Ditinjau',
      log.reviewedBy ? `${log.reviewedBy.name} · ${formatDateTime(log.reviewedAt)}` : '—',
    ],
    ['Keterangan', log.note ?? '—'],
  ];

  return (
    <Card className="flex flex-col gap-6 p-4 sm:flex-row">
      <div className="shrink-0">
        {log.photoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- URL presigned sementara
          <img
            src={log.photoUrl}
            alt="Foto bukti absen"
            className="h-56 w-56 rounded-md object-cover"
          />
        ) : (
          <div className="bg-muted text-muted-foreground flex h-56 w-56 items-center justify-center rounded-md p-4 text-center text-xs">
            {log.hasPhoto ? 'Foto tidak tersedia' : 'Tanpa foto (atau sudah melewati masa simpan)'}
          </div>
        )}
      </div>
      <div className="min-w-0 flex-1 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={RESULT_TONE[log.result]}>{ATTENDANCE_LOG_RESULT_LABEL[log.result]}</Badge>
          {log.flags.map((f) => (
            <Badge key={f} tone="neutral">
              {ATTENDANCE_FLAG_LABEL[f as AttendanceFlag] ?? f}
            </Badge>
          ))}
        </div>
        {log.rejectReason ? (
          <p className="text-destructive text-sm">
            {ATTENDANCE_REJECT_MESSAGE[log.rejectReason as AttendanceRejectReason] ??
              log.rejectReason}
          </p>
        ) : null}
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          {rows.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="min-w-0 break-words">{v}</dd>
            </div>
          ))}
        </dl>
        <Link href="/absensi" className="text-primary text-sm underline">
          ← Kembali ke absensi
        </Link>
      </div>
    </Card>
  );
}
