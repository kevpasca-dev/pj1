# Daftar Periksa Go-Live (T-12.10)

T-12.10 adalah kegiatan organisasi (bukan kode). Centang setiap butir dan catat penanggung jawab &
tanggal. Tanda ⚙ = dilakukan TI, 👥 = HR.

## H-14: Infrastruktur

- [ ] ⚙ Server produksi & staging siap (runbook bagian 2), DNS & HTTPS aktif.
- [ ] ⚙ Secret produksi dibuat dan disalin ke brankas (terutama `FACE_EMBEDDING_KEY`, `WALG_LIBSODIUM_KEY`).
- [ ] ⚙ SMTP produksi terverifikasi (SPF/DKIM domain pengirim).
- [ ] ⚙ Backup: backup manual + uji restore + satu PITR di staging berhasil (docs/backup.md).
- [ ] ⚙ Monitoring aktif (Prometheus/Grafana, alert terkirim ke kanal TI), Sentry diisi DSN.
- [ ] ⚙ Uji beban `load/k6/checkin.js` di staging dengan jumlah karyawan aktual: p95 absen < 1,5 dtk.
- [ ] ⚙ Uji keamanan (docs/uji-keamanan.md) dan temuan kritis/tinggi ditutup.
- [ ] ⚙ Peran DB berhak minimum terpasang (runbook langkah 6).

## H-10: Data awal

- [ ] ⚙ `bootstrap.js`: perusahaan + Super Admin (runbook langkah 7); Super Admin mengatur password.
- [ ] 👥 Organisasi: cabang, departemen, jabatan.
- [ ] 👥 Lokasi kerja: koordinat diukur di lokasi (bukan perkiraan peta), radius disesuaikan.
- [ ] 👥 Shift, jadwal, hari libur tahun berjalan, jenis cuti & saldo awal.
- [ ] 👥 **Migrasi data karyawan**: isi template impor Excel dari sistem lama → impor di staging dulu,
      periksa laporan galat, perbaiki, lalu impor di produksi. Cocokkan jumlah karyawan aktif.
- [ ] 👥 Saldo cuti awal per karyawan (penyesuaian di Cuti & Saldo) dicocokkan dengan sistem lama.
- [ ] 👥 Alur persetujuan & atasan langsung tiap karyawan terisi.
- [ ] 👥 Pengaturan absen & privasi (panduan admin bagian 3) disetujui manajemen + DPO.

## H-7: Pelatihan

- [ ] 👥 Pelatihan HR & admin (panduan-admin.md, panduan-pengguna.md bagian C) — sesi praktik di staging.
- [ ] 👥 Pelatihan manager (bagian B): persetujuan, delegasi, review absen.
- [ ] 👥 Materi singkat karyawan (bagian A) + video/poster cara absen & daftar wajah.
- [ ] 👥 Kebijakan privasi & persetujuan biometrik disosialisasikan; alternatif non-biometrik dijelaskan.

## H-5 s.d. H-1: Enrollment massal

- [ ] 👥 Jadwal sesi per departemen; ruangan terang, latar polos, petugas pendamping.
- [ ] ⚙ Kiosk terpasang di setiap lokasi & diuji (panduan admin bagian 5).
- [ ] 👥 Karyawan mendaftar wajah (mandiri atau didampingi) dan mencoba absen uji.
- [ ] 👥 HR menuntaskan antrean **Verifikasi Wajah**; target ≥ 95% karyawan aktif terdaftar.
- [ ] 👥 Karyawan yang menolak biometrik dicatat & diberi metode PIN/QR.

## Hari-H

- [ ] ⚙ Deploy rilis final (tag) melalui CD; smoke test hijau.
- [ ] ⚙ TI siaga di jam masuk & pulang pertama; pantau dasbor (penolakan, latensi, error).
- [ ] 👥 HR siaga untuk koreksi absensi & reset akun.
- [ ] 👥 Sistem lama tetap berjalan paralel (bila direncanakan) untuk perbandingan.

## H+7 / H+30: Evaluasi

- [ ] Bandingkan rekap kehadiran dengan sistem lama / catatan manual.
- [ ] Tinjau tingkat penolakan wajah & ambang; tinjau lokasi dengan banyak "di luar radius".
- [ ] Kumpulkan masukan pengguna; buat daftar perbaikan.
- [ ] Penutupan periode gaji pertama memakai laporan HRIS berhasil.
- [ ] Hentikan sistem lama (bila paralel) dan arsipkan datanya sesuai kebijakan retensi.
