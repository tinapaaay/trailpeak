// Joiner updates (TP-065): what happens to a joiner's booking that they didn't do themselves
// shows up in their own feed. Upgrades from main before this change, then runs the schema twice.
import { PGlite } from "@electric-sql/pglite";
import fs from "fs";
import { execFileSync } from "child_process";
import path from "path";
import { fileURLToPath } from "url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Upgrade base: main right before joiner updates (after PR #111).
const base = execFileSync("git", ["show", "e112475:supabase/schema.sql"], { cwd: root, encoding: "utf8" });
const current = fs.readFileSync(path.join(root, "supabase/schema.sql"), "utf8");
const db = new PGlite();
const A = "aaaaaaaa-0000-0000-0000-000000000001", J = "b0000000-0000-0000-0000-000000000001", K = "b0000000-0000-0000-0000-000000000002";
const D = "2099-03-06", D2 = "2099-03-13";
await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth; create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}'::jsonb);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated; grant execute on function auth.uid() to anon, authenticated;`);
let pass = 0, fail = 0;
const check = (n, c, d) => { c ? pass++ : fail++; console.log(`${c ? "PASS" : "FAIL"}  ${n}${c ? "" : "  -> " + JSON.stringify(d)}`); };
const q = async s => (await db.query(s)).rows;
const as = async (uid, sql, role = "authenticated") => { await db.exec(`select set_config('request.jwt.claim.sub','${uid || ""}',false); set role ${role};`);
  try { const r = await db.query(sql); return { ok: true, rows: r.rows, n: r.affectedRows }; } catch (e) { return { ok: false, err: e.message }; } finally { await db.exec("reset role"); } };
const uuid = () => crypto.randomUUID();
const book = (who, size, date = D) => as(who, `select (public.book_trip('a-trip','${date}',${size},'Cubao','2:00 AM','GCash','','',false,'[]'::jsonb,'{"name":"Mom","phone":"0917 123 4567"}'::jsonb)).ref`);
// A booking written straight into the table (no trigger runs on insert), for states the
// booking functions can't reach quickly: a hold already past its deadline, a trip 2 days away.
const plant = (ref, user, date, extra = "") => q(`insert into bookings (ref, trip_id, date, user_id, size, pickup, pickup_time, dp, balance, wallet, wallet_number${extra ? ", " + extra.split("=")[0] : ""})
  values ('${ref}','a-trip','${date}','${user}',2,'Cubao','2:00 AM',1000,2000,'GCash',''${extra ? ", " + extra.split("=")[1] : ""})`);
const feed = async (who, ref) => (await as(who, `select kind, summary from public.joiner_activity${ref ? ` where booking_ref = '${ref}'` : ""} order by id`)).rows || [];

// Old (deployed) schema with an organizer, trip, dates and one booking already made.
await db.exec(base);
for (const u of [A, J, K]) await db.query(`insert into auth.users (id) values ($1)`, [u]);
await q(`select approve_organizer('${A}', p_approver => 'Test', p_checklist => '{"id_checked":true,"payout_matches":true,"track_record":true,"permits_known":true,"safety_plan":true,"pilot_rules":true}')`);
await q(`update profiles set name='Ana Reyes', phone='+63 917 000 0001' where id='${J}'`);
await q(`update profiles set name='Ben Cruz', phone='+63 917 000 0002' where id='${K}'`);
await as(A, `insert into public.trips (id, organizer_id, org_name, details) values ('a-trip','${A}','Org A','{"title":"Mt. Test","fee":1500,"dp":500}')`);
await as(A, `insert into public.departures (trip_id, date, capacity) values ('a-trip','${D}',10), ('a-trip','${D2}',10)`);
let r = await book(J, 2); if (!r.ok) throw new Error(r.err);
const ref1 = r.rows[0].ref;
await db.exec(current);
await db.exec(current);
r = await q(`select count(*)::int n from bookings`);
check("Upgrade (run twice) keeps the existing booking", r[0].n === 1, r);
r = await q(`select count(*)::int n from joiner_activity`);
check("Upgrade doesn't invent updates for old bookings", r[0].n === 0, r);

// The joiner's own actions never notify them.
r = await book(J, 1); const ref2 = r.rows?.[0]?.ref;
await as(J, `select public.send_dp_reference('${ref2}','1012345678')`);
await as(J, `select public.move_booking('${ref2}','${D2}')`);
await as(J, `select public.cancel_booking('${ref2}')`);
check("Booking, sending a DP reference, moving and cancelling yourself: no updates", (await feed(J)).length === 0, await feed(J));
r = await as(A, `select count(*)::int n from public.organizer_activity`);
check("...while the organizer's feed still gets them", r.rows[0].n >= 4, r);

// DP recorded by the organizer.
const rec = (amount, previous = null) => as(A, `select id from public.record_dp_receipt('${uuid()}','${ref1}',null,${previous ? `'${previous}'` : "null"},${amount},${amount ? "'GCash'" : "null"},${amount ? "now()" : "null"},'Checked wallet')`);
r = await rec(500); const first = r.rows?.[0]?.id;
let f = await feed(J, ref1);
check("Part of the DP recorded: the joiner sees how much of it", f.length === 1 && f[0].kind === "dp_recorded" && /recorded ₱500 of your ₱1,000 DP for Mt\. Test, Fri, Mar 6/.test(f[0].summary), f);
console.log("      summary: " + f[0]?.summary);
r = await rec(1000, first); const second = r.rows?.[0]?.id;
f = await feed(J, ref1);
check("Full DP recorded: 'DP received'", f.length === 2 && /^DP received: the organizer recorded your ₱1,000 DP/.test(f[1].summary), f);
await rec(0, second);
f = await feed(J, ref1);
check("DP corrected to zero: says so", f.length === 3 && /corrected your DP record/.test(f[2].summary), f);
r = await as(A, `select public.add_outside_booking('${uuid()}','a-trip','${D}','Walk In',1,'Cubao','2:00 AM','in_person',null)`);
const out = (await q(`select id from outside_bookings limit 1`))[0].id;
const before = (await q(`select count(*)::int n from joiner_activity`))[0].n;
await as(A, `select public.record_dp_receipt('${uuid()}',null,'${out}',null,500,'Cash',now(),'Paid in person')`);
check("A DP on an outside booking (no account) adds no update", (await q(`select count(*)::int n from joiner_activity`))[0].n === before);

// Hold expired: notifies even when the joiner's own page load ran the tidy-up.
await plant("TP-EXP1", J, D, "hold_until=now() - interval '1 minute'");
await as(J, `select public.expire_holds()`);
f = await feed(J, "TP-EXP1");
check("Expired hold notifies the joiner (even when their own page ran expire_holds)", f.length === 1 && f[0].kind === "expired" && /slots were released/.test(f[0].summary), f);
r = await as(A, `select (public.rebook_expired('TP-EXP1')).status`);
f = await feed(J, "TP-EXP1");
check("Organizer rebooks it: 'rebooked'", r.ok && f.length === 2 && f[1].kind === "rebooked", { r, f });

// Organizer cancels a whole date: everyone still booked on it hears once, cancelled bookings don't.
// (The full date-cancel rules are in date-cancel.test.mjs.)
r = await book(K, 1, D2); const kRef = r.rows?.[0]?.ref;
r = await as(A, `update public.departures set status = 'cancelled' where trip_id = 'a-trip' and date = '${D2}'`);
f = await feed(K, kRef);
check("Date cancelled by the organizer: the booked joiner is told", r.ok && f.length === 1 && f[0].kind === "date_cancelled" && /Your booking is cancelled/.test(f[0].summary), { r, f });
check("...and the booking the joiner had already cancelled on that date gets nothing", (await feed(J, ref2)).length === 0, await feed(J, ref2));

// Overdue details, then the organizer releases the unnamed slot.
const near = (await q(`select (public.ph_today() + 2)::text d`))[0].d;
await q(`insert into departures (trip_id, date, capacity) values ('a-trip','${near}',10)`);
await plant("TP-NEAR", J, near, "emergency='{\"name\":\"Mom\",\"phone\":\"+63 917 123 4567\"}'::jsonb");
await as(J, `select public.expire_holds()`);
f = await feed(J, "TP-NEAR");
check("Details overdue: the joiner is told what to add", f.length === 1 && f[0].kind === "details_overdue" && /add 1 joiner's name in My trips/.test(f[0].summary), f);
console.log("      summary: " + f[0]?.summary);
r = await as(A, `select (public.release_overdue_booking('TP-NEAR','No reply since Monday',false)).size`);
f = await feed(J, "TP-NEAR");
check("Organizer releases the unnamed slot: 'released', with the slots left", r.ok && f.length === 2 && f[1].kind === "released" && /You now have 1 slot\./.test(f[1].summary), { r, f });

// Failure isolation (TP-066): if an update can't be written, the change that caused it still
// saves. A constraint that refuses every new row stands in for any future bug in the triggers.
const D3 = "2099-03-20";
await q(`insert into departures (trip_id, date, capacity) values ('a-trip','${D3}',10)`);
r = await book(J, 1); const refF = r.rows?.[0]?.ref;
r = await book(K, 1, D3); const refK3 = r.rows?.[0]?.ref;
await plant("TP-EXP2", J, D, "hold_until=now() - interval '1 minute'");
const rowsBefore = (await q(`select count(*)::int n from joiner_activity`))[0].n;
await q(`alter table joiner_activity add constraint tp066_block check (false) not valid`);
r = await as(A, `select id from public.record_dp_receipt('${uuid()}','${refF}',null,null,500,'GCash',now(),'Checked wallet')`);
check("A failed update doesn't stop the organizer recording a DP", r.ok && r.rows.length === 1, r);
r = await as(J, `select public.expire_holds()`);
const exp2 = (await q(`select status from bookings where ref = 'TP-EXP2'`))[0].status;
check("...or stop expire_holds() releasing an expired hold", r.ok && exp2 === "expired", { r, exp2 });
r = await as(A, `update public.departures set status = 'cancelled' where trip_id = 'a-trip' and date = '${D3}'`);
const d3 = (await q(`select status from departures where trip_id = 'a-trip' and date = '${D3}'`))[0].status;
check("...or stop the organizer cancelling a date", r.ok && d3 === "cancelled", { r, d3 });
check("...and nothing half-written is left behind", (await q(`select count(*)::int n from joiner_activity`))[0].n === rowsBefore);
await q(`alter table joiner_activity drop constraint tp066_block`);
void refK3;

// Privacy and permissions.
r = await as(K, `select booking_ref from public.joiner_activity`);
check("Another joiner sees only their own updates", r.ok && r.rows.every(x => x.booking_ref === kRef) && r.rows.length === 1, r);
r = await as(A, `select * from public.joiner_activity`);
check("The organizer can't read joiners' updates", r.ok && r.rows.length === 0, r);
r = await as(null, `select * from public.joiner_activity`, "anon");
check("Signed out can't read them", !r.ok, r);
r = await as(J, `insert into public.joiner_activity (user_id, trip_id, kind, summary) values ('${J}','a-trip','expired','fake')`);
check("A joiner can't write updates directly", !r.ok, r);
r = await as(J, `update public.joiner_activity set read_at = now()`);
check("...or change them directly", !r.ok, r);
r = await as(K, `select public.mark_joiner_activity_read()`);
check("Another joiner's 'mark read' touches only their own", r.ok && r.rows[0].mark_joiner_activity_read === 1, r);
const mine = (await q(`select id from joiner_activity where user_id = '${J}' order by id`)).map(x => x.id);
r = await as(J, `select public.mark_joiner_activity_read(array[${mine[0]}]::bigint[])`);
check("Joiner marks one update read", r.ok && r.rows[0].mark_joiner_activity_read === 1, r);
r = await as(J, `select public.mark_joiner_activity_read()`);
check("Joiner marks the rest read", r.ok && r.rows[0].mark_joiner_activity_read === mine.length - 1, r);
r = await as(null, `select public.mark_joiner_activity_read()`, "anon");
check("Signed out can't call mark read", !r.ok, r);
r = await as(J, `select public.log_joiner_dp()`);
check("Nobody can call the trigger functions directly", !r.ok, r);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
