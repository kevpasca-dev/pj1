import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { idParamSchema, type ListAuditLogsQuery, listAuditLogsQuerySchema } from '@hris/shared';
import { z } from 'zod';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, Permissions } from '../auth/decorators.js';
import { AuditService } from './audit.service.js';

const facetsQuerySchema = z.object({ companyId: z.string().uuid().optional() });

@ApiTags('Audit log')
@ApiBearerAuth()
@Controller('audit-logs')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  @Permissions('audit:read')
  @ApiOperation({ summary: 'Daftar audit log (filter pelaku, aksi, entitas, tanggal, pencarian)' })
  list(
    @CurrentUser() user: AuthUser,
    @Query({ schema: listAuditLogsQuerySchema }) query: ListAuditLogsQuery,
  ) {
    return this.audit.list(user, query);
  }

  @Get('facets')
  @Permissions('audit:read')
  @ApiOperation({ summary: 'Daftar aksi & entitas yang tercatat (untuk filter)' })
  facets(
    @CurrentUser() user: AuthUser,
    @Query({ schema: facetsQuerySchema }) query: { companyId?: string },
  ) {
    return this.audit.facets(user, query.companyId);
  }

  @Get(':id')
  @Permissions('audit:read')
  @ApiOperation({ summary: 'Detail audit log (sebelum/sesudah)' })
  get(@CurrentUser() user: AuthUser, @Param({ schema: idParamSchema }) params: { id: string }) {
    return this.audit.get(user, params.id);
  }
}
