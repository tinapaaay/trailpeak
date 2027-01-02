// The moments the other browser tests skip: no dates yet, a connection that fails, the server saying
// no, and using the pages with a keyboard only. Runs on the local fake database (tests/preview.mjs).
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const here = path.dirname(fileURLToPath(import.meta.url));
const port = 8100 + Math.floor(Math.random() * 800), base = `http://127.0.0.1:${port}`, J = "?testRole=joiner";
let pass = 0, fail = 0;
const step = async (name, fn) => {
  try { await fn(); pass++; console.log("ok  ", name); }
  catch (e) { fail++; console.error("FAIL", name, "\n     ", e.message.split("\n")[0]); }
};
const is = (got, want, what) => { if (got !== want) throw new Error(`${what}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`); };
const has = (text, re, what) => { if (!re.test(text)) throw new Error(`${what}: ${JSON.stringify(text.slice(0, 200))}`); };

const server = spawn(process.execPath, [path.join(here, "..", "preview.mjs")], { env: { ...process.env, PREVIEW_PORT: String(port) }, stdio: ["ignore", "pipe", "pipe"] });
await new Promise((ok, no) => {
  const t = setTimeout(() => no(new Error("Fake database didn't start")), 60000);
  server.stdout.on("data", d => { if (String(d).includes("Synthetic preview")) { clearTimeout(t); ok(); } });
});

let browser;
try {
  browser = await chromium.launch();
  // answer(request) returns a made-up reply for that call, or undefined to use the fake database.
  const open = async ({ query = "", answer = null, width = 1280, warm = true } = {}) => {
    // No service worker here: it fetches files itself, so page.route() below couldn't slow or change
    // them (TP-064). offline.e2e.mjs tests the service worker.
    const page = await (await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: "block" })).newPage();
    page.setDefaultTimeout(10000);
    if (answer) await page.route("**/test-api", async r => {
      const made = answer(JSON.parse(r.request().postData() || "{}"));
      if (made) await r.fulfill({ json: made }); else await r.continue();
    });
    if (warm) {
      await page.goto(`${base}/index.html${query}`);
      await page.waitForFunction(() => { try { return !!JSON.parse(localStorage.getItem("trailpeak.cache.v1"))?.trips; } catch { return false; } });
      await page.waitForTimeout(1000);
    }
    return page;
  };
  const no = { data: null, error: { message: "The server said no." } };
  const settle = p => p.waitForTimeout(1200);
  const focused = (p, attr = "id") => p.evaluate(a => document.activeElement?.getAttribute(a), attr);

  // ---- No dates, no trip, no connection
  const noDates = await open({ query: J, width: 375, answer: q => q.name === "all_slots" ? { data: [], error: null } : undefined });
  await step("Trip with no dates: Ask the organizer fills in a message", async () => {
    await noDates.goto(`${base}/trip.html${J}#receipt-test`); await settle(noDates);
    await noDates.locator("#ask").click();
    const msg = await noDates.locator("#ask-msg").inputValue();
    has(msg, /Local receipt test hike/, "message"); has(msg, /next date/, "message");
    if (/undefined|Invalid/.test(msg)) throw new Error(msg);
  });
  await step("Trip that isn't available: no empty Reserve bar on a phone", async () => {
    await noDates.goto(`${base}/faq.html${J}`); await noDates.goto(`${base}/trip.html${J}#not-a-trip`); await settle(noDates);
    await noDates.getByRole("heading", { name: "This trip isn't available" }).waitFor();
    is(await noDates.locator(".mobile-bar").isVisible(), false, "bar visible");
  });
  for (const url of [`index.html${J}`, `trip.html${J}#receipt-test`, `org.html${J}#local-trail-test`]) {
    await step(`First visit with the database down: ${url.split("?")[0]} says so`, async () => {
      const down = await open({ query: J, warm: false, answer: () => no });
      await down.goto(`${base}/${url}`);
      await down.getByRole("heading", { name: /can't connect/ }).waitFor({ timeout: 5000 });
      await down.unroute("**/test-api");
      await down.getByText("Reload", { exact: true }).click();
      await down.getByText("Local receipt test hike").first().waitFor();
    });
  }
  await step("The FAQ still reads normally with the database down", async () => {
    const down = await open({ warm: false, answer: () => no });
    await down.goto(`${base}/faq.html${J}`); await settle(down);
    await down.getByRole("heading", { name: "Frequently asked questions" }).waitFor();
  });

  // ---- Search
  const joiner = await open({ query: J, answer: q => ["move_booking", "cancel_booking"].includes(q.name) ? no : q.name === "book_trip" ? { data: { ref: "TP-LOCAL" }, error: null } : undefined });
  await step("Search: the current section is marked for screen readers", async () => {
    await joiner.goto(`${base}/index.html${J}#day`); await settle(joiner);
    is(await joiner.locator('.nav a[data-kind="day"]').getAttribute("aria-current"), "true", "aria-current on Day hikes");
    is(await joiner.locator('.nav a[data-kind="major"]').getAttribute("aria-current"), null, "aria-current on Major climbs");
  });
  await step("Search: 1 to 10 joiners, with no number missing", async () => {
    is((await joiner.locator("#size option").evaluateAll(o => o.map(x => x.value))).join(), "1,2,3,4,5,6,7,8,9,10", "sizes");
  });
  await step("Search: Clear search clears everything and keeps focus", async () => {
    await joiner.goto(`${base}/index.html${J}#major`); await joiner.reload(); await settle(joiner);
    await joiner.locator("#when").selectOption("pick"); await joiner.locator("#when-date").fill("2098-01-01");
    await joiner.locator("#reset").focus(); await joiner.keyboard.press("Enter");
    is(await joiner.locator("#when-date").isVisible(), false, "date box visible");
    is(await joiner.locator(".card").count(), 1, "trips shown");
    is(await focused(joiner), "results-title", "focus");
  });

  await step("Phone: Find trips brings the results into view, by tap or Enter, with matches or none", async () => {
    const p = await open({ query: J, width: 375 });
    for (const [where, how, shows] of [["batangas", "tap", ".card"], ["batangas", "Enter", ".card"], ["nowhere", "tap", ".empty"]]) {
      await p.goto(`${base}/index.html${J}`); await settle(p);
      await p.locator("#where").fill(where);
      if (how === "tap") await p.getByRole("button", { name: "Find trips" }).click(); else await p.locator("#where").press("Enter");
      await p.locator(shows).waitFor(); await p.waitForTimeout(200);
      const y = (await p.locator("#results-title").boundingBox()).y;
      if (shows === ".card" && (y < 64 || y > 200)) throw new Error(`${where}, ${how}: results title is at ${Math.round(y)}px, not just under the header`);
      // With no matches the page is too short to scroll that far, so check the message is all on screen.
      const box = await p.locator(shows).boundingBox();
      if (shows === ".empty" && (y < 64 || box.y + box.height > 900)) throw new Error(`${where}, ${how}: message ends at ${Math.round(box.y + box.height)}px, below the 900px screen`);
      is(await focused(p), "results-title", `${where}, ${how}: focus`);
    }
  });

  await step("Search: Pick-up finds places typed with extra detail, and lists places it didn't know", async () => {
    // Three trips made from the fixture's own, each with pick-ups as an organizer might type them.
    const typed = { a: ["cubao, near the bus terminals", "SM Fairview"], b: ["Cubaoville", "sm fairview "], c: ["<b>Tagaytay</b> Rotonda, beside the very long name of a petrol station"] };
    let rows, slots;
    const p = await open({ query: J, warm: false });
    await p.route("**/test-api", async r => {
      const q = JSON.parse(r.request().postData() || "{}");
      if (q.table !== "trips" && q.name !== "all_slots") return r.continue();
      const res = await (await r.fetch()).json();
      if (q.table === "trips") rows = res.data.find(t => t.id === "receipt-test"); else slots = res.data.find(s => s.trip_id === "receipt-test" && s.date.startsWith("2099-01-01"));
      const base = q.table === "trips" ? rows : slots;
      await r.fulfill({ json: { ...res, data: Object.entries(typed).map(([id, places]) => q.table === "trips"
        ? { ...base, id, details: { ...base.details, title: "Trip " + id, pickups: places.map(place => ({ place, time: "2:00 AM" })) } } : { ...base, trip_id: id }) } });
    });
    await p.goto(`${base}/index.html${J}`); await p.locator(".card").nth(2).waitFor(); await settle(p);
    const shown = async option => { await p.locator("#pickup").selectOption(option); return (await p.locator(".card-title").allInnerTexts()).sort().join(); };
    is(await shown("Cubao"), "Trip a", "Cubao");
    is(await shown("MOA"), "", "MOA");
    is(await shown("SM Fairview"), "Trip a,Trip b", "SM Fairview");
    const labels = await p.locator("#pickup option").allInnerTexts();
    is(labels.filter(l => /fairview/i.test(l)).length, 1, "SM Fairview listed");
    is(labels.filter(l => /near the bus/i.test(l)).length, 0, "Cubao listed again with its detail");
    is(await shown(labels.find(l => /Tagaytay/.test(l))), "Trip c", "the place with HTML in its name");
    for (const width of [375, 768, 1280]) {
      await p.setViewportSize({ width, height: 900 });
      is(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `sideways scrolling at ${width}px`);
    }
  });

  // ---- Trip page with a keyboard
  await step("Trip: focus stays on + and the month arrow at their limits", async () => {
    await joiner.goto(`${base}/trip.html${J}#receipt-test`); await settle(joiner);
    const press = async (id, times) => { await joiner.locator("#" + id).focus(); for (let i = 0; i < times; i++) await joiner.keyboard.press("Enter"); await joiner.waitForTimeout(100); is(await focused(joiner), id, "focus"); };
    await press("plus", 6); is(await joiner.locator("#size").innerText(), "3", "joiners (3 slots left)");
    await press("minus", 6); is(await joiner.locator("#size").innerText(), "1", "joiners");
    await press("next-month", 3); is(await joiner.locator("#cal-month").innerText(), "April 2099", "month");
    await press("prev-month", 3); is(await joiner.locator("#cal-month").innerText(), "January 2099", "month");
    is(await joiner.locator("#prev-month").getAttribute("aria-disabled"), "true", "aria-disabled");
  });
  await step("Trip: your own booking reads \"You\" once", async () => {
    const t = await joiner.locator("#going").innerText();
    has(t, /You/, "who's going"); if (/You \(you\)/.test(t)) throw new Error("says You (you)");
  });

  // ---- Reserve and My trips
  await step("After reserving, the badge says the DP is pending, not paid", async () => {
    await joiner.evaluate(() => sessionStorage.setItem("trailpeak.pending", JSON.stringify({ tripId: "receipt-test", date: "2099-01-01", size: 1, pickup: 0 })));
    await joiner.goto(`${base}/reserve.html${J}`); await settle(joiner);
    await joiner.locator("#rv-en").fill("Rosa Cruz"); await joiner.locator("#rv-em").fill("9171234567");
    await joiner.locator("#agree").check(); await joiner.locator("#pay-btn").click();
    await joiner.locator("#done").waitFor();
    is((await joiner.locator(".ok-badge").innerText()).trim(), "DP pending", "badge");
  });
  for (const [what, act] of [
    ["move", async p => { await p.locator('[data-move="TP-CXD"]').click(); await p.locator('[data-move-form="TP-CXD"] button[type="submit"]').click(); }],
    ["cancel", async p => { await p.locator('[data-cancel="TP-CXD"]').click(); await p.locator('[data-cancel-yes="TP-CXD"]').click(); }],
  ]) await step(`My trips: a failed ${what} shows its error on that booking, not another one`, async () => {
    await joiner.goto(`${base}/mytrips.html${J}`); await settle(joiner);
    await act(joiner);
    await joiner.locator(".srv-err").waitFor();
    const at = await joiner.locator("article.booking", { has: joiner.locator(".srv-err") }).innerText();
    has(at, /TP-CXD/, "error is on");
  });

  // ---- Organizer
  let refuse = false;
  const org = await open({ answer: q => refuse && q.table === "departures" && q.update ? no : undefined });
  const K = "receipt-test|2099-01-01", dash = async () => { await org.goto(`${base}/dashboard.html`); await org.locator(`[data-close="${K}"]`).waitFor(); await settle(org); };
  await step("Dashboard: a date that can't be closed or cancelled says why on screen", async () => {
    await dash(); refuse = true;
    const row = org.locator(`[data-key="${K}"]`);
    await row.locator("[data-close]").click(); await row.getByText("The server said no.").waitFor({ timeout: 3000 });
    is(await focused(org, "data-close"), K, "focus after a failed close");
    await row.locator("[data-cancel]").click(); await row.locator("[data-confirm]").click(); await org.waitForTimeout(400);
    await row.getByText("The server said no.").waitFor({ timeout: 3000 });
    is(await focused(org, "data-confirm"), K, "focus after a failed cancel");
    refuse = false;
  });
  await step("Dashboard: focus stays by the date after Keep, Close, Reopen and Add date", async () => {
    await dash();
    await org.locator(`[data-cancel="${K}"]`).click(); await org.keyboard.press("Tab"); await org.keyboard.press("Enter");
    is(await focused(org, "data-cancel"), K, "focus after Keep the date");
    for (const word of ["Reopen", "Close"]) {
      await org.locator(`[data-close="${K}"]`).focus(); await org.keyboard.press("Enter");
      await org.locator(`[data-close="${K}"]`, { hasText: word }).waitFor(); await org.waitForTimeout(100);
      is(await focused(org, "data-close"), K, `focus when the button became ${word}`);
    }
    if (await org.locator(`[data-key="${K}"] .error`, { hasText: "said no" }).count()) throw new Error("old error still shown");
    await org.locator("#nd-receipt-test").fill("2099-05-05"); await org.locator("#nd-receipt-test").press("Enter");
    await org.locator('[data-key="receipt-test|2099-05-05"]').waitFor(); await org.waitForTimeout(100);
    is(await focused(org), "nd-receipt-test", "focus after Add date");
    await org.locator('[data-cancel="receipt-test|2099-05-05"]').click(); await org.keyboard.press("Enter");
    await org.locator('[data-key="receipt-test|2099-05-05"] .pill.cancelled').waitFor(); await org.waitForTimeout(100);
    is(await focused(org, "data-key"), "receipt-test|2099-05-05", "focus after cancelling a date");
  });
  await step("Post a trip: removing a row keeps focus and renumbers the rest", async () => {
    await org.goto(`${base}/organize.html`); await settle(org);
    await org.getByRole("button", { name: "Remove date 1" }).focus(); await org.keyboard.press("Enter");
    is(await focused(org, "aria-label"), "Remove date 1", "focus");
    await org.locator("#add-date").click();
    is((await org.locator('#dates input[type="date"]').evaluateAll(i => i.map(x => x.getAttribute("aria-label")))).join(), "Date 1,Date 2", "labels");
  });
  await step("Organizer sign-up doesn't say TrailPeak holds the DP or takes a commission", async () => {
    await joiner.goto(`${base}/organizer-signup.html${J}`); await settle(joiner);
    const t = await joiner.locator("main").evaluate(m => m.textContent);
    if (/deducts|minus TrailPeak|sends the rest/i.test(t)) throw new Error("still describes a commission");
    has(t, /straight to you/, "payout copy");
  });
  await step("Phone: the notice icon keeps its size", async () => {
    const phone = await open({ query: J, width: 375 });
    await phone.goto(`${base}/organizer-signup.html${J}`); await settle(phone);
    is(Math.round((await phone.locator("#s1 .proto-note svg").boundingBox()).width), 18, "icon width");
  });
  // Next year, "Jan 9" needs no year but last year's dates do.
  await step("Dates show the year only when it isn't this year", async () => {
    const p = await joiner.context().newPage();
    await p.clock.setFixedTime(new Date("2027-01-05T04:00:00Z"));
    for (const url of ["index.html", "trip.html", "mytrips.html", "dashboard.html", "reserve.html"]) {
      await p.goto(`${base}/${url}${url === "dashboard.html" ? "" : J}${url === "trip.html" ? "#receipt-test" : ""}`); await settle(p);
      const got = await p.evaluate(() => { const f = typeof nice === "function" ? nice : niceDate; return [f("2027-01-09"), f("2026-11-07")].join(" | "); });
      is(got, "Sat, Jan 9 | Sat, Nov 7, 2026", url);
    }
  });

  // ---- The unread count while a page stays open (TP-070). box.n: unread in the fake database now.
  const inbox = async (query = J) => {
    const row = i => ({ id: `u${i}`, user_id: "10000000-0000-0000-0000-000000000003", trip_id: "receipt-test", date: "2099-01-01", booking_ref: "TP-GONE", kind: "moved", summary: `Update number ${i}`, created_at: `2026-12-0${i}T01:00:00Z`, read_at: null });
    const box = { n: 1, asked: 0 };
    const p = await open({ query, answer: q => q.table !== "joiner_activity" ? undefined
      : q.count ? (box.asked++, { data: null, count: box.n, error: null }) : { data: Array.from({ length: box.n }, (_, i) => row(box.n - i)), error: null } });
    await p.clock.install();
    const minute = async () => { await p.clock.runFor(81000); await p.waitForTimeout(700); };
    return { box, p, minute, badge: p.locator(".acct-count") };
  };
  await step("Open page: a new update reaches the count within about a minute, and never closes the menu", async () => {
    const { box, p, minute, badge } = await inbox();
    await p.goto(`${base}/faq.html${J}`); await settle(p); is(await badge.innerText(), "1", "at first");
    box.asked = 0; await p.clock.runFor(30000); await p.waitForTimeout(300); is(box.asked, 0, "requests in the first half minute");
    box.n = 2; await minute(); is(await badge.innerText(), "2", "count"); if (box.asked > 2) throw new Error(`${box.asked} requests`);
    has(await p.locator(".acct summary").getAttribute("aria-label"), /2 new updates/, "label");
    await p.locator(".acct summary").click(); box.n = 3; await minute();
    is(await p.locator(".acct").evaluate(a => a.open), true, "menu open"); is(await badge.innerText(), "2", "count behind an open menu");
    await p.keyboard.press("Escape"); await p.evaluate(() => document.activeElement.blur()); await minute(); is(await badge.innerText(), "3", "count after closing it");
    box.n = 0; await minute(); is(await badge.count(), 0, "pill with nothing unread");
  });
  await step("My trips left open: new updates join the list and keyboard focus stays", async () => {
    const { box, p, minute } = await inbox();
    await p.goto(`${base}/mytrips.html${J}`); await settle(p); is(await p.locator("#upd-list li").count(), 1, "at first");
    await p.locator('[data-upd="u1"]').focus(); box.n = 3; await minute();
    is((await p.locator("#upd-list li").evaluateAll(l => l.map(x => x.dataset.updItem))).join(), "u3,u2,u1", "list");
    is(await p.locator("#upd-h").innerText(), "Updates · 3 new", "heading"); is(await p.locator("#live").innerText(), "2 new updates.", "announced");
    is(await focused(p, "data-upd"), "u1", "focus"); is(await p.locator(".acct-count").innerText(), "3", "avatar count");
  });
  await step("Updates: a count asked for before marking as read isn't shown after", async () => {
    const { p, box } = await inbox(); let slow = 0;
    await p.route("**/test-api", async r => { const q = JSON.parse(r.request().postData() || "{}"); if (slow && q.table === "joiner_activity" && q.count) { await new Promise(ok => setTimeout(ok, 900)); return r.fulfill({ json: { data: null, count: 5, error: null } }); } return r.fallback(); });
    await p.goto(`${base}/mytrips.html${J}`); await settle(p); slow = 1;
    const asked = p.waitForRequest(r => /"count":true/.test(r.postData() || "")); p.evaluate(() => { TP.refreshUpdates(0); }); await asked;
    await p.locator("#upd-read").click(); await p.waitForTimeout(1500);
    is(await p.locator("#upd-h").innerText(), "Updates", "heading"); is(await p.locator(".acct-count").count(), 0, "avatar count");
  });

  // ---- Mobile numbers: the ways people type them, saved in one format
  const typed = ["917 123 4567", "0917 123 4567", "+63 917 123 4567"], wrong = ["0917 123 456", "0917 123 45678", "02 8123 4567"], saved = "+63 917 123 4567";
  await step("Sign-in: 917…, 0917… and +63 917… all save as +63 917 123 4567", async () => {
    const got = [];
    const p = await open({ query: J, answer: q => q.table !== "profiles" ? undefined : q.update ? (got.push(q.update.phone), { data: null, error: null })
      : { data: { id: "10000000-0000-0000-0000-000000000003", name: "Test Joiner", phone: "", role: "joiner" }, error: null } });
    // The fake sign-in has no onAuthStateChange, which this page listens to.
    await p.route("**/config.js", async r => { const res = await r.fetch(); await r.fulfill({ response: res, body: (await res.text()).replace("auth:{getSession", "auth:{onAuthStateChange:()=>{},getSession") }); });
    // Saving goes on to index.html, without the joiner setting: there the two fake accounts differ, so the
    // page keeps reloading and can interrupt the next visit. Only arriving matters here, so it's an empty page.
    await p.route(/\/index\.html$/, r => r.fulfill({ contentType: "text/html", body: "<title>Search</title>" }));
    for (const number of [...wrong, ...typed]) {
      await p.goto(`${base}/signin.html${J}`); await p.locator("#pphone").waitFor();
      await p.locator("#pphone").fill(number); await p.locator("#agree").check();
      const before = got.length;
      await p.locator('#step-profile button[type="submit"]').click(); await p.waitForTimeout(300);
      if (wrong.includes(number)) { is(got.length, before, `${number} saved`); is(await focused(p), "pphone", `focus after ${number}`); }
      // Saving moves on to the search page. Wait for that, or it can interrupt the next visit on a slow machine.
      else { await p.waitForURL(/index\.html/); is(got.at(-1), saved, number); }
    }
    is(got.length, typed.length, "saves");
    // It ends on a page without the joiner setting, where the fake sign-in and the made-up profile are
    // different people: left open, it reloads forever and slows every later step.
    await p.context().close();
  });
  await step("Organizer sign-up: mobile and wallet numbers do the same", async () => {
    const got = [];
    const p = await open({ query: J, answer: q => q.name === "apply_as_organizer" ? (got.push([q.args.p_phone, q.args.p_payout.number].join(" | ")), { data: null, error: null }) : undefined });
    const photo = { name: "id.png", mimeType: "image/png", buffer: Buffer.from("x") };
    for (const number of typed) {
      await p.goto(`${base}/organizer-signup.html${J}`); await settle(p);
      await p.locator("#org").fill("Test Trails");
      for (const bad of wrong) { await p.locator("#phone").fill(bad); await p.locator('#s1 button[type="submit"]').click(); is(await p.locator("#s1").isVisible(), true, `still on step 1 after ${bad}`); }
      await p.locator("#phone").fill(number); await p.locator('#s1 button[type="submit"]').click();
      await p.locator("#idtype").selectOption({ index: 1 }); await p.locator("#idfront").setInputFiles(photo); await p.locator("#selfie").setInputFiles(photo);
      await p.locator('#s2 button[type="submit"]').click(); await p.locator("#skip3").click();
      for (const bad of wrong) { await p.locator("#wnum").fill(bad); await p.locator('#s4 button[type="submit"]').click(); is(await p.locator("#s4").isVisible(), true, `still on step 4 after ${bad}`); }
      await p.locator("#wnum").fill(number); await p.locator('#s4 button[type="submit"]').click();
      await p.locator("#s5").waitFor();
      is(got.at(-1), `${saved} | ${saved}`, number);
    }
  });
  await step("Reserve sends the profile's number as the wallet number, however it was stored", async () => {
    for (const phone of [saved, "0917 123 4567"]) {
      let sent;
      const p = await open({ query: J, answer: q => q.name === "book_trip" ? (sent = q.args.p_wallet_number, { data: { ref: "TP-LOCAL" }, error: null })
        : q.table === "profiles" ? { data: { id: "10000000-0000-0000-0000-000000000003", name: "Test Joiner", phone, role: "joiner" }, error: null } : undefined });
      await p.evaluate(() => sessionStorage.setItem("trailpeak.pending", JSON.stringify({ tripId: "receipt-test", date: "2099-01-01", size: 1, pickup: 0 })));
      await p.goto(`${base}/reserve.html${J}`); await settle(p);
      await p.locator("#rv-en").fill("Rosa Cruz"); await p.locator("#rv-em").fill("9181234567");
      await p.locator("#agree").check(); await p.locator("#pay-btn").click(); await p.locator("#done").waitFor();
      is(sent, saved, `stored as ${phone}`);
    }
  });

  // ---- Profile details on the reserve page (TP-058)
  // One made-up profile, changed by saves like the real one. booked: what the reserve page sends.
  const withProfile = async (profile, width) => {
    const box = { profile: { id: "10000000-0000-0000-0000-000000000003", name: "Test Joiner", phone: saved, role: "joiner", ...profile }, booked: null, saves: [] };
    const p = await open({ query: J, width, answer: q => q.name === "book_trip" ? (box.booked = q.args, { data: { ref: "TP-LOCAL" }, error: null })
      : q.table !== "profiles" ? undefined : q.update ? (box.saves.push(q.update), Object.assign(box.profile, q.update), { data: null, error: null }) : { data: box.profile, error: null } });
    await p.evaluate(() => sessionStorage.setItem("trailpeak.pending", JSON.stringify({ tripId: "receipt-test", date: "2099-01-01", size: 2, pickup: 0 })));
    await p.goto(`${base}/reserve.html${J}`); await settle(p);
    return { p, box };
  };
  const rosa = { name: "Rosa Reyes", relation: "Mother", phone: "+63 918 765 4321" };
  await step("Reserve: the profile's age and emergency contact go into the booking without asking again", async () => {
    const { p, box } = await withProfile({ age_group: "adult", emergency: rosa });
    has(await p.locator(".jd-you").first().innerText(), /You\s+Test Joiner · 18 or older/, "Joiner 1 card");
    is(await p.locator("select#rv-a1").count(), 0, "age question"); is(await p.locator("#rv-en").isVisible(), false, "contact fields");
    await p.locator("#rv-n2").fill("Ana Cruz"); await p.locator("#agree").check(); await p.locator("#pay-btn").click(); await p.locator("#done").waitFor();
    is(box.booked.p_booker.age, "adult", "age"); is(JSON.stringify(box.booked.p_emergency), JSON.stringify(rosa), "contact"); is(box.saves.length, 0, "profile saves");
  });
  await step("Reserve: someone else for one trip leaves the profile alone unless the box is ticked", async () => {
    for (const keep of [false, true]) {
      const { p, box } = await withProfile({ age_group: "adult", emergency: rosa });
      await p.locator("[data-em-edit]").click(); is(await focused(p), "rv-en", "focus"); is(await p.locator("#rv-esave").isChecked(), false, "ticked at first");
      await p.locator("#rv-en").fill("Leo Cruz"); if (keep) await p.locator("#rv-esave").check();
      await p.locator("#rv-n2").fill("Ana Cruz"); await p.locator("#agree").check(); await p.locator("#pay-btn").click(); await p.locator("#done").waitFor(); await p.waitForTimeout(300);
      is(box.booked.p_emergency.name, "Leo Cruz", "booking"); is(box.profile.emergency.name, keep ? "Leo Cruz" : "Rosa Reyes", `profile, box ${keep ? "ticked" : "not ticked"}`);
    }
  });
  await step("Edit in profile and back: typed joiners are kept, the new age is used, signing out clears them", async () => {
    const { p, box } = await withProfile({ age_group: "adult", emergency: rosa }, 375);
    await p.locator("#rv-n2").fill("Ana Cruz"); await p.locator("#rv-m2").fill("9170000000"); await p.locator("#listme").check();
    await p.route(/\/profile\.html$/, r => r.fulfill({ contentType: "text/html", body: "<title>Profile</title>" }));   // the link drops the test's joiner setting
    await p.locator("a.jd-you-link").click(); await p.waitForURL(/profile\.html/);
    await p.goto(`${base}/profile.html${J}`); await settle(p);
    await p.locator("#pf-back").waitFor(); await p.locator("#p-age").selectOption("minor"); await p.locator("#p-mob").fill("9190000000"); await p.locator("#pf-save").click();
    await p.locator("#pf-saved", { hasText: "Saved." }).waitFor(); is(box.saves.at(-1).age_group, "minor", "saved age");
    await p.goto(`${base}/reserve.html${J}`); await settle(p);
    is(await p.locator("#rv-n2").inputValue(), "Ana Cruz", "name"); is(await p.locator("#wnum").inputValue(), "9190000000", "number changed in the profile"); is(await p.locator("#rv-m2").inputValue(), "9170000000", "mobile"); is(await p.locator("#listme").isChecked(), true, "listed box");
    has(await p.locator(".jd-you").first().innerText(), /Under 18/, "age on the card"); is(await p.locator("#rv-gbox1").isVisible(), true, "guardian question");
    await p.goto(`${base}/profile.html${J}`); await settle(p); is(await p.locator("#pf-back").isVisible(), false, "Back link once used");
    is(await p.evaluate(() => { setPending({ ...getPending(), draft: { companions: [{ name: "Ana" }] } }); clearLocalAccount(); return JSON.stringify(getPending()).includes("Ana"); }), false, "names left after signing out");
  });

  // ---- The trip page's Reserve button
  await step("Trip: a tap on Reserve isn't lost when the page's data arrives just after it", async () => {
    const p = await open({ query: J });
    await p.evaluate(() => localStorage.setItem("trailpeak.bookings", "[]"));   // an old copy, so the refresh finds changes
    let release; const held = new Promise(ok => { release = ok; });
    await p.route("**/test-api", async r => { if (/"table":"reviews"/.test(r.request().postData() || "")) await held; await r.continue().catch(() => {}); });
    await p.route("**/reserve.html", async r => { await new Promise(ok => setTimeout(ok, 1000)); await r.continue().catch(() => {}); });   // slow signal
    await p.goto(`${base}/trip.html${J}#receipt-test`);
    await p.locator("#reserve").click({ noWaitAfter: true }); release();
    await p.waitForURL(/reserve\.html/, { timeout: 5000 });
  });
  await step("Trip: Reserve shows only once it works", async () => {
    const p = await open({ query: J });
    await p.route("**/trips.js", async r => { await new Promise(ok => setTimeout(ok, 1500)); await r.continue(); });   // slow signal
    await p.goto(`${base}/trip.html${J}#receipt-test`, { waitUntil: "commit" });
    await p.locator("#book").waitFor({ state: "attached" }); await p.waitForTimeout(300);
    is(await p.locator("#reserve").isVisible(), false, "Reserve visible before the page is ready");
    await p.locator("#reserve").waitFor();
  });
  await step("Phone: the bottom Reserve bar goes to the booking panel and keeps the trip", async () => {
    const p = await open({ query: J, width: 375 });
    await p.goto(`${base}/trip.html${J}#receipt-test`); await settle(p);
    for (const [link, target] of [[".mobile-bar a", "book"], ['#dp-note a[href="#how-booking-works"]', "how-booking-works"]]) {
      await p.locator(link).click(); await settle(p);
      is(await p.locator("h1").innerText(), "Local receipt test hike", `page after ${link}`);
      is(new URL(p.url()).hash, "#receipt-test", "address");
      const y = (await p.locator("#" + target).boundingBox()).y;
      if (y < 64 || y > 400) throw new Error(`${target} is at ${Math.round(y)}px, not just under the header`);
    }
    await p.locator(".mobile-bar a").click(); await p.locator("#reserve").click(); await p.waitForURL(/reserve\.html/);
  });
  for (const [url, title] of [[`trip.html${J}#receipt-test`, "Local receipt test hike"], [`org.html${J}#local-trail-test`, "Local Trail Test"]]) {
    await step(`Skip to content keeps ${url.split("?")[0]} on the same page`, async () => {
      await joiner.goto(`${base}/faq.html${J}`); await joiner.goto(`${base}/${url}`); await settle(joiner);
      await joiner.locator(".skip").focus(); await joiner.keyboard.press("Enter"); await settle(joiner);
      is(await joiner.locator("h1").innerText(), title, "heading"); is(await focused(joiner), "main", "focus");
    });
  }
  // ---- Data that arrives while someone is already using the page
  const slowSlots = (p, ms) => p.route("**/test-api", async r => { if (/"all_slots"/.test(r.request().postData() || "")) await new Promise(ok => setTimeout(ok, ms)); await r.continue().catch(() => {}); });
  await step("First visit on a slow signal: typing a search early keeps it, and the trips still arrive", async () => {
    for (const [typed, shows] of [["batangas", ".card"], ["nowhere", ".empty"]]) {
      const p = await open({ query: J, warm: false, width: 375 });
      await slowSlots(p, 1500);
      await p.goto(`${base}/index.html${J}`); await p.getByText("Loading trips…").waitFor();
      await p.locator("#where").fill(typed);
      await p.locator(shows).waitFor({ timeout: 8000 }); await settle(p);
      is(await p.locator("#where").inputValue(), typed, "typed search");
      is(await focused(p), "where", "focus");
      is(await p.locator("#grid").getAttribute("aria-busy"), null, "still marked as loading");
    }
  });
  await step("First visit, trips arrive before the page's own script: they still show", async () => {
    const p = await open({ query: J, warm: false });
    await p.route("**/cards.js", async r => { await new Promise(ok => setTimeout(ok, 2500)); await r.continue(); });
    await p.goto(`${base}/index.html${J}`, { waitUntil: "commit" });
    await p.locator("#where").fill("batangas");
    await p.locator(".card").waitFor({ timeout: 8000 });
  });
  await step("Dashboard: an open Cancel date question stays when new data arrives", async () => {
    const p = await open();
    await p.goto(`${base}/dashboard.html`); await p.locator(`[data-cancel="${K}"]`).waitFor(); await settle(p);
    // An old saved copy, so the refresh finds changes.
    await p.evaluate(() => { const c = JSON.parse(localStorage.getItem("trailpeak.cache.v1")); c.settings = {}; c.reviews = [{ tripId: "gone", stars: 5 }]; localStorage.setItem("trailpeak.cache.v1", JSON.stringify(c)); });
    await slowSlots(p, 1000);
    await p.goto(`${base}/dashboard.html`);
    await p.locator(`[data-cancel="${K}"]`).click(); await p.locator(".confirm").waitFor();
    await p.waitForTimeout(3000);
    is(await p.locator(".confirm").count(), 1, "question still open");
  });

  // ---- FAQ (TP-040)
  await step("FAQ: linked from the trip page and the organizer page, and says what organizers are responsible for", async () => {
    for (const url of [`trip.html${J}#receipt-test`, `org.html${J}`]) {
      await joiner.goto(`${base}/faq.html${J}`); await joiner.goto(`${base}/${url}`); await settle(joiner);
      is(await joiner.locator('footer a[href="faq.html"]').isVisible(), true, `FAQ link on ${url}`);
    }
    await joiner.locator('footer a[href="faq.html"]').click(); await joiner.waitForURL(/faq\.html/);
    has(await joiner.locator("#responsibilities + p").innerText(), /doesn't run trips/, "who runs the trip");
    is(await joiner.getByRole("heading", { name: /Demo: not a real check/ }).count(), 1, "demo checks explained");
  });
  await step("Terms: payments go straight to the organizer, and nothing calls them simulated", async () => {
    await joiner.goto(`${base}/terms.html${J}`); const text = await joiner.locator("main").innerText();
    has(text, /directly to the organizer by GCash or Maya/, "how payment works"); is(/simulated/i.test(text), false, "says simulated");
    await joiner.goto(`${base}/privacy.html${J}`); has(await joiner.locator("main .summary").innerText(), /or handle your payments/, "privacy summary");
  });

  // ---- Post a trip offers only what is saved
  await step("Post a trip: no photo picker or own policy, and the standard policy is listed", async () => {
    for (const q of ["", "?edit=receipt-test"]) {
      await org.goto(`${base}/organize.html${q}`); await settle(org);
      is(await org.locator('input[type="file"]:not(#gpx-file), input[name="policy"], #policy-own').count(), 0, "controls that save nothing");
      is(await org.locator("#f-policy li").count(), 4, "policy rules");
      has(await org.locator("#photo-hint").innerText(), /default photo|general trail photo/, "photo note");
    }
  });
  await step("FAQ doesn't promise an organizer's own policy", async () => {
    await org.goto(`${base}/faq.html`);
    if (/own policy/i.test(await org.locator("main").innerText())) throw new Error("still mentions it");
  });
  // ---- A closed mountain (TP-041). The made-up closure covers the date people are booked on.
  const shutRow = { trip_id: "receipt-test", date: "2099-01-01", mountain: "Mt. Test", closed_until: "2099-01-31", source: "Park <b>page</b>", reason: "Trail recovery", checked_at: "2026-12-20T01:00:00Z" };
  const closed = q => q.name === "closed_departures" ? { data: [shutRow], error: null } : undefined;
  const says = /Mt\. Test is closed through Jan 31, 2099: Trail recovery \(source: Park <b>page<\/b>, checked Dec 20/;
  const shutJ = await open({ query: J, answer: closed });
  await step("Closed mountain: the trip page says so and that date can't be picked", async () => {
    await shutJ.goto(`${base}/trip.html${J}#receipt-test`); await settle(shutJ);
    has(await shutJ.locator("#closure").innerText(), says, "notice");
    while (await shutJ.locator("#prev-month").getAttribute("aria-disabled") !== "true") await shutJ.locator("#prev-month").click();
    const day = shutJ.locator('.day.closed[aria-label*="Jan 1, 2099"]');
    is(await day.isDisabled(), true, "date switched off"); has(await day.getAttribute("aria-label"), /Mt\. Test is closed/, "label");
    is(await shutJ.locator('.day.open[data-date="2099-01-01"]').count(), 0, "bookable");
  });
  await step("Closed mountain: a saved Reserve link explains why", async () => {
    await shutJ.evaluate(() => setPending({ tripId: "receipt-test", date: "2099-01-01", size: 1, pickup: 0 }));
    await shutJ.goto(`${base}/reserve.html${J}`); await settle(shutJ);
    is(await shutJ.locator("#missing h1").innerText(), "The mountain is closed on that date", "heading");
    has(await shutJ.locator("#missing .lead").innerText(), says, "reason"); is(await shutJ.locator("#reserve").isVisible(), false, "form");
  });
  await step("Closed mountain: My trips tells the booked joiner their booking stands", async () => {
    await shutJ.goto(`${base}/mytrips.html${J}`); await settle(shutJ);
    const lines = shutJ.locator(".due", { hasText: "Trail closure." });
    if (!await lines.count()) throw new Error("no closure line");
    has(await lines.first().innerText(), says, "line"); has(await lines.first().innerText(), /still in place/, "line");
  });
  const shutO = await open({ answer: closed });
  await step("Closed mountain: the dashboard flags the date and won't open the outside-booking form", async () => {
    await shutO.goto(`${base}/dashboard.html`); await settle(shutO);
    const row = shutO.locator('.date-row[data-key="receipt-test|2099-01-01"]');
    has(await row.innerText(), says, "row"); has(await row.innerText(), /booked: use Cancel for weather/, "row");
    is(await shutO.locator(".date-row", { hasText: "Trail closed" }).count(), 1, "flagged dates");
    await row.locator("[data-view]").click(); await shutO.locator("#add-out").click();
    has(await shutO.locator("#out-panel").innerText(), says, "panel"); is(await shutO.locator("#out-form").count(), 0, "form");
  });
  // ---- An open trip page keeps up (found on staging, #46): it used to show a closed date as bookable
  // when it was already open, or when anything was tapped before the fresh data arrived.
  const jan = p => p.locator('.day.open[data-date="2099-01-01"]');
  const toJan = async p => { while (await p.locator("#prev-month").getAttribute("aria-disabled") !== "true") await p.locator("#prev-month").click(); };
  // live.shut: closed now? live.fail: the closures request fails. live.slow(name): hold that request back.
  const livePage = async () => {
    const live = { shut: false, fail: false, hold: () => 0 }, p = await open({ query: J });
    await p.route("**/test-api", async r => {
      const q = JSON.parse(r.request().postData() || "{}"), ms = live.hold(q); if (ms) await new Promise(ok => setTimeout(ok, ms));
      if (q.name !== "closed_departures") return r.continue();
      return r.fulfill({ json: live.fail ? { data: null, error: { message: "Timed out" } } : { data: live.shut ? [shutRow] : [], error: null } });
    });
    const comeBack = async () => { await p.waitForTimeout(3100); await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))); await settle(p); };
    return { live, p, comeBack };
  };
  await step("Trip left open: a closure and a reopening show when you come back to it", async () => {
    const { live, p, comeBack } = await livePage();
    await p.goto(`${base}/trip.html${J}#receipt-test`); await settle(p); await toJan(p); await jan(p).click(); await p.locator("#plus").click();
    live.shut = true; await comeBack();
    is(await p.locator("#closure").isVisible(), true, "notice"); is(await jan(p).count(), 0, "closed date bookable");
    has(await p.locator("#picked-date").innerText(), /Jan 1, 2099/, "chosen date kept");
    has(await p.locator("#reserve-note").innerText(), /Mt\. Test is closed on this date/, "reason");
    await p.locator("#reserve").click({ force: true }); await settle(p); has(p.url(), /trip\.html/, "Reserve must not leave");
    live.fail = true; await comeBack();
    is(await p.locator("#closure").isVisible(), true, "notice after a failed closures request"); is(await jan(p).count(), 0, "bookable after a failed request");
    live.fail = live.shut = false; await comeBack();
    is(await p.locator("#closure").isVisible(), false, "notice after reopening"); is(await jan(p).count(), 1, "bookable again");
    is(await p.locator("#reserve-note").innerText(), "", "old reason"); is(await p.locator("#reserve").getAttribute("aria-disabled"), "false", "Reserve off");
    await p.locator("#reserve").click(); await p.waitForURL(/reserve\.html/);
  });
  // The staging check for #46 failed here: the browser never said the visitor came back to the tab.
  await step("Trip left on screen: a closure shows with no tab switch, focus or tap", async () => {
    const { live, p } = await livePage();
    await p.goto(`${base}/trip.html${J}#receipt-test`); await settle(p); await toJan(p); await jan(p).click();
    live.shut = true; await p.locator("#closure").waitFor({ timeout: 25000 });
    is(await jan(p).count(), 0, "bookable"); is(await p.locator("#reserve").getAttribute("aria-disabled"), "true", "Reserve off");
  });
  await step("Trip: coming back from another window checks again", async () => {
    const { live, p } = await livePage();
    await p.goto(`${base}/trip.html${J}#receipt-test`); await settle(p); live.shut = true; await p.waitForTimeout(3100);
    await p.evaluate(() => window.dispatchEvent(new Event("focus"))); await p.locator("#closure").waitFor({ timeout: 3000 });
  });
  await step("Trip: Reserve checks the date first, and goes on when that check fails", async () => {
    const { live, p } = await livePage();
    await p.goto(`${base}/trip.html${J}#receipt-test`); await settle(p); await toJan(p); await jan(p).click();
    live.shut = true; await p.locator("#reserve").click(); await settle(p);
    has(p.url(), /trip\.html/, "must stay"); has(await p.locator("#reserve-note").innerText(), /Mt\. Test is closed on this date/, "reason");
    const b = await livePage();
    await b.p.goto(`${base}/trip.html${J}#receipt-test`); await settle(b.p); await toJan(b.p); await jan(b.p).click();
    b.live.hold = q => q.name === "all_slots" ? 9000 : 0; await b.p.locator("#reserve").click(); await b.p.waitForURL(/reserve\.html/, { timeout: 6000 });
  });
  await step("Trip: fewer slots left than chosen is said, not changed quietly", async () => {
    const { p } = await livePage(); let left = null;
    await p.route("**/test-api", async r => {
      if (left === null || JSON.parse(r.request().postData() || "{}").name !== "all_slots") return r.fallback();
      const a = await (await r.fetch()).json(); a.data = a.data.map(s => s.date === "2099-01-01" ? { ...s, left_count: left } : s); return r.fulfill({ json: a });
    });
    await p.goto(`${base}/trip.html${J}#receipt-test`); await settle(p); await toJan(p); await jan(p).click(); await p.locator("#plus").click();
    is(await p.locator("#size").innerText(), "2", "joiners"); left = 1; await p.locator("#reserve").click(); await settle(p);
    has(p.url(), /trip\.html/, "must stay"); has(await p.locator("#reserve-note").innerText(), /Only 1 slot is left now/, "note");
  });
  // ---- Another date that fits the group (TP-047). days.left: slots per date; the rest of the fake data stays.
  const datesPage = async (days, extra = {}) => {
    const s = { days }, p = await open({ query: J, ...extra });
    await p.route("**/test-api", async r => {
      const q = JSON.parse(r.request().postData() || "{}");
      if (q.name !== "all_slots") return r.fallback();
      const a = await (await r.fetch()).json(), row = a.data.find(d => d.date === "2099-01-01");
      a.data = Object.entries(s.days).map(([date, d]) => ({ ...row, date, left_count: d.left, capacity: 10, status: d.status || "open" }));
      return r.fulfill({ json: a });
    });
    await p.goto(`${base}/trip.html${J}#receipt-test`); await settle(p); await p.reload(); await settle(p);
    return { s, p, others: p.locator("#others [data-other]") };
  };
  const offered = async o => (await o.evaluateAll(b => b.map(x => x.dataset.other))).join(" ");
  await step("Full date: offers only dates that fit the group, and keeps the group size", async () => {
    const { s, p, others } = await datesPage({ "2099-01-01": { left: 5 }, "2099-01-08": { left: 2 }, "2099-01-15": { left: 9, status: "closed" }, "2099-01-22": { left: 9, status: "cancelled" }, "2099-02-05": { left: 4 }, "2099-03-05": { left: 3 }, "2099-04-02": { left: 8 }, "2099-05-07": { left: 8 } });
    is(await p.locator("#others").isVisible(), false, "offers with slots to spare");
    await jan(p).click(); await p.locator("#plus").click(); await p.locator("#plus").click();
    s.days["2099-01-01"].left = 0; await p.locator("#reserve").click(); await settle(p);
    has(await p.locator("#reserve-note").innerText(), /This date is full/, "reason");
    is(await offered(others), "2099-02-05 2099-03-05 2099-04-02", "dates"); has(await p.locator("#others").innerText(), /enough slots for 3/, "label");
    await others.first().focus(); await p.keyboard.press("Enter");
    has(await p.locator("#picked-date").innerText(), /Feb 5, 2099/, "date"); is(await p.locator("#size").innerText(), "3", "joiners");
    is(await focused(p), "reserve", "focus"); is(await p.locator("#reserve").getAttribute("aria-disabled"), "false", "Reserve off");
    has(await p.locator("#cal-month").innerText(), /February/i, "calendar"); is(await p.locator("#others").isVisible(), false, "offers after picking");
    await p.locator("#reserve").click(); await p.waitForURL(/reserve\.html/); await settle(p);
    has(await p.locator("#sum-lines").innerText(), /Joiners\s*3/, "reserve page");
  });
  await step("Group at the date's limit: offers dates with more slots, never a closed mountain's", async () => {
    const { p, others } = await datesPage({ "2099-01-01": { left: 9 }, "2099-02-05": { left: 2 }, "2099-03-05": { left: 2 }, "2099-04-02": { left: 6 } }, { answer: closed });
    is(await offered(others), "", "offers before the limit"); await p.locator("#plus").click();
    is(await offered(others), "2099-04-02", "dates"); has(await p.locator("#others").innerText(), /Need more slots/, "label");
    await p.locator("#minus").click(); is(await p.locator("#others").isVisible(), false, "offers below the limit");
  });
  await step("Every date full: says so and points to the organizer", async () => {
    const { p, others } = await datesPage({ "2099-01-01": { left: 0 }, "2099-02-05": { left: 0 } });
    is(await others.count(), 0, "dates"); has(await p.locator("#others").innerText(), /No other open dates yet.*Ask the organizer/, "line");
  });
  await step("Trip: a tap before fresh data arrives doesn't keep a closed date bookable", async () => {
    const { live, p } = await livePage(); live.shut = true; live.hold = () => 1000;
    await p.goto(`${base}/trip.html${J}#receipt-test`); await p.locator("#next-month").click(); await p.waitForTimeout(3500); await toJan(p);
    is(await p.locator("#closure").isVisible(), true, "notice"); is(await jan(p).count(), 0, "bookable");
  });
  await step("Trip: a closure doesn't wait for slow account requests", async () => {
    const { live, p } = await livePage(); live.shut = true; live.hold = q => q.name === "expire_holds" ? 8000 : 0;
    await p.goto(`${base}/trip.html${J}#receipt-test`); await p.locator("#closure").waitFor({ timeout: 4000 });
  });
  await step("Trip: fresh data that arrives before the page's own script still shows", async () => {
    const { live, p } = await livePage(); live.shut = true; live.hold = q => q.name === "expire_holds" ? 8000 : 0;
    // A slow extra script between trips.js (draws from saved data) and the page's own script.
    await p.route("**/gap.js", async r => { await new Promise(ok => setTimeout(ok, 1500)); await r.fulfill({ contentType: "text/javascript", body: "" }); });
    await p.route("**/trip.html*", async r => {
      const page = await r.fetch(), tag = '<script src="trips.js"></script>';
      await r.fulfill({ response: page, body: (await page.text()).replace(tag, tag + '<script src="gap.js"></script>') });
    });
    await p.goto(`${base}/trip.html${J}#receipt-test`); await p.locator("#closure").waitFor({ timeout: 4000 });
    is(await jan(p).count(), 0, "bookable");
  });
  // ---- Trip tags and entry filters (TP-039)
  const tagged = (over = {}) => q => q.table === "trips" && !q.update && !q.insert ? { data: Object.entries({ "receipt-test": {}, ...over }).map(([id, d]) => ({ id, organizer_id: "10000000-0000-0000-0000-000000000001", org_name: "Local Trail Test", status: "published", details: { title: id, place: "Batangas", level: "moderate", score: 4, masl: 800, group: 10, fee: 1000, dp: 500, meet: "2:00 AM", typeLabel: "Day hike", hours: "5 hrs", photo: "1681287622401-9a77374ce790", pickups: [{ place: "Cubao", time: "2:00 AM", area: "Cubao", drop: "Cubao" }], incl: [], excl: [], itinerary: [], about: ["A hike."], gallery: [], who: [], ...d } })), error: null }
    : q.name === "all_slots" ? { data: Object.keys({ "receipt-test": {}, ...over }).map(id => ({ trip_id: id, date: "2099-01-01", left_count: 5, status: "open" })), error: null } : undefined;
  const titles = async p => (await p.locator("#grid .card-title").allInnerTexts()).sort().join(" ");
  const press = (p, name) => p.locator(".filters button", { hasText: name }).last().click();
  await step("Search: tags combine with each other and with the difficulty, and Clear search resets them", async () => {
    const p = await open({ query: J, width: 375, answer: tagged({ "receipt-test": { tags: ["Camping"] }, easy1: { level: "easy", score: 2, tags: ["Camping", "Sunrise"] }, hard1: { level: "hard", score: 7, tags: ["Sunrise"] } }) });
    is((await p.locator("#tag-filters button").allInnerTexts()).join(), "Sunrise,Camping", "only tags in use");
    has(await p.locator("#tag-note").innerText(), /don't tell you if you're fit/, "note");
    await press(p, "Moderate and up"); is(await titles(p), "hard1 receipt-test", "moderate and up");
    await press(p, "Easy"); is(await titles(p), "easy1", "easy"); await press(p, "All"); is(await titles(p), "easy1 hard1 receipt-test", "all");
    await press(p, "Sunrise"); is(await titles(p), "easy1 hard1", "Sunrise"); await press(p, "Moderate and up"); is(await titles(p), "hard1", "Sunrise, moderate and up");
    await press(p, "Camping"); is(await titles(p), "", "both tags"); has(await p.locator(".empty").innerText(), /fewer tags/, "hint");
    await p.locator("#reset").click(); is(await titles(p), "easy1 hard1 receipt-test", "after clearing");
    is(await p.locator('#tag-filters [aria-pressed="true"]').count(), 0, "tags still on");
  });
  await step("Search: region shortcuts narrow the trips, work with the other filters, and Clear search resets them", async () => {
    const p = await open({ query: J, width: 375, answer: tagged({ "receipt-test": { place: "Nasugbu, Batangas" }, pulag1: { place: "Kabayan, Benguet", level: "hard", score: 7 }, twin1: { place: "Tanay, Rizal", peaks: [{ title: "Mt. Ulap", place: "Itogon, Benguet", masl: 1846, score: 3 }] }, typed1: { place: "Somewhere nice" } }) });
    const row = p.locator("#region-filters"), on = row.locator('[aria-pressed="true"]');
    is((await row.locator("button").allInnerTexts()).join(), "Cordillera,Calabarzon", "only regions in use, north to south");
    const n = async () => p.locator("#grid .card-title").count();
    await press(p, "Cordillera"); is(await n(), 2, "Cordillera, with the twin hike"); has(await p.locator("#count").innerText(), /^2 trips/, "announced count");
    await press(p, "Calabarzon"); is(await n(), 2, "Calabarzon"); is(await on.count(), 1, "one at a time");
    await press(p, "Hard"); is(await n(), 0, "with difficulty"); has(await p.locator(".empty").innerText(), /another region/, "hint");
    await p.locator("#reset").click(); is(await n(), 4, "after clearing"); is(await on.count(), 0, "still on");
    await press(p, "Cordillera"); await press(p, "Cordillera"); is(await n(), 4, "tapped again");
  });
  await step("Search: with trips in one region there's no region row", async () => {
    const p = await open({ query: J, answer: tagged({ "receipt-test": { place: "Nasugbu, Batangas" }, other: { place: "Tanay, Rizal" } }) });
    is(await p.locator("#region-filters").isVisible(), false, "row"); is(await p.locator("#grid .card-title").count(), 2, "trips");
  });
  // ---- Trail recordings (TP-036)
  // A loop: 1,200 points, up 300 m and down again. ele: height for point i, or null for none.
  const gpx = ({ n = 1200, ele = i => 500 + 300 * Math.sin(Math.PI * i / (n - 1)), lat = 14.04, head = "", time = true } = {}) => `<?xml version="1.0"?>${head}<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>Home to summit</name><trkseg>${Array.from({ length: n }, (_, i) => {
    const a = 2 * Math.PI * i / (n - 1), h = ele(i); return `<trkpt lat="${(lat + 0.01 * Math.sin(a)).toFixed(6)}" lon="${(120.8 + 0.01 * Math.cos(a)).toFixed(6)}">${h === null ? "" : `<ele>${h.toFixed(1)}</ele>`}${time ? `<time>2026-11-30T${String(20 + Math.floor(i / 600)).padStart(2, "0")}:15:00Z</time>` : ""}</trkpt>`; }).join("")}</trkseg></trk></gpx>`;
  const put = async (p, text, name = "hike.gpx") => { await p.locator("#gpx-file").setInputFiles({ name, mimeType: "application/gpx+xml", buffer: Buffer.from(text) }); await p.waitForTimeout(400); return p.locator("#gpx-msg").innerText(); };
  const lines = async l => (await l.innerText()).replace(/\s+/g, " ");
  let savedTrack;
  await step("GPX: read and previewed on the device, needs permission, then saved small and without times", async () => {
    let sent; const p = await open({ answer: q => { if (q.table === "trips" && q.update) { sent = q.update.details; return { data: null, error: null }; } } }), out = [];
    p.on("request", r => out.push(r.postData() || ""));
    await p.goto(`${base}/organize.html?edit=receipt-test`); await settle(p);
    is(await p.locator("#gpx-ok-row").isVisible(), false, "permission box before a file");
    has(await put(p, gpx()), /Recording read.*everyone can see it/, "message");
    has(await lines(p.locator("#gpx-preview")), /Distance 6\.9 km Total climb 30\d m Highest 800 MASL Lowest 500 MASL/i, "preview");
    if (out.some(t => /trkpt|120\.8/.test(t))) throw new Error("the file left the device before saving");
    await p.locator("#contact").fill("0917 123 4567"); await p.locator("#excl button", { hasText: "Meals" }).click(); await p.evaluate(() => { lists.who.on = ["Couples"]; });
    await p.locator('button[form="form"]').click(); has(await p.locator("#publish-note").innerText(), /1 section needs fixing: Trail recording/, "without permission"); is(sent, undefined, "saved");
    await p.locator("#gpx-ok").check(); await p.locator('button[form="form"]').click(); await p.getByText("Changes saved").waitFor();
    savedTrack = sent.track; const text = JSON.stringify(savedTrack);
    is(savedTrack.recorded, "2026-12-01", "date in Manila"); if (savedTrack.points.length > 300 || text.length > 12000) throw new Error(`${savedTrack.points.length} points, ${text.length} characters`);
    if (/T2\d:|Home to summit/.test(text)) throw new Error("times or the file's name were saved");
    // Replace, then remove.
    has(await put(p, "not a gpx"), /isn't a GPX file.*Your current recording is still here/, "a bad replacement"); is(await p.locator("#gpx-preview").isVisible(), true, "preview kept");
    await put(p, gpx({ lat: 14.1, ele: () => null })); is(await p.locator("#gpx-ok").isChecked(), false, "permission asked again");
    has(await p.locator("#gpx-msg").innerText(), /no height, so no climb or height chart/, "no heights"); is(await p.locator(".trk-chart").count(), 0, "chart");
    await p.locator("#gpx-remove").click(); is(await focused(p), "gpx-file", "focus"); await p.locator('button[form="form"]').click(); await p.getByText("Changes saved").waitFor(); is(sent.track, null, "after removing");
  });
  await step("GPX: a shaky recording doesn't make the hike longer or higher", async () => {
    const p = await open(); await p.goto(`${base}/organize.html`); await settle(p);
    const read = text => p.evaluate(t => { const { track } = readGpx(t, "2026-12-24"); return [track.km, track.gain]; }, text);
    let k = 1; const shake = d => ((k = k * 16807 % 2147483647) / 2147483647 - 0.5) * 2 * d;   // the same "random" wobble every run
    const [km, gain] = await read(gpx({ n: 12000 })), [km2, gain2] = await read(gpx({ n: 12000 }).replace(/(lat|lon)="([\d.]+)"/g, (_, a, v) => `${a}="${(Number(v) + shake(0.00001)).toFixed(6)}"`).replace(/<ele>([\d.]+)/g, (_, v) => `<ele>${(Number(v) + shake(1)).toFixed(1)}`));
    if (Math.abs(km - 6.9) > 0.1 || Math.abs(km2 / km - 1) > 0.1 || Math.abs(gain2 / gain - 1) > 0.1) throw new Error(`steady ${km} km, ${gain} m; shaky ${km2} km, ${gain2} m`);
  });
  await step("GPX: files that aren't a hike are refused with the reason", async () => {
    const p = await open(); await p.goto(`${base}/organize.html`); await settle(p);
    for (const [text, re, name] of [["x", /ends in \.gpx/, "photo.jpg"], ["", /isn't a GPX/], ["<gpx></gpx>", /no recorded route/], [gpx({ n: 5 }), /no recorded route/], [gpx({ lat: 35.6 }), /outside the Philippines/],
      [gpx({ head: '<!DOCTYPE gpx [<!ENTITY a "b">]>' }), /wasn't opened/], [gpx().replace(/lat="14\.04\d+"/, 'lat="abc"'), /positions are damaged/], [" ".repeat(10 * 1024 * 1024 + 1), /larger than 10 MB/]]) {
      has(await put(p, text, name), re, name || text.slice(0, 40)); is(await p.locator("#gpx-preview").isVisible(), false, "preview");
    }
    await put(p, gpx({ ele: i => i === 600 ? null : 500 + i / 4, time: false })); is(await p.locator(".trk-chart").count(), 0, "chart with one height missing");
  });
  await step("GPX: the trip page shows who shared it, and the download is a real GPX file", async () => {
    const p = await open({ query: J, width: 375, answer: tagged({ "receipt-test": { track: savedTrack }, bad: { track: { ...savedTrack, km: "<img src=x>" } } }) });
    await p.goto(`${base}/trip.html${J}#receipt-test`); await settle(p);
    const sec = await lines(p.locator("#track-sec")); has(sec, /Recorded and shared by .+, on Tue, Dec 1.*TrailPeak hasn't checked it\..*For planning only\./, "source"); has(sec, /Reaches its highest point, 800 MASL, after 3\.\d km/, "summary");
    const plot = p.locator("#track .trk-plot"); await plot.scrollIntoViewIfNeeded(); await plot.hover(); has(await p.locator(".trk-read").innerText(), /^3\.\d km: 80\d|^3\.\d km: 79\d/, "readout");
    is(await p.evaluate(() => document.documentElement.scrollWidth), 375, "page width");
    const [file] = await Promise.all([p.waitForEvent("download"), p.locator("#track-dl").click()]); is(file.suggestedFilename(), "receipt-test.gpx", "name");
    const back = await p.evaluate(async text => { const r = readGpx(text, "2026-12-24"); return r.track && [r.track.km, r.track.gain, r.track.high]; }, await (async () => { const s = await file.createReadStream(); let t = ""; for await (const c of s) t += c; return t; })());
    if (!back || Math.abs(back[0] - savedTrack.km) > 0.35 || Math.abs(back[1] - savedTrack.gain) > 15) throw new Error("read back: " + back);
    await p.goto(`${base}/faq.html${J}`); await p.goto(`${base}/trip.html${J}#bad`); await settle(p); is(await p.locator("#track-sec").isVisible(), false, "a damaged recording");
  });
  // ---- Pick-ups near you (TP-038)
  const spots = tagged({ "receipt-test": { pickups: [{ place: "Cubao, near the terminals", time: "2:00 AM" }, { place: "Alabang", time: "3:00 AM" }] }, far: { pickups: [{ place: "Batangas Port", time: "4:00 AM" }, { place: "Aling Nena's store", time: "4:30 AM" }] } });
  const nearList = p => p.locator("#near-list button").allInnerTexts().then(l => l.map(x => x.replace(/\s+/g, " ")).join(" | "));
  await step("Near you: asked only after a tap, sorted by distance, and the position never leaves the page", async () => {
    const p = await open({ query: J, answer: spots, width: 375 }), sent = [];
    await p.addInitScript(() => { window.__asks = 0; const real = navigator.geolocation.getCurrentPosition.bind(navigator.geolocation); navigator.geolocation.getCurrentPosition = (...a) => { window.__asks++; real(...a); }; });
    await p.context().grantPermissions(["geolocation"]); await p.context().setGeolocation({ latitude: 14.612345, longitude: 121.054321 });
    p.on("request", r => sent.push(r.url() + (r.postData() || "")));
    await p.goto(`${base}/index.html${J}`); await settle(p); await p.locator("#near summary").click();
    is(await p.evaluate(() => window.__asks), 0, "asks before the tap");
    await p.locator("#near-me").click(); await p.locator("#near-list button").first().waitFor();
    is(await nearList(p), "Cubao less than 1 km | Alabang about 21 km | Batangas Port about 95 km", "list");
    has(await p.locator("#near-foot").innerText(), /straight lines, not road distance or travel time\. No distance for: Aling Nena's store\./, "note");
    await p.locator("#near-list button").nth(2).click(); is(await titles(p), "far", "trips after choosing"); is(await p.locator("#pickup").inputValue(), "Batangas Port", "menu"); is(await focused(p), "results-title", "focus");
    await p.waitForTimeout(500);
    const kept = await p.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie, location.href, history.state]));
    for (const secret of ["14.61", "121.05"]) { if (sent.some(s => s.includes(secret))) throw new Error("sent: " + secret); if (kept.includes(secret)) throw new Error("saved: " + secret); }
  });
  await step("Near you: with location declined, choosing an area works", async () => {
    const p = await open({ query: J, answer: spots });
    await p.locator("#near summary").click(); await p.locator("#near-me").click();
    await p.locator("#near-msg", { hasText: "choose your area instead" }).waitFor(); is(await p.locator("#near-list").isVisible(), false, "list");
    await p.locator("#near-area").selectOption("Muntinlupa"); has(await nearList(p), /^Alabang about 2 km \| Cubao about 24 km/, "list"); has(await p.locator("#near-msg").innerText(), /nearest to the center of Muntinlupa/, "message");
  });
  await step("Tags: made-up ones are dropped, and with none in use there's no tag row", async () => {
    const p = await open({ query: J, answer: tagged({ "receipt-test": { tags: ["<img src=x>", "Safe for everyone"] }, other: { tags: "Camping" } }) });
    is(await p.locator("#tag-filters").isVisible(), false, "row"); is(await p.locator("#tag-note").isVisible(), false, "note"); is(await p.locator(".trip-tags").count(), 0, "card tags");
    await p.goto(`${base}/trip.html${J}#receipt-test`); await settle(p); is(await p.locator(".trip-tags").count(), 0, "trip page tags");
  });
  await step("Organizer: tags fill in when editing, save, and show the same on the card and trip page", async () => {
    let sent; const p = await open({ answer: q => { if (q.table === "trips" && q.update) { sent = q.update.details; return { data: null, error: null }; } } });
    await p.goto(`${base}/organize.html?edit=receipt-test`); await settle(p);
    const on = () => p.locator('#tags [aria-pressed="true"]').allInnerTexts(), list = async l => (await l.locator("li").allInnerTexts()).join();
    is((await on()).join(), "Beginner-friendly,Sea of clouds", "filled in");
    await p.locator("#tags button", { hasText: "Traverse" }).click(); await p.locator("#tags button", { hasText: "Beginner-friendly" }).click();
    is(await list(p.locator("#preview .trip-tags")), "Sea of clouds,Traverse", "preview");
    await p.locator("#contact").fill("0917 123 4567");
    // The fake trip has nothing under Not included or Who can join, and saving needs one of each.
    await p.locator("#excl button", { hasText: "Meals" }).click(); await p.evaluate(() => { lists.who.on = ["Couples"]; });
    await p.locator('button[form="form"]').click(); await p.getByText("Changes saved").waitFor();
    is(sent.tags.join(), "Sea of clouds,Traverse", "saved"); is(sent.level, "moderate", "difficulty kept");
    const j = await open({ query: J }); is(await list(j.locator(".card .trip-tags").first()), "Beginner-friendly,Sea of clouds", "card");
    await j.goto(`${base}/trip.html${J}#receipt-test`); await settle(j); is(await list(j.locator("#head .trip-tags")), "Beginner-friendly,Sea of clouds", "trip page");
  });
  // ---- Several mountains and optional extras (TP-045)
  const TWIN = { fee: 1500, dp: 500, tags: [], score: 4, level: "moderate", title: "Mt. Batulao", place: "Nasugbu, Batangas", peaks: [{ title: "Mt. Talamitam", place: "Nasugbu", masl: 630, score: 3 }, { title: "Mt. Steep", place: "Laurel, Batangas", masl: 900, score: 7, own: true }],
    extras: [{ name: "Expert side trip", price: 300 }, { name: "Tent", price: 250 }], pickups: [{ place: "Cubao", time: "2:00 AM", area: "Cubao", drop: "" }] };
  const reserve = async (p, size = 2) => { await p.evaluate(n => sessionStorage.setItem("trailpeak.pending", JSON.stringify({ tripId: "receipt-test", date: "2099-01-01", size: n, pickup: 0 })), size); await p.goto(`${base}/reserve.html${J}`); await settle(p); };
  await step("Several mountains: found by any name, under the hardest difficulty, and extras don't count", async () => {
    const p = await open({ query: J, width: 375, answer: tagged({ "receipt-test": TWIN, easy1: { title: "easy1", level: "easy", score: 2, extras: [{ name: "Expert 9/9 climb", price: 500 }] } }) });
    has(await titles(p), /Mt\. Batulao \+ Mt\. Talamitam \+ Mt\. Steep/, "card title");
    await p.locator('[data-level="hard"]').first().click(); is(await titles(p), "Mt. Batulao + Mt. Talamitam + Mt. Steep", "hard");
    await p.locator('[data-level="expert"]').first().click(); is(await titles(p), "", "expert: an extra isn't a difficulty");
    await p.locator('[data-level="all"]').first().click(); await p.locator("#where").fill("talamitam"); await p.locator("#search").evaluate(f => f.requestSubmit());
    is(await titles(p), "Mt. Batulao + Mt. Talamitam + Mt. Steep", "search by the second mountain");
    is(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "sideways scroll");
    await p.goto(`${base}/trip.html${J}#receipt-test`); await settle(p);
    is(await p.locator("#peaks li").count(), 3, "mountains"); has(await p.locator("#stats").innerText(), /highest peak\s+900 MASL\s+Mt\. Steep[\s\S]*7\/9/i, "facts");
    has(await p.locator("#extras-box").innerText(), /Expert side trip\s+₱300 per joiner[\s\S]*Tent[\s\S]*meetup day/, "extras");
    is(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "sideways scroll on the trip page");
  });
  await step("An ordinary trip shows no mountain list, no extras, and books without them", async () => {
    let sent; const p = await open({ query: J, answer: q => q.name === "book_trip" ? (sent = q.args, { data: { ref: "TP-LOCAL" }, error: null }) : undefined });
    await p.goto(`${base}/trip.html${J}#receipt-test`); await settle(p);
    is(await p.locator("#peaks-sec").isVisible(), false, "mountains"); is(await p.locator("#extras-box").isVisible(), false, "extras");
    await reserve(p, 1); is(await p.locator("#extras-box").isVisible(), false, "extras on Reserve");
    await p.evaluate(() => TP.book({ tripId: "receipt-test", date: "2099-01-01", size: 1, extras: [] }));
    is("p_extras" in sent, false, "extras sent");
  });
  await step("Reserve: extras add up before confirming, follow the joiners, survive a reload, and are sent with the price shown", async () => {
    let sent; const p = await open({ query: J, width: 375, answer: q => q.name === "book_trip" ? (sent = q.args, no) : tagged({ "receipt-test": TWIN })(q) });
    await reserve(p); const lines = () => p.locator("#sum-lines").innerText();
    has(await lines(), /After full DP received\s+₱2,000[\s\S]*₱1,000/, "before"); is(/Total with extras/.test(await lines()), false, "total without extras");
    await p.getByLabel("Expert side trip").selectOption("2"); await p.getByLabel("Tent").selectOption("1");
    has(await lines(), /Expert side trip\s+₱300 × 2\s+Tent\s+₱250 × 1\s+Total with extras\s+₱3,850\s+After full DP received\s+₱2,850\s+DP due directly\s+₱1,000/, "with extras");
    has(await p.locator("#live").textContent(), /₱3,850/, "announced");
    await p.reload(); await settle(p); has(await lines(), /₱3,850/, "after a reload");
    await p.locator("[data-remove-joiner]").first().click();
    is(await p.getByLabel("Expert side trip").inputValue(), "1", "extras follow the joiners"); has(await lines(), /Total with extras\s+₱2,050/, "one joiner");
    is(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "sideways scroll");
    await p.evaluate(() => { const r = window.readJoinerFields; window.readJoinerFields = () => ({ companions: [], emergency: { name: "Mom", phone: "+63 917 000 0000" }, booker: { age: "adult" } }); });
    await p.locator("#agree").check(); await p.locator("#pay-btn").click(); await p.getByText("The server said no.").waitFor();
    is(JSON.stringify(sent.p_extras), JSON.stringify([{ name: "Expert side trip", price: 300, qty: 1 }, { name: "Tent", price: 250, qty: 1 }]), "sent");
  });
  await step("A database without extras yet refuses them plainly, instead of dropping them", async () => {
    const calls = []; const p = await open({ query: J, answer: q => q.name === "book_trip" ? (calls.push(q.args), { data: null, error: { code: "PGRST202", message: "Could not find the function" } }) : undefined });
    const err = await p.evaluate(() => TP.book({ tripId: "receipt-test", date: "2099-01-01", size: 1, extras: [{ name: "Tent", price: 250, qty: 1 }] }).then(() => "", e => e.message));
    is(calls.length, 1, "calls"); is(!!err, true, "error");
  });
  await step("My trips and the dashboard: extras are in the balance to bring and the amount to collect", async () => {
    const X = { extras: [{ name: "Tent", price: 250, qty: 2 }], extras_total: 500 };
    const local = { ref: "TP-LOCAL", trip_id: "receipt-test", date: "2099-01-01", size: 2, pickup: "Cubao", pickup_time: "2 AM", dp: 1000, balance: 1998, wallet: "GCash", status: "confirmed", companions: [], emergency: null, hold_until: null, dp_sent_at: null, booker: { age: "adult" }, ...X };
    const j = await open({ query: J, answer: q => q.table === "bookings" && !q.update ? { data: [local], error: null } : undefined });
    await j.goto(`${base}/mytrips.html${J}`); await settle(j);
    has(await j.locator(".booking").first().innerText(), /Extras\s+Tent × 2 · ₱500[\s\S]*Bring for balance\s+₱3,498/i, "my trips");
    const d = await open({ answer: q => q.name === "organizer_bookings" ? { data: [{ ...local, joiner_name: "Ana", joiner_phone: "" }], error: null } : undefined });
    await d.goto(`${base}/dashboard.html`); await settle(d);
    has(await d.locator("#joiners-sub").innerText(), /extras: Tent × 2/, "to prepare"); has(await d.locator(".joiners tbody tr").first().innerText(), /Extras: Tent × 2[\s\S]*₱3,498/, "row");
  });
  await step("Dashboard: extras are counted whatever they're called, even names JavaScript objects already use", async () => {
    const x = (name, qty) => ({ name, price: 100, qty });
    const row = (ref, extras) => ({ ref, trip_id: "receipt-test", date: "2099-01-01", size: 2, pickup: "Cubao", pickup_time: "2 AM", dp: 1000, balance: 1998, wallet: "GCash", status: "confirmed", companions: [], emergency: null, hold_until: null, dp_sent_at: null, booker: { age: "adult" }, joiner_name: ref, joiner_phone: "", extras, extras_total: 300 });
    const d = await open({ answer: q => q.name === "organizer_bookings" ? { data: [row("TP-A", [x("constructor", 1), x("__proto__", 2)]), row("TP-B", [x("constructor", 2), x("__proto__", 1)])], error: null } : undefined });
    await d.goto(`${base}/dashboard.html`); await settle(d);
    has(await d.locator("#joiners-sub").innerText(), /extras: constructor × 3, __proto__ × 3$/, "to prepare");
  });
  await step("Organizer: adds a listed and a typed mountain and an extra, fixes mistakes, saves, and edits them again", async () => {
    let sent; const p = await open({ width: 375, answer: q => { if (q.table === "trips" && q.update) { sent = q.update.details; return { data: null, error: null }; } } });
    await p.goto(`${base}/organize.html?edit=receipt-test`); await settle(p);
    await p.locator("#contact").fill("0917 123 4567"); await p.locator("#excl button", { hasText: "Meals" }).click(); await p.evaluate(() => { lists.who.on = ["Couples"]; });
    const save = () => p.locator('button[form="form"]').click();
    await p.locator("#add-peak").click(); is(await p.evaluate(() => document.activeElement.getAttribute("aria-label")), "Mountain, extra 1", "focus");
    await save(); has(await p.locator("#f-mountain-e").innerText(), /Choose each added mountain/, "empty row");
    await p.getByLabel("Mountain, extra 1").selectOption({ label: "Mt. Batulao" });
    await p.locator("#add-peak").click(); await p.getByLabel("Mountain, extra 2").selectOption("other");
    await save(); has(await p.locator("#f-mountain-e").innerText(), /Fill in the name, town/, "typed mountain");
    await p.getByLabel("Name of mountain 2").fill("mt. batulao"); await p.getByLabel("Town and province of mountain 2").fill("Laurel, Batangas"); await p.getByLabel("Height in MASL of mountain 2").fill("900"); await p.getByLabel("Difficulty of mountain 2").selectOption("7");
    await save(); has(await p.locator("#f-mountain-e").innerText(), /on this trip twice/, "same mountain");
    await p.getByLabel("Name of mountain 2").fill("Mt. Steep"); has(await p.locator("#preview").innerText(), /Mt\. Batulao \+ Mt\. Steep[\s\S]*7\/9/, "preview");
    is(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "sideways scroll");
    await p.locator("#add-extra").click(); await p.getByLabel("Name of extra 1").fill("Tent"); await save(); has(await p.locator("#f-incl-e").innerText(), /whole-peso price/, "extra without a price");
    await p.getByLabel("Price per joiner of extra 1").fill("250"); await save(); await p.getByText("Changes saved").waitFor();
    is(sent.title, "Local receipt test hike", "main mountain kept"); is(sent.score, 4, "main difficulty kept"); is(sent.level, "moderate", "main level kept");
    is(sent.peaks.map(x => x.title + x.score).join(), "Mt. Batulao4,Mt. Steep7", "mountains"); is(JSON.stringify(sent.extras), '[{"name":"Tent","price":250}]', "extras");
    const e = await open({ answer: q => q.table === "trips" && !q.update ? { data: [{ id: "receipt-test", organizer_id: "10000000-0000-0000-0000-000000000001", org_name: "Local Trail Test", status: "published", details: sent }], error: null } : undefined });
    await e.goto(`${base}/organize.html?edit=receipt-test`); await settle(e);
    is(await e.locator("#o-name").inputValue(), "Local receipt test hike", "main name"); is(await e.locator("#o-score").inputValue(), "4", "main score");
    is(await e.getByLabel("Name of mountain 2").inputValue(), "Mt. Steep", "typed mountain back"); is(await e.getByLabel("Price per joiner of extra 1").inputValue(), "250", "extra back");
    await e.getByLabel("Remove extra 1").click(); is(await e.evaluate(() => document.activeElement.id), "add-extra", "focus after removing the last one");
  });
  // ---- Slot alerts (TP-047): Jan 1 is full, Jan 2 has 3 of 10 left
  const alertDb = (over = {}) => { const st = { alerts: [], calls: [] };
    st.answer = q => { const custom = over[q.name]; if (custom) return custom;
      if (q.name === "all_slots") return { data: [["2099-01-01", 0], ["2099-01-02", 3]].map(([date, left_count]) => ({ trip_id: "receipt-test", date, left_count, status: "open" })), error: null };
      if (q.table === "slot_alerts") return { data: st.alerts, error: null };
      if (q.name === "set_slot_alert") { st.calls.push(q.args); st.alerts = [{ trip_id: q.args.p_trip, date: q.args.p_date, size: q.args.p_size }]; return { data: {}, error: null }; }
      if (q.name === "stop_slot_alert") { st.calls.push("stop " + q.args.p_date); st.alerts = []; return { data: null, error: null }; } };
    return st; };
  await step("Slot alert: a full date can be chosen, asked about, remembered and stopped, on a phone with the keyboard", async () => {
    const st = alertDb(), p = await open({ query: J, width: 375, answer: st.answer }); await p.goto(`${base}/trip.html${J}#receipt-test`); await settle(p);
    is(await p.locator("#slot-alert").isVisible(), false, "offered on a date with room");
    await p.locator('.day.full[data-date="2099-01-01"]').focus(); await p.keyboard.press("Enter");
    is(await p.locator('.day.full').getAttribute("aria-pressed"), "true", "chosen"); is(await p.locator("#reserve").getAttribute("aria-disabled"), "true", "Reserve stays off");
    has(await p.locator("#others").innerText(), /Jan 2/, "another date is still suggested first"); has(await p.locator("#slot-alert").innerText(), /doesn't reserve a slot/, "explained");
    await p.getByLabel("Slots you need").selectOption("4"); await p.locator('[data-alert="set"]').focus(); await p.keyboard.press("Enter");
    await p.getByText("Alert on: 4 slots").waitFor(); is(JSON.stringify(st.calls), '[{"p_trip":"receipt-test","p_date":"2099-01-01","p_size":4}]', "sent"); is(await focused(p), "slot-alert", "focus");
    is(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "sideways scroll");
    await p.reload(); await settle(p); await p.locator(".day.full").click(); await p.getByText("Alert on: 4 slots").waitFor();
    await p.locator('[data-alert="stop"]').click(); await p.getByText("Alert stopped.").waitFor(); is(await p.locator('[data-alert="set"]').isVisible(), true, "offered again"); is(st.calls.at(-1), "stop 2099-01-01", "stopped");
  });
  await step("Slot alert: a group bigger than what's left is offered one from the next size up; errors show and can be retried", async () => {
    const p = await open({ query: J, answer: alertDb({ set_slot_alert: { data: null, error: { message: "There are enough slots now. Reload the page to reserve them." } } }).answer }); await p.goto(`${base}/trip.html${J}#receipt-test`); await settle(p);
    await p.locator("#plus").click(); is(await p.locator("#slot-alert").isVisible(), false, "2 of 3"); await p.locator("#plus").click();
    is((await p.locator("#sa-size option").allInnerTexts()).join(), "4,5,6,7,8,9,10", "sizes"); await p.locator('[data-alert="set"]').click(); await p.getByText("There are enough slots now.").waitFor();
    is(await p.locator('[data-alert="set"]').isEnabled(), true, "can retry");
  });
  await step("Slot alert: not offered to the trip's organizer, on a closed date, or before the database has alerts", async () => {
    const full = async (answer, query = J) => { const p = await open({ query, answer }); await p.goto(`${base}/trip.html${query}#receipt-test`); await settle(p); const d = p.locator(".day.full"); if (await d.count()) await d.first().click(); return p.locator("#slot-alert").isVisible(); };
    const st = alertDb(); is(await full(st.answer, ""), false, "organizer");
    is(await full(q => q.table === "slot_alerts" ? no : st.answer(q)), false, "older database");
    is(await full(q => q.name === "all_slots" ? { data: [{ trip_id: "receipt-test", date: "2099-01-01", left_count: 0, status: "closed" }], error: null } : st.answer(q)), false, "closed date");
  });
  await step("My trips: waiting alerts can be stopped, and an opened slot leads to the trip and is marked read", async () => {
    let read; const st = alertDb(); st.alerts = [{ trip_id: "receipt-test", date: "2099-01-01", size: 2 }];
    const p = await open({ query: J, width: 375, answer: q => q.table === "joiner_activity" && !q.count ? { data: [{ id: 901, trip_id: "receipt-test", date: "2099-01-02", kind: "slots_open", summary: "Slots opened on Local receipt test hike, Fri, Jan 2: 3 left, and you asked for 2. This alert doesn't hold them, so reserve soon.", created_at: "2026-12-29T00:00:00Z", read_at: null }], error: null } : q.name === "mark_joiner_activity_read" ? (read = q.args.p_ids, { data: 1, error: null }) : st.answer(q) });
    await p.goto(`${base}/mytrips.html${J}`); await settle(p);
    has(await p.locator("#sa-list").innerText(), /Local receipt test hike[\s\S]*Jan 1[\s\S]*2 slots/, "listed"); await p.locator("[data-sa]").click(); await p.locator("#sa-sec").waitFor({ state: "hidden" }); is(st.calls.at(-1), "stop 2099-01-01", "stopped"); is(await focused(p), "main", "focus");
    await p.getByRole("button", { name: /^View trip/ }).click(); await p.waitForURL(/trip\.html/); is(String(read), "901", "marked read");
  });
  const older = await open({ query: J, answer: q => q.name === "closed_departures" ? { data: null, error: { message: "Could not find the function" } } : undefined });
  await step("A database without closures yet: pages still load and dates are bookable", async () => {
    await older.goto(`${base}/trip.html${J}#receipt-test`); await settle(older);
    is(await older.locator("#closure").isVisible(), false, "notice"); is(await older.locator("#reserve").isVisible(), true, "reserve");
  });
} catch (e) { fail++; console.error("FAIL", e.message.split("\n")[0]); }
finally { await browser?.close(); server.kill(); }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
