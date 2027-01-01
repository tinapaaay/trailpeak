// Messages the database writes for joiners have Filipino too (TP-046, ADR-021): booking errors, the note on
// a booking and the updates in My trips. They are read from schema.sql, so a new or reworded one fails here.
import { readFileSync } from "node:fs";
import vm from "node:vm";
const read = f => readFileSync(new URL("../" + f, import.meta.url), "utf8");
const T = vm.runInNewContext(["lang.js", "lang-fil.js"].map(read).join("\n") + ";TpLang", { localStorage: { getItem: () => "fil" } });
const sql = read("supabase/schema.sql");
let pass = 0; const failed = [];
const check = (name, ok) => { if (ok) pass++; else { failed.push(name); console.log(`FAIL  ${name}`); } };

const bodies = new Map();
for (const part of sql.split(/^-- Name: /m)) {
  const m = /^(\w+)\(.*Type: FUNCTION;/.exec(part);
  if (m) bodies.set(m[1], (bodies.get(m[1]) ?? "") + part.replace(/^CREATE FUNCTION public\.\w+/m, ""));
}

// Errors: everything a joiner's own actions can run into, including the functions and triggers those call.
const START = ["book_trip", "move_booking", "cancel_booking", "send_dp_reference", "update_booking_details", "add_review", "set_slot_alert", "stop_slot_alert",
  "my_booking_contacts", "guard_booking_trip", "guard_mountain_closure", "fit_booking_extras"];
const todo = [...START], seen = new Set();
while (todo.length) {
  const fn = todo.pop(); if (seen.has(fn)) continue; seen.add(fn);
  check(`${fn} is in schema.sql`, bodies.has(fn));
  for (const m of (bodies.get(fn) ?? "").matchAll(/public\.(\w+)\s*\(/g)) if (bodies.has(m[1])) todo.push(m[1]);
}
for (const fn of seen) for (const m of (bodies.get(fn) ?? "").matchAll(/raise exception '((?:[^']|'')*)'/gi)) {
  const text = m[1].replace(/''/g, "'");
  check(`${fn}: ${text}`, ["7", "Ana"].some(v => T.say(text.replace(/%/g, v))));   // % is a number or a word
}

// Notes and updates are put together from pieces. {…} marks a value; the words around it must still be in
// schema.sql, so rewording one there fails here until this list and the Filipino follow.
const MESSAGES = [
  "You cancelled this booking. The organizer was told and your slot was released.",
  "Moved from {Tue, Jun 27}. The organizer was told.",
  "Rebooked by the organizer after the hold expired.",
  "The organizer cancelled this date{. }Your ₱{1,500} DP will be refunded: the organizer sends it back.",
  "The organizer cancelled this date{. }The organizer will check the DP you sent and refund it.",
  "The organizer cancelled this date{. }You hadn't paid a DP, so nothing is owed.",
  "Released by the organizer: joiner details weren't complete by {Tue, Jun 27}. Reason: {no names}. Any DP refund follows the trip's policy.",
  "The organizer released {1} unnamed {slot}: names weren't in by {Tue, Jun 27}. Reason: {no names}. Any DP refund follows the trip's policy.",
  "The organizer released {3} unnamed {slots}: names weren't in by {Tue, Jun 27}. Reason: {no names}. Any DP refund follows the trip's policy.",
  "The organizer cancelled {Mt. Pulag, Tue, Jun 27}. Your booking is cancelled{ }and your ₱{1,500} DP will be refunded: the organizer sends it back.{ }Book another date anytime.",
  "The organizer cancelled {Mt. Pulag, Tue, Jun 27}. Your booking is cancelled{. }The organizer will check the DP you sent and refund it.{ }Book another date anytime.",
  "The organizer cancelled {Mt. Pulag, Tue, Jun 27}. Your booking is cancelled{. }You hadn't paid a DP, so nothing is owed.{ }Book another date anytime.",
  "Your hold on {Mt. Pulag, Tue, Jun 27} expired: no DP reference by the deadline, so your {slot was} released. If you already paid, contact the organizer.",
  "Your hold on {Mt. Pulag, Tue, Jun 27} expired: no DP reference by the deadline, so your {slots were} released. If you already paid, contact the organizer.",
  "The organizer rebooked you on {Mt. Pulag, Tue, Jun 27}. Your slots are held again.",
  "The organizer released your booking on {Mt. Pulag, Tue, Jun 27} because joiner details were missing.",
  "The organizer released the unnamed slots in your booking on {Mt. Pulag, Tue, Jun 27}. You now have {1} slot.",
  "The organizer released the unnamed slots in your booking on {Mt. Pulag, Tue, Jun 27}. You now have {3} slots.",
  "Joiner details for {Mt. Pulag, Tue, Jun 27} are overdue: add {2 joiners' names} in My trips, or the organizer may release the slots.",
  "Your booking on {Mt. Pulag, Tue, Jun 27} was cancelled. Contact the organizer if you didn't expect this.",
  "Your booking on {Mt. Pulag} moved from {Tue, Jun 27} to {Wed, Jun 28}.",
  "The organizer corrected your DP record for {Mt. Pulag, Tue, Jun 27}: no DP recorded now.",
  "DP received: the organizer recorded your ₱{500} DP for {Mt. Pulag, Tue, Jun 27}.",
  "The organizer recorded ₱{500} of your ₱{1,000} DP for {Mt. Pulag, Tue, Jun 27}.",
  "Slots opened on {Mt. Pulag + Mt. Ugo}, {Tue, Jun 27}: {3} left, and you asked for {2}. This alert doesn't hold them, so reserve soon.",
];
const plain = sql.replace(/''/g, "'");
for (const m of MESSAGES) {
  check(`Filipino: ${m}`, T.say(m.replace(/[{}]/g, "")));
  for (const piece of m.split(/\{[^}]*\}/)) if (/[a-z]{2}/i.test(piece)) check(`still the database's words: "${piece.trim()}"`, plain.includes(piece.trim()));
}
console.log(`\n${pass} passed, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
