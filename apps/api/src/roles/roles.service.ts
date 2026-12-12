import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@hris/database';
import { type CreateRoleInput, PERMISSIONS, Role, type UpdateRoleInput } from '@hris/shared';
import type { AuthUser } from '../auth/auth.types.js';
import { assertCanGrant, roleTenantWhere } from '../auth/scope/tenant.js';
import { PrismaService } from '../prisma/prisma.service.js';

const ROLE_INCLUDE = {
  permissions: { include: { permission: { select: { key: true } } } },
  _count: { select: { users: true } },
} as const;

type RoleRecord = Prisma.RoleGetPayload<{ include: typeof ROLE_INCLUDE }>;

function toDto(role: RoleRecord) {
  return {
    id: role.id,
    code: role.code,
    name: role.name,
    description: role.description,
    isSystem: role.isSystem,
    companyId: role.companyId,
    permissions: role.permissions.map((rp) => rp.permission.key).sort(),
    userCount: role._count.users,
  };
}

@Injectable()
export class RolesService {
  constructor(private readonly prisma: PrismaService) {}

  listPermissions() {
    return Object.entries(PERMISSIONS).map(([key, description]) => ({
      key,
      module: key.split(':')[0]!,
      description,
    }));
  }

  async list(actor: AuthUser) {
    const roles = await this.prisma.role.findMany({
      where: roleTenantWhere(actor),
      include: ROLE_INCLUDE,
      orderBy: [{ isSystem: 'desc' }, { name: 'asc' }],
    });
    return roles.map(toDto);
  }

  async get(actor: AuthUser, id: string) {
    return toDto(await this.findVisible(actor, id));
  }

  async create(actor: AuthUser, input: CreateRoleInput) {
    assertCanGrant(actor, input.permissions);
    if ((Object.values(Role) as string[]).includes(input.code)) {
      throw new ConflictException({
        message: 'Kode peran sistem tidak boleh dipakai',
        code: 'ROLE_CODE_TAKEN',
      });
    }
    try {
      const role = await this.prisma.role.create({
        data: {
          code: input.code,
          name: input.name,
          description: input.description,
          companyId: actor.companyId,
          isSystem: false,
          permissions: { create: await this.permissionLinks(input.permissions) },
        },
        include: ROLE_INCLUDE,
      });
      return toDto(role);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException({
          message: 'Kode peran sudah dipakai',
          code: 'ROLE_CODE_TAKEN',
        });
      }
      throw error;
    }
  }

  async update(actor: AuthUser, id: string, input: UpdateRoleInput) {
    const role = await this.findVisible(actor, id);
    this.assertEditable(actor, role);
    if (role.code === Role.SUPER_ADMIN && input.permissions) {
      throw new BadRequestException({
        message: 'Izin Super Admin tidak dapat diubah',
        code: 'ROLE_LOCKED',
      });
    }
    if (input.permissions) assertCanGrant(actor, input.permissions);

    const links = input.permissions ? await this.permissionLinks(input.permissions) : null;
    const updated = await this.prisma.role.update({
      where: { id },
      data: {
        name: input.name,
        description: input.description,
        ...(links && { permissions: { deleteMany: {}, create: links } }),
      },
      include: ROLE_INCLUDE,
    });
    // Perubahan izin berlaku saat access token pengguna diperbarui (≤ masa berlaku token).
    return toDto(updated);
  }

  async remove(actor: AuthUser, id: string) {
    const role = await this.findVisible(actor, id);
    if (role.isSystem) {
      throw new BadRequestException({
        message: 'Peran sistem tidak dapat dihapus',
        code: 'ROLE_LOCKED',
      });
    }
    this.assertEditable(actor, role);
    if (role._count.users > 0) {
      throw new ConflictException({
        message: `Peran masih dipakai ${role._count.users} pengguna`,
        code: 'ROLE_IN_USE',
      });
    }
    await this.prisma.role.delete({ where: { id } });
  }

  private async findVisible(actor: AuthUser, id: string) {
    const role = await this.prisma.role.findFirst({
      where: { AND: [{ id }, roleTenantWhere(actor)] },
      include: ROLE_INCLUDE,
    });
    if (!role)
      throw new NotFoundException({ message: 'Peran tidak ditemukan', code: 'ROLE_NOT_FOUND' });
    return role;
  }

  /** Peran sistem berlaku lintas perusahaan → hanya boleh diubah admin lintas perusahaan. */
  private assertEditable(actor: AuthUser, role: RoleRecord) {
    if (role.companyId === null && actor.companyId !== null) {
      throw new ForbiddenException({
        message: 'Peran sistem hanya dapat diubah oleh Super Admin pusat',
        code: 'ROLE_LOCKED',
      });
    }
  }

  private async permissionLinks(keys: readonly string[]) {
    const permissions = await this.prisma.permission.findMany({
      where: { key: { in: [...new Set(keys)] } },
      select: { id: true },
    });
    return permissions.map((p) => ({ permissionId: p.id }));
  }
}
