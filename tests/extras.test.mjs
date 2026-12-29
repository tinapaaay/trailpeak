// TP-045 (#50): several mountains on one trip, and optional paid extras. Upgrades from 0003 with
// bookings already there, then checks closures on every mountain, the price of extras, seats and access.
import assert from "node:assert/strict";
import fs from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { migrate } from "./migrations.mjs";

let pass = 0, fail = 0;
const check = (n, c, d) => { c ? pass++ : fail++; console.log(`${c ? "PASS" : "FAIL"}  ${n}${c ? "" : "  -> " + JSON.stringify(d)}`); };

// ---- How pages read a trip (api.js)
const api = fs.readFileSync(new URL("../api.js", import.meta.url), "utf8");
const from = api.indexOf("const levelOf"), to = api.indexOf("TP.applyTo =");
const { tpCleanDetails } = new Function(`const TRIP_TAGS = []; ${api.slice(api.indexOf("const TP_NUM_FIELDS"), from).replace(/\n\/\/.*$/s, "")}
  function tpCleanTrack() { return null; } ${api.slice(from, to)}; return { tpCleanDetails };`)();
const base = { title: "Mt. Batulao", place: "Nasugbu, Batangas", masl: 811, score: 4, level: "moderate", fee: 1500, dp: 500, gallery: [], pickups: [], reviewList: [] };
const peak = (title, masl, score) => ({ title, place: "Batangas", masl, score });
let t = tpCleanDetails({ ...base, peaks: [peak("Mt. Talamitam", 630, 3), peak("Mt. Hard", 700, 7)] });
check("Every mountain is in the name", t.title === "Mt. Batulao + Mt. Talamitam + Mt. Hard" && t.mainTitle === "Mt. Batulao", t.title);
check("The highest height and the hardest difficulty count for search", t.masl === 811 && t.score === 7 && t.level === "hard" && t.mainScore === 4, t);
t = tpCleanDetails({ ...base, extras: [{ name: "Very hard side trip 9/9", price: 300, score: 9, level: "expert" }] });
check("An extra never changes the difficulty", t.score === 4 && t.level === "moderate" && t.title === "Mt. Batulao", t);
t = tpCleanDetails(base);
check("A trip saved before this reads as before", t.title === "Mt. Batulao" && !t.peaks.length && !t.extras.length && t.level === "moderate");
t = tpCleanDetails({ ...base, peaks: ["x", null, { title: "", masl: 1, score: 1 }, { title: "No height", score: 3 }, peak("Bad", 500, 12)], extras: [null, { name: "Free", price: 0 }, { name: "Cents", price: 1.5 }, { name: "Text", price: "<b>" }, { name: "Tent", price: 200 }, { name: "tent", price: 5 }] });
check("Broken mountains and extras are dropped", !t.peaks.length && assert.deepEqual(t.extras, [{ name: "Tent", price: 200 }]) === undefined, t.extras);

// ---- The database
const O = "aaaaaaaa-0000-0000-0000-000000000001", J = "b0000000-0000-0000-0000-000000000001", K = "b0000000-0000-0000-0000-000000000002";
const db = new PGlite();
await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth; create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}'::jsonb);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated; grant execute on function auth.uid() to anon, authenticated;`);
await migrate(db, { upTo: "0003" });
const q = async (s, a) => (await db.query(s, a)).rows;
const as = async (uid, s, a) => {
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [uid || ""]); await db.exec(`set role ${uid ? "authenticated" : "anon"}`);
  try { return { rows: (await db.query(s, a)).rows }; } catch (e) { return { err: e.message }; } finally { await db.exec("reset role"); }
};
const day = n => new Date(Date.now() + 8 * 3600e3 + n * 864e5).toISOString().slice(0, 10);
const [D1, D2] = [20, 30].map(day);
for (const u of [O, J, K]) await q("insert into auth.users (id) values ($1)", [u]);
await q(`select approve_organizer($1, p_approver => 'Test', p_checklist => '{"id_checked":true,"payout_matches":true,"track_record":true,"permits_known":true,"safety_plan":true,"pilot_rules":true}')`, [O]);
await q("update profiles set name = 'Ana Reyes' where id = $1", [J]);
const EXTRAS = [{ name: "Side trip", price: 300 }, { name: "Tent", price: 250 }];
const trip = async (id, details) => {
  await q("insert into trips (id, organizer_id, org_name, details, status) values ($1, $2, 'Org', $3, 'published')", [id, O, JSON.stringify({ fee: 1500, dp: 500, ...details })]);
  for (const d of [D1, D2]) await q("insert into departures (trip_id, date, capacity) values ($1, $2, 6)", [id, d]);
};
await trip("twin", { title: "Mt. Batulao", peaks: [{ title: "Mt. Talamitam" }], extras: EXTRAS });
await trip("solo", { title: "Mt. Batulao" });
await trip("odd", { title: "Mt. Odd", peaks: "Mt. Talamitam", extras: "free" });
const EM = `'{"name":"Mom","phone":"0917 000 0000"}'::jsonb`;
const before = await as(J, `select * from book_trip('solo', $1, 2, 'Cubao', '2 AM', 'GCash', '', '', false, '[]'::jsonb, ${EM})`, [D1]);
await migrate(db);
const kept = (await q("select * from bookings"))[0];
check("Bookings from before keep their amounts and have no extras", kept.dp === 1000 && kept.balance === 2000 && kept.extras_total === 0 && !kept.extras.length && kept.ref === before.rows[0].ref, kept);

const book = (who, tr, d, size, extras, req = null) => as(who, `select * from book_trip(p_trip => $1, p_date => $2, p_size => $3, p_pickup => 'Cubao', p_pickup_time => '2 AM', p_wallet => 'GCash', p_wallet_number => '', p_names => '', p_listed => false,
  p_companions => '[]'::jsonb, p_emergency => ${EM}, p_request => $4${extras === undefined ? "" : ", p_extras => $5::jsonb"})`, [tr, d, size, req, ...(extras === undefined ? [] : [JSON.stringify(extras)])]);
const pick = (i, qty, over = {}) => ({ ...EXTRAS[i], qty, ...over });

const plain = await book(K, "solo", D1, 1);
check("A page from before the change still books", plain.rows?.[0].extras_total === 0, plain);
const id = crypto.randomUUID();
const b = (await book(J, "twin", D1, 3, [pick(0, 2), pick(1, 1), pick(1, 0, { name: "Not offered" })], id)).rows?.[0];
check("The database adds up the extras: 2 × 300 + 1 × 250", b?.extras_total === 850 && b.extras.length === 2 && b.extras[0].qty === 2, b);
check("The DP and the event fee balance don't change", b?.dp === 1500 && b.balance === 3000, b);
check("Extras take no seats", (await q("select slots_left('twin', $1) n", [D1]))[0].n === 3);
const again = await book(J, "twin", D1, 3, [pick(0, 2), pick(1, 1)], id);
check("A retry returns the same booking, charged once", again.rows?.[0].ref === b.ref && again.rows[0].extras_total === 850, again);

for (const [name, extras, re] of [
  ["a lower price than the trip's", [pick(0, 1, { price: 1 })], /changed this trip's extras/], ["an extra the trip doesn't have", [{ name: "Helicopter", price: 5, qty: 1 }], /changed this trip's extras/],
  ["more of an extra than joiners", [pick(0, 3)], /once per joiner/], ["a negative number", [pick(0, -1)], /once per joiner/], ["half an extra", [pick(0, 0.5)], /once per joiner/],
  ["the same extra twice", [pick(0, 1), pick(0, 1)], /changed this trip's extras/], ["something that isn't a list", { name: "Side trip" }, /Reload/]]) {
  const r = await book(J, "twin", D2, 2, extras); check(`Refused: ${name}`, re.test(r.err || ""), r);
}
check("A refused booking holds no seat", (await q("select slots_left('twin', $1) n", [D2]))[0].n === 6);
check("A trip whose extras are broken still books, without extras", !!(await book(J, "odd", D1, 1, [])).rows && /changed/.test((await book(J, "odd", D1, 1, [pick(0, 1)])).err || ""));

await q(`update trips set details = jsonb_set(details, '{extras,0,price}', '999') where id = 'twin'`);
check("A price changed later leaves the booking alone", (await q("select extras_total n from bookings where ref = $1", [b.ref]))[0].n === 850);
check("A joiner who saw the old price is told, not charged the new one", /changed this trip's extras/.test((await book(J, "twin", D2, 1, [pick(0, 1)])).err || ""));
const mv = await as(J, "select * from move_booking($1, $2)", [b.ref, D2]);
check("Moving the date keeps the extras", mv.rows?.[0].extras_total === 850, mv);

const list = await as(O, "select ref, extras, extras_total from organizer_bookings() where ref = $1", [b.ref]);
check("The organizer sees the extras on their own trip", list.rows?.[0].extras_total === 850 && list.rows[0].extras[0].name === "Side trip", list);
check("Another account sees nothing of it", !(await as(K, "select * from bookings where ref = $1", [b.ref])).rows.length && !(await as(K, "select * from organizer_bookings()")).rows.length);
check("Nobody can write extras straight into a booking", /permission denied/.test((await as(J, "update bookings set extras_total = 0 where ref = $1", [b.ref])).err || ""));
check("Signed-out visitors can't book", !!(await book(null, "twin", D2, 1, [])).err);
check("The helpers aren't open to pages", /permission denied/.test((await as(J, "select price_extras('[]', '[]', 1)")).err || "") && /permission denied/.test((await as(J, "select closure_covers_trip('x', '{}')")).err || ""));

// The organizer releases two unnamed slots of three (TP-016): one joiner is left.
await q("update app_settings set value = 400 where key = 'details_due_days'");
const cut = await as(O, "select * from release_overdue_booking($1, 'No names', false)", [b.ref]);
check("Fewer joiners: extras shrink with the booking", cut.rows?.[0].size === 1 && cut.rows[0].extras_total === 550 && cut.rows[0].balance === 1000, cut);
await q("update app_settings set value = 3 where key = 'details_due_days'");

// A closure on either mountain
const close = async m => q("select result, trip, date::text from close_mountain($1, $2, $2, 'Park page', 'Tin')", [m, D1]);
const c = await close("Mt. Talamitam");
check("Closing the second mountain closes the trip's date", c.length === 1 && c[0].result === "closed", c);
const shut = await book(K, "twin", D1, 1, []);
check("That date can't be booked, and says which mountain", /Talamitam/.test(shut.err || ""), shut);
check("Pages see it as closed", (await as(null, "select trip_id, mountain from closed_departures()")).rows.map(r => r.trip_id + r.mountain).join() === "twinMt. Talamitam");
check("A trip without that mountain stays open", !!(await book(K, "solo", D1, 1)).rows);
await close("Mt. Batulao");
check("Closing the main mountain closes both trips", (await as(null, "select distinct trip_id from closed_departures()")).rows.length === 2);
check("A similar name on an added mountain is listed, not closed", (await q("select result from close_mountain('Mt. Talamitam South', $1, $1, 'Park page', 'Tin')", [D2])).some(r => /NOT closed/.test(r.result)));
await db.close();

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
