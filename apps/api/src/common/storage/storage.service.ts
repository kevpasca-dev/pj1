import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Global, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.js';

export type Bucket = 'documents' | 'attendance';

export interface ObjectInfo {
  sizeBytes: number;
  contentType: string | undefined;
}

/**
 * Akses object storage S3-compatible (SeaweedFS di docker compose, atau S3 terkelola).
 * File diunggah/diunduh browser langsung lewat presigned URL sehingga tidak membebani API.
 */
@Injectable()
export class StorageService implements OnApplicationShutdown {
  private readonly client: S3Client;
  private readonly buckets: Record<Bucket, string>;

  constructor(config: ConfigService<Env, true>) {
    this.client = new S3Client({
      endpoint: config.get('S3_ENDPOINT', { infer: true }),
      region: config.get('S3_REGION', { infer: true }),
      credentials: {
        accessKeyId: config.get('S3_ACCESS_KEY', { infer: true }),
        secretAccessKey: config.get('S3_SECRET_KEY', { infer: true }),
      },
      // SeaweedFS/MinIO memakai path-style (http://host:9000/bucket/key).
      forcePathStyle: true,
      // Jangan menambahkan checksum otomatis ke presigned URL (tidak didukung semua server S3).
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
    this.buckets = {
      documents: config.get('S3_BUCKET_DOCUMENTS', { infer: true }),
      attendance: config.get('S3_BUCKET_ATTENDANCE', { infer: true }),
    };
  }

  /** URL untuk PUT langsung dari browser. Content-Type & panjang ikut ditandatangani. */
  presignUpload(
    bucket: Bucket,
    key: string,
    contentType: string,
    sizeBytes: number,
    expiresInSec = 300,
  ) {
    return getSignedUrl(
      this.client,
      new PutObjectCommand({
        Bucket: this.buckets[bucket],
        Key: key,
        ContentType: contentType,
        ContentLength: sizeBytes,
      }),
      { expiresIn: expiresInSec, signableHeaders: new Set(['content-type', 'content-length']) },
    );
  }

  /** URL unduhan sementara; `fileName` dipakai sebagai nama file saat disimpan. */
  presignDownload(bucket: Bucket, key: string, fileName: string, expiresInSec = 300) {
    const safeName = fileName.replace(/["\\\r\n]/g, '_');
    return getSignedUrl(
      this.client,
      new GetObjectCommand({
        Bucket: this.buckets[bucket],
        Key: key,
        ResponseContentDisposition: `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      }),
      { expiresIn: expiresInSec },
    );
  }

  /** Info objek, atau null bila belum ada (mis. unggahan belum selesai). */
  async head(bucket: Bucket, key: string): Promise<ObjectInfo | null> {
    try {
      const result = await this.client.send(
        new HeadObjectCommand({ Bucket: this.buckets[bucket], Key: key }),
      );
      return { sizeBytes: result.ContentLength ?? 0, contentType: result.ContentType };
    } catch (error) {
      if (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404)
        return null;
      throw error;
    }
  }

  /** Unggah objek dari server (mis. foto wajah untuk ditinjau HR). */
  async put(bucket: Bucket, key: string, body: Buffer, contentType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.buckets[bucket],
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );
  }

  /** URL baca sementara untuk ditampilkan langsung (mis. di tag <img>). */
  presignView(bucket: Bucket, key: string, expiresInSec = 300) {
    return getSignedUrl(
      this.client,
      new GetObjectCommand({ Bucket: this.buckets[bucket], Key: key }),
      { expiresIn: expiresInSec },
    );
  }

  async delete(bucket: Bucket, key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.buckets[bucket], Key: key }));
  }

  onApplicationShutdown() {
    this.client.destroy();
  }
}

@Global()
@Module({ providers: [StorageService], exports: [StorageService] })
export class StorageModule {}
