import { zonedDate } from '@hris/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { AccessDenied, NativeSelect, PageHeader, PageSkeleton } from '@/components/fields';
import { apiFetch, can, requireSession } from '@/lib/auth/session';
import { resolvePageCompany } from '@/lib/hris/company';
import { param, toQuery } from '@/lib/hris/format';
import type { Holiday } from '@/lib/hris/types';
import { HolidayManager } from './holiday-manager';

export const metadata: Metadata = { title: 'Hari libur' };

export default function HolidaysPage({ searchParams }: PageProps<'/hari-libur'>) {
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader
        title="Hari libur"
        description="Libur nasional, cuti bersama, dan libur perusahaan. Dipakai jadwal, absensi, dan cuti."
      />
      <Suspense fallback={<PageSkeleton />}>
        <Holidays searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Holidays({
  searchParams,
}: {
  searchParams: PageProps<'/hari-libur'>['searchParams'];
}) {
  const session = await requireSession();
  if (!can(session.claims, 'schedule:read') && !can(session.claims, 'schedule:manage')) {
    return <AccessDenied />;
  }
  const params = await searchParams;
  const { companyId, companies } = await resolvePageCompany(session, param(params.companyId));
  if (!companyId) return <p className="text-muted-foreground text-sm">Belum ada perusahaan.</p>;
  const scopedCompany = session.claims.cmp ? undefined : companyId;

  const currentYear = Number(zonedDate(new Date(), 'Asia/Jakarta').slice(0, 4));
  const requested = Number(param(params.tahun));
  const year =
    Number.isInteger(requested) && requested >= 2000 && requested <= 2100 ? requested : currentYear;
  const holidays = await apiFetch<Holiday[]>(
    `/holidays${toQuery({ companyId: scopedCompany, year })}`,
    {},
    session,
  );
  if (!holidays.ok) {
    return (
      <p role="alert" className="text-destructive text-sm">
        {holidays.error.message}
      </p>
    );
  }
  const yearHref = (y: number) => `/hari-libur${toQuery({ companyId: scopedCompany, tahun: y })}`;

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <Link
            href={yearHref(year - 1)}
            className="hover:bg-accent rounded-md border px-3 py-1.5 text-sm"
            aria-label="Tahun sebelumnya"
          >
            ‹
          </Link>
          <span className="min-w-16 text-center text-lg font-semibold">{year}</span>
          <Link
            href={yearHref(year + 1)}
            className="hover:bg-accent rounded-md border px-3 py-1.5 text-sm"
            aria-label="Tahun berikutnya"
          >
            ›
          </Link>
        </div>
        {companies.length ? (
          <form className="flex gap-2">
            <input type="hidden" name="tahun" value={year} />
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
      </div>
      <HolidayManager
        holidays={holidays.data}
        year={year}
        canManage={can(session.claims, 'schedule:manage')}
        companyId={scopedCompany}
      />
    </>
  );
}
