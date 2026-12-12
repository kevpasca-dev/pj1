import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';

export interface PushTarget {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface PushVapid {
  subject: string;
  publicKey: string;
  privateKey: string;
}

/** Pengirim push (diganti tiruan di e2e). Melempar error dengan `statusCode` bila gagal. */
export interface PushSender {
  send(target: PushTarget, payload: string, vapid: PushVapid): Promise<void>;
}

export const PUSH_SENDER = Symbol('PUSH_SENDER');

/** Pengirim nyata memakai pustaka `web-push` (enkripsi aes128gcm + header VAPID). */
export const webPushSender: PushSender = {
  async send(target, payload, vapid) {
    const { sendNotification } = await import('web-push');
    await sendNotification(target, payload, {
      vapidDetails: vapid,
      TTL: 24 * 60 * 60,
      urgency: 'normal',
    });
  },
};

export interface PushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
}

/** Web Push ke semua perangkat pengguna (T-08.08); langganan kedaluwarsa (404/410) dihapus. */
@Injectable()
export class PushService {
  private readonly logger = new Logger(PushService.name);
  private readonly vapid: PushVapid | null;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(PUSH_SENDER) private readonly sender: PushSender,
    config: ConfigService<Env, true>,
  ) {
    const publicKey = config.get('VAPID_PUBLIC_KEY', { infer: true });
    const privateKey = config.get('VAPID_PRIVATE_KEY', { infer: true });
    this.vapid =
      publicKey && privateKey
        ? { publicKey, privateKey, subject: config.get('VAPID_SUBJECT', { infer: true }) }
        : null;
  }

  get enabled() {
    return this.vapid !== null;
  }

  get publicKey() {
    return this.vapid?.publicKey ?? null;
  }

  async sendToUsers(userIds: string[], payload: PushPayload): Promise<number> {
    if (!this.vapid || !userIds.length) return 0;
    const subscriptions = await this.prisma.pushSubscription.findMany({
      where: { userId: { in: userIds } },
      select: { id: true, endpoint: true, p256dh: true, auth: true },
    });
    const body = JSON.stringify(payload);
    let sent = 0;
    const expired: string[] = [];
    const used: string[] = [];
    await Promise.all(
      subscriptions.map(async (sub) => {
        try {
          await this.sender.send(
            { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
            body,
            this.vapid!,
          );
          sent++;
          used.push(sub.id);
        } catch (error) {
          const status = (error as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) expired.push(sub.id);
          else this.logger.warn(`Push gagal (${status ?? '-'}): ${(error as Error).message}`);
        }
      }),
    );
    if (expired.length) {
      await this.prisma.pushSubscription.deleteMany({ where: { id: { in: expired } } });
    }
    if (used.length) {
      await this.prisma.pushSubscription.updateMany({
        where: { id: { in: used } },
        data: { lastUsedAt: new Date() },
      });
    }
    return sent;
  }
}
