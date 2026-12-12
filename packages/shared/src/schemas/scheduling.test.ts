import { describe, expect, it } from 'vitest';
import {
  distanceToPolygonEdgeMeters,
  evaluateGeofence,
  haversineMeters,
  type LngLatTuple,
  pointInPolygon,
  polygonSchema,
} from './geo';
import {
  createScheduleAssignmentSchema,
  createShiftSchema,
  createWorkLocationSchema,
  createWorkScheduleSchema,
  parseHolidayText,
  scheduleCalendarQuerySchema,
  updateShiftSchema,
} from './scheduling';

const MONAS = { latitude: -6.175392, longitude: 106.827153 };
const UUID = '01a26620-824c-7425-b3af-69dff15dd549';

describe('geofence', () => {
  it('Haversine: Monas → Bundaran HI ± 2,3 km; titik sama = 0', () => {
    const hi = { latitude: -6.195, longitude: 106.823 };
    expect(haversineMeters(MONAS, hi)).toBeGreaterThan(2_150);
    expect(haversineMeters(MONAS, hi)).toBeLessThan(2_300);
    expect(haversineMeters(MONAS, MONAS)).toBe(0);
  });

  it('radius: di dalam, di tepi, dan di luar', () => {
    const area = { ...MONAS, radiusM: 100 };
    // 0.0009° lintang ≈ 100 m.
    const near = { latitude: MONAS.latitude + 0.0005, longitude: MONAS.longitude };
    const far = { latitude: MONAS.latitude + 0.0018, longitude: MONAS.longitude };
    expect(evaluateGeofence(area, near)).toMatchObject({
      inside: true,
      mode: 'RADIUS',
      outsideByM: 0,
    });
    const result = evaluateGeofence(area, far);
    expect(result.inside).toBe(false);
    expect(result.outsideByM).toBeGreaterThan(95);
    expect(result.outsideByM).toBeLessThan(105);
  });

  const square: LngLatTuple[] = [
    [106.826, -6.176],
    [106.828, -6.176],
    [106.828, -6.174],
    [106.826, -6.174],
  ];

  it('point-in-polygon (ray casting), termasuk titik di tepi & ring tertutup', () => {
    expect(pointInPolygon(MONAS, square)).toBe(true);
    expect(pointInPolygon({ latitude: -6.18, longitude: 106.827 }, square)).toBe(false);
    expect(pointInPolygon({ latitude: -6.175, longitude: 106.826 }, square)).toBe(true);
    expect(pointInPolygon(MONAS, [...square, square[0]!])).toBe(true);
  });

  it('poligon menggantikan radius; jarak ke tepi bila di luar', () => {
    const area = { ...MONAS, radiusM: 5_000, polygon: square };
    const outside = { latitude: -6.177, longitude: 106.827 }; // ± 111 m di selatan tepi
    const result = evaluateGeofence(area, outside);
    expect(result).toMatchObject({ inside: false, mode: 'POLYGON' });
    expect(result.outsideByM).toBeGreaterThan(100);
    expect(result.outsideByM).toBeLessThan(120);
    expect(distanceToPolygonEdgeMeters(outside, square)).toBeCloseTo(result.outsideByM, -1);
  });

  it('skema poligon: minimal 3 titik, titik penutup dibuang', () => {
    expect(polygonSchema.safeParse(square.slice(0, 2)).success).toBe(false);
    expect(polygonSchema.parse([...square, square[0]])).toHaveLength(4);
  });
});

describe('skema lokasi & shift', () => {
  it('lokasi: radius dibatasi, string kosong → null/undefined', () => {
    expect(createWorkLocationSchema.parse({ name: 'Kantor', ...MONAS, address: '' })).toMatchObject(
      {
        radiusM: 150,
        address: undefined,
      },
    );
    expect(
      createWorkLocationSchema.safeParse({ name: 'Kantor', ...MONAS, radiusM: 5 }).success,
    ).toBe(false);
  });

  it('shift: HH:MM → menit, menolak jam sama & istirahat terlalu panjang', () => {
    const night = createShiftSchema.parse({
      name: 'Malam',
      code: 'mlm',
      startTime: '22:00',
      endTime: '06:00',
    });
    expect(night).toMatchObject({ code: 'MLM', startTime: 1320, endTime: 360, breakMinutes: 60 });
    expect(
      createShiftSchema.safeParse({ name: 'X1', code: 'X', startTime: '08:00', endTime: '08:00' })
        .success,
    ).toBe(false);
    expect(
      createShiftSchema.safeParse({
        name: 'Pendek',
        code: 'P',
        startTime: '08:00',
        endTime: '09:00',
        breakMinutes: 60,
      }).success,
    ).toBe(false);
    expect(updateShiftSchema.safeParse({ startTime: '07:00' }).success).toBe(false);
  });

  it('pola jadwal: jumlah hari = panjang siklus', () => {
    expect(
      createWorkScheduleSchema.safeParse({ name: 'Rotasi', cycleDays: 3, days: [UUID, null] })
        .success,
    ).toBe(false);
    expect(
      createWorkScheduleSchema.parse({ name: 'Mingguan', days: Array(7).fill(null) }).cycleDays,
    ).toBe(7);
  });
});

describe('penugasan & kalender', () => {
  it('target karyawan ATAU departemen, tanggal selesai ≥ mulai', () => {
    const base = { scheduleId: UUID, startDate: '2027-01-04' };
    expect(createScheduleAssignmentSchema.safeParse(base).success).toBe(false);
    expect(
      createScheduleAssignmentSchema.safeParse({ ...base, employeeIds: [UUID], departmentId: UUID })
        .success,
    ).toBe(false);
    expect(
      createScheduleAssignmentSchema.safeParse({
        ...base,
        departmentId: UUID,
        endDate: '2027-01-01',
      }).success,
    ).toBe(false);
    expect(
      createScheduleAssignmentSchema.parse({ ...base, employeeIds: [UUID], endDate: '' }).endDate,
    ).toBeUndefined();
  });

  it('rentang kalender maksimal 62 hari', () => {
    expect(
      scheduleCalendarQuerySchema.safeParse({ from: '2027-01-01', to: '2027-03-31' }).success,
    ).toBe(false);
    expect(scheduleCalendarQuerySchema.parse({ from: '2027-01-01', to: '2027-01-31' }).page).toBe(
      1,
    );
  });
});

describe('parseHolidayText', () => {
  it('membaca baris valid, alias jenis, dan melaporkan baris salah', () => {
    const result = parseHolidayText(
      [
        '# komentar',
        '2027-03-10;Isra Mikraj',
        '2027-03-11\tCuti bersama Nyepi\tcuti bersama',
        '2027-04-01, Ulang tahun perusahaan, perusahaan',
        '2027-02-30;Tanggal salah',
        '2027-05-20;Waisak;libur besar',
        '',
      ].join('\n'),
    );
    expect(result.holidays).toEqual([
      { date: '2027-03-10', name: 'Isra Mikraj', type: 'NATIONAL' },
      { date: '2027-03-11', name: 'Cuti bersama Nyepi', type: 'COLLECTIVE_LEAVE' },
      { date: '2027-04-01', name: 'Ulang tahun perusahaan', type: 'COMPANY' },
    ]);
    expect(result.errors.map((e) => e.line)).toEqual([5, 6]);
  });
});
