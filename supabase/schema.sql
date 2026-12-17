-- PROPOSED migration for GetItDone cross-device sync.
-- NOT APPLIED. Review, then run manually in the Supabase SQL editor.
-- The server only ever stores ciphertext (`enc`) and the password/recovery-key
-- WRAPPED keyring. No plaintext, passwords or raw keys.

create table if not exists public.records (
  user_id    uuid    not null default auth.uid() references auth.users(id) on delete cascade,
  id         text    not null,
  kind       text    not null check (kind in ('note','note-version','project','folder','reminder','email')),
  enc        jsonb,                         -- {n,c,k}; null for tombstones
  updated_at bigint  not null,              -- client edit time (ms): latest-edit-wins
  deleted    boolean not null default false,
  synced_at  bigint  not null default 0,    -- server arrival time (ms); pull cursor
  primary key (user_id, id),
  check (deleted or enc is not null)
);
create index if not exists records_user_synced_idx on public.records (user_id, synced_at, id);

create table if not exists public.keyrings (
  user_id    uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  keyring    jsonb  not null,               -- wrapped DEK (safe: encrypted)
  updated_at bigint not null
);

alter table public.records  enable row level security;
alter table public.keyrings enable row level security;

drop policy if exists records_own on public.records;
create policy records_own on public.records
  for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists keyrings_own on public.keyrings;
create policy keyrings_own on public.keyrings
  for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Stamp server arrival time on every insert/update that actually happens.
create or replace function public.records_stamp() returns trigger
language plpgsql as $$
begin
  new.synced_at := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  new.user_id := auth.uid();
  return new;
end $$;
drop trigger if exists records_stamp on public.records;
create trigger records_stamp before insert or update on public.records
  for each row execute function public.records_stamp();

-- Conditional batch upsert: a server row is overwritten only when the incoming
-- updated_at is >= the stored one (stale offline edits cannot clobber newer data).
-- SECURITY INVOKER: runs as the caller, so RLS applies. Returns rows written.
create or replace function public.push_records(rows jsonb) returns integer
language plpgsql security invoker as $$
declare n integer;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  with incoming as (
    select * from jsonb_to_recordset(rows)
      as x(id text, kind text, enc jsonb, updated_at bigint, deleted boolean)
  ), up as (
    insert into public.records as r (user_id, id, kind, enc, updated_at, deleted)
    select auth.uid(), i.id, i.kind, i.enc, i.updated_at, coalesce(i.deleted, false) from incoming i
    on conflict (user_id, id) do update
      set kind = excluded.kind, enc = excluded.enc,
          updated_at = excluded.updated_at, deleted = excluded.deleted
      where excluded.updated_at >= r.updated_at
    returning 1
  )
  select count(*) into n from up;
  return n;
end $$;
revoke all on function public.push_records(jsonb) from public, anon;
grant execute on function public.push_records(jsonb) to authenticated;

-- Keyring: only replace with a newer one.
create or replace function public.push_keyring(k jsonb, ts bigint) returns void
language plpgsql security invoker as $$
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  insert into public.keyrings as kr (user_id, keyring, updated_at)
  values (auth.uid(), k, ts)
  on conflict (user_id) do update set keyring = excluded.keyring, updated_at = excluded.updated_at
  where excluded.updated_at >= kr.updated_at;
end $$;
revoke all on function public.push_keyring(jsonb, bigint) from public, anon;
grant execute on function public.push_keyring(jsonb, bigint) to authenticated;
