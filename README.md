# My Memories

Private, shared memories archive. Visitors must sign in with an administrator-approved account before they can view categories or posts. Approved members can interact with likes/comments; the admin manages posts, categories, approved email addresses, and access requests. Built with React + Vite and Supabase; hosted on GitHub Pages.

## 1. Configure Supabase

1. Create a Supabase project.
2. In SQL Editor, run `supabase/schema.sql` to create the administrator, member allowlist, collections, and albums. The administrator email is set in that file.
3. Run `supabase/media_uploads.sql` to create the media table with direct category links and a private storage bucket. Existing posts are mapped from their albums to the parent category. The bucket allows files up to 250 MB; set Storage > Settings > Global file size limit to at least 250 MB. Supabase Free projects have a hard 50 MB global limit, so larger uploads require Pro or higher.
4. Run `supabase/private_membership.sql`. This creates member profiles and access requests, migrates existing interactions, and limits archive reads and management actions to approved signed-in members/admins. For an existing installation, run both `media_uploads.sql` and `private_membership.sql` again to remove previously granted public access; existing anonymous likes remain stored without an attributed member identity.
5. In Authentication > Users, create `vinothkumar6381650856@gmail.com` with a new password and confirm the account if prompted. Create it from the dashboard, not through the public signup form. The email is already allowlisted as the administrator.
6. Under Settings > API, copy the Project URL and publishable (or legacy anon public) key.

The deprecated `supabase/public_read_access.sql` and `supabase/social_interactions.sql` scripts are superseded by `private_membership.sql`; do not use them for a new setup.

Visitors must sign in before viewing the archive. Users enter their name and administrator-approved email, receive a six-digit code at that email, and enter it on the same device; the admin signs in with the configured email and password. Contact the administrator personally to request access so they can add the email to the approved list. From the profile, the administrator can manage users, categories, and posts. Categories contain posts directly; the old albums remain only as a compatibility layer for existing rows. Configure Supabase email delivery and the Authentication > Email Templates > Magic Link template to include `{{ .Token }}` for the code-based flow.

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

Categories, media metadata, and the `memories` Storage bucket are readable only by approved signed-in members. Likes/comments and management operations are protected by row-level security. Members see their own liker identity; only the admin can view all liker identities, manage approved emails, and edit/delete categories and posts. Never commit service-role credentials or passwords.
