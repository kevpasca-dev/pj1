import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, softDeleteData } from '@hris/database';
import {
  type CreateWorkLocationInput,
  type GeofenceCheckInput,
  type ListWorkLocationsQuery,
  resolveCompanySettings,
  type UpdateWorkLocationInput,
} from '@hris/shared';
import type { AuthUser } from '../auth/auth.types.js';
import { companyFilter, resolveCompanyId } from '../common/company-scope.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { GeofenceService, polygonFromJson } from './geofence.service.js';

const LOCATION_SELECT = {
  id: true,
  companyId: true,
  name: true,
  address: true,
  latitude: true,
  longitude: true,
  radiusM: true,
  polygon: true,
  timezone: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
  company: { select: { timezone: true } },
  _count: {
    select: {
      employees: { where: { deletedAt: null } },
      devices: true,
    },
  },
} satisfies Prisma.WorkLocationSelect;

type LocationRecord = Prisma.WorkLocationGetPayload<{ select: typeof LOCATION_SELECT }>;

function toDto({ _count, company, latitude, longitude, polygon, ...location }: LocationRecord) {
  return {
    ...location,
    latitude: Number(latitude),
    longitude: Number(longitude),
    polygon: polygonFromJson(polygon),
    /** Zona waktu efektif (lokasi atau perusahaan). */
    effectiveTimezone: location.timezone ?? company.timezone,
    employeeCount: _count.employees,
    deviceCount: _count.devices,
  };
}

/** Kolom JSON nullable: null eksplisit wajib memakai Prisma.DbNull. */
function polygonData(polygon: CreateWorkLocationInput['polygon']) {
  if (polygon === undefined) return undefined;
  return polygon === null ? Prisma.DbNull : (polygon as Prisma.InputJsonValue);
}

@Injectable()
export class WorkLocationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly geofence: GeofenceService,
  ) {}

  async list(actor: AuthUser, query: ListWorkLocationsQuery) {
    const locations = await this.prisma.workLocation.findMany({
      where: {
        ...companyFilter(actor, query.companyId),
        ...(query.status === 'all' ? {} : { isActive: query.status === 'active' }),
      },
      select: LOCATION_SELECT,
      orderBy: { name: 'asc' },
    });
    return locations.map(toDto);
  }

  async get(actor: AuthUser, id: string) {
    return toDto(await this.findVisible(actor, id));
  }

  async create(actor: AuthUser, input: CreateWorkLocationInput) {
    const companyId = resolveCompanyId(actor, input.companyId);
    const location = await this.prisma.workLocation.create({
      data: {
        companyId,
        name: input.name,
        address: input.address ?? null,
        latitude: input.latitude,
        longitude: input.longitude,
        radiusM: input.radiusM,
        polygon: polygonData(input.polygon),
        timezone: input.timezone ?? null,
        isActive: input.isActive ?? true,
      },
      select: LOCATION_SELECT,
    });
    return toDto(location);
  }

  async update(actor: AuthUser, id: string, input: UpdateWorkLocationInput) {
    const current = await this.findVisible(actor, id);
    if (input.isActive === false && current.isActive)
      await this.assertUnused(current, 'menonaktifkan');
    const location = await this.prisma.workLocation.update({
      where: { id },
      data: {
        ...input,
        polygon: polygonData(input.polygon),
      },
      select: LOCATION_SELECT,
    });
    return toDto(location);
  }

  async remove(actor: AuthUser, id: string) {
    const location = await this.findVisible(actor, id);
    await this.assertUnused(location, 'menghapus');
    await this.prisma.workLocation.update({ where: { id }, data: softDeleteData() });
  }

  /** Uji apakah koordinat berada di area lokasi (alat bantu HR saat mengatur geofence). */
  async checkGeofence(actor: AuthUser, id: string, point: GeofenceCheckInput) {
    const location = await this.findVisible(actor, id);
    const company = await this.prisma.company.findUniqueOrThrow({
      where: { id: location.companyId },
      select: { settings: true },
    });
    return this.geofence.evaluate(location, point, resolveCompanySettings(company.settings));
  }

  private async assertUnused(location: LocationRecord, action: string) {
    const { employees, devices } = location._count;
    if (employees > 0 || devices > 0) {
      throw new ConflictException({
        message: `Tidak dapat ${action} lokasi: masih dipakai ${employees} karyawan dan ${devices} perangkat kiosk. Pindahkan terlebih dahulu.`,
        code: 'LOCATION_IN_USE',
      });
    }
  }

  private async findVisible(actor: AuthUser, id: string) {
    const location = await this.prisma.workLocation.findFirst({
      where: { id, ...companyFilter(actor) },
      select: LOCATION_SELECT,
    });
    if (!location) {
      throw new NotFoundException({
        message: 'Lokasi kerja tidak ditemukan',
        code: 'LOCATION_NOT_FOUND',
      });
    }
    return location;
  }
}
