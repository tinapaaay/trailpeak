// TP-070 (#122): joiner updates that are read and over a year old are deleted once a day.
// Upgrades from 0001 with updates already there, then runs the cleanup at its boundary.
import { PGlite } from "@electric-sql/pglite";
import { migrate } from "./migrations.mjs";

let pass = 0, fail = 0;
const check = (n, c, d) => { c ? pass++ : fail++; console.log(`${c ? "PASS" : "FAIL"}  ${n}${c ? "" : "  -> " + JSON.stringify(d)}`); };
const O = "aaaaaaaa-0000-0000-0000-000000000001", J = "b0000000-0000-0000-0000-000000000001";
const build = async ({ cron }) => {
  const db = new PGlite();
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth; create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}'::jsonb);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated; grant execute on function auth.uid() to anon, authenticated;`);
  // PGlite has no pg_cron: a stand-in that, like the real one, keeps one job per name.
  if (cron) await db.exec(`create schema cron; create table cron.job (jobname text primary key, schedule text, command text);
    create function cron.schedule(text, text, text) returns bigint language sql as $$
      insert into cron.job values ($1, $2, $3) on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command; select 1::bigint $$;`);
  await migrate(db, { upTo: "0001" });
  await db.query("insert into auth.users (id) values ($1), ($2)", [O, J]);
  return db;
};

const db = await build({ cron: true });
const q = async (s, a) => (await db.query(s, a)).rows;
const add = (name, age, read) => q(`insert into joiner_activity (user_id, trip_id, kind, summary, created_at, read_at)
  values ($1, 't', 'moved', $2, now() - $3::interval, case when $4 then now() end)`, [J, name, age, read]);
await add("read, over a year", "1 year 1 day", true);
await add("read, under a year", "1 year -1 day", true);
await add("unread, three years", "3 years", false);
await add("read, today", "0 days", true);
await q("insert into organizer_activity (organizer_id, trip_id, date, kind, summary, created_at, read_at) values ($1, 't', '2020-01-01', 'booked', 'old organizer item', now() - interval '3 years', now())", [O]);
await migrate(db);
check("The upgrade itself deletes nothing", (await q("select count(*)::int n from joiner_activity"))[0].n === 4);

const [{ n }] = await q("select clear_old_joiner_updates() n");
const left = (await q("select summary from joiner_activity order by id")).map(r => r.summary);
check("Only the update that is read and over a year old is deleted", n === 1 && left.join("|") === "read, under a year|unread, three years|read, today", { n, left });
check("The organizer's feed is untouched", (await q("select count(*)::int n from organizer_activity"))[0].n === 1);
check("Running it again deletes nothing more", (await q("select clear_old_joiner_updates() n"))[0].n === 0);

for (const role of ["anon", "authenticated"]) {
  let err = ""; await db.exec(`set role ${role}`);
  try { await db.query("select public.clear_old_joiner_updates()"); } catch (e) { err = e.message; } finally { await db.exec("reset role"); }
  check(`${role} can't run the cleanup`, /permission denied/.test(err), err);
}

const jobs = await q("select * from cron.job where jobname = 'trailpeak-clear-joiner-updates'");
check("One daily job runs the cleanup", jobs.length === 1 && jobs[0].schedule === "17 18 * * *", jobs);
await add("read, over a year, again", "2 years", true);
await db.exec(jobs[0].command);
check("The job's own command works", !(await q("select 1 from joiner_activity where summary = 'read, over a year, again'")).length);
await db.close();

const plain = await build({ cron: false });
await migrate(plain);
check("Without pg_cron the migration still applies", (await plain.query("select 1 from schema_migrations where version = '0002'")).rows.length === 1);
await plain.close();

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
