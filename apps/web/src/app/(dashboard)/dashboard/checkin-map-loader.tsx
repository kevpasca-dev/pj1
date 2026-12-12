'use client';

import dynamic from 'next/dynamic';
import type { MapLocation, MapPoint } from '@/lib/hris/types';

// Leaflet butuh `window`: muat hanya di browser.
const CheckinMap = dynamic(() => import('./checkin-map'), {
  ssr: false,
  loading: () => <div className="bg-muted h-80 w-full animate-pulse rounded-lg" />,
});

const LEGEND = [
  { color: '#008a17', label: 'Diterima' },
  { color: '#d28e05', label: 'Menunggu review' },
  { color: '#ec4647', label: 'Ditolak' },
];

export function CheckinMapLoader(props: { points: MapPoint[]; locations: MapLocation[] }) {
  return (
    <div className="space-y-2">
      <CheckinMap {...props} />
      <ul className="text-muted-foreground flex flex-wrap gap-3 text-xs">
        {LEGEND.map((l) => (
          <li key={l.label} className="flex items-center gap-1.5">
            <span
              className="inline-block h-2.5 w-2.5 rounded-full"
              style={{ background: l.color }}
            />
            {l.label}
          </li>
        ))}
        <li className="flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-full border border-[#257de0]" />
          Radius lokasi kerja
        </li>
        <li>{props.points.length} titik GPS hari ini</li>
      </ul>
    </div>
  );
}
