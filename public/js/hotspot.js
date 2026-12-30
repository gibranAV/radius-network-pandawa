// File: public/js/hotspot.js

let hsProfilesList = [];
let hsVouchersAll = [];
let hsVouchersFiltered = [];
let hsVoucherPage = 1;
let hsVoucherPageSize = 25;

let hsCashflowAll = [];
let hsCashflowFiltered = [];
let hsCfPage = 1;
let hsCfPageSize = 25;

let hsActiveTab = "voucher";
let hsSettingsCache = {};

let hsVoucherThemeSelected = localStorage.getItem("pandawa_hs_voucher_theme") || "classic-blue";

const VOUCHER_PRINT_THEMES = [
  { id: "classic-blue", name: "1. Classic Biru ISP", bg: "#ffffff", headBg: "#2563eb", headText: "#ffffff", border: "#2563eb", codeCol: "#1e3a8a", text: "#0f172a" },
  { id: "emerald-fresh", name: "2. Emerald Nusantara", bg: "#f0fdf4", headBg: "#059669", headText: "#ffffff", border: "#10b981", codeCol: "#065f46", text: "#064e3b" },
  { id: "cyber-dark", name: "3. Cyber Dark Gold", bg: "#0f172a", headBg: "#f59e0b", headText: "#0f172a", border: "#f59e0b", codeCol: "#fbbf24", text: "#f8fafc" },
  { id: "crimson-pro", name: "4. Merah Putih Tegas", bg: "#fff1f2", headBg: "#e11d48", headText: "#ffffff", border: "#f43f5e", codeCol: "#9f1239", text: "#1e293b" },
  { id: "indigo-modern", name: "5. Indigo Executive", bg: "#eef2ff", headBg: "#4f46e5", headText: "#ffffff", border: "#6366f1", codeCol: "#312e81", text: "#1e1b4b" },
  { id: "amber-warung", name: "6. Kuning Warung Hemat", bg: "#fffbeb", headBg: "#d97706", headText: "#ffffff", border: "#f59e0b", codeCol: "#92400e", text: "#451a03" },
  { id: "teal-ocean", name: "7. Tosca Ocean", bg: "#f0fdfa", headBg: "#0d9488", headText: "#ffffff", border: "#14b8a6", codeCol: "#115e59", text: "#134e4a" },
  { id: "purple-neon", name: "8. Ungu Gaming VIP", bg: "#faf5ff", headBg: "#7c3aed", headText: "#ffffff", border: "#8b5cf6", codeCol: "#4c1d95", text: "#2e1065" },
  { id: "slate-minimal", name: "9. Minimalis Abu Bersih", bg: "#f8fafc", headBg: "#334155", headText: "#ffffff", border: "#64748b", codeCol: "#0f172a", text: "#334155" },
  { id: "bw-thermal", name: "10. Hitam Putih Hemat Tinta", bg: "#ffffff", headBg: "#111827", headText: "#ffffff", border: "#111827", codeCol: "#000000", text: "#111827" },
];

function getActiveVoucherTheme() {
  return VOUCHER_PRINT_THEMES.find((t) => t.id === hsVoucherThemeSelected) || VOUCHER_PRINT_THEMES[0];
}

function renderVoucherThemeSelector() {
  const grid = document.getElementById("voucher-theme-grid");
  if (!grid) return;

  grid.innerHTML = VOUCHER_PRINT_THEMES.map((t) => {
    const active = t.id === hsVoucherThemeSelected;
    return `
      <div class="col-6 col-md-4 col-xl-3">
        <div onclick="pilihTemaVoucher('${t.id}')"
          class="p-2 rounded-3 border ${active ? "border-primary bg-primary-soft" : "bg-subtle"}"
          style="cursor:pointer; transition:all .15s;">
          <div class="d-flex align-items-center gap-2 mb-1">
            <span style="width:14px; height:14px; border-radius:4px; background:${t.headBg}; display:inline-block; flex-shrink:0;"></span>
            <span class="small fw-700 text-truncate">${t.name}</span>
          </div>
          <div style="height:6px; border-radius:3px; background:${t.bg}; border:1px solid ${t.border};"></div>
        </div>
      </div>`;
  }).join("");

  updateVoucherCardPreview();
}

function pilihTemaVoucher(themeId) {
  hsVoucherThemeSelected = themeId;
  localStorage.setItem("pandawa_hs_voucher_theme", themeId);
  renderVoucherThemeSelector();
}

function simpanTemaVoucherPilihan() {
  localStorage.setItem("pandawa_hs_voucher_theme", hsVoucherThemeSelected);
  const t = getActiveVoucherTheme();
  if (typeof showToast === "function") {
    showToast(`Tema cetak "${t.name}" berhasil diterapkan!`, "success");
  } else {
    alert(`Tema cetak "${t.name}" berhasil diterapkan!`);
  }
}

function buildSingleVoucherCardHtml(v, brand, dns, theme) {
  return `
    <div class="v-card" style="background:${theme.bg}; border:1.5px dashed ${theme.border}; color:${theme.text};">
      <div class="v-head" style="background:${theme.headBg}; color:${theme.headText};">
        <span>${escapeHtml(brand)}</span>
        <span>${formatRupiahHs(v.harga_jual)}</span>
      </div>
      <div class="v-body">
        <div class="v-label">KODE VOUCHER</div>
        <div class="v-code" style="color:${theme.codeCol};">${escapeHtml(v.username)}</div>
        ${v.password && v.password !== v.username ? `<div class="v-pass">Pass: ${escapeHtml(v.password)}</div>` : ""}
      </div>
      <div class="v-foot" style="border-top:1px dashed ${theme.border};">
        <span>${escapeHtml(v.nama_tampil || v.nama_profil)} (${formatDurasiMenit(v.durasi_menit)})</span>
        <span>http://${escapeHtml(dns)}</span>
      </div>
    </div>`;
}

function updateVoucherCardPreview() {
  const box = document.getElementById("voucher-card-live-preview");
  if (!box) return;
  const theme = getActiveVoucherTheme();
  const brand = document.getElementById("tema-brand")?.value || hsSettingsCache.portal_brand_name || (typeof brandInfo === "function" ? brandInfo().namaSingkat + " HOTSPOT" : "PANDAWA HOTSPOT");
  const dns = document.getElementById("rad-hs-dns")?.value || hsSettingsCache.hotspot_dns_name || (typeof brandInfo === "function" ? brandInfo().kodeIsp.toLowerCase() + ".net" : "pandawa.net");
  const sample = {
    username: "PW-8K92M",
    password: "PW-8K92M",
    nama_tampil: "Paket 3 Jam",
    durasi_menit: 180,
    harga_jual: 2000,
  };

  box.innerHTML = `
    <style>
      #voucher-card-live-preview .v-card { border-radius: 8px; overflow: hidden; text-align: left; font-family: Arial, sans-serif; }
      #voucher-card-live-preview .v-head { display: flex; justify-content: space-between; font-size: 10px; font-weight: 800; padding: 5px 8px; }
      #voucher-card-live-preview .v-body { text-align: center; padding: 10px 6px; }
      #voucher-card-live-preview .v-label { font-size: 8px; opacity: 0.75; letter-spacing: 1px; }
      #voucher-card-live-preview .v-code { font-family: monospace; font-size: 17px; font-weight: 900; letter-spacing: 1.5px; margin-top: 2px; }
      #voucher-card-live-preview .v-pass { font-family: monospace; font-size: 11px; margin-top: 2px; }
      #voucher-card-live-preview .v-foot { display: flex; justify-content: space-between; font-size: 8.5px; padding: 4px 8px; font-weight: 600; }
    </style>
    ${buildSingleVoucherCardHtml(sample, brand, dns, theme)}`;
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// =========================================================================
// 1. INISIALISASI & NAVIGASI SUB-TAB
// =========================================================================
async function initHotspotPage() {
  pindahTabHotspot("voucher");
  const bulanInput = document.getElementById("hscf-filter-bulan");
  if (bulanInput && !bulanInput.value) {
    bulanInput.value = new Date().toISOString().slice(0, 7);
  }
  await refreshSemuaHotspot();
}

async function refreshSemuaHotspot() {
  const tasks = [loadHsProfiles(), loadHsVouchers(), loadHsCashflow(), loadHsSettings()];
  if (hsActiveTab === "agen") tasks.push(loadHsAgen());
  await Promise.all(tasks);
}

function pindahTabHotspot(tab) {
  hsActiveTab = tab;
  ["voucher", "agen", "keuangan", "tema", "radius", "router"].forEach((t) => {
    const btn = document.getElementById(`hs-tab-${t}`);
    const panel = document.getElementById(`panel-hs-${t}`);
    if (btn) btn.classList.toggle("active", t === tab);
    if (panel) panel.classList.toggle("d-none", t !== tab);
  });

  // Tutup form inline jika sedang terbuka
  tutupHsInlineForm();

  // Sesuaikan tombol utama di kanan atas
  const mainBtn = document.getElementById("btn-primary-hs-add");
  const mainLabel = document.getElementById("btn-primary-hs-label");
  if (mainBtn && mainLabel) {
    if (tab === "voucher") {
      mainBtn.classList.remove("d-none");
      mainLabel.textContent = "Generate Voucher";
    } else if (tab === "keuangan") {
      mainBtn.classList.remove("d-none");
      mainLabel.textContent = "Catat Kas Hotspot";
    } else if (tab === "agen") {
      mainBtn.classList.add("d-none");
      loadHsAgen();
    } else {
      mainBtn.classList.add("d-none");
    }
  }

  if (tab === "tema") {
    updateTemaPreview();
    renderVoucherThemeSelector();
  }
  if (tab === "router") {
    loadHsRouterActive();
    loadHsRouterBindings();
    loadHsRouterHosts();
  }
}

function handlePrimaryHsAction() {
  if (hsActiveTab === "keuangan") {
    openHsCashflowForm();
  } else {
    openHsGenerateForm();
  }
}

function tutupHsInlineForm() {
  const c = document.getElementById("hotspot-form-container");
  if (c) c.innerHTML = "";
}

function formatRupiahHs(angka) {
  return "Rp " + (Number(angka) || 0).toLocaleString("id-ID");
}

function formatDurasiMenit(menit) {
  const m = Number(menit) || 0;
  if (m < 60) return `${m} Menit`;
  if (m % 1440 === 0) return `${m / 1440} Hari`;
  if (m % 60 === 0) return `${m / 60} Jam`;
  const jam = Math.floor(m / 60);
  const sisa = m % 60;
  return `${jam}j ${sisa}m`;
}

// =========================================================================
// 2. PROFIL PAKET VOUCHER
// =========================================================================
async function loadHsProfiles() {
  try {
    const res = await apiFetch("/api/hotspot/profiles");
    if (!res.ok) return;
    hsProfilesList = res.data || [];
    renderHsProfileCards();
  } catch (err) {
    console.error("Gagal memuat profil hotspot:", err);
  }
}

function renderHsProfileCards() {
  const wrap = document.getElementById("hs-profile-cards");
  const badge = document.getElementById("info-jumlah-profil");
  if (badge) badge.textContent = `${hsProfilesList.length} paket`;
  if (!wrap) return;

  if (hsProfilesList.length === 0) {
    wrap.innerHTML = `
      <div class="col-12 text-center py-3 text-muted-custom small">
        Belum ada paket voucher. Klik <strong>Tambah Paket Voucher</strong> di kanan atas kartu ini untuk membuat paket pertama.
      </div>`;
    return;
  }

  wrap.innerHTML = hsProfilesList
    .map(
      (p) => `
      <div class="col-12 col-sm-6 col-md-4 col-xl-3">
        <div class="p-3 rounded-3 border bg-subtle h-100 d-flex flex-column justify-content-between">
          <div>
            <div class="d-flex justify-content-between align-items-start gap-2 mb-1">
              <div class="fw-800 text-body">${escapeHtml(p.nama_tampil)}</div>
              <button type="button" class="btn btn-act-del btn-sm py-0 px-1" title="Hapus Paket"
                onclick="hapusHsProfile(${p.id}, '${escapeHtml(p.nama_tampil)}')">
                <i class="bi bi-trash3"></i>
              </button>
            </div>
            <div class="small text-muted-custom mono-num mb-2">
              <i class="bi bi-clock me-1"></i>${formatDurasiMenit(p.durasi_menit)} &bull;
              <i class="bi bi-speedometer2 me-1"></i>${escapeHtml(p.rate_limit)}
            </div>
          </div>
          <div class="d-flex justify-content-between align-items-center pt-2 border-top-subtle">
            <span class="fw-800 text-emerald mono-num">${formatRupiahHs(p.harga_jual)}</span>
            <span class="badge bg-primary-soft text-link-blue mono-num" style="font-size:0.7rem;">
              ${p.shared_users} HP ${p.anti_tethering ? "&bull; Anti-Tether" : ""}
            </span>
          </div>
        </div>
      </div>`,
    )
    .join("");
}

function openHsProfileForm() {
  const container = document.getElementById("hotspot-form-container");
  if (!container) return;

  container.innerHTML = `
    <div class="surface-card mb-3 border-primary">
      <div class="d-flex justify-content-between align-items-center mb-3">
        <h6 class="fw-800 mb-0"><i class="bi bi-tag-fill text-primary me-2"></i>Tambah Profil Paket Voucher Baru</h6>
        <button type="button" class="btn-close" onclick="tutupHsInlineForm()"></button>
      </div>
      <form onsubmit="submitHsProfile(event)" class="psb-unified-form">
        <div class="row g-3 mb-3">
          <div class="col-12 col-md-4">
            <label class="form-label small fw-600">Nama Tampil Paket *</label>
            <input type="text" id="hsp-nama-tampil" class="form-control" placeholder="Contoh: Paket 3 Jam Ngebut" required>
          </div>
          <div class="col-12 col-md-4">
            <label class="form-label small fw-600">Nama Profile di MikroTik *</label>
            <input type="text" id="hsp-nama-profil" class="form-control mono-num" placeholder="HS-3JAM-2K" required>
          </div>
          <div class="col-6 col-md-2">
            <label class="form-label small fw-600" for="hsp-durasi">Durasi *</label>
            <input type="text" id="hsp-durasi" class="form-control mono-num" value="3h" placeholder="30m, 1h, 1d" required>
            <div class="form-text">Contoh: 30m, 1h, 1d</div>
          </div>
          <div class="col-6 col-md-2">
            <label class="form-label small fw-600">Rate Limit *</label>
            <input type="text" id="hsp-rate" class="form-control mono-num" value="2M/3M" required>
          </div>
          <div class="col-6 col-md-3">
            <label class="form-label small fw-600">Harga Jual (Rp) *</label>
            <input type="number" id="hsp-harga" class="form-control mono-num" value="2000" min="0" required>
          </div>
          <div class="col-6 col-md-3">
            <label class="form-label small fw-600">Komisi Mitra/Agen (Rp)</label>
            <input type="number" id="hsp-komisi" class="form-control mono-num" value="0" min="0">
          </div>
          <div class="col-6 col-md-3">
            <label class="form-label small fw-600">Maksimal Perangkat</label>
            <input type="number" id="hsp-shared" class="form-control mono-num" value="1" min="1" max="10"
              oninput="perbaruiInfoTethering()">
            <div class="form-text small text-muted-custom" id="hsp-shared-info" style="font-size:0.7rem;">
              Dipaksa 1 karena anti-tethering aktif.
            </div>
          </div>
          <div class="col-6 col-md-3 d-flex align-items-end">
            <div class="form-check mb-2">
              <input class="form-check-input" type="checkbox" id="hsp-tether" checked onchange="perbaruiInfoTethering()">
              <label class="form-check-label small fw-600" for="hsp-tether">Kunci Anti-Tethering</label>
            </div>
          </div>
        </div>
        <div class="d-flex justify-content-end gap-2">
          <button type="button" class="btn btn-subtle" onclick="tutupHsInlineForm()">Batal</button>
          <button type="submit" class="btn btn-primary-solid"><i class="bi bi-check2-circle"></i> Simpan Paket</button>
        </div>
      </form>
    </div>`;
}

// Info dinamis: jelaskan pengaruh anti-tethering terhadap batas perangkat
function perbaruiInfoTethering() {
  const el = document.getElementById("hsp-shared-info");
  const cek = document.getElementById("hsp-tether");
  const shared = document.getElementById("hsp-shared");
  if (!el) return;

  const aktif = cek ? cek.checked : true;
  const nilai = shared ? Math.max(1, parseInt(shared.value, 10) || 1) : 1;

  if (aktif) {
    el.textContent = `Dipaksa 1 perangkat karena anti-tethering aktif (nilai ${nilai} diabaikan).`;
    el.classList.add("text-warning");
  } else {
    el.textContent = `Anti-tethering nonaktif: hingga ${nilai} perangkat boleh terhubung.`;
    el.classList.remove("text-warning");
  }
}

function parseDurasiMenit(value) {
  const match = /^(\d+)([mhd])$/i.exec(value.trim());
  if (!match) return null;
  const menit = Number(match[1]) * { m: 1, h: 60, d: 1440 }[match[2].toLowerCase()];
  return Number.isSafeInteger(menit) && menit > 0 && menit <= 2147483647 ? menit : null;
}

async function submitHsProfile(e) {
  e.preventDefault();
  const durasi = parseDurasiMenit(document.getElementById("hsp-durasi").value);
  if (durasi === null) {
    alert("Durasi harus berupa bilangan bulat positif dengan satuan m, h, atau d (contoh: 30m, 1h, 1d).");
    return;
  }
  const payload = {
    nama_tampil: document.getElementById("hsp-nama-tampil").value,
    nama_profil: document.getElementById("hsp-nama-profil").value,
    durasi_menit: durasi,
    rate_limit: document.getElementById("hsp-rate").value,
    harga_jual: document.getElementById("hsp-harga").value,
    komisi_mitra: document.getElementById("hsp-komisi").value,
    shared_users: document.getElementById("hsp-shared").value,
    anti_tethering: document.getElementById("hsp-tether").checked,
  };

  const res = await apiFetch("/api/hotspot/profiles", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    alert(res.error || "Gagal menyimpan profil paket.");
    return;
  }
  if (res.antiTethering && res.antiTethering.keterangan) {
    showToast(res.antiTethering.keterangan, "success");
  }
  tutupHsInlineForm();
  await loadHsProfiles();
}

async function hapusHsProfile(id, nama) {
  if (!confirm(`Hapus profil paket "${nama}" dari sistem & MikroTik?`)) return;
  const res = await apiFetch(`/api/hotspot/profiles/${id}`, { method: "DELETE" });
  if (!res.ok) {
    alert(res.error || "Gagal menghapus profil.");
    return;
  }
  await loadHsProfiles();
}

// =========================================================================
// 3. GENERATOR & DAFTAR VOUCHER
// =========================================================================
async function openHsGenerateForm() {
  if (hsProfilesList.length === 0) {
    alert("Buat minimal 1 Profil Paket Voucher terlebih dahulu sebelum generate kode voucher.");
    openHsProfileForm();
    return;
  }

  let agenList = [];
  try {
    const res = await apiFetch("/api/hotspot-agen/agen");
    agenList = Array.isArray(res.data) ? res.data : [];
  } catch (_) {}

  const options = hsProfilesList.map((p) => `<option value="${p.id}">${escapeHtml(p.nama_tampil)} (${formatDurasiMenit(p.durasi_menit)} - ${formatRupiahHs(p.harga_jual)})</option>`).join("");
  const agenOptions =
    `<option value="">Admin / Eceran (Tanpa Agen)</option>` +
    agenList.map((a) => `<option value="${Number(a.id)}">${escapeHtml(a.nama)}</option>`).join("");

  const container = document.getElementById("hotspot-form-container");
  container.innerHTML = `
    <div class="surface-card mb-3 border-primary">
      <div class="d-flex justify-content-between align-items-center mb-3">
        <h6 class="fw-800 mb-0"><i class="bi bi-magic text-primary me-2"></i>Generate Batch Voucher Massal</h6>
        <button type="button" class="btn-close" onclick="tutupHsInlineForm()"></button>
      </div>
      <form onsubmit="submitHsGenerate(event)" class="psb-unified-form">
        <div class="row g-3 mb-3">
          <div class="col-12 col-md-4">
            <label class="form-label small fw-600">Pilih Paket Voucher *</label>
            <select id="hsg-profile" class="form-select" required>${options}</select>
          </div>
          <div class="col-6 col-md-2">
            <label class="form-label small fw-600">Jumlah (Lembar) *</label>
            <input type="number" id="hsg-qty" class="form-control mono-num" value="20" min="1" max="500" required>
          </div>
          <div class="col-6 col-md-2">
            <label class="form-label small fw-600">Panjang Kode</label>
            <input type="number" id="hsg-len" class="form-control mono-num" value="6" min="4" max="12">
          </div>
          <div class="col-6 col-md-2">
            <label class="form-label small fw-600">Awalan (Prefix)</label>
            <input type="text" id="hsg-prefix" class="form-control mono-num" placeholder="PW-">
          </div>
          <div class="col-6 col-md-2">
            <label class="form-label small fw-600">Tipe Login</label>
            <select id="hsg-mode" class="form-select">
              <option value="SAME">Voucher (User = Pass)</option>
              <option value="DIFF">Member (User & Pass Beda)</option>
            </select>
          </div>
          <div class="col-12 col-md-4">
            <label class="form-label small fw-600">Kombinasi Karakter</label>
            <select id="hsg-chars" class="form-select">
              <option value="ALNUM_UP">Huruf Kapital & Angka (A-Z, 2-9)</option>
              <option value="NUM">Angka Saja (2-9)</option>
              <option value="ALPHA_UP">Huruf Kapital Saja (A-Z)</option>
            </select>
          </div>
          <div class="col-12 col-md-4">
            <label class="form-label small fw-600">Distribusi Mitra / Warung Agen</label>
            <select id="hsg-agen" class="form-select" onchange="toggleKasGenerateAgen()">${agenOptions}</select>
            <div class="form-text small" id="hsg-agen-note">Pilih agen agar voucher otomatis masuk daftar agen tersebut.</div>
          </div>
          <div class="col-12 col-md-4 d-none" id="hsg-skema-wrap">
            <label class="form-label small fw-600">Skema Agen</label>
            <select id="hsg-skema" class="form-select">
              <option value="KONSINYASI">Konsinyasi (setor setelah terjual)</option>
              <option value="BELI_PUTUS">Beli Putus (bayar saat ambil)</option>
            </select>
          </div>
          <div class="col-12 col-md-4 d-flex align-items-end" id="hsg-kas-wrap">
            <div class="form-check mb-2">
              <input class="form-check-input" type="checkbox" id="hsg-kas">
              <label class="form-check-label small fw-600" for="hsg-kas">
                Langsung catat setoran lunas ke Kas Hotspot
              </label>
            </div>
          </div>
        </div>
        <div class="d-flex justify-content-end gap-2">
          <button type="button" class="btn btn-subtle" onclick="tutupHsInlineForm()">Batal</button>
          <button type="submit" id="btn-submit-generate" class="btn btn-primary-solid">
            <i class="bi bi-lightning-charge-fill"></i> Generate Sekarang
          </button>
        </div>
      </form>
    </div>`;
}

function toggleKasGenerateAgen() {
  const agen = document.getElementById("hsg-agen")?.value || "";
  const wrap = document.getElementById("hsg-kas-wrap");
  const skema = document.getElementById("hsg-skema-wrap");
  const kas = document.getElementById("hsg-kas");
  const note = document.getElementById("hsg-agen-note");
  if (agen) {
    if (wrap) wrap.classList.add("d-none");
    if (skema) skema.classList.remove("d-none");
    if (kas) kas.checked = false;
    if (note) note.textContent = "Voucher otomatis masuk daftar agen. Konsinyasi: kas dicatat saat setoran; Beli Putus: kas dicatat saat ambil.";
  } else {
    if (wrap) wrap.classList.remove("d-none");
    if (skema) skema.classList.add("d-none");
    if (note) note.textContent = "Pilih agen agar voucher otomatis masuk daftar agen tersebut.";
  }
}

async function submitHsGenerate(e) {
  e.preventDefault();
  const btn = document.getElementById("btn-submit-generate");
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner-border spinner-border-sm me-1"></span>Membuat Voucher...`;
  }

  const agenId = document.getElementById("hsg-agen")?.value || "";
  const payload = {
    profile_id: document.getElementById("hsg-profile").value,
    jumlah: document.getElementById("hsg-qty").value,
    panjang_kode: document.getElementById("hsg-len").value,
    prefix: document.getElementById("hsg-prefix").value,
    mode_login: document.getElementById("hsg-mode").value,
    jenis_karakter: document.getElementById("hsg-chars").value,
    agen_id: agenId || null,
    skema: agenId ? document.getElementById("hsg-skema")?.value || "KONSINYASI" : null,
    catat_kas_langsung: document.getElementById("hsg-kas").checked,
  };

  const res = await apiFetch("/api/hotspot/vouchers/generate", {
    method: "POST",
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    alert(res.error || "Gagal membuat voucher.");
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = `<i class="bi bi-lightning-charge-fill"></i> Generate Sekarang`;
    }
    return;
  }

  tutupHsInlineForm();
  await Promise.all([
    loadHsVouchers(),
    loadHsCashflow(),
    typeof loadHsAgen === "function" ? loadHsAgen() : Promise.resolve(),
  ]);
}

async function loadHsVouchers() {
  try {
    const res = await apiFetch("/api/hotspot/vouchers");
    if (!res.ok) return;

    hsVouchersAll = res.data || [];
    const sum = res.summary || {};

    document.getElementById("stat-hs-ready").textContent = `${sum.total_ready || 0} lbr`;
    document.getElementById("stat-hs-aktif").textContent = `${sum.total_aktif || 0} user`;
    document.getElementById("stat-hs-expired").textContent = `${sum.total_expired || 0} lbr`;

    // Isi dropdown filter batch unik
    const batchSel = document.getElementById("hs-v-filter-batch");
    if (batchSel) {
      const currentVal = batchSel.value;
      const batches = [...new Set(hsVouchersAll.map((v) => v.batch_kode))];
      batchSel.innerHTML = `<option value="ALL">Semua Batch Cetak</option>` + batches.map((b) => `<option value="${escapeHtml(b)}">${escapeHtml(b)}</option>`).join("");
      if (batches.includes(currentVal)) batchSel.value = currentVal;
    }

    handleHsVoucherFilter();
  } catch (err) {
    console.error("Gagal memuat voucher:", err);
  }
}

function handleHsVoucherFilter() {
  const q = (document.getElementById("hs-v-search")?.value || "").toLowerCase().trim();
  const batch = document.getElementById("hs-v-filter-batch")?.value || "ALL";
  const status = document.getElementById("hs-v-filter-status")?.value || "ALL";

  const btnHapusBatch = document.getElementById("btn-hapus-batch-aktif");
  if (btnHapusBatch) {
    btnHapusBatch.classList.toggle("d-none", batch === "ALL");
  }

  hsVouchersFiltered = hsVouchersAll.filter((v) => {
    if (batch !== "ALL" && v.batch_kode !== batch) return false;
    if (status !== "ALL" && v.status !== status) return false;
    if (q) {
      const hay = `${v.username} ${v.batch_kode} ${v.mitra_agen} ${v.nama_tampil || v.nama_profil}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const badge = document.getElementById("info-jumlah-voucher");
  if (badge) badge.textContent = `${hsVouchersFiltered.length} voucher`;

  hsVoucherPage = 1;
  renderHsVoucherTable();
}

function changeHsVoucherPageSize(val) {
  hsVoucherPageSize = Number(val) || 25;
  hsVoucherPage = 1;
  renderHsVoucherTable();
}

function renderHsVoucherTable() {
  const tbody = document.getElementById("hs-voucher-tbody");
  const infoEl = document.getElementById("hs-v-page-info");
  const ctrlEl = document.getElementById("hs-v-pagination-controls");
  if (!tbody) return;

  const total = hsVouchersFiltered.length;
  if (total === 0) {
    tbody.innerHTML = `<tr class="empty-row"><td colspan="6" class="text-center py-4 text-muted-custom">Tidak ada voucher yang sesuai filter.</td></tr>`;
    if (infoEl) infoEl.textContent = "Menampilkan 0–0 dari 0 voucher";
    if (ctrlEl) ctrlEl.innerHTML = "";
    return;
  }

  const totalPages = Math.ceil(total / hsVoucherPageSize);
  if (hsVoucherPage > totalPages) hsVoucherPage = totalPages;
  const start = (hsVoucherPage - 1) * hsVoucherPageSize;
  const end = Math.min(start + hsVoucherPageSize, total);
  const slice = hsVouchersFiltered.slice(start, end);

  tbody.innerHTML = slice
    .map((v) => {
      let statusBadge = `<span class="badge bg-primary-soft text-link-blue">READY</span>`;
      let timeInfo = `<span class="small text-muted-custom">Belum dipakai (${formatDurasiMenit(v.durasi_menit)})</span>`;

      if (v.status === "AKTIF") {
        statusBadge = `<span class="badge bg-emerald-soft text-emerald">AKTIF</span>`;
        const expText = v.expired_at ? new Date(v.expired_at).toLocaleString("id-ID", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "-";
        timeInfo = `<span class="small text-emerald fw-600 mono-num">Habis: ${expText}</span>`;
      } else if (v.status === "EXPIRED") {
        statusBadge = `<span class="badge bg-rose-soft text-rose">EXPIRED</span>`;
        timeInfo = `<span class="small text-muted-custom">Masa aktif habis</span>`;
      }

      const bersih = Math.max(0, Number(v.harga_jual) - Number(v.komisi_mitra));

      return `
        <tr>
          <td>
            <div class="fw-800 mono-num text-body">${escapeHtml(v.username)}</div>
            <div class="small text-muted-custom mono-num" style="font-size:0.72rem;">${escapeHtml(v.batch_kode)}</div>
          </td>
          <td>
            <div class="fw-600">${escapeHtml(v.nama_tampil || v.nama_profil)}</div>
            <div class="small text-muted-custom mono-num">${formatDurasiMenit(v.durasi_menit)} &bull; ${escapeHtml(v.rate_limit || "-")}</div>
          </td>
          <td>
            <span class="small fw-600">${escapeHtml(v.mitra_agen || "Eceran / Langsung")}</span>
          </td>
          <td>
            ${statusBadge}
            <div class="mt-1">${timeInfo}</div>
          </td>
          <td class="text-end mono-num fw-700 text-emerald">${formatRupiahHs(bersih)}</td>
          <td class="text-end">
            <button type="button" class="btn btn-act-del btn-sm" title="Hapus Voucher"
              onclick="hapusSingleVoucher(${v.id}, '${escapeHtml(v.username)}')">
              <i class="bi bi-trash3"></i>
            </button>
          </td>
        </tr>`;
    })
    .join("");

  if (infoEl) infoEl.textContent = `Menampilkan ${start + 1}–${end} dari ${total} voucher`;
  if (ctrlEl) {
    ctrlEl.innerHTML = `
      <button type="button" class="btn btn-subtle btn-sm" ${hsVoucherPage <= 1 ? "disabled" : ""}
        onclick="hsVoucherPage--; renderHsVoucherTable();">Prev</button>
      <span class="px-2 small fw-700 mono-num">${hsVoucherPage} / ${totalPages}</span>
      <button type="button" class="btn btn-subtle btn-sm" ${hsVoucherPage >= totalPages ? "disabled" : ""}
        onclick="hsVoucherPage++; renderHsVoucherTable();">Next</button>`;
  }
}

async function hapusSingleVoucher(id, code) {
  if (!confirm(`Hapus voucher ${code} dari database dan MikroTik?`)) return;
  const res = await apiFetch(`/api/hotspot/vouchers/${id}`, { method: "DELETE" });
  if (res.ok) await loadHsVouchers();
}

async function hapusBatchTerpilih() {
  const batch = document.getElementById("hs-v-filter-batch")?.value;
  if (!batch || batch === "ALL") return;
  if (!confirm(`Hapus SELURUH voucher dalam batch ${batch} dari database dan MikroTik?`)) return;
  const res = await apiFetch(`/api/hotspot/vouchers/batch/${encodeURIComponent(batch)}`, { method: "DELETE" });
  if (res.ok) {
    document.getElementById("hs-v-filter-batch").value = "ALL";
    await loadHsVouchers();
  }
}

// =========================================================================
// 4. CETAK VOUCHER SIAP POTONG
// =========================================================================
function eksekusiCetakListVoucher(list) {
  const brand = hsSettingsCache.portal_brand_name || (typeof brandInfo === "function" ? brandInfo().namaSingkat + " HOTSPOT" : "PANDAWA HOTSPOT");
  const dns = hsSettingsCache.hotspot_dns_name || (typeof brandInfo === "function" ? brandInfo().kodeIsp.toLowerCase() + ".net" : "pandawa.net");
  const theme = getActiveVoucherTheme();

  const cardsHtml = list.map((v) => buildSingleVoucherCardHtml(v, brand, dns, theme)).join("");

  const htmlDoc = `<!DOCTYPE html>
    <html>
    <head>
      <title>Cetak Voucher - ${escapeHtml(brand)}</title>
      <style>
        @page { size: A4 portrait; margin: 8mm; }
        * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
        body { font-family: Arial, sans-serif; margin: 0; padding: 0; background: #fff; }
        .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 7px; }
        .v-card { border-radius: 7px; overflow: hidden; page-break-inside: avoid; break-inside: avoid; }
        .v-head { display: flex; justify-content: space-between; font-size: 9.5px; font-weight: 800; padding: 4px 7px; }
        .v-body { text-align: center; padding: 8px 4px; }
        .v-label { font-size: 7.5px; opacity: 0.75; letter-spacing: 0.8px; }
        .v-code { font-family: monospace; font-size: 15px; font-weight: 900; letter-spacing: 1.2px; margin-top: 2px; }
        .v-pass { font-family: monospace; font-size: 10px; margin-top: 2px; }
        .v-foot { display: flex; justify-content: space-between; font-size: 8px; padding: 4px 7px; font-weight: 600; }
      </style>
    </head>
    <body>
      <div class="grid">${cardsHtml}</div>
    </body>
    </html>`;

  // Gunakan hidden iframe agar tidak pernah diblokir oleh pop-up blocker browser
  let printFrame = document.getElementById("hs-hidden-print-frame");
  if (!printFrame) {
    printFrame = document.createElement("iframe");
    printFrame.id = "hs-hidden-print-frame";
    printFrame.style.position = "fixed";
    printFrame.style.right = "0";
    printFrame.style.bottom = "0";
    printFrame.style.width = "0";
    printFrame.style.height = "0";
    printFrame.style.border = "0";
    document.body.appendChild(printFrame);
  }

  const doc = printFrame.contentWindow.document;
  doc.open();
  doc.write(htmlDoc);
  doc.close();

  setTimeout(() => {
    printFrame.contentWindow.focus();
    printFrame.contentWindow.print();
  }, 250);
}

function cetakVoucherTerfilter() {
  const list = hsVouchersFiltered.filter((v) => v.status === "READY");
  if (list.length === 0) {
    if (typeof showToast === "function") {
      showToast("Belum ada voucher berstatus READY untuk dicetak. Silakan Generate Voucher terlebih dahulu.", "warning");
    } else {
      alert("Belum ada voucher berstatus READY untuk dicetak. Silakan Generate Voucher terlebih dahulu.");
    }
    return;
  }
  eksekusiCetakListVoucher(list);
}

function testPrintVoucherPreview() {
  const dummyList = Array.from({ length: 8 }, (_, i) => ({
    username: `PW-TEST0${i + 1}`,
    password: `PW-TEST0${i + 1}`,
    nama_tampil: "Paket 3 Jam",
    durasi_menit: 180,
    harga_jual: 2000,
  }));
  eksekusiCetakListVoucher(dummyList);
}

// =========================================================================
// 5. KEUANGAN KHUSUS HOTSPOT (TERPISAH DARI KAS BILLING FTTH)
// =========================================================================
async function loadHsCashflow() {
  try {
    const bulan = document.getElementById("hscf-filter-bulan")?.value || "";
    const qs = bulan ? `?bulan=${encodeURIComponent(bulan)}` : "";
    const res = await apiFetch(`/api/hotspot/cashflow${qs}`);
    if (!res.ok) return;

    hsCashflowAll = res.data || [];
    const sum = res.summary || {};

    document.getElementById("stat-hs-saldo").textContent = formatRupiahHs(sum.saldo_bersih);
    document.getElementById("hscf-sub-masuk").textContent = formatRupiahHs(sum.total_masuk);
    document.getElementById("hscf-sub-keluar").textContent = formatRupiahHs(sum.total_keluar);
    document.getElementById("hscf-sub-saldo").textContent = formatRupiahHs(sum.saldo_bersih);

    handleHsCfFilter();
  } catch (err) {
    console.error("Gagal memuat kas hotspot:", err);
  }
}

function handleHsCfFilter() {
  const q = (document.getElementById("hscf-search")?.value || "").toLowerCase().trim();
  const jenis = document.getElementById("hscf-filter-jenis")?.value || "ALL";

  hsCashflowFiltered = hsCashflowAll.filter((r) => {
    if (jenis !== "ALL" && r.jenis !== jenis) return false;
    if (q) {
      const hay = `${r.kode_trx} ${r.kategori} ${r.mitra_agen} ${r.batch_referensi} ${r.keterangan || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const badge = document.getElementById("info-jumlah-hscf");
  if (badge) badge.textContent = `${hsCashflowFiltered.length} transaksi`;

  hsCfPage = 1;
  renderHsCfTable();
}

function changeHsCfPageSize(val) {
  hsCfPageSize = Number(val) || 25;
  hsCfPage = 1;
  renderHsCfTable();
}

function renderHsCfTable() {
  const tbody = document.getElementById("hscf-tbody");
  const infoEl = document.getElementById("hscf-page-info");
  const ctrlEl = document.getElementById("hscf-pagination-controls");
  if (!tbody) return;

  const total = hsCashflowFiltered.length;
  if (total === 0) {
    tbody.innerHTML = `<tr class="empty-row"><td colspan="6" class="text-center py-4 text-muted-custom">Belum ada transaksi kas Hotspot pada periode ini.</td></tr>`;
    if (infoEl) infoEl.textContent = "Menampilkan 0–0 dari 0 transaksi";
    if (ctrlEl) ctrlEl.innerHTML = "";
    return;
  }

  const totalPages = Math.ceil(total / hsCfPageSize);
  if (hsCfPage > totalPages) hsCfPage = totalPages;
  const start = (hsCfPage - 1) * hsCfPageSize;
  const end = Math.min(start + hsCfPageSize, total);
  const slice = hsCashflowFiltered.slice(start, end);

  tbody.innerHTML = slice
    .map((r) => {
      const isMasuk = r.jenis === "MASUK";
      const tgl = String(r.tanggal || "").slice(0, 10);
      return `
        <tr>
          <td>
            <div class="fw-700 mono-num">${tgl}</div>
            <div class="small text-muted-custom mono-num" style="font-size:0.72rem;">${escapeHtml(r.kode_trx)}</div>
          </td>
          <td>
            <span class="badge ${isMasuk ? "bg-emerald-soft text-emerald" : "bg-rose-soft text-rose"}">${r.jenis}</span>
            <div class="fw-600 small mt-1">${escapeHtml(r.kategori)}</div>
          </td>
          <td>
            <div class="fw-600 small">${escapeHtml(r.mitra_agen || "-")}</div>
            <div class="small text-muted-custom">${escapeHtml(r.keterangan || "-")}</div>
          </td>
          <td>
            <div class="small fw-600">${escapeHtml(r.metode_bayar || "-")}</div>
            <div class="small text-muted-custom">PIC: ${escapeHtml(r.pic_admin || "-")}</div>
          </td>
          <td class="text-end mono-num fw-800 ${isMasuk ? "text-emerald" : "text-rose"}">
            ${isMasuk ? "+" : "-"} ${formatRupiahHs(r.nominal)}
          </td>
          <td class="text-end">
            <button type="button" class="btn btn-act-del btn-sm" onclick="hapusHsCashflow(${r.id})">
              <i class="bi bi-trash3"></i>
            </button>
          </td>
        </tr>`;
    })
    .join("");

  if (infoEl) infoEl.textContent = `Menampilkan ${start + 1}–${end} dari ${total} transaksi`;
  if (ctrlEl) {
    ctrlEl.innerHTML = `
      <button type="button" class="btn btn-subtle btn-sm" ${hsCfPage <= 1 ? "disabled" : ""}
        onclick="hsCfPage--; renderHsCfTable();">Prev</button>
      <span class="px-2 small fw-700 mono-num">${hsCfPage} / ${totalPages}</span>
      <button type="button" class="btn btn-subtle btn-sm" ${hsCfPage >= totalPages ? "disabled" : ""}
        onclick="hsCfPage++; renderHsCfTable();">Next</button>`;
  }
}

function openHsCashflowForm() {
  const today = new Date().toISOString().slice(0, 10);
  const container = document.getElementById("hotspot-form-container");
  container.innerHTML = `
    <div class="surface-card mb-3 border-primary">
      <div class="d-flex justify-content-between align-items-center mb-3">
        <h6 class="fw-800 mb-0"><i class="bi bi-wallet2 text-primary me-2"></i>Catat Transaksi Kas Hotspot</h6>
        <button type="button" class="btn-close" onclick="tutupHsInlineForm()"></button>
      </div>
      <form onsubmit="submitHsCashflow(event)" class="psb-unified-form">
        <div class="row g-3 mb-3">
          <div class="col-6 col-md-3">
            <label class="form-label small fw-600">Tanggal *</label>
            <input type="date" id="hscf-tgl" class="form-control mono-num" value="${today}" required>
          </div>
          <div class="col-6 col-md-3">
            <label class="form-label small fw-600">Jenis Arus Kas *</label>
            <select id="hscf-jenis" class="form-select" required>
              <option value="MASUK">Pemasukan / Setoran (+)</option>
              <option value="KELUAR">Pengeluaran Hotspot (-)</option>
            </select>
          </div>
          <div class="col-12 col-md-3">
            <label class="form-label small fw-600">Kategori *</label>
            <input type="text" id="hscf-kategori" class="form-control" value="Setoran Penjualan Voucher" required>
          </div>
          <div class="col-12 col-md-3">
            <label class="form-label small fw-600">Nominal (Rp) *</label>
            <input type="number" id="hscf-nominal" class="form-control mono-num" placeholder="50000" min="1" required>
          </div>
          <div class="col-6 col-md-3">
            <label class="form-label small fw-600">Mitra / Agen</label>
            <input type="text" id="hscf-mitra" class="form-control" placeholder="Warung / Eceran">
          </div>
          <div class="col-6 col-md-3">
            <label class="form-label small fw-600">Metode Bayar</label>
            <select id="hscf-metode" class="form-select">
              <option value="Tunai / Kas">Tunai / Kas</option>
              <option value="Transfer Bank">Transfer Bank</option>
              <option value="QRIS / E-Wallet">QRIS / E-Wallet</option>
            </select>
          </div>
          <div class="col-12 col-md-6">
            <label class="form-label small fw-600">Keterangan / Uraian</label>
            <input type="text" id="hscf-ket" class="form-control" placeholder="Setoran laku 25 lembar voucher 3 jam">
          </div>
        </div>
        <div class="d-flex justify-content-end gap-2">
          <button type="button" class="btn btn-subtle" onclick="tutupHsInlineForm()">Batal</button>
          <button type="submit" class="btn btn-primary-solid"><i class="bi bi-check2-circle"></i> Simpan Kas Hotspot</button>
        </div>
      </form>
    </div>`;
}

async function submitHsCashflow(e) {
  e.preventDefault();
  const payload = {
    tanggal: document.getElementById("hscf-tgl").value,
    jenis: document.getElementById("hscf-jenis").value,
    kategori: document.getElementById("hscf-kategori").value,
    nominal: document.getElementById("hscf-nominal").value,
    mitra_agen: document.getElementById("hscf-mitra").value || "-",
    metode_bayar: document.getElementById("hscf-metode").value,
    keterangan: document.getElementById("hscf-ket").value,
  };

  const res = await apiFetch("/api/hotspot/cashflow", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    alert(res.error || "Gagal menyimpan transaksi kas.");
    return;
  }
  tutupHsInlineForm();
  await loadHsCashflow();
}

async function hapusHsCashflow(id) {
  if (!confirm("Hapus catatan kas Hotspot ini?")) return;
  const res = await apiFetch(`/api/hotspot/cashflow/${id}`, { method: "DELETE" });
  if (res.ok) await loadHsCashflow();
}

// =========================================================================
// 6. PENGATURAN RADIUS, ANTI-TETHERING & TEMA PORTAL LOGIN MIKROTIK
// =========================================================================
async function loadHsSettings() {
  try {
    const res = await apiFetch("/api/hotspot/settings");
    if (!res.ok || !res.data) return;
    const s = res.data;
    hsSettingsCache = s;

    document.getElementById("rad-auth-mode").value = s.auth_mode || "API";
    document.getElementById("rad-hs-iface").value = s.hotspot_interface || "bridge-hotspot";
    document.getElementById("rad-hs-dns").value = s.hotspot_dns_name || (typeof brandInfo === "function" ? brandInfo().kodeIsp.toLowerCase() + ".net" : "pandawa.net");
    document.getElementById("rad-server-ip").value = s.radius_server_ip || "";
    document.getElementById("rad-secret").value = s.radius_secret || "";
    document.getElementById("rad-auth-port").value = s.radius_auth_port || 1812;
    document.getElementById("rad-acct-port").value = s.radius_acct_port || 1813;
    document.getElementById("rad-anti-tethering").checked = s.anti_tethering_ttl !== false;

    document.getElementById("tema-preset").value = s.portal_theme_preset || "dark-neon";
    document.getElementById("tema-color").value = s.portal_primary_color || "#2563eb";
    document.getElementById("tema-color-hex").value = s.portal_primary_color || "#2563eb";
    document.getElementById("tema-brand").value = s.portal_brand_name || (typeof brandInfo === "function" ? brandInfo().namaSingkat + " HOTSPOT" : "PANDAWA HOTSPOT");
    document.getElementById("tema-tagline").value = s.portal_tagline || "";
    document.getElementById("tema-wa").value = s.portal_wa_admin || "";
    document.getElementById("tema-running").value = s.portal_running_text || "";

    toggleRadiusFields();
    updateTemaPreview();
  } catch (err) {
    console.error("Gagal memuat pengaturan hotspot:", err);
  }
}

function toggleRadiusFields() {
  const isRadius = document.getElementById("rad-auth-mode")?.value === "RADIUS";
  document.querySelectorAll(".rad-only-field").forEach((el) => {
    el.style.opacity = isRadius ? "1" : "0.45";
  });
}

async function simpanPengaturanHotspot() {
  const payload = {
    auth_mode: document.getElementById("rad-auth-mode").value,
    hotspot_interface: document.getElementById("rad-hs-iface").value,
    hotspot_dns_name: document.getElementById("rad-hs-dns").value,
    radius_server_ip: document.getElementById("rad-server-ip").value,
    radius_secret: document.getElementById("rad-secret").value,
    radius_auth_port: document.getElementById("rad-auth-port").value,
    radius_acct_port: document.getElementById("rad-acct-port").value,
    anti_tethering_ttl: document.getElementById("rad-anti-tethering").checked,
    portal_theme_preset: document.getElementById("tema-preset").value,
    portal_primary_color: document.getElementById("tema-color").value,
    portal_brand_name: document.getElementById("tema-brand").value,
    portal_tagline: document.getElementById("tema-tagline").value,
    portal_wa_admin: document.getElementById("tema-wa").value,
    portal_running_text: document.getElementById("tema-running").value,
  };

  const res = await apiFetch("/api/hotspot/settings", {
    method: "PUT",
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    alert(res.error || "Gagal menyimpan pengaturan Hotspot.");
    return;
  }
  hsSettingsCache = payload;
  alert(res.message || "Pengaturan Hotspot berhasil disimpan!");
}

function buildMikrotikLoginHtml(isPreview = false) {
  const preset = document.getElementById("tema-preset")?.value || "dark-neon";
  const color = document.getElementById("tema-color")?.value || "#2563eb";
  const brand = document.getElementById("tema-brand")?.value || (typeof brandInfo === "function" ? brandInfo().namaSingkat + " HOTSPOT" : "PANDAWA HOTSPOT");
  const tagline = document.getElementById("tema-tagline")?.value || "Internet Cepat & Stabil";
  const wa = document.getElementById("tema-wa")?.value || "6281234567890";
  const running = document.getElementById("tema-running")?.value || "Selamat datang!";

  const isLight = preset === "clean-light";
  const bg = isLight ? "#f1f5f9" : preset === "emerald-warung" ? "#062c22" : "#0b1120";
  const cardBg = isLight ? "#ffffff" : "#111827";
  const textCol = isLight ? "#0f172a" : "#f8fafc";
  const mutedCol = isLight ? "#64748b" : "#94a3b8";

  const paketList =
    hsProfilesList.length > 0
      ? hsProfilesList
      : [
          { nama_tampil: "Paket 3 Jam", durasi_menit: 180, harga_jual: 2000 },
          { nama_tampil: "Paket 12 Jam", durasi_menit: 720, harga_jual: 5000 },
          { nama_tampil: "Paket 24 Jam", durasi_menit: 1440, harga_jual: 8000 },
        ];

  const paketRows = paketList
    .map(
      (p) => `
      <div class="pkg">
        <div><strong>${escapeHtml(p.nama_tampil)}</strong><br><small>${formatDurasiMenit(p.durasi_menit)}</small></div>
        <div class="price">${formatRupiahHs(p.harga_jual)}</div>
      </div>`,
    )
    .join("");

  const mtHeader = isPreview
    ? ""
    : `$(if chap-id)
  <form name="sendin" action="$(link-login-only)" method="post" style="display:none">
    <input type="hidden" name="username" />
    <input type="hidden" name="password" />
    <input type="hidden" name="dst" value="$(link-orig)" />
    <input type="hidden" name="popup" value="true" />
  </form>
  <script src="/md5.js"></script>
  <script>
    function doLogin() {
      document.sendin.username.value = document.login.username.value;
      document.sendin.password.value = hexMD5('$(chap-id)' + document.login.password.value + '$(chap-challenge)');
      document.sendin.submit();
      return false;
    }
  </script>
$(endif)`;

  const errorBanner = isPreview ? "" : `$(if error)<div class="err">$(error)</div>$(endif)`;

  const formAction = isPreview ? "#" : "$(link-login-only)";
  const formOnSubmit = isPreview ? "event.preventDefault();" : "$(if chap-id)return doLogin()$(endif)";

  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(brand)} - Login WiFi</title>
  <style>
    * { box-sizing: border-box; font-family: system-ui, -apple-system, sans-serif; }
    body { margin: 0; padding: 14px; background: ${bg}; color: ${textCol}; display: flex; justify-content: center; }
    .box { width: 100%; max-width: 380px; background: ${cardBg}; border-radius: 18px; padding: 18px; box-shadow: 0 10px 25px rgba(0,0,0,0.25); border: 1px solid rgba(148,163,184,0.18); }
    .brand { text-align: center; font-weight: 800; font-size: 19px; color: ${color}; letter-spacing: 0.5px; }
    .tag { text-align: center; font-size: 12px; color: ${mutedCol}; margin-top: 3px; }
    .marquee { margin: 12px 0; padding: 6px 10px; border-radius: 8px; background: rgba(148,163,184,0.12); font-size: 11px; color: ${color}; font-weight: 600; }
    .tabs { display: flex; gap: 6px; margin-bottom: 12px; }
    .tab { flex: 1; padding: 8px; border-radius: 10px; border: 1px solid rgba(148,163,184,0.25); background: transparent; color: ${textCol}; font-weight: 700; font-size: 12px; cursor: pointer; }
    .tab.active { background: ${color}; color: #fff; border-color: ${color}; }
    input { width: 100%; padding: 11px 12px; border-radius: 10px; border: 1px solid rgba(148,163,184,0.3); background: rgba(148,163,184,0.08); color: ${textCol}; font-size: 14px; margin-bottom: 10px; outline: none; }
    button.submit { width: 100%; padding: 12px; border: 0; border-radius: 10px; background: ${color}; color: #fff; font-weight: 800; font-size: 14px; cursor: pointer; }
    .err { background: rgba(239,68,68,0.18); color: #f87171; padding: 8px 10px; border-radius: 8px; font-size: 12px; margin-bottom: 10px; text-align: center; }
    .sec-title { font-size: 11px; font-weight: 700; color: ${mutedCol}; margin: 16px 0 8px; text-transform: uppercase; letter-spacing: 0.6px; }
    .pkg { display: flex; justify-content: space-between; align-items: center; padding: 8px 10px; border-radius: 10px; background: rgba(148,163,184,0.08); margin-bottom: 6px; font-size: 12px; }
    .pkg small { color: ${mutedCol}; font-size: 10.5px; }
    .price { font-weight: 800; color: ${color}; font-size: 13px; }
    .wa { display: block; text-align: center; margin-top: 12px; padding: 9px; border-radius: 10px; background: rgba(16,185,129,0.15); color: #10b981; text-decoration: none; font-weight: 700; font-size: 12px; }
  </style>
</head>
<body>
  ${mtHeader}
  <div class="box">
    <div class="brand">${escapeHtml(brand)}</div>
    <div class="tag">${escapeHtml(tagline)}</div>
    <div class="marquee"><marquee scrollamount="4">${escapeHtml(running)}</marquee></div>
    ${errorBanner}
    <div class="tabs">
      <button type="button" id="t-vcr" class="tab active" onclick="setMode('VCR')">Kode Voucher</button>
      <button type="button" id="t-mem" class="tab" onclick="setMode('MEM')">Member</button>
    </div>
    <form name="login" action="${formAction}" method="post" onsubmit="${formOnSubmit}">
      <input type="hidden" name="dst" value="$(link-orig)" />
      <input type="hidden" name="popup" value="true" />
      <input type="text" id="inp-user" name="username" placeholder="Masukkan Kode Voucher" oninput="syncPass()" required />
      <input type="password" id="inp-pass" name="password" placeholder="Password Member" style="display:none;" />
      <button type="submit" class="submit">HUBUNGKAN SEKARANG</button>
    </form>
    <div class="sec-title">Daftar Harga Voucher</div>
    ${paketRows}
    <a class="wa" href="https://wa.me/${escapeHtml(wa)}" target="_blank">Beli Voucher / Bantuan via WhatsApp</a>
  </div>
  <script>
    var loginMode = 'VCR';
    function setMode(m) {
      loginMode = m;
      document.getElementById('t-vcr').classList.toggle('active', m === 'VCR');
      document.getElementById('t-mem').classList.toggle('active', m === 'MEM');
      var p = document.getElementById('inp-pass');
      var u = document.getElementById('inp-user');
      if (m === 'VCR') {
        p.style.display = 'none';
        u.placeholder = 'Masukkan Kode Voucher';
        syncPass();
      } else {
        p.style.display = 'block';
        u.placeholder = 'Username Member';
        p.value = '';
      }
    }
    function syncPass() {
      if (loginMode === 'VCR') {
        document.getElementById('inp-pass').value = document.getElementById('inp-user').value;
      }
    }
  </script>
</body>
</html>`;
}

function updateTemaPreview() {
  const frame = document.getElementById("tema-preview-frame");
  if (!frame) return;
  const hex = document.getElementById("tema-color")?.value;
  const hexInput = document.getElementById("tema-color-hex");
  if (hex && hexInput) hexInput.value = hex;
  frame.srcdoc = buildMikrotikLoginHtml(true);
}

function downloadTemplateHotspotHTML() {
  const html = buildMikrotikLoginHtml(false);
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "login.html";
  a.click();
  URL.revokeObjectURL(url);
}

// =========================================================================
// AGEN HOTSPOT LOKAL
// =========================================================================
let hsAgenList = [];
let hsAgenVouchers = [];
let hsAgenDetailId = null;
let hsAgenDetail = null;
let hsAgenVoucherPage = 1;
let hsAgenTrxPage = 1;
const hsAgenPageSize = 25;

async function loadHsAgen() {
  try {
    const agenRes = await apiFetch("/api/hotspot-agen/agen");
    hsAgenList = agenRes.data || [];
  } catch (err) {
    showToast(err.message || "Gagal memuat data agen.", "error");
    return;
  }
  renderHsAgenTable();
  renderHsAgenSelects();
  loadLaporanAgen();
}

function renderHsAgenTable() {
  const tbody = document.getElementById("hs-agen-tbody");
  if (!tbody) return;
  if (hsAgenList.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" class="text-center py-3 text-muted-custom">Belum ada agen.</td></tr>`;
    return;
  }
  tbody.innerHTML = hsAgenList.map((a) => `
    <tr>
      <td class="fw-700">${escapeHtml(a.nama)}</td>
      <td>${escapeHtml(a.kontak || "-")}</td>
      <td class="text-end mono-num">${formatRupiahHs(a.saldo_piutang)}</td>
      <td class="text-end mono-num">${formatRupiahHs(a.kas_bersih)}</td>
      <td class="text-end"><button type="button" class="btn btn-subtle btn-sm" onclick="bukaDetailAgen(${Number(a.id)})">Detail</button></td>
    </tr>`).join("");
}

function renderHsAgenSelects() {
  const lapAgent = document.getElementById("hs-lap-agen");
  const agentOptions = hsAgenList.map((a) => `<option value="${Number(a.id)}">${escapeHtml(a.nama)}</option>`).join("");
  if (lapAgent) {
    const prev = lapAgent.value;
    lapAgent.innerHTML = `<option value="">Semua Agen</option>` + agentOptions;
    if (hsAgenList.some((a) => String(a.id) === prev)) lapAgent.value = prev;
  }
}

async function submitHsAgen(e) {
  e.preventDefault();
  const namaEl = document.getElementById("hs-agen-nama");
  const kontakEl = document.getElementById("hs-agen-kontak");
  try {
    await apiFetch("/api/hotspot-agen/agen", {
      method: "POST",
      body: JSON.stringify({ nama: namaEl.value, kontak: kontakEl.value }),
    });
    namaEl.value = "";
    kontakEl.value = "";
    showToast("Agen berhasil ditambahkan.", "success");
    await loadHsAgen();
  } catch (err) {
    showToast(err.message || "Gagal menambah agen.", "error");
  }
}

async function bukaDetailAgen(id) {
  hsAgenDetailId = Number(id);
  hsAgenVoucherPage = 1;
  hsAgenTrxPage = 1;
  await muatDetailAgen();
}

async function muatDetailAgen() {
  if (!hsAgenDetailId) return;
  const refreshBtn = document.getElementById("hs-agen-refresh-detail");
  if (refreshBtn) refreshBtn.classList.remove("d-none");
  try {
    const res = await apiFetch(`/api/hotspot-agen/agen/${hsAgenDetailId}`);
    hsAgenDetail = res.data;
    renderHsAgenDetail();
  } catch (err) {
    showToast(err.message || "Gagal memuat detail agen.", "error");
  }
}

function labelJenisAgen(jenis) {
  return {
    ALOKASI: "Alokasi",
    PENJUALAN: "Penjualan",
    SETORAN: "Setoran",
    RETUR: "Retur",
  }[jenis] || jenis;
}

function pindahHalamanAgen(jenis, page) {
  if (jenis === "voucher") hsAgenVoucherPage = page;
  else hsAgenTrxPage = page;
  renderHsAgenDetail();
}

function paginationAgen(jenis, page, total) {
  const pages = Math.max(1, Math.ceil(total / hsAgenPageSize));
  return `<div class="d-flex justify-content-between align-items-center gap-2 my-2 small">
    <span>Halaman ${page} / ${pages} &bull; ${total} data</span>
    <div><button type="button" class="btn btn-subtle btn-sm me-1" onclick="pindahHalamanAgen('${jenis}', ${page - 1})" ${page <= 1 ? "disabled" : ""}>Sebelumnya</button><button type="button" class="btn btn-subtle btn-sm" onclick="pindahHalamanAgen('${jenis}', ${page + 1})" ${page >= pages ? "disabled" : ""}>Berikutnya</button></div>
  </div>`;
}

function renderHsAgenDetail() {
  const box = document.getElementById("hs-agen-detail");
  if (!box || !hsAgenDetail) return;
  const { agen, vouchers, transaksi } = hsAgenDetail;
  hsAgenVoucherPage = Math.max(1, Math.min(hsAgenVoucherPage, Math.ceil(vouchers.length / hsAgenPageSize) || 1));
  hsAgenTrxPage = Math.max(1, Math.min(hsAgenTrxPage, Math.ceil(transaksi.length / hsAgenPageSize) || 1));
  const saldo = transaksi.reduce((sum, t) => sum + Number(t.piutang), 0);
  const kas = transaksi.reduce((sum, t) => sum + Number(t.kas), 0);
  const saldoTeks = saldo < 0 ? `Kredit ${formatRupiahHs(Math.abs(saldo))}` : formatRupiahHs(saldo);

  const voucherRows = vouchers.length
    ? vouchers.slice((hsAgenVoucherPage - 1) * hsAgenPageSize, hsAgenVoucherPage * hsAgenPageSize).map((v) => {
        const status = v.retur_at
          ? `<span class="badge bg-rose-soft text-rose">Retur</span>`
          : v.terjual_at
            ? `<span class="badge bg-emerald-soft text-emerald">Terjual</span>`
            : `<span class="badge bg-primary-soft text-link-blue">Tersedia</span>`;
        const actions = v.retur_at
          ? "-"
          : `${!v.terjual_at ? `<button type="button" class="btn btn-subtle btn-sm me-1" onclick="catatPenjualanAgen(${Number(v.id)})">Catat Jual</button>` : ""}<button type="button" class="btn btn-act-del btn-sm" onclick="catatReturAgen(${Number(v.id)})">Retur</button>`;
        return `<tr>
          <td class="mono-num">${escapeHtml(v.username)}</td>
          <td>${escapeHtml(v.nama_profil)}</td>
          <td>${v.jenis === "BELI_PUTUS" ? "Beli Putus" : "Konsinyasi"}</td>
          <td class="text-end mono-num">${formatRupiahHs(v.harga)}</td>
          <td>${status}</td>
          <td class="text-end">${actions}</td>
        </tr>`;
      }).join("")
    : `<tr><td colspan="6" class="text-center py-3 text-muted-custom">Belum ada voucher dialokasikan.</td></tr>`;

  const trxRows = transaksi.length
    ? transaksi.slice((hsAgenTrxPage - 1) * hsAgenPageSize, hsAgenTrxPage * hsAgenPageSize).map((t) => {
        const voucher = vouchers.find((v) => Number(v.id) === Number(t.alokasi_id));
        return `<tr>
          <td class="small">${escapeHtml(new Date(t.created_at).toLocaleString("id-ID"))}</td>
          <td>${escapeHtml(labelJenisAgen(t.jenis))}</td>
          <td class="mono-num">${escapeHtml(voucher ? voucher.username : "-")}</td>
          <td class="text-end mono-num">${formatRupiahHs(t.piutang)}</td>
          <td class="text-end mono-num">${formatRupiahHs(t.kas)}</td>
          <td class="small">${escapeHtml(t.keterangan || "-")}</td>
        </tr>`;
      }).join("")
    : `<tr><td colspan="6" class="text-center py-3 text-muted-custom">Belum ada transaksi.</td></tr>`;

  box.innerHTML = `
    <div class="mb-3">
      <div class="fw-800">${escapeHtml(agen.nama)}</div>
      <div class="small text-muted-custom mb-2">${escapeHtml(agen.kontak || "Tanpa kontak")}</div>
      <div class="small">
        Piutang Konsinyasi: <strong class="mono-num">${saldoTeks}</strong> &bull;
        Kas Bersih: <strong class="mono-num">${formatRupiahHs(kas)}</strong>
      </div>
    </div>
    <form class="row g-2 align-items-end mb-3" onsubmit="submitSetoranAgen(event)">
      <div class="col-12 col-md-3">
        <label class="form-label small fw-600">Nominal Setoran (Rp)</label>
        <input type="number" id="hs-setor-nominal" class="form-control form-control-sm mono-num" min="1" step="1" required>
      </div>
      <div class="col-12 col-md-5">
        <label class="form-label small fw-600">Keterangan</label>
        <input type="text" id="hs-setor-ket" class="form-control form-control-sm" maxlength="500">
      </div>
      <div class="col-12 col-md-2">
        <button type="submit" class="btn btn-subtle btn-sm w-100">Catat Setoran</button>
      </div>
      <div class="col-12 small text-muted-custom">Setoran boleh sebagian; kelebihan setoran dicatat sebagai kredit agen.</div>
    </form>
    <h6 class="fw-800 small mb-2">Voucher Agen</h6>
    <div class="table-responsive mb-3">
      <table class="table table-modern align-middle mb-0">
        <thead><tr><th>Kode</th><th>Paket</th><th>Skema</th><th class="text-end">Harga</th><th>Status</th><th class="text-end">Aksi</th></tr></thead>
        <tbody>${voucherRows}</tbody>
      </table>
    </div>
    ${paginationAgen("voucher", hsAgenVoucherPage, vouchers.length)}
    <h6 class="fw-800 small mb-2">Riwayat Transaksi</h6>
    <div class="table-responsive">
      <table class="table table-modern align-middle mb-0">
        <thead><tr><th>Waktu</th><th>Jenis</th><th>Voucher</th><th class="text-end">Piutang</th><th class="text-end">Kas</th><th>Keterangan</th></tr></thead>
        <tbody>${trxRows}</tbody>
      </table>
    </div>
    ${paginationAgen("transaksi", hsAgenTrxPage, transaksi.length)}`;
}

async function submitSetoranAgen(e) {
  e.preventDefault();
  const nominal = Number(document.getElementById("hs-setor-nominal").value);
  const keterangan = document.getElementById("hs-setor-ket").value;
  if (!Number.isSafeInteger(nominal) || nominal < 1) {
    showToast("Nominal setoran tidak valid.", "warning");
    return;
  }
  try {
    await apiFetch(`/api/hotspot-agen/agen/${hsAgenDetailId}/setoran`, {
      method: "POST",
      body: JSON.stringify({ nominal, keterangan }),
    });
    showToast("Setoran berhasil dicatat.", "success");
    await Promise.all([loadHsAgen(), muatDetailAgen()]);
  } catch (err) {
    showToast(err.message || "Gagal mencatat setoran.", "error");
  }
}

async function catatPenjualanAgen(alokasiId) {
  if (!confirm("Catat penjualan manual voucher ini? Komisi agen Rp1.000 per voucher dipertahankan.")) return;
  try {
    await apiFetch(`/api/hotspot-agen/agen/${hsAgenDetailId}/penjualan`, {
      method: "POST",
      body: JSON.stringify({ alokasi_id: Number(alokasiId) }),
    });
    showToast("Penjualan voucher berhasil dicatat.", "success");
    await Promise.all([loadHsAgen(), muatDetailAgen()]);
  } catch (err) {
    showToast(err.message || "Gagal mencatat penjualan.", "error");
  }
}

async function catatReturAgen(alokasiId) {
  const voucher = (hsAgenDetail?.vouchers || []).find((v) => Number(v.id) === Number(alokasiId));
  const pesan = voucher?.jenis === "BELI_PUTUS"
    ? "Catat retur beli putus? Kas akan disesuaikan sebagai pengembalian tunai sebesar harga jual dikurangi Rp1.000."
    : "Catat retur konsinyasi? Piutang/kredit agen akan disesuaikan.";
  if (!confirm(pesan)) return;
  const keterangan = prompt("Keterangan retur (opsional):", "") || "";
  try {
    await apiFetch(`/api/hotspot-agen/agen/${hsAgenDetailId}/retur`, {
      method: "POST",
      body: JSON.stringify({ alokasi_id: Number(alokasiId), keterangan }),
    });
    showToast("Retur voucher berhasil dicatat.", "success");
    await Promise.all([loadHsAgen(), muatDetailAgen()]);
  } catch (err) {
    showToast(err.message || "Gagal mencatat retur.", "error");
  }
}

async function loadLaporanAgen(e) {
  if (e) e.preventDefault();
  const params = new URLSearchParams();
  const dari = document.getElementById("hs-lap-dari")?.value;
  const sampai = document.getElementById("hs-lap-sampai")?.value;
  const agenId = document.getElementById("hs-lap-agen")?.value;
  if (dari) params.set("dari", dari);
  if (sampai) params.set("sampai", sampai);
  if (agenId) params.set("agen_id", agenId);
  try {
    const res = await apiFetch(`/api/hotspot-agen/agen/laporan${params.toString() ? `?${params}` : ""}`);
    const data = res.data || {};
    const rows = data.transaksi || [];
    const r = data.ringkasan || {};
    const summary = document.getElementById("hs-lap-ringkasan");
    if (summary) {
      summary.innerHTML = `Voucher terjual: <strong class="mono-num">${Number(r.voucher_terjual) || 0}</strong> &bull;
        Retur: <strong class="mono-num">${Number(r.voucher_retur) || 0}</strong> &bull;
        Mutasi Piutang: <strong class="mono-num">${formatRupiahHs(r.piutang)}</strong> &bull;
        Mutasi Kas: <strong class="mono-num">${formatRupiahHs(r.kas)}</strong>`;
    }
    const tbody = document.getElementById("hs-lap-tbody");
    if (tbody) {
      tbody.innerHTML = rows.length
        ? rows.map((t) => `<tr>
            <td class="small">${escapeHtml(new Date(t.created_at).toLocaleString("id-ID"))}</td>
            <td>${escapeHtml(t.nama_agen)}</td>
            <td>${escapeHtml(labelJenisAgen(t.jenis))}</td>
            <td class="mono-num">${escapeHtml(t.kode_voucher || "-")}</td>
            <td class="text-end mono-num">${formatRupiahHs(t.piutang)}</td>
            <td class="text-end mono-num">${formatRupiahHs(t.kas)}</td>
            <td class="small">${escapeHtml(t.keterangan || "-")}</td>
          </tr>`).join("")
        : `<tr><td colspan="7" class="text-center py-3 text-muted-custom">Tidak ada transaksi pada filter ini.</td></tr>`;
    }
  } catch (err) {
    showToast(err.message || "Gagal memuat laporan agen.", "error");
  }
}

// ================= KONTROL LIVE ROUTER HOTSPOT =================
async function loadHsRouterActive() {
  const tbody = document.getElementById("hs-router-active-tbody");
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="6" class="text-center py-3 text-muted-custom small">Memuat...</td></tr>';
  try {
    const res = await apiFetch("/api/hotspot/router-active");
    const rows = res.data || [];
    tbody.innerHTML = rows.length
      ? rows
          .map(
            (x) => `<tr>
              <td class="fw-700">${escapeHtml(x.user || "-")}</td>
              <td class="mono-num small">${escapeHtml(x.address || "-")}</td>
              <td class="mono-num small">${escapeHtml(x.mac_address || "-")}</td>
              <td class="mono-num small">${escapeHtml(x.uptime || "-")}</td>
              <td class="small">${escapeHtml(x.server || "-")}</td>
              <td class="text-end">
                <button type="button" class="btn btn-sm btn-billing-danger" title="Putuskan sesi"
                  onclick="kickHsActive('${escapeHtml(String(x.id || "").replace(/'/g, ""))}', '${escapeHtml(String(x.user || "").replace(/'/g, ""))}')">
                  <i class="bi bi-x-octagon-fill me-1"></i>Kick
                </button>
              </td>
            </tr>`
          )
          .join("")
      : '<tr><td colspan="6" class="text-center py-4 text-muted-custom small">Tidak ada user hotspot aktif.</td></tr>';
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="6" class="text-center py-4 text-rose small">${escapeHtml(err.message || "Gagal memuat")}</td></tr>`;
  }
}

async function kickHsActive(id, user) {
  if (!confirm(`Putuskan sesi hotspot "${user || id}"?`)) return;
  try {
    const res = await apiFetch(`/api/hotspot/router-active/${encodeURIComponent(id)}/kick`, { method: "POST" });
    showToast(res.message || "Sesi hotspot diputus.");
    await loadHsRouterActive();
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function loadHsRouterBindings() {
  const tbody = document.getElementById("hs-router-binding-tbody");
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="5" class="text-center py-3 text-muted-custom small">Memuat...</td></tr>';
  try {
    const res = await apiFetch("/api/hotspot/router-ip-binding");
    const rows = res.data || [];
    tbody.innerHTML = rows.length
      ? rows
          .map(
            (x) => `<tr>
              <td class="mono-num small">${escapeHtml(x.address || "-")}</td>
              <td class="mono-num small">${escapeHtml(x.mac_address || "-")}</td>
              <td><span class="badge ${x.type === "bypassed" ? "bg-success" : x.type === "blocked" ? "bg-danger" : "bg-secondary"} rounded-pill">${escapeHtml(x.type || "regular")}</span></td>
              <td class="small">${escapeHtml(x.comment || "-")}</td>
              <td class="text-end">
                <button type="button" class="btn btn-sm btn-billing-danger" title="Hapus binding"
                  onclick="hapusHsIpBinding('${escapeHtml(String(x.id || "").replace(/'/g, ""))}')">
                  <i class="bi bi-trash3-fill"></i>
                </button>
              </td>
            </tr>`
          )
          .join("")
      : '<tr><td colspan="5" class="text-center py-4 text-muted-custom small">Belum ada IP binding.</td></tr>';
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="5" class="text-center py-4 text-rose small">${escapeHtml(err.message || "Gagal memuat")}</td></tr>`;
  }
}

async function simpanHsIpBinding(e) {
  if (e) e.preventDefault();
  const address = document.getElementById("hs-bind-ip")?.value.trim() || "";
  const mac = document.getElementById("hs-bind-mac")?.value.trim() || "";
  const type = document.getElementById("hs-bind-type")?.value || "bypassed";
  const comment = document.getElementById("hs-bind-comment")?.value.trim() || "";
  if (!address && !mac) {
    return showToast("Isi minimal IP address atau MAC address.", "warning");
  }
  try {
    const res = await apiFetch("/api/hotspot/router-ip-binding", {
      method: "POST",
      body: JSON.stringify({ address, mac_address: mac, type, comment }),
    });
    showToast(res.message || "IP binding disimpan.");
    ["hs-bind-ip", "hs-bind-mac", "hs-bind-comment"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.value = "";
    });
    await loadHsRouterBindings();
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function hapusHsIpBinding(id) {
  if (!confirm("Hapus IP binding ini dari router?")) return;
  try {
    const res = await apiFetch(`/api/hotspot/router-ip-binding/${encodeURIComponent(id)}`, { method: "DELETE" });
    showToast(res.message || "IP binding dihapus.");
    await loadHsRouterBindings();
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function loadHsRouterHosts() {
  const tbody = document.getElementById("hs-router-host-tbody");
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="4" class="text-center py-3 text-muted-custom small">Memuat...</td></tr>';
  try {
    const res = await apiFetch("/api/hotspot/router-hosts");
    const rows = res.data || [];
    tbody.innerHTML = rows.length
      ? rows
          .map(
            (x) => `<tr>
              <td class="mono-num small">${escapeHtml(x.mac_address || "-")}</td>
              <td class="mono-num small">${escapeHtml(x.address || "-")}</td>
              <td><span class="badge ${x.authorized ? "bg-success" : "bg-secondary"} rounded-pill">${x.authorized ? "Authorized" : "Probe"}</span></td>
              <td class="text-end">
                <button type="button" class="btn btn-sm btn-billing-danger" title="Hapus host"
                  onclick="hapusHsHost('${escapeHtml(String(x.id || "").replace(/'/g, ""))}')">
                  <i class="bi bi-trash3-fill"></i>
                </button>
              </td>
            </tr>`
          )
          .join("")
      : '<tr><td colspan="4" class="text-center py-4 text-muted-custom small">Tidak ada host hotspot.</td></tr>';
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="4" class="text-center py-4 text-rose small">${escapeHtml(err.message || "Gagal memuat")}</td></tr>`;
  }
}

async function hapusHsHost(id) {
  if (!confirm("Hapus host hotspot ini dari router?")) return;
  try {
    const res = await apiFetch(`/api/hotspot/router-hosts/${encodeURIComponent(id)}`, { method: "DELETE" });
    showToast(res.message || "Host hotspot dihapus.");
    await loadHsRouterHosts();
  } catch (err) {
    showToast(err.message, "error");
  }
}

window.loadHsRouterActive = loadHsRouterActive;
window.kickHsActive = kickHsActive;
window.loadHsRouterBindings = loadHsRouterBindings;
window.simpanHsIpBinding = simpanHsIpBinding;
window.hapusHsIpBinding = hapusHsIpBinding;
window.loadHsRouterHosts = loadHsRouterHosts;
window.hapusHsHost = hapusHsHost;
