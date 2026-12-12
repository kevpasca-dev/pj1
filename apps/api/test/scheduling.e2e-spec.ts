import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import { Role } from '@hris/shared';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';

/**
 * E2E Fase 4: lokasi kerja & geofence, shift, pola & penugasan jadwal, resolver,
 * kalender, hari libur, dan WFH per tanggal. Butuh PostgreSQL + Redis.
 */
const RUN = randomBytes(4).toString('hex');
const RUN_UP = RUN.toUpperCase();
const PASSWORD = `Uji-${randomBytes(6).toString('base64url')}a1A`;
const email = (name: string) => `${name}.${RUN}@e2e.hris.local`;

let ipCounter = 1;
const nextIp = () => `10.201.${ipCounter++ & 255}.${Number.parseInt(RUN.slice(0, 2), 16)}`;

const MONAS = { latitude: -6.175392, longitude: 106.827153 };

describe('Lokasi, Shift & Jadwal (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let http: () => ReturnType<typeof request>;
  const tokens = {} as Record<'hr' | 'manager' | 'employee' | 'otherHr', string>;
  const ids = {} as Record<
    | 'company'
    | 'otherCompany'
    | 'department'
    | 'subDepartment'
    | 'hrEmployee'
    | 'manager'
    | 'employee'
    | 'subEmployee'
    | 'otherEmployee'
    | 'location'
    | 'regShift'
    | 'nightShift'
    | 'weekly'
    | 'rotation',
    string
  >;

  const api = (method: 'get' | 'post' | 'patch' | 'delete', path: string, token: string) =>
    http()
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Forwarded-For', nextIp());

  async function tokenFor(identifier: string) {
    const res = await http()
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', nextIp())
      .send({ identifier, password: PASSWORD });
    expect(res.status).toBe(200);
    return res.body.data.accessToken as string;
  }

  beforeAll(async () => {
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
      data: { name: 'PT Jadwal E2E', code: `JDW${RUN_UP}` },
    });
    const other = await prisma.company.create({
      data: { name: 'PT Jadwal Lain', code: `JDX${RUN_UP}` },
    });
    ids.company = company.id;
    ids.otherCompany = other.id;
    const department = await prisma.department.create({
      data: { companyId: company.id, name: 'Produksi', code: 'PRD' },
    });
    const sub = await prisma.department.create({
      data: { companyId: company.id, name: 'Produksi Malam', code: 'PRM', parentId: department.id },
    });
    ids.department = department.id;
    ids.subDepartment = sub.id;

    const employee = (no: string, name: string, extra: object = {}, companyId = company.id) =>
      prisma.employee.create({
        data: {
          companyId,
          employeeNo: `${no}${RUN_UP}`,
          fullName: name,
          joinDate: new Date('2024-01-01'),
          ...extra,
        },
      });
    const hr = await employee('H', 'HR Jadwal');
    const manager = await employee('M', 'Manajer Jadwal', { departmentId: department.id });
    const staff = await employee('E', 'Staf Jadwal', {
      departmentId: department.id,
      managerId: manager.id,
    });
    const subStaff = await employee('S', 'Staf Malam', { departmentId: sub.id });
    const otherHr = await employee('X', 'HR Lain', {}, other.id);
    Object.assign(ids, {
      hrEmployee: hr.id,
      manager: manager.id,
      employee: staff.id,
      subEmployee: subStaff.id,
      otherEmployee: otherHr.id,
    });

    const user = (name: string, role: Role, employeeId?: string) =>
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
      const companies = { in: [ids.company, ids.otherCompany] };
      await prisma.user.deleteMany({ where: { email: { endsWith: `.${RUN}@e2e.hris.local` } } });
      await prisma.scheduleAssignment.deleteMany({ where: { employee: { companyId: companies } } });
      await prisma.workScheduleDay.deleteMany({ where: { schedule: { companyId: companies } } });
      await prisma.company.deleteMany({ where: { id: companies } });
    }
    await app?.close();
  });

  // ------------------------------------------------------------------ T-04.01 / T-04.02
  describe('lokasi kerja & geofence', () => {
    it('HR menambah lokasi dengan radius; validasi koordinat & radius', async () => {
      const bad = await api('post', '/work-locations', tokens.hr).send({
        name: 'Salah',
        latitude: 120,
        longitude: 106.8,
        radiusM: 5,
      });
      expect(bad.status).toBe(400);
      expect(bad.body.error.details).toEqual(
        expect.arrayContaining([
          expect.stringContaining('latitude'),
          expect.stringContaining('radiusM'),
        ]),
      );

      const res = await api('post', '/work-locations', tokens.hr).send({
        name: 'Kantor Monas',
        address: 'Jakarta Pusat',
        ...MONAS,
        radiusM: 100,
        timezone: 'Asia/Jakarta',
      });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({
        name: 'Kantor Monas',
        latitude: MONAS.latitude,
        radiusM: 100,
        polygon: null,
        effectiveTimezone: 'Asia/Jakarta',
        employeeCount: 0,
      });
      ids.location = res.body.data.id;
    });

    it('uji geofence: di dalam, di luar, akurasi rendah', async () => {
      const check = (point: object) =>
        api('post', `/work-locations/${ids.location}/geofence-check`, tokens.hr).send(point);
      const inside = await check({ latitude: -6.1752, longitude: 106.8272, accuracy: 20 });
      expect(inside.status).toBe(200);
      expect(inside.body.data).toMatchObject({ accepted: true, reason: 'OK', mode: 'RADIUS' });

      const outside = await check({ latitude: -6.1772, longitude: 106.827153, accuracy: 20 });
      expect(outside.body.data).toMatchObject({ accepted: false, reason: 'OUTSIDE_AREA' });
      expect(outside.body.data.outsideByM).toBeGreaterThan(90);

      const blurry = await check({ ...MONAS, accuracy: 500 });
      expect(blurry.body.data).toMatchObject({ accepted: false, reason: 'LOW_ACCURACY' });
    });

    it('poligon menggantikan radius dan bisa dihapus lagi (null)', async () => {
      const polygon = [
        [106.826, -6.176],
        [106.828, -6.176],
        [106.828, -6.174],
        [106.826, -6.174],
        [106.826, -6.176],
      ];
      const res = await api('patch', `/work-locations/${ids.location}`, tokens.hr).send({
        polygon,
      });
      expect(res.status).toBe(200);
      expect(res.body.data.polygon).toHaveLength(4); // titik penutup dibuang

      const check = await api(
        'post',
        `/work-locations/${ids.location}/geofence-check`,
        tokens.hr,
      ).send({
        latitude: -6.1745,
        longitude: 106.8275,
      });
      expect(check.body.data).toMatchObject({ accepted: true, mode: 'POLYGON' });

      const cleared = await api('patch', `/work-locations/${ids.location}`, tokens.hr).send({
        polygon: null,
      });
      expect(cleared.body.data.polygon).toBeNull();
    });

    it('karyawan boleh melihat tetapi tidak mengubah; perusahaan lain 404', async () => {
      expect((await api('get', '/work-locations', tokens.employee)).status).toBe(200);
      expect(
        (await api('post', '/work-locations', tokens.employee).send({ name: 'X', ...MONAS }))
          .status,
      ).toBe(403);
      expect((await api('get', `/work-locations/${ids.location}`, tokens.otherHr)).status).toBe(
        404,
      );
    });

    it('lokasi yang dipakai karyawan tidak bisa dinonaktifkan/dihapus', async () => {
      await prisma.employee.update({
        where: { id: ids.employee },
        data: { workLocationId: ids.location },
      });
      const off = await api('patch', `/work-locations/${ids.location}`, tokens.hr).send({
        isActive: false,
      });
      expect(off.status).toBe(409);
      expect(off.body.error.code).toBe('LOCATION_IN_USE');

      const temp = await api('post', '/work-locations', tokens.hr).send({
        name: 'Gudang',
        ...MONAS,
      });
      expect((await api('delete', `/work-locations/${temp.body.data.id}`, tokens.hr)).status).toBe(
        204,
      );
      const list = await api('get', '/work-locations?status=all', tokens.hr);
      expect(list.body.data.map((l: { id: string }) => l.id)).not.toContain(temp.body.data.id);
    });
  });

  // ------------------------------------------------------------------ T-04.04
  describe('shift', () => {
    it('membuat shift reguler & shift malam lintas hari; kode unik', async () => {
      const reg = await api('post', '/shifts', tokens.hr).send({
        name: 'Reguler',
        code: 'reg',
        startTime: '08:00',
        endTime: '17:00',
        lateToleranceMin: 10,
        color: '#2563eb',
      });
      expect(reg.status).toBe(201);
      expect(reg.body.data).toMatchObject({
        code: 'REG',
        startTime: '08:00',
        endTime: '17:00',
        crossesMidnight: false,
        durationMinutes: 540,
        workMinutes: 480,
      });
      ids.regShift = reg.body.data.id;

      const night = await api('post', '/shifts', tokens.hr).send({
        name: 'Malam',
        code: 'MLM',
        startTime: '22:00',
        endTime: '06:00',
        earlyCheckinMin: 30,
        breakMinutes: 30,
      });
      expect(night.body.data).toMatchObject({ crossesMidnight: true, durationMinutes: 480 });
      ids.nightShift = night.body.data.id;

      const dup = await api('post', '/shifts', tokens.hr).send({
        name: 'Reguler 2',
        code: 'REG',
        startTime: '09:00',
        endTime: '18:00',
      });
      expect(dup.status).toBe(409);
      expect(dup.body.error.code).toBe('SHIFT_CODE_TAKEN');
    });

    it('jam masuk & pulang wajib diubah bersamaan; jam sama ditolak', async () => {
      expect(
        (await api('patch', `/shifts/${ids.regShift}`, tokens.hr).send({ startTime: '07:00' }))
          .status,
      ).toBe(400);
      expect(
        (
          await api('patch', `/shifts/${ids.regShift}`, tokens.hr).send({
            startTime: '07:00',
            endTime: '07:00',
          })
        ).status,
      ).toBe(400);
      const ok = await api('patch', `/shifts/${ids.regShift}`, tokens.hr).send({
        name: 'Reguler 08–17',
      });
      expect(ok.body.data.name).toBe('Reguler 08–17');
    });
  });

  // ------------------------------------------------------------------ T-04.05
  describe('pola & penugasan jadwal', () => {
    it('pola mingguan & rotasi; jumlah hari & shift perusahaan lain divalidasi', async () => {
      const weekly = await api('post', '/schedules', tokens.hr).send({
        name: '5 HK',
        days: [ids.regShift, ids.regShift, ids.regShift, ids.regShift, ids.regShift, null, null],
      });
      expect(weekly.status).toBe(201);
      expect(weekly.body.data.days[0].shift.code).toBe('REG');
      expect(weekly.body.data.days[6].shift).toBeNull();
      ids.weekly = weekly.body.data.id;

      const rotation = await api('post', '/schedules', tokens.hr).send({
        name: 'Rotasi Malam',
        cycleDays: 4,
        days: [ids.nightShift, ids.nightShift, null, null],
      });
      expect(rotation.status).toBe(201);
      ids.rotation = rotation.body.data.id;

      expect(
        (
          await api('post', '/schedules', tokens.hr).send({
            name: 'Salah',
            cycleDays: 3,
            days: [null, null],
          })
        ).status,
      ).toBe(400);
      const foreign = await api('post', '/schedules', tokens.otherHr).send({
        name: 'Curian',
        cycleDays: 1,
        days: [ids.regShift],
      });
      expect(foreign.status).toBe(400);
      expect(foreign.body.error.code).toBe('SHIFT_NOT_FOUND');
    });

    it('shift yang dipakai pola tidak bisa dihapus', async () => {
      const res = await api('delete', `/shifts/${ids.regShift}`, tokens.hr);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('SHIFT_IN_USE');
    });

    it('penugasan per departemen (termasuk sub-departemen) & anchor Senin', async () => {
      const notMonday = await api('post', '/schedule-assignments', tokens.hr).send({
        scheduleId: ids.weekly,
        departmentId: ids.department,
        startDate: '2027-01-01',
        cycleAnchorDate: '2027-01-05',
      });
      expect(notMonday.status).toBe(400);
      expect(notMonday.body.error.code).toBe('ANCHOR_NOT_MONDAY');

      const res = await api('post', '/schedule-assignments', tokens.hr).send({
        scheduleId: ids.weekly,
        departmentId: ids.department,
        includeSubDepartments: true,
        startDate: '2027-01-01',
      });
      expect(res.status).toBe(201);
      // Manajer + staf + staf sub-departemen; anchor = Senin sebelum 1 Jan 2027 (Jumat).
      expect(res.body.data).toEqual({ created: 3, adjusted: 0, cycleAnchorDate: '2026-12-28' });
    });

    it('penugasan baru menimpa sebagian penugasan lama (dibelah)', async () => {
      const res = await api('post', '/schedule-assignments', tokens.hr).send({
        scheduleId: ids.rotation,
        employeeIds: [ids.subEmployee],
        startDate: '2027-01-04',
        endDate: '2027-01-17',
      });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({
        created: 1,
        adjusted: 1,
        cycleAnchorDate: '2027-01-04',
      });

      const list = await api(
        'get',
        `/schedule-assignments?employeeId=${ids.subEmployee}`,
        tokens.hr,
      );
      const ranges = list.body.data
        .map((a: { startDate: string; endDate: string | null; schedule: { name: string } }) => [
          a.schedule.name,
          a.startDate,
          a.endDate,
        ])
        .sort((a: string[], b: string[]) => a[1]!.localeCompare(b[1]!));
      expect(ranges).toEqual([
        ['5 HK', '2027-01-01', '2027-01-03'],
        ['Rotasi Malam', '2027-01-04', '2027-01-17'],
        ['5 HK', '2027-01-18', null],
      ]);
    });

    it('mengubah tanggal selesai tidak boleh menimpa penugasan lain', async () => {
      const list = await api(
        'get',
        `/schedule-assignments?employeeId=${ids.subEmployee}`,
        tokens.hr,
      );
      const rotation = list.body.data.find(
        (a: { schedule: { name: string } }) => a.schedule.name === 'Rotasi Malam',
      );
      const res = await api('patch', `/schedule-assignments/${rotation.id}`, tokens.hr).send({
        endDate: '2027-01-20',
      });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('ASSIGNMENT_OVERLAP');
      const shorter = await api('patch', `/schedule-assignments/${rotation.id}`, tokens.hr).send({
        endDate: '2027-01-10',
      });
      expect(shorter.body.data.endDate).toBe('2027-01-10');
    });

    it('pola yang masih dipakai tidak bisa dihapus', async () => {
      const res = await api('delete', `/schedules/${ids.weekly}`, tokens.hr);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('SCHEDULE_IN_USE');
    });
  });

  // ------------------------------------------------------------------ T-04.07
  describe('hari libur', () => {
    it('CRUD dengan tanggal unik per perusahaan', async () => {
      const res = await api('post', '/holidays', tokens.hr).send({
        date: '2027-01-06',
        name: 'Libur Perusahaan',
        type: 'COMPANY',
      });
      expect(res.status).toBe(201);
      const dup = await api('post', '/holidays', tokens.hr).send({
        date: '2027-01-06',
        name: 'Lagi',
      });
      expect(dup.status).toBe(409);
      expect(dup.body.error.code).toBe('HOLIDAY_DATE_TAKEN');
      // Perusahaan lain boleh memakai tanggal yang sama.
      expect(
        (await api('post', '/holidays', tokens.otherHr).send({ date: '2027-01-06', name: 'Libur' }))
          .status,
      ).toBe(201);
      expect(
        (await api('post', '/holidays', tokens.employee).send({ date: '2027-02-01', name: 'X' }))
          .status,
      ).toBe(403);
    });

    it('isi libur nasional otomatis & impor daftar dengan/ tanpa timpa', async () => {
      const first = await api('post', '/holidays/generate-national', tokens.hr).send({
        year: 2031,
      });
      expect(first.status).toBe(200);
      expect(first.body.data).toEqual({ created: 8, updated: 0, skipped: 0 });
      const again = await api('post', '/holidays/generate-national', tokens.hr).send({
        year: 2031,
      });
      expect(again.body.data).toEqual({ created: 0, updated: 0, skipped: 8 });

      const holidays = [
        { date: '2031-01-01', name: 'Tahun Baru 2031', type: 'NATIONAL' },
        { date: '2031-03-24', name: 'Hari Raya Nyepi', type: 'NATIONAL' },
      ];
      const skip = await api('post', '/holidays/import', tokens.hr).send({ holidays });
      expect(skip.body.data).toEqual({ created: 1, updated: 0, skipped: 1 });
      const overwrite = await api('post', '/holidays/import', tokens.hr).send({
        holidays,
        overwrite: true,
      });
      expect(overwrite.body.data).toEqual({ created: 0, updated: 1, skipped: 1 });

      const dup = await api('post', '/holidays/import', tokens.hr).send({
        holidays: [holidays[0], holidays[0]],
      });
      expect(dup.status).toBe(400);
      expect(dup.body.error.code).toBe('DUPLICATE_DATES');

      const list = await api('get', '/holidays?year=2031', tokens.employee);
      expect(list.status).toBe(200);
      expect(list.body.data).toHaveLength(9);
      expect(list.body.data[0]).toMatchObject({ date: '2031-01-01', name: 'Tahun Baru 2031' });
    });
  });

  // ------------------------------------------------------------------ T-04.10
  describe('WFH per tanggal', () => {
    it('HR memberi izin WFH; duplikat dilewati; karyawan lain perusahaan ditolak', async () => {
      const res = await api('post', '/remote-days', tokens.hr).send({
        employeeIds: [ids.employee],
        startDate: '2027-01-05',
        endDate: '2027-01-07',
        reason: 'Renovasi kantor',
      });
      expect(res.status).toBe(201);
      expect(res.body.data).toEqual({ created: 3, skipped: 0 });
      const again = await api('post', '/remote-days', tokens.hr).send({
        employeeIds: [ids.employee],
        startDate: '2027-01-07',
        endDate: '2027-01-08',
      });
      expect(again.body.data).toEqual({ created: 1, skipped: 1 });
      const foreign = await api('post', '/remote-days', tokens.hr).send({
        employeeIds: [ids.otherEmployee],
        startDate: '2027-01-05',
        endDate: '2027-01-05',
      });
      expect(foreign.status).toBe(400);

      const list = await api('get', '/remote-days?from=2027-01-01&to=2027-01-31', tokens.employee);
      expect(list.body.data).toHaveLength(4);
      expect(list.body.meta.total).toBe(4);
      expect(list.body.data[0]).toMatchObject({ date: '2027-01-05', reason: 'Renovasi kantor' });
    });
  });

  // ------------------------------------------------------------------ T-04.06 / T-04.08
  describe('resolver & kalender', () => {
    it('karyawan: shift reguler, hari libur perusahaan, dan izin WFH', async () => {
      // Rabu 6 Jan 2027 09:00 WIB.
      const res = await api('get', '/schedules/resolve?at=2027-01-06T02:00:00Z', tokens.employee);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        workDate: '2027-01-06',
        phase: 'IN_SHIFT',
        timeZone: 'Asia/Jakarta',
        scheduledStart: '2027-01-06T01:00:00.000Z',
        lateAfter: '2027-01-06T01:10:00.000Z',
        holiday: { name: 'Libur Perusahaan', type: 'COMPANY' },
        remote: { allowed: true, reason: 'DATE' },
      });
      expect(res.body.data.shift.code).toBe('REG');
    });

    it('shift malam: check-out dini hari dikaitkan ke tanggal kerja kemarin', async () => {
      // Selasa 5 Jan 05:30 WIB → shift malam Senin 4 Jan (rotasi hari ke-0).
      const res = await api(
        'get',
        `/schedules/resolve?employeeId=${ids.subEmployee}&at=2027-01-04T22:30:00Z`,
        tokens.hr,
      );
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        localDate: '2027-01-05',
        workDate: '2027-01-04',
        phase: 'IN_SHIFT',
        scheduledEnd: '2027-01-04T23:00:00.000Z',
      });
      expect(res.body.data.shift.code).toBe('MLM');
    });

    it('cakupan: karyawan tidak bisa melihat jadwal orang lain; HR lain 403', async () => {
      expect(
        (await api('get', `/schedules/resolve?employeeId=${ids.manager}`, tokens.employee)).status,
      ).toBe(403);
      expect(
        (await api('get', `/schedules/resolve?employeeId=${ids.employee}`, tokens.otherHr)).status,
      ).toBe(403);
      expect(
        (await api('get', `/schedules/resolve?employeeId=${ids.employee}`, tokens.manager)).status,
      ).toBe(200);
    });

    it('kalender: shift per tanggal, libur, WFH, dan cakupan karyawan', async () => {
      const res = await api(
        'get',
        `/schedules/calendar?from=2027-01-04&to=2027-01-10&departmentId=${ids.subDepartment}`,
        tokens.hr,
      );
      expect(res.status).toBe(200);
      const { dates, rows, shifts, pagination } = res.body.data;
      expect(dates).toHaveLength(7);
      expect(dates[2]).toMatchObject({
        date: '2027-01-06',
        weekday: 2,
        holiday: { type: 'COMPANY' },
      });
      expect(pagination.total).toBe(1);
      const codeById = new Map(shifts.map((s: { id: string; code: string }) => [s.id, s.code]));
      const codes = rows[0].days.map((d: { shiftId: string | null }) =>
        d.shiftId ? codeById.get(d.shiftId) : null,
      );
      // Rotasi malam 4–10 Jan: M, M, -, -, M, M, - ; setelah 10 Jan kembali 5 HK.
      expect(codes).toEqual(['MLM', 'MLM', null, null, 'MLM', 'MLM', null]);

      const own = await api(
        'get',
        '/schedules/calendar?from=2027-01-04&to=2027-01-10',
        tokens.employee,
      );
      expect(own.body.data.rows).toHaveLength(1);
      expect(own.body.data.rows[0].employee.id).toBe(ids.employee);
      expect(own.body.data.rows[0].days.map((d: { remote: boolean }) => d.remote)).toEqual([
        false,
        true,
        true,
        true,
        true,
        false,
        false,
      ]);

      const tooLong = await api(
        'get',
        '/schedules/calendar?from=2027-01-01&to=2027-04-01',
        tokens.hr,
      );
      expect(tooLong.status).toBe(400);
    });
  });
});
