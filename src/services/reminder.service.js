// File: src/services/reminder.service.js
// Pengingat tagihan otomatis via WhatsApp.
//
// Dirancang aman untuk nomor WhatsApp pribadi (Linked Device):
// - Hanya mengirim ke pelanggan yang mendekati/melewati jatuh tempo
// - Dibatasi jumlah per hari (default 50)
// - Hanya dikirim pada jam tertentu (default 09.00–16.00 WIB)
// - Satu pelanggan hanya menerima SATU pengingat per periode (dijaga unique index)
// - Antrean diproses worker dengan jeda 30–60 detik antar pesan
const db = require("../config/db");
const waGateway = require("./waGateway.service");
const logger = require("../config/logger");

// Zona waktu WIB (UTC+7)
function sekarangWib() {
  const now = new Date();
  return new Date(now.getTime() + 7 * 60 * 60 * 1000);
}

function tanggalWibIso() {
  return sekarangWib().toISOString().slice(0, 10);
}

function formatTanggalIndo(iso) {
  if (!iso) return "-";
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
  if (isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString("id-ID", { day: "2-digit", month: "long", year: "numeric", timeZone: "UTC" });
}

function rupiah(n) {
  return "Rp " + Number(n || 0).toLocaleString("id-ID");
}

// Ambil template pengingat; fallback ke teks bawaan agar tetap jalan
// walaupun template dihapus pengguna.
async function ambilTemplate(tenantId = 1) {
  try {
    const r = await db.query(
      "SELECT isi_pesan FROM wa_templates WHERE kode_template = 'TPL-04' AND tenant_id = $1 LIMIT 1",
      [tenantId]
    );
    if (r.rows.length > 0 && String(r.rows[0].isi_pesan || "").trim()) {
      return String(r.rows[0].isi_pesan);
    }
  } catch (_) {}

  return [
    "Halo Bapak/Ibu *{nama}*,",
    "",
    "Pengingat tagihan internet Anda:",
    "• Invoice: *{no_invoice}*",
    "• Paket: *{paket}*",
    "• Total: *{harga}*",
    "• Jatuh tempo: *{jatuh_tempo}*",
    "",
    "Mohon lakukan pembayaran sebelum jatuh tempo agar layanan tetap aktif.",
    "Abaikan pesan ini bila sudah membayar.",
  ].join("\n");
}

function isiTemplate(tpl, data) {
  return String(tpl)
    .replace(/\{nama\}/g, data.nama || "-")
    .replace(/\{no_invoice\}/g, data.no_invoice || "-")
    .replace(/\{secret\}/g, data.secret || "-")
    .replace(/\{id\}/g, data.id || "-")
    .replace(/\{paket\}/g, data.paket || "-")
    .replace(/\{harga\}/g, data.harga || "-")
    .replace(/\{jatuh_tempo\}/g, data.jatuh_tempo || "-")
    .replace(/\{odp\}/g, data.odp || "-")
    .replace(/\{port\}/g, data.port || "-")
    .replace(/\{tanggal_aktivasi\}/g, data.tanggal_aktivasi || "-");
}

/**
 * Menyusun antrean pengingat untuk satu tenant.
 * @returns {Promise<{dibuat:number, dilewati:number, alasan?:string}>}
 */
async function susunAntreanPengingat(tenantId = 1, opsi = {}) {
  const cfg = await waGateway.getWaSettings(tenantId);

  if (!cfg.reminder_aktif) {
    return { dibuat: 0, dilewati: 0, alasan: "Pengingat otomatis belum diaktifkan." };
  }

  if (String(cfg.provider || "").toUpperCase() === "MANUAL_WAME") {
    return { dibuat: 0, dilewati: 0, alasan: "Mode MANUAL_WAME aktif, pengiriman otomatis dimatikan." };
  }

  // Jendela waktu pengiriman. Pemanggilan manual boleh melewati batas jam,
  // tetapi status aktif/nonaktif tetap dihormati.
  const jamSekarang = sekarangWib().getUTCHours();
  const jamMulai = Number(cfg.reminder_jam_mulai ?? 9);
  const jamSelesai = Number(cfg.reminder_jam_selesai ?? 16);
  if (!opsi.abaikanJam && (jamSekarang < jamMulai || jamSekarang >= jamSelesai)) {
    return {
      dibuat: 0,
      dilewati: 0,
      alasan: `Di luar jam kirim (${jamMulai}:00–${jamSelesai}:00 WIB).`,
    };
  }

  const hariSebelum = Math.max(0, Number(cfg.reminder_hari_sebelum ?? 3));
  const batasHarian = Math.max(1, Number(cfg.reminder_batas_harian ?? 50));
  const hariIni = tanggalWibIso();

  // Hitung berapa yang sudah dikirim hari ini agar batas harian dihormati
  const terkirimHariIni = await db.query(
    "SELECT COUNT(*)::int AS n FROM wa_reminder_log WHERE tenant_id = $1 AND created_at::date = $2::date",
    [tenantId, hariIni]
  );
  let sisaKuota = batasHarian - Number(terkirimHariIni.rows[0].n || 0);
  if (sisaKuota <= 0) {
    return { dibuat: 0, dilewati: 0, alasan: `Batas harian ${batasHarian} pesan sudah tercapai.` };
  }

  // Ambil tagihan yang jatuh tempo dalam N hari ke depan s/d yang sudah lewat
  // tetapi belum lunas, dan belum pernah dikirimi pengingat untuk periode ini.
  const kandidat = await db.query(
    `SELECT b.id AS billing_id, b.pelanggan_id, b.periode, b.no_invoice,
            COALESCE(b.total_tagihan, b.nominal, 0) AS tagihan,
            b.jatuh_tempo, b.status_bayar,
            p.nama_ktp, p.no_hp,
            COALESCE(NULLIF(p.pppoe_user, ''), p.id_secret, '') AS pppoe,
            COALESCE(p.nama_paket_snapshot, '') AS paket,
            COALESCE(b.jatuh_tempo, (date_trunc('month', CURRENT_DATE) + interval '1 month - 1 day')::date) AS tempo_efektif
       FROM billing_pelanggan b
       JOIN pelanggan p ON p.id = b.pelanggan_id
      WHERE b.tenant_id = $1
        AND p.tenant_id = $1
        AND LOWER(COALESCE(b.status_bayar, '')) NOT IN ('lunas', 'nonaktif')
        AND LOWER(TRIM(COALESCE(p.kriteria, ''))) <> 'freedom'
        AND COALESCE(p.status, p.status_layanan, 'Aktif') <> 'Putus'
        AND COALESCE(p.no_hp, '') <> ''
        AND COALESCE(b.jatuh_tempo, (date_trunc('month', CURRENT_DATE) + interval '1 month - 1 day')::date)
            <= (CURRENT_DATE + ($2::int || ' day')::interval)::date
        AND NOT EXISTS (
          SELECT 1 FROM wa_reminder_log r
           WHERE r.tenant_id = b.tenant_id
             AND r.pelanggan_id = b.pelanggan_id
             AND r.periode = COALESCE(b.periode, '')
             AND r.jenis = 'PENGINGAT'
        )
      ORDER BY tempo_efektif ASC, b.id ASC
      LIMIT $3`,
    [tenantId, hariSebelum, sisaKuota]
  );

  if (kandidat.rows.length === 0) {
    return { dibuat: 0, dilewati: 0, alasan: "Tidak ada tagihan yang perlu diingatkan." };
  }

  const template = await ambilTemplate(tenantId);
  const antrean = [];
  const logIds = [];

  for (const k of kandidat.rows) {
    const pesan = isiTemplate(template, {
      nama: k.nama_ktp,
      no_invoice: k.no_invoice,
      secret: k.pppoe,
      id: k.pppoe,
      paket: k.paket,
      harga: rupiah(k.tagihan),
      jatuh_tempo: formatTanggalIndo(k.tempo_efektif),
    });

    antrean.push({
      pelanggan_id: k.pelanggan_id,
      nama: k.nama_ktp,
      no_hp: k.no_hp,
      pesan,
    });
    logIds.push({ pelanggan_id: k.pelanggan_id, billing_id: k.billing_id, periode: k.periode || "", no_hp: k.no_hp });
  }

  // Catat log lebih dulu agar tidak dobel walau proses lain berjalan bersamaan
  for (const l of logIds) {
    await db
      .query(
        `INSERT INTO wa_reminder_log (tenant_id, pelanggan_id, billing_id, periode, jenis, no_hp, status)
         VALUES ($1, $2, $3, $4, 'PENGINGAT', $5, 'DALAM_ANTREAN')
         ON CONFLICT DO NOTHING`,
        [tenantId, l.pelanggan_id, l.billing_id, l.periode, l.no_hp]
      )
      .catch(() => {});
  }

  const masuk = await waGateway.enqueueMessages(antrean, tenantId);

  await db.query(
    "UPDATE wa_settings SET reminder_terakhir_jalan = $1 WHERE tenant_id = $2",
    [hariIni, tenantId]
  ).catch(() => {});

  logger.info({ tenant: tenantId, antre: masuk, kandidat: kandidat.rows.length }, "Pengingat tagihan disusun");

  return {
    dibuat: masuk,
    dilewati: 0,
    alasan: `${masuk} pengingat dimasukkan ke antrean (jeda 30–60 detik per pesan).`,
  };
}

module.exports = { susunAntreanPengingat, tanggalWibIso, formatTanggalIndo };