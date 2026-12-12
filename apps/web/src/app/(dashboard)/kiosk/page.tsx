import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AccessDenied, PageSkeleton } from '@/components/fields';
import { apiFetch, can, requireSession } from '@/lib/auth/session';
import type { KioskInfo } from '@/lib/hris/types';
import { KioskScreen } from './kiosk-screen';

export const metadata: Metadata = { title: 'Kiosk absensi' };

export default function KioskPage() {
  return (
    <div className="mx-auto max-w-6xl">
      <Suspense fallback={<PageSkeleton />}>
        <Kiosk />
      </Suspense>
    </div>
  );
}

async function Kiosk() {
  const session = await requireSession();
  if (!can(session.claims, 'attendance:kiosk')) return <AccessDenied />;
  const info = await apiFetch<KioskInfo>('/kiosk/me', {}, session);
  if (!info.ok) {
    return (
      <div className="mx-auto max-w-xl rounded-xl border p-6">
        <h1 className="text-lg font-semibold">Kiosk belum siap</h1>
        <p className="text-muted-foreground text-sm">{info.error.message}</p>
      </div>
    );
  }
  return <KioskScreen info={info.data} />;
}
