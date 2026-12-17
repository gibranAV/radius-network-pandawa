// File: src/routes/notifikasi.routes.js
// Pusat notifikasi dalam aplikasi.
//
// Tidak memakai tabel baru: notifikasi disusun dari kondisi data terkini
// (tiket terbuka, tagihan jatuh tempo, OLT offline, ODP penuh, router offline).
// Dengan begitu tidak ada risiko notifikasi basi atau perlu proses hapus.
const express = require("express");
const db = require("../config/db");
const mt = require("../services/mikrotik.service");
const { requireAuth } = require("../middlewares/auth");
const { requirePermission } = require("../middlewares/permission");
const { pesanAman } = require("../middlewares/pesanError");

const router = express.Router();
router.use(requireAuth);

// GET /api/notifikasi/ringkasan - Daftar notifikasi aktif untuk pengguna
router.get("/ringkasan", async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const izin = String(req.user.role || "") === "Super Admin"
      ? { semua: true }
      : {
          semua: false,
          permissions: (req.user.permissions || []).map(String),
        };
    const boleh = (kunci) => izin.semua || izin.permissions.includes(kunci);

    const notif = [];

    // 1. Tiket gangguan terbuka
    if (boleh("sec-ticketing")) {
      try {
        const r = await db.query(
          `SELECT
             COUNT(*) FILTER (WHERE status = 'Open')::int AS open,
             COUNT(*) FILTER (WHERE status = 'Diproses')::int AS proses,
             COUNT(*) FILTER (WHERE status = 'Open' AND prioritas IN ('Tinggi','Urgent','Darurat'))::int AS mendesak
           FROM tiket_gangguan WHERE tenant_id = $1`,
          [tenantId]
        );
        const d = r.rows[0];
        if (d.open > 0) {
          notif.push({
            jenis: "tiket",
            tingkat: d.mendesak > 0 ? "tinggi" : "sedang",
            judul: `${d.open} tiket gangguan belum ditangani`,
            detail: d.mendesak > 0 ? `${d.mendesak} di antaranya prioritas tinggi/urgent.` : "Segera tugaskan ke teknisi.",
            tautan: "tiket",
            ikon: "bi-ticket-detailed-fill",
          });
        }
        if (d.proses > 0) {
          notif.push({
            jenis: "tiket",
            tingkat: "info",
            judul: `${d.proses} tiket sedang diproses`,
            detail: "Pantau penyelesaian oleh teknisi lapangan.",
            tautan: "tiket",
            ikon: "bi-tools",
          });
        }
      } catch (_) {}
    }

    // 2. Pendaftaran PSB menunggu verifikasi
    if (boleh("sec-ticketing") || boleh("sec-psb")) {
      try {
        const r = await db.query(
          `SELECT
             COUNT(*) FILTER (WHERE status = 'Menunggu Verifikasi')::int AS verifikasi,
             COUNT(*) FILTER (WHERE status = 'Diteruskan ke PSB')::int AS siap
           FROM tiket_psb WHERE tenant_id = $1`,
          [tenantId]
        );
        if (r.rows[0].verifikasi > 0) {
          notif.push({
            jenis: "psb",
            tingkat: "sedang",
            judul: `${r.rows[0].verifikasi} pendaftaran menunggu verifikasi`,
            detail: "Klien sudah mengisi formulir pendaftaran mandiri.",
            tautan: "tiket",
            ikon: "bi-person-plus-fill",
          });
        }
        if (r.rows[0].siap > 0) {
          notif.push({
            jenis: "psb",
            tingkat: "info",
            judul: `${r.rows[0].siap} PSB siap dipasang`,
            detail: "Data sudah diverifikasi dan menunggu pemasangan.",
            tautan: "psb",
            ikon: "bi-hammer",
          });
        }
      } catch (_) {}
    }

    // 3. Tagihan jatuh tempo / isolir
    // Klien Freedom (gratis) tidak punya tagihan — dikecualikan lewat JOIN.
    if (boleh("sec-billing")) {
      try {
        const r = await db.query(
          `SELECT
             COUNT(*) FILTER (WHERE LOWER(b.status_bayar) = 'isolir')::int AS isolir,
             COUNT(*) FILTER (WHERE LOWER(b.status_bayar) IN ('belum bayar','akan jatuh tempo','jatuh tempo hari ini'))::int AS belum,
             COALESCE(SUM(b.total_tagihan) FILTER (WHERE LOWER(b.status_bayar) = 'belum bayar'), 0) AS nilai_belum
           FROM billing_pelanggan b
           LEFT JOIN pelanggan p ON p.id = b.pelanggan_id AND p.tenant_id = b.tenant_id
          WHERE b.tenant_id = $1
            AND LOWER(TRIM(COALESCE(p.kriteria, ''))) <> 'freedom'`,
          [tenantId]
        );
        const d = r.rows[0];
        if (d.belum > 0) {
          const nilai = Number(d.nilai_belum || 0);
          notif.push({
            jenis: "billing",
            tingkat: "tinggi",
            judul: `${d.belum} tagihan belum dibayar`,
            detail: nilai > 0 ? `Nilai tertunggak sekitar Rp ${nilai.toLocaleString("id-ID")}.` : "Segera lakukan penagihan.",
            tautan: "billing",
            ikon: "bi-receipt-cutoff",
          });
        }
        if (d.isolir > 0) {
          notif.push({
            jenis: "billing",
            tingkat: "tinggi",
            judul: `${d.isolir} pelanggan terisolir`,
            detail: "Layanan tertahan karena tagihan melewati jatuh tempo.",
            tautan: "billing",
            ikon: "bi-slash-circle-fill",
          });
        }
      } catch (_) {}
    }

    // 4. ODP hampir penuh / penuh
    if (boleh("sec-mapping") || boleh("sec-infra")) {
      try {
        const r = await db.query(
          `SELECT i.id, i.nama_perangkat, i.kapasitas_port,
                  (SELECT COUNT(*)::int FROM pelanggan pl
                    WHERE COALESCE(pl.odp_id, pl.id_odp) = i.id
                      AND COALESCE(NULLIF(pl.status, ''), pl.status_layanan, 'Aktif') != 'Putus') AS terpakai
             FROM infrastruktur i
            WHERE i.tenant_id = $1 AND i.jenis = 'ODP'`,
          [tenantId]
        );
        const penuh = r.rows.filter((x) => Number(x.terpakai) >= Number(x.kapasitas_port || 8));
        const hampir = r.rows.filter((x) => {
          const k = Number(x.kapasitas_port || 8);
          const t = Number(x.terpakai);
          return t < k && t / k >= 0.75;
        });
        if (penuh.length > 0) {
          notif.push({
            jenis: "infra",
            tingkat: "sedang",
            judul: `${penuh.length} ODP penuh`,
            detail: penuh.slice(0, 3).map((x) => x.nama_perangkat).join(", ") + (penuh.length > 3 ? ", dll." : ""),
            tautan: "mapping",
            ikon: "bi-hdd-network-fill",
          });
        }
        if (hampir.length > 0) {
          notif.push({
            jenis: "infra",
            tingkat: "info",
            judul: `${hampir.length} ODP hampir penuh`,
            detail: hampir.slice(0, 3).map((x) => x.nama_perangkat).join(", ") + (hampir.length > 3 ? ", dll." : ""),
            tautan: "mapping",
            ikon: "bi-exclamation-triangle-fill",
          });
        }
      } catch (_) {}
    }

    // 5. Status router — membaca status yang disimpan oleh pemantauan
    // terjadwal (monitoring.service). Tidak lagi memanggil router live saat
    // endpoint ini dipanggil, sehingga halaman tidak lambat dan status tetap
    // terdeteksi walaupun tidak ada yang membuka dashboard.
    if (boleh("sec-mikrotik") || boleh("sec-dashboard")) {
      try {
        const r = await db.query(
          `SELECT id, nama_router, status_koneksi, last_checked, last_error
             FROM mikrotik_routers
            WHERE tenant_id = $1
            ORDER BY is_primary DESC, id ASC`,
          [tenantId]
        );
        const offlineR = r.rows.filter((x) => String(x.status_koneksi || "").toLowerCase() === "offline");
        if (offlineR.length > 0) {
          const pertama = offlineR[0];
          const kapan = pertama.last_checked
            ? ` Terakhir dicek ${new Date(pertama.last_checked).toLocaleString("id-ID")}.`
            : "";
          notif.push({
            jenis: "router",
            tingkat: "tinggi",
            judul:
              offlineR.length === 1
                ? `Router ${pertama.nama_router} tidak terjangkau`
                : `${offlineR.length} router tidak terjangkau`,
            detail:
              (offlineR.length === 1
                ? pertama.last_error || "Periksa koneksi dan kredensial REST API."
                : offlineR.map((x) => x.nama_router).join(", ")) + kapan,
            tautan: "routers",
            ikon: "bi-router-fill",
          });
        }
      } catch (_) {}
    }

    // 6. Pelanggan Aktif yang offline (terdeteksi oleh pemantauan terjadwal)
    if (boleh("sec-pelanggan") || boleh("sec-mikrotik") || boleh("sec-dashboard")) {
      try {
        const r = await db.query(
          `SELECT COUNT(*)::int AS n
             FROM pelanggan
            WHERE tenant_id = $1
              AND offline_notified = TRUE
              AND LOWER(COALESCE(NULLIF(status, ''), status_layanan, 'Aktif')) = 'aktif'`,
          [tenantId]
        );
        const n = Number(r.rows[0]?.n || 0);
        if (n > 0) {
          const contoh = await db.query(
            `SELECT nama_ktp, pppoe_user, id_secret, offline_since
               FROM pelanggan
              WHERE tenant_id = $1
                AND offline_notified = TRUE
                AND LOWER(COALESCE(NULLIF(status, ''), status_layanan, 'Aktif')) = 'aktif'
              ORDER BY offline_since ASC
              LIMIT 3`,
            [tenantId]
          );
          const namaContoh = contoh.rows
            .map((x) => x.nama_ktp || x.pppoe_user || x.id_secret || "-")
            .join(", ");
          notif.push({
            jenis: "pelanggan",
            tingkat: "tinggi",
            judul: `${n} pelanggan aktif sedang offline`,
            detail: `${namaContoh}${n > 3 ? ", dll." : ""} — tidak online melewati batas waktu.`,
            tautan: "pelanggan",
            ikon: "bi-wifi-off",
          });
        }
      } catch (_) {}
    }

    const urutan = { tinggi: 0, sedang: 1, info: 2 };
    notif.sort((a, b) => (urutan[a.tingkat] ?? 3) - (urutan[b.tingkat] ?? 3));

    res.json({
      ok: true,
      data: notif,
      jumlah: notif.length,
      mendesak: notif.filter((n) => n.tingkat === "tinggi").length,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: pesanAman(err) });
  }
});

module.exports = router;