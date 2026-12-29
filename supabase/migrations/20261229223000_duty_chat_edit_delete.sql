-- Duty log chat: edit within 15 minutes, delete for everyone / for me.
-- Apply this file on project oumytsltiefyntjrhjww after review.
-- Do not apply from the pull request. The live site hides Edit and Delete
-- until this migration is deployed.

-- ---------- columns ----------
alter table public.duty_chat
  add column if not exists edited_at timestamptz,
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by uuid references public.staff_profiles (id);

create index if not exists duty_chat_deleted_by_idx on public.duty_chat (deleted_by);

-- Body may be empty for attachment-only messages and for deleted rows.
alter table public.duty_chat drop constraint if exists duty_chat_body_len;
alter table public.duty_chat
  add constraint duty_chat_body_len check (
    char_length(btrim(body)) between 0 and 500
    and (
      char_length(btrim(body)) >= 1
      or attachment_path is not null
      or deleted_at is not null
    )
  );

alter table public.duty_chat drop constraint if exists duty_chat_deleted_ok;
alter table public.duty_chat
  add constraint duty_chat_deleted_ok check (
    (deleted_at is null and deleted_by is null)
    or (
      deleted_at is not null
      and deleted_by is not null
      and btrim(body) = ''
      and attachment_path is null
      and attachment_name is null
      and attachment_type is null
      and attachment_size is null
    )
  );

-- Direct UPDATE would bypass the 15-minute edit window and the delete rules.
revoke update on table public.duty_chat from anon, authenticated, public;

-- Live edits and deletes. Safe if the table is already in the publication.
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'duty_chat'
  ) then
    execute 'alter publication supabase_realtime add table public.duty_chat';
  end if;
exception
  when undefined_object then
    null;
end $$;

-- ---------- delete for me ----------
create table if not exists public.duty_chat_hidden (
  user_id uuid not null references public.staff_profiles (id) on delete cascade,
  message_id uuid not null references public.duty_chat (id) on delete cascade,
  hidden_at timestamptz not null default now(),
  primary key (user_id, message_id)
);

create index if not exists duty_chat_hidden_message_id_idx on public.duty_chat_hidden (message_id);

alter table public.duty_chat_hidden enable row level security;

revoke all on table public.duty_chat_hidden from anon, authenticated, public;
grant select, insert, delete on table public.duty_chat_hidden to authenticated;
grant select, insert, update, delete on table public.duty_chat_hidden to service_role;

drop policy if exists "staff read own hidden chat" on public.duty_chat_hidden;
create policy "staff read own hidden chat"
on public.duty_chat_hidden
for select
to authenticated
using (
  user_id = (select auth.uid())
  and (select private.current_staff_role()) is not null
);

drop policy if exists "staff hide own chat" on public.duty_chat_hidden;
create policy "staff hide own chat"
on public.duty_chat_hidden
for insert
to authenticated
with check (
  user_id = (select auth.uid())
  and (select private.current_staff_role()) is not null
);

drop policy if exists "staff unhide own chat" on public.duty_chat_hidden;
create policy "staff unhide own chat"
on public.duty_chat_hidden
for delete
to authenticated
using (
  user_id = (select auth.uid())
  and (select private.current_staff_role()) is not null
);

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'duty_chat_hidden'
  ) then
    execute 'alter publication supabase_realtime add table public.duty_chat_hidden';
  end if;
exception
  when undefined_object then
    null;
end $$;

-- Admins must be able to remove another person's attachment after a delete.
drop policy if exists "admin delete duty attachments" on storage.objects;
create policy "admin delete duty attachments"
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'duty-attachments'
  and (select private.current_staff_role()) in ('admin', 'superadmin')
);

-- ---------- helpers ----------
create or replace function private.duty_chat_author_id(p_username text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select p.id
  from public.staff_profiles p
  where p.username = p_username
  limit 1;
$$;

revoke all on function private.duty_chat_author_id(text) from public, anon, authenticated;

-- ---------- edit ----------
create or replace function public.duty_chat_edit(p_id uuid, p_body text)
returns public.duty_chat
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_username text;
  v_row public.duty_chat;
  v_body text := btrim(coalesce(p_body, ''));
begin
  if v_uid is null then
    raise exception 'You must be signed in.' using errcode = '42501';
  end if;

  select p.username into v_username
  from public.staff_profiles p
  where p.id = v_uid;
  if v_username is null then
    raise exception 'Only staff can edit a duty log message.' using errcode = '42501';
  end if;

  select * into v_row
  from public.duty_chat
  where id = p_id
  for update;
  if not found then
    raise exception 'That message is gone.' using errcode = 'P0002';
  end if;
  if v_row.deleted_at is not null then
    raise exception 'A deleted message cannot be edited.' using errcode = '42501';
  end if;
  if v_row.author_username is distinct from v_username then
    raise exception 'You can only edit your own message.' using errcode = '42501';
  end if;
  if v_row.created_at is null or v_row.created_at < (now() - interval '15 minutes') then
    raise exception 'You can only edit a message within 15 minutes.' using errcode = '42501';
  end if;
  if char_length(v_body) > 500 then
    raise exception 'Keep the message to 500 characters or fewer.' using errcode = '22023';
  end if;
  if v_body = '' and v_row.attachment_path is null then
    raise exception 'Write a message before saving.' using errcode = '22023';
  end if;

  update public.duty_chat
  set body = v_body,
      edited_at = now()
  where id = p_id
  returning * into v_row;

  return v_row;
end;
$$;

-- ---------- delete for everyone ----------
create or replace function public.duty_chat_delete(p_id uuid)
returns public.duty_chat
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_username text;
  v_role text;
  v_row public.duty_chat;
  v_path text;
begin
  if v_uid is null then
    raise exception 'You must be signed in.' using errcode = '42501';
  end if;

  select p.username, p.role into v_username, v_role
  from public.staff_profiles p
  where p.id = v_uid;
  if v_username is null then
    raise exception 'Only staff can delete a duty log message.' using errcode = '42501';
  end if;

  select * into v_row
  from public.duty_chat
  where id = p_id
  for update;
  if not found then
    raise exception 'That message is gone.' using errcode = 'P0002';
  end if;
  if v_row.deleted_at is not null then
    return v_row;
  end if;
  if v_row.author_username is distinct from v_username
     and v_role not in ('admin', 'superadmin') then
    raise exception 'You can only delete your own message.' using errcode = '42501';
  end if;

  v_path := v_row.attachment_path;

  update public.duty_chat
  set body = '',
      attachment_path = null,
      attachment_name = null,
      attachment_type = null,
      attachment_size = null,
      deleted_at = now(),
      deleted_by = v_uid
  where id = p_id
  returning * into v_row;

  if v_path is not null then
    delete from storage.objects
    where bucket_id = 'duty-attachments'
      and name = v_path;
  end if;

  return v_row;
end;
$$;

-- ---------- delete for me ----------
create or replace function public.duty_chat_hide(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'You must be signed in.' using errcode = '42501';
  end if;
  if (select private.current_staff_role()) is null then
    raise exception 'Only staff can hide a duty log message.' using errcode = '42501';
  end if;
  if p_id is null or not exists (select 1 from public.duty_chat c where c.id = p_id) then
    raise exception 'That message is gone.' using errcode = 'P0002';
  end if;

  insert into public.duty_chat_hidden (user_id, message_id)
  values (v_uid, p_id)
  on conflict (user_id, message_id) do nothing;
end;
$$;

revoke all on function public.duty_chat_edit(uuid, text) from public, anon;
revoke all on function public.duty_chat_delete(uuid) from public, anon;
revoke all on function public.duty_chat_hide(uuid) from public, anon;
grant execute on function public.duty_chat_edit(uuid, text) to authenticated, service_role;
grant execute on function public.duty_chat_delete(uuid) to authenticated, service_role;
grant execute on function public.duty_chat_hide(uuid) to authenticated, service_role;
