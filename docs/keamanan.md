# Keamanan & privasi (Fase 10)

Ringkasan kontrol keamanan yang diterapkan dan prosedur operasionalnya. Uji keamanan manual:
[uji-keamanan.md](uji-keamanan.md). Kebijakan privasi (DRAF): [kebijakan-privasi.md](kebijakan-privasi.md).

## 1. Audit log (T-10.01)

- **Otomatis**: `AuditInterceptor` global (`apps/api/src/audit/`) mencatat setiap request
  POST/PUT/PATCH/DELETE yang berhasil oleh pengguna login: aksi (`<entitas>.<handler>`), entitas,
  id, rute, parameter, body, IP, dan user agent. Pencatatan berjalan setelah respons, tanpa
  menunggu, dan tidak pernah menggagalkan aksi asal.
- **Disamarkan**: kunci yang salah satu katanya `password`, `token`, `secret`, `pin`, `otp`,
  `embedding`, `authorization`, `cookie`, `auth`, `credential`, `signature` (mis. `newPassword`,
  `attendance_pin_hash`) diganti `[DISAMARKAN]`; isi biner dibuang; JSON > 8 KB diringkas.
- **Dicatat khusus**: login berhasil/gagal (beserta alasan), logout, ganti/reset password
  (`AuthService`), perubahan pengaturan perusahaan (dengan nilai sebelum & sesudah), ekspor data
  pribadi, penghapusan biometrik, dan penghapusan otomatis oleh job retensi.
- **Pembacaan sensitif** ditandai `@Audit()`: detail log absen + foto, unduh dokumen karyawan,
  antrean enrollment wajah, ekspor data pribadi.
- **Tidak dicatat** (`@SkipAudit()`): absen masuk/pulang (sudah tercatat di `attendance_logs`),
  kiosk, notifikasi, endpoint auth (dicatat oleh service).
- **Akses**: `GET /audit-logs` (+ `/facets`, `/:id`) dengan izin `audit:read`; HR hanya melihat
  perusahaannya. Halaman web: **Administrasi → Audit Log**.

## 2. Header HTTP & CSRF (T-10.02)

| Lapisan | Kontrol                                                                                                                                                                   |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API     | helmet (CSP ketat, HSTS, nosniff, frameguard), CORS hanya `CORS_ORIGINS`, `x-powered-by` mati                                                                             |
| Web     | CSP per request di `proxy.ts` (`CSP_MODE`), `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy` (kamera/lokasi hanya origin sendiri), COOP, HSTS di produksi |
| CSRF    | Cookie sesi `HttpOnly` + `SameSite=Lax`; Server Action divalidasi Next.js (Origin); BFF `/bff/*` menolak request non-GET dengan `Origin` asing                            |

CSP web tidak memakai nonce karena halaman memakai Cache Components (shell diprerender), sehingga
skrip inline Next.js butuh `'unsafe-inline'`. Sumber skrip, koneksi, gambar, dan frame tetap dibatasi.
Isi `STORAGE_PUBLIC_ORIGIN` dengan origin storage S3 agar foto presigned tampil.

## 3. Validasi input & unggahan (T-10.03)

- Semua `@Body/@Query/@Param` wajib memakai skema zod; `src/common/validation-coverage.spec.ts`
  gagal bila ada endpoint tanpa skema atau unggahan tanpa batas `fileSize`.
- Gambar (wajah, frame absen) dicek **magic bytes** (JPEG/PNG/WebP), bukan hanya Content-Type,
  lalu didekode ulang dengan sharp. Lampiran pengajuan: PDF/JPG/PNG dengan tanda tangan file.
- Ekspor Excel: teks yang diawali `= + - @` diberi awalan `'` (cegah formula injection).
- Prisma memakai query berparameter; tidak ada SQL mentah dari input pengguna.

## 4. Manajemen secret & rotasi kunci (T-10.04)

- Secret hanya di environment (`.env` di-gitignore; contoh di `.env.example` berisi nilai palsu).
  CI menjalankan **gitleaks** atas seluruh riwayat git (`.github/workflows/security.yml`,
  pengecualian di `.gitleaks.toml`). Produksi: simpan di secret manager platform (mis. Docker
  secrets, Vault, GitHub Environments), bukan di image.
- Buat secret: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`.

### Rotasi `JWT_ACCESS_SECRET`

Token akses membawa header `kid` = 16 hex pertama SHA-256 secret.

1. Set `JWT_ACCESS_SECRET_PREVIOUS` = secret lama dan `JWT_ACCESS_SECRET` = secret baru di
   **API dan web** sekaligus, lalu deploy keduanya.
2. Token lama tetap valid sampai kedaluwarsa (maks. `JWT_ACCESS_TTL_SECONDS`, bawaan 15 menit);
   refresh token tidak terpengaruh.
3. Setelah satu masa berlaku, hapus `JWT_ACCESS_SECRET_PREVIOUS` dan deploy ulang.

Rotasi darurat (secret bocor): ganti tanpa mengisi `_PREVIOUS` (semua sesi harus refresh) dan
ganti juga `TOKEN_HASH_SECRET` bila ikut bocor (semua refresh token & tautan reset tidak berlaku).

### Rotasi `FACE_EMBEDDING_KEY`

Setiap template menyimpan `key_id` (8 hex SHA-256 kunci).

1. Set `FACE_EMBEDDING_KEY_PREVIOUS` = kunci lama, `FACE_EMBEDDING_KEY` = kunci baru; deploy.
   Pencocokan wajah tetap jalan (template lama didekripsi dengan kunci lama).
2. Jalankan `pnpm --filter @hris/api face:rotate-key` (memakai `FACE_DATABASE_URL` bila diisi).
   Ulangi sampai keluaran `remaining: 0`; template gagal dilaporkan per id.
3. Hapus `FACE_EMBEDDING_KEY_PREVIOUS`, deploy ulang, lalu musnahkan kunci lama dari secret manager.

## 5. Retensi data (T-10.05)

Job harian (`privacy-retention`, 02.30 WIB, `PRIVACY_JOBS`) dan job foto absen
(`attendance-maintenance/purge-photos`). Diatur per perusahaan di **Administrasi → Pengaturan**:

| Pengaturan                      | Bawaan | Efek                                                                                                                                                                         |
| ------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `attendance.photoRetentionDays` | 90     | Foto bukti absen dihapus dari S3, `photo_key` dikosongkan                                                                                                                    |
| `privacy.inactiveBiometricDays` | 30     | Template, enrollment, foto review wajah dihapus & persetujuan dicabut untuk karyawan yang akunnya nonaktif (`users.deactivated_at`) atau datanya dihapus lebih lama dari ini |
| `privacy.auditLogRetentionDays` | 730    | Audit log lebih tua dihapus (minimal 365)                                                                                                                                    |

Menghapus data karyawan langsung menghapus template wajahnya.

## 6. Hak subjek data (T-10.06)

- `GET /me/data-export` → JSON seluruh data pribadi pengguna (akun, profil, absensi & log, pengajuan,
  persetujuan & metadata enrollment, perangkat, dokumen, notifikasi). Hash password/PIN, embedding,
  sidik jari perangkat, dan kunci objek S3 tidak disertakan. Dibatasi 5×/jam, dicatat di audit log.
- `POST /me/privacy/erase-biometrics` (`currentPassword`) → hapus template, enrollment, foto review,
  dan semua foto bukti absen milik sendiri; persetujuan dicabut. Riwayat absensi tetap disimpan.
- Halaman web: **Privasi & Data Saya** (`/privasi`); kebijakan publik di `/kebijakan-privasi`.

## 7. Pemindaian dependensi & SAST (T-10.08)

`.github/workflows/security.yml`: gitleaks, `pnpm audit --prod --audit-level=high` (gagal bila ada
kerentanan high/critical di dependensi produksi), CodeQL `security-extended`. Dependabot
(`.github/dependabot.yml`) membuka PR pembaruan npm, GitHub Actions, dan image Docker.

## 8. Peran database least-privilege (T-10.10)

`packages/database/sql/least-privilege.sql` (jalankan sebagai pemilik skema setelah setiap migrasi):

| Peran                                          | Hak                                                                                                                                                     |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| pemilik skema                                  | Menjalankan migrasi Prisma (`db:deploy`), tidak dipakai aplikasi                                                                                        |
| `hris_app` (API, `DATABASE_URL`)               | CRUD semua tabel; `face_templates` hanya INSERT/DELETE + SELECT kolom non-embedding; tanpa akses `_prisma_migrations`                                   |
| `hris_face` (modul wajah, `FACE_DATABASE_URL`) | SELECT `face_templates`, UPDATE `embedding_enc`/`key_id` (rotasi), SELECT `employees(id, company_id, deleted_at)` & `face_enrollments(id, status)` saja |

Buat akun login sebagai anggota peran tersebut (password di secret manager), contoh:

```sql
CREATE ROLE hris_api LOGIN PASSWORD '<acak>' IN ROLE hris_app;
CREATE ROLE hris_api_face LOGIN PASSWORD '<acak>' IN ROLE hris_face;
```

Bukti: `packages/database/src/least-privilege.itest.ts` menjalankan kueri Prisma yang sama dengan
API di bawah `SET ROLE` dan memastikan `hris_app` ditolak membaca embedding sedangkan `hris_face`
tidak bisa membaca data lain.
