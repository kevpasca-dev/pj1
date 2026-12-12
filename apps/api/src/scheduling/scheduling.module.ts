import { Module } from '@nestjs/common';
import { ScheduleAssignmentsService } from './assignments.service.js';
import { GeofenceService } from './geofence.service.js';
import { HolidaysService } from './holidays.service.js';
import { RemoteDaysService } from './remote-days.service.js';
import { ScheduleResolver } from './schedule-resolver.service.js';
import {
  HolidaysController,
  RemoteDaysController,
  ScheduleAssignmentsController,
  SchedulesController,
  ShiftsController,
  WorkLocationsController,
} from './scheduling.controller.js';
import { SchedulesService } from './schedules.service.js';
import { ShiftsService } from './shifts.service.js';
import { WorkLocationsService } from './work-locations.service.js';

/** Lokasi kerja & geofence, shift, pola & penugasan jadwal, hari libur, WFH (Fase 4). */
@Module({
  controllers: [
    WorkLocationsController,
    ShiftsController,
    SchedulesController,
    ScheduleAssignmentsController,
    HolidaysController,
    RemoteDaysController,
  ],
  providers: [
    GeofenceService,
    WorkLocationsService,
    ShiftsService,
    SchedulesService,
    ScheduleAssignmentsService,
    ScheduleResolver,
    HolidaysService,
    RemoteDaysService,
  ],
  /** Dipakai modul absensi (Fase 6). */
  exports: [GeofenceService, ScheduleResolver],
})
export class SchedulingModule {}
