// File: public/js/settings.js (PENGATURAN IDENTITAS ISP & BRANDING)
let _brandingCache = null;
let _logoDraft = "";

function brandingDefault() {
  return {
    nama_isp: "Pandawa Network Solution",
    nama_singkat: "PANDAWA",
    subjudul: "NETWORK NOC",
    kode_isp: "PANDAWA",
    no_wa_cs: "",
    alamat: "",
    logo_url: "",
    slogan_login: "Radius, Billing & MikroTik NOC Portal",
  };
}

function brandingAktif() {
  if (typeof window.APP_BRANDING !== "undefined" && window.APP_BRANDING) return window.APP_BRANDING;
  return _brandingCache || brandingDefault();
}

function renderPratinjauPengaturan() {
  const namaIsp = document.getElementById("set-nama-isp")?.value.trim() || "Nama ISP";
  const namaSingkat = document.getElementById("set-nama-singkat")?.value.trim() || namaIsp.split(/\s+/)[0].toUpperCase();
  const subjudul = document.getElementById("set-subjudul")?.value.trim() || "NETWORK NOC";
  const slogan = document.getElementById("set-slogan")?.value.trim() || "Radius, Billing & MikroTik NOC Portal";

  const setText = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };
  setText("set-preview-singkat", namaSingkat);
  setText("set-preview-subjudul", subjudul);
  setText("set-preview-nama", namaIsp);
  setText("set-preview-slogan", slogan);

  const punyaLogo = Boolean(_logoDraft);
  ["set-logo-preview", "set-logo-login"].forEach((id) => {
    const img = document.getElementById(id);
    if (!img) return;
    const box = img.closest(".brand-emblem");
    if (punyaLogo) {
      img.src = _logoDraft;
      img.classList.remove("d-none");
      if (box) box.classList.add("has-logo");
    } else {
      img.removeAttribute("src");
      img.classList.add("d-none");
      if (box) box.classList.remove("has-logo");
    }
  });

  // Saat logo ada, teks brand disembunyikan agar hanya gambar yang tampil
  const sidebarText = document.getElementById("set-preview-sidebar-text");
  if (sidebarText) sidebarText.classList.toggle("d-none", punyaLogo);
  const loginText = document.getElementById("set-preview-login-text");
  if (loginText) loginText.classList.toggle("d-none", punyaLogo);

  // Sesuaikan ukuran kotak pratinjau agar logo tidak terlihat kecil
  const boxSidebar = document.getElementById("set-logo-preview-box");
  if (boxSidebar) {
    boxSidebar.style.width = punyaLogo ? "auto" : "";
    boxSidebar.style.height = punyaLogo ? "auto" : "";
    boxSidebar.style.maxHeight = punyaLogo ? "56px" : "";
  }
  const imgSidebar = document.getElementById("set-logo-preview");
  if (imgSidebar) {
    imgSidebar.style.maxHeight = punyaLogo ? "56px" : "";
    imgSidebar.style.maxWidth = punyaLogo ? "160px" : "";
    imgSidebar.style.width = punyaLogo ? "auto" : "";
    imgSidebar.style.height = punyaLogo ? "auto" : "";
  }

  const boxLogin = document.getElementById("set-logo-login-box");
  if (boxLogin) {
    boxLogin.style.width = punyaLogo ? "auto" : "";
    boxLogin.style.height = punyaLogo ? "auto" : "";
  }
  const imgLogin = document.getElementById("set-logo-login");
  if (imgLogin) {
    imgLogin.style.maxHeight = punyaLogo ? "96px" : "";
    imgLogin.style.maxWidth = punyaLogo ? "240px" : "";
    imgLogin.style.width = punyaLogo ? "auto" : "";
    imgLogin.style.height = punyaLogo ? "auto" : "";
  }
  ["set-logo-placeholder-icon", "set-logo-login-icon"].forEach((id) => {
    const ic = document.getElementById(id);
    if (ic) ic.classList.toggle("d-none", punyaLogo);
  });

  // Analisis ulang warna logo agar pratinjau dark/light mode akurat
  if (typeof analisisWarnaLogo === "function") {
    analisisWarnaLogo(_logoDraft || "");
  }
}

function isiFormPengaturan(data) {
  const d = data || brandingDefault();
  const val = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.value = v || "";
  };
  val("set-nama-isp", d.nama_isp);
  val("set-nama-singkat", d.nama_singkat);
  val("set-subjudul", d.subjudul);
  val("set-kode-isp", d.kode_isp);
  val("set-no-wa", d.no_wa_cs);
  val("set-alamat", d.alamat);
  val("set-slogan", d.slogan_login);
  _logoDraft = d.logo_url || "";
  renderPratinjauPengaturan();
}

async function muatPengaturanTenant() {
  try {
    const res = await apiFetch("/api/settings/tenant");
    _brandingCache = res.data || brandingDefault();
    isiFormPengaturan(_brandingCache);
    renderLanggananIsp(res.langganan);
    renderPemakaianIsp(res.paket, res.pemakaian);
  } catch (err) {
    showToast(err.message, "error");
  }
}

function renderLanggananIsp(lg) {
  if (!lg) return;
  const setText = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };
  const fmt = (v) =>
    v ? new Date(v).toLocaleDateString("id-ID", { day: "2-digit", month: "long", year: "numeric" }) : "-";

  setText("set-langganan-paket", `Paket ${lg.paket || "Basic"}`);
  setText("set-langganan-periode", `${fmt(lg.mulai_langganan)} – ${fmt(lg.akhir_langganan)}`);

  const akhir = lg.akhir_langganan ? new Date(lg.akhir_langganan) : null;
  const sisa = akhir ? Math.ceil((akhir.getTime() - new Date(new Date().toDateString()).getTime()) / 86400000) : null;
  const status = String(lg.status_langganan || "Aktif");

  const statusEl = document.getElementById("set-langganan-status");
  if (statusEl) {
    const habis = status === "Expired" || (sisa !== null && sisa < 0);
    const segera = sisa !== null && sisa >= 0 && sisa <= 7;
    statusEl.textContent = habis ? "Kedaluwarsa" : status;
    statusEl.className = `badge ${
      habis || status === "Suspended"
        ? "bg-rose-soft text-rose"
        : segera
        ? "bg-amber-soft text-amber"
        : "bg-emerald-soft text-emerald"
    }`;
  }

  const sisaEl = document.getElementById("set-langganan-sisa");
  if (sisaEl) {
    sisaEl.textContent =
      sisa === null ? "-" : sisa < 0 ? `${Math.abs(sisa)} hari lewat` : `Sisa ${sisa} hari`;
    sisaEl.className = `badge mono-num ${
      sisa !== null && sisa < 0
        ? "bg-rose-soft text-rose"
        : sisa !== null && sisa <= 7
        ? "bg-amber-soft text-amber"
        : "bg-primary-soft text-primary"
    }`;
  }
}

function renderPemakaianIsp(paket, pakai) {
  const el = document.getElementById("set-langganan-pemakaian");
  if (!el) return;
  if (!paket || !pakai) {
    el.textContent = "";
    return;
  }
  const f = (n) => (Number(n) > 0 ? Number(n).toLocaleString("id-ID") : "∞");
  el.textContent =
    `Pemakaian: ${pakai.pelanggan}/${f(paket.batas_pelanggan)} pelanggan • ` +
    `${pakai.user}/${f(paket.batas_user)} user • ` +
    `${pakai.router}/${f(paket.batas_router)} router • ` +
    `${pakai.olt}/${f(paket.batas_olt)} OLT`;
}

function bacaFileLogo(file) {
  return new Promise((resolve, reject) => {
    if (!file) return resolve("");
    if (!/^image\//i.test(file.type)) return reject(new Error("File harus berupa gambar."));
    if (file.size > 400 * 1024) return reject(new Error("Ukuran logo melebihi 400 KB."));
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Gagal membaca file logo."));
    reader.readAsDataURL(file);
  });
}

function hapusLogoPengaturan() {
  _logoDraft = "";
  const input = document.getElementById("set-logo-file");
  if (input) input.value = "";
  renderPratinjauPengaturan();
}

async function simpanPengaturanTenant() {
  const namaIsp = document.getElementById("set-nama-isp")?.value.trim() || "";
  if (!namaIsp) return showToast("Nama ISP wajib diisi.", "warning");

  const payload = {
    nama_isp: namaIsp,
    nama_singkat: document.getElementById("set-nama-singkat")?.value.trim() || "",
    subjudul: document.getElementById("set-subjudul")?.value.trim() || "",
    kode_isp: document.getElementById("set-kode-isp")?.value.trim() || "",
    no_wa_cs: document.getElementById("set-no-wa")?.value.trim() || "",
    alamat: document.getElementById("set-alamat")?.value.trim() || "",
    slogan_login: document.getElementById("set-slogan")?.value.trim() || "",
    logo_url: _logoDraft || "",
  };

  try {
    const res = await apiFetch("/api/settings/tenant", {
      method: "PUT",
      body: JSON.stringify(payload),
    });
    _brandingCache = res.data;
    window.APP_BRANDING = res.data;
    if (typeof terapkanBranding === "function") terapkanBranding(res.data);
    showToast("Identitas ISP berhasil disimpan.");
  } catch (err) {
    showToast(err.message, "error");
  }
}

function initSettingsPage() {
  const fileInput = document.getElementById("set-logo-file");
  if (fileInput) {
    fileInput.addEventListener("change", async (e) => {
      try {
        _logoDraft = await bacaFileLogo(e.target.files && e.target.files[0]);
        renderPratinjauPengaturan();
      } catch (err) {
        e.target.value = "";
        showToast(err.message, "error");
      }
    });
  }

  const qrisInput = document.getElementById("set-qris-file");
  if (qrisInput) {
    qrisInput.addEventListener("change", async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        if (!/^image\//i.test(file.type)) throw new Error("File QRIS harus berupa gambar.");
        if (file.size > 500 * 1024) throw new Error("Ukuran gambar QRIS melebihi 500 KB.");
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ""));
          reader.onerror = () => reject(new Error("Gagal membaca gambar QRIS."));
          reader.readAsDataURL(file);
        });
        const urlEl = document.getElementById("set-qris-url");
        if (urlEl) urlEl.value = dataUrl;
        showToast("Gambar QRIS siap disimpan.");
      } catch (err) {
        e.target.value = "";
        showToast(err.message, "error");
      }
    });
  }

  ["set-nama-isp", "set-nama-singkat", "set-subjudul", "set-slogan"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener("input", renderPratinjauPengaturan);
  });

  if (_brandingCache) isiFormPengaturan(_brandingCache);
  else muatPengaturanTenant();

  muatPengaturanPembayaran();
  muatStatusBackup();
  muatDaftarBackupTenant();
}

// ================= PENGATURAN PEMBAYARAN =================
async function muatPengaturanPembayaran() {
  try {
    const res = await apiFetch("/api/settings/pembayaran");
    const d = res.data || {};
    const set = (id, v) => {
      const el = document.getElementById(id);
      if (el) el.value = v === null || v === undefined ? "" : v;
    };
    set("set-rek-bank", d.rekening_bank || "");
    set("set-rek-nomor", d.rekening_nomor || "");
    set("set-rek-nama", d.rekening_nama || "");
    set("set-qris-url", d.qris_url || "");
    set("set-grace-hari", Number.isFinite(Number(d.grace_hari)) ? Number(d.grace_hari) : 1);
  } catch (err) {
    /* abaikan bila belum siap */
  }
}

async function simpanPengaturanPembayaran() {
  const btn = document.getElementById("btn-simpan-pembayaran");
  const payload = {
    rekening_bank: document.getElementById("set-rek-bank")?.value.trim() || "",
    rekening_nomor: document.getElementById("set-rek-nomor")?.value.trim() || "",
    rekening_nama: document.getElementById("set-rek-nama")?.value.trim() || "",
    qris_url: document.getElementById("set-qris-url")?.value.trim() || "",
    grace_hari: Number(document.getElementById("set-grace-hari")?.value || 1),
  };
  if (btn) btn.disabled = true;
  try {
    const res = await apiFetch("/api/settings/pembayaran", {
      method: "PUT",
      body: JSON.stringify(payload),
    });
    const d = res.data || payload;
    if (window.APP_BRANDING) {
      window.APP_BRANDING = { ...window.APP_BRANDING, ...d };
    }
    showToast(res.message || "Pengaturan pembayaran berhasil disimpan.");
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    if (btn) btn.disabled = false;
  }
}

// ================= BACKUP DATABASE =================
async function muatStatusBackup() {
  try {
    const res = await apiFetch("/api/settings/backup/status");
    const d = res.data || {};
    const set = (id, v) => {
      const el = document.getElementById(id);
      if (el) el.textContent = v;
    };
    set("bkp-jadwal", d.ekspresi ? `Setiap hari (${d.ekspresi})` : "-");
    set("bkp-status", d.aktif ? "Aktif" : "Nonaktif");
    set("bkp-lokasi", d.lokasiUtama || "backup");
    set("bkp-lokasi-2", d.lokasiUtama || "backup");
    set("bkp-retensi", d.retensiHari ? `${d.retensiHari} hari` : "-");
  } catch (err) {
    /* abaikan bila belum siap */
  }
}

async function jalankanBackupSekarang() {
  const btn = document.getElementById("btn-backup-now");
  const hasil = document.getElementById("bkp-hasil");
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Memproses...';
  }
  try {
    const res = await apiFetch("/api/settings/backup/jalankan", { method: "POST" });
    showToast(res.message || "Backup berhasil dibuat.");
    if (hasil) {
      hasil.classList.remove("d-none");
      const d = res.data || {};
      hasil.innerHTML = `
        <i class="bi bi-check2-circle text-emerald me-1"></i>
        Backup dibuat: <code>${String(d.file || "").replace(/</g, "&lt;")}</code>
        (${Math.round((d.ukuran || 0) / 1024)} KB)${
          d.fileZip ? ` • arsip <code>${String(d.fileZip).replace(/</g, "&lt;")}</code>` : ""
        }`;
    }
  } catch (err) {
    showToast(err.message || "Backup gagal.", "error");
    if (hasil) {
      hasil.classList.remove("d-none");
      hasil.innerHTML = `<span class="text-rose"><i class="bi bi-x-circle me-1"></i>${String(err.message || "").replace(/</g, "&lt;")}</span>`;
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<i class="bi bi-download me-1"></i>Backup Sekarang';
    }
  }
}

async function muatDaftarBackupTenant() {
  const el = document.getElementById("bkp-tenant-daftar");
  if (!el) return;
  try {
    const res = await apiFetch("/api/settings/backup/tenant/daftar");
    const rows = res.data || [];
    if (!rows.length) {
      el.innerHTML = '<span class="text-muted-custom">Belum ada backup per-ISP.</span>';
      return;
    }
    el.innerHTML =
      `<div class="fw-700 mb-1">Backup Per-ISP terbaru:</div>` +
      rows
        .slice(0, 5)
        .map(
          (r) =>
            `<div class="d-flex justify-content-between gap-2 py-1 border-bottom-subtle">
              <span class="text-truncate">${String(r.nama || "").replace(/</g, "&lt;")} (${Math.max(1, Math.round((r.ukuran || 0) / 1024))} KB)</span>
              <a class="text-nowrap" href="/api/settings/backup/tenant/unduh/${encodeURIComponent(r.nama || "")}" target="_blank" rel="noopener">Unduh</a>
            </div>`
        )
        .join("");
  } catch (_) {}
}

async function jalankanBackupTenant() {
  const btn = document.getElementById("btn-backup-tenant");
  const hasil = document.getElementById("bkp-tenant-hasil");
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Memproses...';
  }
  try {
    const res = await apiFetch("/api/settings/backup/tenant", { method: "POST" });
    showToast(res.message || "Backup data ISP berhasil.");
    if (hasil) {
      hasil.classList.remove("d-none");
      const d = res.data || {};
      const nama = String(d.nama_file || "").replace(/</g, "&lt;");
      hasil.innerHTML = `<i class="bi bi-check2-circle text-emerald me-1"></i>Backup ISP dibuat: <code>${nama}</code> (${Number(d.jumlah_baris || 0)} baris, ${d.tabel || 0} tabel)`;
    }
    muatDaftarBackupTenant();
  } catch (err) {
    showToast(err.message || "Backup ISP gagal.", "error");
    if (hasil) {
      hasil.classList.remove("d-none");
      hasil.innerHTML = `<span class="text-rose"><i class="bi bi-x-circle me-1"></i>${String(err.message || "").replace(/</g, "&lt;")}</span>`;
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<i class="bi bi-database-down me-1"></i>Backup Data ISP Saya';
    }
  }
}

window.muatStatusBackup = muatStatusBackup;
window.jalankanBackupSekarang = jalankanBackupSekarang;
window.jalankanBackupTenant = jalankanBackupTenant;
window.muatDaftarBackupTenant = muatDaftarBackupTenant;
window.muatPengaturanPembayaran = muatPengaturanPembayaran;
window.simpanPengaturanPembayaran = simpanPengaturanPembayaran;

window.muatPengaturanTenant = muatPengaturanTenant;
window.simpanPengaturanTenant = simpanPengaturanTenant;
window.hapusLogoPengaturan = hapusLogoPengaturan;
window.initSettingsPage = initSettingsPage;
window.brandingAktif = brandingAktif;
