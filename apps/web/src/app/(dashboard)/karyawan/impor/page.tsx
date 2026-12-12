import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AccessDenied, PageHeader, PageSkeleton } from '@/components/fields';
import { can, requireSession } from '@/lib/auth/session';
import { resolvePageCompany } from '@/lib/hris/company';
import { param } from '@/lib/hris/format';
import { ImportForm } from './import-form';

export const metadata: Metadata = { title: 'Impor karyawan' };

export default function ImportPage({ searchParams }: PageProps<'/karyawan/impor'>) {
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        title="Impor karyawan dari Excel"
        description="Unduh template, isi data, lalu unggah. Baris yang tidak valid dilewati dan dilaporkan."
      />
      <Suspense fallback={<PageSkeleton />}>
        <Import searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Import({
  searchParams,
}: {
  searchParams: PageProps<'/karyawan/impor'>['searchParams'];
}) {
  const session = await requireSession();
  if (!can(session.claims, 'employee:import')) return <AccessDenied />;
  const { companyId, companies } = await resolvePageCompany(
    session,
    param((await searchParams).companyId),
  );
  return (
    <ImportForm
      companies={companies.map((c) => ({ id: c.id, name: c.name }))}
      defaultCompanyId={companyId ?? undefined}
      canCreateAccounts={can(session.claims, 'user:manage')}
    />
  );
}
