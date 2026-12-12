import type { CompanySettings } from '@hris/shared';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@hris/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { AccessDenied, NativeSelect, PageHeader, PageSkeleton } from '@/components/fields';
import { apiFetch, can, requireSession } from '@/lib/auth/session';
import { resolvePageCompany } from '@/lib/hris/company';
import { param } from '@/lib/hris/format';
import { PrivacySettingsForm } from './privacy-settings-form';

export const metadata: Metadata = { title: 'Pengaturan' };

export default function SettingsPage({ searchParams }: PageProps<'/admin/pengaturan'>) {
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        title="Pengaturan"
        description="Pengaturan perusahaan yang berkaitan dengan keamanan & privasi data."
      />
      <Suspense fallback={<PageSkeleton />}>
        <Settings searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Settings({
  searchParams,
}: {
  searchParams: PageProps<'/admin/pengaturan'>['searchParams'];
}) {
  const session = await requireSession();
  if (!can(session.claims, 'settings:manage')) return <AccessDenied />;
  const sp = await searchParams;
  const { companyId, companies } = await resolvePageCompany(session, param(sp.companyId));
  if (!companyId) return <p className="text-muted-foreground text-sm">Belum ada perusahaan.</p>;
  const result = await apiFetch<CompanySettings>(`/companies/${companyId}/settings`, {}, session);
  if (!result.ok) {
    return (
      <p role="alert" className="text-destructive text-sm">
        {result.error.message}
      </p>
    );
  }
  const settings = result.data;
  return (
    <>
      {companies.length ? (
        <form className="flex gap-2">
          <NativeSelect name="companyId" defaultValue={companyId} aria-label="Perusahaan">
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </NativeSelect>
          <button type="submit" className="text-sm underline underline-offset-4">
            Tampilkan
          </button>
        </form>
      ) : null}
      <Card>
        <CardHeader>
          <CardTitle>Privasi & retensi data</CardTitle>
          <CardDescription>
            Diterapkan oleh job harian dini hari. Perubahan dicatat di{' '}
            <Link href="/admin/audit?entity=settings" className="underline underline-offset-4">
              audit log
            </Link>{' '}
            beserta nilai sebelumnya.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <PrivacySettingsForm
            key={companyId}
            companyId={companyId}
            values={{
              photoRetentionDays: settings.attendance.photoRetentionDays,
              inactiveBiometricDays: settings.privacy.inactiveBiometricDays,
              auditLogRetentionDays: settings.privacy.auditLogRetentionDays,
            }}
          />
        </CardContent>
      </Card>
    </>
  );
}
