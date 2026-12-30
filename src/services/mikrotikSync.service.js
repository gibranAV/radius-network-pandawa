// File: src/services/mikrotikSync.service.js
// Antrean retry sinkronisasi MikroTik (pengganti sheet Pending_Sync pada GAS).
// Jika router gagal dihubungi / menolak perubahan, aksi dicatat ke tabel
// mikrotik_pending_sync lalu dicoba ulang otomatis oleh cron.
const db = require('../config/db');
const logger = require('../config/logger');

const MAKS_PERCOBAAN = 50;
let schemaReady = null;

async function ensureSchema() {
  if (schemaReady) return schemaReady;
  schemaReady = (async () => {
    await db.query(`
      CREATE TABLE IF NOT EXISTS mikrotik_pending_sync (
        id SERIAL PRIMARY KEY,
        tenant_id INTEGER NOT NULL,
        jenis VARCHAR(30) NOT NULL DEFAULT 'PELANGGAN',
        ref_id INTEGER,
        aksi VARCHAR(40) NOT NULL DEFAULT 'SYNC_PELANGGAN',
        payload JSONB NOT NULL DEFAULT '{}'::jsonb,
        status VARCHAR(20) NOT NULL DEFAULT 'MENUNGGU',
        percobaan INTEGER NOT NULL DEFAULT 0,
        last_error TEXT DEFAULT '',
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW(),
        selesai_at TIMESTAMPTZ
      )
    `);
    await db.query(`
      CREATE INDEX IF NOT EXISTS idx_mt_pending_status
        ON mikrotik_pending_sync (status, id)
    `);
    await db.query(`
      CREATE INDEX IF NOT EXISTS idx_mt_pending_tenant
        ON mikrotik_pending_sync (tenant_id, status)
    `);
  })().catch((err) => {
    schemaReady = null;
    throw err;
  });
  return schemaReady;
}

async function catatPendingSync({
  tenantId,
  jenis = 'PELANGGAN',
  refId = null,
  aksi = 'SYNC_PELANGGAN',
  payload = {},
  error = '',
}) {
  try {
    await ensureSchema();
    // Gabungkan dengan baris MENUNGGU yang sama agar antrean tidak menumpuk.
    // Untuk pelanggan kuncinya ref_id; untuk voucher hotspot kuncinya username.
    const usernameKey = String((payload && payload.username) || '').slice(0, 150);
    const cek = await db.query(
      `SELECT id FROM mikrotik_pending_sync
        WHERE tenant_id = $1 AND jenis = $2 AND aksi = $3
          AND status = 'MENUNGGU'
          AND (
            ($4::int IS NOT NULL AND ref_id = $4)
            OR ($4::int IS NULL AND COALESCE(payload->>'username', '') = $5)
          )
        ORDER BY id DESC LIMIT 1`,
      [tenantId, jenis, aksi, refId, usernameKey]
    );
    const pesanError = String(error || '').slice(0, 1000);
    if (cek.rows.length > 0) {
      await db.query(
        `UPDATE mikrotik_pending_sync
            SET payload = $1::jsonb, last_error = $2, updated_at = NOW()
          WHERE id = $3`,
        [JSON.stringify(payload || {}), pesanError, cek.rows[0].id]
      );
      return { ok: true, id: cek.rows[0].id, updated: true };
    }

    const ins = await db.query(
      `INSERT INTO mikrotik_pending_sync
         (tenant_id, jenis, ref_id, aksi, payload, last_error)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6)
       RETURNING id`,
      [tenantId, jenis, refId, aksi, JSON.stringify(payload || {}), pesanError]
    );
    return { ok: true, id: ins.rows[0].id, updated: false };
  } catch (err) {
    logger.error({ err: err.message }, 'Gagal mencatat pending sync MikroTik');
    return { ok: false, error: err.message };
  }
}

// Catat antrean hanya bila sinkronisasi pelanggan gagal / router belum siap.
async function catatJikaGagalSync(tenantId, pelangganId, payload, syncRes) {
  if (syncRes && syncRes.ok) return { ok: true, skipped: true };
  return catatPendingSync({
    tenantId,
    jenis: 'PELANGGAN',
    refId: pelangganId || null,
    aksi: 'SYNC_PELANGGAN',
    payload: payload || {},
    error: (syncRes && (syncRes.error || syncRes.message)) || 'Sinkronisasi gagal.',
  });
}

async function getRouterTenant(tenantId, routerId = null) {
  if (routerId) {
    const r = await db.query(
      'SELECT * FROM mikrotik_routers WHERE id = $1 AND tenant_id = $2 LIMIT 1',
      [routerId, tenantId]
    );
    if (r.rows.length > 0) return r.rows[0];
  }
  const p = await db.query(
    'SELECT * FROM mikrotik_routers WHERE tenant_id = $1 ORDER BY is_primary DESC, id ASC LIMIT 1',
    [tenantId]
  );
  return p.rows[0] || null;
}

async function prosesPendingSyncMikrotik(batas = 20) {
  await ensureSchema();
  // Lazy require untuk menghindari ketergantungan melingkar.
  const mt = require('./mikrotik.service');
  const maks = Math.max(1, Number(batas) || 20);

  const antrean = await db.query(
    `SELECT * FROM mikrotik_pending_sync
      WHERE status = 'MENUNGGU'
      ORDER BY id ASC
      LIMIT $1`,
    [maks]
  );

  const hasil = { dicoba: 0, berhasil: 0, gagal: 0 };

  for (const row of antrean.rows) {
    hasil.dicoba++;
    try {
      const payload = row.payload || {};
      const routerRow = await getRouterTenant(row.tenant_id, payload.router_id || null);
      if (!routerRow) throw new Error('Router MikroTik tenant belum dikonfigurasi.');

      let syncRes;
      if (row.jenis === 'HOTSPOT_VOUCHER') {
        syncRes = await mt.panggilRestMikrotik(
          'PUT',
          '/ip/hotspot/user',
          {
            name: payload.username,
            password: payload.password,
            profile: payload.profile,
            comment: payload.comment,
          },
          routerRow
        );
      } else {
        if (!row.ref_id) throw new Error('Referensi pelanggan kosong.');
        const plgRes = await db.query(
          'SELECT * FROM pelanggan WHERE id = $1 AND tenant_id = $2 LIMIT 1',
          [row.ref_id, row.tenant_id]
        );
        if (plgRes.rows.length === 0) throw new Error('Pelanggan sudah dihapus.');
        const plg = plgRes.rows[0];

        let profile = payload.mikrotik_profile || plg.mikrotik_profile || '';
        if (!profile && (plg.paket_id || plg.id_paket)) {
          const pk = await db.query(
            'SELECT mikrotik_profile, nama_paket FROM paket_layanan WHERE id = $1 AND tenant_id = $2 LIMIT 1',
            [plg.paket_id || plg.id_paket, row.tenant_id]
          );
          if (pk.rows.length > 0) {
            profile = pk.rows[0].mikrotik_profile || pk.rows[0].nama_paket || '';
          }
        }

        syncRes = await mt.syncPelangganKeMikrotik(
          {
            ...plg,
            nama_pelanggan: plg.nama_ktp || plg.nama_pelanggan,
            mikrotik_profile: profile,
          },
          routerRow
        );
      }

      if (syncRes && syncRes.ok) {
        await db.query(
          `UPDATE mikrotik_pending_sync
              SET status = 'SELESAI',
                  percobaan = percobaan + 1,
                  last_error = $1,
                  updated_at = NOW(),
                  selesai_at = NOW()
            WHERE id = $2`,
          [syncRes.simulated ? 'Simulasi (MT_WRITE_ENABLED=false).' : 'Berhasil disinkronkan.', row.id]
        );
        hasil.berhasil++;
      } else {
        throw new Error((syncRes && (syncRes.error || syncRes.message)) || 'Sinkronisasi gagal.');
      }
    } catch (err) {
      const percobaanBaru = Number(row.percobaan || 0) + 1;
      const statusBaru = percobaanBaru >= MAKS_PERCOBAAN ? 'GAGAL' : 'MENUNGGU';
      await db
        .query(
          `UPDATE mikrotik_pending_sync
              SET status = $1, percobaan = $2, last_error = $3, updated_at = NOW()
            WHERE id = $4`,
          [statusBaru, percobaanBaru, String(err.message || err).slice(0, 1000), row.id]
        )
        .catch(() => {});
      hasil.gagal++;
      logger.warn({ id: row.id, jenis: row.jenis, err: err.message }, 'Retry sinkron MikroTik gagal');
    }
  }

  return hasil;
}

async function daftarPendingSync(tenantId, limit = 100) {
  await ensureSchema();
  const res = await db.query(
    `SELECT * FROM mikrotik_pending_sync
      WHERE tenant_id = $1
      ORDER BY (status = 'MENUNGGU') DESC, id DESC
      LIMIT $2`,
    [tenantId, limit]
  );
  return res.rows;
}

module.exports = {
  ensureSchema,
  catatPendingSync,
  catatJikaGagalSync,
  prosesPendingSyncMikrotik,
  daftarPendingSync,
};
