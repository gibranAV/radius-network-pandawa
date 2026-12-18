// File: public/js/dashboard.js (DASHBOARD & LIVE MIKROTIK TELEMETRY)

let pppoeChart = null;
let revenueChart = null;
let growthChart = null;

function escDash(v) {
  return String(v === null || v === undefined ? "" : v).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[c]));
}

const NAMA_BULAN_PENDEK = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

function labelBulan(ym) {
  const [y, m] = String(ym || "").split("-");
  const idx = Number(m) - 1;
  return NAMA_BULAN_PENDEK[idx] || m || "-";
}

async function initDashboardPage() {
  const btnRefreshRt = document.getElementById("btn-refresh-router");
  const selRouter = document.getElementById("dash-router-select");
  if (btnRefreshRt) btnRefreshRt.onclick = () => loadLiveRouterStats();
  if (selRouter) selRouter.onchange = () => loadLiveRouterStats();
  await loadDashboard();
}

async function loadDashboard() {
  try {
    const [routersRes, pelangganRes, billingRes, cashflowRes, ringkasRes, notifRes, tiketRes] = await Promise.all([
      apiFetch("/api/mikrotik/routers").catch(() => ({ data: [] })),
      apiFetch("/api/pelanggan").catch(() => ({ data: [] })),
      apiFetch("/api/billing").catch(() => ({ data: [] })),
      apiFetch("/api/billing/keuangan/cashflow").catch(() => ({ data: [] })),
      apiFetch("/api/dashboard/ringkasan").catch(() => ({ ok: false })),
      apiFetch("/api/notifikasi/ringkasan", { silent401: true }).catch(() => ({ data: [] })),
      apiFetch("/api/tiket/gangguan").catch(() => ({ data: [] })),
    ]);

    allRouters = routersRes.data || routersRes.routers || routersRes || [];
    allPelanggan = pelangganRes.data || pelangganRes.pelanggan || pelangganRes || [];
    const bills = billingRes.data || billingRes.billing || billingRes || [];
    const cash = cashflowRes.data || cashflowRes.cashflow || cashflowRes || [];

    const sel = document.getElementById("dash-router-select");
    if (sel) {
      const prevVal = sel.value;
      sel.innerHTML = allRouters.length
        ? allRouters.map((r) => `<option value="${r.id}">${escDash(r.nama_router)}</option>`).join("")
        : '<option value="">Belum ada router</option>';
      if (prevVal && allRouters.some((r) => String(r.id) === String(prevVal))) sel.value = prevVal;
    }

    const aktifCount = allPelanggan.filter((p) => (p.status || "Aktif") === "Aktif").length;
    const elAktif = document.getElementById("dash-db-aktif");
    if (elAktif) elAktif.textContent = aktifCount;

    renderTabelPelangganDashboard();
    renderPerluPerhatian(notifRes.data || []);
    renderRingkasanBisnis(ringkasRes);
    renderTiketTerbaru(tiketRes.data || []);

    const lunas = bills
      .filter((b) => String(b.status_bayar || "").toUpperCase() === "LUNAS")
      .reduce((s, b) => s + Number(b.total_tagihan || b.nominal || 0), 0);
    const belum = bills
      .filter((b) => String(b.status_bayar || "").toUpperCase() !== "LUNAS")
      .reduce((s, b) => s + Number(b.total_tagihan || b.nominal || 0), 0);
    const masuk = cash.filter((c) => String(c.jenis || "").toUpperCase() === "MASUK").reduce((s, c) => s + Number(c.nominal || 0), 0);
    const keluar = cash.filter((c) => String(c.jenis || "").toUpperCase() === "KELUAR").reduce((s, c) => s + Number(c.nominal || 0), 0);

    const elLunas = document.getElementById("dash-bill-lunas");
    const elBelum = document.getElementById("dash-bill-belum");
    const elKas = document.getElementById("dash-saldo-kas");
    if (elLunas) elLunas.textContent = rupiah(lunas);
    if (elBelum) elBelum.textContent = rupiah(belum);
    if (elKas) elKas.textContent = rupiah(masuk - keluar);

    if (ringkasRes && ringkasRes.ok) {
      renderRevenueChart(ringkasRes.tren_pendapatan || []);
      renderGrowthChart(ringkasRes.pertumbuhan_pelanggan || []);
    }

    await loadLiveRouterStats();
  } catch (err) {
    showToast(err.message, "error");
  }
}

function renderTabelPelangganDashboard() {
  const tbody = document.getElementById("dash-pelanggan-tbody");
  if (!tbody) return;
  const daftar = allPelanggan.slice(0, 6);
  tbody.innerHTML =
    daftar
      .map((p) => {
        const nama = p.nama || p.nama_pelanggan || "-";
        const st = String(p.status || "Aktif");
        const cls = st.toLowerCase() === "isolir" ? "bg-rose-soft text-rose" : "bg-emerald-soft text-emerald";
        return `
      <tr>
        <td class="mob-card-head">
          <div class="fw-700">${escDash(nama)}</div>
          <div class="mono-num small text-muted-custom">${escDash(p.kode_pelanggan || "-")}</div>
        </td>
        <td class="mono-num text-primary" data-label="Username PPPoE">${escDash(p.pppoe_user || "-")}</td>
        <td data-label="Paket">${escDash(p.nama_paket || "-")}</td>
        <td data-label="Status"><span class="badge ${cls} rounded-pill">${escDash(st)}</span></td>
      </tr>`;
      })
      .join("") ||
    '<tr class="empty-row"><td colspan="4" class="text-center text-muted-custom py-4">Belum ada data pelanggan di database.</td></tr>';
}

function renderPerluPerhatian(notif) {
  const wadah = document.getElementById("dash-perhatian-list");
  const countEl = document.getElementById("dash-perhatian-count");
  if (!wadah) return;

  if (!notif || notif.length === 0) {
    wadah.innerHTML = `<div class="small text-emerald py-2">
      <i class="bi bi-check2-circle me-1"></i>Semua kondisi normal. Tidak ada yang perlu ditindaklanjuti.
    </div>`;
    if (countEl) countEl.textContent = "0 item";
    return;
  }

  if (countEl) countEl.textContent = `${notif.length} item`;

  const warna = { tinggi: "border-danger-subtle", sedang: "border-warning-subtle", info: "border-secondary-subtle" };
  const ikonWarna = { tinggi: "text-danger", sedang: "text-warning", info: "text-primary" };

  wadah.innerHTML = notif
    .map(
      (n) => `
      <button type="button" class="d-flex align-items-start gap-2 text-start p-2 rounded-3 border ${warna[n.tingkat] || ""} bg-transparent w-100"
        onclick="navigateTo('${escDash(n.tautan || "")}')">
        <i class="bi ${escDash(n.ikon || "bi-info-circle")} ${ikonWarna[n.tingkat] || "text-primary"} mt-1"></i>
        <div class="overflow-hidden">
          <div class="fw-700 small">${escDash(n.judul)}</div>
          <div class="small text-muted-custom">${escDash(n.detail)}</div>
        </div>
      </button>`
    )
    .join("");
}

function renderRingkasanBisnis(ringkasRes) {
  const r = (ringkasRes && ringkasRes.ringkasan) || {};
  const set = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };

  set("dash-arpu", rupiah(r.arpu || 0));
  set("dash-collection-rate", `${r.collection_rate ?? 0}%`);
  const bar = document.getElementById("dash-collection-bar");
  if (bar) bar.style.width = `${Math.min(100, Number(r.collection_rate || 0))}%`;
  set("dash-collection-detail", `${r.jumlah_lunas ?? 0} dari ${r.jumlah_tagihan ?? 0} tagihan lunas`);
  set("dash-pelanggan-aktif-kpi", String(r.pelanggan_aktif ?? 0));
  set("dash-pelanggan-total-kpi", `dari ${r.pelanggan_total ?? 0} terdaftar`);

  const masalah = Number(r.odp_penuh || 0) + Number(r.odp_hampir || 0);
  set("dash-odp-masalah", String(masalah));
  set("dash-odp-detail", `${r.odp_penuh ?? 0} penuh • ${r.odp_hampir ?? 0} hampir penuh dari ${r.odp_total ?? 0} ODP`);
}

function renderTiketTerbaru(tiket) {
  const wadah = document.getElementById("dash-tiket-list");
  if (!wadah) return;
  const daftar = (tiket || []).slice(0, 5);

  if (daftar.length === 0) {
    wadah.innerHTML = `<div class="small text-muted-custom py-2">Belum ada tiket gangguan.</div>`;
    return;
  }

  wadah.innerHTML = daftar
    .map((t) => {
      const st = String(t.status || "Open");
      const warna =
        st === "Open" ? "bg-rose-soft text-rose" : st === "Diproses" ? "bg-amber-soft text-amber" : "bg-emerald-soft text-emerald";
      const prio = String(t.prioritas || "Normal");
      const prioTinggi = ["Tinggi", "Urgent", "Darurat"].includes(prio);
      return `
      <button type="button" class="d-flex align-items-start justify-content-between gap-2 text-start p-2 rounded-3 border bg-transparent w-100"
        onclick="navigateTo('tiket')">
        <div class="overflow-hidden">
          <div class="fw-700 small text-truncate">${escDash(t.nama_pelanggan || "-")}</div>
          <div class="small text-muted-custom text-truncate">${escDash(t.kategori || t.keluhan || "-")}</div>
        </div>
        <div class="d-flex flex-column align-items-end gap-1 flex-shrink-0">
          <span class="badge ${warna} rounded-pill">${escDash(st)}</span>
          ${prioTinggi ? `<span class="badge bg-danger-subtle text-danger">${escDash(prio)}</span>` : ""}
        </div>
      </button>`;
    })
    .join("");
}

async function loadLiveRouterStats() {
  const sel = document.getElementById("dash-router-select");
  const badge = document.getElementById("dash-router-badge");
  if (!sel || !badge) return;
  if (!sel.value) {
    badge.className = "status-badge neutral flex-shrink-0";
    badge.innerHTML = '<span class="pulse-dot"></span> BELUM ADA ROUTER';
    return;
  }

  badge.className = "status-badge neutral flex-shrink-0";
  badge.innerHTML = '<span class="pulse-dot"></span> MEMUAT...';

  try {
    const res = await apiFetch(`/api/mikrotik/dashboard?router_id=${sel.value}`);
    const d = res.data || res.stats || res;
    const rt = d.router || d;

    if (rt.status === "offline") {
      throw new Error(rt.error || "Router tidak merespons");
    }

    badge.className = "status-badge online flex-shrink-0";
    badge.innerHTML = '<span class="pulse-dot online"></span> ONLINE';

    const board = rt.board || rt.board_name || rt["board-name"] || "RB1100AHx4";
    const elBoard = document.getElementById("dash-router-board");
    if (elBoard) elBoard.textContent = `${rt.identity || "ROS-Pandawa"} • ${board}`;
    const elUp = document.getElementById("dash-router-uptime");
    if (elUp) elUp.textContent = rt.uptime || "-";

    const rawCpu = rt.cpuLoad ?? rt.cpu_load ?? rt["cpu-load"] ?? rt.cpu ?? 0;
    const cpu = parseInt(String(rawCpu).replace(/[^0-9]/g, ""), 10) || 0;
    const elCpu = document.getElementById("dash-cpu");
    if (elCpu) elCpu.textContent = `${cpu}%`;
    const barCpu = document.getElementById("dash-cpu-bar");
    if (barCpu) barCpu.style.width = `${Math.min(cpu, 100)}%`;

    const freeMb = Number(rt.freeMemoryMb ?? rt.free_memory_mb ?? rt.free_ram_mb ?? 0);
    const totalMb = Number(rt.totalMemoryMb ?? rt.total_memory_mb ?? 1024) || 1024;
    const usedPct = totalMb > 0 ? Math.round(((totalMb - freeMb) / totalMb) * 100) : 0;

    const elRam = document.getElementById("dash-ram");
    if (elRam) elRam.textContent = `${freeMb} MB`;
    const barRam = document.getElementById("dash-ram-bar");
    if (barRam) barRam.style.width = `${Math.min(Math.max(usedPct, 5), 100)}%`;

    const ppp = d.pppoe || d;
    const totalSec = Number(ppp.pppoeTotal ?? ppp.total_secret ?? ppp.total ?? 0);
    const online = Number(ppp.pppoeOnline ?? ppp.pppoe_online ?? ppp.online ?? 0);
    const isolir = Number(ppp.pppoeIsolir ?? ppp.terisolir ?? ppp.isolir ?? 0);
    const offline = Number(ppp.pppoeOffline ?? ppp.pppoe_offline ?? ppp.offline ?? Math.max(totalSec - online, 0));

    const set = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };
    set("dash-total-secret", totalSec);
    set("dash-pppoe-online", online);
    set("dash-pppoe-offline", offline);
    set("dash-pppoe-isolir", isolir);
    set("dash-last-sync", `Diperbarui pukul ${new Date().toLocaleTimeString("id-ID")}`);

    renderPppoeChart(online, offline, isolir);
  } catch (err) {
    badge.className = "status-badge offline flex-shrink-0";
    badge.innerHTML = '<span class="pulse-dot"></span> OFFLINE';
    showToast("Gagal mengambil status router: " + err.message, "error");
  }
}

function renderPppoeChart(online, offline, isolir) {
  const ctx = document.getElementById("chart-pppoe");
  if (!ctx || typeof Chart === "undefined") return;
  if (pppoeChart) pppoeChart.destroy();
  pppoeChart = new Chart(ctx, {
    type: "doughnut",
    data: {
      labels: ["PPPoE Online", "PPPoE Offline", "Terisolir"],
      datasets: [
        {
          data: [online || 0, offline || 0, isolir || 0],
          backgroundColor: ["#10b981", "#64748b", "#f43f5e"],
          borderWidth: 0,
          hoverOffset: 6,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: "68%",
      plugins: {
        legend: {
          position: "bottom",
          labels: { usePointStyle: true, padding: 14, font: { family: "IBM Plex Sans", size: 12, weight: "600" } },
        },
      },
    },
  });
}

function renderRevenueChart(data) {
  const ctx = document.getElementById("chart-revenue");
  if (!ctx || typeof Chart === "undefined") return;
  if (revenueChart) revenueChart.destroy();

  const labels = (data || []).map((x) => labelBulan(x.bulan));
  const nilai = (data || []).map((x) => Number(x.total || 0));

  revenueChart = new Chart(ctx, {
    type: "line",
    data: {
      labels,
      datasets: [
        {
          label: "Pendapatan (Rp)",
          data: nilai,
          borderColor: "#10b981",
          backgroundColor: "rgba(16, 185, 129, 0.14)",
          fill: true,
          tension: 0.35,
          borderWidth: 2.5,
          pointRadius: 4,
          pointBackgroundColor: "#10b981",
          pointBorderColor: "#fff",
          pointBorderWidth: 2,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (c) => rupiah(c.parsed.y || 0),
          },
        },
      },
      scales: {
        y: {
          beginAtZero: true,
          grid: { color: "rgba(148,163,184,0.12)" },
          ticks: {
            font: { family: "JetBrains Mono", size: 10 },
            callback: (v) => (Number(v) >= 1000000 ? `${Number(v) / 1000000}jt` : Number(v) >= 1000 ? `${Number(v) / 1000}rb` : v),
          },
        },
        x: {
          grid: { display: false },
          ticks: { font: { family: "IBM Plex Sans", size: 11, weight: "600" } },
        },
      },
    },
  });
}

function renderGrowthChart(data) {
  const ctx = document.getElementById("chart-growth");
  if (!ctx || typeof Chart === "undefined") return;
  if (growthChart) growthChart.destroy();

  const labels = (data || []).map((x) => labelBulan(x.bulan));
  const nilai = (data || []).map((x) => Number(x.jumlah || 0));

  growthChart = new Chart(ctx, {
    type: "bar",
    data: {
      labels,
      datasets: [
        {
          label: "Pelanggan Baru",
          data: nilai,
          backgroundColor: "rgba(99, 102, 241, 0.75)",
          borderRadius: 6,
          barThickness: 18,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        y: {
          beginAtZero: true,
          ticks: { precision: 0, font: { family: "JetBrains Mono", size: 10 } },
          grid: { color: "rgba(148,163,184,0.12)" },
        },
        x: { grid: { display: false }, ticks: { font: { family: "IBM Plex Sans", size: 10, weight: "600" } } },
      },
    },
  });
}

window.loadDashboard = loadDashboard;
window.loadLiveRouterStats = loadLiveRouterStats;
window.renderRevenueChart = renderRevenueChart;
window.renderGrowthChart = renderGrowthChart;