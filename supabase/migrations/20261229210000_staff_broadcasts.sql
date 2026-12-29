-- Staff broadcasts for Duty Desk.
-- Apply this file on project oumytsltiefyntjrhjww after review.
-- Does not change existing tables except adding new ones and a read helper.

create table if not exists public.broadcasts (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  body text not null,
  category text not null default 'General',
  sender_id uuid not null references public.staff_profiles (id),
  sender_name text not null default '',
  created_at timestamptz not null default now(),
  constraint broadcasts_title_len check (char_length(btrim(title)) between 1 and 80),
  constraint broadcasts_body_len check (char_length(btrim(body)) between 1 and 500),
  constraint broadcasts_category_ok check (category in ('Staff meeting', 'Allowance', 'General'))
);

create index if not exists broadcasts_created_at_idx on public.broadcasts (created_at desc);
create index if not exists broadcasts_sender_id_idx on public.broadcasts (sender_id);

create table if not exists public.broadcast_reads (
  broadcast_id uuid not null references public.broadcasts (id) on delete cascade,
  user_id uuid not null references public.staff_profiles (id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (broadcast_id, user_id)
);

create index if not exists broadcast_reads_user_id_idx on public.broadcast_reads (user_id);

create table if not exists public.push_test_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.staff_profiles (id) on delete cascade,
  created_at timestamptz not null default now()
);

create index if not exists push_test_log_user_created_idx on public.push_test_log (user_id, created_at desc);

create or replace function private.stamp_broadcast_sender()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_name text;
begin
  if (select auth.uid()) is null then
    raise exception 'You must be signed in.' using errcode = '42501';
  end if;
  select p.full_name into v_name
  from public.staff_profiles p
  where p.id = (select auth.uid());
  if v_name is null then
    raise exception 'Only staff can send a broadcast.' using errcode = '42501';
  end if;
  new.sender_id := (select auth.uid());
  new.sender_name := v_name;
  new.title := btrim(new.title);
  new.body := btrim(new.body);
  if new.category is null or new.category not in ('Staff meeting', 'Allowance', 'General') then
    new.category := 'General';
  end if;
  return new;
end;
$$;

revoke all on function private.stamp_broadcast_sender() from public, anon, authenticated;

drop trigger if exists broadcasts_stamp_sender on public.broadcasts;
create trigger broadcasts_stamp_sender
before insert on public.broadcasts
for each row
execute function private.stamp_broadcast_sender();

alter table public.broadcasts enable row level security;
alter table public.broadcast_reads enable row level security;
alter table public.push_test_log enable row level security;

revoke all on table public.broadcasts from anon, authenticated, public;
revoke all on table public.broadcast_reads from anon, authenticated, public;
revoke all on table public.push_test_log from anon, authenticated, public;

grant select, insert, delete on table public.push_test_log to service_role;

grant select, insert on table public.broadcasts to authenticated;
grant select, insert, update, delete on table public.broadcasts to service_role;
grant select, insert on table public.broadcast_reads to authenticated;
grant select, insert, update, delete on table public.broadcast_reads to service_role;

drop policy if exists "staff read broadcasts" on public.broadcasts;
create policy "staff read broadcasts"
on public.broadcasts
for select
to authenticated
using (
  exists (
    select 1 from public.staff_profiles p
    where p.id = (select auth.uid())
  )
);

drop policy if exists "admins insert broadcasts" on public.broadcasts;
create policy "admins insert broadcasts"
on public.broadcasts
for insert
to authenticated
with check (
  (select private.current_staff_role()) in ('admin', 'superadmin')
);

drop policy if exists "staff read own broadcast reads" on public.broadcast_reads;
create policy "staff read own broadcast reads"
on public.broadcast_reads
for select
to authenticated
using (user_id = (select auth.uid()));

drop policy if exists "staff insert own broadcast reads" on public.broadcast_reads;
create policy "staff insert own broadcast reads"
on public.broadcast_reads
for insert
to authenticated
with check (
  user_id = (select auth.uid())
  and exists (
    select 1 from public.staff_profiles p
    where p.id = (select auth.uid())
  )
);
