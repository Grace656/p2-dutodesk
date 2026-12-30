-- Optional staff profile photos for Duty Desk.
-- Apply this file on project oumytsltiefyntjrhjww after review.
-- Do not apply from the pull request. The live site hides the photo
-- option until this migration is deployed.

-- ---------- avatar path on staff ----------
alter table public.staff_profiles
  add column if not exists avatar_path text;

alter table public.staff_profiles
  drop constraint if exists staff_profiles_avatar_path_ok;

alter table public.staff_profiles
  add constraint staff_profiles_avatar_path_ok check (
    avatar_path is null
    or avatar_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.jpg$'
  );

-- ---------- save or clear the signed-in staff member's photo path ----------
create or replace function public.set_own_avatar(p_path text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_role text;
  v_path text := nullif(btrim(coalesce(p_path, '')), '');
  v_prefix text;
begin
  if v_uid is null then
    raise exception 'You must be signed in.' using errcode = '42501';
  end if;
  select p.role into v_role
    from public.staff_profiles p
   where p.id = v_uid;
  if v_role is null then
    raise exception 'Only staff can set a profile photo.' using errcode = '42501';
  end if;
  if v_path is not null then
    v_prefix := v_uid::text || '/';
    if v_path !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.jpg$'
       or left(v_path, char_length(v_prefix)) <> v_prefix then
      raise exception 'That photo path is not valid.' using errcode = '22023';
    end if;
  end if;
  update public.staff_profiles
     set avatar_path = v_path
   where id = v_uid;
  return v_path;
end;
$$;

revoke all on function public.set_own_avatar(text) from public, anon;
grant execute on function public.set_own_avatar(text) to authenticated;

-- ---------- admins may clear another staff member's photo ----------
create or replace function public.admin_clear_avatar(p_staff_id uuid)
returns void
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
  if coalesce(v_role, '') not in ('admin', 'superadmin') then
    raise exception 'Only admins can remove another staff photo.' using errcode = '42501';
  end if;
  if p_staff_id is null then
    raise exception 'Choose a staff member.' using errcode = '22023';
  end if;
  update public.staff_profiles
     set avatar_path = null
   where id = p_staff_id;
end;
$$;

revoke all on function public.admin_clear_avatar(uuid) from public, anon;
grant execute on function public.admin_clear_avatar(uuid) to authenticated;

-- ---------- private avatars bucket ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'avatars',
  'avatars',
  false,
  307200,
  array['image/jpeg', 'image/webp']
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "staff read avatars" on storage.objects;
create policy "staff read avatars"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'avatars'
  and (select private.current_staff_role()) is not null
);

drop policy if exists "owner upload avatars" on storage.objects;
create policy "owner upload avatars"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'avatars'
  and (select private.current_staff_role()) is not null
  and (storage.foldername(name))[1] = (select auth.uid()::text)
  and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.jpg$'
);

drop policy if exists "owner update avatars" on storage.objects;
create policy "owner update avatars"
on storage.objects
for update
to authenticated
using (
  bucket_id = 'avatars'
  and (storage.foldername(name))[1] = (select auth.uid()::text)
)
with check (
  bucket_id = 'avatars'
  and (storage.foldername(name))[1] = (select auth.uid()::text)
);

drop policy if exists "owner delete avatars" on storage.objects;
create policy "owner delete avatars"
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'avatars'
  and (storage.foldername(name))[1] = (select auth.uid()::text)
  and (select private.current_staff_role()) is not null
);

drop policy if exists "admin delete avatars" on storage.objects;
create policy "admin delete avatars"
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'avatars'
  and (select private.current_staff_role()) in ('admin', 'superadmin')
);
