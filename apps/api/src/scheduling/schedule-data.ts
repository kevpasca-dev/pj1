import type { Prisma } from '@hris/database';
import { dateKey, dateValue } from '../common/dates.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { AssignmentInfo, HolidayInfo, ShiftInfo } from './schedule-core.js';
import { SHIFT_SELECT } from './shifts.service.js';

const ASSIGNMENT_SELECT = {
  id: true,
  employeeId: true,
  startDate: true,
  endDate: true,
  cycleAnchorDate: true,
  schedule: {
    select: {
      id: true,
      name: true,
      cycleDays: true,
      days: { select: { dayIndex: true, shift: { select: SHIFT_SELECT } } },
    },
  },
} satisfies Prisma.ScheduleAssignmentSelect;

type AssignmentRecord = Prisma.ScheduleAssignmentGetPayload<{ select: typeof ASSIGNMENT_SELECT }>;

function toAssignmentInfo(record: AssignmentRecord): AssignmentInfo {
  const days: (ShiftInfo | null)[] = Array.from({ length: record.schedule.cycleDays }, () => null);
  for (const day of record.schedule.days) {
    if (day.dayIndex < days.length) days[day.dayIndex] = day.shift;
  }
  return {
    id: record.id,
    startDate: dateKey(record.startDate),
    endDate: record.endDate ? dateKey(record.endDate) : null,
    cycleAnchorDate: dateKey(record.cycleAnchorDate),
    schedule: {
      id: record.schedule.id,
      name: record.schedule.name,
      cycleDays: record.schedule.cycleDays,
      days,
    },
  };
}

/** Penugasan per karyawan yang beririsan dengan rentang [from, to]. */
export async function loadAssignments(
  prisma: PrismaService,
  employeeIds: string[],
  from: string,
  to: string,
): Promise<Map<string, AssignmentInfo[]>> {
  const result = new Map<string, AssignmentInfo[]>(employeeIds.map((id) => [id, []]));
  if (employeeIds.length === 0) return result;
  const records = await prisma.scheduleAssignment.findMany({
    where: {
      employeeId: { in: employeeIds },
      startDate: { lte: dateValue(to) },
      OR: [{ endDate: null }, { endDate: { gte: dateValue(from) } }],
    },
    select: ASSIGNMENT_SELECT,
    orderBy: { startDate: 'asc' },
  });
  for (const record of records) result.get(record.employeeId)?.push(toAssignmentInfo(record));
  return result;
}

/** Hari libur per perusahaan dalam rentang [from, to]; kunci peta = "companyId|YYYY-MM-DD". */
export async function loadHolidays(
  prisma: PrismaService,
  companyIds: string[],
  from: string,
  to: string,
): Promise<Map<string, HolidayInfo>> {
  const holidays = await prisma.holiday.findMany({
    where: { companyId: { in: companyIds }, date: { gte: dateValue(from), lte: dateValue(to) } },
    select: { companyId: true, date: true, name: true, type: true },
  });
  return new Map(
    holidays.map((h) => [`${h.companyId}|${dateKey(h.date)}`, { name: h.name, type: h.type }]),
  );
}

/** Tanggal WFH khusus per karyawan; kunci = "employeeId|YYYY-MM-DD". */
export async function loadRemoteDays(
  prisma: PrismaService,
  employeeIds: string[],
  from: string,
  to: string,
): Promise<Set<string>> {
  if (employeeIds.length === 0) return new Set();
  const days = await prisma.remoteWorkDay.findMany({
    where: { employeeId: { in: employeeIds }, date: { gte: dateValue(from), lte: dateValue(to) } },
    select: { employeeId: true, date: true },
  });
  return new Set(days.map((d) => `${d.employeeId}|${dateKey(d.date)}`));
}
