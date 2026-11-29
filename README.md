# Van Rhyns Tools Portal

Internal tools portal for Van Rhyns Attorneys. It uses plain HTML, CSS, and JavaScript with Supabase authentication and data services. User Provisioning uses a same-origin server API; do not host the pages as static files alone.

## Run locally

### Requirements

- Node.js 18 or newer.
- A Supabase project with the portal schema and authentication configured.

### First-time setup

1. Open PowerShell in the repository folder.
2. Create the local environment file if it does not exist:

   ```powershell
   if (!(Test-Path .env)) { Copy-Item .env.example .env }
   ```

3. Edit `.env` and set the real values:

   ```dotenv
   SUPABASE_URL=https://YOUR-PROJECT.supabase.co
   SUPABASE_PUBLISHABLE_KEY=sb_publishable_YOUR_KEY
   SUPABASE_SECRET_KEY=sb_secret_YOUR_SERVER_ONLY_SECRET_KEY
   PORTAL_URL=http://127.0.0.1:3000
   ```

   Keep `.env` private. The Supabase secret key is read by the local server for account provisioning; it must never be placed in browser code, chat, or Git. Supabase secret keys are sent in the apikey header, not as a Bearer token. The local server exposes only the Supabase URL and publishable key to the browser.

4. In Supabase, confirm the portal schema is applied. `public.profiles` needs `id`, `first_name`, `last_name`, `role`, `is_active`, `can_access_csv_to_excel`, and `can_access_metrofile`. The repository checkout does not currently contain the referenced SQL migration, so apply the approved project migration from your database source before testing account management.
5. In Supabase **Authentication  URL Configuration**, add `http://127.0.0.1:3000/index.html?setup=1` to the allowed redirect URLs for invitation/password setup.

### Start the portal

Run this in PowerShell from the repository folder:

```powershell
node scripts/dev-server.cjs
```

Then open <http://127.0.0.1:3000>. Use this command instead of a static preview or opening the HTML file directly; the local server provides both the app configuration and `/api/user-provisioning` endpoint.

If port 3000 is already occupied, start on another port and set the matching invitation URL before launching:

```powershell
$env:PORT = '3001'
$env:PORTAL_URL = 'http://127.0.0.1:3001'
node scripts/dev-server.cjs
```

Add `http://127.0.0.1:3001/index.html?setup=1` to Supabase's allowed redirect URLs too. Stop the server with **Ctrl+C**.

## Supabase and account roles

User Provisioning is restricted to active `admin` and `manager` profiles. It lists Supabase Auth users and joins their profile data; accounts without a `profiles` row are shown as **Profile missing**. Employee permissions and active status can be edited from the account list. Administrators and managers are displayed without employee controls.

To assign the initial administrator as the Supabase project owner, run the following query in SQL Editor and replace the example address:

```sql
update public.profiles p
set role = 'admin', is_active = true
from auth.users u
where p.id = u.id
  and lower(u.email) = lower('admin@your-company.example');
```

## Production build

Set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` in the build environment, then run:

```powershell
node scripts/build.cjs
```

The build writes the static site to `dist` and creates its browser configuration from those two public values. The server-side API also needs `SUPABASE_SECRET_KEY` and `PORTAL_URL` configured as private environment variables in the hosting provider. Use a distinct Supabase secret key for each hosted environment where practical, so you can revoke one deployment key without affecting the other.

After deployment, add the production password setup URL (`https://YOUR-DOMAIN/index.html?setup=1`) to Supabase's allowed redirect URLs. Confirm login, logout, CSV conversion, MetroFile access, and account provisioning on the deployed domain before launch.

## Hosting options

The app requires static hosting **and** a same-origin Node API route for invitations and account management. Keep Supabase's secret key server-side.

- **Vercel** - closest fit to the current repository: it already has `vercel.json`, a root `api/` function, and a build script. Configure the build command as `node scripts/build.cjs`, the output directory as `dist`, and set all four environment variables. Vercel's [free Hobby tier](https://vercel.com/docs/plans/hobby) is limited to personal/non-commercial use, so a law firm's production portal requires an eligible paid plan.
- **Netlify Free** - supports static hosting and [server-side functions](https://docs.netlify.com/build/functions/), but this Node request/response handler needs a Netlify server/function adapter and route configuration first. The current Free plan has a [hard monthly credit cap](https://docs.netlify.com/manage/accounts-and-billing/billing/billing-for-credit-based-plans/credit-based-pricing-plans/); the site may pause after reaching it, so watch usage.
- **Cloudflare Pages/Workers Free** - can run static assets and [server-side functions](https://developers.cloudflare.com/pages/functions/), but this API needs adapting to the Workers/Pages request model and environment bindings. Test auth redirects and the provisioning API after adapting it.
- **Render Free** - can run the existing Node server for a preview or final testing environment. Free web services [spin down after 15 minutes idle](https://render.com/docs/free) and can take about a minute to wake; Render says free services are not for production applications.

GitHub Pages and other static-only hosts are not sufficient by themselves because they cannot run `/api/user-provisioning`. They would need a separately hosted API configured on the same origin or a compatible proxy.

For the current app with minimal code changes, Vercel is the simplest deployment. For a no-cost business production launch, first confirm the host's current commercial-use terms, function limits, security controls, and availability commitments; a free tier may be suitable for testing but is not an uptime guarantee.
