-- For a new client who already ran the older fresh-install script.
-- Run only in that client's project, using its privileged Supabase SQL Editor.
-- Replace REPLACE_WITH_SETUP_LOGIN_EMAIL with the initial account's login email.
-- Promotes only that active admin; its password and other accounts stay intact.
-- Expect one returned row. If no row is returned, check the email and role.

BEGIN;

UPDATE public.users
SET role_id = 'developer', updated_at = NOW()
WHERE lower(email) = lower('REPLACE_WITH_SETUP_LOGIN_EMAIL')
  AND role_id = 'admin'
  AND is_active = true
RETURNING email, role_id;

COMMIT;

-- Log out and sign in again to refresh the role shown in the application.
