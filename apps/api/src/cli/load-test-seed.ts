/**
 * Data uji beban k6 (T-11.05): perusahaan terpisah berisi N karyawan dengan wajah terdaftar
 * (gambar uji SINTETIS, bukan foto wajah) + frame liveness per karyawan untuk `load/k6/checkin.js`.
 *
 *   FACE_ENGINE=synthetic API harus sudah berjalan, lalu:
 *   LOAD_API_URL=http://localhost:4000/api/v1 LOAD_USERS=200 pnpm --filter @hris/api load:seed
 *
 * Pendaftaran wajah lewat HTTP memakai X-Forwarded-For berbeda per karyawan (meniru perangkat
 * berbeda); jalankan dari host yang dipercaya `TRUST_PROXY` (bawaan: loopback) agar rate limit
 * per IP tidak memblokir proses seeding.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join, resolve } from 'node:path';
import { createPrismaClient } from '@hris/database';
import { FACE_CONSENT_VERSION } from '@hris/shared';
import { hash } from '@node-rs/argon2';
import { makeTestImage } from '../face/testing/face-images.js';

for (const file of ['.env.local', '.env']) if (existsSync(file)) process.loadEnvFile(file);

const API = (process.env.LOAD_API_URL ?? 'http://localhost:4000/api/v1').replace(/\/$/, '');
const COUNT = Number(process.env.LOAD_USERS ?? 200);
const OUT = resolve(process.env.LOAD_OUT_DIR ?? '../../load/data');
const HQ = { latitude: -6.175392, longitude: 106.827153 };
const TZ = 'Asia/Jakarta';
const LABELS = ['NEUTRAL', 'TURN_LEFT', 'TURN_RIGHT', 'BLINK', 'SMILE'] as const;

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL wajib diisi');
if (!Number.isInteger(COUNT) || COUNT < 1 || COUNT > 5000) {
  throw new Error('LOAD_USERS harus 1–5000');
}

const ip = (i: number) => `10.${100 + (i >> 16)}.${(i >> 8) & 255}.${i & 255}`;

async function api(path: string, init: RequestInit & { token?: string; i?: number }) {
  const headers = new Headers(init.headers);
  if (init.token) headers.set('Authorization', `Bearer ${init.token}`);
  headers.set('X-Forwarded-For', ip(init.i ?? 0));
  headers.set('User-Agent', 'hris-load-seed');
  const res = await fetch(`${API}${path}`, { ...init, headers });
  const body = (await res.json().catch(() => null)) as { data?: unknown; message?: string } | null;
  if (!res.ok) throw new Error(`${path} → ${res.status} ${body?.message ?? ''}`);
  return body?.data as Record<string, unknown>;
}

const prisma = createPrismaClient({ connectionString: process.env.DATABASE_URL, poolMax: 2 });
try {
  const run = randomBytes(3).toString('hex').toUpperCase();
  const password = `Load-${randomBytes(9).toString('base64url')}7a`;
  const passwordHash = await hash(password, { memoryCost: 19_456, timeCost: 2, parallelism: 1 });
  const roles = new Map(
    (await prisma.role.findMany({ where: { companyId: null } })).map((r) => [r.code, r.id]),
  );
  if (!roles.size) throw new Error('Peran sistem belum ada: jalankan API sekali atau `db:seed`.');

  const company = await prisma.company.create({
    data: { name: `PT Uji Beban ${run}`, code: `LOAD${run}`, timezone: TZ },
  });
  const location = await prisma.workLocation.create({
    data: { companyId: company.id, name: 'Kantor Uji Beban', ...HQ, radiusM: 300, timezone: TZ },
  });
  const shift = await prisma.shift.create({
    data: {
      companyId: company.id,
      name: 'Reguler',
      code: 'REG',
      startMinute: 480,
      endMinute: 1020,
    },
  });
  const schedule = await prisma.workSchedule.create({
    data: {
      companyId: company.id,
      name: 'Tiap hari',
      days: {
        create: Array.from({ length: 7 }, (_, dayIndex) => ({ dayIndex, shiftId: shift.id })),
      },
    },
  });

  const email = (name: string) => `${name}.${run.toLowerCase()}@load.hris.local`;
  const hrEmployee = await prisma.employee.create({
    data: {
      companyId: company.id,
      employeeNo: `LH${run}`,
      fullName: 'HR Uji Beban',
      joinDate: new Date('2024-01-01'),
      workLocationId: location.id,
    },
  });
  await prisma.user.create({
    data: {
      email: email('hr'),
      passwordHash,
      roleId: roles.get('HR_ADMIN')!,
      employeeId: hrEmployee.id,
    },
  });

  const users: { email: string; employeeId: string; seed: number }[] = [];
  for (let i = 0; i < COUNT; i++) {
    const employee = await prisma.employee.create({
      data: {
        companyId: company.id,
        employeeNo: `L${String(i).padStart(4, '0')}${run}`,
        fullName: `Karyawan Beban ${i + 1}`,
        joinDate: new Date('2024-01-01'),
        workLocationId: location.id,
        scheduleAssignments: {
          create: {
            scheduleId: schedule.id,
            startDate: new Date('2024-01-01'),
            cycleAnchorDate: new Date('2024-01-01'),
          },
        },
      },
    });
    const userEmail = email(`k${i}`);
    await prisma.user.create({
      data: {
        email: userEmail,
        passwordHash,
        roleId: roles.get('EMPLOYEE')!,
        employeeId: employee.id,
      },
    });
    users.push({ email: userEmail, employeeId: employee.id, seed: 5000 + i });
  }

  // Daftarkan wajah sintetis lewat API (persetujuan + 3 foto), 4 paralel.
  const login = await api('/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: email('hr'), password }),
  });
  const token = login.accessToken as string;
  mkdirSync(join(OUT, 'frames'), { recursive: true });
  let next = 0;
  async function worker() {
    while (next < users.length) {
      const i = next++;
      const { employeeId, seed } = users[i]!;
      await api('/face/consent', {
        method: 'POST',
        token,
        i: i + 1,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ version: FACE_CONSENT_VERSION, employeeId }),
      });
      const form = new FormData();
      form.set('poses', 'FRONT,LEFT,RIGHT');
      form.set('employeeId', employeeId);
      for (let p = 0; p < 3; p++) {
        const photo = await makeTestImage({
          seed,
          noiseSeed: seed * 10 + p,
          width: 360,
          height: 360,
        });
        form.append(
          'photos',
          new Blob([new Uint8Array(photo)], { type: 'image/png' }),
          `foto-${p}.png`,
        );
      }
      await api('/face/enroll', { method: 'POST', token, i: i + 1, body: form });
      // Frame liveness: kecerahan/derau berbeda per label agar tidak dianggap foto statis.
      for (const [n, label] of LABELS.entries()) {
        const frame = await makeTestImage({
          seed,
          noiseSeed: seed * 100 + n,
          brightness: 124 + n * 6,
          width: 360,
          height: 360,
          turn: label === 'TURN_LEFT' ? 'LEFT' : label === 'TURN_RIGHT' ? 'RIGHT' : undefined,
        });
        writeFileSync(join(OUT, 'frames', `${i}-${label}.png`), frame);
      }
      if ((i + 1) % 25 === 0) console.warn(`wajah terdaftar: ${i + 1}/${users.length}`);
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));

  // Password uji ada di berkas data (di-gitignore), tidak dicetak ke log.
  writeFileSync(
    join(OUT, 'users.json'),
    JSON.stringify(
      { run, companyId: company.id, location: HQ, password, users: users.map(({ email: e }) => e) },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ run, companyId: company.id, users: users.length, out: OUT }));
} finally {
  await prisma.$disconnect();
}
