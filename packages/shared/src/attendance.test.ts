import { describe, expect, it } from 'vitest';
import {
  ATTENDANCE_FLAG_LABEL,
  ATTENDANCE_REJECT_MESSAGE,
  AttendanceFlag,
  AttendanceRejectReason,
  LIVENESS_ACTION_INSTRUCTION,
  LivenessAction,
  travelSpeedKmh,
} from './attendance';
import { ALL_PERMISSIONS, DEFAULT_ROLE_PERMISSIONS, ROLE_LABEL } from './permissions';

describe('absensi: kecepatan perpindahan (T-06.09)', () => {
  it('menghitung km/jam', () => {
    expect(travelSpeedKmh(10_000, 3_600_000)).toBe(10);
    expect(travelSpeedKmh(150_000, 30 * 60_000)).toBe(300);
  });

  it('waktu nol atau mundur', () => {
    expect(travelSpeedKmh(500, 0)).toBe(Infinity);
    expect(travelSpeedKmh(0, 0)).toBe(0);
    expect(travelSpeedKmh(500, -1000)).toBe(Infinity);
  });

  it('setiap alasan, flag, dan aksi punya teks Bahasa Indonesia', () => {
    for (const r of Object.values(AttendanceRejectReason))
      expect(ATTENDANCE_REJECT_MESSAGE[r]).toBeTruthy();
    for (const f of Object.values(AttendanceFlag)) expect(ATTENDANCE_FLAG_LABEL[f]).toBeTruthy();
    for (const a of Object.values(LivenessAction))
      expect(LIVENESS_ACTION_INSTRUCTION[a]).toBeTruthy();
  });
});

describe('izin bawaan peran (RBAC)', () => {
  it('hanya izin yang terdaftar & setiap peran berlabel', () => {
    for (const [role, perms] of Object.entries(DEFAULT_ROLE_PERMISSIONS)) {
      expect(ROLE_LABEL[role as keyof typeof ROLE_LABEL]).toBeTruthy();
      for (const p of perms) expect(ALL_PERMISSIONS).toContain(p);
    }
  });

  it('pemisahan peran sesuai PRD', () => {
    expect(DEFAULT_ROLE_PERMISSIONS.SUPER_ADMIN).toEqual(ALL_PERMISSIONS);
    expect(DEFAULT_ROLE_PERMISSIONS.HR_ADMIN).not.toContain('role:manage');
    expect(DEFAULT_ROLE_PERMISSIONS.HR_ADMIN).toContain('audit:read');
    expect(DEFAULT_ROLE_PERMISSIONS.KIOSK).toEqual(['attendance:kiosk']);
    expect(DEFAULT_ROLE_PERMISSIONS.EMPLOYEE).not.toContain('employee:read');
    expect(DEFAULT_ROLE_PERMISSIONS.MANAGER).toContain('request:approve');
    expect(DEFAULT_ROLE_PERMISSIONS.MANAGER).not.toContain('audit:read');
  });
});
