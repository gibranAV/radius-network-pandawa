// File: public/js/operator.js
// Mesin ringan untuk Konsol Operator: menyediakan helper yang biasa dipakai
// halaman Kelola ISP (apiFetch, showToast, setModalSize, closeInlineForm,
// universalModal) tanpa memuat seluruh shell aplikasi billing.

let operatorUser = null;
let universalModal = null;

async function apiFetch(url, options = {}) {
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };
  const res = await fetch(url, { ...options, headers, credentials: "same-origin" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || data.message || `Permintaan gagal (${res.status}).`);
  }
  return data;
}

function showToast(msg, type = "success") {
  const container = document.getElementById("toast-container");
  if (!container) return;
  const bg = type === "error" ? "bg-danger" : type === "warning" ? "bg-warning text-dark" : "bg-success";
  const el = document.createElement("div");
  el.className = `toast align-items-center text-white ${bg} border-0 show mb-2 shadow`;
  el.innerHTML = `
    <div class="d-flex">
      <div class="toast-body fw-600">${String(msg ?? "")}</div>
      <button type="button" class="btn-close btn-close-white me-2 m-auto" onclick="this.closest('.toast').remove()"></button>
    </div>`;
  container.appendChild(el);
  setTimeout(() => el.remove(), 4500);
}

function setModalSize(size = "default") {
  const dlg = document.getElementById("universalModalDialog");
  if (!dlg) return;
  dlg.className = "modal-dialog modal-dialog-centered modal-dialog-scrollable";
  if (size === "xl") dlg.classList.add("modal-xl", "modal-fullscreen-sm-down");
  else if (size === "lg") dlg.classList.add("modal-lg", "modal-fullscreen-sm-down");
}

function closeInlineForm(containerId) {
  const el = document.getElementById(containerId);
  if (el) el.innerHTML = "";
}

function initTemaOperator() {
  const simpan = (tema) => {
    document.documentElement.setAttribute("data-theme", tema);
    localStorage.setItem("pandawa_theme", tema);
    const icon = document.getElementById("operator-theme-icon");
    if (icon) icon.className = tema === "dark" ? "bi bi-moon-stars-fill" : "bi bi-sun-fill";
  };

  const awal = localStorage.getItem("pandawa_theme") || "light";
  document.documentElement.setAttribute("data-theme", awal);
  const icon = document.getElementById("operator-theme-icon");
  if (icon) icon.className = awal === "dark" ? "bi bi-moon-stars-fill" : "bi bi-sun-fill";

  document.getElementById("operator-theme-toggle")?.addEventListener("click", () => {
    const sekarang = document.documentElement.getAttribute("data-theme");
    const root = document.documentElement;
    root.classList.add("theme-transition");
    simpan(sekarang === "dark" ? "light" : "dark");
    setTimeout(() => root.classList.remove("theme-transition"), 360);
  });
}

function tampilDitolak(pesan) {
  document.getElementById("operator-loading")?.classList.add("d-none");
  document.getElementById("operator-app")?.classList.add("d-none");
  const denied = document.getElementById("operator-denied");
  if (denied) denied.classList.remove("d-none");
  const msg = document.getElementById("operator-denied-msg");
  if (msg && pesan) msg.textContent = pesan;
}

async function bootOperator() {
  initTemaOperator();
  universalModal = new bootstrap.Modal(document.getElementById("universalModal"));

  document.getElementById("operator-logout")?.addEventListener("click", async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" });
    } catch (_) {}
    window.location.href = "/";
  });

  let me;
  try {
    me = await apiFetch("/api/auth/me");
  } catch (_) {
    // Belum login: kembali ke halaman login utama (cookie sesi dipakai bersama).
    window.location.href = "/";
    return;
  }

  const u = me.user || me;
  if (!u.is_operator) {
    tampilDitolak("Akun Anda bukan Operator Platform. Hubungi pemilik aplikasi jika ini keliru.");
    return;
  }
  operatorUser = u;

  const userEl = document.getElementById("operator-user");
  if (userEl) userEl.textContent = `${u.nama || u.username} • Operator`;

  try {
    const res = await fetch("/pages/kelola-isp.html");
    if (!res.ok) throw new Error(`Halaman tidak ditemukan (HTTP ${res.status})`);
    document.getElementById("operator-content").innerHTML = await res.text();

    document.getElementById("operator-loading")?.classList.add("d-none");
    document.getElementById("operator-app")?.classList.remove("d-none");

    if (typeof initKelolaIspPage === "function") await initKelolaIspPage();
  } catch (err) {
    tampilDitolak(`Gagal memuat konsol: ${err.message}`);
  }
}

document.addEventListener("DOMContentLoaded", bootOperator);
