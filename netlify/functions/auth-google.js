// Sign in with Google for the progress tracker (2026-12-04). See lib/auth.js.
//
// GET  /api/auth-google                       -> { enabled, clientId, linkUntil }
// POST /api/auth-google { credential, batch }  -> signs in (popup flow), sets
//      the session cookie, returns the student record + { created, linked }
// POST /api/auth-google { action: 'refresh' }  -> re-checks the session
//      (after a merge), returns the student or 401
// POST /api/auth-google { action: 'signout' }  -> clears the session
// POST (form) credential + g_csrf_token        -> Google's redirect flow
//      (used inside the installed app), then back to the tracker
//
// Local testing only (netlify dev): { testEmail, testName } stands in for a
// Google token. NETLIFY_DEV is never set on the deployed site.
import { getSupabase, json } from './lib/supabase.js';
import { triggerNameCheckBackground } from './lib/name-check.js';
import {
  authEnabled, googleClientId, verifyGoogleToken, resolveGoogleAccount, sessionCookies, clearCookies,
  readSession, readOldCookieEmail, readCookies, refreshSession, LINK_UNTIL,
} from './lib/auth.js';

import { getBatchConfig, joinableBatch } from './lib/batches.js';
const noStore = { 'Cache-Control': 'no-store' };

// Remembers which Google account signed in to this student, and when.
// Best-effort: a missing column (SQL not run yet) or any error never stops
// the sign-in.
async function recordSignin(supabase, studentEmail, googleEmail) {
  try {
    const now = new Date().toISOString();
    await supabase.from('students').update({ google_first_signin_at: now })
      .eq('email', studentEmail).is('google_first_signin_at', null);
    await supabase.from('students').update({ google_signin_email: googleEmail, google_last_signin_at: now })
      .eq('email', studentEmail);
  } catch (e) { /* ignore */ }
}

function withCookies(res, cookies) {
  return { ...res, headers: { ...(res.headers || {}), ...noStore }, multiValueHeaders: { 'Set-Cookie': cookies } };
}

export async function handler(event) {
  if (event.httpMethod === 'GET') {
    return { ...json(200, { enabled: authEnabled(), clientId: googleClientId() || null, linkUntil: LINK_UNTIL }), headers: { 'Content-Type': 'application/json', ...noStore } };
  }
  if (event.httpMethod !== 'POST') return json(405, { error: 'method not allowed' });
  if (!authEnabled()) return json(400, { error: 'Google sign-in is not switched on' });

  const ctype = String(event.headers['content-type'] || event.headers['Content-Type'] || '');
  const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString() : (event.body || '');
  const supabase = getSupabase();

  // Google's redirect flow posts a form here.
  if (ctype.includes('application/x-www-form-urlencoded')) {
    const form = new URLSearchParams(raw);
    const back = (q) => ({ statusCode: 303, headers: { Location: '/gate-da-progress-tracker' + q, ...noStore }, body: '' });
    const csrf = form.get('g_csrf_token');
    if (!csrf || readCookies(event).g_csrf_token !== csrf) return back('?signin=failed');
    try {
      const g = await verifyGoogleToken(form.get('credential'));
      const r = await resolveGoogleAccount(supabase, g, {
        prevEmail: readOldCookieEmail(event), batch: (await getBatchConfig(supabase)).guestDefault,
        onCreate: (c) => triggerNameCheckBackground(event, c.email, c.display_name),
      });
      await recordSignin(supabase, r.student.email, g.email);
      return withCookies(back('?signin=ok'), sessionCookies(event, r.student.email, g.email));
    } catch (e) {
      console.error('auth-google redirect:', e.message);
      return back('?signin=failed');
    }
  }

  let body;
  try { body = JSON.parse(raw || '{}'); } catch { return json(400, { error: 'invalid JSON' }); }

  if (body.action === 'signout') return withCookies(json(200, { ok: true }), clearCookies(event));

  if (body.action === 'refresh') {
    const s = readSession(event);
    if (!s) return withCookies(json(401, { error: 'not signed in', needSignIn: true }), clearCookies(event));
    const student = await refreshSession(supabase, s).catch(() => null);
    if (!student) return withCookies(json(401, { error: 'Please sign in with Google again.', needSignIn: true }), clearCookies(event));
    return withCookies(json(200, { student }), sessionCookies(event, student.email, s.g || s.email));
  }

  let g;
  try {
    if (body.testEmail && process.env.NETLIFY_DEV === 'true') {
      const e = String(body.testEmail).trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return json(400, { error: 'bad test email' });
      g = { email: e, name: String(body.testName || '').trim(), sub: 'test' };
    } else {
      g = await verifyGoogleToken(body.credential);
    }
  } catch (e) {
    return json(401, { error: 'Google sign-in didn’t go through: ' + e.message });
  }

  try {
    const r = await resolveGoogleAccount(supabase, g, {
      prevEmail: readOldCookieEmail(event),
      batch: joinableBatch(await getBatchConfig(supabase), body.batch),
      onCreate: (c) => triggerNameCheckBackground(event, c.email, c.display_name),
    });
    await recordSignin(supabase, r.student.email, g.email);
    return withCookies(json(200, { ...r.student, created: r.created, linked: r.linked, googleEmail: g.email }), sessionCookies(event, r.student.email, g.email));
  } catch (e) {
    console.error('auth-google:', e.message);
    return json(500, { error: 'Couldn’t sign you in just now. Please try again.' });
  }
}
