// File: src/services/backup.service.js
// Backup database PostgreSQL otomatis (terjadwal) + manual.
//
// Semua konfigurasi diambil dari .env:
//   DB_BACKUP_DIR          -> folder tujuan utama (default: backup)
//   DB_BACKUP_DIR_2        -> salinan kedua opsional (bisa folder jaringan/cloud)
//   DB_BACKUP_RETENTION_DAYS -> berapa hari backup disimpan (default 14)
//   DB_BACKUP_ENABLED      -> "false" untuk mematikan jadwal (default true)
//   DB_BACKUP_CRON         -> jadwal cron (default "0 2 * * *" = 02:00 WIB)
//
// Prinsip:
// - Tidak pernah menghentikan aplikasi bila pg_dump tidak ada atau gagal.
// - Hasil backup selalu dicatat ke log dan (opsional) ke audit.
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const os = require("os");
const cron = require("node-cron");
const logger = require("../config/logger");

const IS_WIN = process.platform === "win32";

function cariPgDump() {
  if (process.env.PG_DUMP_PATH && fs.existsSync(process.env.PG_DUMP_PATH)) {
    return process.env.PG_DUMP_PATH;
  }

  if (IS_WIN) {
    // Cari di Program Files\PostgreSQL\<versi>\bin\pg_dump.exe (versi terbaru lebih dulu)
    const base = "C:\\Program Files\\PostgreSQL";
    if (fs.existsSync(base)) {
      const versi = fs
        .readdirSync(base)
        .filter((v) => /^\d+/.test(v))
        .sort((a, b) => Number(b) - Number(a));
      for (const v of versi) {
        const p = path.join(base, v, "bin", "pg_dump.exe");
        if (fs.existsSync(p)) return p;
      }
    }
  }
  return "pg_dump"; // mengandalkan PATH
}

function formatStampWib(d = new Date()) {
  const wib = new Date(d.getTime() + 7 * 60 * 60 * 1000);
  const pad = (n) => String(n).padStart(2, "0");
  return (
    `${wib.getUTCFullYear()}${pad(wib.getUTCMonth() + 1)}${pad(wib.getUTCDate())}_` +
    `${pad(wib.getUTCHours())}${pad(wib.getUTCMinutes())}${pad(wib.getUTCSeconds())}`
  );
}

function jalankanProses(cmd, args, env, timeoutMs = 10 * 60 * 1000) {
  return new Promise((resolve) => {
    let keluaran = "";
    let selesai = false;

    const anak = spawn(cmd, args, { env, windowsHide: true });
    const timer = setTimeout(() => {
      if (selesai) return;
      selesai = true;
      try {
        anak.kill();
      } catch (_) {}
      resolve({ ok: false, code: -1, pesan: "Timeout proses backup (10 menit).", keluaran });
    }, timeoutMs);

    anak.stdout?.on("data", (d) => (keluaran += d.toString()));
    anak.stderr?.on("data", (d) => (keluaran += d.toString()));

    anak.on("error", (err) => {
      if (selesai) return;
      selesai = true;
      clearTimeout(timer);
      resolve({ ok: false, code: -1, pesan: `Gagal menjalankan ${cmd}: ${err.message}`, keluaran });
    });

    anak.on("close", (code) => {
      if (selesai) return;
      selesai = true;
      clearTimeout(timer);
      resolve({
        ok: code === 0,
        code,
        pesan: code === 0 ? "OK" : `pg_dump keluar dengan kode ${code}`,
        keluaran,
      });
    });
  });
}

function pastikanFolder(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    return true;
  } catch (err) {
    logger.error({ dir, err: err.message }, "Gagal membuat folder backup");
    return false;
  }
}

function bersihkanLama(dir, retensiHari) {
  try {
    if (!fs.existsSync(dir)) return 0;
    const batas = Date.now() - retensiHari * 24 * 60 * 60 * 1000;
    let dihapus = 0;
    for (const nama of fs.readdirSync(dir)) {
      if (!/\.(sql|zip|json)$/i.test(nama)) continue;
      const p = path.join(dir, nama);
      try {
        const st = fs.statSync(p);
        if (st.mtimeMs < batas) {
          fs.unlinkSync(p);
          dihapus++;
        }
      } catch (_) {}
    }
    return dihapus;
  } catch (_) {
    return 0;
  }
}

/**
 * Jalankan backup database sekarang.
 * @param {object} [opsi]
 * @param {boolean} [opsi.saringLokal] Jika true, jangan buat salinan .zip (hanya .sql)
 */
async function jalankanBackupDb(opsi = {}) {
  const tgl = formatStampWib();
  const dirUtama = process.env.DB_BACKUP_DIR || "backup";
  const dirKedua = process.env.DB_BACKUP_DIR_2 || "";
  const retensi = Math.max(1, Number(process.env.DB_BACKUP_RETENTION_DAYS) || 14);

  if (!pastikanFolder(dirUtama)) {
    return { ok: false, error: `Folder backup utama tidak dapat dibuat/diakses: ${dirUtama}` };
  }

  const fileSql = path.join(dirUtama, `${process.env.DB_NAME || "pandawa_radius"}_${tgl}.sql`);
  const pgDump = cariPgDump();

  const env = {
    ...process.env,
    PGPASSWORD: process.env.DB_PASSWORD || "",
  };

  logger.info({ pgDump, tujuan: fileSql }, "Memulai backup database");

  const hasil = await jalankanProses(
    pgDump,
    [
      "-h", process.env.DB_HOST || "127.0.0.1",
      "-p", String(process.env.DB_PORT || 5432),
      "-U", process.env.DB_USER || "postgres",
      "-d", process.env.DB_NAME || "pandawa_radius",
      "--no-owner",
      "--no-privileges",
      "-f", fileSql,
    ],
    env
  );

  if (!hasil.ok) {
    try {
      if (fs.existsSync(fileSql)) fs.unlinkSync(fileSql);
    } catch (_) {}
    logger.error({ err: hasil.pesan }, "Backup database gagal");
    return { ok: false, error: hasil.pesan };
  }

  let ukuran = 0;
  try {
    ukuran = fs.statSync(fileSql).size;
  } catch (_) {}

  // Kompres ke zip kecuali diminta lain
  let fileZip = null;
  if (!opsi.tanpaZip && IS_WIN) {
    try {
      fileZip = path.join(dirUtama, `${process.env.DB_NAME || "pandawa_radius"}_${tgl}.zip`);
      const zipRes = await jalankanProses(
        "powershell",
        [
          "-NoProfile",
          "-Command",
          `Compress-Archive -LiteralPath '${fileSql.replace(/'/g, "''")}' -DestinationPath '${fileZip.replace(/'/g, "''")}' -Force`,
        ],
        process.env,
        60 * 1000
      );
      if (!zipRes.ok) fileZip = null;
    } catch (_) {
      fileZip = null;
    }
  }

  // Salinan kedua (jika diatur)
  let tersalinKedua = false;
  if (dirKedua && dirKedua !== dirUtama) {
    if (pastikanFolder(dirKedua)) {
      try {
        fs.copyFileSync(fileSql, path.join(dirKedua, path.basename(fileSql)));
        if (fileZip && fs.existsSync(fileZip)) {
          fs.copyFileSync(fileZip, path.join(dirKedua, path.basename(fileZip)));
        }
        tersalinKedua = true;
      } catch (err) {
        logger.warn({ err: err.message, dirKedua }, "Gagal menyalin backup ke lokasi kedua");
      }
    }
  }

  const dihapusUtama = bersihkanLama(dirUtama, retensi);
  const dihapusKedua = dirKedua ? bersihkanLama(dirKedua, retensi) : 0;

  logger.info(
    { file: fileSql, ukuran, zip: Boolean(fileZip), tersalinKedua, dihapusUtama, dihapusKedua },
    "Backup database selesai"
  );

  return {
    ok: true,
    file: fileSql,
    ukuran,
    fileZip,
    tersalinKedua,
    lokasiKedua: dirKedua || null,
    retensiHari: retensi,
  };
}

let jadwal = null;
let stateTerakhir = null;

// ================= BACKUP PER TENANT (JSON) =================
// Menghasilkan salinan data milik satu ISP saja (semua tabel ber-tenant_id)
// sehingga bisa dipulihkan/dipindahkan tanpa menyentuh tenant lain.
function slugAman(s) {
  return String(s || "isp")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40) || "ISP";
}

async function jalankanBackupTenant(tenantId, opsi = {}) {
  const db = require("../config/db");
  const tgl = formatStampWib();
  const dirUtama = process.env.DB_BACKUP_DIR || "backup";
  const dirKedua = process.env.DB_BACKUP_DIR_2 || "";
  const retensi = Math.max(1, Number(process.env.DB_BACKUP_RETENTION_DAYS) || 14);

  if (!pastikanFolder(dirUtama)) {
    return { ok: false, error: `Folder backup utama tidak dapat dibuat/diakses: ${dirUtama}` };
  }

  const tRes = await db.query("SELECT * FROM tenants WHERE id = $1 LIMIT 1", [tenantId]);
  if (tRes.rows.length === 0) return { ok: false, error: "Tenant tidak ditemukan." };
  const tenant = tRes.rows[0];
  const kode = slugAman(tenant.kode_isp || tenant.nama_isp);

  const tblRes = await db.query(
    `SELECT table_name FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name = 'tenant_id'
      ORDER BY table_name`
  );

  const data = {};
  let totalBaris = 0;
  for (const row of tblRes.rows) {
    const nama = String(row.table_name || "");
    if (!/^[a-z0-9_]+$/i.test(nama)) continue;
    try {
      const r = await db.query(`SELECT * FROM "${nama}" WHERE tenant_id = $1`, [tenantId]);
      data[nama] = r.rows;
      totalBaris += r.rows.length;
    } catch (err) {
      logger.warn({ table: nama, err: err.message }, "Tabel dilewati saat backup tenant");
      data[nama] = [];
    }
  }

  const dokumen = {
    format: "bnp-tenant-backup-v1",
    exported_at: new Date().toISOString(),
    tenant: {
      id: tenant.id,
      kode_isp: tenant.kode_isp,
      nama_isp: tenant.nama_isp,
    },
    catatan:
      "Kredensial terenkripsi membutuhkan DB_ENCRYPTION_KEY yang sama saat dipulihkan. Hapus kolom id/sequence bila bentrok saat restore.",
    jumlah_baris: totalBaris,
    data,
  };

  const baseName = `tenant_${kode}_${tgl}`;
  const fileJson = path.join(dirUtama, `${baseName}.json`);
  try {
    fs.writeFileSync(fileJson, JSON.stringify(dokumen, null, 2), "utf8");
  } catch (err) {
    logger.error({ err: err.message }, "Gagal menulis backup tenant");
    return { ok: false, error: err.message };
  }

  let ukuran = 0;
  try {
    ukuran = fs.statSync(fileJson).size;
  } catch (_) {}

  let fileZip = null;
  if (!opsi.tanpaZip && IS_WIN) {
    try {
      fileZip = path.join(dirUtama, `${baseName}.zip`);
      const zipRes = await jalankanProses(
        "powershell",
        [
          "-NoProfile",
          "-Command",
          `Compress-Archive -LiteralPath '${fileJson.replace(/'/g, "''")}' -DestinationPath '${fileZip.replace(/'/g, "''")}' -Force`,
        ],
        process.env,
        60 * 1000
      );
      if (!zipRes.ok) fileZip = null;
    } catch (_) {
      fileZip = null;
    }
  }

  if (dirKedua && dirKedua !== dirUtama && pastikanFolder(dirKedua)) {
    try {
      fs.copyFileSync(fileJson, path.join(dirKedua, path.basename(fileJson)));
      if (fileZip && fs.existsSync(fileZip)) {
        fs.copyFileSync(fileZip, path.join(dirKedua, path.basename(fileZip)));
      }
    } catch (err) {
      logger.warn({ err: err.message, dirKedua }, "Gagal menyalin backup tenant ke lokasi kedua");
    }
  }

  bersihkanLama(dirUtama, retensi);
  if (dirKedua) bersihkanLama(dirKedua, retensi);

  logger.info({ tenant: tenant.id, file: fileJson, ukuran, baris: totalBaris }, "Backup tenant selesai");

  return {
    ok: true,
    tenant: { id: tenant.id, kode_isp: kode, nama_isp: tenant.nama_isp },
    file: fileJson,
    nama_file: path.basename(fileJson),
    fileZip,
    ukuran,
    jumlah_baris: totalBaris,
    tabel: Object.keys(data).length,
  };
}

function daftarBackupTenant(tenantId, kodeIsp) {
  const dirUtama = process.env.DB_BACKUP_DIR || "backup";
  const prefix = `tenant_${slugAman(kodeIsp)}_`;
  try {
    if (!fs.existsSync(dirUtama)) return [];
    return fs
      .readdirSync(dirUtama)
      .filter((n) => n.startsWith(prefix) && /\.(json|zip)$/i.test(n))
      .map((n) => {
        const st = fs.statSync(path.join(dirUtama, n));
        return { nama: n, ukuran: st.size, diubah: st.mtime.toISOString() };
      })
      .sort((a, b) => (a.diubah < b.diubah ? 1 : -1))
      .slice(0, 30);
  } catch (_) {
    return [];
  }
}

function pathBackupTenantAman(namaFile, kodeIsp) {
  const dirUtama = path.resolve(process.env.DB_BACKUP_DIR || "backup");
  const nama = path.basename(String(namaFile || ""));
  const prefix = `tenant_${slugAman(kodeIsp)}_`;
  if (!nama.startsWith(prefix) || !/\.(json|zip)$/i.test(nama)) return null;
  const full = path.resolve(dirUtama, nama);
  if (!full.startsWith(dirUtama + path.sep)) return null;
  return full;
}

function statusBackup() {
  return {
    aktif: Boolean(jadwal),
    ekspresi: process.env.DB_BACKUP_CRON || "0 2 * * *",
    lokasiUtama: process.env.DB_BACKUP_DIR || "backup",
    lokasiKedua: process.env.DB_BACKUP_DIR_2 || null,
    retensiHari: Number(process.env.DB_BACKUP_RETENTION_DAYS) || 14,
    terakhir: stateTerakhir,
  };
}

function mulaiJadwalBackup() {
  if (jadwal) return jadwal;

  if (String(process.env.DB_BACKUP_ENABLED || "true").toLowerCase() === "false") {
    logger.info("Backup otomatis dinonaktifkan lewat DB_BACKUP_ENABLED=false");
    return null;
  }

  const ekspresi = process.env.DB_BACKUP_CRON || "0 2 * * *";

  jadwal = cron.schedule(
    ekspresi,
    async () => {
      let client = null;
      try {
        // Kunci advisory agar backup tidak berjalan ganda saat multi-instance.
        const db = require("../config/db");
        client = await db.getClient();
        const lock = await client.query("SELECT pg_try_advisory_lock(hashtext($1)) AS ok", ["bnp_cron:backup-db"]);
        if (!lock.rows[0] || !lock.rows[0].ok) {
          logger.info("Backup terjadwal dilewati: instance lain sedang berjalan");
          return;
        }
        try {
          const hasil = await jalankanBackupDb();
          stateTerakhir = { saat: new Date().toISOString(), ...hasil };
        } finally {
          await client.query("SELECT pg_advisory_unlock(hashtext($1))", ["bnp_cron:backup-db"]).catch(() => {});
        }
      } catch (err) {
        stateTerakhir = { saat: new Date().toISOString(), ok: false, error: err.message };
        logger.error({ err: err.message }, "Penjadwal backup gagal");
      } finally {
        if (client) client.release();
      }
    },
    { timezone: "Asia/Jakarta" }
  );

  logger.info({ ekspresi, lokasi: process.env.DB_BACKUP_DIR || "backup" }, "Penjadwal backup database aktif");
  return jadwal;
}

module.exports = {
  jalankanBackupDb,
  jalankanBackupTenant,
  daftarBackupTenant,
  pathBackupTenantAman,
  mulaiJadwalBackup,
  statusBackup,
  cariPgDump,
};