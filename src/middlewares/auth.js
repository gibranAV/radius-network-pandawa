const jwt = require('jsonwebtoken');
require('dotenv').config();

const JWT_SECRET = process.env.JWT_SECRET || 'pandawa_secret_key_2026';

// Memastikan user sudah login (membaca token dari HttpOnly Cookie atau Header Bearer)
function requireAuth(req, res, next) {
  const token =
    (req.cookies && req.cookies.bnp_token) ||
    (req.headers.authorization && req.headers.authorization.startsWith('Bearer ')
      ? req.headers.authorization.split(' ')[1]
      : null);

  if (!token) {
    return res.status(401).json({ ok: false, error: 'Sesi berakhir atau belum login. Silakan login kembali.' });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);

    // Token portal pelanggan tidak boleh dipakai untuk mengakses API staf.
    if (decoded.tipe === 'pelanggan') {
      return res.status(401).json({ ok: false, error: 'Sesi tidak valid untuk halaman admin.' });
    }

    req.user = decoded; // { id, tenant_id, username, nama, role, permissions }

    // Akun dengan password sementara hanya boleh mengganti password,
    // melihat profil, atau logout sampai password diganti.
    if (decoded.must_change_password) {
      const jalur = String(req.originalUrl || '').split('?')[0];
      const diizinkan = ['/api/auth/password', '/api/auth/logout', '/api/auth/me'];
      if (!diizinkan.includes(jalur)) {
        return res.status(403).json({
          ok: false,
          kode: 'GANTI_PASSWORD',
          error: 'Anda harus mengganti password terlebih dahulu.',
        });
      }
    }

    next();
  } catch (err) {
    return res.status(401).json({ ok: false, error: 'Token tidak valid atau kadaluarsa.' });
  }
}

// Membatasi akses berdasarkan Role (contoh: requireRole('Super Admin', 'Admin Billing'))
function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ ok: false, error: 'Unauthorized' });
    }
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        ok: false,
        error: `Akses ditolak. Fitur ini hanya untuk: ${allowedRoles.join(', ')}.`,
      });
    }
    next();
  };
}

module.exports = {
  requireAuth,
  requireRole,
  JWT_SECRET,
};