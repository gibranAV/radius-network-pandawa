// File: public/js/core.js (CORE ENGINE, AUTH, ROUTER & DYNAMIC PAGE LOADER)

// Sesi memakai cookie httpOnly; token tidak lagi disimpan di browser.
let authToken = "";
let currentUser = null;
let allPelanggan = [];
let allPaket = [];
let allRouters = [];
let allInfra = [];
let universalModal = null;
// True bila pengguna sedang dipaksa mengganti password awal buatan operator.
let _wajibGantiPassword = false;

const pageHtmlCache = {};
const rupiah = (n) => "Rp " + Number(n || 0).toLocaleString("id-ID");

const PAGE_TO_PERMISSION = {
  dashboard: "sec-dashboard",
  tiket: "sec-ticketing",
  psb: "sec-psb",
  pelanggan: "sec-pelanggan",
  billing: "sec-billing",
  broadcast: "sec-broadcast",
  paket: "sec-paket",
  hotspot: "sec-hotspot",
  routers: "sec-mikrotik",
  olt: "sec-olt",
  infrastruktur: "sec-infra",
  mapping: "sec-mapping",
  keuangan: "sec-keuangan",
  users: "sec-users",
  settings: "sec-settings",
};

function canAccessPage(page) {
  if (!currentUser) return false;
  if (currentUser.is_operator) return true;

  const reqPerm = PAGE_TO_PERMISSION[page];

  // Fitur harus termasuk paket langganan tenant.
  const fitur = Array.isArray(currentUser.fitur_paket) ? currentUser.fitur_paket : [];
  if (reqPerm && fitur.length > 0 && !fitur.includes("semua") && !fitur.includes(reqPerm)) return false;

  if (currentUser.role === "Super Admin") return true;
  if (!reqPerm) return true;
  const userPerms = Array.isArray(currentUser.permissions)
    ? currentUser.permissions
    : String(currentUser.permissions || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
  return userPerms.includes(reqPerm);
}

function applyMenuPermissions() {
  document.querySelectorAll(".nav-link-item").forEach((link) => {
    const page = link.dataset.page;
    const li = link.closest("li");
    const allowed = canAccessPage(page);
    if (li) li.classList.toggle("d-none", !allowed);
  });

  // Sembunyikan grup sidebar jika semua sub-menu di dalamnya tidak diizinkan
  document.querySelectorAll(".nav-group").forEach((group) => {
    const visibleItems = group.querySelectorAll(".nav-sublist > li:not(.d-none)");
    group.classList.toggle("d-none", visibleItems.length === 0);
  });
}

function getFirstAllowedPage() {
  const order = Object.keys(PAGE_TO_PERMISSION);
  for (const p of order) {
    if (canAccessPage(p)) return p;
  }
  return "dashboard";
}

function setModalSize(size = "default") {
  const dlg = document.getElementById("universalModalDialog");
  if (!dlg) return;
  dlg.className = "modal-dialog modal-dialog-centered modal-dialog-scrollable";
  if (size === "xl") dlg.classList.add("modal-xl", "modal-fullscreen-sm-down");
  else if (size === "lg") dlg.classList.add("modal-lg", "modal-fullscreen-sm-down");
}

function showToast(msg, type = "success") {
  const container = document.getElementById("toast-container");
  const bg = type === "error" ? "bg-danger" : type === "warning" ? "bg-warning text-dark" : "bg-success";
  const el = document.createElement("div");
  el.className = `toast align-items-center text-white ${bg} border-0 show mb-2 shadow`;
  el.innerHTML = `
    <div class="d-flex">
      <div class="toast-body fw-600">${msg}</div>
      <button type="button" class="btn-close btn-close-white me-2 m-auto" onclick="this.closest('.toast').remove()"></button>
    </div>`;
  container.appendChild(el);
  setTimeout(() => el.remove(), 4500);
}

// ============================================================
// INDIKATOR LOADING GLOBAL
// Bar tipis di atas layar. Hanya muncul jika request melebihi 250ms,
// sehingga request cepat tidak menghasilkan kedipan yang mengganggu.
// ============================================================
let _loadingAktif = 0;
let _loadingTimer = null;
let _loadingTerlihat = false;

function mulaiLoadingGlobal() {
  _loadingAktif++;
  if (_loadingAktif === 1) {
    clearTimeout(_loadingTimer);
    _loadingTimer = setTimeout(() => {
      const el = document.getElementById("global-loading");
      if (el && _loadingAktif > 0) {
        el.classList.add("aktif");
        _loadingTerlihat = true;
      }
    }, 250);
  }
}

function selesaiLoadingGlobal() {
  _loadingAktif = Math.max(0, _loadingAktif - 1);
  if (_loadingAktif === 0) {
    clearTimeout(_loadingTimer);
    if (_loadingTerlihat) {
      const el = document.getElementById("global-loading");
      if (el) el.classList.remove("aktif");
      _loadingTerlihat = false;
    }
  }
}

async function apiFetch(url, options = {}) {
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };
  // Sesi dikirim otomatis lewat cookie httpOnly (tidak bisa dibaca JavaScript),
  // sehingga token tidak lagi disimpan di localStorage dan aman dari XSS.
  mulaiLoadingGlobal();
  try {
    const res = await fetch(url, { ...options, headers, credentials: "same-origin" });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      if (!options.silent401) logout();
      throw new Error(data.error || "Sesi berakhir, silakan login ulang.");
    }
    if (!res.ok) throw new Error(data.message || data.error || `Error HTTP ${res.status}`);
    return data;
  } finally {
    selesaiLoadingGlobal();
  }
}

function closeInlineForm(containerId) {
  if (containerId === "infra-form-container" && typeof destroyInfraMapPicker === "function") {
    destroyInfraMapPicker();
  }
  const el = document.getElementById(containerId);
  if (el) el.innerHTML = "";
}

// ================= BRANDING ISP (NAMA, LOGO, SUBJUDUL) =================
window.APP_BRANDING = window.APP_BRANDING || null;

function terapkanBranding(data) {
  const b = data || {};
  window.APP_BRANDING = b;
  const namaIsp = b.nama_isp || "Pandawa Network Solution";
  const singkat = b.nama_singkat || namaIsp.split(/\s+/)[0].toUpperCase();
  const subjudul = b.subjudul || "NETWORK NOC";
  const slogan = b.slogan_login || "Radius, Billing & MikroTik NOC Portal";
  const logo = b.logo_url || "";

  document.title = `${namaIsp} — Executive ISP & Radius Suite`;

  const brandTitle = document.querySelector("#sidebar .brand-title");
  if (brandTitle) brandTitle.textContent = singkat;
  const brandSub = document.querySelector("#sidebar .brand-sub");
  if (brandSub) brandSub.textContent = subjudul;

  const loginNama = document.getElementById("login-brand-nama");
  if (loginNama) loginNama.textContent = namaIsp;
  const loginSlogan = document.getElementById("login-brand-slogan");
  if (loginSlogan) loginSlogan.textContent = slogan;

  ["brand-logo-sidebar", "brand-logo-login"].forEach((id) => {
    const img = document.getElementById(id);
    const fallback = document.getElementById(id + "-icon");
    if (!img) return;
    const box = img.closest(".brand-emblem");
    if (logo) {
      img.src = logo;
      img.classList.remove("d-none");
      if (fallback) fallback.classList.add("d-none");
      if (box) box.classList.add("has-logo");
    } else {
      img.removeAttribute("src");
      img.classList.add("d-none");
      if (fallback) fallback.classList.remove("d-none");
      if (box) box.classList.remove("has-logo");
    }
  });

  // Saat logo ada: sembunyikan teks brand agar hanya gambar yang tampil
  const sidebarHeader = document.querySelector("#sidebar .sidebar-header");
  if (sidebarHeader) sidebarHeader.classList.toggle("logo-active", Boolean(logo));
  const loginCard = document.querySelector("#login-view .login-card");
  if (loginCard) loginCard.classList.toggle("logo-active", Boolean(logo));

  const sidebarBrandText = document.querySelector("#sidebar .sidebar-header .brand-text");
  if (sidebarBrandText) sidebarBrandText.classList.toggle("d-none", Boolean(logo));

  // Deteksi warna logo agar bisa di-invert otomatis pada dark mode
  analisisWarnaLogo(logo);
}

// ============================================================
// DETEKSI WARNA LOGO
// Logo monokrom gelap (hitam) perlu di-invert saat dark mode,
// logo monokrom terang perlu di-invert saat light mode.
// Logo berwarna TIDAK di-invert agar warnanya tidak rusak.
// ============================================================
let _logoAnalyzeToken = 0;

function analisisWarnaLogo(logoUrl) {
  const gambar = ["brand-logo-sidebar", "brand-logo-login"]
    .map((id) => document.getElementById(id))
    .filter(Boolean);

  const terapkanKelas = (kelas) => {
    document.documentElement.classList.remove("logo-gelap", "logo-terang");
    if (kelas) document.documentElement.classList.add(kelas);
  };

  if (!logoUrl) {
    terapkanKelas("");
    return;
  }

  const token = ++_logoAnalyzeToken;

  function hitungDariGambar(imgEl) {
    try {
      const ukuran = 48;
      const canvas = document.createElement("canvas");
      canvas.width = ukuran;
      canvas.height = ukuran;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return null;

      ctx.drawImage(imgEl, 0, 0, ukuran, ukuran);
      const { data } = ctx.getImageData(0, 0, ukuran, ukuran);

      let totalPiksel = 0;
      let totalTerang = 0;
      let totalSangatGelap = 0;

      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const a = data[i + 3];
        if (a < 40) continue; // abaikan piksel transparan

        totalPiksel++;
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        if (lum > 180) totalTerang++;
        if (lum < 45) totalSangatGelap++;
      }

      if (totalPiksel === 0) return null;

      const rasioTerang = totalTerang / totalPiksel;
      const rasioGelap = totalSangatGelap / totalPiksel;

      // Dominasi gelap: mayoritas piksel hitam pekat sehingga tak terlihat
      // di dark mode. Inversi akan menjadikannya putih (aksen warna tetap
      // terjaga berkat hue-rotate 180deg).
      if (rasioGelap > 0.45) return "gelap";
      if (rasioTerang > 0.55) return "terang";
      return "netral";
    } catch (_) {
      return null;
    }
  }

  const selesai = (hasil) => {
    if (token !== _logoAnalyzeToken) return;
    if (!hasil) return terapkanKelas("");
    if (hasil === "gelap") terapkanKelas("logo-gelap");
    else if (hasil === "terang") terapkanKelas("logo-terang");
    else terapkanKelas("");
  };

  let sudahDicoba = false;
  for (const img of gambar) {
    if (img.complete && img.naturalWidth > 0) {
      const hasil = hitungDariGambar(img);
      if (hasil) {
        sudahDicoba = true;
        return selesai(hasil);
      }
    }
  }

  if (!sudahDicoba && gambar.length > 0) {
    gambar[0].addEventListener(
      "load",
      () => selesai(hitungDariGambar(gambar[0])),
      { once: true }
    );
  }
}

// ================= KODE ISP UNTUK BRANDING LOGIN =================
// ISP dikenali dari ?isp=KODE atau pilihan terakhir yang disimpan di browser.
function kodeIspTerpilih() {
  try {
    return (
      new URLSearchParams(window.location.search).get("isp") ||
      localStorage.getItem("pandawa_isp_kode") ||
      ""
    )
      .trim()
      .toUpperCase();
  } catch (_) {
    return "";
  }
}

function updateLabelKodeIsp() {
  const kode = kodeIspTerpilih();
  const label = document.getElementById("label-kode-isp");
  if (label) label.textContent = kode ? `ISP: ${kode} • ganti` : "Masuk sebagai ISP lain";
}

function toggleKodeIsp() {
  const box = document.getElementById("box-kode-isp");
  if (!box) return;
  box.classList.toggle("d-none");
  if (!box.classList.contains("d-none")) {
    const input = document.getElementById("input-kode-isp");
    if (input) {
      input.value = kodeIspTerpilih();
      input.focus();
    }
  }
}

function terapkanKodeIspDariInput() {
  const kode = document.getElementById("input-kode-isp")?.value || "";
  terapkanKodeIsp(kode);
}

async function terapkanKodeIsp(kode) {
  const k = String(kode || "").trim().toUpperCase();
  if (!k) return showToast("Kode ISP wajib diisi.", "warning");

  try {
    const res = await fetch(`/api/settings/branding?kode_isp=${encodeURIComponent(k)}`);
    const data = await res.json();
    if (!res.ok) return showToast(data.error || "Kode ISP tidak ditemukan.", "error");

    localStorage.setItem("pandawa_isp_kode", k);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("isp", k);
      history.replaceState({}, "", url);
    } catch (_) {}

    terapkanBranding(data.data);
    updateLabelKodeIsp();
    document.getElementById("box-kode-isp")?.classList.add("d-none");
    showToast(`Branding ${data.data.nama_isp || k} diterapkan.`);
  } catch (err) {
    showToast(err.message, "error");
  }
}

window.toggleKodeIsp = toggleKodeIsp;
window.terapkanKodeIspDariInput = terapkanKodeIspDariInput;

async function muatBrandingAwal() {
  try {
    const kode = kodeIspTerpilih();
    const res = await fetch(`/api/settings/branding${kode ? `?kode_isp=${encodeURIComponent(kode)}` : ""}`);
    const data = await res.json();
    if (data && data.ok) terapkanBranding(data.data);
  } catch (_) {
    /* biarkan default */
  }
  updateLabelKodeIsp();
}

// Helper teks brand untuk dokumen cetak & pesan WA
function brandInfo() {
  const b = window.APP_BRANDING || {};
  const namaIsp = b.nama_isp || "Pandawa Network Solution";
  return {
    namaIsp,
    namaSingkat: b.nama_singkat || namaIsp.split(/\s+/)[0].toUpperCase(),
    alamat: b.alamat || "",
    noWa: b.no_wa_cs || "",
    kodeIsp: b.kode_isp || namaIsp.replace(/[^A-Za-z0-9]/g, "").toUpperCase(),
    rekeningBank: b.rekening_bank || "",
    rekeningNomor: b.rekening_nomor || "",
    rekeningNama: b.rekening_nama || "",
    qrisUrl: b.qris_url || "",
    graceHari: Number.isFinite(Number(b.grace_hari)) ? Number(b.grace_hari) : 1,
  };
}
window.brandInfo = brandInfo;

document.addEventListener("DOMContentLoaded", () => {
  const modalEl = document.getElementById("universalModal");
  universalModal = new bootstrap.Modal(modalEl);

  modalEl.addEventListener("hidden.bs.modal", () => {
    setModalSize("default");
    if (universalModal && universalModal._config) {
      universalModal._config.backdrop = true;
      universalModal._config.keyboard = true;
    }
    // Jangan biarkan modal wajib-ganti-password ditutup sebelum password diganti.
    if (_wajibGantiPassword) setTimeout(() => bukaModalGantiPassword(true), 150);
  });

  initTheme();
  initClockAndGreeting();
  initNavigation();
  muatBrandingAwal();

  document.getElementById("login-form").addEventListener("submit", handleLogin);
  document.getElementById("btn-logout").addEventListener("click", logout);

  const btnPass = document.getElementById("btn-ganti-password");
  if (btnPass) btnPass.addEventListener("click", bukaModalGantiPassword);

  const btnNotif = document.getElementById("btn-notifikasi");
  if (btnNotif) btnNotif.addEventListener("click", muatNotifikasi);

  // Coba pulihkan sesi dari cookie httpOnly. Jika belum login, server
// mengembalikan 401 dan kita tetap di halaman login tanpa pesan error.
  bootApp(true);
});

function initTheme() {
  const saved = localStorage.getItem("pandawa_theme") || "light";
  document.documentElement.setAttribute("data-theme", saved);
  updateThemeIcon(saved);

  document.getElementById("btn-theme-toggle").addEventListener("click", () => {
    const cur = document.documentElement.getAttribute("data-theme");
    const next = cur === "dark" ? "light" : "dark";

    // Aktifkan transisi warna sesaat agar perpindahan tema halus tanpa kedipan
    const root = document.documentElement;
    root.classList.add("theme-transition");
    root.setAttribute("data-theme", next);
    localStorage.setItem("pandawa_theme", next);
    updateThemeIcon(next);

    // Lepas kelas transisi setelah animasi selesai
    if (root._themeTransitionTimer) clearTimeout(root._themeTransitionTimer);
    root._themeTransitionTimer = setTimeout(() => {
      root.classList.remove("theme-transition");
      root._themeTransitionTimer = null;
    }, 360);
  });

  const btnFs = document.getElementById("btn-fullscreen");
  if (btnFs) {
    btnFs.addEventListener("click", () => {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen().catch(() => {});
      } else {
        document.exitFullscreen().catch(() => {});
      }
    });
  }
}

function updateThemeIcon(theme) {
  const icon = document.getElementById("theme-icon");
  if (icon) icon.className = theme === "dark" ? "bi bi-moon-stars-fill text-info" : "bi bi-sun-fill text-warning";
}

function initClockAndGreeting() {
  const tick = () => {
    const now = new Date();
    const jam = now.getHours();
    const sapaan = jam < 11 ? "Selamat Pagi" : jam < 15 ? "Selamat Siang" : jam < 18 ? "Selamat Sore" : "Selamat Malam";
    const nama = currentUser?.nama || "Amrullah";
    const greetEl = document.getElementById("hero-greeting");
    if (greetEl) greetEl.textContent = `${sapaan}, ${nama}! 👋`;

    const dateStr = now.toLocaleDateString("id-ID", { weekday: "long", day: "2-digit", month: "long", year: "numeric" });
    const dateEl = document.getElementById("hero-date");
    if (dateEl) dateEl.textContent = dateStr;

    const timeStr = now.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" }).replace(/\./g, ":");
    const clockEl = document.getElementById("live-clock");
    if (clockEl) clockEl.textContent = `${timeStr} WIB`;
  };
  tick();
  setInterval(tick, 1000);
}

function closeMobileSidebar() {
  const sidebar = document.getElementById("sidebar");
  const backdrop = document.getElementById("sidebar-backdrop");
  if (sidebar) sidebar.classList.remove("mobile-open");
  if (backdrop) backdrop.classList.remove("show");
}

function initNavigation() {
  const sidebar = document.getElementById("sidebar");
  const backdrop = document.getElementById("sidebar-backdrop");

  const toggleSidebarState = () => {
    if (window.innerWidth < 992) {
      const willOpen = !sidebar.classList.contains("mobile-open");
      sidebar.classList.toggle("mobile-open", willOpen);
      if (backdrop) backdrop.classList.toggle("show", willOpen);
    } else {
      sidebar.classList.toggle("collapsed");
    }
  };

  document.getElementById("btn-toggle-sidebar").addEventListener("click", toggleSidebarState);
  document.getElementById("btn-close-sidebar").addEventListener("click", closeMobileSidebar);
  if (backdrop) backdrop.addEventListener("click", closeMobileSidebar);

  // Semua grup tertutup secara default; grup halaman aktif dibuka oleh navigateTo().
  const tutupSemuaGrup = (kecuali = null) => {
    document.querySelectorAll(".nav-group").forEach((g) => {
      if (g !== kecuali) g.classList.add("is-collapsed");
    });
  };
  tutupSemuaGrup();

  document.querySelectorAll(".nav-group-toggle").forEach((toggle) => {
    const bukaTutup = (e) => {
      if (e) e.stopPropagation();
      const group = toggle.closest(".nav-group");
      if (!group) return;
      const akanDibuka = group.classList.contains("is-collapsed");
      tutupSemuaGrup();
      group.classList.toggle("is-collapsed", !akanDibuka);
    };

    toggle.addEventListener("click", bukaTutup);
    toggle.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        bukaTutup(e);
      }
    });
  });

  sidebar.addEventListener("click", (e) => {
    if (e.target.closest("a, button, input, select, .nav-group-toggle, .sidebar-user-box")) return;
    toggleSidebarState();
  });

  document.querySelectorAll(".nav-link-item").forEach((link) => {
    link.addEventListener("click", (e) => {
      e.preventDefault();
      navigateTo(link.dataset.page);
      closeMobileSidebar();
    });
  });
}

// ================= DYNAMIC HTML LOADER & ROUTING =================
async function loadPageTemplate(page) {
  const container = document.getElementById("page-container");
  if (!container) return;

  if (!pageHtmlCache[page]) {
    container.innerHTML = `
      <div class="surface-card text-center py-5">
        <div class="spinner-border text-primary mb-2" role="status"></div>
        <div class="text-muted-custom small fw-600">Memuat halaman ${page}...</div>
      </div>`;
    const res = await fetch(`/pages/${page}.html`);
    if (!res.ok) throw new Error(`File /pages/${page}.html tidak ditemukan (HTTP ${res.status})`);
    pageHtmlCache[page] = await res.text();
  }

  container.innerHTML = pageHtmlCache[page];
}

async function navigateTo(page) {
  if (!canAccessPage(page)) {
    showToast("Anda tidak memiliki hak akses untuk membuka menu tersebut.", "warning");
    return;
  }

  document.querySelectorAll(".nav-link-item").forEach((el) => {
    const isActive = el.dataset.page === page;
    el.classList.toggle("active", isActive);
    if (isActive) {
      // Accordion: hanya grup halaman aktif yang terbuka.
      document.querySelectorAll(".nav-group").forEach((g) => g.classList.add("is-collapsed"));
      const parentGroup = el.closest(".nav-group");
      if (parentGroup) parentGroup.classList.remove("is-collapsed");
    }
  });

  const titles = {
    dashboard: "Dashboard & NOC",
    routers: "NAS Router MikroTik",
    olt: "Manajemen Multi-OLT & Optik",
    paket: "Paket Layanan",
    tiket: "Tiket PSB & Gangguan",
    psb: "Pemasangan Baru (PSB)",
    hotspot: "Hotspot & Voucher",
    pelanggan: "Database Pelanggan",
    infrastruktur: "Infrastruktur ODP",
    mapping: "Mapping Topologi & Jalur",
    billing: "Billing & Isolir",
    broadcast: "Broadcasting & WA Gateway",
    keuangan: "Keuangan & Cashflow",
    users: "Akses Pengguna",
    settings: "Pengaturan Aplikasi",
  };
  document.getElementById("topbar-title").textContent = titles[page] || "Pandawa Network";

  try {
    await loadPageTemplate(page);

    if (page === "dashboard" && typeof initDashboardPage === "function") await initDashboardPage();
    if (page === "routers" && typeof loadRouters === "function") await loadRouters();
    if (page === "routers" && typeof muatMonitoring === "function") await muatMonitoring();
    if (page === "olt" && typeof initOltPage === "function") await initOltPage();
    if (page === "paket" && typeof loadPaket === "function") await loadPaket();
    if (page === "hotspot" && typeof initHotspotPage === "function") await initHotspotPage();
    if (page === "psb" && typeof loadPsb === "function") await loadPsb();
    if (page === "tiket" && typeof initTiketPage === "function") await initTiketPage();
    if (page === "pelanggan" && typeof loadPelanggan === "function") await loadPelanggan();
    if (page === "infrastruktur" && typeof loadInfrastruktur === "function") await loadInfrastruktur();
    if (page === "mapping" && typeof loadMapping === "function") await loadMapping();
    if (page === "billing" && typeof initBillingPage === "function") await initBillingPage();
    if (page === "broadcast" && typeof initBroadcastPage === "function") await initBroadcastPage();
    if (page === "keuangan" && typeof loadKeuangan === "function") await loadKeuangan();
    if (page === "users" && typeof loadUsers === "function") await loadUsers();
    if (page === "settings" && typeof initSettingsPage === "function") await initSettingsPage();
  } catch (err) {
    showToast(err.message, "error");
  }
}

// ================= AUTH =================
async function handleLogin(e) {
  e.preventDefault();
  const username = document.getElementById("login-username").value.trim();
  const password = document.getElementById("login-password").value;
  const kode_isp = kodeIspTerpilih();
  try {
    const res = await apiFetch("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password, kode_isp }),
    });
    authToken = ""; // Token tidak disimpan di browser; sesi memakai cookie httpOnly
    currentUser = res.user;
    bootApp();
  } catch (err) {
    if (/kode isp/i.test(String(err.message || ""))) {
      const box = document.getElementById("box-kode-isp");
      if (box) box.classList.remove("d-none");
      const input = document.getElementById("input-kode-isp");
      if (input) {
        input.value = kodeIspTerpilih();
        input.focus();
      }
    }
    showToast(err.message, "error");
  }
}

function logout() {
  // Hapus cookie sesi di server agar token tidak bisa dipakai ulang
  fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" }).catch(() => {});
  authToken = "";
  currentUser = null;
  localStorage.removeItem("pandawa_token"); // bersihkan sisa versi lama
  closeMobileSidebar();
  document.getElementById("app-view").classList.add("d-none");
  document.getElementById("login-view").classList.remove("d-none");
}

// ================= PUSAT NOTIFIKASI =================
let _notifTimer = null;

async function muatNotifikasi() {
  const list = document.getElementById("notif-list");
  const badge = document.getElementById("notif-badge");
  if (!list) return;

  try {
    const res = await apiFetch("/api/notifikasi/ringkasan", { silent401: true });
    const data = Array.isArray(res.data) ? res.data : [];

    if (badge) {
      if (data.length > 0) {
        badge.textContent = data.length > 99 ? "99+" : String(data.length);
        badge.classList.remove("d-none");
        badge.classList.toggle("bg-danger", res.mendesak > 0);
        badge.classList.toggle("bg-secondary", !(res.mendesak > 0));
      } else {
        badge.classList.add("d-none");
      }
    }

    if (data.length === 0) {
      list.innerHTML = `<div class="px-3 py-4 text-center small text-muted-custom">
        <i class="bi bi-check2-circle fs-4 d-block mb-2 text-emerald"></i>
        Tidak ada notifikasi. Semua berjalan normal.
      </div>`;
      return;
    }

    const warnaTingkat = {
      tinggi: "border-danger-subtle",
      sedang: "border-warning-subtle",
      info: "border-secondary-subtle",
    };
    const ikonTingkat = {
      tinggi: "text-danger",
      sedang: "text-warning",
      info: "text-primary",
    };

    list.innerHTML = data
      .map(
        (n) => `
        <button type="button" class="notif-item w-100 text-start border-0 bg-transparent px-3 py-2 border-bottom ${warnaTingkat[n.tingkat] || ""}"
          onclick="bukaNotifikasi('${String(n.tautan || "").replace(/'/g, "")}')">
          <div class="d-flex align-items-start gap-2">
            <i class="bi ${String(n.ikon || "bi-info-circle").replace(/[^a-z0-9-]/gi, "")} ${ikonTingkat[n.tingkat] || "text-primary"} mt-1"></i>
            <div class="overflow-hidden">
              <div class="small fw-700 text-truncate">${escapeHtmlNotif(n.judul)}</div>
              <div class="small text-muted-custom" style="white-space: normal;">${escapeHtmlNotif(n.detail)}</div>
            </div>
          </div>
        </button>`
      )
      .join("");
  } catch (err) {
    if (list) list.innerHTML = `<div class="px-3 py-3 small text-rose">Gagal memuat: ${escapeHtmlNotif(err.message)}</div>`;
  }
}

function escapeHtmlNotif(v) {
  return String(v === null || v === undefined ? "" : v).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[c]));
}

function bukaNotifikasi(halaman) {
  if (!halaman) return;
  const dropdown = document.getElementById("notif-menu");
  if (dropdown) {
    const inst = window.bootstrap?.Dropdown?.getInstance(dropdown);
    if (inst) inst.hide();
  }
  if (typeof navigateTo === "function") navigateTo(halaman);
}

// Perbarui notifikasi berkala (ringan, hanya membaca data lokal server)
function mulaiPollingNotifikasi() {
  if (_notifTimer) clearInterval(_notifTimer);
  _notifTimer = setInterval(() => {
    if (document.getElementById("app-view")?.classList.contains("d-none")) return;
    muatNotifikasi();
  }, 5 * 60 * 1000);
}
function bukaModalGantiPassword(force = false) {
  const isi = `
    <form id="form-ganti-password" onsubmit="event.preventDefault(); simpanPasswordBaru();">
      <div class="mb-3">
        <label class="form-label small fw-600">Password Lama <span class="text-danger">*</span></label>
        <div class="input-group">
          <input type="password" id="pass-lama" class="form-control" autocomplete="current-password" required>
          <button class="btn btn-subtle" type="button" onclick="toggleTampilPassword('pass-lama', this)">
            <i class="bi bi-eye"></i>
          </button>
        </div>
      </div>
      <div class="mb-3">
        <label class="form-label small fw-600">Password Baru <span class="text-danger">*</span></label>
        <div class="input-group">
          <input type="password" id="pass-baru" class="form-control" autocomplete="new-password"
            placeholder="Minimal 8 karakter, kombinasi huruf dan angka" required>
          <button class="btn btn-subtle" type="button" onclick="toggleTampilPassword('pass-baru', this)">
            <i class="bi bi-eye"></i>
          </button>
        </div>
      </div>
      <div class="mb-3">
        <label class="form-label small fw-600">Ulangi Password Baru <span class="text-danger">*</span></label>
        <div class="input-group">
          <input type="password" id="pass-ulang" class="form-control" autocomplete="new-password" required>
          <button class="btn btn-subtle" type="button" onclick="toggleTampilPassword('pass-ulang', this)">
            <i class="bi bi-eye"></i>
          </button>
        </div>
      </div>
      <div class="alert alert-warning small">
        <i class="bi bi-info-circle me-1"></i>
        ${force
          ? "Anda memakai password sementara dari operator. Ganti password terlebih dahulu, lalu login ulang."
          : "Setelah password diubah, gunakan password baru pada login berikutnya."}
      </div>
      <div class="d-flex justify-content-end gap-2 pt-2 border-top">
        ${force ? "" : '<button type="button" class="btn btn-subtle" data-bs-dismiss="modal">Batal</button>'}
        <button type="submit" class="btn btn-primary-solid">
          <i class="bi bi-check2-circle me-1"></i>Simpan Password
        </button>
      </div>
    </form>`;

  const titleEl = document.getElementById("universalModalTitle");
  const bodyEl = document.getElementById("universalModalBody");
  if (!titleEl || !bodyEl || typeof universalModal === "undefined" || !universalModal) {
    return showToast("Form ganti password tidak tersedia.", "error");
  }
  if (force) {
    universalModal._config = { ...(universalModal._config || {}), backdrop: "static", keyboard: false };
  }
  titleEl.textContent = force ? "Ganti Password Wajib" : "Ganti Password";
  bodyEl.innerHTML = isi;
  universalModal.show();
}

function toggleTampilPassword(id, btn) {
  const el = document.getElementById(id);
  if (!el) return;
  const tampil = el.type === "password";
  el.type = tampil ? "text" : "password";
  const ikon = btn?.querySelector("i");
  if (ikon) ikon.className = tampil ? "bi bi-eye-slash" : "bi bi-eye";
}

async function simpanPasswordBaru() {
  const lama = document.getElementById("pass-lama")?.value || "";
  const baru = document.getElementById("pass-baru")?.value || "";
  const ulang = document.getElementById("pass-ulang")?.value || "";

  if (!lama || !baru || !ulang) return showToast("Semua kolom wajib diisi.", "warning");
  if (baru.length < 8) return showToast("Password baru minimal 8 karakter.", "warning");
  if (!/[A-Za-z]/.test(baru) || !/[0-9]/.test(baru))
    return showToast("Password baru harus mengandung huruf dan angka.", "warning");
  if (baru !== ulang) return showToast("Konfirmasi password tidak sama.", "warning");
  if (baru === lama) return showToast("Password baru harus berbeda dari password lama.", "warning");

  try {
    const res = await apiFetch("/api/auth/password", {
      method: "PUT",
      body: JSON.stringify({ password_lama: lama, password_baru: baru }),
    });
    showToast(res.message || "Password berhasil diubah.");
    bootstrap.Modal.getInstance(document.getElementById("universalModal"))?.hide();

    if (_wajibGantiPassword) {
      _wajibGantiPassword = false;
      // Token lama masih membawa penanda "wajib ganti", jadi paksa login ulang.
      setTimeout(logout, 700);
    }
  } catch (err) {
    showToast(err.message || "Gagal mengubah password.", "error");
  }
}

async function bootApp(diamSaja = false) {
  try {
    const me = await apiFetch("/api/auth/me", { silent401: true });
    currentUser = me.user || me;
    if (me.branding) terapkanBranding(me.branding);
    const namaUser = (currentUser.nama || currentUser.username || "AMRULLAH").toUpperCase();
    const roleUser = currentUser.role || "Super Admin";

    const nameEl = document.getElementById("user-display-name");
    const roleEl = document.getElementById("user-display-role");
    if (nameEl) nameEl.textContent = namaUser;
    if (roleEl) roleEl.textContent = `Role: ${roleUser}`;

    const btnOperator = document.getElementById("btn-konsol-operator");
    if (btnOperator) btnOperator.classList.toggle("d-none", !currentUser.is_operator);

    applyMenuPermissions();

    document.getElementById("login-view").classList.add("d-none");
    document.getElementById("app-view").classList.remove("d-none");

    // Password awal buatan operator wajib diganti sebelum memakai aplikasi.
    if (currentUser.must_change_password) {
      _wajibGantiPassword = true;
      bukaModalGantiPassword(true);
      return;
    }

    _wajibGantiPassword = false;
    navigateTo(getFirstAllowedPage());
    muatNotifikasi();
    mulaiPollingNotifikasi();
  } catch (err) {
    // Jika pemulihan sesi otomatis gagal, cukup tampilkan halaman login
    // tanpa menampilkan toast error yang mengganggu.
    if (diamSaja) {
      currentUser = null;
      document.getElementById("app-view").classList.add("d-none");
      document.getElementById("login-view").classList.remove("d-none");
      return;
    }
    logout();
    showToast(err.message || "Sesi berakhir, silakan login ulang.", "error");
  }
}
// ============================================================
// GLOBAL AUTO CAPITALIZED CASE (TIDAK MENGUBAH PASSWORD/SECRET)
// ============================================================
(function initGlobalAutoCapitalize() {
  // Daftar kata kunci ID/Name kolom yang TIDAK boleh diubah huruf besarnya
  const EXCLUDE_KEYWORDS = [
    "pass",
    "pwd",
    "secret",
    "user",
    "pppoe",
    "login",
    "email",
    "url",
    "link",
    "http",
    "koordinat",
    "lat",
    "lng",
    "search",
    "cari",
    "filter",
    "kode",
    "token",
    "ip",
    "mac",
    "sn",
    "serial",
    "opm"
    
  ];

  function isExcludedField(el) {
    if (!el) return true;
    const tag = el.tagName.toLowerCase();
    if (tag !== "input" && tag !== "textarea") return true;

    // Hanya berlaku untuk input text & textarea
    if (tag === "input") {
      const type = (el.type || "text").toLowerCase();
      if (type !== "text") return true;
    }

    // Abaikan jika readonly, disabled, atau punya atribut data-no-cap
    if (el.readOnly || el.disabled || el.hasAttribute("data-no-cap")) return true;

    // Cek ID, Name, dan Placeholder apakah termasuk kolom teknis/rahasia
    const idName = `${el.id || ""} ${el.name || ""} ${el.className || ""}`.toLowerCase();
    return EXCLUDE_KEYWORDS.some((kw) => idName.includes(kw));
  }

  function toCapitalizedCase(str) {
    // Mengubah huruf pertama setiap kata menjadi kapital, mempertahankan spasi & tanda baca
    return String(str).replace(/(^|[\s\-/(.])([a-z])/g, (match, sep, char) => {
      return sep + char.toUpperCase();
    });
  }

  // Jalankan saat mengetik (real-time) dengan menjaga posisi kursor tetap rapi
  document.addEventListener("input", function (e) {
    const el = e.target;
    if (isExcludedField(el)) return;

    const start = el.selectionStart;
    const end = el.selectionEnd;
    const oldVal = el.value;
    const newVal = toCapitalizedCase(oldVal);

    if (oldVal !== newVal) {
      el.value = newVal;
      // Kembalikan posisi kursor agar tidak melompat ke ujung kanan saat mengedit di tengah kata
      if (typeof start === "number" && typeof end === "number") {
        el.setSelectionRange(start, end);
      }
    }
  });

  // Pastikan juga rapi saat kolom ditinggalkan (blur) & rapikan spasi ganda
  document.addEventListener("change", function (e) {
    const el = e.target;
    if (isExcludedField(el)) return;

    const cleaned = toCapitalizedCase(el.value.replace(/\s{2,}/g, " ").trim());
    if (el.value !== cleaned) {
      el.value = cleaned;
    }
  });
})();

window.navigateTo = navigateTo;
window.closeInlineForm = closeInlineForm;
window.canAccessPage = canAccessPage;