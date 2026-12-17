// File: src/services/oltGateway.service.js
const net = require("net");
const db = require("../config/db");
const _crypto = require("./crypto.service");

// Antrean eksekusi sekuensial per OLT (mencegah bentrok sesi Telnet/HTTP pada OLT 2-PON & 8-PON)
const oltQueues = new Map();

function enqueueOltTask(oltId, taskFn) {
  const key = String(oltId);
  const prev = oltQueues.get(key) || Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(() => taskFn());
  oltQueues.set(key, next);
  return next;
}

/**
 * Sanitasi Nama Pelanggan untuk OLT CLI/OMCI
 * Format wajib: ID_SECRET_NAMA_PELANGGAN (bebas spasi & karakter terlarang OLT, maks 48 karakter)
 */
function sanitizeOnuCustomerName(pppoeUser, namaPelanggan, fallbackCode = "ONU") {
  const rawSecret = String(pppoeUser || fallbackCode || "ID")
    .trim()
    .replace(/\s+/g, "_")
    .replace(/[^a-zA-Z0-9@._-]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");

  const rawNama = String(namaPelanggan || "PELANGGAN")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "_")
    .replace(/[^A-Z0-9_-]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");

  const combined = `${rawSecret || "ID"}_${rawNama || "PELANGGAN"}`;
  return combined.slice(0, 48);
}

async function ensureOltTables() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS olts (
      id SERIAL PRIMARY KEY,
      tenant_id INTEGER NOT NULL,
      kode_olt VARCHAR(40) NOT NULL,
      nama_olt VARCHAR(120) NOT NULL,
      vendor VARCHAR(50) DEFAULT 'VSOL',
      model VARCHAR(80) DEFAULT 'GPON 8-PON',
      jumlah_pon INTEGER DEFAULT 8,
      ip_address VARCHAR(80) NOT NULL,
      protokol VARCHAR(20) DEFAULT 'Telnet',
      port_koneksi INTEGER DEFAULT 23,
      username VARCHAR(80) DEFAULT 'admin',
      password_enc VARCHAR(180) DEFAULT '',
      uplink_mikrotik VARCHAR(80) DEFAULT '',
      status_koneksi VARCHAR(30) DEFAULT 'Belum Dicek',
      last_checked TIMESTAMP NULL,
      catatan TEXT DEFAULT '',
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    );
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS olt_onus (
      id SERIAL PRIMARY KEY,
      tenant_id INTEGER NOT NULL,
      olt_id INTEGER NOT NULL REFERENCES olts(id) ON DELETE CASCADE,
      pon_port INTEGER NOT NULL DEFAULT 1,
      onu_id INTEGER NOT NULL DEFAULT 1,
      sn_ont VARCHAR(80) DEFAULT '',
      nama_onu VARCHAR(120) DEFAULT '',
      status_onu VARCHAR(30) DEFAULT 'Online',
      rx_power NUMERIC(6,2) NULL,
      tx_power NUMERIC(6,2) NULL,
      suhu_ont NUMERIC(5,2) NULL,
      jarak_meter INTEGER NULL,
      pelanggan_id INTEGER NULL,
      last_sync TIMESTAMP DEFAULT NOW(),
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW(),
      UNIQUE (olt_id, pon_port, onu_id)
    );
  `);

  await db.query(`
    ALTER TABLE infrastruktur
      ADD COLUMN IF NOT EXISTS olt_id INTEGER NULL,
      ADD COLUMN IF NOT EXISTS pon_port INTEGER NULL;
  `);
}

function checkTcpPort(host, port, timeoutMs = 3500) {
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = new net.Socket();
    let settled = false;

    const done = (ok, detail) => {
      if (settled) return;
      settled = true;
      try {
        socket.destroy();
      } catch (_) {}
      resolve({ ok, latencyMs: Date.now() - start, detail });
    };

    socket.setTimeout(timeoutMs);
    socket.on("connect", () => done(true, `Port ${port} terbuka (${Date.now() - start} ms)`));
    socket.on("timeout", () => done(false, `Timeout menghubungi ${host}:${port}`));
    socket.on("error", (err) => done(false, err.message || `Gagal terhubung ke ${host}:${port}`));
    socket.connect(Number(port) || 23, String(host).trim());
  });
}

function runTelnetCommands(olt, commands = [], timeoutMs = 7000) {
  return new Promise((resolve) => {
    const host = String(olt.ip_address || "").trim();
    const port = Number(olt.port_koneksi) || 23;
    const user = String(olt.username || "admin");
    const pass = String(_crypto.decrypt(olt.password_enc || ""));

    const socket = new net.Socket();
    let buffer = "";
    let step = 0;
    let settled = false;

    const finish = (ok, output, error = null) => {
      if (settled) return;
      settled = true;
      try {
        socket.destroy();
      } catch (_) {}
      resolve({ ok, output, error });
    };

    socket.setTimeout(timeoutMs);

    socket.on("data", (chunk) => {
      const cleaned = chunk
        .toString("latin1")
        .replace(/\xff[\xfb-\xfe]./g, "")
        .replace(/\r/g, "");
      buffer += cleaned;

      const tail = buffer.slice(-220).toLowerCase();

      if (step === 0 && (tail.includes("login:") || tail.includes("username:") || tail.includes("user:"))) {
        step = 1;
        socket.write(user + "\r\n");
      } else if (step === 1 && tail.includes("password:")) {
        step = 2;
        socket.write(pass + "\r\n");
      } else if (step >= 2 && (tail.includes(">") || tail.includes("#"))) {
        if (tail.endsWith(">") || tail.endsWith("> ")) {
          socket.write("enable\r\n");
          return;
        }
        const cmdIdx = step - 2;
        if (cmdIdx < commands.length) {
          const cmd = commands[cmdIdx];
          step++;
          socket.write(cmd + "\r\n");
        } else {
          socket.write("exit\r\n");
          setTimeout(() => finish(true, buffer), 250);
        }
      }
    });

    socket.on("timeout", () => {
      if (buffer.length > 0 && step > 2) {
        finish(true, buffer);
      } else {
        finish(false, buffer, `Sesi Telnet ke ${host}:${port} timeout.`);
      }
    });

    socket.on("error", (err) => {
      finish(false, buffer, err.message);
    });

    socket.on("close", () => {
      if (!settled) {
        finish(step > 2, buffer, step > 2 ? null : "Koneksi Telnet ditutup oleh OLT sebelum perintah selesai.");
      }
    });

    socket.connect(port, host);
  });
}

function buildDescriptionCommands(olt, ponPort, onuId, formattedDesc) {
  const vendor = String(olt.vendor || "VSOL").toUpperCase();
  const pon = Number(ponPort) || 1;
  const onu = Number(onuId) || 1;

  if (vendor === "GLOBAL") {
    return [
      "configure terminal",
      `interface gpon 0/${pon}`,
      `onu ${onu} description ${formattedDesc}`,
      "exit",
      "exit",
      "write",
    ];
  }

  return [
    "configure terminal",
    `interface gpon 0/${pon}`,
    `onu ${onu} desc ${formattedDesc}`,
    "exit",
    "exit",
    "save",
  ];
}

function buildRebootCommands(olt, ponPort, onuId) {
  const vendor = String(olt.vendor || "VSOL").toUpperCase();
  const pon = Number(ponPort) || 1;
  const onu = Number(onuId) || 1;

  if (vendor === "GLOBAL") {
    return [
      "configure terminal",
      `interface gpon 0/${pon}`,
      `reboot onu ${onu}`,
      "exit",
      "exit",
    ];
  }

  return [
    "configure terminal",
    `interface gpon 0/${pon}`,
    `onu ${onu} reboot`,
    "exit",
    "exit",
  ];
}

async function testOltConnection(olt) {
  const probe = await checkTcpPort(olt.ip_address, olt.port_koneksi, 3500);
  const statusStr = probe.ok ? "Online" : "Unreachable";
  await db.query(
    `UPDATE olts SET status_koneksi = $1, last_checked = NOW(), updated_at = NOW() WHERE id = $2`,
    [statusStr, olt.id]
  );
  return {
    ok: probe.ok,
    status: statusStr,
    latencyMs: probe.latencyMs,
    message: probe.ok
      ? `Terhubung ke ${olt.nama_olt} (${olt.ip_address}:${olt.port_koneksi}) • ${probe.detail}`
      : `Gagal terhubung ke ${olt.nama_olt}: ${probe.detail}`,
  };
}

async function pushOnuNameToOlt(olt, onuRow, pelangganRow) {
  const formattedName = sanitizeOnuCustomerName(
    pelangganRow?.pppoe_user,
    pelangganRow?.nama_pelanggan || pelangganRow?.nama || onuRow.nama_onu,
    pelangganRow?.kode_pelanggan || `ONU${onuRow.onu_id}`
  );

  return enqueueOltTask(olt.id, async () => {
    const probe = await checkTcpPort(olt.ip_address, olt.port_koneksi, 3000);
    if (!probe.ok) {
      await db.query(
        `UPDATE olt_onus SET nama_onu = $1, pelanggan_id = $2, updated_at = NOW() WHERE id = $3`,
        [formattedName, pelangganRow?.id || onuRow.pelanggan_id || null, onuRow.id]
      );
      return {
        ok: false,
        formattedName,
        error: `OLT ${olt.nama_olt} tidak dapat dijangkau (${probe.detail}). Nama disimpan di database lokal.`,
      };
    }

    const cmds = buildDescriptionCommands(olt, onuRow.pon_port, onuRow.onu_id, formattedName);
    const execRes = await runTelnetCommands(olt, cmds, 7000);

    await db.query(
      `UPDATE olt_onus SET nama_onu = $1, pelanggan_id = $2, last_sync = NOW(), updated_at = NOW() WHERE id = $3`,
      [formattedName, pelangganRow?.id || onuRow.pelanggan_id || null, onuRow.id]
    );

    if (!execRes.ok) {
      return {
        ok: false,
        formattedName,
        error: execRes.error || "Perintah CLI gagal dieksekusi oleh OLT.",
      };
    }

    return {
      ok: true,
      formattedName,
      message: `Nama ONU PON ${onuRow.pon_port} ID ${onuRow.onu_id} diperbarui menjadi ${formattedName}`,
    };
  });
}

async function rebootOnuOnOlt(olt, onuRow) {
  return enqueueOltTask(olt.id, async () => {
    const probe = await checkTcpPort(olt.ip_address, olt.port_koneksi, 3000);
    if (!probe.ok) {
      return { ok: false, error: `OLT ${olt.nama_olt} sedang offline (${probe.detail}).` };
    }
    const cmds = buildRebootCommands(olt, onuRow.pon_port, onuRow.onu_id);
    const execRes = await runTelnetCommands(olt, cmds, 7000);
    if (!execRes.ok) {
      return { ok: false, error: execRes.error || "Gagal mengirim perintah reboot ke OLT." };
    }
    return {
      ok: true,
      message: `Perintah reboot dikirim ke ONU ${onuRow.nama_onu || onuRow.sn_ont || `ID ${onuRow.onu_id}`} (PON ${onuRow.pon_port}).`,
    };
  });
}

/**
 * Mencocokkan data pelanggan yang memiliki SN ONT atau relasi ODP ke daftar ONU OLT
 */
async function syncPelangganToOltCache(tenantId, targetOltId = null) {
  const plgRes = await db.query(
    `SELECT pl.id, pl.kode_pelanggan, pl.nama_ktp AS nama_pelanggan, pl.pppoe_user, pl.odp_id, pl.status, pl.catatan,
            i.olt_id AS odp_olt_id, i.pon_port AS odp_pon_port
     FROM pelanggan pl
     LEFT JOIN infrastruktur i ON i.id = pl.odp_id
     WHERE pl.tenant_id = $1 AND pl.status != 'Putus'`,
    [tenantId]
  );

  let matchedCount = 0;

  for (const pl of plgRes.rows) {
    let meta = {};
    try {
      if (pl.catatan && String(pl.catatan).trim().startsWith("{")) {
        meta = JSON.parse(pl.catatan);
      }
    } catch (_) {}

    const snOnt = String(meta.sn_ont || "").trim().toUpperCase();
    const opmRaw = String(meta.opm || "").replace(/[^0-9.-]/g, "");
    const rxVal = opmRaw && !isNaN(parseFloat(opmRaw)) ? parseFloat(opmRaw) : null;
    const formattedName = sanitizeOnuCustomerName(pl.pppoe_user, pl.nama_pelanggan, pl.kode_pelanggan);

    if (snOnt) {
      const existingSn = await db.query(
        `SELECT id, olt_id FROM olt_onus WHERE tenant_id = $1 AND UPPER(sn_ont) = $2 LIMIT 1`,
        [tenantId, snOnt]
      );
      if (existingSn.rows.length > 0) {
        if (!targetOltId || Number(existingSn.rows[0].olt_id) === Number(targetOltId)) {
          await db.query(
            `UPDATE olt_onus
             SET pelanggan_id = $1, nama_onu = $2, rx_power = COALESCE(rx_power, $3), updated_at = NOW()
             WHERE id = $4`,
            [pl.id, formattedName, rxVal, existingSn.rows[0].id]
          );
          matchedCount++;
        }
      } else if (pl.odp_olt_id && (!targetOltId || Number(pl.odp_olt_id) === Number(targetOltId))) {
        const ponPort = Number(pl.odp_pon_port) || 1;
        const nextOnuRes = await db.query(
          `SELECT COALESCE(MAX(onu_id), 0) + 1 AS next_id FROM olt_onus WHERE olt_id = $1 AND pon_port = $2`,
          [pl.odp_olt_id, ponPort]
        );
        const nextOnuId = Number(nextOnuRes.rows[0].next_id || 1);
        await db.query(
          `INSERT INTO olt_onus (tenant_id, olt_id, pon_port, onu_id, sn_ont, nama_onu, status_onu, rx_power, pelanggan_id, last_sync)
           VALUES ($1, $2, $3, $4, $5, $6, 'Online', $7, $8, NOW())
           ON CONFLICT (olt_id, pon_port, onu_id) DO NOTHING`,
          [tenantId, pl.odp_olt_id, ponPort, nextOnuId, snOnt, formattedName, rxVal, pl.id]
        );
        matchedCount++;
      }
    }
  }

  return matchedCount;
}

module.exports = {
  ensureOltTables,
  sanitizeOnuCustomerName,
  testOltConnection,
  pushOnuNameToOlt,
  rebootOnuOnOlt,
  syncPelangganToOltCache,
};