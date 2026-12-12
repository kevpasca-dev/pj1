'use client';

import 'leaflet/dist/leaflet.css';
import { Circle, CircleMarker, MapContainer, TileLayer, Tooltip } from 'react-leaflet';
import type { MapLocation, MapPoint } from '@/lib/hris/types';

const RESULT_STYLE: Record<MapPoint['result'], { color: string; label: string }> = {
  ACCEPTED: { color: '#008a17', label: 'Diterima' },
  PENDING_REVIEW: { color: '#d28e05', label: 'Menunggu review' },
  REJECTED: { color: '#ec4647', label: 'Ditolak' },
};

const time = new Intl.DateTimeFormat('id-ID', {
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Asia/Jakarta',
});

/** Peta titik absen hari ini + lingkar geofence lokasi kerja (OpenStreetMap). */
export default function CheckinMap({
  points,
  locations,
}: {
  points: MapPoint[];
  locations: MapLocation[];
}) {
  const all = [...points, ...locations];
  const bounds = all.length
    ? ([
        [Math.min(...all.map((p) => p.latitude)), Math.min(...all.map((p) => p.longitude))],
        [Math.max(...all.map((p) => p.latitude)), Math.max(...all.map((p) => p.longitude))],
      ] as [[number, number], [number, number]])
    : undefined;
  return (
    <MapContainer
      bounds={bounds}
      boundsOptions={{ padding: [32, 32], maxZoom: 16 }}
      center={bounds ? undefined : [-6.2, 106.816666]}
      zoom={bounds ? undefined : 11}
      scrollWheelZoom={false}
      className="h-80 w-full rounded-lg"
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        maxZoom={19}
      />
      {locations.map((l) => (
        <Circle
          key={l.id}
          center={[l.latitude, l.longitude]}
          radius={l.radiusM}
          pathOptions={{ color: '#257de0', weight: 1.5, fillOpacity: 0.08 }}
        >
          <Tooltip>
            {l.name} · radius {l.radiusM} m
          </Tooltip>
        </Circle>
      ))}
      {points.map((p) => {
        const style = RESULT_STYLE[p.result];
        return (
          <CircleMarker
            key={p.id}
            center={[p.latitude, p.longitude]}
            radius={6}
            pathOptions={{ color: '#ffffff', weight: 2, fillColor: style.color, fillOpacity: 0.95 }}
          >
            <Tooltip>
              <strong>{p.employee?.fullName ?? 'Tidak dikenal'}</strong>
              <br />
              {p.type === 'IN' ? 'Masuk' : 'Pulang'} {time.format(new Date(p.occurredAt))} ·{' '}
              {style.label}
              {p.accuracyM ? ` · ±${Math.round(p.accuracyM)} m` : ''}
            </Tooltip>
          </CircleMarker>
        );
      })}
    </MapContainer>
  );
}

export { RESULT_STYLE };
