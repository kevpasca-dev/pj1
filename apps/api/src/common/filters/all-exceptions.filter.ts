import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { SentryExceptionCaptured } from '@sentry/nestjs';
import type { ApiError } from '@hris/shared';
import type { Request } from 'express';

/** Kode error yang stabil untuk dipakai frontend (bukan pesan yang bisa berubah). */
const STATUS_CODE_NAMES: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  422: 'UNPROCESSABLE_ENTITY',
  429: 'TOO_MANY_REQUESTS',
  500: 'INTERNAL_SERVER_ERROR',
  503: 'SERVICE_UNAVAILABLE',
};

/**
 * Mengubah semua exception menjadi format `ApiError` yang seragam.
 * Error tak terduga (bukan HttpException) dicatat lengkap di log, tetapi detailnya
 * tidak dikirim ke klien agar tidak membocorkan informasi internal.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  constructor(private readonly httpAdapterHost: HttpAdapterHost) {}

  // Kirim error tak terduga ke Sentry (HttpException 4xx diabaikan SDK); no-op tanpa SENTRY_DSN.
  @SentryExceptionCaptured()
  catch(exception: unknown, host: ArgumentsHost): void {
    const { httpAdapter } = this.httpAdapterHost;
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<Request & { id?: string }>();

    const statusCode =
      exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;

    let message = 'Terjadi kesalahan pada server';
    let code = STATUS_CODE_NAMES[statusCode] ?? 'ERROR';
    let details: unknown;

    if (exception instanceof HttpException) {
      const body = exception.getResponse();
      if (typeof body === 'string') {
        message = body;
      } else if (body && typeof body === 'object') {
        const record = body as Record<string, unknown>;
        if (Array.isArray(record.message)) {
          // Error validasi: daftar pesan per field.
          message = 'Validasi gagal';
          details = record.message;
        } else if (typeof record.message === 'string') {
          message = record.message;
        }
        if (typeof record.code === 'string') code = record.code;
        if (record.details !== undefined) details = record.details;
      }
    } else {
      this.logger.error(exception instanceof Error ? exception.stack : String(exception));
    }

    const payload: ApiError = {
      success: false,
      error: { statusCode, code, message, ...(details !== undefined ? { details } : {}) },
      path: httpAdapter.getRequestUrl(request) as string,
      timestamp: new Date().toISOString(),
      ...(request.id ? { requestId: String(request.id) } : {}),
    };

    httpAdapter.reply(ctx.getResponse(), payload, statusCode);
  }
}
