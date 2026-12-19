// File: src/middlewares/jagaGanda.js
// Pengaman klik ganda / submit berulang untuk aksi berisiko tinggi.
//
// Kunci = scope + tenant + hash isi body. Permintaan identik yang datang
// lagi dalam waktu singkat ditolak (409) tanpa dieksekusi dua kali.
// Setelah TTL lewat, aksi yang sama boleh dilakukan lagi (mis. entri kas
// dengan nilai identik pada hari yang berbeda).

const crypto = require("crypto");
const db = require("../config/db");

const TTL_MS = 90 * 1000;

let siap = null;
function ensureGuardTable() {
  if (!siap) {
    siap = db
      .query(`
        CREATE TABLE IF NOT EXISTS request_guard (
          kunci VARCHAR(200) PRIMARY KEY,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `)
      .catch((err) => {
        siap = null;
        throw err;
      });
  }
  return siap;
}

function jagaGanda(scope) {
  return async function (req, res, next) {
    try {
      await ensureGuardTable();

      const isi = JSON.stringify(req.body || {});
      const hash = crypto.createHash("sha256").update(isi).digest("hex").slice(0, 40);
      const tenantId = req.portal?.tenant_id || req.user?.tenant_id || 1;
      const kunci = `${scope}:${tenantId}:${hash}`;

      const hasil = await db.query(
        `INSERT INTO request_guard (kunci, created_at) VALUES ($1, NOW())
         ON CONFLICT (kunci) DO UPDATE SET created_at = NOW()
           WHERE request_guard.created_at < NOW() - ($2 * INTERVAL '1 millisecond')
         RETURNING kunci`,
        [kunci, TTL_MS]
      );

      if (hasil.rows.length === 0) {
        res.locals.jagaGandaDitolak = true;
        return res.status(409).json({
          ok: false,
          sudahDiproses: true,
          message: "Permintaan yang sama baru saja diproses. Tunggu sebentar sebelum mengulang.",
        });
      }

      // Bila pemrosesan gagal, lepas kunci agar pengguna bisa segera mencoba lagi.
      res.on("finish", () => {
        if (res.statusCode >= 400 && !res.locals.jagaGandaDitolak) {
          db.query("DELETE FROM request_guard WHERE kunci = $1", [kunci]).catch(() => {});
        }
      });

      // Bersihkan kunci lama sekali-sekali agar tabel tidak menumpuk.
      if (Math.random() < 0.05) {
        db.query("DELETE FROM request_guard WHERE created_at < NOW() - INTERVAL '1 day'").catch(() => {});
      }

      next();
    } catch (err) {
      next(err);
    }
  };
}

module.exports = { jagaGanda };
