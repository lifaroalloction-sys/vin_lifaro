create table if not exists public.media (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references public.categories(id) on delete cascade,
  album_id uuid references public.albums(id) on delete set null,
  file_name text not null,
  description text not null default '',
  taken_on date,
  storage_path text not null unique,
  media_type text not null check (media_type in ('image', 'video')),
  mime_type text not null,
  created_at timestamptz not null default now()
);

alter table public.media add column if not exists category_id uuid references public.categories(id) on delete cascade;
update public.media as media
set category_id = albums.category_id
from public.albums as albums
where media.album_id = albums.id and media.category_id is null;
alter table public.media alter column category_id set not null;
alter table public.media alter column album_id drop not null;
alter table public.categories add column if not exists description text not null default '';
alter table public.albums add column if not exists icon text not null default '📁';
alter table public.media add column if not exists description text not null default '';
alter table public.media add column if not exists taken_on date;

create index if not exists media_category_created_idx on public.media (category_id, created_at desc);
alter table public.media enable row level security;

revoke all on public.media from anon, authenticated;
grant select on public.categories, public.media to authenticated;
grant select on public.albums to authenticated;
grant insert, update, delete on public.categories, public.albums, public.media to authenticated;

drop policy if exists "members read" on public.categories;
drop policy if exists "members read categories" on public.categories;
drop policy if exists "public read categories" on public.categories;
create policy "members read categories" on public.categories
  for select to authenticated using (public.is_member());

drop policy if exists "public read media" on public.media;
drop policy if exists "members read media" on public.media;
create policy "members read media" on public.media
  for select to authenticated using (public.is_member());

drop policy if exists "admin manage media" on public.media;
create policy "admin manage media" on public.media
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('memories', 'memories', false, 262144000, array['image/*', 'video/*'])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "public read memory files" on storage.objects;
drop policy if exists "members read memory files" on storage.objects;
create policy "members read memory files" on storage.objects
  for select to authenticated
  using (bucket_id = 'memories' and public.is_member());
revoke all on storage.objects from anon;
grant select on storage.objects to authenticated;

drop policy if exists "admin upload memory files" on storage.objects;
create policy "admin upload memory files" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'memories' and public.is_admin());

drop policy if exists "admin delete memory files" on storage.objects;
create policy "admin delete memory files" on storage.objects
  for delete to authenticated
  using (bucket_id = 'memories' and public.is_admin());