const express = require('express');
const db = require('../config/db');
const mt = require('../services/mikrotik.service');
const { requireAuth, requireRole } = require('../middlewares/auth');
const { requirePermission } = require('../middlewares/permission');
const { pesanAman } = require('../middlewares/pesanError');
const crypto = require('../services/crypto.service');
const paketService = require('../services/paket.service');

const router = express.Router();

async function ensurePrimaryRouterSeed(tenantId = 1) {
  const cek = await db.query('SELECT id FROM mikrotik_routers WHERE tenant_id = $1 LIMIT 1', [tenantId]);
  if (cek.rows.length === 0 && process.env.MT_HOST) {
    const hostClean = mt.normalisasiUrlRestMikrotik(process.env.MT_HOST);
    await db.query(
      `INSERT INTO mikrotik_routers (tenant_id, nama_router, host_url, api_user, api_pass, isolir_profile, is_primary, sync_enabled)
       VALUES ($1, $2, $3, $4, $5, $6, TRUE, TRUE)`,
      [
        tenantId,
        'NAS-01 RB1100x4 Utama',
        hostClean,
        process.env.MT_USER || 'pandawa-api',
        process.env.MT_PASS || '',
        process.env.MT_ISOLIR_PROFILE || 'PROFIL-ISOLIR',
      ]
    );
    console.log('[Seed] Router NAS utama didaftarkan ke database:', hostClean);
  }
}

router.get('/routers', requireAuth, requirePermission('sec-mikrotik', 'sec-dashboard'), async (req, res) => {
  try {
    const result = await db.query(
      `SELECT id, nama_router, host_url, api_user, isolir_profile, is_primary, sync_enabled, created_at,
        status_koneksi, last_checked, latency_ms, last_error,
        (SELECT COUNT(*)::int FROM pelanggan pl WHERE pl.router_id = mikrotik_routers.id AND pl.status != 'Putus') AS jumlah_pelanggan
       FROM mikrotik_routers
       WHERE tenant_id = $1
       ORDER BY is_primary DESC, id ASC`,
      [req.user.tenant_id]
    );
    res.json({ ok: true, data: result.rows });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.post('/routers', requireAuth, requirePermission('sec-mikrotik'), requireRole('Super Admin'), async (req, res) => {
  try {
    await paketService.cekKuota(req.user.tenant_id, 'router', req.user);
    const { nama_router, host_url, api_user, api_pass, isolir_profile, is_primary, sync_enabled } = req.body;
    const hostClean = mt.normalisasiUrlRestMikrotik(host_url);
    const userClean = String(api_user || '').trim();
    const passClean = String(api_pass || '').trim();
    // Enkripsi password sebelum disimpan (nilai di DB tidak terbaca plaintext)
    const passTersimpan = crypto.encrypt(passClean);

    if (!nama_router || !hostClean || !userClean || !passClean) {
      return res.status(400).json({ ok: false, error: 'Nama Router, Host URL, Username, dan Password API wajib diisi.' });
    }

    if (is_primary) {
      await db.query('UPDATE mikrotik_routers SET is_primary = FALSE WHERE tenant_id = $1', [req.user.tenant_id]);
    }

    const insert = await db.query(
      `INSERT INTO mikrotik_routers (tenant_id, nama_router, host_url, api_user, api_pass, isolir_profile, is_primary, sync_enabled)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, nama_router, host_url, api_user, isolir_profile, is_primary, sync_enabled`,
      [
        req.user.tenant_id,
        String(nama_router).trim(),
        hostClean,
        userClean,
        passTersimpan,
        String(isolir_profile || 'PROFIL-ISOLIR').trim(),
        Boolean(is_primary),
        sync_enabled !== false,
      ]
    );

    res.json({ ok: true, message: 'NAS Router baru berhasil ditambahkan.', data: insert.rows[0] });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.put('/routers/:id', requireAuth, requirePermission('sec-mikrotik'), requireRole('Super Admin'), async (req, res) => {
  try {
    const routerId = Number(req.params.id);
    const { nama_router, host_url, api_user, api_pass, isolir_profile, is_primary, sync_enabled } = req.body;

    const existing = await db.query('SELECT * FROM mikrotik_routers WHERE id = $1 AND tenant_id = $2', [
      routerId,
      req.user.tenant_id,
    ]);
    if (existing.rows.length === 0) {
      return res.status(404).json({ ok: false, error: 'Router tidak ditemukan.' });
    }

    const old = existing.rows[0];
    const hostClean = host_url ? mt.normalisasiUrlRestMikrotik(host_url) : old.host_url;
    // Jika password baru dikirim, enkripsi; jika kosong, pertahankan nilai lama.
    const passFinal =
      api_pass && String(api_pass).trim() !== ''
        ? crypto.encrypt(String(api_pass).trim())
        : old.api_pass;

    if (is_primary) {
      await db.query('UPDATE mikrotik_routers SET is_primary = FALSE WHERE tenant_id = $1', [req.user.tenant_id]);
    }

    await db.query(
      `UPDATE mikrotik_routers
       SET nama_router = $1, host_url = $2, api_user = $3, api_pass = $4, isolir_profile = $5,
           is_primary = COALESCE($6, is_primary), sync_enabled = COALESCE($7, sync_enabled), updated_at = NOW()
       WHERE id = $8 AND tenant_id = $9`,
      [
        nama_router ? String(nama_router).trim() : old.nama_router,
        hostClean,
        api_user ? String(api_user).trim() : old.api_user,
        passFinal,
        isolir_profile ? String(isolir_profile).trim() : old.isolir_profile,
        is_primary !== undefined ? Boolean(is_primary) : null,
        sync_enabled !== undefined ? Boolean(sync_enabled) : null,
        routerId,
        req.user.tenant_id,
      ]
    );

    res.json({ ok: true, message: 'Konfigurasi NAS Router diperbarui.' });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.delete('/routers/:id', requireAuth, requirePermission('sec-mikrotik'), requireRole('Super Admin'), async (req, res) => {
  try {
    const routerId = Number(req.params.id);
    const used = await db.query('SELECT COUNT(*)::int AS total FROM pelanggan WHERE router_id = $1', [routerId]);
    if (used.rows[0].total > 0) {
      return res.status(400).json({
        ok: false,
        error: `Router tidak bisa dihapus karena masih menampung ${used.rows[0].total} pelanggan.`,
      });
    }

    await db.query('DELETE FROM mikrotik_routers WHERE id = $1 AND tenant_id = $2', [routerId, req.user.tenant_id]);
    res.json({ ok: true, message: 'NAS Router berhasil dihapus.' });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.get('/dashboard', requireAuth, requirePermission('sec-mikrotik', 'sec-dashboard'), async (req, res) => {
  try {
    const routerId = req.query.router_id ? Number(req.query.router_id) : null;
    const query = routerId
      ? 'SELECT * FROM mikrotik_routers WHERE id = $1 AND tenant_id = $2 LIMIT 1'
      : 'SELECT * FROM mikrotik_routers WHERE tenant_id = $1 ORDER BY is_primary DESC, id ASC LIMIT 1';
    const params = routerId ? [routerId, req.user.tenant_id] : [req.user.tenant_id];

    const rRes = await db.query(query, params);
    const routerCfg = rRes.rows[0] || null;
    const data = await mt.getDashboardMikrotik(routerCfg);

    res.json({
      ok: true,
      router: routerCfg ? { id: routerCfg.id, nama_router: routerCfg.nama_router } : null,
      data,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// GET /api/mikrotik/selisih - Bandingkan data PPPoE aplikasi vs router
//
// Berguna sebelum mengaktifkan MT_WRITE_ENABLED=true: memastikan tidak ada
// secret yang hanya ada di router, atau pelanggan aplikasi yang secret-nya
// belum ada di router. Operasi ini READ-ONLY dan aman dijalankan kapan pun.
router.get(
  '/selisih',
  requireAuth,
  requirePermission('sec-mikrotik'),
  async (req, res) => {
    try {
      const tenantId = req.user.tenant_id;

      const routerRes = await db.query(
        'SELECT * FROM mikrotik_routers WHERE tenant_id = $1 ORDER BY is_primary DESC, id ASC LIMIT 1',
        [tenantId]
      );
      if (routerRes.rows.length === 0) {
        return res.status(400).json({ ok: false, error: 'Belum ada router terdaftar.' });
      }
      const routerCfg = routerRes.rows[0];

      const secrets = await mt.getDaftarSecretMikrotik(routerCfg);
      if (!Array.isArray(secrets)) {
        return res.status(502).json({
          ok: false,
          error: 'Gagal membaca daftar PPP secret dari router. Periksa koneksi dan kredensial.',
        });
      }

      const plgRes = await db.query(
        `SELECT id, nama_ktp, COALESCE(NULLIF(pppoe_user, ''), id_secret) AS pppoe_user,
                COALESCE(NULLIF(status, ''), status_layanan, 'Aktif') AS status
           FROM pelanggan
          WHERE tenant_id = $1`,
        [tenantId]
      );

      const namaRouter = new Set();
      for (const s of secrets) {
        const n = String(s.name || '').trim().toLowerCase();
        if (n) namaRouter.add(n);
      }

      const namaAplikasi = new Set();
      const belumDiRouter = [];
      for (const p of plgRes.rows) {
        const n = String(p.pppoe_user || '').trim().toLowerCase();
        if (!n) continue;
        namaAplikasi.add(n);
        if (!namaRouter.has(n)) {
          belumDiRouter.push({ id: p.id, nama: p.nama_ktp, pppoe_user: p.pppoe_user, status: p.status });
        }
      }

      // Secret di router yang tidak terdaftar di aplikasi
      const hanyaDiRouter = [];
      for (const s of secrets) {
        const n = String(s.name || '').trim().toLowerCase();
        if (!n) continue;
        if (!namaAplikasi.has(n)) {
          hanyaDiRouter.push({
            name: s.name,
            profile: s.profile || '-',
            disabled: String(s.disabled || 'false') === 'true',
            comment: s.comment || '',
          });
        }
      }

      res.json({
        ok: true,
        ringkasan: {
          total_router: namaRouter.size,
          total_aplikasi: namaAplikasi.size,
          belum_di_router: belumDiRouter.length,
          hanya_di_router: hanyaDiRouter.length,
          cocok: belumDiRouter.length === 0 && hanyaDiRouter.length === 0,
        },
        belum_di_router: belumDiRouter.slice(0, 200),
        hanya_di_router: hanyaDiRouter.slice(0, 200),
      });
    } catch (err) {
      res.status(500).json({ ok: false, error: pesanAman(err) });
    }
  }
);

module.exports = { router, ensurePrimaryRouterSeed };