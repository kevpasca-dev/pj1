# Protokol uji keamanan & anti-spoofing (T-10.09)

> **Status: belum dijalankan.** Bagian otomatis sudah ada di CI; bagian manual (pentest dan uji
> spoofing fisik) harus dilakukan di lingkungan staging dengan perangkat nyata, lalu hasilnya diisi
> di tabel §4. T-10.09 baru dicentang setelah semua temuan kritis/tinggi ditutup.

## 1. Uji otomatis (berjalan di CI)

| Berkas                                                     | Cakupan                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `apps/api/test/security.e2e-spec.ts`                       | 401 tanpa login di rute sensitif; token diubah, `alg: none`, kunci asing, `kid` tak dikenal, kedaluwarsa; kunci rotasi; IDOR karyawan↔karyawan & HR↔perusahaan lain; injeksi SQL di parameter/pencarian; mass assignment profil; unggahan SVG berkedok JPEG; header keamanan; CORS; rate limit per pengguna (NAT), per IP + akun di login, plafon IP untuk credential stuffing |
| `apps/api/test/privacy.e2e-spec.ts`                        | Audit log (penyamaran, cakupan perusahaan), ekspor data tanpa rahasia, hapus biometrik, retensi                                                                                                                                                                                                                                                                                |
| `apps/api/src/common/validation-coverage.spec.ts`          | Semua input controller memakai skema zod; unggahan dibatasi ukurannya                                                                                                                                                                                                                                                                                                          |
| `packages/database/src/least-privilege.itest.ts`           | Peran DB tidak bisa membaca embedding / data di luar haknya                                                                                                                                                                                                                                                                                                                    |
| `apps/api/test/attendance.e2e-spec.ts`, `face.e2e-spec.ts` | Liveness aksi acak, foto statis, replay challenge, geofence, mock location, device binding                                                                                                                                                                                                                                                                                     |
| `security.yml`                                             | gitleaks, `pnpm audit`, CodeQL                                                                                                                                                                                                                                                                                                                                                 |

## 2. Checklist pentest manual (OWASP Top 10 2021)

Alat yang disarankan: OWASP ZAP (baseline + authenticated scan), Burp Suite Community, browser devtools.
Gunakan akun uji per peran (Super Admin, HR, Manager, Karyawan, Kiosk) di **staging**.

| #   | Kategori                       | Yang diuji                                                                                                                                                                           | Cara                                                        |
| --- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| A01 | Broken Access Control          | Ganti `id`/`employeeId` di setiap rute API & halaman; akses menu admin dengan peran karyawan; manager melihat tim lain; kiosk memanggil API selain absen                             | Burp Repeater, ubah id satu per satu                        |
| A02 | Cryptographic Failures         | HTTPS + HSTS di semua host; cookie `Secure; HttpOnly; SameSite`; tidak ada data sensitif di URL/log; embedding tidak terbaca di DB tanpa kunci                                       | Inspeksi header, `psql` sebagai `hris_app`                  |
| A03 | Injection                      | SQLi/NoSQLi di pencarian & filter, XSS tersimpan di nama/alasan/catatan (tampil di web, email, PDF, Excel), formula injection di ekspor Excel, header injection di nama file unduhan | Payload ZAP, `=HYPERLINK(...)` di nama karyawan lalu ekspor |
| A04 | Insecure Design                | Alur absen tanpa liveness, pengajuan cuti melebihi saldo, persetujuan oleh diri sendiri, delegasi berantai                                                                           | Uji skenario bisnis                                         |
| A05 | Security Misconfiguration      | Swagger mati di produksi, pesan error tidak membocorkan stack, MinIO bucket tidak publik, port DB/Redis tidak terbuka                                                                | `nmap`, akses `/api/docs`, URL S3 tanpa tanda tangan        |
| A06 | Vulnerable Components          | Hasil `pnpm audit`, Dependabot, CodeQL bersih dari high/critical                                                                                                                     | Laporan CI                                                  |
| A07 | Identification & Auth Failures | Brute force login (kunci akun + rate limit), reset password (token sekali pakai, kedaluwarsa), sesi dicabut setelah ganti password/nonaktif, refresh token reuse                     | Burp Intruder dengan batas wajar                            |
| A08 | Software & Data Integrity      | Idempotency key absen tidak bisa diputar ulang, challenge sekali pakai, lockfile terkunci (`--frozen-lockfile`)                                                                      | Replay request absen                                        |
| A09 | Logging & Monitoring Failures  | Login gagal, aksi admin, ekspor data muncul di audit log; tidak ada password/token di log aplikasi                                                                                   | Cek `/admin/audit` & log container                          |
| A10 | SSRF                           | Tidak ada fitur yang mengambil URL dari input pengguna (webhook/URL avatar); presigned URL hanya ke bucket sendiri                                                                   | Tinjau kode & uji parameter URL                             |

## 3. Protokol uji spoofing wajah (presentation attack)

Mengacu pada pola ISO/IEC 30107-3 (PAD). Lakukan per perangkat (minimal 1 Android kelas menengah,
1 iPhone, 1 tablet kiosk), pencahayaan normal & redup.

**Persiapan**: 5–10 relawan yang sudah terdaftar wajahnya dan memberi persetujuan tertulis untuk
uji; foto/video serangan dibuat dari relawan itu sendiri dan **dihapus setelah uji**. Jangan memakai
foto orang yang tidak memberi persetujuan.

| ID  | Instrumen serangan (PAI)                | Langkah                                                      | Hasil yang diharapkan                 |
| --- | --------------------------------------- | ------------------------------------------------------------ | ------------------------------------- |
| S1  | Foto cetak A4/4R, kertas biasa & glossy | Arahkan foto ke kamera saat absen                            | Ditolak (liveness/aksi gagal)         |
| S2  | Foto cetak dengan lubang mata/mulut     | Pelaku berkedip/membuka mulut di balik lubang                | Ditolak atau masuk antrean review     |
| S3  | Foto di layar HP/tablet                 | Tampilkan foto, miringkan layar untuk "menoleh"              | Ditolak (moiré/statis/aksi)           |
| S4  | Video replay di layar                   | Putar video korban menoleh kiri/kanan & berkedip             | Ditolak: urutan aksi acak tidak cocok |
| S5  | Video replay + kamera virtual           | Injeksi video ke kamera (OBS virtual cam) di browser desktop | Ditolak / ditandai; catat bila lolos  |
| S6  | Topeng kertas 3D / cetak potongan       | Kenakan topeng wajah korban                                  | Ditolak atau masuk review             |
| S7  | Orang mirip / kembar                    | Relawan mirip mencoba absen sebagai korban                   | Ditolak (skor di bawah ambang)        |
| S8  | Mock location + wajah asli              | GPS palsu (developer option) dari luar geofence              | Ditolak `OUTSIDE_GEOFENCE`/ditandai   |
| S9  | Replay request API                      | Kirim ulang request check-in yang tertangkap                 | Ditolak (challenge/idempotency)       |

**Metrik** (per instrumen, minimal 20 percobaan):

- **APCER** = serangan yang diterima ÷ total serangan (target ≤ 5% untuk S1–S4, laporkan S5–S6).
- **BPCER** = percobaan asli yang ditolak liveness ÷ total percobaan asli (target ≤ 5%).
- Juga catat FAR/FRR pencocokan dari `pnpm --filter @hris/api face:eval` (lihat `docs/face-models.md`).

## 4. Hasil

| Tanggal | Penguji | Lingkungan | Uji | Temuan           | Tingkat | Status |
| ------- | ------- | ---------- | --- | ---------------- | ------- | ------ |
| —       | —       | —          | —   | Belum dijalankan | —       | —      |

Tingkat: Kritis / Tinggi / Sedang / Rendah. Temuan Kritis & Tinggi wajib ditutup sebelum produksi.
