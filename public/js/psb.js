// File: public/js/psb.js (MODUL PEMASANGAN BARU / PSB)

// Default diturunkan dari identitas ISP (lihat brandInfo() di core.js)
function escapeHtmlPsb(v) {
  return String(v === null || v === undefined ? "" : v).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[c]));
}

function passwordDefaultPsb() {
  const kode = (typeof brandInfo === "function" ? brandInfo().kodeIsp : "PANDAWA").toLowerCase();
  return `${kode}2026`;
}
function suffixPppoePsb() {
  return (typeof brandInfo === "function" ? brandInfo().kodeIsp : "PANDAWA").toLowerCase();
}
let psbMapInstance = null;
let psbMapMarker = null;
let _psbFotoDraft = "";
let isPsbCoordEditable = false;
let psbGeocodeAbortController = null;
let psbManualCoordTimer = null;

// State Pagination PSB
let psbCurrentPage = 1;
let psbPageSize = 25;

function parseMetaCatatanPsb(catatanRaw) {
  const str = String(catatanRaw || "").trim();
  if (!str) {
    return {
      kriteria: "Pelanggan",
      port_odp: "",
      patokan: "",
      desa: "",
      kecamatan: "",
      opm: "",
      sn_ont: "",
      biaya_psb: "",
    };
  }
  try {
    if (str.startsWith("{")) {
      const obj = JSON.parse(str);
      return {
        kriteria: obj.kriteria || "Pelanggan",
        port_odp: obj.port_odp || "",
        patokan: obj.patokan || "",
        desa: obj.desa || "",
        kecamatan: obj.kecamatan || "",
        opm: obj.opm || "",
        sn_ont: obj.sn_ont || "",
        biaya_psb: obj.biaya_psb || "",
      };
    }
  } catch (_) {}
  return {
    kriteria: "Pelanggan",
    port_odp: "",
    patokan: str,
    desa: "",
    kecamatan: "",
    opm: "",
    sn_ont: "",
    biaya_psb: "",
  };
}

function buildMetaCatatanPsb(meta) {
  return JSON.stringify({
    kriteria: meta.kriteria || "Pelanggan",
    port_odp: meta.port_odp || "",
    patokan: meta.patokan || "",
    desa: meta.desa || "",
    kecamatan: meta.kecamatan || "",
    opm: meta.opm || "",
    sn_ont: meta.sn_ont || "",
    biaya_psb: meta.biaya_psb || "",
  });
}

function handlePsbFilterChange() {
  psbCurrentPage = 1;
  renderPsbTable();
}

function changePsbPageSize(val) {
  psbPageSize = parseInt(val, 10) || 25;
  psbCurrentPage = 1;
  renderPsbTable();
}

function goToPsbPage(page) {
  psbCurrentPage = page;
  renderPsbTable();
  const cardEl = document.querySelector("#page-psb .surface-card");
  if (cardEl) cardEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function renderPsbPagination(totalItems, totalPages, startIdx, endIdx) {
  const infoEl = document.getElementById("psb-page-info");
  const ctrlEl = document.getElementById("psb-pagination-controls");

  if (infoEl) {
    infoEl.textContent =
      totalItems === 0
        ? "Menampilkan 0–0 dari 0 klien"
        : `Menampilkan ${startIdx + 1}–${endIdx} dari ${totalItems} klien`;
  }

  if (!ctrlEl) return;
  if (totalPages <= 1) {
    ctrlEl.innerHTML = "";
    return;
  }

  let html = `
    <button type="button" class="btn btn-page-nav" title="Halaman Sebelumnya" ${psbCurrentPage <= 1 ? "disabled" : ""}
      onclick="goToPsbPage(${psbCurrentPage - 1})">
      <i class="bi bi-chevron-left"></i>
    </button>`;

  const maxVisible = 5;
  let startPage = Math.max(1, psbCurrentPage - Math.floor(maxVisible / 2));
  let endPage = Math.min(totalPages, startPage + maxVisible - 1);
  if (endPage - startPage + 1 < maxVisible) {
    startPage = Math.max(1, endPage - maxVisible + 1);
  }

  if (startPage > 1) {
    html += `<button type="button" class="btn btn-page-nav mono-num" onclick="goToPsbPage(1)">1</button>`;
    if (startPage > 2) html += `<span class="px-1 text-muted-custom">…</span>`;
  }

  for (let p = startPage; p <= endPage; p++) {
    html += `
      <button type="button" class="btn btn-page-nav mono-num ${p === psbCurrentPage ? "active" : ""}"
        onclick="goToPsbPage(${p})">${p}</button>`;
  }

  if (endPage < totalPages) {
    if (endPage < totalPages - 1) html += `<span class="px-1 text-muted-custom">…</span>`;
    html += `<button type="button" class="btn btn-page-nav mono-num" onclick="goToPsbPage(${totalPages})">${totalPages}</button>`;
  }

  html += `
    <button type="button" class="btn btn-page-nav" title="Halaman Berikutnya" ${psbCurrentPage >= totalPages ? "disabled" : ""}
      onclick="goToPsbPage(${psbCurrentPage + 1})">
      <i class="bi bi-chevron-right"></i>
    </button>`;

  ctrlEl.innerHTML = html;
}

async function loadPsb() {
  try {
    const [pRes, pkRes, infRes] = await Promise.all([
      apiFetch("/api/psb"),
      apiFetch("/api/master/paket"),
      apiFetch("/api/master/infra"),
    ]);
    allPelanggan = pRes.data || pRes.pelanggan || pRes || [];
    allPaket = pkRes.data || pkRes.paket || pkRes || [];
    allInfra = infRes.data || infRes.infra || infRes || [];
    renderPsbTable();
  } catch (err) {
    showToast(err.message, "error");
  }
}

function renderPsbTable() {
  const tbody = document.getElementById("psb-tbody");
  if (!tbody) return;

  const q = (document.getElementById("search-psb")?.value || "").toLowerCase().trim();
  const filterKriteria = document.getElementById("filter-kriteria-psb")?.value || "ALL";

  const filtered = (allPelanggan || []).filter((p) => {
    const meta = parseMetaCatatanPsb(p.catatan);
    const matchKriteria = filterKriteria === "ALL" || meta.kriteria === filterKriteria;
    const matchQuery =
      !q ||
      (p.nama_pelanggan || p.nama || "").toLowerCase().includes(q) ||
      (p.pppoe_user || "").toLowerCase().includes(q) ||
      (p.kode_pelanggan || "").toLowerCase().includes(q) ||
      (p.nama_odp || "").toLowerCase().includes(q) ||
      (meta.desa || "").toLowerCase().includes(q);
    return matchKriteria && matchQuery;
  });

  const infoEl = document.getElementById("info-jumlah-psb");
  if (infoEl) infoEl.textContent = `${filtered.length} klien`;

  // Hitung batas halaman aktif
  const totalItems = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / psbPageSize));
  if (psbCurrentPage > totalPages) psbCurrentPage = totalPages;
  if (psbCurrentPage < 1) psbCurrentPage = 1;

  const startIdx = (psbCurrentPage - 1) * psbPageSize;
  const endIdx = Math.min(startIdx + psbPageSize, totalItems);
  const pageItems = filtered.slice(startIdx, endIdx);

  tbody.innerHTML =
    pageItems
      .map((p) => {
        const safeJson = JSON.stringify(p).replace(/'/g, "&#39;");
        const namaPl = String(p.nama_pelanggan || p.nama || "-").toUpperCase();
        const meta = parseMetaCatatanPsb(p.catatan);
        const statusUpper = String(p.status || "Aktif").toUpperCase();
        const isIsolir = statusUpper === "ISOLIR";
        const isNonAktif = p.status === "Non Aktif" || p.status === "Putus";
        const badgeStatus = isIsolir ? "bg-danger" : isNonAktif ? "bg-secondary" : "bg-success";

        const badgeKriteria =
          meta.kriteria === "Member VIP"
            ? "bg-warning text-dark"
            : meta.kriteria === "Freedom"
            ? "bg-info text-dark"
            : "bg-primary-soft text-primary";

        const wilayahStr = [meta.desa, meta.kecamatan].filter(Boolean).join(", ");
        const tglPasang = p.tgl_pasang ? String(p.tgl_pasang).slice(0, 10) : "-";
        const hasCoord = p.koordinat && String(p.koordinat).includes(",");
        const mapsUrl = hasCoord
          ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.koordinat)}`
          : "";

        return `
      <tr>
        <td class="mob-card-head">
          <div class="d-flex align-items-center justify-content-between gap-2">
            <div>
              <span class="fw-800 d-lg-none">${namaPl}</span>
              <span class="mono-num fw-700 d-none d-lg-inline">${p.kode_pelanggan || "-"}</span>
            </div>
            <span class="badge ${badgeStatus} rounded-pill d-lg-none">${p.status || "Aktif"}</span>
          </div>
          <div class="mt-1 d-flex flex-wrap align-items-center gap-1">
            <span class="badge ${badgeKriteria} rounded-pill" style="font-size:0.7rem;">${meta.kriteria}</span>
            <small class="text-muted-custom d-lg-none mono-num">${p.kode_pelanggan || "-"}</small>
          </div>
        </td>
        <td data-label="Pelanggan & Wilayah">
          <div class="d-flex align-items-center gap-2">
            ${p.foto_url ? `<img src="${p.foto_url}" alt="Foto PSB" class="rounded border" style="width:38px;height:38px;object-fit:cover;flex:0 0 auto;">` : ""}
            <div class="overflow-hidden">
              <div class="fw-700 d-none d-lg-block">${namaPl}</div>
              <small class="text-muted-custom d-block">${p.no_hp || "-"}${wilayahStr ? ` • ${wilayahStr}` : ""}</small>
            </div>
          </div>
          ${p.alamat ? `<small class="text-muted-custom d-block text-truncate" style="max-width:230px;" title="${p.alamat}">${p.alamat}</small>` : ""}
        </td>
        <td data-label="PPPoE Secret & Paket">
          <div class="mono-num text-link-blue fw-700">${p.pppoe_user || "-"}</div>
          <small class="text-muted-custom">${p.nama_paket || "-"}</small>
        </td>
        <td data-label="ODP & Port">
          <div class="fw-600">${p.nama_odp || "-"}</div>
          ${meta.port_odp ? `<span class="badge bg-emerald-soft text-emerald rounded-pill" style="font-size:0.7rem;">Port ${meta.port_odp}</span>` : `<small class="text-muted-custom">Port -</small>`}
        </td>
        <td data-label="Tgl & Teknis">
          <div class="mono-num small">Pasang: <strong>${tglPasang}</strong></div>
          <div class="d-flex align-items-center gap-2 mt-1">
            <span class="badge ${badgeStatus} rounded-pill d-none d-lg-inline-block">${p.status || "Aktif"}</span>
            ${meta.opm ? `<small class="text-muted-custom mono-num">OPM: ${meta.opm}</small>` : ""}
          </div>
        </td>
        <td class="mob-card-actions text-end">
          <div class="mob-btn-group d-inline-flex justify-content-end gap-1">
            ${
              hasCoord
                ? `<a href="${mapsUrl}" target="_blank" class="btn btn-act-maps btn-act-icon text-decoration-none" title="Buka Lokasi di Google Maps"><i class="bi bi-geo-alt-fill"></i><span class="d-lg-none">Maps</span></a>`
                : ""
            }
            <button type="button" class="btn btn-act-edit btn-act-icon" title="Edit Data PSB" onclick='openPsbForm(${safeJson})'>
              <i class="bi bi-pencil-square"></i><span class="d-lg-none">Edit</span>
            </button>
            <button type="button" class="btn btn-act-del btn-act-icon" title="Hapus Data PSB" onclick="deletePsb(${p.id}, '${namaPl.replace(/'/g, "\\'")}')">
              <i class="bi bi-trash3-fill"></i><span class="d-lg-none">Hapus</span>
            </button>
          </div>
        </td>
      </tr>`;
      })
      .join("") ||
    '<tr class="empty-row"><td colspan="6" class="text-center py-4 text-muted-custom">Tidak ada data pemasangan baru (PSB) yang sesuai.</td></tr>';

  renderPsbPagination(totalItems, totalPages, startIdx, endIdx);
}

function updatePortOdpOptions(selectedOdpId, currentPelangganId = null, selectedPort = "") {
  const selPort = document.getElementById("psb-port");
  if (!selPort) return;

  if (!selectedOdpId) {
    selPort.innerHTML = '<option value="">-- Pilih ODP Dahulu --</option>';
    return;
  }

  const odpObj = (allInfra || []).find((inf) => String(inf.id) === String(selectedOdpId));
  const kapasitas = Number(odpObj?.kapasitas_port || 8);

  const usedPorts = {};
  (allPelanggan || []).forEach((pl) => {
    if (String(pl.id) === String(currentPelangganId)) return;
    if (String(pl.odp_id) === String(selectedOdpId)) {
      const m = parseMetaCatatanPsb(pl.catatan);
      const pKey = String(m.port_odp || "").replace(/^port\s*/i, "").trim();
      if (pKey) {
        usedPorts[pKey] = String(pl.nama_pelanggan || pl.nama || "Terpakai").toUpperCase();
      }
    }
  });

  let html = '<option value="">-- Pilih Nomor Port --</option>';
  for (let i = 1; i <= kapasitas; i++) {
    const pStr = String(i);
    if (usedPorts[pStr]) {
      html += `<option value="${pStr}" disabled>Port ${pStr} (Terpakai: ${usedPorts[pStr]})</option>`;
    } else {
      html += `<option value="${pStr}" ${String(selectedPort) === pStr ? "selected" : ""}>Port ${pStr} (Tersedia)</option>`;
    }
  }

  ["Cadangan 1", "Cadangan 2"].forEach((cad) => {
    if (usedPorts[cad]) {
      html += `<option value="${cad}" disabled>${cad} (Dipakai: ${usedPorts[cad]})</option>`;
    } else {
      html += `<option value="${cad}" ${String(selectedPort) === cad ? "selected" : ""}>${cad} (Slot Transit)</option>`;
    }
  });

  selPort.innerHTML = html;
  if (selectedPort) selPort.value = String(selectedPort).replace(/^port\s*/i, "").trim();

  let warnEl = document.getElementById("psb-odp-capacity-warning");
  if (!warnEl && selPort.parentElement && selPort.parentElement.parentElement) {
    warnEl = document.createElement("small");
    warnEl.id = "psb-odp-capacity-warning";
    warnEl.className = "d-block mt-1 fw-600";
    selPort.parentElement.parentElement.appendChild(warnEl);
  }
  if (warnEl) {
    const usedCount = Object.keys(usedPorts).filter((k) => !k.startsWith("Cadangan")).length;
    const sisaMain = Math.max(0, kapasitas - usedCount);
    if (sisaMain === 0) {
      warnEl.className = "d-block mt-1 fw-700 text-danger";
      warnEl.innerHTML = `<i class="bi bi-exclamation-triangle-fill me-1"></i>Semua ${kapasitas} port utama ODP ini PENUH! Gunakan ODP terdekat atau slot Cadangan.`;
    } else if (sisaMain <= 2) {
      warnEl.className = "d-block mt-1 fw-600 text-warning";
      warnEl.innerHTML = `<i class="bi bi-info-circle-fill me-1"></i>Perhatian: Tersisa ${sisaMain} port utama di ODP ini.`;
    } else {
      warnEl.innerHTML = "";
    }
  }
}

// ==========================================
// REVERSE GEOCODING OTOMATIS DARI PIN PETA
// ==========================================
async function reverseGeocodePsb(lat, lng) {
  const elAlamat = document.getElementById("psb-alamat");
  const elDesa = document.getElementById("psb-desa");
  const elKecamatan = document.getElementById("psb-kecamatan");
  const elStatus = document.getElementById("psb-geocode-status");

  if (!elAlamat && !elDesa && !elKecamatan) return;

  if (psbGeocodeAbortController) {
    try {
      psbGeocodeAbortController.abort();
    } catch (_) {}
  }
  psbGeocodeAbortController = new AbortController();

  if (elStatus) {
    elStatus.innerHTML =
      '<span class="spinner-border spinner-border-sm text-primary me-1" style="width:0.75rem;height:0.75rem;"></span>Mendeteksi alamat dari titik peta...';
  }

  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
      lat
    )}&lon=${encodeURIComponent(lng)}&zoom=18&addressdetails=1&accept-language=id`;

    const res = await fetch(url, {
      signal: psbGeocodeAbortController.signal,
      headers: { Accept: "application/json" },
    });
    if (!res.ok) throw new Error("Gagal mengambil alamat dari peta");

    const data = await res.json();
    const addr = data.address || {};

    const jalan =
      addr.road || addr.residential || addr.pedestrian || addr.footway || addr.path || "";
    const kampungRaw = addr.hamlet || addr.neighbourhood || addr.quarter || "";
    const kampungFormatted = kampungRaw
      ? /^kp\.?\s|^kampung\s/i.test(kampungRaw)
        ? kampungRaw
        : `Kp. ${kampungRaw}`
      : "";

    const desaClean = (addr.village || addr.suburb || "")
      .replace(/^(desa|kelurahan|kel\.?)\s+/i, "")
      .trim();

    const kecamatanClean = (
      addr.municipality ||
      addr.city_district ||
      addr.subdistrict ||
      addr.county ||
      ""
    )
      .replace(/^(kecamatan|kec\.?)\s+/i, "")
      .trim();

    const alamatParts = [jalan, kampungFormatted].filter(Boolean);
    const alamatFinal =
      alamatParts.join(", ") || desaClean || (data.display_name ? data.display_name.split(",")[0].trim() : "");

    if (elAlamat && alamatFinal) elAlamat.value = alamatFinal;
    if (elDesa && desaClean) elDesa.value = desaClean;
    if (elKecamatan && kecamatanClean) elKecamatan.value = kecamatanClean;

    if (elStatus) {
      const ringkasan = [alamatFinal, desaClean, kecamatanClean].filter(Boolean).join(", ");
      elStatus.innerHTML = ringkasan
        ? `<i class="bi bi-check-circle-fill text-success me-1"></i>Alamat terisi otomatis: <strong>${ringkasan}</strong>`
        : `<i class="bi bi-info-circle text-muted me-1"></i>Koordinat dikunci. Silakan lengkapi detail alamat secara manual.`;
    }
  } catch (err) {
    if (err.name === "AbortError") return;
    if (elStatus) {
      elStatus.innerHTML =
        '<i class="bi bi-exclamation-circle text-warning me-1"></i>Deteksi alamat otomatis tidak tersedia, silakan isi alamat secara manual.';
    }
  }
}

function initPsbMapPicker(latInit = -6.0715, lngInit = 105.9185) {
  const mapEl = document.getElementById("psb-picker-map");
  if (!mapEl || typeof maplibregl === "undefined") return;

  if (psbMapInstance) {
    try {
      psbMapInstance.remove();
    } catch (_) {}
    psbMapInstance = null;
  }

  const streetStyle = {
    version: 8,
    sources: {
      osm: {
        type: "raster",
        tiles: ["https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}"],
        tileSize: 256,
      },
    },
    layers: [{ id: "osm-layer", type: "raster", source: "osm" }],
  };

  const satStyle = {
    version: 8,
    sources: {
      sat: {
        type: "raster",
        tiles: ["https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}"],
        tileSize: 256,
      },
    },
    layers: [{ id: "sat-layer", type: "raster", source: "sat" }],
  };

  psbMapInstance = new maplibregl.Map({
    container: "psb-picker-map",
    style: streetStyle,
    center: [lngInit, latInit],
    zoom: 16,
  });

  psbMapInstance.addControl(new maplibregl.NavigationControl(), "top-right");

  const pinEl = document.createElement("div");
  pinEl.className = "maplibre-red-pin";
  pinEl.innerHTML = '<i class="bi bi-geo-alt-fill text-danger" style="font-size: 34px;"></i>';

  psbMapMarker = new maplibregl.Marker({ element: pinEl, draggable: true })
    .setLngLat([lngInit, latInit])
    .addTo(psbMapInstance);

  const updateInputs = (lat, lng, shouldGeocode = false) => {
    const latFix = Number(lat).toFixed(7);
    const lngFix = Number(lng).toFixed(7);
    const elLat = document.getElementById("psb-lat");
    const elLng = document.getElementById("psb-lng");
    const elCoord = document.getElementById("psb-koordinat");
    if (elLat) elLat.value = latFix;
    if (elLng) elLng.value = lngFix;
    if (elCoord) elCoord.value = `${latFix}, ${lngFix}`;
    // Perbarui rekomendasi ODP terdekat setiap kali titik berubah
    hitungOdpTerdekatPsb();
    if (shouldGeocode) {
      reverseGeocodePsb(latFix, lngFix);
    }
  };

  updateInputs(latInit, lngInit, false);

  psbMapMarker.on("dragend", () => {
    const lngLat = psbMapMarker.getLngLat();
    updateInputs(lngLat.lat, lngLat.lng, true);
  });

  psbMapInstance.on("click", (e) => {
    psbMapMarker.setLngLat([e.lngLat.lng, e.lngLat.lat]);
    updateInputs(e.lngLat.lat, e.lngLat.lng, true);
  });

  const btnStreet = document.getElementById("psb-btn-map-street");
  const btnSat = document.getElementById("psb-btn-map-sat");
  if (btnStreet && btnSat) {
    btnStreet.onclick = () => {
      psbMapInstance.setStyle(streetStyle);
      btnStreet.classList.add("active");
      btnSat.classList.remove("active");
    };
    btnSat.onclick = () => {
      psbMapInstance.setStyle(satStyle);
      btnSat.classList.add("active");
      btnStreet.classList.remove("active");
    };
  }

  setTimeout(() => {
    if (psbMapInstance) psbMapInstance.resize();
  }, 150);
}

function getCurrentLocationPsb() {
  if (!navigator.geolocation) return showToast("Browser tidak mendukung GPS.", "error");
  const btn = document.getElementById("btn-psb-gps");
  const oldHtml = btn ? btn.innerHTML : "";
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span><span>Mencari Lokasi...</span>';
  }
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = oldHtml;
      }
      const lat = pos.coords.latitude;
      const lng = pos.coords.longitude;
      if (psbMapMarker) psbMapMarker.setLngLat([lng, lat]);
      if (psbMapInstance) psbMapInstance.flyTo({ center: [lng, lat], zoom: 18 });
      document.getElementById("psb-lat").value = lat.toFixed(7);
      document.getElementById("psb-lng").value = lng.toFixed(7);
      document.getElementById("psb-koordinat").value = `${lat.toFixed(7)}, ${lng.toFixed(7)}`;
      hitungOdpTerdekatPsb();
      reverseGeocodePsb(lat.toFixed(7), lng.toFixed(7));
      showToast("Titik GPS lokasi saat ini berhasil dikunci.");
    },
    (err) => {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = oldHtml;
      }
      showToast("Gagal mengambil GPS: " + err.message, "error");
    },
    { enableHighAccuracy: true, timeout: 10000 }
  );
}

function toggleEditCoordPsb() {
  isPsbCoordEditable = !isPsbCoordEditable;
  const elLat = document.getElementById("psb-lat");
  const elLng = document.getElementById("psb-lng");
  const btn = document.getElementById("btn-psb-edit-coord");
  if (!elLat || !elLng || !btn) return;

  elLat.readOnly = !isPsbCoordEditable;
  elLng.readOnly = !isPsbCoordEditable;
  if (isPsbCoordEditable) {
    elLat.classList.remove("bg-subtle-input");
    elLng.classList.remove("bg-subtle-input");
    btn.innerHTML = '<i class="bi bi-lock-fill"></i><span>Lock Coordinate</span>';
    elLat.focus();
  } else {
    elLat.classList.add("bg-subtle-input");
    elLng.classList.add("bg-subtle-input");
    btn.innerHTML = '<i class="bi bi-pencil-fill"></i><span>Edit Coordinate</span>';
  }
}

function syncManualCoordPsb() {
  const lat = parseFloat(String(document.getElementById("psb-lat")?.value || "").replace(",", "."));
  const lng = parseFloat(String(document.getElementById("psb-lng")?.value || "").replace(",", "."));
  if (!isNaN(lat) && !isNaN(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
    document.getElementById("psb-koordinat").value = `${lat}, ${lng}`;
    if (psbMapMarker) psbMapMarker.setLngLat([lng, lat]);
    if (psbMapInstance) psbMapInstance.panTo([lng, lat]);

    hitungOdpTerdekatPsb();

    clearTimeout(psbManualCoordTimer);
    psbManualCoordTimer = setTimeout(() => {
      reverseGeocodePsb(lat.toFixed(7), lng.toFixed(7));
    }, 650);
  }
}

// ============================================================
// REKOMENDASI ODP TERDEKAT
// Menghitung jarak (haversine) dari koordinat calon pelanggan ke seluruh
// ODP, lalu menampilkan 5 terdekat lengkap dengan sisa port. ODP penuh
// ditandai agar teknisi tidak memilih titik yang sudah habis.
// ============================================================
function jarakMeterPsb(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function formatJarakPsb(m) {
  if (!Number.isFinite(m)) return "-";
  if (m >= 1000) return `${(m / 1000).toFixed(2)} km`;
  return `${Math.round(m)} m`;
}

// Ambil koordinat dari kolom latitude/longitude, atau parse dari teks
// "lat, lng" pada kolom koordinat. Sebagian data hanya mengisi kolom teks.
function ambilKoordinatInfraPsb(inf) {
  let lat = parseFloat(inf?.latitude);
  let lng = parseFloat(inf?.longitude);

  if (isNaN(lat) || isNaN(lng)) {
    const teks = String(inf?.koordinat || "").trim();
    const m = teks.match(/(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)/);
    if (m) {
      lat = parseFloat(m[1]);
      lng = parseFloat(m[2]);
    }
  }

  if (isNaN(lat) || isNaN(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng };
}

function hitungOdpTerdekatPsb() {
  const panel = document.getElementById("psb-odp-terdekat");
  const list = document.getElementById("psb-odp-terdekat-list");
  if (!panel || !list) return;

  const lat = parseFloat(String(document.getElementById("psb-lat")?.value || "").replace(",", "."));
  const lng = parseFloat(String(document.getElementById("psb-lng")?.value || "").replace(",", "."));

  if (isNaN(lat) || isNaN(lng)) {
    panel.classList.add("d-none");
    return;
  }

  const daftar = (allInfra || [])
    .filter((inf) => String(inf.jenis || "").toUpperCase() === "ODP")
    .map((odp) => {
      const koord = ambilKoordinatInfraPsb(odp);
      if (!koord) return null;

      const stats =
        typeof window.getOdpPortStats === "function"
          ? window.getOdpPortStats(odp)
          : { kapasitas: Number(odp.kapasitas_port || 8), terpakai: 0, isFull: false };

      const kapasitas = Math.max(1, Number(stats.kapasitas || odp.kapasitas_port || 8));
      const terpakai = Number(stats.terpakai || odp.port_terpakai || 0);
      const sisa = Math.max(0, kapasitas - terpakai);

      return {
        id: odp.id,
        nama: odp.nama_perangkat || "-",
        kapasitas,
        terpakai,
        sisa,
        isFull: sisa === 0,
        jarak: jarakMeterPsb(lat, lng, koord.lat, koord.lng),
      };
    })
    .filter(Boolean)
    .sort((a, b) => {
      // ODP yang masih punya slot diprioritaskan, lalu jarak terdekat
      if (a.isFull !== b.isFull) return a.isFull ? 1 : -1;
      return a.jarak - b.jarak;
    })
    .slice(0, 5);

  if (daftar.length === 0) {
    panel.classList.remove("d-none");
    list.innerHTML = `<div class="small text-muted-custom">Belum ada ODP dengan koordinat valid. Lengkapi koordinat ODP di menu Infrastruktur.</div>`;
    return;
  }

  const odpTerpilih = String(document.getElementById("psb-odp")?.value || "");

  list.innerHTML = daftar
    .map((o) => {
      const badgeJarak = `<span class="badge bg-primary-soft text-primary mono-num">${formatJarakPsb(o.jarak)}</span>`;
      const badgeSlot = o.isFull
        ? `<span class="badge bg-rose-soft text-rose">PENUH</span>`
        : `<span class="badge bg-emerald-soft text-emerald">Sisa ${o.sisa}/${o.kapasitas}</span>`;
      const aktif = odpTerpilih === String(o.id);
      const tombol = o.isFull
        ? `<button type="button" class="btn btn-sm btn-subtle" disabled>Penuh</button>`
        : `<button type="button" class="btn btn-sm ${aktif ? "btn-primary-solid" : "btn-subtle"}"
             onclick="pilihOdpDariRekomendasi(${o.id})">
             ${aktif ? '<i class="bi bi-check2-circle me-1"></i>Terpilih' : "Pilih"}
           </button>`;

      return `
        <div class="d-flex align-items-center justify-content-between gap-2 p-2 rounded-3 border ${aktif ? "border-primary" : ""}">
          <div class="overflow-hidden">
            <div class="fw-700 text-truncate small">${escapeHtmlPsb(o.nama)}</div>
            <div class="d-flex align-items-center gap-1 mt-1 flex-wrap">${badgeJarak}${badgeSlot}</div>
          </div>
          ${tombol}
        </div>`;
    })
    .join("");

  panel.classList.remove("d-none");
}

function pilihOdpDariRekomendasi(odpId) {
  const sel = document.getElementById("psb-odp");
  if (!sel) return;
  sel.value = String(odpId);
  if (typeof updatePortOdpOptions === "function") updatePortOdpOptions(String(odpId), null);
  hitungOdpTerdekatPsb();
}

function applyPrefillToPsbForm(prefill) {
  if (!prefill) return openPsbForm();

  const catatanPrefill = buildMetaCatatanPsb({
    kriteria: "Pelanggan",
    port_odp: "",
    patokan: prefill.patokan || "",
    desa: prefill.desa_kelurahan || "",
    kecamatan: prefill.kecamatan || "",
    opm: "",
    sn_ont: "",
    biaya_psb: "",
  });

  openPsbForm({
    isPrefillFromTiket: true,
    tiket_id: prefill.tiket_id || null,
    nama_pelanggan: prefill.nama_pelanggan || "",
    no_hp: prefill.no_hp || "",
    alamat: prefill.alamat || "",
    koordinat: prefill.koordinat || "",
    paket_id: prefill.paket_id || "",
    odp_id: prefill.odp_id || "",
    catatan: catatanPrefill,
  });

  if (prefill.koordinat) {
    const statusEl = document.getElementById("psb-geocode-status");
    if (statusEl) {
      statusEl.innerHTML = `<i class="bi bi-geo-alt-fill text-success me-1"></i>Koordinat GPS dari pendaftaran klien (${prefill.koordinat})`;
    }
  }
}

function openPsbForm(p = null) {
  const container = document.getElementById("psb-form-container");
  if (!container) return;

  const isEditExisting = Boolean(p && p.id && !p.isPrefillFromTiket);
  isPsbCoordEditable = false;
  const meta = parseMetaCatatanPsb(p?.catatan);

  const odpOptions = (allInfra || [])
    .filter((inf) => String(inf.jenis || "").toUpperCase() === "ODP")
    .map((odp) => {
      const stats =
        typeof window.getOdpPortStats === "function"
          ? window.getOdpPortStats(odp)
          : { kapasitas: Number(odp.kapasitas_port || 8), isFull: false };
      const isCurrent = String(p?.odp_id) === String(odp.id);
      const tagPenuh = stats.isFull ? " [PENUH]" : "";
      return `<option value="${odp.id}" ${isCurrent ? "selected" : ""}>${odp.nama_perangkat} (${stats.kapasitas} Port)${tagPenuh}</option>`;
    })
    .join("");

  const tglDefault = p?.tgl_pasang ? String(p.tgl_pasang).slice(0, 10) : new Date().toISOString().slice(0, 10);

  container.innerHTML = `
    <div class="inline-form-card shadow-sm">
      <div class="inline-form-header pb-3 mb-4 border-bottom">
        <div>
          <h6 class="inline-form-title mb-0">${isEditExisting ? `Edit Data PSB: ${String(p.nama_pelanggan || p.nama).toUpperCase()}` : "Input Data Pemasangan Baru (PSB)"}</h6>
          <small class="text-muted-custom">Lengkapi data identitas, alokasi port ODP, dan titik koordinat pemasangan</small>
        </div>
        <button type="button" class="btn-close-inline" title="Tutup" aria-label="Tutup" onclick="closeInlineForm('psb-form-container')"><i class="bi bi-x-lg"></i><span class="d-none d-sm-inline">Tutup</span></button>
      </div>

      <form id="form-psb" class="psb-unified-form">
        <!-- BAGIAN 1: IDENTITAS & AKUN PPPOE (GRID SIMETRIS 3 KOLOM) -->
        <div class="p-3 p-md-4 rounded-3 border bg-body-tertiary mb-4">
          <div class="d-flex align-items-center gap-2 pb-2 mb-3 border-bottom">
            <span class="badge bg-primary-soft text-primary rounded-2 px-2 py-1"><i class="bi bi-person-vcard-fill"></i></span>
            <span class="small fw-800 text-uppercase tracking-wide">1. Identitas Pelanggan & Akun PPPoE</span>
          </div>

          <!-- Baris 1: 3 Kolom Sejajar -->
          <div class="row g-3 mb-3">
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Kriteria Klien <span class="text-danger">*</span></label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-award text-primary"></i></span>
                <select id="psb-kriteria" class="form-select" required>
                  <option value="Pelanggan" ${meta.kriteria === "Pelanggan" ? "selected" : ""}>Pelanggan</option>
                  <option value="Member VIP" ${meta.kriteria === "Member VIP" ? "selected" : ""}>Member VIP</option>
                  <option value="Freedom" ${meta.kriteria === "Freedom" ? "selected" : ""}>Freedom</option>
                </select>
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Nama Pelanggan (Sesuai KTP) <span class="text-danger">*</span></label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-person-fill"></i></span>
                <input type="text" id="psb-nama" class="form-control text-uppercase" value="${p?.nama_pelanggan || p?.nama || ""}"
                  oninput="this.value = this.value.toUpperCase()" placeholder="Contoh: Budi Santoso" required>
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Nomor HP / WhatsApp <span class="text-danger">*</span></label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-whatsapp text-success"></i></span>
                <input type="text" id="psb-hp" class="form-control mono-num" value="${p?.no_hp || ""}" placeholder="Contoh: 081234567890" required>
              </div>
            </div>
          </div>

          <!-- Baris 2: 3 Kolom Sejajar -->
          <div class="row g-3 mb-3">
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">ID Secret (PPPoE) <span class="text-danger">*</span></label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-person-badge"></i></span>
                <input type="text" id="psb-user" class="form-control mono-num" value="${p?.pppoe_user || ""}" placeholder="Contoh: budi@${suffixPppoePsb()}" required>
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Password PPPoE <span class="text-danger">*</span></label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-key"></i></span>
                <input type="text" id="psb-pass" class="form-control mono-num" value="${p?.pppoe_pass || passwordDefaultPsb()}" placeholder="Default: ${passwordDefaultPsb()}" required>
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Paket Layanan <span class="text-danger">*</span></label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-speedometer2 text-primary"></i></span>
                <select id="psb-paket" class="form-select" required>
                  <option value="">-- Pilih Paket Internet --</option>
                  ${allPaket
                    .filter((pk) => {
                      const namaLow = String(pk.nama_paket || "").toLowerCase();
                      const isProfIsolir = namaLow.includes("isolir");
                      return !isProfIsolir && ((pk.status || "Aktif") === "Aktif" || String(p?.paket_id) === String(pk.id));
                    })
                    .map(
                      (pk) =>
                        `<option value="${pk.id}" ${String(p?.paket_id) === String(pk.id) ? "selected" : ""}>${pk.nama_paket} (${rupiah(pk.harga)})</option>`
                    )
                    .join("")}
                </select>
              </div>
            </div>
          </div>

          <!-- Baris 3: 3 Kolom Sejajar -->
          <div class="row g-3 mb-3">
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Tanggal Pemasangan <span class="text-danger">*</span></label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-calendar-event"></i></span>
                <input type="date" id="psb-tgl-pasang" class="form-control mono-num" value="${tglDefault}" required>
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Alamat (Jalan / Kampung / RT) <span class="text-danger">*</span></label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-geo-alt"></i></span>
                <input type="text" id="psb-alamat" class="form-control" value="${p?.alamat || ""}" placeholder="Otomatis dari pin peta / ketik manual" required>
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Patokan Rumah</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-signpost-split"></i></span>
                <input type="text" id="psb-patokan" class="form-control" value="${meta.patokan}" placeholder="Contoh: Samping mushola / pagar hitam">
              </div>
            </div>
          </div>

          <!-- Baris 4: 2 Kolom Simetris -->
          <div class="row g-3">
            <div class="col-md-6">
              <label class="form-label small fw-600 mb-1">Desa / Kelurahan</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-houses"></i></span>
                <input type="text" id="psb-desa" class="form-control" value="${meta.desa}" placeholder="Otomatis dari pin peta">
              </div>
            </div>
            <div class="col-md-6">
              <label class="form-label small fw-600 mb-1">Kecamatan</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-map"></i></span>
                <input type="text" id="psb-kecamatan" class="form-control" value="${meta.kecamatan}" placeholder="Otomatis dari pin peta">
              </div>
            </div>
          </div>
        </div>

        <!-- BAGIAN 2: JALUR OPTIK & ADMINISTRASI (GRID SIMETRIS 3 KOLOM) -->
        <div class="p-3 p-md-4 rounded-3 border bg-body-tertiary mb-4">
          <div class="d-flex align-items-center gap-2 pb-2 mb-3 border-bottom">
            <span class="badge bg-emerald-soft text-emerald rounded-2 px-2 py-1"><i class="bi bi-hdd-network-fill"></i></span>
            <span class="small fw-800 text-uppercase tracking-wide">2. Jalur Optik (FTTH) & Administrasi</span>
          </div>

          <!-- Baris 1: 3 Kolom Sejajar -->
          <div class="row g-3 mb-3">
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Titik ODP <span class="text-danger">*</span></label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-hdd-network text-emerald"></i></span>
                <select id="psb-odp" class="form-select" onchange="updatePortOdpOptions(this.value, ${isEditExisting ? p.id : "null"})">
                  <option value="">-- Pilih Titik ODP --</option>
                  ${odpOptions}
                </select>
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Port ODP (Cek Otomatis)</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-plug"></i></span>
                <select id="psb-port" class="form-select">
                  <option value="">-- Pilih ODP Dahulu --</option>
                </select>
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Redaman OPM</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-activity"></i></span>
                <input type="text" id="psb-opm" class="form-control mono-num" value="${meta.opm}" placeholder="Contoh: -19.5 dBm">
              </div>
            </div>
          </div>

          <!-- Baris 2: 3 Kolom Sejajar -->
          <div class="row g-3">
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">SN / MAC ONT</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-router"></i></span>
                <input type="text" id="psb-sn" class="form-control mono-num" value="${meta.sn_ont}" placeholder="Contoh: ZTEGC8123456">
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Biaya Pemasangan (PSB)</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text fw-700">Rp</span>
                <input type="text" id="psb-biaya" class="form-control mono-num" value="${meta.biaya_psb}" placeholder="Contoh: 150000">
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Status Layanan</label>
              <input type="hidden" id="psb-status" value="Aktif">
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-check-circle-fill text-success"></i></span>
                <input type="text" class="form-control bg-subtle-input fw-700 text-success" value="Aktif (Enable PPPoE)" readonly tabindex="-1">
              </div>
              <small class="text-muted-custom d-block mt-1"><i class="bi bi-lock-fill me-1"></i>Terkunci aktif saat PSB (atur status di menu Data Pelanggan).</small>
            </div>
          </div>
        </div>

        <!-- BAGIAN 3: LOKASI PETA & GPS -->
        <div class="p-3 p-md-4 rounded-3 border bg-body-tertiary mb-4">
          <div class="d-flex flex-wrap align-items-center justify-content-between gap-2 pb-2 mb-3 border-bottom">
            <div class="d-flex align-items-center gap-2">
              <span class="badge bg-danger-subtle text-danger rounded-2 px-2 py-1"><i class="bi bi-geo-alt-fill"></i></span>
              <span class="small fw-800 text-uppercase tracking-wide">3. Titik Koordinat Rumah Pelanggan</span>
            </div>
            <small id="psb-geocode-status" class="text-muted-custom"></small>
          </div>

          <input type="hidden" id="psb-koordinat" value="${p?.koordinat || ""}">
          <div class="map-picker-wrapper">
            <div class="map-type-switcher">
              <button type="button" id="psb-btn-map-street" class="active">Map</button>
              <button type="button" id="psb-btn-map-sat">Satellite</button>
            </div>
            <div id="psb-picker-map"></div>
          </div>

          <!-- Tombol Aksi Peta Rata Tengah dengan Jarak Lega -->
          <div class="d-flex flex-wrap justify-content-center align-items-center gap-3 mt-4 mb-4">
            <button type="button" id="btn-psb-gps" class="btn btn-primary-solid" onclick="getCurrentLocationPsb()">
              <i class="bi bi-crosshair"></i>
              <span>Get Current Location</span>
            </button>
            <button type="button" id="btn-psb-edit-coord" class="btn btn-mikrotik-sync" onclick="toggleEditCoordPsb()">
              <i class="bi bi-pencil-fill"></i>
              <span>Edit Coordinate</span>
            </button>
          </div>

          <div class="row g-3">
            <div class="col-md-6">
              <label class="form-label small fw-600 mb-1">Latitude</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-compass"></i></span>
                <input type="text" id="psb-lat" class="form-control mono-num bg-subtle-input" placeholder="Latitude" readonly oninput="syncManualCoordPsb()">
              </div>
            </div>
            <div class="col-md-6">
              <label class="form-label small fw-600 mb-1">Longitude</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-compass"></i></span>
                <input type="text" id="psb-lng" class="form-control mono-num bg-subtle-input" placeholder="Longitude" readonly oninput="syncManualCoordPsb()">
              </div>
            </div>
          </div>
          <small class="text-muted-custom d-block text-center mt-3">Tips: Geser pin merah atau klik langsung di peta — nama jalan, kampung, desa & kecamatan akan otomatis terisi ke form di atas.</small>

          <!-- Rekomendasi ODP terdekat berdasarkan koordinat pelanggan -->
          <div id="psb-odp-terdekat" class="mt-3 pt-3 border-top d-none">
            <div class="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-2">
              <div class="small fw-800 text-uppercase text-muted-custom">
                <i class="bi bi-geo-fill text-emerald me-1"></i>Rekomendasi ODP Terdekat
              </div>
              <button type="button" class="btn btn-sm btn-subtle" onclick="hitungOdpTerdekatPsb()">
                <i class="bi bi-arrow-clockwise me-1"></i>Hitung Ulang
              </button>
            </div>
            <div id="psb-odp-terdekat-list" class="d-flex flex-column gap-2"></div>
          </div>
        </div>

        <!-- BAGIAN FOTO PSB -->
        <div class="p-3 p-md-4 rounded-3 border bg-body-tertiary mb-4">
          <div class="d-flex align-items-center gap-2 pb-2 mb-3 border-bottom">
            <span class="badge bg-emerald-soft text-emerald rounded-2 px-2 py-1"><i class="bi bi-camera-fill"></i></span>
            <span class="small fw-800 text-uppercase tracking-wide">Foto Lokasi / Rumah Pelanggan (Opsional)</span>
          </div>
          <div class="row g-3 align-items-center">
            <div class="col-12 col-md-8">
              <input type="file" id="psb-foto-file" class="form-control" accept="image/png,image/jpeg,image/webp">
              <div class="form-text small text-muted-custom">PNG/JPG/WEBP, maksimal 3 MB. Foto disimpan aman per ISP dan tidak terekspos publik.</div>
            </div>
            <div class="col-12 col-md-4 text-md-end">
              <img id="psb-foto-preview" src="${p?.foto_url || ""}" alt="Foto PSB" class="rounded border ${p?.foto_url ? "" : "d-none"}" style="max-height:90px;max-width:160px;object-fit:cover;">
            </div>
          </div>
        </div>

        <div class="d-flex flex-wrap justify-content-end gap-2 pt-2 border-top">
          <button type="button" class="btn btn-subtle" onclick="closeInlineForm('psb-form-container')">Batal</button>
          <button type="submit" class="btn btn-primary-solid">
            <i class="bi bi-floppy-fill"></i>
            <span>${isEditExisting ? "Simpan Perubahan PSB" : "Simpan Data PSB"}</span>
          </button>
        </div>
      </form>
    </div>`;

  container.scrollIntoView({ behavior: "smooth", block: "nearest" });

  _psbFotoDraft = "";
  const fotoInput = document.getElementById("psb-foto-file");
  if (fotoInput) {
    fotoInput.addEventListener("change", async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        if (!/^image\/(png|jpeg|webp)$/i.test(file.type)) throw new Error("Foto harus PNG/JPG/WEBP.");
        if (file.size > 3 * 1024 * 1024) throw new Error("Ukuran foto maksimal 3 MB.");
        _psbFotoDraft = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ""));
          reader.onerror = () => reject(new Error("Gagal membaca foto."));
          reader.readAsDataURL(file);
        });
        const preview = document.getElementById("psb-foto-preview");
        if (preview) {
          preview.src = _psbFotoDraft;
          preview.classList.remove("d-none");
        }
      } catch (err) {
        _psbFotoDraft = "";
        e.target.value = "";
        showToast(err.message, "error");
      }
    });
  }

  if (p?.odp_id) {
    updatePortOdpOptions(p.odp_id, isEditExisting ? p.id : null, meta.port_odp);
  }

  const rawCoord = String(p?.koordinat || "");
  const matchCoord = rawCoord.match(/(-?\d+\.\d+)\s*[,;\s]\s*(-?\d+\.\d+)/);
  const latInit = matchCoord ? parseFloat(matchCoord[1]) : -6.0715;
  const lngInit = matchCoord ? parseFloat(matchCoord[2]) : 105.9185;
  setTimeout(() => initPsbMapPicker(latInit, lngInit), 100);

  document.getElementById("form-psb").onsubmit = async (e) => {
    e.preventDefault();
    const namaVal = document.getElementById("psb-nama").value.trim().toUpperCase();
    const latVal = document.getElementById("psb-lat").value.trim();
    const lngVal = document.getElementById("psb-lng").value.trim();
    const koordinatFinal = latVal && lngVal ? `${latVal}, ${lngVal}` : document.getElementById("psb-koordinat").value.trim();

    const catatanJson = buildMetaCatatanPsb({
      kriteria: document.getElementById("psb-kriteria").value,
      port_odp: document.getElementById("psb-port").value,
      patokan: document.getElementById("psb-patokan").value.trim(),
      desa: document.getElementById("psb-desa").value.trim(),
      kecamatan: document.getElementById("psb-kecamatan").value.trim(),
      opm: document.getElementById("psb-opm").value.trim(),
      sn_ont: document.getElementById("psb-sn").value.trim(),
      biaya_psb: document.getElementById("psb-biaya").value.trim(),
    });

    const payload = {
      nama: namaVal,
      nama_pelanggan: namaVal,
      no_hp: document.getElementById("psb-hp").value.trim(),
      alamat: document.getElementById("psb-alamat").value.trim(),
      koordinat: koordinatFinal,
      tgl_pasang: document.getElementById("psb-tgl-pasang").value,
      pppoe_user: document.getElementById("psb-user").value.trim(),
      pppoe_pass: document.getElementById("psb-pass").value.trim() || passwordDefaultPsb(),
      paket_id: document.getElementById("psb-paket").value || null,
      odp_id: document.getElementById("psb-odp").value || null,
      status: "Aktif",
      catatan: catatanJson,
    };

    try {
      const res = await apiFetch(isEditExisting ? `/api/psb/${p.id}` : "/api/psb", {
        method: isEditExisting ? "PUT" : "POST",
        body: JSON.stringify(payload),
      });
      const savedId = (res.data && res.data.id) || p?.id;
      if (savedId && _psbFotoDraft) {
        try {
          await apiFetch(`/api/psb/${savedId}/foto`, {
            method: "POST",
            body: JSON.stringify({ foto_base64: _psbFotoDraft }),
          });
        } catch (fotoErr) {
          showToast("Data PSB tersimpan, namun foto gagal diunggah: " + fotoErr.message, "error");
        }
      }
      closeInlineForm("psb-form-container");
      showToast(res.message || "Data PSB berhasil tersimpan");
      loadPsb();
    } catch (err) {
      showToast(err.message, "error");
    }
  };
}

async function deletePsb(id, nama) {
  if (!confirm(`Hapus data PSB "${nama}"? Port ODP yang terhubung akan kembali tersedia.`)) return;
  try {
    const res = await apiFetch(`/api/psb/${id}`, { method: "DELETE" });
    showToast(res.message || "Data PSB berhasil dihapus");
    loadPsb();
  } catch (err) {
    showToast(err.message, "error");
  }
}

// ==========================================
// EXPORT & IMPORT EXCEL PSB (GAYA INFRASTRUKTUR)
// ==========================================
async function downloadPsbExcel(mode = "kosong") {
  try {
    if (typeof XLSX === "undefined") {
      return showToast("Library Excel sedang dimuat, silakan coba 2 detik lagi.", "warning");
    }

    let rowsData = [];
    if (mode === "isi") {
      if (!allPelanggan.length) await loadPsb();
      rowsData = allPelanggan.map((p) => {
        const meta = parseMetaCatatanPsb(p.catatan);
        return {
          Kriteria: meta.kriteria || "Pelanggan",
          ID_Secret_PPPoE: p.pppoe_user || "",
          Password_PPPoE: p.pppoe_pass || passwordDefaultPsb(),
          Paket_Layanan: p.nama_paket || "",
          Nama_Pelanggan: String(p.nama_pelanggan || p.nama || "").toUpperCase(),
          No_HP: p.no_hp || "",
          Tanggal_Pasang: p.tgl_pasang ? String(p.tgl_pasang).slice(0, 10) : "",
          Alamat: p.alamat || "",
          Patokan: meta.patokan || "",
          Desa: meta.desa || "",
          Kecamatan: meta.kecamatan || "",
          Nama_ODP: p.nama_odp || "",
          Port_ODP: meta.port_odp || "",
          Redaman_OPM: meta.opm || "",
          SN_ONT: meta.sn_ont || "",
          Biaya_PSB: meta.biaya_psb || "",
          Status: p.status || "Aktif",
          Koordinat_GPS: p.koordinat || "",
        };
      });
    }

    if (!rowsData.length) {
      const samplePaket = allPaket[0]?.nama_paket || "PAKET-10MBPS";
      const sampleOdp =
        allInfra.find((inf) => String(inf.jenis || "").toUpperCase() === "ODP")?.nama_perangkat || "ODP-P2-WLR-MUZ";
      const today = new Date().toISOString().slice(0, 10);

      rowsData = [
        {
          Kriteria: "Pelanggan",
          ID_Secret_PPPoE: `budi@${suffixPppoePsb()}`, 
          Password_PPPoE: passwordDefaultPsb(),
          Paket_Layanan: samplePaket,
          Nama_Pelanggan: "BUDI SANTOSO",
          No_HP: "081234567890",
          Tanggal_Pasang: today,
          Alamat: "Kp. Anyar RT 01/02",
          Patokan: "Depan Mushola",
          Desa: "Anyar",
          Kecamatan: "Anyar",
          Nama_ODP: sampleOdp,
          Port_ODP: "1",
          Redaman_OPM: "-19.2 dBm",
          SN_ONT: "ZTEGC8123456",
          Biaya_PSB: "150000",
          Status: "Aktif",
          Koordinat_GPS: "-6.0715000, 105.9185000",
        },
      ];
    }

    const wb = XLSX.utils.book_new();
    const wsData = XLSX.utils.json_to_sheet(rowsData);
    wsData["!cols"] = [
      { wch: 14 },
      { wch: 22 },
      { wch: 16 },
      { wch: 20 },
      { wch: 26 },
      { wch: 16 },
      { wch: 15 },
      { wch: 28 },
      { wch: 20 },
      { wch: 14 },
      { wch: 14 },
      { wch: 22 },
      { wch: 10 },
      { wch: 14 },
      { wch: 18 },
      { wch: 14 },
      { wch: 12 },
      { wch: 24 },
    ];
    XLSX.utils.book_append_sheet(wb, wsData, "Data_PSB");

    const odpList = allInfra.filter((inf) => String(inf.jenis || "").toUpperCase() === "ODP");
    const maxRef = Math.max(allPaket.length, odpList.length, 3);
    const kriteriaOpts = ["Pelanggan", "Member VIP", "Freedom"];
    const statusOpts = ["Aktif"];
    const refRows = [];
    for (let idx = 0; idx < maxRef; idx++) {
      refRows.push({
        Pilihan_Kriteria: kriteriaOpts[idx] || "",
        Pilihan_Paket_Layanan: allPaket[idx]?.nama_paket || "",
        Harga_Paket: allPaket[idx] ? Number(allPaket[idx].harga || 0) : "",
        Pilihan_Nama_ODP: odpList[idx]?.nama_perangkat || "",
        Kapasitas_Port_ODP: odpList[idx] ? Number(odpList[idx].kapasitas_port || 8) : "",
        Pilihan_Status: statusOpts[idx] || "",
      });
    }
    const wsRef = XLSX.utils.json_to_sheet(refRows);
    wsRef["!cols"] = [{ wch: 18 }, { wch: 24 }, { wch: 15 }, { wch: 24 }, { wch: 18 }, { wch: 16 }];
    XLSX.utils.book_append_sheet(wb, wsRef, "Referensi_Dropdown");

    const fileName = mode === "isi" ? "data_psb_pandawa.xlsx" : "template_kosong_psb_pandawa.xlsx";
    XLSX.writeFile(wb, fileName);
    showToast(`File ${fileName} berhasil diunduh`);
  } catch (err) {
    showToast("Gagal membuat file Excel: " + err.message, "error");
  }
}

function openUploadPsbExcelModal() {
  setModalSize("default");
  document.getElementById("universalModalTitle").textContent = "Unggah Data PSB (Excel)";
  document.getElementById("universalModalBody").innerHTML = `
    <div class="alert alert-info small mb-3">
      <strong>Format Kolom PSB Excel:</strong><br>
      Mendukung <code>Kriteria</code>, <code>ID_Secret_PPPoE</code>, <code>Password_PPPoE</code>, <code>Paket_Layanan</code>, <code>Nama_Pelanggan</code>, <code>No_HP</code>, <code>Tanggal_Pasang</code>, <code>Alamat</code>, <code>Patokan</code>, <code>Desa</code>, <code>Kecamatan</code>, <code>Nama_ODP</code>, <code>Port_ODP</code>, <code>Redaman_OPM</code>, <code>SN_ONT</code>, <code>Biaya_PSB</code>, dan <code>Koordinat_GPS</code>.
    </div>
    <form id="form-upload-psb-excel">
      <div class="mb-3">
        <label class="form-label small fw-600">Mode Impor Data</label>
        <select id="excel-psb-mode" class="form-select">
          <option value="insert" selected>Tambah Baru Saja (Lewati ID PPPoE yang sudah ada)</option>
          <option value="update">Tambah & Update (Timpa data lama jika ID PPPoE cocok)</option>
        </select>
      </div>
      <div class="mb-3">
        <label class="form-label small fw-600">Pilih File Excel (.xlsx / .xls)</label>
        <input type="file" id="excel-psb-file" class="form-control" accept=".xlsx,.xls" required>
      </div>
      <button type="submit" class="btn btn-primary-solid w-100" id="btn-submit-psb-excel">
        <i class="bi bi-cloud-upload"></i>
        <span>Proses & Simpan ke Database</span>
      </button>
    </form>`;
  universalModal.show();

  document.getElementById("form-upload-psb-excel").onsubmit = async (e) => {
    e.preventDefault();
    const file = document.getElementById("excel-psb-file").files[0];
    if (!file) return;

    const mode = document.getElementById("excel-psb-mode").value;
    const btn = document.getElementById("btn-submit-psb-excel");
    btn.disabled = true;
    btn.textContent = "Memproses baris Excel...";

    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array" });
      const rawRows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "" });
      if (!rawRows.length) throw new Error("Sheet pertama pada file Excel kosong.");

      const mappedRows = rawRows.map((r) => ({
        kriteria: r.Kriteria || r.kriteria || "Pelanggan",
        pppoe_user: r.ID_Secret_PPPoE || r["ID Secret PPPoE"] || r.pppoe_user || "",
        pppoe_pass: r.Password_PPPoE || r["Password PPPoE"] || r.pppoe_pass || passwordDefaultPsb(),
        nama_paket: r.Paket_Layanan || r["Paket Layanan"] || r.nama_paket || "",
        nama_pelanggan: r.Nama_Pelanggan || r["Nama Pelanggan (KTP)"] || r.nama_pelanggan || "",
        no_hp: r.No_HP || r["No HP / WA"] || r.no_hp || "",
        tgl_pasang: r.Tanggal_Pasang || r["Tanggal Pasang (YYYY-MM-DD)"] || r.tgl_pasang || "",
        alamat: r.Alamat || r.alamat || "",
        patokan: r.Patokan || r.patokan || "",
        desa: r.Desa || r.desa || "",
        kecamatan: r.Kecamatan || r.kecamatan || "",
        nama_odp: r.Nama_ODP || r["Nama ODP"] || r.nama_odp || "",
        port_odp: r.Port_ODP || r["Port ODP"] || r.port_odp || "",
        opm: r.Redaman_OPM || r["Redaman OPM"] || r.opm || "",
        sn_ont: r.SN_ONT || r["SN / MAC ONT"] || r.sn_ont || "",
        biaya_psb: r.Biaya_PSB || r["Biaya PSB"] || r.biaya_psb || "",
        status: "Aktif",
        koordinat: r.Koordinat_GPS || r["Koordinat (Lat, Lng)"] || r.koordinat || "",
      }));

      const res = await apiFetch("/api/psb/import-excel", {
        method: "POST",
        body: JSON.stringify({ mode, rows: mappedRows }),
      });

      universalModal.hide();
      showToast(res.message || "Impor data PSB selesai.");
      if (res.errors && res.errors.length > 0) {
        alert("Catatan baris dilewati:\n\n" + res.errors.join("\n"));
      }
      loadPsb();
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      btn.disabled = false;
      btn.innerHTML = '<i class="bi bi-cloud-upload"></i><span>Proses & Simpan ke Database</span>';
    }
  };
}

window.loadPsb = loadPsb;
window.renderPsbTable = renderPsbTable;
window.handlePsbFilterChange = handlePsbFilterChange;
window.changePsbPageSize = changePsbPageSize;
window.goToPsbPage = goToPsbPage;
window.openPsbForm = openPsbForm;
window.openPsbModal = openPsbForm;
window.applyPrefillToPsbForm = applyPrefillToPsbForm;
window.updatePortOdpOptions = updatePortOdpOptions;
window.reverseGeocodePsb = reverseGeocodePsb;
window.getCurrentLocationPsb = getCurrentLocationPsb;
window.toggleEditCoordPsb = toggleEditCoordPsb;
window.syncManualCoordPsb = syncManualCoordPsb;
window.hitungOdpTerdekatPsb = hitungOdpTerdekatPsb;
window.pilihOdpDariRekomendasi = pilihOdpDariRekomendasi;
window.deletePsb = deletePsb;
window.downloadPsbExcel = downloadPsbExcel;
window.openUploadPsbExcelModal = openUploadPsbExcelModal;