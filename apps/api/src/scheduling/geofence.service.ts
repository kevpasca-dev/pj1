import { Injectable } from '@nestjs/common';
import {
  type CompanySettings,
  evaluateGeofence,
  type GeofenceResult,
  type LngLatTuple,
} from '@hris/shared';

/** Data lokasi seperti tersimpan di DB (koordinat Decimal Prisma diterima lewat `Number()`). */
export interface GeofenceLocation {
  latitude: number | { toString(): string };
  longitude: number | { toString(): string };
  radiusM: number;
  polygon: unknown;
}

export interface GeofencePoint {
  latitude: number;
  longitude: number;
  /** Akurasi GPS (meter, radius 68%) dari perangkat. */
  accuracy?: number | null;
}

export type GeofenceReason = 'OK' | 'OUTSIDE_AREA' | 'LOW_ACCURACY' | 'ACCURACY_UNKNOWN';

export interface GeofenceDecision extends GeofenceResult {
  /** true bila absen boleh diterima dari sisi lokasi. */
  accepted: boolean;
  reason: GeofenceReason;
  accuracyM: number | null;
  maxAccuracyM: number;
  message: string;
}

/** Ambil poligon valid ([lng, lat] ≥ 3 titik) dari kolom JSON; selain itu null. */
export function polygonFromJson(value: unknown): LngLatTuple[] | null {
  if (!Array.isArray(value) || value.length < 3) return null;
  const ring = value.filter(
    (p): p is LngLatTuple =>
      Array.isArray(p) &&
      p.length === 2 &&
      p.every((n) => typeof n === 'number' && Number.isFinite(n)),
  );
  return ring.length === value.length ? ring : null;
}

/**
 * Validasi lokasi absen terhadap geofence lokasi kerja (T-04.02).
 * Urutan: akurasi GPS (wajib ada & ≤ batas perusahaan) → di dalam radius/poligon.
 */
@Injectable()
export class GeofenceService {
  evaluate(
    location: GeofenceLocation,
    point: GeofencePoint,
    settings: Pick<CompanySettings, 'geo'>,
    options: { requireAccuracy?: boolean } = {},
  ): GeofenceDecision {
    const area = {
      latitude: Number(location.latitude),
      longitude: Number(location.longitude),
      radiusM: location.radiusM,
      polygon: polygonFromJson(location.polygon),
    };
    const result = evaluateGeofence(area, point);
    const maxAccuracyM = settings.geo.maxAccuracyM;
    const accuracyM = point.accuracy ?? null;

    const decide = (accepted: boolean, reason: GeofenceReason, message: string) => ({
      ...result,
      accepted,
      reason,
      accuracyM,
      maxAccuracyM,
      message,
    });

    if (accuracyM === null && options.requireAccuracy) {
      return decide(
        false,
        'ACCURACY_UNKNOWN',
        'Akurasi GPS tidak diketahui. Aktifkan lokasi presisi.',
      );
    }
    if (accuracyM !== null && accuracyM > maxAccuracyM) {
      return decide(
        false,
        'LOW_ACCURACY',
        `Akurasi GPS ${Math.round(accuracyM)} m terlalu rendah (maks. ${maxAccuracyM} m). Coba di area terbuka.`,
      );
    }
    if (!result.inside) {
      return decide(
        false,
        'OUTSIDE_AREA',
        `Anda berada ${result.outsideByM} m di luar area lokasi kerja.`,
      );
    }
    return decide(true, 'OK', 'Lokasi berada di dalam area kerja.');
  }
}
