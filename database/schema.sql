-- ============================================================
-- SKEMA DATABASE BILLING NETWORK (BNP)
-- Hasil ekspor struktur database live.
-- Tanggal: 2026-12-17
-- Total tabel: 21
-- Urutan sudah disesuaikan agar foreign key valid.
-- ============================================================

-- ------------------------------------------------------------
-- Tabel: tenants
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tenants (
  id SERIAL NOT NULL,
  kode_isp VARCHAR(50) NOT NULL,
  nama_isp VARCHAR(150) NOT NULL,
  alamat TEXT,
  no_wa_cs VARCHAR(30),
  logo_url TEXT,
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT now(),
  nama_singkat VARCHAR(60),
  subjudul VARCHAR(80),
  slogan_login VARCHAR(160),
  PRIMARY KEY (id)
);
ALTER TABLE tenants ADD CONSTRAINT tenants_kode_isp_key UNIQUE (kode_isp);

-- ------------------------------------------------------------
-- Tabel: users
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id SERIAL NOT NULL,
  tenant_id INTEGER NOT NULL,
  kode_user VARCHAR(30) NOT NULL,
  username VARCHAR(60) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  nama_lengkap VARCHAR(120) NOT NULL,
  role VARCHAR(40) DEFAULT 'Teknisi'::character varying NOT NULL,
  permissions TEXT DEFAULT ''::text NOT NULL,
  status VARCHAR(20) DEFAULT 'Aktif'::character varying NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now(),
  PRIMARY KEY (id)
);
ALTER TABLE users ADD CONSTRAINT users_tenant_id_username_key UNIQUE (tenant_id, username);
ALTER TABLE users ADD CONSTRAINT users_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE;

-- ------------------------------------------------------------
-- Tabel: mikrotik_routers
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS mikrotik_routers (
  id SERIAL NOT NULL,
  tenant_id INTEGER,
  nama_router VARCHAR(100),
  host_url VARCHAR(255),
  api_user VARCHAR(100),
  api_pass VARCHAR(255),
  isolir_profile VARCHAR(100) DEFAULT 'PROFIL-ISOLIR'::character varying,
  is_primary BOOLEAN DEFAULT true,
  sync_enabled BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now(),
  PRIMARY KEY (id)
);
ALTER TABLE mikrotik_routers ADD CONSTRAINT mikrotik_routers_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE;

-- ------------------------------------------------------------
-- Tabel: paket_layanan
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS paket_layanan (
  id SERIAL NOT NULL,
  tenant_id INTEGER,
  kode_paket VARCHAR(30),
  nama_paket VARCHAR(100),
  kecepatan_mbps VARCHAR(50),
  harga_bulanan NUMERIC(12,2) DEFAULT 0,
  tipe_layanan VARCHAR(50) DEFAULT 'Broadband (Up To)'::character varying,
  status VARCHAR(20) DEFAULT 'Aktif'::character varying,
  keterangan TEXT DEFAULT '-'::text,
  created_at TIMESTAMPTZ DEFAULT now(),
  kecepatan VARCHAR(50),
  mikrotik_profile VARCHAR(100),
  rate_limit VARCHAR(100),
  harga NUMERIC(12,2) DEFAULT 0,
  deskripsi TEXT,
  PRIMARY KEY (id)
);
ALTER TABLE paket_layanan ADD CONSTRAINT paket_layanan_tenant_id_nama_paket_key UNIQUE (tenant_id, nama_paket);
ALTER TABLE paket_layanan ADD CONSTRAINT paket_layanan_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE;

-- ------------------------------------------------------------
-- Tabel: infrastruktur
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS infrastruktur (
  id SERIAL NOT NULL,
  tenant_id INTEGER,
  kode_infra VARCHAR(40),
  jenis VARCHAR(20),
  nama_perangkat VARCHAR(120),
  parent_id INTEGER,
  parent_uplink VARCHAR(120) DEFAULT 'CORE-BACKBONE'::character varying,
  splitter_passive VARCHAR(50) DEFAULT '-'::character varying,
  splitter_distribusi VARCHAR(50) DEFAULT '-'::character varying,
  kapasitas_port INTEGER DEFAULT 8,
  latitude double precision,
  longitude double precision,
  status VARCHAR(20) DEFAULT 'Aktif'::character varying,
  catatan TEXT DEFAULT '-'::text,
  created_at TIMESTAMPTZ DEFAULT now(),
  lokasi TEXT,
  koordinat VARCHAR(100),
  nama_infra VARCHAR(100),
  keterangan TEXT,
  olt_id INTEGER,
  pon_port INTEGER,
  PRIMARY KEY (id)
);
ALTER TABLE infrastruktur ADD CONSTRAINT infrastruktur_tenant_id_nama_perangkat_key UNIQUE (tenant_id, nama_perangkat);
ALTER TABLE infrastruktur ADD CONSTRAINT infrastruktur_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE;
ALTER TABLE infrastruktur ADD CONSTRAINT infrastruktur_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES infrastruktur(id) ON DELETE SET NULL;

-- ------------------------------------------------------------
-- Tabel: pelanggan
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS pelanggan (
  id SERIAL NOT NULL,
  tenant_id INTEGER,
  router_id INTEGER,
  id_psb VARCHAR(30),
  kriteria VARCHAR(30) DEFAULT 'Pelanggan'::character varying,
  id_secret VARCHAR(100),
  password_secret VARCHAR(100) DEFAULT 'pandawa2026'::character varying,
  nama_ktp VARCHAR(150),
  no_hp VARCHAR(30),
  alamat_jalan TEXT,
  deskripsi_alamat TEXT DEFAULT '-'::text,
  desa_kelurahan VARCHAR(100) DEFAULT '-'::character varying,
  kecamatan VARCHAR(100) DEFAULT '-'::character varying,
  latitude double precision,
  longitude double precision,
  id_paket INTEGER,
  nama_paket_snapshot VARCHAR(100),
  id_odp INTEGER,
  port_odp VARCHAR(25),
  tgl_pasang date,
  foto_rumah_url TEXT DEFAULT '-'::text,
  redaman_opm VARCHAR(30) DEFAULT '-'::character varying,
  sn_ont VARCHAR(80) DEFAULT '-'::character varying,
  biaya_psb NUMERIC(12,2) DEFAULT 0,
  status_layanan VARCHAR(20) DEFAULT 'Aktif'::character varying,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now(),
  status VARCHAR(30) DEFAULT 'Aktif'::character varying,
  diskon NUMERIC(12,2) DEFAULT 0,
  tgl_jatuh_tempo INTEGER DEFAULT 10,
  kode_pelanggan VARCHAR(50),
  alamat TEXT,
  koordinat VARCHAR(100),
  pppoe_user VARCHAR(100),
  pppoe_pass VARCHAR(100),
  paket_id INTEGER,
  odp_id INTEGER,
  PRIMARY KEY (id)
);
ALTER TABLE pelanggan ADD CONSTRAINT pelanggan_tenant_id_id_psb_key UNIQUE (tenant_id, id_psb);
ALTER TABLE pelanggan ADD CONSTRAINT pelanggan_tenant_id_id_secret_key UNIQUE (tenant_id, id_secret);
ALTER TABLE pelanggan ADD CONSTRAINT pelanggan_tenant_id_id_odp_port_odp_key UNIQUE (tenant_id, id_odp, port_odp);
ALTER TABLE pelanggan ADD CONSTRAINT pelanggan_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE;
ALTER TABLE pelanggan ADD CONSTRAINT pelanggan_router_id_fkey FOREIGN KEY (router_id) REFERENCES mikrotik_routers(id) ON DELETE SET NULL;
ALTER TABLE pelanggan ADD CONSTRAINT pelanggan_id_paket_fkey FOREIGN KEY (id_paket) REFERENCES paket_layanan(id) ON DELETE RESTRICT;
ALTER TABLE pelanggan ADD CONSTRAINT pelanggan_id_odp_fkey FOREIGN KEY (id_odp) REFERENCES infrastruktur(id) ON DELETE SET NULL;
CREATE INDEX idx_pelanggan_tenant_status ON public.pelanggan USING btree (tenant_id, status_layanan);
CREATE INDEX idx_pelanggan_nama ON public.pelanggan USING btree (nama_ktp);

-- ------------------------------------------------------------
-- Tabel: billing_pelanggan
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS billing_pelanggan (
  id SERIAL NOT NULL,
  tenant_id INTEGER,
  pelanggan_id INTEGER,
  tipe_billing VARCHAR(30) DEFAULT 'Anniversary Billing'::character varying,
  tgl_fixed INTEGER,
  tgl_anniversary date,
  nominal_tagihan NUMERIC(12,2) DEFAULT 0,
  status_bayar VARCHAR(25) DEFAULT 'Belum Bayar'::character varying,
  terakhir_lunas TIMESTAMPTZ,
  updated_at TIMESTAMPTZ DEFAULT now(),
  no_invoice VARCHAR(50),
  nominal NUMERIC(12,2) DEFAULT 0,
  diskon NUMERIC(12,2) DEFAULT 0,
  total_tagihan NUMERIC(12,2) DEFAULT 0,
  metode_bayar VARCHAR(50),
  admin_penerima VARCHAR(100),
  keterangan TEXT,
  periode VARCHAR(20),
  jatuh_tempo date,
  tgl_bayar TIMESTAMP,
  updated_at_ms VARCHAR(30) DEFAULT ''::character varying,
  last_trx_id VARCHAR(50) DEFAULT ''::character varying,
  jatuh_tempo_confirmed BOOLEAN DEFAULT true,
  PRIMARY KEY (id)
);
ALTER TABLE billing_pelanggan ADD CONSTRAINT billing_pelanggan_pelanggan_id_key UNIQUE (pelanggan_id);
ALTER TABLE billing_pelanggan ADD CONSTRAINT billing_pelanggan_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE;
ALTER TABLE billing_pelanggan ADD CONSTRAINT billing_pelanggan_pelanggan_id_fkey FOREIGN KEY (pelanggan_id) REFERENCES pelanggan(id) ON DELETE CASCADE;
CREATE INDEX idx_billing_status ON public.billing_pelanggan USING btree (tenant_id, status_bayar);

-- ------------------------------------------------------------
-- Tabel: keuangan_cashflow
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS keuangan_cashflow (
  id SERIAL NOT NULL,
  tenant_id INTEGER,
  id_trx VARCHAR(30),
  tanggal date DEFAULT CURRENT_DATE,
  jenis VARCHAR(20),
  kategori VARCHAR(100),
  deskripsi TEXT,
  nominal NUMERIC(14,2) DEFAULT 0,
  metode_bayar VARCHAR(50) DEFAULT 'Tunai'::character varying,
  no_referensi VARCHAR(80) DEFAULT '-'::character varying,
  pic_admin VARCHAR(100) DEFAULT '-'::character varying,
  created_at TIMESTAMPTZ DEFAULT now(),
  kode_trx VARCHAR(50),
  metode VARCHAR(50) DEFAULT 'Cash'::character varying,
  dicatat_oleh VARCHAR(100),
  keterangan TEXT,
  referensi VARCHAR(100) DEFAULT ''::character varying,
  sumber VARCHAR(30) DEFAULT 'MANUAL'::character varying,
  jumlah_trx INTEGER DEFAULT 1,
  PRIMARY KEY (id)
);
ALTER TABLE keuangan_cashflow ADD CONSTRAINT keuangan_cashflow_tenant_id_id_trx_key UNIQUE (tenant_id, id_trx);
ALTER TABLE keuangan_cashflow ADD CONSTRAINT keuangan_cashflow_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE;
CREATE INDEX idx_cashflow_tanggal ON public.keuangan_cashflow USING btree (tenant_id, tanggal DESC);
CREATE INDEX idx_keu_cf_tenant_tgl ON public.keuangan_cashflow USING btree (tenant_id, tanggal DESC);
CREATE INDEX idx_keu_cf_kode ON public.keuangan_cashflow USING btree (tenant_id, kode_trx);

-- ------------------------------------------------------------
-- Tabel: keuangan_piutang
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS keuangan_piutang (
  id SERIAL NOT NULL,
  tenant_id INTEGER,
  id_pk VARCHAR(30),
  tipe_pihak VARCHAR(40),
  nama_pihak VARCHAR(150),
  no_hp VARCHAR(30) DEFAULT '-'::character varying,
  keterangan_transaksi TEXT,
  total_nominal NUMERIC(14,2) DEFAULT 0,
  sudah_dibayar NUMERIC(14,2) DEFAULT 0,
  sisa_tagihan NUMERIC(14,2) DEFAULT 0,
  tgl_transaksi date DEFAULT CURRENT_DATE,
  jatuh_tempo date,
  status VARCHAR(25) DEFAULT 'Belum Lunas'::character varying,
  created_at TIMESTAMPTZ DEFAULT now(),
  kode_piutang VARCHAR(50),
  jenis VARCHAR(30),
  nominal NUMERIC(12,2) DEFAULT 0,
  terbayar NUMERIC(12,2) DEFAULT 0,
  keterangan TEXT,
  PRIMARY KEY (id)
);
ALTER TABLE keuangan_piutang ADD CONSTRAINT keuangan_piutang_tenant_id_id_pk_key UNIQUE (tenant_id, id_pk);
ALTER TABLE keuangan_piutang ADD CONSTRAINT keuangan_piutang_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE;
CREATE INDEX idx_keu_pk_tenant ON public.keuangan_piutang USING btree (tenant_id, id DESC);

-- ------------------------------------------------------------
-- Tabel: audit_logs
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_logs (
  id SERIAL NOT NULL,
  tenant_id INTEGER DEFAULT 1 NOT NULL,
  user_id INTEGER,
  username VARCHAR(100) DEFAULT 'System'::character varying,
  nama_lengkap VARCHAR(150) DEFAULT 'System'::character varying,
  role VARCHAR(50) DEFAULT '-'::character varying,
  modul VARCHAR(80) NOT NULL,
  aksi VARCHAR(100) NOT NULL,
  detail TEXT DEFAULT ''::text,
  method VARCHAR(10) DEFAULT ''::character varying,
  endpoint VARCHAR(200) DEFAULT ''::character varying,
  ip_address VARCHAR(64) DEFAULT ''::character varying,
  created_at TIMESTAMP DEFAULT now(),
  PRIMARY KEY (id)
);
CREATE INDEX idx_audit_logs_tenant_created ON public.audit_logs USING btree (tenant_id, created_at DESC);

-- ------------------------------------------------------------
-- Tabel: wa_templates
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS wa_templates (
  id SERIAL NOT NULL,
  kode_template VARCHAR(30) NOT NULL,
  kategori VARCHAR(60) DEFAULT 'Layanan'::character varying NOT NULL,
  judul VARCHAR(200) NOT NULL,
  isi_pesan TEXT NOT NULL,
  updated_at TIMESTAMP DEFAULT now(),
  PRIMARY KEY (id)
);
ALTER TABLE wa_templates ADD CONSTRAINT wa_templates_kode_template_key UNIQUE (kode_template);

-- ------------------------------------------------------------
-- Tabel: wa_settings
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS wa_settings (
  id INTEGER DEFAULT 1 NOT NULL,
  provider VARCHAR(30) DEFAULT 'LINKED_DEVICE'::character varying NOT NULL,
  api_url VARCHAR(255) DEFAULT ''::character varying,
  api_token VARCHAR(255) DEFAULT ''::character varying,
  delay_min INTEGER DEFAULT 8 NOT NULL,
  delay_max INTEGER DEFAULT 15 NOT NULL,
  updated_at TIMESTAMP DEFAULT now(),
  PRIMARY KEY (id)
);

-- ------------------------------------------------------------
-- Tabel: wa_queue
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS wa_queue (
  id SERIAL NOT NULL,
  pelanggan_id INTEGER,
  nama_penerima VARCHAR(150) DEFAULT ''::character varying,
  no_hp VARCHAR(40) NOT NULL,
  pesan TEXT NOT NULL,
  status VARCHAR(20) DEFAULT 'PENDING'::character varying NOT NULL,
  provider_used VARCHAR(30) DEFAULT ''::character varying,
  error_msg TEXT DEFAULT ''::text,
  created_at TIMESTAMP DEFAULT now(),
  sent_at TIMESTAMP,
  PRIMARY KEY (id)
);

-- ------------------------------------------------------------
-- Tabel: hotspot_profiles
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS hotspot_profiles (
  id SERIAL NOT NULL,
  tenant_id INTEGER DEFAULT 1 NOT NULL,
  nama_profil VARCHAR(60) NOT NULL,
  nama_tampil VARCHAR(100) NOT NULL,
  durasi_menit INTEGER DEFAULT 180 NOT NULL,
  rate_limit VARCHAR(50) DEFAULT '2M/3M'::character varying NOT NULL,
  shared_users INTEGER DEFAULT 1 NOT NULL,
  harga_jual NUMERIC(12,2) DEFAULT 0 NOT NULL,
  komisi_mitra NUMERIC(12,2) DEFAULT 0 NOT NULL,
  anti_tethering BOOLEAN DEFAULT true NOT NULL,
  mikrotik_synced BOOLEAN DEFAULT false NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id)
);
ALTER TABLE hotspot_profiles ADD CONSTRAINT hotspot_profiles_tenant_id_nama_profil_key UNIQUE (tenant_id, nama_profil);

-- ------------------------------------------------------------
-- Tabel: hotspot_vouchers
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS hotspot_vouchers (
  id SERIAL NOT NULL,
  tenant_id INTEGER DEFAULT 1 NOT NULL,
  batch_kode VARCHAR(40) NOT NULL,
  username VARCHAR(40) NOT NULL,
  password VARCHAR(40) NOT NULL,
  profile_id INTEGER NOT NULL,
  nama_profil VARCHAR(60) NOT NULL,
  durasi_menit INTEGER NOT NULL,
  harga_jual NUMERIC(12,2) DEFAULT 0 NOT NULL,
  komisi_mitra NUMERIC(12,2) DEFAULT 0 NOT NULL,
  mitra_agen VARCHAR(100) DEFAULT 'Eceran / Langsung'::character varying,
  status VARCHAR(20) DEFAULT 'READY'::character varying NOT NULL,
  first_login_at TIMESTAMP,
  expired_at TIMESTAMP,
  mac_address VARCHAR(32),
  ip_address VARCHAR(45),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id)
);
ALTER TABLE hotspot_vouchers ADD CONSTRAINT hotspot_vouchers_username_key UNIQUE (username);
CREATE INDEX idx_hs_batch ON public.hotspot_vouchers USING btree (batch_kode);
CREATE INDEX idx_hs_status ON public.hotspot_vouchers USING btree (status);

-- ------------------------------------------------------------
-- Tabel: hotspot_cashflow
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS hotspot_cashflow (
  id SERIAL NOT NULL,
  tenant_id INTEGER DEFAULT 1 NOT NULL,
  kode_trx VARCHAR(40) NOT NULL,
  tanggal date NOT NULL,
  jenis VARCHAR(20) NOT NULL,
  kategori VARCHAR(100) NOT NULL,
  nominal NUMERIC(12,2) NOT NULL,
  metode_bayar VARCHAR(50) DEFAULT 'Tunai / Kas'::character varying,
  mitra_agen VARCHAR(100) DEFAULT '-'::character varying,
  batch_referensi VARCHAR(50) DEFAULT '-'::character varying,
  keterangan TEXT,
  pic_admin VARCHAR(80) DEFAULT 'Admin'::character varying,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id)
);

-- ------------------------------------------------------------
-- Tabel: hotspot_settings
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS hotspot_settings (
  tenant_id INTEGER DEFAULT 1 NOT NULL,
  auth_mode VARCHAR(20) DEFAULT 'API'::character varying NOT NULL,
  radius_server_ip VARCHAR(64) DEFAULT ''::character varying,
  radius_secret VARCHAR(128) DEFAULT ''::character varying,
  radius_auth_port INTEGER DEFAULT 1812,
  radius_acct_port INTEGER DEFAULT 1813,
  hotspot_interface VARCHAR(64) DEFAULT 'bridge-hotspot'::character varying,
  hotspot_dns_name VARCHAR(100) DEFAULT 'pandawa.net'::character varying,
  anti_tethering_ttl BOOLEAN DEFAULT true NOT NULL,
  portal_brand_name VARCHAR(100) DEFAULT 'PANDAWA HOTSPOT'::character varying,
  portal_tagline VARCHAR(180) DEFAULT 'Internet Cepat & Stabil Tanpa Kuota'::character varying,
  portal_wa_admin VARCHAR(30) DEFAULT '6281234567890'::character varying,
  portal_running_text TEXT,
  portal_theme_preset VARCHAR(40) DEFAULT 'dark-neon'::character varying,
  portal_primary_color VARCHAR(20) DEFAULT '#2563eb'::character varying,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (tenant_id)
);

-- ------------------------------------------------------------
-- Tabel: olts
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS olts (
  id SERIAL NOT NULL,
  tenant_id INTEGER NOT NULL,
  kode_olt VARCHAR(40) NOT NULL,
  nama_olt VARCHAR(120) NOT NULL,
  vendor VARCHAR(50) DEFAULT 'VSOL'::character varying,
  model VARCHAR(80) DEFAULT 'GPON 8-PON'::character varying,
  jumlah_pon INTEGER DEFAULT 8,
  ip_address VARCHAR(80) NOT NULL,
  protokol VARCHAR(20) DEFAULT 'Telnet'::character varying,
  port_koneksi INTEGER DEFAULT 23,
  username VARCHAR(80) DEFAULT 'admin'::character varying,
  password_enc VARCHAR(180) DEFAULT ''::character varying,
  uplink_mikrotik VARCHAR(80) DEFAULT ''::character varying,
  status_koneksi VARCHAR(30) DEFAULT 'Belum Dicek'::character varying,
  last_checked TIMESTAMP,
  catatan TEXT DEFAULT ''::text,
  created_at TIMESTAMP DEFAULT now(),
  updated_at TIMESTAMP DEFAULT now(),
  PRIMARY KEY (id)
);

-- ------------------------------------------------------------
-- Tabel: olt_onus
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS olt_onus (
  id SERIAL NOT NULL,
  tenant_id INTEGER NOT NULL,
  olt_id INTEGER NOT NULL,
  pon_port INTEGER DEFAULT 1 NOT NULL,
  onu_id INTEGER DEFAULT 1 NOT NULL,
  sn_ont VARCHAR(80) DEFAULT ''::character varying,
  nama_onu VARCHAR(120) DEFAULT ''::character varying,
  status_onu VARCHAR(30) DEFAULT 'Online'::character varying,
  rx_power NUMERIC(6,2),
  tx_power NUMERIC(6,2),
  suhu_ont NUMERIC(5,2),
  jarak_meter INTEGER,
  pelanggan_id INTEGER,
  last_sync TIMESTAMP DEFAULT now(),
  created_at TIMESTAMP DEFAULT now(),
  updated_at TIMESTAMP DEFAULT now(),
  PRIMARY KEY (id)
);
ALTER TABLE olt_onus ADD CONSTRAINT olt_onus_olt_id_pon_port_onu_id_key UNIQUE (olt_id, pon_port, onu_id);
ALTER TABLE olt_onus ADD CONSTRAINT olt_onus_olt_id_fkey FOREIGN KEY (olt_id) REFERENCES olts(id) ON DELETE CASCADE;

-- ------------------------------------------------------------
-- Tabel: tiket_psb
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tiket_psb (
  id SERIAL NOT NULL,
  tenant_id INTEGER DEFAULT 1 NOT NULL,
  kode_tiket VARCHAR(40) NOT NULL,
  token VARCHAR(64) NOT NULL,
  nama_calon VARCHAR(150) DEFAULT ''::character varying,
  no_hp VARCHAR(40) DEFAULT ''::character varying,
  alamat TEXT DEFAULT ''::text,
  patokan TEXT DEFAULT ''::text,
  desa_kelurahan VARCHAR(100) DEFAULT ''::character varying,
  kecamatan VARCHAR(100) DEFAULT ''::character varying,
  koordinat VARCHAR(100) DEFAULT ''::character varying,
  paket_id INTEGER,
  req_ssid VARCHAR(100) DEFAULT ''::character varying,
  req_pass_wifi VARCHAR(100) DEFAULT ''::character varying,
  odp_id INTEGER,
  router_id INTEGER,
  catatan_admin TEXT DEFAULT ''::text,
  status VARCHAR(40) DEFAULT 'Menunggu Klien'::character varying NOT NULL,
  pelanggan_id INTEGER,
  submitted_at TIMESTAMP,
  created_at TIMESTAMP DEFAULT now(),
  updated_at TIMESTAMP DEFAULT now(),
  PRIMARY KEY (id)
);
ALTER TABLE tiket_psb ADD CONSTRAINT tiket_psb_token_key UNIQUE (token);

-- ------------------------------------------------------------
-- Tabel: tiket_gangguan
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tiket_gangguan (
  id SERIAL NOT NULL,
  tenant_id INTEGER DEFAULT 1 NOT NULL,
  kode_tiket VARCHAR(40) NOT NULL,
  pelanggan_id INTEGER,
  nama_pelanggan VARCHAR(150) DEFAULT ''::character varying,
  no_hp VARCHAR(40) DEFAULT ''::character varying,
  pppoe_user VARCHAR(100) DEFAULT ''::character varying,
  nama_odp VARCHAR(100) DEFAULT ''::character varying,
  port_odp VARCHAR(20) DEFAULT ''::character varying,
  alamat TEXT DEFAULT ''::text,
  koordinat VARCHAR(100) DEFAULT ''::character varying,
  kategori VARCHAR(80) DEFAULT 'Kabel Putus / LOS'::character varying,
  prioritas VARCHAR(30) DEFAULT 'Normal'::character varying,
  keluhan TEXT DEFAULT ''::text,
  tindakan TEXT DEFAULT ''::text,
  teknisi VARCHAR(100) DEFAULT ''::character varying,
  status VARCHAR(30) DEFAULT 'Open'::character varying NOT NULL,
  resolved_at TIMESTAMP,
  created_at TIMESTAMP DEFAULT now(),
  updated_at TIMESTAMP DEFAULT now(),
  PRIMARY KEY (id)
);

