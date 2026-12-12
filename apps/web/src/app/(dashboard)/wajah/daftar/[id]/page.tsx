import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { AccessDenied, PageHeader, PageSkeleton } from '@/components/fields';
import { apiFetch, can, requireSession } from '@/lib/auth/session';
import type { FaceStatusInfo } from '@/lib/hris/types';
import { FaceEnrollmentPanel } from '../../../wajah-saya/face-enrollment-panel';

export const metadata: Metadata = { title: 'Daftarkan wajah karyawan' };

/** Pendaftaran wajah didampingi HR (mis. karyawan tanpa ponsel berkamera). */
export default function AssistedEnrollmentPage({ params }: PageProps<'/wajah/daftar/[id]'>) {
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader
        title="Daftarkan wajah karyawan"
        description="Pendaftaran didampingi HR langsung aktif bila tidak terindikasi duplikat."
        actions={
          <Link href="/wajah" className="text-sm underline">
            Kembali ke antrean
          </Link>
        }
      />
      <Suspense fallback={<PageSkeleton />}>
        <Assisted params={params} />
      </Suspense>
    </div>
  );
}

async function Assisted({ params }: { params: PageProps<'/wajah/daftar/[id]'>['params'] }) {
  const session = await requireSession();
  if (!can(session.claims, 'face:review')) return <AccessDenied />;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return <AccessDenied />;
  const status = await apiFetch<FaceStatusInfo>(`/face/status?employeeId=${id}`, {}, session);
  if (!status.ok) {
    return (
      <p role="alert" className="text-destructive text-sm">
        {status.error.message}
      </p>
    );
  }
  return <FaceEnrollmentPanel info={status.data} assisted />;
}
