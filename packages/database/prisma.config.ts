import 'dotenv/config';
import { defineConfig } from 'prisma/config';

/**
 * Konfigurasi Prisma CLI. DATABASE_URL dibaca dari packages/database/.env
 * (salin dari .env.example). Saat dijalankan dari CI, set lewat environment.
 */
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    url: process.env.DATABASE_URL ?? '',
    shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL,
  },
});
