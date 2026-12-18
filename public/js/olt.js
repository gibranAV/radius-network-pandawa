// File: public/js/olt.js (MODUL MANAJEMEN MULTI-OLT & MONITORING REDAMAN OPTIK)

let allOlts = [];
let allOltOnus = [];
let allPonMappings = [];
let activeOltTab = "devices";

function formatSanitizedOnuPreview(pppoeUser, namaPelanggan, fallbackCode = "ONU") {
  const secretPart = String(pppoeUser || fallbackCode || "ID")
    .trim()
    .replace(/\s+/g, "_")
    .replace(/[^a-zA-Z0-9@._-]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");

  const namaPart = String(namaPelanggan || "PELANGGAN")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "_")
    .replace(/[^A-Z0-9_-]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");

  return `${secretPart || "ID"}_${namaPart || "PELANGGAN"}`.slice(0, 48);
}

async function initOltPage() {
  try {
    const [oltRes, onuRes, ponRes, plgRes] = await Promise.all([
      apiFetch("/api/olt"),
      apiFetch("/api/olt/onus"),
      apiFetch("/api/olt/pon-mapping"),
      allPelanggan.length ? Promise.resolve({ data: allPelanggan }) : apiFetch("/api/pelanggan"),
    ]);

    allOlts = oltRes.data || [];
    allOltOnus = onuRes.data || [];
    allPonMappings = ponRes.data || [];
    if (!allPelanggan.length) {
      allPelanggan = plgRes.data || plgRes.pelanggan || plgRes || [];
    }

    updateOltKpiCards(oltRes.summary || {});
    populateOltFilterDropdowns();
    renderOltDevicesTable();
    renderOltOnuTable();
    renderOltPonMappingTable();
  } catch (err) {
    showToast(err.message, "error");
  }
}

function updateOltKpiCards(summary) {
  const elTotal = document.getElementById("kpi-olt-total");
  const elOnline = document.getElementById("kpi-olt-online");
  const elPon = document.getElementById("kpi-olt-pon");
  const elOdp = document.getElementById("kpi-olt-odp");
  const elOnuOnline = document.getElementById("kpi-onu-online");
  const elOnuSehat = document.getElementById("kpi-onu-sehat");
  const elOnuKritis = document.getElementById("kpi-onu-kritis");

  if (elTotal) elTotal.textContent = summary.total_olt ?? allOlts.length;
  if (elOnline) elOnline.textContent = `${summary.olt_online ?? 0} OLT Online`;
  if (elPon) elPon.textContent = `${summary.total_pon ?? 0} PON`;
  if (elOdp) elOdp.textContent = `${summary.total_odp_terhubung ?? 0} ODP terhubung`;
  if (elOnuOnline) elOnuOnline.textContent = summary.onu_online ?? 0;
  if (elOnuSehat) elOnuSehat.textContent = `${summary.onu_sehat ?? 0} sinyal di atas -25 dBm`;
  if (elOnuKritis) elOnuKritis.textContent = summary.onu_kritis ?? 0;
}

function populateOltFilterDropdowns() {
  const optsHtml =
    '<option value="ALL">Semua OLT</option>' +
    allOlts.map((o) => `<option value="${o.id}">${o.kode_olt} — ${o.nama_olt}</option>`).join("");

  const selOnuOlt = document.getElementById("filter-onu-olt");
  const selPonOlt = document.getElementById("filter-pon-olt");
  if (selOnuOlt) {
    const prev = selOnuOlt.value;
    selOnuOlt.innerHTML = optsHtml;
    if (prev) selOnuOlt.value = prev;
  }
  if (selPonOlt) {
    const prev = selPonOlt.value;
    selPonOlt.innerHTML = optsHtml;
    if (prev) selPonOlt.value = prev;
  }
}

function switchOltTab(tab) {
  activeOltTab = tab;
  const tabs = ["devices", "onu", "pon"];
  tabs.forEach((t) => {
    const btn = document.getElementById(`tab-btn-olt-${t}`);
    const panel = document.getElementById(`olt-panel-${t}`);
    if (btn) btn.classList.toggle("active", t === tab);
    if (panel) panel.style.display = t === tab ? "block" : "none";
  });
}

// ================= TAB 1: DAFTAR PERANGKAT MULTI-OLT =================
function renderOltDevicesTable() {
  const tbody = document.getElementById("olt-devices-tbody");
  if (!tbody) return;

  const q = (document.getElementById("search-olt-devices")?.value || "").toLowerCase().trim();
  const filtered = allOlts.filter((o) => {
    if (!q) return true;
    return (
      String(o.nama_olt || "").toLowerCase().includes(q) ||
      String(o.kode_olt || "").toLowerCase().includes(q) ||
      String(o.ip_address || "").toLowerCase().includes(q) ||
      String(o.vendor || "").toLowerCase().includes(q)
    );
  });

  const infoEl = document.getElementById("info-jumlah-olt");
  if (infoEl) infoEl.textContent = `${filtered.length} perangkat OLT`;

  tbody.innerHTML =
    filtered
      .map((o) => {
        const safeJson = JSON.stringify(o).replace(/'/g, "&#39;");
        const safeName = String(o.nama_olt || "").replace(/'/g, "\\'");
        const isOnline = o.status_koneksi === "Online";
        const isUnreachable = o.status_koneksi === "Unreachable";
        const statusBadge = isOnline
          ? '<span class="status-badge online"><span class="pulse-dot online"></span>Online</span>'
          : isUnreachable
          ? '<span class="status-badge offline"><span class="pulse-dot"></span>Unreachable</span>'
          : `<span class="status-badge neutral">${o.status_koneksi || "Belum Dicek"}</span>`;

        const vendorBadgeCls =
          String(o.vendor || "").toUpperCase() === "VSOL"
            ? "bg-primary-soft text-primary"
            : String(o.vendor || "").toUpperCase() === "GLOBAL"
            ? "bg-emerald-soft text-emerald"
            : "bg-indigo-soft text-indigo";

        return `
      <tr>
        <td class="mob-card-head">
          <div class="mob-head-top">
            <div class="mob-head-title">
              <span class="fw-800">${o.nama_olt || "-"}</span>
            </div>
            <div class="mob-head-badge d-lg-none">
              ${statusBadge}
            </div>
          </div>
          <div class="mt-1 d-flex flex-wrap align-items-center gap-1">
            <span class="badge ${vendorBadgeCls} rounded-pill">${o.vendor || "GPON"}</span>
            <small class="mono-num text-muted-custom">${o.kode_olt || "-"}</small>
            ${o.model ? `<small class="text-muted-custom">• ${o.model}</small>` : ""}
          </div>
        </td>
        <td data-label="IP & Protokol">
          <div class="mono-num fw-700 text-link-blue">${o.ip_address || "-"}</div>
          <small class="text-muted-custom">${o.protokol || "Telnet"} • Port ${o.port_koneksi || 23}</small>
        </td>
        <td data-label="Kapasitas & Uplink">
          <div class="fw-700 mono-num">${o.jumlah_pon || 0} Port PON (${o.total_odp || 0} ODP)</div>
          <small class="text-muted-custom">Uplink: ${o.uplink_mikrotik || "-"}</small>
        </td>
        <td data-label="Beban ONU">
          <div class="fw-700 mono-num">${o.onu_online || 0} / ${o.total_onu || 0} Online</div>
          ${
            Number(o.onu_kritis || 0) > 0
              ? `<span class="badge bg-rose-soft text-rose rounded-pill">${o.onu_kritis} Kritis / LOS</span>`
              : `<small class="text-emerald fw-600">Redaman Terkendali</small>`
          }
        </td>
        <td class="d-none d-lg-table-cell" data-label="Status Koneksi">
          ${statusBadge}
        </td>
        <td class="mob-card-actions text-end">
          <div class="mob-btn-group d-inline-flex justify-content-end gap-1">
            <button type="button" class="btn btn-billing-primary btn-act-icon"
              onclick="testOltDevice(${o.id}, this)" title="Tes Koneksi IP & Port OLT">
              <i class="bi bi-wifi"></i><span class="d-lg-none">Tes Koneksi</span>
            </button>
            <button type="button" class="btn btn-act-edit btn-act-icon"
              onclick='openOltForm(${safeJson})' title="Edit Pengaturan OLT">
              <i class="bi bi-pencil-square"></i><span class="d-lg-none">Edit</span>
            </button>
            <button type="button" class="btn btn-act-del btn-act-icon"
              onclick="deleteOltDevice(${o.id}, '${safeName}')" title="Hapus OLT">
              <i class="bi bi-trash3-fill"></i><span class="d-lg-none">Hapus</span>
            </button>
          </div>
        </td>
      </tr>`;
      })
      .join("") ||
    `<tr class="empty-row"><td colspan="6" class="text-center py-4 text-muted-custom">Belum ada perangkat OLT terdaftar. Klik "Tambah Perangkat OLT" untuk memulai.</td></tr>`;
}

function openOltForm(olt = null) {
  const container = document.getElementById("olt-form-container");
  if (!container) return;

  const isEdit = Boolean(olt);
  const vendorVal = olt?.vendor || "VSOL";
  const ponVal = Number(olt?.jumlah_pon || 8);
  const protoVal = olt?.protokol || "Telnet";
  const portVal = Number(olt?.port_koneksi || 23);

  container.innerHTML = `
    <div class="inline-form-card">
      <div class="inline-form-header pb-3 mb-4 border-bottom-subtle">
        <div>
          <h6 class="inline-form-title mb-0">${isEdit ? `Edit Perangkat OLT: ${olt.nama_olt}` : "Tambah Perangkat OLT Baru (Multi-OLT)"}</h6>
          <small class="text-muted-custom">Dukungan perangkat GLOBAL GPON 2-PON, VSOL GPON 8-PON, ZTE, Huawei, maupun OLT GPON/EPON lainnya</small>
        </div>
        <button type="button" class="btn-close-inline" title="Tutup" aria-label="Tutup" onclick="closeInlineForm('olt-form-container')"><i class="bi bi-x-lg"></i><span class="d-none d-sm-inline">Tutup</span></button>
      </div>

      <form id="form-olt-device" class="psb-unified-form">
        <div class="bc-editor-box mb-4">
          <div class="d-flex align-items-center gap-2 pb-2 mb-3 border-bottom-subtle">
            <span class="badge bg-primary-soft text-primary rounded-2 px-2 py-1"><i class="bi bi-hdd-rack-fill"></i></span>
            <span class="small fw-800 text-uppercase">1. Identitas Fisik & Kapasitas PON</span>
          </div>

          <div class="row g-3">
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Nama Identitas OLT <span class="text-danger">*</span></label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-hdd-network text-primary"></i></span>
                <input type="text" id="olt-nama" class="form-control" value="${olt?.nama_olt || ""}"
                  placeholder="Contoh: OLT-02 VSOL 8-PON" required>
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Vendor / Firmware OLT</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-cpu text-primary"></i></span>
                <select id="olt-vendor" class="form-select">
                  <option value="VSOL" ${vendorVal === "VSOL" ? "selected" : ""}>VSOL GPON / EPON</option>
                  <option value="GLOBAL" ${vendorVal === "GLOBAL" ? "selected" : ""}>GLOBAL GPON / EPON</option>
                  <option value="ZTE" ${vendorVal === "ZTE" ? "selected" : ""}>ZTE C300 / C320</option>
                  <option value="HUAWEI" ${vendorVal === "HUAWEI" ? "selected" : ""}>HUAWEI MA5608T / MA5800</option>
                  <option value="LAINNYA" ${vendorVal === "LAINNYA" ? "selected" : ""}>Lainnya (Standar CLI)</option>
                </select>
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Jumlah Port PON</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-ethernet text-emerald"></i></span>
                <select id="olt-pon" class="form-select mono-num">
                  <option value="2" ${ponVal === 2 ? "selected" : ""}>2 Port PON</option>
                  <option value="4" ${ponVal === 4 ? "selected" : ""}>4 Port PON</option>
                  <option value="8" ${ponVal === 8 ? "selected" : ""}>8 Port PON</option>
                  <option value="16" ${ponVal === 16 ? "selected" : ""}>16 Port PON</option>
                </select>
              </div>
            </div>

            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Tipe / Model Perangkat</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-tag"></i></span>
                <input type="text" id="olt-model" class="form-control" value="${olt?.model || ""}"
                  placeholder="Contoh: V1600G1-B / GPON-2PON">
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Interface Uplink MikroTik</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-router text-emerald"></i></span>
                <input type="text" id="olt-uplink" class="form-control mono-num" value="${olt?.uplink_mikrotik || ""}"
                  placeholder="Contoh: ether7 (RB1100x4)">
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Catatan Lokasi / Rak</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-geo-alt"></i></span>
                <input type="text" id="olt-catatan" class="form-control" value="${olt?.catatan || ""}"
                  placeholder="Contoh: Server Utama Anyar">
              </div>
            </div>
          </div>
        </div>

        <div class="bc-editor-box mb-4">
          <div class="d-flex align-items-center gap-2 pb-2 mb-3 border-bottom-subtle">
            <span class="badge bg-emerald-soft text-emerald rounded-2 px-2 py-1"><i class="bi bi-terminal-fill"></i></span>
            <span class="small fw-800 text-uppercase">2. Koneksi Remote CLI & Kredensial Login</span>
          </div>

          <div class="row g-3">
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">IP Management OLT <span class="text-danger">*</span></label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-globe2 text-primary"></i></span>
                <input type="text" id="olt-ip" class="form-control mono-num" value="${olt?.ip_address || ""}"
                  placeholder="Contoh: 172.16.90.200" required>
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Protokol Komunikasi</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-hdd-network"></i></span>
                <select id="olt-proto" class="form-select" onchange="syncOltDefaultPort(this.value)">
                  <option value="Telnet" ${protoVal === "Telnet" ? "selected" : ""}>Telnet CLI (Port 23)</option>
                  <option value="SSH" ${protoVal === "SSH" ? "selected" : ""}>SSH CLI (Port 22)</option>
                  <option value="HTTP" ${protoVal === "HTTP" ? "selected" : ""}>HTTP Web UI (Port 80)</option>
                  <option value="SNMP" ${protoVal === "SNMP" ? "selected" : ""}>SNMP Monitoring (Port 161)</option>
                </select>
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Port Koneksi</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-plug"></i></span>
                <input type="number" id="olt-port" class="form-control mono-num" value="${portVal}" required>
              </div>
            </div>

            <div class="col-md-6">
              <label class="form-label small fw-600 mb-1">Username Admin OLT</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-person-badge"></i></span>
                <input type="text" id="olt-user" class="form-control mono-num" value="${olt?.username || "admin"}">
              </div>
            </div>
            <div class="col-md-6">
              <label class="form-label small fw-600 mb-1">${isEdit ? "Password Baru (Kosongkan jika tetap)" : "Password Admin OLT"}</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-shield-lock"></i></span>
                <input type="password" id="olt-pass" class="form-control"
                  placeholder="${isEdit ? "•••••••• (tidak diubah)" : "Masukkan password login OLT"}">
              </div>
            </div>
          </div>
        </div>

        <div class="d-flex flex-wrap justify-content-end gap-2 pt-2 border-top-subtle">
          <button type="button" class="btn btn-subtle" onclick="closeInlineForm('olt-form-container')">Batal</button>
          <button type="submit" class="btn btn-primary-solid">
            <i class="bi bi-floppy-fill"></i>
            <span>${isEdit ? "Simpan Perubahan OLT" : "Simpan & Uji Koneksi OLT"}</span>
          </button>
        </div>
      </form>
    </div>`;

  container.scrollIntoView({ behavior: "smooth", block: "nearest" });

  document.getElementById("form-olt-device").onsubmit = async (e) => {
    e.preventDefault();
    const payload = {
      nama_olt: document.getElementById("olt-nama").value.trim(),
      vendor: document.getElementById("olt-vendor").value,
      jumlah_pon: Number(document.getElementById("olt-pon").value),
      model: document.getElementById("olt-model").value.trim(),
      uplink_mikrotik: document.getElementById("olt-uplink").value.trim(),
      catatan: document.getElementById("olt-catatan").value.trim(),
      ip_address: document.getElementById("olt-ip").value.trim(),
      protokol: document.getElementById("olt-proto").value,
      port_koneksi: Number(document.getElementById("olt-port").value),
      username: document.getElementById("olt-user").value.trim(),
      password: document.getElementById("olt-pass").value,
    };

    try {
      const res = await apiFetch(isEdit ? `/api/olt/${olt.id}` : "/api/olt", {
        method: isEdit ? "PUT" : "POST",
        body: JSON.stringify(payload),
      });
      closeInlineForm("olt-form-container");
      showToast(res.message || "Perangkat OLT tersimpan");
      await initOltPage();
    } catch (err) {
      showToast(err.message, "error");
    }
  };
}

function syncOltDefaultPort(proto) {
  const portInput = document.getElementById("olt-port");
  if (!portInput) return;
  const mapPort = { Telnet: 23, SSH: 22, HTTP: 80, SNMP: 161 };
  if (mapPort[proto]) portInput.value = mapPort[proto];
}

async function testOltDevice(id, btn) {
  const oldHtml = btn ? btn.innerHTML : "";
  if (btn) btn.disabled = true;
  try {
    const res = await apiFetch(`/api/olt/${id}/test-connection`, { method: "POST" });
    showToast(res.message, res.ok ? "success" : "warning");
    await initOltPage();
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = oldHtml;
    }
  }
}

async function deleteOltDevice(id, nama) {
  if (!confirm(`Hapus perangkat OLT "${nama}"? Seluruh cache ONU pada OLT ini akan ikut dihapus.`)) return;
  try {
    const res = await apiFetch(`/api/olt/${id}`, { method: "DELETE" });
    showToast(res.message || "Perangkat OLT dihapus");
    await initOltPage();
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function syncAllOltData() {
  const btn = document.getElementById("btn-sync-olt-all");
  const oldHtml = btn ? btn.innerHTML : "";
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span><span>Menyinkronkan...</span>';
  }
  try {
    const res = await apiFetch("/api/olt/sync-onus", { method: "POST", body: JSON.stringify({}) });
    showToast(res.message || "Sinkronisasi OLT selesai");
    await initOltPage();
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = oldHtml;
    }
  }
}

// ================= TAB 2: MONITORING REDAMAN & SYNC NAMA ONU =================
function getRxPowerBadge(rxRaw, statusOnu) {
  if (String(statusOnu || "").toUpperCase() === "LOS") {
    return '<span class="badge bg-rose-soft text-rose rounded-pill mono-num">LOS (Putus)</span>';
  }
  if (rxRaw === null || rxRaw === undefined || rxRaw === "") {
    return '<span class="badge bg-slate-soft text-slate rounded-pill mono-num">Belum Terbaca</span>';
  }
  const rx = Number(rxRaw);
  if (isNaN(rx)) return `<span class="badge bg-slate-soft text-slate rounded-pill mono-num">${rxRaw}</span>`;

  if (rx <= -27.7) {
    return `<span class="badge bg-rose-soft text-rose rounded-pill mono-num">${rx.toFixed(2)} dBm (Kritis)</span>`;
  }
  if (rx <= -25.1) {
    return `<span class="badge bg-amber-soft text-amber rounded-pill mono-num">${rx.toFixed(2)} dBm (Waspada)</span>`;
  }
  return `<span class="badge bg-emerald-soft text-emerald rounded-pill mono-num">${rx.toFixed(2)} dBm (Sehat)</span>`;
}

function renderOltOnuTable() {
  const tbody = document.getElementById("olt-onu-tbody");
  if (!tbody) return;

  const q = (document.getElementById("search-olt-onu")?.value || "").toLowerCase().trim();
  const filterOlt = document.getElementById("filter-onu-olt")?.value || "ALL";
  const filterSig = document.getElementById("filter-onu-signal")?.value || "ALL";

  const filtered = allOltOnus.filter((u) => {
    const matchOlt = filterOlt === "ALL" || String(u.olt_id) === String(filterOlt);
    const rx = u.rx_power !== null && u.rx_power !== undefined ? Number(u.rx_power) : null;
    const isLos = String(u.status_onu || "").toUpperCase() === "LOS";

    let matchSig = true;
    if (filterSig === "SEHAT") matchSig = !isLos && rx !== null && rx > -25.0;
    else if (filterSig === "WASPADA") matchSig = !isLos && rx !== null && rx <= -25.1 && rx > -27.7;
    else if (filterSig === "KRITIS") matchSig = isLos || (rx !== null && rx <= -27.7);

    const matchQ =
      !q ||
      String(u.nama_pelanggan || "").toLowerCase().includes(q) ||
      String(u.pppoe_user || "").toLowerCase().includes(q) ||
      String(u.nama_onu || "").toLowerCase().includes(q) ||
      String(u.target_nama_olt || "").toLowerCase().includes(q) ||
      String(u.sn_ont || "").toLowerCase().includes(q) ||
      String(u.nama_odp || "").toLowerCase().includes(q);

    return matchOlt && matchSig && matchQ;
  });

  tbody.innerHTML =
    filtered
      .map((u) => {
        const namaPlg = u.nama_pelanggan ? String(u.nama_pelanggan).toUpperCase() : "BELUM TERHUBUNG KLIEN";
        const targetFormat = u.target_nama_olt || u.nama_onu || "-";
        const isOnline = String(u.status_onu || "Online") === "Online";
        const statusBadge = isOnline
          ? '<span class="status-badge online"><span class="pulse-dot online"></span>Online</span>'
          : `<span class="status-badge offline"><span class="pulse-dot"></span>${u.status_onu || "Offline"}</span>`;

        return `
      <tr>
        <td class="mob-card-head">
          <div class="mob-head-top">
            <div class="mob-head-title">
              <span class="fw-800">${namaPlg}</span>
            </div>
            <div class="mob-head-badge d-lg-none">
              ${statusBadge}
            </div>
          </div>
          <div class="mt-1">
            <span class="badge bg-primary-soft text-primary rounded-pill mono-num">${targetFormat}</span>
          </div>
        </td>
        <td data-label="OLT / PON / ID ONU">
          <div class="fw-700">${u.nama_olt || "-"}</div>
          <small class="mono-num text-muted-custom">PON ${u.pon_port} • ONU ID ${u.onu_id}</small>
        </td>
        <td data-label="SN ONT & ODP">
          <div class="mono-num fw-700 text-link-blue">${u.sn_ont || "-"}</div>
          <small class="text-muted-custom">ODP: ${u.nama_odp || "-"}</small>
        </td>
        <td data-label="Redaman RX">
          ${getRxPowerBadge(u.rx_power, u.status_onu)}
        </td>
        <td class="d-none d-lg-table-cell" data-label="Status ONU">
          ${statusBadge}
        </td>
        <td class="mob-card-actions text-end">
          <div class="mob-btn-group d-inline-flex justify-content-end gap-1">
            ${
              u.pelanggan_id
                ? `<button type="button" class="btn btn-billing-success btn-act-icon"
                    onclick="pushSingleOnuName(${u.id}, this)" title="Kirim Format ID_SECRET_NAMA_PELANGGAN ke OLT">
                    <i class="bi bi-cloud-upload-fill"></i><span class="d-lg-none">Sync Nama</span>
                  </button>`
                : ""
            }
            <button type="button" class="btn btn-billing-primary btn-act-icon"
              onclick="rebootSingleOnu(${u.id}, this)" title="Remote Reboot ONT">
              <i class="bi bi-arrow-clockwise"></i><span class="d-lg-none">Reboot</span>
            </button>
            <button type="button" class="btn btn-act-del btn-act-icon"
              onclick="deleteOnuSlot(${u.id})" title="Hapus Slot ONU">
              <i class="bi bi-trash3-fill"></i><span class="d-lg-none">Hapus</span>
            </button>
          </div>
        </td>
      </tr>`;
      })
      .join("") ||
    `<tr class="empty-row"><td colspan="6" class="text-center py-4 text-muted-custom">Belum ada data ONU terdaftar. Klik "Registrasi Slot ONU" atau "Sinkronisasi OLT & ONU".</td></tr>`;
}

function openOnuSlotForm() {
  const container = document.getElementById("olt-form-container");
  if (!container) return;

  if (!allOlts.length) {
    return showToast("Tambahkan perangkat OLT terlebih dahulu sebelum mendaftarkan slot ONU.", "warning");
  }

  const oltOptions = allOlts
    .map((o) => `<option value="${o.id}" data-pon="${o.jumlah_pon}">${o.kode_olt} — ${o.nama_olt} (${o.jumlah_pon} PON)</option>`)
    .join("");

  const plgOptions = allPelanggan
    .filter((p) => p.status !== "Putus")
    .map((p) => {
      const nama = String(p.nama_pelanggan || p.nama || "-").toUpperCase();
      const preview = formatSanitizedOnuPreview(p.pppoe_user, nama, p.kode_pelanggan);
      return `<option value="${p.id}" data-preview="${preview}">${nama} (${p.pppoe_user || p.kode_pelanggan})</option>`;
    })
    .join("");

  container.innerHTML = `
    <div class="inline-form-card">
      <div class="inline-form-header pb-3 mb-4 border-bottom-subtle">
        <div>
          <h6 class="inline-form-title mb-0">Registrasi / Pemetaan Slot ONU & Redaman Optik</h6>
          <small class="text-muted-custom">Hubungkan slot ONU pada OLT ke data pelanggan (otomatis menggunakan format ID_SECRET_NAMA_PELANGGAN)</small>
        </div>
        <button type="button" class="btn-close-inline" title="Tutup" aria-label="Tutup" onclick="closeInlineForm('olt-form-container')"><i class="bi bi-x-lg"></i><span class="d-none d-sm-inline">Tutup</span></button>
      </div>

      <form id="form-onu-slot" class="psb-unified-form">
        <div class="bc-editor-box mb-4">
          <div class="row g-3">
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Perangkat OLT <span class="text-danger">*</span></label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-hdd-rack text-primary"></i></span>
                <select id="onu-olt-id" class="form-select" required>
                  ${oltOptions}
                </select>
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Nomor Port PON <span class="text-danger">*</span></label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-ethernet text-emerald"></i></span>
                <input type="number" id="onu-pon-port" class="form-control mono-num" min="1" max="16" value="1" required>
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Nomor ID ONU (1–128) <span class="text-danger">*</span></label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-hash"></i></span>
                <input type="number" id="onu-id-num" class="form-control mono-num" min="1" max="128" value="1" required>
              </div>
            </div>

            <div class="col-md-6">
              <label class="form-label small fw-600 mb-1">Pilih Pelanggan Terhubung</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-person-check text-primary"></i></span>
                <select id="onu-plg-id" class="form-select" onchange="updateOnuNamePreview()">
                  <option value="">-- Pilih Pelanggan --</option>
                  ${plgOptions}
                </select>
              </div>
            </div>
            <div class="col-md-6">
              <label class="form-label small fw-600 mb-1">Preview Format Nama di OLT (ID_SECRET_NAMA_PELANGGAN)</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-tag-fill text-emerald"></i></span>
                <input type="text" id="onu-name-preview" class="form-control mono-num bg-subtle-input"
                  placeholder="Otomatis terisi saat memilih pelanggan" readonly>
              </div>
            </div>

            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Serial Number (SN) ONT</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-upc-scan"></i></span>
                <input type="text" id="onu-sn" class="form-control mono-num" placeholder="Contoh: ZTEGC8123456">
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Redaman RX Power (dBm)</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-activity text-warning"></i></span>
                <input type="number" step="0.01" id="onu-rx" class="form-control mono-num" placeholder="Contoh: -19.45">
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Status ONU</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-broadcast"></i></span>
                <select id="onu-status" class="form-select">
                  <option value="Online" selected>Online</option>
                  <option value="LOS">LOS (Kabel Putus)</option>
                  <option value="DyingGasp">DyingGasp (Mati Listrik)</option>
                  <option value="Offline">Offline</option>
                </select>
              </div>
            </div>

            <div class="col-12">
              <div class="form-check mt-1">
                <input class="form-check-input" type="checkbox" id="onu-push-now" checked>
                <label class="form-check-label small fw-600" for="onu-push-now">
                  Langsung kirim nama pelanggan (format ID_SECRET_NAMA_PELANGGAN) ke perangkat OLT sekarang
                </label>
              </div>
            </div>
          </div>
        </div>

        <div class="d-flex flex-wrap justify-content-end gap-2 pt-2 border-top-subtle">
          <button type="button" class="btn btn-subtle" onclick="closeInlineForm('olt-form-container')">Batal</button>
          <button type="submit" class="btn btn-primary-solid">
            <i class="bi bi-floppy-fill"></i>
            <span>Simpan Slot ONU</span>
          </button>
        </div>
      </form>
    </div>`;

  container.scrollIntoView({ behavior: "smooth", block: "nearest" });

  document.getElementById("form-onu-slot").onsubmit = async (e) => {
    e.preventDefault();
    const payload = {
      olt_id: Number(document.getElementById("onu-olt-id").value),
      pon_port: Number(document.getElementById("onu-pon-port").value),
      onu_id: Number(document.getElementById("onu-id-num").value),
      pelanggan_id: document.getElementById("onu-plg-id").value || null,
      sn_ont: document.getElementById("onu-sn").value.trim().toUpperCase(),
      rx_power: document.getElementById("onu-rx").value,
      status_onu: document.getElementById("onu-status").value,
      push_to_olt: document.getElementById("onu-push-now").checked,
    };

    try {
      const res = await apiFetch("/api/olt/onus", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      closeInlineForm("olt-form-container");
      showToast(res.message || "Data slot ONU tersimpan");
      await initOltPage();
    } catch (err) {
      showToast(err.message, "error");
    }
  };
}

function updateOnuNamePreview() {
  const sel = document.getElementById("onu-plg-id");
  const prevEl = document.getElementById("onu-name-preview");
  if (!sel || !prevEl) return;
  const opt = sel.options[sel.selectedIndex];
  prevEl.value = opt?.dataset?.preview || "";
}

async function pushSingleOnuName(onuPk, btn) {
  const oldHtml = btn ? btn.innerHTML : "";
  if (btn) btn.disabled = true;
  try {
    const res = await apiFetch(`/api/olt/onus/${onuPk}/sync-name`, { method: "POST" });
    showToast(res.message || "Nama pelanggan berhasil dikirim ke OLT");
    await initOltPage();
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = oldHtml;
    }
  }
}

async function bulkSyncNamesToOlt() {
  const filterOlt = document.getElementById("filter-onu-olt")?.value || "ALL";
  const btn = document.getElementById("btn-bulk-sync-names");
  const oldHtml = btn ? btn.innerHTML : "";
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span><span>Mengirim ke OLT...</span>';
  }
  try {
    const res = await apiFetch("/api/olt/sync-names-bulk", {
      method: "POST",
      body: JSON.stringify({ olt_id: filterOlt !== "ALL" ? Number(filterOlt) : null }),
    });
    showToast(res.message || "Sinkronisasi nama massal selesai");
    await initOltPage();
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = oldHtml;
    }
  }
}

async function rebootSingleOnu(onuPk, btn) {
  if (!confirm("Kirim perintah restart (reboot) ke ONT pelanggan ini melalui OLT?")) return;
  const oldHtml = btn ? btn.innerHTML : "";
  if (btn) btn.disabled = true;
  try {
    const res = await apiFetch(`/api/olt/onus/${onuPk}/reboot`, { method: "POST" });
    showToast(res.message || "Perintah reboot dikirim");
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = oldHtml;
    }
  }
}

async function deleteOnuSlot(onuPk) {
  if (!confirm("Hapus entri slot ONU ini dari daftar monitoring?")) return;
  try {
    const res = await apiFetch(`/api/olt/onus/${onuPk}`, { method: "DELETE" });
    showToast(res.message || "Entri ONU dihapus");
    await initOltPage();
  } catch (err) {
    showToast(err.message, "error");
  }
}

// ================= TAB 3: PEMETAAN PORT PON -> ODP =================
function renderOltPonMappingTable() {
  const tbody = document.getElementById("olt-pon-tbody");
  if (!tbody) return;

  const q = (document.getElementById("search-olt-pon")?.value || "").toLowerCase().trim();
  const filterOlt = document.getElementById("filter-pon-olt")?.value || "ALL";

  const filtered = allPonMappings.filter((m) => {
    const matchOlt = filterOlt === "ALL" || String(m.olt_id) === String(filterOlt);
    const matchQ =
      !q ||
      String(m.nama_perangkat || "").toLowerCase().includes(q) ||
      String(m.kode_infra || "").toLowerCase().includes(q) ||
      String(m.nama_olt || "").toLowerCase().includes(q);
    return matchOlt && matchQ;
  });

  tbody.innerHTML =
    filtered
      .map((m) => {
        const oltSelectHtml =
          '<option value="">-- Belum Dipetakan --</option>' +
          allOlts
            .map(
              (o) =>
                `<option value="${o.id}" ${String(m.olt_id) === String(o.id) ? "selected" : ""}>${o.kode_olt} — ${o.nama_olt}</option>`
            )
            .join("");

        let ponOptions = '<option value="">-- PON --</option>';
        for (let p = 1; p <= 16; p++) {
          ponOptions += `<option value="${p}" ${Number(m.pon_port) === p ? "selected" : ""}>PON ${p}</option>`;
        }

        return `
      <tr>
        <td class="mob-card-head">
          <div class="mob-head-top">
            <div class="mob-head-title">
              <span class="fw-800">${m.nama_perangkat || "-"}</span>
            </div>
            <div class="mob-head-badge d-lg-none">
              <span class="badge-infra-odp">${m.kode_infra || "ODP"}</span>
            </div>
          </div>
          <small class="text-muted-custom d-none d-lg-inline mono-num">${m.kode_infra || "-"}</small>
        </td>
        <td data-label="Klien Aktif / Port">
          <span class="mono-num fw-700">${m.klien_aktif || 0} / ${m.kapasitas_port || 8} Port</span>
        </td>
        <td data-label="Perangkat OLT Induk">
          <select id="map-olt-${m.id}" class="form-select form-select-sm">
            ${oltSelectHtml}
          </select>
        </td>
        <td data-label="Port PON">
          <select id="map-pon-${m.id}" class="form-select form-select-sm mono-num">
            ${ponOptions}
          </select>
        </td>
        <td class="mob-card-actions text-end">
          <div class="mob-btn-group d-inline-flex justify-content-end gap-1">
            <button type="button" class="btn btn-billing-primary" onclick="saveOdpPonMapping(${m.id}, this)">
              <i class="bi bi-check2-circle"></i>
              <span>Simpan Relasi</span>
            </button>
          </div>
        </td>
      </tr>`;
      })
      .join("") ||
    `<tr class="empty-row"><td colspan="5" class="text-center py-4 text-muted-custom">Belum ada data ODP di menu Infrastruktur ODP.</td></tr>`;
}

async function saveOdpPonMapping(odpId, btn) {
  const oltId = document.getElementById(`map-olt-${odpId}`)?.value || null;
  const ponPort = document.getElementById(`map-pon-${odpId}`)?.value || null;
  const oldHtml = btn ? btn.innerHTML : "";
  if (btn) btn.disabled = true;

  try {
    const res = await apiFetch(`/api/olt/pon-mapping/${odpId}`, {
      method: "PUT",
      body: JSON.stringify({ olt_id: oltId ? Number(oltId) : null, pon_port: ponPort ? Number(ponPort) : null }),
    });
    showToast(res.message || "Relasi ODP ke Port PON tersimpan");
    await initOltPage();
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = oldHtml;
    }
  }
}

window.initOltPage = initOltPage;
window.switchOltTab = switchOltTab;
window.openOltForm = openOltForm;
window.syncOltDefaultPort = syncOltDefaultPort;
window.testOltDevice = testOltDevice;
window.deleteOltDevice = deleteOltDevice;
window.syncAllOltData = syncAllOltData;
window.openOnuSlotForm = openOnuSlotForm;
window.updateOnuNamePreview = updateOnuNamePreview;
window.pushSingleOnuName = pushSingleOnuName;
window.bulkSyncNamesToOlt = bulkSyncNamesToOlt;
window.rebootSingleOnu = rebootSingleOnu;
window.deleteOnuSlot = deleteOnuSlot;
window.renderOltDevicesTable = renderOltDevicesTable;
window.renderOltOnuTable = renderOltOnuTable;
window.renderOltPonMappingTable = renderOltPonMappingTable;
window.saveOdpPonMapping = saveOdpPonMapping;