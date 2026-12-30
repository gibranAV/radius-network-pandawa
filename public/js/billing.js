// File: public/js/billing.js (MODUL BILLING TAGIHAN, SIKLUS FIXED/ANNIVERSARY & KONTROL ISOLIR)

let allBillingData = [];
let cachedBroadcastTemplates = [];
let billingEditUpdatedAt = "";
let lastBillingFetchTime = 0;

// State Pagination Billing
let billingCurrentPage = 1;
let billingPageSize = 25;

function formatRupiahBill(angka) {
  const num = Number(angka) || 0;
  return "Rp " + num.toLocaleString("id-ID");
}

function getTodayLocalIsoBilling() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function normalizeIsoDateBilling(val) {
  if (!val || val === "-") return "";
  if (val instanceof Date && !isNaN(val.getTime())) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, "0");
    const d = String(val.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  const str = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    return str.slice(0, 10);
  }
  const parsed = new Date(str);
  if (!isNaN(parsed.getTime())) {
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, "0");
    const d = String(parsed.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  return "";
}

function formatTanggalBilling(isoDate) {
  const clean = normalizeIsoDateBilling(isoDate);
  if (!clean) return "-";
  const parts = clean.split("-");
  if (parts.length !== 3) return clean;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function tambahSatuBulanIso(isoDateStr) {
  let clean = normalizeIsoDateBilling(isoDateStr) || getTodayLocalIsoBilling();
  const parts = clean.split("-");
  let y = parseInt(parts[0], 10);
  let m = parseInt(parts[1], 10) + 1;
  let d = parseInt(parts[2], 10);
  if (m > 12) {
    m = 1;
    y += 1;
  }
  const maxDay = new Date(y, m, 0).getDate();
  if (d > maxDay) d = maxDay;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function hitungTimestampJatuhTempo(item) {
  if (item.jatuh_tempo_confirmed === false) return Number.MAX_SAFE_INTEGER - 1;
  if (item.tipe_billing === "Anniversary Billing") {
    const annivStr = normalizeIsoDateBilling(item.tgl_anniversary);
    if (annivStr) {
      const p = annivStr.split("-");
      return new Date(parseInt(p[0], 10), parseInt(p[1], 10) - 1, parseInt(p[2], 10)).getTime();
    }
    return Number.MAX_SAFE_INTEGER;
  }
  const now = new Date();
  const day = Math.min(28, Math.max(1, parseInt(item.tgl_fixed, 10) || 10));
  return new Date(now.getFullYear(), now.getMonth(), day).getTime();
}

function hitungTanggalAutoIsolir(tipeBilling, tglFixed, tglAnniv) {
  let dueDate = null;
  if (tipeBilling === "Anniversary Billing") {
    const annivStr = normalizeIsoDateBilling(tglAnniv);
    if (annivStr) {
      const p = annivStr.split("-");
      dueDate = new Date(parseInt(p[0], 10), parseInt(p[1], 10) - 1, parseInt(p[2], 10));
    }
  } else {
    const now = new Date();
    const day = Math.min(28, Math.max(1, parseInt(tglFixed, 10) || 10));
    dueDate = new Date(now.getFullYear(), now.getMonth(), day);
  }
  if (!dueDate) return "-";
  const isolirDate = new Date(dueDate.getFullYear(), dueDate.getMonth(), dueDate.getDate() + 2);
  const isoStr = `${isolirDate.getFullYear()}-${String(isolirDate.getMonth() + 1).padStart(2, "0")}-${String(
    isolirDate.getDate()
  ).padStart(2, "0")}`;
  return formatTanggalBilling(isoStr);
}

function generateNomorInvoice() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `INV-${y}${m}${d}-${rand}`;
}

function cleanWaNumber(hp) {
  let num = String(hp || "").replace(/\D/g, "");
  if (!num) return "";
  if (num.startsWith("0")) num = "62" + num.slice(1);
  return num;
}

async function muatTemplateBroadcastBilling() {
  if (Array.isArray(window.allTemplates) && window.allTemplates.length > 0) {
    cachedBroadcastTemplates = window.allTemplates;
    return cachedBroadcastTemplates;
  }
  try {
    const res = await apiFetch("/api/broadcast/templates");
    cachedBroadcastTemplates = res.data || res.templates || res || [];
    window.allTemplates = cachedBroadcastTemplates;
  } catch (_) {
    try {
      const resAlt = await apiFetch("/api/broadcast");
      cachedBroadcastTemplates = resAlt.data || resAlt.templates || [];
    } catch (__) {}
  }
  return cachedBroadcastTemplates;
}

function ambilPesanDariBroadcastBilling(jenisAksi, r, tempoInfo, noInvoice, tglAutoIsolir) {
  const sumberTpl = cachedBroadcastTemplates || [];
  if (!sumberTpl.length) return "";

  let targetId = "";
  let keywords = [];
  if (jenisAksi === "LUNAS") {
    targetId = "TPL-06";
    keywords = ["lunas", "terima kasih", "pembayaran diterima"];
  } else if (jenisAksi === "ISOLIR") {
    targetId = "TPL-05";
    keywords = ["isolir"];
  } else if (jenisAksi === "TAGIH") {
    targetId = "TPL-04";
    keywords = ["pengingat", "tagihan", "jatuh tempo"];
  }

  let teksTemplate = "";
  for (const tpl of sumberTpl) {
    const kode = String(tpl.kode_template || tpl.kode || "").trim().toUpperCase();
    if (kode === targetId) {
      teksTemplate = String(tpl.isi_pesan || tpl.pesan || tpl.template || "");
      break;
    }
  }

  if (!teksTemplate) {
    for (const tpl of sumberTpl) {
      const kat = String(tpl.kategori || "").toLowerCase();
      const judul = String(tpl.judul || tpl.nama_template || "").toLowerCase();
      if (kat.includes("tagihan") || kat.includes("billing") || kat.includes("isolir")) {
        if (keywords.some((kw) => judul.includes(kw))) {
          teksTemplate = String(tpl.isi_pesan || tpl.pesan || tpl.template || "");
          break;
        }
      }
    }
  }

  if (!teksTemplate) {
    for (const tpl of sumberTpl) {
      const judulAll = String(tpl.judul || tpl.nama_template || "").toLowerCase();
      const isiAll = String(tpl.isi_pesan || tpl.pesan || tpl.template || "").toLowerCase();
      if (keywords.some((kw) => judulAll.includes(kw) || isiAll.includes(kw))) {
        teksTemplate = String(tpl.isi_pesan || tpl.pesan || tpl.template || "");
        break;
      }
    }
  }

  if (!teksTemplate) return "";

  const hargaStr = formatRupiahBill(r.nominal);
  const invStr = String(noInvoice || r.no_invoice || generateNomorInvoice());
  const teksBersih = String(teksTemplate).replace(/[\u200B-\u200D\uFEFF]/g, "");

  return teksBersih
    .replace(/\{\s*nama\s*\}/gi, r.nama)
    .replace(/\{\s*id\s*\}/gi, r.id_psb)
    .replace(/\{\s*(?:secret|id_pelanggan)\s*\}/gi, r.id_secret)
    .replace(/\{\s*(?:no_hp|hp|no_wa|wa)\s*\}/gi, r.no_hp || "-")
    .replace(/\{\s*paket\s*\}/gi, r.paket)
    .replace(/\{\s*(?:harga|nominal|tagihan|total_tagihan)\s*\}/gi, hargaStr)
    .replace(/\{\s*odp\s*\}/gi, r.odp)
    .replace(/\{\s*alamat\s*\}/gi, r.alamat || "-")
    .replace(/\{\s*(?:tempo|jatuh[\s_]*tempo|tgl[\s_]*jatuh[\s_]*tempo|tgl[\s_]*tempo)\s*\}/gi, tempoInfo || "-")
    .replace(/\{\s*(?:no[\s_]*invoice|nomor[\s_]*invoice|no[\s_]*inv|invoice)\s*\}/gi, invStr)
    .replace(/\{\s*(?:tgl[\s_]*isolir|tanggal[\s_]*isolir)\s*\}/gi, tglAutoIsolir || "-");
}

async function kirimWaBillingDariBroadcast(jenisAksi, pelangganId) {
  const r = allBillingData.find((x) => Number(x.pelanggan_id) === Number(pelangganId));
  if (!r) return;

  const waNum = cleanWaNumber(r.no_hp);
  if (!waNum) {
    return showToast(`Nomor WhatsApp pelanggan ${r.nama} belum diisi.`, "warning");
  }

  if (!cachedBroadcastTemplates.length) {
    await muatTemplateBroadcastBilling();
  }

  const isAnniv = r.tipe_billing === "Anniversary Billing";
  const tempoInfo = isAnniv ? formatTanggalBilling(r.tgl_anniversary) : `Tanggal ${r.tgl_fixed} setiap bulan`;
  const noInvoice = r.no_invoice || generateNomorInvoice();
  const tglAutoIsolir =
    jenisAksi === "TAGIH" ? hitungTanggalAutoIsolir(r.tipe_billing, r.tgl_fixed, r.tgl_anniversary) : "-";

  let pesanFinal = ambilPesanDariBroadcastBilling(jenisAksi, r, tempoInfo, noInvoice, tglAutoIsolir);

  if (!pesanFinal) {
    const brandNama = (typeof brandInfo === "function" ? brandInfo().namaIsp : "Pandawa Network Solution");
    if (jenisAksi === "LUNAS") {
      pesanFinal = `Halo *${r.nama}* (${r.id_secret}),\nTerima kasih! Pembayaran tagihan internet Anda sebesar *${formatRupiahBill(
        r.nominal
      )}* (Paket ${r.paket}) telah kami terima (*LUNAS*).\nJatuh tempo berikutnya: *${tempoInfo}*.\n\nSalam hangat,\n*${brandNama}*`;
    } else if (jenisAksi === "ISOLIR") {
      pesanFinal = `Halo *${r.nama}* (${r.id_secret}),\nLayanan internet Anda saat ini dalam status *ISOLIR SEMENTARA* karena tagihan sebesar *${formatRupiahBill(
        r.nominal
      )}* telah melewati batas jatuh tempo (*${tempoInfo}*).\nSilakan lakukan pembayaran agar layanan otomatis aktif kembali.\n\n*${brandNama}*`;
    } else {
      pesanFinal = `Halo *${r.nama}* (${r.id_secret}),\nPengingat tagihan internet Paket *${r.paket}* sebesar *${formatRupiahBill(
        r.nominal
      )}* dengan jatuh tempo *${tempoInfo}*.\nBatas toleransi sebelum isolir otomatis: *${tglAutoIsolir}*.\n\nTerima kasih,\n*${brandNama}*`;
    }
  }

  window.open(`https://wa.me/${waNum}?text=${encodeURIComponent(pesanFinal)}`, "_blank", "noopener");
}

function isiDropdownOdpBilling() {
  const sel = document.getElementById("bill-filter-odp");
  if (!sel) return;
  const cur = sel.value;
  const odpSet = new Set();
  allBillingData.forEach((item) => {
    if (item.odp && item.odp !== "-") odpSet.add(item.odp);
  });
  const sorted = Array.from(odpSet).sort((a, b) => a.localeCompare(b, "id"));
  sel.innerHTML =
    '<option value="ALL">Semua ODP</option>' + sorted.map((o) => `<option value="${o}">${o}</option>`).join("");
  if (cur && (cur === "ALL" || odpSet.has(cur))) sel.value = cur;
}

async function initBillingPage() {
  await Promise.all([loadBilling(false), muatTemplateBroadcastBilling()]);
}

async function loadBilling(runAutoSync = false) {
  try {
    lastBillingFetchTime = Date.now();
    if (runAutoSync) {
      await apiFetch("/api/billing/run-auto-isolir", { method: "POST" });
    }
    const res = await apiFetch("/api/billing");
    allBillingData = (res.data || res.billing || []).map((item) => {
      const normalized = {
        ...item,
        tgl_anniversary: normalizeIsoDateBilling(item.tgl_anniversary),
        tgl_pasang: normalizeIsoDateBilling(item.tgl_pasang),
      };
      return {
        ...normalized,
        due_timestamp: hitungTimestampJatuhTempo(normalized),
      };
    });

    const perluAutoIsolir = allBillingData.some(
      (r) =>
        r.jatuh_tempo_confirmed !== false &&
        !r.is_nonaktif &&
        !r.is_gratis &&
        r.status_bayar === "Isolir" &&
        r.saved_status !== "Isolir"
    );
    if (perluAutoIsolir && !runAutoSync) {
      await apiFetch("/api/billing/run-auto-isolir", { method: "POST" });
      const resFresh = await apiFetch("/api/billing");
      allBillingData = (resFresh.data || []).map((item) => {
        const normalized = {
          ...item,
          tgl_anniversary: normalizeIsoDateBilling(item.tgl_anniversary),
          tgl_pasang: normalizeIsoDateBilling(item.tgl_pasang),
        };
        return {
          ...normalized,
          due_timestamp: hitungTimestampJatuhTempo(normalized),
        };
      });
    }

    isiDropdownOdpBilling();
    renderBillingTable();
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function jalankanAutoIsolirManual() {
  try {
    const res = await apiFetch("/api/billing/run-auto-isolir", { method: "POST" });
    showToast(res.message || "Pengecekan auto-isolir selesai");
    await loadBilling(false);
  } catch (err) {
    showToast(err.message, "error");
  }
}

function handleBillingFilterChange() {
  billingCurrentPage = 1;
  renderBillingTable();
}

function changeBillingPageSize(val) {
  billingPageSize = parseInt(val, 10) || 25;
  billingCurrentPage = 1;
  renderBillingTable();
}

function goToBillingPage(page) {
  billingCurrentPage = page;
  renderBillingTable();
  const tbodyEl = document.getElementById("billing-tbody");
  const cardEl = tbodyEl ? tbodyEl.closest(".surface-card") : null;
  if (cardEl) cardEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function renderBillingPagination(totalItems, totalPages, startIdx, endIdx) {
  const infoEl = document.getElementById("billing-page-info");
  const ctrlEl = document.getElementById("billing-pagination-controls");

  if (infoEl) {
    infoEl.textContent =
      totalItems === 0
        ? "Menampilkan 0–0 dari 0 tagihan"
        : `Menampilkan ${startIdx + 1}–${endIdx} dari ${totalItems} tagihan`;
  }

  if (!ctrlEl) return;
  if (totalPages <= 1) {
    ctrlEl.innerHTML = "";
    return;
  }

  let html = `
    <button type="button" class="btn btn-page-nav" title="Halaman Sebelumnya" ${billingCurrentPage <= 1 ? "disabled" : ""}
      onclick="goToBillingPage(${billingCurrentPage - 1})">
      <i class="bi bi-chevron-left"></i>
    </button>`;

  const maxVisible = 5;
  let startPage = Math.max(1, billingCurrentPage - Math.floor(maxVisible / 2));
  let endPage = Math.min(totalPages, startPage + maxVisible - 1);
  if (endPage - startPage + 1 < maxVisible) {
    startPage = Math.max(1, endPage - maxVisible + 1);
  }

  if (startPage > 1) {
    html += `<button type="button" class="btn btn-page-nav mono-num" onclick="goToBillingPage(1)">1</button>`;
    if (startPage > 2) html += `<span class="px-1 text-muted-custom">…</span>`;
  }

  for (let p = startPage; p <= endPage; p++) {
    html += `
      <button type="button" class="btn btn-page-nav mono-num ${p === billingCurrentPage ? "active" : ""}"
        onclick="goToBillingPage(${p})">${p}</button>`;
  }

  if (endPage < totalPages) {
    if (endPage < totalPages - 1) html += `<span class="px-1 text-muted-custom">…</span>`;
    html += `<button type="button" class="btn btn-page-nav mono-num" onclick="goToBillingPage(${totalPages})">${totalPages}</button>`;
  }

  html += `
    <button type="button" class="btn btn-page-nav" title="Halaman Berikutnya" ${billingCurrentPage >= totalPages ? "disabled" : ""}
      onclick="goToBillingPage(${billingCurrentPage + 1})">
      <i class="bi bi-chevron-right"></i>
    </button>`;

  ctrlEl.innerHTML = html;
}

function renderBillingTable() {
  const tbody = document.getElementById("billing-tbody");
  if (!tbody) return;

  const fTipe = document.getElementById("bill-filter-tipe")?.value || "ALL";
  const fStatus = document.getElementById("bill-filter-status")?.value || "ALL";
  const fOdp = document.getElementById("bill-filter-odp")?.value || "ALL";
  const fSort = document.getElementById("bill-sort-jadwal")?.value || "DEFAULT";
  const key = (document.getElementById("bill-search")?.value || "").toLowerCase().trim();

  let totalOmzet = 0,
    totalLunas = 0,
    totalBelum = 0,
    countLunas = 0,
    countIsolir = 0,
    countFixed = 0,
    countAnniv = 0,
    countTempoDekat = 0;

  for (const item of allBillingData) {
    const isConfirmed = item.jatuh_tempo_confirmed !== false;
    if (!item.is_nonaktif && !item.is_gratis && isConfirmed) {
      totalOmzet += Number(item.nominal || 0);
      if (item.status_bayar === "Lunas") {
        totalLunas += Number(item.nominal || 0);
        countLunas++;
      } else {
        totalBelum += Number(item.nominal || 0);
        if (item.status_bayar === "Isolir") countIsolir++;
        if (item.status_bayar === "Belum Bayar" && (item.hari_telat === -1 || item.hari_telat === 0)) {
          countTempoDekat++;
        }
      }
    }
    if (!item.is_nonaktif && isConfirmed) {
      if (item.tipe_billing === "Anniversary Billing") countAnniv++;
      else countFixed++;
    }
  }

  const elOmzet = document.getElementById("stat-bill-omzet");
  const elLunas = document.getElementById("stat-bill-lunas");
  const elLunasCnt = document.getElementById("stat-bill-lunas-count");
  const elBelum = document.getElementById("stat-bill-belum");
  const elTempoInfo = document.getElementById("stat-bill-tempo-info");
  const elIsolir = document.getElementById("stat-bill-isolir");
  const elKomp = document.getElementById("stat-bill-komposisi");

  if (elOmzet) elOmzet.textContent = formatRupiahBill(totalOmzet);
  if (elLunas) elLunas.textContent = formatRupiahBill(totalLunas);
  if (elLunasCnt) elLunasCnt.textContent = `${countLunas} Klien Lunas`;
  if (elBelum) elBelum.textContent = formatRupiahBill(totalBelum);
  if (elTempoInfo) elTempoInfo.textContent = `${countTempoDekat} Jatuh Tempo H-1 / H-0`;
  if (elIsolir) elIsolir.textContent = `${countIsolir} Klien`;
  if (elKomp) elKomp.textContent = `${countFixed} Fixed • ${countAnniv} Anniv`;

  const rows = allBillingData.filter((r) => {
    const isConfirmed = r.jatuh_tempo_confirmed !== false;
    const mTipe = fTipe === "ALL" || r.tipe_billing === fTipe;
    let mStatus = false;
    if (fStatus === "ALL") {
      mStatus = true;
    } else if (fStatus === "Perlu Jatuh Tempo") {
      mStatus = !r.is_nonaktif && !isConfirmed;
    } else if (fStatus === "Akan Jatuh Tempo") {
      mStatus = !r.is_nonaktif && isConfirmed && !r.is_gratis && r.status_bayar === "Belum Bayar" && r.hari_telat === -1;
    } else if (fStatus === "Jatuh Tempo Hari Ini") {
      mStatus = !r.is_nonaktif && isConfirmed && !r.is_gratis && r.status_bayar === "Belum Bayar" && r.hari_telat === 0;
    } else {
      mStatus = r.status_bayar === fStatus;
    }
    const mOdp = fOdp === "ALL" || r.odp === fOdp;
    const mKey =
      !key ||
      String(r.nama || "").toLowerCase().includes(key) ||
      String(r.id_secret || "").toLowerCase().includes(key) ||
      String(r.id_psb || "").toLowerCase().includes(key);
    return mTipe && mStatus && mOdp && mKey;
  });

  if (fSort === "ASC" || fSort === "DESC") {
    rows.sort((a, b) => {
      if (a.is_nonaktif && !b.is_nonaktif) return 1;
      if (!a.is_nonaktif && b.is_nonaktif) return -1;
      if (a.is_gratis && !b.is_gratis) return 1;
      if (!a.is_gratis && b.is_gratis) return -1;
      if (a.due_timestamp !== b.due_timestamp) {
        return fSort === "ASC" ? a.due_timestamp - b.due_timestamp : b.due_timestamp - a.due_timestamp;
      }
      return String(a.nama).localeCompare(String(b.nama), "id");
    });
  }

  const infoBill = document.getElementById("info-jumlah-billing");
  if (infoBill) {
    infoBill.className = "badge bg-primary-soft text-primary rounded-pill mono-num px-2 py-1";
    infoBill.textContent = `${rows.length} tagihan`;
  }

  // Hitung batas halaman aktif
  const totalItems = rows.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / billingPageSize));
  if (billingCurrentPage > totalPages) billingCurrentPage = totalPages;
  if (billingCurrentPage < 1) billingCurrentPage = 1;

  const startIdx = (billingCurrentPage - 1) * billingPageSize;
  const endIdx = Math.min(startIdx + billingPageSize, totalItems);
  const pageRows = rows.slice(startIdx, endIdx);

  if (!pageRows.length) {
    tbody.innerHTML =
      '<tr class="empty-row"><td colspan="6" class="text-center py-4 text-muted-custom">Tidak ada data tagihan pelanggan yang cocok.</td></tr>';
    renderBillingPagination(0, 1, 0, 0);
    return;
  }

  tbody.innerHTML = pageRows
    .map((r) => {
      const isConfirmed = r.jatuh_tempo_confirmed !== false;
      const isAnniv = r.tipe_billing === "Anniversary Billing";
      const isLunas = r.status_bayar === "Lunas";
      const isIsolir = r.status_bayar === "Isolir";
      const isNonaktif = r.is_nonaktif;

      // 1. Tahap awal dari PSB: HANYA tampilkan tombol EDIT DATA
      if (!isNonaktif && !isConfirmed) {
        const badgePerlu = '<span class="badge bg-warning text-dark rounded-pill">Perlu Atur Tempo</span>';
        const infoPsb = r.tgl_pasang
          ? `<small class="text-muted-custom">Tgl PSB: ${formatTanggalBilling(r.tgl_pasang)}</small>`
          : '<small class="text-muted-custom">Menunggu input jatuh tempo</small>';

        return `
        <tr>
          <td class="mob-card-head">
            <div class="mob-head-top">
              <div class="fw-800 mob-head-title">${r.nama}</div>
              <div class="d-lg-none mob-head-badge">${badgePerlu}</div>
            </div>
            <small class="mono-num text-muted-custom d-block mt-1">${r.id_secret} • ${r.odp} (P${r.port})</small>
          </td>
          <td data-label="Tagihan & Paket">
            <div class="fw-800 mono-num text-emerald">${formatRupiahBill(r.nominal)}</div>
            <small class="text-muted-custom">${r.paket}</small>
          </td>
          <td data-label="Siklus">
            <span class="badge bg-primary-soft text-primary rounded-pill">Anniversary</span>
          </td>
          <td data-label="Jatuh Tempo">
            <span class="fw-700 text-warning">Belum Diatur</span>
            <div>${infoPsb}</div>
          </td>
          <td class="d-none d-lg-table-cell" data-label="Status">
            <div>${badgePerlu}</div>
            <div class="mt-1"><small class="text-muted-custom">Klik Edit Data untuk mengisi jatuh tempo</small></div>
          </td>
          <td class="mob-card-actions text-end" data-label="Aksi">
            <div class="mob-btn-group d-inline-flex justify-content-end gap-1">
              <button type="button" class="btn btn-primary-solid" onclick="openEditDataKlienForm(${r.pelanggan_id})" title="Isi Tanggal PSB, Siklus & Jatuh Tempo">
                <i class="bi bi-pencil-square"></i><span>Edit Data</span>
              </button>
            </div>
          </td>
        </tr>`;
      }

      // 2. Setelah Edit Data disimpan: tombol EDIT DATA hilang, muncul tombol Lunas, WA, dan Atur Tagihan (Responsif Ikon PSB)
      const tipeBadge = isAnniv
        ? '<span class="badge bg-primary-soft text-primary rounded-pill">Anniversary</span>'
        : '<span class="badge bg-emerald-soft text-emerald rounded-pill">Fixed</span>';

      const jadwalMain = isNonaktif
        ? '<span class="fw-700 text-muted-custom">Berhenti Langganan</span>'
        : r.is_gratis
        ? '<span class="fw-700 text-muted-custom">Bebas Tagihan</span>'
        : isAnniv
        ? `<span class="fw-700 text-primary mono-num">${formatTanggalBilling(r.tgl_anniversary)}</span>`
        : `<span class="fw-700 text-emerald mono-num">Tgl ${r.tgl_fixed} / bln</span>`;

      const jadwalSub = isNonaktif
        ? "Secret PPPoE Disabled"
        : r.is_gratis
        ? "Non-Tagihan (Rp 0)"
        : isAnniv
        ? "Tgl / Bln / Thn"
        : "Siklus Bulanan Tetap";

      let stBadge = "";
      let infoTelat = "";
      if (isNonaktif) {
        stBadge = '<span class="badge bg-secondary rounded-pill">NONAKTIF</span>';
        infoTelat = '<small class="text-muted-custom">Putus Langganan / Disabled</small>';
      } else if (r.is_gratis) {
        stBadge = '<span class="badge bg-primary-soft text-primary rounded-pill">RP 0</span>';
        infoTelat = '<small class="text-emerald">Kebal Isolir Otomatis</small>';
      } else if (isLunas) {
        stBadge = '<span class="badge bg-success rounded-pill">Lunas</span>';
        infoTelat = '<small class="text-emerald">Layanan Aktif</small>';
      } else if (isIsolir) {
        stBadge = '<span class="badge bg-danger rounded-pill">ISOLIR</span>';
        infoTelat =
          r.hari_telat > 1
            ? `<small class="text-danger fw-700">Lewat ${r.hari_telat} hari dari tempo</small>`
            : '<small class="text-danger">Diisolir Manual</small>';
      } else {
        stBadge = '<span class="badge bg-warning text-dark rounded-pill">Belum Bayar</span>';
        if (r.hari_telat === -1) {
          infoTelat = '<small class="text-warning fw-700">Akan Jatuh Tempo (H-1)</small>';
        } else if (r.hari_telat === 0) {
          infoTelat = '<small class="text-primary fw-700">Jatuh Tempo Hari Ini</small>';
        } else if (r.hari_telat === 1) {
          infoTelat = '<small class="text-danger fw-700">Telat 1 hari (Besok Isolir)</small>';
        } else {
          infoTelat = '<small class="text-muted-custom">Menunggu Pembayaran</small>';
        }
      }

      let btnWaHtml = "";
      if (!isNonaktif && !r.is_gratis && isLunas) {
        btnWaHtml = `<button type="button" class="btn btn-billing-success btn-act-icon" onclick="kirimWaBillingDariBroadcast('LUNAS', ${r.pelanggan_id})" title="Kirim Struk Lunas via WA"><i class="bi bi-whatsapp"></i><span class="d-lg-none">Kirim WA</span></button>`;
      } else if (!isNonaktif && !r.is_gratis && (isIsolir || r.hari_telat >= 1)) {
        btnWaHtml = `<button type="button" class="btn btn-billing-danger btn-act-icon" onclick="kirimWaBillingDariBroadcast('ISOLIR', ${r.pelanggan_id})" title="Kirim Notifikasi Isolir via WA"><i class="bi bi-whatsapp"></i><span class="d-lg-none">WA Isolir</span></button>`;
      } else if (!isNonaktif && !r.is_gratis) {
        btnWaHtml = `<button type="button" class="btn btn-billing-primary btn-act-icon" onclick="kirimWaBillingDariBroadcast('TAGIH', ${r.pelanggan_id})" title="Kirim Pengingat Tagihan via WA"><i class="bi bi-whatsapp"></i><span class="d-lg-none">Tagih WA</span></button>`;
      }

      const btnLunasCepat =
        !isNonaktif && !r.is_gratis && !isLunas
          ? `<button type="button" class="btn btn-billing-success btn-act-icon" onclick="tandaiLunasCepat(${r.pelanggan_id})" title="Tandai Lunas, Catat Kas & Buka Isolir"><i class="bi bi-check2-circle"></i><span class="d-lg-none">Lunas</span></button>`
          : "";

      const btnNonaktif =
        !isNonaktif && isIsolir
          ? `<button type="button" class="btn btn-billing-danger btn-act-icon" onclick="nonaktifkanKlienTerisolir(${r.pelanggan_id})" title="Putus Langganan & Disable PPPoE"><i class="bi bi-person-slash"></i><span class="d-lg-none">Nonaktif</span></button>`
          : "";

      const btnCetakBilling =
        !isNonaktif && !r.is_gratis
          ? `<button type="button" class="btn btn-billing-primary btn-act-icon" onclick="bukaPilihanCetakBilling(${r.pelanggan_id})" title="${
              isLunas ? "Cetak Struk Lunas / Kuitansi PDF" : "Cetak Invoice Tagihan"
            }"><i class="bi bi-printer-fill"></i><span class="d-lg-none">Cetak</span></button>`
          : "";

      return `
      <tr ${isNonaktif ? 'style="opacity: 0.72;"' : ""}>
        <td class="mob-card-head">
          <div class="mob-head-top">
            <div class="fw-800 mob-head-title">${r.nama}</div>
            <div class="d-lg-none mob-head-badge">${stBadge}</div>
          </div>
          <small class="mono-num text-muted-custom d-block mt-1">${r.id_secret} • ${r.odp} (P${r.port})</small>
          <div class="d-lg-none mt-1">${infoTelat}</div>
        </td>
        <td data-label="Tagihan & Paket">
          <div class="fw-800 mono-num text-emerald">${formatRupiahBill(r.nominal)}</div>
          <small class="text-muted-custom">${r.paket}</small>
        </td>
        <td data-label="Siklus">${tipeBadge}</td>
        <td data-label="Jatuh Tempo">
          <div>${jadwalMain}</div>
          <small class="text-muted-custom">${jadwalSub}</small>
        </td>
        <td class="d-none d-lg-table-cell" data-label="Status">
          <div>${stBadge}</div>
          <div class="mt-1">${infoTelat}</div>
        </td>
        <td class="mob-card-actions text-end" data-label="Aksi">
          <div class="mob-btn-group d-inline-flex justify-content-end gap-1">
            ${btnLunasCepat}
            ${btnCetakBilling}
            ${btnWaHtml}
            ${btnNonaktif}
            <button type="button" class="btn btn-act-edit btn-act-icon" onclick="openBillingForm(${r.pelanggan_id})" title="Atur Siklus & Status Tagihan">
              <i class="bi bi-sliders"></i><span class="d-lg-none">Atur Tagihan</span>
            </button>
          </div>
        </td>
      </tr>`;
    })
    .join("");

  renderBillingPagination(totalItems, totalPages, startIdx, endIdx);
}

function openEditDataKlienForm(pelangganId) {
  const container = document.getElementById("billing-form-container");
  if (!container) return;

  const r = allBillingData.find((x) => Number(x.pelanggan_id) === Number(pelangganId));
  if (!r) return showToast("Data klien tidak ditemukan", "error");

  const isConfirmed = r.jatuh_tempo_confirmed !== false;
  const isFixed = r.tipe_billing === "Fixed Billing";
  const tglPsbVal = normalizeIsoDateBilling(r.tgl_pasang);
  const tglFixedVal = isConfirmed && r.tgl_fixed && r.tgl_fixed !== "-" ? r.tgl_fixed : "";
  const tglAnnivVal = isConfirmed ? normalizeIsoDateBilling(r.tgl_anniversary) : "";

  container.innerHTML = `
    <div class="inline-form-card shadow-sm">
      <div class="inline-form-header pb-3 mb-4 border-bottom">
        <div>
          <h6 class="inline-form-title mb-0">Edit Data Klien: ${r.nama}</h6>
          <small class="text-muted-custom">PPPoE: <span class="mono-num fw-700">${r.id_secret}</span> • Paket: ${r.paket} • ODP: ${r.odp}</small>
        </div>
        <button type="button" class="btn-close-inline" onclick="closeBillingForm()" title="Tutup" aria-label="Tutup">
          <i class="bi bi-x-lg"></i><span class="d-none d-sm-inline">Tutup</span>
        </button>
      </div>

      <form id="form-edit-data-klien" class="psb-unified-form">
        <div class="p-3 p-md-4 rounded-3 border bg-body-tertiary mb-4">
          <div class="d-flex align-items-center gap-2 pb-2 mb-3 border-bottom">
            <span class="badge bg-primary-soft text-primary rounded-2 px-2 py-1"><i class="bi bi-calendar-plus-fill"></i></span>
            <span class="small fw-800 text-uppercase tracking-wide">Data PSB, Siklus Billing & Penetapan Jatuh Tempo</span>
          </div>

          <div class="row g-3">
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Tanggal PSB (Input Teknisi)</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-calendar-check text-primary"></i></span>
                <input type="date" id="edit-tgl-psb" class="form-control bg-subtle-input mono-num fw-600" value="${tglPsbVal}" readonly>
              </div>
            </div>

            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Siklus Billing <span class="text-danger">*</span></label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-arrow-repeat text-primary"></i></span>
                <select id="edit-siklus" class="form-select">
                  <option value="Anniversary Billing" ${!isFixed ? "selected" : ""}>Anniversary Billing</option>
                  <option value="Fixed Billing" ${isFixed ? "selected" : ""}>Fixed Billing</option>
                </select>
              </div>
            </div>

            <div class="col-md-4" id="box-edit-anniv" style="display: ${!isFixed ? "block" : "none"};">
              <label class="form-label small fw-600 mb-1">Tanggal Jatuh Tempo <span class="text-danger">*</span></label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-calendar-event text-danger"></i></span>
                <input type="date" id="edit-tgl-anniv" class="form-control mono-num" value="${tglAnnivVal}">
              </div>
            </div>

            <div class="col-md-4" id="box-edit-fixed" style="display: ${isFixed ? "block" : "none"};">
              <label class="form-label small fw-600 mb-1">Tanggal Jatuh Tempo Bulanan (1–28) <span class="text-danger">*</span></label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-calendar-date text-emerald"></i></span>
                <input type="number" id="edit-tgl-fixed" class="form-control mono-num" min="1" max="28" value="${tglFixedVal}" placeholder="Contoh: 10">
              </div>
            </div>
          </div>
        </div>

        <div class="d-flex flex-wrap justify-content-end gap-2 pt-2 border-top">
          <button type="button" class="btn btn-subtle px-4" onclick="closeBillingForm()">Batal</button>
          <button type="submit" id="btn-simpan-data-klien" class="btn btn-primary-solid px-4">
            <i class="bi bi-floppy-fill me-1"></i> Simpan Data
          </button>
        </div>
      </form>
    </div>`;

  container.scrollIntoView({ behavior: "smooth", block: "nearest" });

  const siklusEl = document.getElementById("edit-siklus");
  siklusEl.onchange = () => {
    const fixedSel = siklusEl.value === "Fixed Billing";
    document.getElementById("box-edit-fixed").style.display = fixedSel ? "block" : "none";
    document.getElementById("box-edit-anniv").style.display = fixedSel ? "none" : "block";
  };

  document.getElementById("form-edit-data-klien").onsubmit = async (e) => {
    e.preventDefault();
    const siklus = siklusEl.value;
    const tglPsb = document.getElementById("edit-tgl-psb").value;
    const tglAnniv = document.getElementById("edit-tgl-anniv").value;
    const tglFixed = document.getElementById("edit-tgl-fixed").value;

    if (siklus === "Anniversary Billing" && !tglAnniv) {
      return showToast("Tanggal jatuh tempo wajib diisi terlebih dahulu.", "warning");
    }
    if (siklus === "Fixed Billing" && (!tglFixed || Number(tglFixed) < 1 || Number(tglFixed) > 28)) {
      return showToast("Tanggal jatuh tempo bulanan (1–28) wajib diisi.", "warning");
    }

    const btn = document.getElementById("btn-simpan-data-klien");
    const asli = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span> Menyimpan...';

    try {
      const res = await apiFetch("/api/billing/setup-klien", {
        method: "POST",
        body: JSON.stringify({
          pelanggan_id: r.pelanggan_id,
          tgl_pasang: tglPsb,
          tipe_billing: siklus,
          tgl_anniversary: tglAnniv,
          tgl_fixed: tglFixed,
        }),
      });
      closeBillingForm();
      showToast(res.message || "Data klien berhasil disimpan.");
      await loadBilling(false);
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      btn.disabled = false;
      btn.innerHTML = asli;
    }
  };
}

function openBillingForm(pelangganId) {
  const container = document.getElementById("billing-form-container");
  if (!container) return;

  const r = allBillingData.find((x) => Number(x.pelanggan_id) === Number(pelangganId));
  if (!r) return showToast("Data tagihan pelanggan tidak ditemukan", "error");

  billingEditUpdatedAt = r.updated_at || "";
  const isFixed = r.tipe_billing === "Fixed Billing";
  const tglFixedVal = r.tgl_fixed && r.tgl_fixed !== "-" ? r.tgl_fixed : "10";
  const tglAnnivVal = normalizeIsoDateBilling(r.tgl_anniversary) || getTodayLocalIsoBilling();

  container.innerHTML = `
    <div class="inline-form-card shadow-sm">
      <div class="inline-form-header pb-3 mb-4 border-bottom">
        <div>
          <h6 class="inline-form-title mb-0">Atur Tagihan & Siklus: ${r.nama}</h6>
          <small class="text-muted-custom">PPPoE: <span class="mono-num fw-700">${r.id_secret}</span> • Paket: ${r.paket} • ODP: ${r.odp}</small>
        </div>
        <button type="button" class="btn-close-inline" onclick="closeBillingForm()" title="Tutup" aria-label="Tutup">
          <i class="bi bi-x-lg"></i><span class="d-none d-sm-inline">Tutup</span>
        </button>
      </div>

      <form id="form-billing" class="psb-unified-form">
        <div class="p-3 p-md-4 rounded-3 border bg-body-tertiary mb-4">
          <div class="d-flex align-items-center gap-2 pb-2 mb-3 border-bottom">
            <span class="badge bg-primary-soft text-primary rounded-2 px-2 py-1"><i class="bi bi-calendar-check-fill"></i></span>
            <span class="small fw-800 text-uppercase tracking-wide">1. Siklus Penagihan & Jadwal Jatuh Tempo</span>
          </div>

          <div class="row g-3">
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Pelanggan & ID Secret</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-person-check text-primary"></i></span>
                <input type="text" class="form-control bg-subtle-input fw-600" value="${r.nama} (${r.id_secret})" readonly>
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Tipe Siklus Billing <span class="text-danger">*</span></label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-arrow-repeat text-primary"></i></span>
                <select id="bill-tipe" class="form-select">
                  <option value="Anniversary Billing" ${!isFixed ? "selected" : ""}>Anniversary Billing (Sesuai Tgl Pasang/Bayar)</option>
                  <option value="Fixed Billing" ${isFixed ? "selected" : ""}>Fixed Billing (Tanggal Tetap Tiap Bulan)</option>
                </select>
              </div>
            </div>
            <div class="col-md-4" id="box-bill-fixed" style="display: ${isFixed ? "block" : "none"};">
              <label class="form-label small fw-600 mb-1">Tanggal Jatuh Tempo Bulanan (1–28)</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-calendar-date text-emerald"></i></span>
                <input type="number" id="bill-tgl-fixed" class="form-control mono-num" min="1" max="28" value="${tglFixedVal}" placeholder="Contoh: 10">
              </div>
            </div>
            <div class="col-md-4" id="box-bill-anniv" style="display: ${!isFixed ? "block" : "none"};">
              <label class="form-label small fw-600 mb-1">Tanggal Jatuh Tempo Berikutnya</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-calendar-event text-primary"></i></span>
                <input type="date" id="bill-tgl-anniv" class="form-control mono-num" value="${tglAnnivVal}">
              </div>
            </div>
          </div>
        </div>

        <div class="p-3 p-md-4 rounded-3 border bg-body-tertiary mb-4">
          <div class="d-flex align-items-center gap-2 pb-2 mb-3 border-bottom">
            <span class="badge bg-emerald-soft text-emerald rounded-2 px-2 py-1"><i class="bi bi-cash-coin"></i></span>
            <span class="small fw-800 text-uppercase tracking-wide">2. Nominal Tagihan, Status & Sinkronisasi MikroTik</span>
          </div>

          <div class="row g-3">
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Nominal Tagihan Bulanan (Rp)</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text fw-700 text-emerald">Rp</span>
                <input type="number" id="bill-nominal" class="form-control mono-num fw-700" min="0" step="1000" value="${r.nominal || 0}" placeholder="Contoh: 150000" required>
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Status Pembayaran & Layanan</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-shield-check text-warning"></i></span>
                <select id="bill-status-bayar" class="form-select">
                  <option value="Belum Bayar" ${r.status_bayar === "Belum Bayar" ? "selected" : ""}>Belum Bayar</option>
                  <option value="Lunas" ${r.status_bayar === "Lunas" ? "selected" : ""}>Lunas (Aktifkan & Catat Kas)</option>
                  <option value="Isolir" ${r.status_bayar === "Isolir" ? "selected" : ""}>Isolir (Alihkan ke Profil Isolir)</option>
                  <option value="Nonaktif" ${r.status_bayar === "Nonaktif" ? "selected" : ""}>Nonaktif (Putus Langganan / Disable PPPoE)</option>
                </select>
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Metode Pembayaran (Jika Lunas)</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-credit-card text-primary"></i></span>
                <select id="bill-metode" class="form-select">
                  <option value="Transfer / Tunai">Transfer / Tunai</option>
                  <option value="Transfer Bank">Transfer Bank</option>
                  <option value="Cash / Tunai">Cash / Tunai</option>
                  <option value="QRIS / E-Wallet">QRIS / E-Wallet</option>
                </select>
              </div>
            </div>
          </div>
        </div>

        <div class="d-flex flex-wrap justify-content-end gap-2 pt-2 border-top">
          <button type="button" class="btn btn-subtle px-4" onclick="closeBillingForm()">Batal</button>
          <button type="submit" id="btn-submit-billing" class="btn btn-primary-solid px-4">
            <i class="bi bi-floppy-fill me-1"></i> Simpan Pengaturan Tagihan
          </button>
        </div>
      </form>
    </div>`;

  container.scrollIntoView({ behavior: "smooth", block: "nearest" });

  const tipeEl = document.getElementById("bill-tipe");
  tipeEl.onchange = () => {
    const fixedSelected = tipeEl.value === "Fixed Billing";
    document.getElementById("box-bill-fixed").style.display = fixedSelected ? "block" : "none";
    document.getElementById("box-bill-anniv").style.display = fixedSelected ? "none" : "block";
  };

  document.getElementById("form-billing").onsubmit = async (e) => {
    e.preventDefault();
    const btn = document.getElementById("btn-submit-billing");
    const asli = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span> Menyimpan...';

    const stBaru = document.getElementById("bill-status-bayar").value;
    const payload = {
      pelanggan_id: r.pelanggan_id,
      tipe_billing: tipeEl.value,
      tgl_fixed: document.getElementById("bill-tgl-fixed").value,
      tgl_anniversary: document.getElementById("bill-tgl-anniv").value,
      nominal: document.getElementById("bill-nominal").value,
      status_bayar: stBaru,
      metode_bayar: document.getElementById("bill-metode").value,
      no_invoice: stBaru === "Lunas" ? generateNomorInvoice() : r.no_invoice || "",
      expected_updated_at: billingEditUpdatedAt,
      izinkan_aktifkan_kembali: Boolean(r.is_nonaktif && stBaru !== "Nonaktif"),
    };

    try {
      const res = await apiFetch("/api/billing/save", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      closeBillingForm();
      if (res.conflict) {
        showToast(res.message, "warning");
      } else {
        showToast(res.message || "Pengaturan tagihan berhasil disimpan");
      }
      await loadBilling(false);
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      btn.disabled = false;
      btn.innerHTML = asli;
    }
  };
}

function closeBillingForm() {
  billingEditUpdatedAt = "";
  closeInlineForm("billing-form-container");
}

// Kunci re-entry agar klik ganda tidak memproses pelunasan dua kali.
let _lunasProses = false;

async function tandaiLunasCepat(pelangganId) {
  if (_lunasProses) return;
  _lunasProses = true;
  try {
    await _tandaiLunasCepat(pelangganId);
  } finally {
    _lunasProses = false;
  }
}

async function _tandaiLunasCepat(pelangganId) {
  const r = allBillingData.find((x) => Number(x.pelanggan_id) === Number(pelangganId));
  if (!r) return;

  let nextAnniv = normalizeIsoDateBilling(r.tgl_anniversary);
  const todayIso = getTodayLocalIsoBilling();

  if (r.tipe_billing === "Anniversary Billing" && nextAnniv) {
    const sedangIsolir = r.status_bayar === "Isolir" || String(r.status_layanan).toUpperCase() === "ISOLIR";
    const calonTempoNormal = tambahSatuBulanIso(nextAnniv);
    const resetDariTglBayar = sedangIsolir || calonTempoNormal <= todayIso;

    nextAnniv = resetDariTglBayar ? tambahSatuBulanIso(todayIso) : calonTempoNormal;

    const infoPerpanjangan = resetDariTglBayar
      ? `• Jatuh tempo baru: ${formatTanggalBilling(nextAnniv)} (+1 bulan dari tanggal bayar hari ini)`
      : `• Jatuh tempo diperpanjang ke: ${formatTanggalBilling(nextAnniv)}`;

    if (
      !confirm(
        `Tandai LUNAS untuk ${r.nama} (${formatRupiahBill(
          r.nominal
        )})?\n\n• Pemasukan otomatis dicatat ke menu Keuangan\n• Status Isolir (jika ada) otomatis dibuka di MikroTik\n${infoPerpanjangan}`
      )
    ) {
      return;
    }
  } else {
    if (
      !confirm(
        `Tandai tagihan ${r.nama} (${formatRupiahBill(
          r.nominal
        )}) menjadi LUNAS, catat ke Keuangan, dan aktifkan layanan?`
      )
    ) {
      return;
    }
  }

  try {
    const res = await apiFetch("/api/billing/save", {
      method: "POST",
      body: JSON.stringify({
        pelanggan_id: r.pelanggan_id,
        tipe_billing: r.tipe_billing,
        tgl_fixed: r.tgl_fixed,
        tgl_anniversary: nextAnniv,
        nominal: r.nominal,
        status_bayar: "Lunas",
        aksi_bayar: true,
        catat_keuangan: true,
        metode_bayar: "Transfer / Tunai",
        no_invoice: generateNomorInvoice(),
        expected_updated_at: r.updated_at || "",
      }),
    });

    if (res.conflict) {
      showToast(res.message, "warning");
    } else {
      showToast(res.message || `Pembayaran ${r.nama} berhasil dicatat`);
    }
    await loadBilling(false);
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function nonaktifkanKlienTerisolir(pelangganId) {
  const r = allBillingData.find((x) => Number(x.pelanggan_id) === Number(pelangganId));
  if (!r) return;

  const ok = confirm(
    `NONAKTIFKAN (Putus Langganan) klien berikut?\n\n` +
      `• Pelanggan: ${r.nama} (${r.id_secret})\n` +
      `• Status Pelanggan & Billing diubah menjadi NONAKTIF\n` +
      `• Secret PPPoE di MikroTik otomatis di-DISABLE\n` +
      `• Tagihan bulanan & auto-isolir dihentikan`
  );
  if (!ok) return;

  try {
    const res = await apiFetch(`/api/billing/${r.pelanggan_id}/nonaktif`, {
      method: "POST",
      body: JSON.stringify({ expected_updated_at: r.updated_at || "" }),
    });
    if (res.conflict) {
      showToast(res.message, "warning");
    } else {
      showToast(res.message || `Pelanggan ${r.nama} berhasil dinonaktifkan`);
    }
    await loadBilling(false);
  } catch (err) {
    showToast(err.message, "error");
  }
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    const pageBill = document.getElementById("page-billing");
    const formContainer = document.getElementById("billing-form-container");
    const sedangEdit = formContainer && formContainer.innerHTML.trim() !== "";
    const isActivePage = pageBill && pageBill.classList.contains("active");
    if (isActivePage && !sedangEdit && Date.now() - lastBillingFetchTime > 15000) {
      loadBilling(false);
    }
  }
});

// ============================================================
// MESIN CETAK STRUK THERMAL (58MM) & INVOICE TAGIHAN (A5/PDF)
// ============================================================
function escapeHtmlBill(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function htmlPembayaranBilling(brand, compact = false) {
  const b = brand || {};
  const adaRek = Boolean(b.rekeningBank || b.rekeningNomor);
  const adaQris = Boolean(b.qrisUrl);
  if (!adaRek && !adaQris) return "";
  const baris = [];
  if (adaRek) {
    const bank = [b.rekeningBank, b.rekeningNomor].filter(Boolean).join(" ");
    baris.push(
      `<div style="margin:2px 0;">${compact ? "TF: " : "Transfer: "}<strong>${escapeHtmlBill(bank)}</strong>${
        b.rekeningNama ? ` a/n ${escapeHtmlBill(b.rekeningNama)}` : ""
      }</div>`
    );
  }
  if (adaQris) {
    baris.push(
      `<div style="margin:6px 0;">${compact ? "" : "QRIS: "}<img src="${escapeHtmlBill(
        b.qrisUrl
      )}" alt="QRIS" style="width:${compact ? "90px" : "130px"};max-width:100%;height:auto;display:block;margin-top:2px;"></div>`
    );
  }
  return baris.join("");
}

function eksekusiIframePrintBilling(htmlDoc) {
  let frame = document.getElementById("billing-hidden-print-frame");
  if (!frame) {
    frame = document.createElement("iframe");
    frame.id = "billing-hidden-print-frame";
    frame.style.position = "fixed";
    frame.style.right = "0";
    frame.style.bottom = "0";
    frame.style.width = "0";
    frame.style.height = "0";
    frame.style.border = "0";
    document.body.appendChild(frame);
  }
  const doc = frame.contentWindow.document;
  doc.open();
  doc.write(htmlDoc);
  doc.close();
  setTimeout(() => {
    frame.contentWindow.focus();
    frame.contentWindow.print();
  }, 250);
}

function bukaPilihanCetakBilling(pelangganId) {
  const r = allBillingData.find((x) => Number(x.pelanggan_id) === Number(pelangganId));
  if (!r) return showToast("Data tagihan tidak ditemukan", "error");

  const isLunas = r.status_bayar === "Lunas";
  const noDoc = r.no_invoice || generateNomorInvoice();
  const statusBadge = isLunas
    ? '<span class="badge bg-success rounded-pill">LUNAS</span>'
    : '<span class="badge bg-warning text-dark rounded-pill">BELUM BAYAR</span>';

  setModalSize("default");
  document.getElementById("universalModalTitle").textContent = isLunas
    ? "Cetak Struk Lunas / Kuitansi"
    : "Cetak Invoice Tagihan";

  document.getElementById("universalModalBody").innerHTML = `
    <div class="p-3 rounded-3 border bg-body-tertiary mb-3">
      <div class="d-flex justify-content-between align-items-center mb-1">
        <span class="fw-800">${escapeHtmlBill(r.nama)}</span>
        ${statusBadge}
      </div>
      <div class="small text-muted-custom mono-num mb-2">${escapeHtmlBill(r.id_secret)} • ${escapeHtmlBill(r.paket)}</div>
      <div class="d-flex justify-content-between align-items-center pt-2 border-top">
        <span class="small fw-600 text-muted-custom">Total Tagihan</span>
        <span class="fw-800 mono-num fs-5 text-emerald">${formatRupiahBill(r.nominal)}</span>
      </div>
    </div>

    <div class="d-grid gap-2">
      <button type="button" class="btn btn-primary-solid py-2.5" onclick="cetakDokumenBilling(${r.pelanggan_id}, 'thermal', '${noDoc}')">
        <i class="bi bi-receipt me-2"></i>Cetak Struk Thermal Bluetooth (58mm)
      </button>
      <button type="button" class="btn btn-subtle py-2.5 fw-700" onclick="cetakDokumenBilling(${r.pelanggan_id}, 'invoice', '${noDoc}')">
        <i class="bi bi-file-earmark-pdf-fill text-danger me-2"></i>Cetak Invoice / Simpan PDF (Ukuran A5)
      </button>
      <button type="button" class="btn btn-subtle py-2.5 fw-700" onclick="unduhGambarBilling(${r.pelanggan_id}, '${isLunas ? "thermal" : "invoice"}')">
        <i class="bi bi-download me-2"></i>Unduh Gambar JPEG untuk Dikirim ke WA
      </button>
      ${
        isLunas
          ? `<button type="button" class="btn btn-subtle py-2.5 fw-700 text-success" onclick="unduhGambarBilling(${r.pelanggan_id}, 'thermal', 'wa')">
               <i class="bi bi-whatsapp me-2"></i>Kirim Gambar Kwitansi via WhatsApp
             </button>`
          : ""
      }
      <button type="button" class="btn btn-subtle py-2.5 fw-700" onclick="unduhPdfBilling(${r.pelanggan_id}, '${isLunas ? "thermal" : "invoice"}')">
        <i class="bi bi-filetype-pdf text-danger me-2"></i>Unduh PDF ${isLunas ? "Struk 58mm" : "Invoice A5"} untuk Dikirim ke WA
      </button>
    </div>
  `;
  universalModal.show();
}

function cetakDokumenBilling(pelangganId, format = "thermal", customNoDoc = "") {
  const r = allBillingData.find((x) => Number(x.pelanggan_id) === Number(pelangganId));
  if (!r) return;

  if (typeof universalModal !== "undefined" && universalModal) {
    universalModal.hide();
  }

  const isLunas = r.status_bayar === "Lunas";
  const noDoc = customNoDoc || r.no_invoice || generateNomorInvoice();
  const isAnniv = r.tipe_billing === "Anniversary Billing";
  const tempoText = isAnniv ? formatTanggalBilling(r.tgl_anniversary) : `Tgl ${r.tgl_fixed} / Bulan`;
  const waktuCetak = new Date().toLocaleString("id-ID", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  const kasirNama = (typeof currentUser !== "undefined" && currentUser?.nama) || "Admin";
  const brand = typeof brandInfo === "function" ? brandInfo() : { namaIsp: "Pandawa Network Solution", alamat: "" };

  if (format === "thermal") {
    const htmlThermal = `<!DOCTYPE html>
    <html>
    <head>
      <title>Struk ${escapeHtmlBill(noDoc)}</title>
      <style>
        @page { size: 58mm auto; margin: 2mm; }
        * { box-sizing: border-box; font-family: 'Courier New', Courier, monospace; color: #000; }
        body { width: 54mm; margin: 0 auto; padding: 2px; font-size: 11px; line-height: 1.35; }
        .center { text-align: center; }
        .bold { font-weight: bold; }
        .line { border-top: 1px dashed #000; margin: 6px 0; }
        .row { display: flex; justify-content: space-between; gap: 4px; margin: 2px 0; }
        .status-box { border: 1.5px solid #000; text-align: center; font-weight: bold; padding: 3px; margin: 6px 0; font-size: 12px; }
      </style>
    </head>
    <body>
      <div class="center bold" style="font-size:13px;">${escapeHtmlBill(brand.namaSingkat)}</div>
      <div class="center" style="font-size:10px;">Internet & Fiber Optic Solution<br>${escapeHtmlBill(brand.alamat || "-")}</div>
      <div class="line"></div>
      <div class="row"><span>No:</span><span class="bold">${escapeHtmlBill(noDoc)}</span></div>
      <div class="row"><span>Tgl:</span><span>${escapeHtmlBill(waktuCetak)}</span></div>
      <div class="row"><span>Admin:</span><span>${escapeHtmlBill(kasirNama)}</span></div>
      <div class="line"></div>
      <div class="bold">${escapeHtmlBill(r.nama)}</div>
      <div>ID: ${escapeHtmlBill(r.id_secret)}</div>
      <div>ODP: ${escapeHtmlBill(r.odp)} (Port ${escapeHtmlBill(r.port)})</div>
      <div class="line"></div>
      <div class="row"><span>Paket:</span><span class="bold">${escapeHtmlBill(r.paket)}</span></div>
      <div class="row"><span>Tempo:</span><span>${escapeHtmlBill(tempoText)}</span></div>
      <div class="line"></div>
      <div class="row bold" style="font-size:13px;">
        <span>TOTAL</span>
        <span>${escapeHtmlBill(formatRupiahBill(r.nominal))}</span>
      </div>
      <div class="status-box">${isLunas ? "** LUNAS / PAID **" : "** BELUM BAYAR **"}</div>
      ${htmlPembayaranBilling(brand, true) ? `<div class="line"></div>${htmlPembayaranBilling(brand, true)}` : ""}
      <div class="center" style="font-size:10px; margin-top:6px;">
        Terima kasih atas kepercayaan Anda menggunakan layanan ${escapeHtmlBill(brand.namaIsp)}.
      </div>
    </body>
    </html>`;
    eksekusiIframePrintBilling(htmlThermal);
    return;
  }

  // Format Invoice / Kuitansi Ukuran A5 Landscape (Siap Print / Save PDF)
  const htmlInvoice = `<!DOCTYPE html>
  <html>
  <head>
    <title>Invoice ${escapeHtmlBill(noDoc)}</title>
    <style>
      @page { size: A5 landscape; margin: 10mm; }
      * { box-sizing: border-box; font-family: Arial, Helvetica, sans-serif; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
      body { margin: 0; padding: 0; color: #0f172a; background: #fff; font-size: 12px; }
      .box { border: 1.5px solid #cbd5e1; border-radius: 10px; padding: 16px 20px; }
      .head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #2563eb; padding-bottom: 10px; margin-bottom: 14px; }
      .brand { font-size: 18px; font-weight: 800; color: #1e3a8a; }
      .sub { font-size: 11px; color: #475569; margin-top: 2px; }
      .doc-title { text-align: right; }
      .doc-title h2 { margin: 0; font-size: 16px; color: #2563eb; letter-spacing: 0.5px; }
      .meta { display: flex; justify-content: space-between; margin-bottom: 14px; gap: 20px; }
      .meta-col { flex: 1; background: #f8fafc; padding: 10px 12px; border-radius: 8px; border: 1px solid #e2e8f0; }
      table { width: 100%; border-collapse: collapse; margin-bottom: 14px; }
      th { background: #1e3a8a; color: #fff; text-align: left; padding: 8px 10px; font-size: 11px; }
      td { padding: 9px 10px; border-bottom: 1px solid #e2e8f0; }
      .total-row td { font-weight: 800; font-size: 14px; background: #eff6ff; color: #1e3a8a; border-top: 2px solid #2563eb; }
      .foot { display: flex; justify-content: space-between; align-items: flex-end; margin-top: 12px; }
      .stamp { display: inline-block; padding: 5px 14px; border-radius: 6px; font-weight: 800; font-size: 13px; border: 2px solid ${
        isLunas ? "#059669" : "#d97706"
      }; color: ${isLunas ? "#059669" : "#d97706"}; }
    </style>
  </head>
  <body>
    <div class="box">
      <div class="head">
        <div>
          <div class="brand">${escapeHtmlBill(brand.namaIsp.toUpperCase())}</div>
          <div class="sub">Layanan Internet Broadband & Fiber Optik • ${escapeHtmlBill(brand.alamat || "-")}</div>
        </div>
        <div class="doc-title">
          <h2>${isLunas ? "KUITANSI PEMBAYARAN" : "INVOICE TAGIHAN"}</h2>
          <div class="sub">No: <strong>${escapeHtmlBill(noDoc)}</strong><br>Cetak: ${escapeHtmlBill(waktuCetak)}</div>
        </div>
      </div>

      <div class="meta">
        <div class="meta-col">
          <div style="font-size:10px; color:#64748b; font-weight:700;">DITAGIHKAN KEPADA:</div>
          <div style="font-size:13px; font-weight:800; margin-top:2px;">${escapeHtmlBill(r.nama)}</div>
          <div style="font-size:11px; color:#334155; margin-top:2px;">ID Secret: <strong>${escapeHtmlBill(r.id_secret)}</strong> • ODP: ${escapeHtmlBill(r.odp)} (Port ${escapeHtmlBill(r.port)})</div>
        </div>
        <div class="meta-col">
          <div style="font-size:10px; color:#64748b; font-weight:700;">INFORMASI SIKLUS & TEMPO:</div>
          <div style="font-size:12px; font-weight:700; margin-top:2px;">${escapeHtmlBill(r.tipe_billing)}</div>
          <div style="font-size:11px; color:#334155; margin-top:2px;">Jatuh Tempo: <strong>${escapeHtmlBill(tempoText)}</strong></div>
        </div>
      </div>

      <table>
        <thead>
          <tr>
            <th>Deskripsi Layanan Internet</th>
            <th>Siklus</th>
            <th style="text-align:right;">Nominal</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><strong>Langganan Internet Paket ${escapeHtmlBill(r.paket)}</strong><br><small style="color:#64748b;">Akses Broadband Unlimited Dedicated</small></td>
            <td>Bulanan</td>
            <td style="text-align:right; font-weight:700;">${escapeHtmlBill(formatRupiahBill(r.nominal))}</td>
          </tr>
          <tr class="total-row">
            <td colspan="2">TOTAL PEMBAYARAN</td>
            <td style="text-align:right;">${escapeHtmlBill(formatRupiahBill(r.nominal))}</td>
          </tr>
        </tbody>
      </table>

      <div class="foot">
        <div>
          <div class="stamp">${isLunas ? "STATUS: LUNAS / PAID" : "STATUS: MENUNGGU PEMBAYARAN"}</div>
          <div style="font-size:10px; color:#64748b; margin-top:6px;">Simpan bukti pembayaran ini sebagai referensi transaksi yang sah.</div>
        </div>
        <div style="text-align:center; min-width:150px;">
          <div style="font-size:11px; color:#475569; margin-bottom:28px;">Hormat Kami,</div>
          <div style="font-weight:700; border-top:1px solid #94a3b8; padding-top:4px;">${escapeHtmlBill(kasirNama)}</div>
        </div>
      </div>
    </div>
  </body>
  </html>`;

  eksekusiIframePrintBilling(htmlInvoice);
}

async function unduhGambarBilling(pelangganId, format = "thermal", mode = "download") {
  const r = allBillingData.find((x) => Number(x.pelanggan_id) === Number(pelangganId));
  if (!r) return showToast("Data tagihan tidak ditemukan.", "error");
  if (typeof html2canvas === "undefined") {
    return showToast("Library gambar belum termuat. Pastikan koneksi internet aktif, lalu coba lagi.", "error");
  }
  if (typeof universalModal !== "undefined" && universalModal) universalModal.hide();

  const isLunas = r.status_bayar === "Lunas";
  const noDoc = r.no_invoice || generateNomorInvoice();
  const isAnniv = r.tipe_billing === "Anniversary Billing";
  const tempoText = isAnniv ? formatTanggalBilling(r.tgl_anniversary) : `Tgl ${r.tgl_fixed} / Bulan`;
  const waktuCetak = new Date().toLocaleString("id-ID", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  const kasirNama = (typeof currentUser !== "undefined" && currentUser?.nama) || "Admin";
  const brand = typeof brandInfo === "function" ? brandInfo() : { namaIsp: "Pandawa Network Solution", alamat: "" };
  const isThermal = format === "thermal";

  const htmlDoc = isThermal
    ? `<!DOCTYPE html>
    <html>
    <head>
      <title>Struk ${escapeHtmlBill(noDoc)}</title>
      <style>
        @page { size: 58mm auto; margin: 2mm; }
        * { box-sizing: border-box; font-family: 'Courier New', Courier, monospace; color: #000; }
        body { width: 54mm; margin: 0 auto; padding: 2px; font-size: 11px; line-height: 1.35; }
        .center { text-align: center; }
        .bold { font-weight: bold; }
        .line { border-top: 1px dashed #000; margin: 6px 0; }
        .row { display: flex; justify-content: space-between; gap: 4px; margin: 2px 0; }
        .status-box { border: 1.5px solid #000; text-align: center; font-weight: bold; padding: 3px; margin: 6px 0; font-size: 12px; }
      </style>
    </head>
    <body>
      <div class="center bold" style="font-size:13px;">${escapeHtmlBill(brand.namaSingkat)}</div>
      <div class="center" style="font-size:10px;">Internet & Fiber Optic Solution<br>${escapeHtmlBill(brand.alamat || "-")}</div>
      <div class="line"></div>
      <div class="row"><span>No:</span><span class="bold">${escapeHtmlBill(noDoc)}</span></div>
      <div class="row"><span>Tgl:</span><span>${escapeHtmlBill(waktuCetak)}</span></div>
      <div class="row"><span>Admin:</span><span>${escapeHtmlBill(kasirNama)}</span></div>
      <div class="line"></div>
      <div class="bold">${escapeHtmlBill(r.nama)}</div>
      <div>ID: ${escapeHtmlBill(r.id_secret)}</div>
      <div>ODP: ${escapeHtmlBill(r.odp)} (Port ${escapeHtmlBill(r.port)})</div>
      <div class="line"></div>
      <div class="row"><span>Paket:</span><span class="bold">${escapeHtmlBill(r.paket)}</span></div>
      <div class="row"><span>Tempo:</span><span>${escapeHtmlBill(tempoText)}</span></div>
      <div class="line"></div>
      <div class="row bold" style="font-size:13px;">
        <span>TOTAL</span>
        <span>${escapeHtmlBill(formatRupiahBill(r.nominal))}</span>
      </div>
      <div class="status-box">${isLunas ? "** LUNAS / PAID **" : "** BELUM BAYAR **"}</div>
      ${htmlPembayaranBilling(brand, true) ? `<div class="line"></div>${htmlPembayaranBilling(brand, true)}` : ""}
      <div class="center" style="font-size:10px; margin-top:6px;">
        Terima kasih atas kepercayaan Anda menggunakan layanan ${escapeHtmlBill(brand.namaIsp)}.
      </div>
    </body>
    </html>`
    : `<!DOCTYPE html>
    <html>
    <head>
      <title>Invoice ${escapeHtmlBill(noDoc)}</title>
      <style>
        @page { size: A5 landscape; margin: 10mm; }
        * { box-sizing: border-box; font-family: Arial, Helvetica, sans-serif; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
        body { margin: 0; padding: 0; color: #0f172a; background: #fff; font-size: 12px; }
        .box { border: 1.5px solid #cbd5e1; border-radius: 10px; padding: 16px 20px; }
        .head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #2563eb; padding-bottom: 10px; margin-bottom: 14px; }
        .brand { font-size: 18px; font-weight: 800; color: #1e3a8a; }
        .sub { font-size: 11px; color: #475569; margin-top: 2px; }
        .doc-title { text-align: right; }
        .doc-title h2 { margin: 0; font-size: 16px; color: #2563eb; letter-spacing: 0.5px; }
        .meta { display: flex; justify-content: space-between; margin-bottom: 14px; gap: 20px; }
        .meta-col { flex: 1; background: #f8fafc; padding: 10px 12px; border-radius: 8px; border: 1px solid #e2e8f0; }
        table { width: 100%; border-collapse: collapse; margin-bottom: 14px; }
        th { background: #1e3a8a; color: #fff; text-align: left; padding: 8px 10px; font-size: 11px; }
        td { padding: 9px 10px; border-bottom: 1px solid #e2e8f0; }
        .total-row td { font-weight: 800; font-size: 14px; background: #eff6ff; color: #1e3a8a; border-top: 2px solid #2563eb; }
        .foot { display: flex; justify-content: space-between; align-items: flex-end; margin-top: 12px; }
        .stamp { display: inline-block; padding: 5px 14px; border-radius: 6px; font-weight: 800; font-size: 13px; border: 2px solid ${isLunas ? "#059669" : "#d97706"}; color: ${isLunas ? "#059669" : "#d97706"}; }
      </style>
    </head>
    <body>
      <div class="box">
        <div class="head">
          <div>
            <div class="brand">${escapeHtmlBill(brand.namaIsp.toUpperCase())}</div>
            <div class="sub">Layanan Internet Broadband & Fiber Optik • ${escapeHtmlBill(brand.alamat || "-")}</div>
          </div>
          <div class="doc-title">
            <h2>${isLunas ? "KUITANSI PEMBAYARAN" : "INVOICE TAGIHAN"}</h2>
            <div class="sub">No: <strong>${escapeHtmlBill(noDoc)}</strong><br>Cetak: ${escapeHtmlBill(waktuCetak)}</div>
          </div>
        </div>
        <div class="meta">
          <div class="meta-col">
            <div style="font-size:10px; color:#64748b; font-weight:700;">DITAGIHKAN KEPADA:</div>
            <div style="font-size:13px; font-weight:800; margin-top:2px;">${escapeHtmlBill(r.nama)}</div>
            <div style="font-size:11px; color:#334155; margin-top:2px;">ID Secret: <strong>${escapeHtmlBill(r.id_secret)}</strong> • ODP: ${escapeHtmlBill(r.odp)} (Port ${escapeHtmlBill(r.port)})</div>
          </div>
          <div class="meta-col">
            <div style="font-size:10px; color:#64748b; font-weight:700;">INFORMASI SIKLUS & TEMPO:</div>
            <div style="font-size:12px; font-weight:700; margin-top:2px;">${escapeHtmlBill(r.tipe_billing)}</div>
            <div style="font-size:11px; color:#334155; margin-top:2px;">Jatuh Tempo: <strong>${escapeHtmlBill(tempoText)}</strong></div>
          </div>
        </div>
        <table>
          <thead>
            <tr>
              <th>Deskripsi Layanan Internet</th>
              <th>Siklus</th>
              <th style="text-align:right;">Nominal</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><strong>Langganan Internet Paket ${escapeHtmlBill(r.paket)}</strong><br><small style="color:#64748b;">Akses Broadband Unlimited Dedicated</small></td>
              <td>Bulanan</td>
              <td style="text-align:right; font-weight:700;">${escapeHtmlBill(formatRupiahBill(r.nominal))}</td>
            </tr>
            <tr class="total-row">
              <td colspan="2">TOTAL PEMBAYARAN</td>
              <td style="text-align:right;">${escapeHtmlBill(formatRupiahBill(r.nominal))}</td>
            </tr>
          </tbody>
        </table>
        ${
          htmlPembayaranBilling(brand, false)
            ? `<div style="margin-bottom:10px;padding:8px 12px;border:1px dashed #94a3b8;border-radius:8px;font-size:11px;">
                 <div style="font-size:10px;color:#64748b;font-weight:700;margin-bottom:2px;">INFORMASI PEMBAYARAN</div>
                 ${htmlPembayaranBilling(brand, false)}
               </div>`
            : ""
        }
        <div class="foot">
          <div>
            <div class="stamp">${isLunas ? "STATUS: LUNAS / PAID" : "STATUS: MENUNGGU PEMBAYARAN"}</div>
            <div style="font-size:10px; color:#64748b; margin-top:6px;">Simpan bukti pembayaran ini sebagai referensi transaksi yang sah.</div>
          </div>
          <div style="text-align:center; min-width:150px;">
            <div style="font-size:11px; color:#475569; margin-bottom:28px;">Hormat Kami,</div>
            <div style="font-weight:700; border-top:1px solid #94a3b8; padding-top:4px;">${escapeHtmlBill(kasirNama)}</div>
          </div>
        </div>
      </div>
    </body>
    </html>`;

  let frame = document.getElementById("billing-pdf-frame");
  if (!frame) {
    frame = document.createElement("iframe");
    frame.id = "billing-pdf-frame";
    frame.style.cssText = "position:fixed;left:-12000px;top:0;border:0;";
    document.body.appendChild(frame);
  }
  frame.style.width = isThermal ? "280px" : "1000px";
  frame.style.height = isThermal ? "1500px" : "800px";
  const doc = frame.contentWindow.document;
  doc.open();
  doc.write(htmlDoc);
  doc.close();
  await new Promise((res) => setTimeout(res, 500));

  const capWrap = doc.createElement("div");
  capWrap.id = "receipt-cap";
  capWrap.style.cssText = "background:#ffffff;";
  while (doc.body.firstChild) capWrap.appendChild(doc.body.firstChild);
  doc.body.appendChild(capWrap);

  try {
    const target = isThermal ? frame.contentWindow.document.getElementById("receipt-cap") : frame.contentWindow.document.querySelector(".box");
    const sumber = await html2canvas(target, { scale: isThermal ? 3 : 2, backgroundColor: "#ffffff", logging: false });
    const marginPx = Math.max(28, Math.round(sumber.width * 0.06));
    const canvas = document.createElement("canvas");
    canvas.width = sumber.width + marginPx * 2;
    canvas.height = sumber.height + marginPx * 2;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(sumber, marginPx, marginPx);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.95));
    if (!blob) throw new Error("Gagal membuat gambar JPEG.");

    if (mode === "wa") {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("Gagal membaca gambar kwitansi."));
        reader.readAsDataURL(blob);
      });
      showToast("Mengirim kwitansi gambar ke WhatsApp...");
      const waRes = await apiFetch("/api/billing/kirim-kwitansi-wa", {
        method: "POST",
        body: JSON.stringify({ pelanggan_id: pelangganId, image_base64: dataUrl }),
      });
      showToast(waRes.message || "Kwitansi gambar masuk antrean WhatsApp.");
      return;
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${isThermal ? "Struk" : "Invoice"}-${noDoc}.jpg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    showToast("Gambar struk berhasil diunduh. Lampirkan file tersebut ke WhatsApp pelanggan.");
  } catch (err) {
    showToast("Gagal membuat gambar: " + err.message, "error");
  }
}

// ============================================================
// UNDUH PDF UKURAN STRUK (58mm) / INVOICE (A5) UNTUK DIKIRIM KE WA
// Menghasilkan PDF dengan ukuran halaman yang benar, bukan A4.
// ============================================================
async function unduhPdfBilling(pelangganId, format = "thermal") {
  const r = allBillingData.find((x) => Number(x.pelanggan_id) === Number(pelangganId));
  if (!r) return showToast("Data tagihan tidak ditemukan.", "error");

  const jsPDFCtor = window.jspdf?.jsPDF || window.jsPDF;
  if (!jsPDFCtor) {
    return showToast("Library PDF belum termuat. Pastikan koneksi internet aktif, lalu coba lagi.", "error");
  }
  if (typeof html2canvas === "undefined") {
    return showToast("Library gambar belum termuat. Pastikan koneksi internet aktif, lalu coba lagi.", "error");
  }
  if (typeof universalModal !== "undefined" && universalModal) universalModal.hide();

  const isThermal = format === "thermal";
  const noDoc = r.no_invoice || generateNomorInvoice();
  showToast("Menyiapkan PDF...");

  try {
    // Gunakan kerangka dokumen yang sama dengan versi gambar agar isinya konsisten
    const isLunas = r.status_bayar === "Lunas";
    const isAnniv = r.tipe_billing === "Anniversary Billing";
    const tempoText = isAnniv ? formatTanggalBilling(r.tgl_anniversary) : `Tgl ${r.tgl_fixed} / Bulan`;
    const waktuCetak = new Date().toLocaleString("id-ID", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
    const kasirNama = (typeof currentUser !== "undefined" && currentUser?.nama) || "Admin";
    const brand =
      typeof brandInfo === "function" ? brandInfo() : { namaIsp: "Pandawa Network Solution", alamat: "" };

    const htmlDoc = isThermal
      ? `<!DOCTYPE html><html><head><style>
          * { box-sizing: border-box; font-family: 'Courier New', monospace; color: #000; }
          body { width: 54mm; margin: 0; padding: 2px; font-size: 11px; line-height: 1.35; background:#fff; }
          .center { text-align: center; } .bold { font-weight: bold; }
          .line { border-top: 1px dashed #000; margin: 6px 0; }
          .row { display: flex; justify-content: space-between; gap: 4px; margin: 2px 0; }
          .status-box { border: 1.5px solid #000; text-align: center; font-weight: bold; padding: 3px; margin: 6px 0; font-size: 12px; }
        </style></head><body>
          <div class="center bold" style="font-size:13px;">${escapeHtmlBill(brand.namaSingkat)}</div>
          <div class="center" style="font-size:10px;">Internet & Fiber Optic Solution<br>${escapeHtmlBill(brand.alamat || "-")}</div>
          <div class="line"></div>
          <div class="row"><span>No:</span><span class="bold">${escapeHtmlBill(noDoc)}</span></div>
          <div class="row"><span>Tgl:</span><span>${escapeHtmlBill(waktuCetak)}</span></div>
          <div class="row"><span>Admin:</span><span>${escapeHtmlBill(kasirNama)}</span></div>
          <div class="line"></div>
          <div class="bold">${escapeHtmlBill(r.nama)}</div>
          <div>ID: ${escapeHtmlBill(r.id_secret)}</div>
          <div>ODP: ${escapeHtmlBill(r.odp)} (Port ${escapeHtmlBill(r.port)})</div>
          <div>Paket: ${escapeHtmlBill(r.paket)}</div>
          <div class="line"></div>
          <div class="row"><span>Tagihan:</span><span>${formatRupiahBill(r.nominal)}</span></div>
          <div class="row"><span>Diskon:</span><span>${formatRupiahBill(r.diskon || 0)}</span></div>
          <div class="row bold"><span>TOTAL:</span><span>${formatRupiahBill(r.total_tagihan || r.nominal)}</span></div>
          <div class="line"></div>
          <div class="row"><span>Jatuh Tempo:</span><span>${escapeHtmlBill(tempoText)}</span></div>
          <div class="status-box">${isLunas ? "LUNAS" : "BELUM BAYAR"}</div>
          <div class="center" style="font-size:9px; margin-top:6px;">Terima kasih atas kepercayaan Anda<br>${escapeHtmlBill(brand.namaIsp)}</div>
        </body></html>`
      : `<!DOCTYPE html><html><head><style>
          * { box-sizing: border-box; font-family: Arial, sans-serif; color:#0f172a; }
          body { width: 190mm; margin:0; padding: 10mm; background:#fff; font-size: 11px; }
          .brand { font-size: 18px; font-weight: 800; }
          .sub { font-size: 10px; color:#475569; margin-bottom:10px; }
          table { width:100%; border-collapse: collapse; font-size: 11px; }
          td { padding: 5px 4px; border-bottom: 1px solid #e2e8f0; }
          .total { font-size: 13px; font-weight: 800; }
        </style></head><body>
          <div class="brand">${escapeHtmlBill(brand.namaIsp.toUpperCase())}</div>
          <div class="sub">Layanan Internet Broadband & Fiber Optik • ${escapeHtmlBill(brand.alamat || "-")}</div>
          <hr>
          <h3 style="margin:8px 0;">INVOICE ${escapeHtmlBill(noDoc)}</h3>
          <table>
            <tr><td><b>Nama</b></td><td>${escapeHtmlBill(r.nama)}</td></tr>
            <tr><td><b>ID / PPPoE</b></td><td>${escapeHtmlBill(r.id_secret)}</td></tr>
            <tr><td><b>ODP</b></td><td>${escapeHtmlBill(r.odp)} (Port ${escapeHtmlBill(r.port)})</td></tr>
            <tr><td><b>Paket</b></td><td>${escapeHtmlBill(r.paket)}</td></tr>
            <tr><td><b>Jatuh Tempo</b></td><td>${escapeHtmlBill(tempoText)}</td></tr>
            <tr><td><b>Tagihan</b></td><td>${formatRupiahBill(r.nominal)}</td></tr>
            <tr><td><b>Diskon</b></td><td>${formatRupiahBill(r.diskon || 0)}</td></tr>
            <tr><td class="total">TOTAL</td><td class="total">${formatRupiahBill(r.total_tagihan || r.nominal)}</td></tr>
            <tr><td><b>Status</b></td><td><b>${isLunas ? "LUNAS" : "BELUM BAYAR"}</b></td></tr>
          </table>
          <p style="margin-top:14px; font-size:9px; color:#64748b;">Dicetak ${escapeHtmlBill(waktuCetak)} oleh ${escapeHtmlBill(kasirNama)}</p>
        </body></html>`;

    // Render ke iframe tersembunyi
    const frame = document.createElement("iframe");
    frame.style.cssText = "position:fixed;left:-9999px;top:0;border:0;";
    frame.width = isThermal ? "280" : "900";
    frame.height = isThermal ? "1500" : "800";
    document.body.appendChild(frame);

    const doc = frame.contentWindow.document;
    doc.open();
    doc.write(htmlDoc);
    doc.close();

    await new Promise((res) => setTimeout(res, 400));

    const target = doc.body;
    const canvas = await html2canvas(target, {
      scale: 3,
      backgroundColor: "#ffffff",
      logging: false,
      windowWidth: isThermal ? 280 : 900,
    });

    const imgData = canvas.toDataURL("image/png");

    let pdf;
    if (isThermal) {
      // Ukuran struk 58mm; tinggi mengikuti isi gambar agar tidak terpotong
      const lebarMm = 58;
      const tinggiMm = Math.max(60, Math.round((canvas.height / canvas.width) * lebarMm));
      pdf = new jsPDFCtor({ orientation: "portrait", unit: "mm", format: [lebarMm, tinggiMm] });
      pdf.addImage(imgData, "PNG", 0, 0, lebarMm, tinggiMm);
    } else {
      // A5 landscape untuk invoice
      pdf = new jsPDFCtor({ orientation: "landscape", unit: "mm", format: "a5" });
      const pageW = pdf.internal.pageSize.getWidth();
      const pageH = pdf.internal.pageSize.getHeight();
      const rasio = canvas.height / canvas.width;
      let lebar = pageW;
      let tinggi = lebar * rasio;
      if (tinggi > pageH) {
        tinggi = pageH;
        lebar = tinggi / rasio;
      }
      pdf.addImage(imgData, "PNG", (pageW - lebar) / 2, 0, lebar, tinggi);
    }

    frame.remove();

    pdf.save(`${isThermal ? "Struk" : "Invoice"}-${noDoc}.pdf`);
    showToast("PDF berhasil diunduh. Lampirkan file tersebut ke WhatsApp pelanggan.");
  } catch (err) {
    showToast("Gagal membuat PDF: " + err.message, "error");
  }
}

window.initBillingPage = initBillingPage;
window.unduhPdfBilling = unduhPdfBilling;
window.loadBilling = loadBilling;
window.renderBillingTable = renderBillingTable;
window.handleBillingFilterChange = handleBillingFilterChange;
window.changeBillingPageSize = changeBillingPageSize;
window.goToBillingPage = goToBillingPage;
window.openEditDataKlienForm = openEditDataKlienForm;
window.openBillingForm = openBillingForm;
window.closeBillingForm = closeBillingForm;
window.tandaiLunasCepat = tandaiLunasCepat;
window.nonaktifkanKlienTerisolir = nonaktifkanKlienTerisolir;
window.jalankanAutoIsolirManual = jalankanAutoIsolirManual;
window.kirimWaBillingDariBroadcast = kirimWaBillingDariBroadcast;
window.bukaPilihanCetakBilling = bukaPilihanCetakBilling;
window.cetakDokumenBilling = cetakDokumenBilling;
window.unduhGambarBilling = unduhGambarBilling;