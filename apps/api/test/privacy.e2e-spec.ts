import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import { FACE_CONSENT_VERSION, Role } from '@hris/shared';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { AuditService } from '../src/audit/audit.service.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import type { PrivacyService } from '../src/privacy/privacy.service.js';
import { FakeS3 } from './support/fake-s3.js';

/** E2E Fase 10: audit log, ekspor data pribadi, hapus biometrik, retensi. */
const RUN = randomBytes(4).toString('hex');
const RUN_UP = RUN.toUpperCase();
const PASSWORD = `Uji-${randomBytes(6).toString('base64url')}a1A`;
const email = (name: string) => `${name}.${RUN}@e2e.hris.local`;
const DAY = 86_400_000;

let ipCounter = 1;
const nextIp = () => `10.210.${ipCounter++ & 255}.${Number.parseInt(RUN.slice(0, 2), 16)}`;

type Who = 'hr' | 'staff' | 'gone' | 'otherHr';

interface AuditRow {
  id: string;
  action: string;
  entity: string;
  entityId: string | null;
  actor: { email: string } | null;
}

async function waitFor<T>(fn: () => Promise<T | undefined | null | false>, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('Waktu tunggu habis');
    await new Promise((r) => setTimeout(r, 100));
  }
}

describe('Keamanan data: audit log & privasi (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const s3 = new FakeS3();
  const tokens = {} as Record<Who, string>;
  const ids = {} as Record<Who | 'company' | 'otherCompany' | 'staffUser' | 'goneUser', string>;

  const api = (method: 'get' | 'post' | 'patch', path: string, who: Who) =>
    request(app.getHttpServer())
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${tokens[who]}`)
      .set('X-Forwarded-For', nextIp())
      .set('User-Agent', 'e2e-privasi');

  const auditOf = async (query: string, who: Who = 'hr') => {
    const res = await api('get', `/audit-logs?pageSize=100&${query}`, who);
    expect(res.status).toBe(200);
    return res.body.data as AuditRow[];
  };

  /** Buat enrollment + template palsu langsung di DB (tidak perlu model wajah). */
  const seedBiometrics = async (employeeId: string) => {
    await prisma.faceConsent.create({
      data: { employeeId, consentVersion: FACE_CONSENT_VERSION, consentTextHash: 'x'.repeat(64) },
    });
    const enrollment = await prisma.faceEnrollment.create({
      data: { employeeId, modelVersion: 'e2e', qualityScore: 0.9, photoCount: 3, status: 'ACTIVE' },
    });
    await prisma.faceTemplate.create({
      data: {
        enrollmentId: enrollment.id,
        employeeId,
        embeddingEnc: new Uint8Array(randomBytes(64)),
        keyId: 'e2e00000',
        qualityScore: 0.9,
      },
    });
    await prisma.employee.update({ where: { id: employeeId }, data: { faceStatus: 'ACTIVE' } });
  };

  beforeAll(async () => {
    process.env.S3_ENDPOINT = await s3.start();
    const { AppModule } = await import('../src/app.module.js');
    const { configureApp } = await import('../src/app.setup.js');
    const { PrismaService } = await import('../src/prisma/prisma.service.js');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);

    const roles = new Map(
      (await prisma.role.findMany({ where: { companyId: null } })).map((r) => [r.code, r.id]),
    );
    const passwordHash = await hash(PASSWORD, { memoryCost: 19_456, timeCost: 2, parallelism: 1 });
    const company = await prisma.company.create({
      data: { name: 'PT Privasi E2E', code: `PV${RUN_UP}` },
    });
    const otherCompany = await prisma.company.create({
      data: { name: 'PT Lain E2E', code: `PO${RUN_UP}` },
    });
    Object.assign(ids, { company: company.id, otherCompany: otherCompany.id });
    const employee = (companyId: string, no: string, name: string) =>
      prisma.employee.create({
        data: {
          companyId,
          employeeNo: `${no}${RUN_UP}`,
          fullName: name,
          joinDate: new Date('2024-01-01'),
        },
      });
    const hr = await employee(company.id, 'H', 'HR Privasi');
    const staff = await employee(company.id, 'S', 'Staf Privasi');
    const gone = await employee(company.id, 'G', 'Staf Keluar');
    const otherHr = await employee(otherCompany.id, 'X', 'HR Lain');
    Object.assign(ids, { hr: hr.id, staff: staff.id, gone: gone.id, otherHr: otherHr.id });

    const accounts: [Who, string, Role, string][] = [
      ['hr', 'hr', Role.HR_ADMIN, hr.id],
      ['staff', 'staf', Role.EMPLOYEE, staff.id],
      ['gone', 'keluar', Role.EMPLOYEE, gone.id],
      ['otherHr', 'hrlain', Role.HR_ADMIN, otherHr.id],
    ];
    for (const [who, name, role, employeeId] of accounts) {
      const user = await prisma.user.create({
        data: { email: email(name), passwordHash, roleId: roles.get(role)!, employeeId },
      });
      if (who === 'staff') ids.staffUser = user.id;
      if (who === 'gone') ids.goneUser = user.id;
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', nextIp())
        .set('User-Agent', 'e2e-privasi')
        .send({ identifier: email(name), password: PASSWORD });
      expect(res.status).toBe(200);
      tokens[who] = res.body.data.accessToken as string;
    }
  });

  afterAll(async () => {
    if (prisma) {
      const companyIds = [ids.company, ids.otherCompany].filter(Boolean);
      await prisma.attendanceLog.deleteMany({
        where: { employee: { companyId: { in: companyIds } } },
      });
      const users = await prisma.user.findMany({
        where: { email: { endsWith: `.${RUN}@e2e.hris.local` }, deletedAt: undefined },
        select: { id: true },
      });
      await prisma.auditLog.deleteMany({
        where: {
          OR: [{ companyId: { in: companyIds } }, { actorUserId: { in: users.map((u) => u.id) } }],
        },
      });
      await prisma.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
      await prisma.company.deleteMany({ where: { id: { in: companyIds } } });
    }
    await app?.close();
    await s3.stop();
  });

  // ------------------------------------------------------------------ audit log (T-10.01)

  it('mencatat login (berhasil & gagal) dengan IP dan user agent', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', nextIp())
      .send({ identifier: email('staf'), password: 'password-salah-sekali' })
      .expect(401);

    const rows = await waitFor(async () => {
      const list = await auditOf(`entity=auth&entityId=${ids.staffUser}`);
      return list.some((r) => r.action === 'auth.login_failed') && list;
    });
    expect(rows.map((r) => r.action)).toEqual(
      expect.arrayContaining(['auth.login', 'auth.login_failed']),
    );
    const failed = rows.find((r) => r.action === 'auth.login_failed')!;
    const detail = await api('get', `/audit-logs/${failed.id}`, 'hr').expect(200);
    expect(detail.body.data.after).toMatchObject({ reason: 'WRONG_PASSWORD' });
    // Password yang salah tidak pernah ikut tersimpan.
    expect(JSON.stringify(detail.body.data)).not.toContain('password-salah-sekali');
  });

  it('mencatat perubahan data otomatis dengan body yang disamarkan', async () => {
    await api('patch', '/employees/me', 'staff').send({ phone: '081234567890' }).expect(200);
    const res = await request(app.getHttpServer())
      .put('/api/v1/attendance/pin')
      .set('Authorization', `Bearer ${tokens.staff}`)
      .set('X-Forwarded-For', nextIp())
      .set('User-Agent', 'e2e-privasi')
      .send({ password: PASSWORD, pin: '482916', confirmPin: '482916' });
    expect([200, 204]).toContain(res.status);

    const rows = await waitFor(async () => {
      const list = await auditOf(`actorUserId=${ids.staffUser}&entity=attendance`);
      return list.length > 0 && list;
    });
    const pin = await api('get', `/audit-logs/${rows[0]!.id}`, 'hr').expect(200);
    expect(pin.body.data.after.route).toBe('PUT attendance/pin');
    expect(pin.body.data.after.body).toEqual({
      password: '[DISAMARKAN]',
      pin: '[DISAMARKAN]',
      confirmPin: '[DISAMARKAN]',
    });
    expect(pin.body.data.userAgent).toBeTruthy();
    expect(pin.body.data.ip).toBeTruthy();

    const profile = await waitFor(async () => {
      const list = await auditOf(`actorUserId=${ids.staffUser}&entity=employee`);
      return list.find((r) => r.action === 'employee.update_me');
    });
    expect(profile.entity).toBe('employee');
  });

  it('filter, pencarian, facets & cakupan perusahaan', async () => {
    const byAction = await auditOf('action=auth.login');
    expect(byAction.length).toBeGreaterThan(0);
    expect(byAction.every((r) => r.action.startsWith('auth.login'))).toBe(true);

    const search = await auditOf(`search=${encodeURIComponent(email('staf'))}`);
    expect(search.length).toBeGreaterThan(0);

    const facets = await api('get', '/audit-logs/facets', 'hr').expect(200);
    expect(facets.body.data.entities).toEqual(expect.arrayContaining(['auth', 'employee']));

    // HR perusahaan lain tidak melihat log perusahaan ini.
    const other = await auditOf(`actorUserId=${ids.staffUser}`, 'otherHr');
    expect(other).toEqual([]);
    const first = (await auditOf(`actorUserId=${ids.staffUser}`))[0]!;
    await api('get', `/audit-logs/${first.id}`, 'otherHr').expect(404);
    await api('get', `/audit-logs?companyId=${ids.company}`, 'otherHr').expect(403);

    // Karyawan biasa tidak punya izin audit:read.
    await api('get', '/audit-logs', 'staff').expect(403);
    // Validasi filter tanggal.
    await api('get', '/audit-logs?from=2025-02-10&to=2025-02-01', 'hr').expect(400);
  });

  // ------------------------------------------------------------------ ekspor data (T-10.06)

  it('karyawan mengunduh salinan data pribadinya tanpa rahasia', async () => {
    await seedBiometrics(ids.staff);
    const res = await api('get', '/me/data-export', 'staff').buffer(true);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/json');
    expect(res.headers['content-disposition']).toContain('data-pribadi-');
    const text =
      typeof res.body === 'string' ? res.body : res.text || Buffer.from(res.body).toString();
    const data = JSON.parse(text);
    expect(data.format).toBe('hris-personal-data');
    expect(data.account.email).toBe(email('staf'));
    expect(data.employee.id).toBe(ids.staff);
    expect(data.employee.phone).toBe('081234567890');
    expect(data.face.storedTemplates).toBe(1);
    expect(data.face.consents).toHaveLength(1);
    for (const secret of [
      'passwordHash',
      'attendancePinHash',
      'embeddingEnc',
      'fingerprint',
      'photoKey',
    ]) {
      expect(text).not.toContain(`"${secret}"`);
    }
    await waitFor(
      async () =>
        (await auditOf(`action=privacy.data_export&actorUserId=${ids.staffUser}`)).length > 0,
    );
  });

  // ------------------------------------------------------------------ hapus biometrik (T-10.06)

  it('karyawan menghapus data biometriknya sendiri dengan konfirmasi password', async () => {
    const photoKey = `e2e/${RUN}/foto.jpg`;
    const { StorageService } = await import('../src/common/storage/storage.service.js');
    await app
      .get(StorageService)
      .put('attendance', photoKey, Buffer.from([0xff, 0xd8, 0xff]), 'image/jpeg');
    const stored = () => [...s3.objects.keys()].some((k) => k.endsWith(photoKey));
    expect(stored()).toBe(true);
    await prisma.attendanceLog.create({
      data: {
        employeeId: ids.staff,
        type: 'IN',
        method: 'FACE',
        result: 'ACCEPTED',
        photoKey,
      },
    });

    await api('post', '/me/privacy/erase-biometrics', 'staff')
      .send({ currentPassword: 'bukan-password' })
      .expect(400);
    expect(await prisma.faceTemplate.count({ where: { employeeId: ids.staff } })).toBe(1);

    const res = await api('post', '/me/privacy/erase-biometrics', 'staff')
      .send({ currentPassword: PASSWORD })
      .expect(200);
    expect(res.body.data).toMatchObject({
      templatesDeleted: 1,
      enrollmentsDeleted: 1,
      consentsRevoked: 1,
      photosDeleted: 1,
    });
    expect(await prisma.faceTemplate.count({ where: { employeeId: ids.staff } })).toBe(0);
    const employee = await prisma.employee.findUniqueOrThrow({ where: { id: ids.staff } });
    expect(employee.faceStatus).toBe('NOT_ENROLLED');
    // Log absensi tetap ada, fotonya hilang.
    const log = await prisma.attendanceLog.findFirstOrThrow({ where: { employeeId: ids.staff } });
    expect(log.photoKey).toBeNull();
    expect(stored()).toBe(false);

    const audit = await waitFor(
      async () => (await auditOf(`action=privacy.erase_biometrics&entityId=${ids.staff}`))[0],
    );
    const detail = await api('get', `/audit-logs/${audit.id}`, 'hr').expect(200);
    expect(detail.body.data.after).toMatchObject({ templatesDeleted: 1, photosDeleted: 1 });
    expect(JSON.stringify(detail.body.data)).not.toContain(PASSWORD);
  });

  // ------------------------------------------------------------------ retensi (T-10.05)

  it('job retensi menghapus biometrik karyawan nonaktif & audit log lama', async () => {
    await seedBiometrics(ids.gone);
    // Nonaktifkan akun lewat API → deactivatedAt terisi.
    await api('patch', `/users/${ids.goneUser}`, 'hr').send({ isActive: false }).expect(200);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: ids.goneUser } });
    expect(user.deactivatedAt).toBeInstanceOf(Date);

    const privacy = app.get<PrivacyService>(
      (await import('../src/privacy/privacy.service.js')).PrivacyService,
    );
    // Belum melewati masa retensi (default 30 hari) → tidak dihapus.
    let result = await privacy.runRetention(new Date(), [ids.company]);
    expect(result.employeesPurged).toBe(0);
    expect(await prisma.faceTemplate.count({ where: { employeeId: ids.gone } })).toBe(1);

    // 31 hari kemudian → dihapus, persetujuan dicabut.
    result = await privacy.runRetention(new Date(Date.now() + 31 * DAY), [ids.company]);
    expect(result).toMatchObject({ employeesPurged: 1, templatesDeleted: 1, consentsRevoked: 1 });
    expect(await prisma.faceTemplate.count({ where: { employeeId: ids.gone } })).toBe(0);
    expect(
      await prisma.faceConsent.count({ where: { employeeId: ids.gone, revokedAt: null } }),
    ).toBe(0);
    // Karyawan aktif (staff) tidak tersentuh walau sudah tidak punya biometrik.
    expect(result.employeesPurged).toBe(1);

    // Audit log melewati retensi perusahaan (diatur 365 hari) ikut dihapus.
    await api('patch', `/companies/${ids.company}/settings`, 'hr')
      .send({ privacy: { auditLogRetentionDays: 365 } })
      .expect(200);
    const old = await prisma.auditLog.create({
      data: {
        id: randomUUID(),
        action: 'e2e.old',
        entity: 'e2e',
        companyId: ids.company,
        createdAt: new Date(Date.now() - 400 * DAY),
      },
    });
    const audit = app.get<AuditService>(
      (await import('../src/audit/audit.service.js')).AuditService,
    );
    expect(await audit.purge(new Date(), [ids.company])).toBeGreaterThanOrEqual(1);
    expect(await prisma.auditLog.findUnique({ where: { id: old.id } })).toBeNull();
    expect(await prisma.auditLog.count({ where: { companyId: ids.company } })).toBeGreaterThan(0);
  });
});
