import { randomUUID } from 'node:crypto';
import { BadRequestException, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { withTransaction } from '@hris/database';
import {
  DEFAULT_SETTINGS,
  type DeviceInfo,
  type LoginInput,
  type LoginResponse,
  type Permission,
  type SessionUser,
  resolveCompanySettings,
} from '@hris/shared';
import { MailService } from '../common/mail/mail.service.js';
import type { Env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { ClientInfo } from './auth.types.js';
import { PasswordService } from './password.service.js';
import { RotationCache } from './rotation-cache.js';
import { TokenService } from './token.service.js';
import { AuditService } from '../audit/audit.service.js';

const INVALID_CREDENTIALS = 'Email/NIK atau password salah';

/** Data user + relasi yang dibutuhkan untuk membangun sesi. */
const SESSION_INCLUDE = {
  role: { include: { permissions: { include: { permission: true } } } },
  employee: {
    select: {
      id: true,
      employeeNo: true,
      fullName: true,
      companyId: true,
      deletedAt: true,
      company: { select: { settings: true } },
    },
  },
  // Akun kiosk: perusahaan diambil dari lokasi kiosk.
  kioskLocation: { select: { companyId: true } },
} as const;

type SessionRecord = NonNullable<Awaited<ReturnType<AuthService['findUserForSession']>>>;

/** Sesi sedang dirotasi oleh request lain (mis. dua tab sekaligus). Klien tidak perlu logout. */
export const TOKEN_ROTATED = 'TOKEN_ROTATED';
/** Masa toleransi pemakaian ulang refresh token lama karena request paralel. */
const REUSE_GRACE_MS = 30_000;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly webAppUrl: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly mail: MailService,
    private readonly rotations: RotationCache,
    private readonly audit: AuditService,
    config: ConfigService<Env, true>,
  ) {
    this.webAppUrl = config.get('WEB_APP_URL', { infer: true }).replace(/\/$/, '');
  }

  // ---------------------------------------------------------------------------
  //  Login
  // ---------------------------------------------------------------------------

  async login(input: LoginInput, client: ClientInfo): Promise<LoginResponse> {
    const user = await this.findUserByIdentifier(input.identifier);

    if (!user || !user.isActive || (user.employee && user.employee.deletedAt)) {
      await this.passwords.verifyDummy(input.password);
      this.authEvent('auth.login_failed', client, user, {
        identifier: input.identifier,
        reason: user ? 'INACTIVE' : 'UNKNOWN_ACCOUNT',
      });
      throw new UnauthorizedException({
        message: INVALID_CREDENTIALS,
        code: 'INVALID_CREDENTIALS',
      });
    }

    const now = new Date();
    if (user.lockedUntil && user.lockedUntil > now) {
      const minutes = Math.ceil((user.lockedUntil.getTime() - now.getTime()) / 60_000);
      this.authEvent('auth.login_failed', client, user, {
        identifier: input.identifier,
        reason: 'LOCKED',
      });
      throw new UnauthorizedException({
        message: `Akun dikunci sementara karena terlalu banyak percobaan gagal. Coba lagi dalam ${minutes} menit.`,
        code: 'ACCOUNT_LOCKED',
      });
    }

    if (!(await this.passwords.verify(user.passwordHash, input.password))) {
      await this.registerFailedLogin(user.id);
      this.authEvent('auth.login_failed', client, user, {
        identifier: input.identifier,
        reason: 'WRONG_PASSWORD',
      });
      throw new UnauthorizedException({
        message: INVALID_CREDENTIALS,
        code: 'INVALID_CREDENTIALS',
      });
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: now },
    });

    const device = input.device ? await this.registerDevice(user, input.device) : null;
    const tokens = await this.issueTokens(user, randomUUID(), device?.id ?? null, client);
    this.authEvent('auth.login', client, user, { deviceId: device?.id ?? null });
    return { ...tokens, user: this.toSessionUser(user), device };
  }

  /** Catat peristiwa autentikasi ke audit log (T-10.01), tanpa menunggu. */
  private authEvent(
    action: string,
    client: ClientInfo | null,
    user: {
      id: string;
      employee?: { companyId: string } | null;
      kioskLocation?: { companyId: string } | null;
    } | null,
    after?: Record<string, unknown>,
  ): void {
    this.audit.record({
      action,
      entity: 'auth',
      entityId: user?.id ?? null,
      actorUserId: user?.id ?? null,
      companyId: user?.employee?.companyId ?? user?.kioskLocation?.companyId ?? null,
      after,
      ip: client?.ip ?? null,
      userAgent: client?.userAgent ?? null,
    });
  }

  /**
   * Tambah hitungan gagal secara atomik; kunci akun saat mencapai batas.
   * Hitungan direset setelah penguncian sehingga periode berikutnya mulai dari nol.
   */
  private async registerFailedLogin(userId: string): Promise<void> {
    const { maxFailedLogin, lockoutMinutes } = DEFAULT_SETTINGS.auth;
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: { failedLoginCount: { increment: 1 } },
      select: { failedLoginCount: true },
    });
    if (updated.failedLoginCount >= maxFailedLogin) {
      await this.prisma.user.update({
        where: { id: userId },
        data: {
          failedLoginCount: 0,
          lockedUntil: new Date(Date.now() + lockoutMinutes * 60_000),
        },
      });
      this.logger.warn(
        `Akun ${userId} dikunci ${lockoutMinutes} menit setelah ${maxFailedLogin} kali gagal login`,
      );
    }
  }

  private async findUserByIdentifier(identifier: string) {
    if (identifier.includes('@')) {
      return this.findUserForSession({ email: identifier.toLowerCase() });
    }
    // Login dengan NIK. NIK unik per perusahaan; bila ada di >1 perusahaan, wajib pakai email.
    const employees = await this.prisma.employee.findMany({
      where: { employeeNo: identifier, user: { isNot: null } },
      select: { user: { select: { id: true } } },
      take: 2,
    });
    if (employees.length !== 1 || !employees[0]?.user) return null;
    return this.findUserForSession({ id: employees[0].user.id });
  }

  private findUserForSession(where: { id: string } | { email: string }) {
    return this.prisma.user.findUnique({ where, include: SESSION_INCLUDE });
  }

  // ---------------------------------------------------------------------------
  //  Perangkat (device binding, T-02.12)
  // ---------------------------------------------------------------------------

  private async registerDevice(user: SessionRecord, device: DeviceInfo) {
    if (!user.employee) return null; // Super Admin tanpa data karyawan tidak absen.
    const employeeId = user.employee.id;
    const settings = resolveCompanySettings(user.employee.company.settings);

    const existing = await this.prisma.device.findUnique({
      where: { employeeId_fingerprint: { employeeId, fingerprint: device.fingerprint } },
    });
    if (existing) {
      const updated = await this.prisma.device.update({
        where: { id: existing.id },
        data: { name: device.name, lastSeenAt: new Date() },
      });
      return { id: updated.id, isTrusted: updated.isTrusted };
    }

    let isTrusted = true;
    if (settings.auth.deviceBindingEnabled) {
      const deviceCount = await this.prisma.device.count({ where: { employeeId } });
      isTrusted = settings.auth.autoTrustFirstDevice && deviceCount === 0;
    }
    const created = await this.prisma.device.create({
      data: {
        employeeId,
        fingerprint: device.fingerprint,
        name: device.name,
        type: 'EMPLOYEE',
        isTrusted,
        lastSeenAt: new Date(),
      },
    });
    return { id: created.id, isTrusted: created.isTrusted };
  }

  // ---------------------------------------------------------------------------
  //  Token
  // ---------------------------------------------------------------------------

  private async issueTokens(
    user: SessionRecord,
    familyId: string,
    deviceId: string | null,
    client: ClientInfo,
  ) {
    const session = this.toSessionUser(user);
    const access = await this.tokens.signAccessToken({
      id: user.id,
      email: user.email,
      role: user.role.code,
      permissions: session.permissions,
      employeeId: user.employee?.id ?? null,
      companyId: this.companyIdOf(user),
      deviceId,
    });

    const refreshToken = this.tokens.generateOpaqueToken();
    const refreshExpiresAt = new Date(Date.now() + this.tokens.refreshTtlMs);
    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: this.tokens.hashToken(refreshToken),
        familyId,
        // deviceId diwariskan ke token hasil rotasi agar klaim `did` tetap ada.
        deviceId,
        deviceInfo: client.userAgent,
        ip: client.ip,
        expiresAt: refreshExpiresAt,
      },
    });

    return {
      accessToken: access.token,
      accessTokenExpiresAt: access.expiresAt.toISOString(),
      refreshToken,
      refreshTokenExpiresAt: refreshExpiresAt.toISOString(),
    };
  }

  /**
   * Rotasi refresh token. Token lama dicabut dan diganti token baru dalam family yang sama.
   * - Dalam masa toleransi (request paralel/beberapa tab), token lama menghasilkan pasangan
   *   token baru yang sama (dari RotationCache) selama token baru itu belum dicabut.
   * - Di luar masa toleransi, pemakaian ulang dianggap pencurian: seluruh family dicabut
   *   sehingga pencuri maupun pemilik harus login ulang.
   */
  async refresh(refreshToken: string, client: ClientInfo): Promise<LoginResponse> {
    const tokenHash = this.tokens.hashToken(refreshToken);
    const stored = await this.prisma.refreshToken.findUnique({ where: { tokenHash } });
    const unauthorized = (code = 'INVALID_REFRESH_TOKEN') =>
      new UnauthorizedException({ message: 'Sesi berakhir, silakan login kembali', code });

    if (!stored) throw unauthorized();

    if (stored.revokedAt) {
      if (Date.now() - stored.revokedAt.getTime() <= REUSE_GRACE_MS) {
        const replay = await this.replayRotation(refreshToken, tokenHash, 1_000);
        if (replay) return replay;
        throw unauthorized(TOKEN_ROTATED);
      }
      await this.revokeFamily(stored.familyId);
      this.logger.warn(
        `Pemakaian ulang refresh token terdeteksi (user ${stored.userId}); sesi dicabut`,
      );
      throw unauthorized('REFRESH_TOKEN_REUSED');
    }
    if (stored.expiresAt <= new Date()) throw unauthorized();

    // Cabut token lama secara kondisional agar dua request bersamaan tidak sama-sama lolos.
    const revoked = await this.prisma.refreshToken.updateMany({
      where: { id: stored.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (revoked.count === 0) {
      // Request lain baru saja merotasi token ini; tunggu hasilnya.
      const replay = await this.replayRotation(refreshToken, tokenHash, 2_000);
      if (replay) return replay;
      throw unauthorized(TOKEN_ROTATED);
    }

    const user = await this.findUserForSession({ id: stored.userId });
    if (!user || !user.isActive || user.deletedAt || user.employee?.deletedAt) {
      await this.revokeFamily(stored.familyId);
      throw unauthorized();
    }

    const tokens = await this.issueTokens(user, stored.familyId, stored.deviceId, client);
    const device = stored.deviceId
      ? await this.prisma.device.findUnique({
          where: { id: stored.deviceId },
          select: { id: true, isTrusted: true },
        })
      : null;
    const result: LoginResponse = { ...tokens, user: this.toSessionUser(user), device };
    await this.rotations.store(refreshToken, tokenHash, result, REUSE_GRACE_MS);
    return result;
  }

  /** Hasil rotasi sebelumnya, hanya bila token penggantinya masih aktif (belum logout). */
  private async replayRotation(oldToken: string, oldTokenHash: string, waitMs: number) {
    const cached = await this.rotations.load(oldToken, oldTokenHash, waitMs);
    if (!cached) return null;
    const replacement = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: this.tokens.hashToken(cached.refreshToken) },
      select: { revokedAt: true, expiresAt: true },
    });
    if (!replacement || replacement.revokedAt || replacement.expiresAt <= new Date()) return null;
    return cached;
  }

  async logout(refreshToken: string, client: ClientInfo | null = null): Promise<void> {
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: this.tokens.hashToken(refreshToken) },
      select: { familyId: true, userId: true },
    });
    if (stored) {
      await this.revokeFamily(stored.familyId);
      this.authEvent('auth.logout', client, await this.auditUser(stored.userId));
    }
  }

  async logoutAll(userId: string, client: ClientInfo | null = null): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    this.authEvent('auth.logout_all', client, await this.auditUser(userId));
  }

  private auditUser(userId: string) {
    return this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        employee: { select: { companyId: true } },
        kioskLocation: { select: { companyId: true } },
      },
    });
  }

  private async revokeFamily(familyId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  // ---------------------------------------------------------------------------
  //  Password
  // ---------------------------------------------------------------------------

  /** Selalu berhasil dari sisi klien agar tidak membocorkan email mana yang terdaftar. */
  async forgotPassword(email: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { email: email.toLowerCase() },
      include: { employee: { select: { fullName: true } } },
    });
    if (!user || !user.isActive) return;

    const ttl = DEFAULT_SETTINGS.auth.passwordResetTtlMinutes;
    const token = await this.createPasswordToken(user.id, ttl);
    await this.mail.sendPasswordReset(
      user.email,
      user.employee?.fullName ?? user.email,
      `${this.webAppUrl}/reset-password?token=${encodeURIComponent(token)}`,
      ttl,
    );
  }

  /** Kirim undangan untuk akun baru (dipakai modul users). */
  async sendInvite(userId: string): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: { employee: { select: { fullName: true } } },
    });
    const ttl = DEFAULT_SETTINGS.auth.inviteTtlMinutes;
    const token = await this.createPasswordToken(user.id, ttl);
    await this.mail.sendAccountInvite(
      user.email,
      user.employee?.fullName ?? user.email,
      `${this.webAppUrl}/reset-password?token=${encodeURIComponent(token)}&invite=1`,
      ttl,
    );
  }

  /** Buat token sekali pakai; token lama yang belum dipakai dibatalkan. */
  private async createPasswordToken(userId: string, ttlMinutes: number): Promise<string> {
    const token = this.tokens.generateOpaqueToken();
    await this.prisma.$transaction([
      this.prisma.passwordResetToken.updateMany({
        where: { userId, usedAt: null },
        data: { usedAt: new Date() },
      }),
      this.prisma.passwordResetToken.create({
        data: {
          userId,
          tokenHash: this.tokens.hashToken(token),
          expiresAt: new Date(Date.now() + ttlMinutes * 60_000),
        },
      }),
    ]);
    return token;
  }

  async resetPassword(
    token: string,
    newPassword: string,
    client: ClientInfo | null = null,
  ): Promise<void> {
    const stored = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash: this.tokens.hashToken(token) },
      include: { user: { select: { isActive: true } } },
    });
    if (!stored || stored.usedAt || stored.expiresAt <= new Date() || !stored.user.isActive) {
      throw new BadRequestException({
        message: 'Tautan tidak valid atau sudah kedaluwarsa. Silakan minta tautan baru.',
        code: 'INVALID_RESET_TOKEN',
      });
    }

    const passwordHash = await this.passwords.hash(newPassword);
    await withTransaction(this.prisma, async (tx) => {
      // Tandai terpakai secara kondisional: mencegah token dipakai dua kali bersamaan.
      const used = await tx.passwordResetToken.updateMany({
        where: { id: stored.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      if (used.count === 0) {
        throw new BadRequestException({
          message: 'Tautan sudah dipakai',
          code: 'INVALID_RESET_TOKEN',
        });
      }
      await tx.user.update({
        where: { id: stored.userId },
        data: { passwordHash, failedLoginCount: 0, lockedUntil: null },
      });
      // Password berubah → semua sesi lama dicabut.
      await tx.refreshToken.updateMany({
        where: { userId: stored.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    });
    this.authEvent('auth.password_reset', client, await this.auditUser(stored.userId));
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
    client: ClientInfo | null = null,
  ) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await this.passwords.verify(user.passwordHash, currentPassword))) {
      throw new BadRequestException({ message: 'Password saat ini salah', code: 'WRONG_PASSWORD' });
    }
    const passwordHash = await this.passwords.hash(newPassword);
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: userId }, data: { passwordHash } }),
      this.prisma.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
    this.authEvent('auth.password_changed', client, await this.auditUser(userId));
  }

  // ---------------------------------------------------------------------------
  //  Sesi
  // ---------------------------------------------------------------------------

  async getSessionUser(userId: string): Promise<SessionUser> {
    const user = await this.findUserForSession({ id: userId });
    if (!user || !user.isActive) {
      throw new UnauthorizedException({ message: 'Sesi tidak valid', code: 'INVALID_SESSION' });
    }
    return this.toSessionUser(user);
  }

  private companyIdOf(user: SessionRecord): string | null {
    return user.employee?.companyId ?? user.kioskLocation?.companyId ?? user.role.companyId ?? null;
  }

  private toSessionUser(user: SessionRecord): SessionUser {
    return {
      id: user.id,
      email: user.email,
      role: user.role.code,
      roleName: user.role.name,
      permissions: user.role.permissions.map((rp) => rp.permission.key as Permission).sort(),
      employee: user.employee
        ? {
            id: user.employee.id,
            employeeNo: user.employee.employeeNo,
            fullName: user.employee.fullName,
            companyId: user.employee.companyId,
          }
        : null,
    };
  }
}
