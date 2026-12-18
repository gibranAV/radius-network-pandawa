// File: src/services/audit.service.js
const jwt = require("jsonwebtoken");
const db = require("../config/db");
const { JWT_SECRET } = require("../middlewares/auth");

const AUDIT_RETENTION_DAYS = 90;

const MODULE_LABELS = {
  auth: "Autentikasi & Login",
  users: "Akses Pengguna",
  billing: "Billing & Isolir",
  pelanggan: "Database Pelanggan",
  psb: "Pemasangan Baru (PSB)",
  tiket: "Tiket PSB & Gangguan",
  hotspot: "Hotspot & Voucher",
  mikrotik: "Router MikroTik",
  olt: "Manajemen OLT",
  master: "Master Data & Keuangan",
  broadcast: "Broadcast & WA",
  mapping: "Mapping Topologi",
  operator: "Operator Platform",
};

function sanitizeAuditBody(body) {
  if (!body || typeof body !== "object") return "";
  // Samarkan field rahasia berdasarkan POLA nama kunci, bukan hanya daftar persis,
  // agar api_token, api_pass, password_secret, pppoe_pass, dll ikut tersaring.
  const hiddenPatterns = [/pass/i, /token/i, /secret/i, /api[_-]?key/i, /_enc$/i, /^auth/i, /credential/i, /signature/i];
  const hiddenExact = new Set(["password", "password_hash", "token", "api_key", "secret"]);
  const isHidden = (key) => {
    const k = String(key).toLowerCase();
    return hiddenExact.has(k) || hiddenPatterns.some((re) => re.test(k));
  };

  const summary = [];
  for (const [k, v] of Object.entries(body)) {
    if (isHidden(k)) {
      summary.push(`${k}: ***`);
      if (summary.length >= 5) break;
      continue;
    }
    if (v === undefined || v === null || v === "") continue;
    if (Array.isArray(v)) {
      summary.push(`${k}: [${v.length} item]`);
    } else if (typeof v === "object") {
      summary.push(`${k}: {...}`);
    } else {
      const strVal = String(v).trim();
      summary.push(`${k}: ${strVal.length > 45 ? strVal.slice(0, 45) + "…" : strVal}`);
    }
    if (summary.length >= 5) break;
  }
  return summary.join(" | ");
}

function buildHumanActionSummary(req, responseBody) {
  const method = req.method.toUpperCase();
  const fullPath = req.originalUrl.split("?")[0];
  const segments = fullPath.replace(/^\/api\//, "").split("/").filter(Boolean);
  const modKey = segments[0] || "sistem";
  const modulLabel = MODULE_LABELS[modKey] || modKey.toUpperCase();

  let aksi =
    method === "POST"
      ? "Tambah Data"
      : method === "PUT" || method === "PATCH"
      ? "Ubah Data"
      : method === "DELETE"
      ? "Hapus Data"
      : method;

  // Deskripsi spesifik untuk aksi-aksi penting ISP
  if (fullPath.includes("/login")) aksi = "Login Sistem";
  else if (fullPath.includes("/logout")) aksi = "Logout Sistem";
  else if (fullPath.includes("isolir") || fullPath.includes("buka-isolir") || fullPath.includes("unisolir"))
    aksi = "Ubah Status Isolir";
  else if (fullPath.includes("bayar") || fullPath.includes("lunas") || fullPath.includes("invoice"))
    aksi = "Proses Tagihan / Pembayaran";
  else if (fullPath.includes("voucher") || fullPath.includes("generate"))
    aksi = "Generate / Kelola Voucher";
  else if (fullPath.includes("import-excel"))
    aksi = "Impor Data Excel";
  else if (fullPath.includes("sync"))
    aksi = "Sinkronisasi Perangkat";

  const serverMsg = responseBody && typeof responseBody.message === "string" ? responseBody.message.trim() : "";
  const bodySnippet = sanitizeAuditBody(req.body);
  const detailParts = [serverMsg, bodySnippet ? `(${bodySnippet})` : ""].filter(Boolean);

  return {
    modul: modulLabel,
    aksi,
    detail: detailParts.join(" ") || `${method} ${fullPath}`,
  };
}

async function cleanupOldAuditLogs() {
  try {
    const del = await db.query(
      `DELETE FROM audit_logs WHERE created_at < NOW() - ($1 * INTERVAL '1 day')`,
      [AUDIT_RETENTION_DAYS]
    );
    if ((del.rowCount || 0) > 0) {
      console.log(`[Audit Log] Pembersihan otomatis: ${del.rowCount} catatan lama (> ${AUDIT_RETENTION_DAYS} hari) dihapus.`);
    }
  } catch (err) {
    console.error("[Audit Cleanup Error]:", err.message);
  }
}

async function ensureAuditLogTable() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS audit_logs (
      id SERIAL PRIMARY KEY,
      tenant_id INTEGER NOT NULL DEFAULT 1,
      user_id INTEGER NULL,
      username VARCHAR(100) DEFAULT 'System',
      nama_lengkap VARCHAR(150) DEFAULT 'System',
      role VARCHAR(50) DEFAULT '-',
      modul VARCHAR(80) NOT NULL,
      aksi VARCHAR(100) NOT NULL,
      detail TEXT DEFAULT '',
      method VARCHAR(10) DEFAULT '',
      endpoint VARCHAR(200) DEFAULT '',
      ip_address VARCHAR(64) DEFAULT '',
      created_at TIMESTAMP DEFAULT NOW()
    );
  `);
  await db.query(`CREATE INDEX IF NOT EXISTS idx_audit_logs_tenant_created ON audit_logs (tenant_id, created_at DESC);`);

  await cleanupOldAuditLogs();
  const timer = setInterval(cleanupOldAuditLogs, 12 * 60 * 60 * 1000);
  if (typeof timer.unref === "function") timer.unref();
}

async function writeAuditLog({
  tenantId = 1,
  user = null,
  modul = "Sistem",
  aksi = "Aktivitas",
  detail = "",
  method = "",
  endpoint = "",
  ipAddress = "",
}) {
  try {
    await db.query(
      `INSERT INTO audit_logs (tenant_id, user_id, username, nama_lengkap, role, modul, aksi, detail, method, endpoint, ip_address)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        user?.tenant_id || tenantId || 1,
        user?.id || null,
        user?.username || "system",
        user?.nama_lengkap || user?.nama || user?.username || "System",
        user?.role || "-",
        modul,
        aksi,
        detail,
        method,
        endpoint,
        ipAddress,
      ]
    );
  } catch (err) {
    console.error("[Audit Write Error]:", err.message);
  }
}

// Ambil identitas pelaku dari token (cookie / Bearer) karena middleware ini
// berjalan SEBELUM requireAuth, sehingga req.user belum terisi.
function resolveAuditActor(req, responseBody) {
  if (req.user && req.user.id) return req.user;

  const token =
    (req.cookies && req.cookies.bnp_token) ||
    (req.headers.authorization && req.headers.authorization.startsWith("Bearer ")
      ? req.headers.authorization.split(" ")[1]
      : null);

  if (token) {
    try {
      const decoded = jwt.verify(token, JWT_SECRET);
      if (decoded && decoded.id) return decoded;
    } catch (_) {
      /* token tidak valid -> bukan pelaku terautentikasi */
    }
  }

  if (responseBody && responseBody.user && responseBody.user.id) return responseBody.user;
  return null;
}

// Middleware global: otomatis mencatat setiap POST / PUT / PATCH / DELETE yang berhasil
function auditAutoLogger(req, res, next) {
  const method = req.method.toUpperCase();
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(method)) return next();

  const fullPath = req.originalUrl.split("?")[0];
  // Abaikan endpoint publik pendaftaran mandiri klien
  if (fullPath.startsWith("/api/tiket/public")) return next();

  const origJson = res.json.bind(res);
  res.json = function (body) {
    const isSuccess = res.statusCode < 400 && (!body || body.ok !== false);
    if (isSuccess) {
      const actor = resolveAuditActor(req, body);
      if (actor) {
        const parsed = buildHumanActionSummary(req, body);
        const ip =
          (req.headers["x-forwarded-for"] || "").split(",")[0].trim() ||
          req.socket?.remoteAddress ||
          "";
        writeAuditLog({
          tenantId: actor.tenant_id || 1,
          user: actor,
          modul: parsed.modul,
          aksi: parsed.aksi,
          detail: parsed.detail,
          method,
          endpoint: fullPath,
          ipAddress: ip,
        });
      }
    }
    return origJson(body);
  };

  next();
}

module.exports = {
  ensureAuditLogTable,
  writeAuditLog,
  auditAutoLogger,
};