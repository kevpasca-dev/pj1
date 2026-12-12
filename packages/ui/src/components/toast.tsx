'use client';

import { Toaster as SonnerToaster, toast, type ToasterProps } from 'sonner';

/** Pasang sekali di root layout. Panggil `toast.success(...)` / `toast.error(...)` di mana saja. */
export function Toaster(props: ToasterProps) {
  return <SonnerToaster position="top-right" richColors closeButton {...props} />;
}

export { toast };
