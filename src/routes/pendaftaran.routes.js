// File: src/routes/pendaftaran.routes.js
// Endpoint publik untuk calon ISP yang ingin mengajukan langganan.
// Tidak memerlukan login; dibatasi laju agar tidak dibanjiri spam.
const express = require("express");
const { buatPembatasLaju } = require("../middlewares/rateLimit");
const { pesanAman } = require("../middlewares/pesanError");
const operator = require("../services/operator.service");

const router = express.Router();

const batasPengajuan = buatPembatasLaju({
  maks: 5,
  jendelaMs: 60 * 60 * 1000,
  pesan: "Terlalu banyak pengajuan dari jaringan ini. Coba lagi nanti.",
});

// POST /api/pendaftaran/permohonan
router.post("/permohonan", batasPengajuan, async (req, res) => {
  try {
    const data = await operator.simpanPermohonan(req.body || {});
    res.json({
      ok: true,
      message: "Pengajuan diterima. Operator akan menghubungi Anda melalui WhatsApp atau email.",
      data,
    });
  } catch (err) {
    res.status(400).json({ ok: false, error: pesanAman(err) });
  }
});

module.exports = router;
