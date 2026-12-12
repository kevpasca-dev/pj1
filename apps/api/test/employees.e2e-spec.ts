import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import { EMPLOYEE_IMPORT_COLUMNS, Role } from '@hris/shared';
import ExcelJS from 'exceljs';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { MailService } from '../src/common/mail/mail.service.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { FakeS3 } from './support/fake-s3.js';

/**
 * E2E Fase 3: perusahaan, departemen, jabatan, karyawan, dokumen, impor Excel, nonaktivasi.
 * Butuh PostgreSQL + Redis. Object storage diganti server S3 palsu di memori.
 */
const RUN = randomBytes(4).toString('hex');
const RUN_UP = RUN.toUpperCase();
const PASSWORD = `Uji-${randomBytes(6).toString('base64url')}a1A`;
const email = (name: string) => `${name}.${RUN}@e2e.hris.local`;

let ipCounter = 1;
const nextIp = () => `10.200.${ipCounter++ & 255}.${Number.parseInt(RUN.slice(0, 2), 16)}`;

function binaryParser(res: any, cb: (error: Error | null, body: Buffer) => void) {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
}

async function xlsx(
  rows: (string | Date | number | null)[][],
  headers: string[] = EMPLOYEE_IMPORT_COLUMNS.map((c) => c.header),
) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Karyawan');
  sheet.addRow(headers);
  rows.forEach((row) => sheet.addRow(row));
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

describe('Organisasi & Karyawan (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let mail: MailService;
  const s3 = new FakeS3();
  let http: () => ReturnType<typeof request>;
  const tokens = {} as Record<'hr' | 'manager' | 'employee' | 'super' | 'otherHr', string>;
  const ids = {} as Record<
    | 'company'
    | 'otherCompany'
    | 'manager'
    | 'employee'
    | 'hrEmployee'
    | 'location'
    | 'otherEmployee',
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

  async function waitForImport(jobId: string) {
    for (let i = 0; i < 100; i++) {
      const res = await api('get', `/employees/import/${jobId}`, tokens.hr);
      expect(res.status).toBe(200);
      if (['completed', 'failed'].includes(res.body.data.state)) return res.body.data;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error('Impor tidak selesai');
  }

  beforeAll(async () => {
    // Env harus diset sebelum AppModule dimuat (ConfigModule memvalidasi saat impor modul).
    process.env.S3_ENDPOINT = await s3.start();
    const { AppModule } = await import('../src/app.module.js');
    const { configureApp } = await import('../src/app.setup.js');
    const { PrismaService } = await import('../src/prisma/prisma.service.js');
    const { MailService } = await import('../src/common/mail/mail.service.js');

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    mail = app.get(MailService);
    http = () => request(app.getHttpServer());

    const roles = new Map(
      (await prisma.role.findMany({ where: { companyId: null } })).map((r) => [r.code, r.id]),
    );
    const passwordHash = await hash(PASSWORD, { memoryCost: 19_456, timeCost: 2, parallelism: 1 });
    const company = await prisma.company.create({
      data: { name: 'PT Org E2E', code: `ORG${RUN_UP}` },
    });
    const other = await prisma.company.create({
      data: { name: 'PT Org Lain', code: `ORX${RUN_UP}` },
    });
    ids.company = company.id;
    ids.otherCompany = other.id;
    ids.location = (
      await prisma.workLocation.create({
        data: { companyId: company.id, name: 'Kantor Pusat', latitude: -6.2, longitude: 106.8 },
      })
    ).id;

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
    const hr = await employee('H', 'HR Org');
    const manager = await employee('M', 'Manajer Org');
    const staff = await employee('E', 'Staf Org', { managerId: manager.id });
    const otherHr = await employee('X', 'HR PT Lain', {}, other.id);
    Object.assign(ids, {
      hrEmployee: hr.id,
      manager: manager.id,
      employee: staff.id,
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
    await user('super', Role.SUPER_ADMIN);

    tokens.hr = await tokenFor(email('hr'));
    tokens.manager = await tokenFor(email('manajer'));
    tokens.employee = await tokenFor(email('staf'));
    tokens.otherHr = await tokenFor(email('hr-lain'));
    tokens.super = await tokenFor(email('super'));
  });

  afterAll(async () => {
    if (prisma) {
      const companies = { in: [ids.company, ids.otherCompany] };
      await prisma.user.deleteMany({
        where: {
          OR: [
            { email: { endsWith: `.${RUN}@e2e.hris.local` } },
            { employee: { companyId: companies } },
          ],
        },
      });
      await prisma.department.updateMany({
        where: { companyId: companies },
        data: { headEmployeeId: null },
      });
      await prisma.company.deleteMany({ where: { id: companies } });
      await prisma.company.deleteMany({ where: { code: { startsWith: `NEW${RUN_UP}` } } });
    }
    await app?.close();
    await s3.stop();
  });

  // ------------------------------------------------------------------ T-03.01
  describe('perusahaan & pengaturan', () => {
    it('HR hanya melihat perusahaannya; perusahaan lain 404', async () => {
      const list = await api('get', '/companies', tokens.hr);
      expect(list.status).toBe(200);
      expect(list.body.data.map((c: { id: string }) => c.id)).toEqual([ids.company]);
      expect((await api('get', `/companies/${ids.otherCompany}`, tokens.hr)).status).toBe(404);
    });

    it('hanya Super Admin pusat yang menambah & menghapus perusahaan', async () => {
      const body = { name: 'PT Baru', code: `new${RUN}` };
      const denied = await api('post', '/companies', tokens.hr).send(body);
      expect(denied.status).toBe(403);
      const created = await api('post', '/companies', tokens.super).send(body);
      expect(created.status).toBe(201);
      expect(created.body.data.code).toBe(`NEW${RUN_UP}`);
      expect(created.body.data.timezone).toBe('Asia/Jakarta');
      const dup = await api('post', '/companies', tokens.super).send(body);
      expect(dup.status).toBe(409);
      expect((await api('delete', `/companies/${created.body.data.id}`, tokens.super)).status).toBe(
        204,
      );
      // Perusahaan yang masih punya karyawan tidak boleh dihapus.
      expect((await api('delete', `/companies/${ids.otherCompany}`, tokens.super)).status).toBe(
        409,
      );
    });

    it('pengaturan digabung dengan default & divalidasi', async () => {
      const patch = await api('patch', `/companies/${ids.company}/settings`, tokens.hr).send({
        face: { verifyThreshold: 0.7 },
      });
      expect(patch.status).toBe(200);
      const settings = await api('get', `/companies/${ids.company}/settings`, tokens.hr);
      expect(settings.body.data.face.verifyThreshold).toBe(0.7);
      expect(settings.body.data.face.identifyThreshold).toBeGreaterThan(0);
      expect(settings.body.data.auth.maxFailedLogin).toBeGreaterThan(0);

      const invalid = await api('patch', `/companies/${ids.company}/settings`, tokens.hr).send({
        face: { verifyThreshold: 0.1 },
      });
      expect(invalid.status).toBe(400);
      const unknownKey = await api('patch', `/companies/${ids.company}/settings`, tokens.hr).send({
        foo: 1,
      });
      expect(unknownKey.status).toBe(400);
      expect((await api('get', `/companies/${ids.company}/settings`, tokens.employee)).status).toBe(
        403,
      );
    });
  });

  // ------------------------------------------------------------------ T-03.02
  describe('departemen & jabatan', () => {
    let parentId: string;
    let childId: string;

    it('membuat pohon departemen & menolak siklus', async () => {
      const parent = await api('post', '/departments', tokens.hr).send({
        name: 'Operasional',
        code: 'ops',
        headEmployeeId: ids.manager,
      });
      expect(parent.status).toBe(201);
      expect(parent.body.data.code).toBe('OPS');
      expect(parent.body.data.head.id).toBe(ids.manager);
      parentId = parent.body.data.id;

      const child = await api('post', '/departments', tokens.hr).send({
        name: 'Gudang',
        code: 'GDG',
        parentId,
      });
      expect(child.status).toBe(201);
      childId = child.body.data.id;

      const tree = await api('get', '/departments/tree', tokens.employee);
      expect(tree.status).toBe(200);
      expect(tree.body.data).toHaveLength(1);
      expect(tree.body.data[0].children[0].id).toBe(childId);

      const cycle = await api('patch', `/departments/${parentId}`, tokens.hr).send({
        parentId: childId,
      });
      expect(cycle.status).toBe(400);
      expect(cycle.body.error.code).toBe('DEPARTMENT_CYCLE');

      const dup = await api('post', '/departments', tokens.hr).send({ name: 'Ops 2', code: 'OPS' });
      expect(dup.status).toBe(409);

      const headTaken = await api('post', '/departments', tokens.hr).send({
        name: 'Keuangan',
        code: 'FIN',
        headEmployeeId: ids.manager,
      });
      expect(headTaken.status).toBe(409);

      const inUse = await api('delete', `/departments/${parentId}`, tokens.hr);
      expect(inUse.status).toBe(409);
      expect(
        (await api('post', '/departments', tokens.employee).send({ name: 'X', code: 'X' })).status,
      ).toBe(403);
    });

    it('Super Admin wajib menyebut perusahaan; perusahaan lain terisolasi', async () => {
      const noCompany = await api('post', '/departments', tokens.super).send({
        name: 'Pusat',
        code: 'PST',
      });
      expect(noCompany.status).toBe(400);
      expect(noCompany.body.error.code).toBe('COMPANY_REQUIRED');
      const otherView = await api('get', `/departments/${parentId}`, tokens.otherHr);
      expect(otherView.status).toBe(404);
      const foreignParent = await api('post', '/departments', tokens.otherHr).send({
        name: 'Anak',
        code: 'ANK',
        parentId,
      });
      expect(foreignParent.status).toBe(400);
    });

    it('jabatan: CRUD, unik per perusahaan, tidak bisa dihapus bila dipakai', async () => {
      const staff = await api('post', '/positions', tokens.hr).send({ name: 'Staf', level: 1 });
      expect(staff.status).toBe(201);
      const lead = await api('post', '/positions', tokens.hr).send({
        name: 'Kepala Gudang',
        level: 3,
      });
      expect(lead.status).toBe(201);
      expect((await api('post', '/positions', tokens.hr).send({ name: 'Staf' })).status).toBe(409);

      const list = await api('get', '/positions', tokens.hr);
      expect(list.body.data.map((p: { name: string }) => p.name)).toEqual([
        'Kepala Gudang',
        'Staf',
      ]);

      await prisma.employee.update({
        where: { id: ids.employee },
        data: { positionId: staff.body.data.id },
      });
      expect((await api('delete', `/positions/${staff.body.data.id}`, tokens.hr)).status).toBe(409);
      expect((await api('delete', `/positions/${lead.body.data.id}`, tokens.hr)).status).toBe(204);
      // Nama jabatan terhapus tetap tidak bisa dipakai ulang (unik di DB).
      expect(
        (await api('post', '/positions', tokens.hr).send({ name: 'Kepala Gudang' })).status,
      ).toBe(409);
    });

    it('lookups untuk form', async () => {
      const res = await api('get', '/organization/lookups', tokens.hr);
      expect(res.status).toBe(200);
      expect(res.body.data.departments.map((d: { code: string }) => d.code).sort()).toEqual([
        'GDG',
        'OPS',
      ]);
      expect(res.body.data.workLocations).toEqual([{ id: ids.location, name: 'Kantor Pusat' }]);
      expect(res.body.data.roles.map((r: { code: string }) => r.code)).toContain('EMPLOYEE');
      const employeeView = await api('get', '/organization/lookups', tokens.employee);
      expect(employeeView.body.data.roles).toEqual([]);
    });
  });

  // ------------------------------------------------------------------ T-03.03, T-03.04
  describe('karyawan', () => {
    let createdId: string;

    it('tambah karyawan + akun → email undangan terkirim', async () => {
      const lookups = (await api('get', '/organization/lookups', tokens.hr)).body.data;
      const before = mail.outbox.length;
      const res = await api('post', '/employees', tokens.hr).send({
        employeeNo: `new-${RUN}`,
        fullName: 'Karyawan Baru',
        email: email('baru'),
        phone: '0812-1111-2222',
        joinDate: '2025-03-01',
        employmentStatus: 'CONTRACT',
        departmentId: lookups.departments.find((d: { code: string }) => d.code === 'GDG').id,
        workLocationId: ids.location,
        managerId: ids.manager,
        createAccount: true,
      });
      expect(res.status).toBe(201);
      const data = res.body.data;
      createdId = data.id;
      expect(data.employeeNo).toBe(`NEW-${RUN_UP}`);
      expect(data.joinDate).toBe('2025-03-01');
      expect(data.account.role.code).toBe('EMPLOYEE');
      expect(data.inviteSent).toBe(true);
      expect(mail.outbox.length).toBe(before + 1);
      expect(mail.outbox.at(-1)!.to).toBe(email('baru'));

      const dup = await api('post', '/employees', tokens.hr).send({
        employeeNo: `NEW-${RUN}`,
        fullName: 'Duplikat',
        joinDate: '2025-03-01',
      });
      expect(dup.status).toBe(409);
      const noEmail = await api('post', '/employees', tokens.hr).send({
        employeeNo: `NE-${RUN}`,
        fullName: 'Tanpa Email',
        joinDate: '2025-03-01',
        createAccount: true,
      });
      expect(noEmail.status).toBe(400);
    });

    it('validasi referensi & siklus atasan', async () => {
      const foreignManager = await api('patch', `/employees/${createdId}`, tokens.hr).send({
        managerId: ids.otherEmployee,
      });
      expect(foreignManager.status).toBe(400);
      expect(foreignManager.body.error.code).toBe('INVALID_REFERENCE');

      // manajer → atasannya karyawan baru, padahal karyawan baru bawahan manajer.
      const cycle = await api('patch', `/employees/${ids.manager}`, tokens.hr).send({
        managerId: createdId,
      });
      expect(cycle.status).toBe(400);
      expect(cycle.body.error.code).toBe('MANAGER_CYCLE');
      expect((await api('patch', `/employees/${createdId}`, tokens.hr).send({})).status).toBe(400);
    });

    it('daftar: paginasi, pencarian, filter, cakupan peran', async () => {
      const all = await api('get', '/employees?pageSize=2', tokens.hr);
      expect(all.status).toBe(200);
      expect(all.body.data).toHaveLength(2);
      expect(all.body.meta.total).toBe(4);

      const search = await api('get', `/employees?search=${encodeURIComponent('baru')}`, tokens.hr);
      expect(search.body.data.map((e: { id: string }) => e.id)).toEqual([createdId]);

      const filtered = await api(
        'get',
        `/employees?employmentStatus=CONTRACT&workLocationId=${ids.location}`,
        tokens.hr,
      );
      expect(filtered.body.meta.total).toBe(1);

      // Manajer: diri sendiri + bawahan langsung + anggota departemen yang dipimpinnya.
      const team = await api('get', '/employees', tokens.manager);
      expect(team.body.data.map((e: { fullName: string }) => e.fullName).sort()).toEqual([
        'Karyawan Baru',
        'Manajer Org',
        'Staf Org',
      ]);
      expect((await api('get', `/employees/${ids.hrEmployee}`, tokens.manager)).status).toBe(404);
      expect((await api('get', '/employees', tokens.employee)).status).toBe(403);
      expect((await api('get', `/employees/${createdId}`, tokens.otherHr)).status).toBe(404);
    });

    it('detail berisi akun, ringkasan absensi & saldo cuti', async () => {
      const res = await api('get', `/employees/${createdId}`, tokens.hr);
      expect(res.status).toBe(200);
      expect(res.body.data.manager.id).toBe(ids.manager);
      expect(res.body.data.account.email).toBe(email('baru'));
      expect(res.body.data.attendanceThisMonth.month).toMatch(/^\d{4}-\d{2}$/);
      expect(Array.isArray(res.body.data.leaveBalances)).toBe(true);
    });

    // ---------------------------------------------------------------- T-03.12
    it('profil saya: hanya field terbatas yang bisa diubah', async () => {
      const me = await api('get', '/employees/me', tokens.employee);
      expect(me.status).toBe(200);
      expect(me.body.data.id).toBe(ids.employee);

      const patch = await api('patch', '/employees/me', tokens.employee).send({
        phone: '0813-9999-0000',
        address: 'Jl. Uji No. 1',
        fullName: 'Ganti Nama',
        employmentStatus: 'PERMANENT',
      });
      expect(patch.status).toBe(200);
      expect(patch.body.data.phone).toBe('0813-9999-0000');
      expect(patch.body.data.fullName).toBe('Staf Org');
      expect((await api('get', '/employees/me', tokens.super)).status).toBe(404);
    });
  });

  // ------------------------------------------------------------------ T-03.05
  describe('dokumen', () => {
    const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), randomBytes(1000)]);

    async function upload(body: Buffer, declaredSize = body.length) {
      const ticket = await api(
        'post',
        `/employees/${ids.employee}/documents/upload-url`,
        tokens.hr,
      ).send({
        type: 'KTP',
        fileName: 'ktp staf.pdf',
        mimeType: 'application/pdf',
        sizeBytes: declaredSize,
      });
      expect(ticket.status).toBe(201);
      const put = await fetch(ticket.body.data.uploadUrl, {
        method: 'PUT',
        headers: ticket.body.data.headers,
        body: new Uint8Array(body),
      });
      expect(put.ok).toBe(true);
      return ticket.body.data.uploadId as string;
    }

    it('validasi tipe & ukuran sebelum unggah', async () => {
      const path = `/employees/${ids.employee}/documents/upload-url`;
      const exe = await api('post', path, tokens.hr).send({
        type: 'KTP',
        fileName: 'virus.exe',
        mimeType: 'application/x-msdownload',
        sizeBytes: 10,
      });
      expect(exe.status).toBe(400);
      const big = await api('post', path, tokens.hr).send({
        type: 'KTP',
        fileName: 'besar.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 6 * 1024 * 1024,
      });
      expect(big.status).toBe(400);
      expect((await api('post', path, tokens.employee).send({})).status).toBe(403);
    });

    it('unggah → konfirmasi → daftar → unduh → hapus', async () => {
      const uploadId = await upload(pdf);
      const confirm = await api('post', `/employees/${ids.employee}/documents`, tokens.hr).send({
        uploadId,
      });
      expect(confirm.status).toBe(201);
      expect(confirm.body.data.sizeBytes).toBe(pdf.length);
      const docId = confirm.body.data.id as string;

      const again = await api('post', `/employees/${ids.employee}/documents`, tokens.hr).send({
        uploadId,
      });
      expect(again.status).toBe(400);

      // Karyawan boleh melihat & mengunduh dokumennya sendiri.
      const own = await api('get', `/employees/${ids.employee}/documents`, tokens.employee);
      expect(own.status).toBe(200);
      expect(own.body.data.map((d: { id: string }) => d.id)).toContain(docId);
      const link = await api(
        'get',
        `/employees/${ids.employee}/documents/${docId}/download`,
        tokens.employee,
      );
      expect(link.status).toBe(200);
      const file = await fetch(link.body.data.url);
      expect(Buffer.from(await file.arrayBuffer()).equals(pdf)).toBe(true);
      expect(file.headers.get('content-disposition')).toContain('ktp staf.pdf');

      // Karyawan lain / perusahaan lain tidak bisa.
      expect(
        (await api('get', `/employees/${ids.hrEmployee}/documents`, tokens.employee)).status,
      ).toBe(404);
      expect(
        (await api('get', `/employees/${ids.employee}/documents`, tokens.otherHr)).status,
      ).toBe(404);

      const objectCount = s3.objects.size;
      expect(
        (await api('delete', `/employees/${ids.employee}/documents/${docId}`, tokens.hr)).status,
      ).toBe(204);
      expect(s3.objects.size).toBe(objectCount - 1);
    });

    it('file yang tidak sesuai tiket ditolak & dihapus', async () => {
      const uploadId = await upload(pdf, 500); // tiket 500 byte, file sebenarnya lebih besar
      const before = s3.objects.size;
      const res = await api('post', `/employees/${ids.employee}/documents`, tokens.hr).send({
        uploadId,
      });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('UPLOAD_MISMATCH');
      expect(s3.objects.size).toBe(before - 1);
    });
  });

  // ------------------------------------------------------------------ T-03.06
  describe('impor Excel', () => {
    const no = (n: number) => `IMP${n}${RUN_UP}`;
    const rows = () => [
      // valid; atasan di file yang sama (baris 3)
      [
        no(1),
        'Impor Satu',
        email('imp1'),
        '',
        'L',
        '1990-05-01',
        '',
        '2025-01-02',
        'TETAP',
        'GDG',
        'Staf',
        'Kantor Pusat',
        no(2),
      ],
      // valid; tanggal sebagai sel tanggal Excel, atasan karyawan lama
      [
        no(2),
        'Impor Dua',
        '',
        '',
        'p',
        '',
        '',
        new Date(Date.UTC(2025, 0, 3)),
        'kontrak',
        '',
        '',
        '',
        `M${RUN_UP}`,
      ],
      // NIK duplikat dengan baris 2
      [no(1), 'Impor Ganda', '', '', '', '', '', '2025-01-02', 'TETAP', '', '', '', ''],
      // tanggal salah, departemen & status tidak dikenal
      [no(4), 'Impor Empat', '', '', 'X', '', '', '2025-02-30', 'HARIAN', 'ZZZ', '', '', ''],
      // atasan tidak ada
      [no(5), 'Impor Lima', '', '', '', '', '', '2025-01-02', 'MAGANG', '', '', '', 'TIDAKADA'],
      // NIK sudah terdaftar + departemen tidak dikenal: keduanya dilaporkan
      [`E${RUN_UP}`, 'Sudah Ada', '', '', '', '', '', '2025-01-02', 'TETAP', 'ZZZ', '', '', ''],
    ];

    it('template bisa diunduh dan berisi semua kolom', async () => {
      const res = await api('get', '/employees/import/template', tokens.hr)
        .buffer(true)
        .parse(binaryParser);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('spreadsheetml');
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(res.body as ExcelJS.Buffer);
      const headers = (workbook.worksheets[0]!.getRow(1).values as string[]).slice(1);
      expect(headers).toEqual(EMPLOYEE_IMPORT_COLUMNS.map((c) => c.header));
      expect((await api('get', '/employees/import/template', tokens.manager)).status).toBe(403);
    });

    it('menolak file non-Excel', async () => {
      const res = await api('post', '/employees/import', tokens.hr).attach(
        'file',
        Buffer.from('a,b\n1,2'),
        'data.csv',
      );
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_FILE_TYPE');
      expect((await api('post', '/employees/import', tokens.hr)).status).toBe(400);
    });

    it('uji coba (dry run) melaporkan error per baris tanpa menyimpan', async () => {
      const res = await api('post', '/employees/import?dryRun=true', tokens.hr).attach(
        'file',
        await xlsx(rows()),
        'karyawan.xlsx',
      );
      expect(res.status).toBe(202);
      const status = await waitForImport(res.body.data.jobId);
      expect(status.state).toBe('completed');
      const result = status.result;
      expect(result).toMatchObject({ dryRun: true, totalRows: 6, created: 2, failedRows: 4 });
      const fieldsByRow = (row: number) =>
        result.errors
          .filter((e: { row: number }) => e.row === row)
          .map((e: { field: string }) => e.field)
          .sort();
      expect(fieldsByRow(4)).toEqual(['employeeNo']);
      expect(fieldsByRow(5)).toEqual(['departmentCode', 'employmentStatus', 'gender', 'joinDate']);
      expect(fieldsByRow(6)).toEqual(['managerEmployeeNo']);
      expect(fieldsByRow(7)).toEqual(['departmentCode', 'employeeNo']);
      expect(await prisma.employee.count({ where: { employeeNo: no(2) } })).toBe(0);

      // Job milik pengguna lain tidak terlihat.
      expect(
        (await api('get', `/employees/import/${res.body.data.jobId}`, tokens.otherHr)).status,
      ).toBe(404);
    });

    it('impor sungguhan + akun + laporan error', async () => {
      const before = mail.outbox.length;
      const res = await api('post', '/employees/import?createAccounts=true', tokens.hr).attach(
        'file',
        await xlsx(rows()),
        'karyawan.xlsx',
      );
      expect(res.status).toBe(202);
      const status = await waitForImport(res.body.data.jobId);
      expect(status.result).toMatchObject({
        dryRun: false,
        created: 2,
        accountsCreated: 1,
        failedRows: 4,
      });
      expect(mail.outbox.length).toBe(before + 1);

      const one = await prisma.employee.findFirst({
        where: { employeeNo: no(1), companyId: ids.company },
        include: { manager: true, department: true, position: true, user: true },
      });
      expect(one?.manager?.employeeNo).toBe(no(2));
      expect(one?.department?.code).toBe('GDG');
      expect(one?.position?.name).toBe('Staf');
      expect(one?.gender).toBe('MALE');
      expect(one?.user?.email).toBe(email('imp1'));
      const two = await prisma.employee.findFirst({
        where: { employeeNo: no(2) },
        include: { manager: true },
      });
      expect(two?.employmentStatus).toBe('CONTRACT');
      expect(two?.joinDate.toISOString().slice(0, 10)).toBe('2025-01-03');
      expect(two?.manager?.id).toBe(ids.manager);

      const report = await api('get', `/employees/import/${res.body.data.jobId}/errors`, tokens.hr)
        .buffer(true)
        .parse(binaryParser);
      expect(report.status).toBe(200);
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(report.body as ExcelJS.Buffer);
      expect(workbook.worksheets[0]!.rowCount).toBe(1 + status.result.errors.length);
    });

    it('kolom wajib hilang → impor gagal dengan pesan jelas', async () => {
      const res = await api('post', '/employees/import', tokens.hr).attach(
        'file',
        await xlsx([['x']], ['Kolom Asing']),
        'salah.xlsx',
      );
      const status = await waitForImport(res.body.data.jobId);
      expect(status.state).toBe('failed');
      expect(status.failedReason).toContain('Kolom wajib tidak ditemukan');
    });
  });

  // ------------------------------------------------------------------ T-03.07
  describe('nonaktifkan karyawan', () => {
    it('mencabut akses login, perangkat, data wajah & mengalihkan bawahan', async () => {
      // Siapkan: manajer punya perangkat, template wajah, dan sesi login.
      await prisma.device.create({
        data: { employeeId: ids.manager, fingerprint: `fp-${RUN}`, name: 'HP Manajer' },
      });
      await prisma.faceEnrollment.create({
        data: {
          employeeId: ids.manager,
          status: 'ACTIVE',
          modelVersion: 'uji',
          qualityScore: 0.9,
          photoCount: 1,
          templates: {
            create: {
              employeeId: ids.manager,
              embeddingEnc: new Uint8Array([1, 2, 3]),
              keyId: 'uji',
              qualityScore: 0.9,
            },
          },
        },
      });
      await prisma.employee.update({ where: { id: ids.manager }, data: { faceStatus: 'ACTIVE' } });

      const self = await api('post', `/employees/${ids.hrEmployee}/deactivate`, tokens.hr);
      expect(self.status).toBe(400);

      const res = await api('post', `/employees/${ids.manager}/deactivate`, tokens.hr);
      expect(res.status).toBe(200);
      expect(res.body.data.isActive).toBe(false);
      expect(res.body.data.faceStatus).toBe('NOT_ENROLLED');
      expect(res.body.data.summary).toMatchObject({
        accountDisabled: true,
        faceTemplatesDeleted: 1,
        devicesRemoved: 1,
      });
      expect(res.body.data.summary.subordinatesReassigned).toBeGreaterThanOrEqual(3);

      expect(await prisma.faceTemplate.count({ where: { employeeId: ids.manager } })).toBe(0);
      expect(await prisma.faceEnrollment.count({ where: { employeeId: ids.manager } })).toBe(0);
      const department = await prisma.department.findFirst({
        where: { companyId: ids.company, code: 'OPS' },
      });
      expect(department?.headEmployeeId).toBeNull();

      // Token lama tidak berlaku lagi & login ditolak.
      expect((await api('get', '/auth/me', tokens.manager)).status).toBe(401);
      const login = await http()
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', nextIp())
        .send({ identifier: email('manajer'), password: PASSWORD });
      expect(login.status).toBe(401);

      // Tidak muncul di daftar aktif, muncul di daftar nonaktif.
      const active = await api('get', '/employees?search=Manajer', tokens.hr);
      expect(active.body.meta.total).toBe(0);
      const inactive = await api('get', '/employees?status=inactive', tokens.hr);
      expect(inactive.body.data.map((e: { id: string }) => e.id)).toContain(ids.manager);

      expect(
        (await api('patch', `/employees/${ids.manager}`, tokens.hr).send({ fullName: 'X' })).status,
      ).toBe(400);
      expect((await api('post', `/employees/${ids.manager}/deactivate`, tokens.hr)).status).toBe(
        400,
      );

      const back = await api('post', `/employees/${ids.manager}/reactivate`, tokens.hr);
      expect(back.status).toBe(200);
      expect(back.body.data.isActive).toBe(true);
      expect(back.body.data.account.isActive).toBe(false);
    });
  });
});
