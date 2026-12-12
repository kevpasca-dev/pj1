-- Produksi: dijalankan sekali saat volume PostgreSQL pertama kali dibuat.
-- Peran aplikasi berhak minimum (hris_app, hris_face) dibuat setelah migrasi dengan
-- packages/database/sql/least-privilege.sql (lihat docs/runbook.md).
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;
