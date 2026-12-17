const express = require("express");
const router = express.Router();
const db = require("../config/db");
const waGateway = require("../services/waGateway.service");
const { requireAuth, requireRole } = require("../middlewares/auth");
const { requirePermission } = require("../middlewares/permission");
const { pesanAman } = require("../middlewares/pesanError");
const crypto = require("../services/crypto.service");

// Seluruh endpoint broadcast wajib login. Pengelolaan gateway & template
// dibatasi untuk Super Admin agar token WA tidak dapat diubah pihak lain.
router.use(requireAuth);
router.use(requirePermission("sec-broadcast"));
router.use(requireRole("Super Admin", "Admin Billing"));

// Samarkan token agar tidak pernah dikirim mentah ke browser
function samarkanToken(settings) {
  if (!settings || typeof settings !== "object") return settings;
  const salin = { ...settings };
  if (salin.api_token) {
    const t = String(salin.api_token);
    salin.api_token = t.length <= 8 ? "********" : `${t.slice(0, 4)}${"*".repeat(Math.min(20, t.length - 8))}${t.slice(-4)}`;
    salin.api_token_masked = true;
  }
  return salin;
}

// GET Semua Template
router.get("/templates", async (req, res) => {
  try {
    const result = await db.query("SELECT * FROM wa_templates ORDER BY id ASC");
    res.json({ ok: true, data: result.rows });
  } catch (err) {
    res.status(500).json({ ok: false, message: pesanAman(err) });
  }
});

// POST Tambah / Edit Template
router.post("/templates", async (req, res) => {
  try {
    const { id, kode_template, kategori, judul, isi_pesan } = req.body;
    if (!judul || !isi_pesan) {
      return res.status(400).json({ ok: false, message: "Judul dan isi pesan wajib diisi." });
    }

    if (id) {
      await db.query(
        `UPDATE wa_templates
         SET kategori = $1, judul = $2, isi_pesan = $3, updated_at = NOW()
         WHERE id = $4`,
        [kategori || "Layanan", judul.trim(), isi_pesan.trim(), Number(id)]
      );
    } else {
      const kodeBaru =
        (kode_template && kode_template.trim()) ||
        `TPL-${Math.floor(100 + Math.random() * 900)}`;
      await db.query(
        `INSERT INTO wa_templates (kode_template, kategori, judul, isi_pesan, updated_at)
         VALUES ($1, $2, $3, $4, NOW())`,
        [kodeBaru, kategori || "Layanan", judul.trim(), isi_pesan.trim()]
      );
    }

    const updated = await db.query("SELECT * FROM wa_templates ORDER BY id ASC");
    res.json({ ok: true, message: "Template berhasil disimpan.", data: updated.rows });
  } catch (err) {
    res.status(500).json({ ok: false, message: pesanAman(err) });
  }
});

// POST Reset 8 Template Resmi Pandawa
router.post("/templates/reset", async (req, res) => {
  try {
    await waGateway.resetDefaultTemplates();
    const updated = await db.query("SELECT * FROM wa_templates ORDER BY id ASC");
    res.json({
      ok: true,
      message: "8 Template resmi Pandawa Network Solution berhasil dimuat ulang.",
      data: updated.rows,
    });
  } catch (err) {
    res.status(500).json({ ok: false, message: pesanAman(err) });
  }
});

// DELETE Hapus Template
router.delete("/templates/:id", async (req, res) => {
  try {
    await db.query("DELETE FROM wa_templates WHERE id = $1", [Number(req.params.id)]);
    const updated = await db.query("SELECT * FROM wa_templates ORDER BY id ASC");
    res.json({ ok: true, message: "Template dihapus.", data: updated.rows });
  } catch (err) {
    res.status(500).json({ ok: false, message: pesanAman(err) });
  }
});

// GET Status Gateway, Pengaturan & Statistik Antrean
router.get("/status", async (req, res) => {
  try {
    const settings = await waGateway.getWaSettings();
    const device = waGateway.getDeviceStatus();
    const qStats = await db.query(`
      SELECT
        COUNT(*) FILTER (WHERE status = 'PENDING')::int AS pending,
        COUNT(*) FILTER (WHERE status = 'SENT')::int AS sent,
        COUNT(*) FILTER (WHERE status = 'FAILED')::int AS failed
      FROM wa_queue
    `);
    const recentLogs = await db.query(
      "SELECT * FROM wa_queue ORDER BY id DESC LIMIT 25"
    );

    res.json({
      ok: true,
      settings: samarkanToken(settings),
      device,
      queue: qStats.rows[0],
      logs: recentLogs.rows,
    });
  } catch (err) {
    res.status(500).json({ ok: false, message: pesanAman(err) });
  }
});

// POST Simpan Pengaturan Gateway (Linked Device / Fonnte / Wablas / Manual)
router.post("/settings", requireRole("Super Admin"), async (req, res) => {
  try {
    const { provider, api_url, api_token, delay_min, delay_max } = req.body;
    const minD = Math.max(5, parseInt(delay_min, 10) || 30);
    const maxD = Math.max(minD, parseInt(delay_max, 10) || 60);

    // Pengaturan pengingat otomatis (opsional dalam payload yang sama)
    const remAktif = req.body.reminder_aktif === true || req.body.reminder_aktif === "true";
    const remHari = Math.min(30, Math.max(0, parseInt(req.body.reminder_hari_sebelum, 10) || 3));
    const jamMulaiRaw = parseInt(req.body.reminder_jam_mulai, 10);
    const remJamMulai = Math.min(23, Math.max(0, Number.isNaN(jamMulaiRaw) ? 9 : jamMulaiRaw));
    const remJamSelesai = Math.min(24, Math.max(remJamMulai + 1, parseInt(req.body.reminder_jam_selesai, 10) || 16));
    const remBatas = Math.min(500, Math.max(1, parseInt(req.body.reminder_batas_harian, 10) || 50));

    // Jika token yang dikirim masih dalam bentuk tersamarkan (mengandung *),
    // pertahankan token lama agar tidak rusak karena nilai masking.
    let tokenFinal = String(api_token || "").trim();
    if (tokenFinal.includes("*")) {
      const lama = await db.query("SELECT api_token FROM wa_settings WHERE id = 1");
      tokenFinal = lama.rows[0]?.api_token || "";
    }
    // Enkripsi token sebelum disimpan (idempoten: nilai yang sudah terenkripsi
    // tidak akan dienkripsi ulang).
    tokenFinal = crypto.encrypt(tokenFinal);

    await db.query(
      `UPDATE wa_settings
       SET provider = $1, api_url = $2, api_token = $3, delay_min = $4, delay_max = $5,
           reminder_aktif = $6, reminder_hari_sebelum = $7,
           reminder_jam_mulai = $8, reminder_jam_selesai = $9,
           reminder_batas_harian = $10, updated_at = NOW()
       WHERE id = 1`,
      [
        String(provider || "LINKED_DEVICE").toUpperCase(),
        String(api_url || "").trim(),
        tokenFinal,
        minD,
        maxD,
        remAktif,
        remHari,
        remJamMulai,
        remJamSelesai,
        remBatas,
      ]
    );

    if (String(provider).toUpperCase() === "LINKED_DEVICE") {
      waGateway.connectLinkedDevice().catch(() => {});
    }

    const updated = await waGateway.getWaSettings();
    res.json({
      ok: true,
      message: "Pengaturan WA Gateway berhasil disimpan.",
      settings: samarkanToken(updated),
    });
  } catch (err) {
    res.status(500).json({ ok: false, message: pesanAman(err) });
  }
});

// POST Jalankan pengingat tagihan sekarang.
// Tetap menghormati tombol "Aktifkan pengingat otomatis": bila pengingat
// dimatikan, endpoint ini tidak akan mengirim apa pun. Yang dilewati hanya
// batas jam kirim, agar admin bisa menguji di luar jam operasional.
router.post("/reminder/jalankan", requireRole("Super Admin"), async (req, res) => {
  try {
    const { susunAntreanPengingat } = require("../services/reminder.service");
    const hasil = await susunAntreanPengingat(req.user.tenant_id || 1, { abaikanJam: true });
    res.json({
      ok: true,
      message: hasil.alasan || "Pengingat diproses.",
      dibuat: hasil.dibuat,
      dilewati: hasil.dilewati,
    });
  } catch (err) {
    res.status(500).json({ ok: false, message: pesanAman(err) });
  }
});

// GET Statistik pengingat 14 hari terakhir
router.get("/reminder/statistik", async (req, res) => {
  try {
    const tenantId = req.user.tenant_id || 1;
    const r = await db.query(
      `SELECT created_at::date AS tanggal,
              COUNT(*)::int AS jumlah,
              COUNT(*) FILTER (WHERE status = 'DIKIRIM')::int AS dikirim
         FROM wa_reminder_log
        WHERE tenant_id = $1 AND created_at >= (CURRENT_DATE - INTERVAL '14 day')
        GROUP BY created_at::date
        ORDER BY tanggal DESC`,
      [tenantId]
    );
    const hariIni = await db.query(
      "SELECT COUNT(*)::int AS n FROM wa_reminder_log WHERE tenant_id = $1 AND created_at::date = CURRENT_DATE",
      [tenantId]
    );
    res.json({
      ok: true,
      data: r.rows,
      hariIni: hariIni.rows[0]?.n || 0,
    });
  } catch (err) {
    res.status(500).json({ ok: false, message: pesanAman(err) });
  }
});

// POST Hubungkan Linked Device (Generate QR)
router.post("/device/connect", requireRole("Super Admin"), async (req, res) => {
  try {
    const state = await waGateway.connectLinkedDevice();
    res.json({ ok: true, device: state });
  } catch (err) {
    res.status(500).json({ ok: false, message: pesanAman(err) });
  }
});

// POST Putuskan Perangkat (Logout Baileys)
router.post("/device/logout", requireRole("Super Admin"), async (req, res) => {
  try {
    const state = await waGateway.logoutLinkedDevice();
    res.json({ ok: true, message: "Perangkat WhatsApp berhasil diputuskan.", device: state });
  } catch (err) {
    res.status(500).json({ ok: false, message: pesanAman(err) });
  }
});

// POST Kirim 1 Pesan Langsung (Tes Kirim atau dari Modal Pelanggan)
router.post("/send-single", async (req, res) => {
  try {
    const { no_hp, pesan } = req.body;
    const result = await waGateway.dispatchSingleMessage(no_hp, pesan);
    res.json({ ok: true, message: `Pesan terkirim via ${result.provider}.` });
  } catch (err) {
    res.status(400).json({ ok: false, message: pesanAman(err) });
  }
});

// POST Masukkan Broadcast Massal ke Antrean Random Delay
router.post("/blast", async (req, res) => {
  try {
    const { targets } = req.body;
    if (!Array.isArray(targets) || targets.length === 0) {
      return res.status(400).json({ ok: false, message: "Tidak ada target pelanggan yang dipilih." });
    }
    const count = await waGateway.enqueueMessages(targets);
    res.json({
      ok: true,
      message: `${count} pesan masuk antrean broadcast (dikirim bertahap dengan jeda acak anti-spam).`,
      queued: count,
    });
  } catch (err) {
    res.status(500).json({ ok: false, message: pesanAman(err) });
  }
});

// POST Bersihkan Riwayat Antrean
router.post("/queue/clear", async (req, res) => {
  try {
    await db.query("DELETE FROM wa_queue WHERE status != 'PENDING'");
    res.json({ ok: true, message: "Riwayat log terkirim/gagal telah dibersihkan." });
  } catch (err) {
    res.status(500).json({ ok: false, message: pesanAman(err) });
  }
});

module.exports = router;