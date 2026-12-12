import { SetMetadata } from '@nestjs/common';

export const AUDIT_KEY = 'audit:options';
export const SKIP_AUDIT_KEY = 'audit:skip';

export interface AuditOptions {
  /** Nama aksi, mis. "employee.document_download". Default `<entitas>.<nama handler>`. */
  action?: string;
  /** Entitas, mis. "employee". Default dari segmen pertama path route. */
  entity?: string;
  /** Nama parameter route yang berisi id entitas (default `id`). */
  idParam?: string;
}

/**
 * Tandai endpoint untuk audit log (T-10.01). Semua request yang mengubah data (POST/PUT/
 * PATCH/DELETE) oleh pengguna login sudah diaudit otomatis; pakai dekorator ini untuk
 * menamai aksinya atau untuk mengaudit pembacaan data sensitif (GET).
 */
export const Audit = (options: AuditOptions = {}) => SetMetadata(AUDIT_KEY, options);

/** Jangan catat endpoint ini (mis. absen biasa yang sudah tercatat di attendance_logs). */
export const SkipAudit = () => SetMetadata(SKIP_AUDIT_KEY, true);
