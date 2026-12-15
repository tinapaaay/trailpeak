// Builds a test database the way a real project gets it (TP-063, #112, ADR-015): by applying
// each file in supabase/migrations in order, skipping the ones already in the ledger.
// Works with PGlite (db.exec) and node-postgres (client.query).
import fs from "node:fs";

const dir = new URL("../supabase/migrations/", import.meta.url);
export const migrationFiles = () => fs.readdirSync(dir).filter(f => /^\d{4}_[a-z0-9-]+\.sql$/.test(f)).sort();
export const versionOf = file => file.slice(0, 4);
export const readMigration = file => fs.readFileSync(new URL(file, dir), "utf8");

const run = (db, sql) => (db.exec ? db.exec(sql) : db.query(sql));

export async function applied(db) {
  const { rows: [{ has }] } = await db.query(`select to_regclass('public.schema_migrations') is not null as has`);
  if (!has) return [];
  return (await db.query(`select version from public.schema_migrations order by version`)).rows.map(r => r.version);
}

// Apply every migration not yet recorded (up to and including `upTo`, if given).
export async function migrate(db, { upTo } = {}) {
  const done = new Set(await applied(db));
  for (const file of migrationFiles()) {
    const v = versionOf(file);
    if (upTo && v > upTo) break;
    if (!done.has(v)) await run(db, readMigration(file));
  }
}
