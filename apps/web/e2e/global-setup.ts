import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { FAKE_VIDEO, FIXTURE_FILE, HQ, STATE_DIR } from './support/env';
import { writeFakeVideo } from './support/fake-video';

export interface E2EFixture {
  run: string;
  companyId: string;
  /** Password acak per run (bukan password seed demo); hanya ada di berkas state yang di-gitignore. */
  password: string;
  pin: string;
  users: Record<'hr' | 'manager' | 'staff', { email: string; name: string; employeeId: string }>;
  leaveTypeName: string;
}

/** Siapkan video kamera palsu & data uji (lihat `support/create-fixture.mjs`). */
export default async function globalSetup() {
  mkdirSync(STATE_DIR, { recursive: true });
  writeFakeVideo(FAKE_VIDEO);
  execFileSync(
    process.execPath,
    [
      resolve('e2e/support/create-fixture.mjs'),
      FIXTURE_FILE,
      String(HQ.latitude),
      String(HQ.longitude),
    ],
    { stdio: 'inherit', env: process.env },
  );
}
