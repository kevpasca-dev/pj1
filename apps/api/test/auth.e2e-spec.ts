import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import { type AccessTokenClaims, Role } from '@hris/shared';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import type { AuthUser } from '../src/auth/auth.types.js';
import {
  EMPLOYEE_READ_RULE,
  employeeScopeWhere,
  resolveEmployeeScope,
} from '../src/auth/scope/employee-scope.js';
import { MailService } from '../src/common/mail/mail.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

/**
 * E2E auth & RBAC dengan PostgreSQL + Redis sungguhan.
 * Membuat perusahaan uji sendiri (tidak bergantung pada seed) lalu menghapusnya.
 */
const RUN = randomBytes(4).toString('hex');
const PASSWORD = `Uji-${randomBytes(6).toString('base64url')}a1A`;
const NEW_PASSWORD = `Baru-${randomBytes(6).toString('base64url')}b2B`;
const email = (name: string) => `${name}.${RUN}@e2e.hris.local`;

let ipCounter = 1;
/** IP unik per skenario (via X-Forwarded-For; supertest datang dari loopback yang dipercaya). */
const nextIp = () =>
  `10.${(ipCounter >> 8) & 255}.${ipCounter++ & 255}.${Number.parseInt(RUN.slice(0, 2), 16)}`;

function decode(token: string): AccessTokenClaims {
  return JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()) as AccessTokenClaims;
}

describe('Auth & RBAC (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let mail: MailService;
  let http: () => ReturnType<typeof request>;

  const ids = {} as {
    company: string;
    otherCompany: string;
    manager: string;
    subordinate: string;
    deptMember: string;
    outsider: string;
    noAccount: string;
    otherCompanyEmployee: string;
    hrUser: string;
    employeeUser: string;
    managerUser: string;
    superUser: string;
  };

  async function login(
    identifier: string,
    password = PASSWORD,
    extra: Record<string, unknown> = {},
  ) {
    return http()
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', nextIp())
      .send({ identifier, password, ...extra });
  }

  async function tokenFor(identifier: string): Promise<string> {
    const res = await login(identifier);
    expect(res.status).toBe(200);
    return res.body.data.accessToken as string;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init(); // menjalankan sinkronisasi izin & peran sistem
    prisma = app.get(PrismaService);
    mail = app.get(MailService);
    http = () => request(app.getHttpServer());

    const roles = new Map(
      (await prisma.role.findMany({ where: { companyId: null } })).map((r) => [r.code, r.id]),
    );
    const passwordHash = await hash(PASSWORD, { memoryCost: 19_456, timeCost: 2, parallelism: 1 });

    const company = await prisma.company.create({
      data: { name: 'PT Uji E2E', code: `E2E${RUN}` },
    });
    const other = await prisma.company.create({ data: { name: 'PT Lain', code: `E2X${RUN}` } });
    ids.company = company.id;
    ids.otherCompany = other.id;

    const employee = (no: string, name: string, extra: object = {}, companyId = company.id) =>
      prisma.employee.create({
        data: {
          companyId,
          employeeNo: `${no}${RUN}`,
          fullName: name,
          joinDate: new Date('2024-01-01'),
          ...extra,
        },
      });

    const manager = await employee('M', 'Manajer Uji');
    const dept = await prisma.department.create({
      data: { companyId: company.id, code: 'OPS', name: 'Operasional', headEmployeeId: manager.id },
    });
    await prisma.employee.update({ where: { id: manager.id }, data: { departmentId: dept.id } });
    const subordinate = await employee('S', 'Bawahan Langsung', { managerId: manager.id });
    const deptMember = await employee('D', 'Anggota Departemen', { departmentId: dept.id });
    const outsider = await employee('O', 'Karyawan Lain');
    const noAccount = await employee('N', 'Belum Punya Akun');
    const otherEmp = await employee('X', 'Karyawan PT Lain', {}, other.id);
    const hr = await employee('H', 'Admin HR');

    Object.assign(ids, {
      manager: manager.id,
      subordinate: subordinate.id,
      deptMember: deptMember.id,
      outsider: outsider.id,
      noAccount: noAccount.id,
      otherCompanyEmployee: otherEmp.id,
    });

    const user = (mailName: string, role: Role, employeeId?: string) =>
      prisma.user.create({
        data: { email: email(mailName), passwordHash, roleId: roles.get(role)!, employeeId },
      });
    ids.hrUser = (await user('hr', Role.HR_ADMIN, hr.id)).id;
    ids.managerUser = (await user('manajer', Role.MANAGER, manager.id)).id;
    ids.employeeUser = (await user('bawahan', Role.EMPLOYEE, subordinate.id)).id;
    await user('anggota', Role.EMPLOYEE, deptMember.id);
    await user('lain', Role.EMPLOYEE, outsider.id);
    await user('pt-lain', Role.EMPLOYEE, otherEmp.id);
    ids.superUser = (await user('super', Role.SUPER_ADMIN)).id;
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.user.deleteMany({ where: { email: { endsWith: `.${RUN}@e2e.hris.local` } } });
      await prisma.role.deleteMany({ where: { code: { startsWith: `UJI${RUN.toUpperCase()}` } } });
      await prisma.department.updateMany({
        where: { companyId: { in: [ids.company, ids.otherCompany] } },
        data: { headEmployeeId: null },
      });
      await prisma.company.deleteMany({ where: { id: { in: [ids.company, ids.otherCompany] } } });
    }
    await app?.close();
  });

  // ------------------------------------------------------------------ T-02.01
  describe('login', () => {
    it('login dengan email → token & data sesi', async () => {
      const res = await login(email('hr'));
      expect(res.status).toBe(200);
      const data = res.body.data;
      expect(data.accessToken).toMatch(/^ey/);
      expect(data.refreshToken.length).toBeGreaterThanOrEqual(40);
      expect(data.user.role).toBe(Role.HR_ADMIN);
      expect(data.user.permissions).toContain('user:manage');
      expect(data.user.employee.fullName).toBe('Admin HR');

      const claims = decode(data.accessToken);
      expect(claims.sub).toBe(ids.hrUser);
      expect(claims.cmp).toBe(ids.company);
      expect(claims.exp - claims.iat).toBe(900);

      const stored = await prisma.refreshToken.findFirstOrThrow({
        where: { userId: ids.hrUser },
        orderBy: { createdAt: 'desc' },
      });
      // Token disimpan sebagai hash, bukan nilai mentah.
      expect(stored.tokenHash).not.toBe(data.refreshToken);
      expect(stored.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    });

    it('login dengan NIK dan email huruf besar', async () => {
      expect((await login(`S${RUN}`)).status).toBe(200);
      expect((await login(email('bawahan').toUpperCase())).status).toBe(200);
    });

    it('password salah & email tidak terdaftar → pesan sama (tidak membocorkan akun)', async () => {
      const wrong = await login(email('anggota'), 'Salah123');
      const unknown = await login(email('tidak-ada'), 'Salah123');
      expect(wrong.status).toBe(401);
      expect(unknown.status).toBe(401);
      expect(wrong.body.error.code).toBe('INVALID_CREDENTIALS');
      expect(unknown.body.error.message).toBe(wrong.body.error.message);
    });

    it('akun nonaktif tidak dapat login', async () => {
      await prisma.user.update({ where: { email: email('lain') }, data: { isActive: false } });
      expect((await login(email('lain'))).status).toBe(401);
      await prisma.user.update({ where: { email: email('lain') }, data: { isActive: true } });
    });

    it('5x gagal → akun terkunci 15 menit; HR dapat membuka kunci (T-02.07)', async () => {
      const target = email('anggota');
      await prisma.user.update({ where: { email: target }, data: { failedLoginCount: 0 } });
      for (let i = 0; i < 4; i++) expect((await login(target, 'Salah123')).status).toBe(401);
      expect((await login(target, 'Salah123')).status).toBe(401); // ke-5 → terkunci

      const locked = await login(target); // password benar pun ditolak
      expect(locked.status).toBe(401);
      expect(locked.body.error.code).toBe('ACCOUNT_LOCKED');

      const user = await prisma.user.findUniqueOrThrow({ where: { email: target } });
      const minutes = (user.lockedUntil!.getTime() - Date.now()) / 60_000;
      expect(minutes).toBeGreaterThan(14);
      expect(minutes).toBeLessThanOrEqual(15);

      const hrToken = await tokenFor(email('hr'));
      const unlock = await http()
        .post(`/api/v1/users/${user.id}/unlock`)
        .auth(hrToken, { type: 'bearer' })
        .expect(200);
      expect(unlock.body.data.isLocked).toBe(false);
      expect((await login(target)).status).toBe(200);
    });

    it('rate limit login per IP + akun → 429; akun lain dari IP sama tetap bisa', async () => {
      const ip = nextIp();
      const attempt = (identifier: string) =>
        http()
          .post('/api/v1/auth/login')
          .set('X-Forwarded-For', ip)
          .send({ identifier, password: 'x' });
      const statuses: number[] = [];
      for (let i = 0; i < 11; i++) statuses.push((await attempt(email('tidak-ada'))).status);
      expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
      expect(statuses[10]).toBe(429);
      // Rekan sekantor (IP NAT yang sama) tidak ikut terblokir.
      expect((await attempt(email('tidak-ada-lain'))).status).toBe(401);
      // IP lain tidak terpengaruh.
      expect((await login(email('hr'))).status).toBe(200);
    });
  });

  // ------------------------------------------------------------------ T-02.02/03
  describe('token', () => {
    it('/auth/me butuh access token valid', async () => {
      await http().get('/api/v1/auth/me').expect(401);
      const bad = await http()
        .get('/api/v1/auth/me')
        .auth('abc.def.ghi', { type: 'bearer' })
        .expect(401);
      expect(bad.body.error.code).toBe('INVALID_TOKEN');

      const token = await tokenFor(email('manajer'));
      const me = await http().get('/api/v1/auth/me').auth(token, { type: 'bearer' }).expect(200);
      expect(me.body.data.role).toBe(Role.MANAGER);
    });

    it('refresh merotasi token; token lama yang dipakai ulang mencabut seluruh sesi', async () => {
      const first = (await login(email('bawahan'))).body.data;
      const second = await http()
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: first.refreshToken })
        .expect(200);
      const rotated = second.body.data;
      expect(rotated.refreshToken).not.toBe(first.refreshToken);
      expect(rotated.user.email).toBe(email('bawahan'));

      // Pemakaian ulang dalam masa toleransi (tab lain/request paralel) → pasangan token yang sama.
      const replay = await http()
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: first.refreshToken })
        .expect(200);
      expect(replay.body.data.refreshToken).toBe(rotated.refreshToken);

      // Pemakaian ulang setelah masa toleransi → dianggap dicuri, family dicabut.
      const familyId = (
        await prisma.refreshToken.findFirstOrThrow({
          where: { userId: ids.employeeUser, revokedAt: { not: null } },
          orderBy: { createdAt: 'desc' },
        })
      ).familyId;
      await prisma.refreshToken.updateMany({
        where: { familyId, revokedAt: { not: null } },
        data: { revokedAt: new Date(Date.now() - 60_000) },
      });
      const reused = await http()
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: first.refreshToken });
      expect(reused.body.error.code).toBe('REFRESH_TOKEN_REUSED');
      await http()
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: rotated.refreshToken })
        .expect(401);
    });

    it('refresh paralel dengan token yang sama → semua mendapat token baru yang sama', async () => {
      const { refreshToken } = (await login(email('manajer'))).body.data;
      const results = await Promise.all(
        Array.from({ length: 5 }, () => http().post('/api/v1/auth/refresh').send({ refreshToken })),
      );
      expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
      expect(new Set(results.map((r) => r.body.data.refreshToken)).size).toBe(1);
    });

    it('setelah logout, token lama tidak bisa memakai hasil rotasi yang di-cache', async () => {
      const { refreshToken } = (await login(email('manajer'))).body.data;
      const rotated = await http().post('/api/v1/auth/refresh').send({ refreshToken }).expect(200);
      await http()
        .post('/api/v1/auth/logout')
        .send({ refreshToken: rotated.body.data.refreshToken })
        .expect(204);
      await http().post('/api/v1/auth/refresh').send({ refreshToken }).expect(401);
    });

    it('refresh token kedaluwarsa ditolak', async () => {
      const data = (await login(email('bawahan'))).body.data;
      await prisma.refreshToken.updateMany({
        where: { userId: ids.employeeUser, revokedAt: null },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      await http()
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: data.refreshToken })
        .expect(401);
    });

    it('logout mencabut sesi perangkat ini; logout-all mencabut semua', async () => {
      const a = (await login(email('manajer'))).body.data;
      const b = (await login(email('manajer'))).body.data;

      await http().post('/api/v1/auth/logout').send({ refreshToken: a.refreshToken }).expect(204);
      await http().post('/api/v1/auth/refresh').send({ refreshToken: a.refreshToken }).expect(401);
      const stillValid = await http()
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: b.refreshToken })
        .expect(200);

      await http()
        .post('/api/v1/auth/logout-all')
        .auth(b.accessToken, { type: 'bearer' })
        .expect(204);
      await http()
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: stillValid.body.data.refreshToken })
        .expect(401);
    });
  });

  // ------------------------------------------------------------------ T-02.04
  describe('lupa & reset password', () => {
    it('email tak terdaftar → 202 tanpa email', async () => {
      const before = mail.outbox.length;
      await http()
        .post('/api/v1/auth/forgot-password')
        .set('X-Forwarded-For', nextIp())
        .send({ email: email('hantu') })
        .expect(202);
      expect(mail.outbox.length).toBe(before);
    });

    it('tautan reset sekali pakai, mencabut sesi lama, dan membuka kunci', async () => {
      const target = email('lain');
      const session = (await login(target)).body.data;
      await prisma.user.update({
        where: { email: target },
        data: { lockedUntil: new Date(Date.now() + 600_000) },
      });

      await http()
        .post('/api/v1/auth/forgot-password')
        .set('X-Forwarded-For', nextIp())
        .send({ email: target })
        .expect(202);
      const message = mail.outbox.at(-1)!;
      expect(message.to).toBe(target);
      expect(message.subject).toContain('password');
      const token = decodeURIComponent(/token=([^&\s"]+)/.exec(message.text)![1]!);

      const stored = await prisma.passwordResetToken.findFirstOrThrow({
        where: { user: { email: target }, usedAt: null },
      });
      const ttlMinutes = (stored.expiresAt.getTime() - Date.now()) / 60_000;
      expect(ttlMinutes).toBeGreaterThan(29);
      expect(ttlMinutes).toBeLessThanOrEqual(30);

      const weak = await http()
        .post('/api/v1/auth/reset-password')
        .send({ token, password: 'lemah' });
      expect(weak.status).toBe(400);

      await http()
        .post('/api/v1/auth/reset-password')
        .send({ token, password: NEW_PASSWORD })
        .expect(200);
      const again = await http()
        .post('/api/v1/auth/reset-password')
        .send({ token, password: NEW_PASSWORD });
      expect(again.status).toBe(400);
      expect(again.body.error.code).toBe('INVALID_RESET_TOKEN');

      await http()
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: session.refreshToken })
        .expect(401);
      expect((await login(target)).status).toBe(401);
      expect((await login(target, NEW_PASSWORD)).status).toBe(200);
    });

    it('token reset kedaluwarsa ditolak', async () => {
      const target = email('lain');
      await http()
        .post('/api/v1/auth/forgot-password')
        .set('X-Forwarded-For', nextIp())
        .send({ email: target })
        .expect(202);
      const token = decodeURIComponent(/token=([^&\s"]+)/.exec(mail.outbox.at(-1)!.text)![1]!);
      await prisma.passwordResetToken.updateMany({
        where: { user: { email: target }, usedAt: null },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      await http()
        .post('/api/v1/auth/reset-password')
        .send({ token, password: NEW_PASSWORD })
        .expect(400);
    });
  });

  // ------------------------------------------------------------------ T-02.05/06
  describe('izin & cakupan data', () => {
    it('tanpa izin → 403 dengan kode MISSING_PERMISSION', async () => {
      const token = await tokenFor(email('bawahan'));
      const res = await http().get('/api/v1/users').auth(token, { type: 'bearer' }).expect(403);
      expect(res.body.error.code).toBe('MISSING_PERMISSION');
    });

    it('cakupan karyawan: manajer → tim, karyawan → diri sendiri, HR → perusahaan', async () => {
      const userOf = async (mailName: string): Promise<AuthUser> => {
        const claims = decode(await tokenFor(email(mailName)));
        return {
          id: claims.sub,
          email: claims.email,
          role: claims.role,
          permissions: claims.perms,
          employeeId: claims.emp,
          companyId: claims.cmp,
          deviceId: claims.did,
        };
      };
      const visible = async (mailName: string) => {
        const scope = resolveEmployeeScope(await userOf(mailName), EMPLOYEE_READ_RULE);
        const rows = await prisma.employee.findMany({
          where: employeeScopeWhere(scope),
          select: { id: true },
        });
        return { kind: scope.kind, ids: rows.map((r) => r.id).sort() };
      };

      const manager = await visible('manajer');
      expect(manager.kind).toBe('TEAM');
      expect(manager.ids).toEqual([ids.manager, ids.subordinate, ids.deptMember].sort());

      const employee = await visible('bawahan');
      expect(employee).toEqual({ kind: 'SELF', ids: [ids.subordinate] });

      const hr = await visible('hr');
      expect(hr.kind).toBe('COMPANY');
      expect(hr.ids).toHaveLength(6);
      expect(hr.ids).not.toContain(ids.otherCompanyEmployee);
    });
  });

  // ------------------------------------------------------------------ T-02.08
  describe('manajemen pengguna & peran', () => {
    it('HR membuat akun untuk karyawan → email undangan terkirim', async () => {
      const token = await tokenFor(email('hr'));
      const roles = await http().get('/api/v1/roles').auth(token, { type: 'bearer' }).expect(200);
      const employeeRole = roles.body.data.find((r: { code: string }) => r.code === Role.EMPLOYEE);

      const before = mail.outbox.length;
      const created = await http()
        .post('/api/v1/users')
        .auth(token, { type: 'bearer' })
        .send({ email: email('baru'), roleId: employeeRole.id, employeeId: ids.noAccount })
        .expect(201);
      expect(created.body.data.employee.fullName).toBe('Belum Punya Akun');
      expect(mail.outbox.length).toBe(before + 1);
      expect(mail.outbox.at(-1)!.text).toContain('invite=1');

      const duplicate = await http()
        .post('/api/v1/users')
        .auth(token, { type: 'bearer' })
        .send({ email: email('baru2'), roleId: employeeRole.id, employeeId: ids.noAccount });
      expect(duplicate.status).toBe(409);

      const list = await http()
        .get('/api/v1/users')
        .query({ search: 'Belum Punya', pageSize: 5 })
        .auth(token, { type: 'bearer' })
        .expect(200);
      expect(list.body.data).toHaveLength(1);
      expect(list.body.meta.total).toBe(1);
    });

    it('HR tidak dapat memberi peran Super Admin atau melihat akun perusahaan lain', async () => {
      const token = await tokenFor(email('hr'));
      const superRole = await prisma.role.findFirstOrThrow({
        where: { code: Role.SUPER_ADMIN, companyId: null },
      });
      const escalate = await http()
        .patch(`/api/v1/users/${ids.employeeUser}`)
        .auth(token, { type: 'bearer' })
        .send({ roleId: superRole.id });
      expect(escalate.status).toBe(403);
      expect(escalate.body.error.code).toBe('PRIVILEGE_ESCALATION');

      const otherUser = await prisma.user.findUniqueOrThrow({ where: { email: email('pt-lain') } });
      await http().get(`/api/v1/users/${otherUser.id}`).auth(token, { type: 'bearer' }).expect(404);
      await http()
        .patch(`/api/v1/users/${ids.hrUser}`)
        .auth(token, { type: 'bearer' })
        .send({ isActive: false })
        .expect(400);
    });

    it('menonaktifkan akun mencabut sesinya', async () => {
      const session = (await login(email('anggota'))).body.data;
      const token = await tokenFor(email('hr'));
      const target = await prisma.user.findUniqueOrThrow({ where: { email: email('anggota') } });
      await http()
        .patch(`/api/v1/users/${target.id}`)
        .auth(token, { type: 'bearer' })
        .send({ isActive: false })
        .expect(200);
      await http()
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: session.refreshToken })
        .expect(401);
      await http()
        .patch(`/api/v1/users/${target.id}`)
        .auth(token, { type: 'bearer' })
        .send({ isActive: true })
        .expect(200);
    });

    it('Super Admin mengelola peran khusus; peran sistem terkunci', async () => {
      const hrToken = await tokenFor(email('hr'));
      const superToken = await tokenFor(email('super'));
      const body = {
        code: `UJI${RUN.toUpperCase()}`,
        name: 'Supervisor Uji',
        permissions: ['attendance:self', 'attendance:read-team'],
      };

      await http().post('/api/v1/roles').auth(hrToken, { type: 'bearer' }).send(body).expect(403);
      const created = await http()
        .post('/api/v1/roles')
        .auth(superToken, { type: 'bearer' })
        .send(body)
        .expect(201);
      expect(created.body.data.permissions).toEqual(['attendance:read-team', 'attendance:self']);

      const updated = await http()
        .patch(`/api/v1/roles/${created.body.data.id}`)
        .auth(superToken, { type: 'bearer' })
        .send({ permissions: ['attendance:self'] })
        .expect(200);
      expect(updated.body.data.permissions).toEqual(['attendance:self']);

      const system = await prisma.role.findFirstOrThrow({
        where: { code: Role.EMPLOYEE, companyId: null },
      });
      const removeSystem = await http()
        .delete(`/api/v1/roles/${system.id}`)
        .auth(superToken, { type: 'bearer' });
      expect(removeSystem.status).toBe(400);

      await http()
        .delete(`/api/v1/roles/${created.body.data.id}`)
        .auth(superToken, { type: 'bearer' })
        .expect(204);

      const permissions = await http()
        .get('/api/v1/roles/permissions')
        .auth(superToken, { type: 'bearer' })
        .expect(200);
      expect(permissions.body.data.length).toBeGreaterThanOrEqual(26);
    });
  });

  // ------------------------------------------------------------------ T-02.12
  describe('device binding', () => {
    const device = (n: number) => ({
      fingerprint: `${RUN}-perangkat-uji-${n}`.padEnd(24, 'x'),
      name: `HP Uji ${n}`,
    });

    it('perangkat pertama dipercaya otomatis, perangkat baru menunggu persetujuan HR', async () => {
      await prisma.company.update({
        where: { id: ids.company },
        data: { settings: { auth: { deviceBindingEnabled: true, autoTrustFirstDevice: true } } },
      });

      const first = (await login(email('manajer'), PASSWORD, { device: device(1) })).body.data;
      expect(first.device.isTrusted).toBe(true);
      expect(decode(first.accessToken).did).toBe(first.device.id);

      const second = (await login(email('manajer'), PASSWORD, { device: device(2) })).body.data;
      expect(second.device.isTrusted).toBe(false);

      // Login ulang dari perangkat yang sama tidak membuat perangkat baru.
      const again = (await login(email('manajer'), PASSWORD, { device: device(1) })).body.data;
      expect(again.device.id).toBe(first.device.id);

      // Klaim perangkat tetap ada setelah rotasi token.
      const refreshed = await http()
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: second.refreshToken })
        .expect(200);
      expect(decode(refreshed.body.data.accessToken).did).toBe(second.device.id);

      const mine = await http()
        .get('/api/v1/devices/me')
        .auth(first.accessToken, { type: 'bearer' })
        .expect(200);
      expect(mine.body.data).toHaveLength(2);

      const hrToken = await tokenFor(email('hr'));
      const pending = await http()
        .get('/api/v1/devices')
        .query({ isTrusted: 'false' })
        .auth(hrToken, { type: 'bearer' })
        .expect(200);
      expect(pending.body.data.map((d: { id: string }) => d.id)).toContain(second.device.id);

      await http()
        .patch(`/api/v1/devices/${second.device.id}`)
        .auth(hrToken, { type: 'bearer' })
        .send({ isTrusted: true })
        .expect(200);
      await http()
        .patch(`/api/v1/devices/${second.device.id}`)
        .auth(first.accessToken, { type: 'bearer' })
        .send({ isTrusted: true })
        .expect(403);

      // Hapus perangkat → sesi dari perangkat itu dicabut.
      await http()
        .delete(`/api/v1/devices/${second.device.id}`)
        .auth(hrToken, { type: 'bearer' })
        .expect(204);
      await http()
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: refreshed.body.data.refreshToken })
        .expect(401);
    });
  });
});
