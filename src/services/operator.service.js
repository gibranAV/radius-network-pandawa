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
const paketService = require("./paket.service");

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
        ADD COLUMN IF NOT EXISTS akhir_langganan DATE,
        ADD COLUMN IF NOT EXISTS harga_langganan NUMERIC(14,2) DEFAULT 0
    `);

    // Invoice langganan ISP + log pengingat (agar tidak spam tiap hari).
    await db.query(`
      CREATE TABLE IF NOT EXISTS langganan_invoice (
        id SERIAL PRIMARY KEY,
        tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        no_invoice VARCHAR(60) NOT NULL,
        periode VARCHAR(20) DEFAULT '',
        bulan INTEGER NOT NULL DEFAULT 1,
        paket VARCHAR(60) DEFAULT '',
        nominal NUMERIC(14,2) NOT NULL DEFAULT 0,
        diskon NUMERIC(14,2) NOT NULL DEFAULT 0,
        total NUMERIC(14,2) NOT NULL DEFAULT 0,
        status VARCHAR(20) NOT NULL DEFAULT 'Belum Bayar',
        jatuh_tempo DATE,
        tgl_bayar TIMESTAMPTZ,
        metode_bayar VARCHAR(50) DEFAULT '',
        no_referensi VARCHAR(100) DEFAULT '',
        dicatat_oleh VARCHAR(150) DEFAULT '',
        keterangan TEXT DEFAULT '',
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    await db.query(`CREATE SEQUENCE IF NOT EXISTS langganan_invoice_seq`);
    await db.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_langganan_invoice_no
        ON langganan_invoice (no_invoice)
    `);
    await db.query(`
      CREATE INDEX IF NOT EXISTS idx_langganan_invoice_tenant
        ON langganan_invoice (tenant_id, id DESC)
    `);
    await db.query(`
      CREATE TABLE IF NOT EXISTS langganan_reminder_log (
        id SERIAL PRIMARY KEY,
        tenant_id INTEGER NOT NULL,
        jenis VARCHAR(20) NOT NULL,
        akhir_langganan DATE NOT NULL,
        no_hp VARCHAR(40) DEFAULT '',
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    await db.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_langganan_reminder_unik
        ON langganan_reminder_log (tenant_id, jenis, akhir_langganan)
    `);

    // Pengajuan langganan dari calon ISP (form publik).
    await db.query(`
      CREATE TABLE IF NOT EXISTS tenant_requests (
        id SERIAL PRIMARY KEY,
        nama_isp VARCHAR(150) NOT NULL,
        email VARCHAR(150) NOT NULL,
        no_hp VARCHAR(30) NOT NULL,
        alamat VARCHAR(200) DEFAULT '',
        pesan TEXT DEFAULT '',
        status VARCHAR(20) NOT NULL DEFAULT 'Baru',
        catatan_operator TEXT DEFAULT '',
        tenant_id INTEGER,
        diproses_oleh VARCHAR(150) DEFAULT '',
        diproses_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    await db.query(`
      CREATE INDEX IF NOT EXISTS idx_tenant_requests_status
        ON tenant_requests (status, id DESC)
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

  // Acak posisi agar huruf/angka tidak selalu di awal.
  for (let i = chars.length - 1; i > 0; i--) {
    const j = bytes[i] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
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
            t.harga_langganan, t.paket_id, t.is_active, t.created_at,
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
  const paketInput = String(payload.paket || "basic").trim();
  const daftarPaket = await paketService.daftarPaket().catch(() => []);
  const paketRow =
    daftarPaket.find(
      (p) =>
        p.kode.toLowerCase() === paketInput.toLowerCase() ||
        p.nama.toLowerCase() === paketInput.toLowerCase()
    ) ||
    daftarPaket.find((p) => p.kode === "standard") ||
    daftarPaket[0] ||
    null;
  const paket = paketRow ? paketRow.nama : paketInput || "Basic";
  const paketId = paketRow ? paketRow.id : null;
  const bulan = Math.min(36, Math.max(1, parseInt(payload.bulan, 10) || 1));
  const harga = Math.max(0, Number(payload.harga_langganan || paketRow?.harga || 0));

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
          mulai_langganan, akhir_langganan, is_active, harga_langganan, paket_id)
       VALUES ($1, $2, $3, $4, $5, 'Aktif', CURRENT_DATE,
               CURRENT_DATE + ($6::int || ' month')::interval, TRUE, $7, $8)
       RETURNING *`,
      [kodeIsp, namaIsp, email, noHp, paket, bulan, harga, paketId]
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

  let paketId = null;
  let paketNama = payload.paket ? String(payload.paket).trim() : null;
  let hargaPaket = null;
  if (payload.paket_id) {
    const list = await paketService.daftarPaket().catch(() => []);
    const p = list.find((x) => Number(x.id) === Number(payload.paket_id));
    if (p) {
      paketId = p.id;
      paketNama = p.nama;
      hargaPaket = Number(p.harga || 0);
    }
  }

  const res = await db.query(
    `UPDATE tenants
        SET paket = COALESCE($1, paket),
            status_langganan = COALESCE($2, status_langganan),
            akhir_langganan = COALESCE($3::date, akhir_langganan),
            email = COALESCE($4, email),
            no_wa_cs = COALESCE($5, no_wa_cs),
            is_active = COALESCE($6, is_active),
            paket_id = COALESCE($8, paket_id),
            harga_langganan = COALESCE($9, harga_langganan)
      WHERE id = $7
      RETURNING id, kode_isp, nama_isp, paket, paket_id, harga_langganan,
                status_langganan, akhir_langganan, is_active`,
    [
      paketNama,
      payload.status_langganan ? String(payload.status_langganan).trim() : null,
      payload.akhir_langganan || null,
      payload.email ? String(payload.email).trim().toLowerCase() : null,
      payload.no_hp ? String(payload.no_hp).trim() : null,
      typeof payload.is_active === "boolean" ? payload.is_active : null,
      tenantId,
      paketId,
      hargaPaket,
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

// ================= LANGGANAN: INVOICE & PEMBAYARAN =================
function isoLokal(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function sisaHariLangganan(akhir) {
  if (!akhir) return null;
  const a = new Date(akhir);
  if (isNaN(a.getTime())) return null;
  return Math.ceil((a.getTime() - new Date(new Date().toDateString()).getTime()) / 86400000);
}

async function daftarInvoice(tenantId) {
  await ensureOperatorSchema();
  const tid = Number(tenantId);
  const t = await db.query(
    `SELECT id, nama_isp, paket, status_langganan, akhir_langganan, harga_langganan, no_wa_cs
       FROM tenants WHERE id = $1`,
    [tid]
  );
  if (t.rows.length === 0) throw new Error("Tenant tidak ditemukan.");
  const inv = await db.query(
    "SELECT * FROM langganan_invoice WHERE tenant_id = $1 ORDER BY id DESC LIMIT 100",
    [tid]
  );
  return { tenant: t.rows[0], invoice: inv.rows };
}

async function buatInvoice(tenantId, payload = {}) {
  await ensureOperatorSchema();
  const tid = Number(tenantId);
  const t = await db.query("SELECT id, nama_isp, paket, harga_langganan FROM tenants WHERE id = $1", [tid]);
  if (t.rows.length === 0) throw new Error("Tenant tidak ditemukan.");
  const row = t.rows[0];

  const bulan = Math.min(36, Math.max(1, parseInt(payload.bulan, 10) || 1));
  const nominal = Math.max(0, Number(payload.nominal ?? row.harga_langganan ?? 0));
  const diskon = Math.max(0, Number(payload.diskon || 0));
  const total = Math.max(0, nominal - diskon);
  if (total <= 0) throw new Error("Nominal tagihan harus lebih dari 0.");

  const periode = String(payload.periode || isoLokal().slice(0, 7)).slice(0, 20);
  const jatuhTempo = payload.jatuh_tempo || isoLokal(new Date(Date.now() + 7 * 86400000));

  const seq = await db.query("SELECT nextval('langganan_invoice_seq')::int AS n");
  const noInvoice = `INV-SUB-${periode.replace("-", "")}-${String(seq.rows[0].n).padStart(4, "0")}`;

  const ins = await db.query(
    `INSERT INTO langganan_invoice
       (tenant_id, no_invoice, periode, bulan, paket, nominal, diskon, total, status, jatuh_tempo, keterangan)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'Belum Bayar',$9,$10)
     RETURNING *`,
    [
      tid,
      noInvoice,
      periode,
      bulan,
      row.paket || "",
      nominal,
      diskon,
      total,
      jatuhTempo,
      String(payload.keterangan || ""),
    ]
  );
  return ins.rows[0];
}

async function bayarInvoice(tenantId, invoiceId, payload = {}) {
  await ensureOperatorSchema();
  const tid = Number(tenantId);
  const iid = Number(invoiceId);

  return db.withTransaction(async (client) => {
    const inv = await client.query(
      "SELECT * FROM langganan_invoice WHERE id = $1 AND tenant_id = $2 FOR UPDATE",
      [iid, tid]
    );
    if (inv.rows.length === 0) throw new Error("Invoice tidak ditemukan.");
    const row = inv.rows[0];
    if (row.status === "Lunas") throw new Error("Invoice sudah lunas.");
    if (row.status === "Batal") throw new Error("Invoice sudah dibatalkan.");

    const updInv = await client.query(
      `UPDATE langganan_invoice
          SET status = 'Lunas', tgl_bayar = COALESCE($1::timestamptz, NOW()),
              metode_bayar = $2, no_referensi = $3, dicatat_oleh = $4
        WHERE id = $5
        RETURNING *`,
      [
        payload.tgl_bayar || null,
        String(payload.metode_bayar || "Transfer Bank"),
        String(payload.no_referensi || ""),
        String(payload.dicatat_oleh || ""),
        iid,
      ]
    );

    // Pembayaran langsung memperpanjang masa aktif tenant.
    const ext = await client.query(
      `UPDATE tenants
          SET akhir_langganan = GREATEST(COALESCE(akhir_langganan, CURRENT_DATE), CURRENT_DATE)
                                + ($1::int || ' month')::interval,
              status_langganan = CASE WHEN status_langganan = 'Suspended' THEN status_langganan ELSE 'Aktif' END,
              is_active = TRUE
        WHERE id = $2
        RETURNING id, nama_isp, status_langganan, akhir_langganan`,
      [Number(row.bulan || 1), tid]
    );

    return { invoice: updInv.rows[0], tenant: ext.rows[0] };
  });
}

async function batalInvoice(tenantId, invoiceId) {
  await ensureOperatorSchema();
  const res = await db.query(
    `UPDATE langganan_invoice SET status = 'Batal'
      WHERE id = $1 AND tenant_id = $2 AND status = 'Belum Bayar'
      RETURNING *`,
    [Number(invoiceId), Number(tenantId)]
  );
  if (res.rows.length === 0) throw new Error("Invoice tidak ditemukan atau sudah diproses.");
  return res.rows[0];
}

// ================= KEDALUWARSA & PENGINGAT WA =================
async function kirimPengingatLangganan(tenant, jenis, sisa) {
  const noHp = String(tenant.no_wa_cs || "").trim();
  if (!noHp) return false;

  const akhirIso =
    tenant.akhir_langganan instanceof Date
      ? isoLokal(tenant.akhir_langganan)
      : String(tenant.akhir_langganan || "").slice(0, 10);
  if (!akhirIso) return false;

  const sudah = await db.query(
    "SELECT 1 FROM langganan_reminder_log WHERE tenant_id = $1 AND jenis = $2 AND akhir_langganan = $3 LIMIT 1",
    [tenant.id, jenis, akhirIso]
  );
  if (sudah.rows.length > 0) return false;

  const judul =
    jenis === "EXPIRED" ? "LANGGANAN BERAKHIR" : jenis === "H1" ? "LANGGANAN BERAKHIR BESOK" : "LANGGANAN AKAN BERAKHIR";
  const pesan =
    `⚠️ *${judul}* ⚠️\n\n` +
    `ISP: *${tenant.nama_isp}*\n` +
    (jenis === "EXPIRED"
      ? `Masa aktif telah berakhir pada ${akhirIso}. Akses admin dinonaktifkan sementara.\n\nHubungi operator untuk perpanjangan.`
      : `Masa aktif berakhir dalam *${sisa} hari* (${akhirIso}).\n\nSegera lakukan perpanjangan agar layanan tidak terhenti.`);

  try {
    const waGateway = require("./waGateway.service");
    await waGateway.enqueueMessages([{ no_hp: noHp, nama: "Admin ISP", pesan }], tenant.id);
    await db.query(
      `INSERT INTO langganan_reminder_log (tenant_id, jenis, akhir_langganan, no_hp)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT DO NOTHING`,
      [tenant.id, jenis, akhirIso, noHp]
    );
    return true;
  } catch (err) {
    logger.error({ tenant: tenant.id, err: err.message }, "Gagal mengirim pengingat langganan");
    return false;
  }
}

async function prosesKedaluwarsaDanPengingat() {
  await ensureOperatorSchema();
  const tenants = await db.query(
    `SELECT id, nama_isp, no_wa_cs, akhir_langganan, status_langganan
       FROM tenants
      WHERE akhir_langganan IS NOT NULL
        AND status_langganan <> 'Suspended'`
  );

  const hasil = { diperiksa: tenants.rows.length, kedaluwarsa: 0, pengingat: 0 };

  for (const t of tenants.rows) {
    const sisa = sisaHariLangganan(t.akhir_langganan);
    if (sisa === null) continue;

    if (sisa < 0) {
      if (t.status_langganan !== "Expired") {
        await db.query("UPDATE tenants SET status_langganan = 'Expired' WHERE id = $1", [t.id]);
        hasil.kedaluwarsa += 1;
      }
      if (await kirimPengingatLangganan(t, "EXPIRED", sisa)) hasil.pengingat += 1;
    } else if (sisa <= 7) {
      if (await kirimPengingatLangganan(t, sisa <= 1 ? "H1" : "H7", sisa)) hasil.pengingat += 1;
    }
  }

  if (hasil.kedaluwarsa > 0 || hasil.pengingat > 0) {
    logger.info(hasil, "Pemeriksaan langganan ISP selesai");
  }
  return hasil;
}

// Hapus tenant beserta seluruh datanya. Beberapa tabel menyimpan tenant_id
// tanpa foreign key, jadi dibersihkan eksplisit lebih dulu. Audit log sengaja
// dipertahankan sebagai jejak historis.
async function hapusTenant(id, kodeKonfirmasi) {
  await ensureOperatorSchema();
  const tenantId = Number(id);

  const t = await db.query("SELECT id, kode_isp, nama_isp FROM tenants WHERE id = $1", [tenantId]);
  if (t.rows.length === 0) throw new Error("Tenant tidak ditemukan.");
  const row = t.rows[0];

  if (String(kodeKonfirmasi || "").trim().toUpperCase() !== String(row.kode_isp).toUpperCase()) {
    throw new Error(`Ketik ulang kode ISP "${row.kode_isp}" untuk konfirmasi.`);
  }

  const daftarTabel = [
    "wa_queue",
    "wa_reminder_log",
    "wa_templates",
    "wa_settings",
    "hotspot_cashflow",
    "hotspot_vouchers",
    "hotspot_profiles",
    "hotspot_settings",
    "olt_onus",
    "olts",
    "tiket_riwayat",
    "tiket_gangguan",
    "tiket_psb",
    "pelanggan_akun",
    "langganan_reminder_log",
    "pembayaran",
  ];

  return db.withTransaction(async (client) => {
    const dibersihkan = {};
    for (const tabel of daftarTabel) {
      await client.query("SAVEPOINT sp");
      try {
        const r = await client.query(`DELETE FROM ${tabel} WHERE tenant_id = $1`, [tenantId]);
        dibersihkan[tabel] = r.rowCount;
        await client.query("RELEASE SAVEPOINT sp");
      } catch (_) {
        // Tabel belum ada di instalasi lama: lewati tanpa membatalkan transaksi.
        await client.query("ROLLBACK TO SAVEPOINT sp");
      }
    }

    // Cascade menangani users, pelanggan, billing, router, paket, infrastruktur,
    // keuangan, invoice langganan, dan pembayaran.
    const del = await client.query(
      "DELETE FROM tenants WHERE id = $1 RETURNING id, kode_isp, nama_isp",
      [tenantId]
    );
    return { tenant: del.rows[0], dibersihkan };
  });
}

// ================= PENGAJUAN LANGGANAN ISP =================
async function simpanPermohonan(payload = {}) {
  await ensureOperatorSchema();
  const namaIsp = String(payload.nama_isp || "").trim().slice(0, 150);
  const email = String(payload.email || "").trim().toLowerCase().slice(0, 150);
  const noHp = String(payload.no_hp || "").trim().slice(0, 30);
  const alamat = String(payload.alamat || "").trim().slice(0, 200);
  const pesan = String(payload.pesan || "").trim().slice(0, 1000);

  if (!namaIsp) throw new Error("Nama ISP wajib diisi.");
  if (!validasiEmail(email)) throw new Error("Email tidak valid.");
  if (!noHp) throw new Error("Nomor WhatsApp wajib diisi.");

  const cek = await db.query(
    "SELECT 1 FROM tenant_requests WHERE LOWER(email) = $1 AND status IN ('Baru','Diproses') LIMIT 1",
    [email]
  );
  if (cek.rows.length > 0) throw new Error("Pengajuan dengan email ini masih diproses.");

  const ins = await db.query(
    `INSERT INTO tenant_requests (nama_isp, email, no_hp, alamat, pesan)
     VALUES ($1,$2,$3,$4,$5)
     RETURNING id, nama_isp, email, no_hp, status, created_at`,
    [namaIsp, email, noHp, alamat, pesan]
  );
  return ins.rows[0];
}

async function daftarPermohonan(status = null) {
  await ensureOperatorSchema();
  const st = String(status || "").trim();
  const res =
    st && st !== "ALL"
      ? await db.query("SELECT * FROM tenant_requests WHERE status = $1 ORDER BY id DESC LIMIT 100", [st])
      : await db.query(
          `SELECT * FROM tenant_requests
            ORDER BY CASE status WHEN 'Baru' THEN 0 WHEN 'Diproses' THEN 1 ELSE 2 END, id DESC
            LIMIT 100`
        );
  return res.rows;
}

async function setujuiPermohonan(id, payload = {}, operatorName = "") {
  await ensureOperatorSchema();
  const reqId = Number(id);

  // Kunci baris dulu agar tidak ada persetujuan ganda.
  const kunci = await db.query(
    `UPDATE tenant_requests
        SET status = 'Diproses', diproses_oleh = $2, diproses_at = NOW()
      WHERE id = $1 AND status IN ('Baru', 'Diproses')
      RETURNING *`,
    [reqId, operatorName]
  );
  if (kunci.rows.length === 0) throw new Error("Permohonan tidak ditemukan atau sudah diproses.");
  const r = kunci.rows[0];

  try {
    const hasil = await buatTenant({
      nama_isp: r.nama_isp,
      email: r.email,
      no_hp: r.no_hp,
      paket: payload.paket || "standard",
      bulan: payload.bulan || 1,
      harga_langganan: payload.harga_langganan,
    });
    await db.query(
      "UPDATE tenant_requests SET status = 'Disetujui', tenant_id = $2, diproses_at = NOW() WHERE id = $1",
      [reqId, hasil.tenant.id]
    );
    return hasil;
  } catch (err) {
    await db
      .query("UPDATE tenant_requests SET status = 'Baru', diproses_oleh = '', diproses_at = NULL WHERE id = $1", [reqId])
      .catch(() => {});
    throw err;
  }
}

async function tolakPermohonan(id, catatan, operatorName = "") {
  await ensureOperatorSchema();
  const res = await db.query(
    `UPDATE tenant_requests
        SET status = 'Ditolak', catatan_operator = $2, diproses_oleh = $3, diproses_at = NOW()
      WHERE id = $1 AND status IN ('Baru', 'Diproses')
      RETURNING *`,
    [Number(id), String(catatan || ""), operatorName]
  );
  if (res.rows.length === 0) throw new Error("Permohonan tidak ditemukan atau sudah diproses.");
  return res.rows[0];
}

async function hapusPermohonan(id) {
  await ensureOperatorSchema();
  const res = await db.query(
    "DELETE FROM tenant_requests WHERE id = $1 RETURNING id, nama_isp, status",
    [Number(id)]
  );
  if (res.rows.length === 0) throw new Error("Permohonan tidak ditemukan.");
  return res.rows[0];
}

async function bersihkanPermohonanSelesai() {
  await ensureOperatorSchema();
  const res = await db.query(
    "DELETE FROM tenant_requests WHERE status IN ('Disetujui', 'Ditolak') RETURNING id"
  );
  return { dihapus: res.rowCount };
}

module.exports = {
  ensureOperatorSchema,
  daftarTenant,
  buatTenant,
  ubahTenant,
  perpanjangTenant,
  setStatusTenant,
  resetPasswordAdmin,
  hapusTenant,
  daftarInvoice,
  buatInvoice,
  bayarInvoice,
  batalInvoice,
  prosesKedaluwarsaDanPengingat,
  simpanPermohonan,
  daftarPermohonan,
  setujuiPermohonan,
  tolakPermohonan,
  hapusPermohonan,
  bersihkanPermohonanSelesai,
  generatePassword,
  validasiEmail,
};
