-- Deprecated. Do not run this legacy public-interactions migration.
-- supabase/private_membership.sql now creates/preserves likes and comments
-- with authenticated-member policies and admin-only liker identities.
select 'Run supabase/private_membership.sql instead.' as migration_notice;
