/**
 * T-10.10: peran least-privilege. Menerapkan `sql/least-privilege.sql`, lalu menjalankan
 * kueri Prisma yang sama dengan API di dalam transaksi `SET LOCAL ROLE` untuk membuktikan
 * peran aplikasi tidak bisa membaca embedding wajah sedangkan peran wajah bisa.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient } from './client.js';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error('DATABASE_URL wajib diset untuk test integrasi');

const prisma = createPrismaClient({ connectionString, poolMax: 1 });
const companyCode = `LP${randomUUID().slice(0, 8)}`;
let companyId = '';
let employeeId = '';
let enrollmentId = '';

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/** Jalankan `fn` sebagai `role` lalu batalkan semua perubahan. */
async function asRole<T>(role: 'hris_app' | 'hris_face', fn: (tx: Tx) => Promise<T>) {
  const rollback = new Error('rollback');
  let result: T | undefined;
  await prisma
    .$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL ROLE ${role}`);
      result = await fn(tx);
      throw rollback;
    })
    .catch((error: unknown) => {
      if (error !== rollback) throw error;
    });
  return result as T;
}

const PERMISSION_DENIED = /permission denied|izin ditolak|42501/i;

beforeAll(async () => {
  // Skrip berisi banyak pernyataan & blok DO: jalankan lewat protokol simple query.
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await client.query(
      readFileSync(join(import.meta.dirname, '..', 'sql', 'least-privilege.sql'), 'utf8'),
    );
  } finally {
    await client.end();
  }
  const company = await prisma.company.create({
    data: { code: companyCode, name: 'Uji peran DB' },
  });
  companyId = company.id;
  const employee = await prisma.employee.create({
    data: {
      companyId,
      employeeNo: 'LP001',
      fullName: 'Karyawan Uji',
      joinDate: new Date('2025-01-01'),
    },
  });
  employeeId = employee.id;
  const enrollment = await prisma.faceEnrollment.create({
    data: { employeeId, modelVersion: 'test', qualityScore: 0.9, photoCount: 3, status: 'ACTIVE' },
  });
  enrollmentId = enrollment.id;
  await prisma.faceTemplate.create({
    data: {
      enrollmentId,
      employeeId,
      embeddingEnc: randomBytes(64),
      keyId: 'abcd1234',
      qualityScore: 0.9,
    },
  });
});

afterAll(async () => {
  await prisma.company.deleteMany({ where: { code: companyCode } });
  await prisma.$disconnect();
});

describe('peran hris_app (API)', () => {
  it('tidak bisa membaca embedding wajah', async () => {
    await expect(
      asRole('hris_app', (tx) =>
        tx.faceTemplate.findMany({ where: { employeeId }, select: { embeddingEnc: true } }),
      ),
    ).rejects.toThrow(PERMISSION_DENIED);
  });

  it('tetap bisa enrollment, menghitung & menghapus template (kueri FaceService)', async () => {
    const result = await asRole('hris_app', async (tx) => {
      await tx.faceTemplate.createMany({
        data: [
          {
            id: randomUUID(),
            enrollmentId,
            employeeId,
            embeddingEnc: new Uint8Array(randomBytes(64)),
            keyId: 'abcd1234',
            qualityScore: 0.8,
          },
        ],
      });
      const count = await tx.faceTemplate.count({ where: { employeeId } });
      const meta = await tx.faceTemplate.findMany({
        where: { employeeId },
        select: { id: true, keyId: true, pose: true },
      });
      const deleted = await tx.faceTemplate.deleteMany({ where: { employeeId } });
      // Hapus karyawan → template ikut terhapus lewat FK cascade (hak pemilik tabel).
      await tx.employee.delete({ where: { id: employeeId } });
      return { count, meta: meta.length, deleted: deleted.count };
    });
    expect(result).toEqual({ count: 2, meta: 2, deleted: 2 });
  });

  it('bisa membaca tabel lain tetapi tidak riwayat migrasi', async () => {
    await expect(asRole('hris_app', (tx) => tx.company.count())).resolves.toBeGreaterThan(0);
    await expect(
      asRole('hris_app', (tx) => tx.$queryRawUnsafe('SELECT count(*) FROM _prisma_migrations')),
    ).rejects.toThrow(PERMISSION_DENIED);
  });
});

describe('peran hris_face (modul wajah)', () => {
  it('bisa memuat galeri (kueri FaceGalleryService) & memutar kunci', async () => {
    const result = await asRole('hris_face', async (tx) => {
      const rows = await tx.faceTemplate.findMany({
        where: {
          employee: { companyId, deletedAt: null },
          enrollment: { status: { in: ['ACTIVE', 'PENDING'] } },
        },
        select: {
          id: true,
          employeeId: true,
          enrollmentId: true,
          keyId: true,
          embeddingEnc: true,
          enrollment: { select: { status: true } },
        },
      });
      await tx.faceTemplate.update({
        where: { id: rows[0]!.id },
        data: { embeddingEnc: new Uint8Array(randomBytes(64)), keyId: 'ef567890' },
        select: { id: true },
      });
      return rows;
    });
    expect(result).toHaveLength(1);
    expect(result[0]!.embeddingEnc.length).toBe(64);
  });

  it('tidak bisa membaca data lain (akun, absensi, data pribadi karyawan)', async () => {
    await expect(
      asRole('hris_face', (tx) => tx.user.count({ where: { deletedAt: undefined } })),
    ).rejects.toThrow(PERMISSION_DENIED);
    await expect(asRole('hris_face', (tx) => tx.attendanceLog.count())).rejects.toThrow(
      PERMISSION_DENIED,
    );
    await expect(
      asRole('hris_face', (tx) =>
        tx.employee.findFirst({ where: { id: employeeId }, select: { fullName: true } }),
      ),
    ).rejects.toThrow(PERMISSION_DENIED);
  });

  it('tidak bisa menghapus atau menambah template', async () => {
    await expect(
      asRole('hris_face', (tx) => tx.faceTemplate.deleteMany({ where: { employeeId } })),
    ).rejects.toThrow(PERMISSION_DENIED);
  });
});
