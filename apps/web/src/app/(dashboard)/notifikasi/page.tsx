import { buttonVariants, Card, CardContent, CardHeader, CardTitle } from '@hris/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { PageHeader, PageSkeleton } from '@/components/fields';
import { NotificationSettings } from '@/components/notification-settings';
import { apiFetch, requireSession } from '@/lib/auth/session';
import { formatDateTime, param, toQuery } from '@/lib/hris/format';
import type { NotificationItem, NotificationPreferences } from '@/lib/hris/types';
import { MarkAllReadButton, OpenNotification } from './notification-actions';

export const metadata: Metadata = { title: 'Notifikasi' };

export default function NotificationsPage({ searchParams }: PageProps<'/notifikasi'>) {
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader
        title="Notifikasi"
        description="Pengajuan yang menunggu Anda, hasil keputusan, pengingat absen, dan lainnya."
      />
      <Suspense fallback={<PageSkeleton />}>
        <NotificationList searchParams={searchParams} />
      </Suspense>
      <Suspense fallback={null}>
        <Settings />
      </Suspense>
    </div>
  );
}

async function NotificationList({
  searchParams,
}: {
  searchParams: PageProps<'/notifikasi'>['searchParams'];
}) {
  const session = await requireSession();
  const sp = await searchParams;
  const unreadOnly = param(sp.filter) === 'belum-dibaca';
  const page = Math.max(1, Number(param(sp.page)) || 1);
  const result = await apiFetch<NotificationItem[]>(
    `/notifications${toQuery({ page, pageSize: 20, unread: unreadOnly ? 'true' : undefined })}`,
    {},
    session,
  );
  if (!result.ok) {
    return (
      <p role="alert" className="text-destructive text-sm">
        {result.error.message}
      </p>
    );
  }
  const meta = result.meta as (typeof result.meta & { unread?: number }) | undefined;
  const filter = unreadOnly ? 'belum-dibaca' : undefined;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <nav className="flex gap-1" aria-label="Saring notifikasi">
          {[
            { key: undefined, label: 'Semua' },
            {
              key: 'belum-dibaca',
              label: `Belum dibaca${meta?.unread ? ` (${meta.unread})` : ''}`,
            },
          ].map((tab) => (
            <Link
              key={tab.label}
              href={`/notifikasi${toQuery({ filter: tab.key })}`}
              aria-current={tab.key === filter ? 'true' : undefined}
              className={buttonVariants({
                size: 'sm',
                variant: tab.key === filter ? 'secondary' : 'ghost',
              })}
            >
              {tab.label}
            </Link>
          ))}
        </nav>
        {meta?.unread ? <MarkAllReadButton /> : null}
      </div>
      {result.data.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {unreadOnly ? 'Tidak ada notifikasi yang belum dibaca.' : 'Belum ada notifikasi.'}
        </p>
      ) : (
        <Card>
          <ul className="divide-y">
            {result.data.map((item) => (
              <li key={item.id}>
                <OpenNotification id={item.id} url={item.data?.url ?? null} unread={!item.readAt}>
                  <span className="flex items-start gap-3">
                    <span
                      className={`mt-1.5 size-2 shrink-0 rounded-full ${item.readAt ? 'bg-transparent' : 'bg-primary'}`}
                      aria-label={item.readAt ? undefined : 'Belum dibaca'}
                    />
                    <span className="min-w-0">
                      <span className="block font-medium">{item.title}</span>
                      <span className="text-muted-foreground block text-sm">{item.body}</span>
                      <span className="text-muted-foreground block text-xs">
                        {formatDateTime(item.createdAt)}
                      </span>
                    </span>
                  </span>
                </OpenNotification>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {meta && meta.totalPages > 1 ? (
        <nav className="flex justify-between text-sm" aria-label="Halaman">
          <span className="text-muted-foreground">
            Halaman {meta.page} dari {meta.totalPages}
          </span>
          <div className="flex gap-1">
            {meta.page > 1 ? (
              <Link
                href={`/notifikasi${toQuery({ filter, page: meta.page - 1 })}`}
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
              >
                ← Sebelumnya
              </Link>
            ) : null}
            {meta.page < meta.totalPages ? (
              <Link
                href={`/notifikasi${toQuery({ filter, page: meta.page + 1 })}`}
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
              >
                Berikutnya →
              </Link>
            ) : null}
          </div>
        </nav>
      ) : null}
    </div>
  );
}

async function Settings() {
  const session = await requireSession();
  const prefs = await apiFetch<NotificationPreferences>('/notifications/preferences', {}, session);
  if (!prefs.ok) return null;
  return (
    <Card id="pengaturan">
      <CardHeader>
        <CardTitle>Pengaturan notifikasi</CardTitle>
      </CardHeader>
      <CardContent>
        <NotificationSettings initial={prefs.data} />
      </CardContent>
    </Card>
  );
}
