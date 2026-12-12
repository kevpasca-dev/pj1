import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  dailyReportQuerySchema,
  disciplineReportQuerySchema,
  faceRejectionReportQuerySchema,
  type Permission,
  periodReportQuerySchema,
  REPORT_DOWNLOAD_TTL_SEC,
  REPORT_EXPORT_MAX_ROWS,
  REPORT_EXPORT_RETENTION_HOURS,
  type ReportExportInput,
  type ReportFormat,
  type ReportType,
} from '@hris/shared';
import type { Job, Queue } from 'bullmq';
import type { z } from 'zod';
import type { AuthUser } from '../auth/auth.types.js';
import { StorageService } from '../common/storage/storage.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { renderPdf, renderXlsx } from './report-render.js';
import {
  dailyTable,
  disciplineTable,
  faceRejectionTable,
  monthlyTable,
  type ReportTable,
} from './report-table.js';
import { ReportsService } from './reports.service.js';

export const REPORT_EXPORT_QUEUE = 'report-export';

export interface ReportExportJobData {
  userId: string;
  type: ReportType;
  format: ReportFormat;
  filters: Record<string, string>;
}

export interface ReportCleanupJobData {
  key: string;
}

export interface ReportExportResult {
  key: string;
  fileName: string;
  contentType: string;
  rows: number;
  bytes: number;
}

const SCHEMAS: Record<ReportType, z.ZodType> = {
  DAILY: dailyReportQuerySchema,
  MONTHLY: periodReportQuerySchema,
  DISCIPLINE: disciplineReportQuerySchema,
  FACE_REJECTIONS: faceRejectionReportQuerySchema,
};

const CONTENT_TYPE: Record<ReportFormat, string> = {
  XLSX: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  PDF: 'application/pdf',
};

const FILE_PREFIX: Record<ReportType, string> = {
  DAILY: 'laporan-harian',
  MONTHLY: 'rekap-kehadiran',
  DISCIPLINE: 'keterlambatan-ketidakhadiran',
  FACE_REJECTIONS: 'penolakan-wajah',
};

/** Validasi filter ekspor dengan skema endpoint laporannya (halaman diabaikan). */
export function parseExportFilters(type: ReportType, filters: Record<string, string>) {
  const { page: _page, pageSize: _size, ...rest } = filters;
  const result = SCHEMAS[type].safeParse({ ...rest, page: '1' });
  if (!result.success) {
    throw new BadRequestException({
      message: result.error.issues[0]?.message ?? 'Filter laporan tidak valid',
      code: 'VALIDATION_ERROR',
    });
  }
  return result.data as Record<string, unknown>;
}

/** Ekspor laporan Excel/PDF lewat job background + unduhan presigned URL (T-09.07). */
@Injectable()
export class ReportExportService {
  constructor(
    @InjectQueue(REPORT_EXPORT_QUEUE)
    private readonly queue: Queue<
      ReportExportJobData | ReportCleanupJobData,
      ReportExportResult | void
    >,
    private readonly reports: ReportsService,
    private readonly storage: StorageService,
  ) {}

  async start(actor: AuthUser, input: ReportExportInput) {
    const parsed = parseExportFilters(input.type, input.filters);
    // Gagal cepat bila pengguna tidak berhak (cakupan/perusahaan) sebelum masuk antrean.
    await this.reports.context(actor, parsed as { companyId?: string });
    const job = await this.queue.add(
      'export',
      { userId: actor.id, type: input.type, format: input.format, filters: input.filters },
      {
        attempts: 2,
        backoff: { type: 'fixed', delay: 5_000 },
        removeOnComplete: { age: REPORT_EXPORT_RETENTION_HOURS * 3600 },
        removeOnFail: { age: REPORT_EXPORT_RETENTION_HOURS * 3600 },
      },
    );
    return { jobId: job.id! };
  }

  async status(actor: AuthUser, jobId: string) {
    const job = await this.queue.getJob(jobId);
    if (!job || job.name !== 'export' || (job.data as ReportExportJobData).userId !== actor.id) {
      throw new NotFoundException({ message: 'Ekspor tidak ditemukan', code: 'EXPORT_NOT_FOUND' });
    }
    const data = job.data as ReportExportJobData;
    const state = await job.getState();
    const result = job.returnvalue as ReportExportResult | undefined;
    const done = state === 'completed' && !!result?.key;
    return {
      jobId,
      type: data.type,
      format: data.format,
      state,
      progress: typeof job.progress === 'number' ? job.progress : 0,
      error: state === 'failed' ? (job.failedReason ?? 'Ekspor gagal') : null,
      fileName: result?.fileName ?? null,
      rows: result?.rows ?? null,
      bytes: result?.bytes ?? null,
      downloadUrl: done
        ? await this.storage.presignDownload(
            'documents',
            result.key,
            result.fileName,
            REPORT_DOWNLOAD_TTL_SEC,
          )
        : null,
      expiresInSec: done ? REPORT_DOWNLOAD_TTL_SEC : null,
    };
  }
}

@Processor(REPORT_EXPORT_QUEUE, { concurrency: 1 })
export class ReportExportProcessor extends WorkerHost {
  private readonly logger = new Logger(ReportExportProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly reports: ReportsService,
    private readonly storage: StorageService,
    @InjectQueue(REPORT_EXPORT_QUEUE) private readonly queue: Queue,
  ) {
    super();
  }

  /** Izin dibaca ulang dari DB saat job berjalan (bukan dari token saat permintaan). */
  private async loadActor(userId: string): Promise<AuthUser> {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, isActive: true },
      select: {
        id: true,
        email: true,
        employeeId: true,
        employee: { select: { companyId: true } },
        kioskLocation: { select: { companyId: true } },
        role: {
          select: {
            code: true,
            permissions: { select: { permission: { select: { key: true } } } },
          },
        },
      },
    });
    const permissions = (user?.role.permissions.map((p) => p.permission.key) ?? []) as Permission[];
    if (!user || !permissions.includes('report:read')) {
      throw new ForbiddenException('Pengguna tidak lagi berhak mengekspor laporan');
    }
    return {
      id: user.id,
      email: user.email,
      role: user.role.code,
      permissions,
      employeeId: user.employeeId,
      companyId: user.employee?.companyId ?? user.kioskLocation?.companyId ?? null,
      deviceId: null,
    };
  }

  async process(job: Job<ReportExportJobData | ReportCleanupJobData>) {
    if (job.name === 'cleanup') {
      await this.storage
        .delete('documents', (job.data as ReportCleanupJobData).key)
        .catch(() => undefined);
      return;
    }
    const data = job.data as ReportExportJobData;
    const actor = await this.loadActor(data.userId);
    const filters = parseExportFilters(data.type, data.filters);
    await job.updateProgress(10);
    const table = await this.buildTable(actor, data.type, filters);
    await job.updateProgress(60);
    const body = data.format === 'PDF' ? await renderPdf(table) : await renderXlsx(table);
    const ext = data.format === 'PDF' ? 'pdf' : 'xlsx';
    const stamp = new Date().toISOString().slice(0, 10);
    const key = `reports/${actor.companyId ?? 'semua'}/${job.id}.${ext}`;
    await this.storage.put('documents', key, body, CONTENT_TYPE[data.format]);
    await this.queue.add(
      'cleanup',
      { key },
      {
        delay: REPORT_EXPORT_RETENTION_HOURS * 3600_000,
        removeOnComplete: true,
        removeOnFail: 100,
      },
    );
    await job.updateProgress(100);
    this.logger.log(
      `Ekspor ${data.type} ${data.format}: ${table.rows.length} baris, ${body.length} byte`,
    );
    return {
      key,
      fileName: `${FILE_PREFIX[data.type]}-${stamp}.${ext}`,
      contentType: CONTENT_TYPE[data.format],
      rows: table.rows.length,
      bytes: body.length,
    } satisfies ReportExportResult;
  }

  private async buildTable(
    actor: AuthUser,
    type: ReportType,
    filters: Record<string, unknown>,
  ): Promise<ReportTable> {
    const all = { ...filters, page: 1, pageSize: REPORT_EXPORT_MAX_ROWS };
    const generatedAt = new Date();
    switch (type) {
      case 'DAILY': {
        const r = await this.reports.daily(actor, all as never);
        return dailyTable({
          company: r.meta.company.name,
          timeZone: r.meta.company.timeZone,
          date: r.meta.date,
          generatedAt,
          rows: r.items,
          summary: r.meta.summary,
        });
      }
      case 'MONTHLY': {
        const r = await this.reports.monthly(actor, all as never);
        return monthlyTable({
          company: r.meta.company.name,
          timeZone: r.meta.company.timeZone,
          from: r.meta.from,
          to: r.meta.to,
          generatedAt,
          rows: r.items,
          totals: r.meta.totals,
        });
      }
      case 'DISCIPLINE': {
        const r = await this.reports.discipline(actor, all as never);
        return disciplineTable({
          company: r.meta.company.name,
          timeZone: r.meta.company.timeZone,
          from: r.meta.from,
          to: r.meta.to,
          generatedAt,
          rows: r.items,
        });
      }
      case 'FACE_REJECTIONS': {
        const r = await this.reports.faceRejections(actor, all as never);
        return faceRejectionTable({
          company: r.meta.company.name,
          timeZone: r.meta.company.timeZone,
          from: r.meta.from,
          to: r.meta.to,
          generatedAt,
          rows: r.items,
          summary: r.meta.summary,
        });
      }
    }
  }
}
