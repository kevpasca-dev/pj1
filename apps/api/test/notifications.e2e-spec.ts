import { randomBytes, randomUUID } from 'node:crypto';
import { get as httpGet } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import { addDays, Role, zonedDate, zonedTimeToUtc } from '@hris/shared';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { MailService } from '../src/common/mail/mail.service.js';
import type { ReminderService } from '../src/notifications/notification-jobs.service.js';
import type { PushSender, PushTarget } from '../src/notifications/push.service.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { FakeS3 } from './support/fake-s3.js';

/**
 * E2E Fase 8: konfigurasi alur, notifikasi in-app + SSE, email, Web Push (pengirim tiruan),
 * delegasi persetujuan, aksi massal, dan pengingat absen.
 */
const RUN = randomBytes(4).toString('hex');
const RUN_UP = RUN.toUpperCase();
const PASSWORD = `Uji-${randomBytes(6).toString('base64url')}a1A`;
const email = (name: string) => `${name}.${RUN}@e2e.hris.local`;
const TZ = 'Asia/Jakarta';

let ipCounter = 1;
const nextIp = () => `10.208.${ipCounter++ & 255}.${Number.parseInt(RUN.slice(0, 2), 16)}`;

type Who = 'hr' | 'manager' | 'manager2' | 'staff1' | 'staff2';

/** Pengirim push tiruan: mencatat kiriman; endpoint berakhiran "/gone" membalas 410. */
class FakePushSender implements PushSender {
  readonly sent: { target: PushTarget; payload: Record<string, unknown> }[] = [];
  async send(target: PushTarget, payload: string) {
    if (target.endpoint.endsWith('/gone')) {
      throw Object.assign(new Error('Gone'), { statusCode: 410 });
    }
    this.sent.push({ target, payload: JSON.parse(payload) as Record<string, unknown> });
  }
}

async function waitFor<T>(fn: () => Promise<T | undefined | null | false>, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('Waktu tunggu habis');
    await new Promise((r) => setTimeout(r, 50));
  }
}

describe('Approval & notifikasi (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let mail: MailService;
  let reminders: ReminderService;
  let http: () => ReturnType<typeof request>;
  const s3 = new FakeS3();
  const push = new FakePushSender();
  const tokens = {} as Record<Who, string>;
  const users = {} as Record<Who, string>;
  const ids = {} as Record<'company' | 'staff1' | 'staff2' | 'hrRole', string>;
  const today = zonedDate(new Date(), TZ);
  const at = (date: string, hhmm: string) =>
    zonedTimeToUtc(date, Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)), TZ);
  let overtimeHour = 6;

  const api = (method: 'get' | 'post' | 'put' | 'delete', path: string, who: Who) =>
    http()
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${tokens[who]}`)
      .set('X-Forwarded-For', nextIp());

  async function submitOvertime(who: Who = 'staff1') {
    const start = overtimeHour;
    overtimeHour += 1;
    const pad = (h: number) => `${String(h).padStart(2, '0')}:00`;
    const res = await api('post', '/overtime-requests', who).send({
      workDate: addDays(today, -1),
      startTime: pad(start),
      endTime: pad(start + 1),
      reason: 'Uji notifikasi',
    });
    expect(res.status).toBe(201);
    return res.body.data.id as string;
  }

  async function notificationsOf(who: Who, type?: string) {
    const res = await api('get', '/notifications?pageSize=100', who);
    expect(res.status).toBe(200);
    const items = res.body.data as {
      id: string;
      type: string;
      title: string;
      body: string;
      data: Record<string, unknown> | null;
      readAt: string | null;
    }[];
    return type ? items.filter((n) => n.type === type) : items;
  }

  async function stepFor(who: Who, requestId: string) {
    const res = await api('get', '/approvals/pending', who);
    expect(res.status).toBe(200);
    return (res.body.data as { id: string; requestId: string; onBehalfOf: string | null }[]).find(
      (p) => p.requestId === requestId,
    );
  }

  beforeAll(async () => {
    process.env.S3_ENDPOINT = await s3.start();
    const { AppModule } = await import('../src/app.module.js');
    const { configureApp } = await import('../src/app.setup.js');
    const { PrismaService } = await import('../src/prisma/prisma.service.js');
    const { MailService } = await import('../src/common/mail/mail.service.js');
    const { PUSH_SENDER } = await import('../src/notifications/push.service.js');
    const { ReminderService } = await import('../src/notifications/notification-jobs.service.js');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PUSH_SENDER)
      .useValue(push)
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    mail = app.get(MailService);
    reminders = app.get(ReminderService);
    const server = app.getHttpServer() as unknown as Server;
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    http = () => request(server as unknown as App);

    const roles = new Map(
      (await prisma.role.findMany({ where: { companyId: null } })).map((r) => [r.code, r.id]),
    );
    ids.hrRole = roles.get(Role.HR_ADMIN)!;
    const passwordHash = await hash(PASSWORD, { memoryCost: 19_456, timeCost: 2, parallelism: 1 });
    const company = await prisma.company.create({
      data: { name: 'PT Notifikasi E2E', code: `NT${RUN_UP}`, timezone: TZ },
    });
    ids.company = company.id;
    const employee = (no: string, name: string, extra: Record<string, unknown> = {}) =>
      prisma.employee.create({
        data: {
          companyId: company.id,
          employeeNo: `${no}${RUN_UP}`,
          fullName: name,
          joinDate: new Date('2024-01-01'),
          ...extra,
        },
      });
    const hr = await employee('H', 'HR Notif');
    const manager = await employee('M', 'Manajer Notif');
    const manager2 = await employee('M2', 'Manajer Pengganti');
    const staff1 = await employee('S1', 'Staf Notif Satu', { managerId: manager.id });
    const staff2 = await employee('S2', 'Staf Notif Dua', { managerId: manager.id });
    ids.staff1 = staff1.id;
    ids.staff2 = staff2.id;
    const accounts: [Who, string, Role, string][] = [
      ['hr', 'hr', Role.HR_ADMIN, hr.id],
      ['manager', 'manajer', Role.MANAGER, manager.id],
      ['manager2', 'manajer2', Role.MANAGER, manager2.id],
      ['staff1', 'staf1', Role.EMPLOYEE, staff1.id],
      ['staff2', 'staf2', Role.EMPLOYEE, staff2.id],
    ];
    for (const [who, name, role, employeeId] of accounts) {
      const user = await prisma.user.create({
        data: { email: email(name), passwordHash, roleId: roles.get(role)!, employeeId },
      });
      users[who] = user.id;
      const res = await http()
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', nextIp())
        .send({ identifier: email(name), password: PASSWORD });
      expect(res.status).toBe(200);
      tokens[who] = res.body.data.accessToken as string;
    }
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.user.deleteMany({ where: { email: { endsWith: `.${RUN}@e2e.hris.local` } } });
      await prisma.workScheduleDay.deleteMany({ where: { schedule: { companyId: ids.company } } });
      await prisma.company.deleteMany({ where: { id: ids.company } });
    }
    await app?.close();
    await s3.stop();
  });

  // ------------------------------------------------------------------ alur
  describe('konfigurasi alur persetujuan', () => {
    it('hanya HR; bawaan atasan langsung; simpan, validasi & reset', async () => {
      expect((await api('get', '/approval-flows', 'staff1')).status).toBe(403);
      const list = await api('get', '/approval-flows', 'hr');
      expect(list.status).toBe(200);
      expect(list.body.data.flows).toHaveLength(3);
      expect(list.body.data.flows[0]).toMatchObject({
        requestType: 'LEAVE',
        configured: false,
        steps: [{ approverType: 'DIRECT_MANAGER' }],
      });
      expect(list.body.data.roles.some((r: { id: string }) => r.id === ids.hrRole)).toBe(true);

      const invalid = await api('put', '/approval-flows/LEAVE', 'hr').send({
        name: 'Cuti',
        steps: [{ approverType: 'ROLE' }],
      });
      expect(invalid.status).toBe(400);
      const badType = await api('put', '/approval-flows/FACE_ENROLLMENT', 'hr').send({
        name: 'X yz',
        steps: [{ approverType: 'DIRECT_MANAGER' }],
      });
      expect(badType.status).toBe(400);

      const saved = await api('put', '/approval-flows/LEAVE', 'hr').send({
        name: 'Cuti dua langkah',
        steps: [{ approverType: 'DIRECT_MANAGER' }, { approverType: 'ROLE', roleId: ids.hrRole }],
      });
      expect(saved.status).toBe(200);
      const leave = saved.body.data.flows.find(
        (f: { requestType: string }) => f.requestType === 'LEAVE',
      );
      expect(leave).toMatchObject({ configured: true, isActive: true });
      expect(leave.steps.map((s: { approverType: string }) => s.approverType)).toEqual([
        'DIRECT_MANAGER',
        'ROLE',
      ]);
      expect(leave.steps[1].roleName).toBeTruthy();

      const reset = await api('delete', '/approval-flows/LEAVE', 'hr');
      expect(reset.status).toBe(200);
      expect(reset.body.data.flows[0].configured).toBe(false);
    });
  });

  // ------------------------------------------------------------------ notifikasi
  describe('notifikasi pengajuan', () => {
    it('penyetuju menerima notifikasi in-app + SSE + email + push; pemohon diberi tahu hasilnya', async () => {
      // Manajer mengaktifkan push di satu perangkat.
      const sub = await api('post', '/notifications/push/subscribe', 'manager').send({
        endpoint: `https://push.example.test/${RUN}/manager`,
        keys: { p256dh: 'p'.repeat(40), auth: 'a'.repeat(16) },
      });
      expect(sub.status).toBe(200);
      expect(sub.body.data.push).toMatchObject({ enabled: true, devices: 1 });
      expect(
        (
          await api('post', '/notifications/push/subscribe', 'manager').send({
            endpoint: 'http://tidak-aman.test/x',
            keys: { p256dh: 'p'.repeat(40), auth: 'a'.repeat(16) },
          })
        ).status,
      ).toBe(400);

      // SSE terbuka sebelum pengajuan dibuat.
      const { port } = (app.getHttpServer() as unknown as Server).address() as AddressInfo;
      const received = new Promise<string>((resolve, reject) => {
        const req = httpGet(
          {
            host: '127.0.0.1',
            port,
            path: '/api/v1/notifications/stream',
            headers: { Authorization: `Bearer ${tokens.manager}`, 'X-Forwarded-For': nextIp() },
          },
          (res) => {
            let buffer = '';
            res.setEncoding('utf8');
            res.on('data', (chunk: string) => {
              buffer += chunk;
              if (buffer.includes('event: notification')) {
                req.destroy();
                resolve(buffer);
              }
            });
          },
        );
        req.on('error', (error) => {
          if (!(error as NodeJS.ErrnoException).code?.includes('ECONNRESET')) reject(error);
        });
        setTimeout(() => {
          req.destroy();
          reject(new Error('SSE tidak menerima notifikasi'));
        }, 5000);
      });
      await new Promise((r) => setTimeout(r, 200));

      const outboxBefore = mail.outbox.length;
      const requestId = await submitOvertime();
      const sse = await received;
      expect(sse).toContain('APPROVAL_REQUESTED');

      const [requested] = await waitFor(async () => {
        const list = await notificationsOf('manager', 'APPROVAL_REQUESTED');
        return list.length ? list : null;
      });
      expect(requested).toMatchObject({ readAt: null });
      expect(requested!.body).toContain('Staf Notif Satu');
      expect(requested!.data).toMatchObject({ requestId, url: '/tim/persetujuan' });
      await waitFor(async () =>
        mail.outbox.slice(outboxBefore).find((m) => m.to === email('manajer')),
      );
      await waitFor(async () =>
        push.sent.find(
          (p) => p.target.endpoint.endsWith('/manager') && p.payload.tag === 'APPROVAL_REQUESTED',
        ),
      );

      const count = await api('get', '/notifications/unread-count', 'manager');
      expect(count.body.data.count).toBeGreaterThanOrEqual(1);

      const step = await stepFor('manager', requestId);
      const approved = await api('post', `/approvals/${step!.id}/approve`, 'manager').send({});
      expect(approved.body.data.outcome).toBe('APPROVED');
      const [result] = await waitFor(async () => {
        const list = await notificationsOf('staff1', 'REQUEST_APPROVED');
        return list.length ? list : null;
      });
      expect(result!.data).toMatchObject({ requestId, url: '/pengajuan/lembur' });
    });

    it('tandai dibaca, baca semua, dan notifikasi orang lain tidak bisa disentuh', async () => {
      const [first] = await notificationsOf('manager');
      expect((await api('post', `/notifications/${first!.id}/read`, 'staff1').send()).status).toBe(
        404,
      );
      const read = await api('post', `/notifications/${first!.id}/read`, 'manager').send();
      expect(read.status).toBe(200);
      const all = await api('post', '/notifications/read-all', 'manager').send();
      expect(all.status).toBe(200);
      expect((await api('get', '/notifications/unread-count', 'manager')).body.data.count).toBe(0);
      const unread = await api('get', '/notifications?unread=true', 'manager');
      expect(unread.body.data).toHaveLength(0);
      expect(unread.body.meta.unread).toBe(0);
    });

    it('preferensi email dimatikan → tidak ada email; push kedaluwarsa (410) dihapus', async () => {
      const pref = await api('put', '/notifications/preferences', 'manager').send({
        emailNotifications: false,
      });
      expect(pref.body.data.emailNotifications).toBe(false);
      await api('post', '/notifications/push/subscribe', 'manager').send({
        endpoint: `https://push.example.test/${RUN}/gone`,
        keys: { p256dh: 'q'.repeat(40), auth: 'b'.repeat(16) },
      });
      const outboxBefore = mail.outbox.length;
      const requestId = await submitOvertime();
      await waitFor(async () =>
        (await notificationsOf('manager', 'APPROVAL_REQUESTED')).find(
          (n) => n.data?.requestId === requestId,
        ),
      );
      await waitFor(async () => {
        const prefs = await api('get', '/notifications/preferences', 'manager');
        return prefs.body.data.push.devices === 1;
      });
      expect(mail.outbox.slice(outboxBefore).some((m) => m.to === email('manajer'))).toBe(false);
      await api('put', '/notifications/preferences', 'manager').send({ emailNotifications: true });
      const off = await api('post', '/notifications/push/unsubscribe', 'manager').send({
        endpoint: `https://push.example.test/${RUN}/manager`,
      });
      expect(off.body.data.push.devices).toBe(0);
    });
  });

  // ------------------------------------------------------------------ delegasi
  describe('delegasi persetujuan', () => {
    let delegationId: string;

    it('validasi pembuatan delegasi', async () => {
      const candidates = await api('get', '/approvals/delegations/candidates', 'manager');
      expect(candidates.status).toBe(200);
      const names = candidates.body.data.map((c: { id: string }) => c.id);
      expect(names).toContain(users.manager2);
      expect(names).not.toContain(users.staff1);

      expect(
        (
          await api('post', '/approvals/delegations', 'staff1').send({
            delegateId: users.manager2,
            startDate: today,
            endDate: today,
          })
        ).status,
      ).toBe(403);
      const toStaff = await api('post', '/approvals/delegations', 'manager').send({
        delegateId: users.staff2,
        startDate: today,
        endDate: today,
      });
      expect(toStaff.body.error.code).toBe('INVALID_DELEGATION_USER');
      const forOther = await api('post', '/approvals/delegations', 'manager2').send({
        delegatorId: users.manager,
        delegateId: users.manager2,
        startDate: today,
        endDate: today,
      });
      expect(forOther.status).toBe(403);
      const backwards = await api('post', '/approvals/delegations', 'manager').send({
        delegateId: users.manager2,
        startDate: today,
        endDate: addDays(today, -1),
      });
      expect(backwards.status).toBe(400);
    });

    it('penerima delegasi melihat, memutuskan atas nama, lalu delegasi dicabut', async () => {
      const created = await api('post', '/approvals/delegations', 'manager').send({
        delegateId: users.manager2,
        startDate: today,
        endDate: addDays(today, 2),
        reason: 'Cuti tahunan',
      });
      expect(created.status).toBe(201);
      expect(created.body.data).toMatchObject({
        status: 'ACTIVE',
        delegate: { id: users.manager2 },
      });
      delegationId = created.body.data.id;
      const overlap = await api('post', '/approvals/delegations', 'manager').send({
        delegateId: users.manager2,
        startDate: addDays(today, 1),
        endDate: addDays(today, 3),
      });
      expect(overlap.body.error.code).toBe('DELEGATION_OVERLAP');
      await waitFor(async () => (await notificationsOf('manager2', 'DELEGATION_ASSIGNED')).length);

      const requestId = await submitOvertime('staff2');
      await waitFor(async () =>
        (await notificationsOf('manager2', 'APPROVAL_REQUESTED')).find(
          (n) => n.data?.requestId === requestId,
        ),
      );
      const step = await stepFor('manager2', requestId);
      expect(step).toMatchObject({ onBehalfOf: 'Manajer Notif' });
      const decided = await api('post', `/approvals/${step!.id}/approve`, 'manager2').send({});
      expect(decided.body.data.outcome).toBe('APPROVED');
      const detail = await api('get', `/overtime-requests/${requestId}`, 'staff2');
      expect(detail.body.data.approvals[0]).toMatchObject({
        status: 'APPROVED',
        actedByName: 'Manajer Pengganti',
        onBehalfOfName: 'Manajer Notif',
      });

      const mine = await api('get', '/approvals/delegations', 'manager2');
      expect(mine.body.data.map((d: { id: string }) => d.id)).toContain(delegationId);
      expect((await api('get', '/approvals/delegations?scope=company', 'manager')).status).toBe(
        403,
      );
      expect(
        (await api('delete', `/approvals/delegations/${delegationId}`, 'manager2')).status,
      ).toBe(403);
      const revoked = await api('delete', `/approvals/delegations/${delegationId}`, 'manager');
      expect(revoked.body.data.status).toBe('REVOKED');

      const next = await submitOvertime('staff2');
      expect(await stepFor('manager2', next)).toBeUndefined();
      expect(await stepFor('manager', next)).toBeDefined();
    });
  });

  // ------------------------------------------------------------------ massal
  describe('aksi massal', () => {
    it('setujui banyak sekaligus dengan hasil per langkah; tolak wajib alasan', async () => {
      const a = await submitOvertime();
      const b = await submitOvertime();
      const stepA = await stepFor('manager', a);
      const stepB = await stepFor('manager', b);
      const missing = randomUUID();

      const noNote = await api('post', '/approvals/bulk', 'manager').send({
        ids: [stepA!.id],
        decision: 'REJECTED',
      });
      expect(noNote.status).toBe(400);
      expect(
        (
          await api('post', '/approvals/bulk', 'staff1').send({
            ids: [stepA!.id],
            decision: 'APPROVED',
          })
        ).status,
      ).toBe(403);

      const res = await api('post', '/approvals/bulk', 'manager').send({
        ids: [stepA!.id, stepB!.id, missing],
        decision: 'APPROVED',
      });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ succeeded: 2, failed: 1 });
      expect(res.body.data.results[2]).toMatchObject({
        id: missing,
        ok: false,
        error: { code: 'APPROVAL_NOT_FOUND' },
      });
      const again = await api('post', '/approvals/bulk', 'manager').send({
        ids: [stepA!.id],
        decision: 'REJECTED',
        note: 'Sudah diputuskan',
      });
      expect(again.body.data.results[0].error.code).toBe('ALREADY_DECIDED');
    });
  });

  // ------------------------------------------------------------------ pengingat
  describe('pengingat absen', () => {
    it('masuk sebelum shift & lupa pulang, masing-masing sekali', async () => {
      const shift = await prisma.shift.create({
        data: {
          companyId: ids.company,
          name: 'Pagi',
          code: 'P',
          startMinute: 480,
          endMinute: 1020,
        },
      });
      const schedule = await prisma.workSchedule.create({
        data: {
          companyId: ids.company,
          name: 'Setiap hari',
          days: {
            create: [0, 1, 2, 3, 4, 5, 6].map((dayIndex) => ({ dayIndex, shiftId: shift.id })),
          },
        },
      });
      await prisma.scheduleAssignment.create({
        data: {
          employeeId: ids.staff1,
          scheduleId: schedule.id,
          startDate: new Date('2024-01-01'),
          cycleAnchorDate: new Date('2024-01-01'),
        },
      });
      const day = addDays(today, 5);

      expect(await reminders.run(at(day, '07:40'), [ids.company])).toEqual({
        checkIn: 0,
        checkOut: 0,
      });
      expect(await reminders.run(at(day, '07:52'), [ids.company])).toEqual({
        checkIn: 1,
        checkOut: 0,
      });
      expect(await reminders.run(at(day, '07:57'), [ids.company])).toEqual({
        checkIn: 0,
        checkOut: 0,
      });
      const [inReminder] = await waitFor(async () => {
        const list = await notificationsOf('staff1', 'CHECK_IN_REMINDER');
        return list.length ? list : null;
      });
      expect(inReminder!.body).toContain('08:00');

      await prisma.attendance.create({
        data: {
          employeeId: ids.staff1,
          workDate: new Date(`${day}T00:00:00Z`),
          shiftId: shift.id,
          status: 'PRESENT',
          checkInAt: at(day, '07:58'),
        },
      });
      expect(await reminders.run(at(day, '17:10'), [ids.company])).toEqual({
        checkIn: 0,
        checkOut: 0,
      });
      expect(await reminders.run(at(day, '17:35'), [ids.company])).toEqual({
        checkIn: 0,
        checkOut: 1,
      });
      expect(await reminders.run(at(day, '17:45'), [ids.company])).toEqual({
        checkIn: 0,
        checkOut: 0,
      });
      await waitFor(async () => (await notificationsOf('staff1', 'CHECK_OUT_REMINDER')).length);

      // Hari libur perusahaan dilewati.
      const holiday = addDays(today, 6);
      await prisma.holiday.create({
        data: {
          companyId: ids.company,
          date: new Date(`${holiday}T00:00:00Z`),
          name: 'Libur',
          type: 'COMPANY',
        },
      });
      expect(await reminders.run(at(holiday, '07:55'), [ids.company])).toEqual({
        checkIn: 0,
        checkOut: 0,
      });
    });
  });
});
