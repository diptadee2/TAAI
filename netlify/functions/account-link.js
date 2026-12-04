// POST /api/account-link { email, oldEmail }  (2026-12-04)
// "I used a different email before": a signed-in student asks the team to
// move their progress from an older account. Saved as a request; the team
// checks it in /team > Students and approves it (team-accounts.js).
import { getSupabase, json } from './lib/supabase.js';
import { requireStudent } from './lib/auth.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function handler(event) {
  if (event.httpMethod !== 'POST') return json(405, { error: 'method not allowed' });
  let body;
  try { body = JSON.parse(event.body || '{}'); } catch { return json(400, { error: 'invalid JSON' }); }
  const email = String(body.email || '').trim().toLowerCase();
  const oldEmail = String(body.oldEmail || '').trim().toLowerCase();
  if (!email) return json(400, { error: 'email is required' });
  if (!EMAIL.test(oldEmail)) return json(400, { error: 'Type the full email you used before.' });
  if (oldEmail === email) return json(400, { error: 'That’s the email you’re signed in with now.' });
  const supabase = getSupabase();
  { const denied = await requireStudent(event, email, supabase); if (denied) return denied; }

  const { data: old } = await supabase.from('students').select('*').eq('email', oldEmail).maybeSingle();
  if (!old) return json(404, { error: 'We couldn’t find an account with that email. Check the spelling, or ask us on Discord.' });
  if (old.merged_into) return json(400, { error: 'That account was already moved. Ask us on Discord if your progress is missing.' });

  const { data: existing, error: ee } = await supabase.from('account_link_requests')
    .select('id, status').eq('account_email', email).eq('old_email', oldEmail).eq('status', 'pending').maybeSingle();
  if (ee) return json(500, { error: 'Requests aren’t set up yet. Please ask us on Discord.' });
  if (existing) return json(200, { ok: true, already: true });
  const { error } = await supabase.from('account_link_requests').insert({ account_email: email, old_email: oldEmail, status: 'pending' });
  if (error) return json(500, { error: error.message });
  return json(200, { ok: true });
}
