import { describe, expect, it, vi } from 'vitest';
import type { ExtendedPrismaClient } from './client.js';
import { Prisma } from './generated/prisma/client.js';
import { isRetryableTransactionError, withTransaction } from './transaction.js';

function writeConflict() {
  return new Prisma.PrismaClientKnownRequestError('Write conflict', {
    code: 'P2034',
    clientVersion: 'test',
  });
}

function fakeClient(impl: () => Promise<unknown>) {
  return { $transaction: vi.fn(impl) } as unknown as ExtendedPrismaClient & {
    $transaction: ReturnType<typeof vi.fn>;
  };
}

describe('isRetryableTransactionError', () => {
  it('mengenali konflik Prisma dan PostgreSQL', () => {
    expect(isRetryableTransactionError(writeConflict())).toBe(true);
    expect(isRetryableTransactionError({ code: '40001' })).toBe(true);
    expect(isRetryableTransactionError({ code: '40P01' })).toBe(true);
  });

  it('tidak mengulang error lain', () => {
    expect(isRetryableTransactionError(new Error('boom'))).toBe(false);
    expect(isRetryableTransactionError({ code: '23505' })).toBe(false);
    expect(isRetryableTransactionError(null)).toBe(false);
  });
});

describe('withTransaction', () => {
  it('mengulang saat konflik lalu berhasil', async () => {
    let calls = 0;
    const client = fakeClient(async () => {
      calls++;
      if (calls < 3) throw writeConflict();
      return 'ok';
    });
    await expect(withTransaction(client, async () => 'ok')).resolves.toBe('ok');
    expect(client.$transaction).toHaveBeenCalledTimes(3);
  });

  it('berhenti setelah maxRetries', async () => {
    const client = fakeClient(async () => {
      throw writeConflict();
    });
    await expect(withTransaction(client, async () => 'x', { maxRetries: 1 })).rejects.toThrow(
      'Write conflict',
    );
    expect(client.$transaction).toHaveBeenCalledTimes(2);
  });

  it('langsung melempar error yang tidak bisa diulang', async () => {
    const client = fakeClient(async () => {
      throw new Error('validasi gagal');
    });
    await expect(withTransaction(client, async () => 'x')).rejects.toThrow('validasi gagal');
    expect(client.$transaction).toHaveBeenCalledTimes(1);
  });
});
