import type { ExtendedPrismaClient } from '@hris/database';

/*
 * Token DI untuk Prisma Client (sudah termasuk ekstensi soft delete).
 * Kelas abstrak + interface dengan nama sama → bisa dipakai sebagai token NestJS
 * sekaligus memberi tipe lengkap client:
 *
 *   constructor(private readonly prisma: PrismaService) {}
 *   this.prisma.employee.findMany(...)
 *
 * Declaration merging di sini disengaja: kelasnya kosong dan tidak pernah
 * di-instansiasi; nilai sebenarnya disediakan oleh factory di PrismaModule.
 */
/* eslint-disable @typescript-eslint/no-unsafe-declaration-merging, @typescript-eslint/no-empty-object-type */
export abstract class PrismaService {}
export interface PrismaService extends ExtendedPrismaClient {}
/* eslint-enable @typescript-eslint/no-unsafe-declaration-merging, @typescript-eslint/no-empty-object-type */
