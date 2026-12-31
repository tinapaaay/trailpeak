// TrailPeak data layer. Accounts, trips, slots and bookings come from Supabase (config.js).
// There is no offline demo any more (#95): without a connection, every page says so.
//
// Pages stay simple: they read the same globals as before (TRIPS, getUser(), getBookings(),
// slotsLeft()). This file keeps a copy of the latest server data in the browser so pages
// draw instantly, then refreshes it in the background and reloads the page once if
// anything changed (unless the person has started typing).
const TP = { online: false, db: null, dirty: false, authGen: 0 };
const TP_CACHE_KEY = "trailpeak.cache.v1";

(function connect() {
  const c = window.TRAILPEAK_SUPABASE;
  if (c && c.url && c.anonKey && window.supabase) {
    TP.online = true;
    TP.db = window.supabase.createClient(c.url, c.anonKey);
    return;
  }
  // No settings, or the Supabase library didn't load (blocked or offline): say so plainly
  // instead of showing pretend data. Pages still run, but see no trips and no account.
  tpShowOffline();
})();
// Replaces the page's content with "can't connect". onlyIfLoading: leave pages alone that aren't
// waiting for trips (the FAQ reads fine without a connection).
function tpShowOffline(onlyIfLoading = false) {
  if (typeof document === "undefined") return;
  const show = () => {
    const main = document.querySelector("main") || document.body;
    if (onlyIfLoading && !main.querySelector(".loading-note, [aria-busy='true']")) return;
    main.innerHTML = `<div class="wrap" role="alert" style="padding:var(--space-xxl) 0;max-width:560px;display:grid;gap:var(--space-md)">
      <h1 style="font:700 32px/1.15 var(--font-display)">TrailPeak can't connect right now</h1>
      <p class="lead">Check your internet connection, then reload. If it keeps happening, the site may be updating: try again in a few minutes.</p>
      <p><button type="button" class="btn btn-primary label-caps" id="tp-reload">Reload</button></p></div>`;
    // A button, not a link to "": that link drops the #trip-id, so a trip page reloaded as "not available".
    document.getElementById("tp-reload")?.addEventListener("click", () => location.reload());
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", show); else show();
}

// ---- Cache --------------------------------------------------------------------------
function tpReadCache() { try { return JSON.parse(localStorage.getItem(TP_CACHE_KEY)) || {}; } catch { return {}; } }
function tpWriteCache(c) { try { localStorage.setItem(TP_CACHE_KEY, JSON.stringify(c)); } catch { /* storage blocked */ } }

// Called by trips.js: fill TRIPS with the server's trips and live slots (from the saved copy).
// First visit with no saved copy: pages show a loading state, then reload once the trips arrive (TP.sync).
TP.firstSync = TP.online && !tpReadCache().trips;
// Pages call this to stop drawing until the first data arrives; the quiet error ends the page script.
TP.waitForData = () => { throw new Error("TrailPeak: waiting for the first data load"); };
window.addEventListener("error", e => { if (String(e.message).includes("waiting for the first data load")) e.preventDefault(); });

// What an organizer can say a trip is like (TP-039): one fixed list, so filters and cards always match.
// Difficulty isn't here: it comes from the mountain's own score.
const TRIP_TAGS = ["Beginner-friendly", "Sunrise", "Sea of clouds", "River or falls", "Camping", "Traverse"];

// Trip details are free-form JSON an organizer's browser saved, so never trust their shape: numbers
// must be numbers, choices must be known choices, photos must be plain ids or https links, and
// page-only fields can't be planted. Pages still escape all text when they draw it.
// A trail recording (TP-036, gpx.js): numbers in the right ranges only, or no recording at all.
function tpCleanTrack(t) {
  const num = (v, lo, hi) => typeof v === "number" && v >= lo && v <= hi, day = v => /^\d{4}-\d\d-\d\d$/.test(v || "") && !Number.isNaN(new Date(v).getTime()) ? v : null;
  if (!t || typeof t !== "object" || !Array.isArray(t.points) || t.points.length < 2 || t.points.length > 400) return null;
  const heights = [t.gain, t.high, t.low].every(v => num(v, -100, 20000));
  let km = 0;
  for (const p of t.points) {
    if (!Array.isArray(p) || !num(p[0], 4, 22) || !num(p[1], 116, 127) || !num(p[3], km, 200) || (heights && !num(p[2], -100, 3500))) return null;
    km = p[3];
  }
  if (!num(t.km, 0.1, 200)) return null;
  const breaks = (Array.isArray(t.breaks) ? t.breaks : []).filter((b, i, all) => Number.isInteger(b) && b > (all[i - 1] ?? 0) && b < t.points.length);
  return { points: t.points.map(p => [p[0], p[1], heights ? p[2] : null, p[3]]), breaks, km: t.km, gain: heights ? t.gain : null, high: heights ? t.high : null, low: heights ? t.low : null, recorded: day(t.recorded), added: day(t.added) };
}
const TP_NUM_FIELDS = ["fee", "dp", "group", "masl", "score", "reviews", "rating", "orgTrips"];
const levelOf = score => score <= 3 ? "easy" : score <= 5 ? "moderate" : score <= 7 ? "hard" : "expert";
// Several mountains on one trip (TP-045, ADR-022): the main one is the trip's own title, height and
// difficulty; the others are in `peaks`. Joiners climb them all, so the trip shows every name, the
// highest height and the hardest difficulty. The main mountain's own facts stay in main*.
const MAX_PEAKS = 3, MAX_EXTRAS = 6;
function tpCombinePeaks(d) {
  d.mainTitle = d.title; d.mainMasl = d.masl; d.mainScore = d.score;
  if (!d.peaks.length) return d;
  d.title = [d.title, ...d.peaks.map(p => p.title)].join(" + ");
  d.masl = Math.max(d.masl, ...d.peaks.map(p => p.masl));
  const hardest = Math.max(...d.peaks.map(p => p.score));
  if (hardest > d.score) { d.score = hardest; d.level = levelOf(hardest); }
  return d;
}
const tpText = (v, max) => typeof v === "string" ? v.trim().slice(0, max) : "";
function tpCleanPeaks(v) {
  return (Array.isArray(v) ? v : []).filter(p => p && typeof p === "object")
    .map(p => ({ title: tpText(p.title, 60), place: tpText(p.place, 60), masl: Math.round(Number(p.masl)) || 0, score: Math.round(Number(p.score)) || 0, own: p.own === true }))
    .filter(p => p.title && p.masl > 0 && p.score >= 1 && p.score <= 9).slice(0, MAX_PEAKS);
}
// Optional extras a joiner can add when reserving. They never change the difficulty.
function tpCleanExtras(v) {
  const seen = new Set();
  return (Array.isArray(v) ? v : []).filter(x => x && typeof x === "object")
    .map(x => ({ name: tpText(x.name, 60), price: Number(x.price) }))
    .filter(x => x.name && Number.isInteger(x.price) && x.price >= 1 && x.price <= 99999 && !seen.has(x.name.toLowerCase()) && seen.add(x.name.toLowerCase())).slice(0, MAX_EXTRAS);
}
function tpCleanDetails(raw) {
  const d = { ...(raw && typeof raw === "object" ? raw : {}) };
  delete d.page; delete d.photoUrl; delete d.length;
  for (const k of TP_NUM_FIELDS) { const n = Number(d[k]); d[k] = Number.isFinite(n) ? n : 0; }
  if (!["easy", "moderate", "hard", "expert"].includes(d.level)) d.level = "moderate";
  if (!["day", "overnight", "major"].includes(d.kind)) d.kind = "day";
  if (!["all", "women", "men"].includes(d.joinGender)) d.joinGender = "all";   // TP-071
  d.ownMountain = d.ownMountain === true;
  if (!/^[\w-]{1,100}$/.test(d.photo || "")) d.photo = "";
  const list = v => Array.isArray(v) ? v : [];
  d.tags = TRIP_TAGS.filter(t => list(d.tags).includes(t));   // known tags only, always in the same order
  d.track = tpCleanTrack(d.track);
  d.peaks = tpCleanPeaks(d.peaks);
  d.extras = tpCleanExtras(d.extras);
  d.gallery = list(d.gallery).filter(g => Array.isArray(g) && /^https:\/\//.test(g[0] || ""));
  d.pickups = list(d.pickups).filter(p => p && typeof p === "object");
  d.reviewList = list(d.reviewList).filter(r => Array.isArray(r) && !Number.isNaN(new Date(r[1]).getTime()))
    .map(([name, date, stars, text]) => [name, date, Math.min(5, Math.max(1, Math.round(Number(stars)) || 1)), text]);
  if (d.notice && !(Array.isArray(d.notice) && /^[a-z-]{1,20}$/.test(d.notice[0] || ""))) delete d.notice;
  return tpCombinePeaks(d);
}

TP.applyTo = function (trips) {
  if (!TP.online) return;
  const c = tpReadCache();
  if (!c.trips) return;
  trips.length = 0;
  for (const row of c.trips) {
    // Only trips from real organizer accounts. Old seeded sample trips (no organizer) stay hidden (#89).
    if (!row.organizer_id) continue;
    if (!/^[\w-]{1,120}$/.test(row.id)) continue;   // ids go into links and page attributes
    // `saved` keeps the stored details as they are, so editing a trip never saves page-only fields back.
    const t = { ...tpCleanDetails(row.details), id: row.id, org: row.org_name, organizerId: row.organizer_id, status: row.status || "published", archived_at: row.archived_at || null, createdAt: row.created_at || null, saved: row.details, departures: {}, sampleBooked: {}, dateStatus: {}, trailClosed: {}, capacity: {} };
    for (const s of (c.slots || []).filter(s => s.trip_id === row.id)) {
      t.departures[s.date] = s.status === "open" && !s.trailClosed ? s.left_count : 0;
      if (s.trailClosed) t.trailClosed[s.date] = s.trailClosed;
      t.sampleBooked[s.date] = s.sample_booked || 0;
      t.dateStatus[s.date] = s.status;
      t.capacity[s.date] = s.capacity || t.group;
    }
    trips.push(t);
  }
  mergeReviews(trips, c.reviews || []);
};

// Server booking row -> the shape the pages already use.
function tpBooking(b, receipts = null) {
  const receipt = receipts?.find(r => r.booking_ref === b.ref);
  return { ref: b.ref, tripId: b.trip_id, date: b.date, size: b.size, pickup: b.pickup, pickupTime: b.pickup_time,
    holdUntil: b.hold_until || null, dpReference: b.dp_reference || null, dpSentAt: b.dp_sent_at || null, expiredAt: b.expired_at || null,
    dp: b.dp, expectedDp: b.dp, receivedDp: receipts === null ? null : (receipt?.amount || 0),
    receipt, paymentsReady: receipts !== null, totalFee: b.dp + b.balance + (b.extras_total || 0),
    // Extras picked with the booking (TP-045): paid on meetup day, on top of the event fee.
    extras: b.extras || [], extrasTotal: b.extras_total || 0,
    balance: receipts === null ? null : b.dp + b.balance + (b.extras_total || 0) - (receipt?.amount || 0), wallet: b.wallet, walletNumber: b.wallet_number, names: b.names || "",
    listed: b.listed, displayName: b.display_name, status: b.status, refundStatus: b.refund_status || "none", moved: b.moved, note: b.note, bookedAt: b.created_at,
    companions: b.companions || [], emergency: b.emergency || null, booker: b.booker || { age: "adult" } };
}
function tpUser(p, email, unread = 0, authUser = null) {
  return { id: p.id, name: p.name, phone: p.phone || "", email: email || "", role: p.role, org: p.org || "",
    idVerified: p.id_verified, business: p.business, payout: p.payout, organizerStatus: p.organizer_status || "none", method: "email", unread,
    // Profile details (TP-058): prefilled on bookings; each booking keeps its own copy.
    ageGroup: p.age_group === "adult" || p.age_group === "minor" ? p.age_group : null,
    emergency: p.emergency && p.emergency.name && p.emergency.phone ? { name: p.emergency.name, relation: p.emergency.relation || "", phone: p.emergency.phone } : null,
    ...accountPhotoFields(authUser) };
}

// ---- Sync -----------------------------------------------------------------------------
// Closed dates by "trip|date", in the shape pages use.
const tpClosures = list => Object.fromEntries((list || []).map(c => [c.trip_id + "|" + c.date, { mountain: c.mountain, until: c.closed_until, source: c.source, reason: c.reason, checkedAt: c.checked_at }]));
// Trips, dates, slots and closures: what everyone sees. Saved first, before the slower account
// requests, so a page can show it straight away. Returns the trips, or null if they didn't load.
async function tpLoadTrips() {
  const [{ data: trips, error: e1 }, { data: slots, error: e2 }, { data: deps }, { data: reviews }, { data: settings }, { data: closures, error: e3 }] = await Promise.all([
    TP.db.from("trips").select("*").order("created_at"),   // status: draft / published / archived (TP-053)
    TP.db.rpc("all_slots"),
    TP.db.from("departures").select("trip_id, date, sample_booked, capacity"),
    TP.db.rpc("all_reviews"),
    TP.db.from("app_settings").select("key, value"),   // rule numbers shared with the database (holds, details cut-off)
    TP.db.rpc("closed_departures"),   // dates on a closed mountain (TP-041); an older database has none
  ]);
  if (e1 || e2) { console.warn("TrailPeak: couldn't load trips", e1 || e2); return null; }
  const dep = Object.fromEntries((deps || []).map(d => [d.trip_id + "|" + d.date, d]));
  // If only the closures didn't load, keep the ones already known: showing a closed date as open is
  // worse than showing a reopened one as closed a little longer.
  if (e3) console.warn("TrailPeak: couldn't load closures", e3);
  const known = e3 ? Object.fromEntries((tpReadCache().slots || []).map(s => [s.trip_id + "|" + s.date, s.trailClosed])) : {};
  const shut = e3 ? known : tpClosures(closures);
  tpWriteCache({ trips, slots: slots.map(s => ({ ...s, trailClosed: shut[s.trip_id + "|" + s.date] || null, sample_booked: dep[s.trip_id + "|" + s.date]?.sample_booked || 0, capacity: dep[s.trip_id + "|" + s.date]?.capacity })),
    reviews: (reviews || []).map(r => ({ tripId: r.trip_id, name: r.display_name, date: r.created_at.slice(0, 10), stars: r.stars, text: r.body })),
    settings: Object.fromEntries((settings || []).map(r => [r.key, Number(r.value)])), at: Date.now() });
  TP.tripsAt = Date.now();
  return trips;
}
// An open page can go stale: someone books, a mountain closes. This loads only slots and closures,
// for pages that can show the change in place (TP.onTrips), unless they were loaded under `minAge` ms
// ago. If either request fails, nothing changes. Returns true when the page was brought up to date.
TP.refreshTrips = async (minAge = 3000) => {
  if (!TP.online || !TP.onTrips || !tpReadCache().trips || Date.now() - (TP.tripsAt || 0) < minAge) return false;
  TP.tripsAt = Date.now();
  const turn = TP.refreshTurn = (TP.refreshTurn || 0) + 1;
  const [{ data: slots, error: e1 }, { data: closures, error: e2 }] = await Promise.all([TP.db.rpc("all_slots"), TP.db.rpc("closed_departures")]);
  if (e1 || e2 || !slots) { console.warn("TrailPeak: couldn't refresh slots", e1 || e2); return false; }
  if (turn !== TP.refreshTurn) return false;   // a newer check is on its way: don't put older slots back
  const cache = tpReadCache(), shut = tpClosures(closures);
  const known = Object.fromEntries((cache.slots || []).map(s => [s.trip_id + "|" + s.date, s]));
  tpWriteCache({ ...cache, at: Date.now(), slots: slots.map(s => { const k = s.trip_id + "|" + s.date; return { ...known[k], ...s, trailClosed: shut[k] || null }; }) });
  TP.onTrips();
  return true;
};

// Fetch everything this person may see, save it, and reload once if it changed.
TP.sync = async function ({ reload = true } = {}) {
  if (!TP.online) return;
  const startGen = TP.authGen;
  const snapshot = () => JSON.stringify([tpReadCache().trips, tpReadCache().slots, tpReadCache().reviews, localStorage.getItem(TP_USER_KEY), localStorage.getItem(TP_BOOKINGS_KEY)]);
  let before = snapshot();
  const trips = await tpLoadTrips();
  if (!trips) { if (TP.firstSync) tpShowOffline(true); return; }
  // A page that can show new slots and closures where they are does it now. This doesn't wait for the
  // account, and it still happens after a tap or typing, when a reload no longer may.
  if (!TP.firstSync && TP.onTrips?.()) before = snapshot();

  // First visit: a page that can fill in the trips where they are (the search page) does it now,
  // so nothing typed meanwhile is lost and only an account change can still reload it.
  if (TP.firstSync) {
    TP.firstDataReady = true;
    if (TP.onFirstData) { TP.onFirstData(); before = snapshot(); }
  }

  // If a sign-out happened while public data was loading, discard account writes!
  if (startGen !== TP.authGen) {
    if (typeof clearLocalAccount === "function") clearLocalAccount();
    if (typeof renderAccount === "function") renderAccount();
    if (typeof renderOwnAvatars === "function") renderOwnAvatars();
    return;
  }

  const { data: { session } } = await TP.db.auth.getSession();
  if (startGen !== TP.authGen) {
    if (typeof clearLocalAccount === "function") clearLocalAccount();
    if (typeof renderAccount === "function") renderAccount();
    if (typeof renderOwnAvatars === "function") renderOwnAvatars();
    return;
  }

  if (session) {
    // Tidy overdue DP holds first (their slots are already free; this sets the "Expired" label).
    try { await TP.db.rpc("expire_holds"); } catch { /* older database: nothing to tidy */ }
    const { data: profile } = await TP.db.from("profiles").select("*").eq("id", session.user.id).single();

    if (startGen !== TP.authGen) {
      if (typeof clearLocalAccount === "function") clearLocalAccount();
      if (typeof renderAccount === "function") renderAccount();
      if (typeof renderOwnAvatars === "function") renderOwnAvatars();
      return;
    }

    // Organizers: how many activity items (new bookings, cancellations, moves) are unread,
    // for the count on the header's Dashboard button.
    let unread = 0;
    if (profile?.role === "organizer") {
      unread = await TP.activityUnreadCount().catch(() => 0);
    }
    // Everyone: how many of their own booking updates (TP-065) are unread, for the count on
    // their avatar and on My trips. An older database without the table just shows none.
    let updates = 0;
    try {
      updates = await TP.joinerUnreadCount(); TP.updatesAt = Date.now();
    } catch { /* older database */ }

    // Re-verify session right before writing to localStorage
    const { data: { session: freshSession } } = await TP.db.auth.getSession();
    if (!freshSession || freshSession.user.id !== session.user.id || startGen !== TP.authGen) {
      if (typeof clearLocalAccount === "function") clearLocalAccount();
      if (typeof renderAccount === "function") renderAccount();
      if (typeof renderOwnAvatars === "function") renderOwnAvatars();
      return;
    }

    if (profile) setUser({ ...tpUser(profile, session.user.email, unread, session.user), updates });
    if (typeof renderAccount === "function") renderAccount();
    if (typeof renderOwnAvatars === "function") renderOwnAvatars();

    if (profile && !profile.name && typeof location !== "undefined" && !/signin\.html$/.test(location.pathname)) {
      rememberNext((location.pathname.split("/").pop() || "index.html") + location.hash);
      location.replace("signin.html"); return;
    }
    const [{ data: mine }, { data: myReviews }] = await Promise.all([
      TP.db.from("bookings").select("*").eq("user_id", session.user.id).order("date"),
      TP.db.from("reviews").select("booking_ref, trip_id, stars, body, created_at").eq("user_id", session.user.id),
    ]);
    let receipts = null;
    try { receipts = await TP.receiptHistory(); } catch (e) { console.warn(e.message); }

    if (startGen !== TP.authGen) {
      if (typeof clearLocalAccount === "function") clearLocalAccount();
      if (typeof renderAccount === "function") renderAccount();
      if (typeof renderOwnAvatars === "function") renderOwnAvatars();
      return;
    }

    // Bookings on old sample trips (no organizer) aren't shown (#89, #95).
    saveBookings((mine || []).filter(b => trips.find(t => t.id === b.trip_id)?.organizer_id).map(b => tpBooking(b, receipts)));
    saveMyReviews((myReviews || []).map(r => ({ ref: r.booking_ref, tripId: r.trip_id, stars: r.stars, text: r.body, date: r.created_at.slice(0, 10) })));
  } else {
    if (typeof clearLocalAccount === "function") clearLocalAccount();
    else {
      try { localStorage.removeItem(TP_USER_KEY); localStorage.removeItem(TP_BOOKINGS_KEY); localStorage.removeItem(TP_REVIEWS_KEY); } catch { /* ignore */ }
    }
    if (typeof renderAccount === "function") renderAccount();
    if (typeof renderOwnAvatars === "function") renderOwnAvatars();
  }
  if (startGen !== TP.authGen) return;
  if (reload && before !== snapshot() && !TP.dirty && typeof location !== "undefined" && typeof location.reload === "function") location.reload();
};
// Once someone starts typing or choosing, never reload the page under them.
["input", "change", "submit"].forEach(ev => document.addEventListener(ev, () => { TP.dirty = true; }, true));
// Pressing a button in the page counts too: a reload would close the question or message it opened.
// Not on a first visit, where the page has nothing to show until that reload.
document.addEventListener("click", e => {
  if (!TP.firstSync && e.target.closest?.("main button, main summary")) TP.dirty = true;
}, true);

// ---- Accounts -------------------------------------------------------------------------
// Preference lives in the account's Auth metadata; no photo binary or profile-table change.
TP.setAvatarHidden = async hidden => {
  if (!TP.online) throw new Error("Sign in to change your photo preference.");
  const { data, error } = await TP.db.auth.updateUser({ data: { trailpeak_avatar_hidden: !!hidden } });
  if (error || !data?.user) throw error || new Error("Could not save photo preference.");
  const current = getUser();
  if (current?.id !== data.user.id) throw new Error("Your account changed. Reload and try again.");
  setUser({ ...current, ...accountPhotoFields(data.user) });
};

TP.sendCode = async email => {
  // The email's link comes back to this site's sign-in page (it must be in Supabase's Redirect URLs),
  // keeping "?as=organizer" so organizer sign-up continues even if the link opens in a new tab.
  const back = new URL("signin.html" + (/[?&]as=organizer\b/.test(location.search) ? "?as=organizer" : ""), location.href).href;
  let error;
  try { ({ error } = await TP.db.auth.signInWithOtp({ email, options: { shouldCreateUser: true, emailRedirectTo: back } })); }
  catch { error = { status: 0 }; }
  if (error) throw new Error(tpSendProblem(error));
};
// Why a sign-in email wasn't sent, and what to do next (TP-006). Goes by the status and code Supabase
// sends, not words in its message: "generate" contains "rate", and a mail server can also have "failed to" send.
function tpSendProblem({ status, code, message = "" }) {
  if (!status) return "We couldn't confirm the email was sent. Check your internet connection, then try again.";
  if (status === 429) return /after \d+ seconds?/.test(message)
    ? "A link was sent a moment ago. Wait a minute before asking for another."
    : "Too many emails sent just now. Wait a few minutes, then try again.";
  if (code === "email_address_invalid" || code === "validation_failed" || /^(Email address ".*" is invalid|Unable to validate email address)/.test(message))
    return "That email address doesn't look right. Check it for typos, then try again.";
  return "We couldn't send the sign-in email. Check the address, then try again in a few minutes.";
}
// Which sign-in methods are turned on in Supabase (Authentication → Sign In / Providers).
TP.providers = async () => {
  try {
    const c = window.TRAILPEAK_SUPABASE;
    const r = await fetch(`${c.url}/auth/v1/settings`, { headers: { apikey: c.anonKey } });
    return (await r.json()).external || {};
  } catch { return {}; }
};
// Google: leaves for Google's account picker and comes back to the sign-in page signed in.
TP.signInWithGoogle = async () => {
  const back = new URL("signin.html" + (/[?&]as=organizer\b/.test(location.search) ? "?as=organizer" : ""), location.href).href;
  // prompt=select_account: always show Google's "Choose an account", so someone signed in to
  // Google with one account (e.g. their organizer email) can pick another one.
  const { error } = await TP.db.auth.signInWithOAuth({ provider: "google",
    options: { redirectTo: back, queryParams: { prompt: "select_account" } } });
  if (error) throw new Error(error.message);
};
TP.verifyCode = async (email, token) => {
  // New accounts get the "Confirm signup" email, returning ones the "Magic Link" email; try both kinds.
  let { error } = await TP.db.auth.verifyOtp({ email, token, type: "email" });
  if (error) ({ error } = await TP.db.auth.verifyOtp({ email, token, type: "signup" }));
  if (error) throw new Error("That code doesn't match or has expired. Check the email and try again.");
  await TP.sync({ reload: false });
  return getUser();
};
TP.saveProfile = async fields => {
  const { data: { session } } = await TP.db.auth.getSession();
  if (!session) throw new Error("Please sign in again.");
  const { error } = await TP.db.from("profiles").update(fields).eq("id", session.user.id);
  if (error) throw new Error(error.message);
  await TP.sync({ reload: false });
  return getUser();
};

// Organizer sign-up. The server saves the details and marks the application "pending";
// only the TrailPeak owner can make someone an organizer or ID verified.
TP.applyAsOrganizer = async ({ name, phone, org, payout, application }) => {
  const { error } = await TP.db.rpc("apply_as_organizer",
    { p_name: name, p_phone: phone, p_org: org, p_payout: payout, p_application: application || null });
  if (error) throw new Error(error.message);
  await TP.sync({ reload: false });
  return getUser();
};

// ---- Bookings -------------------------------------------------------------------------
// Server errors in plain words. An expired or missing sign-in ("permission denied", JWT errors)
// becomes a sign-in prompt, never the database's wording.
const tpErr = e => {
  const m = (e && e.message) || "";
  if ((e && e.code === "42501") || /permission denied|jwt|not authenticated|sign in to reserve/i.test(m))
    return new Error("Please sign in to book a trip. If you were signed in, your session expired: sign in again and you'll come back here.");
  return new Error(m || "Something went wrong. Try again.");
};
TP.book = async p => {
  const base = { p_trip: p.tripId, p_date: p.date, p_size: p.size, p_pickup: p.pickup, p_pickup_time: p.pickupTime,
    p_wallet: p.wallet, p_wallet_number: p.walletNumber, p_listed: !!p.listed };
  let { data, error } = await TP.db.rpc("book_trip", { ...base, p_names: "", p_companions: p.companions || [], p_emergency: p.emergency || null, p_booker: p.booker || null, p_request: p.requestId || null,
    ...(p.extras?.length ? { p_extras: p.extras } : {}) });
  // Database not updated yet (schema.sql not re-run): book the old way, with names as plain text.
  // Never with extras: they'd be dropped without the joiner knowing.
  if (error && error.code === "PGRST202" && !p.extras?.length) {
    ({ data, error } = await TP.db.rpc("book_trip", { ...base, p_names: (p.companions || []).map(c => c.name).join(", ") }));
  }
  if (error) throw tpErr(error);
  await TP.sync({ reload: false });
  return getBookings().find(b => b.ref === data.ref) || tpBooking(data, []);
};
// Add or change joiner names and the emergency contact (any time before the trip date).
TP.updateDetails = async (ref, companions, emergency, booker = null) => {
  const { error } = await TP.db.rpc("update_booking_details", { p_ref: ref, p_companions: companions, p_emergency: emergency, p_booker: booker });
  if (error) throw tpErr(error);
  await TP.sync({ reload: false });
};
TP.move = async (ref, date) => {
  const { error } = await TP.db.rpc("move_booking", { p_ref: ref, p_new_date: date });
  if (error) throw tpErr(error);
  await TP.sync({ reload: false });
};
TP.cancel = async ref => {
  const { error } = await TP.db.rpc("cancel_booking", { p_ref: ref });
  if (error) throw tpErr(error);
  await TP.sync({ reload: false });
};
TP.addReview = async (ref, stars, text) => {
  const { error } = await TP.db.rpc("add_review", { p_ref: ref, p_stars: stars, p_body: text });
  if (error) throw tpErr(error);
  await TP.sync({ reload: false });
};
TP.whosGoing = async (tripId, date) => {
  const { data, error } = await TP.db.rpc("whos_going", { p_trip: tripId, p_date: date });
  if (error) throw tpErr(error);
  return data || [];
};

// ---- Organizers -----------------------------------------------------------------------
TP.publishTrip = async trip => {
  const { data: { session } } = await TP.db.auth.getSession();
  if (!session) throw new Error("Please sign in again.");
  const { departures, status, ...details } = trip;
  let { error: e1 } = await TP.db.from("trips").insert({ id: trip.id, organizer_id: session.user.id, org_name: trip.org, details, status: status || "published" });
  // Database not updated yet (no status column): publish the old way; a draft has to wait.
  if (e1 && /status/.test(e1.message || "") && status !== "draft") ({ error: e1 } = await TP.db.from("trips").insert({ id: trip.id, organizer_id: session.user.id, org_name: trip.org, details }));
  if (e1) throw tpErr(e1);
  const rows = Object.entries(departures).map(([date, cap]) => ({ trip_id: trip.id, date, capacity: cap }));
  const { error: e2 } = await TP.db.from("departures").insert(rows);
  if (e2) throw tpErr(e2);
  await TP.sync({ reload: false });
};
// Draft -> published, published -> archived or draft, archived -> published (TP-053, ADR-011).
// The database refuses archiving while a date still has upcoming bookings, and says which.
TP.setTripStatus = async (id, status) => {
  const { error } = await TP.db.from("trips").update({ status }).eq("id", id);
  if (error) throw tpErr(error);
  await TP.sync({ reload: false });
};
// ---- Pilot funnel (TP-022, ADR-012) ----------------------------------------------------
// Counts visits, sign-in timing and reservations in TrailPeak's own database. Each browser makes
// a random id for itself; nothing else about the person is sent (no name, email, phone or
// account). Skipped without a connection and when the browser asks not to be tracked. Never blocks the page.
function tpVisitor() {
  try {
    let v = localStorage.getItem("trailpeak.vid");
    if (!v && crypto.randomUUID) { v = crypto.randomUUID(); localStorage.setItem("trailpeak.vid", v); }
    return v;
  } catch { return null; }
}
TP.track = async (kind, { trip = null, ref = null, source = null } = {}) => {
  if (!TP.online || navigator.doNotTrack === "1" || navigator.globalPrivacyControl === true) return;
  const visitor = tpVisitor(); if (!visitor) return;
  try { await TP.db.rpc("log_event", { p_kind: kind, p_visitor: visitor, p_trip: trip, p_ref: ref, p_source: source }); } catch { /* never in the way */ }
};
// A visit counts as "from a shared link" when the link was made for sharing (?s=share, which the
// Facebook text adds), came through Facebook (fbclid) or a campaign tag, or another site sent it.
TP.visitSource = () => /[?&](s=share|fbclid=|utm_)/.test(location.search)
  || (document.referrer && new URL(document.referrer).host !== location.host) ? "share" : "direct";
// Save changes to a trip's page (not its dates: those change one by one on the dashboard).
TP.updateTrip = async (id, details) => {
  const { error } = await TP.db.from("trips").update({ details, org_name: details.org }).eq("id", id);
  if (error) throw tpErr(error);
  await TP.sync({ reload: false });
};
TP.organizerBookings = async () => {
  const { data, error } = await TP.db.rpc("organizer_bookings");
  if (error) throw tpErr(error);
  return data || [];
};
// Outside bookings (Messenger, in person, other): the organizer records them and the server
// runs the same slot check as online bookings. requestId stays the same when one submit is
// retried, so the booking is saved once (see add_outside_booking in supabase/schema.sql).
TP.addOutsideBooking = async b => {
  const { data, error } = await TP.db.rpc("add_outside_booking", {
    p_request: b.requestId, p_trip: b.tripId, p_date: b.date, p_name: b.name, p_size: b.size,
    p_pickup: b.pickup, p_pickup_time: b.pickupTime || null, p_source: b.source, p_phone: b.phone || null });
  if (error) throw tpErr(error);
  await TP.sync({ reload: false });
  return data;
};
TP.outsideBookings = async () => {
  // Confirmed and cancelled: cancelled ones stay listed (with their reason) so changes are traceable.
  const { data, error } = await TP.db.from("outside_bookings").select("*").order("created_at");
  if (error) throw tpErr(error);
  return data || [];
};
// Newest first: one current cumulative amount per booking, with immutable history.
TP.receiptHistory = async () => {
  const { data, error } = await TP.db.from("dp_receipts").select("*").order("revision", { ascending: false });
  if (error) throw new Error("Receipt history is unavailable. Apply the latest database schema, then refresh.");
  return data || [];
};
// Organizer activity feed: newest first, one page at a time (TP-072), and "mark as read" (all, or
// the ids given). Like the joiner updates: one extra row says whether older items exist, and the
// id breaks ties so pages never overlap.
TP.activity = async (from = 0, size = 10) => {
  const { data, error } = await TP.db.from("organizer_activity").select("*")
    .order("created_at", { ascending: false }).order("id", { ascending: false }).range(from, from + size);
  if (error) throw tpErr(error);
  const rows = data || [];
  return { items: rows.slice(0, size), more: rows.length > size };
};
// How many activity items are unread in total, not just on the loaded pages.
TP.activityUnreadCount = async () => {
  const { count, error } = await TP.db.from("organizer_activity").select("id", { count: "exact", head: true }).is("read_at", null);
  if (error) throw tpErr(error);
  return count || 0;
};
TP.markActivityRead = async (ids = null) => {
  const { error } = await TP.db.rpc("mark_activity_read", { p_ids: ids });
  if (error) throw tpErr(error);
};
// Joiner updates (TP-065): things that happened to your bookings that you didn't do yourself.
// One page, newest first: asks for one extra row so the page knows whether older ones exist
// (TP-067). The id breaks ties between updates written in the same instant, so pages don't overlap.
TP.joinerActivity = async (from = 0, size = 10) => {
  const { data, error } = await TP.db.from("joiner_activity").select("*")
    .order("created_at", { ascending: false }).order("id", { ascending: false }).range(from, from + size);
  if (error) throw tpErr(error);
  const rows = data || [];
  return { items: rows.slice(0, size), more: rows.length > size };
};
// How many updates are unread in total, not just on the loaded pages.
TP.joinerUnreadCount = async () => {
  const { count, error } = await TP.db.from("joiner_activity").select("id", { count: "exact", head: true }).is("read_at", null);
  if (error) throw tpErr(error);
  return count || 0;
};
TP.markJoinerActivityRead = async (ids = null) => {
  // updatesGen moves when saving starts and ends, so a count asked for meanwhile isn't used.
  TP.updatesGen = (TP.updatesGen || 0) + 1; TP.updatesSaving = (TP.updatesSaving || 0) + 1;
  try {
    const { error } = await TP.db.rpc("mark_joiner_activity_read", { p_ids: ids });
    if (error) throw tpErr(error);
  } finally { TP.updatesGen++; TP.updatesSaving--; }
};
// Slot alerts (TP-047): "tell me if slots open on this full date". Sent once, as an update in My trips.
TP.slotAlerts = async () => {
  const { data, error } = await TP.db.from("slot_alerts").select("trip_id, date, size").is("sent_at", null).order("date");
  if (error) throw tpErr(error);
  return (data || []).filter(a => !isPastDate(a.date)).map(a => ({ tripId: a.trip_id, date: a.date, size: a.size }));
};
TP.setSlotAlert = async (tripId, date, size) => {
  const { error } = await TP.db.rpc("set_slot_alert", { p_trip: tripId, p_date: date, p_size: size });
  if (error) throw tpErr(error);
};
TP.stopSlotAlert = async (tripId, date) => {
  const { error } = await TP.db.rpc("stop_slot_alert", { p_trip: tripId, p_date: date });
  if (error) throw tpErr(error);
};
// Keep the unread count right while a page stays open (TP-070): at most one small request per
// `minAge` ms, only for a signed-in visitor. My trips also adds the new updates to its list (TP.onUpdates).
TP.refreshUpdates = async (minAge = 60000) => {
  const u = getUser();
  if (!TP.online || !u || TP.updatesSaving || Date.now() - (TP.updatesAt || 0) < minAge) return;
  TP.updatesAt = Date.now();
  const auth = TP.authGen, gen = TP.updatesGen;
  const { data: { session } } = await TP.db.auth.getSession();
  if (!session || session.user.id !== u.id) return;
  const n = await TP.joinerUnreadCount(), now = getUser();
  if (auth !== TP.authGen || gen !== TP.updatesGen || now?.id !== u.id) return;   // signed out, or marked as read, meanwhile
  // Drawing the count again would close an open account menu or drop keyboard focus: wait for the next check.
  const acct = document.querySelector(".acct");
  if (acct?.open || acct?.contains(document.activeElement)) { TP.updatesAt = 0; return; }
  if (TP.onUpdates) return TP.onUpdates(n);
  // Compare with what this page shows: another tab may already have saved the new count.
  if ((acct?.querySelector(".acct-count")?.textContent || "") === (n ? n > 99 ? "99+" : String(n) : "")) return;
  setUser({ ...now, updates: n }); renderAccount(); renderOwnAvatars();
};
// Joiner: "I've sent the DP" with the GCash/Maya reference. Stops the hold clock (TP-011).
TP.sendDpReference = async (ref, reference) => {
  const { error } = await TP.db.rpc("send_dp_reference", { p_ref: ref, p_reference: reference });
  if (error) throw tpErr(error);
  await TP.sync({ reload: false });
};
// Organizer: a joiner paid after the hold expired; rebook if the date still has room.
// Overdue joiner details (TP-016): what's missing per booking, and the organizer's release.
TP.organizerOverdue = async () => {
  const { data, error } = await TP.db.rpc("organizer_overdue");
  if (error) return {};
  return Object.fromEntries((data || []).map(r => [r.ref, { missing: r.details_missing, due: r.due }]));
};
TP.releaseOverdue = async (ref, reason, whole) => {
  const { data, error } = await TP.db.rpc("release_overdue_booking", { p_ref: ref, p_reason: reason, p_whole: !!whole });
  if (error) throw tpErr(error);
  await TP.sync({ reload: false });
  return Array.isArray(data) ? data[0] : data;
};
TP.rebookExpired = async ref => {
  const { data, error } = await TP.db.rpc("rebook_expired", { p_ref: ref });
  if (error) throw tpErr(error);
  return data;
};
// Hold settings, to show joiners how long slots are held before they book.
TP.holdSettings = async () => {
  const { data } = await TP.db.from("app_settings").select("key, value");
  return Object.fromEntries((data || []).map(r => [r.key, Number(r.value)]));
};
// Organizer mobile numbers for trips the signed-in joiner has booked (TP-018).
TP.bookingContacts = async () => {
  const { data, error } = await TP.db.rpc("my_booking_contacts");
  if (error) return {};
  return Object.fromEntries((data || []).map(r => [r.trip_id, r.phone]));
};
TP.recordReceipt = async r => {
  const { data, error } = await TP.db.rpc("record_dp_receipt", {
    p_request: r.requestId, p_booking: r.bookingRef || null, p_outside: r.outsideId || null,
    p_previous: r.previousId || null, p_amount: r.amount, p_method: r.amount ? r.method : null,
    p_received: r.amount ? r.receivedAt : null, p_reason: r.reason, p_reference: r.amount ? (r.reference || null) : null });
  if (error) throw tpErr(error);
  return data;
};
// Edit or cancel an outside booking (TP-009). `revision` is the version the form was opened on;
// the server refuses the edit if someone changed the booking since.
TP.editOutsideBooking = async o => {
  const { data, error } = await TP.db.rpc("edit_outside_booking", { p_id: o.id, p_revision: o.revision, p_name: o.name, p_size: o.size,
    p_pickup: o.pickup, p_pickup_time: o.pickupTime || null, p_source: o.source, p_phone: o.phone || null, p_reason: o.reason });
  if (error) throw tpErr(error);
  await TP.sync({ reload: false });
  return Array.isArray(data) ? data[0] : data;   // one row, whichever shape the client returns
};
TP.cancelOutsideBooking = async (id, reason) => {
  const { data, error } = await TP.db.rpc("cancel_outside_booking", { p_id: id, p_reason: reason });
  if (error) throw tpErr(error);
  await TP.sync({ reload: false });
  return Array.isArray(data) ? data[0] : data;
};
TP.outsideChanges = async id => {
  const { data, error } = await TP.db.from("outside_booking_changes").select("*").eq("outside_id", id).order("id");
  if (error) throw tpErr(error);
  return data || [];
};
// Reconciliation and incident log (TP-020): oldest first. null when the schema isn't updated yet.
TP.departureChecks = async () => {
  const { data, error } = await TP.db.from("departure_checks").select("*").order("id");
  if (error) { console.warn(error); return null; }
  return data || [];
};
TP.logDepartureCheck = async c => {
  const { data, error } = await TP.db.rpc("log_departure_check", { p_trip: c.tripId, p_date: c.date, p_kind: c.kind, p_checked_by: c.checkedBy,
    p_note: c.note || null, p_trail: c.trail || null, p_source: c.source || null, p_outside_entered: c.outsideEntered ?? null });
  if (error) throw tpErr(error);
  return Array.isArray(data) ? data[0] : data;
};
TP.setDateStatus = async (tripId, date, status) => {
  const { error } = await TP.db.from("departures").update({ status }).eq("trip_id", tripId).eq("date", date);
  if (error) throw tpErr(error);
  await TP.sync({ reload: false });
};
// The database refuses a capacity below the seats already taken, with a message that says
// the lowest number allowed (see guard_departure in supabase/schema.sql).
TP.setCapacity = async (tripId, date, capacity) => {
  const { error } = await TP.db.from("departures").update({ capacity }).eq("trip_id", tripId).eq("date", date);
  if (error) throw tpErr(error);
  await TP.sync({ reload: false });
};
TP.addDate = async (tripId, date, capacity) => {
  const { error } = await TP.db.from("departures").insert({ trip_id: tripId, date, capacity });
  if (error) throw tpErr(error);
  await TP.sync({ reload: false });
};

// ---- Online versions of the auth.js helpers ---------------------------------------------
if (TP.online) {
  // Server slots already count everyone's bookings, so don't subtract this browser's again.
  slotsLeft = (trip, date) => Math.max(0, trip.departures[date] ?? 0); // eslint-disable-line no-global-assign
  signOut = async () => { // eslint-disable-line no-global-assign
    TP.authGen++;
    let signoutError = null;
    const btn = typeof document !== "undefined" ? document.getElementById("signout") : null;
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Signing out…";
    }
    try {
      const res = await TP.db.auth.signOut();
      if (res && res.error) {
        signoutError = res.error;
        console.warn("Sign-out warning (server session not ended):", res.error.message || res.error);
        try { await TP.db.auth.signOut({ scope: "local" }); } catch { /* ignore */ }
      }
    } catch (e) {
      signoutError = e;
      console.warn("Sign-out warning (network or runtime exception):", e.message || e);
      try { await TP.db.auth.signOut({ scope: "local" }); } catch { /* ignore */ }
    }
    if (typeof clearLocalAccount === "function") {
      clearLocalAccount();
    } else {
      try {
        localStorage.removeItem(TP_USER_KEY);
        localStorage.removeItem(TP_BOOKINGS_KEY);
        localStorage.removeItem(typeof TP_REVIEWS_KEY !== "undefined" ? TP_REVIEWS_KEY : "trailpeak.reviews");
      } catch { /* ignore */ }
    }
    if (typeof renderAccount === "function") renderAccount();
    if (typeof renderOwnAvatars === "function") renderOwnAvatars();

    if (signoutError && btn) {
      btn.textContent = "Signed out locally";
      btn.title = signoutError.message || "Server error";
      if (typeof document !== "undefined" && typeof document.createElement === "function") {
        const note = document.createElement("p");
        note.className = "meta signout-note";
        note.textContent = "Signed out locally: server sign-out failed.";
        btn.parentElement?.appendChild(note);
      }
    }

    if (typeof location !== "undefined" && location.href) {
      location.href = "index.html";
    }
    return { ok: !signoutError, error: signoutError || null };
  };
  TP.signOut = signOut;

  // Listen to auth state changes across tabs / windows
  if (TP.db?.auth?.onAuthStateChange) {
    TP.db.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        TP.authGen++;
        if (typeof clearLocalAccount === "function") clearLocalAccount();
        if (typeof renderAccount === "function") renderAccount();
        if (typeof renderOwnAvatars === "function") renderOwnAvatars();
      }
    });
  }

  // Multi-tab storage synchronization: if another tab cleared the account
  if (typeof window !== "undefined" && window.addEventListener) {
    window.addEventListener("storage", e => {
      if ((e.key === TP_USER_KEY || !e.key) && !localStorage.getItem(TP_USER_KEY)) {
        TP.authGen++;
        if (typeof clearLocalAccount === "function") clearLocalAccount();
        if (typeof renderAccount === "function") renderAccount();
        if (typeof renderOwnAvatars === "function") renderOwnAvatars();
      }
    });
  }

  // Back on this tab, or on a page the browser kept from before (Back button): check the trips again.
  // Their unread updates too (TP-070), and about once a minute while the page is on screen.
  const updatesTick = age => { if (document.visibilityState === "visible") TP.refreshUpdates(age).catch(() => { /* offline or an older database: try again later */ }); };
  const back = () => { if (document.visibilityState === "visible") { TP.refreshTrips().catch(e => console.warn("TrailPeak refresh failed", e)); updatesTick(15000); } };
  if (typeof setInterval === "function") setInterval(updatesTick, 20000, 60000)?.unref?.();   // unref: Node tests can still end
  document.addEventListener("visibilitychange", back);
  window.addEventListener("focus", back);   // back from another window: this tab was never hidden
  window.addEventListener("pageshow", e => { if (e.persisted) back(); });

  // Refresh in the background after the page has drawn.
  // Start right away. Waiting for the page's "load" event meant waiting for every photo first
  // (about 1 MB), so trips arrived seconds late and the page then reloaded.
  TP.sync().catch(e => { console.warn("TrailPeak sync failed", e); if (TP.firstSync) tpShowOffline(true); });
}
