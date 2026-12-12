import { timingSafeEqual } from 'node:crypto';
import { Controller, Get, Headers, Res, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Response } from 'express';
import { SkipAudit } from '../audit/audit.decorators.js';
import { Public } from '../auth/decorators.js';
import type { Env } from '../config/env.js';
import { MetricsService } from './metrics.service.js';

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/**
 * `GET /api/v1/metrics` untuk Prometheus. Wajib `Authorization: Bearer <METRICS_TOKEN>`; tanpa
 * METRICS_TOKEN endpoint dimatikan (404). Juga tidak diekspos lewat Caddy.
 */
@ApiExcludeController()
@Public()
@SkipThrottle()
@SkipAudit()
@Controller('metrics')
export class MetricsController {
  constructor(
    private readonly metrics: MetricsService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  @Get()
  async scrape(@Headers('authorization') authorization: string | undefined, @Res() res: Response) {
    const token = this.config.get('METRICS_TOKEN', { infer: true });
    if (!token) {
      res.status(404).end();
      return;
    }
    if (!authorization || !same(authorization, `Bearer ${token}`)) {
      throw new UnauthorizedException({
        message: 'Token metrik tidak valid',
        code: 'UNAUTHENTICATED',
      });
    }
    res.setHeader('Content-Type', this.metrics.registry.contentType);
    res.end(await this.metrics.registry.metrics());
  }
}
