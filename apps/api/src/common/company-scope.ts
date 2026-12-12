import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@hris/database';
import type { AuthUser } from '../auth/auth.types.js';

/**
 * Tentukan perusahaan target sebuah operasi.
 * - Pengguna terikat perusahaan: selalu perusahaannya sendiri (companyId lain ditolak).
 * - Super Admin lintas perusahaan: wajib menyebut companyId.
 */
export function resolveCompanyId(actor: AuthUser, requested?: string | null): string {
  if (actor.companyId) {
    if (requested && requested !== actor.companyId) {
      throw new ForbiddenException({
        message: 'Tidak dapat mengakses data perusahaan lain',
        code: 'OTHER_COMPANY',
      });
    }
    return actor.companyId;
  }
  if (!requested) {
    throw new BadRequestException({
      message: 'Pilih perusahaan (companyId) terlebih dahulu',
      code: 'COMPANY_REQUIRED',
    });
  }
  return requested;
}

/** Filter companyId untuk daftar: Super Admin boleh tanpa filter (semua perusahaan). */
export function companyFilter(actor: AuthUser, requested?: string | null): { companyId?: string } {
  if (actor.companyId) return { companyId: resolveCompanyId(actor, requested) };
  return requested ? { companyId: requested } : {};
}

export function isUniqueViolation(error: unknown): error is Prisma.PrismaClientKnownRequestError {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

/** Jalankan operasi tulis; pelanggaran unique diubah menjadi 409 dengan pesan yang jelas. */
export async function withUniqueGuard<T>(
  fn: () => Promise<T>,
  message: string,
  code = 'DUPLICATE',
): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (isUniqueViolation(error)) throw new ConflictException({ message, code });
    throw error;
  }
}
