// Moving a student's progress from one account to another (2026-12-04), for
// "I used a different email before": the newer account (what they sign in to
// with Google now) is merged INTO the older one (the one with their history).
// Nothing is deleted:
//   - ticks are copied (a tick already on the older account is kept as is);
//   - weekly and daily focus minutes/sessions are added to the older
//     account's rows, and the newer account's rows are set to 0 so the
//     leaderboards don't count them twice;
//   - all-time minutes are added the same way;
//   - the newer account keeps its row, with merged_into = the older one, and
//     its Google sign-in now opens the older account (google_email).
import { fetchAllRows, todayForStreak, computeStreak, streakScheduledDatesFor } from './supabase.js';

const COLS = 'email, display_name, batch, all_time_minutes, current_streak, created_at, google_email, merged_into';

export async function mergeAccounts(supabase, fromEmail, toEmail) {
  fromEmail = String(fromEmail || '').trim().toLowerCase();
  toEmail = String(toEmail || '').trim().toLowerCase();
  if (!fromEmail || !toEmail || fromEmail === toEmail) throw new Error('pick two different accounts');
  const [{ data: from, error: e1 }, { data: to, error: e2 }] = await Promise.all([
    supabase.from('students').select(COLS).eq('email', fromEmail).maybeSingle(),
    supabase.from('students').select(COLS).eq('email', toEmail).maybeSingle(),
  ]);
  if (e1 || e2) throw new Error((e1 || e2).message);
  if (!from) throw new Error('no account ' + fromEmail);
  if (!to) throw new Error('no account ' + toEmail);
  if (from.merged_into) throw new Error(fromEmail + ' was already moved to ' + from.merged_into);
  if (to.merged_into) throw new Error(toEmail + ' was itself moved to ' + to.merged_into);
  if (to.google_email && from.google_email && to.google_email !== from.google_email) {
    throw new Error(toEmail + ' is already linked to a different Google account (' + to.google_email + ')');
  }
  const googleEmail = from.google_email || fromEmail;
  const res = { ticks: 0, weeks: 0, days: 0, minutes: 0 };

  // Ticks.
  const ticks = await fetchAllRows(() => supabase.from('task_progress').select('date, subject, task_text, completed, completed_at, updated_at').eq('email', fromEmail));
  if (ticks.length) {
    const rows = ticks.map((t) => ({ ...t, email: toEmail }));
    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await supabase.from('task_progress').upsert(rows.slice(i, i + 500), { onConflict: 'email,date,subject,task_text', ignoreDuplicates: true });
      if (error) throw new Error('ticks: ' + error.message);
    }
    res.ticks = ticks.filter((t) => t.completed).length;
  }

  // Weekly focus totals.
  const weeks = await fetchAllRows(() => supabase.from('pomodoro_stats').select('week_start, total_minutes, total_sessions').eq('email', fromEmail));
  for (const w of weeks) {
    if (!w.total_minutes && !w.total_sessions) continue;
    const { data: cur } = await supabase.from('pomodoro_stats').select('total_minutes, total_sessions').eq('email', toEmail).eq('week_start', w.week_start).maybeSingle();
    const row = { email: toEmail, week_start: w.week_start, total_minutes: (cur?.total_minutes || 0) + w.total_minutes, total_sessions: (cur?.total_sessions || 0) + w.total_sessions, updated_at: new Date().toISOString() };
    const { error } = await supabase.from('pomodoro_stats').upsert(row, { onConflict: 'email,week_start' });
    if (error) throw new Error('weeks: ' + error.message);
    await supabase.from('pomodoro_stats').update({ total_minutes: 0, total_sessions: 0 }).eq('email', fromEmail).eq('week_start', w.week_start);
    res.weeks++;
  }

  // Daily focus totals.
  const days = await fetchAllRows(() => supabase.from('pomo_daily_sessions').select('date, sessions_completed, total_minutes').eq('email', fromEmail));
  for (const d of days) {
    if (!d.total_minutes && !d.sessions_completed) continue;
    const { data: cur } = await supabase.from('pomo_daily_sessions').select('sessions_completed, total_minutes').eq('email', toEmail).eq('date', d.date).maybeSingle();
    const row = { email: toEmail, date: d.date, sessions_completed: (cur?.sessions_completed || 0) + d.sessions_completed, total_minutes: (cur?.total_minutes || 0) + d.total_minutes, updated_at: new Date().toISOString() };
    const { error } = await supabase.from('pomo_daily_sessions').upsert(row, { onConflict: 'email,date' });
    if (error) throw new Error('days: ' + error.message);
    await supabase.from('pomo_daily_sessions').update({ total_minutes: 0, sessions_completed: 0 }).eq('email', fromEmail).eq('date', d.date);
    res.days++;
  }

  // All-time minutes, then the two student rows. The newer account gives up
  // its Google link first (google_email is unique), then the older one takes it.
  res.minutes = from.all_time_minutes || 0;
  const now = new Date().toISOString();
  let { error: fe } = await supabase.from('students')
    .update({ all_time_minutes: 0, merged_into: toEmail, google_email: null, google_link_source: null })
    .eq('email', fromEmail).is('merged_into', null);
  if (fe) throw new Error('moving the newer account: ' + fe.message);
  const toPatch = { all_time_minutes: (to.all_time_minutes || 0) + res.minutes };
  if (!to.google_email) Object.assign(toPatch, { google_email: googleEmail, google_link_source: 'request', google_linked_at: now });
  const { error: te } = await supabase.from('students').update(toPatch).eq('email', toEmail);
  if (te) throw new Error('updating the older account: ' + te.message);

  // Streak on the older account, now that it has the extra ticks.
  try {
    const today = todayForStreak();
    const batch = to.batch || 'C';
    const [{ data: scheduled }, completedRows] = await Promise.all([
      supabase.from('schedule_tasks').select('date').eq('batch', batch).lte('date', today).order('date', { ascending: false }),
      fetchAllRows(() => supabase.from('task_progress').select('date').eq('email', toEmail).eq('completed', true).lte('date', today)),
    ]);
    const scheduledDates = [...new Set((scheduled || []).map((r) => r.date))];
    const completedDates = new Set(completedRows.map((r) => r.date));
    const streak = computeStreak(streakScheduledDatesFor(scheduledDates, completedDates), completedDates, today);
    await supabase.from('students').update({ current_streak: streak }).eq('email', toEmail);
    res.streak = streak;
  } catch (e) { /* the daily job fixes it */ }
  return res;
}

// Rough "is this the same person" check for /team: near-identical emails
// (a typo in the part before @, or in the domain) or the same name.
export function editDistance(a, b, max = 3) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}
export function matchReason(a, b) {
  const [la, da] = a.email.split('@'), [lb, db] = b.email.split('@');
  if (la && lb && la === lb && da !== db) return 'same email, different domain (' + da + ' / ' + db + ')';
  const domainClose = da === db || editDistance(da || '', db || '', 2) <= 2;
  if (domainClose && la.length >= 4 && editDistance(la, lb, 2) <= 2) return 'nearly the same email';
  const na = String(a.display_name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const nb = String(b.display_name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (na.length >= 4 && na === nb) return 'same name';
  return null;
}
