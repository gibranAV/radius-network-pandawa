// File: src/app.js
const express = require("express");
const path = require("path");
const cookieParser = require("cookie-parser");
require("dotenv").config();

// ============================================================
// VALIDASI KONFIGURASI SAAT STARTUP
// Menghentikan proses lebih awal jika variabel wajib belum diisi,
// agar aplikasi tidak berjalan dengan konfigurasi setengah jadi.
// ============================================================
function validasiKonfigurasi() {
  const wajib = ["DB_HOST", "DB_NAME", "DB_USER", "JWT_SECRET"];
  const kosong = wajib.filter((k) => !String(process.env[k] || "").trim());

  if (kosong.length > 0) {
    console.error("\n[Konfigurasi] Variabel berikut wajib diisi di file .env:");
    kosong.forEach((k) => console.error(`  - ${k}`));
    console.error("\nSalin .env.example menjadi .env lalu lengkapi nilainya.\n");
    process.exit(1);
  }

  const secret = String(process.env.JWT_SECRET || "").trim();
  if (secret.length < 32) {
    console.error("\n[Konfigurasi] JWT_SECRET terlalu pendek (minimal 32 karakter).");
    console.error("Buat nilai acak dengan perintah:");
    console.error('  node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'hex\'))"\n');
    process.exit(1);
  }

  const lemah = ["pandawa_secret_key_2026", "secret", "rahasia", "changeme", "123456"];
  if (lemah.includes(secret.toLowerCase())) {
    console.error("\n[Konfigurasi] JWT_SECRET masih memakai nilai contoh. Ganti dengan nilai acak.\n");
    process.exit(1);
  }

  if (process.env.NODE_ENV === "production" && String(process.env.MT_WRITE_ENABLED).toLowerCase() === "true") {
    console.warn("[Konfigurasi] PERHATIAN: MT_WRITE_ENABLED=true. Perubahan akan langsung diterapkan ke router.");
  }
}

validasiKonfigurasi();

const db = require("./config/db");
const logger = require("./config/logger");
const { router: authRoutes, ensureDefaultSuperAdmin } = require("./routes/auth.routes");
const { router: mikrotikRoutes, ensurePrimaryRouterSeed } = require("./routes/mikrotik.routes");
const userRoutes = require("./routes/users.routes");
const masterRoutes = require("./routes/master.routes");
const pelangganRoutes = require("./routes/pelanggan.routes");
const psbRoutes = require("./routes/psb.routes");
const billingRoutes = require("./routes/billing.routes");
const broadcastRoutes = require("./routes/broadcast.routes");
const mappingRoutes = require("./routes/mapping.routes");
const oltRoutes = require("./routes/olt.routes");
const { ensureAuditLogTable, auditAutoLogger } = require("./services/audit.service");
const { router: hotspotRoutes, ensureHotspotTables } = require("./routes/hotspot.routes");
const { router: hotspotAgenRoutes, ensureAgenTables } = require("./routes/hotspot-agen.routes");
const { router: tiketRoutes, ensureTiketTables } = require("./routes/tiket.routes");
const { startCronJobs, ensureBillingSchema } = require("./services/cron.service");
const { ensureBroadcastTablesAndSeed } = require("./services/waGateway.service");
const { ensureOltTables } = require("./services/oltGateway.service");
const settingsRoutes = require("./routes/settings.routes");
const notifikasiRoutes = require("./routes/notifikasi.routes");
const dashboardRoutes = require("./routes/dashboard.routes");
const monitoringRoutes = require("./routes/monitoring.routes");
const { ensureTenantSchema } = require("./services/tenant.service");
const operatorRoutes = require("./routes/operator.routes");
const { ensureOperatorSchema } = require("./services/operator.service");
const { ensureVersiSchema } = require("./services/versi.service");
const portalRoutes = require("./routes/portal.routes");
const { ensurePortalSchema } = require("./services/portal.service");
const { ensurePaketSchema } = require("./services/paket.service");
const pendaftaranRoutes = require("./routes/pendaftaran.routes");

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, "..", "public")));

app.get("/api/health", async (req, res) => {
  try {
    const dbRes = await db.query("SELECT NOW() AS server_time");
    res.json({ ok: true, app: "Billing Network Pandawa (BNP)", database: "connected", time: dbRes.rows[0].server_time });
  } catch (err) {
    res.status(500).json({ ok: false, database: "error", error: err.message });
  }
});

// Audit logger WAJIB didaftarkan sebelum router API, agar pembungkus res.json
// sempat terpasang sebelum handler router mengirim respons.
app.use("/api", auditAutoLogger);

app.use("/api/auth", authRoutes);
app.use("/api/mikrotik", mikrotikRoutes);
app.use("/api/users", userRoutes);
app.use("/api/master", masterRoutes);
app.use("/api/pelanggan", pelangganRoutes);
app.use("/api/psb", psbRoutes);
app.use("/api/billing", billingRoutes);
app.use("/api/broadcast", broadcastRoutes);
app.use("/api/olt", oltRoutes);
app.use("/api/mapping", mappingRoutes);
app.use("/api/hotspot", hotspotRoutes);
app.use("/api/hotspot-agen", hotspotAgenRoutes);
app.use("/api/tiket", tiketRoutes);
app.use("/api/settings", settingsRoutes);
app.use("/api/operator", operatorRoutes);
app.use("/api/portal", portalRoutes);
app.use("/api/pendaftaran", pendaftaranRoutes);

// Portal pelanggan (halaman mandiri). /portal.html juga bisa diakses langsung.
app.get("/portal", (req, res) => {
  res.sendFile(path.join(__dirname, "..", "public", "portal.html"));
});

// Konsol Operator Platform (hanya bisa dipakai akun is_operator).
app.get("/operator", (req, res) => {
  res.sendFile(path.join(__dirname, "..", "public", "operator.html"));
});
app.use("/api/notifikasi", notifikasiRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/monitoring", monitoringRoutes);

// 404 untuk endpoint API yang tidak dikenal
app.use("/api", (req, res) => {
  res.status(404).json({
    ok: false,
    error: "Endpoint tidak ditemukan.",
    path: req.originalUrl,
  });
});

// Global error handler: pesan internal tidak dibocorkan ke klien
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);

  const status = Number(err.status || err.statusCode) || 500;
  logger.error({ method: req.method, url: req.originalUrl, err: err.message, stack: err.stack }, "Permintaan gagal");

  if (status >= 500) {
    return res.status(500).json({
      ok: false,
      error: "Terjadi kesalahan pada server. Silakan coba lagi atau hubungi administrator.",
    });
  }

  res.status(status).json({
    ok: false,
    error: err.expose ? err.message : "Permintaan tidak dapat diproses.",
  });
});

async function startServer(opsi = {}) {
  try {
    await db.query("SELECT 1");
    logger.info({ database: process.env.DB_NAME }, "Terhubung ke PostgreSQL");

    await ensureDefaultSuperAdmin();
    await ensureTenantSchema();
    await ensureOperatorSchema();
    await ensurePaketSchema();
    await ensurePortalSchema();
    await ensureBillingSchema();
    await ensurePrimaryRouterSeed(1);
    await ensureBroadcastTablesAndSeed();
    await ensureOltTables();
    await ensureHotspotTables();
    await ensureAgenTables();
    await ensureTiketTables();
    await ensureVersiSchema();
    await ensureAuditLogTable();
    await require("./services/monitoring.service").ensureMonitoringSchema();
    await require("./services/crypto.service").migrasiKredensial(db);
    if (opsi.cron !== false) {
      require("./services/backup.service").mulaiJadwalBackup();
      startCronJobs();
    }

    const port = opsi.port !== undefined ? opsi.port : PORT;
    const server = app.listen(port, () => {
      logger.info({ port }, "Server berjalan");
    });
    return server;

    // Graceful shutdown agar koneksi selesai lebih dulu sebelum proses berhenti
    const matikan = (sinyal) => {
      logger.info({ sinyal }, "Menutup server");
      server.close(() => {
        logger.info("Koneksi ditutup, proses berhenti");
        process.exit(0);
      });
      setTimeout(() => {
        logger.error("Waktu tunggu habis, proses dihentikan paksa");
        process.exit(1);
      }, 10000).unref();
    };

    process.on("SIGINT", () => matikan("SIGINT"));
    process.on("SIGTERM", () => matikan("SIGTERM"));
  } catch (err) {
    logger.fatal({ err: err.message, stack: err.stack }, "Gagal memulai server");
    process.exit(1);
  }
}

if (require.main === module) {
  startServer();
}

module.exports = { app, startServer };