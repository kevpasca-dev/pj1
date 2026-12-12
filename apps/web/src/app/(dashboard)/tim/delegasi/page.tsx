import { buttonVariants, Card, CardContent, CardHeader, CardTitle } from '@hris/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { AccessDenied, Badge, PageHeader, PageSkeleton } from '@/components/fields';
import { apiFetch, can, requireSession } from '@/lib/auth/session';
import { formatDate, param, toQuery } from '@/lib/hris/format';
import type { DelegateCandidate, DelegationItem } from '@/lib/hris/types';
import { DelegationForm, RevokeDelegationButton } from './delegation-form';

export const metadata: Metadata = { title: 'Delegasi persetujuan' };

const STATUS: Record<
  DelegationItem['status'],
  { label: string; tone: 'success' | 'info' | 'neutral' | 'danger' }
> = {
  ACTIVE: { label: 'Aktif', tone: 'success' },
  SCHEDULED: { label: 'Terjadwal', tone: 'info' },
  EXPIRED: { label: 'Selesai', tone: 'neutral' },
  REVOKED: { label: 'Dicabut', tone: 'danger' },
};

export default function DelegationsPage({ searchParams }: PageProps<'/tim/delegasi'>) {
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        title="Delegasi persetujuan"
        description="Saat cuti atau berhalangan, alihkan persetujuan yang ditujukan kepada Anda ke rekan lain untuk sementara."
      />
      <Suspense fallback={<PageSkeleton />}>
        <Delegations searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Delegations({
  searchParams,
}: {
  searchParams: PageProps<'/tim/delegasi'>['searchParams'];
}) {
  const session = await requireSession();
  if (!can(session.claims, 'request:approve')) return <AccessDenied />;
  const isHr = can(session.claims, 'settings:manage');
  const sp = await searchParams;
  const scope = isHr && param(sp.cakupan) === 'perusahaan' ? 'company' : 'mine';
  const includePast = param(sp.riwayat) === '1';
  const [list, candidates] = await Promise.all([
    apiFetch<DelegationItem[]>(
      `/approvals/delegations${toQuery({ scope, includePast: includePast ? 'true' : undefined })}`,
      {},
      session,
    ),
    apiFetch<DelegateCandidate[]>('/approvals/delegations/candidates', {}, session),
  ]);
  if (!list.ok) {
    return (
      <p role="alert" className="text-destructive text-sm">
        {list.error.message}
      </p>
    );
  }
  const query = (over: Record<string, string | undefined>) =>
    `/tim/delegasi${toQuery({
      cakupan: scope === 'company' ? 'perusahaan' : undefined,
      riwayat: includePast ? '1' : undefined,
      ...over,
    })}`;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Buat delegasi</CardTitle>
        </CardHeader>
        <CardContent>
          <DelegationForm
            candidates={(candidates.ok ? candidates.data : []).filter(
              (c) => c.id !== session.claims.sub,
            )}
            delegators={isHr && candidates.ok ? candidates.data : null}
          />
          <p className="text-muted-foreground mt-3 text-xs">
            Hanya langkah yang ditujukan langsung kepada Anda (sebagai atasan atau kepala
            departemen) yang dialihkan. Langkah berbasis peran tetap bisa diputuskan pemegang peran
            lain. Delegasi tidak berantai.
          </p>
        </CardContent>
      </Card>

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <nav className="flex gap-1" aria-label="Cakupan">
            <Link
              href={query({ cakupan: undefined })}
              className={buttonVariants({
                size: 'sm',
                variant: scope === 'mine' ? 'secondary' : 'ghost',
              })}
            >
              Milik saya
            </Link>
            {isHr ? (
              <Link
                href={query({ cakupan: 'perusahaan' })}
                className={buttonVariants({
                  size: 'sm',
                  variant: scope === 'company' ? 'secondary' : 'ghost',
                })}
              >
                Seluruh perusahaan
              </Link>
            ) : null}
          </nav>
          <Link
            href={query({ riwayat: includePast ? undefined : '1' })}
            className="text-primary text-sm hover:underline"
          >
            {includePast ? 'Sembunyikan riwayat' : 'Tampilkan riwayat'}
          </Link>
        </div>
        {list.data.length === 0 ? (
          <p className="text-muted-foreground text-sm">Belum ada delegasi.</p>
        ) : (
          <ul className="space-y-2">
            {list.data.map((d) => {
              const status = STATUS[d.status];
              const canRevoke =
                (d.status === 'ACTIVE' || d.status === 'SCHEDULED') &&
                (isHr ||
                  d.delegator?.id === session.claims.sub ||
                  d.createdBy?.id === session.claims.sub);
              return (
                <li key={d.id}>
                  <Card className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={status.tone}>{status.label}</Badge>
                        <span className="text-sm">
                          {formatDate(d.startDate)} – {formatDate(d.endDate)}
                        </span>
                      </div>
                      <p className="text-sm">
                        <strong>{d.delegator?.name ?? '—'}</strong> →{' '}
                        <strong>{d.delegate?.name ?? '—'}</strong>
                      </p>
                      {d.reason ? (
                        <p className="text-muted-foreground text-sm">“{d.reason}”</p>
                      ) : null}
                    </div>
                    {canRevoke ? <RevokeDelegationButton id={d.id} /> : null}
                  </Card>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
