-- =====================================================================
--  Peran database least-privilege (T-10.10)
-- =====================================================================
--  Jalankan sebagai PEMILIK skema (peran yang menjalankan migrasi Prisma),
--  SETELAH `pnpm db:deploy`, dan ulangi setiap kali ada migrasi baru:
--
--    psql "$DATABASE_OWNER_URL" -v ON_ERROR_STOP=1 -f packages/database/sql/least-privilege.sql
--
--  Peran yang dibuat (NOLOGIN, dipakai sebagai grup):
--    hris_app  : seluruh API. CRUD semua tabel, KECUALI tidak bisa membaca
--                face_templates.embedding_enc (embedding wajah terenkripsi).
--                Boleh INSERT (enrollment) & DELETE (reset/hapus) template.
--    hris_face : modul pengenalan wajah (FACE_DATABASE_URL). Hanya membaca
--                face_templates + kolom minimum employees/face_enrollments, dan
--                UPDATE embedding untuk rotasi kunci. Tidak bisa membaca data lain.
--
--  Akun login dibuat terpisah oleh DBA (password TIDAK disimpan di repo), mis.:
--    CREATE ROLE hris_api      LOGIN PASSWORD '...' IN ROLE hris_app;
--    CREATE ROLE hris_api_face LOGIN PASSWORD '...' IN ROLE hris_face;
--  lalu DATABASE_URL memakai hris_api dan FACE_DATABASE_URL memakai hris_api_face.
--  Aksi FK ON DELETE CASCADE dijalankan PostgreSQL dengan hak pemilik tabel,
--  jadi hris_app tetap bisa menghapus karyawan/enrollment beserta templatenya.
-- =====================================================================

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hris_app') THEN
    CREATE ROLE hris_app NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hris_face') THEN
    CREATE ROLE hris_face NOLOGIN;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO hris_app, hris_face;

-- ---------------------------------------------------------------- hris_app
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO hris_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO hris_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO hris_app;

-- Riwayat migrasi hanya untuk pemilik skema.
DO $$
BEGIN
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON TABLE public._prisma_migrations FROM hris_app';
  END IF;
END
$$;

-- Embedding wajah: hak tingkat kolom. REVOKE ALL pada tabel ikut mencabut hak kolom,
-- sehingga skrip aman dijalankan berulang.
REVOKE ALL ON TABLE face_templates FROM hris_app;
GRANT INSERT, DELETE ON TABLE face_templates TO hris_app;
GRANT SELECT (id, enrollment_id, employee_id, key_id, pose, quality_score, created_at)
  ON TABLE face_templates TO hris_app;

-- Tabel baru dari migrasi berikutnya otomatis bisa dipakai API (jalankan ulang skrip ini
-- bila tabel baru berisi data biometrik agar hak kolomnya disesuaikan).
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO hris_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO hris_app;

-- ---------------------------------------------------------------- hris_face
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM hris_face;
GRANT SELECT ON TABLE face_templates TO hris_face;
GRANT UPDATE (embedding_enc, key_id) ON TABLE face_templates TO hris_face;
GRANT SELECT (id, company_id, deleted_at) ON TABLE employees TO hris_face;
GRANT SELECT (id, status) ON TABLE face_enrollments TO hris_face;
