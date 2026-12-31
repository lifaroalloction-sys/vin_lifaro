-- Deprecated. This compatibility script now removes legacy anonymous reads.
revoke all on table public.categories, public.albums from anon;

drop policy if exists "public read categories" on public.categories;
drop policy if exists "public read albums" on public.albums;

revoke execute on function public.email_allowed(text) from anon;
