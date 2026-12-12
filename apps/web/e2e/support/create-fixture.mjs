// Dibuat terpisah (ESM murni) karena loader Playwright mentranspilasi paket workspace ke CJS.
// Jalankan: node e2e/support/create-fixture.mjs <fixture.json> <lat> <lon>
import { writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { createPrismaClient, syncPermissionsAndSystemRoles } from '@hris/database';
import { hash } from '@node-rs/argon2';

const [FIXTURE_FILE, lat, lon] = process.argv.slice(2);
const HQ = { latitude: Number(lat), longitude: Number(lon) };
const TZ = 'Asia/Jakarta';

/**
 * Data uji E2E browser (T-11.04): perusahaan terpisah per run berisi HR, manajer, dan staf
 * (atasan langsung = manajer), lokasi kantor, jadwal 7 hari, PIN absen staf, dan jenis izin
 * tanpa kuota. Tidak menyentuh data seed.
 */
async function main() {
  const prisma = createPrismaClient({ connectionString: process.env.DATABASE_URL, poolMax: 1 });
  try {
    await syncPermissionsAndSystemRoles(prisma);
    const run = randomBytes(4).toString('hex');
    const RUN = run.toUpperCase();
    const password = `E2e-${randomBytes(9).toString('base64url')}9a`;
    const pin = String(100_000 + (randomBytes(3).readUIntBE(0, 3) % 900_000));
    const passwordHash = await hash(password, { memoryCost: 19_456, timeCost: 2, parallelism: 1 });

    const roles = new Map(
      (await prisma.role.findMany({ where: { companyId: null } })).map((r) => [r.code, r.id]),
    );
    const company = await prisma.company.create({
      data: { name: `PT Uji Browser ${RUN}`, code: `PW${RUN}`, timezone: TZ },
    });
    const location = await prisma.workLocation.create({
      data: {
        companyId: company.id,
        name: 'Kantor Uji Browser',
        ...HQ,
        radiusM: 200,
        timezone: TZ,
      },
    });
    const employee = (no, fullName, extra = {}) =>
      prisma.employee.create({
        data: {
          companyId: company.id,
          employeeNo: `${no}${RUN}`,
          fullName,
          joinDate: new Date('2024-01-01'),
          workLocationId: location.id,
          ...extra,
        },
      });
    const hr = await employee('PH', `HR Browser ${RUN}`);
    const manager = await employee('PM', `Manajer Browser ${RUN}`);
    const staff = await employee('PS', `Staf Browser ${RUN}`, {
      managerId: manager.id,
      attendancePinHash: await hash(pin),
    });

    const email = (name) => `${name}.${run}@e2e-browser.hris.local`;
    const users = {
      hr: { email: email('hr'), name: hr.fullName, employeeId: hr.id, role: 'HR_ADMIN' },
      manager: {
        email: email('manajer'),
        name: manager.fullName,
        employeeId: manager.id,
        role: 'MANAGER',
      },
      staff: { email: email('staf'), name: staff.fullName, employeeId: staff.id, role: 'EMPLOYEE' },
    };
    for (const u of Object.values(users)) {
      await prisma.user.create({
        data: { email: u.email, passwordHash, roleId: roles.get(u.role), employeeId: u.employeeId },
      });
    }

    // Jadwal setiap hari dengan shift 9 jam yang mulai ±30 menit dari SEKARANG (zona perusahaan),
    // agar jendela check-in selalu terbuka kapan pun uji dijalankan (shift tetap 08.00 membuat
    // check-in dini hari ditolak TOO_EARLY, mis. runner CI yang berjalan malam hari).
    const [hh, mm] = new Intl.DateTimeFormat('en-GB', {
      timeZone: TZ,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .format(new Date())
      .split(':')
      .map(Number);
    const startMinute = (Math.ceil((hh * 60 + mm + 30) / 15) * 15) % 1440;
    const shift = await prisma.shift.create({
      data: {
        companyId: company.id,
        name: 'Uji',
        code: 'REG',
        startMinute,
        endMinute: (startMinute + 540) % 1440,
        crossesMidnight: startMinute + 540 >= 1440,
      },
    });
    const schedule = await prisma.workSchedule.create({
      data: {
        companyId: company.id,
        name: 'Tiap hari',
        cycleDays: 7,
        days: {
          create: Array.from({ length: 7 }, (_, dayIndex) => ({ dayIndex, shiftId: shift.id })),
        },
      },
    });
    for (const employeeId of [hr.id, manager.id, staff.id]) {
      await prisma.scheduleAssignment.create({
        data: {
          employeeId,
          scheduleId: schedule.id,
          startDate: new Date('2024-01-01'),
          cycleAnchorDate: new Date('2024-01-01'),
        },
      });
    }
    const leaveTypeName = 'Izin Keperluan Pribadi';
    await prisma.leaveType.create({
      data: {
        companyId: company.id,
        code: 'IZIN',
        name: leaveTypeName,
        attendanceStatus: 'PERMIT',
      },
    });

    const fixture = {
      run,
      companyId: company.id,
      password,
      pin,
      users: {
        hr: { email: users.hr.email, name: users.hr.name, employeeId: hr.id },
        manager: { email: users.manager.email, name: users.manager.name, employeeId: manager.id },
        staff: { email: users.staff.email, name: users.staff.name, employeeId: staff.id },
      },
      leaveTypeName,
    };
    writeFileSync(FIXTURE_FILE, JSON.stringify(fixture, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

await main();
