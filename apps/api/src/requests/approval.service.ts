import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { TransactionClient } from '@hris/database';
import {
  APPROVAL_REQUEST_TYPE_LABEL,
  type ApprovalRequestType,
  type ApproverType,
  type BulkApprovalInput,
  NotificationType,
  type PendingApprovalsQuery,
  Role,
} from '@hris/shared';
import type { AuthUser } from '../auth/auth.types.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DelegationsService } from './delegations.service.js';

/** Satu langkah persetujuan yang sudah dipetakan ke penyetuju nyata. */
export interface PlannedStep {
  stepOrder: number;
  approverType: ApproverType;
  approverId: string | null;
  roleId: string | null;
}

export interface ApprovalSubject {
  employee: { id: string; fullName: string; employeeNo: string };
  title: string;
  detail: string;
  submittedAt: Date;
  data: Record<string, unknown>;
}

export type DecisionOutcome = 'APPROVED' | 'REJECTED' | 'STEP_APPROVED';

/**
 * Penanganan per jenis pengajuan. Semua kueri di dalam `onApproved`/`onRejected` WAJIB memakai
 * `tx` (bukan PrismaService): dengan pool 1 koneksi, kueri di luar transaksi akan menunggu selamanya.
 */
export interface ApprovalHandler<P = unknown> {
  type: ApprovalRequestType;
  /** Data yang dibaca sebelum transaksi (jadwal, saldo, dst.); hanya untuk persetujuan akhir. */
  prepare?(requestId: string): Promise<P>;
  onApproved(tx: TransactionClient, requestId: string, actor: AuthUser, prepared: P): Promise<void>;
  onRejected(
    tx: TransactionClient,
    requestId: string,
    actor: AuthUser,
    note: string,
  ): Promise<void>;
  afterCommit?(requestId: string, outcome: DecisionOutcome, prepared: P | undefined): Promise<void>;
  summarize(requestIds: string[]): Promise<Map<string, ApprovalSubject>>;
}

const DEFAULT_STEPS: ApproverType[] = ['DIRECT_MANAGER'];

/** Halaman "Pengajuan Saya" per jenis (tautan notifikasi pemohon). */
const REQUESTER_URL: Partial<Record<ApprovalRequestType, string>> = {
  LEAVE: '/pengajuan/cuti',
  OVERTIME: '/pengajuan/lembur',
  ATTENDANCE_CORRECTION: '/pengajuan/koreksi',
};
const INBOX_URL = '/tim/persetujuan';

export interface BulkDecisionResult {
  id: string;
  ok: boolean;
  outcome?: DecisionOutcome;
  error?: { code: string; message: string };
}

/**
 * Mesin persetujuan bertingkat (inti T-08.01; dipakai cuti, lembur & koreksi di Fase 7).
 * - Alur diambil dari `approval_flows` per perusahaan & jenis pengajuan.
 * - Langkah atasan/kepala departemen yang tidak ada (atau dirinya sendiri) dilewati;
 *   bila tidak tersisa satu pun, pengajuan jatuh ke peran HR Admin.
 * - Semua langkah dibuat saat pengajuan; langkah aktif = langkah PENDING dengan urutan terkecil.
 */
@Injectable()
export class ApprovalService {
  private readonly logger = new Logger(ApprovalService.name);
  private readonly handlers = new Map<ApprovalRequestType, ApprovalHandler>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly delegations: DelegationsService,
    private readonly notifications: NotificationsService,
  ) {}

  register<P>(handler: ApprovalHandler<P>) {
    this.handlers.set(handler.type, handler as ApprovalHandler);
  }

  private handler(type: ApprovalRequestType): ApprovalHandler {
    const handler = this.handlers.get(type);
    if (!handler) throw new Error(`Handler persetujuan ${type} belum terdaftar`);
    return handler;
  }

  // ------------------------------------------------------------------ rencana

  /** Petakan alur perusahaan ke penyetuju nyata untuk karyawan pemohon (baca saja). */
  async plan(
    companyId: string,
    employeeId: string,
    type: ApprovalRequestType,
  ): Promise<PlannedStep[]> {
    const [flow, employee] = await Promise.all([
      this.prisma.approvalFlow.findUnique({
        where: { companyId_requestType: { companyId, requestType: type } },
        select: {
          isActive: true,
          steps: {
            orderBy: { stepOrder: 'asc' },
            select: { approverType: true, roleId: true },
          },
        },
      }),
      this.prisma.employee.findFirst({
        where: { id: employeeId },
        select: {
          id: true,
          manager: { select: { id: true, user: { select: { id: true, isActive: true } } } },
          department: {
            select: {
              headEmployeeId: true,
              headEmployee: { select: { user: { select: { id: true, isActive: true } } } },
            },
          },
        },
      }),
    ]);
    const steps =
      flow?.isActive && flow.steps.length
        ? flow.steps
        : DEFAULT_STEPS.map((approverType) => ({ approverType, roleId: null }));

    const activeUser = (user: { id: string; isActive: boolean } | null | undefined) =>
      user?.isActive ? user.id : null;
    const planned: Omit<PlannedStep, 'stepOrder'>[] = [];
    for (const step of steps) {
      if (step.approverType === 'ROLE') {
        if (!step.roleId) continue;
        planned.push({ approverType: 'ROLE', approverId: null, roleId: step.roleId });
        continue;
      }
      const approverId =
        step.approverType === 'DIRECT_MANAGER'
          ? employee?.manager && employee.manager.id !== employeeId
            ? activeUser(employee.manager.user)
            : null
          : employee?.department?.headEmployeeId &&
              employee.department.headEmployeeId !== employeeId
            ? activeUser(employee.department.headEmployee?.user)
            : null;
      if (!approverId) continue;
      // Orang yang sama di dua langkah berturut-turut cukup menyetujui sekali.
      if (planned.at(-1)?.approverId === approverId) continue;
      planned.push({ approverType: step.approverType, approverId, roleId: null });
    }
    if (!planned.length) {
      const hr = await this.prisma.role.findFirst({
        where: { code: Role.HR_ADMIN, OR: [{ companyId: null }, { companyId }] },
        orderBy: { companyId: { sort: 'desc', nulls: 'last' } },
        select: { id: true },
      });
      if (!hr) {
        throw new ConflictException({
          message: 'Alur persetujuan tidak dapat ditentukan (peran HR Admin tidak ada)',
          code: 'NO_APPROVER',
        });
      }
      planned.push({ approverType: 'ROLE', approverId: null, roleId: hr.id });
    }
    return planned.map((step, index) => ({ ...step, stepOrder: index + 1 }));
  }

  /** Buat baris persetujuan untuk pengajuan baru (di dalam transaksi pembuatan pengajuan). */
  async start(
    tx: TransactionClient,
    input: { type: ApprovalRequestType; requestId: string; companyId: string; employeeId: string },
    steps: PlannedStep[],
  ) {
    await tx.approval.createMany({
      data: steps.map((step) => ({
        requestType: input.type,
        requestId: input.requestId,
        companyId: input.companyId,
        employeeId: input.employeeId,
        stepOrder: step.stepOrder,
        approverType: step.approverType,
        approverId: step.approverId,
        roleId: step.roleId,
      })),
    });
  }

  /** Batalkan semua langkah yang masih menunggu (pengajuan dibatalkan pemohon/HR). */
  async cancel(tx: TransactionClient, type: ApprovalRequestType, requestId: string) {
    await tx.approval.updateMany({
      where: { requestType: type, requestId, status: 'PENDING' },
      data: { status: 'CANCELLED' },
    });
  }

  // ------------------------------------------------------------------ inbox

  private async actorRoleId(actor: AuthUser): Promise<string | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: actor.id },
      select: { roleId: true },
    });
    return user?.roleId ?? null;
  }

  private assignedWhere(actor: AuthUser, roleId: string | null, delegatorIds: string[]) {
    return {
      status: 'PENDING' as const,
      ...(actor.employeeId ? { employeeId: { not: actor.employeeId } } : {}),
      OR: [
        { approverId: actor.id },
        ...(delegatorIds.length && actor.companyId
          ? [{ approverId: { in: delegatorIds }, companyId: actor.companyId }]
          : []),
        ...(roleId ? [{ roleId, ...(actor.companyId ? { companyId: actor.companyId } : {}) }] : []),
      ],
    };
  }

  /** Langkah PENDING yang sedang menjadi giliran pengguna ini. */
  async pending(actor: AuthUser, query: PendingApprovalsQuery) {
    const [roleId, delegatorIds] = await Promise.all([
      this.actorRoleId(actor),
      this.delegations.activeDelegatorsFor(actor),
    ]);
    const candidates = await this.prisma.approval.findMany({
      where: {
        ...this.assignedWhere(actor, roleId, delegatorIds),
        requestType: query.requestType ? query.requestType : { in: [...this.handlers.keys()] },
      },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        requestType: true,
        requestId: true,
        stepOrder: true,
        approverType: true,
        approverId: true,
        createdAt: true,
      },
    });
    const active = await this.onlyActiveSteps(candidates);
    const onBehalf = new Map(
      (
        await this.prisma.user.findMany({
          where: {
            id: {
              in: [
                ...new Set(
                  active
                    .map((s) => s.approverId)
                    .filter((id): id is string => !!id && id !== actor.id),
                ),
              ],
            },
          },
          select: { id: true, email: true, employee: { select: { fullName: true } } },
        })
      ).map((u) => [u.id, u.employee?.fullName ?? u.email]),
    );
    const subjects = new Map<string, ApprovalSubject>();
    const byType = new Map<ApprovalRequestType, string[]>();
    for (const step of active) {
      byType.set(step.requestType, [...(byType.get(step.requestType) ?? []), step.requestId]);
    }
    for (const [type, ids] of byType) {
      for (const [id, subject] of await this.handler(type).summarize(ids)) {
        subjects.set(`${type}|${id}`, subject);
      }
    }
    const search = query.search?.toLowerCase();
    const rows = active
      .map((step) => ({ step, subject: subjects.get(`${step.requestType}|${step.requestId}`) }))
      .filter(
        (row): row is { step: (typeof active)[number]; subject: ApprovalSubject } =>
          !!row.subject &&
          (!search ||
            row.subject.employee.fullName.toLowerCase().includes(search) ||
            row.subject.employee.employeeNo.toLowerCase().includes(search)),
      );
    const totalSteps = await this.stepCounts(rows.map((r) => r.step.requestId));
    const start = (query.page - 1) * query.pageSize;
    return {
      items: rows.slice(start, start + query.pageSize).map(({ step, subject }) => ({
        id: step.id,
        requestType: step.requestType,
        requestId: step.requestId,
        stepOrder: step.stepOrder,
        totalSteps: totalSteps.get(step.requestId) ?? step.stepOrder,
        approverType: step.approverType,
        onBehalfOf:
          step.approverId && step.approverId !== actor.id
            ? (onBehalf.get(step.approverId) ?? null)
            : null,
        createdAt: step.createdAt,
        ...subject,
      })),
      meta: {
        page: query.page,
        pageSize: query.pageSize,
        total: rows.length,
        totalPages: Math.max(1, Math.ceil(rows.length / query.pageSize)),
      },
    };
  }

  /** Jumlah langkah yang menunggu giliran pengguna (untuk lencana menu). */
  async pendingCount(actor: AuthUser) {
    const [roleId, delegatorIds] = await Promise.all([
      this.actorRoleId(actor),
      this.delegations.activeDelegatorsFor(actor),
    ]);
    const candidates = await this.prisma.approval.findMany({
      where: {
        ...this.assignedWhere(actor, roleId, delegatorIds),
        requestType: { in: [...this.handlers.keys()] },
      },
      select: { id: true, requestType: true, requestId: true, stepOrder: true },
    });
    return { count: (await this.onlyActiveSteps(candidates)).length };
  }

  private async onlyActiveSteps<
    T extends { requestType: ApprovalRequestType; requestId: string; stepOrder: number },
  >(steps: T[]): Promise<T[]> {
    if (!steps.length) return [];
    const earlier = await this.prisma.approval.findMany({
      where: {
        requestId: { in: [...new Set(steps.map((s) => s.requestId))] },
        status: 'PENDING',
      },
      select: { requestType: true, requestId: true, stepOrder: true },
    });
    const minPending = new Map<string, number>();
    for (const row of earlier) {
      const key = `${row.requestType}|${row.requestId}`;
      minPending.set(key, Math.min(minPending.get(key) ?? Infinity, row.stepOrder));
    }
    return steps.filter((s) => minPending.get(`${s.requestType}|${s.requestId}`) === s.stepOrder);
  }

  private async stepCounts(requestIds: string[]) {
    if (!requestIds.length) return new Map<string, number>();
    const rows = await this.prisma.approval.groupBy({
      by: ['requestId'],
      where: { requestId: { in: requestIds } },
      _max: { stepOrder: true },
    });
    return new Map(rows.map((r) => [r.requestId, r._max.stepOrder ?? 1]));
  }

  // ------------------------------------------------------------------ keputusan

  async decide(
    actor: AuthUser,
    approvalId: string,
    decision: 'APPROVED' | 'REJECTED',
    note: string | undefined,
  ): Promise<{ requestType: ApprovalRequestType; requestId: string; outcome: DecisionOutcome }> {
    const approval = await this.prisma.approval.findUnique({
      where: { id: approvalId },
      select: {
        id: true,
        requestType: true,
        requestId: true,
        stepOrder: true,
        status: true,
        approverId: true,
        roleId: true,
        companyId: true,
        employeeId: true,
      },
    });
    if (!approval || (actor.companyId && approval.companyId !== actor.companyId)) {
      throw new NotFoundException({
        message: 'Persetujuan tidak ditemukan',
        code: 'APPROVAL_NOT_FOUND',
      });
    }
    if (actor.employeeId && approval.employeeId === actor.employeeId) {
      throw new ForbiddenException({
        message: 'Anda tidak dapat menyetujui pengajuan sendiri',
        code: 'SELF_APPROVAL',
      });
    }
    const roleId = await this.actorRoleId(actor);
    const direct =
      approval.approverId === actor.id || (!!approval.roleId && approval.roleId === roleId);
    const delegatedFromId =
      !direct && approval.approverId
        ? (await this.delegations.activeDelegatorsFor(actor)).includes(approval.approverId)
          ? approval.approverId
          : null
        : null;
    if (!direct && !delegatedFromId) {
      throw new ForbiddenException({
        message: 'Anda bukan penyetuju langkah ini',
        code: 'NOT_APPROVER',
      });
    }
    if (approval.status !== 'PENDING') {
      throw new ConflictException({
        message: 'Langkah persetujuan ini sudah diputuskan',
        code: 'ALREADY_DECIDED',
      });
    }
    const siblings = await this.prisma.approval.findMany({
      where: {
        requestType: approval.requestType,
        requestId: approval.requestId,
        status: 'PENDING',
        id: { not: approval.id },
      },
      select: { stepOrder: true },
    });
    if (siblings.some((s) => s.stepOrder < approval.stepOrder)) {
      throw new ConflictException({
        message: 'Pengajuan masih menunggu penyetuju sebelumnya',
        code: 'NOT_YOUR_TURN',
      });
    }
    const final = decision === 'REJECTED' || siblings.length === 0;
    const handler = this.handler(approval.requestType);
    // Ringkasan dibaca sebelum status berubah (summarize hanya memuat pengajuan PENDING).
    const subject = (await handler.summarize([approval.requestId])).get(approval.requestId);
    const prepared =
      final && decision === 'APPROVED' ? await handler.prepare?.(approval.requestId) : undefined;
    const now = new Date();

    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.approval.updateMany({
        where: { id: approval.id, status: 'PENDING' },
        data: {
          status: decision,
          note: note ?? null,
          actedById: actor.id,
          actedAt: now,
          delegatedFromId,
        },
      });
      if (updated.count === 0) {
        throw new ConflictException({
          message: 'Langkah persetujuan ini sudah diputuskan',
          code: 'ALREADY_DECIDED',
        });
      }
      if (decision === 'REJECTED') {
        await this.cancel(tx, approval.requestType, approval.requestId);
        await handler.onRejected(tx, approval.requestId, actor, note ?? '');
      } else if (final) {
        await handler.onApproved(tx, approval.requestId, actor, prepared);
      }
    });

    const outcome: DecisionOutcome =
      decision === 'REJECTED' ? 'REJECTED' : final ? 'APPROVED' : 'STEP_APPROVED';
    if (handler.afterCommit) {
      void handler.afterCommit(approval.requestId, outcome, prepared).catch((error: unknown) => {
        this.logger.warn(`afterCommit ${approval.requestType} gagal: ${(error as Error).message}`);
      });
    }
    this.notifyDecision(approval, outcome, subject, note, approval.stepOrder);
    return { requestType: approval.requestType, requestId: approval.requestId, outcome };
  }

  /** Putuskan banyak langkah sekaligus (T-08.06); kegagalan satu tidak membatalkan yang lain. */
  async bulk(actor: AuthUser, input: BulkApprovalInput) {
    const results: BulkDecisionResult[] = [];
    for (const id of [...new Set(input.ids)]) {
      try {
        const { outcome } = await this.decide(actor, id, input.decision, input.note);
        results.push({ id, ok: true, outcome });
      } catch (error) {
        const response = (error as { getResponse?: () => unknown }).getResponse?.() as
          { code?: string; message?: string } | undefined;
        if (!response) throw error;
        results.push({
          id,
          ok: false,
          error: {
            code: response.code ?? 'ERROR',
            message: response.message ?? (error as Error).message,
          },
        });
      }
    }
    return {
      results,
      succeeded: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok).length,
    };
  }

  // ------------------------------------------------------------------ notifikasi

  /** Beri tahu penyetuju langkah aktif sebuah pengajuan (dipanggil setelah pengajuan dibuat). */
  announce(type: ApprovalRequestType, requestId: string) {
    void this.notifyActiveStep(type, requestId).catch((error: unknown) => {
      this.logger.warn(`Notifikasi pengajuan ${type} gagal: ${(error as Error).message}`);
    });
  }

  /** Penerima langkah: penyetuju langsung + penerima delegasinya, atau semua pemegang peran. */
  private async stepRecipients(step: {
    companyId: string;
    employeeId: string;
    approverId: string | null;
    roleId: string | null;
  }) {
    if (step.approverId) {
      const delegates = await this.delegations.activeDelegatesOf(step.companyId, [step.approverId]);
      return [step.approverId, ...(delegates.get(step.approverId) ?? [])];
    }
    if (!step.roleId) return [];
    const [holders, requester] = await Promise.all([
      this.notifications.usersWithRole(step.companyId, step.roleId),
      this.notifications.userOfEmployee(step.employeeId),
    ]);
    return holders.filter((id) => id !== requester);
  }

  private async notifyActiveStep(
    type: ApprovalRequestType,
    requestId: string,
    known?: ApprovalSubject,
  ) {
    const step = await this.prisma.approval.findFirst({
      where: { requestType: type, requestId, status: 'PENDING' },
      orderBy: { stepOrder: 'asc' },
      select: {
        companyId: true,
        employeeId: true,
        approverId: true,
        roleId: true,
        stepOrder: true,
      },
    });
    if (!step) return;
    const subject = known ?? (await this.handler(type).summarize([requestId])).get(requestId);
    if (!subject) return;
    const label = APPROVAL_REQUEST_TYPE_LABEL[type];
    await this.notifications.notify(await this.stepRecipients(step), {
      type: NotificationType.APPROVAL_REQUESTED,
      title: `${label} menunggu persetujuan Anda`,
      body: `${subject.employee.fullName} — ${subject.title}: ${subject.detail}`,
      url: INBOX_URL,
      data: { requestType: type, requestId, stepOrder: step.stepOrder },
    });
  }

  private notifyDecision(
    approval: { requestType: ApprovalRequestType; requestId: string; employeeId: string },
    outcome: DecisionOutcome,
    subject: ApprovalSubject | undefined,
    note: string | undefined,
    stepOrder: number,
  ) {
    const run = async () => {
      if (!subject) return;
      const { requestType: type, requestId } = approval;
      if (outcome === 'STEP_APPROVED') await this.notifyActiveStep(type, requestId, subject);
      const label = APPROVAL_REQUEST_TYPE_LABEL[type];
      const requester = await this.notifications.userOfEmployee(approval.employeeId);
      const what = `${subject.title} (${subject.detail})`;
      const message =
        outcome === 'APPROVED'
          ? {
              type: NotificationType.REQUEST_APPROVED,
              title: `${label} disetujui`,
              body: `Pengajuan ${what} telah disetujui.`,
            }
          : outcome === 'REJECTED'
            ? {
                type: NotificationType.REQUEST_REJECTED,
                title: `${label} ditolak`,
                body: `Pengajuan ${what} ditolak.${note ? ` Alasan: ${note}` : ''}`,
              }
            : {
                type: NotificationType.REQUEST_STEP_APPROVED,
                title: `${label} disetujui di langkah ${stepOrder}`,
                body: `Pengajuan ${what} diteruskan ke penyetuju berikutnya.`,
              };
      await this.notifications.notify([requester], {
        ...message,
        url: REQUESTER_URL[type] ?? '/pengajuan',
        data: { requestType: type, requestId, outcome },
      });
    };
    void run().catch((error: unknown) => {
      this.logger.warn(`Notifikasi keputusan gagal: ${(error as Error).message}`);
    });
  }

  // ------------------------------------------------------------------ riwayat

  /** Riwayat langkah per pengajuan (untuk "Pengajuan Saya" & detail). */
  async history(type: ApprovalRequestType, requestIds: string[]) {
    const result = new Map<string, ApprovalStepDto[]>();
    if (!requestIds.length) return result;
    const rows = await this.prisma.approval.findMany({
      where: { requestType: type, requestId: { in: requestIds } },
      orderBy: { stepOrder: 'asc' },
      select: {
        id: true,
        requestId: true,
        stepOrder: true,
        approverType: true,
        status: true,
        note: true,
        actedAt: true,
        role: { select: { name: true } },
        approver: { select: { email: true, employee: { select: { fullName: true } } } },
        actedBy: { select: { email: true, employee: { select: { fullName: true } } } },
        delegatedFromId: true,
      },
    });
    const delegatorIds = [
      ...new Set(rows.map((r) => r.delegatedFromId).filter((id): id is string => !!id)),
    ];
    const delegators = new Map(
      delegatorIds.length
        ? (
            await this.prisma.user.findMany({
              where: { id: { in: delegatorIds } },
              select: { id: true, email: true, employee: { select: { fullName: true } } },
            })
          ).map((u) => [u.id, u.employee?.fullName ?? u.email])
        : [],
    );
    for (const row of rows) {
      const list = result.get(row.requestId) ?? [];
      list.push({
        id: row.id,
        stepOrder: row.stepOrder,
        approverType: row.approverType,
        approverName:
          row.approver?.employee?.fullName ?? row.approver?.email ?? row.role?.name ?? null,
        status: row.status,
        note: row.note,
        actedAt: row.actedAt,
        actedByName: row.actedBy?.employee?.fullName ?? row.actedBy?.email ?? null,
        onBehalfOfName: row.delegatedFromId ? (delegators.get(row.delegatedFromId) ?? null) : null,
      });
      result.set(row.requestId, list);
    }
    return result;
  }
}

export interface ApprovalStepDto {
  id: string;
  stepOrder: number;
  approverType: ApproverType;
  approverName: string | null;
  status: string;
  note: string | null;
  actedAt: Date | null;
  actedByName: string | null;
  /** Diisi bila diputuskan penerima delegasi atas nama penyetuju ini. */
  onBehalfOfName: string | null;
}
