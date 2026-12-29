// TP-041 (#46): closed mountains. Upgrades from 0002 with bookings already there, then closes,
// reopens and overlaps closures, and tries every way of taking a seat on a closed date.
import { PGlite } from "@electric-sql/pglite";
import { migrate } from "./migrations.mjs";

let pass = 0, fail = 0;
const check = (n, c, d) => { c ? pass++ : fail++; console.log(`${c ? "PASS" : "FAIL"}  ${n}${c ? "" : "  -> " + JSON.stringify(d)}`); };
const O = "aaaaaaaa-0000-0000-0000-000000000001", J = "b0000000-0000-0000-0000-000000000001", K = "b0000000-0000-0000-0000-000000000002";
const db = new PGlite();
await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth; create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}'::jsonb);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated; grant execute on function auth.uid() to anon, authenticated;`);
await migrate(db, { upTo: "0002" });
const q = async (s, a) => (await db.query(s, a)).rows;
// Run as a signed-in account (or signed out, uid null); returns { rows } or { err }.
const as = async (uid, s, a, role = uid ? "authenticated" : "anon") => {
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [uid || ""]); await db.exec(`set role ${role}`);
  try { return { rows: (await db.query(s, a)).rows }; } catch (e) { return { err: e.message }; } finally { await db.exec("reset role"); }
};
const day = n => new Date(Date.now() + 8 * 3600e3 + n * 864e5).toISOString().slice(0, 10);
const [D1, D2, D3, D4] = [20, 30, 40, 50].map(day);

for (const u of [O, J, K]) await q("insert into auth.users (id) values ($1)", [u]);
await q(`select approve_organizer($1, p_approver => 'Test', p_checklist => '{"id_checked":true,"payout_matches":true,"track_record":true,"permits_known":true,"safety_plan":true,"pilot_rules":true}')`, [O]);
await q("update profiles set name = 'Ana Reyes' where id = $1", [J]);
const trip = async (id, title, status = "published") => {
  await q("insert into trips (id, organizer_id, org_name, details, status) values ($1, $2, 'Org', $3, $4)", [id, O, JSON.stringify({ title, fee: 1500, dp: 500 }), status]);
  for (const d of [D1, D2, D3, D4]) await q("insert into departures (trip_id, date, capacity) values ($1, $2, 10)", [id, d]);
};
await trip("akiki", "Mt. Pulag via Akiki"); await trip("ambangeg", "mount PULAG via Ambangeg"); await trip("ulap", "Mt. Ulap Eco-Trail");
await trip("lucban", "Mt. Banahaw de Lucban"); await trip("draft", "Mt. Pulag", "draft");
const bookSql = "select * from book_trip($1, $2, $3, 'Cubao', '2 AM', 'GCash', '', '', false, $4::jsonb, '{\"name\":\"Mom\",\"phone\":\"0917 000 0000\"}'::jsonb, null, $5)";
const book = (t, d, size = 1, req = null, who = J) => as(who, bookSql, [t, d, size, JSON.stringify(Array.from({ length: size - 1 }, () => ({ name: "Ben Cruz", age: "adult" }))), req]);
const outside = (t, d, size = 1) => as(O, "select * from add_outside_booking(gen_random_uuid(), $1, $2, 'Walk In', $3, 'Cubao', '2 AM', 'messenger', null)", [t, d, size]);

// Before the upgrade: bookings on a date that will close.
const req = crypto.randomUUID();
const kept = (await book("akiki", D1, 2, req)).rows[0], mover = (await book("akiki", D2)).rows[0], late = (await book("akiki", D1, 1, null, K)).rows[0];
const out = (await outside("akiki", D1, 3)).rows[0];
const before = JSON.stringify(await q("select * from bookings order by ref"));
await migrate(db);
// (Migration 0004 adds two empty columns for extras; every column from before must be the same.)
check("The upgrade changes no booking and closes nothing", JSON.stringify((await q("select * from bookings order by ref")).map(({ extras, extras_total, ...b }) => b)) === before && !(await q("select * from closed_departures()")).length);
check("Old activity kinds are still accepted", (await q("select count(*)::int n from organizer_activity where kind = 'booked'"))[0].n === 3);

// Recording a closure
const close = (...a) => q("select result, trip, date::text, joiners from close_mountain($1, $2, $3, $4, $5, $6)", a).then(rows => ({ rows }), e => ({ err: e.message }));
for (const [name, args, re] of [
  ["a source", ["Mt. Pulag", D1, D1, " ", "Tin", null], /p_source/], ["a named person", ["Mt. Pulag", D1, D1, "Page", "", null], /p_approver/],
  ["a mountain", ["Mt. ", D1, D1, "Page", "Tin", null], /Name the mountain/], ["a first day", ["Mt. Pulag", null, D1, "Page", "Tin", null], /first closed day/],
  ["dates in order", ["Mt. Pulag", D2, D1, "Page", "Tin", null], /before the first/]]) {
  const r = await close(...args); check(`A closure needs ${name}`, re.test(r.err || ""), r);
}
check("A check time in the future is refused", await q("select close_mountain('Mt. Pulag', $1, $1, 'Page', 'Tin', null, now() + interval '1 day')", [D1]).then(() => false, e => /future/.test(e.message)));
check("Refused closures record nothing", !(await q("select 1 from mountain_closures")).length);

const c1 = await close("Mt. Pulag", D1, D2, "Mt. Pulag NP page", "Tin", "Trail recovery");
check("One closure covers every trail on the mountain, within its dates", c1.rows?.length === 6 && c1.rows.every(r => r.result === "closed" && [D1, D2].includes(r.date)), c1);
check("It reports who is already booked (2 + 1 + 3)", c1.rows.find(r => r.trip === "Mt. Pulag via Akiki" && r.date === D1)?.joiners === 6, c1.rows);
const rec = (await q("select * from mountain_closures"))[0];
check("Source, reason, person and check time are kept", rec.source === "Mt. Pulag NP page" && rec.reason === "Trail recovery" && rec.recorded_by === "Tin" && !!rec.checked_at, rec);
const lucban = await close("Banahaw", D4, D4, "Page", "Tin", null);
check("A similar name is listed as NOT closed", lucban.rows.length === 1 && lucban.rows[0].result === "similar name, NOT closed", lucban);
check("…and stays bookable", !!(await book("lucban", D4)).rows);

// Every way of taking a seat
const blocked = (n, r) => check(n, /Mt\. Pulag is closed on .*Mt\. Pulag NP page/.test(r.err || ""), r);
blocked("Reserve is refused", await book("akiki", D1, 1, null, K));
blocked("An outside booking is refused", await outside("ambangeg", D2));
blocked("An outside booking can't grow", await as(O, "select * from edit_outside_booking($1, $2, 'Walk In', 4, 'Cubao', '2 AM', 'messenger', null, 'More people')", [out.id, out.revision]));
const other = (await book("akiki", D3, 1, null, K)).rows[0];
blocked("Moving onto a closed date is refused", await as(K, "select * from move_booking($1, $2)", [other.ref, D2]));
await q("update bookings set hold_until = now() - interval '1 minute' where ref = $1", [late.ref]); await q("select expire_holds()");
blocked("An expired booking can't be rebooked", await as(O, "select * from rebook_expired($1)", [late.ref]));
blocked("…nor revived through transition_booking_state", await as(O, "select * from transition_booking_state($1, p_to_booking => 'confirmed')", [late.ref]));
check("Dates outside the closure and other mountains still book", !!(await book("ambangeg", D3)).rows && !!(await book("ulap", D1)).rows);

// What still works on a closed date
const again = await book("akiki", D1, 2, req);
check("A retry of a booking already made returns it", again.rows?.[0].ref === kept.ref, again);
check("Existing bookings stay confirmed", (await q("select status from bookings where ref = $1", [kept.ref]))[0].status === "confirmed");
check("The joiner can still send the DP reference", !(await as(J, "select * from send_dp_reference($1, 'REF-1')", [kept.ref])).err);
const dp = await as(O, "select * from record_dp_receipt(gen_random_uuid(), $1, null, null, 1000, 'GCash', now(), 'Checked')", [kept.ref]);
check("The organizer can still record the DP", !dp.err, dp);
const shrink = await as(O, "select * from edit_outside_booking($1, $2, 'Walk In', 2, 'Cubao', '2 AM', 'messenger', null, 'One dropped out')", [out.id, out.revision]);
check("An outside booking can shrink", shrink.rows?.[0].size === 2, shrink);
const moved = await as(J, "select * from move_booking($1, $2)", [mover.ref, D3]);
check("A joiner can move off the closed date", !moved.err, moved);

// What people see
const seen = async uid => (await as(uid, "select trip_id, date::text, mountain, closed_until::text, source from closed_departures() order by 1, 2")).rows;
const pub = await seen(null);
check("Signed-out visitors see closed dates of public trips only", pub.length === 4 && !pub.some(r => r.trip_id === "draft") && pub[0].closed_until === D2, pub);
check("The organizer also sees their draft's dates", (await seen(O)).length === 6);
check("Who recorded it isn't in the public answer", !Object.keys((await as(null, "select * from closed_departures()")).rows[0]).some(k => /recorded|reopened/.test(k)));
const act = await q("select summary from organizer_activity where kind = 'trail_closed' and trip_id = 'akiki' order by date");
check("The organizer is told once per date, and what to do where people are booked", act.length === 2 && /People are booked/.test(act[0].summary), act);
for (const [who, uid] of [["Signed out", null], ["A joiner", J], ["An organizer", O]]) {
  const t = [await as(uid, "select * from mountain_closures"), await as(uid, "insert into mountain_closures (mountain, starts_on, source, recorded_by) values ('x', now(), 'x', 'x')"),
    await as(uid, "select close_mountain('Mt. Ulap', $1, $1, 'x', 'x')", [D1]), await as(uid, "select reopen_mountain(1, 'x', 'x')")];
  check(`${who} can't read, record or reopen closures`, t.every(r => /permission denied/.test(r.err || "")), t);
}

// Reopening, overlaps, seasons
const reopen = (id, src, who, from = null) => q("select * from reopen_mountain($1, $2, $3, $4)", [id, src, who, from]).then(rows => ({ rows }), e => ({ err: e.message }));
check("Reopening needs a source, a person and a real closure", /p_source/.test((await reopen(rec.id, "", "Tin")).err) && /p_approver/.test((await reopen(rec.id, "Page", "")).err) && /No closure/.test((await reopen(999, "Page", "Tin")).err));
const season = (await close("Mt. Pulag", D2, null, "DENR notice", "Tin", "Dry-season closure")).rows;
check("An open-ended closure covers every later date", season.filter(r => r.trip === "Mt. Pulag").length === 3, season);
await reopen(rec.id, "Mt. Pulag NP page", "Tin", D1);
const D1open = await book("akiki", D1, 1, null, K);
check("After reopening, the date books again", !!D1open.rows, D1open);
check("A date another closure still covers stays shut", /DENR notice/.test((await book("akiki", D2)).err || ""));
const back = await q("select distinct date::text d from organizer_activity where kind = 'trail_reopened'");
check("Only dates that really opened are announced", back.length === 1 && back[0].d === D1, back);
const old = (await q("select * from mountain_closures where id = $1", [rec.id]))[0];
check("The original record is kept beside the reopening", old.source === rec.source && old.recorded_by === "Tin" && old.reopen_source && old.reopened_by === "Tin", old);
check("The same closure can't be reopened twice", /already reopened/.test((await reopen(rec.id, "Page", "Tin")).err || ""));
const s2 = (await q("select id from mountain_closures where ends_on is null"))[0].id;
await reopen(s2, "DENR notice", "Tin", D4);
check("A planned reopening: shut before that day, open from it", /closed/.test((await book("ambangeg", D3)).err || "") && !!(await book("ambangeg", D4)).rows);
check("Pages show the last closed day of a planned reopening", (await seen(null)).every(r => r.closed_until === day(49)), await seen(null));
const cancelled = await as(O, "update departures set status = 'cancelled' where trip_id = 'akiki' and date = $1", [D3]);
check("Cancel for weather still works on a closed date", !cancelled.err && !(await seen(O)).some(r => r.trip_id === "akiki" && r.date === D3), cancelled);
await db.close();

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
