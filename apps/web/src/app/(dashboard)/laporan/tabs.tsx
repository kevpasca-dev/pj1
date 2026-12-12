import { formatDuration } from '@hris/shared';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@hris/ui';
import Link from 'next/link';
import { BarList } from '@/components/charts/bar-list';
import { ColumnChart } from '@/components/charts/column-chart';
import { Badge } from '@/components/fields';
import { apiFetch, requireSession } from '@/lib/auth/session';
import { formatTime, STATE_TONE } from '@/lib/hris/attendance-ui';
import { formatDate, formatDateTime, toQuery } from '@/lib/hris/format';
import type {
  DailyReportMeta,
  DailyReportRow,
  FaceRejectionItem,
  FaceRejectionMeta,
  PeriodReportMeta,
  RecapItem,
} from '@/lib/hris/types';

type LinkFn = (next: Record<string, string | number | undefined>) => string;
interface TabProps {
  query: string;
  link: LinkFn;
}

const dur = (m: number) => (m ? formatDuration(m) : '—');
const pct = (v: number | null) => (v !== null ? `${v.toLocaleString('id-ID')}%` : '—');
const NUM = 'text-right tabular-nums';

function ErrorText({ message }: { message: string }) {
  return (
    <p role="alert" className="text-destructive text-sm">
      {message}
    </p>
  );
}

function Pager({
  meta,
  link,
}: {
  meta: { page: number; totalPages: number; total: number };
  link: LinkFn;
}) {
  return (
    <div className="text-muted-foreground flex items-center justify-between px-4 py-3 text-sm">
      <span>{meta.total.toLocaleString('id-ID')} baris</span>
      {meta.totalPages > 1 ? (
        <span className="flex items-center gap-3">
          {meta.page > 1 ? (
            <Link href={link({ page: meta.page - 1 })} className="hover:underline">
              ← Sebelumnya
            </Link>
          ) : null}
          <span>
            Halaman {meta.page} dari {meta.totalPages}
          </span>
          {meta.page < meta.totalPages ? (
            <Link href={link({ page: meta.page + 1 })} className="hover:underline">
              Berikutnya →
            </Link>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}

function EmptyRow({ cols }: { cols: number }) {
  return (
    <TableRow>
      <TableCell colSpan={cols} className="text-muted-foreground py-8 text-center">
        Tidak ada data untuk filter ini.
      </TableCell>
    </TableRow>
  );
}

function EmployeeCell({
  e,
}: {
  e: { fullName: string; employeeNo: string; department?: string | null };
}) {
  return (
    <TableCell>
      <span className="block font-medium">{e.fullName}</span>
      <span className="text-muted-foreground block text-xs">
        {e.employeeNo}
        {e.department ? ` · ${e.department}` : ''}
      </span>
    </TableCell>
  );
}

function Tile({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <Card className="p-3">
      <p className="text-muted-foreground text-xs">{label}</p>
      <p className="text-2xl font-semibold tabular-nums">{value}</p>
      {hint ? <p className="text-muted-foreground text-xs">{hint}</p> : null}
    </Card>
  );
}

function PeriodLine({ meta }: { meta: { from: string; to: string; company: { name: string } } }) {
  return (
    <p className="text-sm">
      <span className="font-medium">
        {formatDate(meta.from)} – {formatDate(meta.to)}
      </span>
      <span className="text-muted-foreground"> · {meta.company.name}</span>
    </p>
  );
}

// ------------------------------------------------------------------ harian (T-09.06)

export async function DailyTab({ query, link }: TabProps) {
  const session = await requireSession();
  const result = await apiFetch<DailyReportRow[]>(`/reports/daily${query}`, {}, session);
  if (!result.ok) return <ErrorText message={result.error.message} />;
  const meta = result.meta as unknown as DailyReportMeta;
  const s = meta.summary;
  return (
    <>
      <p className="text-sm">
        <span className="font-medium">{formatDate(meta.date)}</span>
        <span className="text-muted-foreground">
          {' '}
          · {meta.company.name}
          {meta.holiday ? ` · Libur: ${meta.holiday.name}` : ''}
        </span>
      </p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <Tile label="Karyawan" value={s.employees} />
        <Tile label="Hadir" value={s.present} />
        <Tile label="Terlambat" value={s.late} />
        <Tile label="Tidak hadir" value={s.absent} />
        <Tile label="Cuti/izin" value={s.excused} />
        <Tile label="Belum absen" value={s.notCheckedIn} />
      </div>
      <Card className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Karyawan</TableHead>
              <TableHead>Shift</TableHead>
              <TableHead>Keterangan</TableHead>
              <TableHead>Masuk</TableHead>
              <TableHead>Pulang</TableHead>
              <TableHead className="text-right">Terlambat</TableHead>
              <TableHead className="text-right">Pulang cepat</TableHead>
              <TableHead className="text-right">Jam kerja</TableHead>
              <TableHead>Metode</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.data.length === 0 ? <EmptyRow cols={9} /> : null}
            {result.data.map((r) => (
              <TableRow key={r.employee.id}>
                <EmployeeCell e={r.employee} />
                <TableCell>{r.shift?.code ?? '—'}</TableCell>
                <TableCell>
                  <Badge tone={STATE_TONE[r.state]}>{r.stateLabel}</Badge>
                </TableCell>
                <TableCell className="tabular-nums">{formatTime(r.checkInAt)}</TableCell>
                <TableCell className="tabular-nums">{formatTime(r.checkOutAt)}</TableCell>
                <TableCell className={NUM}>{dur(r.lateMinutes)}</TableCell>
                <TableCell className={NUM}>{dur(r.earlyLeaveMinutes)}</TableCell>
                <TableCell className={NUM}>{dur(r.workMinutes)}</TableCell>
                <TableCell className="text-xs">
                  {r.source ?? '—'}
                  {r.isRemote ? ' · WFH' : ''}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <Pager meta={meta} link={link} />
      </Card>
    </>
  );
}

// ------------------------------------------------------------------ rekap (T-09.06)

export async function RecapTab({ query, link }: TabProps) {
  const session = await requireSession();
  const result = await apiFetch<RecapItem[]>(`/reports/monthly${query}`, {}, session);
  if (!result.ok) return <ErrorText message={result.error.message} />;
  const meta = result.meta as unknown as PeriodReportMeta;
  const t = meta.totals;
  return (
    <>
      <PeriodLine meta={meta} />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <Tile label="% hadir" value={pct(t.attendanceRate)} />
        <Tile label="Hadir (hari)" value={t.present} />
        <Tile label="Terlambat" value={t.late} hint={dur(t.lateMinutes)} />
        <Tile label="Tidak hadir" value={t.absent} />
        <Tile label="Cuti/izin/sakit" value={t.leave + t.permit + t.sick + t.businessTrip} />
        <Tile label="Lembur disetujui" value={dur(t.overtimeMinutes)} />
      </div>
      <Card className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Karyawan</TableHead>
              {[
                'Hari kerja',
                'Hadir',
                'Terlambat',
                'Plg cepat',
                'Alpa',
                'Cuti',
                'Izin',
                'Sakit',
                'Dinas',
                'Jam kerja',
                'Lembur',
                '% Hadir',
              ].map((h) => (
                <TableHead key={h} className="text-right">
                  {h}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.data.length === 0 ? <EmptyRow cols={13} /> : null}
            {result.data.map(({ employee: e, recap: r }) => (
              <TableRow key={e.id}>
                <EmployeeCell e={e} />
                <TableCell className={NUM}>{r.workingDays}</TableCell>
                <TableCell className={NUM}>{r.present}</TableCell>
                <TableCell className={NUM}>
                  {r.late}
                  {r.late ? (
                    <span className="text-muted-foreground block text-xs">
                      {dur(r.lateMinutes)}
                    </span>
                  ) : null}
                </TableCell>
                <TableCell className={NUM}>{r.earlyLeave}</TableCell>
                <TableCell className={NUM}>{r.absent}</TableCell>
                <TableCell className={NUM}>{r.leave}</TableCell>
                <TableCell className={NUM}>{r.permit}</TableCell>
                <TableCell className={NUM}>{r.sick}</TableCell>
                <TableCell className={NUM}>{r.businessTrip}</TableCell>
                <TableCell className={NUM}>{dur(r.workMinutes)}</TableCell>
                <TableCell className={NUM}>{dur(r.overtimeMinutes)}</TableCell>
                <TableCell className={NUM}>{pct(r.attendanceRate)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <Pager meta={meta} link={link} />
      </Card>
      <p className="text-muted-foreground text-xs">
        Alpa = status tidak hadir + hari kerja yang sudah lewat tanpa catatan absensi. % hadir =
        hadir ÷ (hari kerja yang sudah lewat − cuti/izin/sakit/dinas).
      </p>
    </>
  );
}

// ------------------------------------------------------------------ disiplin (T-09.09)

export async function DisciplineTab({ query, link }: TabProps) {
  const session = await requireSession();
  const result = await apiFetch<RecapItem[]>(`/reports/discipline${query}`, {}, session);
  if (!result.ok) return <ErrorText message={result.error.message} />;
  const meta = result.meta as unknown as PeriodReportMeta;
  const t = meta.totals;
  const detail = (id: string) =>
    `/laporan/karyawan/${id}${toQuery({ from: meta.from, to: meta.to })}`;
  return (
    <>
      <PeriodLine meta={meta} />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Tile
          label="Karyawan bermasalah"
          value={meta.total}
          hint={`dari ${meta.employeesInScope ?? '—'} karyawan`}
        />
        <Tile label="Total keterlambatan" value={t.late} hint={dur(t.lateMinutes)} />
        <Tile label="Total tidak hadir" value={t.absent} />
        <Tile label="Total pulang cepat" value={t.earlyLeave} hint={dur(t.earlyLeaveMinutes)} />
      </div>
      <Card className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Karyawan</TableHead>
              {[
                'Hari kerja',
                'Terlambat',
                'Total telat',
                'Rata-rata',
                'Plg cepat',
                'Alpa',
                'Lupa pulang',
                '% Hadir',
              ].map((h) => (
                <TableHead key={h} className="text-right">
                  {h}
                </TableHead>
              ))}
              <TableHead className="sr-only">Rincian</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.data.length === 0 ? <EmptyRow cols={10} /> : null}
            {result.data.map(({ employee: e, recap: r, averageLateMinutes }) => (
              <TableRow key={e.id}>
                <EmployeeCell e={e} />
                <TableCell className={NUM}>{r.workingDays}</TableCell>
                <TableCell className={NUM}>{r.late}</TableCell>
                <TableCell className={NUM}>{dur(r.lateMinutes)}</TableCell>
                <TableCell className={NUM}>{dur(averageLateMinutes ?? 0)}</TableCell>
                <TableCell className={NUM}>{r.earlyLeave}</TableCell>
                <TableCell className={NUM}>{r.absent}</TableCell>
                <TableCell className={NUM}>{r.forgotCheckout}</TableCell>
                <TableCell className={NUM}>{pct(r.attendanceRate)}</TableCell>
                <TableCell>
                  <Link href={detail(e.id)} className="text-primary text-sm hover:underline">
                    Rincian
                  </Link>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <Pager meta={meta} link={link} />
      </Card>
    </>
  );
}

// ------------------------------------------------------------------ penolakan wajah (T-09.10)

export async function FaceTab({ query, link }: TabProps) {
  const session = await requireSession();
  const result = await apiFetch<FaceRejectionItem[]>(
    `/reports/face-rejections${query}`,
    {},
    session,
  );
  if (!result.ok) return <ErrorText message={result.error.message} />;
  const meta = result.meta as unknown as FaceRejectionMeta;
  const s = meta.summary;
  const top = s.topEmployees[0];
  return (
    <>
      <PeriodLine meta={meta} />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Tile label="Penolakan wajah" value={s.rejected} />
        <Tile label="Dugaan spoofing" value={s.spoofSuspected} hint="liveness gagal + spoof" />
        <Tile label="Percobaan wajah" value={s.faceAttempts} hint="karyawan dikenal" />
        <Tile
          label="Perkiraan FRR"
          value={pct(s.frr)}
          hint={`${s.falseRejects} ditolak wajah/kualitas`}
        />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Penolakan per hari</CardTitle>
          </CardHeader>
          <CardContent>
            <ColumnChart
              title="Jumlah penolakan wajah per hari"
              data={s.perDay}
              valueLabel="Penolakan"
            />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Berdasarkan alasan</CardTitle>
            <CardDescription>
              {top
                ? `Terbanyak: ${top.employee?.fullName ?? '—'} (${top.count}×)`
                : 'Belum ada penolakan.'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <BarList
              title="Penolakan berdasarkan alasan"
              items={s.byReason.map((r) => ({ label: r.label, value: r.count }))}
            />
          </CardContent>
        </Card>
      </div>
      <Card className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Waktu</TableHead>
              <TableHead>Karyawan</TableHead>
              <TableHead>Metode</TableHead>
              <TableHead>Alasan</TableHead>
              <TableHead className="text-right">Skor wajah</TableHead>
              <TableHead className="text-right">Skor liveness</TableHead>
              <TableHead>Lokasi</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.data.length === 0 ? <EmptyRow cols={7} /> : null}
            {result.data.map((l) => (
              <TableRow key={l.id}>
                <TableCell className="text-xs whitespace-nowrap">
                  {formatDateTime(l.occurredAt)}
                  <span className="text-muted-foreground block">
                    {l.type === 'IN' ? 'Masuk' : 'Pulang'}
                  </span>
                </TableCell>
                {l.employee ? (
                  <EmployeeCell e={l.employee} />
                ) : (
                  <TableCell className="text-muted-foreground">Tidak dikenal</TableCell>
                )}
                <TableCell className="text-xs">{l.method}</TableCell>
                <TableCell>
                  <Badge
                    tone={
                      l.rejectReason === 'SPOOF_SUSPECTED' || l.rejectReason === 'LIVENESS_FAILED'
                        ? 'danger'
                        : 'warning'
                    }
                  >
                    {l.reasonLabel}
                  </Badge>
                </TableCell>
                <TableCell className={NUM}>{l.faceScore?.toFixed(3) ?? '—'}</TableCell>
                <TableCell className={NUM}>{l.livenessScore?.toFixed(3) ?? '—'}</TableCell>
                <TableCell className="text-xs">{l.workLocation ?? '—'}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <Pager meta={meta} link={link} />
      </Card>
    </>
  );
}
