// File: src/routes/settings.routes.js
const express = require("express");
const db = require("../config/db");
const { requireAuth, requireRole } = require("../middlewares/auth");
const { pesanAman } = require("../middlewares/pesanError");
const { getBranding, updateTenantBranding, updateTenantPembayaran } = require("../services/tenant.service");
const paketService = require("../services/paket.service");
const waGateway = require("../services/waGateway.service");
const backupSvc = require("../services/backup.service");

const router = express.Router();

// GET /api/settings/branding - publik (dipakai halaman login & shell sebelum sesi aktif)
// Bila ?kode_isp= diisi, branding milik ISP tersebut yang dikembalikan.
router.get("/branding", async (req, res) => {
  try {
    const kode = String(req.query.kode_isp || req.query.isp || "").trim();
    let tenantId = 1;

    if (kode) {
      const r = await db.query(
        "SELECT id FROM tenants WHERE UPPER(kode_isp) = UPPER($1) AND is_active IS NOT FALSE LIMIT 1",
        [kode]
      );
      if (r.rows.length === 0) {
        return res.status(404).json({ ok: false, error: "Kode ISP tidak ditemukan." });
      }
      tenantId = r.rows[0].id;
    }

    const branding = await getBranding(tenantId);
    res.json({ ok: true, data: branding });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// GET /api/settings/tenant - detail untuk halaman Setting (Super Admin)
router.get("/tenant", requireAuth, requireRole("Super Admin"), async (req, res) => {
  try {
    const tenantId = req.user.tenant_id || 1;
    const branding = await getBranding(tenantId);
    const lg = await db
      .query(
        "SELECT paket, status_langganan, mulai_langganan, akhir_langganan FROM tenants WHERE id = $1 LIMIT 1",
        [tenantId]
      )
      .catch(() => ({ rows: [] }));

    const [paketInfo, pemakaian] = await Promise.all([
      paketService.getPaketTenant(tenantId).catch(() => null),
      paketService.hitungPemakaian(tenantId).catch(() => null),
    ]);

    res.json({ ok: true, data: branding, langganan: lg.rows[0] || null, paket: paketInfo, pemakaian });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// PUT /api/settings/tenant - simpan identitas ISP
router.put("/tenant", requireAuth, requireRole("Super Admin"), async (req, res) => {
  try {
    const tenantId = req.user.tenant_id || 1;

    // Simpan nama lama untuk menyelaraskan template WA yang sudah ada
    const sebelum = await getBranding(tenantId);
    const branding = await updateTenantBranding(tenantId, req.body || {});

    // Jika nama ISP berubah, perbarui seluruh template yang masih memakai
    // nama lama agar pesan WhatsApp ikut mengikuti identitas baru.
    let templateDiperbarui = 0;
    const namaLama = String(sebelum?.nama_isp || "").trim();
    const namaBaru = String(branding?.nama_isp || "").trim();
    if (namaLama && namaBaru && namaLama !== namaBaru) {
      templateDiperbarui = await waGateway
        .sinkronNamaIspTemplate(namaLama, namaBaru, tenantId)
        .catch(() => 0);
    }

    res.json({
      ok: true,
      message:
        templateDiperbarui > 0
          ? `Identitas ISP berhasil disimpan. ${templateDiperbarui} template WA disesuaikan.`
          : "Identitas ISP berhasil disimpan.",
      data: branding,
      templateDiperbarui,
    });
  } catch (err) {
    res.status(400).json({ ok: false, error: pesanAman(err) });
  }
});

// GET /api/settings/pembayaran - Informasi pembayaran & grace period tenant
router.get("/pembayaran", requireAuth, requireRole("Super Admin"), async (req, res) => {
  try {
    const tenantId = req.user.tenant_id || 1;
    const b = await getBranding(tenantId);
    res.json({
      ok: true,
      data: {
        rekening_bank: b.rekening_bank || "",
        rekening_nomor: b.rekening_nomor || "",
        rekening_nama: b.rekening_nama || "",
        qris_url: b.qris_url || "",
        grace_hari: Number(b.grace_hari ?? 1),
      },
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// PUT /api/settings/pembayaran - Simpan rekening, QRIS & grace period isolir
router.put("/pembayaran", requireAuth, requireRole("Super Admin"), async (req, res) => {
  try {
    const tenantId = req.user.tenant_id || 1;
    const data = await updateTenantPembayaran(tenantId, req.body || {});
    res.json({
      ok: true,
      message: "Pengaturan pembayaran berhasil disimpan.",
      data: {
        rekening_bank: data.rekening_bank || "",
        rekening_nomor: data.rekening_nomor || "",
        rekening_nama: data.rekening_nama || "",
        qris_url: data.qris_url || "",
        grace_hari: Number(data.grace_hari ?? 1),
      },
    });
  } catch (err) {
    res.status(400).json({ ok: false, error: pesanAman(err) });
  }
});

// GET /api/settings/backup/status - Status & jadwal backup database
router.get("/backup/status", requireAuth, requireRole("Super Admin"), async (req, res) => {
  try {
    res.json({ ok: true, data: backupSvc.statusBackup() });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// POST /api/settings/backup/jalankan - Jalankan backup manual sekarang
router.post("/backup/jalankan", requireAuth, requireRole("Super Admin"), async (req, res) => {
  try {
    const hasil = await backupSvc.jalankanBackupDb();
    if (!hasil.ok) {
      return res.status(500).json({ ok: false, error: hasil.error || "Backup gagal." });
    }
    res.json({
      ok: true,
      message: `Backup berhasil: ${hasil.file} (${Math.round(hasil.ukuran / 1024)} KB).`,
      data: hasil,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// POST /api/settings/backup/tenant - Backup data milik ISP sendiri (JSON)
router.post("/backup/tenant", requireAuth, requireRole("Super Admin"), async (req, res) => {
  try {
    const tenantId = req.user.tenant_id || 1;
    const hasil = await backupSvc.jalankanBackupTenant(tenantId);
    if (!hasil.ok) {
      return res.status(500).json({ ok: false, error: hasil.error || "Backup tenant gagal." });
    }
    res.json({
      ok: true,
      message: `Backup ISP ${hasil.tenant?.kode_isp || ""} berhasil: ${hasil.nama_file} (${hasil.jumlah_baris} baris).`,
      data: hasil,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// GET /api/settings/backup/tenant/daftar - Daftar file backup milik ISP
router.get("/backup/tenant/daftar", requireAuth, requireRole("Super Admin"), async (req, res) => {
  try {
    const tenantId = req.user.tenant_id || 1;
    const branding = await getBranding(tenantId);
    const daftar = backupSvc.daftarBackupTenant(tenantId, branding.kode_isp);
    res.json({ ok: true, data: daftar });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// GET /api/settings/backup/tenant/unduh/:nama - Unduh file backup milik ISP
router.get("/backup/tenant/unduh/:nama", requireAuth, requireRole("Super Admin"), async (req, res) => {
  try {
    const tenantId = req.user.tenant_id || 1;
    const branding = await getBranding(tenantId);
    const full = backupSvc.pathBackupTenantAman(req.params.nama, branding.kode_isp);
    if (!full || !require("fs").existsSync(full)) {
      return res.status(404).json({ ok: false, error: "File backup tidak ditemukan." });
    }
    res.download(full, req.params.nama);
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

module.exports = router;
