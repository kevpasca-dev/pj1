import { redirect } from 'next/navigation';

/** Pengguna login diarahkan proxy.ts ke halaman awal perannya; ini hanya cadangan. */
export default function RootPage() {
  redirect('/dashboard');
}
