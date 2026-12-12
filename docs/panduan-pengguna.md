# Panduan Pengguna HRIS Absensi (T-12.09)

Panduan ini untuk **karyawan**, **atasan (manager)**, dan **HR**. Menu yang tampil menyesuaikan
peran Anda; bila menu yang disebut di sini tidak terlihat, hubungi HR atau admin.

---

## Bagian A — Karyawan

### A1. Masuk & memasang aplikasi

1. Buka alamat HRIS kantor di browser HP (Chrome/Safari terbaru). Wajib alamat `https://`.
2. Masuk dengan **email kantor atau NIK** dan password. Lupa password → **Lupa password?** →
   tautan dikirim ke email Anda.
3. **Pasang ke layar utama** agar terasa seperti aplikasi:
   - Android/Chrome: menu ⋮ → _Instal aplikasi_ / _Tambahkan ke layar utama_.
   - iPhone/Safari: tombol Bagikan → _Tambah ke Layar Utama_.
4. Izinkan **kamera** dan **lokasi** saat diminta. Tanpa izin ini absen wajah/lokasi tidak bisa.

> Akun terkunci sementara setelah beberapa kali salah password. Tunggu beberapa menit atau minta
> HR membuka kunci.

### A2. Mendaftarkan wajah (sekali)

Menu **Wajah Saya**:

1. Baca dan setujui **persetujuan penggunaan data biometrik**. Anda boleh menolak; absen tetap bisa
   lewat metode lain yang diaktifkan kantor (PIN/QR + foto).
2. Ikuti panduan di layar: wajah di dalam bingkai, pencahayaan cukup dari depan, tanpa masker/kacamata
   hitam, lalu ambil beberapa foto dari sudut yang diminta.
3. Pendaftaran bisa langsung aktif atau **menunggu verifikasi HR** (sesuai pengaturan kantor).

Anda dapat menghapus data wajah kapan saja dari menu yang sama atau **Privasi & Data Saya**.

### A3. Absen masuk & pulang

Menu **Absensi Saya**:

1. Tekan **Absen Masuk** (atau **Absen Pulang**).
2. Izinkan lokasi; aplikasi memeriksa Anda berada di radius lokasi kerja.
3. Ikuti instruksi **liveness** (mis. menoleh ke kiri/kanan) sambil menghadap kamera.
4. Hasil:
   - **Diterima** — tercatat, status tepat waktu/terlambat tampil.
   - **Menunggu review** — absen tercatat tetapi perlu dicek atasan/HR (mis. di luar radius, skor
     wajah rendah).
   - **Ditolak** — alasan ditampilkan (wajah tidak cocok, di luar lokasi, dll.). Coba lagi dengan
     pencahayaan lebih baik, atau gunakan metode cadangan.
5. **Metode cadangan** (bila diaktifkan kantor): PIN + foto atau pindai QR di lokasi + foto.
6. Di kantor dengan **tablet kiosk**: cukup berdiri di depan kiosk, kiosk mengenali wajah Anda.

Tips: bersihkan lensa kamera, jangan membelakangi jendela, pastikan GPS aktif dan akurat.

Absen **tidak bisa luring** — waktu, lokasi, dan wajah diverifikasi server. Bila jaringan bermasalah,
ajukan **koreksi absensi**.

### A4. Pengajuan cuti, lembur, dan koreksi absensi

Menu **Pengajuan Saya** → pilih **Cuti**, **Lembur**, atau **Koreksi**:

- **Cuti**: pilih jenis cuti, tanggal, alasan, lampiran bila wajib (mis. surat dokter). Saldo cuti
  tampil sebelum dikirim.
- **Lembur**: tanggal, jam mulai–selesai, alasan.
- **Koreksi absensi**: tanggal, jam masuk/pulang yang benar, alasan (mis. lupa absen, jaringan mati).

Status pengajuan dan riwayat persetujuan (siapa menyetujui/menolak, kapan) tampil di daftar. Pengajuan
yang belum diproses dapat **dibatalkan**.

### A5. Notifikasi

Menu **Notifikasi**: daftar pemberitahuan (persetujuan, pengingat absen, dll.). Aktifkan
**notifikasi push** di perangkat agar pengingat muncul walau aplikasi tertutup, dan atur salinan email.

### A6. Profil & privasi

- **Profil Saya**: data diri, jabatan, atasan. Perubahan data resmi melalui HR.
- **Privasi & Data Saya**: lihat data yang disimpan, unduh salinan data, cabut persetujuan biometrik,
  atau ajukan penghapusan sesuai kebijakan privasi (`/kebijakan-privasi`).

---

## Bagian B — Atasan (Manager)

Semua fitur karyawan berlaku, ditambah menu **Tim**:

### B1. Absensi Tim

Pantau kehadiran bawahan hari ini secara langsung (hadir, terlambat, belum absen, cuti) dan riwayat
per tanggal. Absen berstatus **menunggu review** dapat **disetujui** atau **ditolak** dengan catatan.

### B2. Persetujuan

Daftar pengajuan cuti, lembur, dan koreksi yang menunggu Anda:

1. Buka pengajuan → periksa detail, saldo cuti, dan lampiran.
2. **Setujui** atau **Tolak** (alasan wajib saat menolak).
3. Alur bisa bertingkat (mis. atasan → HR); pengajuan otomatis berlanjut ke penyetuju berikutnya.

Dasbor menampilkan jumlah pengajuan yang menunggu.

### B3. Delegasi

Saat cuti/dinas, tetapkan **delegasi** agar rekan lain menyetujui pengajuan tim Anda selama periode
tertentu. Delegasi berakhir otomatis.

---

## Bagian C — HR

Menu **SDM** (sesuai izin):

| Menu                 | Kegunaan                                                                                                                          |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| **Karyawan**         | Tambah/ubah karyawan, **impor massal dari Excel** (unduh template di halaman impor), dokumen karyawan, status kerja, atasan       |
| **Organisasi**       | Perusahaan/cabang, departemen, jabatan                                                                                            |
| **Lokasi Kerja**     | Titik koordinat & radius geofence, zona waktu, kode QR lokasi                                                                     |
| **Shift & Jadwal**   | Shift (jam masuk/pulang, toleransi), pola jadwal, penugasan ke karyawan                                                           |
| **Hari Libur**       | Libur nasional & cuti bersama (bisa impor), libur perusahaan                                                                      |
| **Cuti & Saldo**     | Jenis cuti, kebijakan saldo, penyesuaian saldo manual                                                                             |
| **Verifikasi Wajah** | Tinjau pendaftaran wajah yang menunggu, tolak foto buruk, hapus template                                                          |
| **Laporan**          | Rekap kehadiran, keterlambatan, cuti, lembur per periode/departemen; **ekspor Excel/PDF** (diproses di latar, unduh saat selesai) |

Rutinitas HR yang disarankan:

- **Harian**: cek dasbor (belum absen, menunggu review, wajah perlu verifikasi).
- **Mingguan**: tindak lanjuti absen ditolak berulang (kamera/lokasi bermasalah?).
- **Bulanan**: tutup periode — pastikan semua pengajuan & koreksi diproses, lalu ekspor laporan
  kehadiran untuk penggajian.
- **Karyawan keluar**: nonaktifkan akun pada tanggal efektif; data biometrik dihapus otomatis sesuai
  kebijakan retensi.

Data biometrik dan foto absen adalah **data pribadi spesifik** (UU PDP): akses hanya bila perlu;
semua akses tercatat di Audit Log.
