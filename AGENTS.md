# Panduan Kerja Proyek BNP (Node.js)

- Proyek utama ada di folder ini: Billing Network Pandawa (BNP), Node.js/Express 5 + PostgreSQL (`pg`).
- Sebelum melanjutkan pekerjaan, baca `docs/handoff.md` untuk konteks percakapan, hasil audit, dan prioritas perbaikan.
- Folder `../Project ISP Pandawa` adalah aplikasi GAS lama: READ-ONLY, hanya referensi perilaku. Jangan mengubah file di dalamnya.
- Bahasa percakapan: Indonesia.
- Jangan commit/push tanpa diminta.
- Jalankan aplikasi dengan `npm start` dari folder ini (butuh `.env` dan PostgreSQL).
- Perbaikan prioritas saat ini: `writeEnabled` di `src/services/mikrotik.service.js` dan login per `kode_isp` di `src/routes/auth.routes.js`.
