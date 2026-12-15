// Starts the next migration file from supabase/migrations/_template.sql (ADR-015).
// Usage: npm run migration:new --prefix tests -- short-name
import fs from "node:fs";
import { migrationFiles, versionOf } from "./migrations.mjs";

const name = process.argv[2];
if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name || "")) { console.error("Give a short name in lowercase-with-dashes, e.g. payment-states"); process.exit(1); }
const prev = versionOf(migrationFiles().at(-1));
const next = String(Number(prev) + 1).padStart(4, "0");
const dir = new URL("../supabase/migrations/", import.meta.url);
const body = fs.readFileSync(new URL("_template.sql", dir), "utf8").replaceAll("NNNN", next).replaceAll("PREV", prev).replaceAll("NAME", name);
const file = `${next}_${name}.sql`;
fs.writeFileSync(new URL(file, dir), body, { flag: "wx" });
console.log(`Created supabase/migrations/${file}. Write the change, then run: npm run snapshot --prefix tests`);
