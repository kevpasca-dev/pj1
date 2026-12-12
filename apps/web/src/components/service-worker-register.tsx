'use client';

import { useEffect } from 'react';

/** Mendaftarkan service worker PWA (T-12.08) di produksi; dev dilewati agar HMR tidak ter-cache. */
export function ServiceWorkerRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined);
  }, []);
  return null;
}
