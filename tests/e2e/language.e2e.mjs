// English or Filipino (TP-046, ADR-021) in a real browser, with the fake database (tests/preview.mjs):
// the switch, the choice being remembered, no English left on the joiner's pages, and nothing saved differently.
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const here = path.dirname(fileURLToPath(import.meta.url));
const port = 8100 + Math.floor(Math.random() * 800), base = `http://127.0.0.1:${port}`, J = "?testRole=joiner";
let pass = 0, fail = 0;
const check = (name, cond, detail) => { if (cond) { pass++; console.log("ok  ", name); } else { fail++; console.error("FAIL", name); if (detail !== undefined) console.error("   ", detail); } };

const server = spawn(process.execPath, [path.join(here, "..", "preview.mjs")], { env: { ...process.env, PREVIEW_PORT: String(port) }, stdio: ["ignore", "pipe", "pipe"] });
await new Promise((ok, no) => {
  const t = setTimeout(() => no(new Error("Fake database didn't start")), 60000);
  server.stdout.on("data", d => { if (String(d).includes("Synthetic preview")) { clearTimeout(t); ok(); } });
});

// English words that Filipino text on these pages never uses ("save" and "trips" are used in both). Names and what organizers write stay as written.
const ENGLISH = /\b(the|your|you|are|and|for|with|to|this|that|choose|add|by|from|before|after|left|when|find|new|joiners|slots|date)\b/i;
const KEPT = [/^Older test update/, /^: ?Older test update/, /Local (receipt|Trail) [Tt]est( hike)?/g, /^A local test hike\.$/, /DESIGN\.md/g, /you@example\.com/g];
const leftovers = page => page.evaluate(([word, kept]) => {
  const out = [], bad = t => { for (const k of kept) t = t.replace(new RegExp(k[0], k[1]), ""); return new RegExp(word, "i").test(t); };
  const keptWhole = t => kept.some(k => k[0].startsWith("^") && new RegExp(k[0]).test(t.trim()));
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) { const n = w.currentNode, t = n.data.trim(); if (t && !n.parentElement.closest("script,style,textarea,[translate=no]") && !keptWhole(t) && bad(t)) out.push(t.slice(0, 90)); }
  document.querySelectorAll("[aria-label],[placeholder],[title],[alt]").forEach(e => { if (!e.closest("[translate=no]")) for (const a of ["aria-label", "placeholder", "title", "alt"]) { const v = e.getAttribute(a); if (v && !keptWhole(v) && bad(v)) out.push(`${a}=${v.slice(0, 90)}`); } });
  if (bad(document.title)) out.push("title=" + document.title);
  return [...new Set(out)];
}, [ENGLISH.source, KEPT.map(k => [k.source, k.flags])]);
const choices = page => page.evaluate(() => [...document.querySelectorAll("select")].map(s => [s.id, s.value, ...[...s.options].map(o => o.value)]));
const pending = page => page.evaluate(() => sessionStorage.setItem("trailpeak.pending", JSON.stringify({ tripId: "receipt-test", date: "2099-01-01", size: 2, pickup: 0 })));
const loaded = page => page.waitForFunction(() => { try { return (JSON.parse(localStorage.getItem("trailpeak.cache.v1"))?.trips || []).length > 0; } catch { return false; } }, null, { timeout: 30000 });

let browser;
try {
  browser = await chromium.launch();
  const errors = [], note = e => { if (!/onAuthStateChange/.test(e.message)) errors.push(e.message); };   // the fake sign-in has no such event
  {
    // A visitor who isn't signed in, on a phone.
    const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, serviceWorkers: "block" });
    const page = await ctx.newPage(); page.on("pageerror", note);
    await page.route("**/config.js", async r => {
      const res = await r.fetch();
      await r.fulfill({ response: res, body: (await res.text()).replace("session:{user:{id:testId,email:'synthetic@example.test'}}", "session:null").replace("auth:{getSession", "auth:{onAuthStateChange:()=>{},getSession").replace(/if\(JSON\.parse\(localStorage\.getItem\('trailpeak\.user'\).*?\n/, "\n") });
    });
    await page.goto(`${base}/index.html`); await loaded(page);
    check("starts in English, with the switch in the header", await page.evaluate(() => document.documentElement.lang === "en" && /Upcoming trips/.test(document.body.innerText)) && await page.locator(".lang-btn").isVisible());
    check("the switch is named in the language it leads to", await page.locator(".lang-btn").evaluate(b => b.textContent === "Filipino" && b.lang === "fil"));
    await Promise.all([page.waitForEvent("load"), page.click(".lang-btn")]);
    check("one tap changes the page to Filipino", await page.evaluate(() => document.documentElement.lang === "fil" && document.querySelector("h1").textContent === "Hanap ng grupo. Pili ng petsa. Akyat na."));
    await page.setViewportSize({ width: 360, height: 740 });
    check("the longer words fit the header of a small phone", await page.locator(".signin-link").evaluate(b => b.getBoundingClientRect().right <= innerWidth && document.documentElement.scrollWidth <= innerWidth));
    await page.goto(`${base}/signin.html`); await page.waitForTimeout(500);
    check("the choice is remembered on the next page", await page.evaluate(() => document.documentElement.lang === "fil" && /Mag-sign in o gumawa ng account/.test(document.body.innerText)));
    check("Sign in: no English left", !(await leftovers(page)).length, await leftovers(page));
    // A sign-in email that fails (TP-006): says so, stays on the form, and can be tried again.
    await page.evaluate(() => { window.sends = []; TP.db.auth.signInWithOtp = async () => ({ error: sends.shift() || null }); sends.push({ status: 500, message: "Failed to send email" }); TP.track = () => {}; });
    await page.locator("#go-email").click(); await page.fill("#email", "ana@example.test");
    const submit = page.locator('#step-email button[type="submit"]'); await submit.click(); await page.waitForTimeout(300);
    check("failed sign-in email: says so in Filipino, never 'sent'", /Hindi namin naipadala ang sign-in email/.test(await page.locator("#email-err").innerText()) && !await page.locator("#step-sent").isVisible() && !(await leftovers(page)).length, await leftovers(page));
    await submit.click(); await page.waitForTimeout(300);
    check("trying again works", await page.locator("#step-sent").isVisible());
    const again = await page.evaluate(async () => { sends.push({ status: 429, message: "For security purposes, you can only request this after 37 seconds." }); resendLink(); await new Promise(r => setTimeout(r, 200)); return document.querySelector("#sent-err").innerText; });
    check("failed resend: says so in Filipino", /Kapapadala lang ng link/.test(again) && !(await leftovers(page)).length, [again, await leftovers(page)]);
    await page.goto(`${base}/signin.html?as=organizer`); await page.waitForTimeout(500);
    check("Sign in as an organizer: no English left", !(await leftovers(page)).length, await leftovers(page));
    await Promise.all([page.waitForEvent("load"), page.locator(".lang-row button").click()]);
    check("the footer switch goes back to English", await page.evaluate(() => document.documentElement.lang === "en" && /Become an organizer/.test(document.body.innerText)));
    await ctx.close();
  }
  {
    // A signed-in joiner, from finding a trip to My trips.
    const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, serviceWorkers: "block" });
    const page = await ctx.newPage(); page.on("pageerror", note);
    await page.goto(`${base}/index.html${J}`); await loaded(page); await page.waitForTimeout(500);
    const forms = ["index.html" + J, "trip.html" + J + "#receipt-test", "reserve.html" + J, "profile.html" + J], inEnglish = [];
    for (const url of forms) { await pending(page); await page.goto(`${base}/${url}`); await page.waitForTimeout(700); inEnglish.push(await choices(page)); }
    await page.evaluate(() => localStorage.setItem("trailpeak.lang", "fil"));
    for (const [i, url] of forms.entries()) {
      await pending(page); await page.goto(`${base}/${url}`); await page.waitForTimeout(700);
      const now = await choices(page);
      check(`${url.split(".")[0]}: every choice saves the same value as in English`, JSON.stringify(now) === JSON.stringify(inEnglish[i]), JSON.stringify(now));
    }
    for (const url of [...forms, "mytrips.html" + J, "org.html" + J + "#local-trail-test", "faq.html" + J, "terms.html" + J, "privacy.html" + J]) {
      await pending(page); await page.goto(`${base}/${url}`); await page.waitForTimeout(800);
      const left = await leftovers(page);
      check(`${url.split(".")[0]}: no English left`, !left.length, left);
    }
    // A trip with several mountains and optional extras (TP-045): names stay as the organizer wrote them.
    const more = { title: "Mt. Batulao", peaks: [{ title: "Mt. Lantik", place: "Nasugbu, Batangas", masl: 900, score: 5, own: true }], extras: [{ name: "Tent", price: 250 }] };
    await page.route("**/test-api", async r => {
      const q = JSON.parse(r.request().postData() || "{}"), res = await r.fetch(), body = await res.json();
      if (q.table === "trips" && !q.update) body.data = body.data.map(t => ({ ...t, details: { ...t.details, ...more } }));
      await r.fulfill({ json: body });
    });
    await page.goto(`${base}/index.html${J}`); await page.waitForTimeout(1200);
    await page.goto(`${base}/trip.html${J}#receipt-test`); await page.waitForTimeout(800);
    check("several mountains and extras: no English left", await page.locator("#peaks-sec").isVisible() && await page.locator("#extras-box").isVisible() && !(await leftovers(page)).length, await leftovers(page));
    await pending(page); await page.goto(`${base}/reserve.html${J}`); await page.waitForTimeout(800); await page.locator("#ex-0").selectOption("2"); await page.waitForTimeout(200);
    check("choosing extras: no English left", /Kabuuan kasama ang dagdag/.test(await page.locator("#sum-lines").innerText()) && !(await leftovers(page)).length, await leftovers(page));
    // Slot alerts (TP-047): asking on a full date, then stopping it in My trips.
    await page.unroute("**/test-api"); let alerts = [];
    await page.route("**/test-api", async r => {
      const q = JSON.parse(r.request().postData() || "{}");
      if (q.name === "all_slots") return r.fulfill({ json: { data: [{ trip_id: "receipt-test", date: "2099-01-01", left_count: 0, status: "open" }], error: null } });
      if (q.table === "slot_alerts") return r.fulfill({ json: { data: alerts, error: null } });
      if (q.name === "set_slot_alert") { alerts = [{ trip_id: "receipt-test", date: "2099-01-01", size: q.args.p_size }]; return r.fulfill({ json: { data: {}, error: null } }); }
      await r.continue();
    });
    await page.goto(`${base}/index.html${J}`); await page.waitForTimeout(1200); await page.goto(`${base}/trip.html${J}#receipt-test`); await page.waitForTimeout(900);
    const offered = await leftovers(page); await page.locator('[data-alert="set"]').click(); await page.waitForTimeout(400);
    check("slot alert: no English left", !offered.length && await page.locator('[data-alert="stop"]').isVisible() && !(await leftovers(page)).length, [offered, await leftovers(page)]);
    await page.goto(`${base}/mytrips.html${J}`); await page.waitForTimeout(900);
    check("slot alerts in My trips: no English left", await page.locator("#sa-sec").isVisible() && !(await leftovers(page)).length, await leftovers(page));
    await page.unroute("**/test-api"); await page.goto(`${base}/index.html${J}`); await page.waitForTimeout(1200);
    await page.goto(`${base}/privacy.html${J}`); await page.waitForTimeout(500);
    check("the policy says the English version decides", await page.locator("[data-lang-note]").isVisible());

    // Errors, and what someone typed.
    await pending(page); await page.goto(`${base}/reserve.html${J}`); await page.waitForTimeout(700);
    await page.fill("#rv-n2", "Ana Cruz"); await page.click("#pay-btn"); await page.waitForTimeout(200);
    const err = await page.evaluate(() => [...document.querySelectorAll("[role=alert]")].filter(e => !e.hidden).map(e => e.textContent).join(" "));
    check("a form error is in Filipino", /emergency contact: taong hindi kasama/.test(err), err);
    let asked = "";
    page.once("dialog", d => { asked = d.message(); d.dismiss(); });
    await page.locator(".lang-row button").click(); await page.waitForTimeout(300);
    check("changing the language asks first when something was typed", /mabubura ang na-type mo/.test(asked) && await page.inputValue("#rv-n2") === "Ana Cruz", asked);

    // Buttons still work after their words moved, and text drawn later is translated too.
    await page.goto(`${base}/mytrips.html${J}`); await page.waitForTimeout(900);
    check("the tab's title is translated, with its count", /^\(\d+\) Mga trip ko · TrailPeak$/.test(await page.title()), await page.title());
    await page.locator("[data-cancel]").first().click();
    const ask = await page.locator(".inline.warn").first().innerText();
    check("a panel opened later is in Filipino", /I-cancel ang booking mo sa/.test(ask) && !/Under this trip/.test(ask), ask);
    check("a button's screen-reader words are translated", await page.locator("[data-cancel]").first().evaluate(b => /^I-cancel ang booking sa /.test(b.textContent)), await page.locator("[data-cancel]").first().evaluate(b => b.textContent));
    await page.locator("summary.avatar").click();
    check("the account menu has the switch", await page.locator(".acct-menu [data-set-lang=en]").isVisible() && !await page.locator(".lang-btn").isVisible());

    // Typed text inside a translated sentence stays text (ADR-014).
    const hostile = await page.evaluate(async () => {
      const p = document.createElement("p"); p.textContent = 'Contact <img src=x onerror="window.pwned=1"> before departure';
      const q = document.createElement("p"); q.textContent = "Contact Trail <0>Org</0> before departure";
      document.querySelector("main").append(p, q); await new Promise(r => setTimeout(r, 200));
      return { img: document.querySelectorAll('main img[src="x"]').length, pwned: window.pwned, p: p.textContent, kids: q.childElementCount };
    });
    check("typed text never becomes HTML", !hostile.img && !hostile.pwned && !hostile.kids && hostile.p === 'Kontakin ang <img src=x onerror="window.pwned=1"> bago ang alis', JSON.stringify(hostile));
    await ctx.close();
  }
  check("no page errors", !errors.length, errors);
} finally { await browser?.close(); server.kill(); }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
