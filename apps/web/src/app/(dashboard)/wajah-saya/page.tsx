import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AccessDenied, PageHeader, PageSkeleton } from '@/components/fields';
import { apiFetch, can, requireSession } from '@/lib/auth/session';
import type { FaceStatusInfo } from '@/lib/hris/types';
import { FaceEnrollmentPanel } from './face-enrollment-panel';

export const metadata: Metadata = { title: 'Wajah saya' };

export default function MyFacePage() {
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader
        title="Wajah saya"
        description="Daftarkan wajah untuk absen dengan pengenalan wajah. Data wajah disimpan terenkripsi; foto hanya disimpan sementara untuk peninjauan HR."
      />
      <Suspense fallback={<PageSkeleton />}>
        <MyFace />
      </Suspense>
    </div>
  );
}

async function MyFace() {
  const session = await requireSession();
  if (!can(session.claims, 'face:enroll-self')) return <AccessDenied />;
  const status = await apiFetch<FaceStatusInfo>('/face/status', {}, session);
  if (!status.ok) {
    return (
      <p role="alert" className="text-destructive text-sm">
        {status.error.message}
      </p>
    );
  }
  return <FaceEnrollmentPanel info={status.data} />;
}
