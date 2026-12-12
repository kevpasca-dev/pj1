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
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CreateRoleInput,
  type UpdateRoleInput,
  createRoleSchema,
  idParamSchema,
  updateRoleSchema,
} from '@hris/shared';
import type { AuthUser } from '../auth/auth.types.js';
import { AnyPermission, CurrentUser, Permissions } from '../auth/decorators.js';
import { RolesService } from './roles.service.js';

@ApiTags('Peran & Izin')
@ApiBearerAuth()
@Controller('roles')
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  @Get('permissions')
  @AnyPermission('role:manage', 'user:manage')
  @ApiOperation({ summary: 'Katalog izin' })
  listPermissions() {
    return this.roles.listPermissions();
  }

  @Get()
  @AnyPermission('role:manage', 'user:manage')
  @ApiOperation({ summary: 'Daftar peran' })
  list(@CurrentUser() user: AuthUser) {
    return this.roles.list(user);
  }

  @Get(':id')
  @AnyPermission('role:manage', 'user:manage')
  get(@CurrentUser() user: AuthUser, @Param({ schema: idParamSchema }) params: { id: string }) {
    return this.roles.get(user, params.id);
  }

  @Post()
  @Permissions('role:manage')
  @ApiOperation({ summary: 'Buat peran khusus' })
  create(@CurrentUser() user: AuthUser, @Body({ schema: createRoleSchema }) body: CreateRoleInput) {
    return this.roles.create(user, body);
  }

  @Patch(':id')
  @Permissions('role:manage')
  @ApiOperation({ summary: 'Ubah nama/izin peran' })
  update(
    @CurrentUser() user: AuthUser,
    @Param({ schema: idParamSchema }) params: { id: string },
    @Body({ schema: updateRoleSchema }) body: UpdateRoleInput,
  ) {
    return this.roles.update(user, params.id, body);
  }

  @Delete(':id')
  @Permissions('role:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Hapus peran khusus (peran sistem tidak dapat dihapus)' })
  async remove(
    @CurrentUser() user: AuthUser,
    @Param({ schema: idParamSchema }) params: { id: string },
  ) {
    await this.roles.remove(user, params.id);
  }
}
