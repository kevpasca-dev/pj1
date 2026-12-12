import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type DailyReportQuery,
  dailyReportQuerySchema,
  type DashboardQuery,
  dashboardQuerySchema,
  type DisciplineReportQuery,
  disciplineReportQuerySchema,
  type EmployeeIncidentsQuery,
  employeeIncidentsQuerySchema,
  type FaceRejectionReportQuery,
  faceRejectionReportQuerySchema,
  idParamSchema,
  type PeriodReportQuery,
  periodReportQuerySchema,
  type ReportExportInput,
  reportExportSchema,
  reportJobParamSchema,
} from '@hris/shared';
import type { AuthUser } from '../auth/auth.types.js';
import { AnyPermission, CurrentUser, Permissions } from '../auth/decorators.js';
import { DashboardService } from './dashboard.service.js';
import { ReportExportService } from './report-export.service.js';
import { ReportsService } from './reports.service.js';

@ApiTags('Laporan')
@ApiBearerAuth()
@Controller('reports')
export class ReportsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly exports: ReportExportService,
  ) {}

  @Get('daily')
  @Permissions('report:read')
  @ApiOperation({ summary: 'Laporan harian per karyawan (status, jam masuk/pulang)' })
  daily(
    @CurrentUser() user: AuthUser,
    @Query({ schema: dailyReportQuerySchema }) query: DailyReportQuery,
  ) {
    return this.reports.daily(user, query);
  }

  @Get('monthly')
  @Permissions('report:read')
  @ApiOperation({ summary: 'Rekap kehadiran per karyawan untuk bulan/rentang tanggal' })
  monthly(
    @CurrentUser() user: AuthUser,
    @Query({ schema: periodReportQuerySchema }) query: PeriodReportQuery,
  ) {
    return this.reports.monthly(user, query);
  }

  @Get('discipline')
  @Permissions('report:read')
  @ApiOperation({ summary: 'Keterlambatan & ketidakhadiran per karyawan (evaluasi)' })
  discipline(
    @CurrentUser() user: AuthUser,
    @Query({ schema: disciplineReportQuerySchema }) query: DisciplineReportQuery,
  ) {
    return this.reports.discipline(user, query);
  }

  @Get('discipline/:id')
  @Permissions('report:read')
  @ApiOperation({ summary: 'Rincian hari terlambat/tidak hadir satu karyawan' })
  incidents(
    @CurrentUser() user: AuthUser,
    @Param({ schema: idParamSchema }) params: { id: string },
    @Query({ schema: employeeIncidentsQuerySchema }) query: EmployeeIncidentsQuery,
  ) {
    return this.reports.incidents(user, params.id, query);
  }

  @Get('face-rejections')
  @Permissions('report:read')
  @ApiOperation({ summary: 'Log penolakan absen wajah (FRR & dugaan spoofing)' })
  faceRejections(
    @CurrentUser() user: AuthUser,
    @Query({ schema: faceRejectionReportQuerySchema }) query: FaceRejectionReportQuery,
  ) {
    return this.reports.faceRejections(user, query);
  }

  @Post('export')
  @Permissions('report:read')
  @ApiOperation({ summary: 'Mulai ekspor laporan (Excel/PDF) sebagai job background' })
  startExport(
    @CurrentUser() user: AuthUser,
    @Body({ schema: reportExportSchema }) body: ReportExportInput,
  ) {
    return this.exports.start(user, body);
  }

  @Get('export/:jobId')
  @Permissions('report:read')
  @ApiOperation({ summary: 'Status ekspor + tautan unduh (presigned URL) bila selesai' })
  exportStatus(
    @CurrentUser() user: AuthUser,
    @Param({ schema: reportJobParamSchema }) params: { jobId: string },
  ) {
    return this.exports.status(user, params.jobId);
  }
}

@ApiTags('Dasbor')
@ApiBearerAuth()
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get('hr')
  @Permissions('attendance:read-all')
  @ApiOperation({ summary: 'Dasbor HR: hari ini, tren 30 hari, per departemen, peta check-in' })
  hr(
    @CurrentUser() user: AuthUser,
    @Query({ schema: dashboardQuerySchema }) query: DashboardQuery,
  ) {
    return this.dashboard.hr(user, query);
  }

  @Get('team')
  @AnyPermission('attendance:read-team', 'attendance:read-all')
  @ApiOperation({ summary: 'Dasbor manager: kehadiran tim hari ini, tren, pengajuan tertunda' })
  team(@CurrentUser() user: AuthUser) {
    return this.dashboard.team(user);
  }

  @Get('me')
  @Permissions('attendance:self')
  @ApiOperation({ summary: 'Beranda karyawan: ringkasan bulan ini & pengajuan menunggu' })
  me(@CurrentUser() user: AuthUser) {
    return this.dashboard.me(user);
  }
}
