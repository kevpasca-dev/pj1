import { z } from 'zod';
import { paginationQuerySchema } from '../api';
import { REPORT_MAX_DAYS } from '../reports';
import { diffDays } from '../time';
import { monthSchema } from './attendance';
import { dateOnlySchema } from './employees';

const uuid = z.string().uuid('ID tidak valid');
const blank = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;
const optionalUuid = z.preprocess(blank, uuid.optional());

/** Filter umum laporan (T-09.08). Super Admin lintas perusahaan wajib menyebut companyId. */
export const reportFilterSchema = z.object({
  companyId: optionalUuid,
  departmentId: optionalUuid,
  workLocationId: optionalUuid,
  employeeId: optionalUuid,
  search: z.preprocess(blank, z.string().trim().max(100).optional()),
});
export type ReportFilter = z.infer<typeof reportFilterSchema>;

const periodShape = {
  /** Bulan (YYYY-MM); diabaikan bila from/to diisi. */
  month: z.preprocess(blank, monthSchema.optional()),
  from: z.preprocess(blank, dateOnlySchema.optional()),
  to: z.preprocess(blank, dateOnlySchema.optional()),
};

const periodRefine = <T extends { from?: string; to?: string }>(v: T, ctx: z.RefinementCtx) => {
  if (!!v.from !== !!v.to) {
    ctx.addIssue({ code: 'custom', message: 'Isi tanggal mulai dan selesai', path: ['to'] });
    return;
  }
  if (v.from && v.to) {
    if (v.to < v.from) {
      ctx.addIssue({
        code: 'custom',
        message: 'Tanggal selesai sebelum tanggal mulai',
        path: ['to'],
      });
    } else if (diffDays(v.to, v.from) >= REPORT_MAX_DAYS) {
      ctx.addIssue({
        code: 'custom',
        message: `Rentang laporan maksimal ${REPORT_MAX_DAYS} hari`,
        path: ['to'],
      });
    }
  }
};

export const dailyReportQuerySchema = paginationQuerySchema.extend({
  ...reportFilterSchema.shape,
  date: z.preprocess(blank, dateOnlySchema.optional()),
  status: z.preprocess(
    blank,
    z
      .enum(['all', 'present', 'late', 'early_leave', 'absent', 'excused', 'not_checked_in'])
      .default('all'),
  ),
});
export type DailyReportQuery = z.infer<typeof dailyReportQuerySchema>;

export const periodReportQuerySchema = paginationQuerySchema
  .extend({ ...reportFilterSchema.shape, ...periodShape })
  .superRefine(periodRefine);
export type PeriodReportQuery = z.infer<typeof periodReportQuerySchema>;

export const disciplineReportQuerySchema = paginationQuerySchema
  .extend({
    ...reportFilterSchema.shape,
    ...periodShape,
    sort: z.preprocess(
      blank,
      z.enum(['late', 'late_minutes', 'absent', 'early_leave']).default('late'),
    ),
    /** Hanya karyawan yang punya pelanggaran. */
    onlyIssues: z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => v !== 'false'),
  })
  .superRefine(periodRefine);
export type DisciplineReportQuery = z.infer<typeof disciplineReportQuerySchema>;

export const faceRejectionReportQuerySchema = paginationQuerySchema
  .extend({
    ...reportFilterSchema.shape,
    ...periodShape,
    reason: z.preprocess(blank, z.string().max(50).optional()),
  })
  .superRefine(periodRefine);
export type FaceRejectionReportQuery = z.infer<typeof faceRejectionReportQuerySchema>;

export const employeeIncidentsQuerySchema = z.object({ ...periodShape }).superRefine(periodRefine);
export type EmployeeIncidentsQuery = z.infer<typeof employeeIncidentsQuerySchema>;

/** Ekspor laporan sebagai job background (T-09.07). */
export const reportExportSchema = z.object({
  type: z.enum(['DAILY', 'MONTHLY', 'DISCIPLINE', 'FACE_REJECTIONS']),
  format: z.enum(['XLSX', 'PDF']),
  /** Filter yang sama dengan endpoint laporan (tanpa page/pageSize). */
  filters: z.record(z.string(), z.string()).default({}),
});
export type ReportExportInput = z.infer<typeof reportExportSchema>;

export const reportJobParamSchema = z.object({
  jobId: z.string().regex(/^\d{1,12}$/, 'ID job tidak valid'),
});

export const dashboardQuerySchema = z.object({ companyId: optionalUuid });
export type DashboardQuery = z.infer<typeof dashboardQuerySchema>;
