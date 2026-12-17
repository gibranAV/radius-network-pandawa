// File: src/routes/monitoring.routes.js
// Endpoint status pemantauan router & pelanggan offline.
const express = require("express");
const monitoring = require("../services/monitoring.service");
const { requireAuth } = require("../middlewares/auth");
const { pesanAman } = require("../middlewares/pesanError");

const router = express.Router();
router.use(requireAuth);

// GET /api/monitoring/status - Status router, pelanggan offline, riwayat kejadian
router.get("/status", async (req, res) => {
  try {
    const data = await monitoring.getStatusMonitoring(req.user.tenant_id || 1);
    res.json({ ok: true, data });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// POST /api/monitoring/jalankan - Jalankan pemantauan sekarang juga (manual)
router.post("/jalankan", async (req, res) => {
  try {
    const hasil = await monitoring.jalankanPemantauanTenant(req.user.tenant_id || 1);
    res.json({
      ok: true,
      message:
        `Pemantauan selesai: ${hasil.router_online}/${hasil.router_total} router online, ` +
        `${hasil.pelanggan_offline} pelanggan aktif offline` +
        (hasil.pelanggan_baru_offline > 0
          ? ` (${hasil.pelanggan_baru_offline} baru melewati batas waktu).`
          : "."),
      data: hasil,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

module.exports = router;