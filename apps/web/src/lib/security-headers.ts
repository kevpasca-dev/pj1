/** Aset MediaPipe untuk deteksi wajah di browser (lihat @hris/face-client). */
const FACE_ASSET_ORIGINS = ['https://cdn.jsdelivr.net', 'https://storage.googleapis.com'];
const MAP_TILE_ORIGIN = 'https://tile.openstreetmap.org';

export interface CspOptions {
  dev: boolean;
  /** Origin object storage publik (presigned upload/download). */
  storageOrigin?: string;
  /** Permintaan datang lewat HTTPS → aktifkan upgrade-insecure-requests. */
  https: boolean;
}

/**
 * CSP aplikasi (T-10.02). Tanpa nonce karena halaman memakai Cache Components (shell statis
 * diprerender), sehingga skrip inline Next.js perlu 'unsafe-inline'. Proteksi utama tetap:
 * sumber skrip/koneksi/gambar dibatasi, tanpa plugin, tanpa framing, form hanya ke origin sendiri.
 */
export function buildCsp({ dev, storageOrigin, https }: CspOptions): string {
  const storage = storageOrigin ? [new URL(storageOrigin).origin] : [];
  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],
    'script-src': [
      "'self'",
      "'unsafe-inline'",
      "'wasm-unsafe-eval'",
      'https://cdn.jsdelivr.net',
      ...(dev ? ["'unsafe-eval'"] : []),
    ],
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:', 'blob:', MAP_TILE_ORIGIN, ...storage],
    'font-src': ["'self'", 'data:'],
    'connect-src': ["'self'", ...FACE_ASSET_ORIGINS, ...storage, ...(dev ? ['ws:'] : [])],
    'media-src': ["'self'", 'blob:'],
    'worker-src': ["'self'", 'blob:'],
    'manifest-src': ["'self'"],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
    'frame-ancestors': ["'none'"],
  };
  const policy = Object.entries(directives).map(([name, values]) => `${name} ${values.join(' ')}`);
  if (https) policy.push('upgrade-insecure-requests');
  return policy.join('; ');
}

/** Header keamanan untuk semua halaman (CSP ditambahkan terpisah di proxy). */
export const STATIC_SECURITY_HEADERS: { key: string; value: string }[] = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  // Kamera & lokasi dibutuhkan untuk absen; sisanya dimatikan.
  {
    key: 'Permissions-Policy',
    value:
      'camera=(self), geolocation=(self), microphone=(), payment=(), usb=(), interest-cohort=()',
  },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
];
