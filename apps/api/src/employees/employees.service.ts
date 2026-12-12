import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { type Prisma, withTransaction } from '@hris/database';
import {
  type CreateEmployeeInput,
  type ListEmployeesQuery,
  type Paginated,
  Role,
  type UpdateEmployeeInput,
  type UpdateMyProfileInput,
  buildPaginationMeta,
} from '@hris/shared';
import { AccessRevocationService } from '../auth/access-revocation.service.js';
import { FaceService } from '../face/face.service.js';
import { AuthService } from '../auth/auth.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { PasswordService } from '../auth/password.service.js';
import {
  EMPLOYEE_READ_RULE,
  employeeScopeWhere,
  resolveEmployeeScope,
} from '../auth/scope/employee-scope.js';
import { isUniqueViolation, resolveCompanyId } from '../common/company-scope.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { fromDateString, toDateString } from '../common/dates.js';
import { UsersService } from '../users/users.service.js';

export const EMPLOYEE_LIST_SELECT = {
  id: true,
  companyId: true,
  employeeNo: true,
  fullName: true,
  email: true,
  phone: true,
  employmentStatus: true,
  joinDate: true,
  faceStatus: true,
  allowRemote: true,
  deletedAt: true,
  department: { select: { id: true, name: true } },
  position: { select: { id: true, name: true } },
  workLocation: { select: { id: true, name: true } },
  manager: { select: { id: true, fullName: true, employeeNo: true } },
  user: { select: { id: true, isActive: true } },
} satisfies Prisma.EmployeeSelect;

const EMPLOYEE_DETAIL_SELECT = {
  ...EMPLOYEE_LIST_SELECT,
  birthDate: true,
  gender: true,
  address: true,
  createdAt: true,
  updatedAt: true,
  user: {
    select: {
      id: true,
      email: true,
      isActive: true,
      lastLoginAt: true,
      lockedUntil: true,
      role: { select: { id: true, code: true, name: true } },
    },
  },
  headOf: { select: { id: true, name: true } },
  _count: {
    select: {
      documents: true,
      subordinates: { where: { deletedAt: null } },
      devices: true,
    },
  },
} satisfies Prisma.EmployeeSelect;

type ListRecord = Prisma.EmployeeGetPayload<{ select: typeof EMPLOYEE_LIST_SELECT }>;

export { fromDateString, toDateString };

export function toListDto({ deletedAt, joinDate, user, ...employee }: ListRecord) {
  return {
    ...employee,
    joinDate: toDateString(joinDate),
    isActive: deletedAt === null,
    deactivatedAt: deletedAt,
    hasAccount: !!user,
    accountActive: user?.isActive ?? false,
  };
}

export interface EmployeeRefs {
  departmentId?: string | null;
  positionId?: string | null;
  workLocationId?: string | null;
  managerId?: string | null;
}

@Injectable()
export class EmployeesService {
  private readonly logger = new Logger(EmployeesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly passwords: PasswordService,
    private readonly auth: AuthService,
    private readonly revocations: AccessRevocationService,
    private readonly face: FaceService,
  ) {}

  // ---------------------------------------------------------------------- baca

  private canManage(actor: AuthUser) {
    return actor.permissions.includes('employee:manage');
  }

  async list(
    actor: AuthUser,
    query: ListEmployeesQuery,
  ): Promise<Paginated<ReturnType<typeof toListDto>>> {
    const scope = resolveEmployeeScope(actor, EMPLOYEE_READ_RULE);
    // Karyawan nonaktif hanya terlihat oleh pengelola data karyawan.
    const status = this.canManage(actor) ? query.status : 'active';
    const deletedAt =
      status === 'active' ? null : status === 'inactive' ? { not: null } : undefined;

    const where: Prisma.EmployeeWhereInput = {
      deletedAt,
      AND: [
        employeeScopeWhere(scope),
        actor.companyId || !query.companyId ? {} : { companyId: query.companyId },
        query.departmentId ? { departmentId: query.departmentId } : {},
        query.positionId ? { positionId: query.positionId } : {},
        query.workLocationId ? { workLocationId: query.workLocationId } : {},
        query.employmentStatus ? { employmentStatus: query.employmentStatus } : {},
        query.search
          ? {
              OR: [
                { fullName: { contains: query.search, mode: 'insensitive' } },
                { employeeNo: { contains: query.search, mode: 'insensitive' } },
                { email: { contains: query.search, mode: 'insensitive' } },
              ],
            }
          : {},
      ],
    };
    const [total, employees] = await this.prisma.$transaction([
      this.prisma.employee.count({ where }),
      this.prisma.employee.findMany({
        where,
        select: EMPLOYEE_LIST_SELECT,
        orderBy: [{ [query.sort]: 'asc' }, { id: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return {
      items: employees.map(toListDto),
      meta: buildPaginationMeta(query.page, query.pageSize, total),
    };
  }

  async get(actor: AuthUser, id: string) {
    const scope = resolveEmployeeScope(actor, EMPLOYEE_READ_RULE);
    const employee = await this.prisma.employee.findFirst({
      where: {
        AND: [{ id }, employeeScopeWhere(scope)],
        ...(this.canManage(actor) ? { deletedAt: undefined } : {}),
      },
      select: EMPLOYEE_DETAIL_SELECT,
    });
    if (!employee) throw this.notFound();
    return this.toDetailDto(employee);
  }

  async getMe(actor: AuthUser) {
    if (!actor.employeeId) {
      throw new NotFoundException({
        message: 'Akun ini tidak terhubung ke data karyawan',
        code: 'NO_EMPLOYEE',
      });
    }
    const employee = await this.prisma.employee.findUnique({
      where: { id: actor.employeeId },
      select: EMPLOYEE_DETAIL_SELECT,
    });
    if (!employee) throw this.notFound();
    return this.toDetailDto(employee);
  }

  private async toDetailDto(
    employee: Prisma.EmployeeGetPayload<{ select: typeof EMPLOYEE_DETAIL_SELECT }>,
  ) {
    const { _count, user, birthDate, headOf, ...rest } = employee;
    const now = new Date();
    const year = now.getUTCFullYear();
    const monthStart = new Date(Date.UTC(year, now.getUTCMonth(), 1));
    const nextMonth = new Date(Date.UTC(year, now.getUTCMonth() + 1, 1));

    const [leaveBalances, attendance] = await Promise.all([
      this.prisma.leaveBalance.findMany({
        where: { employeeId: employee.id, year },
        select: {
          entitled: true,
          used: true,
          carriedOver: true,
          adjustment: true,
          leaveType: { select: { id: true, code: true, name: true } },
        },
        orderBy: { leaveType: { name: 'asc' } },
      }),
      this.prisma.attendance.groupBy({
        by: ['status'],
        where: { employeeId: employee.id, workDate: { gte: monthStart, lt: nextMonth } },
        _count: { _all: true },
      }),
    ]);

    return {
      ...toListDto({ ...rest, user: user ? { id: user.id, isActive: user.isActive } : null }),
      birthDate: toDateString(birthDate),
      headOf,
      account: user
        ? {
            id: user.id,
            email: user.email,
            isActive: user.isActive,
            isLocked: !!user.lockedUntil && user.lockedUntil > now,
            lastLoginAt: user.lastLoginAt,
            role: user.role,
          }
        : null,
      counts: {
        documents: _count.documents,
        subordinates: _count.subordinates,
        devices: _count.devices,
      },
      leaveBalances: leaveBalances.map((b) => {
        const total = Number(b.entitled) + Number(b.carriedOver) + Number(b.adjustment);
        return {
          leaveType: b.leaveType,
          entitled: total,
          used: Number(b.used),
          remaining: total - Number(b.used),
        };
      }),
      attendanceThisMonth: {
        month: monthStart.toISOString().slice(0, 7),
        byStatus: Object.fromEntries(attendance.map((a) => [a.status, a._count._all])),
      },
    };
  }

  // ---------------------------------------------------------------------- tulis

  /** Tambah karyawan; opsional buat akun + email undangan (T-03.04). */
  async create(actor: AuthUser, input: CreateEmployeeInput) {
    const companyId = resolveCompanyId(actor, input.companyId);
    await this.assertRefs(companyId, input);

    let roleId: string | null = null;
    if (input.createAccount) {
      if (!actor.permissions.includes('user:manage')) {
        throw new ForbiddenException({
          message: 'Anda tidak memiliki izin membuat akun pengguna',
          code: 'MISSING_PERMISSION',
        });
      }
      roleId = input.roleId ?? (await this.defaultRoleId());
      await this.users.assertAssignableRole(actor, roleId);
      const taken = await this.prisma.user.count({
        where: { email: input.email!, deletedAt: undefined },
      });
      if (taken) {
        throw new ConflictException({
          message: 'Email sudah dipakai akun lain',
          code: 'USER_EXISTS',
        });
      }
    }

    const passwordHash = roleId
      ? await this.passwords.hash(randomBytes(32).toString('base64url'))
      : null;
    const { employee, userId } = await this.writeGuard(() =>
      withTransaction(this.prisma, async (tx) => {
        const employee = await tx.employee.create({
          data: { ...this.toData(input), companyId },
          select: { id: true },
        });
        const user =
          roleId && passwordHash
            ? await tx.user.create({
                data: { email: input.email!, passwordHash, roleId, employeeId: employee.id },
                select: { id: true },
              })
            : null;
        return { employee, userId: user?.id ?? null };
      }),
    );

    // Undangan dikirim setelah commit; gagal kirim tidak membatalkan data (bisa dikirim ulang).
    let inviteSent = false;
    if (userId) {
      inviteSent = await this.auth
        .sendInvite(userId)
        .then(() => true)
        .catch((error: Error) => {
          this.logger.warn(`Gagal mengirim undangan ke user ${userId}: ${error.message}`);
          return false;
        });
    }
    return { ...(await this.get(actor, employee.id)), inviteSent };
  }

  async update(actor: AuthUser, id: string, input: UpdateEmployeeInput) {
    const current = await this.findManageable(actor, id);
    if (current.deletedAt) {
      throw new BadRequestException({
        message: 'Karyawan nonaktif tidak dapat diubah',
        code: 'EMPLOYEE_INACTIVE',
      });
    }
    await this.assertRefs(current.companyId, input, id);
    await this.writeGuard(() =>
      this.prisma.employee.update({ where: { id }, data: this.toData(input) }),
    );
    return this.get(actor, id);
  }

  async updateMe(actor: AuthUser, input: UpdateMyProfileInput) {
    if (!actor.employeeId) {
      throw new NotFoundException({
        message: 'Akun ini tidak terhubung ke data karyawan',
        code: 'NO_EMPLOYEE',
      });
    }
    await this.prisma.employee.update({
      where: { id: actor.employeeId },
      data: {
        phone: input.phone,
        address: input.address,
        gender: input.gender,
        birthDate: fromDateString(input.birthDate),
      },
    });
    return this.getMe(actor);
  }

  /**
   * Nonaktifkan karyawan (T-03.07): soft delete, cabut akses login & perangkat, hapus data wajah,
   * lepas jabatan kepala departemen, dan alihkan bawahan ke atasan berikutnya.
   */
  async deactivate(actor: AuthUser, id: string) {
    const employee = await this.findManageable(actor, id);
    if (employee.deletedAt) {
      throw new BadRequestException({
        message: 'Karyawan sudah nonaktif',
        code: 'EMPLOYEE_INACTIVE',
      });
    }
    if (id === actor.employeeId) {
      throw new BadRequestException({
        message: 'Anda tidak dapat menonaktifkan diri sendiri',
        code: 'SELF_MODIFICATION',
      });
    }

    const now = new Date();
    const facePhotos = await this.prisma.faceEnrollment.findMany({
      where: { employeeId: id, reviewPhotoKey: { not: null } },
      select: { reviewPhotoKey: true },
    });
    const summary = await withTransaction(this.prisma, async (tx) => {
      await tx.employee.update({
        where: { id },
        data: { deletedAt: now, faceStatus: 'NOT_ENROLLED' },
      });
      const faceTemplates = await tx.faceTemplate.deleteMany({ where: { employeeId: id } });
      await tx.faceEnrollment.deleteMany({ where: { employeeId: id } });
      await tx.faceConsent.updateMany({
        where: { employeeId: id, revokedAt: null },
        data: { revokedAt: now },
      });
      const devices = await tx.device.deleteMany({ where: { employeeId: id } });
      await tx.department.updateMany({
        where: { headEmployeeId: id },
        data: { headEmployeeId: null },
      });
      const subordinates = await tx.employee.updateMany({
        where: { managerId: id, deletedAt: undefined },
        data: { managerId: employee.managerId },
      });
      let accountDisabled = false;
      if (employee.user) {
        await tx.user.update({
          where: { id: employee.user.id },
          data: { isActive: false, deactivatedAt: now },
        });
        await tx.refreshToken.updateMany({
          where: { userId: employee.user.id, revokedAt: null },
          data: { revokedAt: now },
        });
        accountDisabled = true;
      }
      return {
        accountDisabled,
        faceTemplatesDeleted: faceTemplates.count,
        devicesRemoved: devices.count,
        subordinatesReassigned: subordinates.count,
      };
    });
    // Access token yang masih beredar langsung ditolak.
    if (employee.user) await this.revocations.revokeUser(employee.user.id);
    await this.face.afterEmployeePurged(
      employee.companyId,
      facePhotos.map((p) => p.reviewPhotoKey),
    );
    return { ...(await this.get(actor, id)), summary };
  }

  /** Aktifkan kembali data karyawan. Akun login tetap nonaktif sampai diaktifkan HR di menu Pengguna. */
  async reactivate(actor: AuthUser, id: string) {
    const employee = await this.findManageable(actor, id);
    if (!employee.deletedAt) {
      throw new BadRequestException({ message: 'Karyawan masih aktif', code: 'EMPLOYEE_ACTIVE' });
    }
    await this.prisma.employee.update({ where: { id }, data: { deletedAt: null } });
    return this.get(actor, id);
  }

  // ---------------------------------------------------------------------- helper

  /** Karyawan (aktif maupun nonaktif) di perusahaan aktor. */
  async findManageable(actor: AuthUser, id: string) {
    const employee = await this.prisma.employee.findFirst({
      where: {
        id,
        deletedAt: undefined,
        ...(actor.companyId ? { companyId: actor.companyId } : {}),
      },
      select: {
        id: true,
        companyId: true,
        managerId: true,
        deletedAt: true,
        user: { select: { id: true } },
      },
    });
    if (!employee) throw this.notFound();
    return employee;
  }

  /** Pastikan departemen/jabatan/lokasi/atasan ada di perusahaan yang sama & tidak membentuk siklus. */
  async assertRefs(companyId: string, refs: EmployeeRefs, selfId?: string) {
    const checks: [string | null | undefined, () => Promise<number>, string][] = [
      [
        refs.departmentId,
        () => this.prisma.department.count({ where: { id: refs.departmentId!, companyId } }),
        'departmentId',
      ],
      [
        refs.positionId,
        () => this.prisma.position.count({ where: { id: refs.positionId!, companyId } }),
        'positionId',
      ],
      [
        refs.workLocationId,
        () => this.prisma.workLocation.count({ where: { id: refs.workLocationId!, companyId } }),
        'workLocationId',
      ],
      [
        refs.managerId,
        () => this.prisma.employee.count({ where: { id: refs.managerId!, companyId } }),
        'managerId',
      ],
    ];
    const invalid: string[] = [];
    for (const [value, count, field] of checks) {
      if (value && (await count()) === 0) invalid.push(field);
    }
    if (invalid.length) {
      throw new BadRequestException({
        message: 'Data referensi tidak ditemukan di perusahaan ini',
        code: 'INVALID_REFERENCE',
        details: invalid.map((field) => `${field}: tidak ditemukan`),
      });
    }
    if (refs.managerId && selfId) await this.assertNoManagerCycle(selfId, refs.managerId);
  }

  private async assertNoManagerCycle(selfId: string, managerId: string) {
    let cursor: string | null = managerId;
    for (let depth = 0; cursor && depth < 50; depth++) {
      if (cursor === selfId) {
        throw new BadRequestException({
          message: 'Atasan tidak valid: karyawan tidak boleh menjadi atasan dari atasannya sendiri',
          code: 'MANAGER_CYCLE',
        });
      }
      const next: { managerId: string | null } | null = await this.prisma.employee.findUnique({
        where: { id: cursor },
        select: { managerId: true },
      });
      cursor = next?.managerId ?? null;
    }
  }

  private toData(input: Partial<CreateEmployeeInput>) {
    return {
      employeeNo: input.employeeNo,
      fullName: input.fullName,
      email: input.email,
      phone: input.phone,
      birthDate: fromDateString(input.birthDate),
      gender: input.gender,
      address: input.address,
      joinDate: fromDateString(input.joinDate) ?? undefined,
      employmentStatus: input.employmentStatus,
      departmentId: input.departmentId,
      positionId: input.positionId,
      managerId: input.managerId,
      workLocationId: input.workLocationId,
      allowRemote: input.allowRemote,
    } as Prisma.EmployeeUncheckedCreateInput;
  }

  async defaultRoleId(): Promise<string> {
    const role = await this.prisma.role.findFirstOrThrow({
      where: { code: Role.EMPLOYEE, companyId: null },
      select: { id: true },
    });
    return role.id;
  }

  private async writeGuard<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (isUniqueViolation(error)) {
        const target = String(error.meta?.target ?? '');
        const message = target.includes('email')
          ? 'Email sudah dipakai karyawan atau akun lain'
          : 'NIK sudah dipakai karyawan lain (termasuk yang nonaktif)';
        throw new ConflictException({ message, code: 'EMPLOYEE_EXISTS' });
      }
      throw error;
    }
  }

  private notFound() {
    return new NotFoundException({
      message: 'Karyawan tidak ditemukan',
      code: 'EMPLOYEE_NOT_FOUND',
    });
  }
}
