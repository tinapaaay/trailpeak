// Trail recordings (TP-036, ADR-020): reads an organizer's GPX file in the browser, checks it, and keeps
// a small version of the route in the trip's details. The file itself is never uploaded.
// A stored track: { points: [[lat, lon, meters or null, km from the start]], breaks: [index…], km, gain,
// high, low, recorded, added }. `breaks` are the points where a new segment starts (recording was paused).
const GPX_MAX_BYTES = 10 * 1024 * 1024, GPX_MAX_POINTS = 100000, TRACK_POINTS = 300;
const metersBetween = ([a, b], [c, d]) => {
  const r = Math.PI / 180, h = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2;
  return 12742000 * Math.asin(Math.min(1, Math.sqrt(h)));
};
// Climb: the sum of each rise from its lowest to its highest point. A rise ends when the height drops
// 5 m from its top, and rises under 5 m don't count, so the wobble in every recording doesn't add up.
function climbOf(heights) {
  let gain = 0, low = heights[0], top = heights[0];
  const close = () => { if (top - low >= 5) gain += top - low; };
  for (const h of heights) {
    if (h > top) top = h;
    else if (top - h >= 5 && top - low >= 5) { close(); low = top = h; }
    else if (h < low) low = top = h;
  }
  close();
  return Math.round(gain);
}
// Fewer points, same shape (the Ramer–Douglas–Peucker method): drop a point when the line between its
// neighbors passes within `tol` meters of it, sideways and in height, so summits are always kept.
function thin(pts, tol) {
  const keep = new Uint8Array(pts.length), stack = [[0, pts.length - 1]]; keep[0] = keep[pts.length - 1] = 1;
  while (stack.length) {
    const [i, j] = stack.pop(), a = pts[i], b = pts[j], kx = 111320 * Math.cos(a[0] * Math.PI / 180), ky = 110574;
    const bx = (b[1] - a[1]) * kx, by = (b[0] - a[0]) * ky, len2 = bx * bx + by * by, run = b[3] - a[3];
    let worst = 0, at = -1;
    for (let k = i + 1; k < j; k++) {
      const p = pts[k], px = (p[1] - a[1]) * kx, py = (p[0] - a[0]) * ky, s = len2 ? Math.max(0, Math.min(1, (px * bx + py * by) / len2)) : 0;
      let off = Math.hypot(px - s * bx, py - s * by);
      if (p[2] !== null && a[2] !== null && b[2] !== null) off = Math.max(off, Math.abs(p[2] - a[2] - (run ? (p[3] - a[3]) / run : 0) * (b[2] - a[2])));
      if (off > worst) { worst = off; at = k; }
    }
    if (worst > tol) { keep[at] = 1; stack.push([i, at], [at, j]); }
  }
  return pts.filter((_, i) => keep[i]);
}
// GPX text -> { track, notes } or { error }. Nothing is guessed: with any height missing, no heights are kept.
function readGpx(text, today) {
  const no = error => ({ error });
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) return no("This file has parts a GPX recording doesn't need, so it wasn't opened. Export it again from your app.");
  const xml = new DOMParser().parseFromString(text, "application/xml");
  if (xml.getElementsByTagName("parsererror").length || xml.documentElement?.localName !== "gpx") return no("This isn't a GPX file we can read. Export the recording as GPX from your app, for example Strava, Garmin or Gaia GPS.");
  const all = (el, name) => [...el.getElementsByTagNameNS("*", name)];
  let parts = all(xml, "trkseg").map(s => all(s, "trkpt")).filter(p => p.length > 1);
  if (!parts.length) parts = all(xml, "rte").map(r => all(r, "rtept")).filter(p => p.length > 1);
  const count = parts.reduce((n, p) => n + p.length, 0);
  if (count < 10) return no("This file has no recorded route in it, only places or too few points.");
  if (count > GPX_MAX_POINTS) return no("This recording has too many points. Export a shorter one or a simplified copy.");
  let km = 0, jump = 0, missing = 0; const segs = [];
  for (const part of parts) {
    const seg = []; let from = null;   // the last place that counted toward the distance
    for (const el of part) {
      const lat = parseFloat(el.getAttribute("lat")), lon = parseFloat(el.getAttribute("lon"));
      if (!(lat > 4 && lat < 22 && lon > 116 && lon < 127)) return no("Some of this route is outside the Philippines, or its positions are damaged.");
      const raw = [...el.children].find(c => c.localName === "ele")?.textContent.trim(), ele = raw ? Number(raw) : NaN;
      const ok = Number.isFinite(ele) && ele > -100 && ele < 3500; if (!ok) missing++;
      const last = seg[seg.length - 1];
      if (last) jump = Math.max(jump, metersBetween(last, [lat, lon]));
      // GPS wobbles by a few meters even when you stand still, so only moves of 5 m or more add distance.
      const m = from ? metersBetween(from, [lat, lon]) : 0;
      if (!from) from = [lat, lon]; else if (m >= 5) { km += m / 1000; from = [lat, lon]; }
      seg.push([lat, lon, ok ? ele : null, km]);
    }
    segs.push(seg);
  }
  if (km < 0.5) return no("This route is shorter than 500 m. Check that it's the right recording.");
  if (km > 150) return no("This route is longer than 150 km. Check that it's only the hike, without the drive.");
  const heights = segs.flat().map(p => p[2]), noHeights = missing > 0 || heights.every(h => h === heights[0]);
  if (noHeights) segs.forEach(s => s.forEach(p => { p[2] = null; }));
  if (segs.length > 60) return no("This recording is in too many pieces. Export one hike at a time.");
  let tol = 2, small = segs;
  do { small = segs.map(s => thin(s, tol)); tol *= 1.5; } while (small.flat().length > TRACK_POINTS && tol < 1e5);
  const breaks = []; let n = 0; for (const s of small.slice(0, -1)) breaks.push(n += s.length);
  const when = all(xml, "trkpt").map(p => [...p.children].find(c => c.localName === "time")?.textContent).find(Boolean), date = when && new Date(when);
  const recorded = date && !Number.isNaN(date.getTime()) ? new Date(date.getTime() + 8 * 36e5).toISOString().slice(0, 10) : null;   // the date in Manila; times of day aren't kept
  const round = (v, d) => Number(v.toFixed(d));
  const track = { points: small.flat().map(p => [round(p[0], 5), round(p[1], 5), p[2] === null ? null : Math.round(p[2]), round(p[3], 2)]), breaks, km: round(km, 1),
    gain: noHeights ? null : segs.reduce((sum, s) => sum + climbOf(s.map(p => p[2])), 0),
    high: noHeights ? null : Math.round(heights.reduce((a, b) => Math.max(a, b))), low: noHeights ? null : Math.round(heights.reduce((a, b) => Math.min(a, b))),
    recorded: recorded && recorded >= "2000-01-01" && recorded <= today ? recorded : null, added: today };
  const notes = [];
  if (noHeights) notes.push("Some or all points have no height, so no climb or height chart is shown.");
  if (jump > 1000) notes.push(`There's a jump of ${(jump / 1000).toFixed(1)} km with no points in between. Check that the route looks right.`);
  return { track, notes };
}
const trackParts = t => { const cuts = [0, ...t.breaks, t.points.length]; return cuts.slice(1).map((end, i) => t.points.slice(cuts[i], end)); };
// The route and heights, drawn the same way in the form's preview and on the trip page. Only numbers
// from tpCleanTrack() go in, so there's no typed text here.
function trackHtml(t) {
  const m = n => n.toLocaleString("en-US"), parts = trackParts(t);
  const lats = t.points.map(p => p[0]), lons = t.points.map(p => p[1]), top = Math.max(...lats), left = Math.min(...lons);
  const kx = Math.cos(top * Math.PI / 180), w = (Math.max(...lons) - left) * kx || 1e-6, h = top - Math.min(...lats) || 1e-6, size = 100 / Math.max(w, h);
  const xy = p => `${((p[1] - left) * kx * size + 6 + (100 - w * size) / 2).toFixed(1)} ${((top - p[0]) * size + 6 + (100 - h * size) / 2).toFixed(1)}`;
  const [sx, sy] = xy(t.points[0]).split(" "), [ex, ey] = xy(t.points.at(-1)).split(" ");
  const loop = metersBetween(t.points[0], t.points.at(-1)) < 300;
  const stats = [["Distance", `${t.km} km`], ...(t.gain === null ? [] : [["Total climb", `${m(t.gain)} m`], ["Highest", `${m(t.high)} MASL`], ["Lowest", `${m(t.low)} MASL`]])];
  let chart = "";
  if (t.gain !== null) {
    const step = t.high - t.low > 400 ? 200 : t.high - t.low > 100 ? 50 : 20, lo = Math.floor(t.low / step) * step, hi = Math.max(lo + step, Math.ceil(t.high / step) * step);
    const end = t.points.at(-1)[3] || t.km, at = p => `${(p[3] / end * 1000).toFixed(1)} ${(200 - (p[2] - lo) / (hi - lo) * 200).toFixed(1)}`;
    chart = `<figure class="trk-chart"><figcaption>Height along the route</figcaption>
      <div class="trk-plot"><span class="trk-y">${m(hi)} m</span><span class="trk-y low">${m(lo)} m</span>
        <svg viewBox="0 0 1000 200" preserveAspectRatio="none" aria-hidden="true">${parts.map(s => `<path class="wash" d="M${s.map(at).join("L")}L${(s.at(-1)[3] / end * 1000).toFixed(1)} 200L${(s[0][3] / end * 1000).toFixed(1)} 200Z"/><path class="line" d="M${s.map(at).join("L")}"/>`).join("")}</svg>
        <i class="trk-cursor" hidden></i></div>
      <div class="trk-x"><span>Start</span><span class="trk-read"></span><span>${t.km} km</span></div></figure>`;
  }
  const peak = t.gain === null ? null : t.points.reduce((a, b) => b[2] > a[2] ? b : a), first = t.points[0], last = t.points.at(-1);
  const summary = peak ? `<ol class="trk-steps"><li>Starts at ${m(first[2])} MASL.</li><li>Reaches its highest point, ${m(peak[2])} MASL, after ${peak[3].toFixed(1)} km.</li><li>Ends at ${m(last[2])} MASL${loop ? ", close to where it started" : ""}.</li></ol>`
    : `<p>${loop ? "It ends close to where it started." : "It ends at a different place from where it started."}</p>`;
  return `<dl class="trk-stats">${stats.map(([k, v]) => `<div><dt>${k}</dt><dd class="data">${v}</dd></div>`).join("")}</dl>
    <div class="trk-draw"><figure class="trk-map"><figcaption>Route shape, north up</figcaption><svg viewBox="0 0 112 112" aria-hidden="true">${parts.map(s => `<path d="M${s.map(xy).join("L")}"/>`).join("")}<circle class="end" cx="${ex}" cy="${ey}" r="3"/><circle class="start" cx="${sx}" cy="${sy}" r="3"/></svg>
      <p class="trk-key"><span><i class="start"></i>Start</span><span><i class="end"></i>End</span></p></figure>${chart}</div>${summary}`;
}
// Hover or touch the chart to read one point.
function wireTrack(box, t) {
  const plot = box.querySelector(".trk-plot"); if (!plot) return;
  const cursor = plot.querySelector(".trk-cursor"), read = box.querySelector(".trk-read"), end = t.points.at(-1)[3] || t.km;
  const move = e => {
    const r = plot.getBoundingClientRect(), km = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * end;
    const p = t.points.reduce((a, b) => Math.abs(b[3] - km) < Math.abs(a[3] - km) ? b : a);
    cursor.hidden = false; cursor.style.left = `${p[3] / end * 100}%`;
    read.textContent = `${p[3].toFixed(1)} km: ${p[2].toLocaleString("en-US")} MASL`;
  };
  plot.addEventListener("pointermove", move); plot.addEventListener("pointerdown", move);
  plot.addEventListener("pointerleave", () => { cursor.hidden = true; read.textContent = ""; });
}
// The file joiners download: standard GPX 1.1, from the stored points. Typed text is escaped.
function trackToGpx(t, name, by) {
  const x = s => String(s ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="TrailPeak" xmlns="http://www.topografix.com/GPX/1/1">\n<metadata><name>${x(name)}</name><desc>Recorded by ${x(by)}. For planning only: conditions change, so follow your guide.</desc></metadata>\n<trk><name>${x(name)}</name>\n`
    + trackParts(t).map(s => `<trkseg>\n${s.map(p => `<trkpt lat="${p[0]}" lon="${p[1]}">${p[2] === null ? "" : `<ele>${p[2]}</ele>`}</trkpt>`).join("\n")}\n</trkseg>`).join("\n") + "\n</trk>\n</gpx>\n";
}
