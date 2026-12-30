const path = require("path");
const fs = require("fs");
const pino = require("pino");
const QRCode = require("qrcode");
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
} = require("@whiskeysockets/baileys");
const db = require("../config/db");
const _crypto = require("./crypto.service");

const AUTH_DIR = path.join(__dirname, "..", "..", "auth_info_baileys");

// Sesi Linked Device (Baileys) hanya satu per proses. Tentukan tenant
// pemiliknya agar pesan tenant lain tidak ikut terkirim dari nomor WA
// yang salah. Tenant lain tetap bisa memakai provider Fonnte/Wablas.
const WA_SESSION_TENANT_ID = Math.max(1, Number(process.env.WA_SESSION_TENANT_ID || 1));

const DEFAULT_TEMPLATES = [
  {
    kode: "TPL-01",
    kategori: "Maintenance",
    judul: "Pemberitahuan Maintenance Terjadwal",
    isi_pesan:
      "Halo Bapak/Ibu *{nama}*,\n\nKami dari *{nama_isp}* menginformasikan akan dilakukan *Maintenance / Pemeliharaan Jaringan* pada jalur *{odp}* untuk meningkatkan stabilitas dan kualitas koneksi internet Anda.\n\n• ID Pelanggan: {id}\n• Jadwal: Malam ini, Pukul 01.00 – 04.00 WIB\n• Dampak: Koneksi internet akan mengalami jeda sementara\n\nLayanan akan kembali normal secara otomatis setelah pemeliharaan selesai. Mohon maaf atas ketidaknyamanannya.\n\nSalam hangat,\n*Tim NOC – {nama_isp}*",
  },
  {
    kode: "TPL-02",
    kategori: "Gangguan",
    judul: "Informasi Gangguan Massal (Fiber Optic Cut)",
    isi_pesan:
      "Selamat pagi/siang Bapak/Ibu *{nama}*,\n\nKami informasikan bahwa saat ini sedang terjadi gangguan jaringan (*Fiber Optic Cut*) pada jalur distribusi *{odp}* yang berdampak pada koneksi internet di lokasi Anda.\n\nTim teknisi lapangan *{nama_isp}* sedang berada di lokasi untuk proses penyambungan dan normalisasi jalur. Kami akan segera memberikan pembaruan setelah jaringan kembali normal.\n\nTerima kasih atas pengertian dan kesabaran Anda.\n*Customer Care – {nama_isp}*",
  },
  {
    kode: "TPL-03",
    kategori: "Gangguan",
    judul: "Pemberitahuan Jaringan Kembali Normal",
    isi_pesan:
      "Halo Bapak/Ibu *{nama}*,\n\nProses perbaikan jaringan pada jalur *{odp}* telah selesai dilakukan dan layanan internet *{nama_isp}* kini telah *KEMBALI NORMAL*.\n\nApabila koneksi di perangkat Anda masih belum terhubung, silakan lakukan *restart* (matikan dan nyalakan kembali) modem/router selama 1 menit. Jika masih terkendala, silakan balas pesan ini.\n\nTerima kasih atas kesetiaan Anda.\n*Support NOC – {nama_isp}*",
  },
  {
    kode: "TPL-04",
    kategori: "Tagihan",
    judul: "Pengingat Tagihan Layanan Bulanan",
    isi_pesan:
      "Halo Bapak/Ibu *{nama}*,\n\nTerima kasih telah mempercayakan kebutuhan internet Anda kepada *{nama_isp}*. Berikut rincian tagihan layanan Anda bulan ini:\n\n• Nomor Invoice: *{no_invoice}*\n• ID / PPPoE: *{secret}*\n• Paket Layanan: *{paket}*\n• Total Tagihan: *{harga}*\n• Jatuh Tempo: *{jatuh_tempo}*\n\nMohon melakukan pembayaran sebelum tanggal jatuh tempo agar layanan internet tetap aktif tanpa terisolir. Abaikan pesan ini apabila Anda sudah melakukan pembayaran.\n\nTerima kasih.\n*Admin Billing – {nama_isp}*",
  },
  {
    kode: "TPL-05",
    kategori: "Tagihan",
    judul: "Pemberitahuan Isolir Sementara (H+1)",
    isi_pesan:
      "Yth. Bapak/Ibu *{nama}*,\n\nKami informasikan bahwa layanan internet *{nama_isp}* Anda ({secret} – Paket {paket}) saat ini berstatus *ISOLIR SEMENTARA* karena tagihan (*{no_invoice}*) sebesar *{harga}* telah melewati batas jatuh tempo.\n\nSilakan lakukan pembayaran dan kirimkan bukti transfer ke nomor ini agar koneksi internet Anda dapat segera diaktifkan kembali.\n\nTerima kasih atas kerja samanya.\n*Admin Billing – {nama_isp}*",
  },
  {
    kode: "TPL-06",
    kategori: "Tagihan",
    judul: "Konfirmasi Pembayaran Lunas",
    isi_pesan:
      "Halo Bapak/Ibu *{nama}*,\n\nPembayaran tagihan internet *{nama_isp}* Anda telah kami terima dengan rincian:\n\n• Nomor Invoice: *{no_invoice}*\n• ID Pelanggan: *{id}*\n• Paket: *{paket}*\n• Nominal: *{harga}*\n• Status: *LUNAS ✅*\n\nTerima kasih telah melakukan pembayaran tepat waktu. Selamat menikmati layanan internet cepat dan stabil dari kami!\n\n*Admin Billing – {nama_isp}*",
  },
  {
    kode: "TPL-07",
    kategori: "Layanan",
    judul: "Konfirmasi Aktivasi Pemasangan Baru (PSB)",
    isi_pesan:
      "Selamat bergabung di keluarga besar *{nama_isp}*, Bapak/Ibu *{nama}*!\n\nInstalasi layanan internet Anda telah selesai dan resmi aktif:\n• ID Pelanggan: *{id}*\n• Akun PPPoE: *{secret}*\n• Paket Layanan: *{paket}* ({harga}/bulan)\n• Tanggal Aktivasi: *{tanggal_aktivasi}*\n• Titik ODP: {odp} (Port {port})\n\nSimpan nomor resmi ini untuk layanan bantuan teknis dan informasi tagihan. Selamat berselancar di dunia maya!\n\n*Tim Teknis & Admin – {nama_isp}*",
  },
  {
    kode: "TPL-08",
    kategori: "Promo & Info",
    judul: "Penawaran Spesial Upgrade Kecepatan Paket",
    isi_pesan:
      "Halo Bapak/Ibu *{nama}*,\n\nSebagai bentuk apresiasi kepada pelanggan setia *{nama_isp}* pada paket *{paket}*, kami menghadirkan penawaran spesial *UPGRADE KECEPATAN INTERNET* dengan *GRATIS Biaya Pemasangan/Migrasi*.\n\nNikmati pengalaman streaming 4K, meeting online, dan gaming yang jauh lebih lancar untuk seluruh keluarga di rumah. Balas pesan ini untuk mendapatkan daftar pilihan paket upgrade!\n\n*Marketing – {nama_isp}*",
  },
];

// State runtime Baileys & Worker.
// Sesi Linked Device disimpan PER TENANT agar setiap ISP bisa menautkan
// nomor WhatsApp-nya sendiri tanpa saling menimpa.
const sesiWa = new Map(); // tenantId -> { sock, state, starting, authDir }
let isWorkerRunning = false;
let workerTimer = null;

function stateDefaultWa() {
  return {
    status: "DISCONNECTED", // DISCONNECTED | CONNECTING | QR_READY | CONNECTED
    qrDataUrl: "",
    phoneNumber: "",
    pushName: "",
    lastError: "",
  };
}

// Tenant 1 tetap memakai folder lama agar sesi yang sudah tertaut tidak
// perlu scan QR ulang; tenant lain memakai subfolder sendiri.
function authDirTenant(tenantId) {
  const id = Number(tenantId) || 1;
  return id === 1 ? AUTH_DIR : path.join(AUTH_DIR, `tenant-${id}`);
}

function sesiWaTenant(tenantId) {
  const id = Number(tenantId) || 1;
  if (!sesiWa.has(id)) {
    sesiWa.set(id, { sock: null, state: stateDefaultWa(), starting: false, authDir: authDirTenant(id) });
  }
  return sesiWa.get(id);
}

function formatPhoneIndo(hp) {
  let digits = String(hp || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("0")) digits = "62" + digits.slice(1);
  else if (digits.startsWith("8")) digits = "62" + digits;
  return digits;
}

// ================= 1. DATABASE INIT & SEED =================
async function ensureBroadcastTablesAndSeed() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS wa_templates (
      id SERIAL PRIMARY KEY,
      tenant_id INTEGER NOT NULL DEFAULT 1,
      kode_template VARCHAR(30) NOT NULL,
      kategori VARCHAR(60) NOT NULL DEFAULT 'Layanan',
      judul VARCHAR(200) NOT NULL,
      isi_pesan TEXT NOT NULL,
      updated_at TIMESTAMP DEFAULT NOW()
    );
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS wa_settings (
      id SERIAL PRIMARY KEY,
      tenant_id INTEGER NOT NULL DEFAULT 1,
      provider VARCHAR(30) NOT NULL DEFAULT 'LINKED_DEVICE',
      api_url VARCHAR(255) DEFAULT '',
      api_token VARCHAR(255) DEFAULT '',
      delay_min INTEGER NOT NULL DEFAULT 30,
      delay_max INTEGER NOT NULL DEFAULT 60,
      updated_at TIMESTAMP DEFAULT NOW()
    );
  `);

  // Kolom pengaturan pengingat otomatis (migrasi aman untuk database lama)
  await db.query(`
    ALTER TABLE wa_settings
      ADD COLUMN IF NOT EXISTS reminder_aktif BOOLEAN DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS reminder_hari_sebelum INTEGER DEFAULT 3,
      ADD COLUMN IF NOT EXISTS reminder_jam_mulai INTEGER DEFAULT 9,
      ADD COLUMN IF NOT EXISTS reminder_jam_selesai INTEGER DEFAULT 16,
      ADD COLUMN IF NOT EXISTS reminder_batas_harian INTEGER DEFAULT 50,
      ADD COLUMN IF NOT EXISTS reminder_terakhir_jalan DATE
  `);

  // ============================================================
  // MIGRASI MULTI-TENANT UNTUK TABEL WHATSAPP
  // Sebelumnya wa_settings bersifat singleton (id = 1) dan wa_templates
  // maupun wa_queue tidak memiliki tenant_id. Migrasi berikut aman
  // dijalankan berulang dan mempertahankan data lama sebagai tenant 1.
  // ============================================================

  // wa_settings: jadikan per-tenant
  await db.query(`
    ALTER TABLE wa_settings ADD COLUMN IF NOT EXISTS tenant_id INTEGER;
    UPDATE wa_settings SET tenant_id = 1 WHERE tenant_id IS NULL;
    ALTER TABLE wa_settings ALTER COLUMN tenant_id SET DEFAULT 1;
    ALTER TABLE wa_settings ALTER COLUMN tenant_id SET NOT NULL;
    ALTER TABLE wa_settings ALTER COLUMN id DROP DEFAULT;
  `);
  await db.query(`CREATE SEQUENCE IF NOT EXISTS wa_settings_id_seq`);
  await db.query(`
    ALTER TABLE wa_settings ALTER COLUMN id SET DEFAULT nextval('wa_settings_id_seq');
    SELECT setval('wa_settings_id_seq', GREATEST((SELECT COALESCE(MAX(id), 0) FROM wa_settings), 1));
  `);
  await db.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_wa_settings_tenant ON wa_settings (tenant_id)`);

  // wa_templates: unik per tenant, bukan global
  await db.query(`
    ALTER TABLE wa_templates ADD COLUMN IF NOT EXISTS tenant_id INTEGER;
    UPDATE wa_templates SET tenant_id = 1 WHERE tenant_id IS NULL;
    ALTER TABLE wa_templates ALTER COLUMN tenant_id SET DEFAULT 1;
    ALTER TABLE wa_templates ALTER COLUMN tenant_id SET NOT NULL;
    ALTER TABLE wa_templates DROP CONSTRAINT IF EXISTS wa_templates_kode_template_key;
  `);
  await db.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_wa_templates_tenant_kode
      ON wa_templates (tenant_id, kode_template)
  `);

  // wa_queue: tambahkan tenant_id agar antrean terpisah per ISP
  await db.query(`
    ALTER TABLE wa_queue ADD COLUMN IF NOT EXISTS tenant_id INTEGER;
    UPDATE wa_queue SET tenant_id = 1 WHERE tenant_id IS NULL;
    ALTER TABLE wa_queue ALTER COLUMN tenant_id SET DEFAULT 1;
    ALTER TABLE wa_queue ALTER COLUMN tenant_id SET NOT NULL;
  `);
  await db.query(`
    CREATE INDEX IF NOT EXISTS idx_wa_queue_tenant_status
      ON wa_queue (tenant_id, status, id)
  `);

  // Dukungan media gambar (mis. kwitansi JPEG) pada antrean WA.
  await db.query(`
    ALTER TABLE wa_queue
      ADD COLUMN IF NOT EXISTS media_data TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS media_type VARCHAR(40) DEFAULT ''
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS wa_reminder_log (
      id SERIAL PRIMARY KEY,
      tenant_id INTEGER NOT NULL DEFAULT 1,
      pelanggan_id INTEGER NOT NULL,
      billing_id INTEGER,
      periode VARCHAR(20) DEFAULT '',
      jenis VARCHAR(30) DEFAULT 'PENGINGAT',
      no_hp VARCHAR(40) DEFAULT '',
      status VARCHAR(20) DEFAULT 'DIKIRIM',
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  await db.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_reminder_unik
      ON wa_reminder_log (tenant_id, pelanggan_id, periode, jenis)
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS wa_queue (
      id SERIAL PRIMARY KEY,
      tenant_id INTEGER NOT NULL DEFAULT 1,
      pelanggan_id INTEGER NULL,
      nama_penerima VARCHAR(150) DEFAULT '',
      no_hp VARCHAR(40) NOT NULL,
      pesan TEXT NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
      provider_used VARCHAR(30) DEFAULT '',
      error_msg TEXT DEFAULT '',
      created_at TIMESTAMP DEFAULT NOW(),
      sent_at TIMESTAMP NULL
    );
  `);

  await db.query(`
    INSERT INTO wa_settings (tenant_id, provider, delay_min, delay_max)
    VALUES (1, 'LINKED_DEVICE', 30, 60)
    ON CONFLICT (tenant_id) DO NOTHING;
  `);

  const countRes = await db.query("SELECT COUNT(*)::int AS total FROM wa_templates WHERE tenant_id = 1");
  if (countRes.rows[0].total === 0) {
    await resetDefaultTemplates(1);
  }

  // Sambungkan ulang sesi Linked Device yang sudah pernah ditautkan, per tenant.
  try {
    const daftarSesi = await db.query(
      "SELECT tenant_id FROM wa_settings WHERE UPPER(provider) = 'LINKED_DEVICE'"
    );
    for (const baris of daftarSesi.rows) {
      const tid = Number(baris.tenant_id) || 1;
      if (fs.existsSync(authDirTenant(tid))) {
        connectLinkedDevice(tid).catch((err) =>
          console.error(`[WA Auto-Connect tenant ${tid}]:`, err.message)
        );
      }
    }
  } catch (err) {
    console.error("[WA Auto-Connect]:", err.message);
  }

  startQueueWorker();
}

async function resetDefaultTemplates(tenantId = 1) {
  // Nama ISP diambil dari pengaturan tenant agar template otomatis mengikuti
  // identitas yang diisi di menu Pengaturan, bukan teks tetap.
  let namaIsp = "Pandawa Network Solution";
  try {
    const { getBranding } = require("./tenant.service");
    const b = await getBranding(tenantId);
    if (b && b.nama_isp) namaIsp = b.nama_isp;
  } catch (_) {
    /* gunakan nama bawaan bila pengaturan belum tersedia */
  }

  // Hanya hapus template milik tenant ini, agar tenant lain tidak terpengaruh
  await db.query("DELETE FROM wa_templates WHERE tenant_id = $1", [tenantId]);
  for (const tpl of DEFAULT_TEMPLATES) {
    const isi = String(tpl.isi_pesan).split("{nama_isp}").join(namaIsp);
    await db.query(
      `INSERT INTO wa_templates (tenant_id, kode_template, kategori, judul, isi_pesan, updated_at)
       VALUES ($1, $2, $3, $4, $5, NOW())`,
      [tenantId, tpl.kode, tpl.kategori, tpl.judul, isi]
    );
  }
}

// Terapkan nama ISP terbaru pada template tenant yang MASIH memakai nama lama.
// Dipanggil saat identitas ISP disimpan di menu Pengaturan.
async function sinkronNamaIspTemplate(namaLama, namaBaru, tenantId = 1) {
  if (!namaBaru) return 0;
  const hasil = await db.query(
    `UPDATE wa_templates
        SET isi_pesan = REPLACE(isi_pesan, $1, $2),
            updated_at = NOW()
      WHERE tenant_id = $3
        AND isi_pesan LIKE '%' || $1 || '%'`,
    [namaLama || "Pandawa Network Solution", namaBaru, tenantId]
  );
  return hasil.rowCount;
}

async function getWaSettings(tenantId = 1) {
  const res = await db.query("SELECT * FROM wa_settings WHERE tenant_id = $1 LIMIT 1", [tenantId]);
  if (res.rows.length > 0) {
    const row = { ...res.rows[0] };
    // Token di database terenkripsi; kembalikan nilai asli ke pemakai internal
    row.api_token = _crypto.decrypt(row.api_token || "");
    return row;
  }
  return {
    id: 1,
    tenant_id: tenantId,
    provider: "LINKED_DEVICE",
    api_url: "",
    api_token: "",
    delay_min: 30,
    delay_max: 60,
    reminder_aktif: false,
    reminder_hari_sebelum: 3,
    reminder_jam_mulai: 9,
    reminder_jam_selesai: 16,
    reminder_batas_harian: 50,
  };
}

// ================= 2. DRIVER LINKED DEVICE (BAILEYS) =================
async function connectLinkedDevice(tenantId = WA_SESSION_TENANT_ID) {
  const id = Number(tenantId) || 1;
  const s = sesiWaTenant(id);

  if (s.starting) return s.state;
  if (s.sock && s.state.status === "CONNECTED") return s.state;

  s.starting = true;
  s.state.status = "CONNECTING";
  s.state.lastError = "";

  try {
    if (!fs.existsSync(s.authDir)) {
      fs.mkdirSync(s.authDir, { recursive: true });
    }
    const { state, saveCreds } = await useMultiFileAuthState(s.authDir);
    const { version } = await fetchLatestBaileysVersion();

    const sock = makeWASocket({
      version,
      auth: state,
      logger: pino({ level: "silent" }),
      printQRInTerminal: false,
      browser: ["Pandawa Network NOC", "Chrome", "124.0.0"],
      syncFullHistory: false,
    });
    s.sock = sock;

    sock.ev.on("creds.update", saveCreds);

    sock.ev.on("connection.update", async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        try {
          s.state.qrDataUrl = await QRCode.toDataURL(qr, { width: 280, margin: 2 });
          s.state.status = "QR_READY";
        } catch (e) {
          s.state.lastError = "Gagal merender QR Code: " + e.message;
        }
      }

      if (connection === "open") {
        const rawId = sock?.user?.id || "";
        s.state.status = "CONNECTED";
        s.state.qrDataUrl = "";
        s.state.phoneNumber = rawId.split(":")[0].split("@")[0];
        s.state.pushName = sock?.user?.name || "Admin";
        s.state.lastError = "";
        console.log(`[WA tenant ${id}] Terhubung sebagai ${s.state.pushName} (${s.state.phoneNumber})`);
      }

      if (connection === "close") {
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
        s.state.status = "DISCONNECTED";
        s.state.qrDataUrl = "";
        s.sock = null;

        if (!shouldReconnect) {
          console.log(`[WA tenant ${id}] Perangkat di-logout dari HP. Menghapus sesi lokal...`);
          fs.rmSync(s.authDir, { recursive: true, force: true });
          s.state.phoneNumber = "";
          s.state.pushName = "";
        } else {
          const cfg = await getWaSettings(id).catch(() => ({ provider: "LINKED_DEVICE" }));
          if (cfg.provider === "LINKED_DEVICE") {
            setTimeout(() => connectLinkedDevice(id).catch(() => {}), 4000);
          }
        }
      }
    });
  } catch (err) {
    s.state.status = "DISCONNECTED";
    s.state.lastError = err.message;
  } finally {
    s.starting = false;
  }

  return s.state;
}

async function logoutLinkedDevice(tenantId = WA_SESSION_TENANT_ID) {
  const s = sesiWaTenant(tenantId);
  try {
    if (s.sock) {
      await s.sock.logout().catch(() => {});
      s.sock.end?.();
      s.sock = null;
    }
  } catch (_) {}

  if (fs.existsSync(s.authDir)) {
    fs.rmSync(s.authDir, { recursive: true, force: true });
  }
  s.state = stateDefaultWa();
  return s.state;
}

function getDeviceStatus(tenantId = WA_SESSION_TENANT_ID) {
  return { ...sesiWaTenant(tenantId).state };
}

// ================= 3. PENGIRIMAN MULTI-PROVIDER =================
async function dispatchSingleMessage(noHpRaw, pesan, tenantId = 1) {
  const phone = formatPhoneIndo(noHpRaw);
  if (!phone) throw new Error("Nomor WhatsApp tidak valid atau kosong.");

  const cfg = await getWaSettings(tenantId);
  const provider = String(cfg.provider || "LINKED_DEVICE").toUpperCase();

  if (provider === "LINKED_DEVICE") {
    const s = sesiWaTenant(tenantId);
    if (!s.sock || s.state.status !== "CONNECTED") {
      throw new Error("Perangkat WA belum tertaut (Disconnected). Silakan scan QR di menu Pengaturan Gateway.");
    }
    const jid = `${phone}@s.whatsapp.net`;
    await s.sock.sendMessage(jid, { text: String(pesan) });
    return { ok: true, provider: "LINKED_DEVICE" };
  }

  if (provider === "FONNTE") {
    if (!cfg.api_token) throw new Error("API Token Fonnte belum diisi di Pengaturan Gateway.");
    const url = cfg.api_url?.trim() || "https://api.fonnte.com/send";
    const resp = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: cfg.api_token.trim(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        target: phone,
        message: String(pesan),
        countryCode: "62",
      }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || data.status === false) {
      throw new Error(data.reason || data.detail || `Fonnte HTTP ${resp.status}`);
    }
    return { ok: true, provider: "FONNTE" };
  }

  if (provider === "WABLAS") {
    if (!cfg.api_token || !cfg.api_url) {
      throw new Error("Server URL & API Token Wablas wajib diisi di Pengaturan Gateway.");
    }
    const baseUrl = cfg.api_url.trim().replace(/\/+$/, "");
    const endpoint = baseUrl.includes("/api/") ? baseUrl : `${baseUrl}/api/send-message`;
    const resp = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: cfg.api_token.trim(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        phone,
        message: String(pesan),
      }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || data.status === false) {
      throw new Error(data.message || `Wablas HTTP ${resp.status}`);
    }
    return { ok: true, provider: "WABLAS" };
  }

  throw new Error("Mode MANUAL_WAME aktif. Pengiriman otomatis dinonaktifkan.");
}

function parseDataUrlGambar(dataUrl) {
  const m = String(dataUrl || "").match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,(.+)$/i);
  if (!m) throw new Error("Format gambar tidak valid (harus data URL JPEG/PNG/WEBP base64).");
  const mime = m[1].toLowerCase() === "image/jpg" ? "image/jpeg" : m[1].toLowerCase();
  const buffer = Buffer.from(m[2], "base64");
  if (!buffer.length) throw new Error("Gambar kosong.");
  return { mime, buffer };
}

async function dispatchSingleImage(noHpRaw, imageDataUrl, caption = "", tenantId = 1) {
  const phone = formatPhoneIndo(noHpRaw);
  if (!phone) throw new Error("Nomor WhatsApp tidak valid atau kosong.");
  const { mime, buffer } = parseDataUrlGambar(imageDataUrl);

  const cfg = await getWaSettings(tenantId);
  const provider = String(cfg.provider || "LINKED_DEVICE").toUpperCase();

  if (provider === "LINKED_DEVICE") {
    const s = sesiWaTenant(tenantId);
    if (!s.sock || s.state.status !== "CONNECTED") {
      throw new Error("Perangkat WA belum tertaut (Disconnected). Silakan scan QR di menu Pengaturan Gateway.");
    }
    const jid = `${phone}@s.whatsapp.net`;
    await s.sock.sendMessage(jid, { image: buffer, mimetype: mime, caption: String(caption || "") });
    return { ok: true, provider: "LINKED_DEVICE" };
  }

  if (provider === "FONNTE") {
    if (!cfg.api_token) throw new Error("API Token Fonnte belum diisi di Pengaturan Gateway.");
    const url = cfg.api_url?.trim() || "https://api.fonnte.com/send";
    const form = new FormData();
    form.append("target", phone);
    form.append("message", String(caption || ""));
    form.append("countryCode", "62");
    form.append("file", new Blob([buffer], { type: mime }), "kwitansi.jpg");
    const resp = await fetch(url, {
      method: "POST",
      headers: { Authorization: cfg.api_token.trim() },
      body: form,
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || data.status === false) {
      throw new Error(data.reason || data.detail || `Fonnte HTTP ${resp.status}`);
    }
    return { ok: true, provider: "FONNTE" };
  }

  if (provider === "WABLAS") {
    if (!cfg.api_token || !cfg.api_url) {
      throw new Error("Server URL & API Token Wablas wajib diisi di Pengaturan Gateway.");
    }
    const baseUrl = cfg.api_url.trim().replace(/\/+$/, "");
    const endpoint = baseUrl.includes("/api/") ? baseUrl : `${baseUrl}/api/send-image`;
    const resp = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: cfg.api_token.trim(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ phone, image: imageDataUrl, caption: String(caption || "") }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || data.status === false) {
      throw new Error(data.message || `Wablas HTTP ${resp.status}`);
    }
    return { ok: true, provider: "WABLAS" };
  }

  throw new Error("Mode MANUAL_WAME aktif. Pengiriman otomatis dinonaktifkan.");
}

// ================= 4. WORKER ANTREAN ANTI-SPAM (RANDOM DELAY) =================
async function enqueueMessages(items, tenantId = 1) {
  if (!Array.isArray(items) || items.length === 0) return 0;
  let inserted = 0;
  for (const item of items) {
    const phone = formatPhoneIndo(item.no_hp);
    if (!phone || !item.pesan) continue;
    await db.query(
      `INSERT INTO wa_queue (pelanggan_id, tenant_id, nama_penerima, no_hp, pesan, media_data, media_type, status, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'PENDING', NOW())`,
      [
        item.pelanggan_id || null,
        tenantId,
        String(item.nama || ""),
        phone,
        String(item.pesan),
        String(item.media_data || ""),
        String(item.media_type || ""),
      ]
    );
    inserted++;
  }
  triggerWorkerImmediately();
  return inserted;
}

function triggerWorkerImmediately() {
  if (!isWorkerRunning) {
    if (workerTimer) clearTimeout(workerTimer);
    workerTimer = setTimeout(processNextQueueItem, 300);
  }
}

function startQueueWorker() {
  if (workerTimer) clearTimeout(workerTimer);
  workerTimer = setTimeout(processNextQueueItem, 3000);
}

async function processNextQueueItem() {
  if (isWorkerRunning) return;
  isWorkerRunning = true;

  let nextDelayMs = 5000;

  try {
    const qRes = await db.query(
      "SELECT * FROM wa_queue WHERE status = 'PENDING' ORDER BY id ASC LIMIT 1"
    );

    if (qRes.rows.length === 0) {
      nextDelayMs = 4000;
    } else {
      const job = qRes.rows[0];
      // Setiap pesan memakai pengaturan gateway milik tenant pengirimnya,
      // bukan selalu tenant 1.
      const cfg = await getWaSettings(job.tenant_id || 1);
      const provider = String(cfg.provider || "LINKED_DEVICE").toUpperCase();

      if (provider === "MANUAL_WAME") {
        nextDelayMs = 10000;
      } else if (provider === "LINKED_DEVICE" && sesiWaTenant(job.tenant_id).state.status !== "CONNECTED") {
        nextDelayMs = 6000;
      } else {
        try {
          let sentRes;
          let catatanFallback = "";
          if (job.media_data) {
            try {
              sentRes = await dispatchSingleImage(job.no_hp, job.media_data, job.pesan, job.tenant_id || 1);
            } catch (imgErr) {
              // Fallback: kirim ringkasan teks bila gambar ditolak gateway.
              sentRes = await dispatchSingleMessage(job.no_hp, job.pesan, job.tenant_id || 1);
              catatanFallback = `Fallback teks: ${imgErr.message}`;
            }
          } else {
            sentRes = await dispatchSingleMessage(job.no_hp, job.pesan, job.tenant_id || 1);
          }
          await db.query(
            `UPDATE wa_queue
             SET status = 'SENT', provider_used = $1, sent_at = NOW(), error_msg = $2
             WHERE id = $3`,
            [sentRes.provider, catatanFallback, job.id]
          );
        } catch (sendErr) {
          await db.query(
            `UPDATE wa_queue
             SET status = 'FAILED', provider_used = $1, error_msg = $2
             WHERE id = $3`,
            [provider, sendErr.message, job.id]
          );
        }

        // Hitung jeda acak (random delay) dalam milidetik.
        // Default 30–60 detik: lebih lambat namun jauh lebih aman untuk
        // nomor WhatsApp pribadi (Linked Device) agar tidak diblokir.
        const minSec = Math.max(5, Number(cfg.delay_min) || 30);
        const maxSec = Math.max(minSec, Number(cfg.delay_max) || 60);
        const randomSec = Math.floor(Math.random() * (maxSec - minSec + 1)) + minSec;
        nextDelayMs = randomSec * 1000;
      }
    }
  } catch (err) {
    console.error("[WA Queue Worker Error]:", err.message);
    nextDelayMs = 8000;
  } finally {
    isWorkerRunning = false;
    workerTimer = setTimeout(processNextQueueItem, nextDelayMs);
  }
}

module.exports = {
  ensureBroadcastTablesAndSeed,
  resetDefaultTemplates,
  sinkronNamaIspTemplate,
  getWaSettings,
  connectLinkedDevice,
  logoutLinkedDevice,
  getDeviceStatus,
  dispatchSingleMessage,
  dispatchSingleImage,
  enqueueMessages,
};