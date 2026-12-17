// Installable app and offline joiner list (TP-064, ADR-018), against the LOCAL fake database
// (tests/preview.mjs). Playwright switches the browser offline the way airplane mode would.
//
// Checks: the manifest and service worker load · an online visit saves the upcoming joiner list
// (no DP or wallet details) · offline, the dashboard still opens with that list, read-only, says
// when it was saved, and passes the accessibility scan · another saved date can be chosen ·
// back online, the full dashboard returns · signing out deletes the saved list · the install hint
// shows the iPhone steps, and "Not now" keeps it hidden.
import { spawn } from "node:child_process";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const here = path.dirname(fileURLToPath(import.meta.url));
const axePath = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
const port = 8100 + Math.floor(Math.random() * 800);
const base = `http://127.0.0.1:${port}`;
const KEY = "trailpeak.offline-joiners.v1";
let pass = 0, fail = 0;
const check = (name, cond, detail) => { if (cond) { pass++; console.log("ok  ", name); } else { fail++; console.error("FAIL", name, detail ?? ""); } };

const server = spawn(process.execPath, [path.join(here, "..", "preview.mjs")], { env: { ...process.env, PREVIEW_PORT: String(port) }, stdio: ["ignore", "pipe", "pipe"] });
let serverLog = "";
server.stdout.on("data", d => { serverLog += d; });
server.stderr.on("data", d => { serverLog += d; });
await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error("Fake database didn't start:\n" + serverLog)), 60000);
  server.stdout.on("data", d => { if (String(d).includes("Synthetic preview")) { clearTimeout(t); resolve(); } });
  server.on("exit", c => { clearTimeout(t); reject(new Error(`Fake database exited (${c}):\n${serverLog}`)); });
});

const axe = async page => {
  await page.addScriptTag({ path: axePath });
  const res = await page.evaluate(async () => axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"], resultTypes: ["violations"] }));
  return res.violations.map(x => `${x.id}: ${x.help} (${x.nodes.map(n => n.target.join(" ")).slice(0, 3).join(", ")})`);
};

let browser;
try {
  browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", e => { if (!/waiting for the first data load/.test(e.message)) errors.push(e.message); });
  const openDashboard = async () => {
    await page.goto(`${base}/dashboard.html`);
    await page.locator("#joiners-wrap table").waitFor({ timeout: 30000 });
  };

  // 1. Online: installable, and the joiner list is saved on the phone.
  await openDashboard();
  const manifest = await page.evaluate(async () => (await fetch(document.querySelector('link[rel="manifest"]').href)).json());
  check("Manifest: standalone app that opens the dashboard, with 192 and 512 icons",
    manifest.display === "standalone" && manifest.start_url === "./dashboard.html" && ["192x192", "512x512"].every(s => manifest.icons.some(i => i.sizes === s)), JSON.stringify(manifest));
  await page.evaluate(() => navigator.serviceWorker.ready);
  await openDashboard();   // now the service worker controls the page and has saved its files
  check("Service worker controls the dashboard", await page.evaluate(() => !!navigator.serviceWorker.controller));
  const saved = await page.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
  check("The upcoming joiner list is saved for this organizer", saved?.userId === "10000000-0000-0000-0000-000000000001" && saved.dates.some(d => d.date === "2099-01-01" && d.bookings.some(b => b.companions.some(c => c.name === "Ben Cruz"))), JSON.stringify(saved)?.slice(0, 300));
  check("...with no DP, wallet or past-date details", !/wallet|"dp"|expectedDp|dpReference|Old Friend/.test(JSON.stringify(saved)));
  check("The online dashboard shows no offline bar", await page.locator("#offline-bar").isHidden());

  // 2. Airplane mode: the dashboard still opens with the saved list, read-only.
  await ctx.setOffline(true);
  await page.goto(`${base}/dashboard.html`);
  await page.locator("#offline-bar").waitFor({ timeout: 15000 });
  const bar = await page.locator("#offline-bar").innerText();
  check("Offline, the dashboard opens and says when the list was saved", /^Offline\. Joiner list as of \d{1,2}:\d\d [AP]M, \w{3}, \w{3} \d{1,2}\. Reconnect to update\./.test(bar), bar);
  const list = await page.locator("#joiners-wrap").innerText();
  check("...with the joiners, guardians' and emergency contacts", /Ben Cruz/.test(list) && /Mom/.test(list) && /\+63 917 000 0000/.test(list), list.slice(0, 300));
  check("...and nothing that needs the server", await page.locator("#tiles").isHidden() && await page.locator("#trips").isHidden() && await page.locator("#add-out").isHidden() && await page.locator("#log-check").isHidden() && !(await page.locator("[data-receipt]").count()));
  check("Copy joiner list still works offline", await page.locator("#copy-list").isVisible());
  const v = await axe(page);
  check("Offline view: no accessibility violations", !v.length, v.join("\n"));
  const pick = page.locator("#off-date");
  check("A date picker lists every saved date", await pick.isVisible() && await pick.locator("option").count() >= 2);
  await pick.selectOption({ label: await pick.locator("option", { hasText: "Apr" }).first().innerText() });
  check("Choosing another saved date shows its joiners", /Rain Check/.test(await page.locator("#joiners-wrap").innerText()));
  await page.locator('[data-check="0"]').check();
  check("Check-in boxes still count", /1 checked in/.test(await page.locator("#joiners-sub").innerText()), await page.locator("#joiners-sub").innerText());

  // 3. Back online: the full dashboard returns.
  await ctx.setOffline(false);
  await openDashboard();
  check("Back online, the full dashboard returns", await page.locator("#offline-bar").isHidden() && await page.locator("#tiles").isVisible());

  // 4. Signing out deletes every saved joiner detail (auth.js clears it before anything else).
  const left = await page.evaluate(k => { document.getElementById("signout").click(); return localStorage.getItem(k); }, KEY);
  check("Signing out deletes the saved joiner list", left === null, left?.slice(0, 120));
  check("No page errors", !errors.length, errors.join("\n"));
  await ctx.close();

  // 5. Install hint: iPhone Safari has no install button, so it shows the Share steps; "Not now" sticks.
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1" });
  const p2 = await phone.newPage();
  await p2.goto(`${base}/dashboard.html`);
  await p2.locator("#joiners-wrap table").waitFor({ timeout: 30000 });
  check("iPhone: the install hint shows the Share steps", await p2.locator("#install-hint").isVisible() && /tap Share, then Add to Home Screen/.test(await p2.locator("#install-how").innerText()));
  const v2 = await axe(p2);
  check("Install hint: no accessibility violations", !v2.length, v2.join("\n"));
  await p2.locator("#install-dismiss").click();
  check("'Not now' hides it", await p2.locator("#install-hint").isHidden());
  await p2.reload();
  await p2.locator("#joiners-wrap table").waitFor({ timeout: 30000 });
  check("...and it stays hidden after a reload", await p2.locator("#install-hint").isHidden());
  await phone.close();

  // Desktop Chrome without an install offer: no hint.
  const desk = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const p3 = await desk.newPage();
  await p3.goto(`${base}/dashboard.html`);
  await p3.locator("#joiners-wrap table").waitFor({ timeout: 30000 });
  check("No install offer from the browser: no hint", await p3.locator("#install-hint").isHidden());
  await desk.close();
} finally { await browser?.close(); server.kill(); }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
