import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { FaceModule } from '../face/face.module.js';
import { UsersModule } from '../users/users.module.js';
import { DocumentsService } from './documents.service.js';
import { EmployeesController } from './employees.controller.js';
import { EmployeesService } from './employees.service.js';
import { EMPLOYEE_IMPORT_QUEUE } from './import/employee-import.js';
import { EmployeeImportProcessor, EmployeeImportService } from './import/import.service.js';

@Module({
  imports: [
    AuthModule,
    UsersModule,
    FaceModule,
    BullModule.registerQueue({ name: EMPLOYEE_IMPORT_QUEUE }),
  ],
  controllers: [EmployeesController],
  providers: [EmployeesService, DocumentsService, EmployeeImportService, EmployeeImportProcessor],
  exports: [EmployeesService],
})
export class EmployeesModule {}
