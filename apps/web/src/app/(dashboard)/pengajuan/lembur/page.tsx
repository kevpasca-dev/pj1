import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { AccessDenied, PageHeader, PageSkeleton } from '@/components/fields';
import { can, requireSession } from '@/lib/auth/session';
import { OvertimeForm } from './overtime-form';

export const metadata: Metadata = { title: 'Ajukan lembur' };

export default function NewOvertimePage() {
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageHeader
        title="Ajukan lembur"
        description="Bisa diajukan sebelum (rencana) atau sesudah dikerjakan. Durasi diverifikasi dengan jam absen aktual."
        actions={
          <Link href="/pengajuan?tab=lembur" className="text-primary text-sm underline">
            ← Pengajuan saya
          </Link>
        }
      />
      <Suspense fallback={<PageSkeleton />}>
        <Content />
      </Suspense>
    </div>
  );
}

async function Content() {
  const session = await requireSession();
  if (!can(session.claims, 'request:self')) return <AccessDenied />;
  return <OvertimeForm />;
}
