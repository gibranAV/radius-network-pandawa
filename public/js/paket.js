// File: public/js/paket.js (MODUL PAKET LAYANAN & IMPOR MIKROTIK)

async function loadPaket() {
  try {
    const res = await apiFetch("/api/master/paket");
    allPaket = res.data || res.paket || res || [];
    renderPaketTable();
  } catch (err) {
    showToast(err.message, "error");
  }
}

function renderPaketTable() {
  const tbody = document.getElementById("paket-tbody");
  if (!tbody) return;

  const q = (document.getElementById("search-paket")?.value || "").toLowerCase().trim();
  const filterStatus = document.getElementById("filter-status-paket")?.value || "ALL";

  const filtered = (allPaket || []).filter((p) => {
    const statusStr = String(p.status || "Aktif");
    const matchStatus = filterStatus === "ALL" || statusStr.toLowerCase() === filterStatus.toLowerCase();
    const matchQuery =
      !q ||
      String(p.nama_paket || "").toLowerCase().includes(q) ||
      String(p.kode_paket || "").toLowerCase().includes(q) ||
      String(p.mikrotik_profile || "").toLowerCase().includes(q) ||
      String(p.kecepatan || "").toLowerCase().includes(q);
    return matchStatus && matchQuery;
  });

  const infoEl = document.getElementById("info-jumlah-paket");
  if (infoEl) infoEl.textContent = `${filtered.length} paket`;

  tbody.innerHTML =
    filtered
      .map((p) => {
        const safeJson = JSON.stringify(p).replace(/'/g, "&#39;");
        const hargaNum = Number(p.harga || 0);
        const isNonaktif = String(p.status || "Aktif").toLowerCase() === "nonaktif";
        const badgeStatus = isNonaktif ? "bg-secondary" : "bg-success";
        const hargaBadge =
          hargaNum <= 0
            ? '<span class="badge bg-warning text-dark rounded-pill">Belum diset (Rp 0)</span>'
            : `<span class="mono-num fw-700 text-emerald">${rupiah(hargaNum)}</span>`;

        return `
      <tr>
        <td class="mob-card-head">
          <div class="d-flex align-items-center justify-content-between gap-2">
            <div>
              <span class="fw-800 d-lg-none">${p.nama_paket || "-"}</span>
              <span class="mono-num fw-700 d-none d-lg-inline">${p.kode_paket || "-"}</span>
            </div>
            <span class="badge ${badgeStatus} rounded-pill d-lg-none">${p.status || "Aktif"}</span>
          </div>
          <div class="mt-1 d-lg-none">
            <small class="text-muted-custom mono-num">${p.kode_paket || "-"}</small>
          </div>
        </td>
        <td class="d-none d-lg-table-cell" data-label="Nama Paket">
          <div class="d-flex align-items-center gap-2">
            <span class="fw-700">${p.nama_paket || "-"}</span>
            <span class="badge ${badgeStatus} rounded-pill" style="font-size:0.68rem;">${p.status || "Aktif"}</span>
          </div>
          ${p.tipe_layanan ? `<small class="text-muted-custom d-block">${p.tipe_layanan}</small>` : ""}
        </td>
        <td data-label="Kecepatan">
          <span class="badge bg-primary-soft text-link-blue rounded-pill">${p.kecepatan || "-"}</span>
        </td>
        <td class="mono-num small" data-label="PPP Profile">
          <span class="fw-700">${p.mikrotik_profile || "-"}</span>
          ${p.rate_limit ? `<small class="text-muted-custom d-block">${p.rate_limit}</small>` : ""}
        </td>
        <td data-label="Harga / Bulan">${hargaBadge}</td>
        <td class="mono-num" data-label="Pelanggan">
          <span class="fw-600">${p.total_pelanggan || 0}</span> <small class="text-muted-custom">klien</small>
        </td>
        <td class="mob-card-actions text-end">
          <div class="mob-btn-group d-inline-flex justify-content-end gap-1">
            <button type="button" class="btn btn-act-edit btn-act-icon" title="Edit Paket" onclick='openPaketForm(${safeJson})'>
              <i class="bi bi-pencil-square"></i><span class="d-lg-none">Edit</span>
            </button>
            <button type="button" class="btn btn-act-del btn-act-icon" title="Hapus Paket" onclick="deletePaket(${p.id}, '${String(p.nama_paket || "").replace(/'/g, "\\'")}')">
              <i class="bi bi-trash3-fill"></i><span class="d-lg-none">Hapus</span>
            </button>
          </div>
        </td>
      </tr>`;
      })
      .join("") ||
    '<tr class="empty-row"><td colspan="7" class="text-center py-4 text-muted-custom">Belum ada paket layanan. Klik "Impor dari MikroTik" untuk menarik PPP Profile.</td></tr>';
}

async function importPaketMikrotik() {
  if (!confirm("Tarik semua PPP Profile dari MikroTik utama? Nama paket akan otomatis disamakan persis dengan nama PPP Profile di router.")) return;
  const btn = document.getElementById("btn-import-paket-mt");
  const origHtml = btn ? btn.innerHTML : "";
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span> Mengimpor...';
  }
  try {
    const res = await apiFetch("/api/master/paket/import-mikrotik", { method: "POST" });
    showToast(res.message || "Impor PPP Profile MikroTik selesai!");
    await loadPaket();
  } catch (err) {
    showToast("Gagal impor dari MikroTik: " + err.message, "error");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = origHtml;
    }
  }
}

async function deletePaket(id, namaPaket) {
  if (!confirm(`Hapus paket "${namaPaket}" dari database?`)) return;
  try {
    const res = await apiFetch(`/api/master/paket/${id}`, { method: "DELETE" });
    showToast(res.message || `Paket ${namaPaket} dihapus`);
    loadPaket();
  } catch (err) {
    showToast(err.message, "error");
  }
}

function openPaketForm(p = null) {
  const container = document.getElementById("paket-form-container");
  if (!container) return;

  const statusSekarang = String(p?.status || "Aktif").trim();

  container.innerHTML = `
    <div class="inline-form-card shadow-sm">
      <div class="inline-form-header pb-3 mb-4 border-bottom">
        <div>
          <h6 class="inline-form-title mb-0">${p ? `Edit Paket Layanan: ${p.nama_paket}` : "Tambah Paket Layanan Baru"}</h6>
          <small class="text-muted-custom">Atur tarif bulanan, kecepatan bandwidth, dan sinkronisasi PPP Profile MikroTik</small>
        </div>
        <button type="button" class="btn-close-inline" title="Tutup" aria-label="Tutup" onclick="closeInlineForm('paket-form-container')"><i class="bi bi-x-lg"></i><span class="d-none d-sm-inline">Tutup</span></button>
      </div>

      <form id="form-paket" class="psb-unified-form">
        <!-- BAGIAN 1: INFORMASI PAKET & TARIF LAYANAN (GRID SIMETRIS 3 KOLOM) -->
        <div class="p-3 p-md-4 rounded-3 border bg-body-tertiary mb-4">
          <div class="d-flex align-items-center gap-2 pb-2 mb-3 border-bottom">
            <span class="badge bg-primary-soft text-primary rounded-2 px-2 py-1"><i class="bi bi-speedometer2"></i></span>
            <span class="small fw-800 text-uppercase tracking-wide">1. Informasi Paket & Tarif Bulanan</span>
          </div>

          <!-- Baris 1: 3 Kolom Sejajar -->
          <div class="row g-3 mb-3">
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">ID / Kode Paket</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-hash"></i></span>
                <input type="text" id="pk-kode" class="form-control mono-num text-uppercase" value="${p?.kode_paket || ""}"
                  oninput="this.value = this.value.toUpperCase()" placeholder="Contoh: PKT-001">
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Nama Paket (Sama dgn MikroTik) <span class="text-danger">*</span></label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-box-seam text-primary"></i></span>
                <input type="text" id="pk-nama" class="form-control" value="${p?.nama_paket || ""}" placeholder="Contoh: 7 Mbps" required>
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Label Kecepatan Bandwidth</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-lightning-charge text-warning"></i></span>
                <input type="text" id="pk-kec" class="form-control" value="${p?.kecepatan || ""}" placeholder="Contoh: Up To 7 Mbps">
              </div>
            </div>
          </div>

          <!-- Baris 2: 3 Kolom Sejajar -->
          <div class="row g-3">
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Harga Bulanan (Rp) <span class="text-danger">*</span></label>
              <div class="input-group psb-input-group">
                <span class="input-group-text fw-700">Rp</span>
                <input type="number" id="pk-harga" class="form-control mono-num" value="${p?.harga ?? ""}" placeholder="Contoh: 100000" required>
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Tipe Layanan</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-layers"></i></span>
                <input type="text" id="pk-tipe" class="form-control" value="${p?.tipe_layanan || "Broadband (Up To)"}" placeholder="Contoh: Broadband (Up To)">
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Status Paket</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-toggle-on text-success"></i></span>
                <select id="pk-status" class="form-select">
                  <option value="Aktif" ${statusSekarang === "Aktif" ? "selected" : ""}>Aktif (Tampil di PSB)</option>
                  <option value="Nonaktif" ${statusSekarang === "Nonaktif" ? "selected" : ""}>Nonaktif (Sembunyikan)</option>
                </select>
              </div>
            </div>
          </div>
        </div>

        <!-- BAGIAN 2: SINKRONISASI MIKROTIK & CATATAN (GRID SIMETRIS 3 KOLOM) -->
        <div class="p-3 p-md-4 rounded-3 border bg-body-tertiary mb-4">
          <div class="d-flex align-items-center gap-2 pb-2 mb-3 border-bottom">
            <span class="badge bg-emerald-soft text-emerald rounded-2 px-2 py-1"><i class="bi bi-router-fill"></i></span>
            <span class="small fw-800 text-uppercase tracking-wide">2. Konfigurasi PPP Profile MikroTik & Keterangan</span>
          </div>

          <div class="row g-3">
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1 text-link-blue">PPP Profile MikroTik <span class="text-danger">*</span></label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-diagram-2 text-primary"></i></span>
                <input type="text" id="pk-prof" class="form-control" value="${p?.mikrotik_profile || ""}" placeholder="Contoh: 7 Mbps" required>
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Rate Limit (Opsional)</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-sliders"></i></span>
                <input type="text" id="pk-rate" class="form-control mono-num" value="${p?.rate_limit || ""}" placeholder="Contoh: 2M/7M">
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Keterangan / Promo</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-card-text"></i></span>
                <input type="text" id="pk-ket" class="form-control" value="${p?.keterangan || p?.deskripsi || ""}" placeholder="Contoh: Biaya pasang Rp 50.000">
              </div>
            </div>
          </div>
        </div>

        <div class="d-flex flex-wrap justify-content-end gap-2 pt-2 border-top">
          <button type="button" class="btn btn-subtle px-4" onclick="closeInlineForm('paket-form-container')">Batal</button>
          <button type="submit" class="btn btn-primary-solid px-4">
            <i class="bi bi-floppy-fill me-1"></i>
            <span>${p ? "Simpan Perubahan Paket" : "Simpan Paket Layanan"}</span>
          </button>
        </div>
      </form>
    </div>`;

  container.scrollIntoView({ behavior: "smooth", block: "nearest" });

  // Otomatis samakan PPP Profile jika Nama Paket diketik pada paket baru
  const namaEl = document.getElementById("pk-nama");
  const profEl = document.getElementById("pk-prof");
  namaEl.addEventListener("input", () => {
    if (!p) profEl.value = namaEl.value;
  });

  document.getElementById("form-paket").onsubmit = async (e) => {
    e.preventDefault();
    const namaVal = document.getElementById("pk-nama").value.trim();
    const profVal = document.getElementById("pk-prof").value.trim() || namaVal;
    const ketVal = document.getElementById("pk-ket").value.trim();

    const payload = {
      kode_paket: document.getElementById("pk-kode").value.trim().toUpperCase(),
      nama_paket: namaVal,
      kecepatan: document.getElementById("pk-kec").value.trim() || namaVal,
      harga: Number(document.getElementById("pk-harga").value),
      mikrotik_profile: profVal,
      rate_limit: document.getElementById("pk-rate").value.trim(),
      tipe_layanan: document.getElementById("pk-tipe").value.trim(),
      status: document.getElementById("pk-status").value,
      keterangan: ketVal,
      deskripsi: ketVal,
    };

    try {
      await apiFetch(p ? `/api/master/paket/${p.id}` : "/api/master/paket", {
        method: p ? "PUT" : "POST",
        body: JSON.stringify(payload),
      });
      closeInlineForm("paket-form-container");
      showToast("Paket layanan berhasil disimpan");
      loadPaket();
    } catch (err) {
      showToast(err.message, "error");
    }
  };
}

// ==========================================
// EXPORT & IMPORT EXCEL PAKET LAYANAN
// ==========================================
async function downloadPaketExcel(mode = "kosong") {
  try {
    if (typeof XLSX === "undefined") {
      return showToast("Library Excel sedang dimuat, silakan coba 2 detik lagi.", "warning");
    }

    let rowsData = [];
    if (mode === "isi") {
      if (!allPaket.length) await loadPaket();
      rowsData = (allPaket || []).map((p) => ({
        Kode_Paket: p.kode_paket || "",
        Nama_Paket: p.nama_paket || "",
        Kecepatan: p.kecepatan || "",
        Harga_Bulanan: Number(p.harga || 0),
        Rate_Limit: p.rate_limit || "",
        Mikrotik_Profile: p.mikrotik_profile || "",
        Tipe_Layanan: p.tipe_layanan || "Broadband (Up To)",
        Status: p.status || "Aktif",
        Keterangan: p.keterangan || p.deskripsi || "",
      }));
    }

    if (!rowsData.length) {
      rowsData = [
        {
          Kode_Paket: "PKT-001",
          Nama_Paket: "10 Mbps",
          Kecepatan: "10 Mbps",
          Harga_Bulanan: 110000,
          Rate_Limit: "5M/10M",
          Mikrotik_Profile: "10 Mbps",
          Tipe_Layanan: "Broadband (Up To)",
          Status: "Aktif",
          Keterangan: "Paket reguler bulanan",
        },
      ];
    }

    const wb = XLSX.utils.book_new();
    const wsData = XLSX.utils.json_to_sheet(rowsData);
    wsData["!cols"] = [
      { wch: 12 },
      { wch: 24 },
      { wch: 16 },
      { wch: 15 },
      { wch: 16 },
      { wch: 24 },
      { wch: 24 },
      { wch: 12 },
      { wch: 30 },
    ];
    XLSX.utils.book_append_sheet(wb, wsData, "Data_Paket");

    const refRows = [
      { Petunjuk: "Harga_Bulanan diisi angka tanpa titik/koma", Status: "Aktif / Nonaktif" },
      { Petunjuk: "Mikrotik_Profile disamakan dengan nama PPP Profile di router", Status: "" },
    ];
    const wsRef = XLSX.utils.json_to_sheet(refRows);
    wsRef["!cols"] = [{ wch: 60 }, { wch: 22 }];
    XLSX.utils.book_append_sheet(wb, wsRef, "Petunjuk");

    const fileName = mode === "isi" ? "data_paket_pandawa.xlsx" : "template_paket_pandawa.xlsx";
    XLSX.writeFile(wb, fileName);
    showToast(`File ${fileName} berhasil diunduh`);
  } catch (err) {
    showToast("Gagal membuat file Excel: " + err.message, "error");
  }
}

function openUploadPaketExcelModal() {
  setModalSize("default");
  document.getElementById("universalModalTitle").textContent = "Impor Paket Layanan (Excel)";
  document.getElementById("universalModalBody").innerHTML = `
    <div class="alert alert-info small mb-3">
      <strong>Format Kolom Excel:</strong><br>
      Mendukung <code>Kode_Paket</code>, <code>Nama_Paket</code>, <code>Kecepatan</code>, <code>Harga_Bulanan</code>,
      <code>Rate_Limit</code>, <code>Mikrotik_Profile</code>, <code>Tipe_Layanan</code>, <code>Status</code>, dan <code>Keterangan</code>.
    </div>
    <form id="form-upload-paket-excel">
      <div class="mb-3">
        <label class="form-label small fw-600">Mode Impor Data</label>
        <select id="excel-paket-mode" class="form-select">
          <option value="insert" selected>Tambah Baru Saja (Lewati paket yang sudah ada)</option>
          <option value="update">Tambah &amp; Update (Timpa data jika paket/kode/profile cocok)</option>
        </select>
      </div>
      <div class="mb-3">
        <label class="form-label small fw-600">Pilih File Excel (.xlsx / .xls)</label>
        <input type="file" id="excel-paket-file" class="form-control" accept=".xlsx,.xls" required>
      </div>
      <button type="submit" class="btn btn-primary-solid w-100" id="btn-submit-paket-excel">
        <i class="bi bi-cloud-upload"></i>
        <span>Proses &amp; Simpan ke Database</span>
      </button>
    </form>`;
  universalModal.show();

  document.getElementById("form-upload-paket-excel").onsubmit = async (e) => {
    e.preventDefault();
    const file = document.getElementById("excel-paket-file").files[0];
    if (!file) return;
    const mode = document.getElementById("excel-paket-mode").value;
    const btn = document.getElementById("btn-submit-paket-excel");
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span> Memproses baris Excel...';
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array" });
      const rawRows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "" });
      if (!rawRows.length) throw new Error("Sheet pertama pada file Excel kosong.");

      const rows = rawRows.map((r) => ({
        kode_paket: r.Kode_Paket || r.kode_paket || "",
        nama_paket: r.Nama_Paket || r["Nama Paket"] || r.nama_paket || "",
        kecepatan: r.Kecepatan || r.kecepatan || "",
        harga: r.Harga_Bulanan ?? r["Harga Bulanan"] ?? r.harga ?? r.harga_bulanan ?? 0,
        rate_limit: r.Rate_Limit || r["Rate Limit"] || r.rate_limit || "",
        mikrotik_profile: r.Mikrotik_Profile || r["PPP Profile"] || r.mikrotik_profile || "",
        tipe_layanan: r.Tipe_Layanan || r["Tipe Layanan"] || r.tipe_layanan || "Broadband (Up To)",
        status: r.Status || r.status || "Aktif",
        keterangan: r.Keterangan || r.keterangan || r.deskripsi || "",
      }));

      const res = await apiFetch("/api/master/paket/import-excel", {
        method: "POST",
        body: JSON.stringify({ mode, rows }),
      });
      universalModal.hide();
      let pesan = res.message || "Impor Paket Excel selesai.";
      if (Array.isArray(res.errors) && res.errors.length) {
        pesan += ` Catatan: ${res.errors.slice(0, 3).join(" | ")}${res.errors.length > 3 ? " ..." : ""}`;
      }
      showToast(pesan, res.errors && res.errors.length ? "warning" : undefined);
      await loadPaket();
    } catch (err) {
      showToast(err.message || "Gagal impor paket Excel.", "error");
    } finally {
      btn.disabled = false;
      btn.innerHTML = '<i class="bi bi-cloud-upload"></i><span>Proses &amp; Simpan ke Database</span>';
    }
  };
}

window.loadPaket = loadPaket;
window.renderPaketTable = renderPaketTable;
window.openPaketForm = openPaketForm;
window.openPaketModal = openPaketForm;
window.importPaketMikrotik = importPaketMikrotik;
window.deletePaket = deletePaket;
window.downloadPaketExcel = downloadPaketExcel;
window.openUploadPaketExcelModal = openUploadPaketExcelModal;