// File: src/services/laporan.service.js
// Perhitungan laporan keuangan periodik + arsip otomatis bulanan per tenant.
const db = require('../config/db');

let schemaReady = null;

async function ensureLaporanSchema() {
  if (schemaReady) return schemaReady;
  schemaReady = (async () => {
    await db.query(`
      CREATE TABLE IF NOT EXISTS laporan_arsip (
        id SERIAL PRIMARY KEY,
        tenant_id INTEGER NOT NULL DEFAULT 1,
        label VARCHAR(120) NOT NULL,
        dari DATE,
        sampai DATE,
        isi JSONB NOT NULL,
        dibuat_oleh VARCHAR(150) DEFAULT '',
        otomatis BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    await db.query(`
      ALTER TABLE laporan_arsip ADD COLUMN IF NOT EXISTS otomatis BOOLEAN NOT NULL DEFAULT FALSE
    `);
    await db.query(`
      CREATE INDEX IF NOT EXISTS idx_laporan_arsip_tenant
        ON laporan_arsip (tenant_id, id DESC)
    `);
  })().catch((err) => {
    schemaReady = null;
    throw err;
  });
  return schemaReady;
}

function getTodayWibIso() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function rentangBulan(periode) {
  const [th, bl] = String(periode).split('-').map(Number);
  const awal = new Date(Date.UTC(th, bl - 1, 1));
  const akhir = new Date(Date.UTC(th, bl, 0));
  return {
    dari: awal.toISOString().slice(0, 10),
    sampai: akhir.toISOString().slice(0, 10),
    label: new Date(Date.UTC(th, bl - 1, 1)).toLocaleDateString('id-ID', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }),
  };
}

function periodeBulanSebelumnya(todayWib = getTodayWibIso()) {
  const [th, bl] = todayWib.split('-').map(Number);
  const d = new Date(Date.UTC(th, bl - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

async function hitungLaporanKeuangan(tenantId, opsi = {}) {
  const mode = String(opsi.mode || 'bulanan').toLowerCase();
  let dari;
  let sampai;
  let label;

  if (mode === 'rentang' && opsi.dari && opsi.sampai) {
    dari = String(opsi.dari);
    sampai = String(opsi.sampai);
    label = `${dari} s/d ${sampai}`;
  } else {
    const periode = String(opsi.periode || getTodayWibIso().slice(0, 7));
    const r = rentangBulan(periode);
    dari = r.dari;
    sampai = r.sampai;
    label = r.label;
  }

  const [kas, bill, plgBaru, tiket, piutang] = await Promise.all([
    db.query(
      `SELECT
         COALESCE(SUM(CASE WHEN UPPER(jenis) IN ('MASUK','PEMASUKAN') THEN nominal ELSE 0 END), 0)::numeric AS masuk,
         COALESCE(SUM(CASE WHEN UPPER(jenis) NOT IN ('MASUK','PEMASUKAN') THEN nominal ELSE 0 END), 0)::numeric AS keluar,
         COUNT(*)::int AS jumlah_transaksi
       FROM keuangan_cashflow
       WHERE tenant_id = $1 AND tanggal >= $2::date AND tanggal <= $3::date`,
      [tenantId, dari, sampai]
    ),
    db.query(
      `SELECT
         COUNT(*) FILTER (WHERE UPPER(b.status_bayar) = 'LUNAS')::int AS lunas,
         COUNT(*) FILTER (WHERE UPPER(b.status_bayar) NOT IN ('LUNAS','NONAKTIF'))::int AS belum,
         COUNT(*) FILTER (WHERE UPPER(b.status_bayar) = 'ISOLIR')::int AS isolir,
         COALESCE(SUM(b.total_tagihan) FILTER (WHERE UPPER(b.status_bayar) = 'LUNAS'), 0)::numeric AS nilai_lunas,
         COALESCE(SUM(b.total_tagihan) FILTER (WHERE UPPER(b.status_bayar) NOT IN ('LUNAS','NONAKTIF')), 0)::numeric AS nilai_belum
       FROM billing_pelanggan b
       LEFT JOIN pelanggan p ON p.id = b.pelanggan_id AND p.tenant_id = b.tenant_id
       WHERE b.tenant_id = $1
         AND LOWER(TRIM(COALESCE(p.kriteria,''))) <> 'freedom'`,
      [tenantId]
    ),
    db.query(
      `SELECT COUNT(*)::int AS jumlah
         FROM pelanggan
        WHERE tenant_id = $1 AND tgl_pasang >= $2::date AND tgl_pasang <= $3::date`,
      [tenantId, dari, sampai]
    ),
    db.query(
      `SELECT
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE status = 'Selesai')::int AS selesai,
         COUNT(*) FILTER (WHERE sla_status = 'Tepat Waktu')::int AS tepat_waktu,
         COUNT(*) FILTER (WHERE sla_status = 'Terlambat')::int AS terlambat
       FROM tiket_gangguan
       WHERE tenant_id = $1 AND created_at::date >= $2::date AND created_at::date <= $3::date`,
      [tenantId, dari, sampai]
    ).catch(() => ({ rows: [{ total: 0, selesai: 0, tepat_waktu: 0, terlambat: 0 }] })),
    db.query(
      `SELECT
         COALESCE(SUM(CASE WHEN tipe_pihak = 'DEBITUR' THEN sisa_tagihan ELSE 0 END), 0)::numeric AS total_piutang,
         COALESCE(SUM(CASE WHEN tipe_pihak = 'KREDITUR' THEN sisa_tagihan ELSE 0 END), 0)::numeric AS total_hutang
       FROM keuangan_piutang WHERE tenant_id = $1`,
      [tenantId]
    ).catch(() => ({ rows: [{ total_piutang: 0, total_hutang: 0 }] })),
  ]);

  const k = kas.rows[0] || {};
  const b = bill.rows[0] || {};
  const t = tiket.rows[0] || {};
  const p = piutang.rows[0] || {};

  const masuk = Number(k.masuk || 0);
  const keluar = Number(k.keluar || 0);
  const totalTagihan = Number(b.lunas || 0) + Number(b.belum || 0);

  return {
    ok: true,
    periode: { mode, dari, sampai, label },
    kas: {
      masuk,
      keluar,
      laba_bersih: masuk - keluar,
      jumlah_transaksi: Number(k.jumlah_transaksi || 0),
    },
    billing: {
      lunas: Number(b.lunas || 0),
      belum: Number(b.belum || 0),
      isolir: Number(b.isolir || 0),
      nilai_lunas: Number(b.nilai_lunas || 0),
      nilai_belum: Number(b.nilai_belum || 0),
      tingkat_penagihan: totalTagihan > 0 ? Math.round((Number(b.lunas || 0) / totalTagihan) * 100) : 0,
    },
    pelanggan_baru: Number(plgBaru.rows[0]?.jumlah || 0),
    tiket: {
      total: Number(t.total || 0),
      selesai: Number(t.selesai || 0),
      tepat_waktu: Number(t.tepat_waktu || 0),
      terlambat: Number(t.terlambat || 0),
    },
    piutang: {
      total_piutang: Number(p.total_piutang || 0),
      total_hutang: Number(p.total_hutang || 0),
    },
    dibuat_pada: new Date().toISOString(),
  };
}

async function arsipLaporanKeuangan(tenantId, { label, data, oleh = '', otomatis = false, hanyaJikaBelumAda = false }) {
  await ensureLaporanSchema();
  if (!data || !label) throw new Error('Data laporan dan label periode wajib diisi.');

  const dari = data.periode?.dari || null;
  const sampai = data.periode?.sampai || null;

  if (hanyaJikaBelumAda && dari && sampai) {
    const cek = await db.query(
      'SELECT id FROM laporan_arsip WHERE tenant_id = $1 AND dari = $2::date AND sampai = $3::date AND otomatis = TRUE LIMIT 1',
      [tenantId, dari, sampai]
    );
    if (cek.rows.length > 0) return { ok: true, skipped: true, id: cek.rows[0].id };
  }

  const ins = await db.query(
    `INSERT INTO laporan_arsip (tenant_id, label, dari, sampai, isi, dibuat_oleh, otomatis)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)
     RETURNING id, label, created_at`,
    [tenantId, label, dari, sampai, JSON.stringify(data), String(oleh || ''), Boolean(otomatis)]
  );
  return { ok: true, skipped: false, data: ins.rows[0] };
}

async function arsipLaporanBulananOtomatis(tenantId, periodeInput = null) {
  const periode = periodeInput || periodeBulanSebelumnya();
  const data = await hitungLaporanKeuangan(tenantId, { mode: 'bulanan', periode });
  const label = data.periode.label;
  const res = await arsipLaporanKeuangan(tenantId, {
    label,
    data,
    oleh: 'Sistem (Arsip Otomatis)',
    otomatis: true,
    hanyaJikaBelumAda: true,
  });
  return { ok: true, skipped: Boolean(res.skipped), id: res.skipped ? res.id : res.data?.id, label, periode };
}

async function prosesArsipBulananSemuaTenant(periodeInput = null) {
  await ensureLaporanSchema();
  const tenants = await db.query("SELECT id FROM tenants WHERE is_active IS NOT FALSE");
  const hasil = { diproses: 0, dibuat: 0, dilewati: 0, gagal: 0, detail: [] };
  const periode = periodeInput || periodeBulanSebelumnya();

  for (const t of tenants.rows) {
    hasil.diproses++;
    try {
      const r = await arsipLaporanBulananOtomatis(t.id, periode);
      if (r.skipped) {
        hasil.dilewati++;
      } else {
        hasil.dibuat++;
      }
      hasil.detail.push({ tenant_id: t.id, ...r });
    } catch (err) {
      hasil.gagal++;
      hasil.detail.push({ tenant_id: t.id, ok: false, error: err.message });
    }
  }
  return hasil;
}

module.exports = {
  ensureLaporanSchema,
  hitungLaporanKeuangan,
  arsipLaporanKeuangan,
  arsipLaporanBulananOtomatis,
  prosesArsipBulananSemuaTenant,
  periodeBulanSebelumnya,
  getTodayWibIso,
};
