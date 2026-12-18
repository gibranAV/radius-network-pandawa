// File: public/js/portal.js
// Portal mandiri pelanggan: login, tagihan, riwayat, lapor gangguan.

const $p = (id) => document.getElementById(id);

function escPortal(v) {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function rupiahPortal(n) {
  return "Rp " + Number(n || 0).toLocaleString("id-ID");
}

function tglPortal(val, withTime = false) {
  if (!val) return "-";
  const d = new Date(val);
  if (isNaN(d.getTime())) return "-";
  return d.toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
  });
}

function toastPortal(msg, type = "success") {
  const box = $p("portal-toast-container");
  if (!box) return;
  const bg = type === "error" ? "bg-danger" : type === "warning" ? "bg-warning text-dark" : "bg-success";
  const el = document.createElement("div");
  el.className = `toast align-items-center text-white ${bg} border-0 show mb-2 shadow`;
  el.innerHTML = `
    <div class="d-flex">
      <div class="toast-body fw-600">${escPortal(msg)}</div>
      <button type="button" class="btn-close btn-close-white me-2 m-auto" onclick="this.closest('.toast').remove()"></button>
    </div>`;
  box.appendChild(el);
  setTimeout(() => el.remove(), 4500);
}

async function apiPortal(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    credentials: "same-origin",
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    tampilLoginPortal();
    throw new Error(data.error || "Sesi berakhir. Silakan login kembali.");
  }
  if (!res.ok) throw new Error(data.error || "Permintaan gagal.");
  return data;
}

// ================= TEMA =================
function initPortalTheme() {
  const saved = localStorage.getItem("pandawa_theme") || "light";
  document.documentElement.setAttribute("data-theme", saved);
  updatePortalThemeIcon(saved);
  $p("portal-theme-toggle")?.addEventListener("click", () => {
    const cur = document.documentElement.getAttribute("data-theme");
    const next = cur === "dark" ? "light" : "dark";
    const root = document.documentElement;
    root.classList.add("theme-transition");
    root.setAttribute("data-theme", next);
    localStorage.setItem("pandawa_theme", next);
    updatePortalThemeIcon(next);
    setTimeout(() => root.classList.remove("theme-transition"), 360);
  });
}

function updatePortalThemeIcon(theme) {
  const icon = $p("portal-theme-icon");
  if (icon) icon.className = theme === "dark" ? "bi bi-moon-stars-fill" : "bi bi-sun-fill";
}

// ================= TAMPILAN =================
function tampilLoginPortal() {
  $p("portal-app-view")?.classList.add("d-none");
  $p("portal-login-view")?.classList.remove("d-none");
  document.body.classList.remove("portal-logged-in");
}

function tampilAppPortal() {
  $p("portal-login-view")?.classList.add("d-none");
  $p("portal-app-view")?.classList.remove("d-none");
  document.body.classList.add("portal-logged-in");
}

async function muatBrandingPublikPortal() {
  try {
    const kode = (
      new URLSearchParams(window.location.search).get("isp") ||
      localStorage.getItem("pandawa_isp_kode") ||
      ""
    )
      .trim()
      .toUpperCase();
    const res = await fetch(`/api/settings/branding${kode ? `?kode_isp=${encodeURIComponent(kode)}` : ""}`);
    const data = await res.json();
    const b = data && data.data;
    if (!b) return;
    if ($p("portal-login-nama")) $p("portal-login-nama").textContent = b.nama_isp || "Portal Pelanggan";
    document.title = `Portal Pelanggan — ${b.nama_isp || ""}`.trim();
  } catch (_) {}
}

function terapkanBrandingPortal(branding, tenant) {
  const nama = branding?.nama_isp || tenant?.nama_isp || "Portal Pelanggan";
  if ($p("portal-tenant-nama")) $p("portal-tenant-nama").textContent = nama;
  if ($p("portal-login-nama")) $p("portal-login-nama").textContent = nama;
  document.title = `Portal Pelanggan — ${nama}`;
}

function sapaanWaktu() {
  const jam = new Date().getHours();
  const s = jam < 11 ? "Selamat pagi" : jam < 15 ? "Selamat siang" : jam < 18 ? "Selamat sore" : "Selamat malam";
  return `${s}, ${new Date().toLocaleDateString("id-ID", { weekday: "long", day: "2-digit", month: "long" })}`;
}

function renderPortal(me) {
  tampilAppPortal();
  terapkanBrandingPortal(me.branding, me.tenant);

  const pl = me.pelanggan || {};
  const akun = me.akun || {};

  $p("portal-greeting-time").textContent = sapaanWaktu();
  $p("portal-nama").textContent = pl.nama || "-";

  const stEl = $p("portal-status-badge");
  if (stEl) {
    const st = String(pl.status || "Aktif");
    stEl.innerHTML = `<i class="bi bi-broadcast me-1"></i>Layanan: ${escPortal(st)}`;
  }
  const pkEl = $p("portal-paket-badge");
  if (pkEl) pkEl.innerHTML = `<i class="bi bi-speedometer2 me-1"></i>${escPortal(pl.paket || "-")}`;

  $p("portal-kode").textContent = pl.kode || "-";
  $p("portal-pppoe").textContent = pl.pppoe_user || "-";
  $p("portal-paket").textContent = pl.paket || "-";
  $p("portal-hp").textContent = pl.no_hp || "-";
  $p("portal-alamat").textContent = pl.alamat || "-";

  const infoBayar = $p("portal-bayar-info");
  if (infoBayar) {
    const wa = String(me.tenant?.no_wa_cs || "").trim();
    infoBayar.innerHTML = wa
      ? `<i class="bi bi-whatsapp me-1"></i>Pembayaran &amp; konfirmasi: hubungi ISP <strong>${escPortal(wa)}</strong>`
      : "Pembayaran dilakukan melalui ISP Anda.";
  }

  if (akun.must_change_password) {
    bukaPasswordBox(true);
    return;
  }

  tutupPasswordBox();
  muatTagihanPortal();
  muatTiketPortal();
}

// ================= LOGIN =================
async function handleLoginPortal(e) {
  e.preventDefault();
  const btn = $p("portal-btn-login");
  const username = $p("portal-username").value.trim();
  const password = $p("portal-password").value;

  if (btn) btn.disabled = true;
  try {
    await apiPortal("/api/portal/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    });
    $p("portal-password").value = "";
    const me = await apiPortal("/api/portal/me");
    renderPortal(me);
  } catch (err) {
    toastPortal(err.message, "error");
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function logoutPortal() {
  try {
    await fetch("/api/portal/logout", { method: "POST", credentials: "same-origin" });
  } catch (_) {}
  tampilLoginPortal();
}

async function cobaPulihkanSesiPortal() {
  try {
    const me = await apiPortal("/api/portal/me");
    renderPortal(me);
  } catch (_) {
    tampilLoginPortal();
  }
}

// ================= GANTI PASSWORD =================
function bukaPasswordBox(wajib = false) {
  const box = $p("portal-password-box");
  const konten = $p("portal-konten");
  if (!box) return;
  box.classList.remove("d-none");
  $p("portal-password-cancel")?.classList.toggle("d-none", wajib);
  if ($p("portal-password-sub")) {
    $p("portal-password-sub").textContent = wajib
      ? "Anda memakai password sementara dari ISP. Ganti dulu sebelum melanjutkan."
      : "Isi password lama dan password baru.";
  }
  if (wajib) konten?.classList.add("d-none");
}

function tutupPasswordBox() {
  $p("portal-password-box")?.classList.add("d-none");
  $p("portal-konten")?.classList.remove("d-none");
}

async function simpanPasswordPortal(e) {
  e.preventDefault();
  const lama = $p("portal-pass-lama").value;
  const baru = $p("portal-pass-baru").value;
  const ulang = $p("portal-pass-ulang").value;

  if (!lama || !baru || !ulang) return toastPortal("Semua kolom wajib diisi.", "warning");
  if (baru !== ulang) return toastPortal("Konfirmasi password tidak sama.", "warning");
  if (baru.length < 8 || !/[A-Za-z]/.test(baru) || !/[0-9]/.test(baru)) {
    return toastPortal("Password minimal 8 karakter, kombinasi huruf dan angka.", "warning");
  }

  try {
    const res = await apiPortal("/api/portal/password", {
      method: "PUT",
      body: JSON.stringify({ password_lama: lama, password_baru: baru }),
    });
    toastPortal(res.message || "Password diubah.");
    $p("portal-password-form").reset();
    tampilLoginPortal();
  } catch (err) {
    toastPortal(err.message, "error");
  }
}

// ================= TAGIHAN & RIWAYAT =================
async function muatTagihanPortal() {
  try {
    const res = await apiPortal("/api/portal/tagihan");
    const t = res.tagihan;

    if (!t) {
      $p("portal-tagihan-nominal").textContent = rupiahPortal(0);
      $p("portal-tagihan-periode").textContent = "-";
      $p("portal-tagihan-status").innerHTML = `<span class="badge bg-subtle text-muted-custom">Belum ada tagihan</span>`;
      $p("portal-tagihan-jatuh-tempo").textContent = "";
    } else {
      const status = String(t.status_bayar || "Belum Bayar");
      const v = status.toLowerCase();
      const cls =
        v === "lunas" ? "bg-emerald-soft text-emerald" : v === "isolir" ? "bg-rose-soft text-rose" : "bg-amber-soft text-amber";
      $p("portal-tagihan-nominal").textContent = rupiahPortal(t.total_tagihan || t.nominal);
      $p("portal-tagihan-periode").textContent = t.periode || "-";
      $p("portal-tagihan-status").innerHTML = `<span class="badge ${cls}">${escPortal(status.toUpperCase())}</span>`;
      $p("portal-tagihan-jatuh-tempo").innerHTML = t.jatuh_tempo
        ? `<i class="bi bi-calendar-event me-1"></i>Jatuh tempo: <strong>${tglPortal(t.jatuh_tempo)}</strong>`
        : "";
    }

    const body = $p("portal-riwayat-body");
    const list = Array.isArray(res.riwayat) ? res.riwayat : [];
    if (body) {
      body.innerHTML =
        list
          .map(
            (r) => `<tr>
              <td data-label="Tanggal" class="small mono-num">${tglPortal(r.tgl_bayar)}</td>
              <td data-label="Invoice" class="small mono-num">${escPortal(r.no_invoice || "-")}</td>
              <td data-label="Metode" class="small">${escPortal(r.metode || "-")}</td>
              <td data-label="Nominal" class="small mono-num text-end fw-700">${rupiahPortal(r.nominal)}</td>
            </tr>`
          )
          .join("") ||
        `<tr class="empty-row"><td colspan="4" class="text-center text-muted-custom py-3">Belum ada riwayat pembayaran.</td></tr>`;
    }
  } catch (err) {
    toastPortal(err.message, "error");
  }
}

// ================= TIKET =================
function badgeTiketPortal(status) {
  const v = String(status || "").toLowerCase();
  if (v === "selesai") return "bg-emerald-soft text-emerald";
  if (v === "diproses") return "bg-amber-soft text-amber";
  return "bg-rose-soft text-rose";
}

async function muatTiketPortal() {
  const box = $p("portal-tiket-list");
  if (!box) return;
  try {
    const res = await apiPortal("/api/portal/gangguan");
    const list = Array.isArray(res.data) ? res.data : [];
    box.innerHTML =
      list
        .map(
          (t) => `<div class="portal-list-item">
            <div class="min-w-0">
              <div class="fw-700 mono-num">
                ${escPortal(t.kode_tiket)}
                <span class="badge ${badgeTiketPortal(t.status)} ms-1">${escPortal(t.status)}</span>
              </div>
              <div class="text-muted-custom text-truncate">${escPortal(t.kategori || "-")} • ${tglPortal(t.created_at)}</div>
            </div>
            <div class="text-end text-muted-custom small flex-shrink-0">
              ${escPortal(t.teknisi || "Belum ditugaskan")}
            </div>
          </div>`
        )
        .join("") || "Belum ada tiket.";
  } catch (err) {
    box.innerHTML = `<span class="text-rose">${escPortal(err.message)}</span>`;
  }
}

async function kirimGangguanPortal(e) {
  e.preventDefault();
  const kategori = $p("portal-gangguan-kategori").value;
  const keluhan = $p("portal-gangguan-keluhan").value.trim();
  if (keluhan.length < 5) return toastPortal("Jelaskan keluhan minimal 5 karakter.", "warning");

  try {
    const res = await apiPortal("/api/portal/gangguan", {
      method: "POST",
      body: JSON.stringify({ kategori, keluhan }),
    });
    toastPortal(res.message || "Laporan terkirim.");
    $p("portal-gangguan-keluhan").value = "";
    muatTiketPortal();
  } catch (err) {
    toastPortal(err.message, "error");
  }
}

// ================= INIT =================
document.addEventListener("DOMContentLoaded", () => {
  initPortalTheme();
  muatBrandingPublikPortal();
  cobaPulihkanSesiPortal();

  $p("portal-login-form")?.addEventListener("submit", handleLoginPortal);
  $p("portal-logout")?.addEventListener("click", logoutPortal);
  $p("portal-password-form")?.addEventListener("submit", simpanPasswordPortal);
  $p("portal-gangguan-form")?.addEventListener("submit", kirimGangguanPortal);
  $p("portal-btn-ganti-pass")?.addEventListener("click", () => bukaPasswordBox(false));
});
