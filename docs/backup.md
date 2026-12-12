# Backup & Pemulihan Database (T-12.07)

Strategi: **WAL-G** mengarsipkan WAL PostgreSQL terus-menerus dan membuat **base backup harian**
ke object storage S3-kompatibel. Kombinasi keduanya memungkinkan **PITR** (pemulihan ke titik waktu
mana pun) dalam rentang retensi.

| Sasaran                 | Nilai bawaan                                   | Diatur oleh                                        |
| ----------------------- | ---------------------------------------------- | -------------------------------------------------- |
| RPO (data hilang maks.) | ≤ 5 menit                                      | `archive_timeout=300` di `docker-compose.prod.yml` |
| RTO (waktu pulih)       | ± 15–60 menit (tergantung ukuran DB)           | diukur oleh uji restore mingguan                   |
| Retensi                 | 7 base backup penuh + seluruh WAL di antaranya | `BACKUP_RETAIN_FULL`                               |
| Enkripsi                | libsodium sisi klien (sebelum keluar server)   | `WALG_LIBSODIUM_KEY`                               |
| Kompresi                | brotli                                         | `WALG_COMPRESSION_METHOD`                          |

Komponen:

- `docker/postgres/Dockerfile` — image `pgvector/pgvector:pg16` + biner WAL-G v3.0.10 yang
  diverifikasi SHA-256.
- Layanan `postgres` — `archive_command = wal-g wal-push %p`.
- Layanan `backup` — `docker/postgres/walg/backup-scheduler.sh`: base backup setiap hari pukul
  `BACKUP_AT` (WIB), lalu `wal-g delete retain FULL N`. Setiap hari `BACKUP_RESTORE_TEST_DOW`
  menjalankan uji restore otomatis.
- `docker/postgres/walg/restore-test.sh` — memulihkan backup ke direktori sementara, menyalakan
  PostgreSQL di socket lokal (tanpa TCP, tidak mengganggu produksi), menunggu recovery selesai,
  lalu memeriksa tabel `companies`, `users`, `_prisma_migrations`, dan waktu `audit_logs` terakhir.

> **Wajib:** simpan `WALG_LIBSODIUM_KEY` dan kredensial bucket di password manager/brankas
> organisasi, **di luar server**. Backup tanpa kunci tidak bisa dipulihkan.
>
> **Off-site:** bawaan compose menulis ke bucket `hris-backups` di SeaweedFS lokal agar bisa langsung
> dicoba, tetapi untuk produksi arahkan `WALG_S3_ENDPOINT`/`WALG_S3_PREFIX` ke penyedia/lokasi lain
> (S3, R2, Wasabi, S3 kantor lain). Backup di disk yang sama tidak melindungi dari kerusakan server.

## Pemantauan

- Log: `docker compose ... logs backup` — baris `[backup]` dan `[restore-test] BERHASIL|GAGAL`.
- Heartbeat: isi `BACKUP_HEARTBEAT_URL` (mis. healthchecks.io). Sukses → `GET URL`, gagal →
  `GET URL/fail`. Atur periode 1 hari + toleransi 2 jam agar telat backup ikut terdeteksi.
- Daftar backup: `docker compose ... exec backup wal-g backup-list --detail`.
- Status arsip WAL: `docker compose ... exec postgres psql -U hris -c "select * from pg_stat_archiver"`
  (`failed_count` harus tetap, `last_archived_time` < 5 menit).

## Perintah operasional

Semua perintah dari direktori repo di server (`C="docker compose -f docker/docker-compose.prod.yml --env-file docker/.env.prod"`):

```bash
# Backup manual sekarang (mis. sebelum migrasi besar)
$C exec backup /usr/local/bin/hris-backup/backup-scheduler.sh --now

# Uji restore manual (backup terbaru)
$C exec backup /usr/local/bin/hris-backup/restore-test.sh

# Uji PITR ke waktu tertentu tanpa menyentuh produksi
$C exec -e RESTORE_TARGET_TIME="2026-12-01 10:00:00+07" backup /usr/local/bin/hris-backup/restore-test.sh
```

## Prosedur pemulihan produksi (bencana / data terhapus)

1. **Hentikan penulis**: `$C stop web api worker backup`.
2. **Tentukan target**: backup terbaru (`LATEST`) atau waktu sebelum insiden (PITR). Cek
   `wal-g backup-list` dan pastikan target ≥ waktu selesai base backup yang dipilih.
3. **Uji dulu** dengan `restore-test.sh` + `RESTORE_TARGET_TIME` untuk memastikan data sesuai.
4. **Simpan volume lama** (jangan dihapus sebelum pemulihan terverifikasi):
   ```bash
   $C stop postgres
   docker run --rm -v hris-prod_postgres_data:/from -v hris-prod_postgres_data_lama:/to \
     alpine sh -c 'cp -a /from/. /to/'
   ```
5. **Pulihkan ke volume data** (container sekali jalan dari image yang sama):
   ```bash
   $C run --rm --no-deps --user postgres --entrypoint bash postgres -c '
     set -e
     rm -rf "$PGDATA"/*
     wal-g backup-fetch "$PGDATA" LATEST
     touch "$PGDATA/recovery.signal"
     echo "restore_command = '"'"'wal-g wal-fetch %f %p'"'"'" >> "$PGDATA/postgresql.auto.conf"
     # PITR (opsional):
     # echo "recovery_target_time = '"'"'2026-12-01 10:00:00+07'"'"'" >> "$PGDATA/postgresql.auto.conf"
     echo "recovery_target_action = '"'"'promote'"'"'" >> "$PGDATA/postgresql.auto.conf"'
   ```
6. **Nyalakan** `$C up -d postgres`, pantau `$C logs -f postgres` sampai
   `database system is ready to accept connections`. Hapus baris `restore_command`/`recovery_target_*`
   dari `postgresql.auto.conf` setelah promote.
7. **Verifikasi** jumlah data & login, lalu `$C up -d` (web, api, worker, backup).
8. **Segera buat base backup baru** (`backup-scheduler.sh --now`): setelah PITR, timeline baru dimulai.
9. Catat insiden di runbook (waktu, target, data yang hilang, durasi = RTO aktual).

## Batasan yang diketahui

- Image dan skrip ini belum dijalankan di lingkungan pengembangan (tanpa Docker); uji di staging
  sebelum go-live: jalankan backup manual, uji restore, dan satu PITR.
- Object storage (dokumen & foto absen) **tidak** termasuk backup WAL-G. Aktifkan versioning +
  replikasi bucket (`mc replicate` atau fitur penyedia S3) untuk `hris-documents` dan
  `hris-attendance-photos`.
- Biner WAL-G hanya untuk `amd64`; untuk server ARM ganti aset rilis & checksum di Dockerfile.
