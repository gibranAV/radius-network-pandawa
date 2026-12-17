// File: src/middlewares/pesanError.js
// Helper untuk menyaring pesan error sebelum dikirim ke klien.
//
// Tujuan: mencegah kebocoran detail internal (nama kolom, nama constraint,
// struktur SQL) tanpa merusak pesan validasi yang memang ditujukan ke pengguna.

// Pola pesan internal PostgreSQL / Node yang tidak boleh sampai ke klien
const POLA_INTERNAL = [
  /column .+ does not exist/i,
  /relation .+ does not exist/i,
  /violates (foreign key|unique|not-null|check) constraint/i,
  /duplicate key value/i,
  /syntax error at or near/i,
  /invalid input syntax for type/i,
  /null value in column .+ violates/i,
  /ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN/i,
  /Cannot read prop/i,
  /is not a function/i,
  /undefined is not/i,
  /JSON at position/i,
  /too many connections/i,
  /password authentication failed/i,
  /self.signed certificate/i,
  /getaddrinfo/i,
  /socket hang up/i,
  /read ECONNRESET/i,
];

/**
 * Menghasilkan pesan aman untuk dikirim ke klien.
 * @param {unknown} err     Error yang ditangkap
 * @param {string} pesanUmum  Pesan pengganti bila error bersifat internal
 * @returns {string}
 */
function pesanAman(err, pesanUmum = "Terjadi kesalahan pada server. Silakan coba lagi.") {
  const asli = String(err?.message || err || "").trim();
  if (!asli) return pesanUmum;

  const internal = POLA_INTERNAL.some((re) => re.test(asli));
  if (internal) {
    // Catat ke log server agar tetap bisa didiagnosis administrator
    require('../config/logger').error({ pesan: asli }, 'Error internal disaring');
    return pesanUmum;
  }

  return asli;
}

module.exports = { pesanAman };