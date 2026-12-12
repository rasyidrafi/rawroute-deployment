# Audit integrasi provider RawRoute

12 Desember 2026 · Katalog publik, akses model, saldo, kuota dan penggunaan

## Rekomendasi

Aktifkan bridge per deployment. Pisahkan dua keputusan untuk setiap sumber data.

1. **Cara membaca** menentukan kredensial yang boleh dikirim. Dahulukan API publik, lalu halaman publik. Untuk data privat gunakan API key inferensi jika didukung. Kunci manajemen khusus dan cookie tetap di bridge. Snapshot lokal dipakai untuk CLI yang sudah login di host.
2. **Siapa yang berhak melihat** menentukan tujuan hasil. Hanya data dengan cakupan provider yang sudah diperiksa boleh masuk katalog bersama. Akses sebuah key, saldo akun dan anggaran organisasi memiliki cakupan berbeda meskipun semuanya diperoleh lewat satu kredensial.

Sebagai contoh, key Kenari dapat membaca saldo bersama dan penggunaan yang terlihat oleh key. Di Bynara, cookie dapat menunjukkan promo yang harus diklaim oleh akun tersebut. Angka saldo tidak boleh dijumlahkan antar-key, dan promo privat tidak boleh mengubah harga publik. Jika sebuah katalog kelak hanya tersedia setelah login, gunakan identitas penerbit tersendiri pada label `CATALOG`. Bandingkan respons beberapa akun, pilih hanya kolom yang invarian, lalu tambahkan adapter yang ditinjau. Ketujuh sumber katalog saat ini terbuka untuk umum.

## Hasil verifikasi katalog

Jumlah berikut berasal dari pembacaan publik dan simulasi pengaitan di workspace kosong melalui Unix socket. Angka dapat berubah. Kolom ketiga memuat gabungan ID persis dengan [models.dev v2](https://models.dev/experimental/v2.0/api.json). Katalog menunjukkan kandidat model. Hak akses dan keberhasilan inferensi memerlukan bukti terpisah.

| Provider | Sumber dan jumlah di bridge | ID setelah digabung | Temuan |
| --- | --- | ---: | --- |
| Bynara | [Pricing](https://router.bynara.id/api/pricing) dan [image pricing](https://router.bynara.id/api/image-pricing), 53 | 53 | 6 promo. Konversi IDR per seribu token ke USD per juta mengikuti kurs feed. Harga gambar hanya jika satu tarif berlaku untuk semua opsi. Video dan transkripsi belum diproyeksikan. |
| Kenari | [Model](https://kenari.id/v1/models) dan [harga](https://kenari.id/api/public/pricing), 95 | 95 | 80 ID dari upstream, 15 tambahan. Dua diskon 50% dengan harga asal dan akhir terverifikasi. [Daftar paket](https://kenari.id/api/plans) hanya menjelaskan penawaran. |
| Token Harbor | [Katalog publik](https://tokenharbor.ai/models), 96 ID unik | 99 | Dekode JSON Flight tanpa menjalankan skrip. Gabungkan baris berulang, pertahankan varian cepat dan `:free`. Dua promo gratis Ember mempunyai batas waktu tanpa harga pengganti. Harga off-peak dan cache satu jam belum diterapkan. |
| LongCat | [Harga LongCat-2.5](https://longcat.ai/platform/docs/pricing/longcat-2.5), 1 | 2 | Tarif terbatas USD 0,30 input, 0,006 cache dan 1,20 output per juta. Harga asal dan tanggal akhir tidak tersedia. ID 2.0 hanya berasal dari upstream. |
| Meta / Muse Code | [Harga Model API](https://dev.meta.ai/docs/pricing-rate-limits), 1 | 9 | Ember 1.1 gratis selama periode yang diumumkan. Awal tanggal 8 Desember ditafsirkan pukul 00.00 Pasifik. Batas eksklusif 15 Desember 2026 pukul 23.59 Pasifik. Varian Contributor mempunyai ketentuan data berbeda dan ID tersendiri. |
| OpenDesign | [Harga publik](https://amr-api.open-design.ai/api/v1/public/model-prices), 52 | 52 | Model teks USD, termasuk 11 jadwal konteks panjang. Diskon workspace, hak paket dan harga media terpisah. |
| OpenRouter | [Model API](https://openrouter.ai/api/v1/models), 466 | 654 | Dari 100 ID tambahan, 88 hanya menerima batch dan dikecualikan dari pengaitan chat. Pertahankan tarif upstream pada ID yang sama. Tarif dinamis negatif tidak diubah menjadi gratis. Jadwal bersyarat disimpan sebagai metadata dan tidak diratakan untuk penagihan lokal. |
| Antigravity | [Dokumentasi model](https://antigravity.google/docs/models/) | — | Tidak ada bukti ID inferensi langganan yang stabil. Nama tampilan dan key Gemini tidak cukup untuk mengaitkan akun. |

**Aturan harga.** Gunakan tarif efektif secara langsung. Pada Kenari misalnya, harga input `muse-ember-1-1` sudah didiskon di upstream. Hasil penggabungan adalah 41.667 mikro-USD per juta token, kembali ke 83.333 saat promo berakhir. Menerapkan persentase lagi akan menghitung diskon dua kali. Jika bridge tidak mengirim tarif cache, pertahankan nilai upstream. Nol eksplisit tetap berlaku.

`x_promotion` menyimpan daftar harga asal, persentase per komponen dan batas eksklusif. `x_offer` menyampaikan promo tanpa persentase yang dapat dibuktikan. Untuk gratis sementara tanpa harga asal, tarif sementara tidak ditulis sebagai jadwal permanen. Tarif lokal sebelumnya dapat tetap berlaku sampai harga pengganti diterbitkan. Harga yang tidak diketahui perlu ditinjau sebelum mengaktifkan model otomatis, khususnya media dan jadwal yang tidak dapat direpresentasikan oleh RawRoute.

Setiap adapter menyegarkan data sekitar lima menit sekali. Setelah kegagalan, jeda percobaan ulang bertambah dari 30 detik sampai lima menit. Data berusia satu jam ditolak. Katalog upstream tetap dapat dibaca saat bridge gagal. Pengaitan, reset dan sinkronisasi yang menulis harga untuk provider terkait menunggu snapshot lengkap. Provider lain tetap independen.

## Sinkronisasi dari browser yang sudah login

Empat akun yang sudah dipasangkan memakai [pengumpul ringkasan](collector/collect-usage.ts) di host browser. Sesi tetap berada di browser. Setiap 20 menit pengumpul memeriksa identitas terhadap digest lokal dan mengirim ringkasan dengan SSH ke direktori privat di server. File berganti secara atomik. Bridge memeriksa pemilik, izin, format, provider dan waktu pengambilan sebelum menampilkan data. Batas usia satu jam mengizinkan dua siklus sinkronisasi gagal tanpa menyajikan data lama tanpa batas waktu.

Ringkasan mencakup saldo dan batas harian Bynara, saldo Token Harbor, paket token LongCat, serta saldo dan batas kredit OpenDesign. Ringkasan tidak memuat detail promo privat. Daftar model per key dan kuota Token Harbor tetap menggunakan API provider. Pembacaan cookie langsung di bawah ini merupakan opsi terpisah. Host LongCat `api.longcat.ai` dan `api.longcat.chat` masing-masing memakai endpoint pada host yang dipilih.

## Data privat dan tingkat bukti

Pemeriksaan di soy-wb menggunakan sesi browser yang sudah tersedia. Tidak ada cookie, API key, ID akun atau saldo asli yang dipindahkan. HTTP 200 di browser belum membuktikan bahwa cookie saja cukup di dalam container. Pengujian adapter privat menggunakan respons sintetis. Tidak ada transaksi, klaim promo atau panggilan inferensi.

| Provider | Operasi yang diterapkan | Batas bukti dan tindakan |
| --- | --- | --- |
| Bynara | Key melalui `/v1/models`. Sesi melalui `/api/auth/session`, `/api/credits`, `/api/usage/quota`, `/api/discounts`. | Browser mengonfirmasi `user.id`, saldo desimal IDR, bucket harian, RPM dan syarat promo. Kuota menggunakan unit alokasi token dan hanya memperkirakan token aktual. `/api/models/access` terlihat di browser tetapi tidak digunakan sebagai akses per-key. Daftar audio terpisah. |
| Kenari | [API akun](https://kenari.id/docs/account) dengan key inferensi melalui `/v1/account/balance`, `/v1/account/quota` dan `/v1/usage?range=30d`. | Jalur ini berasal dari implementasi RawRoute dan tesnya. Key terbatas dapat tetap melihat penggunaan. Sesi web tidak aktif saat audit. Jangan beralih otomatis ke cookie untuk melewati batas izin. |
| Token Harbor | Key melalui `/api/cli/free-tier` dan [daftar model](https://tokenharbor.ai/docs/api/models). Sesi opsional memeriksa UUID di `/dashboard/billing` sebelum `/api/wallet/live`. | Tampilan browser dan kode klien mengonfirmasi USD 1:1 untuk paid + trial + bonus. Bonus terkunci dikecualikan. `/api/me/free-tier` memuat data paket tambahan yang tidak dijumlahkan lagi dengan kuota CLI. |
| LongCat | [Daftar model](https://longcat.ai/platform/docs/api/models) lewat key OpenAI. Sesi memeriksa `data.userId` di `/api/v1/user-current?includeAccountInfo=true` sebelum POST `{}` ke `/api/pay/quota/metering/token-packs/summary`. | Kedua endpoint dashboard teramati. Hanya paket aktif ditampilkan. Tanggal kedaluwarsa tanpa zona waktu dipertahankan sebagai teks. |
| OpenDesign | [API workspace](https://open-design.ai/help/cloud-api/) di `amr-link.open-design.ai/v1/models`. Billing di `amr-api.open-design.ai/api/v1/workspaces/current` dan `/workspaces/{id}/billing/snapshot`. | Browser mengonfirmasi identitas dan izin. Cocokkan workspace dan anggota pada kedua respons. Pisahkan kredit paket dan saldo USD. Jalur legacy diuji dengan fixture. |
| Meta / Muse Code | [Model API](https://dev.meta.ai/docs/api-reference/models/list-models) lewat key. Sesi tim melalui `/api/portal/teams/{team}/subscription-quota`. | Sesi Muse Code tidak aktif saat audit. Skema token berbobot berasal dari repo referensi dan fixture. [Langganan Muse Code](https://dev.meta.ai/docs/muse-code/subscriptions) terpisah dari pemakaian API biasa. |
| OpenRouter | [OpenAPI](https://openrouter.ai/openapi.json) mendokumentasikan `/api/v1/key` dan `/api/v1/models/user`. [Kunci manajemen](https://openrouter.ai/docs/guides/overview/auth/management-api-keys) membaca `/api/v1/credits`. | Pengujian mengikuti kontrak publik. Batas belanja key dan kredit organisasi berbeda. Gunakan kunci organisasi dengan izin baca minimal dan masa berlaku terbatas. |
| Antigravity | Proyeksi lokal [agy usage --json](https://antigravity.google/docs/cli/commands/usage/) dengan waktu pengambilan. | Snapshot berusia lebih dari satu jam atau bertanggal masa depan ditolak. Ekspor masih manual. Verifikasi sendiri akun CLI sebelum memasangkan hasil. |

## Audit repo referensi dan batas kepercayaan

Repo `provider-bridge` menyediakan pemetaan endpoint, fixture dan aturan konversi yang berguna. Implementasi referensi menggunakan BrowserSkill pada desktop untuk membaca dashboard, menyimpan snapshot SQLite, dan menyediakan endpoint data mentah dengan satu kunci layanan. Pendekatan ini memudahkan investigasi historis, tetapi membawa semua akun ke batas akses yang sama. RawRoute sudah memiliki workspace, penyimpanan key dan jalur admin sendiri. Karena itu, sidecar memakai pembacaan sesuai permintaan tanpa basis data akun tambahan atau endpoint data mentah.

- **Pemilihan tujuan.** Manifest hanya tersedia lewat socket. Host, path, protokol dan autentikasi yang didukung mengizinkan pengiriman langsung. Jika hanya ID katalog yang cocok, URL HTTPS kustom memerlukan konfirmasi untuk mengirim key. Konfirmasi terikat ke workspace, provider, key, konfigurasi dan tujuan. Rotasi key membatalkan konfirmasi lama.
- **Pemisahan akun.** Setiap binding mengunci workspace, instance provider, baris key dan digest SHA-256. Validasi identitas upstream melengkapi pemetaan operator. Digest membantu mendeteksi rotasi dan tidak membuktikan kepemilikan akun eksternal. Akses ke socket tetap setara dengan kepercayaan pada server RawRoute.
- **Data parsial.** Respons menyertakan status, asal, lingkup dan waktu per bagian yang berhasil. Kolom kosong tidak diperlakukan sebagai nol. Kesalahan satu bagian dapat muncul bersama bagian yang berhasil. Respons privat memakai [Cache-Control no-store](https://www.rfc-editor.org/rfc/rfc9111.html#section-5.2.2.5). Dashboard masih memegang data di memori selama sesi.
- **Operasi.** Gunakan [panduan binding](rawroute-bridge/README.md#private-credentials). [Compose raw env_file](https://docs.docker.com/reference/compose-file/services/#format) mempertahankan karakter khusus. Administrator Docker tetap bisa membaca environment. Hindari membagikan hasil inspeksi dan konfigurasi lengkap. Untuk lingkungan multioperator, prioritaskan secret manager dan rotasi mengikuti [panduan OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html).
- **Verifikasi berikutnya.** Uji satu akun uji per provider sebelum memperluas akses. Pastikan nilai cocok dengan dashboard, coba sesi kedaluwarsa dan key terbatas, lalu periksa bahwa workspace kedua tidak memperoleh data akun pertama. Untuk layanan yang membutuhkan browser penuh, gunakan proyeksi terbatas dari host yang login sebagaimana pola Antigravity. Hindari menyalin profil browser ke container.
