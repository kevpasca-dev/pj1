import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { type Prisma, uuidv7, withTransaction } from '@hris/database';
import {
  EMPLOYMENT_STATUS_IMPORT_ALIASES,
  type ImportResult,
  type ImportRowError,
  createEmployeeSchema,
} from '@hris/shared';
import type { AuthService } from '../../auth/auth.service.js';
import type { PasswordService } from '../../auth/password.service.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { fromDateString } from '../employees.service.js';
import { type RawImportRow, readImportRows } from './excel.js';

export const EMPLOYEE_IMPORT_QUEUE = 'employee-import';

export interface EmployeeImportJobData {
  companyId: string;
  actorUserId: string;
  dryRun: boolean;
  /** Buat akun dengan peran ini untuk baris yang punya email; null = tanpa akun. */
  accountRoleId: string | null;
  fileName: string;
  /** Isi file (base64). Dikosongkan setelah diproses. */
  file?: string;
}

interface ValidRow {
  row: number;
  id: string;
  data: Prisma.EmployeeCreateManyInput;
  managerNo: string | null;
  email: string | null;
}

const GENDER_ALIASES: Record<string, 'MALE' | 'FEMALE'> = {
  L: 'MALE',
  'LAKI-LAKI': 'MALE',
  PRIA: 'MALE',
  MALE: 'MALE',
  P: 'FEMALE',
  PEREMPUAN: 'FEMALE',
  WANITA: 'FEMALE',
  FEMALE: 'FEMALE',
};

const FIELD_FOR_PATH: Record<string, string> = { departmentId: 'departmentCode' };

/**
 * Validasi & simpan impor karyawan (T-03.06). Baris valid disimpan dalam satu transaksi;
 * baris tidak valid dilewati dan dicatat di `errors`.
 */
export async function runEmployeeImport(
  deps: { prisma: PrismaService; passwords: PasswordService; auth: AuthService; logger?: Logger },
  data: EmployeeImportJobData,
  file: Buffer,
  onProgress: (percent: number) => Promise<void> = async () => undefined,
): Promise<ImportResult> {
  const { prisma } = deps;
  const rows = await readImportRows(file);
  await onProgress(10);

  const companyId = data.companyId;
  const [departments, positions, locations, existing, userEmails] = await Promise.all([
    prisma.department.findMany({ where: { companyId }, select: { id: true, code: true } }),
    prisma.position.findMany({ where: { companyId }, select: { id: true, name: true } }),
    prisma.workLocation.findMany({
      where: { companyId, isActive: true },
      select: { id: true, name: true },
    }),
    // Termasuk karyawan nonaktif: NIK & email tetap unik.
    prisma.employee.findMany({
      where: { companyId, deletedAt: undefined },
      select: { id: true, employeeNo: true, email: true },
    }),
    data.accountRoleId
      ? prisma.user.findMany({ where: { deletedAt: undefined }, select: { email: true } })
      : Promise.resolve([]),
  ]);
  const departmentByCode = new Map(departments.map((d) => [d.code.toUpperCase(), d.id]));
  const positionByName = new Map(positions.map((p) => [p.name.toLowerCase(), p.id]));
  const locationByName = new Map(locations.map((l) => [l.name.toLowerCase(), l.id]));
  const existingByNo = new Map(existing.map((e) => [e.employeeNo.toUpperCase(), e.id]));
  const existingEmails = new Set(existing.flatMap((e) => (e.email ? [e.email.toLowerCase()] : [])));
  const takenUserEmails = new Set(userEmails.map((u) => u.email.toLowerCase()));

  const errors: ImportRowError[] = [];
  const valid: ValidRow[] = [];
  const seenNo = new Map<string, number>();
  const seenEmail = new Map<string, number>();

  for (const raw of rows) {
    const rowErrors = validateRow(raw, {
      departmentByCode,
      positionByName,
      locationByName,
    });
    const { parsed } = rowErrors;
    const issues = [...rowErrors.errors];

    if (parsed) {
      const no = parsed.employeeNo;
      if (existingByNo.has(no))
        issues.push({ field: 'employeeNo', message: `NIK ${no} sudah terdaftar` });
      else if (seenNo.has(no)) {
        issues.push({
          field: 'employeeNo',
          message: `NIK ${no} duplikat dengan baris ${seenNo.get(no)}`,
        });
      }
      const email = parsed.email?.toLowerCase();
      if (email) {
        if (existingEmails.has(email))
          issues.push({ field: 'email', message: 'Email sudah dipakai karyawan lain' });
        else if (seenEmail.has(email)) {
          issues.push({
            field: 'email',
            message: `Email duplikat dengan baris ${seenEmail.get(email)}`,
          });
        } else if (data.accountRoleId && takenUserEmails.has(email)) {
          issues.push({ field: 'email', message: 'Email sudah dipakai akun pengguna lain' });
        }
      }
      if (raw.managerEmployeeNo && raw.managerEmployeeNo.toUpperCase() === no) {
        issues.push({ field: 'managerEmployeeNo', message: 'Atasan tidak boleh diri sendiri' });
      }
      seenNo.set(no, seenNo.get(no) ?? raw.row);
      if (email) seenEmail.set(email, seenEmail.get(email) ?? raw.row);
    }

    if (issues.length || !parsed) {
      errors.push(...issues.map((issue) => ({ row: raw.row, ...issue })));
      continue;
    }
    const id = uuidv7();
    valid.push({
      row: raw.row,
      id,
      managerNo: raw.managerEmployeeNo?.toUpperCase() ?? null,
      email: parsed.email ?? null,
      data: {
        id,
        companyId,
        employeeNo: parsed.employeeNo,
        fullName: parsed.fullName,
        email: parsed.email ?? null,
        phone: parsed.phone ?? null,
        gender: parsed.gender ?? null,
        birthDate: fromDateString(parsed.birthDate) ?? null,
        address: parsed.address ?? null,
        joinDate: fromDateString(parsed.joinDate)!,
        employmentStatus: parsed.employmentStatus,
        departmentId: parsed.departmentId ?? null,
        positionId: parsed.positionId ?? null,
        workLocationId: parsed.workLocationId ?? null,
      },
    });
  }

  // Atasan: karyawan yang sudah ada atau baris valid di file yang sama.
  // Diulang karena membuang satu baris bisa membuat baris lain kehilangan atasannya.
  let changed = true;
  while (changed) {
    changed = false;
    const fileIds = new Map(valid.map((v) => [v.data.employeeNo, v.id]));
    for (let i = valid.length - 1; i >= 0; i--) {
      const item = valid[i]!;
      if (!item.managerNo || existingByNo.has(item.managerNo) || fileIds.has(item.managerNo))
        continue;
      errors.push({
        row: item.row,
        field: 'managerEmployeeNo',
        message: `NIK atasan ${item.managerNo} tidak ditemukan atau barisnya tidak valid`,
      });
      valid.splice(i, 1);
      changed = true;
    }
  }
  errors.sort((a, b) => a.row - b.row);
  const failedRows = new Set(errors.map((e) => e.row)).size;
  await onProgress(40);

  const result: ImportResult = {
    dryRun: data.dryRun,
    totalRows: rows.length,
    created: 0,
    accountsCreated: 0,
    failedRows,
    errors,
  };
  if (data.dryRun || valid.length === 0) {
    result.created = data.dryRun ? valid.length : 0;
    return result;
  }

  const fileIds = new Map(valid.map((v) => [v.data.employeeNo, v.id]));
  const withAccount = data.accountRoleId ? valid.filter((v) => v.email) : [];
  // Satu hash acak untuk semua akun baru: kata sandi tidak pernah diketahui siapa pun;
  // pengguna menetapkan kata sandi sendiri lewat tautan undangan.
  const unusableHash = withAccount.length
    ? await deps.passwords.hash(randomBytes(32).toString('base64url'))
    : '';
  const userIds = await withTransaction(
    prisma,
    async (tx) => {
      await tx.employee.createMany({ data: valid.map((v) => v.data) });
      for (const item of valid) {
        if (!item.managerNo) continue;
        await tx.employee.update({
          where: { id: item.id },
          data: { managerId: existingByNo.get(item.managerNo) ?? fileIds.get(item.managerNo)! },
        });
      }
      if (!withAccount.length) return [];
      const users = withAccount.map((item) => ({
        id: uuidv7(),
        email: item.email!,
        passwordHash: unusableHash,
        roleId: data.accountRoleId!,
        employeeId: item.id,
      }));
      await tx.user.createMany({ data: users });
      return users.map((u) => u.id);
    },
    { timeout: 60_000 },
  );
  result.created = valid.length;
  result.accountsCreated = userIds.length;
  await onProgress(80);

  for (const [index, userId] of userIds.entries()) {
    await deps.auth.sendInvite(userId).catch((error: Error) => {
      deps.logger?.warn(`Gagal mengirim undangan ke user ${userId}: ${error.message}`);
    });
    if (index % 20 === 19) await onProgress(80 + Math.round((index / userIds.length) * 19));
  }
  return result;
}

function validateRow(
  raw: RawImportRow,
  refs: {
    departmentByCode: Map<string, string>;
    positionByName: Map<string, string>;
    locationByName: Map<string, string>;
  },
) {
  const errors: { field: string; message: string }[] = [];
  const lookup = (
    value: string | undefined,
    map: Map<string, string>,
    field: string,
    label: string,
  ) => {
    if (!value) return undefined;
    const id = map.get(field === 'departmentCode' ? value.toUpperCase() : value.toLowerCase());
    if (!id) errors.push({ field, message: `${label} "${value}" tidak ditemukan` });
    return id;
  };

  const genderRaw = raw.gender?.toUpperCase();
  const gender = genderRaw ? GENDER_ALIASES[genderRaw] : undefined;
  if (genderRaw && !gender)
    errors.push({ field: 'gender', message: 'Jenis kelamin harus L atau P' });

  const statusRaw = raw.employmentStatus?.toUpperCase();
  const employmentStatus = statusRaw ? EMPLOYMENT_STATUS_IMPORT_ALIASES[statusRaw] : undefined;
  if (statusRaw && !employmentStatus) {
    errors.push({
      field: 'employmentStatus',
      message: 'Status harus TETAP, KONTRAK, PERCOBAAN, atau MAGANG',
    });
  }

  const candidate = {
    employeeNo: raw.employeeNo ?? '',
    fullName: raw.fullName ?? '',
    email: raw.email,
    phone: raw.phone,
    gender,
    birthDate: raw.birthDate,
    address: raw.address,
    joinDate: raw.joinDate ?? '',
    employmentStatus,
    departmentId: lookup(
      raw.departmentCode,
      refs.departmentByCode,
      'departmentCode',
      'Kode departemen',
    ),
    positionId: lookup(raw.positionName, refs.positionByName, 'positionName', 'Jabatan'),
    workLocationId: lookup(
      raw.workLocationName,
      refs.locationByName,
      'workLocationName',
      'Lokasi kerja',
    ),
  };
  // Skema memberi default PERMANENT; di impor kolom status wajib diisi.
  if (!raw.employmentStatus) errors.push({ field: 'employmentStatus', message: 'Wajib diisi' });

  const parsed = createEmployeeSchema.safeParse(candidate);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const path = String(issue.path[0] ?? 'row');
      const field = FIELD_FOR_PATH[path] ?? path;
      const value = (candidate as Record<string, unknown>)[path];
      const message = value === '' || value === undefined ? 'Wajib diisi' : issue.message;
      if (!errors.some((e) => e.field === field)) errors.push({ field, message });
    }
  }
  // Data hasil skema tetap dikembalikan walau ada error referensi, agar cek duplikat NIK/email
  // tetap berjalan dan semua kesalahan baris dilaporkan sekaligus.
  return { errors, parsed: parsed.success ? parsed.data : null };
}
