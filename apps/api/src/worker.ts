/**
 * Proses worker antrean (T-12.02): `PROCESS_ROLE=worker node dist/worker.js`.
 * Tanpa server HTTP API; hanya endpoint health kecil di WORKER_HEALTH_PORT untuk orkestrator.
 */
import { createServer } from 'node:http';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module.js';
import type { Env } from './config/env.js';
import { HealthService } from './health/health.service.js';

process.env.PROCESS_ROLE ??= 'worker';
if (process.env.PROCESS_ROLE === 'api') {
  throw new Error('dist/worker.js tidak boleh dijalankan dengan PROCESS_ROLE=api');
}

const app = await NestFactory.createApplicationContext(AppModule, { bufferLogs: true });
app.useLogger(app.get(Logger));
app.enableShutdownHooks();

const logger = app.get(Logger);
const config = app.get<ConfigService<Env, true>>(ConfigService);
const health = app.get(HealthService);
const port = config.get('WORKER_HEALTH_PORT', { infer: true });

const server = createServer((req, res) => {
  const path = req.url?.split('?')[0];
  if (path === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"status":"ok"}');
    return;
  }
  if (path === '/health/ready') {
    void health.readiness().then((result) => {
      res
        .writeHead(result.status === 'ok' ? 200 : 503, { 'Content-Type': 'application/json' })
        .end(JSON.stringify(result));
    });
    return;
  }
  res.writeHead(404).end();
});
server.listen(port, () => logger.log(`Worker antrean berjalan; health di :${port}`, 'Worker'));

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => server.close());
}
