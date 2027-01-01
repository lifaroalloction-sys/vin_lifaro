# My Memories

Private, shared memories archive. Visitors must sign in with an administrator-approved account before they can view categories or posts. Approved members can interact with likes/comments; the admin manages posts, categories, approved email addresses, and access requests. Built with React + Vite and Supabase; hosted on GitHub Pages.

## 1. Configure Supabase

1. Create a Supabase project.
2. In SQL Editor, run `supabase/schema.sql` to create the administrator, member allowlist, collections, and albums. The administrator email is set in that file.
3. Run `supabase/media_uploads.sql` to create the media table with direct category links and a private storage bucket. Existing posts are mapped from their albums to the parent category. The bucket allows files up to 250 MB; set Storage > Settings > Global file size limit to at least 250 MB. Supabase Free projects have a hard 50 MB global limit, so larger uploads require Pro or higher.
4. Run `supabase/private_membership.sql`. This creates member profiles, access requests, and login history, migrates existing interactions, and limits archive reads and management actions to approved signed-in members/admins. It checks user approval before password sign-in and records pending requests for unapproved emails. For an existing installation, rerun the updated script after changes; rerun `media_uploads.sql` too if removing previously granted public access.
5. In Authentication > Users, create `vinothkumar6381650856@gmail.com` with a new password and confirm the account if prompted. The email is already allowlisted as the administrator.
6. Deploy the password-provisioning Edge Function once. Install/use the Supabase CLI, run `npx supabase init` if this repository has no `supabase/config.toml`, then run `npx supabase login`, `npx supabase link --project-ref <project-ref>`, and `npx supabase functions deploy admin-provision-user`. The function uses server-side Supabase keys provided by the Edge Function runtime; never put a service-role/secret key in the app or GitHub Pages variables.
7. Under Settings > API, copy the Project URL and publishable (or legacy anon public) key.

The deprecated `supabase/public_read_access.sql` and `supabase/social_interactions.sql` scripts are superseded by `private_membership.sql`; do not use them for a new setup.

Visitors must sign in before viewing the archive. Admin Profile’s Approved users form adds the approved email and creates its Auth account. Each approved member also has a Change password action in their row. Share passwords privately; no OTP or sign-in email is sent. These controls call the admin-only `admin-provision-user` Edge Function, which validates the admin session and keeps privileged keys server-side. Unapproved emails are recorded as pending requests and cannot sign in. The Admin Profile shows the 50 most recent successful sign-ins and storage used/remaining. Storage remaining is estimated against the 1 GiB Supabase Free file-storage quota; update the quota constant in `archive_storage_usage()` in the SQL script if the project plan changes. Categories contain posts directly; the old albums remain only as a compatibility layer for existing rows.

## 2. Run locally

    cp .env.example .env
    npm install
    npm run dev

## 3. Deploy to GitHub Pages

1. Add `VITE_SUPABASE_URL` as a repository variable and `VITE_SUPABASE_ANON_KEY` as a repository secret under Settings > Secrets and variables > Actions.
2. Select GitHub Actions as the Pages deployment source.
3. Push to `main` or run the Deploy to GitHub Pages workflow.
4. In Supabase Authentication > URL Configuration, set the Site URL to `https://lifaroalloction-sys.github.io/vin_lifaro/` and add it to the allowed redirect URLs.

## Security notes

Categories, media metadata, and the `memories` Storage bucket are readable only by approved signed-in members. Likes/comments and management operations are protected by row-level security. Members see their own liker identity; only the admin can view all liker identities, login history, storage usage, manage approved users, and edit/delete categories and posts. Never commit service-role credentials or passwords.
