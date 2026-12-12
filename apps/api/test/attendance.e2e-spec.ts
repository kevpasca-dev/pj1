import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import { addDays, FACE_CONSENT_VERSION, Role, zonedDate } from '@hris/shared';
import { firstValueFrom, take, timeout, toArray } from 'rxjs';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { AttendanceEventsService } from '../src/attendance/attendance-events.service.js';
import type { AttendanceMaintenanceService } from '../src/attendance/attendance-jobs.service.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { makeTestImage } from '../src/face/testing/face-images.js';
import { FakeS3 } from './support/fake-s3.js';

/**
 * E2E Fase 6: absen wajah (nonce, liveness, geofence, 1:1), fallback PIN/QR + review,
 * kiosk 1:N, riwayat & monitor, input manual, job harian. FACE_ENGINE=synthetic.
 */
const RUN = randomBytes(4).toString('hex');
const RUN_UP = RUN.toUpperCase();
const PASSWORD = `Uji-${randomBytes(6).toString('base64url')}a1A`;
const PIN = '481579';
const email = (name: string) => `${name}.${RUN}@e2e.hris.local`;
const HQ = { latitude: -6.175392, longitude: 106.827153 };
const TZ = 'Asia/Jakarta';

let ipCounter = 1;
const nextIp = () => `10.206.${ipCounter++ & 255}.${Number.parseInt(RUN.slice(0, 2), 16)}`;
const idemKey = () => randomBytes(12).toString('base64url');

type Who = 'hr' | 'manager' | 'staff1' | 'staff2' | 'staff3' | 'otherHr' | 'kiosk';

/** Frame sesuai tantangan: depan + aksi (toleh = penanda), kecerahan berbeda agar tidak statis. */
async function framesFor(seed: number, actions: string[], salt = 0) {
  const labels = ['NEUTRAL', ...actions];
  const frames = await Promise.all(
    labels.map((label, i) =>
      makeTestImage({
        seed,
        noiseSeed: seed * 100 + salt * 10 + i,
        brightness: 124 + i * 8,
        turn: label === 'TURN_LEFT' ? 'LEFT' : label === 'TURN_RIGHT' ? 'RIGHT' : undefined,
      }),
    ),
  );
  return { labels, frames };
}

describe('Absensi (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let http: () => ReturnType<typeof request>;
  const s3 = new FakeS3();
  const tokens = {} as Record<Who, string>;
  const ids = {} as Record<
    'company' | 'otherCompany' | 'location' | 'manager' | 'staff1' | 'staff2' | 'staff3',
    string
  >;
  const today = zonedDate(new Date(), TZ);

  const api = (method: 'get' | 'post' | 'put', path: string, who: Who) =>
    http()
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${tokens[who]}`)
      .set('X-Forwarded-For', nextIp());

  async function challenge(who: Who) {
    const res =
      who === 'kiosk'
        ? await api('post', '/kiosk/challenge', who)
        : await api('post', '/attendance/challenge', who).send({});
    expect(res.status).toBe(201);
    return res.body.data as { nonce: string; actions: string[] };
  }

  async function submitFace(
    who: Who,
    type: 'check-in' | 'check-out' | 'identify',
    options: {
      seed: number;
      nonce?: string;
      location?: Record<string, string | number | boolean> | null;
      staticFrames?: boolean;
      key?: string;
    },
  ) {
    const ch = await challenge(who);
    const { labels, frames } = await framesFor(options.seed, ch.actions, ipCounter);
    const path = type === 'identify' ? '/kiosk/identify' : `/attendance/${type}`;
    let req = api('post', path, who)
      .field('nonce', options.nonce ?? ch.nonce)
      .field('idempotencyKey', options.key ?? idemKey())
      .field('frameLabels', labels.join(','))
      .field('clientLiveness', '0.9');
    const location = options.location === undefined ? { ...HQ, accuracy: 10 } : options.location;
    for (const [k, v] of Object.entries(location ?? {})) req = req.field(k, String(v));
    frames.forEach((frame, i) => {
      req = req.attach('frames', options.staticFrames ? frames[0]! : frame, {
        filename: `frame-${i}.png`,
        contentType: 'image/png',
      });
    });
    return req;
  }

  async function fallback(who: Who, fields: Record<string, string | number>, seed = 1) {
    let req = api('post', '/attendance/fallback', who).field('idempotencyKey', idemKey());
    for (const [k, v] of Object.entries(fields)) req = req.field(k, String(v));
    return req.attach('photo', await makeTestImage({ seed, noiseSeed: 7 }), {
      filename: 'selfie.png',
      contentType: 'image/png',
    });
  }

  async function tokenFor(identifier: string) {
    const res = await http()
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', nextIp())
      .send({ identifier, password: PASSWORD });
    expect(res.status).toBe(200);
    return res.body.data.accessToken as string;
  }

  async function enrollFace(employeeId: string, seed: number) {
    const consent = await api('post', '/face/consent', 'hr').send({
      version: FACE_CONSENT_VERSION,
      employeeId,
    });
    expect(consent.status).toBe(201);
    let req = api('post', '/face/enroll', 'hr')
      .field('poses', 'FRONT,LEFT,RIGHT')
      .field('employeeId', employeeId);
    for (let i = 0; i < 3; i++) {
      req = req.attach('photos', await makeTestImage({ seed, noiseSeed: seed * 10 + i }), {
        filename: `foto-${i}.png`,
        contentType: 'image/png',
      });
    }
    const res = await req;
    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('ACTIVE');
  }

  const lastLog = (employeeId: string) =>
    prisma.attendanceLog.findFirstOrThrow({
      where: { employeeId },
      orderBy: { occurredAt: 'desc' },
    });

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
      data: { name: 'PT Absen E2E', code: `ATT${RUN_UP}`, timezone: TZ },
    });
    const other = await prisma.company.create({
      data: { name: 'PT Absen Lain', code: `ATX${RUN_UP}`, timezone: TZ },
    });
    const location = await prisma.workLocation.create({
      data: { companyId: company.id, name: 'Kantor Uji', ...HQ, radiusM: 150, timezone: TZ },
    });
    Object.assign(ids, { company: company.id, otherCompany: other.id, location: location.id });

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
    const hr = await employee('H', 'HR Absen');
    const manager = await employee('M', 'Manajer Absen');
    const staff1 = await employee('S1', 'Staf Satu', { managerId: manager.id });
    const staff2 = await employee('S2', 'Staf Dua', { managerId: manager.id });
    const staff3 = await employee('S3', 'Staf Tiga');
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

    const user = (name: string, role: Role, data: Record<string, string>) =>
      prisma.user.create({
        data: { email: email(name), passwordHash, roleId: roles.get(role)!, ...data },
      });
    await user('hr', Role.HR_ADMIN, { employeeId: hr.id });
    await user('manajer', Role.MANAGER, { employeeId: manager.id });
    await user('staf1', Role.EMPLOYEE, { employeeId: staff1.id });
    await user('staf2', Role.EMPLOYEE, { employeeId: staff2.id });
    await user('staf3', Role.EMPLOYEE, { employeeId: staff3.id });
    await user('hr-lain', Role.HR_ADMIN, { employeeId: otherHr.id });
    await user('kiosk', Role.KIOSK, { kioskLocationId: location.id });
    const names: [Who, string][] = [
      ['hr', 'hr'],
      ['manager', 'manajer'],
      ['staff1', 'staf1'],
      ['staff2', 'staf2'],
      ['staff3', 'staf3'],
      ['otherHr', 'hr-lain'],
      ['kiosk', 'kiosk'],
    ];
    for (const [who, name] of names) tokens[who] = await tokenFor(email(name));

    await enrollFace(staff1.id, 101);
    await enrollFace(staff3.id, 303);
  });

  afterAll(async () => {
    if (prisma) {
      // FK Restrict: penugasan jadwal & pengajuan cuti dihapus sebelum perusahaan.
      const employees = { employee: { companyId: ids.company } };
      await prisma.scheduleAssignment.deleteMany({ where: employees });
      await prisma.leaveRequest.deleteMany({ where: employees });
      await prisma.workSchedule.deleteMany({ where: { companyId: ids.company } });
      await prisma.user.deleteMany({ where: { email: { endsWith: `.${RUN}@e2e.hris.local` } } });
      await prisma.company.deleteMany({ where: { id: { in: [ids.company, ids.otherCompany] } } });
    }
    await app?.close();
    await s3.stop();
  });

  // ------------------------------------------------------------------ absen wajah
  describe('absen wajah', () => {
    it('status hari ini: belum absen, wajah aktif, metode aktif', async () => {
      const res = await api('get', '/attendance/today', 'staff1');
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        nextAction: 'IN',
        attendance: null,
        pinSet: false,
        face: { status: 'ACTIVE', engine: 'ready' },
        methods: { face: true, pinPhoto: true, qrPhoto: true, kiosk: true },
        workLocation: { id: ids.location, radiusM: 150 },
        schedule: { workDate: today, phase: 'NO_SHIFT' },
      });
    });

    it('tantangan: nonce + 2 aksi acak; nonce palsu/terpakai ditolak dan dicatat', async () => {
      const ch = await challenge('staff1');
      expect(ch.actions).toHaveLength(2);
      const fake = await submitFace('staff1', 'check-in', { seed: 101, nonce: 'x'.repeat(32) });
      expect(fake.status).toBe(422);
      expect(fake.body.error.code).toBe('CHALLENGE_INVALID');
      const log = await lastLog(ids.staff1);
      expect(log).toMatchObject({
        result: 'REJECTED',
        rejectReason: 'CHALLENGE_INVALID',
        method: 'FACE',
      });
    });

    it('lokasi: tanpa GPS / di luar area ditolak', async () => {
      const none = await submitFace('staff1', 'check-in', { seed: 101, location: null });
      expect(none.status).toBe(422);
      expect(none.body.error.code).toBe('NO_LOCATION');
      const far = await submitFace('staff1', 'check-in', {
        seed: 101,
        location: { latitude: -6.19, longitude: 106.83, accuracy: 10 },
      });
      expect(far.body.error.code).toBe('OUTSIDE_AREA');
      expect((await lastLog(ids.staff1)).distanceM).toBeGreaterThan(1000);
    });

    it('wajah orang lain → FACE_MISMATCH (foto bukti tetap disimpan)', async () => {
      const res = await submitFace('staff1', 'check-in', { seed: 999 });
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('FACE_MISMATCH');
      const log = await lastLog(ids.staff1);
      expect(log.photoKey).toMatch(new RegExp(`^attendance/${ids.company}/`));
      expect(log.faceScore).toBeLessThan(0.4);
    });

    it('frame identik (foto statis) → SPOOF_SUSPECTED; jumlah label salah → 400', async () => {
      const res = await submitFace('staff1', 'check-in', { seed: 101, staticFrames: true });
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('SPOOF_SUSPECTED');

      const ch = await challenge('staff1');
      const bad = await api('post', '/attendance/check-in', 'staff1')
        .field('nonce', ch.nonce)
        .field('idempotencyKey', idemKey())
        .field('frameLabels', 'NEUTRAL')
        .attach('frames', await makeTestImage({ seed: 101 }), 'a.png')
        .attach('frames', await makeTestImage({ seed: 101, noiseSeed: 2 }), 'b.png');
      expect(bad.status).toBe(400);
    });

    it('karyawan tanpa wajah terdaftar → FACE_NOT_ENROLLED', async () => {
      const res = await submitFace('staff2', 'check-in', { seed: 202 });
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('FACE_NOT_ENROLLED');
    });

    it('check-in berhasil, idempoten, disiarkan ke monitor; check-in kedua ditolak', async () => {
      const events = app.get<AttendanceEventsService>(
        (await import('../src/attendance/attendance-events.service.js')).AttendanceEventsService,
      );
      const received = firstValueFrom(events.events$.pipe(take(1), timeout(5000), toArray()));
      const key = idemKey();
      const res = await submitFace('staff1', 'check-in', { seed: 101, key });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({
        type: 'IN',
        method: 'FACE',
        result: 'ACCEPTED',
        workDate: today,
        flags: ['NO_SCHEDULE'],
        attendance: { status: 'PRESENT', source: 'FACE', checkOutAt: null },
      });
      expect(res.body.data.faceScore).toBeGreaterThan(0.9);
      expect(res.body.data.livenessScore).toBeGreaterThanOrEqual(0.8);
      const [event] = await received;
      expect(event).toMatchObject({
        companyId: ids.company,
        employeeId: ids.staff1,
        type: 'IN',
        result: 'ACCEPTED',
      });

      // Kirim ulang dengan kunci yang sama → hasil sama, tanpa log baru.
      const before = await prisma.attendanceLog.count({ where: { employeeId: ids.staff1 } });
      const again = await submitFace('staff1', 'check-in', { seed: 101, key });
      expect(again.status).toBe(201);
      expect(again.body.data).toMatchObject({ logId: res.body.data.logId, replayed: true });
      expect(await prisma.attendanceLog.count({ where: { employeeId: ids.staff1 } })).toBe(before);
      // Kunci milik orang lain tidak boleh dipakai.
      const stolen = await submitFace('staff3', 'check-in', { seed: 303, key });
      expect(stolen.status).toBe(409);

      const second = await submitFace('staff1', 'check-in', { seed: 101 });
      expect(second.body.error.code).toBe('ALREADY_CHECKED_IN');
      const today2 = await api('get', '/attendance/today', 'staff1');
      expect(today2.body.data.nextAction).toBe('OUT');
    });

    it('check-out dengan lokasi palsu → menunggu review; atasan menyetujui', async () => {
      const res = await submitFace('staff1', 'check-out', {
        seed: 101,
        location: { ...HQ, accuracy: 10, isMocked: true },
      });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ result: 'PENDING_REVIEW', attendance: null });
      expect(res.body.data.flags).toContain('MOCK_LOCATION');
      const again = await submitFace('staff1', 'check-out', { seed: 101 });
      expect(again.body.error.code).toBe('ALREADY_CHECKED_OUT');

      expect((await api('get', '/attendance/reviews', 'staff1')).status).toBe(403);
      const queue = await api('get', '/attendance/reviews', 'manager');
      expect(queue.status).toBe(200);
      const item = queue.body.data.find((l: { id: string }) => l.id === res.body.data.logId);
      expect(item).toMatchObject({ type: 'OUT', employee: { id: ids.staff1 } });
      expect(item.photoUrl).toContain('X-Amz-Signature');

      const approve = await api('post', `/attendance/logs/${item.id}/approve`, 'manager').send({
        note: 'Sudah dikonfirmasi',
      });
      expect(approve.status).toBe(200);
      expect(approve.body.data.attendance.checkOutAt).not.toBeNull();
      const twice = await api('post', `/attendance/logs/${item.id}/approve`, 'manager').send({});
      expect(twice.status).toBe(404);
    });
  });

  // ------------------------------------------------------------------ fallback
  describe('fallback PIN & QR', () => {
    it('PIN: belum dibuat → ditolak; buat PIN butuh password', async () => {
      const notSet = await fallback('staff2', {
        type: 'IN',
        method: 'PIN',
        pin: PIN,
        ...HQ,
        accuracy: 10,
      });
      expect(notSet.status).toBe(422);
      expect(notSet.body.error.code).toBe('PIN_NOT_SET');

      const wrongPw = await api('put', '/attendance/pin', 'staff2').send({
        password: 'Salah-123456a',
        pin: PIN,
        confirmPin: PIN,
      });
      expect(wrongPw.status).toBe(400);
      const weak = await api('put', '/attendance/pin', 'staff2').send({
        password: PASSWORD,
        pin: '123456',
        confirmPin: '123456',
      });
      expect(weak.status).toBe(400);
      const ok = await api('put', '/attendance/pin', 'staff2').send({
        password: PASSWORD,
        pin: PIN,
        confirmPin: PIN,
      });
      expect(ok.status).toBe(200);
      const employee = await prisma.employee.findUniqueOrThrow({ where: { id: ids.staff2 } });
      expect(employee.attendancePinHash).toMatch(/^\$argon2/);
    });

    it('PIN salah ditolak; PIN benar → menunggu review, disetujui atasan', async () => {
      const wrong = await fallback('staff2', {
        type: 'IN',
        method: 'PIN',
        pin: '975318',
        ...HQ,
        accuracy: 10,
      });
      expect(wrong.body.error.code).toBe('PIN_INVALID');
      const noGps = await fallback('staff2', { type: 'IN', method: 'PIN', pin: PIN });
      expect(noGps.body.error.code).toBe('NO_LOCATION');

      const res = await fallback('staff2', {
        type: 'IN',
        method: 'PIN',
        pin: PIN,
        note: 'Kamera rusak',
        ...HQ,
        accuracy: 10,
      });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({
        method: 'PIN_PHOTO',
        result: 'PENDING_REVIEW',
        attendance: null,
      });
      expect(await prisma.attendance.count({ where: { employeeId: ids.staff2 } })).toBe(0);

      const approve = await api(
        'post',
        `/attendance/logs/${res.body.data.logId}/approve`,
        'manager',
      ).send({});
      expect(approve.status).toBe(200);
      expect(approve.body.data.attendance).toMatchObject({
        source: 'PIN_PHOTO',
        status: 'PRESENT',
      });
    });

    it('PIN dikunci setelah percobaan gagal berturut-turut', async () => {
      await prisma.company.update({
        where: { id: ids.company },
        data: { settings: { attendance: { pinMaxAttempts: 2 } } },
      });
      const fields = { type: 'OUT', method: 'PIN', ...HQ, accuracy: 10 };
      expect((await fallback('staff2', { ...fields, pin: '975318' })).body.error.code).toBe(
        'PIN_INVALID',
      );
      expect((await fallback('staff2', { ...fields, pin: '975318' })).body.error.code).toBe(
        'PIN_LOCKED',
      );
      expect((await fallback('staff2', { ...fields, pin: PIN })).body.error.code).toBe(
        'PIN_LOCKED',
      );
      await prisma.company.update({ where: { id: ids.company }, data: { settings: {} } });
    });

    it('QR dinamis dari kiosk: token valid → menunggu review; HR menolak dengan alasan', async () => {
      const me = await api('get', '/kiosk/me', 'kiosk');
      expect(me.status).toBe(200);
      expect(me.body.data).toMatchObject({
        location: { id: ids.location },
        company: { id: ids.company },
      });
      expect((await api('get', '/kiosk/qr', 'staff1')).status).toBe(403);
      const qr = await api('get', '/kiosk/qr', 'kiosk');
      expect(qr.body.data).toMatchObject({ rotateSec: 30, location: { id: ids.location } });

      const invalid = await fallback(
        'staff3',
        { type: 'IN', method: 'QR', qrToken: 'HRISQR1.palsu.1.abc' },
        303,
      );
      expect(invalid.body.error.code).toBe('QR_INVALID');
      const res = await fallback(
        'staff3',
        { type: 'IN', method: 'QR', qrToken: qr.body.data.token },
        303,
      );
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ method: 'QR_PHOTO', result: 'PENDING_REVIEW' });
      const log = await prisma.attendanceLog.findUniqueOrThrow({
        where: { id: res.body.data.logId },
      });
      expect(log.workLocationId).toBe(ids.location);

      // staf3 tanpa atasan: hanya HR yang melihatnya.
      const managerQueue = await api('get', '/attendance/reviews', 'manager');
      expect(managerQueue.body.data.some((l: { id: string }) => l.id === log.id)).toBe(false);
      const noNote = await api('post', `/attendance/logs/${log.id}/reject`, 'hr').send({});
      expect(noNote.status).toBe(400);
      const reject = await api('post', `/attendance/logs/${log.id}/reject`, 'hr').send({
        note: 'Tidak terlihat di kantor',
      });
      expect(reject.status).toBe(200);
      const after = await prisma.attendanceLog.findUniqueOrThrow({ where: { id: log.id } });
      expect(after).toMatchObject({ result: 'REJECTED', rejectReason: 'REVIEW_REJECTED' });
    });
  });

  // ------------------------------------------------------------------ kiosk
  describe('kiosk', () => {
    it('wajah tidak dikenal → FACE_NOT_RECOGNIZED dicatat atas nama kiosk', async () => {
      const res = await submitFace('kiosk', 'identify', { seed: 777, location: null });
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('FACE_NOT_RECOGNIZED');
      const log = await prisma.attendanceLog.findFirstOrThrow({
        where: { kioskUser: { email: email('kiosk') } },
        orderBy: { occurredAt: 'desc' },
      });
      expect(log).toMatchObject({
        employeeId: null,
        method: 'KIOSK',
        workLocationId: ids.location,
      });
    });

    it('identifikasi 1:N → check-in lalu check-out otomatis', async () => {
      const first = await submitFace('kiosk', 'identify', { seed: 303, location: null });
      expect(first.status).toBe(201);
      expect(first.body.data).toMatchObject({
        type: 'IN',
        method: 'KIOSK',
        result: 'ACCEPTED',
        employee: { id: ids.staff3, fullName: 'Staf Tiga' },
      });
      const second = await submitFace('kiosk', 'identify', { seed: 303, location: null });
      expect(second.body.data).toMatchObject({ type: 'OUT', employee: { id: ids.staff3 } });
      expect(second.body.data.attendance.checkOutAt).not.toBeNull();
      // Akun karyawan tidak bisa memakai endpoint kiosk.
      expect((await api('post', '/kiosk/challenge', 'staff3')).status).toBe(403);
    });
  });

  // ------------------------------------------------------------------ riwayat & monitor
  describe('riwayat & monitor', () => {
    it('riwayat bulanan karyawan + cakupan atasan', async () => {
      const res = await api('get', '/attendance/history', 'staff1');
      expect(res.status).toBe(200);
      const day = res.body.data.days.find((d: { date: string }) => d.date === today);
      expect(day.attendance).toMatchObject({ status: 'PRESENT', source: 'FACE' });
      expect(res.body.data.logs.length).toBeGreaterThan(3);
      expect(res.body.data.summary.byStatus.PRESENT).toBe(1);

      const viaManager = await api(
        'get',
        `/attendance/history?employeeId=${ids.staff1}`,
        'manager',
      );
      expect(viaManager.status).toBe(200);
      const peer = await api('get', `/attendance/history?employeeId=${ids.staff1}`, 'staff3');
      expect([403, 404]).toContain(peer.status);
    });

    it('detail log dengan foto bukti; perusahaan lain tidak bisa melihat', async () => {
      const log = await prisma.attendanceLog.findFirstOrThrow({
        where: { employeeId: ids.staff1, result: 'ACCEPTED', method: 'FACE' },
      });
      const own = await api('get', `/attendance/logs/${log.id}`, 'staff1');
      expect(own.status).toBe(200);
      expect(own.body.data).toMatchObject({
        id: log.id,
        hasPhoto: true,
        employee: { id: ids.staff1 },
      });
      expect(own.body.data.photoUrl).toContain('X-Amz-Signature');
      expect((await api('get', `/attendance/logs/${log.id}`, 'otherHr')).status).toBe(404);
      expect((await api('get', `/attendance/logs/${log.id}`, 'staff3')).status).toBe(404);
    });

    it('monitor harian HR: ringkasan & filter; karyawan ditolak', async () => {
      const res = await api('get', `/attendance/daily?date=${today}&pageSize=50`, 'hr');
      expect(res.status).toBe(200);
      expect(res.body.meta.summary).toMatchObject({ employees: 5, present: 3, pendingReview: 0 });
      const row = res.body.data.find(
        (r: { employee: { id: string } }) => r.employee.id === ids.staff1,
      );
      expect(row.attendance.status).toBe('PRESENT');
      const notIn = await api('get', `/attendance/daily?date=${today}&filter=not_checked_in`, 'hr');
      expect(notIn.body.data.map((r: { employee: { id: string } }) => r.employee.id)).not.toContain(
        ids.staff1,
      );
      const team = await api('get', `/attendance/daily?date=${today}`, 'manager');
      expect(team.body.meta.total).toBe(3);
      expect((await api('get', '/attendance/daily', 'staff1')).status).toBe(403);
    });
  });

  // ------------------------------------------------------------------ manual & job
  describe('input manual & job harian', () => {
    it('HR mengisi absensi manual dengan status dihitung otomatis', async () => {
      const date = addDays(today, -3);
      const res = await api('post', '/attendance/manual', 'hr').send({
        employeeId: ids.staff2,
        workDate: date,
        checkInAt: `${date}T08:00:00+07:00`,
        checkOutAt: `${date}T17:00:00+07:00`,
        note: 'Mesin absen mati',
      });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ workDate: date, source: 'MANUAL', status: 'PRESENT' });
      // Tanpa shift (tidak ada jadwal) istirahat tidak dipotong.
      expect(res.body.data.workMinutes).toBe(9 * 60);
      const logs = await prisma.attendanceLog.findMany({
        where: { employeeId: ids.staff2, method: 'MANUAL' },
      });
      expect(logs).toHaveLength(2);
      expect((await api('post', '/attendance/manual', 'manager').send({})).status).toBe(403);
    });

    it('job: lupa check-out, tandai tidak hadir/cuti kemarin, hapus foto lama', async () => {
      const maintenance = app.get<AttendanceMaintenanceService>(
        (await import('../src/attendance/attendance-jobs.service.js')).AttendanceMaintenanceService,
      );
      const yesterday = addDays(today, -1);
      // Sesi terbuka 20 jam tanpa shift → LUPA_CHECKOUT.
      const old = addDays(today, -5);
      await prisma.attendance.create({
        data: {
          employeeId: ids.staff3,
          workDate: new Date(`${old}T00:00:00Z`),
          status: 'PRESENT',
          checkInAt: new Date(Date.now() - 5 * 86_400_000),
          source: 'FACE',
        },
      });
      expect(await maintenance.closeOpenSessions(new Date(), [ids.company])).toBe(1);

      // Jadwal 7 hari untuk staf1 & staf3; staf1 cuti disetujui kemarin.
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
      for (const employeeId of [ids.staff1, ids.staff3]) {
        await prisma.scheduleAssignment.create({
          data: {
            employeeId,
            scheduleId: schedule.id,
            startDate: new Date('2024-01-01'),
            cycleAnchorDate: new Date('2024-01-01'),
          },
        });
      }
      const leaveType = await prisma.leaveType.create({
        data: { companyId: ids.company, code: 'SKT', name: 'Sakit', attendanceStatus: 'SICK' },
      });
      await prisma.leaveRequest.create({
        data: {
          employeeId: ids.staff1,
          leaveTypeId: leaveType.id,
          startDate: new Date(`${yesterday}T00:00:00Z`),
          endDate: new Date(`${yesterday}T00:00:00Z`),
          totalDays: 1,
          reason: 'Demam',
          status: 'APPROVED',
        },
      });

      const [result] = await maintenance.closeDays(new Date(), { companyIds: [ids.company] });
      expect(result).toMatchObject({ date: yesterday, created: { ABSENT: 1, SICK: 1 } });
      const rows = await prisma.attendance.findMany({
        where: {
          workDate: new Date(`${yesterday}T00:00:00Z`),
          employee: { companyId: ids.company },
        },
        select: { employeeId: true, status: true },
      });
      expect(rows).toEqual(
        expect.arrayContaining([
          { employeeId: ids.staff1, status: 'SICK' },
          { employeeId: ids.staff3, status: 'ABSENT' },
        ]),
      );
      // Hanya sekali per perusahaan per tanggal.
      expect(await maintenance.closeDays(new Date(), { companyIds: [ids.company] })).toEqual([]);

      const purged = await maintenance.purgePhotos(new Date(Date.now() + 91 * 86_400_000), [
        ids.company,
      ]);
      expect(purged).toBeGreaterThan(3);
      expect(
        await prisma.attendanceLog.count({
          where: { employee: { companyId: ids.company }, photoKey: { not: null } },
        }),
      ).toBe(0);
    });
  });
});
