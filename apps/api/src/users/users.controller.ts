import {
  Body,
  Controller,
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
  type CreateUserInput,
  type ListUsersQuery,
  type UpdateUserInput,
  createUserSchema,
  idParamSchema,
  listUsersQuerySchema,
  updateUserSchema,
} from '@hris/shared';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, Permissions } from '../auth/decorators.js';
import { UsersService } from './users.service.js';

@ApiTags('Pengguna')
@ApiBearerAuth()
@Permissions('user:manage')
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @ApiOperation({ summary: 'Daftar akun pengguna' })
  list(
    @CurrentUser() user: AuthUser,
    @Query({ schema: listUsersQuerySchema }) query: ListUsersQuery,
  ) {
    return this.users.list(user, query);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param({ schema: idParamSchema }) params: { id: string }) {
    return this.users.get(user, params.id);
  }

  @Post()
  @ApiOperation({ summary: 'Buat akun & kirim email undangan' })
  create(@CurrentUser() user: AuthUser, @Body({ schema: createUserSchema }) body: CreateUserInput) {
    return this.users.create(user, body);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Ubah peran, status aktif, atau tautan karyawan' })
  update(
    @CurrentUser() user: AuthUser,
    @Param({ schema: idParamSchema }) params: { id: string },
    @Body({ schema: updateUserSchema }) body: UpdateUserInput,
  ) {
    return this.users.update(user, params.id, body);
  }

  @Post(':id/unlock')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Buka kunci akun setelah gagal login berulang' })
  unlock(@CurrentUser() user: AuthUser, @Param({ schema: idParamSchema }) params: { id: string }) {
    return this.users.unlock(user, params.id);
  }

  @Post(':id/resend-invite')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Kirim ulang email undangan/atur password' })
  async resendInvite(
    @CurrentUser() user: AuthUser,
    @Param({ schema: idParamSchema }) params: { id: string },
  ) {
    await this.users.resendInvite(user, params.id);
  }
}
