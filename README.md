# Billing Network Pandawa (BNP)

Aplikasi manajemen ISP: Radius, Billing, MikroTik, Hotspot, OLT, dan Ticketing dalam satu portal.

## Fitur

- **Dashboard & NOC** — monitoring ringkas operasional
- **PSB** — pendaftaran pelanggan baru dan alokasi port ODP
- **Tiket** — tiket PSB (self-service klien) & tiket gangguan
- **Pelanggan** — database pelanggan dan detail 360°
- **Billing & Isolir** — siklus tagihan Fixed/Anniversary, cetak struk 58mm, invoice A5, unduh JPEG untuk WA
- **Broadcast & WA** — template pesan, blast massal, gateway Baileys/Fonnte/Wablas
- **Hotspot & Voucher** — generator voucher, kas terpisah, tema portal login
- **Paket Layanan** — mapping tarif dengan PPP Profile MikroTik
- **Infrastruktur** — Server/OLT, ODC, ODP
- **OLT** — manajemen multi-OLT, cache ONU, sync nama
- **Mapping** — topologi jaringan dan jalur kabel
- **Keuangan** — cashflow, piutang/hutang, laba gabungan FTTH + Hotspot
- **Akses Pengguna** — akun, role, checklist menu, audit log
- **Pengaturan** — identitas ISP, logo, dan branding aplikasi

## Teknologi

- **Backend:** Node.js, Express 5, PostgreSQL (`pg`)
- **Frontend:** HTML + Bootstrap 5, vanilla JavaScript, MapLibre, Chart.js, SheetJS
- **WhatsApp:** Baileys (linked device), Fonnte, Wablas
- **Lainnya:** JWT (auth), bcrypt, node-cron

## Persyaratan

- Node.js 18+
- PostgreSQL 13+
- MikroTik RouterOS dengan REST API (opsional saat uji coba)

## Instalasi

```bash
# 1. Clone repository
git clone <url-repo-anda>
cd radius-network-pandawa

# 2. Pasang dependensi
npm install

# 3. Siapkan database
# Buat database PostgreSQL, lalu jalankan skema:
psql -U postgres -d pandawa_radius -f database/schema.sql

# 4. Salin konfigurasi
copy .env.example .env      # Windows
cp .env.example .env        # Linux/macOS

# 5. Isi .env (database, JWT_SECRET, MikroTik)

# 6. Jalankan
npm start
```

Aplikasi berjalan di `http://localhost:3000`.

Login default saat database baru: **superadmin / superadmin**.
**Segera ganti password setelah login pertama.**

## Akses dari Perangkat Lain (Jaringan Lokal)

```bash
ipconfig            # Windows — catat IPv4 Address, misal 192.168.1.10
```

Buka dari HP: `http://192.168.1.10:3000`

Pastikan Windows Firewall mengizinkan port 3000.

## Mode Uji Coba MikroTik

`MT_WRITE_ENABLED=false` membuat semua operasi tulis ke MikroTik disimulasikan.
Perubahan hanya tersimpan di database; router tidak diubah dan sesi pelanggan tidak diputus.

Untuk produksi, ubah menjadi `true` setelah data pelanggan dan profil router dipastikan sinkron.

## Struktur Proyek

```
src/
  app.js              # Entry point & registrasi route
  config/db.js        # Koneksi PostgreSQL
  middlewares/auth.js # JWT & role guard
  routes/             # Endpoint API per modul
  services/           # Logika bisnis (MikroTik, OLT, WA, audit, cron)
public/
  index.html          # Shell aplikasi
  pages/              # Template halaman (dimuat dinamis)
  js/                 # Logika frontend per modul
  style.css           # Seluruh styling
database/
  schema.sql          # Skema tabel dasar
```

## Keamanan

- File `.env` berisi rahasia dan **tidak** di-commit (lihat `.gitignore`)
- Ganti `JWT_SECRET` dan password database sebelum produksi
- Jangan aktifkan `MT_WRITE_ENABLED=true` sebelum data pelanggan terverifikasi
- Gunakan HTTPS saat aplikasi diakses dari internet

## Lisensi

ISC