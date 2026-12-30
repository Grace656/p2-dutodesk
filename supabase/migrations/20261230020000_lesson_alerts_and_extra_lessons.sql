-- Next-lesson reminders and extra-lesson records for Duty Desk.
-- Apply this file on project oumytsltiefyntjrhjww after review.
-- Do not apply from the pull request.

-- ---------- staff flags ----------
alter table public.staff_profiles
  add column if not exists is_dos boolean not null default false;

alter table public.staff_profiles
  add column if not exists lesson_reminders boolean not null default true;

update public.staff_profiles
   set is_dos = true,
       title = 'DOS'
 where username = 'mukasa.james';

create or replace function public.set_own_lesson_reminders(p_on boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_role text;
begin
  if v_uid is null then
    raise exception 'You must be signed in.' using errcode = '42501';
  end if;
  select p.role into v_role
    from public.staff_profiles p
   where p.id = v_uid;
  if coalesce(v_role, '') = '' then
    raise exception 'Only staff can change lesson reminders.' using errcode = '42501';
  end if;
  update public.staff_profiles
     set lesson_reminders = coalesce(p_on, true)
   where id = v_uid;
  return coalesce(p_on, true);
end;
$$;

revoke all on function public.set_own_lesson_reminders(boolean) from public, anon;
grant execute on function public.set_own_lesson_reminders(boolean) to authenticated;

create or replace function public.admin_set_dos(p_staff_id uuid, p_on boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := coalesce((select private.current_staff_role()), '');
begin
  if v_role not in ('admin', 'superadmin') then
    raise exception 'Only admins can change who is DOS.' using errcode = '42501';
  end if;
  if p_staff_id is null then
    raise exception 'Choose a staff member.' using errcode = '22023';
  end if;
  update public.staff_profiles
     set is_dos = coalesce(p_on, false),
         title = case
           when coalesce(p_on, false) then 'DOS'
           when title = 'DOS' then 'Teacher'
           else title
         end
   where id = p_staff_id;
  if not found then
    raise exception 'That staff member was not found.' using errcode = '22023';
  end if;
  return coalesce(p_on, false);
end;
$$;

revoke all on function public.admin_set_dos(uuid, boolean) from public, anon;
grant execute on function public.admin_set_dos(uuid, boolean) to authenticated;

-- ---------- helpers ----------
create or replace function private.kampala_today()
returns date
language sql
stable
set search_path = ''
as $$
  select (timezone('Africa/Kampala', now()))::date;
$$;

revoke all on function private.kampala_today() from public, anon, authenticated;

create or replace function private.current_staff_is_dos()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.staff_profiles p
     where p.id = (select auth.uid())
       and (
         coalesce(p.is_dos, false)
         or lower(coalesce(p.username, '')) = 'mukasa.james'
         or upper(btrim(coalesce(p.title, ''))) = 'DOS'
       )
  );
$$;

revoke all on function private.current_staff_is_dos() from public, anon;
grant execute on function private.current_staff_is_dos() to authenticated, service_role;

create or replace function private.is_current_duty_member()
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_username text;
  v_full_name text;
  v_today date := private.kampala_today();
begin
  if v_uid is null then
    return false;
  end if;
  select p.username, p.full_name
    into v_username, v_full_name
    from public.staff_profiles p
   where p.id = v_uid;
  if v_username is null and v_full_name is null then
    return false;
  end if;
  return exists (
    select 1
      from public.weeks w
      cross join lateral unnest(coalesce(w.day_names, '{}'::text[]) || coalesce(w.night_names, '{}'::text[])) as n(rota_name)
     where w.start_date <= v_today
       and w.end_date >= v_today
       and btrim(n.rota_name) <> ''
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

revoke all on function private.is_current_duty_member() from public, anon;
grant execute on function private.is_current_duty_member() to authenticated, service_role;

-- ---------- extra lessons ----------
create table if not exists public.extra_lessons (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.staff_profiles (id),
  teacher_name text not null default '',
  lesson_date date not null,
  class_name text not null,
  period text not null,
  time_taught text not null,
  subject text,
  notes text,
  created_by uuid not null references public.staff_profiles (id),
  created_at timestamptz not null default now(),
  constraint extra_lessons_teacher_name_len check (char_length(btrim(teacher_name)) between 1 and 80),
  constraint extra_lessons_class_len check (char_length(btrim(class_name)) between 1 and 24),
  constraint extra_lessons_period_ok check (
    period in (
      'Period 1', 'Period 2', 'Period 3', 'Period 4', 'Period 5',
      'Night prep', 'Winter prep', 'Break', 'Lunch', 'Weekend', 'Custom'
    )
  ),
  constraint extra_lessons_time_len check (char_length(btrim(time_taught)) between 1 and 40),
  constraint extra_lessons_subject_len check (subject is null or char_length(subject) <= 40),
  constraint extra_lessons_notes_len check (notes is null or char_length(notes) <= 400)
);

create index if not exists extra_lessons_date_idx on public.extra_lessons (lesson_date desc, created_at desc);
create index if not exists extra_lessons_teacher_idx on public.extra_lessons (teacher_id, lesson_date desc);
create index if not exists extra_lessons_class_idx on public.extra_lessons (class_name, lesson_date desc);

create or replace function private.stamp_extra_lesson()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_name text;
  v_role text;
begin
  if v_uid is null then
    raise exception 'You must be signed in.' using errcode = '42501';
  end if;
  select p.full_name, p.role into v_name, v_role
    from public.staff_profiles p
   where p.id = v_uid;
  if coalesce(v_role, '') = '' or v_name is null then
    raise exception 'Only staff can log an extra lesson.' using errcode = '42501';
  end if;
  new.teacher_id := v_uid;
  new.created_by := v_uid;
  new.teacher_name := v_name;
  new.class_name := btrim(new.class_name);
  new.period := btrim(new.period);
  new.time_taught := btrim(new.time_taught);
  new.subject := nullif(btrim(coalesce(new.subject, '')), '');
  new.notes := nullif(btrim(coalesce(new.notes, '')), '');
  return new;
end;
$$;

revoke all on function private.stamp_extra_lesson() from public, anon, authenticated;

drop trigger if exists extra_lessons_stamp on public.extra_lessons;
create trigger extra_lessons_stamp
before insert on public.extra_lessons
for each row
execute function private.stamp_extra_lesson();

alter table public.extra_lessons enable row level security;

revoke all on table public.extra_lessons from anon, authenticated, public;
grant select, insert, delete on table public.extra_lessons to authenticated;
grant select, insert, update, delete on table public.extra_lessons to service_role;

drop policy if exists "staff read extra lessons" on public.extra_lessons;
create policy "staff read extra lessons"
on public.extra_lessons
for select
to authenticated
using (
  coalesce((select private.current_staff_role()), '') <> ''
  and (
    teacher_id = (select auth.uid())
    or coalesce((select private.current_staff_role()), '') in ('admin', 'superadmin')
    or (select private.current_staff_is_dos())
    or (select private.is_current_duty_member())
  )
);

drop policy if exists "staff insert own extra lessons" on public.extra_lessons;
create policy "staff insert own extra lessons"
on public.extra_lessons
for insert
to authenticated
with check (
  coalesce((select private.current_staff_role()), '') <> ''
  and teacher_id = (select auth.uid())
  and created_by = (select auth.uid())
);

drop policy if exists "admins delete extra lessons" on public.extra_lessons;
create policy "admins delete extra lessons"
on public.extra_lessons
for delete
to authenticated
using (
  coalesce((select private.current_staff_role()), '') in ('admin', 'superadmin')
);

-- ---------- in-app notices ----------
create table if not exists public.staff_notices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.staff_profiles (id) on delete cascade,
  kind text not null,
  title text not null,
  body text not null,
  url text not null default '/#/timetable',
  dedupe_key text not null,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  constraint staff_notices_kind_ok check (kind in ('lesson', 'extra')),
  constraint staff_notices_title_len check (char_length(btrim(title)) between 1 and 80),
  constraint staff_notices_body_len check (char_length(btrim(body)) between 1 and 400),
  constraint staff_notices_url_len check (char_length(url) between 1 and 120),
  constraint staff_notices_dedupe_len check (char_length(dedupe_key) between 1 and 160),
  constraint staff_notices_user_dedupe unique (user_id, dedupe_key)
);

create index if not exists staff_notices_user_created_idx
  on public.staff_notices (user_id, created_at desc);

alter table public.staff_notices enable row level security;

revoke all on table public.staff_notices from anon, authenticated, public;
grant select, update on table public.staff_notices to authenticated;
grant select, insert, update, delete on table public.staff_notices to service_role;

drop policy if exists "staff read own notices" on public.staff_notices;
create policy "staff read own notices"
on public.staff_notices
for select
to authenticated
using (
  coalesce((select private.current_staff_role()), '') <> ''
  and user_id = (select auth.uid())
);

drop policy if exists "staff mark own notices read" on public.staff_notices;
create policy "staff mark own notices read"
on public.staff_notices
for update
to authenticated
using (
  coalesce((select private.current_staff_role()), '') <> ''
  and user_id = (select auth.uid())
)
with check (
  coalesce((select private.current_staff_role()), '') <> ''
  and user_id = (select auth.uid())
);

-- ---------- next-lesson reminder log ----------
create table if not exists public.lesson_reminder_sent (
  teacher_id uuid not null references public.staff_profiles (id) on delete cascade,
  slot_id uuid not null references public.timetable_slots (id) on delete cascade,
  lesson_date date not null,
  sent_at timestamptz not null default now(),
  primary key (teacher_id, slot_id, lesson_date)
);

alter table public.lesson_reminder_sent enable row level security;

revoke all on table public.lesson_reminder_sent from anon, authenticated, public;
grant select, insert, delete on table public.lesson_reminder_sent to service_role;
