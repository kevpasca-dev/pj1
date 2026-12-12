import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@hris/database';
import {
  type CompanySettings,
  type CompanySettingsPatch,
  type CreateCompanyInput,
  type UpdateCompanyInput,
  resolveCompanySettings,
} from '@hris/shared';
import type { AuthUser } from '../auth/auth.types.js';
import { withUniqueGuard } from '../common/company-scope.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';

const COMPANY_SELECT = {
  id: true,
  name: true,
  code: true,
  timezone: true,
  createdAt: true,
  _count: { select: { employees: { where: { deletedAt: null } } } },
} satisfies Prisma.CompanySelect;

type CompanyRecord = Prisma.CompanyGetPayload<{ select: typeof COMPANY_SELECT }>;

const toDto = ({ _count, ...company }: CompanyRecord) => ({
  ...company,
  employeeCount: _count.employees,
});

/** Gabung dalam (deep merge) objek pengaturan; hanya kunci yang dikirim yang berubah. */
/** Gabung patch secara rekursif (mis. `attendance.methods.face` tanpa menimpa metode lain). */
function deepMerge(base: Record<string, unknown>, patch: Record<string, unknown>) {
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    const current = result[key];
    result[key] =
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      current &&
      typeof current === 'object'
        ? deepMerge(current as Record<string, unknown>, value as Record<string, unknown>)
        : value;
  }
  return result;
}

function mergeSettings(current: CompanySettings, patch: CompanySettingsPatch): CompanySettings {
  return deepMerge(
    structuredClone(current) as unknown as Record<string, unknown>,
    patch as Record<string, unknown>,
  ) as unknown as CompanySettings;
}

@Injectable()
export class CompaniesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(actor: AuthUser) {
    const companies = await this.prisma.company.findMany({
      where: actor.companyId ? { id: actor.companyId } : {},
      select: COMPANY_SELECT,
      orderBy: { name: 'asc' },
    });
    return companies.map(toDto);
  }

  async get(actor: AuthUser, id: string) {
    return toDto(await this.findVisible(actor, id));
  }

  /** Membuat perusahaan baru hanya untuk Super Admin lintas perusahaan. */
  async create(actor: AuthUser, input: CreateCompanyInput) {
    this.assertCrossCompany(actor);
    const company = await withUniqueGuard(
      () =>
        this.prisma.company.create({ data: { ...input, settings: {} }, select: COMPANY_SELECT }),
      'Kode perusahaan sudah dipakai',
      'COMPANY_CODE_TAKEN',
    );
    return toDto(company);
  }

  async update(actor: AuthUser, id: string, input: UpdateCompanyInput) {
    await this.findVisible(actor, id);
    return toDto(
      await this.prisma.company.update({ where: { id }, data: input, select: COMPANY_SELECT }),
    );
  }

  async remove(actor: AuthUser, id: string) {
    this.assertCrossCompany(actor);
    const company = await this.findVisible(actor, id);
    // Termasuk karyawan nonaktif (deletedAt: undefined = tanpa filter soft delete).
    const anyEmployee = await this.prisma.employee.count({
      where: { companyId: id, deletedAt: undefined },
    });
    if (company._count.employees > 0 || anyEmployee > 0) {
      throw new ConflictException({
        message: 'Perusahaan masih memiliki data karyawan dan tidak dapat dihapus',
        code: 'COMPANY_IN_USE',
      });
    }
    // work_schedule_days → shifts memakai ON DELETE RESTRICT: hapus lebih dulu agar
    // cascade perusahaan → shift tidak gagal karena urutan penghapusan.
    await this.prisma.$transaction([
      this.prisma.workScheduleDay.deleteMany({ where: { schedule: { companyId: id } } }),
      this.prisma.company.delete({ where: { id } }),
    ]);
  }

  async getSettings(actor: AuthUser, id: string): Promise<CompanySettings> {
    await this.findVisible(actor, id);
    const company = await this.prisma.company.findUniqueOrThrow({
      where: { id },
      select: { settings: true },
    });
    return resolveCompanySettings(company.settings);
  }

  async updateSettings(actor: AuthUser, id: string, patch: CompanySettingsPatch) {
    const current = await this.getSettings(actor, id);
    const merged = mergeSettings(current, patch);
    await this.prisma.company.update({
      where: { id },
      data: { settings: merged as unknown as Prisma.InputJsonValue },
    });
    // Pengaturan memengaruhi keamanan (ambang wajah, retensi): simpan nilai sebelum & sesudah.
    this.audit.record({
      action: 'settings.update',
      entity: 'settings',
      entityId: id,
      actorUserId: actor.id,
      companyId: id,
      before: current,
      after: merged,
    });
    return merged;
  }

  private async findVisible(actor: AuthUser, id: string) {
    if (actor.companyId && actor.companyId !== id) {
      throw new NotFoundException({
        message: 'Perusahaan tidak ditemukan',
        code: 'COMPANY_NOT_FOUND',
      });
    }
    const company = await this.prisma.company.findUnique({ where: { id }, select: COMPANY_SELECT });
    if (!company) {
      throw new NotFoundException({
        message: 'Perusahaan tidak ditemukan',
        code: 'COMPANY_NOT_FOUND',
      });
    }
    return company;
  }

  private assertCrossCompany(actor: AuthUser) {
    if (actor.companyId) {
      throw new ForbiddenException({
        message: 'Hanya Super Admin pusat yang dapat menambah atau menghapus perusahaan',
        code: 'CROSS_COMPANY_ONLY',
      });
    }
  }
}
