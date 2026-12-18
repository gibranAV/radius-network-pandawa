// File: public/js/pelanggan.js

let selectedPlgIds = {};
let pppActiveLiveMap = null;
let isFetchingPppPlg = false;

// Escape HTML untuk mencegah injeksi saat menampilkan data pelanggan
function escapeHtmlPlg(v) {
  return String(v === null || v === undefined ? "" : v).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[c]));
}

async function loadPelanggan() {
  try {
    const res = await apiFetch('/api/pelanggan');
    allPelanggan = Array.isArray(res.data) ? res.data : [];
    isiDropdownOdpPelanggan();
    renderTabelPelanggan();
    muatStatusPppPelanggan(false);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function muatStatusPppPelanggan(forceRefresh = false) {
  if (!forceRefresh && pppActiveLiveMap !== null) return;
  if (isFetchingPppPlg) return;

  isFetchingPppPlg = true;
  const btnSync = document.getElementById('btn-sync-mt-plg');
  if (btnSync) {
    btnSync.disabled = true;
    btnSync.innerHTML = '<span class="spinner-border spinner-border-sm"></span><span>Cek MikroTik...</span>';
  }

  try {
    const res = await apiFetch('/api/pelanggan/ppp-active');
    if (res && res.ok) {
      pppActiveLiveMap = res.data || {};
      window.pppActiveLiveMap = pppActiveLiveMap;
      if (Array.isArray(res.errors) && res.errors.length > 0 && forceRefresh) {
        showToast('Peringatan router: ' + res.errors.join(' | '), 'warning');
      } else if (forceRefresh) {
        showToast(`Koneksi MikroTik diperbarui (${res.totalOnline || 0} sesi online).`);
      }
    }
  } catch (err) {
    if (forceRefresh) showToast('Gagal memeriksa sesi MikroTik: ' + err.message, 'error');
  } finally {
    isFetchingPppPlg = false;
    if (btnSync) {
      btnSync.disabled = false;
      btnSync.innerHTML = '<i class="bi bi-arrow-clockwise"></i><span>Cek Koneksi MikroTik</span>';
    }
    renderTabelPelanggan();
  }
}

function syncPelangganDenganMikrotik() {
  loadPelanggan();
  muatStatusPppPelanggan(true);
}

function handleFilterStatusPelangganChange() {
  const fStatus = document.getElementById('plg-filter-status')?.value || 'ALL';
  if ((fStatus === 'Offline' || fStatus === 'Online') && pppActiveLiveMap === null) {
    muatStatusPppPelanggan(true);
  }
  renderTabelPelanggan();
}

function isiDropdownOdpPelanggan() {
  const sel = document.getElementById('plg-filter-odp');
  if (!sel) return;

  const prev = sel.value || 'ALL';
  const counts = {};
  for (const p of allPelanggan) {
    const odp = String(p.nama_odp || 'Tanpa ODP').trim();
    counts[odp] = (counts[odp] || 0) + 1;
  }

  let html = `<option value="ALL">Semua ODP (${allPelanggan.length})</option>`;
  Object.keys(counts)
    .sort()
    .forEach((odpKey) => {
      html += `<option value="${odpKey}">${odpKey} (${counts[odpKey]})</option>`;
    });

  sel.innerHTML = html;
  if (sel.querySelector(`option[value="${CSS.escape(prev)}"]`)) {
    sel.value = prev;
  }
}

function renderTabelPelanggan() {
  const tb = document.getElementById('tabel-pelanggan');
  if (!tb) return;

  // 1. Hitung Statistik 4 Card KPI
  const totalPlg = allPelanggan.length;
  let jmlAktif = 0;
  let jmlIsolir = 0;
  let jmlNonAktif = 0;
  let jmlVip = 0;
  let jmlOnlineLive = 0;
  const odpSet = {};

  for (const p of allPelanggan) {
    const st = String(p.status || 'Aktif').trim();
    const stUp = st.toUpperCase();
    const krit = String(p.kriteria || 'Pelanggan').trim();

    if (krit === 'Member VIP') jmlVip++;

    if (st === 'Aktif') {
      jmlAktif++;
      const sKey = String(p.pppoe_user || '').trim().toLowerCase();
      if (pppActiveLiveMap && sKey && pppActiveLiveMap[sKey]) {
        jmlOnlineLive++;
      }
    } else if (stUp === 'ISOLIR') {
      jmlIsolir++;
    } else {
      jmlNonAktif++;
    }

    const oName = String(p.nama_odp || '').trim();
    if (oName && oName !== '-') odpSet[oName] = true;
  }

  const elTot = document.getElementById('stat-plg-total');
  const elKritSub = document.getElementById('stat-plg-kriteria-sub');
  const elAkt = document.getElementById('stat-plg-aktif');
  const elOnSub = document.getElementById('stat-plg-online-sub');
  const elIso = document.getElementById('stat-plg-isolir');
  const elIsoSub = document.getElementById('stat-plg-isolir-sub');
  const elOdp = document.getElementById('stat-plg-odp');

  if (elTot) elTot.textContent = totalPlg;
  if (elKritSub) elKritSub.textContent = `${jmlVip} VIP • ${Math.max(0, totalPlg - jmlVip)} Reguler`;
  if (elAkt) elAkt.textContent = jmlAktif;
  if (elOnSub) {
    elOnSub.textContent =
      pppActiveLiveMap === null
        ? 'Live: belum dicek'
        : `● ${jmlOnlineLive} Online • ${Math.max(0, jmlAktif - jmlOnlineLive)} Offline`;
  }
  if (elIso) elIso.textContent = `${jmlIsolir + jmlNonAktif} Klien`;
  if (elIsoSub) elIsoSub.textContent = `${jmlIsolir} Isolir • ${jmlNonAktif} Non Aktif`;
  if (elOdp) elOdp.textContent = `${Object.keys(odpSet).length} ODP`;

  // 2. Filter & Sortir Data
  const fOdp = document.getElementById('plg-filter-odp')?.value || 'ALL';
  const fStatus = document.getElementById('plg-filter-status')?.value || 'ALL';
  const sortBy = document.getElementById('plg-sort')?.value || 'TERBARU';
  const key = (document.getElementById('plg-search')?.value || '').toLowerCase().trim();

  if ((fStatus === 'Offline' || fStatus === 'Online') && pppActiveLiveMap === null) {
    tb.innerHTML = isFetchingPppPlg
      ? `<tr><td colspan="7" class="text-center py-4 text-primary fw-600"><span class="spinner-border spinner-border-sm me-2"></span>Memeriksa sesi PPPoE live dari MikroTik...</td></tr>`
      : `<tr><td colspan="7" class="text-center py-4 text-muted-custom">Status koneksi MikroTik belum termuat.<br><button type="button" class="btn btn-sm btn-mikrotik-blue mt-2 fw-600" onclick="muatStatusPppPelanggan(true)"><i class="bi bi-arrow-clockwise me-1"></i>Cek Koneksi Sekarang</button></td></tr>`;
    updateCounterPilihanPlg();
    return;
  }

  let filtered = allPelanggan.filter((p) => {
    const namaPlg = String(p.nama_pelanggan || p.nama_ktp || '').trim();
    const stNow = String(p.status || 'Aktif').trim();
    const odpNow = String(p.nama_odp || 'Tanpa ODP').trim();
    const secretKey = String(p.pppoe_user || '').trim().toLowerCase();
    const sesiLive = pppActiveLiveMap && secretKey ? pppActiveLiveMap[secretKey] : null;
    const isOnlinePpp = pppActiveLiveMap !== null && stNow === 'Aktif' && !!sesiLive;
    const isOfflinePpp = pppActiveLiveMap !== null && stNow === 'Aktif' && !sesiLive;

    const mOdp = fOdp === 'ALL' || odpNow === fOdp;
    let mSt = true;
    if (fStatus === 'Offline') mSt = isOfflinePpp;
    else if (fStatus === 'Online') mSt = isOnlinePpp;
    else if (fStatus !== 'ALL') mSt = stNow.toLowerCase() === fStatus.toLowerCase();

    const mKey =
      !key ||
      String(p.kode_pelanggan || '').toLowerCase().includes(key) ||
      namaPlg.toLowerCase().includes(key) ||
      String(p.pppoe_user || '').toLowerCase().includes(key) ||
      String(p.no_hp || '').toLowerCase().includes(key) ||
      String(p.alamat || '').toLowerCase().includes(key) ||
      String(p.desa_kelurahan || '').toLowerCase().includes(key) ||
      String(p.nama_paket || '').toLowerCase().includes(key) ||
      odpNow.toLowerCase().includes(key);

    return mOdp && mSt && mKey;
  });

  if (sortBy === 'NAMA_ASC') {
    filtered.sort((a, b) =>
      String(a.nama_pelanggan || a.nama_ktp || '').localeCompare(String(b.nama_pelanggan || b.nama_ktp || ''))
    );
  } else if (sortBy === 'SECRET_ASC') {
    filtered.sort((a, b) => String(a.pppoe_user || '').localeCompare(String(b.pppoe_user || '')));
  } else if (sortBy === 'TGL_DESC') {
    filtered.sort((a, b) => String(b.tgl_pasang || '').localeCompare(String(a.tgl_pasang || '')));
  } else if (sortBy === 'ODP_PORT') {
    filtered.sort((a, b) => {
      const cmp = String(a.nama_odp || '').localeCompare(String(b.nama_odp || ''));
      if (cmp !== 0) return cmp;
      return (parseInt(a.port_odp, 10) || 0) - (parseInt(b.port_odp, 10) || 0);
    });
  } else {
    filtered.sort((a, b) => Number(b.id || 0) - Number(a.id || 0));
  }

  const infoEl = document.getElementById('info-jumlah-pelanggan');
  if (infoEl) {
    infoEl.className = 'badge bg-primary-soft text-primary rounded-pill mono-num px-2 py-1';
    infoEl.textContent = `${filtered.length} ditampilkan`;
  }

  if (filtered.length === 0) {
    tb.innerHTML = `<tr><td colspan="7" class="text-center py-4 text-muted-custom">Tidak ada data pelanggan yang sesuai filter.</td></tr>`;
    updateCounterPilihanPlg();
    return;
  }

  // 3. Render Baris Tabel
  tb.innerHTML = filtered
    .map((p) => {
      const id = Number(p.id);
      const namaPlg = String(p.nama_pelanggan || p.nama_ktp || '-').trim();
      const kriteria = String(p.kriteria || 'Pelanggan').trim();
      const stAktual = String(p.status || 'Aktif').trim();
      const isAktif = stAktual === 'Aktif';
      const isIsolir = stAktual.toUpperCase() === 'ISOLIR';

      const secretKey = String(p.pppoe_user || '').trim().toLowerCase();
      const sesiLive = pppActiveLiveMap && secretKey ? pppActiveLiveMap[secretKey] : null;

      let liveBadgeHtml = '';
      if (pppActiveLiveMap !== null && isAktif) {
        liveBadgeHtml = sesiLive
          ? `<span class="badge bg-emerald-soft text-emerald ms-1" title="IP: ${sesiLive.address} | Uptime: ${sesiLive.uptime}">● Online</span>`
          : `<span class="badge bg-amber-soft text-amber ms-1">● Offline</span>`;
      }

      const statusBadgeClass = isAktif
        ? 'bg-emerald-soft text-emerald'
        : isIsolir
        ? 'bg-rose-soft text-rose'
        : 'bg-secondary-subtle text-secondary';

      const vipBadge = kriteria === 'Member VIP' ? `<span class="badge bg-amber-soft text-amber ms-1">VIP</span>` : '';
      const portLabel = p.port_odp ? ` <span class="mono-num fw-700">(P${p.port_odp})</span>` : '';
      const desaLabel = p.desa_kelurahan ? ` (Desa ${p.desa_kelurahan})` : '';
      const opmLabel = p.redaman_opm ? `<div class="small text-muted-custom mt-1">OPM: <strong>${p.redaman_opm}</strong></div>` : '';

      const koordinat = String(p.koordinat || '').trim();
      const mapUrl =
        koordinat && koordinat !== '-'
          ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(koordinat)}`
          : '';

      let toggleBtnHtml = '';
      if (isIsolir) {
        toggleBtnHtml = `
          <button type="button" class="btn btn-act-lock btn-act-icon" disabled title="Status ISOLIR dikelola melalui modul Billing">
            <i class="bi bi-lock-fill"></i><span class="d-lg-none">Isolir</span>
          </button>`;
      } else if (isAktif) {
        toggleBtnHtml = `
          <button type="button" class="btn btn-act-power-off btn-act-icon" title="Nonaktifkan (Disable PPPoE)" onclick="toggleStatusPppoePelanggan(${id}, 'Non Aktif')">
            <i class="bi bi-power"></i><span class="d-lg-none">Nonaktif</span>
          </button>`;
      } else {
        toggleBtnHtml = `
          <button type="button" class="btn btn-act-power-on btn-act-icon" title="Aktifkan (Enable PPPoE)" onclick="toggleStatusPppoePelanggan(${id}, 'Aktif')">
            <i class="bi bi-power"></i><span class="d-lg-none">Aktifkan</span>
          </button>`;
      }

      const checkedAttr = selectedPlgIds[id] ? 'checked' : '';
      const rowSelectedClass = selectedPlgIds[id] ? 'table-active' : '';

      return `
        <tr id="row-plg-${id}" class="${rowSelectedClass}">
          <td class="d-none d-lg-table-cell">
            <input type="checkbox" class="form-check-input chk-plg-item" value="${id}" ${checkedAttr} onchange="togglePilihSatuPlg(${id}, this.checked)">
          </td>
          <td class="mob-card-head">
            <div class="d-flex align-items-start gap-2">
              <input type="checkbox" class="form-check-input chk-plg-item d-lg-none flex-shrink-0 mt-1" value="${id}" ${checkedAttr} onchange="togglePilihSatuPlg(${id}, this.checked)">
              <div class="flex-grow-1 overflow-hidden">
                <div class="fw-700">
                  <a href="javascript:void(0)" class="text-decoration-none text-reset" title="Lihat Detail 360° Pelanggan" onclick="bukaDetailPelanggan360(${id})">${namaPlg}</a>${vipBadge}
                </div>
                <div class="small text-muted-custom">
                  <span class="mono-num fw-600">${p.kode_pelanggan || '-'}</span>
                  &bull; <i class="bi bi-phone"></i> ${p.no_hp || '-'}
                </div>
              </div>
              <span class="badge ${statusBadgeClass} d-lg-none flex-shrink-0">${stAktual}</span>
            </div>
          </td>
          <td data-label="Jalur ODP">
            <span class="badge bg-primary-soft text-primary fw-600">${p.nama_odp || 'Tanpa ODP'}${portLabel}</span>
            ${p.nama_router ? `<div class="small text-muted-custom mt-1">${p.nama_router}</div>` : ''}
          </td>
          <td data-label="Secret & Paket">
            <code class="mono-num fw-600">${p.pppoe_user || '-'}</code>
            <div class="small text-muted-custom mt-1">
              ${p.nama_paket || '-'} ${p.harga_paket ? `&bull; ${rupiah(p.harga_paket)}` : ''}
            </div>
          </td>
          <td data-label="Alamat" class="mob-span-2">
            <div class="small text-truncate" style="max-width: 220px;" title="${(p.alamat || '-') + desaLabel}">${(p.alamat || '-') + desaLabel}</div>
            ${p.deskripsi_alamat ? `<div class="small text-muted-custom text-truncate" style="max-width: 220px;" title="${p.deskripsi_alamat}">${p.deskripsi_alamat}</div>` : ''}
          </td>
          <td data-label="Status & Koneksi" class="mob-span-2">
            <span class="badge ${statusBadgeClass} d-none d-lg-inline-block">${stAktual}</span>
            ${liveBadgeHtml}
            ${opmLabel}
          </td>
          <td class="mob-card-actions text-end">
            <div class="mob-btn-group d-inline-flex justify-content-end gap-1 flex-wrap">
              <button type="button" class="btn btn-act-edit btn-act-icon" title="Detail 360° Pelanggan" onclick="bukaDetailPelanggan360(${id})">
                <i class="bi bi-eye-fill"></i><span class="d-lg-none">Detail</span>
              </button>
              <button type="button" class="btn btn-act-wa btn-act-icon" title="Kirim WhatsApp (Pilih Template)" onclick="bukaModalWaPelanggan(${id})">
                <i class="bi bi-whatsapp"></i><span class="d-lg-none">WA</span>
              </button>
              ${toggleBtnHtml}
              ${
                mapUrl
                  ? `<a href="${mapUrl}" target="_blank" rel="noopener" class="btn btn-act-maps btn-act-icon text-decoration-none" title="Buka Google Maps"><i class="bi bi-geo-alt-fill"></i><span class="d-lg-none">Maps</span></a>`
                  : ''
              }
            </div>
          </td>
        </tr>`;
    })
    .join('');

  updateCounterPilihanPlg();
}

// ================= MODAL DETAIL 360° PELANGGAN =================
function copyTeksPelanggan(teks, label = 'Teks') {
  if (!teks || teks === '-') return;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard
      .writeText(teks)
      .then(() => showToast(`${label} "${teks}" disalin ke clipboard.`))
      .catch(() => showToast(`Gagal menyalin ${label}.`, 'warning'));
  } else {
    showToast(`${label}: ${teks}`);
  }
}

async function bukaDetailPelanggan360(id) {
  const p = (allPelanggan || []).find((item) => Number(item.id) === Number(id));
  if (!p) return showToast('Data pelanggan tidak ditemukan.', 'warning');

  const namaPlg = String(p.nama_pelanggan || p.nama_ktp || '-').trim();
  const kriteria = String(p.kriteria || 'Pelanggan').trim();
  const stAktual = String(p.status || 'Aktif').trim();
  const isAktif = stAktual === 'Aktif';
  const isIsolir = stAktual.toUpperCase() === 'ISOLIR';

  const statusBadgeClass = isAktif
    ? 'bg-emerald-soft text-emerald'
    : isIsolir
    ? 'bg-rose-soft text-rose'
    : 'bg-secondary-subtle text-secondary';

  const secretKey = String(p.pppoe_user || '').trim().toLowerCase();
  const sesiLive = pppActiveLiveMap && secretKey ? pppActiveLiveMap[secretKey] : null;

  let liveKoneksiHtml = '';
  if (pppActiveLiveMap === null) {
    liveKoneksiHtml = `<span class="badge bg-secondary-subtle text-secondary">Belum dicek</span> <button type="button" class="btn btn-sm btn-link p-0 ms-1 text-decoration-none" onclick="muatStatusPppPelanggan(true).then(() => bukaDetailPelanggan360(${id}))">Cek Live</button>`;
  } else if (!isAktif) {
    liveKoneksiHtml = `<span class="badge bg-secondary-subtle text-secondary">Nonaktif (${stAktual})</span>`;
  } else if (sesiLive) {
    liveKoneksiHtml = `
      <span class="badge bg-emerald-soft text-emerald">● ONLINE</span>
      <div class="small text-muted-custom mono-num mt-1">
        IP: <strong>${sesiLive.address || '-'}</strong> &bull; Uptime: <strong>${sesiLive.uptime || '-'}</strong>
      </div>`;
  } else {
    liveKoneksiHtml = `<span class="badge bg-amber-soft text-amber">● OFFLINE (Terputus / ONT Mati)</span>`;
  }

  // Ambil metadata tambahan dari catatan JSON (jika ada)
  let meta = {};
  try {
    if (p.catatan && String(p.catatan).trim().startsWith('{')) {
      meta = JSON.parse(p.catatan);
    }
  } catch (_) {}

  const portOdp = p.port_odp || meta.port_odp || '-';
  const opmVal = p.redaman_opm || meta.opm || '-';
  const snOnt = p.sn_ont || meta.sn_ont || '-';
  const biayaPsb = meta.biaya_psb ? rupiah(meta.biaya_psb) : '-';
  const patokan = p.deskripsi_alamat || meta.patokan || '-';
  const desa = p.desa_kelurahan || meta.desa || '';
  const kecamatan = p.kecamatan || meta.kecamatan || '';
  const wilayah = [desa, kecamatan].filter(Boolean).join(', ');
  const tglPasang = p.tgl_pasang ? String(p.tgl_pasang).slice(0, 10) : '-';

  const koordinat = String(p.koordinat || '').trim();
  const hasMap = koordinat && koordinat !== '-' && koordinat.includes(',');
  const mapUrl = hasMap ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(koordinat)}` : '';

  // Cek status tagihan bulan berjalan dari allBilling (jika tersedia di memori)
  const bulanIni = new Date().toISOString().slice(0, 7);
  let tagihanBulanIni = null;
  if (typeof allBilling !== 'undefined' && Array.isArray(allBilling)) {
    tagihanBulanIni = allBilling.find(
      (b) => Number(b.pelanggan_id) === Number(id) && String(b.periode || '').startsWith(bulanIni)
    );
  }

  let billingInfoHtml = `<span class="text-muted-custom small">Buka menu Billing untuk rincian histori bayar.</span>`;
  if (tagihanBulanIni) {
    const stBayar = String(tagihanBulanIni.status_bayar || 'Belum Bayar');
    const isLunas = stBayar.toLowerCase() === 'lunas';
    const badgeBayar = isLunas ? 'bg-emerald-soft text-emerald' : 'bg-rose-soft text-rose';
    billingInfoHtml = `
      <div class="d-flex align-items-center justify-content-between flex-wrap gap-2">
        <div>
          <span class="small text-muted-custom">Tagihan (${tagihanBulanIni.periode}):</span>
          <strong class="mono-num ms-1">${rupiah(tagihanBulanIni.total_tagihan || tagihanBulanIni.nominal || p.harga_paket || 0)}</strong>
        </div>
        <span class="badge ${badgeBayar}">${stBayar.toUpperCase()}</span>
      </div>`;
  }

  const safePass = String(p.pppoe_pass || 'pandawa2026').replace(/'/g, "\\'");
  const safeUser = String(p.pppoe_user || '').replace(/'/g, "\\'");

  if (typeof setModalSize === 'function') setModalSize('lg');
  // Konten 360° sangat padat: buat fullscreen sampai ukuran tablet.
  const dlg360 = document.getElementById('universalModalDialog');
  if (dlg360) {
    dlg360.classList.remove('modal-fullscreen-sm-down');
    dlg360.classList.add('modal-fullscreen-md-down');
  }
  document.getElementById('universalModalTitle').innerHTML = `
    <div class="d-flex align-items-center gap-2 flex-wrap">
      <span>Profil Pelanggan 360°</span>
      <span class="badge ${statusBadgeClass}">${stAktual}</span>
      ${kriteria === 'Member VIP' ? '<span class="badge bg-amber-soft text-amber">Member VIP</span>' : ''}
    </div>`;

  document.getElementById('universalModalBody').innerHTML = `
    <div class="p-3 rounded-3 border bg-body-tertiary mb-3">
      <div class="d-flex flex-wrap justify-content-between align-items-start gap-2">
        <div>
          <div class="small text-muted-custom mono-num">${p.kode_pelanggan || 'ID-' + id} &bull; Terpasang: ${tglPasang}</div>
          <h5 class="fw-800 mb-1">${namaPlg}</h5>
          <div class="small">
            <i class="bi bi-whatsapp text-success me-1"></i><strong class="mono-num">${p.no_hp || '-'}</strong>
            ${wilayah ? `<span class="text-muted-custom ms-2">&bull; ${wilayah}</span>` : ''}
          </div>
        </div>
        <div class="d-flex flex-wrap align-items-center gap-2">
          <button type="button" class="btn btn-sm d-inline-flex align-items-center gap-2 px-3 py-1 fw-600 rounded-3"
            style="background-color: rgba(16, 185, 129, 0.14); color: #059669; border: 1px solid rgba(16, 185, 129, 0.35); font-size: 0.82rem; line-height: 1.4;"
            onclick="universalModal.hide(); bukaModalWaPelanggan(${id})">
            <i class="bi bi-whatsapp" style="font-size: 0.9rem;"></i>
            <span>Kirim WA</span>
          </button>
          ${
            hasMap
              ? `<a href="${mapUrl}" target="_blank" rel="noopener" class="btn btn-sm d-inline-flex align-items-center gap-2 px-3 py-1 fw-600 rounded-3 text-decoration-none"
                  style="background-color: rgba(14, 165, 233, 0.14); color: #0284c7; border: 1px solid rgba(14, 165, 233, 0.35); font-size: 0.82rem; line-height: 1.4;">
                  <i class="bi bi-geo-alt-fill" style="font-size: 0.9rem;"></i>
                  <span>Google Maps</span>
                </a>`
              : ''
          }
        </div>
      </div>
      <hr class="my-2">
      <div class="small">
        <span class="text-muted-custom">Alamat:</span> <strong>${p.alamat || '-'}</strong>
        ${patokan !== '-' ? `<div class="text-muted-custom mt-1">Patokan: ${patokan}</div>` : ''}
        ${hasMap ? `<div class="text-muted-custom mono-num mt-1">Koordinat: ${koordinat}</div>` : ''}
      </div>
    </div>

    <div class="row g-3 mb-3">
      <!-- Kolom Kiri: Akun PPPoE & Koneksi Live -->
      <div class="col-md-6">
        <div class="p-3 rounded-3 border h-100">
          <div class="small fw-800 text-uppercase text-primary mb-2">
            <i class="bi bi-router-fill me-1"></i>Akun PPPoE & Sesi Live
          </div>
          <div class="mb-2">
            <div class="small text-muted-custom">Secret PPPoE</div>
            <div class="d-flex align-items-center gap-2">
              <code class="mono-num fw-700 fs-6">${p.pppoe_user || '-'}</code>
              ${p.pppoe_user ? `<button type="button" class="btn btn-sm btn-subtle py-0 px-2" onclick="copyTeksPelanggan('${safeUser}', 'Secret PPPoE')"><i class="bi bi-clipboard"></i></button>` : ''}
            </div>
          </div>
          <div class="mb-2">
            <div class="small text-muted-custom">Password PPPoE</div>
            <div class="d-flex align-items-center gap-2">
              <code class="mono-num fw-600">${p.pppoe_pass || 'pandawa2026'}</code>
              <button type="button" class="btn btn-sm btn-subtle py-0 px-2" onclick="copyTeksPelanggan('${safePass}', 'Password PPPoE')"><i class="bi bi-clipboard"></i></button>
            </div>
          </div>
          <div class="mb-2">
            <div class="small text-muted-custom">Paket & Tarif</div>
            <div class="fw-700">${p.nama_paket || '-'} <span class="text-primary mono-num">(${rupiah(p.harga_paket || 0)}/bln)</span></div>
          </div>
          <div>
            <div class="small text-muted-custom mb-1">Status Koneksi Router (${p.nama_router || 'MikroTik'})</div>
            ${liveKoneksiHtml}
          </div>
        </div>
      </div>

      <!-- Kolom Kanan: Jalur Optik FTTH -->
      <div class="col-md-6">
        <div class="p-3 rounded-3 border h-100">
          <div class="small fw-800 text-uppercase text-emerald mb-2">
            <i class="bi bi-hdd-network-fill me-1"></i>Jalur Distribusi Optik (FTTH)
          </div>
          <div class="mb-2">
            <div class="small text-muted-custom">Titik ODP & Port</div>
            <div class="fw-700">${p.nama_odp || 'Tanpa ODP'} <span class="badge bg-primary-soft text-primary mono-num ms-1">Port ${portOdp}</span></div>
          </div>
          <div class="mb-2">
            <div class="small text-muted-custom">Redaman Optik (OPM)</div>
            <div class="fw-700 mono-num">${opmVal}</div>
          </div>
          <div class="mb-2">
            <div class="small text-muted-custom">SN / MAC Perangkat ONT</div>
            <div class="fw-600 mono-num">${snOnt}</div>
          </div>
          <div>
            <div class="small text-muted-custom">Biaya Instalasi PSB</div>
            <div class="fw-600 mono-num">${biayaPsb}</div>
          </div>
        </div>
      </div>
    </div>

    <!-- Akun Portal Pelanggan -->
    <div class="p-3 rounded-3 border mb-3" id="portal-akun-box-${id}">
      <div class="small fw-800 text-uppercase text-primary mb-2">
        <i class="bi bi-person-badge me-1"></i>Akun Portal Pelanggan
      </div>
      <div class="small text-muted-custom">Memuat status akun...</div>
    </div>

    <!-- Bagian Bawah: Ringkasan Tagihan & Pintasan -->
    <div class="p-3 rounded-3 border bg-body-tertiary">
      <div class="small fw-800 text-uppercase text-muted-custom mb-2">
        <i class="bi bi-receipt me-1"></i>Status Administrasi & Billing
      </div>
      ${billingInfoHtml}

      <div class="mt-3 pt-2 border-top">
        <div class="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-2">
          <div class="small fw-800 text-uppercase text-muted-custom">
            <i class="bi bi-clock-history me-1"></i>Riwayat Pembayaran
          </div>
          <span class="small text-muted-custom" id="riwayat-ringkasan-${id}">Memuat...</span>
        </div>
        <div id="riwayat-bayar-${id}" class="table-responsive">
          <div class="small text-muted-custom py-2">Memuat riwayat tagihan...</div>
        </div>
      </div>

      <div class="d-flex flex-wrap justify-content-end gap-2 mt-3 pt-2 border-top">
        ${
          typeof navigateTo === 'function'
            ? `<button type="button" class="btn btn-sm btn-subtle" onclick="universalModal.hide(); navigateTo('billing')"><i class="bi bi-receipt me-1"></i>Buka Modul Billing</button>
               <button type="button" class="btn btn-sm btn-subtle" onclick="universalModal.hide(); navigateTo('psb')"><i class="bi bi-pencil-square me-1"></i>Edit di PSB</button>`
            : ''
        }
        <button type="button" class="btn btn-sm btn-primary-solid" data-bs-dismiss="modal">Tutup</button>
      </div>
    </div>`;

  universalModal.show();
  muatRiwayatBayarPelanggan(id);
  muatAkunPortalPelanggan(id);
}

// Ambil & tampilkan status tagihan + jejak pembayaran di modal 360°
async function muatRiwayatBayarPelanggan(id) {
  const wadah = document.getElementById(`riwayat-bayar-${id}`);
  const ringkasEl = document.getElementById(`riwayat-ringkasan-${id}`);
  if (!wadah) return;

  try {
    const res = await apiFetch(`/api/pelanggan/${id}/riwayat-bayar`);
    const t = res.tagihan;
    const bayar = Array.isArray(res.pembayaran) ? res.pembayaran : [];
    const r = res.ringkasan || {};

    if (ringkasEl) {
      const st = String(r.status_tagihan || '-').toUpperCase();
      const warna =
        st === 'LUNAS' ? 'text-emerald' : st === 'BELUM BAYAR' ? 'text-rose' : 'text-muted-custom';
      ringkasEl.innerHTML =
        `<span class="${warna} fw-700">${escapeHtmlPlg(st)}</span>` +
        (r.total_dibayar > 0
          ? ` &bull; <span class="text-muted-custom">${rupiah(r.total_dibayar)} tercatat</span>`
          : '');
    }

    const blokTagihan = t
      ? `<div class="p-2 rounded-3 border mb-2">
           <div class="d-flex justify-content-between flex-wrap gap-2 small">
             <span class="text-muted-custom">Periode <strong class="mono-num">${escapeHtmlPlg(t.periode || '-')}</strong></span>
             <span class="text-muted-custom">Invoice <strong class="mono-num">${escapeHtmlPlg(t.no_invoice || '-')}</strong></span>
           </div>
           <div class="d-flex justify-content-between align-items-center mt-1">
             <span class="small text-muted-custom">Total Tagihan</span>
             <strong class="mono-num">${rupiah(t.total_tagihan || t.nominal || 0)}</strong>
           </div>
           ${t.terakhir_lunas ? `<div class="small text-muted-custom mt-1">Terakhir lunas: <strong class="mono-num">${escapeHtmlPlg(String(t.terakhir_lunas).slice(0, 10))}</strong></div>` : ''}
         </div>`
      : `<div class="small text-muted-custom mb-2">Belum ada baris tagihan aktif untuk pelanggan ini.</div>`;

    let blokBayar = '';
    if (bayar.length === 0) {
      blokBayar = `<div class="small text-muted-custom py-1">Belum ada pembayaran tercatat. Pembayaran akan muncul otomatis saat tagihan ditandai Lunas.</div>`;
    } else {
      const baris = bayar
        .map((b) => {
          const batal = Boolean(b.dibatalkan);
          return `
          <tr class="${batal ? "text-decoration-line-through text-muted-custom" : ""}">
            <td class="mono-num small text-nowrap">${escapeHtmlPlg(String(b.tgl_bayar || "").slice(0, 10) || "-")}</td>
            <td class="mono-num small text-nowrap">${escapeHtmlPlg(b.periode || "-")}</td>
            <td class="small text-nowrap">${escapeHtmlPlg(b.metode || "-")}</td>
            <td class="mono-num text-end text-nowrap">${rupiah(b.nominal || 0)}</td>
            <td class="small text-center text-nowrap">${
              batal
                ? '<span class="badge bg-secondary-subtle text-secondary">DIBATALKAN</span>'
                : '<span class="badge bg-emerald-soft text-emerald">SAH</span>'
            }</td>
          </tr>`;
        })
        .join('');
      blokBayar = `
        <table class="table table-sm table-modern align-middle mb-0">
          <thead>
            <tr>
              <th class="small">Tanggal</th>
              <th class="small">Periode</th>
              <th class="small">Metode</th>
              <th class="small text-end">Nominal</th>
              <th class="small text-center">Status</th>
            </tr>
          </thead>
          <tbody>${baris}</tbody>
        </table>`;

      if (r.jumlah_pembayaran >= 0) {
        blokBayar += `<div class="small text-muted-custom mt-2">Total pembayaran sah: <strong class="mono-num">${rupiah(r.total_dibayar || 0)}</strong> (${r.jumlah_pembayaran} transaksi)</div>`;
      }
    }

    wadah.innerHTML = blokTagihan + blokBayar;
  } catch (err) {
    if (wadah) {
      wadah.innerHTML = `<div class="small text-rose py-2">Gagal memuat riwayat: ${escapeHtmlPlg(err.message || 'kesalahan tidak diketahui')}</div>`;
    }
  }
}

// ================= SELEKSI & BROADCAST HANDOFF =================
function togglePilihSatuPlg(id, isChecked) {
  if (isChecked) selectedPlgIds[id] = true;
  else delete selectedPlgIds[id];

  const rowEl = document.getElementById(`row-plg-${id}`);
  if (rowEl) {
    rowEl.classList.toggle('table-active', isChecked);
    rowEl.querySelectorAll('.chk-plg-item').forEach((box) => {
      box.checked = isChecked;
    });
  }
  updateCounterPilihanPlg();
}

function pilihSemuaPelanggan(selectAll) {
  const boxes = document.querySelectorAll('.chk-plg-item');
  boxes.forEach((box) => {
    box.checked = selectAll;
    const idVal = Number(box.value);
    if (selectAll) selectedPlgIds[idVal] = true;
    else delete selectedPlgIds[idVal];

    const rowEl = document.getElementById(`row-plg-${idVal}`);
    if (rowEl) rowEl.classList.toggle('table-active', selectAll);
  });

  const master = document.getElementById('chk-all-plg');
  if (master) master.checked = selectAll;
  updateCounterPilihanPlg();
}

function updateCounterPilihanPlg() {
  const count = Object.keys(selectedPlgIds).length;
  const el = document.getElementById('count-selected-bc');
  if (el) el.textContent = count;
}

function siapkanBroadcast() {
  const ids = Object.keys(selectedPlgIds).map(Number);
  if (ids.length === 0) {
    showToast('Centang minimal 1 pelanggan yang ingin dikirimi Broadcast terlebih dahulu.', 'warning');
    return;
  }

  window.broadcastSelectedIds = { ...selectedPlgIds };
  sessionStorage.setItem('pandawa_broadcast_selected_ids', JSON.stringify(ids));

  const bcNav = document.querySelector('.nav-link-item[data-page="broadcast"]');
  if (bcNav && typeof navigateTo === 'function') {
    navigateTo('broadcast');
  } else {
    showToast(`${ids.length} pelanggan siap dikirim ke menu Broadcast.`);
  }
}

// ================= MODAL TEMPLATE WA =================
function bukaModalWaPelanggan(id) {
  const plg = allPelanggan.find((item) => Number(item.id) === Number(id));
  if (!plg) return;
  if (typeof openWaTemplateModal === 'function') {
    openWaTemplateModal(plg, 'all');
  }
}

// ================= KONTROL ENABLE / DISABLE PPPOE =================
async function toggleStatusPppoePelanggan(id, targetStatus) {
  const plg = allPelanggan.find((item) => Number(item.id) === Number(id));
  if (!plg) return;

  const namaPlg = plg.nama_pelanggan || plg.nama_ktp || '-';
  const aksiLabel = targetStatus === 'Aktif' ? 'MENGAKTIFKAN (Enable PPPoE)' : 'MENONAKTIFKAN (Disable PPPoE)';
  if (!confirm(`Yakin ingin ${aksiLabel} layanan untuk ${namaPlg} (${plg.pppoe_user})?`)) {
    return;
  }

  try {
    const res = await apiFetch(`/api/pelanggan/${id}/status`, {
      method: 'POST',
      body: JSON.stringify({ status: targetStatus }),
    });
    showToast(res.message || `Status diubah menjadi ${targetStatus}.`);
    await loadPelanggan();
    if (pppActiveLiveMap !== null) muatStatusPppPelanggan(true);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

window.loadPelanggan = loadPelanggan;
window.syncPelangganDenganMikrotik = syncPelangganDenganMikrotik;
window.handleFilterStatusPelangganChange = handleFilterStatusPelangganChange;
window.renderTabelPelanggan = renderTabelPelanggan;
window.bukaDetailPelanggan360 = bukaDetailPelanggan360;
window.muatRiwayatBayarPelanggan = muatRiwayatBayarPelanggan;
window.copyTeksPelanggan = copyTeksPelanggan;
window.togglePilihSatuPlg = togglePilihSatuPlg;
window.pilihSemuaPelanggan = pilihSemuaPelanggan;
window.siapkanBroadcast = siapkanBroadcast;
window.bukaModalWaPelanggan = bukaModalWaPelanggan;
window.toggleStatusPppoePelanggan = toggleStatusPppoePelanggan;

// ================= AKUN PORTAL PELANGGAN =================
let _kredensialPortal = {};

function pelangganById(id) {
  return (allPelanggan || []).find((x) => Number(x.id) === Number(id)) || {};
}

function headerAkunPortal() {
  return `<div class="small fw-800 text-uppercase text-primary mb-2"><i class="bi bi-person-badge me-1"></i>Akun Portal Pelanggan</div>`;
}

async function muatAkunPortalPelanggan(id) {
  const box = document.getElementById(`portal-akun-box-${id}`);
  if (!box) return;
  try {
    const res = await apiFetch(`/api/pelanggan/${id}/akun-portal`);
    renderAkunPortalBox(id, res.akun);
  } catch (err) {
    box.innerHTML = headerAkunPortal() + `<div class="small text-rose">${escapeHtmlPlg(err.message)}</div>`;
  }
}

function renderAkunPortalBox(id, akun) {
  const box = document.getElementById(`portal-akun-box-${id}`);
  if (!box) return;

  if (!akun) {
    box.innerHTML =
      headerAkunPortal() +
      `<div class="d-flex flex-wrap align-items-center justify-content-between gap-2">
        <div class="small text-muted-custom">Belum ada akun portal. Buatkan agar pelanggan bisa cek tagihan & lapor gangguan sendiri.</div>
        <button type="button" class="btn btn-sm btn-primary-solid" onclick="buatAkunPortalPelanggan(${id})">
          <i class="bi bi-plus-lg me-1"></i>Buatkan Akun
        </button>
      </div>`;
    return;
  }

  const aktif = akun.status === "Aktif";
  box.innerHTML =
    headerAkunPortal() +
    `<div class="d-flex flex-wrap align-items-center justify-content-between gap-2">
      <div class="small">
        <div>
          <span class="text-muted-custom">Username:</span> <strong class="mono-num">${escapeHtmlPlg(akun.username)}</strong>
          <span class="badge ${aktif ? "bg-emerald-soft text-emerald" : "bg-subtle text-muted-custom"} ms-1">${escapeHtmlPlg(akun.status)}</span>
          ${akun.must_change_password ? '<span class="badge bg-amber-soft text-amber ms-1">Wajib ganti password</span>' : ""}
        </div>
        <div class="text-muted-custom">Login terakhir: ${akun.last_login ? new Date(akun.last_login).toLocaleString("id-ID") : "-"}</div>
      </div>
      <div class="d-flex gap-1 flex-wrap">
        <button type="button" class="btn btn-sm btn-subtle" onclick="resetAkunPortalPelanggan(${id})">
          <i class="bi bi-key me-1"></i>Reset Password
        </button>
        ${aktif ? `<button type="button" class="btn btn-sm btn-rose-soft" onclick="nonaktifkanAkunPortalPelanggan(${id})"><i class="bi bi-slash-circle me-1"></i>Nonaktifkan</button>` : ""}
      </div>
    </div>`;
}

async function buatAkunPortalPelanggan(id) {
  try {
    const res = await apiFetch(`/api/pelanggan/${id}/akun-portal`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    tampilkanKredensialPortal(id, res.kredensial);
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function resetAkunPortalPelanggan(id) {
  if (!confirm("Buat password portal baru? Password lama langsung tidak berlaku.")) return;
  try {
    const res = await apiFetch(`/api/pelanggan/${id}/akun-portal/reset`, {
      method: "PUT",
      body: JSON.stringify({}),
    });
    tampilkanKredensialPortal(id, res.kredensial);
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function nonaktifkanAkunPortalPelanggan(id) {
  if (!confirm("Nonaktifkan akun portal pelanggan ini?")) return;
  try {
    const res = await apiFetch(`/api/pelanggan/${id}/akun-portal`, { method: "DELETE" });
    showToast(res.message || "Akun portal dinonaktifkan.");
    muatAkunPortalPelanggan(id);
  } catch (err) {
    showToast(err.message, "error");
  }
}

function tampilkanKredensialPortal(id, kredensial) {
  const box = document.getElementById(`portal-akun-box-${id}`);
  if (!box || !kredensial) return;

  const p = pelangganById(id);
  const nama = p.nama_pelanggan || p.nama_ktp || "Pelanggan";
  const noHp = p.no_hp || "";
  // Sertakan kode ISP agar branding portal benar sebelum pelanggan login.
  const kodeIsp = (typeof brandInfo === "function" ? brandInfo().kodeIsp : "") || "";
  const url = `${window.location.origin}/portal${kodeIsp ? `?isp=${encodeURIComponent(kodeIsp)}` : ""}`;
  _kredensialPortal[id] = { ...kredensial, nama, noHp, url };

  box.innerHTML =
    headerAkunPortal() +
    `<div class="alert alert-warning small py-2 mb-2">
      <i class="bi bi-exclamation-triangle me-1"></i>Catat atau kirim sekarang. <strong>Password tidak bisa ditampilkan lagi.</strong>
    </div>
    <div class="bg-body-tertiary rounded-3 p-2 mb-2 small">
      <div class="d-flex justify-content-between gap-2"><span class="text-muted-custom flex-shrink-0">Alamat</span><strong class="mono-num text-end text-break">${escapeHtmlPlg(url)}</strong></div>
      <div class="d-flex justify-content-between gap-2"><span class="text-muted-custom flex-shrink-0">Username</span><strong class="mono-num text-break">${escapeHtmlPlg(kredensial.username)}</strong></div>
      <div class="d-flex justify-content-between gap-2"><span class="text-muted-custom flex-shrink-0">Password</span><strong class="mono-num text-break">${escapeHtmlPlg(kredensial.password)}</strong></div>
    </div>
    <div class="d-flex justify-content-end gap-1 flex-wrap">
      <button type="button" class="btn btn-sm btn-subtle" onclick="salinKredensialPortal(${id})">
        <i class="bi bi-clipboard me-1"></i>Salin
      </button>
      <button type="button" class="btn btn-sm btn-excel" onclick="kirimKredensialPortalWa(${id})">
        <i class="bi bi-whatsapp me-1"></i>Kirim via WA
      </button>
      <button type="button" class="btn btn-sm btn-primary-solid" onclick="muatAkunPortalPelanggan(${id})">
        <i class="bi bi-check2 me-1"></i>Selesai
      </button>
    </div>`;
}

function teksKredensialPortal(id) {
  const k = _kredensialPortal[id];
  if (!k) return "";
  return (
    `Halo ${k.nama},\n\n` +
    `Akun portal pelanggan Anda sudah dibuat.\n\n` +
    `Alamat: ${k.url}\n` +
    `Username: ${k.username}\n` +
    `Password awal: ${k.password}\n\n` +
    `Demi keamanan, segera ganti password setelah login pertama.\n` +
    `Terima kasih.`
  );
}

function salinKredensialPortal(id) {
  const teks = teksKredensialPortal(id);
  if (teks) copyTeksPelanggan(teks, "Kredensial portal");
}

function kirimKredensialPortalWa(id) {
  const k = _kredensialPortal[id];
  if (!k) return;
  let no = String(k.noHp || "").replace(/[^0-9]/g, "");
  if (no.startsWith("0")) no = "62" + no.slice(1);
  if (!no) return showToast("Nomor HP pelanggan tidak tersedia.", "warning");
  window.open(`https://wa.me/${no}?text=${encodeURIComponent(teksKredensialPortal(id))}`, "_blank");
}

window.muatAkunPortalPelanggan = muatAkunPortalPelanggan;
window.buatAkunPortalPelanggan = buatAkunPortalPelanggan;
window.resetAkunPortalPelanggan = resetAkunPortalPelanggan;
window.nonaktifkanAkunPortalPelanggan = nonaktifkanAkunPortalPelanggan;
window.salinKredensialPortal = salinKredensialPortal;
window.kirimKredensialPortalWa = kirimKredensialPortalWa;