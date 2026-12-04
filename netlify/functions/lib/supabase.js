import { createClient } from '@supabase/supabase-js';
import { getBatchConfig, batchTitles } from './batches.js';
import ws from 'ws';
import crypto from 'node:crypto';
import { piracyStatusEmbed } from './piracy.js';

// The fixed set of subject ids site_notes.subject/site_lectures.subject
// are validated against — mirrors notes-data.json's own subjects[].id
// list (gate-da-free-notes.html's subject tabs) by hand, the same
// "can't import a JSON/JS file across this particular boundary, so keep
// a synced copy with a pointer comment" tradeoff already accepted for
// admin/config.yml's own tag list vs. gate-da-subjects.js. team.js keeps
// its own client-side mirror of this same list for its subject <select>.
// Keep both in sync with notes-data.json's subjects[].id by hand if that
// ever changes.
export const SITE_DATA_SUBJECT_IDS = [
  'linear-algebra', 'probability', 'statistics', 'calculus',
  'machine-learning', 'ai', 'python', 'data-structures', 'algorithms', 'dbms',
  // Second Machine Learning group on the resources page (2026-10-15), see SUBJECT_GROUPS in gate-da-free-notes.html.
  'machine-learning-scratch',
];

let client = null;

// Reads an environment variable in both runtimes this code runs in: a
// regular Netlify Function (Node: process.env) and the Edge Function
// wrapper (netlify/edge-functions/tracker-data-edge.js, Deno: Netlify.env).
function envVar(name) {
  const edge = globalThis.Netlify && globalThis.Netlify.env && globalThis.Netlify.env.get(name);
  if (edge) return edge;
  return typeof process !== 'undefined' && process.env ? process.env[name] : undefined;
}

export function getSupabase() {
  if (!client) {
    // supabase-js constructs a Realtime client eagerly even though these
    // functions never subscribe to anything — it needs a WebSocket ctor to
    // do that, which isn't a guaranteed global across every Lambda/Node
    // runtime a Netlify Function might execute on. Supplying `ws` avoids a
    // hard crash on every single request in environments without one.
    client = createClient(envVar('SUPABASE_URL'), envVar('SUPABASE_SERVICE_KEY'), {
      realtime: { transport: ws },
    });
  }
  return client;
}

// PostgREST caps a single response at a fixed row limit (this project's
// Supabase instance: 1000) regardless of how many rows actually match —
// a real bug, confirmed directly, not a theoretical one: task_progress
// alone already has 2,595 completed rows as of 2026-09, so any unbounded
// `.select()` over it (team-students.js's and daily-streak-snapshot.js's
// bulk streak/task-count queries both did this) was silently returning
// only the first 1,000 and building its per-student maps from an
// incomplete slice of the real data, with no error or warning — it just
// looked like a normal, successful response. `buildQuery` must be a
// function returning a *fresh* unexecuted query builder each call (not
// an already-built one), since `.range()` has to be chained onto a new
// invocation each page — reusing one builder object across iterations
// doesn't correctly re-scope the range.
export async function fetchAllRows(buildQuery, pageSize = 1000) {
  let allRows = [];
  let from = 0;
  for (;;) {
    const { data, error } = await buildQuery().range(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    allRows = allRows.concat(data);
    if (data.length < pageSize) break;
    from += pageSize;
  }
  return allRows;
}

// Bumped by hand whenever a client/server *contract* change ships for the
// progress tracker (e.g. today's Pomodoro completion payload shape) — not
// on every deploy. progress.js polls /version against this and auto-
// reloads on a mismatch, so a tab left open across a deploy like today's
// (old JS silently sending a request shape the new server no longer
// accepts) doesn't stay stuck indefinitely waiting for someone to notice
// and manually refresh.
export const CLIENT_VERSION = '2026-12-04-3';

// How far the requesting device's clock is ahead of the server's (negative
// if behind), from the clientNow (epoch ms) the tracker sends. Pomodoro end
// times are device timestamps, so comparing them with the server clock
// misfires on a device whose clock is off (a real case ran ~1.5 min fast).
// Bounded to 6h; anything missing or wilder counts as 0 (old clients, junk).
export function clockSkewMs(clientNow) {
  const n = Number(clientNow);
  if (!Number.isFinite(n)) return 0;
  const skew = n - Date.now();
  return Math.abs(skew) <= 6 * 3600 * 1000 ? skew : 0;
}

export function json(statusCode, body) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
}

// Netlify Functions auto-populate context.clientContext.user from a valid
// Identity JWT sent in the request's Authorization header (standard
// Netlify behavior, the same mechanism git-gateway already relies on for
// the blog CMS at /admin) — no custom JWT verification needed here.
// Gated on an explicit 'admin' role rather than "any logged-in Identity
// user", since the same Identity login also covers the blog CMS, and a
// blog writer has no reason to reach /team's student data or Discord
// webhook controls. The role itself is assigned per-user in the Netlify
// Identity dashboard (a one-time manual step, not something committable —
// same category as Identity/git-gateway setup itself).
export function requireAdmin(context) {
  // Local-dev-only bypass — Netlify Identity can never authenticate
  // against localhost at all (no real domain to issue a JWT for), which
  // is exactly why /team's real login flow has only ever been testable
  // on the deployed site, or via a throwaway script invoking a handler()
  // directly with a hand-built context (see CLAUDE.md's /team section).
  // NETLIFY_DEV is set exclusively by `netlify dev` itself (confirmed
  // directly: reads 'true' locally, undefined in every real deploy
  // context) and is read from this function's own process environment —
  // nothing a request sends can influence it, so this can't be triggered
  // outside an actual local `netlify dev` session no matter what a
  // client does.
  if (process.env.NETLIFY_DEV === 'true') {
    return { authorized: true, user: { email: 'dev-admin@localhost', app_metadata: { roles: ['admin'] } } };
  }
  const roles = context?.clientContext?.user?.app_metadata?.roles || [];
  if (!roles.includes('admin')) {
    return { authorized: false, response: json(401, { error: 'unauthorized' }) };
  }
  return { authorized: true, user: context.clientContext.user };
}

// "Today" as a calendar date in IST (the site's audience), not the
// function runtime's own timezone. Netlify Functions run on infrastructure
// with no guaranteed local timezone (typically UTC) — for roughly the
// first 5.5 hours of every IST calendar day, naive `new Date()`-based
// "today" logic on the server disagrees with what students actually see
// on their own devices (which compute "today" from the browser's local
// time, correctly IST for this audience), silently treating same-day
// completions as belonging to "yesterday".
const IST_FORMATTER = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });
export function todayIST() {
  return IST_FORMATTER.format(new Date());
}

// The IST calendar date before todayIST() — used by discord-dispatch.js's
// 'daily_leader' source to report on the day that just fully ended, not
// the in-progress one.
export function yesterdayIST() {
  const d = new Date(todayIST() + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

// First day of the current IST calendar month — used to scope the
// Discord posts' "record" line to this month only, resetting naturally
// on the 1st with no separate reset job needed (just a >= filter that
// moves forward every time todayIST() rolls into a new month).
export function monthStartIST() {
  return todayIST().slice(0, 7) + '-01';
}

// Monday of the current ISO week, based on the IST calendar date. Same
// Monday-start-week convention progress.js's mondayOf() already uses
// client-side for the calendar's "Week N" labels. Used to key the
// pomodoro leaderboard's per-week rows.
export function weekStartIST() {
  const d = new Date(todayIST() + 'T00:00:00Z');
  const day = d.getUTCDay(); // 0=Sun, 1=Mon, ...
  const diff = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + diff);
  return d.toISOString().slice(0, 10);
}

// The IST hour-of-day (0-23) a given ms-epoch timestamp falls in — used
// to attribute a completed session to "what time was it" for the
// pomo_hourly_activity histogram (see pomodoro-complete.js), same
// Asia/Kolkata reasoning as todayIST() above, just for the hour instead
// of the date. hour12:false can format midnight as "24" rather than "0"
// on some ICU builds, so the result is taken mod 24 rather than trusted
// as-is.
const IST_HOUR_FORMATTER = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Kolkata', hour: 'numeric', hour12: false });
export function hourIST(epochMs) {
  return Number(IST_HOUR_FORMATTER.format(new Date(epochMs))) % 24;
}

// The Monday exactly one week before a given week_start — used to look
// up "the week before this one" for a rank comparison (pomodoro-
// leaderboard.js's week_start_rank, tracker-data.js's
// previous_week_rank) that's the same for every viewer regardless of
// when they check, unlike a client-side "since my last poll" comparison.
export function weekBefore(weekStart) {
  const d = new Date(weekStart + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - 7);
  return d.toISOString().slice(0, 10);
}

// The schedule starts Aug 1 2026, so streak math needs the same floor as
// the frontend's clamped "today" (see DEMO_TODAY_FLOOR in progress.js) —
// without it, a completion on the frontend's Aug 1 "today" would have
// server-side streak logic still looking for scheduled dates <= the real
// (pre-Aug-1) date, find nothing, and always report streak 0. Self-
// expiring: todayIST() has been past this floor since 2026-08-01, so it's
// already a no-op — kept only so streak.js and pomodoro-leaderboard.js
// (both of which need this) can't drift out of sync on when to drop it.
const DEMO_TODAY_FLOOR = '2026-08-01';
export function todayForStreak() {
  const real = todayIST();
  return real > DEMO_TODAY_FLOOR ? real : DEMO_TODAY_FLOOR;
}

// Consecutive-day streak given every scheduled date (most-recent first)
// and the set of dates a student actually completed something on. Shared
// by streak.js (one student) and pomodoro-leaderboard.js (every row on
// the board, batched into two queries total instead of one /streak call
// per row) so the two can't disagree on the same student's number. A
// "rest day" with nothing scheduled neither extends nor breaks the streak;
// today gets a pass if nothing's ticked yet since the day isn't over.
export function computeStreak(scheduledDatesDesc, completedDates, today) {
  let streak = 0;
  for (const date of scheduledDatesDesc) {
    if (completedDates.has(date)) { streak++; continue; }
    if (date === today) continue;
    break;
  }
  return streak;
}

// A schedule reload (see scripts/load-schedule.mjs, "full replace for
// every date the CSV covers") can remove an already-past date's tasks
// entirely — e.g. a re-supplied schedule that genuinely has nothing for
// a given day. computeStreak() only ever counts a date that appears in
// its scheduledDatesDesc input, so a date vanishing from schedule_tasks
// silently erases any streak credit a student had already earned for
// it, even though they did real, completed work that day (caught
// directly 2026-09-16: every high-streak student dropped by exactly 2
// the moment two already-completed days were removed from a reloaded
// schedule). The correct fix isn't to keep stale task content in
// schedule_tasks just to protect the streak number — that would leave
// the checklist UI showing tasks that don't match the real, current
// schedule. Instead: union in this ONE student's own completed dates,
// per student, not a global change to what counts as "scheduled" for
// everyone. This is always safe to do — a task_progress row can only
// ever exist for a task that was genuinely shown to this student on the
// checklist at some point (there's no other way to create one), so
// "I completed something on this date" is itself sufficient proof the
// date was a real checkpoint for THEM, independent of whatever
// schedule_tasks says about it now. A student who never touched a given
// date isn't affected at all — nothing is added to their walk.
export function streakScheduledDatesFor(globalScheduledDatesDesc, personalCompletedDates) {
  if (!personalCompletedDates.size) return globalScheduledDatesDesc;
  const merged = new Set(globalScheduledDatesDesc);
  for (const date of personalCompletedDates) merged.add(date);
  return [...merged].sort().reverse();
}

// Parses a Postgres `timestamp` (without time zone) column's string value
// as the UTC instant it actually is — confirmed as a real bug, not just
// theoretical: pomo_active_session.updated_at is written via
// `.toISOString()` (genuinely UTC) but comes back from Postgres/PostgREST
// without a trailing "Z" (e.g. "2026-08-20T14:29:46.871", since the
// column type has no timezone info to include). Plain `new Date(...)`
// parses a timezone-less string as *local time to whatever machine runs
// the parsing* — on a dev machine set to IST that silently shifted an
// "updated 6 minutes ago" row 5.5 hours into the past, showing "340
// minutes ago" instead. Appending "Z" makes the UTC instant explicit
// instead of leaving it to the runtime's ambient timezone, same
// "never trust an implicit timezone" principle as todayIST() above.
export function parseUtcTimestamp(pgTimestamp) {
  return new Date(pgTimestamp.endsWith('Z') ? pgTimestamp : pgTimestamp + 'Z');
}

// A student currently gated for an inappropriate name (needs_rename=true)
// is excluded entirely from every public leaderboard/ranking computation
// below — not just hidden from the visible rows, but excluded from rank/
// count math too, so nobody else's displayed rank silently shifts because
// of someone who isn't even shown. Added on direct request ("can we
// momentarily hide him from showing in the leaderboard once a flag check
// comes true till it is resolved?") — resolves itself automatically the
// moment needs_rename clears (a successful rename), no separate unhide
// step anywhere. Best-effort: a lookup failure here just means nobody
// gets excluded this one time, never a reason to break an otherwise-
// working leaderboard. Almost always returns an empty set in practice —
// this whole feature is designed so very few students are ever
// simultaneously flagged and unresolved.
export async function fetchFlaggedEmails(supabase) {
  try {
    const { data } = await supabase.from('students').select('email').eq('needs_rename', true);
    return new Set((data || []).map((r) => r.email));
  } catch (e) {
    console.error('fetchFlaggedEmails: lookup failed', e);
    return new Set();
  }
}

// PostgREST's not.in filter needs a raw "(...)" list literal, not a plain
// JS array — confirmed directly, not assumed: supabase-js's usual array
// form for .not(col, 'in', array) fails to parse ("failed to parse
// filter"), only this raw string form works. Emails are validated/
// lowercased before ever being stored, so they can't contain a literal
// double-quote, but escaping defensively costs nothing. Returns null
// when there's nothing to exclude, so every call site can skip applying
// the filter entirely in the common (nobody flagged) case, keeping that
// case's query identical to before this feature existed.
export function notInEmailList(emails) {
  if (!emails || emails.size === 0) return null;
  return '(' + [...emails].map((e) => '"' + String(e).replace(/"/g, '\\"') + '"').join(',') + ')';
}

// Top 5 by focus minutes logged *last week* (Mon-start, IST), keyed to
// pomodoro_stats.total_minutes for the week before this one. Shared by
// tracker-data.js (the page-load batch, for the main-page champions card)
// and discord-dispatch.js's 'weekly_leaderboard' source (the Monday-
// morning Discord post) so the two can't drift out of sync on this logic.
// Live status is fetched unconditionally, same as fetchTodayLeaders below
// — the Discord caller just doesn't render it (a static embed has no
// pulsing dot to show), so the extra query there is harmless, same
// tradeoff already accepted for the daily post's fetchTodayLeaders call.
export async function fetchLastWeekLeaders(supabase, email) {
  const weekStart = weekBefore(weekStartIST());
  const prevWeekStart = weekBefore(weekStart);
  // Parallelized 2026-10-01: this used to run up to ~10 Supabase round
  // trips strictly one after another, and each one is expensive from a
  // Netlify Function (the functions run far from the database), so this
  // single helper was most of tracker-data's 3-5s. Now three waves, each a
  // Promise.all of queries that don't depend on each other. Output is
  // byte-identical to the sequential version (verified side by side
  // against production data before shipping).
  //
  // Wave 1: nothing here depends on anything else.
  const [flaggedEmails, prevWeekResult, viewerStatsResult] = await Promise.all([
    fetchFlaggedEmails(supabase),
    supabase
      .from('pomodoro_stats')
      .select('email, total_minutes')
      .eq('week_start', prevWeekStart)
      .order('total_minutes', { ascending: false }),
    email
      ? supabase.from('pomodoro_stats').select('total_minutes').eq('email', email).eq('week_start', weekStart).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  const flaggedFilter = notInEmailList(flaggedEmails);
  if (prevWeekResult.error) throw new Error(prevWeekResult.error.message);
  const prevRankByEmail = Object.fromEntries(prevWeekResult.data.map((s, i) => [s.email, i + 1]));

  // Wave 2: needs the flagged filter (and the viewer's own minutes).
  let statsQuery = supabase
    .from('pomodoro_stats')
    .select('email, total_minutes')
    .eq('week_start', weekStart)
    .order('total_minutes', { ascending: false })
    .limit(5);
  if (flaggedFilter) statsQuery = statsQuery.not('email', 'in', flaggedFilter);
  const viewerEligible = !!email && !flaggedEmails.has(email);
  const viewerStats = viewerEligible ? viewerStatsResult.data : null;
  let countQuery = null;
  if (viewerStats) {
    countQuery = supabase
      .from('pomodoro_stats')
      .select('*', { count: 'exact', head: true })
      .eq('week_start', weekStart)
      .gt('total_minutes', viewerStats.total_minutes);
    if (flaggedFilter) countQuery = countQuery.not('email', 'in', flaggedFilter);
  }
  const [statsResult, countResult] = await Promise.all([
    statsQuery,
    countQuery || Promise.resolve({ count: null, error: null }),
  ]);
  const { data: stats, error: statsError } = statsResult;
  if (statsError) throw new Error(statsError.message);
  if (!stats.length) return { weekStart, leaders: [], viewerRank: null };
  if (viewerEligible && viewerStatsResult.error) throw new Error(viewerStatsResult.error.message);

  // Wave 3: per-row details for the top 5, plus the viewer in the same
  // lookups (no extra round trips for their own gap row).
  const topEmails = stats.map(s => s.email);
  const lookupEmails = email && !topEmails.includes(email) ? topEmails.concat([email]) : topEmails;
  const [studentsResult, allTimeMinutesByEmail, liveStatusByEmail] = await Promise.all([
    supabase.from('students').select('email, display_name').in('email', topEmails),
    fetchAllTimeMinutesByEmail(supabase, lookupEmails),
    fetchLiveStatusByEmail(supabase, lookupEmails),
  ]);
  if (studentsResult.error) throw new Error(studentsResult.error.message);
  const nameByEmail = Object.fromEntries(studentsResult.data.map(s => [s.email, s.display_name]));

  const leaders = stats.map((s) => ({
    display_name: nameByEmail[s.email] || 'Anonymous',
    total_minutes: s.total_minutes,
    all_time_minutes: allTimeMinutesByEmail[s.email] || 0,
    is_me: !!email && s.email === email,
    previous_week_rank: prevRankByEmail[s.email] ?? null,
    ...liveStatusByEmail[s.email],
  }));

  // A student outside last week's top 5 otherwise has no way to see where
  // they actually stood.
  let viewerRank = null;
  const viewerInTop = leaders.some(l => l.is_me);
  if (viewerStats && !viewerInTop) {
    if (countResult.error) throw new Error(countResult.error.message);
    viewerRank = { rank: (countResult.count || 0) + 1, total_minutes: viewerStats.total_minutes, all_time_minutes: allTimeMinutesByEmail[email] || 0, previous_week_rank: prevRankByEmail[email] ?? null, ...liveStatusByEmail[email] };
  }

  return { weekStart, leaders, viewerRank };
}

// "Live now" status for a set of emails — a student counts as currently
// in a focus session if their pomo_active_session row (the cross-device
// sync mirror savePomoActiveState writes to, see progress.js) says
// running=true AND their current phase's countdown hasn't finished yet.
// running alone isn't enough: a browser tab closed mid-session without a
// final sync leaves the row stuck at running=true forever, so
// phase_end_at (ms epoch, only meaningful while running — see
// schema.sql) still being in the future is what actually confirms the
// session hasn't just been left stale — this naturally "expires" a dead
// session once its nominal length is up, without needing a heartbeat.
// mode ('work' | 'break') is what drives the Status column for someone
// who IS live; updated_at backs "last seen" for anyone with a session
// row who isn't. Shared by pomodoro-leaderboard.js's weekly top-20 board
// and fetchTodayLeaders' daily leaders, so the two can't disagree on
// what counts as "live".
export async function fetchLiveStatusByEmail(supabase, emails) {
  if (!emails.length) return {};
  const { data: activeSessions, error } = await supabase
    .from('pomo_active_session')
    .select('email, running, phase_end_at, mode, total_seconds, updated_at')
    .in('email', emails);
  if (error) throw new Error(error.message);
  return liveStatusFromSessions(emails, activeSessions, Date.now());
}

// The same computation from already-fetched pomo_active_session rows (also
// used by lib/board-cache.js, whose snapshot functions return these rows).
export function liveStatusFromSessions(emails, activeSessions, now) {
  const sessionByEmail = Object.fromEntries((activeSessions || []).map(r => [r.email, r]));
  const result = {};
  for (const email of emails) {
    const session = sessionByEmail[email];
    const live = session && session.running && session.phase_end_at && session.phase_end_at > now ? session : null;
    result[email] = {
      is_live: !!live,
      pomo_status: live?.mode || null,
      pomo_phase_end_at: live?.phase_end_at || null,
      // Total phase length (customizable per student, 1-120min for work —
      // see POMO_WORK_MAX_MINUTES — plus break lengths) alongside the
      // deadline itself, so a viewer-side progress bar (see pomoTimerHtml
      // in progress.js) can show fraction-remaining, not just a countdown
      // number — phase_end_at alone isn't enough for that, since two
      // students' sessions can be different lengths.
      pomo_phase_total_seconds: live?.total_seconds || null,
      pomo_last_seen_at: (!live && session) ? parseUtcTimestamp(session.updated_at).getTime() : null,
    };
  }
  return result;
}

// Global count of students in a live focus/break session RIGHT NOW —
// same is-live definition as fetchLiveStatusByEmail just above (running
// AND phase_end_at still in the future), just counted across every
// student instead of looked up for a specific list of emails. Powers
// the Today card's busy meter (progress.js's hourlyBusyMeterHtml) —
// unlike the hourly bar chart (a cumulative, all-time histogram of past
// completed sessions), this is a genuinely live number that changes as
// students start/finish sessions, so it's polled independently (see
// live-count.js) rather than only fetched once at page load.
//
// Also records/returns the all-time high (see live_count_stats,
// update_live_count_max in schema.sql) — the meter's scale used to be a
// hardcoded guess at what counts as "fully Intense" (first 10, then
// raised to 20 after production consistently blew past it), which
// needed a person to notice it was miscalibrated and manually bump a
// constant. Self-calibrating instead: min is always 0, max is whatever
// the highest concurrent count anyone's request has ever actually
// observed, updated automatically the moment a new high happens.
export async function fetchLiveCount(supabase) {
  const { count, error } = await supabase
    .from('pomo_active_session')
    .select('*', { count: 'exact', head: true })
    .eq('running', true)
    .gt('phase_end_at', Date.now());
  if (error) throw new Error(error.message);
  const liveCount = count || 0;

  const { data: maxData, error: maxError } = await supabase
    .rpc('update_live_count_max', { p_count: liveCount })
    .maybeSingle();
  if (maxError) throw new Error(maxError.message);

  return { count: liveCount, maxCount: maxData ? maxData.max_count : liveCount };
}

// All-time total focus minutes per email (see all_time_minutes in
// schema.sql) — powers the leaderboard hover tooltip (progress.js).
// Deliberately its own query, never folded into a caller's main students
// select: a pre-migration "column does not exist" error (or any other
// failure) here must never break rendering of a leaderboard's actual
// required fields (display_name, streak, minutes) the way it legitimately
// would if this column were part of that same select. Swallows its own
// error and returns {} on failure — every caller already treats a missing
// entry as "0 all-time minutes", a harmless fallback for a supplementary
// hover number, not something a student is owed credit for.
export async function fetchAllTimeMinutesByEmail(supabase, emails) {
  if (!emails.length) return {};
  const { data, error } = await supabase.from('students').select('email, all_time_minutes').in('email', emails);
  if (error || !data) return {};
  return Object.fromEntries(data.map(s => [s.email, s.all_time_minutes || 0]));
}

// Top 10 by focus minutes logged on a given IST date (todayIST() by
// default), keyed to pomo_daily_sessions.total_minutes — resets by
// construction every midnight IST since a new day is just a new row
// starting from zero. Shared by tracker-data.js (the page-load batch) and
// pomodoro-leaderboard.js (its Focus Mode poll, so the "Today" card
// can auto-refresh alongside the top-20 board on the same request instead
// of needing a poll of its own) so the two can't drift out of sync on this
// logic — and by discord-dispatch.js's 'daily_leader' source, which
// passes yesterdayIST() explicitly to report on the day that just fully
// ended.
// flaggedEmails (optional) — pass an already-fetched Set (see
// fetchFlaggedEmails) to skip a redundant lookup when the caller already
// has one (pomodoro-leaderboard.js, polled every 60s, fetches it once
// and reuses it here rather than querying it twice per poll); omitted,
// this fetches its own, so every other caller stays a simple one-arg-
// shorter call.
// Best-effort About texts ({ email: text }) for leaderboard rows — its own
// query, swallowing errors, so a missing column or hiccup only ever costs
// the About bubbles, never the board (same pattern as the all-time lookup).
export async function fetchAboutTextByEmail(supabase, emails) {
  if (!emails || !emails.length) return {};
  try {
    const { data, error } = await supabase.from('students').select('email, about_text').in('email', emails).not('about_text', 'is', null);
    if (error) return {};
    return Object.fromEntries((data || []).map((r) => [r.email, r.about_text]));
  } catch {
    return {};
  }
}

export async function fetchTodayLeaders(supabase, email, date, flaggedEmails) {
  const today = date || todayIST();
  // Parallelized 2026-10-01 (see fetchLastWeekLeaders for why): two waves
  // instead of up to six sequential round trips. Output unchanged.
  const [flagged, statsResult] = await Promise.all([
    flaggedEmails ? Promise.resolve(flaggedEmails) : fetchFlaggedEmails(supabase),
    supabase.from('pomo_daily_sessions').select('email, total_minutes').eq('date', today),
  ]);
  const { data: allStats, error: statsError } = statsResult;
  if (statsError) throw new Error(statsError.message);
  if (!allStats.length) return { date: today, leaders: [], viewerRank: null };

  const sorted = allStats
    .filter((s) => !flagged.has(s.email))
    .slice()
    .sort((a, b) => b.total_minutes - a.total_minutes || (a.email < b.email ? -1 : a.email > b.email ? 1 : 0));
  const stats = sorted.slice(0, 10);

  // One wave for every per-row lookup, the viewer's own included, so their
  // gap row needs no extra round trips.
  const topEmails = stats.map(s => s.email);
  const lookupEmails = email && !topEmails.includes(email) ? topEmails.concat([email]) : topEmails;
  const [studentsResult, allTimeMinutesByEmail, liveStatusByEmail, aboutTextByEmail] = await Promise.all([
    supabase.from('students').select('email, display_name').in('email', topEmails),
    fetchAllTimeMinutesByEmail(supabase, lookupEmails),
    fetchLiveStatusByEmail(supabase, lookupEmails),
    fetchAboutTextByEmail(supabase, lookupEmails),
  ]);
  if (studentsResult.error) throw new Error(studentsResult.error.message);
  const nameByEmail = Object.fromEntries(studentsResult.data.map(s => [s.email, s.display_name]));

  const leaders = stats.map(s => ({
    display_name: nameByEmail[s.email] || 'Anonymous',
    total_minutes: s.total_minutes,
    all_time_minutes: allTimeMinutesByEmail[s.email] || 0,
    about: aboutTextByEmail[s.email] || null,
    is_me: !!email && s.email === email,
    ...liveStatusByEmail[s.email],
  }));

  // A student outside today's top 10 otherwise has no way to see where
  // they actually stand.
  let viewerRank = null;
  const viewerInTop = leaders.some(l => l.is_me);
  if (email && !viewerInTop) {
    const viewerIndex = sorted.findIndex(s => s.email === email);
    if (viewerIndex !== -1) {
      viewerRank = { rank: viewerIndex + 1, total_minutes: sorted[viewerIndex].total_minutes, all_time_minutes: allTimeMinutesByEmail[email] || 0, about: aboutTextByEmail[email] || null, ...liveStatusByEmail[email] };
    }
  }

  return { date: today, leaders, viewerRank };
}

// The batch-wide "what hour does everyone actually study" histogram (see
// pomo_hourly_activity in schema.sql) — always exactly 0-24 rows
// (however many hours have accumulated any activity since this shipped),
// never scoped to a student or a date, so this is called unconditionally
// from tracker-data.js the same way fetchSchedule is, regardless of
// whether a viewer is a signed-in student or a guest. Returns a plain
// 24-length array (index === hour) rather than a sparse map, so the
// frontend never needs to guard against a missing hour — any hour with
// no credited sessions yet just reads as zero.
export async function fetchHourlyActivity(supabase) {
  const { data, error } = await supabase
    .from('pomo_hourly_activity')
    .select('hour, session_count, total_minutes');
  if (error) throw new Error(error.message);
  const byHour = Object.fromEntries((data || []).map(r => [r.hour, r]));
  const hours = [];
  for (let h = 0; h < 24; h++) {
    hours.push({ hour: h, session_count: byHour[h]?.session_count || 0, total_minutes: byHour[h]?.total_minutes || 0 });
  }
  return { hours };
}

// The single highest total_minutes any student has logged in one
// calendar day *this month* (monthStartIST()) — distinct from
// fetchTodayLeaders (one day's top few), this looks across every day so
// far this month. Used to give the daily Discord post "how does this
// compare to this month's best" context, not just yesterday's ranking.
// Originally an all-time record with no reset; replaced 2026-09-05 at
// explicit request ("remove the all time lines... just include this
// month's") rather than kept as a second line alongside it — resets
// automatically on the 1st since it's just a >= filter against the
// current month's start, no separate reset job.
export async function fetchMonthlyDailyRecord(supabase) {
  const { data, error } = await supabase
    .from('pomo_daily_sessions')
    .select('email, date, total_minutes')
    .gte('date', monthStartIST())
    .order('total_minutes', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const { data: student, error: studentError } = await supabase
    .from('students').select('display_name').eq('email', data.email).maybeSingle();
  if (studentError) throw new Error(studentError.message);
  return { display_name: student?.display_name || 'Anonymous', total_minutes: data.total_minutes, date: data.date };
}

// Same idea, one level up: the single highest total_minutes any student
// has logged in one CLOSED week that overlaps the current IST calendar
// month — for the weekly Discord post's record line.
//
// Real bug, caught by direct report (a real posted message showing "This
// month's weekly record: Dev — 4.0h" directly under a leaderboard of
// 70+ hour students): the original query filtered by `week_start >=
// monthStartIST()` — i.e. a week only counted if its OWN start date fell
// in the new month. A week starting up to 6 days before month-start can
// still have nearly all its days IN the new month (e.g. week_start
// 2026-08-31 covers Aug 31 - Sep 6, five sixths of it September) but was
// being excluded entirely on a technicality, while the brand-new week
// that had JUST started (mere hours of data) was the only eligible row
// and won by default — a tiny, still-accumulating total presented as "the
// record." Confirmed directly against production: all 24 eligible rows
// were from the week that started that same day.
//
// Fixed two ways: (1) the lower bound is monthStart minus 6 days, not
// monthStart itself, so a week has to merely OVERLAP the month, not start
// inside it — 6 days is always exactly the right margin regardless of
// which weekday a month happens to start on, since a 7-day week can start
// at most 6 days before its own last day. (2) the still-in-progress
// current week is explicitly excluded (`< weekStartIST()`) — comparing a
// few hours of an ongoing week against fully-closed prior weeks was never
// a fair "record" contest to begin with, independent of the month-
// boundary issue.
export async function fetchMonthlyWeeklyRecord(supabase) {
  const monthOverlapStart = addDaysToDateStr(monthStartIST(), -6);
  const currentWeekStart = weekStartIST();
  const { data, error } = await supabase
    .from('pomodoro_stats')
    .select('email, week_start, total_minutes')
    .gte('week_start', monthOverlapStart)
    .lt('week_start', currentWeekStart)
    .order('total_minutes', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const { data: student, error: studentError } = await supabase
    .from('students').select('display_name').eq('email', data.email).maybeSingle();
  if (studentError) throw new Error(studentError.message);
  return { display_name: student?.display_name || 'Anonymous', total_minutes: data.total_minutes, week_start: data.week_start };
}

// Posts one or more embeds (Discord renders each full-width, stacked, in
// one message — up to 10 per message, Discord's own hard limit) to a
// Discord channel webhook — by default the one wired
// to DISCORD_WEBHOOK_URL (set via the channel's Integrations -> Webhooks
// in Discord, stored as an env var, same as the Supabase credentials —
// never hardcoded), or an explicit `webhookUrl` override for a post
// targeting a different channel (see /team, scheduled_posts.webhook_url —
// any post can go to any channel, not just the one env-var default). A
// webhook is just a URL that accepts a POST; no bot process or login
// needed. Posts under the same DISCORD_BOT_USERNAME identity regardless of
// destination, overriding whatever name the webhook itself happens to be
// configured with in Discord, so every post looks like it's coming from
// one consistent account. Throws on failure — every caller is either a
// scheduled function or the dispatcher processing one row at a time, with
// nothing user-facing to degrade gracefully for, so a real error should
// show up in logs rather than fail silently.
export const DISCORD_BOT_USERNAME = 'Department of Propaganda';

// `content`, if given, is plain text shown above the embed — the only
// place a real mention (@everyone, @here, a role `<@&ID>`, a user `<@ID>`)
// can go (Discord ignores mentions written inside embed fields). Discord
// also silently suppresses even literal mention text in a webhook's
// content unless the request explicitly opts in via allowed_mentions,
// specifically to stop APIs from being able to spam a whole server by
// accident — so that's only sent when content is actually provided, not
// on every post. `parse` covers all three mention kinds regardless of
// which one is actually present in `content` — that's safe (Discord only
// pings what's syntactically in the text; granting parse permission for a
// kind that isn't present just does nothing), and simpler than inspecting
// `content` to guess which kinds it needs.
export async function postToDiscordWebhook(embeds, content, webhookUrl) {
  const url = webhookUrl || process.env.DISCORD_WEBHOOK_URL;
  if (!url) throw new Error('DISCORD_WEBHOOK_URL is not set');
  if (embeds.length > 10) throw new Error(`Discord allows at most 10 embeds per message, got ${embeds.length}`);
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      embeds,
      username: DISCORD_BOT_USERNAME,
      ...(content ? { content, allowed_mentions: { parse: ['everyone', 'roles', 'users'] } } : {}),
    }),
  });
  if (!res.ok) throw new Error(`Discord webhook post failed: ${res.status} ${await res.text()}`);
}

// Posts one message to a Telegram channel/chat via the Bot API. botApiBase
// is the bot's API root with its token embedded
// (https://api.telegram.org/bot<TOKEN>) — a scheduled_posts row's
// webhook_url/test_webhook_url double as this for platform: 'telegram'
// rows, same "the endpoint/credential to POST to" role a Discord webhook
// URL already plays, so no separate credential column was needed. chatId
// is the destination *within* that bot's reach (telegram_chat_id /
// telegram_test_chat_id) — unlike a Discord webhook, a bot's API base
// alone doesn't encode which chat to post to. parse_mode: 'HTML' (not
// MarkdownV2) specifically to avoid MarkdownV2's mandatory escaping of a
// long list of punctuation characters anywhere they appear outside real
// markdown syntax — a real footgun for arbitrary student display names,
// which can contain periods/hyphens/parens/etc. HTML mode only needs
// &/</> themselves escaped, which discordMarkdownToTelegramHtml already
// does before introducing its own tags.
export async function postToTelegram(text, chatId, botApiBase) {
  if (!botApiBase) throw new Error('Telegram bot API URL is not set');
  if (!chatId) throw new Error('Telegram chat id is not set');
  const res = await fetch(`${botApiBase.replace(/\/+$/, '')}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true }),
  });
  if (!res.ok) throw new Error(`Telegram sendMessage failed: ${res.status} ${await res.text()}`);
}

// Converts the specific, small subset of Discord markdown that
// resolveScheduledPostEmbed's descriptions actually use (**bold**,
// *italic*, `code`, [text](url), plain \n\n paragraph breaks) into
// Telegram's HTML parse_mode equivalent — order matters: escape raw
// HTML-significant characters first (so a display name with a literal <
// or & can't be misread as a tag), links next, then bold before italic
// (bold's ** would otherwise leave stray single *s for the italic regex
// to chew on if italic ran first).
function discordMarkdownToTelegramHtml(text) {
  return text
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2">$1</a>')
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/\*([^*\n]+)\*/g, '<i>$1</i>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
}

// The Telegram equivalent of resolveScheduledPostEmbed — deliberately
// NOT a parallel reimplementation of all 5 sources' branches. It calls
// resolveScheduledPostEmbed itself and converts the resulting Discord
// embed(s) into one HTML-formatted Telegram message (title becomes a
// bold first line, linked via the embed's own `url` if it has one;
// footer becomes a trailing italic line; color is dropped, Telegram has
// no equivalent). This means every source's data/wording lives in
// exactly one place — a wording or data change to any of the 5 sources
// automatically applies to both platforms, with no way for them to drift
// out of sync the way two independently-written branches eventually
// would. Multiple embeds (not currently produced by any source, but the
// return type allows for it) are joined with a plain divider.
export async function resolveScheduledPostText(supabase, row) {
  const embeds = await resolveScheduledPostEmbed(supabase, row);
  if (!embeds) return null;
  return embeds.map(e => {
    const parts = [];
    if (e.title) {
      const titleHtml = discordMarkdownToTelegramHtml(e.title);
      parts.push(`<b>${e.url ? `<a href="${e.url}">${titleHtml}</a>` : titleHtml}</b>`);
    }
    if (e.description) parts.push(discordMarkdownToTelegramHtml(e.description));
    if (e.footer && e.footer.text) parts.push(`<i>${discordMarkdownToTelegramHtml(e.footer.text)}</i>`);
    return parts.join('\n\n');
  }).join('\n\n———\n\n');
}

// Combines a scheduled_posts row's tag_everyone checkbox and free-text
// extra_mentions field into the single content string postToDiscordWebhook
// actually sends — e.g. tag_everyone=true + extra_mentions="<@&123>" both
// present becomes "@everyone <@&123>". Returns undefined (not '') when
// there's nothing to mention, matching postToDiscordWebhook's own "only
// send content/allowed_mentions when there's actually something" check.
export function buildMentionContent(row) {
  const parts = [];
  if (row.tag_everyone) parts.push('@everyone');
  if (row.extra_mentions) parts.push(row.extra_mentions.trim());
  return parts.length ? parts.join(' ') : undefined;
}

// Validates "YYYY-MM" and returns the [start, end) date range for a SQL query.
export function monthRange(month) {
  if (!/^\d{4}-\d{2}$/.test(month || '')) return null;
  const [y, m] = month.split('-').map(Number);
  const start = `${month}-01`;
  const endMonth = m === 12 ? 1 : m + 1;
  const endYear = m === 12 ? y + 1 : y;
  const end = `${endYear}-${String(endMonth).padStart(2, '0')}-01`;
  return { start, end };
}

// The calendar month before todayIST()'s — used by discord-monthly-
// consistency.js, which runs on the 1st and reports on the month that
// just closed (e.g. an Oct 1 run reports September).
export function previousMonthIST() {
  const today = todayIST();
  const [y, m] = today.slice(0, 7).split('-').map(Number);
  const prevMonth = m === 1 ? 12 : m - 1;
  const prevYear = m === 1 ? y - 1 : y;
  return `${prevYear}-${String(prevMonth).padStart(2, '0')}`;
}

// "Most consistent" for a given "YYYY-MM" month: median daily focus
// minutes, zero-filled across every calendar day of the month (a day with
// no session counts as a real 0, not an excluded day — every day is
// meant to be a work day here) rather than a raw average, so one huge
// binge day can't outrank someone who studied moderately but genuinely
// every day. Only students who registered by the 7th of that month are
// eligible — a 2-3 day-old account with one great day would otherwise
// have too few data points for a median to mean anything. Ties broken by
// total minutes (not just median) as the secondary sort.
export async function computeMonthlyConsistency(supabase, month) {
  const range = monthRange(month);
  if (!range) throw new Error('invalid month');
  const daysInMonth = (new Date(range.end) - new Date(range.start)) / 86400000;
  const cutoff = `${month}-07T23:59:59`;

  const { data: allStudents, error: studentsError } = await supabase
    .from('students')
    .select('email, display_name, created_at, needs_rename')
    .lte('created_at', cutoff);
  if (studentsError) throw new Error(studentsError.message);
  // A currently-flagged student is excluded from this too — the whole
  // point is never publicly naming someone whose display name is
  // pending review, and this result gets posted to Discord/Telegram,
  // more public than the in-app leaderboards. "Currently" flagged, not
  // "flagged at some point during the reported month" — this is about
  // the name as it stands right now, at posting time.
  const students = allStudents.filter((s) => !s.needs_rename);
  if (!students.length) return { month, top: [] };

  const emails = students.map(s => s.email);
  const { data: sessions, error: sessionsError } = await supabase
    .from('pomo_daily_sessions')
    .select('email, date, total_minutes')
    .in('email', emails)
    .gte('date', range.start)
    .lt('date', range.end);
  if (sessionsError) throw new Error(sessionsError.message);

  const minutesByEmailDate = {};
  for (const row of sessions) {
    if (!minutesByEmailDate[row.email]) minutesByEmailDate[row.email] = {};
    minutesByEmailDate[row.email][row.date] = row.total_minutes;
  }

  function median(values) {
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  const results = students.map(s => {
    const byDate = minutesByEmailDate[s.email] || {};
    const values = [];
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${month}-${String(d).padStart(2, '0')}`;
      values.push(byDate[dateStr] || 0);
    }
    return {
      email: s.email,
      display_name: s.display_name,
      medianMinutes: median(values),
      totalMinutes: values.reduce((a, b) => a + b, 0),
    };
  });

  results.sort((a, b) => b.medianMinutes - a.medianMinutes || b.totalMinutes - a.totalMinutes);
  return { month, top: results.slice(0, 3) };
}

// Fills {{placeholders}} in a template string with values from `vars` —
// lets a scheduled_posts row's title/body carry {{name}}/{{hours}}-style
// placeholders for a built-in dynamic source (see discord-dispatch.js)
// while a 'custom' post's literal text just passes through untouched
// (no {{...}} in it to match).
export function renderTemplate(template, vars) {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => (key in vars ? String(vars[key]) : ''));
}

// A 'YYYY-MM-DD' IST calendar date + 'HH:MM' IST wall-clock time -> the
// exact UTC instant it refers to. IST has no DST and a fixed +05:30
// offset, so specifying it directly in the ISO string is both correct and
// simpler than manual arithmetic — the Date constructor does the
// UTC conversion itself.
function istWallClockToUtc(dateStr, timeStr) {
  return new Date(`${dateStr}T${timeStr}:00+05:30`);
}

// 0 (Sun) - 6 (Sat) for a 'YYYY-MM-DD' calendar date, independent of the
// server's own timezone — parsing with an explicit "T00:00:00Z" pins the
// day-of-week to the calendar date itself, not whatever the runtime's
// local offset would otherwise shift it to.
function dateStrDayOfWeek(dateStr) {
  return new Date(dateStr + 'T00:00:00Z').getUTCDay();
}

function addDaysToDateStr(dateStr, days) {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// The real last calendar day of the IST month containing `dateStr` — day 0
// of the *next* month is always the last day of *this* one.
function lastDayOfIstMonth(dateStr) {
  const [y, m] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

// The next UTC instant, strictly after `afterDate` (defaults to now), that
// a scheduled_posts row's recurrence rule refers to — used both when a
// post is saved (its initial next_fire_at) and by discord-dispatch.js
// after every firing (to schedule the next occurrence of a recurring
// post). 'once' just resolves schedule_date/schedule_time directly;
// daily/weekly/monthly walk forward one IST calendar day at a time
// (bounded to 32 days — comfortably more than any of the three actually
// need) checking the recurrence rule against each date, since extracting
// a day-of-week or day-of-month from an already-UTC Date object would be
// server-timezone-dependent in a way plain date-string arithmetic isn't.
// schedule_day_of_month is clamped to the real last day of a short month
// (e.g. 31 in a 30-day month resolves to the 30th), never skipped.
export function computeNextFireAt(schedule, afterDate) {
  const after = afterDate || new Date();
  const timeStr = schedule.schedule_time;

  if (schedule.schedule_type === 'once') {
    return istWallClockToUtc(schedule.schedule_date, timeStr);
  }

  let dateStr = todayIST();
  for (let i = 0; i < 32; i++) {
    let matches = false;
    if (schedule.schedule_type === 'daily') {
      matches = true;
    } else if (schedule.schedule_type === 'weekly') {
      matches = dateStrDayOfWeek(dateStr) === Number(schedule.schedule_day_of_week);
    } else if (schedule.schedule_type === 'monthly') {
      const day = Number(dateStr.slice(8, 10));
      const target = Math.min(Number(schedule.schedule_day_of_month), lastDayOfIstMonth(dateStr));
      matches = day === target;
    } else {
      throw new Error('invalid schedule_type');
    }
    if (matches) {
      const candidate = istWallClockToUtc(dateStr, timeStr);
      if (candidate > after) return candidate;
    }
    dateStr = addDaysToDateStr(dateStr, 1);
  }
  throw new Error('could not compute next fire time');
}

const SCHEDULED_POST_MEDALS = ['🥇', '🥈', '🥉'];
const SCHEDULED_POST_TRACKER_URL = 'https://taai.live/gate-da-progress-tracker';

function formatHoursDecimal(minutes) {
  return (minutes / 60).toFixed(1) + 'h';
}

function monthLabel(month) {
  return new Date(month + '-01T00:00:00').toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

// {{name}}/{{hours}} for rank 1 (matching the single-entity sources'
// convention), plus {{name2}}/{{hours2}} through {{nameN}}/{{hoursN}} for
// every other rank — lets a ranked-list source's body template reference
// each position individually (e.g. "shoutout to {{name}}, {{name2}} and
// {{name3}}!") instead of only being able to override the title. An
// unmatched placeholder (e.g. {{name4}} when only 3 leaders exist) just
// renders blank, same as renderTemplate already does for any unknown key.
function rankedVars(list, minutesKey) {
  const vars = {};
  list.forEach((entry, i) => {
    const suffix = i === 0 ? '' : String(i + 1);
    vars['name' + suffix] = entry.display_name;
    vars['hours' + suffix] = formatHoursDecimal(entry[minutesKey]);
  });
  return vars;
}

// Appended to the daily/weekly Discord posts so they carry "how does this
// compare to this month's best" context, not just the current
// day's/week's ranking in isolation. Returns '' (not thrown) when there's
// no record yet, matching resolveScheduledPostEmbed's own "nothing to
// show yet" tolerance rather than failing the whole post over it. Used to
// be an all-time record with no reset, shown alongside a second monthly
// line; replaced by this alone 2026-09-05 at explicit request.
async function monthlyDailyRecordLine(supabase) {
  const record = await fetchMonthlyDailyRecord(supabase);
  if (!record) return '';
  return `\n\n🗓️ *This month's daily record: **${record.display_name}** — ${formatHoursDecimal(record.total_minutes)}, set ${record.date}*`;
}
async function monthlyWeeklyRecordLine(supabase) {
  const record = await fetchMonthlyWeeklyRecord(supabase);
  if (!record) return '';
  return `\n\n🗓️ *This month's weekly record: **${record.display_name}** — ${formatHoursDecimal(record.total_minutes)}, week of ${record.week_start}*`;
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// Median (not mean — one binge-hours student shouldn't swing a whole-batch
// read the way it would an average, same reasoning already used for the
// "consistency" figures elsewhere in this file) of total_minutes, each
// week computed independently over its OWN full active population —
// "it's a batch median," direct instruction 2026-09-21, reverting an
// earlier common-cohort-only version (restricting both weeks to just the
// students active in both of them).
//
// That earlier version was itself a real bug fix at the time (a posted
// ▲71% swing turned out to be almost entirely population churn, not
// genuine behavior change — see git history around 2026-09-07 if this
// needs resurrecting), but it introduced a different, worse problem:
// the exact same calendar week's median stopped being one fixed number
// at all — it silently changed depending on which OTHER week it
// happened to be compared against, since a different comparison implies
// a different intersecting cohort. Confirmed directly against
// production, 2026-09-21: week-of-09-07 measured 17.5h when compared
// against 08-31 (47-student common cohort) but 25.8h when compared
// against 09-14 (a different, 38-student common cohort) — two live
// Discord posts, days apart, reporting two different numbers for the
// identical week, with no way for a reader to know why. A real batch
// median has to mean the same thing regardless of what it's being
// compared to.
async function fetchWeeklyMedians(supabase, weekStart, lastWeekStart) {
  const [thisWeekResult, lastWeekResult] = await Promise.all([
    supabase.from('pomodoro_stats').select('total_minutes').eq('week_start', weekStart),
    supabase.from('pomodoro_stats').select('total_minutes').eq('week_start', lastWeekStart),
  ]);
  if (thisWeekResult.error) throw new Error(thisWeekResult.error.message);
  if (lastWeekResult.error) throw new Error(lastWeekResult.error.message);
  const thisWeek = median(thisWeekResult.data.map((r) => r.total_minutes));
  const lastWeek = median(lastWeekResult.data.map((r) => r.total_minutes));
  if (thisWeek == null || lastWeek == null) return { thisWeek: null, lastWeek: null };
  return { thisWeek, lastWeek };
}

// Core sentence for the standalone 'weekly_batch_trend' source (its own
// post, scheduled to fire right after weekly_leaderboard — see
// resolveScheduledPostEmbed below) — whether the batch's typical (median)
// focus time rose or fell compared to the week before, across the whole
// batch each week, not any one individual's ranking. `weekStart` is
// always the week the post is actually reporting on (fetchLastWeekLeaders'
// own weekBefore(weekStartIST()) result, reused here so both posts report on
// the identical week), so "last week" here means whatever full 7-day
// period preceded THAT week — this falls back correctly across a month
// boundary with no special-casing needed, since a week is just a plain
// date range and doesn't care where a calendar month happens to start or
// end. Returns null (not a thrown error) when there's nothing to report
// yet — nobody logged anything one of the two weeks (only realistic very
// early in the tracker's life) — same "nothing to show" tolerance every
// other source here uses.
async function weeklyBatchTrendText(supabase, weekStart) {
  const { thisWeek, lastWeek } = await fetchWeeklyMedians(supabase, weekStart, weekBefore(weekStart));
  if (thisWeek == null || lastWeek == null) return null;
  const diff = thisWeek - lastWeek;
  const arrow = diff > 0 ? '▲' : diff < 0 ? '▼' : '→';
  const pct = lastWeek > 0 ? Math.round((Math.abs(diff) / lastWeek) * 100) : null;
  const changeText = pct != null
    ? `${arrow} ${pct}% vs last week's ${formatHoursDecimal(lastWeek)}`
    : `${arrow} ${formatHoursDecimal(Math.abs(diff))} vs last week's ${formatHoursDecimal(lastWeek)}`;
  return `📊 Batch median focus time this week: **${formatHoursDecimal(thisWeek)}** (${changeText})`;
}

// "Mon, Jun 15" for a 'YYYY-MM-DD' calendar date — used to head each date
// group in a 'custom' post's merged sections (see resolveScheduledPostEmbed
// below). Parsed with an explicit UTC midnight, same reasoning as
// dateStrDayOfWeek above: pins the formatted weekday to the calendar date
// itself, not whatever the runtime's local offset would otherwise shift it to.
const DATE_HEADING_FORMATTER = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
function formatDateHeading(dateStr) {
  return DATE_HEADING_FORMATTER.format(new Date(dateStr + 'T00:00:00Z'));
}


// Schedule run-out reminder (2026-11-06). For each batch: the last date that
// has a schedule loaded, and how many days are left until then (IST). A batch
// is "off" while site_settings.schedule_reminder_off[batch] equals its current
// last date: the team marked "no more schedule coming" for that schedule. A
// newer schedule moves the last date past the stored one, so reminders come
// back on their own. Batch labels match /team and the tracker.
export const SCHEDULE_BATCH_LABELS = { C: '180 Days Batch C', D: '120 Days - 70 Marks' };
export const SCHEDULE_RUNOUT_DAYS = 5;
// "No more schedule coming" links in the reminder post. The link carries the
// batch and its current last date, signed with a key derived from the
// server-only service key, so it can't be forged and stops working once a
// newer schedule is loaded (the last date changes).
export function scheduleDoneSig(batch, lastDate) {
  return crypto.createHmac('sha256', 'schedule-done:' + (envVar('SUPABASE_SERVICE_KEY') || ''))
    .update(batch + ':' + lastDate).digest('hex').slice(0, 32);
}
export function weeklyPostDoneUrl(sunday) {
  return `https://taai.live/api/schedule-done?w=${sunday}&t=${scheduleDoneSig('weekly', sunday)}`;
}
export function scheduleDoneUrl(batch, lastDate) {
  return `https://taai.live/api/schedule-done?b=${encodeURIComponent(batch)}&d=${lastDate}&t=${scheduleDoneSig(batch, lastDate)}`;
}
// site_settings.schedule_reminder_off holds both reminders' "done" marks:
// {batch: lastDate} for the run-out reminder, {"weekly:<sunday>": true} for
// the weekly schedule-pictures reminder. Missing column = nothing is off.
export async function fetchScheduleReminderOff(supabase) {
  try {
    const { data } = await supabase.from('site_settings').select('*').eq('id', 'main').maybeSingle();
    if (data && data.schedule_reminder_off && typeof data.schedule_reminder_off === 'object') return data.schedule_reminder_off;
  } catch (e) { /* column missing before the migration */ }
  return {};
}
// The Sunday (IST date) of the current Sunday-Monday reminder pair: today if
// it's Sunday, otherwise the most recent Sunday.
export function weeklyPostSunday() {
  const today = todayIST();
  return addDaysToDateStr(today, -dateStrDayOfWeek(today));
}
export async function fetchScheduleRunout(supabase) {
  const today = todayIST();
  const off = await fetchScheduleReminderOff(supabase);
  const out = [];
  const labels = batchTitles(await getBatchConfig(supabase));
  for (const batch of Object.keys(labels)) {
    const { data, error } = await supabase.from('schedule_days').select('date').eq('batch', batch)
      .order('date', { ascending: false }).limit(1);
    if (error) throw new Error(error.message);
    const lastDate = data && data[0] ? data[0].date : null;
    const daysLeft = lastDate
      ? Math.round((Date.parse(lastDate + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000)
      : null;
    out.push({ batch, label: labels[batch], lastDate, daysLeft, off: !!lastDate && off[batch] === lastDate });
  }
  return out;
}

// Resolves a scheduled_posts row into an ARRAY of Discord embeds (a single
// message can carry several — Discord renders them stacked, each
// full-width, which is what the weekly-schedule-style post needs: one
// header card plus one full-width card per subject, not squeezed
// side-by-side into one embed's fields) — pulling live data for a built-in
// source (with the row's title/body used as an override template, falling
// back to hardcoded defaults if blank) or using the row's literal
// title/body/sections as-is for 'custom'. Returns null when there's
// genuinely nothing to post yet (no data for that day/week/month) — same
// silent no-op pattern the tracker's own leaderboard cards use. Every
// branch returns an array (usually length 1) rather than a bare embed
// object, even the single-embed sources, so callers never need to special-
// case "is this one embed or many" — always spread/iterate.
//
// Exported (not just used internally by discord-dispatch.js) so
// team-posts.js's preview endpoint can call the exact same logic a real
// firing would — a preview that used separate, similar-but-not-identical
// code could drift from what actually posts, silently. `row` here doesn't
// need to be a saved database row — the preview endpoint passes an
// in-memory object built straight from the /team form's current values,
// never persisted.
export async function resolveScheduledPostEmbed(supabase, row) {
  if (row.source === 'custom') {
    // `sections` (added for the weekly-schedule use case) is one entry
    // per subject — a label plus real day-rows (date/task/time) typed in
    // via /team's repeatable Date/Topic/Duration table. Rendered as ONE
    // date-grouped list inside this single embed's description — every
    // section's rows merged together, sorted chronologically, one bold
    // "Weekday, Mon DD" heading per calendar date, with that date's tasks
    // listed underneath (subject-prefixed, since a date can span several
    // subjects). Two earlier layouts were tried and rejected before this:
    // subjects side-by-side in embed fields ("too congested"), then each
    // subject as its own stacked embed ("the subjects are divided into
    // different cards" — everything needs to read as one card); this one
    // was requested directly ("the order of mention of everything should
    // be date wise and also mention weekday"). Rows sort correctly as
    // plain strings since dates are real 'YYYY-MM-DD' values (a
    // `<input type="date">` on the /team form, not free text — needed
    // for exactly this: reliable chronological sort + weekday lookup,
    // neither of which is safely derivable from an arbitrary typed date
    // string like "15th June" or "6/15").
    const entries = [];
    for (const s of (Array.isArray(row.sections) ? row.sections : [])) {
      for (const r of (Array.isArray(s.rows) ? s.rows : [])) {
        if (r.date && r.task) entries.push({ date: r.date, subject: s.title || '', task: r.task, time: r.time || '' });
      }
    }
    entries.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);

    const groups = [];
    for (const entry of entries) {
      const lastGroup = groups[groups.length - 1];
      if (!lastGroup || lastGroup.date !== entry.date) groups.push({ date: entry.date, entries: [entry] });
      else lastGroup.entries.push(entry);
    }

    const sectionsText = groups.map(g => {
      const lines = g.entries.map(e => (e.subject ? `${e.subject} — ` : '') + `*${e.task}*` + (e.time ? ` \`${e.time}\`` : ''));
      return `**${formatDateHeading(g.date)}**\n${lines.join('\n')}`;
    }).join('\n\n');

    const description = [row.body || '', sectionsText].filter(Boolean).join('\n\n');
    return [{
      title: row.title || undefined,
      description,
      color: row.color ?? 0x8b5cf6,
    }];
  }

  if (row.source === 'daily_leader') {
    const date = yesterdayIST();
    const { leaders } = await fetchTodayLeaders(supabase, null, date);
    if (!leaders.length) return null;
    const top = leaders[0];
    const text = renderTemplate(
      row.body || '**{{name}}** logged the most focus time yesterday — **{{hours}}**!',
      { name: top.display_name, hours: formatHoursDecimal(top.total_minutes) }
    );
    return [{
      title: row.title || '🏆 Yesterday\'s Top Focus Session',
      url: SCHEDULED_POST_TRACKER_URL,
      description: `${text}${await monthlyDailyRecordLine(supabase)}\n\n[📊 View the progress tracker](${SCHEDULED_POST_TRACKER_URL})`,
      color: row.color ?? 0xf59e0b,
      footer: { text: date },
    }];
  }

  if (row.source === 'daily_leaderboard') {
    const date = yesterdayIST();
    const { leaders } = await fetchTodayLeaders(supabase, null, date);
    if (!leaders.length) return null;
    const top3 = leaders.slice(0, 3);
    const lines = top3.map((l, i) =>
      `${SCHEDULED_POST_MEDALS[i] || (i + 1) + '.'} **${l.display_name}** — ${formatHoursDecimal(l.total_minutes)}`
    );
    const intro = row.body ? renderTemplate(row.body, rankedVars(top3, 'total_minutes')) + '\n\n' : '';
    return [{
      title: row.title || '🏆 Yesterday\'s Top 3',
      url: SCHEDULED_POST_TRACKER_URL,
      description: `${intro}${lines.join('\n')}${await monthlyDailyRecordLine(supabase)}\n\n[📊 View the progress tracker](${SCHEDULED_POST_TRACKER_URL})`,
      color: row.color ?? 0xf59e0b,
      footer: { text: date },
    }];
  }

  if (row.source === 'weekly_leaderboard') {
    const { weekStart, leaders } = await fetchLastWeekLeaders(supabase, null);
    if (!leaders.length) return null;
    const lines = leaders.map((l, i) =>
      `${SCHEDULED_POST_MEDALS[i] || (i + 1) + '.'} **${l.display_name}** — ${formatHoursDecimal(l.total_minutes)}`
    );
    const intro = row.body ? renderTemplate(row.body, rankedVars(leaders, 'total_minutes')) + '\n\n' : '';
    return [{
      title: row.title || '📅 Weekly Top 5 Leaderboard',
      url: SCHEDULED_POST_TRACKER_URL,
      description: `${intro}${lines.join('\n')}${await monthlyWeeklyRecordLine(supabase)}\n\n[📊 View the progress tracker](${SCHEDULED_POST_TRACKER_URL})`,
      color: row.color ?? 0x8b5cf6,
      footer: { text: 'Week of ' + weekStart },
    }];
  }

  // Its own post, deliberately split out of weekly_leaderboard (which used
  // to append this as an extra line) — scheduled a few minutes after it
  // (see /team, same weekday, schedule_time a few minutes later) so it
  // reads as a follow-up message right after the top-5 ranking rather than
  // one more line competing for attention inside that embed. weekStart
  // uses the exact same "last week" resolution fetchLastWeekLeaders uses,
  // so both posts always report on the identical week even though they're
  // two separate scheduled_posts rows that could in principle drift.
  // Reminds the team (in a private channel, with @team/@owner role mentions
  // set on the row) once a batch's schedule is within SCHEDULE_RUNOUT_DAYS
  // of running out, every time the row fires, until the next schedule is
  // loaded or the batch is marked "no more schedule coming" in /team.
  // Weekly reminder to post the batches' schedule pictures in their public
  // channels (2026-11-06). Two rows fire it, Sunday and Monday 00:00 IST; it
  // stays quiet once someone taps "Done" for that week (stored as
  // schedule_reminder_off["weekly:<sunday>"]).
  // Weekly piracy takedown summary (2026-11-12): what Telegram removed this
  // week and what is still up, from the daily piracy-check results.
  if (row.source === 'piracy_status') {
    return piracyStatusEmbed(supabase, row);
  }

  if (row.source === 'weekly_schedule_post') {
    const sunday = weeklyPostSunday();
    const off = await fetchScheduleReminderOff(supabase);
    if (off['weekly:' + sunday]) return null;
    const isRepeat = todayIST() !== sunday;
    const intro = row.body ? row.body + '\n\n' : '';
    return [{
      title: row.title || (isRepeat ? '📸 Reminder: post this week\'s schedules' : '📸 Post this week\'s schedules'),
      description: `${intro}Time to post this week's schedule pictures for each batch in their channels.${isRepeat ? ' Not marked done yet.' : ''}\n\n${isRepeat ? 'Once they\'re posted, tap Done:' : 'Once they\'re posted, tap Done so Monday\'s reminder doesn\'t go out:'}\n[Done, schedules posted](${weeklyPostDoneUrl(sunday)})`,
      color: row.color ?? 0x8b5cf6,
    }];
  }

  if (row.source === 'schedule_runout') {
    const due = (await fetchScheduleRunout(supabase))
      .filter(b => b.lastDate && !b.off && b.daysLeft <= SCHEDULE_RUNOUT_DAYS);
    if (!due.length) return null;
    const plural = n => n === 1 ? '1 day' : n + ' days';
    const lines = due.map(b => {
      const when = formatDateHeading(b.lastDate);
      const status = b.daysLeft > 1 ? `ends ${when}, **${plural(b.daysLeft)} left**`
        : b.daysLeft === 1 ? `ends **tomorrow** (${when})`
        : b.daysLeft === 0 ? `ends **today** (${when})`
        : `**ran out ${plural(-b.daysLeft)} ago** (last day was ${when})`;
      return `• **${b.label}**: schedule ${status}`;
    });
    const links = due.map(b => `[No more schedule coming for ${b.label}](${scheduleDoneUrl(b.batch, b.lastDate)})`);
    const intro = row.body ? row.body + '\n\n' : '';
    return [{
      title: row.title || '⏰ Schedule running out',
      description: `${intro}${lines.join('\n')}\n\nUpload the next schedule. If no more is coming, tap the link below (or use /team > Site data > Settings) to stop these reminders:\n${links.join('\n')}`,
      color: row.color ?? 0xf59e0b,
    }];
  }

  if (row.source === 'weekly_batch_trend') {
    const weekStart = weekBefore(weekStartIST());
    const text = await weeklyBatchTrendText(supabase, weekStart);
    if (!text) return null;
    const intro = row.body ? row.body + '\n\n' : '';
    return [{
      title: row.title || '📊 Weekly Batch Trend',
      url: SCHEDULED_POST_TRACKER_URL,
      description: `${intro}${text}\n\n[📊 View the progress tracker](${SCHEDULED_POST_TRACKER_URL})`,
      color: row.color ?? 0x3b82f6,
      footer: { text: 'Week of ' + weekStart },
    }];
  }

  if (row.source === 'monthly_consistency') {
    const month = previousMonthIST();
    const { top } = await computeMonthlyConsistency(supabase, month);
    if (!top.length) return null;
    const label = monthLabel(month);
    const winner = top[0];
    const runnersUp = top.slice(1).map((s, i) =>
      `${SCHEDULED_POST_MEDALS[i + 1] || (i + 2) + '.'} **${s.display_name}** — ${formatHoursDecimal(s.medianMinutes)} typical day`
    );
    const winnerText = renderTemplate(
      row.body || '**{{name}}** was the most consistent student this month — a **typical day of {{hours}}** of focused study, day after day, all month long.',
      { name: winner.display_name, hours: formatHoursDecimal(winner.medianMinutes) }
    );
    const description =
      `${winnerText}\n\n` +
      '*How this is measured:* we look at every day of the month, including the quiet ones, and find your "typical" day — not your best day, not your worst, just what a normal day looked like for you. Someone who shows up a little every day beats someone who crams once and disappears for the rest of the month, even if their total hours end up about the same.' +
      (runnersUp.length ? `\n\n${runnersUp.join('\n')}` : '') +
      `\n\n[📊 View the progress tracker](${SCHEDULED_POST_TRACKER_URL})`;
    return [{
      title: row.title || `🏅 Most Consistent Student — ${label}`,
      url: SCHEDULED_POST_TRACKER_URL,
      description,
      color: row.color ?? 0xf59e0b,
      footer: { text: label },
    }];
  }

  throw new Error('unknown source: ' + row.source);
}
