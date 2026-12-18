// File: public/js/daftar-isp.js
// Pengajuan langganan ISP dari halaman publik.
(function () {
  const $ = (id) => document.getElementById(id);

  function tampilAlert(msg, type = "danger") {
    const el = $("daftar-alert");
    if (!el) return;
    el.className = `alert alert-${type} small`;
    el.textContent = msg;
  }

  async function muatBranding() {
    try {
      const r = await fetch("/api/settings/branding");
      const d = await r.json();
      if (d?.data?.nama_isp) document.title = `Daftar ISP — ${d.data.nama_isp}`;
    } catch (_) {}
  }

  document.addEventListener("DOMContentLoaded", () => {
    muatBranding();

    const form = $("daftar-isp-form");
    if (!form) return;

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = $("daftar-submit");
      if (btn) btn.disabled = true;

      try {
        const res = await fetch("/api/pendaftaran/permohonan", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            nama_isp: $("daftar-nama-isp").value.trim(),
            email: $("daftar-email").value.trim(),
            no_hp: $("daftar-hp").value.trim(),
            alamat: $("daftar-alamat").value.trim(),
            pesan: $("daftar-pesan").value.trim(),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "Gagal mengirim pengajuan.");

        form.classList.add("d-none");
        $("daftar-alert")?.classList.add("d-none");
        $("daftar-sukses")?.classList.remove("d-none");
      } catch (err) {
        tampilAlert(err.message);
      } finally {
        if (btn) btn.disabled = false;
      }
    });
  });
})();
