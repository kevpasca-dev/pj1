# Testing & QA (Fase 11)

Ringkasan lapisan pengujian, cara menjalankannya, dan protokol uji manual yang masih harus
dilakukan bersama pengguna (T-11.05–T-11.09).

## 1. Lapisan otomatis

| Lapisan         | Perintah                           | Cakupan                                                          | Status            |
| --------------- | ---------------------------------- | ---------------------------------------------------------------- | ----------------- |
| Unit + coverage | `pnpm test`                        | API (Vitest + v8), `@hris/shared`, web (jsdom + Testing Library) | wajib lulus       |
| Integrasi DB    | `pnpm test:e2e` (`@hris/database`) | migrasi, soft delete, least-privilege                            | wajib lulus       |
| E2E API         | `pnpm test:e2e` (`@hris/api`)      | semua modul lewat HTTP (Supertest), S3 palsu                     | wajib lulus       |
| E2E browser     | `pnpm test:browser`                | login, absensi (kamera palsu), cuti → persetujuan, laporan       | wajib lulus di CI |
| Uji beban       | workflow **Uji beban (k6)**        | 200 check-in bersamaan                                           | manual (T-11.05)  |

### 1.1 Coverage inti (T-11.01)

`pnpm test` di `apps/api` dan `packages/shared` sudah memakai `--coverage` dengan ambang
**80 %** (statements, branches, functions, lines). Ambang hanya berlaku untuk modul logika inti
(daftar `coverage.include` di `vitest.config.ts`), bukan modul orkestrasi DB yang diuji lewat E2E:

- API: inti absensi & liveness, geofence, jadwal, pengajuan, laporan, pipeline wajah
  (`face/core/**`), kripto & galeri embedding, rotasi kunci, redaksi audit, validasi berkas & sel
  Excel.
- Shared: waktu/zona, saldo cuti, kualitas wajah, konstanta, skema geo/jadwal/karyawan.

Hasil terakhir: API 95,5 % statements / 90,6 % branches; shared 93,4 % / 85,1 %. Laporan HTML ada
di `apps/api/coverage/` (di-gitignore).

Saat menambah modul inti baru, daftarkan di `coverage.include` beserta test-nya.

### 1.2 Database uji (T-11.02)

Ada tiga cara menyediakan PostgreSQL + Redis untuk `test:e2e` API:

1. **CI**: service container (`pgvector/pgvector:pg16`, `redis:7-alpine`) di `ci.yml`.
2. **Testcontainers**: `TESTCONTAINERS=1 pnpm --filter @hris/api test:e2e` menjalankan kedua
   kontainer, menerapkan migrasi, lalu mengarahkan `DATABASE_URL`/`REDIS_URL` ke sana. Butuh
   Docker. Bila `DATABASE_URL` kosong, mode ini dicoba otomatis; tanpa Docker test kembali ke nilai
   bawaan `test/setup-env.ts` dengan peringatan. Job CI `e2e-testcontainers` menguji jalur ini.
3. **Tanpa Docker (lokal)**: PGlite + pgvector (lihat CLAUDE.md), `DATABASE_POOL_MAX=1`.

### 1.3 Komponen web (T-11.03)

Test komponen memakai Testing Library di jsdom (`src/**/*.test.tsx`):

- grafik SVG (label, tabel aksesibel, tooltip);
- komponen form (label ↔ error lewat `aria-describedby`, peran `alert`/`status`);
- form hapus biometrik (konfirmasi, data terkirim, pesan server; server action di-mock);
- helper format/label.

### 1.4 E2E browser (T-11.04)

Playwright 1.66 + Chromium headless (`apps/web/playwright.config.ts`, spesifikasi di
`apps/web/e2e/`).

- Persiapan sekali: `pnpm --filter @hris/web test:browser:install`.
- Butuh `DATABASE_URL` (sudah dimigrasi), Redis, dan build (`pnpm test:browser` lewat Turborepo
  membangun web & API dulu).
- `webServer` menyalakan S3 palsu (4199), API (4100, `FACE_ENGINE=synthetic`), dan web
  (`next start`, 3100). Port ini sengaja berbeda dari `pnpm dev`.
- `global-setup` membuat **perusahaan uji tersendiri per run** dengan password acak (tidak memakai
  password seed). Data sesi ada di `apps/web/e2e/.state/` (di-gitignore).
- **Kamera palsu**: Chromium diberi `--use-file-for-fake-video-capture` berisi video Y4M pola
  kotak-kotak (`e2e/support/fake-video.ts`). Ini bukan wajah; mesin sintetis API menganggap gambar
  berpola sebagai wajah.
- Semua permintaan ke luar localhost diblokir (CDN MediaPipe, tile peta), sehingga deteksi wajah
  di browser memakai mode manual.
- Tombol klien yang dirender server diklik lewat `clickUntil()`, yang mengulang klik sampai
  React terhidrasi.

Uji ini menemukan bug nyata: kamera selfie/QR absen cadangan langsung mati lagi saat dinyalakan.
Penyebabnya, efek cleanup bergantung pada objek `camera` yang berganti tiap render. Sudah
diperbaiki di `fallback-form.tsx`.

## 2. Uji beban (T-11.05) — belum dijalankan

Skrip `load/k6/checkin.js` menjalankan N VU (bawaan 200), satu per karyawan, masing-masing satu
ponsel dengan `X-Forwarded-For` berbeda:

1. `setup()` login semua karyawan.
2. Semua VU start bersamaan, lalu menjalankan `POST /attendance/challenge` →
   `POST /attendance/check-in` dengan frame liveness sintetis yang sesuai tantangan.

Ambang mengikuti PRD §NFR:

- `http_req_duration{name:checkin}` p95 < 1500 ms;
- `{name:challenge}` p95 < 300 ms;
- gagal < 1 %.

Cara menjalankan:

```bash
# 1. API staging/lokal dengan FACE_ENGINE=synthetic, lalu:
LOAD_API_URL=http://localhost:4000/api/v1 LOAD_USERS=200 pnpm --filter @hris/api load:seed
# 2.
k6 run -e API_URL=http://localhost:4000/api/v1 load/k6/checkin.js
```

Atau jalankan workflow GitHub **Uji beban (k6)** (manual, `workflow_dispatch`). Workflow ini
membangun seluruh stack di runner dan mengunggah `summary.json` serta log API.

Yang sudah diverifikasi lokal: `load:seed` (3 karyawan) dan format multipart skrip k6, diputar
ulang di Node. Hasilnya 3/3 `ACCEPTED`; challenge ±10 ms, check-in 86–157 ms (berurutan, mesin
sintetis). Binari k6 tidak dipasang di mesin pengembangan, sehingga **p95 200 bersamaan belum
diukur**.

Catatan penting:

- **Mesin sintetis tidak menjalankan model ONNX.** Uji beban mengukur overhead API, DB, antrean,
  dan S3. Biaya inferensi model diukur terpisah: `pnpm --filter @hris/api face:eval` di mesin
  yang setara produksi.
- **Rate limit & NAT kantor.** Rute terautentikasi dibatasi per pengguna
  (`RATE_LIMIT_PER_MINUTE`, bawaan 120/menit per rute). Endpoint auth publik dibatasi per IP +
  akun/token. Satu IP hanya terkena plafon kasar `RATE_LIMIT_IP_PER_MINUTE` (bawaan 1200/menit
  per rute; login 60/menit), jadi karyawan satu kantor ber-NAT tidak saling memblokir. Untuk
  kantor sangat besar, naikkan plafon IP (≈ 6 × karyawan yang absen pada menit yang sama).

  Uji beban tetap memakai IP berbeda per VU (meniru ponsel berbeda); jalankan k6 dari host yang
  dipercaya `TRUST_PROXY`, atau naikkan `RATE_LIMIT_IP_PER_MINUTE` untuk mensimulasikan satu
  kantor ber-NAT.

- Isi `load/data/` (password uji & frame) di-gitignore.

## 3. Uji kompatibilitas perangkat (T-11.06) — manual

Jalankan alur di bawah pada tiap kombinasi, lalu catat hasilnya (✓ / ✗ + catatan) di matriks.

Alur:

1. Login.
2. Daftar wajah (wizard 3 pose).
3. Check-in wajah (deteksi otomatis aktif?).
4. Absen cadangan PIN + selfie.
5. Notifikasi push.
6. Pengajuan cuti dengan lampiran foto.
7. Mode kiosk (tablet).

| Perangkat (contoh)      | OS            | Browser              | Kelas    | 1   | 2   | 3   | 4   | 5   | 6   | 7   | Catatan |
| ----------------------- | ------------- | -------------------- | -------- | --- | --- | --- | --- | --- | --- | --- | ------- |
| Android RAM 2–3 GB      | Android 10–12 | Chrome               | low-end  |     |     |     |     |     |     | —   |         |
| Android RAM 2–3 GB      | Android 10–12 | Samsung Internet     | low-end  |     |     |     |     |     |     | —   |         |
| Android flagship        | Android 14+   | Chrome               | high-end |     |     |     |     |     |     | —   |         |
| iPhone lama (mis. 8/SE) | iOS 16        | Safari               | low-end  |     |     |     |     |     |     | —   |         |
| iPhone baru             | iOS 18+       | Safari               | high-end |     |     |     |     |     |     | —   |         |
| iPhone                  | iOS 18+       | Chrome (WebKit)      | high-end |     |     |     |     |     |     | —   |         |
| Laptop                  | Windows 11    | Chrome / Edge        | desktop  |     |     |     |     |     |     | —   |         |
| Laptop                  | macOS         | Safari / Firefox     | desktop  |     |     |     |     |     |     | —   |         |
| Tablet kiosk            | Android       | Chrome (layar penuh) | kiosk    |     |     |     |     |     |     |     |         |

Yang diperhatikan:

- waktu buka kamera sampai absen tercatat (target p95 ≤ 5 detik);
- izin kamera/lokasi ditolak lalu diberi ulang;
- orientasi lanskap;
- memori saat MediaPipe dimuat;
- jaringan lambat (DevTools "Slow 4G");
- PWA terpasang vs browser biasa.

## 4. Uji kondisi nyata (T-11.07) — manual, butuh persetujuan peserta

Uji ini memakai wajah asli. Lakukan hanya dengan peserta yang sudah menandatangani persetujuan
biometrik versi terbaru, di lingkungan staging, dan hapus data setelah evaluasi (menu **Privasi &
Data Saya** atau oleh HR).

Untuk tiap kondisi, minimal 5 peserta × 5 percobaan. Catat:

- hasil (diterima / ditolak + alasan);
- skor kecocokan;
- skor liveness;
- waktu.

| Kondisi                       | Variasi                       | Ekspektasi                                                         |
| ----------------------------- | ----------------------------- | ------------------------------------------------------------------ |
| Pencahayaan redup             | ruangan < 50 lux              | ditolak `TOO_DARK` dengan arahan, atau diterima bila skor ≥ ambang |
| Backlight                     | jendela di belakang           | arahan "cahaya dari belakang" / ditolak kualitas                   |
| Kacamata                      | bening, minus tebal           | diterima                                                           |
| Kacamata hitam                | —                             | ditolak (mata tidak terlihat) → absen cadangan                     |
| Berjilbab                     | berbagai model, wajah terbuka | diterima                                                           |
| Bermasker                     | medis / kain                  | sesuai kebijakan perusahaan: ditolak dengan pesan jelas → cadangan |
| Berjenggot / perubahan rambut | sejak pendaftaran             | diterima; bila tidak, perbarui pendaftaran                         |
| Serangan foto                 | foto cetak / layar HP         | **ditolak** (liveness) — lihat `docs/uji-keamanan.md`              |

Hasil per kondisi menjadi masukan kalibrasi ambang (`docs/face-models.md` dan
`face:eval`).

## 5. UAT (T-11.08) — manual

Peserta: HR admin, minimal 2 manajer, minimal 5 karyawan (campuran perangkat). Durasi 1–2 hari.

| No  | Skenario                             | Peran             | Hasil yang diharapkan                  | Lulus? | Temuan |
| --- | ------------------------------------ | ----------------- | -------------------------------------- | ------ | ------ |
| 1   | Login, lupa password, ganti password | semua             | email reset terkirim, sesi lama keluar |        |        |
| 2   | Daftar wajah & persetujuan biometrik | karyawan          | wizard selesai, status "terdaftar"     |        |        |
| 3   | Check-in & check-out wajah di lokasi | karyawan          | tercatat, terlambat sesuai jadwal      |        |        |
| 4   | Absen di luar geofence               | karyawan          | ditolak dengan jarak                   |        |        |
| 5   | Absen cadangan PIN/QR → ditinjau     | karyawan, manajer | menunggu → disetujui                   |        |        |
| 6   | Pengajuan cuti, lembur, koreksi      | karyawan          | saldo & pratinjau benar                |        |        |
| 7   | Persetujuan berjenjang & delegasi    | manajer           | notifikasi, status berubah             |        |        |
| 8   | Kelola karyawan, jadwal, hari libur  | HR                | data tersimpan, impor Excel            |        |        |
| 9   | Laporan & ekspor Excel/PDF           | HR, manajer       | angka cocok dengan data uji            |        |        |
| 10  | Audit log & ekspor data pribadi      | HR, karyawan      | tercatat; ekspor tanpa rahasia         |        |        |
| 11  | Mode kiosk 1:N                       | HR (tablet)       | identifikasi benar, tidak salah orang  |        |        |

Setiap temuan dicatat sebagai issue (label `uat`, prioritas P1–P3). UAT dinyatakan selesai bila
semua P1/P2 ditutup dan diuji ulang.

## 6. Pilot 2 minggu (T-11.09) — manual

Satu lokasi, 20–50 karyawan, absen wajah sebagai metode utama dan cadangan tetap aktif.

| Metrik                       | Sumber                                                 | Target                 |
| ---------------------------- | ------------------------------------------------------ | ---------------------- |
| FRR (penolakan karyawan sah) | laporan **Penolakan wajah** ÷ total percobaan          | ≤ 3 %                  |
| FAR (penerimaan orang lain)  | laporan insiden + audit kiosk; uji silang terkontrol   | ≈ 0 (≤ 0,1 %)          |
| Waktu absen p95              | log percobaan (`occurredAt` − buka kamera) / observasi | ≤ 5 detik              |
| Porsi absen cadangan         | laporan harian, metode PIN/QR                          | ≤ 10 %                 |
| Tiket bantuan                | catatan HR                                             | turun setelah minggu 1 |
| Kepuasan                     | survei skala 1–5 di akhir pilot                        | ≥ 4,0                  |

Evaluasi mingguan bersama HR:

- kalibrasi ambang bila FRR tinggi;
- perbarui pendaftaran wajah karyawan yang sering ditolak;
- putuskan perluasan ke lokasi lain.
