const db = require("./src/config/db");

(async () => {
  const c = await db.query(
    "SELECT column_name FROM information_schema.columns WHERE table_name IN ('wa_settings','wa_queue','wa_templates') AND column_name='tenant_id' ORDER BY table_name, ordinal_position"
  );
  console.log("Kolom tenant_id di tabel WA:");
  c.rows.forEach((x) => console.log(" ", x.table_name, "->", x.column_name));

  const cnt = await db.query("SELECT COUNT(*)::int AS n FROM wa_settings");
  console.log("Baris wa_settings:", cnt.rows[0].n);

  const r = await db.query("SELECT * FROM wa_settings");
  r.rows.forEach((x) => console.log(JSON.stringify({ id: x.id, tenant_id: x.tenant_id, provider: x.provider })));

  process.exit(0);
})().catch((e) => {
  console.log("ERR", e.message);
  process.exit(1);
});