import { Body, Controller, Get, Post, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  ATTENDANCE_FRAME_MAX_BYTES,
  ATTENDANCE_FRAMES_MAX,
  type KioskIdentifyInput,
  kioskIdentifySchema,
} from '@hris/shared';
import type { AuthUser, ClientInfo } from '../auth/auth.types.js';
import { Client, CurrentUser, Permissions } from '../auth/decorators.js';
import { AttendanceService, type UploadedFrame } from './attendance.service.js';
import { SkipAudit } from '../audit/audit.decorators.js';

/** Mode kiosk (T-06.11): tablet di lokasi kerja, identifikasi wajah 1:N. */
@ApiTags('Kiosk')
@ApiBearerAuth()
@SkipAudit()
@Controller('kiosk')
@Permissions('attendance:kiosk')
export class KioskController {
  constructor(private readonly attendance: AttendanceService) {}

  @Get('me')
  @ApiOperation({ summary: 'Lokasi & pengaturan kiosk' })
  me(@CurrentUser() user: AuthUser) {
    return this.attendance.kioskInfo(user);
  }

  @Post('challenge')
  @ApiOperation({ summary: 'Tantangan liveness untuk satu identifikasi' })
  challenge(@CurrentUser() user: AuthUser) {
    return this.attendance.kioskChallenge(user);
  }

  @Get('qr')
  @ApiOperation({ summary: 'Token QR dinamis lokasi ini (untuk absen cadangan karyawan)' })
  qr(@CurrentUser() user: AuthUser) {
    return this.attendance.kioskQr(user);
  }

  @Post('identify')
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Identifikasi wajah 1:N lalu catat check-in/out otomatis' })
  @UseInterceptors(
    FilesInterceptor('frames', ATTENDANCE_FRAMES_MAX, {
      limits: { fileSize: ATTENDANCE_FRAME_MAX_BYTES, files: ATTENDANCE_FRAMES_MAX, fields: 20 },
    }),
  )
  identify(
    @CurrentUser() user: AuthUser,
    @UploadedFiles() files: UploadedFrame[] | undefined,
    @Body({ schema: kioskIdentifySchema }) body: KioskIdentifyInput,
    @Client() client: ClientInfo,
  ) {
    return this.attendance.kioskIdentify(user, files ?? [], body, client);
  }
}
