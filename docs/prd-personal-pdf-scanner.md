# PRD dan dokumen desain: Personal PDF Scanner (Web App / PWA)

Target platform: iOS (Safari / Add to Home Screen), Android (Chrome / PWA), dan browser desktop.
Arsitektur terpilih: Opsi W1 (Vite + React TypeScript + OpenCV.js WASM di Web Worker + `pdf-lib` + IndexedDB + PWA, 100% client-side di static hosting).

## 1. Latar belakang dan tujuan

Aplikasi ini dibuat sebagai pemindai dokumen PDF untuk pemakaian pribadi tanpa iklan, watermark, paywall, atau fitur tambahan yang memberatkan seperti di CamScanner.

Pendekatan mobile native (Flutter) sempat dipertimbangkan, namun dipilih Web App (PWA) supaya jalan di iOS, Android, dan Desktop tanpa butuh Mac/Xcode, biaya Apple Developer \$99/tahun, atau perpanjangan sertifikat setiap 7 hari.

Tujuannya adalah menyediakan scanner PDF pribadi yang cepat, bersih, 100% berjalan di browser (client-side), bisa dipakai offline lewat PWA, dan memberi hasil filter Magic Theme (latar putih bersih tanpa bayangan, dengan teks dan stempel tetap tajam).

## 2. Target, di luar cakupan, dan batas gagal

### Target utama
1. Akses instan lintas perangkat: dibuka lewat URL HTTPS lalu dipasang ke Home Screen (iOS dan Android) tanpa login, iklan, atau server.
2. Privasi 100% lokal (zero upload): kamera, deteksi tepi kertas, perspective crop, filter Magic Scan, penyimpanan lokal, dan pembuatan PDF berjalan penuh di browser tanpa mengirim gambar ke server mana pun.
3. Dual-mode capture: mendukung kamera langsung di web (live camera viewfinder dengan panduan tepi kertas) sekaligus tombol cepat ke kamera bawaan HP atau impor galeri saat membutuhkan autofokus hardware penuh atau foto yang sudah ada.
4. Magic Theme ala mesin scanner: auto-detect 4 sudut kertas dengan layar penyesuaian sudut (perspective warp), lalu filter default Magic Scan menghapus bayangan dan warna kusam kertas sambil menjaga ketajaman teks serta tinta stempel.
5. Ekspor PDF ringan dan siap dibagikan: membuat PDF A4 tanpa watermark dengan ukuran ramah WhatsApp atau email, lalu dibagikan lewat Share Sheet bawaan HP (Web Share API) atau diunduh ke perangkat.

### Di luar cakupan v1
- OCR (ekstraksi teks atau searchable PDF): pengguna memakai Google Lens bila ingin menyalin teks.
- Backend, akun/login, atau cloud sync antar perangkat.
- Editor PDF kompleks: tidak mencakup tanda tangan digital (e-sign), anotasi, merge/split antar dokumen, proteksi password PDF, atau pemindai QR.
- Iklan, paywall, dan analytics/tracking pihak ketiga.
- Dekoder `.heic` ekstra di v1: app mendukung format gambar standar browser (`JPEG`, `PNG`, `WebP`) serta transcoding otomatis galeri iOS Safari (Photo Library iPhone mengonversi HEIC ke JPEG saat dipilih). File `.heic` mentah yang dibuka lewat Files di Desktop/iOS menampilkan pesan panduan alih-alih menambah bundel WASM dekoder kedua.

### Kondisi yang dianggap gagal
- Tab Safari iOS crash atau reload otomatis (OOM) saat memindai dan mengekspor dokumen 15-20 halaman.
- UI membeku saat deteksi tepi kertas atau filter Magic Scan sedang berjalan.
- Hasil Magic Theme masih menyisakan bayangan abu-abu, menghancurkan warna stempel/tanda tangan akibat thresholding berlebihan, atau membuat huruf tipis terputus.
- Engine OpenCV.js diunduh ulang tiap kali app dibuka atau gagal berjalan saat HP offline (Airplane Mode).
- Ukuran file PDF hasil ekspor membengkak tidak wajar (misalnya > 15 MB untuk 5 halaman).

## 3. Pendekatan teknis yang dievaluasi

### Perubahan platform
Flutter Native (ML Kit + VisionKit) dibatalkan karena distribusi pribadi di iOS mewajibkan Mac/Xcode atau CI macOS serta menghadapi kedaluwarsa sertifikat 7 hari pada Apple ID gratis (atau biaya \$99/tahun). Web/PWA memotong semua hambatan tersebut sekaligus bisa dipakai di desktop.

### Opsi arsitektur Web / PWA
| Opsi | Arsitektur | Trade-off | Keputusan |
| :--- | :--- | :--- | :--- |
| Opsi W1 | Vite + React (TS) + OpenCV.js (WASM di Web Worker) + `pdf-lib` + IndexedDB + PWA | OpenCV.js WASM menambah ~6-9 MB di unduhan pertama lalu disimpan di cache PWA, memberi auto-detect 4 sudut, perspective warp presisi, dan filter Magic Scan lewat operasi morfologi serta normalisasi pencahayaan. | Dipilih |
| Opsi W2 | Vite + React (TS) + Pure Canvas/WebGL (tanpa OpenCV) + `pdf-lib` + PWA | Ukuran sangat kecil (< 500 KB) dan hemat RAM, tetapi auto-detect tepi jauh kurang akurat dan penulisan penghapus bayangan dari nol jauh lebih rumit. | Ditolak |

## 4. Spesifikasi fitur dan alur pengguna

### 4.1 Alur utama (End-to-End Flow)

```mermaid
flowchart LR
    A["Home Library\n(IndexedDB Lokal)"] -->|"Tap Scan"| B["Live Camera Viewfinder\n(Continuous 1..N Capture)"]
    A -->|"Kamera HP / 1 Foto"| C1["Single Capture / Pick"]
    A -->|"Import 2+ Foto"| C2["Batch Auto-Detect &\nMagic Scan Queue"]
    B -->|"Selesai (1..N)"| E["Document Editor\n(Default: Magic Scan)"]
    C1 -->|"Auto 4-Corner"| D["Crop & Perspective\n(4-Corner + Loupe)"]
    D -->|"Warp + Magic Scan"| E
    C2 --> E
    E <-->|"Re-Crop Kapan Saja\n(dari rawBlob IndexedDB)"| D
    E -->|"Filter / Rotate / Reorder / Add"| E
    E -->|"Auto-Saved"| A
    E -->|"Export PDF"| F["pdf-lib Generator\n(Balanced / High / Compact)"]
    F --> G["Web Share API /\nDownload PDF"]
```

### 4.2 Layar 1: beranda dan daftar dokumen
- Daftar dokumen lokal dari `IndexedDB` menampilkan thumbnail halaman pertama, judul dokumen, tanggal/jam, dan jumlah halaman, diurutkan terbaru di atas (`updatedAt DESC`).
- Kolom pencarian menyaring judul dokumen secara real-time.
- Tombol pindai utama (FAB) langsung membuka Live Camera Viewfinder.
- Tombol sekunder membuka kamera bawaan HP atau galeri untuk memilih satu atau banyak foto.
- Menu opsi tiap dokumen (`...`) menyediakan Ekspor / Bagikan PDF langsung dari daftar, Ubah Nama, dan Hapus (yang ikut menghapus seluruh Blob halaman terkait dari IndexedDB).
- Pengingat penyimpanan browser (bisa ditutup) mengingatkan pengguna bahwa file disimpan lokal di browser perangkat sehingga dokumen penting sebaiknya diekspor ke Files atau Google Drive.

### 4.3 Layar 2: kamera langsung dan impor file
- Live Camera Viewfinder (`getUserMedia`, Continuous Capture): memakai kamera belakang (`facingMode: { ideal: 'environment' }`) dengan target resolusi tinggi (ideal `1920x1080` atau `2560x1440`, turun otomatis sesuai dukungan perangkat).
- Setiap menekan shutter di mode Batch, foto langsung masuk antrean background Web Worker (auto-detect 4 sudut, warp, Magic Scan, simpan ke IndexedDB) sambil counter badge bertambah (`1`, `2`, `3`...). Di mode 1 halaman, foto langsung membuka layar Crop supaya pengguna bisa mengecek tepi lebih dulu.
- Live edge overlay berjalan tiap ~200 ms (~5 FPS) memakai frame kecil (~360-480 px). Ketika job capture atau warp sedang aktif di Worker, deteksi overlay dilewati agar antrean tidak menumpuk.
- Kontrol kamera mencakup tombol shutter besar, pratinjau halaman terakhir plus tombol Selesai, toggle lampu kilat (`torch` hanya muncul bila perangkat mendukung), serta pintasan Kamera HP dan Galeri.
- Impor Kamera HP / Galeri memakai `<input type="file" accept="image/*" capture="environment">` dan `<input type="file" accept="image/*" multiple>`. Memilih 1 foto membuka layar Crop & Perspective, sedangkan memilih 2+ foto memproses berurutan (`Memproses foto 3 dari 10...`) lalu masuk ke Editor.
- Normalisasi EXIF memakai `createImageBitmap(blob, { imageOrientation: 'from-image' })` dengan fallback aman ke `HTMLImageElement`. File `.heic` mentah yang gagal dibaca menampilkan panduan ke Galeri HP atau format JPG/PNG/WebP.

### 4.4 Layar 3: penyesuaian sudut dan perspective crop
- Terbuka otomatis saat scan 1 foto atau impor tunggal, dan bisa dibuka ulang kapan saja dari tombol Crop di Editor (membaca `rawBlob` dan `quadPoints` dari IndexedDB).
- OpenCV menaruh 4 sudut otomatis di tepi kertas; jika tidak yakin (luas kontur < 15% atau tidak konveks), fallback ke margin 8% dari tepi foto.
- Empat handle sudut memakai area sentuh minimal `44x44 px` dan poligon kontras tinggi. Saat jari menyeret sudut, kaca pembesar 2x muncul di pojok atas layar supaya titik sudut tetap kelihatan jelas.
- Tersedia tombol Auto (deteksi ulang), Penuh (pilih seluruh area foto), Putar 90°, dan Terapkan.

### 4.5 Layar 4: editor dokumen dan filter
- Auto-Save menyimpan tiap perubahan (crop, filter, rotasi, urutan, judul, tambah/hapus halaman) langsung ke `IndexedDB` sehingga aman jika tab di-refresh.
- Stage preview mendukung zoom bertahap, scroll ke segala sisi, geser kiri/kanan antar halaman, dan strip thumbnail di bagian bawah.
- Empat preset filter (default Magic Scan):
  1. Magic Scan (Default): menghilangkan bayangan pada kertas berwarna atau putih menjadi latar bersih sambil menjaga ketajaman teks hitam serta warna stempel dan tanda tangan.
  2. B&W: hitam-putih kontras tinggi bergaya fotokopi, tajam untuk teks murni dengan ukuran file terkecil.
  3. Grayscale: skala abu-abu dengan rentang tonal utuh untuk dokumen bergambar monokrom.
  4. Original: hasil perspective warp tanpa ubahan warna.
- Tombol Terapkan ke Semua menyamakan filter aktif ke seluruh halaman dalam dokumen satu per satu di Worker.
- Alat halaman mencakup Crop, Putar 90° searah jarum jam, Urutkan halaman (drag-and-drop atau tombol panah), Tambah halaman, Hapus halaman (bila tersisa 1 halaman, menghapus dokumen sekalian), dan ubah judul di header (`Scan_YYYYMMDD_HHmm` sebagai default).

### 4.6 Layar 5: ekspor dan bagikan PDF
- Ukuran kertas memakai A4 (`595.28 x 841.89 pt`), otomatis portrait atau landscape mengikuti dimensi halaman hasil warp, dipasang proporsional tanpa distorsi.
- Tiga preset kualitas ekspor (default Seimbang):
  - Ringkas: sisi panjang maks `1240 px` (~150 DPI A4), kualitas JPEG `0.68`, target ~80-150 KB/halaman.
  - Seimbang (Default): sisi panjang maks `1654 px` (~200 DPI A4), kualitas JPEG `0.80`, target ~200-400 KB/halaman.
  - Tinggi: sisi panjang maks `2048 px` (~250 DPI A4), kualitas JPEG `0.88`, target ~450-850 KB/halaman.
- Aksi Bagikan PDF memakai `navigator.share({ files: [pdfFile], title })` (setelah mengecek `navigator.canShare({ files })`) agar Share Sheet HP langsung terbuka ke WhatsApp, Files, Email, atau Drive. Unduh PDF memakai Blob object URL ke `<sanitized_title>.pdf` diikuti `URL.revokeObjectURL`. Tidak ada watermark yang ditambahkan ke PDF.

## 5. Pipeline OpenCV.js Web Worker dan Magic Scan

### 5.1 Arsitektur Web Worker dan manajemen memori WASM
- Asset offline mandiri: `opencv.js` (single-threaded WASM, ~6-9 MB) disajikan dari asset statis aplikasi sendiri (bukan CDN luar) dan disimpan Service Worker.
- Tanpa `SharedArrayBuffer` / COOP-COEP: memakai build single-threaded di Dedicated Web Worker sehingga berjalan di Safari iOS, Android Chrome, dan hosting statis gratis (Cloudflare Pages, Vercel, GitHub Pages) tanpa header tambahan.
- Disiplin memori `cv.Mat`: setiap fungsi OpenCV di Worker wajib memakai helper `MatScope` (`try { ... } finally { scope.dispose(); }`) untuk mencegah leak di heap WASM pada dokumen 20+ halaman.
- Inisialisasi asinkron: Worker mulai memuat `opencv.js` setelah UI beranda tampil (target < 500 ms) sambil menampilkan status ringan saat masih memuat.

### 5.2 Deteksi tepi dan perspective warp
1. Perkecil gambar input ke sisi panjang `512-640 px` (untuk foto) atau `360 px` (untuk overlay viewfinder).
2. Lakukan morphological text erasure, multi-channel Canny, HSV paper-likelihood (`V - 0.55*S`) + Otsu/adaptive threshold, dan grayscale Canny.
3. Ekstrak kontur konveks terbesar (`approxPolyDP`, reduksi poligon hingga 4 sudut), nilai berdasarkan dukungan tepi, kontras dalam/luar kertas, sudut, dan luas, lalu rapikan tepi dengan line fitting.
4. Normalisasi 4 sudut (`[TL, TR, BR, BL]`) ke rentang `[0..1]`.
5. Saat warp, kalikan ke resolusi kerja (maks `2048 px` sisi panjang) dan jalankan `cv.getPerspectiveTransform` serta `cv.warpPerspective`.

### 5.3 Pipeline filter Magic Scan
1. Resolusi kerja: preview cepat di Editor memakai maks `1024 px` (target < 300 ms); render final memakai maks `2048 px` (target < 1.000 ms/halaman).
2. Peta pencahayaan: kecilkan citra ke 1/4 ukuran agar cepat di WASM, lakukan morphological closing dan Gaussian blur berkernel lebar untuk menyingkirkan teks, lalu besarkan lagi ke ukuran kerja.
3. Normalisasi pembagian: bagi tiap channel RGB dengan peta pencahayaan (`cv.divide(src, bg, norm, 255)`) untuk menghapus bayangan tanpa memudarkan tinta berwarna.
4. Stretch black/white point: cari persentil histogram luminance (P2 dan P93), tarik latar ke putih murni (`255`), dan pertajam kontras teks lewat tone curve.
5. Saturasi dan ketajaman: naikkan saturasi di ruang warna HSV sebesar 14% agar warna stempel tetap tegas, lalu jalankan unsharp mask tipis pada huruf.

### 5.4 Filter lain
- B&W: normalisasi pembagian langkah 2-3 lalu grayscale dan kurva kontras tinggi sigmoid.
- Grayscale: campuran 65% hasil normalisasi dan 35% grayscale asli supaya gradasi foto tetap utuh.
- Original: hasil perspective warp tanpa pemrosesan warna.

## 6. Arsitektur aplikasi dan penyimpanan lokal

### 6.1 Arsitektur client-side

```mermaid
flowchart TD
    UI["React UI Layer\n(Home, Camera, Crop, Editor, Export Sheet)"]
    Store["Client State\n(Zustand / React Context)"]
    Repo["DocumentRepository\n(IndexedDB via idb / Dexie)"]
    Worker["OpenCV Web Worker\n(Auto-Detect, Warp, Magic Scan, B&W)"]
    PdfGen["PdfExportService\n(pdf-lib, 1-Page-at-a-Time Streaming)"]
    SW["Service Worker (PWA)\n(App Shell + OpenCV.js Offline Cache)"]

    CamAPI["Browser MediaDevices / File Input"]
    ShareAPI["Web Share API / Blob Download"]

    UI --> Store
    Store --> Repo
    Store --> Worker
    Store --> PdfGen
    UI --> CamAPI
    PdfGen --> ShareAPI
    SW -.->|"Offline Cache"| UI
    SW -.->|"Offline Cache"| Worker
```

### 6.2 Model data dan pengelolaan RAM Safari iOS (IndexedDB)
Agar re-crop dan ganti filter non-destruktif tetap bisa jalan setelah reload tanpa membebani RAM Safari iOS:

- Store `documents`: menyimpan `id` (UUID), `title` (string, default `Scan_YYYYMMDD_HHmm`), `createdAt` (epoch ms), `updatedAt` (epoch ms), `defaultFilter` (`magic` | `bw` | `grayscale` | `original`), dan `pageIds` (`string[]`).
- Store `pages` menyimpan tiga Blob per halaman:
  - `rawBlob`: foto asli pasca-normalisasi EXIF (maks `2048 px`, JPEG q88, ~300-550 KB/halaman), hanya dibaca ke RAM saat halaman di-crop atau diganti filternya.
  - `quadPoints`: 4 koordinat ter-normalisasi `[0..1]`.
  - `processedBlob`: JPEG hasil warp, filter aktif, dan rotasi (dipakai tampilan Editor dan ekspor PDF).
  - `thumbBlob`: JPEG ringan (~320 px, ~20-30 KB) untuk beranda dan strip thumbnail.
  - Metadata `filterType`, `rotationDegrees` (`0 | 90 | 180 | 270`), `width`, dan `height`.
- Setiap `ObjectURL` (`URL.createObjectURL`) dicabut lewat `URL.revokeObjectURL` saat komponen unmount atau halaman berganti. Pada batch banyak halaman, foto diproses satu per satu dan `<canvas>` dikosongkan (`width = 0; height = 0`) setelah JPEG terbentuk untuk mencegah OOM di Safari iOS.

### 6.3 Strategi ekspor PDF hemat memori
1. Baca `processedBlob` halaman ke-i dari IndexedDB.
2. Perkecil dan encode ulang ke JPEG `Uint8Array` sesuai preset kualitas (Ringkas / Seimbang / Tinggi), lalu kosongkan buffer `<canvas>`.
3. Embed `Uint8Array` ke `pdfDoc.embedJpg(...)` dan gambar pada halaman A4.
4. Lanjut ke halaman berikutnya sambil memperbarui progress (`Halaman X dari Y`).

## 7. Batasan, PWA, dan deployment

### 7.1 Persyaratan browser dan HTTPS
- Akses kamera (`navigator.mediaDevices.getUserMedia`) dan Service Worker membutuhkan `https://` (atau `localhost` saat development).
- Target browser: iOS Safari `16.4+`, Android Chrome `100+`, serta Chrome, Edge, Safari, dan Firefox desktop.

### 7.2 PWA dan verifikasi offline
- Custom Service Worker (`scripts/generate-sw.mjs`) mem-precache app shell (file inti) dan asset statis `opencv/opencv.js`.
- Manifest PWA dilengkapi `display: "standalone"`, Apple Touch Icon `180x180`, dan ikon maskable `192x192` serta `512x512`.
- Setelah satu kali kunjungan online, seluruh alur scan, crop, filter, dan ekspor PDF berjalan offline.

### 7.3 Hosting statis
Aplikasi di-deploy sebagai static site ke Cloudflare Pages, Vercel, atau GitHub Pages dengan biaya \$0, HTTPS otomatis, dan tanpa API key maupun server backend.

## 8. Kriteria penerimaan

| Area | Kriteria |
| :--- | :--- |
| Instalasi dan offline | Bisa di-Add to Home Screen di iOS Safari dan Android Chrome; setelah 1x muat, alur penuh berjalan di Airplane Mode. |
| Privasi penuh | Zero outbound network request setelah asset ter-cache di Network tab browser. |
| Kualitas Magic Theme | Foto dokumen dengan lampu ruangan dan bayangan ringan menghasilkan latar putih merata, teks >= 9pt terbaca, dan stempel berwarna tetap terlihat. |
| Responsivitas UI | Main thread tetap lancar saat OpenCV bekerja di Worker; preview filter < 300 ms dan render penuh < 1 detik/halaman pada HP kelas menengah. |
| Ketahanan RAM Safari iOS | Scan atau impor 20 halaman berturut-turut plus ekspor PDF preset Seimbang selesai tanpa tab crash; ukuran file PDF <= 8 MB (~200-400 KB/halaman). |
| Kompatibilitas PDF dan share | Tombol Bagikan membuka native Share Sheet (WhatsApp, Files, Email) di iOS dan Android; PDF terbuka utuh tanpa terpotong atau watermark. |

## 9. Rencana implementasi

1. Fondasi proyek, PWA, dan OpenCV Web Worker: setup Vite + React + TypeScript + Tailwind CSS + PWA, `MatScope` cleanup, dan `DocumentRepository` berbasis IndexedDB.
2. Dual capture, perspective crop, dan filter: Live Camera Viewfinder + Kamera HP/Galeri import, layar Crop dengan kaca pembesar 2x, serta pipeline Magic Scan, B&W, Grayscale, dan Original.
3. Beranda dan Editor dokumen: pencarian, rename, hapus, ekspor cepat, preview zoomable, swipe, re-crop, Apply to All, rotasi, dan atur urutan halaman.
4. Ekspor PDF hemat memori dan deployment statis: generator `pdf-lib` A4, Web Share API + fallback download, pengujian Safari iOS / Android Chrome, serta deploy statis HTTPS.

## 10. Pembagian keputusan

### Keputusan pengguna (terkunci)
- Target: Web App / PWA untuk iOS, Android, dan Desktop.
- Pemakaian pribadi tanpa iklan, watermark, atau login.
- Fitur utama: Scanner ke PDF plus filter Magic Scan, 100% client-side, tanpa OCR, tanpa backend atau cloud sync.
- Arsitektur: Opsi W1 (Vite + React TS + OpenCV.js WASM di Web Worker + `pdf-lib` + IndexedDB + PWA).

### Keputusan teknis
- Viewfinder kamera default membuka mode 1 halaman langsung ke layar Crop agar pengguna mengecek tepi lebih dulu, dengan toggle Batch bila ingin memotret banyak halaman sekaligus.
- Impor galeri: 1 foto langsung masuk Crop; 2+ foto diproses berurutan ke Editor (tetap bisa di-crop ulang per halaman).
- Penyimpanan non-destruktif berbasis `rawBlob` di IndexedDB memungkinkan re-crop dan ganti filter kapan saja bahkan setelah reload tanpa menahan bitmap mentah di RAM.
- Semua perubahan otomatis tersimpan di IndexedDB tanpa tombol Save/Discard manual.
- Empat preset filter (Magic Scan, B&W, Grayscale, Original) dengan Terapkan ke Semua, plus 3 preset kualitas ekspor PDF (Ringkas, Seimbang, Tinggi).
- Tanpa dekoder `.heic` ekstra di v1 agar bundel offline tetap ringan.

### Keputusan implementasi
- Pemakaian `zustand` untuk state layar, `idb` untuk IndexedDB, generator Service Worker khusus (`scripts/generate-sw.mjs`), palet Paper and Ink (`Plus Jakarta Sans` + `IBM Plex Mono`), serta dukungan Light dan Dark Mode.
