import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { AccessDenied, PageHeader, PageSkeleton } from '@/components/fields';
import { apiFetch, can, requireSession } from '@/lib/auth/session';
import type { LeaveBalanceSummary } from '@/lib/hris/types';
import { LeaveForm } from './leave-form';

export const metadata: Metadata = { title: 'Ajukan cuti' };

export default function NewLeavePage() {
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        title="Ajukan cuti, izin, atau sakit"
        description="Hari libur dan hari tanpa jadwal tidak memotong saldo. Pengajuan diteruskan ke atasan lalu HR."
        actions={
          <Link href="/pengajuan" className="text-primary text-sm underline">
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
  const balances = await apiFetch<LeaveBalanceSummary>('/leave-balances/me', {}, session);
  if (!balances.ok) {
    return (
      <p role="alert" className="text-destructive text-sm">
        {balances.error.message}
      </p>
    );
  }
  if (!balances.data.items.length) {
    return (
      <p className="text-muted-foreground text-sm">
        Belum ada jenis cuti yang dikonfigurasi. Hubungi HR.
      </p>
    );
  }
  return <LeaveForm balances={balances.data.items} year={balances.data.year} />;
}
