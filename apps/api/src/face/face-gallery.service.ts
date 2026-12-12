import { Inject, Injectable, Logger } from '@nestjs/common';
import type { FaceStatus } from '@hris/database';
import { cosineSimilarity } from '@hris/shared';
import type { Redis } from 'ioredis';
import { REDIS } from '../common/redis/redis.module.js';
import { FaceCryptoService } from './face-crypto.service.js';
import { FACE_DB, type FaceDb } from './face-database.js';

export interface GalleryEntry {
  templateId: string;
  enrollmentId: string;
  employeeId: string;
  status: FaceStatus;
  embedding: Float32Array;
}

export interface GalleryMatch {
  employeeId: string;
  enrollmentId: string;
  similarity: number;
}

interface CacheItem {
  version: string;
  loadedAt: number;
  entries: GalleryEntry[];
}

/** Muat ulang paling lambat setiap 5 menit meski versi tidak berubah. */
const MAX_AGE_MS = 5 * 60_000;

/**
 * Galeri embedding per perusahaan untuk cek duplikasi (T-05.07) dan identifikasi 1:N kiosk.
 * Embedding disimpan terenkripsi, jadi pencarian dilakukan di memori setelah dekripsi
 * (bukan indeks pgvector). Versi galeri di Redis (`face:gallery:<companyId>`) dinaikkan
 * setiap ada perubahan, sehingga semua instance API memuat ulang cache-nya.
 */
@Injectable()
export class FaceGalleryService {
  private readonly logger = new Logger(FaceGalleryService.name);
  private readonly cache = new Map<string, CacheItem>();

  constructor(
    @Inject(FACE_DB) private readonly faceDb: FaceDb,
    private readonly crypto: FaceCryptoService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  private versionKey(companyId: string) {
    return `face:gallery:${companyId}`;
  }

  private async version(companyId: string): Promise<string> {
    try {
      return (await this.redis.get(this.versionKey(companyId))) ?? '0';
    } catch {
      return 'redis-unavailable';
    }
  }

  /** Tandai galeri perusahaan berubah (panggil setelah enrollment/review/reset). */
  async invalidate(companyId: string): Promise<void> {
    this.cache.delete(companyId);
    try {
      await this.redis.incr(this.versionKey(companyId));
    } catch (error) {
      this.logger.warn(`Gagal menaikkan versi galeri wajah: ${(error as Error).message}`);
    }
  }

  async entries(companyId: string): Promise<GalleryEntry[]> {
    const version = await this.version(companyId);
    const cached = this.cache.get(companyId);
    if (cached && cached.version === version && Date.now() - cached.loadedAt < MAX_AGE_MS) {
      return cached.entries;
    }
    const rows = await this.faceDb.faceTemplate.findMany({
      where: {
        employee: { companyId, deletedAt: null },
        enrollment: { status: { in: ['ACTIVE', 'PENDING'] } },
      },
      select: {
        id: true,
        employeeId: true,
        enrollmentId: true,
        keyId: true,
        embeddingEnc: true,
        enrollment: { select: { status: true } },
      },
    });
    const entries: GalleryEntry[] = [];
    for (const row of rows) {
      if (!this.crypto.canDecrypt(row.keyId)) {
        this.logger.warn(
          `Template ${row.id} dienkripsi kunci yang tidak tersedia (${row.keyId}); dilewati`,
        );
        continue;
      }
      try {
        entries.push({
          templateId: row.id,
          enrollmentId: row.enrollmentId,
          employeeId: row.employeeId,
          status: row.enrollment.status,
          embedding: this.crypto.decrypt(
            row.embeddingEnc,
            FaceCryptoService.aad(row.id, row.employeeId),
            row.keyId,
          ),
        });
      } catch {
        this.logger.error(`Template ${row.id} gagal didekripsi (data rusak atau dipindahkan)`);
      }
    }
    this.cache.set(companyId, { version, loadedAt: Date.now(), entries });
    return entries;
  }

  /** Karyawan dengan wajah paling mirip (satu hasil terbaik per karyawan), urut menurun. */
  async findSimilar(
    companyId: string,
    probe: Float32Array,
    options: { excludeEmployeeId?: string; statuses?: FaceStatus[]; limit?: number } = {},
  ): Promise<GalleryMatch[]> {
    const statuses = options.statuses ?? ['ACTIVE', 'PENDING'];
    const best = new Map<string, GalleryMatch>();
    for (const entry of await this.entries(companyId)) {
      if (entry.employeeId === options.excludeEmployeeId) continue;
      if (!statuses.includes(entry.status)) continue;
      if (entry.embedding.length !== probe.length) continue;
      const similarity = cosineSimilarity(probe, entry.embedding);
      const current = best.get(entry.employeeId);
      if (!current || similarity > current.similarity) {
        best.set(entry.employeeId, {
          employeeId: entry.employeeId,
          enrollmentId: entry.enrollmentId,
          similarity,
        });
      }
    }
    return [...best.values()]
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, options.limit ?? 5);
  }
}
