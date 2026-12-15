// Issue #112 (TP-063, ADR-015): database changes are numbered migration files, recorded in a
// ledger, applied once and in order; schema.sql is a generated, read-only snapshot.
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { PGlite } from "@electric-sql/pglite";
import { migrate, migrationFiles, readMigration, versionOf, applied } from "./migrations.mjs";
import { snapshot } from "./snapshot.mjs";

let pass = 0, fail = 0;
const check = (name, cond, detail) => { if (cond) { pass++; console.log("PASS ", name); } else { fail++; console.error("FAIL ", name, detail ?? ""); } };
const root = new URL("../", import.meta.url);
const STUB = `create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth; create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}'::jsonb);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated; grant execute on function auth.uid() to anon, authenticated;`;
const fresh = async () => { const db = new PGlite(); await db.exec(STUB); return db; };
// Run a whole file like the SQL editor does; on error, roll back and return the message.
const paste = async (db, sql) => { try { await db.exec(sql); return null; } catch (e) { await db.exec("rollback").catch(() => {}); return e.message; } };
const shape = async db => (await db.query(`select
  (select count(*) from pg_tables where schemaname='public') t, (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public') f,
  (select count(*) from pg_policies where schemaname='public') p`)).rows[0];

// ---- 1. The files ------------------------------------------------------------------------
const files = migrationFiles();
const stray = fs.readdirSync(new URL("supabase/migrations/", root)).filter(f => !files.includes(f) && !["_template.sql", "README.md"].includes(f));
check("Every file in supabase/migrations is named NNNN_short-name.sql", stray.length === 0, stray);
check("Numbers run 0001, 0002, … with no gaps or repeats", files.every((f, i) => versionOf(f) === String(i + 1).padStart(4, "0")), files);
for (const f of files) {
  const v = versionOf(f), sql = readMigration(f), prev = String(Number(v) - 1).padStart(4, "0");
  const code = sql.replace(/^\s*--.*$/gm, "").trim();
  check(`${f}: one transaction (begin … commit)`, /^begin;/.test(code) && /commit;$/.test(code));
  check(`${f}: stops if ${v} is already applied`, sql.includes(`where version = '${v}') then`) && sql.includes(`Migration ${v} is already applied`));
  if (v !== "0001") check(`${f}: stops if ${prev} is missing`, sql.includes(`where version = '${prev}') then`) && sql.includes(`Apply migration ${prev} first`));
  check(`${f}: records itself last`, new RegExp(`insert into public\\.schema_migrations \\(version, note\\) values \\('${v}', '[^']*'\\);\\s*commit;$`).test(code));
}

// ---- 2. Applied files are never edited ---------------------------------------------------
let mainRef = null;
for (const ref of ["origin/main", "main"]) { try { execFileSync("git", ["rev-parse", "--verify", "-q", ref], { cwd: root, stdio: "ignore" }); mainRef = ref; break; } catch {} }
if (!mainRef) console.log("SKIP  no main branch to compare with");
else {
  const listed = (() => { try { return execFileSync("git", ["ls-tree", "--name-only", mainRef, "supabase/migrations/"], { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean).map(p => p.split("/").pop()); } catch { return []; } })();
  const edited = listed.filter(f => /^\d{4}_/.test(f)).filter(f => {
    const was = execFileSync("git", ["show", `${mainRef}:supabase/migrations/${f}`], { cwd: root, encoding: "utf8" });
    return !files.includes(f) || readMigration(f) !== was;
  });
  check(`Migrations already on ${mainRef} are unchanged (fix mistakes with a new file)`, edited.length === 0, edited);
}

// ---- 3. A new project: every file in order -----------------------------------------------
const db = await fresh();
await migrate(db);
const versions = await applied(db);
check("A new project gets every migration, recorded in the ledger", versions.join() === files.map(versionOf).join(), versions);
const before = await shape(db);

const again = await paste(db, readMigration(files.at(-1)));
check("Pasting the latest file again stops with 'already applied'", /already applied/.test(again || ""), again);
const again1 = await paste(db, readMigration(files[0]));
check("Pasting 0001 again stops too", /already applied/.test(again1 || ""), again1);
check("…and changes nothing", JSON.stringify(await shape(db)) === JSON.stringify(before) && (await applied(db)).join() === versions.join());

// A file whose previous version is missing refuses, and leaves no trace.
const next = String(files.length + 1).padStart(4, "0"), skip = String(files.length + 2).padStart(4, "0");
const tmpl = fs.readFileSync(new URL("supabase/migrations/_template.sql", root), "utf8");
const make = (v, prev, change) => tmpl.replaceAll("NNNN", v).replaceAll("PREV", prev).replaceAll("NAME", "test").replace("-- The change goes here.", change);
const outOfOrder = await paste(db, make(skip, next, "create table public.should_not_exist (id int);"));
check(`A file pasted out of order (${skip} before ${next}) stops with 'apply ${next} first'`, new RegExp(`Apply migration ${next} first`).test(outOfOrder || ""), outOfOrder);
check("…and leaves no trace", !(await db.query(`select to_regclass('public.should_not_exist') r`)).rows[0].r && !(await applied(db)).includes(skip));

// A file that fails halfway changes nothing (one transaction).
const broken = await paste(db, make(next, files.at(-1).slice(0, 4), "create table public.half_done (id int);\nselect 1/0;"));
check("A file that fails halfway reports the error", /division by zero/.test(broken || ""), broken);
check("…and its first half is undone", !(await db.query(`select to_regclass('public.half_done') r`)).rows[0].r && !(await applied(db)).includes(next));

// The template, filled in, applies once.
check("The template applies in order", (await paste(db, make(next, files.at(-1).slice(0, 4), "create table public.from_template (id int);"))) === null);
check("…and records itself", (await applied(db)).includes(next));
await db.close();

// ---- 4. Who can read the ledger ----------------------------------------------------------
const db2 = await fresh(); await migrate(db2);
for (const role of ["anon", "authenticated"]) {
  const err = await paste(db2, `begin; set local role ${role}; select * from public.schema_migrations; commit;`);
  check(`${role} can't read the ledger`, /permission denied/.test(err || ""), err);
}
await db2.close();

// ---- 5. Staging and live: 0001 on an existing project ------------------------------------
// Both already have an older copy of the old schema.sql (here: the version before TP-068).
const old = await fresh();
await old.exec(execFileSync("git", ["show", "6f40b7c:supabase/schema.sql"], { cwd: root, encoding: "utf8" }));
await old.exec(`insert into auth.users (id) values ('d0000000-0000-0000-0000-00000000000d');
  insert into public.trips (id, organizer_id, org_name, details) values ('t-1','d0000000-0000-0000-0000-00000000000d','Org','{"title":"T","fee":1500,"dp":500}');`);
check("Pasting 0001 on an existing project works", (await paste(old, readMigration(files[0]))) === null);
check("…keeps its data", (await old.query(`select count(*)::int n from public.trips`)).rows[0].n === 1);
check("…and records 0001", (await applied(old)).join() === "0001");
await old.close();

// ---- 6. The snapshot ---------------------------------------------------------------------
const snap = fs.readFileSync(new URL("supabase/schema.sql", root), "utf8");
check("schema.sql matches the migrations (run: npm run snapshot --prefix tests)", snap === await snapshot());
const db3 = await fresh();
const pasted = await paste(db3, snap);
check("Pasting schema.sql stops with 'read-only snapshot'", /read-only snapshot/.test(pasted || ""), pasted);
check("…before it changes anything", (await db3.query(`select count(*)::int n from pg_tables where schemaname='public'`)).rows[0].n === 0);
await db3.close();

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
