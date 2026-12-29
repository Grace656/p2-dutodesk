-- Team-only Duty log, and stronger first passwords for new staff.
-- Apply this file on project oumytsltiefyntjrhjww after review.
-- Do not apply from the pull request. This file does not change existing passwords.
--
-- Membership: a teacher may open a room (term_id, week_id, day|night) when their
-- staff_profiles.full_name or username matches a name on that week's published
-- day_names / night_names. Usernames are the rota name slug (lowercase, letters
-- and spaces only, spaces become dots). kenneth also matches "Katende Kenneth".
-- Admins and superadmins may open every room.
-- Fallback: if that term/week has no row in public.weeks yet, every staff member
-- keeps today's access so nobody is locked out before the admin publishes.

-- ---------- name helpers ----------
create or replace function private.slug_rota_name(p_name text)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(
    regexp_replace(
      regexp_replace(lower(btrim(coalesce(p_name, ''))), '[^a-z[:space:]]', '', 'g'),
      '\s+',
      '.',
      'g'
    ),
    ''
  );
$$;

revoke all on function private.slug_rota_name(text) from public, anon, authenticated;

create or replace function private.can_access_duty_room(p_term_id text, p_week_id text, p_shift text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_role text;
  v_username text;
  v_full_name text;
  v_local text;
  v_week public.weeks%rowtype;
  v_names text[];
begin
  if v_uid is null then
    return false;
  end if;
  if p_term_id is null or p_week_id is null or p_shift is null then
    return false;
  end if;
  if p_shift not in ('day', 'night') then
    return false;
  end if;

  select p.role, p.username, p.full_name
    into v_role, v_username, v_full_name
  from public.staff_profiles p
  where p.id = v_uid;

  if v_role is null then
    return false;
  end if;
  if v_role in ('admin', 'superadmin') then
    return true;
  end if;

  v_local := case
    when position('::' in p_week_id) > 0 then substr(p_week_id, position('::' in p_week_id) + 2)
    else p_week_id
  end;

  select w.*
    into v_week
  from public.weeks w
  where w.term_id = p_term_id
    and (
      w.id = p_week_id
      or w.id = v_local
      or w.id = p_term_id || '::' || v_local
    )
  limit 1;

  -- Unpublished week: keep all-staff access until the rota is in the database.
  if not found then
    return true;
  end if;

  v_names := case
    when p_shift = 'night' then v_week.night_names
    else v_week.day_names
  end;

  return exists (
    select 1
    from unnest(coalesce(v_names, '{}'::text[])) as n(rota_name)
    where btrim(n.rota_name) <> ''
      and (
        lower(btrim(n.rota_name)) = lower(btrim(coalesce(v_full_name, '')))
        or private.slug_rota_name(n.rota_name) = lower(coalesce(v_username, ''))
        or (
          lower(coalesce(v_username, '')) = 'kenneth'
          and lower(btrim(n.rota_name)) in ('katende kenneth', 'katende kenneth john')
        )
        or (
          lower(coalesce(v_username, '')) in ('arch', 'akampwera.arc')
          and lower(btrim(n.rota_name)) = 'akampwera arc'
        )
      )
  );
end;
$$;

revoke all on function private.can_access_duty_room(text, text, text) from public, anon;
grant execute on function private.can_access_duty_room(text, text, text) to authenticated, service_role;

-- ---------- duty_chat ----------
drop policy if exists "chat read" on public.duty_chat;
create policy "chat read"
on public.duty_chat
for select
to authenticated
using (
  (select private.can_access_duty_room(term_id, week_id, shift))
);

drop policy if exists "chat write" on public.duty_chat;
create policy "chat write"
on public.duty_chat
for insert
to authenticated
with check (
  (select private.can_access_duty_room(term_id, week_id, shift))
  and exists (
    select 1
    from public.staff_profiles p
    where p.id = (select auth.uid())
      and p.username = duty_chat.author_username
      and p.full_name = duty_chat.author_name
  )
);

-- ---------- duty_notes ----------
drop policy if exists "notes read" on public.duty_notes;
create policy "notes read"
on public.duty_notes
for select
to authenticated
using (
  (select private.can_access_duty_room(term_id, week_id, shift))
);

drop policy if exists "notes write" on public.duty_notes;
create policy "notes write"
on public.duty_notes
for insert
to authenticated
with check (
  (select private.can_access_duty_room(term_id, week_id, shift))
  and exists (
    select 1
    from public.staff_profiles p
    where p.id = (select auth.uid())
      and p.username = duty_notes.author_username
      and p.full_name = duty_notes.author_name
  )
);

-- ---------- duty_chat_reads ----------
drop policy if exists "staff read duty chat reads" on public.duty_chat_reads;
create policy "staff read duty chat reads"
on public.duty_chat_reads
for select
to authenticated
using (
  (select private.current_staff_role()) is not null
  and (select private.can_access_duty_room(term_id, week_id, shift))
);

drop policy if exists "staff insert own duty chat reads" on public.duty_chat_reads;
create policy "staff insert own duty chat reads"
on public.duty_chat_reads
for insert
to authenticated
with check (
  user_id = (select auth.uid())
  and (select private.current_staff_role()) is not null
  and (select private.can_access_duty_room(term_id, week_id, shift))
);

drop policy if exists "staff update own duty chat reads" on public.duty_chat_reads;
create policy "staff update own duty chat reads"
on public.duty_chat_reads
for update
to authenticated
using (
  user_id = (select auth.uid())
  and (select private.current_staff_role()) is not null
  and (select private.can_access_duty_room(term_id, week_id, shift))
)
with check (
  user_id = (select auth.uid())
  and (select private.current_staff_role()) is not null
  and (select private.can_access_duty_room(term_id, week_id, shift))
);

-- ---------- duty_chat_hidden (room comes from the message) ----------
drop policy if exists "staff read own hidden chat" on public.duty_chat_hidden;
create policy "staff read own hidden chat"
on public.duty_chat_hidden
for select
to authenticated
using (
  user_id = (select auth.uid())
  and (select private.current_staff_role()) is not null
  and exists (
    select 1
    from public.duty_chat c
    where c.id = duty_chat_hidden.message_id
      and (select private.can_access_duty_room(c.term_id, c.week_id, c.shift))
  )
);

drop policy if exists "staff hide own chat" on public.duty_chat_hidden;
create policy "staff hide own chat"
on public.duty_chat_hidden
for insert
to authenticated
with check (
  user_id = (select auth.uid())
  and (select private.current_staff_role()) is not null
  and exists (
    select 1
    from public.duty_chat c
    where c.id = duty_chat_hidden.message_id
      and (select private.can_access_duty_room(c.term_id, c.week_id, c.shift))
  )
);

drop policy if exists "staff unhide own chat" on public.duty_chat_hidden;
create policy "staff unhide own chat"
on public.duty_chat_hidden
for delete
to authenticated
using (
  user_id = (select auth.uid())
  and (select private.current_staff_role()) is not null
  and exists (
    select 1
    from public.duty_chat c
    where c.id = duty_chat_hidden.message_id
      and (select private.can_access_duty_room(c.term_id, c.week_id, c.shift))
  )
);

-- ---------- storage: path is term/week/shift/uuid.ext ----------
drop policy if exists "staff read duty attachments" on storage.objects;
create policy "staff read duty attachments"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'duty-attachments'
  and (select private.current_staff_role()) is not null
  and (select private.can_access_duty_room(
    split_part(name, '/', 1),
    split_part(name, '/', 2),
    split_part(name, '/', 3)
  ))
);

drop policy if exists "staff upload duty attachments" on storage.objects;
create policy "staff upload duty attachments"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'duty-attachments'
  and (select private.current_staff_role()) is not null
  and name ~ '^[A-Za-z0-9._-]{1,32}/[A-Za-z0-9._-]{1,64}/(day|night)/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(jpg|jpeg|png|webp|gif|pdf)$'
  and (select private.can_access_duty_room(
    split_part(name, '/', 1),
    split_part(name, '/', 2),
    split_part(name, '/', 3)
  ))
);

drop policy if exists "uploader delete duty attachments" on storage.objects;
create policy "uploader delete duty attachments"
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'duty-attachments'
  and owner_id = (select auth.uid()::text)
  and (select private.current_staff_role()) is not null
  and (select private.can_access_duty_room(
    split_part(name, '/', 1),
    split_part(name, '/', 2),
    split_part(name, '/', 3)
  ))
);

drop policy if exists "admin delete duty attachments" on storage.objects;
create policy "admin delete duty attachments"
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'duty-attachments'
  and (select private.current_staff_role()) in ('admin', 'superadmin')
);

-- ---------- chat RPCs: re-check the room (admins excepted) ----------
create or replace function public.duty_chat_edit(p_id uuid, p_body text)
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
  v_body text := btrim(coalesce(p_body, ''));
begin
  if v_uid is null then
    raise exception 'You must be signed in.' using errcode = '42501';
  end if;

  select p.username, p.role into v_username, v_role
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
  if coalesce(v_role, '') not in ('admin', 'superadmin')
     and not private.can_access_duty_room(v_row.term_id, v_row.week_id, v_row.shift) then
    raise exception 'This is another team''s log.' using errcode = '42501';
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
  if coalesce(v_role, '') not in ('admin', 'superadmin')
     and not private.can_access_duty_room(v_row.term_id, v_row.week_id, v_row.shift) then
    raise exception 'This is another team''s log.' using errcode = '42501';
  end if;
  if v_row.deleted_at is not null then
    return v_row;
  end if;
  if v_row.author_username is distinct from v_username
     and coalesce(v_role, '') not in ('admin', 'superadmin') then
    raise exception 'You can only delete your own message.' using errcode = '42501';
  end if;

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

  return v_row;
end;
$$;

create or replace function public.duty_chat_hide(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_role text;
  v_row public.duty_chat;
begin
  if v_uid is null then
    raise exception 'You must be signed in.' using errcode = '42501';
  end if;
  v_role := (select private.current_staff_role());
  if v_role is null then
    raise exception 'Only staff can hide a duty log message.' using errcode = '42501';
  end if;

  select * into v_row
  from public.duty_chat c
  where c.id = p_id;
  if not found then
    raise exception 'That message is gone.' using errcode = 'P0002';
  end if;
  if v_role not in ('admin', 'superadmin')
     and not private.can_access_duty_room(v_row.term_id, v_row.week_id, v_row.shift) then
    raise exception 'This is another team''s log.' using errcode = '42501';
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

-- ---------- new staff passwords (does not touch existing users) ----------
create or replace function public.p2_add_teacher(
  p_username text,
  p_full_name text,
  p_password text,
  p_role text default 'teacher',
  p_title text default 'Teacher'
)
returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_caller uuid := auth.uid();
  v_caller_role text;
  v_username text := lower(btrim(coalesce(p_username, '')));
  v_full_name text := btrim(coalesce(p_full_name, ''));
  v_role text := lower(btrim(coalesce(p_role, 'teacher')));
  v_title text := coalesce(nullif(btrim(coalesce(p_title, '')), ''), 'Teacher');
  v_email text;
  v_password text := coalesce(p_password, '');
  v_password_lc text;
  new_id uuid;
begin
  if v_caller is null then
    raise exception 'You must be signed in to add staff.' using errcode = '42501';
  end if;

  select p.role into v_caller_role from public.staff_profiles p where p.id = v_caller;
  if v_caller_role is null or v_caller_role not in ('admin', 'superadmin') then
    raise exception 'Only admins can add staff.' using errcode = '42501';
  end if;

  if v_role not in ('teacher', 'admin', 'superadmin') then
    raise exception 'Role must be teacher, admin or superadmin.' using errcode = '22023';
  end if;
  if v_role in ('admin', 'superadmin') and v_caller_role <> 'superadmin' then
    raise exception 'Only a superadmin can create admin accounts.' using errcode = '42501';
  end if;

  if v_username !~ '^[a-z0-9][a-z0-9._-]{1,62}$' then
    raise exception 'Username must be 2-63 characters: letters, digits, dots, hyphens or underscores.' using errcode = '22023';
  end if;
  if v_caller_role <> 'superadmin'
     and v_username in ('kenneth', 'katende.kenneth', 'headteacher', 'akampwera.arc', 'arch', 'director') then
    raise exception 'That username is reserved.' using errcode = '42501';
  end if;
  if v_full_name = '' or char_length(v_full_name) > 80 then
    raise exception 'Full name is required and must be 80 characters or fewer.' using errcode = '22023';
  end if;
  if char_length(v_title) > 80 then
    raise exception 'Title must be 80 characters or fewer.' using errcode = '22023';
  end if;
  if length(v_password) < 10 or length(v_password) > 72 then
    raise exception 'Password must be 10 to 72 characters.' using errcode = '22023';
  end if;
  v_password_lc := lower(v_password);
  if v_username <> '' and position(v_username in v_password_lc) > 0 then
    raise exception 'Password must not contain the username.' using errcode = '22023';
  end if;
  if v_password_lc in (
    'password', 'password1', 'password12', 'password123', 'password1234',
    '12345678', '123456789', '1234567890', '12345678910',
    'plustwo', 'plustwo1', 'plustwo12', 'plustwo123', 'p2desk', 'p2desk123',
    'school', 'school123', 'teacher', 'teacher1', 'teacher12', 'teacher123',
    'bushenyi', 'bushenyi1', 'bushenyi12', 'qwerty', 'qwerty123', 'qwertyuiop',
    'letmein', 'welcome', 'welcome1', 'admin123', 'dutodesk', 'dutydesk',
    'iloveyou', 'abc12345', '11111111', '00000000'
  ) then
    raise exception 'That password is too common. Choose a different one.' using errcode = '22023';
  end if;

  v_email := v_username || '@dutodesk.p2.internal';
  if exists (select 1 from auth.users u where lower(u.email) = v_email)
     or exists (select 1 from public.staff_profiles p where lower(p.username) = v_username) then
    raise exception 'That username already exists.' using errcode = '23505';
  end if;

  new_id := gen_random_uuid();
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
    created_at, updated_at, confirmation_token, recovery_token,
    email_change, email_change_token_new
  ) values (
    '00000000-0000-0000-0000-000000000000',
    new_id,
    'authenticated',
    'authenticated',
    v_email,
    extensions.crypt(v_password, extensions.gen_salt('bf')),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('username', v_username, 'full_name', v_full_name),
    now(), now(), '', '', '', ''
  );
  insert into auth.identities (
    id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at
  ) values (
    gen_random_uuid(),
    new_id,
    jsonb_build_object('sub', new_id::text, 'email', v_email),
    'email',
    new_id::text,
    now(), now(), now()
  );
  insert into public.staff_profiles (id, username, full_name, role, title)
  values (new_id, v_username, v_full_name, v_role, v_title);
  return new_id;
end;
$function$;

revoke all on function public.p2_add_teacher(text, text, text, text, text) from public, anon;
grant execute on function public.p2_add_teacher(text, text, text, text, text) to authenticated, service_role;
