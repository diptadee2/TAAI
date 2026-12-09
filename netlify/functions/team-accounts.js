// /team > Students: account requests and likely duplicates (2026-12-04).
// GET  -> { requests: [...pending with both accounts' numbers], matches: [...], decided: [...] }
// POST { id, action: 'approve' | 'reject' }        -> act on a request
// POST { action: 'merge', from, to }               -> merge a likely match
// Approving moves the newer account's progress into the older one
// (lib/account-merge.js). Nothing is deleted.
import { getSupabase, json, requireAdmin, fetchAllRows } from './lib/supabase.js';
import { requireSection } from './lib/team-access.js';
import { mergeAccounts, matchReason } from './lib/account-merge.js';

const ACC = 'email, display_name, batch, all_time_minutes, current_streak, created_at, merged_into, google_email';

async function accountInfo(supabase, emails) {
  if (!emails.length) return {};
  const [{ data: rows }, days, ticks] = await Promise.all([
    supabase.from('students').select('*').in('email', emails),
    fetchAllRows(() => supabase.from('pomo_daily_sessions').select('email, date').in('email', emails).gt('total_minutes', 0)),
    fetchAllRows(() => supabase.from('task_progress').select('email, date').in('email', emails).eq('completed', true)),
  ]);
  const out = {};
  for (const r of rows || []) out[r.email] = { ...r, ticks: 0, last_active: null };
  for (const d of days) if (out[d.email] && (!out[d.email].last_active || d.date > out[d.email].last_active)) out[d.email].last_active = d.date;
  for (const t of ticks) {
    if (!out[t.email]) continue;
    out[t.email].ticks++;
    if (!out[t.email].last_active || t.date > out[t.email].last_active) out[t.email].last_active = t.date;
  }
  return out;
}

export async function handler(event, context) {
  const auth = await requireSection(context, 'students');
  if (!auth.authorized) return auth.response;
  const supabase = getSupabase();

  if (event.httpMethod === 'GET' && event.queryStringParameters?.count) {
    const { count, error } = await supabase.from('account_link_requests').select('id', { count: 'exact', head: true }).eq('status', 'pending');
    return json(200, { pending: error ? 0 : (count || 0) });
  }
  if (event.httpMethod === 'GET') {
    const { data: reqs, error } = await supabase.from('account_link_requests').select('*').order('created_at', { ascending: false }).limit(200);
    const setup = !error;
    const pending = setup ? reqs.filter((r) => r.status === 'pending') : [];
    const decided = setup ? reqs.filter((r) => r.status !== 'pending').slice(0, 20) : [];

    // Likely duplicates: an account made in the last 60 days that looks like
    // an older account with progress.
    // The duplicate scan reads every student, so it only runs on request
    // (the "Check for duplicates" button, ?matches=1).
    const wantMatches = !!event.queryStringParameters?.matches;
    let all = [];
    if (wantMatches) try { all = await fetchAllRows(() => supabase.from('students').select(ACC)); }
    catch (e) { all = await fetchAllRows(() => supabase.from('students').select('email, display_name, batch, all_time_minutes, current_streak, created_at')); }
    const since = Date.now() - 60 * 864e5;
    const live = all.filter((a) => !a.merged_into);
    const fresh = live.filter((a) => a.created_at && Date.parse(a.created_at + (String(a.created_at).endsWith('Z') ? '' : 'Z')) >= since);
    const olderWithProgress = live.filter((a) => (a.all_time_minutes || 0) > 0 || (a.current_streak || 0) > 0);
    const matches = [];
    for (const n of fresh) {
      for (const o of olderWithProgress) {
        if (o.email === n.email || !(String(o.created_at) < String(n.created_at))) continue;
        const why = matchReason(n, o);
        if (why) matches.push({ newer: n.email, older: o.email, why });
      }
      if (matches.length >= 60) break;
    }
    const emails = new Set();
    for (const r of [...pending, ...decided]) { emails.add(r.account_email); emails.add(r.old_email); }
    for (const m of matches) { emails.add(m.newer); emails.add(m.older); }
    const info = await accountInfo(supabase, [...emails]);
    return json(200, { setup, setupError: setup ? null : error.message, requests: pending, decided, matches: wantMatches ? matches : null, accounts: info });
  }

  if (event.httpMethod !== 'POST') return json(405, { error: 'method not allowed' });
  let body;
  try { body = JSON.parse(event.body || '{}'); } catch { return json(400, { error: 'invalid JSON' }); }
  const who = (auth.user && auth.user.email) || 'team';

  if (body.action === 'merge') {
    try {
      const res = await mergeAccounts(supabase, body.from, body.to);
      return json(200, { ok: true, result: res });
    } catch (e) { return json(400, { error: e.message }); }
  }

  const { data: r, error } = await supabase.from('account_link_requests').select('*').eq('id', body.id).maybeSingle();
  if (error || !r) return json(404, { error: 'request not found' });
  if (r.status !== 'pending') return json(400, { error: 'already ' + r.status });
  if (body.action === 'reject') {
    await supabase.from('account_link_requests').update({ status: 'rejected', decided_at: new Date().toISOString(), decided_by: who }).eq('id', r.id).eq('status', 'pending');
    return json(200, { ok: true });
  }
  if (body.action !== 'approve') return json(400, { error: 'unknown action' });
  // Claim it first so a double click can't run the move twice.
  const { data: claimed } = await supabase.from('account_link_requests')
    .update({ status: 'working', decided_at: new Date().toISOString(), decided_by: who }).eq('id', r.id).eq('status', 'pending').select('id');
  if (!claimed || !claimed.length) return json(409, { error: 'someone else is handling this one' });
  try {
    const res = await mergeAccounts(supabase, r.account_email, r.old_email);
    await supabase.from('account_link_requests').update({ status: 'approved', result: res }).eq('id', r.id);
    return json(200, { ok: true, result: res });
  } catch (e) {
    await supabase.from('account_link_requests').update({ status: 'pending', decided_at: null, decided_by: null }).eq('id', r.id);
    return json(400, { error: e.message });
  }
}
