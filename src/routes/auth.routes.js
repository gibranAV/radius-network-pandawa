const express = require('express');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const db = require('../config/db');
const { getBranding } = require('../services/tenant.service');
const paketService = require('../services/paket.service');
const { requireAuth, JWT_SECRET } = require('../middlewares/auth');
const { pesanAman } = require('../middlewares/pesanError');

const router = express.Router();

const ALL_MENUS = [
  'sec-dashboard', 'sec-infra', 'sec-paket', 'sec-hotspot',
  'sec-ticketing', 'sec-psb', 'sec-pelanggan', 'sec-billing',
  'sec-keuangan', 'sec-broadcast', 'sec-mikrotik', 'sec-users',
  'sec-olt', 'sec-mapping', 'sec-settings'
].join(',');

async function ensureDefaultSuperAdmin() {
  const tenantRes = await db.query("SELECT id FROM tenants ORDER BY id ASC LIMIT 1");
  if (tenantRes.rows.length === 0) return;
  const tenantId = tenantRes.rows[0].id;

  const userCheck = await db.query('SELECT id FROM users WHERE tenant_id = $1 LIMIT 1', [tenantId]);
  if (userCheck.rows.length === 0) {
    const hash = await bcrypt.hash('superadmin', 10);
    await db.query(
      `INSERT INTO users (tenant_id, kode_user, username, password_hash, nama_lengkap, role, permissions, status)
       VALUES ($1, 'USR-001', 'superadmin', $2, 'Super Administrator', 'Super Admin', $3, 'Aktif')`,
      [tenantId, hash, ALL_MENUS]
    );
    console.log('[Seed] Akun default dibuat -> username: superadmin | password: superadmin');
  }
}

// ============================================================
// RATE LIMIT LOGIN (anti brute force)
// Menyimpan kegagalan per kombinasi username + IP di memori.
// 5 kegagalan dalam 15 menit -> dikunci 15 menit.
// ============================================================
const BATAS_GAGAL_LOGIN = 5;
const JENDELA_MS = 15 * 60 * 1000;
const DURASI_KUNCI_MS = 15 * 60 * 1000;
const catatanGagalLogin = new Map();

function kunciLogin(username, ip, kodeIsp) {
  return `${String(kodeIsp || "-").toUpperCase()}|${String(username || "").toLowerCase()}|${ip || "-"}`;
}

function ambilIp(req) {
  return (
    (req.headers["x-forwarded-for"] || "").split(",")[0].trim() ||
    req.socket?.remoteAddress ||
    "-"
  );
}

function cekTerkunci(username, ip, kodeIsp) {
  const k = kunciLogin(username, ip, kodeIsp);
  const data = catatanGagalLogin.get(k);
  if (!data) return { terkunci: false };

  if (data.lockedUntil && Date.now() < data.lockedUntil) {
    const sisaDetik = Math.ceil((data.lockedUntil - Date.now()) / 1000);
    return { terkunci: true, sisaDetik };
  }

  // Bersihkan catatan kedaluwarsa
  if (Date.now() - data.lastFailedAt > JENDELA_MS) {
    catatanGagalLogin.delete(k);
    return { terkunci: false };
  }

  return { terkunci: false, jumlah: data.jumlah };
}

function catatGagalLogin(username, ip, kodeIsp) {
  const k = kunciLogin(username, ip, kodeIsp);
  const sekarang = Date.now();
  const data = catatanGagalLogin.get(k) || { jumlah: 0, lastFailedAt: sekarang, lockedUntil: 0 };

  if (sekarang - data.lastFailedAt > JENDELA_MS) data.jumlah = 0;

  data.jumlah += 1;
  data.lastFailedAt = sekarang;

  if (data.jumlah >= BATAS_GAGAL_LOGIN) {
    data.lockedUntil = sekarang + DURASI_KUNCI_MS;
  }

  catatanGagalLogin.set(k, data);
  return data;
}

function resetGagalLogin(username, ip, kodeIsp) {
  catatanGagalLogin.delete(kunciLogin(username, ip, kodeIsp));
}

// Bersihkan entri lama secara berkala agar memori tidak menumpuk
setInterval(() => {
  const sekarang = Date.now();
  for (const [k, v] of catatanGagalLogin.entries()) {
    const masihTerkunci = v.lockedUntil && sekarang < v.lockedUntil;
    const sudahLama = sekarang - v.lastFailedAt > JENDELA_MS;
    if (!masihTerkunci && sudahLama) catatanGagalLogin.delete(k);
  }
}, 10 * 60 * 1000).unref?.();

router.post('/login', async (req, res) => {
  try {
    const username = String(req.body.username || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const ip = ambilIp(req);
    const kodeIsp = String(req.body.kode_isp || req.body.isp || '').trim().toUpperCase();

    if (!username || !password) {
      return res.status(400).json({ ok: false, error: 'Username dan Password wajib diisi.' });
    }

    // Tolak lebih awal jika sedang terkunci
    const statusKunci = cekTerkunci(username, ip, kodeIsp);
    if (statusKunci.terkunci) {
      return res.status(429).json({
        ok: false,
        error: `Terlalu banyak percobaan gagal. Coba lagi dalam ${Math.ceil(statusKunci.sisaDetik / 60)} menit.`,
      });
    }

    // Login per-tenant. Jika kode_isp diisi, cari user HANYA di tenant tersebut.
    // Tanpa kode_isp, login tetap jalan selama identitas unik (kompatibilitas
    // lama); bila username tersebut ada di lebih dari satu ISP, minta kode ISP.
    let kandidat = [];
    if (kodeIsp) {
      const tenantRes = await db.query(
        'SELECT id FROM tenants WHERE UPPER(kode_isp) = $1 LIMIT 1',
        [kodeIsp]
      );
      if (tenantRes.rows.length === 0) {
        catatGagalLogin(username, ip, kodeIsp);
        return res.status(401).json({ ok: false, error: 'Kode ISP tidak ditemukan!' });
      }
      const tenantId = tenantRes.rows[0].id;
      const hasil = await db.query(
        `SELECT u.*, t.nama_isp, t.kode_isp, t.is_active AS tenant_aktif,
                t.status_langganan, t.akhir_langganan
           FROM users u
           JOIN tenants t ON t.id = u.tenant_id
          WHERE u.tenant_id = $2
            AND (LOWER(u.username) = $1
                 OR (COALESCE(u.email, '') <> '' AND LOWER(u.email) = $1))
          LIMIT 1`,
        [username, tenantId]
      );
      kandidat = hasil.rows;

      // Operator Platform tidak terikat kode ISP tertentu.
      if (kandidat.length === 0) {
        const op = await db.query(
          `SELECT u.*, t.nama_isp, t.kode_isp, t.is_active AS tenant_aktif,
                  t.status_langganan, t.akhir_langganan
             FROM users u
             JOIN tenants t ON t.id = u.tenant_id
            WHERE u.is_operator = TRUE
              AND (LOWER(u.username) = $1
                   OR (COALESCE(u.email, '') <> '' AND LOWER(u.email) = $1))
            LIMIT 1`,
          [username]
        );
        kandidat = op.rows;
      }
    } else {
      const hasil = await db.query(
        `SELECT u.*, t.nama_isp, t.kode_isp, t.is_active AS tenant_aktif,
                t.status_langganan, t.akhir_langganan
           FROM users u
           JOIN tenants t ON t.id = u.tenant_id
          WHERE LOWER(u.username) = $1
             OR (COALESCE(u.email, '') <> '' AND LOWER(u.email) = $1)`,
        [username]
      );
      kandidat = hasil.rows;
    }

    if (kandidat.length === 0) {
      catatGagalLogin(username, ip, kodeIsp);
      return res.status(401).json({ ok: false, error: 'Username/Email atau Password salah!' });
    }

    let user;
    if (kandidat.length === 1) {
      user = kandidat[0];
    } else {
      // Username sama di beberapa ISP: utamakan Operator Platform (akun unik),
      // selain itu pengguna wajib menyebutkan kode ISP.
      const kandidatOperator = kandidat.filter((r) => r.is_operator);
      if (kandidatOperator.length === 1) {
        user = kandidatOperator[0];
      } else {
        return res.status(409).json({
          ok: false,
          kode: 'PERLU_KODE_ISP',
          error: 'Username ini terdaftar di lebih dari satu ISP. Masukkan Kode ISP terlebih dahulu.',
        });
      }
    }

    if (user.status !== 'Aktif') {
      return res.status(403).json({ ok: false, error: 'Akun Anda berstatus Nonaktif. Hubungi Super Admin.' });
    }

    // Operator Platform (pemilik aplikasi) tidak ikut terkena masa langganan tenant.
    const isOperator = !!user.is_operator;
    if (!isOperator) {
      const statusLangganan = String(user.status_langganan || 'Aktif').trim();
      const akhir = user.akhir_langganan ? new Date(user.akhir_langganan) : null;
      const kedaluwarsa = akhir && akhir.getTime() < new Date(new Date().toDateString()).getTime();
      if (user.tenant_aktif === false || statusLangganan === 'Suspended' || statusLangganan === 'Expired' || kedaluwarsa) {
        return res.status(403).json({
          ok: false,
          error: 'Langganan ISP Anda sedang tidak aktif atau masa aktifnya telah berakhir. Hubungi operator aplikasi.',
        });
      }
    }

    const validPass = await bcrypt.compare(password, user.password_hash);
    if (!validPass) {
      const data = catatGagalLogin(username, ip, kodeIsp);
      const sisa = Math.max(0, BATAS_GAGAL_LOGIN - data.jumlah);
      const pesan =
        data.lockedUntil && Date.now() < data.lockedUntil
          ? 'Terlalu banyak percobaan gagal. Akun dikunci sementara 15 menit.'
          : `Username atau Password salah!${sisa > 0 && sisa <= 2 ? ` Sisa ${sisa} percobaan sebelum dikunci.` : ''}`;
      return res.status(401).json({ ok: false, error: pesan });
    }

    resetGagalLogin(username, ip, kodeIsp);

    const permissions = String(user.permissions || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const tokenPayload = {
      id: user.id,
      tenant_id: user.tenant_id,
      kode_isp: user.kode_isp,
      nama_isp: user.nama_isp,
      username: user.username,
      email: user.email || '',
      nama: user.nama_lengkap,
      role: user.role,
      permissions,
      is_operator: isOperator,
      must_change_password: !!user.must_change_password,
    };

    const token = jwt.sign(tokenPayload, JWT_SECRET, {
      expiresIn: process.env.JWT_EXPIRES_IN || '1d',
    });

    // Sesi disimpan di cookie httpOnly sehingga tidak dapat dibaca JavaScript.
    // Ini menutup risiko pencurian token lewat XSS dibanding menyimpan di
    // localStorage. `secure` otomatis aktif saat HTTPS/produksi.
    const produksi =
      process.env.NODE_ENV === 'production' ||
      String(req.headers['x-forwarded-proto'] || req.protocol) === 'https';

    res.cookie('bnp_token', token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: produksi,
      path: '/',
      maxAge: 24 * 60 * 60 * 1000,
    });

    // Token TIDAK dikirim di body. Frontend memakai cookie sesi.
    res.json({ ok: true, user: tokenPayload });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.post('/logout', (req, res) => {
  res.clearCookie('bnp_token', { path: '/', httpOnly: true, sameSite: 'lax' });
  res.json({ ok: true, message: 'Berhasil logout.' });
});

router.get('/me', requireAuth, async (req, res) => {
  try {
    const fresh = await db.query(
      `SELECT u.id, u.tenant_id, u.username, u.email, u.nama_lengkap, u.role, u.permissions, u.status,
              u.is_operator, u.must_change_password,
              t.kode_isp, t.nama_isp, t.status_langganan, t.akhir_langganan
       FROM users u
       JOIN tenants t ON t.id = u.tenant_id
       WHERE u.id = $1 LIMIT 1`,
      [req.user.id]
    );

    if (fresh.rows.length === 0 || fresh.rows[0].status !== 'Aktif') {
      return res.status(401).json({ ok: false, error: 'Akun tidak aktif atau tidak ditemukan.' });
    }

    const u = fresh.rows[0];
    const permissions = String(u.permissions || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const paketInfo = await paketService.getPaketTenant(u.tenant_id).catch(() => null);
    const fiturPaket = paketInfo ? paketService.fiturDariPaket(paketInfo) : [];

    res.json({
      ok: true,
      user: {
        id: u.id,
        tenant_id: u.tenant_id,
        kode_isp: u.kode_isp,
        nama_isp: u.nama_isp,
        username: u.username,
        email: u.email || '',
        nama: u.nama_lengkap,
        role: u.role,
        permissions,
        is_operator: !!u.is_operator,
        must_change_password: !!u.must_change_password,
        status_langganan: u.status_langganan,
        akhir_langganan: u.akhir_langganan,
        paket: paketInfo ? { id: paketInfo.id, kode: paketInfo.kode, nama: paketInfo.nama } : null,
        fitur_paket: fiturPaket,
      },
      branding: await getBranding(u.tenant_id).catch(() => null),
    });
  } catch (err) {
    res.json({ ok: true, user: req.user });
  }
});

// PUT /api/auth/password - Ganti password akun sendiri
router.put('/password', requireAuth, async (req, res) => {
  try {
    const passwordLama = String(req.body.password_lama || '');
    const passwordBaru = String(req.body.password_baru || '');

    if (!passwordLama || !passwordBaru) {
      return res.status(400).json({ ok: false, error: 'Password lama dan password baru wajib diisi.' });
    }
    if (passwordBaru.length < 8) {
      return res.status(400).json({ ok: false, error: 'Password baru minimal 8 karakter.' });
    }
    if (!/[A-Za-z]/.test(passwordBaru) || !/[0-9]/.test(passwordBaru)) {
      return res.status(400).json({ ok: false, error: 'Password baru harus mengandung huruf dan angka.' });
    }
    if (passwordLama === passwordBaru) {
      return res.status(400).json({ ok: false, error: 'Password baru harus berbeda dari password lama.' });
    }

    const cek = await db.query('SELECT password_hash FROM users WHERE id = $1 LIMIT 1', [req.user.id]);
    if (cek.rows.length === 0) {
      return res.status(404).json({ ok: false, error: 'Akun tidak ditemukan.' });
    }

    const cocok = await bcrypt.compare(passwordLama, cek.rows[0].password_hash);
    if (!cocok) {
      return res.status(401).json({ ok: false, error: 'Password lama salah.' });
    }

    const hashBaru = await bcrypt.hash(passwordBaru, 10);
    await db.query('UPDATE users SET password_hash = $1, must_change_password = FALSE WHERE id = $2', [
      hashBaru,
      req.user.id,
    ]);

    res.json({ ok: true, message: 'Password berhasil diubah. Silakan login ulang dengan password baru.' });
  } catch (err) {
    res.status(500).json({ ok: false, error: 'Gagal mengubah password.' });
  }
});

module.exports = { router, ensureDefaultSuperAdmin };