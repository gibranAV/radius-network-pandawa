const express = require('express');
const db = require('../config/db');
const { requireAuth } = require('../middlewares/auth');
const { requirePermission } = require('../middlewares/permission');
const { pesanAman } = require('../middlewares/pesanError');

const router = express.Router();
router.use(requireAuth, requirePermission('sec-hotspot'));

async function ensureAgenTables() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS hotspot_agen (
      id SERIAL PRIMARY KEY, tenant_id INT NOT NULL, nama VARCHAR(100) NOT NULL,
      kontak VARCHAR(100) NOT NULL DEFAULT '', created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, id)
    );
    CREATE TABLE IF NOT EXISTS hotspot_agen_voucher (
      id SERIAL PRIMARY KEY, tenant_id INT NOT NULL, agen_id INT NOT NULL,
      voucher_id INT NOT NULL REFERENCES hotspot_vouchers(id) ON DELETE RESTRICT,
      jenis VARCHAR(20) NOT NULL CHECK (jenis IN ('KONSINYASI','BELI_PUTUS')),
      harga NUMERIC(12,2) NOT NULL CHECK (harga >= 1000),
      terjual_at TIMESTAMP, retur_at TIMESTAMP, created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      FOREIGN KEY (tenant_id, agen_id) REFERENCES hotspot_agen(tenant_id, id)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_agen_voucher_aktif ON hotspot_agen_voucher(voucher_id) WHERE retur_at IS NULL;
    CREATE TABLE IF NOT EXISTS hotspot_agen_transaksi (
      id SERIAL PRIMARY KEY, tenant_id INT NOT NULL, agen_id INT NOT NULL,
      alokasi_id INT REFERENCES hotspot_agen_voucher(id) ON DELETE RESTRICT,
      jenis VARCHAR(20) NOT NULL CHECK (jenis IN ('ALOKASI','PENJUALAN','SETORAN','RETUR')),
      piutang NUMERIC(12,2) NOT NULL DEFAULT 0, kas NUMERIC(12,2) NOT NULL DEFAULT 0,
      keterangan TEXT NOT NULL DEFAULT '', dibuat_oleh VARCHAR(100) NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      FOREIGN KEY (tenant_id, agen_id) REFERENCES hotspot_agen(tenant_id, id)
    );
  `);
}

function invalid(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}
function id(value) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1 || n > 2147483647) throw invalid('ID tidak valid.');
  return n;
}
function text(value, max, required = false) {
  if (value != null && typeof value !== 'string') throw invalid('Teks tidak valid.');
  const result = (value || '').trim();
  if (result.length > max || (required && !result)) throw invalid('Teks tidak valid.');
  return result;
}
function amount(value) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1 || n > 9999999999) throw invalid('Nominal harus berupa rupiah bulat positif.');
  return n;
}
function handler(fn) {
  return async (req, res) => {
    try { res.json({ ok: true, data: await fn(req) }); }
    catch (err) { res.status(err.status || 500).json({ ok: false, error: err.status ? err.message : pesanAman(err) }); }
  };
}
function dateFilter(value) {
  if (!value) return null;
  const s = String(value);
  const d = new Date(s + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) throw invalid('Tanggal tidak valid.');
  return s;
}
async function lockAgent(client, tenant, agent) {
  const result = await client.query('SELECT * FROM hotspot_agen WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [tenant, agent]);
  if (!result.rowCount) throw invalid('Agen tidak ditemukan.');
  return result.rows[0];
}
async function record(client, req, agent, allocation, kind, debt, cash, note = '') {
  const r = await client.query(`INSERT INTO hotspot_agen_transaksi
    (tenant_id, agen_id, alokasi_id, jenis, piutang, kas, keterangan, dibuat_oleh)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [req.user.tenant_id, agent, allocation, kind, debt, cash, note, String(req.user.nama || 'Admin').slice(0, 100)]);
  return r.rows[0];
}

// Sambungkan arus kas agen ke kas hotspot (hotspot_cashflow) dalam transaksi DB yang sama.
// Dipanggil HANYA pada saat uang benar-benar masuk/keluar:
// - Setoran agen (konsinyasi maupun pelunasan) -> MASUK, dicatat sekali.
// - Pembelian putus saat alokasi -> MASUK.
// - Retur beli putus -> KELUAR (pengembalian tunai).
// Penjualan konsinyasi tidak menghasilkan kas (hanya piutang).
async function catatKasHotspotAgen(client, req, trxId, agenNama, jenis, nominal, kategori, ket) {
  const n = Math.abs(Number(nominal || 0));
  if (n <= 0) return;
  const kode = `AGEN-${trxId}`;
  await client.query(
    `INSERT INTO hotspot_cashflow
       (tenant_id, kode_trx, tanggal, jenis, kategori, nominal, metode_bayar, mitra_agen, batch_referensi, keterangan, pic_admin)
     VALUES ($1, $2, CURRENT_DATE, $3, $4, $5, 'Tunai / Kas', $6, 'AGEN', $7, $8)`,
    [
      req.user.tenant_id,
      kode,
      jenis,
      kategori,
      n,
      String(agenNama || '-').slice(0, 100),
      String(ket || '').slice(0, 500),
      String(req.user.nama || 'Admin').slice(0, 80),
    ]
  );
}
router.get('/agen', handler(async req => (await db.query(`SELECT a.*,
  COALESCE(SUM(t.piutang),0) AS saldo_piutang, COALESCE(SUM(t.kas),0) AS kas_bersih
  FROM hotspot_agen a LEFT JOIN hotspot_agen_transaksi t ON t.tenant_id=a.tenant_id AND t.agen_id=a.id
  WHERE a.tenant_id=$1 GROUP BY a.id ORDER BY a.nama, a.id`, [req.user.tenant_id])).rows));
router.post('/agen', handler(async req => {
  const nama = text(req.body?.nama, 100, true);
  const kontak = text(req.body?.kontak, 100);
  return (await db.query('INSERT INTO hotspot_agen (tenant_id,nama,kontak) VALUES ($1,$2,$3) RETURNING *', [req.user.tenant_id, nama, kontak])).rows[0];
}));
router.get('/agen/laporan', handler(async req => {
  const from = dateFilter(req.query.dari), to = dateFilter(req.query.sampai);
  if (from && to && from > to) throw invalid('Rentang tanggal tidak valid.');
  const agent = req.query.agen_id ? id(req.query.agen_id) : null;
  const params = [req.user.tenant_id];
  let where = 't.tenant_id=$1';
  if (agent) { params.push(agent); where += ` AND t.agen_id=$${params.length}`; }
  if (from) { params.push(from); where += ` AND t.created_at >= $${params.length}::date`; }
  if (to) { params.push(to); where += ` AND t.created_at < ($${params.length}::date + INTERVAL '1 day')`; }
  const rows = (await db.query(`SELECT t.*, a.nama AS nama_agen, v.username AS kode_voucher, av.jenis AS jenis_alokasi, av.harga AS harga_voucher
    FROM hotspot_agen_transaksi t JOIN hotspot_agen a ON a.tenant_id=t.tenant_id AND a.id=t.agen_id
    LEFT JOIN hotspot_agen_voucher av ON av.id=t.alokasi_id
    LEFT JOIN hotspot_vouchers v ON v.id=av.voucher_id
    WHERE ${where} ORDER BY t.id DESC LIMIT 5000`, params)).rows;
  const summary = rows.reduce((s, r) => {
    s.piutang += Number(r.piutang);
    s.kas += Number(r.kas);
    if (r.jenis === 'PENJUALAN') s.voucher_terjual += 1;
    if (r.jenis === 'RETUR') s.voucher_retur += 1;
    return s;
  }, { piutang: 0, kas: 0, voucher_terjual: 0, voucher_retur: 0 });
  return { transaksi: rows, ringkasan: summary };
}));
router.get('/agen/:id', handler(async req => {
  const agent = id(req.params.id), tenant = req.user.tenant_id;
  const a = await db.query('SELECT * FROM hotspot_agen WHERE tenant_id=$1 AND id=$2', [tenant, agent]);
  if (!a.rowCount) throw invalid('Agen tidak ditemukan.');
  const vouchers = await db.query(`SELECT av.*, v.username, v.nama_profil, v.status AS status_hotspot
    FROM hotspot_agen_voucher av JOIN hotspot_vouchers v ON v.id=av.voucher_id
    WHERE av.tenant_id=$1 AND av.agen_id=$2 ORDER BY av.id DESC`, [tenant, agent]);
  const transactions = await db.query('SELECT * FROM hotspot_agen_transaksi WHERE tenant_id=$1 AND agen_id=$2 ORDER BY id DESC', [tenant, agent]);
  return { agen: a.rows[0], vouchers: vouchers.rows, transaksi: transactions.rows };
}));
router.get('/agen-voucher-tersedia', handler(async req => (await db.query(`SELECT v.id,v.username,v.nama_profil,v.harga_jual
  FROM hotspot_vouchers v WHERE v.tenant_id=$1 AND v.status='READY' AND NOT EXISTS
  (SELECT 1 FROM hotspot_agen_voucher av WHERE av.voucher_id=v.id AND av.retur_at IS NULL)
  ORDER BY v.id DESC LIMIT 2000`, [req.user.tenant_id])).rows));
router.post('/agen/:id/alokasi', handler(async req => {
  const agent = id(req.params.id), jenis = req.body?.jenis;
  if (!['KONSINYASI', 'BELI_PUTUS'].includes(jenis)) throw invalid('Jenis transaksi tidak valid.');

  // Dukung alokasi massal (voucher_ids) maupun lama (voucher_id tunggal)
  const rawIds = Array.isArray(req.body?.voucher_ids)
    ? req.body.voucher_ids
    : req.body?.voucher_id != null
    ? [req.body.voucher_id]
    : [];
  if (rawIds.length === 0) throw invalid('Pilih minimal satu voucher.');
  if (rawIds.length > 500) throw invalid('Maksimal 500 voucher per alokasi.');
  const voucherIds = [...new Set(rawIds.map(id))].sort((a, b) => a - b);

  return db.withTransaction(async client => {
    const agen = await lockAgent(client, req.user.tenant_id, agent);
    const allocations = [];

    for (const voucher of voucherIds) {
      const result = await client.query(`SELECT * FROM hotspot_vouchers WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [req.user.tenant_id, voucher]);
      const v = result.rows[0];
      if (!v || v.status !== 'READY') throw invalid(`Voucher #${voucher} tidak tersedia atau bukan READY.`);
      if (!Number.isSafeInteger(Number(v.harga_jual)) || Number(v.harga_jual) < 1000) throw invalid(`Harga voucher ${v.username || '#' + voucher} harus rupiah bulat dan minimal Rp1000.`);
      if ((await client.query('SELECT 1 FROM hotspot_agen_voucher WHERE voucher_id=$1 AND retur_at IS NULL', [voucher])).rowCount) throw invalid(`Voucher ${v.username || '#' + voucher} sudah dialokasikan.`);

      const allocation = (await client.query(`INSERT INTO hotspot_agen_voucher (tenant_id,agen_id,voucher_id,jenis,harga)
        VALUES ($1,$2,$3,$4,$5) RETURNING *`, [req.user.tenant_id, agent, voucher, jenis, v.harga_jual])).rows[0];
      const net = Number(v.harga_jual) - 1000;
      const trx = await record(client, req, agent, allocation.id, 'ALOKASI', 0, jenis === 'BELI_PUTUS' ? net : 0, 'Alokasi voucher ke agen');
      if (jenis === 'BELI_PUTUS') {
        await catatKasHotspotAgen(client, req, trx.id, agen.nama, 'MASUK', net,
          'Penjualan Voucher Agen (Beli Putus)',
          `Pembelian putus voucher ${v.username} oleh agen ${agen.nama} (Rp${v.harga_jual} - komisi Rp1000)`);
      }
      allocations.push(allocation);
    }

    // Tetap sediakan field id (voucher pertama) untuk kompatibilitas pemanggil lama
    return { id: allocations[0].id, jumlah: allocations.length, alokasi: allocations };
  });
}));
router.post('/agen/:id/penjualan', handler(async req => {
  const agent = id(req.params.id), allocation = id(req.body?.alokasi_id);
  return db.withTransaction(async client => {
    await lockAgent(client, req.user.tenant_id, agent);
    const r = await client.query('SELECT * FROM hotspot_agen_voucher WHERE tenant_id=$1 AND agen_id=$2 AND id=$3 FOR UPDATE', [req.user.tenant_id, agent, allocation]);
    const v = r.rows[0];
    if (!v || v.terjual_at || v.retur_at) throw invalid('Alokasi tidak tersedia untuk penjualan.');
    const hotspot = await client.query('SELECT status FROM hotspot_vouchers WHERE id=$1 FOR UPDATE', [v.voucher_id]);
    if (!hotspot.rowCount || hotspot.rows[0].status !== 'READY') throw invalid('Voucher tidak berstatus READY di Hotspot.');
    await client.query('UPDATE hotspot_agen_voucher SET terjual_at=NOW() WHERE id=$1', [allocation]);
    await record(client, req, agent, allocation, 'PENJUALAN', v.jenis === 'KONSINYASI' ? Number(v.harga) - 1000 : 0, 0);
    return { id: allocation };
  });
}));
router.post('/agen/:id/setoran', handler(async req => {
  const agent = id(req.params.id), nominal = amount(req.body?.nominal), note = text(req.body?.keterangan, 500);
  return db.withTransaction(async client => {
    const agen = await lockAgent(client, req.user.tenant_id, agent);
    const trx = await record(client, req, agent, null, 'SETORAN', -nominal, nominal, note);
    // Setoran adalah satu-satunya titik kas masuk untuk agen konsinyasi.
    // Jangan catat kas saat penjualan agar tidak dobel.
    await catatKasHotspotAgen(client, req, trx.id, agen.nama, 'MASUK', nominal,
      'Setoran Agen Hotspot',
      `Setoran agen ${agen.nama}${note ? ' — ' + note : ''}`);
    return { nominal };
  });
}));
router.post('/agen/:id/retur', handler(async req => {
  const agent = id(req.params.id), allocation = id(req.body?.alokasi_id), note = text(req.body?.keterangan, 500);
  return db.withTransaction(async client => {
    const agen = await lockAgent(client, req.user.tenant_id, agent);
    const r = await client.query(`SELECT av.*, v.status AS status_hotspot, v.username FROM hotspot_agen_voucher av
      JOIN hotspot_vouchers v ON v.id=av.voucher_id WHERE av.tenant_id=$1 AND av.agen_id=$2 AND av.id=$3 FOR UPDATE OF av, v`, [req.user.tenant_id, agent, allocation]);
    const v = r.rows[0];
    if (!v || v.retur_at) throw invalid('Alokasi tidak tersedia untuk retur.');
    if (v.status_hotspot !== 'READY') throw invalid('Voucher bukan READY; retur tidak dapat dicatat.');
    await client.query('UPDATE hotspot_agen_voucher SET retur_at=NOW() WHERE id=$1', [allocation]);
    const net = Number(v.harga) - 1000;
    const debt = v.jenis === 'KONSINYASI' && v.terjual_at ? -net : 0;
    const cash = v.jenis === 'BELI_PUTUS' ? -net : 0;
    const trx = await record(client, req, agent, allocation, 'RETUR', debt, cash, note);
    // Retur beli putus mengembalikan uang tunai ke agen -> catat sebagai kas keluar hotspot.
    if (v.jenis === 'BELI_PUTUS') {
      await catatKasHotspotAgen(client, req, trx.id, agen.nama, 'KELUAR', net,
        'Retur Voucher Agen (Beli Putus)',
        `Pengembalian tunai retur voucher ${v.username} agen ${agen.nama}${note ? ' — ' + note : ''}`);
    }
    return { id: allocation };
  });
}));
module.exports = { router, ensureAgenTables };
