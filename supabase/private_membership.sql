-- Run after schema.sql and media_uploads.sql.
-- This migration restricts archive reads and interactions to approved members.

alter table public.viewers add column if not exists display_name text;
update public.viewers
set display_name = 'Approved member'
where display_name is null or length(trim(display_name)) = 0;
alter table public.viewers alter column display_name set default 'Approved member';
alter table public.viewers alter column display_name set not null;

create table if not exists public.member_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  display_name text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.access_requests (
  id uuid primary key default gen_random_uuid(),
  display_name text not null check (char_length(trim(display_name)) between 1 and 80),
  email text not null,
  message text check (message is null or char_length(message) <= 500),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now()
);

create unique index if not exists access_requests_one_pending_per_email
  on public.access_requests (lower(email))
  where status = 'pending';

create table if not exists public.member_login_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  user_email text not null,
  user_name text not null,
  logged_in_at timestamptz not null default now()
);

create index if not exists member_login_history_logged_in_idx
  on public.member_login_history (logged_in_at desc);

create or replace function public.normalize_approved_email()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.email := lower(trim(new.email));
  if tg_table_name = 'access_requests' then
    new.display_name := trim(new.display_name);
  end if;
  return new;
end
$$;

drop trigger if exists normalize_viewer_email on public.viewers;
create trigger normalize_viewer_email
before insert or update of email on public.viewers
for each row execute function public.normalize_approved_email();

drop trigger if exists normalize_access_request_email on public.access_requests;
create trigger normalize_access_request_email
before insert or update of email on public.access_requests
for each row execute function public.normalize_approved_email();

create or replace function public.is_admin()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from public.admins
    where lower(trim(email)) = lower(trim(auth.jwt() ->> 'email'))
  )
$$;

create or replace function public.is_member()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select public.is_admin()
    or exists (
      select 1 from public.viewers
      where lower(trim(email)) = lower(trim(auth.jwt() ->> 'email'))
    )
$$;

create or replace function public.email_allowed(e text)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (select 1 from public.admins where lower(trim(email)) = lower(trim(e)))
    or exists (select 1 from public.viewers where lower(trim(email)) = lower(trim(e)))
$$;

create or replace function public.prepare_member_sign_in(p_display_name text, p_email text)
returns boolean
language plpgsql security definer
set search_path = public
as $$
declare
  v_display_name text := trim(coalesce(p_display_name, ''));
  v_email text := lower(trim(coalesce(p_email, '')));
begin
  if char_length(v_display_name) not between 1 and 80
    or char_length(v_email) not between 3 and 320 then
    raise exception 'A name and valid email are required';
  end if;

  if public.email_allowed(v_email) then
    update public.access_requests
    set status = 'approved'
    where lower(trim(email)) = v_email and status = 'pending';
    return true;
  end if;

  insert into public.access_requests (display_name, email, status)
  values (v_display_name, v_email, 'pending')
  on conflict (lower(email)) where status = 'pending' do nothing;

  return false;
end
$$;

create or replace function public.record_member_login()
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_email text := lower(trim(auth.jwt() ->> 'email'));
  v_name text;
begin
  if auth.uid() is null or not public.is_member() then
    raise exception 'Approved membership is required';
  end if;

  select coalesce(
    (select profile.display_name from public.member_profiles as profile where profile.user_id = auth.uid()),
    (select viewer.display_name from public.viewers as viewer where lower(trim(viewer.email)) = v_email),
    case when public.is_admin() then 'Administrator' else v_email end
  ) into v_name;

  insert into public.member_login_history (user_id, user_email, user_name)
  values (auth.uid(), v_email, v_name);
end
$$;

revoke all on function public.email_allowed(text) from public, anon, authenticated;
revoke all on function public.prepare_member_sign_in(text, text) from public, anon, authenticated;
grant execute on function public.prepare_member_sign_in(text, text) to anon, authenticated;
revoke all on function public.record_member_login() from public, anon;
grant execute on function public.record_member_login() to authenticated;
revoke all on function public.is_admin(), public.is_member() from public, anon;
grant execute on function public.is_admin(), public.is_member() to authenticated;

create or replace function public.require_approved_signup()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if new.email is null or not public.email_allowed(new.email) then
    raise exception 'This email is not approved to create an account';
  end if;
  return new;
end
$$;

drop trigger if exists require_approved_email_signup on auth.users;
create trigger require_approved_email_signup
before insert on auth.users
for each row execute function public.require_approved_signup();

create or replace function public.register_member(p_display_name text default '')
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_email text := lower(auth.jwt() ->> 'email');
  v_display_name text;
begin
  if auth.uid() is null or not public.email_allowed(v_email) then
    raise exception 'This email is not approved to access the archive';
  end if;

  if public.is_admin() then
    v_display_name := coalesce(nullif(trim(p_display_name), ''), 'Administrator');
  else
    select display_name into v_display_name
    from public.viewers
    where email = v_email;
  end if;

  insert into public.member_profiles (user_id, email, display_name)
  values (auth.uid(), v_email, coalesce(v_display_name, 'Approved member'))
  on conflict (user_id) do update
  set email = excluded.email, display_name = excluded.display_name;
end
$$;

revoke all on function public.register_member(text) from public, anon;
grant execute on function public.register_member(text) to authenticated;
revoke all on function public.require_approved_signup() from public, anon, authenticated;
revoke all on function public.normalize_approved_email() from public, anon, authenticated;

alter table public.member_profiles enable row level security;
drop policy if exists "members read own profile" on public.member_profiles;
drop policy if exists "admin read member profiles" on public.member_profiles;
create policy "members read own profile" on public.member_profiles
  for select to authenticated
  using (user_id = auth.uid() and public.is_member());
create policy "admin read member profiles" on public.member_profiles
  for select to authenticated
  using (public.is_admin());
revoke all on public.member_profiles from anon, authenticated;
grant select on public.member_profiles to authenticated;

alter table public.member_login_history enable row level security;
drop policy if exists "admin read login history" on public.member_login_history;
create policy "admin read login history" on public.member_login_history
  for select to authenticated using (public.is_admin());
revoke all on public.member_login_history from anon, authenticated;
grant select on public.member_login_history to authenticated;

alter table public.viewers enable row level security;
drop policy if exists "admin manage viewers" on public.viewers;
create policy "admin manage viewers" on public.viewers
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());
revoke all on public.viewers from anon, authenticated;
grant select, insert, update, delete on public.viewers to authenticated;

alter table public.access_requests enable row level security;
drop policy if exists "submit access request" on public.access_requests;
drop policy if exists "admin manage access requests" on public.access_requests;
create policy "submit access request" on public.access_requests
  for insert to anon, authenticated
  with check (
    status = 'pending'
    and char_length(trim(display_name)) between 1 and 80
    and char_length(trim(email)) between 3 and 320
  );
create policy "admin manage access requests" on public.access_requests
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());
revoke all on public.access_requests from anon, authenticated;
grant insert on public.access_requests to anon, authenticated;
grant select, update, delete on public.access_requests to authenticated;

create table if not exists public.memory_likes (
  id uuid primary key default gen_random_uuid(),
  media_id uuid not null references public.media(id) on delete cascade,
  visitor_id uuid,
  user_id uuid references auth.users(id) on delete cascade,
  user_name text,
  user_email text,
  created_at timestamptz not null default now()
);

create table if not exists public.memory_comments (
  id uuid primary key default gen_random_uuid(),
  media_id uuid not null references public.media(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  author_name text not null default 'Member',
  body text not null check (char_length(trim(body)) between 1 and 1000),
  created_at timestamptz not null default now()
);

alter table public.categories add column if not exists description text not null default '';
alter table public.media add column if not exists category_id uuid references public.categories(id) on delete cascade;
update public.media as media
set category_id = albums.category_id
from public.albums as albums
where media.album_id = albums.id and media.category_id is null;
alter table public.media alter column category_id set not null;
alter table public.media alter column album_id drop not null;
create index if not exists media_category_created_idx
  on public.media (category_id, created_at desc);

drop policy if exists "members read" on public.categories;
drop policy if exists "members read categories" on public.categories;
drop policy if exists "public read categories" on public.categories;
drop policy if exists "admin write" on public.categories;
drop policy if exists "admin manage categories" on public.categories;
create policy "members read categories" on public.categories
  for select to authenticated using (public.is_member());
create policy "admin manage categories" on public.categories
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.categories from anon, authenticated;
grant select on public.categories to authenticated;
grant insert, update, delete on public.categories to authenticated;

drop policy if exists "members read" on public.albums;
drop policy if exists "members read albums" on public.albums;
drop policy if exists "public read albums" on public.albums;
drop policy if exists "admin write" on public.albums;
drop policy if exists "admin manage albums" on public.albums;
create policy "members read albums" on public.albums
  for select to authenticated using (public.is_member());
create policy "admin manage albums" on public.albums
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.albums from anon, authenticated;
grant select on public.albums to authenticated;
grant insert, update, delete on public.albums to authenticated;

alter table public.media enable row level security;
drop policy if exists "public read media" on public.media;
drop policy if exists "members read media" on public.media;
drop policy if exists "admin manage media" on public.media;
create policy "members read media" on public.media
  for select to authenticated using (public.is_member());
create policy "admin manage media" on public.media
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.media from anon, authenticated;
grant select on public.media to authenticated;
grant insert, update, delete on public.media to authenticated;

alter table public.memory_likes add column if not exists id uuid;
update public.memory_likes set id = gen_random_uuid() where id is null;
alter table public.memory_likes alter column id set default gen_random_uuid();
alter table public.memory_likes alter column id set not null;
alter table public.memory_likes drop constraint if exists memory_likes_pkey;
alter table public.memory_likes alter column visitor_id drop not null;
alter table public.memory_likes add column if not exists user_id uuid references auth.users(id) on delete cascade;
alter table public.memory_likes add column if not exists user_name text;
alter table public.memory_likes add column if not exists user_email text;
alter table public.memory_likes add constraint memory_likes_pkey primary key (id);
create unique index if not exists memory_likes_visitor_unique
  on public.memory_likes (media_id, visitor_id)
  where visitor_id is not null;
create unique index if not exists memory_likes_member_unique
  on public.memory_likes (media_id, user_id)
  where user_id is not null;

create or replace function public.set_member_like_identity()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if auth.uid() is null or new.user_id is distinct from auth.uid() then
    raise exception 'A member can only like as their signed-in account';
  end if;
  select display_name, email into new.user_name, new.user_email
  from public.member_profiles
  where user_id = auth.uid();
  if new.user_email is null then
    raise exception 'Member profile is not registered';
  end if;
  new.visitor_id := null;
  return new;
end
$$;

drop trigger if exists set_member_like_identity on public.memory_likes;
create trigger set_member_like_identity
before insert on public.memory_likes
for each row when (new.user_id is not null)
execute function public.set_member_like_identity();
revoke all on function public.set_member_like_identity() from public, anon, authenticated;

alter table public.memory_likes enable row level security;
drop policy if exists "public read memory likes" on public.memory_likes;
drop policy if exists "public add memory likes" on public.memory_likes;
drop policy if exists "public remove memory likes" on public.memory_likes;
drop policy if exists "members read own likes" on public.memory_likes;
drop policy if exists "admin read all likes" on public.memory_likes;
drop policy if exists "members add own likes" on public.memory_likes;
drop policy if exists "members remove own likes" on public.memory_likes;
create policy "members read own likes" on public.memory_likes
  for select to authenticated
  using (public.is_member() and user_id = auth.uid());
create policy "admin read all likes" on public.memory_likes
  for select to authenticated using (public.is_admin());
create policy "members add own likes" on public.memory_likes
  for insert to authenticated
  with check (public.is_member() and user_id = auth.uid());
create policy "members remove own likes" on public.memory_likes
  for delete to authenticated
  using (public.is_member() and user_id = auth.uid());
revoke all on public.memory_likes from anon, authenticated;
grant select, insert, delete on public.memory_likes to authenticated;

create or replace function public.memory_like_counts()
returns table (media_id uuid, like_count bigint)
language plpgsql stable security definer
set search_path = public
as $$
begin
  if not public.is_member() then
    raise exception 'Approved membership is required';
  end if;
  return query
    select media.id, count(likes.id)::bigint
    from public.media
    left join public.memory_likes as likes on likes.media_id = media.id
    group by media.id;
end
$$;
revoke all on function public.memory_like_counts() from public, anon;
grant execute on function public.memory_like_counts() to authenticated;

alter table public.memory_comments add column if not exists user_id uuid references auth.users(id) on delete set null;
alter table public.memory_comments drop constraint if exists memory_comments_author_name_check;
alter table public.memory_comments add constraint memory_comments_author_name_check
  check (char_length(author_name) between 1 and 80);

create or replace function public.set_member_comment_identity()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if auth.uid() is null or new.user_id is distinct from auth.uid() then
    raise exception 'A comment must belong to the signed-in member';
  end if;
  select display_name into new.author_name
  from public.member_profiles
  where user_id = auth.uid();
  if new.author_name is null then
    raise exception 'Member profile is not registered';
  end if;
  return new;
end
$$;

drop trigger if exists set_member_comment_identity on public.memory_comments;
create trigger set_member_comment_identity
before insert on public.memory_comments
for each row when (new.user_id is not null)
execute function public.set_member_comment_identity();
revoke all on function public.set_member_comment_identity() from public, anon, authenticated;

alter table public.memory_comments enable row level security;
drop policy if exists "public read memory comments" on public.memory_comments;
drop policy if exists "public add memory comments" on public.memory_comments;
drop policy if exists "admin manage memory comments" on public.memory_comments;
drop policy if exists "members read memory comments" on public.memory_comments;
drop policy if exists "members add memory comments" on public.memory_comments;
drop policy if exists "admin manage memory comments" on public.memory_comments;
create policy "members read memory comments" on public.memory_comments
  for select to authenticated using (public.is_member());
create policy "members add memory comments" on public.memory_comments
  for insert to authenticated
  with check (
    public.is_member()
    and user_id = auth.uid()
    and char_length(trim(body)) between 1 and 1000
  );
create policy "admin manage memory comments" on public.memory_comments
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.memory_comments from anon, authenticated;
grant select, insert, delete on public.memory_comments to authenticated;

update storage.buckets
set public = false
where id = 'memories';

drop policy if exists "public read memory files" on storage.objects;
drop policy if exists "members read memory files" on storage.objects;
create policy "members read memory files" on storage.objects
  for select to authenticated
  using (bucket_id = 'memories' and public.is_member());
revoke all on storage.objects from anon;
grant select on storage.objects to authenticated;

create or replace function public.archive_storage_usage()
returns table (used_bytes bigint, quota_bytes bigint)
language plpgsql stable security definer
set search_path = public, storage
as $$
begin
  if not public.is_admin() then
    raise exception 'Administrator access is required';
  end if;

  return query
    select coalesce(sum(
      case
        when objects.metadata ->> 'size' ~ '^[0-9]+$' then (objects.metadata ->> 'size')::bigint
        else 0
      end
    ), 0)::bigint, 1073741824::bigint
    from storage.objects as objects
    where objects.bucket_id = 'memories';
end
$$;
revoke all on function public.archive_storage_usage() from public, anon;
grant execute on function public.archive_storage_usage() to authenticated;
