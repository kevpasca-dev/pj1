import { createHash, randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import { FACE_CONSENT_TEXT, FACE_CONSENT_VERSION, Role } from '@hris/shared';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { makeTestImage, type TestImageOptions } from '../src/face/testing/face-images.js';
import { FakeS3 } from './support/fake-s3.js';

/**
 * E2E Fase 5: consent, enrollment wajah, cek duplikasi, review HR, reset & tarik consent.
 * Memakai FACE_ENGINE=synthetic (test/setup-env.ts) + gambar uji pola kotak — bukan foto wajah.
 */
const RUN = randomBytes(4).toString('hex');
const RUN_UP = RUN.toUpperCase();
const PASSWORD = `Uji-${randomBytes(6).toString('base64url')}a1A`;
const email = (name: string) => `${name}.${RUN}@e2e.hris.local`;

let ipCounter = 1;
const nextIp = () => `10.205.${ipCounter++ & 255}.${Number.parseInt(RUN.slice(0, 2), 16)}`;

/** Tiga foto "orang" yang sama (seed sama, derau berbeda). */
const photosOf = (seed: number, extra: Partial<TestImageOptions>[] = []) =>
  Promise.all([0, 1, 2].map((i) => makeTestImage({ seed, noiseSeed: seed * 10 + i, ...extra[i] })));

describe('Registrasi wajah (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let http: () => ReturnType<typeof request>;
  const s3 = new FakeS3();
  const tokens = {} as Record<'hr' | 'manager' | 'employee' | 'otherHr', string>;
  const ids = {} as Record<'company' | 'otherCompany' | 'hr' | 'manager' | 'employee', string>;

  const api = (method: 'get' | 'post' | 'delete', path: string, token: string) =>
    http()
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Forwarded-For', nextIp());

  function enroll(token: string, photos: Buffer[], poses: string, employeeId?: string) {
    let req = api('post', '/face/enroll', token).field('poses', poses);
    if (employeeId) req = req.field('employeeId', employeeId);
    photos.forEach((photo, i) => {
      req = req.attach('photos', photo, { filename: `foto-${i}.png`, contentType: 'image/png' });
    });
    return req;
  }

  async function tokenFor(identifier: string) {
    const res = await http()
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', nextIp())
      .send({ identifier, password: PASSWORD });
    expect(res.status).toBe(200);
    return res.body.data.accessToken as string;
  }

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
    http = () => request(app.getHttpServer());

    const roles = new Map(
      (await prisma.role.findMany({ where: { companyId: null } })).map((r) => [r.code, r.id]),
    );
    const passwordHash = await hash(PASSWORD, { memoryCost: 19_456, timeCost: 2, parallelism: 1 });
    const company = await prisma.company.create({
      data: { name: 'PT Wajah E2E', code: `FCE${RUN_UP}` },
    });
    const other = await prisma.company.create({
      data: { name: 'PT Wajah Lain', code: `FCX${RUN_UP}` },
    });
    ids.company = company.id;
    ids.otherCompany = other.id;
    const employee = (no: string, name: string, companyId = company.id) =>
      prisma.employee.create({
        data: {
          companyId,
          employeeNo: `${no}${RUN_UP}`,
          fullName: name,
          joinDate: new Date('2024-01-01'),
        },
      });
    const hr = await employee('H', 'HR Wajah');
    const manager = await employee('M', 'Manajer Wajah');
    const staff = await employee('E', 'Staf Wajah');
    const otherHr = await employee('X', 'HR Lain', other.id);
    Object.assign(ids, { hr: hr.id, manager: manager.id, employee: staff.id });

    const user = (name: string, role: Role, employeeId: string) =>
      prisma.user.create({
        data: { email: email(name), passwordHash, roleId: roles.get(role)!, employeeId },
      });
    await user('hr', Role.HR_ADMIN, hr.id);
    await user('manajer', Role.MANAGER, manager.id);
    await user('staf', Role.EMPLOYEE, staff.id);
    await user('hr-lain', Role.HR_ADMIN, otherHr.id);
    tokens.hr = await tokenFor(email('hr'));
    tokens.manager = await tokenFor(email('manajer'));
    tokens.employee = await tokenFor(email('staf'));
    tokens.otherHr = await tokenFor(email('hr-lain'));
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.user.deleteMany({ where: { email: { endsWith: `.${RUN}@e2e.hris.local` } } });
      await prisma.company.deleteMany({ where: { id: { in: [ids.company, ids.otherCompany] } } });
    }
    await app?.close();
    await s3.stop();
  });

  // ------------------------------------------------------------------ T-05.05
  describe('consent', () => {
    it('status awal: belum terdaftar, belum consent, mesin siap', async () => {
      const res = await api('get', '/face/status', tokens.employee);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        employeeId: ids.employee,
        faceStatus: 'NOT_ENROLLED',
        consent: null,
        currentConsentVersion: FACE_CONSENT_VERSION,
        engine: { status: 'ready', modelVersion: 'synthetic-test' },
        rules: { photosMin: 3, photosMax: 5, requireHrApproval: true },
      });
      const text = await api('get', '/face/consent-text', tokens.employee);
      expect(text.body.data.text).toBe(FACE_CONSENT_TEXT);
    });

    it('enrollment ditolak sebelum consent', async () => {
      const res = await enroll(tokens.employee, await photosOf(100), 'FRONT,LEFT,RIGHT');
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('CONSENT_REQUIRED');
    });

    it('menyimpan versi, hash teks, IP & idempoten; versi lama ditolak', async () => {
      const outdated = await api('post', '/face/consent', tokens.employee).send({
        version: '2000-01',
      });
      expect(outdated.status).toBe(409);
      expect(outdated.body.error.code).toBe('CONSENT_OUTDATED');

      const res = await api('post', '/face/consent', tokens.employee)
        .set('User-Agent', 'e2e-browser')
        .send({ version: FACE_CONSENT_VERSION });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ version: FACE_CONSENT_VERSION, created: true });
      const stored = await prisma.faceConsent.findFirstOrThrow({
        where: { employeeId: ids.employee },
      });
      expect(stored.consentTextHash).toBe(
        createHash('sha256').update(FACE_CONSENT_TEXT, 'utf8').digest('hex'),
      );
      expect(stored.ip).toBeTruthy();
      expect(stored.userAgent).toBe('e2e-browser');

      const again = await api('post', '/face/consent', tokens.employee).send({
        version: FACE_CONSENT_VERSION,
      });
      expect(again.body.data.created).toBe(false);
      expect(await prisma.faceConsent.count({ where: { employeeId: ids.employee } })).toBe(1);
    });
  });

  // ------------------------------------------------------------------ T-05.06 / T-05.08
  describe('enrollment', () => {
    it('validasi jumlah foto, pose depan, kualitas, dan konsistensi', async () => {
      const two = await enroll(tokens.employee, (await photosOf(100)).slice(0, 2), 'FRONT,LEFT');
      expect(two.status).toBe(400);
      expect(two.body.error.code).toBe('PHOTO_COUNT');

      const noFront = await enroll(tokens.employee, await photosOf(100), 'LEFT,LEFT,RIGHT');
      expect(noFront.status).toBe(400);

      const bad = await enroll(
        tokens.employee,
        await photosOf(100, [{}, { brightness: 25, contrast: 15 }, { flat: true }]),
        'FRONT,LEFT,RIGHT',
      );
      expect(bad.status).toBe(422);
      expect(bad.body.error.code).toBe('FACE_QUALITY_FAILED');
      expect(bad.body.error.details).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/^photos\.1: .*gelap/),
          expect.stringMatching(/^photos\.2: .*tidak terdeteksi/),
        ]),
      );

      const mixed = await enroll(
        tokens.employee,
        [
          await makeTestImage({ seed: 100 }),
          await makeTestImage({ seed: 300 }),
          await makeTestImage({ seed: 400 }),
        ],
        'FRONT,LEFT,RIGHT',
      );
      expect(mixed.status).toBe(422);
      expect(mixed.body.error.code).toBe('PHOTOS_INCONSISTENT');
      expect(await prisma.faceEnrollment.count({ where: { employeeId: ids.employee } })).toBe(0);
    });

    it('enrollment mandiri → menunggu HR; embedding terenkripsi; foto review di S3', async () => {
      const res = await enroll(tokens.employee, await photosOf(100), 'FRONT,LEFT,RIGHT');
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({
        employeeId: ids.employee,
        status: 'PENDING',
        source: 'SELF',
        duplicate: null,
      });
      expect(res.body.data.photos).toHaveLength(3);

      const enrollment = await prisma.faceEnrollment.findUniqueOrThrow({
        where: { id: res.body.data.id },
        include: { templates: true },
      });
      expect(enrollment.templates).toHaveLength(3);
      expect(enrollment.templates.map((t) => t.pose).sort()).toEqual(['FRONT', 'LEFT', 'RIGHT']);
      for (const t of enrollment.templates) {
        expect(t.embeddingEnc.length).toBe(1 + 12 + 16 + 128 * 4);
        expect(t.embeddingEnc[0]).toBe(1);
      }
      expect(enrollment.reviewPhotoKey).toMatch(/^face-review\//);
      expect([...s3.objects.keys()].some((k) => k.endsWith(enrollment.reviewPhotoKey!))).toBe(true);

      const status = await api('get', '/face/status', tokens.employee);
      expect(status.body.data.faceStatus).toBe('PENDING');
      expect(status.body.data.latestEnrollment.status).toBe('PENDING');
    });
  });

  // ------------------------------------------------------------------ T-05.07 / T-05.11
  describe('review HR & duplikasi', () => {
    it('karyawan tidak bisa membuka antrean; HR melihat & menyetujui', async () => {
      expect((await api('get', '/face/enrollments', tokens.employee)).status).toBe(403);

      const list = await api('get', '/face/enrollments', tokens.hr);
      expect(list.status).toBe(200);
      const item = list.body.data.find(
        (e: { employeeId: string }) => e.employeeId === ids.employee,
      );
      expect(item).toMatchObject({ status: 'PENDING', employee: { fullName: 'Staf Wajah' } });
      expect(item.photoUrl).toContain('X-Amz-Signature');

      // HR perusahaan lain tidak melihat / tidak bisa menyetujui.
      const otherList = await api('get', '/face/enrollments', tokens.otherHr);
      expect(otherList.body.data.map((e: { id: string }) => e.id)).not.toContain(item.id);
      expect(
        (await api('post', `/face/enrollments/${item.id}/approve`, tokens.otherHr)).status,
      ).toBe(404);

      const keysBefore = s3.objects.size;
      const approve = await api('post', `/face/enrollments/${item.id}/approve`, tokens.hr);
      expect(approve.status).toBe(200);
      expect(approve.body.data.status).toBe('ACTIVE');
      expect(s3.objects.size).toBe(keysBefore - 1);
      const employee = await prisma.employee.findUniqueOrThrow({ where: { id: ids.employee } });
      expect(employee.faceStatus).toBe('ACTIVE');

      const again = await api('post', `/face/enrollments/${item.id}/approve`, tokens.hr);
      expect(again.status).toBe(409);
    });

    it('wajah mirip karyawan lain → ditahan, HR melihat kandidat & menolak', async () => {
      // HR mencatat consent atas nama manajer lalu mendaftarkan dengan "wajah" staf.
      const consent = await api('post', '/face/consent', tokens.hr).send({
        version: FACE_CONSENT_VERSION,
        employeeId: ids.manager,
      });
      expect(consent.status).toBe(201);
      const res = await enroll(tokens.hr, await photosOf(100), 'FRONT,LEFT,RIGHT', ids.manager);
      expect(res.status).toBe(201);
      expect(res.body.data.status).toBe('PENDING');
      expect(res.body.data.source).toBe('HR');
      expect(res.body.data.duplicate.employeeId).toBe(ids.employee);
      expect(res.body.data.duplicate.similarity).toBeGreaterThan(0.9);

      const list = await api('get', '/face/enrollments?duplicate=true', tokens.hr);
      const item = list.body.data.find((e: { id: string }) => e.id === res.body.data.id);
      expect(item.duplicateEmployee).toMatchObject({ id: ids.employee, fullName: 'Staf Wajah' });

      const noReason = await api('post', `/face/enrollments/${item.id}/reject`, tokens.hr).send({});
      expect(noReason.status).toBe(400);
      const reject = await api('post', `/face/enrollments/${item.id}/reject`, tokens.hr).send({
        reason: 'Wajah sama dengan karyawan lain',
      });
      expect(reject.status).toBe(200);
      const enrollment = await prisma.faceEnrollment.findUniqueOrThrow({
        where: { id: item.id },
        include: { templates: true },
      });
      expect(enrollment).toMatchObject({
        status: 'REJECTED',
        rejectReason: 'Wajah sama dengan karyawan lain',
      });
      expect(enrollment.templates).toHaveLength(0);
      const manager = await prisma.employee.findUniqueOrThrow({ where: { id: ids.manager } });
      expect(manager.faceStatus).toBe('REJECTED');
    });

    it('enrollment didampingi HR tanpa duplikat langsung aktif', async () => {
      const res = await enroll(tokens.hr, await photosOf(200), 'FRONT,LEFT,RIGHT', ids.manager);
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ status: 'ACTIVE', source: 'HR', duplicate: null });
      const manager = await prisma.employee.findUniqueOrThrow({ where: { id: ids.manager } });
      expect(manager.faceStatus).toBe('ACTIVE');
    });

    it('HR tidak dapat mendaftarkan karyawan perusahaan lain; karyawan tidak dapat mendaftarkan orang lain', async () => {
      const other = await enroll(
        tokens.otherHr,
        await photosOf(500),
        'FRONT,LEFT,RIGHT',
        ids.employee,
      );
      expect(other.status).toBe(403);
      const self = await enroll(
        tokens.employee,
        await photosOf(500),
        'FRONT,LEFT,RIGHT',
        ids.manager,
      );
      expect(self.status).toBe(403);
    });

    it('tanpa kewajiban persetujuan HR, enrollment mandiri langsung aktif', async () => {
      await prisma.company.update({
        where: { id: ids.company },
        data: { settings: { face: { requireHrApproval: false } } },
      });
      const res = await enroll(tokens.employee, await photosOf(100), 'FRONT,FRONT,LEFT');
      expect(res.status).toBe(201);
      expect(res.body.data.status).toBe('ACTIVE');
      // Enrollment aktif sebelumnya digantikan & embedding lamanya dihapus.
      const enrollments = await prisma.faceEnrollment.findMany({
        where: { employeeId: ids.employee },
        include: { _count: { select: { templates: true } } },
      });
      expect(enrollments.filter((e) => e.status === 'ACTIVE')).toHaveLength(1);
      expect(enrollments.filter((e) => e.status === 'REJECTED')[0]?._count.templates).toBe(0);
    });
  });

  // ------------------------------------------------------------------ FR-FACE-07
  describe('reset & tarik consent', () => {
    it('HR mereset wajah karyawan; consent tetap', async () => {
      expect((await api('delete', `/employees/${ids.employee}/face`, tokens.employee)).status).toBe(
        403,
      );
      const res = await api('delete', `/employees/${ids.employee}/face`, tokens.hr);
      expect(res.status).toBe(200);
      expect(res.body.data.enrollmentsDeleted).toBeGreaterThanOrEqual(2);
      expect(await prisma.faceTemplate.count({ where: { employeeId: ids.employee } })).toBe(0);
      const status = await api('get', '/face/status', tokens.employee);
      expect(status.body.data).toMatchObject({
        faceStatus: 'NOT_ENROLLED',
        latestEnrollment: null,
      });
      expect(status.body.data.consent.current).toBe(true);
    });

    it('karyawan menarik consent → data wajah dihapus & enrollment diblokir', async () => {
      const res = await api('delete', '/face/consent', tokens.manager);
      expect(res.status).toBe(200);
      expect(res.body.data.revoked).toBe(true);
      expect(await prisma.faceEnrollment.count({ where: { employeeId: ids.manager } })).toBe(0);
      const status = await api('get', '/face/status', tokens.manager);
      expect(status.body.data).toMatchObject({ faceStatus: 'NOT_ENROLLED', consent: null });
      const again = await api('delete', '/face/consent', tokens.manager);
      expect(again.status).toBe(404);
      const blocked = await enroll(tokens.hr, await photosOf(200), 'FRONT,LEFT,RIGHT', ids.manager);
      expect(blocked.status).toBe(409);
    });
  });
});
