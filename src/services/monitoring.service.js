// File: src/services/monitoring.service.js
// Pemantauan aktif (terjadwal) untuk router MikroTik & pelanggan PPPoE.
//
// Tujuan: gangguan terdeteksi walaupun tidak ada yang membuka dashboard.
// Dijalankan oleh cron tiap beberapa menit sekali (lihat cron.service.js).
//
// Data yang disimpan:
// - Status router  : online/offline, waktu cek, latency, pesan error
// - Status pelanggan: kapan terakhir online, sejak kapan offline,
//   dan apakah sudah diberi notifikasi (agar tidak spam)
// - Riwayat kejadian: tabel monitoring_events (router/pelanggan naik-turun)
const db = require("../config/db");
const mt = require("./mikrotik.service");
const logger = require("../config/logger");

let schemaSiap = null;

async function ensureMonitoringSchema() {
  if (schemaSiap) return schemaSiap;
  schemaSiap = (async () => {
    // Kolom status pada tabel router (mirip pola tabel olts)
    await db.query(`
      ALTER TABLE mikrotik_routers
        ADD COLUMN IF NOT EXISTS status_koneksi VARCHAR(30) DEFAULT 'Belum Dicek',
        ADD COLUMN IF NOT EXISTS last_checked TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS latency_ms INTEGER,
        ADD COLUMN IF NOT EXISTS last_error TEXT DEFAULT ''
    `);

    // Kolom pemantauan offline pada pelanggan
    await db.query(`
      ALTER TABLE pelanggan
        ADD COLUMN IF NOT EXISTS last_online_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS offline_since TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS offline_notified BOOLEAN DEFAULT FALSE
    `);

    // Riwayat kejadian penting (router/pelanggan online & offline)
    await db.query(`
      CREATE TABLE IF NOT EXISTS monitoring_events (
        id SERIAL PRIMARY KEY,
        tenant_id INTEGER NOT NULL DEFAULT 1,
        jenis VARCHAR(30) NOT NULL,          -- 'router' | 'pelanggan'
        target_id INTEGER,
        nama VARCHAR(180) DEFAULT '',
        status VARCHAR(30) NOT NULL,         -- 'offline' | 'online'
        detail TEXT DEFAULT '',
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    await db.query(`
      CREATE INDEX IF NOT EXISTS idx_monitoring_events_waktu
        ON monitoring_events (tenant_id, created_at DESC)
    `).catch(() => {});
  })().catch((err) => {
    schemaSiap = null;
    throw err;
  });
  return schemaSiap;
}

function ambilBatasOfflineMenit() {
  const n = Number(process.env.MONITOR_OFFLINE_MINUTES || 60);
  return Number.isFinite(n) && n > 0 ? n : 60;
}

async function catatEvent(tenantId, jenis, targetId, nama, status, detail) {
  try {
    await db.query(
      `INSERT INTO monitoring_events (tenant_id, jenis, target_id, nama, status, detail)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [tenantId, jenis, targetId || null, String(nama || "").slice(0, 180), status, String(detail || "").slice(0, 500)]
    );
  } catch (err) {
    logger.warn({ err: err.message }, "Gagal mencatat monitoring_events");
  }
}

// Memantau satu router: status, latency, dan daftar pelanggan yang online.
async function pantauRouter(routerCfg) {
  const mulai = Date.now();
  let hasil;

  try {
    hasil = await mt.getDashboardMikrotik(routerCfg);
  } catch (err) {
    hasil = { status: "offline", error: err.message || "Tidak dapat terhubung ke router" };
  }
  const latencyMs = Date.now() - mulai;
  const online = hasil && hasil.status === "online";

  const lamaRes = await db.query(
    "SELECT status_koneksi FROM mikrotik_routers WHERE id = $1",
    [routerCfg.id]
  );
  const statusLama = String(lamaRes.rows[0]?.status_koneksi || "").toLowerCase();

  await db.query(
    `UPDATE mikrotik_routers
        SET status_koneksi = $1, last_checked = NOW(), latency_ms = $2, last_error = $3
      WHERE id = $4`,
    [online ? "Online" : "Offline", online ? latencyMs : null, online ? "" : String(hasil?.error || "").slice(0, 500), routerCfg.id]
  );

  if (online && statusLama !== "online") {
    await catatEvent(routerCfg.tenant_id, "router", routerCfg.id, routerCfg.nama_router, "online", "Router kembali terhubung.");
  } else if (!online && statusLama !== "offline") {
    await catatEvent(
      routerCfg.tenant_id,
      "router",
      routerCfg.id,
      routerCfg.nama_router,
      "offline",
      hasil?.error || "Router tidak dapat dihubungi lewat REST API."
    );
  }

  return { online, latencyMs, error: online ? null : hasil?.error || null };
}

// Memantau pelanggan berdasarkan daftar sesi PPPoE aktif pada router.
async function pantauPelangganRouter(routerCfg) {
  const tenantId = routerCfg.tenant_id;
  let actives;
  try {
    actives = await mt.getDaftarActiveMikrotik(routerCfg);
  } catch (_) {
    return { dipantau: 0, offline: 0, pelangganOffline: [] };
  }

  const aktifSet = new Set(
    (Array.isArray(actives) ? actives : [])
      .map((a) => String(a.name || "").trim().toLowerCase())
      .filter(Boolean)
  );

  // Ambil pelanggan yang seharusnya aktif (bukan isolir/putus/non aktif)
  const plgRes = await db.query(
    `SELECT id, nama_ktp, pppoe_user, id_secret, kode_pelanggan
       FROM pelanggan
      WHERE tenant_id = $1
        AND LOWER(COALESCE(NULLIF(status, ''), status_layanan, 'Aktif')) = 'aktif'
        AND COALESCE(NULLIF(pppoe_user, ''), id_secret) IS NOT NULL
        AND COALESCE(NULLIF(pppoe_user, ''), id_secret) <> ''`,
    [tenantId]
  );

  const batasMenit = ambilBatasOfflineMenit();
  const sekarang = Date.now();
  const offlineBaru = [];
  let hitungOffline = 0;

  for (const pl of plgRes.rows) {
    const nama = String(pl.pppoe_user || pl.id_secret || "").trim().toLowerCase();
    if (!nama) continue;

    if (aktifSet.has(nama)) {
      // Online -> tampilkan kembali
      await db.query(
        `UPDATE pelanggan
            SET last_online_at = NOW(), offline_since = NULL, offline_notified = FALSE
          WHERE id = $1
            AND (offline_since IS NOT NULL OR last_online_at IS NULL OR last_online_at < NOW() - INTERVAL '1 minute')`,
        [pl.id]
      );
    } else {
      hitungOffline++;

      // Tandai awal offline jika belum
      await db.query(
        `UPDATE pelanggan
            SET offline_since = COALESCE(offline_since, NOW())
          WHERE id = $1 AND offline_since IS NULL`,
        [pl.id]
      );

      // Ambil data offline_since & notified
      const statusRes = await db.query(
        "SELECT offline_since, offline_notified FROM pelanggan WHERE id = $1",
        [pl.id]
      );
      const row = statusRes.rows[0];
      if (!row) continue;

      const offlineMs = row.offline_since ? sekarang - new Date(row.offline_since).getTime() : 0;
      const menitOffline = Math.floor(offlineMs / 60000);

      if (!row.offline_notified && menitOffline >= batasMenit) {
        await db.query("UPDATE pelanggan SET offline_notified = TRUE WHERE id = $1", [pl.id]);
        await catatEvent(
          tenantId,
          "pelanggan",
          pl.id,
          pl.nama_ktp || pl.kode_pelanggan || nama,
          "offline",
          `PPPoE ${pl.pppoe_user || pl.id_secret} tidak online lebih dari ${batasMenit} menit.`
        );
        offlineBaru.push({
          id: pl.id,
          nama: pl.nama_ktp || pl.kode_pelanggan || "-",
          pppoe_user: pl.pppoe_user || pl.id_secret || "-",
          menit_offline: menitOffline,
        });
      }
    }
  }

  return { dipantau: plgRes.rows.length, offline: hitungOffline, pelangganOffline: offlineBaru };
}

// Jalankan pemantauan untuk satu tenant.
async function jalankanPemantauanTenant(tenantId) {
  await ensureMonitoringSchema();

  const routerRes = await db.query(
    "SELECT * FROM mikrotik_routers WHERE tenant_id = $1 AND sync_enabled IS NOT FALSE ORDER BY is_primary DESC, id ASC",
    [tenantId]
  );

  let routerOnline = 0;
  let routerOffline = 0;
  let pelangganOfflineTotal = 0;
  const offlineList = [];

  for (const r of routerRes.rows) {
    const status = await pantauRouter(r);
    if (status.online) {
      routerOnline++;
      const hasilPlg = await pantauPelangganRouter(r);
      pelangganOfflineTotal += hasilPlg.offline;
      offlineList.push(...hasilPlg.pelangganOffline);
    } else {
      routerOffline++;
    }
  }

  const ringkas = {
    tenant_id: tenantId,
    router_total: routerRes.rows.length,
    router_online: routerOnline,
    router_offline: routerOffline,
    pelanggan_offline: pelangganOfflineTotal,
    pelanggan_baru_offline: offlineList.length,
    batas_offline_menit: ambilBatasOfflineMenit(),
  };

  logger.info(ringkas, "Pemantauan router & pelanggan selesai");
  return { ...ringkas, pelangganOffline: offlineList };
}

// Jalankan untuk semua tenant aktif. Dipanggil oleh cron.
async function jalankanPemantauanSemua() {
  await ensureMonitoringSchema();
  const tenants = await db.query("SELECT id FROM tenants WHERE is_active IS NOT FALSE");
  const hasil = [];
  for (const t of tenants.rows) {
    try {
      hasil.push(await jalankanPemantauanTenant(t.id));
    } catch (err) {
      logger.error({ tenant: t.id, err: err.message }, "Pemantauan tenant gagal");
    }
  }
  return hasil;
}

// Ringkasan untuk halaman Router / Dashboard / API.
async function getStatusMonitoring(tenantId) {
  await ensureMonitoringSchema();

  const routerRes = await db.query(
    `SELECT id, nama_router, host_url, is_primary, status_koneksi, last_checked, latency_ms, last_error
       FROM mikrotik_routers
      WHERE tenant_id = $1
      ORDER BY is_primary DESC, id ASC`,
    [tenantId]
  );

  const plgRes = await db.query(
    `SELECT
       COUNT(*) FILTER (WHERE LOWER(COALESCE(NULLIF(status, ''), status_layanan, 'Aktif')) = 'aktif'
                          AND offline_since IS NOT NULL)::int AS offline_sekarang,
       COUNT(*) FILTER (WHERE offline_notified = TRUE
                          AND LOWER(COALESCE(NULLIF(status, ''), status_layanan, 'Aktif')) = 'aktif')::int AS offline_dilaporkan
     FROM pelanggan
     WHERE tenant_id = $1`,
    [tenantId]
  );

  const offlineList = await db.query(
    `SELECT id, nama_ktp, pppoe_user, id_secret, kode_pelanggan, offline_since, last_online_at
       FROM pelanggan
      WHERE tenant_id = $1
        AND LOWER(COALESCE(NULLIF(status, ''), status_layanan, 'Aktif')) = 'aktif'
        AND offline_since IS NOT NULL
      ORDER BY offline_since ASC
      LIMIT 50`,
    [tenantId]
  );

  const events = await db.query(
    `SELECT id, jenis, target_id, nama, status, detail, created_at
       FROM monitoring_events
      WHERE tenant_id = $1
      ORDER BY id DESC
      LIMIT 25`,
    [tenantId]
  );

  return {
    router: routerRes.rows,
    pelanggan: plgRes.rows[0] || { offline_sekarang: 0, offline_dilaporkan: 0 },
    pelanggan_offline_list: offlineList.rows,
    events: events.rows,
    batas_offline_menit: ambilBatasOfflineMenit(),
    interval_menit: Number(process.env.MONITOR_INTERVAL_MINUTES || 2),
  };
}

module.exports = {
  ensureMonitoringSchema,
  jalankanPemantauanSemua,
  jalankanPemantauanTenant,
  getStatusMonitoring,
  ambilBatasOfflineMenit,
};