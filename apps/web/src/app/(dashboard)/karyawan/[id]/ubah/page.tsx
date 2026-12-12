import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { AccessDenied, PageHeader, PageSkeleton } from '@/components/fields';
import { apiFetch, can, requireSession } from '@/lib/auth/session';
import { departmentOptions, fetchLookups } from '@/lib/hris/company';
import type { EmployeeDetail, EmployeeDocument } from '@/lib/hris/types';
import { DocumentsPanel } from '../../documents-panel';
import { EmployeeForm } from '../../employee-form';

export const metadata: Metadata = { title: 'Ubah karyawan' };

export default function EditEmployeePage({ params }: PageProps<'/karyawan/[id]/ubah'>) {
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <Suspense fallback={<PageSkeleton />}>
        <EditEmployee params={params} />
      </Suspense>
    </div>
  );
}

async function EditEmployee({ params }: { params: PageProps<'/karyawan/[id]/ubah'>['params'] }) {
  const session = await requireSession();
  if (!can(session.claims, 'employee:manage')) return <AccessDenied />;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();

  const result = await apiFetch<EmployeeDetail>(`/employees/${id}`, {}, session);
  if (!result.ok) notFound();
  const employee = result.data;
  const [lookups, documents] = await Promise.all([
    fetchLookups(session, employee.companyId),
    apiFetch<EmployeeDocument[]>(`/employees/${id}/documents`, {}, session),
  ]);
  if (!lookups)
    return <p className="text-destructive text-sm">Data organisasi tidak dapat dimuat.</p>;

  return (
    <>
      <PageHeader title={`Ubah: ${employee.fullName}`} description={`NIK ${employee.employeeNo}`} />
      {!employee.isActive ? (
        <p role="alert" className="text-destructive text-sm">
          Karyawan nonaktif tidak dapat diubah. Aktifkan kembali dari halaman detail.
        </p>
      ) : (
        <EmployeeForm
          mode="edit"
          employee={employee}
          lookups={lookups}
          departmentOptions={departmentOptions(lookups.departments)}
          companyId={session.claims.cmp ? undefined : employee.companyId}
          canCreateAccount={false}
          documents={
            <DocumentsPanel
              employeeId={employee.id}
              documents={documents.ok ? documents.data : []}
              canManage
            />
          }
        />
      )}
    </>
  );
}
