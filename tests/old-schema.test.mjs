// The stored old schemas match Git history, wherever that history is available (it is in CI).
import { readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { oldSchema } from "./old-schema.mjs";
const cwd = new URL("..", import.meta.url), git = (...a) => execFileSync("git", a, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1e8 });
const commits = readdirSync(new URL("old-schemas/", import.meta.url)).map(f => f.split(".")[0]);
let checked = 0, bad = 0, skipped = 0;
for (const c of commits) {
  const text = oldSchema(c);
  if (!/create table/i.test(text)) { bad++; console.error(`FAIL ${c}: not a schema`); continue; }
  let was; try { was = git("show", `${c}:supabase/schema.sql`); } catch { skipped++; continue; }
  if (was === text) checked++; else { bad++; console.error(`FAIL ${c}: differs from Git history`); }
}
if (skipped && process.env.CI) { bad++; console.error("FAIL CI needs the full Git history (fetch-depth: 0)"); }
console.log(`Old schemas: ${checked} match Git history, ${skipped} not compared (no history here), ${bad} failed.`);
process.exit(bad ? 1 : 0);
