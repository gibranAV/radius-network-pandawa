// File: src/routes/hotspot.routes.js
const express = require('express');
const db = require('../config/db');
const mt = require('../services/mikrotik.service');
const mtSync = require('../services/mikrotikSync.service');
const { requireAuth } = require('../middlewares/auth');
const { requirePermission } = require('../middlewares/permission');
const { jagaGanda } = require('../middlewares/jagaGanda');
const { pesanAman } = require('../middlewares/pesanError');

const router = express.Router();

// =========================================================================
// 1. AUTO-SETUP TABEL POSTGRESQL KHUSUS HOTSPOT
// =========================================================================
async function ensureHotspotTables() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS hotspot_profiles (
      id SERIAL PRIMARY KEY,
      tenant_id INT NOT NULL DEFAULT 1,
      nama_profil VARCHAR(60) NOT NULL,
      nama_tampil VARCHAR(100) NOT NULL,
      durasi_menit INT NOT NULL DEFAULT 180,
      rate_limit VARCHAR(50) NOT NULL DEFAULT '2M/3M',
      shared_users INT NOT NULL DEFAULT 1,
      harga_jual NUMERIC(12,2) NOT NULL DEFAULT 0,
      komisi_mitra NUMERIC(12,2) NOT NULL DEFAULT 0,
      anti_tethering BOOLEAN NOT NULL DEFAULT TRUE,
      mikrotik_synced BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (tenant_id, nama_profil)
    );

    CREATE TABLE IF NOT EXISTS hotspot_vouchers (
      id SERIAL PRIMARY KEY,
      tenant_id INT NOT NULL DEFAULT 1,
      batch_kode VARCHAR(40) NOT NULL,
      username VARCHAR(40) NOT NULL UNIQUE,
      password VARCHAR(40) NOT NULL,
      profile_id INT NOT NULL,
      nama_profil VARCHAR(60) NOT NULL,
      durasi_menit INT NOT NULL,
      harga_jual NUMERIC(12,2) NOT NULL DEFAULT 0,
      komisi_mitra NUMERIC(12,2) NOT NULL DEFAULT 0,
      mitra_agen VARCHAR(100) DEFAULT 'Eceran / Langsung',
      status VARCHAR(20) NOT NULL DEFAULT 'READY',
      first_login_at TIMESTAMP NULL,
      expired_at TIMESTAMP NULL,
      mac_address VARCHAR(32) NULL,
      ip_address VARCHAR(45) NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_hs_batch ON hotspot_vouchers(batch_kode);
    CREATE INDEX IF NOT EXISTS idx_hs_status ON hotspot_vouchers(status);

    CREATE TABLE IF NOT EXISTS hotspot_cashflow (
      id SERIAL PRIMARY KEY,
      tenant_id INT NOT NULL DEFAULT 1,
      kode_trx VARCHAR(40) NOT NULL,
      tanggal DATE NOT NULL,
      jenis VARCHAR(20) NOT NULL,
      kategori VARCHAR(100) NOT NULL,
      nominal NUMERIC(12,2) NOT NULL,
      metode_bayar VARCHAR(50) DEFAULT 'Tunai / Kas',
      mitra_agen VARCHAR(100) DEFAULT '-',
      batch_referensi VARCHAR(50) DEFAULT '-',
      keterangan TEXT,
      pic_admin VARCHAR(80) DEFAULT 'Admin',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS hotspot_settings (
      tenant_id INT PRIMARY KEY DEFAULT 1,
      auth_mode VARCHAR(20) NOT NULL DEFAULT 'API',
      radius_server_ip VARCHAR(64) DEFAULT '',
      radius_secret VARCHAR(128) DEFAULT '',
      radius_auth_port INT DEFAULT 1812,
      radius_acct_port INT DEFAULT 1813,
      hotspot_interface VARCHAR(64) DEFAULT 'bridge-hotspot',
      hotspot_dns_name VARCHAR(100) DEFAULT 'pandawa.net',
      anti_tethering_ttl BOOLEAN NOT NULL DEFAULT TRUE,
      portal_brand_name VARCHAR(100) DEFAULT 'PANDAWA HOTSPOT',
      portal_tagline VARCHAR(180) DEFAULT 'Internet Cepat & Stabil Tanpa Kuota',
      portal_wa_admin VARCHAR(30) DEFAULT '6281234567890',
      portal_running_text TEXT,
      portal_theme_preset VARCHAR(40) DEFAULT 'dark-neon',
      portal_primary_color VARCHAR(20) DEFAULT '#2563eb',
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    INSERT INTO hotspot_settings (tenant_id, portal_running_text)
    VALUES (1, 'Selamat datang di Pandawa Hotspot! Masukkan kode voucher Anda untuk mulai terhubung.')
    ON CONFLICT (tenant_id) DO NOTHING;
  `);
  console.log('[Hotspot] Tabel database Hotspot siap.');
}

// Helper ambil konfigurasi router utama milik tenant
async function getRouterUtama(tenantId = 1) {
  const res = await db.query(
    'SELECT * FROM mikrotik_routers WHERE tenant_id = $1 ORDER BY is_primary DESC, id ASC LIMIT 1',
    [tenantId]
  );
  return res.rows[0] || null;
}

function genRandomCode(length = 6, mode = 'ALNUM_UP') {
  const sets = {
    NUM: '23456789',
    ALPHA_UP: 'ABCDEFGHJKLMNPQRSTUVWXYZ',
    ALNUM_UP: '23456789ABCDEFGHJKLMNPQRSTUVWXYZ',
    ALNUM_MIX: '23456789abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ',
  };
  const chars = sets[mode] || sets.ALNUM_UP;
  let out = '';
  for (let i = 0; i < length; i++) {
    out += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return out;
}

// =========================================================================
// ANTI-TETHERING: PEMETAAN PROTEKSI PER PROFIL & GLOBAL
// =========================================================================

// Batas perangkat efektif. Jika proteksi anti-tethering profil aktif,
// koneksi dibatasi 1 perangkat (shared-users = 1) agar hotspot tidak bisa
// dibagikan ke perangkat lain. Jika nonaktif, pakai nilai shared_users.
function hitungSharedUsersEfektif(profil) {
  const sharedDiminta = Math.max(1, parseInt(profil?.shared_users, 10) || 1);
  const proteksiAktif = profil?.anti_tethering !== false;
  return proteksiAktif ? 1 : sharedDiminta;
}

const KOMENTAR_MANGLE_ANTI_TETHER = 'PANDAWA-ANTI-TETHERING';

// Sinkronkan aturan firewall mangle sesuai status proteksi GLOBAL.
// Aktif  -> pastikan aturan change-ttl ada
// Nonaktif -> hapus semua aturan yang pernah dipasang
async function sinkronAturanAntiTetheringGlobal(routerCfg, aktif, hotspotInterface) {
  if (!routerCfg) return { ok: false, error: 'Router utama belum dikonfigurasi.' };

  const cari = await mt.panggilRestMikrotik(
    'GET',
    `/ip/firewall/mangle?comment=${encodeURIComponent(KOMENTAR_MANGLE_ANTI_TETHER)}`,
    null,
    routerCfg
  );

  if (!cari.ok) {
    return {
      ok: false,
      aksi: 'gagal-baca',
      error: cari.error || 'Gagal membaca aturan mangle dari router.',
    };
  }

  const aturanAda = Array.isArray(cari.data) ? cari.data : [];

  if (!aktif) {
    let dihapus = 0;
    let simulasi = false;
    for (const aturan of aturanAda) {
      const id = aturan['.id'];
      if (!id) continue;
      const hasil = await mt.panggilRestMikrotik(
        'DELETE',
        `/ip/firewall/mangle/${encodeURIComponent(id)}`,
        null,
        routerCfg
      );
      if (hasil.ok) {
        dihapus++;
        if (hasil.simulated) simulasi = true;
      }
    }
    return { ok: true, aksi: 'dihapus', jumlah: dihapus, simulasi };
  }

  if (aturanAda.length > 0) {
    return { ok: true, aksi: 'sudah-ada', jumlah: aturanAda.length };
  }

  if (!hotspotInterface) {
    return { ok: false, error: 'Interface hotspot belum diisi sehingga aturan tidak bisa dipasang.' };
  }

  const pasang = await mt.panggilRestMikrotik(
    'PUT',
    '/ip/firewall/mangle',
    {
      chain: 'postrouting',
      'out-interface': hotspotInterface,
      action: 'change-ttl',
      'new-ttl': 'set:1',
      passthrough: 'yes',
      comment: KOMENTAR_MANGLE_ANTI_TETHER,
    },
    routerCfg
  );

  if (!pasang.ok) return { ok: false, error: pasang.error || 'Gagal memasang aturan mangle.' };
  return { ok: true, aksi: 'dipasang', jumlah: 1, simulasi: Boolean(pasang.simulated) };
}

// Tandai voucher agen sebagai TERJUAL otomatis saat voucher mulai aktif/terpakai.
// Dipanggil oleh syncHotspotCountdown ketika status voucher berubah READY -> AKTIF.
async function tandaiTerjualAgenOtomatis(tenantId, voucherId) {
  try {
    const avRes = await db.query(
      `SELECT id FROM hotspot_agen_voucher
        WHERE tenant_id = $1 AND voucher_id = $2
          AND retur_at IS NULL AND terjual_at IS NULL
        LIMIT 1`,
      [tenantId, voucherId]
    );
    if (avRes.rows.length === 0) return;

    await db.withTransaction(async (client) => {
      const lock = await client.query(
        'SELECT * FROM hotspot_agen_voucher WHERE id = $1 FOR UPDATE',
        [avRes.rows[0].id]
      );
      const row = lock.rows[0];
      if (!row || row.terjual_at || row.retur_at) return;

      await client.query('UPDATE hotspot_agen_voucher SET terjual_at = NOW() WHERE id = $1', [row.id]);
      const piutang = row.jenis === 'KONSINYASI' ? Math.max(0, Number(row.harga) - 1000) : 0;
      await client.query(
        `INSERT INTO hotspot_agen_transaksi
           (tenant_id, agen_id, alokasi_id, jenis, piutang, kas, keterangan, dibuat_oleh)
         VALUES ($1, $2, $3, 'PENJUALAN', $4, 0, $5, 'Sistem (Otomatis)')`,
        [
          tenantId,
          row.agen_id,
          row.id,
          piutang,
          'Terjual otomatis: voucher aktif digunakan pelanggan',
        ]
      );
    });
  } catch (err) {
    console.error('[Hotspot Agen Auto-Sold]:', err.message);
  }
}

// =========================================================================
// 2. SINKRONISASI COUNTDOWN VOUCHER (ANTI-BUG FORMAT TANGGAL ROS 7)
// =========================================================================
async function syncHotspotCountdown(tenantId = 1) {
  try {
    const routerCfg = await getRouterUtama(tenantId);

    // Cek sesi aktif di /ip/hotspot/active MikroTik
    const activeRes = await mt.panggilRestMikrotik('GET', '/ip/hotspot/active', null, routerCfg);
    if (activeRes.ok && Array.isArray(activeRes.data)) {
      for (const s of activeRes.data) {
        const uname = s.user;
        if (!uname) continue;

        const vRes = await db.query(
          "SELECT id, status, durasi_menit FROM hotspot_vouchers WHERE tenant_id = $1 AND username = $2 AND status = 'READY' LIMIT 1",
          [tenantId, uname]
        );

        if (vRes.rows.length > 0) {
          const v = vRes.rows[0];
          await db.query(
            `UPDATE hotspot_vouchers
             SET status = 'AKTIF',
                 first_login_at = NOW(),
                 expired_at = NOW() + ($1 || ' minutes')::INTERVAL,
                 mac_address = $2,
                 ip_address = $3,
                 updated_at = NOW()
             WHERE id = $4 AND status = 'READY'`,
            [String(v.durasi_menit), s['mac-address'] || null, s.address || null, v.id]
          );
          // Jika voucher berasal dari agen, catat penjualan otomatis
          await tandaiTerjualAgenOtomatis(tenantId, v.id);
        }
      }
    }

    // Cari voucher yang sudah habis masa countdown-nya
    const expRes = await db.query(
      "SELECT id, username FROM hotspot_vouchers WHERE tenant_id = $1 AND status = 'AKTIF' AND expired_at <= NOW()",
      [tenantId]
    );

    for (const exp of expRes.rows) {
      // Putuskan sesi aktif & hapus user voucher dari MikroTik
      const actUser = await mt.panggilRestMikrotik(
        'GET',
        `/ip/hotspot/active?user=${encodeURIComponent(exp.username)}`,
        null,
        routerCfg
      );
      if (actUser.ok && Array.isArray(actUser.data)) {
        for (const a of actUser.data) {
          await mt.panggilRestMikrotik('DELETE', `/ip/hotspot/active/${encodeURIComponent(a['.id'])}`, null, routerCfg);
        }
      }

      const usrFind = await mt.panggilRestMikrotik(
        'GET',
        `/ip/hotspot/user?name=${encodeURIComponent(exp.username)}`,
        null,
        routerCfg
      );
      if (usrFind.ok && Array.isArray(usrFind.data)) {
        for (const u of usrFind.data) {
          await mt.panggilRestMikrotik('DELETE', `/ip/hotspot/user/${encodeURIComponent(u['.id'])}`, null, routerCfg);
        }
      }

      await db.query("UPDATE hotspot_vouchers SET status = 'EXPIRED', updated_at = NOW() WHERE id = $1", [exp.id]);
    }
  } catch (err) {
    console.error('[Hotspot Countdown Sync]:', err.message);
  }
}

// =========================================================================
// 3. ENDPOINT PROFIL PAKET VOUCHER
// =========================================================================
router.get('/profiles', requireAuth, requirePermission('sec-hotspot'), async (req, res) => {
  try {
    const result = await db.query(
      'SELECT * FROM hotspot_profiles WHERE tenant_id = $1 ORDER BY harga_jual ASC, id ASC',
      [req.user.tenant_id]
    );
    res.json({ ok: true, data: result.rows });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.post('/profiles', requireAuth, requirePermission('sec-hotspot'), async (req, res) => {
  try {
    const {
      nama_profil,
      nama_tampil,
      durasi_menit,
      rate_limit,
      shared_users,
      harga_jual,
      komisi_mitra,
      anti_tethering,
    } = req.body;

    if (!nama_profil || !nama_tampil) {
      return res.status(400).json({ ok: false, error: 'Nama profil & nama paket wajib diisi.' });
    }

    const cleanProfile = String(nama_profil).trim().replace(/\s+/g, '-');
    const rate = String(rate_limit || '2M/3M').trim();
    const sharedDiminta = Math.max(1, parseInt(shared_users, 10) || 1);
    const durasi = Math.max(1, parseInt(durasi_menit, 10) || 60);
    const proteksiAktif = anti_tethering !== false;
    const sharedEfektif = hitungSharedUsersEfektif({
      shared_users: sharedDiminta,
      anti_tethering: proteksiAktif,
    });
    const routerCfg = await getRouterUtama(req.user.tenant_id);

    // Push profil ke /ip/hotspot/user/profile via REST API
    const findProf = await mt.panggilRestMikrotik(
      'GET',
      `/ip/hotspot/user/profile?name=${encodeURIComponent(cleanProfile)}`,
      null,
      routerCfg
    );

    const payload = {
      name: cleanProfile,
      'rate-limit': rate,
      'shared-users': String(sharedEfektif),
      'mac-cookie-timeout': `${durasi}m`,
      'keepalive-timeout': '00:02:00',
    };

    let syncRes;
    if (findProf.ok && Array.isArray(findProf.data) && findProf.data.length > 0) {
      syncRes = await mt.panggilRestMikrotik(
        'PATCH',
        `/ip/hotspot/user/profile/${encodeURIComponent(findProf.data[0]['.id'])}`,
        payload,
        routerCfg
      );
    } else {
      syncRes = await mt.panggilRestMikrotik('PUT', '/ip/hotspot/user/profile', payload, routerCfg);
    }

    const insert = await db.query(
      `INSERT INTO hotspot_profiles
       (tenant_id, nama_profil, nama_tampil, durasi_menit, rate_limit, shared_users, harga_jual, komisi_mitra, anti_tethering, mikrotik_synced)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING *`,
      [
        req.user.tenant_id,
        cleanProfile,
        nama_tampil.trim(),
        durasi,
        rate,
        sharedDiminta,
        Number(harga_jual) || 0,
        Number(komisi_mitra) || 0,
        proteksiAktif,
        Boolean(syncRes && syncRes.ok && !syncRes.simulated),
      ]
    );

    res.json({
      ok: true,
      data: insert.rows[0],
      mikrotik: syncRes,
      antiTethering: {
        aktif: proteksiAktif,
        sharedUsersRouter: sharedEfektif,
        keterangan: proteksiAktif
          ? 'Anti-tethering aktif: shared-users dipaksa 1 di router.'
          : `Anti-tethering nonaktif: shared-users mengikuti ${sharedEfektif} perangkat.`,
      },
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.delete('/profiles/:id', requireAuth, requirePermission('sec-hotspot'), async (req, res) => {
  try {
    const existing = await db.query('SELECT * FROM hotspot_profiles WHERE id = $1 AND tenant_id = $2', [
      req.params.id,
      req.user.tenant_id,
    ]);
    if (existing.rows.length === 0) return res.status(404).json({ ok: false, error: 'Profil tidak ditemukan.' });

    const routerCfg = await getRouterUtama(req.user.tenant_id);
    const findProf = await mt.panggilRestMikrotik(
      'GET',
      `/ip/hotspot/user/profile?name=${encodeURIComponent(existing.rows[0].nama_profil)}`,
      null,
      routerCfg
    );
    if (findProf.ok && Array.isArray(findProf.data) && findProf.data.length > 0) {
      await mt.panggilRestMikrotik(
        'DELETE',
        `/ip/hotspot/user/profile/${encodeURIComponent(findProf.data[0]['.id'])}`,
        null,
        routerCfg
      );
    }

    await db.query('DELETE FROM hotspot_profiles WHERE id = $1 AND tenant_id = $2', [
      req.params.id,
      req.user.tenant_id,
    ]);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// =========================================================================
// 4. ENDPOINT GENERATOR & DAFTAR VOUCHER
// =========================================================================
router.get('/vouchers', requireAuth, requirePermission('sec-hotspot'), async (req, res) => {
  try {
    await syncHotspotCountdown(req.user.tenant_id);

    const rowsRes = await db.query(
      `SELECT v.*, p.nama_tampil, p.rate_limit
       FROM hotspot_vouchers v
       LEFT JOIN hotspot_profiles p ON v.profile_id = p.id
       WHERE v.tenant_id = $1
       ORDER BY v.id DESC LIMIT 2000`,
      [req.user.tenant_id]
    );

    const statRes = await db.query(
      `SELECT
        COUNT(*) FILTER (WHERE status = 'READY')::int AS total_ready,
        COUNT(*) FILTER (WHERE status = 'AKTIF')::int AS total_aktif,
        COUNT(*) FILTER (WHERE status = 'EXPIRED')::int AS total_expired,
        COALESCE(SUM(CASE WHEN status IN ('AKTIF','EXPIRED') THEN (harga_jual - komisi_mitra) ELSE 0 END), 0) AS estimasi_omzet
       FROM hotspot_vouchers
       WHERE tenant_id = $1`,
      [req.user.tenant_id]
    );

    res.json({ ok: true, data: rowsRes.rows, summary: statRes.rows[0] || {} });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.post('/vouchers/generate', requireAuth, requirePermission('sec-hotspot'), jagaGanda('voucher'), async (req, res) => {
  try {
    const {
      profile_id,
      jumlah,
      panjang_kode,
      prefix,
      jenis_karakter,
      mode_login,
      mitra_agen,
      agen_id,
      skema,
      catat_kas_langsung,
    } = req.body;

    const qty = Math.min(500, Math.max(1, parseInt(jumlah, 10) || 10));
    const len = Math.min(12, Math.max(4, parseInt(panjang_kode, 10) || 6));
    const pref = String(prefix || '').trim().toUpperCase();

    const profRes = await db.query('SELECT * FROM hotspot_profiles WHERE id = $1 AND tenant_id = $2', [
      profile_id,
      req.user.tenant_id,
    ]);
    if (profRes.rows.length === 0) {
      return res.status(400).json({ ok: false, error: 'Pilih profil paket voucher terlebih dahulu.' });
    }
    const prof = profRes.rows[0];
    const routerCfg = await getRouterUtama(req.user.tenant_id);

    // Distribusi ke agen terdaftar (opsional). Jika dipilih:
    // voucher otomatis dialokasikan sebagai KONSINYASI ke agen tersebut.
    let agenRow = null;
    if (agen_id !== undefined && agen_id !== null && String(agen_id).trim() !== '') {
      const idAgen = Number(agen_id);
      if (!Number.isSafeInteger(idAgen) || idAgen < 1) {
        return res.status(400).json({ ok: false, error: 'Agen tidak valid.' });
      }
      const agenRes = await db.query('SELECT * FROM hotspot_agen WHERE tenant_id = $1 AND id = $2', [req.user.tenant_id, idAgen]);
      if (agenRes.rows.length === 0) {
        return res.status(400).json({ ok: false, error: 'Agen tidak ditemukan.' });
      }
      agenRow = agenRes.rows[0];
    }
    const agen = agenRow ? agenRow.nama : String(mitra_agen || 'Eceran / Langsung').trim();
    const jenisAgen = String(skema || 'KONSINYASI').toUpperCase() === 'BELI_PUTUS' ? 'BELI_PUTUS' : 'KONSINYASI';
    if (agenRow && Number(prof.harga_jual) < 1000) {
      return res.status(400).json({ ok: false, error: 'Harga voucher minimal Rp1000 untuk distribusi agen.' });
    }

    const dateTag = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const batchKode = `BTH-${dateTag}-${genRandomCode(3, 'NUM')}`;

    const generated = [];
    const usedSet = new Set();

    while (generated.length < qty) {
      const uname = pref + genRandomCode(len, jenis_karakter || 'ALNUM_UP');
      if (usedSet.has(uname)) continue;
      usedSet.add(uname);
      const pass = mode_login === 'DIFF' ? genRandomCode(len, 'NUM') : uname;
      generated.push({ username: uname, password: pass });
    }

    // Simpan voucher + alokasi konsinyasi agen dalam satu transaksi DB.
    await db.withTransaction(async (client) => {
      for (const item of generated) {
        const ins = await client.query(
          `INSERT INTO hotspot_vouchers
           (tenant_id, batch_kode, username, password, profile_id, nama_profil, durasi_menit, harga_jual, komisi_mitra, mitra_agen, status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'READY') RETURNING id`,
          [
            req.user.tenant_id,
            batchKode,
            item.username,
            item.password,
            prof.id,
            prof.nama_profil,
            prof.durasi_menit,
            prof.harga_jual,
            prof.komisi_mitra,
            agen,
          ]
        );

        if (agenRow) {
          const vId = ins.rows[0].id;
          const alok = await client.query(
            `INSERT INTO hotspot_agen_voucher (tenant_id, agen_id, voucher_id, jenis, harga)
             VALUES ($1, $2, $3, $4, $5) RETURNING id`,
            [req.user.tenant_id, agenRow.id, vId, jenisAgen, prof.harga_jual]
          );
          const net = Math.max(0, Number(prof.harga_jual) - 1000);
          const kas = jenisAgen === 'BELI_PUTUS' ? net : 0;
          const trx = await client.query(
            `INSERT INTO hotspot_agen_transaksi
               (tenant_id, agen_id, alokasi_id, jenis, piutang, kas, keterangan, dibuat_oleh)
             VALUES ($1, $2, $3, 'ALOKASI', 0, $4, $5, $6) RETURNING id`,
            [
              req.user.tenant_id,
              agenRow.id,
              alok.rows[0].id,
              kas,
              `Alokasi otomatis dari generate batch ${batchKode} (${prof.nama_profil})`,
              String(req.user.nama || 'Admin').slice(0, 100),
            ]
          );

          // Beli putus: uang diterima saat pengambilan voucher -> catat kas hotspot.
          if (jenisAgen === 'BELI_PUTUS' && net > 0) {
            await client.query(
              `INSERT INTO hotspot_cashflow
                 (tenant_id, kode_trx, tanggal, jenis, kategori, nominal, metode_bayar, mitra_agen, batch_referensi, keterangan, pic_admin)
               VALUES ($1, $2, CURRENT_DATE, 'MASUK', 'Penjualan Voucher Agen (Beli Putus)', $3, 'Tunai / Kas', $4, $5, $6, $7)`,
              [
                req.user.tenant_id,
                `AGEN-${trx.rows[0].id}`,
                net,
                String(agenRow.nama || '-').slice(0, 100),
                batchKode,
                `Pembelian putus voucher ${item.username} oleh agen ${agenRow.nama} (Rp${prof.harga_jual} - komisi Rp1000)`,
                String(req.user.nama || 'Admin').slice(0, 80),
              ]
            );
          }
        }
      }
    });

    // Sinkronkan voucher ke MikroTik setelah transaksi DB berhasil.
    // Jika gagal, masukkan ke antrean retry agar voucher tetap tersinkron.
    for (const item of generated) {
      const payloadVoucher = {
        username: item.username,
        password: item.password,
        profile: prof.nama_profil,
        comment: `${batchKode} | ${agen}`,
      };
      let putRes;
      try {
        putRes = await mt.panggilRestMikrotik('PUT', '/ip/hotspot/user', payloadVoucher, routerCfg);
      } catch (putErr) {
        putRes = { ok: false, error: putErr.message };
      }
      if (!putRes || !putRes.ok) {
        await mtSync.catatPendingSync({
          tenantId: req.user.tenant_id,
          jenis: 'HOTSPOT_VOUCHER',
          refId: item.voucher_id || null,
          aksi: 'PUT_VOUCHER',
          payload: payloadVoucher,
          error: (putRes && (putRes.error || putRes.message)) || 'Gagal membuat user hotspot.',
        });
      }
    }

    // Catat setoran lunas langsung hanya untuk penjualan eceran/admin (bukan agen)
    if (catat_kas_langsung && !agenRow) {
      const bersihPerLembar = Math.max(0, Number(prof.harga_jual) - Number(prof.komisi_mitra));
      const totalSetor = bersihPerLembar * qty;
      const kodeTrx = `HS-IN-${Date.now().toString().slice(-6)}`;
      await db.query(
        `INSERT INTO hotspot_cashflow
         (tenant_id, kode_trx, tanggal, jenis, kategori, nominal, metode_bayar, mitra_agen, batch_referensi, keterangan, pic_admin)
         VALUES ($1, $2, CURRENT_DATE, 'MASUK', 'Setoran Penjualan Voucher', $3, 'Tunai / Kas', $4, $5, $6, $7)`,
        [
          req.user.tenant_id,
          kodeTrx,
          totalSetor,
          agen,
          batchKode,
          `Setoran lunas batch ${batchKode} (${qty} lbr ${prof.nama_tampil})`,
          req.user.nama || 'Admin',
        ]
      );
    }

    res.json({
      ok: true,
      batch_kode: batchKode,
      count: generated.length,
      agen: agenRow ? agenRow.nama : null,
      mode: agenRow ? jenisAgen : 'LANGSUNG',
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.delete('/vouchers/:id', requireAuth, requirePermission('sec-hotspot'), async (req, res) => {
  try {
    const related = await db.query('SELECT 1 FROM hotspot_agen_voucher WHERE voucher_id = $1 LIMIT 1', [req.params.id]);
    if (related.rowCount) {
      return res.status(409).json({ ok: false, error: 'Voucher memiliki riwayat agen dan tidak dapat dihapus.' });
    }

    const vRes = await db.query('SELECT * FROM hotspot_vouchers WHERE id = $1 AND tenant_id = $2', [
      req.params.id,
      req.user.tenant_id,
    ]);
    if (vRes.rows.length === 0) return res.status(404).json({ ok: false, error: 'Voucher tidak ditemukan.' });

    const routerCfg = await getRouterUtama(req.user.tenant_id);
    const findU = await mt.panggilRestMikrotik(
      'GET',
      `/ip/hotspot/user?name=${encodeURIComponent(vRes.rows[0].username)}`,
      null,
      routerCfg
    );
    if (findU.ok && Array.isArray(findU.data)) {
      for (const u of findU.data) {
        await mt.panggilRestMikrotik('DELETE', `/ip/hotspot/user/${encodeURIComponent(u['.id'])}`, null, routerCfg);
      }
    }

    await db.query('DELETE FROM hotspot_vouchers WHERE id = $1 AND tenant_id = $2', [
      req.params.id,
      req.user.tenant_id,
    ]);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.delete('/vouchers/batch/:batchKode', requireAuth, requirePermission('sec-hotspot'), async (req, res) => {
  try {
    const related = await db.query(`SELECT 1 FROM hotspot_agen_voucher av
      JOIN hotspot_vouchers v ON v.id = av.voucher_id WHERE v.batch_kode = $1 AND v.tenant_id = $2 LIMIT 1`, [req.params.batchKode, req.user.tenant_id]);
    if (related.rowCount) {
      return res.status(409).json({ ok: false, error: 'Batch memiliki riwayat agen dan tidak dapat dihapus.' });
    }
    const vRes = await db.query('SELECT username FROM hotspot_vouchers WHERE batch_kode = $1 AND tenant_id = $2', [
      req.params.batchKode,
      req.user.tenant_id,
    ]);
    const routerCfg = await getRouterUtama(req.user.tenant_id);
    for (const r of vRes.rows) {
      const findU = await mt.panggilRestMikrotik(
        'GET',
        `/ip/hotspot/user?name=${encodeURIComponent(r.username)}`,
        null,
        routerCfg
      );
      if (findU.ok && Array.isArray(findU.data)) {
        for (const u of findU.data) {
          await mt.panggilRestMikrotik('DELETE', `/ip/hotspot/user/${encodeURIComponent(u['.id'])}`, null, routerCfg);
        }
      }
    }
    await db.query('DELETE FROM hotspot_vouchers WHERE batch_kode = $1 AND tenant_id = $2', [
      req.params.batchKode,
      req.user.tenant_id,
    ]);
    res.json({ ok: true, deleted: vRes.rows.length });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// =========================================================================
// 5. ENDPOINT KEUANGAN KHUSUS HOTSPOT (TERPISAH DARI KAS BILLING)
// =========================================================================
router.get('/cashflow', requireAuth, requirePermission('sec-hotspot'), async (req, res) => {
  try {
    const { bulan } = req.query;
    const params = [req.user.tenant_id];
    let sql = 'SELECT * FROM hotspot_cashflow WHERE tenant_id = $1';
    if (bulan) {
      sql += " AND TO_CHAR(tanggal, 'YYYY-MM') = $2";
      params.push(bulan);
    }
    sql += ' ORDER BY tanggal DESC, id DESC';

    const result = await db.query(sql, params);
    let total_masuk = 0;
    let total_keluar = 0;
    result.rows.forEach((r) => {
      if (r.jenis === 'MASUK') total_masuk += Number(r.nominal) || 0;
      else total_keluar += Number(r.nominal) || 0;
    });

    res.json({
      ok: true,
      data: result.rows,
      summary: { total_masuk, total_keluar, saldo_bersih: total_masuk - total_keluar },
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.post('/cashflow', requireAuth, requirePermission('sec-hotspot'), jagaGanda('kas-hotspot'), async (req, res) => {
  try {
    const { tanggal, jenis, kategori, nominal, metode_bayar, mitra_agen, batch_referensi, keterangan, pic_admin } = req.body;
    const kodeTrx = `HS-${jenis === 'MASUK' ? 'IN' : 'OUT'}-${Date.now().toString().slice(-6)}`;
    await db.query(
      `INSERT INTO hotspot_cashflow
       (tenant_id, kode_trx, tanggal, jenis, kategori, nominal, metode_bayar, mitra_agen, batch_referensi, keterangan, pic_admin)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        req.user.tenant_id,
        kodeTrx,
        tanggal,
        jenis,
        kategori,
        Number(nominal) || 0,
        metode_bayar || 'Tunai / Kas',
        mitra_agen || '-',
        batch_referensi || '-',
        keterangan,
        pic_admin || req.user.nama || 'Admin',
      ]
    );
    res.json({ ok: true, kode_trx: kodeTrx });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.delete('/cashflow/:id', requireAuth, requirePermission('sec-hotspot'), async (req, res) => {
  try {
    await db.query('DELETE FROM hotspot_cashflow WHERE id = $1 AND tenant_id = $2', [
      req.params.id,
      req.user.tenant_id,
    ]);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// =========================================================================
// 6. ENDPOINT PENGATURAN RADIUS, ANTI-TETHERING & TEMA PORTAL
// =========================================================================
router.get('/settings', requireAuth, requirePermission('sec-hotspot'), async (req, res) => {
  try {
    await db.query('INSERT INTO hotspot_settings (tenant_id) VALUES ($1) ON CONFLICT (tenant_id) DO NOTHING', [
      req.user.tenant_id,
    ]);
    const result = await db.query('SELECT * FROM hotspot_settings WHERE tenant_id = $1', [req.user.tenant_id]);
    res.json({ ok: true, data: result.rows[0] || {} });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.put('/settings', requireAuth, requirePermission('sec-hotspot'), async (req, res) => {
  try {
    const s = req.body;
    const proteksiGlobalAktif = Boolean(s.anti_tethering_ttl);
    const interfaceHotspot = s.hotspot_interface || 'bridge-hotspot';

    await db.query(
      `INSERT INTO hotspot_settings (
        tenant_id, auth_mode, radius_server_ip, radius_secret, radius_auth_port, radius_acct_port,
        hotspot_interface, hotspot_dns_name, anti_tethering_ttl, portal_brand_name, portal_tagline,
        portal_wa_admin, portal_running_text, portal_theme_preset, portal_primary_color, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,NOW())
      ON CONFLICT (tenant_id) DO UPDATE SET
        auth_mode = EXCLUDED.auth_mode,
        radius_server_ip = EXCLUDED.radius_server_ip,
        radius_secret = EXCLUDED.radius_secret,
        radius_auth_port = EXCLUDED.radius_auth_port,
        radius_acct_port = EXCLUDED.radius_acct_port,
        hotspot_interface = EXCLUDED.hotspot_interface,
        hotspot_dns_name = EXCLUDED.hotspot_dns_name,
        anti_tethering_ttl = EXCLUDED.anti_tethering_ttl,
        portal_brand_name = EXCLUDED.portal_brand_name,
        portal_tagline = EXCLUDED.portal_tagline,
        portal_wa_admin = EXCLUDED.portal_wa_admin,
        portal_running_text = EXCLUDED.portal_running_text,
        portal_theme_preset = EXCLUDED.portal_theme_preset,
        portal_primary_color = EXCLUDED.portal_primary_color,
        updated_at = NOW()`,
      [
        req.user.tenant_id,
        s.auth_mode || 'API',
        s.radius_server_ip || '',
        s.radius_secret || '',
        Number(s.radius_auth_port) || 1812,
        Number(s.radius_acct_port) || 1813,
        interfaceHotspot,
        s.hotspot_dns_name || 'pandawa.net',
        proteksiGlobalAktif,
        s.portal_brand_name || 'PANDAWA HOTSPOT',
        s.portal_tagline || '',
        s.portal_wa_admin || '',
        s.portal_running_text || '',
        s.portal_theme_preset || 'dark-neon',
        s.portal_primary_color || '#2563eb',
      ]
    );

    const routerCfg = await getRouterUtama(req.user.tenant_id);

    // Terapkan atau hapus aturan Anti-Tethering sesuai status terbaru.
    // Saat dinonaktifkan, aturan mangle lama ikut dibersihkan dari router.
    let hasilMangle = { ok: true, aksi: 'tidak-berubah' };
    if (routerCfg) {
      hasilMangle = await sinkronAturanAntiTetheringGlobal(routerCfg, proteksiGlobalAktif, interfaceHotspot);
    }

    const pesanMangle = hasilMangle.simulasi
      ? ' Mode uji coba aktif (MT_WRITE_ENABLED=false): aturan router hanya disimulasikan, tidak diubah.'
      : hasilMangle.aksi === 'dipasang'
      ? ' Aturan anti-tethering dipasang di router.'
      : hasilMangle.aksi === 'dihapus'
      ? ` Aturan anti-tethering dihapus dari router (${hasilMangle.jumlah || 0} aturan).`
      : hasilMangle.aksi === 'sudah-ada'
      ? ' Aturan anti-tethering sudah terpasang di router.'
      : hasilMangle.ok
      ? ''
      : ` Catatan: ${hasilMangle.error}`;

    res.json({
      ok: true,
      message: `Pengaturan Hotspot & Portal berhasil disimpan.${pesanMangle}`,
      antiTethering: {
        globalAktif: proteksiGlobalAktif,
        interface: interfaceHotspot,
        ...hasilMangle,
      },
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

// ================= KONTROL LIVE ROUTER HOTSPOT =================
// Kick user aktif, IP binding (bypass/block/regular), dan hapus host.
// Semua operasi tenant-scoped memakai router utama milik tenant.

router.get('/router-active', requireAuth, requirePermission('sec-hotspot'), async (req, res) => {
  try {
    const routerCfg = await getRouterUtama(req.user.tenant_id);
    if (!routerCfg) return res.status(404).json({ ok: false, error: 'Router utama belum dikonfigurasi.' });
    const r = await mt.panggilRestMikrotik('GET', '/ip/hotspot/active', null, routerCfg);
    if (!r.ok) return res.status(502).json({ ok: false, error: r.error });
    const data = (Array.isArray(r.data) ? r.data : []).map((x) => ({
      id: x['.id'],
      user: x.user || '',
      address: x.address || '',
      mac_address: x['mac-address'] || '',
      uptime: x.uptime || '',
      server: x.server || '',
      bytes_in: x['bytes-in'] || '0',
      bytes_out: x['bytes-out'] || '0',
    }));
    res.json({ ok: true, data });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.post('/router-active/:id/kick', requireAuth, requirePermission('sec-hotspot'), async (req, res) => {
  try {
    const routerCfg = await getRouterUtama(req.user.tenant_id);
    if (!routerCfg) return res.status(404).json({ ok: false, error: 'Router utama belum dikonfigurasi.' });
    const id = String(req.params.id || '');
    const r = await mt.panggilRestMikrotik('DELETE', `/ip/hotspot/active/${encodeURIComponent(id)}`, null, routerCfg);
    if (!r.ok) return res.status(502).json({ ok: false, error: r.error });
    res.json({ ok: true, message: r.simulated ? r.message || 'Mode uji coba: kick disimulasikan.' : 'Sesi hotspot berhasil diputus.' });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.get('/router-ip-binding', requireAuth, requirePermission('sec-hotspot'), async (req, res) => {
  try {
    const routerCfg = await getRouterUtama(req.user.tenant_id);
    if (!routerCfg) return res.status(404).json({ ok: false, error: 'Router utama belum dikonfigurasi.' });
    const r = await mt.panggilRestMikrotik('GET', '/ip/hotspot/ip-binding', null, routerCfg);
    if (!r.ok) return res.status(502).json({ ok: false, error: r.error });
    const data = (Array.isArray(r.data) ? r.data : []).map((x) => ({
      id: x['.id'],
      name: x.name || '',
      address: x.address || '',
      mac_address: x['mac-address'] || '',
      server: x.server || '',
      type: x.type || 'regular',
      comment: x.comment || '',
    }));
    res.json({ ok: true, data });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.post('/router-ip-binding', requireAuth, requirePermission('sec-hotspot'), async (req, res) => {
  try {
    const routerCfg = await getRouterUtama(req.user.tenant_id);
    if (!routerCfg) return res.status(404).json({ ok: false, error: 'Router utama belum dikonfigurasi.' });

    const address = String(req.body.address || '').trim();
    const mac = String(req.body.mac_address || req.body.mac || '').trim().toUpperCase();
    const server = String(req.body.server || '').trim();
    const type = String(req.body.type || 'regular').toLowerCase();
    const comment = String(req.body.comment || '').trim();
    if (!address && !mac) {
      return res.status(400).json({ ok: false, error: 'Isi minimal alamat IP atau MAC address.' });
    }
    if (!['regular', 'bypassed', 'blocked'].includes(type)) {
      return res.status(400).json({ ok: false, error: 'Tipe binding harus regular, bypassed, atau blocked.' });
    }

    const payload = { type, comment };
    if (address) payload.address = address;
    if (mac) payload['mac-address'] = mac;
    if (server) payload.server = server;

    const r = await mt.panggilRestMikrotik('PUT', '/ip/hotspot/ip-binding', payload, routerCfg);
    if (!r.ok) return res.status(502).json({ ok: false, error: r.error });
    res.json({
      ok: true,
      message: r.simulated ? r.message || 'Mode uji coba: IP binding disimulasikan.' : 'IP binding berhasil ditambahkan.',
      data: r.data,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.delete('/router-ip-binding/:id', requireAuth, requirePermission('sec-hotspot'), async (req, res) => {
  try {
    const routerCfg = await getRouterUtama(req.user.tenant_id);
    if (!routerCfg) return res.status(404).json({ ok: false, error: 'Router utama belum dikonfigurasi.' });
    const r = await mt.panggilRestMikrotik(
      'DELETE',
      `/ip/hotspot/ip-binding/${encodeURIComponent(String(req.params.id))}`,
      null,
      routerCfg
    );
    if (!r.ok) return res.status(502).json({ ok: false, error: r.error });
    res.json({ ok: true, message: r.simulated ? r.message || 'Mode uji coba: hapus binding disimulasikan.' : 'IP binding dihapus.' });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.get('/router-hosts', requireAuth, requirePermission('sec-hotspot'), async (req, res) => {
  try {
    const routerCfg = await getRouterUtama(req.user.tenant_id);
    if (!routerCfg) return res.status(404).json({ ok: false, error: 'Router utama belum dikonfigurasi.' });
    const r = await mt.panggilRestMikrotik('GET', '/ip/hotspot/host', null, routerCfg);
    if (!r.ok) return res.status(502).json({ ok: false, error: r.error });
    const data = (Array.isArray(r.data) ? r.data : []).map((x) => ({
      id: x['.id'],
      mac_address: x['mac-address'] || '',
      address: x.address || '',
      server: x.server || '',
      authorized: String(x.authorized || 'false') === 'true',
      uptime: x.uptime || '',
      comment: x.comment || '',
    }));
    res.json({ ok: true, data });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

router.delete('/router-hosts/:id', requireAuth, requirePermission('sec-hotspot'), async (req, res) => {
  try {
    const routerCfg = await getRouterUtama(req.user.tenant_id);
    if (!routerCfg) return res.status(404).json({ ok: false, error: 'Router utama belum dikonfigurasi.' });
    const r = await mt.panggilRestMikrotik(
      'DELETE',
      `/ip/hotspot/host/${encodeURIComponent(String(req.params.id))}`,
      null,
      routerCfg
    );
    if (!r.ok) return res.status(502).json({ ok: false, error: r.error });
    res.json({ ok: true, message: r.simulated ? r.message || 'Mode uji coba: hapus host disimulasikan.' : 'Host hotspot dihapus.' });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

module.exports = { router, ensureHotspotTables, syncHotspotCountdown, tandaiTerjualAgenOtomatis };