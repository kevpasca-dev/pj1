'use client';

import 'leaflet/dist/leaflet.css';
import { useEffect } from 'react';
import {
  Circle,
  CircleMarker,
  MapContainer,
  Polygon,
  Polyline,
  TileLayer,
  Tooltip,
  useMap,
  useMapEvents,
} from 'react-leaflet';

export type MapMode = 'radius' | 'polygon' | 'test';

export interface LocationMapProps {
  center: { latitude: number; longitude: number };
  radiusM: number;
  /** [lng, lat] */
  polygon: [number, number][];
  mode: MapMode;
  testPoint: { latitude: number; longitude: number; inside: boolean } | null;
  /** Lokasi lain sebagai konteks (ditampilkan samar). */
  others: { id: string; name: string; latitude: number; longitude: number; radiusM: number }[];
  /** Berubah → peta dipusatkan ulang ke `center`. */
  focusKey: string;
  onMapClick: (latitude: number, longitude: number) => void;
}

function ClickHandler({ onMapClick }: Pick<LocationMapProps, 'onMapClick'>) {
  useMapEvents({ click: (e) => onMapClick(e.latlng.lat, e.latlng.lng) });
  return null;
}

function Recenter({ center, focusKey }: Pick<LocationMapProps, 'center' | 'focusKey'>) {
  const map = useMap();
  useEffect(() => {
    map.setView([center.latitude, center.longitude], Math.max(map.getZoom(), 16));
    // Hanya saat fokus berganti, bukan setiap kali titik digeser.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey, map]);
  return null;
}

/** Peta OpenStreetMap untuk menandai titik pusat, radius, dan poligon geofence. */
export default function LocationMap({
  center,
  radiusM,
  polygon,
  mode,
  testPoint,
  others,
  focusKey,
  onMapClick,
}: LocationMapProps) {
  const latLngs = polygon.map(([lng, lat]) => [lat, lng] as [number, number]);
  const position: [number, number] = [center.latitude, center.longitude];
  const usePolygon = polygon.length >= 3;

  return (
    <MapContainer
      center={position}
      zoom={16}
      scrollWheelZoom
      className="h-full min-h-80 w-full rounded-lg"
      style={{ cursor: 'crosshair' }}
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        maxZoom={19}
      />
      <ClickHandler onMapClick={onMapClick} />
      <Recenter center={center} focusKey={focusKey} />

      {others.map((o) => (
        <Circle
          key={o.id}
          center={[o.latitude, o.longitude]}
          radius={o.radiusM}
          pathOptions={{ color: '#64748b', weight: 1, fillOpacity: 0.05, dashArray: '4 4' }}
        >
          <Tooltip>{o.name}</Tooltip>
        </Circle>
      ))}

      {usePolygon ? (
        <Polygon positions={latLngs} pathOptions={{ color: '#2563eb', fillOpacity: 0.15 }} />
      ) : (
        <Circle
          center={position}
          radius={radiusM}
          pathOptions={{
            color: '#2563eb',
            fillOpacity: 0.15,
            dashArray: mode === 'polygon' ? '6 6' : undefined,
          }}
        />
      )}
      {mode === 'polygon' && polygon.length > 0 && polygon.length < 3 ? (
        <Polyline positions={latLngs} pathOptions={{ color: '#2563eb', dashArray: '4 4' }} />
      ) : null}
      {mode === 'polygon'
        ? latLngs.map((p, i) => (
            <CircleMarker
              key={`${p[0]}-${p[1]}-${i}`}
              center={p}
              radius={5}
              pathOptions={{ color: '#1d4ed8', fillColor: '#fff', fillOpacity: 1, weight: 2 }}
            >
              <Tooltip>Titik {i + 1}</Tooltip>
            </CircleMarker>
          ))
        : null}

      <CircleMarker
        center={position}
        radius={7}
        pathOptions={{ color: '#1d4ed8', fillColor: '#3b82f6', fillOpacity: 1, weight: 2 }}
      >
        <Tooltip>Titik pusat</Tooltip>
      </CircleMarker>

      {testPoint ? (
        <CircleMarker
          center={[testPoint.latitude, testPoint.longitude]}
          radius={7}
          pathOptions={{
            color: testPoint.inside ? '#15803d' : '#b91c1c',
            fillColor: testPoint.inside ? '#22c55e' : '#ef4444',
            fillOpacity: 1,
            weight: 2,
          }}
        >
          <Tooltip permanent direction="top">
            {testPoint.inside ? 'Di dalam area' : 'Di luar area'}
          </Tooltip>
        </CircleMarker>
      ) : null}
    </MapContainer>
  );
}
