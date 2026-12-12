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
import { ConfigService } from '@nestjs/config';
import { hash, verify } from '@node-rs/argon2';
import {
  type AttendanceMethod,
  type AttendanceStatus,
  type Prisma,
  type TransactionClient,
  uuidv7,
} from '@hris/database';
import {
  ATTENDANCE_FRAME_MAX_BYTES,
  ATTENDANCE_FRAME_MIME_TYPES,
  ATTENDANCE_FRAMES_MAX,
  ATTENDANCE_REJECT_MESSAGE,
  type AttendanceChallengeInput,
  AttendanceFlag,
  type AttendanceRejectReason,
  type CompanySettings,
  cosineSimilarity,
  type FaceAttendanceInput,
  type FallbackAttendanceInput,
  haversineMeters,
  type KioskIdentifyInput,
  type LivenessFrameLabel,
  type ManualAttendanceInput,
  resolveCompanySettings,
  type SetAttendancePinInput,
  travelSpeedKmh,
  zonedTimeToUtc,
} from '@hris/shared';
import { NotificationType } from '@hris/shared';
import type { Redis } from 'ioredis';
import sharp from 'sharp';
import type { AuthUser, ClientInfo } from '../auth/auth.types.js';
import {
  assertEmployeeInScope,
  resolveEmployeeScope,
  type ScopeRule,
} from '../auth/scope/employee-scope.js';
import { dateKey, dateValue } from '../common/dates.js';
import { REDIS } from '../common/redis/redis.module.js';
import { StorageService } from '../common/storage/storage.service.js';
import type { Env } from '../config/env.js';
import type { FaceAnalysis } from '../face/core/pipeline.js';
import { FACE_ENGINE, type FaceEngine } from '../face/engine/face-engine.js';
import { FaceGalleryService } from '../face/face-gallery.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { GeofenceService } from '../scheduling/geofence.service.js';
import { type ShiftInfo, shiftWindow } from '../scheduling/schedule-core.js';
import { ScheduleResolver } from '../scheduling/schedule-resolver.service.js';
import { SHIFT_SELECT } from '../scheduling/shifts.service.js';
import { computeAttendance, type ShiftTimes } from './attendance-core.js';
import { type AttendanceEvent, AttendanceEventsService } from './attendance-events.service.js';
import { ChallengeService } from './challenge.service.js';
import { type AnalyzedFrame, evaluateLiveness, type PassiveAntiSpoof } from './liveness.js';
import { issueQrToken, verifyQrToken } from './qr-token.js';
import { isAllowedImage } from '../common/file-signature.js';
import { MetricsService } from '../metrics/metrics.service.js';

export const PASSIVE_ANTI_SPOOF = Symbol('PASSIVE_ANTI_SPOOF');

export interface UploadedFrame {
  mimetype: string;
  size: number;
  buffer: Buffer;
}

type LogType = 'IN' | 'OUT';

/** Peninjau absensi fallback: HR seluruh perusahaan, atasan untuk timnya. */
export const ATTENDANCE_REVIEW_RULE: ScopeRule = {
  company: ['attendance:read-all', 'employee:manage'],
  team: ['attendance:review'],
};
export const ATTENDANCE_MANUAL_RULE: ScopeRule = { company: ['attendance:manual'] };

const ATTENDANCE_SELECT = {
  id: true,
  employeeId: true,
  workDate: true,
  shiftId: true,
  status: true,
  checkInAt: true,
  checkOutAt: true,
  lateMinutes: true,
  earlyLeaveMinutes: true,
  workMinutes: true,
  overtimeMinutes: true,
  source: true,
  isRemote: true,
  note: true,
  shift: { select: SHIFT_SELECT },
} satisfies Prisma.AttendanceSelect;
type AttendanceRecord = Prisma.AttendanceGetPayload<{ select: typeof ATTENDANCE_SELECT }>;

/** Batas pencarian sesi terbuka (check-in tanpa check-out) untuk check-out. */
const OPEN_SESSION_MAX_HOURS = 26;
/** Jendela pembanding perpindahan tidak wajar. */
const TRAVEL_LOOKBACK_HOURS = 12;
const TRAVEL_MIN_DISTANCE_M = 1000;

interface LocationInput {
  latitude?: number;
  longitude?: number;
  accuracy?: number;
  isMocked?: boolean;
}

interface Decision {
  workDate: string;
  timeZone: string;
  /** Shift yang dipakai untuk menghitung status. */
  shift: ShiftInfo | null;
  /** Attendance target (OUT: sesi terbuka). */
  attendance: AttendanceRecord | null;
  flags: string[];
  remoteAllowed: boolean;
}

interface LocationCheck {
  reason: AttendanceRejectReason | null;
  flags: string[];
  distanceM: number | null;
  workLocationId: string | null;
}

interface RecordInput {
  ctx: EmployeeContext;
  type: LogType;
  method: AttendanceMethod;
  now: Date;
  decision: Decision;
  result: 'ACCEPTED' | 'PENDING_REVIEW';
  location: LocationInput | null;
  locationCheck: LocationCheck | null;
  faceScore?: number | null;
  livenessScore?: number | null;
  photo?: Buffer | null;
  flags: string[];
  deviceId: string | null;
  client: ClientInfo;
  idempotencyKey: string;
  kioskUserId?: string | null;
  workLocationId?: string | null;
  note?: string | null;
}

interface RejectInput {
  companyId: string;
  employeeId: string | null;
  employeeName: string | null;
  type: LogType;
  method: AttendanceMethod;
  reason: AttendanceRejectReason;
  now: Date;
  workDate?: string | null;
  location?: LocationInput | null;
  distanceM?: number | null;
  faceScore?: number | null;
  livenessScore?: number | null;
  photo?: Buffer | null;
  flags?: string[];
  deviceId?: string | null;
  client: ClientInfo;
  idempotencyKey: string;
  kioskUserId?: string | null;
  workLocationId?: string | null;
  details?: string[];
}

type EmployeeContext = Awaited<ReturnType<AttendanceService['context']>>;
export type PreparedTimes = Awaited<ReturnType<AttendanceService['prepareTimes']>>;

const round3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * Orkestrasi absen (T-06.05): nonce → lokasi → jadwal → liveness/anti-spoof → wajah →
 * simpan (transaksi + idempotency key). Setiap percobaan, termasuk yang ditolak, dicatat di
 * `attendance_logs` beserta alasannya (T-06.07).
 */
@Injectable()
export class AttendanceService {
  private readonly logger = new Logger(AttendanceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly geofence: GeofenceService,
    private readonly resolver: ScheduleResolver,
    private readonly challenges: ChallengeService,
    private readonly gallery: FaceGalleryService,
    private readonly events: AttendanceEventsService,
    private readonly config: ConfigService<Env, true>,
    @Inject(FACE_ENGINE) private readonly engine: FaceEngine,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(PASSIVE_ANTI_SPOOF) private readonly antiSpoof: PassiveAntiSpoof,
    private readonly notifications: NotificationsService,
    private readonly metrics: MetricsService,
  ) {}

  // ------------------------------------------------------------------ konteks

  async context(employeeId: string) {
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId },
      select: {
        id: true,
        companyId: true,
        fullName: true,
        employeeNo: true,
        faceStatus: true,
        allowRemote: true,
        attendancePinHash: true,
        company: { select: { settings: true, timezone: true } },
        workLocation: {
          select: {
            id: true,
            name: true,
            latitude: true,
            longitude: true,
            radiusM: true,
            polygon: true,
            timezone: true,
            isActive: true,
          },
        },
      },
    });
    if (!employee) {
      throw new NotFoundException({
        message: 'Karyawan tidak ditemukan',
        code: 'EMPLOYEE_NOT_FOUND',
      });
    }
    return { ...employee, settings: resolveCompanySettings(employee.company.settings) };
  }

  private selfId(actor: AuthUser): string {
    if (!actor.employeeId) {
      throw new BadRequestException({
        message: 'Akun ini tidak terhubung dengan data karyawan',
        code: 'EMPLOYEE_REQUIRED',
      });
    }
    return actor.employeeId;
  }

  private timeZoneOf(ctx: EmployeeContext) {
    return ctx.workLocation?.timezone ?? ctx.company.timezone;
  }

  private openSession(employeeId: string, now: Date) {
    return this.prisma.attendance.findFirst({
      where: {
        employeeId,
        checkInAt: { not: null, gte: new Date(now.getTime() - OPEN_SESSION_MAX_HOURS * 3_600_000) },
        checkOutAt: null,
      },
      orderBy: { checkInAt: 'desc' },
      select: ATTENDANCE_SELECT,
    });
  }

  private pendingLog(employeeId: string, type: LogType, workDate?: string) {
    return this.prisma.attendanceLog.findFirst({
      where: {
        employeeId,
        type,
        result: 'PENDING_REVIEW',
        ...(workDate
          ? { workDate: dateValue(workDate) }
          : { occurredAt: { gte: new Date(Date.now() - OPEN_SESSION_MAX_HOURS * 3_600_000) } }),
      },
      orderBy: { occurredAt: 'desc' },
      select: { id: true, workDate: true },
    });
  }

  // ------------------------------------------------------------------ status hari ini

  /** Data halaman absen (T-06.13): aksi berikutnya, jadwal, lokasi kerja, metode aktif. */
  async today(actor: AuthUser) {
    const ctx = await this.context(this.selfId(actor));
    const now = new Date();
    const [resolution, open] = await Promise.all([
      this.resolver.resolve(ctx.id, now),
      this.openSession(ctx.id, now),
    ]);
    const attendance =
      open ??
      (await this.prisma.attendance.findUnique({
        where: {
          employeeId_workDate: { employeeId: ctx.id, workDate: dateValue(resolution.workDate) },
        },
        select: ATTENDANCE_SELECT,
      }));
    const pending = await this.prisma.attendanceLog.findMany({
      where: { employeeId: ctx.id, result: 'PENDING_REVIEW' },
      orderBy: { occurredAt: 'desc' },
      take: 5,
      select: { id: true, type: true, method: true, occurredAt: true, workDate: true },
    });
    const pendingIn = pending.some(
      (p) => p.type === 'IN' && p.workDate && dateKey(p.workDate) === resolution.workDate,
    );
    const nextAction = attendance?.checkInAt
      ? attendance.checkOutAt
        ? 'DONE'
        : 'OUT'
      : pendingIn
        ? 'OUT'
        : 'IN';
    const { attendance: att, auth } = ctx.settings;
    const device = actor.deviceId
      ? await this.prisma.device.findUnique({
          where: { id: actor.deviceId },
          select: { isTrusted: true },
        })
      : null;
    return {
      now: now.toISOString(),
      employee: { id: ctx.id, fullName: ctx.fullName, employeeNo: ctx.employeeNo },
      schedule: resolution,
      attendance: attendance ? this.attendanceDto(attendance) : null,
      nextAction,
      pending,
      workLocation: ctx.workLocation
        ? {
            id: ctx.workLocation.id,
            name: ctx.workLocation.name,
            latitude: Number(ctx.workLocation.latitude),
            longitude: Number(ctx.workLocation.longitude),
            radiusM: ctx.workLocation.radiusM,
            polygon: ctx.workLocation.polygon,
          }
        : null,
      face: {
        status: ctx.faceStatus,
        engine: this.engine.status(),
      },
      pinSet: !!ctx.attendancePinHash,
      methods: att.methods,
      rules: {
        maxAccuracyM: ctx.settings.geo.maxAccuracyM,
        livenessMinScore: ctx.settings.face.livenessMinScore,
        challengeSteps: att.challengeSteps,
      },
      device: {
        bindingEnabled: auth.deviceBindingEnabled,
        trusted: !auth.deviceBindingEnabled || !!device?.isTrusted,
      },
    };
  }

  // ------------------------------------------------------------------ tantangan (T-06.01)

  async challenge(actor: AuthUser, input: AttendanceChallengeInput) {
    const ctx = await this.context(this.selfId(actor));
    const { challengeSteps, challengeTtlSec } = ctx.settings.attendance;
    return this.challenges.issue(actor.id, input.purpose === 'KIOSK' ? 'KIOSK' : 'ATTENDANCE', {
      steps: challengeSteps,
      ttlSec: challengeTtlSec,
    });
  }

  // ------------------------------------------------------------------ absen wajah

  async checkFace(
    actor: AuthUser,
    type: LogType,
    files: UploadedFrame[],
    input: FaceAttendanceInput,
    client: ClientInfo,
  ) {
    const replayed = await this.replay(input.idempotencyKey, { employeeId: actor.employeeId });
    if (replayed) return replayed;
    const ctx = await this.context(this.selfId(actor));
    const now = new Date();
    const base = this.rejectBase(
      ctx,
      type,
      'FACE',
      now,
      input.idempotencyKey,
      client,
      actor.deviceId,
    );

    if (!ctx.settings.attendance.methods.face)
      return this.reject({ ...base, reason: 'METHOD_DISABLED' });
    this.validateFrames(files, input.frameLabels);
    const deviceReason = await this.deviceReason(ctx, actor.deviceId);
    if (deviceReason) return this.reject({ ...base, reason: deviceReason, location: input });

    const actions = await this.challenges.consume(input.nonce, actor.id, 'ATTENDANCE');
    if (!actions) return this.reject({ ...base, reason: 'CHALLENGE_INVALID', location: input });

    const decision = await this.decide(ctx, type, now, { allowPendingIn: false });
    if ('reason' in decision) {
      return this.reject({
        ...base,
        reason: decision.reason,
        workDate: decision.workDate,
        location: input,
      });
    }
    const locationCheck = this.checkLocation(ctx, input, decision.remoteAllowed, {
      required: true,
    });
    if (locationCheck.reason) {
      return this.reject({
        ...base,
        reason: locationCheck.reason,
        workDate: decision.workDate,
        location: input,
        distanceM: locationCheck.distanceM,
      });
    }

    if (ctx.faceStatus !== 'ACTIVE') {
      return this.reject({
        ...base,
        reason: 'FACE_NOT_ENROLLED',
        workDate: decision.workDate,
        location: input,
      });
    }
    const verified = await this.verifyLiveFace(
      files,
      input.frameLabels,
      actions,
      input.clientLiveness,
      ctx.settings,
    );
    const photo = await this.evidencePhoto(files[0]!.buffer);
    const rejectFace = (reason: AttendanceRejectReason, extra: Partial<RejectInput> = {}) =>
      this.reject({
        ...base,
        reason,
        workDate: decision.workDate,
        location: input,
        distanceM: locationCheck.distanceM,
        photo,
        ...extra,
      });
    if (verified.failure) {
      return rejectFace(verified.failure, {
        livenessScore: verified.livenessScore,
        details: verified.details,
      });
    }

    // Verifikasi 1:1 (T-06.04): kemiripan terbaik terhadap template aktif karyawan.
    const faceScore = await this.matchEmployee(ctx.companyId, ctx.id, verified.embedding!);
    if (faceScore === null || faceScore < ctx.settings.face.verifyThreshold) {
      return rejectFace(faceScore === null ? 'FACE_NOT_ENROLLED' : 'FACE_MISMATCH', {
        faceScore: faceScore === null ? null : round3(faceScore),
        livenessScore: verified.livenessScore,
      });
    }

    const anomalies = await this.anomalyFlags(ctx, input, now);
    const flags = [...decision.flags, ...locationCheck.flags, ...anomalies];
    // Lokasi palsu / perpindahan tidak wajar: wajah valid, tetapi perlu ditinjau.
    const suspicious = anomalies.some(
      (f) => f === AttendanceFlag.MOCK_LOCATION || f === AttendanceFlag.IMPOSSIBLE_TRAVEL,
    );
    return this.record({
      ctx,
      type,
      method: 'FACE',
      now,
      decision,
      result: suspicious ? 'PENDING_REVIEW' : 'ACCEPTED',
      location: input,
      locationCheck,
      faceScore: round3(faceScore),
      livenessScore: verified.livenessScore,
      photo,
      flags,
      deviceId: actor.deviceId,
      client,
      idempotencyKey: input.idempotencyKey,
    });
  }

  private validateFrames(files: UploadedFrame[], labels: LivenessFrameLabel[]) {
    const details: string[] = [];
    if (files.length === 0 || files.length > ATTENDANCE_FRAMES_MAX) {
      details.push(`frames: kirim 1–${ATTENDANCE_FRAMES_MAX} frame`);
    } else if (files.length !== labels.length) {
      details.push('frameLabels: jumlah label harus sama dengan jumlah frame');
    }
    files.forEach((file, i) => {
      if (
        !(ATTENDANCE_FRAME_MIME_TYPES as readonly string[]).includes(file.mimetype) ||
        !isAllowedImage(file.buffer, ATTENDANCE_FRAME_MIME_TYPES)
      ) {
        details.push(`frames.${i}: format harus JPEG, PNG, atau WebP`);
      } else if (file.size > ATTENDANCE_FRAME_MAX_BYTES) {
        details.push(`frames.${i}: ukuran maksimal 2 MB`);
      }
    });
    if (details.length) {
      throw new BadRequestException({
        message: 'Data frame tidak valid',
        code: 'VALIDATION_ERROR',
        details,
      });
    }
  }

  private async analyze(image: Buffer, ignoreQuality: boolean): Promise<FaceAnalysis> {
    try {
      return await this.engine.analyze(image, { ignoreQuality });
    } catch (error) {
      this.logger.error(`Analisis wajah gagal: ${(error as Error).message}`);
      throw new ServiceUnavailableException({
        message: 'Pengenalan wajah gagal diproses. Coba lagi.',
        code: 'FACE_ENGINE_ERROR',
      });
    }
  }

  /** Analisis frame + liveness/anti-spoof (T-06.02, T-06.03). */
  private async verifyLiveFace(
    files: UploadedFrame[],
    labels: LivenessFrameLabel[],
    actions: Parameters<typeof evaluateLiveness>[0]['actions'],
    clientScore: number | undefined,
    settings: CompanySettings,
  ): Promise<{
    failure: AttendanceRejectReason | null;
    embedding: Float32Array | null;
    livenessScore: number | null;
    details: string[];
  }> {
    if (this.engine.status() !== 'ready') {
      return {
        failure: 'FACE_ENGINE_UNAVAILABLE',
        embedding: null,
        livenessScore: null,
        details: [],
      };
    }
    const analyses = await Promise.all(files.map((f, i) => this.analyze(f.buffer, i > 0)));
    const frames: AnalyzedFrame[] = analyses.map((analysis, i) => ({
      label: labels[i]!,
      analysis,
    }));
    const passive = await this.antiSpoof.score(files[0]!.buffer).catch(() => null);
    const result = evaluateLiveness({
      frames,
      actions,
      clientScore,
      passiveScores: [passive],
      consistencyThreshold: settings.face.verifyThreshold,
    });
    if (!result.passed) {
      return {
        failure: result.failure,
        embedding: null,
        livenessScore: null,
        details: result.details,
      };
    }
    if (result.score < settings.face.livenessMinScore) {
      return {
        failure: 'LIVENESS_FAILED',
        embedding: null,
        livenessScore: result.score,
        details: [...result.details, `skor ${result.score} < ${settings.face.livenessMinScore}`],
      };
    }
    return {
      failure: null,
      embedding: result.embedding,
      livenessScore: result.score,
      details: result.details,
    };
  }

  private async matchEmployee(companyId: string, employeeId: string, probe: Float32Array) {
    let best: number | null = null;
    for (const entry of await this.gallery.entries(companyId)) {
      if (entry.employeeId !== employeeId || entry.status !== 'ACTIVE') continue;
      if (entry.embedding.length !== probe.length) continue;
      const similarity = cosineSimilarity(probe, entry.embedding);
      if (best === null || similarity > best) best = similarity;
    }
    return best;
  }

  // ------------------------------------------------------------------ keputusan jadwal & lokasi

  private async decide(
    ctx: EmployeeContext,
    type: LogType,
    now: Date,
    options: { allowPendingIn: boolean },
  ): Promise<Decision | { reason: AttendanceRejectReason; workDate: string | null }> {
    const resolution = await this.resolver.resolve(ctx.id, now);
    const timeZone = resolution.timeZone;
    const flags: string[] = [];
    if (resolution.holiday) flags.push(AttendanceFlag.HOLIDAY);
    else if (resolution.isRestDay)
      flags.push(resolution.hasAssignment ? AttendanceFlag.REST_DAY : AttendanceFlag.NO_SCHEDULE);
    const base = { timeZone, flags, remoteAllowed: resolution.remote.allowed };

    if (type === 'IN') {
      const workDate = resolution.workDate;
      const existing = await this.prisma.attendance.findUnique({
        where: { employeeId_workDate: { employeeId: ctx.id, workDate: dateValue(workDate) } },
        select: ATTENDANCE_SELECT,
      });
      if (existing?.checkInAt) return { reason: 'ALREADY_CHECKED_IN', workDate };
      if (await this.pendingLog(ctx.id, 'IN', workDate))
        return { reason: 'ALREADY_CHECKED_IN', workDate };
      if (resolution.phase === 'BEFORE_WINDOW') return { reason: 'TOO_EARLY', workDate };
      return { ...base, workDate, shift: resolution.shift, attendance: existing };
    }

    const open = await this.openSession(ctx.id, now);
    if (open) {
      if (await this.pendingLog(ctx.id, 'OUT', dateKey(open.workDate))) {
        return { reason: 'ALREADY_CHECKED_OUT', workDate: dateKey(open.workDate) };
      }
      return { ...base, workDate: dateKey(open.workDate), shift: open.shift, attendance: open };
    }
    const pendingIn = await this.pendingLog(ctx.id, 'IN');
    if (pendingIn?.workDate) {
      const workDate = dateKey(pendingIn.workDate);
      if (!options.allowPendingIn) return { reason: 'NOT_CHECKED_IN', workDate };
      if (await this.pendingLog(ctx.id, 'OUT', workDate))
        return { reason: 'ALREADY_CHECKED_OUT', workDate };
      return {
        ...base,
        workDate,
        shift: resolution.workDate === workDate ? resolution.shift : null,
        attendance: null,
      };
    }
    const today = await this.prisma.attendance.findUnique({
      where: {
        employeeId_workDate: { employeeId: ctx.id, workDate: dateValue(resolution.workDate) },
      },
      select: { checkOutAt: true },
    });
    return {
      reason: today?.checkOutAt ? 'ALREADY_CHECKED_OUT' : 'NOT_CHECKED_IN',
      workDate: resolution.workDate,
    };
  }

  private checkLocation(
    ctx: EmployeeContext,
    input: LocationInput,
    remoteAllowed: boolean,
    options: { required: boolean },
  ): LocationCheck {
    const hasPoint = input.latitude !== undefined && input.longitude !== undefined;
    const location = ctx.workLocation?.isActive ? ctx.workLocation : null;
    const distanceTo = () =>
      location && hasPoint
        ? Math.round(
            haversineMeters(
              { latitude: input.latitude!, longitude: input.longitude! },
              { latitude: Number(location.latitude), longitude: Number(location.longitude) },
            ),
          )
        : null;

    if (remoteAllowed) {
      return {
        reason: null,
        flags: [AttendanceFlag.REMOTE],
        distanceM: distanceTo(),
        workLocationId: location?.id ?? null,
      };
    }
    if (!options.required) {
      return {
        reason: null,
        flags: [],
        distanceM: distanceTo(),
        workLocationId: location?.id ?? null,
      };
    }
    if (!location)
      return { reason: 'NO_WORK_LOCATION', flags: [], distanceM: null, workLocationId: null };
    if (!hasPoint)
      return { reason: 'NO_LOCATION', flags: [], distanceM: null, workLocationId: location.id };
    const decision = this.geofence.evaluate(
      location,
      { latitude: input.latitude!, longitude: input.longitude!, accuracy: input.accuracy ?? null },
      ctx.settings,
      { requireAccuracy: true },
    );
    const reason: AttendanceRejectReason | null = decision.reason === 'OK' ? null : decision.reason;
    return {
      reason,
      flags: [],
      distanceM: Math.round(decision.distanceM),
      workLocationId: location.id,
    };
  }

  /** Deteksi anomali lokasi (T-06.09). */
  private async anomalyFlags(
    ctx: EmployeeContext,
    input: LocationInput,
    now: Date,
  ): Promise<string[]> {
    const flags: string[] = [];
    if (input.isMocked) flags.push(AttendanceFlag.MOCK_LOCATION);
    if (input.accuracy !== undefined && input.accuracy > ctx.settings.geo.maxAccuracyM / 2) {
      flags.push(AttendanceFlag.LOW_ACCURACY);
    }
    if (input.latitude === undefined || input.longitude === undefined) return flags;
    const previous = await this.prisma.attendanceLog.findFirst({
      where: {
        employeeId: ctx.id,
        latitude: { not: null },
        occurredAt: { gte: new Date(now.getTime() - TRAVEL_LOOKBACK_HOURS * 3_600_000) },
      },
      orderBy: { occurredAt: 'desc' },
      select: { latitude: true, longitude: true, occurredAt: true },
    });
    if (previous?.latitude && previous.longitude) {
      const distance = haversineMeters(
        { latitude: input.latitude, longitude: input.longitude },
        { latitude: Number(previous.latitude), longitude: Number(previous.longitude) },
      );
      const speed = travelSpeedKmh(distance, now.getTime() - previous.occurredAt.getTime());
      if (distance > TRAVEL_MIN_DISTANCE_M && speed > ctx.settings.attendance.maxTravelSpeedKmh) {
        flags.push(AttendanceFlag.IMPOSSIBLE_TRAVEL);
      }
    }
    return flags;
  }

  private async deviceReason(
    ctx: EmployeeContext,
    deviceId: string | null,
  ): Promise<AttendanceRejectReason | null> {
    if (!ctx.settings.auth.deviceBindingEnabled) return null;
    if (!deviceId) return 'DEVICE_NOT_TRUSTED';
    const device = await this.prisma.device.findFirst({
      where: { id: deviceId, employeeId: ctx.id },
      select: { isTrusted: true },
    });
    return device?.isTrusted ? null : 'DEVICE_NOT_TRUSTED';
  }

  // ------------------------------------------------------------------ simpan

  private shiftTimes(
    workDate: string,
    shift: ShiftInfo | null,
    timeZone: string,
  ): ShiftTimes | null {
    if (!shift) return null;
    const window = shiftWindow(workDate, shift, timeZone);
    return {
      scheduledStart: window.start,
      lateAfter: window.lateAfter,
      scheduledEnd: window.end,
      breakMinutes: shift.breakMinutes,
    };
  }

  /** Terapkan absen yang diterima ke tabel `attendances`. */
  private async apply(
    tx: TransactionClient,
    input: {
      employeeId: string;
      type: LogType;
      at: Date;
      workDate: string;
      timeZone: string;
      shift: ShiftInfo | null;
      method: AttendanceMethod;
      isRemote: boolean;
    },
  ) {
    const key = {
      employeeId_workDate: { employeeId: input.employeeId, workDate: dateValue(input.workDate) },
    };
    if (input.type === 'IN') {
      const computed = computeAttendance(
        { checkInAt: input.at, checkOutAt: null },
        this.shiftTimes(input.workDate, input.shift, input.timeZone),
      );
      const data = {
        shiftId: input.shift?.id ?? null,
        status: computed.status,
        checkInAt: input.at,
        checkOutAt: null,
        lateMinutes: computed.lateMinutes,
        earlyLeaveMinutes: 0,
        workMinutes: 0,
        overtimeMinutes: 0,
        source: input.method,
        isRemote: input.isRemote,
      };
      return tx.attendance.upsert({
        where: key,
        create: { employeeId: input.employeeId, workDate: dateValue(input.workDate), ...data },
        update: data,
        select: ATTENDANCE_SELECT,
      });
    }
    const existing = await tx.attendance.findUnique({ where: key, select: ATTENDANCE_SELECT });
    if (!existing?.checkInAt) {
      throw new ConflictException({
        message: 'Belum ada check-in pada tanggal kerja ini',
        code: 'CHECK_IN_REQUIRED',
      });
    }
    if (existing.checkOutAt) {
      throw new ConflictException({
        message: 'Sudah check-out pada tanggal kerja ini',
        code: 'ALREADY_CHECKED_OUT',
      });
    }
    const computed = computeAttendance(
      { checkInAt: existing.checkInAt, checkOutAt: input.at },
      this.shiftTimes(input.workDate, existing.shift, input.timeZone),
    );
    return tx.attendance.update({
      where: key,
      data: {
        checkOutAt: input.at,
        status: computed.status,
        lateMinutes: computed.lateMinutes,
        earlyLeaveMinutes: computed.earlyLeaveMinutes,
        workMinutes: computed.workMinutes,
        overtimeMinutes: computed.overtimeMinutes,
      },
      select: ATTENDANCE_SELECT,
    });
  }

  private async record(input: RecordInput) {
    const { ctx, decision } = input;
    const logId = uuidv7();
    const photoKey = input.photo
      ? await this.storePhoto(ctx.companyId, decision.workDate, logId, input.photo)
      : null;
    try {
      const { attendance, log } = await this.prisma.$transaction(async (tx) => {
        const attendance =
          input.result === 'ACCEPTED'
            ? await this.apply(tx, {
                employeeId: ctx.id,
                type: input.type,
                at: input.now,
                workDate: decision.workDate,
                timeZone: decision.timeZone,
                shift: decision.shift,
                method: input.method,
                isRemote: input.flags.includes(AttendanceFlag.REMOTE),
              })
            : null;
        const log = await tx.attendanceLog.create({
          data: {
            id: logId,
            attendanceId: attendance?.id ?? null,
            employeeId: ctx.id,
            type: input.type,
            method: input.method,
            occurredAt: input.now,
            workDate: dateValue(decision.workDate),
            workLocationId: input.workLocationId ?? input.locationCheck?.workLocationId ?? null,
            kioskUserId: input.kioskUserId ?? null,
            latitude: input.location?.latitude ?? null,
            longitude: input.location?.longitude ?? null,
            accuracyM: input.location?.accuracy ?? null,
            distanceM: input.locationCheck?.distanceM ?? null,
            faceScore: input.faceScore ?? null,
            livenessScore: input.livenessScore ?? null,
            photoKey,
            deviceId: input.deviceId,
            ip: input.client.ip,
            userAgent: input.client.userAgent,
            idempotencyKey: input.idempotencyKey,
            result: input.result,
            flags: [...new Set(input.flags)],
            note: input.note ?? null,
          },
          select: { id: true, occurredAt: true },
        });
        return { attendance, log };
      });
      this.metrics.observeAttendance({
        type: input.type,
        method: input.method,
        result: input.result,
        faceScore: input.faceScore,
        livenessScore: input.livenessScore,
      });
      void this.publish({
        companyId: ctx.companyId,
        employeeId: ctx.id,
        employeeName: ctx.fullName,
        logId: log.id,
        type: input.type,
        method: input.method,
        result: input.result,
        status: attendance?.status ?? null,
        rejectReason: null,
        occurredAt: log.occurredAt.toISOString(),
      });
      return {
        logId: log.id,
        type: input.type,
        method: input.method,
        result: input.result,
        occurredAt: log.occurredAt.toISOString(),
        workDate: decision.workDate,
        flags: [...new Set(input.flags)],
        faceScore: input.faceScore ?? null,
        livenessScore: input.livenessScore ?? null,
        attendance: attendance ? this.attendanceDto(attendance) : null,
        message: this.successMessage(input.type, input.result, attendance),
      };
    } catch (error) {
      if (photoKey) await this.storage.delete('attendance', photoKey).catch(() => undefined);
      if (this.isUniqueViolation(error)) {
        const replayed = await this.replay(input.idempotencyKey, { employeeId: ctx.id });
        if (replayed) return replayed;
        throw new ConflictException({
          message: 'Absen sedang diproses. Coba lagi.',
          code: 'ATTENDANCE_CONFLICT',
        });
      }
      throw error;
    }
  }

  private successMessage(type: LogType, result: string, attendance: AttendanceRecord | null) {
    if (result === 'PENDING_REVIEW') return 'Absen terkirim dan menunggu review atasan/HR.';
    if (type === 'IN') {
      return attendance && attendance.lateMinutes > 0
        ? `Check-in berhasil. Anda terlambat ${attendance.lateMinutes} menit.`
        : 'Check-in berhasil. Selamat bekerja!';
    }
    return attendance && attendance.earlyLeaveMinutes > 0
      ? `Check-out berhasil (pulang ${attendance.earlyLeaveMinutes} menit lebih awal).`
      : 'Check-out berhasil. Terima kasih!';
  }

  private isUniqueViolation(error: unknown) {
    return (
      typeof error === 'object' && error !== null && (error as { code?: string }).code === 'P2002'
    );
  }

  attendanceDto(a: AttendanceRecord) {
    return {
      id: a.id,
      workDate: dateKey(a.workDate),
      status: a.status,
      checkInAt: a.checkInAt?.toISOString() ?? null,
      checkOutAt: a.checkOutAt?.toISOString() ?? null,
      lateMinutes: a.lateMinutes,
      earlyLeaveMinutes: a.earlyLeaveMinutes,
      workMinutes: a.workMinutes,
      overtimeMinutes: a.overtimeMinutes,
      source: a.source,
      isRemote: a.isRemote,
      note: a.note,
      shift: a.shift
        ? {
            id: a.shift.id,
            code: a.shift.code,
            name: a.shift.name,
            startMinute: a.shift.startMinute,
            endMinute: a.shift.endMinute,
          }
        : null,
    };
  }

  /** Foto bukti: WebP ≤ 480 px (T-06.08). */
  private async evidencePhoto(image: Buffer): Promise<Buffer | null> {
    try {
      return await sharp(image, { failOn: 'error', limitInputPixels: 40_000_000 })
        .rotate()
        .resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 70 })
        .toBuffer();
    } catch {
      return null;
    }
  }

  private async storePhoto(companyId: string, workDate: string, logId: string, photo: Buffer) {
    const key = `attendance/${companyId}/${workDate.slice(0, 7)}/${logId}.webp`;
    try {
      await this.storage.put('attendance', key, photo, 'image/webp');
      return key;
    } catch (error) {
      // Foto bukti gagal disimpan tidak boleh menggagalkan absen.
      this.logger.error(`Foto absen gagal disimpan: ${(error as Error).message}`);
      return null;
    }
  }

  private rejectBase(
    ctx: EmployeeContext,
    type: LogType,
    method: AttendanceMethod,
    now: Date,
    idempotencyKey: string,
    client: ClientInfo,
    deviceId: string | null,
  ) {
    return {
      companyId: ctx.companyId,
      employeeId: ctx.id,
      employeeName: ctx.fullName,
      type,
      method,
      now,
      idempotencyKey,
      client,
      deviceId,
    };
  }

  /** Catat percobaan yang ditolak lalu lempar 422 dengan kode alasan. */
  private async reject(input: RejectInput): Promise<never> {
    const logId = uuidv7();
    const photoKey = input.photo
      ? await this.storePhoto(
          input.companyId,
          input.workDate ?? input.now.toISOString().slice(0, 10),
          logId,
          input.photo,
        )
      : null;
    try {
      const log = await this.prisma.attendanceLog.create({
        data: {
          id: logId,
          employeeId: input.employeeId,
          type: input.type,
          method: input.method,
          occurredAt: input.now,
          workDate: input.workDate ? dateValue(input.workDate) : null,
          workLocationId: input.workLocationId ?? null,
          kioskUserId: input.kioskUserId ?? null,
          latitude: input.location?.latitude ?? null,
          longitude: input.location?.longitude ?? null,
          accuracyM: input.location?.accuracy ?? null,
          distanceM: input.distanceM ?? null,
          faceScore: input.faceScore ?? null,
          livenessScore: input.livenessScore ?? null,
          photoKey,
          deviceId: input.deviceId ?? null,
          ip: input.client.ip,
          userAgent: input.client.userAgent,
          idempotencyKey: input.idempotencyKey,
          result: 'REJECTED',
          rejectReason: input.reason,
          flags: input.flags ?? [],
          note: input.details?.join('; ').slice(0, 500) ?? null,
        },
        select: { id: true, occurredAt: true },
      });
      this.metrics.observeAttendance({
        type: input.type,
        method: input.method,
        result: 'REJECTED',
        reason: input.reason,
        faceScore: input.faceScore,
        livenessScore: input.livenessScore,
      });
      void this.publish({
        companyId: input.companyId,
        employeeId: input.employeeId,
        employeeName: input.employeeName,
        logId: log.id,
        type: input.type,
        method: input.method,
        result: 'REJECTED',
        status: null,
        rejectReason: input.reason,
        occurredAt: log.occurredAt.toISOString(),
      });
    } catch (error) {
      if (photoKey) await this.storage.delete('attendance', photoKey).catch(() => undefined);
      if (!this.isUniqueViolation(error)) throw error;
    }
    throw this.rejection(input.reason);
  }

  private rejection(reason: AttendanceRejectReason) {
    return new UnprocessableEntityException({
      message: ATTENDANCE_REJECT_MESSAGE[reason],
      code: reason,
    });
  }

  /** Request ulang dengan idempotency key yang sama → hasil yang sama, tanpa absen ganda. */
  private async replay(key: string, owner: { employeeId?: string | null; kioskUserId?: string }) {
    const log = await this.prisma.attendanceLog.findUnique({
      where: { idempotencyKey: key },
      select: {
        id: true,
        employeeId: true,
        kioskUserId: true,
        type: true,
        method: true,
        result: true,
        rejectReason: true,
        occurredAt: true,
        workDate: true,
        flags: true,
        faceScore: true,
        livenessScore: true,
        attendance: { select: ATTENDANCE_SELECT },
        employee: { select: { id: true, fullName: true, employeeNo: true } },
      },
    });
    if (!log) return null;
    const mine = owner.kioskUserId
      ? log.kioskUserId === owner.kioskUserId
      : log.employeeId === owner.employeeId;
    if (!mine) {
      throw new ConflictException({
        message: 'Kunci idempotensi sudah dipakai',
        code: 'IDEMPOTENCY_KEY_REUSED',
      });
    }
    if (log.result === 'REJECTED') throw this.rejection(log.rejectReason as AttendanceRejectReason);
    return {
      logId: log.id,
      type: log.type,
      method: log.method,
      result: log.result,
      occurredAt: log.occurredAt.toISOString(),
      workDate: log.workDate ? dateKey(log.workDate) : null,
      flags: log.flags,
      faceScore: log.faceScore,
      livenessScore: log.livenessScore,
      attendance: log.attendance ? this.attendanceDto(log.attendance) : null,
      employee: log.employee,
      message: this.successMessage(log.type, log.result, log.attendance),
      replayed: true,
    };
  }

  private async publish(event: AttendanceEvent) {
    await this.events.publish(event);
    if (event.result === 'PENDING_REVIEW' && event.employeeId) {
      void this.notifyReviewers(event).catch(() => undefined);
    }
  }

  /** Absen menunggu review → atasan langsung + HR (izin review & lihat semua) (T-08.03). */
  private async notifyReviewers(event: AttendanceEvent) {
    const employeeId = event.employeeId!;
    const [employee, hr, own] = await Promise.all([
      this.prisma.employee.findFirst({
        where: { id: employeeId },
        select: {
          manager: {
            select: {
              user: {
                select: {
                  id: true,
                  role: {
                    select: {
                      permissions: {
                        where: { permission: { key: 'attendance:review' } },
                        select: { permissionId: true },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      }),
      this.prisma.user.findMany({
        where: {
          isActive: true,
          employee: { companyId: event.companyId },
          AND: [
            { role: { permissions: { some: { permission: { key: 'attendance:review' } } } } },
            { role: { permissions: { some: { permission: { key: 'attendance:read-all' } } } } },
          ],
        },
        select: { id: true },
      }),
      this.notifications.userOfEmployee(employeeId),
    ]);
    const manager = employee?.manager?.user;
    const recipients = [
      ...(manager?.role.permissions.length ? [manager.id] : []),
      ...hr.map((u) => u.id),
    ].filter((id) => id !== own);
    await this.notifications.notify(recipients, {
      type: NotificationType.ATTENDANCE_REVIEW_REQUESTED,
      title: 'Absen menunggu tinjauan',
      body: `${event.employeeName ?? 'Karyawan'} absen ${event.type === 'IN' ? 'masuk' : 'pulang'} lewat ${event.method} dan perlu ditinjau.`,
      url: '/tim/absensi',
      data: { logId: event.logId, employeeId },
    });
  }

  private notifyReviewResult(
    employeeId: string,
    type: 'IN' | 'OUT',
    approved: boolean,
    note?: string,
  ) {
    void this.notifications
      .userOfEmployee(employeeId)
      .then((userId) =>
        this.notifications.notify([userId], {
          type: approved
            ? NotificationType.ATTENDANCE_APPROVED
            : NotificationType.ATTENDANCE_REJECTED,
          title: approved ? 'Absen Anda disetujui' : 'Absen Anda ditolak',
          body: approved
            ? `Absen ${type === 'IN' ? 'masuk' : 'pulang'} Anda telah disetujui peninjau.`
            : `Absen ${type === 'IN' ? 'masuk' : 'pulang'} Anda ditolak.${note ? ` Alasan: ${note}` : ''} Ajukan koreksi bila perlu.`,
          url: '/absensi',
        }),
      )
      .catch(() => undefined);
  }

  // ------------------------------------------------------------------ fallback PIN / QR (T-06.10)

  async fallback(
    actor: AuthUser,
    file: UploadedFrame | undefined,
    input: FallbackAttendanceInput,
    client: ClientInfo,
  ) {
    const replayed = await this.replay(input.idempotencyKey, { employeeId: actor.employeeId });
    if (replayed) return replayed;
    const ctx = await this.context(this.selfId(actor));
    const now = new Date();
    const method: AttendanceMethod = input.method === 'PIN' ? 'PIN_PHOTO' : 'QR_PHOTO';
    const base = this.rejectBase(
      ctx,
      input.type,
      method,
      now,
      input.idempotencyKey,
      client,
      actor.deviceId,
    );
    const { methods } = ctx.settings.attendance;

    if (input.method === 'PIN' ? !methods.pinPhoto : !methods.qrPhoto) {
      return this.reject({ ...base, reason: 'METHOD_DISABLED' });
    }
    if (!file) {
      throw new BadRequestException({
        message: 'Selfie wajib dilampirkan',
        code: 'VALIDATION_ERROR',
        details: ['photo: wajib diisi'],
      });
    }
    this.validateFrames([file], ['NEUTRAL']);
    const deviceReason = await this.deviceReason(ctx, actor.deviceId);
    if (deviceReason) return this.reject({ ...base, reason: deviceReason, location: input });

    let qrLocationId: string | null = null;
    if (input.method === 'PIN') {
      const pinReason = await this.checkPin(ctx, input.pin!);
      if (pinReason) return this.reject({ ...base, reason: pinReason, location: input });
    } else {
      qrLocationId = verifyQrToken(
        this.config.get('TOKEN_HASH_SECRET', { infer: true }),
        input.qrToken!,
        ctx.settings.attendance.qrRotateSec,
        now.getTime(),
      );
      const location = qrLocationId
        ? await this.prisma.workLocation.findFirst({
            where: { id: qrLocationId, companyId: ctx.companyId, isActive: true },
            select: { id: true },
          })
        : null;
      if (!location) return this.reject({ ...base, reason: 'QR_INVALID', location: input });
    }

    const decision = await this.decide(ctx, input.type, now, { allowPendingIn: true });
    if ('reason' in decision) {
      return this.reject({
        ...base,
        reason: decision.reason,
        workDate: decision.workDate,
        location: input,
      });
    }
    // PIN membuktikan identitas, bukan kehadiran → GPS wajib. QR membuktikan kehadiran di lokasi.
    const locationCheck = this.checkLocation(ctx, input, decision.remoteAllowed, {
      required: input.method === 'PIN',
    });
    if (locationCheck.reason) {
      return this.reject({
        ...base,
        reason: locationCheck.reason,
        workDate: decision.workDate,
        location: input,
        distanceM: locationCheck.distanceM,
      });
    }

    const photo = await this.evidencePhoto(file.buffer);
    if (!photo) {
      throw new BadRequestException({
        message: 'Selfie tidak dapat dibaca',
        code: 'VALIDATION_ERROR',
        details: ['photo: berkas gambar rusak'],
      });
    }
    // Pastikan selfie berisi wajah bila mesin wajah tersedia (bukan verifikasi identitas).
    if (this.engine.status() === 'ready') {
      const analysis = await this.analyze(file.buffer, true);
      if (analysis.quality.issues.some((i) => i === 'NO_FACE' || i === 'INVALID_IMAGE')) {
        return this.reject({
          ...base,
          reason: 'FACE_QUALITY',
          workDate: decision.workDate,
          location: input,
          photo,
        });
      }
    }

    const anomalies = await this.anomalyFlags(ctx, input, now);
    return this.record({
      ctx,
      type: input.type,
      method,
      now,
      decision,
      result: 'PENDING_REVIEW',
      location: input,
      locationCheck,
      photo,
      flags: [...decision.flags, ...locationCheck.flags, ...anomalies],
      deviceId: actor.deviceId,
      client,
      idempotencyKey: input.idempotencyKey,
      workLocationId: qrLocationId ?? locationCheck.workLocationId,
      note: input.note ?? null,
    });
  }

  private pinKey(employeeId: string) {
    return `attendance:pin-fail:${employeeId}`;
  }

  private async checkPin(
    ctx: EmployeeContext,
    pin: string,
  ): Promise<AttendanceRejectReason | null> {
    if (!ctx.attendancePinHash) return 'PIN_NOT_SET';
    const { pinMaxAttempts, pinLockMinutes } = ctx.settings.attendance;
    const key = this.pinKey(ctx.id);
    const failures = Number((await this.redis.get(key)) ?? 0);
    if (failures >= pinMaxAttempts) return 'PIN_LOCKED';
    const ok = await verify(ctx.attendancePinHash, pin).catch(() => false);
    if (ok) {
      await this.redis.del(key);
      return null;
    }
    const count = await this.redis.incr(key);
    await this.redis.expire(key, pinLockMinutes * 60);
    return count >= pinMaxAttempts ? 'PIN_LOCKED' : 'PIN_INVALID';
  }

  async setPin(actor: AuthUser, input: SetAttendancePinInput) {
    const employeeId = this.selfId(actor);
    const user = await this.prisma.user.findUnique({
      where: { id: actor.id },
      select: { passwordHash: true },
    });
    const ok = user ? await verify(user.passwordHash, input.password).catch(() => false) : false;
    if (!ok) {
      throw new BadRequestException({
        message: 'Password salah',
        code: 'INVALID_PASSWORD',
        details: ['password: Password salah'],
      });
    }
    await this.prisma.employee.update({
      where: { id: employeeId },
      data: {
        attendancePinHash: await hash(input.pin, {
          memoryCost: 19_456,
          timeCost: 2,
          parallelism: 1,
        }),
      },
    });
    await this.redis.del(this.pinKey(employeeId));
    return { pinSet: true };
  }

  // ------------------------------------------------------------------ kiosk (T-06.11)

  private async kioskLocation(actor: AuthUser) {
    const user = await this.prisma.user.findUnique({
      where: { id: actor.id },
      select: {
        kioskLocation: {
          select: {
            id: true,
            name: true,
            companyId: true,
            timezone: true,
            isActive: true,
            company: { select: { name: true, settings: true, timezone: true } },
          },
        },
      },
    });
    const location = user?.kioskLocation;
    if (!location?.isActive) {
      throw new ForbiddenException({
        message: 'Akun kiosk belum dikaitkan dengan lokasi kerja aktif',
        code: 'KIOSK_NOT_CONFIGURED',
      });
    }
    return { ...location, settings: resolveCompanySettings(location.company.settings) };
  }

  async kioskInfo(actor: AuthUser) {
    const location = await this.kioskLocation(actor);
    return {
      location: { id: location.id, name: location.name },
      company: { id: location.companyId, name: location.company.name },
      timeZone: location.timezone ?? location.company.timezone,
      methods: location.settings.attendance.methods,
      engine: this.engine.status(),
      qrRotateSec: location.settings.attendance.qrRotateSec,
    };
  }

  async kioskChallenge(actor: AuthUser) {
    const location = await this.kioskLocation(actor);
    const { challengeSteps, challengeTtlSec } = location.settings.attendance;
    return this.challenges.issue(actor.id, 'KIOSK', {
      steps: challengeSteps,
      ttlSec: challengeTtlSec,
    });
  }

  async kioskQr(actor: AuthUser) {
    const location = await this.kioskLocation(actor);
    if (!location.settings.attendance.methods.qrPhoto) {
      throw new ForbiddenException({
        message: ATTENDANCE_REJECT_MESSAGE.METHOD_DISABLED,
        code: 'METHOD_DISABLED',
      });
    }
    return {
      ...issueQrToken(
        this.config.get('TOKEN_HASH_SECRET', { infer: true }),
        location.id,
        location.settings.attendance.qrRotateSec,
      ),
      location: { id: location.id, name: location.name },
    };
  }

  /** Identifikasi 1:N di kiosk lalu catat check-in/out karyawan yang dikenali. */
  async kioskIdentify(
    actor: AuthUser,
    files: UploadedFrame[],
    input: KioskIdentifyInput,
    client: ClientInfo,
  ) {
    const replayed = await this.replay(input.idempotencyKey, { kioskUserId: actor.id });
    if (replayed) return replayed;
    const location = await this.kioskLocation(actor);
    const settings = location.settings;
    const now = new Date();
    const base = {
      companyId: location.companyId,
      employeeId: null,
      employeeName: null,
      type: 'IN' as LogType,
      method: 'KIOSK' as AttendanceMethod,
      now,
      idempotencyKey: input.idempotencyKey,
      client,
      kioskUserId: actor.id,
      workLocationId: location.id,
    };
    if (!settings.attendance.methods.kiosk)
      return this.reject({ ...base, reason: 'METHOD_DISABLED' });
    this.validateFrames(files, input.frameLabels);
    const actions = await this.challenges.consume(input.nonce, actor.id, 'KIOSK');
    if (!actions) return this.reject({ ...base, reason: 'CHALLENGE_INVALID' });

    const verified = await this.verifyLiveFace(
      files,
      input.frameLabels,
      actions,
      input.clientLiveness,
      settings,
    );
    const photo = await this.evidencePhoto(files[0]!.buffer);
    if (verified.failure) {
      return this.reject({
        ...base,
        reason: verified.failure,
        photo,
        livenessScore: verified.livenessScore,
        details: verified.details,
      });
    }

    // 1:N: kandidat teratas harus di atas ambang identifikasi dan unggul cukup jauh dari kedua.
    const [top, second] = await this.gallery.findSimilar(location.companyId, verified.embedding!, {
      statuses: ['ACTIVE'],
      limit: 2,
    });
    const { identifyThreshold, identifyMargin } = settings.face;
    if (
      !top ||
      top.similarity < identifyThreshold ||
      (second && top.similarity - second.similarity < identifyMargin)
    ) {
      return this.reject({
        ...base,
        reason: 'FACE_NOT_RECOGNIZED',
        photo,
        faceScore: top ? round3(top.similarity) : null,
        livenessScore: verified.livenessScore,
      });
    }

    const ctx = await this.context(top.employeeId);
    const open = await this.openSession(ctx.id, now);
    const type: LogType = open ? 'OUT' : 'IN';
    const decision = await this.decide(ctx, type, now, { allowPendingIn: false });
    if ('reason' in decision) {
      return this.reject({
        ...base,
        employeeId: ctx.id,
        employeeName: ctx.fullName,
        type,
        reason: decision.reason,
        workDate: decision.workDate,
        photo,
        faceScore: round3(top.similarity),
        livenessScore: verified.livenessScore,
      });
    }
    const result = await this.record({
      ctx,
      type,
      method: 'KIOSK',
      now,
      decision,
      result: 'ACCEPTED',
      location: null,
      locationCheck: null,
      faceScore: round3(top.similarity),
      livenessScore: verified.livenessScore,
      photo,
      flags: decision.flags,
      deviceId: null,
      client,
      idempotencyKey: input.idempotencyKey,
      kioskUserId: actor.id,
      workLocationId: location.id,
    });
    return {
      ...result,
      employee: { id: ctx.id, fullName: ctx.fullName, employeeNo: ctx.employeeNo },
    };
  }

  // ------------------------------------------------------------------ review fallback & manual

  private async reviewable(actor: AuthUser, id: string) {
    const scope = resolveEmployeeScope(actor, ATTENDANCE_REVIEW_RULE);
    const log = await this.prisma.attendanceLog.findFirst({
      where: { id, result: 'PENDING_REVIEW' },
      select: {
        id: true,
        employeeId: true,
        type: true,
        method: true,
        occurredAt: true,
        workDate: true,
        flags: true,
        note: true,
      },
    });
    if (!log?.employeeId || !log.workDate) {
      throw new NotFoundException({
        message: 'Absen yang menunggu review tidak ditemukan',
        code: 'NOT_FOUND',
      });
    }
    await assertEmployeeInScope(this.prisma, scope, log.employeeId).catch(() => {
      throw new NotFoundException({
        message: 'Absen yang menunggu review tidak ditemukan',
        code: 'NOT_FOUND',
      });
    });
    if (log.employeeId === actor.employeeId) {
      throw new ForbiddenException({
        message: 'Anda tidak dapat meninjau absen sendiri',
        code: 'SELF_REVIEW',
      });
    }
    return log as typeof log & { employeeId: string; workDate: Date };
  }

  async approve(actor: AuthUser, id: string, note?: string) {
    const log = await this.reviewable(actor, id);
    const ctx = await this.context(log.employeeId);
    const workDate = dateKey(log.workDate);
    const resolution = await this.resolver.resolve(ctx.id, log.occurredAt);
    const shift = resolution.workDate === workDate ? resolution.shift : null;
    const attendance = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.attendance.findUnique({
        where: { employeeId_workDate: { employeeId: ctx.id, workDate: log.workDate } },
        select: { checkInAt: true },
      });
      if (log.type === 'IN' && existing?.checkInAt) {
        throw new ConflictException({
          message: 'Karyawan sudah memiliki check-in pada tanggal ini',
          code: 'ALREADY_CHECKED_IN',
        });
      }
      if (log.type === 'OUT' && !existing?.checkInAt) {
        throw new ConflictException({
          message: 'Setujui check-in pada tanggal ini terlebih dahulu',
          code: 'CHECK_IN_REQUIRED',
        });
      }
      const attendance = await this.apply(tx, {
        employeeId: ctx.id,
        type: log.type,
        at: log.occurredAt,
        workDate,
        timeZone: resolution.timeZone,
        shift,
        method: log.method,
        isRemote: log.flags.includes(AttendanceFlag.REMOTE),
      });
      const updated = await tx.attendanceLog.updateMany({
        where: { id, result: 'PENDING_REVIEW' },
        data: {
          result: 'ACCEPTED',
          attendanceId: attendance.id,
          reviewedById: actor.id,
          reviewedAt: new Date(),
          note:
            [log.note, note ? `Peninjau: ${note}` : null]
              .filter(Boolean)
              .join(' | ')
              .slice(0, 500) || null,
        },
      });
      if (updated.count === 0) {
        throw new ConflictException({
          message: 'Absen ini sudah ditinjau',
          code: 'ALREADY_REVIEWED',
        });
      }
      return attendance;
    });
    void this.publish({
      companyId: ctx.companyId,
      employeeId: ctx.id,
      employeeName: ctx.fullName,
      logId: id,
      type: log.type,
      method: log.method,
      result: 'ACCEPTED',
      status: attendance.status,
      rejectReason: null,
      occurredAt: log.occurredAt.toISOString(),
    });
    this.notifyReviewResult(ctx.id, log.type, true);
    return { id, result: 'ACCEPTED' as const, attendance: this.attendanceDto(attendance) };
  }

  async rejectReview(actor: AuthUser, id: string, note: string) {
    const log = await this.reviewable(actor, id);
    const updated = await this.prisma.attendanceLog.updateMany({
      where: { id, result: 'PENDING_REVIEW' },
      data: {
        result: 'REJECTED',
        rejectReason: 'REVIEW_REJECTED',
        reviewedById: actor.id,
        reviewedAt: new Date(),
        note: [log.note, `Peninjau: ${note}`].filter(Boolean).join(' | ').slice(0, 500),
      },
    });
    if (updated.count === 0) {
      throw new ConflictException({
        message: 'Absen ini sudah ditinjau',
        code: 'ALREADY_REVIEWED',
      });
    }
    this.notifyReviewResult(log.employeeId, log.type, false, note);
    return { id, result: 'REJECTED' as const };
  }

  /** Input/koreksi manual oleh HR (T-06.15). */
  async manual(actor: AuthUser, input: ManualAttendanceInput) {
    const scope = resolveEmployeeScope(actor, ATTENDANCE_MANUAL_RULE);
    await assertEmployeeInScope(this.prisma, scope, input.employeeId);
    const prepared = await this.prepareTimes({
      employeeId: input.employeeId,
      workDate: input.workDate,
      checkInAt: input.checkInAt ? new Date(input.checkInAt) : null,
      checkOutAt: input.checkOutAt ? new Date(input.checkOutAt) : null,
      status: input.status,
      note: input.note ?? null,
    });
    const attendance = await this.prisma.$transaction((tx) => this.writeTimes(tx, prepared, actor));
    this.publishTimes(prepared, attendance.status);
    return this.attendanceDto(attendance);
  }

  /**
   * Tahap 1 penetapan jam absen (manual/koreksi): baca konteks & jadwal di luar transaksi.
   * `logTypes` membatasi log yang dicatat (mis. koreksi hanya jam pulang → hanya log OUT).
   */
  async prepareTimes(input: {
    employeeId: string;
    workDate: string;
    checkInAt: Date | null;
    checkOutAt: Date | null;
    status?: AttendanceStatus;
    note: string | null;
    logTypes?: LogType[];
  }) {
    const ctx = await this.context(input.employeeId);
    const timeZone = this.timeZoneOf(ctx);
    const at = input.checkInAt ?? zonedTimeToUtc(input.workDate, 12 * 60, timeZone);
    const resolution = await this.resolver.resolve(ctx.id, at);
    const shift = resolution.workDate === input.workDate ? resolution.shift : null;
    const computed = input.checkInAt
      ? computeAttendance(
          { checkInAt: input.checkInAt, checkOutAt: input.checkOutAt },
          this.shiftTimes(input.workDate, shift, timeZone),
        )
      : null;
    const data = {
      shiftId: shift?.id ?? null,
      status: input.status ?? computed!.status,
      checkInAt: input.checkInAt,
      checkOutAt: input.checkOutAt,
      lateMinutes: computed?.lateMinutes ?? 0,
      earlyLeaveMinutes: computed?.earlyLeaveMinutes ?? 0,
      workMinutes: computed?.workMinutes ?? 0,
      overtimeMinutes: computed?.overtimeMinutes ?? 0,
      source: 'MANUAL' as const,
      note: input.note,
    };
    const wanted = input.logTypes ?? ['IN', 'OUT'];
    const logs = [
      input.checkInAt && wanted.includes('IN')
        ? { id: uuidv7(), type: 'IN' as const, occurredAt: input.checkInAt }
        : null,
      input.checkOutAt && wanted.includes('OUT')
        ? { id: uuidv7(), type: 'OUT' as const, occurredAt: input.checkOutAt }
        : null,
    ].filter((l) => l !== null);
    return {
      ctx: { id: ctx.id, companyId: ctx.companyId, fullName: ctx.fullName },
      workDate: input.workDate,
      data,
      logs,
      note: input.note,
    };
  }

  /** Tahap 2: tulis baris absensi + log MANUAL (hanya memakai `tx`). */
  async writeTimes(tx: TransactionClient, prepared: PreparedTimes, actor: AuthUser) {
    const { ctx, data, logs } = prepared;
    const workDate = dateValue(prepared.workDate);
    const attendance = await tx.attendance.upsert({
      where: { employeeId_workDate: { employeeId: ctx.id, workDate } },
      create: { employeeId: ctx.id, workDate, ...data },
      update: { ...data, leaveRequestId: null },
      select: ATTENDANCE_SELECT,
    });
    if (logs.length) {
      const now = new Date();
      await tx.attendanceLog.createMany({
        data: logs.map((l) => ({
          id: l.id,
          attendanceId: attendance.id,
          employeeId: ctx.id,
          type: l.type,
          method: 'MANUAL' as const,
          occurredAt: l.occurredAt,
          workDate,
          result: 'ACCEPTED' as const,
          note: prepared.note,
          reviewedById: actor.id,
          reviewedAt: now,
        })),
      });
    }
    return attendance;
  }

  /** Tahap 3: kabarkan ke monitor real-time (setelah transaksi berhasil). */
  publishTimes(prepared: PreparedTimes, status: AttendanceStatus) {
    const lastLog = prepared.logs.at(-1);
    if (!lastLog) return;
    void this.publish({
      companyId: prepared.ctx.companyId,
      employeeId: prepared.ctx.id,
      employeeName: prepared.ctx.fullName,
      logId: lastLog.id,
      type: lastLog.type,
      method: 'MANUAL',
      result: 'ACCEPTED',
      status,
      rejectReason: null,
      occurredAt: new Date().toISOString(),
    });
  }
}
