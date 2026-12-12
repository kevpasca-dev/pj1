import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@hris/database';
import {
  buildPaginationMeta,
  EMAIL_NOTIFICATION_TYPES,
  type ListNotificationsQuery,
  type NotificationType,
  type Permission,
  type PushSubscriptionInput,
  resolveCompanySettings,
} from '@hris/shared';
import type { Queue } from 'bullmq';
import type { AuthUser } from '../auth/auth.types.js';
import { MailService } from '../common/mail/mail.service.js';
import type { Env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { type NotificationDto, NotificationEventsService } from './notification-events.service.js';
import { PushService } from './push.service.js';

export const NOTIFICATION_MAIL_QUEUE = 'notification-mail';

export interface NotificationMessage {
  type: NotificationType;
  title: string;
  body: string;
  /** Path aplikasi web yang dibuka saat notifikasi diklik, mis. "/tim/persetujuan". */
  url?: string;
  data?: Record<string, unknown>;
}

export interface NotificationMailJob {
  to: string;
  name: string;
  title: string;
  body: string;
  url?: string;
}

const NOTIFICATION_SELECT = {
  id: true,
  type: true,
  title: true,
  body: true,
  data: true,
  readAt: true,
  createdAt: true,
} as const;

/**
 * Pusat notifikasi (T-08.03/04/08): simpan di DB → siarkan lewat SSE → email (antrean) → Web Push.
 * Panggil SETELAH transaksi commit (bukan di dalam `$transaction`), sebaiknya tanpa `await`
 * dari jalur permintaan: kegagalan notifikasi tidak boleh menggagalkan aksi utama.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private readonly webUrl: string;
  private readonly useQueue: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: NotificationEventsService,
    private readonly push: PushService,
    private readonly mail: MailService,
    @InjectQueue(NOTIFICATION_MAIL_QUEUE) private readonly mailQueue: Queue<NotificationMailJob>,
    config: ConfigService<Env, true>,
  ) {
    this.webUrl = config.get('WEB_APP_URL', { infer: true }).replace(/\/$/, '');
    this.useQueue = config.get('MAIL_QUEUE', { infer: true });
  }

  // ------------------------------------------------------------------ kirim

  async notify(userIds: Iterable<string | null | undefined>, message: NotificationMessage) {
    const ids = [...new Set([...userIds].filter((id): id is string => !!id))];
    if (!ids.length) return [];
    const users = await this.prisma.user.findMany({
      where: { id: { in: ids }, isActive: true },
      select: {
        id: true,
        email: true,
        emailNotifications: true,
        employee: { select: { fullName: true, company: { select: { settings: true } } } },
      },
    });
    if (!users.length) return [];
    const data = { ...(message.data ?? {}), ...(message.url ? { url: message.url } : {}) };
    const created = await this.prisma.notification.createManyAndReturn({
      data: users.map((user) => ({
        userId: user.id,
        type: message.type,
        title: message.title,
        body: message.body,
        data: Object.keys(data).length ? (data as Prisma.InputJsonObject) : Prisma.JsonNull,
      })),
      select: { ...NOTIFICATION_SELECT, userId: true },
    });
    await this.events.publish(
      created.map(({ userId, ...notification }) => ({
        userId,
        notification: notification as NotificationDto,
      })),
    );

    if (EMAIL_NOTIFICATION_TYPES.includes(message.type)) {
      const url = message.url ? `${this.webUrl}${message.url}` : undefined;
      for (const user of users) {
        if (!user.emailNotifications) continue;
        const settings = resolveCompanySettings(user.employee?.company.settings);
        if (!settings.notifications.emailEnabled) continue;
        await this.queueMail({
          to: user.email,
          name: user.employee?.fullName ?? user.email,
          title: message.title,
          body: message.body,
          url,
        });
      }
    }

    await this.push
      .sendToUsers(
        users.map((u) => u.id),
        { title: message.title, body: message.body, url: message.url, tag: message.type },
      )
      .catch((error: unknown) => this.logger.warn(`Push gagal: ${(error as Error).message}`));
    return created.map((n) => n.id);
  }

  /** Versi tanpa await untuk jalur permintaan: error hanya dicatat. */
  dispatch(userIds: Iterable<string | null | undefined>, message: NotificationMessage) {
    void this.notify(userIds, message).catch((error: unknown) => {
      this.logger.warn(`Notifikasi ${message.type} gagal: ${(error as Error).message}`);
    });
  }

  private async queueMail(job: NotificationMailJob) {
    if (!this.useQueue) {
      await this.mail
        .sendNotification(job.to, job.name, job.title, job.body, job.url)
        .catch((error: unknown) => this.logger.warn(`Email gagal: ${(error as Error).message}`));
      return;
    }
    try {
      await this.mailQueue.add('send', job, {
        attempts: 5,
        backoff: { type: 'exponential', delay: 30_000 },
        removeOnComplete: 1000,
        removeOnFail: 5000,
      });
    } catch (error) {
      this.logger.warn(`Gagal mengantrekan email: ${(error as Error).message}`);
    }
  }

  // ------------------------------------------------------------------ penerima

  /** Pengguna aktif di perusahaan yang perannya memiliki izin tertentu. */
  async usersWithPermission(companyId: string, permission: Permission): Promise<string[]> {
    const users = await this.prisma.user.findMany({
      where: {
        isActive: true,
        employee: { companyId },
        role: { permissions: { some: { permission: { key: permission } } } },
      },
      select: { id: true },
    });
    return users.map((u) => u.id);
  }

  /** Pengguna aktif di perusahaan dengan peran tertentu. */
  async usersWithRole(companyId: string, roleId: string): Promise<string[]> {
    const users = await this.prisma.user.findMany({
      where: { isActive: true, roleId, employee: { companyId } },
      select: { id: true },
    });
    return users.map((u) => u.id);
  }

  async userOfEmployee(employeeId: string): Promise<string | null> {
    const user = await this.prisma.user.findFirst({
      where: { employeeId, isActive: true },
      select: { id: true },
    });
    return user?.id ?? null;
  }

  // ------------------------------------------------------------------ kotak notifikasi

  async list(actor: AuthUser, query: ListNotificationsQuery) {
    const where = { userId: actor.id, ...(query.unread ? { readAt: null } : {}) };
    const [items, total, unread] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        select: NOTIFICATION_SELECT,
      }),
      this.prisma.notification.count({ where }),
      this.prisma.notification.count({ where: { userId: actor.id, readAt: null } }),
    ]);
    return {
      items,
      meta: { ...buildPaginationMeta(query.page, query.pageSize, total), unread },
    };
  }

  async unreadCount(actor: AuthUser) {
    return {
      count: await this.prisma.notification.count({ where: { userId: actor.id, readAt: null } }),
    };
  }

  async markRead(actor: AuthUser, id: string) {
    const result = await this.prisma.notification.updateMany({
      where: { id, userId: actor.id, readAt: null },
      data: { readAt: new Date() },
    });
    if (result.count === 0) {
      const exists = await this.prisma.notification.count({ where: { id, userId: actor.id } });
      if (!exists) {
        throw new NotFoundException({
          message: 'Notifikasi tidak ditemukan',
          code: 'NOTIFICATION_NOT_FOUND',
        });
      }
    }
    return this.unreadCount(actor);
  }

  async markAllRead(actor: AuthUser) {
    const result = await this.prisma.notification.updateMany({
      where: { userId: actor.id, readAt: null },
      data: { readAt: new Date() },
    });
    return { updated: result.count, count: 0 };
  }

  // ------------------------------------------------------------------ preferensi & push

  async preferences(actor: AuthUser) {
    const [user, devices] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: actor.id },
        select: { emailNotifications: true },
      }),
      this.prisma.pushSubscription.count({ where: { userId: actor.id } }),
    ]);
    return {
      emailNotifications: user?.emailNotifications ?? true,
      push: { enabled: this.push.enabled, publicKey: this.push.publicKey, devices },
    };
  }

  async updatePreferences(actor: AuthUser, input: { emailNotifications: boolean }) {
    await this.prisma.user.update({
      where: { id: actor.id },
      data: { emailNotifications: input.emailNotifications },
    });
    return this.preferences(actor);
  }

  async subscribePush(actor: AuthUser, input: PushSubscriptionInput, userAgent: string | null) {
    if (!this.push.enabled) {
      throw new NotFoundException({
        message: 'Web Push belum dikonfigurasi di server',
        code: 'PUSH_DISABLED',
      });
    }
    // Endpoint unik per browser: bila sebelumnya milik akun lain (berganti login), pindahkan.
    await this.prisma.pushSubscription.upsert({
      where: { endpoint: input.endpoint },
      create: {
        userId: actor.id,
        endpoint: input.endpoint,
        p256dh: input.keys.p256dh,
        auth: input.keys.auth,
        userAgent: userAgent?.slice(0, 300) ?? null,
      },
      update: {
        userId: actor.id,
        p256dh: input.keys.p256dh,
        auth: input.keys.auth,
        userAgent: userAgent?.slice(0, 300) ?? null,
      },
    });
    return this.preferences(actor);
  }

  async unsubscribePush(actor: AuthUser, endpoint: string) {
    await this.prisma.pushSubscription.deleteMany({ where: { endpoint, userId: actor.id } });
    return this.preferences(actor);
  }
}
