// File: public/js/users.js (MODUL AKSES PENGGUNA & CHECKLIST MENU)
let _usersCache = [];

const MENU_PERMISSION_LIST = [
  { key: "sec-dashboard", page: "dashboard", label: "Dashboard & NOC", group: "Ringkasan", icon: "bi-grid-1x2-fill" },
  { key: "sec-psb", page: "psb", label: "Pemasangan Baru (PSB)", group: "Operasional & Klien", icon: "bi-person-plus-fill" },
  { key: "sec-ticketing", page: "tiket", label: "Tiket PSB & Gangguan", group: "Operasional & Klien", icon: "bi-ticket-perforated-fill" },
  { key: "sec-pelanggan", page: "pelanggan", label: "Database Pelanggan", group: "Operasional & Klien", icon: "bi-people-fill" },
  { key: "sec-billing", page: "billing", label: "Billing & Isolir", group: "Operasional & Klien", icon: "bi-receipt-cutoff" },
  { key: "sec-broadcast", page: "broadcast", label: "Broadcast & WA", group: "Operasional & Klien", icon: "bi-megaphone-fill" },
  { key: "sec-paket", page: "paket", label: "Paket Layanan", group: "Operasional & Klien", icon: "bi-speedometer2" },
  { key: "sec-hotspot", page: "hotspot", label: "Hotspot & Voucher", group: "Operasional & Klien", icon: "bi-wifi" },
  { key: "sec-mikrotik", page: "routers", label: "NAS Router MikroTik", group: "Infrastruktur", icon: "bi-router-fill" },
  { key: "sec-infra", page: "infrastruktur", label: "Infrastruktur ODP", group: "Infrastruktur", icon: "bi-diagram-3-fill" },
  { key: "sec-olt", page: "olt", label: "Manajemen Multi-OLT", group: "Infrastruktur", icon: "bi-hdd-rack-fill" },
  { key: "sec-mapping", page: "mapping", label: "Mapping Topologi", group: "Infrastruktur", icon: "bi-map-fill" },
  { key: "sec-keuangan", page: "keuangan", label: "Keuangan & Cashflow", group: "Keuangan & Sistem", icon: "bi-wallet2" },
  { key: "sec-users", page: "users", label: "Akses Pengguna", group: "Keuangan & Sistem", icon: "bi-shield-check" },
  { key: "sec-settings", page: "settings", label: "Pengaturan ISP & Brand", group: "Keuangan & Sistem", icon: "bi-gear-fill" },
];

const ROLE_PERMISSIONS = {
  "Super Admin": MENU_PERMISSION_LIST.map((m) => m.key).join(","),
  "Admin Billing": "sec-dashboard,sec-pelanggan,sec-billing,sec-keuangan,sec-hotspot,sec-broadcast",
  Teknisi: "sec-dashboard,sec-infra,sec-psb,sec-pelanggan,sec-ticketing,sec-olt,sec-mapping",
  Guest: "sec-dashboard,sec-pelanggan",
};

function parsePermissionsArray(raw) {
  if (Array.isArray(raw)) return raw.map((s) => String(s).trim()).filter(Boolean);
  return String(raw || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

async function loadUsers() {
  try {
    const res = await apiFetch("/api/users");
    const list = res.data || res.users || res || [];
    _usersCache = list;
    renderUsersTable();
    ensureAuditLogPanel();
    loadAuditLogs();
  } catch (err) {
    showToast(err.message, "error");
  }
}

function renderUsersTable() {
  const tbody = document.getElementById("users-tbody");
  if (!tbody) return;

  const q = (document.getElementById("search-users")?.value || "").toLowerCase().trim();
  const filtered = (_usersCache || []).filter((u) => {
    if (!q) return true;
    const nama = String(u.nama_lengkap || u.nama || "").toLowerCase();
    const username = String(u.username || "").toLowerCase();
    const role = String(u.role || "").toLowerCase();
    return nama.includes(q) || username.includes(q) || role.includes(q);
  });

  const infoEl = document.getElementById("info-jumlah-users");
  if (infoEl) infoEl.textContent = `${filtered.length} pengguna`;

  tbody.innerHTML =
    filtered
      .map((u) => {
        const nama = u.nama_lengkap || u.nama || "-";
        const status = u.status || "Aktif";
        const badgeStatus = status === "Aktif" ? "bg-success" : "bg-secondary";
        const isPrimaryAdmin = u.kode_user === "USR-001" || u.username === "superadmin";
        const permList = parsePermissionsArray(u.permissions);
        const validMenuCount = MENU_PERMISSION_LIST.filter((m) => permList.includes(m.key)).length;

        const roleBadgeCls =
          u.role === "Super Admin"
            ? "bg-primary-soft text-primary"
            : u.role === "Admin Billing"
            ? "bg-emerald-soft text-emerald"
            : u.role === "Guest"
            ? "bg-info-subtle text-info-emphasis"
            : "bg-amber-soft text-amber";

        return `
      <tr>
        <td class="mob-card-head">
          <div class="d-flex align-items-center justify-content-between gap-2">
            <div class="d-flex align-items-center gap-2">
              <span class="fw-700">${nama}</span>
              ${isPrimaryAdmin ? '<span class="badge bg-primary-soft text-primary rounded-pill" style="font-size:0.68rem;">Utama</span>' : ""}
            </div>
            <span class="badge ${badgeStatus} rounded-pill d-lg-none">${status}</span>
          </div>
        </td>
        <td class="mono-num" data-label="Username">
          <span class="fw-600">${u.username || "-"}</span>
        </td>
        <td data-label="Role">
          <div class="d-flex flex-wrap align-items-center gap-1">
            <span class="badge ${roleBadgeCls} rounded-pill">${u.role || "-"}</span>
            <span class="badge bg-secondary-subtle text-secondary-emphasis rounded-pill" style="font-size:0.7rem;">
              ${u.role === "Super Admin" ? "Semua Menu" : `${validMenuCount} / ${MENU_PERMISSION_LIST.length} Menu`}
            </span>
          </div>
        </td>
        <td class="d-none d-lg-table-cell" data-label="Status">
          <span class="badge ${badgeStatus} rounded-pill">${status}</span>
        </td>
        <td class="mob-card-actions text-end" data-label="Aksi">
          <div class="mob-btn-group d-inline-flex justify-content-end gap-1">
            <button type="button" class="btn btn-act-edit btn-act-icon" onclick="editUser(${u.id})" title="Edit Akun & Hak Akses Menu">
              <i class="bi bi-pencil-square"></i><span class="d-lg-none">Edit</span>
            </button>
            ${
              !isPrimaryAdmin
                ? `<button type="button" class="btn btn-act-del btn-act-icon" onclick="deleteUser(${u.id}, '${String(u.username || "").replace(/'/g, "\\'")}')" title="Hapus Akun">
                    <i class="bi bi-trash3-fill"></i><span class="d-lg-none">Hapus</span>
                  </button>`
                : ""
            }
          </div>
        </td>
      </tr>`;
      })
      .join("") || '<tr class="empty-row"><td colspan="5" class="text-center py-4 text-muted-custom">Belum ada data pengguna sistem.</td></tr>';
}

function toggleAllMenuCheckboxes(checked) {
  document.querySelectorAll(".us-menu-check").forEach((cb) => {
    if (!cb.disabled) cb.checked = checked;
  });
  updateSelectedMenuCounter();
}

function applyRoleMenuPreset(roleName) {
  const preset = parsePermissionsArray(ROLE_PERMISSIONS[roleName] || ROLE_PERMISSIONS["Teknisi"]);
  const isSuper = roleName === "Super Admin";
  document.querySelectorAll(".us-menu-check").forEach((cb) => {
    cb.checked = isSuper ? true : preset.includes(cb.value);
  });
  updateSelectedMenuCounter();
}

function updateSelectedMenuCounter() {
  const total = document.querySelectorAll(".us-menu-check").length;
  const checked = document.querySelectorAll(".us-menu-check:checked").length;
  const el = document.getElementById("us-menu-counter");
  if (el) el.textContent = `${checked} dari ${total} menu dipilih`;
}

function openUserForm(userData = null) {
  const container = document.getElementById("user-form-container");
  if (!container) return;

  const isEdit = Boolean(userData);
  const namaVal = isEdit ? userData.nama_lengkap || userData.nama || "" : "";
  const userVal = isEdit ? userData.username || "" : "";
  const roleVal = isEdit ? userData.role || "Admin Billing" : "Admin Billing";
  const statusVal = isEdit ? userData.status || "Aktif" : "Aktif";
  const isPrimaryAdmin = isEdit && (userData.kode_user === "USR-001" || userVal === "superadmin");

  const activePerms = isEdit
    ? parsePermissionsArray(userData.permissions)
    : parsePermissionsArray(ROLE_PERMISSIONS[roleVal]);

  const menuCheckboxesHtml = MENU_PERMISSION_LIST.map((m) => {
    const isChecked = isPrimaryAdmin || activePerms.includes(m.key);
    return `
      <div class="col-12 col-sm-6 col-lg-4">
        <label class="d-flex align-items-center gap-2 p-3 rounded-3 border h-100 user-select-none us-menu-tile"
          style="cursor: ${isPrimaryAdmin ? "not-allowed" : "pointer"};">
          <input class="form-check-input mt-0 flex-shrink-0 us-menu-check" type="checkbox"
            value="${m.key}" ${isChecked ? "checked" : ""} ${isPrimaryAdmin ? "disabled" : ""}
            onchange="updateSelectedMenuCounter()">
          <div class="overflow-hidden">
            <div class="fw-700 small text-truncate">
              <i class="bi ${m.icon} text-primary me-1"></i>${m.label}
            </div>
            <div class="text-muted-custom" style="font-size: 0.72rem;">${m.group}</div>
          </div>
        </label>
      </div>`;
  }).join("");

  container.innerHTML = `
    <div class="inline-form-card shadow-sm">
      <div class="inline-form-header pb-3 mb-4 border-bottom">
        <div>
          <h6 class="inline-form-title mb-0">${isEdit ? `Edit Pengguna Sistem: ${userVal}` : "Tambah Pengguna Sistem Baru"}</h6>
          <small class="text-muted-custom">Kelola akun login, kata sandi, dan centang menu yang boleh diakses pengguna</small>
        </div>
        <button type="button" class="btn-close-inline" title="Tutup" aria-label="Tutup" onclick="closeInlineForm('user-form-container')"><i class="bi bi-x-lg"></i><span class="d-none d-sm-inline">Tutup</span></button>
      </div>

      <form id="form-user" class="psb-unified-form">
        <!-- BAGIAN 1: IDENTITAS PENGGUNA & KREDENSIAL LOGIN -->
        <div class="p-3 p-md-4 rounded-3 border us-panel mb-4">
          <div class="d-flex align-items-center gap-2 pb-2 mb-3 border-bottom">
            <span class="badge bg-primary-soft text-primary rounded-2 px-2 py-1"><i class="bi bi-person-badge-fill"></i></span>
            <span class="small fw-800 text-uppercase tracking-wide">1. Identitas Pengguna & Kredensial Login</span>
          </div>

          <div class="row g-3">
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Nama Lengkap <span class="text-danger">*</span></label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-person text-primary"></i></span>
                <input type="text" id="us-nama" class="form-control" value="${namaVal}" placeholder="Contoh: Ahmad Teknisi" required>
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">Username Login <span class="text-danger">*</span></label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-at text-primary"></i></span>
                <input type="text" id="us-user" class="form-control mono-num ${isPrimaryAdmin ? "bg-subtle-input" : ""}" value="${userVal}"
                  placeholder="Contoh: teknisi01" ${isPrimaryAdmin ? "readonly" : ""} required>
              </div>
            </div>
            <div class="col-md-4">
              <label class="form-label small fw-600 mb-1">${isEdit ? "Password Baru (Opsional)" : 'Password Login <span class="text-danger">*</span>'}</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-shield-lock"></i></span>
                <input type="password" id="us-pass" class="form-control" placeholder="${isEdit ? "Kosongkan jika tidak diubah" : "Masukkan password login"}" ${isEdit ? "" : "required"}>
              </div>
            </div>
          </div>
        </div>

        <!-- BAGIAN 2: ROLE, STATUS & CAKUPAN HAK AKSES MENU -->
        <div class="p-3 p-md-4 rounded-3 border us-panel mb-4">
          <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 pb-2 mb-3 border-bottom">
            <div class="d-flex align-items-center gap-2">
              <span class="badge bg-emerald-soft text-emerald rounded-2 px-2 py-1"><i class="bi bi-shield-check"></i></span>
              <span class="small fw-800 text-uppercase tracking-wide">2. Role, Status & Cakupan Hak Akses Menu</span>
            </div>
            <span class="badge bg-primary-soft text-primary rounded-pill" id="us-menu-counter"></span>
          </div>

          <div class="row g-3 mb-3">
            <div class="col-md-6">
              <label class="form-label small fw-600 mb-1">Role / Jabatan Sistem (Otomatis isi preset menu)</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-person-gear text-emerald"></i></span>
                <select id="us-role" class="form-select" ${isPrimaryAdmin ? "disabled" : ""}>
                  <option value="Admin Billing" ${roleVal === "Admin Billing" ? "selected" : ""}>Admin Billing</option>
                  <option value="Teknisi" ${roleVal === "Teknisi" ? "selected" : ""}>Teknisi</option>
                  <option value="Guest" ${roleVal === "Guest" ? "selected" : ""}>Guest (Monitoring / View)</option>
                  <option value="Super Admin" ${roleVal === "Super Admin" ? "selected" : ""}>Super Admin</option>
                </select>
              </div>
            </div>
            <div class="col-md-6">
              <label class="form-label small fw-600 mb-1">Status Akun</label>
              <div class="input-group psb-input-group">
                <span class="input-group-text"><i class="bi bi-toggle-on text-success"></i></span>
                <select id="us-status" class="form-select" ${isPrimaryAdmin ? "disabled" : ""}>
                  <option value="Aktif" ${statusVal === "Aktif" ? "selected" : ""}>Aktif (Diizinkan Login)</option>
                  <option value="Nonaktif" ${statusVal === "Nonaktif" ? "selected" : ""}>Nonaktif (Blokir Login)</option>
                </select>
              </div>
            </div>
          </div>

          <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2 pt-2 border-top">
            <label class="form-label small fw-700 mb-0">Pilih Menu yang Boleh Diakses:</label>
            ${
              !isPrimaryAdmin
                ? `<div class="d-flex gap-2">
                    <button type="button" class="btn btn-sm btn-subtle py-1 px-2" onclick="toggleAllMenuCheckboxes(true)">
                      <i class="bi bi-check2-all me-1"></i>Pilih Semua
                    </button>
                    <button type="button" class="btn btn-sm btn-subtle py-1 px-2" onclick="toggleAllMenuCheckboxes(false)">
                      <i class="bi bi-x-lg me-1"></i>Kosongkan
                    </button>
                  </div>`
                : `<span class="small text-muted-custom">Super Admin utama otomatis memiliki seluruh akses menu.</span>`
            }
          </div>

          <div class="row g-2">
            ${menuCheckboxesHtml}
          </div>
        </div>

        <div class="d-flex flex-wrap justify-content-end gap-2 pt-2 border-top">
          <button type="button" class="btn btn-subtle px-4" onclick="closeInlineForm('user-form-container')">Batal</button>
          <button type="submit" class="btn btn-primary-solid px-4">
            <i class="bi bi-floppy-fill me-1"></i>
            <span>${isEdit ? "Simpan Perubahan Akun" : "Simpan Akun Pengguna"}</span>
          </button>
        </div>
      </form>
    </div>`;

  updateSelectedMenuCounter();
  container.scrollIntoView({ behavior: "smooth", block: "nearest" });

  const roleSelect = document.getElementById("us-role");
  if (roleSelect && !isPrimaryAdmin) {
    roleSelect.addEventListener("change", () => {
      applyRoleMenuPreset(roleSelect.value);
    });
  }

  document.getElementById("form-user").onsubmit = async (e) => {
    e.preventDefault();
    const selectedRole = document.getElementById("us-role").value;
    const namaClean = document.getElementById("us-nama").value.trim();

    const checkedMenus = Array.from(document.querySelectorAll(".us-menu-check:checked")).map((cb) => cb.value);
    if (checkedMenus.length === 0) {
      return showToast("Pilih minimal 1 menu yang boleh diakses pengguna.", "warning");
    }

    const payload = {
      nama: namaClean,
      nama_lengkap: namaClean,
      username: document.getElementById("us-user").value.trim(),
      role: selectedRole,
      status: document.getElementById("us-status").value,
      permissions: isPrimaryAdmin ? ROLE_PERMISSIONS["Super Admin"] : checkedMenus.join(","),
    };

    const pass = document.getElementById("us-pass").value;
    if (pass) payload.password = pass;
    if (isEdit) payload.expected_versi = userData.versi;

    try {
      if (isEdit) {
        await apiFetch(`/api/users/${userData.id}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
        showToast("Data pengguna & hak akses menu berhasil diperbarui");
      } else {
        await apiFetch("/api/users", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        showToast("Akun pengguna berhasil dibuat");
      }
      closeInlineForm("user-form-container");
      loadUsers();
    } catch (err) {
      const konflik = /diubah|Muat ulang/i.test(err.message);
      showToast(err.message, konflik ? "warning" : "error");
      if (konflik) loadUsers();
    }
  };
}

function editUser(id) {
  const user = _usersCache.find((u) => Number(u.id) === Number(id));
  if (!user) return showToast("Data pengguna tidak ditemukan", "error");
  openUserForm(user);
}

async function deleteUser(id, username) {
  if (!confirm(`Yakin ingin menghapus akun "${username}"?`)) return;
  try {
    await apiFetch(`/api/users/${id}`, { method: "DELETE" });
    showToast(`Akun ${username} dihapus`);
    loadUsers();
  } catch (err) {
    showToast(err.message, "error");
  }
}

// =========================================================================
// AUDIT LOG (CATATAN AKTIVITAS ADMIN & TEKNISI)
// =========================================================================
let _auditLogsCache = [];

function escapeHtmlAudit(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatAuditWaktu(isoStr) {
  if (!isoStr) return "-";
  const d = new Date(isoStr);
  if (isNaN(d.getTime())) return "-";
  return d.toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function ensureAuditLogPanel() {
  if (document.getElementById("audit-log-surface-card")) return;

  const usersTbody = document.getElementById("users-tbody");
  const parentCard = usersTbody ? usersTbody.closest(".surface-card") : null;
  if (!parentCard || !parentCard.parentElement) return;

  const card = document.createElement("div");
  card.id = "audit-log-surface-card";
  card.className = "surface-card mt-4";
  card.innerHTML = `
    <div class="d-flex flex-wrap justify-content-between align-items-center gap-3 pb-3 mb-3 border-bottom">
      <div>
        <div class="d-flex align-items-center gap-2">
          <span class="badge bg-primary-soft text-primary rounded-2 px-2 py-1"><i class="bi bi-journal-text"></i></span>
          <h6 class="mb-0 fw-800">Audit Log — Catatan Aktivitas Admin & Teknisi</h6>
          <span class="badge bg-secondary-subtle text-secondary-emphasis rounded-pill mono-num" id="info-jumlah-audit">0 aktivitas</span>
        </div>
        <small class="text-muted-custom">Rekam jejak otomatis perubahan data, isolir, tagihan, voucher, dan konfigurasi sistem (retensi 90 hari)</small>
      </div>
      <div class="d-flex align-items-center gap-2">
        <button type="button" class="btn btn-sm btn-subtle" onclick="eksporAuditLogCsv()" title="Unduh catatan sesuai filter aktif">
          <i class="bi bi-filetype-csv me-1 text-success"></i>Ekspor CSV
        </button>
        <button type="button" class="btn btn-sm btn-subtle" onclick="loadAuditLogs()">
          <i class="bi bi-arrow-clockwise me-1"></i>Refresh Log
        </button>
      </div>
    </div>

    <div class="row g-2 mb-3">
      <div class="col-12 col-md-4">
        <div class="input-group input-group-sm">
          <span class="input-group-text"><i class="bi bi-search"></i></span>
          <input type="text" id="search-audit-log" class="form-control" placeholder="Cari aksi, detail, nama pelanggan, atau IP..." oninput="renderAuditLogsTable()">
        </div>
      </div>
      <div class="col-6 col-md-3">
        <select id="filter-audit-user" class="form-select form-select-sm" onchange="renderAuditLogsTable()">
          <option value="ALL">Semua Pengguna</option>
        </select>
      </div>
      <div class="col-6 col-md-3">
        <select id="filter-audit-modul" class="form-select form-select-sm" onchange="renderAuditLogsTable()">
          <option value="ALL">Semua Modul</option>
        </select>
      </div>
      <div class="col-12 col-md-2">
        <input type="date" id="filter-audit-date" class="form-control form-control-sm mono-num" onchange="renderAuditLogsTable()" title="Filter Tanggal">
      </div>
    </div>

    <div class="table-responsive">
      <table class="table table-modern align-middle mb-0">
        <thead>
          <tr>
            <th style="width: 165px;">Waktu</th>
            <th style="width: 180px;">Pengguna & Role</th>
            <th style="width: 165px;">Modul & Aksi</th>
            <th>Detail Aktivitas</th>
            <th style="width: 120px;" class="d-none d-lg-table-cell">IP Akses</th>
          </tr>
        </thead>
        <tbody id="audit-logs-tbody">
          <tr class="empty-row"><td colspan="5" class="text-center py-4 text-muted-custom">Memuat catatan aktivitas...</td></tr>
        </tbody>
      </table>
    </div>
  `;

  parentCard.parentElement.appendChild(card);
}

async function loadAuditLogs() {
  try {
    const res = await apiFetch("/api/users/audit-logs?limit=250");
    _auditLogsCache = res.data || [];
    populateAuditFilterOptions();
    renderAuditLogsTable();
  } catch (err) {
    const tbody = document.getElementById("audit-logs-tbody");
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="5" class="text-center py-3 text-danger small">${escapeHtmlAudit(err.message)}</td></tr>`;
    }
  }
}

function populateAuditFilterOptions() {
  const userSel = document.getElementById("filter-audit-user");
  const modSel = document.getElementById("filter-audit-modul");
  if (!userSel || !modSel) return;

  const prevUser = userSel.value;
  const prevMod = modSel.value;

  const uniqueUsers = Array.from(
    new Set(_auditLogsCache.map((l) => l.username).filter(Boolean))
  ).sort();
  const uniqueMods = Array.from(
    new Set(_auditLogsCache.map((l) => l.modul).filter(Boolean))
  ).sort();

  userSel.innerHTML =
    '<option value="ALL">Semua Pengguna</option>' +
    uniqueUsers.map((u) => `<option value="${escapeHtmlAudit(u)}">${escapeHtmlAudit(u)}</option>`).join("");
  if (uniqueUsers.includes(prevUser)) userSel.value = prevUser;

  modSel.innerHTML =
    '<option value="ALL">Semua Modul</option>' +
    uniqueMods.map((m) => `<option value="${escapeHtmlAudit(m)}">${escapeHtmlAudit(m)}</option>`).join("");
  if (uniqueMods.includes(prevMod)) modSel.value = prevMod;
}

function renderAuditLogsTable() {
  const tbody = document.getElementById("audit-logs-tbody");
  if (!tbody) return;

  const q = (document.getElementById("search-audit-log")?.value || "").toLowerCase().trim();
  const fUser = document.getElementById("filter-audit-user")?.value || "ALL";
  const fMod = document.getElementById("filter-audit-modul")?.value || "ALL";
  const fDate = document.getElementById("filter-audit-date")?.value || "";

  const filtered = _auditLogsCache.filter((item) => {
    if (fUser !== "ALL" && item.username !== fUser) return false;
    if (fMod !== "ALL" && item.modul !== fMod) return false;
    if (fDate) {
      const itemDate = item.created_at ? new Date(item.created_at).toISOString().slice(0, 10) : "";
      if (itemDate !== fDate) return false;
    }
    if (q) {
      const hay = `${item.username} ${item.nama_lengkap} ${item.role} ${item.modul} ${item.aksi} ${item.detail} ${item.ip_address}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const countEl = document.getElementById("info-jumlah-audit");
  if (countEl) countEl.textContent = `${filtered.length} aktivitas`;

  tbody.innerHTML =
    filtered
      .map((l) => {
        const methodUpper = String(l.method || "").toUpperCase();
        const badgeMethod =
          methodUpper === "DELETE"
            ? "bg-danger-subtle text-danger"
            : methodUpper === "PUT" || methodUpper === "PATCH"
            ? "bg-warning-subtle text-warning-emphasis"
            : "bg-success-subtle text-success";

        const roleCls =
          l.role === "Super Admin"
            ? "bg-primary-soft text-primary"
            : l.role === "Admin Billing"
            ? "bg-emerald-soft text-emerald"
            : "bg-amber-soft text-amber";

        return `
      <tr>
        <td class="mob-card-head mono-num text-muted-custom" data-label="Waktu">${formatAuditWaktu(l.created_at)}</td>
        <td data-label="Pengguna & Role">
          <div class="fw-700">${escapeHtmlAudit(l.nama_lengkap || l.username)}</div>
          <div class="d-flex align-items-center gap-1 mt-1">
            <span class="mono-num text-muted-custom">@${escapeHtmlAudit(l.username)}</span>
            <span class="badge ${roleCls} rounded-pill">${escapeHtmlAudit(l.role)}</span>
          </div>
        </td>
        <td data-label="Modul & Aksi">
          <div class="fw-700">${escapeHtmlAudit(l.modul)}</div>
          <span class="badge ${badgeMethod} rounded-pill mt-1">${escapeHtmlAudit(l.aksi)}</span>
        </td>
        <td class="mob-span-2" data-label="Detail Aktivitas">
          <div class="text-break">${escapeHtmlAudit(l.detail || "-")}</div>
        </td>
        <td class="mono-num text-muted-custom d-none d-lg-table-cell" data-label="IP Akses">${escapeHtmlAudit(l.ip_address || "-")}</td>
      </tr>`;
      })
      .join("") ||
    '<tr class="empty-row"><td colspan="5" class="text-center py-4 text-muted-custom">Belum ada catatan aktivitas yang sesuai filter.</td></tr>';
}

// Ekspor audit log sesuai filter yang sedang aktif di layar (CSV)
function eksporAuditLogCsv() {
  const q = (document.getElementById("search-audit-log")?.value || "").trim();
  const fUser = document.getElementById("filter-audit-user")?.value || "ALL";
  const fMod = document.getElementById("filter-audit-modul")?.value || "ALL";
  const fDate = document.getElementById("filter-audit-date")?.value || "";

  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (fUser !== "ALL") params.set("username", fUser);
  if (fMod !== "ALL") params.set("modul", fMod);
  if (fDate) {
    params.set("dari", fDate);
    params.set("sampai", fDate);
  }

  // Ekspor memakai cookie sesi, jadi cukup buka tautan langsung
  const url = `/api/users/audit-logs/export${params.toString() ? "?" + params.toString() : ""}`;
  const a = document.createElement("a");
  a.href = url;
  a.download = "";
  document.body.appendChild(a);
  a.click();
  a.remove();
  showToast("Ekspor CSV dimulai. Periksa folder unduhan.");
}

window.eksporAuditLogCsv = eksporAuditLogCsv;
window.loadAuditLogs = loadAuditLogs;
window.renderAuditLogsTable = renderAuditLogsTable;
window.loadUsers = loadUsers;
window.renderUsersTable = renderUsersTable;
window.openUserForm = openUserForm;
window.openUserModal = openUserForm;
window.editUser = editUser;
window.deleteUser = deleteUser;
window.toggleAllMenuCheckboxes = toggleAllMenuCheckboxes;
window.updateSelectedMenuCounter = updateSelectedMenuCounter;