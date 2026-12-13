const express = require('express');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const db = require('../config/db');
const { getBranding } = require('../services/tenant.service');
const { requireAuth, JWT_SECRET } = require('../middlewares/auth');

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

router.post('/login', async (req, res) => {
  try {
    const username = String(req.body.username || '').trim().toLowerCase();
    const password = String(req.body.password || '');

    if (!username || !password) {
      return res.status(400).json({ ok: false, error: 'Username dan Password wajib diisi.' });
    }

    const result = await db.query(
      `SELECT u.*, t.nama_isp, t.kode_isp
       FROM users u
       JOIN tenants t ON t.id = u.tenant_id
       WHERE LOWER(u.username) = $1 LIMIT 1`,
      [username]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ ok: false, error: 'Username atau Password salah!' });
    }

    const user = result.rows[0];
    if (user.status !== 'Aktif') {
      return res.status(403).json({ ok: false, error: 'Akun Anda berstatus Nonaktif. Hubungi Super Admin.' });
    }

    const validPass = await bcrypt.compare(password, user.password_hash);
    if (!validPass) {
      return res.status(401).json({ ok: false, error: 'Username atau Password salah!' });
    }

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
      nama: user.nama_lengkap,
      role: user.role,
      permissions,
    };

    const token = jwt.sign(tokenPayload, JWT_SECRET, {
      expiresIn: process.env.JWT_EXPIRES_IN || '1d',
    });

    res.cookie('bnp_token', token, {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 24 * 60 * 60 * 1000,
    });

    res.json({ ok: true, token, user: tokenPayload });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/logout', (req, res) => {
  res.clearCookie('bnp_token');
  res.json({ ok: true, message: 'Berhasil logout.' });
});

router.get('/me', requireAuth, async (req, res) => {
  try {
    const fresh = await db.query(
      `SELECT u.id, u.tenant_id, u.username, u.nama_lengkap, u.role, u.permissions, u.status,
              t.kode_isp, t.nama_isp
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

    res.json({
      ok: true,
      user: {
        id: u.id,
        tenant_id: u.tenant_id,
        kode_isp: u.kode_isp,
        nama_isp: u.nama_isp,
        username: u.username,
        nama: u.nama_lengkap,
        role: u.role,
        permissions,
      },
      branding: await getBranding(u.tenant_id).catch(() => null),
    });
  } catch (err) {
    res.json({ ok: true, user: req.user });
  }
});

module.exports = { router, ensureDefaultSuperAdmin };