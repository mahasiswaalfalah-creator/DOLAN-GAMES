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

1. Alamat utama membuka halaman siswa. Saat mendaftar, siswa wajib mengisi asal sekolah, yang dapat dilihat administrator pada permintaan akun. Guru dapat memilih masuk atau mendaftar dari tautan **Masuk sebagai guru**.
2. Pendaftaran siswa dan guru menunggu persetujuan administrator. Setelah disetujui di **Administrator → Pengguna**, akun dapat digunakan untuk masuk.
3. Saat pertama kali membuka **Administrator**, buat akun administrator awal. Administrator berikutnya harus mengirim pendaftaran dan menunggu persetujuan administrator yang sudah ada.
4. Setelah masuk sebagai guru, buat soal di **Bank soal**, kelas di **Kelas & siswa**, lalu sesi di **Sesi game**.
5. Bagikan kode sesi kepada siswa dan buka Smartboard dari pilihan **Tampilan**.

Nama aplikasi tetap DOLAN. Data lama/demo di browser dibersihkan saat pembaruan pertama; soal dan kelas yang dibuat sendiri tersimpan di browser ini.

### Impor soal

Di **Bank soal**, unduh template Excel untuk melihat contoh pengisian dan pilihan dropdown pada kunci jawaban, level, serta kesulitan. Pilihan level dan kesulitan mengikuti formulir soal di game; formulir tersebut juga menyimpan nilai yang dipilih. Isi lembar **Bank Soal** satu baris untuk setiap soal; lembar **Contoh & Petunjuk** hanya panduan. Kolom mata pelajaran, bab, soal, empat opsi, dan kunci jawaban wajib diisi. Template CSV juga tersedia dan file CSV tetap dapat diimpor. Impor memeriksa semua baris terlebih dahulu dan membatalkan seluruh file jika menemukan kesalahan. Soal yang berhasil diimpor tersimpan di browser ini.

## Batasan prototype

Alur daftar, masuk, dan persetujuan akun saat ini hanya demo lokal. Data pendaftaran, status persetujuan, akun, dan kata sandi yang sudah di-hash disimpan di browser yang sama; permintaan tidak terkirim ke administrator lain atau lintas perangkat. Pengguna dapat memodifikasi penyimpanan lokal, jadi ini bukan autentikasi produksi dan belum aman untuk aplikasi publik. Tombol kosongkan data juga menghapus akun administrator dan pendaftaran.

Belum ada Supabase/backend, sinkronisasi antarperangkat, atau pemulihan kata sandi. Kode room hanya berlaku dalam sesi aplikasi lokal. QR scanner, multiplayer real-time, serta laporan/peringkat hasil juga belum tersedia.

## Pengumpulan tugas

Tambahkan nama seluruh anggota kelompok dan kontribusi mereka sebelum mengumpulkan. Sesuai arahan dosen, kumpulkan tautan repository beserta tautan aplikasi yang dapat diakses, dan laporkan progres melalui Classroom.

### Anggota kelompok

- Nama: ...
- Kontribusi: ...
