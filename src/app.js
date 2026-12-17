// File: src/app.js
const express = require("express");
const path = require("path");
const cookieParser = require("cookie-parser");
require("dotenv").config();

const db = require("./config/db");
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
const { router: tiketRoutes, ensureTiketTables } = require("./routes/tiket.routes");
const { startCronJobs } = require("./services/cron.service");
const { ensureBroadcastTablesAndSeed } = require("./services/waGateway.service");
const { ensureOltTables } = require("./services/oltGateway.service");
const settingsRoutes = require("./routes/settings.routes");
const { ensureTenantSchema } = require("./services/tenant.service");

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
app.use("/api/tiket", tiketRoutes);
app.use("/api/settings", settingsRoutes);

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
  console.error(`[Error] ${req.method} ${req.originalUrl} ->`, err.message);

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

async function startServer() {
  try {
    await db.query("SELECT 1");
    console.log("[PostgreSQL] Terhubung ke database:", process.env.DB_NAME);

    await ensureDefaultSuperAdmin();
    await ensureTenantSchema();
    await ensurePrimaryRouterSeed(1);
    await ensureBroadcastTablesAndSeed();
    await ensureOltTables();
    await ensureHotspotTables();
    await ensureTiketTables();
    await ensureAuditLogTable();
    startCronJobs();

    const server = app.listen(PORT, () => {
      console.log(`[Server] Billing Network Pandawa berjalan di http://localhost:${PORT}`);
    });

    // Graceful shutdown agar koneksi selesai lebih dulu sebelum proses berhenti
    const matikan = (sinyal) => {
      console.log(`[Server] Menerima ${sinyal}, menutup koneksi...`);
      server.close(() => {
        console.log("[Server] Koneksi ditutup. Proses berhenti.");
        process.exit(0);
      });
      setTimeout(() => {
        console.error("[Server] Waktu tunggu habis, proses dihentikan paksa.");
        process.exit(1);
      }, 10000).unref();
    };

    process.on("SIGINT", () => matikan("SIGINT"));
    process.on("SIGTERM", () => matikan("SIGTERM"));
  } catch (err) {
    console.error("[Startup Error]:", err.message);
    process.exit(1);
  }
}

startServer();