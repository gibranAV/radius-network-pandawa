const { Pool } = require('pg');
require('dotenv').config();

const pool = new Pool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT) || 5432,
  database: process.env.DB_NAME || 'pandawa_radius',
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || 'postgres',
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

pool.on('error', (err) => {
  require('./logger').error({ err: err.message }, 'Kesalahan pool PostgreSQL');
});

async function query(text, params) {
  return pool.query(text, params);
}

async function getClient() {
  return pool.connect();
}

/**
 * Menjalankan beberapa operasi database dalam satu transaksi.
 * Jika callback melempar error, seluruh perubahan dibatalkan (ROLLBACK).
 *
 * Penting: JANGAN melakukan panggilan jaringan (MikroTik, HTTP, WhatsApp)
 * di dalam callback ini, karena akan menahan koneksi & lock database
 * selama timeout jaringan. Lakukan sync eksternal SETELAH transaksi selesai.
 *
 * @param {(client: import('pg').PoolClient) => Promise<any>} callback
 */
async function withTransaction(callback) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const hasil = await callback(client);
    await client.query("COMMIT");
    return hasil;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      require('./logger').error({ err: rollbackErr.message }, 'Gagal rollback transaksi');
    }
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  pool,
  query,
  getClient,
  withTransaction,
};