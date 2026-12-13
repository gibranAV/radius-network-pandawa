// File: public/js/dashboard.js (DASHBOARD & LIVE MIKROTIK TELEMETRY)

let pppoeChart = null;
let billingChart = null;

async function initDashboardPage() {
  const btnRefreshRt = document.getElementById("btn-refresh-router");
  const selRouter = document.getElementById("dash-router-select");
  if (btnRefreshRt) btnRefreshRt.onclick = () => loadLiveRouterStats();
  if (selRouter) selRouter.onchange = () => loadLiveRouterStats();
  await loadDashboard();
}

async function loadDashboard() {
  try {
    const [routersRes, pelangganRes, billingRes, cashflowRes] = await Promise.all([
      apiFetch("/api/mikrotik/routers").catch(() => ({ data: [] })),
      apiFetch("/api/pelanggan").catch(() => ({ data: [] })),
      apiFetch("/api/billing").catch(() => ({ data: [] })),
      apiFetch("/api/billing/keuangan/cashflow").catch(() => ({ data: [] })),
    ]);

    allRouters = routersRes.data || routersRes.routers || routersRes || [];
    allPelanggan = pelangganRes.data || pelangganRes.pelanggan || pelangganRes || [];
    const bills = billingRes.data || billingRes.billing || billingRes || [];
    const cash = cashflowRes.data || cashflowRes.cashflow || cashflowRes || [];

    const sel = document.getElementById("dash-router-select");
    if (!sel) return;
    const prevVal = sel.value;
    sel.innerHTML = allRouters.length ? allRouters.map((r) => `<option value="${r.id}">${r.nama_router}</option>`).join("") : '<option value="">Belum ada router</option>';
    if (prevVal && allRouters.some((r) => String(r.id) === String(prevVal))) sel.value = prevVal;

    const aktifCount = allPelanggan.filter((p) => (p.status || "Aktif") === "Aktif").length;
    document.getElementById("dash-db-aktif").textContent = aktifCount;

    const tbody = document.getElementById("dash-pelanggan-tbody");
    tbody.innerHTML =
      allPelanggan
        .slice(0, 6)
        .map(
          (p) => `
      <tr>
        <td class="mob-card-head">
          <div class="d-flex align-items-center justify-content-between gap-2">
            <span class="fw-700">${p.nama || p.nama_pelanggan || "-"}</span>
            <span class="mono-num small text-muted-custom">${p.kode_pelanggan || "-"}</span>
          </div>
        </td>
        <td class="d-none d-lg-table-cell fw-600" data-label="Nama">${p.nama || p.nama_pelanggan || "-"}</td>
        <td class="mono-num text-primary" data-label="Username PPPoE">${p.pppoe_user || "-"}</td>
        <td data-label="Paket">${p.nama_paket || "-"}</td>
        <td data-label="Status"><span class="badge ${p.status === "Isolir" ? "bg-danger" : "bg-success"} rounded-pill">${p.status || "Aktif"}</span></td>
      </tr>
    `,
        )
        .join("") || '<tr class="empty-row"><td colspan="5" class="text-center text-muted-custom py-4">Belum ada data pelanggan di database.</td></tr>';

    const lunas = bills.filter((b) => b.status_bayar === "LUNAS").reduce((s, b) => s + Number(b.total_tagihan || b.nominal || 0), 0);
    const belum = bills.filter((b) => b.status_bayar !== "LUNAS").reduce((s, b) => s + Number(b.total_tagihan || b.nominal || 0), 0);
    const masuk = cash.filter((c) => c.jenis === "MASUK").reduce((s, c) => s + Number(c.nominal || 0), 0);
    const keluar = cash.filter((c) => c.jenis === "KELUAR").reduce((s, c) => s + Number(c.nominal || 0), 0);

    document.getElementById("dash-bill-lunas").textContent = rupiah(lunas);
    document.getElementById("dash-bill-belum").textContent = rupiah(belum);
    document.getElementById("dash-saldo-kas").textContent = rupiah(masuk - keluar);

    renderBillingChart(lunas, belum, keluar);
    await loadLiveRouterStats();
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function loadLiveRouterStats() {
  const sel = document.getElementById("dash-router-select");
  const badge = document.getElementById("dash-router-badge");
  if (!sel || !badge || !sel.value) return;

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
    document.getElementById("dash-router-board").textContent = `${rt.identity || "ROS-Pandawa"} • ${board}`;
    document.getElementById("dash-router-uptime").textContent = rt.uptime || "-";

    const rawCpu = rt.cpuLoad ?? rt.cpu_load ?? rt["cpu-load"] ?? rt.cpu ?? 0;
    const cpu = parseInt(String(rawCpu).replace(/[^0-9]/g, ""), 10) || 0;
    document.getElementById("dash-cpu").textContent = `${cpu}%`;
    document.getElementById("dash-cpu-bar").style.width = `${Math.min(cpu, 100)}%`;

    const freeMb = Number(rt.freeMemoryMb ?? rt.free_memory_mb ?? rt.free_ram_mb ?? 0);
    const totalMb = Number(rt.totalMemoryMb ?? rt.total_memory_mb ?? 1024) || 1024;
    const usedPct = totalMb > 0 ? Math.round(((totalMb - freeMb) / totalMb) * 100) : 0;

    document.getElementById("dash-ram").textContent = `${freeMb} MB`;
    document.getElementById("dash-ram-bar").style.width = `${Math.min(Math.max(usedPct, 5), 100)}%`;

    const ppp = d.pppoe || d;
    const totalSec = Number(ppp.pppoeTotal ?? ppp.total_secret ?? ppp.total ?? 0);
    const online = Number(ppp.pppoeOnline ?? ppp.pppoe_online ?? ppp.online ?? 0);
    const isolir = Number(ppp.pppoeIsolir ?? ppp.terisolir ?? ppp.isolir ?? 0);
    const offline = Number(ppp.pppoeOffline ?? ppp.pppoe_offline ?? ppp.offline ?? Math.max(totalSec - online, 0));

    document.getElementById("dash-total-secret").textContent = totalSec;
    document.getElementById("dash-pppoe-online").textContent = online;
    document.getElementById("dash-pppoe-offline").textContent = offline;
    document.getElementById("dash-pppoe-isolir").textContent = isolir;
    document.getElementById("dash-last-sync").textContent = `Diperbarui pukul ${new Date().toLocaleTimeString("id-ID")}`;

    renderPppoeChart(online, offline, isolir);
  } catch (err) {
    badge.className = "status-badge offline flex-shrink-0";
    badge.innerHTML = '<span class="pulse-dot"></span> OFFLINE';
    showToast("Gagal mengambil status router: " + err.message, "error");
  }
}

function renderPppoeChart(online, offline, isolir) {
  const ctx = document.getElementById("chart-pppoe");
  if (!ctx) return;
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
        legend: { position: "bottom", labels: { usePointStyle: true, padding: 14, font: { family: "Manrope", size: 12, weight: "600" } } },
      },
    },
  });
}

function renderBillingChart(lunas, belum, keluar) {
  const ctx = document.getElementById("chart-billing");
  if (!ctx) return;
  if (billingChart) billingChart.destroy();
  billingChart = new Chart(ctx, {
    type: "bar",
    data: {
      labels: ["Lunas", "Belum Bayar", "Pengeluaran"],
      datasets: [
        {
          label: "Nominal (Rp)",
          data: [lunas, belum, keluar],
          backgroundColor: ["#10b981", "#f43f5e", "#f59e0b"],
          borderRadius: 8,
          barThickness: 26,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        y: { beginAtZero: true, grid: { color: "rgba(148,163,184,0.12)" }, ticks: { font: { family: "JetBrains Mono", size: 10 } } },
        x: { grid: { display: false }, ticks: { font: { family: "Manrope", size: 11, weight: "600" } } },
      },
    },
  });
}

window.loadDashboard = loadDashboard;
window.loadLiveRouterStats = loadLiveRouterStats;