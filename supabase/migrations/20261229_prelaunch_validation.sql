-- Pre-launch validation: lengths and types on tables and RPCs.
-- Safe to re-run. Does not change who can read or write rows.

alter table public.duty_chat
  drop constraint if exists duty_chat_body_len,
  drop constraint if exists duty_chat_shift_ok,
  drop constraint if exists duty_chat_ids_len;

alter table public.duty_chat
  add constraint duty_chat_body_len check (char_length(btrim(body)) between 1 and 500),
  add constraint duty_chat_shift_ok check (shift in ('day', 'night')),
  add constraint duty_chat_ids_len check (char_length(term_id) between 1 and 32 and char_length(week_id) between 1 and 64);

alter table public.duty_notes
  drop constraint if exists duty_notes_body_len,
  drop constraint if exists duty_notes_shift_ok,
  drop constraint if exists duty_notes_ids_len;

alter table public.duty_notes
  add constraint duty_notes_body_len check (char_length(btrim(body)) between 1 and 4000),
  add constraint duty_notes_shift_ok check (shift in ('day', 'night')),
  add constraint duty_notes_ids_len check (char_length(term_id) between 1 and 32 and char_length(week_id) between 1 and 64);

alter table public.terms
  drop constraint if exists terms_id_len,
  drop constraint if exists terms_label_len,
  drop constraint if exists terms_year_ok;

alter table public.terms
  add constraint terms_id_len check (char_length(id) between 4 and 16),
  add constraint terms_label_len check (char_length(label) between 1 and 80),
  add constraint terms_year_ok check (year between 2020 and 2100);

alter table public.weeks
  drop constraint if exists weeks_id_len,
  drop constraint if exists weeks_label_len,
  drop constraint if exists weeks_names_len;

alter table public.weeks
  add constraint weeks_id_len check (char_length(id) between 1 and 80),
  add constraint weeks_label_len check (char_length(label) between 0 and 120),
  add constraint weeks_names_len check (
    coalesce(array_length(day_names, 1), 0) <= 40
    and coalesce(array_length(night_names, 1), 0) <= 40
  );

alter table public.planner
  drop constraint if exists planner_id_len,
  drop constraint if exists planner_title_len,
  drop constraint if exists planner_kind_len;

alter table public.planner
  add constraint planner_id_len check (char_length(id) between 1 and 80),
  add constraint planner_title_len check (char_length(title) between 1 and 200),
  add constraint planner_kind_len check (char_length(kind) between 1 and 32);

alter table public.staff_profiles
  drop constraint if exists staff_profiles_username_len,
  drop constraint if exists staff_profiles_name_len,
  drop constraint if exists staff_profiles_title_len;

alter table public.staff_profiles
  add constraint staff_profiles_username_len check (char_length(username) between 2 and 63),
  add constraint staff_profiles_name_len check (char_length(full_name) between 1 and 80),
  add constraint staff_profiles_title_len check (title is null or char_length(title) <= 80);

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
  if length(coalesce(p_password, '')) < 8 or length(p_password) > 72 then
    raise exception 'Password must be 8 to 72 characters.' using errcode = '22023';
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
    extensions.crypt(p_password, extensions.gen_salt('bf')),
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

create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_caller uuid := auth.uid();
begin
  if v_caller is null then
    raise exception 'You must be signed in.' using errcode = '42501';
  end if;
  if p_endpoint is null or char_length(p_endpoint) < 12 or char_length(p_endpoint) > 2048 then
    raise exception 'Push endpoint is missing or too long.' using errcode = '22023';
  end if;
  if p_endpoint !~ '^https://' then
    raise exception 'Push endpoint must be an https address.' using errcode = '22023';
  end if;
  if p_p256dh is null or char_length(p_p256dh) < 8 or char_length(p_p256dh) > 256 then
    raise exception 'Push key is missing or too long.' using errcode = '22023';
  end if;
  if p_auth is null or char_length(p_auth) < 8 or char_length(p_auth) > 256 then
    raise exception 'Push auth secret is missing or too long.' using errcode = '22023';
  end if;
  insert into public.push_subscriptions as s (user_id, endpoint, p256dh, auth_key)
  values (v_caller, p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update
    set p256dh = excluded.p256dh, auth_key = excluded.auth_key
    where s.user_id = v_caller;
  if not found then
    raise exception 'This device subscription belongs to another account.' using errcode = '42501';
  end if;
end;
$function$;

revoke all on function public.p2_add_teacher(text, text, text, text, text) from public, anon;
grant execute on function public.p2_add_teacher(text, text, text, text, text) to authenticated, service_role;

revoke all on function public.save_push_subscription(text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text) to authenticated, service_role;
