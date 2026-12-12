import { REQUEST_STATUS_LABEL } from '@hris/shared';
import { buttonVariants, Card } from '@hris/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { AccessDenied, Badge, PageHeader, PageSkeleton } from '@/components/fields';
import { FormMessage } from '@/components/form-field';
import { apiFetch, can, requireSession, type Session } from '@/lib/auth/session';
import { formatTime } from '@/lib/hris/attendance-ui';
import { formatDate, formatDateTime, param, toQuery } from '@/lib/hris/format';
import {
  formatDateRange,
  formatDays,
  formatMinutes,
  REQUEST_STATUS_TONE,
} from '@/lib/hris/requests-ui';
import type {
  CorrectionRequestItem,
  LeaveBalanceSummary,
  LeaveRequestItem,
  OvertimeRequestItem,
  RequestStatusValue,
} from '@/lib/hris/types';
import { ApprovalTimeline } from './approval-timeline';
import { CancelRequestButton } from './cancel-button';

export const metadata: Metadata = { title: 'Pengajuan saya' };

const TABS = {
  cuti: { label: 'Cuti & izin', path: '/leave-requests/me' },
  lembur: { label: 'Lembur', path: '/overtime-requests/me' },
  koreksi: { label: 'Koreksi absensi', path: '/attendance-corrections/me' },
} as const;
type Tab = keyof typeof TABS;
const STATUSES: RequestStatusValue[] = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'];

export default function MyRequestsPage({ searchParams }: PageProps<'/pengajuan'>) {
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        title="Pengajuan saya"
        description="Cuti, izin, sakit, lembur, dan koreksi absensi beserta status persetujuannya."
        actions={
          <>
            <Link href="/pengajuan/cuti" className={buttonVariants({ size: 'sm' })}>
              Ajukan cuti / izin
            </Link>
            <Link
              href="/pengajuan/lembur"
              className={buttonVariants({ size: 'sm', variant: 'outline' })}
            >
              Ajukan lembur
            </Link>
            <Link
              href="/pengajuan/koreksi"
              className={buttonVariants({ size: 'sm', variant: 'outline' })}
            >
              Koreksi absensi
            </Link>
          </>
        }
      />
      <Suspense fallback={<PageSkeleton />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Content({
  searchParams,
}: {
  searchParams: PageProps<'/pengajuan'>['searchParams'];
}) {
  const session = await requireSession();
  if (!can(session.claims, 'request:self')) return <AccessDenied />;
  const sp = await searchParams;
  const tab: Tab = (param(sp.tab) as Tab) in TABS ? (param(sp.tab) as Tab) : 'cuti';
  const statusParam = param(sp.filter);
  const status = STATUSES.includes(statusParam as RequestStatusValue)
    ? (statusParam as RequestStatusValue)
    : undefined;
  const page = Math.max(1, Number(param(sp.page)) || 1);

  return (
    <div className="space-y-6">
      {param(sp.status) === 'baru' ? (
        <FormMessage type="success">
          Pengajuan terkirim dan menunggu persetujuan. Statusnya dapat dipantau di bawah.
        </FormMessage>
      ) : null}
      <Balances session={session} />

      <nav className="flex flex-wrap gap-1 border-b" aria-label="Jenis pengajuan">
        {(Object.keys(TABS) as Tab[]).map((key) => (
          <Link
            key={key}
            href={`/pengajuan${toQuery({ tab: key })}`}
            aria-current={key === tab ? 'page' : undefined}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${
              key === tab
                ? 'border-primary text-foreground'
                : 'text-muted-foreground border-transparent'
            }`}
          >
            {TABS[key].label}
          </Link>
        ))}
      </nav>
      <div className="flex flex-wrap gap-1 text-sm" aria-label="Saring status">
        {[undefined, ...STATUSES].map((value) => (
          <Link
            key={value ?? 'semua'}
            href={`/pengajuan${toQuery({ tab, filter: value })}`}
            aria-current={value === status ? 'true' : undefined}
            className={buttonVariants({
              size: 'sm',
              variant: value === status ? 'secondary' : 'ghost',
            })}
          >
            {value ? REQUEST_STATUS_LABEL[value] : 'Semua'}
          </Link>
        ))}
      </div>
      <RequestList session={session} tab={tab} status={status} page={page} />
    </div>
  );
}

async function Balances({ session }: { session: Session }) {
  const result = await apiFetch<LeaveBalanceSummary>('/leave-balances/me', {}, session);
  if (!result.ok || !result.data.items.length) return null;
  return (
    <section aria-labelledby="saldo" className="space-y-2">
      <h2 id="saldo" className="font-semibold">
        Saldo cuti {result.data.year}
      </h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {result.data.items.map((item) => (
          <Card key={item.leaveType.id} className="space-y-1 p-4">
            <p className="text-muted-foreground text-sm">{item.leaveType.name}</p>
            {item.limited ? (
              <>
                <p className="text-2xl font-semibold tabular-nums">
                  {formatDays(item.available)}
                  <span className="text-muted-foreground text-sm font-normal"> tersisa</span>
                </p>
                <p className="text-muted-foreground text-xs">
                  Hak {formatDays(item.entitled)}
                  {item.carriedOver ? ` + sisa tahun lalu ${formatDays(item.carriedOver)}` : ''}
                  {item.adjustment
                    ? ` · penyesuaian ${item.adjustment > 0 ? '+' : ''}${item.adjustment}`
                    : ''}
                  {' · '}terpakai {formatDays(item.used)}
                  {item.pending ? ` · menunggu ${formatDays(item.pending)}` : ''}
                </p>
              </>
            ) : (
              <>
                <p className="text-2xl font-semibold tabular-nums">{formatDays(item.used)}</p>
                <p className="text-muted-foreground text-xs">
                  Terpakai tahun ini · tanpa kuota
                  {item.leaveType.requiresAttachment ? ' · wajib lampiran' : ''}
                </p>
              </>
            )}
          </Card>
        ))}
      </div>
    </section>
  );
}

async function RequestList({
  session,
  tab,
  status,
  page,
}: {
  session: Session;
  tab: Tab;
  status?: RequestStatusValue;
  page: number;
}) {
  const result = await apiFetch<(LeaveRequestItem | OvertimeRequestItem | CorrectionRequestItem)[]>(
    `${TABS[tab].path}${toQuery({ status, page, pageSize: 10 })}`,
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
  const meta = result.meta;
  if (!items.length) {
    return <p className="text-muted-foreground text-sm">Belum ada pengajuan.</p>;
  }
  return (
    <div className="space-y-3">
      <ul className="space-y-3">
        {items.map((item) => (
          <li key={item.id}>
            <Card className="space-y-3 p-4">
              <RequestSummary item={item} />
              <details>
                <summary className="text-primary cursor-pointer text-sm">
                  Riwayat persetujuan
                </summary>
                <div className="mt-2">
                  <ApprovalTimeline steps={item.approvals} />
                </div>
              </details>
            </Card>
          </li>
        ))}
      </ul>
      {meta && meta.totalPages > 1 ? (
        <nav className="flex items-center justify-between text-sm" aria-label="Halaman">
          <span className="text-muted-foreground">
            Halaman {meta.page} dari {meta.totalPages}
          </span>
          <div className="flex gap-1">
            {meta.page > 1 ? (
              <Link
                href={`/pengajuan${toQuery({ tab, filter: status, page: meta.page - 1 })}`}
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
              >
                ← Sebelumnya
              </Link>
            ) : null}
            {meta.page < meta.totalPages ? (
              <Link
                href={`/pengajuan${toQuery({ tab, filter: status, page: meta.page + 1 })}`}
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

function RequestSummary({
  item,
}: {
  item: LeaveRequestItem | OvertimeRequestItem | CorrectionRequestItem;
}) {
  const cancellable =
    item.status === 'PENDING' ||
    (item.status === 'APPROVED' && item.kind !== 'ATTENDANCE_CORRECTION');
  let title: string;
  let lines: (string | null)[];
  if (item.kind === 'LEAVE') {
    title = `${item.leaveType.name} · ${formatDays(item.totalDays)}`;
    lines = [
      `${formatDateRange(item.startDate, item.endDate)}${item.halfDay ? ' (setengah hari)' : ''}`,
      item.hasAttachment ? 'Dengan lampiran' : null,
    ];
  } else if (item.kind === 'OVERTIME') {
    title = `Lembur ${formatMinutes(item.minutes)}`;
    lines = [
      `${formatDate(item.workDate)} · ${item.startTime}–${item.endTime}`,
      item.verifiedMinutes !== null
        ? `Terverifikasi dari jam absen: ${formatMinutes(item.verifiedMinutes)}`
        : 'Belum terverifikasi (menunggu jam pulang)',
    ];
  } else {
    title = `Koreksi absensi ${formatDate(item.workDate)}`;
    lines = [
      `Diajukan: masuk ${item.requestedCheckInTime ?? '(tetap)'} · pulang ${item.requestedCheckOutTime ?? '(tetap)'}`,
      `Tercatat: ${formatTime(item.currentCheckIn)} – ${formatTime(item.currentCheckOut)}`,
    ];
  }
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-medium">{title}</h3>
          <Badge tone={REQUEST_STATUS_TONE[item.status]}>{REQUEST_STATUS_LABEL[item.status]}</Badge>
        </div>
        {lines.filter(Boolean).map((line) => (
          <p key={line} className="text-muted-foreground text-sm">
            {line}
          </p>
        ))}
        <p className="text-sm">{item.reason}</p>
        <p className="text-muted-foreground text-xs">
          Diajukan {formatDateTime(item.createdAt)}
          {'cancelReason' in item && item.cancelReason ? ` · Dibatalkan: ${item.cancelReason}` : ''}
        </p>
      </div>
      {cancellable ? (
        <CancelRequestButton
          kind={item.kind}
          id={item.id}
          label={title.toLowerCase()}
          approved={item.status === 'APPROVED'}
        />
      ) : null}
    </div>
  );
}
