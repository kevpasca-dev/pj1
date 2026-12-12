import { z } from 'zod';
import { paginationQuerySchema } from '../api';
import { EmploymentStatus, Gender } from '../enums';

const uuid = z.string().uuid('ID tidak valid');
const optionalRef = uuid.nullable().optional();

/** Tanggal tanpa jam, format YYYY-MM-DD. */
export const dateOnlySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal YYYY-MM-DD')
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
  }, 'Tanggal tidak valid');

/** Ubah string kosong dari form menjadi undefined. */
const blankToUndefined = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

const optionalText = (max: number) =>
  z.preprocess(blankToUndefined, z.string().trim().max(max).nullable().optional());

export const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[0-9][0-9\s-]{7,19}$/, 'Nomor telepon tidak valid');

export const employeeNoSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9._-]{0,29}$/, 'NIK hanya huruf, angka, ".", "-", "_" (maks. 30)');

const employeeFields = {
  employeeNo: employeeNoSchema,
  fullName: z.string().trim().min(2, 'Nama minimal 2 karakter').max(150),
  email: z.preprocess(
    blankToUndefined,
    z
      .string()
      .trim()
      .toLowerCase()
      .email('Format email tidak valid')
      .max(120)
      .nullable()
      .optional(),
  ),
  phone: z.preprocess(blankToUndefined, phoneSchema.nullable().optional()),
  birthDate: z.preprocess(blankToUndefined, dateOnlySchema.nullable().optional()),
  gender: z.preprocess(blankToUndefined, z.enum(Gender).nullable().optional()),
  address: optionalText(500),
  joinDate: dateOnlySchema,
  employmentStatus: z.enum(EmploymentStatus).default('PERMANENT'),
  departmentId: z.preprocess(blankToUndefined, optionalRef),
  positionId: z.preprocess(blankToUndefined, optionalRef),
  managerId: z.preprocess(blankToUndefined, optionalRef),
  workLocationId: z.preprocess(blankToUndefined, optionalRef),
  allowRemote: z.boolean().default(false),
};

export const createEmployeeSchema = z
  .object({
    ...employeeFields,
    /** Super Admin lintas perusahaan wajib menyebut perusahaan. */
    companyId: uuid.optional(),
    /** Buat akun login & kirim email undangan (T-03.04). */
    createAccount: z.boolean().default(false),
    /** Peran akun; default Karyawan. */
    roleId: uuid.optional(),
  })
  .refine((v) => !v.createAccount || !!v.email, {
    message: 'Email wajib diisi untuk membuat akun',
    path: ['email'],
  })
  .refine((v) => !v.birthDate || v.birthDate < v.joinDate, {
    message: 'Tanggal lahir harus sebelum tanggal masuk',
    path: ['birthDate'],
  });
export type CreateEmployeeInput = z.infer<typeof createEmployeeSchema>;

export const updateEmployeeSchema = z
  .object({
    ...employeeFields,
    employmentStatus: z.enum(EmploymentStatus),
    allowRemote: z.boolean(),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Tidak ada perubahan');
export type UpdateEmployeeInput = z.infer<typeof updateEmployeeSchema>;

/** Data yang boleh diubah karyawan sendiri di halaman Profil Saya (T-03.12). */
export const updateMyProfileSchema = z
  .object({
    phone: employeeFields.phone,
    address: employeeFields.address,
    birthDate: employeeFields.birthDate,
    gender: employeeFields.gender,
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Tidak ada perubahan');
export type UpdateMyProfileInput = z.infer<typeof updateMyProfileSchema>;

export const EMPLOYEE_LIST_STATUS = ['active', 'inactive', 'all'] as const;

export const listEmployeesQuerySchema = paginationQuerySchema.extend({
  companyId: uuid.optional(),
  departmentId: uuid.optional(),
  positionId: uuid.optional(),
  workLocationId: uuid.optional(),
  employmentStatus: z.enum(EmploymentStatus).optional(),
  status: z.enum(EMPLOYEE_LIST_STATUS).default('active'),
  sort: z.enum(['fullName', 'employeeNo', 'joinDate']).default('fullName'),
});
export type ListEmployeesQuery = z.infer<typeof listEmployeesQuerySchema>;

export const deactivateEmployeeSchema = z.object({
  reason: z.string().trim().max(500).optional(),
});
export type DeactivateEmployeeInput = z.infer<typeof deactivateEmployeeSchema>;

// ----------------------------------------------------------------- Dokumen (T-03.05)

export const DOCUMENT_TYPES = ['KTP', 'NPWP', 'KK', 'CONTRACT', 'CERTIFICATE', 'OTHER'] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const DOCUMENT_TYPE_LABEL: Record<DocumentType, string> = {
  KTP: 'KTP',
  NPWP: 'NPWP',
  KK: 'Kartu Keluarga',
  CONTRACT: 'Kontrak Kerja',
  CERTIFICATE: 'Sertifikat',
  OTHER: 'Lainnya',
};

export const DOCUMENT_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;
export const DOCUMENT_MAX_BYTES = 5 * 1024 * 1024;

export const requestDocumentUploadSchema = z.object({
  type: z.enum(DOCUMENT_TYPES),
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.enum(DOCUMENT_MIME_TYPES, 'Tipe file harus PDF, JPG, PNG, atau WEBP'),
  sizeBytes: z
    .number()
    .int()
    .min(1, 'File kosong')
    .max(DOCUMENT_MAX_BYTES, 'Ukuran file maksimal 5 MB'),
});
export type RequestDocumentUploadInput = z.infer<typeof requestDocumentUploadSchema>;

export const confirmDocumentUploadSchema = z.object({
  uploadId: z.string().min(10).max(200),
});
export type ConfirmDocumentUploadInput = z.infer<typeof confirmDocumentUploadSchema>;

export interface DocumentUploadTicket {
  uploadId: string;
  uploadUrl: string;
  /** Header yang WAJIB dikirim bersama PUT ke uploadUrl. */
  headers: Record<string, string>;
  expiresAt: string;
}

// ----------------------------------------------------------------- Impor Excel (T-03.06)

export const IMPORT_MAX_BYTES = 2 * 1024 * 1024;
export const IMPORT_MAX_ROWS = 2000;

/** Kolom template impor, berurutan. `key` dipakai di laporan error. */
export const EMPLOYEE_IMPORT_COLUMNS = [
  {
    key: 'employeeNo',
    header: 'NIK',
    required: true,
    example: 'EMP0101',
    description: 'Nomor induk karyawan, unik per perusahaan.',
  },
  {
    key: 'fullName',
    header: 'Nama Lengkap',
    required: true,
    example: 'Siti Rahma',
    description: 'Nama lengkap sesuai KTP.',
  },
  {
    key: 'email',
    header: 'Email',
    required: false,
    example: 'siti.rahma@perusahaan.co.id',
    description: 'Wajib bila ingin dibuatkan akun login.',
  },
  {
    key: 'phone',
    header: 'Telepon',
    required: false,
    example: '081234567890',
    description: 'Nomor HP/telepon.',
  },
  {
    key: 'gender',
    header: 'Jenis Kelamin (L/P)',
    required: false,
    example: 'P',
    description: 'L = laki-laki, P = perempuan.',
  },
  {
    key: 'birthDate',
    header: 'Tanggal Lahir (YYYY-MM-DD)',
    required: false,
    example: '1995-04-12',
    description: 'Format YYYY-MM-DD.',
  },
  {
    key: 'address',
    header: 'Alamat',
    required: false,
    example: 'Jl. Merdeka No. 1, Jakarta',
    description: 'Alamat domisili.',
  },
  {
    key: 'joinDate',
    header: 'Tanggal Masuk (YYYY-MM-DD)',
    required: true,
    example: '2025-01-02',
    description: 'Format YYYY-MM-DD.',
  },
  {
    key: 'employmentStatus',
    header: 'Status (TETAP/KONTRAK/PERCOBAAN/MAGANG)',
    required: true,
    example: 'TETAP',
    description: 'TETAP, KONTRAK, PERCOBAAN, atau MAGANG.',
  },
  {
    key: 'departmentCode',
    header: 'Kode Departemen',
    required: false,
    example: 'HR',
    description: 'Kode departemen yang sudah ada (lihat menu Organisasi).',
  },
  {
    key: 'positionName',
    header: 'Jabatan',
    required: false,
    example: 'Staf',
    description: 'Nama jabatan yang sudah ada.',
  },
  {
    key: 'workLocationName',
    header: 'Lokasi Kerja',
    required: false,
    example: 'Kantor Pusat',
    description: 'Nama lokasi kerja aktif.',
  },
  {
    key: 'managerEmployeeNo',
    header: 'NIK Atasan',
    required: false,
    example: 'EMP0001',
    description: 'NIK atasan langsung; boleh karyawan di file yang sama.',
  },
] as const;

export const EMPLOYEE_IMPORT_ALIASES_NOTE =
  'Tanggal boleh diisi sebagai sel tanggal Excel. Jenis kelamin menerima L/P. Status menerima TETAP/KONTRAK/PERCOBAAN/MAGANG.';

export const EMPLOYMENT_STATUS_IMPORT_ALIASES: Record<string, EmploymentStatus> = {
  TETAP: 'PERMANENT',
  PERMANENT: 'PERMANENT',
  KONTRAK: 'CONTRACT',
  CONTRACT: 'CONTRACT',
  PERCOBAAN: 'PROBATION',
  PROBATION: 'PROBATION',
  MAGANG: 'INTERN',
  INTERN: 'INTERN',
};

export const startImportSchema = z.object({
  companyId: uuid.optional(),
  /** Hanya validasi, tidak menyimpan apa pun. */
  dryRun: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .default(false),
  /** Buat akun & kirim undangan untuk baris yang punya email. */
  createAccounts: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .default(false),
});
export type StartImportInput = z.infer<typeof startImportSchema>;

export interface ImportRowError {
  /** Nomor baris di Excel (baris 1 = judul kolom). */
  row: number;
  field: string;
  message: string;
}

export interface ImportResult {
  dryRun: boolean;
  totalRows: number;
  created: number;
  accountsCreated: number;
  failedRows: number;
  errors: ImportRowError[];
}

export interface ImportJobStatus {
  jobId: string;
  state: 'waiting' | 'active' | 'completed' | 'failed' | 'delayed' | 'unknown';
  progress: number;
  result: ImportResult | null;
  failedReason: string | null;
}
