# Handoff: Migrasi & Pengembangan BNP (Node.js) dari Aplikasi GAS Pandawa

Tanggal: 2026-12-30
Status: audit awal selesai; perbaikan P0/P1 dan fitur tahap 2 sudah diterapkan (lihat bagian Progres di bawah).

## Konteks

- Pengguna menjalankan aplikasi GAS "Project ISP Pandawa" di ISP-nya hampir 1 bulan.
- Pengguna sedang mengembangkan versi baru berbasis Node.js di folder proyek ini agar bisa dipakai seperti GAS, lebih modern, dan **multi-tenant**.
- Tech stack aktual Node: Express 5 + PostgreSQL lewat driver `pg` (belum memakai PostgREST), JWT (cookie `bnp_token`), bcrypt, `node-cron`, Baileys (WhatsApp linked device), backup `pg_dump`.
- Pengguna sempat menyebut "Python" dan "PostgREST"; koreksi: proyek Node ini memakai Node.js + `pg`, belum PostgREST.
- Folder aplikasi GAS lama berada terpisah: **READ-ONLY, hanya referensi perilaku**.
- Folder target semua perubahan: folder proyek Node ini.
- Bahasa percakapan: Indonesia. Jangan commit/push tanpa diminta.

## Cara menjalankan (Node)

- `.env`, `node_modules`, `package.json` sudah ada.
- `npm start` (port default 3000), DB PostgreSQL `pandawa_radius`, schema `database/schema.sql`.
- Akun Super Admin awal dibuat otomatis saat database baru masih kosong. Segera ganti password setelah login pertama.
- Mode aman MikroTik didokumentasikan lewat `MT_WRITE_ENABLED=false`, tetapi lihat temuan P0 di bawah (saat ini tidak berfungsi).
- Struktur: `src/app.js` (entry + registrasi route), `src/routes/*`, `src/services/*`, `src/middlewares/*`, `public/js/*`, `public/pages/*`, `database/schema.sql`.

## Temuan Audit (GAS vs Node)

### P0 — Kritis

1. **Mode uji coba MikroTik tidak berfungsi.**
   `src/services/mikrotik.service.js:39-51` — `getMikrotikConfigAktif()` selalu mengembalikan `writeEnabled: true`, baik saat memakai `runtimeConfig` maupun `overrideCfg`. Akibatnya `MT_WRITE_ENABLED=false` diabaikan dan perubahan bisa dikirim ke router produksi. Perbaiki sebelum uji ke router asli.

2. **Login belum per-tenant.**
   `src/routes/auth.routes.js:129-137` — query login mencari `LOWER(u.username) = $1 OR LOWER(u.email) = $1` secara global (`LIMIT 1`). Padahal `users` unik per `(tenant_id, username)` (`database/schema.sql`). Dua ISP tidak bisa punya username yang sama, dan login berisiko mengambil user tenant lain. Perlu login memakai `kode_isp` (atau subdomain) + username, dengan kompatibilitas untuk Operator Platform.

### P1 — Penting (keandalan & kesetaraan fitur)

3. **Sinkronisasi router tidak andal / tidak ada retry.**
   - `src/services/cron.service.js:250-292` — auto-isolir mengubah DB lalu memanggil `mt.syncPelangganKeMikrotik(...)` tanpa memeriksa hasil `ok: false`.
   - `src/routes/hotspot.routes.js:627-640` — generate voucher mengabaikan hasil `PUT /ip/hotspot/user`.
   - GAS punya antrean `catatPendingSync` / `prosesPendingSyncMikrotik` (`Server_Billing.js`). Node belum punya antrean retry serupa.

4. **Masa aktif voucher hotspot berbeda.**
   - GAS memasang scheduler RouterOS saat login pertama lewat `buildScriptOnLoginMikhmonRos7` (`Mikrotik.js`), dengan mode expired `rem/remc/ntc/ntfc` dan lock MAC.
   - Node hanya push profile dengan `mac-cookie-timeout` (`src/routes/hotspot.routes.js:376-382`) lalu mengandalkan polling tiap 2 menit ke `/ip/hotspot/active` (`src/routes/hotspot.routes.js:251-324`, cron di `src/services/cron.service.js:464-482`).
   - Risiko: server mati / sesi singkat tidak terdeteksi, dan user ditandai EXPIRED walau penghapusan di router gagal.

5. **Aktivasi voucher tertunda (mode TERTUNDA) belum ada.**
   GAS punya `aktivasiVoucherPublik` (`Server_Hotspot.js`): voucher INSTAN vs TERTUNDA dan halaman aktivasi publik. Node selalu langsung membuat user di router saat generate.

6. **Pengaturan pembayaran/billing belum setara GAS.**
   GAS `Server_Pengaturan.js` menyimpan: `rekening_bank`, `rekening_nomor`, `rekening_nama`, `qris_url`, `grace_hari`, `penanda_tangan`, `footer_kwitansi`, `tpl_h3`, `tpl_isolir`.
   Node hanya branding tenant (`src/services/tenant.service.js`, `src/routes/settings.routes.js`), dan auto-isolir memakai batas tetap `hariTelat > 1` (`src/services/cron.service.js:250`). Cetak struk/invoice di `public/js/billing.js` belum menampilkan rekening/QRIS.

### P2 — Fitur yang belum ada / belum setara

7. **Kirim gambar kuitansi lewat WA gateway.** GAS: `kirimPesanWaGambar`, `kirimKwitansiWa` (`Server_Wa.js`). Node: gateway hanya teks (`src/services/waGateway.service.js:439-452`); struk diunduh manual sebagai JPEG (`public/js/billing.js:1349-1537`) lalu dibagikan via `wa.me` (`public/js/billing.js:248`).
8. **Upload foto PSB.** GAS `simpanFotoKeDrive` (`Server_PSB.js`); Node belum ada penanganan foto/upload.
9. **Excel untuk Paket.** GAS `exportTemplateExcel` + `importExcelPaket` (`Server_Excel.js`). Node: PSB & Infrastruktur sudah punya ekspor/impor Excel di frontend (`public/js/psb.js`, `public/js/infrastruktur.js`), pelanggan punya `POST /api/pelanggan/import-excel`, tetapi Paket hanya `import-mikrotik`.
10. **Manajemen IP binding / host hotspot & kick user aktif manual.** GAS: `simpanIpBindingHotspot`, `hapusHostHotspot`, `kickActiveHotspot`. Node belum ada.
11. **Arsip laporan keuangan bulanan otomatis.** GAS `arsipKeuanganBulananTrigger` + status/trigger. Node baru punya arsip manual (`src/routes/billing.routes.js:1301` dst., tabel `laporan_arsip`), belum dijadwalkan di cron.
12. **Pengaturan PSB (password default/prefix).** GAS `getPengaturanPsbUi` / `simpanPengaturanPsbUi`. Node menurunkan password default dari kode ISP secara otomatis (`src/routes/psb.routes.js:209`).

## Penilaian Multi-Tenant

Fondasi yang sudah ada:
- `tenant_id` dipakai luas di route/service; isolasi id + tenant_id di banyak query.
- Operator Platform terpisah: `is_operator`, route `/api/operator/*`, halaman `/operator` (`operator.html`, `operator.js`), onboarding permohonan ISP (`daftar-isp`, `pendaftaran`), paket langganan, invoice, perpanjangan, suspend, reset password (`src/routes/operator.routes.js`, `src/services/operator.service.js`).
- Permission menu + gating paket langganan tenant (`src/middlewares/permission.js`).
- Router MikroTik, OLT per tenant; WA settings/templates/queue per tenant dengan migrasi multi-tenant (`src/services/waGateway.service.js:150-230`, sesi per tenant `authDirTenant`).
- Cron loop semua tenant aktif (`src/services/cron.service.js`).

Celah multi-tenant yang perlu ditutup:
- Login global username/email (P0 di atas).
- Masih ada query yang memfilter `id` saja: `src/routes/billing.routes.js:66,522,595,856`, `src/routes/pelanggan.routes.js:524,627`, `src/routes/psb.routes.js:373` (sebagian dipanggil setelah pengecekan ter-scope; tetap perlu diaudit).
- Fallback konfigurasi global `.env` `MT_*` di `src/services/mikrotik.service.js` saat `overrideCfg` kosong — untuk request tenant harus selalu memakai router tenant.
- Backup masih `pg_dump` seluruh database, belum per tenant.
- Belum ada penyimpanan file/foto per tenant.
- Belum ada pengujian isolasi tenant (IDOR: user tenant A mengakses data tenant B).
- Cron belum punya lock untuk mencegah jalan ganda saat multi-instance.

## Rencana Kerja yang Disarankan

1. Perbaiki `writeEnabled` (`src/services/mikrotik.service.js`) + uji unit kecil.
2. Login per `kode_isp` (`src/routes/auth.routes.js`, sesuaikan form login & JWT) dengan kompatibilitas Operator.
3. Audit & perketat query `id + tenant_id`; tambah tes isolasi tenant.
4. Antrean retry sinkronisasi MikroTik untuk PSB/isolir/voucher.
5. Kejar kesetaraan fitur: pengaturan pembayaran tenant, masa aktif voucher/aktivasi tertunda, kirim kuitansi gambar via WA, foto PSB, IP binding/host/kick, Excel Paket, arsip bulanan otomatis.
6. Migrasi data dari Google Sheets/backup SQL lama bila akan pindah penuh.

## Ramifikasi Percakapan Sebelumnya

- Pengguna meminta pemeriksaan "apa yang kurang di versi Python" → dikoreksi bahwa proyek `radius-network-pandawa` berbasis Node.js.
- Pengguna ingin bantuan membangun agar setara GAS dengan arsitektur multi-tenant.
- Pengguna menanyakan cara bekerja di folder Node tanpa mengubah folder GAS, lalu memilih opsi handoff ini.
- Sesi sebelumnya dikerjakan di folder proyek GAS; sesi baru dikerjakan di folder proyek Node ini.
- Belum ada perubahan kode yang dilakukan pada audit ini.

## Progres Perbaikan (2026-12-30)

1. **P0 `writeEnabled` — SELESAI.** `getMikrotikConfigAktif()` di `src/services/mikrotik.service.js` tidak lagi memaksa `writeEnabled: true`; mode tulis kini mengikuti `MT_WRITE_ENABLED` (boleh override eksplisit per-router lewat `write_enabled`). Pastikan nilai `MT_WRITE_ENABLED` di `.env` sesuai kebutuhan (`false` = mode uji coba read-only).
2. **P0 login per `kode_isp` — SELESAI.** `/api/auth/login` menerima `kode_isp`; bila diisi, user dicari hanya di tenant tersebut. Tanpa `kode_isp`, login tetap jalan selama username/email unik; bila ganda, server membalas 409 `PERLU_KODE_ISP` dan frontend (`public/js/core.js`) otomatis membuka input Kode ISP. Operator Platform (`is_operator`) tetap bisa login tanpa kode ISP. Rate limit login kini memakai kunci `kode_isp|username|ip`.
3. **P1 isolasi tenant (IDOR) — SELESAI untuk titik audit.** Query `mikrotik_routers` dan `paket_layanan` yang sebelumnya hanya `WHERE id = $1` kini `AND tenant_id = $2` di `billing.routes.js`, `pelanggan.routes.js`, `psb.routes.js`, `cron.service.js`. Beberapa `UPDATE pelanggan` juga ditambah filter `tenant_id`.
4. **P1 antrean retry MikroTik — SELESAI.** Service baru `src/services/mikrotikSync.service.js` (tabel `mikrotik_pending_sync`). Kegagalan sinkronisasi dicatat otomatis dari auto-isolir cron, billing (lunas/isolir/nonaktif), PSB, pelanggan, dan generate voucher hotspot. Cron retry tiap 5 menit (`prosesPendingSyncMikrotik(20)`), maks 50 percobaan per item.

Sisa prioritas: masa aktif voucher hotspot/aktivasi tertunda, pengaturan pembayaran tenant (rekening/QRIS/grace), kirim kuitansi gambar via WA, foto PSB, Excel Paket, IP binding/host/kick hotspot, arsip keuangan otomatis, tes isolasi tenant, backup per tenant, lock cron multi-instance.

## Progres Perbaikan (Tahap 2 — 2026-12-30)

1. **Pengaturan pembayaran tenant.** Kolom baru di `tenants`: `rekening_bank`, `rekening_nomor`, `rekening_nama`, `qris_url`, `grace_hari` (default 1, bisa 0–60). Endpoint `GET/PUT /api/settings/pembayaran`; UI di `public/pages/settings.html` + `settings.js` (termasuk unggah gambar QRIS base64). `getBranding()`/`brandInfo()` membawa field ini sehingga struk, invoice, dan gambar WA menampilkan rekening/QRIS. `prosesAutoIsolirHarian` kini memakai `grace_hari` per tenant (`hariTelat > grace`).
2. **Kirim kuitansi gambar via WA.** `waGateway.service.js`: kolom `wa_queue.media_data/media_type`, `dispatchSingleImage` (Linked Device kirim buffer, Fonnte multipart, Wablas send-image), worker antrean mengirim gambar dengan fallback teks otomatis bila gambar ditolak. Endpoint `POST /api/billing/kirim-kwitansi-wa` (tenant-scoped) menerima base64 gambar + caption otomatis. Tombol "Kirim Gambar Kwitansi via WhatsApp" di modal cetak billing.
3. **Foto PSB.** Kolom `pelanggan.foto_path`; penyimpanan disk `storage/psb/<tenant_id>/` (masuk `.gitignore`). Endpoint `POST/GET/DELETE /api/psb/:id/foto` semuanya tenant-scoped + terautentikasi (tanpa akses publik), validasi PNG/JPG/WEBP maks 3 MB, cache-busting via nama file. UI unggah + pratinjau di form PSB dan thumbnail di tabel.
4. **Excel Paket.** Endpoint `POST /api/master/paket/import-excel` (mode insert/update, cocokkan nama/kode/profile, laporan error per baris). Frontend `paket.js`: unduh template, ekspor data, dan modal impor Excel (SheetJS, gaya sama dengan PSB/Infrastruktur).
5. **Kontrol hotspot live.** Endpoint tenant-scoped: `GET /api/hotspot/router-active`, `POST /api/hotspot/router-active/:id/kick`, `GET/POST/DELETE /api/hotspot/router-ip-binding`, `GET/DELETE /api/hotspot/router-hosts`. Sub-tab baru "Kontrol Router" di halaman Hotspot (kick user aktif, tambah/hapus IP binding bypassed/blocked, hapus host).
6. **Arsip keuangan bulanan otomatis.** Service baru `src/services/laporan.service.js` (perhitungan laporan + idempotent arsip dengan kolom `otomatis`). Cron tanggal 1 pukul 00:20 WIB mengarsipkan periode bulan sebelumnya untuk semua tenant aktif; `GET /api/billing/keuangan/laporan` memakai service yang sama agar konsisten.
7. **Tes isolasi tenant.** `tests/tenant-isolation.test.js` (Node `node:test`) — login ambigu 409 `PERLU_KODE_ISP`, login per `kode_isp`, isolasi daftar pelanggan/paket, tolak ubah paket lintas tenant (404), tolak unggah foto lintas tenant (404). Jalankan `npm test`; otomatis skip bila PostgreSQL tidak tersedia. `src/app.js` kini mengekspor `{ app, startServer }` dan hanya auto-start saat dijalankan langsung.
8. **Backup per tenant.** `backup.service.js`: `jalankanBackupTenant` mengekspor seluruh tabel ber-`tenant_id` milik satu ISP ke JSON (+zip di Windows), daftar & unduh file diamankan prefix kode ISP + path traversal guard. Endpoint `POST /api/settings/backup/tenant`, `GET /api/settings/backup/tenant/daftar`, `GET /api/settings/backup/tenant/unduh/:nama`; tombol "Backup Data ISP Saya" + daftar unduhan di Pengaturan.
9. **Lock cron multi-instance.** Semua job `startCronJobs()` dan backup terjadwal memakai `pg_try_advisory_lock` via koneksi khusus (kunci dilepas di `finally`, job dilewati bila instance lain sedang berjalan).

Verifikasi: seluruh file lolos `node --check`; `npm test` lulus (1 suite, 1 test) terhadap PostgreSQL live dengan pembersihan data uji.

Sisa prioritas: masa aktif voucher hotspot/aktivasi tertunda (mode TERTUNDA), serta migrasi data dari Google Sheets bila pindah penuh.
