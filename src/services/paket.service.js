// File: src/services/paket.service.js
// Konfigurasi paket langganan ISP: harga, batas kuota, dan fitur (menu)
// yang termasuk. Dipakai untuk menegakkan perbedaan Basic / Standard / Premium.

const db = require("../config/db");

const PAKET_BAWAAN = [
  {
    kode: "basic",
    nama: "Basic",
    harga: 150000,
    batas_pelanggan: 250,
    batas_user: 2,
    batas_router: 1,
    batas_olt: 0,
    urutan: 1,
    fitur: [
      "sec-dashboard", "sec-infra", "sec-paket", "sec-pelanggan", "sec-billing",
      "sec-psb", "sec-ticketing", "sec-broadcast", "sec-keuangan", "sec-users",
      "sec-settings", "sec-mikrotik",
    ].join(","),
  },
  {
    kode: "standard",
    nama: "Standard",
    harga: 300000,
    batas_pelanggan: 1000,
    batas_user: 5,
    batas_router: 3,
    batas_olt: 3,
    urutan: 2,
    fitur: [
      "sec-dashboard", "sec-infra", "sec-paket", "sec-pelanggan", "sec-billing",
      "sec-psb", "sec-ticketing", "sec-broadcast", "sec-keuangan", "sec-users",
      "sec-settings", "sec-mikrotik", "sec-hotspot", "sec-mapping", "sec-olt",
    ].join(","),
  },
  {
    kode: "premium",
    nama: "Premium",
    harga: 500000,
    batas_pelanggan: 0,
    batas_user: 0,
    batas_router: 0,
    batas_olt: 0,
    urutan: 3,
    fitur: "semua",
  },
];

let schemaReady = null;

async function ensurePaketSchema() {
  if (schemaReady) return schemaReady;

  schemaReady = (async () => {
    await db.query(`
      CREATE TABLE IF NOT EXISTS paket_langganan (
        id SERIAL PRIMARY KEY,
        kode VARCHAR(30) NOT NULL,
        nama VARCHAR(60) NOT NULL,
        harga NUMERIC(14,2) DEFAULT 0,
        batas_pelanggan INTEGER DEFAULT 0,
        batas_user INTEGER DEFAULT 0,
        batas_router INTEGER DEFAULT 0,
        batas_olt INTEGER DEFAULT 0,
        fitur TEXT DEFAULT '',
        urutan INTEGER DEFAULT 0,
        aktif BOOLEAN DEFAULT TRUE,
        updated_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    await db.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_paket_langganan_kode ON paket_langganan (LOWER(kode))`);
    await db.query(`ALTER TABLE tenants ADD COLUMN IF NOT EXISTS paket_id INTEGER`);

    for (const p of PAKET_BAWAAN) {
      await db.query(
        `INSERT INTO paket_langganan
           (kode, nama, harga, batas_pelanggan, batas_user, batas_router, batas_olt, fitur, urutan)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT DO NOTHING`,
        [p.kode, p.nama, p.harga, p.batas_pelanggan, p.batas_user, p.batas_router, p.batas_olt, p.fitur, p.urutan]
      );
    }

    // Petakan tenant lama berdasarkan teks paket yang sudah ada.
    await db.query(`
      UPDATE tenants t
         SET paket_id = pk.id
        FROM paket_langganan pk
       WHERE t.paket_id IS NULL
         AND LOWER(pk.kode) = LOWER(COALESCE(NULLIF(TRIM(t.paket), ''), 'basic'))
    `);
    // Sisa yang belum punya paket dianggap paket aktif pertama.
    await db.query(`
      UPDATE tenants
         SET paket_id = (SELECT id FROM paket_langganan WHERE aktif IS NOT FALSE ORDER BY urutan ASC, id ASC LIMIT 1)
       WHERE paket_id IS NULL
    `);

    // Hanya dua paket yang dijual: Standard dan Premium.
    // Basic dipertahankan sebagai baris arsip (nonaktif) agar data lama tetap valid,
    // dan seluruh tenant-nya dipindahkan ke Standard.
    await db.query(`
      UPDATE tenants
         SET paket_id = (SELECT id FROM paket_langganan WHERE kode = 'standard' LIMIT 1),
             paket = 'Standard'
       WHERE paket_id = (SELECT id FROM paket_langganan WHERE kode = 'basic' LIMIT 1)
    `);
    await db.query(`UPDATE paket_langganan SET aktif = FALSE WHERE kode = 'basic'`);
  })().catch((err) => {
    schemaReady = null;
    throw err;
  });

  return schemaReady;
}

function pecahFitur(fitur) {
  return String(fitur || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

async function daftarPaket() {
  await ensurePaketSchema();
  const res = await db.query(
    "SELECT * FROM paket_langganan WHERE aktif IS NOT FALSE ORDER BY urutan ASC, id ASC"
  );
  return res.rows.map((p) => ({ ...p, fitur_list: pecahFitur(p.fitur) }));
}

async function getPaketTenant(tenantId) {
  await ensurePaketSchema();
  const res = await db.query(
    `SELECT pk.*
       FROM tenants t
       JOIN paket_langganan pk ON pk.id = t.paket_id
      WHERE t.id = $1
      LIMIT 1`,
    [Number(tenantId)]
  );
  if (res.rows.length > 0) return res.rows[0];
  // Fallback aman: paket aktif pertama.
  const dasar = await db.query(
    "SELECT * FROM paket_langganan WHERE aktif IS NOT FALSE ORDER BY urutan ASC, id ASC LIMIT 1"
  );
  return dasar.rows[0] || null;
}

function fiturDariPaket(paket) {
  const list = pecahFitur(paket?.fitur);
  if (list.includes("semua")) return ["semua"];
  return list;
}

async function fiturTenant(tenantId) {
  return fiturDariPaket(await getPaketTenant(tenantId));
}

async function hitungPemakaian(tenantId) {
  const q = async (sql) => {
    try {
      const r = await db.query(sql, [Number(tenantId)]);
      return Number(r.rows[0]?.n || 0);
    } catch (_) {
      return 0;
    }
  };
  const [pelanggan, user, router, olt] = await Promise.all([
    q("SELECT COUNT(*)::int AS n FROM pelanggan WHERE tenant_id = $1"),
    q("SELECT COUNT(*)::int AS n FROM users WHERE tenant_id = $1"),
    q("SELECT COUNT(*)::int AS n FROM mikrotik_routers WHERE tenant_id = $1"),
    q("SELECT COUNT(*)::int AS n FROM olts WHERE tenant_id = $1"),
  ]);
  return { pelanggan, user, router, olt };
}

const LABEL_JENIS = {
  pelanggan: "Pelanggan",
  user: "User admin",
  router: "Router MikroTik",
  olt: "OLT",
};

// Lempar error bila penambahan data baru melewati batas paket.
// Batas 0 berarti tanpa batas.
async function cekKuota(tenantId, jenis, userToken = null) {
  if (userToken && userToken.is_operator) return;

  const paket = await getPaketTenant(tenantId);
  const kolom = { pelanggan: "batas_pelanggan", user: "batas_user", router: "batas_router", olt: "batas_olt" }[jenis];
  if (!paket || !kolom) return;

  const batas = Number(paket[kolom] || 0);
  if (batas <= 0) return;

  const pakai = (await hitungPemakaian(tenantId))[jenis] || 0;
  if (pakai >= batas) {
    throw new Error(
      `Batas paket ${paket.nama} tercapai (${pakai}/${batas} ${LABEL_JENIS[jenis] || jenis}). ` +
        "Naikkan paket langganan untuk menambah."
    );
  }
}

module.exports = {
  ensurePaketSchema,
  daftarPaket,
  getPaketTenant,
  fiturTenant,
  fiturDariPaket,
  hitungPemakaian,
  cekKuota,
  PAKET_BAWAAN,
};
