/**
 * Inisialisasi produksi (T-12.10): perusahaan pertama + akun Super Admin. Hanya bisa dijalankan
 * sekali (ditolak bila Super Admin sudah ada). Data demo TIDAK dibuat.
 *
 *   docker compose ... run --rm \
 *     -e BOOTSTRAP_COMPANY_NAME="PT Contoh" -e BOOTSTRAP_COMPANY_CODE=CONTOH \
 *     -e BOOTSTRAP_ADMIN_EMAIL=admin@contoh.co.id api node dist/cli/bootstrap.js
 *
 * Password awal acak dan TIDAK ditampilkan: admin mengaturnya lewat "Lupa password" di halaman
 * login (sekaligus menguji SMTP). Bila SMTP belum siap, tambahkan BOOTSTRAP_PRINT_PASSWORD=1 untuk
 * menampilkan password sementara sekali di terminal, lalu segera ganti setelah login.
 */
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createPrismaClient, syncPermissionsAndSystemRoles } from '@hris/database';
import { Role } from '@hris/shared';
import { hash } from '@node-rs/argon2';
import { z } from 'zod';

for (const file of ['.env.local', '.env']) if (existsSync(file)) process.loadEnvFile(file);

const input = z
  .object({
    DATABASE_URL: z.string().min(1, 'DATABASE_URL wajib diisi'),
    BOOTSTRAP_COMPANY_NAME: z.string().trim().min(2).max(150),
    BOOTSTRAP_COMPANY_CODE: z
      .string()
      .trim()
      .regex(/^[A-Z0-9_-]{2,30}$/, '2–30 huruf besar/angka/-/_'),
    BOOTSTRAP_TIMEZONE: z.string().default('Asia/Jakarta'),
    BOOTSTRAP_ADMIN_EMAIL: z.string().trim().toLowerCase().email('email tidak valid'),
    BOOTSTRAP_PRINT_PASSWORD: z.enum(['0', '1']).default('0'),
  })
  .safeParse(process.env);

if (!input.success) {
  console.error(input.error.issues.map((i) => `- ${i.path.join('.')}: ${i.message}`).join('\n'));
  process.exit(1);
}
const env = input.data;
try {
  new Intl.DateTimeFormat('id', { timeZone: env.BOOTSTRAP_TIMEZONE });
} catch {
  console.error(`- BOOTSTRAP_TIMEZONE tidak dikenal: ${env.BOOTSTRAP_TIMEZONE}`);
  process.exit(1);
}

const prisma = createPrismaClient({ connectionString: env.DATABASE_URL, poolMax: 1 });
try {
  const roles = await syncPermissionsAndSystemRoles(prisma);
  const superAdminRole = roles.get(Role.SUPER_ADMIN)!;
  if (await prisma.user.count({ where: { roleId: superAdminRole, deletedAt: undefined } })) {
    console.error(
      'Ditolak: Super Admin sudah ada. Kelola akun lewat menu Administrasi → Pengguna.',
    );
    process.exit(1);
  }

  // Password acak 24 byte (lolos aturan password: huruf besar/kecil, angka, simbol).
  const password = `Hr-${randomBytes(24).toString('base64url')}9a`;
  const passwordHash = await hash(password, { memoryCost: 19_456, timeCost: 2, parallelism: 1 });
  const { company } = await prisma.$transaction(async (tx) => {
    const company = await tx.company.create({
      data: {
        name: env.BOOTSTRAP_COMPANY_NAME,
        code: env.BOOTSTRAP_COMPANY_CODE,
        timezone: env.BOOTSTRAP_TIMEZONE,
        settings: {},
      },
    });
    await tx.user.create({
      data: { email: env.BOOTSTRAP_ADMIN_EMAIL, passwordHash, roleId: superAdminRole },
    });
    return { company };
  });

  console.warn(`Perusahaan dibuat: ${company.name} (${company.code}), zona ${company.timezone}`);
  console.warn(`Super Admin: ${env.BOOTSTRAP_ADMIN_EMAIL}`);
  if (env.BOOTSTRAP_PRINT_PASSWORD === '1') {
    console.warn(`Password sementara (ganti segera setelah login): ${password}`);
  } else {
    console.warn('Atur password lewat "Lupa password" di halaman login (butuh SMTP aktif).');
  }
} finally {
  await prisma.$disconnect();
}
