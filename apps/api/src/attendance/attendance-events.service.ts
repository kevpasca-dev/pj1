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

/** Peristiwa absensi untuk monitor real-time HR (T-06.15). */
export interface AttendanceEvent {
  companyId: string;
  employeeId: string | null;
  employeeName: string | null;
  logId: string;
  type: 'IN' | 'OUT';
  method: string;
  result: 'ACCEPTED' | 'REJECTED' | 'PENDING_REVIEW';
  status: string | null;
  rejectReason: string | null;
  occurredAt: string;
}

const CHANNEL_NAME = 'attendance:events';

/**
 * Bus peristiwa lintas instance API: publish lewat Redis, setiap instance meneruskan ke
 * koneksi SSE miliknya. Subscriber memakai koneksi Redis terpisah (mode subscribe).
 */
@Injectable()
export class AttendanceEventsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AttendanceEventsService.name);
  private readonly subject = new Subject<AttendanceEvent>();
  private subscriber: Redis | null = null;

  readonly events$ = this.subject.asObservable();

  /** Kanal pub/sub tidak diberi keyPrefix otomatis oleh ioredis → tambahkan sendiri. */
  private readonly channel: string;

  constructor(@Inject(REDIS) private readonly redis: Redis) {
    this.channel = `${redis.options.keyPrefix ?? ''}${CHANNEL_NAME}`;
  }

  async onModuleInit() {
    this.subscriber = this.redis.duplicate();
    this.subscriber.on('message', (_channel, message) => {
      try {
        this.subject.next(JSON.parse(message) as AttendanceEvent);
      } catch {
        this.logger.warn('Peristiwa absensi tidak valid diabaikan');
      }
    });
    await this.subscriber.subscribe(this.channel);
  }

  async onModuleDestroy() {
    this.subject.complete();
    await this.subscriber?.quit().catch(() => undefined);
  }

  async publish(event: AttendanceEvent): Promise<void> {
    try {
      await this.redis.publish(this.channel, JSON.stringify(event));
    } catch (error) {
      // Monitor real-time bersifat tambahan; absen tetap tersimpan walau publish gagal.
      this.logger.warn(`Gagal menyiarkan peristiwa absensi: ${(error as Error).message}`);
    }
  }
}
