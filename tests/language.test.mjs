// The Filipino text (TP-046, ADR-021): every entry keeps its values, links and icons, and the same English
// sentence always finds the entry written for it. No browser: only the dictionary and how it's looked up.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const read = f => readFileSync(new URL("../" + f, import.meta.url), "utf8");
const run = (files, tail) => vm.runInNewContext(files.map(read).join("\n") + tail, { localStorage: { getItem: () => "fil" } });
const files = ["lang-fil.js", "lang-fil-help.js"];
const T = run(["lang.js", ...files], ";TpLang");
const entries = files.flatMap(f => { const all = []; vm.runInNewContext(read(f), { TpLang: { load: e => all.push(...Object.entries(e)) } }); return all; });
assert.ok(entries.length > 600, "the dictionary is loaded");

// A key written twice would silently lose the first one.
for (const f of files) {
  const keys = [...read(f).matchAll(/^  ("(?:[^"\\]|\\.)*"): /gm)].map(m => m[1]);
  assert.deepEqual(keys.filter((k, i) => keys.indexOf(k) !== i), [], `${f}: no sentence twice`);
}

const values = s => [...new Set([...s.matchAll(/\{\+?(\w+)\}/g)].map(m => m[1]))].sort().join();
const parts = s => [...s.matchAll(/<(\d+)(\/?)>/g)].map(m => m[1] + m[2]).sort().join();
const sample = n => /^(n|m|h|km|max|total)$/.test(n) ? "7" : `Value of ${n}`;
const fill = s => s.replace(/\{\+?(\w+)\}/g, (_, n) => sample(n));
for (const [en, fil] of entries) {
  assert.equal(values(fil), values(en), `same {values}: ${en}`);
  assert.equal(parts(fil), parts(en), `same <0> parts: ${en}`);
  assert.ok(!/<(?!\/?\d+\/?>)/.test(fil), `no HTML in a translation: ${en}`);
  assert.equal(T.say(fill(en)), fill(fil), `finds its own entry: ${en}`);
  // Text already in Filipino is looked at again when the page changes: it must stay the same.
  const again = T.say(fill(fil).replace(/<\/?\d+\/?>/g, ""));
  assert.ok(again === null || again === fill(fil).replace(/<\/?\d+\/?>/g, ""), `translated twice: ${fil} -> ${again}`);
}

// {+value}: a value that has its own entry, alone or in a list. Anything else stays as it was.
assert.equal(T.say("<0>Details were due Tue, Jun 27. Still missing: 2 joiners' names, the emergency contact.</0> Add them now."),
  "<0>Dapat naibigay ang detalye noong Tue, Jun 27. Kulang pa: pangalan ng 2 joiner, emergency contact.</0> Idagdag na ngayon.");
assert.equal(T.say("Pro max"), null, "{n} is a number, so a trip's name isn't changed");
assert.equal(T.say("Mt. Pulag via Ambangeg"), null);
assert.equal(run(["lang.js"], ";TpLang.say('Reserve')"), null, "no dictionary: stays in English");

// Every joiner page loads the translator in <head> and starts it before the scripts that load trips.
for (const page of ["index", "trip", "reserve", "mytrips", "signin", "profile", "org", "faq", "terms", "privacy"]) {
  const html = read(page + ".html");
  assert.ok(html.indexOf('src="lang.js"') > 0 && html.indexOf('src="lang.js"') < html.indexOf("</head>"), `${page}: lang.js in <head>`);
  assert.ok(html.indexOf("</footer>") < html.indexOf("TpLang.start()") && html.indexOf("TpLang.start()") < html.indexOf("cdn.jsdelivr.net/npm/@supabase"), `${page}: starts after the footer`);
}
console.log(`Filipino text checks passed (${entries.length} entries).`);
