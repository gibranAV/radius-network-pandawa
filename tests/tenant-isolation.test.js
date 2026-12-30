// File: tests/tenant-isolation.test.js
// Tes integrasi isolasi tenant (IDOR) untuk aplikasi BNP.
// Berjalan dengan `npm test`. Bila PostgreSQL tidak tersedia, tes otomatis di-skip.
const test = require("node:test");
const assert = require("node:assert/strict");
const bcrypt = require("bcrypt");

require("dotenv").config();
const db = require("../src/config/db");
const { app } = require("../src/app");

async function login(base, { kode_isp, username, password }) {
  const payload = { username, password };
  if (kode_isp) payload.kode_isp = kode_isp;
  const res = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  const cookies = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  const cookie = cookies.map((c) => c.split(";")[0]).join("; ");
  return { status: res.status, data, cookie };
}

async function apiJson(base, path, cookie, options = {}) {
  const res = await fetch(`${base}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(cookie ? { Cookie: cookie } : {}),
      ...(options.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

test("isolasi tenant antar ISP (login, data, foto PSB)", async (t) => {
  try {
    await db.query("SELECT 1");
  } catch (err) {
    t.skip(`PostgreSQL tidak tersedia: ${err.message}`);
    return;
  }

  await require("../src/services/paket.service").ensurePaketSchema().catch(() => {});
  await require("../src/services/tenant.service").ensureTenantSchema().catch(() => {});

  const suffix = Date.now().toString(36).toUpperCase().slice(-6);
  const kodeA = `TSTA${suffix}`;
  const kodeB = `TSTB${suffix}`;
  const usernameSama = `adminiso${suffix}`.toLowerCase();
  const password = "rahasia12345";
  const hash = await bcrypt.hash(password, 10);

  let tenantA = null;
  let tenantB = null;
  let server = null;

  try {
    tenantA = (
      await db.query(
        "INSERT INTO tenants (kode_isp, nama_isp, is_active) VALUES ($1, $2, TRUE) RETURNING id",
        [kodeA, `Test ISP A ${suffix}`]
      )
    ).rows[0].id;
    tenantB = (
      await db.query(
        "INSERT INTO tenants (kode_isp, nama_isp, is_active) VALUES ($1, $2, TRUE) RETURNING id",
        [kodeB, `Test ISP B ${suffix}`]
      )
    ).rows[0].id;

    const permission = "sec-pelanggan,sec-paket,sec-psb";
    await db.query(
      `INSERT INTO users (tenant_id, kode_user, username, password_hash, nama_lengkap, role, permissions, status)
       VALUES ($1, 'USR-T1', $2, $3, 'Admin A', 'Super Admin', $4, 'Aktif')`,
      [tenantA, usernameSama, hash, permission]
    );
    await db.query(
      `INSERT INTO users (tenant_id, kode_user, username, password_hash, nama_lengkap, role, permissions, status)
       VALUES ($1, 'USR-T2', $2, $3, 'Admin B', 'Super Admin', $4, 'Aktif')`,
      [tenantB, usernameSama, hash, permission]
    );

    const paketA = (
      await db.query(
        `INSERT INTO paket_layanan (tenant_id, kode_paket, nama_paket, harga, status)
         VALUES ($1, 'PKT-TA', $2, 100000, 'Aktif') RETURNING id, nama_paket`,
        [tenantA, `Paket A ${suffix}`]
      )
    ).rows[0];
    const paketB = (
      await db.query(
        `INSERT INTO paket_layanan (tenant_id, kode_paket, nama_paket, harga, status)
         VALUES ($1, 'PKT-TB', $2, 120000, 'Aktif') RETURNING id, nama_paket`,
        [tenantB, `Paket B ${suffix}`]
      )
    ).rows[0];

    const idPsbB = `PSB-TB-${suffix}`;
    const plgB = (
      await db.query(
        `INSERT INTO pelanggan
           (tenant_id, id_psb, kode_pelanggan, nama_ktp, pppoe_user, id_secret, paket_id, id_paket, status, status_layanan)
         VALUES ($1, $2, $2, $3, $4, $4, $5, $5, 'Aktif', 'Aktif')
         RETURNING id`,
        [tenantB, idPsbB, `PELANGGAN B ${suffix}`, `pelangganb${suffix}@test`, paketB.id]
      )
    ).rows[0].id;

    server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    const base = `http://127.0.0.1:${server.address().port}`;

    // 1. Username sama di dua ISP: tanpa kode_isp harus ditolak dan diminta kode ISP.
    const ambigu = await login(base, { username: usernameSama, password });
    assert.equal(ambigu.status, 409, "login ambigu harus 409");
    assert.equal(ambigu.data.kode, "PERLU_KODE_ISP");

    // 2. Login dengan kode_isp mengarah ke tenant yang benar.
    const loginB = await login(base, { kode_isp: kodeB, username: usernameSama, password });
    assert.equal(loginB.status, 200);
    assert.equal(loginB.data.user.tenant_id, tenantB);
    assert.ok(loginB.cookie, "cookie sesi harus terbentuk");

    const loginA = await login(base, { kode_isp: kodeA, username: usernameSama, password });
    assert.equal(loginA.status, 200);
    assert.equal(loginA.data.user.tenant_id, tenantA);

    // 3. Kode ISP salah / password salah ditolak.
    const salahKode = await login(base, { kode_isp: "ISPTIDAKADA", username: usernameSama, password });
    assert.equal(salahKode.status, 401);
    const salahPass = await login(base, { kode_isp: kodeA, username: usernameSama, password: "salah12345" });
    assert.equal(salahPass.status, 401);

    // 4. Tenant A tidak boleh melihat pelanggan/paket tenant B.
    const listPlgA = await apiJson(base, "/api/pelanggan", loginA.cookie);
    assert.equal(listPlgA.status, 200);
    const idsPlgA = (listPlgA.data.data || []).map((x) => Number(x.id));
    assert.ok(!idsPlgA.includes(Number(plgB)), "pelanggan tenant B bocor ke tenant A");

    const listPaketA = await apiJson(base, "/api/master/paket", loginA.cookie);
    assert.equal(listPaketA.status, 200);
    const idsPaketA = (listPaketA.data.data || []).map((x) => Number(x.id));
    assert.ok(!idsPaketA.includes(Number(paketB.id)), "paket tenant B bocor ke tenant A");

    // 5. Tenant A tidak boleh mengubah paket tenant B (404, bukan 200).
    const ubahPaketB = await apiJson(base, `/api/master/paket/${paketB.id}`, loginA.cookie, {
      method: "PUT",
      body: JSON.stringify({ nama_paket: "Diubah Lintas Tenant", harga: 1 }),
    });
    assert.equal(ubahPaketB.status, 404, "tenant A berhasil mengubah paket tenant B");

    // 6. Tenant A tidak boleh mengunggah foto ke pelanggan tenant B.
    const fotoLintas = await apiJson(base, `/api/psb/${plgB}/foto`, loginA.cookie, {
      method: "POST",
      body: JSON.stringify({
        foto_base64:
          "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      }),
    });
    assert.equal(fotoLintas.status, 404, "tenant A berhasil menulis foto pelanggan tenant B");

    // 7. Tenant B sendiri tetap bisa melihat datanya.
    const listPaketB = await apiJson(base, "/api/master/paket", loginB.cookie);
    ASSERT_STATUS_OK(listPaketB);
    const idsPaketB = (listPaketB.data.data || []).map((x) => Number(x.id));
    assert.ok(idsPaketB.includes(Number(paketB.id)), "tenant B harus melihat paketnya sendiri");
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    for (const tid of [tenantA, tenantB].filter(Boolean)) {
      await db.query("DELETE FROM pelanggan WHERE tenant_id = $1", [tid]).catch(() => {});
      await db.query("DELETE FROM paket_layanan WHERE tenant_id = $1", [tid]).catch(() => {});
      await db.query("DELETE FROM users WHERE tenant_id = $1", [tid]).catch(() => {});
      await db.query("DELETE FROM tenants WHERE id = $1", [tid]).catch(() => {});
    }
    await db.pool.end().catch(() => {});
  }
});

function ASSERT_STATUS_OK(res) {
  assert.equal(res.status, 200, `status harus 200, dapat ${res.status}: ${JSON.stringify(res.data)}`);
}
