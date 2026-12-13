// File: src/services/mikrotik.service.js
require('dotenv').config();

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
  if (!overrideCfg) return { ...runtimeConfig, writeEnabled: false };
  return {
    host: normalisasiUrlRestMikrotik(overrideCfg.host_url || overrideCfg.host || runtimeConfig.host),
    user: String(overrideCfg.api_user || overrideCfg.user || runtimeConfig.user).trim(),
    pass: String(overrideCfg.api_pass || overrideCfg.pass || runtimeConfig.pass).trim(),
    isolirProfile: String(overrideCfg.isolir_profile || overrideCfg.isolirProfile || runtimeConfig.isolirProfile).trim(),
    enabled: overrideCfg.sync_enabled !== undefined ? Boolean(overrideCfg.sync_enabled) : runtimeConfig.enabled,
    // Kunci mode simulasi/read-only selama masa uji coba berdampingan dengan Apps Script lama
    writeEnabled: false,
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

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const authHeader = 'Basic ' + Buffer.from(`${cfg.user}:${cfg.pass}`).toString('base64');

  try {
    const res = await fetch(`${cfg.host}${endpoint}`, {
      method,
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });

    clearTimeout(timer);
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch (_) {
      data = text;
    }

    if (!res.ok) {
      const msg = (data && (data.detail || data.message)) || `HTTP ${res.status}`;
      return { ok: false, status: res.status, error: msg };
    }

    resetCircuit(cfg.host);
    return { ok: true, data };
  } catch (err) {
    clearTimeout(timer);
    catatKegagalan(cfg.host);
    const pesan = err.name === 'AbortError' ? `Timeout koneksi ke ${cfg.host}` : err.message;
    return { ok: false, error: pesan };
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
  if (pelanggan.pppoe_pass) payload.password = String(pelanggan.pppoe_pass).trim();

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