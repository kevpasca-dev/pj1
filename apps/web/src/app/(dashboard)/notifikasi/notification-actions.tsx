'use client';

import { Button } from '@hris/ui';
import { useRouter } from 'next/navigation';
import { type ReactNode, useTransition } from 'react';
import { markAllReadAction, markReadAction } from './actions';

export function MarkAllReadButton() {
  const [pending, startTransition] = useTransition();
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={pending}
      onClick={() => startTransition(async () => void (await markAllReadAction()))}
    >
      {pending ? 'Memproses…' : 'Tandai semua dibaca'}
    </Button>
  );
}

/** Baris notifikasi: tandai dibaca lalu buka halaman tujuannya. */
export function OpenNotification({
  id,
  url,
  unread,
  children,
}: {
  id: string;
  url: string | null;
  unread: boolean;
  children: ReactNode;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      className={`hover:bg-muted block w-full px-4 py-3 text-left ${unread ? 'bg-primary/5' : ''}`}
      onClick={() =>
        startTransition(async () => {
          if (unread) await markReadAction(id);
          if (url) router.push(url);
        })
      }
    >
      {children}
    </button>
  );
}
