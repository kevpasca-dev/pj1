import {
  type INestApplication,
  StandardSchemaValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpAdapterHost, Reflector } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { API_PREFIX, API_VERSION } from '@hris/shared';
import helmet from 'helmet';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter.js';
import { TransformResponseInterceptor } from './common/interceptors/transform-response.interceptor.js';
import type { Env } from './config/env.js';
import { MetricsService } from './metrics/metrics.service.js';

/**
 * Konfigurasi global aplikasi. Dipisah dari main.ts agar e2e test memakai
 * pengaturan yang persis sama dengan produksi.
 */
export function configureApp(app: INestApplication): void {
  const config = app.get<ConfigService<Env, true>>(ConfigService);

  // IP klien dari X-Forwarded-For hanya dipercaya dari proxy yang dikenal (dipakai rate limit & log).
  const trustProxy = config.get('TRUST_PROXY', { infer: true });
  app.getHttpAdapter().getInstance().set('trust proxy', parseTrustProxy(trustProxy));

  // Durasi & status HTTP untuk Prometheus (T-12.06).
  app.use(app.get(MetricsService).httpMiddleware());
  app.use(helmet());
  app.enableCors({
    origin: config.get('CORS_ORIGINS', { infer: true }),
    credentials: true,
  });

  // Semua endpoint: /api/v1/...
  app.setGlobalPrefix(API_PREFIX);
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: API_VERSION });

  // Validasi input memakai skema zod (Standard Schema) dari @hris/shared:
  //   @Body({ schema: loginSchema }) body: LoginInput
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  app.useGlobalFilters(new AllExceptionsFilter(app.get(HttpAdapterHost)));
  app.useGlobalInterceptors(new TransformResponseInterceptor(app.get(Reflector)));

  app.enableShutdownHooks();

  if (config.get('SWAGGER_ENABLED', { infer: true })) {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('HRIS Absensi Wajah API')
        .setDescription('REST API HRIS dengan absensi pengenalan wajah')
        .setVersion(API_VERSION)
        .addBearerAuth()
        .build(),
    );
    SwaggerModule.setup(`${API_PREFIX}/docs`, app, document);
  }
}

/** "true"/"false"/angka jumlah hop/daftar subnet → nilai Express "trust proxy". */
export function parseTrustProxy(value: string): boolean | number | string {
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (/^\d+$/.test(value)) return Number(value);
  return value;
}
