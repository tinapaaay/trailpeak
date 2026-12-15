# Database migrations

Every change to the TrailPeak database is a numbered file in this folder (ADR-015, TP-063). Each file is pasted **once** into the Supabase SQL editor of each project, **staging first, then live**.

```
0001_baseline.sql        everything up to Dec 15, 2026, plus the ledger
0002_<short-name>.sql    the next change
…
```

## Where a project stands

Run this in the SQL editor of a project:

```sql
select * from schema_migrations order by version;
```

Each row is a file that has been applied there, with the date. Staging and live should show the same list once a change is fully out.

## Applying a new file (the owner)

1. After a PR with a new migration merges, open that file on GitHub and copy all of it.
2. **Staging:** SQL Editor → New query → paste → **Run**. Try the change on `?env=staging`.
3. **Live:** the same.

The file protects itself:

| What you see | What it means |
|---|---|
| Success. No rows returned | Applied and recorded. |
| `Migration 0003 is already applied on this project: nothing to do.` | It was pasted before. Nothing changed. |
| `Apply migration 0002 first: this project is missing it.` | An earlier file wasn't applied here yet. Apply that one first, then this one. Nothing changed. |
| Any other error | Nothing changed: the whole file runs as one transaction. Send the message to whoever wrote the migration. |

Don't paste `supabase/schema.sql`: it's a read-only snapshot for reading, and it stops itself if pasted.

## Writing a new file (developers and AI tools)

1. `npm run migration:new --prefix tests -- short-name` creates the next file from `_template.sql`, with its checks filled in.
2. Write the change between the checks and the ledger line. Every new table gets row-level security (AGENTS.md rule 4).
3. `npm run snapshot --prefix tests` regenerates `supabase/schema.sql`. Commit both.
4. Test it: tests build their database with `migrate(db)` from `tests/migrations.mjs`. For an upgrade test, build up to the previous version (`migrate(db, { upTo: "0002" })`), add data, then `migrate(db)`.

**Never edit a file that's on `main`.** Staging and live have already run it; an edit would never reach them. Fix a mistake with a new file. CI fails if an applied file changes, if numbers skip, if a file lacks its checks, or if `schema.sql` is out of date.
