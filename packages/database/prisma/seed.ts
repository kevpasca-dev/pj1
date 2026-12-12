/**
 * Seed data demo (idempotent: aman dijalankan berulang kali).
 *   pnpm --filter @hris/database db:seed
 *
 * Membuat: perusahaan demo, peran & izin, super admin, 3 lokasi, 5 departemen,
 * 5 jabatan, 4 shift, pola jadwal 5 hari kerja, 30 karyawan + akun, jenis & saldo cuti,
 * alur persetujuan, dan hari libur nasional bertanggal tetap.
 */
import 'dotenv/config';
import { hash } from '@node-rs/argon2';
import { Role, passwordSchema } from '@hris/shared';
import { createPrismaClient } from '../src/client.js';
import { syncPermissionsAndSystemRoles } from '../src/rbac-sync.js';
import {
  DEMO_COMPANY,
  DEMO_DEPARTMENTS,
  DEMO_LEAVE_TYPES,
  DEMO_LOCATIONS,
  DEMO_POSITIONS,
  DEMO_SHIFTS,
  buildDemoEmployees,
  dateOnly,
  fixedNationalHolidays,
} from './seed-data.js';

const SUPER_ADMIN_EMAIL = 'superadmin@demo.hris.local';
const KIOSK_EMAIL = 'kiosk.hq@demo.hris.local';

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL belum diset');

  const password = process.env.SEED_DEFAULT_PASSWORD;
  if (!password) {
    throw new Error('SEED_DEFAULT_PASSWORD belum diset (lihat packages/database/.env.example)');
  }
  const strength = passwordSchema.safeParse(password);
  if (!strength.success) {
    // Mis. nilai mengandung "#" tanpa tanda kutip di .env terpotong menjadi komentar oleh dotenv.
    throw new Error(
      `SEED_DEFAULT_PASSWORD tidak memenuhi aturan password (${strength.error.issues[0]?.message}). ` +
        'Bila mengandung "#", apit nilainya dengan tanda kutip di .env.',
    );
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Seed data demo tidak boleh dijalankan di production');
  }

  const prisma = createPrismaClient({ connectionString });
  // Parameter OWASP untuk Argon2id: m=19 MiB, t=2, p=1. Satu hash dipakai semua akun demo.
  const passwordHash = await hash(password, { memoryCost: 19_456, timeCost: 2, parallelism: 1 });
  const currentYear = new Date().getUTCFullYear();

  try {
    // --- Izin & peran sistem (izin dikembalikan ke default) --------------------
    const roleIds = await syncPermissionsAndSystemRoles(prisma, {
      resetSystemRolePermissions: true,
    });

    // --- Perusahaan & struktur organisasi -------------------------------------
    const company = await prisma.company.upsert({
      where: { code: DEMO_COMPANY.code },
      update: {},
      create: { ...DEMO_COMPANY, settings: {} },
    });

    const locationIds = new Map<string, string>();
    for (const { key, ...location } of DEMO_LOCATIONS) {
      const existing = await prisma.workLocation.findFirst({
        where: { companyId: company.id, name: location.name },
      });
      const saved = existing
        ? await prisma.workLocation.update({ where: { id: existing.id }, data: location })
        : await prisma.workLocation.create({ data: { ...location, companyId: company.id } });
      locationIds.set(key, saved.id);
    }

    const departmentIds = new Map<string, string>();
    for (const department of DEMO_DEPARTMENTS) {
      const saved = await prisma.department.upsert({
        where: { companyId_code: { companyId: company.id, code: department.code } },
        update: { name: department.name },
        create: { ...department, companyId: company.id },
      });
      departmentIds.set(department.code, saved.id);
    }

    const positionIds = new Map<string, string>();
    for (const position of DEMO_POSITIONS) {
      const saved = await prisma.position.upsert({
        where: { companyId_name: { companyId: company.id, name: position.name } },
        update: { level: position.level },
        create: { ...position, companyId: company.id },
      });
      positionIds.set(position.name, saved.id);
    }

    // --- Shift & pola jadwal ---------------------------------------------------
    const shiftIds = new Map<string, string>();
    for (const shift of DEMO_SHIFTS) {
      const saved = await prisma.shift.upsert({
        where: { companyId_code: { companyId: company.id, code: shift.code } },
        update: { ...shift },
        create: { ...shift, companyId: company.id },
      });
      shiftIds.set(shift.code, saved.id);
    }

    const scheduleName = '5 Hari Kerja (Senin–Jumat)';
    const schedule =
      (await prisma.workSchedule.findFirst({
        where: { companyId: company.id, name: scheduleName },
      })) ??
      (await prisma.workSchedule.create({
        data: { companyId: company.id, name: scheduleName, cycleDays: 7 },
      }));
    for (let dayIndex = 0; dayIndex < 7; dayIndex++) {
      // dayIndex 0 = Senin … 6 = Minggu; Sabtu & Minggu libur.
      const shiftId = dayIndex < 5 ? shiftIds.get('REG')! : null;
      await prisma.workScheduleDay.upsert({
        where: { scheduleId_dayIndex: { scheduleId: schedule.id, dayIndex } },
        update: { shiftId },
        create: { scheduleId: schedule.id, dayIndex, shiftId },
      });
    }

    // --- Hari libur -------------------------------------------------------------
    for (const year of [currentYear, currentYear + 1]) {
      for (const holiday of fixedNationalHolidays(year)) {
        await prisma.holiday.upsert({
          where: { companyId_date: { companyId: company.id, date: holiday.date } },
          update: { name: holiday.name },
          create: { ...holiday, companyId: company.id, type: 'NATIONAL' },
        });
      }
    }

    // --- Jenis cuti -------------------------------------------------------------
    const leaveTypeIds = new Map<string, { id: string; quota: number | null }>();
    for (const leaveType of DEMO_LEAVE_TYPES) {
      const saved = await prisma.leaveType.upsert({
        where: { companyId_code: { companyId: company.id, code: leaveType.code } },
        update: { name: leaveType.name },
        create: { ...leaveType, companyId: company.id },
      });
      leaveTypeIds.set(leaveType.code, { id: saved.id, quota: leaveType.annualQuota });
    }

    // --- Karyawan & akun ---------------------------------------------------------
    const employees = buildDemoEmployees(30);
    const employeeIds = new Map<string, string>();
    for (const seed of employees) {
      const data = {
        fullName: seed.fullName,
        email: seed.email,
        gender: seed.gender,
        joinDate: seed.joinDate,
        employmentStatus: 'PERMANENT' as const,
        departmentId: departmentIds.get(seed.departmentCode)!,
        positionId: positionIds.get(seed.positionName)!,
        workLocationId: locationIds.get(seed.locationKey)!,
      };
      const employee = await prisma.employee.upsert({
        where: { companyId_employeeNo: { companyId: company.id, employeeNo: seed.employeeNo } },
        update: data,
        create: { ...data, companyId: company.id, employeeNo: seed.employeeNo },
      });
      employeeIds.set(seed.employeeNo, employee.id);

      await prisma.user.upsert({
        where: { email: seed.email },
        update: { roleId: roleIds.get(seed.role)!, employeeId: employee.id },
        create: {
          email: seed.email,
          passwordHash,
          roleId: roleIds.get(seed.role)!,
          employeeId: employee.id,
        },
      });

      // Pola jadwal 5 hari kerja sejak awal tahun berjalan.
      const assignmentStart = dateOnly(currentYear, 1, 1);
      const hasAssignment = await prisma.scheduleAssignment.findFirst({
        where: { employeeId: employee.id, scheduleId: schedule.id },
      });
      if (!hasAssignment) {
        await prisma.scheduleAssignment.create({
          data: {
            employeeId: employee.id,
            scheduleId: schedule.id,
            startDate: assignmentStart,
            // Senin acuan untuk siklus 7 hari (dayIndex 0 = Senin).
            cycleAnchorDate: dateOnly(2024, 1, 1),
          },
        });
      }

      // Saldo cuti tahun berjalan untuk jenis cuti yang berkuota tahunan rutin.
      const annual = leaveTypeIds.get('TAHUNAN')!;
      await prisma.leaveBalance.upsert({
        where: {
          employeeId_leaveTypeId_year: {
            employeeId: employee.id,
            leaveTypeId: annual.id,
            year: currentYear,
          },
        },
        update: {},
        create: {
          employeeId: employee.id,
          leaveTypeId: annual.id,
          year: currentYear,
          entitled: annual.quota ?? 0,
        },
      });
    }

    // Kepala departemen & atasan langsung.
    for (const seed of employees) {
      const head = employees.find(
        (e) => e.departmentCode === seed.departmentCode && e.isDepartmentHead,
      )!;
      const employeeId = employeeIds.get(seed.employeeNo)!;
      if (seed.isDepartmentHead) {
        await prisma.department.update({
          where: { id: departmentIds.get(seed.departmentCode)! },
          data: { headEmployeeId: employeeId },
        });
        await prisma.employee.update({ where: { id: employeeId }, data: { managerId: null } });
      } else {
        await prisma.employee.update({
          where: { id: employeeId },
          data: { managerId: employeeIds.get(head.employeeNo)! },
        });
      }
    }

    // --- Super admin (tanpa data karyawan) --------------------------------------
    await prisma.user.upsert({
      where: { email: SUPER_ADMIN_EMAIL },
      update: { roleId: roleIds.get(Role.SUPER_ADMIN)! },
      create: { email: SUPER_ADMIN_EMAIL, passwordHash, roleId: roleIds.get(Role.SUPER_ADMIN)! },
    });

    // --- Akun kiosk Kantor Pusat (tablet absen bersama, tanpa data karyawan) ------
    await prisma.user.upsert({
      where: { email: KIOSK_EMAIL },
      update: { roleId: roleIds.get(Role.KIOSK)!, kioskLocationId: locationIds.get('HQ')! },
      create: {
        email: KIOSK_EMAIL,
        passwordHash,
        roleId: roleIds.get(Role.KIOSK)!,
        kioskLocationId: locationIds.get('HQ')!,
      },
    });

    // --- Alur persetujuan --------------------------------------------------------
    const flows = [
      { requestType: 'LEAVE', name: 'Cuti: atasan → HR', steps: ['DIRECT_MANAGER', 'HR'] },
      { requestType: 'OVERTIME', name: 'Lembur: atasan', steps: ['DIRECT_MANAGER'] },
      {
        requestType: 'ATTENDANCE_CORRECTION',
        name: 'Koreksi absensi: atasan → HR',
        steps: ['DIRECT_MANAGER', 'HR'],
      },
      {
        requestType: 'ATTENDANCE_FALLBACK',
        name: 'Absen cadangan: atasan',
        steps: ['DIRECT_MANAGER'],
      },
      { requestType: 'FACE_ENROLLMENT', name: 'Pendaftaran wajah: HR', steps: ['HR'] },
    ] as const;
    for (const flow of flows) {
      const saved = await prisma.approvalFlow.upsert({
        where: { companyId_requestType: { companyId: company.id, requestType: flow.requestType } },
        update: { name: flow.name },
        create: { companyId: company.id, requestType: flow.requestType, name: flow.name },
      });
      await prisma.approvalFlowStep.deleteMany({ where: { flowId: saved.id } });
      await prisma.approvalFlowStep.createMany({
        data: flow.steps.map((step, index) => ({
          flowId: saved.id,
          stepOrder: index + 1,
          approverType: step === 'HR' ? ('ROLE' as const) : ('DIRECT_MANAGER' as const),
          roleId: step === 'HR' ? roleIds.get(Role.HR_ADMIN)! : null,
        })),
      });
    }

    const counts = {
      perusahaan: await prisma.company.count(),
      lokasi: await prisma.workLocation.count(),
      departemen: await prisma.department.count(),
      karyawan: await prisma.employee.count(),
      akun: await prisma.user.count(),
      shift: await prisma.shift.count(),
      hariLibur: await prisma.holiday.count(),
      izin: await prisma.permission.count(),
    };
    console.warn('Seed selesai:', counts);
    console.warn(`Login demo: ${SUPER_ADMIN_EMAIL} (password = SEED_DEFAULT_PASSWORD)`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
