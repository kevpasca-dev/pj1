import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import { addDays, Role, startOfIsoWeek, zonedDate, zonedTimeToUtc } from '@hris/shared';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import type { LeaveMaintenanceService } from '../src/requests/leave-jobs.service.js';
import { FakeS3 } from './support/fake-s3.js';

/**
 * E2E Fase 7: jenis cuti, saldo & penyesuaian, pengajuan cuti (hari efektif, saldo, irisan,
 * lampiran), persetujuan bertingkat, pembatalan, integrasi absensi, lembur, koreksi.
 */
const RUN = randomBytes(4).toString('hex');
const RUN_UP = RUN.toUpperCase();
const PASSWORD = `Uji-${randomBytes(6).toString('base64url')}a1A`;
const email = (name: string) => `${name}.${RUN}@e2e.hris.local`;
const TZ = 'Asia/Jakarta';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');

let ipCounter = 1;
const nextIp = () => `10.207.${ipCounter++ & 255}.${Number.parseInt(RUN.slice(0, 2), 16)}`;

type Who = 'hr' | 'manager' | 'staff1' | 'staff2' | 'staff3' | 'otherHr';

describe('Cuti, lembur & koreksi (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let http: () => ReturnType<typeof request>;
  const s3 = new FakeS3();
  const tokens = {} as Record<Who, string>;
  const ids = {} as Record<
    | 'company'
    | 'otherCompany'
    | 'manager'
    | 'staff1'
    | 'staff2'
    | 'staff3'
    | 'annual'
    | 'sick'
    | 'permit',
    string
  >;
  const today = zonedDate(new Date(), TZ);
  const year = Number(today.slice(0, 4));
  // Senin 2 minggu lalu (Senin–Rabu tidak melewati pergantian tahun).
  let base = addDays(startOfIsoWeek(today), -14);
  if (base.slice(0, 4) !== addDays(base, 3).slice(0, 4)) base = addDays(base, -7);
  const baseYear = Number(base.slice(0, 4));
  const at = (date: string, hhmm: string) =>
    zonedTimeToUtc(date, Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)), TZ);

  const api = (method: 'get' | 'post' | 'patch' | 'delete', path: string, who: Who) =>
    http()
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${tokens[who]}`)
      .set('X-Forwarded-For', nextIp());

  function submitLeave(
    who: Who,
    fields: Record<string, string>,
    file?: { buffer: Buffer; contentType: string },
  ) {
    let req = api('post', '/leave-requests', who);
    for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
    if (file) {
      req = req.attach('attachment', file.buffer, {
        filename: 'lampiran.pdf',
        contentType: file.contentType,
      });
    }
    return req;
  }

  async function pendingFor(who: Who) {
    const res = await api('get', '/approvals/pending', who);
    expect(res.status).toBe(200);
    return res.body.data as {
      id: string;
      requestId: string;
      requestType: string;
      stepOrder: number;
      totalSteps: number;
      title: string;
    }[];
  }

  async function stepFor(who: Who, requestId: string) {
    const step = (await pendingFor(who)).find((p) => p.requestId === requestId);
    expect(step).toBeDefined();
    return step!;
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
      data: { name: 'PT Cuti E2E', code: `LV${RUN_UP}`, timezone: TZ },
    });
    const other = await prisma.company.create({
      data: { name: 'PT Cuti Lain', code: `LX${RUN_UP}`, timezone: TZ },
    });
    Object.assign(ids, { company: company.id, otherCompany: other.id });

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
    const hr = await employee('H', 'HR Cuti');
    const manager = await employee('M', 'Manajer Cuti');
    const staff1 = await employee('S1', 'Staf Cuti Satu', { managerId: manager.id });
    const staff2 = await employee('S2', 'Staf Cuti Dua', { managerId: manager.id });
    const staff3 = await employee('S3', 'Staf Tanpa Atasan');
    const otherHr = await prisma.employee.create({
      data: {
        companyId: other.id,
        employeeNo: `X${RUN_UP}`,
        fullName: 'HR Lain',
        joinDate: new Date('2024-01-01'),
      },
    });
    Object.assign(ids, {
      manager: manager.id,
      staff1: staff1.id,
      staff2: staff2.id,
      staff3: staff3.id,
    });

    const user = (name: string, role: Role, employeeId: string) =>
      prisma.user.create({
        data: { email: email(name), passwordHash, roleId: roles.get(role)!, employeeId },
      });
    await user('hr', Role.HR_ADMIN, hr.id);
    await user('manajer', Role.MANAGER, manager.id);
    await user('staf1', Role.EMPLOYEE, staff1.id);
    await user('staf2', Role.EMPLOYEE, staff2.id);
    await user('staf3', Role.EMPLOYEE, staff3.id);
    await user('hr-lain', Role.HR_ADMIN, otherHr.id);
    const names: [Who, string][] = [
      ['hr', 'hr'],
      ['manager', 'manajer'],
      ['staff1', 'staf1'],
      ['staff2', 'staf2'],
      ['staff3', 'staf3'],
      ['otherHr', 'hr-lain'],
    ];
    for (const [who, name] of names) tokens[who] = await tokenFor(email(name));

    // Alur: cuti & koreksi = atasan → HR; lembur = atasan.
    const hrRole = roles.get(Role.HR_ADMIN)!;
    const flows = [
      { requestType: 'LEAVE' as const, steps: ['DIRECT_MANAGER', 'HR'] },
      { requestType: 'OVERTIME' as const, steps: ['DIRECT_MANAGER'] },
      { requestType: 'ATTENDANCE_CORRECTION' as const, steps: ['DIRECT_MANAGER', 'HR'] },
    ];
    for (const flow of flows) {
      await prisma.approvalFlow.create({
        data: {
          companyId: company.id,
          requestType: flow.requestType,
          name: flow.requestType,
          steps: {
            create: flow.steps.map((step, i) => ({
              stepOrder: i + 1,
              approverType: step === 'HR' ? ('ROLE' as const) : ('DIRECT_MANAGER' as const),
              roleId: step === 'HR' ? hrRole : null,
            })),
          },
        },
      });
    }
    // Selasa minggu acuan = libur perusahaan.
    await prisma.holiday.create({
      data: {
        companyId: company.id,
        date: new Date(`${addDays(base, 1)}T00:00:00Z`),
        name: 'Libur Uji',
        type: 'COMPANY',
      },
    });
  });

  afterAll(async () => {
    if (prisma) {
      const employees = { employee: { companyId: ids.company } };
      await prisma.leaveRequest.deleteMany({ where: employees });
      await prisma.user.deleteMany({ where: { email: { endsWith: `.${RUN}@e2e.hris.local` } } });
      await prisma.company.deleteMany({ where: { id: { in: [ids.company, ids.otherCompany] } } });
    }
    await app?.close();
    await s3.stop();
  });

  // ------------------------------------------------------------------ jenis cuti
  describe('jenis cuti', () => {
    it('HR membuat jenis cuti; karyawan hanya membaca; kode unik', async () => {
      const make = (body: Record<string, unknown>) => api('post', '/leave-types', 'hr').send(body);
      const annual = await make({
        code: 'tahunan',
        name: 'Cuti Tahunan',
        annualQuota: 12,
        carryOverMax: 6,
      });
      expect(annual.status).toBe(201);
      expect(annual.body.data).toMatchObject({ code: 'TAHUNAN', annualQuota: 12, carryOverMax: 6 });
      const sick = await make({
        code: 'SAKIT',
        name: 'Sakit',
        attendanceStatus: 'SICK',
        requiresAttachment: true,
      });
      expect(sick.status).toBe(201);
      expect(sick.body.data.annualQuota).toBeNull();
      const permit = await make({
        code: 'IZIN',
        name: 'Izin',
        attendanceStatus: 'PERMIT',
        isPaid: false,
      });
      Object.assign(ids, {
        annual: annual.body.data.id,
        sick: sick.body.data.id,
        permit: permit.body.data.id,
      });

      expect((await make({ code: 'TAHUNAN', name: 'Dobel' })).status).toBe(409);
      // Akrual/carry-over tanpa kuota ditolak.
      expect((await make({ code: 'X1', name: 'Salah', accrueMonthly: true })).status).toBe(400);
      expect(
        (await api('post', '/leave-types', 'staff1').send({ code: 'X2', name: 'Tidak boleh' }))
          .status,
      ).toBe(403);

      const temp = await make({ code: 'TEMP', name: 'Sementara', annualQuota: 3 });
      const patched = await api('patch', `/leave-types/${temp.body.data.id}`, 'hr').send({
        annualQuota: null,
      });
      expect(patched.status).toBe(200);
      expect(patched.body.data).toMatchObject({ annualQuota: null, carryOverMax: 0 });
      expect((await api('delete', `/leave-types/${temp.body.data.id}`, 'hr')).status).toBe(200);

      const list = await api('get', '/leave-types', 'staff1');
      expect(list.status).toBe(200);
      expect(list.body.data.map((t: { code: string }) => t.code)).toEqual([
        'TAHUNAN',
        'IZIN',
        'SAKIT',
      ]);
      // Perusahaan lain tidak melihat/ubah.
      expect(
        (
          await api('patch', `/leave-types/${ids.annual}`, 'otherHr').send({
            name: 'Bukan milikmu',
          })
        ).status,
      ).toBe(404);
    });
  });

  // ------------------------------------------------------------------ saldo & pengajuan
  describe('saldo & pengajuan cuti', () => {
    it('saldo saya dibuat otomatis: hak penuh 12 hari', async () => {
      const res = await api('get', `/leave-balances/me?year=${baseYear}`, 'staff1');
      expect(res.status).toBe(200);
      const annual = res.body.data.items.find(
        (i: { leaveType: { code: string } }) => i.leaveType.code === 'TAHUNAN',
      );
      expect(annual).toMatchObject({
        limited: true,
        entitled: 12,
        used: 0,
        pending: 0,
        available: 12,
      });
      const sick = res.body.data.items.find(
        (i: { leaveType: { code: string } }) => i.leaveType.code === 'SAKIT',
      );
      expect(sick).toMatchObject({ limited: false, available: null });
    });

    it('pratinjau: akhir pekan & hari libur tidak dihitung', async () => {
      const res = await api(
        'get',
        `/leave-requests/preview?leaveTypeId=${ids.annual}&startDate=${base}&endDate=${addDays(base, 6)}`,
        'staff1',
      );
      expect(res.status).toBe(200);
      // Senin–Minggu: Selasa libur, Sabtu–Minggu akhir pekan → 4 hari.
      expect(res.body.data).toMatchObject({ totalDays: 4, available: 12, sufficient: true });
      expect(res.body.data.skipped.map((s: { reason: string }) => s.reason)).toEqual([
        'HOLIDAY',
        'WEEKEND',
        'WEEKEND',
      ]);
    });

    let leaveId: string;
    it('mengajukan cuti tahunan Senin–Rabu = 2 hari; irisan ditolak', async () => {
      const res = await submitLeave('staff1', {
        leaveTypeId: ids.annual,
        startDate: base,
        endDate: addDays(base, 2),
        reason: 'Urusan keluarga',
      });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({
        status: 'PENDING',
        totalDays: 2,
        hasAttachment: false,
        attachmentUrl: null,
      });
      expect(res.body.data.approvals).toMatchObject([
        {
          stepOrder: 1,
          approverType: 'DIRECT_MANAGER',
          approverName: 'Manajer Cuti',
          status: 'PENDING',
        },
        { stepOrder: 2, approverType: 'ROLE', status: 'PENDING' },
      ]);
      leaveId = res.body.data.id;

      const overlap = await submitLeave('staff1', {
        leaveTypeId: ids.permit,
        startDate: addDays(base, 2),
        endDate: addDays(base, 2),
        reason: 'Bentrok',
      });
      expect(overlap.status).toBe(409);
      expect(overlap.body.error.code).toBe('LEAVE_OVERLAP');

      const balance = await api('get', `/leave-balances/me?year=${baseYear}`, 'staff1');
      const annual = balance.body.data.items.find(
        (i: { leaveType: { code: string } }) => i.leaveType.code === 'TAHUNAN',
      );
      expect(annual).toMatchObject({ pending: 2, available: 10 });
    });

    it('validasi: hari libur saja, lampiran wajib/tidak valid, tanggal terlalu lampau', async () => {
      const holidayOnly = await submitLeave('staff2', {
        leaveTypeId: ids.annual,
        startDate: addDays(base, 1),
        endDate: addDays(base, 1),
        reason: 'Libur',
      });
      expect(holidayOnly.body.error.code).toBe('NO_WORKING_DAYS');
      const sickFields = {
        leaveTypeId: ids.sick,
        startDate: addDays(base, 7),
        endDate: addDays(base, 7),
        reason: 'Demam',
      };
      expect((await submitLeave('staff2', sickFields)).body.error.code).toBe('ATTACHMENT_REQUIRED');
      const fake = await submitLeave('staff2', sickFields, {
        buffer: Buffer.from('bukan pdf'),
        contentType: 'application/pdf',
      });
      expect(fake.status).toBe(400);
      expect(fake.body.error.code).toBe('INVALID_ATTACHMENT');
      const old = await submitLeave('staff2', {
        leaveTypeId: ids.permit,
        startDate: addDays(today, -40),
        endDate: addDays(today, -40),
        reason: 'Lama',
      });
      expect(old.body.error.code).toBe('BACKDATE_LIMIT');
    });

    it('HR menyesuaikan saldo (tercatat); saldo tidak cukup ditolak', async () => {
      const adjust = await api('post', '/leave-balances/adjust', 'hr').send({
        employeeId: ids.staff2,
        leaveTypeId: ids.annual,
        year: baseYear,
        delta: -11,
        note: 'Cuti bersama tahun lalu',
      });
      expect(adjust.status).toBe(201);
      const annual = adjust.body.data.items.find(
        (i: { leaveType: { code: string } }) => i.leaveType.code === 'TAHUNAN',
      );
      expect(annual).toMatchObject({ adjustment: -11, available: 1 });
      expect(
        (
          await api('post', '/leave-balances/adjust', 'manager').send({
            employeeId: ids.staff2,
            leaveTypeId: ids.annual,
            year: baseYear,
            delta: 1,
            note: 'Tidak boleh',
          })
        ).status,
      ).toBe(403);
      const history = await api('get', `/leave-balances/${annual.balanceId}/adjustments`, 'hr');
      expect(history.body.data).toMatchObject([
        { delta: -11, note: 'Cuti bersama tahun lalu', createdByName: 'HR Cuti' },
      ]);

      const insufficient = await submitLeave('staff2', {
        leaveTypeId: ids.annual,
        startDate: base,
        endDate: addDays(base, 2),
        reason: 'Liburan',
      });
      expect(insufficient.status).toBe(400);
      expect(insufficient.body.error.code).toBe('INSUFFICIENT_BALANCE');
    });

    it('persetujuan bertingkat: atasan dulu, lalu HR; absensi ditandai CUTI', async () => {
      // HR belum mendapat giliran.
      expect((await pendingFor('hr')).some((p) => p.requestId === leaveId)).toBe(false);
      const managerStep = await stepFor('manager', leaveId);
      expect(managerStep).toMatchObject({ requestType: 'LEAVE', stepOrder: 1, totalSteps: 2 });
      expect(
        (await api('get', '/approvals/pending/count', 'manager')).body.data.count,
      ).toBeGreaterThan(0);

      const hrStepId = (
        await prisma.approval.findFirstOrThrow({ where: { requestId: leaveId, stepOrder: 2 } })
      ).id;
      const early = await api('post', `/approvals/${hrStepId}/approve`, 'hr').send({});
      expect(early.status).toBe(409);
      expect(early.body.error.code).toBe('NOT_YOUR_TURN');
      expect(
        (await api('post', `/approvals/${managerStep.id}/approve`, 'otherHr').send({})).status,
      ).toBe(404);

      const first = await api('post', `/approvals/${managerStep.id}/approve`, 'manager').send({
        note: 'OK',
      });
      expect(first.status).toBe(200);
      expect(first.body.data.outcome).toBe('STEP_APPROVED');
      expect(
        (await api('post', `/approvals/${managerStep.id}/approve`, 'manager').send({})).body.error
          .code,
      ).toBe('ALREADY_DECIDED');

      const hrStep = await stepFor('hr', leaveId);
      const final = await api('post', `/approvals/${hrStep.id}/approve`, 'hr').send({});
      expect(final.body.data.outcome).toBe('APPROVED');

      const detail = await api('get', `/leave-requests/${leaveId}`, 'staff1');
      expect(detail.body.data.status).toBe('APPROVED');
      expect(detail.body.data.approvals.map((a: { status: string }) => a.status)).toEqual([
        'APPROVED',
        'APPROVED',
      ]);
      expect(detail.body.data.approvals[0]).toMatchObject({
        note: 'OK',
        actedByName: 'Manajer Cuti',
      });

      const attendances = await prisma.attendance.findMany({
        where: { employeeId: ids.staff1, leaveRequestId: leaveId },
        orderBy: { workDate: 'asc' },
      });
      expect(attendances.map((a) => [a.workDate.toISOString().slice(0, 10), a.status])).toEqual([
        [base, 'LEAVE'],
        [addDays(base, 2), 'LEAVE'],
      ]);
      const balance = await api('get', `/leave-balances/me?year=${baseYear}`, 'staff1');
      const annual = balance.body.data.items.find(
        (i: { leaveType: { code: string } }) => i.leaveType.code === 'TAHUNAN',
      );
      expect(annual).toMatchObject({ used: 2, pending: 0, available: 10 });
    });

    it('cuti yang sudah berjalan hanya dibatalkan HR; saldo & absensi dikembalikan', async () => {
      const own = await api('post', `/leave-requests/${leaveId}/cancel`, 'staff1').send({
        reason: 'Batal',
      });
      expect(own.status).toBe(409);
      expect(own.body.error.code).toBe('LEAVE_ALREADY_STARTED');
      const res = await api('post', `/leave-requests/${leaveId}/cancel`, 'hr').send({
        reason: 'Salah input',
      });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ status: 'CANCELLED', cancelReason: 'Salah input' });
      const rows = await prisma.attendance.findMany({
        where: {
          employeeId: ids.staff1,
          workDate: {
            in: [new Date(`${base}T00:00:00Z`), new Date(`${addDays(base, 2)}T00:00:00Z`)],
          },
        },
      });
      expect(rows.map((r) => [r.status, r.leaveRequestId])).toEqual([
        ['ABSENT', null],
        ['ABSENT', null],
      ]);
      const balance = await api('get', `/leave-balances/me?year=${baseYear}`, 'staff1');
      const annual = balance.body.data.items.find(
        (i: { leaveType: { code: string } }) => i.leaveType.code === 'TAHUNAN',
      );
      expect(annual).toMatchObject({ used: 0, available: 12 });
    });

    it('sakit dengan lampiran PDF; atasan menolak (alasan wajib)', async () => {
      const res = await submitLeave(
        'staff2',
        {
          leaveTypeId: ids.sick,
          startDate: addDays(base, 7),
          endDate: addDays(base, 7),
          reason: 'Demam',
        },
        { buffer: PDF, contentType: 'application/pdf' },
      );
      expect(res.status).toBe(201);
      expect(res.body.data.hasAttachment).toBe(true);
      expect(res.body.data.attachmentUrl).toContain('/requests/');
      const step = await stepFor('manager', res.body.data.id);
      expect((await api('post', `/approvals/${step.id}/reject`, 'manager').send({})).status).toBe(
        400,
      );
      const rejected = await api('post', `/approvals/${step.id}/reject`, 'manager').send({
        note: 'Surat tidak jelas',
      });
      expect(rejected.body.data.outcome).toBe('REJECTED');
      const detail = await api('get', `/leave-requests/${res.body.data.id}`, 'staff2');
      expect(detail.body.data.status).toBe('REJECTED');
      expect(detail.body.data.approvals.map((a: { status: string }) => a.status)).toEqual([
        'REJECTED',
        'CANCELLED',
      ]);
    });

    it('tanpa atasan → langsung ke HR; pemohon membatalkan pengajuan yang menunggu', async () => {
      const res = await submitLeave('staff3', {
        leaveTypeId: ids.permit,
        startDate: addDays(base, 8),
        endDate: addDays(base, 8),
        reason: 'Mengurus dokumen',
      });
      expect(res.status).toBe(201);
      expect(res.body.data.approvals).toMatchObject([{ stepOrder: 1, approverType: 'ROLE' }]);
      expect((await stepFor('hr', res.body.data.id)).totalSteps).toBe(1);
      const cancel = await api('post', `/leave-requests/${res.body.data.id}/cancel`, 'staff3').send(
        {
          reason: 'Tidak jadi',
        },
      );
      expect(cancel.body.data.status).toBe('CANCELLED');
      expect((await pendingFor('hr')).some((p) => p.requestId === res.body.data.id)).toBe(false);
    });

    it('daftar: milik sendiri, cakupan atasan/HR; karyawan lain ditolak', async () => {
      const mine = await api('get', '/leave-requests/me', 'staff1');
      expect(mine.status).toBe(200);
      expect(mine.body.data.length).toBe(1);
      expect(mine.body.data[0].approvals).toHaveLength(2);
      const team = await api('get', '/leave-requests', 'manager');
      const names = new Set(
        team.body.data.map((r: { employee: { fullName: string } }) => r.employee.fullName),
      );
      expect(names.has('Staf Tanpa Atasan')).toBe(false);
      expect(names.has('Staf Cuti Satu')).toBe(true);
      const all = await api('get', '/leave-requests?status=CANCELLED', 'hr');
      expect(all.body.meta.total).toBe(2);
      expect((await api('get', `/leave-requests/${leaveId}`, 'staff2')).status).toBe(403);
      expect((await api('get', `/leave-requests/${leaveId}`, 'otherHr')).status).toBe(404);
    });

    it('HR: daftar saldo, generate tahunan, job bulanan', async () => {
      const list = await api('get', `/leave-balances?year=${baseYear}&search=Staf Cuti Dua`, 'hr');
      expect(list.status).toBe(200);
      expect(list.body.data).toHaveLength(1);
      expect(list.body.data[0].balances).toMatchObject([
        { leaveType: { code: 'TAHUNAN' }, adjustment: -11 },
      ]);
      const generate = await api('post', '/leave-balances/generate', 'hr').send({ year: year + 1 });
      expect(generate.status).toBe(200);
      expect(generate.body.data).toMatchObject({ year: year + 1, employees: 5, created: 5 });
      const jobs = app.get<LeaveMaintenanceService>(
        (await import('../src/requests/leave-jobs.service.js')).LeaveMaintenanceService,
      );
      const results = await jobs.syncAll(new Date(), [ids.company]);
      expect(results).toMatchObject([{ companyId: ids.company, year }]);
    });
  });

  // ------------------------------------------------------------------ lembur
  describe('lembur', () => {
    const day = () => addDays(base, 3); // Kamis minggu acuan (lampau)
    let overtimeId: string;

    it('mengajukan lembur; dicocokkan dengan jam absen aktual', async () => {
      await prisma.attendance.create({
        data: {
          employeeId: ids.staff1,
          workDate: new Date(`${day()}T00:00:00Z`),
          status: 'PRESENT',
          checkInAt: at(day(), '08:00'),
          checkOutAt: at(day(), '20:00'),
          source: 'FACE',
        },
      });
      const res = await api('post', '/overtime-requests', 'staff1').send({
        workDate: day(),
        startTime: '17:00',
        endTime: '21:00',
        reason: 'Tutup buku',
      });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({
        status: 'PENDING',
        minutes: 240,
        startTime: '17:00',
        endTime: '21:00',
        verifiedMinutes: 180,
      });
      overtimeId = res.body.data.id;

      const overlap = await api('post', '/overtime-requests', 'staff1').send({
        workDate: day(),
        startTime: '20:00',
        endTime: '22:00',
        reason: 'Dobel',
      });
      expect(overlap.body.error.code).toBe('OVERTIME_OVERLAP');
      const tooLong = await api('post', '/overtime-requests', 'staff1').send({
        workDate: addDays(day(), 1),
        startTime: '06:00',
        endTime: '19:30',
        reason: 'Terlalu lama',
      });
      expect(tooLong.body.error.code).toBe('OVERTIME_TOO_LONG');
    });

    it('atasan menyetujui → menit terverifikasi tersimpan', async () => {
      const step = await stepFor('manager', overtimeId);
      expect(step.title).toBe('Lembur 4 j 0 m');
      const res = await api('post', `/approvals/${step.id}/approve`, 'manager').send({});
      expect(res.body.data.outcome).toBe('APPROVED');
      const saved = await prisma.overtimeRequest.findUniqueOrThrow({ where: { id: overtimeId } });
      expect(saved).toMatchObject({ status: 'APPROVED', verifiedMinutes: 180 });
    });

    it('koreksi jam pulang disetujui → absensi diperbarui & lembur diverifikasi ulang', async () => {
      const res = await api('post', '/attendance-corrections', 'staff1')
        .field('workDate', day())
        .field('checkOut', '21:00')
        .field('reason', 'Lupa absen pulang setelah lembur');
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({
        requestedCheckInTime: null,
        requestedCheckOutTime: '21:00',
      });
      const managerStep = await stepFor('manager', res.body.data.id);
      await api('post', `/approvals/${managerStep.id}/approve`, 'manager').send({});
      const hrStep = await stepFor('hr', res.body.data.id);
      expect(
        (await api('post', `/approvals/${hrStep.id}/approve`, 'hr').send({})).body.data.outcome,
      ).toBe('APPROVED');

      const attendance = await prisma.attendance.findUniqueOrThrow({
        where: {
          employeeId_workDate: { employeeId: ids.staff1, workDate: new Date(`${day()}T00:00:00Z`) },
        },
      });
      expect(attendance.checkOutAt?.toISOString()).toBe(at(day(), '21:00').toISOString());
      expect(attendance.checkInAt?.toISOString()).toBe(at(day(), '08:00').toISOString());
      const logs = await prisma.attendanceLog.findMany({ where: { attendanceId: attendance.id } });
      expect(logs.map((l) => [l.type, l.method])).toEqual([['OUT', 'MANUAL']]);
      const overtime = await api('get', `/overtime-requests/${overtimeId}`, 'staff1');
      expect(overtime.body.data).toMatchObject({ verifiedMinutes: 240 });
    });

    it('lembur yang sudah lewat tidak bisa dibatalkan pemohon', async () => {
      const res = await api('post', `/overtime-requests/${overtimeId}/cancel`, 'staff1').send({
        reason: 'Batal',
      });
      expect(res.body.error.code).toBe('OVERTIME_ALREADY_STARTED');
      expect((await api('get', '/overtime-requests/me', 'staff1')).body.data).toHaveLength(1);
    });
  });

  // ------------------------------------------------------------------ koreksi
  describe('koreksi absensi', () => {
    const day = () => addDays(base, 4); // Jumat minggu acuan

    it('validasi: wajib jam masuk bila belum ada check-in, masa depan, duplikat', async () => {
      const send = (fields: Record<string, string>, who: Who = 'staff2') => {
        let req = api('post', '/attendance-corrections', who);
        for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
        return req;
      };
      expect(
        (await send({ workDate: day(), checkOut: '17:00', reason: 'Lupa' })).body.error.code,
      ).toBe('CHECK_IN_REQUIRED');
      expect(
        (await send({ workDate: addDays(today, 1), checkIn: '08:00', reason: 'Besok' })).body.error
          .code,
      ).toBe('FUTURE_DATE');
      expect(
        (await send({ workDate: day(), checkIn: '17:00', checkOut: '08:00', reason: 'Terbalik' }))
          .body.error.code,
      ).toBe('INVALID_TIME_RANGE');

      const ok = await send({
        workDate: day(),
        checkIn: '08:05',
        checkOut: '17:10',
        reason: 'Ponsel rusak',
      });
      expect(ok.status).toBe(201);
      expect(
        (await send({ workDate: day(), checkIn: '08:00', reason: 'Lagi' })).body.error.code,
      ).toBe('CORRECTION_PENDING');

      const managerStep = await stepFor('manager', ok.body.data.id);
      const step1 = await api('post', `/approvals/${managerStep.id}/approve`, 'manager').send({});
      expect(step1.body.data.outcome).toBe('STEP_APPROVED');
      const hrStep = await stepFor('hr', ok.body.data.id);
      await api('post', `/approvals/${hrStep.id}/approve`, 'hr').send({ note: 'Diterima' });

      const detail = await api('get', `/attendance-corrections/${ok.body.data.id}`, 'staff2');
      expect(detail.body.data).toMatchObject({ status: 'APPROVED', currentStatus: 'PRESENT' });
      const attendance = await prisma.attendance.findUniqueOrThrow({
        where: {
          employeeId_workDate: { employeeId: ids.staff2, workDate: new Date(`${day()}T00:00:00Z`) },
        },
      });
      expect(attendance).toMatchObject(
        { source: 'MANUAL', workMinutes: 545 } /* tanpa shift: istirahat tidak dipotong */,
      );
      const logs = await prisma.attendanceLog.findMany({
        where: { attendanceId: attendance.id },
        orderBy: { occurredAt: 'asc' },
      });
      expect(logs.map((l) => l.type)).toEqual(['IN', 'OUT']);
    });

    it('membatalkan koreksi yang menunggu; yang sudah disetujui tidak bisa', async () => {
      const res = await api('post', '/attendance-corrections', 'staff3')
        .field('workDate', day())
        .field('checkIn', '09:00')
        .field('reason', 'Lupa absen');
      expect(res.status).toBe(201);
      expect(
        (await api('post', `/attendance-corrections/${res.body.data.id}/cancel`, 'staff3')).body
          .data.status,
      ).toBe('CANCELLED');
      const approved = await prisma.attendanceCorrection.findFirstOrThrow({
        where: { employeeId: ids.staff2, status: 'APPROVED' },
      });
      const again = await api('post', `/attendance-corrections/${approved.id}/cancel`, 'staff2');
      expect(again.body.error.code).toBe('NOT_CANCELLABLE');
    });
  });
});
