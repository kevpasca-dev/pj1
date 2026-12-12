import { Prisma } from './generated/prisma/client.js';

/** Model yang memiliki kolom `deletedAt` (soft delete). */
export const SOFT_DELETE_MODELS = [
  'WorkLocation',
  'Department',
  'Position',
  'User',
  'Employee',
  'Shift',
  'WorkSchedule',
  'LeaveType',
] as const satisfies readonly Prisma.ModelName[];

export type SoftDeleteModel = (typeof SOFT_DELETE_MODELS)[number];

const softDeleteModels = new Set<string>(SOFT_DELETE_MODELS);

/** Operasi baca yang otomatis menyaring baris yang sudah dihapus. */
const READ_OPERATIONS = new Set([
  'findUnique',
  'findUniqueOrThrow',
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'count',
  'aggregate',
  'groupBy',
]);

export function isSoftDeleteModel(model: string | undefined): model is SoftDeleteModel {
  return model !== undefined && softDeleteModels.has(model);
}

/**
 * Tambahkan `deletedAt: null` ke klausa `where` kecuali pemanggil sudah menentukan
 * `deletedAt` sendiri. Untuk ikut membaca data terhapus, tulis `where: { deletedAt: undefined }`
 * — atau `{ deletedAt: { not: null } }` untuk hanya data terhapus.
 */
export function applySoftDeleteFilter<T extends { where?: Record<string, unknown> }>(args: T): T {
  const where = args.where ?? {};
  if ('deletedAt' in where) return args;
  return { ...args, where: { ...where, deletedAt: null } };
}

/**
 * Ekstensi Prisma Client: semua operasi baca pada model soft delete otomatis
 * mengabaikan baris dengan `deletedAt` terisi.
 *
 * Batasan: relasi yang dimuat lewat `include`/`select` tidak ikut disaring —
 * tambahkan `where: { deletedAt: null }` pada relasi tersebut bila perlu.
 * Untuk menghapus, gunakan `update({ data: softDeleteData() })`, bukan `delete()`.
 */
export const softDeleteExtension = Prisma.defineExtension({
  name: 'soft-delete',
  query: {
    $allModels: {
      async $allOperations({ model, operation, args, query }) {
        if (isSoftDeleteModel(model) && READ_OPERATIONS.has(operation)) {
          return query(applySoftDeleteFilter(args as { where?: Record<string, unknown> }));
        }
        return query(args);
      },
    },
  },
});

/** Data untuk menandai baris sebagai terhapus. */
export function softDeleteData(at: Date = new Date()): { deletedAt: Date } {
  return { deletedAt: at };
}
