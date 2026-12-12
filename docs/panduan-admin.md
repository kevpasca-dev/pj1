# Panduan Admin Aplikasi (T-12.09)

Untuk **Super Admin** dan **Admin HR** yang mengelola konfigurasi aplikasi (bukan server — lihat
`docs/runbook.md` untuk operasional TI).

## 1. Pengguna & akses

**Administrasi → Pengguna**

- Akun karyawan dibuat dari data karyawan (email kantor/NIK). Akun dapat dinonaktifkan, dibuka
  kuncinya, atau dipaksa keluar dari semua perangkat (cabut sesi).
- **Akun kiosk**: peran _Kiosk_, terikat ke satu lokasi kerja; dipakai di tablet absen bersama.
- Jangan berbagi akun. Super Admin sebaiknya 2 orang (cadangan), bukan akun bersama.

**Administrasi → Peran & Izin**

- Peran sistem: Super Admin, Admin HR, Manager, Karyawan, Kiosk. Izinnya dapat disesuaikan; peran
  kustom dapat dibuat per perusahaan.
- Prinsip hak minimum: beri izin `face:review`, `audit:read`, `report:read` hanya ke yang perlu.

**Administrasi → Perangkat**

- Perangkat yang dipakai absen (HP karyawan, tablet kiosk). Perangkat hilang → cabut agar tidak
  bisa dipakai absen lagi.

## 2. Alur persetujuan

**Administrasi → Alur Persetujuan**: atur tahapan per jenis pengajuan (cuti/lembur/koreksi), mis.
_Atasan langsung → HR_. Tahap dapat dilewati bila penyetuju sama, dan batas waktu eskalasi diatur di
sini. Perubahan alur hanya berlaku untuk pengajuan baru.

## 3. Pengaturan perusahaan

**Administrasi → Pengaturan**

- **Metode absen**: wajah (mandiri), kiosk, PIN + foto, QR + foto. Matikan metode yang tidak dipakai.
- **Wajah**: ambang kecocokan, wajib verifikasi HR untuk pendaftaran, liveness aktif. Naikkan ambang
  bila ada indikasi salah kenali; turunkan sedikit bila banyak penolakan sah (pantau dasbor Grafana
  "Skor wajah" bersama TI).
- **Geofence**: radius bawaan, akurasi GPS minimum, perlakuan absen di luar radius (tolak / menunggu
  review), izin kerja jarak jauh.
- **Privasi & retensi**: lama simpan foto absen, template wajah karyawan nonaktif, audit log.
  Retensi dijalankan otomatis setiap hari.

## 4. Audit

**Administrasi → Audit Log**: semua perubahan data dan akses sensitif (lihat foto absen, ekspor,
akses data biometrik, login gagal). Saring per pengguna/aksi/tanggal. Tinjau bulanan; ekspor bila
diminta auditor.

## 5. Tablet kiosk

1. Pasang tablet tetap di dinding, setinggi wajah, cahaya dari depan (bukan membelakangi jendela).
2. Buka aplikasi, login dengan akun kiosk, pasang ke layar utama, aktifkan mode layar penuh/kunci
   aplikasi (_screen pinning_ Android / _Guided Access_ iPad).
3. Menu **Mode Kiosk** → izinkan kamera. Kiosk terus mengenali wajah yang lewat.
4. Hubungkan ke listrik & Wi-Fi kantor yang stabil.

## 6. Pertanyaan umum

| Masalah                             | Penanganan                                                                                  |
| ----------------------------------- | ------------------------------------------------------------------------------------------- |
| Karyawan selalu "wajah tidak cocok" | Minta daftar ulang wajah di pencahayaan baik; HR cek di Verifikasi Wajah                    |
| "Di luar lokasi" padahal di kantor  | Cek koordinat & radius lokasi; akurasi GPS HP (aktifkan mode akurasi tinggi)                |
| Email tidak terkirim                | Laporkan ke TI (SMTP; antrean `notification-mail` di runbook)                               |
| Lupa password Super Admin           | Pakai "Lupa password"; bila email tidak bisa, Super Admin kedua mereset lewat menu Pengguna |
| Karyawan keluar                     | Nonaktifkan akun; cabut perangkat; data biometrik dihapus sesuai retensi                    |
