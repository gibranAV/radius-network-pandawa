// File: src/routes/operator.routes.js
// Endpoint khusus Operator Platform untuk mengelola tenant (ISP).
const express = require("express");
const { requireAuth } = require("../middlewares/auth");
const { requireOperator } = require("../middlewares/permission");
const { pesanAman } = require("../middlewares/pesanError");
const operator = require("../services/operator.service");
const paketService = require("../services/paket.service");

const router = express.Router();
router.use(requireAuth, requireOperator);

// ================= PERMOHONAN LANGGANAN ISP =================
router.get("/permohonan", async (req, res) => {
  try {
    res.json({ ok: true, data: await operator.daftarPermohonan(req.query.status || null) });
  } catch (err) {
    res.status(500).json({ ok: false, message: pesanAman(err) });
  }
});

router.post("/permohonan/bersihkan", async (req, res) => {
  try {
    const hasil = await operator.bersihkanPermohonanSelesai();
    res.json({ ok: true, message: `${hasil.dihapus} permohonan yang sudah diproses dibersihkan.`, data: hasil });
  } catch (err) {
    res.status(400).json({ ok: false, message: pesanAman(err) });
  }
});

router.delete("/permohonan/:id", async (req, res) => {
  try {
    const data = await operator.hapusPermohonan(req.params.id);
    res.json({ ok: true, message: `Permohonan ${data.nama_isp} dihapus.`, data });
  } catch (err) {
    res.status(400).json({ ok: false, message: pesanAman(err) });
  }
});

router.post("/permohonan/:id/setujui", async (req, res) => {
  try {
    const hasil = await operator.setujuiPermohonan(
      req.params.id,
      req.body || {},
      req.user.nama || req.user.username
    );
    res.json({
      ok: true,
      message: `ISP ${hasil.tenant.nama_isp} berhasil dibuat dari permohonan.`,
      data: hasil.tenant,
      admin: hasil.admin,
      kredensial: hasil.kredensial,
    });
  } catch (err) {
    res.status(400).json({ ok: false, message: pesanAman(err) });
  }
});

router.post("/permohonan/:id/tolak", async (req, res) => {
  try {
    const data = await operator.tolakPermohonan(
      req.params.id,
      req.body?.catatan_operator || "",
      req.user.nama || req.user.username
    );
    res.json({ ok: true, message: "Permohonan ditolak.", data });
  } catch (err) {
    res.status(400).json({ ok: false, message: pesanAman(err) });
  }
});

// GET /api/operator/paket - Daftar paket langganan yang tersedia
router.get("/paket", async (req, res) => {
  try {
    res.json({ ok: true, data: await paketService.daftarPaket() });
  } catch (err) {
    res.status(500).json({ ok: false, message: pesanAman(err) });
  }
});

// GET /api/operator/tenants - Daftar seluruh ISP
router.get("/tenants", async (req, res) => {
  try {
    res.json({ ok: true, data: await operator.daftarTenant() });
  } catch (err) {
    res.status(500).json({ ok: false, message: pesanAman(err) });
  }
});

// POST /api/operator/tenants - Buat ISP baru + akun admin pertamanya
router.post("/tenants", async (req, res) => {
  try {
    const hasil = await operator.buatTenant(req.body || {});
    res.json({
      ok: true,
      // Kredensial hanya dikirim SEKALI dan sengaja tidak dimasukkan ke
      // "message" agar tidak tercatat di audit log.
      message: `ISP ${hasil.tenant.nama_isp} berhasil dibuat.`,
      data: hasil.tenant,
      admin: hasil.admin,
      kredensial: hasil.kredensial,
    });
  } catch (err) {
    res.status(400).json({ ok: false, message: pesanAman(err) });
  }
});

// PUT /api/operator/tenants/:id - Ubah paket, status, atau masa aktif
router.put("/tenants/:id", async (req, res) => {
  try {
    const data = await operator.ubahTenant(req.params.id, req.body || {});
    res.json({ ok: true, message: "Data ISP diperbarui.", data });
  } catch (err) {
    res.status(400).json({ ok: false, message: pesanAman(err) });
  }
});

// POST /api/operator/tenants/:id/perpanjang - Tambah masa aktif (bulan)
router.post("/tenants/:id/perpanjang", async (req, res) => {
  try {
    const data = await operator.perpanjangTenant(req.params.id, req.body?.bulan || 1);
    res.json({ ok: true, message: `Masa aktif ${data.nama_isp} diperpanjang.`, data });
  } catch (err) {
    res.status(400).json({ ok: false, message: pesanAman(err) });
  }
});

// POST /api/operator/tenants/:id/status - Aktifkan / suspend ISP
router.post("/tenants/:id/status", async (req, res) => {
  try {
    const data = await operator.setStatusTenant(req.params.id, req.body?.status);
    res.json({
      ok: true,
      message:
        data.status_langganan === "Suspended"
          ? `${data.nama_isp} ditangguhkan.`
          : `${data.nama_isp} diaktifkan kembali.`,
      data,
    });
  } catch (err) {
    res.status(400).json({ ok: false, message: pesanAman(err) });
  }
});

// POST /api/operator/tenants/:id/reset-password - Buat ulang password admin ISP
router.post("/tenants/:id/reset-password", async (req, res) => {
  try {
    const hasil = await operator.resetPasswordAdmin(req.params.id);
    res.json({
      ok: true,
      message: "Password admin ISP berhasil dibuat ulang. Kirim kredensial baru kepada ISP.",
      admin: hasil.admin,
      kredensial: { username: hasil.admin.username, password: hasil.password },
    });
  } catch (err) {
    res.status(400).json({ ok: false, message: pesanAman(err) });
  }
});

// ================= INVOICE LANGGANAN =================
// GET /api/operator/tenants/:id/invoice - Daftar tagihan + ringkasan tenant
router.get("/tenants/:id/invoice", async (req, res) => {
  try {
    res.json({ ok: true, ...(await operator.daftarInvoice(req.params.id)) });
  } catch (err) {
    res.status(400).json({ ok: false, message: pesanAman(err) });
  }
});

// POST /api/operator/tenants/:id/invoice - Buat tagihan (belum bayar)
router.post("/tenants/:id/invoice", async (req, res) => {
  try {
    const data = await operator.buatInvoice(req.params.id, req.body || {});
    res.json({ ok: true, message: `Tagihan ${data.no_invoice} dibuat.`, data });
  } catch (err) {
    res.status(400).json({ ok: false, message: pesanAman(err) });
  }
});

// POST /api/operator/tenants/:id/invoice/:invId/bayar - Tandai lunas + perpanjang
router.post("/tenants/:id/invoice/:invId/bayar", async (req, res) => {
  try {
    const hasil = await operator.bayarInvoice(req.params.id, req.params.invId, {
      ...(req.body || {}),
      dicatat_oleh: req.user.nama || req.user.username || "Operator",
    });
    res.json({
      ok: true,
      message: `Pembayaran dicatat. Masa aktif ${hasil.tenant.nama_isp} diperpanjang sampai ${hasil.tenant.akhir_langganan}.`,
      data: hasil,
    });
  } catch (err) {
    res.status(400).json({ ok: false, message: pesanAman(err) });
  }
});

// POST /api/operator/tenants/:id/invoice/:invId/batal
router.post("/tenants/:id/invoice/:invId/batal", async (req, res) => {
  try {
    const data = await operator.batalInvoice(req.params.id, req.params.invId);
    res.json({ ok: true, message: `Tagihan ${data.no_invoice} dibatalkan.`, data });
  } catch (err) {
    res.status(400).json({ ok: false, message: pesanAman(err) });
  }
});

// DELETE /api/operator/tenants/:id - Hapus ISP permanen (wajib ketik kode ISP)
router.delete("/tenants/:id", async (req, res) => {
  try {
    if (Number(req.params.id) === Number(req.user.tenant_id)) {
      return res.status(400).json({ ok: false, message: "Tidak dapat menghapus tenant milik akun Anda sendiri." });
    }
    const hasil = await operator.hapusTenant(req.params.id, req.body?.kode_konfirmasi);
    res.json({ ok: true, message: `ISP ${hasil.tenant.nama_isp} dihapus permanen.`, data: hasil });
  } catch (err) {
    res.status(400).json({ ok: false, message: pesanAman(err) });
  }
});

module.exports = router;
