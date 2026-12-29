-- Duty log: Seen receipts, chat/note attachments, private storage.
-- Apply this file on project oumytsltiefyntjrhjww after review.
-- Do not apply from the pull request. The live site hides Seen and
-- attachments until this migration is deployed.
--
-- Read receipts use one last_read_at row per staff member per
-- term / week / shift. That scales better than a row per message:
-- opening the chat upserts a single row, and "Seen by N" is anyone
-- whose last_read_at is at or after that message.

-- ---------- attachment columns (nullable; existing rows stay valid) ----------
alter table public.duty_chat
  add column if not exists attachment_path text,
  add column if not exists attachment_name text,
  add column if not exists attachment_type text,
  add column if not exists attachment_size integer;

alter table public.duty_notes
  add column if not exists attachment_path text,
  add column if not exists attachment_name text,
  add column if not exists attachment_type text,
  add column if not exists attachment_size integer;

alter table public.duty_chat
  drop constraint if exists duty_chat_attachment_ok,
  drop constraint if exists duty_chat_attachment_path_ok,
  drop constraint if exists duty_chat_attachment_name_len,
  drop constraint if exists duty_chat_attachment_type_ok,
  drop constraint if exists duty_chat_attachment_size_ok;

alter table public.duty_chat
  add constraint duty_chat_attachment_ok check (
    (attachment_path is null and attachment_name is null and attachment_type is null and attachment_size is null)
    or (
      attachment_path is not null
      and attachment_name is not null
      and attachment_type is not null
      and attachment_size is not null
    )
  ),
  add constraint duty_chat_attachment_path_ok check (
    attachment_path is null
    or attachment_path ~ '^[A-Za-z0-9._-]{1,32}/[A-Za-z0-9._-]{1,64}/(day|night)/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(jpg|jpeg|png|webp|gif|pdf)$'
  ),
  add constraint duty_chat_attachment_name_len check (
    attachment_name is null or char_length(btrim(attachment_name)) between 1 and 180
  ),
  add constraint duty_chat_attachment_type_ok check (
    attachment_type is null
    or attachment_type in ('image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf')
  ),
  add constraint duty_chat_attachment_size_ok check (
    attachment_size is null or (attachment_size between 1 and 10485760)
  );

alter table public.duty_notes
  drop constraint if exists duty_notes_attachment_ok,
  drop constraint if exists duty_notes_attachment_path_ok,
  drop constraint if exists duty_notes_attachment_name_len,
  drop constraint if exists duty_notes_attachment_type_ok,
  drop constraint if exists duty_notes_attachment_size_ok;

alter table public.duty_notes
  add constraint duty_notes_attachment_ok check (
    (attachment_path is null and attachment_name is null and attachment_type is null and attachment_size is null)
    or (
      attachment_path is not null
      and attachment_name is not null
      and attachment_type is not null
      and attachment_size is not null
    )
  ),
  add constraint duty_notes_attachment_path_ok check (
    attachment_path is null
    or attachment_path ~ '^[A-Za-z0-9._-]{1,32}/[A-Za-z0-9._-]{1,64}/(day|night)/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(jpg|jpeg|png|webp|gif|pdf)$'
  ),
  add constraint duty_notes_attachment_name_len check (
    attachment_name is null or char_length(btrim(attachment_name)) between 1 and 180
  ),
  add constraint duty_notes_attachment_type_ok check (
    attachment_type is null
    or attachment_type in ('image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf')
  ),
  add constraint duty_notes_attachment_size_ok check (
    attachment_size is null or (attachment_size between 1 and 10485760)
  );

-- Chat body may be empty when the message is only an attachment.
alter table public.duty_chat drop constraint if exists duty_chat_body_len;
alter table public.duty_chat
  add constraint duty_chat_body_len check (
    char_length(btrim(body)) between 0 and 500
    and (
      char_length(btrim(body)) >= 1
      or attachment_path is not null
    )
  );

-- ---------- Seen: last read per person per room ----------
create table if not exists public.duty_chat_reads (
  term_id text not null,
  week_id text not null,
  shift text not null,
  user_id uuid not null references public.staff_profiles (id) on delete cascade,
  last_read_at timestamptz not null default now(),
  primary key (term_id, week_id, shift, user_id),
  constraint duty_chat_reads_shift_ok check (shift in ('day', 'night')),
  constraint duty_chat_reads_ids_len check (
    char_length(term_id) between 1 and 32
    and char_length(week_id) between 1 and 64
  )
);

create index if not exists duty_chat_reads_user_id_idx on public.duty_chat_reads (user_id);
create index if not exists duty_chat_reads_room_idx on public.duty_chat_reads (term_id, week_id, shift, last_read_at desc);

alter table public.duty_chat_reads enable row level security;

revoke all on table public.duty_chat_reads from anon, authenticated, public;
grant select, insert, update on table public.duty_chat_reads to authenticated;
grant select, insert, update, delete on table public.duty_chat_reads to service_role;

drop policy if exists "staff read duty chat reads" on public.duty_chat_reads;
create policy "staff read duty chat reads"
on public.duty_chat_reads
for select
to authenticated
using (
  (select private.current_staff_role()) is not null
);

drop policy if exists "staff insert own duty chat reads" on public.duty_chat_reads;
create policy "staff insert own duty chat reads"
on public.duty_chat_reads
for insert
to authenticated
with check (
  user_id = (select auth.uid())
  and (select private.current_staff_role()) is not null
);

drop policy if exists "staff update own duty chat reads" on public.duty_chat_reads;
create policy "staff update own duty chat reads"
on public.duty_chat_reads
for update
to authenticated
using (
  user_id = (select auth.uid())
  and (select private.current_staff_role()) is not null
)
with check (
  user_id = (select auth.uid())
  and (select private.current_staff_role()) is not null
);

-- Live Seen updates. Safe if the table is already in the publication.
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'duty_chat_reads'
  ) then
    execute 'alter publication supabase_realtime add table public.duty_chat_reads';
  end if;
exception
  when undefined_object then
    null;
end $$;

-- ---------- private attachment bucket ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'duty-attachments',
  'duty-attachments',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf']
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "staff upload duty attachments" on storage.objects;
create policy "staff upload duty attachments"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'duty-attachments'
  and (select private.current_staff_role()) is not null
  and name ~ '^[A-Za-z0-9._-]{1,32}/[A-Za-z0-9._-]{1,64}/(day|night)/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(jpg|jpeg|png|webp|gif|pdf)$'
);

drop policy if exists "staff read duty attachments" on storage.objects;
create policy "staff read duty attachments"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'duty-attachments'
  and (select private.current_staff_role()) is not null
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
);
