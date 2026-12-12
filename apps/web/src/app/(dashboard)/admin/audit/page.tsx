import type { PaginationMeta } from '@hris/shared';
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
import { actionTone, entityLabel } from '@/lib/hris/audit-ui';
import { resolvePageCompany } from '@/lib/hris/company';
import { formatDateTime, param, toQuery } from '@/lib/hris/format';
import type { AuditFacets, AuditLogItem } from '@/lib/hris/types';

export const metadata: Metadata = { title: 'Audit log' };

const inputClass =
  'border-input bg-background focus-visible:ring-ring h-10 rounded-md border px-3 text-sm focus-visible:ring-2 focus-visible:outline-none';

export default function AuditPage({ searchParams }: PageProps<'/admin/audit'>) {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Audit log"
        description="Jejak aksi sensitif: login, perubahan data, akses data pribadi & biometrik. Data rahasia (password, token, PIN) selalu disamarkan."
      />
      <Suspense fallback={<PageSkeleton />}>
        <AuditList searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function AuditList({
  searchParams,
}: {
  searchParams: PageProps<'/admin/audit'>['searchParams'];
}) {
  const session = await requireSession();
  if (!can(session.claims, 'audit:read')) return <AccessDenied />;
  const sp = await searchParams;
  const { companyId, companies } = await resolvePageCompany(session, param(sp.companyId));
  const filters = {
    search: param(sp.search),
    entity: param(sp.entity),
    action: param(sp.action),
    actorUserId: param(sp.actorUserId),
    entityId: param(sp.entityId),
    from: param(sp.from),
    to: param(sp.to),
    page: param(sp.page),
  };
  const company = session.claims.cmp ? undefined : (companyId ?? undefined);
  const [result, facets] = await Promise.all([
    apiFetch<AuditLogItem[]>(
      `/audit-logs${toQuery({ ...filters, companyId: company, pageSize: 50 })}`,
      {},
      session,
    ),
    apiFetch<AuditFacets>(`/audit-logs/facets${toQuery({ companyId: company })}`, {}, session),
  ]);
  const rows = result.ok ? result.data : [];
  const meta = (result.ok ? result.meta : undefined) as PaginationMeta | undefined;
  const pageLink = (page: number) =>
    `/admin/audit${toQuery({ ...filters, companyId: company, page })}`;

  return (
    <>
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
              placeholder="Cari email pelaku, aksi, IP, atau ID"
              aria-label="Cari audit log"
              className={`${inputClass} lg:col-span-2`}
            />
            <NativeSelect name="entity" defaultValue={filters.entity ?? ''} aria-label="Entitas">
              <option value="">Semua entitas</option>
              {(facets.ok ? facets.data.entities : []).map((e) => (
                <option key={e} value={e}>
                  {entityLabel(e)}
                </option>
              ))}
            </NativeSelect>
            <NativeSelect name="action" defaultValue={filters.action ?? ''} aria-label="Aksi">
              <option value="">Semua aksi</option>
              {(facets.ok ? facets.data.actions : []).map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </NativeSelect>
            <input
              type="date"
              name="from"
              defaultValue={filters.from}
              aria-label="Dari tanggal"
              className={inputClass}
            />
            <input
              type="date"
              name="to"
              defaultValue={filters.to}
              aria-label="Sampai tanggal"
              className={inputClass}
            />
            {filters.actorUserId ? (
              <input type="hidden" name="actorUserId" value={filters.actorUserId} />
            ) : null}
            {filters.entityId ? (
              <input type="hidden" name="entityId" value={filters.entityId} />
            ) : null}
            <div className="flex gap-2 lg:col-span-2">
              <Button type="submit">Terapkan</Button>
              <Link href="/admin/audit" className={buttonVariants({ variant: 'outline' })}>
                Atur ulang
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
                <TableHead>Waktu</TableHead>
                <TableHead>Pelaku</TableHead>
                <TableHead>Aksi</TableHead>
                <TableHead>Entitas</TableHead>
                <TableHead>IP</TableHead>
                <TableHead className="text-right">
                  <span className="sr-only">Detail</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-muted-foreground py-8 text-center">
                    Tidak ada catatan yang cocok dengan filter.
                  </TableCell>
                </TableRow>
              ) : (
                rows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="whitespace-nowrap tabular-nums">
                      {formatDateTime(row.createdAt)}
                    </TableCell>
                    <TableCell>
                      {row.actor ? (
                        <div className="flex flex-col">
                          <span>{row.actor.fullName ?? row.actor.email}</span>
                          {row.actor.fullName ? (
                            <span className="text-muted-foreground text-xs">{row.actor.email}</span>
                          ) : null}
                        </div>
                      ) : (
                        <span className="text-muted-foreground">Sistem</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge tone={actionTone(row.action)}>
                        <code className="text-xs">{row.action}</code>
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col">
                        <span>{entityLabel(row.entity)}</span>
                        {row.entityId ? (
                          <span className="text-muted-foreground font-mono text-xs">
                            {row.entityId.slice(0, 13)}…
                          </span>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell className="font-mono text-xs">{row.ip ?? '—'}</TableCell>
                    <TableCell className="text-right">
                      <Link
                        href={`/admin/audit/${row.id}`}
                        className={buttonVariants({ variant: 'ghost', size: 'sm' })}
                      >
                        Detail
                      </Link>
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
            Halaman {meta.page} dari {meta.totalPages} · {meta.total} catatan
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
