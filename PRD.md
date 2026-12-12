# PRD — HRIS dengan Absensi Pengenalan Wajah

| Item | Keterangan |
|---|---|
| Nama produk | HRIS Absensi Karyawan (kode: `hris-face`) |
| Versi dokumen | 1.1 |
| Tanggal | 11 Desember 2026 |
| Status | Draft — siap dikerjakan |
| Stack | Monorepo (Turborepo + pnpm) · Backend NestJS · Frontend Next.js · PostgreSQL (+ pgvector) |

---

## Cara Membaca & Memperbarui Task

- `[ ]` = belum dikerjakan · `[x]` = selesai.
- Setiap task punya ID (mis. `T-03.04`) agar bisa dirujuk di commit/PR, contoh: `feat(attendance): check-in wajah [T-06.05]`.
- Saat task selesai: ubah `[ ]` menjadi `[x]`, lalu perbarui tabel **Ringkasan Progres** di bawah.
- Task dianggap selesai jika memenuhi **Definition of Done** (bagian 13).

### Ringkasan Progres

| Fase | Nama | Jumlah Task | Selesai | Progres |
|---|---|---:|---:|---:|
| 0 | Fondasi Monorepo | 12 | 12 | 100% |
| 1 | Database & Prisma | 10 | 10 | 100% |
| 2 | Autentikasi & Otorisasi | 12 | 12 | 100% |
| 3 | Organisasi & Data Karyawan | 12 | 12 | 100% |
| 4 | Lokasi Kerja, Shift & Jadwal | 10 | 10 | 100% |
| 5 | Registrasi Wajah (Enrollment) | 12 | 11 | 92% |
| 6 | Absensi (Wajah, GPS, Fallback) | 15 | 15 | 100% |
| 7 | Cuti, Izin & Lembur | 12 | 12 | 100% |
| 8 | Approval & Notifikasi | 8 | 8 | 100% |
| 9 | Dashboard & Laporan | 10 | 10 | 100% |
| 10 | Keamanan, Privasi & Audit | 10 | 8 | 80% |
| 11 | Testing & QA | 9 | 4 | 44% |
| 12 | Deployment & Operasional | 10 | 8 | 80% |
| **Total** | | **142** | **132** | **93%** |

---

## 1. Latar Belakang

Pencatatan kehadiran karyawan yang masih manual (tanda tangan, kartu, atau fingerprint terpisah) menimbulkan masalah:

1. **Titip absen** — karyawan mengabsenkan rekannya.
2. **Rekap lambat** — HR menghitung keterlambatan, cuti, dan lembur secara manual di spreadsheet.
3. **Data tersebar** — data karyawan, cuti, dan kehadiran tidak terintegrasi.
4. **Perangkat fingerprint** mahal, rawan antre, dan kurang higienis.

Sistem ini menyatukan data SDM dan absensi dalam satu aplikasi web (responsif/PWA), dengan **verifikasi wajah + deteksi keaktifan (liveness) + lokasi GPS** sebagai cara utama absen.

## 2. Tujuan & Metrik Keberhasilan

| Tujuan | Metrik | Target |
|---|---|---|
| Mencegah titip absen | Persentase absen yang terverifikasi wajah | ≥ 95% |
| Absen cepat | Waktu dari buka kamera sampai absen tercatat (p95) | ≤ 5 detik |
| Akurasi pengenalan | False Accept Rate (FAR) | ≤ 0,1% |
| | False Reject Rate (FRR) | ≤ 3% |
| Rekap otomatis | Waktu HR menyusun rekap bulanan | dari ± 2 hari menjadi < 10 menit |
| Adopsi | Karyawan aktif yang absen via aplikasi pada bulan ke-2 | ≥ 90% |

## 3. Ruang Lingkup

### 3.1 Termasuk (MVP)
- Manajemen organisasi: perusahaan, cabang/lokasi kerja, departemen, jabatan.
- Data induk karyawan (profil, dokumen, status kepegawaian).
- Autentikasi & otorisasi berbasis peran (RBAC).
- Registrasi wajah (enrollment) dengan persetujuan (consent) eksplisit.
- Absensi masuk/pulang dengan **opsi**: wajah + GPS (utama), PIN/QR + foto (fallback), input manual oleh HR (koreksi).
- Shift, jadwal kerja, hari libur.
- Pengajuan cuti, izin, sakit, lembur, dan koreksi absensi dengan alur persetujuan.
- Dashboard & laporan (harian, bulanan, per karyawan), ekspor Excel/PDF.
- Notifikasi dalam aplikasi dan email.
- Audit log.

### 3.2 Tidak Termasuk (fase berikutnya)
- Penggajian (payroll), BPJS, PPh 21.
- Rekrutmen & penilaian kinerja.
- Aplikasi mobile native (MVP memakai PWA).
- Integrasi mesin fingerprint pihak ketiga.

## 4. Pengguna & Peran

| Peran | Deskripsi | Hak akses utama |
|---|---|---|
| **Super Admin** | Pengelola sistem | Semua modul, pengaturan global, manajemen peran |
| **HR Admin** | Staf SDM | Kelola karyawan, shift, lokasi, cuti, laporan, reset wajah, koreksi absensi |
| **Manager / Atasan** | Kepala departemen/tim | Melihat kehadiran tim, menyetujui cuti/lembur/koreksi bawahan |
| **Karyawan** | Pengguna akhir | Absen, lihat riwayat, ajukan cuti/izin/lembur/koreksi, kelola profil |
| **Kiosk** (akun perangkat) | Tablet di pintu masuk | Hanya mode absen bersama (1:N), tanpa akses data lain |

## 5. User Stories Utama

| ID | Sebagai | Saya ingin | Agar |
|---|---|---|---|
| US-01 | Karyawan | absen masuk dengan memindai wajah di HP | absen cepat tanpa antre |
| US-02 | Karyawan | melihat alasan jika absen ditolak (di luar radius, wajah tidak cocok) | tahu apa yang harus diperbaiki |
| US-03 | Karyawan | memakai opsi cadangan (PIN + foto) saat kamera bermasalah | tetap bisa absen |
| US-04 | Karyawan | mendaftarkan wajah sekali dengan persetujuan saya | data biometrik saya dipakai dengan sah |
| US-05 | Karyawan | mengajukan cuti dan melihat sisa kuota | tidak perlu formulir kertas |
| US-06 | Manager | menyetujui/menolak pengajuan tim dari satu halaman | proses cepat |
| US-07 | HR Admin | melihat siapa yang terlambat/tidak hadir hari ini secara real-time | bisa segera menindaklanjuti |
| US-08 | HR Admin | mengekspor rekap kehadiran bulanan ke Excel | untuk keperluan penggajian |
| US-09 | HR Admin | mereset data wajah karyawan | jika penampilan berubah atau terjadi kesalahan |
| US-10 | HR Admin | mengatur geofence per lokasi kerja | absen hanya sah di area kantor |
| US-11 | Petugas | memasang tablet kiosk di pintu masuk | karyawan tanpa HP tetap bisa absen |
| US-12 | Super Admin | melihat audit log perubahan data sensitif | ada jejak pertanggungjawaban |

## 6. Kebutuhan Fungsional

### 6.1 Autentikasi & Otorisasi
- FR-AUTH-01: Login dengan email/NIK + password (hash Argon2id).
- FR-AUTH-02: JWT access token (15 menit) + refresh token (7 hari, rotasi, disimpan di cookie HttpOnly).
- FR-AUTH-03: Lupa/reset password via email.
- FR-AUTH-04: RBAC dengan izin granular (`employee:read`, `attendance:approve`, dst.).
- FR-AUTH-05: Pembatasan percobaan login (rate limit + lockout sementara).
- FR-AUTH-06: Pengikatan perangkat (device binding) opsional — absen hanya dari perangkat terdaftar.

### 6.2 Organisasi & Karyawan
- FR-ORG-01: CRUD perusahaan, cabang (lokasi kerja), departemen (hierarki), jabatan.
- FR-EMP-01: CRUD karyawan: NIK, nama, email, telepon, tanggal lahir, alamat, tanggal masuk, status (tetap/kontrak/magang), departemen, jabatan, atasan langsung, lokasi kerja.
- FR-EMP-02: Unggah dokumen karyawan (KTP, kontrak) ke object storage.
- FR-EMP-03: Impor massal dari Excel dengan validasi per baris.
- FR-EMP-04: Nonaktifkan karyawan (soft delete); data wajah otomatis dihapus.

### 6.3 Lokasi Kerja, Shift & Jadwal
- FR-LOC-01: Lokasi kerja memiliki koordinat dan radius geofence (meter), atau poligon.
- FR-LOC-02: Opsi "WFH/remote" per karyawan atau per hari (geofence tidak diwajibkan).
- FR-SHF-01: Shift: jam masuk, jam pulang, toleransi terlambat, batas awal check-in, shift lintas hari (malam).
- FR-SHF-02: Pola jadwal (mis. 5 hari kerja) dan jadwal rotasi; penugasan per karyawan/departemen.
- FR-SHF-03: Kalender hari libur nasional & cuti bersama.

### 6.4 Registrasi Wajah (Enrollment)
- FR-FACE-01: Karyawan wajib menyetujui **consent biometrik** (teks persetujuan versi tertentu disimpan beserta waktunya) sebelum enrollment.
- FR-FACE-02: Enrollment mengambil **3–5 foto** dari sudut berbeda (depan, sedikit kiri, sedikit kanan) dengan panduan di layar.
- FR-FACE-03: Pemeriksaan kualitas tiap foto: tepat satu wajah, ukuran wajah cukup, pencahayaan, ketajaman, tidak tertutup masker/kacamata hitam.
- FR-FACE-04: Server membuat **embedding wajah** (vektor 128 dimensi, SFace) dan menyimpannya di PostgreSQL terenkripsi AES-256-GCM (kolom `bytea`; pencarian dilakukan di memori API).
- FR-FACE-05: Cek duplikasi: jika wajah sangat mirip dengan karyawan lain, enrollment ditahan untuk ditinjau HR.
- FR-FACE-06: Mode enrollment: mandiri (perlu persetujuan HR) atau didampingi HR.
- FR-FACE-07: HR dapat mereset/menghapus data wajah; karyawan dapat menarik consent (data wajah dihapus, beralih ke metode fallback).

### 6.5 Absensi
- FR-ATT-01: Metode absen (dapat diaktifkan/nonaktifkan per perusahaan/lokasi):
  1. **Wajah + GPS** (utama, verifikasi 1:1 terhadap karyawan yang login).
  2. **Kiosk wajah** (identifikasi 1:N di tablet lokasi).
  3. **Fallback**: PIN/QR dinamis + foto selfie → status *perlu verifikasi* oleh atasan/HR.
  4. **Manual** oleh HR (koreksi) dengan alasan wajib.
- FR-ATT-02: **Liveness detection** (anti-spoofing) — tantangan acak (kedip, menoleh, tersenyum) di klien + pemeriksaan anti-spoof pasif di server.
- FR-ATT-03: Validasi lokasi: jarak ke lokasi kerja ≤ radius; tolak jika akurasi GPS terlalu rendah (> 100 m, dapat diatur); deteksi lokasi palsu sederhana (lompatan jarak tidak wajar).
- FR-ATT-04: Ambang kecocokan wajah dapat diatur (default: cosine similarity ≥ 0,55 untuk 1:1; lebih ketat untuk 1:N).
- FR-ATT-05: Satu sesi = check-in + check-out. Status otomatis: `HADIR`, `TERLAMBAT`, `PULANG_CEPAT`, `TIDAK_HADIR`, `CUTI`, `IZIN`, `SAKIT`, `LIBUR`, `DINAS`.
- FR-ATT-06: Cegah absen ganda (idempotency key + batasan unik per karyawan per tanggal kerja).
- FR-ATT-07: Simpan bukti: skor kecocokan, skor liveness, koordinat, akurasi, IP, user agent, perangkat, dan foto absen (dikompresi, retensi 90 hari, dapat diatur).
- FR-ATT-08: Job terjadwal setiap malam menandai `TIDAK_HADIR` dan melengkapi check-out yang terlupa (`LUPA_CHECKOUT`).
- FR-ATT-09: Pengajuan koreksi absensi oleh karyawan dengan lampiran.
- FR-ATT-10: Halaman riwayat absensi karyawan (kalender + daftar).

### 6.6 Cuti, Izin & Lembur
- FR-LV-01: Jenis cuti dapat dikonfigurasi (tahunan, sakit, melahirkan, menikah, dll.) dengan kuota, akrual, carry-over, dan wajib lampiran atau tidak.
- FR-LV-02: Saldo cuti dihitung otomatis; tidak boleh negatif kecuali diizinkan.
- FR-LV-03: Pengajuan setengah hari / multi hari; hari libur & akhir pekan tidak dihitung.
- FR-OT-01: Pengajuan lembur (sebelum atau sesudah) dengan durasi; dicocokkan dengan jam absen aktual.

### 6.7 Persetujuan & Notifikasi
- FR-APV-01: Alur persetujuan bertingkat (atasan langsung → HR), dapat dikonfigurasi per jenis pengajuan.
- FR-APV-02: Delegasi persetujuan saat atasan cuti.
- FR-NTF-01: Notifikasi dalam aplikasi (real-time via WebSocket/SSE) dan email; push notification PWA (opsional).
- FR-NTF-02: Pengingat absen (mis. 10 menit sebelum shift dan jika belum check-out).

### 6.8 Dashboard & Laporan
- FR-DSH-01: Dashboard HR: jumlah hadir/terlambat/tidak hadir/cuti hari ini, tren 30 hari, peta lokasi check-in.
- FR-DSH-02: Dashboard Manager: kehadiran tim dan pengajuan tertunda.
- FR-DSH-03: Dashboard Karyawan: status hari ini, tombol absen, sisa cuti, ringkasan bulan ini.
- FR-RPT-01: Laporan rekap bulanan per karyawan/departemen (hari kerja, hadir, terlambat & total menit, pulang cepat, alpa, cuti, lembur).
- FR-RPT-02: Ekspor Excel (.xlsx) dan PDF; laporan besar diproses di background job.

### 6.9 Audit & Pengaturan
- FR-AUD-01: Audit log untuk aksi sensitif (login, ubah data karyawan, reset wajah, koreksi absensi, ubah pengaturan, ekspor data).
- FR-SET-01: Pengaturan perusahaan: zona waktu, metode absen aktif, ambang wajah, radius default, retensi foto.

## 7. Kebutuhan Non-Fungsional

| Kategori | Kebutuhan |
|---|---|
| Performa | API p95 < 300 ms (non-wajah); verifikasi wajah p95 < 1,5 detik di server; 200 absen bersamaan pada jam masuk |
| Ketersediaan | 99,5% per bulan |
| Keamanan | OWASP ASVS L2; HTTPS wajib; helmet, CORS ketat, rate limiting; validasi input (zod via Standard Schema) |
| Privasi | Mematuhi **UU No. 27/2022 tentang Pelindungan Data Pribadi** — biometrik adalah data pribadi spesifik: consent eksplisit, tujuan terbatas, enkripsi, hak hapus, retensi terbatas |
| Kompatibilitas | Chrome/Edge/Safari 2 versi terakhir; Android 9+, iOS 15+ (kamera via `getUserMedia`, wajib HTTPS) |
| Aksesibilitas | WCAG 2.1 AA untuk halaman utama |
| Bahasa | Bahasa Indonesia (default), Inggris (i18n siap) |
| Zona waktu | Disimpan UTC, ditampilkan sesuai zona waktu lokasi (WIB/WITA/WIT) |
| Observabilitas | Log terstruktur (pino), metrik (Prometheus), tracing (OpenTelemetry), error tracking (Sentry) |
| Backup | Backup PostgreSQL harian, PITR, uji restore bulanan |

## 8. Arsitektur Sistem

### 8.1 Gambaran Umum

```
┌──────────────────────────┐        HTTPS         ┌─────────────────────────────┐
│ apps/web (Next.js, PWA)  │ ───────────────────▶ │ apps/api (NestJS)           │
│ - Halaman karyawan/HR    │  REST + WebSocket    │ - Auth, RBAC                │
│ - Kamera + deteksi wajah │                      │ - Employees, Attendance ... │
│   & liveness di browser  │                      │ - Face module (embedding,   │
│   (MediaPipe / Human)    │                      │   anti-spoof, matching)     │
└──────────────────────────┘                      │ - BullMQ workers            │
                                                  └──────┬───────┬───────┬──────┘
                                                         │       │       │
                                           ┌─────────────▼┐ ┌────▼───┐ ┌─▼──────────────┐
                                           │ PostgreSQL 16│ │ Redis  │ │ MinIO / S3     │
                                           │ + pgvector   │ │ (queue,│ │ (foto, dokumen)│
                                           └──────────────┘ │ cache) │ └────────────────┘
                                                            └────────┘
```

### 8.2 Struktur Monorepo

```
hris-face/
├── apps/
│   ├── api/                 # NestJS (REST, WebSocket, worker BullMQ)
│   └── web/                 # Next.js App Router (PWA, dashboard, kiosk)
├── packages/
│   ├── database/            # Prisma schema, migrasi, seed, Prisma client
│   ├── shared/              # tipe, enum, skema zod, konstanta (dipakai api & web)
│   ├── ui/                  # komponen UI (shadcn/ui + Tailwind)
│   ├── face-client/         # util kamera, deteksi wajah, liveness di browser
│   ├── eslint-config/
│   └── tsconfig/
├── docker/                  # Dockerfile & docker-compose (postgres, redis, minio)
├── .github/workflows/       # CI/CD
├── turbo.json
├── pnpm-workspace.yaml
└── PRD.md
```

### 8.3 Pilihan Teknologi

| Lapisan | Teknologi |
|---|---|
| Monorepo | Turborepo + pnpm workspaces |
| Backend | NestJS 12 (ESM), TypeScript, Prisma ORM, Passport JWT, zod (Standard Schema), nestjs-pino, BullMQ, `@nestjs/schedule`, `@nestjs/websockets` (Socket.IO), Swagger/OpenAPI |
| Frontend | Next.js 16 (App Router, Turbopack), React 19, TypeScript, Tailwind CSS 4, shadcn/ui, TanStack Query, React Hook Form + zod, next-intl, next-pwa / Serwist |
| Database | PostgreSQL 16 + ekstensi `pgvector` (embedding wajah) dan `postgis` opsional (geofence poligon) |
| Pengenalan wajah | **Klien**: MediaPipe Face Landmarker / `@vladmandic/human` untuk deteksi, panduan posisi & tantangan liveness. **Server**: `@vladmandic/human` (tfjs-node) atau ONNX Runtime Node dengan model ArcFace/InsightFace untuk embedding + model anti-spoof (MiniFASNet) |
| Penyimpanan berkas | MinIO (dev) / S3-compatible (prod) |
| Cache & antrean | Redis 7 |
| Email | Nodemailer + template (MJML/React Email) |
| Testing | Vitest (api & web) + Testing Library, Playwright (E2E), Supertest |
| Deploy | Docker, docker-compose / Kubernetes, Nginx/Caddy (TLS), GitHub Actions |

> **Keputusan penting:** embedding wajah **dihitung di server**, bukan di browser. Jika vektor dihitung di klien, penyerang dapat mengirim vektor palsu. Klien hanya mengirim gambar wajah (yang sudah dipotong) + hasil tantangan liveness; server yang menghitung embedding, anti-spoof, dan kecocokan.

### 8.4 Alur Absensi Wajah (1:1)

```
Karyawan            Web (Next.js)                      API (NestJS)                       DB
   │ buka "Absen"       │                                   │                               │
   │───────────────────▶│ minta lokasi GPS + izin kamera    │                               │
   │                    │── POST /attendance/challenge ────▶│ buat nonce + tantangan acak   │
   │                    │◀──────── {nonce, challenge} ──────│ (simpan di Redis, TTL 60 dtk) │
   │ ikuti tantangan    │ deteksi wajah & liveness lokal    │                               │
   │ (kedip/menoleh)    │ ambil 2–3 frame terbaik           │                               │
   │                    │── POST /attendance/check-in ─────▶│ 1. validasi nonce & token     │
   │                    │   (frames, nonce, lat, lng,       │ 2. cek geofence & akurasi GPS │
   │                    │    accuracy, deviceId)            │ 3. cek jadwal/shift           │
   │                    │                                   │ 4. anti-spoof pasif           │
   │                    │                                   │ 5. hitung embedding ─────────▶│ ambil embedding
   │                    │                                   │ 6. cosine similarity ≥ ambang │ karyawan
   │                    │                                   │ 7. simpan absensi + bukti ───▶│
   │                    │◀──── {status: TERLAMBAT, 08:07} ──│ 8. siarkan event (SSE)        │
   │◀── hasil & alasan ─│                                   │                               │
```

## 9. Model Data (Ringkas)

> Sumber kebenaran: [`packages/database/prisma/schema.prisma`](packages/database/prisma/schema.prisma). Tabel tambahan hasil implementasi: `password_reset_tokens`, `work_schedule_days`, `approval_flow_steps`; jam shift disimpan sebagai menit sejak tengah malam (`start_minute`, `end_minute`).

| Tabel | Kolom penting |
|---|---|
| `companies` | id, name, timezone, settings (jsonb) |
| `work_locations` | id, company_id, name, address, latitude, longitude, radius_m, polygon (opsional), timezone, is_active |
| `departments` | id, company_id, parent_id, name, code, head_employee_id |
| `positions` | id, company_id, name, level |
| `users` | id, email, password_hash, role_id, employee_id, kiosk_location_id (akun kiosk), is_active, last_login_at, failed_login_count, locked_until |
| `roles` / `permissions` / `role_permissions` | RBAC |
| `refresh_tokens` | id, user_id, token_hash, device_info, expires_at, revoked_at |
| `employees` | id, company_id, employee_no (NIK), full_name, email, phone, birth_date, gender, address, join_date, employment_status, department_id, position_id, manager_id, work_location_id, allow_remote, face_status, deleted_at |
| `employee_documents` | id, employee_id, type, file_key, uploaded_by |
| `devices` | id, employee_id / kiosk_location_id, fingerprint, name, is_trusted, last_seen_at |
| `face_consents` | id, employee_id, consent_version, consent_text_hash, agreed_at, ip, revoked_at |
| `face_enrollments` | id, employee_id, status (pending/active/rejected), source (self/hr), model_version, quality_score, photo_count, duplicate_employee_id/score, review_photo_key, reject_reason, reviewer, created_at |
| `face_templates` | id, enrollment_id, employee_id, embedding_enc `bytea` (AES-256-GCM, 128-d), key_id, pose (front/left/right), quality_score, created_at |
| `shifts` | id, company_id, name, start_time, end_time, crosses_midnight, late_tolerance_min, early_checkin_min, break_minutes |
| `work_schedules` / `schedule_assignments` | pola jadwal & penugasan per karyawan per rentang tanggal |
| `holidays` | id, company_id, date, name, type |
| `attendances` | id, employee_id, work_date, shift_id, status, check_in_at, check_out_at, late_minutes, early_leave_minutes, work_minutes, source, is_remote — **UNIQUE(employee_id, work_date)** |
| `attendance_logs` | id, attendance_id, employee_id, work_date, type (IN/OUT), method (FACE/KIOSK/PIN_PHOTO/QR_PHOTO/MANUAL), occurred_at, latitude, longitude, accuracy_m, distance_m, face_score, liveness_score, photo_key, device_id, work_location_id, kiosk_user_id, ip, user_agent, idempotency_key (unik), result (ACCEPTED/REJECTED/PENDING_REVIEW), reject_reason, flags[], note, reviewed_by, reviewed_at |
| `attendance_corrections` | id, employee_id, attendance_id, work_date, requested_check_in, requested_check_out, reason, attachment_key, status, decided_at, cancelled_at |
| `leave_types` | id, company_id, name, annual_quota, accrual_rule, carry_over_max, requires_attachment, is_paid |
| `leave_balances` | id, employee_id, leave_type_id, year, entitled, used, carried_over, adjustment |
| `leave_balance_adjustments` | id, balance_id, delta, note, created_by_id (riwayat penyesuaian manual HR) |
| `leave_requests` | id, employee_id, leave_type_id, start_date, end_date, half_day, total_days, reason, attachment_key, status, decided_at, cancelled_at, cancel_reason |
| `overtime_requests` | id, employee_id, work_date, start_at, end_at, minutes, verified_minutes, reason, status, decided_at, cancelled_at |
| `approval_flows` / `approval_flow_steps` / `approvals` | alur & jejak persetujuan; `approvals` menyimpan company_id, employee_id, approver_type, approver_id/role_id, acted_by_id |
| `notifications` | id, user_id, type, title, body, data, read_at |
| `approval_delegations` | id, company_id, delegator_id, delegate_id, start_date, end_date, reason, created_by_id, revoked_at |
| `push_subscriptions` | id, user_id, endpoint (unik), p256dh, auth, user_agent, last_used_at |
| `audit_logs` | id, actor_user_id, action, entity, entity_id, before (jsonb), after (jsonb), ip, created_at |

## 10. Rancangan API (Ringkas)

Base URL: `/api/v1` · Dokumentasi: `/api/docs` (Swagger)

| Modul | Endpoint |
|---|---|
| Auth | `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `POST /auth/logout-all`, `POST /auth/forgot-password`, `POST /auth/reset-password`, `POST /auth/change-password`, `GET /auth/me` |
| Pengguna & peran | `GET/POST /users`, `GET/PATCH /users/:id`, `POST /users/:id/unlock`, `POST /users/:id/resend-invite`, `GET /roles/permissions`, `GET/POST /roles`, `GET/PATCH/DELETE /roles/:id` |
| Perangkat | `GET /devices/me`, `GET /devices` (HR), `PATCH /devices/:id` (setujui), `DELETE /devices/:id` |
| Organisasi | `GET/POST /companies`, `GET/PATCH/DELETE /companies/:id`, `GET/PATCH /companies/:id/settings`, `GET/POST /departments`, `GET /departments/tree`, `GET/PATCH/DELETE /departments/:id`, `GET/POST /positions`, `PATCH/DELETE /positions/:id`, `GET /organization/lookups`, `GET/POST /work-locations`, `GET/PATCH/DELETE /work-locations/:id`, `POST /work-locations/:id/geofence-check` |
| Karyawan | `GET/PATCH /employees/me`, `GET/POST /employees`, `GET/PATCH /employees/:id`, `POST /employees/:id/deactivate`, `POST /employees/:id/reactivate`, `GET /employees/import/template`, `POST /employees/import` (job), `GET /employees/import/:jobId`, `GET /employees/import/:jobId/errors`, `GET/POST /employees/:id/documents`, `POST /employees/:id/documents/upload-url`, `GET /employees/:id/documents/:documentId/download`, `DELETE /employees/:id/documents/:documentId` |
| Wajah | `GET /face/consent-text`, `POST /face/consent`, `DELETE /face/consent`, `POST /face/enroll` (multipart), `GET /face/status`, `GET /face/enrollments`, `POST /face/enrollments/:id/approve`, `POST /face/enrollments/:id/reject`, `DELETE /employees/:id/face` |
| Absensi | `GET /attendance/today`, `POST /attendance/challenge`, `POST /attendance/check-in`, `POST /attendance/check-out` (multipart `frames[]`), `POST /attendance/fallback` (multipart `photo`), `PUT /attendance/pin`, `GET /attendance/history`, `GET /attendance/logs/:id`, `GET /attendance/daily` (HR/atasan), `GET /attendance/stream` (SSE), `GET /attendance/reviews`, `POST /attendance/logs/:id/approve`, `POST /attendance/logs/:id/reject`, `POST /attendance/manual`, `POST /attendance/corrections` (Fase 7) |
| Kiosk | `GET /kiosk/me`, `POST /kiosk/challenge`, `GET /kiosk/qr`, `POST /kiosk/identify` |
| Shift & jadwal | `GET/POST /shifts`, `PATCH/DELETE /shifts/:id`, `GET/POST /schedules`, `GET /schedules/resolve`, `GET /schedules/calendar`, `GET/PATCH/DELETE /schedules/:id`, `GET/POST /schedule-assignments`, `PATCH/DELETE /schedule-assignments/:id`, `GET/POST /holidays`, `POST /holidays/import`, `POST /holidays/generate-national`, `PATCH/DELETE /holidays/:id`, `GET/POST /remote-days`, `DELETE /remote-days/:id` |
| Cuti & lembur | `/leave-types`, `/leave-balances/me`, `/leave-balances` (+ `/adjust`, `/generate`), `/leave-requests` (+ `/preview`, `/me`, `/:id/cancel`), `/overtime-requests`, `/attendance-corrections` |
| Persetujuan | `GET /approvals/pending`, `GET /approvals/pending/count`, `POST /approvals/:id/approve`, `POST /approvals/:id/reject`, `POST /approvals/bulk`, `GET/POST /approvals/delegations`, `GET /approvals/delegations/candidates`, `DELETE /approvals/delegations/:id`, `GET /approval-flows`, `PUT/DELETE /approval-flows/:requestType` |
| Notifikasi | `GET /notifications`, `GET /notifications/unread-count`, `POST /notifications/:id/read`, `POST /notifications/read-all`, `GET /notifications/stream` (SSE), `GET/PUT /notifications/preferences`, `POST /notifications/push/subscribe`, `POST /notifications/push/unsubscribe` |
| Laporan | `GET /reports/daily`, `GET /reports/monthly`, `GET /reports/discipline`, `GET /reports/discipline/:id`, `GET /reports/face-rejections`, `POST /reports/export` (job), `GET /reports/export/:jobId` |
| Dasbor | `GET /dashboard/hr`, `GET /dashboard/team`, `GET /dashboard/me` |
| Audit & privasi | `GET /audit-logs`, `/audit-logs/facets`, `/audit-logs/:id`, `GET /me/data-export`, `POST /me/privacy/erase-biometrics` |
| Lainnya | `/companies/:id/settings`, `GET /health` |

## 11. Halaman Frontend

| Area | Halaman |
|---|---|
| Publik | Login, Lupa password, Reset password |
| Karyawan | Beranda (tombol absen besar), Absen (kamera + liveness), Riwayat absensi, Pengajuan (cuti/izin/lembur/koreksi), Profil, Registrasi wajah & consent |
| Manager | Kehadiran tim, Persetujuan |
| HR Admin | Dashboard, Karyawan (daftar/detail/impor), Organisasi, Lokasi & geofence (peta Leaflet), Shift & jadwal, Hari libur, Jenis cuti, Antrian review wajah & absen fallback, Koreksi absensi, Laporan, Audit log, Pengaturan |
| Kiosk | Layar absen penuh (1:N), mode terkunci |

## 12. Risiko & Mitigasi

| Risiko | Dampak | Mitigasi |
|---|---|---|
| Spoofing (foto/video/layar) | Titip absen | Liveness aktif (tantangan acak) + anti-spoof pasif di server + nonce sekali pakai |
| Fake GPS | Absen dari luar kantor | Cek akurasi, kecepatan perpindahan tidak wajar, device binding, opsional batasan IP/Wi-Fi kantor |
| Pencahayaan buruk / perangkat lama | FRR tinggi, karyawan frustrasi | Panduan kualitas real-time, fallback PIN + foto, ambang dapat diatur |
| Kebocoran data biometrik | Pelanggaran UU PDP | Simpan embedding saja (bukan foto enrollment mentah), enkripsi, akses dibatasi, audit, hak hapus |
| Bias model pada kelompok tertentu | Ketidakadilan | Uji FAR/FRR pada sampel karyawan yang beragam sebelum go-live |
| Lonjakan beban jam masuk | Lambat/timeout | Worker inferensi terpisah, autoscaling, antrean, cache embedding |

## 13. Definition of Done

Sebuah task dianggap **selesai** jika:
1. Kode di-merge ke branch `main` melalui PR yang di-review.
2. Lint, typecheck, dan seluruh test lulus di CI.
3. Ada unit test untuk logika bisnis; endpoint baru punya e2e test dan dokumentasi Swagger.
4. Tidak ada secret di repositori; migrasi database dapat dijalankan ulang.
5. Checkbox task di PRD ini dicentang dan tabel progres diperbarui.

---

## 14. Rencana Rilis

| Milestone | Isi | Fase |
|---|---|---|
| M1 — Fondasi | Monorepo, DB, auth, data karyawan | 0–3 |
| M2 — Absensi Inti | Lokasi, shift, enrollment wajah, absen wajah + GPS + fallback | 4–6 |
| M3 — HR Lengkap | Cuti, lembur, persetujuan, notifikasi, laporan | 7–9 |
| M4 — Siap Produksi | Hardening keamanan & privasi, QA, pilot, deployment | 10–12 |

---

## 15. Daftar Task

### Fase 0 — Fondasi Monorepo

- [x] **T-00.01** Inisialisasi repositori git, `.gitignore`, `.editorconfig`, `README.md`.
- [x] **T-00.02** Setup pnpm workspaces + Turborepo (`turbo.json` dengan pipeline `build`, `dev`, `lint`, `test`, `typecheck`).
- [x] **T-00.03** Buat `packages/tsconfig` (base, nestjs, nextjs) dan `packages/eslint-config` + Prettier.
- [x] **T-00.04** Scaffold `apps/api` (NestJS) dengan struktur modul, config (`@nestjs/config` + validasi env dengan zod).
- [x] **T-00.05** Scaffold `apps/web` (Next.js App Router, TypeScript, Tailwind, shadcn/ui).
- [x] **T-00.06** Buat `packages/shared` (enum, tipe DTO, skema zod) dan pastikan dapat diimpor oleh api & web.
- [x] **T-00.07** Buat `packages/ui` berisi komponen dasar (Button, Input, Table, Dialog, Toast).
- [x] **T-00.08** `docker/docker-compose.dev.yml`: PostgreSQL 16 + pgvector, Redis, MinIO, Mailpit. Storage S3 = SeaweedFS (pengganti MinIO). Diuji di workflow `Docker` (job compose dev): `pnpm docker:up`, migrasi + seed, lalu `docker/dev-check.mjs` (ekstensi, Redis, presigned PUT/GET + CORS, Mailpit).
- [x] **T-00.09** File `.env.example` untuk api & web; dokumentasi cara menjalankan lokal.
- [x] **T-00.10** Husky + lint-staged + commitlint (Conventional Commits).
- [x] **T-00.11** GitHub Actions CI: install, lint, typecheck, test, build (dengan cache Turborepo). _(lulus di GitHub `kevpasca-dev/pj1`: CI termasuk E2E browser & Testcontainers, serta workflow Keamanan)_
- [x] **T-00.12** Setup Swagger di API, validasi global (`StandardSchemaValidationPipe` + zod), exception filter, format respons standar, logger pino.

### Fase 1 — Database & Prisma

- [x] **T-01.01** Buat `packages/database` dengan Prisma, koneksi PostgreSQL, ekspor Prisma client.
- [x] **T-01.02** Aktifkan ekstensi `vector` (pgvector) via migrasi SQL.
- [x] **T-01.03** Skema: `companies`, `work_locations`, `departments`, `positions`.
- [x] **T-01.04** Skema: `users`, `roles`, `permissions`, `role_permissions`, `refresh_tokens`.
- [x] **T-01.05** Skema: `employees`, `employee_documents`, `devices`.
- [x] **T-01.06** Skema: `face_consents`, `face_templates` (kolom `vector(512)` via `Unsupported` + raw SQL, indeks HNSW).
- [x] **T-01.07** Skema: `shifts`, `work_schedules`, `schedule_assignments`, `holidays`, `attendances`, `attendance_logs`, `attendance_corrections`.
- [x] **T-01.08** Skema: `leave_types`, `leave_balances`, `leave_requests`, `overtime_requests`, `approval_*`, `notifications`, `audit_logs`.
- [x] **T-01.09** Seed: perusahaan demo, peran & izin default, super admin, 3 lokasi, 5 departemen, 30 karyawan, shift standar, hari libur nasional 2027 _(hanya yang tanggalnya tetap/berbasis Paskah; libur Hijriah, Imlek, Nyepi, Waisak & cuti bersama menunggu SKB → diimpor HR di T-04.07)_.
- [x] **T-01.10** `PrismaModule` di NestJS + helper transaksi (`withTransaction`, retry konflik) + soft delete (Prisma Client extension; `$use` middleware sudah dihapus di Prisma 7).

### Fase 2 — Autentikasi & Otorisasi

- [x] **T-02.01** Modul `auth`: login (email/NIK + password, hash Argon2id).
- [x] **T-02.02** Access token JWT + refresh token rotasi (disimpan hash di DB, cookie HttpOnly, Secure, SameSite). _(refresh token disimpan sebagai HMAC-SHA256; pemakaian ulang di luar masa toleransi 30 detik mencabut seluruh family)_
- [x] **T-02.03** Logout & pencabutan refresh token (semua perangkat).
- [x] **T-02.04** Lupa password & reset password via email (token sekali pakai, kedaluwarsa 30 menit).
- [x] **T-02.05** Guard RBAC: dekorator `@Permissions()` + `PermissionsGuard`.
- [x] **T-02.06** Scoping data: manager hanya melihat bawahannya, karyawan hanya data sendiri. _(helper `resolveEmployeeScope`/`employeeScopeWhere`; dipakai modul karyawan & absensi di fase berikutnya)_
- [x] **T-02.07** Rate limiting (`@nestjs/throttler` + Redis) dan lockout setelah 5 kali gagal login.
- [x] **T-02.08** Modul `users` dan manajemen peran (CRUD peran & izin) untuk Super Admin. _(termasuk perlindungan eskalasi hak akses & isolasi antarperusahaan)_
- [x] **T-02.09** Web: halaman login, lupa password, reset password.
- [x] **T-02.10** Web: penanganan sesi (`proxy.ts` Next.js 16, refresh token otomatis, redirect sesuai peran). _(pola BFF: token di cookie HttpOnly milik web)_
- [x] **T-02.11** Web: layout dashboard dengan sidebar dinamis berdasarkan izin. _(menu yang modulnya belum ada menampilkan halaman "segera hadir")_
- [x] **T-02.12** Device binding opsional: registrasi perangkat saat login pertama & persetujuan HR. _(aktif per perusahaan lewat `companies.settings.auth.deviceBindingEnabled`)_

### Fase 3 — Organisasi & Data Karyawan

- [x] **T-03.01** API CRUD perusahaan & pengaturan perusahaan.
- [x] **T-03.02** API CRUD departemen (hierarki/tree) & jabatan.
- [x] **T-03.03** API CRUD karyawan dengan pagination, pencarian, filter (departemen, lokasi, status).
- [x] **T-03.04** Pembuatan akun user otomatis saat karyawan ditambahkan + email undangan.
- [x] **T-03.05** Unggah dokumen karyawan ke MinIO (presigned URL, validasi tipe & ukuran).
- [x] **T-03.06** Impor karyawan dari Excel (template, validasi per baris, laporan error) via job BullMQ.
- [x] **T-03.07** Nonaktifkan karyawan (soft delete) + cabut akses + hapus data wajah.
- [x] **T-03.08** Web: halaman daftar karyawan (tabel, filter, pencarian).
- [x] **T-03.09** Web: form tambah/edit karyawan (multi-tab: data pribadi, kepegawaian, dokumen).
- [x] **T-03.10** Web: halaman detail karyawan (profil, status wajah, ringkasan absensi, cuti).
- [x] **T-03.11** Web: halaman organisasi (departemen tree, jabatan).
- [x] **T-03.12** Web: halaman profil saya (karyawan dapat memperbarui data terbatas).

### Fase 4 — Lokasi Kerja, Shift & Jadwal

- [x] **T-04.01** API CRUD lokasi kerja dengan koordinat & radius (dan poligon opsional).
- [x] **T-04.02** Service geofence: hitung jarak (Haversine) / point-in-polygon + unit test.
- [x] **T-04.03** Web: halaman lokasi dengan peta (Leaflet + OpenStreetMap) untuk menandai titik & radius.
- [x] **T-04.04** API CRUD shift (termasuk shift malam lintas hari).
- [x] **T-04.05** API pola jadwal & penugasan jadwal per karyawan/departemen/rentang tanggal.
- [x] **T-04.06** Service `ScheduleResolver`: menentukan shift & tanggal kerja karyawan untuk waktu tertentu (+ unit test lintas tengah malam & zona waktu).
- [x] **T-04.07** API CRUD hari libur + impor hari libur nasional.
- [x] **T-04.08** Web: halaman shift & jadwal (kalender penugasan).
- [x] **T-04.09** Web: halaman hari libur.
- [x] **T-04.10** Pengaturan remote/WFH per karyawan atau per tanggal.

### Fase 5 — Registrasi Wajah (Enrollment)

- [x] **T-05.01** Riset & pilih model: deteksi (SCRFD/BlazeFace), embedding (ArcFace 512-d), anti-spoof (MiniFASNet); dokumentasikan lisensi & akurasi. _(dipilih OpenCV Zoo: YuNet + SFace 128-d, lisensi MIT/Apache-2.0 — `docs/face-models.md`)_
- [x] **T-05.02** Modul `face` di NestJS: muat model ONNX/tfjs-node sekali saat startup, worker thread untuk inferensi.
- [x] **T-05.03** Fungsi `detectAndAlign(image)` + pemeriksaan kualitas (jumlah wajah, ukuran, blur, pencahayaan, pose).
- [x] **T-05.04** Fungsi `extractEmbedding(alignedFace)` + normalisasi L2 + unit test kemiripan (orang sama vs berbeda).
- [x] **T-05.05** API consent: simpan versi & hash teks persetujuan, IP, waktu; API tarik consent (hapus template).
- [x] **T-05.06** API `POST /face/enroll`: terima 3–5 foto, validasi kualitas, hitung embedding, simpan template (status `pending`/`active`).
- [x] **T-05.07** Cek duplikasi wajah lintas karyawan (pencarian vektor pgvector) → tandai untuk review HR. _(pencarian di memori API setelah dekripsi, cache per perusahaan; pgvector tidak dipakai karena embedding dienkripsi)_
- [x] **T-05.08** Enkripsi embedding saat disimpan (AES-256-GCM, kunci dari KMS/env) atau isolasi skema + izin DB terbatas.
- [x] **T-05.09** `packages/face-client`: hook React `useCamera`, `useFaceDetection` (MediaPipe/Human), overlay panduan posisi wajah.
- [x] **T-05.10** Web: halaman consent + wizard enrollment (depan, kiri, kanan) dengan indikator kualitas real-time.
- [x] **T-05.11** Web (HR): antrean review enrollment, setujui/tolak, reset wajah karyawan.
- [ ] **T-05.12** Uji akurasi internal: dataset uji ≥ 50 orang, hitung FAR/FRR pada beberapa ambang, tetapkan ambang default. _(skrip `pnpm --filter @hris/api face:eval` siap; menunggu dataset)_

### Fase 6 — Absensi (Wajah, GPS, Fallback)

- [x] **T-06.01** API `POST /attendance/challenge`: buat nonce + tantangan liveness acak (Redis, TTL 60 detik, sekali pakai).
  - _Catatan:_ Nonce 128-bit di Redis `attendance:challenge:{nonce}` (TTL dari `attendance.challengeTtlSec`), diambil+dihapus atomik (MULTI GET/DEL, Redis 5 kompatibel), terikat ke user & tujuan (ATTENDANCE/KIOSK). Jumlah aksi `attendance.challengeSteps` (default 2), kiri & kanan tidak muncul bersamaan.
- [x] **T-06.02** Klien: implementasi tantangan liveness (kedip, menoleh kiri/kanan, senyum) dengan landmark wajah.
  - _Catatan:_ `@hris/face-client` `liveness.ts`: state machine murni (blendshape MediaPipe `eyeBlink*`/`mouthSmile*` + yaw dari landmark) → frame `NEUTRAL` + satu frame per aksi, skor klien dikirim sebagai `clientLiveness`. Tanpa model di browser pengguna memotret manual per langkah.
- [x] **T-06.03** Server: anti-spoof pasif pada frame yang dikirim + validasi konsistensi frame (wajah sama antar frame).
  - _Catatan:_ Sesuai keputusan: antarmuka `PassiveAntiSpoof` (token `PASSIVE_ANTI_SPOOF`) + heuristik dulu — konsistensi embedding antar-frame ≥ ambang verifikasi, arah toleh terverifikasi (yaw ≥ 12°), deteksi frame identik/statis, nonce sekali pakai. **Model anti-spoof pasif (mis. MiniFASNet) belum dipasang**; tinggal mengganti provider `NO_PASSIVE_ANTI_SPOOF`.
- [x] **T-06.04** Service verifikasi 1:1: cosine similarity terhadap template aktif karyawan, ambang dari pengaturan.
  - _Catatan:_ Cosine terbaik terhadap template ACTIVE karyawan (galeri in-memory Fase 5) ≥ `face.verifyThreshold`; di bawahnya `FACE_MISMATCH`.
- [x] **T-06.05** API `POST /attendance/check-in` & `check-out`: orkestrasi nonce → geofence → jadwal → anti-spoof → wajah → simpan (transaksi, idempotency key).
  - _Catatan:_ `AttendanceService.checkFace`: idempotensi (`attendance_logs.idempotency_key` unik; kirim ulang → hasil sama, kunci orang lain → 409) → metode aktif → device binding → nonce → jadwal (`TOO_EARLY`, `ALREADY_CHECKED_IN/OUT`, `NOT_CHECKED_IN`) → geofence/WFH → liveness → 1:1 → transaksi `attendances` + `attendance_logs`. Penolakan → 422 dengan `code` alasan.
- [x] **T-06.06** Kalkulasi status: terlambat (menit), pulang cepat, durasi kerja, absen di hari libur.
  - _Catatan:_ `computeAttendance`: terlambat dihitung dari jam masuk bila lewat toleransi, pulang cepat, durasi kerja dipotong istirahat bila ≥ 6 jam, lembur di atas jam pulang; prioritas status Terlambat > Pulang Cepat > Hadir. Absen di hari libur/tanpa jadwal → Hadir + flag `HOLIDAY`/`REST_DAY`/`NO_SCHEDULE`.
- [x] **T-06.07** Simpan `attendance_logs` lengkap (skor, lokasi, perangkat) termasuk percobaan yang ditolak beserta alasannya.
  - _Catatan:_ Kolom baru `attendance_logs`: employee_id, work_date, work_location_id, kiosk_user_id, flags[], note, idempotency_key; semua percobaan (termasuk ditolak) tercatat beserta `reject_reason` dan disiarkan ke monitor.
- [x] **T-06.08** Simpan foto bukti absen (dikompresi, WebP) ke MinIO + job pembersihan sesuai retensi.
  - _Catatan:_ WebP ≤ 480 px di bucket `attendance` (`attendance/{companyId}/{YYYY-MM}/{logId}.webp`), juga untuk percobaan ditolak; job harian `purge-photos` menghapus objek & `photo_key` setelah `attendance.photoRetentionDays`.
- [x] **T-06.09** Deteksi anomali lokasi (akurasi rendah, perpindahan tidak wajar, mock location flag bila tersedia).
  - _Catatan:_ Flag `LOW_ACCURACY`, `IMPOSSIBLE_TRAVEL` (kecepatan antar-log > `attendance.maxTravelSpeedKmh`, jarak > 1 km, 12 jam terakhir), `MOCK_LOCATION` (field `isMocked` dari aplikasi seluler). Dua yang terakhir membuat absen wajah valid menjadi `PENDING_REVIEW`.
- [x] **T-06.10** Metode fallback: PIN/QR dinamis + selfie → status `PENDING_REVIEW` + antrean review atasan/HR.
  - _Catatan:_ `POST /attendance/fallback`: PIN (argon2, kunci sementara `pinMaxAttempts`/`pinLockMinutes`, wajib GPS) atau QR dinamis HMAC `HRISQR1.{lokasi}.{jendela}.{tanda}` yang berganti tiap `qrRotateSec` (jendela sebelumnya masih diterima) + selfie (dicek ada wajah bila mesin siap). Review: `GET /attendance/reviews`, `POST /attendance/logs/:id/approve|reject` (atasan untuk timnya, HR seluruh perusahaan; tidak bisa meninjau diri sendiri). PIN diatur di `/profil`.
- [x] **T-06.11** Mode kiosk: akun perangkat, API `POST /kiosk/identify` (pencarian 1:N pgvector, ambang lebih ketat, top-1 margin), layar kiosk fullscreen.
  - _Catatan:_ Akun kiosk = peran KIOSK + `users.kiosk_location_id` (perusahaan diambil dari lokasi). `POST /kiosk/identify` memakai galeri in-memory (keputusan Fase 5, bukan pgvector) dengan `identifyThreshold` + `identifyMargin`; check-in/out otomatis. `GET /kiosk/qr` untuk QR cadangan. Layar `/kiosk` memulai tantangan saat wajah terdeteksi.
- [x] **T-06.12** Job terjadwal malam: tandai `TIDAK_HADIR`, `LUPA_CHECKOUT`, sinkron dengan cuti/libur.
  - _Catatan:_ BullMQ `attendance-maintenance` (`ATTENDANCE_JOBS`, dimatikan di test): tiap 15 menit sesi terbuka melewati jam pulang + 4 jam (atau 16 jam tanpa shift) → `FORGOT_CHECKOUT`; sekali per perusahaan per tanggal (Redis NX) karyawan berjadwal tanpa absen kemarin → `ABSENT`/`HOLIDAY` atau status jenis cuti yang disetujui; dilewati bila ada check-in menunggu review. Bisa dimatikan per perusahaan (`attendance.autoAbsent`).
- [x] **T-06.13** Web: halaman absen karyawan (izin kamera & lokasi, panduan, hasil sukses/gagal dengan alasan yang jelas).
  - _Catatan:_ `/absensi`: GPS + kamera, alur tantangan, hasil dengan alasan & flag, tab cadangan (PIN/QR + selfie); panduan bila wajah belum terdaftar atau perangkat belum disetujui.
- [x] **T-06.14** Web: riwayat absensi karyawan (kalender + daftar + detail log).
  - _Catatan:_ `GET /attendance/history?month=&employeeId=` → kalender bulanan (status, jam, libur, menunggu review), ringkasan, daftar log; detail `/absensi/log/[id]` dengan foto bukti presigned & koordinat.
- [x] **T-06.15** Web (HR): monitor absensi harian real-time (WebSocket), input manual, dan detail bukti absen.
  - _Catatan:_ Sesuai keputusan memakai **SSE** (bukan WebSocket): `GET /attendance/stream` difilter cakupan, diproksikan `/bff/attendance/stream` (token tetap di cookie HttpOnly). `/tim/absensi`: ringkasan & filter harian (`GET /attendance/daily`), feed langsung, antrean review, dialog koreksi manual (`POST /attendance/manual`).

### Fase 7 — Cuti, Izin & Lembur

- [x] **T-07.01** API CRUD jenis cuti (kuota, akrual, carry-over, wajib lampiran, berbayar) — `/leave-types` (soft delete; jenis tanpa kuota otomatis tanpa akrual/carry-over; opsi `allowNegative`).
- [x] **T-07.02** Service saldo cuti: generate saldo tahunan, akrual bulanan, carry-over (job terjadwal) — `LeaveBalanceService.sync`: hak proporsional sejak bulan masuk, akrual s.d. bulan berjalan, carry-over dari sisa tahun lalu, `used` dihitung ulang dari pengajuan disetujui; job BullMQ tanggal 1 pukul 00:15 (`LEAVE_JOBS`).
- [x] **T-07.03** API pengajuan cuti: hitung hari kerja efektif (tanpa libur/akhir pekan), cek saldo & tumpang tindih — hari efektif mengikuti jadwal karyawan (tanpa jadwal: Senin–Jumat) & hari libur; saldo dicek saat pengajuan & ulang saat persetujuan akhir; batas 30 hari ke belakang; lampiran multipart (PDF/JPG/PNG ≤ 5 MB, dicek tanda tangan file). Persetujuan memakai mesin bertingkat inti (`ApprovalService`) yang dipercepat dari T-08.01.
- [x] **T-07.04** API pembatalan cuti (sebelum/sesudah disetujui) + pengembalian saldo — menunggu: pemohon/HR; disetujui: pemohon hanya sebelum cuti dimulai, HR kapan saja; saldo & baris absensi cuti dikembalikan.
- [x] **T-07.05** Integrasi cuti disetujui → status absensi `CUTI`/`IZIN`/`SAKIT` otomatis — tanggal lampau/hari ini ditandai saat persetujuan akhir (`attendances.leave_request_id`); tanggal mendatang oleh job `closeDays`; hari yang sudah check-in tidak ditimpa.
- [x] **T-07.06** API pengajuan lembur + pencocokan dengan jam absen aktual — jam lokal (lewat tengah malam didukung, maks. 12 jam, ±30 hari); `verified_minutes` = irisan dengan kehadiran di luar jam shift, disegarkan saat dibaca & setelah koreksi.
- [x] **T-07.07** API koreksi absensi (pengajuan, lampiran, penerapan setelah disetujui) — maks. 30 hari ke belakang; diterapkan lewat `AttendanceService.prepareTimes/writeTimes` (status & durasi dihitung ulang, log MANUAL hanya untuk jam yang dikoreksi).
- [x] **T-07.08** Web: form pengajuan cuti/izin/sakit dengan saldo & kalender — `/pengajuan/cuti`: pratinjau hari efektif & sisa saldo, kalender hari yang dihitung/dilewati.
- [x] **T-07.09** Web: form pengajuan lembur — `/pengajuan/lembur`.
- [x] **T-07.10** Web: form koreksi absensi dari halaman riwayat — `/pengajuan/koreksi?tanggal=`; sel kalender di `/absensi` menautkan ke form ini.
- [x] **T-07.11** Web: daftar "Pengajuan Saya" dengan status & riwayat persetujuan — `/pengajuan` (tab cuti/lembur/koreksi, saring status, saldo, riwayat persetujuan, batal). Inbox sederhana `/tim/persetujuan` ditambahkan agar alur bisa dipakai (versi massal di T-08.06).
- [x] **T-07.12** Web (HR): halaman pengaturan jenis cuti & penyesuaian saldo manual — `/cuti`: CRUD jenis cuti, tabel saldo per karyawan, penyesuaian ± dengan alasan, tombol generate saldo tahunan.

### Fase 8 — Approval & Notifikasi

- [x] **T-08.01** Engine persetujuan generik (alur bertingkat per jenis pengajuan, berbasis atasan langsung/peran). Inti `ApprovalService` dari Fase 7 + konfigurasi alur per perusahaan (`GET/PUT/DELETE /approval-flows/:requestType`, maks. 5 langkah, izin `settings:manage`, berlaku untuk pengajuan baru) & halaman `/admin/alur-persetujuan`. Sesuai keputusan, tinjauan wajah & absen cadangan tetap di halamannya sendiri (diberi notifikasi + tautan dari inbox).
- [x] **T-08.02** Delegasi persetujuan saat penyetuju tidak tersedia — tabel `approval_delegations`; selama rentang tanggal (zona waktu perusahaan) penerima melihat & memutuskan langkah yang ditujukan langsung ke pemberi (`delegated_from_id` tercatat, tampil "atas nama"); satu tingkat, tanpa irisan; HR dapat membuat untuk orang lain; halaman `/tim/delegasi`.
- [x] **T-08.03** Modul notifikasi: simpan di DB + kirim real-time — memakai SSE lewat BFF (`/bff/notifications/stream`, Redis pub/sub lintas instance) sesuai keputusan, bukan Socket.IO. Pemicu: pengajuan baru/langkah berikut ke penyetuju (+ penerima delegasi), hasil ke pemohon, pendaftaran wajah & absen cadangan ke peninjau, hasil tinjauan ke karyawan.
- [x] **T-08.04** Email notifikasi via BullMQ (template pengajuan baru, disetujui, ditolak, reset password) — antrean `notification-mail` (retry eksponensial); preferensi per pengguna (`email_notifications`) & per perusahaan (`settings.notifications.emailEnabled`); `MAIL_QUEUE=false` mengirim langsung (test). Reset password/undangan tetap dikirim langsung.
- [x] **T-08.05** Pengingat absen masuk & lupa check-out (job terjadwal) — job tiap 5 menit (`NOTIFICATION_JOBS`); masuk N menit sebelum shift bila belum check-in, pulang N menit setelah jam pulang bila belum check-out (default 10/30 menit, `settings.notifications`); lewati libur & cuti; sekali per hari (Redis NX).
- [x] **T-08.06** Web: inbox persetujuan manager/HR (aksi massal setujui/tolak dengan catatan) — `POST /approvals/bulk` (maks. 50, hasil per langkah); pilih banyak di `/tim/persetujuan`, lencana delegasi, tautan jumlah tinjauan wajah & absen cadangan.
- [x] **T-08.07** Web: ikon notifikasi + daftar notifikasi + tandai sudah dibaca — lonceng real-time di header, halaman `/notifikasi` (filter belum dibaca, tandai semua).
- [x] **T-08.08** Push notification PWA (Web Push, VAPID) — opsional. Paket `web-push`, `push_subscriptions`, `public/sw.js`, tombol aktifkan di Profil/Notifikasi; langganan 404/410 dihapus otomatis; kunci dibuat dengan `pnpm --filter @hris/api push:keys` (kosong = push nonaktif).

### Fase 9 — Dashboard & Laporan

- [x] **T-09.01** API statistik dashboard HR (hari ini, tren 30 hari, per departemen). `GET /dashboard/hr` (`attendance:read-all`): ringkasan hari ini, tren 30 hari (`groupBy(workDate,status)` berindeks), per departemen, daftar terlambat/belum absen, titik GPS hari ini + lokasi kerja, jumlah tertunda.
- [x] **T-09.02** API statistik dashboard manager & karyawan. `GET /dashboard/team` (cakupan TEAM + status anggota hari ini) dan `GET /dashboard/me` (rekap bulan berjalan, pengajuan menunggu, libur terdekat).
- [x] **T-09.03** Web: dashboard HR (kartu ringkasan, grafik tren, daftar terlambat/belum hadir, peta check-in). `/dashboard` untuk HR: kartu ringkasan, grafik tren SVG buatan sendiri (crosshair + tooltip + tabel), batang per departemen, daftar terlambat/belum absen, peta Leaflet + OSM.
- [x] **T-09.04** Web: dashboard manager (kehadiran tim, pengajuan tertunda). Dasbor manager: kartu tim, tren, anggota tim + status hari ini, pintasan pengajuan/absen yang menunggu.
- [x] **T-09.05** Web: beranda karyawan (status hari ini, tombol absen, sisa cuti, ringkasan bulan). Beranda karyawan: status & shift hari ini, tombol absen ke `/absensi`, rekap bulan, sisa cuti, pengajuan menunggu, libur terdekat.
- [x] **T-09.06** API laporan harian & rekap bulanan (query teroptimasi + indeks). `ReportsService` (`apps/api/src/reports/`): kueri sempit berindeks (`attendances(employee_id, work_date)`, `[work_date, status]`) + agregasi murni `report-core.ts` (unit test); alpa = status TIDAK_HADIR + hari kerja lewat tanpa catatan; rentang maks. 92 hari; cakupan HR/manager.
- [x] **T-09.07** Ekspor Excel (ExcelJS) & PDF via job background + unduhan via presigned URL. Antrean BullMQ `report-export`: ExcelJS & pdfkit (A4 lanskap, header diulang, nomor halaman) → bucket `documents` `reports/{companyId}/{jobId}`; status + presigned URL 10 menit hanya untuk pemilik job; izin dibaca ulang saat job jalan; file dihapus otomatis setelah 24 jam.
- [x] **T-09.08** Web: halaman laporan dengan filter (periode, departemen, lokasi, karyawan) & tombol ekspor. `/laporan` dengan tab Harian/Rekap/Disiplin/Penolakan wajah, filter periode (tanggal, bulan, rentang), departemen, lokasi, karyawan, status/urutan/alasan, serta tombol Ekspor Excel/PDF (polling status lewat BFF).
- [x] **T-09.09** Laporan keterlambatan & ketidakhadiran per karyawan (untuk evaluasi). `GET /reports/discipline` (urut terlambat/menit/alpa/pulang cepat, hanya yang bermasalah) + `GET /reports/discipline/:id` rincian hari; halaman `/laporan/karyawan/[id]`.
- [x] **T-09.10** Laporan log penolakan absen wajah (untuk memantau FRR & dugaan spoofing). `GET /reports/face-rejections`: log REJECTED alasan wajah (termasuk wajah tak dikenal di kiosk untuk HR), ringkasan per alasan/metode/hari, karyawan terbanyak, dugaan spoofing, perkiraan FRR (penolakan wajah/kualitas ÷ percobaan yang sampai tahap wajah).

### Fase 10 — Keamanan, Privasi & Audit

- [x] **T-10.01** Interceptor audit log untuk aksi sensitif + halaman audit log (filter & pencarian). `AuditInterceptor` global mencatat semua mutasi berhasil (rute, parameter, body tersamarkan per kata kunci: password/token/pin/embedding…, IP, user agent) tanpa menghambat request; `@Audit` untuk bacaan sensitif (foto absen, dokumen, antrean wajah, ekspor data), `@SkipAudit` untuk absen/kiosk/notifikasi; login berhasil/gagal, logout, ganti/reset password dicatat `AuthService`; perubahan pengaturan dengan nilai sebelum/sesudah. `GET /audit-logs` (+`/facets`, `/:id`, izin `audit:read`, cakupan perusahaan) dan halaman `/admin/audit` (filter entitas/aksi/tanggal/pelaku, pencarian, detail JSON).
- [x] **T-10.02** Hardening HTTP: helmet, CORS whitelist, CSP di Next.js, CSRF protection untuk cookie. API: helmet + CORS `CORS_ORIGINS`. Web: CSP per request di `proxy.ts` (`CSP_MODE` enforce/report-only/off, `STORAGE_PUBLIC_ORIGIN`), X-Frame-Options DENY, Referrer-Policy, Permissions-Policy, COOP, HSTS produksi, `poweredByHeader: false`. CSRF: cookie HttpOnly SameSite=Lax + cek Origin Server Action & BFF.
- [x] **T-10.03** Validasi & sanitasi semua input; batasan ukuran upload gambar; cek MIME sebenarnya. `validation-coverage.spec.ts` memastikan semua `@Body/@Query/@Param` memakai skema zod & semua unggahan dibatasi `fileSize`; foto wajah & frame absen dicek magic bytes JPEG/PNG/WebP (`common/file-signature.ts`); ekspor Excel menetralkan formula injection (`common/spreadsheet.ts`).
- [x] **T-10.04** Manajemen secret (tidak ada secret di repo), rotasi kunci JWT & kunci enkripsi embedding. JWT bertanda `kid` (SHA-256 secret) + `JWT_ACCESS_SECRET_PREVIOUS` di API & web; embedding: `FACE_EMBEDDING_KEY_PREVIOUS` + CLI `face:rotate-key` (enkripsi ulang per batch). gitleaks di CI (`.gitleaks.toml`). Prosedur di `docs/keamanan.md`.
- [x] **T-10.05** Kebijakan retensi: hapus foto absen > 90 hari, template wajah karyawan nonaktif dihapus otomatis. Foto absen: job `purge-photos` (`photoRetentionDays`, bawaan 90). Job harian `privacy-retention` (`PRIVACY_JOBS`): biometrik karyawan yang akunnya nonaktif (`users.deactivated_at`) / datanya dihapus > `privacy.inactiveBiometricDays` (bawaan 30) dihapus & persetujuan dicabut; audit log > `auditLogRetentionDays` (bawaan 730) dihapus. Diatur di `/admin/pengaturan`.
- [x] **T-10.06** Fitur hak subjek data: karyawan dapat mengunduh data pribadinya & meminta penghapusan biometrik. `GET /me/data-export` (JSON lengkap tanpa hash/embedding/kunci S3, 5×/jam, diaudit) dan `POST /me/privacy/erase-biometrics` (konfirmasi password; hapus template, enrollment, foto review & semua foto absen, cabut persetujuan). Halaman `/privasi`.
- [ ] **T-10.07** Dokumen kebijakan privasi & teks consent biometrik (review oleh pihak hukum/DPO). DRAF siap: `docs/kebijakan-privasi.md` + halaman publik `/kebijakan-privasi` (ditautkan dari persetujuan wajah); menunggu tinjauan hukum/DPO.
- [x] **T-10.08** Dependency scanning (npm audit/Snyk) & SAST (CodeQL) di CI. `.github/workflows/security.yml`: `pnpm audit --prod --audit-level=high`, CodeQL `security-extended`, gitleaks; Dependabot npm/actions/docker. Temuan `unzipper` ≤0.12.4 (via exceljs, high, GHSA-2756-j7rr-9464) ditutup dengan `overrides: unzipper: 0.12.5` di `pnpm-workspace.yaml`; audit produksi bersih dari high/critical.
- [ ] **T-10.09** Uji penetrasi dasar (OWASP Top 10) + uji spoofing (foto cetak, layar HP, video). Bagian otomatis: `test/security.e2e-spec.ts`; protokol manual & tabel hasil di `docs/uji-keamanan.md`; menunggu uji fisik di staging.
- [x] **T-10.10** Pembatasan akses DB: user aplikasi dengan hak minimum; tabel `face_templates` hanya diakses modul face. `packages/database/sql/least-privilege.sql`: peran `hris_app` (tanpa SELECT `face_templates.embedding_enc`) & `hris_face` (hanya data wajah); modul wajah memakai `FACE_DATABASE_URL` opsional; dibuktikan `least-privilege.itest.ts` (SET ROLE).

### Fase 11 — Testing & QA

- [x] **T-11.01** Unit test service inti (geofence, ScheduleResolver, kalkulasi status, saldo cuti, face matching) — coverage ≥ 80%. `pnpm test` API & shared memakai `--coverage` dengan ambang 80% untuk modul inti (`coverage.include`); hasil API 95,5% statements / 90,6% branches, shared 93,4% / 85,1%.
- [x] **T-11.02** E2E test API (Supertest + database test via Testcontainers). `test/global-setup.ts`: `TESTCONTAINERS=1` (atau `DATABASE_URL` kosong) menjalankan pgvector + Redis & migrasi; job CI `e2e-testcontainers`. Lokal hanya jalur fallback yang terverifikasi (tanpa Docker).
- [x] **T-11.03** Unit/komponen test frontend (Vitest + Testing Library). Grafik SVG, komponen form, form hapus biometrik, helper format (28 test web).
- [x] **T-11.04** E2E Playwright: login, absen (kamera di-mock dengan video palsu), cuti, persetujuan, laporan. `apps/web/e2e/` (13 test, `pnpm test:browser`, langkah CI); kamera palsu = video Y4M pola sintetis. Menemukan & memperbaiki bug kamera absen cadangan.
- [ ] **T-11.05** Uji beban (k6): 200 check-in bersamaan pada jam masuk, catat p95. Skrip `load/k6/checkin.js`, `load:seed`, workflow manual **Uji beban (k6)** siap; p95 belum diukur (lihat `docs/qa.md`).
- [ ] **T-11.06** Uji kompatibilitas perangkat (Android/iOS low-end & high-end, berbagai browser). Matriks di `docs/qa.md` §3.
- [ ] **T-11.07** Uji kondisi nyata: pencahayaan redup, backlight, berkacamata, berjilbab, bermasker, berjenggot. Protokol di `docs/qa.md` §4.
- [ ] **T-11.08** UAT bersama HR & perwakilan karyawan; catat & tutup temuan. Skenario di `docs/qa.md` §5.
- [ ] **T-11.09** Pilot 2 minggu di 1 lokasi; evaluasi metrik (FAR/FRR, waktu absen, kepuasan). Metrik & target di `docs/qa.md` §6.

### Fase 12 — Deployment & Operasional

- [x] **T-12.01** Dockerfile multi-stage untuk api & web (image ringan, non-root). `apps/api/Dockerfile` (target `runtime` + `migrate`), `apps/web/Dockerfile` (standalone), `.dockerignore`. Diuji di workflow `Docker` (`docker/smoke-test.sh`, runner GitHub): build image api/migrate/web/postgres.
- [x] **T-12.02** `docker-compose.prod.yml` / manifest Kubernetes (api, worker, web, postgres, redis, minio). `docker/docker-compose.prod.yml` + `.env.prod.example` (worker = `dist/worker.js`, profil `monitoring`). Storage S3 memakai SeaweedFS karena image MinIO tidak lagi dipublikasikan. Diuji di workflow `Docker` (`docker/smoke-test.sh`, runner GitHub): semua layanan sehat, migrasi, peran DB berhak minimum, bootstrap + login, metrik.
- [x] **T-12.03** Reverse proxy (Nginx/Caddy) dengan TLS otomatis (wajib HTTPS untuk kamera). `docker/Caddyfile` (API & metrik tidak publik). Diuji di workflow `Docker` (`docker/smoke-test.sh`, runner GitHub) dengan CA lokal Caddy: HTTPS, pengalihan HTTP→HTTPS, HSTS/CSP, API & metrik 404, domain storage. Sertifikat Let's Encrypt asli baru teruji saat domain staging tersedia.
- [ ] **T-12.04** Pipeline CD: build image, push registry, migrasi DB, deploy staging → production. `.github/workflows/cd.yml` (GHCR, environment staging → production) + `docker/deploy.sh` (backup, migrasi, cek sehat, rollback); Ditulis, belum dijalankan (butuh Docker/server): uji di staging. Remote GitHub sudah ada; butuh server staging & secret environment.
- [x] **T-12.05** Health check & readiness probe (`/health`: DB, Redis, model wajah termuat). `/api/v1/health` (liveness) & `/health/ready` (503 bila DB/Redis mati atau model masih dimuat); worker punya server sehat sendiri (port 4001).
- [x] **T-12.06** Monitoring: Prometheus + Grafana (latensi, error rate, jumlah absen, skor wajah), Sentry. `apps/api/src/metrics/` (@prometheus-io/client, `/api/v1/metrics` ber-token), `docker/monitoring/` (scrape, alert, dasbor), Sentry API (`instrument.ts`) & web (`instrumentation.ts`) aktif bila `SENTRY_DSN` diisi.
- [x] **T-12.07** Backup PostgreSQL harian + PITR + uji restore terjadwal. WAL-G v3.0.10 (`docker/postgres/`), base backup harian + retensi + uji restore mingguan, prosedur di `docs/backup.md`. Diuji di workflow `Docker` (`docker/smoke-test.sh`, runner GitHub): arsip WAL, base backup, dan uji restore (recovery + cek data) ke SeaweedFS.
- [x] **T-12.08** Konfigurasi PWA (manifest, ikon, service worker, mode offline untuk halaman statis). `app/manifest.ts`, ikon `scripts/generate-icons.mjs`, `public/sw.js` (cache aset statis + `offline.html`; halaman/data tidak di-cache).
- [x] **T-12.09** Dokumentasi: panduan pengguna (karyawan, manager, HR), panduan admin, runbook operasional. `docs/panduan-pengguna.md`, `docs/panduan-admin.md`, `docs/runbook.md`, `docs/backup.md`.
- [ ] **T-12.10** Go-live: migrasi data karyawan awal, sesi enrollment massal, pelatihan HR. Kegiatan organisasi; daftar periksa di `docs/go-live.md`, inisialisasi produksi `node dist/cli/bootstrap.js`.

---

## 16. Lampiran

### 16.1 Konfigurasi Default

| Kunci | Default |
|---|---|
| `face.verify_threshold` (1:1) | 0,55 (cosine similarity) |
| `face.identify_threshold` (1:N) | 0,62 + margin top-1 vs top-2 ≥ 0,08 |
| `face.liveness_min_score` | 0,80 |
| `face.enroll_photos` | 3 (min) – 5 (maks) |
| `geo.max_accuracy_m` | 100 |
| `geo.default_radius_m` | 150 |
| `attendance.photo_retention_days` | 90 |
| `attendance.challenge_ttl_sec` | 60 |
| `auth.max_failed_login` | 5 (lockout 15 menit) |

> Ambang wajah di atas adalah titik awal; nilai final ditetapkan dari hasil **T-05.12**.

### 16.2 Glosarium

- **Enrollment** — proses pendaftaran wajah karyawan pertama kali.
- **Embedding** — representasi numerik (vektor) wajah yang dipakai untuk membandingkan kemiripan.
- **Verifikasi 1:1** — mencocokkan wajah dengan satu identitas yang diklaim (karyawan yang login).
- **Identifikasi 1:N** — mencari wajah di antara semua karyawan (mode kiosk).
- **Liveness / anti-spoofing** — memastikan yang di depan kamera adalah orang hidup, bukan foto/video.
- **FAR / FRR** — tingkat salah terima / salah tolak.
- **Geofence** — batas area virtual tempat absen dianggap sah.
