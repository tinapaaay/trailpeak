// Region shortcuts (TP-037): which region a typed place is in, and nothing guessed.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
const read = f => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const { REGIONS, regionsOf, tripRegions } = vm.runInNewContext(`${read("regions.js")};({ REGIONS, regionsOf, tripRegions })`);
const of = place => regionsOf(place).join("|");
const names = Object.values(REGIONS).flatMap(s => s.split(","));
assert.equal(Object.keys(REGIONS).length, 18, "the 18 official regions");
assert.deepEqual(names.filter((n, i) => names.indexOf(n) !== i), [], "no province in two regions");
for (const [region, list] of Object.entries(REGIONS)) for (const n of list.split(",")) assert.equal(of(`Town, ${n.toUpperCase()}`), region, n);
// Every mountain in the organizer's list and every sample trip has a region.
const places = [...read("organize.html").matchAll(/name: "[^"]+", place: "([^"]+)", masl/g)].map(m => m[1]);
assert.ok(places.length >= 6);
for (const p of places) assert.notEqual(of(p), "", p);
// Typed in different ways.
for (const [place, want] of [
  ["Nasugbu, Batangas", "Calabarzon"], ["  tanay ,rizal ", "Calabarzon"], ["Bauko, Mt. Province", "Cordillera"], ["Zambales", "Central Luzon"], ["Itogon, Benguet, Philippines", "Cordillera"],
  ["Rizal, Laguna", "Calabarzon"], ["Quezon, Nueva Ecija", "Central Luzon"], ["Bongao, Tawi-Tawi", "Bangsamoro"], ["Tanay, Rizal Province", "Calabarzon"],
  ["Kabayan, Benguet / Ifugao / Nueva Vizcaya", "Cordillera|Cagayan Valley"], ["Davao del Sur and North Cotabato", "Davao|Soccsksargen"],
  // Not a province, so no guess.
  ["", ""], [null, ""], ["Quezon City", ""], ["Rizalville", ""], ["Somewhere nice", ""], ["Benguet, near the market", ""], ["<b>Rizal</b>x", ""], ["constructor", ""], ["Town, toString", ""],
]) assert.equal(of(place), want, String(place));
assert.equal(tripRegions({ place: "Tanay, Rizal", peaks: [{ place: "Itogon, Benguet" }, { place: "Nasugbu, Batangas" }] }).join("|"), "Calabarzon|Cordillera", "every mountain on a twin hike, once");
assert.equal(tripRegions({ place: "Tanay, Rizal" }).join(), "Calabarzon", "no other mountains");
console.log(`Region checks passed (${names.length} province names).`);
