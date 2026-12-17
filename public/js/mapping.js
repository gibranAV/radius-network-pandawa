// File: public/js/mapping.js (MODUL MAPPING TOPOLOGI & JALUR JARINGAN - MAPLIBRE GL JS)

let topologyMapInstance = null;
let topologyMarkers = [];
let topologyDataCache = { infra: [], pelanggan: [] };
let cableAnimationFrame = null;
let currentBasemapMode = "street";
let pendingAutoFit = true;

// State Pagination Direktori Mapping
let mappingDirCurrentPage = 1;
let mappingDirPageSize = 25;

const topologyFilters = {
  server: true,
  odc: true,
  odp: true,
  client: true,
  dropcore: true,
  online: true,
  offline: true,
  isolir: true,
  vip: true,
  nonaktif: true,
};

// Gabungkan kedua basemap dalam 1 style agar pergantian Map <-> Satellite instan tanpa menghapus layer garis kabel
const UNIFIED_BASEMAP_STYLE = {
  version: 8,
  sources: {
    googleStreet: {
      type: "raster",
      tiles: ["https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}"],
      tileSize: 256,
    },
    googleSat: {
      type: "raster",
      tiles: ["https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}"],
      tileSize: 256,
    },
  },
  layers: [
    {
      id: "google-street-layer",
      type: "raster",
      source: "googleStreet",
      layout: { visibility: "visible" },
    },
    {
      id: "google-sat-layer",
      type: "raster",
      source: "googleSat",
      layout: { visibility: "none" },
    },
  ],
};

function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function formatCableDistance(meters) {
  if (!meters || meters <= 0) return "0 m";
  if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km`;
  return `${Math.round(meters)} m`;
}

function classifyClientState(pl) {
  const stRaw = String(pl.status || "Aktif").trim().toUpperCase();
  const kritRaw = String(pl.kriteria || "Pelanggan").trim().toUpperCase();
  if (stRaw === "NON AKTIF" || stRaw === "PUTUS") return "nonaktif";
  if (stRaw === "ISOLIR") return "isolir";
  if (kritRaw === "MEMBER VIP") return "vip";
  return pl.is_online ? "online" : "offline";
}

function escapeHtmlMap(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function applyBasemapVisibility(mode) {
  if (!topologyMapInstance) return;
  const streetVis = mode === "street" ? "visible" : "none";
  const satVis = mode === "satellite" ? "visible" : "none";

  if (topologyMapInstance.getLayer("google-street-layer")) {
    topologyMapInstance.setLayoutProperty("google-street-layer", "visibility", streetVis);
  }
  if (topologyMapInstance.getLayer("google-sat-layer")) {
    topologyMapInstance.setLayoutProperty("google-sat-layer", "visibility", satVis);
  }
}

async function loadMapping(isManualRefresh = false) {
  const btn = document.getElementById("btn-refresh-mapping");
  if (btn && isManualRefresh) {
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span><span>Memuat...</span>';
  }

  try {
    const res = await apiFetch("/api/mapping/topology");
    topologyDataCache = {
      infra: res.infra || [],
      pelanggan: res.pelanggan || [],
    };

    const syncEl = document.getElementById("map-last-sync");
    if (syncEl) {
      syncEl.textContent = new Date().toLocaleTimeString("id-ID", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
    }

    initOrRenderTopologyMap(!isManualRefresh);
    renderMappingDirectory();
    if (isManualRefresh) showToast("Peta topologi & status live PPPoE diperbarui.");
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    if (btn && isManualRefresh) {
      btn.disabled = false;
      btn.innerHTML = '<i class="bi bi-arrow-repeat"></i><span>Refresh Peta</span>';
    }
  }
}

function initOrRenderTopologyMap(shouldAutoFit = true) {
  const mapEl = document.getElementById("isp-topology-map");
  if (!mapEl || typeof maplibregl === "undefined") return;

  pendingAutoFit = shouldAutoFit;

  if (!topologyMapInstance || !mapEl.querySelector(".maplibregl-canvas")) {
    if (topologyMapInstance) {
      try {
        topologyMapInstance.remove();
      } catch (_) {}
      topologyMapInstance = null;
    }

    topologyMapInstance = new maplibregl.Map({
      container: "isp-topology-map",
      style: UNIFIED_BASEMAP_STYLE,
      center: [105.9185, -6.0715],
      zoom: 14,
    });

    topologyMapInstance.addControl(new maplibregl.NavigationControl(), "top-right");

    const renderOnReady = () => {
      if (!topologyMapInstance) return;
      topologyMapInstance.resize();
      applyBasemapVisibility(currentBasemapMode);
      drawTopologyLayersAndMarkers(pendingAutoFit);
    };

    topologyMapInstance.on("load", renderOnReady);

    requestAnimationFrame(() => {
      if (topologyMapInstance && topologyMapInstance.isStyleLoaded()) {
        renderOnReady();
      }
    });
  } else {
    topologyMapInstance.resize();
    applyBasemapVisibility(currentBasemapMode);
    drawTopologyLayersAndMarkers(shouldAutoFit);
  }
}

function setTopologyBasemap(mode) {
  if (!topologyMapInstance || currentBasemapMode === mode) return;
  currentBasemapMode = mode;
  pendingAutoFit = false;

  const btnStreet = document.getElementById("map-btn-street");
  const btnSat = document.getElementById("map-btn-sat");
  if (btnStreet) btnStreet.classList.toggle("active", mode === "street");
  if (btnSat) btnSat.classList.toggle("active", mode === "satellite");

  applyBasemapVisibility(mode);

  if (!topologyMapInstance.getLayer("cable-backbone")) {
    drawTopologyLayersAndMarkers(false);
  }
}

function toggleTopologyFilter(key, checked, chipId) {
  topologyFilters[key] = checked;
  const chip = document.getElementById(chipId);
  if (chip) chip.classList.toggle("active", checked);
  pendingAutoFit = false;
  drawTopologyLayersAndMarkers(false);
}

function resolveParentInfraNode(parentUplinkStr, infraList) {
  const raw = String(parentUplinkStr || "").trim().toLowerCase();
  if (!raw) return null;
  return (
    infraList.find((n) => {
      const nama = String(n.nama_perangkat || "").trim().toLowerCase();
      const kode = String(n.kode_infra || "").trim().toLowerCase();
      const combo = kode ? `${nama} (${kode})` : nama;
      return raw === nama || raw === kode || raw === combo || (nama && raw.includes(nama));
    }) || null
  );
}

function drawTopologyLayersAndMarkers(autoFit = true) {
  if (!topologyMapInstance) return;

  if (!topologyMapInstance.getStyle() || !topologyMapInstance.getLayer("google-street-layer")) {
    topologyMapInstance.once("load", () => drawTopologyLayersAndMarkers(autoFit));
    return;
  }

  topologyMarkers.forEach((m) => m.remove());
  topologyMarkers = [];

  const infraList = topologyDataCache.infra || [];
  const plgList = topologyDataCache.pelanggan || [];

  const counts = { online: 0, offline: 0, isolir: 0, vip: 0, nonaktif: 0 };
  plgList.forEach((pl) => {
    const st = classifyClientState(pl);
    if (counts[st] !== undefined) counts[st]++;
  });

  Object.keys(counts).forEach((k) => {
    const el = document.getElementById(`cnt-map-${k}`);
    if (el) el.textContent = counts[k];
  });

  const backboneFeatures = [];
  const distFeatures = [];
  const dropActiveFeatures = [];
  const dropOfflineFeatures = [];
  const dropIsolirFeatures = [];

  let lenBackbone = 0;
  let lenDist = 0;
  let lenDrop = 0;

  const infraById = new Map();
  infraList.forEach((inf) => infraById.set(String(inf.id), inf));

  infraList.forEach((inf) => {
    if (!inf.has_gps) return;
    const parent = resolveParentInfraNode(inf.parent_uplink, infraList);
    if (!parent || !parent.has_gps) return;

    const lat1 = Number(parent.lat);
    const lng1 = Number(parent.lng);
    const lat2 = Number(inf.lat);
    const lng2 = Number(inf.lng);

    const distM = haversineMeters(lat1, lng1, lat2, lng2);
    const geom = {
      type: "Feature",
      geometry: {
        type: "LineString",
        coordinates: [
          [lng1, lat1],
          [lng2, lat2],
        ],
      },
      properties: { from: parent.nama_perangkat, to: inf.nama_perangkat, meters: Math.round(distM) },
    };

    const j = inf.jenis_norm;
    if (j === "ODC") {
      lenBackbone += distM;
      if (topologyFilters.server && topologyFilters.odc) backboneFeatures.push(geom);
    } else if (j === "ODP") {
      const parentIsServer = parent.jenis_norm === "SERVER" || parent.jenis_norm === "OLT";
      if (parentIsServer) {
        lenBackbone += distM;
        if (topologyFilters.server && topologyFilters.odp) backboneFeatures.push(geom);
      } else {
        lenDist += distM;
        if (topologyFilters.odc && topologyFilters.odp) distFeatures.push(geom);
      }
    }
  });

  plgList.forEach((pl) => {
    if (!pl.has_gps || !pl.odp_id) return;
    const odp = infraById.get(String(pl.odp_id));
    if (!odp || !odp.has_gps) return;

    const lat1 = Number(odp.lat);
    const lng1 = Number(odp.lng);
    const lat2 = Number(pl.lat);
    const lng2 = Number(pl.lng);

    const distM = haversineMeters(lat1, lng1, lat2, lng2);
    lenDrop += distM;

    const st = classifyClientState(pl);
    if (!topologyFilters.client || !topologyFilters.dropcore || !topologyFilters[st]) return;

    const feat = {
      type: "Feature",
      geometry: {
        type: "LineString",
        coordinates: [
          [lng1, lat1],
          [lng2, lat2],
        ],
      },
      properties: { pelanggan: pl.nama_pelanggan, odp: odp.nama_perangkat, meters: Math.round(distM) },
    };

    if (st === "isolir") dropIsolirFeatures.push(feat);
    else if (st === "online" || st === "vip") dropActiveFeatures.push(feat);
    else dropOfflineFeatures.push(feat);
  });

  const elBb = document.getElementById("cable-len-backbone");
  const elDs = document.getElementById("cable-len-dist");
  const elDr = document.getElementById("cable-len-drop");
  if (elBb) elBb.textContent = formatCableDistance(lenBackbone);
  if (elDs) elDs.textContent = formatCableDistance(lenDist);
  if (elDr) elDr.textContent = formatCableDistance(lenDrop);

  upsertTopologyLineLayer("cable-backbone", backboneFeatures, "#dc2626", 3.6, [3, 2]);
  upsertTopologyLineLayer("cable-dist", distFeatures, "#0284c7", 3.0, [3, 2]);
  upsertTopologyLineLayer("cable-drop-active", dropActiveFeatures, "#16a34a", 2.2, [2, 2]);
  upsertTopologyLineLayer("cable-drop-offline", dropOfflineFeatures, "#f97316", 2.0, [2, 3]);
  upsertTopologyLineLayer("cable-drop-isolir", dropIsolirFeatures, "#dc2626", 2.2, [2, 2]);

  startMapLibreCablePulse();

  const bounds = new maplibregl.LngLatBounds();
  let pointCount = 0;

  infraList.forEach((inf) => {
    if (!inf.has_gps) return;
    const lat = Number(inf.lat);
    const lng = Number(inf.lng);
    if (isNaN(lat) || isNaN(lng)) return;

    const j = inf.jenis_norm;
    const isServer = j === "SERVER" || j === "OLT";
    if (isServer && !topologyFilters.server) return;
    if (j === "ODC" && !topologyFilters.odc) return;
    if (j === "ODP" && !topologyFilters.odp) return;

    const wrapperEl = document.createElement("div");
    wrapperEl.className = "noc-marker-anchor";

    const clsType = isServer ? "noc-pin-server" : j === "ODC" ? "noc-pin-odc" : "noc-pin-odp";
    const iconCls = isServer ? "bi-hdd-rack-fill" : j === "ODC" ? "bi-diagram-3-fill" : "bi-hdd-network-fill";

    // Warna pin ODP mengikuti tingkat pemakaian port agar kondisi jaringan
    // langsung terlihat: hijau (lapang), kuning (setengah), oranye (hampir
    // penuh), merah (penuh).
    let clsKapasitas = "";
    if (j === "ODP") {
      const terpakai = Number(inf.port_terpakai || 0);
      const kapasitas = Math.max(1, Number(inf.kapasitas_port || 8));
      const rasio = terpakai / kapasitas;
      if (rasio >= 1) clsKapasitas = "odp-penuh";
      else if (rasio >= 0.75) clsKapasitas = "odp-hampir";
      else if (rasio >= 0.4) clsKapasitas = "odp-separuh";
      else clsKapasitas = "odp-lapang";
    }

    const portInfo =
      j === "ODP"
        ? `<span class="noc-pin-badge">${Number(inf.port_terpakai || 0)}/${Number(inf.kapasitas_port || 8)}</span>`
        : "";

    wrapperEl.innerHTML = `<div class="noc-map-pin ${clsType} ${clsKapasitas}"><i class="bi ${iconCls}"></i>${portInfo}</div>`;

    const popupHtml = `
      <div class="noc-popup-box">
        <div class="noc-popup-title">${escapeHtmlMap(inf.nama_perangkat)}</div>
        <div class="noc-popup-sub">${escapeHtmlMap(j)} • ${escapeHtmlMap(inf.kode_infra || "-")}</div>
        ${inf.parent_uplink ? `<div class="noc-popup-row">Uplink: <strong>${escapeHtmlMap(inf.parent_uplink)}</strong></div>` : ""}
        ${
          j === "ODP"
            ? `<div class="noc-popup-row">Kapasitas Port: <strong>${Number(inf.port_terpakai || 0)} / ${Number(
                inf.kapasitas_port || 8
              )} Port</strong></div>`
            : ""
        }
        ${inf.lokasi ? `<div class="noc-popup-row">${escapeHtmlMap(inf.lokasi)}</div>` : ""}
        <div class="noc-popup-coord mono-num">${lat.toFixed(6)}, ${lng.toFixed(6)}</div>
      </div>`;

    const marker = new maplibregl.Marker({ element: wrapperEl, anchor: "center" })
      .setLngLat([lng, lat])
      .setPopup(new maplibregl.Popup({ offset: 18 }).setHTML(popupHtml))
      .addTo(topologyMapInstance);

    marker._nodeKey = `INFRA-${inf.id}`;
    topologyMarkers.push(marker);
    bounds.extend([lng, lat]);
    pointCount++;
  });

  plgList.forEach((pl) => {
    if (!pl.has_gps || !topologyFilters.client) return;
    const lat = Number(pl.lat);
    const lng = Number(pl.lng);
    if (isNaN(lat) || isNaN(lng)) return;

    const st = classifyClientState(pl);
    if (!topologyFilters[st]) return;

    const wrapperEl = document.createElement("div");
    wrapperEl.className = "noc-marker-anchor";
    wrapperEl.innerHTML = `<div class="noc-map-pin noc-pin-client st-${st}"><i class="bi bi-house-door-fill"></i></div>`;

    const statusLabelMap = {
      online: "ONLINE (PPPoE Aktif)",
      offline: "OFFLINE",
      isolir: "ISOLIR (H+1)",
      vip: pl.is_online ? "MEMBER VIP (Online)" : "MEMBER VIP (Offline)",
      nonaktif: "NONAKTIF",
    };

    const popupHtml = `
      <div class="noc-popup-box">
        <div class="noc-popup-title">${escapeHtmlMap(pl.nama_pelanggan)}</div>
        <div class="noc-popup-sub mono-num">${escapeHtmlMap(pl.pppoe_user || "-")} • ${escapeHtmlMap(
      pl.nama_paket || "-"
    )}</div>
        <div class="noc-popup-row">Status: <strong>${statusLabelMap[st]}</strong></div>
        <div class="noc-popup-row">ODP: <strong>${escapeHtmlMap(pl.nama_odp || "-")}</strong>${
      pl.port_odp ? ` (Port ${escapeHtmlMap(pl.port_odp)})` : ""
    }</div>
        ${pl.redaman_opm ? `<div class="noc-popup-row">OPM: <strong class="mono-num">${escapeHtmlMap(pl.redaman_opm)}</strong></div>` : ""}
        ${
          pl.live_session
            ? `<div class="noc-popup-row">IP: <strong class="mono-num">${escapeHtmlMap(
                pl.live_session.ip
              )}</strong> • Uptime: <span class="mono-num">${escapeHtmlMap(pl.live_session.uptime)}</span></div>`
            : ""
        }
        <div class="noc-popup-coord mono-num">${lat.toFixed(6)}, ${lng.toFixed(6)}</div>
      </div>`;

    const marker = new maplibregl.Marker({ element: wrapperEl, anchor: "center" })
      .setLngLat([lng, lat])
      .setPopup(new maplibregl.Popup({ offset: 16 }).setHTML(popupHtml))
      .addTo(topologyMapInstance);

    marker._nodeKey = `PLG-${pl.id}`;
    topologyMarkers.push(marker);
    bounds.extend([lng, lat]);
    pointCount++;
  });

  if (autoFit && pointCount > 0) {
    pendingAutoFit = false;
    setTimeout(() => {
      if (!topologyMapInstance) return;
      topologyMapInstance.resize();
      topologyMapInstance.fitBounds(bounds, { padding: 60, maxZoom: 17, duration: 500 });
    }, 80);
  }
}

function upsertTopologyLineLayer(id, features, color, width, dashArray) {
  const geojson = { type: "FeatureCollection", features };
  const src = topologyMapInstance.getSource(id);
  if (src) {
    src.setData(geojson);
    return;
  }

  topologyMapInstance.addSource(id, { type: "geojson", data: geojson });
  topologyMapInstance.addLayer({
    id,
    type: "line",
    source: id,
    layout: { "line-join": "round", "line-cap": "round" },
    paint: {
      "line-color": color,
      "line-width": width,
      "line-dasharray": dashArray,
      "line-opacity": 0.9,
    },
  });
}

function startMapLibreCablePulse() {
  if (cableAnimationFrame) {
    cancelAnimationFrame(cableAnimationFrame);
    cableAnimationFrame = null;
  }
}

function fitAllMappingMarkers() {
  if (!topologyMapInstance || !topologyMarkers.length) {
    return showToast("Belum ada titik koordinat GPS yang aktif di peta.", "warning");
  }
  const bounds = new maplibregl.LngLatBounds();
  topologyMarkers.forEach((m) => bounds.extend(m.getLngLat()));
  topologyMapInstance.resize();
  topologyMapInstance.fitBounds(bounds, { padding: 60, maxZoom: 17, duration: 700 });
}

function focusTopologyNode(nodeKey, lat, lng) {
  const mapEl = document.getElementById("isp-topology-map");
  if (mapEl) mapEl.scrollIntoView({ behavior: "smooth", block: "center" });
  if (!topologyMapInstance) return;

  topologyMapInstance.flyTo({ center: [lng, lat], zoom: 18, duration: 800 });
  const targetMarker = topologyMarkers.find((m) => m._nodeKey === nodeKey);
  if (targetMarker && !targetMarker.getPopup().isOpen()) {
    targetMarker.togglePopup();
  }
}

function handleMappingDirFilterChange() {
  mappingDirCurrentPage = 1;
  renderMappingDirectory();
}

function changeMappingDirPageSize(val) {
  mappingDirPageSize = parseInt(val, 10) || 25;
  mappingDirCurrentPage = 1;
  renderMappingDirectory();
}

function goToMappingDirPage(page) {
  mappingDirCurrentPage = page;
  renderMappingDirectory();
  const tbodyEl = document.getElementById("mapping-dir-tbody");
  const cardEl = tbodyEl ? tbodyEl.closest(".surface-card") : null;
  if (cardEl) cardEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function renderMappingDirPagination(totalItems, totalPages, startIdx, endIdx) {
  const infoEl = document.getElementById("mapping-dir-page-info");
  const ctrlEl = document.getElementById("mapping-dir-pagination-controls");

  if (infoEl) {
    infoEl.textContent =
      totalItems === 0
        ? "Menampilkan 0–0 dari 0 titik"
        : `Menampilkan ${startIdx + 1}–${endIdx} dari ${totalItems} titik`;
  }

  if (!ctrlEl) return;
  if (totalPages <= 1) {
    ctrlEl.innerHTML = "";
    return;
  }

  let html = `
    <button type="button" class="btn btn-page-nav" title="Halaman Sebelumnya" ${mappingDirCurrentPage <= 1 ? "disabled" : ""}
      onclick="goToMappingDirPage(${mappingDirCurrentPage - 1})">
      <i class="bi bi-chevron-left"></i>
    </button>`;

  const maxVisible = 5;
  let startPage = Math.max(1, mappingDirCurrentPage - Math.floor(maxVisible / 2));
  let endPage = Math.min(totalPages, startPage + maxVisible - 1);
  if (endPage - startPage + 1 < maxVisible) {
    startPage = Math.max(1, endPage - maxVisible + 1);
  }

  if (startPage > 1) {
    html += `<button type="button" class="btn btn-page-nav mono-num" onclick="goToMappingDirPage(1)">1</button>`;
    if (startPage > 2) html += `<span class="px-1 text-muted-custom">…</span>`;
  }

  for (let p = startPage; p <= endPage; p++) {
    html += `
      <button type="button" class="btn btn-page-nav mono-num ${p === mappingDirCurrentPage ? "active" : ""}"
        onclick="goToMappingDirPage(${p})">${p}</button>`;
  }

  if (endPage < totalPages) {
    if (endPage < totalPages - 1) html += `<span class="px-1 text-muted-custom">…</span>`;
    html += `<button type="button" class="btn btn-page-nav mono-num" onclick="goToMappingDirPage(${totalPages})">${totalPages}</button>`;
  }

  html += `
    <button type="button" class="btn btn-page-nav" title="Halaman Berikutnya" ${mappingDirCurrentPage >= totalPages ? "disabled" : ""}
      onclick="goToMappingDirPage(${mappingDirCurrentPage + 1})">
      <i class="bi bi-chevron-right"></i>
    </button>`;

  ctrlEl.innerHTML = html;
}

function renderMappingDirectory() {
  const tbody = document.getElementById("mapping-dir-tbody");
  if (!tbody) return;

  const q = (document.getElementById("search-mapping-dir")?.value || "").toLowerCase().trim();
  const filterTipe = document.getElementById("filter-mapping-tipe")?.value || "ALL";
  const filterSt = document.getElementById("filter-mapping-status")?.value || "ALL";

  const combined = [];

  (topologyDataCache.infra || []).forEach((inf) => {
    const j = inf.jenis_norm;
    const tipeNorm = j === "SERVER" || j === "OLT" ? "SERVER" : j;
    combined.push({
      nodeKey: `INFRA-${inf.id}`,
      tipe: tipeNorm,
      tipeLabel: j,
      nama: inf.nama_perangkat || "-",
      sub: inf.kode_infra || "-",
      detail: [
        inf.parent_uplink ? `Uplink: ${inf.parent_uplink}` : "",
        j === "ODP" ? `Port: ${Number(inf.port_terpakai || 0)}/${Number(inf.kapasitas_port || 8)}` : "",
        inf.lokasi || "",
      ]
        .filter(Boolean)
        .join(" • "),
      statusKey: String(inf.status || "Aktif").toUpperCase() === "AKTIF" ? "ONLINE" : "NONAKTIF",
      statusText: inf.status || "Aktif",
      has_gps: inf.has_gps,
      lat: inf.lat,
      lng: inf.lng,
    });
  });

  (topologyDataCache.pelanggan || []).forEach((pl) => {
    const st = classifyClientState(pl);
    const stMap = {
      online: { key: "ONLINE", text: "Online" },
      offline: { key: "OFFLINE", text: "Offline" },
      isolir: { key: "ISOLIR", text: "Isolir" },
      vip: { key: "VIP", text: pl.is_online ? "VIP • Online" : "VIP • Offline" },
      nonaktif: { key: "NONAKTIF", text: "Nonaktif" },
    };
    combined.push({
      nodeKey: `PLG-${pl.id}`,
      tipe: "PELANGGAN",
      tipeLabel: "PELANGGAN",
      nama: String(pl.nama_pelanggan || "-").toUpperCase(),
      sub: pl.pppoe_user || pl.kode_pelanggan || "-",
      detail: [
        pl.nama_odp ? `ODP: ${pl.nama_odp}${pl.port_odp ? ` (P.${pl.port_odp})` : ""}` : "Tanpa ODP",
        pl.nama_paket || "",
        pl.redaman_opm ? `OPM: ${pl.redaman_opm}` : "",
      ]
        .filter(Boolean)
        .join(" • "),
      statusKey: stMap[st].key,
      statusText: stMap[st].text,
      has_gps: pl.has_gps,
      lat: pl.lat,
      lng: pl.lng,
    });
  });

  const filtered = combined.filter((item) => {
    if (filterTipe !== "ALL" && item.tipe !== filterTipe) return false;
    if (filterSt === "NO_GPS" && item.has_gps) return false;
    if (filterSt !== "ALL" && filterSt !== "NO_GPS" && item.statusKey !== filterSt) return false;
    if (q) {
      const hay = `${item.nama} ${item.sub} ${item.detail} ${item.tipeLabel}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const countBadge = document.getElementById("mapping-dir-count");
  if (countBadge) countBadge.textContent = `${filtered.length} titik`;

  // Hitung batas halaman aktif
  const totalItems = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / mappingDirPageSize));
  if (mappingDirCurrentPage > totalPages) mappingDirCurrentPage = totalPages;
  if (mappingDirCurrentPage < 1) mappingDirCurrentPage = 1;

  const startIdx = (mappingDirCurrentPage - 1) * mappingDirPageSize;
  const endIdx = Math.min(startIdx + mappingDirPageSize, totalItems);
  const pageItems = filtered.slice(startIdx, endIdx);

  tbody.innerHTML =
    pageItems
      .map((item, idx) => {
        const badgeTipe =
          item.tipe === "SERVER"
            ? "badge-infra-server"
            : item.tipe === "ODC"
            ? "badge-infra-odc"
            : item.tipe === "ODP"
            ? "badge-infra-odp"
            : "bg-primary-soft text-primary";

        const statusBadge =
          item.statusKey === "ONLINE"
            ? '<span class="status-badge online"><span class="pulse-dot online"></span>' + escapeHtmlMap(item.statusText) + "</span>"
            : item.statusKey === "VIP"
            ? '<span class="badge bg-amber-soft text-amber rounded-pill">' + escapeHtmlMap(item.statusText) + "</span>"
            : item.statusKey === "ISOLIR" || item.statusKey === "OFFLINE"
            ? '<span class="status-badge offline">' + escapeHtmlMap(item.statusText) + "</span>"
            : '<span class="status-badge neutral">' + escapeHtmlMap(item.statusText) + "</span>";

        return `
      <tr>
        <td class="d-none d-lg-table-cell mono-num">${startIdx + idx + 1}</td>
        <td class="d-none d-lg-table-cell"><span class="badge ${badgeTipe}">${escapeHtmlMap(item.tipeLabel)}</span></td>
        <td class="mob-card-head">
          <div class="d-flex align-items-center justify-content-between gap-2">
            <span class="fw-700">${escapeHtmlMap(item.nama)}</span>
            <span class="d-lg-none">${statusBadge}</span>
          </div>
          <div class="mt-1 d-flex flex-wrap align-items-center gap-1">
            <span class="badge ${badgeTipe} d-lg-none">${escapeHtmlMap(item.tipeLabel)}</span>
            <small class="text-muted-custom mono-num">${escapeHtmlMap(item.sub)}</small>
          </div>
        </td>
        <td data-label="Detail Jalur & Teknis" class="mob-span-2">
          <small class="text-muted-custom">${escapeHtmlMap(item.detail || "-")}</small>
        </td>
        <td class="d-none d-lg-table-cell">${statusBadge}</td>
        <td class="mob-card-actions text-end">
          <div class="mob-btn-group d-inline-flex justify-content-end gap-1">
            ${
              item.has_gps
                ? `<button type="button" class="btn btn-act-maps btn-act-icon" title="Fokus Titik di Peta"
                    onclick="focusTopologyNode('${item.nodeKey}', ${item.lat}, ${item.lng})">
                    <i class="bi bi-crosshair"></i><span class="d-lg-none">Fokus Peta</span>
                   </button>`
                : `<span class="status-badge neutral"><i class="bi bi-geo-alt"></i> Tanpa GPS</span>`
            }
          </div>
        </td>
      </tr>`;
      })
      .join("") ||
    '<tr class="empty-row"><td colspan="6" class="text-center py-4 text-muted-custom">Tidak ada perangkat atau pelanggan yang sesuai filter.</td></tr>';

  renderMappingDirPagination(totalItems, totalPages, startIdx, endIdx);
}

window.loadMapping = loadMapping;
window.setTopologyBasemap = setTopologyBasemap;
window.toggleTopologyFilter = toggleTopologyFilter;
window.fitAllMappingMarkers = fitAllMappingMarkers;
window.focusTopologyNode = focusTopologyNode;
window.renderMappingDirectory = renderMappingDirectory;
window.handleMappingDirFilterChange = handleMappingDirFilterChange;
window.changeMappingDirPageSize = changeMappingDirPageSize;
window.goToMappingDirPage = goToMappingDirPage;