import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type Prisma, softDeleteData } from '@hris/database';
import {
  type CreateDepartmentInput,
  type UpdateDepartmentInput,
  buildDepartmentTree,
} from '@hris/shared';
import type { AuthUser } from '../auth/auth.types.js';
import { companyFilter, resolveCompanyId, withUniqueGuard } from '../common/company-scope.js';
import { PrismaService } from '../prisma/prisma.service.js';

const DEPARTMENT_SELECT = {
  id: true,
  companyId: true,
  code: true,
  name: true,
  parentId: true,
  headEmployee: { select: { id: true, fullName: true, employeeNo: true } },
  _count: { select: { employees: { where: { deletedAt: null } } } },
} satisfies Prisma.DepartmentSelect;

type DepartmentRecord = Prisma.DepartmentGetPayload<{ select: typeof DEPARTMENT_SELECT }>;

const toDto = ({ _count, headEmployee, ...department }: DepartmentRecord) => ({
  ...department,
  head: headEmployee,
  employeeCount: _count.employees,
});

const DUPLICATE_CODE = 'Kode departemen sudah dipakai (termasuk departemen yang sudah dihapus)';

@Injectable()
export class DepartmentsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(actor: AuthUser, companyId?: string) {
    const departments = await this.prisma.department.findMany({
      where: companyFilter(actor, companyId),
      select: DEPARTMENT_SELECT,
      orderBy: { name: 'asc' },
    });
    return departments.map(toDto);
  }

  async tree(actor: AuthUser, companyId?: string) {
    const target = resolveCompanyId(actor, companyId);
    return buildDepartmentTree(await this.list(actor, target));
  }

  async get(actor: AuthUser, id: string) {
    return toDto(await this.findVisible(actor, id));
  }

  async create(actor: AuthUser, input: CreateDepartmentInput) {
    const companyId = resolveCompanyId(actor, input.companyId);
    if (input.parentId) await this.assertInCompany(companyId, input.parentId);
    if (input.headEmployeeId) await this.assertHeadAvailable(companyId, input.headEmployeeId);

    const department = await withUniqueGuard(
      () =>
        this.prisma.department.create({
          data: {
            companyId,
            code: input.code,
            name: input.name,
            parentId: input.parentId ?? null,
            headEmployeeId: input.headEmployeeId ?? null,
          },
          select: DEPARTMENT_SELECT,
        }),
      DUPLICATE_CODE,
      'DEPARTMENT_CODE_TAKEN',
    );
    return toDto(department);
  }

  async update(actor: AuthUser, id: string, input: UpdateDepartmentInput) {
    const current = await this.findVisible(actor, id);
    if (input.parentId) {
      await this.assertInCompany(current.companyId, input.parentId);
      await this.assertNoCycle(id, input.parentId);
    }
    if (input.headEmployeeId)
      await this.assertHeadAvailable(current.companyId, input.headEmployeeId, id);

    const department = await withUniqueGuard(
      () =>
        this.prisma.department.update({
          where: { id },
          data: {
            code: input.code,
            name: input.name,
            parentId: input.parentId,
            headEmployeeId: input.headEmployeeId,
          },
          select: DEPARTMENT_SELECT,
        }),
      DUPLICATE_CODE,
      'DEPARTMENT_CODE_TAKEN',
    );
    return toDto(department);
  }

  /** Soft delete; ditolak bila masih punya karyawan aktif atau sub-departemen. */
  async remove(actor: AuthUser, id: string) {
    const department = await this.findVisible(actor, id);
    const children = await this.prisma.department.count({ where: { parentId: id } });
    if (department._count.employees > 0 || children > 0) {
      throw new ConflictException({
        message: `Departemen masih memiliki ${department._count.employees} karyawan dan ${children} sub-departemen. Pindahkan terlebih dahulu.`,
        code: 'DEPARTMENT_IN_USE',
      });
    }
    await this.prisma.department.update({
      where: { id },
      // Lepas kepala agar karyawan tersebut bisa menjadi kepala departemen lain.
      data: { ...softDeleteData(), headEmployeeId: null },
    });
  }

  private async findVisible(actor: AuthUser, id: string) {
    const department = await this.prisma.department.findFirst({
      where: { id, ...companyFilter(actor) },
      select: DEPARTMENT_SELECT,
    });
    if (!department) {
      throw new NotFoundException({
        message: 'Departemen tidak ditemukan',
        code: 'DEPARTMENT_NOT_FOUND',
      });
    }
    return department;
  }

  private async assertInCompany(companyId: string, departmentId: string) {
    const found = await this.prisma.department.count({ where: { id: departmentId, companyId } });
    if (!found) {
      throw new BadRequestException({
        message: 'Departemen induk tidak ditemukan',
        code: 'PARENT_NOT_FOUND',
      });
    }
  }

  /** Cegah departemen menjadi induk dari leluhurnya sendiri. */
  private async assertNoCycle(id: string, parentId: string) {
    let cursor: string | null = parentId;
    for (let depth = 0; cursor && depth < 100; depth++) {
      if (cursor === id) {
        throw new BadRequestException({
          message: 'Departemen tidak boleh menjadi sub-departemen dari dirinya sendiri',
          code: 'DEPARTMENT_CYCLE',
        });
      }
      const parent: { parentId: string | null } | null = await this.prisma.department.findUnique({
        where: { id: cursor },
        select: { parentId: true },
      });
      cursor = parent?.parentId ?? null;
    }
  }

  private async assertHeadAvailable(companyId: string, employeeId: string, departmentId?: string) {
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, companyId },
      select: { headOf: { select: { id: true, name: true, deletedAt: true } } },
    });
    if (!employee) {
      throw new BadRequestException({
        message: 'Karyawan kepala tidak ditemukan',
        code: 'EMPLOYEE_NOT_FOUND',
      });
    }
    if (employee.headOf && employee.headOf.id !== departmentId && !employee.headOf.deletedAt) {
      throw new ConflictException({
        message: `Karyawan ini sudah menjadi kepala departemen ${employee.headOf.name}`,
        code: 'HEAD_TAKEN',
      });
    }
  }
}
