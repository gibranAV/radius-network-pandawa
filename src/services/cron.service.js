// File: src/services/cron.service.js
const cron = require('node-cron');
const db = require('../config/db');
const mt = require('./mikrotik.service');
const mtSync = require('./mikrotikSync.service');
const logger = require('../config/logger');

let schemaReadyPromise = null;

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

function getTodayWibIso() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function normalizeDateIsoWib(val) {
  if (!val || val === '-') return '';
  if (val instanceof Date && !isNaN(val.getTime())) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(val);
  }
  const str = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    return str.slice(0, 10);
  }
  const d = new Date(str);
  return !isNaN(d.getTime()) ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(d) : '';
}

function parseIsoToLocalMidnight(isoStr) {
  const clean = normalizeDateIsoWib(isoStr);
  if (!clean) return null;
  const parts = clean.split('-');
  if (parts.length !== 3) return null;
  const y = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10) - 1;
  const d = parseInt(parts[2], 10);
  if (isNaN(y) || isNaN(m) || isNaN(d)) return null;
  return new Date(y, m, d);
}

function hitungHariTelatWib(tipeBilling, tglFixed, tglAnniv, todayWibStr = null) {
  const todayStr = todayWibStr || getTodayWibIso();
  const today = parseIsoToLocalMidnight(todayStr);
  if (!today) return 0;

  let dueDate = null;
  if (tipeBilling === 'Anniversary Billing') {
    const cleanAnniv = normalizeDateIsoWib(tglAnniv);
    if (!cleanAnniv) return 0;
    dueDate = parseIsoToLocalMidnight(cleanAnniv);
  } else {
    const day = Math.min(28, Math.max(1, parseInt(tglFixed, 10) || 10));
    dueDate = new Date(today.getFullYear(), today.getMonth(), day);
  }

  if (!dueDate) return 0;
  return Math.round((today.getTime() - dueDate.getTime()) / (1000 * 60 * 60 * 24));
}

async function ensureBillingSchema() {
  if (!schemaReadyPromise) {
    schemaReadyPromise = (async () => {
      await db.query(`
        ALTER TABLE billing_pelanggan
          ADD COLUMN IF NOT EXISTS tipe_billing VARCHAR(40) DEFAULT 'Anniversary Billing',
          ADD COLUMN IF NOT EXISTS tgl_fixed INTEGER DEFAULT 10,
          ADD COLUMN IF NOT EXISTS tgl_anniversary VARCHAR(20),
          ADD COLUMN IF NOT EXISTS jatuh_tempo_confirmed BOOLEAN DEFAULT TRUE,
          ADD COLUMN IF NOT EXISTS updated_at_ms VARCHAR(30) DEFAULT '',
          ADD COLUMN IF NOT EXISTS last_trx_id VARCHAR(50) DEFAULT ''
      `);
      await db.query(`
        ALTER TABLE keuangan_cashflow
          ADD COLUMN IF NOT EXISTS referensi VARCHAR(100) DEFAULT ''
      `);
      // Tabel pembayaran permanen: satu baris per pelunasan.
      // billing_pelanggan hanya menyimpan status berjalan (di-reset tiap siklus),
      // sedangkan tabel ini menyimpan jejak historis yang tidak pernah dihapus.
      await db.query(`
        CREATE TABLE IF NOT EXISTS pembayaran (
          id SERIAL PRIMARY KEY,
          tenant_id INTEGER NOT NULL DEFAULT 1,
          pelanggan_id INTEGER NOT NULL,
          billing_id INTEGER,
          no_invoice VARCHAR(60) DEFAULT '',
          periode VARCHAR(20) DEFAULT '',
          nominal NUMERIC(12,2) NOT NULL DEFAULT 0,
          metode VARCHAR(50) DEFAULT 'Transfer Bank',
          no_referensi VARCHAR(100) DEFAULT '',
          tgl_bayar TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          dicatat_oleh VARCHAR(150) DEFAULT '',
          keterangan TEXT DEFAULT '',
          dibatalkan BOOLEAN NOT NULL DEFAULT FALSE,
          dibatalkan_pada TIMESTAMPTZ,
          dibatalkan_oleh VARCHAR(150) DEFAULT '',
          created_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);
      await db.query(`
        CREATE INDEX IF NOT EXISTS idx_pembayaran_pelanggan
          ON pembayaran (tenant_id, pelanggan_id, tgl_bayar DESC)
      `);
      await db.query(`
        CREATE INDEX IF NOT EXISTS idx_pembayaran_tanggal
          ON pembayaran (tenant_id, tgl_bayar DESC)
      `);
      // Foreign key cascade: menghapus pelanggan otomatis menghapus
      // riwayat pembayarannya, sehingga tren pendapatan tidak menghitung
      // data pelanggan yang sudah tidak ada.
      await db.query(`
        DO $$
        BEGIN
          IF NOT EXISTS (
            SELECT 1 FROM pg_constraint WHERE conname = 'pembayaran_pelanggan_fk'
          ) THEN
            DELETE FROM pembayaran p
             WHERE NOT EXISTS (SELECT 1 FROM pelanggan pl WHERE pl.id = p.pelanggan_id);
            ALTER TABLE pembayaran
              ADD CONSTRAINT pembayaran_pelanggan_fk
              FOREIGN KEY (pelanggan_id) REFERENCES pelanggan(id) ON DELETE CASCADE;
          END IF;
        END $$;
      `);
    })().catch((err) => {
      schemaReadyPromise = null;
      throw err;
    });
  }
  return schemaReadyPromise;
}

async function updateStatusPelangganSafe(plgRow, statusBaru) {
  const hasUpdatedAt = Object.prototype.hasOwnProperty.call(plgRow, 'updated_at');
  if (hasUpdatedAt) {
    await db.query('UPDATE pelanggan SET status = $1, updated_at = NOW() WHERE id = $2', [statusBaru, plgRow.id]);
  } else {
    await db.query('UPDATE pelanggan SET status = $1 WHERE id = $2', [statusBaru, plgRow.id]);
  }
}

async function prosesAutoIsolirHarian(tenantId = null) {
  await ensureBillingSchema();

  const todayWib = getTodayWibIso();
  const [tahunStr, bulanStr, hariStr] = todayWib.split('-');
  const isAwalBulan = parseInt(hariStr, 10) === 1;
  const periodeAktif = `${tahunStr}-${bulanStr}`;
  const nowStamp = String(Date.now());

  const plgQuery = tenantId
    ? db.query('SELECT * FROM pelanggan WHERE tenant_id = $1', [tenantId])
    : db.query('SELECT * FROM pelanggan');
  const pktQuery = tenantId
    ? db.query('SELECT * FROM paket_layanan WHERE tenant_id = $1', [tenantId])
    : db.query('SELECT * FROM paket_layanan');
  const billQuery = tenantId
    ? db.query(
        'SELECT DISTINCT ON (pelanggan_id) * FROM billing_pelanggan WHERE tenant_id = $1 ORDER BY pelanggan_id, id DESC',
        [tenantId]
      )
    : db.query('SELECT DISTINCT ON (pelanggan_id) * FROM billing_pelanggan ORDER BY pelanggan_id, id DESC');

  const tenantQuery = tenantId
    ? db.query('SELECT id, grace_hari FROM tenants WHERE id = $1', [tenantId])
    : db.query('SELECT id, grace_hari FROM tenants');

  const [plgRes, pktRes, billRes, tenantRows] = await Promise.all([plgQuery, pktQuery, billQuery, tenantQuery]);

  const graceMap = new Map();
  for (const t of tenantRows.rows) {
    const g = Number(t.grace_hari);
    graceMap.set(Number(t.id), Number.isFinite(g) ? Math.max(0, g) : 1);
  }

  const pktMap = new Map();
  for (const pk of pktRes.rows) pktMap.set(Number(pk.id), pk);

  const billMap = new Map();
  for (const b of billRes.rows) billMap.set(Number(b.pelanggan_id), b);

  let checked = 0;
  let resetCount = 0;
  let isolatedCount = 0;

  for (const pl of plgRes.rows) {
    const statusPlg = String(pl.status || pl.status_layanan || 'Aktif').trim();
    if (statusPlg === 'Non Aktif' || statusPlg === 'Nonaktif') continue;

    // Klien Freedom (gratis) tidak pernah ditagih dan tidak boleh diisolir otomatis
    if (String(pl.kriteria || '').trim().toLowerCase() === 'freedom') continue;

    const b = billMap.get(Number(pl.id));
    if (!b) continue;

    // Lewati klien PSB / import yang jatuh temponya belum di-Edit Data oleh admin
    if (b.jatuh_tempo_confirmed === false) continue;

    const pk = pktMap.get(Number(pl.paket_id)) || {};
    checked++;

    const tipeBilling = String(b.tipe_billing || 'Anniversary Billing').trim();
    const tglFixed = String(b.tgl_fixed || pl.tgl_jatuh_tempo || '10').trim();
    const tglAnniv = normalizeDateIsoWib(b.tgl_anniversary);
    const nominal = Number(b.total_tagihan ?? b.nominal ?? 0);
    let statusBayar = String(b.status_bayar || 'Belum Bayar').trim();

    if (nominal <= 0 || statusBayar.toLowerCase() === 'nonaktif') continue;

    const hariTelat = hitungHariTelatWib(tipeBilling, tglFixed, tglAnniv, todayWib);

    if (statusBayar.toLowerCase() === 'lunas') {
      let perluReset = false;
      if (tipeBilling === 'Fixed Billing' && isAwalBulan) {
        perluReset = true;
      } else if (tipeBilling === 'Anniversary Billing' && tglAnniv && hariTelat >= -5) {
        perluReset = true;
      }

      if (perluReset) {
        await db.query(
          `UPDATE billing_pelanggan
           SET status_bayar = 'Belum Bayar', periode = $1, updated_at_ms = $2, last_trx_id = ''
           WHERE id = $3`,
          [periodeAktif, nowStamp, b.id]
        );
        statusBayar = 'Belum Bayar';
        resetCount++;
      } else {
        continue;
      }
    }

    const graceHari = graceMap.has(Number(pl.tenant_id)) ? graceMap.get(Number(pl.tenant_id)) : 1;

    if (hariTelat > graceHari && (statusBayar.toLowerCase() !== 'isolir' || statusPlg.toUpperCase() !== 'ISOLIR')) {
      const jatuhTempoIso =
        tipeBilling === 'Anniversary Billing' && tglAnniv
          ? tglAnniv
          : `${tahunStr}-${bulanStr}-${String(Math.min(28, Math.max(1, parseInt(tglFixed, 10) || 10))).padStart(2, '0')}`;

      await db.query(
        `UPDATE billing_pelanggan
         SET status_bayar = 'Isolir', jatuh_tempo = $1, updated_at_ms = $2
         WHERE id = $3`,
        [jatuhTempoIso, nowStamp, b.id]
      );

      if (statusPlg.toUpperCase() !== 'ISOLIR') {
        await updateStatusPelangganSafe(pl, 'ISOLIR');
      }

      const rRes = pl.router_id
        ? await db.query('SELECT * FROM mikrotik_routers WHERE id = $1 AND tenant_id = $2 LIMIT 1', [
            pl.router_id,
            pl.tenant_id,
          ])
        : await db.query('SELECT * FROM mikrotik_routers WHERE tenant_id = $1 ORDER BY is_primary DESC LIMIT 1', [
            pl.tenant_id,
          ]);

      const payloadSync = {
        router_id: pl.router_id || null,
        mikrotik_profile: pk.mikrotik_profile || pk.nama_paket || pk.nama || pl.paket,
      };

      if (rRes.rows.length > 0) {
        try {
          const syncRes = await mt.syncPelangganKeMikrotik(
            {
              kode_pelanggan: pl.kode_pelanggan || pl.id_psb || `PLG-${pl.id}`,
              nama_pelanggan: extractNamaPelanggan(pl),
              pppoe_user: pl.pppoe_user || pl.id_secret || '',
              pppoe_pass: pl.pppoe_pass || pl.password_pppoe || '',
              status: 'ISOLIR',
              mikrotik_profile: payloadSync.mikrotik_profile,
            },
            rRes.rows[0]
          );
          if (!syncRes || !syncRes.ok) {
            await mtSync.catatPendingSync({
              tenantId: pl.tenant_id,
              jenis: 'PELANGGAN',
              refId: pl.id,
              aksi: 'SYNC_PELANGGAN',
              payload: payloadSync,
              error: (syncRes && (syncRes.error || syncRes.message)) || 'Sinkronisasi isolir gagal.',
            });
          }
        } catch (mtErr) {
          console.error(`[Auto-Isolir MikroTik] Gagal untuk ${pl.pppoe_user || pl.id}:`, mtErr.message);
          await mtSync.catatPendingSync({
            tenantId: pl.tenant_id,
            jenis: 'PELANGGAN',
            refId: pl.id,
            aksi: 'SYNC_PELANGGAN',
            payload: payloadSync,
            error: mtErr.message,
          });
        }
      } else {
        await mtSync.catatPendingSync({
          tenantId: pl.tenant_id,
          jenis: 'PELANGGAN',
          refId: pl.id,
          aksi: 'SYNC_PELANGGAN',
          payload: payloadSync,
          error: 'Router MikroTik belum dikonfigurasi.',
        });
      }

      isolatedCount++;
    }
  }

  return { checked, reset: resetCount, isolated: isolatedCount };
}

async function generateTagihanBulanan(tenantId = 1, periodeInput = null) {
  await ensureBillingSchema();

  // Bersihkan baris billing lama milik klien Freedom (gratis, tidak boleh ditagih)
  await db.query(
    `DELETE FROM billing_pelanggan
     WHERE tenant_id = $1
       AND pelanggan_id IN (
         SELECT id FROM pelanggan
         WHERE tenant_id = $1 AND LOWER(TRIM(kriteria)) = 'freedom'
       )`,
    [tenantId]
  );
  const todayWib = getTodayWibIso();
  const periode = periodeInput || todayWib.slice(0, 7);
  const nowStamp = String(Date.now());

  const [plgRes, pktRes] = await Promise.all([
    db.query('SELECT * FROM pelanggan WHERE tenant_id = $1', [tenantId]),
    db.query('SELECT * FROM paket_layanan WHERE tenant_id = $1', [tenantId]),
  ]);

  const pktMap = new Map();
  for (const pk of pktRes.rows) pktMap.set(Number(pk.id), pk);

  let created = 0;
  let skipped = 0;

  for (const pl of plgRes.rows) {
    const st = String(pl.status || pl.status_layanan || 'Aktif').trim();
    if (st === 'Non Aktif' || st === 'Nonaktif') continue;

    // Klien Freedom gratis: tidak dibuatkan tagihan meski memilih paket berbayar (profil PPPoE)
    if (String(pl.kriteria || '').trim().toLowerCase() === 'freedom') {
      skipped++;
      continue;
    }

    const cek = await db.query(
      'SELECT id FROM billing_pelanggan WHERE tenant_id = $1 AND pelanggan_id = $2 LIMIT 1',
      [tenantId, pl.id]
    );
    if (cek.rows.length > 0) {
      skipped++;
      continue;
    }

    const pk = pktMap.get(Number(pl.paket_id)) || {};
    const namaPaket = String(pk.nama_paket || pk.nama || pl.paket || '');
    const isProfileIsolir = namaPaket.toLowerCase().includes('isolir');
    const harga = isProfileIsolir ? 0 : Number(pk.harga || pk.harga_paket || 0);
    const diskon = Number(pl.diskon || 0);
    const totalTagihan = Math.max(0, harga - diskon);
    const tglFixedDefault = Math.min(28, Math.max(1, parseInt(pl.tgl_jatuh_tempo, 10) || 10));
    const noInvoice = `INV-${periode.replace('-', '')}-${String(pl.id).padStart(4, '0')}`;

    await db.query(
      `INSERT INTO billing_pelanggan (
        tenant_id, no_invoice, pelanggan_id, periode, nominal, diskon, total_tagihan,
        jatuh_tempo, status_bayar, tipe_billing, tgl_fixed, tgl_anniversary,
        jatuh_tempo_confirmed, updated_at_ms, last_trx_id
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, NULL, 'Belum Bayar', 'Anniversary Billing', $8, NULL, FALSE, $9, '')`,
      [tenantId, noInvoice, pl.id, periode, harga, diskon, totalTagihan, tglFixedDefault, nowStamp]
    );
    created++;
  }

  return { periode, created, skipped };
}

// Kunci advisory PostgreSQL agar cron tidak berjalan ganda saat multi-instance.
// Kunci dipegang oleh satu koneksi khusus selama job berjalan lalu dilepas.
function denganKunciCron(nama, fn) {
  return async () => {
    let client = null;
    try {
      client = await db.getClient();
      const key = `bnp_cron:${nama}`;
      const lock = await client.query('SELECT pg_try_advisory_lock(hashtext($1)) AS ok', [key]);
      if (!lock.rows[0] || !lock.rows[0].ok) {
        logger.info({ job: nama }, 'Cron dilewati: instance lain sedang menjalankan job yang sama');
        return;
      }
      try {
        await fn();
      } finally {
        await client.query('SELECT pg_advisory_unlock(hashtext($1))', [key]).catch(() => {});
      }
    } catch (err) {
      logger.error({ job: nama, err: err.message }, 'Cron gagal memperoleh lock / eksekusi');
    } finally {
      if (client) client.release();
    }
  };
}

function startCronJobs() {
  cron.schedule(
    '5 0 * * *',
    denganKunciCron('auto-isolir', async () => {
      try {
        logger.info('Menjalankan sinkronisasi siklus billing & auto-isolir harian');
        const tenants = await db.query("SELECT id FROM tenants WHERE is_active IS NOT FALSE");
        for (const t of tenants.rows) {
          const res = await prosesAutoIsolirHarian(t.id);
          logger.info(
            { tenant: t.id, dicek: res.checked, resetSiklus: res.reset, isolirBaru: res.isolated },
            'Cron tenant selesai'
          );
        }
      } catch (err) {
        logger.error({ err: err.message }, 'Cron gagal');
      }
    }),
    { timezone: 'Asia/Jakarta' }
  );
  logger.info('Penjadwalan billing & auto-isolir aktif (00:05 WIB)');

  // Pengingat tagihan via WhatsApp.
  // Berjalan tiap jam; service akan memeriksa sendiri jam kirim yang diizinkan
  // dan batas harian, sehingga aman untuk nomor WhatsApp pribadi.
  cron.schedule(
    '0 * * * *',
    denganKunciCron('pengingat-wa', async () => {
      try {
        const { susunAntreanPengingat } = require('./reminder.service');
        const tenants = await db.query("SELECT id FROM tenants WHERE is_active IS NOT FALSE");
        for (const t of tenants.rows) {
          const res = await susunAntreanPengingat(t.id);
          if (res.dibuat > 0 || res.alasan) {
            logger.info({ tenant: t.id, dibuat: res.dibuat, alasan: res.alasan }, 'Pengingat WA');
          }
        }
      } catch (err) {
        logger.error({ err: err.message }, 'Cron pengingat gagal');
      }
    }),
    { timezone: 'Asia/Jakarta' }
  );
  logger.info('Penjadwalan pengingat WhatsApp aktif (tiap jam, jam kirim diatur di Pengaturan)');

  // Pemantauan router & pelanggan offline (aktif, bukan pasif).
  // Berjalan tiap 2 menit; gangguan terdeteksi walau tidak ada yang membuka
  // dashboard. Interval bisa diatur lewat MONITOR_INTERVAL_MINUTES di .env.
  const intervalMenit = Math.max(1, Number(process.env.MONITOR_INTERVAL_MINUTES || 2));
  cron.schedule(
    `*/${intervalMenit} * * * *`,
    denganKunciCron('monitoring-router', async () => {
      try {
        const { jalankanPemantauanSemua } = require('./monitoring.service');
        await jalankanPemantauanSemua();
      } catch (err) {
        logger.error({ err: err.message }, 'Cron pemantauan router gagal');
      }
    }),
    { timezone: 'Asia/Jakarta' }
  );
  logger.info({ intervalMenit }, 'Penjadwalan pemantauan router & pelanggan offline aktif');

  // Pemeriksaan SLA tiket tiap 5 menit: tandai tiket yang melewati target
  // dan kirim notifikasi WA sekali per tiket ke nomor CS/Admin tenant.
  cron.schedule(
    '*/5 * * * *',
    denganKunciCron('sla-tiket', async () => {
      try {
        const { prosesSlaSemuaTenant } = require('./sla.service');
        const res = await prosesSlaSemuaTenant();
        if (res.terlambat > 0) logger.info(res, 'Pemeriksaan SLA tiket selesai');
      } catch (err) {
        logger.error({ err: err.message }, 'Cron SLA tiket gagal');
      }
    }),
    { timezone: 'Asia/Jakarta' }
  );
  logger.info('Penjadwalan pemeriksaan SLA tiket aktif (tiap 5 menit)');

  // Pemeriksaan langganan ISP: tandai kedaluwarsa & kirim pengingat WA sekali
  // per periode (H-7, H-1, dan saat berakhir). Berjalan tiap hari 08:00 WIB.
  cron.schedule(
    '0 8 * * *',
    denganKunciCron('langganan-isp', async () => {
      try {
        const { prosesKedaluwarsaDanPengingat } = require('./operator.service');
        await prosesKedaluwarsaDanPengingat();
      } catch (err) {
        logger.error({ err: err.message }, 'Cron langganan ISP gagal');
      }
    }),
    { timezone: 'Asia/Jakarta' }
  );
  logger.info('Penjadwalan pemeriksaan langganan ISP aktif (08:00 WIB)');

  // Sinkronisasi voucher hotspot tiap 2 menit: deteksi voucher mulai dipakai
  // (aktif), hitung masa berlaku, dan catat penjualan agen secara otomatis.
  const hsInterval = Math.max(1, Number(process.env.HOTSPOT_SYNC_INTERVAL_MINUTES || 2));
  cron.schedule(
    `*/${hsInterval} * * * *`,
    denganKunciCron('hotspot-countdown', async () => {
      try {
        const tenants = await db.query("SELECT id FROM tenants WHERE is_active IS NOT FALSE");
        const { syncHotspotCountdown } = require('../routes/hotspot.routes');
        for (const t of tenants.rows) {
          await syncHotspotCountdown(t.id);
        }
      } catch (err) {
        logger.error({ err: err.message }, 'Cron sinkron voucher hotspot gagal');
      }
    }),
    { timezone: 'Asia/Jakarta' }
  );
  logger.info({ hsInterval }, 'Penjadwalan sinkron voucher hotspot aktif');

  // Retry sinkronisasi MikroTik yang sebelumnya gagal (antrean Pending Sync).
  cron.schedule(
    '*/5 * * * *',
    denganKunciCron('retry-mikrotik', async () => {
      try {
        const { prosesPendingSyncMikrotik } = require('./mikrotikSync.service');
        const res = await prosesPendingSyncMikrotik(20);
        if (res.dicoba > 0) logger.info(res, 'Retry sinkron MikroTik selesai');
      } catch (err) {
        logger.error({ err: err.message }, 'Cron retry sinkron MikroTik gagal');
      }
    }),
    { timezone: 'Asia/Jakarta' }
  );
  logger.info('Penjadwalan retry sinkron MikroTik aktif (tiap 5 menit)');

  // Arsip laporan keuangan bulanan otomatis (periode bulan sebelumnya).
  // Berjalan pada tanggal 1 pukul 00:20 WIB.
  cron.schedule(
    '20 0 1 * *',
    denganKunciCron('arsip-keuangan-bulanan', async () => {
      try {
        const { prosesArsipBulananSemuaTenant } = require('./laporan.service');
        const res = await prosesArsipBulananSemuaTenant();
        logger.info(res, 'Arsip laporan keuangan bulanan selesai');
      } catch (err) {
        logger.error({ err: err.message }, 'Cron arsip laporan keuangan gagal');
      }
    }),
    { timezone: 'Asia/Jakarta' }
  );
  logger.info('Penjadwalan arsip laporan keuangan bulanan aktif (tanggal 1, 00:20 WIB)');
}

module.exports = {
  ensureBillingSchema,
  getTodayWibIso,
  normalizeDateIsoWib,
  hitungHariTelatWib,
  generateTagihanBulanan,
  prosesAutoIsolirHarian,
  startCronJobs,
};