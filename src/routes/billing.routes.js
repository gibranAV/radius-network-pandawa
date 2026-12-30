// File: src/routes/billing.routes.js
const express = require('express');
const db = require('../config/db');
const mt = require('../services/mikrotik.service');
const mtAntrean = require('../services/mikrotikSync.service');
const waGateway = require('../services/waGateway.service');
const { getBranding } = require('../services/tenant.service');
const _crypto = require('../services/crypto.service');
const {
  ensureBillingSchema,
  getTodayWibIso,
  normalizeDateIsoWib,
  hitungHariTelatWib,
  generateTagihanBulanan,
  prosesAutoIsolirHarian,
} = require('../services/cron.service');
const { requireAuth, requireRole } = require('../middlewares/auth');
const { requirePermission } = require('../middlewares/permission');
const { pesanAman } = require('../middlewares/pesanError');
const { jagaGanda } = require('../middlewares/jagaGanda');

const router = express.Router();
router.use(requireAuth);
router.use(requirePermission('sec-billing', 'sec-keuangan'));

function extractNamaPelanggan(pl) {
  if (!pl || typeof pl !== 'object') return '-';
  const direct =
    pl.nama_klien ||
    pl.nama ||
    pl.nama_pelanggan ||
    pl.nama_lengkap ||
    pl.nama_pemohon ||
    pl.nama_customer ||
    pl.name ||
    pl.full_name;
  if (direct && String(direct).trim() && String(direct).trim() !== '-') {
    return String(direct).trim();
  }
  const excluded = new Set(['nama_paket', 'nama_odp', 'nama_router', 'nama_area', 'nama_desa', 'nama_kecamatan']);
  for (const key of Object.keys(pl)) {
    const kl = key.toLowerCase();
    if (!excluded.has(kl) && (kl.startsWith('nama') || kl.endsWith('_name'))) {
      const val = String(pl[key] || '').trim();
      if (val && val !== '-') return val;
    }
  }
  return '-';
}

function extractPppoeUser(pl) {
  return String(pl.pppoe_user || pl.id_secret || pl.username_pppoe || '-').trim();
}

function extractPppoePass(pl) {
  return String(_crypto.decrypt(pl.pppoe_pass || pl.password_pppoe || pl.password || '')).trim();
}

function extractKodePelanggan(pl) {
  return String(pl.kode_pelanggan || pl.id_psb || `PLG-${pl.id}`).trim();
}

function extractStatusPelanggan(pl) {
  return String(pl.status || pl.status_layanan || 'Aktif').trim();
}

async function getRouterUntukPelanggan(routerId, tenantId) {
  if (routerId) {
    const r = await db.query('SELECT * FROM mikrotik_routers WHERE id = $1 AND tenant_id = $2 LIMIT 1', [
      routerId,
      tenantId,
    ]);
    if (r.rows.length > 0) return r.rows[0];
  }
  const primary = await db.query('SELECT * FROM mikrotik_routers WHERE tenant_id = $1 ORDER BY is_primary DESC LIMIT 1', [
    tenantId,
  ]);
  return primary.rows[0] || null;
}

async function catatJikaSyncGagalBilling(tenantId, plg, pk, hasil) {
  if (hasil && hasil.ok) return;
  await mtAntrean.catatJikaGagalSync(
    tenantId,
    plg.id,
    {
      router_id: plg.router_id || null,
      mikrotik_profile:
        (pk && (pk.mikrotik_profile || pk.nama_paket || pk.nama)) ||
        plg.mikrotik_profile ||
        plg.paket ||
        '',
    },
    hasil
  );
}

async function syncStatusPelangganDanMikrotik(plg, pk, statusBaru, izinkanDariNonaktif = false) {
  const statusSekarang = extractStatusPelanggan(plg);
  const isSaatIniNonaktif = statusSekarang === 'Non Aktif' || statusSekarang === 'Nonaktif';

  if (isSaatIniNonaktif && !izinkanDariNonaktif && statusBaru !== 'Non Aktif') {
    return { skipped: true, reason: 'Pelanggan berstatus Non Aktif.' };
  }

  if (statusSekarang !== statusBaru) {
    const hasUpdatedAt = Object.prototype.hasOwnProperty.call(plg, 'updated_at');
    if (hasUpdatedAt) {
      await db.query('UPDATE pelanggan SET status = $1, updated_at = NOW() WHERE id = $2 AND tenant_id = $3', [
        statusBaru,
        plg.id,
        plg.tenant_id,
      ]);
    } else {
      await db.query('UPDATE pelanggan SET status = $1 WHERE id = $2 AND tenant_id = $3', [
        statusBaru,
        plg.id,
        plg.tenant_id,
      ]);
    }
  }

  const pppoeUser = extractPppoeUser(plg);
  if (!pppoeUser || pppoeUser === '-') {
    return { ok: true, skipped: true };
  }

  const router = await getRouterUntukPelanggan(plg.router_id, plg.tenant_id);
  if (!router) {
    return { ok: false, error: 'NAS Router MikroTik belum dikonfigurasi.' };
  }

  const namaPaket = String(
    (pk && (pk.mikrotik_profile || pk.nama_paket || pk.nama)) || plg.mikrotik_profile || plg.paket || ''
  ).trim();

  if (statusBaru === 'Aktif') {
    const profilIsolir = String(router.isolir_profile || 'PROFIL-ISOLIR').trim();
    if (!namaPaket || (profilIsolir && namaPaket.toLowerCase().includes(profilIsolir.toLowerCase()))) {
      throw new Error(
        `Paket pelanggan (${namaPaket || 'Kosong'}) tidak valid untuk pemulihan karena masih mengarah ke Profile Isolir.`
      );
    }
  }

  return mt.syncPelangganKeMikrotik(
    {
      kode_pelanggan: extractKodePelanggan(plg),
      nama_pelanggan: extractNamaPelanggan(plg),
      pppoe_user: pppoeUser,
      pppoe_pass: extractPppoePass(plg),
      status: statusBaru,
      mikrotik_profile: namaPaket,
    },
    router
  );
}

// ============================================================
// SCHEMA & HELPER AUTO-REKAP KEUANGAN (SKALA RIBUAN KLIEN)
// ============================================================
let keuanganSchemaReady = false;

async function ensureKeuanganSchema() {
  if (keuanganSchemaReady) return;
  await db.query(`
    CREATE TABLE IF NOT EXISTS keuangan_cashflow (
      id SERIAL PRIMARY KEY,
      tenant_id INTEGER NOT NULL,
      kode_trx VARCHAR(50),
      tanggal DATE NOT NULL DEFAULT CURRENT_DATE,
      jenis VARCHAR(20) NOT NULL,
      kategori VARCHAR(120) NOT NULL,
      deskripsi TEXT,
      nominal NUMERIC(15, 2) NOT NULL DEFAULT 0,
      metode VARCHAR(60) DEFAULT 'Transfer Bank',
      referensi VARCHAR(100) DEFAULT '-',
      dicatat_oleh VARCHAR(100) DEFAULT '-',
      sumber VARCHAR(30) DEFAULT 'MANUAL',
      jumlah_trx INTEGER DEFAULT 1,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
  `);

  await db.query(`
    ALTER TABLE keuangan_cashflow
      ADD COLUMN IF NOT EXISTS metode VARCHAR(60) DEFAULT 'Transfer Bank',
      ADD COLUMN IF NOT EXISTS referensi VARCHAR(100) DEFAULT '-',
      ADD COLUMN IF NOT EXISTS dicatat_oleh VARCHAR(100) DEFAULT '-',
      ADD COLUMN IF NOT EXISTS sumber VARCHAR(30) DEFAULT 'MANUAL',
      ADD COLUMN IF NOT EXISTS jumlah_trx INTEGER DEFAULT 1;
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS keuangan_piutang (
      id SERIAL PRIMARY KEY,
      tenant_id INTEGER NOT NULL,
      kode_pk VARCHAR(40),
      tipe_pihak VARCHAR(30) NOT NULL,
      nama_pihak VARCHAR(150) NOT NULL,
      no_hp VARCHAR(40) DEFAULT '-',
      keterangan TEXT NOT NULL,
      total_nominal NUMERIC(15, 2) NOT NULL DEFAULT 0,
      sudah_dibayar NUMERIC(15, 2) NOT NULL DEFAULT 0,
      sisa_tagihan NUMERIC(15, 2) NOT NULL DEFAULT 0,
      tgl_transaksi DATE NOT NULL DEFAULT CURRENT_DATE,
      jatuh_tempo DATE NULL,
      status VARCHAR(30) NOT NULL DEFAULT 'Belum Lunas',
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
  `);

  await db.query(`
    CREATE INDEX IF NOT EXISTS idx_keu_cf_tenant_tgl ON keuangan_cashflow (tenant_id, tanggal DESC);
    CREATE INDEX IF NOT EXISTS idx_keu_cf_kode ON keuangan_cashflow (tenant_id, kode_trx);
    CREATE INDEX IF NOT EXISTS idx_keu_pk_tenant ON keuangan_piutang (tenant_id, id DESC);
  `);

  keuanganSchemaReady = true;
}

async function syncBillingToCashflow(tenantId, { tanggal, nominal, metode = 'Transfer Bank', dicatat_oleh = 'Sistem Billing' }) {
  await ensureKeuanganSchema();
  const tgl = String(tanggal || getTodayWibIso()).slice(0, 10);
  const nom = Math.max(0, Number(nominal) || 0);
  if (nom <= 0) return '';

  const metodeClean = String(metode || 'Transfer Bank').trim() || 'Transfer Bank';
  const metodeSlug = metodeClean.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || 'KAS';
  const kodeRekap = `REKAP-${tgl.replace(/-/g, '')}-${metodeSlug}`;

  const existing = await db.query(
    `SELECT id, nominal, jumlah_trx FROM keuangan_cashflow WHERE tenant_id = $1 AND kode_trx = $2 LIMIT 1`,
    [tenantId, kodeRekap]
  );

  if (existing.rows.length > 0) {
    const row = existing.rows[0];
    const newNom = Number(row.nominal || 0) + nom;
    const newCount = Number(row.jumlah_trx || 1) + 1;
    const deskripsiBaru = `Rekap Setoran Tagihan Bulanan (${newCount} Klien) — ${metodeClean}`;
    await db.query(
      `UPDATE keuangan_cashflow
       SET nominal = $1, jumlah_trx = $2, deskripsi = $3, dicatat_oleh = $4
       WHERE id = $5`,
      [newNom, newCount, deskripsiBaru, dicatat_oleh, row.id]
    );
  } else {
    const deskripsiBaru = `Rekap Setoran Tagihan Bulanan (1 Klien) — ${metodeClean}`;
    await db.query(
      `INSERT INTO keuangan_cashflow (
        tenant_id, kode_trx, tanggal, jenis, kategori, deskripsi,
        nominal, metode, referensi, dicatat_oleh, sumber, jumlah_trx
      ) VALUES ($1, $2, $3, 'MASUK', 'Pembayaran Tagihan Bulanan', $4, $5, $6, 'AUTO-BILLING', $7, 'BILLING_REKAP', 1)`,
      [tenantId, kodeRekap, tgl, deskripsiBaru, nom, metodeClean, dicatat_oleh]
    );
  }

  return kodeRekap;
}

async function hapusCashflowPembatalan(tenantId, lastTrxId, updatedAtMs, plg, nominalBatal = 0) {
  await ensureKeuanganSchema();
  const trxTarget = String(lastTrxId || '').trim();

  // 1. Jika tercatat pada baris Rekap Harian Billing (REKAP-YYYYMMDD-METODE)
  if (trxTarget.startsWith('REKAP-')) {
    const rekapRes = await db.query(
      'SELECT id, nominal, jumlah_trx, metode FROM keuangan_cashflow WHERE tenant_id = $1 AND kode_trx = $2 LIMIT 1',
      [tenantId, trxTarget]
    );
    if (rekapRes.rows.length > 0) {
      const row = rekapRes.rows[0];
      const sisaCount = Math.max(0, Number(row.jumlah_trx || 1) - 1);
      const sisaNom = Math.max(0, Number(row.nominal || 0) - Math.max(0, Number(nominalBatal) || 0));

      if (sisaCount === 0 || sisaNom <= 0) {
        await db.query('DELETE FROM keuangan_cashflow WHERE id = $1', [row.id]);
      } else {
        const deskripsiBaru = `Rekap Setoran Tagihan Bulanan (${sisaCount} Klien) — ${row.metode || 'Transfer Bank'}`;
        await db.query(
          'UPDATE keuangan_cashflow SET nominal = $1, jumlah_trx = $2, deskripsi = $3 WHERE id = $4',
          [sisaNom, sisaCount, deskripsiBaru, row.id]
        );
      }
      return true;
    }
  }

  // 2. Kompatibilitas transaksi satuan lama (TRX-xxxxx)
  if (trxTarget) {
    const del = await db.query('DELETE FROM keuangan_cashflow WHERE tenant_id = $1 AND kode_trx = $2', [
      tenantId,
      trxTarget,
    ]);
    if (del.rowCount > 0) return true;
  }

  let tglFilter = '';
  const tsNum = Number(updatedAtMs);
  if (!isNaN(tsNum) && tsNum > 0) {
    tglFilter = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(tsNum));
  }

  const namaKlien = extractNamaPelanggan(plg);
  const params = [tenantId, `%${namaKlien}%`];
  let dateCond = '';
  if (tglFilter) {
    params.push(tglFilter);
    dateCond = `AND tanggal = $${params.length}`;
  }

  const findOld = await db.query(
    `SELECT id FROM keuangan_cashflow
     WHERE tenant_id = $1 AND jenis = 'MASUK'
       AND kategori IN ('Pembayaran Tagihan Bulanan', 'Tagihan Internet')
       AND deskripsi ILIKE $2 ${dateCond}
     ORDER BY id DESC LIMIT 1`,
    params
  );

  if (findOld.rows.length > 0) {
    await db.query('DELETE FROM keuangan_cashflow WHERE id = $1', [findOld.rows[0].id]);
    return true;
  }
  return false;
}

// ============================================================
// GET /api/billing
// ============================================================
router.get('/', async (req, res) => {
  try {
    await ensureBillingSchema();
    const tenantId = req.user.tenant_id;
    const todayWib = getTodayWibIso();

    const [plgRes, pktRes, infRes, billRes] = await Promise.all([
      db.query('SELECT * FROM pelanggan WHERE tenant_id = $1 ORDER BY id DESC', [tenantId]),
      db.query('SELECT * FROM paket_layanan WHERE tenant_id = $1', [tenantId]).catch(() => ({ rows: [] })),
      db.query('SELECT * FROM infrastruktur WHERE tenant_id = $1', [tenantId]).catch(() => ({ rows: [] })),
      db.query(
        'SELECT DISTINCT ON (pelanggan_id) * FROM billing_pelanggan WHERE tenant_id = $1 ORDER BY pelanggan_id, id DESC',
        [tenantId]
      ),
    ]);

    const pktMap = new Map();
    for (const pk of pktRes.rows) pktMap.set(Number(pk.id), pk);

    const infMap = new Map();
    for (const inf of infRes.rows) infMap.set(Number(inf.id), inf);

    const billMap = new Map();
    for (const b of billRes.rows) billMap.set(Number(b.pelanggan_id), b);

    const merged = plgRes.rows.map((pl) => {
      const pk = pktMap.get(Number(pl.paket_id)) || {};
      const inf = infMap.get(Number(pl.odp_id)) || {};
      const b = billMap.get(Number(pl.id)) || null;

      const namaPaket = String(pk.nama_paket || pk.nama || pl.paket || '-').trim();
      const namaOdp = String(inf.nama_odp || inf.nama_perangkat || inf.nama || pl.odp || '-').trim();
      const isProfileIsolir = namaPaket.toLowerCase().includes('isolir');
      const isFreedom = String(pl.kriteria || '').trim().toLowerCase() === 'freedom';
      const hargaPaket = Number(pk.harga || pk.harga_paket || pl.harga_paket || 0);
      const diskonPlg = Number(pl.diskon || 0);
      const defaultHarga = isFreedom || isProfileIsolir ? 0 : Math.max(0, hargaPaket - diskonPlg);

      const rawTglPasang = pl.tgl_pasang || pl.tanggal_pasang || pl.created_at;
      const tglPasangStr = normalizeDateIsoWib(rawTglPasang);

      let defaultTgl = parseInt(pl.tgl_jatuh_tempo || pl.tgl_fixed, 10);
      if (isNaN(defaultTgl) || defaultTgl < 1 || defaultTgl > 28) {
        defaultTgl = 10;
      }

      const isConfirmed = b ? b.jatuh_tempo_confirmed !== false : false;
      const tipe = b ? String(b.tipe_billing || 'Anniversary Billing') : 'Anniversary Billing';
      const parsedFixed = b ? parseInt(b.tgl_fixed, 10) : NaN;
      const tFixed = !isNaN(parsedFixed) && parsedFixed >= 1 && parsedFixed <= 28 ? String(parsedFixed) : String(defaultTgl);

      const tAnniv = b ? normalizeDateIsoWib(b.tgl_anniversary) : '';

      const nominal = isFreedom ? 0 : b ? Number(b.total_tagihan ?? b.nominal ?? 0) : defaultHarga;
      const isGratis = nominal <= 0;
      const savedStatusRaw = b ? String(b.status_bayar || 'Belum Bayar').trim() : 'Belum Bayar';
      const savedStatus =
        savedStatusRaw.toUpperCase() === 'LUNAS'
          ? 'Lunas'
          : savedStatusRaw.toUpperCase() === 'ISOLIR'
          ? 'Isolir'
          : savedStatusRaw.toUpperCase() === 'NONAKTIF'
          ? 'Nonaktif'
          : 'Belum Bayar';

      const statusLayananPlg = extractStatusPelanggan(pl);
      const isNonaktif =
        statusLayananPlg === 'Non Aktif' || statusLayananPlg === 'Nonaktif' || savedStatus === 'Nonaktif';

      const hariTelat = isConfirmed ? hitungHariTelatWib(tipe, tFixed, tAnniv, todayWib) : 0;
      let finalStatus = isNonaktif
        ? 'Nonaktif'
        : isFreedom
        ? 'Lunas'
        : !isConfirmed
        ? 'Perlu Jatuh Tempo'
        : isGratis
        ? 'Lunas'
        : savedStatus;
      let kenaIsolirOtomatis = false;

      if (isConfirmed && !isNonaktif && !isGratis && finalStatus !== 'Lunas') {
        if (hariTelat > 1 || savedStatus === 'Isolir' || statusLayananPlg.toUpperCase() === 'ISOLIR') {
          finalStatus = 'Isolir';
          kenaIsolirOtomatis = hariTelat > 1;
        }
      }

      return {
        billing_id: b ? b.id : null,
        pelanggan_id: pl.id,
        id_psb: extractKodePelanggan(pl),
        id_secret: extractPppoeUser(pl),
        nama: extractNamaPelanggan(pl),
        no_hp: pl.no_hp || pl.no_wa || '',
        alamat: pl.alamat || '-',
        paket: namaPaket,
        odp: namaOdp,
        port: pl.port_odp || pl.port || '-',
        tgl_pasang: tglPasangStr,
        status_layanan: statusLayananPlg,
        is_nonaktif: isNonaktif,
        jatuh_tempo_confirmed: isConfirmed,
        tipe_billing: tipe,
        tgl_fixed: tFixed,
        tgl_anniversary: tAnniv,
        nominal,
        is_gratis: isGratis,
        saved_status: isFreedom ? 'Lunas' : savedStatus,
        status_bayar: finalStatus,
        hari_telat: hariTelat,
        kena_isolir_otomatis: kenaIsolirOtomatis,
        updated_at: b ? String(b.updated_at_ms || '') : '',
        last_trx_id: b ? String(b.last_trx_id || '') : '',
        no_invoice: b ? b.no_invoice || '' : '',
      };
    });

    res.json({ ok: true, data: merged });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// POST /api/billing/setup-klien - Wajib inisialisasi Tanggal PSB, Siklus & Tanggal Jatuh Tempo oleh Admin
router.post('/setup-klien', requireRole('Super Admin', 'Admin Billing'), async (req, res) => {
  try {
    await ensureBillingSchema();
    const tenantId = req.user.tenant_id;
    const pelangganId = Number(req.body.pelanggan_id);
    if (!pelangganId) return res.status(400).json({ ok: false, error: 'ID Pelanggan tidak valid.' });

    const plgRes = await db.query('SELECT * FROM pelanggan WHERE id = $1 AND tenant_id = $2 LIMIT 1', [
      pelangganId,
      tenantId,
    ]);
    if (plgRes.rows.length === 0) return res.status(404).json({ ok: false, error: 'Pelanggan tidak ditemukan.' });
    const plg = plgRes.rows[0];

    // Klien Freedom adalah akses gratis: tidak boleh dibuatkan tagihan.
    if (String(plg.kriteria || '').trim().toLowerCase() === 'freedom') {
      await db.query('DELETE FROM billing_pelanggan WHERE tenant_id = $1 AND pelanggan_id = $2', [
        tenantId,
        pelangganId,
      ]);
      return res.json({
        ok: true,
        message: `Pelanggan ${extractNamaPelanggan(plg)} berkriteria Freedom (gratis) — tidak dibuatkan tagihan.`,
      });
    }

    const tipeBilling =
      req.body.tipe_billing === 'Fixed Billing' ? 'Fixed Billing' : 'Anniversary Billing';
    const tglPasangInput = normalizeDateIsoWib(req.body.tgl_pasang);

    const parsedFixedInput = parseInt(req.body.tgl_fixed, 10);
    const tglFixedNum =
      !isNaN(parsedFixedInput) && parsedFixedInput >= 1 && parsedFixedInput <= 28
        ? parsedFixedInput
        : Math.min(28, Math.max(1, parseInt(plg.tgl_jatuh_tempo, 10) || 10));

    const tglAnnivInput = normalizeDateIsoWib(req.body.tgl_anniversary);

    if (tipeBilling === 'Anniversary Billing' && !tglAnnivInput) {
      return res.status(400).json({ ok: false, error: 'Tanggal Jatuh Tempo wajib diisi terlebih dahulu.' });
    }
    if (tipeBilling === 'Fixed Billing' && (!parsedFixedInput || parsedFixedInput < 1 || parsedFixedInput > 28)) {
      return res.status(400).json({ ok: false, error: 'Tanggal Jatuh Tempo Bulanan (1–28) wajib diisi.' });
    }

    const todayWib = getTodayWibIso();
    const periodeAktif = todayWib.slice(0, 7);
    const nowStamp = String(Date.now());
    const jatuhTempoIso =
      tipeBilling === 'Anniversary Billing'
        ? tglAnnivInput
        : `${periodeAktif}-${String(tglFixedNum).padStart(2, '0')}`;

    if (tglPasangInput && Object.prototype.hasOwnProperty.call(plg, 'tgl_pasang')) {
      await db.query('UPDATE pelanggan SET tgl_pasang = $1, tgl_jatuh_tempo = $2 WHERE id = $3 AND tenant_id = $4', [
        tglPasangInput,
        tglFixedNum,
        pelangganId,
        tenantId,
      ]);
    } else if (Object.prototype.hasOwnProperty.call(plg, 'tgl_jatuh_tempo')) {
      await db.query('UPDATE pelanggan SET tgl_jatuh_tempo = $1 WHERE id = $2 AND tenant_id = $3', [
        tglFixedNum,
        pelangganId,
        tenantId,
      ]);
    }

    const existingRes = await db.query(
      'SELECT * FROM billing_pelanggan WHERE pelanggan_id = $1 AND tenant_id = $2 ORDER BY id DESC LIMIT 1',
      [pelangganId, tenantId]
    );

    if (existingRes.rows.length > 0) {
      const ex = existingRes.rows[0];
      await db.query(
        `UPDATE billing_pelanggan
         SET tipe_billing = $1,
             tgl_fixed = $2,
             tgl_anniversary = $3,
             jatuh_tempo = $4,
             jatuh_tempo_confirmed = TRUE,
             updated_at_ms = $5
         WHERE id = $6`,
        [
          tipeBilling,
          tglFixedNum,
          tipeBilling === 'Anniversary Billing' ? tglAnnivInput : null,
          jatuhTempoIso,
          nowStamp,
          ex.id,
        ]
      );
    } else {
      let harga = 0;
      if (plg.paket_id) {
        const pkRes = await db.query('SELECT * FROM paket_layanan WHERE id = $1 AND tenant_id = $2 LIMIT 1', [
          plg.paket_id,
          tenantId,
        ]);
        if (pkRes.rows.length > 0) {
          const pk = pkRes.rows[0];
          const isIso = String(pk.nama_paket || pk.nama || '').toLowerCase().includes('isolir');
          harga = isIso ? 0 : Number(pk.harga || pk.harga_paket || 0);
        }
      }
      const diskon = Number(plg.diskon || 0);
      const total = Math.max(0, harga - diskon);
      const noInv = `INV-${todayWib.replace(/-/g, '')}-${String(pelangganId).padStart(4, '0')}`;

      await db.query(
        `INSERT INTO billing_pelanggan (
          tenant_id, no_invoice, pelanggan_id, periode, nominal, diskon, total_tagihan,
          jatuh_tempo, status_bayar, tipe_billing, tgl_fixed, tgl_anniversary,
          jatuh_tempo_confirmed, updated_at_ms, last_trx_id
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'Belum Bayar', $9, $10, $11, TRUE, $12, '')`,
        [
          tenantId,
          noInv,
          pelangganId,
          periodeAktif,
          harga,
          diskon,
          total,
          jatuhTempoIso,
          tipeBilling,
          tglFixedNum,
          tipeBilling === 'Anniversary Billing' ? tglAnnivInput : null,
          nowStamp,
        ]
      );
    }

    res.json({
      ok: true,
      message: `Data & jatuh tempo ${extractNamaPelanggan(plg)} berhasil diterapkan.`,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// POST /api/billing/save
router.post('/save', requireRole('Super Admin', 'Admin Billing'), async (req, res) => {
  try {
    await ensureBillingSchema();
    const tenantId = req.user.tenant_id;
    const pelangganId = Number(req.body.pelanggan_id);
    if (!pelangganId) return res.status(400).json({ ok: false, error: 'ID Pelanggan tidak valid.' });

    const plgRes = await db.query('SELECT * FROM pelanggan WHERE id = $1 AND tenant_id = $2 LIMIT 1', [
      pelangganId,
      tenantId,
    ]);
    if (plgRes.rows.length === 0) return res.status(404).json({ ok: false, error: 'Pelanggan tidak ditemukan.' });
    const plg = plgRes.rows[0];

    // Klien Freedom adalah akses gratis: tidak ditagih dan tagihan lama dibersihkan.
    if (String(plg.kriteria || '').trim().toLowerCase() === 'freedom') {
      await db.query('DELETE FROM billing_pelanggan WHERE tenant_id = $1 AND pelanggan_id = $2', [
        tenantId,
        pelangganId,
      ]);
      return res.json({
        ok: true,
        conflict: false,
        message: `Pelanggan ${extractNamaPelanggan(plg)} berkriteria Freedom (gratis) — tagihan dihapus, tidak ditagih.`,
      });
    }

    let pk = {};
    if (plg.paket_id) {
      const pkRes = await db.query('SELECT * FROM paket_layanan WHERE id = $1 AND tenant_id = $2 LIMIT 1', [
        plg.paket_id,
        tenantId,
      ]);
      if (pkRes.rows.length > 0) pk = pkRes.rows[0];
    }

    const namaKlien = extractNamaPelanggan(plg);

    const tipeBilling =
      req.body.tipe_billing === 'Fixed Billing' ? 'Fixed Billing' : 'Anniversary Billing';
    const parsedFixedInput = parseInt(req.body.tgl_fixed, 10);
    const tglFixedNum =
      !isNaN(parsedFixedInput) && parsedFixedInput >= 1 && parsedFixedInput <= 28
        ? parsedFixedInput
        : Math.min(28, Math.max(1, parseInt(plg.tgl_jatuh_tempo, 10) || 10));

    const tglAnnivRaw = normalizeDateIsoWib(req.body.tgl_anniversary);
    const tglAnniversary =
      tipeBilling === 'Anniversary Billing' && tglAnnivRaw ? tglAnnivRaw : null;
    const statusBayar = String(req.body.status_bayar || 'Belum Bayar').trim();
    const clientUpdatedAt = String(req.body.expected_updated_at || '').trim();
    const nowStamp = String(Date.now());
    const todayWib = getTodayWibIso();
    const periodeAktif = todayWib.slice(0, 7);

    const existingRes = await db.query(
      'SELECT * FROM billing_pelanggan WHERE pelanggan_id = $1 AND tenant_id = $2 ORDER BY id DESC LIMIT 1',
      [pelangganId, tenantId]
    );
    const existing = existingRes.rows[0] || null;

    // Nominal final: pakai nilai kiriman; jika kosong, jatuh ke tagihan tersimpan
    // atau harga paket agar pelunasan tidak tercatat 0 tanpa sengaja.
    let nominalBersih = Math.max(0, Number(String(req.body.nominal || 0).replace(/[^0-9]/g, '')));
    if (!nominalBersih) {
      const dariTagihan = Number(existing ? existing.total_tagihan || existing.nominal : 0);
      const dariPaket = Number(pk.harga_bulanan || pk.harga || 0);
      nominalBersih = Math.max(0, dariTagihan || dariPaket);
    }
    const serverUpdatedAt = existing ? String(existing.updated_at_ms || '').trim() : '';

    if (existing && serverUpdatedAt && clientUpdatedAt && clientUpdatedAt !== serverUpdatedAt) {
      return res.json({
        ok: true,
        conflict: true,
        message:
          'Data tagihan pelanggan ini baru saja diperbarui oleh perangkat/admin lain. Tampilan telah disinkronkan dengan data terbaru.',
      });
    }

    const statusSebelumnyaRaw = existing ? String(existing.status_bayar || '').trim() : '';
    const wasLunas = statusSebelumnyaRaw.toLowerCase() === 'lunas';
    const nominalSebelumnya = existing ? Number(existing.total_tagihan ?? existing.nominal ?? 0) : nominalBersih;

    // Pengaman klik ganda: aksi pelunasan hanya boleh diproses sekali.
    // Klaim dilakukan dengan UPDATE atomik sehingga dua permintaan yang
    // masuk bersamaan tidak bisa sama-sama mencatat pembayaran.
    const aksiBayar = req.body.aksi_bayar === true;
    if (aksiBayar && existing) {
      if (wasLunas) {
        return res.json({
          ok: true,
          sudahLunas: true,
          message: 'Tagihan ini sudah lunas. Tidak ada perubahan yang dicatat.',
        });
      }
      const klaim = await db.query(
        `UPDATE billing_pelanggan SET updated_at_ms = $2
          WHERE id = $1 AND UPPER(COALESCE(status_bayar, '')) <> 'LUNAS'
          RETURNING id`,
        [existing.id, nowStamp]
      );
      if (klaim.rowCount === 0) {
        return res.json({
          ok: true,
          sudahLunas: true,
          message: 'Tagihan ini sudah lunas. Tidak ada perubahan yang dicatat.',
        });
      }
    }

    let lastTrxId = existing ? String(existing.last_trx_id || '').trim() : '';
    const noInvoice =
      String(req.body.no_invoice || '').trim() ||
      (existing && existing.no_invoice) ||
      `INV-${todayWib.replace(/-/g, '')}-${Math.floor(1000 + Math.random() * 9000)}`;

    const jatuhTempoIso =
      tipeBilling === 'Anniversary Billing' && tglAnniversary
        ? tglAnniversary
        : `${periodeAktif}-${String(tglFixedNum).padStart(2, '0')}`;

    let mikrotikInfo = null;
    let cashflowUpdated = false;

    if (statusBayar === 'Nonaktif') {
      mikrotikInfo = await syncStatusPelangganDanMikrotik(plg, pk, 'Non Aktif', true);
      await catatJikaSyncGagalBilling(tenantId, plg, pk, mikrotikInfo);
    } else if (statusBayar === 'Lunas') {
      mikrotikInfo = await syncStatusPelangganDanMikrotik(plg, pk, 'Aktif', Boolean(req.body.izinkan_aktifkan_kembali));
      await catatJikaSyncGagalBilling(tenantId, plg, pk, mikrotikInfo);

      const wajibCatatKas =
        req.body.catat_keuangan === true || (!wasLunas && req.body.catat_keuangan !== false);

      if (wajibCatatKas && nominalBersih > 0) {
        const metodeBayar = String(req.body.metode_bayar || 'Transfer Bank').trim();
        const kodeRekap = await syncBillingToCashflow(tenantId, {
          tanggal: todayWib,
          nominal: nominalBersih,
          metode: metodeBayar,
          dicatat_oleh: req.user.nama || req.user.username,
        });
        lastTrxId = kodeRekap;
        cashflowUpdated = true;

        // Catat pembayaran permanen (tidak pernah di-reset siklus bulanan)
        if (!wasLunas) {
          await db.query(
            `INSERT INTO pembayaran
               (tenant_id, pelanggan_id, billing_id, no_invoice, periode, nominal,
                metode, no_referensi, dicatat_oleh, keterangan)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
            [
              tenantId,
              pelangganId,
              existing ? existing.id : null,
              noInvoice,
              periodeAktif,
              nominalBersih,
              metodeBayar,
              kodeRekap || '',
              req.user.nama || req.user.username,
              'Pelunasan tagihan',
            ]
          );
        }
      }
    } else if (statusBayar === 'Belum Bayar' || statusBayar === 'Isolir') {
      if (statusBayar === 'Isolir') {
        mikrotikInfo = await syncStatusPelangganDanMikrotik(plg, pk, 'ISOLIR', false);
        await catatJikaSyncGagalBilling(tenantId, plg, pk, mikrotikInfo);
      }
      if (wasLunas) {
        cashflowUpdated = await hapusCashflowPembatalan(
          tenantId,
          lastTrxId,
          serverUpdatedAt,
          plg,
          nominalSebelumnya || nominalBersih
        );
        lastTrxId = '';

        // Tandai pembayaran terakhir sebagai dibatalkan (jejak tetap tersimpan)
        await db.query(
          `UPDATE pembayaran
              SET dibatalkan = TRUE,
                  dibatalkan_pada = NOW(),
                  dibatalkan_oleh = $1
            WHERE id = (
              SELECT id FROM pembayaran
               WHERE tenant_id = $2 AND pelanggan_id = $3 AND dibatalkan = FALSE
               ORDER BY tgl_bayar DESC, id DESC
               LIMIT 1
            )`,
          [req.user.nama || req.user.username, tenantId, pelangganId]
        ).catch(() => {});
      }
    }

    if (existing) {
      await db.query(
        `UPDATE billing_pelanggan
         SET no_invoice = $1, periode = $2, nominal = $3, diskon = 0, total_tagihan = $3,
             jatuh_tempo = $4, status_bayar = $5::varchar, tipe_billing = $6, tgl_fixed = $7,
             tgl_anniversary = $8, jatuh_tempo_confirmed = TRUE, updated_at_ms = $9, last_trx_id = $10,
             tgl_bayar = CASE WHEN $5::text = 'Lunas' THEN NOW() ELSE tgl_bayar END,
             metode_bayar = COALESCE($11, metode_bayar),
             admin_penerima = $12
         WHERE id = $13`,
        [
          noInvoice,
          periodeAktif,
          nominalBersih,
          jatuhTempoIso,
          statusBayar,
          tipeBilling,
          tglFixedNum,
          tglAnniversary,
          nowStamp,
          lastTrxId,
          req.body.metode_bayar || null,
          req.user.nama || req.user.username,
          existing.id,
        ]
      );
    } else {
      await db.query(
        `INSERT INTO billing_pelanggan (
          tenant_id, no_invoice, pelanggan_id, periode, nominal, diskon, total_tagihan,
          jatuh_tempo, status_bayar, tipe_billing, tgl_fixed, tgl_anniversary,
          jatuh_tempo_confirmed, updated_at_ms, last_trx_id, tgl_bayar, metode_bayar, admin_penerima
        ) VALUES (
          $1, $2, $3, $4, $5, 0, $5,
          $6, $7::varchar, $8, $9, $10,
          TRUE, $11, $12, CASE WHEN $7::text = 'Lunas' THEN NOW() ELSE NULL END, $13, $14
        )`,
        [
          tenantId,
          noInvoice,
          pelangganId,
          periodeAktif,
          nominalBersih,
          jatuhTempoIso,
          statusBayar,
          tipeBilling,
          tglFixedNum,
          tglAnniversary,
          nowStamp,
          lastTrxId,
          req.body.metode_bayar || 'Transfer Bank',
          req.user.nama || req.user.username,
        ]
      );
    }

    if (
      tipeBilling === 'Fixed Billing' &&
      Object.prototype.hasOwnProperty.call(plg, 'tgl_jatuh_tempo')
    ) {
      await db.query('UPDATE pelanggan SET tgl_jatuh_tempo = $1 WHERE id = $2 AND tenant_id = $3', [
        tglFixedNum,
        pelangganId,
        tenantId,
      ]);
    }

    res.json({
      ok: true,
      conflict: false,
      message: `Tagihan ${namaKlien} (${statusBayar}) berhasil disimpan.`,
      cashflow_updated: cashflowUpdated,
      mikrotik: mikrotikInfo,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// POST /api/billing/:pelangganId/nonaktif
router.post('/:pelangganId/nonaktif', requireRole('Super Admin', 'Admin Billing'), async (req, res) => {
  try {
    await ensureBillingSchema();
    const tenantId = req.user.tenant_id;
    const pelangganId = Number(req.params.pelangganId);
    const clientUpdatedAt = String(req.body.expected_updated_at || '').trim();
    const nowStamp = String(Date.now());
    const todayWib = getTodayWibIso();
    const periodeAktif = todayWib.slice(0, 7);

    const plgRes = await db.query('SELECT * FROM pelanggan WHERE id = $1 AND tenant_id = $2 LIMIT 1', [
      pelangganId,
      tenantId,
    ]);
    if (plgRes.rows.length === 0) return res.status(404).json({ ok: false, error: 'Pelanggan tidak ditemukan.' });
    const plg = plgRes.rows[0];
    const namaKlien = extractNamaPelanggan(plg);

    let pk = {};
    if (plg.paket_id) {
      const pkRes = await db.query('SELECT * FROM paket_layanan WHERE id = $1 AND tenant_id = $2 LIMIT 1', [
        plg.paket_id,
        tenantId,
      ]);
      if (pkRes.rows.length > 0) pk = pkRes.rows[0];
    }

    const existingRes = await db.query(
      'SELECT * FROM billing_pelanggan WHERE pelanggan_id = $1 AND tenant_id = $2 ORDER BY id DESC LIMIT 1',
      [pelangganId, tenantId]
    );
    const existing = existingRes.rows[0] || null;
    const serverUpdatedAt = existing ? String(existing.updated_at_ms || '').trim() : '';

    if (existing && serverUpdatedAt && clientUpdatedAt && clientUpdatedAt !== serverUpdatedAt) {
      return res.json({
        ok: true,
        conflict: true,
        message:
          'Data tagihan pelanggan ini baru saja diperbarui oleh perangkat/admin lain. Tampilan telah disinkronkan dengan data terbaru.',
      });
    }

    const mtRes = await syncStatusPelangganDanMikrotik(plg, pk, 'Non Aktif', true);
    await catatJikaSyncGagalBilling(tenantId, plg, pk, mtRes);

    if (existing) {
      await db.query(
        `UPDATE billing_pelanggan SET status_bayar = 'Nonaktif', updated_at_ms = $1 WHERE id = $2`,
        [nowStamp, existing.id]
      );
    } else {
      const noInv = `INV-${todayWib.replace(/-/g, '')}-${String(pelangganId).padStart(4, '0')}`;
      await db.query(
        `INSERT INTO billing_pelanggan (
          tenant_id, no_invoice, pelanggan_id, periode, nominal, diskon, total_tagihan,
          jatuh_tempo, status_bayar, tipe_billing, tgl_fixed, tgl_anniversary,
          jatuh_tempo_confirmed, updated_at_ms, last_trx_id
        ) VALUES ($1, $2, $3, $4, 0, 0, 0, $5, 'Nonaktif', 'Anniversary Billing', 10, NULL, TRUE, $6, '')`,
        [tenantId, noInv, pelangganId, periodeAktif, todayWib, nowStamp]
      );
    }

    res.json({
      ok: true,
      conflict: false,
      message: `Pelanggan ${namaKlien} dinonaktifkan & secret PPPoE di-disable.`,
      mikrotik: mtRes,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// POST /api/billing/run-auto-isolir
router.post('/run-auto-isolir', requireRole('Super Admin', 'Admin Billing'), async (req, res) => {
  try {
    const result = await prosesAutoIsolirHarian(req.user.tenant_id);
    res.json({
      ok: true,
      message: `Sinkronisasi selesai: ${result.isolated} klien diisolir, ${result.reset} siklus direset.`,
      data: result,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// POST /api/billing/generate
router.post('/generate', requireRole('Super Admin', 'Admin Billing'), async (req, res) => {
  try {
    const result = await generateTagihanBulanan(req.user.tenant_id, req.body.periode || null);
    res.json({
      ok: true,
      message: `Sinkronisasi profil billing selesai: ${result.created} klien baru ditambahkan, ${result.skipped} sudah terdaftar.`,
      data: result,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// ============================================================
// MODUL KEUANGAN / CASHFLOW, PIUTANG & RINGKASAN DASHBOARD
// ============================================================

router.get('/keuangan/summary', async (req, res) => {
  try {
    await ensureBillingSchema();
    await ensureKeuanganSchema();
    const tenantId = req.user.tenant_id;
    const periode = req.query.periode || getTodayWibIso().slice(0, 7);

    const [cfRes, billRes, plgRes] = await Promise.all([
      db.query(
        `SELECT
          COALESCE(SUM(CASE WHEN UPPER(jenis) IN ('MASUK', 'PEMASUKAN') THEN nominal ELSE 0 END), 0)::numeric AS total_masuk,
          COALESCE(SUM(CASE WHEN UPPER(jenis) NOT IN ('MASUK', 'PEMASUKAN') THEN nominal ELSE 0 END), 0)::numeric AS total_keluar
         FROM keuangan_cashflow
         WHERE tenant_id = $1 AND TO_CHAR(tanggal, 'YYYY-MM') = $2`,
        [tenantId, periode]
      ),
      db.query(
        `SELECT
          COALESCE(SUM(CASE WHEN UPPER(status_bayar) = 'LUNAS' AND jatuh_tempo_confirmed IS DISTINCT FROM FALSE THEN total_tagihan ELSE 0 END), 0)::numeric AS tagihan_lunas,
          COALESCE(SUM(CASE WHEN UPPER(status_bayar) NOT IN ('LUNAS', 'NONAKTIF') AND jatuh_tempo_confirmed IS DISTINCT FROM FALSE THEN total_tagihan ELSE 0 END), 0)::numeric AS tagihan_piutang,
          COUNT(CASE WHEN UPPER(status_bayar) = 'LUNAS' AND jatuh_tempo_confirmed IS DISTINCT FROM FALSE THEN 1 END)::int AS jml_lunas,
          COUNT(CASE WHEN UPPER(status_bayar) NOT IN ('LUNAS', 'NONAKTIF') AND jatuh_tempo_confirmed IS DISTINCT FROM FALSE THEN 1 END)::int AS jml_belum_lunas
         FROM billing_pelanggan
         WHERE tenant_id = $1`,
        [tenantId]
      ),
      db.query(
        `SELECT
          COUNT(*)::int AS total_pelanggan,
          COUNT(CASE WHEN status = 'Aktif' THEN 1 END)::int AS aktif,
          COUNT(CASE WHEN UPPER(status) = 'ISOLIR' THEN 1 END)::int AS isolir,
          COUNT(CASE WHEN status IN ('Non Aktif', 'Nonaktif') THEN 1 END)::int AS non_aktif
         FROM pelanggan WHERE tenant_id = $1`,
        [tenantId]
      ),
    ]);

    const masuk = Number(cfRes.rows[0].total_masuk);
    const keluar = Number(cfRes.rows[0].total_keluar);

    res.json({
      ok: true,
      periode,
      cashflow: {
        masuk,
        keluar,
        saldo_bersih: masuk - keluar,
      },
      billing: billRes.rows[0],
      pelanggan: plgRes.rows[0],
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// GET /api/billing/keuangan/cashflow
router.get('/keuangan/cashflow', async (req, res) => {
  try {
    await ensureKeuanganSchema();
    const tenantId = req.user.tenant_id;
    const { bulan } = req.query;
    const params = [tenantId];
    let whereSql = 'WHERE tenant_id = $1';

    if (bulan && /^\d{4}-\d{2}$/.test(bulan)) {
      params.push(`${bulan}-01`);
      whereSql += ` AND tanggal >= $2::date AND tanggal < ($2::date + INTERVAL '1 month')`;
    }

    const [listRes, sumRes] = await Promise.all([
      db.query(
        `SELECT
           id, tenant_id, kode_trx, tanggal, jenis, kategori,
           deskripsi,
           deskripsi AS keterangan,
           nominal,
           metode,
           metode AS metode_bayar,
           referensi,
           referensi AS no_referensi,
           dicatat_oleh,
           dicatat_oleh AS pic_admin,
           COALESCE(sumber, 'MANUAL') AS sumber,
           COALESCE(jumlah_trx, 1) AS jumlah_trx,
           created_at
         FROM keuangan_cashflow
         ${whereSql}
         ORDER BY tanggal DESC, id DESC
         LIMIT 1000`,
        params
      ),
      db.query(
        `SELECT
           COALESCE(SUM(CASE WHEN UPPER(jenis) IN ('MASUK', 'PEMASUKAN') THEN nominal ELSE 0 END), 0)::numeric AS total_masuk,
           COALESCE(SUM(CASE WHEN UPPER(jenis) NOT IN ('MASUK', 'PEMASUKAN') THEN nominal ELSE 0 END), 0)::numeric AS total_keluar
         FROM keuangan_cashflow
         ${whereSql}`,
        params
      ),
    ]);

    const totalMasuk = Number(sumRes.rows[0]?.total_masuk || 0);
    const totalKeluar = Number(sumRes.rows[0]?.total_keluar || 0);

    res.json({
      ok: true,
      data: listRes.rows,
      summary: {
        total_masuk: totalMasuk,
        total_keluar: totalKeluar,
        saldo_bersih: totalMasuk - totalKeluar,
      },
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// POST /api/billing/keuangan/cashflow
router.post('/keuangan/cashflow', requireRole('Super Admin', 'Admin Billing'), jagaGanda('kas-keuangan'), async (req, res) => {
  try {
    await ensureKeuanganSchema();
    const tenantId = req.user.tenant_id;
    const jenisRaw = String(req.body.jenis || 'KELUAR').toUpperCase();
    const jenis = jenisRaw === 'MASUK' || jenisRaw === 'PEMASUKAN' ? 'MASUK' : 'KELUAR';
    const kategori = String(req.body.kategori || 'Operasional').trim();
    const deskripsi = String(req.body.deskripsi || req.body.keterangan || '').trim();
    const nominal = Math.max(0, Number(String(req.body.nominal || 0).replace(/[^0-9]/g, '')));
    const metode = String(req.body.metode || req.body.metode_bayar || 'Transfer Bank').trim();
    const referensi = String(req.body.referensi || req.body.no_referensi || '-').trim() || '-';
    const dicatatOleh = String(req.body.dicatat_oleh || req.body.pic_admin || req.user.nama || req.user.username).trim();
    const tanggal = normalizeDateIsoWib(req.body.tanggal) || getTodayWibIso();

    if (!deskripsi || nominal <= 0) {
      return res.status(400).json({ ok: false, error: 'Uraian dan Nominal transaksi wajib diisi.' });
    }

    const kodeTrx = 'TRX-' + Math.floor(10000 + Math.random() * 90000);

    const insert = await db.query(
      `INSERT INTO keuangan_cashflow (
        tenant_id, kode_trx, tanggal, jenis, kategori, deskripsi,
        nominal, metode, referensi, dicatat_oleh, sumber, jumlah_trx
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'MANUAL', 1)
      RETURNING *`,
      [tenantId, kodeTrx, tanggal, jenis, kategori, deskripsi, nominal, metode, referensi, dicatatOleh]
    );

    res.json({ ok: true, message: 'Transaksi kas berhasil dicatat.', data: insert.rows[0] });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// PUT /api/billing/keuangan/cashflow/:id
router.put('/keuangan/cashflow/:id', requireRole('Super Admin', 'Admin Billing'), async (req, res) => {
  try {
    await ensureKeuanganSchema();
    const tenantId = req.user.tenant_id;
    const id = Number(req.params.id);
    const jenisRaw = String(req.body.jenis || 'KELUAR').toUpperCase();
    const jenis = jenisRaw === 'MASUK' || jenisRaw === 'PEMASUKAN' ? 'MASUK' : 'KELUAR';
    const kategori = String(req.body.kategori || 'Operasional').trim();
    const deskripsi = String(req.body.deskripsi || req.body.keterangan || '').trim();
    const nominal = Math.max(0, Number(String(req.body.nominal || 0).replace(/[^0-9]/g, '')));
    const metode = String(req.body.metode || req.body.metode_bayar || 'Transfer Bank').trim();
    const referensi = String(req.body.referensi || req.body.no_referensi || '-').trim() || '-';
    const dicatatOleh = String(req.body.dicatat_oleh || req.body.pic_admin || req.user.nama || req.user.username).trim();
    const tanggal = normalizeDateIsoWib(req.body.tanggal) || getTodayWibIso();

    if (!deskripsi || nominal <= 0) {
      return res.status(400).json({ ok: false, error: 'Uraian dan Nominal transaksi wajib diisi.' });
    }

    const updated = await db.query(
      `UPDATE keuangan_cashflow
       SET tanggal = $1, jenis = $2, kategori = $3, deskripsi = $4,
           nominal = $5, metode = $6, referensi = $7, dicatat_oleh = $8
       WHERE id = $9 AND tenant_id = $10
       RETURNING *`,
      [tanggal, jenis, kategori, deskripsi, nominal, metode, referensi, dicatatOleh, id, tenantId]
    );

    if (updated.rows.length === 0) {
      return res.status(404).json({ ok: false, error: 'Data transaksi tidak ditemukan.' });
    }

    res.json({ ok: true, message: 'Transaksi kas berhasil diperbarui.', data: updated.rows[0] });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// DELETE /api/billing/keuangan/cashflow/:id
router.delete('/keuangan/cashflow/:id', requireRole('Super Admin', 'Admin Billing'), async (req, res) => {
  try {
    await ensureKeuanganSchema();
    await db.query('DELETE FROM keuangan_cashflow WHERE id = $1 AND tenant_id = $2', [
      Number(req.params.id),
      req.user.tenant_id,
    ]);
    res.json({ ok: true, message: 'Catatan transaksi kas dihapus.' });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// ============================================================
// MODUL BUKU PIUTANG & HUTANG (DEBITUR & KREDITUR)
// ============================================================

// GET /api/billing/keuangan/piutang
router.get('/keuangan/piutang', async (req, res) => {
  try {
    await ensureKeuanganSchema();
    const tenantId = req.user.tenant_id;

    const [listRes, sumRes] = await Promise.all([
      db.query('SELECT * FROM keuangan_piutang WHERE tenant_id = $1 ORDER BY id DESC', [tenantId]),
      db.query(
        `SELECT
           COALESCE(SUM(CASE WHEN tipe_pihak = 'DEBITUR' THEN sisa_tagihan ELSE 0 END), 0)::numeric AS total_piutang,
           COALESCE(SUM(CASE WHEN tipe_pihak = 'KREDITUR' THEN sisa_tagihan ELSE 0 END), 0)::numeric AS total_hutang
         FROM keuangan_piutang
         WHERE tenant_id = $1`,
        [tenantId]
      ),
    ]);

    res.json({
      ok: true,
      data: listRes.rows,
      summary: {
        total_piutang: Number(sumRes.rows[0]?.total_piutang || 0),
        total_hutang: Number(sumRes.rows[0]?.total_hutang || 0),
      },
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// GET /api/billing/keuangan/laporan - Laporan periodik (bulanan / rentang tanggal)
// Menghitung ringkasan usaha untuk periode tertentu, siap dicetak & diarsipkan.
router.get('/keuangan/laporan', async (req, res) => {
  try {
    await ensureKeuanganSchema();
    const laporan = require('../services/laporan.service');
    const data = await laporan.hitungLaporanKeuangan(req.user.tenant_id, {
      mode: req.query.mode,
      periode: req.query.periode,
      dari: req.query.dari,
      sampai: req.query.sampai,
    });
    res.json(data);
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// POST /api/billing/keuangan/laporan/arsip - Simpan laporan ke arsip
router.post('/keuangan/laporan/arsip', requireRole('Super Admin', 'Admin Billing'), async (req, res) => {
  try {
    await ensureKeuanganSchema();
    const tenantId = req.user.tenant_id;
    const data = req.body?.data;
    const label = String(req.body?.label || '').trim();

    if (!data || !label) {
      return res.status(400).json({ ok: false, error: 'Data laporan dan label periode wajib diisi.' });
    }

    await db.query(`
      CREATE TABLE IF NOT EXISTS laporan_arsip (
        id SERIAL PRIMARY KEY,
        tenant_id INTEGER NOT NULL DEFAULT 1,
        label VARCHAR(120) NOT NULL,
        dari DATE,
        sampai DATE,
        isi JSONB NOT NULL,
        dibuat_oleh VARCHAR(150) DEFAULT '',
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);

    const ins = await db.query(
      `INSERT INTO laporan_arsip (tenant_id, label, dari, sampai, isi, dibuat_oleh)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6) RETURNING id, label, created_at`,
      [
        tenantId,
        label,
        data.periode?.dari || null,
        data.periode?.sampai || null,
        JSON.stringify(data),
        req.user.nama || req.user.username,
      ]
    );

    res.json({ ok: true, message: `Laporan ${label} tersimpan di arsip.`, data: ins.rows[0] });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// GET /api/billing/keuangan/laporan/arsip - Daftar arsip laporan
router.get('/keuangan/laporan/arsip', async (req, res) => {
  try {
    await ensureKeuanganSchema();
    const tenantId = req.user.tenant_id;
    const list = await db.query(
      `SELECT id, label, dari, sampai, dibuat_oleh, created_at
         FROM laporan_arsip WHERE tenant_id = $1 ORDER BY id DESC LIMIT 60`,
      [tenantId]
    ).catch(() => ({ rows: [] }));
    res.json({ ok: true, data: list.rows });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// GET /api/billing/keuangan/laporan/arsip/:id - Detail satu arsip
router.get('/keuangan/laporan/arsip/:id', async (req, res) => {
  try {
    await ensureKeuanganSchema();
    const tenantId = req.user.tenant_id;
    const id = Number(req.params.id);
    const r = await db.query(
      `SELECT id, label, dari, sampai, isi, dibuat_oleh, created_at
         FROM laporan_arsip WHERE tenant_id = $1 AND id = $2`,
      [tenantId, id]
    ).catch(() => ({ rows: [] }));
    if (r.rows.length === 0) return res.status(404).json({ ok: false, error: 'Arsip laporan tidak ditemukan.' });
    res.json({ ok: true, data: r.rows[0] });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// DELETE /api/billing/keuangan/laporan/arsip/:id
router.delete('/keuangan/laporan/arsip/:id', requireRole('Super Admin', 'Admin Billing'), async (req, res) => {
  try {
    await ensureKeuanganSchema();
    const tenantId = req.user.tenant_id;
    const id = Number(req.params.id);
    const del = await db.query('DELETE FROM laporan_arsip WHERE tenant_id = $1 AND id = $2', [tenantId, id]).catch(() => ({ rowCount: 0 }));
    if (del.rowCount === 0) return res.status(404).json({ ok: false, error: 'Arsip tidak ditemukan.' });
    res.json({ ok: true, message: 'Arsip laporan dihapus.' });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// POST /api/billing/keuangan/piutang
router.post('/keuangan/piutang', requireRole('Super Admin', 'Admin Billing'), async (req, res) => {
  try {
    await ensureKeuanganSchema();
    const tenantId = req.user.tenant_id;
    const {
      tipe_pihak,
      nama_pihak,
      no_hp,
      keterangan,
      total_nominal,
      sudah_dibayar,
      tgl_transaksi,
      jatuh_tempo,
      auto_cashflow,
    } = req.body;

    if (!String(nama_pihak || '').trim() || !String(keterangan || '').trim()) {
      return res.status(400).json({ ok: false, error: 'Nama Pihak dan Keterangan wajib diisi.' });
    }

    const kodePk = 'PK-' + Math.floor(10000 + Math.random() * 90000);
    const tipeNorm = String(tipe_pihak || 'DEBITUR').toUpperCase().includes('KREDITUR') ? 'KREDITUR' : 'DEBITUR';
    const total = Math.max(0, Number(String(total_nominal || 0).replace(/[^0-9]/g, '')));
    const dibayar = Math.min(total, Math.max(0, Number(String(sudah_dibayar || 0).replace(/[^0-9]/g, ''))));
    const sisa = Math.max(0, total - dibayar);
    const status = sisa === 0 ? 'Lunas' : dibayar > 0 ? 'Dicicil' : 'Belum Lunas';
    const tglTrxIso = normalizeDateIsoWib(tgl_transaksi) || getTodayWibIso();
    const tempoIso = normalizeDateIsoWib(jatuh_tempo) || null;

    const result = await db.query(
      `INSERT INTO keuangan_piutang (
        tenant_id, kode_pk, tipe_pihak, nama_pihak, no_hp, keterangan,
        total_nominal, sudah_dibayar, sisa_tagihan, tgl_transaksi, jatuh_tempo, status
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
      RETURNING *`,
      [
        tenantId,
        kodePk,
        tipeNorm,
        String(nama_pihak).trim(),
        String(no_hp || '-').trim() || '-',
        String(keterangan).trim(),
        total,
        dibayar,
        sisa,
        tglTrxIso,
        tempoIso,
        status,
      ]
    );

    if (auto_cashflow && dibayar > 0) {
      const isDebitur = tipeNorm === 'DEBITUR';
      await db.query(
        `INSERT INTO keuangan_cashflow (
          tenant_id, kode_trx, tanggal, jenis, kategori, deskripsi,
          nominal, metode, referensi, dicatat_oleh, sumber, jumlah_trx
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'Transfer Bank', $8, $9, 'PIUTANG', 1)`,
        [
          tenantId,
          'TRX-' + Math.floor(10000 + Math.random() * 90000),
          tglTrxIso,
          isDebitur ? 'MASUK' : 'KELUAR',
          isDebitur ? 'Pelunasan Piutang Debitur' : 'Pembayaran Hutang Kreditur / Vendor',
          `${isDebitur ? 'Penerimaan' : 'Pembayaran'} DP/Cicilan: ${String(nama_pihak).trim()} (${String(keterangan).trim()})`,
          dibayar,
          kodePk,
          req.user.nama || req.user.username,
        ]
      );
    }

    res.json({ ok: true, message: 'Data piutang/hutang berhasil dicatat.', data: result.rows[0] });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// PUT /api/billing/keuangan/piutang/:id
router.put('/keuangan/piutang/:id', requireRole('Super Admin', 'Admin Billing'), async (req, res) => {
  try {
    await ensureKeuanganSchema();
    const tenantId = req.user.tenant_id;
    const id = Number(req.params.id);

    const oldRes = await db.query('SELECT * FROM keuangan_piutang WHERE id = $1 AND tenant_id = $2 LIMIT 1', [
      id,
      tenantId,
    ]);
    if (oldRes.rows.length === 0) {
      return res.status(404).json({ ok: false, error: 'Data piutang/hutang tidak ditemukan.' });
    }
    const oldItem = oldRes.rows[0];

    const {
      tipe_pihak,
      nama_pihak,
      no_hp,
      keterangan,
      total_nominal,
      sudah_dibayar,
      tgl_transaksi,
      jatuh_tempo,
      auto_cashflow,
    } = req.body;

    const tipeNorm = String(tipe_pihak || 'DEBITUR').toUpperCase().includes('KREDITUR') ? 'KREDITUR' : 'DEBITUR';
    const total = Math.max(0, Number(String(total_nominal || 0).replace(/[^0-9]/g, '')));
    const dibayar = Math.min(total, Math.max(0, Number(String(sudah_dibayar || 0).replace(/[^0-9]/g, ''))));
    const sisa = Math.max(0, total - dibayar);
    const status = sisa === 0 ? 'Lunas' : dibayar > 0 ? 'Dicicil' : 'Belum Lunas';
    const tglTrxIso = normalizeDateIsoWib(tgl_transaksi) || getTodayWibIso();
    const tempoIso = normalizeDateIsoWib(jatuh_tempo) || null;

    const result = await db.query(
      `UPDATE keuangan_piutang
       SET tipe_pihak = $1, nama_pihak = $2, no_hp = $3, keterangan = $4,
           total_nominal = $5, sudah_dibayar = $6, sisa_tagihan = $7,
           tgl_transaksi = $8, jatuh_tempo = $9, status = $10
       WHERE id = $11 AND tenant_id = $12
       RETURNING *`,
      [
        tipeNorm,
        String(nama_pihak).trim(),
        String(no_hp || '-').trim() || '-',
        String(keterangan).trim(),
        total,
        dibayar,
        sisa,
        tglTrxIso,
        tempoIso,
        status,
        id,
        tenantId,
      ]
    );

    const selisihBayar = dibayar - Number(oldItem.sudah_dibayar || 0);
    if (auto_cashflow && selisihBayar > 0) {
      const isDebitur = tipeNorm === 'DEBITUR';
      await db.query(
        `INSERT INTO keuangan_cashflow (
          tenant_id, kode_trx, tanggal, jenis, kategori, deskripsi,
          nominal, metode, referensi, dicatat_oleh, sumber, jumlah_trx
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'Transfer Bank', $8, $9, 'PIUTANG', 1)`,
        [
          tenantId,
          'TRX-' + Math.floor(10000 + Math.random() * 90000),
          getTodayWibIso(),
          isDebitur ? 'MASUK' : 'KELUAR',
          isDebitur ? 'Pelunasan Piutang Debitur' : 'Pembayaran Hutang Kreditur / Vendor',
          `${sisa === 0 ? 'Pelunasan' : 'Cicilan'}: ${String(nama_pihak).trim()} (${String(keterangan).trim()})`,
          selisihBayar,
          oldItem.kode_pk,
          req.user.nama || req.user.username,
        ]
      );
    }

    res.json({ ok: true, message: 'Data piutang/hutang diperbarui.', data: result.rows[0] });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// PATCH /api/billing/keuangan/piutang/:id/lunasi
router.patch('/keuangan/piutang/:id/lunasi', requireRole('Super Admin', 'Admin Billing'), async (req, res) => {
  try {
    await ensureKeuanganSchema();
    const tenantId = req.user.tenant_id;
    const id = Number(req.params.id);

    const oldRes = await db.query('SELECT * FROM keuangan_piutang WHERE id = $1 AND tenant_id = $2 LIMIT 1', [
      id,
      tenantId,
    ]);
    if (oldRes.rows.length === 0) {
      return res.status(404).json({ ok: false, error: 'Data piutang/hutang tidak ditemukan.' });
    }
    const item = oldRes.rows[0];
    const sisaBayar = Math.max(0, Number(item.sisa_tagihan) || 0);

    await db.query(
      `UPDATE keuangan_piutang
       SET sudah_dibayar = total_nominal, sisa_tagihan = 0, status = 'Lunas'
       WHERE id = $1 AND tenant_id = $2`,
      [id, tenantId]
    );

    if ((req.body?.auto_cashflow ?? true) && sisaBayar > 0) {
      const isDebitur = item.tipe_pihak === 'DEBITUR';
      await db.query(
        `INSERT INTO keuangan_cashflow (
          tenant_id, kode_trx, tanggal, jenis, kategori, deskripsi,
          nominal, metode, referensi, dicatat_oleh, sumber, jumlah_trx
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'Transfer Bank', $8, $9, 'PIUTANG', 1)`,
        [
          tenantId,
          'TRX-' + Math.floor(10000 + Math.random() * 90000),
          getTodayWibIso(),
          isDebitur ? 'MASUK' : 'KELUAR',
          isDebitur ? 'Pelunasan Piutang Debitur' : 'Pembayaran Hutang Kreditur / Vendor',
          `Pelunasan ${isDebitur ? 'Piutang' : 'Hutang'}: ${item.nama_pihak} (${item.keterangan})`,
          sisaBayar,
          item.kode_pk,
          req.user.nama || req.user.username,
        ]
      );
    }

    res.json({ ok: true, message: `Pelunasan ${item.nama_pihak} berhasil dicatat.` });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// DELETE /api/billing/keuangan/piutang/:id
router.delete('/keuangan/piutang/:id', requireRole('Super Admin', 'Admin Billing'), async (req, res) => {
  try {
    await ensureKeuanganSchema();
    await db.query('DELETE FROM keuangan_piutang WHERE id = $1 AND tenant_id = $2', [
      Number(req.params.id),
      req.user.tenant_id,
    ]);
    res.json({ ok: true, message: 'Catatan piutang/hutang dihapus.' });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// POST /api/billing/kirim-kwitansi-wa
// Mengirim gambar struk/kwitansi (base64 JPEG/PNG) ke WhatsApp pelanggan via antrean.
router.post('/kirim-kwitansi-wa', requireRole('Super Admin', 'Admin Billing'), async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const pelangganId = Number(req.body.pelanggan_id);
    const imageDataUrl = String(req.body.image_base64 || req.body.image || '').trim();
    if (!pelangganId) return res.status(400).json({ ok: false, error: 'ID Pelanggan tidak valid.' });

    const m = imageDataUrl.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,/i);
    if (!m) {
      return res.status(400).json({ ok: false, error: 'Gambar kwitansi tidak valid (harus JPEG/PNG/WEBP base64).' });
    }
    if (imageDataUrl.length > 6 * 1024 * 1024) {
      return res.status(400).json({ ok: false, error: 'Ukuran gambar kwitansi terlalu besar (maksimal ~4 MB).' });
    }

    const plgRes = await db.query(
      'SELECT id, nama_ktp, no_hp, kode_pelanggan, id_psb, pppoe_user FROM pelanggan WHERE id = $1 AND tenant_id = $2 LIMIT 1',
      [pelangganId, tenantId]
    );
    if (plgRes.rows.length === 0) {
      return res.status(404).json({ ok: false, error: 'Pelanggan tidak ditemukan.' });
    }
    const plg = plgRes.rows[0];
    if (!String(plg.no_hp || '').trim()) {
      return res.status(400).json({ ok: false, error: 'Nomor WhatsApp pelanggan belum diisi.' });
    }

    const billRes = await db
      .query(
        `SELECT no_invoice, total_tagihan, nominal, status_bayar
           FROM billing_pelanggan
          WHERE pelanggan_id = $1 AND tenant_id = $2
          ORDER BY id DESC LIMIT 1`,
        [pelangganId, tenantId]
      )
      .catch(() => ({ rows: [] }));
    const bill = billRes.rows[0] || null;
    const nominal = Number((bill && (bill.total_tagihan ?? bill.nominal)) || 0);
    const brand = await getBranding(tenantId).catch(() => null);

    const captionPotongan = [
      `Kwitansi pembayaran internet ${String(plg.nama_ktp || '').trim()}`,
      nominal > 0 ? `sebesar Rp ${nominal.toLocaleString('id-ID')}` : '',
      'LUNAS. Terima kasih.',
    ]
      .filter(Boolean)
      .join(' ');
    const caption = brand?.nama_isp ? `${captionPotongan}\n- ${brand.nama_isp}` : captionPotongan;

    const mime = m[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : m[1].toLowerCase();
    const queued = await waGateway.enqueueMessages(
      [
        {
          pelanggan_id: plg.id,
          nama: plg.nama_ktp,
          no_hp: plg.no_hp,
          pesan: caption,
          media_data: imageDataUrl,
          media_type: mime,
        },
      ],
      tenantId
    );

    if (!queued) {
      return res.status(400).json({ ok: false, error: 'Nomor WhatsApp pelanggan tidak valid.' });
    }

    res.json({
      ok: true,
      message: 'Kwitansi gambar masuk antrean WhatsApp. Pengiriman mengikuti jeda anti-spam gateway.',
      queued,
      caption,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

module.exports = router;