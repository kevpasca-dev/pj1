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
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type ConfirmDocumentUploadInput,
  type CreateEmployeeInput,
  type ListEmployeesQuery,
  type RequestDocumentUploadInput,
  type StartImportInput,
  type UpdateEmployeeInput,
  type UpdateMyProfileInput,
  IMPORT_MAX_BYTES,
  confirmDocumentUploadSchema,
  createEmployeeSchema,
  idParamSchema,
  listEmployeesQuerySchema,
  requestDocumentUploadSchema,
  startImportSchema,
  updateEmployeeSchema,
  updateMyProfileSchema,
} from '@hris/shared';
import { z } from 'zod';
import type { AuthUser } from '../auth/auth.types.js';
import { AnyPermission, CurrentUser, Permissions } from '../auth/decorators.js';
import { DocumentsService } from './documents.service.js';
import { EmployeesService } from './employees.service.js';
import {
  EmployeeImportService,
  type UploadedImportFile,
  XLSX_MIME,
} from './import/import.service.js';
import { Audit } from '../audit/audit.decorators.js';

type IdParam = { id: string };
const documentParamSchema = z.object({ id: z.string().uuid(), documentId: z.string().uuid() });
const jobParamSchema = z.object({ jobId: z.string().regex(/^\d{1,12}$/, 'ID impor tidak valid') });

@ApiTags('Karyawan')
@ApiBearerAuth()
@Controller('employees')
export class EmployeesController {
  constructor(
    private readonly employees: EmployeesService,
    private readonly documents: DocumentsService,
    private readonly imports: EmployeeImportService,
  ) {}

  // ---------------------------------------------------------------- profil saya (T-03.12)
  // Rute statis didaftarkan sebelum `:id`.

  @Get('me')
  @ApiOperation({ summary: 'Profil karyawan milik pengguna yang login' })
  getMe(@CurrentUser() user: AuthUser) {
    return this.employees.getMe(user);
  }

  @Patch('me')
  @ApiOperation({
    summary: 'Ubah data pribadi terbatas (telepon, alamat, tanggal lahir, jenis kelamin)',
  })
  updateMe(
    @CurrentUser() user: AuthUser,
    @Body({ schema: updateMyProfileSchema }) body: UpdateMyProfileInput,
  ) {
    return this.employees.updateMe(user, body);
  }

  // ---------------------------------------------------------------- impor (T-03.06)

  @Get('import/template')
  @Permissions('employee:import')
  @ApiOperation({ summary: 'Unduh template Excel impor karyawan' })
  async importTemplate() {
    return new StreamableFile(await this.imports.template(), {
      type: XLSX_MIME,
      disposition: 'attachment; filename="template-impor-karyawan.xlsx"',
    });
  }

  @Post('import')
  @Permissions('employee:import')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Mulai impor karyawan dari Excel (diproses di background)' })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: IMPORT_MAX_BYTES, files: 1 } }))
  startImport(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: UploadedImportFile | undefined,
    @Query({ schema: startImportSchema }) query: StartImportInput,
  ) {
    return this.imports.start(user, file, query);
  }

  @Get('import/:jobId')
  @Permissions('employee:import')
  importStatus(
    @CurrentUser() user: AuthUser,
    @Param({ schema: jobParamSchema }) params: { jobId: string },
  ) {
    return this.imports.status(user, params.jobId);
  }

  @Get('import/:jobId/errors')
  @Permissions('employee:import')
  @ApiOperation({ summary: 'Unduh laporan error impor (Excel)' })
  async importErrors(
    @CurrentUser() user: AuthUser,
    @Param({ schema: jobParamSchema }) params: { jobId: string },
  ) {
    return new StreamableFile(await this.imports.errorReport(user, params.jobId), {
      type: XLSX_MIME,
      disposition: `attachment; filename="error-impor-${params.jobId}.xlsx"`,
    });
  }

  // ---------------------------------------------------------------- CRUD (T-03.03, T-03.07)

  @Get()
  @AnyPermission('employee:read', 'employee:manage')
  list(
    @CurrentUser() user: AuthUser,
    @Query({ schema: listEmployeesQuerySchema }) query: ListEmployeesQuery,
  ) {
    return this.employees.list(user, query);
  }

  @Post()
  @Permissions('employee:manage')
  @ApiOperation({ summary: 'Tambah karyawan (opsional: buat akun & kirim undangan)' })
  create(
    @CurrentUser() user: AuthUser,
    @Body({ schema: createEmployeeSchema }) body: CreateEmployeeInput,
  ) {
    return this.employees.create(user, body);
  }

  @Get(':id')
  @AnyPermission('employee:read', 'employee:manage')
  get(@CurrentUser() user: AuthUser, @Param({ schema: idParamSchema }) params: IdParam) {
    return this.employees.get(user, params.id);
  }

  @Patch(':id')
  @Permissions('employee:manage')
  update(
    @CurrentUser() user: AuthUser,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: updateEmployeeSchema }) body: UpdateEmployeeInput,
  ) {
    return this.employees.update(user, params.id, body);
  }

  @Post(':id/deactivate')
  @Permissions('employee:manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Nonaktifkan karyawan: cabut akses, hapus data wajah & perangkat' })
  deactivate(@CurrentUser() user: AuthUser, @Param({ schema: idParamSchema }) params: IdParam) {
    return this.employees.deactivate(user, params.id);
  }

  @Post(':id/reactivate')
  @Permissions('employee:manage')
  @HttpCode(HttpStatus.OK)
  reactivate(@CurrentUser() user: AuthUser, @Param({ schema: idParamSchema }) params: IdParam) {
    return this.employees.reactivate(user, params.id);
  }

  // ---------------------------------------------------------------- dokumen (T-03.05)

  @Get(':id/documents')
  @ApiOperation({ summary: 'Daftar dokumen karyawan (diri sendiri atau dalam cakupan)' })
  listDocuments(@CurrentUser() user: AuthUser, @Param({ schema: idParamSchema }) params: IdParam) {
    return this.documents.list(user, params.id);
  }

  @Post(':id/documents/upload-url')
  @Permissions('employee:manage')
  @ApiOperation({ summary: 'Minta presigned URL untuk mengunggah dokumen ke object storage' })
  requestUpload(
    @CurrentUser() user: AuthUser,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: requestDocumentUploadSchema }) body: RequestDocumentUploadInput,
  ) {
    return this.documents.requestUpload(user, params.id, body);
  }

  @Post(':id/documents')
  @Permissions('employee:manage')
  @ApiOperation({ summary: 'Konfirmasi unggahan dokumen setelah file terkirim' })
  confirmUpload(
    @CurrentUser() user: AuthUser,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: confirmDocumentUploadSchema }) body: ConfirmDocumentUploadInput,
  ) {
    return this.documents.confirmUpload(user, params.id, body.uploadId);
  }

  @Audit({ action: 'employee.document_download' })
  @Get(':id/documents/:documentId/download')
  @ApiOperation({ summary: 'Presigned URL unduhan dokumen (berlaku 5 menit)' })
  download(
    @CurrentUser() user: AuthUser,
    @Param({ schema: documentParamSchema }) params: { id: string; documentId: string },
  ) {
    return this.documents.downloadUrl(user, params.id, params.documentId);
  }

  @Delete(':id/documents/:documentId')
  @Permissions('employee:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  async removeDocument(
    @CurrentUser() user: AuthUser,
    @Param({ schema: documentParamSchema }) params: { id: string; documentId: string },
  ) {
    await this.documents.remove(user, params.id, params.documentId);
  }
}
