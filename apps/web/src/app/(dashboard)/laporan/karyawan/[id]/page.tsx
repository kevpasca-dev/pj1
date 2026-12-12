import { formatDuration } from '@hris/shared';
import { Card, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@hris/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { AccessDenied, Badge, PageHeader, PageSkeleton } from '@/components/fields';
import { apiFetch, can, requireSession } from '@/lib/auth/session';
import { formatTime, STATE_TONE } from '@/lib/hris/attendance-ui';
import { formatDate, param, toQuery } from '@/lib/hris/format';
import type { EmployeeIncidents } from '@/lib/hris/types';

export const metadata: Metadata = { title: 'Rincian disiplin karyawan' };

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export default function EmployeeIncidentsPage(props: PageProps<'/laporan/karyawan/[id]'>) {
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <Suspense fallback={<PageSkeleton />}>
        <Incidents {...props} />
      </Suspense>
    </div>
  );
}

async function Incidents({ params, searchParams }: PageProps<'/laporan/karyawan/[id]'>) {
  const session = await requireSession();
  if (!can(session.claims, 'report:read')) return <AccessDenied />;
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const from = param(sp.from);
  const to = param(sp.to);
  const range = from && to && DATE.test(from) && DATE.test(to) ? { from, to } : {};
  const result = await apiFetch<EmployeeIncidents>(
    `/reports/discipline/${encodeURIComponent(id)}${toQuery(range)}`,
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
  const { employee: e, recap: r, items } = result.data;
  const back = `/laporan${toQuery({ tab: 'disiplin', from: result.data.from, to: result.data.to })}`;
  const stats: [string, string | number][] = [
    ['Hari kerja', r.workingDays],
    ['Terlambat', `${r.late}× · ${r.lateMinutes ? formatDuration(r.lateMinutes) : '0'}`],
    ['Pulang cepat', `${r.earlyLeave}×`],
    ['Tidak hadir', r.absent],
    ['% hadir', r.attendanceRate !== null ? `${r.attendanceRate.toLocaleString('id-ID')}%` : '—'],
  ];
  return (
    <>
      <PageHeader
        title={e.fullName}
        description={`${e.employeeNo}${e.department ? ` · ${e.department}` : ''} · ${formatDate(result.data.from)} – ${formatDate(result.data.to)}`}
        actions={
          <Link
            href={back}
            className="hover:bg-accent h-9 rounded-md border px-3 text-sm leading-9"
          >
            ← Kembali ke laporan
          </Link>
        }
      />
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {stats.map(([label, value]) => (
          <Card key={label} className="p-3">
            <dt className="text-muted-foreground text-xs">{label}</dt>
            <dd className="text-lg font-semibold tabular-nums">{value}</dd>
          </Card>
        ))}
      </dl>
      <Card className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Tanggal</TableHead>
              <TableHead>Shift</TableHead>
              <TableHead>Keterangan</TableHead>
              <TableHead>Jadwal masuk</TableHead>
              <TableHead>Masuk</TableHead>
              <TableHead>Pulang</TableHead>
              <TableHead className="text-right">Terlambat</TableHead>
              <TableHead className="text-right">Pulang cepat</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={8} className="text-muted-foreground py-8 text-center">
                  Tidak ada keterlambatan atau ketidakhadiran pada periode ini.
                </TableCell>
              </TableRow>
            ) : null}
            {items.map((d) => (
              <TableRow key={d.date}>
                <TableCell>{formatDate(d.date)}</TableCell>
                <TableCell>{d.shift?.code ?? '—'}</TableCell>
                <TableCell>
                  <Badge tone={STATE_TONE[d.state]}>{d.stateLabel}</Badge>
                </TableCell>
                <TableCell className="tabular-nums">{formatTime(d.scheduledStart)}</TableCell>
                <TableCell className="tabular-nums">{formatTime(d.checkInAt)}</TableCell>
                <TableCell className="tabular-nums">{formatTime(d.checkOutAt)}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {d.lateMinutes ? formatDuration(d.lateMinutes) : '—'}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {d.earlyLeaveMinutes ? formatDuration(d.earlyLeaveMinutes) : '—'}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
    </>
  );
}
