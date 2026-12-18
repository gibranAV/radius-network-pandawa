const express = require('express');
const bcrypt = require('bcrypt');
const db = require('../config/db');
const { requireAuth, requireRole } = require('../middlewares/auth');
const { pesanAman } = require('../middlewares/pesanError');
const paketService = require('../services/paket.service');
const { pesanKonflik } = require('../services/versi.service');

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
      `SELECT id, kode_user, username, nama_lengkap, role, permissions, status, created_at, versi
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
    await paketService.cekKuota(req.user.tenant_id, 'user', req.user);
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
    const expectedVersi = Number(req.body.expected_versi);
    if (!Number.isInteger(expectedVersi) || expectedVersi <= 0) {
      return res.status(400).json({
        ok: false,
        conflict: true,
        error: 'Versi data tidak valid. Muat ulang halaman lalu coba lagi.',
      });
    }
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

    const upd = await db.query(
      `UPDATE users SET username = $1, nama_lengkap = $2, password_hash = $3, role = $4, permissions = $5, status = $6
       WHERE id = $7 AND tenant_id = $8 AND versi = $9`,
      [
        username ? String(username).trim().toLowerCase() : old.username,
        finalNama,
        newHash,
        targetRole,
        newPerms,
        status ? String(status).trim() : old.status,
        userId,
        req.user.tenant_id,
        expectedVersi,
      ]
    );

    if (upd.rowCount === 0) {
      return res.status(409).json({ ok: false, conflict: true, error: pesanKonflik("Data user") });
    }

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
// Mendukung filter: q (pencarian), modul, username, aksi, dari, sampai
router.get('/audit-logs', async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const limit = Math.min(Number(req.query.limit) || 200, 1000);

    const kondisi = ['tenant_id = $1'];
    const nilai = [tenantId];
    const tambah = (sql, val) => {
      nilai.push(val);
      kondisi.push(sql.replace('?', `$${nilai.length}`));
    };

    const q = String(req.query.q || '').trim();
    if (q) {
      nilai.push(`%${q}%`);
      const i = nilai.length;
      kondisi.push(
        `(username ILIKE $${i} OR nama_lengkap ILIKE $${i} OR modul ILIKE $${i} OR aksi ILIKE $${i} OR detail ILIKE $${i} OR ip_address ILIKE $${i})`
      );
    }
    if (req.query.modul) tambah('modul = ?', String(req.query.modul));
    if (req.query.username) tambah('username = ?', String(req.query.username));
    if (req.query.aksi) tambah('aksi = ?', String(req.query.aksi));
    if (req.query.dari) tambah('created_at >= ?::date', String(req.query.dari));
    if (req.query.sampai) tambah('created_at < (?::date + INTERVAL \'1 day\')', String(req.query.sampai));

    const result = await db.query(
      `SELECT id, user_id, username, nama_lengkap, role, modul, aksi, detail, method, endpoint, ip_address, created_at
       FROM audit_logs
       WHERE ${kondisi.join(' AND ')}
       ORDER BY id DESC
       LIMIT $${nilai.length + 1}`,
      [...nilai, limit]
    );

    res.json({ ok: true, data: result.rows });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// GET /api/users/audit-logs/filters - Daftar nilai unik untuk dropdown filter
router.get('/audit-logs/filters', async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const [modul, user, aksi] = await Promise.all([
      db.query('SELECT DISTINCT modul FROM audit_logs WHERE tenant_id = $1 AND modul <> \'\' ORDER BY modul', [tenantId]),
      db.query('SELECT DISTINCT username, nama_lengkap FROM audit_logs WHERE tenant_id = $1 AND username <> \'\' ORDER BY username', [tenantId]),
      db.query('SELECT DISTINCT aksi FROM audit_logs WHERE tenant_id = $1 AND aksi <> \'\' ORDER BY aksi', [tenantId]),
    ]);
    res.json({
      ok: true,
      modul: modul.rows.map((r) => r.modul),
      pengguna: user.rows,
      aksi: aksi.rows.map((r) => r.aksi),
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// GET /api/users/audit-logs/export - Ekspor CSV (maks 5000 baris) dengan filter sama
router.get('/audit-logs/export', async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const kondisi = ['tenant_id = $1'];
    const nilai = [tenantId];

    const q = String(req.query.q || '').trim();
    if (q) {
      nilai.push(`%${q}%`);
      const i = nilai.length;
      kondisi.push(
        `(username ILIKE $${i} OR nama_lengkap ILIKE $${i} OR modul ILIKE $${i} OR aksi ILIKE $${i} OR detail ILIKE $${i})`
      );
    }
    if (req.query.modul) {
      nilai.push(String(req.query.modul));
      kondisi.push(`modul = $${nilai.length}`);
    }
    if (req.query.username) {
      nilai.push(String(req.query.username));
      kondisi.push(`username = $${nilai.length}`);
    }
    if (req.query.dari) {
      nilai.push(String(req.query.dari));
      kondisi.push(`created_at >= $${nilai.length}::date`);
    }
    if (req.query.sampai) {
      nilai.push(String(req.query.sampai));
      kondisi.push(`created_at < ($${nilai.length}::date + INTERVAL '1 day')`);
    }

    const result = await db.query(
      `SELECT created_at, username, nama_lengkap, role, modul, aksi, detail, method, endpoint, ip_address
       FROM audit_logs
       WHERE ${kondisi.join(' AND ')}
       ORDER BY id DESC
       LIMIT 5000`,
      nilai
    );

    const escapeCsv = (v) => {
      const s = v === null || v === undefined ? '' : String(v);
      return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const header = ['Waktu', 'Username', 'Nama', 'Role', 'Modul', 'Aksi', 'Detail', 'Method', 'Endpoint', 'IP'];
    const baris = result.rows.map((r) =>
      [
        r.created_at ? new Date(r.created_at).toISOString() : '',
        r.username,
        r.nama_lengkap,
        r.role,
        r.modul,
        r.aksi,
        r.detail,
        r.method,
        r.endpoint,
        r.ip_address,
      ]
        .map(escapeCsv)
        .join(',')
    );

    // BOM agar Excel membaca UTF-8 dengan benar. Dikirim sebagai Buffer supaya
// byte BOM tidak hilang saat Express mengubah encoding string.
    const csv = '\uFEFF' + [header.join(','), ...baris].join('\r\n');
    const namaFile = `audit-log-${new Date().toISOString().slice(0, 10)}.csv`;

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${namaFile}"`);
    res.send(Buffer.from(csv, 'utf8'));
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

module.exports = router;