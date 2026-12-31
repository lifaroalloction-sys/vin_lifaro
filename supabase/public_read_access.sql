-- Deprecated. This compatibility script removes legacy anonymous archive access.
revoke all on table public.categories, public.albums, public.media from anon;

drop policy if exists "public read categories" on public.categories;
drop policy if exists "public read albums" on public.albums;
drop policy if exists "public read media" on public.media;
update storage.buckets set public = false where id = 'memories';
drop policy if exists "public read memory files" on storage.objects;
revoke all on storage.objects from anon;

revoke execute on function public.email_allowed(text) from anon;
