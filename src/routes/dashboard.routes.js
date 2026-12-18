// File: src/routes/dashboard.routes.js
// Ringkasan metrik bisnis untuk halaman Dashboard.
// Semua query hanya membaca data yang sudah ada; tidak ada tabel baru.
const express = require("express");
const db = require("../config/db");
const { requireAuth } = require("../middlewares/auth");
const { pesanAman } = require("../middlewares/pesanError");

const router = express.Router();
router.use(requireAuth);

// GET /api/dashboard/ringkasan - Metrik bisnis ringkas
router.get("/ringkasan", async (req, res) => {
  try {
    const tenantId = req.user.tenant_id || 1;

    // 1. ARPU & tingkat penagihan periode berjalan
    // Klien Freedom (gratis) tidak punya tagihan — dikecualikan lewat JOIN.
    const billing = await db.query(
      `SELECT
         COUNT(*)::int AS total_tagihan,
         COUNT(*) FILTER (WHERE LOWER(COALESCE(b.status_bayar, '')) = 'lunas')::int AS jumlah_lunas,
         COUNT(*) FILTER (WHERE LOWER(COALESCE(b.status_bayar, '')) = 'isolir')::int AS jumlah_isolir,
         COALESCE(SUM(b.total_tagihan) FILTER (WHERE LOWER(COALESCE(b.status_bayar, '')) = 'lunas'), 0) AS nilai_lunas,
         COALESCE(SUM(b.total_tagihan) FILTER (WHERE LOWER(COALESCE(b.status_bayar, '')) <> 'lunas'), 0) AS nilai_belum
       FROM billing_pelanggan b
       LEFT JOIN pelanggan p ON p.id = b.pelanggan_id AND p.tenant_id = b.tenant_id
       WHERE b.tenant_id = $1
         AND LOWER(TRIM(COALESCE(p.kriteria, ''))) <> 'freedom'`,
      [tenantId]
    );
    const b = billing.rows[0] || {};

    const pelanggan = await db.query(
      `SELECT
         COUNT(*) FILTER (WHERE COALESCE(NULLIF(status, ''), status_layanan, 'Aktif') <> 'Putus')::int AS aktif,
         COUNT(*)::int AS total
       FROM pelanggan WHERE tenant_id = $1`,
      [tenantId]
    );
    const plg = pelanggan.rows[0] || { aktif: 0, total: 0 };

    const aktif = Number(plg.aktif || 0);
    const totalLunas = Number(b.jumlah_lunas || 0);
    const totalTagihan = Number(b.total_tagihan || 0);
    const nilaiLunas = Number(b.nilai_lunas || 0);

    // ARPU: rata-rata pendapatan per pelanggan aktif pada periode berjalan
    const arpu = aktif > 0 ? Math.round(nilaiLunas / aktif) : 0;
    // Tingkat penagihan: persentase tagihan yang sudah lunas
    const collectionRate = totalTagihan > 0 ? Math.round((totalLunas / totalTagihan) * 100) : 0;

    // 2. Tren pendapatan 6 bulan dari tabel pembayaran (data permanen)
    const tren = await db.query(
      `SELECT to_char(tgl_bayar, 'YYYY-MM') AS bulan,
              COALESCE(SUM(nominal), 0) AS total
         FROM pembayaran
        WHERE tenant_id = $1
          AND dibatalkan = FALSE
          AND tgl_bayar >= (date_trunc('month', CURRENT_DATE) - INTERVAL '5 month')
        GROUP BY to_char(tgl_bayar, 'YYYY-MM')
        ORDER BY bulan ASC`,
      [tenantId]
    );
    const petaTren = new Map(tren.rows.map((r) => [r.bulan, Number(r.total)]));
    const bulanan = [];
    const sekarang = new Date();
    for (let i = 5; i >= 0; i--) {
      const d = new Date(sekarang.getFullYear(), sekarang.getMonth() - i, 1);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, "0");
      const kunci = `${y}-${m}`;
      bulanan.push({ bulan: kunci, total: petaTren.get(kunci) || 0 });
    }

    // 3. Pertumbuhan pelanggan 6 bulan (berdasarkan tgl_pasang)
    const tumbuh = await db.query(
      `SELECT to_char(tgl_pasang, 'YYYY-MM') AS bulan, COUNT(*)::int AS jumlah
         FROM pelanggan
        WHERE tenant_id = $1
          AND tgl_pasang IS NOT NULL
          AND tgl_pasang >= (date_trunc('month', CURRENT_DATE) - INTERVAL '5 month')
        GROUP BY to_char(tgl_pasang, 'YYYY-MM')
        ORDER BY bulan ASC`,
      [tenantId]
    );
    const petaTumbuh = new Map(tumbuh.rows.map((r) => [r.bulan, Number(r.jumlah)]));
    const pertumbuhan = bulanan.map((x) => ({ bulan: x.bulan, jumlah: petaTumbuh.get(x.bulan) || 0 }));

    // 4. Ringkasan infrastruktur (ODP & OLT)
    const infra = await db.query(
      `SELECT
         i.id, i.jenis, i.kapasitas_port,
         (SELECT COUNT(*)::int FROM pelanggan pl
           WHERE COALESCE(pl.odp_id, pl.id_odp) = i.id
             AND COALESCE(NULLIF(pl.status, ''), pl.status_layanan, 'Aktif') <> 'Putus') AS terpakai
       FROM infrastruktur i
       WHERE i.tenant_id = $1 AND i.jenis = 'ODP'`,
      [tenantId]
    );
    const odp = infra.rows.map((x) => ({
      kapasitas: Number(x.kapasitas_port || 8),
      terpakai: Number(x.terpakai || 0),
    }));
    const odpPenuh = odp.filter((x) => x.terpakai >= x.kapasitas).length;
    const odpHampir = odp.filter((x) => x.terpakai < x.kapasitas && x.terpakai / x.kapasitas >= 0.75).length;

    let oltTotal = 0;
    try {
      const olt = await db.query("SELECT COUNT(*)::int AS n FROM olts WHERE tenant_id = $1", [tenantId]);
      oltTotal = Number(olt.rows[0]?.n || 0);
    } catch (_) {}

    // 5. Statistik pengiriman WA hari ini (opsional, tabel mungkin belum ada)
    let waHariIni = 0;
    try {
      const waR = await db.query(
        "SELECT COUNT(*)::int AS n FROM wa_queue WHERE tenant_id = $1 AND status = 'SENT' AND created_at::date = CURRENT_DATE",
        [tenantId]
      );
      waHariIni = Number(waR.rows[0]?.n || 0);
    } catch (_) {}

    res.json({
      ok: true,
      ringkasan: {
        arpu,
        collection_rate: collectionRate,
        jumlah_lunas: totalLunas,
        jumlah_tagihan: totalTagihan,
        jumlah_isolir: Number(b.jumlah_isolir || 0),
        nilai_lunas: nilaiLunas,
        nilai_belum: Number(b.nilai_belum || 0),
        pelanggan_aktif: aktif,
        pelanggan_total: Number(plg.total || 0),
        odp_total: odp.length,
        odp_penuh: odpPenuh,
        odp_hampir: odpHampir,
        olt_total: oltTotal,
        wa_hari_ini: waHariIni,
      },
      tren_pendapatan: bulanan,
      pertumbuhan_pelanggan: pertumbuhan,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

module.exports = router;