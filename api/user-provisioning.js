'use strict';

const MAX_BODY_BYTES = 20_000;
const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT_PER_WINDOW = 60;
const actorRequestWindows = new Map();

function takeActorQuota(actorId) {
  const now = Date.now();
  let window = actorRequestWindows.get(actorId);
  if (!window || now >= window.startedAt + RATE_WINDOW_MS) window = { startedAt: now, count: 0 };
  if (window.count >= RATE_LIMIT_PER_WINDOW) return false;
  window.count += 1;
  actorRequestWindows.set(actorId, window);
  if (actorRequestWindows.size > 5000) {
    for (const [id, entry] of actorRequestWindows) {
      if (now >= entry.startedAt + RATE_WINDOW_MS) actorRequestWindows.delete(id);
    }
  }
  return true;
}

function reply(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (process.env.RENDER) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.end(JSON.stringify(payload));
}

function getPasswordSetupRedirect(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('PORTAL_URL must be a valid site URL.'); }
  if (url.protocol !== 'https:' || /(^|\.)localhost$|^127\.0\.0\.1$/i.test(url.hostname)) {
    throw new Error('PORTAL_URL must be the public HTTPS portal address.');
  }
  return `${url.origin}/index.html?setup=1`;
}

function readBody(req) {
  if (req.body && typeof req.body === 'object') {
    const size = Buffer.byteLength(JSON.stringify(req.body));
    if (size > MAX_BODY_BYTES) return Promise.reject(Object.assign(new Error('Request body too large.'), { status: 413 }));
    return Promise.resolve(req.body);
  }
  return new Promise((resolve, reject) => {
    const contentType = String(req.headers['content-type'] || '').split(';', 1)[0].trim().toLowerCase();
    if (contentType !== 'application/json') {
      req.resume();
      reject(Object.assign(new Error('Content-Type must be application/json.'), { status: 415 }));
      return;
    }
    const declaredLength = Number(req.headers['content-length'] || 0);
    if (declaredLength > MAX_BODY_BYTES) {
      req.resume();
      reject(Object.assign(new Error('Request body too large.'), { status: 413 }));
      return;
    }
    const chunks = [];
    let bytes = 0;
    let tooLarge = false;
    req.on('data', chunk => {
      bytes += chunk.length;
      if (bytes > MAX_BODY_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        req.resume();
        return;
      }
      if (!tooLarge) chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) { reject(Object.assign(new Error('Request body too large.'), { status: 413 })); return; }
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        const body = raw ? JSON.parse(raw) : {};
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Invalid JSON.');
        resolve(body);
      } catch { reject(Object.assign(new Error('Invalid JSON.'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

async function handler(req, res) {
  if (req.method !== 'POST') return reply(res, 405, { error: 'Method not allowed.' });

  const contentLength = Number(req.headers['content-length'] || 0);
  if (contentLength > MAX_BODY_BYTES) {
    req.resume?.();
    return reply(res, 413, { error: 'Request body too large.' });
  }

  const projectUrl = process.env.SUPABASE_URL;
  const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  const portalUrl = process.env.PORTAL_URL;
  if (!projectUrl || !publishableKey || !secretKey) {
    return reply(res, 503, { error: 'Set SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, and SUPABASE_SECRET_KEY in the server environment.' });
  }

  let supabaseUrl;
  try { supabaseUrl = new URL(projectUrl); } catch { return reply(res, 503, { error: 'The authentication service is not configured correctly.' }); }
  if (supabaseUrl.protocol !== 'https:' || !supabaseUrl.hostname.endsWith('.supabase.co')) {
    return reply(res, 503, { error: 'The authentication service is not configured correctly.' });
  }
  const authorization = String(req.headers.authorization || '');
  const tokenMatch = authorization.match(/^Bearer ([^\s]+)$/i);
  const userToken = tokenMatch?.[1] || '';
  if (!userToken || userToken.length > 8192) return reply(res, 401, { error: 'Sign in to continue.' });

  async function request(path, options = {}, asUser = false) {
    const key = asUser ? publishableKey : secretKey;
    const headers = {
      apikey: key,
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.prefer ? { Prefer: options.prefer } : {}),
    };
    // Modern Supabase API keys are opaque values, not JWTs. Send the secret
    // only via apikey; only the signed-in user token belongs in Authorization.
    if (asUser) headers.Authorization = `Bearer ${userToken}`;
    const response = await fetch(`${supabaseUrl.origin}${path}`, {
      method: options.method || 'GET', headers,
      signal: AbortSignal.timeout(10_000),
      redirect: 'error',
      ...(options.body ? { body: JSON.stringify(options.body) } : {}),
    });
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!response.ok) {
      const message = data?.msg || data?.message || data?.hint || data?.error_description || data?.error || 'Supabase request failed.';
      const error = new Error(String(message)); error.status = response.status; throw error;
    }
    return data;
  }

  try {
    const authUser = await request('/auth/v1/user', {}, true);
    if (!authUser?.id) return reply(res, 401, { error: 'Your session is invalid or has expired.' });
    if (!takeActorQuota(authUser.id)) return reply(res, 429, { error: 'Too many requests. Try again shortly.' });
    const actorRows = await request(`/rest/v1/profiles?id=eq.${encodeURIComponent(authUser.id)}&select=id,role,is_active`);
    const actor = actorRows?.[0];
    const body = actor?.is_active === true ? await readBody(req) : {};
    // Any active user may change their own name. Role, access and email stay protected.
    if (actor?.is_active === true && body.action === 'update_own') {
      const firstName = String(body.first_name || '').trim();
      const lastName = String(body.last_name || '').trim();
      if (!firstName || !lastName || firstName.length > 80 || lastName.length > 80) {
        return reply(res, 400, { error: 'Enter your first and last name.' });
      }
      await request(`/rest/v1/profiles?id=eq.${encodeURIComponent(authUser.id)}`, {
        method: 'PATCH', prefer: 'return=minimal', body: { first_name: firstName, last_name: lastName },
      });
      return reply(res, 200, { ok: true, message: 'Your details were saved.' });
    }
    if (!actor || actor.is_active !== true || !['admin', 'manager'].includes(actor.role)) {
      return reply(res, 403, { error: 'Only active administrators and managers can manage employee accounts.' });
    }

    if (body.action === 'list') {
      const profiles = [];
      for (let offset = 0; ; offset += 1000) {
        const page = await request(`/rest/v1/profiles?select=id,first_name,last_name,role,is_active,can_access_csv_to_excel,can_access_metrofile&order=first_name.asc&limit=1000&offset=${offset}`);
        profiles.push(...(page || []));
        if (!page || page.length < 1000) break;
      }

      const authUsers = [];
      for (let pageNumber = 1; ; pageNumber += 1) {
        const page = await request(`/auth/v1/admin/users?page=${pageNumber}&per_page=1000`);
        authUsers.push(...(page?.users || []));
        if (!page?.users || page.users.length < 1000) break;
      }

      const profileById = new Map(profiles.map(profile => [profile.id, profile]));
      const users = authUsers.map(authUser => {
        const profile = profileById.get(authUser.id);
        return {
          ...(profile || {}),
          id: authUser.id,
          email: authUser.email || '',
          first_name: profile?.first_name || authUser.user_metadata?.first_name || '',
          last_name: profile?.last_name || authUser.user_metadata?.last_name || '',
          role: profile?.role || 'unassigned',
          is_active: profile ? profile.is_active === true : !authUser.banned_until,
          profile_missing: !profile,
          can_access_csv_to_excel: profile?.can_access_csv_to_excel === true,
          can_access_metrofile: profile?.can_access_metrofile === true,
        };
      });
      users.sort((left, right) => `${left.first_name} ${left.last_name} ${left.email}`.localeCompare(`${right.first_name} ${right.last_name} ${right.email}`));
      return reply(res, 200, { users });
    }

    if (body.action === 'invite') {
      const firstName = String(body.first_name || '').trim();
      const lastName = String(body.last_name || '').trim();
      const email = String(body.email || '').trim().toLowerCase();
      const csv = body.can_access_csv_to_excel === true;
      const metrofile = body.can_access_metrofile === true;
      if (!firstName || !lastName || firstName.length > 80 || lastName.length > 80 ||
          email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return reply(res, 400, { error: 'Enter a valid name and email address.' });
      }
      if (!portalUrl) return reply(res, 503, { error: 'Set PORTAL_URL in the server environment.' });
      let redirectTo;
      try { redirectTo = getPasswordSetupRedirect(portalUrl); }
      catch (error) { return reply(res, 503, { error: error.message }); }
      const invited = await request(`/auth/v1/invite?redirect_to=${encodeURIComponent(redirectTo)}`, {
        method: 'POST', body: { email, data: { first_name: firstName, last_name: lastName } },
      });
      if (!invited?.id) return reply(res, 502, { error: 'Supabase did not return the invited user.' });
      try {
        await request('/rest/v1/profiles?on_conflict=id', {
          method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal',
          body: [{ id: invited.id, first_name: firstName, last_name: lastName, role: 'employee', is_active: true,
            can_access_csv_to_excel: csv, can_access_metrofile: metrofile }],
        });
      } catch (error) {
        try { await request(`/auth/v1/admin/users/${encodeURIComponent(invited.id)}`, { method: 'DELETE' }); } catch {}
        throw error;
      }
      return reply(res, 200, { ok: true, message: 'Account created. A link to create a password was emailed to the employee.' });
    }

    if (body.action === 'reset_password') {
      const targetId = String(body.user_id || '');
      if (!/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(targetId)) {
        return reply(res, 400, { error: 'Choose a valid account.' });
      }
      const targetRows = await request(`/rest/v1/profiles?id=eq.${encodeURIComponent(targetId)}&select=id,role,is_active`);
      const target = targetRows?.[0];
      const isSelf = targetId === authUser.id;
      if (!target || (!isSelf && actor.role !== 'admin' && target.role !== 'employee')) {
        return reply(res, 404, { error: 'Only accounts you manage can receive a password reset.' });
      }
      if (!portalUrl) return reply(res, 503, { error: 'Set PORTAL_URL in the server environment.' });
      let redirectTo;
      try { redirectTo = getPasswordSetupRedirect(portalUrl); }
      catch (error) { return reply(res, 503, { error: error.message }); }
      const authTarget = await request(`/auth/v1/admin/users/${encodeURIComponent(targetId)}`);
      const email = String(authTarget?.email || '').trim().toLowerCase();
      if (!email || email.length > 254) return reply(res, 404, { error: 'The account does not have a valid email address.' });
      await request(`/auth/v1/recover?redirect_to=${encodeURIComponent(redirectTo)}`, {
        method: 'POST', body: { email },
      }, true);
      return reply(res, 200, { ok: true, message: 'Password reset email sent.' });
    }

    if (body.action === 'update') {
      const targetId = String(body.user_id || '');
      if (!/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(targetId)) {
        return reply(res, 400, { error: 'Choose a valid account.' });
      }
      const targetRows = await request(`/rest/v1/profiles?id=eq.${encodeURIComponent(targetId)}&select=id,first_name,last_name,role,is_active,can_access_csv_to_excel,can_access_metrofile`);
      const target = targetRows?.[0];
      if (!target) return reply(res, 404, { error: 'The account profile was not found.' });
      const employee = target.role === 'employee';
      const protectedAdmin = target.role === 'admin';
      if (!employee && actor.role !== 'admin') {
        return reply(res, 403, { error: 'Only administrators can edit administrator or manager profile details.' });
      }

      const firstName = String(body.first_name || '').trim();
      const lastName = String(body.last_name || '').trim();
      const email = String(body.email || '').trim().toLowerCase();
      if (!firstName || !lastName || firstName.length > 80 || lastName.length > 80 ||
          email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return reply(res, 400, { error: 'Enter a valid name and email address.' });
      }
      const canEditAccess = employee || (actor.role === 'admin' && !protectedAdmin);
      if (canEditAccess && typeof body.is_active !== 'boolean') {
        return reply(res, 400, { error: 'Choose whether the account is active.' });
      }
      let nextRole;
      if (Object.hasOwn(body, 'role')) {
        if (actor.role !== 'admin') return reply(res, 403, { error: 'Only administrators can change portal roles.' });
        if (protectedAdmin) return reply(res, 403, { error: 'The protected administrator role cannot be changed.' });
        nextRole = String(body.role || '');
        if (!['employee', 'manager'].includes(nextRole)) {
          return reply(res, 400, { error: 'Choose Employee or Manager. Admin access is reserved.' });
        }
      }

      const profilePatch = { first_name: firstName, last_name: lastName };
      if (nextRole) profilePatch.role = nextRole;
      if (canEditAccess) Object.assign(profilePatch, {
        is_active: body.is_active,
        can_access_csv_to_excel: body.can_access_csv_to_excel === true,
        can_access_metrofile: body.can_access_metrofile === true,
      });
      await request(`/rest/v1/profiles?id=eq.${encodeURIComponent(targetId)}`, {
        method: 'PATCH', prefer: 'return=minimal', body: profilePatch,
      });

      try {
        await request(`/auth/v1/admin/users/${encodeURIComponent(targetId)}`, {
          method: 'PATCH', body: { email, user_metadata: { first_name: firstName, last_name: lastName } },
        });
      } catch (error) {
        const rollback = {
          first_name: target.first_name,
          last_name: target.last_name,
          ...(canEditAccess ? {
            ...(nextRole ? { role: target.role } : {}),
            is_active: target.is_active,
            can_access_csv_to_excel: target.can_access_csv_to_excel,
            can_access_metrofile: target.can_access_metrofile,
          } : {}),
        };
        try {
          await request(`/rest/v1/profiles?id=eq.${encodeURIComponent(targetId)}`, {
            method: 'PATCH', prefer: 'return=minimal', body: rollback,
          });
        } catch (rollbackError) {
          console.error('[user-provisioning] Profile rollback failed:', rollbackError.message);
        }
        throw error;
      }
      return reply(res, 200, { ok: true, message: 'Account details saved.' });
    }

    const targetId = String(body.user_id || '');
    if (!/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(targetId) || targetId === actor.id) {
      return reply(res, 400, { error: 'Choose a valid employee account.' });
    }
    const targetRows = await request(`/rest/v1/profiles?id=eq.${encodeURIComponent(targetId)}&select=id,role`);
    if (!targetRows?.[0] || targetRows[0].role !== 'employee') {
      return reply(res, 404, { error: 'Only employee accounts can be changed here.' });
    }

    if (body.action === 'permissions') {
      const csv = body.can_access_csv_to_excel === true;
      const metrofile = body.can_access_metrofile === true;
      await request(`/rest/v1/profiles?id=eq.${encodeURIComponent(targetId)}`, {
        method: 'PATCH', prefer: 'return=minimal',
        body: { can_access_csv_to_excel: csv, can_access_metrofile: metrofile },
      });
      return reply(res, 200, { ok: true, message: 'Tool access saved.' });
    }
    if (body.action === 'active' && typeof body.is_active === 'boolean') {
      await request(`/rest/v1/profiles?id=eq.${encodeURIComponent(targetId)}`, {
        method: 'PATCH', prefer: 'return=minimal', body: { is_active: body.is_active },
      });
      return reply(res, 200, { ok: true, message: body.is_active ? 'Account reactivated.' : 'Account deactivated.' });
    }
    return reply(res, 400, { error: 'Unknown User Provisioning action.' });
  } catch (error) {
    console.error('[user-provisioning] Request failed', { status: error.status || 500 });
    const status = error.status || 500;
    const publicMessage = status === 400 ? 'The request could not be completed.' :
      status === 401 ? 'Your session is invalid or has expired.' :
      status === 403 ? 'You do not have permission to perform this action.' :
      status === 404 ? 'The requested account or resource was not found.' :
      status === 413 ? 'Request body too large.' :
      status === 415 ? 'Content-Type must be application/json.' :
      status === 429 ? 'Too many requests. Try again shortly.' :
      status >= 500 ? 'The request failed. Try again later.' : 'The request could not be completed.';
    return reply(res, status, { error: publicMessage });
  }
}

module.exports = handler;

