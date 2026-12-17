-- TAAI Progress Tracker — Supabase schema (v4 spec)
-- Run this once in the Supabase SQL editor for the project used by
-- SUPABASE_URL / SUPABASE_SERVICE_KEY. Safe to re-run (IF NOT EXISTS guards).

-- Student identity
CREATE TABLE IF NOT EXISTS students (
  email         TEXT PRIMARY KEY,
  display_name  TEXT NOT NULL,
  created_at    TIMESTAMP DEFAULT now()
);

-- Per-student pomodoro timer durations, so a customized setup follows a
-- student across devices/browsers instead of only living in one device's
-- localStorage (see pomo-settings.js, progress.js's applyPomoSettings).
-- Nullable — NULL means "never customized, use the client's defaults"
-- rather than baking DEFAULT_POMO_SETTINGS into the database itself.
ALTER TABLE students ADD COLUMN IF NOT EXISTS pomo_work_min INTEGER;
ALTER TABLE students ADD COLUMN IF NOT EXISTS pomo_short_break_min INTEGER;
ALTER TABLE students ADD COLUMN IF NOT EXISTS pomo_long_break_min INTEGER;
ALTER TABLE students ADD COLUMN IF NOT EXISTS pomo_cycle_sessions INTEGER;

-- Schedule synced from Google Sheets daily
CREATE TABLE IF NOT EXISTS schedule_days (
  id          UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  date        DATE NOT NULL UNIQUE,
  synced_at   TIMESTAMP DEFAULT now()
);

-- Individual tasks per day per subject
CREATE TABLE IF NOT EXISTS schedule_tasks (
  id          UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  date        DATE NOT NULL,
  subject     TEXT NOT NULL,   -- e.g. "Linear Algebra", "AI (Logic)"
  task_text   TEXT NOT NULL,   -- e.g. "Mod 1: Lec 1, Case 4 & 5, Lec 2"
  position    INTEGER NOT NULL, -- order within the day (subject column index)
  UNIQUE (date, subject, position)
);

-- Second-batch support, added 2026-09-28 — every student and every
-- schedule row now carries a batch letter ('C' is the original, only
-- batch this whole project assumed until now). DEFAULT 'C' on all three
-- ALTERs backfills every existing row for free — the current batch's
-- students/schedule are unaffected by this migration, no separate
-- UPDATE needed. task_progress deliberately does NOT get a batch column
-- — it's keyed by (email, date, subject, task_text), and a student only
-- ever interacts with their own batch's schedule, so email->batch (via
-- students.batch) is sufficient disambiguation without duplicating the
-- column onto every table that touches a student.
ALTER TABLE students ADD COLUMN IF NOT EXISTS batch TEXT NOT NULL DEFAULT 'C';
ALTER TABLE schedule_days ADD COLUMN IF NOT EXISTS batch TEXT NOT NULL DEFAULT 'C';
ALTER TABLE schedule_tasks ADD COLUMN IF NOT EXISTS batch TEXT NOT NULL DEFAULT 'C';
-- Both tables' existing UNIQUE constraints (auto-named by Postgres from
-- their original inline UNIQUE(...) declarations above) would collide
-- across two batches that happen to share a date (schedule_days) or a
-- date+subject+position (schedule_tasks) — replaced with versions that
-- include batch, so two batches' schedules can genuinely coexist.
ALTER TABLE schedule_days DROP CONSTRAINT IF EXISTS schedule_days_date_key;
ALTER TABLE schedule_days ADD CONSTRAINT schedule_days_date_batch_key UNIQUE (date, batch);
ALTER TABLE schedule_tasks DROP CONSTRAINT IF EXISTS schedule_tasks_date_subject_position_key;
ALTER TABLE schedule_tasks ADD CONSTRAINT schedule_tasks_date_subject_position_batch_key UNIQUE (date, subject, position, batch);

-- Student task completion
CREATE TABLE IF NOT EXISTS task_progress (
  email         TEXT REFERENCES students(email),
  date          DATE NOT NULL,
  subject       TEXT NOT NULL,
  task_text     TEXT NOT NULL,
  completed     BOOLEAN DEFAULT false,
  completed_at  TIMESTAMP,
  updated_at    TIMESTAMP DEFAULT now(),
  PRIMARY KEY (email, date, subject, task_text)
);

-- Focus (pomodoro work-session) minutes per student, per week, for Focus
-- Mode's weekly leaderboard. Only completed sessions count, see
-- pomodoro-complete.js and progress.js's pomoTick (Skip doesn't record).
-- Keyed by (email, week_start) rather than a single running total per
-- student, so the leaderboard resets every week by construction: a new
-- week just means a new row starting from zero, no cron job needed to
-- zero anything out, and past weeks' totals are naturally preserved.
CREATE TABLE IF NOT EXISTS pomodoro_stats (
  email          TEXT REFERENCES students(email),
  week_start     DATE NOT NULL, -- Monday of the ISO week (IST), see weekStartIST()
  total_minutes  INTEGER NOT NULL DEFAULT 0,
  total_sessions INTEGER NOT NULL DEFAULT 0,
  updated_at     TIMESTAMP DEFAULT now(),
  PRIMARY KEY (email, week_start)
);

-- Completed work-session count per student, per day, for Focus Mode's
-- session dots ("N / cycle sessions") — persisted so a student's daily
-- progress toward a long break follows them across reloads/devices
-- instead of resetting to 0 on every page load, while still resetting
-- naturally at midnight IST since a new day is just a new row starting
-- from zero (same reset-by-construction pattern as pomodoro_stats'
-- week_start key, see the comment above it). Only genuine completions
-- count — see pomodoro-complete.js, which writes to this table and
-- pomodoro_stats together, since both are driven by the same "a work
-- session actually finished" event.
CREATE TABLE IF NOT EXISTS pomo_daily_sessions (
  email              TEXT REFERENCES students(email),
  date               DATE NOT NULL, -- IST calendar date, see todayIST()
  sessions_completed INTEGER NOT NULL DEFAULT 0,
  -- Added for the "highest hours today" leaderboard (tracker-data.js's
  -- fetchTodayLeaders) — sessions_completed alone can't rank by time, since
  -- work-phase duration is per-student customizable, so two students with
  -- the same session count can have very different actual minutes.
  total_minutes      INTEGER NOT NULL DEFAULT 0,
  updated_at         TIMESTAMP DEFAULT now(),
  PRIMARY KEY (email, date)
);

-- Server-side mirror of the pomodoro timer's active/paused state, synced
-- on every meaningful client-side change (start/pause/skip/reset/phase-
-- advance — see savePomoActiveState in progress.js). This used to live
-- only in localStorage, invisible across devices — a student opening the
-- tracker on a second browser/device saw a fresh, unaware timer instead
-- of the session already running elsewhere. One row per student
-- (PRIMARY KEY email, not composite) since there's only ever one "current"
-- session regardless of how many devices might be open.
CREATE TABLE IF NOT EXISTS pomo_active_session (
  email              TEXT PRIMARY KEY REFERENCES students(email),
  mode               TEXT NOT NULL,          -- 'work' | 'break'
  running            BOOLEAN NOT NULL DEFAULT false,
  phase_end_at       BIGINT,                 -- ms epoch, matches the client's Date.now()-based deadline model; null while paused
  seconds_left       INTEGER,                -- authoritative only while paused (running=false) — no ticking deadline to derive it from otherwise
  total_seconds      INTEGER,
  completed_sessions INTEGER NOT NULL DEFAULT 0,
  updated_at         TIMESTAMP DEFAULT now()
);

-- phase_started_at: server-assigned (never client-supplied) the moment
-- pomo-active.js first sees a given phase begin — see the "new phase"
-- detection there. credited_through: the phase_end_at value (if any)
-- pomodoro-complete.js has already credited for this student, so a repeat
-- completion call for the same phase (two tabs mirroring one real session,
-- or a retried request) is a no-op instead of double-crediting. Both back
-- pomodoro-complete.js's server-side verification that a claimed session
-- actually ran, instead of trusting whatever minutes value a request sends
-- — see credit_pomodoro_phase below.
ALTER TABLE pomo_active_session ADD COLUMN IF NOT EXISTS phase_started_at BIGINT;
ALTER TABLE pomo_active_session ADD COLUMN IF NOT EXISTS credited_through BIGINT;

-- Supports the month-range queries schedule.js / progress.js run on every page load
CREATE INDEX IF NOT EXISTS idx_schedule_tasks_date ON schedule_tasks(date);
CREATE INDEX IF NOT EXISTS idx_task_progress_email_date ON task_progress(email, date);
CREATE INDEX IF NOT EXISTS idx_pomodoro_stats_week_minutes ON pomodoro_stats(week_start, total_minutes DESC);

-- The Netlify Functions connect with the service_role key. Hosted Supabase
-- projects usually grant this by default for tables created via the SQL
-- editor, but it's not guaranteed (and isn't set up on `supabase start`'s
-- local Postgres image) — so grant explicitly rather than relying on it.
GRANT SELECT, INSERT, UPDATE, DELETE ON students, schedule_days, schedule_tasks, task_progress, pomodoro_stats, pomo_daily_sessions, pomo_active_session TO service_role;

-- Atomic increments for pomodoro_stats and pomo_daily_sessions. A plain
-- read-then-write from the Netlify Function (fetch the current total,
-- add to it, upsert) is vulnerable to a lost-update race if two requests
-- land close together — confirmed in practice: a student with two tabs
-- open, both completing the same session around the same real moment,
-- ended up with the daily session count credited twice from one genuine
-- completion. Pushing the increment into a single UPSERT statement
-- instead lets Postgres serialize it correctly via row-level locking
-- during the UPDATE, no matter how many concurrent calls arrive —
-- there's no separate "read" step for another request to race against.
CREATE OR REPLACE FUNCTION increment_pomodoro_stats(p_email TEXT, p_week_start DATE, p_minutes INTEGER)
RETURNS TABLE(total_minutes INTEGER, total_sessions INTEGER) AS $$
  INSERT INTO pomodoro_stats (email, week_start, total_minutes, total_sessions, updated_at)
  VALUES (p_email, p_week_start, p_minutes, 1, now())
  ON CONFLICT (email, week_start)
  DO UPDATE SET
    total_minutes = pomodoro_stats.total_minutes + p_minutes,
    total_sessions = pomodoro_stats.total_sessions + 1,
    updated_at = now()
  RETURNING total_minutes, total_sessions;
$$ LANGUAGE sql;

-- Deliberately does NOT drop the old 2-arg increment_pomo_daily_sessions
-- signature here — Postgres treats different parameter counts as separate
-- function identities (overloading), so this migration can run safely at
-- any time relative to the deploy that switches pomodoro-complete.js over
-- to calling the 3-arg version below. Whichever code is live at the
-- moment (old 2-arg caller or new 3-arg caller) keeps working throughout,
-- with zero window where a real student's completion would suddenly start
-- failing because the function it calls no longer exists. The old 2-arg
-- version is harmless leftover cruft once the new code is confirmed
-- deployed — safe to drop later in a separate cleanup, not urgent.
CREATE OR REPLACE FUNCTION increment_pomo_daily_sessions(p_email TEXT, p_date DATE, p_minutes INTEGER)
RETURNS TABLE(sessions_completed INTEGER, total_minutes INTEGER) AS $$
  INSERT INTO pomo_daily_sessions (email, date, sessions_completed, total_minutes, updated_at)
  VALUES (p_email, p_date, 1, p_minutes, now())
  ON CONFLICT (email, date)
  DO UPDATE SET
    sessions_completed = pomo_daily_sessions.sessions_completed + 1,
    total_minutes = pomo_daily_sessions.total_minutes + p_minutes,
    updated_at = now()
  RETURNING sessions_completed, total_minutes;
$$ LANGUAGE sql;

GRANT EXECUTE ON FUNCTION increment_pomodoro_stats TO service_role;
GRANT EXECUTE ON FUNCTION increment_pomo_daily_sessions TO service_role;

-- Atomic "claim credit for this phase, once" check used by
-- pomodoro-complete.js — see phase_started_at/credited_through above. The
-- WHERE clause only lets the UPDATE (and thus the RETURNING row) go through
-- the first time a given phase_end_at is claimed for this student; a
-- second completion call for the same phase (two tabs mirroring one real
-- session, a retried request) matches nothing and gets no row back, so the
-- caller knows not to credit it again. Single UPDATE statement, so Postgres
-- serializes concurrent calls via row-level locking the same way
-- increment_pomodoro_stats does above — no separate read step for a second
-- request to race against.
-- phase_end_at = p_phase_end_at in the WHERE isn't redundant with the
-- caller's own pre-check (see pomodoro-complete.js) — it's what stops a
-- request from claiming an arbitrary phaseEndAt that was never actually the
-- row's current one, since without it this would happily set
-- credited_through to any value the caller passes in.
CREATE OR REPLACE FUNCTION credit_pomodoro_phase(p_email TEXT, p_phase_end_at BIGINT)
RETURNS TABLE(phase_started_at BIGINT, total_seconds INTEGER) AS $$
  UPDATE pomo_active_session
  SET credited_through = p_phase_end_at
  WHERE email = p_email
    AND phase_end_at = p_phase_end_at
    AND phase_started_at IS NOT NULL
    AND (credited_through IS NULL OR credited_through <> p_phase_end_at)
  RETURNING pomo_active_session.phase_started_at, pomo_active_session.total_seconds;
$$ LANGUAGE sql;

GRANT EXECUTE ON FUNCTION credit_pomodoro_phase TO service_role;

-- Aggregate, batch-wide "when does everyone actually study" histogram —
-- one row per hour-of-day (0-23, IST), incremented every time a work-phase
-- session is credited (see pomodoro-complete.js, which attributes the
-- whole session to the hour it STARTED in, via phase_started_at). Powers
-- a single 24-bar chart on the checklist page's Today card. Deliberately
-- NOT per-student or per-date — this is one shared, ever-growing-in-place
-- table of exactly 24 rows, not a new row per student per day, so it
-- never needs cleanup and stays tiny regardless of how many students or
-- days accumulate into it. Starts completely empty and fills in going
-- forward from whenever this ships — no prior table ever recorded a
-- session's time-of-day (only its date), so there's nothing to backfill.
CREATE TABLE IF NOT EXISTS pomo_hourly_activity (
  hour           INTEGER PRIMARY KEY CHECK (hour >= 0 AND hour <= 23),
  session_count  INTEGER NOT NULL DEFAULT 0,
  total_minutes  INTEGER NOT NULL DEFAULT 0,
  updated_at     TIMESTAMPTZ DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON pomo_hourly_activity TO service_role;

-- Same atomic-UPSERT pattern as increment_pomodoro_stats/
-- increment_pomo_daily_sessions above — one row per hour, incremented
-- under row-level locking during the UPDATE rather than a racy
-- read-then-write from the Netlify Function.
CREATE OR REPLACE FUNCTION increment_hourly_activity(p_hour INTEGER, p_minutes INTEGER)
RETURNS TABLE(session_count INTEGER, total_minutes INTEGER) AS $$
  INSERT INTO pomo_hourly_activity (hour, session_count, total_minutes, updated_at)
  VALUES (p_hour, 1, p_minutes, now())
  ON CONFLICT (hour)
  DO UPDATE SET
    session_count = pomo_hourly_activity.session_count + 1,
    total_minutes = pomo_hourly_activity.total_minutes + p_minutes,
    updated_at = now()
  RETURNING session_count, total_minutes;
$$ LANGUAGE sql;

GRANT EXECUTE ON FUNCTION increment_hourly_activity TO service_role;

-- The single highest concurrent-live-student count ever observed —
-- powers the Today card's busy meter (progress.js's hourlyBusyMeterHtml)
-- self-calibrating "Chill to Intense" scale, replacing an earlier
-- hardcoded guess at what counts as "fully Intense". One row, always —
-- same "tiny, fixed-size, never needs cleanup" shape as
-- pomo_hourly_activity above, not a growing history of every count ever
-- seen. Updated from whichever request happens to observe a new high
-- (see update_live_count_max, called from fetchLiveCount every time
-- anyone's poll/page-load checks the live count) — this can miss a true
-- peak that happens to land between two requests, an accepted
-- imprecision given no continuous monitoring exists, not a correctness
-- bug this table is meant to solve.
CREATE TABLE IF NOT EXISTS live_count_stats (
  id            INTEGER PRIMARY KEY DEFAULT 1,
  max_count     INTEGER NOT NULL DEFAULT 0,
  max_seen_at   TIMESTAMPTZ,
  updated_at    TIMESTAMPTZ DEFAULT now(),
  CONSTRAINT live_count_stats_single_row CHECK (id = 1)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON live_count_stats TO service_role;

-- Atomic "record a new high if this one actually is one" — GREATEST()
-- inside the UPDATE means concurrent requests observing different counts
-- around the same moment can't race each other into recording a lower
-- value over a higher one (the same row-level-locking-during-UPDATE
-- reasoning as increment_pomodoro_stats/increment_hourly_activity
-- above), and max_seen_at only moves when a genuine new high lands, not
-- on every call.
CREATE OR REPLACE FUNCTION update_live_count_max(p_count INTEGER)
RETURNS TABLE(max_count INTEGER) AS $$
  INSERT INTO live_count_stats (id, max_count, max_seen_at, updated_at)
  VALUES (1, p_count, now(), now())
  ON CONFLICT (id) DO UPDATE SET
    max_count = GREATEST(live_count_stats.max_count, p_count),
    max_seen_at = CASE WHEN p_count > live_count_stats.max_count THEN now() ELSE live_count_stats.max_seen_at END,
    updated_at = now()
  RETURNING max_count;
$$ LANGUAGE sql;

GRANT EXECUTE ON FUNCTION update_live_count_max TO service_role;

-- A one-time flag, nothing more — see hourly-activity-mock-cutover.js.
-- pomo_hourly_activity was seeded with realistic-looking mock data for
-- launch (so the Today card's chart wasn't empty on day one) — direct
-- instruction: "use the mock data till 7pm tomorrow and then update it
-- to the real data calculated in between till forever." A scheduled
-- function checks this row every 15 minutes and, once past the deadline,
-- subtracts the exact known mock baseline back out of every hour bucket
-- (leaving only whatever real sessions contributed since launch), then
-- sets `done` here so it can never run that subtraction a second time.
CREATE TABLE IF NOT EXISTS hourly_activity_cutover (
  id      INTEGER PRIMARY KEY DEFAULT 1,
  done    BOOLEAN NOT NULL DEFAULT false,
  done_at TIMESTAMPTZ,
  CONSTRAINT hourly_activity_cutover_single_row CHECK (id = 1)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON hourly_activity_cutover TO service_role;

-- Atomic claim-once, same reasoning as credit_pomodoro_phase above — this
-- runs on a 15-minute cron, so two invocations CAN overlap in flight
-- (a slow one still running when the next one starts). The WHERE
-- done = false on the UPDATE branch means a second, racing caller's
-- UPDATE matches zero rows once the first has already flipped it to
-- true, so it gets nothing back from RETURNING and knows to skip the
-- subtraction rather than doing it twice.
CREATE OR REPLACE FUNCTION claim_hourly_activity_cutover()
RETURNS TABLE(claimed BOOLEAN) AS $$
  INSERT INTO hourly_activity_cutover (id, done, done_at)
  VALUES (1, true, now())
  ON CONFLICT (id) DO UPDATE SET
    done = true,
    done_at = now()
  WHERE hourly_activity_cutover.done = false
  RETURNING true AS claimed;
$$ LANGUAGE sql;

GRANT EXECUTE ON FUNCTION claim_hourly_activity_cutover TO service_role;

-- Discord announcements the /team page can create/edit — any webhook
-- (any channel), fully custom text or one of a few built-in dynamic
-- sources (today's top student, last week's top 5, monthly consistency —
-- see discord-dispatch.js), any date/time/recurrence. Netlify Scheduled
-- Functions run on a cron baked in at deploy time, so a user-editable
-- schedule can't map to "one cron per post" — instead discord-dispatch.js
-- runs on one fixed, frequent cron and queries this table for whatever's
-- actually due right now, per row, via next_fire_at.
CREATE TABLE IF NOT EXISTS scheduled_posts (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source                TEXT NOT NULL DEFAULT 'custom', -- 'custom' | 'daily_leader' | 'weekly_leaderboard' | 'monthly_consistency'
  webhook_url           TEXT NOT NULL,
  title                 TEXT, -- built-in sources fall back to their hardcoded default title if blank
  body                  TEXT, -- 'custom': the literal message. Built-in sources: a {{name}}/{{hours}}-style template
  tag_everyone          BOOLEAN NOT NULL DEFAULT false,
  color                 INTEGER,
  schedule_type         TEXT NOT NULL,     -- 'once' | 'daily' | 'weekly' | 'monthly'
  schedule_time         TEXT NOT NULL,     -- 'HH:MM', IST
  schedule_date         DATE,              -- for 'once'
  schedule_day_of_week  INTEGER,           -- 0-6 (Sun-Sat), for 'weekly'
  schedule_day_of_month INTEGER,           -- 1-31, for 'monthly' (clamped to the real last day in short months)
  next_fire_at          TIMESTAMPTZ,       -- computed on save and after every firing — what the dispatcher queries on
  last_fired_at         TIMESTAMPTZ,
  enabled               BOOLEAN NOT NULL DEFAULT true,
  created_at            TIMESTAMPTZ DEFAULT now(),
  updated_at            TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_scheduled_posts_due ON scheduled_posts(next_fire_at) WHERE enabled;
GRANT SELECT, INSERT, UPDATE, DELETE ON scheduled_posts TO service_role;

-- A human-readable label for which real Discord channel a row's
-- webhook_url actually points at (e.g. "#announcements") — purely for
-- /team's own display, no functional effect on where the post actually
-- goes (that's still webhook_url). Without this, telling rows apart in
-- the list means decoding opaque webhook URLs by eye.
ALTER TABLE scheduled_posts ADD COLUMN IF NOT EXISTS channel_name TEXT;

-- Free text for any mention beyond the tag_everyone checkbox — @here, a
-- role ping (<@&ROLE_ID>), a specific user (<@USER_ID>). Combined with
-- '@everyone' (if tag_everyone is also checked) into one content string
-- when the post actually fires — see discord-dispatch.js.
ALTER TABLE scheduled_posts ADD COLUMN IF NOT EXISTS extra_mentions TEXT;

-- Remembered per-row purely as a UI convenience for /team's "Send Test"
-- button (team-posts.js's POST ?test=1) — never read by discord-dispatch.js,
-- which only ever posts a real firing to webhook_url. Saves having to
-- retype your test channel's webhook every time you reopen this post to
-- test a wording change.
ALTER TABLE scheduled_posts ADD COLUMN IF NOT EXISTS test_webhook_url TEXT;

-- Free-text notes an admin can attach to a student from /team's Students
-- view (e.g. "reached out about scholarship", "flag for testimonial") —
-- purely for the team's own reference, no effect on any tracker behavior.
ALTER TABLE students ADD COLUMN IF NOT EXISTS notes TEXT;

-- Optional array of {title, body, color} for a 'custom' post that needs
-- more than one embed in a single message (e.g. a weekly schedule post:
-- one header card + a full-width card per subject) — see
-- resolveScheduledPostEmbed() in lib/supabase.js. NULL/empty for an
-- ordinary single-embed custom post, unused by every other source.
ALTER TABLE scheduled_posts ADD COLUMN IF NOT EXISTS sections JSONB;

-- Telegram support, added ahead of an actual bot existing — built so a
-- row is "fully functional" the moment a real bot token + chat id are
-- typed into /team, no further engineering needed. A row's platform
-- decides how discord-dispatch.js posts it (still one shared dispatcher,
-- not a second cron — see that file's own comment on why); every other
-- column (source, title, body, sections, schedule_*) means exactly the
-- same thing regardless of platform, since resolveScheduledPostText()
-- reuses the exact same data-fetchers as the Discord embed path.
--
-- webhook_url/test_webhook_url are reused for Telegram rows too, holding
-- the bot's API base with its token embedded
-- (https://api.telegram.org/bot<TOKEN>) rather than a Discord webhook —
-- same "the endpoint/credential to POST to" role either way, so no new
-- column was needed for the credential itself. Telegram still needs a
-- destination *within* that bot's reach, which a URL alone doesn't
-- encode (unlike a Discord webhook, which is already channel-specific) —
-- that's what these two new columns are for.
ALTER TABLE scheduled_posts ADD COLUMN IF NOT EXISTS platform TEXT NOT NULL DEFAULT 'discord';
ALTER TABLE scheduled_posts ADD COLUMN IF NOT EXISTS telegram_chat_id TEXT;
ALTER TABLE scheduled_posts ADD COLUMN IF NOT EXISTS telegram_test_chat_id TEXT;

-- Cached final rank for a closed week, added 2026-09-06 as part of a cost
-- reduction pass — pomodoro-leaderboard.js's rank-movement-arrow feature
-- used to re-fetch EVERY active student's entire previous week on every
-- 30-second poll, all week, just to recompute a ranking that can never
-- change once that week is over. NULL for the current, still-open week
-- (nothing to rank yet) and for any week not yet processed by
-- weekly-rank-snapshot.js; populated once, permanently, the first time
-- that scheduled function runs after the week closes.
ALTER TABLE pomodoro_stats ADD COLUMN IF NOT EXISTS final_rank INTEGER;

-- Bulk-ranks one closed week in a single statement (a window function,
-- not a per-row loop from the calling function) — matches this schema's
-- existing precedent of pushing set-based work into a Postgres function
-- rather than doing it row-by-row from JS (see increment_pomodoro_stats
-- above). Safe to call repeatedly for the same week; it just recomputes
-- and overwrites the same ranks each time (idempotent).
--
-- ROW_NUMBER(), not RANK() — a real bug, caught by comparing this
-- function's output against the old live-computed ranking before
-- switching pomodoro-leaderboard.js's read path over: the previous
-- behavior (a plain JS array index over `.order('total_minutes', {
-- ascending: false })`) assigns strictly sequential 1,2,3,4... with no
-- tie-awareness — students tied at the same total_minutes just got
-- whatever consecutive numbers Postgres happened to return them in.
-- RANK() instead gives every tied student the SAME rank and skips the
-- following numbers (competition-style: two people tied for 47th both
-- get 47, the next distinct value jumps to 51) — arguably more "correct"
-- for a real ranking, but a genuine behavior change from what's shipping
-- today, confirmed directly: four students tied at 120 minutes diverged
-- from the old output by exactly that skip. ROW_NUMBER() reproduces the
-- old sequential-numbering behavior instead.
CREATE OR REPLACE FUNCTION compute_weekly_final_ranks(p_week_start DATE)
RETURNS void AS $$
  UPDATE pomodoro_stats
  SET final_rank = ranked.rnk
  FROM (
    SELECT email, ROW_NUMBER() OVER (ORDER BY total_minutes DESC) AS rnk
    FROM pomodoro_stats
    WHERE week_start = p_week_start
  ) ranked
  WHERE pomodoro_stats.email = ranked.email AND pomodoro_stats.week_start = p_week_start;
$$ LANGUAGE sql;

GRANT EXECUTE ON FUNCTION compute_weekly_final_ranks TO service_role;

-- Cached streak, added 2026-09-06, second step of the same cost-reduction
-- pass — computeStreak() (lib/supabase.js) used to be redone from full
-- history independently by THREE call sites (pomodoro-leaderboard.js on
-- every 30s poll, streak.js on every task toggle, team-students.js for
-- all 302 students on every admin page load), each re-fetching every
-- completed task ever for the students it cares about. Updated two
-- different ways, not one, since a streak can change without any write
-- happening: complete-task.js recomputes the ONE student's streak the
-- moment they actually tick something (same-day accuracy — a checkbox
-- click should reflect immediately, not tomorrow); daily-streak-
-- snapshot.js recomputes EVERYONE once a day (catches a streak breaking
-- purely from a day passing with no action — no write event exists to
-- hook for that case at all). Default 0, not null, since "no streak yet"
-- and "streak of zero" are the same displayable thing here, unlike
-- final_rank above (where null specifically means "not computed yet,"
-- distinct from a real rank).
ALTER TABLE students ADD COLUMN IF NOT EXISTS current_streak INTEGER NOT NULL DEFAULT 0;

-- Bulk-updates current_streak for many students in one statement, given
-- two parallel arrays (unnest() zips them back into rows). NOT a plain
-- supabase-js .upsert([{email, current_streak}, ...]) — tried that first
-- and it failed outright: Postgres validates an INSERT ... ON CONFLICT's
-- *proposed insert row* against NOT NULL constraints (students.display_name
-- has one, with no default) before it even evaluates whether a conflict
-- exists, so a partial-column upsert fails hard even when every row
-- already exists and should only ever hit the UPDATE branch. A real
-- UPDATE has no such problem — it only touches the columns actually
-- listed in SET, never constructs a full candidate row, so it can't trip
-- a NOT NULL constraint on a column it isn't touching. Confirmed this
-- exact failure mode directly, on a disposable test student, before it
-- could reach any real one.
CREATE OR REPLACE FUNCTION update_student_streaks(p_emails TEXT[], p_streaks INTEGER[])
RETURNS void AS $$
  UPDATE students
  SET current_streak = v.streak
  FROM (SELECT unnest(p_emails) AS email, unnest(p_streaks) AS streak) v
  WHERE students.email = v.email;
$$ LANGUAGE sql;

GRANT EXECUTE ON FUNCTION update_student_streaks TO service_role;

-- All-time focus minutes, cached on the student row rather than summed
-- live — powers a "hover a name, see their all-time total" tooltip on
-- the leaderboards (direct request: "whenever someone hovers over
-- someone's name can we show them their total minutes... is it too much
-- resource intensive"). The boards already show that WEEK's or that
-- DAY's total right next to each name; this is the genuinely new number
-- (their whole-program total), and the whole point of caching it here —
-- same reasoning as current_streak above — is that showing it costs
-- nothing extra per hover: it's fetched once per leaderboard poll/page
-- load (fetchAllTimeMinutesByEmail in lib/supabase.js, its own query,
-- kept separate from the main students SELECT so a pre-migration
-- "column does not exist" error there can never break display_name/
-- streak rendering), not a live SUM(pomodoro_stats.total_minutes)
-- aggregate query or a network call per hover.
ALTER TABLE students ADD COLUMN IF NOT EXISTS all_time_minutes INTEGER NOT NULL DEFAULT 0;

-- One-time backfill so "all-time" is actually correct from the moment
-- this ships, not just counting forward from zero for students who
-- already have months of real history in pomodoro_stats.
UPDATE students s
SET all_time_minutes = COALESCE((
  SELECT SUM(ps.total_minutes) FROM pomodoro_stats ps WHERE ps.email = s.email
), 0);

-- Same atomic-UPDATE-under-row-level-locking pattern as
-- increment_pomodoro_stats/increment_pomo_daily_sessions above — called
-- from pomodoro-complete.js alongside those two, right when a session is
-- actually credited. A plain UPDATE, not an upsert: a session can only
-- ever be credited to a student who already has a row (every other write
-- in that same function already assumes this), so there's no ON CONFLICT
-- branch to worry about the way current_streak's bulk updater does.
CREATE OR REPLACE FUNCTION increment_student_all_time_minutes(p_email TEXT, p_minutes INTEGER)
RETURNS TABLE(all_time_minutes INTEGER) AS $$
  UPDATE students
  SET all_time_minutes = students.all_time_minutes + p_minutes
  WHERE email = p_email
  RETURNING students.all_time_minutes;
$$ LANGUAGE sql;

GRANT EXECUTE ON FUNCTION increment_student_all_time_minutes TO service_role;

-- A record of every real completion attempt pomodoro-complete.js rejects
-- (or errors on), added after a real, unresolved report (2026-09-21): a
-- student's genuinely-completed 2-hour Focus session never showed up in
-- pomo_daily_sessions, and the investigation had nothing to go on — the
-- 400/500 responses this endpoint returns leave no trace anywhere once
-- the response is sent, so there was no way to tell WHICH check failed or
-- why, only that it had. This table exists so the next occurrence leaves
-- an actual record instead of another after-the-fact guessing session.
-- session_snapshot holds whatever pomo_active_session looked like at
-- rejection time (null if no row existed at all for that email).
CREATE TABLE IF NOT EXISTS pomodoro_credit_failures (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL,
  reason TEXT NOT NULL,
  claimed_phase_end_at BIGINT,
  session_snapshot JSONB,
  elapsed_ms BIGINT,
  claimed_ms BIGINT,
  created_at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pomodoro_credit_failures_email ON pomodoro_credit_failures(email, created_at DESC);
GRANT SELECT, INSERT, UPDATE, DELETE ON pomodoro_credit_failures TO service_role;

-- Explicit, admin-controlled tiebreak for two scheduled_posts rows that
-- share the exact same next_fire_at (e.g. weekly_leaderboard and
-- weekly_batch_trend, both set to fire at 10:30 IST) — discord-dispatch.js
-- orders by this (then created_at) so which one posts first is a
-- deliberate choice made via /team's ▲/▼ buttons, not whatever order an
-- otherwise-unordered query happens to return. Default 0 for every row
-- that's never been manually reordered, so created_at (the row created
-- first posts first) is what actually decides ties until someone
-- explicitly reorders them.
ALTER TABLE scheduled_posts ADD COLUMN IF NOT EXISTS dispatch_order INTEGER NOT NULL DEFAULT 0;

-- Malpractice detection for the Pomodoro timer's anti-cheat check (see
-- pomodoro-complete.js's insufficient_elapsed rejection — verified live,
-- confirmed against a real student who repeatedly tried to fake session
-- completions via a manipulated browser clock). Three columns, all on
-- students: malpractice_incident_count is a distinct-attempt counter
-- (deduped by phase — a single doomed request retried 3x by the client
-- only ever counts once, see pomodoro-complete.js's dedupe check before
-- calling record_malpractice_incident below), malpractice_offense_count
-- tracks how many times a freeze has actually been triggered (used only
-- to look up the escalating duration), and malpractice_frozen_until is
-- the live freeze deadline itself, checked by pomo-active.js before
-- allowing a new work phase to start. Deliberately keyed off
-- insufficient_elapsed alone, not any other pomodoro_credit_failures
-- reason — every other reason has a known legitimate cause (e.g.
-- phase_end_mismatch from two genuine requests racing each other), where
-- insufficient_elapsed requires claiming far more real time passed than
-- actually did, well past the endpoint's own 15s grace window — not
-- something normal usage or network flakiness can trigger by accident.
ALTER TABLE students ADD COLUMN IF NOT EXISTS malpractice_incident_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE students ADD COLUMN IF NOT EXISTS malpractice_offense_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE students ADD COLUMN IF NOT EXISTS malpractice_frozen_until TIMESTAMPTZ;
-- How many times the CURRENT warning tier (2-3 incidents, no freeze) has
-- been shown-and-dismissed via the Okay button — see
-- increment_malpractice_warning_ack below and its own comment. Reset to
-- 0 by record_malpractice_incident every time a genuinely new incident
-- happens, so a fresh incident always gets its own fresh 3-nag budget
-- rather than inheriting an already-exhausted one from an earlier tier.
ALTER TABLE students ADD COLUMN IF NOT EXISTS malpractice_warning_ack_count INTEGER NOT NULL DEFAULT 0;

-- Atomic claim-and-escalate, called once per genuinely NEW distinct
-- incident (never per retry — see the dedupe check at pomodoro-
-- complete.js's call site). The first 3 distinct incidents are silent-log/
-- warning-only (progress.js decides what to show based on the returned
-- malpractice_incident_count, 1 = nothing shown, 2-3 = a warning banner) —
-- only the 4th and every one after that actually escalates
-- malpractice_offense_count and (re)sets a fresh freeze, looked up from a
-- fixed escalation ladder: 6h -> 24h -> 72h -> 7 days, capped at the last
-- tier for anything beyond. A plain `now() + tier`, not stacking onto
-- whatever time was left on a previous freeze — a genuinely NEW incident
-- can only happen after a previous freeze has already expired in the
-- first place, since pomo-active.js refuses to start a new work phase at
-- all while already frozen, so there's no "still-frozen-plus-new-offense"
-- case to reconcile. Also resets malpractice_warning_ack_count to 0 on
-- every call — a genuinely new incident means the warning is worth
-- showing again from scratch, not counted against whatever nagging
-- budget an earlier, different incident already used up.
CREATE OR REPLACE FUNCTION record_malpractice_incident(p_email TEXT)
RETURNS TABLE(malpractice_incident_count INTEGER, malpractice_offense_count INTEGER, malpractice_frozen_until TIMESTAMPTZ) AS $$
  UPDATE students
  SET
    malpractice_incident_count = students.malpractice_incident_count + 1,
    malpractice_offense_count = CASE
      WHEN students.malpractice_incident_count + 1 >= 4 THEN students.malpractice_offense_count + 1
      ELSE students.malpractice_offense_count
    END,
    malpractice_frozen_until = CASE
      WHEN students.malpractice_incident_count + 1 >= 4 THEN
        now() + (CASE LEAST(students.malpractice_offense_count + 1, 4)
          WHEN 1 THEN INTERVAL '6 hours'
          WHEN 2 THEN INTERVAL '24 hours'
          WHEN 3 THEN INTERVAL '72 hours'
          ELSE INTERVAL '7 days'
        END)
      ELSE students.malpractice_frozen_until
    END,
    malpractice_warning_ack_count = 0
  WHERE email = p_email
  RETURNING students.malpractice_incident_count, students.malpractice_offense_count, students.malpractice_frozen_until;
$$ LANGUAGE sql;

GRANT EXECUTE ON FUNCTION record_malpractice_incident TO service_role;

-- Called once per Okay click on the (non-freeze) warning gate — see
-- malpractice-ack.js and the client-side gating in
-- renderPomoMalpracticeGateHtml/progress.js: the gate only shows while
-- malpractice_warning_ack_count < 3, so a specific incident tier nags at
-- most 3 times (across however many separate Focus Mode visits that
-- spans) before going quiet on its own, without needing the underlying
-- incident_count itself to ever decrease — that count stays a permanent,
-- honest record for admin visibility, only the VISIBLE nagging stops.
-- Capped at 3 server-side too (not just relying on the client to stop
-- asking), since a determined client could otherwise increment this
-- indefinitely for no real benefit — LEAST just makes that a harmless
-- no-op past 3 rather than actually preventing it.
CREATE OR REPLACE FUNCTION increment_malpractice_warning_ack(p_email TEXT)
RETURNS TABLE(malpractice_warning_ack_count INTEGER) AS $$
  UPDATE students
  SET malpractice_warning_ack_count = LEAST(students.malpractice_warning_ack_count + 1, 3)
  WHERE email = p_email
  RETURNING students.malpractice_warning_ack_count;
$$ LANGUAGE sql;

GRANT EXECUTE ON FUNCTION increment_malpractice_warning_ack TO service_role;

-- students.needs_rename — an admin-set flag ("please use a proper
-- username") for a student whose display_name isn't presentable
-- (spam/joke/meme handles, e.g. real ones already seen on this
-- leaderboard). Deliberately no self-serve /team control for setting
-- this yet — flagged one email at a time via a direct SQL statement,
-- same "targeted one-account data correction, not a UI, until asked
-- for" pattern already established for Puneet's manual
-- malpractice_incident_count bump. Checked by pomo-active.js before
-- allowing a new work phase to start, reusing the exact same
-- enforcement point and fault-tolerance discipline as
-- malpractice_frozen_until just above (a missing/pre-migration column
-- must never break the routine Start/Pause/Skip/Reset sync). Cleared
-- automatically by rename.js the moment the student actually renames
-- themselves — no admin action needed to un-flag once fixed.
ALTER TABLE students ADD COLUMN IF NOT EXISTS needs_rename BOOLEAN NOT NULL DEFAULT false;

-- Added once needs_rename gained real Claude-API-backed checks (see
-- lib/name-check.js). needs_rename_source ('admin' | 'ai_scan') and
-- name_check_reason (Claude's one-sentence explanation, shown in /team
-- for context) are both actively written by name-check-scan.js — the
-- scheduled function (every 15 minutes) that reviews a brand-new
-- registration or voluntary rename AFTER it's already been saved (see
-- lib/name-check.js's own top comment for the full history of designs
-- this went through the same day, including a brief detour through
-- "reject synchronously before saving," reverted on direct correction).
-- needs_rename can also still be set the old way — a direct, manual SQL
-- UPDATE by an admin who spots something that slipped through — and
-- these two fields work exactly as designed to explain why either way.
ALTER TABLE students ADD COLUMN IF NOT EXISTS needs_rename_source TEXT;
ALTER TABLE students ADD COLUMN IF NOT EXISTS name_check_reason TEXT;
-- Actively used by name-check-scan.js/get_name_check_candidates() below
-- to find students whose CURRENT display_name hasn't been checked yet
-- (NULL for a never-checked student, or != display_name for one who's
-- since renamed) — the whole mechanism that makes the scan's candidate
-- list "usually empty, occasionally a few new signups/renames" instead
-- of the whole roster every single tick.
ALTER TABLE students ADD COLUMN IF NOT EXISTS name_last_checked TEXT;

-- Caps how many real Claude API calls a single gated student can trigger,
-- closing an abuse vector a direct question raised: a needs_rename-gated
-- student could otherwise resubmit new names indefinitely, each one a
-- real billed API call. gate_name_check_count tracks real attempts PER
-- STUDENT, not a global cap; gate_escalated is set once the 3rd real
-- attempt in the current calendar month is ALSO rejected.
--
-- Went through three designs, each changed on a direct follow-up.
-- First: fall back to the free normalized-dodge check alone once
-- exhausted, rather than hard-blocking — but "what if they do more than
-- three inappropriate names" caught a real exploit in that: the dodge
-- check only catches a trivial tweak of the SAME name, not a genuinely
-- different one, so someone could deliberately burn 3 obviously-bad
-- names, then slip a 4th equally-bad name through completely unchecked.
-- Second: a 24h rolling-window cooldown instead — closed the exploit,
-- but replaced again on direct request for a real human in the loop
-- with no time cap: no automated Discord alert either (a follow-up
-- request ruled that out — "no discord webhook, they will manually
-- contact admin"). Third: a direct follow-up asked for the gated cap to
-- also "reset 1st of every month" — added gate_name_check_month
-- (rename.js treats a stored month that doesn't match the current one
-- as a fresh start, resetting BOTH the count and gate_escalated) as a
-- backstop alongside the manual clear, not instead of it: an admin can
-- still clear it sooner via /team (see team-clear-name-check.js), but a
-- student is never stuck for more than "however long is left in the
-- current month" even if nobody manually intervenes. The one-off SQL
-- fallback (same "no dedicated /team UI for every rare override"
-- pattern this codebase already used before /team's own clear button
-- existed) still works too:
--   UPDATE students SET gate_escalated = false, gate_name_check_count = 0
--   WHERE email = '...';
ALTER TABLE students ADD COLUMN IF NOT EXISTS gate_name_check_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE students ADD COLUMN IF NOT EXISTS gate_name_check_month TEXT;
ALTER TABLE students ADD COLUMN IF NOT EXISTS gate_escalated BOOLEAN NOT NULL DEFAULT false;

-- Separate cap for a NORMAL, non-gated rename — 3 successful renames per
-- calendar month, added on direct request ("everyone should have a
-- three rename per month limit otherwise we will unnecessarily use our
-- claude resources") once voluntary renames also started calling Claude
-- synchronously (see rename.js). Deliberately its own counter, not
-- shared with gate_name_check_count — a gated student resolving their
-- flag and an ordinary student renaming for fun are different
-- situations with different limits/consequences (one escalates to the
-- team, the other just waits until next month). Only a genuinely
-- SUCCESSFUL rename increments this — a rejected attempt (bad name)
-- doesn't cost the student one of their 3, only using one for real does.
ALTER TABLE students ADD COLUMN IF NOT EXISTS voluntary_rename_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE students ADD COLUMN IF NOT EXISTS voluntary_rename_month TEXT;

-- A permanent record of the most recent name that was ever flagged for
-- this student — deliberately NEVER cleared on resolution, unlike
-- needs_rename_source/name_check_reason (which describe the CURRENT
-- state and reset once a student successfully renames). Added on a
-- direct, concrete example: a real student's display name went from a
-- flaggable "SheSaidNo" to an unflagged-in-isolation "SheSaidMore" —
-- Claude, checking each name cold with zero memory of the other, judged
-- the second one ambiguous/harmless, missing that a human reading both
-- together would recognize it as the same joke, softened just enough to
-- pass. Every place that flags a name (check-name-background.js,
-- name-check-scan.js, rename.js's gated-resolution branch, even on a
-- REJECTED gated attempt — not just a successful one, since a rejected
-- attempt is itself real evidence of what this student just tried)
-- writes the flagged name here. checkNameAppropriate() then takes this
-- as optional context on every SUBSEQUENT check for that student, so
-- Claude can judge for itself whether the new name looks like a
-- continuation — the fix is giving the model the memory it was missing,
-- not a separate fuzzy-string-similarity heuristic layered on top (which
-- would need its own threshold-tuning and can't reason about theme/
-- meaning the way an actual model comparison can).
ALTER TABLE students ADD COLUMN IF NOT EXISTS last_flagged_name TEXT;

-- A soft, non-blocking nudge for /team — never sets needs_rename, never
-- gates anyone. Added after a real report ("he is trying to reply to
-- puneet koundal's username") that turned out to be genuinely
-- undetectable by content alone: a DIFFERENT student's name ("BUT WHOO
-- IS SHEEEE...") read, even with the connection spelled out directly to
-- Claude, as a real independent meme/song reference, not an inherently
-- suggestive name on its own — auto-flagging it (or, worse, a blanket
-- "flag any name containing she" rule, explicitly considered and
-- rejected — see CLAUDE.md) would misfire on every innocent use of a
-- common word/phrase, including pronoun-declaration names like
-- "SHE.HER". What CAN be done cheaply and safely: a plain word-overlap
-- check (no extra Claude call) between a new name and every OTHER
-- student's own last_flagged_name — not to auto-gate, just to surface
-- "this shares a word with a name that was flagged before, might be
-- worth a human glance" in /team. Recomputed fresh on every real check
-- (see lib/name-check.js's crossStudentReviewNote) and always
-- overwritten, including cleared to NULL when there's no match, so it
-- never goes stale on an old name.
ALTER TABLE students ADD COLUMN IF NOT EXISTS name_review_note TEXT;

-- Actively used by name-check-scan.js (netlify.toml, every 15 minutes)
-- to find only the students who actually need a fresh Claude check —
-- server-side, not a fetch-everything-then-filter-in-JS pattern. That
-- was this function's own predecessor, and it was a real, measured cost
-- problem once the cron briefly ran every 5 minutes: fetching all ~344
-- students on every tick to find usually-zero candidates measured out
-- to ~339MB/month against real production data, almost entirely wasted
-- on empty ticks. This RPC is the fix — returns only the (usually zero)
-- rows that genuinely qualify. Went briefly unused entirely the same
-- day (the whole scan was deleted, then restored — see
-- name-check-scan.js's own comment for the full back-and-forth), which
-- is why an earlier version of this comment called it dead; it isn't.
-- Also returns last_flagged_name (see its own comment above) so the
-- daily safety-net scan can pass it to checkNameAppropriate() as context,
-- the same as the other two check sites. The explicit DROP is required
-- here (not just CREATE OR REPLACE) because Postgres refuses to change
-- an existing function's RETURNS TABLE column set in place ("cannot
-- change return type of existing function") — a real, well-known
-- Postgres restriction, not specific to this project.
DROP FUNCTION IF EXISTS get_name_check_candidates(INTEGER);
CREATE OR REPLACE FUNCTION get_name_check_candidates(p_limit INTEGER)
RETURNS TABLE(email TEXT, display_name TEXT, last_flagged_name TEXT) AS $$
  SELECT email, display_name, last_flagged_name FROM students
  WHERE needs_rename = false
    AND display_name IS NOT NULL
    AND (name_last_checked IS NULL OR name_last_checked != display_name)
  LIMIT p_limit;
$$ LANGUAGE sql STABLE;

GRANT EXECUTE ON FUNCTION get_name_check_candidates TO service_role;

-- Multi-device/tab session-ownership protection — a real bug, confirmed
-- against production: pomo_active_session is ONE shared row per email,
-- so a second, stale tab/device silently re-syncing its own old idle
-- state can clobber a genuinely in-progress session on a DIFFERENT
-- device right before its completion call arrives, wiping out the only
-- server-side record pomodoro-complete.js verifies elapsed time
-- against — the student's real session then gets rejected as
-- unverifiable through no fault of their own (see CLAUDE.md, the
-- 2026-09-22 investigation into a real student's report). owner_token is
-- a random per-tab identity (see getPomoDeviceToken in progress.js,
-- generated once per tab load into sessionStorage, so it's distinct
-- across tabs/devices but stable across reloads of the SAME tab) stamped
-- by pomo-active.js whenever a genuinely new phase starts. pomo-active.js
-- then refuses to let a DIFFERENT device's conflicting write overwrite an
-- existing phase that's still actively running and hasn't hit its own
-- phase_end_at yet — the owning device keeps priority until its session
-- naturally completes, expires, or is changed by that SAME device,
-- rather than losing to whichever device's sync happens to land last.
ALTER TABLE pomo_active_session ADD COLUMN IF NOT EXISTS owner_token TEXT;

-- Site data corner (added 2026-09-22) — /team-editable storage for data
-- that today lives in a published Google Sheet CSV, read live by
-- gate-da-courses.html/gate-da-test-series.html/index.html (pricing) and
-- gate-da-free-notes.html (notes, lectures). These three tables are the
-- new storage the /team "Site data" tab reads/writes; the live pages
-- themselves are NOT switched over to reading from here yet — they keep
-- fetching the CSV exactly as before, by explicit instruction, until a
-- later, separate cutover. See CLAUDE.md's own "Site data corner" section
-- for the full writeup and that cutover's own to-do entry.

-- Mirrors sheets/pricing.csv 1:1. id is the same slug already used
-- everywhere else on the site (COMBOS[].id in gate-da-courses.html,
-- pricingMap keys) — kept as the real primary key rather than a
-- surrogate UUID, since every consumer already looks rows up by this
-- exact string.
CREATE TABLE IF NOT EXISTS site_pricing (
  id                TEXT PRIMARY KEY,
  type              TEXT NOT NULL,        -- 'combo' | 'individual' | 'test-series'
  name              TEXT NOT NULL,
  price             INTEGER,
  price_old         INTEGER,
  discount          TEXT,
  discount_reason   TEXT,
  discount_deadline DATE,
  validity          DATE,
  created_at        TIMESTAMPTZ DEFAULT now(),
  updated_at        TIMESTAMPTZ DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON site_pricing TO service_role;

-- Admin-only for now, added 2026-09-23 — /team's Pricing editor can set
-- this, but gate-da-courses.html does NOT read it; the live card's own
-- sold-out cutover still uses its own hardcoded soldOutDate in COMBOS
-- (see CLAUDE.md's "Site data corner" section). /team's form only shows
-- this field for the full-course row specifically (see SITE_DATA_RESOURCES
-- in team.js) — this column itself has no such restriction, since a
-- NULL value here is inert for every other row regardless.
ALTER TABLE site_pricing ADD COLUMN IF NOT EXISTS sold_out_date DATE;

-- Backs /team's mouse drag-and-drop card reorder (combo rows reorder
-- against other combo rows; individual+test-series rows share their own
-- separate order space — see bindPricingCardDrag/commitPricingDragOrder
-- in team.js). Unlike sold_out_date above, this one IS live (added
-- 2026-09-23, on direct request) — gate-da-courses.html's own COMBOS/
-- INDIVIDUAL arrays are sorted by this column at page load via the
-- public, unauthenticated netlify/functions/site-pricing-order.js
-- endpoint (returns id+display_order only, nothing else). Defaults to 0
-- for every row until someone actually drags a card.
ALTER TABLE site_pricing ADD COLUMN IF NOT EXISTS display_order INTEGER NOT NULL DEFAULT 0;

-- The "Enrol now" destination (COMBOS[].href/INDIVIDUAL[].href on the
-- live page, e.g. https://learn.taai.live/learn/batch/GATE-2027/content)
-- — admin-only for now, same as the two columns above; gate-da-courses.html
-- keeps using its own hardcoded href. A row with no enroll_url set reads
-- as "Coming Soon" in /team's own Pricing list (a computed Status column,
-- not a separate boolean — the button being unclickable is entirely a
-- function of "is there a real link yet", the same relationship the
-- 2028 card's own comingSoon card already has to its (nonexistent)
-- pricing row, just made explicit here instead of a separate flag that
-- could disagree with whether a link is actually set).
ALTER TABLE site_pricing ADD COLUMN IF NOT EXISTS enroll_url TEXT;

-- Mirrors sheets/notes.csv — one row per downloadable PDF, many per
-- subject (unlike pricing, subject is not unique, so a real UUID PK).
-- subject values are the same kebab-case ids notes-data.json's own
-- subjects[].id list already defines (linear-algebra, probability,
-- statistics, calculus, machine-learning, ai, python, data-structures,
-- algorithms, dbms) — /team's dropdown mirrors that fixed list rather
-- than inventing a new one, same "reuse the centralized list" discipline
-- team.js's SUBJECT_OPTIONS already applies for the Discord schedule
-- feature (see gate-da-subjects.js).
CREATE TABLE IF NOT EXISTS site_notes (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subject     TEXT NOT NULL,
  title       TEXT,
  description TEXT,
  file_url    TEXT,                        -- downloadable PDF link (note.file in gate-da-free-notes.html)
  posted_on   DATE,
  created_at  TIMESTAMPTZ DEFAULT now(),
  updated_at  TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_site_notes_subject ON site_notes(subject);
GRANT SELECT, INSERT, UPDATE, DELETE ON site_notes TO service_role;

-- Mirrors sheets/lectures.csv — one row per lecture video, numbered per
-- subject (lecture_number drives display order on the live page).
CREATE TABLE IF NOT EXISTS site_lectures (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subject        TEXT NOT NULL,
  lecture_number INTEGER,
  title          TEXT,
  youtube_url    TEXT,
  slides_url     TEXT,                     -- lecture.slidesFile in gate-da-free-notes.html — a URL, not a filename
  posted_on      DATE,
  created_at     TIMESTAMPTZ DEFAULT now(),
  updated_at     TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_site_lectures_subject ON site_lectures(subject);
GRANT SELECT, INSERT, UPDATE, DELETE ON site_lectures TO service_role;

-- Site-wide feature toggles, admin-controlled from /team's Site data >
-- Settings sub-tab. A single fixed row (id='main') rather than a table
-- per toggle — same tiny, fixed-shape-single-row pattern already used
-- by live_count_stats/hourly_activity_cutover elsewhere in this schema.
-- Add new BOOLEAN (or other) columns here as more toggles are needed,
-- rather than new tables. hide_financial_assistance controls whether
-- index.html's "Can't afford it right now?" CTA card renders at all —
-- read publicly/unauthenticated via netlify/functions/
-- site-settings-public.js, written admin-only via site-settings.js.
CREATE TABLE IF NOT EXISTS site_settings (
  id                         TEXT PRIMARY KEY DEFAULT 'main',
  hide_financial_assistance  BOOLEAN NOT NULL DEFAULT false,
  updated_at                 TIMESTAMPTZ DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON site_settings TO service_role;
INSERT INTO site_settings (id) VALUES ('main') ON CONFLICT (id) DO NOTHING;
-- /team Day card caption prompt template (2026-10-09, "keep the prompt
-- editable even after deployment"). NULL means "use the built-in default
-- in team/team.js". Placeholders like {{tasks}} are filled per day there.
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS daycard_prompt_template TEXT;

-- Leaderboard "About" text — a short WhatsApp-style status shown as a
-- chat bubble beside a student's name on the weekly top-20 board.
-- Written only by netlify/functions/set-about.js, which runs a
-- synchronous Claude check before saving and allows one successful
-- change per IST calendar month (about_changed_month = 'YYYY-MM').
-- about_check_count/about_check_month separately cap rejected attempts
-- per month so the rejection path can't burn unlimited Claude calls.
ALTER TABLE students ADD COLUMN IF NOT EXISTS about_text          TEXT;
ALTER TABLE students ADD COLUMN IF NOT EXISTS about_changed_month TEXT;
ALTER TABLE students ADD COLUMN IF NOT EXISTS about_check_count   INTEGER NOT NULL DEFAULT 0;
ALTER TABLE students ADD COLUMN IF NOT EXISTS about_check_month   TEXT;
-- The student's most recently rejected About text, passed to Claude as
-- context on their next attempt so a softened re-try of the same joke is
-- caught (mirrors last_flagged_name for display names). Never cleared.
ALTER TABLE students ADD COLUMN IF NOT EXISTS about_last_flagged TEXT;

-- Shadow-comparison log for the tracker-data Edge Function rollout
-- (netlify/functions/edge-shadow-log.js). Temporary: drop it once the
-- edge version is switched on and verified.
CREATE TABLE IF NOT EXISTS edge_shadow_log (
  id             BIGSERIAL PRIMARY KEY,
  created_at     TIMESTAMPTZ DEFAULT now(),
  match          BOOLEAN,
  diff_keys      TEXT[],
  old_ms         INTEGER,
  edge_ms        INTEGER,
  edge_server_ms INTEGER,
  is_student     BOOLEAN,
  error          TEXT
);
GRANT SELECT, INSERT, UPDATE, DELETE ON edge_shadow_log TO service_role;
GRANT USAGE, SELECT ON SEQUENCE edge_shadow_log_id_seq TO service_role;

-- Team moderation for an About that got past the Claude check, applied by
-- scripts/flag-about.mjs and enforced in set-about.js. The student stays on
-- the leaderboards either way.
--   1st flag: About removed, about_reset_allowed = true (may set a new one
--             right away, even past the weekly limit; cleared once they do).
--   2nd+ flag (circumventing): About removed, about_banned_until = +14 days.
-- about_flag_count is a permanent count of manual flags.
ALTER TABLE students ADD COLUMN IF NOT EXISTS about_flag_count    INTEGER NOT NULL DEFAULT 0;
ALTER TABLE students ADD COLUMN IF NOT EXISTS about_reset_allowed BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE students ADD COLUMN IF NOT EXISTS about_banned_until  TIMESTAMPTZ;


-- Task -> LMS lesson links, editable without a redeploy (2026-10-02).
-- Keyed by batch + subject + the exact task_text (the same key
-- task_progress effectively uses), in its own table rather than a column
-- on schedule_tasks, so reloading a schedule (load-schedule.mjs does a
-- full delete-and-replace per date) never wipes the links. tracker-data
-- returns the links for the batch being viewed; progress.js turns a
-- matching task's text into a link. Load/update with
-- `npm run load-task-links -- --batch=D <csv>` (Subject,Task,URL).
CREATE TABLE IF NOT EXISTS schedule_task_links (
  batch      TEXT NOT NULL,
  subject    TEXT NOT NULL,
  task_text  TEXT NOT NULL,
  url        TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (batch, subject, task_text)
);
ALTER TABLE schedule_task_links ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON schedule_task_links TO service_role;

-- LMS price sync (2026-10-16): the 15-minute discord-dispatch run reads
-- each course's price from the LMS (learn.taai.live) and updates
-- site_pricing.price when the LMS price has changed since the last check
-- ("last change wins"). See netlify/functions/lib/lms-price-sync.js.
-- Kept in its own table, not as site_pricing columns, because
-- site-pricing.js's PUT rebuilds the whole row from the /team form and
-- would wipe any column the form doesn't send.
-- One row per site_pricing id, plus one '__run__' row (time of last run).
CREATE TABLE IF NOT EXISTS lms_price_sync (
  id              TEXT PRIMARY KEY,
  slug            TEXT,
  lms_product_id  TEXT,
  lms_price       INTEGER,      -- what you pay on the LMS, as last seen
  lms_list_price  INTEGER,      -- the LMS's crossed-out price (shown for info only)
  status          TEXT,         -- baseline | applied | matched | held | skipped | unavailable | run
  checked_at      TIMESTAMPTZ,
  changed_at      TIMESTAMPTZ,  -- when the LMS price was last seen to change
  note            TEXT
);
ALTER TABLE lms_price_sync ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON lms_price_sync TO service_role;

-- Every detected LMS price change, applied or not (shown in /team).
CREATE TABLE IF NOT EXISTS lms_price_log (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id    TEXT NOT NULL,
  course_name  TEXT,
  lms_old      INTEGER,
  lms_new      INTEGER,
  site_old     INTEGER,
  site_new     INTEGER,
  status       TEXT,
  note         TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE lms_price_log ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON lms_price_log TO service_role;

-- "100 pe 100% off" challenge registrations (2026-10-18). A student who
-- buys the GATE 2028 Full Course registers their GATE identity BEFORE the
-- cutoff (GATE DA 2027 admit card release day), so a refund can only be
-- claimed with the scorecard of the person who registered. Insert-only from
-- netlify/functions/challenge-register.js (no student edit path: details
-- are locked once submitted; a correction is an admin delete via /team,
-- then the student submits again). email and gate_enrollment_id are each
-- unique so one person = one registration and one GATE ID = one claimant.
CREATE TABLE IF NOT EXISTS challenge_registrations (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email               TEXT NOT NULL,
  phone               TEXT NOT NULL,
  full_name           TEXT NOT NULL,
  gate_enrollment_id  TEXT NOT NULL,
  dob                 DATE NOT NULL,
  submitted_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  ip                  TEXT,
  user_agent          TEXT,
  CONSTRAINT challenge_registrations_email_key UNIQUE (email),
  CONSTRAINT challenge_registrations_enrollment_key UNIQUE (gate_enrollment_id)
);
ALTER TABLE challenge_registrations ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON challenge_registrations TO service_role;
-- Cutoff date (IST; the form closes at the end of this day). NULL means the
-- built-in default in challenge-register.js (2027-01-04, the admit card
-- date on gate2027.iitm.ac.in as of 2026-10-18). Set from /team.
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS challenge_cutoff DATE;
-- /team Offer poster caption prompt template (2026-10-19). NULL = the
-- built-in OP_DEFAULT_PROMPT in team/team.js.
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS offer_prompt_template TEXT;
-- Challenge-registration poster caption template (2026-10-19). NULL = the
-- built-in OP_CHALLENGE_PROMPT in team/team.js.
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS challenge_prompt_template TEXT;
-- UPI ID the refund is paid to (2026-10-18, direct request: refunds go to a
-- UPI ID the student gives, not the original payment method). Required by
-- challenge-register.js; nullable here only because the table already
-- existed when this was added.
ALTER TABLE challenge_registrations ADD COLUMN IF NOT EXISTS upi_id TEXT;
-- Google Drive link to the student's GATE DA 2027 application PDF
-- (2026-10-18, direct request; links, not uploads). Required by
-- challenge-register.js; only drive.google.com / docs.google.com accepted.
ALTER TABLE challenge_registrations ADD COLUMN IF NOT EXISTS registration_pdf_url TEXT;

-- ── Private pair-study boards (2026-10-23, /sunitesh101) ──────────────────
-- A passcode-protected shared checklist for two people following one roadmap.
-- The roadmap text and only a SHA-256 hash of the passcode live here (the repo
-- is public); netlify/functions/pair-board.js checks the passcode on every
-- request. Loaded by scripts/seed-pair-board.mjs. One shared tick per task.
CREATE TABLE IF NOT EXISTS pair_boards (
  slug          TEXT PRIMARY KEY,
  passcode_hash TEXT NOT NULL,
  roadmap       JSONB NOT NULL,
  names         JSONB NOT NULL DEFAULT '["Person 1","Person 2"]',
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS pair_ticks (
  board    TEXT NOT NULL REFERENCES pair_boards(slug) ON DELETE CASCADE,
  task_id  TEXT NOT NULL,
  done_by  SMALLINT NOT NULL CHECK (done_by IN (0, 1)),
  done_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (board, task_id, done_by)
);
ALTER TABLE pair_boards ENABLE ROW LEVEL SECURITY;
ALTER TABLE pair_ticks ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON pair_boards, pair_ticks TO service_role;
-- One tick per person per task (2026-10-23, "show both the names when clicked by
-- both"). For a pair_ticks table created with the earlier (board, task_id) key:
ALTER TABLE pair_ticks DROP CONSTRAINT IF EXISTS pair_ticks_pkey;
ALTER TABLE pair_ticks ADD PRIMARY KEY (board, task_id, done_by);

-- Notes links on the pair board (2026-10-23): each person attaches links
-- (usually Google Drive) to a day's topic, to study later.
CREATE TABLE IF NOT EXISTS pair_notes (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  board      TEXT NOT NULL REFERENCES pair_boards(slug) ON DELETE CASCADE,
  task_id    TEXT NOT NULL,
  added_by   SMALLINT NOT NULL CHECK (added_by IN (0, 1)),
  url        TEXT NOT NULL,
  label      TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pair_notes_board_idx ON pair_notes (board);
ALTER TABLE pair_notes ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON pair_notes TO service_role;

-- Pair tracker revision map (2026-10-23): one row per topic day on a board.
-- takeaway is a shared 1-2 line summary (anyone can edit it); conf0/conf1 are
-- each person's own confidence: 1 got it, 2 shaky, 3 weak, NULL not rated.
CREATE TABLE IF NOT EXISTS pair_topics (
  board TEXT NOT NULL REFERENCES pair_boards(slug) ON DELETE CASCADE,
  task_id TEXT NOT NULL,
  takeaway TEXT,
  takeaway_by SMALLINT CHECK (takeaway_by IN (0, 1)),
  takeaway_at TIMESTAMPTZ,
  conf0 SMALLINT CHECK (conf0 IN (1, 2, 3)),
  conf1 SMALLINT CHECK (conf1 IN (1, 2, 3)),
  PRIMARY KEY (board, task_id)
);
ALTER TABLE pair_topics ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON pair_topics TO service_role;

-- Pair tracker identities (2026-10-24): which device picked which person, so
-- once one of the two names is taken the other device can only pick the other.
-- claims = [ {device, at} | null, {device, at} | null ] for person 0 and 1.
ALTER TABLE pair_boards ADD COLUMN IF NOT EXISTS claims JSONB NOT NULL DEFAULT '[null, null]'::jsonb;

-- ── Leaderboard snapshots in one request each (2026-10-24) ──────────────
-- Supabase's "Log Ingestion" meter counts one log line per database
-- request. Rebuilding the shared weekly snapshot (lib/board-cache.js) took
-- about 10 requests, the last-week one about 9, and each viewer's own
-- details 5. These three functions return the same raw rows in ONE request
-- each; all ranking, tie-breaking and filtering stays in the JavaScript, so
-- the output is unchanged. board-cache.js falls back to the old queries if
-- a function doesn't exist yet. Emails are picked with a margin (top 30
-- this week, top 20 today) so the JavaScript always has every row it needs.
CREATE OR REPLACE FUNCTION board_weekly_snapshot(p_week DATE, p_last_week DATE, p_today DATE, p_now BIGINT)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  v_flagged TEXT[];
  v_live    INTEGER;
  v_max     INTEGER;
  v_lookup  TEXT[];
BEGIN
  SELECT coalesce(array_agg(email), '{}') INTO v_flagged FROM students WHERE needs_rename = true;
  SELECT count(*) INTO v_live FROM pomo_active_session WHERE running AND phase_end_at > p_now;
  SELECT u.max_count INTO v_max FROM update_live_count_max(v_live) u;
  SELECT coalesce(array_agg(DISTINCT e), '{}') INTO v_lookup FROM (
    (SELECT email AS e FROM pomodoro_stats WHERE week_start = p_week AND NOT (email = ANY(v_flagged))
      ORDER BY total_minutes DESC, email COLLATE "C" LIMIT 30)
    UNION
    (SELECT email AS e FROM pomo_daily_sessions WHERE date = p_today AND NOT (email = ANY(v_flagged))
      ORDER BY total_minutes DESC, email COLLATE "C" LIMIT 20)
  ) x;
  RETURN jsonb_build_object(
    'flagged', to_jsonb(v_flagged),
    'lookup', to_jsonb(v_lookup),
    'live_count', v_live,
    'max_count', coalesce(v_max, v_live),
    'week_rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('email', email, 'total_minutes', total_minutes, 'total_sessions', total_sessions)), '[]'::jsonb)
                  FROM pomodoro_stats WHERE week_start = p_week),
    'today_rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('email', email, 'total_minutes', total_minutes)), '[]'::jsonb)
                   FROM pomo_daily_sessions WHERE date = p_today),
    'students', (SELECT coalesce(jsonb_agg(jsonb_build_object('email', email, 'display_name', display_name, 'current_streak', current_streak,
                   'all_time_minutes', all_time_minutes, 'about_text', about_text, 'about_changed_month', about_changed_month,
                   'about_check_count', about_check_count, 'about_check_month', about_check_month)), '[]'::jsonb)
                 FROM students WHERE email = ANY(v_lookup)),
    'sessions', (SELECT coalesce(jsonb_agg(jsonb_build_object('email', email, 'running', running, 'phase_end_at', phase_end_at, 'mode', mode,
                   'total_seconds', total_seconds, 'updated_at', updated_at)), '[]'::jsonb)
                 FROM pomo_active_session WHERE email = ANY(v_lookup)),
    'last_week_ranks', (SELECT coalesce(jsonb_agg(jsonb_build_object('email', email, 'final_rank', final_rank)), '[]'::jsonb)
                        FROM pomodoro_stats WHERE week_start = p_last_week AND email = ANY(v_lookup) AND final_rank IS NOT NULL)
  );
END $$;

CREATE OR REPLACE FUNCTION board_lastweek_snapshot(p_week DATE, p_prev_week DATE, p_now BIGINT)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  v_flagged TEXT[];
  v_live    INTEGER;
  v_max     INTEGER;
  v_top     jsonb;
  v_emails  TEXT[];
BEGIN
  SELECT coalesce(array_agg(email), '{}') INTO v_flagged FROM students WHERE needs_rename = true;
  SELECT count(*) INTO v_live FROM pomo_active_session WHERE running AND phase_end_at > p_now;
  SELECT u.max_count INTO v_max FROM update_live_count_max(v_live) u;
  SELECT coalesce(jsonb_agg(jsonb_build_object('email', email, 'total_minutes', total_minutes) ORDER BY rn), '[]'::jsonb),
         coalesce(array_agg(email ORDER BY rn), '{}')
    INTO v_top, v_emails
    FROM (SELECT email, total_minutes, row_number() OVER (ORDER BY total_minutes DESC, email COLLATE "C") AS rn
            FROM pomodoro_stats WHERE week_start = p_week AND NOT (email = ANY(v_flagged))) t
   WHERE rn <= 5;
  RETURN jsonb_build_object(
    'flagged', to_jsonb(v_flagged),
    'live_count', v_live,
    'max_count', coalesce(v_max, v_live),
    'top', v_top,
    'week_rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('email', email, 'total_minutes', total_minutes)), '[]'::jsonb)
                  FROM pomodoro_stats WHERE week_start = p_week),
    'prev_order', (SELECT coalesce(jsonb_agg(email ORDER BY total_minutes DESC, email COLLATE "C"), '[]'::jsonb)
                   FROM pomodoro_stats WHERE week_start = p_prev_week),
    'students', (SELECT coalesce(jsonb_agg(jsonb_build_object('email', email, 'display_name', display_name, 'all_time_minutes', all_time_minutes)), '[]'::jsonb)
                 FROM students WHERE email = ANY(v_emails)),
    'sessions', (SELECT coalesce(jsonb_agg(jsonb_build_object('email', email, 'running', running, 'phase_end_at', phase_end_at, 'mode', mode,
                   'total_seconds', total_seconds, 'updated_at', updated_at)), '[]'::jsonb)
                 FROM pomo_active_session WHERE email = ANY(v_emails))
  );
END $$;

-- One viewer's own details. Any date may be NULL (that part is then null).
CREATE OR REPLACE FUNCTION board_viewer(p_email TEXT, p_last_week DATE, p_week DATE, p_today DATE)
RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object(
    'student', (SELECT jsonb_build_object('email', email, 'display_name', display_name, 'current_streak', current_streak,
                  'all_time_minutes', all_time_minutes, 'about_text', about_text, 'about_changed_month', about_changed_month,
                  'about_check_count', about_check_count, 'about_check_month', about_check_month,
                  'about_banned_until', about_banned_until, 'about_reset_allowed', about_reset_allowed)
                FROM students WHERE email = p_email),
    'session', (SELECT jsonb_build_object('email', email, 'running', running, 'phase_end_at', phase_end_at, 'mode', mode,
                  'total_seconds', total_seconds, 'updated_at', updated_at)
                FROM pomo_active_session WHERE email = p_email),
    'final_rank', (SELECT final_rank FROM pomodoro_stats WHERE email = p_email AND week_start = p_last_week),
    'week', (SELECT jsonb_build_object('email', email, 'total_minutes', total_minutes, 'total_sessions', total_sessions)
             FROM pomodoro_stats WHERE email = p_email AND week_start = p_week),
    'today', (SELECT jsonb_build_object('email', email, 'total_minutes', total_minutes)
              FROM pomo_daily_sessions WHERE email = p_email AND date = p_today)
  );
$$;

-- Only the server (service_role) may run these: board_viewer returns one
-- student's details by email, so the browser-facing roles must not.
REVOKE EXECUTE ON FUNCTION board_weekly_snapshot(DATE, DATE, DATE, BIGINT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION board_lastweek_snapshot(DATE, DATE, BIGINT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION board_viewer(TEXT, DATE, DATE, DATE) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION board_weekly_snapshot(DATE, DATE, DATE, BIGINT) TO service_role;
GRANT EXECUTE ON FUNCTION board_lastweek_snapshot(DATE, DATE, BIGINT) TO service_role;
GRANT EXECUTE ON FUNCTION board_viewer(TEXT, DATE, DATE, DATE) TO service_role;

-- Ranker's batch tag (2026-10-26): students the team has already picked into
-- the ranker's batch, set by hand in /team > Students so they aren't
-- shortlisted again. Never set automatically.
ALTER TABLE students ADD COLUMN IF NOT EXISTS rankers_batch BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE students ADD COLUMN IF NOT EXISTS rankers_batch_at TIMESTAMPTZ;

-- Schedule run-out reminder (2026-11-06): per batch, the last schedule date the
-- team marked "no more schedule coming" for ({"D": "2026-11-15"}). The daily
-- 'schedule_runout' scheduled post skips a batch while its current last date
-- equals the stored one; a newer schedule turns reminders back on by itself.
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS schedule_reminder_off JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Pomodoro ring color follows the account (2026-11-08). Index into
-- POMO_GRADIENTS in progress.js (0 Sunset .. 4 Berry); NULL = never picked.
ALTER TABLE students ADD COLUMN IF NOT EXISTS pomo_gradient SMALLINT;

-- Resources page counters (2026-11-08): visits, PDF downloads, lecture plays and
-- slides downloads on /gate-da-free-notes. One row per IST day + kind + item, so
-- the table stays small (no row per click). item_id is the site_notes /
-- site_lectures id, '' for page visits. Written only through bump_resource_stat
-- (resource-event.js), read by team-resource-stats.js.
CREATE TABLE IF NOT EXISTS resource_stats (
  day     DATE NOT NULL,
  kind    TEXT NOT NULL,
  item_id TEXT NOT NULL DEFAULT '',
  count   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, kind, item_id)
);
ALTER TABLE resource_stats ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON resource_stats TO service_role;

CREATE OR REPLACE FUNCTION bump_resource_stat(p_day DATE, p_kind TEXT, p_item TEXT)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO resource_stats (day, kind, item_id, count) VALUES (p_day, p_kind, p_item, 1)
  ON CONFLICT (day, kind, item_id) DO UPDATE SET count = resource_stats.count + 1;
$$;
REVOKE EXECUTE ON FUNCTION bump_resource_stat(DATE, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION bump_resource_stat(DATE, TEXT, TEXT) TO service_role;

-- Piracy takedown log (2026-11-12): one row per Telegram link reported in a
-- takedown notice (channel, message, invite, private channel or account).
-- Written from /team > Piracy (team-piracy.js); piracy-check.js looks at
-- Telegram's public pages daily and updates status ('reported' until first
-- checked, then 'up' | 'removed' | 'moved' | 'unchecked' for private links).
CREATE TABLE IF NOT EXISTS piracy_reports (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  link              TEXT NOT NULL UNIQUE,
  kind              TEXT NOT NULL,
  scope             TEXT,
  channel_name      TEXT,
  subscribers       INTEGER,
  role              TEXT,
  notice_label      TEXT,
  first_reported_on DATE NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Kolkata')::date,
  last_reported_on  DATE NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Kolkata')::date,
  times_reported    INTEGER NOT NULL DEFAULT 1,
  status            TEXT NOT NULL DEFAULT 'reported',
  check_note        TEXT,
  checked_at        TIMESTAMPTZ,
  removed_on        DATE,
  expected_title    TEXT,
  notes             TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE piracy_reports ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON piracy_reports TO service_role;

-- Signature block for takedown notices (kept out of the public repo).
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS piracy_signature TEXT;

-- Piracy scanner finds (2026-11-12): channels/groups/invites the Telegram
-- scanner (piracy-scanner/scanner.py, runs on a separate server) thinks share
-- TAAI content. Reviewed in /team > Piracy > Found: status 'new' | 'confirmed'
-- (turned into a notice) | 'dismissed' (not piracy; the scanner keeps it
-- dismissed and only refreshes its numbers).
CREATE TABLE IF NOT EXISTS piracy_candidates (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  link          TEXT NOT NULL UNIQUE,
  kind          TEXT,
  title         TEXT,
  username      TEXT,
  tg_id         TEXT,
  subscribers   INTEGER,
  score         INTEGER NOT NULL DEFAULT 0,
  reasons       JSONB NOT NULL DEFAULT '[]'::jsonb,
  sample_links  JSONB NOT NULL DEFAULT '[]'::jsonb,
  file_names    JSONB NOT NULL DEFAULT '[]'::jsonb,
  found_via     TEXT,
  status        TEXT NOT NULL DEFAULT 'new',
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at   TIMESTAMPTZ
);
ALTER TABLE piracy_candidates ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON piracy_candidates TO service_role;

-- Search terms for the scanner, one per line, edited in /team (NULL = the
-- scanner's built-in list).
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS piracy_terms TEXT;

-- Piracy scanner: which search terms find things (2026-11-12). The scanner
-- saves every term that surfaced or matched each find, and one row per run with
-- per-term counts ({term: {name, posts, inside, finds}}). /team > Piracy >
-- Found shows them per term, with how many finds were confirmed or dismissed.
ALTER TABLE piracy_candidates ADD COLUMN IF NOT EXISTS matched_terms JSONB NOT NULL DEFAULT '[]'::jsonb;
CREATE TABLE IF NOT EXISTS piracy_scan_runs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ran_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  duration_s    INTEGER,
  candidates    INTEGER,
  lookups       INTEGER,
  post_searches INTEGER,
  term_stats    JSONB NOT NULL DEFAULT '{}'::jsonb
);
ALTER TABLE piracy_scan_runs ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON piracy_scan_runs TO service_role;

-- Gmail auto-log of takedown notices (2026-11-13): one row per sent email
-- that piracy-ingest.js has logged, so the Apps Script can re-send safely.
CREATE TABLE IF NOT EXISTS piracy_ingested (
  message_id  TEXT PRIMARY KEY,
  subject     TEXT,
  sent_on     DATE,
  links       INT NOT NULL DEFAULT 0,
  added       INT NOT NULL DEFAULT 0,
  updated     INT NOT NULL DEFAULT 0,
  ingested_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE piracy_ingested ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON piracy_ingested TO service_role;

-- 2 AM Club winner announcement (2026-11-18): one row (id 'main') holding the
-- winner's name, photos (compressed JPEG data URLs) and LinkedIn post, set in
-- /team > Marketing > 2 AM winner and shown as a popup on the tracker.
CREATE TABLE IF NOT EXISTS club_winner (
  id         TEXT PRIMARY KEY DEFAULT 'main',
  data       JSONB,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE club_winner ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON club_winner TO service_role;

-- Free All India Mini FLT promo (2026-11-23): topics, test link and an on/off
-- switch, edited in /team > Site data > Settings. NULL = built-in default
-- (netlify/functions/lib/mini-flt.js).
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS mini_flt JSONB;

-- Rolling strip at the top of the pages (2026-11-23): on/off, Mini FLT or a
-- custom message, button text, link, light/dark. Edited in /team > Site data >
-- Settings. NULL = built-in default (netlify/functions/lib/mini-flt.js).
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS top_strip JSONB;

-- ── Competitor YouTube monitor (2026-11-24) ──────────────────────────────
-- /team > Competitors. netlify/functions/yt-monitor.js runs every 6 hours
-- (and on "Refresh now" in /team) and records each channel's subscribers and
-- every video's views/likes/comments, via the YouTube Data API when
-- YOUTUBE_API_KEY is set, else the public RSS feeds (latest 15 videos only).
CREATE TABLE IF NOT EXISTS yt_channels (
  channel_id  TEXT PRIMARY KEY,
  handle      TEXT,
  title       TEXT,
  label       TEXT,
  is_us       BOOLEAN NOT NULL DEFAULT false,
  active      BOOLEAN NOT NULL DEFAULT true,
  sort        INTEGER NOT NULL DEFAULT 100,
  thumbnail   TEXT,
  uploads_playlist TEXT,
  added_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- one row per channel per IST day (the last run of the day wins)
CREATE TABLE IF NOT EXISTS yt_channel_stats (
  channel_id  TEXT NOT NULL,
  taken_on    DATE NOT NULL,
  subscribers BIGINT,
  total_views BIGINT,
  video_count INTEGER,
  taken_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (channel_id, taken_on)
);
CREATE TABLE IF NOT EXISTS yt_videos (
  video_id     TEXT PRIMARY KEY,
  channel_id   TEXT NOT NULL,
  title        TEXT,
  published_at TIMESTAMPTZ,
  kind         TEXT,          -- 'video' | 'short' | 'live'
  duration_s   INTEGER,
  views        BIGINT,
  likes        BIGINT,
  comments     BIGINT,
  views_24h    BIGINT,        -- views when first seen 24-30 h after publishing
  views_7d     BIGINT,        -- views when first seen 7 days to 7 days 12 h after
  first_seen   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS yt_videos_channel_pub ON yt_videos (channel_id, published_at DESC);
-- every run's numbers for videos under 30 days old (pruned after 60 days)
CREATE TABLE IF NOT EXISTS yt_video_stats (
  video_id  TEXT NOT NULL,
  taken_at  TIMESTAMPTZ NOT NULL,
  views     BIGINT,
  likes     BIGINT,
  comments  BIGINT,
  PRIMARY KEY (video_id, taken_at)
);
CREATE TABLE IF NOT EXISTS yt_runs (
  id        BIGSERIAL PRIMARY KEY,
  ran_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  source    TEXT,             -- 'api' | 'rss'
  channels  INTEGER,
  videos    INTEGER,
  units     INTEGER,          -- YouTube API quota units used
  error     TEXT
);
ALTER TABLE yt_channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE yt_channel_stats ENABLE ROW LEVEL SECURITY;
ALTER TABLE yt_videos ENABLE ROW LEVEL SECURITY;
ALTER TABLE yt_video_stats ENABLE ROW LEVEL SECURITY;
ALTER TABLE yt_runs ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON yt_channels, yt_channel_stats, yt_videos, yt_video_stats, yt_runs TO service_role;
GRANT USAGE, SELECT ON SEQUENCE yt_runs_id_seq TO service_role;
INSERT INTO yt_channels (channel_id, handle, label, is_us, sort) VALUES
  ('UCqvokBUp6g-0NEt9TIsO2_A', 'Manojkumar_TAAI', 'TAAI', true, 0),
  ('UCc6mOzNd6PxJkBsLPT8WEGA', 'GfG_GATE', 'GfG GATE', false, 10),
  ('UCJ9CklGQK-b_iSSuFvEVDXg', 'GeeksforGeeksGATEEnglish', 'GfG GATE English', false, 11),
  ('UCuGWIkiNaWjsCqybgxGuxfg', 'gatewallah_cse_da', 'GATE Wallah CSE & DA', false, 20),
  ('UCOsV75fSUr8gnMbhx-Qh3Lg', 'gatewallahenglish', 'GATE Wallah English', false, 21),
  ('UCyvbBJhLJ-5YqwPA884vj0Q', 'GOClassesforGATECS', 'GO Classes CS', false, 30),
  ('UCkOaW747107QQNo-o0yhJGg', 'GOClassesforGATEDA', 'GO Classes DA', false, 31),
  ('UCwrZjJwUFkHRZAej9MPCJgA', 'themlhub-ai', 'The ML Hub', false, 40),
  ('UCSZ4B14ShWqkXiTHk-YOL_w', 'Gatecsit-dsai', 'Unacademy GATE CSIT & DA', false, 50)
ON CONFLICT (channel_id) DO NOTHING;

-- ── Competitor website watcher (2026-11-25) ──────────────────────────────
-- /team > Competitors > Websites. web-monitor.js (every 12 hours) reads each
-- page in web_pages; a snapshot is stored only when something changed, and
-- each change is a row in web_changes. See netlify/functions/lib/web-monitor.js.
-- extractor: 'text' (any page: readable text + every rupee amount),
--            'gfg' (GeeksforGeeks course list data), 'pw' (PW batch list data),
--            'sitemap' (a sitemap.xml: reports new and removed pages).
-- match: optional regex; only offers (gfg/pw) or URLs (sitemap) matching it.
CREATE TABLE IF NOT EXISTS web_pages (
  id              BIGSERIAL PRIMARY KEY,
  competitor      TEXT NOT NULL,
  label           TEXT,
  url             TEXT NOT NULL UNIQUE,
  extractor       TEXT NOT NULL DEFAULT 'text',
  match           TEXT,
  active          BOOLEAN NOT NULL DEFAULT true,
  sort            INT NOT NULL DEFAULT 50,
  last_checked_at TIMESTAMPTZ,
  last_status     INT,
  last_error      TEXT,
  last_count      INT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS web_snapshots (
  id        BIGSERIAL PRIMARY KEY,
  page_id   BIGINT NOT NULL REFERENCES web_pages(id) ON DELETE CASCADE,
  taken_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  title     TEXT,
  lines     JSONB NOT NULL DEFAULT '[]',
  offers    JSONB NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS web_snapshots_page ON web_snapshots (page_id, taken_at DESC);
CREATE TABLE IF NOT EXISTS web_changes (
  id          BIGSERIAL PRIMARY KEY,
  page_id     BIGINT NOT NULL REFERENCES web_pages(id) ON DELETE CASCADE,
  detected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  kind        TEXT NOT NULL,   -- price | offer_new | offer_gone | text | title | page_new | page_gone | error
  summary     TEXT NOT NULL,
  detail      JSONB NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS web_changes_time ON web_changes (detected_at DESC);
CREATE TABLE IF NOT EXISTS web_sitemap_urls (
  page_id    BIGINT NOT NULL REFERENCES web_pages(id) ON DELETE CASCADE,
  url        TEXT NOT NULL,
  first_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen  TIMESTAMPTZ NOT NULL DEFAULT now(),
  gone_at    TIMESTAMPTZ,
  PRIMARY KEY (page_id, url)
);
ALTER TABLE web_pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE web_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE web_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE web_sitemap_urls ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON web_pages, web_snapshots, web_changes, web_sitemap_urls TO service_role;
GRANT USAGE, SELECT ON SEQUENCE web_pages_id_seq, web_snapshots_id_seq, web_changes_id_seq TO service_role;
INSERT INTO web_pages (competitor, label, url, extractor, match, sort) VALUES
  ('GATE Wallah', 'GATE DA batches', 'https://www.pw.live/gate/data-science-ai/batches', 'pw', NULL, 10),
  ('GfG GATE', 'GATE courses (DA only)', 'https://www.geeksforgeeks.org/courses/category/gate', 'gfg', '\bDA\b|data science', 20),
  ('GO Classes', 'GATE DA Complete Course', 'https://www.goclasses.in/courses/GATE-DA-Course', 'text', NULL, 30),
  ('GO Classes', 'CSE + DA combo', 'https://www.goclasses.in/courses/GATE-CSE--DA-Complete-Course-Combo-65cccbdae4b0d6798976d67f', 'text', NULL, 31),
  ('GO Classes', 'DA weekly quizzes', 'https://www.goclasses.in/s/pages/gate-da-weekly-quizzes', 'text', NULL, 32),
  ('GO Classes', 'Test series', 'https://www.goclasses.in/s/pages/testseries', 'text', NULL, 33),
  ('GO Classes', 'Linear Algebra course', 'https://www.goclasses.in/courses/Linear-Algebra-65e16b97e4b0650d691ca473', 'text', NULL, 34),
  ('GO Classes', 'Probability & Statistics course', 'https://www.goclasses.in/courses/Probability-and-Statistics-65e7127e5b1a1c153eaf970d', 'text', NULL, 35),
  ('The ML Hub', 'Course fees', 'https://themlhub.ai/gate-da-course-fees', 'text', NULL, 40),
  ('The ML Hub', 'GATE DA course', 'https://themlhub.ai/gate-da-course', 'text', NULL, 41),
  ('The ML Hub', 'Elite course', 'https://themlhub.ai/gate-da-course-elite', 'text', NULL, 42),
  ('The ML Hub', 'Test series', 'https://themlhub.ai/gate-da-test-series', 'text', NULL, 43),
  ('The ML Hub', 'DA schedule', 'https://themlhub.ai/schedule-gate-da', 'text', NULL, 44),
  ('The ML Hub', 'All pages (sitemap)', 'https://themlhub.ai/sitemap.xml', 'sitemap', NULL, 45)
ON CONFLICT (url) DO NOTHING;


-- Resources survey emails (2026-11-27): at the end of the one-time survey on
-- /gate-da-free-notes a visitor may leave an email to be sent a discount code.
-- Kept with their three answers so the code can fit them (e.g. GATE 2028 for
-- 3rd years). One row per email (a repeat updates the answers). Written only by
-- resource-lead.js (service role), read by team-resource-leads.js (admin).
CREATE TABLE IF NOT EXISTS resource_leads (
  id         BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  email      TEXT NOT NULL UNIQUE,
  year       TEXT,
  prep       TEXT,
  source     TEXT,
  sent_at    TIMESTAMPTZ
);
ALTER TABLE resource_leads ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON resource_leads TO service_role;
GRANT USAGE, SELECT ON SEQUENCE resource_leads_id_seq TO service_role;

-- Practice videos on the Resources page (2026-11-28): each video in
-- site_lectures is either a lecture or a practice video (e.g. "30 Most
-- Expected Linear Algebra Questions"); practice ones show under their own
-- "Practice" heading after the lectures. Set in /team > Site data > Lectures.
ALTER TABLE site_lectures ADD COLUMN IF NOT EXISTS section TEXT NOT NULL DEFAULT 'lecture';

-- 2026-12-04: /team can choose per note / lecture whether its date shows on
-- the Resources page (gate-da-free-notes.html). Run once in the SQL editor.
ALTER TABLE site_notes ADD COLUMN IF NOT EXISTS show_date BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE site_lectures ADD COLUMN IF NOT EXISTS show_date BOOLEAN NOT NULL DEFAULT true;

-- Sign in with Google (2026-12-04), see netlify/functions/lib/auth.js.
-- google_email: a Google account linked to this student when it isn't the
-- student's own email (automatic link from the old sign-in cookie, or an
-- approved "I used a different email before" request). merged_into: this
-- account's progress was moved to that one (nothing is deleted).
ALTER TABLE students ADD COLUMN IF NOT EXISTS google_email TEXT;
ALTER TABLE students ADD COLUMN IF NOT EXISTS google_link_source TEXT;
ALTER TABLE students ADD COLUMN IF NOT EXISTS google_linked_at TIMESTAMPTZ;
ALTER TABLE students ADD COLUMN IF NOT EXISTS merged_into TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS students_google_email_key ON students (google_email) WHERE google_email IS NOT NULL;

CREATE TABLE IF NOT EXISTS account_link_requests (
  id            UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  account_email TEXT NOT NULL,   -- signed in with this now
  old_email     TEXT NOT NULL,   -- says their progress is here
  status        TEXT NOT NULL DEFAULT 'pending', -- pending | working | approved | rejected
  result        JSONB,
  created_at    TIMESTAMPTZ DEFAULT now(),
  decided_at    TIMESTAMPTZ,
  decided_by    TEXT
);
ALTER TABLE account_link_requests ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON account_link_requests TO service_role;

-- Batches as a setting (2026-12-04), see netlify/functions/lib/batches.js:
-- edited in /team > Students > Batches. NULL = the built-in list (C and D).
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS batches JSONB;

-- Every Google sign-in (2026-12-05): the Google account used and when, so
-- the team can list which students signed in with Google and with which
-- Gmail, including the usual case where it's the student's own email.
-- Written best-effort by auth-google.js; nothing reads it for sign-in.
ALTER TABLE students ADD COLUMN IF NOT EXISTS google_signin_email TEXT;
ALTER TABLE students ADD COLUMN IF NOT EXISTS google_first_signin_at TIMESTAMPTZ;
ALTER TABLE students ADD COLUMN IF NOT EXISTS google_last_signin_at TIMESTAMPTZ;

-- 2 AM Club banner on the tracker, switched in /team > Website > Settings (2026-12-05).
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS club_banner_on BOOLEAN NOT NULL DEFAULT false;

-- /team permissions by login email (2026-12-09): {email: [section, ...]}.
-- Anyone not listed keeps full access; owners always see everything.
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS team_access JSONB;

-- Team to-dos (2026-12-10): one to-do calendar per /team member, see
-- netlify/functions/lib/team-todos.js for who sees and changes what.
-- team_people: {email: {name, reports_to}}, set by owners in /team > To-dos.
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS team_people JSONB;
CREATE TABLE IF NOT EXISTS team_todos (
  id          BIGSERIAL PRIMARY KEY,
  owner_email TEXT NOT NULL,            -- whose calendar it is on
  created_by  TEXT NOT NULL,            -- who added it
  title       TEXT NOT NULL,
  notes       TEXT,
  due_date    DATE NOT NULL,
  done        BOOLEAN NOT NULL DEFAULT false,
  done_at     TIMESTAMPTZ,
  done_by     TEXT,
  visibility  TEXT NOT NULL DEFAULT 'up' CHECK (visibility IN ('private', 'up', 'team')),
  created_at  TIMESTAMPTZ DEFAULT now(),
  updated_at  TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS team_todos_owner_due ON team_todos (owner_email, due_date);
CREATE INDEX IF NOT EXISTS team_todos_due ON team_todos (due_date);
ALTER TABLE team_todos ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON team_todos TO service_role;
GRANT USAGE, SELECT ON SEQUENCE team_todos_id_seq TO service_role;

-- Piracy audit and custody log (2026-12-12). Append-only: who did what to
-- the takedown log, scanner finds, evidence and records, and every evidence
-- file opened, downloaded or exported. Each row's row_hash covers the row
-- and the previous row's hash (a chain, ordered by seq), so changing or
-- removing any earlier row shows up in piracy_audit_verify(). Edits and
-- deletes are blocked by triggers, for the server's own key too.
-- Written by netlify/functions/lib/piracy-audit.js, read in /team > Piracy > Activity.
CREATE TABLE IF NOT EXISTS piracy_audit (
  id        BIGSERIAL PRIMARY KEY,
  seq       BIGINT UNIQUE,                 -- chain order, set by the trigger
  at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor     TEXT NOT NULL,                 -- login email, or 'gmail-auto-log' / 'scanner'
  action    TEXT NOT NULL,
  target    TEXT,
  detail    JSONB,
  prev_hash TEXT,
  row_hash  TEXT
);
CREATE INDEX IF NOT EXISTS piracy_audit_at ON piracy_audit (at DESC);
CREATE OR REPLACE FUNCTION piracy_audit_hash(prev TEXT, s BIGINT, a TIMESTAMPTZ, who TEXT, act TEXT, tgt TEXT, det JSONB)
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(sha256(convert_to(
    coalesce(prev, '') || '|' || s::text || '|' || to_char(a AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') || '|' ||
    who || '|' || act || '|' || coalesce(tgt, '') || '|' || coalesce(det::text, ''), 'UTF8')), 'hex');
$$;
CREATE OR REPLACE FUNCTION piracy_audit_chain() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE last_seq BIGINT; last_hash TEXT;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('piracy_audit_chain'));
  SELECT seq, row_hash INTO last_seq, last_hash FROM piracy_audit ORDER BY seq DESC NULLS LAST LIMIT 1;
  NEW.seq := coalesce(last_seq, 0) + 1;
  NEW.at := clock_timestamp();
  NEW.prev_hash := last_hash;
  NEW.row_hash := piracy_audit_hash(last_hash, NEW.seq, NEW.at, NEW.actor, NEW.action, NEW.target, NEW.detail);
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION piracy_audit_readonly() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'piracy_audit is append-only'; END $$;
DROP TRIGGER IF EXISTS piracy_audit_chain ON piracy_audit;
CREATE TRIGGER piracy_audit_chain BEFORE INSERT ON piracy_audit FOR EACH ROW EXECUTE FUNCTION piracy_audit_chain();
DROP TRIGGER IF EXISTS piracy_audit_no_change ON piracy_audit;
CREATE TRIGGER piracy_audit_no_change BEFORE UPDATE OR DELETE ON piracy_audit FOR EACH ROW EXECUTE FUNCTION piracy_audit_readonly();
DROP TRIGGER IF EXISTS piracy_audit_no_truncate ON piracy_audit;
CREATE TRIGGER piracy_audit_no_truncate BEFORE TRUNCATE ON piracy_audit FOR EACH STATEMENT EXECUTE FUNCTION piracy_audit_readonly();
-- Checks the whole chain: total rows, and the first seq whose hash doesn't
-- match (null when intact). A missing seq number counts as a break too.
CREATE OR REPLACE FUNCTION piracy_audit_verify() RETURNS TABLE (total BIGINT, first_bad_seq BIGINT, last_hash TEXT)
LANGUAGE plpgsql STABLE AS $$
DECLARE r RECORD; prev TEXT := NULL; expect BIGINT := 1; n BIGINT := 0; bad BIGINT := NULL;
BEGIN
  FOR r IN SELECT * FROM piracy_audit ORDER BY seq LOOP
    n := n + 1;
    IF bad IS NULL AND (r.seq <> expect OR r.prev_hash IS DISTINCT FROM prev OR
       r.row_hash <> piracy_audit_hash(prev, r.seq, r.at, r.actor, r.action, r.target, r.detail)) THEN
      bad := r.seq;
    END IF;
    prev := r.row_hash; expect := r.seq + 1;
  END LOOP;
  RETURN QUERY SELECT n, bad, prev;
END $$;
ALTER TABLE piracy_audit ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON piracy_audit TO service_role;
GRANT USAGE, SELECT ON SEQUENCE piracy_audit_id_seq TO service_role;
GRANT EXECUTE ON FUNCTION piracy_audit_verify() TO service_role;

-- ---------------------------------------------------------------------------
-- Piracy network graph (2026-12-12). The scanner (piracy-scanner/scanner.py)
-- saves every Telegram channel it reads or sees linked, and every link between
-- them (forwarded from, t.me link or @mention, invite link), so channels that
-- never say "TAAI" still show up when known pirates point at them.
-- /team > Piracy > Network reads both (team-piracy-graph.js).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS piracy_nodes (
  key           TEXT PRIMARY KEY,          -- u:<username, lowercase> | tg:<channel id> | invite:<hash>
  tg_id         TEXT,                      -- Telegram channel id when known (same id as t.me/c/<id>)
  username      TEXT,
  title         TEXT,
  kind          TEXT,                      -- channel | group | invite
  subscribers   INTEGER,
  restricted    BOOLEAN NOT NULL DEFAULT FALSE,  -- Telegram blocked it (copyright etc.)
  score         INTEGER,                   -- the scanner's content score when it was last read
  reasons       JSONB NOT NULL DEFAULT '[]'::jsonb,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  read_at       TIMESTAMPTZ                -- last time its posts were read
);
CREATE INDEX IF NOT EXISTS piracy_nodes_tg_id ON piracy_nodes (tg_id);
ALTER TABLE piracy_nodes ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON piracy_nodes TO service_role;

CREATE TABLE IF NOT EXISTS piracy_edges (
  src           TEXT NOT NULL,             -- node key of the channel the post is in
  dst           TEXT NOT NULL,             -- node key it points to
  kind          TEXT NOT NULL,             -- forward | link | invite
  count         INTEGER NOT NULL DEFAULT 1,  -- posts with this link in the last read
  sample        TEXT,                      -- one post showing it
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (src, dst, kind)
);
CREATE INDEX IF NOT EXISTS piracy_edges_dst ON piracy_edges (dst);
ALTER TABLE piracy_edges ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON piracy_edges TO service_role;

-- Piracy file fingerprints (2026-12-12). Exact sizes of files known to be
-- TAAI's: learned by the scanner from files whose name is clearly TAAI's
-- (Learnyst "lyst…" names, TAAI or lesson titles). A file of the same size
-- anywhere (a renamed video in a multi-course hub) counts as TAAI content.
CREATE TABLE IF NOT EXISTS piracy_fingerprints (
  size_bytes  BIGINT PRIMARY KEY,
  name        TEXT,
  duration_s  INTEGER,
  sample      TEXT,                -- the post it was learned from
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE piracy_fingerprints ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON piracy_fingerprints TO service_role;

-- Piracy evidence captures (2026-12-12). The scanner saves the TAAI posts of
-- every channel with TAAI content as they are when first seen (never
-- overwritten), with a SHA-256 of each record; scripts/capture-piracy-
-- evidence.mjs screenshots the public ones into the Evidence folder.
CREATE TABLE IF NOT EXISTS piracy_captures (
  post_link        TEXT PRIMARY KEY,
  channel_key      TEXT,
  channel_link     TEXT,
  channel_title    TEXT,
  posted_at        TIMESTAMPTZ,
  captured_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  text             TEXT,
  file_name        TEXT,
  file_size        BIGINT,
  duration_s       INTEGER,
  views            INTEGER,
  forwards         INTEGER,
  sender_id        TEXT,
  sender_username  TEXT,
  fwd_from         TEXT,
  record_sha256    TEXT,
  screenshot_path  TEXT                -- evidence file path, or 'gone' / 'private'
);
CREATE INDEX IF NOT EXISTS piracy_captures_channel ON piracy_captures (channel_link);
ALTER TABLE piracy_captures ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON piracy_captures TO service_role;

-- Cloud links (Google Drive, Mega, TeraBox...) seen in pirate posts, to report
-- to those services too. /team > Piracy > Found > Cloud links.
CREATE TABLE IF NOT EXISTS piracy_cloud_links (
  url            TEXT PRIMARY KEY,
  host           TEXT,
  channel_link   TEXT,
  channel_title  TEXT,
  post_link      TEXT,
  snippet        TEXT,
  status         TEXT NOT NULL DEFAULT 'new',   -- new | reported | removed | ignored
  first_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at    TIMESTAMPTZ
);
ALTER TABLE piracy_cloud_links ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON piracy_cloud_links TO service_role;

-- /team > Piracy > Evidence (2026-12-13): every "Still up?" check of a reported
-- link, kept as history (a post still up days after the notice is evidence
-- in itself). Statuses as checkTgLink(): up | removed | moved | unchecked | error.
CREATE TABLE IF NOT EXISTS piracy_link_checks (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  link        TEXT NOT NULL,
  status      TEXT NOT NULL,
  note        TEXT,
  checked_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  checked_by  TEXT
);
CREATE INDEX IF NOT EXISTS piracy_link_checks_link ON piracy_link_checks (link, checked_at DESC);
ALTER TABLE piracy_link_checks ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON piracy_link_checks TO service_role;

-- Links waiting for a screenshot ("Capture now" in Evidence, and links a check
-- found still up). scripts/capture-piracy-evidence.mjs takes them on its next run.
CREATE TABLE IF NOT EXISTS piracy_capture_queue (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  link           TEXT NOT NULL,
  report_n       INTEGER,
  report_date    TEXT,
  reason         TEXT NOT NULL DEFAULT 'manual',   -- manual | missing | still_up
  requested_by   TEXT,
  requested_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  done_at        TIMESTAMPTZ,
  result         TEXT,                             -- captured | gone | private | failed
  evidence_path  TEXT
);
CREATE INDEX IF NOT EXISTS piracy_capture_queue_open ON piracy_capture_queue (done_at, requested_at);
ALTER TABLE piracy_capture_queue ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON piracy_capture_queue TO service_role;

-- Search terms the piracy scanner learns by itself (2026-12-13): distinctive
-- file names and hashtags of TAAI posts in CONFIRMED pirate chats, searched
-- inside suspicious chats on later runs. Retired automatically after 6 runs in
-- a row without a hit; /team > Piracy > Found can stop or restart any of them.
CREATE TABLE IF NOT EXISTS piracy_learned_terms (
  term              TEXT PRIMARY KEY,
  source            TEXT,                              -- the post it was learned from
  kind              TEXT,                              -- file | hashtag
  learned_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  hits              INTEGER NOT NULL DEFAULT 0,        -- posts it turned up inside chats, all runs
  runs_without_hit  INTEGER NOT NULL DEFAULT 0,
  last_hit_at       TIMESTAMPTZ,
  status            TEXT NOT NULL DEFAULT 'active'     -- active | retired | ignored
);
ALTER TABLE piracy_learned_terms ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON piracy_learned_terms TO service_role;

-- Pirate networks (cases made in /team), the action pool and saved notice
-- drafts (2026-12-13). /team > Piracy > Action pool.
-- A find can be parked: status 'pending' (piracy, act later) or 'hold'
-- (investigation going on: no notice can be drafted or logged for it).
ALTER TABLE piracy_candidates ADD COLUMN IF NOT EXISTS action_note TEXT;
ALTER TABLE piracy_candidates ADD COLUMN IF NOT EXISTS action_by   TEXT;
ALTER TABLE piracy_candidates ADD COLUMN IF NOT EXISTS action_at   TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS piracy_networks (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name         TEXT NOT NULL,
  notes        TEXT,
  state        TEXT NOT NULL DEFAULT 'pending',   -- pending (yet to act) | investigating (on hold) | acting | closed
  hold_reason  TEXT,
  created_by   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE piracy_networks ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON piracy_networks TO service_role;

CREATE TABLE IF NOT EXISTS piracy_network_members (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  network_id  BIGINT NOT NULL REFERENCES piracy_networks(id) ON DELETE CASCADE,
  key         TEXT NOT NULL,      -- https://t.me/... link, user:<Telegram id>, pay:<UPI id>, cloud:<url>, ...
  kind        TEXT,               -- channel | group | invite | person | bot | payment | cloud | other
  label       TEXT,
  link        TEXT,
  role        TEXT,               -- uploader, seller, admin, mirror ...
  note        TEXT,
  added_by    TEXT,
  added_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (network_id, key)
);
ALTER TABLE piracy_network_members ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON piracy_network_members TO service_role;

CREATE TABLE IF NOT EXISTS piracy_drafts (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind        TEXT NOT NULL,              -- takedown | legal
  title       TEXT,
  network_id  BIGINT REFERENCES piracy_networks(id) ON DELETE SET NULL,
  body        JSONB NOT NULL,
  status      TEXT NOT NULL DEFAULT 'draft',   -- draft | sent | discarded
  created_by  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by  TEXT,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at     TIMESTAMPTZ
);
ALTER TABLE piracy_drafts ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON piracy_drafts TO service_role;

-- Anti-piracy brand profile (2026-12-13): the protected brand's name, people,
-- course titles, own channels, LMS watermark, default search terms and notice
-- details, saved from /team > Piracy > Settings over the built-in defaults
-- (netlify/functions/lib/piracy-brand-default.json). Read by the scanner too.
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS piracy_brand JSONB;

-- Piracy radar (2026-12-13): scan reports, a watch list with due dates,
-- change history, payment details seen in pirate posts, dismissed network
-- suggestions. Written by the scanner, read in /team > Piracy > Review.
ALTER TABLE piracy_scan_runs ADD COLUMN IF NOT EXISTS report JSONB;

CREATE TABLE IF NOT EXISTS piracy_watch (
  key              TEXT PRIMARY KEY,     -- tg:<channel id>, else u:<username> or invite:<hash>
  link             TEXT,
  title            TEXT,
  username         TEXT,
  tg_id            TEXT,
  kind             TEXT,                 -- channel | group | invite
  priority         TEXT NOT NULL DEFAULT 'normal',   -- high (daily) | normal (3 days) | low (weekly)
  every_days       INTEGER NOT NULL DEFAULT 3,
  reason           TEXT,
  status           TEXT NOT NULL DEFAULT 'active',   -- active | gone | paused
  last_read_at     TIMESTAMPTZ,
  next_due_at      TIMESTAMPTZ,
  deep_read_at     TIMESTAMPTZ,
  last_post_id     BIGINT,
  last_title       TEXT,
  last_username    TEXT,
  last_subscribers INTEGER,
  last_about       TEXT,
  last_admins      JSONB,
  quiet_reads      INTEGER NOT NULL DEFAULT 0,
  last_new_posts   INTEGER,
  last_brand_posts INTEGER,
  added_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS piracy_watch_due ON piracy_watch (next_due_at);
ALTER TABLE piracy_watch ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON piracy_watch TO service_role;

CREATE TABLE IF NOT EXISTS piracy_changes (
  id     BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  key    TEXT NOT NULL,          -- piracy_watch.key
  link   TEXT,
  title  TEXT,
  field  TEXT NOT NULL,          -- title | username | subscribers | about | admins | bots | gone | invite
  old    TEXT,
  new    TEXT,
  at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS piracy_changes_key ON piracy_changes (key, at DESC);
CREATE INDEX IF NOT EXISTS piracy_changes_at ON piracy_changes (at DESC);
ALTER TABLE piracy_changes ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON piracy_changes TO service_role;

CREATE TABLE IF NOT EXISTS piracy_payments (
  value         TEXT PRIMARY KEY,      -- lowercased UPI id, 10-digit phone, email or payment link
  kind          TEXT NOT NULL,         -- upi | phone | email | paylink
  from_qr       BOOLEAN NOT NULL DEFAULT false,
  channels      JSONB NOT NULL DEFAULT '[]'::jsonb,   -- [{key, link, title}]
  sample_post   TEXT,
  context       TEXT,
  seen_count    INTEGER NOT NULL DEFAULT 0,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE piracy_payments ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON piracy_payments TO service_role;

CREATE TABLE IF NOT EXISTS piracy_suggestions_dismissed (
  sig  TEXT PRIMARY KEY,               -- sorted channel keys of the suggested group
  by_email TEXT,
  at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE piracy_suggestions_dismissed ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON piracy_suggestions_dismissed TO service_role;

-- Piracy "still up?" checks by Telegram ID (2026-12-15): the channel's permanent
-- Telegram id, saved on the first verified check, so a username handed over to a
-- different channel shows as reused instead of still up. Optional: checks work
-- without it (they then rely on the scanner's ids and titles).
ALTER TABLE piracy_reports ADD COLUMN IF NOT EXISTS channel_tg_id TEXT;

-- One piracy scan at a time (2026-12-15): scans can start on a computer or on
-- GitHub from /team > Piracy "Run a scan". The scanner takes this lock while it
-- runs ({by, token, at}); a lock older than 3 hours is treated as left over.
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS piracy_scan_lock JSONB;

-- Requests for our courses in pirate groups (2026-12-15): the scanner counts
-- students ASKING ("anyone has the course? pls dm") separately from pirates
-- supplying. No names, no message text: the group, the post id (so a rescan
-- doesn't count it twice), the day and which course was asked for.
CREATE TABLE IF NOT EXISTS piracy_requests (
  channel_key   TEXT NOT NULL,
  msg_id        BIGINT NOT NULL,
  day           DATE NOT NULL,
  course        TEXT,
  channel_title TEXT,
  PRIMARY KEY (channel_key, msg_id)
);
CREATE INDEX IF NOT EXISTS piracy_requests_day ON piracy_requests (day);
ALTER TABLE piracy_requests ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON piracy_requests TO service_role;

-- ── Piracy register (2026-12-15) ─────────────────────────────────────────
-- One register for every infringing link on any platform, ready for client
-- brands: each row gets a brand, a platform and a stable case ID
-- ("TAAI-TG-00042": brand, platform code, number), assigned once and never
-- reused. Every notice sent is its own record ("TAAI-N-00007") listing the
-- register rows it covered, so a lawyer can follow link -> notices -> outcome.
ALTER TABLE piracy_reports ADD COLUMN IF NOT EXISTS platform TEXT NOT NULL DEFAULT 'telegram';
ALTER TABLE piracy_reports ADD COLUMN IF NOT EXISTS brand TEXT NOT NULL DEFAULT 'taai';
ALTER TABLE piracy_reports ADD COLUMN IF NOT EXISTS ref TEXT UNIQUE;

CREATE TABLE IF NOT EXISTS piracy_ref_counters (
  prefix TEXT PRIMARY KEY,           -- e.g. TAAI-TG
  n      INTEGER NOT NULL DEFAULT 0
);
ALTER TABLE piracy_ref_counters ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON piracy_ref_counters TO service_role;

CREATE OR REPLACE FUNCTION piracy_platform_code(p TEXT) RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE lower(coalesce(p, ''))
    WHEN 'telegram' THEN 'TG' WHEN 'gdrive' THEN 'GD' WHEN 'mega' THEN 'MG' WHEN 'terabox' THEN 'TB'
    WHEN 'mediafire' THEN 'MF' WHEN 'dropbox' THEN 'DB' WHEN 'pixeldrain' THEN 'PD' WHEN 'youtube' THEN 'YT'
    WHEN 'web' THEN 'WB' ELSE 'OT' END
$$;

CREATE OR REPLACE FUNCTION piracy_next_ref(p_prefix TEXT, p_width INTEGER DEFAULT 5) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE v INTEGER;
BEGIN
  INSERT INTO piracy_ref_counters AS c (prefix, n) VALUES (p_prefix, 1)
  ON CONFLICT (prefix) DO UPDATE SET n = c.n + 1
  RETURNING c.n INTO v;
  RETURN p_prefix || '-' || lpad(v::text, p_width, '0');
END $$;

CREATE OR REPLACE FUNCTION piracy_reports_set_ref() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.ref IS NULL THEN
    NEW.ref := piracy_next_ref(upper(NEW.brand) || '-' || piracy_platform_code(NEW.platform));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS piracy_reports_ref ON piracy_reports;
CREATE TRIGGER piracy_reports_ref BEFORE INSERT ON piracy_reports FOR EACH ROW EXECUTE FUNCTION piracy_reports_set_ref();

-- Number the existing rows once, oldest first.
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT id, brand, platform FROM piracy_reports WHERE ref IS NULL ORDER BY created_at, first_reported_on, link LOOP
    UPDATE piracy_reports SET ref = piracy_next_ref(upper(r.brand) || '-' || piracy_platform_code(r.platform)) WHERE id = r.id;
  END LOOP;
END $$;

-- Notices sent: one row per notice, with the register rows it covered.
CREATE TABLE IF NOT EXISTS piracy_notices (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ref         TEXT UNIQUE,                 -- TAAI-N-00007, set by the trigger
  brand       TEXT NOT NULL DEFAULT 'taai',
  platform    TEXT NOT NULL DEFAULT 'telegram',
  sent_on     DATE NOT NULL,
  sent_to     TEXT,                        -- e.g. dmca@telegram.org, or a web form's name
  method      TEXT,                        -- email / web form / backfill
  subject     TEXT,
  report_ids  UUID[] NOT NULL DEFAULT '{}',
  links       TEXT[] NOT NULL DEFAULT '{}',
  draft_id    UUID,
  reply       TEXT,
  reply_on    DATE,
  source      TEXT NOT NULL DEFAULT 'team', -- team / gmail / backfill
  created_by  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS piracy_notices_reports ON piracy_notices USING GIN (report_ids);
CREATE INDEX IF NOT EXISTS piracy_notices_sent ON piracy_notices (sent_on DESC);
ALTER TABLE piracy_notices ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON piracy_notices TO service_role;

CREATE OR REPLACE FUNCTION piracy_notices_set_ref() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.ref IS NULL THEN
    -- Notice numbers start at 1001, not 1 (2026-12-16).
    INSERT INTO piracy_ref_counters (prefix, n) VALUES (upper(NEW.brand) || '-N', 1000) ON CONFLICT (prefix) DO NOTHING;
    NEW.ref := piracy_next_ref(upper(NEW.brand) || '-N');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS piracy_notices_ref ON piracy_notices;
CREATE TRIGGER piracy_notices_ref BEFORE INSERT ON piracy_notices FOR EACH ROW EXECUTE FUNCTION piracy_notices_set_ref();

-- Past notices, rebuilt from the log: links reported on the same day under
-- the same notice name. Marked source = 'backfill'. The log keeps only the
-- first and latest report of each link, and the notice name of the latest
-- one, so a link's first report (when it was reported again later) joins
-- the one notice named for that day, or a "(name not kept)" notice when the
-- day had several. Rebuilds (and restarts notice numbers) only while no
-- notice has been recorded from /team or Gmail yet.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM piracy_notices WHERE source <> 'backfill') THEN
    DELETE FROM piracy_notices WHERE source = 'backfill';
    UPDATE piracy_ref_counters SET n = 1000 WHERE prefix LIKE '%-N';
    INSERT INTO piracy_notices (brand, platform, sent_on, sent_to, method, subject, report_ids, links, source)
    WITH x AS (
      SELECT id, ref, link, brand, platform, coalesce(notice_label, 'Takedown notice') AS lab, first_reported_on AS d,
             last_reported_on = first_reported_on AS ok
      FROM piracy_reports
      UNION ALL
      SELECT id, ref, link, brand, platform, coalesce(notice_label, 'Takedown notice'), last_reported_on, true
      FROM piracy_reports WHERE last_reported_on <> first_reported_on
    ), k AS (
      SELECT brand, platform, d, min(lab) AS lab, count(DISTINCT lab) AS n FROM x WHERE ok GROUP BY brand, platform, d
    ), z AS (
      SELECT x.*, CASE WHEN x.ok THEN x.lab WHEN k.n = 1 THEN k.lab
                       ELSE to_char(x.d, 'FMDD Mon YYYY') || ' (name not kept)' END AS subj
      FROM x LEFT JOIN k USING (brand, platform, d)
    )
    SELECT brand, platform, d, CASE WHEN platform = 'telegram' THEN 'dmca@telegram.org' END, 'backfill',
           subj, array_agg(DISTINCT id), array_agg(DISTINCT link), 'backfill'
    FROM z
    GROUP BY brand, platform, d, subj
    ORDER BY d, subj;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';

-- Grievance follow-up on notices (2026-12-16). In India a takedown notice
-- goes to the platform's Grievance Officer: acknowledged within 24 hours,
-- removal within 72 hours (15 days at most), then the Grievance Appellate
-- Committee within 30 days if unresolved. outcome: removed / partly / refused.
ALTER TABLE piracy_notices ADD COLUMN IF NOT EXISTS ack_on DATE;
ALTER TABLE piracy_notices ADD COLUMN IF NOT EXISTS ack_ref TEXT;
ALTER TABLE piracy_notices ADD COLUMN IF NOT EXISTS done_on DATE;
ALTER TABLE piracy_notices ADD COLUMN IF NOT EXISTS outcome TEXT;
ALTER TABLE piracy_notices ADD COLUMN IF NOT EXISTS escalated_on DATE;
NOTIFY pgrst, 'reload schema';

-- 2026-12-16: notice IDs carry when they were sent plus a random part,
-- e.g. TAAI-N-20261216-1432-K7Q2 (IST date and time, then 4 characters
-- without 0/O/1/I). They sort by time and don't reveal how many notices
-- exist. The time is left out when it isn't known (old notices rebuilt from
-- the log, or a notice marked sent on an earlier day): TAAI-N-20261108-K7Q2.
-- Run once in the SQL editor; safe to run again (only numbered IDs like
-- TAAI-N-00007 or TAAI-N-01007 are rewritten). Case IDs (TAAI-TG-...) stay.
CREATE OR REPLACE FUNCTION piracy_notice_ref(p_brand TEXT, p_day DATE, p_at TIMESTAMPTZ) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE a TEXT := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; r TEXT; i INT; v TEXT;
BEGIN
  LOOP
    r := '';
    FOR i IN 1..4 LOOP r := r || substr(a, 1 + floor(random() * 32)::int, 1); END LOOP;
    v := upper(coalesce(p_brand, 'taai')) || '-N-'
      || to_char(coalesce(p_day, (coalesce(p_at, now()) AT TIME ZONE 'Asia/Kolkata')::date), 'YYYYMMDD')
      || CASE WHEN p_at IS NULL THEN '' ELSE '-' || to_char(p_at AT TIME ZONE 'Asia/Kolkata', 'HH24MI') END
      || '-' || r;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM piracy_notices WHERE ref = v);
  END LOOP;
  RETURN v;
END $$;
CREATE OR REPLACE FUNCTION piracy_notices_set_ref() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.ref IS NULL THEN
    NEW.ref := piracy_notice_ref(NEW.brand, NEW.sent_on,
      CASE WHEN NEW.sent_on IS NULL OR NEW.sent_on = (now() AT TIME ZONE 'Asia/Kolkata')::date THEN now() END);
  END IF;
  RETURN NEW;
END $$;
UPDATE piracy_notices
   SET ref = piracy_notice_ref(brand, sent_on,
     CASE WHEN source <> 'backfill' AND sent_on = (created_at AT TIME ZONE 'Asia/Kolkata')::date THEN created_at END)
 WHERE ref ~ '-N-\d+$';

-- Piracy health (2026-12-17): what the unattended jobs last did, for the
-- warnings on /team > Piracy > Overview. scan = the scanner's last run
-- ({ok, at, by, why}), recheck = the daily re-check of reported links
-- (netlify/functions/piracy-recheck.js). Safe to run again.
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS piracy_health JSONB;
NOTIFY pgrst, 'reload schema';

-- /team > Piracy > Report > Elsewhere on the web (2026-12-17): pages found by
-- "Search the web" (Claude web search: pirate websites, social media posts,
-- look-alike accounts). kind: sells | shares | impersonates | check.
-- status: new | reported | not (not piracy) | ours. delisted_at: when the
-- link was sent to Google to drop from search results (Telegram links sent
-- for de-listing get a row too, kind 'delist').
CREATE TABLE IF NOT EXISTS piracy_web_finds (
  url            TEXT PRIMARY KEY,
  host           TEXT,
  platform       TEXT,
  title          TEXT,
  kind           TEXT,
  about          TEXT,
  evidence       TEXT,
  search_group   TEXT,
  status         TEXT NOT NULL DEFAULT 'new',
  seen_count     INT NOT NULL DEFAULT 1,
  first_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at    TIMESTAMPTZ,
  delisted_at    TIMESTAMPTZ
);
ALTER TABLE piracy_web_finds ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON piracy_web_finds TO service_role;

-- Channels that delete their own posts (2026-12-17): Telegram's auto-delete
-- timer in seconds (0 = off, null = not read yet). Read by the scanner each
-- run; timers up to a week are read twice a day by the scheduled GitHub run
-- (PIRACY_MODE=purging), and notices for them ask for the whole channel.
ALTER TABLE piracy_nodes ADD COLUMN IF NOT EXISTS auto_delete_s INTEGER;
ALTER TABLE piracy_watch ADD COLUMN IF NOT EXISTS auto_delete_s INTEGER;
CREATE INDEX IF NOT EXISTS piracy_watch_purging ON piracy_watch (auto_delete_s) WHERE auto_delete_s > 0;

-- Other courses in pirate channels (2026-12-17): other coaching brands whose
-- courses show up in channels that pirate ours. Kept for reference;
-- nothing is reported for them. One row per
-- brand per channel; seen_by = the brand whose scanner saw it.
CREATE TABLE IF NOT EXISTS piracy_other_courses (
  brand_key      TEXT NOT NULL,         -- brand name, lowercase letters and digits only
  brand_label    TEXT,
  channel_key    TEXT NOT NULL,         -- scanner node key (u:<username> | tg:<id>)
  channel_link   TEXT,
  channel_title  TEXT,
  subscribers    INTEGER,
  posts          INTEGER NOT NULL DEFAULT 0,
  samples        JSONB NOT NULL DEFAULT '[]'::jsonb,   -- up to 8 file names / first lines
  first_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_post_at   TIMESTAMPTZ,
  seen_by        TEXT,
  PRIMARY KEY (brand_key, channel_key)
);
ALTER TABLE piracy_other_courses ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON piracy_other_courses TO service_role;
