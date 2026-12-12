# Model pengenalan wajah (T-05.01)

Keputusan: memakai model **OpenCV Zoo** (lisensi permisif, aman untuk penggunaan komersial) yang
dijalankan dengan **ONNX Runtime** di worker thread API. Embedding dihitung di **server**, bukan di
browser (PRD §8.3), lalu disimpan **terenkripsi AES-256-GCM** (T-05.08).

| Fungsi                        | Model                                  | Berkas                                | Lisensi    | Ukuran   |
| ----------------------------- | -------------------------------------- | ------------------------------------- | ---------- | -------- |
| Deteksi wajah + 5 titik wajah | YuNet (2023mar)                        | `face_detection_yunet_2023mar.onnx`   | MIT        | ±233 kB  |
| Embedding wajah (128-d)       | SFace (2021dec)                        | `face_recognition_sface_2021dec.onnx` | Apache-2.0 | ±38,7 MB |
| Anti-spoof pasif (Fase 6)     | MiniFASNet (Silent-Face-Anti-Spoofing) | —                                     | Apache-2.0 | —        |
| Deteksi & panduan di browser  | MediaPipe Face Landmarker              | dimuat dari CDN                       | Apache-2.0 | ±3,7 MB  |

Sumber: [opencv_zoo/face_detection_yunet](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet),
[opencv_zoo/face_recognition_sface](https://github.com/opencv/opencv_zoo/tree/main/models/face_recognition_sface),
[minivision-ai/Silent-Face-Anti-Spoofing](https://github.com/minivision-ai/Silent-Face-Anti-Spoofing).

## Akurasi yang dilaporkan sumber

- **YuNet**: AP WIDER Face (validasi) easy/medium/hard 0,8844 / 0,8656 / 0,7503 (tabel evaluasi
  OpenCV Zoo; README juga menyebut 0,834 / 0,824 / 0,708). Mendeteksi wajah berukuran ±10–300 px.
  Varian 2023mar berbentuk input tetap; ukuran input dibaca dari metadata model (default 640×640).
- **SFace**: akurasi verifikasi 0,9940 pada tabel evaluasi OpenCV Zoo (README tidak menyebut nama
  benchmark-nya). Implementasi rujukan (`sface.py`) memakai ambang cosine **0,363** (dan L2 1,128)
  untuk menyatakan "orang yang sama".
- **MiniFASNet** (model APK open source): TPR 97,8% pada FPR 1e-5 menurut README. Repositori hanya
  menyediakan model PyTorch/Caffe — **tidak ada ONNX resmi**, sehingga perlu dikonversi sendiri saat
  Fase 6 (anti-spoof pasif di server).

Angka di atas berasal dari sumber masing-masing dan **belum** diverifikasi pada data kita.
Ambang produksi wajib ditetapkan dari uji internal (T-05.12, lihat di bawah).

## Alternatif yang ditolak

- **InsightFace ArcFace / SCRFD (512-d)**: akurasi sedikit lebih tinggi, tetapi model pretrained-nya
  hanya untuk riset non-komersial. Bisa dipertimbangkan khusus untuk eksperimen penelitian.
- **Embedding di browser** (Human/face-api.js): klien bisa mengirim vektor palsu (PRD §8.3).
- **pgvector + indeks HNSW**: tidak bisa dipakai bersama enkripsi embedding di level aplikasi.
  Pencarian duplikasi/1:N dilakukan di memori API setelah dekripsi (cache per perusahaan,
  divalidasi lewat versi di Redis). Cukup cepat untuk ribuan karyawan per perusahaan.

## Alur di server

1. Decode foto (sharp; orientasi EXIF; diperkecil ke ≤ 1280 px).
2. YuNet → kotak wajah + 5 titik wajah; NMS.
3. Align: transformasi similarity 5 titik → crop 112×112 (template ArcFace).
4. Cek kualitas (`FACE_QUALITY_RULES` di `@hris/shared`): jumlah wajah, ukuran, terpotong, skor
   detektor, kecerahan, ketajaman (varians Laplacian), arah kepala (yaw/roll dari 5 titik).
5. SFace → embedding 128-d → normalisasi L2.
6. Enrollment: semua foto harus konsisten (tiap foto vs rata-rata foto lainnya ≥ ambang
   verifikasi), lalu cek duplikasi terhadap karyawan lain (≥ `duplicateThreshold` → review HR).

Keterbatasan: masker/kacamata hitam tidak dideteksi dengan model khusus. Penutup wajah biasanya
menurunkan skor detektor (`LOW_CONFIDENCE`) atau membuat foto tidak konsisten.

## Menyiapkan model

```bash
pnpm --filter @hris/api face:models    # unduh ke apps/api/models/face (di-gitignore)
```

Skrip memverifikasi SHA-256 (diunduh dan dicek 2026-12-12):

| Berkas                                | SHA-256                                                            |
| ------------------------------------- | ------------------------------------------------------------------ |
| `face_detection_yunet_2023mar.onnx`   | `8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4` |
| `face_recognition_sface_2021dec.onnx` | `0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79` |

Input/output terverifikasi: YuNet `input` [1,3,640,640] → `cls/obj/bbox/kps_{8,16,32}`; SFace `data`
[1,3,112,112] → `fc1` (128-d). Test `src/face/engine/onnx-models.spec.ts` berjalan bila model ada.

Variabel env: `FACE_ENGINE=onnx|synthetic|off`, `FACE_MODEL_DIR`, `FACE_WORKERS`,
`FACE_ONNX_THREADS`. Bila model belum ada, API tetap berjalan dan endpoint wajah membalas 503.
`synthetic` adalah model palsu untuk test/demo dan ditolak saat `NODE_ENV=production`.

## Uji akurasi internal (T-05.12)

```bash
pnpm --filter @hris/api face:eval -- --dataset ../../datasets/<nama> --out ../../docs/face-eval.md
```

- Struktur dataset: `<folder>/<nama-orang>/<foto>.jpg`, minimal **50 orang**, sebaiknya ≥ 2 foto
  per orang (pasangan genuine). Folder `datasets/` di-gitignore.
- Data wajah adalah data pribadi spesifik (UU PDP): gunakan dataset publik sesuai lisensinya atau
  data internal dengan persetujuan tertulis.
- Keluaran: FAR/FRR per ambang, EER, dan ambang terendah dengan FAR ≤ 0,1%. Pakai hasilnya untuk
  mengatur `face.verifyThreshold`, `identifyThreshold`, dan `duplicateThreshold` (pengaturan
  perusahaan atau `DEFAULT_SETTINGS`).
