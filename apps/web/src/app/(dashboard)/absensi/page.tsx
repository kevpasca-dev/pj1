import {
  ATTENDANCE_LOG_RESULT_LABEL,
  ATTENDANCE_METHOD_LABEL,
  ATTENDANCE_REJECT_MESSAGE,
  ATTENDANCE_STATUS_LABEL,
  type AttendanceRejectReason,
  type AttendanceStatus,
} from '@hris/shared';
import { buttonVariants, Card } from '@hris/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { AccessDenied, Badge, PageHeader, PageSkeleton } from '@/components/fields';
import { apiFetch, can, requireSession } from '@/lib/auth/session';
import {
  formatDuration,
  formatTime,
  RESULT_TONE,
  STATUS_CELL,
  STATUS_TONE,
} from '@/lib/hris/attendance-ui';
import { formatDateTime, param, toQuery } from '@/lib/hris/format';
import type { AttendanceHistory, AttendanceToday } from '@/lib/hris/types';
import { AttendancePanel } from './attendance-panel';

export const metadata: Metadata = { title: 'Absensi saya' };

const WEEKDAYS = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];
const monthLabel = (month: string) =>
  new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${month}-01T00:00:00Z`),
  );
const shiftMonth = (month: string, delta: number) => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

export default function AttendancePage({ searchParams }: PageProps<'/absensi'>) {
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        title="Absensi saya"
        description="Absen dengan wajah: verifikasi lokasi, tantangan gerakan acak, lalu pencocokan wajah."
      />
      <Suspense fallback={<PageSkeleton />}>
        <Today />
      </Suspense>
      <Suspense fallback={<PageSkeleton />}>
        <History searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Today() {
  const session = await requireSession();
  if (!can(session.claims, 'attendance:self')) return <AccessDenied />;
  const today = await apiFetch<AttendanceToday>('/attendance/today', {}, session);
  if (!today.ok) {
    return (
      <p role="alert" className="text-destructive text-sm">
        {today.error.message}
      </p>
    );
  }
  return <AttendancePanel today={today.data} />;
}

async function History({ searchParams }: { searchParams: PageProps<'/absensi'>['searchParams'] }) {
  const session = await requireSession();
  if (!can(session.claims, 'attendance:self')) return null;
  const sp = await searchParams;
  const requested = param(sp.bulan);
  const month = requested && /^\d{4}-\d{2}$/.test(requested) ? requested : undefined;
  const result = await apiFetch<AttendanceHistory>(
    `/attendance/history${toQuery({ month })}`,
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
  const history = result.data;
  const firstWeekday = (new Date(`${history.days[0]!.date}T00:00:00Z`).getUTCDay() + 6) % 7;
  const canCorrect = can(session.claims, 'request:self');
  const counts = history.summary.byStatus;

  return (
    <section className="space-y-4" aria-labelledby="riwayat">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="riwayat" className="text-lg font-semibold">
          Riwayat {monthLabel(history.month)}
        </h2>
        <nav className="flex gap-1" aria-label="Bulan">
          <Link
            href={`/absensi${toQuery({ bulan: shiftMonth(history.month, -1) })}`}
            className={buttonVariants({ variant: 'outline', size: 'sm' })}
          >
            ← Sebelumnya
          </Link>
          <Link
            href={`/absensi${toQuery({ bulan: shiftMonth(history.month, 1) })}`}
            className={buttonVariants({ variant: 'outline', size: 'sm' })}
          >
            Berikutnya →
          </Link>
        </nav>
      </div>

      <div className="flex flex-wrap gap-2 text-sm">
        {(Object.entries(counts) as [AttendanceStatus, number][]).map(([status, n]) => (
          <Badge key={status} tone={STATUS_TONE[status]}>
            {ATTENDANCE_STATUS_LABEL[status]}: {n}
          </Badge>
        ))}
        <Badge tone="neutral">Total kerja {formatDuration(history.summary.workMinutes)}</Badge>
        {history.summary.lateMinutes ? (
          <Badge tone="warning">Terlambat {history.summary.lateMinutes} menit</Badge>
        ) : null}
      </div>

      <Card className="p-3">
        <div className="grid grid-cols-7 gap-1 text-center text-xs">
          {WEEKDAYS.map((d) => (
            <div key={d} className="text-muted-foreground py-1 font-medium">
              {d}
            </div>
          ))}
          {Array.from({ length: firstWeekday }, (_, i) => (
            <div key={`kosong-${i}`} />
          ))}
          {history.days.map((day) => {
            const status = day.attendance?.status;
            const title = [
              day.date,
              status ? ATTENDANCE_STATUS_LABEL[status] : null,
              day.holiday?.name,
              day.shift ? day.shift.name : day.isFuture ? null : 'Tanpa jadwal',
              day.pendingReview ? 'Menunggu review' : null,
            ]
              .filter(Boolean)
              .join(' · ');
            const cellClass = `block min-h-16 rounded-md border p-1 text-left ${
              status ? STATUS_CELL[status] : day.holiday ? 'bg-muted' : ''
            } ${day.isFuture ? 'opacity-50' : ''}`;
            const content = (
              <>
                <div className="font-medium">{Number(day.date.slice(8))}</div>
                {day.attendance ? (
                  <div className="tabular-nums">
                    {formatTime(day.attendance.checkInAt)}
                    <br />
                    {formatTime(day.attendance.checkOutAt)}
                  </div>
                ) : day.holiday ? (
                  <div className="truncate">{day.holiday.name}</div>
                ) : null}
                {day.pendingReview ? <div className="text-amber-700">⏳</div> : null}
              </>
            );
            return canCorrect && !day.isFuture ? (
              <Link
                key={day.date}
                href={`/pengajuan/koreksi?tanggal=${day.date}`}
                title={`${title} · klik untuk mengajukan koreksi`}
                className={`${cellClass} hover:border-primary focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none`}
              >
                {content}
              </Link>
            ) : (
              <div key={day.date} title={title} className={cellClass}>
                {content}
              </div>
            );
          })}
        </div>
      </Card>

      {canCorrect ? (
        <p className="text-muted-foreground text-xs">
          Ada jam yang terlewat atau salah? Klik tanggal di kalender untuk mengajukan koreksi.
        </p>
      ) : null}

      <h3 className="font-semibold">Log percobaan absen</h3>
      {history.logs.length === 0 ? (
        <p className="text-muted-foreground text-sm">Belum ada log pada bulan ini.</p>
      ) : (
        <ul className="divide-y rounded-xl border">
          {history.logs.map((log) => (
            <li
              key={log.id}
              className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm"
            >
              <div className="min-w-0">
                <span className="font-medium">{log.type === 'IN' ? 'Masuk' : 'Pulang'}</span>{' '}
                <span className="text-muted-foreground">
                  {formatDateTime(log.occurredAt)} · {ATTENDANCE_METHOD_LABEL[log.method]}
                </span>
                {log.rejectReason ? (
                  <p className="text-destructive text-xs">
                    {ATTENDANCE_REJECT_MESSAGE[log.rejectReason as AttendanceRejectReason] ??
                      log.rejectReason}
                  </p>
                ) : null}
              </div>
              <div className="flex items-center gap-2">
                <Badge tone={RESULT_TONE[log.result]}>
                  {ATTENDANCE_LOG_RESULT_LABEL[log.result]}
                </Badge>
                <Link href={`/absensi/log/${log.id}`} className="text-primary text-xs underline">
                  Detail
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
