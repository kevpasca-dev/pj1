import { describe, expect, it } from 'vitest';
import { computeAttendance, type ShiftTimes } from './attendance-core.js';
import { pickActions } from './challenge.service.js';
import { issueQrToken, verifyQrToken } from './qr-token.js';

const at = (hhmm: string) => new Date(`2027-01-04T${hhmm}:00+07:00`);
const shift: ShiftTimes = {
  scheduledStart: at('08:00'),
  lateAfter: at('08:10'),
  scheduledEnd: at('17:00'),
  breakMinutes: 60,
};

describe('computeAttendance (T-06.06)', () => {
  it('tepat waktu → HADIR, durasi dipotong istirahat', () => {
    const r = computeAttendance({ checkInAt: at('07:55'), checkOutAt: at('17:05') }, shift);
    expect(r).toMatchObject({ status: 'PRESENT', lateMinutes: 0, earlyLeaveMinutes: 0 });
    expect(r.workMinutes).toBe(9 * 60 + 10 - 60);
    expect(r.overtimeMinutes).toBe(5);
  });

  it('dalam toleransi tidak terlambat; lewat toleransi dihitung dari jam masuk', () => {
    expect(computeAttendance({ checkInAt: at('08:10'), checkOutAt: null }, shift).lateMinutes).toBe(
      0,
    );
    const late = computeAttendance({ checkInAt: at('08:25'), checkOutAt: null }, shift);
    expect(late).toMatchObject({ status: 'LATE', lateMinutes: 25, workMinutes: 0 });
  });

  it('pulang cepat; istirahat tidak dipotong bila kerja < 6 jam', () => {
    const r = computeAttendance({ checkInAt: at('08:00'), checkOutAt: at('12:30') }, shift);
    expect(r).toMatchObject({ status: 'EARLY_LEAVE', earlyLeaveMinutes: 270, workMinutes: 270 });
  });

  it('tanpa shift (hari libur) selalu HADIR', () => {
    const r = computeAttendance({ checkInAt: at('10:00'), checkOutAt: at('13:00') }, null);
    expect(r).toMatchObject({
      status: 'PRESENT',
      lateMinutes: 0,
      workMinutes: 180,
      overtimeMinutes: 0,
    });
  });
});

describe('pickActions (T-06.01)', () => {
  it('memilih aksi unik, tanpa kiri & kanan bersamaan', () => {
    for (let seed = 0; seed < 50; seed++) {
      const actions = pickActions(3, (max) => (seed * 7 + max) % max);
      expect(new Set(actions).size).toBe(actions.length);
      expect(actions.includes('TURN_LEFT') && actions.includes('TURN_RIGHT')).toBe(false);
    }
    expect(pickActions(2)).toHaveLength(2);
  });
});

describe('QR dinamis (T-06.10)', () => {
  const secret = 'x'.repeat(40);
  const location = '01a26825-e040-727d-8593-f3a5ba1b9e6c';
  const now = Date.UTC(2027, 0, 4, 1, 0, 10);

  it('token valid pada jendela ini & sebelumnya, ditolak setelahnya', () => {
    const { token } = issueQrToken(secret, location, 30, now);
    expect(verifyQrToken(secret, token, 30, now)).toBe(location);
    expect(verifyQrToken(secret, token, 30, now + 30_000)).toBe(location);
    expect(verifyQrToken(secret, token, 30, now + 60_000)).toBeNull();
  });

  it('tanda palsu / rahasia lain ditolak', () => {
    const { token } = issueQrToken(secret, location, 30, now);
    expect(verifyQrToken('y'.repeat(40), token, 30, now)).toBeNull();
    expect(verifyQrToken(secret, `${token.slice(0, -2)}AA`, 30, now)).toBeNull();
    expect(verifyQrToken(secret, 'bukan-token', 30, now)).toBeNull();
  });
});
