// File: src/services/mikrotik.service.js
require('dotenv').config();
const https = require('https');
const _crypto = require('./crypto.service');

// Router MikroTik umumnya memakai sertifikat self-signed pada service www-ssl.
// Agar aplikasi tetap bisa terhubung TANPA mematikan verifikasi TLS untuk seluruh
// proses (yang membahayakan koneksi lain seperti WA gateway), toleransi sertifikat
// hanya diterapkan pada request ke router.
const TOLERANSI_SERTIFIKAT_ROUTER =
  String(process.env.MT_ALLOW_SELF_SIGNED || 'true').toLowerCase() !== 'false';

const httpsAgentRouter = new https.Agent({
  rejectUnauthorized: !TOLERANSI_SERTIFIKAT_ROUTER,
  keepAlive: true,
});

let runtimeConfig = {
  host: normalisasiUrlRestMikrotik(process.env.MT_HOST || 'http://192.168.216.1:8088/rest'),
  user: String(process.env.MT_USER || 'pandawa-api').trim(),
  pass: String(process.env.MT_PASS || '').trim(),
  isolirProfile: String(process.env.MT_ISOLIR_PROFILE || 'PROFIL-ISOLIR').trim(),
  enabled: String(process.env.MT_SYNC_ENABLED || 'true').toLowerCase() === 'true',
  // PENGAMAN PRODUKSI: Default false selama masa uji coba berdampingan dengan Apps Script lama.
  // Ubah menjadi MT_WRITE_ENABLED=true di .env jika sudah siap 100% beralih ke aplikasi ini.
  writeEnabled: String(process.env.MT_WRITE_ENABLED || 'false').toLowerCase() === 'true',
};

const circuitState = {}; // Circuit breaker per router host

function normalisasiUrlRestMikrotik(url) {
  let u = String(url || '').trim().replace(/\/+$/, '');
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = 'http://' + u;
  if (!u.endsWith('/rest')) u += '/rest';
  return u;
}

function getMikrotikConfigAktif(overrideCfg = null) {
  if (!overrideCfg) {
    return { ...runtimeConfig, pass: _crypto.decrypt(runtimeConfig.pass) };
  }
  const writeEnabledOverride =
    overrideCfg.write_enabled !== undefined
      ? overrideCfg.write_enabled
      : overrideCfg.writeEnabled;
  return {
    host: normalisasiUrlRestMikrotik(overrideCfg.host_url || overrideCfg.host || runtimeConfig.host),
    user: String(overrideCfg.api_user || overrideCfg.user || runtimeConfig.user).trim(),
    pass: String(_crypto.decrypt(overrideCfg.api_pass || overrideCfg.pass || runtimeConfig.pass) || '').trim(),
    isolirProfile: String(overrideCfg.isolir_profile || overrideCfg.isolirProfile || runtimeConfig.isolirProfile).trim(),
    enabled: overrideCfg.sync_enabled !== undefined ? Boolean(overrideCfg.sync_enabled) : runtimeConfig.enabled,
    // Mode tulis mengikuti MT_WRITE_ENABLED (default false). Override per-router
    // hanya berlaku jika nilainya benar-benar diisi secara eksplisit.
    writeEnabled:
      writeEnabledOverride !== undefined
        ? String(writeEnabledOverride).toLowerCase() === 'true'
        : runtimeConfig.writeEnabled,
  };
}

function cekCircuitBreaker(host) {
  const st = circuitState[host];
  if (!st || !st.openUntil) return { blocked: false };
  if (Date.now() < st.openUntil) {
    const sisa = Math.ceil((st.openUntil - Date.now()) / 1000);
    return { blocked: true, message: `Koneksi ke ${host} ditunda sementara (${sisa} detik) karena timeout sebelumnya.` };
  }
  delete circuitState[host];
  return { blocked: false };
}

function catatKegagalan(host) {
  const st = circuitState[host] || { fails: 0, openUntil: 0 };
  st.fails += 1;
  if (st.fails >= 3) {
    st.openUntil = Date.now() + 60 * 1000;
  }
  circuitState[host] = st;
}

function resetCircuit(host) {
  delete circuitState[host];
}

// Permintaan HTTP ke router memakai modul native agar toleransi sertifikat
// self-signed hanya berlaku untuk koneksi ke MikroTik, bukan seluruh proses.
function requestRouter(method, urlStr, headers, payload, timeoutMs) {
  return new Promise((resolve) => {
    let url;
    try {
      url = new URL(urlStr);
    } catch (e) {
      return resolve({ ok: false, error: `URL router tidak valid: ${urlStr}` });
    }

    const isHttps = url.protocol === 'https:';
    const mod = isHttps ? https : require('http');
    const bodyStr = payload ? JSON.stringify(payload) : null;

    const reqHeaders = { ...headers };
    if (bodyStr) reqHeaders['Content-Length'] = Buffer.byteLength(bodyStr);

    let selesai = false;
    const selesaiSekali = (hasil) => {
      if (selesai) return;
      selesai = true;
      resolve(hasil);
    };

    const req = mod.request(
      {
        hostname: url.hostname,
        port: url.port || (isHttps ? 443 : 80),
        path: `${url.pathname}${url.search}`,
        method,
        headers: reqHeaders,
        agent: isHttps ? httpsAgentRouter : undefined,
        rejectUnauthorized: isHttps ? !TOLERANSI_SERTIFIKAT_ROUTER : undefined,
      },
      (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          raw += chunk;
        });
        res.on('end', () => {
          let data = null;
          try {
            data = raw ? JSON.parse(raw) : null;
          } catch (_) {
            data = raw;
          }
          selesaiSekali({ statusCode: res.statusCode, ok: res.statusCode >= 200 && res.statusCode < 300, data });
        });
      }
    );

    req.setTimeout(timeoutMs, () => {
      req.destroy();
      selesaiSekali({ ok: false, error: `Timeout koneksi ke ${url.origin}`, timeout: true });
    });

    req.on('error', (err) => {
      const kode = err.code || '';
      let pesan = err.message || 'Gagal menghubungi router';
      if (kode === 'DEPTH_ZERO_SELF_SIGNED_CERT' || kode === 'SELF_SIGNED_CERT_IN_CHAIN' || kode === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE') {
        pesan = 'Sertifikat router self-signed ditolak. Set MT_ALLOW_SELF_SIGNED=true di .env atau pasang sertifikat resmi di router.';
      } else if (kode === 'ECONNREFUSED') {
        pesan = `Koneksi ditolak oleh ${url.host}. Pastikan service www-ssl aktif di router.`;
      } else if (kode === 'ENOTFOUND' || kode === 'EAI_AGAIN') {
        pesan = `Host ${url.hostname} tidak dapat ditemukan.`;
      } else if (kode === 'ETIMEDOUT') {
        pesan = `Timeout koneksi ke ${url.origin}.`;
      }
      selesaiSekali({ ok: false, error: pesan, code: kode });
    });

    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

async function panggilRestMikrotik(method, endpoint, body = null, overrideCfg = null, timeoutMs = 8000) {
  const cfg = getMikrotikConfigAktif(overrideCfg);
  if (!cfg.enabled) return { ok: false, error: 'Sinkronisasi router dinonaktifkan.' };
  if (!cfg.host || !cfg.user) return { ok: false, error: 'Konfigurasi host/user MikroTik belum lengkap.' };

  const isWriteMethod = ['PUT', 'PATCH', 'POST', 'DELETE'].includes(String(method || '').toUpperCase());
  if (isWriteMethod && !cfg.writeEnabled) {
    return {
      ok: true,
      simulated: true,
      message: 'Mode Uji Coba (Read-Only): Perubahan disimpan di database lokal tanpa mengubah router produksi.',
    };
  }

  const cb = cekCircuitBreaker(cfg.host);
  if (cb.blocked) return { ok: false, error: cb.message };

  const authHeader = 'Basic ' + Buffer.from(`${cfg.user}:${cfg.pass}`).toString('base64');

  try {
    const res = await requestRouter(
      method,
      `${cfg.host}${endpoint}`,
      {
        Authorization: authHeader,
        'Content-Type': 'application/json',
      },
      body,
      timeoutMs
    );

    if (res.timeout) {
      catatKegagalan(cfg.host);
      return { ok: false, error: res.error };
    }

    if (!res.ok) {
      catatKegagalan(cfg.host);
      const msg = (res.data && (res.data.detail || res.data.message)) || `HTTP ${res.statusCode}`;
      return { ok: false, status: res.statusCode, error: msg };
    }

    resetCircuit(cfg.host);
    return { ok: true, data: res.data };
  } catch (err) {
    catatKegagalan(cfg.host);
    return { ok: false, error: err.message };
  }
}

async function getDashboardMikrotik(overrideCfg = null) {
  const cfg = getMikrotikConfigAktif(overrideCfg);
  const [sysRes, idRes, secRes, actRes] = await Promise.all([
    panggilRestMikrotik('GET', '/system/resource', null, cfg),
    panggilRestMikrotik('GET', '/system/identity', null, cfg),
    panggilRestMikrotik('GET', '/ppp/secret', null, cfg),
    panggilRestMikrotik('GET', '/ppp/active', null, cfg),
  ]);

  if (!sysRes.ok) {
    return { status: 'offline', host: cfg.host, error: sysRes.error };
  }

  const secrets = Array.isArray(secRes.data) ? secRes.data : [];
  const actives = Array.isArray(actRes.data) ? actRes.data : [];
  const isolirCount = secrets.filter((s) => String(s.profile || '').toLowerCase() === cfg.isolirProfile.toLowerCase()).length;

  return {
    status: 'online',
    host: cfg.host,
    identity: idRes.ok && idRes.data ? idRes.data.name : '-',
    board: sysRes.data['board-name'] || '-',
    version: sysRes.data.version || '-',
    uptime: sysRes.data.uptime || '-',
    cpuLoad: sysRes.data['cpu-load'] || '0',
    freeMemoryMb: Math.round(Number(sysRes.data['free-memory'] || 0) / 1024 / 1024),
    totalMemoryMb: Math.round(Number(sysRes.data['total-memory'] || 0) / 1024 / 1024),
    pppoeTotal: secrets.length,
    pppoeOnline: actives.length,
    pppoeOffline: Math.max(0, secrets.length - actives.length),
    pppoeIsolir: isolirCount,
  };
}

async function getDaftarProfileMikrotik(overrideCfg = null) {
  const res = await panggilRestMikrotik('GET', '/ppp/profile', null, overrideCfg);
  if (!res.ok) throw new Error(res.error);
  return Array.isArray(res.data) ? res.data : [];
}

async function getDaftarSecretMikrotik(overrideCfg = null) {
  const res = await panggilRestMikrotik('GET', '/ppp/secret', null, overrideCfg);
  if (!res.ok) throw new Error(res.error);
  return Array.isArray(res.data) ? res.data : [];
}

async function getDaftarActiveMikrotik(overrideCfg = null) {
  const res = await panggilRestMikrotik('GET', '/ppp/active', null, overrideCfg);
  if (!res.ok) throw new Error(res.error);
  return Array.isArray(res.data) ? res.data : [];
}

async function syncPaketKeMikrotik({ namaPaket, rateLimit }, overrideCfg = null) {
  const cfg = getMikrotikConfigAktif(overrideCfg);
  if (!cfg.writeEnabled) {
    return { ok: true, simulated: true, message: 'Mode Uji Coba: Profile tidak diubah di MikroTik.' };
  }

  const profName = String(namaPaket || '').trim();
  if (!profName) return { ok: false, error: 'Nama profile kosong.' };

  const listRes = await panggilRestMikrotik('GET', `/ppp/profile?name=${encodeURIComponent(profName)}`, null, cfg);
  if (!listRes.ok) return listRes;

  const payload = { name: profName };
  if (rateLimit) payload['rate-limit'] = String(rateLimit).trim();

  if (Array.isArray(listRes.data) && listRes.data.length > 0) {
    const id = listRes.data[0]['.id'];
    return panggilRestMikrotik('PATCH', `/ppp/profile/${encodeURIComponent(id)}`, payload, cfg);
  }
  return panggilRestMikrotik('PUT', '/ppp/profile', payload, cfg);
}

async function syncPelangganKeMikrotik(pelanggan, overrideCfg = null) {
  const cfg = getMikrotikConfigAktif(overrideCfg);
  if (!cfg.writeEnabled) {
    return {
      ok: true,
      simulated: true,
      message: 'Mode Uji Coba Aktif: Data tersimpan lokal tanpa mengubah secret/comment MikroTik.',
    };
  }

  const username = String(pelanggan.pppoe_user || '').trim();
  if (!username) return { ok: false, skipped: true, error: 'PPPoE user kosong.' };

  const status = String(pelanggan.status || 'Aktif').trim();
  const isIsolir = status.toUpperCase() === 'ISOLIR';
  const isDisabled = status === 'Non Aktif' || status === 'Putus';
  const targetProfile = isIsolir
    ? cfg.isolirProfile
    : String(pelanggan.mikrotik_profile || pelanggan.nama_paket || 'default').trim();

  const findRes = await panggilRestMikrotik('GET', `/ppp/secret?name=${encodeURIComponent(username)}`, null, cfg);
  if (!findRes.ok) return findRes;

  const existing = Array.isArray(findRes.data) && findRes.data.length > 0 ? findRes.data[0] : null;
  const payload = {
    name: username,
    service: 'pppoe',
    profile: targetProfile,
    disabled: isDisabled ? 'true' : 'false',
    comment: `${pelanggan.kode_pelanggan || ''} - ${pelanggan.nama_pelanggan || pelanggan.nama_ktp || ''}`.trim(),
  };
  if (pelanggan.pppoe_pass) payload.password = String(_crypto.decrypt(pelanggan.pppoe_pass)).trim();

  let actionRes;
  if (existing) {
    actionRes = await panggilRestMikrotik('PATCH', `/ppp/secret/${encodeURIComponent(existing['.id'])}`, payload, cfg);
  } else {
    if (!payload.password) payload.password = 'pandawa2026';
    actionRes = await panggilRestMikrotik('PUT', '/ppp/secret', payload, cfg);
  }

  if (actionRes.ok && (isIsolir || isDisabled || existing)) {
    const actRes = await panggilRestMikrotik('GET', `/ppp/active?name=${encodeURIComponent(username)}`, null, cfg);
    if (actRes.ok && Array.isArray(actRes.data)) {
      for (const session of actRes.data) {
        await panggilRestMikrotik('DELETE', `/ppp/active/${encodeURIComponent(session['.id'])}`, null, cfg);
      }
    }
  }

  return actionRes;
}

module.exports = {
  normalisasiUrlRestMikrotik,
  getMikrotikConfigAktif,
  panggilRestMikrotik,
  getDashboardMikrotik,
  getDaftarProfileMikrotik,
  getDaftarSecretMikrotik,
  getDaftarActiveMikrotik,
  syncPaketKeMikrotik,
  syncPelangganKeMikrotik,
};