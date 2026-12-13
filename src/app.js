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

    app.listen(PORT, () => {
      console.log(`[Server] Billing Network Pandawa berjalan di http://localhost:${PORT}`);
    });
  } catch (err) {
    console.error("[Startup Error]:", err.message);
    process.exit(1);
  }
}

startServer();