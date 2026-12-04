// Sign in with Google for the progress tracker (2026-12-04).
//
// Before this, anyone could act as any student by sending their email. Now a
// student signs in once with Google, the server checks Google's ID token and
// sets its own signed session cookie (taai_sess, httpOnly, one year), and
// every student action checks that cookie (requireStudent below).
//
// Switched on by a Google client ID: GOOGLE_CLIENT_ID in the environment, or
// CODE_CLIENT_ID below (it's public, it also sits in progress.js). With
// neither, everything behaves exactly as before (email-only sign-in).
//
// Accounts stay keyed by students.email. A Google account whose email isn't
// a student's email can be linked to one (students.google_email):
//   - automatically, the first time someone signs in with Google in a
//     browser that was already signed in to an older account (the old
//     taai_user cookie), until LINK_UNTIL, once per account;
//   - by the team, approving an "I used a different email before" request
//     (team-accounts.js), which moves the newer account's progress over.
// Nothing is deleted: a merged account keeps its row with merged_into set.
import crypto from 'node:crypto';

export const CODE_CLIENT_ID = '518473426406-mejm6hufttj65hh91f95ccaemfpo2u1o.apps.googleusercontent.com'; // the Google Web client ID, once created
export const LINK_UNTIL = process.env.AUTH_LINK_UNTIL || '2027-01-15'; // last day (IST) of automatic linking
const SESSION_COOKIE = 'taai_sess';
const HINT_COOKIE = 'taai_auth'; // readable by the page: which account is signed in (UI only)
const SESSION_DAYS = 365;

export function googleClientId() { return process.env.GOOGLE_CLIENT_ID || CODE_CLIENT_ID || ''; }
export function authEnabled() { return !!googleClientId(); }

function key() {
  return crypto.createHash('sha256').update('taai-session:' + (process.env.SUPABASE_SERVICE_KEY || '')).digest();
}
const b64u = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64u = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');

// { email: account, g: the Google email that signed in, iat, exp }
export function makeSession(account, googleEmail) {
  const now = Math.floor(Date.now() / 1000);
  const body = b64u(JSON.stringify({ email: account, g: googleEmail, iat: now, exp: now + SESSION_DAYS * 86400 }));
  const sig = b64u(crypto.createHmac('sha256', key()).update(body).digest());
  return body + '.' + sig;
}

export function parseSession(token) {
  if (!token || typeof token !== 'string') return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const want = b64u(crypto.createHmac('sha256', key()).update(body).digest());
  const a = Buffer.from(sig), b = Buffer.from(want);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(fromB64u(body).toString('utf8'));
    if (!p.email || !p.exp || p.exp < Date.now() / 1000) return null;
    return p;
  } catch { return null; }
}

export function readCookies(event) {
  const h = (event.headers && (event.headers.cookie || event.headers.Cookie)) || '';
  const out = {};
  for (const part of h.split(/;\s*/)) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i)] = part.slice(i + 1);
  }
  return out;
}

export function readSession(event) { return parseSession(readCookies(event)[SESSION_COOKIE]); }

// The old page-written sign-in cookie: base64 JSON of the student record.
export function readOldCookieEmail(event) {
  const raw = readCookies(event).taai_user;
  if (!raw) return null;
  try {
    const s = JSON.parse(Buffer.from(decodeURIComponent(raw), 'base64').toString('utf8'));
    const e = String(s.email || '').trim().toLowerCase();
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null;
  } catch { return null; }
}

function isLocal(event) {
  const host = String((event.headers && (event.headers.host || event.headers.Host)) || '');
  return /^(localhost|127\.0\.0\.1)(:|$)/.test(host);
}
// Both cookies together: the httpOnly session and the readable hint.
export function sessionCookies(event, account, googleEmail) {
  const secure = isLocal(event) ? '' : '; Secure';
  const age = SESSION_DAYS * 86400;
  return [
    SESSION_COOKIE + '=' + makeSession(account, googleEmail) + '; Max-Age=' + age + '; Path=/; HttpOnly; SameSite=Lax' + secure,
    HINT_COOKIE + '=' + encodeURIComponent(account) + '; Max-Age=' + age + '; Path=/; SameSite=Lax' + secure,
  ];
}
export function clearCookies(event) {
  const secure = isLocal(event) ? '' : '; Secure';
  return [
    SESSION_COOKIE + '=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax' + secure,
    HINT_COOKIE + '=; Max-Age=0; Path=/; SameSite=Lax' + secure,
  ];
}

const NEED = { error: 'Please sign in with Google to continue.', needSignIn: true };
function unauthorized() {
  return { statusCode: 401, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(NEED) };
}

// For every student action: null = allowed, otherwise the 401 response to
// return. A session for a LINKED account (signed in with a different Google
// email) is re-checked against the database, so an automatic link the real
// owner later takes back stops working straight away.
export async function requireStudent(event, email, supabase) {
  if (!authEnabled()) return null;
  const s = readSession(event);
  if (!s || s.email !== String(email || '').trim().toLowerCase()) return unauthorized();
  if (s.g && s.g !== s.email) {
    try {
      const { data, error } = await supabase.from('students').select('google_email').eq('email', s.email).maybeSingle();
      if (error || !data || data.google_email !== s.g) return unauthorized();
    } catch { return unauthorized(); }
  }
  return null;
}

// Google's ID token, checked by Google's own tokeninfo endpoint (it verifies
// the signature); we check the audience, issuer, expiry and that the email is
// verified. Returns { email, name, sub } or throws.
export async function verifyGoogleToken(credential) {
  if (!credential || typeof credential !== 'string' || credential.length > 5000) throw new Error('missing credential');
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 8000);
  let r;
  try {
    r = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(credential), { signal: ctl.signal });
  } finally { clearTimeout(t); }
  if (!r.ok) throw new Error('Google did not accept this sign-in');
  const p = await r.json();
  if (p.aud !== googleClientId()) throw new Error('sign-in was for a different app');
  if (p.iss !== 'accounts.google.com' && p.iss !== 'https://accounts.google.com') throw new Error('bad issuer');
  if (Number(p.exp) * 1000 < Date.now()) throw new Error('sign-in expired, please try again');
  if (p.email_verified !== true && p.email_verified !== 'true') throw new Error('this Google account has no verified email');
  const email = String(p.email || '').trim().toLowerCase();
  if (!email) throw new Error('no email');
  return { email, name: String(p.name || p.given_name || '').trim(), sub: String(p.sub || '') };
}

export function linkWindowOpen() {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  return today <= LINK_UNTIL;
}

const STUDENT_FIELDS = 'email, display_name, batch, voluntary_rename_count, voluntary_rename_month';
const noLinkCols = (e) => e && /google_email|merged_into|google_link/.test(e.message || '');

async function getRow(supabase, email) {
  let { data, error } = await supabase.from('students').select(STUDENT_FIELDS + ', google_email, google_link_source, merged_into').eq('email', email).maybeSingle();
  if (noLinkCols(error)) ({ data, error } = await supabase.from('students').select(STUDENT_FIELDS).eq('email', email).maybeSingle());
  if (error) throw new Error(error.message);
  return data;
}
async function followMerge(supabase, row) {
  for (let i = 0; row && row.merged_into && i < 5; i++) row = await getRow(supabase, row.merged_into);
  return row;
}
const publicStudent = (r) => ({
  email: r.email, display_name: r.display_name, batch: r.batch || 'C',
  voluntary_rename_count: r.voluntary_rename_count || 0, voluntary_rename_month: r.voluntary_rename_month || null,
});

// Which account a verified Google identity signs in to.
// Returns { student, created, linked: 'auto' | null }.
export async function resolveGoogleAccount(supabase, g, { prevEmail, batch, displayName, onCreate }) {
  // 1. The Google email is itself a student's email: always wins. If someone
  //    else's Google account was automatically linked to it, that link is
  //    taken back.
  let row = await getRow(supabase, g.email);
  if (row) {
    if (row.google_email && row.google_email !== g.email && row.google_link_source === 'auto') {
      await supabase.from('students').update({ google_email: null, google_link_source: null }).eq('email', row.email).eq('google_email', row.google_email);
    }
    row = await followMerge(supabase, row);
    return { student: publicStudent(row), created: false, linked: null };
  }
  // 2. Already linked to an account.
  try {
    const { data, error } = await supabase.from('students').select('email').eq('google_email', g.email).maybeSingle();
    if (!error && data) {
      row = await followMerge(supabase, await getRow(supabase, data.email));
      if (row) return { student: publicStudent(row), created: false, linked: null };
    }
  } catch { /* columns not there yet */ }
  // 3. This browser was signed in to an older account: link it, once.
  if (prevEmail && prevEmail !== g.email && linkWindowOpen()) {
    const prev = await getRow(supabase, prevEmail);
    if (prev && !prev.merged_into && 'google_email' in prev && !prev.google_email) {
      const { data, error } = await supabase.from('students')
        .update({ google_email: g.email, google_link_source: 'auto', google_linked_at: new Date().toISOString() })
        .eq('email', prev.email).is('google_email', null).select('email');
      if (!error && data && data.length) return { student: publicStudent(prev), created: false, linked: 'auto' };
    }
  }
  // 4. New student.
  const name = (displayName || g.name || g.email.split('@')[0]).replace(/\s+/g, ' ').trim().slice(0, 40) || 'Student';
  const { data: created, error } = await supabase.from('students')
    .insert({ email: g.email, display_name: name, batch })
    .select(STUDENT_FIELDS).single();
  if (error) {
    // Two sign-ins at once: the other one created it.
    const again = await getRow(supabase, g.email);
    if (again) return { student: publicStudent(again), created: false, linked: null };
    throw new Error(error.message);
  }
  if (onCreate) await onCreate(created);
  return { student: publicStudent(created), created: true, linked: null };
}

// Re-check a session against the database (merges, taken-back links).
// Returns the account's student record, or null if the session is no good.
export async function refreshSession(supabase, s) {
  let row = await getRow(supabase, s.email);
  if (!row) return null;
  if (s.g && s.g !== s.email && row.google_email !== s.g && !row.merged_into) return null;
  row = await followMerge(supabase, row);
  if (!row) return null;
  if (s.g && s.g !== row.email && row.google_email !== s.g) return null;
  return publicStudent(row);
}
