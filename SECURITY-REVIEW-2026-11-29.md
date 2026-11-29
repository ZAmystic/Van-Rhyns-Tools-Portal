# Security Review — 2026-11-29

## Summary

Reviewed the local Van Rhyns Portal code and the connected Supabase `main PRODUCTION` database. Applied fixes in the working tree and to the live database. Deployment remains paused.

The checks covered request parsing and authorization, API response handling, browser security policy, local static-file exposure, user-controlled account rendering, database row-level security and grants, SQL injection inputs, and the admin protection trigger.

**Results:** 23 API and local HTTP assertions passed; 4 JavaScript syntax checks passed; the production build completed; `vercel.json` parsed successfully; `git diff --check` passed. Supabase Security Advisor showed **0 errors and 3 warnings** after the database fixes. A safe attempt to demote the protected admin account was rejected by the database trigger and rolled back.

The local environment does not have the server-only `SUPABASE_SECRET_KEY`, so the provisioning endpoint was tested with controlled mocks rather than a live end-to-end API request. The database itself was checked in Supabase. There were no active employee profiles available for a live unauthorized MetroFile RPC test; authorization was checked in the function definitions, grants, and RLS policies instead.

## Findings

### MetroFile RPCs bypassed per-tool access checks — [Fixed]

**Original Problem**

The `SECURITY DEFINER` functions `metrofile_dispatch_bin` and `metrofile_move` could be called by any active signed-in profile. They checked account activity but did not check whether the caller had MetroFile access, allowing a user without that tool grant to bypass the table policies by calling the RPC directly.

**How it was solved**

Both functions now require the caller to have an active profile and `public.has_portal_tool_access('metrofile')`. The RPCs still accept only the existing fixed mode values, use parameter binding for values, and quote the selected table identifier. The live database was updated and the repeatable migration is in `supabase/migrations/202611290001_secure_metrofile_rpcs.sql`.

### Database helper and RPC execute grants were broader than needed — [Fixed]

**Original Problem**

PostgreSQL's default `PUBLIC` function grants and existing client grants allowed more callers to execute helper and event-trigger functions than the application required.

**How it was solved**

Revoked `PUBLIC` and `anon` execution on the portal authorization helpers and MetroFile RPCs, retaining execution for `authenticated` users where app/RLS use requires it. Changed the two authorization helpers to `SECURITY INVOKER`. Revoked all client execution on `rls_auto_enable()`, which is invoked by the database DDL event trigger, not by the app.

### Unused permissions table exposed client grants — [Fixed]

**Original Problem**

The unused `public.user_tool_permissions` table had no app references or RLS policies, while anonymous SELECT and authenticated UPDATE grants existed.

**How it was solved**

Revoked client privileges from the table. Follow-up privilege checks showed anonymous SELECT and authenticated UPDATE are both false.

### Admin profile protections needed a bypass check — [Fixed]

**Original Problem**

An admin account should not be demotable or deactivatable through profile changes, even if a future API or client-side authorization check is bypassed.

**How it was solved**

Verified the database `protect_admin_profile` trigger rejects deletion, demotion, role reassignment, and deactivation of administrator profiles. A controlled role-change attempt returned SQLSTATE `42501`; the test was rolled back. The API lets administrators assign Employee or Manager to non-admin accounts, but never permits assigning or changing an Admin role. Managers cannot change roles, and the protected administrator account cannot be modified beyond name and email.

### Provisioning endpoint accepted oversized or malformed requests — [Fixed]

**Original Problem**

Unbounded or malformed request bodies could consume unnecessary memory or lead to inconsistent parsing.

**How it was solved**

Added a 20,000-byte request limit, early `Content-Length` rejection, streaming size enforcement, JSON content-type requirement, object-only JSON parsing, and clear 400/413/415 responses.

### Provisioning authorization, secret handling, and error responses needed hardening — [Fixed]

**Original Problem**

Privileged provisioning requests need to prove the caller's identity and role without disclosing the Supabase service secret or passing internal provider errors back to the browser.

**How it was solved**

The endpoint verifies the bearer session with Supabase Auth, checks the caller's active profile and role before privileged actions, validates account identifiers and input fields, and applies an in-process limit of 60 requests per actor per minute. The service secret is used only server-side as the Supabase `apikey`; the signed-in user's JWT is used only for the identity lookup. Supabase requests require an HTTPS `*.supabase.co` URL, time out after 10 seconds, and reject redirects. Responses use generic errors and security/cache headers.

The actual local server-only `SUPABASE_SECRET_KEY` is not configured, so no secret was placed in the frontend or test environment. Live API integration remains to be checked after a server secret is configured for the demo environment.

### Provisioning API injection and authorization bypass inputs — [Fixed]

**Original Problem**

Attacker-controlled account IDs, email values, and request fields could be used to probe URL/query construction, SQL filters, or authorization boundaries.

**How it was solved**

The API validates UUIDs and email/name fields, URL-encodes IDs in Supabase filters and admin paths, constructs provider routes from fixed path templates, and uses the Supabase REST API rather than concatenating user input into SQL. Mocked negative tests tried URL-injected IDs and SQL-injection email strings; both were rejected before any invite or profile update request was sent. MetroFile RPC SQL values are bound with `USING`; dynamic table names are selected only from fixed `CASE` branches.

### Local development server could expose private repository files — [Fixed]

**Original Problem**

A permissive static server could potentially serve `.env`, Git metadata, scripts, or API source from the repository.

**How it was solved**

Restricted local static serving to root HTML pages and the public `assets`, `tools`, and `components` directories. Hidden path segments and paths outside the repository root are rejected. Tested `.env`, `.git/config`, API and server source, and encoded traversal paths; each returned 404.

### User account rendering could turn profile data into HTML — [Fixed]

**Original Problem**

Names and emails received from account records must not be interpreted as markup in the provisioning UI.

**How it was solved**

Account cards are assembled with DOM APIs and `textContent`, with controlled attributes and `replaceChildren`, instead of inserting user-derived HTML. The renderer smoke check confirmed the account-rendering path does not use `innerHTML`.

### Browser security headers and inline fallback script — [Fixed]

**Original Problem**

Pages lacked a consistent content security policy and common response headers; an inline portal fallback handler required a weaker script policy.

**How it was solved**

Added CSP, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, and production HSTS in Vercel and local-server configuration. Moved the portal fallback behavior into `assets/JavaScript/portal-load-fallback.js` and removed the inline handler. The CSP permits only the app and the listed CDN/font/Supabase origins required by current pages.

### Outdated SheetJS dependency and floating Supabase JS versions — [Fixed]

**Original Problem**

The CSV tool loaded SheetJS 0.18.5, and Supabase JS CDN references used a floating major-version selector, making the deployed dependency change without a code change.

**How it was solved**

Updated SheetJS to the official 0.20.3 CDN distribution and added Subresource Integrity hashes for SheetJS and PapaParse. Pinned Supabase JS references to version 2.119.2. Keep these versions reviewed and updated as upstream security releases appear.

### Cross-instance API rate limiting — [Not Fixed]

**Original Problem**

The 60-per-minute provisioning limit is held in process memory. It resets when the server restarts and is not shared across multiple instances, so it is not a reliable distributed limit if the service is scaled horizontally.

**How it was solved**

Added the in-process limit as a defense for the current single-process test deployment. For multi-instance production use, move this counter to a shared rate-limit store or enforce equivalent limits at a gateway. No shared store was added in this review.

### Supabase leaked-password protection is disabled — [Not Fixed]

**Original Problem**

Supabase Security Advisor reports that leaked-password checks are disabled for Auth passwords.

**How it was solved**

This feature is unavailable on the current Free plan and requires Pro or above. It cannot be enabled in the current project plan. Consider enabling it if the project is upgraded; the current setting is a remaining warning, not a code defect.

### Supabase Advisor warnings for MetroFile `SECURITY DEFINER` RPCs — [Not Fixed]

**Original Problem**

The Advisor flags the two MetroFile RPCs because signed-in users can execute `SECURITY DEFINER` functions.

**How it was solved**

Execution is intentionally retained for `authenticated` users because the app uses these RPCs. The concrete access bypass is fixed by an explicit active-profile and MetroFile grant check inside each function, and anonymous/public execution is revoked. Replacing these routines with a design that does not require elevated execution would require a separate MetroFile data-layer redesign. These two expected warnings remain in the Advisor.

## Test record

- **14 mocked provisioning API assertions passed:** method and authentication gates, invalid session behavior, body limits, content type and JSON parsing, injection-shaped IDs/emails, response headers, request throttling, and safe account rendering.
- **9 local HTTP assertions passed:** public page/config/fallback delivery and security headers; `.env`, `.git`, source, and encoded traversal access denied; API GET rejected.
- **4 JavaScript syntax checks passed.**
- **Build passed** after restoring local build configuration from `.env`; the generated local config contains only the public Supabase URL and publishable key.
- **Database:** RLS was enabled on all 9 public tables checked; anonymous reads of app data and client profile updates were denied by policies/grants; the unused permissions-table grants were removed. One profile row existed during the aggregate check; there were no employee profiles for a live employee RPC-denial test.
- **Admin guard:** attempted protected admin role change was rejected and rolled back.
- **Supabase Security Advisor after changes:** 0 errors, 3 warnings (two MetroFile `SECURITY DEFINER` RPC advisories and leaked-password protection disabled).
- **Not performed:** live end-to-end provisioning API requests using the service secret, or destructive tests against real user records. No users or user data were changed during this review.

## Deployment status

No deployment was performed. The demo deployment should be tested with its own server-side Supabase secret before production deployment. Do not put the Supabase secret in browser code, public build variables, or client-visible configuration.
