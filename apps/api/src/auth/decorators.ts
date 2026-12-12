import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Permission } from '@hris/shared';
import type { Request } from 'express';
import type { AuthUser, ClientInfo } from './auth.types.js';

export const IS_PUBLIC_KEY = 'auth:isPublic';
export const PERMISSIONS_KEY = 'auth:permissions';

/** Endpoint tanpa login (mis. login, lupa password, health check). */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

export interface PermissionRequirement {
  permissions: Permission[];
  /** "all" (default): semua izin wajib dimiliki. "any": cukup salah satu. */
  mode: 'all' | 'any';
}

/** Wajibkan semua izin yang disebut. */
export const Permissions = (...permissions: Permission[]) =>
  SetMetadata(PERMISSIONS_KEY, { permissions, mode: 'all' } satisfies PermissionRequirement);

/** Wajibkan minimal salah satu izin yang disebut. */
export const AnyPermission = (...permissions: Permission[]) =>
  SetMetadata(PERMISSIONS_KEY, { permissions, mode: 'any' } satisfies PermissionRequirement);

/** Ambil pengguna yang sedang login dari request. */
export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext) => {
  const request = ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>();
  return request.user;
});

/** IP & user agent klien (IP sudah memperhitungkan setting TRUST_PROXY). */
export const Client = createParamDecorator((_data: unknown, ctx: ExecutionContext): ClientInfo => {
  const request = ctx.switchToHttp().getRequest<Request>();
  const userAgent = request.headers['user-agent'];
  return {
    ip: request.ip ?? null,
    userAgent: typeof userAgent === 'string' ? userAgent.slice(0, 255) : null,
  };
});
