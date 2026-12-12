import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import type { Redis } from 'ioredis';
import { Subject } from 'rxjs';
import { REDIS } from '../common/redis/redis.module.js';

export interface NotificationDto {
  id: string;
  type: string;
  title: string;
  body: string;
  data: Record<string, unknown> | null;
  readAt: Date | string | null;
  createdAt: Date | string;
}

/** Notifikasi baru untuk satu pengguna (diteruskan ke koneksi SSE miliknya). */
export interface NotificationEvent {
  userId: string;
  notification: NotificationDto;
}

const CHANNEL_NAME = 'notifications:events';

/** Bus notifikasi lintas instance API (Redis pub/sub), pola sama dengan monitor absensi. */
@Injectable()
export class NotificationEventsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationEventsService.name);
  private readonly subject = new Subject<NotificationEvent>();
  private subscriber: Redis | null = null;
  private readonly channel: string;

  readonly events$ = this.subject.asObservable();

  constructor(@Inject(REDIS) private readonly redis: Redis) {
    this.channel = `${redis.options.keyPrefix ?? ''}${CHANNEL_NAME}`;
  }

  async onModuleInit() {
    this.subscriber = this.redis.duplicate();
    this.subscriber.on('message', (_channel, message) => {
      try {
        this.subject.next(JSON.parse(message) as NotificationEvent);
      } catch {
        this.logger.warn('Peristiwa notifikasi tidak valid diabaikan');
      }
    });
    await this.subscriber.subscribe(this.channel);
  }

  async onModuleDestroy() {
    this.subject.complete();
    await this.subscriber?.quit().catch(() => undefined);
  }

  async publish(events: NotificationEvent[]): Promise<void> {
    if (!events.length) return;
    try {
      const pipeline = this.redis.pipeline();
      for (const event of events) pipeline.publish(this.channel, JSON.stringify(event));
      await pipeline.exec();
    } catch (error) {
      this.logger.warn(`Gagal menyiarkan notifikasi: ${(error as Error).message}`);
    }
  }
}
