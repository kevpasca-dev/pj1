import { BadRequestException, Injectable } from '@nestjs/common';
import { REQUEST_ATTACHMENT_MAX_BYTES, REQUEST_ATTACHMENT_MIME_TYPES } from '@hris/shared';
import { StorageService } from '../common/storage/storage.service.js';

export interface UploadedAttachment {
  mimetype: string;
  size: number;
  buffer: Buffer;
  originalname?: string;
}

const SIGNATURES: Record<
  (typeof REQUEST_ATTACHMENT_MIME_TYPES)[number],
  { ext: string; magic: number[] }
> = {
  'application/pdf': { ext: 'pdf', magic: [0x25, 0x50, 0x44, 0x46] },
  'image/jpeg': { ext: 'jpg', magic: [0xff, 0xd8, 0xff] },
  'image/png': { ext: 'png', magic: [0x89, 0x50, 0x4e, 0x47] },
};

/** Lampiran pengajuan cuti/koreksi: divalidasi (tipe, ukuran, tanda tangan file) lalu ke S3. */
@Injectable()
export class RequestAttachmentService {
  constructor(private readonly storage: StorageService) {}

  /** Lempar 400 bila file tidak valid; kembalikan ekstensi. */
  validate(file: UploadedAttachment): string {
    const signature = SIGNATURES[file.mimetype as keyof typeof SIGNATURES];
    const matches =
      !!signature && signature.magic.every((byte, index) => file.buffer[index] === byte);
    if (!matches) {
      throw new BadRequestException({
        message: 'Lampiran harus berupa PDF, JPG, atau PNG',
        code: 'INVALID_ATTACHMENT',
      });
    }
    if (
      file.size > REQUEST_ATTACHMENT_MAX_BYTES ||
      file.buffer.length > REQUEST_ATTACHMENT_MAX_BYTES
    ) {
      throw new BadRequestException({
        message: 'Ukuran lampiran maksimal 5 MB',
        code: 'ATTACHMENT_TOO_LARGE',
      });
    }
    return signature.ext;
  }

  async store(
    companyId: string,
    kind: 'leave' | 'correction',
    requestId: string,
    file: UploadedAttachment,
  ): Promise<string> {
    const ext = this.validate(file);
    const key = `requests/${companyId}/${kind}/${requestId}.${ext}`;
    await this.storage.put('documents', key, file.buffer, file.mimetype);
    return key;
  }

  async remove(key: string | null) {
    if (key) await this.storage.delete('documents', key).catch(() => undefined);
  }

  url(key: string | null, fileName: string) {
    if (!key) return Promise.resolve(null);
    const ext = key.split('.').pop() ?? 'bin';
    return this.storage.presignDownload('documents', key, `${fileName}.${ext}`);
  }
}
