import { Role } from '@hris/shared';
import { Button } from '@hris/ui';
import Link from 'next/link';
import { Suspense } from 'react';
import { NotificationBell } from '@/components/notification-bell';
import { navigationFor } from '@/lib/auth/routes';
import { getCurrentUser, requireSession } from '@/lib/auth/session';
import { logoutAction, logoutAllAction } from '../(auth)/actions';
import { MobileNav, NavLinks } from './nav-links';

/**
 * Kerangka dasbor (T-02.11). Bagian yang membaca sesi berada di balik <Suspense> sehingga
 * kerangka statis tampil seketika dan menu/profil menyusul (Cache Components).
 */
export default function DashboardLayout({ children }: LayoutProps<'/'>) {
  return (
    <div className="flex min-h-screen flex-1">
      <aside className="bg-muted/30 hidden w-64 shrink-0 flex-col border-r md:flex">
        <Link
          href="/dashboard"
          className="flex h-14 items-center gap-2 border-b px-5 font-semibold"
        >
          <span className="bg-primary text-primary-foreground flex size-7 items-center justify-center rounded-md text-sm">
            H
          </span>
          HRIS Absensi
        </Link>
        <div className="flex-1 overflow-y-auto p-3">
          <Suspense fallback={<SidebarSkeleton />}>
            <SidebarNav />
          </Suspense>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 items-center justify-between gap-3 border-b px-4 md:px-6">
          <div className="flex items-center gap-2">
            <Suspense fallback={null}>
              <MobileSidebar />
            </Suspense>
            <span className="font-semibold md:hidden">HRIS Absensi</span>
          </div>
          <div className="flex items-center gap-1">
            <Suspense fallback={null}>
              <Bell />
            </Suspense>
            <Suspense fallback={<div className="bg-muted h-8 w-40 animate-pulse rounded-md" />}>
              <UserMenu />
            </Suspense>
          </div>
        </header>
        <main className="flex-1 p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}

async function SidebarNav() {
  const { claims } = await requireSession();
  return <NavLinks sections={navigationFor(claims.perms)} />;
}

async function MobileSidebar() {
  const { claims } = await requireSession();
  return <MobileNav sections={navigationFor(claims.perms)} />;
}

/** Lonceng notifikasi; akun kiosk tidak menerima notifikasi pribadi. */
async function Bell() {
  const { claims } = await requireSession();
  return claims.role === Role.KIOSK ? null : <NotificationBell />;
}

async function UserMenu() {
  const user = await getCurrentUser();
  const name = user.employee?.fullName ?? user.email;
  return (
    <details className="relative">
      <summary className="hover:bg-muted flex cursor-pointer list-none items-center gap-3 rounded-md px-2 py-1">
        <span className="bg-primary/10 text-primary flex size-8 items-center justify-center rounded-full text-sm font-semibold">
          {name.charAt(0).toUpperCase()}
        </span>
        <span className="hidden text-left sm:block">
          <span className="block text-sm leading-tight font-medium">{name}</span>
          <span className="text-muted-foreground block text-xs leading-tight">{user.roleName}</span>
        </span>
      </summary>
      <div className="bg-background absolute right-0 z-20 mt-2 w-60 rounded-lg border p-2 shadow-lg">
        <div className="border-b px-2 pb-2">
          <p className="truncate text-sm font-medium">{name}</p>
          <p className="text-muted-foreground truncate text-xs">{user.email}</p>
        </div>
        <form action={logoutAction} className="mt-2">
          <Button type="submit" variant="ghost" className="w-full justify-start">
            Keluar
          </Button>
        </form>
        <form action={logoutAllAction}>
          <Button type="submit" variant="ghost" className="w-full justify-start">
            Keluar dari semua perangkat
          </Button>
        </form>
      </div>
    </details>
  );
}

function SidebarSkeleton() {
  return (
    <div className="space-y-2" aria-hidden="true">
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="bg-muted h-8 animate-pulse rounded-md" />
      ))}
    </div>
  );
}
