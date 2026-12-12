import { createHash, createHmac, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { AccessTokenClaims, Permission } from '@hris/shared';
import type { Env } from '../config/env.js';

export const JWT_ISSUER = 'hris-api';
export const JWT_AUDIENCE = 'hris';

/** Sidik jari secret (bukan rahasia) sebagai `kid` header JWT; sama dengan perhitungan di web. */
export function jwtKeyId(secret: string): string {
  return createHash('sha256').update(secret, 'utf8').digest('hex').slice(0, 16);
}

export interface AccessTokenSubject {
  id: string;
  email: string;
  role: string;
  permissions: readonly Permission[];
  employeeId: string | null;
  companyId: string | null;
  deviceId: string | null;
}

@Injectable()
export class TokenService {
  private readonly accessSecret: string;
  private readonly accessKeyId: string;
  /** kid → secret: secret aktif + secret lama (rotasi). */
  private readonly verifyKeys: Map<string, string>;
  private readonly accessTtlSeconds: number;
  private readonly hashSecret: string;
  readonly refreshTtlMs: number;

  constructor(
    private readonly jwt: JwtService,
    config: ConfigService<Env, true>,
  ) {
    this.accessSecret = config.get('JWT_ACCESS_SECRET', { infer: true });
    this.accessKeyId = jwtKeyId(this.accessSecret);
    const previous = config.get('JWT_ACCESS_SECRET_PREVIOUS', { infer: true });
    this.verifyKeys = new Map([[this.accessKeyId, this.accessSecret]]);
    if (previous && previous !== this.accessSecret)
      this.verifyKeys.set(jwtKeyId(previous), previous);
    this.accessTtlSeconds = config.get('JWT_ACCESS_TTL_SECONDS', { infer: true });
    this.hashSecret = config.get('TOKEN_HASH_SECRET', { infer: true });
    this.refreshTtlMs = config.get('REFRESH_TOKEN_TTL_DAYS', { infer: true }) * 86_400_000;
  }

  async signAccessToken(subject: AccessTokenSubject): Promise<{ token: string; expiresAt: Date }> {
    const payload: Omit<AccessTokenClaims, 'iat' | 'exp'> = {
      sub: subject.id,
      email: subject.email,
      role: subject.role,
      perms: [...subject.permissions],
      emp: subject.employeeId,
      cmp: subject.companyId,
      did: subject.deviceId,
    };
    const token = await this.jwt.signAsync(payload, {
      secret: this.accessSecret,
      expiresIn: this.accessTtlSeconds,
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
      algorithm: 'HS256',
      keyid: this.accessKeyId,
    });
    return { token, expiresAt: new Date(Date.now() + this.accessTtlSeconds * 1000) };
  }

  /**
   * Verifikasi dengan secret sesuai `kid` (rotasi kunci T-10.04). Token tanpa `kid`
   * (terbit sebelum fitur ini) dicoba dengan secret aktif.
   */
  verifyAccessToken(token: string): Promise<AccessTokenClaims> {
    const decoded = this.jwt.decode<{ header?: { kid?: unknown } } | null>(token, {
      complete: true,
    });
    const kid = typeof decoded?.header?.kid === 'string' ? decoded.header.kid : undefined;
    const secret = kid === undefined ? this.accessSecret : this.verifyKeys.get(kid);
    if (!secret)
      return Promise.reject(
        Object.assign(new Error('Kunci token tidak dikenal'), { name: 'JsonWebTokenError' }),
      );
    return this.jwt.verifyAsync<AccessTokenClaims>(token, {
      secret,
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
      algorithms: ['HS256'],
    });
  }

  /** Token acak 256-bit (base64url) untuk refresh token & tautan reset password. */
  generateOpaqueToken(): string {
    return randomBytes(32).toString('base64url');
  }

  /**
   * Hash HMAC-SHA256 token yang disimpan di database. Tanpa TOKEN_HASH_SECRET,
   * isi tabel yang bocor tidak bisa dipakai untuk menebak/mencocokkan token.
   */
  hashToken(token: string): string {
    return createHmac('sha256', this.hashSecret).update(token).digest('hex');
  }
}
