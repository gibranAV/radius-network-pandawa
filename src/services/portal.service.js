// File: src/services/portal.service.js
// Portal pelanggan: akun mandiri untuk pelanggan ISP.
//
// Pelanggan dibuatkan akun oleh ISP, lalu bisa login untuk melihat tagihan,
// riwayat pembayaran, status layanan, dan melaporkan gangguan. Akun portal
// SENGAJA dipisahkan dari tabel `users` (staf) agar hak akses tidak tercampur.

const bcrypt = require("bcrypt");
const crypto = require("crypto");
const db = require("../config/db");
const { getBranding } = require("./tenant.service");

let schemaReady = null;

async function ensurePortalSchema() {
  if (schemaReady) return schemaReady;

  schemaReady = (async () => {
    await db.query(`
      CREATE TABLE IF NOT EXISTS pelanggan_akun (
        id SERIAL PRIMARY KEY,
        tenant_id INTEGER NOT NULL DEFAULT 1,
        pelanggan_id INTEGER NOT NULL,
        username VARCHAR(60) NOT NULL,
        password_hash VARCHAR(255) NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'Aktif',
        must_change_password BOOLEAN NOT NULL DEFAULT TRUE,
        last_login TIMESTAMPTZ,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    // Username unik global karena halaman login belum tahu tenant asalnya.
    await db.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_portal_username_unik
        ON pelanggan_akun (LOWER(username))
    `);
    await db.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_portal_pelanggan_unik
        ON pelanggan_akun (pelanggan_id)
    `);
    await db.query(`
      CREATE INDEX IF NOT EXISTS idx_portal_tenant
        ON pelanggan_akun (tenant_id)
    `);
  })().catch((err) => {
    schemaReady = null;
    throw err;
  });

  return schemaReady;
}

// Password awal acak tanpa karakter membingungkan (0/O, 1/l/I).
// Dijamin selalu memuat minimal satu huruf dan satu angka.
function generatePassword(panjang = 10) {
  const huruf = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz";
  const angka = "23456789";
  const semua = huruf + angka;
  const bytes = crypto.randomBytes(panjang + 2);

  const chars = [];
  for (let i = 0; i < panjang; i++) chars.push(semua[bytes[i] % semua.length]);
  chars[0] = huruf[bytes[panjang] % huruf.length];
  chars[1] = angka[bytes[panjang + 1] % angka.length];

  for (let i = chars.length - 1; i > 0; i--) {
    const j = bytes[i] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

function slugUsername(base) {
  return String(base || "")
    .toLowerCase()
    .split("@")[0]
    .replace(/[^a-z0-9]+/g, "")
    .slice(0, 24);
}

async function usernameUnik(base, client = db) {
  let calon = base || "pelanggan";
  if (calon.length < 4) calon = `plg${calon}`;
  let i = 1;
  while (true) {
    const cek = await client.query("SELECT 1 FROM pelanggan_akun WHERE LOWER(username) = LOWER($1) LIMIT 1", [
      calon,
    ]);
    if (cek.rows.length === 0) return calon;
    i += 1;
    calon = `${base}${i}`.slice(0, 60);
  }
}

function statusLayanan(p) {
  // status_pelanggan = status layanan pelanggan (bukan status akun portal).
  return String(
    (p.status_pelanggan !== undefined ? p.status_pelanggan : p.status) || p.status_layanan || "Aktif"
  ).trim();
}

// ================= ADMIN ISP: KELOLA AKUN =================
async function ambilPelanggan(tenantId, pelangganId) {
  const res = await db.query(
    `SELECT p.*, pk.nama_paket, pk.harga_bulanan, i.nama_perangkat AS nama_odp
       FROM pelanggan p
       LEFT JOIN paket_layanan pk ON pk.id = COALESCE(p.paket_id, p.id_paket)
       LEFT JOIN infrastruktur i ON i.id = COALESCE(p.odp_id, p.id_odp)
      WHERE p.id = $1 AND p.tenant_id = $2
      LIMIT 1`,
    [Number(pelangganId), Number(tenantId)]
  );
  return res.rows[0] || null;
}

async function getAkunPelanggan(tenantId, pelangganId) {
  await ensurePortalSchema();
  const res = await db.query(
    `SELECT id, username, status, must_change_password, last_login, created_at
       FROM pelanggan_akun
      WHERE tenant_id = $1 AND pelanggan_id = $2
      LIMIT 1`,
    [Number(tenantId), Number(pelangganId)]
  );
  return res.rows[0] || null;
}

async function buatAkunPelanggan(tenantId, pelangganId, payload = {}) {
  await ensurePortalSchema();
  const p = await ambilPelanggan(tenantId, pelangganId);
  if (!p) throw new Error("Pelanggan tidak ditemukan.");

  const lama = await getAkunPelanggan(tenantId, pelangganId);
  if (lama && lama.status === "Aktif") throw new Error("Pelanggan ini sudah memiliki akun portal aktif.");

  const password = String(payload.password || "").trim() || generatePassword(10);
  if (password.length < 8 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    throw new Error("Password minimal 8 karakter dan harus mengandung huruf serta angka.");
  }
  const hash = await bcrypt.hash(password, 10);

  if (lama) {
    // Akun lama yang nonaktif diaktifkan lagi dengan password baru.
    const username = await usernameUnik(String(payload.username || "").trim().toLowerCase() || lama.username);
    await db.query(
      `UPDATE pelanggan_akun
          SET username = $1, password_hash = $2, status = 'Aktif',
              must_change_password = TRUE, updated_at = NOW()
        WHERE id = $3`,
      [username, hash, lama.id]
    );
    return { username, password };
  }

  const dasar = String(payload.username || "").trim().toLowerCase() || slugUsername(p.pppoe_user || p.id_secret || p.no_hp);
  const username = await usernameUnik(dasar);
  await db.query(
    `INSERT INTO pelanggan_akun (tenant_id, pelanggan_id, username, password_hash, status, must_change_password)
     VALUES ($1, $2, $3, $4, 'Aktif', TRUE)`,
    [Number(tenantId), Number(pelangganId), username, hash]
  );
  return { username, password };
}

async function resetPasswordPelanggan(tenantId, pelangganId, payload = {}) {
  await ensurePortalSchema();
  const akun = await getAkunPelanggan(tenantId, pelangganId);
  if (!akun) throw new Error("Pelanggan belum memiliki akun portal.");

  const password = String(payload.password || "").trim() || generatePassword(10);
  if (password.length < 8 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    throw new Error("Password minimal 8 karakter dan harus mengandung huruf serta angka.");
  }
  const hash = await bcrypt.hash(password, 10);
  await db.query(
    `UPDATE pelanggan_akun
        SET password_hash = $1, status = 'Aktif', must_change_password = TRUE, updated_at = NOW()
      WHERE id = $2`,
    [hash, akun.id]
  );
  return { username: akun.username, password };
}

async function nonaktifkanAkunPelanggan(tenantId, pelangganId) {
  await ensurePortalSchema();
  const akun = await getAkunPelanggan(tenantId, pelangganId);
  if (!akun) throw new Error("Pelanggan belum memiliki akun portal.");
  await db.query("UPDATE pelanggan_akun SET status = 'Nonaktif', updated_at = NOW() WHERE id = $1", [
    akun.id,
  ]);
  return { username: akun.username };
}

// ================= PORTAL: LOGIN & DATA =================
async function loginPortal(usernameInput, passwordInput) {
  await ensurePortalSchema();
  const username = String(usernameInput || "").trim().toLowerCase();
  const password = String(passwordInput || "");

  const res = await db.query(
    `SELECT pa.*, p.nama_ktp, p.no_hp, p.pppoe_user, p.status AS status_pelanggan,
            p.status_layanan, t.nama_isp, t.is_active AS tenant_aktif,
            t.status_langganan, t.akhir_langganan
       FROM pelanggan_akun pa
       JOIN pelanggan p ON p.id = pa.pelanggan_id
       JOIN tenants t ON t.id = pa.tenant_id
      WHERE LOWER(pa.username) = $1
      LIMIT 1`,
    [username]
  );
  if (res.rows.length === 0) throw new Error("Username atau password salah.");

  const row = res.rows[0];
  if (row.status !== "Aktif") throw new Error("Akun portal Anda nonaktif. Hubungi ISP Anda.");

  const akhir = row.akhir_langganan ? new Date(row.akhir_langganan) : null;
  const kedaluwarsa = akhir && akhir.getTime() < new Date(new Date().toDateString()).getTime();
  if (row.tenant_aktif === false || row.status_langganan === "Suspended" || kedaluwarsa) {
    throw new Error("Layanan ISP Anda sedang tidak aktif. Hubungi ISP Anda.");
  }

  const cocok = await bcrypt.compare(password, row.password_hash);
  if (!cocok) throw new Error("Username atau password salah.");

  await db.query("UPDATE pelanggan_akun SET last_login = NOW() WHERE id = $1", [row.id]);

  return {
    akun: {
      id: row.id,
      username: row.username,
      must_change_password: !!row.must_change_password,
      last_login: row.last_login,
    },
    pelanggan: {
      id: row.pelanggan_id,
      nama: row.nama_ktp,
      no_hp: row.no_hp,
      pppoe_user: row.pppoe_user,
      status: statusLayanan(row),
    },
    tenant: { id: row.tenant_id, nama_isp: row.nama_isp },
  };
}

async function mePortal(payload) {
  await ensurePortalSchema();
  const res = await db.query(
    `SELECT pa.id, pa.username, pa.status, pa.must_change_password, pa.last_login,
            p.nama_ktp, p.no_hp, p.pppoe_user, p.status AS status_pelanggan, p.status_layanan,
            p.alamat, p.alamat_jalan, p.kode_pelanggan, p.tgl_pasang,
            pk.nama_paket, pk.harga_bulanan,
            t.nama_isp, t.nama_singkat, t.kode_isp, t.no_wa_cs
       FROM pelanggan_akun pa
       JOIN pelanggan p ON p.id = pa.pelanggan_id
       LEFT JOIN paket_layanan pk ON pk.id = COALESCE(p.paket_id, p.id_paket)
       JOIN tenants t ON t.id = pa.tenant_id
      WHERE pa.id = $1 AND pa.pelanggan_id = $2 AND pa.tenant_id = $3
      LIMIT 1`,
    [payload.akun_id, payload.pelanggan_id, payload.tenant_id]
  );
  if (res.rows.length === 0 || res.rows[0].status !== "Aktif") {
    throw new Error("Sesi portal tidak valid. Silakan login ulang.");
  }
  const r = res.rows[0];
  return {
    akun: {
      id: r.id,
      username: r.username,
      must_change_password: !!r.must_change_password,
      last_login: r.last_login,
    },
    pelanggan: {
      id: payload.pelanggan_id,
      nama: r.nama_ktp,
      no_hp: r.no_hp,
      pppoe_user: r.pppoe_user,
      alamat: r.alamat || r.alamat_jalan || "",
      kode: r.kode_pelanggan || "",
      tgl_pasang: r.tgl_pasang,
      status: statusLayanan(r),
      paket: r.nama_paket || "-",
      harga_paket: Number(r.harga_bulanan || 0),
    },
    tenant: { id: payload.tenant_id, nama_isp: r.nama_isp, kode_isp: r.kode_isp, no_wa_cs: r.no_wa_cs },
    branding: await getBranding(payload.tenant_id).catch(() => null),
  };
}

async function ubahPasswordPortal(payload, passwordLama, passwordBaru) {
  await ensurePortalSchema();
  if (!passwordLama || !passwordBaru) throw new Error("Password lama dan baru wajib diisi.");
  if (passwordBaru.length < 8 || !/[A-Za-z]/.test(passwordBaru) || !/[0-9]/.test(passwordBaru)) {
    throw new Error("Password baru minimal 8 karakter dan harus mengandung huruf serta angka.");
  }
  if (passwordLama === passwordBaru) throw new Error("Password baru harus berbeda dari password lama.");

  const cek = await db.query("SELECT password_hash FROM pelanggan_akun WHERE id = $1 LIMIT 1", [
    payload.akun_id,
  ]);
  if (cek.rows.length === 0) throw new Error("Akun tidak ditemukan.");
  const cocok = await bcrypt.compare(passwordLama, cek.rows[0].password_hash);
  if (!cocok) throw new Error("Password lama salah.");

  const hash = await bcrypt.hash(passwordBaru, 10);
  await db.query(
    "UPDATE pelanggan_akun SET password_hash = $1, must_change_password = FALSE, updated_at = NOW() WHERE id = $2",
    [hash, payload.akun_id]
  );
  return true;
}

async function dataTagihan(payload) {
  await ensurePortalSchema();
  const tagihan = await db.query(
    `SELECT id, no_invoice, periode, nominal, diskon, total_tagihan, status_bayar,
            jatuh_tempo, tgl_bayar, metode_bayar, terakhir_lunas
       FROM billing_pelanggan
      WHERE tenant_id = $1 AND pelanggan_id = $2
      ORDER BY id DESC LIMIT 1`,
    [payload.tenant_id, payload.pelanggan_id]
  );

  const riwayat = await db
    .query(
      `SELECT id, no_invoice, periode, nominal, metode, no_referensi, tgl_bayar, keterangan
         FROM pembayaran
        WHERE tenant_id = $1 AND pelanggan_id = $2 AND dibatalkan = FALSE
        ORDER BY tgl_bayar DESC
        LIMIT 12`,
      [payload.tenant_id, payload.pelanggan_id]
    )
    .catch(() => ({ rows: [] }));

  return {
    tagihan: tagihan.rows[0] || null,
    riwayat: riwayat.rows,
  };
}

async function daftarTiket(payload) {
  const res = await db.query(
    `SELECT id, kode_tiket, kategori, prioritas, keluhan, status, teknisi,
            created_at, resolved_at
       FROM tiket_gangguan
      WHERE tenant_id = $1 AND pelanggan_id = $2
      ORDER BY id DESC
      LIMIT 10`,
    [payload.tenant_id, payload.pelanggan_id]
  );
  return res.rows;
}

async function buatTiketGangguan(payload, data = {}) {
  const kategori = String(data.kategori || "Lainnya").trim().slice(0, 80);
  const keluhan = String(data.keluhan || "").trim();
  if (keluhan.length < 5) throw new Error("Jelaskan keluhan minimal 5 karakter.");

  const me = await mePortal(payload);
  const p = await ambilPelanggan(payload.tenant_id, payload.pelanggan_id);
  if (!p) throw new Error("Data pelanggan tidak ditemukan.");

  const countRes = await db.query(
    "SELECT COALESCE(MAX(id), 0)::int AS max_id FROM tiket_gangguan WHERE tenant_id = $1",
    [payload.tenant_id]
  );
  const kode = "TGG-" + String(countRes.rows[0].max_id + 1).padStart(4, "0");

  await db.query(
    `INSERT INTO tiket_gangguan (
       tenant_id, kode_tiket, pelanggan_id, nama_pelanggan, no_hp, pppoe_user,
       nama_odp, port_odp, alamat, koordinat, kategori, prioritas, keluhan, teknisi, status,
       target_respon_menit, target_selesai_menit
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'Normal',$12,'','Open',120,1440)`,
    [
      payload.tenant_id,
      kode,
      payload.pelanggan_id,
      p.nama_ktp || "-",
      p.no_hp || "",
      p.pppoe_user || p.id_secret || "",
      p.nama_odp || "",
      p.port_odp || "",
      p.alamat || p.alamat_jalan || "",
      p.koordinat || "",
      kategori,
      keluhan,
    ]
  );

  return { kode_tiket: kode, nama: me.pelanggan.nama };
}

module.exports = {
  ensurePortalSchema,
  generatePassword,
  getAkunPelanggan,
  buatAkunPelanggan,
  resetPasswordPelanggan,
  nonaktifkanAkunPelanggan,
  loginPortal,
  mePortal,
  ubahPasswordPortal,
  dataTagihan,
  daftarTiket,
  buatTiketGangguan,
};
