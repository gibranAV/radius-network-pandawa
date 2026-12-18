// File: src/services/versi.service.js
// Kolom versi + trigger untuk mencegah "lost update" saat dua pengguna
// menyimpan data yang sama secara bersamaan.
//
// Setiap UPDATE pada tabel yang dilindungi otomatis menaikkan `versi`.
// Endpoint yang mengubah data membandingkan versi kiriman klien dengan
// versi di database. Jika berbeda, perubahan ditolak (409) agar tidak
// menimpa pekerjaan pengguna lain.

const db = require("../config/db");

const TABEL_DILINDUNGI = ["pelanggan", "users", "tiket_gangguan", "tiket_psb"];

let schemaReady = null;

async function ensureVersiSchema() {
  if (schemaReady) return schemaReady;

  schemaReady = (async () => {
    for (const tabel of TABEL_DILINDUNGI) {
      await db.query(
        `ALTER TABLE ${tabel} ADD COLUMN IF NOT EXISTS versi INTEGER NOT NULL DEFAULT 1`
      );
    }

    await db.query(`
      CREATE OR REPLACE FUNCTION bnp_bump_versi() RETURNS trigger AS $$
      BEGIN
        NEW.versi := COALESCE(OLD.versi, 0) + 1;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql
    `);

    for (const tabel of TABEL_DILINDUNGI) {
      await db.query(`DROP TRIGGER IF EXISTS trg_bump_versi_${tabel} ON ${tabel}`);
      await db.query(
        `CREATE TRIGGER trg_bump_versi_${tabel}
         BEFORE UPDATE ON ${tabel}
         FOR EACH ROW EXECUTE FUNCTION bnp_bump_versi()`
      );
    }
  })().catch((err) => {
    schemaReady = null;
    throw err;
  });

  return schemaReady;
}

// Pesan konflik standar untuk klien.
function pesanKonflik(nama = "Data") {
  return `${nama} ini baru saja diubah oleh pengguna lain. Muat ulang halaman lalu ulangi perubahan Anda.`;
}

module.exports = { ensureVersiSchema, pesanKonflik, TABEL_DILINDUNGI };
