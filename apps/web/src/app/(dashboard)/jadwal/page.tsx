import { addDays, diffDays, zonedDate } from '@hris/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { AccessDenied, NativeSelect, PageHeader, PageSkeleton } from '@/components/fields';
import { apiFetch, can, requireSession, type Session } from '@/lib/auth/session';
import { departmentOptions, fetchLookups, resolvePageCompany } from '@/lib/hris/company';
import { param, toQuery } from '@/lib/hris/format';
import type {
  RemoteWorkDay,
  ScheduleAssignment,
  ScheduleCalendar,
  Shift,
  WorkSchedule,
} from '@/lib/hris/types';
import { AssignmentManager } from './assignment-manager';
import { CalendarView } from './calendar-view';
import { RemoteManager } from './remote-manager';
import { ScheduleManager } from './schedule-manager';
import { ShiftManager } from './shift-manager';

export const metadata: Metadata = { title: 'Shift & jadwal' };

const TABS = [
  { key: 'kalender', label: 'Kalender', manageOnly: false },
  { key: 'shift', label: 'Shift', manageOnly: false },
  { key: 'pola', label: 'Pola jadwal', manageOnly: false },
  { key: 'penugasan', label: 'Penugasan', manageOnly: true },
  { key: 'wfh', label: 'WFH per tanggal', manageOnly: false },
] as const;
type TabKey = (typeof TABS)[number]['key'];

const MONTH_FORMAT = new Intl.DateTimeFormat('id-ID', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** "2027-01" → rentang tanggal bulan itu. */
function monthRange(month: string) {
  const from = `${month}-01`;
  const next = addDays(from, 32).slice(0, 7);
  return { from, to: addDays(`${next}-01`, -1) };
}

export default function SchedulePage({ searchParams }: PageProps<'/jadwal'>) {
  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <PageHeader
        title="Shift & jadwal"
        description="Shift kerja, pola jadwal mingguan/rotasi, penugasan ke karyawan, dan izin WFH."
      />
      <Suspense fallback={<PageSkeleton />}>
        <Schedule searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Schedule({ searchParams }: { searchParams: PageProps<'/jadwal'>['searchParams'] }) {
  const session = await requireSession();
  if (!can(session.claims, 'schedule:read') && !can(session.claims, 'schedule:manage')) {
    return <AccessDenied />;
  }
  const canManage = can(session.claims, 'schedule:manage');
  const params = await searchParams;
  const { companyId, companies } = await resolvePageCompany(session, param(params.companyId));
  if (!companyId) return <p className="text-muted-foreground text-sm">Belum ada perusahaan.</p>;
  const scopedCompany = session.claims.cmp ? undefined : companyId;

  const tabs = TABS.filter((t) => canManage || !t.manageOnly);
  const requested = param(params.tab);
  const tab: TabKey = tabs.find((t) => t.key === requested)?.key ?? 'kalender';
  const today = zonedDate(new Date(), 'Asia/Jakarta');
  const monthParam = param(params.bulan);
  const month =
    monthParam && /^\d{4}-(0[1-9]|1[0-2])$/.test(monthParam) ? monthParam : today.slice(0, 7);

  const href = (extra: Record<string, string | number | undefined>) =>
    `/jadwal${toQuery({ companyId: scopedCompany, tab, bulan: month, ...extra })}`;

  return (
    <>
      {companies.length ? (
        <form className="flex gap-2">
          <input type="hidden" name="tab" value={tab} />
          <NativeSelect
            name="companyId"
            defaultValue={companyId}
            aria-label="Perusahaan"
            className="max-w-xs"
          >
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </NativeSelect>
          <button type="submit" className="hover:bg-accent rounded-md border px-4 text-sm">
            Tampilkan
          </button>
        </form>
      ) : null}
      <nav aria-label="Bagian jadwal" className="flex flex-wrap gap-1 border-b">
        {tabs.map((t) => (
          <Link
            key={t.key}
            href={`/jadwal${toQuery({ companyId: scopedCompany, tab: t.key, bulan: monthParam })}`}
            aria-current={t.key === tab ? 'page' : undefined}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${
              t.key === tab
                ? 'border-primary text-foreground font-medium'
                : 'text-muted-foreground hover:text-foreground border-transparent'
            }`}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      {tab === 'kalender' ? (
        <CalendarTab
          session={session}
          params={params}
          month={month}
          href={href}
          companyId={companyId}
        />
      ) : tab === 'shift' ? (
        <ShiftTab session={session} canManage={canManage} companyId={scopedCompany} />
      ) : tab === 'pola' ? (
        <PatternTab session={session} canManage={canManage} companyId={scopedCompany} />
      ) : tab === 'penugasan' ? (
        <AssignmentTab
          session={session}
          params={params}
          href={href}
          companyId={companyId}
          scopedCompany={scopedCompany}
          today={today}
        />
      ) : (
        <RemoteTab
          session={session}
          month={month}
          href={href}
          canManage={canManage}
          companyId={scopedCompany}
          today={today}
        />
      )}
    </>
  );
}

type Params = Awaited<PageProps<'/jadwal'>['searchParams']>;
type Href = (extra: Record<string, string | number | undefined>) => string;

function ErrorText({ message }: { message: string }) {
  return (
    <p role="alert" className="text-destructive text-sm">
      {message}
    </p>
  );
}

function MonthNav({ month, href }: { month: string; href: Href }) {
  const { from } = monthRange(month);
  const prev = addDays(from, -1).slice(0, 7);
  const next = addDays(from, 32).slice(0, 7);
  return (
    <div className="flex items-center gap-2">
      <Link
        href={href({ bulan: prev, page: undefined })}
        className="hover:bg-accent rounded-md border px-3 py-1.5 text-sm"
        aria-label="Bulan sebelumnya"
      >
        ‹
      </Link>
      <span className="min-w-36 text-center font-medium capitalize">
        {MONTH_FORMAT.format(new Date(`${from}T00:00:00Z`))}
      </span>
      <Link
        href={href({ bulan: next, page: undefined })}
        className="hover:bg-accent rounded-md border px-3 py-1.5 text-sm"
        aria-label="Bulan berikutnya"
      >
        ›
      </Link>
    </div>
  );
}

async function CalendarTab({
  session,
  params,
  month,
  href,
  companyId,
}: {
  session: Session;
  params: Params;
  month: string;
  href: Href;
  companyId: string;
}) {
  const { from, to } = monthRange(month);
  const departmentId = param(params.departmentId);
  const search = param(params.search);
  const page = Number(param(params.page) ?? 1) || 1;
  const canFilter = can(session.claims, 'schedule:manage') || can(session.claims, 'employee:read');
  const [calendar, lookups] = await Promise.all([
    apiFetch<ScheduleCalendar>(
      `/schedules/calendar${toQuery({ from, to, departmentId, search, page, pageSize: 50 })}`,
      {},
      session,
    ),
    canFilter ? fetchLookups(session, companyId) : null,
  ]);
  if (!calendar.ok) return <ErrorText message={calendar.error.message} />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <MonthNav month={month} href={href} />
        {canFilter ? (
          <form className="flex flex-wrap gap-2">
            <input type="hidden" name="tab" value="kalender" />
            <input type="hidden" name="bulan" value={month} />
            {session.claims.cmp ? null : <input type="hidden" name="companyId" value={companyId} />}
            <NativeSelect
              name="departmentId"
              defaultValue={departmentId ?? ''}
              aria-label="Departemen"
              className="w-56"
            >
              <option value="">Semua departemen</option>
              {lookups
                ? departmentOptions(lookups.departments).map((d) => (
                    <option key={d.value} value={d.value}>
                      {d.label}
                    </option>
                  ))
                : null}
            </NativeSelect>
            <input
              name="search"
              defaultValue={search}
              placeholder="Cari nama/NIK"
              aria-label="Cari karyawan"
              className="border-input bg-background h-10 w-48 rounded-md border px-3 text-sm"
            />
            <button type="submit" className="hover:bg-accent rounded-md border px-4 text-sm">
              Terapkan
            </button>
          </form>
        ) : null}
      </div>
      <CalendarView
        calendar={calendar.data}
        pageHref={(p) => href({ departmentId, search, page: p })}
      />
    </div>
  );
}

async function ShiftTab({
  session,
  canManage,
  companyId,
}: {
  session: Session;
  canManage: boolean;
  companyId?: string;
}) {
  const shifts = await apiFetch<Shift[]>(`/shifts${toQuery({ companyId })}`, {}, session);
  if (!shifts.ok) return <ErrorText message={shifts.error.message} />;
  return <ShiftManager shifts={shifts.data} canManage={canManage} companyId={companyId} />;
}

async function PatternTab({
  session,
  canManage,
  companyId,
}: {
  session: Session;
  canManage: boolean;
  companyId?: string;
}) {
  const [schedules, shifts] = await Promise.all([
    apiFetch<WorkSchedule[]>(`/schedules${toQuery({ companyId })}`, {}, session),
    apiFetch<Shift[]>(`/shifts${toQuery({ companyId })}`, {}, session),
  ]);
  if (!schedules.ok) return <ErrorText message={schedules.error.message} />;
  if (!shifts.ok) return <ErrorText message={shifts.error.message} />;
  return (
    <ScheduleManager
      schedules={schedules.data}
      shifts={shifts.data}
      canManage={canManage}
      companyId={companyId}
    />
  );
}

async function AssignmentTab({
  session,
  params,
  href,
  companyId,
  scopedCompany,
  today,
}: {
  session: Session;
  params: Params;
  href: Href;
  companyId: string;
  scopedCompany?: string;
  today: string;
}) {
  const page = Number(param(params.page) ?? 1) || 1;
  const [schedules, assignments, lookups] = await Promise.all([
    apiFetch<WorkSchedule[]>(`/schedules${toQuery({ companyId: scopedCompany })}`, {}, session),
    apiFetch<ScheduleAssignment[]>(
      `/schedule-assignments${toQuery({ page, pageSize: 20 })}`,
      {},
      session,
    ),
    fetchLookups(session, companyId),
  ]);
  if (!schedules.ok) return <ErrorText message={schedules.error.message} />;
  if (!assignments.ok) return <ErrorText message={assignments.error.message} />;
  const meta = assignments.meta ?? {
    page,
    totalPages: 1,
    total: assignments.data.length,
    pageSize: 20,
  };
  return (
    <AssignmentManager
      schedules={schedules.data}
      departments={lookups ? departmentOptions(lookups.departments) : []}
      assignments={assignments.data}
      pagination={meta}
      pageHref={{
        prev: meta.page > 1 ? href({ page: meta.page - 1 }) : null,
        next: meta.page < meta.totalPages ? href({ page: meta.page + 1 }) : null,
      }}
      companyId={scopedCompany}
      today={today}
    />
  );
}

async function RemoteTab({
  session,
  month,
  href,
  canManage,
  companyId,
  today,
}: {
  session: Session;
  month: string;
  href: Href;
  canManage: boolean;
  companyId?: string;
  today: string;
}) {
  const { from, to } = monthRange(month);
  const days = await apiFetch<RemoteWorkDay[]>(
    `/remote-days${toQuery({ from, to, pageSize: 100 })}`,
    {},
    session,
  );
  if (!days.ok) return <ErrorText message={days.error.message} />;
  const defaultDate = diffDays(today, from) >= 0 && diffDays(to, today) >= 0 ? today : from;
  return (
    <div className="space-y-4">
      <MonthNav month={month} href={href} />
      <RemoteManager
        days={days.data}
        monthLabel={MONTH_FORMAT.format(new Date(`${from}T00:00:00Z`))}
        canManage={canManage}
        companyId={companyId}
        today={defaultDate}
      />
    </div>
  );
}
