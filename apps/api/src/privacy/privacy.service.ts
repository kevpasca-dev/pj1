import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  PERSONAL_DATA_EXPORT_MAX_ROWS,
  PERSONAL_DATA_EXPORT_VERSION,
  resolveCompanySettings,
} from '@hris/shared';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser, ClientInfo } from '../auth/auth.types.js';
import { PasswordService } from '../auth/password.service.js';
import { StorageService } from '../common/storage/storage.service.js';
import { FaceService } from '../face/face.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

const DAY_MS = 86_400_000;
const TAKE = PERSONAL_DATA_EXPORT_MAX_ROWS;

export interface RetentionResult {
  employeesPurged: number;
  templatesDeleted: number;
  enrollmentsDeleted: number;
  consentsRevoked: number;
  auditLogsPurged: number;
}

/**
 * Hak subjek data UU PDP (T-10.06) & retensi data biometrik (T-10.05).
 * Embedding wajah tidak pernah ikut diekspor (hanya metadata pendaftaran).
 */
@Injectable()
export class PrivacyService {
  private readonly logger = new Logger(PrivacyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly face: FaceService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
  ) {}

  // ------------------------------------------------------------------ ekspor data pribadi

  async exportPersonalData(actor: AuthUser) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: actor.id },
      select: {
        id: true,
        email: true,
        isActive: true,
        lastLoginAt: true,
        emailNotifications: true,
        createdAt: true,
        role: { select: { name: true } },
      },
    });
    const employeeId = actor.employeeId;
    const [notifications, pushSubscriptions, employeeData] = await Promise.all([
      this.prisma.notification.findMany({
        where: { userId: actor.id },
        orderBy: { createdAt: 'desc' },
        take: TAKE,
        select: { id: true, type: true, title: true, body: true, readAt: true, createdAt: true },
      }),
      this.prisma.pushSubscription.findMany({
        where: { userId: actor.id },
        select: { id: true, userAgent: true, createdAt: true, lastUsedAt: true },
      }),
      employeeId ? this.employeeData(employeeId) : Promise.resolve(null),
    ]);
    return {
      format: 'hris-personal-data',
      version: PERSONAL_DATA_EXPORT_VERSION,
      generatedAt: new Date().toISOString(),
      note:
        'Salinan data pribadi Anda (UU No. 27/2022). Template wajah (embedding) tidak disertakan ' +
        'karena disimpan terenkripsi dan tidak dapat dibaca manusia; foto absen dapat dilihat di riwayat absensi.',
      account: user,
      notifications,
      pushSubscriptions,
      ...(employeeData ?? { employee: null }),
    };
  }

  private async employeeData(employeeId: string) {
    const where = { employeeId };
    const recent = { orderBy: { createdAt: 'desc' as const }, take: TAKE };
    const [
      employee,
      attendances,
      attendanceLogs,
      corrections,
      leaveRequests,
      leaveBalances,
      overtimeRequests,
      faceConsents,
      faceEnrollments,
      faceTemplateCount,
      devices,
      documents,
    ] = await Promise.all([
      this.prisma.employee.findUnique({
        where: { id: employeeId, deletedAt: undefined },
        omit: { attendancePinHash: true },
        include: {
          company: { select: { name: true } },
          department: { select: { name: true } },
          position: { select: { name: true } },
          workLocation: { select: { name: true } },
          manager: { select: { fullName: true, employeeNo: true } },
        },
      }),
      this.prisma.attendance.findMany({ where, orderBy: { workDate: 'desc' }, take: TAKE }),
      this.prisma.attendanceLog.findMany({
        where,
        orderBy: { occurredAt: 'desc' },
        take: TAKE,
        omit: { idempotencyKey: true, photoKey: true },
      }),
      this.prisma.attendanceCorrection.findMany({
        where,
        ...recent,
        omit: { attachmentKey: true },
      }),
      this.prisma.leaveRequest.findMany({
        where,
        ...recent,
        omit: { attachmentKey: true },
        include: { leaveType: { select: { name: true } } },
      }),
      this.prisma.leaveBalance.findMany({
        where,
        include: { leaveType: { select: { name: true } } },
      }),
      this.prisma.overtimeRequest.findMany({ where, ...recent }),
      this.prisma.faceConsent.findMany({ where, orderBy: { agreedAt: 'desc' } }),
      this.prisma.faceEnrollment.findMany({
        where,
        ...recent,
        omit: { reviewPhotoKey: true, duplicateEmployeeId: true, duplicateScore: true },
      }),
      this.prisma.faceTemplate.count({ where }),
      this.prisma.device.findMany({ where, omit: { fingerprint: true } }),
      this.prisma.employeeDocument.findMany({
        where,
        select: {
          id: true,
          type: true,
          fileName: true,
          mimeType: true,
          sizeBytes: true,
          createdAt: true,
        },
      }),
    ]);
    return {
      employee,
      attendances,
      attendanceLogs,
      attendanceCorrections: corrections,
      leaveRequests,
      leaveBalances,
      overtimeRequests,
      face: {
        consents: faceConsents,
        enrollments: faceEnrollments,
        storedTemplates: faceTemplateCount,
      },
      devices,
      documents,
    };
  }

  // ------------------------------------------------------------------ hak hapus biometrik

  /**
   * Hapus data biometrik milik sendiri: template & enrollment wajah, persetujuan dicabut, dan
   * foto bukti absen dihapus dari penyimpanan. Riwayat absensi (jam, status) tetap disimpan
   * karena merupakan catatan ketenagakerjaan yang wajib disimpan pemberi kerja.
   */
  async eraseBiometrics(actor: AuthUser, currentPassword: string, client: ClientInfo) {
    if (!actor.employeeId || !actor.companyId) {
      throw new NotFoundException({
        message: 'Akun tidak terhubung ke data karyawan',
        code: 'NO_EMPLOYEE',
      });
    }
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: actor.id },
      select: { passwordHash: true },
    });
    if (!(await this.passwords.verify(user.passwordHash, currentPassword))) {
      throw new BadRequestException({ message: 'Password saat ini salah', code: 'WRONG_PASSWORD' });
    }
    const face = await this.face.eraseBiometrics(actor.employeeId, actor.companyId);
    const photosDeleted = await this.deleteAttendancePhotos(actor.employeeId);
    const result = { ...face, photosDeleted };
    this.audit.record({
      action: 'privacy.erase_biometrics',
      entity: 'privacy',
      entityId: actor.employeeId,
      actorUserId: actor.id,
      companyId: actor.companyId,
      after: result,
      ip: client.ip,
      userAgent: client.userAgent,
    });
    return result;
  }

  private async deleteAttendancePhotos(employeeId: string): Promise<number> {
    let deleted = 0;
    for (;;) {
      const logs = await this.prisma.attendanceLog.findMany({
        where: { employeeId, photoKey: { not: null } },
        select: { id: true, photoKey: true },
        take: 200,
      });
      if (logs.length === 0) return deleted;
      await Promise.all(
        logs.map((log) =>
          this.storage
            .delete('attendance', log.photoKey!)
            .catch((error: Error) =>
              this.logger.warn(`Gagal menghapus foto ${log.photoKey}: ${error.message}`),
            ),
        ),
      );
      const { count } = await this.prisma.attendanceLog.updateMany({
        where: { id: { in: logs.map((l) => l.id) } },
        data: { photoKey: null },
      });
      deleted += count;
    }
  }

  // ------------------------------------------------------------------ retensi (T-10.05)

  /**
   * Hapus biometrik karyawan yang akunnya nonaktif / datanya dihapus lebih lama dari
   * `privacy.inactiveBiometricDays`, lalu hapus audit log melewati retensinya.
   */
  async runRetention(now = new Date(), companyIds?: string[]): Promise<RetentionResult> {
    const companies = await this.prisma.company.findMany({
      where: companyIds ? { id: { in: companyIds } } : {},
      select: { id: true, settings: true },
    });
    const result: RetentionResult = {
      employeesPurged: 0,
      templatesDeleted: 0,
      enrollmentsDeleted: 0,
      consentsRevoked: 0,
      auditLogsPurged: 0,
    };
    for (const company of companies) {
      const days = resolveCompanySettings(company.settings).privacy.inactiveBiometricDays;
      const cutoff = new Date(now.getTime() - days * DAY_MS);
      const hasBiometrics = {
        OR: [
          { faceTemplates: { some: {} } },
          { faceEnrollments: { some: {} } },
          { faceConsents: { some: { revokedAt: null } } },
        ],
      };
      const employees = await this.prisma.employee.findMany({
        where: {
          companyId: company.id,
          deletedAt: undefined,
          AND: [
            hasBiometrics,
            {
              OR: [
                { deletedAt: { lt: cutoff } },
                { user: { isActive: false, deactivatedAt: { lt: cutoff } } },
                // Data lama sebelum kolom deactivated_at ada.
                { user: { isActive: false, deactivatedAt: null, updatedAt: { lt: cutoff } } },
              ],
            },
          ],
        },
        select: { id: true },
        take: 500,
      });
      for (const employee of employees) {
        const erased = await this.face.eraseBiometrics(employee.id, company.id);
        result.employeesPurged += 1;
        result.templatesDeleted += erased.templatesDeleted;
        result.enrollmentsDeleted += erased.enrollmentsDeleted;
        result.consentsRevoked += erased.consentsRevoked;
        this.audit.record({
          action: 'privacy.retention_erase',
          entity: 'privacy',
          entityId: employee.id,
          companyId: company.id,
          after: { ...erased, inactiveBiometricDays: days },
        });
      }
    }
    result.auditLogsPurged = await this.audit.purge(now, companyIds);
    return result;
  }
}
