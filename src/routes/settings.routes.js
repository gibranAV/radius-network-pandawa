// File: src/routes/settings.routes.js
const express = require("express");
const { requireAuth, requireRole } = require("../middlewares/auth");
const { pesanAman } = require("../middlewares/pesanError");
const { getBranding, updateTenantBranding } = require("../services/tenant.service");

const router = express.Router();

// GET /api/settings/branding - publik (dipakai halaman login & shell sebelum sesi aktif)
router.get("/branding", async (req, res) => {
  try {
    const branding = await getBranding(1);
    res.json({ ok: true, data: branding });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// GET /api/settings/tenant - detail untuk halaman Setting (Super Admin)
router.get("/tenant", requireAuth, requireRole("Super Admin"), async (req, res) => {
  try {
    const branding = await getBranding(req.user.tenant_id || 1);
    res.json({ ok: true, data: branding });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// PUT /api/settings/tenant - simpan identitas ISP
router.put("/tenant", requireAuth, requireRole("Super Admin"), async (req, res) => {
  try {
    const branding = await updateTenantBranding(req.user.tenant_id || 1, req.body || {});
    res.json({
      ok: true,
      message: "Identitas ISP berhasil disimpan.",
      data: branding,
    });
  } catch (err) {
    res.status(400).json({ ok: false, error: pesanAman(err) });
  }
});

module.exports = router;
