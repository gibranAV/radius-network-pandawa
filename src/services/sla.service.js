// File: src/services/sla.service.js
// Pemeriksaan SLA tiket gangguan secara berkala.
//
// - Menandai tiket Open/Diproses yang melewati target respon/selesai
//   sebagai "Terlambat" (sebelumnya status hanya dihitung saat tiket diubah).
// - Mencatat jejak di tiket_riwayat dan mengirim notifikasi WhatsApp
//   ke nomor CS/Admin tenant (Pengaturan → Nomor WA CS).
//
// Bersifat idempoten: tiket yang sudah berstatus Terlambat tidak diproses ulang,
// sehingga notifikasi hanya terkirim sekali per tiket.

const db = require("../config/db");
const logger = require("../config/logger");
const waGateway = require("./waGateway.service");

function fmtMenit(menit) {
  const m = Math.max(0, Math.round(Number(menit) || 0));
  if (m < 60) return `${m} menit`;
  const jam = Math.floor(m / 60);
  const sisa = m % 60;
  if (jam < 24) return `${jam} jam ${sisa} menit`;
  return `${Math.floor(jam / 24)} hari ${jam % 24} jam`;
}

// Cari tiket berjalan yang sudah melewati target, lalu tandai Terlambat.
// Satu perintah UPDATE atomik: baris yang sudah Terlambat tidak ikut terpilih,
// sehingga aman walau cron berjalan tumpang tindih.
async function tandaiTerlambat(tenantId) {
  const hasil = await db.query(
    `UPDATE tiket_gangguan
        SET sla_status = 'Terlambat', updated_at = NOW()
      WHERE tenant_id = $1
        AND status IN ('Open', 'Diproses')
        AND COALESCE(sla_status, 'Berjalan') <> 'Terlambat'
        AND EXTRACT(EPOCH FROM (NOW() - created_at)) / 60 >
            CASE WHEN status = 'Open'
                 THEN COALESCE(target_respon_menit, 120)
                 ELSE COALESCE(target_selesai_menit, 1440)
            END
      RETURNING id, kode_tiket, nama_pelanggan, teknisi, status,
                COALESCE(target_respon_menit, 120) AS target_respon,
                COALESCE(target_selesai_menit, 1440) AS target_selesai,
                ROUND(EXTRACT(EPOCH FROM (NOW() - created_at)) / 60)::int AS menit_berjalan`,
    [tenantId]
  );

  const lewat = hasil.rows;
  if (lewat.length === 0) return [];

  for (const t of lewat) {
    const target = t.status === "Open" ? t.target_respon : t.target_selesai;
    await db
      .query(
        `INSERT INTO tiket_riwayat (tenant_id, tiket_id, status_lama, status_baru, catatan, diubah_oleh)
         VALUES ($1, $2, $3, $3, $4, 'Sistem')`,
        [
          tenantId,
          t.id,
          t.status,
          `SLA terlambat otomatis: berjalan ${t.menit_berjalan} menit, target ${target} menit.`,
        ]
      )
      .catch(() => {});
  }

  return lewat;
}

async function kirimNotifikasiSla(tenantId, daftar) {
  if (!daftar.length) return 0;

  const tRes = await db.query("SELECT nama_isp, no_wa_cs FROM tenants WHERE id = $1 LIMIT 1", [tenantId]);
  const tenant = tRes.rows[0] || {};
  const noHp = String(tenant.no_wa_cs || "").trim();

  if (!noHp) {
    logger.warn(
      { tenantId },
      "SLA terlambat terdeteksi, tetapi Nomor WA CS belum diisi di Pengaturan. Notifikasi dilewati."
    );
    return 0;
  }

  const items = daftar.map((t) => {
    const target = t.status === "Open" ? t.target_respon : t.target_selesai;
    const labelTarget = t.status === "Open" ? "respon" : "selesai";
    return {
      no_hp: noHp,
      nama: "Admin NOC",
      pesan:
        `🚨 *SLA TERLAMBAT* 🚨\n` +
        `${String(tenant.nama_isp || "Pandawa Network").toUpperCase()}\n\n` +
        `Tiket: *${t.kode_tiket}*\n` +
        `Pelanggan: ${t.nama_pelanggan || "-"}\n` +
        `Teknisi: ${t.teknisi || "-"}\n` +
        `Status: ${t.status}\n` +
        `Berjalan: ${fmtMenit(t.menit_berjalan)}\n` +
        `Target ${labelTarget}: ${fmtMenit(target)}\n\n` +
        `Mohon segera ditindaklanjuti dari menu Tiket → Kinerja & SLA.`,
    };
  });

  return waGateway.enqueueMessages(items, tenantId);
}

async function prosesSlaTenant(tenantId, { kirimNotifikasi = true } = {}) {
  const lewat = await tandaiTerlambat(tenantId);

  let notifikasi = 0;
  if (kirimNotifikasi && lewat.length > 0) {
    notifikasi = await kirimNotifikasiSla(tenantId, lewat).catch((err) => {
      logger.error({ tenantId, err: err.message }, "Gagal mengantrekan notifikasi SLA");
      return 0;
    });
  }

  if (lewat.length > 0) {
    logger.info({ tenantId, terlambat: lewat.length, notifikasi }, "SLA tiket diperiksa");
  }

  return { terlambat: lewat.length, notifikasi };
}

async function prosesSlaSemuaTenant(opts) {
  const tenants = await db.query("SELECT id FROM tenants WHERE is_active IS NOT FALSE");
  const hasil = { tenant: 0, terlambat: 0, notifikasi: 0 };

  for (const t of tenants.rows) {
    const r = await prosesSlaTenant(t.id, opts);
    hasil.tenant += 1;
    hasil.terlambat += r.terlambat;
    hasil.notifikasi += r.notifikasi;
  }

  return hasil;
}

module.exports = { prosesSlaTenant, prosesSlaSemuaTenant, tandaiTerlambat };
