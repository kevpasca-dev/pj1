import { type Permission, Role } from '@hris/shared';

/** Halaman yang boleh dibuka tanpa login. */
export const PUBLIC_PATHS = [
  '/login',
  '/forgot-password',
  '/reset-password',
  '/kebijakan-privasi',
] as const;

export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** Halaman awal setelah login, sesuai peran. */
export function homePathFor(role: string): string {
  return role === Role.KIOSK ? '/kiosk' : '/dashboard';
}

/**
 * Validasi parameter `next` agar tidak bisa dipakai untuk open redirect
 * (mis. `//evil.com` atau `https://evil.com`).
 */
export function safeNextPath(next: string | null | undefined): string | null {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\'))
    return null;
  if (isPublicPath(next.split('?')[0]!)) return null;
  return next;
}

export interface NavItem {
  href: string;
  label: string;
  /** Tampil bila pengguna punya salah satu izin ini. Kosong = semua pengguna login. */
  anyOf: Permission[];
}

export interface NavSection {
  title: string;
  items: NavItem[];
}

/** Menu sidebar. Item yang halamannya belum dibuat menampilkan halaman "segera hadir". */
export const NAVIGATION: NavSection[] = [
  {
    title: 'Utama',
    items: [
      { href: '/dashboard', label: 'Dasbor', anyOf: [] },
      { href: '/profil', label: 'Profil Saya', anyOf: ['attendance:self'] },
      { href: '/absensi', label: 'Absensi Saya', anyOf: ['attendance:self'] },
      { href: '/wajah-saya', label: 'Wajah Saya', anyOf: ['face:enroll-self'] },
      { href: '/pengajuan', label: 'Pengajuan Saya', anyOf: ['request:self'] },
      { href: '/privasi', label: 'Privasi & Data Saya', anyOf: ['attendance:self'] },
      {
        href: '/notifikasi',
        label: 'Notifikasi',
        anyOf: ['attendance:self', 'request:self', 'request:approve'],
      },
      { href: '/kiosk', label: 'Mode Kiosk', anyOf: ['attendance:kiosk'] },
    ],
  },
  {
    title: 'Tim',
    items: [
      {
        href: '/tim/absensi',
        label: 'Absensi Tim',
        anyOf: ['attendance:read-team', 'attendance:read-all'],
      },
      { href: '/tim/persetujuan', label: 'Persetujuan', anyOf: ['request:approve'] },
      { href: '/tim/delegasi', label: 'Delegasi', anyOf: ['request:approve'] },
    ],
  },
  {
    title: 'SDM',
    items: [
      { href: '/karyawan', label: 'Karyawan', anyOf: ['employee:read', 'employee:manage'] },
      {
        href: '/organisasi',
        label: 'Organisasi',
        anyOf: ['organization:read', 'organization:manage'],
      },
      {
        href: '/lokasi',
        label: 'Lokasi Kerja',
        anyOf: ['organization:read', 'organization:manage'],
      },
      { href: '/jadwal', label: 'Shift & Jadwal', anyOf: ['schedule:read', 'schedule:manage'] },
      { href: '/hari-libur', label: 'Hari Libur', anyOf: ['schedule:read', 'schedule:manage'] },
      { href: '/cuti', label: 'Cuti & Saldo', anyOf: ['leave:manage'] },
      { href: '/wajah', label: 'Verifikasi Wajah', anyOf: ['face:review'] },
      { href: '/laporan', label: 'Laporan', anyOf: ['report:read'] },
    ],
  },
  {
    title: 'Administrasi',
    items: [
      { href: '/admin/pengguna', label: 'Pengguna', anyOf: ['user:manage'] },
      { href: '/admin/peran', label: 'Peran & Izin', anyOf: ['role:manage'] },
      { href: '/admin/perangkat', label: 'Perangkat', anyOf: ['employee:manage'] },
      {
        href: '/admin/alur-persetujuan',
        label: 'Alur Persetujuan',
        anyOf: ['settings:manage'],
      },
      { href: '/admin/audit', label: 'Audit Log', anyOf: ['audit:read'] },
      {
        href: '/admin/pengaturan',
        label: 'Pengaturan',
        anyOf: ['settings:manage', 'company:manage'],
      },
    ],
  },
];

export function navigationFor(permissions: readonly string[]): NavSection[] {
  const owned = new Set(permissions);
  return NAVIGATION.map((section) => ({
    ...section,
    items: section.items.filter(
      (item) => item.anyOf.length === 0 || item.anyOf.some((p) => owned.has(p)),
    ),
  })).filter((section) => section.items.length > 0);
}

/** Item menu untuk path tertentu (dipakai halaman "segera hadir" untuk cek izin). */
export function navItemFor(pathname: string): NavItem | undefined {
  return NAVIGATION.flatMap((s) => s.items).find((item) => item.href === pathname);
}
