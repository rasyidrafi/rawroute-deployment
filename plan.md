# Rawroute Linked Servers — rencana implementasi

## 1. Hasil yang harus dicapai

Dua instalasi Rawroute, A dan B, tetap melayani request secara independen dengan SQLite masing-masing. Admin memasangkan satu workspace A dengan satu workspace B sekali melalui dashboard. Setiap pukul **02.00 Asia/Jakarta**, B memulai pertukaran usage dua arah melalui HTTPS ke A. Hanya A yang harus dapat dijangkau dari internet. A bukan master data; A hanya tujuan koneksi.

Setelah kedua arah selesai, setiap server menghitung usage API key yang sama dari kontribusi lokal dan kontribusi peer terakhir yang berhasil diterapkan. Request AI tidak pernah menunggu peer. Jika koneksi gagal, gunakan data lokal terbaru dan kontribusi peer terakhir, bukan nol.

**Batas lingkup:** dua server, satu pasangan workspace, satu jadwal, hanya usage. Admin membuat API key client dengan nilai yang sama di kedua mesin dan menyiapkan provider/Codex secara independen. Tidak ada sinkronisasi credential, konfigurasi, pricing, limit, reset budget, akun, atau workspace. Tidak ada relay, cloud account, VPN, WebSocket, pemilihan rute, ataupun failover client dalam pekerjaan ini. Pairing tidak membuat key yang belum ada menjadi valid di server lain.

## 2. Keputusan desain

- Ambil pola [Linked Environments T3 Code](https://github.com/pingdotgg/t3code/blob/c1f1e38619912b08e3e3fb4459440cf3a1c78450/docs/user/remote-access.md#link-another-environment): undangan sekali pakai, identitas mesin tetap, akses terbatas, bisa dicabut. Tidak menyalin OAuth MCP atau infrastruktur T3 Connect.
- Gunakan Caddy dan HTTPS port 443 yang sudah ada (`Caddyfile`, `compose.yml`). Tidak membuka akses SQLite. B melakukan upload dan download melalui koneksi keluar; A tidak pernah membuka koneksi balik ke B.
- Gunakan **snapshot per hari UTC yang diganti secara atomik**, bukan menjumlahkan total dashboard atau menyalin database. Hanya kirim hari yang berbeda berdasarkan manifest. Ini menangani retry, event terlambat, koreksi harga, dan penghapusan tanpa protokol log perubahan terdistribusi.
- Setiap mesin berwenang atas event yang dibuatnya sendiri. Simpan kontribusi peer terpisah dari `usageEvents`. Jangan ekspor ulang kontribusi peer. Jangan memasukkan event peer ke prediksi biaya, statistik kesehatan provider, request log, atau pekerjaan repricing lokal.
- Identitas penagihan adalah **API key**, bukan nama pengguna. Dua key berbeda milik satu orang tetap terpisah. Hanya key dari workspace yang dipasangkan boleh dicocokkan.

## 3. Titik integrasi yang perlu dipertahankan

Path berikut relatif terhadap `rawroute/packages/gateway-ai/src/server/` di submodule `rawroute`.

| Lokasi | Tindakan |
| --- | --- |
| `store.ts` — `apiKeyValueHash`, `gatewayKeyHash`, create/rotate/delete | Pakai normalisasi dan SHA-256 yang sudah ada. Simpan pemetaan historis saat identitas berubah. |
| `analytics.ts` — `recordUsageEvent`, `listUsageEvents`, repricing | Ekspor hanya event lokal. Repricing dapat mengubah event yang sudah tersinkron. |
| `local-db.ts` — `changed`, `queryLocalUsageRange` | Tandai hari lokal yang berubah di transaksi penulisan yang sama. Baca data lokal dan peer dalam satu snapshot SQLite. |
| `usage-projection.ts` — `usageEventMeasures`, `eventUsageBuckets`, `addUsageBucket` | Gunakan definisi metrik yang sama untuk status, token, biaya, coverage, dan waktu terakhir. |
| `analytics.ts` — `canonicalUsageRange`, `getBudgetUsage`, `budgetSpentMicros` | Gabungkan kontribusi sebelum dashboard dan budget menghitung total. Pertahankan filter waktu, key, serta status biaya tidak tersedia. |
| `analytics.ts` — `nextBudgetRevision`, invalidasi cache | Ikuti pola repricing agar admission dan dashboard melihat angka baru setelah commit. |

Implementasi baru berada di `server/sync/` dan route server yang terdaftar di aplikasi. Gunakan koneksi dan antrean transaksi Rawroute yang sudah ada; tidak ada proses kedua yang menulis file SQLite.

## 4. Identitas, pairing, dan pencabutan

1. Buat `nodeId` acak permanen dan key pair penandatanganan per instalasi menggunakan library standar. Simpan private key dengan mekanisme penyimpanan secret lokal yang sudah ada. Jangan menurunkan identitas dari domain, nama, IP, atau workspace. Tolak self-link dan dua instalasi dengan identitas hasil clone yang sama.
2. Admin A memilih workspace dan menekan **Create pairing link**. Gunakan origin HTTPS kanonis dari konfigurasi publik tepercaya, bukan header `Host` dari request. Buat token acak 256-bit, simpan digest, workspace, dan kedaluwarsa 10 menit. Format `https://a.example/pair#<invitation>` berisi token, ID A, dan fingerprint public key A. Fragment tidak boleh dicatat dalam log, telemetry, atau riwayat UI.
3. Admin B memilih workspace, menempel link di **Link server**, memeriksa origin dan identitas A, lalu mengonfirmasi. Parser hanya menerima HTTPS port 443, tanpa userinfo, path lain, query, atau redirect. Batasi tujuan ke alamat publik; validasi hasil DNS IPv4/IPv6 pada saat koneksi, termasuk saat reconnect. Pertahankan verifikasi TLS hostname. Jangan menyediakan endpoint proxy generik.
4. B membuat `linkId` acak dan mengirim bukti kepemilikan public key B, identitas, token, serta scope tetap `usage:sync`. A memvalidasi dan mengonsumsi undangan dalam satu transaksi. Balasan A mengikat kedua identitas, `linkId`, scope, dan waktu mulai sinkronisasi. B memeriksa tanda tangan terhadap fingerprint dalam undangan. Retry identik setelah respons hilang hanya boleh mengembalikan hasil pairing yang sama kepada pemegang key B yang sama, bukan membuat link baru.
5. Simpan public key peer dan workspace lokal di masing-masing sisi. Gunakan implementasi standar HTTP Message Signatures untuk request dan respons, mencakup metode/target atau status, digest body, `linkId`, timestamp dan nonce. Bind respons ke request. Tolak nonce berulang, waktu di luar toleransi 5 menit, identitas salah, dan link nonaktif. Batasi laju pairing dan ukuran body. Jangan gunakan session admin atau API key client sebagai credential peer.
6. **Unlink** menghentikan akses lokal seketika, membatalkan job, serta menolak commit dari job lama. Jika B mencabut link, beri tahu A melalui HTTPS; jika A mencabut link, B mengetahui saat koneksi berikutnya. Pencabutan lokal tidak bergantung pada peer online. Pertahankan usage yang sudah dibukukan agar pencabutan tidak mengembalikan budget. Relink ke node yang sama memakai identitas sumber yang sama, bukan salinan kedua.

## 5. Identitas API key dan batas histori

- Saat pairing, tetapkan satu `syncFrom` UTC yang sama pada kedua mesin. Untuk dua database yang sudah berjalan, lakukan pemeriksaan awal histori periode budget aktif di kedua sisi sebelum menentukan batas ini. Gunakan awal periode paling awal dari kedua mesin bila histori event lengkap dan independen. Bila salah satu merupakan clone, gunakan waktu pemisahan yang terverifikasi dan biarkan histori bersama sebelum waktu itu tetap lokal. Jika asal histori tidak dapat dibuktikan atau hanya tersedia rollup lama, mulai dari waktu pairing dan tampilkan batas tersebut dengan jelas. Jangan mengklaim histori sebelumnya sudah direkonsiliasi.
- Sebelum publikasi pertama, cek benturan ID event lintas sumber dalam rentang impor. Benturan yang belum bisa dijelaskan menghentikan publikasi terkait dan dilaporkan; jangan membebankan dua kali. Gunakan aturan ini juga pada restore/relink. Jangan menduplikasi `usage_projection_history` atau rollup sebagai event baru.
- Gunakan `gatewayKeyHash` untuk identitas dasar. Buat fingerprint khusus pasangan dengan HMAC-SHA256 atas hash tersebut menggunakan secret acak bersama yang dipertukarkan dalam pairing HTTPS terautentikasi. Jangan kirim key asli, hash global, nama, atau ID workspace lokal. Pertahankan secret pemetaan saat relink pasangan yang sama.
- Catat `(workspace, localKeyId, fingerprint, validFrom, validUntil)` pada create/rotate/delete. Simpan alias lama untuk histori. Jangan menebak hubungan berdasarkan nama atau mengatribusikan histori sebelum rotasi ke pemilik key baru. Untuk data lama tanpa riwayat rotasi yang dapat dibuktikan, laporkan sebagai belum terpetakan.
- Jika fingerprint belum ada di tujuan, simpan kontribusi sebagai pending, tidak ditagihkan ke key lain. Saat key yang cocok dibuat, proses ulang pemetaan dan proyeksi tanpa meminta transfer ulang. Jika ada lebih dari satu kandidat untuk waktu yang sama, tahan sebagai konflik. Mapping tidak memberikan hak akses API.

## 6. Penyimpanan lokal

Tambahkan migrasi aditif, versi skema, foreign key dan unique constraint. Nama berikut adalah kontrak logis, bukan instruksi menulis langsung ke volume produksi.

| Data | Kunci dan isi utama |
| --- | --- |
| `sync_identity` | Singleton: `nodeId`, referensi private key, public key. |
| `sync_invites` | Digest unik, workspace, expiry, status konsumsi dan identitas penukar. |
| `sync_links` | `linkId`, peer ID/key, workspace lokal, peran A/B, origin A, `syncFrom`, referensi secret pemetaan, status, generasi link. |
| `sync_nonces` | Unik `(linkId, nonce)`, hapus setelah jendela validasi berakhir. |
| `sync_key_aliases` | Riwayat fingerprint dan key lokal per workspace/pasangan. |
| `sync_days` | `(workspace, originNodeId, utcDay)`, revisi lokal, jumlah, digest, snapshot aktif. |
| `sync_peer_events` | Snapshot, origin, event ID, fingerprint, waktu selesai, model dan metrik minimum. Unik per snapshot/event; cek keunikan event lintas hari aktif. |
| `sync_peer_buckets` | Proyeksi untuk snapshot aktif per key, model dan jam; indeks rentang waktu dan key. |
| `sync_runs` | Run ID, lease, generasi link, waktu, status masing-masing arah, jumlah pending/konflik, kesalahan tersanitasi, last success. |

Staging berada di tabel snapshot yang sama tetapi tidak terlihat oleh reader sebelum publikasi. Bersihkan staging terbengkalai dan snapshot lama setelah tidak aktif. Ukur pertumbuhan database; jangan menghapus data penagihan aktif hanya karena peer offline.

## 7. Protokol sinkronisasi v1

### Endpoint

| Endpoint | Fungsi |
| --- | --- |
| `POST /api/link/pair` | Redeem undangan sekali pakai dan konfirmasi identitas. |
| `POST /api/link/manifest` | Pertukaran daftar hari, revisi, jumlah event dan digest untuk kedua arah, dipaginasi. |
| `POST /api/link/push` | B mengirim satu halaman snapshot lokal ke staging A. |
| `POST /api/link/pull` | B meminta satu halaman snapshot A untuk staging lokal. |
| `POST /api/link/revoke` | Pencabutan oleh B. |

Semua endpoint selain pairing memerlukan link aktif dan autentikasi peer. Endpoint pengelolaan lokal (buat undangan, join, status, unlink) memakai otorisasi admin workspace yang sudah ada. Peer tidak boleh memilih workspace tujuan melalui payload.

### Bentuk data dan aturan

- Sertakan `protocolVersion`, `linkId`, `runId`, `originNodeId`, hari UTC, revisi, digest snapshot, cursor halaman dan penanda selesai. Batasi satu halaman hingga 500 event atau 1 MiB, mana yang tercapai lebih dulu. Validasi schema dan versi sebelum menulis.
- Satu event memuat ID sumber, fingerprint, `completedAt` UTC, identitas model sumber, dan hasil perhitungan `usageEventMeasures` yang diperlukan dashboard/budget. Gunakan integer nonnegatif yang aman untuk token dan micros. Pertahankan perbedaan `costMicros`, `successfulCostMicros`, dan biaya yang tidak tersedia. Jangan kirim prompt, response, header, OAuth, atau dokumen event mentah.
- Harga mengikuti sumber. Server penerima tidak menghitung ulang berdasarkan pricing lokal. Koreksi harga hanya diterima melalui snapshot terbaru dari pemilik event. Model remote diberi namespace asal agar ID model lokal yang kebetulan sama tidak digabungkan secara keliru.
- Digest SHA-256 dihitung atas encoding kanonis berversi dari event yang diurutkan berdasarkan ID. Hari kosong mempunyai digest eksplisit. Hari yang tidak muncul karena pagination, data hilang, atau kegagalan baca **bukan** instruksi penghapusan.

### Urutan satu run

1. B memperoleh lease persisten untuk mencegah run tumpang tindih. Kedua mesin menetapkan batas baca run. Gunakan `[syncFrom, cutoff)` berdasarkan waktu selesai, termasuk hari UTC yang belum selesai. Perubahan setelah cutoff masuk run berikutnya.
2. Buat manifest awal dengan membaca event lokal secara bertahap. Setelah itu, pada setiap create/update/delete tandai hari lama dan baru yang berubah dalam transaksi yang sama dengan event. Hitung ulang digest hari berubah dan hari berjalan. Perubahan alias, migrasi, rebuild, dan restore wajib membatalkan cache manifest yang terdampak.
3. Bandingkan digest sumber dengan digest snapshot yang benar-benar aktif di penerima, bukan sekadar waktu sinkronisasi terakhir. B mengunggah hari B yang berbeda, kemudian mengunduh hari A yang berbeda. Jika digest sama, jangan kirim event lagi.
4. Transfer halaman berurutan dengan cursor stabil. Jika revisi hari berubah saat dibaca, ulangi hari itu dengan revisi baru. Jangan tahan transaksi SQLite selama request jaringan. Retry halaman identik tidak menambah event. Tolak origin selain pengirim, event di luar rentang, konflik ID, dan halaman campuran dari revisi berbeda.
5. Setelah halaman terakhir, verifikasi jumlah dan digest penuh. Dalam satu transaksi lokal: cek link/generasi dan revisi masih berlaku, selesaikan mapping, bangun proyeksi, ganti pointer snapshot aktif, perbarui revisi budget dan status hari. Versi lama tetap terlihat sampai commit. Tolak publikasi snapshot basi. Hari kosong hanya dapat mengganti hari lama dengan bukti revisi sumber yang valid, bukan karena restore yang meragukan.
6. Setelah commit, invalidasi cache usage, dashboard, dan budget, termasuk hasil pembacaan yang masih berjalan. Baru kemudian kirim acknowledgement. Jika respons putus setelah commit, manifest berikutnya mengonfirmasi hasil tanpa menagih ulang.
7. Tandai sukses penuh hanya bila kedua arah selesai untuk cutoff run. Jika satu arah gagal, pertahankan hasil arah yang sudah commit. Catat status parsial dan ulangi bagian yang tertinggal. Pending mapping terlihat terpisah dari keberhasilan transfer.

## 8. Pembacaan usage dan enforcement

- Gabungkan hasil lokal dan peer tepat sekali pada jalur `canonicalUsageRange`. Untuk jam penuh gunakan bucket; untuk batas parsial baca event pada `[from, to)` agar reset tengah jam tetap akurat. Terapkan filter workspace dan key sebelum agregasi. Jangan mengubah `listUsageEvents` lokal menjadi sumber campuran.
- Pertahankan `financialUnavailableKeys` dari kedua sumber. Jangan menganggap biaya tidak diketahui sebagai nol. Peer offline saja tidak membuat usage lokal menjadi tidak tersedia.
- `getBudgetUsage` tetap menjumlahkan `successfulCostMicros` berdasarkan `budgetUsageStart` dan akhir periode **lokal**. Jangan impor limit, bypass, reservation, atau jam reset peer. Pastikan revisi budget baru juga terlihat oleh lapisan admission/reservation, bukan hanya UI.
- Contoh uji: A memakai $10 dengan limit $15, B memakai $7 dengan limit $30 dalam periode yang sama. Setelah sync keduanya menampilkan $17; A menolak request berikutnya dan B masih memiliki $13. Lima kali pengulangan tidak mengubah angka. Bila B mengoreksi biaya menjadi $6, hasil berikutnya $16, bukan $23.
- Sebelum sync, total penggunaan gabungan bisa melampaui limit. Ini konsekuensi yang diterima dari dua server independen, bukan jaminan batas global real-time.

## 9. Scheduler dan dashboard

- Jalankan worker di proses aplikasi B setelah database siap. Jadwal tetap 02.00 WIB. Simpan waktu jadwal terakhir yang berhasil; lakukan catch-up setelah pairing pertama atau restart jika jadwal terlewat. A cukup melayani endpoint selama online.
- Timeout per request 30 detik. Retry kegagalan sementara dengan backoff dan jitter sampai maksimum satu jam antarpercobaan. Jangan menumpuk run ketika jadwal baru tiba. Hentikan retry otomatis untuk link dicabut, identitas berubah, atau versi tidak cocok. Jangan jadikan status peer bagian dari readiness layanan AI.
- Satu halaman **Settings → Linked Servers**: buat/salin undangan, tempel dan konfirmasi link, identitas kedua server, workspace, batas histori, status, waktu sukses terakhir per arah, jadwal berikutnya, jumlah pending/konflik, kesalahan ringkas, dan **Unlink**. Jelaskan bahwa limit tetap lokal. Tidak ada pemilih fitur atau jadwal.
- Log hanya run ID, identitas node, jumlah event, durasi, dan kode kegagalan. Jangan log token, fingerprint API key, signature, payload, atau URL undangan.

## 10. Urutan pengerjaan dan verifikasi

1. **Storage dan identitas.** Tambahkan migrasi serta hook transaksi. Uji database baru, database lama, rollback transaksi, node ID stabil setelah restart, dan tidak ada perubahan perilaku saat belum dipasangkan.
2. **Pairing.** Implementasikan alur admin, verifikasi peer dan revoke. Uji undangan kedaluwarsa/dipakai ulang, dua redeem bersamaan, peer salah, replay, redirect, origin nonpublik, akses lintas workspace, dan unlink saat transfer.
3. **Snapshot dan transfer.** Uji dua instance dengan dua file SQLite terpisah. Pastikan hanya B bisa memulai koneksi. Uji lebih dari satu halaman, retry, respons hilang setelah commit, restart di tengah staging, event terlambat, hari kosong, repricing, konflik clone, dan restore dengan revisi mundur. Restore yang meragukan harus mempertahankan snapshot terakhir dan melaporkan konflik.
4. **Agregasi dan budget.** Uji ID lokal berbeda untuk key yang sama, nama sama untuk key berbeda, rotasi, key belum ada lalu dibuat, key dihapus, model berbeda, error request, biaya tidak tersedia, batas tengah jam, reset lokal berbeda, dan cache admission yang sudah hangat. Pastikan event peer tidak memengaruhi prediksi lokal.
5. **Scheduler dan UI.** Gunakan clock terkontrol untuk jadwal 02.00 WIB, retry, lease, restart dan catch-up. Matikan A lalu B secara bergantian; server yang hidup harus tetap melayani request dengan provider lokal. Setelah kembali online, pastikan data konvergen dan run tanpa perubahan tidak mengirim halaman event.
6. **Rehearsal.** Jalankan test suite terkait, typecheck dan build submodule, lalu tes deployment root. Uji dengan salinan data yang disanitasi pada volume terisolasi; ukur waktu initial sync, ukuran snapshot, jeda tulis SQLite, dan latensi request saat sinkronisasi. Pastikan tidak ada pemindaian ulang seluruh histori pada malam tanpa perubahan.

## 11. Aktivasi dan pemulihan

- Ikuti `NOTES_FOR_AGENT.md`. Jangan deploy sebelum backup stopped-writer, prosedur restore, dan pemulihan layanan lama diuji. Perubahan source aplikasi dibuat di submodule `rawroute`; pin commit yang sudah diuji di repo deployment.
- Siapkan kedua server dengan versi protokol yang sama, satu per satu. Verifikasi health, Storage, request lokal, dan budget sebelum pairing. Jangan aktifkan link bila salah satu belum siap.
- Catat baseline per key dan batas histori, pairing A ke B melalui dashboard B, lalu cocokkan hasil pertama dengan jumlah kontribusi independen. Verifikasi sekali lagi setelah jadwal malam dan setelah simulasi koneksi terputus.
- Jika sync bermasalah, putuskan link untuk menghentikan pertukaran dan pertahankan snapshot terakhir. Unlink bukan pembatalan biaya. Untuk kesalahan akuntansi, tahan publikasi, perbaiki sumber/mapping, dan verifikasi hasil rekonsiliasi sebelum membuka kembali sync. Jangan mengganti SQLite aktif atau otomatis menjalankan image lama terhadap skema yang belum terbukti kompatibel.

**Selesai bila:** dua mesin dapat dipasangkan sekali tanpa service ketiga; penggunaan key yang sama terhitung tepat sekali di kedua mesin untuk rentang yang disepakati; masing-masing menerapkan limitnya sendiri; dan kegagalan sync tidak mematikan inference atau menghapus kontribusi peer terakhir.
