import { randomUUID } from 'node:crypto';
import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import type { Redis } from 'ioredis';
import { LoggerModule } from 'nestjs-pino';
import { AttendanceModule } from './attendance/attendance.module.js';
import { RequestsModule } from './requests/requests.module.js';
import { ReportsModule } from './reports/reports.module.js';
import { AuditModule } from './audit/audit.module.js';
import { PrivacyModule } from './privacy/privacy.module.js';
import { AuthModule } from './auth/auth.module.js';
import { JwtAuthGuard } from './auth/guards/jwt-auth.guard.js';
import { PermissionsGuard } from './auth/guards/permissions.guard.js';
import { MailModule } from './common/mail/mail.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { REDIS, RedisModule } from './common/redis/redis.module.js';
import { RedisThrottlerStorage } from './common/throttle/redis-throttler.storage.js';
import { THROTTLER, clientIp, userOrIpTracker } from './common/throttle/trackers.js';
import { TokenService } from './auth/token.service.js';
import { StorageModule } from './common/storage/storage.service.js';
import { DevicesModule } from './devices/devices.module.js';
import { EmployeesModule } from './employees/employees.module.js';
import { OrganizationModule } from './organization/organization.module.js';
import { SchedulingModule } from './scheduling/scheduling.module.js';
import { FaceModule } from './face/face.module.js';
import { RolesModule } from './roles/roles.module.js';
import { UsersModule } from './users/users.module.js';
import { type Env, validateEnv } from './config/env.js';
import { HealthModule } from './health/health.module.js';
import { MetricsModule } from './metrics/metrics.module.js';
import { SentryModule } from '@sentry/nestjs/setup';
import { WorkerRegistrationService } from './common/process/worker-registration.service.js';
import { PrismaModule } from './prisma/prisma.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      envFilePath: ['.env.local', '.env'],
      validate: validateEnv,
    }),
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => {
        const isProduction = config.get('NODE_ENV', { infer: true }) === 'production';
        return {
          pinoHttp: {
            level: config.get('LOG_LEVEL', { infer: true }),
            // Pakai X-Request-Id dari proxy bila ada agar log dapat ditelusuri lintas layanan.
            genReqId: (req, res) => {
              const existing = req.headers['x-request-id'];
              const id = typeof existing === 'string' && existing ? existing : randomUUID();
              res.setHeader('X-Request-Id', id);
              return id;
            },
            // Jangan pernah mencatat kredensial, token, atau data wajah.
            redact: {
              paths: [
                'req.headers.authorization',
                'req.headers.cookie',
                'res.headers["set-cookie"]',
                'req.body.password',
                'req.body.currentPassword',
                'req.body.newPassword',
                'req.body.refreshToken',
                'req.body.token',
                'req.body.frames',
                'req.body.images',
              ],
              censor: '[REDACTED]',
            },
            autoLogging: {
              ignore: (req) => req.url?.startsWith('/api/v1/health') ?? false,
            },
            transport: isProduction
              ? undefined
              : {
                  target: 'pino-pretty',
                  options: { singleLine: true, translateTime: 'SYS:HH:MM:ss' },
                },
          },
        };
      },
    }),
    PrismaModule,
    RedisModule,
    MailModule,
    StorageModule,
    // Antrean job background (impor, laporan, dll.). BullMQ butuh koneksi Redis sendiri.
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => {
        const url = new URL(config.get('REDIS_URL', { infer: true }));
        return {
          connection: {
            host: url.hostname,
            port: Number(url.port || 6379),
            username: url.username || undefined,
            password: url.password ? decodeURIComponent(url.password) : undefined,
            db: url.pathname.length > 1 ? Number(url.pathname.slice(1)) : 0,
          },
          prefix: `${config.get('REDIS_KEY_PREFIX', { infer: true })}bull`,
        };
      },
      // Worker didaftarkan oleh WorkerRegistrationService sesuai PROCESS_ROLE.
      extraOptions: { manualRegistration: true },
    }),
    // Rate limit (T-02.07): `default` per pengguna login / per IP+akun di endpoint auth (lihat
    // trackers.ts), `ip` plafon kasar per IP. Endpoint auth punya batas lebih ketat (@Throttle).
    ThrottlerModule.forRootAsync({
      imports: [AuthModule],
      inject: [REDIS, TokenService, ConfigService],
      useFactory: (redis: Redis, tokens: TokenService, config: ConfigService<Env, true>) => ({
        throttlers: [
          {
            name: THROTTLER.default,
            ttl: 60_000,
            limit: config.get('RATE_LIMIT_PER_MINUTE', { infer: true }),
            getTracker: userOrIpTracker((token) => tokens.verifyAccessToken(token)),
          },
          {
            name: THROTTLER.ip,
            ttl: 60_000,
            limit: config.get('RATE_LIMIT_IP_PER_MINUTE', { infer: true }),
            getTracker: clientIp,
          },
        ],
        storage: new RedisThrottlerStorage(redis),
      }),
    }),
    NotificationsModule,
    // Harus paling awal di antara modul fitur agar span/trace terpasang (no-op tanpa SENTRY_DSN).
    SentryModule.forRoot(),
    MetricsModule,
    HealthModule,
    AuthModule,
    UsersModule,
    RolesModule,
    DevicesModule,
    OrganizationModule,
    SchedulingModule,
    FaceModule,
    AttendanceModule,
    RequestsModule,
    ReportsModule,
    AuditModule,
    PrivacyModule,
    EmployeesModule,
  ],
  providers: [
    WorkerRegistrationService,
    // Urutan penting: rate limit → autentikasi → otorisasi.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
  ],
})
export class AppModule {}
