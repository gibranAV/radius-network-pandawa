// File: src/config/logger.js
// Logger terstruktur berbasis pino.
// - Production : JSON baris-per-baris (cocok untuk log collector)
// - Development: JSON tetap, namun ringkas dan tanpa dependensi tambahan
//
// Catatan: sengaja tidak memakai pino-pretty agar tidak menambah paket baru.
require("dotenv").config();
const pino = require("pino");

const produksi = process.env.NODE_ENV === "production";

const logger = pino({
  level: process.env.LOG_LEVEL || (produksi ? "info" : "debug"),
  base: { app: "bnp" },
  timestamp: pino.stdTimeFunctions.isoTime,
  redact: {
    // Jangan pernah menulis kredensial ke log
    paths: [
      "password",
      "password_hash",
      "password_lama",
      "password_baru",
      "api_token",
      "api_pass",
      "pppoe_pass",
      "radius_secret",
      "token",
      "req.headers.authorization",
      "req.headers.cookie",
      "*.password",
      "*.api_token",
      "*.api_pass",
      "*.token",
    ],
    censor: "[RAHASIA]",
  },
});

module.exports = logger;