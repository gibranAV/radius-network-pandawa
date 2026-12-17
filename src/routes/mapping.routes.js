// File: src/routes/mapping.routes.js
const express = require("express");
const db = require("../config/db");
const mt = require("../services/mikrotik.service");
const { requireAuth } = require("../middlewares/auth");
const { requirePermission } = require("../middlewares/permission");
const { pesanAman } = require("../middlewares/pesanError");

const router = express.Router();
router.use(requireAuth);
router.use(requirePermission("sec-mapping", "sec-infra"));

function parseLatLng(koordRaw, latCol, lngCol) {
  let lat = latCol !== null && latCol !== undefined && latCol !== "" ? Number(latCol) : NaN;
  let lng = lngCol !== null && lngCol !== undefined && lngCol !== "" ? Number(lngCol) : NaN;

  // Deteksi jika kolom latitude dan longitude dibalik (lat > 90, lng valid)
  if (!isNaN(lat) && !isNaN(lng) && Math.abs(lat) > 90 && Math.abs(lng) <= 90) {
    [lat, lng] = [lng, lat];
  }

  // Jika masih tidak valid dari kolom lat/lng, coba parse dari string koordinat
  if ((isNaN(lat) || isNaN(lng) || !(lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180)) && koordRaw) {
    const m = String(koordRaw).match(/(-?\d+\.\d+)\s*[,;\s]\s*(-?\d+\.\d+)/);
    if (m) {
      let a = parseFloat(m[1]);
      let b = parseFloat(m[2]);
      if (Math.abs(a) > 90 && Math.abs(b) <= 90) {
        [a, b] = [b, a]; // data tersimpan sebagai lng,lat → balikkan agar lat,lng
      }
      lat = a;
      lng = b;
    }
  }

  if (
    !isNaN(lat) &&
    !isNaN(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    !(lat === 0 && lng === 0)
  ) {
    return { lat, lng, valid: true };
  }
  return { lat: null, lng: null, valid: false };
}

// GET /api/mapping/topology
router.get("/topology", async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;

    // 1. Ambil seluruh node infrastruktur (SERVER/OLT, ODC, ODP) + jumlah port terpakai
    const infraRes = await db.query(
      `SELECT i.*,
        (SELECT COUNT(*)::int FROM pelanggan pl WHERE COALESCE(pl.odp_id, pl.id_odp) = i.id AND COALESCE(NULLIF(pl.status, ''), pl.status_layanan, 'Aktif') != 'Putus') AS port_terpakai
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
      [tenantId]
    );

    // 2. Ambil seluruh pelanggan + join paket & ODP
    const plgRes = await db.query(
      `SELECT pl.id, pl.router_id,
        COALESCE(NULLIF(pl.kode_pelanggan, ''), pl.id_psb) AS kode_pelanggan,
        pl.nama_ktp AS nama_pelanggan,
        pl.no_hp,
        COALESCE(NULLIF(pl.alamat, ''), pl.alamat_jalan) AS alamat,
        pl.deskripsi_alamat, pl.desa_kelurahan, pl.kecamatan,
        pl.koordinat, pl.latitude, pl.longitude,
        COALESCE(pl.odp_id, pl.id_odp) AS odp_id,
        pl.port_odp, pl.redaman_opm, pl.sn_ont, pl.kriteria,
        COALESCE(NULLIF(pl.pppoe_user, ''), pl.id_secret) AS pppoe_user,
        COALESCE(NULLIF(pl.status, ''), pl.status_layanan, 'Aktif') AS status,
        pk.nama_paket, pk.kecepatan,
        inf.nama_perangkat AS nama_odp, inf.kode_infra AS kode_odp
       FROM pelanggan pl
       LEFT JOIN paket_layanan pk ON pk.id = COALESCE(pl.paket_id, pl.id_paket)
       LEFT JOIN infrastruktur inf ON inf.id = COALESCE(pl.odp_id, pl.id_odp)
       WHERE pl.tenant_id = $1
       ORDER BY pl.nama_ktp ASC`,
      [tenantId]
    );

    // 3. Ambil sesi PPPoE aktif dari router MikroTik (graceful fallback jika router offline/simulasi)
    const activeMap = new Map();
    let mikrotikOnline = false;
    try {
      const routersRes = await db.query(
        "SELECT * FROM mikrotik_routers WHERE tenant_id = $1 ORDER BY is_primary DESC, id ASC",
        [tenantId]
      );
      for (const r of routersRes.rows) {
        if (typeof mt.getActivePppoeMikrotik === "function") {
          const actList = await mt.getActivePppoeMikrotik(r);
          if (Array.isArray(actList)) {
            mikrotikOnline = true;
            actList.forEach((a) => {
              const u = String(a.name || "").trim().toLowerCase();
              if (u) {
                activeMap.set(u, {
                  ip: a.address || "-",
                  uptime: a.uptime || "-",
                  caller_id: a["caller-id"] || "-",
                  router: r.nama_router,
                });
              }
            });
          }
        } else if (typeof mt.getDashboardRouterStats === "function") {
          const stats = await mt.getDashboardRouterStats(r);
          const actList = stats?.activeSessions || stats?.pppoeActive || [];
          if (Array.isArray(actList)) {
            mikrotikOnline = true;
            actList.forEach((a) => {
              const u = String(a.name || "").trim().toLowerCase();
              if (u) {
                activeMap.set(u, {
                  ip: a.address || "-",
                  uptime: a.uptime || "-",
                  caller_id: a["caller-id"] || "-",
                  router: r.nama_router,
                });
              }
            });
          }
        }
      }
    } catch (_) {
      mikrotikOnline = false;
    }

    const infra = infraRes.rows.map((row) => {
      const geo = parseLatLng(row.koordinat, row.latitude, row.longitude);
      return {
        ...row,
        jenis_norm: String(row.jenis || "ODP").trim().toUpperCase(),
        lat: geo.lat,
        lng: geo.lng,
        has_gps: geo.valid,
      };
    });

    const pelanggan = plgRes.rows.map((row) => {
      const geo = parseLatLng(row.koordinat, row.latitude, row.longitude);
      const userKey = String(row.pppoe_user || "").trim().toLowerCase();
      const session = userKey ? activeMap.get(userKey) || null : null;

      return {
        ...row,
        lat: geo.lat,
        lng: geo.lng,
        has_gps: geo.valid,
        is_online: Boolean(session),
        live_session: session,
      };
    });

    res.json({
      ok: true,
      server_time: new Date().toISOString(),
      mikrotik_connected: mikrotikOnline,
      infra,
      pelanggan,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

module.exports = router;