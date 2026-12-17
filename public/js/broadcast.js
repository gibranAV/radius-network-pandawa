// File: public/js/broadcast.js (BANK TEMPLATE, BROADCAST MASSAL, MULTI-GATEWAY & MODAL WA PELANGGAN)

let allBroadcastTemplates = [];
let filteredBroadcastTemplates = [];
let activeWaGatewayConfig = { provider: "LINKED_DEVICE", delay_min: 8, delay_max: 15 };
let activeWaDeviceState = { status: "DISCONNECTED" };
let bcPollingTimer = null;
let activeModalWaClient = null;

function escapeHtmlBc(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatNomorWaIndoBc(hpRaw) {
  let digits = String(hpRaw || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("0")) return "62" + digits.slice(1);
  if (digits.startsWith("8")) return "62" + digits;
  return digits;
}

function formatTanggalIndoBc(rawDate) {
  const clean = String(rawDate || "").split("T")[0].trim();
  if (!clean || clean === "-") return "-";
  const bulan = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
  const parts = clean.split("-");
  if (parts.length === 3 && parts[0].length === 4) {
    const bIdx = parseInt(parts[1], 10) - 1;
    return `${parseInt(parts[2], 10)} ${bulan[bIdx] || parts[1]} ${parts[0]}`;
  }
  return clean;
}

function generateInvoiceBc() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `INV-${y}${m}${d}-${rand}`;
}

function susunDataKlienWa(plg) {
  const hargaNum = Number(plg.harga_paket || plg.nominal || 0);
  const hargaStr = hargaNum > 0 ? "Rp " + hargaNum.toLocaleString("id-ID") : "Sesuai Paket";
  const tempoRaw = plg.tgl_anniversary
    ? formatTanggalIndoBc(plg.tgl_anniversary)
    : plg.tgl_fixed
    ? `Tanggal ${plg.tgl_fixed} setiap bulan`
    : "-";

  return {
    pelanggan_id: plg.id || plg.pelanggan_id || null,
    id: String(plg.kode_pelanggan || plg.id_psb || plg.id || "-"),
    secret: String(plg.pppoe_user || plg.id_secret || "-"),
    nama: String(plg.nama_pelanggan || plg.nama_ktp || plg.nama || "Pelanggan"),
    hpRaw: String(plg.no_hp || "-"),
    hpWa: formatNomorWaIndoBc(plg.no_hp),
    paket: String(plg.nama_paket || plg.paket || "-"),
    harga: hargaStr,
    odp: String(plg.nama_odp || plg.odp || "-"),
    port: String(plg.port_odp || plg.port || "-"),
    alamat: String(plg.alamat || "-"),
    tglAktivasi: formatTanggalIndoBc(plg.tgl_pasang),
    jatuhTempo: tempoRaw,
    noInvoice: plg.no_invoice || generateInvoiceBc(),
    status: String(plg.status || plg.status_bayar || "Aktif"),
  };
}

function terapkanVariabelPesanBc(templateText, klienObj) {
  const bersih = String(templateText || "").replace(/[\u200B-\u200D\uFEFF]/g, "");
  return bersih
    .replace(/\{\s*nama\s*\}/gi, klienObj.nama)
    .replace(/\{\s*id\s*\}/gi, klienObj.id)
    .replace(/\{\s*(?:secret|id_pelanggan)\s*\}/gi, klienObj.secret)
    .replace(/\{\s*(?:no_hp|hp|no_wa|wa)\s*\}/gi, klienObj.hpRaw)
    .replace(/\{\s*paket\s*\}/gi, klienObj.paket)
    .replace(/\{\s*(?:harga|nominal|tagihan|total_tagihan)\s*\}/gi, klienObj.harga)
    .replace(/\{\s*odp\s*\}/gi, klienObj.odp)
    .replace(/\{\s*port\s*\}/gi, klienObj.port)
    .replace(/\{\s*alamat\s*\}/gi, klienObj.alamat)
    .replace(/\{\s*(?:tanggal[\s_]*akt[ai]vasi|tgl[\s_]*akt[ai]vasi|tanggal[\s_]*pasang|tgl[\s_]*pasang)\s*\}/gi, klienObj.tglAktivasi)
    .replace(/\{\s*(?:jatuh[\s_]*tempo|tgl[\s_]*jatuh[\s_]*tempo|tgl[\s_]*tempo|tempo)\s*\}/gi, klienObj.jatuhTempo)
    .replace(/\{\s*(?:no[\s_]*invoice|nomor[\s_]*invoice|no[\s_]*inv|invoice)\s*\}/gi, klienObj.noInvoice)
    .replace(/\{\s*status\s*\}/gi, klienObj.status);
}

// ================= INIT & REFRESH =================
async function initBroadcastPage() {
  if (!Array.isArray(allPelanggan) || allPelanggan.length === 0) {
    try {
      const resPlg = await apiFetch("/api/pelanggan");
      allPelanggan = Array.isArray(resPlg.data) ? resPlg.data : [];
    } catch (_) {}
  }

  await refreshBroadcastAll();

  // Cek jika ada kiriman pilihan dari Database Pelanggan (siapkanBroadcast)
  const savedSel = sessionStorage.getItem("pandawa_broadcast_selected_ids");
  if (savedSel) {
    try {
      const ids = JSON.parse(savedSel);
      if (Array.isArray(ids) && ids.length > 0) {
        const mapIds = {};
        ids.forEach((x) => (mapIds[Number(x)] = true));
        window.broadcastSelectedIds = mapIds;
        sessionStorage.removeItem("pandawa_broadcast_selected_ids");
        switchTabBroadcast("blast");
      }
    } catch (_) {}
  }

  if (bcPollingTimer) clearInterval(bcPollingTimer);
  bcPollingTimer = setInterval(() => {
    if (document.getElementById("page-broadcast")) {
      muatStatusGatewayDanAntrean(true);
    } else {
      clearInterval(bcPollingTimer);
    }
  }, 5000);
}

async function refreshBroadcastAll() {
  try {
    const [resTpl, resStatus] = await Promise.all([
      apiFetch("/api/broadcast/templates"),
      apiFetch("/api/broadcast/status"),
    ]);

    allBroadcastTemplates = Array.isArray(resTpl.data) ? resTpl.data : [];
    window.allTemplates = allBroadcastTemplates;

    if (resStatus.settings) activeWaGatewayConfig = resStatus.settings;
    if (resStatus.device) activeWaDeviceState = resStatus.device;

    renderKartuTemplateBc();
    isiDropdownTemplateBroadcast();
    isiDropdownOdpBroadcast();
    isiFormPengaturanGateway();
    renderStatusGatewayUi(resStatus);
    renderTargetBroadcast();
  } catch (err) {
    showToast(err.message, "error");
  }
}

function switchTabBroadcast(tab) {
  ["tpl", "blast", "gw"].forEach((t) => {
    const btn = document.getElementById(`tab-bc-${t}`);
    const panel = document.getElementById(`panel-bc-${t}`);
    if (btn) btn.classList.toggle("active", t === tab);
    if (panel) panel.style.display = t === tab ? "block" : "none";
  });

  if (tab === "blast") {
    isiDropdownOdpBroadcast();
    isiDropdownTemplateBroadcast();
    pilihTemplateDiBlast();
  } else if (tab === "gw") {
    muatStatusGatewayDanAntrean(false);
  }
}

// ================= TAB 1: CRUD BANK TEMPLATE =================
function renderKartuTemplateBc() {
  const grid = document.getElementById("grid-template-bc");
  if (!grid) return;

  const fKat = document.getElementById("bc-filter-kat")?.value || "ALL";
  const key = (document.getElementById("bc-search-tpl")?.value || "").toLowerCase().trim();

  filteredBroadcastTemplates = allBroadcastTemplates.filter((t) => {
    const mKat = fKat === "ALL" || String(t.kategori) === fKat;
    const mKey =
      !key ||
      String(t.judul || "").toLowerCase().includes(key) ||
      String(t.isi_pesan || "").toLowerCase().includes(key) ||
      String(t.kode_template || "").toLowerCase().includes(key);
    return mKat && mKey;
  });

  const cntEl = document.getElementById("bc-count-tpl");
  if (cntEl) cntEl.textContent = `${filteredBroadcastTemplates.length} template tersedia`;

  if (filteredBroadcastTemplates.length === 0) {
    grid.innerHTML = `<div class="col-12"><div class="surface-card text-center text-muted-custom py-4">Tidak ada template pesan yang sesuai filter.</div></div>`;
    return;
  }

  grid.innerHTML = filteredBroadcastTemplates
    .map((t, idx) => {
      const badgeClass =
        t.kategori === "Gangguan"
          ? "bg-rose-soft text-rose"
          : t.kategori === "Maintenance"
          ? "bg-amber-soft text-amber"
          : t.kategori === "Tagihan"
          ? "bg-primary-soft text-primary"
          : "bg-emerald-soft text-emerald";

      return `
        <div class="col-md-6">
          <div class="surface-card h-100 d-flex flex-column justify-content-between">
            <div>
              <div class="d-flex justify-content-between align-items-center mb-2">
                <span class="badge ${badgeClass}">${escapeHtmlBc(t.kategori)}</span>
                <span class="mono-num small text-muted-custom">${escapeHtmlBc(t.kode_template)}</span>
              </div>
              <h6 class="fw-800 mb-2">${escapeHtmlBc(t.judul)}</h6>
              <div class="bc-tpl-preview">${escapeHtmlBc(t.isi_pesan)}</div>
            </div>
            <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mt-3 pt-2 border-top-subtle">
              <button type="button" class="btn btn-billing-primary" onclick="gunakanTemplateUntukBlast(${idx})">
                <i class="bi bi-megaphone"></i> Gunakan Broadcast
              </button>
              <div class="d-flex gap-1">
                <button type="button" class="btn btn-act-maps btn-act-icon" onclick="salinTemplateBc(${idx})" title="Salin Teks">
                  <i class="bi bi-clipboard"></i><span class="d-lg-none">Salin</span>
                </button>
                <button type="button" class="btn btn-act-edit btn-act-icon" onclick="editTemplateBc(${idx})" title="Edit Template">
                  <i class="bi bi-pencil-square"></i><span class="d-lg-none">Edit</span>
                </button>
                <button type="button" class="btn btn-act-del btn-act-icon" onclick="hapusTemplateBc(${idx})" title="Hapus Template">
                  <i class="bi bi-trash"></i><span class="d-lg-none">Hapus</span>
                </button>
              </div>
            </div>
          </div>
        </div>`;
    })
    .join("");
}

function bukaFormTemplateBc(tplObj = null) {
  const box = document.getElementById("box-form-tpl");
  if (!box) return;
  box.style.display = "block";
  if (tplObj) {
    document.getElementById("title-form-tpl").textContent = `Edit Template (${tplObj.kode_template})`;
    document.getElementById("tpl-id").value = tplObj.id;
    document.getElementById("tpl-kategori").value = tplObj.kategori;
    document.getElementById("tpl-judul").value = tplObj.judul;
    document.getElementById("tpl-isi").value = tplObj.isi_pesan;
  } else {
    document.getElementById("title-form-tpl").textContent = "Buat Template Pesan WA Baru";
    document.getElementById("formTemplateBc").reset();
    document.getElementById("tpl-id").value = "";
  }
  box.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function tutupFormTemplateBc() {
  const box = document.getElementById("box-form-tpl");
  if (box) box.style.display = "none";
}

function sisipkanVariabelTpl(tag) {
  const ta = document.getElementById("tpl-isi");
  if (!ta) return;
  const start = ta.selectionStart || 0;
  const end = ta.selectionEnd || 0;
  ta.value = ta.value.substring(0, start) + tag + ta.value.substring(end);
  ta.focus();
  ta.selectionStart = ta.selectionEnd = start + tag.length;
}

async function prosesSimpanTemplateBc(e) {
  e.preventDefault();
  const btn = document.getElementById("btn-submit-tpl");
  btn.disabled = true;
  try {
    const payload = {
      id: document.getElementById("tpl-id").value,
      kategori: document.getElementById("tpl-kategori").value,
      judul: document.getElementById("tpl-judul").value.trim(),
      isi_pesan: document.getElementById("tpl-isi").value.trim(),
    };
    const res = await apiFetch("/api/broadcast/templates", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    allBroadcastTemplates = res.data || [];
    window.allTemplates = allBroadcastTemplates;
    tutupFormTemplateBc();
    renderKartuTemplateBc();
    isiDropdownTemplateBroadcast();
    showToast(res.message || "Template berhasil disimpan.");
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    btn.disabled = false;
  }
}

function editTemplateBc(idx) {
  const tpl = filteredBroadcastTemplates[idx];
  if (tpl) bukaFormTemplateBc(tpl);
}

function salinTemplateBc(idx) {
  const tpl = filteredBroadcastTemplates[idx];
  if (!tpl) return;
  navigator.clipboard?.writeText(tpl.isi_pesan).then(() => {
    showToast("Teks template berhasil disalin.");
  });
}

async function hapusTemplateBc(idx) {
  const tpl = filteredBroadcastTemplates[idx];
  if (!tpl) return;
  if (!confirm(`Hapus template "${tpl.judul}"?`)) return;
  try {
    const res = await apiFetch(`/api/broadcast/templates/${tpl.id}`, { method: "DELETE" });
    allBroadcastTemplates = res.data || [];
    window.allTemplates = allBroadcastTemplates;
    renderKartuTemplateBc();
    isiDropdownTemplateBroadcast();
    showToast("Template berhasil dihapus.");
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function muatUlangTemplatePandawa() {
  if (!confirm("Reset & muat ulang 8 template resmi Pandawa Network Solution?")) return;
  try {
    const res = await apiFetch("/api/broadcast/templates/reset", { method: "POST" });
    allBroadcastTemplates = res.data || [];
    window.allTemplates = allBroadcastTemplates;
    renderKartuTemplateBc();
    isiDropdownTemplateBroadcast();
    showToast(res.message);
  } catch (err) {
    showToast(err.message, "error");
  }
}

function gunakanTemplateUntukBlast(idx) {
  const tpl = filteredBroadcastTemplates[idx];
  if (!tpl) return;
  switchTabBroadcast("blast");
  const sel = document.getElementById("blast-select-tpl");
  if (sel) sel.value = String(tpl.id);
  pilihTemplateDiBlast();
}

// ================= TAB 2: BROADCAST MASSAL / PER-ODP =================
function isiDropdownTemplateBroadcast() {
  const sel = document.getElementById("blast-select-tpl");
  if (!sel) return;
  const prev = sel.value;
  sel.innerHTML = allBroadcastTemplates
    .map((t) => `<option value="${t.id}">[${escapeHtmlBc(t.kategori)}] ${escapeHtmlBc(t.judul)}</option>`)
    .join("");
  if (prev && sel.querySelector(`option[value="${prev}"]`)) sel.value = prev;
}

function isiDropdownOdpBroadcast() {
  const sel = document.getElementById("blast-filter-odp");
  if (!sel) return;
  const prev = sel.value || "ALL";
  const seen = new Set();
  allPelanggan.forEach((p) => {
    if (p.nama_odp && p.nama_odp !== "-") seen.add(String(p.nama_odp).trim());
  });
  sel.innerHTML =
    '<option value="ALL">Semua Jalur ODP</option>' +
    Array.from(seen)
      .sort()
      .map((o) => `<option value="${escapeHtmlBc(o)}">${escapeHtmlBc(o)}</option>`)
      .join("");
  if (prev) sel.value = prev;
}

function pilihTemplateDiBlast() {
  const sel = document.getElementById("blast-select-tpl");
  const editor = document.getElementById("blast-editor-pesan");
  if (!sel || !editor) return;
  const found = allBroadcastTemplates.find((t) => String(t.id) === String(sel.value));
  if (found) editor.value = found.isi_pesan;
  renderTargetBroadcast();
}

function resetPilihanDariDatabaseBc() {
  window.broadcastSelectedIds = null;
  renderTargetBroadcast();
}

function getFilteredBlastTargets() {
  const fOdp = document.getElementById("blast-filter-odp")?.value || "ALL";
  const fSt = document.getElementById("blast-filter-status")?.value || "AKTIF_ONLY";
  const isModePilihanDb = window.broadcastSelectedIds && Object.keys(window.broadcastSelectedIds).length > 0;

  return allPelanggan.filter((p) => {
    if (isModePilihanDb) {
      return !!window.broadcastSelectedIds[Number(p.id)];
    }
    const st = String(p.status || "Aktif").trim();
    if (st === "Non Aktif" || st === "Nonaktif") return false;
    if (fSt === "AKTIF_ONLY" && st !== "Aktif") return false;
    if (fSt === "ISOLIR_ONLY" && st.toUpperCase() !== "ISOLIR") return false;
    if (fOdp !== "ALL" && String(p.nama_odp || "").trim() !== fOdp) return false;
    return true;
  });
}

function renderTargetBroadcast() {
  const tb = document.getElementById("tabel-target-broadcast");
  if (!tb) return;

  const editor = document.getElementById("blast-editor-pesan");
  const teksMaster = editor ? editor.value : "";
  const targets = getFilteredBlastTargets();
  const isModePilihanDb = window.broadcastSelectedIds && Object.keys(window.broadcastSelectedIds).length > 0;

  const infoEl = document.getElementById("blast-total-target");
  if (infoEl) {
    infoEl.innerHTML = isModePilihanDb
      ? `${targets.length} Pelanggan (Pilihan Database) <button type="button" class="btn btn-sm btn-billing-danger ms-2" onclick="resetPilihanDariDatabaseBc()">Reset Filter</button>`
      : `${targets.length} Pelanggan`;
  }

  if (targets.length === 0) {
    tb.innerHTML = `<tr class="empty-row"><td colspan="5" class="text-center text-muted-custom py-4">Tidak ada target pelanggan yang cocok.</td></tr>`;
    return;
  }

  tb.innerHTML = targets
    .map((plg, i) => {
      const kInfo = susunDataKlienWa(plg);
      const pesanJadi = terapkanVariabelPesanBc(teksMaster, kInfo);
      const waLink = kInfo.hpWa ? `https://wa.me/${kInfo.hpWa}?text=${encodeURIComponent(pesanJadi)}` : "";

      const aksiHtml = kInfo.hpWa
        ? `<a href="${waLink}" target="_blank" rel="noopener" class="btn btn-act-wa btn-act-icon text-decoration-none"><i class="bi bi-whatsapp"></i><span class="d-lg-none">Kirim WA</span></a>`
        : `<span class="badge bg-rose-soft text-rose">No. HP Kosong</span>`;

      return `
        <tr>
          <td class="d-none d-lg-table-cell">${i + 1}</td>
          <td class="mob-card-head">
            <div class="fw-700">${escapeHtmlBc(kInfo.nama)}</div>
            <small class="text-muted-custom">${escapeHtmlBc(kInfo.odp)} • ${escapeHtmlBc(kInfo.paket)}</small>
          </td>
          <td data-label="No. WhatsApp" class="mono-num small">${escapeHtmlBc(kInfo.hpRaw)}</td>
          <td data-label="Pratinjau Pesan" class="mob-span-2">
            <div class="small text-muted-custom" style="white-space:pre-line; line-height:1.45;">${escapeHtmlBc(pesanJadi)}</div>
          </td>
          <td class="mob-card-actions text-end">
            <div class="mob-btn-group d-inline-flex justify-content-end gap-1 flex-wrap">${aksiHtml}</div>
          </td>
        </tr>`;
    })
    .join("");
}

async function eksekusiBroadcastMassalOtomatis() {
  const editor = document.getElementById("blast-editor-pesan");
  const teksMaster = editor ? editor.value.trim() : "";
  if (!teksMaster) return showToast("Isi pesan broadcast tidak boleh kosong.", "warning");

  const targets = getFilteredBlastTargets();
  if (targets.length === 0) return showToast("Tidak ada target pelanggan.", "warning");

  const payloadTargets = targets
    .map((plg) => {
      const kInfo = susunDataKlienWa(plg);
      return {
        pelanggan_id: kInfo.pelanggan_id,
        nama: kInfo.nama,
        no_hp: kInfo.hpWa,
        pesan: terapkanVariabelPesanBc(teksMaster, kInfo),
      };
    })
    .filter((x) => x.no_hp);

  if (payloadTargets.length === 0) {
    return showToast("Semua target terpilih tidak memiliki nomor WhatsApp valid.", "error");
  }

  if (
    !confirm(
      `Kirim broadcast otomatis ke ${payloadTargets.length} pelanggan melalui antrean server?\n\nPesan akan dikirim bertahap dengan jeda acak ${activeWaGatewayConfig.delay_min}–${activeWaGatewayConfig.delay_max} detik per pesan.`
    )
  ) {
    return;
  }

  const btn = document.getElementById("btn-blast-auto");
  btn.disabled = true;
  try {
    const res = await apiFetch("/api/broadcast/blast", {
      method: "POST",
      body: JSON.stringify({ targets: payloadTargets }),
    });
    showToast(res.message);
    switchTabBroadcast("gw");
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    btn.disabled = false;
  }
}

// ================= TAB 3: PENGATURAN & KONEKSI WA GATEWAY =================
function toggleFormProviderGateway() {
  const prov = document.getElementById("gw-provider")?.value || "LINKED_DEVICE";
  const boxApi = document.getElementById("box-gw-api-fields");
  const cardQr = document.getElementById("card-linked-device-qr");
  if (boxApi) boxApi.style.display = prov === "FONNTE" || prov === "WABLAS" ? "block" : "none";
  if (cardQr) cardQr.style.display = prov === "LINKED_DEVICE" ? "block" : "none";
}

// Tampilkan/sembunyikan detail pengingat sesuai sakelar
function toggleFormPengingat() {
  const aktif = document.getElementById("gw-reminder-aktif")?.checked;
  const box = document.getElementById("gw-reminder-fields");
  if (box) box.style.display = aktif ? "block" : "none";
}

function isiFormPengaturanGateway() {
  const provEl = document.getElementById("gw-provider");
  if (!provEl) return;
  const cfg = activeWaGatewayConfig || {};
  provEl.value = cfg.provider || "LINKED_DEVICE";
  document.getElementById("gw-api-url").value = cfg.api_url || "";
  document.getElementById("gw-api-token").value = cfg.api_token || "";
  document.getElementById("gw-delay-min").value = cfg.delay_min || 30;
  document.getElementById("gw-delay-max").value = cfg.delay_max || 60;

  const remAktif = document.getElementById("gw-reminder-aktif");
  if (remAktif) {
    remAktif.checked = Boolean(cfg.reminder_aktif);
    document.getElementById("gw-reminder-hari").value = cfg.reminder_hari_sebelum ?? 3;
    document.getElementById("gw-reminder-batas").value = cfg.reminder_batas_harian ?? 50;
    document.getElementById("gw-reminder-mulai").value = cfg.reminder_jam_mulai ?? 9;
    document.getElementById("gw-reminder-selesai").value = cfg.reminder_jam_selesai ?? 16;
    toggleFormPengingat();
  }

  toggleFormProviderGateway();
}

async function simpanPengaturanGateway(e) {
  e.preventDefault();
  try {
    const payload = {
      provider: document.getElementById("gw-provider").value,
      api_url: document.getElementById("gw-api-url").value,
      api_token: document.getElementById("gw-api-token").value,
      delay_min: document.getElementById("gw-delay-min").value,
      delay_max: document.getElementById("gw-delay-max").value,
      reminder_aktif: Boolean(document.getElementById("gw-reminder-aktif")?.checked),
      reminder_hari_sebelum: document.getElementById("gw-reminder-hari")?.value || 3,
      reminder_batas_harian: document.getElementById("gw-reminder-batas")?.value || 50,
      reminder_jam_mulai: document.getElementById("gw-reminder-mulai")?.value || 9,
      reminder_jam_selesai: document.getElementById("gw-reminder-selesai")?.value || 16,
    };
    const res = await apiFetch("/api/broadcast/settings", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    activeWaGatewayConfig = res.settings;
    showToast(res.message);
    muatStatusGatewayDanAntrean(false);
  } catch (err) {
    showToast(err.message, "error");
  }
}

// Jalankan pengingat saat ini juga (tetap menghormati batas harian)
async function jalankanPengingatSekarang() {
  try {
    const res = await apiFetch("/api/broadcast/reminder/jalankan", { method: "POST" });
    showToast(res.message || `Pengingat diproses (${res.dibuat} pesan).`);
    muatStatusGatewayDanAntrean(false);
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function muatStatusGatewayDanAntrean(silent = true) {
  try {
    const res = await apiFetch("/api/broadcast/status");
    if (res.settings) activeWaGatewayConfig = res.settings;
    if (res.device) activeWaDeviceState = res.device;
    renderStatusGatewayUi(res);
  } catch (err) {
    if (!silent) showToast(err.message, "error");
  }
}

function renderStatusGatewayUi(res) {
  const dev = res.device || activeWaDeviceState;
  const cfg = res.settings || activeWaGatewayConfig;

  const tabBadge = document.getElementById("badge-gw-tab-status");
  if (tabBadge) {
    if (cfg.provider !== "LINKED_DEVICE") {
      tabBadge.className = "status-badge neutral";
      tabBadge.textContent = cfg.provider;
    } else if (dev.status === "CONNECTED") {
      tabBadge.className = "status-badge online";
      tabBadge.textContent = "Terhubung";
    } else {
      tabBadge.className = "status-badge offline";
      tabBadge.textContent = "Terputus";
    }
  }

  const devBadge = document.getElementById("gw-device-badge");
  const qrBox = document.getElementById("gw-qr-container");
  if (devBadge && qrBox) {
    if (dev.status === "CONNECTED") {
      devBadge.className = "badge bg-emerald-soft text-emerald rounded-pill";
      devBadge.textContent = "CONNECTED";
      qrBox.innerHTML = `
        <div class="py-2 text-success">
          <i class="bi bi-check-circle-fill fs-1"></i>
          <div class="fw-800 mt-1">WhatsApp Operasional Terhubung</div>
          <div class="small mono-num">${escapeHtmlBc(dev.pushName || "Admin")} (+${escapeHtmlBc(dev.phoneNumber)})</div>
        </div>`;
    } else if (dev.status === "QR_READY" && dev.qrDataUrl) {
      devBadge.className = "badge bg-amber-soft text-amber rounded-pill";
      devBadge.textContent = "SCAN QR";
      qrBox.innerHTML = `
        <img src="${dev.qrDataUrl}" alt="QR WhatsApp" class="img-fluid rounded shadow-sm mb-2" style="max-width:230px;">
        <div class="small fw-700 text-primary">Buka WhatsApp di HP &rarr; Perangkat Tertaut &rarr; Tautkan Perangkat</div>`;
    } else if (dev.status === "CONNECTING") {
      devBadge.className = "badge bg-primary-soft text-primary rounded-pill";
      devBadge.textContent = "MENGHUBUNGKAN...";
      qrBox.innerHTML = `<div class="py-3"><div class="spinner-border text-primary spinner-border-sm me-2"></div>Menyiapkan sesi QR WhatsApp...</div>`;
    } else {
      devBadge.className = "badge bg-rose-soft text-rose rounded-pill";
      devBadge.textContent = "DISCONNECTED";
      qrBox.innerHTML = `<p class="small text-muted-custom mb-0">Perangkat belum tertaut. Klik <b>Hubungkan / Generate QR</b> untuk memindai barcode.</p>`;
    }
  }

  if (res.queue) {
    const pEl = document.getElementById("q-stat-pending");
    const sEl = document.getElementById("q-stat-sent");
    const fEl = document.getElementById("q-stat-failed");
    if (pEl) pEl.textContent = res.queue.pending || 0;
    if (sEl) sEl.textContent = res.queue.sent || 0;
    if (fEl) fEl.textContent = res.queue.failed || 0;
  }

  const logTb = document.getElementById("tabel-log-antrean");
  if (logTb && Array.isArray(res.logs)) {
    if (res.logs.length === 0) {
      logTb.innerHTML = `<tr class="empty-row"><td colspan="3" class="text-center text-muted-custom py-3">Belum ada aktivitas antrean.</td></tr>`;
    } else {
      logTb.innerHTML = res.logs
        .map((l) => {
          const stBadge =
            l.status === "SENT"
              ? '<span class="badge bg-emerald-soft text-emerald">Terkirim</span>'
              : l.status === "FAILED"
              ? '<span class="badge bg-rose-soft text-rose">Gagal</span>'
              : '<span class="badge bg-amber-soft text-amber">Antre</span>';
          return `
            <tr>
              <td data-label="Penerima"><strong>${escapeHtmlBc(l.nama_penerima || l.no_hp)}</strong><br><span class="mono-num text-muted-custom">${escapeHtmlBc(l.no_hp)}</span></td>
              <td data-label="Status">${stBadge}</td>
              <td data-label="Keterangan" class="text-muted-custom">${escapeHtmlBc(l.error_msg || l.provider_used || "Menunggu giliran")}</td>
            </tr>`;
        })
        .join("");
    }
  }
}

async function hubungkanLinkedDevice() {
  try {
    await apiFetch("/api/broadcast/device/connect", { method: "POST" });
    showToast("Meminta QR Code perangkat...");
    setTimeout(() => muatStatusGatewayDanAntrean(false), 1200);
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function putuskanLinkedDevice() {
  if (!confirm("Putuskan sesi WhatsApp dari server ini?")) return;
  try {
    const res = await apiFetch("/api/broadcast/device/logout", { method: "POST" });
    showToast(res.message);
    muatStatusGatewayDanAntrean(false);
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function bersihkanLogAntrean() {
  try {
    const res = await apiFetch("/api/broadcast/queue/clear", { method: "POST" });
    showToast(res.message);
    muatStatusGatewayDanAntrean(false);
  } catch (err) {
    showToast(err.message, "error");
  }
}

// ================= MODAL PILIH TEMPLATE WA (DIPANGGIL DARI PELANGGAN.JS) =================
async function openWaTemplateModal(plg) {
  if (!plg) return;
  if (allBroadcastTemplates.length === 0) {
    try {
      const res = await apiFetch("/api/broadcast/templates");
      allBroadcastTemplates = res.data || [];
      window.allTemplates = allBroadcastTemplates;
    } catch (_) {}
  }

  activeModalWaClient = susunDataKlienWa(plg);
  setModalSize("lg");

  const titleEl = document.getElementById("universalModalTitle");
  const bodyEl = document.getElementById("universalModalBody");
  if (!titleEl || !bodyEl) return;

  titleEl.innerHTML = `<i class="bi bi-whatsapp text-success me-2"></i>Kirim WhatsApp — ${escapeHtmlBc(activeModalWaClient.nama)}`;

  const optionsHtml =
    `<option value="CUSTOM">-- Ketik Pesan Manual / Kosong --</option>` +
    allBroadcastTemplates
      .map((t) => `<option value="${t.id}">[${escapeHtmlBc(t.kategori)}] ${escapeHtmlBc(t.judul)}</option>`)
      .join("");

  bodyEl.innerHTML = `
    <div class="bc-editor-box small">
      <strong>${escapeHtmlBc(activeModalWaClient.nama)}</strong> &bull;
      <span class="mono-num">${escapeHtmlBc(activeModalWaClient.hpRaw)}</span> &bull;
      <span>${escapeHtmlBc(activeModalWaClient.odp)}</span>
    </div>
    <div class="mb-3">
      <label class="form-label small fw-700">Pilih Template dari Menu Broadcast:</label>
      <select id="modal-wa-tpl-select" class="form-select" onchange="terapkanTemplateKeUniversalModal()">
        ${optionsHtml}
      </select>
    </div>
    <div class="mb-3">
      <label class="form-label small fw-700">Isi Pesan (Otomatis Terisi Variabel Klien):</label>
      <textarea id="modal-wa-textarea" rows="8" class="form-control"></textarea>
    </div>
    <div class="d-flex flex-wrap justify-content-end gap-2">
      <button type="button" class="btn btn-wa-modal" onclick="salinPesanUniversalModal()">
        <i class="bi bi-clipboard"></i> Salin Teks
      </button>
      <button type="button" class="btn btn-excel" onclick="kirimManualWaMeModal()">
        <i class="bi bi-box-arrow-up-right"></i> Buka wa.me
      </button>
      <button type="button" class="btn btn-primary-solid" onclick="kirimOtomatisGatewayModal()">
        <i class="bi bi-send-fill"></i> Kirim Otomatis (Gateway)
      </button>
    </div>`;

  const selEl = document.getElementById("modal-wa-tpl-select");
  if (allBroadcastTemplates.length > 0 && selEl) {
    selEl.value = String(allBroadcastTemplates[0].id);
  }
  terapkanTemplateKeUniversalModal();
  universalModal.show();
}

function terapkanTemplateKeUniversalModal() {
  if (!activeModalWaClient) return;
  const val = document.getElementById("modal-wa-tpl-select")?.value;
  const ta = document.getElementById("modal-wa-textarea");
  if (!ta) return;

  if (val === "CUSTOM") {
    ta.value = `Halo Bapak/Ibu *${activeModalWaClient.nama}*,\n\nSalam hangat,\n*Pandawa Network Solution*`;
    return;
  }
  const tpl = allBroadcastTemplates.find((t) => String(t.id) === String(val));
  if (tpl) {
    ta.value = terapkanVariabelPesanBc(tpl.isi_pesan, activeModalWaClient);
  }
}

function salinPesanUniversalModal() {
  const txt = document.getElementById("modal-wa-textarea")?.value || "";
  navigator.clipboard?.writeText(txt).then(() => showToast("Pesan berhasil disalin."));
}

function kirimManualWaMeModal() {
  if (!activeModalWaClient || !activeModalWaClient.hpWa) {
    return showToast("Nomor WhatsApp pelanggan belum diisi.", "warning");
  }
  const pesan = document.getElementById("modal-wa-textarea")?.value.trim();
  if (!pesan) return showToast("Isi pesan tidak boleh kosong.", "warning");
  window.open(`https://wa.me/${activeModalWaClient.hpWa}?text=${encodeURIComponent(pesan)}`, "_blank", "noopener");
}

async function kirimOtomatisGatewayModal() {
  if (!activeModalWaClient || !activeModalWaClient.hpWa) {
    return showToast("Nomor WhatsApp pelanggan belum diisi.", "warning");
  }
  const pesan = document.getElementById("modal-wa-textarea")?.value.trim();
  if (!pesan) return showToast("Isi pesan tidak boleh kosong.", "warning");

  try {
    const res = await apiFetch("/api/broadcast/send-single", {
      method: "POST",
      body: JSON.stringify({ no_hp: activeModalWaClient.hpWa, pesan }),
    });
    showToast(res.message);
    universalModal.hide();
  } catch (err) {
    showToast(err.message + " (Gunakan tombol 'Buka wa.me' sebagai cadangan).", "error");
  }
}

window.initBroadcastPage = initBroadcastPage;
window.refreshBroadcastAll = refreshBroadcastAll;
window.switchTabBroadcast = switchTabBroadcast;
window.bukaFormTemplateBc = bukaFormTemplateBc;
window.tutupFormTemplateBc = tutupFormTemplateBc;
window.sisipkanVariabelTpl = sisipkanVariabelTpl;
window.prosesSimpanTemplateBc = prosesSimpanTemplateBc;
window.editTemplateBc = editTemplateBc;
window.salinTemplateBc = salinTemplateBc;
window.hapusTemplateBc = hapusTemplateBc;
window.muatUlangTemplatePandawa = muatUlangTemplatePandawa;
window.gunakanTemplateUntukBlast = gunakanTemplateUntukBlast;
window.pilihTemplateDiBlast = pilihTemplateDiBlast;
window.resetPilihanDariDatabaseBc = resetPilihanDariDatabaseBc;
window.renderTargetBroadcast = renderTargetBroadcast;
window.eksekusiBroadcastMassalOtomatis = eksekusiBroadcastMassalOtomatis;
window.toggleFormProviderGateway = toggleFormProviderGateway;
window.simpanPengaturanGateway = simpanPengaturanGateway;
window.hubungkanLinkedDevice = hubungkanLinkedDevice;
window.putuskanLinkedDevice = putuskanLinkedDevice;
window.bersihkanLogAntrean = bersihkanLogAntrean;
window.toggleFormPengingat = toggleFormPengingat;
window.jalankanPengingatSekarang = jalankanPengingatSekarang;
window.openWaTemplateModal = openWaTemplateModal;
window.terapkanTemplateKeUniversalModal = terapkanTemplateKeUniversalModal;
window.salinPesanUniversalModal = salinPesanUniversalModal;
window.kirimManualWaMeModal = kirimManualWaMeModal;
window.kirimOtomatisGatewayModal = kirimOtomatisGatewayModal;