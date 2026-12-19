const express = require("express");
const router = express.Router();
const db = require("../config/db");
const waGateway = require("../services/waGateway.service");
const { jagaGanda } = require("../middlewares/jagaGanda");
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
    const result = await db.query("SELECT * FROM wa_templates WHERE tenant_id = $1 ORDER BY kode_template ASC", [
      req.user.tenant_id,
    ]);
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
      return res.status(400).json({ ok: false, error: "Judul dan isi pesan wajib diisi." });
    }

    const tenantId = req.user.tenant_id;

    if (id) {
      await db.query(
        `UPDATE wa_templates
          SET kategori = $1, judul = $2, isi_pesan = $3, updated_at = NOW()
          WHERE id = $4 AND tenant_id = $5`,
        [kategori || "Layanan", judul.trim(), isi_pesan.trim(), Number(id), tenantId]
      );
    } else {
      const kodeBaru =
        (kode_template && kode_template.trim()) ||
        `TPL-${Math.floor(100 + Math.random() * 900)}`;
      await db.query(
        `INSERT INTO wa_templates (tenant_id, kode_template, kategori, judul, isi_pesan, updated_at)
         VALUES ($1, $2, $3, $4, $5, NOW())`,
        [tenantId, kodeBaru, kategori || "Layanan", judul.trim(), isi_pesan.trim()]
      );
    }

    const updated = await db.query("SELECT * FROM wa_templates WHERE tenant_id = $1 ORDER BY kode_template ASC", [
      tenantId,
    ]);
    res.json({ ok: true, message: "Template berhasil disimpan.", data: updated.rows });
  } catch (err) {
    res.status(500).json({ ok: false, message: pesanAman(err) });
  }
});

// POST Reset Template (pakai nama ISP tenant ini)
router.post("/templates/reset", async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const { waGateway } = require("../services/waGateway.service");
    await waGateway.resetDefaultTemplates(tenantId);
    const updated = await db.query("SELECT * FROM wa_templates WHERE tenant_id = $1 ORDER BY kode_template ASC", [tenantId]);
    res.json({
      ok: true,
      message: "Template sesuai nama ISP tenant ini berhasil dimuat ulang.",
      data: updated.rows,
    });
  } catch (err) {
    res.status(500).json({ ok: false, message: pesanAman(err) });
  }
});

router.delete("/templates/:id", async (req, res) => {
  try {
    await db.query("DELETE FROM wa_templates WHERE id = $1 AND tenant_id = $2", [
      Number(req.params.id),
      req.user.tenant_id,
    ]);
    const updated = await db.query("SELECT * FROM wa_templates WHERE tenant_id = $1 ORDER BY kode_template ASC", [
      req.user.tenant_id,
    ]);
    res.json({ ok: true, message: "Template dihapus.", data: updated.rows });
  } catch (err) {
    res.status(500).json({ ok: false, message: pesanAman(err) });
  }
});

// GET Status Gateway, Pengaturan & Statistik Antrean
router.get("/status", async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const settings = await waGateway.getWaSettings(tenantId);
    const device = waGateway.getDeviceStatus(tenantId);
    const qStats = await db.query(
      `SELECT
        COUNT(*) FILTER (WHERE status = 'PENDING')::int AS pending,
        COUNT(*) FILTER (WHERE status = 'SENT')::int AS sent,
        COUNT(*) FILTER (WHERE status = 'FAILED')::int AS failed
      FROM wa_queue WHERE tenant_id = $1`,
      [tenantId]
    );
    const recentLogs = await db.query(
      "SELECT * FROM wa_queue WHERE tenant_id = $1 ORDER BY id DESC LIMIT 25",
      [tenantId]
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

    const tenantId = req.user.tenant_id;

    // Jika token yang dikirim masih dalam bentuk tersamarkan (mengandung *),
    // pertahankan token lama agar tidak rusak karena nilai masking.
    let tokenFinal = String(api_token || "").trim();
    if (tokenFinal.includes("*")) {
      const lama = await db.query("SELECT api_token FROM wa_settings WHERE tenant_id = $1 LIMIT 1", [tenantId]);
      tokenFinal = lama.rows[0]?.api_token || "";
    }
    // Enkripsi token sebelum disimpan (idempoten: nilai yang sudah terenkripsi
    // tidak akan dienkripsi ulang).
    tokenFinal = crypto.encrypt(tokenFinal);

    // Upsert per tenant: tenant baru mendapat baris pengaturan sendiri
    await db.query(
      `INSERT INTO wa_settings
         (tenant_id, provider, api_url, api_token, delay_min, delay_max,
          reminder_aktif, reminder_hari_sebelum, reminder_jam_mulai,
          reminder_jam_selesai, reminder_batas_harian, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW())
       ON CONFLICT (tenant_id) DO UPDATE SET
         provider = EXCLUDED.provider,
         api_url = EXCLUDED.api_url,
         api_token = EXCLUDED.api_token,
         delay_min = EXCLUDED.delay_min,
         delay_max = EXCLUDED.delay_max,
         reminder_aktif = EXCLUDED.reminder_aktif,
         reminder_hari_sebelum = EXCLUDED.reminder_hari_sebelum,
         reminder_jam_mulai = EXCLUDED.reminder_jam_mulai,
         reminder_jam_selesai = EXCLUDED.reminder_jam_selesai,
         reminder_batas_harian = EXCLUDED.reminder_batas_harian,
         updated_at = NOW()`,
      [
        tenantId,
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
      waGateway.connectLinkedDevice(tenantId).catch(() => {});
    }

    const updated = await waGateway.getWaSettings(tenantId);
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
    const state = await waGateway.connectLinkedDevice(req.user.tenant_id);
    res.json({ ok: true, device: state });
  } catch (err) {
    res.status(500).json({ ok: false, message: pesanAman(err) });
  }
});

// POST Putuskan Perangkat (Logout Baileys)
router.post("/device/logout", requireRole("Super Admin"), async (req, res) => {
  try {
    const state = await waGateway.logoutLinkedDevice(req.user.tenant_id);
    res.json({ ok: true, message: "Perangkat WhatsApp berhasil diputuskan.", device: state });
  } catch (err) {
    res.status(500).json({ ok: false, message: pesanAman(err) });
  }
});

// POST Kirim 1 Pesan Langsung (Tes Kirim atau dari Modal Pelanggan)
router.post("/send-single", async (req, res) => {
  try {
    const { no_hp, pesan } = req.body;
    const result = await waGateway.dispatchSingleMessage(no_hp, pesan, req.user.tenant_id);
    res.json({ ok: true, message: `Pesan terkirim via ${result.provider}.` });
  } catch (err) {
    res.status(400).json({ ok: false, message: pesanAman(err) });
  }
});

// POST Masukkan Broadcast Massal ke Antrean Random Delay
router.post("/blast", jagaGanda("blast"), async (req, res) => {
  try {
    const { targets } = req.body;
    if (!Array.isArray(targets) || targets.length === 0) {
      return res.status(400).json({ ok: false, message: "Tidak ada target pelanggan yang dipilih." });
    }
    const count = await waGateway.enqueueMessages(targets, req.user.tenant_id);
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
    await db.query("DELETE FROM wa_queue WHERE tenant_id = $1 AND status != 'PENDING'", [
      req.user.tenant_id,
    ]);
    res.json({ ok: true, message: "Riwayat log terkirim/gagal telah dibersihkan." });
  } catch (err) {
    res.status(500).json({ ok: false, message: pesanAman(err) });
  }
});

module.exports = router;