-- ============================================================
-- SKEMA DATABASE: BILLING NETWORK PANDAWA (BNP)
-- ============================================================

-- 1. TABEL TENANT / PROFIL ISP (Mendukung Self-Hosted & Multi-ISP)
CREATE TABLE IF NOT EXISTS tenants (
    id SERIAL PRIMARY KEY,
    kode_isp VARCHAR(50) UNIQUE NOT NULL,
    nama_isp VARCHAR(150) NOT NULL,
    alamat TEXT,
    no_wa_cs VARCHAR(30),
    logo_url TEXT,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. TABEL KONFIGURASI ROUTER MIKROTIK (Bisa disetting langsung dari Web UI)
CREATE TABLE IF NOT EXISTS mikrotik_routers (
    id SERIAL PRIMARY KEY,
    tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    nama_router VARCHAR(100) NOT NULL,
    host_url VARCHAR(255) NOT NULL,         -- Contoh: http://10.8.0.2:8088/rest
    api_user VARCHAR(100) NOT NULL,
    api_pass VARCHAR(255) NOT NULL,
    isolir_profile VARCHAR(100) DEFAULT 'PROFIL-ISOLIR',
    is_primary BOOLEAN DEFAULT TRUE,
    sync_enabled BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3. TABEL USERS & HAK AKSES (Migrasi dari Sheet 'Users')
CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    kode_user VARCHAR(30) NOT NULL,         -- Contoh: USR-001
    username VARCHAR(60) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    nama_lengkap VARCHAR(120) NOT NULL,
    role VARCHAR(40) NOT NULL DEFAULT 'Teknisi', -- 'Super Admin', 'Admin Billing', 'Teknisi'
    permissions TEXT NOT NULL DEFAULT '',        -- Daftar ID menu dipisah koma
    status VARCHAR(20) NOT NULL DEFAULT 'Aktif',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE (tenant_id, username)
);

-- 4. TABEL MASTER PAKET & PROFILE ISOLIR (Migrasi dari Sheet 'Master_Paket')
CREATE TABLE IF NOT EXISTS paket_layanan (
    id SERIAL PRIMARY KEY,
    tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    kode_paket VARCHAR(30) NOT NULL,        -- Contoh: PKT-101 atau PKT-ISOLIR
    nama_paket VARCHAR(100) NOT NULL,       -- Harus cocok dengan PPP Profile MikroTik
    kecepatan_mbps VARCHAR(50) NOT NULL,
    harga_bulanan NUMERIC(12, 2) NOT NULL DEFAULT 0,
    tipe_layanan VARCHAR(50) NOT NULL DEFAULT 'Broadband (Up To)', -- 'Broadband (Up To)', 'Hotspot', 'Profile Isolir'
    status VARCHAR(20) NOT NULL DEFAULT 'Aktif',
    keterangan TEXT DEFAULT '-',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE (tenant_id, nama_paket)
);

-- 5. TABEL INFRASTRUKTUR SERVER, ODC & ODP (Migrasi dari Sheet 'Infrastruktur')
CREATE TABLE IF NOT EXISTS infrastruktur (
    id SERIAL PRIMARY KEY,
    tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    kode_infra VARCHAR(40) NOT NULL,        -- Contoh: ODP-1024
    jenis VARCHAR(20) NOT NULL,             -- 'SERVER', 'ODC', 'ODP'
    nama_perangkat VARCHAR(120) NOT NULL,
    parent_id INT REFERENCES infrastruktur(id) ON DELETE SET NULL,
    parent_uplink VARCHAR(120) DEFAULT 'CORE-BACKBONE',
    splitter_passive VARCHAR(50) DEFAULT '-',
    splitter_distribusi VARCHAR(50) DEFAULT '-',
    kapasitas_port INT NOT NULL DEFAULT 8,
    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,
    status VARCHAR(20) NOT NULL DEFAULT 'Aktif',
    catatan TEXT DEFAULT '-',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE (tenant_id, nama_perangkat)
);

-- 6. TABEL PELANGGAN / DATA PSB (Migrasi 20 Kolom Sheet 'Data_PSB')
CREATE TABLE IF NOT EXISTS pelanggan (
    id SERIAL PRIMARY KEY,
    tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    router_id INT REFERENCES mikrotik_routers(id) ON DELETE SET NULL,
    id_psb VARCHAR(30) NOT NULL,            -- Contoh: PSB-10421
    kriteria VARCHAR(30) NOT NULL DEFAULT 'Pelanggan', -- 'Pelanggan', 'Member VIP', 'Freedom'
    id_secret VARCHAR(100),                 -- Username PPPoE di MikroTik
    password_secret VARCHAR(100) NOT NULL DEFAULT 'pandawa2026',
    nama_ktp VARCHAR(150) NOT NULL,
    no_hp VARCHAR(30),
    alamat_jalan TEXT,
    deskripsi_alamat TEXT DEFAULT '-',
    desa_kelurahan VARCHAR(100) DEFAULT '-',
    kecamatan VARCHAR(100) DEFAULT '-',
    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,
    id_paket INT REFERENCES paket_layanan(id) ON DELETE RESTRICT,
    nama_paket_snapshot VARCHAR(100),
    id_odp INT REFERENCES infrastruktur(id) ON DELETE SET NULL,
    port_odp VARCHAR(25),                   -- '1'..'16', 'Cadangan 1', 'Cadangan 2'
    tgl_pasang DATE,
    foto_rumah_url TEXT DEFAULT '-',
    redaman_opm VARCHAR(30) DEFAULT '-',
    sn_ont VARCHAR(80) DEFAULT '-',
    biaya_psb NUMERIC(12, 2) NOT NULL DEFAULT 0,
    status_layanan VARCHAR(20) NOT NULL DEFAULT 'Aktif', -- 'Aktif', 'Nonaktif', 'Isolir'
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE (tenant_id, id_psb),
    UNIQUE (tenant_id, id_secret),
    UNIQUE (tenant_id, id_odp, port_odp)    -- Mencegah 2 klien memakai port ODP yang sama!
);

-- 7. TABEL BILLING & SIKLUS TAGIHAN PELANGGAN (Migrasi dari Sheet 'Data_Billing')
CREATE TABLE IF NOT EXISTS billing_pelanggan (
    id SERIAL PRIMARY KEY,
    tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    pelanggan_id INT NOT NULL UNIQUE REFERENCES pelanggan(id) ON DELETE CASCADE,
    tipe_billing VARCHAR(30) NOT NULL DEFAULT 'Anniversary Billing', -- 'Fixed Billing' | 'Anniversary Billing'
    tgl_fixed INT,                          -- Tanggal 1-28 jika Fixed Billing
    tgl_anniversary DATE,                   -- Tanggal jatuh tempo jika Anniversary Billing
    nominal_tagihan NUMERIC(12, 2) NOT NULL DEFAULT 0,
    status_bayar VARCHAR(25) NOT NULL DEFAULT 'Belum Bayar', -- 'Belum Bayar', 'Lunas', 'Isolir'
    terakhir_lunas TIMESTAMPTZ,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 8. TABEL KEUANGAN CASHFLOW / BUKU KAS (Migrasi dari Sheet 'Keuangan_Cashflow')
CREATE TABLE IF NOT EXISTS keuangan_cashflow (
    id SERIAL PRIMARY KEY,
    tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    id_trx VARCHAR(30) NOT NULL,            -- Contoh: TRX-10293
    tanggal DATE NOT NULL DEFAULT CURRENT_DATE,
    jenis VARCHAR(20) NOT NULL,             -- 'Pemasukan' | 'Pengeluaran'
    kategori VARCHAR(100) NOT NULL,
    deskripsi TEXT NOT NULL,
    nominal NUMERIC(14, 2) NOT NULL DEFAULT 0,
    metode_bayar VARCHAR(50) DEFAULT 'Tunai',
    no_referensi VARCHAR(80) DEFAULT '-',
    pic_admin VARCHAR(100) DEFAULT '-',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE (tenant_id, id_trx)
);

-- 9. TABEL PIUTANG & HUTANG (Migrasi dari Sheet 'Keuangan_Piutang')
CREATE TABLE IF NOT EXISTS keuangan_piutang (
    id SERIAL PRIMARY KEY,
    tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    id_pk VARCHAR(30) NOT NULL,             -- Contoh: PK-10492
    tipe_pihak VARCHAR(40) NOT NULL,        -- 'Debitur (Piutang)' | 'Kreditur (Hutang)'
    nama_pihak VARCHAR(150) NOT NULL,
    no_hp VARCHAR(30) DEFAULT '-',
    keterangan_transaksi TEXT NOT NULL,
    total_nominal NUMERIC(14, 2) NOT NULL DEFAULT 0,
    sudah_dibayar NUMERIC(14, 2) NOT NULL DEFAULT 0,
    sisa_tagihan NUMERIC(14, 2) NOT NULL DEFAULT 0,
    tgl_transaksi DATE NOT NULL DEFAULT CURRENT_DATE,
    jatuh_tempo DATE,
    status VARCHAR(25) NOT NULL DEFAULT 'Belum Lunas', -- 'Belum Lunas', 'Dicicil', 'Lunas'
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE (tenant_id, id_pk)
);

-- INDEX PERFORMA PENCARIAN CEPAT
CREATE INDEX IF NOT EXISTS idx_pelanggan_tenant_status ON pelanggan(tenant_id, status_layanan);
CREATE INDEX IF NOT EXISTS idx_pelanggan_nama ON pelanggan(nama_ktp);
CREATE INDEX IF NOT EXISTS idx_billing_status ON billing_pelanggan(tenant_id, status_bayar);
CREATE INDEX IF NOT EXISTS idx_cashflow_tanggal ON keuangan_cashflow(tenant_id, tanggal DESC);

-- DATA AWAL DEFAULT (TENANT PANDAWA)
INSERT INTO tenants (kode_isp, nama_isp, alamat, no_wa_cs)
VALUES ('PANDAWA', 'Pandawa Network Solution', 'Anyar, Serang, Banten', '6281200000000')
ON CONFLICT (kode_isp) DO NOTHING;