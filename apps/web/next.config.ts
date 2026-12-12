import { resolve } from 'node:path';
import type { NextConfig } from 'next';
import { STATIC_SECURITY_HEADERS } from './src/lib/security-headers';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Image Docker (T-12.01): server mandiri tanpa node_modules penuh. Dibatasi ke build image agar
  // `next start` (dev/CI/Playwright) tetap dipakai seperti biasa.
  ...(process.env.NEXT_OUTPUT === 'standalone'
    ? { output: 'standalone' as const, outputFileTracingRoot: resolve(process.cwd(), '../..') }
    : {}),
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    serverActions: {
      // Impor Excel karyawan maks. 2 MB + overhead multipart. Dokumen diunggah langsung ke
      // object storage (presigned URL), tidak lewat Server Action.
      bodySizeLimit: '2200kb',
    },
  },
  // Service worker Web Push (T-08.08): selalu ambil versi terbaru.
  async headers() {
    return [
      // Header keamanan dasar untuk semua path (T-10.02); CSP dipasang di proxy.ts.
      { source: '/:path*', headers: STATIC_SECURITY_HEADERS },
      ...(process.env.NODE_ENV === 'production'
        ? [
            {
              source: '/:path*',
              headers: [
                { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
              ],
            },
          ]
        : []),
      {
        source: '/sw.js',
        headers: [
          { key: 'Content-Type', value: 'application/javascript; charset=utf-8' },
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Content-Security-Policy', value: "default-src 'self'; script-src 'self'" },
        ],
      },
    ];
  },
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
};

export default nextConfig;
