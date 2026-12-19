// File: src/routes/tiket.routes.js
const express = require('express');
const crypto = require('crypto');
const db = require('../config/db');
const { requireAuth, requireRole } = require('../middlewares/auth');
const { requirePermission } = require('../middlewares/permission');
const { pesanAman } = require('../middlewares/pesanError');
const { buatPembatasLaju } = require('../middlewares/rateLimit');
const { pesanKonflik } = require('../services/versi.service');
const { jagaGanda } = require('../middlewares/jagaGanda');

const router = express.Router();

// Pembatas laju untuk endpoint publik agar tidak dibanjiri request.
// GET dibatasi lebih longgar karena klien mungkin membuka ulang halaman;
// POST (kirim formulir) dibatasi ketat untuk mencegah spam pendaftaran.
const batasPublikGet = buatPembatasLaju({
  maks: 30,
  jendelaMs: 5 * 60 * 1000,
  pesan: 'Terlalu banyak permintaan. Mohon tunggu beberapa menit lalu coba lagi.',
  kunci: (req) => String(req.params.token || ''),
});

const batasPublikPost = buatPembatasLaju({
  maks: 5,
  jendelaMs: 15 * 60 * 1000,
  pesan: 'Terlalu banyak percobaan pengiriman formulir. Mohon tunggu 15 menit.',
  kunci: (req) => String(req.params.token || ''),
});

const DRAFT_PSB_TTL_DAYS = 7;

function toCapitalizedCase(str) {
  return String(str || '').replace(/\b([a-zA-ZÀ-ÿ])([a-zA-ZÀ-ÿ]*)/g, (_, first, rest) => {
    return first.toUpperCase() + rest.toLowerCase();
  });
}

// Hapus otomatis link mentah ('Menunggu Klien') yang tidak diisi lebih dari 7 hari
async function cleanupExpiredPsbDrafts(tenantId = null) {
  try {
    if (tenantId !== null) {
      const del = await db.query(
        `DELETE FROM tiket_psb
         WHERE tenant_id = $1
           AND status = 'Menunggu Klien'
           AND created_at < NOW() - ($2 * INTERVAL '1 day')`,
        [tenantId, DRAFT_PSB_TTL_DAYS]
      );
      return del.rowCount || 0;
    }

    const delAll = await db.query(
      `DELETE FROM tiket_psb
       WHERE status = 'Menunggu Klien'
         AND created_at < NOW() - ($1 * INTERVAL '1 day')`,
      [DRAFT_PSB_TTL_DAYS]
    );
    if ((delAll.rowCount || 0) > 0) {
      console.log(`[Tiket PSB] Pembersihan otomatis: ${delAll.rowCount} link draft kedaluwarsa (> ${DRAFT_PSB_TTL_DAYS} hari) dihapus.`);
    }
    return delAll.rowCount || 0;
  } catch (err) {
    console.error('[Tiket PSB Cleanup Error]:', err.message);
    return 0;
  }
}

// Auto-create tabel tiket_psb & tiket_gangguan saat server startup
async function ensureTiketTables() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS tiket_psb (
      id SERIAL PRIMARY KEY,
      tenant_id INTEGER NOT NULL DEFAULT 1,
      kode_tiket VARCHAR(40) NOT NULL,
      token VARCHAR(64) UNIQUE NOT NULL,
      nama_calon VARCHAR(150) DEFAULT '',
      no_hp VARCHAR(40) DEFAULT '',
      alamat TEXT DEFAULT '',
      patokan TEXT DEFAULT '',
      desa_kelurahan VARCHAR(100) DEFAULT '',
      kecamatan VARCHAR(100) DEFAULT '',
      koordinat VARCHAR(100) DEFAULT '',
      paket_id INTEGER NULL,
      req_ssid VARCHAR(100) DEFAULT '',
      req_pass_wifi VARCHAR(100) DEFAULT '',
      odp_id INTEGER NULL,
      router_id INTEGER NULL,
      catatan_admin TEXT DEFAULT '',
      status VARCHAR(40) NOT NULL DEFAULT 'Menunggu Klien',
      pelanggan_id INTEGER NULL,
      submitted_at TIMESTAMP NULL,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    );
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS tiket_gangguan (
      id SERIAL PRIMARY KEY,
      tenant_id INTEGER NOT NULL DEFAULT 1,
      kode_tiket VARCHAR(40) NOT NULL,
      pelanggan_id INTEGER NULL,
      nama_pelanggan VARCHAR(150) DEFAULT '',
      no_hp VARCHAR(40) DEFAULT '',
      pppoe_user VARCHAR(100) DEFAULT '',
      nama_odp VARCHAR(100) DEFAULT '',
      port_odp VARCHAR(20) DEFAULT '',
      alamat TEXT DEFAULT '',
      koordinat VARCHAR(100) DEFAULT '',
      kategori VARCHAR(80) DEFAULT 'Kabel Putus / LOS',
      prioritas VARCHAR(30) DEFAULT 'Normal',
      keluhan TEXT DEFAULT '',
      tindakan TEXT DEFAULT '',
      teknisi VARCHAR(100) DEFAULT '',
      status VARCHAR(30) NOT NULL DEFAULT 'Open',
      resolved_at TIMESTAMP NULL,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    );
  `);

  // Kolom pendukung SLA & riwayat progres tiket
  await db.query(`
    ALTER TABLE tiket_gangguan
      ADD COLUMN IF NOT EXISTS teknisi_id INTEGER NULL,
      ADD COLUMN IF NOT EXISTS target_respon_menit INTEGER NULL,
      ADD COLUMN IF NOT EXISTS target_selesai_menit INTEGER NULL,
      ADD COLUMN IF NOT EXISTS diambil_pada TIMESTAMPTZ NULL,
      ADD COLUMN IF NOT EXISTS menit_penyelesaian INTEGER NULL,
      ADD COLUMN IF NOT EXISTS sla_status VARCHAR(30) DEFAULT 'Berjalan'
  `);

  // Riwayat progres tiket: siapa mengubah apa dan kapan
  await db.query(`
    CREATE TABLE IF NOT EXISTS tiket_riwayat (
      id SERIAL PRIMARY KEY,
      tenant_id INTEGER NOT NULL DEFAULT 1,
      tiket_id INTEGER NOT NULL,
      status_lama VARCHAR(30) DEFAULT '',
      status_baru VARCHAR(30) DEFAULT '',
      teknisi_lama VARCHAR(100) DEFAULT '',
      teknisi_baru VARCHAR(100) DEFAULT '',
      catatan TEXT DEFAULT '',
      diubah_oleh VARCHAR(150) DEFAULT '',
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
  `);
  await db.query(`
    CREATE INDEX IF NOT EXISTS idx_tiket_riwayat_tiket
      ON tiket_riwayat (tenant_id, tiket_id, created_at DESC)
  `).catch(() => {});

  // Bersihkan draft kedaluwarsa saat startup & jadwalkan pembersihan berkala tiap 6 jam
  await cleanupExpiredPsbDrafts();
  const cleanupTimer = setInterval(() => {
    cleanupExpiredPsbDrafts();
  }, 6 * 60 * 60 * 1000);
  if (typeof cleanupTimer.unref === 'function') cleanupTimer.unref();
}

// =========================================================================
// A. ENDPOINT PUBLIK (TANPA LOGIN - UNTUK FORM MANDIRI CALON KLIEN)
// =========================================================================

// GET /api/tiket/public/psb/:token - Validasi token & muat pilihan paket
router.get('/public/psb/:token', batasPublikGet, async (req, res) => {
  try {
    const token = String(req.params.token || '').trim();
    if (!token) return res.status(400).json({ ok: false, error: 'Token tidak valid.' });

    const tRes = await db.query(
      `SELECT *,
        (status = 'Menunggu Klien' AND created_at < NOW() - ($2 * INTERVAL '1 day')) AS is_expired
       FROM tiket_psb WHERE token = $1 LIMIT 1`,
      [token, DRAFT_PSB_TTL_DAYS]
    );
    if (tRes.rows.length === 0) {
      return res.status(404).json({ ok: false, error: 'Link pendaftaran tidak ditemukan atau sudah kedaluwarsa.' });
    }
    const tiket = tRes.rows[0];

    if (tiket.is_expired) {
      await db.query('DELETE FROM tiket_psb WHERE id = $1', [tiket.id]);
      return res.status(410).json({
        ok: false,
        error: `Link pendaftaran ini sudah kedaluwarsa (melebihi ${DRAFT_PSB_TTL_DAYS} hari). Silakan minta link baru ke admin Pandawa Network.`,
      });
    }

    const pktRes = await db.query(
      'SELECT id, nama_paket, kecepatan, harga, keterangan FROM paket_layanan WHERE tenant_id = $1 ORDER BY harga ASC, id ASC',
      [tiket.tenant_id]
    );

    res.json({
      ok: true,
      already_submitted: tiket.status !== 'Menunggu Klien',
      tiket: {
        kode_tiket: tiket.kode_tiket,
        nama_calon: tiket.nama_calon || '',
        no_hp: tiket.no_hp || '',
        alamat: tiket.alamat || '',
        patokan: tiket.patokan || '',
        desa_kelurahan: tiket.desa_kelurahan || '',
        kecamatan: tiket.kecamatan || '',
        koordinat: tiket.koordinat || '',
        paket_id: tiket.paket_id,
        req_ssid: tiket.req_ssid || '',
        req_pass_wifi: tiket.req_pass_wifi || '',
        status: tiket.status,
      },
      paket_list: pktRes.rows,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// POST /api/tiket/public/psb/:token - Klien mengirim formulir pemasangan baru
router.post('/public/psb/:token', batasPublikPost, async (req, res) => {
  try {
    const token = String(req.params.token || '').trim();
    const tRes = await db.query(
      `SELECT *,
        (status = 'Menunggu Klien' AND created_at < NOW() - ($2 * INTERVAL '1 day')) AS is_expired
       FROM tiket_psb WHERE token = $1 LIMIT 1`,
      [token, DRAFT_PSB_TTL_DAYS]
    );
    if (tRes.rows.length === 0) {
      return res.status(404).json({ ok: false, error: 'Link pendaftaran tidak valid atau sudah kedaluwarsa.' });
    }
    const tiket = tRes.rows[0];

    if (tiket.is_expired) {
      await db.query('DELETE FROM tiket_psb WHERE id = $1', [tiket.id]);
      return res.status(410).json({
        ok: false,
        error: `Link pendaftaran sudah kedaluwarsa (melebihi ${DRAFT_PSB_TTL_DAYS} hari). Silakan minta link baru ke admin.`,
      });
    }

    if (tiket.status !== 'Menunggu Klien') {
      return res.status(400).json({ ok: false, error: 'Formulir ini sudah pernah dikirim sebelumnya.' });
    }

    const nama_calon = toCapitalizedCase(String(req.body.nama_calon || '').trim());
    const no_hp = String(req.body.no_hp || '').trim();
    const alamat = toCapitalizedCase(String(req.body.alamat || '').trim());
    const patokan = toCapitalizedCase(String(req.body.patokan || '').trim());
    const desa_kelurahan = toCapitalizedCase(String(req.body.desa_kelurahan || '').trim());
    const kecamatan = toCapitalizedCase(String(req.body.kecamatan || '').trim());
    const koordinat = String(req.body.koordinat || '').trim();
    const paket_id = req.body.paket_id ? Number(req.body.paket_id) : tiket.paket_id;
    const req_ssid = String(req.body.req_ssid || '').trim();
    const req_pass_wifi = String(req.body.req_pass_wifi || '').trim();

    if (!nama_calon || !no_hp || !alamat) {
      return res.status(400).json({ ok: false, error: 'Nama Lengkap, Nomor WhatsApp, dan Alamat wajib diisi.' });
    }

    // Tetapkan kode_tiket urut berdasarkan tiket yang benar-benar disubmit klien
    const submittedCountRes = await db.query(
      "SELECT COUNT(*)::int AS total FROM tiket_psb WHERE tenant_id = $1 AND status <> 'Menunggu Klien'",
      [tiket.tenant_id]
    );
    const kode_tiket = 'TPSB-' + String(submittedCountRes.rows[0].total + 1).padStart(4, '0');

    const upd = await db.query(
      `UPDATE tiket_psb SET
        kode_tiket = $1,
        nama_calon = $2, no_hp = $3, alamat = $4, patokan = $5,
        desa_kelurahan = $6, kecamatan = $7, koordinat = $8,
        paket_id = $9, req_ssid = $10, req_pass_wifi = $11,
        status = 'Menunggu Verifikasi', submitted_at = NOW(), updated_at = NOW()
       WHERE id = $12 RETURNING *`,
      [
        kode_tiket,
        nama_calon,
        no_hp,
        alamat,
        patokan,
        desa_kelurahan,
        kecamatan,
        koordinat,
        paket_id,
        req_ssid,
        req_pass_wifi,
        tiket.id,
      ]
    );

    res.json({
      ok: true,
      message: 'Pendaftaran berhasil dikirim! Tim Pandawa Network akan segera menghubungi Anda.',
      data: upd.rows[0],
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// =========================================================================
// B. ENDPOINT ADMIN (WAJIB LOGIN)
// =========================================================================
router.use(requireAuth);
router.use(requirePermission('sec-ticketing'));

// Daftar akun aktif untuk penugasan teknisi tiket
router.get('/teknisi', async (req, res) => {
  try {
    const result = await db.query(
      `SELECT id, username, nama_lengkap, role
         FROM users
        WHERE tenant_id = $1 AND status = 'Aktif'
        ORDER BY CASE role WHEN 'Teknisi' THEN 0 WHEN 'Admin Billing' THEN 1 ELSE 2 END,
                 nama_lengkap ASC`,
      [req.user.tenant_id]
    );
    res.json({ ok: true, data: result.rows });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// --- 1. TIKET PSB (Hanya tampilkan yang sudah diisi & dikirim klien) ---
router.get('/psb', async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    await cleanupExpiredPsbDrafts(tenantId);

    const result = await db.query(
      `SELECT tp.*,
        pk.nama_paket, pk.kecepatan, pk.harga AS harga_paket,
        inf.nama_perangkat AS nama_odp,
        mr.nama_router
       FROM tiket_psb tp
       LEFT JOIN paket_layanan pk ON pk.id = tp.paket_id
       LEFT JOIN infrastruktur inf ON inf.id = tp.odp_id
       LEFT JOIN mikrotik_routers mr ON mr.id = tp.router_id
       WHERE tp.tenant_id = $1 AND tp.status <> 'Menunggu Klien'
       ORDER BY COALESCE(tp.submitted_at, tp.id::text::timestamp) DESC, tp.id DESC`,
      [tenantId]
    );
    res.json({ ok: true, data: result.rows });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// Generate link pendaftaran PSB baru (Belum masuk daftar sampai klien submit)
router.post('/psb', requireRole('Super Admin', 'Admin Billing', 'Teknisi'), async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    await cleanupExpiredPsbDrafts(tenantId);

    const countRes = await db.query('SELECT COALESCE(MAX(id), 0)::int AS max_id FROM tiket_psb WHERE tenant_id = $1', [tenantId]);
    const nextNum = countRes.rows[0].max_id + 1;
    const kode_tiket = 'DRAFT-' + String(nextNum).padStart(4, '0');
    const token = crypto.randomBytes(12).toString('hex');

    const nama_calon = toCapitalizedCase(String(req.body.nama_calon || '').trim());
    const no_hp = String(req.body.no_hp || '').trim();
    const paket_id = req.body.paket_id ? Number(req.body.paket_id) : null;
    const catatan_admin = toCapitalizedCase(String(req.body.catatan_admin || '').trim());

    const ins = await db.query(
      `INSERT INTO tiket_psb (tenant_id, kode_tiket, token, nama_calon, no_hp, paket_id, catatan_admin, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'Menunggu Klien') RETURNING *`,
      [tenantId, kode_tiket, token, nama_calon, no_hp, paket_id, catatan_admin]
    );

    res.json({
      ok: true,
      message: `Link pendaftaran PSB berhasil dibuat (berlaku ${DRAFT_PSB_TTL_DAYS} hari).`,
      data: ins.rows[0],
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// Update / Lengkapi data teknis tiket PSB oleh Admin sebelum diteruskan ke modul PSB
router.put('/psb/:id', requireRole('Super Admin', 'Admin Billing', 'Teknisi'), async (req, res) => {
  try {
    const id = Number(req.params.id);
    const tenantId = req.user.tenant_id;
    const expectedVersi = Number(req.body.expected_versi);
    if (!Number.isInteger(expectedVersi) || expectedVersi <= 0) {
      return res.status(400).json({
        ok: false,
        conflict: true,
        error: 'Versi data tidak valid. Muat ulang halaman lalu coba lagi.',
      });
    }
    const oldRes = await db.query('SELECT * FROM tiket_psb WHERE id = $1 AND tenant_id = $2', [id, tenantId]);
    if (oldRes.rows.length === 0) return res.status(404).json({ ok: false, error: 'Tiket PSB tidak ditemukan.' });
    const old = oldRes.rows[0];

    const nama_calon =
      req.body.nama_calon !== undefined ? toCapitalizedCase(String(req.body.nama_calon).trim()) : old.nama_calon;
    const no_hp = req.body.no_hp !== undefined ? String(req.body.no_hp).trim() : old.no_hp;
    const alamat =
      req.body.alamat !== undefined ? toCapitalizedCase(String(req.body.alamat).trim()) : old.alamat;
    const patokan =
      req.body.patokan !== undefined ? toCapitalizedCase(String(req.body.patokan).trim()) : old.patokan;
    const desa_kelurahan =
      req.body.desa_kelurahan !== undefined
        ? toCapitalizedCase(String(req.body.desa_kelurahan).trim())
        : old.desa_kelurahan;
    const kecamatan =
      req.body.kecamatan !== undefined ? toCapitalizedCase(String(req.body.kecamatan).trim()) : old.kecamatan;
    const koordinat = req.body.koordinat !== undefined ? String(req.body.koordinat).trim() : old.koordinat;
    const paket_id =
      req.body.paket_id !== undefined ? (req.body.paket_id ? Number(req.body.paket_id) : null) : old.paket_id;
    const odp_id = req.body.odp_id !== undefined ? (req.body.odp_id ? Number(req.body.odp_id) : null) : old.odp_id;
    const router_id =
      req.body.router_id !== undefined ? (req.body.router_id ? Number(req.body.router_id) : null) : old.router_id;
    const req_ssid = req.body.req_ssid !== undefined ? String(req.body.req_ssid).trim() : old.req_ssid;
    const req_pass_wifi =
      req.body.req_pass_wifi !== undefined ? String(req.body.req_pass_wifi).trim() : old.req_pass_wifi;
    const catatan_admin =
      req.body.catatan_admin !== undefined
        ? toCapitalizedCase(String(req.body.catatan_admin).trim())
        : old.catatan_admin;
    const status = req.body.status !== undefined ? String(req.body.status).trim() : old.status;
    const pelanggan_id = req.body.pelanggan_id !== undefined ? req.body.pelanggan_id : old.pelanggan_id;

    const upd = await db.query(
      `UPDATE tiket_psb SET
        nama_calon = $1, no_hp = $2, alamat = $3, patokan = $4,
        desa_kelurahan = $5, kecamatan = $6, koordinat = $7,
        paket_id = $8, odp_id = $9, router_id = $10,
        req_ssid = $11, req_pass_wifi = $12, catatan_admin = $13,
        status = $14, pelanggan_id = $15, updated_at = NOW()
       WHERE id = $16 AND tenant_id = $17 AND versi = $18 RETURNING *`,
      [
        nama_calon,
        no_hp,
        alamat,
        patokan,
        desa_kelurahan,
        kecamatan,
        koordinat,
        paket_id,
        odp_id,
        router_id,
        req_ssid,
        req_pass_wifi,
        catatan_admin,
        status,
        pelanggan_id,
        id,
        tenantId,
        expectedVersi,
      ]
    );

    if (upd.rowCount === 0) {
      return res.status(409).json({ ok: false, conflict: true, error: pesanKonflik("Tiket PSB") });
    }

    res.json({ ok: true, message: 'Tiket PSB berhasil diperbarui.', data: upd.rows[0] });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.delete('/psb/:id', requireRole('Super Admin', 'Admin Billing'), async (req, res) => {
  try {
    const id = Number(req.params.id);
    const tenantId = req.user.tenant_id;
    await db.query('DELETE FROM tiket_psb WHERE id = $1 AND tenant_id = $2', [id, tenantId]);
    res.json({ ok: true, message: 'Tiket PSB berhasil dihapus.' });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// --- 2. TIKET GANGGUAN ---
router.get('/gangguan', async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await db.query(
      `SELECT * FROM tiket_gangguan WHERE tenant_id = $1 ORDER BY
        CASE status WHEN 'Open' THEN 1 WHEN 'Diproses' THEN 2 ELSE 3 END,
        id DESC`,
      [tenantId]
    );
    res.json({ ok: true, data: result.rows });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.post('/gangguan', requireRole('Super Admin', 'Admin Billing', 'Teknisi'), jagaGanda('tiket'), async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const countRes = await db.query('SELECT COALESCE(MAX(id), 0)::int AS max_id FROM tiket_gangguan WHERE tenant_id = $1', [tenantId]);
    const nextNum = countRes.rows[0].max_id + 1;
    const kode_tiket = 'TGG-' + String(nextNum).padStart(4, '0');

    const pelanggan_id = req.body.pelanggan_id ? Number(req.body.pelanggan_id) : null;
    const nama_pelanggan = toCapitalizedCase(String(req.body.nama_pelanggan || '').trim());
    const no_hp = String(req.body.no_hp || '').trim();
    const pppoe_user = String(req.body.pppoe_user || '').trim();
    const nama_odp = String(req.body.nama_odp || '').trim();
    const port_odp = String(req.body.port_odp || '').trim();
    const alamat = toCapitalizedCase(String(req.body.alamat || '').trim());
    const koordinat = String(req.body.koordinat || '').trim();
    const kategori = String(req.body.kategori || 'Kabel Putus / LOS').trim();
    const prioritas = String(req.body.prioritas || 'Normal').trim();
    const keluhan = String(req.body.keluhan || '').trim();

    // Penugasan teknisi: utamakan akun pengguna (teknisi_id) agar rekap SLA
    // per teknisi konsisten. Teks bebas tetap diterima untuk kompatibilitas.
    let teknisiId = req.body.teknisi_id ? Number(req.body.teknisi_id) : null;
    if (!Number.isInteger(teknisiId) || teknisiId <= 0) teknisiId = null;
    let teknisi = toCapitalizedCase(String(req.body.teknisi || '').trim());
    if (teknisiId) {
      const u = await db.query(
        "SELECT id, nama_lengkap FROM users WHERE id = $1 AND tenant_id = $2 AND status = 'Aktif' LIMIT 1",
        [teknisiId, tenantId]
      );
      if (u.rows.length > 0) {
        teknisi = toCapitalizedCase(String(u.rows[0].nama_lengkap || '').trim());
      } else {
        teknisiId = null;
      }
    }

    if (!nama_pelanggan || !keluhan) {
      return res.status(400).json({ ok: false, error: 'Nama Pelanggan dan Keluhan Gangguan wajib diisi.' });
    }

    // Target SLA default per prioritas (menit). Bisa diubah lewat body.
    const slaDefault = {
      Urgent: { respon: 30, selesai: 240 },
      Darurat: { respon: 30, selesai: 240 },
      Tinggi: { respon: 60, selesai: 480 },
      Normal: { respon: 120, selesai: 1440 },
      Rendah: { respon: 240, selesai: 2880 },
    };
    const sla = slaDefault[prioritas] || slaDefault.Normal;
    const targetRespon = Number(req.body.target_respon_menit) || sla.respon;
    const targetSelesai = Number(req.body.target_selesai_menit) || sla.selesai;

    const ins = await db.query(
      `INSERT INTO tiket_gangguan (
        tenant_id, kode_tiket, pelanggan_id, nama_pelanggan, no_hp, pppoe_user,
        nama_odp, port_odp, alamat, koordinat, kategori, prioritas, keluhan, teknisi, teknisi_id, status,
        target_respon_menit, target_selesai_menit
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'Open',$16,$17) RETURNING *`,
      [
        tenantId,
        kode_tiket,
        pelanggan_id,
        nama_pelanggan,
        no_hp,
        pppoe_user,
        nama_odp,
        port_odp,
        alamat,
        koordinat,
        kategori,
        prioritas,
        keluhan,
        teknisi,
        teknisiId,
        targetRespon,
        targetSelesai,
      ]
    );

    // Catat riwayat awal
    await db
      .query(
        `INSERT INTO tiket_riwayat (tenant_id, tiket_id, status_lama, status_baru, teknisi_baru, catatan, diubah_oleh)
         VALUES ($1, $2, '', 'Open', $3, $4, $5)`,
        [
          tenantId,
          ins.rows[0].id,
          teknisi,
          `Tiket dibuat. Prioritas ${prioritas}. Target SLA: respon ${targetRespon} menit, selesai ${targetSelesai} menit.`,
          req.user.nama || req.user.username,
        ]
      )
      .catch(() => {});

    res.json({
      ok: true,
      message: `Tiket Gangguan ${kode_tiket} berhasil dibuat (SLA: selesai ${targetSelesai} menit).`,
      data: ins.rows[0],
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.put('/gangguan/:id', requireRole('Super Admin', 'Admin Billing', 'Teknisi'), async (req, res) => {
  try {
    const id = Number(req.params.id);
    const tenantId = req.user.tenant_id;
    const expectedVersi = Number(req.body.expected_versi);
    if (!Number.isInteger(expectedVersi) || expectedVersi <= 0) {
      return res.status(400).json({
        ok: false,
        conflict: true,
        error: 'Versi data tidak valid. Muat ulang halaman lalu coba lagi.',
      });
    }
    const oldRes = await db.query('SELECT * FROM tiket_gangguan WHERE id = $1 AND tenant_id = $2', [id, tenantId]);
    if (oldRes.rows.length === 0) return res.status(404).json({ ok: false, error: 'Tiket gangguan tidak ditemukan.' });
    const old = oldRes.rows[0];

    const kategori = req.body.kategori !== undefined ? String(req.body.kategori).trim() : old.kategori;
    const prioritas = req.body.prioritas !== undefined ? String(req.body.prioritas).trim() : old.prioritas;
    const keluhan = req.body.keluhan !== undefined ? String(req.body.keluhan).trim() : old.keluhan;
    const tindakan = req.body.tindakan !== undefined ? String(req.body.tindakan).trim() : old.tindakan;
    let teknisiId =
      req.body.teknisi_id !== undefined
        ? req.body.teknisi_id
          ? Number(req.body.teknisi_id)
          : null
        : old.teknisi_id;
    if (teknisiId !== null && (!Number.isInteger(teknisiId) || teknisiId <= 0)) teknisiId = null;
    let teknisi =
      req.body.teknisi !== undefined ? toCapitalizedCase(String(req.body.teknisi).trim()) : old.teknisi;
    if (req.body.teknisi_id !== undefined && teknisiId) {
      const u = await db.query(
        "SELECT id, nama_lengkap FROM users WHERE id = $1 AND tenant_id = $2 AND status = 'Aktif' LIMIT 1",
        [teknisiId, tenantId]
      );
      if (u.rows.length > 0) teknisi = toCapitalizedCase(String(u.rows[0].nama_lengkap || '').trim());
      else teknisiId = null;
    }
    const status = req.body.status !== undefined ? String(req.body.status).trim() : old.status;
    const isNowSelesai = status === 'Selesai' && old.status !== 'Selesai';
    const isNowDiambil = (status === 'Diproses' || status === 'Selesai') && !old.diambil_pada;

    // Hitung menit penyelesaian & status SLA saat tiket selesai
    let menitPenyelesaian = old.menit_penyelesaian;
    let slaStatus = old.sla_status || 'Berjalan';
    if (isNowSelesai) {
      const mulai = old.created_at ? new Date(old.created_at).getTime() : Date.now();
      menitPenyelesaian = Math.max(0, Math.round((Date.now() - mulai) / 60000));
      const target = Number(old.target_selesai_menit || 1440);
      // Jangan hapus pelanggaran SLA yang sudah tercatat sebelumnya.
      slaStatus =
        old.sla_status === 'Terlambat' || menitPenyelesaian > target ? 'Terlambat' : 'Tepat Waktu';
    } else if (status === 'Diproses' && slaStatus !== 'Terlambat') {
      // SLA respons: apakah teknisi mengambil tiket dalam batas waktu
      const mulai = old.created_at ? new Date(old.created_at).getTime() : Date.now();
      const menitSejakDibuat = Math.round((Date.now() - mulai) / 60000);
      const targetRespon = Number(old.target_respon_menit || 120);
      if (menitSejakDibuat > targetRespon) slaStatus = 'Terlambat';
      else slaStatus = 'Berjalan';
    } else if (status === 'Open' && slaStatus !== 'Terlambat') {
      const mulai = old.created_at ? new Date(old.created_at).getTime() : Date.now();
      const menitSejakDibuat = Math.round((Date.now() - mulai) / 60000);
      const targetRespon = Number(old.target_respon_menit || 120);
      if (menitSejakDibuat > targetRespon) slaStatus = 'Terlambat';
    }

    const upd = await db.query(
      `UPDATE tiket_gangguan SET
        kategori = $1, prioritas = $2, keluhan = $3, tindakan = $4,
        teknisi = $5, teknisi_id = $13, status = $6,
        resolved_at = CASE WHEN $7::boolean THEN NOW() ELSE resolved_at END,
        diambil_pada = CASE WHEN $10::boolean THEN COALESCE(diambil_pada, NOW()) ELSE diambil_pada END,
        menit_penyelesaian = $11,
        sla_status = $12,
        updated_at = NOW()
       WHERE id = $8 AND tenant_id = $9 AND versi = $14 RETURNING *`,
      [
        kategori,
        prioritas,
        keluhan,
        tindakan,
        teknisi,
        status,
        isNowSelesai,
        id,
        tenantId,
        isNowDiambil,
        menitPenyelesaian,
        slaStatus,
        teknisiId,
        expectedVersi,
      ]
    );

    if (upd.rowCount === 0) {
      return res.status(409).json({ ok: false, conflict: true, error: pesanKonflik("Tiket gangguan") });
    }

    // Catat riwayat progres bila ada perubahan berarti
    const bagianRiwayat = [];
    if (status !== old.status) bagianRiwayat.push(`Status: ${old.status} → ${status}`);
    if (teknisi !== old.teknisi) bagianRiwayat.push(`Teknisi: ${old.teknisi || '-'} → ${teknisi || '-'}`);
    if (tindakan && tindakan !== old.tindakan) bagianRiwayat.push('Tindakan diperbarui');

    if (bagianRiwayat.length > 0) {
      await db
        .query(
          `INSERT INTO tiket_riwayat (tenant_id, tiket_id, status_lama, status_baru, teknisi_lama, teknisi_baru, catatan, diubah_oleh)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            tenantId,
            id,
            old.status || '',
            status,
            old.teknisi || '',
            teknisi || '',
            bagianRiwayat.join(' • ') + (isNowSelesai ? ` • Selesai dalam ${menitPenyelesaian} menit (${slaStatus})` : ''),
            req.user.nama || req.user.username,
          ]
        )
        .catch(() => {});
    }

    res.json({
      ok: true,
      message: `Tiket ${old.kode_tiket} diperbarui (${status})${isNowSelesai ? ` — selesai dalam ${menitPenyelesaian} menit, ${slaStatus}` : ''}.`,
      data: upd.rows[0],
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// GET /api/tiket/gangguan/sla - Rekap kinerja & SLA tiket gangguan
router.get('/gangguan/sla', async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const dari = String(req.query.dari || '').trim() || null;
    const sampai = String(req.query.sampai || '').trim() || null;

    const kondisi = ['tenant_id = $1'];
    const nilai = [tenantId];
    if (dari) {
      nilai.push(dari);
      kondisi.push(`created_at >= $${nilai.length}::date`);
    }
    if (sampai) {
      nilai.push(sampai);
      kondisi.push(`created_at < ($${nilai.length}::date + INTERVAL '1 day')`);
    }
    const where = kondisi.join(' AND ');

    const ringkas = await db.query(
      `SELECT
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE status = 'Selesai')::int AS selesai,
         COUNT(*) FILTER (WHERE status = 'Open')::int AS open,
         COUNT(*) FILTER (WHERE status = 'Diproses')::int AS diproses,
         COUNT(*) FILTER (WHERE sla_status = 'Tepat Waktu')::int AS tepat_waktu,
         COUNT(*) FILTER (WHERE sla_status = 'Terlambat')::int AS terlambat,
         COUNT(*) FILTER (WHERE status = 'Selesai' AND sla_status = 'Berjalan')::int AS selesai_tanpa_sla,
         COALESCE(ROUND(AVG(menit_penyelesaian) FILTER (WHERE menit_penyelesaian IS NOT NULL)), 0)::int AS rata_menit,
         COALESCE(MAX(menit_penyelesaian), 0)::int AS maks_menit
       FROM tiket_gangguan WHERE ${where}`,
      nilai
    );

    const perTeknisi = await db.query(
      `SELECT
         COALESCE(NULLIF(TRIM(teknisi), ''), '(Belum ditugaskan)') AS teknisi,
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE status = 'Selesai')::int AS selesai,
         COUNT(*) FILTER (WHERE status = 'Diproses')::int AS diproses,
         COUNT(*) FILTER (WHERE sla_status = 'Terlambat')::int AS terlambat,
         COALESCE(ROUND(AVG(menit_penyelesaian) FILTER (WHERE menit_penyelesaian IS NOT NULL)), 0)::int AS rata_menit
       FROM tiket_gangguan
       WHERE ${where}
       GROUP BY COALESCE(NULLIF(TRIM(teknisi), ''), '(Belum ditugaskan)')
       ORDER BY selesai DESC, total DESC`,
      nilai
    );

    const perPrioritas = await db.query(
      `SELECT
         prioritas,
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE sla_status = 'Tepat Waktu')::int AS tepat_waktu,
         COUNT(*) FILTER (WHERE sla_status = 'Terlambat')::int AS terlambat,
         COALESCE(ROUND(AVG(menit_penyelesaian) FILTER (WHERE menit_penyelesaian IS NOT NULL)), 0)::int AS rata_menit
       FROM tiket_gangguan
       WHERE ${where}
       GROUP BY prioritas
       ORDER BY total DESC`,
      nilai
    );

    const r = ringkas.rows[0] || {};
    const totalSelesai = Number(r.selesai || 0);
    const tepat = Number(r.tepat_waktu || 0);

    res.json({
      ok: true,
      ringkasan: {
        ...r,
        persen_tepat_waktu: totalSelesai > 0 ? Math.round((tepat / totalSelesai) * 100) : 0,
      },
      per_teknisi: perTeknisi.rows,
      per_prioritas: perPrioritas.rows,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// GET /api/tiket/gangguan/:id/riwayat - Riwayat progres satu tiket
router.get('/gangguan/:id/riwayat', async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) return res.status(400).json({ ok: false, error: 'ID tiket tidak valid.' });

    const cek = await db.query('SELECT id, kode_tiket, created_at, resolved_at, menit_penyelesaian, sla_status, target_respon_menit, target_selesai_menit FROM tiket_gangguan WHERE id = $1 AND tenant_id = $2', [id, tenantId]);
    if (cek.rows.length === 0) return res.status(404).json({ ok: false, error: 'Tiket tidak ditemukan.' });

    const riwayat = await db.query(
      `SELECT id, status_lama, status_baru, teknisi_lama, teknisi_baru, catatan, diubah_oleh, created_at
         FROM tiket_riwayat
        WHERE tenant_id = $1 AND tiket_id = $2
        ORDER BY id ASC`,
      [tenantId, id]
    );

    res.json({ ok: true, tiket: cek.rows[0], riwayat: riwayat.rows });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.delete('/gangguan/:id', requireRole('Super Admin', 'Admin Billing'), async (req, res) => {
  try {
    const id = Number(req.params.id);
    const tenantId = req.user.tenant_id;
    await db.query('DELETE FROM tiket_gangguan WHERE id = $1 AND tenant_id = $2', [id, tenantId]);
    res.json({ ok: true, message: 'Tiket gangguan berhasil dihapus.' });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

module.exports = { router, ensureTiketTables, cleanupExpiredPsbDrafts };