// File: src/routes/master.routes.js

const express = require('express');
const db = require('../config/db');
const mt = require('../services/mikrotik.service');
const { requireAuth, requireRole } = require('../middlewares/auth');
const { requirePermission } = require('../middlewares/permission');
const { pesanAman } = require('../middlewares/pesanError');

const router = express.Router();
router.use(requireAuth);

// Paket/infra dipakai lintas menu (PSB, billing, mapping), jadi izinkan
// salah satu menu terkait. Otorisasi tulis tetap dibatasi requireRole.
router.use(requirePermission('sec-paket', 'sec-infra', 'sec-psb', 'sec-pelanggan', 'sec-billing', 'sec-mapping', 'sec-keuangan'));

async function broadcastPaketKeSemuaRouter(tenantId, namaPaket, rateLimit) {
  const routersRes = await db.query(
    'SELECT id, nama_router, host_url, api_user, api_pass, isolir_profile, sync_enabled FROM mikrotik_routers WHERE tenant_id = $1 AND sync_enabled = TRUE',
    [tenantId]
  );
  const results = [];
  for (const r of routersRes.rows) {
    const syncRes = await mt.syncPaketKeMikrotik({ namaPaket, rateLimit }, r);
    results.push({ router: r.nama_router, ok: syncRes.ok, error: syncRes.error || null });
  }
  return results;
}

// ================= PAKET LAYANAN =================
router.get('/paket', async (req, res) => {
  try {
    const result = await db.query(
      `SELECT p.*,
        (SELECT COUNT(*)::int FROM pelanggan pl WHERE pl.paket_id = p.id AND pl.status = 'Aktif') AS total_pelanggan
       FROM paket_layanan p WHERE p.tenant_id = $1 ORDER BY p.harga ASC, p.id ASC`,
      [req.user.tenant_id]
    );
    res.json({ ok: true, data: result.rows });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.post('/paket', requireRole('Super Admin', 'Admin Billing'), async (req, res) => {
  try {
    const nama_paket = String(req.body.nama_paket || '').trim();
    const kecepatan = String(req.body.kecepatan || '').trim();
    const harga = Number(req.body.harga || 0);
    const rate_limit = String(req.body.rate_limit || '').trim();
    const mikrotik_profile = String(req.body.mikrotik_profile || nama_paket).trim();
    const tipe_layanan = String(req.body.tipe_layanan || 'Broadband (Up To)').trim();
    const status = String(req.body.status || 'Aktif').trim();
    const keterangan = String(req.body.keterangan || req.body.deskripsi || '').trim();

    if (!nama_paket) {
      return res.status(400).json({ ok: false, error: 'Nama Paket wajib diisi.' });
    }

    let kodePaket = String(req.body.kode_paket || '').trim();
    if (!kodePaket) {
      const countRes = await db.query('SELECT COUNT(*)::int AS total FROM paket_layanan WHERE tenant_id = $1', [req.user.tenant_id]);
      kodePaket = 'PKT-' + String(countRes.rows[0].total + 1).padStart(3, '0');
    }

    const insert = await db.query(
      `INSERT INTO paket_layanan (tenant_id, kode_paket, nama_paket, kecepatan, harga, rate_limit, mikrotik_profile, tipe_layanan, status, keterangan)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
      [req.user.tenant_id, kodePaket, nama_paket, kecepatan, harga, rate_limit, mikrotik_profile, tipe_layanan, status, keterangan]
    );

    const syncResults = rate_limit
      ? await broadcastPaketKeSemuaRouter(req.user.tenant_id, mikrotik_profile, rate_limit)
      : [];

    res.json({ ok: true, message: 'Paket berhasil ditambahkan.', data: insert.rows[0], mikrotik_sync: syncResults });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.put('/paket/:id', requireRole('Super Admin', 'Admin Billing'), async (req, res) => {
  try {
    const id = Number(req.params.id);
    const existing = await db.query('SELECT * FROM paket_layanan WHERE id = $1 AND tenant_id = $2', [id, req.user.tenant_id]);
    if (existing.rows.length === 0) return res.status(404).json({ ok: false, error: 'Paket tidak ditemukan.' });

    const old = existing.rows[0];
    const kodeFinal = req.body.kode_paket ? String(req.body.kode_paket).trim() : old.kode_paket;
    const namaFinal = req.body.nama_paket ? String(req.body.nama_paket).trim() : old.nama_paket;
    const kecFinal = req.body.kecepatan !== undefined ? String(req.body.kecepatan).trim() : old.kecepatan;
    const hargaFinal = req.body.harga !== undefined ? Number(req.body.harga) : Number(old.harga);
    const rateFinal = req.body.rate_limit !== undefined ? String(req.body.rate_limit).trim() : old.rate_limit;
    const profFinal = req.body.mikrotik_profile ? String(req.body.mikrotik_profile).trim() : old.mikrotik_profile || namaFinal;
    const tipeFinal = req.body.tipe_layanan !== undefined ? String(req.body.tipe_layanan).trim() : (old.tipe_layanan || 'Broadband (Up To)');
    const statusFinal = req.body.status !== undefined ? String(req.body.status).trim() : (old.status || 'Aktif');
    const ketFinal = req.body.keterangan !== undefined ? String(req.body.keterangan).trim() : old.keterangan;

    await db.query(
      `UPDATE paket_layanan
       SET kode_paket = $1, nama_paket = $2, kecepatan = $3, harga = $4, rate_limit = $5,
           mikrotik_profile = $6, tipe_layanan = $7, status = $8, keterangan = $9
       WHERE id = $10 AND tenant_id = $11`,
      [kodeFinal, namaFinal, kecFinal, hargaFinal, rateFinal, profFinal, tipeFinal, statusFinal, ketFinal, id, req.user.tenant_id]
    );

    const syncResults = rateFinal ? await broadcastPaketKeSemuaRouter(req.user.tenant_id, profFinal, rateFinal) : [];
    res.json({ ok: true, message: 'Paket berhasil diperbarui.', mikrotik_sync: syncResults });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.delete('/paket/:id', requireRole('Super Admin'), async (req, res) => {
  try {
    const id = Number(req.params.id);
    const used = await db.query('SELECT COUNT(*)::int AS total FROM pelanggan WHERE paket_id = $1', [id]);
    if (used.rows[0].total > 0) {
      return res.status(400).json({ ok: false, error: `Paket sedang dipakai oleh ${used.rows[0].total} pelanggan.` });
    }
    await db.query('DELETE FROM paket_layanan WHERE id = $1 AND tenant_id = $2', [id, req.user.tenant_id]);
    res.json({ ok: true, message: 'Paket berhasil dihapus.' });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.post('/paket/import-mikrotik', requireRole('Super Admin', 'Admin Billing'), async (req, res) => {
  try {
    const routerId = req.body?.router_id ? Number(req.body.router_id) : null;
    const q = routerId
      ? 'SELECT * FROM mikrotik_routers WHERE id = $1 AND tenant_id = $2 LIMIT 1'
      : 'SELECT * FROM mikrotik_routers WHERE tenant_id = $1 ORDER BY is_primary DESC, id ASC LIMIT 1';
    const rRes = await db.query(q, routerId ? [routerId, req.user.tenant_id] : [req.user.tenant_id]);
    const routerRow = rRes.rows[0] || null;
    const cfgAktif = mt.getMikrotikConfigAktif(routerRow);

    const profiles = await mt.getDaftarProfileMikrotik(routerRow);
    const existingRes = await db.query(
      'SELECT id, kode_paket, nama_paket, mikrotik_profile, rate_limit FROM paket_layanan WHERE tenant_id = $1',
      [req.user.tenant_id]
    );
    const existingList = existingRes.rows;
    let totalCounter = existingList.length;

    const skipNames = new Set([
      'default',
      'default-encryption',
      String(cfgAktif.isolirProfile || 'PROFIL-ISOLIR').toLowerCase(),
    ]);

    let baru = 0;
    let diperbarui = 0;
    let dilewati = 0;

    for (const pr of profiles) {
      const profName = String(pr.name || '').trim();
      if (!profName || skipNames.has(profName.toLowerCase())) {
        dilewati++;
        continue;
      }

      const rateLimit = String(pr['rate-limit'] || '').trim();
      const found = existingList.find(
        (item) =>
          String(item.mikrotik_profile || '').trim() === profName ||
          String(item.nama_paket || '').trim() === profName
      );

      if (found) {
        await db.query(
          `UPDATE paket_layanan
           SET nama_paket = $1, mikrotik_profile = $2, rate_limit = $3
           WHERE id = $4 AND tenant_id = $5`,
          [profName, profName, rateLimit || found.rate_limit || '', found.id, req.user.tenant_id]
        );
        diperbarui++;
      } else {
        totalCounter += 1;
        const kodePaket = 'PKT-' + String(totalCounter).padStart(3, '0');
        await db.query(
          `INSERT INTO paket_layanan
           (tenant_id, kode_paket, nama_paket, kecepatan, harga, rate_limit, mikrotik_profile, tipe_layanan, status, keterangan)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            req.user.tenant_id,
            kodePaket,
            profName,
            profName,
            0,
            rateLimit,
            profName,
            'Broadband (Up To)',
            'Aktif',
            'Impor otomatis dari PPP Profile MikroTik',
          ]
        );
        baru++;
      }
    }

    res.json({
      ok: true,
      message: `Impor PPP Profile selesai: ${baru} paket baru ditambahkan, ${diperbarui} disinkronkan${dilewati ? `, ${dilewati} profil sistem dilewati` : ''}.`,
      summary: { baru, diperbarui, dilewati },
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.post('/paket/import-excel', requireRole('Super Admin', 'Admin Billing'), async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const mode = String(req.body.mode || 'insert').trim();
    const rows = Array.isArray(req.body.rows) ? req.body.rows : [];
    if (!rows.length) {
      return res.status(400).json({ ok: false, error: 'Data baris Excel kosong.' });
    }

    const existingRes = await db.query(
      'SELECT id, kode_paket, nama_paket, mikrotik_profile FROM paket_layanan WHERE tenant_id = $1',
      [tenantId]
    );
    const existing = existingRes.rows;
    let seq = existing.length;

    let inserted = 0;
    let updatedCount = 0;
    let skipped = 0;
    const errors = [];

    for (let idx = 0; idx < rows.length; idx++) {
      const r = rows[idx];
      const rowNum = idx + 2;
      const namaPaket = String(r.nama_paket || r.nama || '').trim();
      if (!namaPaket) {
        skipped++;
        errors.push(`Baris ${rowNum}: Nama Paket wajib diisi.`);
        continue;
      }
      const namaLow = namaPaket.toLowerCase();
      const kodeInput = String(r.kode_paket || '').trim();
      const profInput = String(r.mikrotik_profile || '').trim();

      const match = existing.find(
        (pk) =>
          String(pk.nama_paket || '').trim().toLowerCase() === namaLow ||
          (kodeInput && String(pk.kode_paket || '').trim().toLowerCase() === kodeInput.toLowerCase()) ||
          (profInput && String(pk.mikrotik_profile || '').trim().toLowerCase() === profInput.toLowerCase())
      );

      const kecepatan = String(r.kecepatan || r.kecepatan_mbps || '').trim();
      const hargaRaw = String(r.harga ?? r.harga_bulanan ?? 0).replace(/[^0-9.-]/g, '');
      const harga = Math.max(0, Number(hargaRaw) || 0);
      const rateLimit = String(r.rate_limit || '').trim();
      const mikrotikProfile = profInput || namaPaket;
      const tipeLayanan = String(r.tipe_layanan || 'Broadband (Up To)').trim() || 'Broadband (Up To)';
      const status = String(r.status || 'Aktif').trim() || 'Aktif';
      const keterangan = String(r.keterangan || r.deskripsi || '').trim();

      if (match) {
        if (mode === 'update') {
          await db.query(
            `UPDATE paket_layanan
                SET nama_paket = $1, kecepatan = $2, harga = $3, rate_limit = $4,
                    mikrotik_profile = $5, tipe_layanan = $6, status = $7, keterangan = $8
              WHERE id = $9 AND tenant_id = $10`,
            [namaPaket, kecepatan, harga, rateLimit, mikrotikProfile, tipeLayanan, status, keterangan, match.id, tenantId]
          );
          updatedCount++;
        } else {
          skipped++;
        }
        continue;
      }

      seq++;
      const kodePaket = kodeInput || 'PKT-' + String(seq).padStart(3, '0');
      const ins = await db.query(
        `INSERT INTO paket_layanan
           (tenant_id, kode_paket, nama_paket, kecepatan, harga, rate_limit, mikrotik_profile, tipe_layanan, status, keterangan)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING id, kode_paket, nama_paket, mikrotik_profile`,
        [tenantId, kodePaket, namaPaket, kecepatan, harga, rateLimit, mikrotikProfile, tipeLayanan, status, keterangan]
      );
      existing.push(ins.rows[0]);
      inserted++;
    }

    res.json({
      ok: true,
      message: `Impor Paket Excel selesai: ${inserted} baru ditambahkan, ${updatedCount} diperbarui, ${skipped} dilewati.`,
      summary: { inserted, updated: updatedCount, skipped },
      errors,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.get('/mikrotik-profiles', async (req, res) => {
  try {
    const routerId = req.query.router_id ? Number(req.query.router_id) : null;
    const q = routerId
      ? 'SELECT * FROM mikrotik_routers WHERE id = $1 AND tenant_id = $2 LIMIT 1'
      : 'SELECT * FROM mikrotik_routers WHERE tenant_id = $1 ORDER BY is_primary DESC, id ASC LIMIT 1';
    const rRes = await db.query(q, routerId ? [routerId, req.user.tenant_id] : [req.user.tenant_id]);
    const profiles = await mt.getDaftarProfileMikrotik(rRes.rows[0] || null);
    res.json({ ok: true, data: profiles });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// ================= INFRASTRUKTUR (SERVER / OLT, ODC, ODP) =================
router.get('/infra', async (req, res) => {
  try {
    const result = await db.query(
      `SELECT i.*,
        (SELECT COUNT(*)::int FROM pelanggan pl WHERE pl.odp_id = i.id AND pl.status != 'Putus') AS port_terpakai
       FROM infrastruktur i
       WHERE i.tenant_id = $1
       ORDER BY
         CASE UPPER(i.jenis)
           WHEN 'SERVER' THEN 1
           WHEN 'OLT' THEN 1
           WHEN 'ODC' THEN 2
           WHEN 'ODP' THEN 3
           ELSE 4
         END ASC,
         i.nama_perangkat ASC`,
      [req.user.tenant_id]
    );
    res.json({ ok: true, data: result.rows });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.post('/infra', requireRole('Super Admin', 'Admin Billing', 'Teknisi'), async (req, res) => {
  try {
    const jenis = String(req.body.jenis || 'ODP').trim().toUpperCase();
    const nama_perangkat = String(req.body.nama_perangkat || req.body.nama_infra || '').trim();
    const parent_uplink = String(req.body.parent_uplink || '').trim();
    const splitter_passive = String(req.body.splitter_passive || '').trim();
    const splitter_distribusi = String(req.body.splitter_distribusi || '').trim();
    const kapasitas_port = Number(req.body.kapasitas_port || 8);
    const koordinat = String(req.body.koordinat || req.body.koordinat_gps || '').trim();
    const lokasi = String(req.body.lokasi || req.body.keterangan || req.body.catatan || '').trim();
    const status = String(req.body.status || 'Aktif').trim();
    const keterangan = String(req.body.keterangan || req.body.catatan || req.body.lokasi || '').trim();

    if (!nama_perangkat) {
      return res.status(400).json({ ok: false, error: 'Nama Perangkat wajib diisi.' });
    }

    let kodeInfra = String(req.body.kode_infra || req.body.id_infra || '').trim();
    if (!kodeInfra) {
      const rand4 = Math.floor(1000 + Math.random() * 9000);
      kodeInfra = `${jenis}-${rand4}`;
    }

    const insert = await db.query(
      `INSERT INTO infrastruktur
       (tenant_id, kode_infra, jenis, nama_perangkat, parent_uplink, splitter_passive, splitter_distribusi, kapasitas_port, koordinat, lokasi, status, keterangan)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING *`,
      [
        req.user.tenant_id,
        kodeInfra,
        jenis,
        nama_perangkat,
        parent_uplink,
        splitter_passive,
        splitter_distribusi,
        kapasitas_port,
        koordinat,
        lokasi,
        status,
        keterangan,
      ]
    );
    res.json({ ok: true, message: 'Data infrastruktur berhasil ditambahkan.', data: insert.rows[0] });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.put('/infra/:id', requireRole('Super Admin', 'Admin Billing', 'Teknisi'), async (req, res) => {
  try {
    const id = Number(req.params.id);
    const tenantId = req.user.tenant_id;
    const existing = await db.query('SELECT * FROM infrastruktur WHERE id = $1 AND tenant_id = $2', [id, tenantId]);
    if (existing.rows.length === 0) return res.status(404).json({ ok: false, error: 'Perangkat tidak ditemukan.' });

    const old = existing.rows[0];
    const kodeFinal = req.body.kode_infra || req.body.id_infra ? String(req.body.kode_infra || req.body.id_infra).trim() : old.kode_infra;
    const jenisFinal = req.body.jenis ? String(req.body.jenis).trim().toUpperCase() : old.jenis;
    const namaFinal = req.body.nama_perangkat || req.body.nama_infra ? String(req.body.nama_perangkat || req.body.nama_infra).trim() : old.nama_perangkat;
    const parentFinal = req.body.parent_uplink !== undefined ? String(req.body.parent_uplink).trim() : old.parent_uplink;
    const passiveFinal = req.body.splitter_passive !== undefined ? String(req.body.splitter_passive).trim() : old.splitter_passive;
    const distFinal = req.body.splitter_distribusi !== undefined ? String(req.body.splitter_distribusi).trim() : old.splitter_distribusi;
    const portFinal = req.body.kapasitas_port !== undefined ? Number(req.body.kapasitas_port) : Number(old.kapasitas_port || 8);
    const koordRaw = req.body.koordinat !== undefined ? req.body.koordinat : req.body.koordinat_gps;
    const koordFinal = koordRaw !== undefined ? String(koordRaw).trim() : old.koordinat;
    const ketRaw = req.body.keterangan !== undefined ? req.body.keterangan : (req.body.catatan !== undefined ? req.body.catatan : req.body.lokasi);
    const ketFinal = ketRaw !== undefined ? String(ketRaw).trim() : old.keterangan;
    const statusFinal = req.body.status !== undefined ? String(req.body.status).trim() : old.status;

    const updated = await db.query(
      `UPDATE infrastruktur
       SET kode_infra = $1, jenis = $2, nama_perangkat = $3, parent_uplink = $4,
           splitter_passive = $5, splitter_distribusi = $6, kapasitas_port = $7,
           koordinat = $8, lokasi = $9, status = $10, keterangan = $11
       WHERE id = $12 AND tenant_id = $13
       RETURNING *`,
      [
        kodeFinal,
        jenisFinal,
        namaFinal,
        parentFinal,
        passiveFinal,
        distFinal,
        portFinal,
        koordFinal,
        ketFinal,
        statusFinal,
        ketFinal,
        id,
        tenantId,
      ]
    );

    // Sinkronisasi otomatis: jika nama perangkat berubah, perbarui parent_uplink perangkat turunan di infrastruktur
    if (old.nama_perangkat && namaFinal && old.nama_perangkat !== namaFinal) {
      const oldLabelWithKode = old.kode_infra ? `${old.nama_perangkat} (${old.kode_infra})` : old.nama_perangkat;
      const newLabelWithKode = kodeFinal ? `${namaFinal} (${kodeFinal})` : namaFinal;

      await db.query(
        `UPDATE infrastruktur
         SET parent_uplink = CASE
           WHEN parent_uplink = $1 THEN $2
           WHEN parent_uplink = $3 THEN $4
           ELSE parent_uplink
         END
         WHERE tenant_id = $5 AND (parent_uplink = $1 OR parent_uplink = $3)`,
        [oldLabelWithKode, newLabelWithKode, old.nama_perangkat, namaFinal, tenantId]
      );
    }

    // Sentuh timestamp pelanggan/PSB yang terhubung ke ODP ini
    const touchPlg = await db.query(
      'UPDATE pelanggan SET updated_at = NOW() WHERE odp_id = $1 AND tenant_id = $2 RETURNING id',
      [id, tenantId]
    );

    res.json({
      ok: true,
      message: `Data infrastruktur berhasil diperbarui${touchPlg.rowCount > 0 ? ` (${touchPlg.rowCount} data klien PSB ikut tersinkron)` : ''}.`,
      data: updated.rows[0],
      synced_pelanggan: touchPlg.rowCount,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.delete('/infra/:id', requireRole('Super Admin'), async (req, res) => {
  try {
    const id = Number(req.params.id);
    const used = await db.query('SELECT COUNT(*)::int AS total FROM pelanggan WHERE odp_id = $1', [id]);
    if (used.rows[0].total > 0) {
      return res.status(400).json({ ok: false, error: `Perangkat masih terhubung ke ${used.rows[0].total} pelanggan.` });
    }
    await db.query('DELETE FROM infrastruktur WHERE id = $1 AND tenant_id = $2', [id, req.user.tenant_id]);
    res.json({ ok: true, message: 'Data infrastruktur berhasil dihapus.' });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

module.exports = router;