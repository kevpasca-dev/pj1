import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@hris/database';
import {
  type CreateUserInput,
  type ListUsersQuery,
  type Paginated,
  type UpdateUserInput,
  buildPaginationMeta,
} from '@hris/shared';
import { AccessRevocationService } from '../auth/access-revocation.service.js';
import { AuthService } from '../auth/auth.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { PasswordService } from '../auth/password.service.js';
import {
  assertCanGrant,
  isCrossCompany,
  roleTenantWhere,
  userTenantWhere,
} from '../auth/scope/tenant.js';
import { PrismaService } from '../prisma/prisma.service.js';

const USER_SELECT = {
  id: true,
  email: true,
  isActive: true,
  lastLoginAt: true,
  lockedUntil: true,
  createdAt: true,
  role: {
    select: {
      id: true,
      code: true,
      name: true,
      permissions: { select: { permission: { select: { key: true } } } },
    },
  },
  employee: { select: { id: true, employeeNo: true, fullName: true, companyId: true } },
  kioskLocation: { select: { id: true, name: true } },
} satisfies Prisma.UserSelect;

type UserRecord = Prisma.UserGetPayload<{ select: typeof USER_SELECT }>;

export interface UserDto {
  id: string;
  email: string;
  isActive: boolean;
  isLocked: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
  role: { id: string; code: string; name: string };
  employee: { id: string; employeeNo: string; fullName: string } | null;
  kioskLocation: { id: string; name: string } | null;
}

function toDto(user: UserRecord): UserDto {
  return {
    id: user.id,
    email: user.email,
    isActive: user.isActive,
    isLocked: !!user.lockedUntil && user.lockedUntil > new Date(),
    lastLoginAt: user.lastLoginAt,
    createdAt: user.createdAt,
    role: { id: user.role.id, code: user.role.code, name: user.role.name },
    employee: user.employee
      ? {
          id: user.employee.id,
          employeeNo: user.employee.employeeNo,
          fullName: user.employee.fullName,
        }
      : null,
    kioskLocation: user.kioskLocation,
  };
}

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly auth: AuthService,
    private readonly revocations: AccessRevocationService,
  ) {}

  async list(actor: AuthUser, query: ListUsersQuery): Promise<Paginated<UserDto>> {
    const where: Prisma.UserWhereInput = {
      AND: [
        userTenantWhere(actor),
        query.roleId ? { roleId: query.roleId } : {},
        query.isActive === undefined ? {} : { isActive: query.isActive },
        query.search
          ? {
              OR: [
                { email: { contains: query.search, mode: 'insensitive' } },
                { employee: { fullName: { contains: query.search, mode: 'insensitive' } } },
                { employee: { employeeNo: { contains: query.search, mode: 'insensitive' } } },
              ],
            }
          : {},
      ],
    };
    const [total, users] = await this.prisma.$transaction([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        select: USER_SELECT,
        orderBy: [{ email: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return {
      items: users.map(toDto),
      meta: buildPaginationMeta(query.page, query.pageSize, total),
    };
  }

  async get(actor: AuthUser, id: string): Promise<UserDto> {
    return toDto(await this.findVisible(actor, id));
  }

  /**
   * Buat akun. Password awal acak (tidak diketahui siapa pun); pengguna menerima email
   * undangan untuk membuat password sendiri.
   */
  async create(actor: AuthUser, input: CreateUserInput): Promise<UserDto> {
    await this.assertAssignableRole(actor, input.roleId);
    if (input.kioskLocationId) {
      await this.assertKioskLink(actor, input.roleId, input.kioskLocationId, input.employeeId);
    } else if (!isCrossCompany(actor) && !input.employeeId) {
      throw new BadRequestException({
        message: 'Akun harus ditautkan ke data karyawan',
        code: 'EMPLOYEE_REQUIRED',
      });
    }
    if (input.employeeId) await this.assertLinkableEmployee(actor, input.employeeId);

    const passwordHash = await this.passwords.hash(randomBytes(32).toString('base64url'));
    let user: UserRecord;
    try {
      user = await this.prisma.user.create({
        data: {
          email: input.email,
          passwordHash,
          roleId: input.roleId,
          employeeId: input.employeeId,
          kioskLocationId: input.kioskLocationId,
        },
        select: USER_SELECT,
      });
    } catch (error) {
      throw this.mapUniqueError(error);
    }
    await this.auth.sendInvite(user.id);
    return toDto(user);
  }

  async update(actor: AuthUser, id: string, input: UpdateUserInput): Promise<UserDto> {
    const target = await this.findManageable(actor, id);
    if (target.id === actor.id && (input.roleId !== undefined || input.isActive === false)) {
      throw new BadRequestException({
        message: 'Anda tidak dapat mengubah peran atau menonaktifkan akun sendiri',
        code: 'SELF_MODIFICATION',
      });
    }
    if (input.roleId) await this.assertAssignableRole(actor, input.roleId);
    if (input.employeeId) await this.assertLinkableEmployee(actor, input.employeeId, id);
    if (input.kioskLocationId) {
      await this.assertKioskLink(
        actor,
        input.roleId ?? target.role.id,
        input.kioskLocationId,
        input.employeeId === undefined ? target.employee?.id : input.employeeId,
      );
    }
    const kioskAfter =
      input.kioskLocationId === undefined ? target.kioskLocation?.id : input.kioskLocationId;
    if (input.employeeId === null && !kioskAfter && !isCrossCompany(actor)) {
      throw new BadRequestException({
        message: 'Akun harus ditautkan ke data karyawan',
        code: 'EMPLOYEE_REQUIRED',
      });
    }

    try {
      const [user] = await this.prisma.$transaction([
        this.prisma.user.update({
          where: { id },
          data: {
            roleId: input.roleId,
            isActive: input.isActive,
            // Awal masa retensi biometrik karyawan nonaktif (T-10.05).
            ...(input.isActive === undefined
              ? {}
              : {
                  deactivatedAt: input.isActive ? null : target.isActive ? new Date() : undefined,
                }),
            employeeId: input.employeeId,
            kioskLocationId: input.kioskLocationId,
          },
          select: USER_SELECT,
        }),
        // Nonaktif → semua sesi dicabut segera.
        ...(input.isActive === false
          ? [
              this.prisma.refreshToken.updateMany({
                where: { userId: id, revokedAt: null },
                data: { revokedAt: new Date() },
              }),
            ]
          : []),
      ]);
      if (input.isActive === false) await this.revocations.revokeUser(id);
      else if (input.isActive === true) await this.revocations.clear(id);
      return toDto(user);
    } catch (error) {
      throw this.mapUniqueError(error);
    }
  }

  async unlock(actor: AuthUser, id: string): Promise<UserDto> {
    await this.findManageable(actor, id);
    const user = await this.prisma.user.update({
      where: { id },
      data: { failedLoginCount: 0, lockedUntil: null },
      select: USER_SELECT,
    });
    return toDto(user);
  }

  async resendInvite(actor: AuthUser, id: string): Promise<void> {
    const user = await this.findManageable(actor, id);
    if (!user.isActive) {
      throw new BadRequestException({ message: 'Akun tidak aktif', code: 'USER_INACTIVE' });
    }
    await this.auth.sendInvite(id);
  }

  private async findVisible(actor: AuthUser, id: string): Promise<UserRecord> {
    const user = await this.prisma.user.findFirst({
      where: { AND: [{ id }, userTenantWhere(actor)] },
      select: USER_SELECT,
    });
    if (!user)
      throw new NotFoundException({ message: 'Pengguna tidak ditemukan', code: 'USER_NOT_FOUND' });
    return user;
  }

  /** Pengguna dengan hak lebih tinggi dari aktor tidak boleh diubah olehnya. */
  private async findManageable(actor: AuthUser, id: string): Promise<UserRecord> {
    const user = await this.findVisible(actor, id);
    assertCanGrant(
      actor,
      user.role.permissions.map((rp) => rp.permission.key),
    );
    return user;
  }

  /** Peran ada di tenant aktor dan izinnya tidak melebihi izin aktor. */
  async assertAssignableRole(actor: AuthUser, roleId: string): Promise<void> {
    const role = await this.prisma.role.findFirst({
      where: { AND: [{ id: roleId }, roleTenantWhere(actor)] },
      select: { permissions: { select: { permission: { select: { key: true } } } } },
    });
    if (!role)
      throw new BadRequestException({ message: 'Peran tidak ditemukan', code: 'ROLE_NOT_FOUND' });
    assertCanGrant(
      actor,
      role.permissions.map((rp) => rp.permission.key),
    );
  }

  /** Akun kiosk: peran ber-izin attendance:kiosk, lokasi di perusahaan aktor, tanpa karyawan. */
  private async assertKioskLink(
    actor: AuthUser,
    roleId: string,
    locationId: string,
    employeeId: string | null | undefined,
  ) {
    if (employeeId) {
      throw new BadRequestException({
        message: 'Akun kiosk tidak boleh ditautkan ke karyawan',
        code: 'KIOSK_WITH_EMPLOYEE',
      });
    }
    const [role, location] = await Promise.all([
      this.prisma.role.findUnique({
        where: { id: roleId },
        select: { permissions: { select: { permission: { select: { key: true } } } } },
      }),
      this.prisma.workLocation.findFirst({
        where: {
          id: locationId,
          ...(isCrossCompany(actor) ? {} : { companyId: actor.companyId! }),
        },
        select: { id: true },
      }),
    ]);
    if (!role?.permissions.some((rp) => rp.permission.key === 'attendance:kiosk')) {
      throw new BadRequestException({
        message: 'Lokasi kiosk hanya untuk peran dengan izin mode kiosk',
        code: 'ROLE_NOT_KIOSK',
      });
    }
    if (!location) {
      throw new BadRequestException({
        message: 'Lokasi kerja tidak ditemukan',
        code: 'WORK_LOCATION_NOT_FOUND',
      });
    }
  }

  private async assertLinkableEmployee(actor: AuthUser, employeeId: string, userId?: string) {
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, ...(isCrossCompany(actor) ? {} : { companyId: actor.companyId! }) },
      select: { user: { select: { id: true } } },
    });
    if (!employee) {
      throw new BadRequestException({
        message: 'Karyawan tidak ditemukan',
        code: 'EMPLOYEE_NOT_FOUND',
      });
    }
    if (employee.user && employee.user.id !== userId) {
      throw new ConflictException({
        message: 'Karyawan sudah memiliki akun',
        code: 'EMPLOYEE_HAS_ACCOUNT',
      });
    }
  }

  private mapUniqueError(error: unknown): unknown {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return new ConflictException({
        message: 'Email atau karyawan sudah dipakai akun lain',
        code: 'USER_EXISTS',
      });
    }
    return error;
  }
}
