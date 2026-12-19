// File: public/js/kelola-isp.js
// Halaman Operator Platform: kelola tenant (ISP) & langganannya.

let allIsp = [];
let allPaketIsp = [];
let allPermohonanIsp = [];
let _kredensialTerakhir = null;

function escIsp(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function tglIsp(val) {
  if (!val) return "-";
  const d = new Date(val);
  if (isNaN(d.getTime())) return "-";
  return d.toLocaleDateString("id-ID", { day: "2-digit", month: "short", year: "numeric" });
}

function sisaHariIsp(akhir) {
  if (!akhir) return null;
  const target = new Date(akhir);
  if (isNaN(target.getTime())) return null;
  const hariIni = new Date(new Date().toDateString());
  return Math.ceil((target.getTime() - hariIni.getTime()) / 86400000);
}

function statusIsp(t) {
  const st = String(t.status_langganan || "Aktif");
  const sisa = sisaHariIsp(t.akhir_langganan);

  if (t.is_active === false || st === "Suspended") {
    return { key: "suspended", label: "Ditangguhkan", cls: "bg-rose-soft text-rose" };
  }
  if (st === "Expired" || (sisa !== null && sisa < 0)) {
    return { key: "expired", label: "Kedaluwarsa", cls: "bg-rose-soft text-rose" };
  }
  if (sisa !== null && sisa <= 7) {
    return { key: "soon", label: "Segera Berakhir", cls: "bg-amber-soft text-amber" };
  }
  return { key: "active", label: "Aktif", cls: "bg-emerald-soft text-emerald" };
}

async function initKelolaIspPage() {
  await Promise.all([muatPaketIsp(), muatKelolaIsp(), muatPermohonanIsp()]);
}

async function muatPaketIsp() {
  try {
    const res = await apiFetch("/api/operator/paket");
    allPaketIsp = Array.isArray(res.data) ? res.data : [];
  } catch (_) {
    allPaketIsp = [];
  }
}

function opsiPaketIsp(selected) {
  const list = allPaketIsp || [];
  if (!list.length) {
    return `<option value="standard">Standard</option><option value="premium">Premium</option>`;
  }
  return list
    .map(
      (p) =>
        `<option value="${escIsp(p.kode)}" data-harga="${Number(p.harga || 0)}" ${
          String(selected || "").toLowerCase() === String(p.kode).toLowerCase() ? "selected" : ""
        }>${escIsp(p.nama)}</option>`
    )
    .join("");
}

function onPaketIspChange() {
  const sel = document.getElementById("isp-paket");
  const opt = sel?.selectedOptions?.[0];
  if (!sel || !opt) return;

  const hargaEl = document.getElementById("isp-harga");
  if (hargaEl) hargaEl.value = Number(opt.dataset.harga || 0);

  const hint = document.getElementById("isp-paket-hint");
  const p = allPaketIsp.find((x) => String(x.kode) === String(sel.value));
  if (hint && p) {
    const f = (n) => (Number(n) > 0 ? Number(n) : "∞");
    hint.textContent = `Maks ${f(p.batas_pelanggan)} pelanggan • ${f(p.batas_user)} user • ${f(p.batas_router)} router • ${f(p.batas_olt)} OLT`;
  }
}

async function muatKelolaIsp() {
  const tbody = document.getElementById("isp-tbody");
  if (tbody) {
    tbody.innerHTML = `<tr class="empty-row"><td colspan="6" class="text-center text-muted-custom py-4">Memuat data ISP...</td></tr>`;
  }
  try {
    const res = await apiFetch("/api/operator/tenants");
    allIsp = Array.isArray(res.data) ? res.data : [];
    renderKpiIsp();
    renderTabelIsp();
  } catch (err) {
    if (tbody) {
      tbody.innerHTML = `<tr class="empty-row"><td colspan="6" class="text-center text-rose py-4">Gagal memuat: ${escIsp(err.message)}</td></tr>`;
    }
  }
}

function renderKpiIsp() {
  const el = document.getElementById("isp-kpi");
  if (!el) return;

  const aktif = allIsp.filter((t) => ["active", "soon"].includes(statusIsp(t).key)).length;
  const segera = allIsp.filter((t) => statusIsp(t).key === "soon").length;
  const ditangguhkan = allIsp.filter((t) => ["suspended", "expired"].includes(statusIsp(t).key)).length;

  el.innerHTML = `
    <div class="col-6 col-xl-3">
      <div class="metric-tile h-100">
        <div class="metric-icon bg-primary-soft text-primary"><i class="bi bi-buildings"></i></div>
        <div class="min-w-0">
          <div class="metric-label">Total ISP</div>
          <div class="metric-value mono-num fs-5 mt-1">${allIsp.length}</div>
        </div>
      </div>
    </div>
    <div class="col-6 col-xl-3">
      <div class="metric-tile h-100">
        <div class="metric-icon bg-emerald-soft text-emerald"><i class="bi bi-check-circle-fill"></i></div>
        <div class="min-w-0">
          <div class="metric-label">Langganan Aktif</div>
          <div class="metric-value mono-num text-emerald fs-5 mt-1">${aktif}</div>
        </div>
      </div>
    </div>
    <div class="col-6 col-xl-3">
      <div class="metric-tile h-100">
        <div class="metric-icon bg-amber-soft text-amber"><i class="bi bi-hourglass-split"></i></div>
        <div class="min-w-0">
          <div class="metric-label">Segera Berakhir (7 hari)</div>
          <div class="metric-value mono-num text-amber fs-5 mt-1">${segera}</div>
        </div>
      </div>
    </div>
    <div class="col-6 col-xl-3">
      <div class="metric-tile h-100">
        <div class="metric-icon bg-rose-soft text-rose"><i class="bi bi-slash-circle-fill"></i></div>
        <div class="min-w-0">
          <div class="metric-label">Ditangguhkan / Habis</div>
          <div class="metric-value mono-num text-rose fs-5 mt-1">${ditangguhkan}</div>
        </div>
      </div>
    </div>`;
}

function renderTabelIsp() {
  const tbody = document.getElementById("isp-tbody");
  if (!tbody) return;

  const q = String(document.getElementById("isp-search")?.value || "").trim().toLowerCase();
  const list = allIsp.filter((t) => {
    if (!q) return true;
    return `${t.nama_isp || ""} ${t.kode_isp || ""} ${t.email || ""} ${t.admin_username || ""} ${t.admin_email || ""}`
      .toLowerCase()
      .includes(q);
  });

  if (list.length === 0) {
    tbody.innerHTML = `<tr class="empty-row"><td colspan="6" class="text-center text-muted-custom py-4">
      ${allIsp.length === 0 ? "Belum ada ISP. Klik <strong>Tambah ISP</strong> untuk membuat yang pertama." : "Tidak ada ISP yang cocok dengan pencarian."}
    </td></tr>`;
    return;
  }

  tbody.innerHTML = list
    .map((t) => {
      const st = statusIsp(t);
      const sisa = sisaHariIsp(t.akhir_langganan);
      const sisaTeks =
        sisa === null ? "" : sisa < 0 ? `${Math.abs(sisa)} hari lewat` : `sisa ${sisa} hari`;
      const sisaKelas =
        sisa !== null && sisa < 0 ? "text-rose" : sisa !== null && sisa <= 7 ? "text-amber" : "text-muted-custom";
      const ditangguhkan = st.key === "suspended";

      return `
      <tr>
        <td class="mob-card-head">
          <div class="d-flex justify-content-between align-items-start gap-2">
            <div class="min-w-0">
              <div class="fw-800 text-truncate">${escIsp(t.nama_isp || "-")}</div>
              <div class="small text-muted-custom mono-num">${escIsp(t.kode_isp || "-")}</div>
            </div>
            <div class="d-lg-none"><span class="badge ${st.cls}">${st.label}</span></div>
          </div>
        </td>
        <td data-label="Admin">
          <div class="fw-700 small mono-num">${escIsp(t.admin_username || "-")}</div>
          <div class="small text-muted-custom">${escIsp(t.admin_email || t.email || "-")}</div>
        </td>
        <td data-label="Paket">
          <span class="badge bg-subtle text-muted-custom">${escIsp(t.paket || "Basic")}</span>
          <div class="small text-muted-custom mt-1">${Number(t.jumlah_pelanggan || 0)} pelanggan</div>
        </td>
        <td data-label="Status">
          <div class="d-none d-lg-block"><span class="badge ${st.cls}">${st.label}</span></div>
          <div class="small ${sisaKelas} d-lg-none">${sisaTeks}</div>
        </td>
        <td data-label="Masa Aktif">
          <div class="small mono-num fw-600">s.d. ${tglIsp(t.akhir_langganan)}</div>
          <div class="small ${sisaKelas}">${sisaTeks}</div>
        </td>
        <td class="mob-card-actions text-end">
          <div class="mob-btn-group d-inline-flex justify-content-end gap-1 flex-wrap">
            <button type="button" class="btn btn-act-edit btn-act-icon" title="Tagihan & Pembayaran"
              onclick="bukaModalTagihanIsp(${t.id})">
              <i class="bi bi-receipt"></i><span class="d-lg-none">Tagihan</span>
            </button>
            <button type="button" class="btn ${ditangguhkan ? "btn-act-maps" : "btn-act-del"} btn-act-icon"
              title="${ditangguhkan ? "Aktifkan kembali" : "Tangguhkan ISP"}"
              onclick="ubahStatusIsp(${t.id}, '${ditangguhkan ? "Aktif" : "Suspended"}')">
              <i class="bi ${ditangguhkan ? "bi-play-circle" : "bi-pause-circle"}"></i>
              <span class="d-lg-none">${ditangguhkan ? "Aktifkan" : "Suspend"}</span>
            </button>
            <button type="button" class="btn btn-act-maps btn-act-icon" title="Reset password admin & kirim kredensial"
              onclick="resetPasswordIsp(${t.id})">
              <i class="bi bi-key"></i><span class="d-lg-none">Reset</span>
            </button>
            <button type="button" class="btn btn-act-del btn-act-icon" title="Hapus ISP permanen"
              onclick="bukaHapusIsp(${t.id})">
              <i class="bi bi-trash3"></i><span class="d-lg-none">Hapus</span>
            </button>
          </div>
        </td>
      </tr>`;
    })
    .join("");
}

function bukaFormIspBaru() {
  const container = document.getElementById("isp-inline-form-container");
  if (!container) return;

  container.innerHTML = `
    <div class="inline-form-card">
      <div class="inline-form-header">
        <h6 class="inline-form-title"><i class="bi bi-buildings me-2"></i>Tambah ISP Baru</h6>
        <button type="button" class="btn-close-inline" title="Tutup" aria-label="Tutup" onclick="closeInlineForm('isp-inline-form-container')">
          <i class="bi bi-x-lg"></i><span class="d-none d-sm-inline">Tutup</span>
        </button>
      </div>

      <form onsubmit="simpanIspBaru(event)" class="psb-unified-form">
        <div class="row g-3 mb-3">
          <div class="col-12 col-md-6">
            <label class="form-label">Nama ISP *</label>
            <input type="text" id="isp-nama" class="form-control" placeholder="Contoh: Jaya Net Solusi" required>
          </div>
          <div class="col-12 col-md-6">
            <label class="form-label">Email Admin *</label>
            <input type="email" id="isp-email" class="form-control" placeholder="admin@jayanet.id" required>
          </div>
          <div class="col-12 col-md-6">
            <label class="form-label">Nomor WhatsApp *</label>
            <input type="text" id="isp-hp" class="form-control mono-num" placeholder="08xxxxxxxxxx" required>
          </div>
          <div class="col-6 col-md-3">
            <label class="form-label">Paket</label>
            <select id="isp-paket" class="form-select" onchange="onPaketIspChange()">
              ${opsiPaketIsp("standard")}
            </select>
            <small class="text-muted-custom d-block mt-1" id="isp-paket-hint"></small>
          </div>
          <div class="col-6 col-md-3">
            <label class="form-label">Masa Aktif (bulan)</label>
            <input type="number" id="isp-bulan" class="form-control mono-num" value="1" min="1" max="36">
          </div>

          <div class="col-12 col-md-4">
            <label class="form-label">Username Admin <span class="text-muted-custom">(opsional)</span></label>
            <input type="text" id="isp-username" class="form-control mono-num" placeholder="Otomatis dari nama ISP">
          </div>
          <div class="col-12 col-md-4">
            <label class="form-label">Password Awal <span class="text-muted-custom">(opsional)</span></label>
            <input type="text" id="isp-password" class="form-control mono-num" placeholder="Otomatis & acak jika kosong"
              autocomplete="off">
          </div>
          <div class="col-12 col-md-4">
            <label class="form-label">Harga Langganan / bulan</label>
            <div class="input-group">
              <span class="input-group-text">Rp</span>
              <input type="number" id="isp-harga" class="form-control mono-num" value="0" min="0" step="1000">
            </div>
          </div>
        </div>

        <div class="alert alert-info small mb-3">
          <i class="bi bi-info-circle me-1"></i>
          Kredensial hanya ditampilkan sekali setelah disimpan. ISP wajib mengganti password saat login pertama.
        </div>

        <div class="d-flex justify-content-end gap-2">
          <button type="button" class="btn btn-subtle" onclick="closeInlineForm('isp-inline-form-container')">Batal</button>
          <button type="submit" class="btn btn-primary-solid">
            <i class="bi bi-check2-circle"></i> Simpan &amp; Buat ISP
          </button>
        </div>
      </form>
    </div>`;

  onPaketIspChange();
}

async function simpanIspBaru(e) {
  e.preventDefault();
  const payload = {
    nama_isp: document.getElementById("isp-nama").value.trim(),
    email: document.getElementById("isp-email").value.trim(),
    no_hp: document.getElementById("isp-hp").value.trim(),
    paket: document.getElementById("isp-paket").value,
    bulan: Number(document.getElementById("isp-bulan").value) || 1,
    harga_langganan: Number(document.getElementById("isp-harga").value) || 0,
    username: document.getElementById("isp-username").value.trim(),
    password: document.getElementById("isp-password").value.trim(),
  };

  try {
    const res = await apiFetch("/api/operator/tenants", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    closeInlineForm("isp-inline-form-container");
    await muatKelolaIsp();
    tampilkanKredensialIsp({
      judul: "ISP Berhasil Dibuat",
      namaIsp: res.data?.nama_isp || payload.nama_isp,
      noHp: res.data?.no_wa_cs || payload.no_hp,
      username: res.kredensial?.username || "",
      password: res.kredensial?.password || "",
    });
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function perpanjangIsp(id) {
  const t = allIsp.find((x) => Number(x.id) === Number(id));
  if (!t) return;
  if (!confirm(`Perpanjang langganan ${t.nama_isp} selama 1 bulan?`)) return;
  try {
    const res = await apiFetch(`/api/operator/tenants/${id}/perpanjang`, {
      method: "POST",
      body: JSON.stringify({ bulan: 1 }),
    });
    showToast(res.message || "Masa aktif diperpanjang.");
    await muatKelolaIsp();
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function ubahStatusIsp(id, status) {
  const t = allIsp.find((x) => Number(x.id) === Number(id));
  if (!t) return;
  const aksi = status === "Suspended" ? "menangguhkan" : "mengaktifkan kembali";
  if (!confirm(`Yakin ${aksi} ${t.nama_isp}?`)) return;
  try {
    const res = await apiFetch(`/api/operator/tenants/${id}/status`, {
      method: "POST",
      body: JSON.stringify({ status }),
    });
    showToast(res.message || "Status diperbarui.");
    await muatKelolaIsp();
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function resetPasswordIsp(id) {
  const t = allIsp.find((x) => Number(x.id) === Number(id));
  if (!t) return;
  if (!confirm(`Buat password baru untuk admin ${t.nama_isp}? Password lama langsung tidak berlaku.`)) return;
  try {
    const res = await apiFetch(`/api/operator/tenants/${id}/reset-password`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    tampilkanKredensialIsp({
      judul: "Password Baru Dibuat",
      namaIsp: t.nama_isp,
      noHp: t.no_wa_cs,
      username: res.kredensial?.username || "",
      password: res.kredensial?.password || "",
    });
  } catch (err) {
    showToast(err.message, "error");
  }
}

// ================= PERMOHONAN LANGGANAN ISP =================
async function muatPermohonanIsp() {
  const box = document.getElementById("permohonan-list");
  try {
    const res = await apiFetch("/api/operator/permohonan");
    allPermohonanIsp = Array.isArray(res.data) ? res.data : [];
    renderPermohonanIsp();
  } catch (err) {
    if (box) box.innerHTML = `<div class="small text-rose">Gagal memuat: ${escIsp(err.message)}</div>`;
  }
}

function renderPermohonanIsp() {
  const box = document.getElementById("permohonan-list");
  const badge = document.getElementById("permohonan-badge");
  if (!box) return;

  const menunggu = allPermohonanIsp.filter((x) => x.status === "Baru" || x.status === "Diproses");
  if (badge) badge.textContent = `${menunggu.length} menunggu`;

  if (!allPermohonanIsp.length) {
    box.innerHTML = `<div class="small text-muted-custom py-2"><i class="bi bi-check2-circle me-1"></i>Belum ada permohonan.</div>`;
    return;
  }

  box.innerHTML = allPermohonanIsp
    .slice(0, 20)
    .map((p) => {
      const warna =
        p.status === "Disetujui"
          ? "bg-emerald-soft text-emerald"
          : p.status === "Ditolak"
          ? "bg-rose-soft text-rose"
          : p.status === "Diproses"
          ? "bg-amber-soft text-amber"
          : "bg-primary-soft text-primary";
      const aksi = `
        <div class="d-flex gap-1 flex-wrap">
          ${
            p.status === "Baru" || p.status === "Diproses"
              ? `<button type="button" class="btn btn-sm btn-primary-solid" onclick="setujuiPermohonanIsp(${p.id})">
                   <i class="bi bi-check2 me-1"></i>Setujui
                 </button>
                 <button type="button" class="btn btn-sm btn-rose-soft" onclick="tolakPermohonanIsp(${p.id})">
                   <i class="bi bi-x-lg me-1"></i>Tolak
                 </button>`
              : ""
          }
          <button type="button" class="btn btn-sm btn-subtle" title="Hapus permohonan" onclick="hapusPermohonanIsp(${p.id})">
            <i class="bi bi-trash3"></i>
          </button>
        </div>`;

      return `<div class="d-flex flex-wrap align-items-center justify-content-between gap-2 py-2 border-bottom-subtle">
        <div class="min-w-0">
          <div class="fw-700">${escIsp(p.nama_isp)}
            <span class="badge ${warna} ms-1">${escIsp(p.status)}</span>
          </div>
          <div class="small text-muted-custom mono-num">${escIsp(p.email)} • ${escIsp(p.no_hp)} • ${tglIsp(p.created_at)}</div>
          ${p.alamat ? `<div class="small text-muted-custom">${escIsp(p.alamat)}</div>` : ""}
          ${p.pesan ? `<div class="small text-muted-custom fst-italic">&ldquo;${escIsp(p.pesan)}&rdquo;</div>` : ""}
          ${p.catatan_operator ? `<div class="small text-rose">Catatan: ${escIsp(p.catatan_operator)}</div>` : ""}
        </div>
        ${aksi}
      </div>`;
    })
    .join("");
}

async function setujuiPermohonanIsp(id) {
  if (!confirm("Setujui permohonan ini? Akun ISP dibuat dengan paket Standard selama 1 bulan.")) return;
  try {
    const res = await apiFetch(`/api/operator/permohonan/${id}/setujui`, {
      method: "POST",
      body: JSON.stringify({ paket: "standard", bulan: 1 }),
    });
    await Promise.all([muatPermohonanIsp(), muatKelolaIsp()]);
    tampilkanKredensialIsp({
      judul: "ISP Disetujui",
      namaIsp: res.data?.nama_isp || "-",
      noHp: res.data?.no_wa_cs || "",
      username: res.kredensial?.username || "",
      password: res.kredensial?.password || "",
    });
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function tolakPermohonanIsp(id) {
  const catatan = prompt("Alasan penolakan (opsional):", "");
  if (catatan === null) return;
  try {
    await apiFetch(`/api/operator/permohonan/${id}/tolak`, {
      method: "POST",
      body: JSON.stringify({ catatan_operator: catatan }),
    });
    showToast("Permohonan ditolak.");
    await muatPermohonanIsp();
  } catch (err) {
    showToast(err.message, "error");
  }
}

// ================= TAUTAN AKSES (LOGIN ISP & PORTAL) =================
function salinKeClipboardIsp(teks, label) {
  const sukses = () => showToast(`${label} disalin.`);
  const gagal = () => showToast("Gagal menyalin. Salin manual ya.", "error");

  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(teks).then(sukses).catch(gagal);
    return;
  }
  const ta = document.createElement("textarea");
  ta.value = teks;
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand("copy");
    sukses();
  } catch (_) {
    gagal();
  }
  ta.remove();
}

function salinTautanIsp(id, jenis) {
  const isp = allIsp.find((x) => Number(x.id) === Number(id));
  if (!isp) return;
  const q = isp.kode_isp ? `?isp=${encodeURIComponent(isp.kode_isp)}` : "";
  const teks = `${window.location.origin}${jenis === "portal" ? "/portal" : "/"}${q}`;
  salinKeClipboardIsp(teks, jenis === "portal" ? "Link portal pelanggan" : "Link login ISP");
}

async function hapusPermohonanIsp(id) {
  const p = allPermohonanIsp.find((x) => Number(x.id) === Number(id));
  if (!p) return;
  if (!confirm(`Hapus permohonan dari ${p.nama_isp}? Akun ISP (jika sudah dibuat) tidak ikut terhapus.`)) return;
  try {
    await apiFetch(`/api/operator/permohonan/${id}`, { method: "DELETE" });
    showToast("Permohonan dihapus.");
    await muatPermohonanIsp();
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function bersihkanPermohonanIsp() {
  if (!confirm("Hapus semua permohonan berstatus Disetujui dan Ditolak?")) return;
  try {
    const res = await apiFetch("/api/operator/permohonan/bersihkan", {
      method: "POST",
      body: JSON.stringify({}),
    });
    showToast(res.message || "Permohonan dibersihkan.");
    await muatPermohonanIsp();
  } catch (err) {
    showToast(err.message, "error");
  }
}

// ================= TAGIHAN & PEMBAYARAN LANGGANAN =================
function rupiahIsp(n) {
  return "Rp " + Number(n || 0).toLocaleString("id-ID");
}

async function bukaModalTagihanIsp(id) {
  setModalSize("lg");
  document.getElementById("universalModalTitle").textContent = "Tagihan & Pembayaran Langganan";
  document.getElementById("universalModalBody").innerHTML =
    `<div class="small text-muted-custom py-3">Memuat tagihan...</div>`;
  universalModal.show();
  await muatModalTagihan(id);
}

async function muatModalTagihan(id) {
  const body = document.getElementById("universalModalBody");
  if (!body) return;
  try {
    const res = await apiFetch(`/api/operator/tenants/${id}/invoice`);
    renderModalTagihan(id, res);
  } catch (err) {
    body.innerHTML = `<div class="small text-rose py-3">Gagal memuat: ${escIsp(err.message)}</div>`;
  }
}

function renderModalTagihan(id, res) {
  const body = document.getElementById("universalModalBody");
  const t = res.tenant || {};
  const list = Array.isArray(res.invoice) ? res.invoice : [];
  const harga = Number(t.harga_langganan || 0);

  const sisa = sisaHariIsp(t.akhir_langganan);
  const sisaTeks = sisa === null ? "-" : sisa < 0 ? `${Math.abs(sisa)} hari lewat` : `sisa ${sisa} hari`;
  const sisaKelas =
    sisa !== null && sisa < 0 ? "text-rose" : sisa !== null && sisa <= 7 ? "text-amber" : "text-muted-custom";

  const belum = list.filter((x) => x.status === "Belum Bayar");
  const lunas = list.filter((x) => x.status === "Lunas");
  const totalBelum = belum.reduce((s, x) => s + Number(x.total || 0), 0);
  const totalLunas = lunas.reduce((s, x) => s + Number(x.total || 0), 0);

  const statusKelas = {
    Aktif: "bg-emerald-soft text-emerald",
    Expired: "bg-rose-soft text-rose",
    Suspended: "bg-rose-soft text-rose",
  };

  const ispRingkas = allIsp.find((x) => Number(x.id) === Number(id)) || t;
  const qIsp = ispRingkas.kode_isp ? `?isp=${encodeURIComponent(ispRingkas.kode_isp)}` : "";
  const tautanLogin = `${window.location.origin}/${qIsp}`;
  const tautanPortal = `${window.location.origin}/portal${qIsp}`;

  body.innerHTML = `
    <!-- RINGKASAN ISP -->
    <div class="isp-ringkas mb-3">
      <div class="d-flex flex-wrap align-items-start justify-content-between gap-2">
        <div class="d-flex align-items-center gap-2 min-w-0">
          <div class="section-icon bg-primary-soft text-primary flex-shrink-0"><i class="bi bi-buildings"></i></div>
          <div class="min-w-0">
            <div class="fw-800 text-truncate">${escIsp(t.nama_isp || "-")}</div>
            <div class="small text-muted-custom">
              Paket <strong>${escIsp(t.paket || "-")}</strong>
              ${harga > 0 ? `• ${rupiahIsp(harga)}/bln` : "• harga belum diisi"}
            </div>
          </div>
        </div>
        <span class="badge ${statusKelas[t.status_langganan] || "bg-subtle text-muted-custom"}">${escIsp(t.status_langganan || "-")}</span>
      </div>

      <div class="row g-2 mt-2">
        <div class="col-6 col-md-4">
          <div class="sub-stat">
            <div class="sub-stat-label">Masa Aktif</div>
            <div class="sub-stat-value mono-num">${tglIsp(t.akhir_langganan)}</div>
            <div class="small ${sisaKelas}">${sisaTeks}</div>
          </div>
        </div>
        <div class="col-6 col-md-4">
          <div class="sub-stat">
            <div class="sub-stat-label">Belum Dibayar</div>
            <div class="sub-stat-value mono-num text-amber">${rupiahIsp(totalBelum)}</div>
            <div class="small text-muted-custom">${belum.length} tagihan</div>
          </div>
        </div>
        <div class="col-12 col-md-4">
          <div class="sub-stat">
            <div class="sub-stat-label">Sudah Dibayar</div>
            <div class="sub-stat-value mono-num text-emerald">${rupiahIsp(totalLunas)}</div>
            <div class="small text-muted-custom">${lunas.length} tagihan</div>
          </div>
        </div>
      </div>

      <div class="d-flex flex-wrap align-items-center gap-2 mt-2 pt-2 border-top-subtle">
        <span class="small text-muted-custom">Paket langganan:</span>
        <select id="ubah-paket-isp" class="form-select form-select-sm" style="max-width: 180px;" aria-label="Paket langganan">
          ${opsiPaketIsp(t.paket)}
        </select>
        <button type="button" class="btn btn-sm btn-subtle" onclick="simpanPaketIsp(${id})">
          <i class="bi bi-check2 me-1"></i>Simpan Paket
        </button>
      </div>

      <div class="mt-2 pt-2 border-top-subtle">
        <div class="small fw-800 text-uppercase text-muted-custom mb-1">Tautan Akses</div>
        <div class="d-flex align-items-center gap-2 mb-1">
          <span class="small text-muted-custom" style="min-width: 44px;">Login</span>
          <code class="small text-truncate flex-grow-1">${tautanLogin}</code>
          <button type="button" class="btn btn-sm btn-subtle py-0 px-2" title="Salin link login ISP"
            onclick="salinTautanIsp(${id}, 'login')"><i class="bi bi-clipboard"></i></button>
        </div>
        <div class="d-flex align-items-center gap-2">
          <span class="small text-muted-custom" style="min-width: 44px;">Portal</span>
          <code class="small text-truncate flex-grow-1">${tautanPortal}</code>
          <button type="button" class="btn btn-sm btn-subtle py-0 px-2" title="Salin link portal pelanggan"
            onclick="salinTautanIsp(${id}, 'portal')"><i class="bi bi-clipboard"></i></button>
        </div>
      </div>
    </div>

    <!-- BUAT TAGIHAN -->
    <div class="small fw-800 text-uppercase text-muted-custom mb-2">
      <i class="bi bi-plus-circle me-1"></i>Buat Tagihan
    </div>
    <form class="isp-form-tagihan mb-3" onsubmit="event.preventDefault(); buatInvoiceIsp(${id}, false);">
      <div class="row g-2 align-items-end">
        <div class="col-6 col-md-3">
          <label class="form-label small fw-600 mb-1">Nominal</label>
          <input type="number" id="inv-nominal" class="form-control form-control-sm mono-num" value="${harga}" min="0" step="1000">
        </div>
        <div class="col-6 col-md-2">
          <label class="form-label small fw-600 mb-1">Bulan</label>
          <input type="number" id="inv-bulan" class="form-control form-control-sm mono-num" value="1" min="1" max="36">
        </div>
        <div class="col-6 col-md-3">
          <label class="form-label small fw-600 mb-1">Jatuh Tempo</label>
          <input type="date" id="inv-jatuh-tempo" class="form-control form-control-sm mono-num">
        </div>
        <div class="col-6 col-md-4">
          <label class="form-label small fw-600 mb-1">Metode (bila langsung lunas)</label>
          <select id="inv-metode" class="form-select form-select-sm">
            <option>Transfer Bank</option><option>Tunai</option><option>QRIS</option><option>Lainnya</option>
          </select>
        </div>
      </div>
      <div class="d-flex flex-wrap justify-content-end gap-2 mt-2">
        <button type="submit" class="btn btn-sm btn-subtle">
          <i class="bi bi-receipt me-1"></i>Buat Tagihan
        </button>
        <button type="button" class="btn btn-sm btn-primary-solid" onclick="buatInvoiceIsp(${id}, true)">
          <i class="bi bi-check2 me-1"></i>Buat &amp; Tandai Lunas
        </button>
      </div>
    </form>

    <!-- RIWAYAT TAGIHAN -->
    <div class="d-flex align-items-center justify-content-between mb-2">
      <div class="small fw-800 text-uppercase text-muted-custom">
        <i class="bi bi-clock-history me-1"></i>Riwayat Tagihan
      </div>
      <span class="badge bg-subtle text-muted-custom mono-num">${list.length} tagihan</span>
    </div>
    <div class="table-responsive isp-tabel-tagihan">
      <table class="table table-modern align-middle mb-0">
        <thead>
          <tr>
            <th>Invoice</th>
            <th>Periode</th>
            <th class="text-end">Total</th>
            <th>Status</th>
            <th class="text-end" style="width: 160px;">Aksi</th>
          </tr>
        </thead>
        <tbody>
          ${
            list.map((inv) => barisInvoiceIsp(id, inv)).join("") ||
            `<tr class="empty-row"><td colspan="5" class="text-center text-muted-custom py-4">Belum ada tagihan untuk ISP ini.</td></tr>`
          }
        </tbody>
      </table>
    </div>
    <div id="inv-bayar-box" class="mt-2"></div>`;
}

function barisInvoiceIsp(tenantId, inv) {
  const lunas = inv.status === "Lunas";
  const batal = inv.status === "Batal";
  const cls = lunas ? "bg-emerald-soft text-emerald" : batal ? "bg-subtle text-muted-custom" : "bg-amber-soft text-amber";

  const jatuh = inv.jatuh_tempo ? new Date(inv.jatuh_tempo) : null;
  const lewat =
    !lunas && !batal && jatuh && jatuh.getTime() < new Date(new Date().toDateString()).getTime();

  return `<tr>
    <td data-label="Invoice" class="mob-card-head">
      <div class="fw-700 mono-num small">${escIsp(inv.no_invoice)}</div>
      <div class="small text-muted-custom">${Number(inv.bulan || 1)} bln • ${tglIsp(inv.created_at)}</div>
    </td>
    <td data-label="Periode" class="small mono-num">
      ${escIsp(inv.periode || "-")}
      ${inv.jatuh_tempo ? `<div class="small ${lewat ? "text-rose fw-700" : "text-muted-custom"}">JT ${tglIsp(inv.jatuh_tempo)}</div>` : ""}
    </td>
    <td data-label="Total" class="text-end mono-num fw-700 text-nowrap">${rupiahIsp(inv.total)}</td>
    <td data-label="Status">
      <span class="badge ${cls}">${escIsp(inv.status)}</span>
      ${lunas ? `<div class="small text-muted-custom mt-1">${tglIsp(inv.tgl_bayar)}<br>${escIsp(inv.metode_bayar || "-")}</div>` : ""}
    </td>
    <td data-label="Aksi" class="text-end">
      ${
        !lunas && !batal
          ? `<div class="d-inline-flex gap-1 flex-wrap flex-lg-nowrap justify-content-end">
               <button type="button" class="btn btn-sm btn-primary-solid text-nowrap" onclick="bukaFormBayarIsp(${tenantId}, ${inv.id})">
                 <i class="bi bi-cash-coin me-1"></i>Bayar
               </button>
               <button type="button" class="btn btn-sm btn-rose-soft text-nowrap" onclick="batalInvoiceIsp(${tenantId}, ${inv.id})">Batal</button>
             </div>`
          : `<span class="small text-muted-custom">${lunas ? "Lunas" : "Dibatalkan"}</span>`
      }
    </td>
  </tr>`;
}

async function buatInvoiceIsp(id, langsungLunas) {
  const nominal = Number(document.getElementById("inv-nominal").value) || 0;
  const bulan = Number(document.getElementById("inv-bulan").value) || 1;
  const jatuh_tempo = document.getElementById("inv-jatuh-tempo").value || "";
  const metode = document.getElementById("inv-metode").value || "Transfer Bank";

  try {
    const res = await apiFetch(`/api/operator/tenants/${id}/invoice`, {
      method: "POST",
      body: JSON.stringify({ nominal, bulan, jatuh_tempo: jatuh_tempo || undefined }),
    });
    if (langsungLunas) {
      await apiFetch(`/api/operator/tenants/${id}/invoice/${res.data.id}/bayar`, {
        method: "POST",
        body: JSON.stringify({ metode_bayar: metode }),
      });
      showToast("Pembayaran dicatat & masa aktif diperpanjang.");
    } else {
      showToast("Tagihan dibuat.");
    }
    await muatModalTagihan(id);
    await muatKelolaIsp();
  } catch (err) {
    showToast(err.message, "error");
  }
}

function bukaFormBayarIsp(tenantId, invId) {
  const box = document.getElementById("inv-bayar-box");
  if (!box) return;
  box.innerHTML = `
    <div class="isp-bayar-box">
      <div class="small fw-800 text-uppercase text-muted-custom mb-2">
        <i class="bi bi-cash-coin me-1"></i>Catat Pembayaran
      </div>
      <div class="row g-2 align-items-end">
        <div class="col-12 col-md-4">
          <label class="form-label small fw-600 mb-1">Metode Bayar</label>
          <select id="bayar-metode" class="form-select form-select-sm">
            <option>Transfer Bank</option><option>Tunai</option><option>QRIS</option><option>Lainnya</option>
          </select>
        </div>
        <div class="col-6 col-md-4">
          <label class="form-label small fw-600 mb-1">No. Referensi</label>
          <input type="text" id="bayar-ref" class="form-control form-control-sm mono-num" placeholder="Opsional">
        </div>
        <div class="col-6 col-md-4">
          <label class="form-label small fw-600 mb-1">Tanggal Bayar</label>
          <input type="date" id="bayar-tgl" class="form-control form-control-sm mono-num">
        </div>
      </div>
      <div class="d-flex flex-wrap justify-content-end gap-2 mt-2">
        <button type="button" class="btn btn-sm btn-subtle"
          onclick="document.getElementById('inv-bayar-box').innerHTML=''">Batal</button>
        <button type="button" class="btn btn-sm btn-primary-solid" onclick="bayarInvoiceIsp(${tenantId}, ${invId})">
          <i class="bi bi-check2 me-1"></i>Simpan Pembayaran
        </button>
      </div>
      <div class="small text-muted-custom mt-2">
        <i class="bi bi-info-circle me-1"></i>Menyimpan pembayaran otomatis memperpanjang masa aktif ISP.
      </div>
    </div>`;
  box.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

async function bayarInvoiceIsp(tenantId, invId) {
  const metode_bayar = document.getElementById("bayar-metode")?.value || "Transfer Bank";
  const no_referensi = document.getElementById("bayar-ref")?.value.trim() || "";
  const tgl_bayar = document.getElementById("bayar-tgl")?.value || undefined;
  try {
    const res = await apiFetch(`/api/operator/tenants/${tenantId}/invoice/${invId}/bayar`, {
      method: "POST",
      body: JSON.stringify({ metode_bayar, no_referensi, tgl_bayar }),
    });
    showToast(res.message || "Pembayaran dicatat.");
    await muatModalTagihan(tenantId);
    await muatKelolaIsp();
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function batalInvoiceIsp(tenantId, invId) {
  if (!confirm("Batalkan tagihan ini?")) return;
  try {
    await apiFetch(`/api/operator/tenants/${tenantId}/invoice/${invId}/batal`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    showToast("Tagihan dibatalkan.");
    await muatModalTagihan(tenantId);
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function simpanPaketIsp(id) {
  const paket_id = document.getElementById("ubah-paket-isp")?.value || null;
  if (!paket_id) return;
  try {
    await apiFetch(`/api/operator/tenants/${id}`, {
      method: "PUT",
      body: JSON.stringify({ paket_id }),
    });
    showToast("Paket ISP diperbarui.");
    await muatModalTagihan(id);
    await muatKelolaIsp();
  } catch (err) {
    showToast(err.message, "error");
  }
}

// ================= HAPUS ISP =================
function bukaHapusIsp(id) {
  const t = allIsp.find((x) => Number(x.id) === Number(id));
  if (!t) return;

  setModalSize("default");
  document.getElementById("universalModalTitle").textContent = "Hapus ISP Permanen";
  document.getElementById("universalModalBody").innerHTML = `
    <div class="alert alert-danger small mb-3">
      <i class="bi bi-exclamation-triangle-fill me-1"></i>
      Menghapus <strong>${escIsp(t.nama_isp)}</strong> akan menghapus SEMUA datanya:
      pengguna, pelanggan, tagihan, pembayaran, tiket, hotspot, OLT, dan pengaturan WA.
      <strong>Tindakan ini tidak bisa dibatalkan.</strong>
    </div>
    <div class="small text-muted-custom mb-3">
      Jika ISP hanya berhenti berlangganan sementara, gunakan <strong>Suspend</strong> agar datanya tetap tersimpan.
      Sebaiknya pastikan backup database terbaru sudah dibuat.
    </div>
    <label class="form-label small fw-600">
      Ketik <code class="mono-num">${escIsp(t.kode_isp)}</code> untuk konfirmasi
    </label>
    <input type="text" id="hapus-isp-konfirmasi" class="form-control mono-num mb-3"
      autocomplete="off" placeholder="${escIsp(t.kode_isp)}">
    <div class="d-flex justify-content-end gap-2">
      <button type="button" class="btn btn-subtle" data-bs-dismiss="modal">Batal</button>
      <button type="button" class="btn btn-rose-soft" onclick="konfirmasiHapusIsp(${id})">
        <i class="bi bi-trash3 me-1"></i>Hapus Permanen
      </button>
    </div>`;
  universalModal.show();
}

async function konfirmasiHapusIsp(id) {
  const kode = document.getElementById("hapus-isp-konfirmasi")?.value.trim() || "";
  try {
    const res = await apiFetch(`/api/operator/tenants/${id}`, {
      method: "DELETE",
      body: JSON.stringify({ kode_konfirmasi: kode }),
    });
    universalModal.hide();
    showToast(res.message || "ISP dihapus.");
    await muatKelolaIsp();
  } catch (err) {
    showToast(err.message, "error");
  }
}

// ================= TAMPILKAN & KIRIM KREDENSIAL =================
function tampilkanKredensialIsp({ judul, namaIsp, noHp, username, password }) {
  _kredensialTerakhir = { namaIsp, noHp, username, password };

  const titleEl = document.getElementById("universalModalTitle");
  const bodyEl = document.getElementById("universalModalBody");
  if (!titleEl || !bodyEl) return;

  setModalSize("default");
  titleEl.textContent = judul || "Kredensial ISP";

  bodyEl.innerHTML = `
    <div class="alert alert-warning small mb-3">
      <i class="bi bi-exclamation-triangle me-1"></i>
      Catat atau kirim sekarang. <strong>Password tidak bisa ditampilkan lagi.</strong>
    </div>

    <div class="bg-subtle-input rounded-3 p-3 mb-3">
      <div class="d-flex justify-content-between py-1 small">
        <span class="text-muted-custom">Nama ISP</span><strong>${escIsp(namaIsp || "-")}</strong>
      </div>
      <div class="d-flex justify-content-between py-1 small">
        <span class="text-muted-custom">Username</span><strong class="mono-num">${escIsp(username || "-")}</strong>
      </div>
      <div class="d-flex justify-content-between py-1 small">
        <span class="text-muted-custom">Password Awal</span><strong class="mono-num">${escIsp(password || "-")}</strong>
      </div>
      <div class="d-flex justify-content-between py-1 small">
        <span class="text-muted-custom">Alamat Aplikasi</span><strong class="mono-num">${escIsp(window.location.origin)}</strong>
      </div>
    </div>

    <div class="d-flex flex-wrap justify-content-end gap-2">
      <button type="button" class="btn btn-subtle" onclick="salinKredensialIsp()">
        <i class="bi bi-clipboard"></i> Salin
      </button>
      <button type="button" class="btn btn-excel" onclick="kirimKredensialWaIsp()">
        <i class="bi bi-whatsapp"></i> Kirim via WA
      </button>
      <button type="button" class="btn btn-primary-solid" data-bs-dismiss="modal">
        <i class="bi bi-check2"></i> Selesai
      </button>
    </div>`;

  universalModal.show();
}

function teksKredensialIsp() {
  const k = _kredensialTerakhir || {};
  return (
    `Halo ${k.namaIsp || ""},\n\n` +
    `Akun ISP Anda di aplikasi manajemen jaringan sudah dibuat.\n\n` +
    `Alamat: ${window.location.origin}\n` +
    `Username: ${k.username || ""}\n` +
    `Password awal: ${k.password || ""}\n\n` +
    `Demi keamanan, segera ganti password setelah login pertama.\n` +
    `Terima kasih.`
  );
}

function salinKredensialIsp() {
  const teks = teksKredensialIsp();
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard
      .writeText(teks)
      .then(() => showToast("Kredensial disalin."))
      .catch(() => showToast("Gagal menyalin. Salin manual ya.", "error"));
  } else {
    const ta = document.createElement("textarea");
    ta.value = teks;
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
      showToast("Kredensial disalin.");
    } catch (_) {
      showToast("Gagal menyalin. Salin manual ya.", "error");
    }
    ta.remove();
  }
}

function kirimKredensialWaIsp() {
  const k = _kredensialTerakhir || {};
  let no = String(k.noHp || "").replace(/[^0-9]/g, "");
  if (no.startsWith("0")) no = "62" + no.slice(1);
  if (!no) return showToast("Nomor WhatsApp ISP tidak tersedia.", "warning");
  window.open(`https://wa.me/${no}?text=${encodeURIComponent(teksKredensialIsp())}`, "_blank");
}

window.initKelolaIspPage = initKelolaIspPage;
window.muatKelolaIsp = muatKelolaIsp;
window.renderTabelIsp = renderTabelIsp;
window.bukaFormIspBaru = bukaFormIspBaru;
window.simpanIspBaru = simpanIspBaru;
window.perpanjangIsp = perpanjangIsp;
window.ubahStatusIsp = ubahStatusIsp;
window.resetPasswordIsp = resetPasswordIsp;
window.salinKredensialIsp = salinKredensialIsp;
window.kirimKredensialWaIsp = kirimKredensialWaIsp;
window.bukaModalTagihanIsp = bukaModalTagihanIsp;
window.buatInvoiceIsp = buatInvoiceIsp;
window.bukaFormBayarIsp = bukaFormBayarIsp;
window.bayarInvoiceIsp = bayarInvoiceIsp;
window.batalInvoiceIsp = batalInvoiceIsp;
window.bukaHapusIsp = bukaHapusIsp;
window.konfirmasiHapusIsp = konfirmasiHapusIsp;
window.onPaketIspChange = onPaketIspChange;
window.simpanPaketIsp = simpanPaketIsp;
window.muatPermohonanIsp = muatPermohonanIsp;
window.setujuiPermohonanIsp = setujuiPermohonanIsp;
window.tolakPermohonanIsp = tolakPermohonanIsp;
window.hapusPermohonanIsp = hapusPermohonanIsp;
window.bersihkanPermohonanIsp = bersihkanPermohonanIsp;
window.salinTautanIsp = salinTautanIsp;
