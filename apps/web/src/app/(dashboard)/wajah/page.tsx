import { FACE_SOURCE_LABEL, type PaginationMeta } from '@hris/shared';
import { buttonVariants, Card } from '@hris/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { AccessDenied, Badge, NativeSelect, PageHeader, PageSkeleton } from '@/components/fields';
import { apiFetch, can, requireSession } from '@/lib/auth/session';
import { resolvePageCompany } from '@/lib/hris/company';
import { param, toQuery } from '@/lib/hris/format';
import type { FaceEnrollmentItem } from '@/lib/hris/types';
import { ReviewActions } from './review-actions';

export const metadata: Metadata = { title: 'Verifikasi wajah' };

const STATUS_TABS = [
  { value: 'PENDING', label: 'Menunggu review' },
  { value: 'ACTIVE', label: 'Aktif' },
  { value: 'REJECTED', label: 'Ditolak' },
  { value: 'all', label: 'Semua' },
] as const;

const STATUS_BADGE = {
  PENDING: { tone: 'warning', label: 'Menunggu' },
  ACTIVE: { tone: 'success', label: 'Aktif' },
  REJECTED: { tone: 'danger', label: 'Ditolak' },
} as const;

const dateTime = (iso: string) =>
  new Intl.DateTimeFormat('id-ID', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Jakarta',
  }).format(new Date(iso));

export default function FaceReviewPage({ searchParams }: PageProps<'/wajah'>) {
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader
        title="Verifikasi wajah"
        description="Tinjau pendaftaran wajah karyawan, terutama yang mirip dengan wajah karyawan lain."
      />
      <Suspense fallback={<PageSkeleton />}>
        <Queue searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Queue({ searchParams }: { searchParams: PageProps<'/wajah'>['searchParams'] }) {
  const session = await requireSession();
  if (!can(session.claims, 'face:review')) return <AccessDenied />;
  const sp = await searchParams;
  const { companyId, companies } = await resolvePageCompany(session, param(sp.companyId));
  const scopedCompany = session.claims.cmp ? undefined : companyId;
  const requestedStatus = param(sp.status);
  const status = STATUS_TABS.some((t) => t.value === requestedStatus)
    ? requestedStatus!
    : 'PENDING';
  const duplicate = param(sp.duplikat) === '1' ? 'true' : undefined;
  const page = Math.max(1, Number(param(sp.page)) || 1);

  const result = await apiFetch<FaceEnrollmentItem[]>(
    `/face/enrollments${toQuery({ companyId: scopedCompany, status, duplicate, page, pageSize: 20 })}`,
    {},
    session,
  );
  if (!result.ok) {
    return (
      <p role="alert" className="text-destructive text-sm">
        {result.error.message}
      </p>
    );
  }
  const items = result.data;
  const meta = result.meta as PaginationMeta | undefined;
  const link = (next: Record<string, string | number | undefined>) =>
    `/wajah${toQuery({
      companyId: scopedCompany,
      status,
      duplikat: duplicate ? '1' : undefined,
      ...next,
    })}`;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav className="flex flex-wrap gap-1" aria-label="Status pendaftaran">
          {STATUS_TABS.map((t) => (
            <Link
              key={t.value}
              href={link({ status: t.value, page: undefined })}
              aria-current={t.value === status ? 'page' : undefined}
              className={buttonVariants({
                variant: t.value === status ? 'default' : 'outline',
                size: 'sm',
              })}
            >
              {t.label}
            </Link>
          ))}
          <Link
            href={link({ duplikat: duplicate ? undefined : '1', page: undefined })}
            className={buttonVariants({ variant: duplicate ? 'default' : 'outline', size: 'sm' })}
          >
            Hanya terindikasi duplikat
          </Link>
        </nav>
        {companies.length ? (
          <form className="flex gap-2">
            <input type="hidden" name="status" value={status} />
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

      {items.length === 0 ? (
        <Card className="text-muted-foreground p-8 text-center text-sm">
          {status === 'PENDING' ? 'Tidak ada pendaftaran yang menunggu review.' : 'Tidak ada data.'}
        </Card>
      ) : (
        <ul className="space-y-3">
          {items.map((item) => (
            <li key={item.id}>
              <Card className="flex flex-col gap-4 p-4 sm:flex-row">
                {item.photoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- URL presigned sementara
                  <img
                    src={item.photoUrl}
                    alt={`Wajah ${item.employee.fullName}`}
                    className="h-32 w-32 shrink-0 rounded-md object-cover"
                  />
                ) : (
                  <div className="bg-muted text-muted-foreground flex h-32 w-32 shrink-0 items-center justify-center rounded-md text-center text-xs">
                    Foto tidak disimpan
                  </div>
                )}
                <div className="min-w-0 flex-1 space-y-1 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/karyawan/${item.employee.id}`}
                      className="font-medium hover:underline"
                    >
                      {item.employee.fullName}
                    </Link>
                    <span className="text-muted-foreground">{item.employee.employeeNo}</span>
                    <Badge tone={STATUS_BADGE[item.status].tone}>
                      {STATUS_BADGE[item.status].label}
                    </Badge>
                  </div>
                  <p className="text-muted-foreground">
                    {item.employee.department?.name ?? 'Tanpa departemen'} ·{' '}
                    {FACE_SOURCE_LABEL[item.source]} · {item.photoCount} foto · kualitas{' '}
                    {Math.round(item.qualityScore * 100)}% · {dateTime(item.createdAt)}
                  </p>
                  {item.duplicateEmployee ? (
                    <p className="rounded-md bg-amber-500/10 px-2 py-1 text-amber-800 dark:text-amber-300">
                      Mirip dengan{' '}
                      <Link
                        href={`/karyawan/${item.duplicateEmployee.id}`}
                        className="font-medium underline"
                      >
                        {item.duplicateEmployee.fullName} ({item.duplicateEmployee.employeeNo})
                      </Link>
                      {item.duplicateScore !== null
                        ? ` — kemiripan ${Math.round(item.duplicateScore * 100)}%`
                        : ''}
                    </p>
                  ) : null}
                  {item.rejectReason ? (
                    <p className="text-muted-foreground">Alasan: {item.rejectReason}</p>
                  ) : null}
                </div>
                {item.status === 'PENDING' ? (
                  <ReviewActions id={item.id} employeeName={item.employee.fullName} />
                ) : null}
              </Card>
            </li>
          ))}
        </ul>
      )}

      {meta && meta.totalPages > 1 ? (
        <nav aria-label="Halaman" className="flex items-center justify-between text-sm">
          <span className="text-muted-foreground">
            Halaman {meta.page} dari {meta.totalPages}
          </span>
          <div className="flex gap-2">
            {meta.page > 1 ? (
              <Link
                href={link({ page: meta.page - 1 })}
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
              >
                Sebelumnya
              </Link>
            ) : null}
            {meta.page < meta.totalPages ? (
              <Link
                href={link({ page: meta.page + 1 })}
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
