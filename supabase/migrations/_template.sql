-- Migration NNNN: <what changes, in one plain line> (TP-xxx, #issue)
-- Paste once into the Supabase SQL editor: staging first, then live.
-- Never edit this file once it's on main: fix a mistake with a new migration.
begin;

do $$ begin
  if exists (select 1 from public.schema_migrations where version = 'NNNN') then
    raise exception 'Migration NNNN is already applied on this project: nothing to do.';
  end if;
  if not exists (select 1 from public.schema_migrations where version = 'PREV') then
    raise exception 'Apply migration PREV first: this project is missing it.';
  end if;
end $$;

-- The change goes here.

insert into public.schema_migrations (version, note) values ('NNNN', 'NAME');
commit;
