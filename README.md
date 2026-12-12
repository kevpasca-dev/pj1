# HRIS Absensi Karyawan

Sistem informasi SDM (HRIS) dengan absensi berbasis **pengenalan wajah + GPS**.
Spesifikasi lengkap dan daftar task ada di [PRD.md](PRD.md).

| Bagian    | Teknologi                                                        |
| --------- | ---------------------------------------------------------------- |
| Monorepo  | pnpm workspaces + Turborepo                                      |
| Backend   | NestJS 12 (ESM, Vitest) — `apps/api`                             |
| Frontend  | Next.js 16 (App Router, Turbopack) + Tailwind CSS 4 — `apps/web` |
| Database  | PostgreSQL 16 + pgvector                                         |
| Pendukung | Redis, SeaweedFS (S3), Mailpit (email dev)                       |

## Struktur

```
apps/
  api/                 NestJS REST API          → http://localhost:4000/api/v1
  web/                 Next.js (dashboard, PWA) → http://localhost:3000
packages/
  database/            skema Prisma, migrasi, seed, Prisma Client
  shared/              enum, konstanta, izin RBAC, skema zod (dipakai api & web)
  ui/                  komponen UI (gaya shadcn/ui)
  face-client/         kamera, deteksi wajah MediaPipe & panduan posisi (browser)
  eslint-config/       konfigurasi ESLint bersama
  tsconfig/            konfigurasi TypeScript bersama
docker/                docker-compose untuk development
```

## Prasyarat

- **Node.js 22+** (disarankan versi pada `.nvmrc`)
- **pnpm** (`npm i -g pnpm`)
- **Docker Desktop** untuk PostgreSQL, Redis, SeaweedFS (S3), Mailpit

> Windows + Laragon: pastikan `node -v` menampilkan versi baru, bukan Node 18 bawaan Laragon.
> Taruh `C:\Program Files\nodejs` sebelum folder Node Laragon di PATH.

## Menjalankan secara lokal

```bash
# 1. Install dependency
pnpm install

# 2. Jalankan layanan pendukung (PostgreSQL, Redis, SeaweedFS, Mailpit)
pnpm docker:up

# 3. Siapkan environment
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env.local
cp packages/database/.env.example packages/database/.env
#    lalu isi JWT_ACCESS_SECRET, TOKEN_HASH_SECRET, dan FACE_EMBEDDING_KEY dengan nilai acak
#    (perintahnya ada di file). JWT_ACCESS_SECRET di apps/web/.env.local HARUS sama dengan di API.
#    Nilai .env yang mengandung "#" wajib diapit tanda kutip ("..."), jika tidak dotenv memotongnya.

# 4. Buat tabel & isi data demo
pnpm db:deploy
pnpm db:seed

# 5. Jalankan api + web sekaligus (mode watch)
pnpm dev
```

Akun demo dari seed (password = `SEED_DEFAULT_PASSWORD` di `packages/database/.env`):

| Peran       | Email                                                   |
| ----------- | ------------------------------------------------------- |
| Super Admin | `superadmin@demo.hris.local`                            |
| HR Admin    | `fajar.kurniawan.6@demo.hris.local`                     |
| Manager     | `andi.pratama.1@demo.hris.local` (kepala departemen HR) |
| Karyawan    | `agus.lestari.25@demo.hris.local` atau NIK `EMP0025`    |

## Database

- Skema: [packages/database/prisma/schema.prisma](packages/database/prisma/schema.prisma). Tabel & kolom di DB memakai snake_case, primary key UUID v7.
- **Mengubah skema**: edit `schema.prisma`, lalu `pnpm db:migrate --name <nama_perubahan>` (membuat file migrasi baru). Jangan mengubah file migrasi yang sudah di-commit.
- Hal yang tidak bisa ditulis di `schema.prisma` (indeks HNSW pgvector, CHECK constraint, indeks parsial) ditulis manual di bagian bawah file migrasi.
- **Soft delete**: model dengan kolom `deletedAt` otomatis disaring dari query baca. Hapus dengan `update({ data: softDeleteData() })`; baca data terhapus dengan `where: { deletedAt: { not: null } }`.
- **Embedding wajah** (kolom `vector(512)`) ditulis & dicari lewat helper `insertFaceTemplate` / `findNearestActiveFaces`, bukan Prisma Client biasa.
- Di NestJS, injeksikan `PrismaService`; untuk operasi atomik pakai `withTransaction(prisma, async (tx) => ...)`.

| Layanan        | URL                                                                                          |
| -------------- | -------------------------------------------------------------------------------------------- |
| Web            | http://localhost:3000                                                                        |
| API            | http://localhost:4000/api/v1                                                                 |
| Swagger        | http://localhost:4000/api/docs                                                               |
| Health check   | http://localhost:4000/api/v1/health                                                          |
| S3 (SeaweedFS) | http://localhost:9000 (`hris_minio` / `hris_minio_password`); UI filer http://localhost:9001 |
| Mailpit        | http://localhost:8025                                                                        |

## Autentikasi & sesi

- **Login** dengan email atau NIK + password (Argon2id). Setelah 5x gagal, akun dikunci 15 menit (HR dapat membuka kunci).
- **Token**: access token JWT 15 menit + refresh token acak 7 hari yang dirotasi setiap dipakai dan disimpan sebagai hash HMAC.
  Refresh token lama yang dipakai ulang setelah masa toleransi 30 detik dianggap dicuri: seluruh sesi turunannya dicabut.
- **Web (pola BFF)**: token disimpan di cookie HttpOnly milik web; `src/proxy.ts` memperbarui token otomatis.
  Client Component memanggil API lewat `/bff/<path>` (cek Origin untuk request yang mengubah data).
- **Otorisasi**: semua endpoint wajib login kecuali `@Public()`; izin dengan `@Permissions(...)`/`@AnyPermission(...)`;
  cakupan data karyawan (perusahaan/tim/diri sendiri) dengan `resolveEmployeeScope` + `employeeScopeWhere`.
- **Rate limit** disimpan di Redis (berlaku lintas instance): umum 120/menit per pengguna login (anonim per IP), login 10/menit per IP + akun, lupa password 5/15 menit per IP + email. Plafon per IP (`RATE_LIMIT_IP_PER_MINUTE`, bawaan 1200/menit; login 60/menit) menahan banjir dan credential stuffing tanpa memblokir karyawan satu kantor yang berbagi IP NAT.
- **Device binding** (opsional, per perusahaan): aktifkan `auth.deviceBindingEnabled` di `companies.settings`;
  perangkat baru menunggu persetujuan HR (`PATCH /devices/:id`).
- **Produksi**: jalankan di belakang reverse proxy HTTPS yang menimpa `X-Forwarded-For` dengan IP klien asli,
  dan sesuaikan `TRUST_PROXY` di API.
- **Pencabutan akses**: menonaktifkan user/karyawan mencatat waktu pencabutan di Redis; access token yang terbit
  sebelum waktu itu langsung ditolak (`401 SESSION_REVOKED`), tidak perlu menunggu 15 menit.

## Karyawan, dokumen & impor

- **Dokumen** diunggah langsung dari browser ke storage S3 dengan presigned PUT (PDF/JPG/PNG/WEBP, maks. 5 MB),
  lalu dikonfirmasi ke API yang memeriksa ukuran & tipe objek. Bucket wajib mengizinkan CORS `PUT` dari origin web.
- **Impor Excel** (`/karyawan/impor`): unduh template, jalankan uji coba (validasi tanpa menyimpan), lalu impor.
  Diproses job BullMQ antrean `employee-import` (maks. 2.000 baris, 2 MB); baris bermasalah dapat diunduh sebagai laporan `.xlsx`.
  BullMQ menyarankan **Redis ≥ 6.2** (Redis 5 Laragon berjalan, tetapi memunculkan peringatan).
- **Nonaktifkan karyawan** (soft delete) sekaligus mencabut login & sesi, menghapus template wajah, melepas perangkat,
  dan memindahkan bawahan langsung ke atasan berikutnya. Riwayat absensi & dokumen tetap tersimpan.
- Batas body Server Action web dinaikkan ke `2200kb` (`next.config.ts`) agar file impor 2 MB dapat dikirim.

## Lokasi, shift & jadwal

- **Geofence** (`/lokasi`): tiap lokasi berupa lingkaran (radius 20–5.000 m) atau poligon (3–200 titik; radius diabaikan).
  Peta memakai Leaflet + tile OpenStreetMap (`tile.openstreetmap.org`); untuk produksi bertrafik tinggi gunakan
  penyedia tile sendiri sesuai kebijakan OSM. Logika jarak/point-in-polygon ada di `@hris/shared` (`evaluateGeofence`)
  sehingga web dan API memakai perhitungan yang sama; API menambah cek akurasi GPS dari pengaturan perusahaan.
- **Shift**: jam pulang ≤ jam masuk berarti shift malam (pulang keesokan hari). **Pola jadwal** 7 hari = mingguan
  (hari pertama Senin); selain itu rotasi yang dihitung dari tanggal acuan penugasan.
- **Penugasan** baru menimpa penugasan lama yang beririsan (dipotong/dipecah otomatis), per karyawan atau per departemen
  (opsional termasuk sub-departemen).
- **`ScheduleResolver`** (`GET /schedules/resolve`) menentukan shift & tanggal kerja untuk suatu waktu dengan zona waktu
  lokasi kerja (atau perusahaan); absensi jam 01.00 pada shift malam tercatat untuk tanggal kerja hari sebelumnya.
- **Hari libur** (`/hari-libur`): "Isi libur nasional" hanya menambah libur bertanggal pasti/berbasis Paskah. Libur Hijriah,
  Imlek, Nyepi, Waisak & cuti bersama mengikuti SKB 3 Menteri → tempel lewat "Impor daftar" (`YYYY-MM-DD;Nama;jenis`).
- **WFH**: izin permanen lewat centang "Absen remote" di data karyawan, atau per tanggal di tab _WFH per tanggal_.

## Pengenalan wajah

- Model: **YuNet** (deteksi, MIT) + **SFace** (embedding 128-d, Apache-2.0) dari OpenCV Zoo, dijalankan ONNX Runtime
  di worker thread API. Lisensi, akurasi & alasan pemilihan: [docs/face-models.md](docs/face-models.md).
- Unduh model sekali: `pnpm --filter @hris/api face:models` (ke `apps/api/models/face`, di-gitignore). Tanpa model,
  API tetap jalan dan endpoint wajah membalas 503. `FACE_ENGINE=synthetic` = model palsu untuk test (ditolak di produksi).
- Alur: karyawan menyetujui teks consent (versi + hash disimpan) → wizard 3 foto (depan, kiri, kanan) dengan panduan
  real-time di browser (`/wajah-saya`) → server memeriksa kualitas, konsistensi & duplikasi → **review HR** di `/wajah`
  (wajib bila pengaturan `face.requireHrApproval` aktif atau terindikasi duplikat). HR dapat mendampingi pendaftaran
  (`/wajah/daftar/:id`) dan mereset wajah dari halaman detail karyawan.
- Embedding dienkripsi AES-256-GCM (`FACE_EMBEDDING_KEY`); foto hanya disimpan sementara untuk review lalu dihapus.
  Menarik consent atau menonaktifkan karyawan menghapus seluruh data wajah.
- Kalibrasi ambang (T-05.12): `pnpm --filter @hris/api face:eval -- --dataset <folder>` (FAR/FRR, EER).

## Absensi

- **Absen wajah** (`/absensi`): lokasi GPS → `POST /attendance/challenge` (nonce sekali pakai + 2 gerakan acak:
  kedip, senyum, toleh kiri/kanan) → kamera mengambil frame depan + satu frame per gerakan → server memeriksa
  nonce, jadwal, geofence, liveness (konsistensi wajah antar-frame, arah toleh, frame statis) dan mencocokkan wajah
  1:1. Kirim ulang dengan `idempotencyKey` yang sama tidak membuat absen ganda.
- Setiap percobaan, termasuk yang ditolak, tercatat di `attendance_logs` beserta alasan, skor, lokasi, dan foto
  bukti WebP (bucket `attendance`, dihapus setelah `attendance.photoRetentionDays`).
- **Cadangan**: PIN pribadi (dibuat di `/profil`) atau QR dinamis di layar kiosk, ditambah selfie → menunggu review
  atasan/HR di `/tim/absensi`. Lokasi palsu (`isMocked`) atau perpindahan tidak wajar juga masuk review.
- **Kiosk** (`/kiosk`): akun peran KIOSK yang ditautkan ke lokasi kerja (`kioskLocationId`, seed:
  `kiosk.hq@demo.hris.local`); identifikasi wajah 1:N lalu check-in/out otomatis, plus QR cadangan yang berganti
  tiap 30 detik.
- **Monitor HR** (`/tim/absensi`): ringkasan harian, feed real-time (SSE `/attendance/stream` lewat proksi
  `/bff/attendance/stream`), antrean review, dan koreksi manual.
- **Job** (BullMQ, `ATTENDANCE_JOBS=true`): tiap 15 menit menandai Lupa Check-out dan, sekali per hari per
  perusahaan, Tidak Hadir/Cuti/Libur untuk kemarin; tiap malam menghapus foto bukti lama.
- Anti-spoof pasif berbasis model belum dipasang: antarmuka `PassiveAntiSpoof` (`apps/api/src/attendance/liveness.ts`)
  siap diganti tanpa mengubah alur.

## Cuti, lembur & koreksi

- **Jenis cuti** per perusahaan (`/leave-types`, halaman HR `/cuti`): kuota tahunan (kosong = tanpa kuota), akrual bulanan, carry-over, wajib lampiran, dibayar/tidak, boleh minus.
- **Saldo** dibuat & disegarkan otomatis (saat dibaca, saat pengajuan, dan job tanggal 1 pukul 00:15 — matikan dengan `LEAVE_JOBS=false`): hak proporsional sejak bulan masuk, carry-over dari sisa tahun lalu. Penyesuaian manual HR tercatat beserta alasannya.
- **Hari efektif** cuti mengikuti jadwal karyawan (tanpa jadwal: Senin–Jumat) dan melewati hari libur perusahaan. Lampiran (PDF/JPG/PNG ≤ 5 MB) dikirim multipart lewat Server Action dan disimpan di bucket dokumen (`requests/{companyId}/…`).
- **Persetujuan bertingkat** (`ApprovalService`): alur dari `approval_flows` per jenis pengajuan; langkah atasan/kepala departemen yang kosong dilewati, bila tak tersisa jatuh ke peran HR Admin. Inbox: `/tim/persetujuan`.
- **Cuti disetujui** → baris absensi CUTI/IZIN/SAKIT (`leave_request_id`) untuk tanggal yang sudah lewat; tanggal mendatang diisi job tutup hari. Dibatalkan → saldo & absensi dikembalikan.
- **Lembur** dicocokkan dengan jam absen aktual (`verified_minutes`, di luar jam shift). **Koreksi absensi** yang disetujui menulis ulang jam lewat `AttendanceService.prepareTimes/writeTimes` dan memverifikasi ulang lembur hari itu.
- Handler persetujuan hanya boleh memakai `tx` di dalam transaksi (dengan pool 1 koneksi, kueri di luar `tx` akan macet); data yang perlu dibaca lebih dulu disiapkan di `prepare()`.

## Persetujuan & notifikasi

- **Alur persetujuan** per jenis pengajuan (cuti, lembur, koreksi) diatur HR di `/admin/alur-persetujuan`: maks. 5 langkah (atasan langsung, kepala departemen, atau peran). Tanpa konfigurasi dipakai atasan langsung; bila tidak ada penyetuju, jatuh ke HR Admin. Perubahan berlaku untuk pengajuan baru.
- **Delegasi** (`/tim/delegasi`): selama rentang tanggal, penerima memutuskan langkah milik pemberi delegasi (tercatat "atas nama"). Satu tingkat, tanpa irisan tanggal.
- **Inbox** `/tim/persetujuan`: setujui/tolak banyak sekaligus (maks. 50), plus tautan ke tinjauan wajah & absen cadangan.
- **Notifikasi** tersimpan di DB, tampil real-time di lonceng header (SSE lewat `/bff/notifications/stream`) dan di `/notifikasi`. Salinan email dikirim lewat antrean BullMQ `notification-mail` (bisa dimatikan per pengguna di Profil, atau per perusahaan lewat `settings.notifications.emailEnabled`).
- **Pengingat absen** tiap 5 menit (`NOTIFICATION_JOBS`): masuk 10 menit sebelum shift dan pulang 30 menit setelah jam pulang (atur di `settings.notifications`).
- **Web Push**: buat kunci VAPID lalu tempel ke `apps/api/.env` (jangan di-commit kunci privatnya):

  ```bash
  pnpm --filter @hris/api push:keys
  ```

  Tanpa kunci, push nonaktif dan tombol "Aktifkan push" disembunyikan. Push butuh HTTPS (atau `localhost`).

## Dasbor & laporan

- `/dashboard` menyesuaikan peran: beranda karyawan (status hari ini, rekap bulan, sisa cuti), dasbor manager (kehadiran tim), dan dasbor HR (tren 30 hari, per departemen, peta check-in Leaflet + OpenStreetMap).
- `/laporan` (izin `report:read`): laporan harian, rekap kehadiran, keterlambatan & ketidakhadiran (dengan rincian per karyawan), dan log penolakan absen wajah (FRR & dugaan spoofing). HR melihat seluruh perusahaan, manager hanya timnya.
- Ekspor Excel/PDF berjalan sebagai job BullMQ `report-export` (perlu Redis + S3); file disimpan di bucket `documents` dengan prefix `reports/`, diunduh lewat presigned URL (10 menit, hanya pembuat ekspor) dan dihapus otomatis setelah 24 jam.
- Rentang laporan maksimal 92 hari dan maksimal 20.000 baris per ekspor.

## Keamanan & privasi

Rincian dan prosedur: [docs/keamanan.md](docs/keamanan.md).

- **Audit log** otomatis untuk semua perubahan data, login, ekspor data pribadi, dan akses data sensitif; data rahasia disamarkan. Lihat di `/admin/audit` (izin `audit:read`).
- **Privasi & Data Saya** (`/privasi`): karyawan mengunduh salinan data pribadinya (JSON) dan menghapus data biometriknya. Kebijakan privasi publik di `/kebijakan-privasi` (masih **DRAF**, menunggu tinjauan hukum/DPO).
- **Retensi** per perusahaan di `/admin/pengaturan`: foto absen, biometrik karyawan nonaktif, audit log (job harian, `PRIVACY_JOBS`).
- **Rotasi kunci**: `JWT_ACCESS_SECRET_PREVIOUS` (API & web) dan `FACE_EMBEDDING_KEY_PREVIOUS` + `pnpm --filter @hris/api face:rotate-key`.
- **Peran DB minimum**: `packages/database/sql/least-privilege.sql` (`hris_app` tidak bisa membaca embedding; modul wajah memakai `FACE_DATABASE_URL` dengan peran `hris_face`).
- CI `security.yml`: gitleaks, `pnpm audit`, CodeQL; Dependabot mingguan. Protokol pentest & uji spoofing: [docs/uji-keamanan.md](docs/uji-keamanan.md).

## Testing & QA

Rincian di [docs/qa.md](docs/qa.md).

- `pnpm test` — unit test + coverage (ambang 80 % untuk modul inti API & shared) dan test
  komponen web.
- `pnpm test:e2e` — integrasi DB & E2E API. `TESTCONTAINERS=1` menjalankan PostgreSQL + Redis
  lewat Docker.
- `pnpm test:browser` — E2E Playwright (login, absensi kamera palsu, cuti → persetujuan,
  laporan). Pasang browser sekali: `pnpm --filter @hris/web test:browser:install`.
- Uji beban: `pnpm --filter @hris/api load:seed` lalu `k6 run load/k6/checkin.js`, atau workflow
  manual **Uji beban (k6)**.

## Deployment & operasional

Produksi satu server: Caddy (HTTPS otomatis) → web → api + worker, PostgreSQL + WAL-G, Redis, SeaweedFS (S3).

- Image: `apps/api/Dockerfile` (target `runtime` & `migrate`), `apps/web/Dockerfile`.
- Compose: `docker/docker-compose.prod.yml` + `docker/.env.prod.example`; monitoring lewat
  `--profile monitoring` (Prometheus + Grafana, `docker/monitoring/`).
- Rilis: tag `vX.Y.Z` → workflow **CD** (GHCR → staging → production) yang menjalankan
  `docker/deploy.sh` di server.
- Proses: `PROCESS_ROLE=api|worker|all`; worker = `node dist/worker.js`. Probe:
  `/api/v1/health` & `/api/v1/health/ready`. Metrik: `/api/v1/metrics` (token `METRICS_TOKEN`).
- Inisialisasi produksi: `node dist/cli/bootstrap.js` (perusahaan + Super Admin).
- Dokumen: [runbook](docs/runbook.md), [backup & PITR](docs/backup.md),
  [go-live](docs/go-live.md), [panduan pengguna](docs/panduan-pengguna.md),
  [panduan admin](docs/panduan-admin.md).

## Perintah umum

| Perintah                              | Fungsi                                         |
| ------------------------------------- | ---------------------------------------------- |
| `pnpm dev`                            | Jalankan semua aplikasi dalam mode development |
| `pnpm build`                          | Build semua paket & aplikasi                   |
| `pnpm lint`                           | ESLint di seluruh workspace                    |
| `pnpm typecheck`                      | Pemeriksaan tipe TypeScript                    |
| `pnpm test`                           | Unit test (Vitest)                             |
| `pnpm test:e2e`                       | Test integrasi DB & E2E API (butuh DB + Redis) |
| `pnpm db:migrate` / `pnpm db:deploy`  | Buat migrasi baru / terapkan migrasi           |
| `pnpm db:seed` / `pnpm db:studio`     | Isi data demo / buka Prisma Studio             |
| `pnpm format`                         | Format kode dengan Prettier                    |
| `pnpm --filter @hris/api <script>`    | Jalankan script di satu paket                  |
| `pnpm docker:up` / `pnpm docker:down` | Nyalakan / matikan layanan pendukung           |

## Konvensi

- **Commit** mengikuti [Conventional Commits](https://www.conventionalcommits.org/) dan diperiksa oleh commitlint.
  Sertakan ID task dari PRD: `feat(attendance): check-in wajah [T-06.05]`.
- **Pre-commit**: Prettier dijalankan otomatis pada file yang di-stage (lint-staged).
- **API** memakai ESM: import relatif diakhiri `.js`. Validasi input memakai skema zod dari `@hris/shared`:
  `@Body({ schema: loginSchema }) body: LoginInput`.
- **Format respons API**: sukses `{ success: true, data, meta? }`, gagal `{ success: false, error: { statusCode, code, message, details? }, path, timestamp, requestId }`.
- Setelah task selesai, centang di [PRD.md](PRD.md) dan perbarui tabel progres.
