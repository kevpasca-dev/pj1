# Runbook Operasional (T-12.09)

Untuk tim TI yang menjalankan HRIS di server produksi/staging. Semua perintah dijalankan dari
direktori repo di server (bawaan `/opt/hris`):

```bash
C="docker compose -f docker/docker-compose.prod.yml --env-file docker/.env.prod"
```

## 1. Arsitektur singkat

```
Internet ─443─▶ Caddy ─▶ web (Next.js, BFF) ─▶ api (NestJS, PROCESS_ROLE=api)
                  │                              │
                  └─▶ seaweedfs (STORAGE_DOMAIN)  ├─▶ postgres (pgvector + WAL-G) ─▶ backup
                                                 ├─▶ redis (antrean, sesi, rate limit)
                     worker (PROCESS_ROLE=worker, job BullMQ) ─┘
```

- Hanya Caddy membuka port (80/443). API, metrik, DB, Redis hanya di jaringan internal Docker.
- `/api/*` dan `/metrics` di domain aplikasi sengaja dijawab 404 oleh Caddy.
- Browser memanggil object storage langsung lewat URL presigned (`STORAGE_DOMAIN`).
- Grafana hanya di `127.0.0.1:3001` server → akses lewat `ssh -L 3001:127.0.0.1:3001 server`.

## 2. Persiapan server (sekali)

1. VM Linux amd64, minimal 4 vCPU / 8 GB RAM / 100 GB SSD (model wajah ± 1 GB RAM per proses
   api/worker). Pasang Docker Engine + plugin compose. Firewall: hanya 22, 80, 443.
2. DNS `APP_DOMAIN` dan `STORAGE_DOMAIN` → IP server.
3. `git clone <repo> /opt/hris`, `cp docker/.env.prod.example docker/.env.prod`,
   `chmod 600 docker/.env.prod`, isi semua nilai (buat secret dengan `openssl rand`).
   Simpan salinan `.env.prod` (terutama `FACE_EMBEDDING_KEY`, `WALG_LIBSODIUM_KEY`) di brankas
   organisasi.
4. Login registry: `echo <PAT read:packages> | docker login ghcr.io -u <user> --password-stdin`.
5. Deploy pertama: `docker/deploy.sh v1.0.0` (membuat volume, bucket, menjalankan migrasi).
6. **Peran DB berhak minimum** (sekali, setelah migrasi pertama):
   ```bash
   $C exec -T postgres psql -U hris -d hris < packages/database/sql/least-privilege.sql
   $C exec postgres psql -U hris -d hris -c "CREATE ROLE hris_api LOGIN PASSWORD '...' IN ROLE hris_app"
   $C exec postgres psql -U hris -d hris -c "CREATE ROLE hris_api_face LOGIN PASSWORD '...' IN ROLE hris_face"
   ```
   Isi password yang sama di `APP_DATABASE_URL` & `FACE_DATABASE_URL`, lalu `$C up -d api worker`.
   Ulangi skrip `least-privilege.sql` setiap ada migrasi yang menambah tabel.
7. Perusahaan & Super Admin pertama (sekali; ditolak bila Super Admin sudah ada):
   ```bash
   $C run --rm -e BOOTSTRAP_COMPANY_NAME="PT Contoh" -e BOOTSTRAP_COMPANY_CODE=CONTOH \
     -e BOOTSTRAP_ADMIN_EMAIL=admin@contoh.co.id api node dist/cli/bootstrap.js
   ```
   Admin lalu mengatur password lewat "Lupa password" (menguji SMTP sekaligus). Lanjutkan dengan
   docs/go-live.md (impor karyawan, lokasi, jadwal, enrollment).
8. Monitoring (opsional tapi disarankan): `$C --profile monitoring up -d`.

## 3. Rilis & rollback

- **Normal**: buat tag `vX.Y.Z` → workflow **CD** membangun image, deploy staging, smoke test, lalu
  menunggu persetujuan environment `production`.
- **Manual**: `docker/deploy.sh vX.Y.Z` di server (melakukan backup → migrasi → ganti container →
  tunggu sehat → rollback otomatis bila gagal).
- **Rollback aplikasi**: `docker/deploy.sh <tag-sebelumnya>` (dengan `SKIP_BACKUP=1` bila darurat).
- **Aturan migrasi**: migrasi harus kompatibel mundur satu rilis (expand → migrate → contract):
  tambah kolom nullable dulu, hapus kolom di rilis berikutnya. Dengan begitu rollback aplikasi tidak
  butuh rollback skema. Bila migrasi merusak data → pulihkan dengan PITR (docs/backup.md).

## 4. Pemeriksaan kesehatan

| Cek              | Perintah / lokasi                                                                                              | Normal                                  |
| ---------------- | -------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| Status container | `$C ps`                                                                                                        | semua `healthy`/`running`               |
| Readiness API    | `$C exec api node -e "fetch('http://127.0.0.1:4000/api/v1/health/ready').then(r=>r.text()).then(console.log)"` | `ready: true`, db/redis `up`, face `up` |
| Worker           | `$C exec worker node -e "fetch('http://127.0.0.1:4001/health/ready').then(r=>r.text()).then(console.log)"`     | sama                                    |
| Arsip WAL        | `$C exec postgres psql -U hris -c "select last_archived_time, failed_count from pg_stat_archiver"`             | < 5 menit lalu                          |
| Backup           | `$C logs --since 26h backup \| grep -E 'selesai\|GAGAL'`                                                       | ada "selesai"                           |
| Sertifikat TLS   | `$C logs caddy \| grep -i certificate`                                                                         | diperbarui otomatis                     |
| Dasbor           | Grafana → "HRIS — Ringkasan Operasional"                                                                       | p95 absen < 1,5 dtk, 5xx < 1%           |

## 5. Penanganan insiden

**Alert `ApiDown` / situs tidak bisa dibuka**

1. `$C ps` → container mana yang tidak sehat; `$C logs --tail 200 api`.
2. `health/ready` 503: lihat komponen yang `down` (DB / Redis / face `loading`).
3. Model wajah gagal dimuat (face `unavailable`): absen wajah ditolak, metode PIN/QR + foto tetap
   jalan. Periksa memori (`docker stats`) dan file `models/` di image.
4. Disk penuh: `df -h`, `docker system df`; hapus image lama `docker image prune -a` (jangan
   menghapus volume).

**Alert `ApiErrorRateTinggi`** — cek Sentry (event terbaru per rilis) dan `$C logs api | grep '"level":50'`.
Bila mulai setelah rilis → rollback (bagian 3).

**Alert `CheckinLambat`** — cek CPU (`docker stats`): inferensi wajah memakan CPU. Skala vertikal
atau tambah replika `api` (`$C up -d --scale api=2`; Caddy tidak perlu diubah karena web memanggil
`api` lewat DNS Docker). Periksa juga antrean (`hris_queue_jobs`) dan koneksi DB.

**Alert `PenolakanWajahMelonjak`** — biasanya kamera/pencahayaan kiosk atau ambang terlalu tinggi.
Lihat alasan di panel "Penolakan per alasan"; HR dapat meninjau log absen yang ditolak/pending.

**Alert `AntreanGagal`** — `$C logs worker`; job ekspor laporan/email gagal bisa diulang dari UI
(ekspor) atau otomatis (BullMQ retry). Periksa SMTP bila antrean `notification-mail`.

**Kebocoran/dugaan akses tidak sah** — ikuti `docs/keamanan.md` (rotasi JWT, cabut sesi, rotasi
kunci embedding dengan `rotate-face-key`), periksa Audit Log, dan laporkan sesuai kebijakan
privasi (UU PDP: notifikasi ≤ 3×24 jam).

## 6. Pemeliharaan rutin

| Frekuensi | Tugas                                                                                           |
| --------- | ----------------------------------------------------------------------------------------------- |
| Harian    | Cek alert & backup (otomatis; heartbeat)                                                        |
| Mingguan  | Baca hasil uji restore otomatis (`[restore-test] BERHASIL`)                                     |
| Bulanan   | Update image dasar (rebuild rilis patch), `apt upgrade` server, tinjau Audit Log akses sensitif |
| Triwulan  | Uji pemulihan penuh di staging (PITR), rotasi `JWT_ACCESS_SECRET`, tinjau akun & peran          |
| Tahunan   | Rotasi `FACE_EMBEDDING_KEY`, uji penetrasi, tinjau kebijakan retensi                            |

## 7. Kontak & eskalasi

Isi sebelum go-live: penanggung jawab TI (on-call), HR (pemilik data), DPO/petugas pelindungan data,
kontak penyedia VM, dan kanal komunikasi insiden.
