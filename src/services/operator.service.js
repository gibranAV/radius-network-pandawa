// File: src/services/operator.service.js
// Pengelolaan tenant (ISP) oleh Operator Platform.
//
// Alur: operator membuat tenant beserta akun admin pertamanya, lalu
// mengirim kredensial ke ISP. ISP wajib mengganti password saat login
// pertama. Skala kecil (1–5 ISP) sehingga prosesnya sengaja sederhana.

const bcrypt = require("bcrypt");
const crypto = require("crypto");
const db = require("../config/db");
const logger = require("../config/logger");
const { KUNCI_MENU } = require("../middlewares/permission");
const { slugKodeIsp } = require("./tenant.service");

const ALL_MENUS = KUNCI_MENU.join(",");

let schemaReady = null;

async function ensureOperatorSchema() {
  if (schemaReady) return schemaReady;

  schemaReady = (async () => {
    // A1: kolom akun & langganan
    await db.query(`
      ALTER TABLE users
        ADD COLUMN IF NOT EXISTS email VARCHAR(150),
        ADD COLUMN IF NOT EXISTS is_operator BOOLEAN NOT NULL DEFAULT FALSE,
        ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE
    `);
    await db.query(`
      ALTER TABLE tenants
        ADD COLUMN IF NOT EXISTS email VARCHAR(150),
        ADD COLUMN IF NOT EXISTS paket VARCHAR(60) DEFAULT 'Basic',
        ADD COLUMN IF NOT EXISTS status_langganan VARCHAR(20) DEFAULT 'Aktif',
        ADD COLUMN IF NOT EXISTS mulai_langganan DATE,
        ADD COLUMN IF NOT EXISTS akhir_langganan DATE
    `);

    // Email dipakai untuk login, jadi harus unik (kosong boleh berulang).
    await db.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_unik
        ON users (LOWER(email))
        WHERE email IS NOT NULL AND email <> ''
    `);

    // Data lama: aktifkan langganan satu tahun agar tidak langsung terkunci.
    await db.query(`
      UPDATE tenants
         SET mulai_langganan = COALESCE(mulai_langganan, CURRENT_DATE),
             akhir_langganan = COALESCE(akhir_langganan, CURRENT_DATE + INTERVAL '1 year'),
             status_langganan = COALESCE(status_langganan, 'Aktif')
    `);

    // Jadikan Super Admin pertama sebagai Operator Platform bila belum ada.
    await db.query(`
      UPDATE users SET is_operator = TRUE
       WHERE id = (SELECT id FROM users WHERE role = 'Super Admin' ORDER BY id ASC LIMIT 1)
         AND NOT EXISTS (SELECT 1 FROM users WHERE is_operator = TRUE)
    `);
  })().catch((err) => {
    schemaReady = null;
    throw err;
  });

  return schemaReady;
}

// ================= GENERATOR KREDENSIAL =================
function slugUsername(nama) {
  const dasar = String(nama || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "")
    .slice(0, 20);
  return dasar || "ispadmin";
}

async function usernameUnik(base, client = db) {
  let calon = base;
  let i = 1;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const cek = await client.query("SELECT 1 FROM users WHERE LOWER(username) = LOWER($1) LIMIT 1", [
      calon,
    ]);
    if (cek.rows.length === 0) return calon;
    i += 1;
    calon = `${base}${i}`.slice(0, 30);
  }
}

async function kodeIspUnik(base, client = db) {
  let calon = base;
  let i = 1;
  while (true) {
    const cek = await client.query("SELECT 1 FROM tenants WHERE LOWER(kode_isp) = LOWER($1) LIMIT 1", [
      calon,
    ]);
    if (cek.rows.length === 0) return calon;
    i += 1;
    calon = `${base}${i}`.slice(0, 50);
  }
}

// Password awal: hindari karakter yang membingungkan (0/O, 1/l/I).
function generatePassword(panjang = 10) {
  const charset = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.randomBytes(panjang);
  let hasil = "";
  for (let i = 0; i < panjang; i++) hasil += charset[bytes[i] % charset.length];
  return hasil;
}

function validasiEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || "").trim());
}

// ================= OPERASI TENANT =================
async function daftarTenant() {
  await ensureOperatorSchema();
  const res = await db.query(
    `SELECT t.id, t.kode_isp, t.nama_isp, t.email, t.no_wa_cs, t.paket,
            t.status_langganan, t.mulai_langganan, t.akhir_langganan,
            t.is_active, t.created_at,
            (SELECT COUNT(*)::int FROM users u WHERE u.tenant_id = t.id) AS jumlah_user,
            (SELECT COUNT(*)::int FROM pelanggan p WHERE p.tenant_id = t.id) AS jumlah_pelanggan,
            (SELECT u.username FROM users u WHERE u.tenant_id = t.id ORDER BY u.id ASC LIMIT 1) AS admin_username,
            (SELECT u.email FROM users u WHERE u.tenant_id = t.id ORDER BY u.id ASC LIMIT 1) AS admin_email
       FROM tenants t
      ORDER BY t.id ASC`
  );
  return res.rows;
}

async function buatTenant(payload = {}) {
  await ensureOperatorSchema();

  const namaIsp = String(payload.nama_isp || "").trim();
  const email = String(payload.email || "").trim().toLowerCase();
  const noHp = String(payload.no_hp || "").trim();
  const paket = String(payload.paket || "Basic").trim() || "Basic";
  const bulan = Math.min(36, Math.max(1, parseInt(payload.bulan, 10) || 1));

  if (!namaIsp) throw new Error("Nama ISP wajib diisi.");
  if (!validasiEmail(email)) throw new Error("Email tidak valid.");
  if (!noHp) throw new Error("Nomor HP/WhatsApp wajib diisi.");

  const cekEmail = await db.query(
    "SELECT 1 FROM users WHERE LOWER(email) = $1 LIMIT 1",
    [email]
  );
  if (cekEmail.rows.length > 0) throw new Error("Email sudah dipakai akun lain.");

  const passwordAwal = String(payload.password || "").trim() || generatePassword(10);
  if (passwordAwal.length < 8 || !/[A-Za-z]/.test(passwordAwal) || !/[0-9]/.test(passwordAwal)) {
    throw new Error("Password minimal 8 karakter dan harus mengandung huruf serta angka.");
  }

  const hasil = await db.withTransaction(async (client) => {
    const kodeIsp = await kodeIspUnik(slugKodeIsp(namaIsp), client);
    const username = await usernameUnik(
      String(payload.username || "").trim().toLowerCase() || slugUsername(namaIsp),
      client
    );

    const tenantRes = await client.query(
      `INSERT INTO tenants
         (kode_isp, nama_isp, email, no_wa_cs, paket, status_langganan,
          mulai_langganan, akhir_langganan, is_active)
       VALUES ($1, $2, $3, $4, $5, 'Aktif', CURRENT_DATE,
               CURRENT_DATE + ($6::int || ' month')::interval, TRUE)
       RETURNING *`,
      [kodeIsp, namaIsp, email, noHp, paket, bulan]
    );
    const tenant = tenantRes.rows[0];

    const hash = await bcrypt.hash(passwordAwal, 10);
    const userRes = await client.query(
      `INSERT INTO users
         (tenant_id, kode_user, username, email, password_hash, nama_lengkap,
          role, permissions, status, must_change_password)
       VALUES ($1, 'USR-001', $2, $3, $4, $5, 'Super Admin', $6, 'Aktif', TRUE)
       RETURNING id, username, email, nama_lengkap`,
      [tenant.id, username, email, hash, `Admin ${namaIsp}`, ALL_MENUS]
    );

    return { tenant, admin: userRes.rows[0], kredensial: { username, password: passwordAwal } };
  });

  // Siapkan template WhatsApp bawaan untuk tenant baru (di luar transaksi).
  try {
    const waGateway = require("./waGateway.service");
    await waGateway.resetDefaultTemplates(hasil.tenant.id);
  } catch (err) {
    logger.warn({ tenant: hasil.tenant.id, err: err.message }, "Gagal menyiapkan template WA tenant baru");
  }

  return hasil;
}

async function ubahTenant(id, payload = {}) {
  await ensureOperatorSchema();
  const tenantId = Number(id);
  const res = await db.query(
    `UPDATE tenants
        SET paket = COALESCE($1, paket),
            status_langganan = COALESCE($2, status_langganan),
            akhir_langganan = COALESCE($3::date, akhir_langganan),
            email = COALESCE($4, email),
            no_wa_cs = COALESCE($5, no_wa_cs),
            is_active = COALESCE($6, is_active)
      WHERE id = $7
      RETURNING id, kode_isp, nama_isp, paket, status_langganan, akhir_langganan, is_active`,
    [
      payload.paket ? String(payload.paket).trim() : null,
      payload.status_langganan ? String(payload.status_langganan).trim() : null,
      payload.akhir_langganan || null,
      payload.email ? String(payload.email).trim().toLowerCase() : null,
      payload.no_hp ? String(payload.no_hp).trim() : null,
      typeof payload.is_active === "boolean" ? payload.is_active : null,
      tenantId,
    ]
  );
  if (res.rows.length === 0) throw new Error("Tenant tidak ditemukan.");
  return res.rows[0];
}

async function perpanjangTenant(id, bulan = 1) {
  await ensureOperatorSchema();
  const n = Math.min(36, Math.max(1, parseInt(bulan, 10) || 1));
  const res = await db.query(
    `UPDATE tenants
        SET akhir_langganan = GREATEST(COALESCE(akhir_langganan, CURRENT_DATE), CURRENT_DATE)
                              + ($1::int || ' month')::interval,
            status_langganan = CASE WHEN status_langganan IN ('Suspended') THEN status_langganan ELSE 'Aktif' END,
            is_active = TRUE
      WHERE id = $2
      RETURNING id, nama_isp, status_langganan, akhir_langganan`,
    [n, Number(id)]
  );
  if (res.rows.length === 0) throw new Error("Tenant tidak ditemukan.");
  return res.rows[0];
}

async function setStatusTenant(id, status) {
  await ensureOperatorSchema();
  const st = String(status || "").trim();
  const diizinkan = ["Aktif", "Suspended", "Expired"];
  if (!diizinkan.includes(st)) throw new Error("Status tidak valid.");

  const res = await db.query(
    `UPDATE tenants SET status_langganan = $1, is_active = $2
      WHERE id = $3
      RETURNING id, nama_isp, status_langganan, is_active`,
    [st, st !== "Suspended", Number(id)]
  );
  if (res.rows.length === 0) throw new Error("Tenant tidak ditemukan.");
  return res.rows[0];
}

async function resetPasswordAdmin(id) {
  await ensureOperatorSchema();
  const adm = await db.query(
    "SELECT id, username, email, nama_lengkap FROM users WHERE tenant_id = $1 ORDER BY id ASC LIMIT 1",
    [Number(id)]
  );
  if (adm.rows.length === 0) throw new Error("Tenant belum memiliki akun admin.");

  const passwordBaru = generatePassword(10);
  const hash = await bcrypt.hash(passwordBaru, 10);
  await db.query(
    "UPDATE users SET password_hash = $1, must_change_password = TRUE WHERE id = $2",
    [hash, adm.rows[0].id]
  );

  return { admin: adm.rows[0], password: passwordBaru };
}

module.exports = {
  ensureOperatorSchema,
  daftarTenant,
  buatTenant,
  ubahTenant,
  perpanjangTenant,
  setStatusTenant,
  resetPasswordAdmin,
  generatePassword,
  validasiEmail,
};
