import { EMPLOYMENT_STATUS_LABEL, FACE_STATUS_LABEL } from '@hris/shared';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@hris/ui';
import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Badge, PageHeader, PageSkeleton } from '@/components/fields';
import { NotificationSettings } from '@/components/notification-settings';
import { apiFetch, can, requireSession } from '@/lib/auth/session';
import { formatDate } from '@/lib/hris/format';
import type {
  AttendanceToday,
  EmployeeDetail,
  EmployeeDocument,
  NotificationPreferences,
} from '@/lib/hris/types';
import { DocumentsPanel } from '../karyawan/documents-panel';
import { PinForm } from './pin-form';
import { ProfileForm } from './profile-form';

export const metadata: Metadata = { title: 'Profil saya' };

export default function ProfilePage() {
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        title="Profil saya"
        description="Data kepegawaian dikelola HR; Anda dapat memperbarui data kontak pribadi."
      />
      <Suspense fallback={<PageSkeleton />}>
        <Profile />
      </Suspense>
      <Suspense fallback={null}>
        <NotificationPreferencesCard />
      </Suspense>
    </div>
  );
}

async function Profile() {
  const session = await requireSession();
  const result = await apiFetch<EmployeeDetail>('/employees/me', {}, session);
  if (!result.ok) {
    return (
      <Card>
        <CardContent className="text-muted-foreground pt-6 text-sm">
          Akun ini tidak terhubung ke data karyawan.
        </CardContent>
      </Card>
    );
  }
  const e = result.data;
  const documents = await apiFetch<EmployeeDocument[]>(`/employees/${e.id}/documents`, {}, session);
  const attendance = can(session.claims, 'attendance:self')
    ? await apiFetch<AttendanceToday>('/attendance/today', {}, session)
    : null;
  const rows: [string, string][] = [
    ['Nama', e.fullName],
    ['NIK', e.employeeNo],
    ['Email', e.email ?? '—'],
    ['Departemen', e.department?.name ?? '—'],
    ['Jabatan', e.position?.name ?? '—'],
    ['Atasan', e.manager?.fullName ?? '—'],
    ['Lokasi kerja', e.workLocation?.name ?? '—'],
    ['Tanggal masuk', formatDate(e.joinDate)],
    ['Status', EMPLOYMENT_STATUS_LABEL[e.employmentStatus]],
  ];
  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Data kepegawaian</CardTitle>
          <CardDescription>Hubungi HR bila ada data yang perlu dikoreksi.</CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-4 sm:grid-cols-3">
            {rows.map(([label, value]) => (
              <div key={label}>
                <dt className="text-muted-foreground text-xs">{label}</dt>
                <dd className="text-sm">{value}</dd>
              </div>
            ))}
            <div>
              <dt className="text-muted-foreground text-xs">Data wajah</dt>
              <dd>
                <Badge tone={e.faceStatus === 'ACTIVE' ? 'success' : 'neutral'}>
                  {FACE_STATUS_LABEL[e.faceStatus]}
                </Badge>
              </dd>
            </div>
          </dl>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Data pribadi</CardTitle>
        </CardHeader>
        <CardContent>
          <ProfileForm
            initial={{
              phone: e.phone,
              address: e.address,
              birthDate: e.birthDate,
              gender: e.gender,
            }}
          />
        </CardContent>
      </Card>
      {attendance?.ok ? (
        <Card id="pin-absen">
          <CardHeader>
            <CardTitle className="text-base">PIN absen</CardTitle>
            <CardDescription>
              Dipakai bersama selfie untuk absen cadangan; absen cadangan ditinjau atasan/HR.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <PinForm pinSet={attendance.data.pinSet} />
          </CardContent>
        </Card>
      ) : null}
      <DocumentsPanel
        employeeId={e.id}
        documents={documents.ok ? documents.data : []}
        canManage={false}
      />
    </>
  );
}

async function NotificationPreferencesCard() {
  const session = await requireSession();
  const prefs = await apiFetch<NotificationPreferences>('/notifications/preferences', {}, session);
  if (!prefs.ok) return null;
  return (
    <Card id="notifikasi">
      <CardHeader>
        <CardTitle>Notifikasi</CardTitle>
        <CardDescription>Email dan notifikasi push untuk perangkat ini.</CardDescription>
      </CardHeader>
      <CardContent>
        <NotificationSettings initial={prefs.data} />
      </CardContent>
    </Card>
  );
}
