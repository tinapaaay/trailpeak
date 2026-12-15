// Cancelling a date cancels its bookings (TP-068): confirmed bookings and the organizer's outside
// bookings are cancelled, DPs are marked for refund, each joiner gets one update and the organizer
// one Activity line. Upgrades from main before this change (with a date already cancelled the old
// way), then runs the schema twice.
import { PGlite } from "@electric-sql/pglite";
import fs from "fs";
import { execFileSync } from "child_process";
import path from "path";
import { fileURLToPath } from "url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Upgrade base: main right before this change (after PR #130).
const base = execFileSync("git", ["show", "6f40b7c:supabase/schema.sql"], { cwd: root, encoding: "utf8" });
const current = fs.readFileSync(path.join(root, "supabase/schema.sql"), "utf8");
const db = new PGlite();
const A = "aaaaaaaa-0000-0000-0000-000000000001", J = "b0000000-0000-0000-0000-000000000001",
      K = "b0000000-0000-0000-0000-000000000002", L = "b0000000-0000-0000-0000-000000000003";
const D = "2099-03-06", D2 = "2099-03-13", D3 = "2099-03-20", OLD = "2099-02-27";
await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth; create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}'::jsonb);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated; grant execute on function auth.uid() to anon, authenticated;`);
let pass = 0, fail = 0;
const check = (n, c, d) => { c ? pass++ : fail++; console.log(`${c ? "PASS" : "FAIL"}  ${n}${c ? "" : "  -> " + JSON.stringify(d)}`); };
const q = async s => (await db.query(s)).rows;
const as = async (uid, sql, role = "authenticated") => { await db.exec(`select set_config('request.jwt.claim.sub','${uid || ""}',false); set role ${role};`);
  try { const r = await db.query(sql); return { ok: true, rows: r.rows, n: r.affectedRows }; } catch (e) { return { ok: false, err: e.message }; } finally { await db.exec("reset role"); } };
const must = async p => { const r = await p; if (!r.ok) throw new Error(r.err); return r.rows; };
const uuid = () => crypto.randomUUID();
const book = async (who, size, date) => (await must(as(who, `select (public.book_trip('a-trip','${date}',${size},'Cubao','2:00 AM','GCash','','',false,'[]'::jsonb,'{"name":"Mom","phone":"0917 123 4567"}'::jsonb)).ref`)))[0].ref;
const cancelDate = date => as(A, `update public.departures set status = 'cancelled' where trip_id = 'a-trip' and date = '${date}'`);
const row = async ref => (await q(`select status, refund_status, payment_status, note, dp from bookings where ref = '${ref}'`))[0];
const feed = async (who, ref) => (await as(who, `select kind, summary from public.joiner_activity where booking_ref = '${ref}' order by id`)).rows;
// Only the updates about the cancel (a paid joiner also has their earlier "DP received").
const cxFeed = async (who, ref) => (await feed(who, ref)).filter(x => x.kind === "date_cancelled" || x.kind === "cancelled");
const orgLines = async date => (await as(A, `select kind, summary, booking_ref from public.organizer_activity where date = '${date}' order by id`)).rows;
const addOutside = async (name, date = D) => (await must(as(A, `select id from public.add_outside_booking('${uuid()}','a-trip','${date}','${name}',1,'Cubao','2:00 AM','messenger',null)`)))[0].id;

// Old (deployed) schema: organizer, trip, dates, and a date cancelled the old way with a booking left confirmed.
await db.exec(base);
for (const u of [A, J, K, L]) await db.query(`insert into auth.users (id) values ($1)`, [u]);
await q(`select approve_organizer('${A}', p_approver => 'Test', p_checklist => '{"id_checked":true,"payout_matches":true,"track_record":true,"permits_known":true,"safety_plan":true,"pilot_rules":true}')`);
for (const [u, n] of [[J, "Ana Reyes"], [K, "Ben Cruz"], [L, "Cara Lim"]]) await q(`update profiles set name='${n}', phone='+63 917 000 0001' where id='${u}'`);
await must(as(A, `insert into public.trips (id, organizer_id, org_name, details) values ('a-trip','${A}','Org A','{"title":"Mt. Test","fee":1500,"dp":500}')`));
await must(as(A, `insert into public.departures (trip_id, date, capacity) values ('a-trip','${D}',20), ('a-trip','${D2}',20), ('a-trip','${D3}',20), ('a-trip','${OLD}',20)`));
const oldRef = await book(J, 1, OLD);
const oldOut = await addOutside("Old Outside", OLD);
await must(cancelDate(OLD));
check("Before this change: a cancelled date's booking stays confirmed (the bug)", (await row(oldRef)).status === "confirmed", await row(oldRef));
const oldFeed = (await feed(J, oldRef)).length, oldOrg = (await orgLines(OLD)).length;

await db.exec(current);
await db.exec(current);
let r = await row(oldRef);
check("Upgrade (run twice) cancels bookings left on dates cancelled earlier", r.status === "cancelled" && r.refund_status === "none", r);
check("...and outside bookings on them", (await q(`select status from outside_bookings where id = '${oldOut}'`))[0].status === "cancelled");
check("...without sending new updates (joiners were already told)", (await feed(J, oldRef)).length === oldFeed && (await orgLines(OLD)).length === oldOrg, { feed: await feed(J, oldRef), org: await orgLines(OLD) });
check("...and the cleanup step leaves no 'quiet' setting behind", (await q(`select coalesce(current_setting('trailpeak.date_cancel', true), '') v`))[0].v === "");

// One date with every kind of booking on it.
const paid = await book(J, 2, D);                  // DP sent and recorded in full
await must(as(J, `select public.send_dp_reference('${paid}','1012345678')`));
const dp = (await row(paid)).dp;
await must(as(A, `select id from public.record_dp_receipt('${uuid()}','${paid}',null,null,${dp},'GCash',now(),'Checked wallet')`));
const sent = await book(K, 1, D);                  // DP reference sent, not recorded yet
await must(as(K, `select public.send_dp_reference('${sent}','2012345678')`));
const unpaid = await book(L, 1, D);                // nothing paid
const selfCx = await book(K, 1, D);                // the joiner cancelled it themself
await must(as(K, `select public.cancel_booking('${selfCx}')`));
await q(`insert into bookings (ref, trip_id, date, user_id, size, pickup, pickup_time, dp, balance, wallet, wallet_number, status)
  values ('TP-EXPD','a-trip','${D}','${L}',1,'Cubao','2:00 AM',500,1000,'GCash','','expired')`);
const outPaid = await addOutside("Outside Paid");
await must(as(A, `select id from public.record_dp_receipt('${uuid()}',null,'${outPaid}',null,500,'Cash',now(),'Paid in person')`));
const outUnpaid = await addOutside("Outside Unpaid");
const other = await book(J, 1, D2);                // another date: untouched
check("Before cancelling, both refund flags are clear", (await row(paid)).refund_status === "none" && (await row(sent)).refund_status === "none");
const orgBefore = (await orgLines(D)).length;
const selfFeed = (await feed(K, selfCx)).length;

r = await cancelDate(D);
check("The organizer cancels the date", r.ok, r);
r = await row(paid);
check("Paid booking: cancelled, refund pending", r.status === "cancelled" && r.refund_status === "pending", r);
check("...and My trips' note says the DP comes back", /organizer cancelled this date/.test(r.note) && r.note.includes(`₱${dp.toLocaleString("en-US")} DP will be refunded`), r.note);
r = await row(sent);
check("Reference sent but not recorded: cancelled, refund pending (organizer checks it)", r.status === "cancelled" && r.refund_status === "pending" && /check the DP you sent/.test(r.note), r);
r = await row(unpaid);
check("Nothing paid: cancelled, no refund", r.status === "cancelled" && r.refund_status === "none" && /nothing is owed/.test(r.note), r);
r = await row(selfCx);
check("A booking the joiner already cancelled is left as it was", r.status === "cancelled" && !/organizer cancelled/.test(r.note || ""), r);
check("An expired booking stays expired", (await row("TP-EXPD")).status === "expired");
check("A booking on another date stays confirmed", (await row(other)).status === "confirmed");
r = await q(`select name, status, cancel_reason from outside_bookings where date = '${D}' order by name`);
check("Outside bookings on the date are cancelled, with the reason", r.length === 2 && r.every(o => o.status === "cancelled" && o.cancel_reason === "The organizer cancelled this date"), r);
r = await q(`select count(*)::int n from outside_booking_changes where outside_id in ('${outPaid}','${outUnpaid}') and action = 'cancel'`);
check("...each with a change record", r[0].n === 2, r);
r = await q(`select actor_role, reason, to_booking_status, to_refund_status from booking_state_history where booking_ref = '${paid}' order by id desc limit 1`);
check("The booking history says the organizer cancelled the date", r[0].actor_role === "organizer" && r[0].reason === "The organizer cancelled this date" && r[0].to_refund_status === "pending", r);
r = await q(`select public.seats_taken('a-trip','${D}') n`);
check("All seats on the date are released", Number(r[0].n) === 0, r);

// Exactly one update each.
let f = await cxFeed(J, paid);
check("Paid joiner: one update, saying the DP will be refunded", f.length === 1 && f[0].kind === "date_cancelled" && /DP will be refunded/.test(f[0].summary) && /Book another date/.test(f[0].summary), f);
f = await cxFeed(K, sent);
check("Reference-sent joiner: one update, the organizer will check the DP", f.length === 1 && /check the DP you sent/.test(f[0].summary), f);
f = await cxFeed(L, unpaid);
check("Unpaid joiner: one update, nothing is owed", f.length === 1 && /nothing is owed/.test(f[0].summary), f);
check("The joiner who cancelled earlier gets nothing new", (await feed(K, selfCx)).length === selfFeed);
f = (await orgLines(D)).slice(orgBefore);
check("Organizer: one Activity line for the whole date", f.length === 1 && f[0].kind === "cancelled" && f[0].booking_ref === null, f);
check("...with what to refund", /5 bookings cancelled\. Refund 2 recorded DPs\. Check 1 DP reference sent but not recorded/.test(f[0]?.summary), f[0]?.summary);

// Doing it again changes nothing; reopening is still refused.
await cancelDate(D);
check("Cancelling the date again adds nothing", (await orgLines(D)).length === orgBefore + 1 && (await cxFeed(J, paid)).length === 1, { org: (await orgLines(D)).length, orgBefore });
r = await as(A, `update public.departures set status = 'open' where trip_id = 'a-trip' and date = '${D}'`);
check("A cancelled date still can't be reopened", !r.ok, r);

// Only the database runs the cancel function.
r = await as(J, `select public.cancel_bookings_on_date('a-trip','${D2}')`);
check("A joiner can't call the cancel function", !r.ok && /permission denied/.test(r.err), r);
r = await as(A, `select public.cancel_bookings_on_date('a-trip','${D2}')`);
check("...nor can the organizer, except by cancelling the date", !r.ok && /permission denied/.test(r.err), r);
r = await as(J, `update public.departures set status = 'cancelled' where trip_id = 'a-trip' and date = '${D2}'`);
check("A joiner can't cancel a date", (await row(other)).status === "confirmed", r);

// If writing an update fails, the cancel still happens (TP-066).
const d3 = await book(J, 1, D3);
await q(`alter table joiner_activity add constraint tp068_block check (date <> '${D3}') not valid`);
await q(`alter table organizer_activity add constraint tp068_block check (date is null or date <> '${D3}') not valid`);
r = await cancelDate(D3);
check("A failing update doesn't stop the date cancel", r.ok && (await row(d3)).status === "cancelled", r);
await db.exec(`alter table joiner_activity drop constraint tp068_block; alter table organizer_activity drop constraint tp068_block`);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
