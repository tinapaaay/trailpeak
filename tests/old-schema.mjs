// Old versions of supabase/schema.sql, for the tests that upgrade a database from before a change.
// Kept as files, not read from Git, so the tests also run in a copy of the project without its history.
// To add one: git show <commit>:supabase/schema.sql | gzip -9n > tests/old-schemas/<commit>.sql.gz
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
export const oldSchema = commit => gunzipSync(readFileSync(new URL(`old-schemas/${commit}.sql.gz`, import.meta.url))).toString("utf8");
