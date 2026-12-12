import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AccessDenied, NativeSelect, PageHeader, PageSkeleton } from '@/components/fields';
import { apiFetch, can, requireSession } from '@/lib/auth/session';
import { resolvePageCompany } from '@/lib/hris/company';
import { param, toQuery } from '@/lib/hris/format';
import type { DepartmentNode, Position } from '@/lib/hris/types';
import { OrgManager } from './org-manager';

export const metadata: Metadata = { title: 'Organisasi' };

export default function OrganizationPage({ searchParams }: PageProps<'/organisasi'>) {
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageHeader
        title="Organisasi"
        description="Struktur departemen dan daftar jabatan perusahaan."
      />
      <Suspense fallback={<PageSkeleton />}>
        <Organization searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Organization({
  searchParams,
}: {
  searchParams: PageProps<'/organisasi'>['searchParams'];
}) {
  const session = await requireSession();
  if (!can(session.claims, 'organization:read') && !can(session.claims, 'organization:manage')) {
    return <AccessDenied />;
  }
  const { companyId, companies } = await resolvePageCompany(
    session,
    param((await searchParams).companyId),
  );
  if (!companyId) return <p className="text-muted-foreground text-sm">Belum ada perusahaan.</p>;
  const query = toQuery({ companyId: session.claims.cmp ? undefined : companyId });
  const [tree, positions] = await Promise.all([
    apiFetch<DepartmentNode[]>(`/departments/tree${query}`, {}, session),
    apiFetch<Position[]>(`/positions${query}`, {}, session),
  ]);
  if (!tree.ok || !positions.ok) {
    return (
      <p role="alert" className="text-destructive text-sm">
        {(!tree.ok && tree.error.message) || (!positions.ok && positions.error.message)}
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
      <OrgManager
        tree={tree.data}
        positions={positions.data}
        canManage={can(session.claims, 'organization:manage')}
        companyId={session.claims.cmp ? undefined : companyId}
      />
    </>
  );
}
