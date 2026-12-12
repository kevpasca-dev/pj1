import { formatDuration } from '@hris/shared';
import {
  buttonVariants,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@hris/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { BarList } from '@/components/charts/bar-list';
import { LineChart } from '@/components/charts/line-chart';
import { Badge } from '@/components/fields';
import { apiFetch, can, getCurrentUser, requireSession, type Session } from '@/lib/auth/session';
import { formatTime, minuteToTime, STATE_TONE } from '@/lib/hris/attendance-ui';
import { resolvePageCompany } from '@/lib/hris/company';
import { formatDate, param, toQuery } from '@/lib/hris/format';
import type {
  AttendanceToday,
  DailyReportRow,
  DashboardOverview,
  LeaveBalanceSummary,
  MyDashboard,
} from '@/lib/hris/types';
import { CheckinMapLoader } from './checkin-map-loader';

export const metadata: Metadata = { title: 'Dasbor' };

export default function DashboardPage({ searchParams }: PageProps<'/dashboard'>) {
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <Suspense fallback={<div className="bg-muted h-12 animate-pulse rounded-xl" />}>
        <Welcome />
      </Suspense>
      <Suspense fallback={<div className="bg-muted h-40 animate-pulse rounded-xl" />}>
        <Personal />
      </Suspense>
      <Suspense fallback={<div className="bg-muted h-96 animate-pulse rounded-xl" />}>
        <Overview searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

function greeting(): string {
  const hour = Number(
    new Intl.DateTimeFormat('id-ID', {
      hour: 'numeric',
      hourCycle: 'h23',
      timeZone: 'Asia/Jakarta',
    }).format(new Date()),
  );
  if (hour < 11) return 'Selamat pagi';
  if (hour < 15) return 'Selamat siang';
  if (hour < 18) return 'Selamat sore';
  return 'Selamat malam';
}

async function Welcome() {
  const user = await getCurrentUser();
  const name = user.employee?.fullName ?? user.email;
  return (
    <div>
      <h1 className="text-2xl font-semibold">
        {greeting()}, {name.split(' ')[0]}
      </h1>
      <p className="text-muted-foreground text-sm">
        {user.roleName}
        {user.employee ? ` · NIK ${user.employee.employeeNo}` : ''}
      </p>
    </div>
  );
}

function Stat({
  label,
  value,
  hint,
  href,
}: {
  label: string;
  value: string | number;
  hint?: string;
  href?: string;
}) {
  const body = (
    <Card className={`p-3 ${href ? 'hover:bg-accent transition-colors' : ''}`}>
      <p className="text-muted-foreground text-xs">{label}</p>
      <p className="text-2xl font-semibold tabular-nums">{value}</p>
      {hint ? <p className="text-muted-foreground text-xs">{hint}</p> : null}
    </Card>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

// ------------------------------------------------------------------ karyawan (T-09.02)

const PHASE_TEXT: Record<AttendanceToday['schedule']['phase'], string> = {
  BEFORE_WINDOW: 'Belum waktunya absen masuk',
  CHECK_IN_OPEN: 'Absen masuk sudah dibuka',
  IN_SHIFT: 'Sedang jam kerja',
  AFTER_SHIFT: 'Jam kerja sudah selesai',
  NO_SHIFT: 'Tidak ada jadwal hari ini',
};

async function Personal() {
  const session = await requireSession();
  if (!session.claims.emp || !can(session.claims, 'attendance:self')) return null;
  const [today, me, leave] = await Promise.all([
    apiFetch<AttendanceToday>('/attendance/today', {}, session),
    apiFetch<MyDashboard>('/dashboard/me', {}, session),
    can(session.claims, 'request:self')
      ? apiFetch<LeaveBalanceSummary>('/leave-balances/me', {}, session)
      : null,
  ]);
  const t = today.ok ? today.data : null;
  const m = me.ok ? me.data : null;
  const recap = m?.month.recap ?? null;
  const shift = t?.schedule.shift;
  const action = t
    ? t.nextAction === 'IN'
      ? 'Absen masuk'
      : t.nextAction === 'OUT'
        ? 'Absen pulang'
        : null
    : null;

  return (
    <section className="space-y-3" aria-labelledby="personal-title">
      <h2 id="personal-title" className="text-lg font-semibold">
        Absensi saya
      </h2>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardDescription>
              Hari ini{t ? ` · ${formatDate(t.schedule.workDate)}` : ''}
            </CardDescription>
            <CardTitle className="text-lg">
              {t?.schedule.holiday
                ? `Libur: ${t.schedule.holiday.name}`
                : t
                  ? PHASE_TEXT[t.schedule.phase]
                  : 'Status tidak tersedia'}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {shift ? (
              <p className="text-muted-foreground">
                Shift {shift.name}: {minuteToTime(shift.startMinute)}–
                {minuteToTime(shift.endMinute)}
              </p>
            ) : null}
            <div className="flex gap-6">
              <div>
                <p className="text-muted-foreground text-xs">Masuk</p>
                <p className="font-medium tabular-nums">{formatTime(t?.attendance?.checkInAt)}</p>
              </div>
              <div>
                <p className="text-muted-foreground text-xs">Pulang</p>
                <p className="font-medium tabular-nums">{formatTime(t?.attendance?.checkOutAt)}</p>
              </div>
              {t?.attendance?.lateMinutes ? (
                <div>
                  <p className="text-muted-foreground text-xs">Terlambat</p>
                  <p className="font-medium">{formatDuration(t.attendance.lateMinutes)}</p>
                </div>
              ) : null}
            </div>
            {action && t?.schedule.phase !== 'NO_SHIFT' ? (
              <Link href="/absensi" className={buttonVariants({ size: 'sm' })}>
                {action}
              </Link>
            ) : (
              <Link href="/absensi" className={buttonVariants({ size: 'sm', variant: 'outline' })}>
                Buka absensi
              </Link>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardDescription>Bulan ini{m ? ` · s.d. ${formatDate(m.today)}` : ''}</CardDescription>
            <CardTitle className="text-lg">
              {recap?.attendanceRate !== null && recap?.attendanceRate !== undefined
                ? `${recap.attendanceRate.toLocaleString('id-ID')}% hadir`
                : 'Ringkasan kehadiran'}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {recap ? (
              <dl className="grid grid-cols-3 gap-2 text-sm">
                {[
                  ['Hadir', recap.present],
                  ['Terlambat', recap.late],
                  ['Tidak hadir', recap.absent],
                  ['Cuti/izin', recap.leave + recap.permit + recap.sick + recap.businessTrip],
                  ['Lembur', recap.overtimeMinutes ? formatDuration(recap.overtimeMinutes) : '0'],
                  ['Hari kerja', recap.workingDays],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-muted-foreground text-xs">{label}</dt>
                    <dd className="font-medium tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="text-muted-foreground text-sm">Belum ada data.</p>
            )}
            <Link
              href="/absensi/log"
              className="text-primary mt-3 inline-block text-xs hover:underline"
            >
              Riwayat absensi →
            </Link>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardDescription>Cuti & pengajuan</CardDescription>
            <CardTitle className="text-lg">
              {m?.pendingRequests.total
                ? `${m.pendingRequests.total} pengajuan menunggu`
                : 'Tidak ada pengajuan menunggu'}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {leave?.ok
              ? leave.data.items
                  .filter((i) => i.limited)
                  .slice(0, 3)
                  .map((i) => (
                    <p key={i.leaveType.id} className="flex justify-between">
                      <span>{i.leaveType.name}</span>
                      <span className="font-medium tabular-nums">{i.available ?? '—'} hari</span>
                    </p>
                  ))
              : null}
            {m?.upcomingHolidays.length ? (
              <p className="text-muted-foreground text-xs">
                Libur terdekat: {m.upcomingHolidays[0]!.name} (
                {formatDate(m.upcomingHolidays[0]!.date)})
              </p>
            ) : null}
            {can(session.claims, 'request:self') ? (
              <Link href="/pengajuan" className="text-primary inline-block text-xs hover:underline">
                Pengajuan saya →
              </Link>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ HR & manager (T-09.01)

const TREND_SERIES = [
  { key: 'present', label: 'Hadir', color: 'var(--viz-series-1)' },
  { key: 'late', label: 'Terlambat', color: 'var(--viz-series-2)' },
  { key: 'absent', label: 'Tidak hadir', color: 'var(--viz-series-3)' },
];

function EmployeeLine({ row, right }: { row: DailyReportRow; right: React.ReactNode }) {
  return (
    <li className="flex items-center justify-between gap-2 py-1.5 text-sm">
      <span className="min-w-0">
        <span className="block truncate font-medium">{row.employee.fullName}</span>
        <span className="text-muted-foreground block truncate text-xs">
          {row.employee.employeeNo}
          {row.employee.department ? ` · ${row.employee.department}` : ''}
        </span>
      </span>
      {right}
    </li>
  );
}

async function Overview({
  searchParams,
}: {
  searchParams: PageProps<'/dashboard'>['searchParams'];
}) {
  const session = await requireSession();
  const hr = can(session.claims, 'attendance:read-all');
  const team = !hr && can(session.claims, 'attendance:read-team');
  if (!hr && !team) return null;
  let companies: Awaited<ReturnType<typeof resolvePageCompany>>['companies'] = [];
  let companyId: string | null = null;
  if (hr) {
    const sp = await searchParams;
    ({ companyId, companies } = await resolvePageCompany(session, param(sp.companyId)));
  }
  const scopedCompany = hr && !session.claims.cmp ? (companyId ?? undefined) : undefined;
  const result = await apiFetch<DashboardOverview>(
    hr ? `/dashboard/hr${toQuery({ companyId: scopedCompany })}` : '/dashboard/team',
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
  return (
    <OverviewView
      data={result.data}
      hr={hr}
      session={session}
      companies={companies}
      companyId={companyId}
    />
  );
}

function OverviewView({
  data,
  hr,
  session,
  companies,
  companyId,
}: {
  data: DashboardOverview;
  hr: boolean;
  session: Session;
  companies: { id: string; name: string }[];
  companyId: string | null;
}) {
  const s = data.summary;
  const rate =
    s.present + s.absent + s.notCheckedIn > 0
      ? Math.round((s.present / (s.present + s.absent + s.notCheckedIn)) * 100)
      : null;
  const monitor = (filter: string) =>
    `/tim/absensi${toQuery({ filter, companyId: hr && !session.claims.cmp ? companyId : undefined })}`;
  const pending = [
    data.pending.approvals !== null
      ? { label: 'Pengajuan menunggu', value: data.pending.approvals, href: '/tim/persetujuan' }
      : null,
    data.pending.attendanceReviews !== null
      ? {
          label: 'Absen perlu review',
          value: data.pending.attendanceReviews,
          href: monitor('pending_review'),
        }
      : null,
    data.pending.faceReviews !== null
      ? { label: 'Wajah perlu verifikasi', value: data.pending.faceReviews, href: '/wajah' }
      : null,
  ].filter((p) => p !== null);

  return (
    <section className="space-y-4" aria-labelledby="overview-title">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id="overview-title" className="text-lg font-semibold">
            {hr ? 'Kehadiran perusahaan' : 'Kehadiran tim'}
          </h2>
          <p className="text-muted-foreground text-sm">
            {data.company.name} · {formatDate(data.date)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {companies.length > 1 ? (
            <form className="flex gap-2">
              <select
                name="companyId"
                defaultValue={companyId ?? undefined}
                aria-label="Perusahaan"
                className="h-9 rounded-md border bg-transparent px-2 text-sm"
              >
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <button type="submit" className="hover:bg-accent h-9 rounded-md border px-3 text-sm">
                Ganti
              </button>
            </form>
          ) : null}
          {can(session.claims, 'report:read') ? (
            <Link href="/laporan" className={buttonVariants({ size: 'sm', variant: 'outline' })}>
              Laporan
            </Link>
          ) : null}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Karyawan" value={s.employees} hint={`${s.employees - s.off} terjadwal`} />
        <Stat
          label="Hadir"
          value={s.present}
          hint={rate !== null ? `${rate}% dari terjadwal` : undefined}
          href={monitor('present')}
        />
        <Stat label="Terlambat" value={s.late} href={monitor('late')} />
        <Stat label="Belum absen" value={s.notCheckedIn} href={monitor('not_checked_in')} />
        <Stat label="Tidak hadir" value={s.absent} href={monitor('absent')} />
        <Stat label="Cuti/izin" value={s.excused} />
      </div>

      {pending.length ? (
        <div className="flex flex-wrap gap-2">
          {pending.map((p) => (
            <Link
              key={p.label}
              href={p.href}
              className="hover:bg-accent flex items-center gap-2 rounded-full border px-3 py-1 text-sm"
            >
              {p.label}
              <Badge tone={p.value ? 'warning' : 'neutral'}>{p.value}</Badge>
            </Link>
          ))}
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Tren 30 hari</CardTitle>
            <CardDescription>Jumlah karyawan per status kehadiran harian.</CardDescription>
          </CardHeader>
          <CardContent>
            <LineChart title="Tren kehadiran 30 hari" data={data.trend} series={TREND_SERIES} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Terlambat hari ini</CardTitle>
            <CardDescription>Urut dari keterlambatan terlama.</CardDescription>
          </CardHeader>
          <CardContent>
            {data.lateToday.length ? (
              <ul className="divide-y">
                {data.lateToday.map((row) => (
                  <EmployeeLine
                    key={row.employee.id}
                    row={row}
                    right={<Badge tone="warning">{formatDuration(row.lateMinutes)}</Badge>}
                  />
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground text-sm">Tidak ada yang terlambat.</p>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Belum absen</CardTitle>
            <CardDescription>Shift sudah dimulai, belum check-in.</CardDescription>
          </CardHeader>
          <CardContent>
            {data.notCheckedIn.length ? (
              <ul className="divide-y">
                {data.notCheckedIn.map((row) => (
                  <EmployeeLine
                    key={row.employee.id}
                    row={row}
                    right={
                      <span className="text-muted-foreground text-xs tabular-nums">
                        {row.shift ? `mulai ${minuteToTime(row.shift.startMinute)}` : ''}
                      </span>
                    }
                  />
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground text-sm">Semua yang terjadwal sudah absen.</p>
            )}
          </CardContent>
        </Card>

        {data.departments ? (
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle className="text-base">Kehadiran per departemen</CardTitle>
              <CardDescription>Persentase hadir dari karyawan terjadwal hari ini.</CardDescription>
            </CardHeader>
            <CardContent>
              <BarList
                title="Persentase hadir per departemen"
                max={100}
                format={(v) => `${v}%`}
                items={data.departments.map((d) => {
                  const base = d.present + d.absent + d.notCheckedIn;
                  return {
                    label: d.name,
                    value: base ? Math.round((d.present / base) * 100) : 0,
                    hint: `${d.present}/${base} hadir · ${d.late} terlambat`,
                  };
                })}
              />
            </CardContent>
          </Card>
        ) : null}

        {data.team ? (
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle className="text-base">Anggota tim hari ini</CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="grid gap-x-6 sm:grid-cols-2">
                {data.team.map((row) => (
                  <EmployeeLine
                    key={row.employee.id}
                    row={row}
                    right={
                      <span className="flex items-center gap-2 text-xs tabular-nums">
                        {row.checkInAt ? formatTime(row.checkInAt) : ''}
                        <Badge tone={STATE_TONE[row.state]}>{row.stateLabel}</Badge>
                      </span>
                    }
                  />
                ))}
              </ul>
            </CardContent>
          </Card>
        ) : null}
      </div>

      {data.map ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Peta absen hari ini</CardTitle>
            <CardDescription>Titik GPS percobaan absen dan radius lokasi kerja.</CardDescription>
          </CardHeader>
          <CardContent>
            <CheckinMapLoader points={data.map.points} locations={data.map.locations} />
          </CardContent>
        </Card>
      ) : null}
    </section>
  );
}
