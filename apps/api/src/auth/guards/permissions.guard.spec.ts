import { type ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Permission } from '@hris/shared';
import { AnyPermission, Permissions, Public } from '../decorators.js';
import { PermissionsGuard } from './permissions.guard.js';

class Handlers {
  @Permissions('user:manage', 'role:manage')
  all() {}

  @AnyPermission('user:manage', 'role:manage')
  any() {}

  open() {}

  @Public()
  @Permissions('settings:manage')
  publicOne() {}
}

function context(handler: keyof Handlers, permissions: Permission[] | null): ExecutionContext {
  return {
    getHandler: () => Handlers.prototype[handler],
    getClass: () => Handlers,
    switchToHttp: () => ({
      getRequest: () => ({ user: permissions ? { permissions } : undefined }),
    }),
  } as unknown as ExecutionContext;
}

describe('PermissionsGuard', () => {
  const guard = new PermissionsGuard(new Reflector());

  it('mode all: semua izin wajib dimiliki', () => {
    expect(guard.canActivate(context('all', ['user:manage', 'role:manage']))).toBe(true);
    expect(() => guard.canActivate(context('all', ['user:manage']))).toThrow(ForbiddenException);
  });

  it('mode any: cukup salah satu', () => {
    expect(guard.canActivate(context('any', ['role:manage']))).toBe(true);
    expect(() => guard.canActivate(context('any', ['attendance:self']))).toThrow(
      ForbiddenException,
    );
  });

  it('tanpa dekorator atau @Public → lolos', () => {
    expect(guard.canActivate(context('open', []))).toBe(true);
    expect(guard.canActivate(context('publicOne', null))).toBe(true);
  });
});
