import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import { ApiOkResponse, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Response } from 'express';
import { SkipAudit } from '../audit/audit.decorators.js';
import { Public } from '../auth/decorators.js';
import { HealthService } from './health.service.js';

/**
 * T-12.05: `/health` = liveness (proses hidup, tanpa dependensi), `/health/ready` = readiness
 * (DB, Redis, model wajah). Dipakai healthcheck Docker/Caddy dan monitoring.
 */
@ApiTags('Health')
@Public()
@SkipThrottle()
@SkipAudit()
@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Get()
  @ApiOkResponse({ description: 'Proses berjalan' })
  live() {
    return {
      status: 'ok',
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    };
  }

  @Get('ready')
  @ApiOkResponse({ description: 'Siap menerima trafik' })
  @ApiServiceUnavailableResponse({ description: 'Dependensi belum siap' })
  async ready(@Res({ passthrough: true }) res: Response) {
    const result = await this.health.readiness();
    if (result.status !== 'ok') res.status(HttpStatus.SERVICE_UNAVAILABLE);
    return result;
  }
}
