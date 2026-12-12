# Kebijakan Privasi — HRIS Absensi

> **DRAF 2026-12 — belum ditinjau pihak hukum/DPO (T-10.07).** Isi sama dengan halaman publik
> `/kebijakan-privasi` (sumber: `apps/web/src/lib/privacy-policy.ts`; ubah keduanya bersamaan).
> Teks persetujuan biometrik yang ditampilkan saat pendaftaran wajah ada di `FACE_CONSENT_TEXT`
> (`packages/shared/src/face.ts`, versi `FACE_CONSENT_VERSION`). Mengubah teks persetujuan wajib menaikkan
> versinya sehingga karyawan diminta menyetujui ulang.

## Hal yang perlu ditinjau hukum/DPO

- Identitas pengendali data & kontak DPO (bagian 9).
- Masa simpan riwayat absensi/cuti/lembur sesuai kewajiban ketenagakerjaan & perpajakan perusahaan.
- Daftar pemroses data (hosting, penyimpanan berkas, email) dan lokasi pusat data.
- Penilaian dampak pelindungan data (DPIA) untuk pemrosesan biometrik.
- Kesesuaian teks persetujuan biometrik dengan kebijakan ini.

## 1. Tentang kebijakan ini

Kebijakan ini menjelaskan bagaimana perusahaan sebagai pengendali data pribadi memproses data pribadi karyawan melalui aplikasi HRIS Absensi, sesuai Undang-Undang Nomor 27 Tahun 2022 tentang Pelindungan Data Pribadi (UU PDP).

## 2. Data yang kami proses

- Data identitas & kepegawaian: nama, NIK karyawan, email, nomor HP, tanggal lahir, jenis kelamin, alamat, departemen, jabatan, atasan, lokasi kerja, status & tanggal masuk kerja, dokumen kepegawaian yang diunggah HR.
- Data absensi: waktu masuk/pulang, metode absen, status kehadiran, lokasi GPS & akurasinya saat absen, alamat IP, jenis perangkat/browser, serta foto bukti absen.
- Data biometrik (data pribadi spesifik): templat wajah numerik (embedding) yang dibuat dari foto pendaftaran, skor kemiripan, dan hasil pemeriksaan keaktifan (liveness).
- Data pengajuan: cuti, lembur, koreksi absensi beserta lampiran dan riwayat persetujuannya.
- Data akun & keamanan: email login, password dalam bentuk hash, riwayat login, perangkat terdaftar, langganan notifikasi, serta audit log aksi sensitif.

## 3. Tujuan & dasar pemrosesan

- Pencatatan kehadiran dan perhitungan jam kerja, keterlambatan, cuti, dan lembur — pelaksanaan perjanjian kerja dan kewajiban hukum ketenagakerjaan.
- Verifikasi wajah untuk mencegah titip absen — berdasarkan persetujuan eksplisit Anda. Tanpa persetujuan, Anda tetap dapat absen dengan metode cadangan (PIN/QR + foto atau input HR).
- Validasi lokasi absen (geofence) — kepentingan sah perusahaan memastikan kehadiran di lokasi kerja.
- Keamanan sistem dan pencegahan penyalahgunaan (audit log, pembatasan percobaan login) — kepentingan sah dan kewajiban keamanan pengendali data.

## 4. Pelindungan data biometrik

- Foto pendaftaran tidak disimpan permanen; yang disimpan hanya templat numerik yang dienkripsi AES-256-GCM dengan kunci terpisah dari database.
- Templat hanya dapat dibaca modul pengenalan wajah melalui akun database khusus; bagian aplikasi lain dan petugas HR tidak dapat membacanya.
- Foto sementara untuk peninjauan HR dihapus setelah keputusan.
- Data biometrik tidak dijual, tidak dibagikan ke pihak ketiga, dan tidak dipakai untuk tujuan selain absensi.

## 5. Masa penyimpanan

- Foto bukti absen: dihapus otomatis setelah masa retensi yang ditetapkan perusahaan (bawaan 90 hari).
- Templat wajah: dihapus saat Anda menarik persetujuan atau meminta penghapusan, saat HR mereset data wajah, saat data karyawan dihapus, dan otomatis setelah akun nonaktif melewati masa retensi (bawaan 30 hari).
- Riwayat absensi, cuti, dan lembur: selama hubungan kerja dan masa penyimpanan yang diwajibkan peraturan ketenagakerjaan/perpajakan.
- Audit log: dihapus otomatis setelah masa retensi yang ditetapkan perusahaan (bawaan 2 tahun).

## 6. Siapa yang dapat mengakses

Akses dibatasi berdasarkan peran: karyawan melihat datanya sendiri, atasan melihat data absensi timnya, HR melihat data karyawan perusahaannya, dan administrator sistem mengelola konfigurasi. Akses dan perubahan data sensitif dicatat di audit log. Penyedia infrastruktur (server, penyimpanan berkas, email) memproses data atas instruksi perusahaan berdasarkan perjanjian pemrosesan data.

## 7. Hak Anda

- Mendapatkan informasi tentang pemrosesan data pribadi Anda (kebijakan ini).
- Mengakses dan memperoleh salinan data pribadi Anda — menu Privasi & Data Saya → Unduh data pribadi.
- Memperbaiki data yang tidak akurat — menu Profil Saya atau melalui HR.
- Menarik persetujuan biometrik kapan saja — menu Wajah Saya.
- Meminta penghapusan data biometrik — menu Privasi & Data Saya → Hapus data biometrik saya.
- Mengajukan keberatan atau pengaduan kepada petugas pelindungan data (DPO) perusahaan dan otoritas pelindungan data pribadi.

## 8. Keamanan

Kami menerapkan enkripsi saat transit (HTTPS) dan untuk data biometrik saat disimpan, kontrol akses berbasis peran, pembatasan percobaan login, audit log, pembaruan dependensi berkala, dan pengujian keamanan. Bila terjadi kegagalan pelindungan data pribadi, perusahaan memberi tahu Anda dan otoritas paling lambat 3 × 24 jam sesuai UU PDP.

## 9. Kontak

Pertanyaan dan permintaan terkait data pribadi dapat disampaikan kepada HR atau petugas pelindungan data (DPO) perusahaan: [ISI NAMA, EMAIL, DAN ALAMAT DPO].
