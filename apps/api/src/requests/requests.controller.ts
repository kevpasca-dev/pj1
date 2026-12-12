import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type AdjustLeaveBalanceInput,
  adjustLeaveBalanceSchema,
  type ApprovalDecisionInput,
  approvalDecisionSchema,
  type CancelRequestInput,
  cancelRequestSchema,
  companyQuerySchema,
  type CreateCorrectionInput,
  createCorrectionSchema,
  type CreateLeaveRequestInput,
  createLeaveRequestSchema,
  type CreateLeaveTypeInput,
  createLeaveTypeSchema,
  type CreateOvertimeRequestInput,
  createOvertimeRequestSchema,
  type GenerateLeaveBalancesInput,
  generateLeaveBalancesSchema,
  idParamSchema,
  type LeaveBalanceQuery,
  leaveBalanceQuerySchema,
  type LeavePreviewQuery,
  leavePreviewQuerySchema,
  type ListLeaveBalancesQuery,
  listLeaveBalancesQuerySchema,
  type ListMyRequestsQuery,
  listMyRequestsQuerySchema,
  type ListRequestsQuery,
  listRequestsQuerySchema,
  type BulkApprovalInput,
  bulkApprovalSchema,
  type CreateDelegationInput,
  createDelegationSchema,
  configurableRequestTypeSchema,
  delegateCandidatesQuerySchema,
  type ListDelegationsQuery,
  listDelegationsQuerySchema,
  type SaveApprovalFlowInput,
  saveApprovalFlowSchema,
  type PendingApprovalsQuery,
  pendingApprovalsQuerySchema,
  REQUEST_ATTACHMENT_MAX_BYTES,
  type RejectApprovalInput,
  rejectApprovalSchema,
  type UpdateLeaveTypeInput,
  updateLeaveTypeSchema,
} from '@hris/shared';
import type { AuthUser } from '../auth/auth.types.js';
import { AnyPermission, CurrentUser, Permissions } from '../auth/decorators.js';
import { assertEmployeeInScope, resolveEmployeeScope } from '../auth/scope/employee-scope.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ApprovalFlowsService } from './approval-flows.service.js';
import { ApprovalService } from './approval.service.js';
import { DelegationsService } from './delegations.service.js';
import { z } from 'zod';
import type { UploadedAttachment } from './attachments.js';
import { CorrectionsService } from './corrections.service.js';
import { LEAVE_READ_RULE, LeaveBalanceService } from './leave-balance.service.js';
import { LeaveRequestsService } from './leave-requests.service.js';
import { LeaveTypesService } from './leave-types.service.js';
import { OvertimeService } from './overtime.service.js';
import { selfEmployeeId } from './request-access.js';

type IdParam = { id: string };
const flowTypeParamSchema = z.object({ requestType: configurableRequestTypeSchema });
type FlowTypeParam = z.infer<typeof flowTypeParamSchema>;
const companyIdQuerySchema = z.object({ companyId: z.string().uuid().optional() });

const attachmentUpload = FileInterceptor('attachment', {
  // Batas multer sedikit di atas batas aplikasi agar pesan error tetap dari validasi kita.
  limits: { fileSize: REQUEST_ATTACHMENT_MAX_BYTES + 1, files: 1, fields: 20 },
});
const READ_REQUESTS = ['leave:manage', 'request:approve', 'attendance:read-all'] as const;
const ANY_REQUEST = ['request:self', ...READ_REQUESTS] as const;

@ApiTags('Cuti')
@ApiBearerAuth()
@Controller()
export class LeaveController {
  constructor(
    private readonly types: LeaveTypesService,
    private readonly balances: LeaveBalanceService,
    private readonly requests: LeaveRequestsService,
    private readonly prisma: PrismaService,
  ) {}

  // ---------------------------------------------------------------- jenis cuti (T-07.01)

  @Get('leave-types')
  @AnyPermission('request:self', 'leave:manage')
  @ApiOperation({ summary: 'Daftar jenis cuti perusahaan' })
  listTypes(
    @CurrentUser() user: AuthUser,
    @Query({ schema: companyQuerySchema }) query: { companyId?: string },
  ) {
    return this.types.list(user, query.companyId);
  }

  @Post('leave-types')
  @Permissions('leave:manage')
  @ApiOperation({ summary: 'Tambah jenis cuti' })
  createType(
    @CurrentUser() user: AuthUser,
    @Body({ schema: createLeaveTypeSchema }) body: CreateLeaveTypeInput,
  ) {
    return this.types.create(user, body);
  }

  @Patch('leave-types/:id')
  @Permissions('leave:manage')
  @ApiOperation({ summary: 'Ubah jenis cuti' })
  updateType(
    @CurrentUser() user: AuthUser,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: updateLeaveTypeSchema }) body: UpdateLeaveTypeInput,
  ) {
    return this.types.update(user, params.id, body);
  }

  @Delete('leave-types/:id')
  @Permissions('leave:manage')
  @ApiOperation({ summary: 'Hapus jenis cuti (riwayat pengajuan tetap tersimpan)' })
  removeType(@CurrentUser() user: AuthUser, @Param({ schema: idParamSchema }) params: IdParam) {
    return this.types.remove(user, params.id);
  }

  // ---------------------------------------------------------------- saldo (T-07.02, T-07.12)

  @Get('leave-balances/me')
  @Permissions('request:self')
  @ApiOperation({ summary: 'Saldo cuti saya per jenis' })
  myBalances(
    @CurrentUser() user: AuthUser,
    @Query({ schema: leaveBalanceQuerySchema }) query: LeaveBalanceQuery,
  ) {
    return this.balances.summary(selfEmployeeId(user), query.year);
  }

  @Get('leave-balances/employee')
  @AnyPermission('leave:manage', 'request:approve')
  @ApiOperation({ summary: 'Saldo cuti seorang karyawan (HR/atasan)' })
  async employeeBalances(
    @CurrentUser() user: AuthUser,
    @Query({ schema: leaveBalanceQuerySchema }) query: LeaveBalanceQuery,
  ) {
    const employeeId = query.employeeId ?? selfEmployeeId(user);
    await assertEmployeeInScope(
      this.prisma,
      resolveEmployeeScope(user, LEAVE_READ_RULE),
      employeeId,
    );
    return this.balances.summary(employeeId, query.year);
  }

  @Get('leave-balances')
  @AnyPermission('leave:manage', 'request:approve')
  @ApiOperation({ summary: 'Saldo cuti karyawan (HR: perusahaan, atasan: tim)' })
  listBalances(
    @CurrentUser() user: AuthUser,
    @Query({ schema: listLeaveBalancesQuerySchema }) query: ListLeaveBalancesQuery,
  ) {
    return this.balances.list(user, query);
  }

  @Post('leave-balances/adjust')
  @Permissions('leave:manage')
  @ApiOperation({ summary: 'Penyesuaian saldo cuti manual (tercatat dengan alasan)' })
  adjust(
    @CurrentUser() user: AuthUser,
    @Body({ schema: adjustLeaveBalanceSchema }) body: AdjustLeaveBalanceInput,
  ) {
    return this.balances.adjust(user, body);
  }

  @Post('leave-balances/generate')
  @Permissions('leave:manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Generate/segarkan saldo seluruh karyawan untuk satu tahun' })
  generate(
    @CurrentUser() user: AuthUser,
    @Body({ schema: generateLeaveBalancesSchema }) body: GenerateLeaveBalancesInput,
  ) {
    return this.balances.generate(user, body);
  }

  @Get('leave-balances/:id/adjustments')
  @AnyPermission('leave:manage', 'request:approve')
  @ApiOperation({ summary: 'Riwayat penyesuaian saldo' })
  adjustments(@CurrentUser() user: AuthUser, @Param({ schema: idParamSchema }) params: IdParam) {
    return this.balances.adjustments(user, params.id);
  }

  // ---------------------------------------------------------------- pengajuan (T-07.03–04)

  @Get('leave-requests/preview')
  @Permissions('request:self')
  @ApiOperation({ summary: 'Hitung hari kerja efektif & cek saldo sebelum mengajukan' })
  preview(
    @CurrentUser() user: AuthUser,
    @Query({ schema: leavePreviewQuerySchema }) query: LeavePreviewQuery,
  ) {
    return this.requests.preview(user, query);
  }

  @Post('leave-requests')
  @Permissions('request:self')
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Ajukan cuti/izin/sakit (lampiran opsional: field "attachment")' })
  @UseInterceptors(attachmentUpload)
  createRequest(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: UploadedAttachment | undefined,
    @Body({ schema: createLeaveRequestSchema }) body: CreateLeaveRequestInput,
  ) {
    return this.requests.create(user, body, file);
  }

  @Get('leave-requests/me')
  @Permissions('request:self')
  @ApiOperation({ summary: 'Pengajuan cuti saya' })
  myRequests(
    @CurrentUser() user: AuthUser,
    @Query({ schema: listMyRequestsQuerySchema }) query: ListMyRequestsQuery,
  ) {
    return this.requests.listMine(user, query);
  }

  @Get('leave-requests')
  @AnyPermission(...READ_REQUESTS)
  @ApiOperation({ summary: 'Pengajuan cuti karyawan dalam cakupan' })
  listRequests(
    @CurrentUser() user: AuthUser,
    @Query({ schema: listRequestsQuerySchema }) query: ListRequestsQuery,
  ) {
    return this.requests.list(user, query);
  }

  @Get('leave-requests/:id')
  @AnyPermission(...ANY_REQUEST)
  @ApiOperation({ summary: 'Detail pengajuan cuti + riwayat persetujuan' })
  detail(@CurrentUser() user: AuthUser, @Param({ schema: idParamSchema }) params: IdParam) {
    return this.requests.detail(user, params.id);
  }

  @Post('leave-requests/:id/cancel')
  @AnyPermission('request:self', 'leave:manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Batalkan pengajuan cuti (saldo dikembalikan bila sudah disetujui)' })
  cancel(
    @CurrentUser() user: AuthUser,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: cancelRequestSchema }) body: CancelRequestInput,
  ) {
    return this.requests.cancel(user, params.id, body.reason);
  }
}

@ApiTags('Lembur')
@ApiBearerAuth()
@Controller('overtime-requests')
export class OvertimeController {
  constructor(private readonly overtime: OvertimeService) {}

  @Post()
  @Permissions('request:self')
  @ApiOperation({ summary: 'Ajukan lembur (sebelum atau sesudah dikerjakan)' })
  create(
    @CurrentUser() user: AuthUser,
    @Body({ schema: createOvertimeRequestSchema }) body: CreateOvertimeRequestInput,
  ) {
    return this.overtime.create(user, body);
  }

  @Get('me')
  @Permissions('request:self')
  @ApiOperation({ summary: 'Pengajuan lembur saya' })
  mine(
    @CurrentUser() user: AuthUser,
    @Query({ schema: listMyRequestsQuerySchema }) query: ListMyRequestsQuery,
  ) {
    return this.overtime.listMine(user, query);
  }

  @Get()
  @AnyPermission(...READ_REQUESTS)
  @ApiOperation({ summary: 'Pengajuan lembur karyawan dalam cakupan' })
  list(
    @CurrentUser() user: AuthUser,
    @Query({ schema: listRequestsQuerySchema }) query: ListRequestsQuery,
  ) {
    return this.overtime.list(user, query);
  }

  @Get(':id')
  @AnyPermission(...ANY_REQUEST)
  @ApiOperation({ summary: 'Detail lembur + jam absen aktual' })
  detail(@CurrentUser() user: AuthUser, @Param({ schema: idParamSchema }) params: IdParam) {
    return this.overtime.detail(user, params.id);
  }

  @Post(':id/cancel')
  @AnyPermission('request:self', 'leave:manage', 'attendance:manual')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Batalkan pengajuan lembur' })
  cancel(
    @CurrentUser() user: AuthUser,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: cancelRequestSchema }) body: CancelRequestInput,
  ) {
    return this.overtime.cancel(user, params.id, body.reason);
  }
}

@ApiTags('Koreksi Absensi')
@ApiBearerAuth()
@Controller('attendance-corrections')
export class CorrectionsController {
  constructor(private readonly corrections: CorrectionsService) {}

  @Post()
  @Permissions('request:self')
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Ajukan koreksi jam absen (lampiran opsional: field "attachment")' })
  @UseInterceptors(attachmentUpload)
  create(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: UploadedAttachment | undefined,
    @Body({ schema: createCorrectionSchema }) body: CreateCorrectionInput,
  ) {
    return this.corrections.create(user, body, file);
  }

  @Get('me')
  @Permissions('request:self')
  @ApiOperation({ summary: 'Pengajuan koreksi saya' })
  mine(
    @CurrentUser() user: AuthUser,
    @Query({ schema: listMyRequestsQuerySchema }) query: ListMyRequestsQuery,
  ) {
    return this.corrections.listMine(user, query);
  }

  @Get()
  @AnyPermission(...READ_REQUESTS)
  @ApiOperation({ summary: 'Pengajuan koreksi karyawan dalam cakupan' })
  list(
    @CurrentUser() user: AuthUser,
    @Query({ schema: listRequestsQuerySchema }) query: ListRequestsQuery,
  ) {
    return this.corrections.list(user, query);
  }

  @Get(':id')
  @AnyPermission(...ANY_REQUEST)
  @ApiOperation({ summary: 'Detail koreksi + riwayat persetujuan' })
  detail(@CurrentUser() user: AuthUser, @Param({ schema: idParamSchema }) params: IdParam) {
    return this.corrections.detail(user, params.id);
  }

  @Post(':id/cancel')
  @AnyPermission('request:self', 'leave:manage', 'attendance:manual')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Batalkan koreksi yang masih menunggu' })
  cancel(@CurrentUser() user: AuthUser, @Param({ schema: idParamSchema }) params: IdParam) {
    return this.corrections.cancel(user, params.id);
  }
}

@ApiTags('Persetujuan')
@ApiBearerAuth()
@Controller('approvals')
export class ApprovalsController {
  constructor(
    private readonly approvals: ApprovalService,
    private readonly delegations: DelegationsService,
  ) {}

  @Post('bulk')
  @Permissions('request:approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Setujui/tolak banyak pengajuan sekaligus (hasil per langkah)' })
  bulk(
    @CurrentUser() user: AuthUser,
    @Body({ schema: bulkApprovalSchema }) body: BulkApprovalInput,
  ) {
    return this.approvals.bulk(user, body);
  }

  @Get('delegations')
  @Permissions('request:approve')
  @ApiOperation({ summary: 'Delegasi persetujuan (milik saya / seluruh perusahaan untuk HR)' })
  listDelegations(
    @CurrentUser() user: AuthUser,
    @Query({ schema: listDelegationsQuerySchema }) query: ListDelegationsQuery,
  ) {
    return this.delegations.list(user, query);
  }

  @Get('delegations/candidates')
  @Permissions('request:approve')
  @ApiOperation({ summary: 'Calon penerima delegasi (pengguna berizin menyetujui)' })
  delegateCandidates(
    @CurrentUser() user: AuthUser,
    @Query({ schema: delegateCandidatesQuerySchema }) query: { search?: string },
  ) {
    return this.delegations.candidates(user, query.search);
  }

  @Post('delegations')
  @Permissions('request:approve')
  @ApiOperation({ summary: 'Delegasikan persetujuan selama rentang tanggal' })
  createDelegation(
    @CurrentUser() user: AuthUser,
    @Body({ schema: createDelegationSchema }) body: CreateDelegationInput,
  ) {
    return this.delegations.create(user, body);
  }

  @Delete('delegations/:id')
  @Permissions('request:approve')
  @ApiOperation({ summary: 'Cabut delegasi' })
  revokeDelegation(
    @CurrentUser() user: AuthUser,
    @Param({ schema: idParamSchema }) params: IdParam,
  ) {
    return this.delegations.revoke(user, params.id);
  }

  @Get('pending')
  @Permissions('request:approve')
  @ApiOperation({ summary: 'Pengajuan yang menunggu keputusan saya (langkah aktif)' })
  pending(
    @CurrentUser() user: AuthUser,
    @Query({ schema: pendingApprovalsQuerySchema }) query: PendingApprovalsQuery,
  ) {
    return this.approvals.pending(user, query);
  }

  @Get('pending/count')
  @Permissions('request:approve')
  @ApiOperation({ summary: 'Jumlah pengajuan yang menunggu keputusan saya' })
  count(@CurrentUser() user: AuthUser) {
    return this.approvals.pendingCount(user);
  }

  @Post(':id/approve')
  @Permissions('request:approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Setujui langkah persetujuan' })
  approve(
    @CurrentUser() user: AuthUser,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: approvalDecisionSchema }) body: ApprovalDecisionInput,
  ) {
    return this.approvals.decide(user, params.id, 'APPROVED', body.note);
  }

  @Post(':id/reject')
  @Permissions('request:approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Tolak pengajuan (wajib alasan)' })
  reject(
    @CurrentUser() user: AuthUser,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: rejectApprovalSchema }) body: RejectApprovalInput,
  ) {
    return this.approvals.decide(user, params.id, 'REJECTED', body.note);
  }
}

@ApiTags('Persetujuan')
@ApiBearerAuth()
@Controller('approval-flows')
export class ApprovalFlowsController {
  constructor(private readonly flows: ApprovalFlowsService) {}

  @Get()
  @Permissions('settings:manage')
  @ApiOperation({ summary: 'Alur persetujuan per jenis pengajuan (beserta daftar peran)' })
  list(
    @CurrentUser() user: AuthUser,
    @Query({ schema: companyIdQuerySchema }) query: { companyId?: string },
  ) {
    return this.flows.list(user, query.companyId);
  }

  @Put(':requestType')
  @Permissions('settings:manage')
  @ApiOperation({ summary: 'Simpan alur persetujuan (berlaku untuk pengajuan baru)' })
  save(
    @CurrentUser() user: AuthUser,
    @Param({ schema: flowTypeParamSchema }) params: FlowTypeParam,
    @Body({ schema: saveApprovalFlowSchema }) body: SaveApprovalFlowInput,
  ) {
    return this.flows.save(user, params.requestType, body);
  }

  @Delete(':requestType')
  @Permissions('settings:manage')
  @ApiOperation({ summary: 'Kembalikan alur ke bawaan (atasan langsung)' })
  reset(
    @CurrentUser() user: AuthUser,
    @Param({ schema: flowTypeParamSchema }) params: FlowTypeParam,
    @Query({ schema: companyIdQuerySchema }) query: { companyId?: string },
  ) {
    return this.flows.reset(user, params.requestType, query.companyId);
  }
}
