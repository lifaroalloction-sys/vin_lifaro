create table if not exists public.memory_likes (
  media_id uuid not null references public.media(id) on delete cascade,
  visitor_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (media_id, visitor_id)
);

create table if not exists public.memory_comments (
  id uuid primary key default gen_random_uuid(),
  media_id uuid not null references public.media(id) on delete cascade,
  author_name text not null default 'Guest' check (char_length(author_name) between 1 and 40),
  body text not null check (char_length(trim(body)) between 1 and 1000),
  created_at timestamptz not null default now()
);

create index if not exists memory_comments_media_created_idx
  on public.memory_comments (media_id, created_at);

alter table public.memory_likes enable row level security;
alter table public.memory_comments enable row level security;

grant select, insert, delete on public.memory_likes to anon, authenticated;
grant select, insert on public.memory_comments to anon, authenticated;
grant delete on public.memory_comments to authenticated;

drop policy if exists "public read memory likes" on public.memory_likes;
create policy "public read memory likes" on public.memory_likes
  for select to anon, authenticated using (true);

drop policy if exists "public add memory likes" on public.memory_likes;
create policy "public add memory likes" on public.memory_likes
  for insert to anon, authenticated with check (true);

drop policy if exists "public remove memory likes" on public.memory_likes;
create policy "public remove memory likes" on public.memory_likes
  for delete to anon, authenticated using (true);

drop policy if exists "public read memory comments" on public.memory_comments;
create policy "public read memory comments" on public.memory_comments
  for select to anon, authenticated using (true);

drop policy if exists "public add memory comments" on public.memory_comments;
create policy "public add memory comments" on public.memory_comments
  for insert to anon, authenticated
  with check (
    char_length(author_name) between 1 and 40
    and char_length(trim(body)) between 1 and 1000
  );

drop policy if exists "admin manage memory comments" on public.memory_comments;
create policy "admin manage memory comments" on public.memory_comments
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());
