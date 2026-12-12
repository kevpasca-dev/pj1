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
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CompanyScopedQuery,
  type CompanySettingsPatch,
  type CreateCompanyInput,
  type CreateDepartmentInput,
  type CreatePositionInput,
  type UpdateCompanyInput,
  type UpdateDepartmentInput,
  type UpdatePositionInput,
  companyScopedQuerySchema,
  companySettingsPatchSchema,
  createCompanySchema,
  createDepartmentSchema,
  createPositionSchema,
  idParamSchema,
  updateCompanySchema,
  updateDepartmentSchema,
  updatePositionSchema,
} from '@hris/shared';
import type { AuthUser } from '../auth/auth.types.js';
import { AnyPermission, CurrentUser, Permissions } from '../auth/decorators.js';
import { CompaniesService } from './companies.service.js';
import { DepartmentsService } from './departments.service.js';
import { LookupsService } from './lookups.service.js';
import { PositionsService } from './positions.service.js';
import { SkipAudit } from '../audit/audit.decorators.js';

type IdParam = { id: string };

@ApiTags('Perusahaan')
@ApiBearerAuth()
@Controller('companies')
export class CompaniesController {
  constructor(private readonly companies: CompaniesService) {}

  @Get()
  @AnyPermission('company:read', 'company:manage')
  list(@CurrentUser() user: AuthUser) {
    return this.companies.list(user);
  }

  @Post()
  @Permissions('company:manage')
  @ApiOperation({ summary: 'Tambah perusahaan (Super Admin pusat)' })
  create(
    @CurrentUser() user: AuthUser,
    @Body({ schema: createCompanySchema }) body: CreateCompanyInput,
  ) {
    return this.companies.create(user, body);
  }

  @Get(':id')
  @AnyPermission('company:read', 'company:manage')
  get(@CurrentUser() user: AuthUser, @Param({ schema: idParamSchema }) params: IdParam) {
    return this.companies.get(user, params.id);
  }

  @Patch(':id')
  @Permissions('company:manage')
  update(
    @CurrentUser() user: AuthUser,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: updateCompanySchema }) body: UpdateCompanyInput,
  ) {
    return this.companies.update(user, params.id, body);
  }

  @Delete(':id')
  @Permissions('company:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Hapus perusahaan tanpa karyawan (Super Admin pusat)' })
  async remove(@CurrentUser() user: AuthUser, @Param({ schema: idParamSchema }) params: IdParam) {
    await this.companies.remove(user, params.id);
  }

  @Get(':id/settings')
  @AnyPermission('settings:manage', 'company:manage')
  @ApiOperation({ summary: 'Pengaturan perusahaan (sudah digabung dengan nilai default)' })
  getSettings(@CurrentUser() user: AuthUser, @Param({ schema: idParamSchema }) params: IdParam) {
    return this.companies.getSettings(user, params.id);
  }

  @Patch(':id/settings')
  // Dicatat oleh CompaniesService beserta nilai sebelum/sesudah.
  @SkipAudit()
  @Permissions('settings:manage')
  @ApiOperation({ summary: 'Ubah sebagian pengaturan perusahaan' })
  updateSettings(
    @CurrentUser() user: AuthUser,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: companySettingsPatchSchema }) body: CompanySettingsPatch,
  ) {
    return this.companies.updateSettings(user, params.id, body);
  }
}

@ApiTags('Organisasi')
@ApiBearerAuth()
@Controller('departments')
export class DepartmentsController {
  constructor(private readonly departments: DepartmentsService) {}

  @Get()
  @AnyPermission('organization:read', 'organization:manage')
  list(
    @CurrentUser() user: AuthUser,
    @Query({ schema: companyScopedQuerySchema }) query: CompanyScopedQuery,
  ) {
    return this.departments.list(user, query.companyId);
  }

  @Get('tree')
  @AnyPermission('organization:read', 'organization:manage')
  @ApiOperation({ summary: 'Struktur departemen dalam bentuk pohon' })
  tree(
    @CurrentUser() user: AuthUser,
    @Query({ schema: companyScopedQuerySchema }) query: CompanyScopedQuery,
  ) {
    return this.departments.tree(user, query.companyId);
  }

  @Get(':id')
  @AnyPermission('organization:read', 'organization:manage')
  get(@CurrentUser() user: AuthUser, @Param({ schema: idParamSchema }) params: IdParam) {
    return this.departments.get(user, params.id);
  }

  @Post()
  @Permissions('organization:manage')
  create(
    @CurrentUser() user: AuthUser,
    @Body({ schema: createDepartmentSchema }) body: CreateDepartmentInput,
  ) {
    return this.departments.create(user, body);
  }

  @Patch(':id')
  @Permissions('organization:manage')
  update(
    @CurrentUser() user: AuthUser,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: updateDepartmentSchema }) body: UpdateDepartmentInput,
  ) {
    return this.departments.update(user, params.id, body);
  }

  @Delete(':id')
  @Permissions('organization:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@CurrentUser() user: AuthUser, @Param({ schema: idParamSchema }) params: IdParam) {
    await this.departments.remove(user, params.id);
  }
}

@ApiTags('Organisasi')
@ApiBearerAuth()
@Controller('positions')
export class PositionsController {
  constructor(private readonly positions: PositionsService) {}

  @Get()
  @AnyPermission('organization:read', 'organization:manage')
  list(
    @CurrentUser() user: AuthUser,
    @Query({ schema: companyScopedQuerySchema }) query: CompanyScopedQuery,
  ) {
    return this.positions.list(user, query.companyId);
  }

  @Post()
  @Permissions('organization:manage')
  create(
    @CurrentUser() user: AuthUser,
    @Body({ schema: createPositionSchema }) body: CreatePositionInput,
  ) {
    return this.positions.create(user, body);
  }

  @Patch(':id')
  @Permissions('organization:manage')
  update(
    @CurrentUser() user: AuthUser,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: updatePositionSchema }) body: UpdatePositionInput,
  ) {
    return this.positions.update(user, params.id, body);
  }

  @Delete(':id')
  @Permissions('organization:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@CurrentUser() user: AuthUser, @Param({ schema: idParamSchema }) params: IdParam) {
    await this.positions.remove(user, params.id);
  }
}

@ApiTags('Organisasi')
@ApiBearerAuth()
@Controller('organization')
export class LookupsController {
  constructor(private readonly lookups: LookupsService) {}

  @Get('lookups')
  @AnyPermission('organization:read', 'employee:read', 'employee:manage')
  @ApiOperation({ summary: 'Pilihan departemen, jabatan, lokasi & peran untuk form' })
  get(
    @CurrentUser() user: AuthUser,
    @Query({ schema: companyScopedQuerySchema }) query: CompanyScopedQuery,
  ) {
    return this.lookups.get(user, query.companyId);
  }
}
