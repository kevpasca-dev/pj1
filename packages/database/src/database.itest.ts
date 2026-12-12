/**
 * Test integrasi terhadap PostgreSQL sungguhan (migrasi harus sudah diterapkan:
 * `pnpm --filter @hris/database db:deploy`). Setiap run memakai perusahaan
 * dengan kode acak dan menghapusnya di akhir, jadi aman dijalankan di DB dev.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient } from './client.js';
import { softDeleteData } from './soft-delete.js';
import { withTransaction } from './transaction.js';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error('DATABASE_URL wajib diset untuk test integrasi');

const prisma = createPrismaClient({ connectionString });
const companyCode = `IT${randomUUID().slice(0, 8)}`;
let companyId = '';

async function createEmployee(employeeNo: string) {
  return prisma.employee.create({
    data: {
      companyId,
      employeeNo,
      fullName: `Karyawan ${employeeNo}`,
      joinDate: new Date('2025-01-01'),
    },
  });
}

beforeAll(async () => {
  const company = await prisma.company.create({
    data: { code: companyCode, name: 'Test Integrasi' },
  });
  companyId = company.id;
});

afterAll(async () => {
  // Cascade menghapus seluruh data milik perusahaan uji.
  await prisma.company.deleteMany({ where: { code: companyCode } });
  await prisma.$disconnect();
});

describe('ekstensi', () => {
  it('terpasang', async () => {
    const rows = await prisma.$queryRaw<{ extname: string }[]>`
      SELECT extname FROM pg_extension WHERE extname IN ('vector', 'pgcrypto', 'citext') ORDER BY extname`;
    expect(rows.map((r) => r.extname)).toEqual(['citext', 'pgcrypto', 'vector']);
  });
});

describe('enrollment & template wajah', () => {
  async function createEnrollment(employeeId: string, qualityScore = 0.9) {
    return prisma.faceEnrollment.create({
      data: { employeeId, modelVersion: 'test', qualityScore, photoCount: 3 },
    });
  }

  it('menyimpan embedding terenkripsi sebagai bytes & ikut terhapus bersama enrollment', async () => {
    const employee = await createEmployee('F001');
    const enrollment = await createEnrollment(employee.id);
    const ciphertext = Buffer.from([1, 2, 3, 4, 250]);
    const template = await prisma.faceTemplate.create({
      data: {
        enrollmentId: enrollment.id,
        employeeId: employee.id,
        embeddingEnc: ciphertext,
        keyId: 'abcd1234',
        qualityScore: 0.8,
        pose: 'LEFT',
      },
    });
    const stored = await prisma.faceTemplate.findUniqueOrThrow({ where: { id: template.id } });
    expect(Buffer.from(stored.embeddingEnc)).toEqual(ciphertext);

    await prisma.faceEnrollment.delete({ where: { id: enrollment.id } });
    expect(await prisma.faceTemplate.count({ where: { id: template.id } })).toBe(0);
  });

  it('menolak quality_score di luar 0..1 (CHECK constraint)', async () => {
    const employee = await createEmployee('F002');
    await expect(createEnrollment(employee.id, 1.5)).rejects.toThrow(
      /face_enrollments_quality_check/,
    );
    const enrollment = await createEnrollment(employee.id);
    await expect(
      prisma.faceTemplate.create({
        data: {
          enrollmentId: enrollment.id,
          employeeId: employee.id,
          embeddingEnc: Buffer.from([1]),
          keyId: 'abcd1234',
          qualityScore: -0.1,
        },
      }),
    ).rejects.toThrow(/face_templates_quality_check/);
  });
});

describe('soft delete', () => {
  it('karyawan terhapus tidak muncul di query biasa, tapi bisa dibaca bila diminta', async () => {
    const employee = await createEmployee('S001');
    await prisma.employee.update({ where: { id: employee.id }, data: softDeleteData() });

    expect(await prisma.employee.findUnique({ where: { id: employee.id } })).toBeNull();
    expect(
      await prisma.employee.findFirst({ where: { companyId, employeeNo: 'S001' } }),
    ).toBeNull();
    expect(await prisma.employee.count({ where: { companyId, employeeNo: 'S001' } })).toBe(0);

    const deleted = await prisma.employee.findMany({
      where: { companyId, deletedAt: { not: null } },
    });
    expect(deleted.map((e) => e.id)).toContain(employee.id);
  });

  it('model tanpa soft delete tidak terpengaruh', async () => {
    const employee = await createEmployee('S002');
    const attendance = await prisma.attendance.create({
      data: { employeeId: employee.id, workDate: new Date('2027-01-04'), status: 'PRESENT' },
    });
    expect(await prisma.attendance.findUnique({ where: { id: attendance.id } })).not.toBeNull();
  });
});

describe('integritas absensi', () => {
  it('satu baris absensi per karyawan per tanggal kerja', async () => {
    const employee = await createEmployee('A001');
    const workDate = new Date('2027-01-05');
    await prisma.attendance.create({
      data: { employeeId: employee.id, workDate, status: 'PRESENT' },
    });
    await expect(
      prisma.attendance.create({ data: { employeeId: employee.id, workDate, status: 'LATE' } }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('check-out tidak boleh sebelum check-in', async () => {
    const employee = await createEmployee('A002');
    await expect(
      prisma.attendance.create({
        data: {
          employeeId: employee.id,
          workDate: new Date('2027-01-05'),
          status: 'PRESENT',
          checkInAt: new Date('2027-01-05T09:00:00+07:00'),
          checkOutAt: new Date('2027-01-05T08:00:00+07:00'),
        },
      }),
    ).rejects.toThrow(/attendances_checkout_check/);
  });

  it('email user tidak peka huruf besar/kecil (citext)', async () => {
    const role = await prisma.role.create({
      data: { code: `T${randomUUID().slice(0, 6)}`, name: 'Uji', companyId },
    });
    const email = `Budi.${randomUUID().slice(0, 6)}@Contoh.ID`;
    await prisma.user.create({ data: { email, passwordHash: 'x', roleId: role.id } });
    const found = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
    expect(found).not.toBeNull();
    await prisma.user.delete({ where: { id: found!.id } });
  });
});

describe('withTransaction', () => {
  it('membatalkan semua perubahan bila terjadi error', async () => {
    const employee = await createEmployee('T001');
    await expect(
      withTransaction(prisma, async (tx) => {
        await tx.attendance.create({
          data: { employeeId: employee.id, workDate: new Date('2027-02-01'), status: 'PRESENT' },
        });
        throw new Error('gagal di tengah transaksi');
      }),
    ).rejects.toThrow('gagal di tengah transaksi');

    expect(await prisma.attendance.count({ where: { employeeId: employee.id } })).toBe(0);
  });

  it('commit bila berhasil', async () => {
    const employee = await createEmployee('T002');
    await withTransaction(prisma, async (tx) => {
      await tx.attendance.create({
        data: { employeeId: employee.id, workDate: new Date('2027-02-02'), status: 'PRESENT' },
      });
      await tx.attendanceLog.create({
        data: { employeeId: employee.id, type: 'IN', method: 'MANUAL', result: 'ACCEPTED' },
      });
    });
    expect(await prisma.attendance.count({ where: { employeeId: employee.id } })).toBe(1);
  });
});
