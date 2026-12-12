import { Body, Controller, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  type ChangePasswordInput,
  type ForgotPasswordInput,
  type LoginInput,
  type RefreshTokenInput,
  type ResetPasswordInput,
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  refreshTokenSchema,
  resetPasswordSchema,
} from '@hris/shared';
import { AuthService } from './auth.service.js';
import type { AuthUser, ClientInfo } from './auth.types.js';
import { Client, CurrentUser, Public } from './decorators.js';
import { SkipAudit } from '../audit/audit.decorators.js';

const MINUTE = 60_000;

@ApiTags('Auth')
@SkipAudit()
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  // Per IP+akun 10/menit (akun juga dikunci setelah gagal beruntun); plafon per IP 60/menit
  // menahan credential stuffing tanpa memblokir satu kantor ber-NAT.
  @Throttle({ default: { limit: 10, ttl: MINUTE }, ip: { limit: 60, ttl: MINUTE } })
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Login dengan email/NIK + password' })
  login(@Body({ schema: loginSchema }) body: LoginInput, @Client() client: ClientInfo) {
    return this.auth.login(body, client);
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: MINUTE }, ip: { limit: 600, ttl: MINUTE } })
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Tukar refresh token dengan pasangan token baru (rotasi)' })
  refresh(
    @Body({ schema: refreshTokenSchema }) body: RefreshTokenInput,
    @Client() client: ClientInfo,
  ) {
    return this.auth.refresh(body.refreshToken, client);
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Logout dari perangkat ini (mencabut refresh token)' })
  async logout(
    @Body({ schema: refreshTokenSchema }) body: RefreshTokenInput,
    @Client() client: ClientInfo,
  ) {
    await this.auth.logout(body.refreshToken, client);
  }

  @Post('logout-all')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Logout dari semua perangkat' })
  async logoutAll(@CurrentUser() user: AuthUser, @Client() client: ClientInfo) {
    await this.auth.logoutAll(user.id, client);
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 15 * MINUTE }, ip: { limit: 20, ttl: 15 * MINUTE } })
  @Post('forgot-password')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Kirim tautan reset password ke email' })
  async forgotPassword(@Body({ schema: forgotPasswordSchema }) body: ForgotPasswordInput) {
    await this.auth.forgotPassword(body.email);
    return {
      message: 'Jika email terdaftar, tautan untuk mengatur ulang password telah dikirim.',
    };
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 15 * MINUTE }, ip: { limit: 30, ttl: 15 * MINUTE } })
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Atur password baru dengan token dari email' })
  async resetPassword(
    @Body({ schema: resetPasswordSchema }) body: ResetPasswordInput,
    @Client() client: ClientInfo,
  ) {
    await this.auth.resetPassword(body.token, body.password, client);
    return { message: 'Password berhasil diubah. Silakan login.' };
  }

  @Post('change-password')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Ganti password (semua sesi dicabut)' })
  async changePassword(
    @CurrentUser() user: AuthUser,
    @Body({ schema: changePasswordSchema }) body: ChangePasswordInput,
    @Client() client: ClientInfo,
  ) {
    await this.auth.changePassword(user.id, body.currentPassword, body.newPassword, client);
    return { message: 'Password berhasil diubah. Silakan login kembali.' };
  }

  @Get('me')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Data pengguna yang sedang login' })
  me(@CurrentUser() user: AuthUser) {
    return this.auth.getSessionUser(user.id);
  }
}
