import { Prisma } from './generated/prisma/client.js';
import type { ExtendedPrismaClient, TransactionClient } from './client.js';

export interface TransactionOptions {
  isolationLevel?: Prisma.TransactionIsolationLevel;
  /** Batas waktu transaksi (ms). Default 10 detik. */
  timeout?: number;
  /** Batas waktu menunggu koneksi dari pool (ms). Default 5 detik. */
  maxWait?: number;
  /** Berapa kali diulang bila terjadi konflik serialisasi/deadlock. Default 2. */
  maxRetries?: number;
}

/**
 * Kode error yang aman diulang: konflik tulis / deadlock (P2034) dan
 * serialization failure dari PostgreSQL (40001) / deadlock (40P01).
 */
export function isRetryableTransactionError(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    return error.code === 'P2034';
  }
  const code = (error as { code?: unknown } | null)?.code;
  return code === '40001' || code === '40P01';
}

/**
 * Jalankan `fn` dalam transaksi interaktif, dengan retry otomatis untuk konflik
 * serialisasi. Pakai untuk operasi yang harus atomik, mis. absen (attendance + log)
 * atau persetujuan cuti (status + saldo).
 */
export async function withTransaction<T>(
  prisma: ExtendedPrismaClient,
  fn: (tx: TransactionClient) => Promise<T>,
  options: TransactionOptions = {},
): Promise<T> {
  const { maxRetries = 2, timeout = 10_000, maxWait = 5_000, isolationLevel } = options;

  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(fn, { timeout, maxWait, isolationLevel });
    } catch (error) {
      if (attempt >= maxRetries || !isRetryableTransactionError(error)) throw error;
      // Backoff singkat dengan jitter agar transaksi yang bertabrakan tidak bentrok lagi.
      await new Promise((resolve) => setTimeout(resolve, 20 * 2 ** attempt + Math.random() * 20));
    }
  }
}
