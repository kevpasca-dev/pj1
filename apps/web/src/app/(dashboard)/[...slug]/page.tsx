import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@hris/ui';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { navItemFor } from '@/lib/auth/routes';
import { requireSession } from '@/lib/auth/session';

/**
 * Halaman sementara untuk menu yang modulnya belum dibangun. Rute spesifik yang dibuat
 * di fase berikutnya otomatis menggantikan halaman ini.
 */
export default function PlaceholderPage({ params }: PageProps<'/[...slug]'>) {
  return (
    <Suspense
      fallback={<div className="bg-muted mx-auto h-40 max-w-xl animate-pulse rounded-xl" />}
    >
      <Placeholder params={params} />
    </Suspense>
  );
}

async function Placeholder({ params }: { params: PageProps<'/[...slug]'>['params'] }) {
  const { slug } = await params;
  const item = navItemFor(`/${slug.join('/')}`);
  if (!item) notFound();

  const { claims } = await requireSession();
  const allowed = item.anyOf.length === 0 || item.anyOf.some((p) => claims.perms.includes(p));

  return (
    <Card className="mx-auto max-w-xl">
      <CardHeader>
        <CardTitle>{allowed ? item.label : 'Akses ditolak'}</CardTitle>
        <CardDescription>
          {allowed
            ? 'Modul ini sedang dikembangkan dan akan tersedia pada fase berikutnya.'
            : 'Anda tidak memiliki hak akses untuk membuka halaman ini.'}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Link href="/dashboard" className="text-primary text-sm hover:underline">
          Kembali ke dasbor
        </Link>
      </CardContent>
    </Card>
  );
}
