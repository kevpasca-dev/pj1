import { Injectable } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from '@prometheus-io/client';

export type QueueCounts = Record<string, Record<string, number>>;
export type QueueCountsProvider = () => Promise<QueueCounts>;

export interface AttendanceObservation {
  type: string;
  method: string;
  result: 'ACCEPTED' | 'PENDING_REVIEW' | 'REJECTED';
  reason?: string | null;
  faceScore?: number | null;
  livenessScore?: number | null;
}

const SCORE_BUCKETS = [0.2, 0.3, 0.4, 0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 1];

/**
 * Metrik Prometheus (T-12.06): latensi & error HTTP, jumlah absen per hasil/metode, distribusi
 * skor wajah & liveness, alasan penolakan, dan antrean BullMQ. Label dibatasi (pola rute, bukan
 * URL mentah; tanpa ID karyawan) agar kardinalitas tetap kecil dan tanpa data pribadi.
 */
@Injectable()
export class MetricsService {
  readonly registry = new Registry();
  private queueCounts?: QueueCountsProvider;

  private readonly httpDuration = new Histogram({
    name: 'hris_http_request_duration_seconds',
    help: 'Durasi permintaan HTTP API',
    labelNames: ['method', 'route', 'status'] as const,
    buckets: [0.025, 0.05, 0.1, 0.2, 0.3, 0.5, 0.75, 1, 1.5, 2.5, 5, 10],
    registers: [this.registry],
  });

  private readonly checkins = new Counter({
    name: 'hris_attendance_attempts_total',
    help: 'Percobaan absen per jenis, metode, dan hasil',
    labelNames: ['type', 'method', 'result'] as const,
    registers: [this.registry],
  });

  private readonly rejections = new Counter({
    name: 'hris_attendance_rejections_total',
    help: 'Absen ditolak per alasan',
    labelNames: ['method', 'reason'] as const,
    registers: [this.registry],
  });

  private readonly faceScore = new Histogram({
    name: 'hris_face_match_score',
    help: 'Skor kecocokan wajah (cosine) per hasil absen',
    labelNames: ['result'] as const,
    buckets: SCORE_BUCKETS,
    registers: [this.registry],
  });

  private readonly livenessScore = new Histogram({
    name: 'hris_liveness_score',
    help: 'Skor liveness per hasil absen',
    labelNames: ['result'] as const,
    buckets: SCORE_BUCKETS,
    registers: [this.registry],
  });

  constructor() {
    collectDefaultMetrics({ register: this.registry, prefix: 'hris_' });
    const provider = () => this.queueCounts;
    new Gauge({
      name: 'hris_queue_jobs',
      help: 'Jumlah job BullMQ per antrean dan status',
      labelNames: ['queue', 'state'] as const,
      registers: [this.registry],
      async collect() {
        const load = provider();
        if (!load) return;
        this.reset();
        try {
          for (const [queue, counts] of Object.entries(await load())) {
            for (const [state, value] of Object.entries(counts)) this.set({ queue, state }, value);
          }
        } catch {
          // Redis tidak tersedia: metrik antrean dilewati, sisanya tetap diekspor.
        }
      },
    });
  }

  setQueueCountsProvider(provider: QueueCountsProvider) {
    this.queueCounts = provider;
  }

  observeAttendance(o: AttendanceObservation) {
    this.checkins.inc({ type: o.type, method: o.method, result: o.result });
    if (o.result === 'REJECTED') {
      this.rejections.inc({ method: o.method, reason: o.reason ?? 'UNKNOWN' });
    }
    if (typeof o.faceScore === 'number') this.faceScore.observe({ result: o.result }, o.faceScore);
    if (typeof o.livenessScore === 'number') {
      this.livenessScore.observe({ result: o.result }, o.livenessScore);
    }
  }

  /** Middleware Express: catat durasi per pola rute (mis. `/api/v1/employees/:id`). */
  httpMiddleware() {
    return (req: Request, res: Response, next: NextFunction) => {
      const end = this.httpDuration.startTimer();
      res.on('finish', () => {
        const pattern = (req.route as { path?: string } | undefined)?.path;
        // Rute tak dikenal (404) digabung agar URL acak tidak menambah deret waktu.
        const route = pattern ? `${req.baseUrl}${pattern}` : 'unmatched';
        if (route.endsWith('/metrics')) return;
        end({ method: req.method, route, status: String(res.statusCode) });
      });
      next();
    };
  }
}
