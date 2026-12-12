import { ATTENDANCE_STATUS_LABEL, CORRECTION_BACKDATE_MAX_DAYS } from '@hris/shared';
import { Button, Card, Input, Label } from '@hris/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { AccessDenied, Badge, PageHeader, PageSkeleton } from '@/components/fields';
import { apiFetch, can, requireSession } from '@/lib/auth/session';
import { formatTime, minuteToTime, STATUS_TONE } from '@/lib/hris/attendance-ui';
import { formatDate, param } from '@/lib/hris/format';
import type { AttendanceHistory } from '@/lib/hris/types';
import { CorrectionForm } from './correction-form';

export const metadata: Metadata = { title: 'Koreksi absensi' };

const jakartaToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const timeInput = (iso: string | null | undefined, timeZone: string) =>
  iso
    ? new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone }).format(
        new Date(iso),
      )
    : '';

export default function CorrectionPage({ searchParams }: PageProps<'/pengajuan/koreksi'>) {
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageHeader
        title="Koreksi absensi"
        description={`Ajukan jam masuk/pulang yang benar bila absen terlewat atau salah (maks. ${CORRECTION_BACKDATE_MAX_DAYS} hari ke belakang).`}
        actions={
          <Link href="/pengajuan?tab=koreksi" className="text-primary text-sm underline">
            ← Pengajuan saya
          </Link>
        }
      />
      <Suspense fallback={<PageSkeleton />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Content({
  searchParams,
}: {
  searchParams: PageProps<'/pengajuan/koreksi'>['searchParams'];
}) {
  const session = await requireSession();
  if (!can(session.claims, 'request:self')) return <AccessDenied />;
  const sp = await searchParams;
  const today = jakartaToday();
  const min = addDays(today, -CORRECTION_BACKDATE_MAX_DAYS);
  const requested = param(sp.tanggal);
  const date =
    requested && /^\d{4}-\d{2}-\d{2}$/.test(requested) && requested <= today && requested >= min
      ? requested
      : today;
  const history = await apiFetch<AttendanceHistory>(
    `/attendance/history?month=${date.slice(0, 7)}`,
    {},
    session,
  );
  const day = history.ok ? history.data.days.find((d) => d.date === date) : undefined;
  const timeZone = history.ok ? history.data.timeZone : 'Asia/Jakarta';
  const attendance = day?.attendance ?? null;

  return (
    <div className="space-y-6">
      <form method="get" className="flex flex-wrap items-end gap-2">
        <div className="space-y-1.5">
          <Label htmlFor="tanggal">Tanggal yang dikoreksi</Label>
          <Input
            id="tanggal"
            name="tanggal"
            type="date"
            defaultValue={date}
            min={min}
            max={today}
          />
        </div>
        <Button type="submit" variant="outline">
          Tampilkan
        </Button>
      </form>

      <Card className="space-y-1 p-4 text-sm">
        <p className="font-medium">Tercatat pada {formatDate(date)}</p>
        {attendance ? (
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={STATUS_TONE[attendance.status]}>
              {ATTENDANCE_STATUS_LABEL[attendance.status]}
            </Badge>
            <span className="tabular-nums">
              Masuk {formatTime(attendance.checkInAt)} · Pulang {formatTime(attendance.checkOutAt)}
            </span>
          </div>
        ) : (
          <p className="text-muted-foreground">Belum ada absensi pada tanggal ini.</p>
        )}
        {day?.shift ? (
          <p className="text-muted-foreground text-xs">
            Shift {day.shift.name} ({minuteToTime(day.shift.startMinute)}–
            {minuteToTime(day.shift.endMinute)})
          </p>
        ) : null}
      </Card>

      <CorrectionForm
        key={date}
        workDate={date}
        currentCheckIn={timeInput(attendance?.checkInAt, timeZone)}
        currentCheckOut={timeInput(attendance?.checkOutAt, timeZone)}
        hasCheckIn={!!attendance?.checkInAt}
      />
    </div>
  );
}
