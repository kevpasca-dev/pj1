import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AccessDenied, PageHeader, PageSkeleton } from '@/components/fields';
import { can, requireSession } from '@/lib/auth/session';
import { departmentOptions, fetchLookups, resolvePageCompany } from '@/lib/hris/company';
import { param } from '@/lib/hris/format';
import { EmployeeForm } from '../employee-form';

export const metadata: Metadata = { title: 'Tambah karyawan' };

export default function NewEmployeePage({ searchParams }: PageProps<'/karyawan/baru'>) {
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader title="Tambah karyawan" description="Isi data pribadi dan data kepegawaian." />
      <Suspense fallback={<PageSkeleton />}>
        <NewEmployee searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function NewEmployee({
  searchParams,
}: {
  searchParams: PageProps<'/karyawan/baru'>['searchParams'];
}) {
  const session = await requireSession();
  if (!can(session.claims, 'employee:manage')) return <AccessDenied />;
  const { companyId } = await resolvePageCompany(session, param((await searchParams).companyId));
  const lookups = await fetchLookups(session, companyId);
  if (!lookups)
    return <p className="text-destructive text-sm">Data organisasi tidak dapat dimuat.</p>;
  return (
    <EmployeeForm
      mode="create"
      lookups={lookups}
      departmentOptions={departmentOptions(lookups.departments)}
      companyId={session.claims.cmp ? undefined : (companyId ?? undefined)}
      canCreateAccount={can(session.claims, 'user:manage')}
    />
  );
}
