// File: src/services/tenant.service.js
// Identitas ISP / branding tenant. Semua teks tampilan aplikasi diturunkan dari sini
// agar nama ISP dapat diubah tanpa menyentuh kode.
const db = require("../config/db");

const DEFAULT_BRANDING = {
  id: 1,
  kode_isp: "PANDAWA",
  nama_isp: "Pandawa Network Solution",
  nama_singkat: "PANDAWA",
  subjudul: "NETWORK NOC",
  alamat: "",
  no_wa_cs: "",
  logo_url: "",
  slogan_login: "Radius, Billing & MikroTik NOC Portal",
};

let schemaReady = null;

async function ensureTenantSchema() {
  if (schemaReady) return schemaReady;
  schemaReady = (async () => {
    await db.query(`
      ALTER TABLE tenants ADD COLUMN IF NOT EXISTS nama_singkat VARCHAR(60);
      ALTER TABLE tenants ADD COLUMN IF NOT EXISTS subjudul VARCHAR(80);
      ALTER TABLE tenants ADD COLUMN IF NOT EXISTS slogan_login VARCHAR(160);
    `);
    await db.query(`
      UPDATE tenants
         SET nama_singkat = COALESCE(NULLIF(nama_singkat, ''), UPPER(SPLIT_PART(TRIM(nama_isp), ' ', 1))),
             subjudul     = COALESCE(NULLIF(subjudul, ''), 'NETWORK NOC'),
             slogan_login = COALESCE(NULLIF(slogan_login, ''), 'Radius, Billing & MikroTik NOC Portal')
       WHERE nama_singkat IS NULL OR subjudul IS NULL OR slogan_login IS NULL;
    `);
  })().catch((err) => {
    schemaReady = null;
    throw err;
  });
  return schemaReady;
}

function slugKodeIsp(nama) {
  const bersih = String(nama || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "")
    .slice(0, 30);
  return bersih || "ISP";
}

async function getBranding(tenantId = 1) {
  await ensureTenantSchema();
  const res = await db.query("SELECT * FROM tenants WHERE id = $1 LIMIT 1", [tenantId]);
  const row = res.rows[0];
  if (!row) return { ...DEFAULT_BRANDING, id: tenantId };

  const namaIsp = String(row.nama_isp || "").trim() || DEFAULT_BRANDING.nama_isp;
  const namaSingkat =
    String(row.nama_singkat || "").trim() ||
    namaIsp.split(/\s+/)[0].toUpperCase() ||
    DEFAULT_BRANDING.nama_singkat;

  return {
    id: row.id,
    kode_isp: String(row.kode_isp || "").trim() || slugKodeIsp(namaIsp),
    nama_isp: namaIsp,
    nama_singkat: namaSingkat,
    subjudul: String(row.subjudul || "").trim() || DEFAULT_BRANDING.subjudul,
    alamat: String(row.alamat || "").trim(),
    no_wa_cs: String(row.no_wa_cs || "").trim(),
    logo_url: String(row.logo_url || "").trim(),
    slogan_login: String(row.slogan_login || "").trim() || DEFAULT_BRANDING.slogan_login,
  };
}

function validasiLogo(logoUrl) {
  const val = String(logoUrl || "").trim();
  if (!val) return "";
  if (!/^data:image\/(png|jpe?g|webp|gif|svg\+xml);base64,/i.test(val)) {
    throw new Error("Logo harus berupa gambar (PNG, JPG, WEBP, GIF, atau SVG).");
  }
  const perkiraanByte = Math.ceil((val.length - val.indexOf(",") - 1) * 0.75);
  if (perkiraanByte > 400 * 1024) {
    throw new Error("Ukuran logo terlalu besar (maksimal 400 KB).");
  }
  return val;
}

async function updateTenantBranding(tenantId, payload = {}) {
  await ensureTenantSchema();

  const namaIsp = String(payload.nama_isp || "").trim();
  if (!namaIsp) throw new Error("Nama ISP wajib diisi.");
  if (namaIsp.length > 150) throw new Error("Nama ISP maksimal 150 karakter.");

  const kodeInput = String(payload.kode_isp || "").trim().toUpperCase();
  let kodeIsp;
  if (kodeInput) {
    kodeIsp = slugKodeIsp(kodeInput);
  } else {
    const lama = await db.query("SELECT kode_isp FROM tenants WHERE id = $1 LIMIT 1", [tenantId]);
    kodeIsp = slugKodeIsp(lama.rows[0]?.kode_isp || namaIsp);
  }
  const namaSingkat =
    String(payload.nama_singkat || "").trim().toUpperCase() || namaIsp.split(/\s+/)[0].toUpperCase();

  const logoUrl = validasiLogo(payload.logo_url);

  const updated = await db.query(
    `UPDATE tenants
        SET kode_isp = $1,
            nama_isp = $2,
            nama_singkat = $3,
            subjudul = $4,
            slogan_login = $5,
            alamat = $6,
            no_wa_cs = $7,
            logo_url = $8
      WHERE id = $9
      RETURNING id`,
    [
      kodeIsp,
      namaIsp,
      namaSingkat.slice(0, 60),
      String(payload.subjudul || "").trim().slice(0, 80) || "NETWORK NOC",
      String(payload.slogan_login || "").trim().slice(0, 160) || DEFAULT_BRANDING.slogan_login,
      String(payload.alamat || "").trim(),
      String(payload.no_wa_cs || "").trim(),
      logoUrl,
      tenantId,
    ]
  );

  if (updated.rows.length === 0) throw new Error("Tenant tidak ditemukan.");

  return getBranding(tenantId);
}

module.exports = {
  ensureTenantSchema,
  getBranding,
  updateTenantBranding,
  slugKodeIsp,
  DEFAULT_BRANDING,
};
