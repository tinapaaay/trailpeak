// Pick-ups near you (TP-038): distances, and which meeting point a typed pick-up means.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
const read = f => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const code = read("nearby.js"), html = read("index.html"), at = html.indexOf("function atPickup(");
const { kmBetween, nearestPickups, kmText, atPickup, NEAR_PLACES, NEAR_AREAS } = vm.runInNewContext(
  `${code}\n${html.slice(at, html.indexOf("\n}\n", at) + 2)}\n;({ kmBetween, nearestPickups, kmText, atPickup, NEAR_PLACES, NEAR_AREAS })`);
assert.equal(kmBetween([14.6, 121], [14.6, 121]), 0);
assert.ok(Math.abs(kmBetween([14, 121], [15, 121]) - 111.2) < 0.1, "one degree of latitude is about 111.2 km");
assert.ok(Math.abs(kmBetween([0, 0], [0, 1]) - 111.2) < 0.1, "one degree of longitude at the equator too");
for (const [name, [lat, lon]] of [...Object.entries(NEAR_PLACES), ...Object.entries(NEAR_AREAS)]) assert.ok(lat > 13.5 && lat < 15 && lon > 120.7 && lon < 121.3, `${name} is in or near Metro Manila`);
const r = nearestPickups(NEAR_AREAS.Manila, ["Alabang", "cubao, near the bus terminals", "Kanto ni Mang Jun", "Makati Avenue", "SM Mall of Asia"], atPickup);
assert.equal(r.near.map(n => n.name).join("|"), "SM Mall of Asia|cubao, near the bus terminals|Alabang");
assert.equal(r.unknown.join("|"), "Kanto ni Mang Jun|Makati Avenue", "no guess for a place we don't know");
assert.equal(kmText(0.4), "less than 1 km"); assert.equal(kmText(7.6), "about 8 km");
assert.ok(!/localStorage|sessionStorage|fetch\(|TP\.|console\./.test(code), "nearby.js never stores, sends or logs");
console.log("Nearby pick-up checks passed.");
