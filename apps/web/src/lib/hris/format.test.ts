import { describe, expect, it } from 'vitest';
import { actionTone, entityLabel } from './audit-ui';
import { formatDuration, minuteToTime } from './attendance-ui';
import { formatBytes, formatDate, formatDateTime, param, toQuery } from './format';
import { formatDays } from './requests-ui';

describe('format tampilan', () => {
  it('tanggal & waktu (WIB)', () => {
    expect(formatDate('2025-01-02')).toBe('2 Januari 2025');
    expect(formatDate(null)).toBe('—');
    expect(formatDate('bukan-tanggal')).toBe('—');
    expect(formatDateTime('2025-01-02T01:30:00Z')).toMatch(/2 Jan 2025.*08[.:]30 WIB/);
  });

  it('ukuran berkas & query string', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(toQuery({ a: 'x y', b: undefined, c: '', d: 0, e: null })).toBe('?a=x+y&d=0');
    expect(toQuery({})).toBe('');
    expect(param([' satu ', 'dua'])).toBe('satu');
    expect(param('   ')).toBeUndefined();
  });

  it('menit, durasi, hari cuti', () => {
    expect(minuteToTime(495)).toBe('08:15');
    expect(formatDuration(135)).toMatch(/2.*15/);
    expect(formatDays(1.5)).toMatch(/1,5/);
  });

  it('label & warna audit log', () => {
    expect(entityLabel('employee')).toBe('Karyawan');
    expect(entityLabel('baru')).toBe('baru');
    expect(actionTone('auth.login_failed')).toBe('danger');
    expect(actionTone('face.reset')).toBe('warning');
    expect(actionTone('auth.login')).toBe('info');
    expect(actionTone('employee.update')).toBe('neutral');
  });
});
