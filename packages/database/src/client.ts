import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from './generated/prisma/client.js';
import { softDeleteExtension } from './soft-delete.js';

export interface CreatePrismaClientOptions {
  connectionString: string;
  log?: Prisma.LogLevel[];
  /** Jumlah maksimum koneksi pool `pg` (default bawaan `pg`: 10). */
  poolMax?: number;
}

/**
 * Buat Prisma Client (driver adapter `pg`) yang sudah dipasangi ekstensi soft delete.
 * Gunakan satu instance per proses (di NestJS: lewat PrismaService).
 */
export function createPrismaClient({ connectionString, log, poolMax }: CreatePrismaClientOptions) {
  const adapter = new PrismaPg({ connectionString, ...(poolMax ? { max: poolMax } : {}) });
  return new PrismaClient({ adapter, log }).$extends(softDeleteExtension);
}

/** Tipe client yang dikembalikan `createPrismaClient` (sudah termasuk ekstensi). */
export type ExtendedPrismaClient = ReturnType<typeof createPrismaClient>;

/** Tipe klien di dalam `$transaction(async (tx) => ...)`. */
export type TransactionClient = Parameters<Parameters<ExtendedPrismaClient['$transaction']>[0]>[0];
