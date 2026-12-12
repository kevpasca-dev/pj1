import { REPORT_MAX_DAYS } from '@hris/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { AccessDenied, NativeSelect, PageHeader, PageSkeleton } from '@/components/fields';
import { can, requireSession } from '@/lib/auth/session';
import { departmentOptions, fetchLookups, resolvePageCompany } from '@/lib/hris/company';
import { param, toQuery } from '@/lib/hris/format';
import { ExportButtons } from './export-button';
import { DailyTab, DisciplineTab, FaceTab, RecapTab } from './tabs';

export const metadata: Metadata = { title: 'Laporan' };

const TABS = [
  { key: 'harian', label: 'Harian', type: 'DAILY' },
  { key: 'rekap', label: 'Rekap kehadiran', type: 'MONTHLY' },
  { key: 'disiplin', label: 'Keterlambatan & ketidakhadiran', type: 'DISCIPLINE' },
  { key: 'wajah', label: 'Penolakan wajah', type: 'FACE_REJECTIONS' },
] as const;
type TabKey = (typeof TABS)[number]['key'];

const DAILY_STATUS = [
  ['all', 'Semua status'],
  ['present', 'Hadir'],
  ['late', 'Terlambat'],
  ['early_leave', 'Pulang cepat'],
  ['absent', 'Tidak hadir'],
  ['excused', 'Cuti/izin'],
  ['not_checked_in', 'Belum absen'],
] as const;
const DISCIPLINE_SORT = [
  ['late', 'Paling sering terlambat'],
  ['late_minutes', 'Total menit terlambat'],
  ['absent', 'Paling sering tidak hadir'],
  ['early_leave', 'Paling sering pulang cepat'],
] as const;
const FACE_REASONS = [
  ['', 'Semua alasan'],
  ['FACE_MISMATCH', 'Wajah tidak cocok'],
  ['FACE_NOT_RECOGNIZED', 'Wajah tidak dikenali'],
  ['FACE_QUALITY', 'Kualitas foto buruk'],
  ['LIVENESS_FAILED', 'Liveness gagal'],
  ['SPOOF_SUSPECTED', 'Dugaan spoofing'],
] as const;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-\d{2}$/;
const INPUT = 'h-9 rounded-md border bg-transparent px-3 text-sm';

export default function ReportsPage({ searchParams }: PageProps<'/laporan'>) {
  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <PageHeader
        title="Laporan"
        description="Laporan kehadiran harian, rekap periode, evaluasi disiplin, dan penolakan absen wajah."
      />
      <Suspense fallback={<PageSkeleton />}>
        <Reports searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Reports({ searchParams }: { searchParams: PageProps<'/laporan'>['searchParams'] }) {
  const session = await requireSession();
  if (!can(session.claims, 'report:read')) return <AccessDenied />;
  const sp = await searchParams;
  const tab: TabKey = TABS.find((t) => t.key === param(sp.tab))?.key ?? 'harian';
  const { companyId, companies } = await resolvePageCompany(session, param(sp.companyId));
  const lookups = await fetchLookups(session, companyId);
  const pick = (key: string, re?: RegExp) => {
    const v = param(sp[key]);
    return v && (!re || re.test(v)) ? v : undefined;
  };
  const from = pick('from', DATE);
  const to = pick('to', DATE);
  const hasRange = !!(from && to);
  const filters: Record<string, string | undefined> = {
    companyId: session.claims.cmp ? undefined : (companyId ?? undefined),
    departmentId: pick('departmentId'),
    workLocationId: pick('workLocationId'),
    employeeId: pick('employeeId'),
    search: pick('q'),
    ...(tab === 'harian'
      ? { date: pick('date', DATE), status: pick('status') }
      : {
          month: hasRange ? undefined : pick('month', MONTH),
          from: hasRange ? from : undefined,
          to: hasRange ? to : undefined,
        }),
    ...(tab === 'disiplin' ? { sort: pick('sort') } : {}),
    ...(tab === 'wajah' ? { reason: pick('reason') } : {}),
  };
  const page = Math.max(1, Number(param(sp.page)) || 1);
  const active = Object.fromEntries(
    Object.entries(filters).filter((e): e is [string, string] => !!e[1]),
  );
  const { search, ...linkFilters } = active;
  const link = (next: Record<string, string | number | undefined>) =>
    `/laporan${toQuery({ tab, ...linkFilters, q: search, ...next })}`;
  const tabDef = TABS.find((t) => t.key === tab)!;
  const query = toQuery({ ...active, page, pageSize: 50 });

  return (
    <>
      <nav aria-label="Jenis laporan" className="flex flex-wrap gap-1 border-b">
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={`/laporan${toQuery({ tab: t.key, companyId: filters.companyId })}`}
            aria-current={t.key === tab ? 'page' : undefined}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${
              t.key === tab
                ? 'border-primary font-medium'
                : 'text-muted-foreground hover:text-foreground border-transparent'
            }`}
          >
            {t.label}
          </Link>
        ))}
      </nav>

      <form className="flex flex-wrap items-end gap-2" aria-label="Filter laporan">
        <input type="hidden" name="tab" value={tab} />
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
        {tab === 'harian' ? (
          <label className="grid gap-1 text-xs">
            Tanggal
            <input type="date" name="date" defaultValue={filters.date} className={INPUT} />
          </label>
        ) : (
          <>
            <label className="grid gap-1 text-xs">
              Bulan
              <input type="month" name="month" defaultValue={filters.month} className={INPUT} />
            </label>
            <label className="grid gap-1 text-xs">
              atau dari
              <input type="date" name="from" defaultValue={filters.from} className={INPUT} />
            </label>
            <label className="grid gap-1 text-xs">
              sampai
              <input type="date" name="to" defaultValue={filters.to} className={INPUT} />
            </label>
          </>
        )}
        {lookups ? (
          <>
            <NativeSelect
              name="departmentId"
              defaultValue={filters.departmentId ?? ''}
              aria-label="Departemen"
              className="max-w-52"
            >
              <option value="">Semua departemen</option>
              {departmentOptions(lookups.departments).map((d) => (
                <option key={d.value} value={d.value}>
                  {d.label}
                </option>
              ))}
            </NativeSelect>
            <NativeSelect
              name="workLocationId"
              defaultValue={filters.workLocationId ?? ''}
              aria-label="Lokasi kerja"
              className="max-w-52"
            >
              <option value="">Semua lokasi</option>
              {lookups.workLocations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </NativeSelect>
          </>
        ) : null}
        <input
          type="search"
          name="q"
          defaultValue={filters.search}
          placeholder="Karyawan (nama / NIK)"
          aria-label="Cari karyawan"
          className={INPUT}
        />
        {filters.employeeId ? (
          <input type="hidden" name="employeeId" value={filters.employeeId} />
        ) : null}
        {tab === 'harian' ? (
          <NativeSelect
            name="status"
            defaultValue={filters.status ?? 'all'}
            aria-label="Status"
            className="max-w-44"
          >
            {DAILY_STATUS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </NativeSelect>
        ) : null}
        {tab === 'disiplin' ? (
          <NativeSelect
            name="sort"
            defaultValue={filters.sort ?? 'late'}
            aria-label="Urutkan"
            className="max-w-56"
          >
            {DISCIPLINE_SORT.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </NativeSelect>
        ) : null}
        {tab === 'wajah' ? (
          <NativeSelect
            name="reason"
            defaultValue={filters.reason ?? ''}
            aria-label="Alasan"
            className="max-w-52"
          >
            {FACE_REASONS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </NativeSelect>
        ) : null}
        <button type="submit" className="hover:bg-accent h-9 rounded-md border px-4 text-sm">
          Tampilkan
        </button>
        {Object.keys(active).some((k) => k !== 'companyId') ? (
          <Link
            href={`/laporan${toQuery({ tab, companyId: filters.companyId })}`}
            className="text-muted-foreground h-9 px-2 text-sm leading-9 hover:underline"
          >
            Reset
          </Link>
        ) : null}
      </form>
      {tab !== 'harian' ? (
        <p className="text-muted-foreground -mt-3 text-xs">
          Rentang tanggal maksimal {REPORT_MAX_DAYS} hari; tanpa filter periode memakai bulan
          berjalan.
        </p>
      ) : null}

      <ExportButtons type={tabDef.type} filters={active} />

      {tab === 'harian' ? <DailyTab query={query} link={link} /> : null}
      {tab === 'rekap' ? <RecapTab query={query} link={link} /> : null}
      {tab === 'disiplin' ? <DisciplineTab query={query} link={link} /> : null}
      {tab === 'wajah' ? <FaceTab query={query} link={link} /> : null}
    </>
  );
}
