'use client';

import { Button } from '@hris/ui';
import { useEffect, useState, useTransition } from 'react';
import { FormMessage } from '@/components/form-field';
import type { NotificationPreferences } from '@/lib/hris/types';
import { setEmailNotificationsAction } from '@/app/(dashboard)/notifikasi/actions';

type PushState = 'unsupported' | 'denied' | 'off' | 'on' | 'loading';

function base64UrlToBytes(value: string) {
  const base64 = (value + '='.repeat((4 - (value.length % 4)) % 4))
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  const raw = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

async function postBff(path: string, body: unknown) {
  const response = await fetch(`/bff${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = (await response.json().catch(() => null)) as {
    success: boolean;
    error?: { message: string };
  } | null;
  if (!json?.success) throw new Error(json?.error?.message ?? 'Permintaan gagal');
}

/** Preferensi email & aktivasi Web Push untuk perangkat ini (T-08.04, T-08.08). */
export function NotificationSettings({ initial }: { initial: NotificationPreferences }) {
  const [email, setEmail] = useState(initial.emailNotifications);
  const [push, setPush] = useState<PushState>('loading');
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    let cancelled = false;
    const supported =
      typeof window !== 'undefined' &&
      'serviceWorker' in navigator &&
      'PushManager' in window &&
      'Notification' in window;
    const detect = async (): Promise<PushState> => {
      if (!supported || !initial.push.enabled) return 'unsupported';
      if (Notification.permission === 'denied') return 'denied';
      const registration = await navigator.serviceWorker.getRegistration('/');
      const subscription = await registration?.pushManager.getSubscription();
      return subscription ? 'on' : 'off';
    };
    void detect()
      .catch((): PushState => 'off')
      .then((state) => {
        if (!cancelled) setPush(state);
      });
    return () => {
      cancelled = true;
    };
  }, [initial.push.enabled]);

  function toggleEmail(next: boolean) {
    setEmail(next);
    startTransition(async () => {
      const result = await setEmailNotificationsAction(next);
      if (!result.ok) setEmail(!next);
      setMessage(
        result.ok
          ? { type: 'success', text: result.message ?? 'Tersimpan' }
          : { type: 'error', text: result.error ?? 'Gagal menyimpan' },
      );
    });
  }

  async function enablePush() {
    setMessage(null);
    setPush('loading');
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setPush(permission === 'denied' ? 'denied' : 'off');
        return;
      }
      const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      await navigator.serviceWorker.ready;
      const subscription =
        (await registration.pushManager.getSubscription()) ??
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: base64UrlToBytes(initial.push.publicKey ?? ''),
        }));
      await postBff('/notifications/push/subscribe', subscription.toJSON());
      setPush('on');
      setMessage({ type: 'success', text: 'Notifikasi push aktif di perangkat ini.' });
    } catch (error) {
      setPush('off');
      setMessage({ type: 'error', text: `Gagal mengaktifkan push: ${(error as Error).message}` });
    }
  }

  async function disablePush() {
    setMessage(null);
    setPush('loading');
    try {
      const registration = await navigator.serviceWorker.getRegistration('/');
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) {
        await postBff('/notifications/push/unsubscribe', { endpoint: subscription.endpoint });
        await subscription.unsubscribe();
      }
      setPush('off');
      setMessage({ type: 'success', text: 'Notifikasi push dimatikan di perangkat ini.' });
    } catch (error) {
      setPush('on');
      setMessage({ type: 'error', text: (error as Error).message });
    }
  }

  return (
    <div className="space-y-4">
      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          className="mt-1"
          checked={email}
          disabled={pending}
          onChange={(e) => toggleEmail(e.target.checked)}
        />
        <span>
          <span className="block text-sm font-medium">Kirim salinan notifikasi ke email</span>
          <span className="text-muted-foreground block text-xs">
            Untuk pengajuan yang menunggu persetujuan, hasil keputusan, dan delegasi. Pengingat
            absen hanya tampil di aplikasi dan push.
          </span>
        </span>
      </label>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
        <div>
          <p className="text-sm font-medium">Notifikasi push di perangkat ini</p>
          <p className="text-muted-foreground text-xs">
            {push === 'unsupported'
              ? initial.push.enabled
                ? 'Browser ini tidak mendukung Web Push (di iOS, pasang aplikasi ke layar utama dahulu).'
                : 'Web Push belum dikonfigurasi di server.'
              : push === 'denied'
                ? 'Izin notifikasi diblokir. Izinkan lewat pengaturan situs di browser.'
                : push === 'on'
                  ? 'Aktif.'
                  : `Nonaktif. Terdaftar di ${initial.push.devices} perangkat.`}
          </p>
        </div>
        {push === 'on' ? (
          <Button variant="outline" size="sm" onClick={disablePush}>
            Matikan
          </Button>
        ) : push === 'off' ? (
          <Button size="sm" onClick={enablePush}>
            Aktifkan push
          </Button>
        ) : push === 'loading' ? (
          <Button size="sm" disabled>
            Memeriksa…
          </Button>
        ) : null}
      </div>
      {message ? <FormMessage type={message.type}>{message.text}</FormMessage> : null}
    </div>
  );
}
