import { Card, CardContent, CardHeader, CardTitle, buttonVariants } from '@hris/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { AccessDenied, Badge, PageHeader, PageSkeleton } from '@/components/fields';
import { apiFetch, can, requireSession } from '@/lib/auth/session';
import { actionTone, entityLabel } from '@/lib/hris/audit-ui';
import { formatDateTime, toQuery } from '@/lib/hris/format';
import type { AuditLogDetail } from '@/lib/hris/types';

export const metadata: Metadata = { title: 'Detail audit log' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function AuditDetailPage({ params }: PageProps<'/admin/audit/[id]'>) {
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <Suspense fallback={<PageSkeleton />}>
        <Detail params={params} />
      </Suspense>
    </div>
  );
}

function Json({ value }: { value: unknown }) {
  if (value === null || value === undefined) {
    return <p className="text-muted-foreground text-sm">Tidak ada data.</p>;
  }
  return (
    <pre className="bg-muted max-h-[32rem] overflow-auto rounded-md p-4 text-xs leading-relaxed">
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}

async function Detail({ params }: { params: PageProps<'/admin/audit/[id]'>['params'] }) {
  const session = await requireSession();
  if (!can(session.claims, 'audit:read')) return <AccessDenied />;
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const result = await apiFetch<AuditLogDetail>(`/audit-logs/${id}`, {}, session);
  if (!result.ok) {
    if (result.status === 404) notFound();
    return (
      <p role="alert" className="text-destructive text-sm">
        {result.error.message}
      </p>
    );
  }
  const log = result.data;
  const facts: [string, React.ReactNode][] = [
    ['Waktu', formatDateTime(log.createdAt)],
    [
      'Pelaku',
      log.actor ? (
        <Link
          className="underline-offset-4 hover:underline"
          href={`/admin/audit${toQuery({ actorUserId: log.actor.id })}`}
        >
          {log.actor.fullName ? `${log.actor.fullName} · ` : ''}
          {log.actor.email}
        </Link>
      ) : (
        'Sistem (job terjadwal)'
      ),
    ],
    ['Entitas', entityLabel(log.entity)],
    [
      'ID entitas',
      log.entityId ? (
        <Link
          className="font-mono text-xs underline-offset-4 hover:underline"
          href={`/admin/audit${toQuery({ entityId: log.entityId })}`}
        >
          {log.entityId}
        </Link>
      ) : (
        '—'
      ),
    ],
    [
      'Alamat IP',
      <span key="ip" className="font-mono text-xs">
        {log.ip ?? '—'}
      </span>,
    ],
    [
      'User agent',
      <span key="ua" className="text-xs break-all">
        {log.userAgent ?? '—'}
      </span>,
    ],
  ];

  return (
    <>
      <PageHeader
        title="Detail audit log"
        description={
          <Badge tone={actionTone(log.action)}>
            <code>{log.action}</code>
          </Badge>
        }
        actions={
          <Link href="/admin/audit" className={buttonVariants({ variant: 'outline' })}>
            Kembali
          </Link>
        }
      />
      <Card>
        <CardContent className="pt-6">
          <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[10rem_1fr]">
            {facts.map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-muted-foreground">{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
      {log.before !== null && log.before !== undefined ? (
        <Card>
          <CardHeader>
            <CardTitle>Sebelum</CardTitle>
          </CardHeader>
          <CardContent>
            <Json value={log.before} />
          </CardContent>
        </Card>
      ) : null}
      <Card>
        <CardHeader>
          <CardTitle>Data permintaan / hasil</CardTitle>
        </CardHeader>
        <CardContent>
          <Json value={log.after} />
        </CardContent>
      </Card>
    </>
  );
}
