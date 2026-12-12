import { z } from 'zod';

export const coordinateSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracy: z.number().nonnegative().optional(),
});
export type Coordinate = z.infer<typeof coordinateSchema>;

export interface LatLng {
  latitude: number;
  longitude: number;
}

/** Titik poligon format GeoJSON: [longitude, latitude]. */
export type LngLatTuple = [number, number];

/** Jari-jari rata-rata bumi (meter, IUGG). */
export const EARTH_RADIUS_M = 6_371_008.8;

const toRad = (deg: number) => (deg * Math.PI) / 180;

/** Jarak permukaan bumi antara dua titik (rumus Haversine), dalam meter. */
export function haversineMeters(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Buang titik penutup bila sama dengan titik pertama (GeoJSON menutup ring). */
export function openRing(ring: readonly LngLatTuple[]): LngLatTuple[] {
  const points = [...ring];
  const first = points[0];
  const last = points[points.length - 1];
  if (points.length > 1 && first && last && first[0] === last[0] && first[1] === last[1]) {
    points.pop();
  }
  return points;
}

/** Point-in-polygon (ray casting). Titik tepat di tepi dianggap di dalam. */
export function pointInPolygon(point: LatLng, ring: readonly LngLatTuple[]): boolean {
  const points = openRing(ring);
  if (points.length < 3) return false;
  const x = point.longitude;
  const y = point.latitude;
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i]!;
    const [xj, yj] = points[j]!;
    // Di tepi segmen (kolinear & di antara kedua ujung).
    const cross = (x - xi) * (yj - yi) - (y - yi) * (xj - xi);
    if (
      Math.abs(cross) < 1e-12 &&
      x >= Math.min(xi, xj) &&
      x <= Math.max(xi, xj) &&
      y >= Math.min(yi, yj) &&
      y <= Math.max(yi, yj)
    ) {
      return true;
    }
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Jarak (meter) dari titik ke tepi poligon terdekat. Memakai proyeksi equirectangular
 * lokal: cukup akurat untuk area kantor (skala ratusan meter hingga beberapa km).
 */
export function distanceToPolygonEdgeMeters(point: LatLng, ring: readonly LngLatTuple[]): number {
  const points = openRing(ring);
  if (points.length === 0) return Number.POSITIVE_INFINITY;
  const cosLat = Math.cos(toRad(point.latitude));
  const project = ([lng, lat]: LngLatTuple) => ({
    x: toRad(lng - point.longitude) * cosLat * EARTH_RADIUS_M,
    y: toRad(lat - point.latitude) * EARTH_RADIUS_M,
  });
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < points.length; i++) {
    const a = project(points[i]!);
    const b = project(points[(i + 1) % points.length]!);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSq = dx * dx + dy * dy;
    const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / lengthSq));
    best = Math.min(best, Math.hypot(a.x + t * dx, a.y + t * dy));
  }
  return best;
}

export interface GeofenceArea extends LatLng {
  radiusM: number;
  /** Bila diisi (≥ 3 titik), poligon dipakai sebagai pengganti lingkaran radius. */
  polygon?: readonly LngLatTuple[] | null;
}

export interface GeofenceResult {
  inside: boolean;
  mode: 'RADIUS' | 'POLYGON';
  /** Jarak ke titik pusat lokasi (meter, dibulatkan). */
  distanceM: number;
  /** Seberapa jauh di luar area (meter, dibulatkan); 0 bila di dalam. */
  outsideByM: number;
}

/** Evaluasi apakah titik berada di dalam geofence lokasi kerja (T-04.02). */
export function evaluateGeofence(area: GeofenceArea, point: LatLng): GeofenceResult {
  const distance = haversineMeters(area, point);
  const polygon = area.polygon ? openRing(area.polygon) : [];
  if (polygon.length >= 3) {
    const inside = pointInPolygon(point, polygon);
    return {
      inside,
      mode: 'POLYGON',
      distanceM: Math.round(distance),
      outsideByM: inside ? 0 : Math.round(distanceToPolygonEdgeMeters(point, polygon)),
    };
  }
  const inside = distance <= area.radiusM;
  return {
    inside,
    mode: 'RADIUS',
    distanceM: Math.round(distance),
    outsideByM: inside ? 0 : Math.round(distance - area.radiusM),
  };
}

/** Poligon geofence: 3–200 titik [lng, lat]; titik penutup duplikat dibuang. */
export const polygonSchema = z
  .array(z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]))
  .max(201, 'Poligon maksimal 200 titik')
  .transform((ring) => openRing(ring as LngLatTuple[]))
  .refine((ring) => ring.length >= 3, 'Poligon minimal 3 titik');
