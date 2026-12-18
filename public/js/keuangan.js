// File: public/js/keuangan.js (MODUL BUKU KAS, REKAP BILLING & PIUTANG/HUTANG)

let listCashflow = [];
let listPiutang = [];
let keuSummary = {
  total_masuk: 0,
  total_keluar: 0,
  saldo_bersih: 0,
  total_piutang: 0,
  total_hutang: 0,
  hotspot_masuk: 0,
  hotspot_keluar: 0,
};
let activeKeuTab = "cashflow";

// State Pagination Cashflow & Piutang
let cfCurrentPage = 1;
let cfPageSize = 25;
let pkCurrentPage = 1;
let pkPageSize = 25;

const KATEGORI_CASHFLOW_MAP = {
  MASUK: ["Pembayaran Tagihan Bulanan", "Biaya Pasang Baru (PSB)", "Penjualan Perangkat / Router", "Setoran Voucher / Hotspot", "Pelunasan Piutang Debitur", "Modal / Pemasukan Lainnya"],
  KELUAR: [
    "Bandwidth Upstream / Metro",
    "Belanja Material FO (Kabel, ODP, Closure)",
    "Pembelian Modem ONT / Router",
    "Gaji & Uang Makan Teknisi / Admin",
    "Operasional (Listrik, BBM, Sewa Tiang)",
    "Pembayaran Hutang Kreditur / Vendor",
    "Pengeluaran Lainnya",
  ],
};

function _keuRp(n) {
  if (typeof rupiah === "function") return rupiah(n);
  return "Rp " + (Number(n) || 0).toLocaleString("id-ID");
}

function _keuEsc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function _keuTglIndo(isoStr) {
  if (!isoStr || isoStr === "-") return "-";
  const clean = String(isoStr).slice(0, 10);
  const parts = clean.split("-");
  if (parts.length !== 3) return clean;
  const bulan = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
  const idx = parseInt(parts[1], 10) - 1;
  return `${parts[2]} ${bulan[idx] || parts[1]} ${parts[0]}`;
}

function _keuCleanWA(hp) {
  let num = String(hp || "").replace(/[^0-9]/g, "");
  if (num.startsWith("0")) num = "62" + num.slice(1);
  return num;
}

function _normJenisCf(j) {
  const up = String(j || "").toUpperCase();
  if (up === "MASUK" || up === "PEMASUKAN") return "MASUK";
  return "KELUAR";
}

function _normTipePk(t) {
  const up = String(t || "").toUpperCase();
  if (up.includes("KREDITUR") || up.includes("HUTANG")) return "KREDITUR";
  return "DEBITUR";
}

// ==========================================
// INISIALISASI & NAVIGASI TAB
// ==========================================
async function loadKeuangan() {
  const elBulan = document.getElementById("cf-filter-bulan");
  if (elBulan && !elBulan.dataset.initialized) {
    elBulan.value = new Date().toISOString().slice(0, 7);
    elBulan.dataset.initialized = "true";
  }
  await refreshSemuaKeuangan();
}

async function refreshSemuaKeuangan() {
  await Promise.all([loadCashflow(), loadPiutang()]);
}

function pindahTabKeuangan(tab) {
  activeKeuTab = tab;
  document.getElementById("tab-btn-cashflow")?.classList.toggle("active", tab === "cashflow");
  document.getElementById("tab-btn-piutang")?.classList.toggle("active", tab === "piutang");
  document.getElementById("tab-btn-laporan")?.classList.toggle("active", tab === "laporan");
  document.getElementById("panel-keu-cashflow")?.classList.toggle("d-none", tab !== "cashflow");
  document.getElementById("panel-keu-piutang")?.classList.toggle("d-none", tab !== "piutang");
  document.getElementById("panel-keu-laporan")?.classList.toggle("d-none", tab !== "laporan");

  const btnLabel = document.getElementById("btn-primary-keu-label");
  const btnPrimary = document.getElementById("btn-primary-keu-add");
  if (btnPrimary) btnPrimary.classList.toggle("d-none", tab === "laporan");
  if (btnLabel) {
    btnLabel.textContent = tab === "cashflow" ? "Catat Transaksi Kas" : "Tambah Debitur / Kreditur";
  }
  closeInlineForm("keuangan-form-container");

  if (tab === "laporan") muatLaporanPeriodik();
}

// ================= LAPORAN PERIODIK =================
let _laporanTerakhir = null;

function fmtRupiahLap(n) {
  return "Rp " + Number(n || 0).toLocaleString("id-ID");
}

function labelBulanLap(periode) {
  const [th, bl] = String(periode).split("-").map(Number);
  if (!th || !bl) return periode;
  return new Date(Date.UTC(th, bl - 1, 1)).toLocaleDateString("id-ID", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

async function muatLaporanPeriodik() {
  const wadah = document.getElementById("lap-ringkasan");
  if (!wadah) return;

  const elPeriode = document.getElementById("lap-periode");
  if (elPeriode && !elPeriode.value) {
    const now = new Date();
    elPeriode.value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  }
  const periode = elPeriode?.value || "";

  const sub = document.getElementById("lap-subjudul");
  if (sub) sub.textContent = `Periode ${labelBulanLap(periode)}`;

  try {
    const res = await apiFetch(`/api/billing/keuangan/laporan?periode=${encodeURIComponent(periode)}`);
    _laporanTerakhir = res;

    const kartu = (label, nilai, kelas, ket) => `
      <div class="col-6 col-md-4 col-xl-3">
        <div class="p-2 rounded-3 border h-100">
          <div class="small text-muted-custom">${label}</div>
          <div class="fw-800 mono-num ${kelas || ""}">${nilai}</div>
          ${ket ? `<div class="small text-muted-custom">${ket}</div>` : ""}
        </div>
      </div>`;

    wadah.innerHTML = `
      <div class="row g-2">
        ${kartu("Pendapatan", fmtRupiahLap(res.kas?.masuk), "text-emerald")}
        ${kartu("Pengeluaran", fmtRupiahLap(res.kas?.keluar), "text-rose")}
        ${kartu("Laba Bersih", fmtRupiahLap(res.kas?.laba_bersih), Number(res.kas?.laba_bersih) >= 0 ? "text-primary" : "text-rose")}
        ${kartu("Tingkat Penagihan", `${res.billing?.tingkat_penagihan || 0}%`, "text-primary", `${res.billing?.lunas || 0} lunas / ${res.billing?.belum || 0} belum`)}
        ${kartu("Pelanggan Baru", res.pelanggan_baru || 0, "", "terpasang periode ini")}
        ${kartu("Tiket Gangguan", res.tiket?.total || 0, "", `${res.tiket?.selesai || 0} selesai`)}
        ${kartu("Tiket Tepat SLA", res.tiket?.tepat_waktu || 0, "text-emerald", `${res.tiket?.terlambat || 0} terlambat`)}
        ${kartu("Piutang / Hutang", fmtRupiahLap((res.piutang?.total_piutang || 0) - (res.piutang?.total_hutang || 0)), "", `Piutang ${fmtRupiahLap(res.piutang?.total_piutang)} • Hutang ${fmtRupiahLap(res.piutang?.total_hutang)}`)}
      </div>`;

    muatArsipLaporan();
  } catch (err) {
    wadah.innerHTML = `<div class="small text-rose">Gagal memuat laporan: ${String(err.message || "").replace(/</g, "&lt;")}</div>`;
  }
}

async function muatArsipLaporan() {
  const tbody = document.getElementById("lap-tbody-arsip");
  if (!tbody) return;
  try {
    const res = await apiFetch("/api/billing/keuangan/laporan/arsip");
    const list = Array.isArray(res.data) ? res.data : [];
    tbody.innerHTML =
      list
        .map(
          (x) => `<tr>
            <td class="small fw-700">${String(x.label || "-").replace(/</g, "&lt;")}</td>
            <td class="small mono-num">${x.created_at ? new Date(x.created_at).toLocaleString("id-ID") : "-"}</td>
            <td class="small">${String(x.dibuat_oleh || "-").replace(/</g, "&lt;")}</td>
            <td class="text-end">
              <button class="btn btn-sm btn-subtle" onclick="bukaArsipLaporan(${x.id})" title="Lihat laporan">
                <i class="bi bi-eye"></i>
              </button>
              <button class="btn btn-sm btn-subtle" onclick="hapusArsipLaporan(${x.id})" title="Hapus arsip">
                <i class="bi bi-trash3 text-danger"></i>
              </button>
            </td>
          </tr>`
        )
        .join("") ||
      `<tr class="empty-row"><td colspan="4" class="text-center text-muted-custom py-3">Belum ada laporan tersimpan.</td></tr>`;
  } catch (_) {
    tbody.innerHTML = `<tr class="empty-row"><td colspan="4" class="text-center text-muted-custom py-3">Gagal memuat arsip.</td></tr>`;
  }
}

async function bukaArsipLaporan(id) {
  try {
    const res = await apiFetch(`/api/billing/keuangan/laporan/arsip/${id}`);
    const d = res.data;
    const isi = d.isi || {};
    cetakHtmlLaporan(isi, `${d.label} (arsip ${new Date(d.created_at).toLocaleDateString("id-ID")})`);
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function hapusArsipLaporan(id) {
  if (!confirm("Hapus arsip laporan ini? Tindakan tidak dapat dibatalkan.")) return;
  try {
    const res = await apiFetch(`/api/billing/keuangan/laporan/arsip/${id}`, { method: "DELETE" });
    showToast(res.message || "Arsip dihapus.");
    muatArsipLaporan();
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function arsipkanLaporanPeriodik() {
  if (!_laporanTerakhir) {
    return showToast("Muat laporan terlebih dahulu.", "warning");
  }
  const label = labelBulanLap(_laporanTerakhir.periode?.dari || "") || _laporanTerakhir.periode?.label || "Laporan";
  try {
    const res = await apiFetch("/api/billing/keuangan/laporan/arsip", {
      method: "POST",
      body: JSON.stringify({ label, data: _laporanTerakhir }),
    });
    showToast(res.message || "Laporan disimpan ke arsip.");
    muatArsipLaporan();
  } catch (err) {
    showToast(err.message, "error");
  }
}

function cetakHtmlLaporan(data, judul) {
  const brand = typeof brandInfo === "function" ? brandInfo() : { namaIsp: "Pandawa Network Solution", alamat: "" };
  const p = data.periode || {};
  const k = data.kas || {};
  const b = data.billing || {};
  const t = data.tiket || {};
  const pi = data.piutang || {};

  const baris = [
    ["Pendapatan (Kas Masuk)", fmtRupiahLap(k.masuk)],
    ["Pengeluaran (Kas Keluar)", fmtRupiahLap(k.keluar)],
    ["Laba Bersih", fmtRupiahLap(k.laba_bersih)],
    ["Jumlah Transaksi Kas", String(k.jumlah_transaksi || 0)],
    ["Tagihan Lunas", `${b.lunas || 0} (${fmtRupiahLap(b.nilai_lunas)})`],
    ["Tagihan Belum Bayar", `${b.belum || 0} (${fmtRupiahLap(b.nilai_belum)})`],
    ["Pelanggan Terisolir", String(b.isolir || 0)],
    ["Tingkat Penagihan", `${b.tingkat_penagihan || 0}%`],
    ["Pelanggan Baru", String(data.pelanggan_baru || 0)],
    ["Tiket Gangguan", `${t.total || 0} (selesai ${t.selesai || 0})`],
    ["Tiket Tepat SLA", String(t.tepat_waktu || 0)],
    ["Tiket Terlambat SLA", String(t.terlambat || 0)],
    ["Total Piutang", fmtRupiahLap(pi.total_piutang)],
    ["Total Hutang", fmtRupiahLap(pi.total_hutang)],
  ];

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Laporan ${judul}</title>
  <style>
    body { font-family: Arial, sans-serif; color:#0f172a; padding: 18px; }
    h1 { font-size: 16px; margin: 0; }
    h2 { font-size: 13px; margin: 3px 0 12px; color:#475569; font-weight: 600; }
    table { width:100%; border-collapse: collapse; font-size: 12px; }
    td { padding: 6px 4px; border-bottom: 1px solid #e2e8f0; }
    td:last-child { text-align: right; font-weight: 700; }
    .foot { margin-top: 14px; font-size: 10px; color:#64748b; }
    @page { size: A4; margin: 12mm; }
  </style></head><body>
    <h1>${String(brand.namaIsp || "").toUpperCase()}</h1>
    <h2>Laporan Periodik Usaha — ${judul}</h2>
    <table>${baris.map(([a, v]) => `<tr><td>${a}</td><td>${v}</td></tr>`).join("")}</table>
    <div class="foot">Dicetak ${new Date().toLocaleString("id-ID")}${brand.alamat ? " • " + brand.alamat : ""}</div>
  </body></html>`;

  const w = window.open("", "_blank");
  if (!w) return showToast("Popup diblokir. Izinkan popup untuk mencetak.", "warning");
  w.document.write(html);
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 400);
}

function cetakLaporanPeriodik() {
  if (!_laporanTerakhir) return showToast("Muat laporan terlebih dahulu.", "warning");
  cetakHtmlLaporan(_laporanTerakhir, labelBulanLap(_laporanTerakhir.periode?.label || ""));
}

window.muatLaporanPeriodik = muatLaporanPeriodik;
window.muatArsipLaporan = muatArsipLaporan;
window.arsipkanLaporanPeriodik = arsipkanLaporanPeriodik;
window.cetakLaporanPeriodik = cetakLaporanPeriodik;
window.bukaArsipLaporan = bukaArsipLaporan;
window.hapusArsipLaporan = hapusArsipLaporan;

function handlePrimaryKeuAction() {
  if (activeKeuTab === "piutang") {
    openPiutangForm();
  } else {
    openCashflowForm();
  }
}

function updateStatistikKeuangan() {
  const elBulan = document.getElementById("cf-filter-bulan");
  const periodeVal = elBulan ? elBulan.value : "";

  const elPeriodeLabel = document.getElementById("stat-keu-periode-label");
  if (elPeriodeLabel) {
    elPeriodeLabel.textContent = periodeVal ? `(${periodeVal})` : "(Semua Periode)";
  }

  const elMasuk = document.getElementById("stat-keu-masuk");
  const elKeluar = document.getElementById("stat-keu-keluar");
  const elSaldo = document.getElementById("stat-keu-saldo");
  const elPiutang = document.getElementById("stat-keu-piutang");
  const elHutang = document.getElementById("stat-keu-hutang");

  if (elMasuk) elMasuk.textContent = _keuRp(keuSummary.total_masuk);
  if (elKeluar) elKeluar.textContent = _keuRp(keuSummary.total_keluar);
  if (elSaldo) elSaldo.textContent = _keuRp(keuSummary.saldo_bersih);
  if (elPiutang) elPiutang.textContent = "Piutang: " + _keuRp(keuSummary.total_piutang);
  if (elHutang) elHutang.textContent = "Hutang: " + _keuRp(keuSummary.total_hutang);

  const elKonsolPeriode = document.getElementById("stat-keu-konsolidasi-periode");
  const elKonsolFtth = document.getElementById("stat-keu-konsol-ftth");
  const elKonsolHotspot = document.getElementById("stat-keu-konsol-hotspot");
  const elKonsolKeluar = document.getElementById("stat-keu-konsol-keluar");
  const elKonsolNet = document.getElementById("stat-keu-konsol-net");

  const totalKeluarGabungan = keuSummary.total_keluar + keuSummary.hotspot_keluar;
  const profitBersihGabungan = keuSummary.total_masuk + keuSummary.hotspot_masuk - totalKeluarGabungan;

  if (elKonsolPeriode) elKonsolPeriode.textContent = periodeVal ? `(${periodeVal})` : "(Semua Periode)";
  if (elKonsolFtth) elKonsolFtth.textContent = _keuRp(keuSummary.total_masuk);
  if (elKonsolHotspot) elKonsolHotspot.textContent = _keuRp(keuSummary.hotspot_masuk);
  if (elKonsolKeluar) elKonsolKeluar.textContent = _keuRp(totalKeluarGabungan);
  if (elKonsolNet) {
    elKonsolNet.textContent = _keuRp(profitBersihGabungan);
    elKonsolNet.className = `fw-800 mono-num fs-4 ${profitBersihGabungan >= 0 ? "text-emerald" : "text-rose"}`;
  }
}

// ==========================================
// 1. LOGIKA CASHFLOW (MUTASI KAS)
// ==========================================
async function loadCashflow() {
  try {
    cfCurrentPage = 1;
    const bulan = document.getElementById("cf-filter-bulan")?.value || "";
    const qs = bulan ? `?bulan=${encodeURIComponent(bulan)}` : "";
    const res = await apiFetch(`/api/billing/keuangan/cashflow${qs}`);
    listCashflow = res.data || res.cashflow || (Array.isArray(res) ? res : []);

    if (res.summary) {
      keuSummary.total_masuk = Number(res.summary.total_masuk) || 0;
      keuSummary.total_keluar = Number(res.summary.total_keluar) || 0;
      keuSummary.saldo_bersih = Number(res.summary.saldo_bersih) || 0;
    } else {
      let m = 0,
        k = 0;
      listCashflow.forEach((c) => {
        const nom = Number(c.nominal) || 0;
        if (_normJenisCf(c.jenis) === "MASUK") m += nom;
        else k += nom;
      });
      keuSummary.total_masuk = m;
      keuSummary.total_keluar = k;
      keuSummary.saldo_bersih = m - k;
    }
    let hsMasuk = 0;
    let hsKeluar = 0;
    try {
      const resHs = await apiFetch(`/api/hotspot/cashflow${qs}`);
      const listHs = resHs.data || resHs.cashflow || (Array.isArray(resHs) ? resHs : []);
      listHs.forEach((h) => {
        const tglH = String(h.tanggal || h.created_at || "").slice(0, 7);
        if (bulan && tglH && tglH !== bulan) return;
        const nomH = Number(h.nominal) || 0;
        if (_normJenisCf(h.jenis) === "MASUK") hsMasuk += nomH;
        else hsKeluar += nomH;
      });
    } catch (_) {
      // Abaikan secara aman jika modul hotspot belum memiliki transaksi
    }
    keuSummary.hotspot_masuk = hsMasuk;
    keuSummary.hotspot_keluar = hsKeluar;

    updateStatistikKeuangan();
    renderTabelCashflow();
  } catch (err) {
    showToast(err.message, "error");
  }
}

function handleCfFilterChange() {
  cfCurrentPage = 1;
  renderTabelCashflow();
}

function changeCfPageSize(val) {
  cfPageSize = parseInt(val, 10) || 25;
  cfCurrentPage = 1;
  renderTabelCashflow();
}

function goToCfPage(page) {
  cfCurrentPage = page;
  renderTabelCashflow();
  const panelEl = document.getElementById("panel-keu-cashflow");
  if (panelEl) panelEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function renderCfPagination(totalItems, totalPages, startIdx, endIdx) {
  const infoEl = document.getElementById("cf-page-info");
  const ctrlEl = document.getElementById("cf-pagination-controls");

  if (infoEl) {
    infoEl.textContent = totalItems === 0 ? "Menampilkan 0–0 dari 0 transaksi" : `Menampilkan ${startIdx + 1}–${endIdx} dari ${totalItems} transaksi`;
  }

  if (!ctrlEl) return;
  if (totalPages <= 1) {
    ctrlEl.innerHTML = "";
    return;
  }

  let html = `
    <button type="button" class="btn btn-page-nav" title="Halaman Sebelumnya" ${cfCurrentPage <= 1 ? "disabled" : ""}
      onclick="goToCfPage(${cfCurrentPage - 1})">
      <i class="bi bi-chevron-left"></i>
    </button>`;

  const maxVisible = 5;
  let startPage = Math.max(1, cfCurrentPage - Math.floor(maxVisible / 2));
  let endPage = Math.min(totalPages, startPage + maxVisible - 1);
  if (endPage - startPage + 1 < maxVisible) {
    startPage = Math.max(1, endPage - maxVisible + 1);
  }

  if (startPage > 1) {
    html += `<button type="button" class="btn btn-page-nav mono-num" onclick="goToCfPage(1)">1</button>`;
    if (startPage > 2) html += `<span class="px-1 text-muted-custom">…</span>`;
  }

  for (let p = startPage; p <= endPage; p++) {
    html += `
      <button type="button" class="btn btn-page-nav mono-num ${p === cfCurrentPage ? "active" : ""}"
        onclick="goToCfPage(${p})">${p}</button>`;
  }

  if (endPage < totalPages) {
    if (endPage < totalPages - 1) html += `<span class="px-1 text-muted-custom">…</span>`;
    html += `<button type="button" class="btn btn-page-nav mono-num" onclick="goToCfPage(${totalPages})">${totalPages}</button>`;
  }

  html += `
    <button type="button" class="btn btn-page-nav" title="Halaman Berikutnya" ${cfCurrentPage >= totalPages ? "disabled" : ""}
      onclick="goToCfPage(${cfCurrentPage + 1})">
      <i class="bi bi-chevron-right"></i>
    </button>`;

  ctrlEl.innerHTML = html;
}

function getFilteredCashflow() {
  const fJenis = document.getElementById("cf-filter-jenis")?.value || "ALL";
  const fSumber = document.getElementById("cf-filter-sumber")?.value || "ALL";
  const key = (document.getElementById("cf-search")?.value || "").toLowerCase().trim();

  return listCashflow.filter((c) => {
    const jenisNorm = _normJenisCf(c.jenis);
    const sumberNorm = String(c.sumber || "MANUAL").toUpperCase();
    const mJenis = fJenis === "ALL" || jenisNorm === fJenis;
    const mSumber = fSumber === "ALL" || sumberNorm === fSumber;
    const mKey =
      !key ||
      String(c.kode_trx || "")
        .toLowerCase()
        .includes(key) ||
      String(c.kategori || "")
        .toLowerCase()
        .includes(key) ||
      String(c.keterangan || "")
        .toLowerCase()
        .includes(key) ||
      String(c.no_referensi || "")
        .toLowerCase()
        .includes(key) ||
      String(c.pic_admin || "")
        .toLowerCase()
        .includes(key);
    return mJenis && mSumber && mKey;
  });
}

function renderTabelCashflow() {
  const tbody = document.getElementById("cashflow-tbody");
  if (!tbody) return;

  const rows = getFilteredCashflow();
  const infoBadge = document.getElementById("info-jumlah-cf");
  if (infoBadge) infoBadge.textContent = `${rows.length} transaksi`;

  // Hitung batas halaman aktif
  const totalItems = rows.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / cfPageSize));
  if (cfCurrentPage > totalPages) cfCurrentPage = totalPages;
  if (cfCurrentPage < 1) cfCurrentPage = 1;

  const startIdx = (cfCurrentPage - 1) * cfPageSize;
  const endIdx = Math.min(startIdx + cfPageSize, totalItems);
  const pageRows = rows.slice(startIdx, endIdx);

  if (pageRows.length === 0) {
    tbody.innerHTML = '<tr class="empty-row"><td colspan="6" class="text-center py-4 text-muted-custom">Belum ada catatan mutasi kas pada filter ini.</td></tr>';
    renderCfPagination(0, 1, 0, 0);
    return;
  }

  tbody.innerHTML = pageRows
    .map((c) => {
      const isMasuk = _normJenisCf(c.jenis) === "MASUK";
      const isRekapBilling = String(c.sumber || "").toUpperCase() === "BILLING_REKAP";
      const tglIso = String(c.tanggal || "").slice(0, 10);

      const arusBadge = isMasuk ? '<span class="status-badge online"><i class="bi bi-plus-circle-fill"></i> Masuk</span>' : '<span class="status-badge offline"><i class="bi bi-dash-circle-fill"></i> Keluar</span>';

      const sumberBadge = isRekapBilling
        ? '<span class="badge-infra-odc ms-1"><i class="bi bi-lightning-charge-fill"></i> Auto-Rekap Billing</span>'
        : String(c.sumber || "").toUpperCase() === "PIUTANG"
          ? '<span class="badge-infra-server ms-1">Piutang/Hutang</span>'
          : "";

      const refHtml = c.no_referensi && c.no_referensi !== "-" ? `<span class="badge bg-subtle text-muted-custom border mono-num ms-1">#${_keuEsc(c.no_referensi)}</span>` : "";

      const nomText = `${isMasuk ? "+ " : "- "}${_keuRp(c.nominal)}`;

      return `
      <tr>
        <td class="mob-card-head">
          <div class="d-flex align-items-center justify-content-between gap-2">
            <div>
              <div class="fw-700 mono-num">${_keuTglIndo(tglIso)}</div>
              <div class="small text-muted-custom mono-num">${_keuEsc(c.kode_trx || "-")}</div>
            </div>
            <div class="d-lg-none">${arusBadge}</div>
          </div>
        </td>
        <td data-label="Arus & Kategori">
          <div class="d-none d-lg-inline-block mb-1">${arusBadge}</div>
          <div class="fw-700 small">${_keuEsc(c.kategori || "-")} ${sumberBadge}</div>
        </td>
        <td class="mob-span-2" data-label="Uraian Transaksi">
          <span class="fw-500">${_keuEsc(c.keterangan || "-")}</span>
          ${refHtml}
        </td>
        <td data-label="Metode & PIC">
          <div class="small fw-600"><i class="bi bi-credit-card text-muted-custom me-1"></i>${_keuEsc(c.metode_bayar || "Transfer Bank")}</div>
          <div class="small text-muted-custom"><i class="bi bi-person me-1"></i>${_keuEsc(c.pic_admin || "-")}</div>
        </td>
        <td class="text-lg-end mono-num fw-800 ${isMasuk ? "text-emerald" : "text-rose"}" data-label="Nominal">
          ${nomText}
        </td>
        <td class="mob-card-actions text-lg-end">
          <div class="mob-btn-group d-inline-flex gap-1">
            ${
              isRekapBilling
                ? `<button type="button" class="btn btn-act-maps btn-act-icon" title="Info Rekap" onclick="lihatInfoRekapBilling('${_keuEsc(tglIso)}', '${_keuEsc(c.metode_bayar || "")}')">
                     <i class="bi bi-info-circle"></i><span class="d-lg-none">Info Rekap</span>
                   </button>`
                : `<button type="button" class="btn btn-act-edit btn-act-icon" title="Edit Cashflow" onclick="openCashflowForm(${c.id})">
                     <i class="bi bi-pencil-square"></i><span class="d-lg-none">Edit</span>
                   </button>`
            }
            <button type="button" class="btn btn-act-del btn-act-icon" title="Hapus Cashflow" onclick="hapusCashflow(${c.id}, '${_keuEsc(c.kode_trx || "")}')">
              <i class="bi bi-trash3"></i><span class="d-lg-none">Hapus</span>
            </button>
          </div>
        </td>
      </tr>`;
    })
    .join("");

  renderCfPagination(totalItems, totalPages, startIdx, endIdx);
}

function updateKategoriCashflowOptions(selectedKat = "") {
  const jenis = document.getElementById("cf-jenis")?.value || "KELUAR";
  const sel = document.getElementById("cf-kategori");
  if (!sel) return;

  const list = KATEGORI_CASHFLOW_MAP[jenis] || [];
  sel.innerHTML = list.map((k) => `<option value="${_keuEsc(k)}">${_keuEsc(k)}</option>`).join("");

  if (selectedKat) {
    if (!list.includes(selectedKat)) {
      sel.innerHTML += `<option value="${_keuEsc(selectedKat)}">${_keuEsc(selectedKat)}</option>`;
    }
    sel.value = selectedKat;
  }
}

function openCashflowForm(editId = null) {
  const container = document.getElementById("keuangan-form-container");
  if (!container) return;

  const item = editId ? listCashflow.find((x) => Number(x.id) === Number(editId)) : null;
  const isEdit = Boolean(item);
  const defaultTgl = item ? String(item.tanggal || "").slice(0, 10) : new Date().toISOString().slice(0, 10);
  const defaultJenis = item ? _normJenisCf(item.jenis) : "KELUAR";
  const defaultUser = document.getElementById("user-display-name")?.textContent?.trim() || "Admin";

  container.innerHTML = `
    <div class="inline-form-card">
      <div class="inline-form-header">
        <h6 class="inline-form-title">
          <i class="bi ${isEdit ? "bi-pencil-square" : "bi-plus-circle-fill"} me-1"></i>
          ${isEdit ? `Edit Transaksi Kas (${_keuEsc(item.kode_trx || "")})` : "Catat Transaksi Kas Baru"}
        </h6>
        <button type="button" class="btn-close-inline" title="Tutup" aria-label="Tutup" onclick="closeInlineForm('keuangan-form-container')">
          <i class="bi bi-x-lg me-1"></i><span class="d-none d-sm-inline">Tutup</span>
        </button>
      </div>

      <form id="form-cf" class="psb-unified-form">
        <input type="hidden" id="cf-id" value="${isEdit ? item.id : ""}">

        <div class="row g-3 mb-3">
          <div class="col-12 col-md-4 col-lg-3">
            <label class="form-label small fw-600">Tanggal Transaksi <span class="text-danger">*</span></label>
            <div class="input-group psb-input-group">
              <span class="input-group-text"><i class="bi bi-calendar-event"></i></span>
              <input type="date" id="cf-tanggal" class="form-control mono-num" value="${defaultTgl}" required>
            </div>
          </div>

          <div class="col-12 col-md-4 col-lg-3">
            <label class="form-label small fw-600">Arus Kas (Jenis) <span class="text-danger">*</span></label>
            <div class="input-group psb-input-group">
              <span class="input-group-text"><i class="bi bi-arrow-down-up"></i></span>
              <select id="cf-jenis" class="form-select" onchange="updateKategoriCashflowOptions()" required>
                <option value="KELUAR" ${defaultJenis === "KELUAR" ? "selected" : ""}>Pengeluaran (Cash Out -)</option>
                <option value="MASUK" ${defaultJenis === "MASUK" ? "selected" : ""}>Pemasukan (Cash In +)</option>
              </select>
            </div>
          </div>

          <div class="col-12 col-md-4 col-lg-3">
            <label class="form-label small fw-600">Kategori Akun <span class="text-danger">*</span></label>
            <div class="input-group psb-input-group">
              <span class="input-group-text"><i class="bi bi-tags"></i></span>
              <select id="cf-kategori" class="form-select" required></select>
            </div>
          </div>

          <div class="col-12 col-md-4 col-lg-3">
            <label class="form-label small fw-600">Nominal (Rp) <span class="text-danger">*</span></label>
            <div class="input-group psb-input-group">
              <span class="input-group-text"><i class="bi bi-cash-stack"></i></span>
              <input type="number" id="cf-nominal" class="form-control mono-num" min="1"
                placeholder="Contoh: 500000" value="${isEdit ? Number(item.nominal) : ""}" required>
            </div>
          </div>

          <div class="col-12 col-md-4 col-lg-3">
            <label class="form-label small fw-600">Metode Pembayaran <span class="text-danger">*</span></label>
            <div class="input-group psb-input-group">
              <span class="input-group-text"><i class="bi bi-credit-card-2-front"></i></span>
              <select id="cf-metode" class="form-select" required>
                <option value="Transfer Bank" ${item?.metode_bayar === "Transfer Bank" ? "selected" : ""}>Transfer Bank</option>
                <option value="Tunai / Kas" ${item?.metode_bayar === "Tunai / Kas" ? "selected" : ""}>Tunai / Kas Laci</option>
                <option value="QRIS / E-Wallet" ${item?.metode_bayar === "QRIS / E-Wallet" ? "selected" : ""}>QRIS / E-Wallet</option>
              </select>
            </div>
          </div>

          <div class="col-12 col-md-4 col-lg-3">
            <label class="form-label small fw-600">No. Referensi / Nota</label>
            <div class="input-group psb-input-group">
              <span class="input-group-text"><i class="bi bi-hash"></i></span>
              <input type="text" id="cf-ref" class="form-control"
                placeholder="INV-001 / Bukti TF"
                value="${isEdit && item.no_referensi !== "-" ? _keuEsc(item.no_referensi) : ""}">
            </div>
          </div>

          <div class="col-12 col-md-8 col-lg-4">
            <label class="form-label small fw-600">Uraian / Keterangan Transaksi <span class="text-danger">*</span></label>
            <div class="input-group psb-input-group">
              <span class="input-group-text"><i class="bi bi-card-text"></i></span>
              <input type="text" id="cf-keterangan" class="form-control"
                placeholder="Contoh: Pembayaran Bandwidth Upstream Bulan Ini"
                value="${isEdit ? _keuEsc(item.keterangan || "") : ""}" required>
            </div>
          </div>

          <div class="col-12 col-md-4 col-lg-2">
            <label class="form-label small fw-600">PIC / Admin</label>
            <div class="input-group psb-input-group">
              <span class="input-group-text"><i class="bi bi-person-badge"></i></span>
              <input type="text" id="cf-pic" class="form-control"
                placeholder="Nama PIC"
                value="${isEdit ? _keuEsc(item.pic_admin !== "-" ? item.pic_admin : defaultUser) : _keuEsc(defaultUser)}">
            </div>
          </div>
        </div>

        <div class="d-flex flex-wrap gap-2 pt-2 border-top-subtle">
          <button type="submit" class="btn btn-primary-solid" id="btn-submit-cf">
            <i class="bi bi-floppy-fill"></i>
            <span>${isEdit ? "Simpan Perubahan" : "Simpan Transaksi"}</span>
          </button>
          <button type="button" class="btn btn-subtle px-3" onclick="closeInlineForm('keuangan-form-container')">
            Batal
          </button>
        </div>
      </form>
    </div>`;

  updateKategoriCashflowOptions(isEdit ? item.kategori : "");
  container.scrollIntoView({ behavior: "smooth", block: "nearest" });

  document.getElementById("form-cf").onsubmit = async (e) => {
    e.preventDefault();
    const btn = document.getElementById("btn-submit-cf");
    const origHtml = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span> Menyimpan...';

    const payload = {
      tanggal: document.getElementById("cf-tanggal").value,
      jenis: document.getElementById("cf-jenis").value,
      kategori: document.getElementById("cf-kategori").value,
      nominal: Number(document.getElementById("cf-nominal").value),
      metode_bayar: document.getElementById("cf-metode").value,
      no_referensi: document.getElementById("cf-ref").value.trim() || "-",
      keterangan: document.getElementById("cf-keterangan").value.trim(),
      pic_admin: document.getElementById("cf-pic").value.trim() || defaultUser,
    };

    try {
      const id = document.getElementById("cf-id").value;
      if (id) {
        await apiFetch(`/api/billing/keuangan/cashflow/${id}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
        showToast("Transaksi kas berhasil diperbarui");
      } else {
        await apiFetch("/api/billing/keuangan/cashflow", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        showToast("Transaksi kas berhasil dicatat");
      }
      closeInlineForm("keuangan-form-container");
      await loadCashflow();
    } catch (err) {
      btn.disabled = false;
      btn.innerHTML = origHtml;
      showToast(err.message, "error");
    }
  };
}

async function hapusCashflow(id, kode) {
  if (!confirm(`Hapus catatan transaksi kas ${kode || "#" + id}?`)) return;
  try {
    await apiFetch(`/api/billing/keuangan/cashflow/${id}`, { method: "DELETE" });
    showToast("Catatan transaksi kas dihapus");
    await loadCashflow();
  } catch (err) {
    showToast(err.message, "error");
  }
}

function lihatInfoRekapBilling(tgl, metode) {
  showToast(`Baris ini adalah gabungan otomatis pelunasan tagihan Billing tanggal ${_keuTglIndo(tgl)} (${metode}). Rincian per pelanggan dapat dilihat pada menu Billing & Isolir.`, "info");
}

// ==========================================
// 2. LOGIKA PIUTANG & HUTANG (DEBITUR & KREDITUR)
// ==========================================
async function loadPiutang() {
  try {
    pkCurrentPage = 1;
    const res = await apiFetch("/api/billing/keuangan/piutang");
    listPiutang = res.data || (Array.isArray(res) ? res : []);

    if (res.summary) {
      keuSummary.total_piutang = Number(res.summary.total_piutang) || 0;
      keuSummary.total_hutang = Number(res.summary.total_hutang) || 0;
    } else {
      let p = 0,
        h = 0;
      listPiutang.forEach((r) => {
        const sisa = Number(r.sisa_tagihan) || 0;
        if (_normTipePk(r.tipe_pihak) === "DEBITUR") p += sisa;
        else h += sisa;
      });
      keuSummary.total_piutang = p;
      keuSummary.total_hutang = h;
    }

    updateStatistikKeuangan();
    renderTabelPiutang();
  } catch (err) {
    showToast(err.message, "error");
  }
}

function handlePkFilterChange() {
  pkCurrentPage = 1;
  renderTabelPiutang();
}

function changePkPageSize(val) {
  pkPageSize = parseInt(val, 10) || 25;
  pkCurrentPage = 1;
  renderTabelPiutang();
}

function goToPkPage(page) {
  pkCurrentPage = page;
  renderTabelPiutang();
  const panelEl = document.getElementById("panel-keu-piutang");
  if (panelEl) panelEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function renderPkPagination(totalItems, totalPages, startIdx, endIdx) {
  const infoEl = document.getElementById("pk-page-info");
  const ctrlEl = document.getElementById("pk-pagination-controls");

  if (infoEl) {
    infoEl.textContent = totalItems === 0 ? "Menampilkan 0–0 dari 0 catatan" : `Menampilkan ${startIdx + 1}–${endIdx} dari ${totalItems} catatan`;
  }

  if (!ctrlEl) return;
  if (totalPages <= 1) {
    ctrlEl.innerHTML = "";
    return;
  }

  let html = `
    <button type="button" class="btn btn-page-nav" title="Halaman Sebelumnya" ${pkCurrentPage <= 1 ? "disabled" : ""}
      onclick="goToPkPage(${pkCurrentPage - 1})">
      <i class="bi bi-chevron-left"></i>
    </button>`;

  const maxVisible = 5;
  let startPage = Math.max(1, pkCurrentPage - Math.floor(maxVisible / 2));
  let endPage = Math.min(totalPages, startPage + maxVisible - 1);
  if (endPage - startPage + 1 < maxVisible) {
    startPage = Math.max(1, endPage - maxVisible + 1);
  }

  if (startPage > 1) {
    html += `<button type="button" class="btn btn-page-nav mono-num" onclick="goToPkPage(1)">1</button>`;
    if (startPage > 2) html += `<span class="px-1 text-muted-custom">…</span>`;
  }

  for (let p = startPage; p <= endPage; p++) {
    html += `
      <button type="button" class="btn btn-page-nav mono-num ${p === pkCurrentPage ? "active" : ""}"
        onclick="goToPkPage(${p})">${p}</button>`;
  }

  if (endPage < totalPages) {
    if (endPage < totalPages - 1) html += `<span class="px-1 text-muted-custom">…</span>`;
    html += `<button type="button" class="btn btn-page-nav mono-num" onclick="goToPkPage(${totalPages})">${totalPages}</button>`;
  }

  html += `
    <button type="button" class="btn btn-page-nav" title="Halaman Berikutnya" ${pkCurrentPage >= totalPages ? "disabled" : ""}
      onclick="goToPkPage(${pkCurrentPage + 1})">
      <i class="bi bi-chevron-right"></i>
    </button>`;

  ctrlEl.innerHTML = html;
}

function getFilteredPiutang() {
  const fTipe = document.getElementById("pk-filter-tipe")?.value || "ALL";
  const fStatus = document.getElementById("pk-filter-status")?.value || "ALL";
  const key = (document.getElementById("pk-search")?.value || "").toLowerCase().trim();

  return listPiutang.filter((r) => {
    const tipeNorm = _normTipePk(r.tipe_pihak);
    const isLunas = String(r.status || "").toLowerCase() === "lunas";
    const mTipe = fTipe === "ALL" || tipeNorm === fTipe;
    const mStatus = fStatus === "ALL" || (fStatus === "Lunas" && isLunas) || (fStatus === "BELUM" && !isLunas);
    const mKey =
      !key ||
      String(r.kode_pk || "")
        .toLowerCase()
        .includes(key) ||
      String(r.nama_pihak || "")
        .toLowerCase()
        .includes(key) ||
      String(r.keterangan || "")
        .toLowerCase()
        .includes(key);
    return mTipe && mStatus && mKey;
  });
}

function renderTabelPiutang() {
  const tbody = document.getElementById("piutang-tbody");
  if (!tbody) return;

  const rows = getFilteredPiutang();
  const infoBadge = document.getElementById("info-jumlah-pk");
  if (infoBadge) infoBadge.textContent = `${rows.length} catatan`;

  // Hitung batas halaman aktif
  const totalItems = rows.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pkPageSize));
  if (pkCurrentPage > totalPages) pkCurrentPage = totalPages;
  if (pkCurrentPage < 1) pkCurrentPage = 1;

  const startIdx = (pkCurrentPage - 1) * pkPageSize;
  const endIdx = Math.min(startIdx + pkPageSize, totalItems);
  const pageRows = rows.slice(startIdx, endIdx);

  if (pageRows.length === 0) {
    tbody.innerHTML = '<tr class="empty-row"><td colspan="5" class="text-center py-4 text-muted-custom">Belum ada data Debitur atau Kreditur.</td></tr>';
    renderPkPagination(0, 1, 0, 0);
    return;
  }

  tbody.innerHTML = pageRows
    .map((r) => {
      const isDebitur = _normTipePk(r.tipe_pihak) === "DEBITUR";
      const isLunas = String(r.status || "").toLowerCase() === "lunas";
      const totalNom = Number(r.total_nominal) || 0;
      const bayarNom = Number(r.sudah_dibayar) || 0;
      const sisaNom = Number(r.sisa_tagihan) || 0;

      const badgeTipe = isDebitur ? '<span class="badge-infra-odp">Debitur (Piutang)</span>' : '<span class="badge-infra-server">Kreditur (Hutang)</span>';

      const badgeStatus = isLunas
        ? '<span class="status-badge online"><i class="bi bi-check-circle-fill"></i> Lunas</span>'
        : r.status === "Dicicil"
          ? '<span class="status-badge neutral text-amber"><i class="bi bi-hourglass-split"></i> Dicicil</span>'
          : '<span class="status-badge offline"><i class="bi bi-exclamation-circle-fill"></i> Belum Lunas</span>';

      const tglTrx = _keuTglIndo(String(r.tgl_transaksi || "").slice(0, 10));
      const tglTempo = r.jatuh_tempo && r.jatuh_tempo !== "-" ? _keuTglIndo(String(r.jatuh_tempo).slice(0, 10)) : "-";

      let btnWa = "";
      if (r.no_hp && r.no_hp !== "-" && !isLunas && isDebitur) {
        const waNum = _keuCleanWA(r.no_hp);
        const waMsg = encodeURIComponent(
          `Halo Bapak/Ibu *${r.nama_pihak}*,\n` +
            `Mengingatkan rincian kewajiban pembayaran (*${r.keterangan}*):\n\n` +
            `• Total Nilai: ${_keuRp(totalNom)}\n` +
            `• Sudah Dibayar: ${_keuRp(bayarNom)}\n` +
            `• Sisa Tagihan: *${_keuRp(sisaNom)}*\n` +
            `• Jatuh Tempo: ${tglTempo}\n\n` +
            `Terima kasih atas kerja samanya.`,
        );
        btnWa = `<a href="https://wa.me/${waNum}?text=${waMsg}" target="_blank" class="btn btn-act-maps btn-act-icon" title="Kirim WA"><i class="bi bi-whatsapp"></i><span class="d-lg-none">WA</span></a>`;
      }

      const btnLunas = !isLunas
        ? `<button type="button" class="btn btn-act-maps btn-act-icon" title="Lunasi Piutang" onclick="lunasiPiutangCepat(${r.id})"><i class="bi bi-check2-all"></i><span class="d-lg-none">Lunasi</span></button>`
        : "";

      return `
      <tr>
        <td class="mob-card-head">
          <div class="d-flex align-items-start justify-content-between gap-2">
            <div>
              <div class="fw-700">${_keuEsc(r.nama_pihak)} ${badgeTipe}</div>
              <div class="small text-muted-custom mono-num mt-1">
                ${r.no_hp && r.no_hp !== "-" ? `${_keuEsc(r.no_hp)} &bull; ` : ""}${_keuEsc(r.kode_pk || "-")}
              </div>
            </div>
            <div class="d-lg-none">${badgeStatus}</div>
          </div>
        </td>
        <td class="mob-span-2" data-label="Keterangan & Tempo">
          <div class="fw-600">${_keuEsc(r.keterangan)}</div>
          <div class="small text-muted-custom mono-num mt-1">
            Trx: <strong>${tglTrx}</strong> &bull; Tempo: <strong>${tglTempo}</strong>
          </div>
        </td>
        <td data-label="Rincian Nominal">
          <div class="small mono-num">Total: <strong>${_keuRp(totalNom)}</strong></div>
          <div class="small mono-num text-muted-custom">Dibayar: ${_keuRp(bayarNom)}</div>
          <div class="small mono-num fw-800 ${sisaNom > 0 ? "text-rose" : "text-emerald"}">
            Sisa: ${_keuRp(sisaNom)}
          </div>
        </td>
        <td class="d-none d-lg-table-cell" data-label="Status">
          ${badgeStatus}
        </td>
        <td class="mob-card-actions text-lg-end">
          <div class="mob-btn-group d-inline-flex flex-wrap gap-1">
            ${btnLunas}
            ${btnWa}
            <button type="button" class="btn btn-act-edit btn-act-icon" title="Edit / Cicil Piutang" onclick="openPiutangForm(${r.id})">
              <i class="bi bi-pencil-square"></i><span class="d-lg-none">Edit / Cicil</span>
            </button>
            <button type="button" class="btn btn-act-del btn-act-icon" title="Hapus Piutang" onclick="hapusPiutang(${r.id}, '${_keuEsc(r.kode_pk || "")}')">
              <i class="bi bi-trash3"></i><span class="d-lg-none">Hapus</span>
            </button>
          </div>
        </td>
      </tr>`;
    })
    .join("");

  renderPkPagination(totalItems, totalPages, startIdx, endIdx);
}

function openPiutangForm(editId = null) {
  const container = document.getElementById("keuangan-form-container");
  if (!container) return;

  const item = editId ? listPiutang.find((x) => Number(x.id) === Number(editId)) : null;
  const isEdit = Boolean(item);
  const tipeDefault = item ? _normTipePk(item.tipe_pihak) : "DEBITUR";
  const tglTrxDefault = item ? String(item.tgl_transaksi || "").slice(0, 10) : new Date().toISOString().slice(0, 10);
  const tglTempoDefault = item && item.jatuh_tempo ? String(item.jatuh_tempo).slice(0, 10) : "";

  container.innerHTML = `
    <div class="inline-form-card">
      <div class="inline-form-header">
        <h6 class="inline-form-title">
          <i class="bi ${isEdit ? "bi-pencil-square" : "bi-journal-plus"} me-1"></i>
          ${isEdit ? `Update / Cicil: ${_keuEsc(item.nama_pihak)}` : "Catat Data Debitur / Kreditur"}
        </h6>
        <button type="button" class="btn-close-inline" title="Tutup" aria-label="Tutup" onclick="closeInlineForm('keuangan-form-container')">
          <i class="bi bi-x-lg me-1"></i><span class="d-none d-sm-inline">Tutup</span>
        </button>
      </div>

      <form id="form-pk" class="psb-unified-form">
        <input type="hidden" id="pk-id" value="${isEdit ? item.id : ""}">

        <div class="row g-3 mb-3">
          <div class="col-12 col-md-6 col-lg-4">
            <label class="form-label small fw-600">Klasifikasi Pihak <span class="text-danger">*</span></label>
            <div class="input-group psb-input-group">
              <span class="input-group-text"><i class="bi bi-diagram-2"></i></span>
              <select id="pk-tipe" class="form-select" required>
                <option value="DEBITUR" ${tipeDefault === "DEBITUR" ? "selected" : ""}>Debitur — Piutang (Berhutang ke Kita)</option>
                <option value="KREDITUR" ${tipeDefault === "KREDITUR" ? "selected" : ""}>Kreditur — Hutang (Kewajiban ke Vendor)</option>
              </select>
            </div>
          </div>

          <div class="col-12 col-md-6 col-lg-4">
            <label class="form-label small fw-600">Nama Debitur / Kreditur <span class="text-danger">*</span></label>
            <div class="input-group psb-input-group">
              <span class="input-group-text"><i class="bi bi-person-vcard"></i></span>
              <input type="text" id="pk-nama" class="form-control"
                placeholder="Nama Klien / Mitra / Supplier / Vendor"
                value="${isEdit ? _keuEsc(item.nama_pihak) : ""}" required>
            </div>
          </div>

          <div class="col-12 col-md-4 col-lg-4">
            <label class="form-label small fw-600">Nomor HP / WhatsApp</label>
            <div class="input-group psb-input-group">
              <span class="input-group-text"><i class="bi bi-whatsapp"></i></span>
              <input type="tel" id="pk-hp" class="form-control mono-num"
                placeholder="081234567890"
                value="${isEdit && item.no_hp !== "-" ? _keuEsc(item.no_hp) : ""}">
            </div>
          </div>

          <div class="col-12 col-md-4 col-lg-3">
            <label class="form-label small fw-600">Total Nilai Transaksi (Rp) <span class="text-danger">*</span></label>
            <div class="input-group psb-input-group">
              <span class="input-group-text"><i class="bi bi-cash-coin"></i></span>
              <input type="number" id="pk-total" class="form-control mono-num" min="1"
                placeholder="Contoh: 2500000"
                value="${isEdit ? Number(item.total_nominal) : ""}" required>
            </div>
          </div>

          <div class="col-12 col-md-4 col-lg-3">
            <label class="form-label small fw-600">Sudah Dibayar / DP (Rp)</label>
            <div class="input-group psb-input-group">
              <span class="input-group-text"><i class="bi bi-check2-circle"></i></span>
              <input type="number" id="pk-dibayar" class="form-control mono-num" min="0"
                placeholder="0"
                value="${isEdit ? Number(item.sudah_dibayar) : 0}">
            </div>
          </div>

          <div class="col-12 col-md-6 col-lg-3">
            <label class="form-label small fw-600">Tanggal Transaksi <span class="text-danger">*</span></label>
            <div class="input-group psb-input-group">
              <span class="input-group-text"><i class="bi bi-calendar-event"></i></span>
              <input type="date" id="pk-tgl-trx" class="form-control mono-num" value="${tglTrxDefault}" required>
            </div>
          </div>

          <div class="col-12 col-md-6 col-lg-3">
            <label class="form-label small fw-600">Tanggal Jatuh Tempo</label>
            <div class="input-group psb-input-group">
              <span class="input-group-text"><i class="bi bi-calendar-x"></i></span>
              <input type="date" id="pk-tempo" class="form-control mono-num" value="${tglTempoDefault}">
            </div>
          </div>

          <div class="col-12">
            <label class="form-label small fw-600">Keterangan / Rincian Kewajiban <span class="text-danger">*</span></label>
            <div class="input-group psb-input-group">
              <span class="input-group-text"><i class="bi bi-card-text"></i></span>
              <input type="text" id="pk-keterangan" class="form-control"
                placeholder="Contoh: Pengadaan 2 Roll Kabel Dropcore 1000m"
                value="${isEdit ? _keuEsc(item.keterangan) : ""}" required>
            </div>
          </div>
        </div>

        <div class="d-flex align-items-center gap-2 mb-3 pt-1" id="pk-auto-cf-wrap">
          <input class="form-check-input m-0 flex-shrink-0" type="checkbox" id="pk-auto-cf" checked style="cursor:pointer;">
          <label class="form-check-label small fw-600 mb-0" for="pk-auto-cf" style="cursor:pointer;">
            Otomatis catat selisih pembayaran / DP ke Mutasi Cashflow
          </label>
        </div>

        <div class="d-flex flex-wrap gap-2 pt-2 border-top-subtle">
          <button type="submit" class="btn btn-primary-solid" id="btn-submit-pk">
            <i class="bi bi-floppy-fill"></i>
            <span>${isEdit ? "Simpan Perubahan" : "Simpan Data"}</span>
          </button>
          <button type="button" class="btn btn-subtle px-3" onclick="closeInlineForm('keuangan-form-container')">
            Batal
          </button>
        </div>
      </form>
    </div>`;

  container.scrollIntoView({ behavior: "smooth", block: "nearest" });

  document.getElementById("form-pk").onsubmit = async (e) => {
    e.preventDefault();
    const btn = document.getElementById("btn-submit-pk");
    const origHtml = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span> Menyimpan...';

    const payload = {
      tipe_pihak: document.getElementById("pk-tipe").value,
      nama_pihak: document.getElementById("pk-nama").value.trim(),
      no_hp: document.getElementById("pk-hp").value.trim() || "-",
      total_nominal: Number(document.getElementById("pk-total").value),
      sudah_dibayar: Number(document.getElementById("pk-dibayar").value) || 0,
      tgl_transaksi: document.getElementById("pk-tgl-trx").value,
      jatuh_tempo: document.getElementById("pk-tempo").value || null,
      keterangan: document.getElementById("pk-keterangan").value.trim(),
      auto_cashflow: document.getElementById("pk-auto-cf")?.checked ?? true,
    };

    try {
      const id = document.getElementById("pk-id").value;
      if (id) {
        await apiFetch(`/api/billing/keuangan/piutang/${id}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
        showToast("Data piutang/hutang diperbarui");
      } else {
        await apiFetch("/api/billing/keuangan/piutang", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        showToast("Data piutang/hutang berhasil dicatat");
      }
      closeInlineForm("keuangan-form-container");
      await refreshSemuaKeuangan();
    } catch (err) {
      btn.disabled = false;
      btn.innerHTML = origHtml;
      showToast(err.message, "error");
    }
  };
}

async function lunasiPiutangCepat(id) {
  const item = listPiutang.find((x) => Number(x.id) === Number(id));
  if (!item) return;
  if (!confirm(`Tandai LUNAS untuk ${item.nama_pihak} (Sisa ${_keuRp(item.sisa_tagihan)}) dan catat ke Cashflow?`)) {
    return;
  }

  try {
    await apiFetch(`/api/billing/keuangan/piutang/${id}/lunasi`, {
      method: "PATCH",
      body: JSON.stringify({ auto_cashflow: true }),
    });
    showToast(`Pelunasan ${item.nama_pihak} berhasil dicatat`);
    await refreshSemuaKeuangan();
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function hapusPiutang(id, kode) {
  if (!confirm(`Hapus catatan ${kode || "#" + id}?`)) return;
  try {
    await apiFetch(`/api/billing/keuangan/piutang/${id}`, { method: "DELETE" });
    showToast("Catatan piutang/hutang dihapus");
    await loadPiutang();
  } catch (err) {
    showToast(err.message, "error");
  }
}

// ==========================================
// 3. CETAK / SIMPAN PDF LAPORAN (HEMAT KERTAS)
// ==========================================
function cetakLaporanKeuangan(mode = "ringkas") {
  const tglCetak = _keuTglIndo(new Date().toISOString().slice(0, 10));
  let judulLaporan = "";
  let subJudul = "";
  let ringkasanHtml = "";
  let tabelHeaderHtml = "";
  let tabelBodyHtml = "";

  if (activeKeuTab === "cashflow") {
    const rows = [...getFilteredCashflow()].sort((a, b) => String(a.tanggal || "").localeCompare(String(b.tanggal || "")));
    if (rows.length === 0) {
      return showToast("Tidak ada data transaksi Cashflow untuk dicetak.", "warning");
    }

    const fBulan = document.getElementById("cf-filter-bulan")?.value || "Semua Periode";
    let totIn = 0,
      totOut = 0;
    rows.forEach((r) => {
      const nom = Number(r.nominal) || 0;
      if (_normJenisCf(r.jenis) === "MASUK") totIn += nom;
      else totOut += nom;
    });

    ringkasanHtml = `
      <div class="keu-print-summary">
        <div><span>Total Pemasukan:</span><strong>${_keuRp(totIn)}</strong></div>
        <div><span>Total Pengeluaran:</span><strong>${_keuRp(totOut)}</strong></div>
        <div><span>Saldo Bersih:</span><strong>${_keuRp(totIn - totOut)}</strong></div>
      </div>`;

    if (mode === "ringkas") {
      // Kelompokkan per Kategori agar hemat 1 halaman walau transaksi ribuan
      const mapKat = new Map();
      rows.forEach((r) => {
        const jenis = _normJenisCf(r.jenis);
        const kat = r.kategori || "Lainnya";
        const key = `${jenis}__${kat}`;
        const prev = mapKat.get(key) || { jenis, kat, count: 0, total: 0 };
        prev.count += Number(r.jumlah_trx) || 1;
        prev.total += Number(r.nominal) || 0;
        mapKat.set(key, prev);
      });

      judulLaporan = "REKAPITULASI LABA / RUGI & ARUS KAS";
      subJudul = `Periode: ${fBulan} • Mode Ringkas Per Kategori`;
      tabelHeaderHtml = `
        <tr>
          <th style="width:6%; text-align:center;">No</th>
          <th style="width:16%;">Arus Kas</th>
          <th style="width:46%;">Kategori Akun</th>
          <th style="width:12%; text-align:center;">Frekuensi</th>
          <th style="width:20%; text-align:right;">Total Nominal</th>
        </tr>`;

      let idx = 1;
      for (const item of mapKat.values()) {
        const isIn = item.jenis === "MASUK";
        tabelBodyHtml += `
          <tr>
            <td style="text-align:center;">${idx++}</td>
            <td>${isIn ? "Pemasukan (+)" : "Pengeluaran (-)"}</td>
            <td><strong>${_keuEsc(item.kat)}</strong></td>
            <td style="text-align:center;">${item.count} trx</td>
            <td style="text-align:right; font-weight:bold;">${isIn ? "+" : "-"} ${_keuRp(item.total)}</td>
          </tr>`;
      }
    } else {
      judulLaporan = "LAPORAN RINCIAN MUTASI KAS (CASHFLOW)";
      subJudul = `Periode: ${fBulan} • Total: ${rows.length} Baris Mutasi`;
      tabelHeaderHtml = `
        <tr>
          <th style="width:5%; text-align:center;">No</th>
          <th style="width:13%;">Tanggal</th>
          <th style="width:20%;">Kategori</th>
          <th style="width:34%;">Uraian & Referensi</th>
          <th style="width:13%;">Metode</th>
          <th style="width:15%; text-align:right;">Nominal</th>
        </tr>`;

      rows.forEach((r, idx) => {
        const isIn = _normJenisCf(r.jenis) === "MASUK";
        const refTeks = r.no_referensi && r.no_referensi !== "-" ? ` [${_keuEsc(r.no_referensi)}]` : "";
        tabelBodyHtml += `
          <tr>
            <td style="text-align:center;">${idx + 1}</td>
            <td style="white-space:nowrap;">${_keuTglIndo(String(r.tanggal || "").slice(0, 10))}</td>
            <td>${_keuEsc(r.kategori || "-")}</td>
            <td>${_keuEsc(r.keterangan || "-")}${refTeks}</td>
            <td>${_keuEsc(r.metode_bayar || "-")}</td>
            <td style="text-align:right; white-space:nowrap; font-weight:bold;">
              ${isIn ? "+" : "-"} ${_keuRp(r.nominal)}
            </td>
          </tr>`;
      });
    }
  } else {
    const rowsPk = getFilteredPiutang();
    if (rowsPk.length === 0) {
      return showToast("Tidak ada data Piutang / Hutang untuk dicetak.", "warning");
    }

    let totPiutang = 0,
      totHutang = 0;
    rowsPk.forEach((p) => {
      const sisa = Number(p.sisa_tagihan) || 0;
      if (_normTipePk(p.tipe_pihak) === "DEBITUR") totPiutang += sisa;
      else totHutang += sisa;
    });

    judulLaporan = "LAPORAN BUKU PIUTANG & HUTANG";
    subJudul = `Total: ${rowsPk.length} Catatan`;
    ringkasanHtml = `
      <div class="keu-print-summary">
        <div><span>Sisa Piutang (Debitur):</span><strong>${_keuRp(totPiutang)}</strong></div>
        <div><span>Sisa Hutang (Kreditur):</span><strong>${_keuRp(totHutang)}</strong></div>
      </div>`;

    tabelHeaderHtml = `
      <tr>
        <th style="width:5%; text-align:center;">No</th>
        <th style="width:20%;">Pihak & Tipe</th>
        <th style="width:24%;">Keterangan</th>
        <th style="width:11%;">Tempo</th>
        <th style="width:11%; text-align:right;">Total</th>
        <th style="width:10%; text-align:right;">Dibayar</th>
        <th style="width:11%; text-align:right;">Sisa</th>
        <th style="width:8%; text-align:center;">Status</th>
      </tr>`;

    rowsPk.forEach((p, idx) => {
      const tipeLabel = _normTipePk(p.tipe_pihak) === "DEBITUR" ? "Piutang" : "Hutang";
      const tempo = p.jatuh_tempo ? _keuTglIndo(String(p.jatuh_tempo).slice(0, 10)) : "-";
      tabelBodyHtml += `
        <tr>
          <td style="text-align:center;">${idx + 1}</td>
          <td><strong>${_keuEsc(p.nama_pihak)}</strong> (${tipeLabel})</td>
          <td>${_keuEsc(p.keterangan)}</td>
          <td style="white-space:nowrap;">${tempo}</td>
          <td style="text-align:right; white-space:nowrap;">${_keuRp(p.total_nominal)}</td>
          <td style="text-align:right; white-space:nowrap;">${_keuRp(p.sudah_dibayar)}</td>
          <td style="text-align:right; white-space:nowrap; font-weight:bold;">${_keuRp(p.sisa_tagihan)}</td>
          <td style="text-align:center;">${_keuEsc(p.status)}</td>
        </tr>`;
    });
  }

  let printArea = document.getElementById("print-area-keuangan");
  if (!printArea) {
    printArea = document.createElement("div");
    printArea.id = "print-area-keuangan";
    document.body.appendChild(printArea);
  }

  printArea.innerHTML = `
    <div class="keu-print-header">
      <div>
        <h1>${(typeof brandInfo === "function" ? brandInfo().namaIsp : "Pandawa Network Solution").toUpperCase()}</h1>
        <h2>${judulLaporan}</h2>
        <p>${subJudul}</p>
      </div>
      <div style="text-align:right; font-size:8.5pt;">
        Dicetak: <strong>${tglCetak}</strong>
      </div>
    </div>
    ${ringkasanHtml}
    <table class="keu-print-table">
      <thead>${tabelHeaderHtml}</thead>
      <tbody>${tabelBodyHtml}</tbody>
    </table>
    <div class="keu-print-footer">
      <div>Sistem Administrasi ${(typeof brandInfo === "function" ? brandInfo().namaIsp : "Pandawa Network")}</div>
      <div style="text-align:center;">Mengetahui,<br><br><br><strong>( Admin / Keuangan )</strong></div>
    </div>`;

  window.print();
}

window.loadKeuangan = loadKeuangan;
window.refreshSemuaKeuangan = refreshSemuaKeuangan;
window.pindahTabKeuangan = pindahTabKeuangan;
window.handlePrimaryKeuAction = handlePrimaryKeuAction;
window.renderTabelCashflow = renderTabelCashflow;
window.handleCfFilterChange = handleCfFilterChange;
window.changeCfPageSize = changeCfPageSize;
window.goToCfPage = goToCfPage;
window.openCashflowForm = openCashflowForm;
window.openCashflowModal = openCashflowForm;
window.updateKategoriCashflowOptions = updateKategoriCashflowOptions;
window.hapusCashflow = hapusCashflow;
window.lihatInfoRekapBilling = lihatInfoRekapBilling;
window.renderTabelPiutang = renderTabelPiutang;
window.handlePkFilterChange = handlePkFilterChange;
window.changePkPageSize = changePkPageSize;
window.goToPkPage = goToPkPage;
window.openPiutangForm = openPiutangForm;
window.lunasiPiutangCepat = lunasiPiutangCepat;
window.hapusPiutang = hapusPiutang;
window.cetakLaporanKeuangan = cetakLaporanKeuangan;
