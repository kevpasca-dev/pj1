import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
  SetMetadata,
  StreamableFile,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { ApiSuccess, Paginated } from '@hris/shared';
import { type Observable, map } from 'rxjs';

export const SKIP_TRANSFORM_KEY = 'skipResponseTransform';

/** Lewati pembungkus respons (mis. untuk unduhan berkas atau streaming). */
export const SkipResponseTransform = () => SetMetadata(SKIP_TRANSFORM_KEY, true);

function isPaginated(value: unknown): value is Paginated<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    Array.isArray((value as Paginated<unknown>).items) &&
    typeof (value as Paginated<unknown>).meta === 'object'
  );
}

/**
 * Membungkus semua respons sukses menjadi `{ success: true, data, meta? }`.
 * Handler cukup mengembalikan data; hasil `Paginated` otomatis dipecah menjadi `data` + `meta`.
 */
@Injectable()
export class TransformResponseInterceptor<T> implements NestInterceptor<T, ApiSuccess<unknown>> {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler<T>): Observable<ApiSuccess<unknown>> {
    const skip = this.reflector.getAllAndOverride<boolean>(SKIP_TRANSFORM_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (skip || context.getType() !== 'http') {
      return next.handle() as Observable<ApiSuccess<unknown>>;
    }

    return next.handle().pipe(
      map((data) => {
        // Berkas unduhan dikirim apa adanya.
        if (data instanceof StreamableFile) return data as unknown as ApiSuccess<unknown>;
        if (isPaginated(data)) {
          return { success: true as const, data: data.items, meta: data.meta };
        }
        return { success: true as const, data: data ?? null };
      }),
    );
  }
}
