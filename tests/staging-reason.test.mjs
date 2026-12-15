// Issue #121 (TP-069): a failed daily staging check says, in one sentence, what to do.
import { explainFailure, checkReachable } from "./e2e/staging-reason.mjs";

let pass = 0, fail = 0;
const check = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error("FAIL:", name, detail ?? ""); } };

const paused = /probably paused.*Restore project/;
check("'fetch failed' reads as paused", paused.test(explainFailure("TypeError: fetch failed")));
check("DNS failure reads as paused", paused.test(explainFailure("getaddrinfo ENOTFOUND abc.supabase.co")));
check("No answer reads as paused", paused.test(explainFailure("staging didn't answer (HTTP 540)")));
const dates = explainFailure("No bookable trip on staging: add a date on or after 2026-12-19 (with 2+ slots) to a published staging trip.");
check("No dates says to add dates, with the date", /run out of dates/.test(dates) && /2026-12-19/.test(dates), dates);
check("Anonymous sign-in off says where to turn it on", /Sign In \/ Providers/.test(explainFailure("Anonymous sign-in failed (is it…): disabled")));
const other = explainFailure("My trips shows the booking");
check("Anything else names the step and points to the log", /My trips shows the booking/.test(other) && /run log/.test(other), other);
check("No message still gives a sentence", /unknown/.test(explainFailure()));

const fake = r => async () => { if (r instanceof Error) throw r; return { status: r }; };
const ok = await checkReachable("https://x", "k", fake(200)).then(() => true, () => false);
check("A running project passes", ok);
for (const [what, r] of [["a DNS error", new TypeError("fetch failed")], ["HTTP 540", 540], ["a timeout", Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" })]]) {
  const msg = await checkReachable("https://x", "k", fake(r)).then(() => "", e => e.message);
  check(`${what} fails with the paused wording`, paused.test(explainFailure(msg)), msg);
}
const auth = await checkReachable("https://x", "k", fake(401)).then(() => true, () => false);
check("A 401 isn't treated as paused (the key problem shows up later)", auth);

console.log(`staging-reason: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
