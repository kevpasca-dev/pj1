import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { type Observable, tap } from 'rxjs';
import type { AuthUser } from '../auth/auth.types.js';
import { AUDIT_KEY, type AuditOptions, SKIP_AUDIT_KEY } from './audit.decorators.js';
import { AuditService } from './audit.service.js';

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Segmen path pertama → nama entitas audit. */
const ENTITY_BY_SEGMENT: Record<string, string> = {
  'approval-flows': 'approval_flow',
  approvals: 'approval',
  attendance: 'attendance',
  'attendance-corrections': 'correction',
  auth: 'auth',
  companies: 'company',
  departments: 'department',
  devices: 'device',
  employees: 'employee',
  face: 'face',
  holidays: 'holiday',
  kiosk: 'attendance',
  'leave-types': 'leave',
  'leave-balances': 'leave',
  'leave-requests': 'leave',
  notifications: 'notification',
  organization: 'settings',
  'overtime-requests': 'overtime',
  positions: 'position',
  'remote-days': 'schedule',
  reports: 'report',
  roles: 'role',
  'schedule-assignments': 'schedule',
  schedules: 'schedule',
  shifts: 'shift',
  users: 'user',
  'work-locations': 'work_location',
  'audit-logs': 'audit',
  me: 'privacy',
};

/** "/api/v1/approvals/delegations/:id" → ["approvals", "delegations", ":id"]. */
export function routeSegments(path: string): string[] {
  return path
    .split('/')
    .filter(Boolean)
    .filter((s, i) => !(i === 0 && s === 'api') && !/^v(\d+|:version)$/.test(s));
}

export function entityForRoute(path: string): string {
  const [first, second] = routeSegments(path);
  if (first === 'approvals' && second === 'delegations') return 'delegation';
  return (first && ENTITY_BY_SEGMENT[first]) ?? first?.replace(/-/g, '_') ?? 'unknown';
}

/** snake_case dari nama handler: "resetFace" → "reset_face". */
export const snake = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();

/**
 * Interceptor global audit log (T-10.01): setiap request yang mengubah data oleh pengguna
 * login dicatat setelah berhasil (route, parameter, body yang sudah disamarkan, IP, user agent).
 * GET hanya dicatat bila diberi @Audit (pembacaan data sensitif).
 */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly audit: AuditService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(SKIP_AUDIT_KEY, targets)) return next.handle();
    const options = this.reflector.getAllAndOverride<AuditOptions | undefined>(AUDIT_KEY, targets);
    const request = context.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    if (!options && !MUTATING.has(request.method)) return next.handle();

    return next.handle().pipe(
      tap((result) => {
        const user = request.user;
        if (!user) return;
        const routePath = (request.route as { path?: string } | undefined)?.path ?? request.path;
        const entity = options?.entity ?? entityForRoute(routePath);
        const params = (request.params ?? {}) as Record<string, string>;
        const data =
          result && typeof result === 'object' && 'data' in result && 'success' in result
            ? (result as { data: unknown }).data
            : result;
        const resultId =
          data && typeof data === 'object' && 'id' in data && typeof data.id === 'string'
            ? data.id
            : null;
        const body = request.body as Record<string, unknown> | undefined;
        const query = request.query as Record<string, unknown> | undefined;
        const companyId =
          user.companyId ??
          (typeof body?.companyId === 'string' ? body.companyId : null) ??
          (typeof query?.companyId === 'string' ? query.companyId : null);
        this.audit.record({
          action: options?.action ?? `${entity}.${snake(context.getHandler().name)}`,
          entity,
          entityId: params[options?.idParam ?? 'id'] ?? params.employeeId ?? resultId,
          actorUserId: user.id,
          companyId,
          after: {
            route: `${request.method} ${routeSegments(routePath).join('/')}`,
            ...(Object.keys(params).length ? { params } : {}),
            ...(query && Object.keys(query).length ? { query } : {}),
            ...(body && typeof body === 'object' && Object.keys(body).length ? { body } : {}),
          },
          ip: request.ip ?? null,
          userAgent: request.headers['user-agent'] ?? null,
        });
      }),
    );
  }
}
