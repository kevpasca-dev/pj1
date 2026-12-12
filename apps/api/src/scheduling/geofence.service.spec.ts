import { describe, expect, it } from 'vitest';
import { GeofenceService, polygonFromJson } from './geofence.service.js';

const service = new GeofenceService();
const settings = { geo: { maxAccuracyM: 100, defaultRadiusM: 150 } };
// Koordinat Decimal Prisma direpresentasikan sebagai objek dengan toString().
const decimal = (v: number) => ({ toString: () => String(v) });
const office = {
  latitude: decimal(-6.175392),
  longitude: decimal(106.827153),
  radiusM: 100,
  polygon: null,
};

describe('GeofenceService', () => {
  it('menerima titik di dalam radius dengan akurasi baik', () => {
    const decision = service.evaluate(
      office,
      { latitude: -6.1752, longitude: 106.8272, accuracy: 15 },
      settings,
    );
    expect(decision).toMatchObject({ accepted: true, reason: 'OK', mode: 'RADIUS' });
  });

  it('menolak akurasi GPS yang terlalu rendah sebelum memeriksa area', () => {
    const decision = service.evaluate(
      office,
      { latitude: -6.175392, longitude: 106.827153, accuracy: 250 },
      settings,
    );
    expect(decision).toMatchObject({ accepted: false, reason: 'LOW_ACCURACY', maxAccuracyM: 100 });
  });

  it('menolak titik di luar area dan menyebut jaraknya', () => {
    const decision = service.evaluate(
      office,
      { latitude: -6.1772, longitude: 106.827153, accuracy: 10 },
      settings,
    );
    expect(decision.accepted).toBe(false);
    expect(decision.reason).toBe('OUTSIDE_AREA');
    expect(decision.message).toContain(`${decision.outsideByM} m`);
  });

  it('akurasi wajib bila diminta', () => {
    const decision = service.evaluate(
      office,
      { latitude: -6.175392, longitude: 106.827153 },
      settings,
      { requireAccuracy: true },
    );
    expect(decision.reason).toBe('ACCURACY_UNKNOWN');
  });

  it('memakai poligon dari kolom JSON bila valid', () => {
    const polygon = [
      [106.826, -6.176],
      [106.828, -6.176],
      [106.828, -6.174],
      [106.826, -6.174],
    ];
    const decision = service.evaluate(
      { ...office, polygon },
      { latitude: -6.1745, longitude: 106.8275 },
      settings,
    );
    expect(decision).toMatchObject({ accepted: true, mode: 'POLYGON' });
  });

  it('polygonFromJson mengabaikan data rusak', () => {
    expect(polygonFromJson(null)).toBeNull();
    expect(
      polygonFromJson([
        [1, 2],
        [3, 4],
      ]),
    ).toBeNull();
    expect(
      polygonFromJson([
        [1, 2],
        [3, 'x'],
        [5, 6],
      ]),
    ).toBeNull();
    expect(
      polygonFromJson([
        [1, 2],
        [3, 4],
        [5, 6],
      ]),
    ).toHaveLength(3);
  });
});
