import { APPROVAL_REQUEST_TYPE_LABEL } from '@hris/shared';
import { buttonVariants, Card } from '@hris/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { AccessDenied, Badge, PageHeader, PageSkeleton } from '@/components/fields';
import { apiFetch, can, requireSession, type Session } from '@/lib/auth/session';
import { formatTime } from '@/lib/hris/attendance-ui';
import { formatDateTime, param, toQuery } from '@/lib/hris/format';
import { formatMinutes } from '@/lib/hris/requests-ui';
import type { PendingApprovalItem, RequestKind } from '@/lib/hris/types';
import { BulkSelection, SelectCheckbox } from './bulk-selection';
import { DecisionButtons } from './decision-buttons';

export const metadata: Metadata = { title: 'Persetujuan' };

const TYPES: RequestKind[] = ['LEAVE', 'OVERTIME', 'ATTENDANCE_CORRECTION'];
const DETAIL_PATH: Record<RequestKind, string> = {
  LEAVE: '/leave-requests',
  OVERTIME: '/overtime-requests',
  ATTENDANCE_CORRECTION: '/attendance-corrections',
};

export default function ApprovalsPage({ searchParams }: PageProps<'/tim/persetujuan'>) {
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        title="Persetujuan"
        description="Pengajuan cuti, lembur, dan koreksi absensi yang sedang menunggu keputusan Anda."
        actions={
          <Link href="/tim/delegasi" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
            Delegasi
          </Link>
        }
      />
      <Suspense fallback={null}>
        <OtherReviews />
      </Suspense>
      <Suspense fallback={<PageSkeleton />}>
        <Inbox searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Inbox({
  searchParams,
}: {
  searchParams: PageProps<'/tim/persetujuan'>['searchParams'];
}) {
  const session = await requireSession();
  if (!can(session.claims, 'request:approve')) return <AccessDenied />;
  const sp = await searchParams;
  const typeParam = param(sp.jenis) as RequestKind | undefined;
  const requestType = typeParam && TYPES.includes(typeParam) ? typeParam : undefined;
  const page = Math.max(1, Number(param(sp.page)) || 1);
  const result = await apiFetch<PendingApprovalItem[]>(
    `/approvals/pending${toQuery({ requestType, page, pageSize: 20 })}`,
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
  const meta = result.meta;

  return (
    <div className="space-y-4">
      <nav className="flex flex-wrap gap-1" aria-label="Jenis pengajuan">
        {[undefined, ...TYPES].map((type) => (
          <Link
            key={type ?? 'semua'}
            href={`/tim/persetujuan${toQuery({ jenis: type })}`}
            aria-current={type === requestType ? 'true' : undefined}
            className={buttonVariants({
              size: 'sm',
              variant: type === requestType ? 'secondary' : 'ghost',
            })}
          >
            {type ? APPROVAL_REQUEST_TYPE_LABEL[type] : 'Semua'}
          </Link>
        ))}
      </nav>
      {result.data.length === 0 ? (
        <p className="text-muted-foreground text-sm">Tidak ada pengajuan yang menunggu Anda.</p>
      ) : (
        <BulkSelection ids={result.data.map((item) => item.id)}>
          <ul className="space-y-3">
            {result.data.map((item) => (
              <li key={item.id}>
                <InboxItem item={item} session={session} />
              </li>
            ))}
          </ul>
        </BulkSelection>
      )}
      {meta && meta.totalPages > 1 ? (
        <nav className="flex justify-between text-sm" aria-label="Halaman">
          <span className="text-muted-foreground">
            Halaman {meta.page} dari {meta.totalPages}
          </span>
          <div className="flex gap-1">
            {meta.page > 1 ? (
              <Link
                href={`/tim/persetujuan${toQuery({ jenis: requestType, page: meta.page - 1 })}`}
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
              >
                ← Sebelumnya
              </Link>
            ) : null}
            {meta.page < meta.totalPages ? (
              <Link
                href={`/tim/persetujuan${toQuery({ jenis: requestType, page: meta.page + 1 })}`}
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
              >
                Berikutnya →
              </Link>
            ) : null}
          </div>
        </nav>
      ) : null}
    </div>
  );
}

async function InboxItem({ item, session }: { item: PendingApprovalItem; session: Session }) {
  const data = item.data;
  let attachmentUrl: string | null = null;
  if (data.hasAttachment) {
    const detail = await apiFetch<{ attachmentUrl: string | null }>(
      `${DETAIL_PATH[item.requestType]}/${item.requestId}`,
      {},
      session,
    );
    attachmentUrl = detail.ok ? detail.data.attachmentUrl : null;
  }
  const extra: string[] = [];
  if (item.requestType === 'OVERTIME') {
    extra.push(
      data.verifiedMinutes !== null
        ? `Sesuai jam absen: ${formatMinutes(data.verifiedMinutes as number)}`
        : 'Jam absen belum lengkap (belum bisa diverifikasi)',
    );
    if (data.actualCheckInAt) {
      extra.push(
        `Absen: ${formatTime(data.actualCheckInAt as string)} – ${formatTime(data.actualCheckOutAt as string | null)}`,
      );
    }
  }

  return (
    <Card className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex min-w-0 gap-3">
        <SelectCheckbox id={item.id} label={`${item.title} — ${item.employee.fullName}`} />
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="info">{APPROVAL_REQUEST_TYPE_LABEL[item.requestType]}</Badge>
            <span className="text-muted-foreground text-xs">
              Langkah {item.stepOrder} dari {item.totalSteps}
            </span>
            {item.onBehalfOf ? <Badge tone="warning">Delegasi dari {item.onBehalfOf}</Badge> : null}
          </div>
          <h2 className="font-medium">
            {item.employee.fullName}{' '}
            <span className="text-muted-foreground text-sm font-normal">
              ({item.employee.employeeNo})
            </span>
          </h2>
          <p className="text-sm">
            <strong>{item.title}</strong> · {item.detail}
          </p>
          {extra.map((line) => (
            <p key={line} className="text-muted-foreground text-sm">
              {line}
            </p>
          ))}
          <p className="text-sm">“{String(data.reason ?? '')}”</p>
          <p className="text-muted-foreground text-xs">
            Diajukan {formatDateTime(item.submittedAt)}
            {attachmentUrl ? (
              <>
                {' · '}
                <a
                  href={attachmentUrl}
                  className="text-primary underline"
                  target="_blank"
                  rel="noreferrer"
                >
                  Lihat lampiran
                </a>
              </>
            ) : null}
          </p>
        </div>
      </div>
      <DecisionButtons id={item.id} title={`${item.title} — ${item.employee.fullName}`} />
    </Card>
  );
}

/** Tinjauan lain yang tetap di halamannya sendiri (wajah & absen cadangan). */
async function OtherReviews() {
  const session = await requireSession();
  const [face, attendance] = await Promise.all([
    can(session.claims, 'face:review')
      ? apiFetch<unknown[]>('/face/enrollments?status=PENDING&pageSize=1', {}, session)
      : null,
    can(session.claims, 'attendance:review')
      ? apiFetch<unknown[]>('/attendance/reviews?pageSize=1', {}, session)
      : null,
  ]);
  const links = [
    face?.ok && face.meta?.total
      ? {
          href: '/wajah?status=PENDING',
          label: `${face.meta.total} pendaftaran wajah menunggu tinjauan`,
        }
      : null,
    attendance?.ok && (attendance.meta?.total ?? attendance.data.length)
      ? {
          href: '/tim/absensi',
          label: `${attendance.meta?.total ?? attendance.data.length} absen cadangan menunggu review`,
        }
      : null,
  ].filter((l): l is { href: string; label: string } => l !== null);
  if (!links.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {links.map((link) => (
        <Link
          key={link.href}
          href={link.href}
          className={buttonVariants({ variant: 'secondary', size: 'sm' })}
        >
          {link.label} →
        </Link>
      ))}
    </div>
  );
}
