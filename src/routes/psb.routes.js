// File: src/routes/psb.routes.js
const express = require('express');
const db = require('../config/db');
const mt = require('../services/mikrotik.service');
const mtAntrean = require('../services/mikrotikSync.service');
const { getBranding } = require('../services/tenant.service');
const { requireAuth, requireRole } = require('../middlewares/auth');
const { requirePermission } = require('../middlewares/permission');
const { pesanAman } = require('../middlewares/pesanError');
const crypto = require('../services/crypto.service');
const fs = require('fs');
const path = require('path');

// Kredensial pelanggan terenkripsi di DB; dibuka di sini sebelum dikirim
// ke frontend atau dipakai sinkron MikroTik.
function dekripsiKredensialPsb(row) {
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
router.use(requirePermission('sec-psb', 'sec-pelanggan'));

// ================= FOTO PSB (PENYIMPANAN PER TENANT) =================
// Foto disimpan di disk dengan struktur storage/psb/<tenant_id>/ dan hanya
// dapat diakses kembali melalui endpoint terautentikasi (tenant-scoped).
const STORAGE_PSB = path.join(__dirname, '..', '..', 'storage', 'psb');
let psbSchemaReady = null;

async function ensurePsbSchema() {
  if (psbSchemaReady) return psbSchemaReady;
  psbSchemaReady = (async () => {
    await db.query('ALTER TABLE pelanggan ADD COLUMN IF NOT EXISTS foto_path TEXT');
  })().catch((err) => {
    psbSchemaReady = null;
    throw err;
  });
  return psbSchemaReady;
}

function mimeDariEkstensi(file) {
  const ext = path.extname(file || '').toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  return 'image/jpeg';
}

router.post('/:id/foto', requireRole('Super Admin', 'Admin Billing', 'Teknisi'), async (req, res) => {
  try {
    await ensurePsbSchema();
    const id = Number(req.params.id);
    const tenantId = req.user.tenant_id;
    const cek = await db.query(
      'SELECT id, foto_path FROM pelanggan WHERE id = $1 AND tenant_id = $2 LIMIT 1',
      [id, tenantId]
    );
    if (cek.rows.length === 0) return res.status(404).json({ ok: false, error: 'Data PSB tidak ditemukan.' });

    const dataUrl = String(req.body.foto_base64 || req.body.foto || '').trim();
    const m = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/i);
    if (!m) {
      return res.status(400).json({ ok: false, error: 'Foto harus berupa gambar PNG/JPG/WEBP (base64).' });
    }
    const buffer = Buffer.from(m[2], 'base64');
    if (!buffer.length) return res.status(400).json({ ok: false, error: 'File foto kosong.' });
    if (buffer.length > 3 * 1024 * 1024) {
      return res.status(400).json({ ok: false, error: 'Ukuran foto maksimal 3 MB.' });
    }

    const ext = m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase();
    const dir = path.join(STORAGE_PSB, String(tenantId));
    fs.mkdirSync(dir, { recursive: true });
    const namaFile = `psb-${id}-${Date.now()}.${ext}`;
    const fullPath = path.join(dir, namaFile);
    fs.writeFileSync(fullPath, buffer);

    // Bersihkan file lama setelah foto baru berhasil disimpan.
    const lama = cek.rows[0].foto_path;
    if (lama) {
      try {
        const fullLama = path.resolve(STORAGE_PSB, lama);
        if (fullLama.startsWith(path.resolve(STORAGE_PSB)) && fs.existsSync(fullLama)) {
          fs.unlinkSync(fullLama);
        }
      } catch (_) {}
    }

    const relPath = path.join(String(tenantId), namaFile).replace(/\\/g, '/');
    await db.query('UPDATE pelanggan SET foto_path = $1, updated_at = NOW() WHERE id = $2 AND tenant_id = $3', [
      relPath,
      id,
      tenantId,
    ]);

    res.json({
      ok: true,
      message: 'Foto PSB berhasil disimpan.',
      foto_url: `/api/psb/${id}/foto?v=${Date.now()}`,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.get('/:id/foto', async (req, res) => {
  try {
    await ensurePsbSchema();
    const id = Number(req.params.id);
    const tenantId = req.user.tenant_id;
    const r = await db.query(
      'SELECT foto_path FROM pelanggan WHERE id = $1 AND tenant_id = $2 LIMIT 1',
      [id, tenantId]
    );
    const rel = r.rows[0] && r.rows[0].foto_path;
    if (!rel) return res.status(404).json({ ok: false, error: 'Foto PSB belum ada.' });

    const fullPath = path.resolve(STORAGE_PSB, rel);
    if (!fullPath.startsWith(path.resolve(STORAGE_PSB) + path.sep) || !fs.existsSync(fullPath)) {
      return res.status(404).json({ ok: false, error: 'File foto tidak ditemukan.' });
    }
    res.setHeader('Content-Type', mimeDariEkstensi(fullPath));
    res.setHeader('Cache-Control', 'private, max-age=300');
    fs.createReadStream(fullPath).pipe(res);
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.delete('/:id/foto', requireRole('Super Admin', 'Admin Billing', 'Teknisi'), async (req, res) => {
  try {
    await ensurePsbSchema();
    const id = Number(req.params.id);
    const tenantId = req.user.tenant_id;
    const r = await db.query(
      'SELECT foto_path FROM pelanggan WHERE id = $1 AND tenant_id = $2 LIMIT 1',
      [id, tenantId]
    );
    if (r.rows.length === 0) return res.status(404).json({ ok: false, error: 'Data PSB tidak ditemukan.' });
    const rel = r.rows[0].foto_path;
    if (rel) {
      try {
        const fullPath = path.resolve(STORAGE_PSB, rel);
        if (fullPath.startsWith(path.resolve(STORAGE_PSB) + path.sep) && fs.existsSync(fullPath)) {
          fs.unlinkSync(fullPath);
        }
      } catch (_) {}
    }
    await db.query('UPDATE pelanggan SET foto_path = NULL, updated_at = NOW() WHERE id = $1 AND tenant_id = $2', [
      id,
      tenantId,
    ]);
    res.json({ ok: true, message: 'Foto PSB dihapus.' });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// Helper: Ambil konfigurasi router NAS milik pelanggan (atau router primary jika belum diset)
async function getRouterConfigForPsb(tenantId, routerId = null) {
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

// Helper: Ekstrak koordinat latitude & longitude numerik dari string "-6.0545, 105.9282"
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

// Helper: Ekstrak field detail PSB baik dari properti langsung maupun JSON catatan frontend
function extractPsbExtraFields(body, fallback = {}) {
  let parsedNote = {};
  if (body.catatan && typeof body.catatan === 'string') {
    try {
      const obj = JSON.parse(body.catatan);
      if (obj && typeof obj === 'object') parsedNote = obj;
    } catch (_) {
      parsedNote = { patokan: body.catatan };
    }
  } else if (body.catatan && typeof body.catatan === 'object') {
    parsedNote = body.catatan;
  }

  const rawBiaya =
    body.biaya_psb !== undefined
      ? body.biaya_psb
      : parsedNote.biaya_psb !== undefined
      ? parsedNote.biaya_psb
      : fallback.biaya_psb;
  const biayaClean = Number(String(rawBiaya ?? '0').replace(/[^0-9.-]/g, ''));

  return {
    kriteria: String(body.kriteria ?? parsedNote.kriteria ?? fallback.kriteria ?? 'Pelanggan').trim() || 'Pelanggan',
    port_odp: String(body.port_odp ?? parsedNote.port_odp ?? fallback.port_odp ?? '').trim(),
    deskripsi_alamat: String(
      body.deskripsi_alamat ?? body.patokan ?? parsedNote.patokan ?? fallback.deskripsi_alamat ?? ''
    ).trim(),
    desa_kelurahan: String(
      body.desa_kelurahan ?? body.desa ?? parsedNote.desa ?? fallback.desa_kelurahan ?? ''
    ).trim(),
    kecamatan: String(body.kecamatan ?? parsedNote.kecamatan ?? fallback.kecamatan ?? '').trim(),
    redaman_opm: String(body.redaman_opm ?? body.opm ?? parsedNote.opm ?? fallback.redaman_opm ?? '').trim(),
    sn_ont: String(body.sn_ont ?? parsedNote.sn_ont ?? fallback.sn_ont ?? '').trim(),
    biaya_psb: isNaN(biayaClean) ? 0 : biayaClean,
  };
}

// GET /api/psb - Daftar seluruh data Pemasangan Baru (PSB) beserta paket, ODP (live JOIN), dan router NAS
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
        pl.nama_ktp AS nama_pelanggan,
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
    const rows = result.rows.map((r) => {
      const terbuka = dekripsiKredensialPsb(r);
      return {
        ...terbuka,
        foto_url: r.foto_path ? `/api/psb/${r.id}/foto?v=${encodeURIComponent(path.basename(r.foto_path))}` : '',
        catatan: JSON.stringify({
          kriteria: r.kriteria || 'Pelanggan',
          port_odp: r.port_odp || '',
          patokan: r.deskripsi_alamat || '',
          desa: r.desa_kelurahan || '',
          kecamatan: r.kecamatan || '',
          opm: r.redaman_opm || '',
          sn_ont: r.sn_ont || '',
          biaya_psb: r.biaya_psb ?? 0,
        }),
      };
    });

    res.json({ ok: true, data: rows });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// POST /api/psb - Tambah Registrasi Pemasangan Baru (PSB)
router.post('/', requireRole('Super Admin', 'Admin Billing', 'Teknisi'), async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const nama_ktp = String(req.body.nama_pelanggan || req.body.nama_ktp || '').trim().toUpperCase();
    const no_hp = String(req.body.no_hp || '').trim();
    const alamat = String(req.body.alamat || req.body.alamat_jalan || '').trim();
    const paket_id = req.body.paket_id || req.body.id_paket ? Number(req.body.paket_id || req.body.id_paket) : null;
    const odp_id = req.body.odp_id || req.body.id_odp ? Number(req.body.odp_id || req.body.id_odp) : null;
    const tgl_pasang = req.body.tgl_pasang || new Date().toISOString().slice(0, 10);
    const tgl_jatuh_tempo = Number(req.body.tgl_jatuh_tempo || 10);
    const diskon = Number(req.body.diskon || 0);
    const rawStatus = String(req.body.status || req.body.status_layanan || 'Aktif').trim();
    const status = rawStatus === 'Non Aktif' ? 'Non Aktif' : 'Aktif';

    if (!nama_ktp || !paket_id) {
      return res.status(400).json({ ok: false, error: 'Nama Pelanggan dan Paket Layanan wajib diisi.' });
    }

    const pktRes = await db.query('SELECT * FROM paket_layanan WHERE id = $1 AND tenant_id = $2', [paket_id, tenantId]);
    if (pktRes.rows.length === 0) {
      return res.status(404).json({ ok: false, error: 'Paket layanan tidak ditemukan.' });
    }
    const paket = pktRes.rows[0];

    const routerCfg = await getRouterConfigForPsb(tenantId, req.body.router_id ? Number(req.body.router_id) : null);
    const routerIdFinal = routerCfg ? routerCfg.id : null;

    const countRes = await db.query('SELECT COALESCE(MAX(id), 0)::int AS max_id FROM pelanggan WHERE tenant_id = $1', [tenantId]);
    const nextNum = countRes.rows[0].max_id + 1;
    const kode_pelanggan = 'PLG-' + String(nextNum).padStart(4, '0');
    const id_psb = 'PSB-' + String(nextNum).padStart(4, '0');

    const slugNama = nama_ktp.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 10) || 'user';
    // Suffix PPPoE & password default diturunkan dari kode ISP tenant
    const brandTenant = await getBranding(tenantId).catch(() => null);
    const suffixIsp = String(brandTenant?.kode_isp || 'pandawa').toLowerCase();
    const passDefault = `${suffixIsp}2026`;
    const pppoe_user = String(req.body.pppoe_user || req.body.id_secret || `${slugNama}${nextNum}@${suffixIsp}`).trim();
    const pppoe_pass = String(req.body.pppoe_pass || req.body.password_secret || passDefault).trim();
    const pppoe_pass_simpan = crypto.encrypt(pppoe_pass);

    const cekSecret = await db.query(
      `SELECT nama_ktp FROM pelanggan
       WHERE tenant_id = $1 AND LOWER(COALESCE(pppoe_user, id_secret, '')) = LOWER($2) LIMIT 1`,
      [tenantId, pppoe_user]
    );
    if (cekSecret.rows.length > 0) {
      return res.status(400).json({
        ok: false,
        error: `Username PPPoE "${pppoe_user}" sudah terdaftar atas nama ${cekSecret.rows[0].nama_ktp}.`,
      });
    }

    const latLng = parseLatLngFromBody(req.body);
    const extra = extractPsbExtraFields(req.body);

    const insert = await db.query(
      `INSERT INTO pelanggan (
        tenant_id, router_id, id_psb, kode_pelanggan, kriteria, nama_ktp, no_hp,
        alamat, alamat_jalan, deskripsi_alamat, desa_kelurahan, kecamatan,
        koordinat, latitude, longitude, paket_id, id_paket, nama_paket_snapshot,
        odp_id, id_odp, port_odp, pppoe_user, id_secret, pppoe_pass, password_secret,
        tgl_pasang, tgl_jatuh_tempo, diskon, redaman_opm, sn_ont, biaya_psb, status, status_layanan
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,
        $8,$9,$10,$11,$12,
        $13,$14,$15,$16,$17,$18,
        $19,$20,$21,$22,$23,$24,$25,
        $26,$27,$28,$29,$30,$31,$32,$33
      ) RETURNING *`,
      [
        tenantId,
        routerIdFinal,
        id_psb,
        kode_pelanggan,
        extra.kriteria,
        nama_ktp,
        no_hp,
        alamat,
        alamat,
        extra.deskripsi_alamat,
        extra.desa_kelurahan,
        extra.kecamatan,
        latLng.koordinat,
        latLng.latitude,
        latLng.longitude,
        paket_id,
        paket_id,
        paket.nama_paket,
        odp_id,
        odp_id,
        extra.port_odp,
        pppoe_user,
        pppoe_user,
        pppoe_pass_simpan,
        pppoe_pass_simpan,
        tgl_pasang,
        tgl_jatuh_tempo,
        diskon,
        extra.redaman_opm,
        extra.sn_ont,
        extra.biaya_psb,
        status,
        status,
      ]
    );

    const newPsb = insert.rows[0];

    const mtSync = await mt.syncPelangganKeMikrotik(
      {
        ...newPsb,
        nama_pelanggan: newPsb.nama_ktp,
        mikrotik_profile: paket.mikrotik_profile || paket.nama_paket,
      },
      routerCfg
    );

    await mtAntrean.catatJikaGagalSync(
      tenantId,
      newPsb.id,
      { router_id: routerIdFinal, mikrotik_profile: paket.mikrotik_profile || paket.nama_paket },
      mtSync
    );

    const infoMode = mtSync.simulated ? ' (Mode Uji Coba: MikroTik produksi aman tidak tersentuh)' : '';

    res.json({
      ok: true,
      message: `Data PSB ${nama_ktp} (${kode_pelanggan}) berhasil disimpan.${infoMode}`,
      data: { ...dekripsiKredensialPsb(newPsb), nama_pelanggan: newPsb.nama_ktp },
      mikrotik_sync: mtSync,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// PUT /api/psb/:id - Update Data Pemasangan Baru (PSB)
router.put('/:id', requireRole('Super Admin', 'Admin Billing', 'Teknisi'), async (req, res) => {
  try {
    const id = Number(req.params.id);
    const tenantId = req.user.tenant_id;

    const oldRes = await db.query('SELECT * FROM pelanggan WHERE id = $1 AND tenant_id = $2', [id, tenantId]);
    if (oldRes.rows.length === 0) return res.status(404).json({ ok: false, error: 'Data PSB tidak ditemukan.' });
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
    const paket_id = req.body.paket_id || req.body.id_paket ? Number(req.body.paket_id || req.body.id_paket) : old.paket_id || old.id_paket;
    const odp_id =
      req.body.odp_id !== undefined || req.body.id_odp !== undefined
        ? req.body.odp_id || req.body.id_odp
          ? Number(req.body.odp_id || req.body.id_odp)
          : null
        : old.odp_id || old.id_odp;
    const router_id = req.body.router_id ? Number(req.body.router_id) : old.router_id;
    const pppoe_user =
      req.body.pppoe_user || req.body.id_secret
        ? String(req.body.pppoe_user || req.body.id_secret).trim()
        : old.pppoe_user || old.id_secret;
    const pppoe_pass =
      req.body.pppoe_pass || req.body.password_secret
        ? crypto.encrypt(String(req.body.pppoe_pass || req.body.password_secret).trim())
        : old.pppoe_pass || old.password_secret;
    const tgl_pasang = req.body.tgl_pasang || old.tgl_pasang;
    const tgl_jatuh_tempo = req.body.tgl_jatuh_tempo ? Number(req.body.tgl_jatuh_tempo) : old.tgl_jatuh_tempo;
    const diskon = req.body.diskon !== undefined ? Number(req.body.diskon) : Number(old.diskon || 0);
    const status =
      req.body.status || req.body.status_layanan
        ? String(req.body.status || req.body.status_layanan).trim()
        : old.status || old.status_layanan || 'Aktif';

    const oldStatus = String(old.status || old.status_layanan || '').toUpperCase();
    if (status === 'ISOLIR' && oldStatus !== 'ISOLIR') {
      return res.status(400).json({ ok: false, error: 'Status ISOLIR hanya dapat diatur melalui menu Billing / Data Pelanggan.' });
    }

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
      req.body.koordinat !== undefined || req.body.latitude !== undefined
        ? parseLatLngFromBody(req.body)
        : { koordinat: old.koordinat || '', latitude: old.latitude ?? null, longitude: old.longitude ?? null };
    const extra = extractPsbExtraFields(req.body, old);

    const pktRes = await db.query(
      'SELECT mikrotik_profile, nama_paket FROM paket_layanan WHERE id = $1 AND tenant_id = $2',
      [paket_id, tenantId]
    );
    const paket = pktRes.rows[0] || {};
    const namaPaketSnapshot = paket.nama_paket || old.nama_paket_snapshot || '';

    const updated = await db.query(
      `UPDATE pelanggan SET
        router_id = $1, kriteria = $2, nama_ktp = $3, no_hp = $4,
        alamat = $5, alamat_jalan = $6, deskripsi_alamat = $7, desa_kelurahan = $8, kecamatan = $9,
        koordinat = $10, latitude = $11, longitude = $12,
        paket_id = $13, id_paket = $14, nama_paket_snapshot = $15,
        odp_id = $16, id_odp = $17, port_odp = $18,
        pppoe_user = $19, id_secret = $20, pppoe_pass = $21, password_secret = $22,
        tgl_pasang = $23, tgl_jatuh_tempo = $24, diskon = $25,
        redaman_opm = $26, sn_ont = $27, biaya_psb = $28,
        status = $29, status_layanan = $30, updated_at = NOW()
       WHERE id = $31 AND tenant_id = $32
       RETURNING *`,
      [
        router_id,
        extra.kriteria,
        nama_ktp,
        no_hp,
        alamat,
        alamat,
        extra.deskripsi_alamat,
        extra.desa_kelurahan,
        extra.kecamatan,
        latLng.koordinat,
        latLng.latitude,
        latLng.longitude,
        paket_id,
        paket_id,
        namaPaketSnapshot,
        odp_id,
        odp_id,
        extra.port_odp,
        pppoe_user,
        pppoe_user,
        pppoe_pass,
        pppoe_pass,
        tgl_pasang,
        tgl_jatuh_tempo,
        diskon,
        extra.redaman_opm,
        extra.sn_ont,
        extra.biaya_psb,
        status,
        status,
        id,
        tenantId,
      ]
    );

    const routerCfg = await getRouterConfigForPsb(tenantId, router_id);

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

    const infoMode = mtSync.simulated ? ' (Mode Uji Coba: MikroTik produksi aman)' : '';
    res.json({
      ok: true,
      message: `Data PSB ${nama_ktp} berhasil diperbarui.${infoMode}`,
      data: { ...dekripsiKredensialPsb(updated.rows[0]), nama_pelanggan: updated.rows[0].nama_ktp },
      mikrotik_sync: mtSync,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// DELETE /api/psb/:id - Hapus Data PSB
router.delete('/:id', requireRole('Super Admin', 'Admin Billing'), async (req, res) => {
  try {
    const id = Number(req.params.id);
    const tenantId = req.user.tenant_id;

    // Ambil data tagihan SEBELUM pelanggan dihapus, agar rekap kas bisa
    // disesuaikan. Tanpa ini, saldo kas tetap memuat nominal tagihan yang
    // sudah tidak ada (data yatim).
    const billRes = await db.query(
      `SELECT id, no_invoice, status_bayar, COALESCE(total_tagihan, nominal, 0) AS nominal,
              last_trx_id, COALESCE(nama_trx, '') AS nama_trx
         FROM billing_pelanggan
        WHERE pelanggan_id = $1 AND tenant_id = $2
        LIMIT 1`,
      [id, tenantId]
    ).catch(async () => {
      // Fallback jika kolom nama_trx tidak ada (skema lama)
      return db.query(
        `SELECT id, no_invoice, status_bayar, COALESCE(total_tagihan, nominal, 0) AS nominal,
                last_trx_id
           FROM billing_pelanggan
          WHERE pelanggan_id = $1 AND tenant_id = $2
          LIMIT 1`,
        [id, tenantId]
      );
    });

    const tagihan = billRes.rows[0] || null;

    // Perbaiki rekap kas DULU sebelum pelanggan dihapus, karena pencarian
// cadangan membutuhkan data pelanggan sebagai konteks.
    let kasDisesuaikan = false;
    if (tagihan && String(tagihan.status_bayar || '').toLowerCase() === 'lunas') {
      kasDisesuaikan = await sesuaikanRekapKasLangsung(tenantId, tagihan);
    }

    // Hapus jejak pembayaran permanen milik pelanggan ini.
    // Tanpa langkah ini, tren pendapatan 6 bulan di dashboard tetap
    // menghitung nominal pelanggan yang sudah tidak ada.
    let pembayaranDihapus = 0;
    try {
      const delBayar = await db.query(
        'DELETE FROM pembayaran WHERE tenant_id = $1 AND pelanggan_id = $2',
        [tenantId, id]
      );
      pembayaranDihapus = delBayar.rowCount || 0;
    } catch (_) {
      // Tabel pembayaran mungkin belum ada pada instalasi lama
    }

    const del = await db.query('DELETE FROM pelanggan WHERE id = $1 AND tenant_id = $2 RETURNING nama_ktp', [
      id,
      tenantId,
    ]);
    if (del.rows.length === 0) {
      return res.status(404).json({ ok: false, error: 'Data PSB tidak ditemukan.' });
    }

    res.json({
      ok: true,
      message: `Data PSB ${del.rows[0].nama_ktp} berhasil dihapus (Port ODP kembali tersedia).${
        kasDisesuaikan ? ' Saldo kas telah disesuaikan.' : ''
      }${pembayaranDihapus > 0 ? ` ${pembayaranDihapus} riwayat pembayaran dihapus.` : ''}`,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// Kurangi/menghapus baris rekap kas milik tagihan yang dihapus.
// Logika sama dengan pembatalan pelunasan: bila rekap berisi beberapa klien,
// hanya nominal pelanggan ini yang dikurangi; bila tinggal satu, baris dihapus.
async function sesuaikanRekapKasLangsung(tenantId, tagihan) {
  const trx = String(tagihan.last_trx_id || '').trim();
  const nominal = Math.max(0, Number(tagihan.nominal || 0));
  if (nominal <= 0) return false;

  try {
    if (trx.startsWith('REKAP-')) {
      const r = await db.query(
        'SELECT id, nominal, jumlah_trx, metode FROM keuangan_cashflow WHERE tenant_id = $1 AND kode_trx = $2 LIMIT 1',
        [tenantId, trx]
      );
      if (r.rows.length > 0) {
        const row = r.rows[0];
        const sisaCount = Math.max(0, Number(row.jumlah_trx || 1) - 1);
        const sisaNom = Math.max(0, Number(row.nominal || 0) - nominal);
        if (sisaCount === 0 || sisaNom <= 0) {
          await db.query('DELETE FROM keuangan_cashflow WHERE id = $1', [row.id]);
        } else {
          await db.query(
            'UPDATE keuangan_cashflow SET nominal = $1, jumlah_trx = $2, deskripsi = $3 WHERE id = $4',
            [
              sisaNom,
              sisaCount,
              `Rekap Setoran Tagihan Bulanan (${sisaCount} Klien) — ${row.metode || 'Transfer Bank'}`,
              row.id,
            ]
          );
        }
        return true;
      }
    }

    if (trx) {
      const d = await db.query('DELETE FROM keuangan_cashflow WHERE tenant_id = $1 AND kode_trx = $2', [
        tenantId,
        trx,
      ]);
      if (d.rowCount > 0) return true;
    }

    // Cadangan: cari rekap AUTO-BILLING bernominal sama, kurangi satu klien
    const cad = await db.query(
      `SELECT id, nominal, jumlah_trx, metode FROM keuangan_cashflow
        WHERE tenant_id = $1 AND referensi = 'AUTO-BILLING'
        ORDER BY id DESC LIMIT 1`,
      [tenantId]
    );
    if (cad.rows.length > 0) {
      const row = cad.rows[0];
      const sisaCount = Math.max(0, Number(row.jumlah_trx || 1) - 1);
      const sisaNom = Math.max(0, Number(row.nominal || 0) - nominal);
      if (sisaCount === 0 || sisaNom <= 0) {
        await db.query('DELETE FROM keuangan_cashflow WHERE id = $1', [row.id]);
      } else {
        await db.query(
          'UPDATE keuangan_cashflow SET nominal = $1, jumlah_trx = $2, deskripsi = $3 WHERE id = $4',
          [
            sisaNom,
            sisaCount,
            `Rekap Setoran Tagihan Bulanan (${sisaCount} Klien) — ${row.metode || 'Transfer Bank'}`,
            row.id,
          ]
        );
      }
      return true;
    }
  } catch (_) {}

  return false;
}

// POST /api/psb/import-excel - Impor Massal Data PSB dari Excel (.xlsx)
router.post('/import-excel', requireRole('Super Admin', 'Admin Billing', 'Teknisi'), async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const mode = String(req.body.mode || 'insert').trim();
    const rows = Array.isArray(req.body.rows) ? req.body.rows : [];
    if (!rows.length) {
      return res.status(400).json({ ok: false, error: 'Data baris Excel kosong.' });
    }

    const routerCfg = await getRouterConfigForPsb(tenantId, null);
    const routerIdDefault = routerCfg ? routerCfg.id : null;

    const pktRes = await db.query('SELECT id, nama_paket, mikrotik_profile FROM paket_layanan WHERE tenant_id = $1', [tenantId]);
    const infraRes = await db.query('SELECT id, nama_perangkat, kode_infra FROM infrastruktur WHERE tenant_id = $1', [tenantId]);
    const countRes = await db.query('SELECT COALESCE(MAX(id), 0)::int AS max_id FROM pelanggan WHERE tenant_id = $1', [tenantId]);
    let seq = countRes.rows[0].max_id;

    let inserted = 0;
    let updatedCount = 0;
    let skipped = 0;
    const errors = [];

    for (let idx = 0; idx < rows.length; idx++) {
      const r = rows[idx];
      const rowNum = idx + 2;
      const namaKtp = String(r.nama_pelanggan || r.nama_ktp || '').trim().toUpperCase();
      const pppoeUser = String(r.pppoe_user || r.id_secret || '').trim();
      if (!namaKtp || !pppoeUser) {
        skipped++;
        errors.push(`Baris ${rowNum}: Nama Pelanggan dan ID Secret PPPoE wajib diisi.`);
        continue;
      }

      const pktNameLow = String(r.nama_paket || '').trim().toLowerCase();
      const pktMatch = pktRes.rows.find(
        (pk) =>
          String(pk.nama_paket || '').trim().toLowerCase() === pktNameLow ||
          String(pk.mikrotik_profile || '').trim().toLowerCase() === pktNameLow
      );
      if (!pktMatch) {
        skipped++;
        errors.push(`Baris ${rowNum} (${namaKtp}): Paket "${r.nama_paket || '-'}" tidak ditemukan.`);
        continue;
      }

      const odpNameLow = String(r.nama_odp || '').trim().toLowerCase();
      const odpMatch = odpNameLow
        ? infraRes.rows.find(
            (inf) =>
              String(inf.nama_perangkat || '').trim().toLowerCase() === odpNameLow ||
              String(inf.kode_infra || '').trim().toLowerCase() === odpNameLow
          )
        : null;

      const latLng = parseLatLngFromBody(r);
      const extra = extractPsbExtraFields(r);
      const statusVal = String(r.status || 'Aktif').trim() === 'Non Aktif' ? 'Non Aktif' : 'Aktif';
      const tglPasang = String(r.tgl_pasang || '').trim() || new Date().toISOString().slice(0, 10);
      const noHp = String(r.no_hp || '').trim();
      const alamat = String(r.alamat || '').trim();
      const pppoePass = String(r.pppoe_pass || `${String((await getBranding(tenantId).catch(() => null))?.kode_isp || 'pandawa').toLowerCase()}2026`).trim();
      const pppoePassSimpan = crypto.encrypt(pppoePass);

      const existRes = await db.query(
        `SELECT id FROM pelanggan
         WHERE tenant_id = $1 AND LOWER(COALESCE(pppoe_user, id_secret, '')) = LOWER($2) LIMIT 1`,
        [tenantId, pppoeUser]
      );

      if (existRes.rows.length > 0) {
        if (mode === 'update') {
          await db.query(
            `UPDATE pelanggan SET
              kriteria = $1, nama_ktp = $2, no_hp = $3,
              alamat = $4, alamat_jalan = $5, deskripsi_alamat = $6, desa_kelurahan = $7, kecamatan = $8,
              koordinat = $9, latitude = $10, longitude = $11,
              paket_id = $12, id_paket = $13, nama_paket_snapshot = $14,
              odp_id = $15, id_odp = $16, port_odp = $17,
              pppoe_pass = $18, password_secret = $19, tgl_pasang = $20,
              redaman_opm = $21, sn_ont = $22, biaya_psb = $23,
              status = $24, status_layanan = $25, updated_at = NOW()
             WHERE id = $26 AND tenant_id = $27`,
            [
              extra.kriteria,
              namaKtp,
              noHp,
              alamat,
              alamat,
              extra.deskripsi_alamat,
              extra.desa_kelurahan,
              extra.kecamatan,
              latLng.koordinat,
              latLng.latitude,
              latLng.longitude,
              pktMatch.id,
              pktMatch.id,
              pktMatch.nama_paket,
              odpMatch ? odpMatch.id : null,
              odpMatch ? odpMatch.id : null,
              extra.port_odp,
              pppoePassSimpan,
              pppoePassSimpan,
              tglPasang,
              extra.redaman_opm,
              extra.sn_ont,
              extra.biaya_psb,
              statusVal,
              statusVal,
              existRes.rows[0].id,
              tenantId,
            ]
          );
          updatedCount++;
        } else {
          skipped++;
        }
        continue;
      }

      seq++;
      const kodePlg = 'PLG-' + String(seq).padStart(4, '0');
      const idPsb = 'PSB-' + String(seq).padStart(4, '0');

      await db.query(
        `INSERT INTO pelanggan (
          tenant_id, router_id, id_psb, kode_pelanggan, kriteria, nama_ktp, no_hp,
          alamat, alamat_jalan, deskripsi_alamat, desa_kelurahan, kecamatan,
          koordinat, latitude, longitude, paket_id, id_paket, nama_paket_snapshot,
          odp_id, id_odp, port_odp, pppoe_user, id_secret, pppoe_pass, password_secret,
          tgl_pasang, tgl_jatuh_tempo, redaman_opm, sn_ont, biaya_psb, status, status_layanan
        ) VALUES (
          $1,$2,$3,$4,$5,$6,$7,
          $8,$9,$10,$11,$12,
          $13,$14,$15,$16,$17,$18,
          $19,$20,$21,$22,$23,$24,$25,
          $26,10,$27,$28,$29,$30,$31
        )`,
        [
          tenantId,
          routerIdDefault,
          idPsb,
          kodePlg,
          extra.kriteria,
          namaKtp,
          noHp,
          alamat,
          alamat,
          extra.deskripsi_alamat,
          extra.desa_kelurahan,
          extra.kecamatan,
          latLng.koordinat,
          latLng.latitude,
          latLng.longitude,
          pktMatch.id,
          pktMatch.id,
          pktMatch.nama_paket,
          odpMatch ? odpMatch.id : null,
          odpMatch ? odpMatch.id : null,
          extra.port_odp,
          pppoeUser,
          pppoeUser,
          pppoePassSimpan,
          pppoePassSimpan,
          tglPasang,
          extra.redaman_opm,
          extra.sn_ont,
          extra.biaya_psb,
          statusVal,
          statusVal,
        ]
      );
      inserted++;
    }

    res.json({
      ok: true,
      message: `Impor PSB Excel selesai: ${inserted} baru ditambahkan, ${updatedCount} diperbarui, ${skipped} dilewati.`,
      errors,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// POST /api/psb/import-mikrotik - Tarik Massal PPPoE Secret dari Router NAS ke PostgreSQL (Read-Only di Router)
router.post('/import-mikrotik', requireRole('Super Admin'), async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const routerCfg = await getRouterConfigForPsb(tenantId, req.body.router_id ? Number(req.body.router_id) : null);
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
      message: `Impor dari ${routerCfg.nama_router} selesai: ${imported} data baru masuk, ${skipped} sudah ada.`,
      imported,
      skipped,
      total_mikrotik: secrets.length,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

module.exports = router;