import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type ListDevicesQuery,
  type UpdateDeviceInput,
  idParamSchema,
  listDevicesQuerySchema,
  updateDeviceSchema,
} from '@hris/shared';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, Permissions } from '../auth/decorators.js';
import { DevicesService } from './devices.service.js';

@ApiTags('Perangkat')
@ApiBearerAuth()
@Controller('devices')
export class DevicesController {
  constructor(private readonly devices: DevicesService) {}

  @Get('me')
  @ApiOperation({ summary: 'Perangkat milik saya' })
  listMine(@CurrentUser() user: AuthUser) {
    return this.devices.listMine(user);
  }

  @Get()
  @Permissions('employee:manage')
  @ApiOperation({ summary: 'Daftar perangkat karyawan (HR)' })
  list(
    @CurrentUser() user: AuthUser,
    @Query({ schema: listDevicesQuerySchema }) query: ListDevicesQuery,
  ) {
    return this.devices.list(user, query);
  }

  @Patch(':id')
  @Permissions('employee:manage')
  @ApiOperation({ summary: 'Setujui / cabut kepercayaan perangkat' })
  setTrusted(
    @CurrentUser() user: AuthUser,
    @Param({ schema: idParamSchema }) params: { id: string },
    @Body({ schema: updateDeviceSchema }) body: UpdateDeviceInput,
  ) {
    return this.devices.setTrusted(user, params.id, body.isTrusted);
  }

  @Delete(':id')
  @Permissions('employee:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Hapus perangkat & cabut sesinya' })
  async remove(
    @CurrentUser() user: AuthUser,
    @Param({ schema: idParamSchema }) params: { id: string },
  ) {
    await this.devices.remove(user, params.id);
  }
}
