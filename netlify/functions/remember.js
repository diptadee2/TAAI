// POST /api/remember  { k, v }  -> 204 + a one-year cookie (2026-12-03).
// Used by /remember.js: Safari deletes what a page saves itself after 7 days
// without a visit, but keeps cookies set by our server, so "seen / done /
// closed" flags (popups, the survey, the first-visit count) survive.
// Only the flag names below are accepted, with short plain values; nothing
// personal. Not HttpOnly, since the page reads them. Always 204.
// Keep REMEMBER_KEYS in sync with KEYS in /remember.js.
export const REMEMBER_KEYS = /^(taai_club_winner_seen_[A-Za-z0-9_.-]{1,40}:(site|list|focus)|taai_mini_flt_popup_seen:(home|list|focus)(:[a-z0-9]{1,16})?|taai_res_seen|taai_res_survey_v1|taai_2am_club_dismissed_v1|taai_confetti_shown_first-streak|taai_zen_seen_v1|taai_app_first_open_v1|taai_app_setup_done_v1)$/;
const VAL = /^[A-Za-z0-9_.:-]{1,64}$/;

export async function handler(event) {
  const done = { statusCode: 204, headers: { 'Cache-Control': 'no-store' }, body: '' };
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: '' };
  let b = {};
  try { b = JSON.parse(event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString() : (event.body || '{}')); } catch (e) { return done; }
  // The tracker's sign-in cookie (taai_user: the page's own base64 student
  // record, which it already writes itself), set by the server so Safari
  // keeps it a year instead of 7 days without a visit.
  if (b.user != null) {
    const u = String(b.user);
    if (!/^[A-Za-z0-9%._-]{8,3000}$/.test(u)) return done;
    return { ...done, multiValueHeaders: { 'Set-Cookie': ['taai_user=' + u + '; Max-Age=31536000; Path=/; SameSite=Lax; Secure'] } };
  }
  const k = String(b.k || ''), v = String(b.v || '');
  if (!REMEMBER_KEYS.test(k) || !VAL.test(v)) return done;
  const name = 'tr_' + k.replace(/:/g, '.');
  return { ...done, multiValueHeaders: { 'Set-Cookie': [name + '=' + encodeURIComponent(v) + '; Max-Age=31536000; Path=/; SameSite=Lax; Secure'] } };
}
