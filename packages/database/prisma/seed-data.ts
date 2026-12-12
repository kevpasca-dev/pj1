/**
 * Data demo untuk seed. Dipisah dari seed.ts agar bisa diuji tanpa database.
 */

import { easterSundayDate, fixedNationalHolidayDates } from '@hris/shared';

/** Tanggal (UTC tengah malam) untuk kolom @db.Date. */
export function dateOnly(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month - 1, day));
}

const fromDateString = (value: string) => new Date(`${value}T00:00:00Z`);

/** Tanggal Paskah (kalender Gregorian) — dihitung oleh `@hris/shared`. */
export function easterSunday(year: number): Date {
  return fromDateString(easterSundayDate(year));
}

export interface HolidaySeed {
  date: Date;
  name: string;
}

/**
 * Hari libur nasional bertanggal pasti (tanggal tetap & berbasis Paskah), lihat
 * `fixedNationalHolidayDates` di `@hris/shared`. Libur Hijriah, Saka, Imlek, Waisak & cuti
 * bersama diimpor HR lewat fitur impor hari libur (T-04.07).
 */
export function fixedNationalHolidays(year: number): HolidaySeed[] {
  return fixedNationalHolidayDates(year).map((h) => ({
    date: fromDateString(h.date),
    name: h.name,
  }));
}

export const DEMO_COMPANY = {
  code: 'DEMO',
  name: 'PT Demo Sejahtera',
  timezone: 'Asia/Jakarta',
};

export const DEMO_LOCATIONS = [
  {
    key: 'HQ',
    name: 'Kantor Pusat Jakarta',
    address: 'Jl. Medan Merdeka, Jakarta Pusat',
    latitude: -6.175392,
    longitude: 106.827153,
    radiusM: 150,
    timezone: 'Asia/Jakarta',
  },
  {
    key: 'BDG',
    name: 'Kantor Cabang Bandung',
    address: 'Jl. Asia Afrika, Bandung',
    latitude: -6.921553,
    longitude: 107.607094,
    radiusM: 150,
    timezone: 'Asia/Jakarta',
  },
  {
    key: 'SBY',
    name: 'Kantor Cabang Surabaya',
    address: 'Jl. Tunjungan, Surabaya',
    latitude: -7.262594,
    longitude: 112.739235,
    radiusM: 200,
    timezone: 'Asia/Jakarta',
  },
] as const;

export const DEMO_DEPARTMENTS = [
  { code: 'HR', name: 'Sumber Daya Manusia' },
  { code: 'FIN', name: 'Keuangan' },
  { code: 'IT', name: 'Teknologi Informasi' },
  { code: 'OPS', name: 'Operasional' },
  { code: 'MKT', name: 'Pemasaran' },
] as const;

export const DEMO_POSITIONS = [
  { name: 'Direktur', level: 5 },
  { name: 'Manajer', level: 4 },
  { name: 'Supervisor', level: 3 },
  { name: 'Staf Senior', level: 2 },
  { name: 'Staf', level: 1 },
] as const;

const FIRST_NAMES = [
  'Andi',
  'Budi',
  'Citra',
  'Dewi',
  'Eko',
  'Fajar',
  'Gita',
  'Hendra',
  'Indah',
  'Joko',
  'Kartika',
  'Lestari',
  'Maya',
  'Nanda',
  'Oki',
  'Putri',
  'Rizky',
  'Sari',
  'Taufik',
  'Utami',
  'Vina',
  'Wahyu',
  'Yusuf',
  'Zahra',
  'Agus',
  'Bayu',
  'Dian',
  'Fitri',
  'Galih',
  'Hana',
];
const LAST_NAMES = [
  'Pratama',
  'Santoso',
  'Wijaya',
  'Lestari',
  'Saputra',
  'Kurniawan',
  'Hidayat',
  'Nugroho',
  'Rahmawati',
  'Setiawan',
  'Siregar',
  'Nasution',
  'Simanjuntak',
  'Halim',
  'Permana',
];

export interface EmployeeSeed {
  employeeNo: string;
  fullName: string;
  email: string;
  gender: 'MALE' | 'FEMALE';
  departmentCode: string;
  positionName: string;
  locationKey: (typeof DEMO_LOCATIONS)[number]['key'];
  /** Peran akun: kepala departemen = Manager, orang kedua di HR = HR Admin, lainnya Karyawan. */
  role: 'HR_ADMIN' | 'MANAGER' | 'EMPLOYEE';
  isDepartmentHead: boolean;
  joinDate: Date;
}

const FEMALE_NAMES = new Set([
  'Citra',
  'Dewi',
  'Gita',
  'Indah',
  'Kartika',
  'Lestari',
  'Maya',
  'Putri',
  'Sari',
  'Utami',
  'Vina',
  'Zahra',
  'Dian',
  'Fitri',
  'Hana',
]);

/**
 * 30 karyawan demo, 6 per departemen. Karyawan pertama tiap departemen menjadi
 * kepala departemen (Manager); karyawan kedua di departemen HR menjadi HR Admin.
 */
export function buildDemoEmployees(count = 30): EmployeeSeed[] {
  const employees: EmployeeSeed[] = [];
  for (let i = 0; i < count; i++) {
    const department = DEMO_DEPARTMENTS[i % DEMO_DEPARTMENTS.length]!;
    const indexInDept = Math.floor(i / DEMO_DEPARTMENTS.length);
    const first = FIRST_NAMES[i % FIRST_NAMES.length]!;
    const last = LAST_NAMES[(i * 7) % LAST_NAMES.length]!;
    const isHead = indexInDept === 0;
    const isHrAdmin = department.code === 'HR' && indexInDept === 1;
    const location = DEMO_LOCATIONS[i % DEMO_LOCATIONS.length]!;
    employees.push({
      employeeNo: `EMP${String(i + 1).padStart(4, '0')}`,
      fullName: `${first} ${last}`,
      email: `${first}.${last}.${i + 1}@demo.hris.local`.toLowerCase(),
      gender: FEMALE_NAMES.has(first) ? 'FEMALE' : 'MALE',
      departmentCode: department.code,
      positionName: isHead
        ? 'Manajer'
        : indexInDept === 1
          ? 'Supervisor'
          : indexInDept < 4
            ? 'Staf Senior'
            : 'Staf',
      locationKey: location.key,
      role: isHrAdmin ? 'HR_ADMIN' : isHead ? 'MANAGER' : 'EMPLOYEE',
      isDepartmentHead: isHead,
      joinDate: dateOnly(2020 + (i % 6), (i % 12) + 1, (i % 27) + 1),
    });
  }
  return employees;
}

export const DEMO_SHIFTS = [
  {
    code: 'REG',
    name: 'Reguler 08:00–17:00',
    startMinute: 8 * 60,
    endMinute: 17 * 60,
    crossesMidnight: false,
    lateToleranceMin: 10,
    earlyCheckinMin: 60,
    breakMinutes: 60,
    color: '#2563eb',
  },
  {
    code: 'PAGI',
    name: 'Pagi 06:00–14:00',
    startMinute: 6 * 60,
    endMinute: 14 * 60,
    crossesMidnight: false,
    lateToleranceMin: 5,
    earlyCheckinMin: 30,
    breakMinutes: 30,
    color: '#16a34a',
  },
  {
    code: 'SIANG',
    name: 'Siang 14:00–22:00',
    startMinute: 14 * 60,
    endMinute: 22 * 60,
    crossesMidnight: false,
    lateToleranceMin: 5,
    earlyCheckinMin: 30,
    breakMinutes: 30,
    color: '#d97706',
  },
  {
    code: 'MALAM',
    name: 'Malam 22:00–06:00',
    startMinute: 22 * 60,
    endMinute: 6 * 60,
    crossesMidnight: true,
    lateToleranceMin: 5,
    earlyCheckinMin: 30,
    breakMinutes: 30,
    color: '#7c3aed',
  },
] as const;

export const DEMO_LEAVE_TYPES = [
  {
    code: 'TAHUNAN',
    name: 'Cuti Tahunan',
    attendanceStatus: 'LEAVE',
    annualQuota: 12,
    accrueMonthly: false,
    carryOverMax: 6,
    requiresAttachment: false,
    isPaid: true,
  },
  {
    code: 'SAKIT',
    name: 'Sakit',
    attendanceStatus: 'SICK',
    annualQuota: null,
    accrueMonthly: false,
    carryOverMax: 0,
    requiresAttachment: true,
    isPaid: true,
  },
  {
    code: 'IZIN',
    name: 'Izin',
    attendanceStatus: 'PERMIT',
    annualQuota: null,
    accrueMonthly: false,
    carryOverMax: 0,
    requiresAttachment: false,
    isPaid: false,
  },
  {
    code: 'MELAHIRKAN',
    name: 'Cuti Melahirkan',
    attendanceStatus: 'LEAVE',
    annualQuota: 90,
    accrueMonthly: false,
    carryOverMax: 0,
    requiresAttachment: true,
    isPaid: true,
  },
  {
    code: 'MENIKAH',
    name: 'Cuti Menikah',
    attendanceStatus: 'LEAVE',
    annualQuota: 3,
    accrueMonthly: false,
    carryOverMax: 0,
    requiresAttachment: true,
    isPaid: true,
  },
] as const;
