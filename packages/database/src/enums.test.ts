import * as shared from '@hris/shared';
import { describe, expect, it } from 'vitest';
import * as prismaEnums from './generated/prisma/enums.js';

/**
 * Enum di schema.prisma dan di @hris/shared harus identik; kalau tidak,
 * nilai yang valid di frontend bisa ditolak database (atau sebaliknya).
 */
const SHARED_ENUMS = [
  'EmploymentStatus',
  'Gender',
  'HolidayType',
  'AttendanceStatus',
  'AttendanceMethod',
  'AttendanceLogType',
  'AttendanceLogResult',
  'FaceStatus',
  'FaceTemplateSource',
  'FacePose',
  'RequestStatus',
] as const;

describe('enum Prisma vs @hris/shared', () => {
  it.each(SHARED_ENUMS)('%s sama persis', (name) => {
    const fromPrisma = Object.values(prismaEnums[name]).sort();
    const fromShared = Object.values(shared[name]).sort();
    expect(fromPrisma).toEqual(fromShared);
  });
});
