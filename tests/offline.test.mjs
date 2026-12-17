// Offline joiner list helpers in auth.js (TP-064, ADR-018): saved per account, only upcoming
// dates, dropped the day after the trip even with no signal, and cleared on sign-out.
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const code = fs.readFileSync(new URL("../auth.js", import.meta.url), "utf8");
const KEY = "trailpeak.offline-joiners.v1";
let pass = 0;
const ok = (name, fn) => { fn(); pass++; console.log("ok  ", name); };

function load(today) {
  const store = new Map();
  const localStorage = { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k),
    key: i => [...store.keys()][i] ?? null, get length() { return store.size; } };
  // Manila "today" is UTC+8: pick a clock time that lands on the wanted date.
  const RealDate = Date, fixed = new RealDate(today + "T04:00:00Z").getTime();
  class FakeDate extends RealDate { constructor(...a) { super(...(a.length ? a : [fixed])); } static now() { return fixed; } }
  const document = { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, documentElement: { classList: { add() {}, remove() {}, toggle() {} } } };
  const ctx = { document, window: { addEventListener() {} }, location: { href: "", search: "", pathname: "" }, localStorage, Date: FakeDate, console, JSON, Math, Number, String, Array, Object, Intl };
  vm.createContext(ctx);
  vm.runInContext(code + "\n;globalThis.__t = { saveOfflineJoiners, loadOfflineJoiners, clearLocalAccount };", ctx);
  return { ...ctx.__t, store };
}
const date = (d, name = "Ana") => ({ trip: { id: "t1", title: "Mt. Batulao", meet: "2:00 AM" }, date: d, bookings: [{ name, size: 1 }] });

ok("Only today and later dates are saved", () => {
  const t = load("2026-12-20");
  t.saveOfflineJoiners("org-1", [date("2026-12-19"), date("2026-12-20"), date("2026-12-27")]);
  assert.deepEqual(JSON.parse(t.store.get(KEY)).dates.map(d => d.date), ["2026-12-20", "2026-12-27"]);
});
ok("Saving replaces the whole copy, so deleted details disappear", () => {
  const t = load("2026-12-20");
  t.saveOfflineJoiners("org-1", [date("2026-12-27", "Ana")]);
  t.saveOfflineJoiners("org-1", [date("2026-12-27", "Ben")]);
  assert.equal(t.loadOfflineJoiners("org-1").dates[0].bookings[0].name, "Ben");
});
ok("Nothing upcoming: no copy is kept", () => {
  const t = load("2026-12-20");
  t.saveOfflineJoiners("org-1", [date("2026-12-27")]);
  t.saveOfflineJoiners("org-1", []);
  assert.equal(t.store.has(KEY), false);
});
ok("Another account on the same phone can't read it", () => {
  const t = load("2026-12-20");
  t.saveOfflineJoiners("org-1", [date("2026-12-27")]);
  assert.equal(t.loadOfflineJoiners("org-2"), null);
  assert.equal(t.loadOfflineJoiners(null), null);
});
ok("A date stays the day after the trip, then is dropped with no signal", () => {
  const t = load("2026-12-20");
  t.saveOfflineJoiners("org-1", [date("2026-12-20"), date("2026-12-27")], 123);
  const later = load("2026-12-22");
  later.store.set(KEY, t.store.get(KEY));
  const read = later.loadOfflineJoiners("org-1");
  assert.deepEqual(read.dates.map(d => d.date), ["2026-12-27"]);
  assert.equal(read.savedAt, 123);
  assert.deepEqual(JSON.parse(later.store.get(KEY)).dates.map(d => d.date), ["2026-12-27"], "the old date is deleted from the phone, not just hidden");
  const dayAfter = load("2026-12-21");
  dayAfter.store.set(KEY, t.store.get(KEY));
  assert.deepEqual(dayAfter.loadOfflineJoiners("org-1").dates.map(d => d.date), ["2026-12-20", "2026-12-27"]);
});
ok("Every date past: the copy is deleted", () => {
  const t = load("2026-12-20");
  t.saveOfflineJoiners("org-1", [date("2026-12-20")]);
  const later = load("2026-12-25");
  later.store.set(KEY, t.store.get(KEY));
  assert.equal(later.loadOfflineJoiners("org-1"), null);
  assert.equal(later.store.has(KEY), false);
});
ok("A broken saved copy is ignored", () => {
  const t = load("2026-12-20");
  t.store.set(KEY, "{not json");
  assert.equal(t.loadOfflineJoiners("org-1"), null);
});
ok("Sign-out (clearLocalAccount) deletes it and keeps unrelated settings", () => {
  const t = load("2026-12-20");
  t.saveOfflineJoiners("org-1", [date("2026-12-27")]);
  t.store.set("trailpeak.install-hint", "dismissed");
  t.clearLocalAccount();
  assert.equal(t.store.has(KEY), false);
  assert.equal(t.store.get("trailpeak.install-hint"), "dismissed");
});
console.log(`\n${pass} passed`);
