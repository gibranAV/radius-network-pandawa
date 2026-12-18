// File: src/middlewares/permission.js
// Penegakan hak akses per menu di sisi backend.
//
// Sebelumnya, pembatasan menu hanya dilakukan di frontend (menu disembunyikan),
// sehingga pengguna yang mengetahuinya tetap bisa memanggil API langsung.
// Middleware ini menutup celah tersebut.
//
// Catatan penting:
// - Hak akses dibaca langsung dari database (bukan dari token) agar perubahan
//   oleh Super Admin langsung berlaku tanpa menunggu token kedaluwarsa.
// - Super Admin selalu diizinkan agar tidak ada risiko terkunci dari sistem.
// - Jika data pengguna tidak ditemukan atau nonaktif, akses ditolak.

const db = require("../config/db");

const KUNCI_MENU = [
  "sec-dashboard",
  "sec-infra",
  "sec-paket",
  "sec-hotspot",
  "sec-ticketing",
  "sec-psb",
  "sec-pelanggan",
  "sec-billing",
  "sec-keuangan",
  "sec-broadcast",
  "sec-mikrotik",
  "sec-users",
  "sec-olt",
  "sec-mapping",
  "sec-settings",
];

const LABEL_MENU = {
  "sec-dashboard": "Dashboard",
  "sec-infra": "Infrastruktur",
  "sec-paket": "Paket Layanan",
  "sec-hotspot": "Hotspot & Voucher",
  "sec-ticketing": "Tiket",
  "sec-psb": "PSB",
  "sec-pelanggan": "Pelanggan",
  "sec-billing": "Billing",
  "sec-keuangan": "Keuangan",
  "sec-broadcast": "Broadcast",
  "sec-mikrotik": "Router MikroTik",
  "sec-users": "Akses Pengguna",
  "sec-olt": "OLT",
  "sec-mapping": "Mapping",
  "sec-settings": "Pengaturan",
};

/**
 * Membuat middleware yang mewajibkan pengguna memiliki salah satu menu.
 * @param {...string} menuKunci  Kunci menu, mis. 'sec-pelanggan'
 */
function requirePermission(...menuKunci) {
  const dibutuhkan = menuKunci.filter(Boolean);

  return async function cekPermission(req, res, next) {
    try {
      if (!req.user || !req.user.id) {
        return res.status(401).json({ ok: false, error: "Sesi berakhir atau belum login." });
      }

      // Super Admin selalu lolos
      if (req.user.role === "Super Admin") return next();

      // Bila tidak ada menu yang diminta, cukup lolos autentikasi
      if (dibutuhkan.length === 0) return next();

      const hasil = await db.query(
        "SELECT permissions, status FROM users WHERE id = $1 LIMIT 1",
        [req.user.id]
      );

      if (hasil.rows.length === 0) {
        return res.status(401).json({ ok: false, error: "Akun tidak ditemukan." });
      }

      if (String(hasil.rows[0].status || "").toLowerCase() !== "aktif") {
        return res.status(403).json({ ok: false, error: "Akun Anda berstatus nonaktif." });
      }

      const dimiliki = String(hasil.rows[0].permissions || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

      const diizinkan = dibutuhkan.some((k) => dimiliki.includes(k));
      if (!diizinkan) {
        const label = dibutuhkan.map((k) => LABEL_MENU[k] || k).join(" / ");
        return res.status(403).json({
          ok: false,
          error: `Akses ditolak. Anda tidak memiliki izin untuk menu: ${label}.`,
        });
      }

      next();
    } catch (err) {
      require('../config/logger').error({ err: err.message }, 'Gagal verifikasi permission');
      res.status(500).json({ ok: false, error: "Gagal memverifikasi hak akses." });
    }
  };
}

// Operator Platform: pengguna yang mengelola tenant/ISP lain.
// Dibaca dari database agar perubahan hak akses langsung berlaku.
async function requireOperator(req, res, next) {
  try {
    if (!req.user || !req.user.id) {
      return res.status(401).json({ ok: false, error: "Sesi berakhir atau belum login." });
    }

    const hasil = await db.query("SELECT is_operator, status FROM users WHERE id = $1 LIMIT 1", [
      req.user.id,
    ]);
    if (hasil.rows.length === 0) {
      return res.status(401).json({ ok: false, error: "Akun tidak ditemukan." });
    }
    if (String(hasil.rows[0].status || "").toLowerCase() !== "aktif") {
      return res.status(403).json({ ok: false, error: "Akun Anda berstatus nonaktif." });
    }
    if (!hasil.rows[0].is_operator) {
      return res.status(403).json({
        ok: false,
        error: "Akses ditolak. Fitur ini hanya untuk Operator Platform.",
      });
    }
    next();
  } catch (err) {
    require("../config/logger").error({ err: err.message }, "Gagal verifikasi operator");
    res.status(500).json({ ok: false, error: "Gagal memverifikasi hak akses." });
  }
}

module.exports = { requirePermission, requireOperator, KUNCI_MENU, LABEL_MENU };