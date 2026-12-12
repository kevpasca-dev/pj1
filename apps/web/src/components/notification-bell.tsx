'use client';

import { Button } from '@hris/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { formatDateTime } from '@/lib/hris/format';
import type { NotificationItem } from '@/lib/hris/types';

type Envelope<T> = { success: true; data: T; meta?: { unread?: number } } | { success: false };

async function bff<T>(path: string, init?: RequestInit): Promise<Envelope<T> | null> {
  try {
    const response = await fetch(`/bff${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...init?.headers },
      cache: 'no-store',
    });
    return (await response.json()) as Envelope<T>;
  } catch {
    return null;
  }
}

/** Lonceng notifikasi di header (T-08.07): jumlah belum dibaca + daftar terbaru, real-time via SSE. */
export function NotificationBell() {
  const [unread, setUnread] = useState(0);
  const [items, setItems] = useState<NotificationItem[] | null>(null);
  const [open, setOpen] = useState(false);
  const [live, setLive] = useState(false);
  const router = useRouter();
  const panel = useRef<HTMLDivElement>(null);

  const loadList = useCallback(async () => {
    const result = await bff<NotificationItem[]>('/notifications?pageSize=8');
    if (result?.success) {
      setItems(result.data);
      setUnread(result.meta?.unread ?? 0);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void bff<{ count: number }>('/notifications/unread-count').then((result) => {
      if (!cancelled && result?.success) setUnread(result.data.count);
    });
    const source = new EventSource('/bff/notifications/stream');
    source.onopen = () => setLive(true);
    source.onerror = () => setLive(false);
    source.addEventListener('notification', (message) => {
      const item = JSON.parse((message as MessageEvent<string>).data) as NotificationItem;
      setUnread((n) => n + 1);
      setItems((prev) => (prev ? [item, ...prev].slice(0, 8) : prev));
    });
    return () => {
      cancelled = true;
      source.close();
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onClick = (event: MouseEvent) => {
      if (panel.current && !panel.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  async function openItem(item: NotificationItem) {
    setOpen(false);
    if (!item.readAt) {
      setUnread((n) => Math.max(0, n - 1));
      setItems(
        (prev) =>
          prev?.map((n) => (n.id === item.id ? { ...n, readAt: new Date().toISOString() } : n)) ??
          null,
      );
      void bff(`/notifications/${item.id}/read`, { method: 'POST', body: '{}' });
    }
    if (item.data?.url) router.push(item.data.url);
  }

  async function readAll() {
    const result = await bff('/notifications/read-all', { method: 'POST', body: '{}' });
    if (result?.success) {
      setUnread(0);
      setItems(
        (prev) =>
          prev?.map((n) => ({ ...n, readAt: n.readAt ?? new Date().toISOString() })) ?? null,
      );
    }
  }

  return (
    <div className="relative" ref={panel}>
      <Button
        variant="ghost"
        size="sm"
        className="relative"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={unread ? `Notifikasi, ${unread} belum dibaca` : 'Notifikasi'}
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) void loadList();
        }}
      >
        <svg
          viewBox="0 0 24 24"
          className="size-5"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          aria-hidden="true"
        >
          <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        {unread > 0 ? (
          <span className="bg-destructive absolute -top-0.5 -right-0.5 flex min-w-4 items-center justify-center rounded-full px-1 text-[10px] leading-4 font-semibold text-white">
            {unread > 99 ? '99+' : unread}
          </span>
        ) : null}
      </Button>
      {open ? (
        <div
          role="dialog"
          aria-label="Notifikasi"
          className="bg-background absolute right-0 z-30 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-lg border shadow-lg"
        >
          <div className="flex items-center justify-between border-b px-3 py-2">
            <span className="flex items-center gap-2 text-sm font-semibold">
              Notifikasi
              <span
                className={`size-2 rounded-full ${live ? 'bg-emerald-500' : 'bg-muted-foreground'}`}
                title={live ? 'Tersambung' : 'Menyambungkan…'}
                aria-hidden="true"
              />
            </span>
            {unread > 0 ? (
              <button
                type="button"
                className="text-primary text-xs hover:underline"
                onClick={readAll}
              >
                Tandai semua dibaca
              </button>
            ) : null}
          </div>
          <ul className="max-h-96 overflow-y-auto">
            {items === null ? (
              <li className="text-muted-foreground p-4 text-sm">Memuat…</li>
            ) : items.length === 0 ? (
              <li className="text-muted-foreground p-4 text-sm">Belum ada notifikasi.</li>
            ) : (
              items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => openItem(item)}
                    className={`hover:bg-muted block w-full border-b px-3 py-2 text-left last:border-b-0 ${item.readAt ? '' : 'bg-primary/5'}`}
                  >
                    <span className="flex items-start gap-2">
                      {!item.readAt ? (
                        <span
                          className="bg-primary mt-1.5 size-2 shrink-0 rounded-full"
                          aria-label="Belum dibaca"
                        />
                      ) : null}
                      <span className="min-w-0">
                        <span className="block text-sm font-medium">{item.title}</span>
                        <span className="text-muted-foreground line-clamp-2 block text-xs">
                          {item.body}
                        </span>
                        <span className="text-muted-foreground block text-[11px]">
                          {formatDateTime(item.createdAt)}
                        </span>
                      </span>
                    </span>
                  </button>
                </li>
              ))
            )}
          </ul>
          <Link
            href="/notifikasi"
            onClick={() => setOpen(false)}
            className="text-primary block border-t px-3 py-2 text-center text-sm hover:underline"
          >
            Lihat semua notifikasi
          </Link>
        </div>
      ) : null}
    </div>
  );
}
