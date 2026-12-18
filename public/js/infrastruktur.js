// File: public/js/infrastruktur.js (MODUL INFRASTRUKTUR OLT, ODC, ODP & PETA GPS)

let infraPickerMap = null;
let infraPickerMarker = null;

// State Pagination Infrastruktur
let infraCurrentPage = 1;
let infraPageSize = 25;

const SPLITTER_PASSIVE_OPTS = [
  "-",
  "Tanpa Splitter Passive (Direct Core)",
  "Passive Splitter 1:2",
  "Passive Splitter 1:4",
  "Passive Splitter 1:8",
];
const SPLITTER_DISTRIBUSI_OPTS = [
  "Non-Splitter (OLT/PON)",
  "Distribusi Splitter 1:2",
  "Distribusi Splitter 1:4",
  "Distribusi Splitter 1:8",
  "Distribusi Splitter 1:16",
  "Distribusi Splitter 1:32",
];
const KAPASITAS_PORT_OPTS = [2, 4, 8, 16, 32, 64];

function destroyInfraMapPicker() {
  if (infraPickerMap) {
    infraPickerMap.remove();
    infraPickerMap = null;
    infraPickerMarker = null;
  }
}

function generateAutoInfraId(jenis = "ODP") {
  const prefix = String(jenis || "ODP").toUpperCase();
  const existingCodes = new Set(allInfra.map((item) => String(item.kode_infra || "").toUpperCase()));
  let candidate = "";
  let attempts = 0;
  do {
    const randNum = Math.floor(1000 + Math.random() * 9000);
    candidate = `${prefix}-${randNum}`;
    attempts++;
  } while (existingCodes.has(candidate) && attempts < 100);
  return candidate;
}
// TAMBAHKAN HELPER PENGHITUNG KAPASITAS PORT ODP
function getOdpPortStats(infraObj) {
  const kapasitas = Number(infraObj?.kapasitas_port || 8);
  let terpakai = Number(infraObj?.port_terpakai || 0);

  // Jika data pelanggan sudah dimuat di memori, hitung presisi berdasarkan odp_id
  if (typeof allPelanggan !== "undefined" && Array.isArray(allPelanggan) && allPelanggan.length > 0) {
    const countFromClients = allPelanggan.filter(
      (pl) => String(pl.odp_id) === String(infraObj.id) && String(pl.status || "").toLowerCase() !== "putus"
    ).length;
    terpakai = countFromClients;
  }

  const sisa = Math.max(0, kapasitas - terpakai);
  const persen = kapasitas > 0 ? Math.min(100, Math.round((terpakai / kapasitas) * 100)) : 0;
  const isFull = terpakai >= kapasitas;
  const isWarning = !isFull && (sisa <= 2 || persen >= 80);

  return { kapasitas, terpakai, sisa, persen, isFull, isWarning };
}
window.getOdpPortStats = getOdpPortStats;

// Sinkronisasi langsung perubahan nama/kapasitas ODP di Infrastruktur ke memori & tampilan PSB
function syncInfraChangesToPsb() {
  if (typeof allPelanggan !== "undefined" && Array.isArray(allPelanggan) && allPelanggan.length > 0) {
    const infraMap = new Map(allInfra.map((item) => [String(item.id), item]));
    allPelanggan.forEach((pl) => {
      if (pl.odp_id && infraMap.has(String(pl.odp_id))) {
        const infraObj = infraMap.get(String(pl.odp_id));
        pl.nama_odp = infraObj.nama_perangkat;
        pl.kapasitas_odp = infraObj.kapasitas_port;
      }
    });
    if (typeof window.renderPsbTable === "function") {
      window.renderPsbTable();
    }
  }
}

function handleInfraFilterChange() {
  infraCurrentPage = 1;
  renderInfraTable();
}

function changeInfraPageSize(val) {
  infraPageSize = parseInt(val, 10) || 25;
  infraCurrentPage = 1;
  renderInfraTable();
}

function goToInfraPage(page) {
  infraCurrentPage = page;
  renderInfraTable();
  const cardEl = document.querySelector("#page-infrastruktur .surface-card");
  if (cardEl) cardEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function renderInfraPagination(totalItems, totalPages, startIdx, endIdx) {
  const infoEl = document.getElementById("infra-page-info");
  const ctrlEl = document.getElementById("infra-pagination-controls");

  if (infoEl) {
    infoEl.textContent =
      totalItems === 0
        ? "Menampilkan 0–0 dari 0 perangkat"
        : `Menampilkan ${startIdx + 1}–${endIdx} dari ${totalItems} perangkat`;
  }

  if (!ctrlEl) return;
  if (totalPages <= 1) {
    ctrlEl.innerHTML = "";
    return;
  }

  let html = `
    <button type="button" class="btn btn-page-nav" title="Halaman Sebelumnya" ${infraCurrentPage <= 1 ? "disabled" : ""}
      onclick="goToInfraPage(${infraCurrentPage - 1})">
      <i class="bi bi-chevron-left"></i>
    </button>`;

  const maxVisible = 5;
  let startPage = Math.max(1, infraCurrentPage - Math.floor(maxVisible / 2));
  let endPage = Math.min(totalPages, startPage + maxVisible - 1);
  if (endPage - startPage + 1 < maxVisible) {
    startPage = Math.max(1, endPage - maxVisible + 1);
  }

  if (startPage > 1) {
    html += `<button type="button" class="btn btn-page-nav mono-num" onclick="goToInfraPage(1)">1</button>`;
    if (startPage > 2) html += `<span class="px-1 text-muted-custom">…</span>`;
  }

  for (let p = startPage; p <= endPage; p++) {
    html += `
      <button type="button" class="btn btn-page-nav mono-num ${p === infraCurrentPage ? "active" : ""}"
        onclick="goToInfraPage(${p})">${p}</button>`;
  }

  if (endPage < totalPages) {
    if (endPage < totalPages - 1) html += `<span class="px-1 text-muted-custom">…</span>`;
    html += `<button type="button" class="btn btn-page-nav mono-num" onclick="goToInfraPage(${totalPages})">${totalPages}</button>`;
  }

  html += `
    <button type="button" class="btn btn-page-nav" title="Halaman Berikutnya" ${infraCurrentPage >= totalPages ? "disabled" : ""}
      onclick="goToInfraPage(${infraCurrentPage + 1})">
      <i class="bi bi-chevron-right"></i>
    </button>`;

  ctrlEl.innerHTML = html;
}

async function loadInfrastruktur() {
  try {
    const res = await apiFetch("/api/master/infra");
    allInfra = res.data || res.infra || res || [];
    renderInfraTable();
    syncInfraChangesToPsb();
  } catch (err) {
    showToast(err.message, "error");
  }
}

function renderInfraTable() {
  const tbody = document.getElementById("infra-tbody");
  if (!tbody) return;
  const q = (document.getElementById("search-infra")?.value || "").toLowerCase();
  const jenisFilter = (document.getElementById("filter-infra-jenis")?.value || "ALL").toUpperCase();

  const filtered = allInfra.filter((i) => {
    const jns = String(i.jenis || "ODP").toUpperCase();
    const matchJenis = jenisFilter === "ALL" || jns === jenisFilter || (jenisFilter === "SERVER" && jns === "OLT");
    const matchSearch =
      (i.kode_infra || "").toLowerCase().includes(q) ||
      (i.nama_perangkat || "").toLowerCase().includes(q) ||
      (i.parent_uplink || "").toLowerCase().includes(q) ||
      (i.keterangan || i.lokasi || "").toLowerCase().includes(q);
    return matchJenis && matchSearch;
  });

  const badgeCount = document.getElementById("infra-total-badge");
  if (badgeCount) badgeCount.textContent = `${filtered.length} perangkat`;

  // Hitung batas halaman aktif
  const totalItems = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / infraPageSize));
  if (infraCurrentPage > totalPages) infraCurrentPage = totalPages;
  if (infraCurrentPage < 1) infraCurrentPage = 1;

  const startIdx = (infraCurrentPage - 1) * infraPageSize;
  const endIdx = Math.min(startIdx + infraPageSize, totalItems);
  const pageItems = filtered.slice(startIdx, endIdx);

  tbody.innerHTML =
    pageItems
      .map((i) => {
        const jns = String(i.jenis || "ODP").toUpperCase();
        const badgeCls =
          jns === "SERVER" || jns === "OLT"
            ? "badge-infra-server"
            : jns === "ODC"
            ? "badge-infra-odc"
            : "badge-infra-odp";
        // 👇 GANTI DENGAN KODE INDIKATOR KAPASITAS PORT ODP 👇
        const portStats = getOdpPortStats(i);
        const kapasitas = portStats.kapasitas;
        const portBadgeCls =
          jns === "ODP"
            ? portStats.isFull
              ? "text-danger"
              : portStats.isWarning
              ? "text-warning"
              : "text-success"
            : "text-body";
        const barBgCls = portStats.isFull ? "bg-danger" : portStats.isWarning ? "bg-warning" : "bg-success";
        const warnPillHtml =
          jns === "ODP"
            ? portStats.isFull
              ? `<span class="badge bg-danger ms-1" style="font-size:0.65rem;">PENUH</span>`
              : portStats.isWarning
              ? `<span class="badge bg-warning text-dark ms-1" style="font-size:0.65rem;">HAMPIR PENUH</span>`
              : ""
            : "";
        const portInfoText =
          jns === "ODP"
            ? `${portStats.terpakai} / ${kapasitas} Port (Sisa ${portStats.sisa})`
            : `(${kapasitas} Port)`;
        const portProgressHtml =
          jns === "ODP"
            ? `<div class="progress mt-1" style="height: 5px; max-width: 150px;">
                 <div class="progress-bar ${barBgCls}" role="progressbar" style="width: ${portStats.persen}%"></div>
               </div>`
            : "";
        
        const statusText = i.status || "Aktif";
        const catatan = i.keterangan || i.lokasi || "-";
        const safeJson = JSON.stringify(i).replace(/'/g, "&#39;");
        const safeName = String(i.nama_perangkat || "").replace(/'/g, "\\'");

        return `
      <tr>
        <td class="col-id-nama">
          <div class="d-flex align-items-center justify-content-between justify-content-lg-start gap-2 flex-wrap">
            <span class="fw-800" style="font-size: 0.9rem;">${i.nama_perangkat || "-"}</span>
            <span class="${badgeCls}">${jns}</span>
          </div>
          <div class="mono-num text-muted-custom small mt-1">${i.kode_infra || "-"}</div>
        </td>
        <td class="col-uplink" data-label="Jenis & Uplink">
          <div class="small fw-600">${i.parent_uplink || "-"}</div>
        </td>
        <td class="col-passive" data-label="Splitter Passive">
          <div class="small fw-600 text-link-blue">${i.splitter_passive || "-"}</div>
        </td>
<td class="col-distribusi" data-label="Distribusi & Port">
          <div class="small">
            <span>${i.splitter_distribusi || "-"}</span><br>
            <strong class="mono-num ${portBadgeCls}">${portInfoText}</strong>${warnPillHtml}
            ${portProgressHtml}
          </div>
        </td>
        <td class="col-status-catatan" data-label="Status & Catatan">
          <div class="small">
            <strong class="${statusText === "Aktif" ? "text-body" : "text-danger"}">${statusText}</strong>
            <span class="text-muted-custom"> • ${catatan}</span>
          </div>
        </td>
        <td class="col-aksi text-lg-end">
          <div class="aksi-btn-group d-inline-flex align-items-center justify-content-end gap-1 flex-nowrap">
            <button type="button" class="btn btn-act-maps btn-act-icon"
              onclick="openInfraGoogleMaps('${i.koordinat || ""}', '${safeName}')" title="Buka Lokasi di Google Maps">
              <i class="bi bi-geo-alt-fill"></i><span class="d-lg-none">Maps</span>
            </button>
            <button type="button" class="btn btn-act-edit btn-act-icon"
              onclick='openInfraForm(${safeJson})' title="Edit Perangkat">
              <i class="bi bi-pencil-square"></i><span class="d-lg-none">Edit</span>
            </button>
            <button type="button" class="btn btn-act-del btn-act-icon"
              onclick="deleteInfra(${i.id}, '${safeName}')" title="Hapus Perangkat">
              <i class="bi bi-trash-fill"></i><span class="d-lg-none">Hapus</span>
            </button>
          </div>
        </td>
      </tr>`;
      })
      .join("") ||
    `
    <tr class="infra-empty-row">
      <td colspan="6" class="text-center text-muted-custom py-4">Belum ada data perangkat infrastruktur yang sesuai.</td>
    </tr>`;

  renderInfraPagination(totalItems, totalPages, startIdx, endIdx);
}

function openInfraGoogleMaps(koordinat, namaPerangkat) {
  if (!koordinat || !String(koordinat).includes(",")) {
    return showToast(`Koordinat GPS untuk ${namaPerangkat || "perangkat ini"} belum diisi.`, "warning");
  }
  const cleanCoord = String(koordinat).replace(/\s+/g, "");
  window.open(`https://www.google.com/maps?q=${encodeURIComponent(cleanCoord)}`, "_blank", "noopener");
}

async function deleteInfra(id, namaPerangkat) {
  if (!confirm(`Hapus perangkat "${namaPerangkat}" dari database?`)) return;
  try {
    await apiFetch(`/api/master/infra/${id}`, { method: "DELETE" });
    showToast(`Perangkat ${namaPerangkat} berhasil dihapus`);
    await loadInfrastruktur();
  } catch (err) {
    showToast("Gagal menghapus perangkat: " + err.message, "error");
  }
}

function buildParentUplinkOptions(currentVal = "") {
  const baseOpts = ["CORE-BACKBONE"];
  allInfra.forEach((item) => {
    if (item.nama_perangkat) {
      const label = item.kode_infra ? `${item.nama_perangkat} (${item.kode_infra})` : item.nama_perangkat;
      if (!baseOpts.includes(label)) baseOpts.push(label);
    }
  });
  if (currentVal && !baseOpts.includes(currentVal)) baseOpts.unshift(currentVal);
  return baseOpts.map((opt) => `<option value="${opt}" ${opt === currentVal ? "selected" : ""}>${opt}</option>`).join("");
}

function parseLatLng(koordStr) {
  const defaultLat = -6.0543155;
  const defaultLng = 105.9281509;
  if (!koordStr) return { lat: defaultLat, lng: defaultLng, hasValue: false };
  const parts = String(koordStr)
    .split(",")
    .map((s) => parseFloat(s.trim()));
  if (parts.length >= 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
    return { lat: parts[0], lng: parts[1], hasValue: true };
  }
  return { lat: defaultLat, lng: defaultLng, hasValue: false };
}

function getRasterMapStyle(type = "road") {
  const tileUrl =
    type === "satellite"
      ? "https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}"
      : "https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}";
  return {
    version: 8,
    sources: { "raster-tiles": { type: "raster", tiles: [tileUrl], tileSize: 256, attribution: "&copy; Google Maps" } },
    layers: [{ id: "simple-tiles", type: "raster", source: "raster-tiles", minzoom: 0, maxzoom: 22 }],
  };
}

function initInfraMapPicker(initLat, initLng) {
  if (typeof maplibregl === "undefined") return;
  const mapEl = document.getElementById("infra-picker-map");
  if (!mapEl) return;

  destroyInfraMapPicker();

  infraPickerMap = new maplibregl.Map({
    container: "infra-picker-map",
    style: getRasterMapStyle("road"),
    center: [initLng, initLat],
    zoom: 17,
    pitch: 0,
    bearing: 0,
  });

  infraPickerMap.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");

  const pinEl = document.createElement("div");
  pinEl.className = "maplibre-red-pin";
  pinEl.innerHTML = `
    <svg width="36" height="44" viewBox="0 0 24 30" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M12 0C5.37 0 0 5.37 0 12C0 21 12 30 12 30C12 30 24 21 24 12C24 5.37 18.63 0 12 0Z" fill="#EA4335"/>
      <circle cx="12" cy="11.5" r="4.5" fill="#8E1914"/>
    </svg>`;

  infraPickerMarker = new maplibregl.Marker({ element: pinEl, draggable: true, anchor: "bottom" })
    .setLngLat([initLng, initLat])
    .addTo(infraPickerMap);

  const updateInputs = (lat, lng) => {
    const latInput = document.getElementById("inf-lat");
    const lngInput = document.getElementById("inf-lng");
    if (latInput) latInput.value = Number(lat).toFixed(7);
    if (lngInput) lngInput.value = Number(lng).toFixed(7);
  };

  infraPickerMarker.on("dragend", () => {
    const lngLat = infraPickerMarker.getLngLat();
    updateInputs(lngLat.lat, lngLat.lng);
  });

  infraPickerMap.on("click", (e) => {
    infraPickerMarker.setLngLat([e.lngLat.lng, e.lngLat.lat]);
    updateInputs(e.lngLat.lat, e.lngLat.lng);
  });

  const btnMap = document.getElementById("btn-layer-map");
  const btnSat = document.getElementById("btn-layer-sat");
  const btnVec = document.getElementById("btn-layer-vec");
  const setActiveBtn = (activeBtn) => {
    [btnMap, btnSat, btnVec].forEach((b) => b && b.classList.remove("active"));
    if (activeBtn) activeBtn.classList.add("active");
  };

  if (btnMap)
    btnMap.onclick = () => {
      infraPickerMap.setStyle(getRasterMapStyle("road"));
      infraPickerMap.easeTo({ pitch: 0, duration: 400 });
      setActiveBtn(btnMap);
    };
  if (btnSat)
    btnSat.onclick = () => {
      infraPickerMap.setStyle(getRasterMapStyle("satellite"));
      infraPickerMap.easeTo({ pitch: 0, duration: 400 });
      setActiveBtn(btnSat);
    };
  if (btnVec)
    btnVec.onclick = () => {
      infraPickerMap.setStyle("https://tiles.openfreemap.org/styles/liberty");
      infraPickerMap.easeTo({ pitch: 45, duration: 600 });
      setActiveBtn(btnVec);
    };

  setTimeout(() => infraPickerMap.resize(), 150);
}

function closeInfraForm() {
  destroyInfraMapPicker();
  closeInlineForm("infra-form-container");
}

function openInfraForm(i = null) {
  const curJenis = String(i?.jenis || "ODP").toUpperCase();
  const autoKode = i?.kode_infra || generateAutoInfraId(curJenis);
  const curParent = i?.parent_uplink || (curJenis === "SERVER" ? "CORE-BACKBONE" : "");
  const curPassive = i?.splitter_passive || (curJenis === "SERVER" ? "-" : "Tanpa Splitter Passive (Direct Core)");
  const curDist = i?.splitter_distribusi || (curJenis === "SERVER" ? "Non-Splitter (OLT/PON)" : "Distribusi Splitter 1:8");
  const curPort = Number(i?.kapasitas_port || 8);
  const curStatus = i?.status || "Aktif";
  const parsed = parseLatLng(i?.koordinat);

  const container = document.getElementById("infra-form-container");
  if (!container) return;

  container.innerHTML = `
    <div class="inline-form-card shadow-sm">
      <div class="inline-form-header pb-3 mb-4 border-bottom">
        <div>
          <h6 class="inline-form-title mb-0">${i ? `Edit Perangkat Infrastruktur: ${i.nama_perangkat}` : "Tambah Perangkat Infrastruktur Baru"}</h6>
          <small class="text-muted-custom">Kelola hierarki jaringan optik (OLT / ODC / ODP), rasio splitter, dan titik koordinat tiang</small>
        </div>
        <button type="button" class="btn-close-inline" title="Tutup" aria-label="Tutup" onclick="closeInfraForm()"><i class="bi bi-x-lg"></i><span class="d-none d-sm-inline">Tutup</span></button>
      </div>

      <form id="form-infra" class="psb-unified-form">
        <!-- BAGIAN 1: IDENTITAS PERANGKAT & JALUR UPLINK (GRID SIMETRIS 3 KOLOM) -->
        <div class="p-3 p-md-4 rounded-3 border bg-body-tertiary mb-4">
          <div class="d-flex align-items-center gap-2 pb-2 mb-3 border-bottom">
            <span class="badge bg-primary-soft text-primary rounded-2 px-2 py-1"><i class="bi bi-diagram-3-fill"></i></span>
            <span class="small fw-800 text-uppercase tracking-wide">1. Identitas Perangkat & Jalur Uplink</span>
          </div>

          <!-- Baris 1: 3 Kolom Sejajar -->
          <div class="row g-3 mb-3">
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Jenis Perangkat <span class="text-danger">*</span></label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-layers-fill text-primary"></i></span>
                <select id="inf-jenis" class="form-select">
                  <option value="SERVER" ${curJenis === "SERVER" || curJenis === "OLT" ? "selected" : ""}>SERVER / OLT</option>
                  <option value="ODC" ${curJenis === "ODC" ? "selected" : ""}>ODC (Optical Distribution Cabinet)</option>
                  <option value="ODP" ${curJenis === "ODP" ? "selected" : ""}>ODP (Optical Distribution Point)</option>
                </select>
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">ID Infrastruktur <span class="text-link-blue">(Otomatis)</span></label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-hash"></i></span>
                <input type="text" id="inf-kode" class="form-control mono-num fw-700 bg-subtle-input text-link-blue" value="${autoKode}" readonly>
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Nama / Kode Perangkat <span class="text-danger">*</span></label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-hdd-network text-primary"></i></span>
                <input type="text" id="inf-nama" class="form-control" value="${i?.nama_perangkat || ""}" placeholder="Contoh: ODP-P2-WLR-MUZ" required>
              </div>
            </div>
          </div>

          <!-- Baris 2: 3 Kolom Sejajar -->
          <div class="row g-3">
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Parent Uplink (Sumber Jalur)</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-node-plus text-emerald"></i></span>
                <select id="inf-parent-select" class="form-select">
                  <option value="">-- Pilih Parent Uplink --</option>
                  ${buildParentUplinkOptions(curParent)}
                  <option value="__CUSTOM__">+ Ketik Manual Parent Uplink...</option>
                </select>
              </div>
              <input type="text" id="inf-parent-custom" class="form-control form-control-sm d-none mt-2" placeholder="Ketik nama Parent Uplink manual...">
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Status Perangkat</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-toggle-on text-success"></i></span>
                <select id="inf-status" class="form-select">
                  <option value="Aktif" ${curStatus === "Aktif" ? "selected" : ""}>Aktif (Beroperasi)</option>
                  <option value="Nonaktif" ${curStatus === "Nonaktif" ? "selected" : ""}>Nonaktif</option>
                  <option value="Maintenance" ${curStatus === "Maintenance" ? "selected" : ""}>Maintenance (Perbaikan)</option>
                </select>
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Catatan Lokasi / Redaman OPM</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-activity text-warning"></i></span>
                <input type="text" id="inf-catatan" class="form-control" value="${i?.keterangan || i?.lokasi || ""}" placeholder="Contoh: Tiang Depan Mushola / -18 dBm">
              </div>
            </div>
          </div>
        </div>

        <!-- BAGIAN 2: KONFIGURASI SPLITTER & KAPASITAS PORT (GRID SIMETRIS 3 KOLOM) -->
        <div class="p-3 p-md-4 rounded-3 border bg-body-tertiary mb-4">
          <div class="d-flex align-items-center gap-2 pb-2 mb-3 border-bottom">
            <span class="badge bg-emerald-soft text-emerald rounded-2 px-2 py-1"><i class="bi bi-share-fill"></i></span>
            <span class="small fw-800 text-uppercase tracking-wide">2. Konfigurasi Rasio Splitter & Kapasitas Port</span>
          </div>

          <div class="row g-3">
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Splitter Passive (Rasio Tidak Simetris)</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-signpost-split text-primary"></i></span>
                <select id="inf-passive" class="form-select">
                  ${SPLITTER_PASSIVE_OPTS.map((opt) => `<option value="${opt}" ${opt === curPassive ? "selected" : ""}>${opt}</option>`).join("")}
                  ${curPassive && !SPLITTER_PASSIVE_OPTS.includes(curPassive) ? `<option value="${curPassive}" selected>${curPassive}</option>` : ""}
                </select>
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Modul / Splitter Distribusi</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-diagram-2 text-emerald"></i></span>
                <select id="inf-dist" class="form-select">
                  ${SPLITTER_DISTRIBUSI_OPTS.map((opt) => `<option value="${opt}" ${opt === curDist ? "selected" : ""}>${opt}</option>`).join("")}
                  ${curDist && !SPLITTER_DISTRIBUSI_OPTS.includes(curDist) ? `<option value="${curDist}" selected>${curDist}</option>` : ""}
                </select>
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Kapasitas Port Tersedia</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-ethernet"></i></span>
                <select id="inf-port" class="form-select mono-num">
                  ${KAPASITAS_PORT_OPTS.map((p) => `<option value="${p}" ${p === curPort ? "selected" : ""}>${p} Port</option>`).join("")}
                  ${!KAPASITAS_PORT_OPTS.includes(curPort) ? `<option value="${curPort}" selected>${curPort} Port</option>` : ""}
                </select>
              </div>
            </div>
          </div>
        </div>

        <!-- BAGIAN 3: LOKASI PETA & KOORDINAT GPS TIANG / ODP -->
        <div class="p-3 p-md-4 rounded-3 border bg-body-tertiary mb-4">
          <div class="d-flex align-items-center gap-2 pb-2 mb-3 border-bottom">
            <span class="badge bg-rose-soft text-rose rounded-2 px-2 py-1"><i class="bi bi-geo-alt-fill"></i></span>
            <span class="small fw-800 text-uppercase tracking-wide">3. Lokasi Peta & Titik Koordinat GPS</span>
          </div>

          <div class="map-picker-wrapper mb-3">
            <div class="map-type-switcher">
              <button type="button" id="btn-layer-map" class="active">Map</button>
              <button type="button" id="btn-layer-sat">Satellite</button>
              <button type="button" id="btn-layer-vec">Vector 3D</button>
            </div>
            <div id="infra-picker-map"></div>
          </div>

          <div class="d-flex flex-wrap justify-content-center gap-2 mb-3">
            <button type="button" class="btn btn-primary-solid px-3 py-2" onclick="ambilGpsInfra()">
              <i class="bi bi-crosshair me-1"></i> Get Current Location
            </button>
            <button type="button" class="btn btn-mikrotik-sync" id="btn-toggle-edit-coord" onclick="toggleEditCoordInfra()">
              <i class="bi bi-pencil-fill me-1"></i> Edit Coordinate
            </button>
          </div>

          <div class="row g-3 mb-2">
            <div class="col-md-6">
              <label class="form-label small fw-600 mb-1">Latitude</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-compass text-danger"></i></span>
                <input type="text" id="inf-lat" class="form-control mono-num bg-subtle-input" value="${parsed.lat.toFixed(7)}" placeholder="Contoh: -6.0543155" readonly>
              </div>
            </div>
            <div class="col-md-6">
              <label class="form-label small fw-600 mb-1">Longitude</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-geo-alt text-danger"></i></span>
                <input type="text" id="inf-lng" class="form-control mono-num bg-subtle-input" value="${parsed.lng.toFixed(7)}" placeholder="Contoh: 105.9281509" readonly>
              </div>
            </div>
          </div>

          <p class="text-center text-muted-custom small mb-0 mt-2">
            Tips: Geser pin merah atau klik langsung di peta untuk menyesuaikan titik tiang/ODP secara presisi.
          </p>
        </div>

        <div class="d-flex flex-wrap justify-content-end gap-2 pt-2 border-top">
          <button type="button" class="btn btn-subtle px-4" onclick="closeInfraForm()">Batal</button>
          <button type="submit" class="btn btn-primary-solid px-4">
            <i class="bi bi-floppy-fill me-1"></i>
            <span>${i ? "Simpan Perubahan Perangkat" : "Simpan Perangkat Infrastruktur"}</span>
          </button>
        </div>
      </form>
    </div>`;

  container.scrollIntoView({ behavior: "smooth", block: "nearest" });
  initInfraMapPicker(parsed.lat, parsed.lng);

  const jenisSelect = document.getElementById("inf-jenis");
  const kodeInput = document.getElementById("inf-kode");
  jenisSelect.onchange = () => {
    const newJenis = jenisSelect.value;
    if (!i || !i.kode_infra) {
      const currentDigits = (kodeInput.value.split("-")[1] || "").trim();
      kodeInput.value = /^\d{4}$/.test(currentDigits) ? `${newJenis}-${currentDigits}` : generateAutoInfraId(newJenis);
    }
    if (newJenis === "SERVER") {
      document.getElementById("inf-parent-select").value = "CORE-BACKBONE";
      document.getElementById("inf-passive").value = "-";
      document.getElementById("inf-dist").value = "Non-Splitter (OLT/PON)";
      document.getElementById("inf-port").value = "2";
    }
  };

  const syncManualInputToMap = () => {
    const latVal = parseFloat(document.getElementById("inf-lat").value);
    const lngVal = parseFloat(document.getElementById("inf-lng").value);
    if (!isNaN(latVal) && !isNaN(lngVal) && infraPickerMap && infraPickerMarker) {
      infraPickerMarker.setLngLat([lngVal, latVal]);
      infraPickerMap.flyTo({ center: [lngVal, latVal], duration: 700 });
    }
  };
  document.getElementById("inf-lat").addEventListener("change", syncManualInputToMap);
  document.getElementById("inf-lng").addEventListener("change", syncManualInputToMap);

  const parentSelect = document.getElementById("inf-parent-select");
  const parentCustom = document.getElementById("inf-parent-custom");
  parentSelect.onchange = () => {
    if (parentSelect.value === "__CUSTOM__") {
      parentCustom.classList.remove("d-none");
      parentCustom.focus();
    } else {
      parentCustom.classList.add("d-none");
    }
  };

  document.getElementById("inf-dist").onchange = (e) => {
    const val = e.target.value;
    const match = val.match(/1:(\d+)/);
    if (match) document.getElementById("inf-port").value = match[1];
    else if (val.includes("Non-Splitter")) document.getElementById("inf-port").value = "2";
  };

  document.getElementById("form-infra").onsubmit = async (e) => {
    e.preventDefault();
    const parentFinal = parentSelect.value === "__CUSTOM__" ? parentCustom.value.trim() : parentSelect.value.trim();
    const latFinal = document.getElementById("inf-lat").value.trim();
    const lngFinal = document.getElementById("inf-lng").value.trim();
    const koordGabung = latFinal && lngFinal ? `${latFinal}, ${lngFinal}` : "";
    const jenisFinal = document.getElementById("inf-jenis").value;
    const kodeFinal = document.getElementById("inf-kode").value.trim() || generateAutoInfraId(jenisFinal);

    const payload = {
      kode_infra: kodeFinal,
      jenis: jenisFinal,
      nama_perangkat: document.getElementById("inf-nama").value.trim(),
      parent_uplink: parentFinal,
      splitter_passive: document.getElementById("inf-passive").value,
      splitter_distribusi: document.getElementById("inf-dist").value,
      kapasitas_port: Number(document.getElementById("inf-port").value),
      koordinat: koordGabung,
      status: document.getElementById("inf-status").value,
      keterangan: document.getElementById("inf-catatan").value.trim(),
      lokasi: document.getElementById("inf-catatan").value.trim(),
    };

    try {
      const res = await apiFetch(i ? `/api/master/infra/${i.id}` : "/api/master/infra", {
        method: i ? "PUT" : "POST",
        body: JSON.stringify(payload),
      });
      closeInfraForm();
      showToast(res.message || `Data infrastruktur (${kodeFinal}) berhasil disimpan`);
      await loadInfrastruktur();
    } catch (err) {
      showToast(err.message, "error");
    }
  };
}

function toggleEditCoordInfra() {
  const latEl = document.getElementById("inf-lat");
  const lngEl = document.getElementById("inf-lng");
  const btn = document.getElementById("btn-toggle-edit-coord");
  if (!latEl || !lngEl) return;

  if (latEl.hasAttribute("readonly")) {
    latEl.removeAttribute("readonly");
    lngEl.removeAttribute("readonly");
    latEl.classList.remove("bg-subtle-input");
    lngEl.classList.remove("bg-subtle-input");
    latEl.focus();
    if (btn) btn.innerHTML = '<i class="bi bi-lock-fill me-1"></i> Lock Coordinate';
    showToast("Mode edit manual koordinat aktif", "warning");
  } else {
    latEl.setAttribute("readonly", true);
    lngEl.setAttribute("readonly", true);
    latEl.classList.add("bg-subtle-input");
    lngEl.classList.add("bg-subtle-input");
    if (btn) btn.innerHTML = '<i class="bi bi-pencil-fill me-1"></i> Edit Coordinate';
  }
}

function ambilGpsInfra() {
  if (!navigator.geolocation) return showToast("Browser tidak mendukung GPS.", "warning");
  showToast("Mencari lokasi GPS perangkat...", "warning");
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const lat = Number(pos.coords.latitude.toFixed(7));
      const lng = Number(pos.coords.longitude.toFixed(7));
      const latEl = document.getElementById("inf-lat");
      const lngEl = document.getElementById("inf-lng");
      if (latEl) latEl.value = lat.toFixed(7);
      if (lngEl) lngEl.value = lng.toFixed(7);
      if (infraPickerMap && infraPickerMarker) {
        infraPickerMarker.setLngLat([lng, lat]);
        infraPickerMap.flyTo({ center: [lng, lat], zoom: 18, duration: 1200 });
      }
      showToast("Lokasi GPS saat ini berhasil diterapkan");
    },
    (err) => showToast("Gagal mengambil GPS: " + err.message, "error"),
    { enableHighAccuracy: true, timeout: 10000 }
  );
}

async function downloadInfraExcel(mode = "kosong") {
  try {
    if (typeof XLSX === "undefined") return showToast("Library Excel sedang dimuat, silakan coba 2 detik lagi.", "warning");
    let rowsData = [];
    if (mode === "isi") {
      if (!allInfra.length) await loadInfrastruktur();
      rowsData = allInfra.map((i) => ({
        ID_Infra: i.kode_infra || "",
        Jenis: i.jenis || "ODP",
        Nama_Perangkat: i.nama_perangkat || "",
        Parent_Uplink: i.parent_uplink || "",
        Splitter_Passive: i.splitter_passive || "-",
        Splitter_Distribusi: i.splitter_distribusi || "",
        Kapasitas_Port: Number(i.kapasitas_port || 8),
        Koordinat_GPS: i.koordinat || "",
        Status: i.status || "Aktif",
        Catatan: i.keterangan || i.lokasi || "",
      }));
    }

    if (!rowsData.length) {
      rowsData = [
        {
          ID_Infra: "SERVER-4995",
          Jenis: "SERVER",
          Nama_Perangkat: "OLT-GLOBAL-2PON",
          Parent_Uplink: "CORE-BACKBONE",
          Splitter_Passive: "-",
          Splitter_Distribusi: "Non-Splitter (OLT/PON)",
          Kapasitas_Port: 2,
          Koordinat_GPS: "-6.0543800, 105.9281509",
          Status: "Aktif",
          Catatan: "OPM +10 dbm",
        },
        {
          ID_Infra: "ODP-7455",
          Jenis: "ODP",
          Nama_Perangkat: "ODP-P2-WLR-MUZ",
          Parent_Uplink: "OLT-GLOBAL-2PON (SERVER-4995)",
          Splitter_Passive: "Passive Splitter 1:4",
          Splitter_Distribusi: "Distribusi Splitter 1:8",
          Kapasitas_Port: 8,
          Koordinat_GPS: "-6.0539171, 105.9281509",
          Status: "Aktif",
          Catatan: "Rumah Muiz",
        },
      ];
    }

    const wb = XLSX.utils.book_new();
    const wsData = XLSX.utils.json_to_sheet(rowsData);
    wsData["!cols"] = [
      { wch: 14 },
      { wch: 10 },
      { wch: 22 },
      { wch: 30 },
      { wch: 34 },
      { wch: 26 },
      { wch: 15 },
      { wch: 24 },
      { wch: 11 },
      { wch: 34 },
    ];
    XLSX.utils.book_append_sheet(wb, wsData, "Infrastruktur");

    const refRows = [
      {
        Pilihan_Jenis: "SERVER",
        Pilihan_Splitter_Passive: "-",
        Pilihan_Splitter_Distribusi: "Non-Splitter (OLT/PON)",
        Pilihan_Kapasitas_Port: 2,
      },
      {
        Pilihan_Jenis: "ODC",
        Pilihan_Splitter_Passive: "Tanpa Splitter Passive (Direct Core)",
        Pilihan_Splitter_Distribusi: "Distribusi Splitter 1:4",
        Pilihan_Kapasitas_Port: 4,
      },
      {
        Pilihan_Jenis: "ODP",
        Pilihan_Splitter_Passive: "Passive Splitter 1:2",
        Pilihan_Splitter_Distribusi: "Distribusi Splitter 1:8",
        Pilihan_Kapasitas_Port: 8,
      },
      {
        Pilihan_Jenis: "",
        Pilihan_Splitter_Passive: "Passive Splitter 1:4",
        Pilihan_Splitter_Distribusi: "Distribusi Splitter 1:16",
        Pilihan_Kapasitas_Port: 16,
      },
      {
        Pilihan_Jenis: "",
        Pilihan_Splitter_Passive: "Passive Splitter 1:8",
        Pilihan_Splitter_Distribusi: "Distribusi Splitter 1:32",
        Pilihan_Kapasitas_Port: 32,
      },
    ];
    const wsRef = XLSX.utils.json_to_sheet(refRows);
    XLSX.utils.book_append_sheet(wb, wsRef, "Referensi_Dropdown");

    const fileName = mode === "isi" ? "data_infrastruktur_pandawa.xlsx" : "template_kosong_infrastruktur_pandawa.xlsx";
    XLSX.writeFile(wb, fileName);
    showToast(`File ${fileName} berhasil diunduh`);
  } catch (err) {
    showToast("Gagal membuat file Excel: " + err.message, "error");
  }
}

function openUploadInfraExcelModal() {
  setModalSize("default");
  document.getElementById("universalModalTitle").textContent = "Unggah Data Infrastruktur (Excel)";
  document.getElementById("universalModalBody").innerHTML = `
    <div class="alert alert-info small mb-3">
      <strong>100% Kompatibel dengan Sheet Infrastruktur Lama:</strong><br>
      Mendukung penuh kolom <code>ID_Infra</code> (otomatis dibuat jika kosong), <code>Jenis</code>, <code>Nama_Perangkat</code>, <code>Parent_Uplink</code>, <code>Splitter_Passive</code>, <code>Splitter_Distribusi</code>, <code>Kapasitas_Port</code>, <code>Koordinat_GPS</code>, <code>Status</code>, dan <code>Catatan</code>.
    </div>
    <form id="form-upload-infra-excel" class="psb-unified-form">
      <div class="mb-3">
        <label class="form-label small fw-600 mb-1">Pilih File Excel (.xlsx / .xls)</label>
        <div class="input-group psb-input-group">
          <span class="input-group-text"><i class="bi bi-file-earmark-spreadsheet text-success"></i></span>
          <input type="file" id="excel-infra-file" class="form-control" accept=".xlsx,.xls" required>
        </div>
      </div>
      <button type="submit" class="btn btn-primary-solid w-100" id="btn-submit-infra-excel">
        <i class="bi bi-cloud-upload me-1"></i> Proses & Simpan ke Database
      </button>
    </form>`;
  universalModal.show();

  document.getElementById("form-upload-infra-excel").onsubmit = async (e) => {
    e.preventDefault();
    const file = document.getElementById("excel-infra-file").files[0];
    if (!file) return;
    const btn = document.getElementById("btn-submit-infra-excel");
    btn.disabled = true;
    btn.textContent = "Memproses baris Excel...";
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array" });
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "" });
      if (!rows.length) throw new Error("Sheet pertama pada file Excel kosong.");
      let sukses = 0,
        gagal = 0;
      for (const r of rows) {
        const jenis = String(r.Jenis || r.jenis || "ODP").trim().toUpperCase();
        const namaPerangkat = String(r.Nama_Perangkat || r.nama_perangkat || "").trim();
        const rawKodeInfra = String(r.ID_Infra || r.id_infra || r.kode_infra || "").trim();
        const parentUplink = String(r.Parent_Uplink || r.parent_uplink || "").trim();
        const splitterPassive = String(r.Splitter_Passive || r.splitter_passive || "").trim();
        const splitterDist = String(r.Splitter_Distribusi || r.splitter_distribusi || "").trim();
        const kapasitasPort = Number(String(r.Kapasitas_Port ?? r.kapasitas_port ?? 8).replace(/[^0-9]/g, "")) || 8;
        const koordinat = String(r.Koordinat_GPS || r.koordinat_gps || r.koordinat || "").trim();
        const status = String(r.Status || r.status || "Aktif").trim();
        const catatan = String(r.Catatan || r.catatan || r.keterangan || r.lokasi || "").trim();
        if (!namaPerangkat) {
          gagal++;
          continue;
        }
        const existing = allInfra.find(
          (item) =>
            (rawKodeInfra && item.kode_infra === rawKodeInfra) ||
            (item.nama_perangkat && item.nama_perangkat === namaPerangkat)
        );
        const kodeInfra = rawKodeInfra || existing?.kode_infra || generateAutoInfraId(jenis);
        const payload = {
          kode_infra: kodeInfra,
          jenis,
          nama_perangkat: namaPerangkat,
          parent_uplink: parentUplink,
          splitter_passive: splitterPassive,
          splitter_distribusi: splitterDist,
          kapasitas_port: kapasitasPort,
          koordinat,
          status,
          keterangan: catatan,
          lokasi: catatan,
        };
        try {
          if (existing) await apiFetch(`/api/master/infra/${existing.id}`, { method: "PUT", body: JSON.stringify(payload) });
          else await apiFetch("/api/master/infra", { method: "POST", body: JSON.stringify(payload) });
          sukses++;
        } catch (_) {
          gagal++;
        }
      }
      universalModal.hide();
      showToast(
        `Impor Infrastruktur selesai: ${sukses} perangkat berhasil${gagal ? `, ${gagal} baris dilewati` : ""}.`
      );
      await loadInfrastruktur();
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      btn.disabled = false;
      btn.innerHTML = '<i class="bi bi-cloud-upload me-1"></i> Proses & Simpan ke Database';
    }
  };
}

window.loadInfrastruktur = loadInfrastruktur;
window.renderInfraTable = renderInfraTable;
window.handleInfraFilterChange = handleInfraFilterChange;
window.changeInfraPageSize = changeInfraPageSize;
window.goToInfraPage = goToInfraPage;
window.openInfraForm = openInfraForm;
window.openInfraModal = openInfraForm;
window.closeInfraForm = closeInfraForm;
window.deleteInfra = deleteInfra;
window.openInfraGoogleMaps = openInfraGoogleMaps;
window.toggleEditCoordInfra = toggleEditCoordInfra;
window.ambilGpsInfra = ambilGpsInfra;
window.downloadInfraExcel = downloadInfraExcel;
window.openUploadInfraExcelModal = openUploadInfraExcelModal;