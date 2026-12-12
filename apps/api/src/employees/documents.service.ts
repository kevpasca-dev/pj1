import { randomBytes } from 'node:crypto';
import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  DOCUMENT_MAX_BYTES,
  DOCUMENT_MIME_TYPES,
  type DocumentUploadTicket,
  type RequestDocumentUploadInput,
} from '@hris/shared';
import type { Redis } from 'ioredis';
import type { AuthUser } from '../auth/auth.types.js';
import {
  EMPLOYEE_READ_RULE,
  employeeScopeWhere,
  resolveEmployeeScope,
} from '../auth/scope/employee-scope.js';
import { REDIS } from '../common/redis/redis.module.js';
import { StorageService } from '../common/storage/storage.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { EmployeesService } from './employees.service.js';

const UPLOAD_TTL_SEC = 600;
const EXTENSIONS: Record<(typeof DOCUMENT_MIME_TYPES)[number], string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

interface PendingUpload extends RequestDocumentUploadInput {
  employeeId: string;
  key: string;
  userId: string;
}

const DOCUMENT_SELECT = {
  id: true,
  type: true,
  fileName: true,
  mimeType: true,
  sizeBytes: true,
  createdAt: true,
  uploadedBy: { select: { id: true, email: true } },
} as const;

/**
 * Dokumen karyawan (T-03.05). Alur unggah tiga langkah:
 * 1. `requestUpload` → presigned PUT (tipe & ukuran ikut ditandatangani), tiket disimpan di Redis.
 * 2. Browser PUT file langsung ke storage S3.
 * 3. `confirmUpload` → HeadObject memastikan file ada dengan ukuran & tipe yang sama, lalu disimpan.
 */
@Injectable()
export class DocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly employees: EmployeesService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async list(actor: AuthUser, employeeId: string) {
    await this.assertReadable(actor, employeeId);
    return this.prisma.employeeDocument.findMany({
      where: { employeeId },
      select: DOCUMENT_SELECT,
      orderBy: { createdAt: 'desc' },
    });
  }

  async requestUpload(
    actor: AuthUser,
    employeeId: string,
    input: RequestDocumentUploadInput,
  ): Promise<DocumentUploadTicket> {
    const employee = await this.employees.findManageable(actor, employeeId);
    if (employee.deletedAt) {
      throw new BadRequestException({ message: 'Karyawan nonaktif', code: 'EMPLOYEE_INACTIVE' });
    }
    const uploadId = randomBytes(18).toString('base64url');
    const key = `${employee.companyId}/${employeeId}/${uploadId}.${EXTENSIONS[input.mimeType]}`;
    const uploadUrl = await this.storage.presignUpload(
      'documents',
      key,
      input.mimeType,
      input.sizeBytes,
      UPLOAD_TTL_SEC,
    );
    const pending: PendingUpload = { ...input, employeeId, key, userId: actor.id };
    await this.redis.set(this.ticketKey(uploadId), JSON.stringify(pending), 'EX', UPLOAD_TTL_SEC);
    return {
      uploadId,
      uploadUrl,
      headers: { 'Content-Type': input.mimeType },
      expiresAt: new Date(Date.now() + UPLOAD_TTL_SEC * 1000).toISOString(),
    };
  }

  async confirmUpload(actor: AuthUser, employeeId: string, uploadId: string) {
    await this.employees.findManageable(actor, employeeId);
    const raw = await this.redis.get(this.ticketKey(uploadId));
    const pending = raw ? (JSON.parse(raw) as PendingUpload) : null;
    if (!pending || pending.employeeId !== employeeId || pending.userId !== actor.id) {
      throw new BadRequestException({
        message: 'Sesi unggah tidak ditemukan atau kedaluwarsa. Ulangi unggah.',
        code: 'UPLOAD_EXPIRED',
      });
    }

    const object = await this.storage.head('documents', pending.key);
    if (!object) {
      throw new BadRequestException({ message: 'File belum terunggah', code: 'UPLOAD_MISSING' });
    }
    const mismatch =
      object.sizeBytes !== pending.sizeBytes ||
      object.sizeBytes > DOCUMENT_MAX_BYTES ||
      (object.contentType ?? '').split(';')[0]!.trim() !== pending.mimeType;
    if (mismatch) {
      await this.storage.delete('documents', pending.key);
      await this.redis.del(this.ticketKey(uploadId));
      throw new BadRequestException({
        message: 'File yang terunggah tidak sesuai (ukuran atau tipe berbeda)',
        code: 'UPLOAD_MISMATCH',
      });
    }

    // Hapus tiket dulu agar konfirmasi ganda tidak membuat dua baris.
    if ((await this.redis.del(this.ticketKey(uploadId))) === 0) {
      throw new BadRequestException({
        message: 'Unggahan sudah dikonfirmasi',
        code: 'UPLOAD_EXPIRED',
      });
    }
    return this.prisma.employeeDocument.create({
      data: {
        employeeId,
        type: pending.type,
        fileName: pending.fileName,
        fileKey: pending.key,
        mimeType: pending.mimeType,
        sizeBytes: object.sizeBytes,
        uploadedById: actor.id,
      },
      select: DOCUMENT_SELECT,
    });
  }

  async downloadUrl(actor: AuthUser, employeeId: string, documentId: string) {
    await this.assertReadable(actor, employeeId);
    const document = await this.findDocument(employeeId, documentId);
    const url = await this.storage.presignDownload(
      'documents',
      document.fileKey,
      document.fileName,
      300,
    );
    return { url, expiresInSec: 300 };
  }

  async remove(actor: AuthUser, employeeId: string, documentId: string) {
    await this.employees.findManageable(actor, employeeId);
    const document = await this.findDocument(employeeId, documentId);
    await this.prisma.employeeDocument.delete({ where: { id: document.id } });
    await this.storage.delete('documents', document.fileKey);
  }

  /** Lihat dokumen: diri sendiri, atau karyawan dalam cakupan baca (termasuk nonaktif bagi HR). */
  private async assertReadable(actor: AuthUser, employeeId: string) {
    if (employeeId === actor.employeeId) return;
    const scope = resolveEmployeeScope(actor, EMPLOYEE_READ_RULE);
    const canManage = actor.permissions.includes('employee:manage');
    const found = await this.prisma.employee.count({
      where: {
        AND: [{ id: employeeId }, employeeScopeWhere(scope)],
        ...(canManage ? { deletedAt: undefined } : {}),
      },
    });
    if (!found) {
      throw new NotFoundException({
        message: 'Karyawan tidak ditemukan',
        code: 'EMPLOYEE_NOT_FOUND',
      });
    }
  }

  private async findDocument(employeeId: string, documentId: string) {
    const document = await this.prisma.employeeDocument.findFirst({
      where: { id: documentId, employeeId },
      select: { id: true, fileKey: true, fileName: true },
    });
    if (!document) {
      throw new NotFoundException({
        message: 'Dokumen tidak ditemukan',
        code: 'DOCUMENT_NOT_FOUND',
      });
    }
    return document;
  }

  private ticketKey(uploadId: string) {
    return `doc-upload:${uploadId}`;
  }
}
