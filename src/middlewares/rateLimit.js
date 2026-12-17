// File: src/middlewares/rateLimit.js
// Rate limiter sederhana berbasis memori (tanpa dependensi tambahan).
// Cocok untuk aplikasi skala kecil hingga menengah dengan satu proses Node.
// Jika nanti dijalankan multi-instance, ganti penyimpanan ke Redis.

function ambilIp(req) {
  return (
    (req.headers["x-forwarded-for"] || "").split(",")[0].trim() ||
    req.socket?.remoteAddress ||
    "-"
  );
}

/**
 * Membuat middleware pembatas laju.
 * @param {object} opsi
 * @param {number} opsi.maks       Jumlah maksimum permintaan dalam jendela waktu
 * @param {number} opsi.jendelaMs  Panjang jendela waktu dalam milidetik
 * @param {string} opsi.pesan      Pesan error saat batas terlampaui
 * @param {(req)=>string} [opsi.kunci] Fungsi kunci tambahan (mis. token di URL)
 */
function buatPembatasLaju({ maks = 30, jendelaMs = 60 * 1000, pesan, kunci } = {}) {
  const catatan = new Map();

  // Pembersihan berkala agar memori tidak menumpuk
  const pembersih = setInterval(() => {
    const sekarang = Date.now();
    for (const [k, v] of catatan.entries()) {
      if (sekarang - v.mulai > jendelaMs * 2) catatan.delete(k);
    }
  }, Math.max(60 * 1000, jendelaMs));
  if (typeof pembersih.unref === "function") pembersih.unref();

  return function pembatasLaju(req, res, next) {
    const ip = ambilIp(req);
    const tambahan = typeof kunci === "function" ? kunci(req) : "";
    const key = tambahan ? `${ip}|${tambahan}` : ip;

    const sekarang = Date.now();
    const data = catatan.get(key);

    if (!data || sekarang - data.mulai > jendelaMs) {
      catatan.set(key, { mulai: sekarang, jumlah: 1 });
      return next();
    }

    data.jumlah += 1;

    if (data.jumlah > maks) {
      const sisaDetik = Math.ceil((jendelaMs - (sekarang - data.mulai)) / 1000);
      res.set("Retry-After", String(Math.max(1, sisaDetik)));
      return res.status(429).json({
        ok: false,
        error: pesan || `Terlalu banyak permintaan. Coba lagi dalam ${Math.max(1, sisaDetik)} detik.`,
      });
    }

    next();
  };
}

module.exports = { buatPembatasLaju, ambilIp };