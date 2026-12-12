import type { MetadataRoute } from 'next';

/** Manifest PWA (T-12.08): bisa dipasang di layar utama HP & tablet kiosk. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'HRIS Absensi',
    short_name: 'Absensi',
    description: 'Absensi pengenalan wajah, cuti, lembur, dan slip data SDM.',
    lang: 'id',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#1f5a9e',
    categories: ['business', 'productivity'],
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      { src: '/icons/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
    ],
    shortcuts: [
      { name: 'Absen sekarang', short_name: 'Absen', url: '/absensi' },
      { name: 'Ajukan cuti', short_name: 'Cuti', url: '/pengajuan/cuti' },
    ],
  };
}
