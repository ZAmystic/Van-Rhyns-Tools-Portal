# User Provisioning deployment

This add-on creates employee accounts through Supabase Auth invitations, lets employees choose their own password, and stores per-tool grants in `public.user_tool_permissions`.

## 1. Apply the SQL

Run `supabase/migrations/202611280001_user_provisioning.sql` in the Supabase SQL Editor. It creates the permission table, its row-level security policies, and restrictive access gates for MetroFile tables found in the project.

## 2. Deploy the Edge Function

From the repository root, link the Supabase project and deploy the function:

```sh
supabase link --project-ref ntigkkiydyxlywbzpjen
supabase functions deploy user-provisioning
```

Set the server-side secrets. `PORTAL_URL` must be the deployed site's origin, with no path or trailing slash (for example `https://portal.example.com`). The service role key is only stored in Supabase Function secrets; never add it to site JavaScript or Git.

```sh
supabase secrets set PORTAL_URL=https://portal.example.com
```

The function reads the default publishable and secret keys from Supabase's Edge Function environment. It supports both the current `SUPABASE_PUBLISHABLE_KEYS` / `SUPABASE_SECRET_KEYS` variables and their legacy equivalents. The secret key is used only server-side.

## 3. Configure invitation email

In Supabase Auth URL Configuration, allow the deployed `index.html?setup=1` URL as a redirect URL. Configure the invitation email template to use Supabase's confirmation URL and honor the redirect URL passed by the function (`{{ .RedirectTo }}` where the template needs an explicit destination).

## 4. Deploy the portal

Build with the existing `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` environment variables. The build now copies the new `components` and shared `assets` folders into `dist`.

Only active `admin` and `manager` profiles can call the function. It provisions employee accounts; it does not create or elevate administrator accounts. Admin profiles bypass tool grants and keep access to every portal tool.

The SQL migration also protects the existing admin profile: it rejects adding an admin role, changing or removing the admin role, deactivating the admin profile, or deleting it. Managers can manage employee accounts only. The Edge Function CORS allowlist includes `http://localhost:3000` and `http://127.0.0.1:3000` for local previews, plus the configured `PORTAL_URL` for the deployed site. Redeploy the function after changing its source.
