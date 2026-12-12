import {
  ATTENDANCE_STATUS_LABEL,
  type AttendanceStatus,
  EMPLOYMENT_STATUS_LABEL,
  FACE_STATUS_LABEL,
  GENDER_LABEL,
} from '@hris/shared';
import { Card, CardContent, CardHeader, CardTitle, buttonVariants } from '@hris/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { type ReactNode, Suspense } from 'react';
import { Badge, PageHeader, PageSkeleton } from '@/components/fields';
import { FormMessage } from '@/components/form-field';
import { apiFetch, can, requireSession } from '@/lib/auth/session';
import { formatDate, formatDateTime, param } from '@/lib/hris/format';
import type { EmployeeDetail, EmployeeDocument } from '@/lib/hris/types';
import { DocumentsPanel } from '../documents-panel';
import { FaceActions } from './face-actions';
import { StatusActions } from './status-actions';

export const metadata: Metadata = { title: 'Detail karyawan' };

export default function EmployeeDetailPage({ params, searchParams }: PageProps<'/karyawan/[id]'>) {
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <Suspense fallback={<PageSkeleton />}>
        <Detail params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="text-sm">{children ?? '—'}</dd>
    </div>
  );
}

async function Detail({
  params,
  searchParams,
}: {
  params: PageProps<'/karyawan/[id]'>['params'];
  searchParams: PageProps<'/karyawan/[id]'>['searchParams'];
}) {
  const session = await requireSession();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const sp = await searchParams;

  const [result, documents] = await Promise.all([
    apiFetch<EmployeeDetail>(`/employees/${id}`, {}, session),
    apiFetch<EmployeeDocument[]>(`/employees/${id}/documents`, {}, session),
  ]);
  if (!result.ok) notFound();
  const e = result.data;
  const canManage = can(session.claims, 'employee:manage');
  const attendanceEntries = Object.entries(e.attendanceThisMonth.byStatus);

  return (
    <>
      {param(sp.dibuat) ? (
        <FormMessage type="success">
          Karyawan berhasil ditambahkan
          {e.account
            ? param(sp.undangan) === 'gagal'
              ? ', tetapi email undangan gagal dikirim.'
              : ' dan email undangan telah dikirim.'
            : '.'}
        </FormMessage>
      ) : null}
      {param(sp.disimpan) ? <FormMessage type="success">Perubahan disimpan.</FormMessage> : null}

      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {e.fullName}
            {!e.isActive ? <Badge tone="danger">Nonaktif</Badge> : null}
          </span>
        }
        description={`NIK ${e.employeeNo}${e.position ? ` · ${e.position.name}` : ''}${e.department ? ` · ${e.department.name}` : ''}`}
        actions={
          canManage ? (
            <>
              {e.isActive ? (
                <Link
                  href={`/karyawan/${e.id}/ubah`}
                  className={buttonVariants({ variant: 'outline' })}
                >
                  Ubah data
                </Link>
              ) : null}
              {e.id !== session.claims.emp ? (
                <StatusActions employeeId={e.id} employeeName={e.fullName} isActive={e.isActive} />
              ) : null}
            </>
          ) : null
        }
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Data pribadi & kepegawaian</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-4 sm:grid-cols-2">
              <Item label="Email">{e.email}</Item>
              <Item label="Telepon">{e.phone}</Item>
              <Item label="Tanggal lahir">{formatDate(e.birthDate)}</Item>
              <Item label="Jenis kelamin">{e.gender ? GENDER_LABEL[e.gender] : null}</Item>
              <div className="sm:col-span-2">
                <Item label="Alamat">{e.address}</Item>
              </div>
              <Item label="Tanggal masuk">{formatDate(e.joinDate)}</Item>
              <Item label="Status kepegawaian">{EMPLOYMENT_STATUS_LABEL[e.employmentStatus]}</Item>
              <Item label="Departemen">{e.department?.name}</Item>
              <Item label="Jabatan">{e.position?.name}</Item>
              <Item label="Atasan langsung">
                {e.manager ? (
                  <Link href={`/karyawan/${e.manager.id}`} className="text-primary hover:underline">
                    {e.manager.fullName}
                  </Link>
                ) : null}
              </Item>
              <Item label="Lokasi kerja">{e.workLocation?.name}</Item>
              <Item label="Absen remote">{e.allowRemote ? 'Diizinkan' : 'Tidak'}</Item>
              <Item label="Kepala departemen">{e.headOf?.name}</Item>
              {!e.isActive ? (
                <Item label="Dinonaktifkan">{formatDateTime(e.deactivatedAt)}</Item>
              ) : null}
            </dl>
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Akun & wajah</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              {e.account ? (
                <dl className="space-y-3">
                  <Item label="Email login">{e.account.email}</Item>
                  <Item label="Peran">{e.account.role.name}</Item>
                  <Item label="Status akun">
                    <span className="flex gap-1">
                      <Badge tone={e.account.isActive ? 'success' : 'danger'}>
                        {e.account.isActive ? 'Aktif' : 'Nonaktif'}
                      </Badge>
                      {e.account.isLocked ? <Badge tone="warning">Terkunci</Badge> : null}
                    </span>
                  </Item>
                  <Item label="Login terakhir">{formatDateTime(e.account.lastLoginAt)}</Item>
                </dl>
              ) : (
                <p className="text-muted-foreground">Belum memiliki akun login.</p>
              )}
              <Item label="Data wajah">
                <Badge tone={e.faceStatus === 'ACTIVE' ? 'success' : 'neutral'}>
                  {FACE_STATUS_LABEL[e.faceStatus]}
                </Badge>
              </Item>
              {e.isActive &&
              (can(session.claims, 'face:review') || can(session.claims, 'face:reset')) ? (
                <FaceActions
                  employeeId={e.id}
                  employeeName={e.fullName}
                  canEnroll={can(session.claims, 'face:review')}
                  canReset={can(session.claims, 'face:reset')}
                  enrolled={e.faceStatus !== 'NOT_ENROLLED'}
                />
              ) : null}
              <Item label="Perangkat terdaftar">{e.counts.devices}</Item>
              <Item label="Bawahan langsung">{e.counts.subordinates}</Item>
            </CardContent>
          </Card>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Ringkasan absensi{' '}
              {new Intl.DateTimeFormat('id-ID', {
                month: 'long',
                year: 'numeric',
                timeZone: 'UTC',
              }).format(new Date(`${e.attendanceThisMonth.month}-01T00:00:00Z`))}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {attendanceEntries.length === 0 ? (
              <p className="text-muted-foreground text-sm">Belum ada data absensi bulan ini.</p>
            ) : (
              <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {attendanceEntries.map(([status, count]) => (
                  <li key={status} className="rounded-lg border p-3">
                    <p className="text-2xl font-semibold">{count}</p>
                    <p className="text-muted-foreground text-xs">
                      {ATTENDANCE_STATUS_LABEL[status as AttendanceStatus] ?? status}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Saldo cuti {new Date().getUTCFullYear()}</CardTitle>
          </CardHeader>
          <CardContent>
            {e.leaveBalances.length === 0 ? (
              <p className="text-muted-foreground text-sm">Belum ada saldo cuti.</p>
            ) : (
              <ul className="divide-y">
                {e.leaveBalances.map((b) => (
                  <li
                    key={b.leaveType.id}
                    className="flex items-center justify-between py-2 text-sm"
                  >
                    <span>{b.leaveType.name}</span>
                    <span>
                      <strong>{b.remaining}</strong>
                      <span className="text-muted-foreground"> / {b.entitled} hari</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <DocumentsPanel
        employeeId={e.id}
        documents={documents.ok ? documents.data : []}
        canManage={canManage && e.isActive}
      />
    </>
  );
}
