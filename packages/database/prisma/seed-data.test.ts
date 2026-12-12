import { describe, expect, it } from 'vitest';
import { buildDemoEmployees, dateOnly, easterSunday, fixedNationalHolidays } from './seed-data.js';

describe('easterSunday', () => {
  it.each([
    [2024, dateOnly(2024, 3, 31)],
    [2025, dateOnly(2025, 4, 20)],
    [2026, dateOnly(2026, 4, 5)],
    [2027, dateOnly(2027, 3, 28)],
  ])('Paskah %i', (year, expected) => {
    expect(easterSunday(year)).toEqual(expected);
  });
});

describe('fixedNationalHolidays', () => {
  it('2027: Wafat Yesus 26 Mar, Kenaikan 6 Mei, berurutan', () => {
    const holidays = fixedNationalHolidays(2027);
    const byName = Object.fromEntries(
      holidays.map((h) => [h.name, h.date.toISOString().slice(0, 10)]),
    );
    expect(byName['Wafat Yesus Kristus']).toBe('2027-03-26');
    expect(byName['Kenaikan Yesus Kristus']).toBe('2027-05-06');
    expect(byName['Hari Kemerdekaan Republik Indonesia']).toBe('2027-08-17');
    const times = holidays.map((h) => h.date.getTime());
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });
});

describe('buildDemoEmployees', () => {
  const employees = buildDemoEmployees(30);

  it('30 karyawan dengan NIK dan email unik', () => {
    expect(employees).toHaveLength(30);
    expect(new Set(employees.map((e) => e.employeeNo)).size).toBe(30);
    expect(new Set(employees.map((e) => e.email)).size).toBe(30);
  });

  it('satu kepala (Manager) per departemen dan tepat satu HR Admin', () => {
    const heads = employees.filter((e) => e.isDepartmentHead);
    expect(heads).toHaveLength(5);
    expect(heads.every((e) => e.role === 'MANAGER')).toBe(true);
    expect(new Set(heads.map((e) => e.departmentCode)).size).toBe(5);

    const hrAdmins = employees.filter((e) => e.role === 'HR_ADMIN');
    expect(hrAdmins).toHaveLength(1);
    expect(hrAdmins[0]?.departmentCode).toBe('HR');
  });
});
