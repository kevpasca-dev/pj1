import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { MetricsService } from './metrics.service.js';

describe('MetricsService', () => {
  it('menghitung absen per hasil, alasan tolak, dan skor', async () => {
    const m = new MetricsService();
    m.observeAttendance({
      type: 'IN',
      method: 'FACE',
      result: 'ACCEPTED',
      faceScore: 0.82,
      livenessScore: 0.9,
    });
    m.observeAttendance({
      type: 'IN',
      method: 'FACE',
      result: 'REJECTED',
      reason: 'FACE_MISMATCH',
      faceScore: 0.31,
    });
    m.observeAttendance({ type: 'OUT', method: 'PIN', result: 'PENDING_REVIEW' });
    const text = await m.registry.metrics();
    expect(text).toContain(
      'hris_attendance_attempts_total{type="IN",method="FACE",result="ACCEPTED"} 1',
    );
    expect(text).toContain(
      'hris_attendance_rejections_total{method="FACE",reason="FACE_MISMATCH"} 1',
    );
    expect(text).toContain('hris_face_match_score_count{result="REJECTED"} 1');
    expect(text).toContain('hris_liveness_score_count{result="ACCEPTED"} 1');
    expect(text).not.toContain('hris_face_match_score_count{result="PENDING_REVIEW"}');
  });

  it('middleware HTTP memakai pola rute; 404 digabung jadi "unmatched"', async () => {
    const m = new MetricsService();
    const mw = m.httpMiddleware();
    const fire = (req: object, status: number) => {
      const res = Object.assign(new EventEmitter(), { statusCode: status });
      mw(req as never, res as never, () => undefined);
      res.emit('finish');
    };
    fire({ method: 'GET', baseUrl: '/api/v1/employees', route: { path: '/:id' } }, 200);
    fire({ method: 'GET', baseUrl: '', url: '/acak-123' }, 404);
    const text = await m.registry.metrics();
    expect(text).toContain('route="/api/v1/employees/:id",status="200"');
    expect(text).toContain('route="unmatched",status="404"');
  });

  it('metrik antrean dari provider; Redis gagal tidak memutus ekspor', async () => {
    const m = new MetricsService();
    m.setQueueCountsProvider(async () => ({ 'report-export': { waiting: 2, failed: 1 } }));
    expect(await m.registry.metrics()).toContain(
      'hris_queue_jobs{queue="report-export",state="waiting"} 2',
    );
    m.setQueueCountsProvider(async () => {
      throw new Error('redis mati');
    });
    expect(await m.registry.metrics()).toContain('hris_http_request_duration_seconds');
  });
});
