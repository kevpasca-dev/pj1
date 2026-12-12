import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { AuthUser } from '../auth.types.js';
import { IS_PUBLIC_KEY } from '../decorators.js';
import { AccessRevocationService } from '../access-revocation.service.js';
import { TokenService } from '../token.service.js';

/**
 * Guard global: setiap endpoint wajib access token (Bearer) kecuali diberi @Public().
 * Token diverifikasi tanpa query DB; izin diambil dari klaim token (berlaku ≤ masa token).
 * Akun yang dinonaktifkan dicabut segera lewat daftar pencabutan di Redis.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    private readonly revocations: AccessRevocationService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    const header = request.headers.authorization;
    const [scheme, token] = header?.split(' ') ?? [];
    if (scheme?.toLowerCase() !== 'bearer' || !token) {
      throw new UnauthorizedException({
        message: 'Silakan login terlebih dahulu',
        code: 'UNAUTHENTICATED',
      });
    }

    let claims: Awaited<ReturnType<TokenService['verifyAccessToken']>>;
    try {
      claims = await this.tokens.verifyAccessToken(token);
    } catch (error) {
      const expired = error instanceof Error && error.name === 'TokenExpiredError';
      throw new UnauthorizedException({
        message: expired ? 'Sesi kedaluwarsa' : 'Token tidak valid',
        code: expired ? 'TOKEN_EXPIRED' : 'INVALID_TOKEN',
      });
    }
    if (await this.revocations.isRevoked(claims.sub, claims.iat)) {
      throw new UnauthorizedException({ message: 'Sesi telah dicabut', code: 'SESSION_REVOKED' });
    }
    request.user = {
      id: claims.sub,
      email: claims.email,
      role: claims.role,
      permissions: claims.perms ?? [],
      employeeId: claims.emp ?? null,
      companyId: claims.cmp ?? null,
      deviceId: claims.did ?? null,
    };
    return true;
  }
}
