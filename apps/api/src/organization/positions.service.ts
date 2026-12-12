import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { type Prisma, softDeleteData } from '@hris/database';
import type { CreatePositionInput, UpdatePositionInput } from '@hris/shared';
import type { AuthUser } from '../auth/auth.types.js';
import { companyFilter, resolveCompanyId, withUniqueGuard } from '../common/company-scope.js';
import { PrismaService } from '../prisma/prisma.service.js';

const POSITION_SELECT = {
  id: true,
  companyId: true,
  name: true,
  level: true,
  _count: { select: { employees: { where: { deletedAt: null } } } },
} satisfies Prisma.PositionSelect;

type PositionRecord = Prisma.PositionGetPayload<{ select: typeof POSITION_SELECT }>;

const toDto = ({ _count, ...position }: PositionRecord) => ({
  ...position,
  employeeCount: _count.employees,
});

const DUPLICATE_NAME = 'Nama jabatan sudah dipakai (termasuk jabatan yang sudah dihapus)';

@Injectable()
export class PositionsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(actor: AuthUser, companyId?: string) {
    const positions = await this.prisma.position.findMany({
      where: companyFilter(actor, companyId),
      select: POSITION_SELECT,
      orderBy: [{ level: 'desc' }, { name: 'asc' }],
    });
    return positions.map(toDto);
  }

  async create(actor: AuthUser, input: CreatePositionInput) {
    const companyId = resolveCompanyId(actor, input.companyId);
    const position = await withUniqueGuard(
      () =>
        this.prisma.position.create({
          data: { companyId, name: input.name, level: input.level },
          select: POSITION_SELECT,
        }),
      DUPLICATE_NAME,
      'POSITION_NAME_TAKEN',
    );
    return toDto(position);
  }

  async update(actor: AuthUser, id: string, input: UpdatePositionInput) {
    await this.findVisible(actor, id);
    const position = await withUniqueGuard(
      () => this.prisma.position.update({ where: { id }, data: input, select: POSITION_SELECT }),
      DUPLICATE_NAME,
      'POSITION_NAME_TAKEN',
    );
    return toDto(position);
  }

  async remove(actor: AuthUser, id: string) {
    const position = await this.findVisible(actor, id);
    if (position._count.employees > 0) {
      throw new ConflictException({
        message: `Jabatan masih dipakai ${position._count.employees} karyawan`,
        code: 'POSITION_IN_USE',
      });
    }
    await this.prisma.position.update({ where: { id }, data: softDeleteData() });
  }

  private async findVisible(actor: AuthUser, id: string) {
    const position = await this.prisma.position.findFirst({
      where: { id, ...companyFilter(actor) },
      select: POSITION_SELECT,
    });
    if (!position) {
      throw new NotFoundException({
        message: 'Jabatan tidak ditemukan',
        code: 'POSITION_NOT_FOUND',
      });
    }
    return position;
  }
}
