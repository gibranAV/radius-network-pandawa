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
        const badgeStatus = isActive ? "bg-success" : "bg-secondary";
        const statusText = isActive ? "Aktif" : "Nonaktif";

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
        <button type="button" class="btn-close-inline" onclick="closeInlineForm('router-form-container')">&times; Tutup</button>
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

window.loadRouters = loadRouters;
window.renderRoutersTable = renderRoutersTable;
window.openRouterForm = openRouterForm;
window.openRouterModal = openRouterForm;