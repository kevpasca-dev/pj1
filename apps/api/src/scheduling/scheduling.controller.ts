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
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CompanyScopedQuery,
  companyScopedQuerySchema,
  type CreateHolidayInput,
  createHolidaySchema,
  type CreateRemoteWorkDaysInput,
  createRemoteWorkDaysSchema,
  type CreateScheduleAssignmentInput,
  createScheduleAssignmentSchema,
  type CreateShiftInput,
  createShiftSchema,
  type CreateWorkLocationInput,
  createWorkLocationSchema,
  type CreateWorkScheduleInput,
  createWorkScheduleSchema,
  type GenerateNationalHolidaysInput,
  generateNationalHolidaysSchema,
  type GeofenceCheckInput,
  geofenceCheckSchema,
  idParamSchema,
  type ImportHolidaysInput,
  importHolidaysSchema,
  type ListHolidaysQuery,
  listHolidaysQuerySchema,
  type ListRemoteWorkDaysQuery,
  listRemoteWorkDaysQuerySchema,
  type ListScheduleAssignmentsQuery,
  listScheduleAssignmentsQuerySchema,
  type ListWorkLocationsQuery,
  listWorkLocationsQuerySchema,
  type ResolveScheduleQuery,
  resolveScheduleQuerySchema,
  type ScheduleCalendarQuery,
  scheduleCalendarQuerySchema,
  type UpdateHolidayInput,
  updateHolidaySchema,
  type UpdateScheduleAssignmentInput,
  updateScheduleAssignmentSchema,
  type UpdateShiftInput,
  updateShiftSchema,
  type UpdateWorkLocationInput,
  updateWorkLocationSchema,
  type UpdateWorkScheduleInput,
  updateWorkScheduleSchema,
} from '@hris/shared';
import type { AuthUser } from '../auth/auth.types.js';
import { AnyPermission, CurrentUser, Permissions } from '../auth/decorators.js';
import { ScheduleAssignmentsService } from './assignments.service.js';
import { HolidaysService } from './holidays.service.js';
import { RemoteDaysService } from './remote-days.service.js';
import { ScheduleResolver } from './schedule-resolver.service.js';
import { SchedulesService } from './schedules.service.js';
import { ShiftsService } from './shifts.service.js';
import { WorkLocationsService } from './work-locations.service.js';

type IdParam = { id: string };

@ApiTags('Lokasi kerja')
@ApiBearerAuth()
@Controller('work-locations')
export class WorkLocationsController {
  constructor(private readonly locations: WorkLocationsService) {}

  @Get()
  @AnyPermission('organization:read', 'organization:manage')
  list(
    @CurrentUser() user: AuthUser,
    @Query({ schema: listWorkLocationsQuerySchema }) query: ListWorkLocationsQuery,
  ) {
    return this.locations.list(user, query);
  }

  @Get(':id')
  @AnyPermission('organization:read', 'organization:manage')
  get(@CurrentUser() user: AuthUser, @Param({ schema: idParamSchema }) params: IdParam) {
    return this.locations.get(user, params.id);
  }

  @Post()
  @Permissions('organization:manage')
  @ApiOperation({ summary: 'Tambah lokasi kerja (titik + radius, poligon opsional)' })
  create(
    @CurrentUser() user: AuthUser,
    @Body({ schema: createWorkLocationSchema }) body: CreateWorkLocationInput,
  ) {
    return this.locations.create(user, body);
  }

  @Patch(':id')
  @Permissions('organization:manage')
  update(
    @CurrentUser() user: AuthUser,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: updateWorkLocationSchema }) body: UpdateWorkLocationInput,
  ) {
    return this.locations.update(user, params.id, body);
  }

  @Delete(':id')
  @Permissions('organization:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@CurrentUser() user: AuthUser, @Param({ schema: idParamSchema }) params: IdParam) {
    await this.locations.remove(user, params.id);
  }

  @Post(':id/geofence-check')
  @AnyPermission('organization:read', 'organization:manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Uji apakah koordinat berada di dalam geofence lokasi' })
  checkGeofence(
    @CurrentUser() user: AuthUser,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: geofenceCheckSchema }) body: GeofenceCheckInput,
  ) {
    return this.locations.checkGeofence(user, params.id, body);
  }
}

@ApiTags('Shift & jadwal')
@ApiBearerAuth()
@Controller('shifts')
export class ShiftsController {
  constructor(private readonly shifts: ShiftsService) {}

  @Get()
  @AnyPermission('schedule:read', 'schedule:manage')
  list(
    @CurrentUser() user: AuthUser,
    @Query({ schema: companyScopedQuerySchema }) query: CompanyScopedQuery,
  ) {
    return this.shifts.list(user, query.companyId);
  }

  @Post()
  @Permissions('schedule:manage')
  @ApiOperation({ summary: 'Tambah shift (jam pulang ≤ jam masuk = shift malam lintas hari)' })
  create(
    @CurrentUser() user: AuthUser,
    @Body({ schema: createShiftSchema }) body: CreateShiftInput,
  ) {
    return this.shifts.create(user, body);
  }

  @Patch(':id')
  @Permissions('schedule:manage')
  update(
    @CurrentUser() user: AuthUser,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: updateShiftSchema }) body: UpdateShiftInput,
  ) {
    return this.shifts.update(user, params.id, body);
  }

  @Delete(':id')
  @Permissions('schedule:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@CurrentUser() user: AuthUser, @Param({ schema: idParamSchema }) params: IdParam) {
    await this.shifts.remove(user, params.id);
  }
}

@ApiTags('Shift & jadwal')
@ApiBearerAuth()
@Controller('schedules')
export class SchedulesController {
  constructor(
    private readonly schedules: SchedulesService,
    private readonly assignments: ScheduleAssignmentsService,
    private readonly resolver: ScheduleResolver,
  ) {}

  @Get()
  @AnyPermission('schedule:read', 'schedule:manage')
  list(
    @CurrentUser() user: AuthUser,
    @Query({ schema: companyScopedQuerySchema }) query: CompanyScopedQuery,
  ) {
    return this.schedules.list(user, query.companyId);
  }

  @Get('resolve')
  @AnyPermission('schedule:read', 'schedule:manage', 'attendance:self')
  @ApiOperation({
    summary: 'Shift & tanggal kerja karyawan pada waktu tertentu (default: saya, sekarang)',
  })
  resolve(
    @CurrentUser() user: AuthUser,
    @Query({ schema: resolveScheduleQuerySchema }) query: ResolveScheduleQuery,
  ) {
    return this.resolver.resolveFor(user, query.employeeId, query.at);
  }

  @Get('calendar')
  @AnyPermission('schedule:read', 'schedule:manage')
  @ApiOperation({ summary: 'Kalender penugasan shift per karyawan per tanggal (maks. 62 hari)' })
  calendar(
    @CurrentUser() user: AuthUser,
    @Query({ schema: scheduleCalendarQuerySchema }) query: ScheduleCalendarQuery,
  ) {
    return this.assignments.calendar(user, query);
  }

  @Get(':id')
  @AnyPermission('schedule:read', 'schedule:manage')
  get(@CurrentUser() user: AuthUser, @Param({ schema: idParamSchema }) params: IdParam) {
    return this.schedules.get(user, params.id);
  }

  @Post()
  @Permissions('schedule:manage')
  @ApiOperation({ summary: 'Tambah pola jadwal (mingguan atau rotasi)' })
  create(
    @CurrentUser() user: AuthUser,
    @Body({ schema: createWorkScheduleSchema }) body: CreateWorkScheduleInput,
  ) {
    return this.schedules.create(user, body);
  }

  @Patch(':id')
  @Permissions('schedule:manage')
  update(
    @CurrentUser() user: AuthUser,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: updateWorkScheduleSchema }) body: UpdateWorkScheduleInput,
  ) {
    return this.schedules.update(user, params.id, body);
  }

  @Delete(':id')
  @Permissions('schedule:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@CurrentUser() user: AuthUser, @Param({ schema: idParamSchema }) params: IdParam) {
    await this.schedules.remove(user, params.id);
  }
}

@ApiTags('Shift & jadwal')
@ApiBearerAuth()
@Controller('schedule-assignments')
export class ScheduleAssignmentsController {
  constructor(private readonly assignments: ScheduleAssignmentsService) {}

  @Get()
  @AnyPermission('schedule:read', 'schedule:manage')
  list(
    @CurrentUser() user: AuthUser,
    @Query({ schema: listScheduleAssignmentsQuerySchema }) query: ListScheduleAssignmentsQuery,
  ) {
    return this.assignments.list(user, query);
  }

  @Post()
  @Permissions('schedule:manage')
  @ApiOperation({
    summary: 'Tugaskan pola jadwal ke karyawan/departemen (menimpa penugasan lama yang beririsan)',
  })
  create(
    @CurrentUser() user: AuthUser,
    @Body({ schema: createScheduleAssignmentSchema }) body: CreateScheduleAssignmentInput,
  ) {
    return this.assignments.create(user, body);
  }

  @Patch(':id')
  @Permissions('schedule:manage')
  @ApiOperation({ summary: 'Ubah tanggal selesai penugasan' })
  update(
    @CurrentUser() user: AuthUser,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: updateScheduleAssignmentSchema }) body: UpdateScheduleAssignmentInput,
  ) {
    return this.assignments.update(user, params.id, body);
  }

  @Delete(':id')
  @Permissions('schedule:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@CurrentUser() user: AuthUser, @Param({ schema: idParamSchema }) params: IdParam) {
    await this.assignments.remove(user, params.id);
  }
}

@ApiTags('Hari libur')
@ApiBearerAuth()
@Controller('holidays')
export class HolidaysController {
  constructor(private readonly holidays: HolidaysService) {}

  @Get()
  @AnyPermission('schedule:read', 'schedule:manage')
  list(
    @CurrentUser() user: AuthUser,
    @Query({ schema: listHolidaysQuerySchema }) query: ListHolidaysQuery,
  ) {
    return this.holidays.list(user, query);
  }

  @Post()
  @Permissions('schedule:manage')
  create(
    @CurrentUser() user: AuthUser,
    @Body({ schema: createHolidaySchema }) body: CreateHolidayInput,
  ) {
    return this.holidays.create(user, body);
  }

  @Post('import')
  @Permissions('schedule:manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Impor daftar hari libur (mis. SKB libur nasional & cuti bersama)' })
  import(
    @CurrentUser() user: AuthUser,
    @Body({ schema: importHolidaysSchema }) body: ImportHolidaysInput,
  ) {
    return this.holidays.import(user, body);
  }

  @Post('generate-national')
  @Permissions('schedule:manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Isi libur nasional bertanggal pasti untuk satu tahun' })
  generateNational(
    @CurrentUser() user: AuthUser,
    @Body({ schema: generateNationalHolidaysSchema }) body: GenerateNationalHolidaysInput,
  ) {
    return this.holidays.generateNational(user, body);
  }

  @Patch(':id')
  @Permissions('schedule:manage')
  update(
    @CurrentUser() user: AuthUser,
    @Param({ schema: idParamSchema }) params: IdParam,
    @Body({ schema: updateHolidaySchema }) body: UpdateHolidayInput,
  ) {
    return this.holidays.update(user, params.id, body);
  }

  @Delete(':id')
  @Permissions('schedule:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@CurrentUser() user: AuthUser, @Param({ schema: idParamSchema }) params: IdParam) {
    await this.holidays.remove(user, params.id);
  }
}

@ApiTags('Shift & jadwal')
@ApiBearerAuth()
@Controller('remote-days')
export class RemoteDaysController {
  constructor(private readonly remoteDays: RemoteDaysService) {}

  @Get()
  @AnyPermission('schedule:read', 'schedule:manage')
  list(
    @CurrentUser() user: AuthUser,
    @Query({ schema: listRemoteWorkDaysQuerySchema }) query: ListRemoteWorkDaysQuery,
  ) {
    return this.remoteDays.list(user, query);
  }

  @Post()
  @Permissions('schedule:manage')
  @ApiOperation({ summary: 'Izinkan WFH/remote untuk karyawan pada rentang tanggal' })
  create(
    @CurrentUser() user: AuthUser,
    @Body({ schema: createRemoteWorkDaysSchema }) body: CreateRemoteWorkDaysInput,
  ) {
    return this.remoteDays.create(user, body);
  }

  @Delete(':id')
  @Permissions('schedule:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@CurrentUser() user: AuthUser, @Param({ schema: idParamSchema }) params: IdParam) {
    await this.remoteDays.remove(user, params.id);
  }
}
