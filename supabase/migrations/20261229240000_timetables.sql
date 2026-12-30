-- Teaching and exam timetables for Duty Desk.
-- Apply this file on project oumytsltiefyntjrhjww after review.
-- Do not apply from the pull request.
-- Adds teacher codes, published timetables, lesson slots, exam papers and supervisors.
-- Any signed-in staff can read. Only admins and superadmins can write.

-- ---------- teacher codes on staff ----------
alter table public.staff_profiles
  add column if not exists teacher_code text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'staff_profiles_teacher_code_len'
      and conrelid = 'public.staff_profiles'::regclass
  ) then
    alter table public.staff_profiles
      add constraint staff_profiles_teacher_code_len
      check (
        teacher_code is null
        or (
          char_length(btrim(teacher_code)) between 1 and 8
          and teacher_code = btrim(teacher_code)
          and teacher_code ~ '^[A-Za-z0-9]+$'
        )
      );
  end if;
end $$;

create unique index if not exists staff_profiles_teacher_code_uidx
  on public.staff_profiles (teacher_code)
  where teacher_code is not null;

create or replace function private.normalize_teacher_code(p_code text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text := upper(btrim(coalesce(p_code, '')));
begin
  if v = '' then
    return null;
  end if;
  if v !~ '^[A-Z0-9]{1,8}$' then
    raise exception 'Teacher code must be 1 to 8 letters or digits.' using errcode = '22023';
  end if;
  return v;
end;
$$;

revoke all on function private.normalize_teacher_code(text) from public, anon, authenticated;

create or replace function public.set_own_teacher_code(p_code text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_role text;
  v_current text;
  v_code text;
begin
  if v_uid is null then
    raise exception 'You must be signed in.' using errcode = '42501';
  end if;
  select p.role, p.teacher_code into v_role, v_current
    from public.staff_profiles p
   where p.id = v_uid;
  if v_role is null then
    raise exception 'Only staff can set a teacher code.' using errcode = '42501';
  end if;
  if v_current is not null and v_role not in ('admin', 'superadmin') then
    raise exception 'Your teacher code is already set. Ask an admin to change it.' using errcode = '42501';
  end if;
  v_code := private.normalize_teacher_code(p_code);
  if v_code is null then
    raise exception 'Enter your teacher code.' using errcode = '22023';
  end if;
  update public.staff_profiles
     set teacher_code = v_code
   where id = v_uid;
  return v_code;
end;
$$;

revoke all on function public.set_own_teacher_code(text) from public, anon;
grant execute on function public.set_own_teacher_code(text) to authenticated;

create or replace function public.admin_set_teacher_code(p_staff_id uuid, p_code text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := (select private.current_staff_role());
  v_code text;
begin
  if v_role is null or v_role not in ('admin', 'superadmin') then
    raise exception 'Only admins can change a teacher code.' using errcode = '42501';
  end if;
  if p_staff_id is null then
    raise exception 'Choose a staff member.' using errcode = '22023';
  end if;
  v_code := private.normalize_teacher_code(p_code);
  update public.staff_profiles
     set teacher_code = v_code
   where id = p_staff_id;
  if not found then
    raise exception 'That staff member was not found.' using errcode = '22023';
  end if;
  return v_code;
end;
$$;

revoke all on function public.admin_set_teacher_code(uuid, text) from public, anon;
grant execute on function public.admin_set_teacher_code(uuid, text) to authenticated;

-- ---------- published timetables ----------
create table if not exists public.timetables (
  id uuid primary key default gen_random_uuid(),
  term_id text not null references public.terms (id),
  kind text not null,
  title text not null default '',
  date_start date,
  date_end date,
  subtitle text not null default '',
  note text not null default '',
  published_by uuid references public.staff_profiles (id),
  published_at timestamptz not null default now(),
  constraint timetables_kind_ok check (kind in ('olevel', 'alevel', 'exam')),
  constraint timetables_title_len check (char_length(title) <= 120),
  constraint timetables_subtitle_len check (char_length(subtitle) <= 160),
  constraint timetables_note_len check (char_length(note) <= 500),
  constraint timetables_dates_ok check (
    date_start is null or date_end is null or date_end >= date_start
  ),
  constraint timetables_term_kind_uidx unique (term_id, kind)
);

create index if not exists timetables_term_id_idx on public.timetables (term_id);
create index if not exists timetables_published_by_idx on public.timetables (published_by);

create table if not exists public.timetable_slots (
  id uuid primary key default gen_random_uuid(),
  timetable_id uuid not null references public.timetables (id) on delete cascade,
  day smallint not null,
  class_code text not null,
  period text not null,
  subject text not null default '',
  teacher_code text,
  subject_2 text not null default '',
  teacher_code_2 text,
  room text not null default '',
  raw_text text not null default '',
  constraint timetable_slots_day_ok check (day between 1 and 7),
  constraint timetable_slots_class_ok check (
    class_code in (
      '1S','1H','2S','2H','3S','3H','4S','4H',
      '5A','5M','5E1','5E2','6A','6M','6E1','6E2'
    )
  ),
  constraint timetable_slots_period_ok check (
    period in ('p1','p2','p3','p4','p5','night','winter')
  ),
  constraint timetable_slots_subject_len check (char_length(subject) <= 40),
  constraint timetable_slots_subject_2_len check (char_length(subject_2) <= 40),
  constraint timetable_slots_code_len check (
    teacher_code is null or char_length(teacher_code) between 1 and 8
  ),
  constraint timetable_slots_code_2_len check (
    teacher_code_2 is null or char_length(teacher_code_2) between 1 and 8
  ),
  constraint timetable_slots_room_len check (char_length(room) <= 40),
  constraint timetable_slots_raw_len check (char_length(raw_text) <= 80),
  constraint timetable_slots_cell_uidx unique (timetable_id, day, class_code, period)
);

create index if not exists timetable_slots_lookup_idx
  on public.timetable_slots (timetable_id, class_code, day, period);
create index if not exists timetable_slots_teacher_idx
  on public.timetable_slots (teacher_code);
create index if not exists timetable_slots_teacher_2_idx
  on public.timetable_slots (teacher_code_2);

create table if not exists public.exam_papers (
  id uuid primary key default gen_random_uuid(),
  timetable_id uuid not null references public.timetables (id) on delete cascade,
  exam_date date not null,
  session text not null,
  class_code text not null,
  papers text not null default '',
  sort_order integer not null default 0,
  constraint exam_papers_session_ok check (session in ('morning', 'afternoon', 'night')),
  constraint exam_papers_class_ok check (
    class_code in (
      'S1','S2','S3','S4','S5','S6',
      '1S','1H','2S','2H','3S','3H','4S','4H',
      '5A','5M','5E1','5E2','6A','6M','6E1','6E2'
    )
  ),
  constraint exam_papers_papers_len check (char_length(btrim(papers)) between 1 and 160),
  constraint exam_papers_sort_ok check (sort_order between 0 and 200),
  constraint exam_papers_row_uidx unique (timetable_id, exam_date, session, class_code)
);

create index if not exists exam_papers_lookup_idx
  on public.exam_papers (timetable_id, exam_date, session, sort_order);

create table if not exists public.exam_paper_supervisors (
  paper_id uuid not null references public.exam_papers (id) on delete cascade,
  staff_id uuid not null references public.staff_profiles (id) on delete cascade,
  primary key (paper_id, staff_id)
);

create index if not exists exam_paper_supervisors_staff_idx
  on public.exam_paper_supervisors (staff_id);

-- ---------- row level security ----------
alter table public.timetables enable row level security;
alter table public.timetable_slots enable row level security;
alter table public.exam_papers enable row level security;
alter table public.exam_paper_supervisors enable row level security;

revoke all on table public.timetables from anon, authenticated, public;
revoke all on table public.timetable_slots from anon, authenticated, public;
revoke all on table public.exam_papers from anon, authenticated, public;
revoke all on table public.exam_paper_supervisors from anon, authenticated, public;

grant select, insert, update, delete on table public.timetables to authenticated;
grant select, insert, update, delete on table public.timetable_slots to authenticated;
grant select, insert, update, delete on table public.exam_papers to authenticated;
grant select, insert, update, delete on table public.exam_paper_supervisors to authenticated;
grant select, insert, update, delete on table public.timetables to service_role;
grant select, insert, update, delete on table public.timetable_slots to service_role;
grant select, insert, update, delete on table public.exam_papers to service_role;
grant select, insert, update, delete on table public.exam_paper_supervisors to service_role;

drop policy if exists "staff read timetables" on public.timetables;
create policy "staff read timetables"
on public.timetables
for select
to authenticated
using ((select private.current_staff_role()) is not null);

drop policy if exists "admins write timetables" on public.timetables;
create policy "admins write timetables"
on public.timetables
for all
to authenticated
using ((select private.current_staff_role()) in ('admin', 'superadmin'))
with check ((select private.current_staff_role()) in ('admin', 'superadmin'));

drop policy if exists "staff read timetable slots" on public.timetable_slots;
create policy "staff read timetable slots"
on public.timetable_slots
for select
to authenticated
using ((select private.current_staff_role()) is not null);

drop policy if exists "admins write timetable slots" on public.timetable_slots;
create policy "admins write timetable slots"
on public.timetable_slots
for all
to authenticated
using ((select private.current_staff_role()) in ('admin', 'superadmin'))
with check ((select private.current_staff_role()) in ('admin', 'superadmin'));

drop policy if exists "staff read exam papers" on public.exam_papers;
create policy "staff read exam papers"
on public.exam_papers
for select
to authenticated
using ((select private.current_staff_role()) is not null);

drop policy if exists "admins write exam papers" on public.exam_papers;
create policy "admins write exam papers"
on public.exam_papers
for all
to authenticated
using ((select private.current_staff_role()) in ('admin', 'superadmin'))
with check ((select private.current_staff_role()) in ('admin', 'superadmin'));

drop policy if exists "staff read exam supervisors" on public.exam_paper_supervisors;
create policy "staff read exam supervisors"
on public.exam_paper_supervisors
for select
to authenticated
using ((select private.current_staff_role()) is not null);

drop policy if exists "admins write exam supervisors" on public.exam_paper_supervisors;
create policy "admins write exam supervisors"
on public.exam_paper_supervisors
for all
to authenticated
using ((select private.current_staff_role()) in ('admin', 'superadmin'))
with check ((select private.current_staff_role()) in ('admin', 'superadmin'));

-- Atomic replace of one term + kind. Admins only.
create or replace function public.publish_timetable(
  p_term_id text,
  p_kind text,
  p_title text,
  p_date_start date,
  p_date_end date,
  p_subtitle text,
  p_note text,
  p_slots jsonb,
  p_papers jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := (select private.current_staff_role());
  v_uid uuid := (select auth.uid());
  v_id uuid;
  v_slot jsonb;
  v_paper jsonb;
  v_paper_id uuid;
  v_staff uuid;
  v_i integer := 0;
begin
  if v_uid is null or v_role is null or v_role not in ('admin', 'superadmin') then
    raise exception 'Only admins can publish a timetable.' using errcode = '42501';
  end if;
  if p_term_id is null or char_length(p_term_id) < 4 or char_length(p_term_id) > 16 then
    raise exception 'Choose a term.' using errcode = '22023';
  end if;
  if p_kind not in ('olevel', 'alevel', 'exam') then
    raise exception 'Choose a timetable type.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.terms t where t.id = p_term_id) then
    raise exception 'That term is not on the school server.' using errcode = '22023';
  end if;

  delete from public.timetables
   where term_id = p_term_id and kind = p_kind;

  insert into public.timetables (
    term_id, kind, title, date_start, date_end, subtitle, note, published_by, published_at
  ) values (
    p_term_id,
    p_kind,
    left(btrim(coalesce(p_title, '')), 120),
    p_date_start,
    p_date_end,
    left(btrim(coalesce(p_subtitle, '')), 160),
    left(btrim(coalesce(p_note, '')), 500),
    v_uid,
    now()
  )
  returning id into v_id;

  if p_kind in ('olevel', 'alevel') then
    if p_slots is null or jsonb_typeof(p_slots) <> 'array' then
      raise exception 'Add the lesson cells before publishing.' using errcode = '22023';
    end if;
    for v_slot in select value from jsonb_array_elements(p_slots)
    loop
      insert into public.timetable_slots (
        timetable_id, day, class_code, period, subject, teacher_code,
        subject_2, teacher_code_2, room, raw_text
      ) values (
        v_id,
        (v_slot->>'day')::smallint,
        v_slot->>'class_code',
        v_slot->>'period',
        left(btrim(coalesce(v_slot->>'subject', '')), 40),
        nullif(left(upper(btrim(coalesce(v_slot->>'teacher_code', ''))), 8), ''),
        left(btrim(coalesce(v_slot->>'subject_2', '')), 40),
        nullif(left(upper(btrim(coalesce(v_slot->>'teacher_code_2', ''))), 8), ''),
        left(btrim(coalesce(v_slot->>'room', '')), 40),
        left(btrim(coalesce(v_slot->>'raw_text', '')), 80)
      );
    end loop;
  else
    if p_papers is null or jsonb_typeof(p_papers) <> 'array' then
      raise exception 'Add the exam papers before publishing.' using errcode = '22023';
    end if;
    for v_paper in select value from jsonb_array_elements(p_papers)
    loop
      if btrim(coalesce(v_paper->>'papers', '')) = '' then
        continue;
      end if;
      insert into public.exam_papers (
        timetable_id, exam_date, session, class_code, papers, sort_order
      ) values (
        v_id,
        (v_paper->>'exam_date')::date,
        v_paper->>'session',
        v_paper->>'class_code',
        left(btrim(v_paper->>'papers'), 160),
        coalesce((v_paper->>'sort_order')::integer, v_i)
      )
      returning id into v_paper_id;
      v_i := v_i + 1;
      if v_paper ? 'supervisors' and jsonb_typeof(v_paper->'supervisors') = 'array' then
        for v_staff in
          select (jsonb_array_elements_text(v_paper->'supervisors'))::uuid
        loop
          insert into public.exam_paper_supervisors (paper_id, staff_id)
          values (v_paper_id, v_staff)
          on conflict do nothing;
        end loop;
      end if;
    end loop;
  end if;

  return v_id;
end;
$$;

revoke all on function public.publish_timetable(text, text, text, date, date, text, text, jsonb, jsonb) from public, anon;
grant execute on function public.publish_timetable(text, text, text, date, date, text, text, jsonb, jsonb) to authenticated;
