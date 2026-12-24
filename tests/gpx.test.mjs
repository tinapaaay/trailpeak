// Trail recordings (TP-036): climb, simplifying, what a loaded trip may contain, and the download.
// Reading a GPX file needs a browser: see "GPX" in e2e/states.e2e.mjs.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
const read = f => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const api = read("api.js"), at = api.indexOf("function tpCleanTrack(");
const { metersBetween, climbOf, thin, trackToGpx, trackHtml, tpCleanTrack } = vm.runInNewContext(
  `${read("gpx.js")}\n${api.slice(at, api.indexOf("\n}\n", at) + 2)}\n;({ metersBetween, climbOf, thin, trackToGpx, trackHtml, tpCleanTrack })`);
assert.ok(Math.abs(metersBetween([14, 121], [15, 121]) - 111195) < 60, "one degree of latitude");
assert.equal(climbOf([100, 102, 99, 103, 100]), 0, "wobble isn't climb");
assert.equal(climbOf([100, 200, 150, 300]), 250, "two climbs with a dip between");
assert.equal(climbOf([100, 104, 101, 106, 103, 110, 90, 92]), 10, "small dips on the way up aren't counted twice");
// 2,000 points up and down one straight line: the summit survives though the line never bends.
const line = Array.from({ length: 2001 }, (_, i) => [14 + i / 1e5, 121, i <= 1000 ? 100 + i / 2 : 1100 - i / 2, i * 0.0011]);
const small = thin(line, 5);
assert.ok(small.length < 10 && small.some(p => p[2] === 600), `summit kept in ${small.length} points`);
assert.deepEqual([small[0], small.at(-1)], [line[0], line.at(-1)], "both ends kept");

const good = { points: [[14, 121, 100, 0], [14.01, 121, 300, 1.1], [14.02, 121, 200, 2.2]], breaks: [], km: 2.2, gain: 200, high: 300, low: 100, recorded: "2026-12-01", added: "2026-12-24" };
assert.equal(JSON.stringify(tpCleanTrack(good)), JSON.stringify(good), "a good track is unchanged");
const bad = "<img src=x onerror=alert(1)>";
for (const [why, t] of Object.entries({ nothing: null, text: bad, "no points": { ...good, points: [] }, "text as a position": { ...good, points: [[bad, 121, 1, 0], good.points[1]] },
  "outside the country": { ...good, points: [[48, 2, 1, 0], good.points[1]] }, "distance going back": { ...good, points: [good.points[1], good.points[0]] }, "text as distance": { ...good, km: bad },
  "too many points": { ...good, points: Array(401).fill(good.points[0]) } })) assert.equal(tpCleanTrack(t), null, why);
const flat = tpCleanTrack({ ...good, gain: bad, recorded: bad, added: "2026-99-99", breaks: [bad, 0, 2, 2, 9] });
assert.equal(JSON.stringify([flat.gain, flat.high, flat.points[0][2], flat.recorded, flat.added, flat.breaks]), "[null,null,null,null,null,[2]]", "without good totals no height is shown");
assert.ok(!/MASL|trk-chart/.test(trackHtml(flat)), "no height chart or height numbers without heights");
assert.ok(/Total climb/.test(trackHtml(good)) && !/NaN|undefined/.test(trackHtml(good) + trackHtml(flat)));
const file = trackToGpx({ ...good, breaks: [2] }, 'A & B <script>"', bad);
assert.ok(file.includes("A &amp; B &lt;script&gt;&quot;") && !file.includes("<script") && !file.includes("<img"), "typed text is escaped");
assert.equal((file.match(/<trkseg>/g) || []).length, 2); assert.equal((file.match(/<ele>/g) || []).length, 3);
assert.ok(!trackToGpx(flat, "x", "y").includes("<ele>"), "no invented heights in the download");
console.log("Trail recording checks passed.");
