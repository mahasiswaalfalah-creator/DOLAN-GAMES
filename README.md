# DOLAN — Digital Olah Logika Ajar Nusantara

Prototype aplikasi belajar interaktif untuk guru, siswa, dan administrator. Aplikasi dimulai dalam kondisi kosong tanpa akun, soal, kelas, sesi, maupun hasil contoh. Pengguna, bank soal, kelas, serta pengaturan administrator yang dibuat sendiri disimpan di penyimpanan lokal browser.

## Menjalankan aplikasi

Prasyarat: Node.js 20.19+ atau 22.12+.

```powershell
npm install
npm run dev
```

Buka alamat lokal yang ditampilkan Vite (biasanya `http://localhost:5173`). Setelah dependency terpasang, aplikasi dapat dijalankan secara lokal tanpa koneksi internet.

## Mulai menggunakan

1. Masuk ke **Bank soal** dan buat soal pertama.
2. Buka **Kelas & siswa** untuk membuat kelas pertama.
3. Buat sesi dari **Sesi game** setelah ada minimal satu soal dan satu kelas.
4. Bagikan kode sesi kepada siswa dan buka Smartboard dari pilihan **Tampilan**.
5. Pilih **Administrator** dari pilihan **Tampilan** untuk mengelola akun lokal, kelas, bank soal, sesi, dan aturan dasar aplikasi.

Nama aplikasi tetap DOLAN. Data lama/demo di browser dibersihkan saat pembaruan pertama; soal dan kelas yang dibuat sendiri tersimpan di browser ini.

### Impor soal

Di **Bank soal**, unduh template Excel untuk melihat contoh pengisian dan pilihan dropdown pada kunci jawaban, level, serta kesulitan. Pilihan level dan kesulitan mengikuti formulir soal di game; formulir tersebut juga menyimpan nilai yang dipilih. Isi lembar **Bank Soal** satu baris untuk setiap soal; lembar **Contoh & Petunjuk** hanya panduan. Kolom mata pelajaran, bab, soal, empat opsi, dan kunci jawaban wajib diisi. Template CSV juga tersedia dan file CSV tetap dapat diimpor. Impor memeriksa semua baris terlebih dahulu dan membatalkan seluruh file jika menemukan kesalahan. Soal yang berhasil diimpor tersimpan di browser ini.

## Batasan prototype

Panel administrator meminta pembuatan akun pertama kali, lalu email dan kata sandi setiap kali masuk kembali. Kata sandi disimpan sebagai hash di browser ini. Ini hanya pengunci antarmuka lokal, bukan autentikasi server; orang yang memakai perangkat/browser yang sama masih dapat menghapus data lokal dan membuat akun baru. Tombol kosongkan data juga menghapus akun administrator.

Login guru belum menggunakan autentikasi sungguhan. Data tidak disinkronkan antarperangkat; kode room hanya berlaku dalam sesi aplikasi lokal. QR scanner, multiplayer real-time, laporan/peringkat hasil, dan backend belum tersedia.

## Pengumpulan tugas

Tambahkan nama seluruh anggota kelompok dan kontribusi mereka sebelum mengumpulkan. Sesuai arahan dosen, kumpulkan tautan repository beserta tautan aplikasi yang dapat diakses, dan laporkan progres melalui Classroom.

### Anggota kelompok

- Nama: ...
- Kontribusi: ...
