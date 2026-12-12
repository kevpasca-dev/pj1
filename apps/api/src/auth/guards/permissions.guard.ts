import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { AuthUser } from '../auth.types.js';
import { IS_PUBLIC_KEY, PERMISSIONS_KEY, type PermissionRequirement } from '../decorators.js';

/** Guard global: memeriksa @Permissions / @AnyPermission (RBAC, T-02.05). */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) return true;

    const requirement = this.reflector.getAllAndOverride<PermissionRequirement | undefined>(
      PERMISSIONS_KEY,
      targets,
    );
    if (!requirement || requirement.permissions.length === 0) return true;

    const user = context.switchToHttp().getRequest<Request & { user?: AuthUser }>().user;
    const owned = new Set(user?.permissions ?? []);
    const allowed =
      requirement.mode === 'any'
        ? requirement.permissions.some((p) => owned.has(p))
        : requirement.permissions.every((p) => owned.has(p));

    if (!allowed) {
      throw new ForbiddenException({
        message: 'Anda tidak memiliki akses untuk tindakan ini',
        code: 'MISSING_PERMISSION',
        details: { required: requirement.permissions, mode: requirement.mode },
      });
    }
    return true;
  }
}
