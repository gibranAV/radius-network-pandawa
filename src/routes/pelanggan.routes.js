// File: src/routes/pelanggan.routes.js
const express = require('express');
const db = require('../config/db');
const mt = require('../services/mikrotik.service');
const mtAntrean = require('../services/mikrotikSync.service');
const { getBranding } = require('../services/tenant.service');
const { ensureBillingSchema, getTodayWibIso } = require('../services/cron.service');
const { requireAuth, requireRole } = require('../middlewares/auth');
const { requirePermission } = require('../middlewares/permission');
const { pesanAman } = require('../middlewares/pesanError');
const crypto = require('../services/crypto.service');
const portal = require('../services/portal.service');
const paketService = require('../services/paket.service');
const { pesanKonflik } = require('../services/versi.service');
const { jagaGanda } = require('../middlewares/jagaGanda');

// Kredensial pelanggan yang tersimpan terenkripsi dibuka di sini
// sebelum dikirim ke frontend / dipakai untuk sinkron MikroTik.
function dekripsiKredensialPelanggan(row) {
  if (!row) return row;
  const salin = { ...row };
  if (salin.pppoe_pass !== undefined && salin.pppoe_pass !== null) {
    salin.pppoe_pass = crypto.decrypt(salin.pppoe_pass);
  }
  if (salin.password_secret !== undefined && salin.password_secret !== null) {
    salin.password_secret = crypto.decrypt(salin.password_secret);
  }
  return salin;
}

const router = express.Router();
router.use(requireAuth);
router.use(requirePermission('sec-pelanggan', 'sec-psb'));

async function getRouterConfigForPelanggan(tenantId, routerId = null) {
  if (routerId) {
    const r = await db.query('SELECT * FROM mikrotik_routers WHERE id = $1 AND tenant_id = $2 LIMIT 1', [
      routerId,
      tenantId,
    ]);
    if (r.rows.length > 0) return r.rows[0];
  }
  const primary = await db.query(
    'SELECT * FROM mikrotik_routers WHERE tenant_id = $1 ORDER BY is_primary DESC, id ASC LIMIT 1',
    [tenantId]
  );
  return primary.rows[0] || null;
}

function parseLatLngFromBody(body) {
  const koordStr = String(body.koordinat || '').trim();
  let lat = body.latitude !== undefined && body.latitude !== '' ? Number(body.latitude) : NaN;
  let lng = body.longitude !== undefined && body.longitude !== '' ? Number(body.longitude) : NaN;

  if ((isNaN(lat) || isNaN(lng)) && koordStr.includes(',')) {
    const parts = koordStr.split(',').map((s) => parseFloat(s.trim()));
    if (parts.length >= 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
      lat = parts[0];
      lng = parts[1];
    }
  }

  return {
    koordinat: koordStr,
    latitude: isNaN(lat) ? null : lat,
    longitude: isNaN(lng) ? null : lng,
  };
}

// GET /api/pelanggan - Daftar Seluruh Pelanggan (Selaras dengan skema kolom PSB & Billing)
router.get('/', async (req, res) => {
  try {
    const { status, router_id, search } = req.query;
    const params = [req.user.tenant_id];
    const conditions = ['pl.tenant_id = $1'];

    if (status && status !== 'ALL') {
      params.push(status);
      conditions.push(`COALESCE(NULLIF(pl.status, ''), pl.status_layanan, 'Aktif') = $${params.length}`);
    }
    if (router_id) {
      params.push(Number(router_id));
      conditions.push(`pl.router_id = $${params.length}`);
    }
    if (search && String(search).trim() !== '') {
      params.push(`%${String(search).trim().toLowerCase()}%`);
      conditions.push(
        `(LOWER(COALESCE(pl.nama_ktp, '')) LIKE $${params.length}
          OR LOWER(COALESCE(pl.kode_pelanggan, pl.id_psb, '')) LIKE $${params.length}
          OR LOWER(COALESCE(pl.pppoe_user, pl.id_secret, '')) LIKE $${params.length}
          OR LOWER(COALESCE(pl.alamat, pl.alamat_jalan, '')) LIKE $${params.length}
          OR LOWER(COALESCE(inf.nama_perangkat, '')) LIKE $${params.length})`
      );
    }

    const sql = `
      SELECT pl.*,
        COALESCE(NULLIF(pl.nama_ktp, ''), pl.kode_pelanggan, '-') AS nama_pelanggan,
        COALESCE(NULLIF(pl.kode_pelanggan, ''), pl.id_psb) AS kode_pelanggan,
        COALESCE(NULLIF(pl.alamat, ''), pl.alamat_jalan) AS alamat,
        COALESCE(NULLIF(pl.pppoe_user, ''), pl.id_secret) AS pppoe_user,
        COALESCE(NULLIF(pl.pppoe_pass, ''), pl.password_secret) AS pppoe_pass,
        COALESCE(pl.paket_id, pl.id_paket) AS paket_id,
        COALESCE(pl.odp_id, pl.id_odp) AS odp_id,
        COALESCE(NULLIF(pl.status, ''), pl.status_layanan, 'Aktif') AS status,
        pk.nama_paket, pk.kecepatan, pk.harga AS harga_paket, pk.mikrotik_profile,
        inf.nama_perangkat AS nama_odp, inf.kode_infra AS kode_odp, inf.kapasitas_port AS kapasitas_odp,
        mr.nama_router
      FROM pelanggan pl
      LEFT JOIN paket_layanan pk ON pk.id = COALESCE(pl.paket_id, pl.id_paket)
      LEFT JOIN infrastruktur inf ON inf.id = COALESCE(pl.odp_id, pl.id_odp)
      LEFT JOIN mikrotik_routers mr ON mr.id = pl.router_id
      WHERE ${conditions.join(' AND ')}
      ORDER BY pl.id DESC
    `;

    const result = await db.query(sql, params);
    res.json({ ok: true, data: result.rows.map(dekripsiKredensialPelanggan) });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// GET /api/pelanggan/ppp-active - Cek sesi PPPoE yang sedang aktif (Online) di MikroTik
router.get('/ppp-active', async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const routersRes = await db.query(
      'SELECT * FROM mikrotik_routers WHERE tenant_id = $1 AND sync_enabled = TRUE ORDER BY is_primary DESC, id ASC',
      [tenantId]
    );

    let routers = routersRes.rows;
    if (routers.length === 0) {
      const fallbackCfg = await getRouterConfigForPelanggan(tenantId);
      if (fallbackCfg) routers = [fallbackCfg];
    }

    const activeMap = {};
    const errors = [];

    await Promise.all(
      routers.map(async (rCfg) => {
        try {
          const actives = await mt.getDaftarActiveMikrotik(rCfg);
          for (const item of actives) {
            const secretKey = String(item.name || '').trim().toLowerCase();
            if (!secretKey) continue;
            activeMap[secretKey] = {
              name: item.name || '',
              address: item.address || '-',
              uptime: item.uptime || '-',
              callerId: item['caller-id'] || '-',
              routerId: rCfg.id,
              routerName: rCfg.nama_router || 'NAS Utama',
            };
          }
        } catch (err) {
          errors.push(`${rCfg.nama_router || 'Router'}: ${err.message}`);
        }
      })
    );

    res.json({
      ok: true,
      data: activeMap,
      totalOnline: Object.keys(activeMap).length,
      errors,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// GET /api/pelanggan/:id/riwayat-bayar - Status tagihan & mutasi kas pelanggan
//
// Catatan arsitektur: tabel billing_pelanggan menyimpan SATU baris per
// pelanggan yang di-reset setiap siklus bulanan (lihat cron.service.js).
// Karena itu tidak ada riwayat tagihan historis per bulan. Yang dapat
// ditampilkan adalah status tagihan berjalan + jejak pembayaran yang
// tercatat di keuangan_cashflow.
router.get('/:id/riwayat-bayar', async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const pelangganId = Number(req.params.id);
    if (!Number.isFinite(pelangganId)) {
      return res.status(400).json({ ok: false, error: 'ID pelanggan tidak valid.' });
    }

    const cek = await db.query(
      'SELECT id, nama_ktp, pppoe_user FROM pelanggan WHERE id = $1 AND tenant_id = $2',
      [pelangganId, tenantId]
    );
    if (cek.rows.length === 0) {
      return res.status(404).json({ ok: false, error: 'Pelanggan tidak ditemukan.' });
    }
    const plg = cek.rows[0];

    // Tagihan berjalan (satu baris)
    const tagihan = await db.query(
      `SELECT id, periode, no_invoice, nominal, diskon, total_tagihan,
              status_bayar, tipe_billing, tgl_fixed, tgl_anniversary,
              terakhir_lunas, jatuh_tempo, updated_at
         FROM billing_pelanggan
        WHERE pelanggan_id = $1
        LIMIT 1`,
      [pelangganId]
    );

    // Jejak pembayaran permanen dari tabel pembayaran
    let pembayaran = [];
    try {
      const hasil = await db.query(
        `SELECT id, no_invoice, periode, nominal, metode, no_referensi,
                tgl_bayar, dicatat_oleh, keterangan, dibatalkan
           FROM pembayaran
          WHERE tenant_id = $1 AND pelanggan_id = $2
          ORDER BY tgl_bayar DESC, id DESC
          LIMIT 36`,
        [tenantId, pelangganId]
      );
      pembayaran = hasil.rows;
    } catch (_) {
      pembayaran = [];
    }

    const t = tagihan.rows[0] || null;
    const aktif = pembayaran.filter((x) => !x.dibatalkan);
    const ringkasan = {
      status_tagihan: t ? t.status_bayar : 'Belum Ada Tagihan',
      periode: t ? t.periode : null,
      total_tagihan: t ? Number(t.total_tagihan || t.nominal || 0) : 0,
      terakhir_lunas: t ? t.terakhir_lunas : null,
      jumlah_pembayaran: aktif.length,
      total_dibayar: aktif.reduce((s, x) => s + Number(x.nominal || 0), 0),
    };

    res.json({ ok: true, tagihan: t, pembayaran, ringkasan });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// ================= AKUN PORTAL PELANGGAN =================
// Akun mandiri untuk pelanggan (tagihan, riwayat, lapor gangguan).
// Kredensial hanya dikembalikan sekali saat dibuat/di-reset.

router.get('/:id/akun-portal', async (req, res) => {
  try {
    const akun = await portal.getAkunPelanggan(req.user.tenant_id, req.params.id);
    res.json({ ok: true, akun });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.post(
  '/:id/akun-portal',
  requireRole('Super Admin', 'Admin Billing', 'Teknisi'),
  async (req, res) => {
    try {
      const kredensial = await portal.buatAkunPelanggan(req.user.tenant_id, req.params.id, req.body || {});
      res.json({
        ok: true,
        message: 'Akun portal pelanggan berhasil dibuat.',
        kredensial,
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: pesanAman(err) });
    }
  }
);

router.put(
  '/:id/akun-portal/reset',
  requireRole('Super Admin', 'Admin Billing'),
  async (req, res) => {
    try {
      const kredensial = await portal.resetPasswordPelanggan(req.user.tenant_id, req.params.id, req.body || {});
      res.json({
        ok: true,
        message: 'Password portal berhasil dibuat ulang.',
        kredensial,
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: pesanAman(err) });
    }
  }
);

router.delete('/:id/akun-portal', requireRole('Super Admin', 'Admin Billing'), async (req, res) => {
  try {
    const hasil = await portal.nonaktifkanAkunPelanggan(req.user.tenant_id, req.params.id);
    res.json({ ok: true, message: `Akun portal ${hasil.username} dinonaktifkan.` });
  } catch (err) {
    res.status(400).json({ ok: false, error: pesanAman(err) });
  }
});

// POST /api/pelanggan - Tambah Pelanggan Baru
router.post('/', requireRole('Super Admin', 'Admin Billing', 'Teknisi'), jagaGanda('pelanggan'), async (req, res) => {
  try {
    await ensureBillingSchema();
    const tenantId = req.user.tenant_id;
    await paketService.cekKuota(tenantId, 'pelanggan', req.user);
    const nama_ktp = String(req.body.nama_pelanggan || req.body.nama_ktp || '').trim().toUpperCase();
    const no_hp = String(req.body.no_hp || '').trim();
    const alamat = String(req.body.alamat || req.body.alamat_jalan || '').trim();
    const deskripsi_alamat = String(req.body.deskripsi_alamat || req.body.patokan || '').trim();
    const desa_kelurahan = String(req.body.desa_kelurahan || req.body.desa || '').trim();
    const kecamatan = String(req.body.kecamatan || '').trim();
    const kriteria = String(req.body.kriteria || 'Pelanggan').trim() || 'Pelanggan';
    const port_odp = String(req.body.port_odp || '').trim();
    const redaman_opm = String(req.body.redaman_opm || req.body.opm || '').trim();
    const paket_id = req.body.paket_id ? Number(req.body.paket_id) : null;
    const odp_id = req.body.odp_id ? Number(req.body.odp_id) : null;
    const tgl_pasang = req.body.tgl_pasang || getTodayWibIso();
    const tgl_jatuh_tempo = Number(req.body.tgl_jatuh_tempo || 10);
    const diskon = Number(req.body.diskon || 0);
    const status = String(req.body.status || 'Aktif').trim();

    if (!nama_ktp || !paket_id) {
      return res.status(400).json({ ok: false, error: 'Nama Pelanggan dan Paket Layanan wajib diisi.' });
    }

    const pktRes = await db.query('SELECT * FROM paket_layanan WHERE id = $1 AND tenant_id = $2', [paket_id, tenantId]);
    if (pktRes.rows.length === 0) {
      return res.status(404).json({ ok: false, error: 'Paket layanan tidak ditemukan.' });
    }
    const paket = pktRes.rows[0];

    const routerCfg = await getRouterConfigForPelanggan(tenantId, req.body.router_id ? Number(req.body.router_id) : null);
    const routerIdFinal = routerCfg ? routerCfg.id : null;

    const countRes = await db.query('SELECT COALESCE(MAX(id), 0)::int AS max_id FROM pelanggan WHERE tenant_id = $1', [tenantId]);
    const nextNum = countRes.rows[0].max_id + 1;
    const kode_pelanggan = 'PLG-' + String(nextNum).padStart(4, '0');
    const id_psb = 'PSB-' + String(nextNum).padStart(4, '0');

    const slugNama = nama_ktp.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 10) || 'user';
    const brandTenant = await getBranding(tenantId).catch(() => null);
    const suffixIsp = String(brandTenant?.kode_isp || 'pandawa').toLowerCase();
    const pppoe_user = String(req.body.pppoe_user || `${slugNama}${nextNum}@${suffixIsp}`).trim();
    const pppoe_pass = String(req.body.pppoe_pass || `${suffixIsp}2026`).trim();
    const pppoe_pass_simpan = crypto.encrypt(pppoe_pass);
    const latLng = parseLatLngFromBody(req.body);

    // Simpan pelanggan + tagihan awal dalam SATU transaksi agar tidak ada
    // data separuh jadi bila salah satu insert gagal.
    const { newPelanggan } = await db.withTransaction(async (client) => {
      const insert = await client.query(
      `INSERT INTO pelanggan (
        tenant_id, router_id, id_psb, kode_pelanggan, kriteria, nama_ktp, no_hp,
        alamat, alamat_jalan, deskripsi_alamat, desa_kelurahan, kecamatan,
        koordinat, latitude, longitude, paket_id, id_paket, nama_paket_snapshot,
        odp_id, id_odp, port_odp, pppoe_user, id_secret, pppoe_pass, password_secret,
        tgl_pasang, tgl_jatuh_tempo, diskon, redaman_opm, status, status_layanan
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,
        $8,$9,$10,$11,$12,
        $13,$14,$15,$16,$17,$18,
        $19,$20,$21,$22,$23,$24,$25,
        $26,$27,$28,$29,$30,$31
      ) RETURNING *`,
      [
        tenantId,
        routerIdFinal,
        id_psb,
        kode_pelanggan,
        kriteria,
        nama_ktp,
        no_hp,
        alamat,
        alamat,
        deskripsi_alamat,
        desa_kelurahan,
        kecamatan,
        latLng.koordinat,
        latLng.latitude,
        latLng.longitude,
        paket_id,
        paket_id,
        paket.nama_paket,
        odp_id,
        odp_id,
        port_odp,
        pppoe_user,
        pppoe_user,
        pppoe_pass_simpan,
        pppoe_pass_simpan,
        tgl_pasang,
        tgl_jatuh_tempo,
        diskon,
        redaman_opm,
        status,
        status,
      ]
    );

      const created = insert.rows[0];

      const periode = String(tgl_pasang).slice(0, 7) || getTodayWibIso().slice(0, 7);
      const namaPaketLower = String(paket.nama_paket || paket.nama || '').toLowerCase();
      const hargaPaket = namaPaketLower.includes('isolir') ? 0 : Number(paket.harga || paket.harga_paket || 0);
      const totalTagihan = Math.max(0, hargaPaket - diskon);
      const noInvoice = `INV-${periode.replace('-', '')}-${String(created.id).padStart(4, '0')}`;
      const tglFixedInit = Math.min(28, Math.max(1, tgl_jatuh_tempo || 10));

      // Klien Freedom gratis: tidak dibuatkan baris tagihan
      if (kriteria.trim().toLowerCase() !== 'freedom') {
        await client.query(
          `INSERT INTO billing_pelanggan (
          tenant_id, no_invoice, pelanggan_id, periode, nominal, diskon, total_tagihan,
          jatuh_tempo, status_bayar, tipe_billing, tgl_fixed, tgl_anniversary,
          jatuh_tempo_confirmed, updated_at_ms, last_trx_id
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, NULL, 'Belum Bayar', 'Anniversary Billing', $8, NULL, FALSE, $9, '')`,
          [
            tenantId,
            noInvoice,
            created.id,
            periode,
            hargaPaket,
            diskon,
            totalTagihan,
            tglFixedInit,
            String(Date.now()),
          ]
        );
      }

      return { newPelanggan: created };
    });

    // Sinkron MikroTik dilakukan SETELAH transaksi commit, agar koneksi
    // database tidak tertahan selama menunggu respons router.
    const mtSync = await mt.syncPelangganKeMikrotik(
      {
        ...newPelanggan,
        nama_pelanggan: newPelanggan.nama_ktp,
        mikrotik_profile: paket.mikrotik_profile || paket.nama_paket,
      },
      routerCfg
    );

    await mtAntrean.catatJikaGagalSync(
      tenantId,
      newPelanggan.id,
      { router_id: routerIdFinal, mikrotik_profile: paket.mikrotik_profile || paket.nama_paket },
      mtSync
    );

    res.json({
      ok: true,
      message: `Pelanggan ${nama_ktp} (${kode_pelanggan}) berhasil disimpan.`,
      data: { ...dekripsiKredensialPelanggan(newPelanggan), nama_pelanggan: newPelanggan.nama_ktp },
      mikrotik_sync: mtSync,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// PUT /api/pelanggan/:id - Edit Data Master Pelanggan
router.put('/:id', requireRole('Super Admin', 'Admin Billing', 'Teknisi'), async (req, res) => {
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

    const oldRes = await db.query('SELECT * FROM pelanggan WHERE id = $1 AND tenant_id = $2', [id, tenantId]);
    if (oldRes.rows.length === 0) return res.status(404).json({ ok: false, error: 'Pelanggan tidak ditemukan.' });
    const old = oldRes.rows[0];

    const nama_ktp =
      req.body.nama_pelanggan || req.body.nama_ktp
        ? String(req.body.nama_pelanggan || req.body.nama_ktp).trim().toUpperCase()
        : old.nama_ktp;
    const no_hp = req.body.no_hp !== undefined ? String(req.body.no_hp).trim() : old.no_hp;
    const alamat =
      req.body.alamat !== undefined || req.body.alamat_jalan !== undefined
        ? String(req.body.alamat ?? req.body.alamat_jalan ?? '').trim()
        : old.alamat || old.alamat_jalan || '';
    const desa_kelurahan =
      req.body.desa_kelurahan !== undefined ? String(req.body.desa_kelurahan).trim() : old.desa_kelurahan || '';
    const deskripsi_alamat =
      req.body.deskripsi_alamat !== undefined ? String(req.body.deskripsi_alamat).trim() : old.deskripsi_alamat || '';
    const kriteria = req.body.kriteria ? String(req.body.kriteria).trim() : old.kriteria || 'Pelanggan';
    const jadiFreedom = kriteria.trim().toLowerCase() === 'freedom';
    const port_odp = req.body.port_odp !== undefined ? String(req.body.port_odp).trim() : old.port_odp || '';
    const redaman_opm =
      req.body.redaman_opm !== undefined ? String(req.body.redaman_opm).trim() : old.redaman_opm || '';

    const paket_id = req.body.paket_id ? Number(req.body.paket_id) : old.paket_id || old.id_paket;
    const odp_id =
      req.body.odp_id !== undefined ? (req.body.odp_id ? Number(req.body.odp_id) : null) : old.odp_id || old.id_odp;
    const router_id = req.body.router_id ? Number(req.body.router_id) : old.router_id;
    const pppoe_user = req.body.pppoe_user ? String(req.body.pppoe_user).trim() : old.pppoe_user || old.id_secret;
    // Jika password baru dikirim, enkripsi; jika tidak, pertahankan nilai lama
    // (yang sudah tersimpan terenkripsi).
    const pppoe_pass = req.body.pppoe_pass
      ? crypto.encrypt(String(req.body.pppoe_pass).trim())
      : old.pppoe_pass || old.password_secret;
    const tgl_pasang = req.body.tgl_pasang ? String(req.body.tgl_pasang).split('T')[0] : old.tgl_pasang;
    const tgl_jatuh_tempo = req.body.tgl_jatuh_tempo ? Number(req.body.tgl_jatuh_tempo) : old.tgl_jatuh_tempo;
    const diskon = req.body.diskon !== undefined ? Number(req.body.diskon) : Number(old.diskon || 0);
    const status = req.body.status ? String(req.body.status).trim() : old.status || old.status_layanan || 'Aktif';

    const cekSecret = await db.query(
      `SELECT nama_ktp FROM pelanggan
       WHERE tenant_id = $1 AND id <> $2 AND LOWER(COALESCE(pppoe_user, id_secret, '')) = LOWER($3) LIMIT 1`,
      [tenantId, id, pppoe_user]
    );
    if (cekSecret.rows.length > 0) {
      return res.status(400).json({
        ok: false,
        error: `Username PPPoE "${pppoe_user}" sudah digunakan oleh ${cekSecret.rows[0].nama_ktp}.`,
      });
    }

    const latLng =
      req.body.koordinat !== undefined
        ? parseLatLngFromBody(req.body)
        : { koordinat: old.koordinat || '', latitude: old.latitude ?? null, longitude: old.longitude ?? null };

    const pktRes = await db.query('SELECT mikrotik_profile, nama_paket FROM paket_layanan WHERE id = $1 AND tenant_id = $2', [
      paket_id,
      tenantId,
    ]);
    const paket = pktRes.rows[0] || {};
    const namaPaketSnapshot = paket.nama_paket || old.nama_paket_snapshot || '';

    const updated = await db.query(
      `UPDATE pelanggan SET
        router_id = $1, kriteria = $2, nama_ktp = $3, no_hp = $4,
        alamat = $5, alamat_jalan = $6, deskripsi_alamat = $7, desa_kelurahan = $8,
        koordinat = $9, latitude = $10, longitude = $11,
        paket_id = $12, id_paket = $13, nama_paket_snapshot = $14,
        odp_id = $15, id_odp = $16, port_odp = $17,
        pppoe_user = $18, id_secret = $19, pppoe_pass = $20, password_secret = $21,
        tgl_pasang = $22, tgl_jatuh_tempo = $23, diskon = $24, redaman_opm = $25,
        status = $26, status_layanan = $27, updated_at = NOW()
       WHERE id = $28 AND tenant_id = $29 AND versi = $30
       RETURNING *`,
      [
        router_id,
        kriteria,
        nama_ktp,
        no_hp,
        alamat,
        alamat,
        deskripsi_alamat,
        desa_kelurahan,
        latLng.koordinat,
        latLng.latitude,
        latLng.longitude,
        paket_id,
        paket_id,
        namaPaketSnapshot,
        odp_id,
        odp_id,
        port_odp,
        pppoe_user,
        pppoe_user,
        pppoe_pass,
        pppoe_pass,
        tgl_pasang,
        tgl_jatuh_tempo,
        diskon,
        redaman_opm,
        status,
        status,
        id,
        tenantId,
        expectedVersi,
      ]
    );

    if (updated.rowCount === 0) {
      return res.status(409).json({ ok: false, conflict: true, error: pesanKonflik("Data pelanggan") });
    }

    const routerCfg = await getRouterConfigForPelanggan(tenantId, router_id);

    // Jika pelanggan diubah menjadi Freedom (gratis), tagihannya harus dibersihkan
    // agar tidak muncul di notifikasi, dashboard, atau pengingat WA.
    if (jadiFreedom) {
      await db.query('DELETE FROM billing_pelanggan WHERE tenant_id = $1 AND pelanggan_id = $2', [tenantId, id]).catch(() => {});
    }

    const mtSync = await mt.syncPelangganKeMikrotik(
      {
        ...updated.rows[0],
        nama_pelanggan: updated.rows[0].nama_ktp,
        mikrotik_profile: paket.mikrotik_profile || paket.nama_paket,
      },
      routerCfg
    );

    await mtAntrean.catatJikaGagalSync(
      tenantId,
      updated.rows[0].id,
      { router_id: router_id || null, mikrotik_profile: paket.mikrotik_profile || paket.nama_paket },
      mtSync
    );

    res.json({
      ok: true,
      message: `Data pelanggan ${nama_ktp} berhasil diperbarui.${jadiFreedom ? ' Kriteria Freedom: akses gratis, tagihan dibersihkan.' : ''}`,
      data: { ...dekripsiKredensialPelanggan(updated.rows[0]), nama_pelanggan: updated.rows[0].nama_ktp },
      mikrotik_sync: mtSync,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// POST /api/pelanggan/:id/status - Kontrol Aktif (Enable PPPoE) / Non Aktif (Disable PPPoE)
router.post('/:id/status', requireRole('Super Admin', 'Admin Billing'), async (req, res) => {
  try {
    const id = Number(req.params.id);
    const tenantId = req.user.tenant_id;
    const newStatus = String(req.body.status || '').trim();

    if (!['Aktif', 'ISOLIR', 'Non Aktif'].includes(newStatus)) {
      return res.status(400).json({ ok: false, error: 'Status tidak valid.' });
    }

    const q = await db.query(
      `UPDATE pelanggan SET status = $1, status_layanan = $2, updated_at = NOW()
       WHERE id = $3 AND tenant_id = $4
       RETURNING *`,
      [newStatus, newStatus, id, tenantId]
    );
    if (q.rows.length === 0) return res.status(404).json({ ok: false, error: 'Pelanggan tidak ditemukan.' });

    const pl = q.rows[0];
    const paketId = pl.paket_id || pl.id_paket;
    const pktRes = await db.query('SELECT mikrotik_profile, nama_paket FROM paket_layanan WHERE id = $1 AND tenant_id = $2', [
      paketId,
      tenantId,
    ]);
    const paket = pktRes.rows[0] || {};
    const routerCfg = await getRouterConfigForPelanggan(tenantId, pl.router_id);

    const mtSync = await mt.syncPelangganKeMikrotik(
      {
        ...pl,
        nama_pelanggan: pl.nama_ktp,
        mikrotik_profile: paket.mikrotik_profile || paket.nama_paket,
      },
      routerCfg
    );

    await mtAntrean.catatJikaGagalSync(
      tenantId,
      pl.id,
      { router_id: pl.router_id || null, mikrotik_profile: paket.mikrotik_profile || paket.nama_paket },
      mtSync
    );

    res.json({
      ok: true,
      message: `Status layanan ${pl.nama_ktp} diubah menjadi ${newStatus}.`,
      mikrotik_sync: mtSync,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// POST /api/pelanggan/import-mikrotik - Impor Massal Secret PPPoE dari Router NAS
router.post('/import-mikrotik', requireRole('Super Admin'), async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const routerCfg = await getRouterConfigForPelanggan(tenantId, req.body.router_id ? Number(req.body.router_id) : null);
    if (!routerCfg) {
      return res.status(404).json({ ok: false, error: 'Router NAS belum terdaftar.' });
    }

    const secrets = await mt.getDaftarSecretMikrotik(routerCfg);
    let imported = 0;
    let skipped = 0;

    const paketMap = {};
    const existingPaket = await db.query('SELECT id, nama_paket, mikrotik_profile FROM paket_layanan WHERE tenant_id = $1', [tenantId]);
    for (const p of existingPaket.rows) {
      paketMap[String(p.mikrotik_profile || p.nama_paket).toLowerCase()] = { id: p.id, nama_paket: p.nama_paket };
    }

    const countRes = await db.query('SELECT COALESCE(MAX(id), 0)::int AS max_id FROM pelanggan WHERE tenant_id = $1', [tenantId]);
    let seq = countRes.rows[0].max_id;

    for (const sec of secrets) {
      const pppoeUser = String(sec.name || '').trim();
      if (!pppoeUser) continue;

      const cek = await db.query(
        `SELECT id FROM pelanggan WHERE tenant_id = $1 AND LOWER(COALESCE(pppoe_user, id_secret, '')) = LOWER($2)`,
        [tenantId, pppoeUser]
      );
      if (cek.rows.length > 0) {
        skipped++;
        continue;
      }

      const profileName = String(sec.profile || 'default').trim();
      const isIsolir = profileName.toLowerCase() === String(routerCfg.isolir_profile || 'PROFIL-ISOLIR').toLowerCase();
      const isDisabled = String(sec.disabled || 'false') === 'true';
      const status = isDisabled ? 'Non Aktif' : isIsolir ? 'ISOLIR' : 'Aktif';

      let paketObj = null;
      if (!isIsolir) {
        const key = profileName.toLowerCase();
        if (!paketMap[key]) {
          const pktCount = Object.keys(paketMap).length + 1;
          const kodePkt = 'PKT-' + String(pktCount).padStart(3, '0');
          const insPkt = await db.query(
            `INSERT INTO paket_layanan (tenant_id, kode_paket, nama_paket, kecepatan, harga, mikrotik_profile, keterangan)
             VALUES ($1, $2, $3, $4, 150000, $5, 'Hasil impor otomatis dari MikroTik')
             RETURNING id, nama_paket`,
            [tenantId, kodePkt, profileName, profileName, profileName]
          );
          paketMap[key] = insPkt.rows[0];
        }
        paketObj = paketMap[key];
      }

      seq++;
      const kodePlg = 'PLG-' + String(seq).padStart(4, '0');
      const idPsb = 'PSB-' + String(seq).padStart(4, '0');
      const namaKtp = String(sec.comment || pppoeUser).trim().toUpperCase();
      const pppoePass = String(sec.password || '');
      const pppoePassSimpan = crypto.encrypt(pppoePass);

      await db.query(
        `INSERT INTO pelanggan (
          tenant_id, router_id, id_psb, kode_pelanggan, kriteria, nama_ktp,
          paket_id, id_paket, nama_paket_snapshot,
          pppoe_user, id_secret, pppoe_pass, password_secret,
          tgl_jatuh_tempo, status, status_layanan
        ) VALUES ($1,$2,$3,$4,'Pelanggan',$5,$6,$7,$8,$9,$10,$11,$12,10,$13,$14)`,
        [
          tenantId,
          routerCfg.id,
          idPsb,
          kodePlg,
          namaKtp,
          paketObj ? paketObj.id : null,
          paketObj ? paketObj.id : null,
          paketObj ? paketObj.nama_paket : null,
          pppoeUser,
          pppoeUser,
          pppoePassSimpan,
          pppoePassSimpan,
          status,
          status,
        ]
      );
      imported++;
    }

    res.json({
      ok: true,
      message: `Impor dari ${routerCfg.nama_router} selesai: ${imported} pelanggan baru masuk, ${skipped} sudah ada.`,
      imported,
      skipped,
      total_mikrotik: secrets.length,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

module.exports = router;