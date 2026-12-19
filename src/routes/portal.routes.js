// File: src/routes/portal.routes.js
// API portal pelanggan (self-service). Autentikasi terpisah dari staf:
// cookie sendiri (bnp_portal_token) dan klaim token bertipe "pelanggan".
const express = require("express");
const jwt = require("jsonwebtoken");
const { JWT_SECRET } = require("../middlewares/auth");
const { buatPembatasLaju } = require("../middlewares/rateLimit");
const { pesanAman } = require("../middlewares/pesanError");
const { jagaGanda } = require("../middlewares/jagaGanda");
const portal = require("../services/portal.service");

const router = express.Router();

const batasLogin = buatPembatasLaju({
  maks: 10,
  jendelaMs: 15 * 60 * 1000,
  pesan: "Terlalu banyak percobaan login. Coba lagi beberapa menit lagi.",
});
const batasAksi = buatPembatasLaju({
  maks: 20,
  jendelaMs: 10 * 60 * 1000,
  pesan: "Terlalu banyak permintaan. Coba lagi nanti.",
});

const COOKIE = "bnp_portal_token";
const UMUR_SESI_MS = 12 * 60 * 60 * 1000;

function setCookiePortal(res, token) {
  const produksi =
    process.env.NODE_ENV === "production" || String(res.req?.protocol) === "https";
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: produksi,
    path: "/",
    maxAge: UMUR_SESI_MS,
  });
}

function requirePortalAuth(req, res, next) {
  const token = req.cookies && req.cookies[COOKIE];
  if (!token) {
    return res.status(401).json({ ok: false, error: "Sesi berakhir. Silakan login kembali." });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    if (decoded.tipe !== "pelanggan") {
      return res.status(401).json({ ok: false, error: "Sesi tidak valid." });
    }
    req.portal = decoded;

    // Password awal dari ISP wajib diganti sebelum memakai portal.
    if (decoded.must_change_password) {
      const jalur = String(req.originalUrl || "").split("?")[0];
      const diizinkan = ["/api/portal/me", "/api/portal/password", "/api/portal/logout"];
      if (!diizinkan.includes(jalur)) {
        return res.status(403).json({
          ok: false,
          kode: "GANTI_PASSWORD",
          error: "Anda harus mengganti password terlebih dahulu.",
        });
      }
    }
    next();
  } catch (_) {
    return res.status(401).json({ ok: false, error: "Sesi berakhir. Silakan login kembali." });
  }
}

// POST /api/portal/login
router.post("/login", batasLogin, async (req, res) => {
  try {
    const data = await portal.loginPortal(req.body.username, req.body.password);
    const token = jwt.sign(
      {
        tipe: "pelanggan",
        akun_id: data.akun.id,
        pelanggan_id: data.pelanggan.id,
        tenant_id: data.tenant.id,
        username: data.akun.username,
        nama: data.pelanggan.nama,
        must_change_password: data.akun.must_change_password,
      },
      JWT_SECRET,
      { expiresIn: "12h" }
    );
    setCookiePortal(res, token);
    res.json({ ok: true, ...data });
  } catch (err) {
    res.status(401).json({ ok: false, error: pesanAman(err, "Username atau password salah.") });
  }
});

// POST /api/portal/logout
router.post("/logout", (req, res) => {
  res.clearCookie(COOKIE, { path: "/" });
  res.json({ ok: true });
});

// ---- Mulai dari sini wajib login portal ----
router.use(requirePortalAuth);

// GET /api/portal/me
router.get("/me", async (req, res) => {
  try {
    res.json({ ok: true, ...(await portal.mePortal(req.portal)) });
  } catch (err) {
    res.status(401).json({ ok: false, error: pesanAman(err) });
  }
});

// PUT /api/portal/password
router.put("/password", async (req, res) => {
  try {
    await portal.ubahPasswordPortal(req.portal, req.body.password_lama, req.body.password_baru);
    res.clearCookie(COOKIE, { path: "/" });
    res.json({ ok: true, message: "Password berhasil diubah. Silakan login ulang." });
  } catch (err) {
    res.status(400).json({ ok: false, error: pesanAman(err) });
  }
});

// GET /api/portal/tagihan - tagihan berjalan & riwayat pembayaran
router.get("/tagihan", async (req, res) => {
  try {
    res.json({ ok: true, ...(await portal.dataTagihan(req.portal)) });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// GET /api/portal/gangguan - tiket gangguan milik pelanggan ini
router.get("/gangguan", async (req, res) => {
  try {
    res.json({ ok: true, data: await portal.daftarTiket(req.portal) });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// POST /api/portal/gangguan - lapor gangguan mandiri
router.post("/gangguan", batasAksi, jagaGanda("portal-tiket"), async (req, res) => {
  try {
    const hasil = await portal.buatTiketGangguan(req.portal, req.body || {});
    res.json({
      ok: true,
      message: `Laporan diterima. Kode tiket: ${hasil.kode_tiket}. Teknisi akan menghubungi Anda.`,
      data: hasil,
    });
  } catch (err) {
    res.status(400).json({ ok: false, error: pesanAman(err) });
  }
});

module.exports = router;
