import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  IMPORT_MAX_BYTES,
  type ImportJobStatus,
  type ImportResult,
  type StartImportInput,
} from '@hris/shared';
import type { Job, Queue } from 'bullmq';
import { AuthService } from '../../auth/auth.service.js';
import type { AuthUser } from '../../auth/auth.types.js';
import { PasswordService } from '../../auth/password.service.js';
import { resolveCompanyId } from '../../common/company-scope.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { EmployeesService } from '../employees.service.js';
import {
  EMPLOYEE_IMPORT_QUEUE,
  type EmployeeImportJobData,
  runEmployeeImport,
} from './employee-import.js';
import { ImportFileError, buildErrorReport, buildImportTemplate } from './excel.js';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export interface UploadedImportFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

@Injectable()
export class EmployeeImportService {
  constructor(
    @InjectQueue(EMPLOYEE_IMPORT_QUEUE)
    private readonly queue: Queue<EmployeeImportJobData, ImportResult>,
    private readonly employees: EmployeesService,
  ) {}

  template() {
    return buildImportTemplate();
  }

  async start(actor: AuthUser, file: UploadedImportFile | undefined, input: StartImportInput) {
    if (!file)
      throw new BadRequestException({
        message: 'Pilih file Excel untuk diimpor',
        code: 'FILE_REQUIRED',
      });
    if (file.size > IMPORT_MAX_BYTES) {
      throw new BadRequestException({
        message: 'Ukuran file maksimal 2 MB',
        code: 'FILE_TOO_LARGE',
      });
    }
    // File .xlsx adalah arsip ZIP: periksa tanda tangan "PK", bukan hanya nama/mime dari klien.
    const isZip = file.buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
    if (!isZip || !/\.xlsx$/i.test(file.originalname)) {
      throw new BadRequestException({
        message: 'File harus berformat Excel .xlsx',
        code: 'INVALID_FILE_TYPE',
      });
    }

    const companyId = resolveCompanyId(actor, input.companyId);
    let accountRoleId: string | null = null;
    if (input.createAccounts && !input.dryRun) {
      if (!actor.permissions.includes('user:manage')) {
        throw new ForbiddenException({
          message: 'Anda tidak memiliki izin membuat akun pengguna',
          code: 'MISSING_PERMISSION',
        });
      }
      accountRoleId = await this.employees.defaultRoleId();
    }

    const job = await this.queue.add(
      'import',
      {
        companyId,
        actorUserId: actor.id,
        dryRun: input.dryRun,
        accountRoleId,
        fileName: file.originalname,
        file: file.buffer.toString('base64'),
      },
      {
        attempts: 1,
        removeOnComplete: { age: 24 * 3600 },
        removeOnFail: { age: 24 * 3600 },
      },
    );
    return { jobId: job.id! };
  }

  async status(actor: AuthUser, jobId: string): Promise<ImportJobStatus> {
    const job = await this.findJob(actor, jobId);
    const state = await job.getState();
    return {
      jobId,
      state:
        (['waiting', 'active', 'completed', 'failed', 'delayed'] as const).find(
          (s) => s === state,
        ) ?? 'unknown',
      progress: typeof job.progress === 'number' ? job.progress : 0,
      result: state === 'completed' ? (job.returnvalue ?? null) : null,
      failedReason: state === 'failed' ? (job.failedReason ?? 'Impor gagal') : null,
    };
  }

  async errorReport(actor: AuthUser, jobId: string) {
    const job = await this.findJob(actor, jobId);
    if ((await job.getState()) !== 'completed' || !job.returnvalue) {
      throw new BadRequestException({
        message: 'Impor belum selesai',
        code: 'IMPORT_NOT_FINISHED',
      });
    }
    return buildErrorReport(job.returnvalue.errors);
  }

  /** Job hanya bisa dilihat oleh pengguna yang memulainya. */
  private async findJob(actor: AuthUser, jobId: string) {
    const job = /^\d{1,12}$/.test(jobId) ? await this.queue.getJob(jobId) : undefined;
    if (!job || job.data.actorUserId !== actor.id) {
      throw new NotFoundException({
        message: 'Proses impor tidak ditemukan',
        code: 'IMPORT_NOT_FOUND',
      });
    }
    return job;
  }
}

export { XLSX_MIME };

@Processor(EMPLOYEE_IMPORT_QUEUE, { concurrency: 1 })
export class EmployeeImportProcessor extends WorkerHost {
  private readonly logger = new Logger(EmployeeImportProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly auth: AuthService,
  ) {
    super();
  }

  async process(job: Job<EmployeeImportJobData, ImportResult>): Promise<ImportResult> {
    if (!job.data.file) throw new Error('Isi file impor tidak tersedia');
    const file = Buffer.from(job.data.file, 'base64');
    try {
      const result = await runEmployeeImport(
        { prisma: this.prisma, passwords: this.passwords, auth: this.auth, logger: this.logger },
        job.data,
        file,
        (percent) => job.updateProgress(percent),
      );
      await job.updateProgress(100);
      this.logger.log(
        `Impor ${job.data.fileName}: ${result.created} dibuat, ${result.failedRows} baris gagal${result.dryRun ? ' (uji coba)' : ''}`,
      );
      return result;
    } catch (error) {
      // Pesan ImportFileError ditampilkan ke pengguna; error lain disamarkan.
      if (error instanceof ImportFileError) throw error;
      this.logger.error(error);
      throw new Error('Terjadi kesalahan saat memproses impor', { cause: error });
    } finally {
      // Jangan simpan isi file (data pribadi) lebih lama dari perlu.
      await job.updateData({ ...job.data, file: undefined }).catch(() => undefined);
    }
  }
}
