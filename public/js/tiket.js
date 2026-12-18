// File: public/js/tiket.js

// File: public/js/tiket.js

let activeTiketTab = "psb";

let allTiketPsb = [];
let filteredTiketPsb = [];
let tpsbPage = 1;
let tpsbPageSize = 25;

let allTiketGangguan = [];
let filteredTiketGangguan = [];
let tggPage = 1;
let tggPageSize = 25;

// Daftar akun aktif untuk penugasan teknisi (diisi dari /api/tiket/teknisi)
let allTeknisi = [];

// State Auto-Refresh & Notifikasi Tiket Masuk
let tiketPollingTimer = null;
let knownTiketPsbIds = null;
let knownTiketGgnIds = null;

function playTiketNotificationTone() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(1174.66, ctx.currentTime + 0.14);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.36);
  } catch (_) {}
}

function startTiketAutoRefresh() {
  stopTiketAutoRefresh();
  tiketPollingTimer = setInterval(async () => {
    // Hanya jalankan saat tab browser sedang aktif & halaman Tiket masih terbuka
    if (document.hidden) return;
    if (!document.getElementById("tbody-tiket-psb")) {
      stopTiketAutoRefresh();
      return;
    }
    await refreshTiketAll(true);
  }, 20000); // Cek tiap 20 detik
}

function stopTiketAutoRefresh() {
  if (tiketPollingTimer) {
    clearInterval(tiketPollingTimer);
    tiketPollingTimer = null;
  }
}

function escapeHtmlTiket(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function toCapitalizedCaseTiket(str) {
  return String(str || "").replace(/\b([a-zA-ZÀ-ÿ])([a-zA-ZÀ-ÿ]*)/g, (_, first, rest) => {
    return first.toUpperCase() + rest.toLowerCase();
  });
}

function attachCapitalizeInputTiket(containerEl) {
  if (!containerEl) return;
  containerEl.querySelectorAll(".cap-case-input").forEach((el) => {
    el.addEventListener("input", function () {
      const pos = this.selectionStart;
      const formatted = toCapitalizedCaseTiket(this.value);
      if (this.value !== formatted) {
        this.value = formatted;
        if (typeof pos === "number") this.setSelectionRange(pos, pos);
      }
    });
    el.addEventListener("blur", function () {
      this.value = toCapitalizedCaseTiket(this.value.trim());
    });
  });
}

function getPendaftaranPublicUrl(token) {
  return `${window.location.origin}/pendaftaran.html?token=${encodeURIComponent(token)}`;
}

function formatWaNumberTiket(raw) {
  let clean = String(raw || "").replace(/[^0-9]/g, "");
  if (!clean) return "";
  if (clean.startsWith("0")) clean = "62" + clean.slice(1);
  return clean;
}

function formatTanggalSingkatTiket(isoStr) {
  if (!isoStr) return "-";
  const d = new Date(isoStr);
  if (isNaN(d.getTime())) return "-";
  return d.toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

async function ensureTiketMasterData() {
  const tasks = [];
  if (!Array.isArray(allPaket) || allPaket.length === 0) {
    tasks.push(
      apiFetch("/api/master/paket")
        .then((r) => (allPaket = r.data || []))
        .catch(() => {})
    );
  }
  if (!Array.isArray(allInfra) || allInfra.length === 0) {
    tasks.push(
      apiFetch("/api/master/infrastruktur")
        .then((r) => (allInfra = r.data || []))
        .catch(() => {})
    );
  }
  if (!Array.isArray(allRouters) || allRouters.length === 0) {
    tasks.push(
      apiFetch("/api/mikrotik")
        .then((r) => (allRouters = r.data || []))
        .catch(() => {})
    );
  }
  if (!Array.isArray(allPelanggan) || allPelanggan.length === 0) {
    tasks.push(
      apiFetch("/api/pelanggan")
        .then((r) => (allPelanggan = r.data || []))
        .catch(() => {})
    );
  }
  if (!Array.isArray(allTeknisi) || allTeknisi.length === 0) {
    tasks.push(
      apiFetch("/api/tiket/teknisi")
        .then((r) => (allTeknisi = r.data || []))
        .catch(() => {})
    );
  }
  if (tasks.length) await Promise.all(tasks);
}

async function initTiketPage(defaultTab = null) {
  if (defaultTab) activeTiketTab = defaultTab;
  knownTiketPsbIds = null;
  knownTiketGgnIds = null;
  await ensureTiketMasterData();
  await refreshTiketAll(false);
  switchTiketTab(activeTiketTab);
  startTiketAutoRefresh();
}

async function refreshTiketAll(isBackgroundPoll = false) {
  try {
    const [resPsb, resGgn] = await Promise.all([
      apiFetch("/api/tiket/psb"),
      apiFetch("/api/tiket/gangguan"),
    ]);

    const nextPsb = (resPsb.data || []).filter((t) => t.status !== "Menunggu Klien");
    const nextGgn = resGgn.data || [];

    // Deteksi tiket baru yang masuk saat auto-refresh berjalan
    if (knownTiketPsbIds !== null) {
      const baruPsb = nextPsb.filter((t) => !knownTiketPsbIds.has(Number(t.id)));
      if (baruPsb.length > 0) {
        const latest = baruPsb[0];
        const nama = toCapitalizedCaseTiket(latest.nama_calon || "Calon Pelanggan");
        playTiketNotificationTone();
        showToast(
          baruPsb.length === 1
            ? `Pendaftaran PSB baru masuk: ${nama} (${latest.kode_tiket})`
            : `${baruPsb.length} pendaftaran PSB baru masuk!`,
          "success"
        );
      }
    }

    if (knownTiketGgnIds !== null) {
      const baruGgn = nextGgn.filter((t) => !knownTiketGgnIds.has(Number(t.id)));
      if (baruGgn.length > 0) {
        const latestG = baruGgn[0];
        playTiketNotificationTone();
        showToast(
          `Tiket gangguan baru: ${toCapitalizedCaseTiket(latestG.nama_pelanggan)} (${latestG.kode_tiket})`,
          "warning"
        );
      }
    }

    knownTiketPsbIds = new Set(nextPsb.map((t) => Number(t.id)));
    knownTiketGgnIds = new Set(nextGgn.map((t) => Number(t.id)));

    allTiketPsb = nextPsb;
    allTiketGangguan = nextGgn;
    updateTiketKpi();
    handleTiketPsbFilter();
    handleTiketGangguanFilter();
  } catch (err) {
    if (!isBackgroundPoll) showToast(err.message, "error");
  }
}

function updateTiketKpi() {
  const verify = allTiketPsb.filter((t) => t.status === "Menunggu Verifikasi").length;
  const forwarded = allTiketPsb.filter((t) => t.status === "Diteruskan ke PSB").length;
  const ggnOpen = allTiketGangguan.filter((t) => t.status === "Open" || t.status === "Diproses").length;
  const ggnDone = allTiketGangguan.filter((t) => t.status === "Selesai").length;

  const setTxt = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };
  setTxt("kpi-tpsb-waiting", `${verify} tiket`);
  setTxt("kpi-tpsb-verify", `${forwarded} tiket`);
  setTxt("kpi-tgg-open", `${ggnOpen} tiket`);
  setTxt("kpi-tgg-done", `${ggnDone} tiket`);
  setTxt("badge-tab-tpsb", verify);
  setTxt("badge-tab-tgg", ggnOpen);
}

function switchTiketTab(tab) {
  activeTiketTab = tab === "gangguan" ? "gangguan" : tab === "sla" ? "sla" : "psb";
  closeInlineForm("tiket-inline-form-container");

  const btnPsb = document.getElementById("tab-btn-psb");
  const btnGgn = document.getElementById("tab-btn-gangguan");
  const btnSla = document.getElementById("tab-btn-sla");
  const panelPsb = document.getElementById("panel-tiket-psb");
  const panelGgn = document.getElementById("panel-tiket-gangguan");
  const panelSla = document.getElementById("panel-tiket-sla");
  const primaryLabel = document.getElementById("btn-tiket-primary-label");
  const primaryBtn = document.getElementById("btn-tiket-primary-action");

  if (btnPsb) btnPsb.classList.toggle("active", activeTiketTab === "psb");
  if (btnGgn) btnGgn.classList.toggle("active", activeTiketTab === "gangguan");
  if (btnSla) btnSla.classList.toggle("active", activeTiketTab === "sla");
  if (panelPsb) panelPsb.classList.toggle("d-none", activeTiketTab !== "psb");
  if (panelGgn) panelGgn.classList.toggle("d-none", activeTiketTab !== "gangguan");
  if (panelSla) panelSla.classList.toggle("d-none", activeTiketTab !== "sla");

  // Tombol aksi utama tidak relevan di tab SLA
  if (primaryBtn) primaryBtn.classList.toggle("d-none", activeTiketTab === "sla");

  if (primaryLabel) {
    primaryLabel.textContent =
      activeTiketTab === "psb" ? "Buat Link PSB" : "Buat Tiket Gangguan";
  }

  if (activeTiketTab === "sla") muatSlaTiket();
}

// ================= KINERJA & SLA TIKET =================
function fmtMenitTiket(menit) {
  const m = Number(menit || 0);
  if (!m) return "-";
  if (m < 60) return `${m} mnt`;
  const jam = Math.floor(m / 60);
  const sisa = m % 60;
  if (jam < 24) return `${jam}j ${sisa}m`;
  const hari = Math.floor(jam / 24);
  return `${hari}h ${jam % 24}j`;
}

function slaTanggalLokal(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function setSlaPreset(range) {
  const elDari = document.getElementById("sla-dari");
  const elSampai = document.getElementById("sla-sampai");
  if (!elDari || !elSampai) return;

  const sekarang = new Date();
  const hariIni = new Date(sekarang.getFullYear(), sekarang.getMonth(), sekarang.getDate());

  if (range === "today") {
    elDari.value = slaTanggalLokal(hariIni);
    elSampai.value = slaTanggalLokal(hariIni);
  } else if (range === "7d" || range === "30d") {
    const awal = new Date(hariIni);
    awal.setDate(awal.getDate() - (range === "7d" ? 6 : 29));
    elDari.value = slaTanggalLokal(awal);
    elSampai.value = slaTanggalLokal(hariIni);
  } else {
    range = "all";
    elDari.value = "";
    elSampai.value = "";
  }

  document
    .querySelectorAll(".sla-preset-btn")
    .forEach((b) => b.classList.toggle("active", b.dataset.range === range));

  muatSlaTiket();
}

function setSlaCustomRange() {
  document.querySelectorAll(".sla-preset-btn").forEach((b) => b.classList.remove("active"));
  muatSlaTiket();
}

function slaInisial(nama) {
  const bersih = String(nama || "").replace(/[()]/g, "").trim();
  if (!bersih || bersih.toLowerCase().startsWith("belum")) return "?";
  return bersih
    .split(/\s+/)
    .slice(0, 2)
    .map((k) => k[0])
    .join("")
    .toUpperCase();
}

function slaPrioKelas(prioritas) {
  const v = String(prioritas || "").toLowerCase();
  if (v.includes("urgent") || v.includes("darurat")) return "urgent";
  if (v.includes("tinggi")) return "tinggi";
  if (v.includes("rendah")) return "rendah";
  return "normal";
}

async function muatSlaTiket() {
  const cards = document.getElementById("sla-cards");
  if (!cards) return;

  const dari = document.getElementById("sla-dari")?.value || "";
  const sampai = document.getElementById("sla-sampai")?.value || "";
  const qs = new URLSearchParams();
  if (dari) qs.set("dari", dari);
  if (sampai) qs.set("sampai", sampai);

  cards.innerHTML = `<div class="col-12"><div class="sla-loading"><span class="spinner-border spinner-border-sm" aria-hidden="true"></span> Memuat data SLA...</div></div>`;

  try {
    const res = await apiFetch(`/api/tiket/gangguan/sla${qs.toString() ? "?" + qs.toString() : ""}`);
    const r = res.ringkasan || {};

    const elJumlah = document.getElementById("sla-jumlah");
    if (elJumlah) elJumlah.textContent = `${r.total || 0} tiket`;

    const total = Number(r.total || 0);
    const selesai = Number(r.selesai || 0);
    const tepat = Number(r.tepat_waktu || 0);
    const telat = Number(r.terlambat || 0);
    const persen = Number(r.persen_tepat_waktu || 0);
    const open = Number(r.open || 0);
    const diproses = Number(r.diproses || 0);
    const berjalan = open + diproses;
    const persenTelat = selesai > 0 ? Math.round((telat / selesai) * 100) : 0;
    const rasioRata = Number(r.maks_menit) > 0
      ? Math.min(100, Math.round((Number(r.rata_menit || 0) / Number(r.maks_menit)) * 100))
      : 0;

    cards.innerHTML = `
      <div class="col-6 col-xl-3">
        <div class="sla-stat">
          <div class="sla-stat-top">
            <span class="sla-stat-icon bg-emerald-soft text-emerald"><i class="bi bi-check2-circle"></i></span>
            <span class="sla-stat-label">Tepat Waktu</span>
          </div>
          <div class="sla-stat-value mono-num text-emerald">${tepat}</div>
          <div class="sla-stat-meter"><span class="sla-meter-fill emerald" style="width:${Math.min(100, persen)}%"></span></div>
          <div class="sla-stat-sub">${persen}% dari ${selesai} tiket selesai</div>
        </div>
      </div>
      <div class="col-6 col-xl-3">
        <div class="sla-stat">
          <div class="sla-stat-top">
            <span class="sla-stat-icon bg-rose-soft text-rose"><i class="bi bi-exclamation-octagon"></i></span>
            <span class="sla-stat-label">Terlambat</span>
          </div>
          <div class="sla-stat-value mono-num ${telat > 0 ? "text-rose" : "text-muted-custom"}">${telat}</div>
          <div class="sla-stat-meter"><span class="sla-meter-fill rose" style="width:${persenTelat}%"></span></div>
          <div class="sla-stat-sub">${persenTelat}% dari tiket selesai</div>
        </div>
      </div>
      <div class="col-6 col-xl-3">
        <div class="sla-stat">
          <div class="sla-stat-top">
            <span class="sla-stat-icon bg-primary-soft text-primary"><i class="bi bi-speedometer2"></i></span>
            <span class="sla-stat-label">Rata-rata Selesai</span>
          </div>
          <div class="sla-stat-value mono-num text-primary">${fmtMenitTiket(r.rata_menit)}</div>
          <div class="sla-stat-meter"><span class="sla-meter-fill primary" style="width:${rasioRata}%"></span></div>
          <div class="sla-stat-sub">terlama ${fmtMenitTiket(r.maks_menit)}</div>
        </div>
      </div>
      <div class="col-6 col-xl-3">
        <div class="sla-stat">
          <div class="sla-stat-top">
            <span class="sla-stat-icon bg-amber-soft text-amber"><i class="bi bi-hourglass-split"></i></span>
            <span class="sla-stat-label">Masih Berjalan</span>
          </div>
          <div class="sla-stat-value mono-num text-amber">${berjalan}</div>
          <div class="sla-stat-meter"><span class="sla-meter-fill amber" style="width:${total > 0 ? Math.min(100, Math.round((berjalan / total) * 100)) : 0}%"></span></div>
          <div class="sla-stat-sub">${open} open • ${diproses} diproses</div>
        </div>
      </div>`;

    const tbT = document.getElementById("sla-tbody-teknisi");
    if (tbT) {
      const list = res.per_teknisi || [];
      tbT.innerHTML =
        list
          .map((x) => {
            const tot = Number(x.total || 0);
            const sel = Number(x.selesai || 0);
            const pct = tot > 0 ? Math.round((sel / tot) * 100) : 0;
            const belum = String(x.teknisi || "").toLowerCase().includes("belum");
            return `<tr>
              <td data-label="Teknisi" class="mob-card-head">
                <div class="d-flex align-items-center gap-2">
                  <span class="sla-avatar">${escapeHtmlTiket(slaInisial(x.teknisi))}</span>
                  <span class="fw-700 ${belum ? "text-muted-custom fst-italic" : ""}">${escapeHtmlTiket(x.teknisi || "-")}</span>
                </div>
              </td>
              <td data-label="Penyelesaian">
                <div class="d-flex align-items-center gap-2">
                  <div class="sla-mini-bar"><span class="sla-meter-fill emerald" style="width:${pct}%"></span></div>
                  <span class="mono-num small text-muted-custom">${sel}/${tot}</span>
                </div>
              </td>
              <td data-label="Diproses" class="text-center mono-num">${Number(x.diproses || 0)}</td>
              <td data-label="Terlambat" class="text-center">
                <span class="badge ${Number(x.terlambat || 0) > 0 ? "bg-rose-soft text-rose" : "bg-subtle text-muted-custom"} mono-num">${Number(x.terlambat || 0)}</span>
              </td>
              <td data-label="Rata-rata" class="text-end mono-num">${fmtMenitTiket(x.rata_menit)}</td>
            </tr>`;
          })
          .join("") ||
        `<tr class="empty-row"><td colspan="5" class="text-center text-muted-custom py-4">Belum ada data tiket pada rentang ini.</td></tr>`;
    }

    const tbP = document.getElementById("sla-tbody-prioritas");
    if (tbP) {
      const list = res.per_prioritas || [];
      tbP.innerHTML =
        list
          .map((x) => {
            const telat = Number(x.terlambat || 0);
            return `<tr>
              <td data-label="Prioritas" class="mob-card-head">
                <span class="sla-prio ${slaPrioKelas(x.prioritas)}"><i class="bi bi-flag-fill"></i>${escapeHtmlTiket(x.prioritas || "-")}</span>
              </td>
              <td data-label="Total" class="text-center mono-num">${Number(x.total || 0)}</td>
              <td data-label="Tepat" class="text-center">
                <span class="badge bg-emerald-soft text-emerald mono-num">${Number(x.tepat_waktu || 0)}</span>
              </td>
              <td data-label="Telat" class="text-center">
                <span class="badge ${telat > 0 ? "bg-rose-soft text-rose" : "bg-subtle text-muted-custom"} mono-num">${telat}</span>
              </td>
              <td data-label="Rata-rata" class="text-end mono-num">${fmtMenitTiket(x.rata_menit)}</td>
            </tr>`;
          })
          .join("") ||
        `<tr class="empty-row"><td colspan="5" class="text-center text-muted-custom py-4">Belum ada data tiket pada rentang ini.</td></tr>`;
    }
  } catch (err) {
    cards.innerHTML = `<div class="col-12">
      <div class="sla-error">
        <i class="bi bi-exclamation-triangle-fill"></i>
        Gagal memuat SLA: ${escapeHtmlTiket(err.message)}
      </div>
    </div>`;
  }
}

window.muatSlaTiket = muatSlaTiket;
window.setSlaPreset = setSlaPreset;
window.setSlaCustomRange = setSlaCustomRange;
window.switchTiketTab = switchTiketTab;

function handleTiketPrimaryAction() {
  if (activeTiketTab === "psb") {
    openCreateTiketPsbForm();
  } else {
    openCreateTiketGangguanForm();
  }
}

// =========================================================================
// TAB 1: TIKET PSB (SELF-SERVICE LINK CALON KLIEN)
// =========================================================================

function handleTiketPsbFilter() {
  const q = (document.getElementById("tpsb-search")?.value || "").trim().toLowerCase();
  const stFilter = document.getElementById("tpsb-filter-status")?.value || "ALL";

  filteredTiketPsb = allTiketPsb.filter((t) => {
    // Sembunyikan link mentah yang belum dikirim oleh klien di pendaftaran.html
    if (t.status === "Menunggu Klien") return false;
    if (stFilter !== "ALL" && t.status !== stFilter) return false;
    if (!q) return true;
    const hay = `${t.kode_tiket} ${t.nama_calon} ${t.no_hp} ${t.alamat} ${t.nama_odp || ""}`.toLowerCase();
    return hay.includes(q);
  });

  const badge = document.getElementById("info-jumlah-tpsb");
  if (badge) badge.textContent = `${filteredTiketPsb.length} tiket`;

  tpsbPage = 1;
  renderTiketPsbTable();
}

function changeTiketPsbPageSize(val) {
  tpsbPageSize = Number(val) || 25;
  tpsbPage = 1;
  renderTiketPsbTable();
}

function renderTiketPsbTable() {
  const tbody = document.getElementById("tbody-tiket-psb");
  const infoEl = document.getElementById("tpsb-page-info");
  const ctrlEl = document.getElementById("tpsb-pagination-controls");
  if (!tbody) return;

  const total = filteredTiketPsb.length;
  if (total === 0) {
    tbody.innerHTML = `
      <tr class="empty-row">
        <td colspan="6" class="text-center py-4 text-muted-custom">
          Belum ada data Tiket PSB yang sesuai filter. Klik <strong>Buat Link PSB</strong> di kanan atas untuk membuat link baru.
        </td>
      </tr>`;
    if (infoEl) infoEl.textContent = "Menampilkan 0–0 dari 0 tiket";
    if (ctrlEl) ctrlEl.innerHTML = "";
    return;
  }

  const totalPages = Math.ceil(total / tpsbPageSize);
  if (tpsbPage > totalPages) tpsbPage = totalPages;
  const start = (tpsbPage - 1) * tpsbPageSize;
  const end = Math.min(start + tpsbPageSize, total);
  const slice = filteredTiketPsb.slice(start, end);

  tbody.innerHTML = slice
    .map((t) => {
      let badgeStatus = `<span class="badge bg-amber-soft text-amber">Menunggu Klien</span>`;
      if (t.status === "Menunggu Verifikasi") {
        badgeStatus = `<span class="badge bg-primary-soft text-link-blue">Menunggu Verifikasi</span>`;
      } else if (t.status === "Diteruskan ke PSB") {
        badgeStatus = `<span class="badge bg-emerald-soft text-emerald">Diteruskan ke PSB</span>`;
      }

      const wifiInfo = t.req_ssid
        ? `<div class="small mono-num text-muted-custom"><i class="bi bi-wifi me-1"></i>${escapeHtmlTiket(t.req_ssid)} / ${escapeHtmlTiket(t.req_pass_wifi || "-")}</div>`
        : `<div class="small text-muted-custom">SSID/Pass: Standar Teknisi</div>`;

      const mapsLink = t.koordinat
        ? `<a href="https://www.google.com/maps?q=${encodeURIComponent(t.koordinat)}" target="_blank" rel="noopener" class="badge bg-primary-soft text-link-blue text-decoration-none mt-1">
            <i class="bi bi-geo-alt-fill me-1"></i>Maps
           </a>`
        : "";

      return `
        <tr>
          <td class="mob-card-head">
            <div class="d-flex justify-content-between align-items-start gap-2">
              <div>
                <div class="fw-800 mono-num text-link-blue">${escapeHtmlTiket(t.kode_tiket)}</div>
                <div class="small text-muted-custom mono-num" style="font-size:0.72rem;">${formatTanggalSingkatTiket(t.created_at)}</div>
              </div>
              <div class="d-lg-none">${badgeStatus}</div>
            </div>
          </td>
          <td data-label="Calon Pelanggan">
            <div class="fw-700 text-body">${t.nama_calon ? escapeHtmlTiket(toCapitalizedCaseTiket(t.nama_calon)) : '<span class="text-muted-custom fst-italic">(Belum diisi klien)</span>'}</div>
            <div class="small mono-num text-muted-custom">${escapeHtmlTiket(t.no_hp || "-")}</div>
          </td>
          <td data-label="Paket & WiFi">
            <div class="fw-600">${t.nama_paket ? `${escapeHtmlTiket(t.nama_paket)} (${rupiah(t.harga_paket)})` : "-"}</div>
            ${wifiInfo}
          </td>
          <td data-label="Lokasi & ODP" class="mob-span-2">
            <div class="small fw-600">${escapeHtmlTiket(toCapitalizedCaseTiket(t.alamat || "-"))}</div>
            <div class="small text-muted-custom">${t.nama_odp ? `<i class="bi bi-diagram-3-fill text-primary me-1"></i>${escapeHtmlTiket(t.nama_odp)}` : "ODP belum dipilih"}</div>
            ${mapsLink}
          </td>
          <td data-label="Status Tiket" class="d-none d-lg-table-cell">${badgeStatus}</td>
        <td class="mob-card-actions text-end">
            <div class="mob-btn-group d-inline-flex justify-content-end gap-1 flex-wrap">
              <button type="button" class="btn btn-act-wa btn-act-icon" title="Hubungi Klien via WhatsApp"
                onclick="sendTiketPsbLinkWa(${t.id})">
                <i class="bi bi-whatsapp"></i><span class="d-lg-none">Kirim WA</span>
              </button>
              <button type="button" class="btn btn-act-edit btn-act-icon" title="Verifikasi & Lengkapi Data"
                onclick="openEditTiketPsbForm(${t.id})">
                <i class="bi bi-pencil-square"></i><span class="d-lg-none">Lengkapi</span>
              </button>
              ${
                t.status !== "Diteruskan ke PSB"
                  ? `<button type="button" class="btn btn-billing-primary btn-act-icon" title="Teruskan ke Form PSB"
                      onclick="forwardTiketToPsb(${t.id})">
                      <i class="bi bi-box-arrow-up-right"></i><span class="d-lg-none">Teruskan ke PSB</span>
                     </button>`
                  : ""
              }
              <button type="button" class="btn btn-act-del btn-act-icon" title="Hapus Tiket"
                onclick="deleteTiketPsb(${t.id}, '${escapeHtmlTiket(t.kode_tiket)}')">
                <i class="bi bi-trash3"></i><span class="d-lg-none">Hapus</span>
              </button>
            </div>
          </td>

        </tr>`;
    })
    .join("");

  if (infoEl) infoEl.textContent = `Menampilkan ${start + 1}–${end} dari ${total} tiket`;
  if (ctrlEl) {
    ctrlEl.innerHTML = `
      <button type="button" class="btn-page-nav" ${tpsbPage <= 1 ? "disabled" : ""}
        onclick="tpsbPage--; renderTiketPsbTable();"><i class="bi bi-chevron-left"></i></button>
      <span class="px-2 small fw-700 mono-num">${tpsbPage} / ${totalPages}</span>
      <button type="button" class="btn-page-nav" ${tpsbPage >= totalPages ? "disabled" : ""}
        onclick="tpsbPage++; renderTiketPsbTable();"><i class="bi bi-chevron-right"></i></button>`;
  }
}

// Form Buat Link PSB Sederhana: Kotak Link Kosong + Generate Link + Copy
function openCreateTiketPsbForm() {
  const container = document.getElementById("tiket-inline-form-container");
  if (!container) return;

  container.innerHTML = `
    <div class="inline-form-card">
      <div class="inline-form-header">
        <h6 class="inline-form-title"><i class="bi bi-link-45deg me-2"></i>Buat Link Pendaftaran PSB (Self-Service Klien)</h6>
        <button type="button" class="btn-close-inline" title="Tutup" aria-label="Tutup" onclick="closeInlineForm('tiket-inline-form-container')">
          <i class="bi bi-x-lg"></i><span class="d-none d-sm-inline">Tutup</span>
        </button>
      </div>

      <div class="psb-unified-form">
        <div class="mb-3">
          <label class="form-label">Tautan Formulir Pendaftaran Calon Pelanggan</label>
          <div class="d-flex align-items-stretch gap-2">
            <div class="psb-input-group flex-grow-1">
              <span class="input-group-text"><i class="bi bi-globe2"></i></span>
              <input type="text" id="tpsb-generated-url" class="form-control mono-num bg-subtle-input"
                placeholder="Klik tombol Generate Link di bawah untuk membuat tautan..." readonly>
            </div>
            <button type="button" class="btn btn-subtle flex-shrink-0" style="height: 42px;" id="btn-copy-generated-psb"
              onclick="copyGeneratedPsbInput()" disabled>
              <i class="bi bi-clipboard"></i><span>Copy</span>
            </button>
          </div>
        </div>

        <div class="d-flex justify-content-end gap-2 pt-2 border-top-subtle">
          <button type="button" class="btn btn-subtle" onclick="closeInlineForm('tiket-inline-form-container')">Batal</button>
          <button type="button" class="btn btn-primary-solid" id="btn-generate-psb-link"
            onclick="executeGeneratePsbLink()">
            <i class="bi bi-magic"></i><span>Generate Link</span>
          </button>
        </div>
      </div>
    </div>`;
}

async function executeGeneratePsbLink() {
  const btnGen = document.getElementById("btn-generate-psb-link");
  const inputUrl = document.getElementById("tpsb-generated-url");
  const btnCopy = document.getElementById("btn-copy-generated-psb");

  if (btnGen) {
    btnGen.disabled = true;
    btnGen.innerHTML = `<span class="spinner-border spinner-border-sm"></span><span>Membuat...</span>`;
  }

  try {
    const res = await apiFetch("/api/tiket/psb", {
      method: "POST",
      body: JSON.stringify({}),
    });

    if (res.data && res.data.token) {
      const fullUrl = getPendaftaranPublicUrl(res.data.token);
      if (inputUrl) {
        inputUrl.value = fullUrl;
        inputUrl.focus();
        inputUrl.select();
      }
      if (btnCopy) btnCopy.disabled = false;

      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(fullUrl).catch(() => {});
      }
      showToast("Link PSB berhasil dibuat dan otomatis disalin!");
    }

    await refreshTiketAll();
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    if (btnGen) {
      btnGen.disabled = false;
      btnGen.innerHTML = `<i class="bi bi-magic"></i><span>Generate Link</span>`;
    }
  }
}

function copyGeneratedPsbInput() {
  const inputUrl = document.getElementById("tpsb-generated-url");
  const url = inputUrl?.value?.trim();
  if (!url) return;

  inputUrl.select();
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard
      .writeText(url)
      .then(() => showToast("Link PSB berhasil disalin!"))
      .catch(() => document.execCommand("copy"));
  } else {
    document.execCommand("copy");
    showToast("Link PSB berhasil disalin!");
  }
}

function copyTiketPsbLink(token) {
  const url = getPendaftaranPublicUrl(token);
  navigator.clipboard
    .writeText(url)
    .then(() => showToast("Link pendaftaran disalin ke clipboard!"))
    .catch(() => prompt("Salin link pendaftaran berikut:", url));
}

function sendTiketPsbLinkWa(id) {
  const t = allTiketPsb.find((item) => Number(item.id) === Number(id));
  if (!t) return;
  const url = getPendaftaranPublicUrl(t.token);
  const sapaan = t.nama_calon ? `Halo Kak *${toCapitalizedCaseTiket(t.nama_calon)}*` : "Halo Kak";
  const pesan =
    `${sapaan}, terima kasih telah menghubungi *${typeof brandInfo === "function" ? brandInfo().namaIsp : "Pandawa Network Solution"}*.\n\n` +
    `Silakan lengkapi formulir pemasangan WiFi baru melalui tautan resmi berikut:\n` +
    `${url}\n\n` +
    `Mohon pastikan titik lokasi GPS rumah dibagikan agar tim teknisi kami mudah menjangkau lokasi. Terima kasih!`;

  const waNum = formatWaNumberTiket(t.no_hp);
  const waLink = waNum ? `https://wa.me/${waNum}?text=${encodeURIComponent(pesan)}` : `https://wa.me/?text=${encodeURIComponent(pesan)}`;
  window.open(waLink, "_blank");
}

function openEditTiketPsbForm(id) {
  const t = allTiketPsb.find((item) => Number(item.id) === Number(id));
  if (!t) return;

  const container = document.getElementById("tiket-inline-form-container");
  if (!container) return;

  const paketOpts = (allPaket || []).map((p) => `<option value="${p.id}" ${Number(p.id) === Number(t.paket_id) ? "selected" : ""}>${escapeHtmlTiket(p.nama_paket)} — ${rupiah(p.harga)}</option>`).join("");

  const odpList = (allInfra || []).filter((i) => String(i.jenis_perangkat || i.jenis || "").toUpperCase() === "ODP");
  const odpOpts = odpList.map((o) => `<option value="${o.id}" ${Number(o.id) === Number(t.odp_id) ? "selected" : ""}>${escapeHtmlTiket(o.nama_perangkat)} (${escapeHtmlTiket(o.kode_infra || "-")})</option>`).join("");

  const routerOpts = (allRouters || []).map((r) => `<option value="${r.id}" ${Number(r.id) === Number(t.router_id) ? "selected" : ""}>${escapeHtmlTiket(r.nama_router)}</option>`).join("");

  const publicUrl = getPendaftaranPublicUrl(t.token);

  container.innerHTML = `
    <div class="inline-form-card">
      <div class="inline-form-header">
        <div>
          <h6 class="inline-form-title"><i class="bi bi-pencil-square me-2"></i>Verifikasi & Lengkapi Data PSB (${escapeHtmlTiket(t.kode_tiket)})</h6>
          <small class="text-muted-custom mono-num">${escapeHtmlTiket(publicUrl)}</small>
        </div>
        <button type="button" class="btn-close-inline" title="Tutup" aria-label="Tutup" onclick="closeInlineForm('tiket-inline-form-container')">
          <i class="bi bi-x-lg"></i><span class="d-none d-sm-inline">Tutup</span>
        </button>
      </div>

      <form onsubmit="submitUpdateTiketPsb(event, ${t.id})" class="psb-unified-form">
        <div class="row g-3 mb-3">
          <div class="col-12 col-md-4">
            <label class="form-label">Nama Lengkap (KTP) *</label>
            <input type="text" id="etpsb-nama" class="form-control cap-case-input fw-700"
              value="${escapeHtmlTiket(toCapitalizedCaseTiket(t.nama_calon || ""))}" required>
          </div>
          <div class="col-12 col-md-4">
            <label class="form-label">Nomor WhatsApp *</label>
            <input type="tel" id="etpsb-hp" class="form-control mono-num" value="${escapeHtmlTiket(t.no_hp || "")}" required>
          </div>
          <div class="col-12 col-md-4">
            <label class="form-label">Paket Layanan</label>
            <select id="etpsb-paket" class="form-select">
              <option value="">-- Pilih Paket --</option>
              ${paketOpts}
            </select>
          </div>

          <div class="col-12 col-md-6">
            <label class="form-label">Alamat Lengkap</label>
            <input type="text" id="etpsb-alamat" class="form-control cap-case-input"
              value="${escapeHtmlTiket(toCapitalizedCaseTiket(t.alamat || ""))}">
          </div>
          <div class="col-6 col-md-3">
            <label class="form-label">Desa / Kelurahan</label>
            <input type="text" id="etpsb-desa" class="form-control cap-case-input"
              value="${escapeHtmlTiket(toCapitalizedCaseTiket(t.desa_kelurahan || ""))}">
          </div>
          <div class="col-6 col-md-3">
            <label class="form-label">Kecamatan</label>
            <input type="text" id="etpsb-kecamatan" class="form-control cap-case-input"
              value="${escapeHtmlTiket(toCapitalizedCaseTiket(t.kecamatan || ""))}">
          </div>

          <div class="col-12 col-md-4">
            <label class="form-label">Patokan Rumah</label>
            <input type="text" id="etpsb-patokan" class="form-control cap-case-input"
              value="${escapeHtmlTiket(toCapitalizedCaseTiket(t.patokan || ""))}">
          </div>
          <div class="col-12 col-md-4">
            <label class="form-label">Koordinat GPS (Lat, Lng)</label>
            <input type="text" id="etpsb-koordinat" class="form-control mono-num" value="${escapeHtmlTiket(t.koordinat || "")}" placeholder="-6.0545, 105.9282">
          </div>
          <div class="col-12 col-md-4">
            <label class="form-label">Status</label>
            <select id="etpsb-status" class="form-select">
              <option value="Menunggu Klien" ${t.status === "Menunggu Klien" ? "selected" : ""}>Menunggu Klien</option>
              <option value="Menunggu Verifikasi" ${t.status === "Menunggu Verifikasi" ? "selected" : ""}>Menunggu Verifikasi</option>
              <option value="Diteruskan ke PSB" ${t.status === "Diteruskan ke PSB" ? "selected" : ""}>Diteruskan ke PSB</option>
            </select>
          </div>

          <div class="col-12 col-md-4">
            <label class="form-label text-primary">Alokasi Titik ODP (Teknis)</label>
            <select id="etpsb-odp" class="form-select">
              <option value="">-- Pilih ODP Terdekat --</option>
              ${odpOpts}
            </select>
          </div>
          <div class="col-12 col-md-4">
            <label class="form-label text-primary">Router NAS MikroTik</label>
            <select id="etpsb-router" class="form-select">
              <option value="">-- Otomatis Router Primary --</option>
              ${routerOpts}
            </select>
          </div>
          <div class="col-6 col-md-2">
            <label class="form-label">Req SSID WiFi</label>
            <input type="text" id="etpsb-ssid" class="form-control" value="${escapeHtmlTiket(t.req_ssid || "")}">
          </div>
          <div class="col-6 col-md-2">
            <label class="form-label">Req Pass WiFi</label>
            <input type="text" id="etpsb-pass" class="form-control" value="${escapeHtmlTiket(t.req_pass_wifi || "")}">
          </div>

          <div class="col-12">
            <label class="form-label">Catatan Admin / Survei Lapangan</label>
            <input type="text" id="etpsb-catatan" class="form-control cap-case-input"
              value="${escapeHtmlTiket(toCapitalizedCaseTiket(t.catatan_admin || ""))}"
              placeholder="Misal: Estimasi kabel dropcore 80 meter dari ODP-02">
          </div>
        </div>

        <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 pt-2 border-top-subtle">
          <button type="button" class="btn btn-mikrotik-blue" onclick="saveAndForwardTiketToPsb(${t.id})">
            <i class="bi bi-box-arrow-up-right"></i> Simpan & Teruskan ke Form PSB
          </button>
          <div class="d-flex gap-2">
            <button type="button" class="btn btn-subtle" onclick="closeInlineForm('tiket-inline-form-container')">Tutup</button>
            <button type="submit" class="btn btn-primary-solid">
              <i class="bi bi-check2-circle"></i> Simpan Perubahan
            </button>
          </div>
        </div>
      </form>
    </div>`;

  attachCapitalizeInputTiket(container);
  container.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

async function saveTiketPsbEdits(id) {
  const payload = {
    nama_calon: toCapitalizedCaseTiket(document.getElementById("etpsb-nama").value.trim()),
    no_hp: document.getElementById("etpsb-hp").value.trim(),
    paket_id: document.getElementById("etpsb-paket").value || null,
    alamat: toCapitalizedCaseTiket(document.getElementById("etpsb-alamat").value.trim()),
    desa_kelurahan: toCapitalizedCaseTiket(document.getElementById("etpsb-desa").value.trim()),
    kecamatan: toCapitalizedCaseTiket(document.getElementById("etpsb-kecamatan").value.trim()),
    patokan: toCapitalizedCaseTiket(document.getElementById("etpsb-patokan").value.trim()),
    koordinat: document.getElementById("etpsb-koordinat").value.trim(),
    status: document.getElementById("etpsb-status").value,
    odp_id: document.getElementById("etpsb-odp").value || null,
    router_id: document.getElementById("etpsb-router").value || null,
    req_ssid: document.getElementById("etpsb-ssid").value.trim(),
    req_pass_wifi: document.getElementById("etpsb-pass").value.trim(),
    catatan_admin: toCapitalizedCaseTiket(document.getElementById("etpsb-catatan").value.trim()),
    expected_versi: (allTiketPsb || []).find((x) => Number(x.id) === Number(id))?.versi,
  };

  const res = await apiFetch(`/api/tiket/psb/${id}`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
  return res.data;
}

async function submitUpdateTiketPsb(e, id) {
  e.preventDefault();
  try {
    await saveTiketPsbEdits(id);
    showToast("Data berhasil diperbarui.");
    closeInlineForm("tiket-inline-form-container");
    await refreshTiketAll();
  } catch (err) {
    const konflik = /diubah|Muat ulang/i.test(err.message);
    showToast(err.message, konflik ? "warning" : "error");
    if (konflik) {
      closeInlineForm("tiket-inline-form-container");
      await refreshTiketAll();
    }
  }
}

async function saveAndForwardTiketToPsb(id) {
  try {
    await saveTiketPsbEdits(id);
    await refreshTiketAll();
    await forwardTiketToPsb(id);
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function forwardTiketToPsb(id) {
  const t = allTiketPsb.find((item) => Number(item.id) === Number(id));
  if (!t) return;

  // Pecah string koordinat menjadi latitude & longitude
  let latVal = "";
  let lngVal = "";
  if (t.koordinat && String(t.koordinat).includes(",")) {
    const parts = String(t.koordinat).split(",").map((s) => s.trim());
    if (parts.length >= 2 && !isNaN(Number(parts[0])) && !isNaN(Number(parts[1]))) {
      latVal = parts[0];
      lngVal = parts[1];
    }
  }

  const catatanGabungan = [
    t.patokan ? `Patokan: ${toCapitalizedCaseTiket(t.patokan)}` : "",
    t.req_ssid ? `Req SSID: ${t.req_ssid}` : "",
    t.req_pass_wifi ? `Req Pass WiFi: ${t.req_pass_wifi}` : "",
    t.catatan_admin ? `Catatan: ${toCapitalizedCaseTiket(t.catatan_admin)}` : "",
  ]
    .filter(Boolean)
    .join(" | ");

  window.__pendingPsbFromTiket = {
    tiket_id: t.id,
    kode_tiket: t.kode_tiket,
    nama_pelanggan: toCapitalizedCaseTiket(t.nama_calon || ""),
    no_hp: t.no_hp || "",
    alamat: toCapitalizedCaseTiket(t.alamat || ""),
    patokan: toCapitalizedCaseTiket(t.patokan || ""),
    desa_kelurahan: toCapitalizedCaseTiket(t.desa_kelurahan || ""),
    kecamatan: toCapitalizedCaseTiket(t.kecamatan || ""),
    koordinat: t.koordinat || "",
    paket_id: t.paket_id || "",
    odp_id: t.odp_id || "",
    router_id: t.router_id || "",
  };

  try {
    await apiFetch(`/api/tiket/psb/${t.id}`, {
      method: "PUT",
      body: JSON.stringify({ status: "Diteruskan ke PSB", expected_versi: t.versi }),
    });
  } catch (err) {
    showToast(err.message, "error");
    return;
  }

  showToast("Data diteruskan ke form Pemasangan Baru (PSB).");
  await navigateTo("psb");

  setTimeout(() => {
    if (typeof applyPrefillToPsbForm === "function") {
      applyPrefillToPsbForm(window.__pendingPsbFromTiket);
    } else if (typeof openPsbForm === "function") {
      openPsbForm();
      fillStandardPsbInputs(window.__pendingPsbFromTiket);
    }
  }, 250);
}

function fillStandardPsbInputs(prefill) {
  if (!prefill) return;
  const setVal = (selectors, val) => {
    if (val === undefined || val === null || val === "") return;
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el) {
        el.value = val;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        break;
      }
    }
  };
  setVal(["#psb-nama", "#nama_pelanggan", '[name="nama_pelanggan"]'], prefill.nama_pelanggan);
  setVal(["#psb-hp", "#no_hp", '[name="no_hp"]'], prefill.no_hp);
  setVal(["#psb-alamat", "#alamat", '[name="alamat"]'], prefill.alamat);
  setVal(["#psb-desa", "#desa_kelurahan", '[name="desa_kelurahan"]'], prefill.desa_kelurahan);
  setVal(["#psb-kecamatan", "#kecamatan", '[name="kecamatan"]'], prefill.kecamatan);
  setVal(["#psb-patokan", "#deskripsi_alamat", '[name="deskripsi_alamat"]'], prefill.deskripsi_alamat);
  setVal(["#psb-koordinat", "#koordinat", '[name="koordinat"]'], prefill.koordinat);
  setVal(["#psb-lat", "#psb-latitude", "#latitude", '[name="latitude"]'], prefill.latitude);
  setVal(["#psb-lng", "#psb-longitude", "#longitude", '[name="longitude"]'], prefill.longitude);
  setVal(["#psb-paket", "#paket_id", '[name="paket_id"]'], prefill.paket_id);
  setVal(["#psb-odp", "#odp_id", '[name="odp_id"]'], prefill.odp_id);
  setVal(["#psb-router", "#router_id", '[name="router_id"]'], prefill.router_id);
}

async function deleteTiketPsb(id, kode) {
  if (!confirm(`Hapus data pendaftaran ${kode}?`)) return;
  try {
    await apiFetch(`/api/tiket/psb/${id}`, { method: "DELETE" });
    showToast(`Data ${kode} dihapus.`);
    await refreshTiketAll();
  } catch (err) {
    showToast(err.message, "error");
  }
}

// =========================================================================
// TAB 2: TIKET GANGGUAN (TROUBLE TICKET)
// =========================================================================

function handleTiketGangguanFilter() {
  const q = (document.getElementById("tgg-search")?.value || "").trim().toLowerCase();
  const stFilter = document.getElementById("tgg-filter-status")?.value || "ALL";

  filteredTiketGangguan = allTiketGangguan.filter((t) => {
    if (stFilter !== "ALL" && t.status !== stFilter) return false;
    if (!q) return true;
    const hay = `${t.kode_tiket} ${t.nama_pelanggan} ${t.pppoe_user} ${t.nama_odp} ${t.keluhan}`.toLowerCase();
    return hay.includes(q);
  });

  const badge = document.getElementById("info-jumlah-tgg");
  if (badge) badge.textContent = `${filteredTiketGangguan.length} tiket`;

  tggPage = 1;
  renderTiketGangguanTable();
}

function changeTiketGangguanPageSize(val) {
  tggPageSize = Number(val) || 25;
  tggPage = 1;
  renderTiketGangguanTable();
}

function renderTiketGangguanTable() {
  const tbody = document.getElementById("tbody-tiket-gangguan");
  const infoEl = document.getElementById("tgg-page-info");
  const ctrlEl = document.getElementById("tgg-pagination-controls");
  if (!tbody) return;

  const total = filteredTiketGangguan.length;
  if (total === 0) {
    tbody.innerHTML = `
      <tr class="empty-row">
        <td colspan="6" class="text-center py-4 text-muted-custom">
          Tidak ada data Tiket Gangguan yang sesuai filter.
        </td>
      </tr>`;
    if (infoEl) infoEl.textContent = "Menampilkan 0–0 dari 0 tiket";
    if (ctrlEl) ctrlEl.innerHTML = "";
    return;
  }

  const totalPages = Math.ceil(total / tggPageSize);
  if (tggPage > totalPages) tggPage = totalPages;
  const start = (tggPage - 1) * tggPageSize;
  const end = Math.min(start + tggPageSize, total);
  const slice = filteredTiketGangguan.slice(start, end);

  tbody.innerHTML = slice
    .map((t) => {
      let prioBadge = `<span class="badge bg-primary-soft text-link-blue">Normal</span>`;
      if (t.prioritas === "Urgent") {
        prioBadge = `<span class="badge bg-rose-soft text-rose">URGENT</span>`;
      } else if (t.prioritas === "Tinggi") {
        prioBadge = `<span class="badge bg-amber-soft text-amber">Tinggi</span>`;
      }

      let statusBadge = `<span class="badge bg-rose-soft text-rose">Open</span>`;
      if (t.status === "Diproses") {
        statusBadge = `<span class="badge bg-amber-soft text-amber">Diproses</span>`;
      } else if (t.status === "Selesai") {
        statusBadge = `<span class="badge bg-emerald-soft text-emerald">Selesai</span>`;
      }

      const slaBadge =
        t.sla_status === "Terlambat"
          ? `<span class="badge bg-rose-soft text-rose ms-1" title="Melewati target SLA"><i class="bi bi-stopwatch me-1"></i>SLA</span>`
          : "";

      const mapsLink = t.koordinat
        ? `<a href="https://www.google.com/maps?q=${encodeURIComponent(t.koordinat)}" target="_blank" rel="noopener" class="small text-link-blue text-decoration-none">
            <i class="bi bi-geo-alt-fill"></i> Maps
           </a>`
        : "";

      return `
        <tr>
          <td class="mob-card-head">
            <div class="d-flex justify-content-between align-items-start gap-2">
              <div>
                <div class="fw-800 mono-num text-rose">${escapeHtmlTiket(t.kode_tiket)} ${prioBadge}</div>
                <div class="small text-muted-custom mono-num mt-1" style="font-size:0.72rem;">${formatTanggalSingkatTiket(t.created_at)}</div>
              </div>
              <div class="d-lg-none">${statusBadge}${slaBadge}</div>
            </div>
          </td>
          <td data-label="Pelanggan & PPPoE">
            <div class="fw-700 text-body">${escapeHtmlTiket(toCapitalizedCaseTiket(t.nama_pelanggan))}</div>
            <div class="small mono-num text-link-blue">${escapeHtmlTiket(t.pppoe_user || "-")}</div>
            <div class="small mono-num text-muted-custom">${escapeHtmlTiket(t.no_hp || "-")}</div>
          </td>
          <td data-label="ODP & Lokasi">
            <div class="fw-600 small">${escapeHtmlTiket(t.nama_odp || "-")} ${t.port_odp ? `(Port ${escapeHtmlTiket(t.port_odp)})` : ""}</div>
            <div class="small text-muted-custom">${escapeHtmlTiket(toCapitalizedCaseTiket(t.alamat || "-"))}</div>
            ${mapsLink}
          </td>
          <td data-label="Kategori & Keluhan" class="mob-span-2">
            <span class="badge bg-indigo-soft text-indigo mb-1">${escapeHtmlTiket(t.kategori)}</span>
            <div class="small fw-600">${escapeHtmlTiket(t.keluhan)}</div>
            ${t.tindakan ? `<div class="small text-emerald mt-1"><i class="bi bi-check2-all me-1"></i>${escapeHtmlTiket(t.tindakan)}</div>` : ""}
          </td>
          <td data-label="Status & Teknisi">
            <div class="d-none d-lg-block">${statusBadge}${slaBadge}</div>
            <div class="small text-muted-custom mt-lg-1">Teknisi: <strong>${escapeHtmlTiket(toCapitalizedCaseTiket(t.teknisi || "-"))}</strong></div>
          </td>
          <td class="mob-card-actions text-end">
            <div class="mob-btn-group d-inline-flex justify-content-end gap-1 flex-wrap">
              <button type="button" class="btn btn-act-wa btn-act-icon" title="Kirim Tugas ke WA Teknisi"
                onclick="sendTiketGangguanWa(${t.id})">
                <i class="bi bi-whatsapp"></i><span class="d-lg-none">Kirim WA</span>
              </button>
              <button type="button" class="btn btn-act-edit btn-act-icon" title="Update Status / Selesaikan Tiket"
                onclick="openUpdateTiketGangguanModal(${t.id})">
                <i class="bi bi-wrench-adjustable"></i><span class="d-lg-none">Update</span>
              </button>
              <button type="button" class="btn btn-act-del btn-act-icon" title="Hapus Tiket"
                onclick="deleteTiketGangguan(${t.id}, '${escapeHtmlTiket(t.kode_tiket)}')">
                <i class="bi bi-trash3"></i><span class="d-lg-none">Hapus</span>
              </button>
            </div>
          </td>
        </tr>`;
    })
    .join("");

  if (infoEl) infoEl.textContent = `Menampilkan ${start + 1}–${end} dari ${total} tiket`;
  if (ctrlEl) {
    ctrlEl.innerHTML = `
      <button type="button" class="btn-page-nav" ${tggPage <= 1 ? "disabled" : ""}
        onclick="tggPage--; renderTiketGangguanTable();"><i class="bi bi-chevron-left"></i></button>
      <span class="px-2 small fw-700 mono-num">${tggPage} / ${totalPages}</span>
      <button type="button" class="btn-page-nav" ${tggPage >= totalPages ? "disabled" : ""}
        onclick="tggPage++; renderTiketGangguanTable();"><i class="bi bi-chevron-right"></i></button>`;
  }
}

// Opsi dropdown teknisi dari akun pengguna. Bila tiket lama hanya punya
// nama teknisi (tanpa teknisi_id), pilih akun dengan nama yang sama.
function opsiTeknisiSelect(selectedId, selectedNama) {
  const list = allTeknisi || [];
  const nama = String(selectedNama || "").trim().toLowerCase();
  const cocok = list.find(
    (u) =>
      Number(u.id) === Number(selectedId) ||
      (nama && String(u.nama_lengkap || "").trim().toLowerCase() === nama)
  );
  const targetId = cocok ? Number(cocok.id) : 0;

  return (
    `<option value="">-- Belum ditugaskan --</option>` +
    list
      .map(
        (u) =>
          `<option value="${u.id}" ${Number(u.id) === targetId ? "selected" : ""}>${escapeHtmlTiket(
            u.nama_lengkap || u.username
          )}${u.role && u.role !== "Teknisi" ? ` • ${escapeHtmlTiket(u.role)}` : ""}</option>`
      )
      .join("")
  );
}

function openCreateTiketGangguanForm(prefillPelanggan = null) {
  const container = document.getElementById("tiket-inline-form-container");
  if (!container) return;

  const plgOpts = (allPelanggan || [])
    .map((p) => {
      const nama = p.nama_pelanggan || p.nama_ktp || "-";
      const secret = p.pppoe_user || p.id_secret || "";
      const sel = prefillPelanggan && Number(prefillPelanggan.id) === Number(p.id) ? "selected" : "";
      return `<option value="${p.id}" ${sel}>${escapeHtmlTiket(nama)} (${escapeHtmlTiket(secret)})</option>`;
    })
    .join("");

  container.innerHTML = `
    <div class="inline-form-card">
      <div class="inline-form-header">
        <h6 class="inline-form-title"><i class="bi bi-exclamation-octagon-fill text-rose me-2"></i>Buat Tiket Gangguan Baru</h6>
        <button type="button" class="btn-close-inline" title="Tutup" aria-label="Tutup" onclick="closeInlineForm('tiket-inline-form-container')">
          <i class="bi bi-x-lg"></i><span class="d-none d-sm-inline">Tutup</span>
        </button>
      </div>

      <form onsubmit="submitCreateTiketGangguan(event)" class="psb-unified-form">
        <div class="row g-3 mb-3">
          <div class="col-12 col-md-6">
            <label class="form-label">Pilih Pelanggan Terdaftar</label>
            <select id="tgg-pelanggan-id" class="form-select" onchange="onSelectPelangganGangguan(this.value)">
              <option value="">-- Pilih Pelanggan (Auto-Fill ODP & PPPoE) --</option>
              ${plgOpts}
            </select>
          </div>
          <div class="col-6 col-md-3">
            <label class="form-label">Kategori Gangguan</label>
            <select id="tgg-kategori" class="form-select">
              <option value="Kabel Putus / LOS">Kabel Putus / LOS</option>
              <option value="Redaman Tinggi">Redaman Tinggi</option>
              <option value="Modem / ONT Hang">Modem / ONT Hang</option>
              <option value="Ganti SSID / Password WiFi">Ganti SSID / Password WiFi</option>
              <option value="Gangguan Massal ODP/ODC">Gangguan Massal ODP/ODC</option>
              <option value="Lainnya">Lainnya</option>
            </select>
          </div>
          <div class="col-6 col-md-3">
            <label class="form-label">Prioritas</label>
            <select id="tgg-prioritas" class="form-select">
              <option value="Normal">Normal</option>
              <option value="Tinggi">Tinggi</option>
              <option value="Urgent">Urgent</option>
            </select>
          </div>

          <div class="col-12 col-md-4">
            <label class="form-label">Nama Pelanggan *</label>
            <input type="text" id="tgg-nama" class="form-control cap-case-input fw-700" required>
          </div>
          <div class="col-6 col-md-4">
            <label class="form-label">No. WhatsApp</label>
            <input type="text" id="tgg-hp" class="form-control mono-num">
          </div>
          <div class="col-6 col-md-4">
            <label class="form-label">Secret PPPoE</label>
            <input type="text" id="tgg-pppoe" class="form-control mono-num">
          </div>

          <div class="col-12 col-md-4">
            <label class="form-label">Titik ODP & Port</label>
            <div class="input-group">
              <input type="text" id="tgg-odp" class="form-control" placeholder="Nama ODP">
              <input type="text" id="tgg-port" class="form-control mono-num" style="max-width: 90px;" placeholder="Port">
            </div>
          </div>
          <div class="col-6 col-md-4">
            <label class="form-label">Koordinat GPS</label>
            <input type="text" id="tgg-koordinat" class="form-control mono-num">
          </div>
          <div class="col-6 col-md-4">
            <label class="form-label">Teknisi Ditugaskan</label>
            <select id="tgg-teknisi-id" class="form-select">
              ${opsiTeknisiSelect(null, "")}
            </select>
          </div>

          <div class="col-12 col-md-6">
            <label class="form-label">Alamat Lokasi</label>
            <input type="text" id="tgg-alamat" class="form-control cap-case-input">
          </div>
          <div class="col-12 col-md-6">
            <label class="form-label">Detail Keluhan / Gejala *</label>
            <input type="text" id="tgg-keluhan" class="form-control" placeholder="Misal: Lampu LOS merah berkedip sejak pagi" required>
          </div>
        </div>

        <div class="d-flex justify-content-end gap-2">
          <button type="button" class="btn btn-subtle" onclick="closeInlineForm('tiket-inline-form-container')">Batal</button>
          <button type="submit" class="btn btn-primary-solid">
            <i class="bi bi-check2-circle"></i> Simpan Tiket Gangguan
          </button>
        </div>
      </form>
    </div>`;

  attachCapitalizeInputTiket(container);

  if (prefillPelanggan) {
    onSelectPelangganGangguan(prefillPelanggan.id, prefillPelanggan);
  }
}

function onSelectPelangganGangguan(pelangganId, fallbackObj = null) {
  const p = (allPelanggan || []).find((item) => Number(item.id) === Number(pelangganId)) || fallbackObj;
  if (!p) return;

  document.getElementById("tgg-nama").value = toCapitalizedCaseTiket(p.nama_pelanggan || p.nama_ktp || "");
  document.getElementById("tgg-hp").value = p.no_hp || "";
  document.getElementById("tgg-pppoe").value = p.pppoe_user || p.id_secret || "";
  document.getElementById("tgg-odp").value = p.nama_odp || "";
  document.getElementById("tgg-port").value = p.port_odp || "";
  document.getElementById("tgg-alamat").value = toCapitalizedCaseTiket(p.alamat || p.alamat_jalan || "");
  document.getElementById("tgg-koordinat").value = p.koordinat || (p.latitude && p.longitude ? `${p.latitude}, ${p.longitude}` : "");
}

async function submitCreateTiketGangguan(e) {
  e.preventDefault();
  try {
    const payload = {
      pelanggan_id: document.getElementById("tgg-pelanggan-id").value || null,
      nama_pelanggan: toCapitalizedCaseTiket(document.getElementById("tgg-nama").value.trim()),
      no_hp: document.getElementById("tgg-hp").value.trim(),
      pppoe_user: document.getElementById("tgg-pppoe").value.trim(),
      nama_odp: document.getElementById("tgg-odp").value.trim(),
      port_odp: document.getElementById("tgg-port").value.trim(),
      alamat: toCapitalizedCaseTiket(document.getElementById("tgg-alamat").value.trim()),
      koordinat: document.getElementById("tgg-koordinat").value.trim(),
      kategori: document.getElementById("tgg-kategori").value,
      prioritas: document.getElementById("tgg-prioritas").value,
      teknisi_id: document.getElementById("tgg-teknisi-id").value || null,
      keluhan: document.getElementById("tgg-keluhan").value.trim(),
    };
    const res = await apiFetch("/api/tiket/gangguan", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    showToast(res.message || "Tiket gangguan berhasil dibuat.");
    closeInlineForm("tiket-inline-form-container");
    await refreshTiketAll();
  } catch (err) {
    showToast(err.message, "error");
  }
}

function sendTiketGangguanWa(id) {
  const t = allTiketGangguan.find((item) => Number(item.id) === Number(id));
  if (!t) return;
  const mapsUrl = t.koordinat ? `https://www.google.com/maps?q=${encodeURIComponent(t.koordinat)}` : "-";
  const pesan =
    `*SURAT TUGAS GANGGUAN — ${(typeof brandInfo === "function" ? brandInfo().namaIsp : "Pandawa Network").toUpperCase()}*\n` +
    `Kode Tiket: *${t.kode_tiket}* (${t.prioritas})\n` +
    `Pelanggan: *${toCapitalizedCaseTiket(t.nama_pelanggan)}*\n` +
    `WA Klien: ${t.no_hp || "-"}\n` +
    `Secret PPPoE: ${t.pppoe_user || "-"}\n` +
    `ODP / Port: ${t.nama_odp || "-"} / Port ${t.port_odp || "-"}\n` +
    `Kategori: ${t.kategori}\n` +
    `Keluhan: ${t.keluhan}\n` +
    `Alamat: ${toCapitalizedCaseTiket(t.alamat || "-")}\n` +
    `Google Maps: ${mapsUrl}`;

  window.open(`https://wa.me/?text=${encodeURIComponent(pesan)}`, "_blank");
}

function openUpdateTiketGangguanModal(id) {
  const t = allTiketGangguan.find((item) => Number(item.id) === Number(id));
  if (!t) return;

  setModalSize("default");
  document.getElementById("universalModalTitle").textContent = `Update Tiket ${t.kode_tiket} — ${toCapitalizedCaseTiket(t.nama_pelanggan)}`;
  const bodyEl = document.getElementById("universalModalBody");
  bodyEl.innerHTML = `
    <form onsubmit="submitUpdateTiketGangguan(event, ${t.id})" class="psb-unified-form">
      <input type="hidden" id="utgg-versi" value="${t.versi || ''}">
      <div class="mb-3">
        <label class="form-label">Status Penanganan</label>
        <select id="utgg-status" class="form-select">
          <option value="Open" ${t.status === "Open" ? "selected" : ""}>Open</option>
          <option value="Diproses" ${t.status === "Diproses" ? "selected" : ""}>Diproses (Teknisi Menuju Lokasi)</option>
          <option value="Selesai" ${t.status === "Selesai" ? "selected" : ""}>Selesai</option>
        </select>
        <div class="small text-muted-custom mt-1">
          <i class="bi bi-stopwatch me-1"></i>Target SLA: respon ${Number(t.target_respon_menit || 120)} menit • selesai ${Number(t.target_selesai_menit || 1440)} menit
          ${t.sla_status === "Terlambat" ? '<span class="badge bg-rose-soft text-rose ms-1">Terlambat</span>' : ""}
        </div>
      </div>
      <div class="mb-3">
        <label class="form-label">Teknisi Bertugas</label>
        <select id="utgg-teknisi-id" class="form-select">
          ${opsiTeknisiSelect(t.teknisi_id, t.teknisi)}
        </select>
      </div>
      <div class="mb-3">
        <label class="form-label">Catatan Tindakan / Solusi Lapangan</label>
        <textarea id="utgg-tindakan" class="form-control" rows="3" placeholder="Misal: Splicing ulang kabel dropcore, redaman normal -19.2 dBm">${escapeHtmlTiket(t.tindakan || "")}</textarea>
      </div>
      <div class="d-flex justify-content-end gap-2">
        <button type="button" class="btn btn-subtle" data-bs-dismiss="modal">Batal</button>
        <button type="submit" class="btn btn-primary-solid"><i class="bi bi-check2-circle"></i> Simpan Status Tiket</button>
      </div>
    </form>`;
  attachCapitalizeInputTiket(bodyEl);
  universalModal.show();
}

async function submitUpdateTiketGangguan(e, id) {
  e.preventDefault();
  try {
    const payload = {
      status: document.getElementById("utgg-status").value,
      teknisi_id: document.getElementById("utgg-teknisi-id").value || null,
      tindakan: document.getElementById("utgg-tindakan").value.trim(),
      expected_versi: Number(document.getElementById("utgg-versi").value) || undefined,
    };
    const res = await apiFetch(`/api/tiket/gangguan/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
    universalModal.hide();
    showToast(res.message || "Tiket gangguan diperbarui.");
    await refreshTiketAll();
  } catch (err) {
    const konflik = /diubah|Muat ulang/i.test(err.message);
    showToast(err.message, konflik ? "warning" : "error");
    if (konflik) {
      universalModal.hide();
      await refreshTiketAll();
    }
  }
}

async function deleteTiketGangguan(id, kode) {
  if (!confirm(`Hapus tiket gangguan ${kode}?`)) return;
  try {
    await apiFetch(`/api/tiket/gangguan/${id}`, { method: "DELETE" });
    showToast(`Tiket ${kode} dihapus.`);
    await refreshTiketAll();
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function createTroubleTicketForCustomer(pelangganId) {
  if (universalModal) universalModal.hide();
  await navigateTo("tiket");
  switchTiketTab("gangguan");
  const plg = (allPelanggan || []).find((p) => Number(p.id) === Number(pelangganId));
  openCreateTiketGangguanForm(plg || { id: pelangganId });
}

window.initTiketPage = initTiketPage;
window.refreshTiketAll = refreshTiketAll;
window.switchTiketTab = switchTiketTab;
window.handleTiketPrimaryAction = handleTiketPrimaryAction;
window.handleTiketPsbFilter = handleTiketPsbFilter;
window.changeTiketPsbPageSize = changeTiketPsbPageSize;
window.openCreateTiketPsbForm = openCreateTiketPsbForm;
window.executeGeneratePsbLink = executeGeneratePsbLink;
window.copyGeneratedPsbInput = copyGeneratedPsbInput;
window.copyTiketPsbLink = copyTiketPsbLink;
window.sendTiketPsbLinkWa = sendTiketPsbLinkWa;
window.openEditTiketPsbForm = openEditTiketPsbForm;
window.submitUpdateTiketPsb = submitUpdateTiketPsb;
window.saveAndForwardTiketToPsb = saveAndForwardTiketToPsb;
window.forwardTiketToPsb = forwardTiketToPsb;
window.deleteTiketPsb = deleteTiketPsb;
window.handleTiketGangguanFilter = handleTiketGangguanFilter;
window.changeTiketGangguanPageSize = changeTiketGangguanPageSize;
window.openCreateTiketGangguanForm = openCreateTiketGangguanForm;
window.onSelectPelangganGangguan = onSelectPelangganGangguan;
window.submitCreateTiketGangguan = submitCreateTiketGangguan;
window.sendTiketGangguanWa = sendTiketGangguanWa;
window.openUpdateTiketGangguanModal = openUpdateTiketGangguanModal;
window.submitUpdateTiketGangguan = submitUpdateTiketGangguan;
window.deleteTiketGangguan = deleteTiketGangguan;
window.createTroubleTicketForCustomer = createTroubleTicketForCustomer;
