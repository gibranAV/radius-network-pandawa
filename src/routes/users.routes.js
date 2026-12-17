const express = require('express');
const bcrypt = require('bcrypt');
const db = require('../config/db');
const { requireAuth, requireRole } = require('../middlewares/auth');
const { pesanAman } = require('../middlewares/pesanError');

const router = express.Router();
router.use(requireAuth, requireRole('Super Admin'));

const DEFAULT_ROLE_PERMISSIONS = {
  'Super Admin':
    'sec-dashboard,sec-infra,sec-paket,sec-hotspot,sec-ticketing,sec-psb,sec-pelanggan,sec-billing,sec-keuangan,sec-broadcast,sec-mikrotik,sec-users,sec-olt,sec-mapping,sec-settings',
  'Admin Billing':
    'sec-dashboard,sec-pelanggan,sec-billing,sec-keuangan,sec-hotspot,sec-broadcast',
  Teknisi:
    'sec-dashboard,sec-infra,sec-ticketing,sec-psb,sec-pelanggan,sec-olt,sec-mapping',
  Guest: 'sec-dashboard,sec-pelanggan',
};

(async () => {
  try {
    await db.query(`UPDATE users SET permissions = permissions || ',sec-hotspot' WHERE permissions LIKE '%sec-paket%' AND permissions NOT LIKE '%sec-hotspot%' AND permissions <> ''`);
    await db.query(`UPDATE users SET permissions = permissions || ',sec-ticketing' WHERE permissions LIKE '%sec-psb%' AND permissions NOT LIKE '%sec-ticketing%' AND permissions <> ''`);
    await db.query(`UPDATE users SET permissions = permissions || ',sec-olt' WHERE permissions LIKE '%sec-infra%' AND permissions NOT LIKE '%sec-olt%' AND permissions <> ''`);
    await db.query(`UPDATE users SET permissions = permissions || ',sec-mapping' WHERE permissions LIKE '%sec-infra%' AND permissions NOT LIKE '%sec-mapping%' AND permissions <> ''`);
  } catch (e) {}
})();

router.get('/', async (req, res) => {
  try {
    const result = await db.query(
      `SELECT id, kode_user, username, nama_lengkap, role, permissions, status, created_at
       FROM users WHERE tenant_id = $1 ORDER BY id ASC`,
      [req.user.tenant_id]
    );
    res.json({ ok: true, data: result.rows });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.post('/', async (req, res) => {
  try {
    const username = String(req.body.username || '').trim().toLowerCase();
    const password = String(req.body.password || '').trim();
    const nama_lengkap = String(req.body.nama_lengkap || req.body.nama || '').trim();
    const role = String(req.body.role || 'Teknisi').trim();
    const rawPerms = Array.isArray(req.body.permissions)
      ? req.body.permissions.join(',')
      : String(req.body.permissions || '').trim();
    const permissions = rawPerms || DEFAULT_ROLE_PERMISSIONS[role] || DEFAULT_ROLE_PERMISSIONS['Teknisi'];

    if (!username || !password || !nama_lengkap) {
      return res.status(400).json({ ok: false, error: 'Username, Password, dan Nama Lengkap wajib diisi.' });
    }

    const cek = await db.query('SELECT id FROM users WHERE tenant_id = $1 AND LOWER(username) = $2', [
      req.user.tenant_id,
      username,
    ]);
    if (cek.rows.length > 0) {
      return res.status(400).json({ ok: false, error: `Username "${username}" sudah digunakan.` });
    }

    const countRes = await db.query('SELECT COUNT(*)::int AS total FROM users WHERE tenant_id = $1', [req.user.tenant_id]);
    const kodeUser = 'USR-' + String(countRes.rows[0].total + 1).padStart(3, '0');
    const hash = await bcrypt.hash(password, 10);

    const insert = await db.query(
      `INSERT INTO users (tenant_id, kode_user, username, password_hash, nama_lengkap, role, permissions, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'Aktif')
       RETURNING id, kode_user, username, nama_lengkap, role, permissions, status`,
      [req.user.tenant_id, kodeUser, username, hash, nama_lengkap, role, permissions]
    );

    res.json({ ok: true, message: 'User baru berhasil ditambahkan.', data: insert.rows[0] });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.put('/:id', async (req, res) => {
  try {
    const userId = Number(req.params.id);
    const { nama_lengkap, nama, username, password, role, permissions, status } = req.body;

    const existing = await db.query('SELECT * FROM users WHERE id = $1 AND tenant_id = $2', [userId, req.user.tenant_id]);
    if (existing.rows.length === 0) return res.status(404).json({ ok: false, error: 'User tidak ditemukan.' });

    const old = existing.rows[0];
    if (old.kode_user === 'USR-001' && (status === 'Nonaktif' || (role && role !== 'Super Admin'))) {
      return res.status(403).json({ ok: false, error: 'Role dan status Super Admin utama (USR-001) tidak boleh diubah.' });
    }

    const newHash = password && String(password).trim() !== ''
      ? await bcrypt.hash(String(password).trim(), 10)
      : old.password_hash;

    const targetRole = role ? String(role).trim() : old.role;
    const newPerms =
      permissions !== undefined
        ? Array.isArray(permissions)
          ? permissions.join(',')
          : String(permissions).trim()
        : DEFAULT_ROLE_PERMISSIONS[targetRole] || old.permissions;

    const finalNama = (nama_lengkap || nama) ? String(nama_lengkap || nama).trim() : old.nama_lengkap;

    await db.query(
      `UPDATE users SET username = $1, nama_lengkap = $2, password_hash = $3, role = $4, permissions = $5, status = $6
       WHERE id = $7 AND tenant_id = $8`,
      [
        username ? String(username).trim().toLowerCase() : old.username,
        finalNama,
        newHash,
        targetRole,
        newPerms,
        status ? String(status).trim() : old.status,
        userId,
        req.user.tenant_id,
      ]
    );

    res.json({ ok: true, message: 'Data user berhasil diperbarui.' });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const userId = Number(req.params.id);
    if (userId === req.user.id) {
      return res.status(400).json({ ok: false, error: 'Tidak dapat menghapus akun yang sedang aktif.' });
    }
    const target = await db.query('SELECT kode_user FROM users WHERE id = $1 AND tenant_id = $2', [userId, req.user.tenant_id]);
    if (target.rows.length === 0) return res.status(404).json({ ok: false, error: 'User tidak ditemukan.' });
    if (target.rows[0].kode_user === 'USR-001') {
      return res.status(403).json({ ok: false, error: 'Akun Super Admin utama (USR-001) dilindungi.' });
    }

    await db.query('DELETE FROM users WHERE id = $1 AND tenant_id = $2', [userId, req.user.tenant_id]);
    res.json({ ok: true, message: 'User berhasil dihapus.' });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// GET /api/users/audit-logs - Riwayat aktivitas Admin & Teknisi
router.get('/audit-logs', async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const limit = Math.min(Number(req.query.limit) || 200, 500);
    const result = await db.query(
      `SELECT id, user_id, username, nama_lengkap, role, modul, aksi, detail, method, endpoint, ip_address, created_at
       FROM audit_logs
       WHERE tenant_id = $1
       ORDER BY id DESC
       LIMIT $2`,
      [tenantId, limit]
    );
    res.json({ ok: true, data: result.rows });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

module.exports = router;