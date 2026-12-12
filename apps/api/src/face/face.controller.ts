import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type EnrollFaceInput,
  enrollFaceSchema,
  FACE_PHOTO_MAX_BYTES,
  FACE_PHOTOS_HARD_MAX,
  type FaceConsentInput,
  faceConsentSchema,
  idParamSchema,
  type ListFaceEnrollmentsQuery,
  listFaceEnrollmentsQuerySchema,
  type RejectFaceEnrollmentInput,
  rejectFaceEnrollmentSchema,
  revokeFaceConsentQuerySchema,
} from '@hris/shared';
import type { AuthUser, ClientInfo } from '../auth/auth.types.js';
import { AnyPermission, Client, CurrentUser, Permissions } from '../auth/decorators.js';
import { FaceService, type UploadedFacePhoto } from './face.service.js';
import { Audit } from '../audit/audit.decorators.js';

const SELF_OR_HR = ['face:enroll-self', 'face:review', 'face:reset'] as const;

@ApiTags('Wajah')
@ApiBearerAuth()
@Controller('face')
export class FaceController {
  constructor(private readonly face: FaceService) {}

  @Get('consent-text')
  @AnyPermission(...SELF_OR_HR)
  @ApiOperation({ summary: 'Teks persetujuan biometrik yang berlaku' })
  consentText() {
    return this.face.consentText();
  }

  @Get('status')
  @AnyPermission(...SELF_OR_HR, 'employee:read', 'employee:manage')
  @ApiOperation({ summary: 'Status consent & pendaftaran wajah (diri sendiri atau ?employeeId=)' })
  status(
    @CurrentUser() user: AuthUser,
    @Query({ schema: revokeFaceConsentQuerySchema }) query: { employeeId?: string },
  ) {
    return this.face.status(user, query.employeeId);
  }

  @Post('consent')
  @AnyPermission('face:enroll-self', 'face:review')
  @ApiOperation({ summary: 'Setujui consent biometrik (T-05.05)' })
  consent(
    @CurrentUser() user: AuthUser,
    @Body({ schema: faceConsentSchema }) body: FaceConsentInput,
    @Client() client: ClientInfo,
  ) {
    return this.face.giveConsent(user, body, client);
  }

  @Delete('consent')
  @AnyPermission('face:enroll-self', 'face:reset')
  @ApiOperation({ summary: 'Tarik consent: data wajah dihapus, beralih ke absen cadangan' })
  revokeConsent(
    @CurrentUser() user: AuthUser,
    @Query({ schema: revokeFaceConsentQuerySchema }) query: { employeeId?: string },
  ) {
    return this.face.revokeConsent(user, query.employeeId);
  }

  @Post('enroll')
  @AnyPermission('face:enroll-self', 'face:review')
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Daftarkan wajah dari 3–5 foto (field photos[] + poses)' })
  @UseInterceptors(
    FilesInterceptor('photos', FACE_PHOTOS_HARD_MAX, {
      limits: { fileSize: FACE_PHOTO_MAX_BYTES, files: FACE_PHOTOS_HARD_MAX, fields: 10 },
    }),
  )
  enroll(
    @CurrentUser() user: AuthUser,
    @UploadedFiles() files: UploadedFacePhoto[] | undefined,
    @Body({ schema: enrollFaceSchema }) body: EnrollFaceInput,
  ) {
    return this.face.enroll(user, files ?? [], body);
  }

  @Audit({ action: 'face.enrollments_view' })
  @Get('enrollments')
  @Permissions('face:review')
  @ApiOperation({ summary: 'Antrean & riwayat pendaftaran wajah (HR)' })
  list(
    @CurrentUser() user: AuthUser,
    @Query({ schema: listFaceEnrollmentsQuerySchema }) query: ListFaceEnrollmentsQuery,
  ) {
    return this.face.listEnrollments(user, query);
  }

  @Post('enrollments/:id/approve')
  @HttpCode(HttpStatus.OK)
  @Permissions('face:review')
  approve(@CurrentUser() user: AuthUser, @Param({ schema: idParamSchema }) params: { id: string }) {
    return this.face.approve(user, params.id);
  }

  @Post('enrollments/:id/reject')
  @HttpCode(HttpStatus.OK)
  @Permissions('face:review')
  reject(
    @CurrentUser() user: AuthUser,
    @Param({ schema: idParamSchema }) params: { id: string },
    @Body({ schema: rejectFaceEnrollmentSchema }) body: RejectFaceEnrollmentInput,
  ) {
    return this.face.reject(user, params.id, body.reason);
  }
}

/** `DELETE /employees/:id/face` — reset wajah karyawan oleh HR. */
@ApiTags('Wajah')
@ApiBearerAuth()
@Controller('employees')
export class EmployeeFaceController {
  constructor(private readonly face: FaceService) {}

  @Delete(':id/face')
  @Permissions('face:reset')
  @ApiOperation({ summary: 'Reset data wajah karyawan (hapus semua pendaftaran)' })
  reset(@CurrentUser() user: AuthUser, @Param({ schema: idParamSchema }) params: { id: string }) {
    return this.face.reset(user, params.id);
  }
}
