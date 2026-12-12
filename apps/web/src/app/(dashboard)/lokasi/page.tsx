import { type CompanySettings, DEFAULT_SETTINGS } from '@hris/shared';
import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AccessDenied, NativeSelect, PageHeader, PageSkeleton } from '@/components/fields';
import { apiFetch, can, requireSession } from '@/lib/auth/session';
import { resolvePageCompany } from '@/lib/hris/company';
import { param, toQuery } from '@/lib/hris/format';
import type { Company, WorkLocation } from '@/lib/hris/types';
import { LocationManager } from './location-manager';

export const metadata: Metadata = { title: 'Lokasi kerja' };

export default function LocationsPage({ searchParams }: PageProps<'/lokasi'>) {
  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <PageHeader
        title="Lokasi kerja"
        description="Kantor/cabang beserta area geofence (radius atau poligon) untuk validasi absen."
      />
      <Suspense fallback={<PageSkeleton />}>
        <Locations searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Locations({ searchParams }: { searchParams: PageProps<'/lokasi'>['searchParams'] }) {
  const session = await requireSession();
  if (!can(session.claims, 'organization:read') && !can(session.claims, 'organization:manage')) {
    return <AccessDenied />;
  }
  const canManage = can(session.claims, 'organization:manage');
  const { companyId, companies } = await resolvePageCompany(
    session,
    param((await searchParams).companyId),
  );
  if (!companyId) return <p className="text-muted-foreground text-sm">Belum ada perusahaan.</p>;
  const scopedCompany = session.claims.cmp ? undefined : companyId;

  const [locations, company, settings] = await Promise.all([
    apiFetch<WorkLocation[]>(
      `/work-locations${toQuery({ companyId: scopedCompany, status: canManage ? 'all' : 'active' })}`,
      {},
      session,
    ),
    can(session.claims, 'company:read') || can(session.claims, 'company:manage')
      ? apiFetch<Company>(`/companies/${companyId}`, {}, session)
      : null,
    can(session.claims, 'settings:manage') || can(session.claims, 'company:manage')
      ? apiFetch<CompanySettings>(`/companies/${companyId}/settings`, {}, session)
      : null,
  ]);
  if (!locations.ok) {
    return (
      <p role="alert" className="text-destructive text-sm">
        {locations.error.message}
      </p>
    );
  }

  return (
    <>
      {companies.length ? (
        <form className="flex gap-2">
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
      <LocationManager
        locations={locations.data}
        canManage={canManage}
        companyId={scopedCompany}
        companyTimezone={company?.ok ? company.data.timezone : 'Asia/Jakarta'}
        defaultRadius={
          settings?.ok ? settings.data.geo.defaultRadiusM : DEFAULT_SETTINGS.geo.defaultRadiusM
        }
      />
    </>
  );
}
