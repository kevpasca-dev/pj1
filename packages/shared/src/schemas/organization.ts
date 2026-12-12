import { z } from 'zod';

const uuid = z.string().uuid('ID tidak valid');

/** Zona waktu IANA yang dikenali runtime (mis. "Asia/Jakarta"). */
export const timezoneSchema = z
  .string()
  .trim()
  .min(3)
  .max(64)
  .refine((tz) => {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }, 'Zona waktu tidak dikenal');

const codeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9_-]{0,29}$/, 'Kode hanya huruf besar, angka, "-" dan "_" (maks. 30)');

// ----------------------------------------------------------------- Perusahaan

export const createCompanySchema = z.object({
  name: z.string().trim().min(2, 'Nama minimal 2 karakter').max(150),
  code: codeSchema,
  timezone: timezoneSchema.default('Asia/Jakarta'),
});
export type CreateCompanyInput = z.infer<typeof createCompanySchema>;

export const updateCompanySchema = createCompanySchema.omit({ code: true }).partial();
export type UpdateCompanyInput = z.infer<typeof updateCompanySchema>;

const ratio = z.number().min(0).max(1);

/**
 * Perubahan pengaturan perusahaan (PATCH, digabung dengan nilai yang ada).
 * Batas nilai mencegah konfigurasi berbahaya (mis. ambang wajah 0).
 */
export const companySettingsPatchSchema = z
  .object({
    face: z
      .object({
        verifyThreshold: ratio.min(0.3),
        identifyThreshold: ratio.min(0.3),
        identifyMargin: z.number().min(0).max(0.5),
        duplicateThreshold: ratio.min(0.3),
        requireHrApproval: z.boolean(),
        livenessMinScore: ratio,
        enrollPhotosMin: z.number().int().min(1).max(10),
        enrollPhotosMax: z.number().int().min(1).max(10),
      })
      .partial()
      .strict(),
    geo: z
      .object({
        maxAccuracyM: z.number().int().min(10).max(1000),
        defaultRadiusM: z.number().int().min(20).max(5000),
      })
      .partial()
      .strict(),
    attendance: z
      .object({
        photoRetentionDays: z.number().int().min(1).max(3650),
        challengeTtlSec: z.number().int().min(15).max(300),
        challengeSteps: z.number().int().min(1).max(3),
        methods: z
          .object({
            face: z.boolean(),
            pinPhoto: z.boolean(),
            qrPhoto: z.boolean(),
            kiosk: z.boolean(),
          })
          .partial()
          .strict(),
        maxTravelSpeedKmh: z.number().int().min(30).max(1000),
        pinMaxAttempts: z.number().int().min(3).max(10),
        pinLockMinutes: z.number().int().min(1).max(1440),
        qrRotateSec: z.number().int().min(15).max(300),
        autoAbsent: z.boolean(),
      })
      .partial()
      .strict(),
    auth: z
      .object({
        maxFailedLogin: z.number().int().min(3).max(20),
        lockoutMinutes: z.number().int().min(1).max(1440),
        passwordResetTtlMinutes: z.number().int().min(10).max(1440),
        inviteTtlMinutes: z.number().int().min(60).max(20_160),
        deviceBindingEnabled: z.boolean(),
        autoTrustFirstDevice: z.boolean(),
      })
      .partial()
      .strict(),
    notifications: z
      .object({
        checkInReminderMin: z.number().int().min(0).max(120),
        checkOutReminderMin: z.number().int().min(0).max(240),
        emailEnabled: z.boolean(),
      })
      .partial()
      .strict(),
    privacy: z
      .object({
        inactiveBiometricDays: z.number().int().min(0).max(365),
        auditLogRetentionDays: z.number().int().min(365).max(3650),
      })
      .partial()
      .strict(),
  })
  .partial()
  .strict()
  .refine(
    (v) =>
      v.face?.enrollPhotosMin === undefined ||
      v.face?.enrollPhotosMax === undefined ||
      v.face.enrollPhotosMin <= v.face.enrollPhotosMax,
    {
      message: 'Jumlah foto minimum tidak boleh melebihi maksimum',
      path: ['face', 'enrollPhotosMin'],
    },
  );
export type CompanySettingsPatch = z.infer<typeof companySettingsPatchSchema>;

// ----------------------------------------------------------------- Departemen & jabatan

/** Super Admin lintas perusahaan wajib menyebut perusahaan; selain itu diabaikan. */
export const companyScopedQuerySchema = z.object({ companyId: uuid.optional() });
export type CompanyScopedQuery = z.infer<typeof companyScopedQuerySchema>;

export const createDepartmentSchema = z.object({
  companyId: uuid.optional(),
  name: z.string().trim().min(2, 'Nama minimal 2 karakter').max(150),
  code: codeSchema,
  parentId: uuid.nullable().optional(),
  headEmployeeId: uuid.nullable().optional(),
});
export type CreateDepartmentInput = z.infer<typeof createDepartmentSchema>;

export const updateDepartmentSchema = createDepartmentSchema.omit({ companyId: true }).partial();
export type UpdateDepartmentInput = z.infer<typeof updateDepartmentSchema>;

export const createPositionSchema = z.object({
  companyId: uuid.optional(),
  name: z.string().trim().min(2, 'Nama minimal 2 karakter').max(150),
  level: z.number().int().min(1).max(20).default(1),
});
export type CreatePositionInput = z.infer<typeof createPositionSchema>;

export const updatePositionSchema = createPositionSchema.omit({ companyId: true }).partial();
export type UpdatePositionInput = z.infer<typeof updatePositionSchema>;

export interface DepartmentNode {
  id: string;
  code: string;
  name: string;
  parentId: string | null;
  head: { id: string; fullName: string; employeeNo: string } | null;
  employeeCount: number;
  children: DepartmentNode[];
}

/** Susun daftar datar departemen menjadi pohon (urut nama). Node yatim menjadi akar. */
export function buildDepartmentTree<
  T extends { id: string; parentId: string | null; name: string },
>(items: T[]): (T & { children: (T & { children: unknown[] })[] })[] {
  type Node = T & { children: Node[] };
  const nodes = new Map<string, Node>(items.map((item) => [item.id, { ...item, children: [] }]));
  const roots: Node[] = [];
  for (const node of nodes.values()) {
    const parent = node.parentId ? nodes.get(node.parentId) : undefined;
    if (parent) parent.children.push(node);
    else roots.push(node);
  }
  const sort = (list: Node[]) => {
    list.sort((a, b) => a.name.localeCompare(b.name, 'id'));
    list.forEach((n) => sort(n.children));
  };
  sort(roots);
  return roots;
}
