import { z } from 'zod';
import { HolidayType } from '../enums';
import { diffDays, parseTimeOfDay, shiftDurationMinutes } from '../time';
import { paginationQuerySchema } from '../api';
import { dateOnlySchema } from './employees';
import { polygonSchema } from './geo';
import { timezoneSchema } from './organization';

const uuid = z.string().uuid('ID tidak valid');

/** Ubah string kosong dari form menjadi undefined. */
const blank = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

const shortCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9_-]{0,19}$/, 'Kode hanya huruf besar, angka, "-" dan "_" (maks. 20)');

/** "HH:MM" (00:00–23:59) → menit sejak tengah malam. */
export const timeOfDaySchema = z
  .string()
  .trim()
  .transform((value, ctx) => {
    const minutes = parseTimeOfDay(value);
    if (minutes === null) {
      ctx.addIssue({ code: 'custom', message: 'Format jam HH:MM (00:00–23:59)' });
      return z.NEVER;
    }
    return minutes;
  });

// ----------------------------------------------------------------- Lokasi kerja (T-04.01)

export const GEOFENCE_RADIUS_MIN = 20;
export const GEOFENCE_RADIUS_MAX = 5000;

const workLocationFields = {
  name: z.string().trim().min(2, 'Nama minimal 2 karakter').max(150),
  address: z.preprocess(blank, z.string().trim().max(500).nullable().optional()),
  latitude: z.coerce.number().min(-90, 'Lintang -90..90').max(90, 'Lintang -90..90'),
  longitude: z.coerce.number().min(-180, 'Bujur -180..180').max(180, 'Bujur -180..180'),
  radiusM: z.coerce
    .number()
    .int()
    .min(GEOFENCE_RADIUS_MIN, `Radius minimal ${GEOFENCE_RADIUS_MIN} m`)
    .max(GEOFENCE_RADIUS_MAX, `Radius maksimal ${GEOFENCE_RADIUS_MAX} m`),
  /** Null = hapus poligon (kembali ke radius). */
  polygon: polygonSchema.nullable().optional(),
  /** Null = ikut zona waktu perusahaan. */
  timezone: z.preprocess(blank, timezoneSchema.nullable().optional()),
  isActive: z.boolean().optional(),
};

export const createWorkLocationSchema = z.object({
  companyId: uuid.optional(),
  ...workLocationFields,
  radiusM: workLocationFields.radiusM.default(150),
});
export type CreateWorkLocationInput = z.infer<typeof createWorkLocationSchema>;

export const updateWorkLocationSchema = z.object(workLocationFields).partial();
export type UpdateWorkLocationInput = z.infer<typeof updateWorkLocationSchema>;

export const listWorkLocationsQuerySchema = z.object({
  companyId: uuid.optional(),
  /** active (default) | inactive | all */
  status: z.enum(['active', 'inactive', 'all']).default('active'),
});
export type ListWorkLocationsQuery = z.infer<typeof listWorkLocationsQuerySchema>;

/** Uji geofence: apakah koordinat berada di area lokasi kerja. */
export const geofenceCheckSchema = z.object({
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
  accuracy: z.coerce.number().nonnegative().optional(),
});
export type GeofenceCheckInput = z.infer<typeof geofenceCheckSchema>;

// ----------------------------------------------------------------- Shift (T-04.04)

const shiftFields = {
  name: z.string().trim().min(2, 'Nama minimal 2 karakter').max(100),
  code: shortCode,
  startTime: timeOfDaySchema,
  endTime: timeOfDaySchema,
  lateToleranceMin: z.coerce.number().int().min(0).max(240),
  earlyCheckinMin: z.coerce.number().int().min(0).max(720),
  breakMinutes: z.coerce.number().int().min(0).max(480),
  color: z.preprocess(
    blank,
    z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/, 'Warna format #RRGGBB')
      .nullable()
      .optional(),
  ),
};

function refineShift(
  value: { startTime?: number; endTime?: number; breakMinutes?: number },
  ctx: z.RefinementCtx,
) {
  if (value.startTime === undefined || value.endTime === undefined) return;
  if (value.startTime === value.endTime) {
    ctx.addIssue({
      code: 'custom',
      path: ['endTime'],
      message: 'Jam pulang tidak boleh sama dengan jam masuk',
    });
    return;
  }
  const duration = shiftDurationMinutes(value.startTime, value.endTime);
  if (value.breakMinutes !== undefined && value.breakMinutes >= duration) {
    ctx.addIssue({
      code: 'custom',
      path: ['breakMinutes'],
      message: 'Durasi istirahat harus lebih pendek dari durasi shift',
    });
  }
}

export const createShiftSchema = z
  .object({
    companyId: uuid.optional(),
    ...shiftFields,
    lateToleranceMin: shiftFields.lateToleranceMin.default(0),
    earlyCheckinMin: shiftFields.earlyCheckinMin.default(60),
    breakMinutes: shiftFields.breakMinutes.default(60),
  })
  .superRefine(refineShift);
export type CreateShiftInput = z.infer<typeof createShiftSchema>;

/** Jam masuk & pulang harus diubah bersamaan agar status lintas hari tetap konsisten. */
export const updateShiftSchema = z
  .object(shiftFields)
  .partial()
  .superRefine((value, ctx) => {
    if ((value.startTime === undefined) !== (value.endTime === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: [value.startTime === undefined ? 'startTime' : 'endTime'],
        message: 'Jam masuk dan jam pulang diubah bersamaan',
      });
    }
    refineShift(value, ctx);
  });
export type UpdateShiftInput = z.infer<typeof updateShiftSchema>;

// ----------------------------------------------------------------- Pola jadwal (T-04.05)

export const createWorkScheduleSchema = z
  .object({
    companyId: uuid.optional(),
    name: z.string().trim().min(2, 'Nama minimal 2 karakter').max(100),
    /** 7 = mingguan (hari ke-0 = Senin); selain 7 = pola rotasi. */
    cycleDays: z.coerce.number().int().min(1).max(31).default(7),
    /** Shift per hari dalam siklus; null = libur. Panjang = cycleDays. */
    days: z.array(uuid.nullable()).min(1).max(31),
  })
  .refine((v) => v.days.length === v.cycleDays, {
    message: 'Jumlah hari harus sama dengan panjang siklus',
    path: ['days'],
  });
export type CreateWorkScheduleInput = z.infer<typeof createWorkScheduleSchema>;

export const updateWorkScheduleSchema = z
  .object({
    name: z.string().trim().min(2, 'Nama minimal 2 karakter').max(100).optional(),
    cycleDays: z.coerce.number().int().min(1).max(31).optional(),
    days: z.array(uuid.nullable()).min(1).max(31).optional(),
  })
  .refine((v) => v.cycleDays === undefined || v.days !== undefined, {
    message: 'Ubah panjang siklus bersama daftar harinya',
    path: ['days'],
  })
  .refine((v) => v.cycleDays === undefined || v.days?.length === v.cycleDays, {
    message: 'Jumlah hari harus sama dengan panjang siklus',
    path: ['days'],
  });
export type UpdateWorkScheduleInput = z.infer<typeof updateWorkScheduleSchema>;

// ----------------------------------------------------------------- Penugasan jadwal (T-04.05)

export const MAX_ASSIGNMENT_EMPLOYEES = 500;

export const createScheduleAssignmentSchema = z
  .object({
    scheduleId: uuid,
    /** Target: daftar karyawan … */
    employeeIds: z.array(uuid).min(1).max(MAX_ASSIGNMENT_EMPLOYEES).optional(),
    /** … atau seluruh karyawan aktif di departemen. */
    departmentId: uuid.optional(),
    includeSubDepartments: z.boolean().default(false),
    startDate: dateOnlySchema,
    /** Null/kosong = berlaku tanpa batas. */
    endDate: z.preprocess(blank, dateOnlySchema.nullable().optional()),
    /**
     * Hari ke-0 siklus. Default: pola mingguan → Senin pada/sebelum tanggal mulai;
     * pola rotasi → tanggal mulai.
     */
    cycleAnchorDate: z.preprocess(blank, dateOnlySchema.optional()),
  })
  .refine((v) => (v.employeeIds ? !v.departmentId : !!v.departmentId), {
    message: 'Pilih karyawan atau departemen (salah satu)',
    path: ['employeeIds'],
  })
  .refine((v) => !v.endDate || diffDays(v.endDate, v.startDate) >= 0, {
    message: 'Tanggal selesai tidak boleh sebelum tanggal mulai',
    path: ['endDate'],
  });
export type CreateScheduleAssignmentInput = z.infer<typeof createScheduleAssignmentSchema>;

/** Ubah tanggal selesai penugasan (null = tanpa batas). */
export const updateScheduleAssignmentSchema = z.object({
  endDate: z.preprocess((v) => blank(v) ?? null, dateOnlySchema.nullable()),
});
export type UpdateScheduleAssignmentInput = z.infer<typeof updateScheduleAssignmentSchema>;

export const listScheduleAssignmentsQuerySchema = paginationQuerySchema.extend({
  employeeId: uuid.optional(),
  scheduleId: uuid.optional(),
  departmentId: uuid.optional(),
  /** Hanya penugasan yang berlaku pada tanggal ini. */
  activeOn: dateOnlySchema.optional(),
});
export type ListScheduleAssignmentsQuery = z.infer<typeof listScheduleAssignmentsQuerySchema>;

export const MAX_CALENDAR_DAYS = 62;

export const scheduleCalendarQuerySchema = paginationQuerySchema
  .extend({
    from: dateOnlySchema,
    to: dateOnlySchema,
    departmentId: uuid.optional(),
    workLocationId: uuid.optional(),
    employeeId: uuid.optional(),
    search: z.string().trim().max(100).optional(),
  })
  .refine((v) => diffDays(v.to, v.from) >= 0, {
    message: 'Tanggal akhir tidak boleh sebelum tanggal awal',
    path: ['to'],
  })
  .refine((v) => diffDays(v.to, v.from) < MAX_CALENDAR_DAYS, {
    message: `Rentang kalender maksimal ${MAX_CALENDAR_DAYS} hari`,
    path: ['to'],
  });
export type ScheduleCalendarQuery = z.infer<typeof scheduleCalendarQuerySchema>;

/** Tentukan shift & tanggal kerja karyawan pada waktu tertentu (T-04.06). */
export const resolveScheduleQuerySchema = z.object({
  employeeId: uuid.optional(),
  /** ISO 8601; default = sekarang. */
  at: z.iso.datetime({ offset: true }).optional(),
});
export type ResolveScheduleQuery = z.infer<typeof resolveScheduleQuerySchema>;

// ----------------------------------------------------------------- Hari libur (T-04.07)

const holidayTypeSchema = z.enum([
  HolidayType.NATIONAL,
  HolidayType.COLLECTIVE_LEAVE,
  HolidayType.COMPANY,
]);

export const createHolidaySchema = z.object({
  companyId: uuid.optional(),
  date: dateOnlySchema,
  name: z.string().trim().min(2, 'Nama minimal 2 karakter').max(150),
  type: holidayTypeSchema.default(HolidayType.NATIONAL),
});
export type CreateHolidayInput = z.infer<typeof createHolidaySchema>;

export const updateHolidaySchema = createHolidaySchema.omit({ companyId: true }).partial();
export type UpdateHolidayInput = z.infer<typeof updateHolidaySchema>;

export const listHolidaysQuerySchema = z.object({
  companyId: uuid.optional(),
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  from: dateOnlySchema.optional(),
  to: dateOnlySchema.optional(),
});
export type ListHolidaysQuery = z.infer<typeof listHolidaysQuerySchema>;

export const MAX_HOLIDAY_IMPORT = 200;

export const importHolidaysSchema = z.object({
  companyId: uuid.optional(),
  holidays: z
    .array(createHolidaySchema.omit({ companyId: true }))
    .min(1, 'Tidak ada hari libur untuk diimpor')
    .max(MAX_HOLIDAY_IMPORT, `Maksimal ${MAX_HOLIDAY_IMPORT} baris per impor`),
  /** true = timpa nama/jenis pada tanggal yang sudah ada; false = lewati. */
  overwrite: z.boolean().default(false),
});
export type ImportHolidaysInput = z.infer<typeof importHolidaysSchema>;

export const generateNationalHolidaysSchema = z.object({
  companyId: uuid.optional(),
  year: z.coerce.number().int().min(2000).max(2100),
  overwrite: z.boolean().default(false),
});
export type GenerateNationalHolidaysInput = z.infer<typeof generateNationalHolidaysSchema>;

export interface HolidayImportResult {
  created: number;
  updated: number;
  skipped: number;
}

/** Label jenis hari libur yang diterima saat impor teks (huruf besar/kecil diabaikan). */
const HOLIDAY_TYPE_ALIASES: Record<string, HolidayType> = {
  nasional: HolidayType.NATIONAL,
  national: HolidayType.NATIONAL,
  'libur nasional': HolidayType.NATIONAL,
  'cuti bersama': HolidayType.COLLECTIVE_LEAVE,
  cuti_bersama: HolidayType.COLLECTIVE_LEAVE,
  collective_leave: HolidayType.COLLECTIVE_LEAVE,
  perusahaan: HolidayType.COMPANY,
  'libur perusahaan': HolidayType.COMPANY,
  company: HolidayType.COMPANY,
};

export interface HolidayTextParseResult {
  holidays: { date: string; name: string; type: HolidayType }[];
  errors: { line: number; message: string }[];
}

/**
 * Baca daftar hari libur dari teks tempel (satu baris satu hari):
 * `YYYY-MM-DD;Nama hari libur[;jenis]` — pemisah `;`, tab, atau `,`.
 * Jenis: nasional (default), cuti bersama, perusahaan.
 */
export function parseHolidayText(text: string): HolidayTextParseResult {
  const result: HolidayTextParseResult = { holidays: [], errors: [] };
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const parts = line.split(/[;\t]/).length > 1 ? line.split(/[;\t]/) : line.split(',');
    const [date = '', name = '', type = ''] = parts.map((p) => p.trim());
    if (!dateOnlySchema.safeParse(date).success) {
      result.errors.push({
        line: index + 1,
        message: `Tanggal "${date}" tidak valid (YYYY-MM-DD)`,
      });
      return;
    }
    if (name.length < 2) {
      result.errors.push({ line: index + 1, message: 'Nama hari libur wajib diisi' });
      return;
    }
    const resolvedType = type ? HOLIDAY_TYPE_ALIASES[type.toLowerCase()] : HolidayType.NATIONAL;
    if (!resolvedType) {
      result.errors.push({ line: index + 1, message: `Jenis "${type}" tidak dikenal` });
      return;
    }
    result.holidays.push({ date, name: name.slice(0, 150), type: resolvedType });
  });
  return result;
}

// ----------------------------------------------------------------- WFH/remote per tanggal (T-04.10)

export const MAX_REMOTE_DAYS_RANGE = 31;

export const createRemoteWorkDaysSchema = z
  .object({
    employeeIds: z.array(uuid).min(1, 'Pilih minimal satu karyawan').max(200),
    startDate: dateOnlySchema,
    endDate: dateOnlySchema,
    reason: z.preprocess(blank, z.string().trim().max(255).optional()),
  })
  .refine((v) => diffDays(v.endDate, v.startDate) >= 0, {
    message: 'Tanggal selesai tidak boleh sebelum tanggal mulai',
    path: ['endDate'],
  })
  .refine((v) => diffDays(v.endDate, v.startDate) < MAX_REMOTE_DAYS_RANGE, {
    message: `Rentang maksimal ${MAX_REMOTE_DAYS_RANGE} hari`,
    path: ['endDate'],
  });
export type CreateRemoteWorkDaysInput = z.infer<typeof createRemoteWorkDaysSchema>;

export const listRemoteWorkDaysQuerySchema = paginationQuerySchema
  .extend({
    from: dateOnlySchema,
    to: dateOnlySchema,
    employeeId: uuid.optional(),
  })
  .refine((v) => diffDays(v.to, v.from) >= 0 && diffDays(v.to, v.from) < 366, {
    message: 'Rentang tanggal tidak valid (maks. 1 tahun)',
    path: ['to'],
  });
export type ListRemoteWorkDaysQuery = z.infer<typeof listRemoteWorkDaysQuerySchema>;
