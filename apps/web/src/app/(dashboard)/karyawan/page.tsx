import {
  EMPLOYMENT_STATUS_LABEL,
  EmploymentStatus,
  FACE_STATUS_LABEL,
  type PaginationMeta,
} from '@hris/shared';
import {
  Button,
  Card,
  CardContent,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  buttonVariants,
} from '@hris/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { AccessDenied, Badge, NativeSelect, PageHeader, PageSkeleton } from '@/components/fields';
import { apiFetch, can, requireSession } from '@/lib/auth/session';
import { departmentOptions, fetchLookups, resolvePageCompany } from '@/lib/hris/company';
import { formatDate, param, toQuery } from '@/lib/hris/format';
import type { EmployeeListItem } from '@/lib/hris/types';

export const metadata: Metadata = { title: 'Karyawan' };

export default function EmployeesPage({ searchParams }: PageProps<'/karyawan'>) {
  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <Suspense fallback={<PageSkeleton />}>
        <EmployeeList searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function EmployeeList({
  searchParams,
}: {
  searchParams: PageProps<'/karyawan'>['searchParams'];
}) {
  const session = await requireSession();
  if (!can(session.claims, 'employee:read') && !can(session.claims, 'employee:manage')) {
    return <AccessDenied />;
  }
  const canManage = can(session.claims, 'employee:manage');
  const canImport = can(session.claims, 'employee:import');

  const sp = await searchParams;
  const filters = {
    search: param(sp.search),
    departmentId: param(sp.departmentId),
    workLocationId: param(sp.workLocationId),
    employmentStatus: param(sp.employmentStatus),
    status: canManage ? (param(sp.status) ?? 'active') : 'active',
    page: Math.max(1, Number(param(sp.page)) || 1),
  };
  const { companyId, companies } = await resolvePageCompany(session, param(sp.companyId));
  const [lookups, result] = await Promise.all([
    fetchLookups(session, companyId),
    apiFetch<EmployeeListItem[]>(
      `/employees${toQuery({ ...filters, companyId: session.claims.cmp ? undefined : companyId, pageSize: 20 })}`,
      {},
      session,
    ),
  ]);
  const employees = result.ok ? result.data : [];
  const meta = (result.ok ? result.meta : undefined) as PaginationMeta | undefined;
  const pageLink = (page: number) =>
    `/karyawan${toQuery({ ...filters, companyId: session.claims.cmp ? undefined : companyId, page })}`;

  return (
    <>
      <PageHeader
        title="Karyawan"
        description={meta ? `${meta.total} karyawan ditemukan` : 'Data karyawan perusahaan'}
        actions={
          <>
            {canImport ? (
              <Link href="/karyawan/impor" className={buttonVariants({ variant: 'outline' })}>
                Impor Excel
              </Link>
            ) : null}
            {canManage ? (
              <Link
                href={`/karyawan/baru${companies.length ? toQuery({ companyId }) : ''}`}
                className={buttonVariants()}
              >
                Tambah karyawan
              </Link>
            ) : null}
          </>
        }
      />

      <Card>
        <CardContent className="pt-6">
          <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6" role="search">
            {companies.length ? (
              <NativeSelect name="companyId" defaultValue={companyId ?? ''} aria-label="Perusahaan">
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </NativeSelect>
            ) : null}
            <input
              name="search"
              defaultValue={filters.search}
              placeholder="Cari nama, NIK, atau email"
              aria-label="Cari karyawan"
              className="border-input bg-background focus-visible:ring-ring h-10 rounded-md border px-3 text-sm focus-visible:ring-2 focus-visible:outline-none lg:col-span-2"
            />
            <NativeSelect
              name="departmentId"
              defaultValue={filters.departmentId ?? ''}
              aria-label="Departemen"
            >
              <option value="">Semua departemen</option>
              {departmentOptions(lookups?.departments ?? []).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </NativeSelect>
            <NativeSelect
              name="workLocationId"
              defaultValue={filters.workLocationId ?? ''}
              aria-label="Lokasi kerja"
            >
              <option value="">Semua lokasi</option>
              {(lookups?.workLocations ?? []).map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </NativeSelect>
            <NativeSelect
              name="employmentStatus"
              defaultValue={filters.employmentStatus ?? ''}
              aria-label="Status kepegawaian"
            >
              <option value="">Semua status</option>
              {Object.values(EmploymentStatus).map((s) => (
                <option key={s} value={s}>
                  {EMPLOYMENT_STATUS_LABEL[s]}
                </option>
              ))}
            </NativeSelect>
            {canManage ? (
              <NativeSelect name="status" defaultValue={filters.status} aria-label="Keaktifan">
                <option value="active">Aktif</option>
                <option value="inactive">Nonaktif</option>
                <option value="all">Semua</option>
              </NativeSelect>
            ) : null}
            <div className="flex gap-2">
              <Button type="submit">Terapkan</Button>
              <Link href="/karyawan" className={buttonVariants({ variant: 'ghost' })}>
                Reset
              </Link>
            </div>
          </form>
        </CardContent>
      </Card>

      {!result.ok ? (
        <p role="alert" className="text-destructive text-sm">
          {result.error.message}
        </p>
      ) : (
        <Card>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Karyawan</TableHead>
                <TableHead>Departemen / Jabatan</TableHead>
                <TableHead className="hidden lg:table-cell">Lokasi</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="hidden md:table-cell">Tgl. masuk</TableHead>
                <TableHead className="hidden xl:table-cell">Wajah</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {employees.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-muted-foreground py-10 text-center">
                    Tidak ada karyawan yang cocok dengan filter.
                  </TableCell>
                </TableRow>
              ) : (
                employees.map((e) => (
                  <TableRow key={e.id}>
                    <TableCell>
                      <Link href={`/karyawan/${e.id}`} className="font-medium hover:underline">
                        {e.fullName}
                      </Link>
                      <div className="text-muted-foreground text-xs">
                        {e.employeeNo}
                        {e.email ? ` · ${e.email}` : ''}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div>{e.department?.name ?? '—'}</div>
                      <div className="text-muted-foreground text-xs">{e.position?.name ?? ''}</div>
                    </TableCell>
                    <TableCell className="hidden lg:table-cell">
                      {e.workLocation?.name ?? '—'}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        <Badge tone="info">{EMPLOYMENT_STATUS_LABEL[e.employmentStatus]}</Badge>
                        {!e.isActive ? <Badge tone="danger">Nonaktif</Badge> : null}
                      </div>
                    </TableCell>
                    <TableCell className="hidden md:table-cell">{formatDate(e.joinDate)}</TableCell>
                    <TableCell className="hidden xl:table-cell">
                      <Badge tone={e.faceStatus === 'ACTIVE' ? 'success' : 'neutral'}>
                        {FACE_STATUS_LABEL[e.faceStatus]}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </Card>
      )}

      {meta && meta.totalPages > 1 ? (
        <nav aria-label="Halaman" className="flex items-center justify-between text-sm">
          <span className="text-muted-foreground">
            Halaman {meta.page} dari {meta.totalPages}
          </span>
          <div className="flex gap-2">
            {meta.page > 1 ? (
              <Link
                href={pageLink(meta.page - 1)}
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
              >
                Sebelumnya
              </Link>
            ) : null}
            {meta.page < meta.totalPages ? (
              <Link
                href={pageLink(meta.page + 1)}
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
              >
                Berikutnya
              </Link>
            ) : null}
          </div>
        </nav>
      ) : null}
    </>
  );
}
