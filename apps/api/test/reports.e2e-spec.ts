import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import { addDays, Role, zonedDate, zonedTimeToUtc } from '@hris/shared';
import ExcelJS from 'exceljs';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { FakeS3 } from './support/fake-s3.js';

/** E2E Fase 9: dasbor HR/manager/karyawan, laporan harian/rekap/disiplin/penolakan wajah, ekspor. */
const RUN = randomBytes(4).toString('hex');
const RUN_UP = RUN.toUpperCase();
const PASSWORD = `Uji-${randomBytes(6).toString('base64url')}a1A`;
const email = (name: string) => `${name}.${RUN}@e2e.hris.local`;
const TZ = 'Asia/Jakarta';
const HQ = { latitude: -6.2, longitude: 106.816666 };

let ipCounter = 1;
const nextIp = () => `10.209.${ipCounter++ & 255}.${Number.parseInt(RUN.slice(0, 2), 16)}`;

type Who = 'hr' | 'manager' | 'staff1' | 'staff2' | 'other';

interface RecapItem {
  employee: { id: string; fullName: string };
  recap: Record<string, number | null>;
}

async function waitFor<T>(fn: () => Promise<T | undefined | null | false>, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('Waktu tunggu habis');
    await new Promise((r) => setTimeout(r, 100));
  }
}

describe('Dasbor & laporan (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const s3 = new FakeS3();
  const tokens = {} as Record<Who, string>;
  const ids = {} as Record<Who | 'company' | 'department' | 'location', string>;
  const today = zonedDate(new Date(), TZ);
  const d1 = addDays(today, -3);
  const d2 = addDays(today, -2);
  const d3 = addDays(today, -1);
  const range = `from=${d1}&to=${d3}`;
  const at = (date: string, hhmm: string) =>
    zonedTimeToUtc(date, Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)), TZ);

  const api = (method: 'get' | 'post', path: string, who: Who) =>
    request(app.getHttpServer())
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${tokens[who]}`)
      .set('X-Forwarded-For', nextIp());

  const recapOf = (items: RecapItem[], who: Who) =>
    items.find((i) => i.employee.id === ids[who])?.recap;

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
      data: { name: 'PT Laporan E2E', code: `RP${RUN_UP}`, timezone: TZ },
    });
    const location = await prisma.workLocation.create({
      data: { companyId: company.id, name: 'Kantor Laporan', ...HQ, radiusM: 150, timezone: TZ },
    });
    const department = await prisma.department.create({
      data: { companyId: company.id, name: 'Operasional', code: `OPS${RUN_UP}` },
    });
    Object.assign(ids, { company: company.id, location: location.id, department: department.id });
    const employee = (no: string, name: string, extra: Record<string, unknown> = {}) =>
      prisma.employee.create({
        data: {
          companyId: company.id,
          employeeNo: `${no}${RUN_UP}`,
          fullName: name,
          joinDate: new Date('2024-01-01'),
          workLocationId: location.id,
          ...extra,
        },
      });
    const hr = await employee('H', 'HR Laporan');
    const manager = await employee('M', 'Manajer Laporan');
    const staff1 = await employee('S1', 'Staf Laporan Satu', {
      managerId: manager.id,
      departmentId: department.id,
    });
    const staff2 = await employee('S2', 'Staf Laporan Dua', {
      managerId: manager.id,
      departmentId: department.id,
    });
    const other = await employee('O', 'Staf Lain');
    Object.assign(ids, {
      hr: hr.id,
      manager: manager.id,
      staff1: staff1.id,
      staff2: staff2.id,
      other: other.id,
    });

    const shift = await prisma.shift.create({
      data: { companyId: company.id, name: 'Pagi', code: 'P', startMinute: 480, endMinute: 1020 },
    });
    const schedule = await prisma.workSchedule.create({
      data: {
        companyId: company.id,
        name: 'Setiap hari',
        days: {
          create: [0, 1, 2, 3, 4, 5, 6].map((dayIndex) => ({ dayIndex, shiftId: shift.id })),
        },
      },
    });
    for (const employeeId of [staff1.id, staff2.id, other.id]) {
      await prisma.scheduleAssignment.create({
        data: {
          employeeId,
          scheduleId: schedule.id,
          startDate: new Date('2024-01-01'),
          cycleAnchorDate: new Date('2024-01-01'),
        },
      });
    }
    const row = (
      employeeId: string,
      date: string,
      status: 'PRESENT' | 'LATE' | 'SICK' | 'ABSENT',
      late = 0,
    ) => ({
      employeeId,
      workDate: new Date(date),
      shiftId: shift.id,
      status,
      checkInAt:
        status === 'PRESENT' || status === 'LATE' ? at(date, late ? '08:20' : '07:55') : null,
      checkOutAt: status === 'PRESENT' || status === 'LATE' ? at(date, '17:05') : null,
      lateMinutes: late,
      workMinutes: status === 'PRESENT' || status === 'LATE' ? 480 : 0,
      source: status === 'PRESENT' || status === 'LATE' ? ('FACE' as const) : null,
    });
    // staff1: telat 20 m, hadir, (tanpa catatan = alpa). staff2: hadir, sakit, alpa. other: hadir 3x.
    await prisma.attendance.createMany({
      data: [
        row(staff1.id, d1, 'LATE', 20),
        row(staff1.id, d2, 'PRESENT'),
        row(staff2.id, d1, 'PRESENT'),
        row(staff2.id, d2, 'SICK'),
        row(staff2.id, d3, 'ABSENT'),
        row(other.id, d1, 'PRESENT'),
        row(other.id, d2, 'PRESENT'),
        row(other.id, d3, 'PRESENT'),
      ],
    });
    await prisma.overtimeRequest.create({
      data: {
        employeeId: staff1.id,
        workDate: new Date(d2),
        startAt: at(d2, '17:00'),
        endAt: at(d2, '18:30'),
        minutes: 90,
        verifiedMinutes: 60,
        reason: 'Uji laporan',
        status: 'APPROVED',
      },
    });
    const log = (data: Record<string, unknown>) =>
      prisma.attendanceLog.create({
        data: {
          type: 'IN',
          method: 'FACE',
          workLocationId: location.id,
          occurredAt: at(d1, '08:00'),
          result: 'REJECTED',
          ...data,
        },
      });
    await log({ employeeId: staff1.id, rejectReason: 'FACE_MISMATCH', faceScore: 0.31 });
    await log({ employeeId: staff2.id, rejectReason: 'LIVENESS_FAILED', livenessScore: 0.2 });
    await log({ employeeId: staff1.id, result: 'ACCEPTED', occurredAt: at(d1, '08:20') });
    await log({ employeeId: null, method: 'KIOSK', rejectReason: 'SPOOF_SUSPECTED' });
    await log({ employeeId: staff1.id, rejectReason: 'OUTSIDE_GEOFENCE' });
    // Check-in hari ini dengan GPS untuk peta dasbor.
    await log({
      employeeId: other.id,
      result: 'ACCEPTED',
      occurredAt: new Date(),
      latitude: HQ.latitude,
      longitude: HQ.longitude,
      accuracyM: 12,
    });

    const accounts: [Who, string, Role, string][] = [
      ['hr', 'hr', Role.HR_ADMIN, hr.id],
      ['manager', 'manajer', Role.MANAGER, manager.id],
      ['staff1', 'staf1', Role.EMPLOYEE, staff1.id],
      ['staff2', 'staf2', Role.EMPLOYEE, staff2.id],
      ['other', 'lain', Role.EMPLOYEE, other.id],
    ];
    for (const [who, name, role, employeeId] of accounts) {
      await prisma.user.create({
        data: { email: email(name), passwordHash, roleId: roles.get(role)!, employeeId },
      });
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', nextIp())
        .send({ identifier: email(name), password: PASSWORD });
      expect(res.status).toBe(200);
      tokens[who] = res.body.data.accessToken as string;
    }
  });

  afterAll(async () => {
    if (prisma) {
      const employees = { employee: { companyId: ids.company } };
      await prisma.attendanceLog.deleteMany({
        where: { OR: [employees, { workLocationId: ids.location }] },
      });
      await prisma.scheduleAssignment.deleteMany({ where: employees });
      await prisma.workScheduleDay.deleteMany({ where: { schedule: { companyId: ids.company } } });
      await prisma.workSchedule.deleteMany({ where: { companyId: ids.company } });
      await prisma.user.deleteMany({ where: { email: { endsWith: `.${RUN}@e2e.hris.local` } } });
      await prisma.company.deleteMany({ where: { id: ids.company } });
    }
    await app?.close();
    await s3.stop();
  });

  describe('hak akses', () => {
    it('karyawan tidak bisa membuka laporan & dasbor HR; manager tidak bisa dasbor HR', async () => {
      expect((await api('get', `/reports/monthly?${range}`, 'staff1')).status).toBe(403);
      expect((await api('get', '/dashboard/hr', 'staff1')).status).toBe(403);
      expect((await api('get', '/dashboard/team', 'staff1')).status).toBe(403);
      expect((await api('get', '/dashboard/hr', 'manager')).status).toBe(403);
      expect(
        (await api('get', '/reports/monthly?from=2025-01-01&to=2025-06-30', 'hr')).status,
      ).toBe(400);
      expect((await api('get', `/reports/monthly?from=${d3}&to=${d1}`, 'hr')).status).toBe(400);
    });
  });

  describe('rekap kehadiran', () => {
    it('HR: rekap per karyawan + total, dengan filter departemen', async () => {
      const res = await api('get', `/reports/monthly?${range}&companyId=${ids.company}`, 'hr');
      expect(res.status).toBe(200);
      const items = res.body.data as RecapItem[];
      expect(items).toHaveLength(5);
      expect(recapOf(items, 'staff1')).toMatchObject({
        workingDays: 3,
        present: 2,
        late: 1,
        lateMinutes: 20,
        absent: 1,
        absentUnrecorded: 1,
        workMinutes: 960,
        overtimeMinutes: 90,
        overtimeVerifiedMinutes: 60,
      });
      expect(recapOf(items, 'staff2')).toMatchObject({
        present: 1,
        sick: 1,
        absent: 1,
        attendanceRate: 50,
      });
      expect(recapOf(items, 'other')).toMatchObject({ present: 3, attendanceRate: 100 });
      expect(recapOf(items, 'hr')).toMatchObject({
        workingDays: 0,
        absent: 0,
        attendanceRate: null,
      });
      expect(res.body.meta).toMatchObject({ from: d1, to: d3, total: 5 });
      expect(res.body.meta.totals).toMatchObject({ present: 6, late: 1, absent: 2, sick: 1 });

      const dept = await api(
        'get',
        `/reports/monthly?${range}&departmentId=${ids.department}`,
        'hr',
      );
      expect((dept.body.data as RecapItem[]).map((i) => i.employee.id).sort()).toEqual(
        [ids.staff1, ids.staff2].sort(),
      );
    });

    it('manager hanya melihat timnya', async () => {
      const res = await api('get', `/reports/monthly?${range}`, 'manager');
      expect(res.status).toBe(200);
      expect((res.body.data as RecapItem[]).map((i) => i.employee.id).sort()).toEqual(
        [ids.manager, ids.staff1, ids.staff2].sort(),
      );
      const forced = await api(
        'get',
        `/reports/monthly?${range}&employeeId=${ids.other}`,
        'manager',
      );
      expect(forced.body.data).toHaveLength(0);
    });
  });

  describe('laporan harian', () => {
    it('status per karyawan, ringkasan & filter status', async () => {
      const res = await api('get', `/reports/daily?date=${d1}&companyId=${ids.company}`, 'hr');
      expect(res.status).toBe(200);
      expect(res.body.meta.summary).toMatchObject({ employees: 5, present: 3, late: 1, off: 2 });
      const late = await api(
        'get',
        `/reports/daily?date=${d1}&status=late&companyId=${ids.company}`,
        'hr',
      );
      expect(late.body.data).toHaveLength(1);
      expect(late.body.data[0]).toMatchObject({
        state: 'LATE',
        lateMinutes: 20,
        stateLabel: 'Terlambat',
      });
      expect(late.body.data[0].employee.department).toBe('Operasional');
      const d3res = await api('get', `/reports/daily?date=${d3}&status=absent`, 'manager');
      expect(
        (d3res.body.data as { employee: { id: string } }[]).map((r) => r.employee.id).sort(),
      ).toEqual([ids.staff1, ids.staff2].sort());
    });
  });

  describe('keterlambatan & ketidakhadiran', () => {
    it('diurutkan, hanya yang bermasalah, dengan rincian per karyawan', async () => {
      const res = await api('get', `/reports/discipline?${range}&companyId=${ids.company}`, 'hr');
      expect(res.status).toBe(200);
      const items = res.body.data as (RecapItem & { averageLateMinutes: number })[];
      expect(items.map((i) => i.employee.id)).toEqual([ids.staff1, ids.staff2]);
      expect(items[0]!.averageLateMinutes).toBe(20);
      const byAbsent = await api(
        'get',
        `/reports/discipline?${range}&sort=absent&companyId=${ids.company}`,
        'hr',
      );
      expect(byAbsent.body.data[0].employee.id).toBe(ids.staff1);

      const detail = await api('get', `/reports/discipline/${ids.staff1}?${range}`, 'manager');
      expect(detail.status).toBe(200);
      expect(
        detail.body.data.items.map((i: { date: string; state: string }) => [i.date, i.state]),
      ).toEqual([
        [d1, 'LATE'],
        [d3, 'ABSENT'],
      ]);
      expect(
        (await api('get', `/reports/discipline/${ids.other}?${range}`, 'manager')).status,
      ).toBe(403);
    });
  });

  describe('penolakan wajah', () => {
    it('HR melihat semua (termasuk wajah tak dikenal) + FRR; manager hanya timnya', async () => {
      const res = await api(
        'get',
        `/reports/face-rejections?${range}&companyId=${ids.company}`,
        'hr',
      );
      expect(res.status).toBe(200);
      expect(res.body.meta.summary).toMatchObject({
        rejected: 3,
        spoofSuspected: 2,
        faceAttempts: 3,
        falseRejects: 1,
        frr: 33.33,
      });
      expect(res.body.data.some((l: { employee: unknown }) => l.employee === null)).toBe(true);
      const perDay = res.body.meta.summary.perDay as { date: string; count: number }[];
      expect(perDay).toHaveLength(3);
      expect(perDay.find((p) => p.date === d1)?.count).toBe(3);

      const team = await api('get', `/reports/face-rejections?${range}`, 'manager');
      expect(team.body.meta.summary.rejected).toBe(2);
      const spoof = await api(
        'get',
        `/reports/face-rejections?${range}&reason=LIVENESS_FAILED&companyId=${ids.company}`,
        'hr',
      );
      expect(spoof.body.data).toHaveLength(1);
    });
  });

  describe('dasbor', () => {
    it('HR: ringkasan hari ini, tren 30 hari, departemen & peta', async () => {
      const res = await api('get', `/dashboard/hr?companyId=${ids.company}`, 'hr');
      expect(res.status).toBe(200);
      const data = res.body.data;
      expect(data.summary.employees).toBe(5);
      expect(data.trend).toHaveLength(30);
      expect(data.trend.find((t: { date: string }) => t.date === d1)).toMatchObject({
        present: 3,
        late: 1,
      });
      expect(data.departments.map((d: { name: string }) => d.name)).toContain('Operasional');
      expect(data.map.locations).toHaveLength(1);
      expect(data.map.points).toHaveLength(1);
      expect(data.map.points[0]).toMatchObject({ latitude: HQ.latitude, result: 'ACCEPTED' });
      expect(data.pending).toHaveProperty('approvals');
    });

    it('manager: status anggota tim hari ini', async () => {
      const res = await api('get', '/dashboard/team', 'manager');
      expect(res.status).toBe(200);
      expect(res.body.data.team).toHaveLength(3);
      expect(res.body.data.map).toBeNull();
      expect(res.body.data.trend.find((t: { date: string }) => t.date === d3)).toMatchObject({
        absent: 1,
      });
    });

    it('karyawan: ringkasan bulan ini', async () => {
      const res = await api('get', '/dashboard/me', 'staff1');
      expect(res.status).toBe(200);
      expect(res.body.data.today).toBe(today);
      expect(res.body.data.month.recap).toHaveProperty('present');
      expect(res.body.data.pendingRequests.total).toBe(0);
    });
  });

  describe('ekspor', () => {
    it('Excel & PDF lewat job background; hanya pemilik yang bisa mengunduh', async () => {
      const bad = await api('post', '/reports/export', 'hr').send({
        type: 'MONTHLY',
        format: 'XLSX',
        filters: { from: d3, to: d1 },
      });
      expect(bad.status).toBe(400);

      const start = await api('post', '/reports/export', 'hr').send({
        type: 'MONTHLY',
        format: 'XLSX',
        filters: { from: d1, to: d3, companyId: ids.company, departmentId: ids.department },
      });
      expect(start.status).toBe(201);
      const jobId = start.body.data.jobId as string;
      const done = await waitFor(async () => {
        const status = await api('get', `/reports/export/${jobId}`, 'hr');
        expect(status.status).toBe(200);
        if (status.body.data.state === 'failed') throw new Error(status.body.data.error);
        return status.body.data.state === 'completed' ? status.body.data : null;
      });
      expect(done).toMatchObject({ type: 'MONTHLY', format: 'XLSX', rows: 2 });
      expect(done.fileName).toMatch(/^rekap-kehadiran-.*\.xlsx$/);
      const file = await fetch(done.downloadUrl as string);
      expect(file.status).toBe(200);
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(await file.arrayBuffer());
      const sheet = workbook.worksheets[0]!;
      expect(sheet.getCell(2, 1).value).toBe('PT Laporan E2E');
      const names = sheet.getColumn(3).values.filter((v) => typeof v === 'string');
      expect(names).toEqual(
        expect.arrayContaining(['Staf Laporan Satu', 'Staf Laporan Dua', 'Total']),
      );
      expect(names).not.toContain('Staf Lain');

      expect((await api('get', `/reports/export/${jobId}`, 'manager')).status).toBe(404);

      const pdf = await api('post', '/reports/export', 'manager').send({
        type: 'DISCIPLINE',
        format: 'PDF',
        filters: { from: d1, to: d3 },
      });
      expect(pdf.status).toBe(201);
      const pdfDone = await waitFor(async () => {
        const status = await api('get', `/reports/export/${pdf.body.data.jobId}`, 'manager');
        if (status.body.data.state === 'failed') throw new Error(status.body.data.error);
        return status.body.data.state === 'completed' ? status.body.data : null;
      });
      const pdfFile = Buffer.from(await (await fetch(pdfDone.downloadUrl as string)).arrayBuffer());
      expect(pdfFile.subarray(0, 5).toString()).toBe('%PDF-');
    });
  });
});
