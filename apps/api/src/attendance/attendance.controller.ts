import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  type MessageEvent,
  Param,
  Post,
  Put,
  Query,
  Sse,
  UploadedFile,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  ATTENDANCE_FRAME_MAX_BYTES,
  ATTENDANCE_FRAMES_MAX,
  type AttendanceChallengeInput,
  attendanceChallengeSchema,
  type AttendanceReviewQuery,
  attendanceReviewQuerySchema,
  type DailyAttendanceQuery,
  dailyAttendanceQuerySchema,
  type FaceAttendanceInput,
  faceAttendanceSchema,
  type FallbackAttendanceInput,
  fallbackAttendanceSchema,
  idParamSchema,
  type ManualAttendanceInput,
  manualAttendanceSchema,
  type MyAttendanceQuery,
  myAttendanceQuerySchema,
  rejectAttendanceLogSchema,
  reviewAttendanceLogSchema,
  type SetAttendancePinInput,
  setAttendancePinSchema,
} from '@hris/shared';
import { defer, filter, from, interval, map, merge, type Observable, switchMap } from 'rxjs';
import type { AuthUser, ClientInfo } from '../auth/auth.types.js';
import { AnyPermission, Client, CurrentUser, Permissions } from '../auth/decorators.js';
import { SkipResponseTransform } from '../common/interceptors/transform-response.interceptor.js';
import { AttendanceEventsService } from './attendance-events.service.js';
import { AttendanceQueryService } from './attendance-query.service.js';
import { AttendanceService, type UploadedFrame } from './attendance.service.js';
import { Audit, SkipAudit } from '../audit/audit.decorators.js';

const frameUpload = FilesInterceptor('frames', ATTENDANCE_FRAMES_MAX, {
  limits: { fileSize: ATTENDANCE_FRAME_MAX_BYTES, files: ATTENDANCE_FRAMES_MAX, fields: 20 },
});
const READ_ANY = ['attendance:self', 'attendance:read-team', 'attendance:read-all'] as const;

@ApiTags('Absensi')
@ApiBearerAuth()
@Controller('attendance')
export class AttendanceController {
  constructor(
    private readonly attendance: AttendanceService,
    private readonly query: AttendanceQueryService,
    private readonly events: AttendanceEventsService,
  ) {}

  @Get('today')
  @Permissions('attendance:self')
  @ApiOperation({ summary: 'Status absen hari ini, jadwal, lokasi kerja & metode aktif' })
  today(@CurrentUser() user: AuthUser) {
    return this.attendance.today(user);
  }

  @SkipAudit()
  @Post('challenge')
  @Permissions('attendance:self')
  @ApiOperation({ summary: 'Nonce + tantangan liveness acak (sekali pakai, TTL 60 detik)' })
  challenge(
    @CurrentUser() user: AuthUser,
    @Body({ schema: attendanceChallengeSchema }) body: AttendanceChallengeInput,
  ) {
    return this.attendance.challenge(user, body);
  }

  @SkipAudit()
  @Post('check-in')
  @Permissions('attendance:self')
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Check-in wajah: frames[] + frameLabels + nonce + lokasi' })
  @UseInterceptors(frameUpload)
  checkIn(
    @CurrentUser() user: AuthUser,
    @UploadedFiles() files: UploadedFrame[] | undefined,
    @Body({ schema: faceAttendanceSchema }) body: FaceAttendanceInput,
    @Client() client: ClientInfo,
  ) {
    return this.attendance.checkFace(user, 'IN', files ?? [], body, client);
  }

  @SkipAudit()
  @Post('check-out')
  @Permissions('attendance:self')
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Check-out wajah' })
  @UseInterceptors(frameUpload)
  checkOut(
    @CurrentUser() user: AuthUser,
    @UploadedFiles() files: UploadedFrame[] | undefined,
    @Body({ schema: faceAttendanceSchema }) body: FaceAttendanceInput,
    @Client() client: ClientInfo,
  ) {
    return this.attendance.checkFace(user, 'OUT', files ?? [], body, client);
  }

  @SkipAudit()
  @Post('fallback')
  @Permissions('attendance:self')
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Absen cadangan PIN/QR + selfie → menunggu review' })
  @UseInterceptors(
    FileInterceptor('photo', {
      limits: { fileSize: ATTENDANCE_FRAME_MAX_BYTES, files: 1, fields: 20 },
    }),
  )
  fallback(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: UploadedFrame | undefined,
    @Body({ schema: fallbackAttendanceSchema }) body: FallbackAttendanceInput,
    @Client() client: ClientInfo,
  ) {
    return this.attendance.fallback(user, file, body, client);
  }

  @Put('pin')
  @Permissions('attendance:self')
  @ApiOperation({ summary: 'Buat/ganti PIN absen (butuh password)' })
  setPin(
    @CurrentUser() user: AuthUser,
    @Body({ schema: setAttendancePinSchema }) body: SetAttendancePinInput,
  ) {
    return this.attendance.setPin(user, body);
  }

  @Get('history')
  @AnyPermission(...READ_ANY)
  @ApiOperation({ summary: 'Riwayat absensi bulanan (diri sendiri atau ?employeeId=)' })
  history(
    @CurrentUser() user: AuthUser,
    @Query({ schema: myAttendanceQuerySchema }) query: MyAttendanceQuery,
  ) {
    return this.query.history(user, query);
  }

  @Audit({ action: 'attendance.log_view' })
  @Get('logs/:id')
  @AnyPermission(...READ_ANY, 'attendance:review')
  @ApiOperation({ summary: 'Detail log absen + foto bukti' })
  logDetail(
    @CurrentUser() user: AuthUser,
    @Param({ schema: idParamSchema }) params: { id: string },
  ) {
    return this.query.logDetail(user, params.id);
  }

  @Get('daily')
  @AnyPermission('attendance:read-team', 'attendance:read-all')
  @ApiOperation({ summary: 'Monitor absensi harian' })
  daily(
    @CurrentUser() user: AuthUser,
    @Query({ schema: dailyAttendanceQuerySchema }) query: DailyAttendanceQuery,
  ) {
    return this.query.daily(user, query);
  }

  @Sse('stream')
  @SkipResponseTransform()
  @AnyPermission('attendance:read-team', 'attendance:read-all')
  @ApiOperation({ summary: 'Server-Sent Events absensi real-time (sesuai cakupan)' })
  stream(@CurrentUser() user: AuthUser): Observable<MessageEvent> {
    return defer(() => from(this.query.scopeEmployeeIds(user))).pipe(
      switchMap((teamIds) =>
        merge(
          this.events.events$.pipe(
            filter(
              (e) =>
                (!user.companyId || e.companyId === user.companyId) &&
                (!teamIds || (e.employeeId !== null && teamIds.has(e.employeeId))),
            ),
            map((e): MessageEvent => ({ type: 'attendance', data: e })),
          ),
          // Detak agar proxy/browser tidak menutup koneksi yang diam.
          interval(25_000).pipe(
            map((): MessageEvent => ({ type: 'ping', data: { at: new Date().toISOString() } })),
          ),
        ),
      ),
    );
  }

  @Get('reviews')
  @Permissions('attendance:review')
  @ApiOperation({ summary: 'Antrean absen cadangan yang menunggu review' })
  reviews(
    @CurrentUser() user: AuthUser,
    @Query({ schema: attendanceReviewQuerySchema }) query: AttendanceReviewQuery,
  ) {
    return this.query.reviews(user, query);
  }

  @Post('logs/:id/approve')
  @HttpCode(HttpStatus.OK)
  @Permissions('attendance:review')
  approve(
    @CurrentUser() user: AuthUser,
    @Param({ schema: idParamSchema }) params: { id: string },
    @Body({ schema: reviewAttendanceLogSchema }) body: { note?: string },
  ) {
    return this.attendance.approve(user, params.id, body.note);
  }

  @Post('logs/:id/reject')
  @HttpCode(HttpStatus.OK)
  @Permissions('attendance:review')
  reject(
    @CurrentUser() user: AuthUser,
    @Param({ schema: idParamSchema }) params: { id: string },
    @Body({ schema: rejectAttendanceLogSchema }) body: { note: string },
  ) {
    return this.attendance.rejectReview(user, params.id, body.note);
  }

  @Post('manual')
  @Permissions('attendance:manual')
  @ApiOperation({ summary: 'Input/koreksi absensi manual oleh HR' })
  manual(
    @CurrentUser() user: AuthUser,
    @Body({ schema: manualAttendanceSchema }) body: ManualAttendanceInput,
  ) {
    return this.attendance.manual(user, body);
  }
}
