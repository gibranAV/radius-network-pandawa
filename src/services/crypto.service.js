// File: src/services/crypto.service.js
// Enkripsi simetris AES-256-GCM untuk kredensial yang HARUS bisa dibaca kembali
// (password PPPoE, password API router, token WA, password OLT).
//
// Format nilai terenkripsi:  enc:v1:<iv_b64>:<tag_b64>:<cipher_b64>
// Nilai tanpa prefix "enc:v1:" dianggap data lama (plaintext) dan tetap terbaca,
// sehingga migrasi dapat dilakukan bertahap tanpa memutus layanan.
const crypto = require("crypto");
require("dotenv").config();

const PREFIX = "enc:v1:";
const ALGO = "aes-256-gcm";

function ambilKunci() {
  const raw = String(process.env.DB_ENCRYPTION_KEY || "").trim();
  if (!raw) return null;

  let buf;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) buf = Buffer.from(raw, "hex");
  else buf = Buffer.from(raw, "base64");

  return buf.length === 32 ? buf : null;
}

function siap() {
  return ambilKunci() !== null;
}

function terenkripsi(v) {
  return typeof v === "string" && v.startsWith(PREFIX);
}

// Enkripsi nilai. Kosong/null dikembalikan apa adanya (tidak dienkripsi).
function encrypt(plain) {
  const teks = plain === null || plain === undefined ? "" : String(plain);
  if (!teks) return teks;
  if (terenkripsi(teks)) return teks; // idempoten

  const key = ambilKunci();
  if (!key) return teks; // tanpa kunci -> nilai dibiarkan apa adanya

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGO, key, iv);
  const enc = Buffer.concat([cipher.update(teks, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();

  return PREFIX + [iv.toString("base64"), tag.toString("base64"), enc.toString("base64")].join(":");
}

// Dekripsi nilai. Data lama (tanpa prefix) dikembalikan apa adanya.
function decrypt(value) {
  if (value === null || value === undefined) return value;
  const teks = String(value);
  if (!terenkripsi(teks)) return teks;

  const key = ambilKunci();
  if (!key) return teks;

  try {
    const bagian = teks.slice(PREFIX.length).split(":");
    if (bagian.length !== 3) return teks;
    const iv = Buffer.from(bagian[0], "base64");
    const tag = Buffer.from(bagian[1], "base64");
    const enc = Buffer.from(bagian[2], "base64");

    const decipher = crypto.createDecipheriv(ALGO, key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString("utf8");
  } catch (err) {
    console.error("[Crypto] Gagal mendekripsi nilai:", err.message);
    return teks;
  }
}

/**
 * Migrasi data lama: enkripsi nilai plaintext yang sudah ada di database.
 * Aman dijalankan berulang — nilai yang sudah terenkripsi dilewati.
 * Dijalankan otomatis saat startup.
 */
async function migrasiKredensial(db) {
  if (!siap()) {
    console.warn("[Crypto] DB_ENCRYPTION_KEY belum diatur — migrasi enkripsi dilewati.");
    return { total: 0 };
  }

  const daftar = [
    ["mikrotik_routers", "api_pass", "id"],
    ["wa_settings", "api_token", "id"],
    ["pelanggan", "pppoe_pass", "id"],
    ["pelanggan", "password_secret", "id"],
    ["olts", "password_enc", "id"],
  ];

  let total = 0;
  for (const [tabel, kolom, pk] of daftar) {
    try {
      const res = await db.query(
        `SELECT ${pk} AS id, ${kolom} AS nilai
           FROM ${tabel}
          WHERE ${kolom} IS NOT NULL AND ${kolom} <> ''
            AND ${kolom} NOT LIKE 'enc:v1:%'`
      );
      for (const row of res.rows) {
        const enc = encrypt(row.nilai);
        await db.query(`UPDATE ${tabel} SET ${kolom} = $1 WHERE ${pk} = $2`, [enc, row.id]);
        total++;
      }
      if (res.rows.length > 0) {
        console.log(`[Crypto] ${tabel}.${kolom}: ${res.rows.length} nilai dienkripsi`);
      }
    } catch (err) {
      // Tabel/kolom mungkin belum ada pada instalasi baru
      if (!/does not exist/.test(err.message)) {
        console.error(`[Crypto] Gagal migrasi ${tabel}.${kolom}:`, err.message);
      }
    }
  }
  if (total > 0) console.log(`[Crypto] Migrasi selesai: ${total} kredensial dienkripsi.`);
  return { total };
}

module.exports = { encrypt, decrypt, siap, terenkripsi, PREFIX, migrasiKredensial };