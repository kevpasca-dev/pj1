import {
  ATTENDANCE_FLAG_LABEL,
  ATTENDANCE_METHOD_LABEL,
  ATTENDANCE_STATUS_LABEL,
  type AttendanceFlag,
  DAILY_ATTENDANCE_FILTER,
} from '@hris/shared';
import {
  buttonVariants,
  Card,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@hris/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { AccessDenied, Badge, NativeSelect, PageHeader, PageSkeleton } from '@/components/fields';
import { apiFetch, can, requireSession, type Session } from '@/lib/auth/session';
import { resolvePageCompany } from '@/lib/hris/company';
import { formatTime, minuteToTime, STATUS_TONE } from '@/lib/hris/attendance-ui';
import { formatDate, formatDateTime, param, toQuery } from '@/lib/hris/format';
import type {
  AttendanceReviewItem,
  DailyAttendanceMeta,
  DailyAttendanceRow,
} from '@/lib/hris/types';
import { LiveFeed } from './live-feed';
import { ManualDialog } from './manual-dialog';
import { ReviewButtons } from './review-buttons';

export const metadata: Metadata = { title: 'Monitor absensi' };

const FILTER_LABEL: Record<(typeof DAILY_ATTENDANCE_FILTER)[number], string> = {
  all: 'Semua',
  present: 'Hadir',
  late: 'Terlambat',
  absent: 'Tidak hadir',
  not_checked_in: 'Belum absen',
  pending_review: 'Menunggu review',
};

/** "2026-12-12T01:05:00Z" → "08:05" (WIB) untuk input jam. */
const timeInput = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Asia/Jakarta',
      }).format(new Date(iso))
    : undefined;

export default function TeamAttendancePage({ searchParams }: PageProps<'/tim/absensi'>) {
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageHeader
        title="Monitor absensi"
        description="Kehadiran harian tim secara real-time, bukti absen, review absen cadangan, dan koreksi manual."
      />
      <Suspense fallback={<PageSkeleton />}>
        <Monitor searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Monitor({
  searchParams,
}: {
  searchParams: PageProps<'/tim/absensi'>['searchParams'];
}) {
  const session = await requireSession();
  const canRead =
    can(session.claims, 'attendance:read-all') || can(session.claims, 'attendance:read-team');
  if (!canRead) return <AccessDenied />;
  const sp = await searchParams;
  const { companyId, companies } = await resolvePageCompany(session, param(sp.companyId));
  const scopedCompany = session.claims.cmp ? undefined : (companyId ?? undefined);
  const requestedDate = param(sp.tanggal);
  const date =
    requestedDate && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate) ? requestedDate : undefined;
  const requestedFilter = param(sp.filter);
  const filter = DAILY_ATTENDANCE_FILTER.find((f) => f === requestedFilter) ?? 'all';
  const search = param(sp.q);
  const page = Math.max(1, Number(param(sp.page)) || 1);

  const result = await apiFetch<DailyAttendanceRow[]>(
    `/attendance/daily${toQuery({ companyId: scopedCompany, date, filter, search, page, pageSize: 25 })}`,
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
  const rows = result.data;
  const meta = result.meta as unknown as DailyAttendanceMeta;
  const manual = can(session.claims, 'attendance:manual');
  const link = (next: Record<string, string | number | undefined>) =>
    `/tim/absensi${toQuery({ companyId: scopedCompany, tanggal: meta.date, filter, q: search, ...next })}`;
  const cards = [
    { label: 'Karyawan', value: meta.summary.employees, filter: 'all' },
    { label: 'Hadir', value: meta.summary.present, filter: 'present' },
    { label: 'Terlambat', value: meta.summary.late, filter: 'late' },
    { label: 'Belum absen', value: meta.summary.notCheckedIn, filter: 'not_checked_in' },
    { label: 'Tidak hadir', value: meta.summary.absent, filter: 'absent' },
    { label: 'Menunggu review', value: meta.summary.pendingReview, filter: 'pending_review' },
  ] as const;

  return (
    <>
      <form className="flex flex-wrap items-end gap-2">
        {companies.length ? (
          <NativeSelect
            name="companyId"
            defaultValue={companyId ?? undefined}
            aria-label="Perusahaan"
            className="max-w-xs"
          >
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </NativeSelect>
        ) : null}
        <input
          type="date"
          name="tanggal"
          defaultValue={meta.date}
          aria-label="Tanggal"
          className="h-9 rounded-md border px-3 text-sm"
        />
        <input
          type="search"
          name="q"
          defaultValue={search}
          placeholder="Cari nama / NIK"
          aria-label="Cari karyawan"
          className="h-9 rounded-md border px-3 text-sm"
        />
        <input type="hidden" name="filter" value={filter} />
        <button type="submit" className="hover:bg-accent h-9 rounded-md border px-4 text-sm">
          Tampilkan
        </button>
        <span className="text-muted-foreground text-sm">
          {formatDate(meta.date)}
          {meta.holiday ? ` · Libur: ${meta.holiday.name}` : ''}
        </span>
      </form>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {cards.map((c) => (
          <Link key={c.label} href={link({ filter: c.filter, page: undefined })}>
            <Card
              className={`p-3 transition-colors hover:bg-accent ${filter === c.filter ? 'border-primary' : ''}`}
            >
              <p className="text-muted-foreground text-xs">{c.label}</p>
              <p className="text-2xl font-semibold tabular-nums">{c.value}</p>
            </Card>
          </Link>
        ))}
      </div>

      <LiveFeed />

      <Card className="overflow-x-auto">
        <div className="text-muted-foreground px-4 pt-3 text-sm">
          Filter: {FILTER_LABEL[filter]}
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Karyawan</TableHead>
              <TableHead>Shift</TableHead>
              <TableHead>Masuk</TableHead>
              <TableHead>Pulang</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Terakhir</TableHead>
              {manual ? <TableHead className="sr-only">Aksi</TableHead> : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="text-muted-foreground py-8 text-center">
                  Tidak ada data.
                </TableCell>
              </TableRow>
            ) : (
              rows.map((row) => (
                <TableRow key={row.employee.id}>
                  <TableCell>
                    <Link
                      href={`/karyawan/${row.employee.id}`}
                      className="font-medium hover:underline"
                    >
                      {row.employee.fullName}
                    </Link>
                    <div className="text-muted-foreground text-xs">
                      {row.employee.employeeNo} · {row.employee.department?.name ?? '—'}
                    </div>
                  </TableCell>
                  <TableCell className="text-sm">
                    {row.shift
                      ? `${row.shift.code} ${minuteToTime(row.shift.startMinute)}–${minuteToTime(row.shift.endMinute)}`
                      : '—'}
                  </TableCell>
                  <TableCell className="tabular-nums">
                    {formatTime(row.attendance?.checkInAt)}
                  </TableCell>
                  <TableCell className="tabular-nums">
                    {formatTime(row.attendance?.checkOutAt)}
                  </TableCell>
                  <TableCell>
                    {row.attendance ? (
                      <Badge tone={STATUS_TONE[row.attendance.status]}>
                        {ATTENDANCE_STATUS_LABEL[row.attendance.status]}
                        {row.attendance.lateMinutes ? ` +${row.attendance.lateMinutes}m` : ''}
                      </Badge>
                    ) : (
                      <span className="text-muted-foreground text-sm">Belum absen</span>
                    )}
                  </TableCell>
                  <TableCell className="text-xs">
                    {row.lastLog ? (
                      <Link href={`/absensi/log/${row.lastLog.id}`} className="hover:underline">
                        {row.lastLog.type === 'IN' ? 'Masuk' : 'Pulang'}{' '}
                        {formatTime(row.lastLog.occurredAt)} ·{' '}
                        {ATTENDANCE_METHOD_LABEL[row.lastLog.method]}
                        {row.lastLog.result !== 'ACCEPTED' ? (
                          <span
                            className={
                              row.lastLog.result === 'REJECTED'
                                ? 'text-destructive'
                                : 'text-amber-700'
                            }
                          >
                            {' '}
                            ({row.lastLog.result === 'REJECTED' ? 'ditolak' : 'menunggu'})
                          </span>
                        ) : null}
                      </Link>
                    ) : (
                      '—'
                    )}
                  </TableCell>
                  {manual ? (
                    <TableCell>
                      <ManualDialog
                        employeeId={row.employee.id}
                        employeeName={row.employee.fullName}
                        workDate={meta.date}
                        checkIn={timeInput(row.attendance?.checkInAt ?? null)}
                        checkOut={timeInput(row.attendance?.checkOutAt ?? null)}
                      />
                    </TableCell>
                  ) : null}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </Card>

      {meta.totalPages > 1 ? (
        <nav aria-label="Halaman" className="flex items-center justify-between text-sm">
          <span className="text-muted-foreground">
            Halaman {meta.page} dari {meta.totalPages} · {meta.total} karyawan
          </span>
          <div className="flex gap-2">
            {meta.page > 1 ? (
              <Link
                href={link({ page: meta.page - 1 })}
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
              >
                Sebelumnya
              </Link>
            ) : null}
            {meta.page < meta.totalPages ? (
              <Link
                href={link({ page: meta.page + 1 })}
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
              >
                Berikutnya
              </Link>
            ) : null}
          </div>
        </nav>
      ) : null}

      {can(session.claims, 'attendance:review') ? (
        <Suspense fallback={<PageSkeleton />}>
          <ReviewQueue session={session} companyId={scopedCompany} />
        </Suspense>
      ) : null}
    </>
  );
}

async function ReviewQueue({ session, companyId }: { session: Session; companyId?: string }) {
  const result = await apiFetch<AttendanceReviewItem[]>(
    `/attendance/reviews${toQuery({ companyId, pageSize: 50 })}`,
    {},
    session,
  );
  if (!result.ok) return null;
  return (
    <section className="space-y-3" aria-labelledby="review-absen">
      <h2 id="review-absen" className="text-lg font-semibold">
        Absen cadangan menunggu review ({result.data.length})
      </h2>
      {result.data.length === 0 ? (
        <Card className="text-muted-foreground p-6 text-center text-sm">
          Tidak ada absen yang menunggu review.
        </Card>
      ) : (
        <ul className="space-y-3">
          {result.data.map((item) => (
            <li key={item.id}>
              <Card className="flex flex-col gap-4 p-4 sm:flex-row">
                {item.photoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- URL presigned sementara
                  <img
                    src={item.photoUrl}
                    alt={`Selfie ${item.employee.fullName}`}
                    className="h-28 w-28 shrink-0 rounded-md object-cover"
                  />
                ) : (
                  <div className="bg-muted text-muted-foreground flex h-28 w-28 shrink-0 items-center justify-center rounded-md text-xs">
                    Tanpa foto
                  </div>
                )}
                <div className="min-w-0 flex-1 space-y-1 text-sm">
                  <p>
                    <span className="font-medium">{item.employee.fullName}</span>{' '}
                    <span className="text-muted-foreground">{item.employee.employeeNo}</span>
                  </p>
                  <p className="text-muted-foreground">
                    {item.type === 'IN' ? 'Masuk' : 'Pulang'} · {formatDateTime(item.occurredAt)} ·{' '}
                    {ATTENDANCE_METHOD_LABEL[item.method]}
                    {item.distanceM !== null ? ` · ${item.distanceM} m dari lokasi` : ''}
                    {item.workLocation ? ` · ${item.workLocation.name}` : ''}
                  </p>
                  {item.flags.length ? (
                    <div className="flex flex-wrap gap-1">
                      {item.flags.map((f) => (
                        <Badge
                          key={f}
                          tone={
                            f === 'MOCK_LOCATION' || f === 'IMPOSSIBLE_TRAVEL'
                              ? 'danger'
                              : 'neutral'
                          }
                        >
                          {ATTENDANCE_FLAG_LABEL[f as AttendanceFlag] ?? f}
                        </Badge>
                      ))}
                    </div>
                  ) : null}
                  {item.note ? <p>Keterangan: {item.note}</p> : null}
                  <Link href={`/absensi/log/${item.id}`} className="text-primary text-xs underline">
                    Detail bukti
                  </Link>
                </div>
                <ReviewButtons id={item.id} employeeName={item.employee.fullName} />
              </Card>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
