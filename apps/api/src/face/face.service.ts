import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { type FaceStatus, type Prisma, type TransactionClient, uuidv7 } from '@hris/database';
import {
  cosineSimilarity,
  type EnrollFaceInput,
  FACE_CONSENT_TEXT,
  FACE_CONSENT_VERSION,
  FACE_PHOTO_MAX_BYTES,
  FACE_PHOTO_MIME_TYPES,
  FACE_POSE_LABEL,
  FACE_QUALITY_MESSAGE,
  type FaceConsentInput,
  FacePose,
  type ListFaceEnrollmentsQuery,
  meanEmbedding,
  NotificationType,
  resolveCompanySettings,
} from '@hris/shared';
import { createHash } from 'node:crypto';
import type { AuthUser, ClientInfo } from '../auth/auth.types.js';
import {
  assertEmployeeInScope,
  EMPLOYEE_READ_RULE,
  employeeScopeWhere,
  resolveEmployeeScope,
  type ScopeRule,
} from '../auth/scope/employee-scope.js';
import { StorageService } from '../common/storage/storage.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { FaceAnalysis } from './core/pipeline.js';
import { FACE_ENGINE, type FaceEngine } from './engine/face-engine.js';
import { FaceCryptoService } from './face-crypto.service.js';
import { FaceGalleryService } from './face-gallery.service.js';
import { isAllowedImage } from '../common/file-signature.js';

/** Berkas foto dari multer (memory storage). */
export interface UploadedFacePhoto {
  mimetype: string;
  size: number;
  buffer: Buffer;
}

/** HR yang meninjau/mendampingi enrollment: seluruh karyawan perusahaannya. */
export const FACE_REVIEW_RULE: ScopeRule = { company: ['face:review'] };
export const FACE_RESET_RULE: ScopeRule = { company: ['face:reset'] };

const SUPERSEDED_REASON = 'Digantikan pendaftaran wajah yang lebih baru';
export const CONSENT_TEXT_HASH = createHash('sha256')
  .update(FACE_CONSENT_TEXT, 'utf8')
  .digest('hex');

const ENROLLMENT_SELECT = {
  id: true,
  employeeId: true,
  status: true,
  source: true,
  modelVersion: true,
  qualityScore: true,
  photoCount: true,
  duplicateScore: true,
  reviewPhotoKey: true,
  rejectReason: true,
  reviewedAt: true,
  createdAt: true,
  employee: {
    select: {
      id: true,
      employeeNo: true,
      fullName: true,
      companyId: true,
      department: { select: { id: true, name: true } },
    },
  },
  duplicateEmployee: { select: { id: true, employeeNo: true, fullName: true } },
  createdBy: { select: { id: true, email: true } },
  reviewedBy: { select: { id: true, email: true } },
} satisfies Prisma.FaceEnrollmentSelect;

type EnrollmentRecord = Prisma.FaceEnrollmentGetPayload<{ select: typeof ENROLLMENT_SELECT }>;

@Injectable()
export class FaceService {
  private readonly logger = new Logger(FaceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: FaceCryptoService,
    private readonly gallery: FaceGalleryService,
    private readonly storage: StorageService,
    @Inject(FACE_ENGINE) private readonly engine: FaceEngine,
    private readonly notifications: NotificationsService,
  ) {}

  /** Beri tahu peninjau wajah di perusahaan (tanpa pemohon sendiri). */
  private notifyReviewers(
    employee: { id: string; companyId: string; fullName: string },
    duplicate: boolean,
  ) {
    void (async () => {
      const [reviewers, own] = await Promise.all([
        this.notifications.usersWithPermission(employee.companyId, 'face:review'),
        this.notifications.userOfEmployee(employee.id),
      ]);
      await this.notifications.notify(
        reviewers.filter((id) => id !== own),
        {
          type: NotificationType.FACE_REVIEW_REQUESTED,
          title: 'Pendaftaran wajah menunggu tinjauan',
          body: `${employee.fullName} mendaftarkan wajah${duplicate ? ' (mirip karyawan lain)' : ''}. Tinjau sebelum dapat dipakai absen.`,
          url: '/wajah',
          data: { employeeId: employee.id },
        },
      );
    })().catch(() => undefined);
  }

  // ------------------------------------------------------------------ target karyawan

  /**
   * Karyawan yang dituju: dirinya sendiri, atau karyawan lain bila pengguna punya izin
   * `otherPermission` dan karyawan itu berada di perusahaannya.
   */
  private async targetEmployee(
    actor: AuthUser,
    employeeId: string | undefined,
    otherRule: ScopeRule,
  ) {
    const self = !employeeId || employeeId === actor.employeeId;
    const id = self ? actor.employeeId : employeeId;
    if (!id) {
      throw new BadRequestException({
        message: 'Akun ini tidak terhubung dengan data karyawan',
        code: 'EMPLOYEE_REQUIRED',
      });
    }
    if (!self) {
      const scope = resolveEmployeeScope(actor, otherRule);
      if (scope.kind === 'SELF' || scope.kind === 'NONE') {
        throw new ForbiddenException({
          message: 'Anda tidak berwenang mengelola data wajah karyawan lain',
          code: 'FORBIDDEN',
        });
      }
      await assertEmployeeInScope(this.prisma, scope, id);
    }
    const employee = await this.prisma.employee.findUnique({
      where: { id },
      select: {
        id: true,
        companyId: true,
        fullName: true,
        faceStatus: true,
        company: { select: { settings: true } },
      },
    });
    if (!employee) {
      throw new NotFoundException({ message: 'Karyawan tidak ditemukan', code: 'NOT_FOUND' });
    }
    return { ...employee, self, settings: resolveCompanySettings(employee.company.settings) };
  }

  private activeConsent(employeeId: string, db: Pick<PrismaService, 'faceConsent'> = this.prisma) {
    return db.faceConsent.findFirst({
      where: { employeeId, revokedAt: null },
      orderBy: { agreedAt: 'desc' },
      select: { id: true, consentVersion: true, agreedAt: true, ip: true },
    });
  }

  // ------------------------------------------------------------------ status

  async status(actor: AuthUser, employeeId?: string) {
    const readRule: ScopeRule = {
      company: [...EMPLOYEE_READ_RULE.company, 'face:review', 'face:reset'],
      team: EMPLOYEE_READ_RULE.team,
    };
    const employee = await this.targetEmployee(actor, employeeId, readRule);
    const [consent, latest] = await Promise.all([
      this.activeConsent(employee.id),
      this.prisma.faceEnrollment.findFirst({
        where: { employeeId: employee.id },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          status: true,
          source: true,
          rejectReason: true,
          photoCount: true,
          createdAt: true,
          reviewedAt: true,
        },
      }),
    ]);
    return {
      employeeId: employee.id,
      fullName: employee.fullName,
      faceStatus: employee.faceStatus,
      consent: consent
        ? {
            version: consent.consentVersion,
            agreedAt: consent.agreedAt,
            current: consent.consentVersion === FACE_CONSENT_VERSION,
          }
        : null,
      currentConsentVersion: FACE_CONSENT_VERSION,
      latestEnrollment: latest,
      engine: {
        status: this.engine.status(),
        modelVersion: this.engine.modelVersion,
      },
      rules: {
        photosMin: employee.settings.face.enrollPhotosMin,
        photosMax: employee.settings.face.enrollPhotosMax,
        requireHrApproval: employee.settings.face.requireHrApproval,
      },
    };
  }

  consentText() {
    return { version: FACE_CONSENT_VERSION, text: FACE_CONSENT_TEXT, textHash: CONSENT_TEXT_HASH };
  }

  // ------------------------------------------------------------------ consent (T-05.05)

  async giveConsent(actor: AuthUser, input: FaceConsentInput, client: ClientInfo) {
    if (input.version !== FACE_CONSENT_VERSION) {
      throw new ConflictException({
        message: 'Teks persetujuan sudah diperbarui. Muat ulang halaman lalu baca kembali.',
        code: 'CONSENT_OUTDATED',
      });
    }
    const employee = await this.targetEmployee(actor, input.employeeId, FACE_REVIEW_RULE);
    const existing = await this.activeConsent(employee.id);
    if (existing?.consentVersion === FACE_CONSENT_VERSION) {
      return {
        id: existing.id,
        version: existing.consentVersion,
        agreedAt: existing.agreedAt,
        created: false,
      };
    }
    const consent = await this.prisma.$transaction(async (tx) => {
      // Persetujuan versi lama digantikan (tetap tersimpan sebagai riwayat).
      await tx.faceConsent.updateMany({
        where: { employeeId: employee.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      return tx.faceConsent.create({
        data: {
          employeeId: employee.id,
          consentVersion: FACE_CONSENT_VERSION,
          consentTextHash: CONSENT_TEXT_HASH,
          ip: client.ip,
          userAgent: client.userAgent,
        },
        select: { id: true, consentVersion: true, agreedAt: true },
      });
    });
    return {
      id: consent.id,
      version: consent.consentVersion,
      agreedAt: consent.agreedAt,
      created: true,
    };
  }

  /** Tarik persetujuan: seluruh data wajah dihapus, karyawan beralih ke absen cadangan. */
  async revokeConsent(actor: AuthUser, employeeId?: string) {
    const employee = await this.targetEmployee(actor, employeeId, FACE_RESET_RULE);
    const consent = await this.activeConsent(employee.id);
    if (!consent) {
      throw new NotFoundException({
        message: 'Tidak ada persetujuan aktif',
        code: 'CONSENT_NOT_FOUND',
      });
    }
    const result = await this.purge(employee.id, employee.companyId, async (tx) => {
      await tx.faceConsent.updateMany({
        where: { employeeId: employee.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    });
    return { revoked: true, ...result };
  }

  // ------------------------------------------------------------------ enrollment (T-05.06, T-05.07)

  private ensureEngineReady() {
    const status = this.engine.status();
    if (status !== 'ready') {
      throw new ServiceUnavailableException({
        message:
          status === 'loading'
            ? 'Model pengenalan wajah sedang dimuat. Coba lagi sebentar.'
            : 'Pengenalan wajah belum tersedia di server. Hubungi administrator.',
        code: 'FACE_ENGINE_UNAVAILABLE',
      });
    }
  }

  async enroll(actor: AuthUser, files: UploadedFacePhoto[], input: EnrollFaceInput) {
    const employee = await this.targetEmployee(actor, input.employeeId, FACE_REVIEW_RULE);
    const { face } = employee.settings;

    const consent = await this.activeConsent(employee.id);
    if (!consent || consent.consentVersion !== FACE_CONSENT_VERSION) {
      throw new ConflictException({
        message: 'Setujui persetujuan biometrik terbaru sebelum mendaftarkan wajah',
        code: 'CONSENT_REQUIRED',
      });
    }

    if (files.length < face.enrollPhotosMin || files.length > face.enrollPhotosMax) {
      throw new BadRequestException({
        message: `Kirim ${face.enrollPhotosMin}–${face.enrollPhotosMax} foto wajah`,
        code: 'PHOTO_COUNT',
      });
    }
    if (input.poses.length !== files.length) {
      throw new BadRequestException({
        message: 'Jumlah pose harus sama dengan jumlah foto',
        code: 'VALIDATION_ERROR',
        details: ['poses: jumlah pose tidak sesuai jumlah foto'],
      });
    }
    if (!input.poses.includes(FacePose.FRONT)) {
      throw new BadRequestException({
        message: 'Minimal satu foto harus menghadap depan',
        code: 'VALIDATION_ERROR',
        details: ['poses: minimal satu foto menghadap depan'],
      });
    }
    const badFiles = files
      .map((file, i) =>
        !(FACE_PHOTO_MIME_TYPES as readonly string[]).includes(file.mimetype) ||
        !isAllowedImage(file.buffer, FACE_PHOTO_MIME_TYPES)
          ? `photos.${i}: format harus JPG, PNG, atau WEBP`
          : file.size > FACE_PHOTO_MAX_BYTES
            ? `photos.${i}: ukuran maksimal 3 MB`
            : null,
      )
      .filter((d): d is string => d !== null);
    if (badFiles.length) {
      throw new BadRequestException({
        message: 'Foto tidak valid',
        code: 'VALIDATION_ERROR',
        details: badFiles,
      });
    }

    this.ensureEngineReady();
    const previewIndex = input.poses.indexOf(FacePose.FRONT);
    let analyses: FaceAnalysis[];
    try {
      analyses = await Promise.all(
        files.map((file, i) =>
          this.engine.analyze(file.buffer, {
            pose: input.poses[i],
            withPreview: i === previewIndex,
          }),
        ),
      );
    } catch (error) {
      this.logger.error(`Analisis wajah gagal: ${(error as Error).message}`);
      throw new ServiceUnavailableException({
        message: 'Server gagal memproses foto wajah. Coba lagi.',
        code: 'FACE_ENGINE_ERROR',
      });
    }

    const photos = analyses.map((a, i) => ({
      index: i,
      pose: input.poses[i]!,
      score: a.quality.score,
      issues: a.quality.issues,
      metrics: a.quality.metrics,
    }));
    const failed = photos.filter((p) => p.issues.length > 0);
    if (failed.length) {
      throw new UnprocessableEntityException({
        message: 'Sebagian foto belum memenuhi syarat kualitas. Ambil ulang foto yang ditandai.',
        code: 'FACE_QUALITY_FAILED',
        details: failed.flatMap((p) =>
          p.issues.map(
            (issue) =>
              `photos.${p.index}: ${FACE_POSE_LABEL[p.pose]} — ${FACE_QUALITY_MESSAGE[issue]}`,
          ),
        ),
      });
    }

    // Semua foto harus orang yang sama (mencegah foto campuran).
    const embeddings = analyses.map((a) => a.embedding!);
    const prototype = meanEmbedding(embeddings);
    // Bandingkan tiap foto dengan rata-rata foto LAINNYA (leave-one-out): rata-rata semua foto
    // termasuk dirinya sendiri membuat foto orang lain tetap tampak mirip (~1/√n).
    const inconsistent = embeddings
      .map((e, i) => ({
        i,
        similarity: cosineSimilarity(e, meanEmbedding(embeddings.filter((_, j) => j !== i))),
      }))
      .filter((x) => x.similarity < face.verifyThreshold);
    if (inconsistent.length) {
      throw new UnprocessableEntityException({
        message: 'Foto-foto tampak bukan dari orang yang sama. Ulangi pengambilan foto.',
        code: 'PHOTOS_INCONSISTENT',
        details: inconsistent.map((x) => `photos.${x.i}: wajah berbeda dari foto lainnya`),
      });
    }

    // Cek duplikasi lintas karyawan (T-05.07).
    const [nearest] = await this.gallery.findSimilar(employee.companyId, prototype, {
      excludeEmployeeId: employee.id,
      limit: 1,
    });
    const duplicate = nearest && nearest.similarity >= face.duplicateThreshold ? nearest : null;

    const source = employee.self ? 'SELF' : 'HR';
    const status: FaceStatus =
      duplicate || (source === 'SELF' && face.requireHrApproval) ? 'PENDING' : 'ACTIVE';
    const qualityScore = photos.reduce((sum, p) => sum + p.score, 0) / photos.length;
    const enrollmentId = uuidv7();

    // Foto crop sementara untuk ditinjau HR (hanya bila menunggu review).
    const preview = analyses[previewIndex]?.preview;
    let reviewPhotoKey: string | null = null;
    if (status === 'PENDING' && preview) {
      reviewPhotoKey = `face-review/${employee.companyId}/${enrollmentId}.jpg`;
      await this.storage.put('attendance', reviewPhotoKey, preview, 'image/jpeg');
    }

    const superseded = await this.prisma.$transaction(async (tx) => {
      // Enrollment baru menggantikan yang masih menunggu; yang aktif diganti bila langsung aktif.
      const replaced = await tx.faceEnrollment.findMany({
        where: {
          employeeId: employee.id,
          status: status === 'ACTIVE' ? { in: ['PENDING', 'ACTIVE'] } : 'PENDING',
        },
        select: { id: true, reviewPhotoKey: true },
      });
      await this.closeEnrollments(
        tx,
        replaced.map((r) => r.id),
        SUPERSEDED_REASON,
        null,
      );

      await tx.faceEnrollment.create({
        data: {
          id: enrollmentId,
          employeeId: employee.id,
          status,
          source,
          modelVersion: this.engine.modelVersion,
          qualityScore: Math.min(1, Math.max(0, qualityScore)),
          photoCount: files.length,
          duplicateEmployeeId: duplicate?.employeeId ?? null,
          duplicateScore: duplicate ? duplicate.similarity : null,
          reviewPhotoKey,
          createdById: actor.id,
          ...(status === 'ACTIVE' && source === 'HR'
            ? { reviewedById: actor.id, reviewedAt: new Date() }
            : {}),
        },
      });
      await tx.faceTemplate.createMany({
        data: embeddings.map((embedding, i) => {
          const id = uuidv7();
          return {
            id,
            enrollmentId,
            employeeId: employee.id,
            embeddingEnc: new Uint8Array(
              this.crypto.encrypt(embedding, FaceCryptoService.aad(id, employee.id)),
            ),
            keyId: this.crypto.keyId,
            pose: input.poses[i]!,
            qualityScore: Math.min(1, Math.max(0, photos[i]!.score)),
          };
        }),
      });
      await this.syncFaceStatus(tx, employee.id);
      return replaced;
    });

    await this.deletePhotos(superseded.map((r) => r.reviewPhotoKey));
    await this.gallery.invalidate(employee.companyId);

    if (status === 'PENDING') this.notifyReviewers(employee, !!duplicate);
    const canSeeDuplicate = actor.permissions.includes('face:review');
    return {
      id: enrollmentId,
      employeeId: employee.id,
      status,
      source,
      qualityScore: Math.round(qualityScore * 1000) / 1000,
      photos: photos.map(({ index, pose, score }) => ({ index, pose, score })),
      // Karyawan biasa tidak boleh tahu identitas karyawan yang wajahnya mirip.
      duplicate: duplicate
        ? canSeeDuplicate
          ? { employeeId: duplicate.employeeId, similarity: duplicate.similarity }
          : true
        : null,
      message:
        status === 'ACTIVE'
          ? 'Wajah berhasil didaftarkan dan langsung aktif.'
          : duplicate
            ? 'Pendaftaran perlu ditinjau HR sebelum dapat dipakai untuk absen.'
            : 'Pendaftaran terkirim dan menunggu persetujuan HR.',
    };
  }

  // ------------------------------------------------------------------ review HR (T-05.11)

  async listEnrollments(actor: AuthUser, query: ListFaceEnrollmentsQuery) {
    const scope = resolveEmployeeScope(actor, FACE_REVIEW_RULE);
    const employeeWhere: Prisma.EmployeeWhereInput = {
      ...employeeScopeWhere(scope),
      ...(scope.kind === 'ALL' && query.companyId ? { companyId: query.companyId } : {}),
    };
    const where: Prisma.FaceEnrollmentWhereInput = {
      employee: employeeWhere,
      ...(query.status === 'all' ? {} : { status: query.status }),
      ...(query.employeeId ? { employeeId: query.employeeId } : {}),
      ...(query.duplicate === undefined
        ? {}
        : { duplicateEmployeeId: query.duplicate ? { not: null } : null }),
    };
    const [total, rows] = await Promise.all([
      this.prisma.faceEnrollment.count({ where }),
      this.prisma.faceEnrollment.findMany({
        where,
        select: ENROLLMENT_SELECT,
        // Antrean review: yang terlama dulu; riwayat: terbaru dulu.
        orderBy: { createdAt: query.status === 'PENDING' ? 'asc' : 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return {
      items: await Promise.all(rows.map((r) => this.toEnrollmentDto(r))),
      meta: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      },
    };
  }

  private async toEnrollmentDto(row: EnrollmentRecord) {
    const { reviewPhotoKey, employee, ...rest } = row;
    const { companyId: _companyId, ...employeeDto } = employee;
    return {
      ...rest,
      employee: employeeDto,
      photoUrl: reviewPhotoKey
        ? await this.storage.presignView('attendance', reviewPhotoKey)
        : null,
    };
  }

  private async findForReview(actor: AuthUser, id: string) {
    const enrollment = await this.prisma.faceEnrollment.findFirst({
      where: { id, employee: employeeScopeWhere(resolveEmployeeScope(actor, FACE_REVIEW_RULE)) },
      select: { ...ENROLLMENT_SELECT },
    });
    if (!enrollment) {
      throw new NotFoundException({
        message: 'Pendaftaran wajah tidak ditemukan',
        code: 'NOT_FOUND',
      });
    }
    if (enrollment.status !== 'PENDING') {
      throw new ConflictException({
        message: 'Pendaftaran ini sudah ditinjau',
        code: 'ENROLLMENT_NOT_PENDING',
      });
    }
    return enrollment;
  }

  async approve(actor: AuthUser, id: string) {
    const enrollment = await this.findForReview(actor, id);
    const replaced = await this.prisma.$transaction(async (tx) => {
      const active = await tx.faceEnrollment.findMany({
        where: { employeeId: enrollment.employeeId, status: 'ACTIVE' },
        select: { id: true, reviewPhotoKey: true },
      });
      await this.closeEnrollments(
        tx,
        active.map((a) => a.id),
        SUPERSEDED_REASON,
        actor.id,
      );
      const updated = await tx.faceEnrollment.updateMany({
        where: { id, status: 'PENDING' },
        data: {
          status: 'ACTIVE',
          reviewedById: actor.id,
          reviewedAt: new Date(),
          reviewPhotoKey: null,
        },
      });
      if (updated.count === 0) {
        throw new ConflictException({
          message: 'Pendaftaran ini sudah ditinjau',
          code: 'ENROLLMENT_NOT_PENDING',
        });
      }
      await this.syncFaceStatus(tx, enrollment.employeeId);
      return active;
    });
    await this.deletePhotos([enrollment.reviewPhotoKey, ...replaced.map((r) => r.reviewPhotoKey)]);
    await this.gallery.invalidate(enrollment.employee.companyId);
    void this.notifications
      .userOfEmployee(enrollment.employeeId)
      .then((userId) =>
        this.notifications.notify([userId], {
          type: NotificationType.FACE_APPROVED,
          title: 'Pendaftaran wajah disetujui',
          body: 'Wajah Anda sudah aktif dan dapat dipakai untuk absen.',
          url: '/wajah-saya',
        }),
      )
      .catch(() => undefined);
    return { id, status: 'ACTIVE' as const };
  }

  async reject(actor: AuthUser, id: string, reason: string) {
    const enrollment = await this.findForReview(actor, id);
    await this.prisma.$transaction(async (tx) => {
      await this.closeEnrollments(tx, [id], reason, actor.id);
      await this.syncFaceStatus(tx, enrollment.employeeId);
    });
    await this.deletePhotos([enrollment.reviewPhotoKey]);
    await this.gallery.invalidate(enrollment.employee.companyId);
    void this.notifications
      .userOfEmployee(enrollment.employeeId)
      .then((userId) =>
        this.notifications.notify([userId], {
          type: NotificationType.FACE_REJECTED,
          title: 'Pendaftaran wajah ditolak',
          body: `Alasan: ${reason}. Silakan daftar ulang.`,
          url: '/wajah-saya',
        }),
      )
      .catch(() => undefined);
    return { id, status: 'REJECTED' as const };
  }

  /** Reset wajah oleh HR (FR-FACE-07): semua enrollment & template dihapus, consent tetap. */
  async reset(actor: AuthUser, employeeId: string) {
    const employee = await this.targetEmployee(actor, employeeId, FACE_RESET_RULE);
    return this.purge(employee.id, employee.companyId);
  }

  // ------------------------------------------------------------------ helper

  /** Tutup enrollment: status REJECTED dengan alasan, template (embedding) dihapus. */
  private async closeEnrollments(
    tx: TransactionClient,
    ids: string[],
    reason: string,
    reviewerId: string | null,
  ) {
    if (ids.length === 0) return;
    await tx.faceTemplate.deleteMany({ where: { enrollmentId: { in: ids } } });
    await tx.faceEnrollment.updateMany({
      where: { id: { in: ids } },
      data: {
        status: 'REJECTED',
        rejectReason: reason.slice(0, 255),
        reviewPhotoKey: null,
        reviewedById: reviewerId,
        reviewedAt: new Date(),
      },
    });
  }

  /** Status wajah karyawan diturunkan dari enrollment-nya. */
  private async syncFaceStatus(tx: TransactionClient, employeeId: string) {
    const enrollments = await tx.faceEnrollment.findMany({
      where: { employeeId },
      select: { status: true, rejectReason: true },
      orderBy: { createdAt: 'desc' },
    });
    const status: FaceStatus = enrollments.some((e) => e.status === 'ACTIVE')
      ? 'ACTIVE'
      : enrollments.some((e) => e.status === 'PENDING')
        ? 'PENDING'
        : enrollments[0]?.status === 'REJECTED' && enrollments[0].rejectReason !== SUPERSEDED_REASON
          ? 'REJECTED'
          : 'NOT_ENROLLED';
    await tx.employee.update({ where: { id: employeeId }, data: { faceStatus: status } });
  }

  /** Hapus seluruh data wajah karyawan (enrollment, template, foto review). */
  private async purge(
    employeeId: string,
    companyId: string,
    extra?: (tx: TransactionClient) => Promise<void>,
  ) {
    const enrollments = await this.prisma.faceEnrollment.findMany({
      where: { employeeId },
      select: { reviewPhotoKey: true },
    });
    const counts = await this.prisma.$transaction(async (tx) => {
      const templates = await tx.faceTemplate.deleteMany({ where: { employeeId } });
      const deleted = await tx.faceEnrollment.deleteMany({ where: { employeeId } });
      await tx.employee.update({ where: { id: employeeId }, data: { faceStatus: 'NOT_ENROLLED' } });
      await extra?.(tx);
      return { enrollmentsDeleted: deleted.count, templatesDeleted: templates.count };
    });
    await this.deletePhotos(enrollments.map((e) => e.reviewPhotoKey));
    await this.gallery.invalidate(companyId);
    return counts;
  }

  private async deletePhotos(keys: (string | null)[]) {
    await Promise.all(
      keys
        .filter((k): k is string => !!k)
        .map((key) =>
          this.storage
            .delete('attendance', key)
            .catch((error: Error) =>
              this.logger.warn(`Gagal menghapus foto ${key}: ${error.message}`),
            ),
        ),
    );
  }

  /**
   * Hapus seluruh data biometrik karyawan dan cabut persetujuannya (T-10.05/T-10.06):
   * dipakai hak hapus oleh karyawan sendiri dan job retensi karyawan nonaktif.
   */
  async eraseBiometrics(employeeId: string, companyId: string) {
    let consentsRevoked = 0;
    const result = await this.purge(employeeId, companyId, async (tx) => {
      const revoked = await tx.faceConsent.updateMany({
        where: { employeeId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      consentsRevoked = revoked.count;
    });
    return { ...result, consentsRevoked };
  }

  /** Untuk modul lain (nonaktifkan karyawan): hapus foto & segarkan galeri setelah transaksi. */
  async afterEmployeePurged(companyId: string, reviewPhotoKeys: (string | null)[]) {
    await this.deletePhotos(reviewPhotoKeys);
    await this.gallery.invalidate(companyId);
  }
}
