// Scheduled function (see netlify.toml) — runs once a day and recomputes
// EVERY student's streak, storing it in students.current_streak.
//
// This is the half of the streak-caching change that handles a streak
// changing *without* a write happening: a student who simply stops doing
// tasks should see their streak correctly reach 0 the next time anyone
// looks, even though no task_progress row was ever written to trigger
// that. complete-task.js (the other half) handles the opposite case —
// updating the ONE student who just ticked something, immediately, so
// today's completion shows up right away instead of waiting for this
// job to run again.
//
// Same batched-query shape team-students.js already uses for every
// student at once (one scheduled-dates query, one task_progress query
// covering everyone, grouped by email in JS) — not a per-student query
// loop, and not a new algorithm: this calls the exact same
// computeStreak() every other streak-computing call site already uses,
// so there's no way for this job's numbers to disagree with what
// complete-task.js or the (still-live, unswitched) read sites compute.
// Uses fetchAllRows for the task_progress fetch specifically — see that
// helper's own comment in lib/supabase.js for a real, already-shipped
// bug this caught: task_progress already has thousands of completed
// rows, past PostgREST's default per-response cap, so team-students.js's
// identical unbounded query (already live) has been silently building
// its streak/task-count numbers from an incomplete slice of real data
// the whole time. Fixed there too, same commit.
import { getSupabase, json, todayForStreak, computeStreak, fetchAllRows, streakScheduledDatesFor } from './lib/supabase.js';

// Reads only the last WINDOW_DAYS of ticks (2026-12-14, to stop this job's read growing every
// day). The walk over those dates is the same as the first part of a walk over all dates, so a
// streak that breaks inside the window is already exact; a student whose streak is still unbroken
// at the window's oldest date gets their full history read and walked the original way.
const WINDOW_DAYS = 21;

function addDaysISO(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// computeStreak()'s walk, also saying whether it ran out of dates without a break.
function walkStreak(datesDesc, completedDates, today) {
  let streak = 0;
  for (const date of datesDesc) {
    if (completedDates.has(date)) { streak++; continue; }
    if (date === today) continue;
    return { streak, broke: true };
  }
  return { streak, broke: false };
}

export async function handler() {
  const supabase = getSupabase();
  const today = todayForStreak();
  const windowStart = addDaysISO(today, -WINDOW_DAYS);

  let studentsResult, scheduledResult, completed;
  try {
    [studentsResult, scheduledResult, completed] = await Promise.all([
      // batch added 2026-09-28 — each student's own scheduledDates walk
      // below now comes from THEIR batch specifically, not one shared
      // global set (see the grouping right below).
      supabase.from('students').select('email, batch'),
      supabase.from('schedule_tasks').select('date, batch').lte('date', today).order('date', { ascending: false }),
      fetchAllRows(() => supabase.from('task_progress').select('email, date').eq('completed', true).gte('date', windowStart).lte('date', today)),
    ]);
  } catch (err) {
    return json(500, { error: err.message });
  }
  const { data: students, error: studentsErr } = studentsResult;
  const { data: scheduled, error: schedErr } = scheduledResult;
  const err = studentsErr || schedErr;
  if (err) return json(500, { error: err.message });

  // Grouped per batch — a student's streak must only ever be walked
  // against their OWN batch's scheduled dates, or a second batch's
  // schedule would silently corrupt everyone's streak the moment it
  // exists. batch on a row may be missing pre-migration; falls back to
  // 'C', matching the schema's own default.
  const scheduledDatesByBatch = new Map();
  for (const row of scheduled) {
    const batch = row.batch || 'C';
    if (!scheduledDatesByBatch.has(batch)) scheduledDatesByBatch.set(batch, new Set());
    scheduledDatesByBatch.get(batch).add(row.date);
  }

  const completedByEmail = new Map();
  for (const row of completed) {
    if (!completedByEmail.has(row.email)) completedByEmail.set(row.email, new Set());
    completedByEmail.get(row.email).add(row.date);
  }

  const emails = students.map(s => s.email);
  // Union each student's OWN completed dates into their own batch's
  // scheduledDates walk, not just the global schedule_tasks-derived list
  // — see streakScheduledDatesFor()'s own comment for why this matters (a
  // schedule content edit that removes an already-past, already-
  // completed date must never silently erase real, already-earned
  // streak days, without needing schedule_tasks to carry stale content
  // just to keep the checklist UI in sync).
  const streaks = students.map(s => {
    const scheduledDates = [...(scheduledDatesByBatch.get(s.batch || 'C') || new Set())].filter(d => d >= windowStart);
    const personal = completedByEmail.get(s.email) || new Set();
    const merged = streakScheduledDatesFor(scheduledDates, personal);
    const w = walkStreak(merged, personal, today);
    return w.broke ? w.streak : null; // null: unbroken at the window edge, needs full history
  });

  const needFull = students.filter((s, i) => streaks[i] === null).map(s => s.email);
  if (needFull.length) {
    const fullByEmail = new Map(needFull.map(e => [e, new Set()]));
    try {
      for (let i = 0; i < needFull.length; i += 100) {
        const chunk = needFull.slice(i, i + 100);
        const rows = await fetchAllRows(() => supabase.from('task_progress').select('email, date').eq('completed', true).lte('date', today).in('email', chunk));
        for (const row of rows) fullByEmail.get(row.email)?.add(row.date);
      }
    } catch (err) {
      return json(500, { error: err.message });
    }
    students.forEach((s, i) => {
      if (streaks[i] !== null) return;
      const scheduledDates = scheduledDatesByBatch.get(s.batch || 'C') || new Set();
      const personal = fullByEmail.get(s.email) || new Set();
      streaks[i] = computeStreak(streakScheduledDatesFor([...scheduledDates], personal), personal, today);
    });
  }

  // A real UPDATE via update_student_streaks (see schema.sql), not
  // .upsert() — a partial-column upsert here fails outright, since
  // Postgres validates an INSERT ... ON CONFLICT's candidate row against
  // NOT NULL constraints (students.display_name has one) before it even
  // checks for a conflict, even though every row here already exists and
  // should only ever hit the UPDATE branch. Confirmed this exact failure
  // mode directly on a disposable test student before reaching this fix.
  const { error: rpcError } = await supabase.rpc('update_student_streaks', { p_emails: emails, p_streaks: streaks });
  if (rpcError) return json(500, { error: rpcError.message });

  return json(200, { students_updated: emails.length });
}
