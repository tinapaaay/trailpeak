// TP-047 (#52): "tell me if slots open". Opt in and out, one update per alert, every way slots can
// reopen, and that an alert never holds a seat or shows to anyone else.
import { PGlite } from "@electric-sql/pglite";
import { migrate } from "./migrations.mjs";

let pass = 0, fail = 0;
const check = (n, c, d) => { c ? pass++ : fail++; console.log(`${c ? "PASS" : "FAIL"}  ${n}${c ? "" : "  -> " + JSON.stringify(d)}`); };
const O = "aaaaaaaa-0000-0000-0000-000000000001", B = "b0000000-0000-0000-0000-000000000001", J = "b0000000-0000-0000-0000-000000000002", K = "b0000000-0000-0000-0000-000000000003";
const db = new PGlite();
await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth; create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}'::jsonb);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated; grant execute on function auth.uid() to anon, authenticated;
  create schema cron; create table cron.made (name text primary key, schedule text, command text);
  create function cron.schedule(text, text, text) returns bigint language sql as $$ insert into cron.made values ($1, $2, $3) on conflict (name) do update set schedule = $2, command = $3; select 1::bigint $$;`);
const q = async (s, a) => (await db.query(s, a)).rows;
const as = async (uid, s, a) => {
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [uid || ""]); await db.exec(`set role ${uid ? "authenticated" : "anon"}`);
  try { return { rows: (await db.query(s, a)).rows }; } catch (e) { return { err: e.message }; } finally { await db.exec("reset role"); await db.query("select set_config('request.jwt.claim.sub', '', false)"); }
};
await migrate(db, { upTo: "0004" });
for (const u of [O, B, J, K]) await q("insert into auth.users (id) values ($1)", [u]);
await q("insert into trips (id, org_name, details) values ('demo', 'x', '{}')");
await q("insert into joiner_activity (user_id, trip_id, kind, summary) values ($1, 'demo', 'expired', 'From before')", [J]);
await migrate(db);
check("The upgrade keeps old updates", (await q("select 1 from joiner_activity where summary = 'From before'")).length === 1);
check("Its own job runs every 5 minutes", (await q("select schedule from cron.made where name = 'trailpeak-slot-alerts'"))[0]?.schedule === "*/5 * * * *");

const day = n => new Date(Date.now() + 8 * 3600e3 + n * 864e5).toISOString().slice(0, 10);
const [D1, D2, D3, PAST] = [20, 30, 40, -1].map(day);
await q(`select approve_organizer($1, p_approver => 'Test', p_checklist => '{"id_checked":true,"payout_matches":true,"track_record":true,"permits_known":true,"safety_plan":true,"pilot_rules":true}')`, [O]);
await q("update profiles set name = 'Ana Reyes' where id = any($1::uuid[])", [[B, J, K]]);
await q("insert into trips (id, organizer_id, org_name, details, status) values ('t', $1, 'Org', $2, 'published'), ('draft', $1, 'Org', $2, 'draft')", [O, JSON.stringify({ title: "Mt. Batulao", peaks: [{ title: "Mt. Talamitam" }], fee: 1500, dp: 500 })]);
for (const d of [D1, D2, D3, PAST]) await q("insert into departures (trip_id, date, capacity) values ('t', $1, 4)", [d]);
await q("insert into departures (trip_id, date, capacity) values ('draft', $1, 4)", [D1]);
const book = async (d, size, who = B) => (await as(who, `select ref from book_trip('t', $1, $2, 'Cubao', '2 AM', 'GCash', '', '', false, '[]'::jsonb, '{"name":"Mom","phone":"0917 000 0000"}'::jsonb)`, [d, size])).rows?.[0].ref;
const set = (who, d, size, trip = "t") => as(who, "select * from set_slot_alert($1, $2, $3)", [trip, d, size]);
const send = async () => (await q("select send_slot_alerts() n"))[0].n;
const told = async who => (await q("select summary from joiner_activity where user_id = $1 and kind = 'slots_open' order by id", [who])).map(r => r.summary);
const left = async d => (await q("select slots_left('t', $1) n", [d]))[0].n;

const a = await book(D1, 2), b = await book(D1, 2);
check("A joiner can ask about a full date", (await set(J, D1, 2)).rows?.[0].size === 2);
await set(K, D1, 3);
check("An alert holds no seat and adds none", await left(D1) === 0);
check("Nothing is sent while it's full", await send() === 0);
await as(B, "select cancel_booking($1)", [a]);
check("Two slots open: only the group of 2 is told", await send() === 1 && (await told(J)).length === 1 && !(await told(K)).length);
check("The update names every mountain, the slots left and what they asked for, and says it holds nothing", /^Slots opened on Mt\. Batulao \+ Mt\. Talamitam, .*: 2 left, and you asked for 2\. This alert doesn't hold them/.test((await told(J))[0]), await told(J));
check("Those slots are still free for anyone", await left(D1) === 2);
check("Running again sends nothing twice", await send() === 0 && await send() === 0);
const c = await book(D1, 2); await as(B, "select cancel_booking($1)", [c]);
check("Filling and reopening doesn't send a used alert again", await send() === 0);
await as(B, "select cancel_booking($1)", [b]);
check("Four open: the group of 3 is told now", await send() === 1 && (await told(K)).length === 1);
const full = await book(D1, 4);
check("A joiner can ask again after an alert was used", !(await set(J, D1, 1)).err);
await set(J, D1, 4);
check("Changing the group size keeps one alert", (await q("select size from slot_alerts where user_id = $1 and date = $2", [J, D1])).map(r => r.size).join() === "4");
await as(J, "select stop_slot_alert('t', $1)", [D1]); await as(B, "select cancel_booking($1)", [full]);
check("A stopped alert sends nothing", await send() === 0 && (await told(J)).length === 1);

// Other ways slots reopen
await book(D2, 4); await set(J, D2, 1);
await as(K, "select stop_slot_alert('t', $1)", [D2]);
check("One joiner can't stop another's alert", (await q("select 1 from slot_alerts where user_id = $1 and date = $2", [J, D2])).length === 1);
await q("update bookings set hold_until = now() - interval '1 minute' where date = $1", [D2]);
check("A hold that ran out counts, before the tidy-up labels it", await send() === 1);
await book(D3, 4); await set(J, D3, 1);
await q("update departures set status = 'closed' where date = $1", [D3]); await q("update departures set capacity = 6 where date = $1", [D3]);
check("Not while the organizer has the date closed", await send() === 0);
await q("update departures set status = 'open' where date = $1", [D3]);
await q("select close_mountain('Mt. Talamitam', $1, $1, 'Page', 'Tin')", [D3]);
check("Not while one of its mountains is closed", await send() === 0);
await q("select reopen_mountain((select max(id) from mountain_closures), 'Page', 'Tin')");
check("A bigger group or a reopened trail counts", await send() === 1);

// Refused
for (const [name, r, re] of [["signed out", await set(null, D1, 1), /permission denied/], ["there's already room", await set(J, D1, 1), /enough slots now/], ["the date passed", await set(J, PAST, 1), /isn't taking bookings/],
  ["the trip is a draft", await set(J, D1, 1, "draft"), /isn't taking bookings/], ["the date doesn't exist", await set(J, day(99), 1), /isn't taking bookings/], ["more than the date fits", await set(J, D1, 5), /can fit/], ["zero", await set(J, D1, 0), /can fit/], ["no size", await set(J, D1, null), /can fit/]])
  check(`Refused: ${name}`, re.test(r.err || ""), r);
await q("insert into departures (trip_id, date, capacity) select 't', $1::date + i, 1 from generate_series(1, 21) i", [day(100)]);
await q("insert into slot_alerts (user_id, trip_id, date, size) select $1, 't', $2::date + i, 1 from generate_series(1, 20) i", [K, day(100)]);
await q("insert into departures (trip_id, date, capacity) values ('t', $1, 1)", [day(60)]); await book(day(60), 1);
check("Twenty waiting alerts at most", /20 alerts/.test((await set(K, day(60), 1)).err || ""));

// Privacy and clean-up
check("Each joiner reads only their own alerts; an organizer reads none", (await as(K, "select * from slot_alerts")).rows.every(r => r.user_id === K) && !(await as(O, "select * from slot_alerts")).rows.length);
check("Nobody writes the table or sends alerts directly", /permission denied/.test((await as(J, "insert into slot_alerts (user_id, trip_id, date, size) values ($1, 't', $2, 1)", [J, D1])).err || "") && /permission denied/.test((await as(J, "select send_slot_alerts()")).err || "") && /permission denied/.test((await as(null, "select * from slot_alerts")).err || ""));
await q("insert into slot_alerts (user_id, trip_id, date, size) values ($1, 't', $2, 1)", [J, PAST]); await send();
check("Alerts are deleted after the date passes", !(await q("select 1 from slot_alerts where date < ph_today()")).length);
await db.close();

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
