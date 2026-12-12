import { ATTENDANCE_STATUS_LABEL } from '@hris/shared';
import {
  Button,
  buttonVariants,
  Card,
  Input,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@hris/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { AccessDenied, Badge, PageHeader, PageSkeleton } from '@/components/fields';
import { apiFetch, can, requireSession, type Session } from '@/lib/auth/session';
import { resolvePageCompany } from '@/lib/hris/company';
import { param, toQuery } from '@/lib/hris/format';
import { formatDays } from '@/lib/hris/requests-ui';
import type { LeaveBalanceRow, LeaveTypeItem } from '@/lib/hris/types';
import {
  AdjustBalanceDialog,
  DeleteLeaveTypeButton,
  GenerateBalancesButton,
  LeaveTypeDialog,
} from './leave-admin';

export const metadata: Metadata = { title: 'Cuti & saldo' };

export default function LeaveAdminPage({ searchParams }: PageProps<'/cuti'>) {
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageHeader
        title="Cuti & saldo"
        description="Atur jenis cuti (kuota, akrual, carry-over, lampiran) dan sesuaikan saldo karyawan."
      />
      <Suspense fallback={<PageSkeleton />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Content({ searchParams }: { searchParams: PageProps<'/cuti'>['searchParams'] }) {
  const session = await requireSession();
  if (!can(session.claims, 'leave:manage')) return <AccessDenied />;
  const sp = await searchParams;
  const { companyId } = await resolvePageCompany(session, param(sp.companyId));
  if (!companyId) return <p className="text-muted-foreground text-sm">Belum ada perusahaan.</p>;
  const companyQuery = session.claims.cmp ? undefined : companyId;
  const currentYear = Number(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric' }).format(
      new Date(),
    ),
  );
  const yearParam = Number(param(sp.tahun));
  const year = yearParam >= 2000 && yearParam <= 2100 ? yearParam : currentYear;

  const types = await apiFetch<LeaveTypeItem[]>(
    `/leave-types${toQuery({ companyId: companyQuery })}`,
    {},
    session,
  );
  return (
    <div className="space-y-8">
      <section className="space-y-3" aria-labelledby="jenis">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="jenis" className="text-lg font-semibold">
            Jenis cuti
          </h2>
          <LeaveTypeDialog companyId={companyQuery} />
        </div>
        {!types.ok ? (
          <p role="alert" className="text-destructive text-sm">
            {types.error.message}
          </p>
        ) : (
          <Card className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Jenis</TableHead>
                  <TableHead>Status absensi</TableHead>
                  <TableHead>Kuota</TableHead>
                  <TableHead>Aturan</TableHead>
                  <TableHead className="text-right">Aksi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {types.data.map((type) => (
                  <TableRow key={type.id}>
                    <TableCell>
                      <div className="font-medium">{type.name}</div>
                      <div className="text-muted-foreground text-xs">{type.code}</div>
                    </TableCell>
                    <TableCell>{ATTENDANCE_STATUS_LABEL[type.attendanceStatus]}</TableCell>
                    <TableCell>
                      {type.annualQuota === null
                        ? 'Tanpa kuota'
                        : `${formatDays(type.annualQuota)}/tahun`}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {type.accrueMonthly ? <Badge>Akrual bulanan</Badge> : null}
                        {type.carryOverMax ? (
                          <Badge>Carry-over {formatDays(type.carryOverMax)}</Badge>
                        ) : null}
                        {type.requiresAttachment ? (
                          <Badge tone="warning">Wajib lampiran</Badge>
                        ) : null}
                        {!type.isPaid ? <Badge tone="danger">Tidak dibayar</Badge> : null}
                        {type.allowNegative ? <Badge tone="info">Boleh minus</Badge> : null}
                      </div>
                    </TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      <LeaveTypeDialog type={type} />
                      <DeleteLeaveTypeButton type={type} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        )}
      </section>

      <Balances
        session={session}
        companyQuery={companyQuery}
        year={year}
        currentYear={currentYear}
        search={param(sp.cari)}
        page={Math.max(1, Number(param(sp.page)) || 1)}
      />
    </div>
  );
}

async function Balances({
  session,
  companyQuery,
  year,
  currentYear,
  search,
  page,
}: {
  session: Session;
  companyQuery?: string;
  year: number;
  currentYear: number;
  search?: string;
  page: number;
}) {
  const result = await apiFetch<LeaveBalanceRow[]>(
    `/leave-balances${toQuery({ companyId: companyQuery, year, search, page, pageSize: 25 })}`,
    {},
    session,
  );
  const meta = result.ok ? result.meta : undefined;
  const typeColumns = result.ok ? (result.data[0]?.balances.map((b) => b.leaveType) ?? []) : [];
  const link = (extra: Record<string, string | number | undefined>) =>
    `/cuti${toQuery({ companyId: companyQuery, tahun: year, cari: search, ...extra })}`;

  return (
    <section className="space-y-3" aria-labelledby="saldo">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h2 id="saldo" className="text-lg font-semibold">
          Saldo karyawan {year}
        </h2>
        <GenerateBalancesButton year={year} companyId={companyQuery} />
      </div>
      <form method="get" className="flex flex-wrap items-end gap-2">
        {companyQuery ? <input type="hidden" name="companyId" value={companyQuery} /> : null}
        <Input
          name="cari"
          defaultValue={search}
          placeholder="Cari nama / NIK"
          aria-label="Cari karyawan"
          className="w-56"
        />
        <select
          name="tahun"
          defaultValue={year}
          aria-label="Tahun"
          className="border-input bg-background h-10 rounded-md border px-3 text-sm"
        >
          {[currentYear - 1, currentYear, currentYear + 1].map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
        <Button type="submit" variant="outline">
          Tampilkan
        </Button>
      </form>
      {!result.ok ? (
        <p role="alert" className="text-destructive text-sm">
          {result.error.message}
        </p>
      ) : result.data.length === 0 ? (
        <p className="text-muted-foreground text-sm">Tidak ada karyawan.</p>
      ) : (
        <Card className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Karyawan</TableHead>
                {typeColumns.map((t) => (
                  <TableHead key={t.id}>{t.name}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.data.map((row) => (
                <TableRow key={row.employee.id}>
                  <TableCell>
                    <div className="font-medium">{row.employee.fullName}</div>
                    <div className="text-muted-foreground text-xs">
                      {row.employee.employeeNo}
                      {row.employee.departmentName ? ` · ${row.employee.departmentName}` : ''}
                    </div>
                  </TableCell>
                  {row.balances.map((balance) => (
                    <TableCell key={balance.leaveType.id}>
                      {balance.balanceId ? (
                        <div className="flex items-center gap-1">
                          <div>
                            <div className="font-medium tabular-nums">
                              {formatDays(balance.available)}
                            </div>
                            <div className="text-muted-foreground text-xs tabular-nums">
                              hak {balance.entitled}
                              {balance.carriedOver ? ` +${balance.carriedOver}` : ''}
                              {balance.adjustment
                                ? ` ${balance.adjustment > 0 ? '+' : ''}${balance.adjustment}`
                                : ''}
                              {' · '}pakai {balance.used}
                              {balance.pending ? ` · tunggu ${balance.pending}` : ''}
                            </div>
                          </div>
                          <AdjustBalanceDialog
                            employee={row.employee}
                            balance={balance}
                            year={year}
                          />
                        </div>
                      ) : (
                        <span className="text-muted-foreground text-xs">Belum bergabung</span>
                      )}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
      {meta && meta.totalPages > 1 ? (
        <nav className="flex justify-between text-sm" aria-label="Halaman">
          <span className="text-muted-foreground">
            Halaman {meta.page} dari {meta.totalPages}
          </span>
          <div className="flex gap-1">
            {meta.page > 1 ? (
              <Link
                href={link({ page: meta.page - 1 })}
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
              >
                ← Sebelumnya
              </Link>
            ) : null}
            {meta.page < meta.totalPages ? (
              <Link
                href={link({ page: meta.page + 1 })}
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
              >
                Berikutnya →
              </Link>
            ) : null}
          </div>
        </nav>
      ) : null}
    </section>
  );
}
