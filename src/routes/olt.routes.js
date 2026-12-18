// File: src/routes/olt.routes.js
const express = require("express");
const db = require("../config/db");
const { requireAuth, requireRole } = require("../middlewares/auth");
const { requirePermission } = require("../middlewares/permission");
const { pesanAman } = require("../middlewares/pesanError");
const oltSvc = require("../services/oltGateway.service");
const crypto = require("../services/crypto.service");
const paketService = require("../services/paket.service");

const router = express.Router();
router.use(requireAuth);
router.use(requirePermission("sec-olt"));

// ================= 1. LIST MULTI-OLT & RINGKASAN KPI OPTIK =================
router.get("/", async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;

    const oltsRes = await db.query(
      `SELECT o.*,
        (SELECT COUNT(*)::int FROM infrastruktur i WHERE i.olt_id = o.id AND UPPER(i.jenis) = 'ODP') AS total_odp,
        (SELECT COUNT(*)::int FROM olt_onus u WHERE u.olt_id = o.id) AS total_onu,
        (SELECT COUNT(*)::int FROM olt_onus u WHERE u.olt_id = o.id AND u.status_onu = 'Online') AS onu_online,
        (SELECT COUNT(*)::int FROM olt_onus u WHERE u.olt_id = o.id AND (u.rx_power <= -27.7 OR u.status_onu = 'LOS')) AS onu_kritis
       FROM olts o
       WHERE o.tenant_id = $1
       ORDER BY o.id ASC`,
      [tenantId]
    );

    const summaryRes = await db.query(
      `SELECT
        COUNT(*)::int AS total_onu,
        COUNT(*) FILTER (WHERE status_onu = 'Online')::int AS onu_online,
        COUNT(*) FILTER (WHERE status_onu = 'Online' AND (rx_power IS NULL OR rx_power > -25.0))::int AS onu_sehat,
        COUNT(*) FILTER (WHERE rx_power <= -27.7 OR status_onu = 'LOS')::int AS onu_kritis
       FROM olt_onus
       WHERE tenant_id = $1`,
      [tenantId]
    );

    const odpCountRes = await db.query(
      `SELECT COUNT(*)::int AS total_odp_terhubung
       FROM infrastruktur
       WHERE tenant_id = $1 AND UPPER(jenis) = 'ODP' AND olt_id IS NOT NULL`,
      [tenantId]
    );

    const olts = oltsRes.rows;
    const totalPon = olts.reduce((acc, item) => acc + Number(item.jumlah_pon || 0), 0);

    res.json({
      ok: true,
      data: olts,
      summary: {
        total_olt: olts.length,
        olt_online: olts.filter((o) => o.status_koneksi === "Online").length,
        total_pon: totalPon,
        total_odp_terhubung: odpCountRes.rows[0]?.total_odp_terhubung || 0,
        ...(summaryRes.rows[0] || { total_onu: 0, onu_online: 0, onu_sehat: 0, onu_kritis: 0 }),
      },
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// ================= 2. TAMBAH / EDIT / HAPUS PERANGKAT OLT =================
router.post("/", requireRole("Super Admin", "Admin Billing", "Teknisi"), async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    await paketService.cekKuota(tenantId, "olt", req.user);
    const nama_olt = String(req.body.nama_olt || "").trim();
    const vendor = String(req.body.vendor || "VSOL").trim().toUpperCase();
    const model = String(req.body.model || "").trim();
    const jumlah_pon = Number(req.body.jumlah_pon || 8);
    const ip_address = String(req.body.ip_address || "").trim();
    const protokol = String(req.body.protokol || "Telnet").trim();
    const port_koneksi = Number(req.body.port_koneksi || 23);
    const username = String(req.body.username || "admin").trim();
    const password_enc = crypto.encrypt(String(req.body.password || "").trim());
    const uplink_mikrotik = String(req.body.uplink_mikrotik || "").trim();
    const catatan = String(req.body.catatan || "").trim();

    if (!nama_olt || !ip_address) {
      return res.status(400).json({ ok: false, error: "Nama OLT dan IP Management wajib diisi." });
    }

    const cntRes = await db.query("SELECT COUNT(*)::int AS total FROM olts WHERE tenant_id = $1", [tenantId]);
    const kode_olt =
      String(req.body.kode_olt || "").trim() || `OLT-${String(cntRes.rows[0].total + 1).padStart(2, "0")}`;

    const insert = await db.query(
      `INSERT INTO olts
       (tenant_id, kode_olt, nama_olt, vendor, model, jumlah_pon, ip_address, protokol, port_koneksi, username, password_enc, uplink_mikrotik, catatan)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       RETURNING *`,
      [
        tenantId,
        kode_olt,
        nama_olt,
        vendor,
        model,
        jumlah_pon,
        ip_address,
        protokol,
        port_koneksi,
        username,
        password_enc,
        uplink_mikrotik,
        catatan,
      ]
    );

    const createdOlt = insert.rows[0];
    const probe = await oltSvc.testOltConnection(createdOlt);

    res.json({
      ok: true,
      message: `Perangkat ${nama_olt} berhasil ditambahkan (${probe.status}).`,
      data: { ...createdOlt, status_koneksi: probe.status },
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.put("/:id", requireRole("Super Admin", "Admin Billing", "Teknisi"), async (req, res) => {
  try {
    const id = Number(req.params.id);
    const tenantId = req.user.tenant_id;
    const existRes = await db.query("SELECT * FROM olts WHERE id = $1 AND tenant_id = $2", [id, tenantId]);
    if (existRes.rows.length === 0) return res.status(404).json({ ok: false, error: "Perangkat OLT tidak ditemukan." });

    const old = existRes.rows[0];
    const kodeFinal = req.body.kode_olt ? String(req.body.kode_olt).trim() : old.kode_olt;
    const namaFinal = req.body.nama_olt ? String(req.body.nama_olt).trim() : old.nama_olt;
    const vendorFinal = req.body.vendor ? String(req.body.vendor).trim().toUpperCase() : old.vendor;
    const modelFinal = req.body.model !== undefined ? String(req.body.model).trim() : old.model;
    const ponFinal = req.body.jumlah_pon !== undefined ? Number(req.body.jumlah_pon) : Number(old.jumlah_pon);
    const ipFinal = req.body.ip_address ? String(req.body.ip_address).trim() : old.ip_address;
    const protoFinal = req.body.protokol ? String(req.body.protokol).trim() : old.protokol;
    const portFinal = req.body.port_koneksi !== undefined ? Number(req.body.port_koneksi) : Number(old.port_koneksi);
    const userFinal = req.body.username !== undefined ? String(req.body.username).trim() : old.username;
    const passFinal =
      req.body.password && String(req.body.password).trim() !== ""
        ? crypto.encrypt(String(req.body.password).trim())
        : old.password_enc;
    const uplinkFinal =
      req.body.uplink_mikrotik !== undefined ? String(req.body.uplink_mikrotik).trim() : old.uplink_mikrotik;
    const catFinal = req.body.catatan !== undefined ? String(req.body.catatan).trim() : old.catatan;

    await db.query(
      `UPDATE olts
       SET kode_olt = $1, nama_olt = $2, vendor = $3, model = $4, jumlah_pon = $5,
           ip_address = $6, protokol = $7, port_koneksi = $8, username = $9,
           password_enc = $10, uplink_mikrotik = $11, catatan = $12, updated_at = NOW()
       WHERE id = $13 AND tenant_id = $14`,
      [
        kodeFinal,
        namaFinal,
        vendorFinal,
        modelFinal,
        ponFinal,
        ipFinal,
        protoFinal,
        portFinal,
        userFinal,
        passFinal,
        uplinkFinal,
        catFinal,
        id,
        tenantId,
      ]
    );

    res.json({ ok: true, message: `Konfigurasi ${namaFinal} berhasil diperbarui.` });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.delete("/:id", requireRole("Super Admin"), async (req, res) => {
  try {
    const id = Number(req.params.id);
    const tenantId = req.user.tenant_id;
    await db.query("UPDATE infrastruktur SET olt_id = NULL, pon_port = NULL WHERE olt_id = $1 AND tenant_id = $2", [
      id,
      tenantId,
    ]);
    await db.query("DELETE FROM olts WHERE id = $1 AND tenant_id = $2", [id, tenantId]);
    res.json({ ok: true, message: "Perangkat OLT berhasil dihapus." });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// ================= 3. TES KONEKSI & SINKRONISASI DATA ONU =================
router.post("/:id/test-connection", async (req, res) => {
  try {
    const id = Number(req.params.id);
    const oltRes = await db.query("SELECT * FROM olts WHERE id = $1 AND tenant_id = $2", [id, req.user.tenant_id]);
    if (oltRes.rows.length === 0) return res.status(404).json({ ok: false, error: "Perangkat OLT tidak ditemukan." });

    const probe = await oltSvc.testOltConnection(oltRes.rows[0]);
    res.json({ ok: probe.ok, message: probe.message, status: probe.status, error: probe.ok ? null : probe.message });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.post("/sync-onus", async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const targetOltId = req.body?.olt_id ? Number(req.body.olt_id) : null;

    const oltsRes = targetOltId
      ? await db.query("SELECT * FROM olts WHERE id = $1 AND tenant_id = $2", [targetOltId, tenantId])
      : await db.query("SELECT * FROM olts WHERE tenant_id = $1 ORDER BY id ASC", [tenantId]);

    if (oltsRes.rows.length === 0) {
      return res.status(400).json({ ok: false, error: "Belum ada perangkat OLT yang terdaftar." });
    }

    let onlineOlt = 0;
    for (const olt of oltsRes.rows) {
      const probe = await oltSvc.testOltConnection(olt);
      if (probe.ok) onlineOlt++;
    }

    const matched = await oltSvc.syncPelangganToOltCache(tenantId, targetOltId);

    res.json({
      ok: true,
      message: `Sinkronisasi selesai: ${onlineOlt}/${oltsRes.rows.length} OLT online, ${matched} ONU pelanggan tersinkron.`,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// ================= 4. MONITORING ONU, REDAMAN & PUSH NAMA PELANGGAN =================
router.get("/onus", async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await db.query(
      `SELECT u.*,
              o.nama_olt, o.kode_olt, o.vendor,
              pl.kode_pelanggan, pl.nama_ktp AS nama_pelanggan, pl.pppoe_user, pl.no_hp, pl.status AS status_pelanggan,
              i.nama_perangkat AS nama_odp
       FROM olt_onus u
       JOIN olts o ON o.id = u.olt_id
       LEFT JOIN pelanggan pl ON pl.id = u.pelanggan_id
       LEFT JOIN infrastruktur i ON i.id = pl.odp_id
       WHERE u.tenant_id = $1
       ORDER BY o.id ASC, u.pon_port ASC, u.onu_id ASC`,
      [tenantId]
    );

    const rows = result.rows.map((r) => ({
      ...r,
      target_nama_olt: r.pelanggan_id
        ? oltSvc.sanitizeOnuCustomerName(r.pppoe_user, r.nama_pelanggan, r.kode_pelanggan)
        : r.nama_onu || "-",
    }));

    res.json({ ok: true, data: rows });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// Simpan / Edit Manual Slot ONU pada OLT
router.post("/onus", requireRole("Super Admin", "Admin Billing", "Teknisi"), async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const olt_id = Number(req.body.olt_id);
    const pon_port = Number(req.body.pon_port || 1);
    const onu_id = Number(req.body.onu_id || 1);
    const sn_ont = String(req.body.sn_ont || "").trim().toUpperCase();
    const status_onu = String(req.body.status_onu || "Online").trim();
    const rx_power = req.body.rx_power !== "" && req.body.rx_power !== null ? Number(req.body.rx_power) : null;
    const pelanggan_id = req.body.pelanggan_id ? Number(req.body.pelanggan_id) : null;

    if (!olt_id || !pon_port || !onu_id) {
      return res.status(400).json({ ok: false, error: "Perangkat OLT, Port PON, dan ID ONU wajib diisi." });
    }

    let namaOnuFinal = String(req.body.nama_onu || "").trim();
    let plgRow = null;
    if (pelanggan_id) {
      const pRes = await db.query(
        "SELECT id, kode_pelanggan, nama AS nama_pelanggan, pppoe_user FROM pelanggan WHERE id = $1 AND tenant_id = $2",
        [pelanggan_id, tenantId]
      );
      plgRow = pRes.rows[0] || null;
      if (plgRow) {
        namaOnuFinal = oltSvc.sanitizeOnuCustomerName(plgRow.pppoe_user, plgRow.nama_pelanggan, plgRow.kode_pelanggan);
      }
    } else if (namaOnuFinal) {
      namaOnuFinal = namaOnuFinal.replace(/\s+/g, "_").replace(/[^a-zA-Z0-9@._-]/g, "_").slice(0, 48);
    }

    const upsert = await db.query(
      `INSERT INTO olt_onus (tenant_id, olt_id, pon_port, onu_id, sn_ont, nama_onu, status_onu, rx_power, pelanggan_id, last_sync)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
       ON CONFLICT (olt_id, pon_port, onu_id)
       DO UPDATE SET
         sn_ont = EXCLUDED.sn_ont,
         nama_onu = EXCLUDED.nama_onu,
         status_onu = EXCLUDED.status_onu,
         rx_power = EXCLUDED.rx_power,
         pelanggan_id = EXCLUDED.pelanggan_id,
         last_sync = NOW(),
         updated_at = NOW()
       RETURNING *`,
      [tenantId, olt_id, pon_port, onu_id, sn_ont, namaOnuFinal, status_onu, rx_power, pelanggan_id]
    );

    let pushInfo = "";
    if (req.body.push_to_olt && plgRow) {
      const oltRes = await db.query("SELECT * FROM olts WHERE id = $1 AND tenant_id = $2", [olt_id, tenantId]);
      if (oltRes.rows[0]) {
        const pushRes = await oltSvc.pushOnuNameToOlt(oltRes.rows[0], upsert.rows[0], plgRow);
        pushInfo = pushRes.ok ? ` • Terkirim ke OLT (${pushRes.formattedName})` : ` • ${pushRes.error}`;
      }
    }

    res.json({
      ok: true,
      message: `Data ONU PON ${pon_port} ID ${onu_id} tersimpan${pushInfo}`,
      data: upsert.rows[0],
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// Kirim / Perbarui Nama 1 Pelanggan (ID_SECRET_NAMA_PELANGGAN) ke OLT
router.post("/onus/:id/sync-name", requireRole("Super Admin", "Admin Billing", "Teknisi"), async (req, res) => {
  try {
    const onuPk = Number(req.params.id);
    const tenantId = req.user.tenant_id;

    const qRes = await db.query(
      `SELECT u.*, o.id AS o_id, o.nama_olt, o.vendor, o.ip_address, o.port_koneksi, o.username, o.password_enc,
              pl.id AS p_id, pl.kode_pelanggan, pl.nama_ktp AS nama_pelanggan, pl.pppoe_user
       FROM olt_onus u
       JOIN olts o ON o.id = u.olt_id
       LEFT JOIN pelanggan pl ON pl.id = u.pelanggan_id
       WHERE u.id = $1 AND u.tenant_id = $2`,
      [onuPk, tenantId]
    );

    if (qRes.rows.length === 0) return res.status(404).json({ ok: false, error: "Data ONU tidak ditemukan." });
    const row = qRes.rows[0];
    if (!row.p_id) {
      return res.status(400).json({ ok: false, error: "ONU ini belum dihubungkan ke data pelanggan." });
    }

    const pushRes = await oltSvc.pushOnuNameToOlt(
      {
        id: row.o_id,
        nama_olt: row.nama_olt,
        vendor: row.vendor,
        ip_address: row.ip_address,
        port_koneksi: row.port_koneksi,
        username: row.username,
        password_enc: row.password_enc,
      },
      row,
      {
        id: row.p_id,
        kode_pelanggan: row.kode_pelanggan,
        nama_pelanggan: row.nama_pelanggan,
        pppoe_user: row.pppoe_user,
      }
    );

    if (!pushRes.ok) {
      return res.status(400).json({ ok: false, error: pushRes.error });
    }

    res.json({ ok: true, message: pushRes.message, formattedName: pushRes.formattedName });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// Sinkronisasi Massal Semua Nama Pelanggan (ID_SECRET_NAMA_PELANGGAN) ke OLT
router.post("/sync-names-bulk", requireRole("Super Admin", "Admin Billing", "Teknisi"), async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const targetOltId = req.body?.olt_id ? Number(req.body.olt_id) : null;

    const params = [tenantId];
    let filterSql = "";
    if (targetOltId) {
      params.push(targetOltId);
      filterSql = ` AND u.olt_id = $2`;
    }

    const qRes = await db.query(
      `SELECT u.*, o.id AS o_id, o.nama_olt, o.vendor, o.ip_address, o.port_koneksi, o.username, o.password_enc,
              pl.id AS p_id, pl.kode_pelanggan, pl.nama_ktp AS nama_pelanggan, pl.pppoe_user
       FROM olt_onus u
       JOIN olts o ON o.id = u.olt_id
       JOIN pelanggan pl ON pl.id = u.pelanggan_id
       WHERE u.tenant_id = $1 ${filterSql}
       ORDER BY o.id ASC, u.pon_port ASC, u.onu_id ASC`,
      params
    );

    if (qRes.rows.length === 0) {
      return res.status(400).json({ ok: false, error: "Tidak ada ONU terhubung pelanggan yang siap disinkronkan." });
    }

    let sukses = 0;
    let gagal = 0;
    for (const row of qRes.rows) {
      const r = await oltSvc.pushOnuNameToOlt(
        {
          id: row.o_id,
          nama_olt: row.nama_olt,
          vendor: row.vendor,
          ip_address: row.ip_address,
          port_koneksi: row.port_koneksi,
          username: row.username,
          password_enc: row.password_enc,
        },
        row,
        {
          id: row.p_id,
          kode_pelanggan: row.kode_pelanggan,
          nama_pelanggan: row.nama_pelanggan,
          pppoe_user: row.pppoe_user,
        }
      );
      if (r.ok) sukses++;
      else gagal++;
    }

    res.json({
      ok: true,
      message: `Sinkronisasi nama ke OLT selesai: ${sukses} berhasil${gagal ? `, ${gagal} gagal/offline` : ""}.`,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// Remote Reboot ONU
router.post("/onus/:id/reboot", requireRole("Super Admin", "Admin Billing", "Teknisi"), async (req, res) => {
  try {
    const onuPk = Number(req.params.id);
    const tenantId = req.user.tenant_id;
    const qRes = await db.query(
      `SELECT u.*, o.id AS o_id, o.nama_olt, o.vendor, o.ip_address, o.port_koneksi, o.username, o.password_enc
       FROM olt_onus u
       JOIN olts o ON o.id = u.olt_id
       WHERE u.id = $1 AND u.tenant_id = $2`,
      [onuPk, tenantId]
    );
    if (qRes.rows.length === 0) return res.status(404).json({ ok: false, error: "Data ONU tidak ditemukan." });

    const row = qRes.rows[0];
    const rbRes = await oltSvc.rebootOnuOnOlt(
      {
        id: row.o_id,
        nama_olt: row.nama_olt,
        vendor: row.vendor,
        ip_address: row.ip_address,
        port_koneksi: row.port_koneksi,
        username: row.username,
        password_enc: row.password_enc,
      },
      row
    );

    if (!rbRes.ok) return res.status(400).json({ ok: false, error: rbRes.error });
    res.json({ ok: true, message: rbRes.message });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.delete("/onus/:id", requireRole("Super Admin", "Teknisi"), async (req, res) => {
  try {
    await db.query("DELETE FROM olt_onus WHERE id = $1 AND tenant_id = $2", [
      Number(req.params.id),
      req.user.tenant_id,
    ]);
    res.json({ ok: true, message: "Entri ONU berhasil dihapus dari monitoring." });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// ================= 5. PEMETAAN KAPASITAS PORT PON & RELASI ODP =================
router.get("/pon-mapping", async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const odpRes = await db.query(
      `SELECT i.id, i.kode_infra, i.nama_perangkat, i.parent_uplink, i.kapasitas_port, i.status, i.olt_id, i.pon_port,
              o.nama_olt, o.kode_olt,
              (SELECT COUNT(*)::int FROM pelanggan pl WHERE pl.odp_id = i.id AND pl.status != 'Putus') AS klien_aktif
       FROM infrastruktur i
       LEFT JOIN olts o ON o.id = i.olt_id
       WHERE i.tenant_id = $1 AND UPPER(i.jenis) = 'ODP'
       ORDER BY o.id ASC NULLS LAST, i.pon_port ASC NULLS LAST, i.nama_perangkat ASC`,
      [tenantId]
    );
    res.json({ ok: true, data: odpRes.rows });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.put("/pon-mapping/:odpId", requireRole("Super Admin", "Admin Billing", "Teknisi"), async (req, res) => {
  try {
    const odpId = Number(req.params.odpId);
    const tenantId = req.user.tenant_id;
    const olt_id = req.body.olt_id ? Number(req.body.olt_id) : null;
    const pon_port = req.body.pon_port ? Number(req.body.pon_port) : null;

    let uplinkLabel = null;
    if (olt_id) {
      const oRes = await db.query("SELECT nama_olt, kode_olt FROM olts WHERE id = $1 AND tenant_id = $2", [
        olt_id,
        tenantId,
      ]);
      if (oRes.rows[0]) {
        uplinkLabel = `${oRes.rows[0].nama_olt} (PON ${pon_port || 1})`;
      }
    }

    await db.query(
      `UPDATE infrastruktur
       SET olt_id = $1,
           pon_port = $2,
           parent_uplink = COALESCE($3, parent_uplink)
       WHERE id = $4 AND tenant_id = $5`,
      [olt_id, pon_port, uplinkLabel, odpId, tenantId]
    );

    res.json({ ok: true, message: "Pemetaan ODP ke Port PON OLT berhasil disimpan." });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

module.exports = router;