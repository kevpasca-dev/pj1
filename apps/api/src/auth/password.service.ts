import { Injectable } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';

/** Parameter minimum OWASP untuk Argon2id: memori 19 MiB, 2 iterasi, 1 thread. */
const ARGON2_OPTIONS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

@Injectable()
export class PasswordService {
  /** Hash acak untuk menyamakan waktu respons saat pengguna tidak ditemukan. */
  private dummyHash: Promise<string> | null = null;

  hash(password: string): Promise<string> {
    return hash(password, ARGON2_OPTIONS);
  }

  async verify(passwordHash: string, password: string): Promise<boolean> {
    try {
      return await verify(passwordHash, password);
    } catch {
      // Hash rusak/format tidak dikenal → anggap tidak cocok.
      return false;
    }
  }

  /**
   * Jalankan verifikasi palsu agar login dengan email yang tidak terdaftar memakan
   * waktu yang sama dengan password salah (mencegah enumerasi akun lewat timing).
   */
  async verifyDummy(password: string): Promise<void> {
    this.dummyHash ??= this.hash('dummy-password-untuk-penyamaan-waktu');
    await this.verify(await this.dummyHash, password);
  }
}
