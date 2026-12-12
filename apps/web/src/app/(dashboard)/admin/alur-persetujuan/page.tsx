import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AccessDenied, PageHeader, PageSkeleton } from '@/components/fields';
import { apiFetch, can, requireSession } from '@/lib/auth/session';
import type { ApprovalFlowsResult } from '@/lib/hris/types';
import { FlowEditor } from './flow-editor';

export const metadata: Metadata = { title: 'Alur persetujuan' };

export default function ApprovalFlowsPage() {
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        title="Alur persetujuan"
        description="Atur siapa saja yang menyetujui pengajuan cuti, lembur, dan koreksi absensi, berurutan langkah demi langkah."
      />
      <Suspense fallback={<PageSkeleton />}>
        <Flows />
      </Suspense>
    </div>
  );
}

async function Flows() {
  const session = await requireSession();
  if (!can(session.claims, 'settings:manage')) return <AccessDenied />;
  const result = await apiFetch<ApprovalFlowsResult>('/approval-flows', {}, session);
  if (!result.ok) {
    return (
      <p role="alert" className="text-destructive text-sm">
        {result.error.message}
      </p>
    );
  }
  return (
    <div className="space-y-4">
      <p className="text-muted-foreground text-sm">
        Langkah atasan langsung atau kepala departemen dilewati bila kosong, sama dengan pemohon,
        atau sama dengan langkah sebelumnya. Bila tidak ada penyetuju tersisa, pengajuan diteruskan
        ke HR Admin. Perubahan hanya berlaku untuk pengajuan baru.
      </p>
      {result.data.flows.map((flow) => (
        <FlowEditor
          key={`${flow.requestType}-${flow.updatedAt ?? 'default'}`}
          flow={flow}
          roles={result.data.roles}
        />
      ))}
    </div>
  );
}
