// TP-006 (#17): what a joiner is told when the sign-in email fails, for the errors Supabase really sends.
import fs from "node:fs";
let pass = 0, fail = 0;
const check = (n, c, d) => { c ? pass++ : fail++; console.log(`${c ? "PASS" : "FAIL"}  ${n}${c ? "" : "  -> " + JSON.stringify(d)}`); };
const read = f => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");
const api = read("api.js"), fil = read("lang-fil.js");
const code = api.slice(api.indexOf("TP.sendCode ="), api.indexOf("// Which sign-in methods are turned on"));
const send = async answer => {
  const TP = { db: { auth: { signInWithOtp: async () => answer() } } };
  new Function("TP", "location", code)(TP, { search: "", href: "https://x.test/signin.html" });
  return TP.sendCode("ana@example.test").then(() => "sent", e => e.message);
};
const failed = error => send(() => ({ error }));
const OFFLINE = /confirm the email was sent.*internet connection/, WAIT = /^A link was sent a moment ago/, LIMIT = /^Too many emails/, TYPO = /typos/, OTHER = /^We couldn't send the sign-in email/;
const cases = [
  ["no connection", { status: 0, message: "Failed to fetch" }, OFFLINE],
  ["asked again too soon", { status: 429, code: "over_email_send_rate_limit", message: "For security purposes, you can only request this after 37 seconds." }, WAIT],
  ["hourly limit", { status: 429, code: "over_email_send_rate_limit", message: "email rate limit exceeded" }, LIMIT],
  ["address refused", { status: 400, code: "email_address_invalid", message: 'Email address "a@b.c" is invalid' }, TYPO],
  ["address refused, older wording", { status: 422, message: "Unable to validate email address: invalid format" }, TYPO],
  ["mail server down", { status: 500, message: "Error sending magic link email" }, OTHER],
  ["mail server says 'failed to' (not the connection)", { status: 500, message: "Failed to send email" }, OTHER],
  ["a message with 'generate' (not a rate limit)", { status: 500, message: "Database error: could not generate link" }, OTHER],
  ["address not allowed", { status: 400, code: "email_address_not_authorized", message: "Email address not authorized" }, OTHER],
  ["Supabase restarting, no message", { status: 503, message: "{}" }, OTHER],
];
for (const [name, error, want] of cases) {
  const said = await failed(error);
  check(name, want.test(said), said);
  check(`...in Filipino too: ${name}`, fil.includes(JSON.stringify(said) + ":"), said);
}
check("A dropped request (thrown, not returned) is a connection problem", OFFLINE.test(await send(() => { throw new TypeError("Failed to fetch"); })));
check("A send that worked raises nothing", await send(() => ({ error: null })) === "sent");
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
