import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import { Role } from '@hris/shared';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { JWT_AUDIENCE, JWT_ISSUER, jwtKeyId } from '../src/auth/token.service.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { FakeS3 } from './support/fake-s3.js';

/**
 * Uji keamanan otomatis (T-10.09, bagian yang bisa diotomasi): autentikasi wajib, token
 * palsu/diubah, IDOR antar karyawan & perusahaan, injeksi, mass assignment, header keamanan,
 * rate limit, dan validasi isi file unggahan. Protokol uji manual: docs/uji-keamanan.md.
 */
const RUN = randomBytes(4).toString('hex');
const RUN_UP = RUN.toUpperCase();
const PASSWORD = `Uji-${randomBytes(6).toString('base64url')}a1A`;
const email = (name: string) => `${name}.${RUN}@e2e.hris.local`;
const b64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

let ipCounter = 1;
const nextIp = () => `10.211.${ipCounter++ & 255}.${Number.parseInt(RUN.slice(0, 2), 16)}`;

type Who = 'hr' | 'staff' | 'peer' | 'otherHr';

describe('Keamanan API (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const s3 = new FakeS3();
  const tokens = {} as Record<Who, string>;
  const ids = {} as Record<Who | 'company' | 'otherCompany', string>;
  const jwt = new JwtService();

  const http = () => request(app.getHttpServer());
  const api = (
    method: 'get' | 'post' | 'patch' | 'put' | 'delete',
    path: string,
    token?: string,
  ) => {
    const req = http()[method](`/api/v1${path}`).set('X-Forwarded-For', nextIp());
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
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
      data: { name: 'PT Aman E2E', code: `SA${RUN_UP}` },
    });
    const other = await prisma.company.create({
      data: { name: 'PT Lain Aman', code: `SB${RUN_UP}` },
    });
    Object.assign(ids, { company: company.id, otherCompany: other.id });
    const employee = (companyId: string, no: string) =>
      prisma.employee.create({
        data: {
          companyId,
          employeeNo: `${no}${RUN_UP}`,
          fullName: `Uji ${no}`,
          joinDate: new Date('2024-01-01'),
        },
      });
    const accounts: [Who, string, Role, string][] = [
      ['hr', 'hr', Role.HR_ADMIN, company.id],
      ['staff', 'staf', Role.EMPLOYEE, company.id],
      ['peer', 'rekan', Role.EMPLOYEE, company.id],
      ['otherHr', 'hrlain', Role.HR_ADMIN, other.id],
    ];
    for (const [who, name, role, companyId] of accounts) {
      const emp = await employee(companyId, who.toUpperCase());
      ids[who] = emp.id;
      await prisma.user.create({
        data: { email: email(name), passwordHash, roleId: roles.get(role)!, employeeId: emp.id },
      });
      const res = await api('post', '/auth/login').send({
        identifier: email(name),
        password: PASSWORD,
      });
      expect(res.status).toBe(200);
      tokens[who] = res.body.data.accessToken as string;
    }
  });

  afterAll(async () => {
    if (prisma) {
      const companyIds = [ids.company, ids.otherCompany].filter(Boolean);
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

  // ------------------------------------------------------------------ autentikasi

  it.each([
    ['get', '/employees'],
    ['get', '/employees/me'],
    ['get', '/users'],
    ['get', '/audit-logs'],
    ['get', '/me/data-export'],
    ['post', '/me/privacy/erase-biometrics'],
    ['get', '/attendance/history'],
    ['post', '/attendance/check-in'],
    ['get', '/reports/daily'],
    ['get', '/dashboard/hr'],
    ['get', '/leave-requests'],
    ['get', '/notifications'],
    ['patch', '/companies/00000000-0000-7000-8000-000000000000/settings'],
  ] as const)('%s %s tanpa login → 401', async (method, path) => {
    const res = await api(method, path);
    expect(res.status).toBe(401);
  });

  it('menolak token yang diubah, alg none, kunci asing, dan kedaluwarsa', async () => {
    const [header, payload, signature] = tokens.staff.split('.') as [string, string, string];
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString()) as Record<
      string,
      unknown
    >;

    // Payload diubah (naik pangkat) dengan tanda tangan lama.
    const escalated = `${header}.${b64url({ ...claims, role: 'SUPER_ADMIN', perms: ['audit:read'] })}.${signature}`;
    await api('get', '/audit-logs', escalated).expect(401);

    // alg: none
    const none = `${b64url({ alg: 'none', typ: 'JWT' })}.${b64url(claims)}.`;
    await api('get', '/employees/me', none).expect(401);

    const { iat: _iat, exp: _exp, aud: _aud, iss: _iss, ...body } = claims;
    const sign = (secret: string, keyid?: string, expiresIn: number | string = '5m') =>
      jwt.signAsync(body, {
        secret,
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE,
        algorithm: 'HS256',
        expiresIn: expiresIn as number,
        ...(keyid ? { keyid } : {}),
      });

    // Kunci asing dengan kid kunci aktif, dan kid yang tidak dikenal.
    const current = process.env.JWT_ACCESS_SECRET!;
    await api('get', '/employees/me', await sign('z'.repeat(32), jwtKeyId(current))).expect(401);
    await api('get', '/employees/me', await sign('z'.repeat(32), 'ffffffffffffffff')).expect(401);
    // Kedaluwarsa.
    await api('get', '/employees/me', await sign(current, jwtKeyId(current), -10)).expect(401);
    // Kunci sebelumnya (masa rotasi) masih diterima selama kid-nya cocok.
    const previous = process.env.JWT_ACCESS_SECRET_PREVIOUS!;
    await api('get', '/employees/me', await sign(previous, jwtKeyId(previous))).expect(200);
    // Token sungguhan bertanda kid kunci aktif.
    const decoded = JSON.parse(Buffer.from(header, 'base64url').toString()) as { kid?: string };
    expect(decoded.kid).toBe(jwtKeyId(current));
  });

  // ------------------------------------------------------------------ IDOR & cakupan

  it('karyawan tidak bisa membaca data karyawan lain', async () => {
    await api('get', `/employees/${ids.peer}`, tokens.staff).expect(403);
    await api('get', `/attendance/history?employeeId=${ids.peer}`, tokens.staff).expect(403);
    await api('get', `/employees/${ids.peer}/documents`, tokens.staff).expect((res) =>
      expect([403, 404]).toContain(res.status),
    );
    await api('get', '/users', tokens.staff).expect(403);
    await api('get', '/reports/daily', tokens.staff).expect(403);
  });

  it('HR tidak bisa membaca atau mengubah data perusahaan lain', async () => {
    await api('get', `/employees/${ids.staff}`, tokens.otherHr).expect(404);
    await api('patch', `/employees/${ids.staff}`, tokens.otherHr)
      .send({ fullName: 'Diretas' })
      .expect(404);
    await api('patch', `/companies/${ids.company}/settings`, tokens.otherHr)
      .send({ privacy: { inactiveBiometricDays: 0 } })
      .expect((res) => expect([403, 404]).toContain(res.status));
    const staff = await prisma.employee.findUniqueOrThrow({ where: { id: ids.staff } });
    expect(staff.fullName).not.toBe('Diretas');
  });

  // ------------------------------------------------------------------ validasi input

  it('menolak parameter tidak valid & aman terhadap injeksi SQL', async () => {
    await api('get', "/employees/1' OR '1'='1", tokens.hr).expect(400);
    const res = await api(
      'get',
      `/employees?search=${encodeURIComponent("' OR 1=1 --")}`,
      tokens.hr,
    ).expect(200);
    expect(res.body.data).toEqual([]);
    const like = await api('get', `/employees?search=${encodeURIComponent('%')}`, tokens.hr).expect(
      200,
    );
    expect(Array.isArray(like.body.data)).toBe(true);
    await api('get', '/audit-logs?pageSize=100000', tokens.hr).expect(400);
  });

  it('mass assignment: field yang tidak diizinkan tidak bisa diubah sendiri', async () => {
    const res = await api('patch', '/employees/me', tokens.staff).send({
      phone: '081111111111',
      companyId: ids.otherCompany,
      faceStatus: 'ACTIVE',
      employeeNo: 'X999',
      managerId: ids.hr,
    });
    expect([200, 400]).toContain(res.status);
    const staff = await prisma.employee.findUniqueOrThrow({ where: { id: ids.staff } });
    expect(staff.companyId).toBe(ids.company);
    expect(staff.faceStatus).toBe('NOT_ENROLLED');
    expect(staff.employeeNo).toBe(`STAFF${RUN_UP}`);
    expect(staff.managerId).toBeNull();
  });

  it('unggahan dengan Content-Type gambar palsu ditolak (cek magic bytes)', async () => {
    const consent = await api('post', '/face/consent', tokens.staff).send({
      version: (await import('@hris/shared')).FACE_CONSENT_VERSION,
    });
    expect([200, 201]).toContain(consent.status);
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
    const res = await api('post', '/face/enroll', tokens.staff)
      .field('poses', 'FRONT,LEFT,RIGHT')
      .attach('photos', svg, { filename: 'a.jpg', contentType: 'image/jpeg' })
      .attach('photos', svg, { filename: 'b.jpg', contentType: 'image/jpeg' })
      .attach('photos', svg, { filename: 'c.jpg', contentType: 'image/jpeg' });
    expect(res.status).toBe(400);
    expect(res.body.error.details.join(' ')).toContain('photos.0');
  });

  // ------------------------------------------------------------------ header & rate limit

  it('memasang header keamanan dan menyembunyikan teknologi server', async () => {
    const res = await api('get', '/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBeDefined();
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['content-security-policy']).toBeDefined();
  });

  it('CORS tidak mengizinkan origin asing', async () => {
    const res = await api('get', '/health').set('Origin', 'https://penyerang.example');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('rate limit per pengguna: rekan di balik IP NAT yang sama tidak ikut terblokir', async () => {
    const ip = `10.213.0.${Number.parseInt(RUN.slice(0, 2), 16)}`;
    const me = (who: Who) =>
      http()
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${tokens[who]}`)
        .set('X-Forwarded-For', ip);
    const statuses: number[] = [];
    for (let i = 0; i < 121; i++) statuses.push((await me('peer')).status);
    expect(statuses.slice(0, 120).every((s) => s === 200)).toBe(true);
    expect(statuses[120]).toBe(429);
    // Pengguna lain dari IP yang sama masih punya kuotanya sendiri.
    expect((await me('staff')).status).toBe(200);
    // Token palsu tidak membuka kuota baru: dihitung per IP lalu ditolak 401.
    const forged = await http()
      .get('/api/v1/auth/me')
      .set('Authorization', 'Bearer palsu.palsu.palsu')
      .set('X-Forwarded-For', ip);
    expect(forged.status).toBe(401);
  });

  it('plafon per IP menahan credential stuffing (banyak akun dari satu IP)', async () => {
    const ip = `10.212.0.${Number.parseInt(RUN.slice(0, 2), 16)}`;
    const statuses: number[] = [];
    for (let i = 0; i < 62; i++) {
      const res = await http()
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', ip)
        .send({
          identifier: `tidak-ada-${i}.${RUN}@e2e.hris.local`,
          password: 'salah-salah-salah',
        });
      statuses.push(res.status);
    }
    // Akun berbeda: batas per akun tidak tercapai, plafon IP (60/menit) yang menahan.
    expect(statuses.slice(0, 60).every((s) => s === 401)).toBe(true);
    expect(statuses.slice(60)).toEqual([429, 429]);
  });
});
