import { ForbiddenException } from '@nestjs/common';
import { DEFAULT_ROLE_PERMISSIONS, Role } from '@hris/shared';
import type { AuthUser } from '../auth.types.js';
import {
  EMPLOYEE_READ_RULE,
  assertEmployeeInScope,
  employeeScopeWhere,
  resolveEmployeeScope,
} from './employee-scope.js';
import { assertCanGrant } from './tenant.js';

const user = (role: Role, extra: Partial<AuthUser> = {}): AuthUser => ({
  id: 'u1',
  email: 'u@x.id',
  role,
  permissions: DEFAULT_ROLE_PERMISSIONS[role],
  employeeId: 'e1',
  companyId: 'c1',
  deviceId: null,
  ...extra,
});

describe('resolveEmployeeScope', () => {
  it('memetakan peran default ke cakupan yang benar', () => {
    expect(resolveEmployeeScope(user(Role.HR_ADMIN), EMPLOYEE_READ_RULE)).toEqual({
      kind: 'COMPANY',
      companyId: 'c1',
    });
    expect(resolveEmployeeScope(user(Role.MANAGER), EMPLOYEE_READ_RULE)).toEqual({
      kind: 'TEAM',
      companyId: 'c1',
      employeeId: 'e1',
    });
    expect(resolveEmployeeScope(user(Role.EMPLOYEE), EMPLOYEE_READ_RULE)).toEqual({
      kind: 'SELF',
      employeeId: 'e1',
    });
    expect(
      resolveEmployeeScope(
        user(Role.SUPER_ADMIN, { employeeId: null, companyId: null }),
        EMPLOYEE_READ_RULE,
      ),
    ).toEqual({ kind: 'ALL' });
    expect(
      resolveEmployeeScope(user(Role.KIOSK, { employeeId: null }), EMPLOYEE_READ_RULE),
    ).toEqual({ kind: 'NONE' });
  });

  it('filter TEAM mencakup diri, bawahan langsung, dan anggota departemen yang dipimpin', () => {
    expect(employeeScopeWhere({ kind: 'TEAM', companyId: 'c1', employeeId: 'e1' })).toEqual({
      companyId: 'c1',
      OR: [{ id: 'e1' }, { managerId: 'e1' }, { department: { headEmployeeId: 'e1' } }],
    });
  });

  it('assertEmployeeInScope melempar 403 bila di luar cakupan', async () => {
    const prisma = {
      employee: { count: vi.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(0) },
    };
    await expect(
      assertEmployeeInScope(prisma, { kind: 'SELF', employeeId: 'e1' }, 'e1'),
    ).resolves.toBeUndefined();
    await expect(
      assertEmployeeInScope(prisma, { kind: 'SELF', employeeId: 'e1' }, 'e2'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('assertCanGrant', () => {
  it('menolak pemberian izin yang tidak dimiliki', () => {
    expect(() => assertCanGrant(user(Role.HR_ADMIN), ['employee:manage'])).not.toThrow();
    expect(() => assertCanGrant(user(Role.HR_ADMIN), ['role:manage'])).toThrow(ForbiddenException);
  });
});
