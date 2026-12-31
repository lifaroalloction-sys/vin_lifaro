# My Memories

Public, shared memories archive. Anyone can view categories and posts without signing in. Approved members can sign in to see likes/comments and interact; the admin manages posts, categories, approved email addresses, and access requests. Built with React + Vite and Supabase; hosted on GitHub Pages.

## 1. Configure Supabase

1. Create a Supabase project.
2. In SQL Editor, run `supabase/schema.sql` to create the administrator, member allowlist, collections, and albums. The administrator email is set in that file.
3. Run `supabase/media_uploads.sql` to create the media table with direct category links and a public storage bucket. Existing posts are mapped from their albums to the parent category. The bucket allows files up to 250 MB; set Storage > Settings > Global file size limit to at least 250 MB. Supabase Free projects have a hard 50 MB global limit, so larger uploads require Pro or higher.
4. Run `supabase/private_membership.sql`. This creates member profiles and access requests, migrates existing interactions, enables public archive reads, and keeps likes/comments and management actions limited to approved signed-in members/admins. For an existing installation, run it once after the earlier setup scripts; existing anonymous likes remain stored without an attributed member identity.
5. In Authentication > Users, create `vinothkumar6381650856@gmail.com` with a new password and confirm the account if prompted. Create it from the dashboard, not through the public signup form. The email is already allowlisted as the administrator.
6. Under Settings > API, copy the Project URL and publishable (or legacy anon public) key.

The deprecated `supabase/public_read_access.sql` and `supabase/social_interactions.sql` scripts are superseded by `private_membership.sql`; do not use them for a new setup.

Visitors can browse the archive without an account. Sign in from Profile to see likes/comments; after an explicit sign-out, the sign-in page appears until the next successful sign-in. Accounts can be created only with an admin-approved email. Anyone can submit an access request from Profile; the administrator can approve it, add an email, and edit or delete categories there. Categories contain posts directly; the old albums remain only as a compatibility layer for existing rows. Email confirmation may need to be enabled in Supabase Authentication settings.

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

Categories and media metadata plus the `memories` Storage bucket are intentionally public and readable by anyone. Likes/comments and management operations remain protected by row-level security. Members see their own liker identity; only the admin can view all liker identities, manage approved emails, and edit/delete categories and posts. Never commit service-role credentials or passwords.
