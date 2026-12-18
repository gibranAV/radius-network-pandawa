// File: public/js/routers.js (MODUL NAS ROUTER MIKROTIK)

async function loadRouters() {
  try {
    const res = await apiFetch("/api/mikrotik/routers");
    allRouters = res.data || res.routers || res || [];
    renderRoutersTable();
  } catch (err) {
    showToast(err.message, "error");
  }
}

function renderRoutersTable() {
  const tbody = document.getElementById("routers-tbody");
  if (!tbody) return;

  const q = (document.getElementById("search-routers")?.value || "").toLowerCase().trim();
  const filtered = (allRouters || []).filter((r) => {
    if (!q) return true;
    return (
      String(r.nama_router || "").toLowerCase().includes(q) ||
      String(r.host_url || "").toLowerCase().includes(q) ||
      String(r.api_user || r.username || "").toLowerCase().includes(q) ||
      String(r.isolir_profile || "").toLowerCase().includes(q)
    );
  });

  const infoEl = document.getElementById("info-jumlah-routers");
  if (infoEl) infoEl.textContent = `${filtered.length} router`;

  tbody.innerHTML =
    filtered
      .map((r) => {
        const safeJson = JSON.stringify(r).replace(/'/g, "&#39;");
        const isActive = r.sync_enabled !== false;
        const statusKoneksi = String(r.status_koneksi || "").toLowerCase();
        const badgeStatus = isActive
          ? statusKoneksi === "offline"
            ? "bg-danger"
            : statusKoneksi === "online"
            ? "bg-success"
            : "bg-secondary"
          : "bg-secondary";
        const statusText = isActive
          ? statusKoneksi === "offline"
            ? "Offline"
            : statusKoneksi === "online"
            ? "Online"
            : "Belum Dicek"
          : "Nonaktif";
        const infoStatus = r.last_checked
          ? `<div class="small text-muted-custom mt-1">Cek terakhir: ${new Date(r.last_checked).toLocaleString("id-ID")}${r.latency_ms ? " • " + r.latency_ms + " ms" : ""}</div>`
          : "";

        return `
      <tr>
        <td class="mob-card-head">
          <div class="d-flex align-items-center justify-content-between gap-2">
            <div class="d-flex align-items-center gap-2">
              <span class="fw-700">${r.nama_router || "-"}</span>
              ${r.is_primary ? '<span class="badge bg-primary-soft text-primary rounded-pill" style="font-size:0.7rem;">Primary</span>' : ""}
            </div>
            <span class="badge ${badgeStatus} rounded-pill d-lg-none">${statusText}</span>
          </div>
        </td>
        <td class="mono-num text-link-blue mob-span-2" data-label="Host REST API">
          <span class="fw-600">${r.host_url || "-"}</span>
        </td>
        <td class="mono-num" data-label="User API">
          <span class="fw-600">${r.api_user || r.username || "-"}</span>
        </td>
        <td data-label="Profile Isolir">
          <span class="badge bg-rose-soft text-rose rounded-pill">${r.isolir_profile || "PROFIL-ISOLIR"}</span>
        </td>
        <td class="mono-num" data-label="Total Klien">
          <span class="fw-600">${r.jumlah_pelanggan ?? r.total_klien ?? 0}</span> <small class="text-muted-custom">klien</small>
        </td>
        <td class="d-none d-lg-table-cell" data-label="Status">
          <span class="badge ${badgeStatus} rounded-pill">${statusText}</span>
          ${infoStatus}
        </td>
        <td class="mob-card-actions text-end">
          <div class="mob-btn-group d-inline-flex justify-content-end gap-1">
            <button type="button" class="btn btn-act-edit btn-act-icon" title="Edit Router" onclick='openRouterForm(${safeJson})'>
              <i class="bi bi-pencil-square"></i><span class="d-lg-none">Edit</span>
            </button>
          </div>
        </td>
      </tr>`;
      })
      .join("") || '<tr class="empty-row"><td colspan="7" class="text-center py-4 text-muted-custom">Belum ada NAS Router MikroTik yang terdaftar.</td></tr>';
}

function openRouterForm(r = null) {
  const container = document.getElementById("router-form-container");
  if (!container) return;

  const isPrimaryVal = r ? (r.is_primary ? "true" : "false") : "true";

  container.innerHTML = `
    <div class="inline-form-card shadow-sm">
      <div class="inline-form-header pb-3 mb-4 border-bottom">
        <div>
          <h6 class="inline-form-title mb-0">${r ? `Edit NAS Router: ${r.nama_router}` : "Tambah NAS Router MikroTik"}</h6>
          <small class="text-muted-custom">Konfigurasi koneksi REST API, kredensial autentikasi, dan profil isolir otomatis</small>
        </div>
        <button type="button" class="btn-close-inline" title="Tutup" aria-label="Tutup" onclick="closeInlineForm('router-form-container')"><i class="bi bi-x-lg"></i><span class="d-none d-sm-inline">Tutup</span></button>
      </div>

      <form id="form-router" class="psb-unified-form">
        <!-- BAGIAN 1: IDENTITAS ROUTER & ENDPOINT REST API (GRID SIMETRIS 3 KOLOM) -->
        <div class="p-3 p-md-4 rounded-3 border bg-body-tertiary mb-4">
          <div class="d-flex align-items-center gap-2 pb-2 mb-3 border-bottom">
            <span class="badge bg-primary-soft text-primary rounded-2 px-2 py-1"><i class="bi bi-router-fill"></i></span>
            <span class="small fw-800 text-uppercase tracking-wide">1. Identitas Router & Endpoint REST API</span>
          </div>

          <div class="row g-3">
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Nama NAS Router <span class="text-danger">*</span></label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-hdd-rack text-primary"></i></span>
                <input type="text" id="rt-nama" class="form-control" value="${r?.nama_router || ""}" placeholder="Contoh: ROS-Pandawa" required>
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">URL REST API <span class="text-danger">*</span></label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-link-45deg text-primary"></i></span>
                <input type="text" id="rt-host" class="form-control mono-num" value="${r?.host_url || ""}" placeholder="Contoh: https://157.15.211.24:8443/rest" required>
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Peran & Prioritas Router</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-star-fill text-warning"></i></span>
                <select id="rt-primary" class="form-select">
                  <option value="true" ${isPrimaryVal === "true" ? "selected" : ""}>Primary (Router Utama)</option>
                  <option value="false" ${isPrimaryVal === "false" ? "selected" : ""}>Sekunder (Router Tambahan)</option>
                </select>
              </div>
            </div>
          </div>
        </div>

        <!-- BAGIAN 2: KREDENSIAL API & PROFILE ISOLIR (GRID SIMETRIS 3 KOLOM) -->
        <div class="p-3 p-md-4 rounded-3 border bg-body-tertiary mb-4">
          <div class="d-flex align-items-center gap-2 pb-2 mb-3 border-bottom">
            <span class="badge bg-emerald-soft text-emerald rounded-2 px-2 py-1"><i class="bi bi-shield-lock-fill"></i></span>
            <span class="small fw-800 text-uppercase tracking-wide">2. Kredensial API & Kebijakan Isolir</span>
          </div>

          <div class="row g-3">
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">User API MikroTik <span class="text-danger">*</span></label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-person-badge text-emerald"></i></span>
                <input type="text" id="rt-user" class="form-control mono-num" value="${r?.api_user || r?.username || ""}" placeholder="Contoh: pandawa-api" required>
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Password API ${r ? "(Opsional)" : '<span class="text-danger">*</span>'}</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-key"></i></span>
                <input type="password" id="rt-pass" class="form-control" placeholder="${r ? "Kosongkan jika tetap" : "Masukkan password API"}" ${r ? "" : "required"}>
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Profile Isolir MikroTik</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-slash-circle text-danger"></i></span>
                <input type="text" id="rt-isolir" class="form-control mono-num" value="${r?.isolir_profile || "PROFIL-ISOLIR"}" placeholder="Contoh: PROFIL-ISOLIR">
              </div>
            </div>
          </div>
        </div>

        <div class="d-flex flex-wrap justify-content-end gap-2 pt-2 border-top">
          <button type="button" class="btn btn-subtle px-4" onclick="closeInlineForm('router-form-container')">Batal</button>
          <button type="submit" class="btn btn-primary-solid px-4">
            <i class="bi bi-floppy-fill me-1"></i>
            <span>${r ? "Simpan Perubahan Router" : "Simpan NAS Router"}</span>
          </button>
        </div>
      </form>
    </div>`;

  container.scrollIntoView({ behavior: "smooth", block: "nearest" });

  document.getElementById("form-router").onsubmit = async (e) => {
    e.preventDefault();
    const userVal = document.getElementById("rt-user").value.trim();
    const passVal = document.getElementById("rt-pass").value;

    const payload = {
      nama_router: document.getElementById("rt-nama").value.trim(),
      host_url: document.getElementById("rt-host").value.trim(),
      api_user: userVal,
      username: userVal,
      api_pass: passVal,
      password: passVal,
      isolir_profile: document.getElementById("rt-isolir").value.trim() || "PROFIL-ISOLIR",
      is_primary: document.getElementById("rt-primary").value === "true",
    };

    try {
      await apiFetch(r ? `/api/mikrotik/routers/${r.id}` : "/api/mikrotik/routers", {
        method: r ? "PUT" : "POST",
        body: JSON.stringify(payload),
      });
      closeInlineForm("router-form-container");
      showToast("Konfigurasi NAS Router berhasil tersimpan");
      loadRouters();
    } catch (err) {
      showToast(err.message, "error");
    }
  };
}

// ============================================================
// PERIKSA SELISIH DATA PPPoE (aplikasi vs router)
// Operasi read-only: tidak mengubah apa pun di router.
// ============================================================
function escSelisih(v) {
  return String(v === null || v === undefined ? "" : v).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[c]));
}

async function periksaSelisihRouter() {
  const wadah = document.getElementById("selisih-router-container");
  if (!wadah) return;

  wadah.classList.remove("d-none");
  wadah.innerHTML = `
    <div class="surface-card">
      <div class="d-flex align-items-center gap-2">
        <div class="spinner-border spinner-border-sm text-primary" role="status"></div>
        <span class="small text-muted-custom">Membaca daftar PPP secret dari router... (mode baca saja)</span>
      </div>
    </div>`;

  try {
    const res = await apiFetch("/api/mikrotik/selisih");
    const r = res.ringkasan || {};
    const belum = Array.isArray(res.belum_di_router) ? res.belum_di_router : [];
    const hanyaRouter = Array.isArray(res.hanya_di_router) ? res.hanya_di_router : [];

    const kartu = (label, nilai, kelas) => `
      <div class="col-6 col-md-3">
        <div class="p-2 rounded-3 border text-center">
          <div class="small text-muted-custom">${label}</div>
          <div class="fw-800 mono-num fs-5 ${kelas || ""}">${nilai}</div>
        </div>
      </div>`;

    const tabelBelum = belum.length
      ? `<table class="table table-sm table-modern align-middle mb-0 mt-2">
           <thead><tr><th class="small">Nama Pelanggan</th><th class="small">PPPoE</th><th class="small">Status</th></tr></thead>
           <tbody>${belum.map((x) => `<tr>
             <td class="small">${escSelisih(x.nama)}</td>
             <td class="small mono-num">${escSelisih(x.pppoe_user)}</td>
             <td class="small">${escSelisih(x.status)}</td>
           </tr>`).join("")}</tbody>
         </table>`
      : `<div class="small text-emerald mt-2"><i class="bi bi-check2-circle me-1"></i>Semua pelanggan aplikasi sudah punya secret di router.</div>`;

    const tabelHanyaRouter = hanyaRouter.length
      ? `<table class="table table-sm table-modern align-middle mb-0 mt-2">
           <thead><tr><th class="small">Secret di Router</th><th class="small">Profile</th><th class="small">Status</th><th class="small">Komentar</th></tr></thead>
           <tbody>${hanyaRouter.map((x) => `<tr>
             <td class="small mono-num">${escSelisih(x.name)}</td>
             <td class="small">${escSelisih(x.profile)}</td>
             <td class="small">${x.disabled ? '<span class="badge bg-secondary-subtle text-secondary">Nonaktif</span>' : '<span class="badge bg-emerald-soft text-emerald">Aktif</span>'}</td>
             <td class="small text-muted-custom">${escSelisih(x.comment || "-")}</td>
           </tr>`).join("")}</tbody>
         </table>`
      : `<div class="small text-emerald mt-2"><i class="bi bi-check2-circle me-1"></i>Tidak ada secret asing di router.</div>`;

    wadah.innerHTML = `
      <div class="surface-card">
        <div class="d-flex align-items-center justify-content-between flex-wrap gap-2 pb-2 mb-3 border-bottom">
          <div class="d-flex align-items-center gap-2">
            <span class="badge ${r.cocok ? "bg-emerald-soft text-emerald" : "bg-amber-soft text-amber"} rounded-2 px-2 py-1">
              <i class="bi ${r.cocok ? "bi-check2-circle" : "bi-exclamation-triangle"}"></i>
            </span>
            <h6 class="mb-0 fw-800">Perbandingan Data PPPoE — Aplikasi vs Router</h6>
          </div>
          <button type="button" class="btn btn-sm btn-subtle" onclick="document.getElementById('selisih-router-container').classList.add('d-none')">
            <i class="bi bi-x-lg me-1"></i><span class="d-none d-sm-inline">Tutup</span>
          </button>
        </div>
        <div class="row g-2 mb-3">
          ${kartu("Secret di Router", r.total_router ?? 0)}
          ${kartu("Pelanggan Aplikasi", r.total_aplikasi ?? 0)}
          ${kartu("Belum di Router", r.belum_di_router ?? 0, (r.belum_di_router ?? 0) > 0 ? "text-rose" : "text-emerald")}
          ${kartu("Hanya di Router", r.hanya_di_router ?? 0, (r.hanya_di_router ?? 0) > 0 ? "text-warning" : "text-emerald")}
        </div>
        <div class="small fw-800 text-uppercase text-muted-custom mb-1">Pelanggan aplikasi yang belum ada di router</div>
        ${tabelBelum}
        <div class="small fw-800 text-uppercase text-muted-custom mt-4 mb-1">Secret di router yang tidak terdaftar di aplikasi</div>
        ${tabelHanyaRouter}
        <div class="small text-muted-custom mt-3 pt-2 border-top">
          <i class="bi bi-info-circle me-1"></i>Tampilan maksimal 200 baris per kategori. Operasi ini tidak mengubah data apa pun.
        </div>
      </div>`;
  } catch (err) {
    wadah.innerHTML = `
      <div class="surface-card">
        <div class="d-flex align-items-start gap-2">
          <i class="bi bi-exclamation-triangle-fill text-danger mt-1"></i>
          <div>
            <div class="fw-700 small">Gagal memeriksa selisih</div>
            <div class="small text-muted-custom">${escSelisih(err.message)}</div>
          </div>
        </div>
      </div>`;
  }
}

// ============================================================
// PEMANTAUAN OTOMATIS (status router & pelanggan offline)
// ============================================================
async function muatMonitoring() {
  const info = document.getElementById("mon-info");
  const cards = document.getElementById("mon-cards");
  const eventsEl = document.getElementById("mon-events");
  const offEl = document.getElementById("mon-offline-pelanggan");
  if (!cards) return;

  try {
    const res = await apiFetch("/api/monitoring/status");
    const d = res.data || {};
    const routerList = Array.isArray(d.router) ? d.router : [];
    const online = routerList.filter((r) => String(r.status_koneksi || "").toLowerCase() === "online").length;
    const offline = routerList.filter((r) => String(r.status_koneksi || "").toLowerCase() === "offline").length;
    const plg = d.pelanggan || {};

    if (info) {
      info.textContent =
        `Diperiksa otomatis setiap ${d.interval_menit || 2} menit • batas offline pelanggan ${d.batas_offline_menit || 60} menit`;
    }

    cards.innerHTML = `
      <div class="col-6 col-md-3">
        <div class="p-2 rounded-3 border text-center">
          <div class="small text-muted-custom">Router Online</div>
          <div class="fw-800 mono-num fs-5 text-emerald">${online}</div>
        </div>
      </div>
      <div class="col-6 col-md-3">
        <div class="p-2 rounded-3 border text-center">
          <div class="small text-muted-custom">Router Offline</div>
          <div class="fw-800 mono-num fs-5 ${offline > 0 ? "text-rose" : "text-muted-custom"}">${offline}</div>
        </div>
      </div>
      <div class="col-6 col-md-3">
        <div class="p-2 rounded-3 border text-center">
          <div class="small text-muted-custom">Pelanggan Offline</div>
          <div class="fw-800 mono-num fs-5 ${Number(plg.offline_sekarang || 0) > 0 ? "text-amber" : "text-muted-custom"}">${Number(plg.offline_sekarang || 0)}</div>
        </div>
      </div>
      <div class="col-6 col-md-3">
        <div class="p-2 rounded-3 border text-center">
          <div class="small text-muted-custom">Sudah Dilaporkan</div>
          <div class="fw-800 mono-num fs-5 ${Number(plg.offline_dilaporkan || 0) > 0 ? "text-rose" : "text-muted-custom"}">${Number(plg.offline_dilaporkan || 0)}</div>
        </div>
      </div>`;

    if (offEl) {
      const list = Array.isArray(d.pelanggan_offline_list) ? d.pelanggan_offline_list : [];
      if (list.length > 0) {
        offEl.classList.remove("d-none");
        offEl.innerHTML = `
          <div class="small fw-800 text-uppercase text-muted-custom mb-1">
            <i class="bi bi-wifi-off text-amber me-1"></i>Pelanggan Aktif yang Sedang Offline
          </div>
          <div class="table-responsive">
            <table class="table table-sm table-modern align-middle mb-0">
              <thead>
                <tr>
                  <th class="small">Nama</th>
                  <th class="small">PPPoE</th>
                  <th class="small">Offline Sejak</th>
                </tr>
              </thead>
              <tbody>
                ${list
                  .map(
                    (x) => `<tr>
                      <td class="small">${escSelisih(x.nama_ktp || x.kode_pelanggan || "-")}</td>
                      <td class="small mono-num">${escSelisih(x.pppoe_user || x.id_secret || "-")}</td>
                      <td class="small mono-num text-amber">${x.offline_since ? new Date(x.offline_since).toLocaleString("id-ID") : "-"}</td>
                    </tr>`
                  )
                  .join("")}
              </tbody>
            </table>
          </div>`;
      } else {
        offEl.classList.add("d-none");
        offEl.innerHTML = "";
      }
    }

    if (eventsEl) {
      const ev = Array.isArray(d.events) ? d.events : [];
      if (ev.length === 0) {
        eventsEl.innerHTML = `<div class="small text-muted-custom py-1">Belum ada kejadian tercatat.</div>`;
      } else {
        eventsEl.innerHTML = ev
          .map((e) => {
            const off = String(e.status || "").toLowerCase() === "offline";
            return `<div class="d-flex align-items-start gap-2 p-2 rounded-3 border small">
              <i class="bi ${off ? "bi-exclamation-triangle-fill text-danger" : "bi-check-circle-fill text-emerald"} mt-1"></i>
              <div class="overflow-hidden">
                <div class="fw-700">${escSelisih(e.nama || "-")} <span class="text-muted-custom">• ${e.jenis === "router" ? "Router" : "Pelanggan"}</span></div>
                <div class="text-muted-custom">${escSelisih(e.detail || "-")}</div>
                <div class="text-muted-custom mono-num" style="font-size:0.72rem;">${e.created_at ? new Date(e.created_at).toLocaleString("id-ID") : "-"}</div>
              </div>
            </div>`;
          })
          .join("");
      }
    }
  } catch (err) {
    if (info) info.textContent = "Gagal memuat status pemantauan: " + (err.message || "");
  }
}

async function jalankanMonitoringSekarang() {
  const btn = event?.target;
  try {
    const res = await apiFetch("/api/monitoring/jalankan", { method: "POST" });
    showToast(res.message || "Pemantauan selesai.");
    await muatMonitoring();
    await loadRouters();
  } catch (err) {
    showToast(err.message || "Pemantauan gagal.", "error");
  }
}

window.periksaSelisihRouter = periksaSelisihRouter;
window.loadRouters = loadRouters;
window.renderRoutersTable = renderRoutersTable;
window.openRouterForm = openRouterForm;
window.openRouterModal = openRouterForm;
window.muatMonitoring = muatMonitoring;
window.jalankanMonitoringSekarang = jalankanMonitoringSekarang;