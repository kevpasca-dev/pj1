import { Module } from '@nestjs/common';
import { CompaniesService } from './companies.service.js';
import { DepartmentsService } from './departments.service.js';
import { LookupsService } from './lookups.service.js';
import {
  CompaniesController,
  DepartmentsController,
  LookupsController,
  PositionsController,
} from './organization.controller.js';
import { PositionsService } from './positions.service.js';

@Module({
  controllers: [CompaniesController, DepartmentsController, PositionsController, LookupsController],
  providers: [CompaniesService, DepartmentsService, PositionsService, LookupsService],
})
export class OrganizationModule {}
