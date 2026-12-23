(function () {
  'use strict';

  // Confirmed official GATE DA 2027 exam date.
  var EXAM_DATE = '2027-02-06';

  // Day 1 of the 180-day program — same Aug 1 start as the schedule
  // itself (DEMO_TODAY_FLOOR/SCHEDULE_START_MONTH below), for the "X/180
  // days" badge on the main checklist page.
  var PROGRAM_START_DATE = '2026-08-01';
  var PROGRAM_LENGTH_DAYS = 180;

  // Per-batch "Day X of N" program. The original batch counts up from
  // its Aug 1 start. The newer "120 Days - 70 Marks" batch is tied to the
  // "days till GATE" countdown instead (direct request: "it goes up from
  // when there are exactly 120 days, remember we are following a counter
  // already"): it sits at Day 0 until GATE is exactly 120 days away,
  // then counts up, reaching Day 120 on exam day. It reads the SAME
  // daysTillExam() the countdown chip uses, so the two can never disagree.
  // Since 2026-12-04 the batches are a setting edited in /team > Students >
  // Batches (netlify/functions/lib/batches.js), sent with tracker-data and
  // remembered in localStorage, so a new batch goes live without a deploy.
  // BUILTIN_BATCHES must stay equal to the one in lib/batches.js.
  // overallBar/targetMarks: the plan progress card (Day N of 180, %, marks)
  // and the "+N credit earned" note on ticks. Batch C covers the technical
  // syllabus, 85 marks (General Aptitude's 15 isn't scheduled). 2026-10-03.
  var BUILTIN_BATCHES = {
    guestDefault: 'D',
    batches: [
      { id: 'C', label: 'Batch C', title: '180 Days Batch C', days: 180, count: 'start', start: '2026-08-01', examDate: null, scheduleStart: '2026-08', targetMarks: 85, marksNote: '+15 marks aptitude', live: true },
      { id: 'D', label: '120 Days - 70 Marks', title: '120 Days - 70 Marks', days: 120, count: 'exam', start: null, examDate: '2027-02-06', scheduleStart: '2026-10', targetMarks: 70, marksNote: '', live: true },
    ],
  };
  var BATCH_CONFIG_KEY = 'taai_batch_config_v1';
  var batchConfig = BUILTIN_BATCHES;
  try {
    var savedCfg = JSON.parse(localStorage.getItem(BATCH_CONFIG_KEY) || 'null');
    if (savedCfg && savedCfg.batches && savedCfg.batches.length) batchConfig = savedCfg;
  } catch (e) { /* built-in list */ }
  var BATCH_PROGRAMS = {}, BATCH_SCHEDULE_START = {}, BATCH_OPTIONS = [], BATCH_TITLES = {};
  function applyBatchConfig(cfg) {
    batchConfig = cfg;
    BATCH_PROGRAMS = {}; BATCH_SCHEDULE_START = {}; BATCH_OPTIONS = []; BATCH_TITLES = {};
    cfg.batches.forEach(function (b) {
      BATCH_PROGRAMS[b.id] = b.count === 'exam'
        ? { length: b.days, countsToExam: true, examDate: b.examDate || EXAM_DATE, overallBar: !!b.targetMarks, targetMarks: b.targetMarks || 0, marksNote: b.marksNote || '' }
        : { start: b.start, length: b.days, overallBar: !!b.targetMarks, targetMarks: b.targetMarks || 0, marksNote: b.marksNote || '' };
      BATCH_SCHEDULE_START[b.id] = b.scheduleStart;
      BATCH_TITLES[b.id] = b.title || b.label;
      BATCH_OPTIONS.push({ value: b.id, label: b.label, live: b.live !== false });
    });
  }
  applyBatchConfig(batchConfig);
  var batchConfigChanged = false;
  // A newer batch list from the server; true if it changed anything.
  function takeBatchConfig(cfg) {
    if (!cfg || !cfg.batches || !cfg.batches.length) return false;
    var next = JSON.stringify(cfg);
    if (next === JSON.stringify(batchConfig)) return false;
    batchConfigChanged = true;
    try { localStorage.setItem(BATCH_CONFIG_KEY, next); } catch (e) {}
    applyBatchConfig(cfg);
    return true;
  }
  function batchKnown(id) { return BATCH_OPTIONS.some(function (b) { return b.value === id; }); }

  function daysTillExam(examDate) {
    return Math.max(0, Math.ceil((new Date(examDate || EXAM_DATE) - new Date(realTodayIso())) / 864e5));
  }

  // Launch floor — the schedule starts Aug 1, so "today" (and the default
  // opening month) is clamped up to Aug 1 for anyone visiting before then,
  // instead of showing a real "today" with nothing scheduled yet. Self-
  // expiring: once the real date reaches Aug 1, max() has no effect and
  // this stops doing anything — remove this block after 2026-08-01 rather
  // than leaving a permanently-clamped date behind. Declared this early
  // (not next to todayIso() below) because state's initializer calls
  // currentMonthStr() -> todayIso() immediately, before that point in the
  // file would otherwise have run.
  var DEMO_TODAY_FLOOR = '2026-08-01';

  // Earliest month with any schedule content — unlike DEMO_TODAY_FLOOR
  // above, this doesn't self-expire with the real date; July has no data
  // and never will, so month-nav's "previous" arrow stays disabled on
  // this month regardless of what today's date is. Deliberately left as
  // one global value even after second-batch support (see BATCH_OPTIONS
  // below) — the real start date for a later batch isn't known yet, and
  // worst case a student just sees an empty calendar navigating before
  // their own batch's schedule begins, not a data-integrity problem.
  var SCHEDULE_START_MONTH = '2026-08';
  // First month each batch's schedule covers. Nothing before it exists for
  // that batch, so the calendar never opens on or navigates to an earlier
  // month (direct report 2026-10-01: "120 Days - 70 Marks" opened on an
  // empty September because the remembered month is shared across batches).
  function batchStartMonth(batch) { return BATCH_SCHEDULE_START[batch] || SCHEDULE_START_MONTH; }

  // The batches a guest can preview before registering (see
  // state.previewBatch) — hand-duplicated in register.js's own
  // VALID_BATCHES, same small-constant-across-the-client/server-boundary
  // tradeoff already accepted elsewhere in this codebase (e.g.
  // POMO_WORK_MAX_MINUTES). 'C' is the original, only batch this project
  // assumed until now; 'D' is the new one, given its own real name
  // ("120 Days - 70 Marks") on direct request — 'C' keeps its plain
  // "Batch C" label unchanged. The underlying value ('C'/'D') is what's
  // actually stored/validated everywhere else; only this display label
  // changed.

  // Shown in place of the schedule when the batch being viewed has no
  // schedule loaded at all yet (tracker-data's latestMonth is null for
  // it, e.g. "120 Days - 70 Marks" before its schedule arrives), rather
  // than the month-specific "Nothing scheduled for <month> yet", which
  // reads like a gap in an existing schedule. Disappears on its own the
  // moment that batch's schedule is loaded via load-schedule.mjs.
  function scheduleComingSoonHtml() {
    var batch = effectiveScoutBatch();
    var label = batchLabel(batch);
    return '<div class="schedule-coming-soon"><div class="schedule-coming-soon-title">We are cooking...</div>' +
      '<p>The schedule for <strong>' + escapeHtml(label) + '</strong> will show up here once it\'s ready.</p></div>';
  }

  // Replaces the old hardcoded "TAAI BATCH C - MISSION IIT" <h1> — now
  // genuinely per-batch, on request ("make the current name - 180 DAYS
  // Batch C"). Used both on the registration screen (reading
  // state.previewBatch, since there's no student yet) and the main
  // checklist (reading state.student.batch).
  // Only the original batch keeps the "180 Days Batch C" wording — any
  // other batch shows its own display label instead (direct request:
  // "don't use the word batch d"), since its letter is an internal id,
  // never a name students should see.
  function programTitle(batch) {
    batch = batch || 'C';
    return BATCH_TITLES[batch] || batchLabel(batch);
  }

  // The student-facing name for a batch value — BATCH_OPTIONS' label, never
  // the raw internal letter.
  function batchLabel(batch) {
    var opt = BATCH_OPTIONS.filter(function (b) { return b.value === batch; })[0];
    return opt ? opt.label : 'Batch C';
  }

  // The batch whose schedule a REGISTERED student is currently looking
  // at — defaults to their own real batch (state.student.batch) whenever
  // they haven't picked anything else via the dropdown. Kept as its own
  // state field (state.scoutBatch, null until they actually pick a
  // different option) rather than eagerly synced to state.student.batch
  // on every login/migration, so there's exactly one place that resolves
  // the default instead of needing to remember to reset it everywhere
  // state.student changes.
  //
  // Picking a batch here — "scouting" — is deliberately non-destructive:
  // it only changes which calendar is fetched/displayed (see loadMonth's
  // previewBatch param and tracker-data.js's own isScouting handling),
  // never state.student.batch itself, never task_progress, never streak.
  // The only thing that can actually change a student's real batch is
  // the separate "switch for real" action in renderBatchScoutBanner,
  // which is what sets state.pendingBatchMigration and shows the
  // destructive-confirm warning below.
  function effectiveScoutBatch() {
    if (!state.student) return state.previewBatch;
    return state.scoutBatch || state.student.batch;
  }

  // Small icon-badge glyph for the batch picker (a stacked-layers shape,
  // reading as "cohort/group") — shares its exact gradient-tint badge
  // recipe with .exam-countdown-icon (this page's own established "small
  // chip that must be noticed" pattern), reused rather than invented, per
  // the bolder-pass guidance to amplify what the system already owns.
  var BATCH_SCOUT_ICON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  var BATCH_PICKER_ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>';

  // Shared by guests (previewing, via state.previewBatch) and registered
  // students (scouting, via effectiveScoutBatch()) — same control either
  // way, a plain <select>. For a registered student this is always a
  // free look, never itself destructive — see effectiveScoutBatch's own
  // comment for why the actual switch is a separate action entirely.
  // Styled as a compact bordered tag (icon + value) sitting inline right
  // next to the h1 (see renderRoadmap) — it used to be small, var(--ink-
  // soft) muted text that was easy to miss beside the bold page title,
  // even though picking the wrong batch here has real consequences (see
  // effectiveScoutBatch/renderBatchScoutBanner); a bigger, bolder, fully
  // centered chip on its own line was tried next ("make the batch
  // selector easily visible to the eye"), but landed poorly ("the
  // position feels off" / "it just doesn't feel right") — it read as an
  // orphaned floating box with nothing connecting it to its neighbors,
  // regardless of exactly how it was sized or centered. This compact
  // inline version keeps the visibility fix (a real bordered/colored
  // control, not plain muted text) while anchoring it to the title
  // instead of floating alone. The "Previewing"/"Viewing" caption is
  // still here for a screen reader (a real <label>, not decorative) but
  // visually hidden — redundant once the tag sits directly beside the
  // page's own title, which already establishes what it's labeling.
  function renderBatchPicker() {
    var isGuest = !state.student;
    var selectedValue = effectiveScoutBatch();
    // Live batches, plus the one on screen if it's hidden (team preview
    // through ?batch=, or a student still on a hidden batch).
    var options = BATCH_OPTIONS.filter(function (b) { return b.live || b.value === selectedValue; }).map(function (b) {
      return '<option value="' + escapeAttr(b.value) + '"' + (b.value === selectedValue ? ' selected' : '') + '>' + escapeHtml(b.label) + '</option>';
    }).join('');
    // Shows "Switch batch" rather than the selected name (2026-10-03: the
    // name already sits right beside it in the h1, so it read twice). The
    // real <select> is stretched invisibly over the chip, so tapping
    // anywhere on it opens the native list.
    return '<div class="batch-picker">' +
      '<span class="batch-picker-icon">' + BATCH_PICKER_ICON + '</span>' +
      '<span class="batch-picker-text" aria-hidden="true">Switch batch</span>' +
      '<svg class="batch-picker-chev" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>' +
      '<label for="batch-picker-select" class="sr-only">' + (isGuest ? 'Previewing' : 'Viewing') + ' batch</label>' +
      '<select id="batch-picker-select">' + options + '</select>' +
      '</div>';
  }

  // Shown only for a REGISTERED student currently scouting a batch other
  // than their own real one (effectiveScoutBatch() !== state.student.batch)
  // — a plain, reassuring heads-up plus the one button that actually
  // starts the destructive switch flow (renderBatchMigrationWarning,
  // triggered by its own click handler in bindCalendarEvents, never by
  // the dropdown's change event itself). Scouting alone never reaches
  // the server's idea of which batch this student is really on.
  function renderBatchScoutBanner() {
    if (!state.student) return '';
    // The confirmation card replaces the banner while it's open (it repeats
    // the same choice); Cancel clears pendingBatchMigration and it returns.
    if (state.pendingBatchMigration) return '';
    var scoutBatch = effectiveScoutBatch();
    if (scoutBatch === state.student.batch) return '';
    var scoutLabel = (BATCH_OPTIONS.filter(function (b) { return b.value === scoutBatch; })[0] || {}).label || scoutBatch;
    // "…looking around X's schedule" reads fine for a plain name like
    // "Batch D" but turns awkward once a label is a title-like phrase
    // (e.g. "120 Days - 70 Marks") — phrased as "the schedule for X"
    // instead, which reads naturally regardless of the label's shape.
    // Laid out as icon / title+reassurance / actions. "Back to my batch"
    // is the obvious primary exit; the real switch (destructive, see
    // renderBatchMigrationWarning) is deliberately the quieter outline
    // button so it never reads as the thing you're expected to click.
    return '<div class="batch-scout-banner">' +
      '<span class="batch-scout-icon">' + BATCH_SCOUT_ICON + '</span>' +
      '<div class="batch-scout-text">' +
        '<div class="batch-scout-title">Previewing <strong>' + escapeHtml(scoutLabel) + '</strong></div>' +
        '<div class="batch-scout-sub">Just looking. Your progress and streak stay on <strong>' + escapeHtml(batchLabel(state.student.batch)) + '</strong>.</div>' +
      '</div>' +
      '<div class="batch-scout-actions">' +
        '<button id="batch-scout-back" class="batch-scout-back" type="button">Back to my batch</button>' +
        '<button id="batch-scout-stick" class="batch-scout-stick" type="button">Switch permanently</button>' +
      '</div>' +
      '</div>';
  }

  // "The 2 AM Club" LinkedIn campaign (2026-11-13). A banner at the top of
  // the checklist for signed-in students only, until the deadline (IST),
  // dismissible per browser. "How to join" opens the full details.
  // December round (2026-12-04): runs to Dec 31, November entries carried
  // forward, prizes 1st ₹3,000 / 2nd ₹2,000 / 3rd ₹1,000. New dismiss key so
  // students who closed November's banner see December's once.
  // Off until the user says to launch the December round (2026-12-04:
  // "don't make anything live on the site till I tell you"). While off, no
  // banner shows (November's ended on Nov 30).
  // Switched in /team > Website > Settings (site_settings.club_banner_on,
  // sent by tracker-data as clubBannerOn) since 2026-12-05, so it can go on
  // or off without a deploy. Off until the first answer says otherwise.
  var CLUB_ROUND_ON = false;
  var CLUB_DEADLINE = '2026-12-31';
  var CLUB_DEADLINE_SHORT = 'Dec 31';
  var CLUB_DEADLINE_LONG = '31st December 2026';
  var CLUB_PRIZES = ['₹3,000', '₹2,000', '₹1,000'];
  var CLUB_DISMISS_KEY = 'taai_2am_club_dismissed_v2';
  var CLUB_LINKEDIN_URL = 'https://www.linkedin.com/company/taai-gate-da-placements/';
  var CLUB_MOON_ICON = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" fill="currentColor"/><circle cx="17" cy="5" r="1" fill="currentColor"/><circle cx="20.5" cy="8.5" r=".8" fill="currentColor"/></svg>';
  function clubBannerVisible() {
    if (!CLUB_ROUND_ON || !state.student) return false;
    if (realTodayIso() > CLUB_DEADLINE) return false;
    try { if (localStorage.getItem(CLUB_DISMISS_KEY) === '1') return false; } catch (e) {}
    return true;
  }
  function clubDaysLeft() {
    var a = new Date(realTodayIso() + 'T00:00:00Z'), b = new Date(CLUB_DEADLINE + 'T00:00:00Z');
    return Math.round((b - a) / 86400000);
  }
  // Night-sky card: twinkling stars, a desk clock stuck at 2:00 AM, the
  // prizes up front. `compact` = the one-row version shown in Focus Mode.
  function renderClubBanner(variant) {
    var compact = variant === true || variant === 'compact';
    if (!clubBannerVisible()) return '';
    var d = clubDaysLeft();
    var when = d <= 0 ? 'Last day to enter' : d === 1 ? 'Ends tomorrow' : 'Ends ' + CLUB_DEADLINE_SHORT + ' · ' + d + ' days left';
    var stars = '';
    [[6,18],[14,62],[22,30],[31,80],[44,12],[52,55],[63,25],[71,70],[80,40],[88,15],[93,60],[38,42],[58,85],[76,8]].forEach(function (xy, i) {
      stars += '<i style="left:' + xy[0] + '%;top:' + xy[1] + '%;animation-delay:' + (i * 0.37 % 3).toFixed(2) + 's"></i>';
    });
    var cls = compact ? ' club-banner--compact' : variant === 'side' ? ' club-banner--side' : ' club-banner--main';
    return '<div class="club-banner' + cls + ' fade-in">' +
      '<div class="club-sky" aria-hidden="true">' + stars + '</div>' +
      '<span class="club-crescent-tile" aria-hidden="true"><span class="club-crescent"></span></span>' +
      '<div class="club-text">' +
        '<div class="club-name">The 2 AM Club</div>' +
        '<div class="club-head">We want to celebrate your&nbsp;2&nbsp;AMs</div>' +
        '<div class="club-sub">Share a real photo of where you study and your TAAI story on LinkedIn. Your story might be the one that tells another aspirant they’re not alone. Posted in November? You’re already in.</div>' +
        '<div class="club-note">The top 3 stories also get a prize: <span class="club-pills"><span class="club-pill club-pill--1">🥇 ' + CLUB_PRIZES[0] + '</span><span class="club-pill">🥈 ' + CLUB_PRIZES[1] + '</span><span class="club-pill">🥉 ' + CLUB_PRIZES[2] + '</span></span></div>' +
      '</div>' +
      '<div class="club-actions">' +
        '<button type="button" class="club-join">Share your story <span aria-hidden="true">→</span></button>' +
        '<span class="club-when">' + when + '</span>' +
      '</div>' +
      '<button type="button" class="club-close" aria-label="Hide this">&times;</button>' +
    '</div>';
  }
  var clubModalEl = null;
  function clubKeydown(e) { if (e.key === 'Escape') closeClubModal(); }
  function closeClubModal() {
    if (!clubModalEl) return;
    clubModalEl.remove(); clubModalEl = null;
    document.removeEventListener('keydown', clubKeydown);
  }
  function openClubModal() {
    closeClubModal();
    var el = document.createElement('div');
    el.className = 'about-modal-backdrop';
    el.innerHTML =
      '<div class="about-modal club-modal" role="dialog" aria-modal="true" aria-labelledby="club-modal-title">' +
        '<div class="club-modal-head"><span class="club-icon">' + CLUB_MOON_ICON + '</span>' +
          '<div><div class="club-modal-title" id="club-modal-title">Welcome to The 2 AM Club</div>' +
          '<div class="club-modal-deadline">Deadline: ' + CLUB_DEADLINE_LONG + '</div></div></div>' +
        '<p class="club-modal-p">Stacks of notes, formula-filled whiteboards, cold coffee, and one more problem before bed: that’s what GATE DA prep really looks like. Whether your “2 AM” is late at night, early morning, or a quiet hour between everything else, we’d love to celebrate it.</p>' +
        '<p class="club-modal-p">No fancy setup needed. A bed corner, a kitchen table, a library seat all count. If you study there, it belongs here.</p>' +
        '<div class="club-prizes"><div><span>🥇</span><b>' + CLUB_PRIZES[0] + '</b></div><div><span>🥈</span><b>' + CLUB_PRIZES[1] + '</b></div><div><span>🥉</span><b>' + CLUB_PRIZES[2] + '</b></div></div>' +
        '<p class="club-modal-note">Posted in November? Your entry is carried forward into December, no need to post again.</p>' +
        '<div class="club-modal-label">How to join</div>' +
        '<ol class="club-steps">' +
          '<li><b>Snap one real photo of your study space.</b> No tidying needed. AI-generated or AI-edited photos are not allowed.</li>' +
          '<li><b>Tell your story in a LinkedIn post.</b> Not sure where to start? Pick any of these:' +
            '<ul><li>When did your GATE DA journey begin, and what made you start?</li>' +
            '<li>Which concept finally clicked for you at TAAI?</li>' +
            '<li>A class, mentor or moment at TAAI that kept you going</li>' +
            '<li>How you’ve grown, from exam prep to real AI/ML skills</li></ul></li>' +
          '<li><b>Tag <a href="' + CLUB_LINKEDIN_URL + '" target="_blank" rel="noopener">TAAI</a> and use #The2AMClub.</b></li>' +
        '</ol>' +
        '<p class="club-modal-note">LinkedIn entries only, one post per person.</p>' +
        '<div class="about-modal-actions"><span class="about-modal-spacer"></span>' +
          '<button type="button" class="about-modal-cancel" id="club-modal-close">Close</button>' +
          '<a class="pomo-btn pomo-btn-primary club-modal-cta" href="https://www.linkedin.com/feed/" target="_blank" rel="noopener">Open LinkedIn</a>' +
        '</div>' +
      '</div>';
    document.body.appendChild(el);
    clubModalEl = el;
    document.addEventListener('keydown', clubKeydown);
    el.addEventListener('mousedown', function (e) { if (e.target === el) closeClubModal(); });
    document.getElementById('club-modal-close').addEventListener('click', closeClubModal);
  }

  // Shown in place of nothing (a plain inline block, right under the
  // header) once a REGISTERED student has clicked "switch for real" in
  // renderBatchScoutBanner — see state.pendingBatchMigration. Nothing
  // happens server-side until Confirm is actually clicked; this can
  // still be backed out of via Cancel with zero consequence.
  var WARN_ICON = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 3.5 2.8 19.5h18.4L12 3.5Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M12 10v4.2" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/><circle cx="12" cy="17" r="1.1" fill="currentColor"/></svg>';
  // The irreversible-switch confirmation. Laid out as: warning icon +
  // question, then what goes vs what stays (with the student's own real
  // numbers on the "goes" side so the cost is concrete), then Cancel /
  // Switch permanently.
  function renderBatchMigrationWarning() {
    if (!state.pendingBatchMigration) return '';
    var targetLabel = (BATCH_OPTIONS.filter(function (b) { return b.value === state.pendingBatchMigration; })[0] || {}).label || state.pendingBatchMigration;
    var fromLabel = batchLabel(state.student && state.student.batch);
    var ticked = (state.subjectProgress || []).reduce(function (n, s) { return n + (s.done || 0); }, 0);
    var streak = state.streak || 0;
    var lose = [
      ticked ? '<b>' + ticked + '</b> ticked ' + (ticked === 1 ? 'task' : 'tasks') + ' on ' + escapeHtml(fromLabel) : 'Your checklist on ' + escapeHtml(fromLabel),
      streak ? 'Your <b>' + streak + '-day</b> streak' : 'Your streak (back to 0)'
    ];
    var keep = ['Focus hours and leaderboard rank', 'Your name and About'];
    var li = function (items) { return items.map(function (t) { return '<li>' + t + '</li>'; }).join(''); };
    return '<div class="batch-migration-warning" role="alertdialog" aria-labelledby="batch-migration-title">' +
      '<div class="batch-migration-head"><span class="batch-migration-icon">' + WARN_ICON + '</span>' +
        '<div><div class="batch-migration-title" id="batch-migration-title">Switch to ' + escapeHtml(targetLabel) + ' for good?</div>' +
        '<div class="batch-migration-sub">This can\u2019t be undone.</div></div></div>' +
      '<div class="batch-migration-cols">' +
        '<div class="batch-migration-col batch-migration-col--lose"><div class="batch-migration-col-title">You\u2019ll lose</div><ul>' + li(lose) + '</ul></div>' +
        '<div class="batch-migration-col batch-migration-col--keep"><div class="batch-migration-col-title">You\u2019ll keep</div><ul>' + li(keep) + '</ul></div>' +
      '</div>' +
      (state.batchMigrationError ? '<p class="batch-migration-error">' + escapeHtml(state.batchMigrationError) + '</p>' : '') +
      '<div class="batch-migration-actions">' +
      '<button id="batch-migration-cancel" class="batch-migration-cancel" type="button">Cancel</button>' +
      '<button id="batch-migration-confirm" class="batch-migration-confirm" type="button">Switch permanently</button>' +
      '</div></div>';
  }

  var COOKIE_NAME = 'taai_user';
  var COOKIE_DAYS = 365;

  // Sign in with Google (2026-12-04, see netlify/functions/lib/auth.js).
  // GOOGLE_CLIENT_ID must equal CODE_CLIENT_ID there; empty = the old
  // email-only sign-in. The server keeps the real session in an httpOnly
  // cookie; taai_auth (readable) only tells this page which account it is.
  var GOOGLE_CLIENT_ID = '518473426406-mejm6hufttj65hh91f95ccaemfpo2u1o.apps.googleusercontent.com';
  var AUTH_LINK_UNTIL = '2027-01-15'; // keep equal to LINK_UNTIL in lib/auth.js
  var IS_LOCALHOST = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  // Local testing without a real Google account: localStorage taai_auth_test=1.
  // ?authtest=1 / ?authtest=0 on localhost switches it on / off.
  var AUTH_TEST = IS_LOCALHOST && (function () {
    try {
      var m = location.search.match(/[?&]authtest=([01])/);
      if (m) localStorage.setItem('taai_auth_test', m[1]);
      return localStorage.getItem('taai_auth_test') === '1';
    } catch (e) { return false; }
  })();
  function authOn() { return !!GOOGLE_CLIENT_ID || AUTH_TEST; }
  function authHint() { var m = document.cookie.match(/(?:^|; )taai_auth=([^;]*)/); return m ? decodeURIComponent(m[1]) : ''; }
  function clearAuthHint() { document.cookie = 'taai_auth=; Max-Age=0; path=/; SameSite=Lax'; }
  function authLinkWindowOpen() { return realTodayIso() <= AUTH_LINK_UNTIL; }
  function notYouLabel() { return authOn() ? 'Sign out' : 'Not you?'; }
  // Accounts made in the last 14 days: those are the students who may have
  // signed in with a different email than they used before.
  function accountLooksNew() {
    var c = state.accountCreated;
    if (!c) return false;
    var t = Date.parse(/Z$|[+-]\d\d:?\d\d$/.test(c) ? c : c + 'Z');
    return isFinite(t) && Date.now() - t < 14 * 864e5;
  }

  // state.month used to always initialize to currentMonthStr() (today's
  // real calendar month) on every single page load — a student who
  // deliberately navigated back to catch up on an earlier month (e.g.
  // starting from August 1st content on a day that's really September)
  // got dumped back to the current month on every reload/revisit, with no
  // way to just pick up where they left off. Persisting the last-viewed
  // month sidesteps that; SCHEDULE_START_MONTH itself isn't declared yet
  // at this point in the file, so the floor check happens where it's used
  // (init()) rather than inside loadStoredMonth().
  var MONTH_STORAGE_KEY = 'taai_last_month';
  function loadStoredMonth() {
    try {
      var raw = localStorage.getItem(MONTH_STORAGE_KEY);
      return /^\d{4}-\d{2}$/.test(raw) ? raw : null;
    } catch (e) { return null; }
  }
  function saveStoredMonth(monthStr) {
    try { localStorage.setItem(MONTH_STORAGE_KEY, monthStr); } catch (e) { /* localStorage unavailable — just won't persist across reloads */ }
  }

  // Must match CLIENT_VERSION in netlify/functions/lib/supabase.js exactly
  // — bump both together whenever a client/server contract change ships
  // (see checkClientVersion below for why this exists).
  var CLIENT_VERSION = '2026-12-23-1';
  var VERSION_CHECK_MS = 120000;

  // A tab left open across a deploy that changes the request shape a
  // server endpoint expects (like today's Pomodoro completion payload)
  // keeps running its stale in-memory JS indefinitely — nothing about a
  // normal page makes it re-fetch its own script just because the server's
  // copy changed, so it would otherwise silently keep failing every
  // completion until the student happens to manually refresh. Polling a
  // trivial version endpoint and reloading on a mismatch closes that gap
  // automatically instead of relying on someone noticing. Safe to do
  // silently: a real reload already correctly restores Focus Mode and the
  // running timer (see wasHardReload/restorePomoActiveState), so nothing
  // about the student's session is actually lost. The only guard is
  // skipping a reload while the settings panel is open, so an in-progress
  // (unsaved) duration edit isn't yanked away — it'll catch the mismatch
  // on the next poll instead.
  // A reload fired while this tab is backgrounded only ever half-executes:
  // pagehide (and therefore sendPomoStoppedBeacon's "session stopped"
  // signal) fires immediately even in the background, but the actual
  // reload — which is what would normally re-establish running:true
  // again within moments — doesn't finish executing until the tab is
  // foregrounded, since browsers suspend/throttle JS in background tabs.
  // A student genuinely still running a Pomodoro in a backgrounded tab
  // (very common — "majority of people keep the pomodoro in the
  // background while studying in other tabs") ends up with their session
  // parked at stopped server-side for as long as the tab stays
  // backgrounded, having done nothing wrong at all. Confirmed directly
  // against real production data: a CLIENT_VERSION bump left several
  // genuinely-mid-session students' pomo_active_session rows stuck at
  // running:false for 5+ minutes with zero further sync activity,
  // clustered right after the deploy. Deferring the reload until the tab
  // is actually visible again closes this — no reload while hidden means
  // no beacon, so a backgrounded session is never touched; the update
  // simply lands the next time the student glances back at the tab (even
  // briefly), rather than silently killing an untouched session.
  var reloadPendingOnVisible = false;
  function reloadNowOrWhenVisible() {
    if (!document.hidden) {
      location.reload();
      return;
    }
    if (reloadPendingOnVisible) return; // already waiting — don't stack listeners across repeated polls
    reloadPendingOnVisible = true;
    document.addEventListener('visibilitychange', function onVisible() {
      if (document.hidden) return;
      document.removeEventListener('visibilitychange', onVisible);
      location.reload();
    });
  }

  // The leaderboard polls carry the server's version too (2026-12-16, to cut
  // function runs), so the separate /version call only happens when no poll
  // has brought one in VERSION_STALE_MS, and never from a hidden tab (a
  // reload waits for the tab to be visible anyway).
  var lastVersionSeenAt = Date.now();
  var VERSION_STALE_MS = 10 * 60 * 1000;
  function noteServerVersion(v) {
    if (!v) return;
    lastVersionSeenAt = Date.now();
    if (v !== CLIENT_VERSION) {
      var panel = document.getElementById('pomo-settings');
      if (panel && !panel.hidden) return;
      reloadNowOrWhenVisible();
    }
  }
  function checkClientVersion() {
    api('/version')
      .then(function (r) { noteServerVersion(r.version); })
      .catch(function () { /* non-critical — just try again next interval */ });
  }
  function checkClientVersionIfStale() {
    if (!document.hidden && Date.now() - lastVersionSeenAt > VERSION_STALE_MS) checkClientVersion();
  }
  document.addEventListener('visibilitychange', checkClientVersionIfStale);

  // Refreshes the whole page once a day at local midnight, so every
  // date-derived display — the exam countdown chip, the Day X/180
  // program-day tracker, anything else computed from "today" (see
  // todayIso/realTodayIso) — picks up the new day automatically for a
  // tab left open overnight ("students use this page 12-14 hours daily"),
  // instead of staying frozen on yesterday's numbers until something else
  // happens to trigger a re-render. One page-wide reload covers every
  // such element at once, rather than needing a separate targeted-patch
  // mechanism per date-dependent piece of UI (and quietly missing
  // whichever one wasn't thought of). Reuses the exact same
  // location.reload() + settings-panel-open guard checkClientVersion()
  // already uses just above — a scheduled reload is exactly as safe as
  // that one: Focus Mode and an active/paused Pomodoro session both
  // already restore correctly across a real reload (see
  // wasHardReload/restorePomoActiveState), so this needs no new restore
  // logic of its own, just the trigger.
  function scheduleMidnightReload() {
    var now = new Date();
    // +5s past midnight, not exactly 0, as a small buffer against firing
    // a hair early due to timer-resolution/rounding and reloading onto a
    // page that still computes "today" as yesterday.
    var nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 5, 0);
    setTimeout(function fire() {
      var panel = document.getElementById('pomo-settings');
      if (panel && !panel.hidden) {
        // Same reasoning as checkClientVersion's own guard — don't yank
        // an unsaved duration edit out from under someone. Retry soon
        // rather than waiting a full extra day for the next scheduled
        // fire, so the date doesn't stay stale for long either way.
        setTimeout(fire, 60000);
        return;
      }
      // Yesterday's "Today's leaders" board is about to vanish with the
      // reload (a new day has no entries yet), so play it out first
      // instead of letting it blink away (2026-11-13).
      animateTodayBoardOut(reloadNowOrWhenVisible);
    }, nextMidnight - now);
  }

  // Plays the daily top-10 board out (rows lift away one after another,
  // then the card fades) and removes it, then calls done. Used when the
  // day rolls over: from the midnight reload above, and from the poll in
  // refreshLeaderboard when the new day's board comes back empty. Skips
  // the animation (but still calls done) when the tab is hidden, motion
  // is reduced, or there's no board on screen.
  var todayBoardOutCallbacks = null;
  function animateTodayBoardOut(done) {
    var card = document.getElementById('today-leaderboard-card');
    if (todayBoardOutCallbacks) { if (done) todayBoardOutCallbacks.push(done); return; }
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!card || document.hidden || reduce) {
      if (card) card.remove();
      if (done) done();
      return;
    }
    todayBoardOutCallbacks = done ? [done] : [];
    var rows = card.querySelectorAll('#today-leaderboard-rows > *');
    Array.prototype.forEach.call(rows, function (row, i) {
      row.classList.remove('leaderboard-row--enter');
      row.style.animationDelay = (i * 45) + 'ms';
      row.classList.add('leaderboard-row--exit');
    });
    setTimeout(function () {
      card.classList.add('today-board--leaving');
      setTimeout(function () {
        card.remove();
        var cbs = todayBoardOutCallbacks;
        todayBoardOutCallbacks = null;
        cbs.forEach(function (cb) { cb(); });
      }, 450);
    }, 360 + rows.length * 45);
  }

  // Full GATE DA syllabus — shown in "Progress by subject" even before a
  // schedule for that subject has been uploaded (0% until then). The
  // schedule's "AI (Logic)" counts toward the "AI" row (SUBJECT_ALIASES),
  // merged at the user's request 2026-10-02; it used to be its own row. Names that already appear in real
  // schedule data ("Linear Algebra") match that data's exact spelling so
  // they merge into one row instead of duplicating; the rest are
  // best-guess names — if a future month's sheet uses a different header
  // for one of these, it'll show up as an extra row until the names match.
  // Single source of truth: gate-da-subjects.js (loaded before this
  // script — see gate-da-progress-tracker.html), window.GATE_DA_SUBJECTS.
  // Fallback here only in case that script somehow failed to load, so
  // subject-progress rows still work with the tracker's own long-standing
  // list rather than silently showing zero canonical subjects.
  var CANONICAL_SUBJECTS = window.GATE_DA_SUBJECTS || [
    'Linear Algebra', 'Probability', 'Statistics', 'Calculus',
    'Machine Learning', 'AI', 'DBMS', 'Python', 'Data Structures', 'Algorithms',
  ];

  // Schedule subject names that count toward a canonical subject's row in
  // "Progress by subject": their done/total are added into that row.
  var SUBJECT_ALIASES = { 'AI (Logic)': 'AI' };
  // Share of a subject a batch's plan never teaches, so the bar tops out
  // below 100% on the batch's own tasks alone. "120 Days - 70 Marks" (D)
  // gets AI lectures later but no Logic, and Logic counts as 30% of AI
  // (user's call, 2026-10-02), so D's AI bar maxes out at 70%. Done by
  // scaling the row's total (total / (1 - share)), which every percentage
  // computed from done/total then picks up. Only once the batch actually
  // has AI tasks scheduled.
  var UNTAUGHT_SHARE = { D: { 'AI': 0.3 } };
  function mergeSubjectAliases(list, batch) {
    var out = [], byName = {};
    (list || []).forEach(function (s) {
      var name = SUBJECT_ALIASES[s.subject] || s.subject;
      if (!byName[name]) { byName[name] = { subject: name, done: 0, total: 0 }; out.push(byName[name]); }
      byName[name].done += s.done || 0;
      byName[name].total += s.total || 0;
    });
    var missing = UNTAUGHT_SHARE[batch] || {};
    Object.keys(missing).forEach(function (name) {
      if (byName[name] && byName[name].total > 0) byName[name].total = byName[name].total / (1 - missing[name]);
    });
    return out;
  }

  // ── Pomodoro timer (Focus Mode only) ──────────────────────────────
  var POMO_SETTINGS_KEY = 'taai_pomo_settings';
  var DEFAULT_POMO_SETTINGS = { work: 25, shortBreak: 5, longBreak: 15, cycle: 4, gradient: 0 };
  // Selectable ring/time-text color presets ("give people option within
  // the settings pane to choose the gradient of their pomodoro, keep five
  // gradients") — index 0 is the site's own pre-existing brand gradient
  // (pink -> purple -> blue), so an already-saved settings blob with no
  // gradient field yet (from before this existed) defaults to the exact
  // look everyone already had, not a silent change. Each preset also
  // carries its own break-phase pairing (breakColors/breakGlow, see
  // .pomodoro-card.on-break .pomodoro-time and pomo-ring-gradient-break)
  // rather than one fixed green/cyan for every preset — a preset whose
  // own work colors are already cool (Ocean, Mint) gets a warm break
  // pairing instead, so Focus->Break always reads as a real color shift
  // regardless of which work preset is picked, never two cool-toned
  // gradients sitting too close on the color wheel to tell apart.
  // glow is the ring's own drop-shadow color (see .pomo-ring-progress) —
  // a fitting tint per preset rather than a computed one, so a picked
  // gradient's glow reads as intentional (e.g. an amber glow around
  // Citrus) instead of every preset keeping the original purple glow
  // regardless of what colors are actually in the ring.
  // breakColors/breakGlow: the break-phase ring/text pairing for each
  // preset — deliberately NOT the same fixed green/cyan for all five.
  // Citrus/Berry's own work colors are warm or purple enough that the
  // original cool green->cyan break already reads as a clear "you've
  // switched" signal and is kept as-is; Ocean and Mint's *work* colors
  // are themselves cool blues/greens, so the same green/cyan break would
  // sit right next to its own work gradient on the color wheel and be
  // hard to tell apart at a glance — those two get a warm break pairing
  // instead (amber/rose for Ocean, orange/pink for Mint) so Focus->Break
  // always reads as a real color shift regardless of which work preset
  // is picked. Sunset ALSO needed a change here, caught by actually
  // computing hue distance (a direct "does every preset contrast" check)
  // rather than eyeballing it: its own blue endpoint (#4D8BFF, hue~219°)
  // sits only ~31° from the original break cyan (#22D3EE, hue~188°) —
  // nearly the same hue, the weakest link of any preset by a wide margin
  // (every other preset's worst case is 70°+). Gold->green (~77° from
  // Sunset's nearest work hue) fixes it while keeping the same green
  // family the other unchanged presets use, and reads as a fitting
  // "sunset glow fading into green" pairing rather than an arbitrary
  // swap — a deliberate change from the site's original historical
  // green/cyan break color, made only after confirming (and being asked)
  // that the contrast gap was real, not assumed.
  var POMO_GRADIENTS = [
    { name: 'Sunset', colors: ['#FF7FB7', '#A78BFA', '#4D8BFF'], glow: 'rgba(167,139,250,0.5)', breakColors: ['#FDE047', '#4ADE80'], breakGlow: 'rgba(253,224,71,0.5)' },
    { name: 'Ocean', colors: ['#22D3EE', '#3B82F6', '#6366F1'], glow: 'rgba(59,130,246,0.5)', breakColors: ['#FBBF24', '#FB7185'], breakGlow: 'rgba(251,191,36,0.5)' },
    { name: 'Citrus', colors: ['#FBBF24', '#FB923C', '#F87171'], glow: 'rgba(251,146,60,0.5)', breakColors: ['#4ADE80', '#22D3EE'], breakGlow: 'rgba(74,222,128,0.5)' },
    { name: 'Mint', colors: ['#4ADE80', '#2DD4BF', '#38BDF8'], glow: 'rgba(45,212,191,0.5)', breakColors: ['#FB923C', '#F472B6'], breakGlow: 'rgba(251,146,60,0.5)' },
    { name: 'Berry', colors: ['#FB7185', '#D946EF', '#8B5CF6'], glow: 'rgba(217,70,239,0.5)', breakColors: ['#4ADE80', '#22D3EE'], breakGlow: 'rgba(74,222,128,0.5)' },
  ];
  function clampPomoGradient(val) {
    var n = Math.round(Number(val));
    return (isFinite(n) && n >= 0 && n < POMO_GRADIENTS.length) ? n : 0;
  }
  // Semi-circle gauge (a speedometer-style dial), not a full circle — a
  // deliberate shape change from the original full ring, at direct
  // request ("something more appealing"). The arc is a real SVG <path>
  // (an "A 75 75 0 0 1" 180-degree sweep, see renderPomodoro), not a
  // <circle> with half its stroke hidden — that's what lets the mode/time
  // readout sit in the genuinely open space below the arc rather than
  // overlapping a drawn-but-invisible bottom half. POMO_RING_CIRCUMFERENCE
  // is this arc's actual path length (half a circle's circumference, πr,
  // not the full 2πr) — the same stroke-dasharray/dashoffset technique
  // that animated the old full ring works identically here, since SVG
  // measures dash length along the path itself, not around some implied
  // full circle.
  var POMO_RING_R = 75;
  var POMO_RING_CIRCUMFERENCE = Math.PI * POMO_RING_R;

  // Speedometer-style tick marks inside the gauge's dome ("can we have mock
  // lines that of a car's speedometer?") — short radial lines evenly spaced
  // across the same 180-degree sweep as the arc itself, alternating longer
  // "major" and shorter "minor" ticks the way a real gauge dial does.
  // Centered on the same (100, 95)/r=75 the arc uses (see POMO_RING_R above)
  // so they sit concentric with it; radii are chosen to stay entirely
  // inside the arc's own stroke band (r=75, stroke-width 10, so the arc
  // visually spans r=70 to r=80) — ticks never overlap or get hidden under
  // the colored progress stroke. Purely structural/neutral in color
  // regardless of work/break mode (unlike the arc/time text, which both
  // switch gradients) — these read as fixed dial markings, not
  // mode-specific data. Computed once, called only from renderPomodoro()
  // (which itself only ever renders once per page).
  function pomoTickMarksHtml() {
    var cx = 100, cy = 95, rOuter = 66, rMajorInner = 58, rMinorInner = 62, count = 11, html = '';
    for (var i = 0; i < count; i++) {
      var deg = 180 - (180 / (count - 1)) * i;
      var rad = deg * Math.PI / 180;
      var isMajor = i % 2 === 0;
      var rInner = isMajor ? rMajorInner : rMinorInner;
      var x1 = (cx + rOuter * Math.cos(rad)).toFixed(2);
      var y1 = (cy - rOuter * Math.sin(rad)).toFixed(2);
      var x2 = (cx + rInner * Math.cos(rad)).toFixed(2);
      var y2 = (cy - rInner * Math.sin(rad)).toFixed(2);
      html += '<line class="pomo-tick' + (isMajor ? ' pomo-tick--major' : '') + '" x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 + '"/>';
    }
    return html;
  }

  // Start/Pause/Reset/Skip button icons — shared constants (not inlined
  // per-button like renderPomodoro's other one-off SVGs) since the
  // Start/Pause one also needs to be swapped live by updatePomoDisplay()
  // whenever pomo.running flips, not just at initial render.
  var POMO_ICON_PLAY = '<svg width="13" height="13" viewBox="0 0 24 24"><path d="M7 4v16l14-8L7 4z" fill="currentColor"/></svg>';
  var POMO_ICON_PAUSE = '<svg width="13" height="13" viewBox="0 0 24 24"><rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor"/><rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor"/></svg>';
  var POMO_ICON_RESET = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 3v6h-6"/></svg>';
  var POMO_ICON_SKIP = '<svg width="13" height="13" viewBox="0 0 24 24"><path d="M5 4l9 8-9 8V4z" fill="currentColor"/><rect x="16" y="4" width="2.5" height="16" rx="1" fill="currentColor"/></svg>';

  function clampMinutes(val, fallback, min, max) {
    var n = Number(val);
    if (!isFinite(n) || n < min || n > max) return fallback;
    return Math.round(n);
  }

  // Max Focus-session length, lowered from 180 to 120 on 2026-09-06.
  var POMO_WORK_MAX_MINUTES = 120;
  // clampMinutes' own semantics are "validate within range, else fall back
  // to the default" (NOT "clamp to the nearest boundary") — passing 120 as
  // its own max would silently turn an old 180 into the default 25, not
  // the requested 120. So the 1-180 validation (unchanged — that range is
  // "was this ever a value the old UI could have produced at all") runs
  // first, and only a value that passes it gets capped down to the new
  // ceiling as a separate step.
  function clampPomoWork(rawValue, fallback) {
    var work = clampMinutes(rawValue, fallback, 1, 180);
    return work > POMO_WORK_MAX_MINUTES ? POMO_WORK_MAX_MINUTES : work;
  }

  function loadPomoSettings() {
    try {
      var raw = localStorage.getItem(POMO_SETTINGS_KEY);
      if (!raw) return Object.assign({}, DEFAULT_POMO_SETTINGS);
      var parsed = JSON.parse(raw);
      return {
        work: clampPomoWork(parsed.work, DEFAULT_POMO_SETTINGS.work),
        shortBreak: clampMinutes(parsed.shortBreak, DEFAULT_POMO_SETTINGS.shortBreak, 1, 60),
        longBreak: clampMinutes(parsed.longBreak, DEFAULT_POMO_SETTINGS.longBreak, 1, 90),
        cycle: clampMinutes(parsed.cycle, DEFAULT_POMO_SETTINGS.cycle, 1, 12),
        gradient: clampPomoGradient(parsed.gradient),
      };
    } catch (e) { return Object.assign({}, DEFAULT_POMO_SETTINGS); }
  }

  function savePomoSettings() {
    localStorage.setItem(POMO_SETTINGS_KEY, JSON.stringify(pomoSettings));
  }

  // Sets --pomo-g1/2/3/glow and --pomo-break-g1/2/glow (read by
  // .pomodoro-time's CSS, .pomodoro-mode, the Start/Save/Reset/Skip
  // buttons, the exam-countdown chip's number+icon, and, via an inline
  // style="stop-color:var(...)" on each <stop>, the ring's own SVG
  // gradient — see renderPomodoro) live, no re-render needed — so picking
  // a new swatch mid-session doesn't touch pomo.running/secondsLeft/
  // anything else about an in-progress phase. Written to #app (the
  // shared ancestor of the countdown chip and .pomodoro-card, which are
  // rendered as siblings — see renderCalendar's state.focus branch),
  // #pomo-card itself — #pomo-card carries its own local copy from
  // renderPomodoro()'s inline style (for the very first paint, before
  // this function has run even once), and a descendant's own local custom
  // property always wins over an ancestor's, so leaving #pomo-card's
  // stale from-render-time value in place would silently block every live
  // update to anything inside it (the ring, buttons, time text) after the
  // very first pick — a real regression caught by testing an Ocean pick's
  // Save-changes button screenshot still showing Sunset's pink/blue — AND
  // documentElement (:root), added once a themed element (the
  // all-time-minutes hover tooltip) needed to live entirely outside #app
  // (appended directly to <body>, so overflow:hidden ancestors like
  // .streak-champions-card can't clip it — see setupAllTimeTooltip).
  // :root is the one place a CSS custom property reaches literally every
  // element regardless of where it sits in the DOM, which #app can't do
  // for anything appended as a sibling of it or outside it entirely.
  // Safe to call even when #app/#pomo-card don't exist yet — becomes a
  // no-op for whichever is missing, and the CSS vars still get set
  // correctly the next time renderCalendar()/renderPomodoro() actually
  // run anyway.
  function applyPomoGradient() {
    var preset = POMO_GRADIENTS[pomoSettings.gradient] || POMO_GRADIENTS[0];
    [document.documentElement, document.getElementById('app'), document.getElementById('pomo-card')].forEach(function (el) {
      if (!el) return;
      el.style.setProperty('--pomo-g1', preset.colors[0]);
      el.style.setProperty('--pomo-g2', preset.colors[1]);
      el.style.setProperty('--pomo-g3', preset.colors[2]);
      el.style.setProperty('--pomo-glow', preset.glow);
      el.style.setProperty('--pomo-break-g1', preset.breakColors[0]);
      el.style.setProperty('--pomo-break-g2', preset.breakColors[1]);
      el.style.setProperty('--pomo-break-glow', preset.breakGlow);
    });
  }

  var pomoSettings = loadPomoSettings();

  // Persists the *currently running/paused* timer itself (not the saved
  // duration settings above) — so a refresh mid-session doesn't silently
  // discard the countdown back to a fresh 25:00. Deliberately keyed
  // separately from pomoSettings since this is transient session state,
  // not a preference. While running, phaseEndAt (a wall-clock deadline) is
  // the authoritative field on restore — the same reasoning as the
  // background-tab-throttling fix, recomputing real elapsed time rather
  // than trusting a stale secondsLeft snapshot. While paused, secondsLeft
  // is authoritative instead, since there's no ticking deadline to measure
  // against. completedSessions is included too, mainly so a guest (who has
  // no server-side sync for this) doesn't lose today's count on refresh
  // either — a student's is already covered by loadMonth's Math.max merge,
  // but persisting it here doesn't conflict with that.
  var POMO_ACTIVE_KEY = 'taai_pomo_active';

  // A random identity for THIS tab, sent to /pomo-active as deviceToken —
  // see owner_token in schema.sql. sessionStorage specifically, not
  // localStorage: it's scoped per-tab (a new tab, or a different device,
  // always gets its own fresh token) but stable across reloads of the
  // SAME tab (so a legitimate reload mid-session doesn't look like a
  // different device taking over). Lets the server tell "this write is
  // from the device that actually owns the currently in-progress
  // session" apart from "this write is from some other, unrelated
  // device" — without this, a second stale tab/device re-syncing its own
  // old idle state could silently clobber a real, in-progress session on
  // a different device (a real bug, confirmed against production — see
  // CLAUDE.md's 2026-09-22 multi-device investigation). Falls back to
  // null (no protection for this tab, matches the pre-fix behavior)
  // rather than breaking anything if sessionStorage is unavailable.
  // A tab copied from a live tab (Chrome "Duplicate tab", window.open)
  // inherits its sessionStorage, and with it the same device token, so the
  // server can't tell the two tabs apart (2026-10-11, see pomo-active.js).
  // This flag is set while a page is live and cleared on pagehide, so a
  // reload keeps its token but a copy made while the original is open
  // starts with the flag already set and gets a fresh token.
  (function markPomoTabLive() {
    try {
      if (sessionStorage.getItem('taai_pomo_tab_live') === '1') sessionStorage.removeItem('taai_pomo_device_token');
      sessionStorage.setItem('taai_pomo_tab_live', '1');
      window.addEventListener('pagehide', function () { try { sessionStorage.removeItem('taai_pomo_tab_live'); } catch (e) {} });
      window.addEventListener('pageshow', function (e) { if (e.persisted) { try { sessionStorage.setItem('taai_pomo_tab_live', '1'); } catch (er) {} } });
    } catch (e) { /* sessionStorage unavailable: no token at all, see below */ }
  })();
  function getPomoDeviceToken() {
    try {
      var token = sessionStorage.getItem('taai_pomo_device_token');
      if (!token) {
        token = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : (Date.now().toString(36) + Math.random().toString(36).slice(2));
        sessionStorage.setItem('taai_pomo_device_token', token);
      }
      return token;
    } catch (e) {
      return null;
    }
  }

  // The identity the SERVER sees: one per browser, shared by all its tabs
  // (2026-11-23). Tabs of one browser already coordinate among themselves
  // (driver/follower below, by the per-tab token), so the server shouldn't
  // treat them as different devices. Real bug: pausing in a mirroring tab
  // sent that tab's own token, the server refused it ("another device owns
  // the session") and both tabs then showed "running on another device".
  // Seeded, on first use, from the tab currently driving the timer (that
  // token is what the server holds as owner of a session running right
  // now, e.g. across the deploy that ships this), else this tab's token.
  function getPomoServerToken() {
    try {
      var t = localStorage.getItem('taai_pomo_browser_token');
      if (!t) {
        var d = null;
        try { d = JSON.parse(localStorage.getItem('taai_pomo_driver') || 'null'); } catch (e) { d = null; }
        t = (d && d.id && Date.now() - (d.at || 0) < 3 * 60 * 1000) ? d.id : getPomoDeviceToken();
        if (t) localStorage.setItem('taai_pomo_browser_token', t);
      }
      return t || getPomoDeviceToken();
    } catch (e) {
      return getPomoDeviceToken();
    }
  }

  // One driving tab per browser (2026-10-18). Real bug, reproduced: with
  // the tracker open in two tabs (Focus Mode in one, the checklist in the
  // other), the second tab restored the running session at its own load
  // and then ran its own copy of the timer in the background. When that
  // copy's phase ended it claimed and advanced on its own: its 15-minute
  // break ran alongside the real tab's new session, then it overwrote the
  // shared localStorage state (and could take over the server's record),
  // so the real tab's session was credited at the other copy's length or,
  // after the real tab reloaded (Arc/Chrome put it to sleep in the
  // background), came back as a fresh idle timer with the time already
  // done lost (ganesh.deulkar1509@gmail.com, 2026-10-17).
  // The tab the student acts in (Start/Pause/Reset/Skip/settings) becomes
  // the driver, recorded in localStorage by its device token (per tab,
  // stable across reloads); a running driver refreshes `at` every 15s.
  // Every other tab is a follower while that record is fresh: it mirrors
  // the driver's state through the storage event, never writes the shared
  // state, never claims and never advances a phase. If the driver goes
  // silent for 3 minutes (closed, frozen or discarded) a follower may act
  // again, so a session still gets credited.
  var POMO_DRIVER_KEY = 'taai_pomo_driver';
  var POMO_DRIVER_STALE_MS = 3 * 60 * 1000;
  var POMO_DRIVER_BEAT_MS = 15000;
  function readPomoDriver() {
    try { var raw = localStorage.getItem(POMO_DRIVER_KEY); return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
  }
  function isPomoFollower() {
    var d = readPomoDriver(), me = getPomoDeviceToken();
    if (!d || !d.id || !me || d.id === me) return false;
    return Date.now() - (d.at || 0) < POMO_DRIVER_STALE_MS;
  }
  function claimPomoDriver() {
    var me = getPomoDeviceToken();
    if (!me) return;
    try { localStorage.setItem(POMO_DRIVER_KEY, JSON.stringify({ id: me, at: Date.now() })); } catch (e) { /* no localStorage: every tab acts on its own, the old behavior */ }
  }
  // Called while a running timer ticks in a tab that isn't a follower:
  // claims the driver role if nobody holds it (or it went stale), and
  // keeps it fresh without writing localStorage every second.
  function beatPomoDriver() {
    var d = readPomoDriver(), me = getPomoDeviceToken();
    if (!me) return;
    if (!d || d.id !== me || Date.now() - (d.at || 0) > POMO_DRIVER_BEAT_MS) claimPomoDriver();
  }
  // Tracks the freshness (epoch ms) of whatever's currently applied to
  // `pomo`, whether it came from this device's own localStorage or a sync
  // from the server (see applyPomoActiveState/loadMonth) — lets the
  // cross-device reconciliation below tell "the server has something
  // newer than what I already have" apart from "the server's write from
  // my OWN last action just hasn't landed yet," without which a slightly
  // stale response arriving right after a fresh local click could
  // overwrite it with old data.
  var pomoStateAsOf = 0;
  // Guards sendPomoStoppedBeacon (below) against firing before `pomo` has
  // ever actually been populated with real data — set true only inside
  // applyPomoActiveState, the one function that ever writes real local-
  // or-server state into `pomo`. Without this, a fresh device with no
  // local Pomodoro history of its own, navigated away from in the narrow
  // window before loadMonth's cross-device reconciliation has resolved,
  // would send a beacon claiming "not running, full duration" built from
  // `pomo`'s untouched module-load defaults — silently clobbering a
  // genuinely running session on a DIFFERENT device the moment this one's
  // reconciliation would otherwise have adopted it.
  var pomoStateKnown = false;
  function buildPomoActivePayload() {
    return {
      mode: pomo.mode,
      running: pomo.running,
      secondsLeft: pomo.secondsLeft,
      totalSeconds: pomo.totalSeconds,
      phaseEndAt: pomo.phaseEndAt,
      phaseStartedAt: pomo.phaseStartedAt || null,
      completedSessions: pomo.completedSessions,
      savedAt: Date.now(),
    };
  }
  // Local-only half of persistence — no network call. Used by
  // applyPomoActiveState too (see below), including for state that just
  // arrived FROM the server, where posting it straight back would be a
  // pointless network round-trip for data the server already has.
  function savePomoActiveLocalOnly() {
    var payload = buildPomoActivePayload();
    pomoStateAsOf = payload.savedAt;
    // Every real local mutation (Start/Pause/Reset/Skip/advance) and the
    // restore/cross-device-reconcile path (applyPomoActiveState always
    // calls this at its own tail) both funnel through here — the one
    // choke point where `pomo` is known to hold real, deliberate state
    // rather than its untouched module-load defaults. See pomoStateKnown's
    // own comment for what this guards against.
    pomoStateKnown = true;
    try {
      localStorage.setItem(POMO_ACTIVE_KEY, JSON.stringify(payload));
    } catch (e) { /* localStorage unavailable — refresh just won't resume, not critical */ }
    return payload;
  }
  function savePomoActiveState() {
    savePomoActiveRemote(savePomoActiveLocalOnly());
  }
  function loadPomoActiveState() {
    try {
      var raw = localStorage.getItem(POMO_ACTIVE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }

  // Cross-device counterpart to the localStorage write above — see
  // pomo-active.js. Guests have no server identity to sync against, so
  // this is a no-op for them, same guard used elsewhere (e.g.
  // recordPomodoroCompletion). Not purely fire-and-forget any more: the
  // server now also uses this sync to verify Pomodoro completions actually
  // happened (see pomo-active.js's phase_started_at, pomodoro-complete.js)
  // rather than trusting whatever a completion call claims. Since Pause/
  // Skip/Reset are rarely used in practice, the call made when a phase
  // first starts is usually the ONLY chance the server gets to record it
  // before that phase's eventual completion call needs to find it — so a
  // couple of retries here meaningfully reduces how often a dropped
  // request could cost a real student real credit. Still doesn't block
  // the UI either way: the local timer counts down regardless of whether
  // or when this succeeds.
  // "Running on another device" (2026-11-20, direct request: show that the
  // timer is running elsewhere and ask if they want to switch to this one;
  // after switching, the other device shows the same message). Only the
  // device that started a session may control it (owner_token, see
  // pomo-active.js), so a second device shows this box instead of a timer.
  var pomoLastLocalWrite = 0, ownerPollTimer = null, elsewhereTick = null;
  // Saves to the server still on their way, and when the last one finished:
  // an ownership check answered before this device's own save landed must
  // not undo it (more precise than a fixed 5-second window).
  var pomoWritesInFlight = 0, pomoLastWriteDone = 0;
  // Tabs of one browser share the timer (one drives, the rest mirror), so
  // when one of them learns the session moved to another device it tells
  // the others through this key, and they show the box too.
  var ELSEWHERE_KEY = 'taai_pomo_elsewhere';
  // When a running session elsewhere ends, on THIS device's clock: from the
  // server's time-left figure (msLeft), so a device whose clock is off still
  // counts down correctly; the owner's phaseEndAt is only the fallback.
  function localEndOf(st) {
    if (st.localEnd) return st.localEnd;
    if (st.msLeft != null) return Date.now() + st.msLeft;
    return st.phaseEndAt;
  }
  function shareElsewhere(st) { try { if (st) localStorage.setItem(ELSEWHERE_KEY, JSON.stringify({ mode: st.mode, phaseEndAt: st.phaseEndAt, localEnd: localEndOf(st), totalSeconds: st.totalSeconds, at: Date.now() })); else localStorage.removeItem(ELSEWHERE_KEY); } catch (e) { /* fine */ } }
  window.addEventListener('storage', function (e) {
    if (e.key !== ELSEWHERE_KEY) return;
    if (e.newValue) {
      try { var st = JSON.parse(e.newValue); if (st && localEndOf(st) > Date.now()) pomoOnOtherDevice(st, true); } catch (er) { /* ignore */ }
    } else if (state.pomoElsewhere) {
      // Another tab of this browser switched the session here, or it ended.
      setTimeout(function () { checkPomoOwner(true); }, 300);
    }
  });
  function pomoOnOtherDevice(st, fromOtherTab) {
    if (!fromOtherTab) shareElsewhere(st);
    clearTimeout(pomo.timerId);
    pomo.running = false;
    pomo.mode = st.mode === 'break' ? 'break' : 'work';
    if (st.totalSeconds) pomo.totalSeconds = st.totalSeconds;
    var localEnd = localEndOf(st);
    pomo.secondsLeft = Math.max(0, Math.round((localEnd - Date.now()) / 1000));
    var wasShowing = !!state.pomoElsewhere;
    state.pomoElsewhere = { mode: pomo.mode, phaseEndAt: st.phaseEndAt, localEnd: localEnd, totalSeconds: st.totalSeconds, device: st.device || null };
    // Tablets and laptops: fullscreen closes so the box (on the card) is what
    // they see. Phones keep the fullscreen timer and show it there instead
    // (2026-11-23: on phones the fullscreen timer is all of Focus mode).
    if (typeof zenEl === 'function' && zenEl() && !isPhoneDevice()) { closePomoZen(); zenAutoOpened = false; }
    if (!wasShowing && state.focus) renderCalendar();
    updatePomoZen();
    startElsewhereTick();
    startOwnerPoll();
  }
  function leaveElsewhere(st) {
    state.pomoElsewhere = null;
    shareElsewhere(null);
    clearInterval(elsewhereTick); elsewhereTick = null;
    if (st && !st.running) {
      pomo.mode = st.mode === 'break' ? 'break' : 'work';
      if (st.totalSeconds) pomo.totalSeconds = st.totalSeconds;
      pomo.secondsLeft = Number.isFinite(st.secondsLeft) ? st.secondsLeft : pomo.totalSeconds;
      pomo.phaseStartedAt = st.phaseAgeMs != null && pomo.secondsLeft < pomo.totalSeconds ? Date.now() - st.phaseAgeMs : null;
      savePomoActiveLocalOnly();
    }
    if (state.focus) renderCalendar();
    updatePomoZen();
  }
  function elsewhereLeftText() {
    var e = state.pomoElsewhere; if (!e) return '';
    var sec = Math.max(0, Math.round(((e.localEnd || e.phaseEndAt) - Date.now()) / 1000));
    if (!sec) return '<span class="pel-unit">Finishing on ' + elsewhereDeviceName() + '…</span>';
    var m = Math.floor(sec / 60), r = sec % 60;
    return '<b class="pel-num">' + m + ':' + (r < 10 ? '0' : '') + r + '</b> <span class="pel-unit">left in this ' + (e.mode === 'break' ? 'break' : 'focus session') + '</span>';
  }
  function startElsewhereTick() {
    if (elsewhereTick) return;
    elsewhereTick = setInterval(function () {
      if (!state.pomoElsewhere) { clearInterval(elsewhereTick); elsewhereTick = null; return; }
      var el = document.getElementById('pomo-elsewhere-left');
      if (el) el.innerHTML = elsewhereLeftText();
      updatePomoZen();
      // The other device's phase is over: check what it's doing now.
      if ((state.pomoElsewhere.localEnd || state.pomoElsewhere.phaseEndAt) < Date.now() - 3000 && !state.pomoElsewhere.checked) { state.pomoElsewhere.checked = true; checkPomoOwner(); }
    }, 1000);
  }
  // What kind of device this is, sent with every timer write so another
  // device can say "running on your laptop" instead of "another device"
  // (2026-11-21, direct request).
  function pomoDeviceKind() {
    if (isPhoneDevice()) return /iPhone|iPod/.test(navigator.userAgent || '') ? 'iphone' : 'phone';
    if (isTabletDevice()) return isIPadOS() ? 'ipad' : 'tablet';
    return 'laptop';
  }
  var POMO_DEVICE_NAMES = { laptop: 'laptop', iphone: 'iPhone', phone: 'phone', ipad: 'iPad', tablet: 'tablet' };
  function elsewhereDeviceName() {
    var d = state.pomoElsewhere && state.pomoElsewhere.device;
    var n = d && POMO_DEVICE_NAMES[d];
    if (!n) return 'another device';
    // Two laptops look the same as two browsers on ONE laptop (each browser
    // has its own storage, so the site can't tell them apart), so don't claim
    // "your other laptop" (2026-11-23, from a screenshot of exactly that).
    if (d === 'laptop' && pomoDeviceKind() === 'laptop') return 'another laptop or web page';
    return 'your ' + (d === pomoDeviceKind() ? 'other ' : '') + n;
  }
  function renderPomoElsewhereGateHtml() {
    return '<div class="pomo-malpractice-gate pomo-elsewhere-gate" id="pomo-malpractice-gate">' +
      '<div class="pomo-gate-title">Your timer is running on ' + elsewhereDeviceName() + '</div>' +
      '<p class="pomo-elsewhere-left" id="pomo-elsewhere-left">' + elsewhereLeftText() + '</p>' +
      (focusStartBlocked()
        ? '<p class="pomo-gate-body">It counts as normal. Phones can’t run focus sessions, so keep it going on that device.</p>'
        : '<p class="pomo-gate-body">Want to continue it here? The same session moves to this device. No time is lost, and it counts once.</p>' +
          '<button class="pomo-btn pomo-btn-primary" id="pomo-elsewhere-switch" type="button">Switch to this device</button>') +
      '</div>';
  }
  function switchPomoHere(btn) {
    if (!state.student) return;
    if (tabletNeedsApp()) { showTabletInstall(); return; }
    var btnHtml = btn ? btn.innerHTML : '';
    if (btn) { btn.disabled = true; if (btn.id === 'pomo-zen-switch') btn.querySelector('span').textContent = 'Switching…'; else btn.textContent = 'Switching…'; }
    api('/pomo-active', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: state.student.email, mode: pomo.mode, action: 'takeover', deviceToken: getPomoServerToken(), deviceKind: pomoDeviceKind(), clientNow: Date.now() }) })
      .then(function (r) {
        var st = r && r.state;
        if (r && r.takenOver && st) {
          state.pomoElsewhere = null;
          shareElsewhere(null);
          clearInterval(elsewhereTick); elsewhereTick = null;
          pomo.mode = st.mode === 'break' ? 'break' : 'work';
          pomo.totalSeconds = st.totalSeconds;
          // Same session, timed on this device's own clock from the server's
          // time-left figure, then saved back so the server's record of when
          // it ends matches this device (its finish and its claim line up).
          pomo.phaseEndAt = localEndOf(st);
          pomo.running = true;
          pomo.secondsLeft = Math.max(0, Math.round((pomo.phaseEndAt - Date.now()) / 1000));
          pomo.phaseStartedAt = st.phaseAgeMs != null ? Date.now() - st.phaseAgeMs : pomo.phaseEndAt - st.totalSeconds * 1000;
          claimPomoDriver();
          savePomoActiveState();
          if (state.focus) renderCalendar();
          pomoTick();
          showPomoToast('Switched. Your session continues on this device.');
        } else {
          leaveElsewhere(st);
          showPomoToast(st && st.running ? 'Couldn’t switch just now. Try again.' : 'That session isn’t running any more, so you can start here.');
        }
      })
      .catch(function () {
        if (btn) { btn.disabled = false; btn.innerHTML = btnHtml; }
        showPomoToast('Couldn’t reach TAAI. Check your connection and try again.');
      });
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('#pomo-elsewhere-switch, #pomo-zen-switch');
    if (b) switchPomoHere(b);
  });
  function showPomoToast(text) {
    var old = document.getElementById('pomo-device-note'); if (old) old.remove();
    var el = document.createElement('div');
    el.id = 'pomo-device-note';
    el.className = 'pomo-away-note pomo-device-note';
    el.setAttribute('role', 'status');
    el.innerHTML = '<span class="pan-check" aria-hidden="true">✓</span><span></span><button type="button" class="pan-x" aria-label="Close">\u00d7</button>';
    el.children[1].textContent = text;
    document.body.appendChild(el);
    var t = setTimeout(close, 6000);
    function close() { clearTimeout(t); el.classList.add('is-leaving'); setTimeout(function () { el.remove(); }, 300); }
    el.querySelector('.pan-x').addEventListener('click', close);
  }
  // Is this device still the one running the session? Asked every 60s (was 15s until 2026-12-16) while
  // a session runs or shows as elsewhere, and whenever the tab comes back.
  function pomoPausedMidway() { return !pomo.running && pomo.secondsLeft > 0 && pomo.secondsLeft < pomo.totalSeconds; }
  function checkPomoOwner(force) {
    if (!state.student) return;
    if (isPomoFollower()) {
      var shared = null; try { shared = localStorage.getItem(ELSEWHERE_KEY); } catch (e) { /* none */ }
      if (state.pomoElsewhere && !shared) {
        state.pomoElsewhere = null;
        clearInterval(elsewhereTick); elsewhereTick = null;
        var saved = loadPomoActiveState();
        if (saved) applyPomoActiveState(saved);
        if (state.focus) renderCalendar();
      }
      return;
    }
    if (!force && !pomo.running && !state.pomoElsewhere && !pomoPausedMidway()) return;
    var askedAt = Date.now();
    api('/pomo-active', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: state.student.email, mode: pomo.mode, action: 'peek', deviceToken: getPomoServerToken(), deviceKind: pomoDeviceKind(), clientNow: Date.now() }) })
      .then(function (r) {
        var st = r && r.state;
        if (pomoWritesInFlight > 0 || pomoLastWriteDone > askedAt) return; // its own change may not be stored yet
        var activeElsewhere = st && st.running && !st.ownedByYou && (st.msLeft != null ? st.msLeft > 0 : (Number.isFinite(st.phaseEndAt) && st.phaseEndAt > Date.now() - 5000));
        if (state.pomoElsewhere) {
          if (!activeElsewhere) leaveElsewhere(st);
          else if (st.phaseEndAt !== state.pomoElsewhere.phaseEndAt || st.mode !== state.pomoElsewhere.mode || (st.device || null) !== state.pomoElsewhere.device) {
            state.pomoElsewhere = { mode: st.mode, phaseEndAt: st.phaseEndAt, localEnd: localEndOf(st), totalSeconds: st.totalSeconds, device: st.device || null };
            if (state.focus) renderCalendar();
          }
        } else if (activeElsewhere) {
          pomoOnOtherDevice(st);
        } else if (st && !st.running && !pomo.running && Number.isFinite(st.secondsLeft) && st.totalSeconds &&
                   st.secondsLeft > 0 && st.secondsLeft < st.totalSeconds &&
                   (st.secondsLeft !== pomo.secondsLeft || st.mode !== pomo.mode)) {
          // Paused midway on another device while this one sat idle: show
          // that paused session here, so Start continues it instead of
          // beginning a fresh one and losing the time already done.
          pomo.mode = st.mode === 'break' ? 'break' : 'work';
          pomo.totalSeconds = st.totalSeconds;
          pomo.secondsLeft = st.secondsLeft;
          // When it really started, so finishing it here still claims it.
          pomo.phaseStartedAt = st.phaseAgeMs != null ? Date.now() - st.phaseAgeMs : null;
          savePomoActiveLocalOnly();
          updatePomoDisplay();
        } else if (st && !st.running && !pomo.running && st.totalSeconds && st.secondsLeft === st.totalSeconds &&
                   st.updatedAgeMs != null && Date.now() - st.updatedAgeMs > lastDeviceWrite() + 1000 &&
                   (pomo.secondsLeft !== st.secondsLeft || pomo.mode !== st.mode || pomo.totalSeconds !== st.totalSeconds)) {
          // Reset (or Skip into the next phase) on another device after this
          // one last changed anything: follow it instead of keeping a stale
          // paused time here (2026-11-22). Only when the server's record is
          // newer than this device's own last change, so a pause made here
          // is never thrown away.
          pomo.mode = st.mode === 'break' ? 'break' : 'work';
          pomo.totalSeconds = st.totalSeconds;
          pomo.secondsLeft = st.secondsLeft;
          pomo.phaseStartedAt = null;
          savePomoActiveLocalOnly();
          updatePomoDisplay();
        }
      }).catch(function () {});
  }
  var PAUSED_POLL_STOP_MS = 10 * 60 * 1000;
  // When this device last really changed the session (Start/Pause/Reset/
  // Skip), kept across reloads. Restoring from storage doesn't count.
  var POMO_LAST_WRITE_KEY = 'taai_pomo_last_write';
  function lastDeviceWrite() {
    var stored = 0;
    try { stored = Number(localStorage.getItem(POMO_LAST_WRITE_KEY)) || 0; } catch (e) { /* none */ }
    return Math.max(pomoLastLocalWrite, stored);
  }
  function startOwnerPoll() {
    if (ownerPollTimer) return;
    ownerPollTimer = setInterval(function () {
      if (document.hidden) return;
      if (!pomo.running && !state.pomoElsewhere && !pomoPausedMidway()) { clearInterval(ownerPollTimer); ownerPollTimer = null; return; }
      // Paused for 10+ minutes and left open: stop asking (2026-11-22). The
      // paused time is already on the server, so other devices still pick it
      // up; this device checks again whenever it's brought back to the front,
      // and the server refuses a Start here if another device is running it.
      if (!pomo.running && !state.pomoElsewhere && Date.now() - pomoLastLocalWrite > PAUSED_POLL_STOP_MS) { clearInterval(ownerPollTimer); ownerPollTimer = null; return; }
      checkPomoOwner();
    }, 60000); // every 60s (15s from 2026-11-22; 60s since 2026-12-16 to cut function runs. A tab brought to the front still checks at once.)
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden && (state.focus || pomo.running)) checkPomoOwner(true); });

  function savePomoActiveRemote(payload) {
    if (!state.student) return;
    pomoLastLocalWrite = Date.now();
    try { localStorage.setItem(POMO_LAST_WRITE_KEY, String(pomoLastLocalWrite)); } catch (e) { /* in-memory only */ }
    if (payload.running || (payload.secondsLeft > 0 && payload.secondsLeft < payload.totalSeconds)) startOwnerPoll();
    // A finished phase whose credit claim hasn't reached the server yet
    // (e.g. the wifi dropped right as it ended): writing the next phase
    // now would replace the server's record of the finished one, and the
    // claim would then be rejected. Hold this write; flushPomoClaims()
    // sends the claim first, then re-syncs the current state.
    if (hasPendingPomoClaims()) { pomoSyncHeld = true; flushPomoClaims(); return; }
    var body = JSON.stringify({
      email: state.student.email,
      mode: payload.mode,
      running: payload.running,
      secondsLeft: payload.secondsLeft,
      totalSeconds: payload.totalSeconds,
      phaseEndAt: payload.phaseEndAt,
      completedSessions: payload.completedSessions,
      deviceToken: getPomoServerToken(), deviceKind: pomoDeviceKind(),
      // This device's clock, so the server can correct for a fast/slow
      // device clock when comparing phaseEndAt (see clockSkewMs).
      clientNow: Date.now(),
    });
    function attempt(retriesLeft) {
      pomoWritesInFlight++;
      var settled = false;
      function done() { if (settled) return; settled = true; pomoWritesInFlight = Math.max(0, pomoWritesInFlight - 1); pomoLastWriteDone = Date.now(); }
      api('/pomo-active', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body })
        .then(function (r) {
          done();
          // The server may date this phase later than we do (it resets the
          // start when an earlier write from this device was ignored or
          // overwritten by another tab/device). Adopt the later start so we
          // never claim before the server will accept it (pomoPhaseRanFully).
          if (r && r.ignored === 'another device owns the active session' && r.owner && !isPomoFollower()) { pomoOnOtherDevice(r.owner); return; }
          if (!r || r.phaseAgeMs == null || r.ignored) return;
          if (pomo.phaseEndAt !== payload.phaseEndAt || pomo.mode !== payload.mode) return;
          var serverStart = Date.now() - r.phaseAgeMs;
          if (!pomo.phaseStartedAt || serverStart > pomo.phaseStartedAt) {
            pomo.phaseStartedAt = serverStart;
            savePomoActiveLocalOnly();
          }
        })
        .catch(function () {
          done();
          if (retriesLeft > 0) setTimeout(function () { attempt(retriesLeft - 1); }, 800);
        });
    }
    attempt(2);
  }

  // Fired on a real tab close/navigate-away, INCLUDING a plain page reload
  // (pagehide fires for all of these, not just backgrounding — unlike
  // visibilitychange). Originally only guarded a still-`pomo.running`
  // session (closing mid-session used to leave pomo_active_session exactly
  // as it was at the last normal savePomoActiveState() call, so is_live —
  // see fetchLiveStatusByEmail — stayed true off a now-stale phase_end_at
  // until that phase's original end time arrived), but that same gap
  // turned out to apply just as easily to a session that had *just been
  // paused*: pomoToggleRun's Pause branch calls savePomoActiveState(),
  // whose remote half is a plain fetch() with no keepalive — a refresh a
  // few seconds later can cancel that in-flight request before it ever
  // reaches the server, so the server's last-known row silently stays
  // whatever it was before the pause (e.g. still running, from Start).
  // The next page load's cross-device reconciliation (loadMonth) then has
  // nothing wrong to protect against on its own terms — it correctly
  // prefers a genuinely newer local timestamp, but "newer" doesn't help
  // when the server was simply never told about the pause at all, only
  // ever saw the running row from before it. So this beacon isn't gated
  // to only-while-running any more — it fires on every teardown and
  // always forces running:false (real state already IS false once
  // paused; while genuinely running, this is the same deliberate
  // "treat an abandoned tab as no longer live" override as before,
  // hence hardcoded rather than reading pomo.running). sendBeacon (not
  // fetch) is required here: it's the one API actually guaranteed to
  // deliver during page teardown, immune to the exact race that can
  // silently drop a plain fetch(). Best-effort only — a crash, force-
  // quit, or lost network still can't be caught this way, only a
  // genuine close/navigate. Still gated on pomoStateKnown, not just
  // state.student — see that flag's own comment: without it, a device
  // that's never touched the Pomodoro widget locally (so `pomo` still
  // holds its untouched module-load defaults) navigated away from before
  // loadMonth's cross-device reconciliation resolves would send a beacon
  // built from those defaults, wrongly overwriting a real session that's
  // actually running on a different device.
  function sendPomoStoppedBeacon() {
    if (!state.student || !pomoStateKnown || typeof navigator.sendBeacon !== 'function') return;
    if (isPomoFollower()) return; // another tab drives this session (see isPomoFollower)
    // Same reason as savePomoActiveRemote's hold: don't overwrite the
    // finished phase a pending claim still needs. Its end time has passed,
    // so the server already shows this student as not live.
    if (hasPendingPomoClaims()) return;
    // Not running and nothing changed here lately: the server already has
    // this device's last change, and resending it would overwrite anything
    // done since on another device (2026-11-22: a reload put an old paused
    // time back over a Reset made on another laptop). A pause pressed just
    // before the reload is still resent, which is what this beacon is for.
    if (!pomo.running && Date.now() - lastDeviceWrite() > 30000) return;
    // Real bug, confirmed against production: this used to read
    // pomo.completedSessions directly, but this is the one write path
    // pomoResetSessionsIfNewDay (see its own comment) was never wired
    // into — updatePomoDisplay/pomoAdvance only reset it while the timer
    // is actively ticking or actually completes a phase, neither of which
    // happens for a tab that's sitting paused/idle across a real midnight
    // with no interaction. The FIRST thing such a tab does the next day is
    // often this beacon (a CLIENT_VERSION-bump reload, a tab close, a
    // navigation) — firing with yesterday's still-unreset count, but a
    // brand-new "today" updated_at. That poisons the next restore:
    // pomoSavedIsFromToday (see there) only checks the blob's OWN
    // timestamp, so a stale count re-dated to today by this beacon reads
    // as legitimately today's and survives the Math.max merge, then any
    // real completions that day stack on top of it instead of starting
    // from 0. Confirmed directly: a real student's server row showed 15
    // (12 stale + 3 genuinely completed that day) against a true daily
    // count of 3. Calling the same reset here closes the one path that
    // bypassed it.
    pomoResetSessionsIfNewDay();
    var body = JSON.stringify({
      email: state.student.email,
      mode: pomo.mode,
      running: false,
      secondsLeft: pomo.secondsLeft,
      totalSeconds: pomo.totalSeconds,
      phaseEndAt: pomo.phaseEndAt,
      completedSessions: pomo.completedSessions,
      // Identifies this tab, so the server can ignore the beacon if another
      // tab/device owns the running session (see pomo-active.js).
      deviceToken: getPomoServerToken(), deviceKind: pomoDeviceKind(),
      clientNow: Date.now(),
    });
    navigator.sendBeacon('/api/pomo-active', new Blob([body], { type: 'application/json' }));
  }

  // Notifications are mandatory to use the Focus Timer at all (not just an
  // opt-in extra) — mainly a Safari fallback: WebKit blocks a webpage from
  // starting *new* audio from an unattended timer (only audio started
  // synchronously inside a real click/tap is allowed), so the chime alone
  // is unreliable there no matter how the AudioContext is managed. A
  // Notification isn't subject to that same audio-autoplay rule, so
  // requiring it up front guarantees every student actually gets alerted
  // when a phase ends, not just the ones who happen to have the tab
  // focused. renderPomodoro() gates the whole card on this — no Start
  // button exists at all until it returns 'granted'. Deliberately no
  // "unsupported browser" exception: a browser with no Notification API at
  // all (e.g. iOS Safari outside an installed home-screen app) simply
  // can't use the Focus Timer, by explicit choice, not oversight.
  function pomoNotifyState() {
    if (typeof Notification === 'undefined') return 'unsupported';
    return Notification.permission; // 'default' | 'denied' | 'granted'
  }

  // Created lazily, only inside a real click handler (see pomoToggleRun) —
  // browsers auto-suspend an AudioContext instantiated outside a genuine
  // user gesture, and a chime fired later from setInterval doesn't count as
  // one, so a fresh `new AudioContext()` per tick silently never plays.
  // Reusing one context created at Start-click time and resuming it avoids
  // that.
  var pomoAudioCtx = null;

  var pomo = {
    mode: 'work', // 'work' | 'break'
    secondsLeft: pomoSettings.work * 60,
    totalSeconds: pomoSettings.work * 60,
    running: false,
    timerId: null,
    completedSessions: 0,
    // Which calendar day completedSessions is currently counting for — see
    // pomoResetSessionsIfNewDay's own comment for why this exists
    // alongside (not instead of) pomoSavedIsFromToday's restore-time check.
    completedSessionsDate: todayIso(),
    // Wall-clock deadline (Date.now() + secondsLeft*1000) set whenever the
    // timer starts/resumes. pomoTick derives secondsLeft from this rather
    // than decrementing per-tick, because background tabs get their
    // setInterval throttled (Chrome clamps a hidden tab's timers to ~once/
    // minute after it's been backgrounded a while) — a pure decrement would
    // silently fall behind real elapsed time whenever the student switches
    // tabs. Deriving from a deadline means whatever tick eventually does
    // fire always reports the true remaining time.
    phaseEndAt: null,
  };

  var app = document.getElementById('app');
  var state = {
    student: null,
    // Which batch's schedule a GUEST (no student yet) is currently
    // previewing via the batch dropdown. Locked in for real the moment a
    // guest's first tick/Start triggers registration (see
    // renderRegisterForm) — that's what actually assigns their batch,
    // not this preview state itself. Unused once state.student exists —
    // see scoutBatch below for the registered-student equivalent.
    // Default batch for a visitor with no account: the original batch until
    // the "120 Days - 70 Marks" program starts (the day GATE is exactly 120
    // days away, its Day 0: 2026-10-09 for the 2027-02-06 exam), then that
    // one (direct request: "the day the count up for the 120 days batch
    // starts, that should be the default view"). Tied to daysTillExam(), the
    // same counter its Day X badge uses, so the two switch on the same day.
    // Only the default: the dropdown and ?batch= still pick either. A
    // registered student always sees their own batch regardless.
    // Moved up to 2026-10-07 (two days before Day 0) on direct request: "make
    // 120 Days - 70 Marks the default batch from today", so it's now simply
    // always the default for a visitor without an account.
    previewBatch: batchConfig.guestDefault || 'D',
    previewChosen: false, // set once the visitor picks a batch themselves (dropdown or ?batch=)
    // Which batch's schedule a REGISTERED student is currently scouting
    // — null (meaning "their own real batch", see effectiveScoutBatch())
    // until they actually pick something different in the dropdown.
    // Purely a display/fetch choice, never touches state.student.batch —
    // see effectiveScoutBatch's own comment for the full reasoning.
    scoutBatch: null,
    stale: false, // true while the page is drawn from the local tracker-data cache (see readTrackerCache)
    staleError: null, // set if the fresh request failed while a cached view is showing
    focusReturnMonth: null, // the month being browsed before Focus Mode switched to the current one (see enterFocus); restored on exit
    // Set only once a registered student clicks "switch for real" in
    // renderBatchScoutBanner (never by the dropdown itself) — renders
    // the "this will delete your progress" warning until they Confirm or
    // Cancel (see renderBatchMigrationWarning). null the rest of the time.
    pendingBatchMigration: null,
    batchMigrationError: null, // set only if a /migrate-batch call actually fails — cleared on any fresh pick or Cancel
    // Restores whichever month the student last viewed (see
    // MONTH_STORAGE_KEY above) instead of always defaulting to the
    // current real month — clamped to SCHEDULE_START_MONTH so a stale
    // stored value from before the schedule existed can't land on a
    // month with no content at all.
    month: (function () {
      var stored = loadStoredMonth();
      return stored && stored >= SCHEDULE_START_MONTH ? stored : currentMonthStr();
    })(),
    days: [], // [{ date, tasks: [{subject, task_text, position, completed}] }]
    latestScheduledMonth: null, // 'YYYY-MM' with any schedule data at all, from schedule.js — caps month-nav's "next" arrow
    lastWeekLeaders: [], // [{ display_name, total_minutes, is_me }] — top 5 by focus minutes last week, shown outside Focus Mode
    lastWeekViewerRank: null, // { rank, total_minutes } — set only when the viewer isn't in that top 5
    todayLeaders: [], // [{ display_name, total_minutes, is_me }] — top 5 by focus minutes today, shown in Focus Mode
    todayViewerRank: null, // { rank, total_minutes } — set only when the viewer isn't in today's top 10
    hourlyActivity: [], // [{ hour, session_count, total_minutes }] x24 — batch-wide, shown beside the Today checklist
    liveCount: 0, // students in a live session right now — updated via applyLiveCountUpdate, piggybacked on the leaderboard/champions polls
    liveCountMax: 0, // highest concurrent live count ever observed — server-tracked, see live_count_stats in schema.sql
    streak: null,
    subjectProgress: [], // [{ subject, done, total }] — global, independent of viewed month
    expanded: new Set(), // dates whose day-card is open, non-native accordion
    collapsedWeeks: new Set(), // week keys (Monday date) currently collapsed
    initializedWeeks: new Set(), // week keys already given their one-time default collapse state
    // Starts false on every fresh visit/navigation — a real browser reload
    // while already in Focus Mode is the one case that restores it (see
    // FOCUS_ACTIVE_KEY / init() below), not this initial value.
    focus: false,
    leaderboard: [], // [{ display_name, total_minutes, total_sessions }] — Focus Mode only
    viewerRank: null, // { rank, total_minutes, total_sessions } — set only when the viewer is logged in but didn't make the top 20
    viewerAbout: null, // { text, canChange } — the viewer's own leaderboard About (see set-about.js), from the weekly leaderboard poll; null until first fetched
    renaming: false, // showing the inline rename form in place of the name + Rename/Not you? line
    renameError: null,
    renameLimitMessage: null, // set instead of opening the rename form when voluntary_rename_count/month (in state.student, from the cookie) show this month's 3 are already used
    pomoBlockedReason: null, // null | 'denied' | 'unsupported' — set when Start needed notification permission and didn't get it
    // See record_malpractice_incident in schema.sql / fetchMalpracticeStatus
    // in tracker-data.js — null for a guest (no account to flag),
    // otherwise { incidentCount, frozenUntil, warningAckCount }. Drives
    // renderPomoMalpracticeGateHtml/pomoMalpracticeWarningActive.
    malpractice: null,
    // See needs_rename in schema.sql — an admin flag ("please use a
    // proper username") that blocks starting a new Focus session until
    // the student renames themselves. Always false for a guest, same
    // reasoning as malpractice above. Drives pomoGateState.
    needsRename: false,
    pomoRenameGateError: null, // error text from a failed submit of the rename-gate's own form (renderPomoRenameGateHtml)
    gateTriesLeft: null, // real attempts left this month on the gated-resolution cap (see rename.js's GATE_CHECK_LIMIT) — null until the initial tracker-data fetch sets it, so the hint doesn't show a wrong number for a flash before that
  };

  // Set when a signed-out visitor tries to check a task — captured so
  // registration can complete it automatically instead of the tick being
  // silently dropped once they're signed in.
  var pendingTask = null;

  // Same idea, for a guest clicking Start inside Focus Mode — captured so
  // registration can drop them straight into a running session afterward
  // instead of leaving them back at an idle timer they have to click
  // Start on a second time. Guests can freely enter Focus Mode and look
  // around now (see goToFocusMode) — this only gates the one action that
  // actually needs an identity: starting a real, creditable session (see
  // pomoToggleRun). Used to gate entering Focus Mode at all (hence the
  // name) before that changed.
  var pendingPomoStart = false;
  // Set after a guest signs up from the Start button: Start has to be
  // pressed once more, so say so right under it (2026-11-20).
  var pomoJustSignedUp = false;

  // No cookie just means browsing as a guest, not "show the login screen" —
  // the schedule itself (schedule.js) needs no email, so anyone can view and
  // navigate the roadmap. Only actions tied to a specific student (ticking a
  // task) require signing in, prompted at the point of that action.
  // Applies a saved { mode, running, secondsLeft, totalSeconds, phaseEndAt,
  // completedSessions } blob to the live pomo object and, if it was
  // running, (re)starts the interval — shared by two callers: the
  // synchronous localStorage restore at init() (instant, same-device,
  // works for guests too since it needs no server round-trip) and the
  // async cross-device reconciliation once tracker-data resolves (see
  // loadMonth) for a session that was started on a different browser/
  // device. Deliberately restarts the interval right here regardless of
  // whether Focus Mode happens to be open — so the timer keeps counting
  // down, completing phases, and crediting sessions in the background
  // exactly as if nothing had happened; Focus Mode just displays whatever
  // it finds whenever it's next opened. One limitation that can't be
  // worked around: the chime needs a fresh user gesture to unlock audio
  // (see ensurePomoAudioCtx), which neither a page load nor a background
  // sync provides, so a phase that completes before the next click will
  // only notify, not chime — the notification is what's mandatory instead.
  // Real bug, reported directly (session dots still showing yesterday's
  // count after midnight): `saved` here can be either a localStorage blob
  // (savedAt, an epoch-ms number) or a cross-device sync object from the
  // server (updatedAt, an ISO string) — neither timestamp was ever
  // checked before folding saved.completedSessions into the Math.max
  // below, so a session tally saved right before midnight kept winning
  // the merge forever afterward, since Math.max can only ratchet a number
  // up, never back down to 0 for a genuinely new day. Only
  // completedSessions is date-scoped this way — mode/running/phaseEndAt
  // deliberately are NOT, since an actual active phase can legitimately
  // span midnight (a late-night session shouldn't get killed just because
  // the calendar date ticked over) and restores correctly regardless of
  // which day it started on.
  // Purely a corrupted-data detector, not a real feature limit — see its
  // one use in applyPomoActiveState below. Generous on purpose: even an
  // extremely dedicated student running back-to-back short sessions for
  // every waking hour couldn't plausibly clear this in one real day, so
  // anything above it is treated as leftover cross-day accumulation from
  // before pomoResetSessionsIfNewDay existed, not a real count to trust.
  var POMO_SESSIONS_SANITY_CAP = 60;

  function pomoSavedIsFromToday(saved) {
    var ms = saved.savedAt != null ? saved.savedAt : (saved.updatedAt ? parseUtcTimestamp(saved.updatedAt).getTime() : null);
    if (ms == null) return true; // no timestamp on this blob — preserve prior (pre-fix) behavior rather than guess
    var d = new Date(ms);
    return (d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())) === todayIso();
  }

  function applyPomoActiveState(saved) {
    if (!saved) return;
    if (pomo.timerId) clearTimeout(pomo.timerId);
    pomo.mode = saved.mode;
    pomo.totalSeconds = saved.totalSeconds;
    // Math.max, not a straight overwrite — the cross-device reconciliation
    // call can run after this device has already advanced further (e.g.
    // completed another session while the sync from elsewhere was still in
    // flight), and a lower count from that stale response shouldn't erase
    // progress this device already knows really happened. But only when
    // `saved` is genuinely from today — see pomoSavedIsFromToday above.
    var savedCompletedSessions = pomoSavedIsFromToday(saved) ? (saved.completedSessions || 0) : 0;
    // A real, separate gap pomoSavedIsFromToday alone can't catch: a tab
    // that's continuously active across many real days (never reloading,
    // so this restore never ran to reset it) kept re-saving with a fresh
    // "saved today" timestamp on every real completion — confirmed
    // directly against production, where one student's completed_sessions
    // reached 1033 and kept climbing. pomoResetSessionsIfNewDay (see its
    // own comment) fixes this going forward for an active tab, but a blob
    // written by the OLD, pre-fix code can still carry an already-
    // corrupted large count with a perfectly legitimate "today" timestamp
    // the very first time it's restored under the fix — no real single
    // day produces anywhere close to this many sessions, so treat an
    // implausibly large value as corrupted historical data regardless of
    // its own timestamp, rather than trusting it once more and only
    // self-correcting at the next actual midnight.
    if (savedCompletedSessions > POMO_SESSIONS_SANITY_CAP) savedCompletedSessions = 0;
    pomo.completedSessions = Math.max(pomo.completedSessions, savedCompletedSessions);
    pomo.completedSessionsDate = todayIso();
    // When this phase really started, for pomoPhaseRanFully: the local
    // blob carries it as a timestamp, server state (another device) as an
    // age. Anything older that carries neither starts its clock now rather
    // than assuming it ran normally: that assumption is exactly how a
    // month-old saved timer, restored and re-announced, produced an instant
    // claim and a false malpractice incident (Vivek Pradhan, 2026-09-25).
    // At worst one legacy phase goes uncredited.
    pomo.phaseStartedAt = saved.phaseStartedAt
      || (saved.phaseStartedAgeMs != null ? Date.now() - saved.phaseStartedAgeMs : Date.now());
    if (saved.running) {
      pomo.phaseEndAt = saved.phaseEndAt;
      pomo.running = true;
      // Catches up immediately if time already ran out while away — pomoTick
      // is self-scheduling now (see there), so it handles queuing its own
      // next tick internally regardless of how long the catch-up takes.
      pomoTick();
    } else {
      pomo.secondsLeft = saved.secondsLeft;
      pomo.running = false;
    }
    // Real bug, caught before shipping: without this, adopting a session
    // from the server (see loadMonth's reconciliation) updated the live
    // `pomo` object and the on-screen display for this page view only —
    // nothing actually persisted it back to localStorage, so a same-device
    // reload right after found nothing locally and flickered back to a
    // blank/default state until the network reconciliation ran again. This
    // also correctly bumps pomoStateAsOf to now regardless of which
    // caller this is — for the local-restore-from-localStorage path
    // that's a harmless no-op re-save of identical data; for the
    // cross-device path it's what makes this device the freshest known
    // copy going forward.
    // A follower tab (see isPomoFollower) only mirrors: it must not write
    // the shared localStorage state, or a slightly stale copy could
    // overwrite the driving tab's.
    if (isPomoFollower()) { pomoStateAsOf = saved.savedAt || Date.now(); pomoStateKnown = true; }
    else savePomoActiveLocalOnly();
    updatePomoDisplay();
  }

  function restorePomoActiveState() {
    var saved = loadPomoActiveState();
    applyPomoActiveState(saved);
    // A reload's pagehide beacon told the server this session stopped; if it
    // is in fact still running here, say so again, so the server's record
    // (live dot, and the session the completion is checked against) matches.
    // From a tab that doesn't own the session, the server ignores this.
    if (saved && saved.running && state.student && !isPomoFollower()) savePomoActiveRemote(buildPomoActivePayload());
  }

  // Focus Mode is intentionally NOT restored on a fresh visit or a real
  // navigation (typing the URL, clicking "Progress Tracker" in the nav,
  // even to this exact same page) — those should always land on the main
  // checklist. The one exception a student actually wants is refreshing
  // the page while already inside Focus Mode (F5/Cmd+R) — they're
  // mid-session, not starting fresh.
  //
  // history.state alone can't tell these apart: Chromium reuses/preserves
  // the current session-history entry (and its pushState'd state) not just
  // for an actual reload, but also for a fresh navigation to the exact
  // same URL — confirmed empirically, not assumed. The Navigation Timing
  // API's entry type is the one signal that's specific to the real reload
  // action (F5/Cmd+R/the reload button) versus any other navigation cause,
  // so that's paired with a small localStorage flag (set/cleared wherever
  // state.focus actually changes — see enterFocus/exitFocus/popstate below)
  // to know *whether* a reload should restore Focus Mode at all.
  var FOCUS_ACTIVE_KEY = 'taai_focus_active';
  function saveFocusActive(active) {
    try {
      if (active) localStorage.setItem(FOCUS_ACTIVE_KEY, '1');
      else localStorage.removeItem(FOCUS_ACTIVE_KEY);
    } catch (e) { /* localStorage unavailable — reload just won't restore Focus Mode, not critical */ }
  }
  function loadFocusActive() {
    try { return localStorage.getItem(FOCUS_ACTIVE_KEY) === '1'; } catch (e) { return false; }
  }
  function wasHardReload() {
    try {
      var nav = performance.getEntriesByType('navigation')[0];
      return !!nav && nav.type === 'reload';
    } catch (e) { return false; }
  }

  // ?batch=D (e.g. the "120 Days - 70 Marks" button on the courses page)
  // lands straight on that batch's schedule: a guest previews it, a
  // registered student on a different batch scouts it (never switches;
  // see renderBatchScoutBanner). Stripped from the URL afterwards so a
  // later reload doesn't keep re-applying it over the student's own choice.
  var pendingUrlBatch = null;
  function applyBatchFromUrl() {
    var m = /[?&]batch=([^&#]+)/.exec(location.search);
    if (!m) return;
    var batch = decodeURIComponent(m[1]).toUpperCase();
    // A guest previews that batch; a signed-in student from another batch
    // lands in a read-only preview of it (e.g. a Batch C student tapping
    // "View the roadmap" on the courses page, ?batch=D). Opening the page
    // without the parameter always lands a student on their own batch.
    // A batch this browser doesn't know yet (new or hidden, list not loaded
    // yet) is applied once the batch list arrives with tracker-data.
    if (!batchKnown(batch) && /^[A-Z]$/.test(batch)) pendingUrlBatch = batch;
    if (batchKnown(batch)) {
      if (!state.student) { state.previewBatch = batch; state.previewChosen = true; }
      else if (batch !== state.student.batch) state.scoutBatch = batch;
    }
    try {
      var clean = location.pathname + location.search.replace(/([?&])batch=[^&#]*&?/, '$1').replace(/[?&]$/, '') + location.hash;
      history.replaceState(history.state, '', clean);
    } catch (e) { /* non-critical */ }
  }

  // ── Vice City night background (2026-11-19, on until told otherwise) ──
  // "a GTA VI theme for the pomodoro background only for today, everything
  // dark": a dim neon-sunset horizon, palm silhouettes and a city skyline
  // behind the Pomodoro card and the fullscreen timer. Our own drawing, no
  // game logos or artwork.
  // Was 19 Nov only; kept on until told otherwise (2026-11-19: "don't auto
  // change the background after tonight, do it when I tell you"). Set to
  // false (and bump CLIENT_VERSION) to switch it off.
  var VICE_NIGHT = true;
  if (VICE_NIGHT) document.documentElement.classList.add('vice-night');
  function vicePalmSvg(cls) {
    var leaves = [-168, -140, -112, -80, -48, -18, 12, 160].map(function (a) {
      return '<path transform="translate(112 94) rotate(' + a + ')" d="M0 0 Q 40 -24 96 -2 Q 74 -4 62 6 Q 42 -6 0 7 Z"/>';
    }).join('');
    return '<svg class="vice-palm ' + cls + '" viewBox="0 0 220 320" aria-hidden="true">' +
      '<path d="M98 320 C 100 236, 116 170, 108 96 L 117 96 C 126 172, 110 236, 110 320 Z"/>' + leaves + '</svg>';
  }
  // Skyline (redrawn 2026-11-27, "can the buildings look better?"): a hazy
  // back row for depth, then front buildings with varied rooftops (setbacks,
  // antennas with a red light, water tanks, spires, slanted tops), a thin pink
  // rim where the sky glow catches the roofs, and windows lit in clusters of
  // floors in warm and a few neon tints. Fixed numbers, so it's the same on
  // every load. Nothing animates.
  function viceSkylineSvg() {
    var H = 160, back = '', front = '', rim = '', win = '', red = '';
    // back row: taller, lighter, no detail
    var bh = [96, 128, 84, 142, 110, 92, 150, 104, 120, 88, 136, 98, 116, 146, 90, 124, 102, 132];
    var x = -10;
    bh.forEach(function (h, i) {
      var w = 52 + (i * 13) % 30;
      back += '<rect x="' + x + '" y="' + (H - h) + '" width="' + w + '" height="' + h + '"/>';
      if (i % 4 === 1) back += '<rect x="' + (x + w / 2 - 1) + '" y="' + (H - h - 14) + '" width="2" height="14"/>';
      x += w - 6;
    });
    var backW = x;
    // front row: [height, width, roof] roof: 0 flat+parapet, 1 setback, 2 antenna, 3 water tank, 4 spire, 5 slant
    var fr = [[44, 40, 0], [70, 34, 2], [52, 46, 3], [96, 38, 1], [58, 44, 0], [118, 36, 4], [74, 48, 5], [50, 40, 3], [104, 42, 1],
              [66, 36, 2], [132, 40, 4], [60, 50, 0], [86, 38, 3], [46, 44, 5], [112, 40, 2], [70, 46, 1], [54, 38, 0], [98, 44, 4],
              [76, 40, 3], [44, 36, 5], [122, 42, 1], [62, 46, 2], [88, 40, 0], [56, 38, 3]];
    x = 0;
    fr.forEach(function (f, i) {
      var h = f[0], w = f[1], r = f[2], top = H - h;
      var body = '<rect x="' + x + '" y="' + top + '" width="' + w + '" height="' + h + '"/>';
      var roofTop = top;
      if (r === 0) { body += '<rect x="' + (x - 2) + '" y="' + (top - 3) + '" width="' + (w + 4) + '" height="3"/>'; roofTop = top - 3; }
      if (r === 1) { body += '<rect x="' + (x + w * 0.2) + '" y="' + (top - 16) + '" width="' + (w * 0.6) + '" height="16"/><rect x="' + (x + w * 0.35) + '" y="' + (top - 26) + '" width="' + (w * 0.3) + '" height="10"/>'; roofTop = top - 26; }
      if (r === 2) { body += '<rect x="' + (x + w * 0.62) + '" y="' + (top - 22) + '" width="2" height="22"/>'; red += '<circle cx="' + (x + w * 0.62 + 1) + '" cy="' + (top - 23) + '" r="1.6"/>'; }
      if (r === 3) { body += '<rect x="' + (x + w * 0.18) + '" y="' + (top - 11) + '" width="11" height="8" rx="2"/><rect x="' + (x + w * 0.18 + 2) + '" y="' + (top - 3) + '" width="1.5" height="3"/><rect x="' + (x + w * 0.18 + 7.5) + '" y="' + (top - 3) + '" width="1.5" height="3"/>'; }
      if (r === 4) { body += '<polygon points="' + (x + w * 0.3) + ',' + top + ' ' + (x + w * 0.5) + ',' + (top - 30) + ' ' + (x + w * 0.7) + ',' + top + '"/><rect x="' + (x + w * 0.5 - 0.75) + '" y="' + (top - 40) + '" width="1.5" height="10"/>'; red += '<circle cx="' + (x + w * 0.5) + '" cy="' + (top - 41) + '" r="1.6"/>'; roofTop = top - 30; }
      if (r === 5) { body = '<polygon points="' + x + ',' + H + ' ' + x + ',' + (top + 10) + ' ' + (x + w) + ',' + top + ' ' + (x + w) + ',' + H + '"/>'; }
      front += body;
      // pink rim on the main roof line (the sky glow from behind)
      rim += r === 5 ? '<line x1="' + x + '" y1="' + (top + 10) + '" x2="' + (x + w) + '" y2="' + top + '"/>' : '<line x1="' + x + '" y1="' + top + '" x2="' + (x + w) + '" y2="' + top + '"/>';
      // windows: a few lit floors per building, mostly warm, some neon
      for (var yy = top + 8, floor = 0; yy < H - 8; yy += 9, floor++) {
        var litFloor = ((floor * 5 + i * 3) % 7) < 2;
        for (var xx = x + 5, col = 0; xx < x + w - 6; xx += 7, col++) {
          var on = litFloor ? ((col + floor + i) % 3 !== 0) : (((xx * 7 + yy * 3 + i) % 23) === 0);
          if (!on) continue;
          var tint = ((i + floor + col) % 13 === 0) ? 'vs-wc' : ((i + col) % 11 === 0) ? 'vs-wp' : 'vs-ww';
          win += '<rect class="' + tint + '" x="' + xx + '" y="' + yy + '" width="3" height="3.5"/>';
        }
      }
      x += w + 3;
    });
    var W = Math.max(x, backW);
    return '<svg class="vice-skyline" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" aria-hidden="true">' +
      '<defs><linearGradient id="vs-backg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2a1745"/><stop offset="1" stop-color="#160b28"/></linearGradient>' +
      '<linearGradient id="vs-frontg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#140a24"/><stop offset="1" stop-color="#06020d"/></linearGradient></defs>' +
      '<g class="vs-back" fill="url(#vs-backg)">' + back + '</g>' +
      '<g class="vs-b" fill="url(#vs-frontg)">' + front + '</g>' +
      '<g class="vs-rim">' + rim + '</g>' +
      '<g class="vs-w">' + win + '</g><g class="vs-red">' + red + '</g></svg>';
  }
  function viceSceneHtml() {
    if (!VICE_NIGHT) return '';
    return '<div class="vice-scene" aria-hidden="true"><div class="vice-glow"></div>' + viceSkylineSvg() +
      viceTowerHtml() + '<div class="vice-edge"></div><div class="vice-road"></div>' + viceFlamingoSvg() + viceCarHtml('b') + viceCarHtml('a') +
      vicePalmSvg('vice-palm--l') + vicePalmSvg('vice-palm--r') + '</div>';
  }
  // Small nods (2026-11-19, "add some subtle references"): a neon sign, a
  // flamingo by the palm, a car crossing the skyline now and then, and a
  // "Mission passed" toast when a focus session completes. Our own drawing.
  function viceFlamingoSvg() {
    return '<svg class="vice-flamingo" viewBox="0 0 60 100" aria-hidden="true">' +
      '<path d="M30 8c6 0 9 5 7 10l-6 10c-2 4 0 7 4 9 9 4 13 12 9 20-3 6-10 8-17 7l-1 26h-2l1-26c-6-1-10-6-8-12 2-5 7-7 12-8 4-1 5-4 3-7l-5-8c-3-5-1-11 5-11z" />' +
      '<path d="M37 18l9 2-8 3z"/></svg>';
  }
  // A low sports car with a pink underglow, headlight beam and a tail-light
  // trail; 'a' drives left to right in front, 'b' right to left behind it.
  function viceCarHtml(which) {
    // Side-view cars drawn driving right; three body shapes (1 wedge coupe,
    // 2 muscle car, 3 open-top roadster) share the wheels and lights. Each pass
    // picks a shape, a colour scheme and a direction (viceCarsTick).
    var arch = 'L172 43 A16 16 0 0 0 140 43 L68 43 A16 16 0 0 0 36 43';
    return '<span class="vice-car vice-car--' + which + '" data-shape="1"><span class="vc-trail"></span><span class="vc-glow"></span><span class="vc-beam"></span>' +
      '<svg viewBox="0 0 200 52" aria-hidden="true">' +
      '<g class="vc-shape vc-shape--1">' +
        '<path class="vc-body" d="M6 40 L6 31 Q8 27 16 26 L50 24 Q62 13 80 11 L120 11 Q133 12 143 21 L182 25 Q195 27 196 33 L196 40 Q196 43 192 43 ' + arch + ' L10 43 Q6 43 6 40 Z"/>' +
        '<path class="vc-rim" d="M16 26 L50 24 Q62 13 80 11 L120 11 Q133 12 143 21 L182 25 Q195 27 196 33"/>' +
        '<path class="vc-glass" d="M66 14 L118 14 Q128 15 136 22 L58 24 Z"/>' +
        '<path class="vc-pillar" d="M101 14 L99 23.5"/>' +
        '<path class="vc-strake" d="M58 31 L118 30 M60 34 L116 33.2"/>' +
        '<path class="vc-body" d="M4 22 L24 22 L24 25 L6 25 Z"/>' +
      '</g>' +
      '<g class="vc-shape vc-shape--2">' +
        '<path class="vc-body" d="M4 40 L4 29 Q5 25 12 24 L58 23 Q68 13 84 12 L116 12 Q127 13 134 22 L188 25 Q197 26 197 32 L197 40 Q197 43 193 43 ' + arch + ' L8 43 Q4 43 4 40 Z"/>' +
        '<path class="vc-rim" d="M12 24 L58 23 Q68 13 84 12 L116 12 Q127 13 134 22 L188 25 Q197 26 197 32"/>' +
        '<path class="vc-glass" d="M70 15 L114 15 Q122 16 128 22.5 L62 23.5 Z"/>' +
        '<path class="vc-pillar" d="M96 15 L95 23"/>' +
        '<path class="vc-strake" d="M8 34 L192 33.5"/>' +
        '<path class="vc-body" d="M150 22 L168 23.5 L166 25.5 L150 24.5 Z"/>' +
      '</g>' +
      '<g class="vc-shape vc-shape--3">' +
        '<path class="vc-body" d="M6 40 L6 31 Q8 26 20 25 L84 25.5 Q88 27 92 27 L122 27 L182 26 Q195 28 196 33 L196 40 Q196 43 192 43 ' + arch + ' L10 43 Q6 43 6 40 Z"/>' +
        '<path class="vc-rim" d="M20 25 L84 25.5 Q88 27 92 27 L122 27 L182 26 Q195 28 196 33"/>' +
        '<path class="vc-body" d="M85 27 Q85 20.5 89.5 20.5 Q92 20.5 92 23 L92 27 Z"/>' +
        '<path class="vc-glass" d="M119 27 L127.5 16.5 L131 16.5 L124 27 Z"/>' +
        '<circle class="vc-body" cx="101" cy="20" r="4.4"/><path class="vc-body" d="M95.5 27 Q96.5 23 101 23 Q105.5 23 106.5 27 Z"/>' +
        '<path class="vc-strake" d="M30 33 L170 32.5"/>' +
      '</g>' +
      '<g class="vc-wheel"><circle cx="52" cy="43" r="11"/><circle class="vc-rimc" cx="52" cy="43" r="6.5"/><circle class="vc-hub" cx="52" cy="43" r="1.6"/></g>' +
      '<g class="vc-wheel"><circle cx="156" cy="43" r="11"/><circle class="vc-rimc" cx="156" cy="43" r="6.5"/><circle class="vc-hub" cx="156" cy="43" r="1.6"/></g>' +
      '<rect class="vc-tail" x="6" y="29" width="7" height="3.5" rx="1"/><rect class="vc-head" x="189" y="31" width="7" height="3" rx="1"/>' +
      '</svg></span>';
  }
  // Night colour schemes for the cars: paint, rim light, window tint, underglow.
  var VICE_CAR_LOOKS = [
    ['#07030d', 'rgba(255,122,217,0.55)', 'rgba(45,226,230,0.22)', 'rgba(255,79,216,0.6)'],
    ['#05101c', 'rgba(70,225,255,0.6)', 'rgba(255,140,220,0.2)', 'rgba(45,200,255,0.55)'],
    ['#16060a', 'rgba(255,170,80,0.6)', 'rgba(150,210,255,0.22)', 'rgba(255,130,50,0.55)'],
    ['#0b0716', 'rgba(185,140,255,0.6)', 'rgba(60,230,210,0.2)', 'rgba(150,100,255,0.6)'],
    ['#06120c', 'rgba(150,255,120,0.5)', 'rgba(110,220,255,0.2)', 'rgba(110,240,90,0.45)'],
    ['#0f0f17', 'rgba(230,235,255,0.5)', 'rgba(120,170,255,0.25)', 'rgba(90,140,255,0.5)']
  ];
  // Cars drive at random moments and speeds (2026-11-19, "can't the cars'
  // entry and exit be randomized"): one check a second; a parked car waits a
  // random 4-20s, then crosses in 6.5-11s (the far one 9-14s).
  function viceRand(a, b) { return a + Math.random() * (b - a); }
  function viceCarsTick() {
    if (document.hidden) return;
    var now = Date.now();
    [].forEach.call(document.querySelectorAll('.vice-car'), function (car) {
      if (car._driving) return;
      if (!car._next) { car._next = now + viceRand(1500, 12000); return; }
      if (now < car._next) return;
      // One car on the road at a time per scene, so two cars never overlap
      // on screen and look like a crash (2026-11-19).
      var busy = car.parentNode && [].some.call(car.parentNode.querySelectorAll('.vice-car'), function (o) { return o !== car && o._driving; });
      if (busy) { car._next = now + viceRand(2000, 6000); return; }
      var w = car.parentNode ? car.parentNode.clientWidth : 0;
      if (!w || !car.animate) return;
      // Random body shape and colours every pass; direction fixed per lane (2026-11-19).
      var far = car.classList.contains('vice-car--b');
      var rtl = far; // fixed: near lane left to right, far lane right to left
      var dur = far ? viceRand(9000, 14000) : viceRand(6500, 11000);
      car.style.transform = rtl ? 'scaleX(-1)' : 'none';
      car.setAttribute('data-shape', String(1 + Math.floor(Math.random() * 3)));
      var look = VICE_CAR_LOOKS[Math.floor(Math.random() * VICE_CAR_LOOKS.length)];
      car.style.setProperty('--vc-paint', look[0]); car.style.setProperty('--vc-rimlight', look[1]);
      car.style.setProperty('--vc-tint', look[2]); car.style.setProperty('--vc-under', look[3]);
      car._driving = true;
      car.style.opacity = '1';
      var an = car.animate([{ left: (rtl ? w + 170 : -270) + 'px' }, { left: (rtl ? -250 : w + 170) + 'px' }], { duration: dur, easing: 'linear' });
      an.onfinish = an.oncancel = function () { car._driving = false; car.style.opacity = '0'; car._next = Date.now() + viceRand(4000, 20000); };
    });
  }
  // Airship in fullscreen (2026-11-19, "interfering with the focus text",
  // "can its motion be randomised"): it flies only in the free band between
  // the Start button / top 10 and the rooftops, at a random height, speed,
  // direction and gap. If a short screen leaves no room, that pass is skipped.
  function viceBlimpTick() {
    if (document.hidden) return;
    var bl = document.querySelector('#pomo-zen .vice-blimp');
    if (!bl || bl._flying || !bl.animate) return;
    var now = Date.now();
    if (!bl._next) { bl._next = now + viceRand(4000, 20000); return; }
    if (now < bl._next) return;
    var zen = document.getElementById('pomo-zen'), sky = bl.parentNode;
    var skyline = zen.querySelector('.vice-skyline');
    if (!sky || !skyline) return;
    var sr = sky.getBoundingClientRect();
    var top = 0;
    ['.pomo-zen-bottom button', '#pomo-zen-sessions', '#pomo-zen-board', '.pomo-zen-bar', '.vt-sign'].forEach(function (s) {
      var e = zen.querySelector(s); if (!e || !e.offsetParent && s !== '#pomo-zen-board') return;
      var r = e.getBoundingClientRect(); if (r.height && r.bottom > top) top = r.bottom;
    });
    var kr = skyline.getBoundingClientRect();
    // It may pass in front of the taller buildings (scenery, not text), but
    // its belly stays above mid-building height.
    var floor = kr.top + kr.height * 0.45;
    var h = bl.offsetHeight || 60;
    var lo = top + 12 - sr.top, hi = floor - h - sr.top;
    if (hi < lo) { bl._next = now + viceRand(20000, 40000); return; }
    var rtl = Math.random() < 0.5, w = sky.clientWidth;
    bl.style.top = Math.round(viceRand(lo, hi)) + 'px';
    // Mirror the drawing with an SVG attribute (not CSS: Safari puts a
    // CSS-flipped SVG text in the wrong place) and move the text to the
    // screen's mirrored centre, so it always reads normally.
    var ship = bl.querySelector('.vb-ship'), txt = bl.querySelector('.vb-text');
    if (ship) { if (rtl) ship.setAttribute('transform', 'translate(240 0) scale(-1 1)'); else ship.removeAttribute('transform'); }
    if (txt) txt.setAttribute('x', rtl ? '110' : '130');
    bl.classList.add('is-flying');
    bl._flying = true;
    var from = rtl ? w + 40 : -bl.offsetWidth - 40, to = rtl ? -bl.offsetWidth - 40 : w + 40;
    var an = bl.animate([{ left: from + 'px' }, { left: to + 'px' }], { duration: viceRand(45000, 90000), easing: 'linear' });
    an.onfinish = an.oncancel = function () { bl._flying = false; bl.classList.remove('is-flying'); bl._next = Date.now() + viceRand(15000, 60000); };
  }
  if (VICE_NIGHT && !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) setInterval(function () { viceCarsTick(); viceBlimpTick(); }, 1000);
  function viceTowerHtml() {
    return '<div class="vice-tower"><div class="vt-sign"><span>Vi<b class="vt-dead">c</b>e</span><span>Ci<b class="vt-dead vt-dead--2">t</b>y</span></div><div class="vt-legs"><i></i><i></i><i class="vt-lamp"></i><i class="vt-lamp vt-lamp--r"></i></div><div class="vt-roof"></div><div class="vt-body"></div></div>';
  }
  // Airship drifting across the fullscreen sky, drawn nose-right (it travels
  // left to right): shaded hull, tail fins, lit gondola, blinking nav lights
  // and a small ad screen with scrolling text. Our own drawing.
  function viceBlimpHtml() {
    var hull = 'M28 40 C28 23 66 14 128 14 C190 14 224 25 230 40 C224 55 190 66 128 66 C66 66 28 57 28 40 Z';
    return '<span class="vice-blimp"><svg viewBox="0 0 240 84" aria-hidden="true">' +
      '<defs>' +
        '<linearGradient id="vb-hull" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4a3168"/><stop offset=".35" stop-color="#241640"/><stop offset="1" stop-color="#0b0716"/></linearGradient>' +
        '<linearGradient id="vb-fin" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#160d28"/><stop offset="1" stop-color="#2c1c48"/></linearGradient>' +
        '<linearGradient id="vb-rim" x1="0" y1="0" x2="0" y2="1"><stop offset=".55" stop-color="#ff4fa3" stop-opacity="0"/><stop offset="1" stop-color="#ff4fa3" stop-opacity=".55"/></linearGradient>' +
        '<clipPath id="vb-clip"><path d="' + hull + '"/></clipPath>' +
      '</defs><g class="vb-ship">' +
      // tail fins (behind the hull)
      '<path d="M44 30 L14 8 L8 10 L22 34 Z" fill="url(#vb-fin)"/>' +
      '<path d="M44 50 L14 72 L8 70 L22 46 Z" fill="url(#vb-fin)"/>' +
      // gondola
      '<path d="M120 62 L156 62 L152 73 Q150 76 146 76 L128 76 Q124 76 122 73 Z" fill="#120a20"/>' +
      '<rect x="128" y="67" width="4" height="4" rx="1" fill="#ffd27a"/><rect x="136" y="67" width="4" height="4" rx="1" fill="#ffd27a" opacity=".7"/><rect x="144" y="67" width="4" height="4" rx="1" fill="#ffd27a"/>' +
      // hull, city-glow rim light, top sheen, panel seams
      '<path d="' + hull + '" fill="url(#vb-hull)"/>' +
      '<g clip-path="url(#vb-clip)">' +
        '<rect x="20" y="14" width="214" height="52" fill="url(#vb-rim)"/>' +
        '<ellipse cx="130" cy="20" rx="78" ry="4" fill="#fff" opacity=".1"/>' +
        '<path d="M70 14 Q62 40 70 66 M190 15 Q200 40 190 65" stroke="#000" stroke-opacity=".35" fill="none"/>' +
      '</g>' +
      // middle fin seen side-on
      '<path d="M48 38 L12 36 L10 40 L12 44 L48 42 Z" fill="#1d1233"/>' +
      // ad screen with scrolling text
      '<rect x="82" y="27" width="96" height="24" rx="4" fill="#07040e" stroke="#ff4fa3" stroke-opacity=".7"/>' +
      // nav lights
      '<circle cx="229" cy="40" r="2.2" class="vb-strobe"/>' +
      '<circle cx="11" cy="9" r="2" class="vb-light"/>' +
      '</g><text x="130" y="43.5" text-anchor="middle" class="vb-text">taai.live</text>' +
      '</svg></span>';
  }
  // A game-style HUD in the top right of fullscreen (2026-11-19): a 24-hour
  // clock, today's focus time in green where the money would be, a red bar
  // for the time left in this phase, the wanted stars, and a pencil as the
  // "weapon". Our own drawing; no game font or artwork.
  function viceHudHtml() {
    return '<div class="zen-hud" id="zen-hud" aria-hidden="true">' +
      '<div class="zh-stats">' +
        // Small outlined icons instead of word labels, closer to the game's HUD.
        '<div class="zh-row" title="Time"><svg class="zh-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="#e8e8e8" stroke="#000" stroke-width="2.4"/><path d="M12 7.5V12l3 2" fill="none" stroke="#000" stroke-width="2.2" stroke-linecap="round"/></svg><span class="zh-clock" id="zh-clock"></span></div>' +
        '<div class="zh-row" title="Focused today"><svg class="zh-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="#6fcf5a" stroke="#000" stroke-width="2.4"/><circle cx="12" cy="12" r="4" fill="none" stroke="#000" stroke-width="2"/><circle cx="12" cy="12" r="1.3" fill="#000"/></svg><span class="zh-money" id="zh-money"></span></div>' +
        '<div class="zh-health"><i id="zh-health"></i></div><div class="zh-cap" id="zh-cap"></div>' +
        '<div class="zh-stars" id="zh-stars"></div></div>' +
      '<div class="zh-weapon">' + vicePencilSvg() + '</div>' +
    '</div>';
  }
  // A shaded, faceted pencil like a game weapon icon: three-tone hexagonal
  // body, wood cone, graphite tip, ridged metal ferrule, rubber eraser.
  function vicePencilSvg() {
    return '<svg viewBox="0 0 100 100" aria-hidden="true"><defs>' +
      '<linearGradient id="vp-wood" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f6e2b6"/><stop offset="1" stop-color="#c39662"/></linearGradient>' +
      '<linearGradient id="vp-metal" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fafafa"/><stop offset=".45" stop-color="#b9bec4"/><stop offset=".6" stop-color="#8d939a"/><stop offset="1" stop-color="#d9dde1"/></linearGradient>' +
      '<linearGradient id="vp-rub" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffb3c4"/><stop offset=".55" stop-color="#f0728f"/><stop offset="1" stop-color="#b8445f"/></linearGradient>' +
      '<linearGradient id="vp-shine" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>' +
      '</defs><g transform="rotate(-40 50 50)">' +
      '<path d="M8 50 L18 46.8 L18 53.2 Z" fill="#2b2b2e"/>' +
      '<path d="M18 46.8 L30 43 L30 57 L18 53.2 Z" fill="url(#vp-wood)"/>' +
      '<path d="M8 50 L13 48.4 L13 51.6 Z" fill="#111"/>' +
      '<rect x="30" y="43" width="44" height="4.7" fill="#ffd84d"/>' +
      '<rect x="30" y="47.7" width="44" height="4.6" fill="#f1b20c"/>' +
      '<rect x="30" y="52.3" width="44" height="4.7" fill="#c7850a"/>' +
      '<rect x="30" y="44" width="44" height="1.6" fill="url(#vp-shine)" opacity=".8"/>' +
      '<path d="M30 47.7 H74 M30 52.3 H74" stroke="#a96f05" stroke-width=".5"/>' +
      '<path d="M30 43 Q33 50 30 57" fill="none" stroke="#9c6a1e" stroke-width=".6"/>' +
      '<rect x="74" y="42.4" width="9.5" height="15.2" fill="url(#vp-metal)"/>' +
      '<path d="M76.2 42.4 V57.6 M78.7 42.4 V57.6 M81.2 42.4 V57.6" stroke="#6f757c" stroke-width=".7"/>' +
      '<path d="M83.5 43.2 H89 Q93 43.2 93 50 Q93 56.8 89 56.8 H83.5 Z" fill="url(#vp-rub)"/>' +
      '<path d="M8 50 L30 43 H74 V42.4 H83.5 V43.2 H89 Q93 43.2 93 50 Q93 56.8 89 56.8 H83.5 V57.6 H74 V57 H30 Z" fill="none" stroke="#1d1d1f" stroke-width="1.1" stroke-linejoin="round"/>' +
      '</g></svg>';
  }
  function updateViceHud() {
    var c = document.getElementById('zh-clock');
    if (!c) return;
    var d = new Date();
    c.textContent = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    var mins = 0, mine = (state.todayLeaders || []).filter(function (l) { return l.is_me; })[0];
    if (mine) mins = mine.total_minutes || 0; else if (state.todayViewerRank) mins = state.todayViewerRank.total_minutes || 0;
    var m = document.getElementById('zh-money');
    if (m) m.textContent = Math.floor(mins / 60) + 'h ' + String(Math.round(mins % 60)).padStart(2, '0') + 'm';
    // The red bar is today's session target (2026-11-19): full at the start
    // of the day, it drains as you focus (smoothly, including the session
    // running now) and is empty once the target is reached. Target = one
    // cycle of focus sessions from the timer settings.
    var target = Math.max(1, pomoSettings.cycle || 4), workSec = (pomoSettings.work || 25) * 60;
    var doneSec = Math.min(target * workSec, (pomo.completedSessions || 0) * workSec + (pomo.mode === 'work' ? Math.max(0, pomo.totalSeconds - pomo.secondsLeft) : 0));
    var left = 1 - doneSec / (target * workSec);
    var h = document.getElementById('zh-health');
    if (h) h.style.width = (Math.max(0, left) * 100).toFixed(2) + '%';
    var cap = document.getElementById('zh-cap');
    if (cap) {
      var sessLeft = Math.max(0, target - (pomo.completedSessions || 0));
      var txt = sessLeft === 0 ? 'Target reached!' : sessLeft + ' to go';
      if (cap.textContent !== txt) cap.textContent = txt;
    }
  }
  // Five "wanted" stars by the clock in fullscreen, filled one per focus
  // session finished today.
  function viceWantedHtml() {
    return '<span class="zen-wanted" id="zen-wanted" title="Focus sessions in this cycle">' + pomoDotsText() + '</span>';
  }
  function viceMissionPassed(min) {
    var old = document.getElementById('vice-mission'); if (old) old.remove();
    var oldDim = document.getElementById('vice-mission-dim'); if (oldDim) oldDim.remove();
    // Dim everything behind it so the message reads clearly in the middle.
    var dim = document.createElement('div');
    dim.id = 'vice-mission-dim'; dim.className = 'vice-mission-dim';
    document.body.appendChild(dim);
    setTimeout(function () { dim.classList.add('is-leaving'); }, 4200);
    setTimeout(function () { dim.remove(); }, 4800);
    var d = document.createElement('div');
    d.id = 'vice-mission'; d.className = 'vice-mission'; d.setAttribute('role', 'status');
    d.innerHTML = '<div class="vm-title">Mission passed!</div><div class="vm-respect">Respect<span class="vm-plus">+</span></div><div class="vm-sub">+' + (min > 0 ? min : '') + ' min of focus</div>';
    // In fullscreen the clock sits left of centre when today's top 10 is
    // showing, so line the message up with the clock rather than the screen.
    var zenTime = document.querySelector('#pomo-zen .pomo-zen-time');
    if (zenTime) {
      var zr = zenTime.getBoundingClientRect();
      d.style.left = Math.round(zr.left + zr.width / 2) + 'px';
      d.style.top = Math.round(zr.top + zr.height / 2) + 'px';
      dim.classList.add('is-zen');
    }
    document.body.appendChild(d);
    setTimeout(function () { d.classList.add('is-leaving'); }, 4200);
    setTimeout(function () { d.remove(); }, 4800);
  }

  // Free All India Mini FLT popup (2026-11-23; the popup itself is
  // /mini-flt-popup.js). On the checklist and in Focus mode separately: the
  // 2 AM Club winners come first, and on a later load, once they've been
  // seen there (or when there's no announcement), the Mini FLT popup shows
  // once and never again in that place. Called from checkClubWinner whenever
  // it has no winner popup to show. Waits (doesn't mark it seen) while a
  // focus session is running, the tab is hidden or another popup is open.
  // "Once" is per test (TAAIMiniFlt.isSeen/markSeen, keyed by the test link),
  // so a new test set in /team shows once more (2026-11-23).
  // DAwat (2026-12-23, /dawat-popup.js): while it is on, it takes the Mini
  // FLT popup's place with the same rules (once on the checklist, once in
  // Focus mode, after the 2 AM Club winners, never during a focus session).
  function maybeShowMiniFlt() {
    var D = window.TAAIDawat;
    if (D && D.active && D.active()) {
      var dplace = state.focus ? 'focus' : 'list';
      if (D.isSeen(dplace)) return;
      if (pomo.running && pomo.mode === 'work') return;
      if (document.hidden || document.getElementById('club-winner-modal') || document.querySelector('[aria-modal="true"]')) return;
      if (D.show()) D.markSeen(dplace);
      return;
    }
    if (!window.TAAIMiniFlt || !window.TAAIMiniFlt.isSeen) return;
    var place = state.focus ? 'focus' : 'list';
    window.TAAIMiniFlt.fetchSettings().then(function (m) {
      if (!m || !m.enabled || window.TAAIMiniFlt.isSeen(place, m)) return;
      if (pomo.running && pomo.mode === 'work') return;
      if (document.hidden || document.getElementById('club-winner-modal') || document.querySelector('[aria-modal="true"]')) return;
      if ((state.focus ? 'focus' : 'list') !== place) return; // switched view meanwhile
      if (window.TAAIMiniFlt.show(m)) window.TAAIMiniFlt.markSeen(place, m);
    });
  }

  function init() {
    state.student = readCookie();
    // With Google sign-in on, the old cookie alone no longer signs anyone
    // in: it has to match the account the server's session is for. A
    // student from before the switch browses as a guest (their old cookie
    // stays, so their first Google sign-in can link to that account).
    var needAuthRefresh = false;
    if (authOn()) {
      var hint = authHint();
      if (!state.student || state.student.email !== hint) {
        if (state.student && state.student.email !== hint) state.priorStudent = state.student;
        state.student = null;
        needAuthRefresh = !!hint;
      }
      handleSigninParam();
    }
    // Safari caps cookies written by JavaScript at 7 days from when they
    // were last written, whatever expiry we ask for, so a student who only
    // ever had the cookie written at sign-up was signed out a week later
    // even while visiting daily (2026-11-20). Rewriting it on every visit
    // restarts that clock, so regular visitors stay signed in.
    if (state.student) writeCookie(state.student);
    // A cookie written before batch support existed (2026-09-28) has no
    // batch at all — and every student registered before then IS on the
    // original batch. Without this, effectiveScoutBatch() saw 'C' vs
    // undefined and showed "you're just looking around Batch C" (plus a
    // destructive "switch for real" button) to students on their own
    // batch. loadMonth also re-syncs this from the server (studentBatch).
    if (state.student && !state.student.batch) state.student.batch = 'C';
    applyBatchFromUrl();
    // The remembered month is only for students catching up on an earlier
    // month of their own. A visitor without an account always starts on the
    // current month (direct request 2026-10-01).
    if (!state.student) state.month = currentMonthStr();
    restorePomoActiveState();
    var restoringFocus = wasHardReload() && loadFocusActive();
    if (restoringFocus) {
      // Set before loadMonth so it fetches TODAY's month, not a stale
      // browsed one (see enterFocus). Also covers the midnight reload
      // across a month boundary.
      state.focus = true;
      if (state.month !== currentMonthStr()) { state.focusReturnMonth = state.month; state.month = currentMonthStr(); }
    }
    loadMonth(state.month);
    setInterval(checkClientVersionIfStale, VERSION_CHECK_MS);
    scheduleMidnightReload();
    // Resend any completion claim a previous visit couldn't deliver.
    if (hasPendingPomoClaims()) flushPomoClaims();
    if (restoringFocus) {
      // replaceState, not enterFocus()'s pushState — a correct {focus:true}
      // entry already exists from before the reload (reload re-executes
      // the current entry in place, it doesn't create a new one), so
      // pushing another on top would leave a stale duplicate behind that
      // the Back button would land on instead of truly exiting Focus Mode.
      history.replaceState({ focus: true }, '');
      refreshLeaderboard();
      startLeaderboardTimerTick();
      startLeaderboardPoll();
    }
    // Unconditional — self-gates on state.focus/document.hidden internally,
    // so this correctly stays off when the block above just restored Focus
    // Mode, and correctly starts for the normal fresh-load-onto-checklist case.
    startLastWeekPoll();
    setupAllTimeTooltip();
    setupTouchTips();
    setupRenameTooltip();
    setupAboutBubble();
    setTimeout(checkClubWinner, 1500); // after the page has drawn
    // every 30 min (was 10; 2026-12-16, fewer requests; announcements aren't urgent)
    setInterval(function () { if (!document.hidden) checkClubWinner(true); }, 30 * 60 * 1000);
    if (needAuthRefresh) refreshSignIn();
    else renewSessionIfDue();
  }

  // The Google sign-in lasts a year from when it was last renewed. Renewing
  // it every few days while a student keeps visiting means a regular student
  // is never asked to sign in again (direct request 2026-12-05). The server
  // re-checks the session and re-issues the cookie for another year; an
  // invalid one comes back 401 and the page signs out (api()).
  var SESSION_RENEW_MS = 3 * 86400 * 1000;
  function renewSessionIfDue() {
    if (!authOn() || !state.student || !authHint()) return;
    var key = 'taai_sess_renewed_at', last = 0;
    try { last = Number(localStorage.getItem(key)) || 0; } catch (e) {}
    if (Date.now() - last < SESSION_RENEW_MS) return;
    try { localStorage.setItem(key, String(Date.now())); } catch (e) {}
    refreshSignIn();
  }

  // ── The 2 AM Club winner popup (2026-11-18) ────────────────────────
  // Set in /team > Marketing > 2 AM winner. Between its dates (IST) every
  // visitor, signed in or not, sees it twice per browser (once on the
  // checklist, once in Focus Mode) with confetti. A
  // small check runs on each load; the photos are only fetched when the
  // popup is actually going to show. On localhost, ?winner-preview shows
  // it with sample content (or the real saved one if active).
  var CLUB_WINNER_SEEN = 'taai_club_winner_seen_';
  // Also re-checked every 10 minutes while the page is open (background
  // = true), so someone who keeps the timer or fullscreen open across the
  // moment the winner goes live still gets it. If a focus session is
  // running, it waits for that session to end (break, pause or reset)
  // instead of interrupting it (2026-11-19).
  var pendingClubWinner = null;
  document.addEventListener('visibilitychange', function () { if (!document.hidden && pendingClubWinner) setTimeout(showPendingClubWinner, 600); });
  function checkClubWinner(background) {
    if (document.getElementById('club-winner-modal') || pendingClubWinner) return;
    // localhost, or a phone on the same Wi-Fi opening the Mac's address
    // (192.168.x / 10.x / 172.16-31.x); never true on taai.live
    var isLocal = /^(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/.test(location.hostname);
    // ?runners-preview is an older link from /team; it now shows the same
    // combined announcement as ?winner-preview (2026-11-21).
    var wantsPreview = !background && /[?&](winner|runners)-preview\b/.test(location.search);
    // /team's Preview buttons save the unsaved forms into this browser's
    // localStorage (same site) and open ?winner-preview.
    if (wantsPreview) {
      var draft = null, rdraft = null;
      try { draft = JSON.parse(localStorage.getItem('taai_club_winner_preview') || 'null'); } catch (e) { /* none */ }
      try { rdraft = JSON.parse(localStorage.getItem('taai_club_runners_preview') || 'null'); } catch (e) { /* none */ }
      if (draft && draft.name) { showClubWinner(draft, rdraft); return; }
    }
    var preview = isLocal && wantsPreview;
    fetch('/api/club-winner-public').then(function (r) { return r.ok ? r.json() : { active: false }; }).then(function (meta) {
      if (!meta || !meta.active) {
        // Before the show dates: on localhost (netlify dev skips the admin
        // login) preview what's saved in /team, else sample content.
        if (preview) return Promise.all([
          fetch('/api/team-club-winner').then(function (r) { return r.ok ? r.json() : {}; }),
          fetch('/api/team-club-winner?slot=runners').then(function (r) { return r.ok ? r.json() : {}; }),
        ]).then(function (res) {
          var w = res[0] && res[0].winner && res[0].winner.name ? res[0].winner : null;
          showClubWinner(w || SAMPLE_CLUB_WINNER, w ? res[1] && res[1].runners : null);
        }).catch(function () { showClubWinner(SAMPLE_CLUB_WINNER); });
        if (!background) maybeShowMiniFlt(); // no announcement: Mini FLT popup
        return;
      }
      // One announcement (1st place plus the other places), one key.
      // Already seen here: the Mini FLT popup's turn (once).
      if (!preview && clubWinnerSeen(meta.key)) { if (!background) maybeShowMiniFlt(); return; }
      return Promise.all([
        fetch('/api/club-winner-public?full=1&k=' + encodeURIComponent(meta.key)).then(function (r) { return r.json(); }),
        meta.runners ? fetch('/api/club-winner-public?full=1&kind=runners&k=' + encodeURIComponent(meta.key)).then(function (r) { return r.json(); }).catch(function () { return null; }) : null,
      ]).then(function (res) {
        var d = res[0];
        if (!d || !d.winner) return;
        pendingClubWinner = { key: meta.key, winner: d.winner, runners: res[1] && res[1].runners };
        showPendingClubWinner();
      });
    }).catch(function () {
      if (preview) showClubWinner(SAMPLE_CLUB_WINNER);
      else if (!background) maybeShowMiniFlt();
    });
  }
  // Shown twice per browser: once on the checklist, once in the Pomodoro
  // view (Focus Mode), whichever comes first (2026-11-19).
  function clubWinnerSeenKey(key) { return CLUB_WINNER_SEEN + key + (state.focus ? ':focus' : ':list'); }
  function clubWinnerSeen(key) {
    try { return localStorage.getItem(clubWinnerSeenKey(key)) === '1'; } catch (e) { return false; }
  }
  // Called right after fetching, and on every timer tick (updatePomoDisplay).
  function showPendingClubWinner() {
    var p = pendingClubWinner;
    if (!p) return;
    if (pomo.running && pomo.mode === 'work') return; // don't break a focus session
    if (document.hidden) return; // wait until they're looking, so the fireworks aren't missed
    if (document.getElementById('club-winner-modal')) return;
    pendingClubWinner = null;
    if (clubWinnerSeen(p.key)) return;
    try { localStorage.setItem(clubWinnerSeenKey(p.key), '1'); } catch (e) { /* fine */ }
    showClubWinner(p.winner, p.runners);
  }
  var SAMPLE_CLUB_WINNER = {
    name: 'Sample Student', month: 'November', prize: 5000, linkedin_url: 'https://www.linkedin.com/',
    linkedin_text: 'This is where the winner\'s LinkedIn post text goes.\n\nIt keeps its line breaks. Long posts are cut off after a few lines and fade out, with a link to read the rest on LinkedIn, so the popup stays a sensible size. This sample is long on purpose so you can see the fade.',
    photos: [{ src: '/logo.webp', caption: 'Desk setup' }],
  };
  // The popup itself (rendering, photo viewer, phone card deck, fireworks
  // and confetti) lives in /club-winner.js since 2026-11-21, shared with the
  // courses and test series pages; this page only decides when to show it.
  function showClubWinner(w, runners) {
    if (window.TAAIClub) window.TAAIClub.show(w, runners);
  }

  // ── Scroll progress + back-to-top — same pattern as blog.js ──────────
  function setupScrollEffects() {
    var bar = document.getElementById('scroll-progress-bar');
    function updateProgress() {
      if (!bar) return;
      var total = document.documentElement.scrollHeight - window.innerHeight;
      bar.style.width = (total > 0 ? (window.scrollY / total) * 100 : 0) + '%';
    }
    window.addEventListener('scroll', updateProgress, { passive: true });
    updateProgress();

    var backToTop = document.getElementById('back-to-top');
    if (backToTop) {
      window.addEventListener('scroll', function () {
        backToTop.classList.toggle('visible', window.scrollY > 400);
      }, { passive: true });
      backToTop.addEventListener('click', function () {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    }
  }

  // Fade-in reveal — content is swapped via innerHTML on every render, so
  // re-observe the current .fade-in elements each time rather than once.
  var fadeObserver = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      if (e.isIntersecting) {
        e.target.classList.add('visible');
        fadeObserver.unobserve(e.target);
      }
    });
  }, { threshold: 0.05, rootMargin: '0px 0px -40px 0px' });
  function observeFadeIns() {
    Array.prototype.forEach.call(document.querySelectorAll('.fade-in:not(.visible)'), function (el) {
      fadeObserver.observe(el);
    });
  }

  // The hourly-activity bar chart's grow-in and the busy meter's
  // slide-in used to fire the instant this markup was inserted (at
  // renderCalendar's synchronous tail) — completely invisible whenever
  // the Today card was below the fold on open, which it often is (same
  // "the confetti card is often below the fold" reasoning as
  // CONFETTI_KEY_PREFIX's own comment above). Direct request: "can the
  // bar graph and busy meter have first visit scroll animations" — same
  // IntersectionObserver-on-scroll-into-view pattern as fadeObserver,
  // just triggering a JS call (animateHourlyBusyMeter) and a CSS class
  // (.in-view, which pomo_bar_fill's animation-play-state is gated on)
  // instead of only a plain .visible toggle. Re-observed on every
  // render, same reasoning as observeFadeIns — this markup is replaced
  // wholesale via innerHTML each time, so a previous render's observed
  // element is simply gone.
  var hourlyRevealObserver = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      if (e.isIntersecting) {
        e.target.classList.add('in-view');
        animateHourlyBusyMeter();
        hourlyRevealObserver.unobserve(e.target);
      }
    });
  }, { threshold: 0.05, rootMargin: '0px 0px -40px 0px' });
  function observeHourlyActivityReveal() {
    var el = document.querySelector('.hourly-activity');
    if (!el) return;
    if (quietRender && hourlyAlreadyRevealed) {
      // Already shown once from the cache: final bar heights and knob
      // position, no grow-in or slide.
      el.classList.add('in-view', 'no-anim');
      var marker = el.querySelector('.hourly-busy-meter-marker') || document.querySelector('.hourly-busy-meter-marker');
      if (marker && marker.getAttribute('data-meter-pct') !== null) {
        marker.style.transition = 'none';
        marker.style.left = marker.getAttribute('data-meter-pct') + '%';
        void marker.offsetHeight;
        marker.style.transition = '';
      }
      return;
    }
    hourlyRevealObserver.observe(el);
  }

  // ── Leaderboard confetti — once per student per week, only for someone
  // who actually placed (appears in the top list or has a viewerRank),
  // and only once the relevant card is actually scrolled into view rather
  // than the instant it's rendered. The top-20 card in particular is
  // nested inside Focus Mode and often below the fold on open ("a bit
  // scroll down away") — firing on render would frequently fire on an
  // invisible element nobody's looking at yet. Self-contained Canvas2D,
  // not a library — a brief, finite burst that cancels its own rAF loop
  // and removes its canvas when done, not the continuous-ticker pattern
  // CLAUDE.md flags as expensive (DotField's zero-dependency, no-external-
  // ticker approach is the one already proven cheap in this codebase).
  var CONFETTI_KEY_PREFIX = 'taai_confetti_shown_';
  function confettiAlreadyShown(key) {
    try { return localStorage.getItem(CONFETTI_KEY_PREFIX + key) === '1'; }
    catch (e) { return true; } // localStorage unavailable — fail toward "don't spam", not "always fire"
  }
  function markConfettiShown(key) {
    try { localStorage.setItem(CONFETTI_KEY_PREFIX + key, '1'); } catch (e) { /* non-critical */ }
  }

  // Two bursts from the bottom corners (2026-11-18, "can't we improve the
  // confetti shower?"): real gravity and air drag, paper that flips and
  // flutters as it falls, a mix of rectangles, dots and thin streamers, and
  // a fade at the end instead of pieces vanishing at the screen edge. Sharp
  // on retina screens (canvas scaled by devicePixelRatio). Frame-rate
  // independent (motion scaled by real elapsed time). Still a finite burst
  // that removes its canvas when done. Skipped under reduced motion.
  // Lives in /club-winner.js since 2026-11-21 (shared with the courses and
  // test series pages, which use it for the 2 AM Club announcement).
  function fireConfetti() {
    if (window.TAAIClub) window.TAAIClub.confetti();
  }

  // ?focus (or the short link taai.live/focus): open straight into Focus Mode,
  // for ads (2026-11-19). Desktop only, like the Focus button; on a phone it
  // just lands on the checklist. The parameter is removed first so Back and
  // a later reload behave normally.
  // The installed app on a phone runs sideways (2026-11-20: "can't the phone
  // app just force horizontal mode?"). Android lets an installed app lock
  // the orientation; iPhone gives web apps no way to, so on an upright
  // phone the app shows "Turn your phone sideways" until it's rotated.
  // Tablets and the website rotate freely.
  function isPhoneApp() { return isStandaloneApp() && isTouchScreen() && !isTabletDevice(); }
  if (isPhoneApp()) {
    try { if (screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(function () {}); } catch (e) { /* not allowed here */ }
    var rotateMq = window.matchMedia('(orientation: portrait)');
    var syncRotateHint = function () {
      var el = document.getElementById('rotate-hint');
      if (rotateMq.matches) {
        if (!el) {
          el = document.createElement('div');
          el.id = 'rotate-hint';
          el.setAttribute('role', 'alert');
          el.innerHTML = '<div class="rh-phone" aria-hidden="true"><svg viewBox="0 0 24 24" width="56" height="56" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="2.5" width="10" height="19" rx="2.2"/><path d="M11 18.5h2"/></svg></div>' +
            '<div class="rh-title">Turn your phone sideways</div>' +
            '<div class="rh-text">TAAI Focus works in landscape on phones.</div>';
          document.body.appendChild(el);
        }
      } else if (el) el.remove();
    };
    if (rotateMq.addEventListener) rotateMq.addEventListener('change', syncRotateHint); else if (rotateMq.addListener) rotateMq.addListener(syncRotateHint);
    if (document.body) syncRotateHint(); else document.addEventListener('DOMContentLoaded', syncRotateHint);
  }

  // The installed app's very first launch opens Focus mode, so someone who
  // installed it from the Focus mode page lands back where they were
  // (2026-11-20); later launches open the tracker page as usual.
  var appFirstOpen = false;
  if (isStandaloneApp()) {
    try { if (!localStorage.getItem('taai_app_first_open_v1')) { localStorage.setItem('taai_app_first_open_v1', '1'); appFirstOpen = true; } } catch (e) { /* storage blocked: no first-launch jump */ }
  }
  if (/[?&]focus\b/.test(location.search) || appFirstOpen) {
    try { history.replaceState(history.state, '', location.pathname + location.search.replace(/([?&])focus\b(=[^&]*)?&?/, '$1').replace(/[?&]$/, '') + location.hash); } catch (e) { /* fine */ }
    {
      var fTries = 0;
      (function openFocusFromLink() {
        if (state.focus) return;
        var btn = document.getElementById('focus-toggle');
        if (btn && !state.stale) { btn.click(); return; }
        if (++fTries < 80) setTimeout(openFocusFromLink, 250);
      })();
    }
  }

  // Local testing only: on localhost, open the tracker with ?confetti to fire
  // it in the Pomodoro view on load (and again on every reload), or call taaiConfetti() in the
  // console. Never active on taai.live.
  if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
    window.taaiConfetti = fireConfetti;
    window.taaiMission = function () { viceMissionPassed(25); };
    window.taaiZenComet = function () { if (zenEl()) spawnZenComet(zenEl()); };
    // ?confetti opens the Pomodoro (Focus mode) view first, then fires.
    // ?zen-new: forget that fullscreen was used (so the button glows again)
    // and open the Pomodoro view.
    if (/[?&]zen-new\b/.test(location.search)) {
      try { localStorage.removeItem('taai_zen_seen_v1'); } catch (e) { /* fine */ }
      var ztries = 0;
      (function openFocusForGlow() {
        if (state.focus) return;
        var btn = document.getElementById('focus-toggle');
        if (btn && !state.stale) { btn.click(); return; }
        if (++ztries < 60) setTimeout(openFocusForGlow, 250);
      })();
    }
    // ?mission: play Mission passed every 6s on the checklist.
    // ?mission=focus on the Pomodoro view, ?mission=zen in fullscreen.
    var mm = location.search.match(/[?&]mission(?:=(\w+))?/);
    if (mm) {
      var mWhere = mm[1] || 'list', mTries = 0;
      (function missionPreview() {
        var ready = !state.stale && document.getElementById('focus-toggle');
        if (!ready && !state.focus) { if (++mTries < 60) setTimeout(missionPreview, 250); return; }
        if (mWhere !== 'list' && !state.focus) document.getElementById('focus-toggle').click();
        setTimeout(function () {
          if (mWhere === 'zen' && !document.getElementById('pomo-zen')) { var z = document.getElementById('pomo-zen-open'); if (z) z.click(); }
          setTimeout(function loop() { viceMissionPassed(25); setTimeout(loop, 6000); }, 800);
        }, 900);
      })();
    }
    if (/[?&]confetti\b/.test(location.search)) {
      var tries = 0;
      (function waitForFocusButton() {
        if (state.focus) { setTimeout(fireConfetti, 700); return; }
        var btn = document.getElementById('focus-toggle');
        if (btn && !state.stale) { btn.click(); setTimeout(fireConfetti, 900); return; }
        if (++tries < 60) setTimeout(waitForFocusButton, 250);
        else fireConfetti();
      })();
    }
  }

  // threshold: 0 — fires the moment ANY part of the card is visible, not
  // once a percentage of it is. Real bug, caught in testing: an earlier
  // 0.4 (40%) threshold was too strict for the top-20 card, which can be
  // quite tall (20 rows + a "You" row) — confirmed directly, right after
  // a fresh Start->completion cycle the card was only ~3% visible at the
  // moment it got observed (scrolling a tall element "into view" often
  // only clears its top edge, not 40% of its full height), so
  // isIntersecting correctly evaluated false and confetti silently never
  // fired even though the student had just earned it and was looking at
  // the screen. Tried matching fadeObserver's 0.05 next, but that's still
  // uncomfortably close to the 0.03 ratio actually measured — 0 is the
  // only threshold that can't have this same problem for an element of
  // any height.
  var confettiObserver = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      if (!e.isIntersecting) return;
      confettiObserver.unobserve(e.target);
      var key = e.target.dataset.confettiKey;
      if (key && !confettiAlreadyShown(key)) {
        fireConfetti();
        markConfettiShown(key);
      }
    });
  }, { threshold: 0 });

  // Arms confetti for one element if the student actually has something
  // to celebrate — never for an empty/no-placement card. weekKey scopes
  // the "already shown" flag to the current week (Monday-start, IST-
  // equivalent via mondayOf/todayIso, same convention used everywhere
  // else in this file) so it naturally re-arms every Monday without a
  // separate reset mechanism.
  // key is passed in directly (not built from a scope here) so callers can
  // choose weekly-scoped keys (leaderboards, reset every Monday) or a
  // permanent one (the first-ever streak celebration — see below).
  function armConfetti(elementId, key, hasPlacement) {
    if (!hasPlacement) return;
    var el = document.getElementById(elementId);
    if (!el) return;
    if (confettiAlreadyShown(key)) return;
    el.dataset.confettiKey = key;
    confettiObserver.observe(el);
  }

  // ── "NEW" badge — a general "this leaderboard just refreshed" signal,
  // unlike confetti it's for every viewer, not only students who placed
  // (someone who didn't place this week still benefits from noticing the
  // list changed).
  //
  // Visibility is purely a function of calendar date, not "have you
  // dwelled on this card yet" — shows for the entire day it was first
  // encountered (any number of reloads that same day still show it),
  // then stops appearing from the next calendar day onward, still within
  // the same week. Originally dismissed after ~1.2s of continuous
  // visibility instead, but that was too fleeting — a single glance
  // shouldn't use up the only chance to notice it. Computed directly at
  // render time (no IntersectionObserver/dwell-timer machinery needed
  // anymore, unlike confetti which genuinely needs to know when a card
  // scrolls into view) since presence only depends on two localStorage
  // reads, both knowable immediately.
  var NEW_BADGE_KEY_PREFIX = 'taai_leaderboard_first_seen_';
  // Split from the HTML-building step below so callers can also use the
  // same true/false to reserve layout space for the badge on
  // .leaderboard-title (see the has-badge class at each call site) —
  // computed once and reused, rather than checking (and re-triggering the
  // "mark as shown" side effect) twice for one render.
  function newBadgeVisible(scope) {
    var key = scope + '-' + mondayOf(todayIso());
    var today = todayIso();
    var firstSeenDate = null;
    try { firstSeenDate = localStorage.getItem(NEW_BADGE_KEY_PREFIX + key); } catch (e) { /* localStorage unavailable — badge just won't show, not critical */ }
    if (firstSeenDate && firstSeenDate !== today) return false; // already had its day, some earlier day this week
    if (!firstSeenDate) {
      try { localStorage.setItem(NEW_BADGE_KEY_PREFIX + key, today); } catch (e) { /* non-critical */ }
    }
    return true;
  }
  function newBadgeHtml(visible) {
    return visible ? ' <span class="new-badge-wrap"><span class="new-badge">New</span></span>' : '';
  }

  // ── Cookie helpers ──────────────────────────────────────────────────
  function b64Encode(str) { return btoa(unescape(encodeURIComponent(str))); }
  function b64Decode(str) { return decodeURIComponent(escape(atob(str))); }

  function readCookie() {
    var match = document.cookie.match(new RegExp('(?:^|; )' + COOKIE_NAME + '=([^;]*)'));
    if (!match) return null;
    try {
      return JSON.parse(b64Decode(decodeURIComponent(match[1])));
    } catch (e) {
      return null;
    }
  }

  // Safari caps cookies written by the page at 7 days without a visit, so the
  // server also sets this one (/api/remember, 2026-12-03): kept a year. The
  // page only rewrites it when the value changed, and asks the server again
  // at most every 3 days (a page rewrite would bring back Safari's cap).
  function writeCookie(student) {
    var value = encodeURIComponent(b64Encode(JSON.stringify(student)));
    var cur = document.cookie.match(new RegExp('(?:^|; )' + COOKIE_NAME + '=([^;]*)'));
    var synced = 0;
    try { synced = Number(localStorage.getItem('taai_user_srv_at') || 0); } catch (e) {}
    if (cur && cur[1] === value && Date.now() - synced < 3 * 864e5) return;
    if (!cur || cur[1] !== value) {
      var expires = new Date(Date.now() + COOKIE_DAYS * 864e5).toUTCString();
      document.cookie = COOKIE_NAME + '=' + value + '; expires=' + expires + '; path=/; SameSite=Lax';
    }
    try {
      fetch('/api/remember', { method: 'POST', body: JSON.stringify({ user: value }), keepalive: true, credentials: 'same-origin' })
        .then(function (r) { if (r.ok) try { localStorage.setItem('taai_user_srv_at', String(Date.now())); } catch (e) {} })
        .catch(function () {});
    } catch (e) {}
  }

  function clearCookie() {
    document.cookie = COOKIE_NAME + '=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/; SameSite=Lax';
    try { localStorage.removeItem('taai_user_srv_at'); } catch (e) {}
  }

  // ── Date helpers ────────────────────────────────────────────────────
  function pad(n) { return String(n).padStart(2, '0'); }
  // Postgres `timestamp` (no timezone) columns — like pomo_active_
  // session.updated_at, relayed straight through tracker-data.js as
  // remoteActive.updatedAt below — come back with no trailing "Z" (the
  // column has no tz info to include), even though they were written as
  // genuine UTC (`.toISOString()` server-side). Plain `new Date(...)`
  // treats a timezone-less string as local time to whatever device
  // parses it — for this site's IST audience, that silently shifted a
  // genuinely-newer cross-device session 5.5 hours into the past,
  // making it look older than the local state and never getting
  // adopted. Confirmed as a real, live bug (not just theoretical) while
  // investigating a "last seen 6h ago" that should have said minutes —
  // same fix as parseUtcTimestamp in netlify/functions/lib/supabase.js.
  function parseUtcTimestamp(pgTimestamp) {
    return new Date(pgTimestamp.charAt(pgTimestamp.length - 1) === 'Z' ? pgTimestamp : pgTimestamp + 'Z');
  }
  // The actual calendar date, never floored — for anything that should
  // keep ticking every real day regardless of the schedule's Aug-1 start
  // (the exam countdown; todayIso() below is deliberately NOT this, since
  // the calendar/streak genuinely need the floor).
  function realTodayIso() {
    var d = new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function todayIso() {
    var real = realTodayIso();
    return real > DEMO_TODAY_FLOOR ? real : DEMO_TODAY_FLOOR;
  }
  function currentMonthStr() {
    return todayIso().slice(0, 7);
  }
  // Mirrors rename.js's own VOLUNTARY_RENAME_LIMIT (3) — duplicated by
  // hand, no shared constant across the client/server function boundary
  // (same tradeoff already accepted for GATE_CHECK_LIMIT in
  // tracker-data.js). Server is still the real enforcement point; this
  // only ever drives the "Rename" button's hover tooltip and disabled
  // state as a convenience, same as the click handler's own pre-existing
  // check below.
  var VOLUNTARY_RENAME_LIMIT_CLIENT = 3;
  // Mirrors rename.js's own GATE_CHECK_LIMIT (3) — same hand-duplicated
  // tradeoff as above. rename.js resets gate_name_check_count to 0
  // whenever a fresh gate starts (including a voluntary rename that just
  // got flagged, see rename.js's own comment), so a full, fresh count is
  // always correct the moment state.needsRename flips true from that
  // response — used instead of leaving state.gateTriesLeft at whatever
  // stale value (possibly null, possibly a leftover number from a prior,
  // already-resolved gate episode) it happened to hold from the last
  // tracker-data fetch.
  var GATE_CHECK_LIMIT_CLIENT = 3;
  function voluntaryRenamesLeft() {
    if (!state.student) return VOLUNTARY_RENAME_LIMIT_CLIENT;
    var usedThisMonth = state.student.voluntary_rename_month === currentMonthStr() ? (state.student.voluntary_rename_count || 0) : 0;
    return Math.max(0, VOLUNTARY_RENAME_LIMIT_CLIENT - usedThisMonth);
  }
  function shiftMonth(monthStr, delta) {
    var parts = monthStr.split('-').map(Number);
    var d = new Date(parts[0], parts[1] - 1 + delta, 1);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1);
  }
  function monthLabel(monthStr) {
    var parts = monthStr.split('-').map(Number);
    var d = new Date(parts[0], parts[1] - 1, 1);
    return d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  }
  function dayLabel(dateStr) {
    var d = new Date(dateStr + 'T00:00:00');
    return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  }
  function mondayOf(dateStr) {
    var d = new Date(dateStr + 'T00:00:00');
    var day = d.getDay();
    var diff = day === 0 ? -6 : 1 - day;
    d.setDate(d.getDate() + diff);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  // ── API ─────────────────────────────────────────────────────────────
  function api(path, opts) {
    return fetch('/api' + path, opts).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok) {
          var err = new Error(data.error || 'request failed');
          // Preserves any extra fields an error response carries beyond
          // the plain message (e.g. rename.js's triesLeft) — purely
          // additive, every existing .catch(function(err){...}) that
          // only ever reads err.message is completely unaffected.
          err.data = data;
          err.status = res.status;
          if (res.status === 401 && data && data.needSignIn && authOn() && state.student) signedOutByServer();
          throw err;
        }
        return data;
      });
    });
  }

  function refreshStreak() {
    return api('/streak?email=' + encodeURIComponent(state.student.email))
      .then(function (r) {
        var changed = state.streak !== null && r.streak !== state.streak;
        state.streak = r.streak;
        // The task-toggle path to a first-ever streak of 1 — the initial
        // page-load arming in renderCalendar only catches the case where
        // the student already had a streak of 1 when the page loaded, not
        // a toggle that makes it 1 during this same session. #streak-panel
        // itself isn't re-rendered here (only #streak-number's text is,
        // below), so it's still the same DOM node armConfetti already
        // knows about if this fires a second time — harmless no-op via
        // confettiAlreadyShown once it's actually fired once.
        armConfetti('streak-panel', 'first-streak', state.streak === 1);
        // The streak number in the Today card (and the old #streak-number,
        // if present).
        var streakChip = document.querySelector('.today-streak');
        if (streakChip) streakChip.classList.toggle('is-zero', !state.streak);
        Array.prototype.forEach.call(document.querySelectorAll('.streak-num, #streak-number'), function (el) {
          el.textContent = state.streak;
          if (changed) {
            // Restart the bump animation even if it's already mid-run from a
            // rapid previous toggle: force a reflow between remove/add.
            el.classList.remove('bump');
            void el.offsetWidth;
            el.classList.add('bump');
          }
        });
      })
      .catch(function () { /* non-critical — leave last known value on screen */ });
  }

  // ── Registration ────────────────────────────────────────────────────
  // Shared by the email sign-in (before the Google switch) and Google sign-in.
  function afterSignIn(student) {
    writeCookie(student);
    state.student = student;
    if (inTabletApp() && !appSetupDoneFlag()) setTimeout(function () { showAppSetup(); }, 1500);
    var task = pendingTask;
    pendingTask = null;
    if (pendingPomoStart) pomoJustSignedUp = true;
    pendingPomoStart = false;
    // Replay the tick that opened this form only if the account's
    // batch is the one the visitor was looking at. An existing
    // student from another batch signing in here (register.js never
    // reassigns their batch) must not get this batch's task saved
    // to their account; they land on their own batch instead.
    if (task && (student.batch || 'C') !== state.previewBatch) task = null;
    if (task) {
      api('/complete-task', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: student.email, date: task.date, subject: task.subject, task_text: task.task_text, completed: task.completed }),
      })
        .catch(function () { /* non-critical — task just won't be pre-ticked */ })
        .then(function () { loadMonth(state.month); });
    } else {
      loadMonth(state.month);
    }
    // pendingPomoStart can only ever be set from inside Focus Mode
    // (the Start button that set it only exists there — see
    // pomoToggleRun), so state.focus is already true at this point;
    // renderCalendar() rebuilds the Focus Mode DOM the register
    // form's own app.innerHTML overwrite just replaced (not
    // enterFocus(), which would push a second, unwanted history
    // entry on top of the one already there). Deliberately does
    // NOT auto-replay the Start click itself, unlike the task-
    // completion replay above — Notification.requestPermission()
    // (inside pomoToggleRun, for a first-time guest whose
    // permission is still 'default') needs a genuine synchronous
    // user gesture to reliably show the browser's real prompt, and
    // this .then() callback runs after a real network round-trip,
    // not guaranteed to still count as one. Silently failing to
    // prompt would leave a first-time guest stuck with no visible
    // feedback. Landing them back on a now-logged-in, idle Focus
    // Mode screen and letting them click Start once more — a real
    // gesture — is one extra click, but the permission flow works
    // correctly every time instead of intermittently.
    if (state.focus) renderCalendar();
  }

  function renderRegisterForm(errorMsg) {
    if (authOn()) { renderGoogleSignIn(errorMsg); return; }
    var hasPending = pendingTask || pendingPomoStart;
    var promptText = pendingTask
      ? 'Sign up to save your progress. It only takes a few seconds.'
      : pendingPomoStart
        ? 'Sign up to start your Focus session. It only takes a few seconds.'
        : 'Enter your details once. We’ll remember you on this browser.';
    app.innerHTML =
      '<div class="reg-card fade-in">' +
      '<h1>' + escapeHtml(programTitle(state.previewBatch)) + '</h1>' +
      '<p>' + promptText + '</p>' +
      '<form id="reg-form">' +
      '<div class="reg-field"><label for="reg-email">Your email</label>' +
      '<input id="reg-email" type="email" required autocomplete="email" inputmode="email" autocapitalize="off" autocorrect="off" spellcheck="false">' +
      '<p class="reg-hint">Already a TAAI student? Use the same email and you’re in.</p></div>' +
      '<div class="reg-field" id="reg-name-field" hidden><label for="reg-name">Your name</label>' +
      '<input id="reg-name" type="text" autocomplete="name" maxlength="40">' +
      '<p class="reg-hint">You’re new here. This is the name others see on the leaderboard.</p></div>' +
      (errorMsg ? '<p class="form-error">' + escapeHtml(errorMsg) + '</p>' : '') +
      '<button class="btn-primary" type="submit">Continue</button>' +
      (hasPending ? '<button type="button" class="reg-cancel-link" id="reg-cancel">← Keep browsing without an account</button>' : '') +
      '</form></div>';

    document.getElementById('reg-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var btn = e.target.querySelector('button');
      var email = document.getElementById('reg-email').value.trim();
      var nameField = document.getElementById('reg-name-field');
      var name = document.getElementById('reg-name').value.trim();
      if (!nameField.hidden && !name) { document.getElementById('reg-name').focus(); return; }
      var oldErr = e.target.querySelector('.form-error'); if (oldErr) oldErr.remove();
      btn.disabled = true;
      btn.textContent = 'One moment…';
      api('/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // batch: whatever this guest was previewing on the checklist is
        // what locks in as their real, permanent batch — see
        // state.previewBatch's own comment.
        body: JSON.stringify({ email: email, display_name: name, batch: state.previewBatch }),
      })
        .then(afterSignIn)
        .catch(function (err) {
          // New email: show the name box right here, keeping what they typed.
          if (err && err.data && err.data.needName) {
            nameField.hidden = false;
            btn.disabled = false;
            btn.textContent = 'Sign up';
            document.getElementById('reg-name').focus();
            return;
          }
          var keepEmail = email, keepName = name, nameShown = !nameField.hidden;
          renderRegisterForm(err.message);
          var em = document.getElementById('reg-email'); if (em) em.value = keepEmail;
          if (nameShown) {
            var nf = document.getElementById('reg-name-field'); if (nf) nf.hidden = false;
            var nm = document.getElementById('reg-name'); if (nm) nm.value = keepName;
            var sb = document.querySelector('#reg-form button[type=submit]'); if (sb) sb.textContent = 'Sign up';
          }
        });
    });

    var cancelBtn = document.getElementById('reg-cancel');
    if (cancelBtn) cancelBtn.addEventListener('click', function () {
      pendingTask = null;
      pendingPomoStart = false;
      renderCalendar();
    });

    observeFadeIns();
  }

  // ── Sign in with Google (2026-12-04) ────────────────────────────────
  var gisLoading = null;
  function loadGis() {
    if (window.google && window.google.accounts && window.google.accounts.id) return Promise.resolve();
    if (gisLoading) return gisLoading;
    gisLoading = new Promise(function (resolve, reject) {
      var sc = document.createElement('script');
      sc.src = 'https://accounts.google.com/gsi/client';
      sc.async = true;
      sc.onload = function () { resolve(); };
      sc.onerror = function () { gisLoading = null; reject(new Error('load failed')); };
      document.head.appendChild(sc);
    });
    return gisLoading;
  }
  function gisClientId() {
    if (GOOGLE_CLIENT_ID) return Promise.resolve(GOOGLE_CLIENT_ID);
    return api('/auth-google').then(function (c) { return c.clientId || ''; });
  }
  function renderGoogleButton() {
    var box = document.getElementById('g-btn');
    if (!box) return;
    gisClientId().then(function (cid) {
      if (!cid || /^test/.test(cid)) { box.hidden = true; return; }
      return loadGis().then(function () {
        if (!document.getElementById('g-btn')) return;
        // Inside the installed app, Google's pop-up can't hand the result
        // back, so the app goes to Google and comes back (/api/auth-google
        // receives it). Everywhere else, a pop-up keeps the page as it is.
        var redirect = isStandaloneApp();
        google.accounts.id.initialize({
          client_id: cid,
          callback: function (resp) { signInWithGoogle({ credential: resp.credential }); },
          ux_mode: redirect ? 'redirect' : 'popup',
          login_uri: redirect ? location.origin + '/api/auth-google' : undefined,
          auto_select: false,
          itp_support: true,
          use_fedcm_for_button: true,
        });
        google.accounts.id.renderButton(box, {
          type: 'standard', theme: 'outline', size: 'large', text: 'continue_with', shape: 'pill', logo_alignment: 'left',
          width: Math.max(220, Math.min(320, box.clientWidth || 300)),
        });
      });
    }).catch(function () {
      var b = document.getElementById('g-btn');
      if (b) b.innerHTML = '<p class="form-error">Couldn’t load Google sign-in. Check your connection, then <button type="button" class="g-retry">try again</button>.</p>';
      var r = b && b.querySelector('.g-retry');
      if (r) r.addEventListener('click', function () { b.innerHTML = ''; renderGoogleButton(); });
    });
  }
  function renderGoogleSignIn(errorMsg) {
    var hasPending = pendingTask || pendingPomoStart;
    var prior = state.priorStudent;
    var lead = prior
      ? 'Welcome back, <b>' + escapeHtml(prior.display_name || '') + '</b>. The tracker now uses Google sign-in, so only you can tick your tasks and start your sessions. Sign in once and your progress comes with you.'
      : pendingTask ? 'Sign in to save your progress. It takes a few seconds.'
      : pendingPomoStart ? 'Sign in to start your Focus session. It takes a few seconds.'
      : 'Sign in to save your progress and use it on any device.';
    var hint = prior
      ? 'Best: the Google account for <b>' + escapeHtml(prior.email) + '</b>. If you don’t have one, any Google account works on this browser.'
      : 'Used TAAI before? Pick the Google account with that email. Used a different one? Sign in anyway and tell us; we’ll move your progress.';
    app.innerHTML =
      '<div class="reg-card g-card fade-in">' +
      '<h1>' + escapeHtml(programTitle(state.previewBatch)) + '</h1>' +
      '<p class="g-lead">' + lead + '</p>' +
      '<div id="g-btn" class="g-btn-wrap"></div>' +
      '<p class="reg-hint g-hint">' + hint + '</p>' +
      (errorMsg ? '<p class="form-error">' + escapeHtml(errorMsg) + '</p>' : '') +
      (AUTH_TEST ? '<form id="g-test" class="g-test"><p class="reg-hint">Localhost test sign-in (stands in for Google)</p>' +
        '<input id="g-test-email" type="email" placeholder="email" required autocomplete="off"><input id="g-test-name" type="text" placeholder="name (new accounts)" autocomplete="off">' +
        '<button class="btn-primary" type="submit">Test sign-in</button></form>' : '') +
      (hasPending ? '<button type="button" class="reg-cancel-link" id="reg-cancel">← Keep browsing without an account</button>' : '') +
      '</div>';
    renderGoogleButton();
    var tf = document.getElementById('g-test');
    if (tf) tf.addEventListener('submit', function (e) {
      e.preventDefault();
      signInWithGoogle({ testEmail: document.getElementById('g-test-email').value, testName: document.getElementById('g-test-name').value });
    });
    var cancelBtn = document.getElementById('reg-cancel');
    if (cancelBtn) cancelBtn.addEventListener('click', function () {
      pendingTask = null;
      pendingPomoStart = false;
      renderCalendar();
    });
    observeFadeIns();
  }
  function signInWithGoogle(payload) {
    var box = document.getElementById('g-btn');
    if (box) box.classList.add('is-busy');
    var lead = document.querySelector('.g-lead');
    if (lead) lead.textContent = 'Signing you in…';
    return api('/auth-google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(Object.assign({ batch: state.previewBatch }, payload)),
    }).then(function (r) {
      var student = {
        email: r.email, display_name: r.display_name, batch: r.batch,
        voluntary_rename_count: r.voluntary_rename_count || 0, voluntary_rename_month: r.voluntary_rename_month || null,
      };
      var prior = state.priorStudent;
      state.priorStudent = null;
      afterSignIn(student);
      if (r.linked === 'auto') {
        showAuthNote('Signed in with ' + r.googleEmail + '. Your progress from ' + r.email + ' is linked to it.');
      } else if (r.created && authLinkWindowOpen()) {
        setTimeout(function () { openOldEmailDialog(true, prior && prior.email !== r.email ? prior.email : ''); }, 1200);
      }
    }).catch(function (err) {
      renderGoogleSignIn(err.message);
    });
  }
  // The server says this browser isn't signed in (expired or taken-back
  // session): back to browsing as a guest, with the sign-in card showing.
  function signedOutByServer() {
    clearAuthHint();
    state.priorStudent = state.student;
    state.student = null;
    renderRegisterForm();
  }
  // After a merge or when the page's cookie and the session disagree.
  function refreshSignIn() {
    return api('/auth-google', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
      body: JSON.stringify({ action: 'refresh' }),
    }).then(function (r) {
      var was = state.student && state.student.email;
      state.priorStudent = null;
      writeCookie(r.student);
      state.student = r.student;
      if (was !== r.student.email) loadMonth(state.month);
    }).catch(function () { /* stays a guest */ });
  }
  // Google's redirect flow (installed app) comes back with ?signin=ok|failed.
  function handleSigninParam() {
    var m = location.search.match(/[?&]signin=(ok|failed)/);
    if (!m) return;
    try {
      var u = new URL(location.href);
      u.searchParams.delete('signin');
      history.replaceState(history.state, '', u.pathname + (u.search ? u.search : '') + u.hash);
    } catch (e) {}
    if (m[1] === 'failed') setTimeout(function () { showAuthNote('Google sign-in didn’t go through. Please try again.'); }, 800);
  }
  function showAuthNote(text) {
    var old = document.getElementById('auth-note'); if (old) old.remove();
    var el = document.createElement('div');
    el.id = 'auth-note';
    el.className = 'pomo-away-note';
    el.setAttribute('role', 'status');
    el.innerHTML = '<span class="pan-check" aria-hidden="true">✓</span><span></span><button type="button" class="pan-x" aria-label="Close">×</button>';
    el.children[1].textContent = text;
    document.body.appendChild(el);
    var t = setTimeout(close, 9000);
    function close() { clearTimeout(t); el.classList.add('is-leaving'); setTimeout(function () { el.remove(); }, 300); }
    el.querySelector('.pan-x').addEventListener('click', close);
  }
  // "I used a different email before": a request the team approves in /team.
  function openOldEmailDialog(isNewAccount, prefill) {
    if (!state.student || document.getElementById('old-email-dialog')) return;
    var el = document.createElement('div');
    el.id = 'old-email-dialog';
    el.className = 'fdo-backdrop';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-labelledby', 'oe-title');
    el.innerHTML =
      '<form class="fdo-card oe-card">' +
        '<h3 class="fdo-title" id="oe-title">' + (isNewAccount ? 'New here, or used TAAI before?' : 'Used a different email before?') + '</h3>' +
        '<p class="fdo-text">' + (isNewAccount
          ? 'This Google account had no TAAI progress yet. If you used the tracker before with another email, type it here and our team will move your progress to this account.'
          : 'Type the email you used on the tracker before. Our team will check it and move that progress to this account, usually within a day.') + '</p>' +
        '<input class="oe-input" type="email" required autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="old email, e.g. name@gmail.com">' +
        '<p class="oe-msg" role="status"></p>' +
        '<div class="fdo-actions"><button type="submit" class="pomo-btn pomo-btn-primary oe-send">Send</button>' +
        '<button type="button" class="pomo-btn pomo-btn-secondary-text oe-close">' + (isNewAccount ? 'I’m new here' : 'Cancel') + '</button></div>' +
      '</form>';
    var input = el.querySelector('.oe-input');
    if (prefill) input.value = prefill;
    function close() { document.removeEventListener('keydown', onKey); el.remove(); }
    function onKey(e) { if (e.key === 'Escape') close(); }
    el.addEventListener('click', function (e) { if (e.target === el || e.target.closest('.oe-close')) close(); });
    el.querySelector('form').addEventListener('submit', function (e) {
      e.preventDefault();
      var btn = el.querySelector('.oe-send'), msg = el.querySelector('.oe-msg');
      btn.disabled = true; btn.textContent = 'Sending…'; msg.className = 'oe-msg';
      api('/account-link', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
        body: JSON.stringify({ email: state.student.email, oldEmail: input.value }),
      }).then(function () {
        el.querySelector('.fdo-card').innerHTML =
          '<h3 class="fdo-title">Got it</h3><p class="fdo-text">Our team will move your progress from <b></b> to this account soon. Nothing is lost in the meantime.</p>' +
          '<div class="fdo-actions"><button type="button" class="pomo-btn pomo-btn-primary oe-close">OK</button></div>';
        el.querySelector('.fdo-text b').textContent = input.value.trim().toLowerCase();
      }).catch(function (err) {
        btn.disabled = false; btn.textContent = 'Send';
        msg.className = 'oe-msg is-error'; msg.textContent = err.message;
      });
    });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(el);
    input.focus();
  }

  // A rough approximation of this page's real layout (streak/champions
  // card, month nav, today card, week rows, heatmap + subject cards), not
  // pixel-exact — its only job is to fill the screen with something that
  // reads as "content is coming" instead of a blank page or a lone
  // sentence, replacing the old plain "Loading your roadmap..." text.
  // Byte-identical to the skeleton hand-written into gate-da-progress-
  // tracker.html's initial `#app` markup (the page's very first paint,
  // before this script has even run) — kept as two copies since
  // generating that first-paint one via JS wouldn't help; keep both in
  // sync if this ever changes, same established tradeoff as this
  // codebase's other small hand-duplicated pairs (e.g. DEFAULT_BODY_BY_SOURCE).
  function loadingSkeletonHtml() {
    return '<div class="skeleton-wrap">' +
      '<div class="skeleton-block skeleton-hero"></div>' +
      '<div class="skeleton-block skeleton-nav"></div>' +
      '<div class="skeleton-block skeleton-card"></div>' +
      '<div class="skeleton-grid">' +
        '<div>' +
          '<div class="skeleton-week-group">' +
            '<div class="skeleton-block skeleton-week-label"></div>' +
            '<div class="skeleton-block skeleton-row"></div>' +
            '<div class="skeleton-block skeleton-row skeleton-row--md"></div>' +
          '</div>' +
        '</div>' +
        '<div class="skeleton-week-group">' +
          '<div class="skeleton-block skeleton-card"></div>' +
        '</div>' +
      '</div>' +
    '</div>';
  }

  // ── Calendar ────────────────────────────────────────────────────────
  // Last good tracker-data response per request (student + month + batch),
  // so a repeat visit can draw the page instantly from it while the real
  // request is still in flight (2026-10-01: the live request takes ~1-4s
  // because the functions run far from the database). Purely a display
  // shortcut: while it's showing, state.stale blocks ticking tasks and
  // starting a session, and none of the one-time side effects (cookie
  // sync, saving Pomodoro settings, restoring an active session) run until
  // the fresh response arrives. At most TRACKER_CACHE_MAX entries are kept.
  var TRACKER_CACHE_PREFIX = 'taai_td_v1:';
  var TRACKER_CACHE_INDEX = 'taai_td_v1_index';
  var TRACKER_CACHE_MAX = 4;
  var TRACKER_CACHE_MAX_AGE_MS = 3 * 24 * 3600 * 1000;
  function readTrackerCache(url) {
    try {
      var raw = localStorage.getItem(TRACKER_CACHE_PREFIX + url);
      if (!raw) return null;
      var entry = JSON.parse(raw);
      if (!entry || !entry.data || Date.now() - entry.at > TRACKER_CACHE_MAX_AGE_MS) return null;
      return entry;
    } catch (e) { return null; }
  }
  function writeTrackerCache(url, data) {
    try {
      localStorage.setItem(TRACKER_CACHE_PREFIX + url, JSON.stringify({ at: Date.now(), data: data }));
      var index = JSON.parse(localStorage.getItem(TRACKER_CACHE_INDEX) || '[]').filter(function (k) { return k !== url; });
      index.unshift(url);
      index.slice(TRACKER_CACHE_MAX).forEach(function (k) { localStorage.removeItem(TRACKER_CACHE_PREFIX + k); });
      localStorage.setItem(TRACKER_CACHE_INDEX, JSON.stringify(index.slice(0, TRACKER_CACHE_MAX)));
    } catch (e) { /* storage full or unavailable: just no instant load next time */ }
  }

  // Edge Function rollout for tracker-data (netlify/edge-functions/
  // tracker-data-edge.js, same handler running near the visitor):
  //   'off'    - only /api/tracker-data.
  //   'shadow' - only /api/tracker-data is used, but ~1 in 10 page loads
  //              also fetches /edge/tracker-data in the background AFTER the
  //              page has rendered, compares the two responses, and logs the
  //              result (edge-shadow-log). Nothing on screen depends on it.
  //   'on'     - /edge/tracker-data is used, falling back to
  //              /api/tracker-data on any error or a response slower than
  //              TRACKER_EDGE_TIMEOUT_MS.
  var TRACKER_EDGE_MODE = 'off'; // shadow test ended 2026-10-07: edge was not faster (median 2.03s vs 1.73s)
  var TRACKER_EDGE_SHADOW_RATE = 0.1;
  var TRACKER_EDGE_TIMEOUT_MS = 6000;
  var trackerShadowDone = false; // at most one comparison per page load

  function fetchTrackerData(url) {
    if (TRACKER_EDGE_MODE !== 'on') return api(url);
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, TRACKER_EDGE_TIMEOUT_MS) : null;
    return fetch('/edge' + url, ctrl ? { signal: ctrl.signal } : undefined)
      .then(function (res) {
        if (!res.ok) throw new Error('edge ' + res.status);
        return res.json();
      })
      .then(function (data) { if (timer) clearTimeout(timer); return data; })
      .catch(function () { if (timer) clearTimeout(timer); return api(url); });
  }

  // Fields that legitimately change second to second between two requests
  // made a moment apart, so they're excluded from the shadow comparison.
  var TRACKER_SHADOW_VOLATILE = { is_live: 1, pomo_status: 1, pomo_phase_end_at: 1, pomo_phase_total_seconds: 1, pomo_last_seen_at: 1, liveCount: 1, hourlyActivity: 1, pomoActive: 1 };
  function trackerShadowCompare(url, apiData, apiMs) {
    if (trackerShadowDone || TRACKER_EDGE_MODE !== 'shadow' || Math.random() >= TRACKER_EDGE_SHADOW_RATE) return;
    trackerShadowDone = true;
    var strip = function (o) { return JSON.parse(JSON.stringify(o, function (k, v) { return TRACKER_SHADOW_VOLATILE[k] ? undefined : v; })); };
    var started = Date.now();
    var edgeServerMs = null;
    var report = function (body) {
      try {
        fetch('/api/edge-shadow-log', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(function () {});
      } catch (e) { /* non-critical */ }
    };
    fetch('/edge' + url)
      .then(function (res) {
        edgeServerMs = res.headers.get('x-edge-ms');
        if (!res.ok) throw new Error('edge ' + res.status);
        return res.json();
      })
      .then(function (edgeData) {
        var a = strip(apiData), b = strip(edgeData);
        var keys = Object.keys(a).concat(Object.keys(b)).filter(function (k, i, arr) { return arr.indexOf(k) === i; });
        var diffKeys = keys.filter(function (k) { return JSON.stringify(a[k]) !== JSON.stringify(b[k]); });
        report({ match: diffKeys.length === 0, diffKeys: diffKeys, oldMs: apiMs, edgeMs: Date.now() - started, edgeServerMs: edgeServerMs, isStudent: !!state.student });
      })
      .catch(function (err) {
        report({ match: false, oldMs: apiMs, edgeMs: Date.now() - started, edgeServerMs: edgeServerMs, isStudent: !!state.student, error: (err && err.message) || 'edge fetch failed' });
      });
  }

  var loadMonthSeq = 0;
  function loadMonth(monthStr) {
    // Never before the viewed batch's own first month (e.g. switching the
    // dropdown to "120 Days - 70 Marks" while on September).
    var batchStart = batchStartMonth(effectiveScoutBatch());
    if (monthStr < batchStart) monthStr = currentMonthStr() >= batchStart ? currentMonthStr() : batchStart;
    state.month = monthStr;
    // Focus Mode always shows the current month (see enterFocus), which
    // isn't a month the student chose to browse, so it isn't remembered.
    if (!state.focus) saveStoredMonth(monthStr);
    // Swapping #app to the much shorter skeleton clamps window.scrollY
    // down, so the position is captured first and restored after render.
    var scrollBefore = window.scrollY;
    var seq = ++loadMonthSeq;

    var url = '/tracker-data?month=' + monthStr;
    if (state.student) {
      url += '&email=' + encodeURIComponent(state.student.email);
      var scoutBatch = effectiveScoutBatch();
      if (scoutBatch !== state.student.batch) url += '&previewBatch=' + encodeURIComponent(scoutBatch);
    } else {
      url += '&batch=' + encodeURIComponent(state.previewBatch);
    }

    var cached = readTrackerCache(url);
    var showedStale = false;
    state.staleError = null;
    if (cached) {
      try {
        applyTrackerData(cached.data, true);
        window.scrollTo({ top: scrollBefore, left: 0, behavior: 'instant' });
        showedStale = true;
      } catch (e) { showedStale = false; }
    }
    if (!showedStale) app.innerHTML = loadingSkeletonHtml();

    var fetchStarted = Date.now();
    fetchTrackerData(url)
      .then(function (data) {
        if (seq !== loadMonthSeq) return; // a newer loadMonth superseded this one
        var fetchMs = Date.now() - fetchStarted;
        writeTrackerCache(url, data);
        // After a cached render, keep wherever the student has scrolled to
        // since, rather than jumping back to the pre-load position.
        var keepY = showedStale ? window.scrollY : scrollBefore;
        applyTrackerData(data, false, showedStale);
        window.scrollTo({ top: keepY, left: 0, behavior: 'instant' });
        // After render, in the background: never delays or changes the page.
        setTimeout(function () { trackerShadowCompare(url, data, fetchMs); }, 1500);
      })
      .catch(function (err) {
        if (seq !== loadMonthSeq) return;
        if (showedStale) {
          // Keep the saved view on screen with a retry, not an error page.
          state.staleError = err.message || 'network error';
          renderCalendar();
          return;
        }
        app.innerHTML = '<p class="center-note">Couldn’t load your roadmap: ' + escapeHtml(err.message) + '</p>';
      });
  }

  // isStale: data came from the local cache, not the server (see
  // readTrackerCache). swapQuietly: this fresh render replaces a cached
  // one already on screen, so its fade-in reveals are skipped rather than
  // replaying the whole page's entrance a second time.
  // True only for the render that swaps fresh data in over a cached view:
  // entrance animations (exam count-up, hourly bars, busy-meter knob) jump
  // straight to their final state instead of replaying a second time
  // (direct report: the countdown "animates for the cache first and then
  // reanimates when the live data is loaded").
  var quietRender = false;
  // Whether the cached render had already played the hourly bars' reveal; if
  // not (still below the fold), the fresh render lets it play normally on scroll.
  var hourlyAlreadyRevealed = false;

  var initialMonthChecked = false;
  function applyTrackerData(data, isStale, swapQuietly) {
    state.stale = !!isStale;
    if (!isStale) setTimeout(function () { checkPomoOwner(true); }, 1500);
    if (!isStale && !appSetupShownOnLoad && inTabletApp() && !appSetupDoneFlag()) {
      appSetupShownOnLoad = true;
      setTimeout(function () { showAppSetup(); }, 900);
    }
    if (!isStale && data.batchConfig) takeBatchConfig(data.batchConfig);
    if (typeof data.clubBannerOn === 'boolean') CLUB_ROUND_ON = data.clubBannerOn;
    if (!isStale && pendingUrlBatch && batchKnown(pendingUrlBatch)) {
      var ub = pendingUrlBatch;
      pendingUrlBatch = null;
      if (!state.student) { state.previewBatch = ub; state.previewChosen = true; }
      else if (ub !== state.student.batch) state.scoutBatch = ub;
      setTimeout(function () { loadMonth(state.month); }, 0);
    } else if (!isStale && data.batchConfig && batchConfigChanged) {
      batchConfigChanged = false;
      // The batch list changed in /team: a visitor who hasn't picked a batch
      // follows the new default; a visitor on a batch that no longer exists
      // goes back to it.
      if (!state.student && (!state.previewChosen || !batchKnown(state.previewBatch)) && state.previewBatch !== batchConfig.guestDefault) {
        state.previewBatch = batchConfig.guestDefault;
        setTimeout(function () { loadMonth(state.month); }, 0);
      }
    }
    var scheduleDays = data.schedule.days || [];
    state.latestScheduledMonth = data.schedule.latestMonth || null;
    state.taskLinks = data.taskLinks || null;
    state.lastWeekLeaders = data.lastWeekLeaders.leaders || [];
    state.lastWeekViewerRank = data.lastWeekLeaders.viewerRank || null;
    state.todayLeaders = data.todayLeaders.leaders || [];
    state.todayViewerRank = data.todayLeaders.viewerRank || null;
    state.hourlyActivity = (data.hourlyActivity && data.hourlyActivity.hours) || [];
    state.liveCount = (data.liveCount && data.liveCount.count) || 0;
    state.liveCountMax = (data.liveCount && data.liveCount.maxCount) || 0;
    var progressRows = state.student ? (data.progress.progress || []) : [];
    state.streak = state.student ? data.streak.streak : null;
    state.subjectProgress = state.student ? (data.subjectProgress.subjects || []) : [];
    lastPlanMarks = state.student ? planProgressTotals().marks : null;
    state.malpractice = state.student ? (data.malpractice || { incidentCount: 0, frozenUntil: null, warningAckCount: 0 }) : null;
    state.needsRename = state.student ? !!(data.needsRename && data.needsRename.needsRename) : false;
    if (state.student && data.needsRename && typeof data.needsRename.gateTriesLeft === 'number') {
      state.gateTriesLeft = data.needsRename.gateTriesLeft;
    }
    // Keep the cookie-cached display_name in sync with the server's
    // real current one — see fetchNeedsRename's own comment for the
    // real bug this fixes (the rename gate quoting a stale, already-
    // changed name back at a student). Only ever moves the cookie
    // toward what the server actually has, never the reverse.
    // Same idea for batch: the server's students.batch is the truth
    // (e.g. a switch made on another device), the cookie only a cache.
    if (!isStale && state.student && data.mergedInto && authOn()) refreshSignIn();
    state.accountCreated = state.student ? (data.accountCreated || null) : null;
    if (!isStale && state.student && data.studentBatch && state.student.batch !== data.studentBatch) {
      state.student.batch = data.studentBatch;
      if (state.scoutBatch === data.studentBatch) state.scoutBatch = null;
      writeCookie(state.student);
    }

    var freshName = state.student && data.needsRename && data.needsRename.currentDisplayName;
    if (!isStale && freshName && state.student.display_name !== freshName) {
      state.student.display_name = freshName;
      writeCookie(state.student);
    }

    // Only present once a student has actually saved custom durations
    // somewhere before (see applyPomoSettings) — merge in place of
    // whatever localStorage/defaults loaded at module-init time, so a
    // student's setup follows them to a new device/browser instead of
    // only living in the one that saved it.
    var savedPomo = state.student && !isStale ? data.pomoSettings : null;
    if (savedPomo && savedPomo.work != null) {
      // clampMinutes, not a raw copy — a partial row (e.g. pomo_work_min
      // set but pomo_long_break_min still null) used to assign `null`
      // straight into pomoSettings.longBreak. null * 60 is 0, not NaN,
      // so pomoDurationFor silently produced a genuine 0-second break:
      // phaseEndAt landed at-or-before "now" the instant it started, and
      // the very next tick saw it as already finished and advanced
      // straight back to work — a break that visibly flashed for about
      // one tick before converting to a running work session. Falls
      // back to whatever's already loaded (localStorage or defaults),
      // same safety net loadPomoSettings() already uses.
      pomoSettings = {
        work: clampPomoWork(savedPomo.work, pomoSettings.work),
        shortBreak: clampMinutes(savedPomo.shortBreak, pomoSettings.shortBreak, 1, 60),
        longBreak: clampMinutes(savedPomo.longBreak, pomoSettings.longBreak, 1, 90),
        cycle: clampMinutes(savedPomo.cycle, pomoSettings.cycle, 1, 12),
        // gradient never syncs remotely (see saveRemotePomoSettings —
        // deliberately per-device only), so it's not in savedPomo at
        // all — carried over from whatever loadPomoSettings() already
        // read out of localStorage, same fix as applyPomoSettings'
        // identical rebuild-drops-gradient bug just above. Without
        // this, a signed-in student's picked ring color got silently
        // reset to the default on every single page load, not just
        // after clicking Save.
        gradient: pomoSettings.gradient,
      };
      savePomoSettings(); // cache locally too, so a later guest-mode reload isn't stuck back on defaults
      // clampPomoWork() above only ever corrects the in-memory value —
      // students.pomo_work_min itself was never written back, so a
      // student who'd saved e.g. 178 (legal before the 120-min cap
      // shipped) kept reading 178 from the server forever, silently
      // reclamped to 120 on every load with nothing to show for it in
      // the database. Caught via a real student's report ("miscalc"):
      // their pomo_daily_sessions showed a clean 178.0-min/session
      // history right up to the cap's ship date, then 120.0 exactly
      // from the next day on — the credited math was always correct,
      // but the stored setting silently disagreed with what actually
      // ran, forever. Persisting the corrected value here means this
      // only ever fires once per affected student (the very next load
      // already sees a server value of 120, so the condition goes
      // false) — this doesn't add a work fetch, saveRemotePomoSettings
      // already POSTs whatever's currently in pomoSettings.
      if (savedPomo.work > POMO_WORK_MAX_MINUTES) saveRemotePomoSettings();
      // Real bug, caught by a full end-to-end verification pass before
      // shipping: this block runs on EVERY loadMonth() call (i.e. every
      // page load) for any signed-in student who has ever saved
      // duration settings from any device — completely unconditional
      // on whether the timer is actually idle. restorePomoActiveState()
      // (called earlier in init(), before loadMonth ever fires) already
      // correctly restores a genuinely paused mid-session countdown's
      // real secondsLeft — this block then ran anyway and blew it away
      // back to a fresh full duration, on literally every reload, not
      // just an unlucky race. `secondsLeft === totalSeconds` is the
      // right guard: a paused session that's actually consumed any
      // time always has secondsLeft < totalSeconds, so this only ever
      // recomputes for a timer that's genuinely idle/fresh (nothing to
      // lose either way) or has just been Reset, never one mid-way
      // through a real paused countdown.
      if (!pomo.running && pomo.secondsLeft === pomo.totalSeconds) {
        pomo.totalSeconds = pomoDurationFor(pomo.mode);
        pomo.secondsLeft = pomo.totalSeconds;
      }
    }

    // Ring color follows the account (2026-11-08): it used to live only in
    // this browser's localStorage, so a new browser, a private window,
    // cleared site data or Safari's 7-day storage limit silently put a
    // student back on Sunset. The server value wins once set. If the
    // server has none yet but this browser has a non-default pick, push
    // that up once, so everyone's existing choice is kept.
    if (state.student && !isStale && data.pomoSettings) {
      var remoteGradient = data.pomoSettings.gradient;
      if (remoteGradient != null) {
        var g = clampPomoGradient(remoteGradient);
        if (g !== pomoSettings.gradient) {
          pomoSettings.gradient = g;
          savePomoSettings();
        }
      } else if (pomoSettings.gradient) {
        saveRemotePomoGradient();
      }
    }

    // Math.max, not a straight overwrite: loadMonth can re-run mid-Focus-
    // session (e.g. a guest registers via the pending-task flow while a
    // pomodoro they started as a guest is still running) — a lower
    // server count in that moment (a fresh account has no history yet)
    // shouldn't erase sessions already completed earlier in this same
    // page load.
    var dailySessions = state.student && !isStale ? data.pomoSessions : null;
    if (dailySessions) {
      pomo.completedSessions = Math.max(pomo.completedSessions, dailySessions.sessionsCompleted || 0);
      // dailySessions.sessionsCompleted is always correctly day-scoped
      // (pomo_daily_sessions, keyed by todayIST() server-side) — this
      // merge adopts a value genuinely known to be today's, so keep
      // completedSessionsDate in sync rather than leaving it at
      // whatever applyPomoActiveState's own restore set it to.
      pomo.completedSessionsDate = todayIso();
    }

    // Cross-device pomodoro sync: if a session was started on a
    // different browser/device, this device's own localStorage (used
    // by the synchronous restore at init()) knows nothing about it —
    // pomoActive is that session's server-side mirror (see
    // pomo-active.js). Only adopt it if it's actually newer than
    // whatever's already applied here (pomoStateAsOf), so a slightly
    // stale response doesn't undo a fresh local action (e.g. clicking
    // Start right as this request was in flight).
    var remoteActive = state.student && !isStale ? data.pomoActive : null;
    if (remoteActive && remoteActive.updatedAt) {
      var remoteAsOf = parseUtcTimestamp(remoteActive.updatedAt).getTime();
      if (remoteAsOf > pomoStateAsOf) applyPomoActiveState(remoteActive);
    }

    var completedSet = new Set(
      progressRows.filter(function (r) { return r.completed; })
        .map(function (r) { return r.date + '|' + r.subject + '|' + r.task_text; })
    );

    state.days = scheduleDays
      .map(function (day) {
        var tasks = day.tasks.map(function (t) {
          return {
            subject: t.subject,
            task_text: t.task_text,
            completed: completedSet.has(day.date + '|' + t.subject + '|' + t.task_text),
          };
        });
        return { date: day.date, tasks: tasks };
      })
      .sort(function (a, b) { return a.date < b.date ? -1 : 1; });

    // Any day with something left to tick starts expanded, not just past
    // ones — with pre-ticking allowed, a fully-future month (nothing
    // "missed" yet) would otherwise render with every checkbox hidden
    // behind a collapsed row, which just looks like nothing is clickable.
    state.days.forEach(function (d) {
      var allDone = d.tasks.length > 0 && d.tasks.every(function (t) { return t.completed; });
      if (!allDone) state.expanded.add(d.date);
    });

    // Every week collapses by default except the one containing today,
    // so the page isn't a huge wall of past/future weeks on load — but
    // only the first time a given week is ever seen, so a week the
    // student has manually expanded/collapsed stays that way across
    // month navigation and reloads instead of resetting.
    var todayWk = mondayOf(todayIso());
    state.days.forEach(function (d) {
      var wk = mondayOf(d.date);
      if (state.initializedWeeks.has(wk)) return;
      state.initializedWeeks.add(wk);
      if (wk !== todayWk) state.collapsedWeeks.add(wk);
    });

    // A signed-up student who hasn't ticked a single task yet has nothing to
    // catch up on, so they start on the current month too (checked once, on
    // the first fresh response).
    if (!isStale && !initialMonthChecked) {
      initialMonthChecked = true;
      var notStarted = state.student && state.subjectProgress.every(function (s) { return !s.done; });
      if (notStarted && state.month !== currentMonthStr() && !state.focus) {
        loadMonth(currentMonthStr());
        return;
      }
    }
    quietRender = !!swapQuietly;
    hourlyAlreadyRevealed = !!document.querySelector('.hourly-activity.in-view');
    try { renderCalendar(); } finally { quietRender = false; }
    if (swapQuietly) {
      Array.prototype.forEach.call(app.querySelectorAll('.fade-in:not(.visible)'), function (el) {
        el.style.transition = 'none';
        el.classList.add('visible');
        fadeObserver.unobserve(el);
        void el.offsetHeight;
        el.style.transition = '';
      });
    }
  }


  function dayStatus(day) {
    var today = todayIso();
    if (day.date === today) return 'today';
    var allDone = day.tasks.length > 0 && day.tasks.every(function (t) { return t.completed; });
    if (allDone) return 'complete';
    // A guest has no completion history at all, so every past day would
    // otherwise show as "missed" no matter when they show up — not
    // meaningful without an account to actually track against, so it only
    // ever shows for a signed-in student.
    return (day.date < today && state.student) ? 'missed' : 'upcoming';
  }

  // Summarizes a whole week (excluding today, which renders separately —
  // see renderCalendar) so a returning/catch-up student can see at a
  // glance whether a past week still needs attention without expanding
  // it. Same color vocabulary as the day rows: green once every
  // task in the week is done, amber if any day in it is genuinely missed,
  // grey otherwise (untouched or in-progress future week).
  function weekStatusInfo(weekDays) {
    var today = todayIso();
    var totalTasks = 0, doneTasks = 0, hasMissed = false;
    weekDays.forEach(function (d) {
      totalTasks += d.tasks.length;
      doneTasks += d.tasks.filter(function (t) { return t.completed; }).length;
      if (state.student && d.date < today && dayStatus(d) === 'missed') hasMissed = true;
    });
    // Plain counts, no emoji or pills (checklist redesign 2026-10-08).
    if (totalTasks > 0 && doneTasks === totalTasks) return { cls: 'complete', label: 'All ' + totalTasks + ' done' };
    if (hasMissed) return { cls: 'missed', label: doneTasks + '/' + totalTasks + ' done' };
    if (doneTasks === 0) return { cls: 'upcoming', label: totalTasks + (totalTasks === 1 ? ' task' : ' tasks') };
    return { cls: 'upcoming', label: doneTasks + '/' + totalTasks + ' done' };
  }

  // Same idea as patchDayStatus — a single task toggle can flip a week
  // between "some missed" and "✅ Complete" (or change its X/Y count),
  // and that's exactly the signal a catch-up student relies on without
  // expanding every week to check.
  function patchWeekStatus(date) {
    var wk = mondayOf(date);
    var today = todayIso();
    var weekDays = state.days.filter(function (d) { return d.date !== today && mondayOf(d.date) === wk; });
    if (!weekDays.length) return;
    var el = document.querySelector('.week[data-week="' + wk + '"] .week-status');
    if (!el) return;
    var status = weekStatusInfo(weekDays);
    el.className = 'week-status ' + status.cls;
    el.textContent = status.label;
  }

  // ── Streak hero ────────────────────────────────────────────────────
  function renderStreakHero() {
    var n = state.streak;
    var label = n === 1 ? 'day streak' : 'day streak';
    // The gradient-clipped-text style below makes any short flat glyph
    // (like the guest placeholder "-") render as a solid colored block
    // instead of reading as a dash — streak-number--empty turns that
    // effect off just for this state so it actually looks like a dash.
    return '<div class="streak-hero fade-in">' +
      '<div class="streak-flame">🔥</div>' +
      '<div class="streak-number' + (n === null ? ' streak-number--empty' : '') + '" id="streak-number">' + (n === null ? '–' : n) + '</div>' +
      '<div class="streak-label">' + label + '</div>' +
      '</div>';
  }

  // ── Per-subject breakdown — global across the whole schedule (see
  // netlify/functions/subject-progress.js), not scoped to the viewed
  // month or to elapsed days. A subject can span many months, so
  // month-scoping it would make progress look like it resets every time
  // the student navigates months.
  function isAssessment(name) {
    return /quiz|test series/i.test(name);
  }

  // "Where the marks are": average marks per GATE DA section across the
  // 2024-2026 papers, the same numbers as Fig 4 of the gate-da-syllabus-2027
  // blog post (content/blog/gate-da-syllabus-2027.md). Keep both in sync by
  // hand if the analysis is updated. "Progress by subject" groups the
  // tracker's subjects (window.GATE_DA_SUBJECTS names) under these sections,
  // heaviest first. Marks only, no rising/falling indicator (removed at
  // the user's request 2026-10-02: the weightage is treated as fixed for
  // this exam year). trend is kept as data only. General Aptitude has no
  // tracker subject, so it's mentioned in the card's footer instead.
  var GATE_DA_WEIGHTAGE = [
    { label: 'Probability & Statistics', value: 18.3, trend: 'rising', subjects: ['Probability', 'Statistics'] },
    { label: 'Programming & DSA', value: 16, trend: 'falling', subjects: ['Python', 'Data Structures', 'Algorithms'] },
    { label: 'Machine Learning', value: 14.7, trend: 'falling', subjects: ['Machine Learning'] },
    { label: 'DBMS', value: 11.7, trend: 'rising', subjects: ['DBMS'] },
    { label: 'Linear Algebra', value: 10, trend: 'falling', subjects: ['Linear Algebra'] },
    { label: 'Artificial Intelligence', value: 8, trend: 'falling', subjects: ['AI'] },
    { label: 'Calculus & Optimization', value: 6.3, trend: 'falling', subjects: ['Calculus'] }
  ];
  var GA_AVG_MARKS = 15;

  function weightageMarksHtml(w) {
    return '<span class="weightage-marks" title="' + escapeAttr('Avg ' + w.value + ' marks in GATE DA 2024-2026') + '"><b>' + w.value + '</b> marks</span>';
  }


  // The desktop sidebar is position:sticky (top 24px). Once it's taller
  // than the window (heatmap + subject progress + marks card), a fixed top
  // would hide its bottom until the very end of the page, so the top
  // becomes negative instead: the sidebar scrolls through normally and
  // then pins with its bottom edge 24px above the window's bottom.
  var SIDE_COL_GAP = 24;
  // The Focus card's planets follow the timer card's real position (it moves
  // to the centre when Today's leaders is empty, and down while the 2 AM Club
  // band shows), so they stay in empty space.
  var skyObserver = null;
  function syncSkyOffset() {
    var card = document.getElementById('focus-card');
    if (!card) return;
    var pomo = card.querySelector('.pomodoro-card');
    if (!pomo) return;
    var c = card.getBoundingClientRect(), r = pomo.getBoundingClientRect();
    card.style.setProperty('--pomo-top', Math.round(r.top - c.top) + 'px');
    card.style.setProperty('--pomo-right', Math.round(r.right - c.left) + 'px');
    // Vice City scene sits behind the timer row, not at the far bottom of the card.
    // The skyline stands exactly on the divider under the timer row.
    var sky = card.querySelector('.focus-sky'), skyTop = sky ? sky.getBoundingClientRect().top : c.top;
    var divEl = card.querySelector('.focus-divider'), rowEl = card.querySelector('.pomo-today-row') || pomo;
    var base = divEl ? divEl.getBoundingClientRect().top : rowEl.getBoundingClientRect().bottom + 22;
    var lb = card.querySelector('#today-leaderboard-card');
    var lbR = lb ? lb.getBoundingClientRect() : null;
    // Narrow screens (phones, iPad portrait) stack Today's leaders under the
    // timer: the scene then ends above the leaders instead of behind them,
    // and the tower stands right of the timer if there's room (2026-11-19).
    var stacked = lbR && lbR.width && lbR.top >= r.bottom - 4;
    if (stacked) base = Math.min(base, lbR.top - 8);
    card.style.setProperty('--vice-h', Math.round(base - skyTop) + 'px');
    // The Vice City tower goes in the empty gap between the timer and Today's leaders.
    var gapMid, towerOk = true;
    // Upright phones and tablets have no room beside the timer: the city
    // gets its own band at the bottom of the timer card instead (padding
    // added by .vice-stage), with the tower in the middle of it, below the
    // buttons and tips (2026-11-20, "the Vice City tower should be present
    // in every orientation, obstructing nothing").
    var stage = VICE_NIGHT && !!(stacked || !lbR || !lbR.width) && (c.right - r.right < 90);
    if (card.classList.contains('vice-stage') !== stage) {
      card.classList.toggle('vice-stage', stage);
      requestAnimationFrame(syncSkyOffset); // the band changes the layout; measure again
    }
    if (stage) {
      gapMid = (r.left + r.right) / 2 - c.left;
    } else if (stacked || !lbR || !lbR.width) {
      gapMid = (r.right + c.right) / 2 - c.left;
      towerOk = c.right - r.right >= 90;
    } else gapMid = (r.right + lbR.left) / 2 - c.left;
    card.style.setProperty('--vice-tower-x', Math.round(gapMid) + 'px');
    card.classList.toggle('vice-no-tower', !towerOk);
    if (window.ResizeObserver) {
      if (skyObserver) skyObserver.disconnect();
      skyObserver = new ResizeObserver(function () { requestAnimationFrame(syncSkyOffset); });
      skyObserver.observe(card);
      var row = card.querySelector('.pomo-today-row');
      if (row) skyObserver.observe(row);
    }
  }
  window.addEventListener('resize', syncSkyOffset);

  // Random comet showers in the Focus card (2026-11-14). Every 7 to 16s, 2 to
  // 4 short comets streak through one of the card's empty spaces (left of the
  // timer, between the timer and Today's leaders, right of the leaders), never
  // across text. Paused while the tab is hidden; off under reduced motion.
  var cometTimer = null;
  function cometZones() {
    var card = document.getElementById('focus-card');
    var pomo = card && card.querySelector('.pomodoro-card');
    if (!pomo) return [];
    var c = card.getBoundingClientRect(), p = pomo.getBoundingClientRect();
    var lead = card.querySelector('#today-leaderboard-card');
    var l = lead && lead.offsetParent ? lead.getBoundingClientRect() : null;
    var top = p.top - c.top + 10, bottom = p.bottom - c.top - 40;
    var zones = [[8, p.left - c.left - 8]];
    if (l) { zones.push([p.right - c.left + 8, l.left - c.left - 8]); zones.push([l.right - c.left + 8, c.width - 8]); }
    else zones.push([p.right - c.left + 8, c.width - 8]);
    // With the Vice skyline, comets stay above the buildings, tower and palms
    // that sit under each zone (2026-11-19, "comets falling below building level").
    var obstacles = VICE_NIGHT ? [].map.call(card.querySelectorAll('.vice-skyline, .vice-tower, .vice-palm'), function (e) { return e.getBoundingClientRect(); }) : [];
    return zones.filter(function (z) { return z[1] - z[0] >= 80; }).map(function (z) {
      var y1 = bottom;
      obstacles.forEach(function (o) {
        if (o.right - c.left > z[0] && o.left - c.left < z[1]) y1 = Math.min(y1, o.top - c.top - 14);
      });
      return { x0: z[0], x1: z[1], y0: top, y1: y1 };
    }).filter(function (z) { return z.y1 - z.y0 >= 60; });
  }
  function spawnComet(zone) {
    var sky = document.querySelector('#focus-card .focus-sky');
    if (!sky || !sky.animate) return;
    // The head starts at (x, y) and moves down-left by (dx, dy); the tail
    // trails up-right by len. Keep the whole path inside the zone.
    var wide = zone.x1 - zone.x0 > 180;
    var len = wide ? 55 + Math.random() * 30 : 28 + Math.random() * 14;
    var dx = wide ? 60 + Math.random() * 30 : 32 + Math.random() * 12, dy = dx * 0.62;
    var tailX = len * 0.85, tailY = len * 0.53;
    var xMin = zone.x0 + dx, xMax = zone.x1 - tailX;
    if (xMax < xMin) return;
    var x = xMin + Math.random() * (xMax - xMin);
    var y = zone.y0 + tailY + Math.random() * Math.max(0, zone.y1 - zone.y0 - tailY - dy);
    var el = document.createElement('i');
    el.className = 'fs-comet';
    el.style.cssText = 'left:' + Math.round(x) + 'px;top:' + Math.round(y) + 'px;width:' + Math.round(len) + 'px;';
    sky.appendChild(el);
    var a = el.animate([
      { opacity: 0, transform: 'translate(0,0) rotate(-32deg)' },
      { opacity: 0.4, offset: 0.25 },
      { opacity: 0, transform: 'translate(' + (-dx) + 'px,' + dy + 'px) rotate(-32deg)' }
    ], { duration: 850 + Math.random() * 300, easing: 'ease-out' });
    a.onfinish = function () { el.remove(); };
  }
  // Fullscreen timer comets (2026-11-20): the card's comets were never drawn
  // here, and the fullscreen layer covers the card. Each comet's whole path
  // (head travel plus tail) is checked against everything on screen and
  // tried again elsewhere if it would cross any of it.
  function zenCometObstacles(zen) {
    var sel = '.pomo-zen-clock, .pomo-zen-exit, .pomo-zen-mode, .pomo-zen-time, .pomo-zen-bar, .pomo-zen-sessions, .pomo-zen-bottom button, #pomo-zen-board, .zen-hud, ' +
      '.vice-skyline, .vice-tower, .vice-palm, .vice-blimp, .vice-road, .vice-edge, .zs-ringed, .zs-gold, .zs-blue';
    return [].filter.call(zen.querySelectorAll(sel), function (e) {
      var cs = getComputedStyle(e);
      return cs.display !== 'none' && cs.visibility !== 'hidden' && e.getBoundingClientRect().width > 0;
    }).map(function (e) { return e.getBoundingClientRect(); });
  }
  function spawnZenComet(zen) {
    var sky = zen.querySelector('.pomo-zen-sky');
    if (!sky || !sky.animate) return;
    var W = zen.clientWidth, H = zen.clientHeight, PAD = 18;
    var obs = zenCometObstacles(zen);
    for (var tries = 0; tries < 30; tries++) {
      var len = 60 + Math.random() * 50;
      var dx = 70 + Math.random() * 60, dy = dx * 0.62;
      var tailX = len * 0.85, tailY = len * 0.53;
      var x = dx + 12 + Math.random() * (W - dx - tailX - 24);
      var y = tailY + 12 + Math.random() * (H - tailY - dy - 24);
      // Path box: from the tail's far end (up-right of the start) to where
      // the head ends (down-left).
      var bx0 = x - dx - PAD, bx1 = x + tailX + PAD, by0 = y - tailY - PAD, by1 = y + dy + PAD;
      var hit = obs.some(function (o) { return o.left < bx1 && o.right > bx0 && o.top < by1 && o.bottom > by0; });
      if (hit) continue;
      var el = document.createElement('i');
      el.className = 'fs-comet';
      el.style.cssText = 'left:' + Math.round(x) + 'px;top:' + Math.round(y) + 'px;width:' + Math.round(len) + 'px;';
      sky.appendChild(el);
      var a = el.animate([
        { opacity: 0, transform: 'translate(0,0) rotate(-32deg)' },
        { opacity: 0.45, offset: 0.25 },
        { opacity: 0, transform: 'translate(' + (-dx) + 'px,' + dy + 'px) rotate(-32deg)' }
      ], { duration: 1000 + Math.random() * 350, easing: 'ease-out' });
      a.onfinish = function () { el.remove(); };
      return;
    }
  }
  function cometShower() {
    cometTimer = null;
    if (!state.focus || document.hidden) return scheduleComets();
    var zenNow = zenEl();
    if (zenNow) {
      var zn = 1 + Math.floor(Math.random() * 2);
      for (var zi = 0; zi < zn; zi++) setTimeout(function () { if (zenEl()) spawnZenComet(zenEl()); }, zi * (180 + Math.random() * 260));
      return scheduleComets();
    }
    var zones = cometZones();
    if (zones.length) {
      var zone = zones[Math.floor(Math.random() * zones.length)];
      var n = 1 + Math.floor(Math.random() * 2);
      for (var i = 0; i < n; i++) setTimeout(function () { spawnComet(zone); }, i * (180 + Math.random() * 260));
    }
    scheduleComets();
  }
  function scheduleComets() {
    if (cometTimer) return;
    try { if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return; } catch (e) {}
    cometTimer = setTimeout(cometShower, 12000 + Math.random() * 12000);
  }
  // Back on 2026-11-18, quieter: 1-2 faint comets (40% at most) every 12-24s.
  scheduleComets();
  function fitSideColSticky() {
    var side = document.querySelector('.side-col');
    if (!side) return;
    side.style.top = Math.min(SIDE_COL_GAP, window.innerHeight - side.offsetHeight - SIDE_COL_GAP) + 'px';
  }
  window.addEventListener('resize', fitSideColSticky);

  function subjectRowHtml(s, nameHtml, inline) {
    var pct = s.total ? Math.round((s.done / s.total) * 100) : 0;
    var rowClass = 'subject-row' + (isAssessment(s.subject) ? ' subject-row--assessment' : '') + (pct > 0 ? ' has-progress' : '');
    // Inline: name, bar and % on one line (subjects inside a multi-subject
    // section, 2026-10-08 "cleaner" pass).
    if (inline) {
      return '<div class="' + rowClass + ' subject-row--inline" data-subject="' + escapeAttr(s.subject) + '">' +
        '<div class="subject-row-line"><span class="subject-row-name">' + escapeHtml(s.subject) + '</span>' +
        '<div class="progress-track"><div class="progress-fill" style="width:' + pct + '%"></div></div>' +
        '<div class="subject-row-pct">' + pct + '%</div></div></div>';
    }
    return '<div class="' + rowClass + '" data-subject="' + escapeAttr(s.subject) + '">' +
      (nameHtml === '' ? '' : '<div class="subject-row-name">' + (nameHtml || escapeHtml(s.subject)) + '</div>') +
      '<div class="subject-row-line"><div class="progress-track"><div class="progress-fill" style="width:' + pct + '%"></div></div>' +
      '<div class="subject-row-pct">' + pct + '%</div></div>' +
      '</div>';
  }

  function renderSubjectBreakdown() {
    // Keep whatever's already come back from real schedule data, then
    // append any canonical GATE DA subject not already represented —
    // those show at 0% until a schedule with that subject gets uploaded
    // and synced, at which point they start progressing with each tick
    // like any other row.
    var subjects = mergeSubjectAliases(state.subjectProgress, state.student && state.student.batch);
    var byName = {};
    subjects.forEach(function (s) { byName[s.subject] = s; });
    CANONICAL_SUBJECTS.forEach(function (name) {
      if (!byName[name]) { byName[name] = { subject: name, done: 0, total: 0 }; subjects.push(byName[name]); }
    });

    // Group by GATE section, heaviest section first (GATE_DA_WEIGHTAGE).
    // A one-subject section shows the marks on the subject's own name
    // line; a multi-subject section gets a small header above its rows.
    var used = {};
    var html = GATE_DA_WEIGHTAGE.map(function (w) {
      var rows = w.subjects.filter(function (n) { return byName[n]; }).map(function (n) { used[n] = true; return byName[n]; });
      if (!rows.length) return '';
      var single = rows.length === 1;
      // One-subject section: the header already names it, so the row is
      // just the bar. Multi-subject: each row keeps its own name.
      return '<div class="subject-group' + (single ? '' : ' subject-group--multi') + '">' +
        '<div class="subject-group-head"><span>' + escapeHtml(single ? rows[0].subject : w.label) + '</span>' + weightageMarksHtml(w) + '</div>' +
        rows.map(function (r) { return single ? subjectRowHtml(r, '') : subjectRowHtml(r, null, true); }).join('') +
        '</div>';
    }).join('');

    // Anything the schedule uses that isn't a known section (a differently
    // spelled subject), then quizzes/test series last.
    var rest = subjects.filter(function (s) { return !used[s.subject] && !isAssessment(s.subject); });
    var assessments = subjects.filter(function (s) { return isAssessment(s.subject); });
    html += rest.map(function (s) { return '<div class="subject-group"><div class="subject-group-head"><span>' + escapeHtml(s.subject) + '</span></div>' + subjectRowHtml(s, '') + '</div>'; }).join('');
    html += assessments.map(function (s) { return subjectRowHtml(s); }).join('');

    return '<div class="subject-breakdown fade-in"><div class="subject-breakdown-title">Progress by subject</div>' +
      '<div class="subject-breakdown-sub">By average GATE marks, 2024 to 2026</div>' +
      html +
      '<div class="subject-breakdown-foot">General Aptitude adds ' + GA_AVG_MARKS + ' marks. <a href="/blogs/gate-da-syllabus-2027/" target="_blank" rel="noopener">Full analysis &rarr;</a></div>' +
      '</div>';
  }


  // ── Last week's top 5 by focus minutes — a section inside the shared
  // streak-champions-card (see renderCalendar), not its own separate card,
  // so it's visible immediately, not below the fold. Public/unpersonalized
  // like the live weekly leaderboard, so this shows for guests too.
  // Renders nothing at all if last week had no data yet (a brand new week,
  // or nobody used the timer) rather than showing an empty-looking
  // section — the streak section's flex:1 then naturally claims the
  // whole card alone.
  // Split out so refreshLastWeekChampions (its own smart-poll, see
  // LAST_WEEK_POLL_MS) can patch just #champions-rows in place — same
  // reason renderLeaderboardRows is split from renderLeaderboardCard.
  function renderLastWeekChampionRows() {
    var leaders = state.lastWeekLeaders || [];
    var rows = leaders.map(function (l, i) {
      var rank = LEADERBOARD_MEDALS[i] || (i + 1);
      // Same up/down arrow as the top-20 board (rankMovementHtml), just
      // compared against last week's rank in the week before it rather
      // than the previous poll — see previous_week_rank in
      // tracker-data.js's fetchLastWeekLeaders.
      return '<div class="leaderboard-row' + (i < 3 ? ' leaderboard-row--top' : '') + (l.is_me ? ' leaderboard-row--me' : '') + (l.is_live ? ' leaderboard-row--live' : '') + '">' +
        '<span class="leaderboard-rank">' + rank + '</span>' +
        '<span class="leaderboard-name"' + allTimeTitleAttr(l.all_time_minutes) + '>' + liveDotHtml(l.is_live) + escapeHtml(l.display_name) + (l.is_me ? ' <span class="leaderboard-you">You</span>' : '') + '</span>' +
        '<span class="leaderboard-time">' + formatHoursDecimal(l.total_minutes) + '</span>' +
        '</div>';
    }).join('');
    // Same "gap + own row" pattern as the in-Focus-Mode leaderboard (see
    // renderLeaderboardRows) — a viewer outside last week's top 5
    // otherwise has zero visibility into their own standing here either.
    if (state.lastWeekViewerRank) {
      rows += '<div class="leaderboard-gap">···</div>' +
        '<div class="leaderboard-row leaderboard-row--me' + (state.lastWeekViewerRank.is_live ? ' leaderboard-row--live' : '') + '">' +
        '<span class="leaderboard-rank">' + state.lastWeekViewerRank.rank + '</span>' +
        '<span class="leaderboard-name"' + allTimeTitleAttr(state.lastWeekViewerRank.all_time_minutes) + '>' + liveDotHtml(state.lastWeekViewerRank.is_live) + 'You</span>' +
        '<span class="leaderboard-time">' + formatHoursDecimal(state.lastWeekViewerRank.total_minutes) + '</span>' +
        '</div>';
    }
    return rows;
  }

  function renderLastWeekChampions() {
    var leaders = state.lastWeekLeaders || [];
    if (!leaders.length) return '';
    // Clicking anywhere on the card jumps to Focus Mode (see
    // bindCalendarEvents) — role/tabindex so it's actually reachable and
    // announced as a control, not just a div with a click listener nobody
    // but a mouse user could trigger.
    var showBadge5 = newBadgeVisible('top5');
    return '<div class="leaderboard-card champions-section clickable-card" id="champions-card" role="button" tabindex="0" data-clarity-mask="true">' +
      '<div class="leaderboard-title' + (showBadge5 ? ' has-badge' : '') + '">Last week’s champions</div>' +
      newBadgeHtml(showBadge5) +
      '<div class="leaderboard-subtitle">Top 5 by hours logged, last week</div>' +
      '<div id="champions-rows">' + renderLastWeekChampionRows() + '</div>' +
      '</div>';
  }

  // ── Today's top 10 by focus minutes — same shape as the weekly champions
  // card above, but keyed to pomo_daily_sessions (see fetchTodayLeaders in
  // tracker-data.js) so it resets by construction every midnight IST
  // instead of every Monday. Shown inside Focus Mode next to the timer,
  // not on the main checklist — unlike the weekly one, this only makes
  // sense to a student who's actually about to start a session. No rank-
  // movement arrow (rankMovementHtml with no previous rank just renders
  // its empty column) — there's no "yesterday's leaderboard" concept to
  // compare against, only real-time same-day rank. Renders nothing on a
  // fresh day before anyone's logged time yet, same as the weekly card.
  // Today's card and the weekly top-5 champions card both show hours (to 1
  // decimal place) rather than raw minutes — e.g. 30 -> "0.5h", 145 ->
  // "2.4h" — since these smaller-count boards don't read as meaningfully
  // in bare minutes; the top-20 board (many more students, wider spread of
  // totals) keeps plain minutes.
  function formatHoursDecimal(minutes) {
    return (minutes / 60).toFixed(1) + 'h';
  }

  // Hover-a-name tooltip showing all-time total minutes across the whole
  // program (see all_time_minutes in schema.sql). Reads a value that's
  // already present on every leaderboard row/viewer-rank object from the
  // initial fetch (pomodoro-leaderboard.js / fetchLastWeekLeaders /
  // fetchTodayLeaders all now select it alongside display_name), so this
  // costs zero extra requests — the explicit reason a cached
  // students.all_time_minutes column was used instead of a live per-hover
  // SUM query. Emits a `data-alltime` attribute, NOT the native `title`
  // attribute — a first pass used `title` (zero extra markup/JS/styling
  // needed), but a real user report ("still nothing on hover") after
  // repeated attempts made clear the browser's native tooltip is too
  // unreliable/invisible in practice (inconsistent dwell timing across
  // browsers/OSes, easy to miss, and a screenshot can't even confirm
  // whether it fired). setupAllTimeTooltip() (below) renders a real,
  // deliberately-styled tooltip off this data attribute instead, so it's
  // guaranteed visible rather than dependent on the browser's own
  // native-tooltip behavior.
  function allTimeTitleAttr(minutes) {
    if (!Number.isFinite(minutes)) return '';
    // Just the number here — showAllTimeTooltip (below) builds the actual
    // "label + colored number" markup from it, since a plain data
    // attribute can only ever hold a flat string, not two differently-
    // styled pieces.
    return ' data-alltime="' + Math.round(minutes / 60) + '"';
  }

  // Monday through today, inclusive — matches mondayOf()'s own local-date
  // parsing convention rather than weekStartIST's UTC one, since this
  // only ever runs client-side against todayIso(), the same date basis
  // mondayOf() already expects. Used by weeklyPaceStatusHtml (see
  // renderLeaderboardRows) to turn a raw weekly total into a daily pace.
  function weeklyDaysElapsed() {
    var monday = mondayOf(todayIso());
    var diffDays = Math.round((new Date(todayIso() + 'T00:00:00') - new Date(monday + 'T00:00:00')) / 86400000);
    return diffDays + 1;
  }

  // A single shared tooltip element (lazily created once, reused for
  // every leaderboard name) rather than one per row — cheap, and there's
  // only ever one hover at a time anyway. Positioned via `position: fixed`
  // off the hovered element's own real bounding rect, appended directly
  // to <body> — deliberately NOT nested inside the leaderboard card's own
  // DOM, since at least one card this needs to work inside
  // (.streak-champions-card, wrapping #champions-card's rows) has
  // `overflow: hidden` on an ancestor, which would silently clip an
  // absolutely-positioned-within-the-card tooltip for rows near either
  // edge. `position: fixed` + appending to <body> sidesteps that
  // entirely, regardless of which of the three leaderboard cards a name
  // is hovered in.
  var allTimeTooltipEl = null;
  function getAllTimeTooltipEl() {
    if (!allTimeTooltipEl) {
      allTimeTooltipEl = document.createElement('div');
      allTimeTooltipEl.className = 'alltime-tooltip';
      document.body.appendChild(allTimeTooltipEl);
    }
    return allTimeTooltipEl;
  }
  function showAllTimeTooltip(target) {
    var hours = target.getAttribute('data-alltime');
    if (!hours) return;
    var el = getAllTimeTooltipEl();
    // Minimal muted label + the number itself in the accent color — two
    // separate spans (.alltime-tooltip-label/-value, styled in
    // gate-da-progress-tracker.html), not one flat string, so the number
    // can actually read as a distinct, colored figure rather than plain
    // text. hours is always a plain digit string (Math.round in
    // allTimeTitleAttr), never user-supplied, so this is safe to build via
    // innerHTML without escaping.
    var html = '<span class="alltime-tooltip-label">All time</span> <span class="alltime-tooltip-value">' + hours + 'h</span>';
    // Explains each badge right where it's actually contextual — this
    // hover already exists on every leaderboard (weekly/today/last-week),
    // not just the weekly board where the on-row chips render, so this
    // is also the one place a student's earned badges are ever explained
    // on the two boards that don't show the chips at all. Recomputed
    // from the same hours figure rather than a second data attribute —
    // effortBadgesHtml already derives tier membership from hours alone.
    var earnedTiers = EFFORT_TIERS.filter(function (t) { return Number(hours) >= t.minHours; });
    if (earnedTiers.length) {
      html += '<div class="alltime-tooltip-badges">' + earnedTiers.map(function (t) {
        return '<span class="alltime-tooltip-badge-row"><span class="leaderboard-effort-badge leaderboard-effort-badge--' + t.key + '">' + t.icon + '</span>' + t.name + ' · ' + t.minHours + '+ hrs</span>';
      }).join('') + '</div>';
    }
    el.innerHTML = html;
    el.classList.add('visible');
    var rect = target.getBoundingClientRect();
    // Measured AFTER content + .visible are set, so offsetWidth/Height
    // reflect this tooltip's real rendered size, not a stale/zero one
    // from before it had content.
    var tipW = el.offsetWidth;
    var tipH = el.offsetHeight;
    var left = rect.left;
    if (left + tipW > window.innerWidth - 8) left = window.innerWidth - tipW - 8;
    if (left < 8) left = 8;
    var top = rect.top - tipH - 8;
    if (top < 8) top = rect.bottom + 8; // flip below when there's no room above
    el.style.left = left + 'px';
    el.style.top = top + 'px';
  }
  function hideAllTimeTooltip() {
    if (allTimeTooltipEl) allTimeTooltipEl.classList.remove('visible');
  }
  // Delegated on document, bound exactly once (called from init()) —
  // NOT bound per-row, since leaderboard rows are wholesale regenerated
  // on every poll tick (refreshLeaderboard/refreshLastWeekChampions/
  // applyLiveCountUpdate's callers) across three separate boards, which
  // would mean constantly re-binding (and leaking) per-element listeners
  // otherwise. mouseover/mouseout (not mouseenter/mouseleave, which don't
  // bubble and so can't be delegated this way) with a relatedTarget check
  // so a hover moving between the name text and its own child (the live
  // dot) doesn't flicker the tooltip hide/show.
  // True while the last pointer was a finger or pen. After a tap, iPads and
  // phones fire fake mouseover/mouseout events; the hover handlers below
  // ignore those, otherwise a tap on an About icon would open its bubble
  // (fake mouseover) and the click right after would toggle it shut again.
  var lastPointerTouch = false;
  document.addEventListener('pointerdown', function (e) { lastPointerTouch = e.pointerType !== 'mouse'; }, true);
  document.addEventListener('pointermove', function (e) { if (e.pointerType === 'mouse') lastPointerTouch = false; }, true);

  // Touch screens never show the browser's hover tooltips (the `title`
  // attribute), so on a tap this shows that same text in a small bubble:
  // hourly bars, busy meter, timer bars, streak balls, badges, the live
  // dot, a greyed-out Skip, a locked task. Things that already do
  // something when tapped (links, enabled buttons, checkboxes) are left
  // alone. Disabled buttons swallow taps, so they're found by position
  // (CSS lets taps pass through them on touch screens).
  var touchTipEl = null, touchTipAnchor = null, touchTipTimer = null;
  function hideTouchTip() {
    touchTipAnchor = null;
    clearTimeout(touchTipTimer);
    if (touchTipEl) touchTipEl.classList.remove('visible');
  }
  function showTouchTip(anchor, text) {
    if (!touchTipEl) {
      touchTipEl = document.createElement('div');
      touchTipEl.className = 'alltime-tooltip touch-tip';
      touchTipEl.setAttribute('data-clarity-mask', 'true');
      document.body.appendChild(touchTipEl);
    }
    touchTipAnchor = anchor;
    touchTipEl.textContent = text;
    touchTipEl.classList.add('visible');
    var rect = anchor.getBoundingClientRect();
    var w = touchTipEl.offsetWidth, h = touchTipEl.offsetHeight;
    var left = rect.left + rect.width / 2 - w / 2;
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
    var top = rect.top - h - 8;
    if (top < 8) top = rect.bottom + 8;
    touchTipEl.style.left = left + 'px';
    touchTipEl.style.top = top + 'px';
    clearTimeout(touchTipTimer);
    touchTipTimer = setTimeout(hideTouchTip, 3500);
  }
  function setupTouchTips() {
    document.addEventListener('click', function (e) {
      if (!lastPointerTouch) return;
      var app = document.getElementById('app');
      var t = e.target.closest && e.target.closest('[title]');
      if (t && !(app && app.contains(t))) t = null;
      if (!t && app) {
        var x = e.clientX, y = e.clientY;
        var dis = app.querySelectorAll('button[disabled][title]');
        for (var i = 0; i < dis.length; i++) {
          var r = dis[i].getBoundingClientRect();
          if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) { t = dis[i]; break; }
        }
      }
      var interactive = t && !t.disabled && t.closest('a, button, input, select, textarea, [role="button"], label:not(.locked)');
      var text = t && !interactive ? (t.getAttribute('title') || '').trim() : '';
      if (!text || touchTipAnchor === t) { hideTouchTip(); return; }
      showTouchTip(t, text);
    });
    window.addEventListener('scroll', hideTouchTip, { passive: true });
  }

  function setupAllTimeTooltip() {
    // Touch: tap a name to show its all-time hours, tap it again or
    // anywhere else (or scroll) to hide.
    var tappedName = null;
    document.addEventListener('click', function (e) {
      if (!lastPointerTouch) return;
      var target = e.target.closest && e.target.closest('.leaderboard-name[data-alltime]');
      var titled = e.target.closest && e.target.closest('[title]');
      if (target && titled && target.contains(titled) && titled !== target) target = null; // a badge/live dot inside the name gets its own tap tip
      if (target && !e.target.closest('.leaderboard-about-chip, .leaderboard-about-icon, [data-about-hint]') && tappedName !== target) {
        showAllTimeTooltip(target); tappedName = target; return;
      }
      if (tappedName) { hideAllTimeTooltip(); tappedName = null; }
    });
    window.addEventListener('scroll', function () { if (tappedName) { hideAllTimeTooltip(); tappedName = null; } }, { passive: true });
    document.addEventListener('mouseover', function (e) {
      if (lastPointerTouch) return;
      var target = e.target.closest && e.target.closest('.leaderboard-name[data-alltime]');
      // The About bubble icon sits inside the name span — hovering it
      // shows its own bubble instead, never both stacked on top of each other.
      if (target && e.target.closest('.leaderboard-about-chip, .leaderboard-about-icon, [data-about-hint]')) { hideAllTimeTooltip(); return; }
      if (target) showAllTimeTooltip(target);
    });
    document.addEventListener('mouseout', function (e) {
      if (lastPointerTouch) return;
      var target = e.target.closest && e.target.closest('.leaderboard-name[data-alltime]');
      if (target && !target.contains(e.relatedTarget)) hideAllTimeTooltip();
    });
  }

  // Hover tooltip on the top-of-page "Rename" link, showing how many
  // voluntary renames are left this month (see voluntaryRenamesLeft).
  // Reuses .alltime-tooltip's own box/label/value CSS (styled in
  // gate-da-progress-tracker.html) for visual consistency with the
  // leaderboard's own hover tooltip, as its own separate singleton
  // element/mechanism rather than folding into showAllTimeTooltip —
  // that one's trigger (many repeated leaderboard rows) and content
  // (an hours figure plus an effort-badge lookup) are both more
  // involved than this one needs. Native `title` deliberately not used
  // here either, same reasoning as setupAllTimeTooltip's own comment —
  // a real prior report already showed native tooltips aren't reliably
  // visible on this site.
  var renameTooltipEl = null;
  function getRenameTooltipEl() {
    if (!renameTooltipEl) {
      renameTooltipEl = document.createElement('div');
      renameTooltipEl.className = 'alltime-tooltip';
      document.body.appendChild(renameTooltipEl);
    }
    return renameTooltipEl;
  }
  function showRenameTooltip(target) {
    // Two mutually exclusive attributes, set by renderIdentityLine
    // depending on whether the student is currently gated — see its own
    // comment for why these can't share one meaning/wording. Only one is
    // ever present on a given render.
    var gateLeft = target.getAttribute('data-gate-tries-left');
    var voluntaryLeft = target.getAttribute('data-renames-left');
    if (gateLeft === null && voluntaryLeft === null) return;
    var el = getRenameTooltipEl();
    var html;
    if (gateLeft !== null) {
      html = gateLeft === ''
        ? '<span class="alltime-tooltip-label">Checking your tries…</span>' // brief window before tracker-data resolves — see state.gateTriesLeft's own comment
        : gateLeft === '0'
          ? '<span class="alltime-tooltip-label">Out of tries. Reach out to our team on Discord</span>'
          : '<span class="alltime-tooltip-value">' + gateLeft + '</span> <span class="alltime-tooltip-label">' + (gateLeft === '1' ? 'try' : 'tries') + ' left to fix this</span>';
    } else {
      html = Number(voluntaryLeft) > 0
        ? '<span class="alltime-tooltip-value">' + voluntaryLeft + '</span> <span class="alltime-tooltip-label">' + (voluntaryLeft === '1' ? 'rename' : 'renames') + ' left this month</span>'
        : '<span class="alltime-tooltip-label">No renames left, resets on the 1st</span>';
    }
    el.innerHTML = html;
    el.classList.add('visible');
    var rect = target.getBoundingClientRect();
    var tipW = el.offsetWidth;
    var tipH = el.offsetHeight;
    var leftPos = rect.left;
    if (leftPos + tipW > window.innerWidth - 8) leftPos = window.innerWidth - tipW - 8;
    if (leftPos < 8) leftPos = 8;
    var top = rect.top - tipH - 8;
    if (top < 8) top = rect.bottom + 8; // flip below when there's no room above
    el.style.left = leftPos + 'px';
    el.style.top = top + 'px';
  }
  function hideRenameTooltip() {
    if (renameTooltipEl) renameTooltipEl.classList.remove('visible');
  }
  // Delegated on document (not bound directly to the button), same
  // reasoning as setupAllTimeTooltip: renderIdentityLine regenerates
  // this markup on every renderCalendar() call, so a per-element
  // listener would mean constantly re-binding. Bound to the WRAPPER
  // span, not the button itself — see renderIdentityLine's own comment
  // on why a disabled button won't reliably dispatch mouseover.
  function setupRenameTooltip() {
    // Touch: a disabled Rename button can't be tapped, so tapping it shows
    // why (out of renames/tries) for a few seconds instead.
    var renameTipTimer = null;
    document.addEventListener('click', function (e) {
      if (!lastPointerTouch) return;
      var target = e.target.closest && e.target.closest('.rename-toggle-wrap[data-renames-left], .rename-toggle-wrap[data-gate-tries-left]');
      var btn = target && target.querySelector('#rename-toggle');
      if (target && btn && btn.disabled) {
        showRenameTooltip(target);
        clearTimeout(renameTipTimer);
        renameTipTimer = setTimeout(hideRenameTooltip, 2500);
      }
    });
    document.addEventListener('mouseover', function (e) {
      if (lastPointerTouch) return;
      var target = e.target.closest && e.target.closest('.rename-toggle-wrap[data-renames-left], .rename-toggle-wrap[data-gate-tries-left]');
      if (target) showRenameTooltip(target);
    });
    document.addEventListener('mouseout', function (e) {
      if (lastPointerTouch) return;
      var target = e.target.closest && e.target.closest('.rename-toggle-wrap[data-renames-left], .rename-toggle-wrap[data-gate-tries-left]');
      if (target && !target.contains(e.relatedTarget)) hideRenameTooltip();
    });
  }

  // Split from renderTodayLeaders (below) so refreshLeaderboard can patch
  // just the rows on its smart-poll (see LEADERBOARD_POLL_MS), same reason renderLeaderboardRows is
  // split from renderLeaderboardCard — replacing the whole card would
  // replay its .fade-in entrance every refresh.
  // animate: staggers each row in with a fade+rise+bounce on genuine page
  // load/visit (see renderTodayLeaders/renderLeaderboardCard) — shared by
  // both the daily top-10 and weekly top-20 boards. Deliberately NOT
  // passed by refreshLeaderboard's poll-driven patch, same "don't replay
  // an entrance effect on a routine background update" discipline already
  // used for .fade-in elsewhere on this page (see CLAUDE.md's known-
  // gotchas list), just applied per-row here instead of to a whole card.
  function leaderboardRowEnterAttrs(animate, index) {
    if (!animate) return '';
    return ' leaderboard-row--enter" style="animation-delay:' + (index * 45) + 'ms';
  }

  function renderTodayLeaderboardRows(animate) {
    var leaders = state.todayLeaders || [];
    if (!leaders.length) return '';
    var rows = leaders.map(function (l, i) {
      var rank = LEADERBOARD_MEDALS[i] || (i + 1);
      return '<div class="leaderboard-row' + (i < 3 ? ' leaderboard-row--top' : '') + (l.is_me ? ' leaderboard-row--me' : '') + (l.is_live ? ' leaderboard-row--live' : '') + leaderboardRowEnterAttrs(animate, i) + '">' +
        '<span class="leaderboard-rank">' + rank + '</span>' +
        rankMovementHtml(i + 1) +
        '<span class="leaderboard-name"' + allTimeTitleAttr(l.all_time_minutes) + '>' + liveDotHtml(l.is_live) + '<span class="lb-name-text">' + escapeHtml(l.display_name) + '</span>' + aboutIconHtml(l.about, l.display_name, l.is_me) + (l.is_me ? ' <span class="leaderboard-you">You</span>' : '') + '</span>' +
        '<span class="leaderboard-time">' + formatHoursDecimal(l.total_minutes) + '</span>' +
        '</div>';
    }).join('');
    if (state.todayViewerRank) {
      rows += '<div class="leaderboard-gap">···</div>' +
        '<div class="leaderboard-row leaderboard-row--me' + (state.todayViewerRank.is_live ? ' leaderboard-row--live' : '') + leaderboardRowEnterAttrs(animate, leaders.length) + '">' +
        '<span class="leaderboard-rank">' + state.todayViewerRank.rank + '</span>' +
        rankMovementHtml(state.todayViewerRank.rank) +
        '<span class="leaderboard-name"' + allTimeTitleAttr(state.todayViewerRank.all_time_minutes) + '>' + liveDotHtml(state.todayViewerRank.is_live) + 'You' + aboutIconHtml(state.todayViewerRank.about, null, true) + '</span>' +
        '<span class="leaderboard-time">' + formatHoursDecimal(state.todayViewerRank.total_minutes) + '</span>' +
        '</div>';
    }
    return rows;
  }

  function renderTodayLeaders() {
    if (!state.todayLeaders.length) return '';
    return '<div class="leaderboard-card fade-in" id="today-leaderboard-card" data-clarity-mask="true">' +
      '<div class="leaderboard-title-row"><div class="leaderboard-title">Today’s leaders</div>' + aboutEditButtonHtml('about-edit-btn--inline') + '</div>' +
      '<div class="leaderboard-subtitle">Top 10 by hours logged · Today</div>' +
      '<div id="today-leaderboard-rows">' + renderTodayLeaderboardRows(true) + '</div>' +
      '</div>';
  }

  // ── Completion heatmap for the visible month — compact, secondary,
  // placed at the bottom of the page rather than up top. ────────────
  function heatLevel(day) {
    if (!day || !day.tasks.length) return 0;
    var total = day.tasks.length;
    var done = day.tasks.filter(function (t) { return t.completed; }).length;
    // Untouched (nothing ticked yet) renders the same dotted "0" state as a
    // day with nothing scheduled — color only appears once real progress
    // has been made, not just because content exists for that day.
    if (done === 0) return 0;
    if (done === total) return 4;
    return done / total < 0.5 ? 2 : 3;
  }

  // Month calendar ("at a glance"), redesigned 2026-10-08: each day shows
  // its number and one state instead of a GitHub-style intensity:
  // done / partly done / missed (signed-in students only) / upcoming /
  // rest (nothing scheduled, not clickable). A summary line sits under the
  // title, and tapping a day scrolls the checklist to it (see
  // jumpToChecklistDay). heatLevel() stays for anything else that uses it.
  function heatState(day, dateStr) {
    if (!day || !day.tasks.length) return 'rest';
    var total = day.tasks.length;
    var done = day.tasks.filter(function (t) { return t.completed; }).length;
    if (done === total) return 'done';
    if (done > 0) return 'partial';
    return (state.student && dateStr < todayIso()) ? 'missed' : 'upcoming';
  }
  function heatCellLabel(day, dateStr) {
    var d = new Date(dateStr + 'T00:00:00');
    var when = d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    if (!day || !day.tasks.length) return when + ': nothing scheduled';
    var done = day.tasks.filter(function (t) { return t.completed; }).length;
    return when + ': ' + done + ' of ' + day.tasks.length + ' done';
  }
  function heatmapSummaryText() {
    var today = todayIso();
    var scheduled = state.days.filter(function (d) { return d.tasks.length; });
    if (!scheduled.length) return 'Nothing scheduled this month';
    if (!state.student) return scheduled.length + ' days with tasks this month';
    var due = scheduled.filter(function (d) { return d.date <= today; });
    if (!due.length) {
      var first = new Date(scheduled[0].date + 'T00:00:00');
      return 'Starts ' + first.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    }
    var done = due.filter(function (d) { return heatState(d, d.date) === 'done'; }).length;
    var missed = due.filter(function (d) { return heatState(d, d.date) === 'missed'; }).length;
    return done + ' of ' + due.length + ' days done' + (missed ? ' · ' + missed + ' to catch up' : '');
  }
  function heatCellHtml(day, dateStr, dayNum, today) {
    var st = heatState(day, dateStr);
    var cls = 'heatmap-cell hm-' + st + (dateStr === today ? ' is-today' : '');
    var label = escapeAttr(heatCellLabel(day, dateStr));
    if (st === 'rest') return '<div class="' + cls + '" data-date="' + dateStr + '" title="' + label + '"><span class="hm-num">' + dayNum + '</span></div>';
    return '<button type="button" class="' + cls + '" data-date="' + dateStr + '" title="' + label + '" aria-label="' + label + '"><span class="hm-num">' + dayNum + '</span></button>';
  }
  function renderHeatmap() {
    var parts = state.month.split('-').map(Number);
    var year = parts[0], month = parts[1];
    var daysInMonth = new Date(year, month, 0).getDate();
    var firstDow = new Date(year, month - 1, 1).getDay();
    var leadBlanks = firstDow === 0 ? 6 : firstDow - 1;
    var today = todayIso();
    var byDate = {};
    state.days.forEach(function (d) { byDate[d.date] = d; });

    var cells = '';
    ['M', 'T', 'W', 'T', 'F', 'S', 'S'].forEach(function (l) { cells += '<div class="heatmap-dow">' + l + '</div>'; });
    for (var i = 0; i < leadBlanks; i++) cells += '<div class="heatmap-blank"></div>';
    for (var day = 1; day <= daysInMonth; day++) {
      var dateStr = year + '-' + pad(month) + '-' + pad(day);
      cells += heatCellHtml(byDate[dateStr], dateStr, day, today);
    }
    var legend = '<span class="hm-key"><i class="hm-swatch hm-done"></i>Done</span>' +
      '<span class="hm-key"><i class="hm-swatch hm-partial"></i>Partly</span>' +
      (state.student ? '<span class="hm-key"><i class="hm-swatch hm-missed"></i>Missed</span>' : '');
    // No "Upcoming" entry: it's the plain default look (removed on request).

    return '<div class="heatmap-card fade-in">' +
      '<div class="heatmap-head"><span class="heatmap-title">' + monthLabel(state.month) + '</span>' +
      '<span class="heatmap-summary" id="heatmap-summary">' + escapeHtml(heatmapSummaryText()) + '</span></div>' +
      '<div class="heatmap-grid">' + cells + '</div>' +
      '<div class="heatmap-legend">' + legend + '</div></div>';
  }

  // Scrolls the checklist to a day tapped in the month calendar, opening
  // its week first if collapsed, and briefly highlights it.
  function jumpToChecklistDay(date) {
    var target = date === todayIso() ? document.querySelector('.today-card') : document.querySelector('.day[data-date="' + date + '"]');
    if (!target) return;
    var week = target.closest('.week');
    if (week && state.collapsedWeeks.has(week.dataset.week)) toggleWeek(week.dataset.week);
    setTimeout(function () {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      target.classList.remove('hm-flash'); void target.offsetWidth; target.classList.add('hm-flash');
      setTimeout(function () { target.classList.remove('hm-flash'); }, 1600);
    }, week && week.querySelector('.week-body-wrap.expanded') ? 0 : 380);
  }

  // Exam countdown + subject breakdown. Streak lives in its own separate
  // #streak-panel (see renderCalendar) rather than being rebuilt here —
  // it's driven by its own async fetch (refreshStreak), and regenerating
  // its whole card on every task toggle meant the entire streak-hero
  // (flame, glow, label) replayed its fade-in-from-nothing entrance every
  // single tick, instead of just the number changing.
  function buildStatsPanelHtml() {
    var html = '';

    if (EXAM_DATE) {
      // Real date, not the Aug-1-floored todayIso() — this countdown has no
      // reason to sit frozen just because the demo schedule clamp hasn't
      // expired yet; it should tick down every actual calendar day.
      var daysLeft = daysTillExam();
      html += '<div class="exam-countdown-wrap">' +
        '<div class="exam-countdown fade-in">' +
        // Stops read the same --pomo-g1/g2/g3 vars as the Pomodoro ring
        // (set on #app, an ancestor of this element — see
        // applyPomoGradient), with the original Sunset hex values as the
        // var() fallback, so this matches .exam-countdown-num's own
        // gradient exactly and re-themes live with the same swatch pick.
        '<span class="exam-countdown-icon"><svg width="19" height="19" viewBox="0 0 24 24" fill="none"><defs><linearGradient id="exam-icon-grad" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" style="stop-color:var(--pomo-g1,#FF7FB7)"/><stop offset="55%" style="stop-color:var(--pomo-g2,#A78BFA)"/><stop offset="100%" style="stop-color:var(--pomo-g3,#4D8BFF)"/></linearGradient></defs><rect x="3" y="5" width="18" height="16" rx="3" stroke="url(#exam-icon-grad)" stroke-width="1.7"/><path d="M3 9.5h18M8 3v4M16 3v4" stroke="url(#exam-icon-grad)" stroke-width="1.7" stroke-linecap="round"/></svg></span>' +
        '<span class="exam-countdown-body"><span class="exam-countdown-num" id="exam-countdown-num" data-days="' + daysLeft + '">0</span> days till GATE</span></div>' +
        '</div>';
    }

    return html;
  }

  // Counts #exam-countdown-num up from 0 to its real value on every
  // Focus Mode render (buildStatsPanelHtml only runs inside renderCalendar's
  // state.focus branch, so this fires whenever Focus Mode is actually
  // (re)entered, not on every unrelated re-render — same reasoning that
  // already lets other .fade-in entrances replay there without looking
  // spammy). Skips straight to the final value under prefers-reduced-motion.
  function animateExamCountdown() {
    var el = document.getElementById('exam-countdown-num');
    if (!el) return;
    var target = parseInt(el.getAttribute('data-days'), 10);
    if (isNaN(target)) return;
    if (quietRender || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) {
      el.textContent = target;
      return;
    }
    // 1.15s exponential ease-out — decelerates much harder into the landing
    // than a plain cubic would (most of the climb happens in the first
    // third, then it visibly settles into the last few numbers rather than
    // arriving at a constant clip), which reads as a more deliberate,
    // premium count rather than a linear-ish digit flip. The .pop class
    // fires exactly on arrival for a small overshoot-and-settle bounce —
    // see its own comment in the CSS.
    var duration = 1150;
    var start = null;
    function tick(ts) {
      if (start === null) start = ts;
      var progress = Math.min(1, (ts - start) / duration);
      var eased = progress >= 1 ? 1 : 1 - Math.pow(2, -10 * progress);
      el.textContent = Math.round(eased * target);
      if (progress < 1) {
        requestAnimationFrame(tick);
      } else {
        el.textContent = target;
        el.classList.add('pop');
      }
    }
    requestAnimationFrame(tick);
  }

  // "Day X/180" badge for the main checklist page — day 1 is Aug 1, same
  // start as the schedule itself. A big gradient stat (same visual
  // language as .streak-number) rather than a pill, since the whole
  // point is for it to read as the page's headline number, not a small
  // status chip. Same reasoning for using realTodayIso() over the
  // Aug-1-floored todayIso(): this should tick forward on every actual
  // calendar day, not sit frozen at "Day 1" for a visitor arriving before
  // the schedule technically starts.
  function renderProgramDayBadge() {
    var today = realTodayIso();
    var program = BATCH_PROGRAMS[effectiveScoutBatch()] || BATCH_PROGRAMS.C || BATCH_PROGRAMS[Object.keys(BATCH_PROGRAMS)[0]];
    var dayNum = program.countsToExam
      // Day 1 is the first day of the plan, when GATE is exactly 120 days
      // away (2026-10-09, the first day with tasks); it showed Day 0 until
      // 2026-10-09 ("should today be day 1?"). Day 120 is the day before
      // the exam.
      ? Math.max(0, program.length + 1 - daysTillExam(program.examDate))
      : Math.max(1, Math.round((new Date(today) - new Date(program.start)) / 864e5) + 1);
    dayNum = Math.min(dayNum, program.length);
    var plan = planProgressHtml(program, dayNum);
    var day = '<div class="program-day-num">' + dayNum + '</div>' +
      '<div class="program-day-label">Day of ' + program.length + '</div>';
    // With a plan bar ("120 Days - 70 Marks"), the day count, progress and
    // marks live in one plain card (simplified 2026-10-03: "too clumsy").
    if (plan) {
      return '<div class="program-day-badge program-card fade-in">' + plan + '</div>';
    }
    return '<div class="program-day-badge fade-in">' + day + '</div>';
  }

  // Overall plan progress, for batches flagged overallBar in
  // BATCH_PROGRAMS ("120 Days - 70 Marks", a focused plan aiming for 70
  // marks rather than the whole syllabus). Every task in the student's own
  // batch schedule counts equally, quizzes included, from the raw
  // subject-progress totals (not the "Progress by subject" view, which
  // merges aliases and scales AI). Only for a signed-in student viewing
  // their own batch: a guest or a student previewing another batch has no
  // real progress there to show.
  function planProgressTotals() {
    var done = 0, total = 0;
    (state.subjectProgress || []).forEach(function (s) { done += s.done || 0; total += s.total || 0; });
    var frac = total ? done / total : 0;
    var program = BATCH_PROGRAMS[state.student && state.student.batch] || {};
    // Marks covered: the plan aims at targetMarks (70), so finishing a
    // share of it covers that share of the target. Fixed denominator.
    return { done: done, total: total, pct: Math.round(frac * 100), target: program.targetMarks || 0, note: program.marksNote || '', marks: Math.round(frac * (program.targetMarks || 0)) };
  }
  // The marks number counts up from 0 once per page visit (not on every
  // re-render, and not on the quiet cached-to-fresh swap), then pops; a
  // gold "+N credit(s) earned" pops up in the ticked task's row on a gain.
  var planMarksCounted = false;
  function planMarksHtml(t) {
    if (!t.target) return '';
    var start = planMarksCounted || quietRender ? t.marks : 0;
    return '<span class="plan-marks" id="plan-progress-marks"><b id="plan-marks-num" data-marks="' + t.marks + '">' + start + '</b> / ' + t.target + ' marks' + (t.note ? ' <span class="plan-marks-note">(' + escapeHtml(t.note) + ')</span>' : '') + '</span>';
  }
  function animatePlanMarks() {
    var el = document.getElementById('plan-marks-num');
    if (!el || planMarksCounted) return;
    planMarksCounted = true;
    var target = parseInt(el.getAttribute('data-marks'), 10) || 0;
    if (!target || quietRender || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) { el.textContent = target; return; }
    var duration = 1100, start = null;
    function tick(ts) {
      if (start === null) start = ts;
      var p = Math.min(1, (ts - start) / duration);
      el.textContent = Math.round((p >= 1 ? 1 : 1 - Math.pow(2, -10 * p)) * target);
      if (p < 1) requestAnimationFrame(tick);
      else { el.textContent = target; var chip = document.getElementById('plan-progress-marks'); if (chip) { chip.classList.remove('bump'); void chip.offsetWidth; chip.classList.add('bump'); } }
    }
    requestAnimationFrame(tick);
  }
  // No task counts on screen: the plan's total grows as more of the
  // schedule gets loaded, so "N of M" would keep shifting under the
  // student. A short line keyed to the milestone reached instead.
  var PLAN_MILESTONES = [25, 50, 75];
  function planProgressMessage(pct, done) {
    if (pct >= 100) return 'Plan complete. Every task done!';
    if (pct >= 75) return 'Final stretch. Keep it going';
    if (pct >= 50) return 'Halfway there';
    if (pct >= 25) return 'A quarter of the plan done';
    if (done > 0) return 'Off the mark. Keep ticking';
    return 'Tick your first task to get moving';
  }
  function planMilestonesHtml(pct) {
    return PLAN_MILESTONES.map(function (m) {
      return '<span class="plan-ms' + (pct >= m ? ' reached' : '') + '" data-ms="' + m + '" style="left:' + m + '%"></span>';
    }).join('');
  }
  function planProgressHtml(program, dayNum) {
    if (!program.overallBar || !state.student || effectiveScoutBatch() !== state.student.batch) return '';
    var t = planProgressTotals();
    if (!t.total) return '';
    return '<div class="plan-progress" id="plan-progress" data-pct="' + t.pct + '">' +
      '<div class="plan-progress-line"><span class="plan-day">Day <b>' + dayNum + '</b> of ' + program.length + '</span>' +
      '<span class="plan-progress-pct" id="plan-progress-pct">' + t.pct + '%</span></div>' +
      '<div class="plan-track"><div class="plan-fill" id="plan-progress-fill" style="width:' + t.pct + '%"></div>' + planMilestonesHtml(t.pct) + '</div>' +
      '<div class="plan-progress-foot">' + planMarksHtml(t) + '<span class="plan-progress-msg" id="plan-progress-msg">' + planProgressMessage(t.pct, t.done) + '</span></div>' +
      '</div>';
  }
  // Marks as of the last data the page has shown, tracked here rather than
  // read off the plan card so the "+N credit earned" pill also works in
  // Focus Mode, where that card isn't rendered. Set from applyTrackerData.
  var lastPlanMarks = null;
  function showCreditGain(gained) {
    var row = lastTickedRow;
    lastTickedRow = null;
    if (!row || !document.body.contains(row)) return;
    var old = row.querySelector('.task-gain');
    if (old) old.parentNode.removeChild(old);
    var gain = document.createElement('span');
    gain.className = 'task-gain';
    gain.textContent = '+' + gained + (gained === 1 ? ' credit earned' : ' credits earned');
    // Right after the task's own text (inside .task-text), not pushed to
    // the far edge of the row; the plan card (if shown) just pops numbers.
    (row.querySelector('.task-text') || row).appendChild(gain);
    setTimeout(function () { if (gain.parentNode) gain.parentNode.removeChild(gain); }, 2000);
  }
  function refreshPlanProgress() {
    var program = BATCH_PROGRAMS[state.student && state.student.batch] || {};
    var t = planProgressTotals();
    var prevMarks = lastPlanMarks;
    lastPlanMarks = t.marks;
    var gained = prevMarks === null ? 0 : t.marks - prevMarks;
    if (program.overallBar && gained > 0 && !isPreviewingOtherBatch()) showCreditGain(gained);
    else lastTickedRow = null;
    var box = document.getElementById('plan-progress');
    if (!box) return;
    var prev = parseInt(box.getAttribute('data-pct'), 10) || 0;
    box.setAttribute('data-pct', t.pct);
    document.getElementById('plan-progress-fill').style.width = t.pct + '%';
    var pctEl = document.getElementById('plan-progress-pct');
    pctEl.textContent = t.pct + '%';
    document.getElementById('plan-progress-msg').textContent = planProgressMessage(t.pct, t.done);
    var marksEl = document.getElementById('plan-progress-marks');
    var numEl = document.getElementById('plan-marks-num');
    if (marksEl && numEl) {
      numEl.setAttribute('data-marks', t.marks);
      numEl.textContent = t.marks;
      if (gained > 0) { marksEl.classList.remove('bump'); void marksEl.offsetWidth; marksEl.classList.add('bump'); }
    }
    Array.prototype.forEach.call(box.querySelectorAll('.plan-ms'), function (m) {
      m.classList.toggle('reached', t.pct >= parseInt(m.getAttribute('data-ms'), 10));
    });
    if (t.pct > prev) {
      // Restart the one-shot pop (remove, reflow, re-add); a milestone
      // crossing also flashes the bar.
      pctEl.classList.remove('bump'); void pctEl.offsetWidth; pctEl.classList.add('bump');
      if (PLAN_MILESTONES.some(function (m) { return prev < m && t.pct >= m; }) || t.pct >= 100) {
        box.classList.remove('milestone'); void box.offsetWidth; box.classList.add('milestone');
      }
    }
  }

  // Re-fetches the global per-subject totals (a tick anywhere in the
  // schedule, not just this month, can change them) and patches each
  // row's bar/percentage in place — no innerHTML replace, so the
  // .subject-breakdown card (which carries .fade-in) never gets
  // recreated and never replays its entrance animation.
  function refreshSubjectProgress() {
    return api('/subject-progress?email=' + encodeURIComponent(state.student.email))
      .then(function (r) {
        state.subjectProgress = r.subjects || [];
        mergeSubjectAliases(state.subjectProgress, state.student && state.student.batch).forEach(function (s) {
          var row = document.querySelector('.subject-row[data-subject="' + CSS.escape(s.subject) + '"]');
          if (!row) return;
          var pct = s.total ? Math.round((s.done / s.total) * 100) : 0;
          var fill = row.querySelector('.progress-fill');
          var label = row.querySelector('.subject-row-pct');
          if (fill) fill.style.width = pct + '%';
          if (label) label.textContent = pct + '%';
          row.classList.toggle('has-progress', pct > 0);
        });
        refreshPlanProgress();
      })
      .catch(function () { /* non-critical — leave last known values on screen */ });
  }

  // Same idea for a single heatmap cell — just flip its data-level
  // attribute (CSS handles the color via the existing [data-level="n"]
  // selectors) instead of rebuilding the whole grid.
  function patchHeatmapCell(date) {
    var day = state.days.find(function (d) { return d.date === date; });
    var cell = document.querySelector('.heatmap-cell[data-date="' + date + '"]');
    if (cell) {
      var st = heatState(day, date);
      cell.classList.remove('hm-done', 'hm-partial', 'hm-missed', 'hm-upcoming', 'hm-rest');
      cell.classList.add('hm-' + st);
      var label = heatCellLabel(day, date);
      cell.setAttribute('title', label);
      if (cell.hasAttribute('aria-label')) cell.setAttribute('aria-label', label);
    }
    var sum = document.getElementById('heatmap-summary');
    if (sum) sum.textContent = heatmapSummaryText();
  }

  // Updates one day card's status badge in place (e.g. Missed → Complete
  // once its last task is ticked) without touching its open/closed state
  // or any other day card on the page.
  function patchDayStatus(date) {
    var day = state.days.find(function (d) { return d.date === date; });
    if (!day) return;
    var el = document.querySelector('.day[data-date="' + date + '"]');
    if (!el) return;
    var status = dayStatus(day);
    if (status === 'today') return;
    el.classList.remove('day--complete', 'day--missed', 'day--upcoming');
    el.classList.add('day--' + status);
    var count = el.querySelector('.day-count');
    if (count) count.textContent = dayCountLabel(day);
  }

  // Recomputes the "N days incomplete before today" banner and patches it
  // in place — ticking a missed day's task changes this count but doesn't
  // touch the today-card itself otherwise, so it was going stale until the
  // next full re-render (month nav or reload).
  function refreshCatchupWarn() {
    var today = todayIso();
    var count = state.days.filter(function (d) { return d.date < today && dayStatus(d) === 'missed'; }).length;
    var card = document.querySelector('.today-card');
    if (!card) return;
    var warn = card.querySelector('.catchup-warn');
    if (count > 0) {
      var text = '⚠️ ' + count + ' day' + (count === 1 ? '' : 's') +
        ' incomplete before today. Today’s content builds on those, so consider catching up first.';
      if (warn) {
        warn.textContent = text;
      } else {
        warn = document.createElement('div');
        warn.className = 'catchup-warn';
        warn.textContent = text;
        var dateEl = card.querySelector('.today-date');
        if (dateEl) dateEl.insertAdjacentElement('afterend', warn);
      }
    } else if (warn) {
      warn.remove();
    }
  }

  // Explicit rename only, via the "Rename" link below — separate from
  // registration, which recognizes a returning student by email and
  // deliberately ignores a differently-typed name (see register.js).
  // While gated, the saved display_name IS the flagged content itself —
  // rename.js's synchronous check saves the new name unconditionally
  // BEFORE deciding whether to gate over it (see its own comment), so a
  // student who typed a slur has that exact slur sitting in
  // display_name right now. Echoing it back in plain view anywhere on
  // screen would broadcast the exact inappropriate text, the opposite
  // of what gating exists to prevent — a real, direct report from a
  // screenshot: "i put a slur and it's showing the slur as my name
  // here." Used everywhere this page would otherwise show
  // state.student.display_name while state.needsRename is true.
  function identityDisplayName() {
    if (state.needsRename) return 'Your name';
    return escapeHtml(state.student.display_name);
  }

  function renderIdentityLine() {
    if (!state.student) return 'Browsing as guest, tick a task to save your progress';
    // Whenever the rename GATE box itself is what's actually on screen
    // (Focus Mode, gated, and nothing higher-priority — like a
    // malpractice freeze — pre-empting it, see pomoGateState), it
    // already renders its own full working rename form right below this
    // one. Showing a second, separate form up here duplicated the exact
    // same action twice on screen at once — direct feedback, from a
    // real screenshot showing both open simultaneously: "that's bad
    // design." Suppressed in that one specific case only — everywhere
    // else (the checklist, where the gate box never renders at all; or
    // a freeze pre-empting the rename gate) this stays the ONLY way to
    // fix a gate, so it stays fully interactive below, unchanged.
    if (state.needsRename && state.focus && pomoGateState() === 'rename') {
      // No name, no note here at all — the gate box right below already
      // says all of this itself (title, body, hint), so repeating any
      // of it up here was pure redundant clutter once the name itself
      // was masked out (direct follow-up: "isn't it better to remove
      // every text except the not you button?"). "Not you?" is kept
      // since it's the one thing here the gate box doesn't cover.
      return '<button id="not-you">' + notYouLabel() + '</button>';
    }
    if (state.renameLimitMessage) {
      // Only ever reachable while NOT gated (see the click handler's own
      // guard), so the real name is always safe to show here regardless.
      return escapeHtml(state.student.display_name) + ' &middot; <span class="rename-error">' + escapeHtml(state.renameLimitMessage) + '</span> <button type="button" id="rename-limit-ok">OK</button>';
    }
    if (state.renaming) {
      // Pre-fills with the current name to edit, same as ever, EXCEPT
      // while gated — there the "current name" is the flagged content
      // itself, so it starts blank instead (matching the gate's own
      // form, which has never pre-filled at all) rather than reflecting
      // the exact inappropriate text back into a visible input field.
      var prefill = state.needsRename ? '' : escapeAttr(state.student.display_name);
      return '<form id="rename-form" class="rename-form">' +
        '<input id="rename-input" type="text" value="' + prefill + '" maxlength="60" required autocomplete="name" placeholder="Pick a new name">' +
        '<button type="submit" class="rename-save">Save</button>' +
        '<button type="button" id="rename-cancel" class="rename-cancel">Cancel</button>' +
        (state.renameError ? '<span class="rename-error">' + escapeHtml(state.renameError) + '</span>' : '') +
        '</form>';
    }
    // This same button routes to the gated-resolution flow whenever the
    // student is currently gated (rename.js branches server-side on
    // needs_rename, not on which client form was used to submit) — so
    // its own displayed cap/tooltip must match THAT flow's real limit
    // (state.gateTriesLeft), not the separate voluntary-rename one, or
    // the two end up showing two different "tries left" numbers for
    // what reads as the exact same concept (caught directly from a real
    // screenshot: "1 rename left" up top vs "3 tries left" in the gate
    // below, for the same account at the same moment). Also matters
    // functionally, not just cosmetically: a gated student who's
    // separately exhausted their voluntary cap must still be able to
    // open this form — it's their only way to fix a gate from outside
    // Focus Mode, where the gate's own form isn't on screen at all.
    var gated = !!state.needsRename;
    var renamesLeft = gated ? state.gateTriesLeft : voluntaryRenamesLeft();
    var disabled = gated ? renamesLeft === 0 : renamesLeft <= 0;
    // Wrapped in its own span rather than putting the data attribute
    // directly on the button: a hover listener bound to the BUTTON
    // itself wouldn't reliably fire once it's disabled — disabled form
    // controls don't dispatch mouse events in Chrome/Firefox, by design,
    // the same way they don't dispatch click. Binding to this always-
    // enabled wrapper sidesteps that so the tooltip still works right
    // when it matters most (explaining why the button is greyed out).
    var wrapAttr = gated
      ? ' data-gate-tries-left="' + (typeof renamesLeft === 'number' ? renamesLeft : '') + '"'
      : ' data-renames-left="' + renamesLeft + '"';
    return identityDisplayName() + ' &middot; ' +
      '<span class="rename-toggle-wrap"' + wrapAttr + '>' +
      '<button id="rename-toggle"' + (disabled ? ' disabled' : '') + '>Rename</button>' +
      '</span>' +
      ' &middot; <button id="not-you">' + notYouLabel() + '</button>' +
      // Only for accounts with no progress yet: those are the students who
      // may have used a different email before.
      (authOn() && authLinkWindowOpen() && !gated && accountLooksNew()
        ? '<span class="old-email-line"><button id="old-email">Had progress under another email? Tell us</button></span>' : '');
  }

  function renderCalendar() {
    // A full innerHTML replace below can remove the exact element a
    // custom tooltip (showAllTimeTooltip/showRenameTooltip) is currently
    // anchored to without a clean mouseout ever firing on it — leaving
    // the tooltip's own singleton element (appended to <body>, so it
    // survives the replace untouched) stuck visibly showing stale
    // content that no longer corresponds to anything on screen. Caught
    // directly from a real screenshot: entering Focus Mode right after
    // hovering the top "Rename" control left its now-irrelevant
    // "N renames left this month" tooltip still floating on screen over
    // the gate's own, unrelated note. Hiding both unconditionally here
    // — safe even before either tooltip has ever shown, since both
    // guard on their own element existing first — means neither can
    // ever survive a re-render it wasn't part of.
    hideAllTimeTooltip();
    hideRenameTooltip();
    hideAboutBubble();
    var today = todayIso();
    var todayDay = state.days.find(function (d) { return d.date === today; });
    // Before a batch's very first scheduled day (e.g. "120 Days - 70 Marks"
    // before Oct 9), the Today card previews that first day instead of
    // showing nothing (direct request 2026-10-07). Only on the current month
    // that is the batch's own start month, so a browsed future month never
    // previews its first day.
    var firstDayPreview = null;
    if (!todayDay && state.days.length && state.days[0].date > today &&
        state.month === currentMonthStr() && BATCH_SCHEDULE_START[effectiveScoutBatch()] === state.month) {
      firstDayPreview = state.days[0];
    }
    // dayStatus() itself already only ever returns 'missed' for a
    // signed-in student (see its guest guard), so this is naturally empty
    // for guests without needing a separate check here too.
    var missedBefore = state.days.filter(function (d) { return d.date < today && dayStatus(d) === 'missed'; });

    var html = '';
    if (state.stale) {
      html += state.staleError
        ? '<div class="stale-note stale-note--err">Couldn’t refresh, showing saved data. <button type="button" id="stale-retry">Retry</button></div>'
        : '<div class="stale-note">Updating…</div>';
    }
    // Reflects whichever batch's calendar is actually being shown below
    // it (effectiveScoutBatch() for a registered student, who may be
    // scouting something other than their own real batch) — not
    // necessarily state.student.batch itself.
    //
    // The picker sits inline right next to the title, not as its own
    // centered block below it — that centered-chip version (and an even
    // smaller centered variant) were both tried and rejected ("still the
    // position feels off" / "it just doesn't feel right"). Once actually
    // screenshotted side by side, the real problem was visible: a
    // centered chip has nothing connecting it to anything else on the
    // page — it just floats alone in the gap between the title and the
    // day-streak number, regardless of how it's sized. Inline with the
    // h1 (a small context tag beside a page title, the same shape as an
    // "environment switcher" next to a dashboard heading) reads as
    // belonging to the title instead of orphaned in empty space. Not
    // shown at all in Focus Mode — see the comment on batch-picker-wrap
    // below for why.
    html += '<div class="roadmap-head"><h1>' + escapeHtml(programTitle(effectiveScoutBatch())) + '</h1>' +
      (state.focus ? '' : renderBatchPicker()) +
      '</div>';
    // Exit Focus sits in the same row as the identity line (not floating
    // alone in the blank space above the timer card) — .roadmap-sub is
    // already a space-between flex row, so it lands opposite the name/
    // rename/streak text for free.
    html += '<div class="roadmap-sub">' +
      '<div class="roadmap-sub-left" data-clarity-mask="true">' + renderIdentityLine() + '</div>' +
      '<div class="roadmap-sub-right">' +
      // Same invite as the footer/contact links on every other page.
      '<a class="discord-join" href="' + DISCORD_INVITE_URL + '" target="_blank" rel="noopener">' + DISCORD_ICON_SVG + '<span><span class="dj-join">Join </span>Discord</span></a>' +
      (state.focus ?
        // Left-arrow, not the old X — "go back to the checklist" reads
        // calmer than "cancel/close", which is what an X implies. See
        // the CSS for why this whole control reads much quieter than
        // before: it's the least-used button on this screen.
        '<button id="focus-toggle" class="focus-toggle active">' +
        '<svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M19 12H5M5 12L11 6M5 12L11 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
        ' Exit focus</button>' : '') +
      '</div></div>';
    // Not shown at all in Focus Mode — Focus Mode has no calendar/
    // schedule content whatsoever (see the state.focus branch below), so
    // there's nothing for "which batch am I viewing" to apply to; every
    // lookup in bindCalendarEvents is already null-guarded, so simply not
    // rendering these is safe.
    if (!state.focus) html += renderBatchScoutBanner() + renderBatchMigrationWarning();

    if (!state.focus) html += '<div class="page-grid"><div class="main-col">';
    if (!state.focus) html += renderClubBanner();

    if (!state.focus) {
      // Was centered relative to the whole page-grid width (including
      // .side-col's space) before this moved inside .main-col — visibly
      // drifted right of the heading/Focus button above it, which are
      // both constrained to .main-col's narrower width. Centering here
      // instead actually lines it up with them.
      // Focus mode (2026-10-08, "too congested"): a student's plan card
      // and the Focus button share one row (card left, a tall purple
      // Focus tile right) instead of stacking three boxes; visitors, who
      // have no plan card, get the full-width Focus bar instead. Both are
      // desktop only (see CSS), like Focus Mode itself.
      var badgeHtml = renderProgramDayBadge();
      if (badgeHtml.indexOf('program-card') !== -1) {
        html += '<div class="program-day-badge-wrap program-row">' + badgeHtml +
          '<div class="focus-tile-wrap fade-in"><button id="focus-toggle" class="focus-toggle focus-tile"><span class="focus-toggle-icon" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5"/><path d="M10 2h4"/></svg></span>Focus mode</button></div></div>';
      } else {
        html += '<div class="program-day-badge-wrap">' + badgeHtml + '</div>';
        html += '<div class="focus-cta fade-in"><div class="focus-cta-text"><span class="focus-cta-title">Ready to study?</span>' +
          '<span class="focus-cta-sub">Pomodoro timer, today\'s tasks and the live leaderboard in one view.</span></div>' +
          '<button id="focus-toggle" class="focus-toggle"><span class="focus-toggle-icon" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5"/><path d="M10 2h4"/></svg></span>Focus mode</button></div>';
      }
      // One shared card, not two side by side — same pattern as Focus
      // Mode's own unified card (countdown/timer/today/leaderboard as
      // sections with a divider, not stacked separate floating cards).
      // Visible immediately without scrolling, instead of all the way
      // down in .side-col. Renders nothing at all (see
      // renderLastWeekChampions) when there's no data, in which case
      // #streak-panel's flex:1 just naturally claims the whole card alone.
      // Champions only (the streak moved into the plan card, 2026-10-08);
      // nothing at all when there's no leaderboard data.
      var championsHtml = renderLastWeekChampions();
      if (championsHtml) html += '<div class="streak-champions-card fade-in">' + championsHtml + '</div>';

      html += '<div class="month-nav"><button id="prev-month" aria-label="Previous month"' +
        (state.month <= batchStartMonth(effectiveScoutBatch()) ? ' disabled' : '') + '>&larr;</button>' +
        '<span class="month-label">' + monthLabel(state.month) + '</span>' +
        '<button id="next-month" aria-label="Next month"' +
        (state.latestScheduledMonth && state.month >= state.latestScheduledMonth ? ' disabled' : '') + '>&rarr;</button></div>';
    }

    if (state.focus) {
      // Rendered as its own standalone element, outside .focus-card — see
      // .exam-countdown-wrap. Used to live as the card's first flex child,
      // sharing its border/background with the ring/leaderboard section
      // below; several attempts at separating the two with an internal
      // divider/glow were all rejected, so this makes them genuinely two
      // separate boxes instead of one continuous card with an internal seam.
      html += buildStatsPanelHtml();
      html += '<div class="focus-card fade-in" id="focus-card">';
      // The 2 AM Club as the card's own top band (2026-11-13: "can't this be
      // integrated with the card below?").
      html += renderClubBanner(true);
      // Permanent night-sky moon for the card; CSS hides it while the 2 AM
      // Club band (which has its own moon) is showing.
      html += '<span class="focus-moon" aria-hidden="true"><span class="club-crescent"></span></span>';
      // Toned down 2026-11-18 ("too clumsy"): just the star field, the moon
      // and one occasional shooting star; the planets and comet showers went.
      html += '<div class="focus-sky" aria-hidden="true">' + viceSceneHtml() + '<span class="fs-shoot"></span></div>';
      // Side by side in the timer's own empty space at wide viewports, one
      // above the other on narrow ones — see .pomo-today-row. Works fine
      // with just one child too (renderTodayLeaders returns '' on a fresh
      // day with no data yet), flex doesn't need a second item to lay out.
      html += '<div class="pomo-today-row">' + renderPomodoro() + renderTodayLeaders() + '</div>';
      html += '<div class="focus-divider"></div>';
      // Always rendered, even with no tasks today — the hourly bar graph
      // and busy meter live on this card's right half and are batch-wide
      // data, not about today's checklist, so they shouldn't vanish on an
      // empty day (direct report: "where is the bar graph and busy meter").
      html += renderTodayCard(todayDay || firstDayPreview, missedBefore.length, true, !todayDay && !!firstDayPreview);
      html += '<div class="focus-divider"></div>';
      html += renderLeaderboardCard();
      html += '</div>'; // focus-card
    } else if (todayDay) {
      html += renderTodayCard(todayDay, missedBefore.length);
    } else if (firstDayPreview) {
      html += renderTodayCard(firstDayPreview, 0, false, true);
    }

    if (!state.focus) {
      var otherDays = state.days.filter(function (d) { return d.date !== today; });
      // Pre-grouped into weeks (rather than opening/closing the wrapping
      // divs inline as each day streams past) so each week's status badge
      // can be computed from its full day list before that week's markup
      // is written out.
      var weeks = [];
      otherDays.forEach(function (day) {
        var wk = mondayOf(day.date);
        var lastWeek = weeks[weeks.length - 1];
        if (!lastWeek || lastWeek.key !== wk) weeks.push({ key: wk, days: [day] });
        else lastWeek.days.push(day);
      });
      weeks.forEach(function (week, idx) {
        var weekOpen = !state.collapsedWeeks.has(week.key);
        var status = weekStatusInfo(week.days);
        html += '<div class="week" data-week="' + week.key + '">' +
          '<div class="week-label" role="button" tabindex="0" aria-expanded="' + weekOpen + '">' +
          '<svg class="week-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none"><path d="M9 6L15 12L9 18" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
          '<span class="week-name">Week ' + (idx + 1) + '</span>' +
          '<span class="week-range">' + weekRangeLabel(week.key) + '</span>' +
          '<span class="week-status ' + status.cls + '">' + status.label + '</span></div>' +
          '<div class="week-body-wrap' + (weekOpen ? ' expanded' : '') + '"><div class="week-body-inner"><div class="week-list">' +
          week.days.map(renderDay).join('') +
          '</div></div></div></div>';
      });

      if (!state.days.length) {
        html += state.latestScheduledMonth
          ? '<p class="center-note">Nothing scheduled for ' + monthLabel(state.month) + ' yet.</p>'
          : scheduleComingSoonHtml();
      }

      html += '</div>'; // main-col
      // Progress by subject first, beside the plan card (both about overall
      // progress and marks); the month calendar below it, beside the
      // checklist it jumps into (swapped 2026-10-08, "can the positioning
      // be better?").
      html += '<div class="side-col">' + renderClubBanner('side') +
        '<div id="subject-panel">' + renderSubjectBreakdown() + '</div>' +
        '<div id="heatmap-panel">' + renderHeatmap() + '</div>' +
        '</div>'; // side-col
      html += '</div>'; // page-grid
    }

    app.innerHTML = html;
    app.classList.toggle('is-stale', !!state.stale);
    var staleRetry = document.getElementById('stale-retry');
    if (staleRetry) staleRetry.addEventListener('click', function () { loadMonth(state.month); });
    bindCalendarEvents();
    observeFadeIns();
    fitSideColSticky();
    animateExamCountdown();
    animatePlanMarks();
    observeHourlyActivityReveal();
    // Ancestor-level fallback for the very first paint of a saved
    // non-default preset — #pomo-card's own inline style (see
    // renderPomodoro) already gets this right on its own, but the
    // countdown chip sits outside .focus-card as a sibling, so it needs
    // #app itself carrying the vars too (see applyPomoGradient's comment).
    // Unconditional, not just `if (state.focus)` — the Today card's
    // hourly-activity bars (see .hourly-bar-fill) now also read these
    // vars off #app, and that card renders on the plain checklist too,
    // not only inside Focus Mode, so the theme needs to be live there as
    // well, not just while a Pomodoro session is actually visible.
    // applyPomoGradient() is documented safe to call even where
    // #pomo-card doesn't exist (a no-op for that one element).
    applyPomoGradient();
    maybeAutoZen();
    // state.lastWeekLeaders/lastWeekViewerRank are already fresh at this
    // point (set earlier in loadMonth's resolve, before renderCalendar is
    // called) — unlike the top-20 card in Focus Mode, this one doesn't
    // need a separate post-fetch hook (see refreshLeaderboard).
    // Only for an actual top-5 finish, not just "logged some minutes last
    // week" — narrower than the confetti trigger used to be (that also
    // covered lastWeekViewerRank, i.e. any placement at all).
    armConfetti('champions-card', 'top5-' + mondayOf(todayIso()),
      state.lastWeekLeaders.some(function (l) { return l.is_me; }));
    // Same key + condition as refreshLeaderboard's arming call below — a
    // real bug, confirmed by testing: these used to be two different keys
    // ('today5-'/'today10-') for what's the same card/event, so a student
    // ranked today got confetti twice in quick succession (once here on
    // Focus Mode entry, once moments later when the leaderboard's own
    // refresh call fired). state.todayViewerRank is already fresh at this
    // point too (set earlier in loadMonth's resolve, same as
    // state.todayLeaders — see the comment above), so it's safe to check
    // here as well, not just in the refresh path.
    armConfetti('today-leaderboard-card', 'today-' + todayIso(),
      state.todayLeaders.some(function (l) { return l.is_me; }) || !!state.todayViewerRank);
    // The "NEW" badge itself needs no post-render arming anymore — see
    // newBadgeHtml, called directly from renderLastWeekChampions/
    // renderLeaderboardCard as part of building the HTML string.
    // First-ever streak celebration — a true one-time thing (permanent
    // key, not scoped to the current week like the leaderboards above),
    // fires the first time this student's streak is ever seen at exactly
    // 1. Armed here for the initial page-load case; refreshStreak below
    // handles the case where a task toggle is what makes it 1.
    armConfetti('streak-panel', 'first-streak', state.streak === 1);
  }

  function pomoDurationFor(mode) {
    if (mode === 'work') return pomoSettings.work * 60;
    var isLongBreak = pomo.completedSessions > 0 && pomo.completedSessions % pomoSettings.cycle === 0;
    return (isLongBreak ? pomoSettings.longBreak : pomoSettings.shortBreak) * 60;
  }

  function formatPomoTime(totalSeconds) {
    var m = Math.floor(totalSeconds / 60), s = totalSeconds % 60;
    return pad(m) + ':' + pad(s);
  }

  // Real bug, confirmed directly against production: one student's
  // pomo_active_session.completed_sessions reached 1033 and kept
  // climbing — a tab that's continuously active (real completions keep
  // happening, so it never reloads) means applyPomoActiveState's own
  // day-scoping (pomoSavedIsFromToday) never gets a chance to catch the
  // rollover, since every real completion re-saves with a fresh "saved
  // today" timestamp regardless of how many real calendar days the
  // underlying count has actually accumulated across. That earlier fix
  // only ever covered "midnight passes while idle, then a stale blob gets
  // read on the next save/restore" — not "midnight passes while actively
  // ticking, with no restore ever happening at all." Checked live at both
  // points that actually change or display completedSessions —
  // pomoAdvance (every real completion) and updatePomoDisplay (every
  // per-second tick while a phase is running) — so this self-corrects
  // regardless of how long the tab has been open, not just at reload time.
  function pomoResetSessionsIfNewDay() {
    var today = todayIso();
    if (pomo.completedSessionsDate !== today) {
      pomo.completedSessions = 0;
      pomo.completedSessionsDate = today;
    }
  }

  function pomoDotsText() {
    var filled = pomo.completedSessions % pomoSettings.cycle;
    var dots = '';
    for (var i = 0; i < pomoSettings.cycle; i++) dots += (i < filled ? '🍅' : '⚪');
    return dots;
  }

  // The dots alone are easy to miss/misread at a glance (tiny, same shape,
  // color is the only distinguishing signal) — this spells out the same
  // count as text underneath.
  // Vice background: the session dots become "wanted" stars (2026-11-19,
  // "the wanted stars in place of session count"), one per session in the
  // cycle, filled as they're done. The text form stays for screen readers.
  function pomoStarsHtml() {
    var filled = pomo.completedSessions % pomoSettings.cycle, out = '';
    var star = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.8l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 16.8l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/></svg>';
    for (var i = 0; i < pomoSettings.cycle; i++) out += '<i class="ws' + (i < filled ? ' on' : '') + '">' + star + '</i>';
    return '<span class="wanted-stars" role="img" aria-label="' + filled + ' of ' + pomoSettings.cycle + ' focus sessions done">' + out + '</span>';
  }
  function setPomoDots(el) {
    if (!el) return;
    if (VICE_NIGHT) { var h = pomoStarsHtml(); if (el.getAttribute('data-stars') !== h) { el.setAttribute('data-stars', h); el.innerHTML = h; } }
    else el.textContent = pomoDotsText();
  }
  function pomoSessionLabel() {
    var filled = pomo.completedSessions % pomoSettings.cycle;
    return filled + ' / ' + pomoSettings.cycle + ' sessions';
  }

  // Created lazily on the first real click of Start, Skip, or the settings
  // panel's test-sound button — any of those is a genuine user gesture, and
  // creating the context inside one is what makes the browser start it
  // "running" instead of auto-suspended. Called from every place that can
  // trigger a chime (not just Start) because Skip can fire a chime without
  // Start ever having been pressed first.
  function ensurePomoAudioCtx() {
    try {
      if (!pomoAudioCtx) {
        var Ctx = window.AudioContext || window.webkitAudioContext;
        pomoAudioCtx = new Ctx();
      } else if (pomoAudioCtx.state === 'suspended') {
        pomoAudioCtx.resume();
      }
    } catch (e) { /* Web Audio unsupported — chime just won't play */ }
  }

  // Two-tone chime via Web Audio — no audio asset to manage, and it's a
  // one-shot synthesized tone rather than a decoded/streamed file, so
  // there's nothing to preload or fail to load. Gain peaks at 0.5 (up from
  // an initial 0.25, which several people testing on laptop speakers
  // reported as inaudible) — still calling ensurePomoAudioCtx() defensively
  // here too, in case this ever gets called before any gesture has fired.
  //
  // finishedMode picks which phase just ended: an ascending pair for a
  // finished work session (entering a break — the "reward" chime) vs. a
  // descending pair for a finished break (back to work), so the two are
  // tellable apart by ear alone. Defaults to the work-session chime when
  // called with no argument (the Test sound button plays both explicitly).
  function playPomoChime(finishedMode) {
    try {
      ensurePomoAudioCtx();
      var ctx = pomoAudioCtx;
      if (!ctx) return;
      var freqs = finishedMode === 'break' ? [784, 659] : [660, 880];
      freqs.forEach(function (freq, i) {
        var osc = ctx.createOscillator();
        var gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.frequency.value = freq;
        var start = ctx.currentTime + i * 0.18;
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.5, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.45);
        osc.start(start);
        osc.stop(start + 0.45);
      });
    } catch (e) { /* Web Audio unsupported/blocked — not critical */ }
  }

  // ---- Time left in the browser tab title (2026-11-18) ----
  // Students keep this tab in the background while studying elsewhere, so
  // the title shows what's left. Background tabs only tick about once a
  // minute after a while (browser throttling), so a hidden tab shows whole
  // minutes rather than seconds that would look frozen.
  var POMO_BASE_TITLE = document.title;
  function updatePomoTitle() {
    if (POMO_BASE_TITLE === undefined) return; // called before this block ran
    var label = pomo.mode === 'work' ? 'Focus' : 'Break';
    var paused = !pomo.running && pomo.secondsLeft > 0 && pomo.secondsLeft < pomo.totalSeconds;
    var t;
    if (!pomo.running && !paused) t = POMO_BASE_TITLE;
    else {
      var left = document.hidden ? Math.max(1, Math.ceil(pomo.secondsLeft / 60)) + 'm left' : formatPomoTime(pomo.secondsLeft);
      t = (pomo.running ? '' : 'Paused ') + left + ' · ' + label + ' · TAAI';
    }
    if (document.title !== t) document.title = t;
  }
  document.addEventListener('visibilitychange', updatePomoTitle);

  // ---- Fullscreen focus view (2026-11-18) ----
  // Just the time, the phase and a thin progress bar on a dark screen, for a
  // second monitor or a phone propped on the desk. Uses the browser's real
  // fullscreen where it can and keeps the screen awake while open.
  var zenWakeLock = null;
  function zenEl() { return document.getElementById('pomo-zen'); }
  // The fullscreen button glows until it's been used once in this browser
  // (2026-11-19, "a little glow so that users notice it").
  var ZEN_SEEN_KEY = 'taai_zen_seen_v1';
  function zenSeen() { try { return localStorage.getItem(ZEN_SEEN_KEY) === '1'; } catch (e) { return true; } }
  // On phones (website and app) Focus mode opens straight into the
  // fullscreen timer (direct request 2026-11-21). Once per visit to Focus
  // mode: Exit fullscreen leaves the student on the card until they leave
  // Focus mode and come back.
  var zenAutoOpened = false;
  function isPhoneDevice() { return isTouchScreen() && !isTabletDevice(); }
  function maybeAutoZen() {
    if (!state.focus) { zenAutoOpened = false; return; }
    if (zenEl()) { refreshZenBoard(); return; }
    if (zenAutoOpened || !isPhoneDevice()) return;
    zenAutoOpened = true;
    openPomoZen();
  }
  function openPomoZen() {
    try { localStorage.setItem(ZEN_SEEN_KEY, '1'); } catch (e) { /* fine */ }
    var zb = document.getElementById('pomo-zen-open'); if (zb) zb.classList.remove('is-new');
    if (zenEl()) return;
    var el = document.createElement('div');
    el.id = 'pomo-zen';
    // zen-web (2026-11-27): the phone WEBSITE, where sessions can't run (Start
    // shows the install-the-app steps), so its fullscreen view is a plain
    // preview without the game extras. The installed app keeps them.
    el.className = 'pomo-zen' + (isPhoneDevice() ? ' zen-phone' + (isStandaloneApp() ? '' : ' zen-web') : '');
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Fullscreen timer');
    el.innerHTML =
      // A few faint planets in the corners (2026-11-19: only here, not on the card).
      '<div class="pomo-zen-sky" aria-hidden="true">' + viceSceneHtml() + (VICE_NIGHT ? viceBlimpHtml() : '') + '<span class="zs-ringed"></span><span class="zs-gold"></span><span class="zs-blue"></span></div>' +
      (VICE_NIGHT ? viceHudHtml() : '') +
      '<div class="pomo-zen-top"><span class="pomo-zen-topleft"><span class="pomo-zen-clock" id="pomo-zen-clock"></span></span>' +
      '<button type="button" class="pomo-zen-exit" id="pomo-zen-exit" aria-label="Exit fullscreen">' +
      '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg><span>Exit</span></button></div>' +
      '<div class="pomo-zen-center">' +
      '<div class="pomo-zen-mode" id="pomo-zen-mode"></div>' +
      '<div class="pomo-zen-time" id="pomo-zen-time"></div>' +
      '<div class="pomo-zen-bar"><div class="pomo-zen-bar-fill" id="pomo-zen-bar-fill"></div></div>' +
      '<div class="pomo-zen-sessions" id="pomo-zen-sessions"></div>' +
      '</div>' +
      // Reset, Start/Pause, Skip and Settings (2026-11-22: on phones the
      // fullscreen timer is the whole of Focus mode, so it needs them all).
      '<div class="pomo-zen-bottom">' +
      '<button type="button" class="pomo-zen-side" id="pomo-zen-reset" aria-label="Reset" title="Reset">' + POMO_ICON_RESET + '</button>' +
      '<button type="button" class="pomo-zen-toggle" id="pomo-zen-toggle"></button>' +
      '<button type="button" class="pomo-zen-side" id="pomo-zen-skip" aria-label="Skip">' + POMO_ICON_SKIP + '</button>' +
      '<button type="button" class="pomo-zen-side pomo-zen-gear" id="pomo-zen-settings" aria-label="Timer settings" title="Timer settings">' +
      '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg></button>' +
      // Phones, session running on another device (2026-11-23): shown in
      // place of the buttons above (same row, so it sits where they do); the
      // big time counts that session down.
      '<div class="pomo-zen-else">' +
      '<button type="button" class="pomo-zen-toggle pomo-zen-switch" id="pomo-zen-switch">' +
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 7h11l-3-3M17 17H6l3 3"/></svg>' +
      '<span>Switch to this phone</span></button>' +
      '<p class="pomo-zen-else-note">No time is lost, and it counts once.</p>' +
      '</div>' +
      '</div>' +
      '<aside class="pomo-zen-board" id="pomo-zen-board" data-clarity-mask="true" aria-label="Today\'s top 10"></aside>';
    document.body.appendChild(el);
    refreshZenBoard();
    document.body.classList.add('pomo-zen-active');
    // Phones: Focus mode is the fullscreen timer, so Exit leaves Focus mode
    // altogether and lands on the tracker page (direct request 2026-11-22).
    document.getElementById('pomo-zen-exit').addEventListener('click', function () {
      closePomoZen();
      if (isPhoneDevice() && state.focus) exitFocus();
    });
    document.getElementById('pomo-zen-toggle').addEventListener('click', function () {
      if (!state.student && !pomo.running && !focusStartBlocked()) { closePomoZen(); pomoToggleRun(); return; }
      pomoToggleRun();
      updatePomoDisplay();
    });
    document.getElementById('pomo-zen-reset').addEventListener('click', function () { pomoReset(); updatePomoZen(); });
    document.getElementById('pomo-zen-skip').addEventListener('click', function () { pomoSkip(); updatePomoZen(); });
    // Settings live on the card: leave fullscreen and open the panel there
    // (it doesn't reopen by itself until Focus mode is left and re-entered).
    document.getElementById('pomo-zen-settings').addEventListener('click', function () {
      closePomoZen();
      var panel = document.getElementById('pomo-settings');
      if (!panel) return;
      panel.hidden = false;
      setTimeout(function () { panel.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, 60);
    });
    // Controls fade out after a few seconds without the mouse moving.
    var idleT;
    function wake() { el.classList.remove('is-idle'); clearTimeout(idleT); idleT = setTimeout(function () { el.classList.add('is-idle'); }, 3000); }
    el.addEventListener('pointermove', wake);
    el.addEventListener('pointerdown', wake);
    wake();
    var root = document.documentElement;
    var req = root.requestFullscreen || root.webkitRequestFullscreen;
    // Touch screens skip real browser fullscreen: iPad Safari draws its own
    // close button over Exit there and leaves a strip of the page showing
    // at the bottom (2026-11-19). The overlay alone fills the screen.
    if (req && !isTouchScreen()) { try { var r = req.call(root); if (r && r.catch) r.catch(function () {}); } catch (e) { /* overlay alone is fine */ } }
    if (navigator.wakeLock && navigator.wakeLock.request) {
      navigator.wakeLock.request('screen').then(function (l) { zenWakeLock = l; }).catch(function () {});
    }
    updatePomoZen();
    syncZenCity();
    var exitBtn = document.getElementById('pomo-zen-exit');
    if (exitBtn) exitBtn.focus({ preventScroll: true });
  }
  // Upright phones: the city grows up to just under Start, so there's no
  // empty band between the timer and the scene on taller phones (2026-11-21:
  // "the GTA theme was a lot below the clock").
  function syncZenCity() {
    var z = zenEl();
    if (!z || !z.classList.contains('zen-phone')) return;
    var t = document.getElementById('pomo-zen-toggle');
    if (!t || window.innerWidth > window.innerHeight) { z.style.removeProperty('--zen-city-h'); return; }
    var free = window.innerHeight - t.getBoundingClientRect().bottom - 14;
    z.style.setProperty('--zen-city-h', Math.round(Math.max(150, Math.min(free, 340))) + 'px');
    // The real room under the buttons, so the Vice City tower always fits
    // there, even on the smallest phones (2026-11-22: the theme is the USP).
    z.style.setProperty('--zen-tower-room', Math.round(Math.max(0, free)) + 'px');
  }
  window.addEventListener('resize', syncZenCity);
  function closePomoZen() {
    var el = zenEl();
    if (!el) return;
    el.remove();
    document.body.classList.remove('pomo-zen-active');
    if (zenWakeLock) { try { zenWakeLock.release(); } catch (e) { /* ignore */ } zenWakeLock = null; }
    var fs = document.fullscreenElement || document.webkitFullscreenElement;
    var exit = document.exitFullscreen || document.webkitExitFullscreen;
    if (fs && exit) { try { var r = exit.call(document); if (r && r.catch) r.catch(function () {}); } catch (e) { /* ignore */ } }
    var btn = document.getElementById('pomo-zen-open');
    if (btn) btn.focus({ preventScroll: true });
  }
  // Phones' Top 5: the student's own position under the list when they're
  // not in the top 5 (2026-11-22: "where is the user's position"). Rank 6-10
  // comes from today's leaders, beyond that from todayViewerRank; a student
  // with no focus time yet today gets a nudge instead. Guests get nothing.
  function zenPhoneYouRow(leaders) {
    if (!state.student) return '';
    for (var i = 0; i < Math.min(5, leaders.length); i++) if (leaders[i].is_me) return '';
    var rank = null, mins = 0, live = false;
    for (var j = 5; j < leaders.length; j++) if (leaders[j].is_me) { rank = j + 1; mins = leaders[j].total_minutes; live = leaders[j].is_live; }
    var v = state.todayViewerRank;
    if (rank === null && v) { rank = v.rank; mins = v.total_minutes; live = v.is_live; }
    if (rank === null) {
      return '<div class="zb-you-row zb-you-empty"><span class="zb-rank zb-rank-you">–</span><span class="zb-name">You</span><span class="zb-you-hint">Start a session to join</span></div>';
    }
    return '<div class="zb-you-row"><span class="zb-rank zb-rank-you">' + rank + '</span>' +
      '<span class="zb-dotcell">' + (live ? '<i class="zb-dot" aria-label="Studying now"></i>' : '') + '</span>' +
      '<span class="zb-name">You</span>' +
      '<span class="zb-time">' + String(formatHoursDecimal(mins)).replace(/h$/, '<small>h</small>') + '</span></div>';
  }
  // Today's top 10 on the right of the fullscreen timer (2026-11-19).
  // Redrawn on open and whenever the leaderboard poll brings new numbers.
  function refreshZenBoard() {
    var el = zenEl(), box = document.getElementById('pomo-zen-board');
    if (!el || !box) return;
    var leaders = state.todayLeaders || [];
    el.classList.toggle('has-board', leaders.length > 0);
    if (!leaders.length) { box.innerHTML = ''; return; }
    // Phones: a small top 5 in the corner (direct request 2026-11-21: "so
    // that it doesn't take much space"); each row's green dot shows who's
    // studying now. No total "N live" count (removed the same day on request).
    if (el.classList.contains('zen-phone')) {
      // 2026-11-22 ("can't the top 5 card be better"): a trophy header and
      // gold/silver/bronze rank badges for the top 3.
      box.innerHTML = '<div class="zb-title"><span class="zb-title-main">' +
          '<span class="zb-trophy-tile"><svg class="zb-trophy" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 4h8v5a4 4 0 0 1-8 0V4z"/><path d="M8 6H5a2 2 0 0 0 2 4h1M16 6h3a2 2 0 0 1-2 4h-1"/><path d="M12 13v4M9 20h6"/></svg></span>' +
          'Top 5 today</span></div>' +
        '<ol class="zb-list">' + leaders.slice(0, 5).map(function (l, i) {
          return '<li class="zb-row' + (l.is_me ? ' zb-me' : '') + '">' +
            '<span class="zb-rank zb-r' + (i + 1) + '">' + (i + 1) + '</span>' +
            '<span class="zb-dotcell">' + (l.is_live ? '<i class="zb-dot" aria-label="Studying now"></i>' : '') + '</span>' +
            '<span class="zb-name">' + (l.is_me ? 'You' : escapeHtml(l.display_name)) + '</span>' +
            '<span class="zb-time">' + String(formatHoursDecimal(l.total_minutes)).replace(/h$/, '<small>h</small>') + '</span></li>';
        }).join('') + '</ol>' + zenPhoneYouRow(leaders);
      syncZenCity();
      return;
    }
    var rows = leaders.map(function (l, i) {
      return '<li class="zb-row' + (l.is_me ? ' zb-me' : '') + (l.is_live ? ' zb-live' : '') + '">' +
        '<span class="zb-rank">' + (i + 1) + '</span>' +
        '<span class="zb-dotcell">' + (l.is_live ? '<i class="zb-dot" aria-label="Studying now"></i>' : '') + '</span>' +
        '<span class="zb-name">' + escapeHtml(l.display_name) + (l.is_me ? ' <b class="zb-you">You</b>' : '') + '</span>' +
        '<span class="zb-time">' + formatHoursDecimal(l.total_minutes) + '</span></li>';
    }).join('');
    var me = state.todayViewerRank;
    if (me) rows += '<li class="zb-gap">···</li><li class="zb-row zb-me' + (me.is_live ? ' zb-live' : '') + '"><span class="zb-rank">' + me.rank + '</span><span class="zb-dotcell">' + (me.is_live ? '<i class="zb-dot" aria-label="Studying now"></i>' : '') + '</span><span class="zb-name">You</span><span class="zb-time">' + formatHoursDecimal(me.total_minutes) + '</span></li>';
    box.innerHTML = '<div class="zb-title">Today\'s top 10</div><ol class="zb-list">' + rows + '</ol>';
  }

  // Fixed-width cell per character so the big fullscreen time doesn't jiggle.
  function setZenTime(el, str) {
    if (el.getAttribute('data-t') === str) return;
    el.setAttribute('data-t', str);
    var x = 0, html = '';
    for (var i = 0; i < str.length; i++) {
      var w = str[i] === ':' ? 0.3 : 0.64;
      html += '<span class="zd" style="width:' + w + 'em;background-position:-' + x.toFixed(2) + 'em 0">' + str[i] + '</span>';
      x += w;
    }
    el.style.setProperty('--zen-w', x.toFixed(2) + 'em');
    el.classList.add('has-cells');
    el.innerHTML = html;
    el.setAttribute('aria-label', str);
  }
  function updatePomoZen() {
    var el = zenEl();
    if (!el) return;
    if (!state.focus) { closePomoZen(); return; }
    // Phones: the session is running on another device. Same screen, but the
    // time and bar follow that session and Switch replaces the buttons.
    var away = state.pomoElsewhere;
    if (away && !el.classList.contains('is-elsewhere')) {
      var sw = document.getElementById('pomo-zen-switch');
      if (sw) { sw.disabled = false; sw.querySelector('span').textContent = 'Switch to this phone'; }
    }
    el.classList.toggle('is-elsewhere', !!away);
    if (away) {
      var secLeft = Math.max(0, Math.round(((away.localEnd || away.phaseEndAt) - Date.now()) / 1000));
      var tot = away.totalSeconds || pomo.totalSeconds || 1;
      el.classList.toggle('on-break', away.mode === 'break');
      el.classList.add('is-running');
      var am = document.getElementById('pomo-zen-mode');
      // One bold gold line naming the device (2026-11-23: bigger than the old
      // label, a pill version was "too clumsy"). elsewhereDeviceName() is a
      // fixed word list.
      if (am) am.innerHTML = '<span class="zen-else-dev">' + (away.mode === 'break' ? 'Break' : 'Focus') + ' on ' + elsewhereDeviceName() + '</span>';
      var at = document.getElementById('pomo-zen-time');
      if (at) setZenTime(at, formatPomoTime(secLeft));
      var af = document.getElementById('pomo-zen-bar-fill');
      if (af) af.style.width = ((1 - secLeft / tot) * 100).toFixed(2) + '%';
      var as = document.getElementById('pomo-zen-sessions');
      if (as) as.textContent = secLeft ? '' : 'Finishing on ' + elsewhereDeviceName() + '…';
      var c0 = document.getElementById('pomo-zen-clock');
      if (c0) c0.textContent = wallClockText();
      if (VICE_NIGHT) updateViceHud();
      return;
    }
    el.classList.toggle('on-break', pomo.mode === 'break');
    el.classList.toggle('is-running', !!pomo.running);
    var m = document.getElementById('pomo-zen-mode');
    if (m) m.textContent = pomo.mode === 'work' ? 'Focus' : 'Break';
    var t = document.getElementById('pomo-zen-time');
    if (t) setZenTime(t, formatPomoTime(pomo.secondsLeft));
    var f = document.getElementById('pomo-zen-bar-fill');
    if (f) f.style.width = (pomo.totalSeconds > 0 ? (1 - pomo.secondsLeft / pomo.totalSeconds) * 100 : 0).toFixed(2) + '%';
    var s = document.getElementById('pomo-zen-sessions');
    if (s) s.textContent = pomoSessionLabel() + ' today'; // fullscreen: the stars live in the top-right HUD, like the game
    var sk = document.getElementById('pomo-zen-skip');
    if (sk) {
      var noSkip = pomo.mode === 'work';
      if (sk.disabled !== noSkip) {
        sk.disabled = noSkip;
        sk.title = noSkip ? 'Skip works during breaks only. Skipping a Focus session gives no credit.' : 'Skip break';
      }
    }
    var b = document.getElementById('pomo-zen-toggle');
    var runState = pomo.running ? 'run' : 'stop';
    if (b && b.getAttribute('data-state') !== runState) {
      b.setAttribute('data-state', runState);
      b.innerHTML = (pomo.running
        ? '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor"/><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor"/></svg>'
        : '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg>') +
        '<span>' + (pomo.running ? 'Pause' : (pomo.secondsLeft < pomo.totalSeconds ? 'Resume' : 'Start')) + '</span>';
      // A small kick on the time when it starts, a gentle settle when it stops
      // (skipped on the very first draw).
      if (t && el.hasAttribute('data-drawn')) {
        t.classList.remove('zen-kick', 'zen-settle'); void t.offsetWidth;
        t.classList.add(pomo.running ? 'zen-kick' : 'zen-settle');
      }
    }
    el.setAttribute('data-drawn', '1');
    if (m && !pomo.running && pomo.secondsLeft < pomo.totalSeconds) m.textContent += ' · paused';
    var c = document.getElementById('pomo-zen-clock');
    if (c) c.textContent = wallClockText();
    if (VICE_NIGHT) { updateViceHud(); setPomoDots(document.getElementById('zh-stars')); }
    var wz = document.getElementById('zen-wanted');
    if (wz) { var dt = pomoDotsText(); if (wz.textContent !== dt) wz.textContent = dt; } // same tomatoes as the session dots
  }
  function onZenFullscreenChange() {
    if (!(document.fullscreenElement || document.webkitFullscreenElement) && zenEl()) closePomoZen();
  }
  document.addEventListener('fullscreenchange', onZenFullscreenChange);
  document.addEventListener('webkitfullscreenchange', onZenFullscreenChange);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && zenEl() && !document.getElementById('club-winner-modal')) closePomoZen(); });
  document.addEventListener('visibilitychange', function () {
    // The browser drops the wake lock when the tab is hidden; take it back.
    if (!document.hidden && zenEl() && !zenWakeLock && navigator.wakeLock && navigator.wakeLock.request) {
      navigator.wakeLock.request('screen').then(function (l) { zenWakeLock = l; }).catch(function () {});
    }
  });
  // Wake lock released by the browser (tab hidden) — forget it so we re-take it.
  setInterval(function () { if (zenWakeLock && zenWakeLock.released) zenWakeLock = null; }, 5000);

  // Only fires on a genuine tick-to-zero finish (called from pomoTick, not
  // pomoAdvance directly) — same reasoning as the leaderboard credit gating,
  // so skipping a phase doesn't also spam a notification.
  function maybeSendPomoNotification(finishedMode) {
    // Defensive, not the primary gate — the Start button can't even be
    // reached unless permission was already 'granted' (see renderPomodoro),
    // but a student could revoke it mid-session via browser settings, so
    // this still checks fresh rather than assuming.
    if (pomoNotifyState() !== 'granted') return;
    var title = finishedMode === 'work' ? 'Focus session complete 🎉' : "Break's over ⏰";
    var progress = pomoSessionLabel() + ' today';
    var body = finishedMode === 'work'
      ? 'Nice work, time for a break. ' + progress + '.'
      : 'Come back and hit Start to keep going. ' + progress + '.';
    try {
      // tag replaces any notification already showing instead of stacking
      // them, in case several phases finish while the tab is untouched.
      showPomoNotification(title, { body: body, tag: 'taai-pomo', icon: '/apple-touch-icon.png' });
    } catch (e) { /* not critical */ }
  }

  // Patches the existing DOM in place — never regenerates the pomodoro
  // card's innerHTML, so a once-a-second tick never touches (and never
  // replays the entrance animation of) a .fade-in ancestor.
  function updatePomoDisplay() {
    syncTabletWakeLock();
    if (pendingClubWinner) showPendingClubWinner();
    updatePomoTitle();
    updatePomoZen();
    var card = document.getElementById('pomo-card');
    if (!card) return;
    // Self-corrects the displayed count live once a real day boundary
    // passes while this tab is open and ticking, even with no new
    // completion yet — see pomoResetSessionsIfNewDay's own comment.
    pomoResetSessionsIfNewDay();
    card.classList.toggle('on-break', pomo.mode === 'break');
    var modeEl = document.getElementById('pomo-mode');
    if (modeEl) {
      modeEl.textContent = pomo.mode === 'work' ? 'Focus' : 'Break';
      // Pulses only while a phase is actively counting down — paused or
      // idle, it's just the plain (bigger) label with no animation.
      modeEl.classList.toggle('pomo-active', pomo.running);
    }
    var timeEl = document.getElementById('pomo-time');
    if (timeEl) timeEl.textContent = formatPomoTime(pomo.secondsLeft);
    var dotsEl = document.getElementById('pomo-dots');
    setPomoDots(dotsEl);
    var sessionLabelEl = document.getElementById('pomo-session-label');
    if (sessionLabelEl) sessionLabelEl.textContent = pomoSessionLabel();
    var toggleBtn = document.getElementById('pomo-toggle');
    if (toggleBtn) {
      var toggleLabel = toggleBtn.querySelector('.pomo-btn-label');
      if (toggleLabel) toggleLabel.textContent = pomo.running ? 'Pause' : 'Start';
      var toggleIcon = document.getElementById('pomo-toggle-icon');
      if (toggleIcon) {
        // updatePomoDisplay() runs every second while the timer ticks (see
        // pomoTickCore), not just when Start/Pause is actually clicked — a
        // real bug caught by direct report ("the logos beside the texts"
        // jittering): swapping the icon and retriggering its pop animation
        // unconditionally on every call meant it bounced once per second
        // for the entire session, not once per actual toggle. Guarded on
        // a data-state attribute so this only fires when pomo.running has
        // genuinely changed since the last call.
        var desiredIconState = pomo.running ? 'pause' : 'play';
        if (toggleIcon.getAttribute('data-state') !== desiredIconState) {
          toggleIcon.setAttribute('data-state', desiredIconState);
          toggleIcon.innerHTML = pomo.running ? POMO_ICON_PAUSE : POMO_ICON_PLAY;
          // Restart the pop keyframe — removing then re-adding the class in
          // the same tick wouldn't retrigger it (the browser just sees the
          // class already present), so force a reflow first.
          toggleIcon.classList.remove('pomo-btn-icon-pop');
          void toggleIcon.offsetWidth;
          toggleIcon.classList.add('pomo-btn-icon-pop');
        }
      }
    }
    var ring = document.getElementById('pomo-ring-progress');
    if (ring) {
      var frac = pomo.totalSeconds > 0 ? pomo.secondsLeft / pomo.totalSeconds : 0;
      ring.style.strokeDashoffset = String(POMO_RING_CIRCUMFERENCE * (1 - frac));
    }
    // Skip forfeits a Focus session entirely (no credit either way — see
    // pomoSkip's own comment) with nothing to show for it, so it's greyed
    // out whenever mode is 'work' — running or not, since even skipping a
    // not-yet-started work phase gains nothing. Synced here, not just at
    // render time, because a work<->break transition (a natural tick-to-
    // zero finish, or pomoAdvance from a Skip itself) calls this without a
    // full renderPomodoro() re-render.
    var skipBtn = document.getElementById('pomo-skip');
    if (skipBtn) {
      skipBtn.disabled = pomo.mode === 'work';
      skipBtn.title = skipBtn.disabled ? 'Skipping a Focus session forfeits it, no credit either way. Only available during breaks.' : 'Skip';
    }
  }

  function pomoAdvance(fromNow) {
    // Captured before pomo.mode flips below, so playPomoChime knows which
    // phase just ended (also correct when called from pomoSkip, which
    // skips straight to this — the mode being left is still whatever
    // pomo.mode was a moment ago).
    var finishedMode = pomo.mode;
    var oldPhaseEndAt = pomo.phaseEndAt;
    // The "Mission passed! Respect +" toast on finishing a focus session was
    // removed on request (2026-12-12); viceMissionPassed() stays for ?mission.
    // if (VICE_NIGHT && finishedMode === 'work' && oldPhaseEndAt && !document.hidden && Date.now() - oldPhaseEndAt < 60000) viceMissionPassed(Math.round(pomo.totalSeconds / 60));
    pomoResetSessionsIfNewDay();
    if (pomo.mode === 'work') pomo.completedSessions++;
    pomo.mode = pomo.mode === 'work' ? 'break' : 'work';
    pomo.totalSeconds = pomoDurationFor(pomo.mode);
    if (fromNow) {
      // Real bug, confirmed in production: a manual Skip used to reuse the
      // cascade math below, which anchors to the phase just left's own
      // deadline if that's earlier than now. That's correct for the
      // catch-up-after-a-gap case (see the else branch), but a Skip can
      // also fire on a phase whose deadline is already stale — e.g. a
      // break left running while the laptop slept — and the old, stale
      // deadline then carried straight into the new phase's own deadline
      // too. If the overrun was longer than the new phase's duration, the
      // new deadline came out already in the past, so the very next tick
      // (pomoTick's catch-up loop) saw secondsLeft<=0 immediately and
      // credited a full phantom work session before any real work
      // happened. A manual Skip means "end this phase right now, whatever
      // its nominal timer says" — the next phase must always start fresh
      // from the real current time, never inherit that staleness.
      pomo.phaseEndAt = Date.now() + pomo.totalSeconds * 1000;
    } else {
      // Cascades from whichever is earlier: the phase that just ended's own
      // deadline, or right now. Matters after a long gap (closed tab, OS
      // sleep) where multiple phases' worth of time may have already
      // elapsed — anchoring the next phase to "now" would make it look
      // freshly started even if IT had also already elapsed during the same
      // gap, silently skipping past a break that should have triggered the
      // mandatory pause. Anchoring to the old deadline instead lets this
      // next phase's own remaining time come out zero-or-negative too, so
      // pomoTick's loop below can catch that and keep cascading.
      pomo.phaseEndAt = Math.min(Date.now(), oldPhaseEndAt) + pomo.totalSeconds * 1000;
    }
    pomo.secondsLeft = Math.max(0, Math.round((pomo.phaseEndAt - Date.now()) / 1000));
    // The next phase is announced to the server now, so its real clock
    // starts now, even when its nominal deadline was anchored in the past
    // by the catch-up cascade above (see pomoPhaseRanFully).
    pomo.phaseStartedAt = Date.now();
    playPomoChime(finishedMode);
    updatePomoDisplay();
    savePomoActiveState();
  }

  // Self-scheduling (queues its own next tick via setTimeout at the bottom
  // of every path, including this early-return one) rather than driven by
  // a fixed setInterval — a setInterval fires strictly every 1000ms
  // regardless of whether the PREVIOUS call's async work below has
  // actually finished yet. Real bug, confirmed in production (reproduced
  // on screen: a break correctly starts at 04:59, then within about a
  // second is already showing a running work session again, session count
  // unchanged): on a slow connection, recordPomodoroCompletion's network
  // round-trip can still be in flight when setInterval fires the next tick
  // anyway. That second, overlapping tick sees the same "just finished"
  // snapshot and starts its own duplicate completion call. When THAT one
  // resolves later — after the first tick has already advanced the phase
  // into a break — it blindly calls pomoAdvance() again from its own
  // stale snapshot, flipping the just-started break straight back to a
  // running work phase. The pause-after-break safeguard below never
  // catches this, because the second tick's own `finishedMode` (captured
  // at ITS start, before the first tick's mutation) was 'work', not
  // 'break'. Only ever scheduling the next tick after this one is fully
  // resolved makes two overlapping ticks impossible — for THIS one entry
  // point.
  //
  // Real bug, confirmed in production a second time: self-scheduling alone
  // isn't enough, because pomoTick isn't only called from its own
  // schedule — the visibilitychange handler (below, elsewhere in this
  // file) also calls it directly, to catch up a background tab's
  // Chrome-throttled timer the moment it becomes visible again. That
  // second call site has no way to know a scheduled tick might already be
  // mid-flight, and browsers typically release a throttled tab's own
  // delayed timer at almost the exact same moment visibility restores —
  // so the two collide, reopening the identical overlapping-tick race
  // above through a completely different door. Reproduced on screen
  // again this way: an awake, foregrounded laptop, a break that had
  // barely started, flipping to a running work session within ~5 seconds
  // with no click. pomoTickRunning below guards the actual entry point
  // itself, so it doesn't matter which caller invokes pomoTick() — only
  // one logical tick can ever be in flight at a time, from any source.
  var pomoTickRunning = false;
  function pomoTick() {
    if (pomoTickRunning) return Promise.resolve();
    pomoTickRunning = true;
    return pomoTickCore().finally(function () { pomoTickRunning = false; });
  }

  // The actual tick logic — called by the guarded pomoTick() above, and
  // recursively by itself (never by pomoTick()) to cascade through
  // multiple already-elapsed phases after a long gap. The recursive call
  // deliberately bypasses the guard: it's a continuation of the SAME
  // logical tick pomoTick() already claimed, not a new overlapping one.
  // Only claim a Focus session the server can actually verify: at least
  // the phase's full length of real time since it started (the server
  // allows 15s of slack and measures from when it first heard of the
  // phase). Without this, the catch-up cascade in pomoAdvance (a tab that
  // slept or was closed past several phases) rolled into a work phase whose
  // nominal deadline was already in the past, "finished" it instantly and
  // sent a claim the server rejected as insufficient_elapsed, which counts
  // as a malpractice incident against an honest student (seen on
  // dipta.taai@gmail.com, 2026-10-02 13:20 IST: a 2h phase claimed 1.7s
  // after it started). A genuinely tampered clock still passes this check
  // locally, sends the claim, and is still caught by the server.
  var POMO_CLAIM_SLACK_MS = 15000;
  function pomoPhaseRanFully() {
    if (!pomo.phaseStartedAt) return true;
    return Date.now() - pomo.phaseStartedAt >= pomo.totalSeconds * 1000 - POMO_CLAIM_SLACK_MS;
  }

  function pomoTickCore() {
    if (!pomo.running) { updatePomoDisplay(); return Promise.resolve(); }
    pomo.secondsLeft = Math.max(0, Math.round((pomo.phaseEndAt - Date.now()) / 1000));
    var follower = isPomoFollower();
    if (!follower) beatPomoDriver();
    // A follower tab waits at 00:00 for the driving tab's next state (it
    // arrives through the storage event); it never claims or advances.
    if (pomo.secondsLeft <= 0 && follower) {
      updatePomoDisplay();
      pomo.timerId = setTimeout(pomoTick, 1000);
      return Promise.resolve();
    }
    if (pomo.secondsLeft > 0) {
      updatePomoDisplay();
      pomo.timerId = setTimeout(pomoTick, 1000);
      return Promise.resolve();
    }

    // Only a genuine tick-to-zero finish counts toward the leaderboard —
    // checked here (before pomoAdvance flips the mode), not inside
    // pomoAdvance itself, since pomoSkip also calls that and shouldn't
    // award credit for a session that wasn't actually completed.
    var finishedMode = pomo.mode;
    // pomo.phaseEndAt is still the phase that just finished — pomoAdvance
    // (below) is what moves it forward. The server matches this against
    // its own pomo_active_session record of the same phase rather than
    // trusting the completion claim outright — see pomodoro-complete.js.
    //
    // Real bug, confirmed in production: pomoAdvance's own remote sync
    // (inside it, below) announces the NEXT phase to the server. If that
    // request reached the server before this completion claim did, the
    // server's record of THIS phase was already overwritten by the time
    // the claim got checked, so a completely legitimate completion got
    // rejected as unverifiable — reproduced directly against production
    // (fire the next phase's /pomo-active, then the prior phase's
    // /pomodoro-complete, and the server rejects it every time). Two
    // fetch() calls fired back-to-back in the same tick have no
    // guaranteed server-side processing order, even sent in the "right"
    // JS order — genuinely awaiting this one before firing the next is
    // what actually guarantees it.
    var ranFully = finishedMode !== 'work' || pomoPhaseRanFully();
    // A work phase the guard won't claim used to vanish without a trace;
    // report the skip so it shows up in pomodoro_credit_failures as
    // 'client_skipped' (see pomo-claim-skipped.js). Never credits anything.
    if (!ranFully) reportPomoClaimSkipped();
    var creditPromise = finishedMode === 'work' && ranFully
      ? recordPomodoroCompletion(pomoSettings.work, pomo.phaseEndAt)
      : Promise.resolve();
    // Ended while the student was elsewhere (tab hidden now, or this tick
    // is landing well after the end time because the page was paused).
    // Never together with Mission passed: that one only shows for a finish
    // seen within a minute, this one for anything later or while hidden.
    if (finishedMode === 'work' && ranFully && (document.hidden || Date.now() - pomo.phaseEndAt >= 60000)) {
      noteSessionDoneAway(Math.round(pomo.totalSeconds / 60));
    }

    return creditPromise.then(function () {
      // pomoAdvance first, not after — it's what increments
      // completedSessions, and the notification body wants that already
      // updated rather than showing the pre-completion count.
      pomoAdvance();
      maybeSendPomoNotification(finishedMode);
      if (finishedMode === 'break') {
        // A break just ended — pause here and require a manual Start for
        // the next work session, instead of auto-continuing. This is what
        // actually stops a forgotten-but-open tab from racking up
        // leaderboard credit indefinitely: it just sits paused after the
        // first break, earning nothing further, until someone clicks Start.
        // No clearTimeout needed here — the timeout that led to this call
        // has already fired, there's nothing pending to cancel.
        pomo.running = false;
        // The work phase pomoAdvance just set up hasn't actually started
        // counting down (Start hasn't been clicked yet), so its
        // secondsLeft shouldn't be the cascaded-from-the-past value —
        // after a long catch-up that value can itself already be 0,
        // which would incorrectly show a paused "00:00" instead of the
        // full fresh duration waiting to begin.
        pomo.secondsLeft = pomo.totalSeconds;
        // Real bug, confirmed in production: pomoAdvance() above already
        // called savePomoActiveState() while pomo.running was still true,
        // so without this, localStorage is left permanently saying
        // "running" even though it just paused. Every future page load's
        // restorePomoActiveState() would then see running:true, resume,
        // find the phase already long expired (nobody clicked Start), and
        // instantly complete+credit another phantom work+break cycle
        // before pausing again — itself failing to persist that pause the
        // same way, so it kept happening on every single revisit. Only a
        // genuine Start click should ever be able to earn credit again.
        savePomoActiveState();
      }
      // Recurse rather than loop — after a long gap (closed tab, OS sleep)
      // more than one phase can have already elapsed (e.g. a whole
      // work+break cycle), and each needs its own credit/notification/
      // pause handling, properly sequenced the same way, not collapsed
      // into one. Bounded naturally the same way the old while loop was:
      // pause-after-break always halts this within at most two recursions.
      // pomoTickCore, not pomoTick — see pomoTick's guard above.
      return pomoTickCore();
    });
  }

  // Bigger visual confirmation on the ring itself, beyond the small
  // ~13px button-icon pop — originally scoped to Start/Resume only
  // ("bigger feedback on the clock... so there is a lesser frequency of
  // misclicks"), widened to fire on every real action (Pause/Reset/Skip
  // too) at direct follow-up request, since the same "did that actually
  // register?" uncertainty applies to any of them, not just starting.
  // Called explicitly from each action's own handler rather than
  // inferred from an icon-state transition (the previous approach,
  // which only fired for entering "running" and needed a coincidental
  // icon change to trigger at all — Reset and Skip often don't change
  // the Start/Pause icon at all, so that approach could never have
  // covered them reliably). Safe to call from anywhere: self-contained
  // lookup, not dependent on a card/wrap element already being in scope.
  function flashPomoRing() {
    var ringWrap = document.querySelector('#pomo-card .pomodoro-ring-wrap');
    if (!ringWrap) return;
    ringWrap.classList.remove('pomo-ring-start-flash');
    void ringWrap.offsetWidth; // force reflow so the class re-add below actually restarts the animation
    ringWrap.classList.add('pomo-ring-start-flash');
  }

  // The actual "begin counting down" logic, split out so both the
  // synchronous (already granted) and asynchronous (just granted via the
  // prompt below) paths in pomoToggleRun share it instead of duplicating it.
  function pomoActuallyStart() {
    if (pomoJustSignedUp) { pomoJustSignedUp = false; var su = document.getElementById('pomo-signed-up'); if (su) su.remove(); }
    claimPomoDriver();
    ensurePomoAudioCtx(); // real click — unlocks audio for the chime that fires later, unattended
    // A fresh phase starts its real clock now (the server stamps the same
    // moment as phase_started_at); resuming after a pause keeps the
    // original start, since the server's elapsed time includes pauses.
    if (pomo.secondsLeft === pomo.totalSeconds || !pomo.phaseStartedAt) pomo.phaseStartedAt = Date.now();
    pomo.phaseEndAt = Date.now() + pomo.secondsLeft * 1000;
    pomo.running = true;
    flashPomoRing();
    pomoTick(); // self-schedules its own next tick — see pomoTick
    savePomoActiveState();
  }

  // Phones and iPads (touch screens with no mouse) may look around Focus Mode
  // and the fullscreen view, but sessions can only be started on a desktop
  // or laptop (2026-11-19).
  // Tablets (iPad, Android tablets) may start sessions since 2026-11-20;
  // only phones still get the desktop-only popup. A tablet is a touch
  // screen whose shorter side is at least 600 CSS px (iPad mini is 744).
  // Shorter screen side in CSS px (iOS/iPadOS report screen in portrait).
  function screenMinSide() {
    var sw = (window.screen && screen.width) || window.innerWidth;
    var sh = (window.screen && screen.height) || window.innerHeight;
    return Math.min(sw, sh);
  }
  // iPads and Android tablets by what they are, not by their pointer: with
  // a keyboard/trackpad cover attached an iPad reports a fine, hovering
  // pointer like a laptop, and would otherwise be treated as one (desktop
  // rules: Start refused in a Safari tab, which has no notifications).
  // iPadOS Safari presents as a Mac, so "Mac with a touch screen". The size
  // check keeps iPhones out (an iPhone asking for the desktop site also
  // presents as a Mac).
  function isTabletByUA() {
    var ua = navigator.userAgent || '';
    var ipad = /iPad/.test(ua) || (/Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1);
    var androidTab = /Android/i.test(ua) && !/Mobile/i.test(ua);
    return (ipad || androidTab) && screenMinSide() >= 600;
  }
  function isTouchScreen() {
    try { if (window.matchMedia('(hover: none) and (pointer: coarse)').matches) return true; } catch (e) { /* fall through */ }
    return isTabletByUA();
  }
  function isTabletDevice() {
    if (isTabletByUA()) return true;
    if (!isTouchScreen()) return false;
    return screenMinSide() >= 600;
  }
  function isIPadOS() {
    var ua = navigator.userAgent || '';
    return /iPad/.test(ua) || (/Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1);
  }
  // Phones run sessions too since 2026-11-20 ("we can have focus timer in
  // phone like the format of iPad and tablets ... I meant webapps"): like
  // tablets, only inside the installed TAAI Focus app. Nothing is blocked
  // outright any more; tabletNeedsApp() sends browser tabs to the install
  // steps instead.
  function focusStartBlocked() { return false; }
  function isAppleMobile() { return isIPadOS() || /iPhone|iPod/.test(navigator.userAgent || ''); }
  // "iPad" / "iPhone" / "phone" / "tablet", for "your iPad's Settings" etc.
  function deviceName() {
    if (isIPadOS()) return 'iPad';
    if (/iPhone|iPod/.test(navigator.userAgent || '')) return 'iPhone';
    return isTabletDevice() ? 'tablet' : 'phone';
  }
  function isStandaloneApp() {
    try { return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; } catch (e) { return false; }
  }

  // Service worker, only used to show notifications where the page itself
  // can't (Android Chrome throws on `new Notification()`, and home-screen
  // apps on iPad/iPhone only show them through a service worker).
  var pomoSwReg = null;
  if ('serviceWorker' in navigator) {
    try {
      navigator.serviceWorker.register('/sw.js', { scope: '/gate-da-progress-tracker' })
        .then(function (r) { pomoSwReg = r; }).catch(function () {});
    } catch (e) { /* not critical */ }
  }
  function showPomoNotification(title, opts) {
    var viaSw = function () {
      if (pomoSwReg && pomoSwReg.showNotification) { pomoSwReg.showNotification(title, opts).catch(function () {}); return true; }
      return false;
    };
    // Touch devices go through the service worker first; desktops keep the
    // plain page notification they always used, with the worker as backup.
    if (isTouchScreen() && viaSw()) return;
    try { new Notification(title, opts); } catch (e) { viaSw(); }
  }

  // Keep a tablet's screen on while a session runs: tablets pause the page
  // once the screen sleeps, which would delay the end-of-session chime.
  var tabletWakeLock = null, tabletWakePending = false;
  function syncTabletWakeLock() {
    // Tablets, laptops and desktops (everything that can run a session).
    if (focusStartBlocked() || !navigator.wakeLock || !navigator.wakeLock.request) return;
    if (tabletWakeLock && tabletWakeLock.released) tabletWakeLock = null;
    if (pomo.running && !document.hidden) {
      if (tabletWakeLock || tabletWakePending) return;
      tabletWakePending = true;
      navigator.wakeLock.request('screen').then(function (l) { tabletWakeLock = l; })
        .catch(function () {}).then(function () { tabletWakePending = false; });
    } else if (!pomo.running && tabletWakeLock) {
      try { tabletWakeLock.release(); } catch (e) { /* ignore */ }
      tabletWakeLock = null;
    }
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) syncTabletWakeLock(); });

  // One line under the controls on tablets, in place of the desktop
  // "check your OS notification settings" tip (hidden on touch screens).
  // How to allow this site's notifications in the browser/app the student
  // is actually using (shared by the tablet tip and the test button).
  function notifyAllowSteps() {
    var ua = navigator.userAgent || '';
    if (isStandaloneApp() && isAppleMobile()) return 'Open your ' + deviceName() + '’s <b>Settings</b>, tap <b>Notifications</b>, then <b>TAAI Focus</b>, and turn on <b>Allow Notifications</b>. Then close TAAI Focus and open it again.';
    if (isStandaloneApp()) return 'Press and hold the <b>TAAI Focus</b> icon, tap <b>App info</b>, then <b>Notifications</b>, and turn them on. Then close the app and open it again.';
    if (isAppleMobile()) return 'Open your ' + deviceName() + '’s <b>Settings</b>, tap <b>Apps</b>, then <b>Safari</b>, then <b>Notifications</b>, and allow taai.live. Then reload this page.';
    if (/Android/i.test(ua)) return 'Tap the icon to the left of the address bar, then <b>Permissions</b> (or <b>Site settings</b>), and allow <b>Notifications</b>. Then reload this page.';
    if (/Safari/.test(ua) && !/Chrome|Chromium|Edg|OPR|Firefox/.test(ua)) return 'In the <b>Safari</b> menu, open <b>Settings</b>, then <b>Websites</b>, then <b>Notifications</b>, and set taai.live to <b>Allow</b>. Then reload this page.';
    return 'Click the icon to the left of the address bar, open the site settings, and set <b>Notifications</b> to <b>Allow</b>. Then reload this page.';
  }
  // Allowed by the site but still not showing: the device itself has to
  // let the browser show notifications.
  function notifyDeviceSteps() {
    var ua = navigator.userAgent || '';
    var browser = /Edg\//.test(ua) ? 'Microsoft Edge' : /Firefox/.test(ua) ? 'Firefox' : /Chrome|Chromium/.test(ua) ? 'Google Chrome' : 'Safari';
    if (isStandaloneApp() && isAppleMobile()) return 'open your ' + deviceName() + '’s <b>Settings</b>, then <b>Notifications</b>, then <b>TAAI Focus</b>, turn on <b>Allow Notifications</b>, and check that <b>Focus</b> (Do Not Disturb) is off';
    if (isAppleMobile() || /Android/i.test(ua)) return 'check your device’s <b>Settings</b> allow notifications for ' + (isStandaloneApp() ? '<b>TAAI Focus</b>' : 'your browser') + ', and that Do Not Disturb is off';
    if (/Mac/.test(ua)) return 'open <b>System Settings</b> on your Mac, then <b>Notifications</b>, then <b>' + browser + '</b>, turn on <b>Allow notifications</b>, and check that <b>Focus</b> (Do Not Disturb) is off';
    if (/Windows/.test(ua)) return 'open Windows <b>Settings</b>, then <b>System</b>, then <b>Notifications</b>, turn them on for <b>' + browser + '</b>, and check that <b>Do not disturb</b> is off';
    return 'check your computer’s notification settings allow <b>' + browser + '</b>, and that Do Not Disturb is off';
  }
  // Can this browser keep the screen awake? Home Screen apps on iPadOS
  // before 18.4 ignore the request (WebKit bug), so they get the manual hint.
  function screenStaysOn() {
    if (!navigator.wakeLock || !navigator.wakeLock.request) return false;
    if (isStandaloneApp() && isAppleMobile()) {
      var m = (navigator.userAgent || '').match(/(?:OS |Version\/)(\d+)[._](\d+)/);
      if (m && (+m[1] < 18 || (+m[1] === 18 && +m[2] < 4))) return false;
    }
    return true;
  }
  function screenOnLine() {
    if (screenStaysOn()) return 'The screen stays on while the timer runs, as long as TAAI is open in front of you.';
    if (isAppleMobile()) return 'Keep this screen on during a session (set <b>Auto-Lock</b> to Never in Settings, then Display &amp; Brightness, if it dims).';
    return 'Keep this screen on during a session.';
  }
  // Safari on a Mac (not an iPad): alerts need Safari's site setting AND
  // macOS letting Safari show notifications, and the second is easy to miss.
  function isMacSafari() {
    var ua = navigator.userAgent || '';
    return /Macintosh/.test(ua) && /Safari/.test(ua) && !/Chrome|Chromium|Edg|OPR|Firefox/.test(ua) && !isIPadOS();
  }
  // A laptop or desktop browser (not a phone or tablet).
  function isDesktopBrowser() { return !isTouchScreen() && !isTabletDevice(); }
  function desktopBrowser() {
    var ua = navigator.userAgent || '';
    if (/Edg\//.test(ua)) return { name: 'Microsoft Edge', kind: 'chromium' };
    if (/OPR\//.test(ua)) return { name: 'Opera', kind: 'chromium' };
    if (/Firefox\//.test(ua)) return { name: 'Firefox', kind: 'firefox' };
    if (/Chrome|Chromium/.test(ua)) return { name: navigator.brave ? 'Brave Browser' : 'Google Chrome', kind: 'chromium' };
    if (/Safari/.test(ua)) return { name: 'Safari', kind: 'safari' };
    return { name: 'your browser', kind: 'other' };
  }
  function desktopOS() {
    var ua = navigator.userAgent || '';
    return /Macintosh|Mac OS X/.test(ua) ? 'mac' : /Windows/.test(ua) ? 'windows' : 'other';
  }
  // Numbered steps to get session alerts showing on a laptop/desktop: the
  // browser has to allow taai.live AND the computer has to allow the browser.
  function desktopAlertStepsHtml() {
    var b = desktopBrowser(), os = desktopOS(), n = '<b>' + b.name + '</b>';
    var site;
    if (b.kind === 'safari') site = 'In the <b>Safari</b> menu, open <b>Settings</b>, then <b>Websites</b>, then <b>Notifications</b>, and set <b>taai.live</b> to <b>Allow</b>.';
    else if (b.kind === 'firefox') site = 'Click the icon to the left of the address bar. If <b>Notifications</b> shows <b>Blocked</b>, click the <b>×</b> next to it to clear it.';
    else if (b.kind === 'chromium') site = 'Click the icon to the left of the address bar (a padlock or two small sliders), open <b>Site settings</b>, and set <b>Notifications</b> to <b>Allow</b>.';
    else site = 'Open this site’s settings in your browser and set <b>Notifications</b> to <b>Allow</b>.';
    var comp;
    if (os === 'mac') comp = 'Open your Mac’s <b>System Settings</b>, then <b>Notifications</b>, then ' + n + '. Turn on <b>Allow notifications</b> and choose <b>Banners</b> or <b>Alerts</b>.';
    else if (os === 'windows') comp = 'Open Windows <b>Settings</b>, then <b>System</b>, then <b>Notifications</b>. Turn <b>Notifications</b> on, and turn on ' + n + ' in the list below.';
    else comp = 'In your computer’s notification settings, allow ' + n + ' to show notifications.';
    var dnd = os === 'windows' ? 'Make sure <b>Do not disturb</b> is off.' : 'Make sure <b>Focus</b> (Do Not Disturb) is off.';
    return '<ol class="pomo-safari-steps">' +
      '<li>' + site + '</li><li>' + comp + '</li><li>' + dnd + '</li>' +
      '<li>Reload this page and press <b>Test notification</b> in the timer settings (⚙).</li>' +
      '</ol>';
  }
  // Kept for the Safari callers below.
  function macSafariStepsHtml() { return desktopAlertStepsHtml(); }
  function desktopAlertIntro() {
    if (isMacSafari()) return 'Focus mode was designed for desktop browsers like Chrome, and Safari needs a few extra settings before it shows alerts. We know that’s inconvenient, sorry. Here’s what to do:';
    return 'Two places have to allow notifications: ' + desktopBrowser().name + ' for taai.live, and your computer for ' + desktopBrowser().name + '. Here’s how:';
  }
  function macSafariNoteHtml() {
    if (!isDesktopBrowser() || state.pomoBlockedReason) return '';
    // Not asked yet: say what's coming, so the browser's prompt isn't a
    // surprise first-timers click Block on.
    if (pomoNotifyState() === 'default') {
      return '<p class="pomo-first-allow">When you press <b>Start</b>, your browser will ask to show notifications. Click <b>Allow</b>, so it can tell you when each session ends.</p>';
    }
    var name = desktopBrowser().name;
    return '<details class="pomo-safari-note"><summary>' + (isMacSafari() ? 'Using Safari? Alerts need a few settings' : 'Not getting alerts? Check these settings') + '</summary>' +
      '<p>' + desktopAlertIntro() + '</p>' +
      desktopAlertStepsHtml() +
      '<p>The second step is the one most often missed: ' + name + ' can allow taai.live while your computer still blocks ' + name + ' itself.</p>' +
      '</details>';
  }
  function pomoTabletTipHtml() {
    if (!isTouchScreen()) return '';
    var notify = pomoNotifyState();
    var text;
    if (!isStandaloneApp()) {
      text = 'On a phone or tablet, focus sessions run in the <b>TAAI Focus</b> app. Press <b>Start</b> to see how to add it.';
    } else if (state.pomoBlockedReason) {
      return '';
    } else if (notify === 'unsupported') {
      text = screenOnLine() + ' Your ' + deviceName() + '’s software can’t show alerts, so watch the timer yourself, or update it (iOS 16.4 or later) to get them.';
    } else if (notify === 'default') {
      text = 'When you press <b>Start</b>, you’ll be asked to allow notifications. Tap <b>Allow</b>: the timer needs them to tell you when a session ends.';
    } else if (notify === 'denied') {
      text = 'Alerts are off, and the timer needs them. To turn them on: ' + notifyAllowSteps();
    } else {
      text = screenOnLine() + ' If you switch apps, the alert can come late, but your session still counts.';
    }
    var install = (pomoInstallPrompt && !isStandaloneApp())
      ? '<button type="button" class="pomo-install-btn" id="pomo-install-app">Install the TAAI Focus app</button>' : '';
    return '<p class="pomo-tablet-tip">' + text + '</p>' + install;
  }


  // Android Chrome (and desktop Chrome) offer to install the tracker as an
  // app (tracker.webmanifest). Keep the offer and show our own button on
  // tablets instead of relying on students finding it in the menu.
  var pomoInstallPrompt = null;
  function refreshTabletTip() {
    var tip = document.querySelector('.pomo-tablet-tip');
    if (!tip) return;
    var btn = document.getElementById('pomo-install-app'); if (btn) btn.remove();
    tip.insertAdjacentHTML('afterend', pomoTabletTipHtml());
    tip.remove();
  }
  window.addEventListener('beforeinstallprompt', function (e) {
    if (!isTouchScreen()) return;
    e.preventDefault();
    pomoInstallPrompt = e;
    refreshTabletTip();
  });
  window.addEventListener('appinstalled', function () { pomoInstallPrompt = null; refreshTabletTip(); });
  document.addEventListener('click', function (e) {
    if (!e.target.closest || !e.target.closest('#pomo-install-app') || !pomoInstallPrompt) return;
    var p = pomoInstallPrompt;
    p.prompt();
    (p.userChoice || Promise.resolve()).then(function (c) {
      if (c && c.outcome === 'accepted') { pomoInstallPrompt = null; refreshTabletTip(); }
    }).catch(function () {});
  });

  // A focus session that ended while the student was in another tab or
  // app: say so when they come back, so a silent "session over" doesn't
  // look like a broken timer (2026-11-20).
  var awayNoteMin = 0;
  function noteSessionDoneAway(min) {
    awayNoteMin = min;
    if (!document.hidden) showAwayNote();
  }
  function showAwayNote() {
    if (!awayNoteMin) return;
    var min = awayNoteMin; awayNoteMin = 0;
    var old = document.getElementById('pomo-away-note'); if (old) old.remove();
    var el = document.createElement('div');
    el.id = 'pomo-away-note';
    el.className = 'pomo-away-note';
    el.setAttribute('role', 'status');
    el.innerHTML = '<span class="pan-check" aria-hidden="true">\u2713</span><span>Your ' + min + '-min focus session finished while you were away. It counts.</span><button type="button" class="pan-x" aria-label="Close">\u00d7</button>';
    document.body.appendChild(el);
    var t = setTimeout(close, 7000);
    function close() { clearTimeout(t); el.classList.add('is-leaving'); setTimeout(function () { el.remove(); }, 300); }
    el.querySelector('.pan-x').addEventListener('click', close);
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) setTimeout(showAwayNote, 400); });
  function showFocusDesktopOnly() {
    if (document.getElementById('focus-desktop-only')) return;
    var el = document.createElement('div');
    el.id = 'focus-desktop-only';
    el.className = 'fdo-backdrop';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-labelledby', 'fdo-title');
    el.innerHTML =
      '<div class="fdo-card">' +
        '<div class="fdo-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg></div>' +
        '<h3 class="fdo-title" id="fdo-title">Focus sessions start on a laptop or tablet</h3>' +
        '<p class="fdo-text">Phones can’t start a focus session yet. Open <b>taai.live/focus</b> on a laptop, desktop or tablet and sign in with the same email to start one. Your tasks and streak still work right here.</p>' +
        '<button type="button" class="pomo-btn pomo-btn-primary fdo-ok">Got it</button>' +
      '</div>';
    function close() { document.removeEventListener('keydown', onKey); el.remove(); }
    function onKey(e) { if (e.key === 'Escape') close(); }
    el.addEventListener('click', function (e) { if (e.target === el || e.target.closest('.fdo-ok')) close(); });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(el);
    var ok = el.querySelector('.fdo-ok'); if (ok) ok.focus();
  }

  // Tablets run focus sessions only in the installed TAAI Focus app, where
  // alerts work (2026-11-20). In a browser tab, Start shows how to install.
  function tabletNeedsApp() { return isTouchScreen() && !isStandaloneApp(); }
  // Signed up already: name the exact email to use in the app (the iPad app
  // starts signed out). Brand new: they sign up in the app instead.
  function appSignInStep(ifAsked) {
    var email = state.student && state.student.email;
    if (email) return 'Sign in with <b>' + escapeHtml(email) + '</b>' + (ifAsked ? ' if asked,' : ',');
    return 'Sign up with your email,';
  }
  // Small pictures of the buttons the steps talk about, so nobody has to
  // decode "a square with an arrow pointing up" (2026-11-20).
  var ICON_SHARE = '<span class="ti-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V3M8 7l4-4 4 4"/><path d="M7 10H5v11h14V10h-2"/></svg></span>';
  var ICON_ADD = '<span class="ti-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8v8M8 12h8"/></svg></span>';
  var ICON_MORE = '<span class="ti-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg></span>';
  var ICON_DOTS = '<span class="ti-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg></span>';
  function tabletInstallStepsHtml() {
    if (isAppleMobile()) {
      var where = isIPadOS() ? 'at the top of the screen' : 'at the bottom of the screen';
      return '<ol class="fdo-steps">' +
        '<li>Tap ' + ICON_SHARE + ' <b>Share</b> ' + where + ' (in Chrome, it’s inside the address bar). Don’t see it? Tap ' + ICON_DOTS + ' next to the address bar, then <b>Share</b>.</li>' +
        '<li>Tap ' + ICON_ADD + ' <b>Add to Home Screen</b> (scroll down if you don’t see it), then <b>Add</b>.</li>' +
        '<li>Open <b>TAAI Focus</b> from your Home Screen.</li>' +
        '<li>' + appSignInStep() + ' then press <b>Start</b>. When asked to allow notifications, tap <b>Allow</b>.</li>' +
        '</ol>';
    }
    return '<ol class="fdo-steps">' +
      '<li>' + (pomoInstallPrompt ? 'Tap <b>Install TAAI Focus</b> below, or open' : 'Open') + ' your browser menu ' + ICON_MORE + ' (top right) and tap <b>Install app</b> or <b>Add to Home screen</b>.</li>' +
      '<li>Open <b>TAAI Focus</b> from your home screen or app list.</li>' +
      '<li>' + appSignInStep(true) + ' then press <b>Start</b>. When asked to allow notifications, tap <b>Allow</b>.</li>' +
      '</ol>';
  }
  function showTabletInstall() {
    if (document.getElementById('tablet-install')) return;
    var el = document.createElement('div');
    el.id = 'tablet-install';
    el.className = 'fdo-backdrop';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-labelledby', 'ti-title');
    el.innerHTML =
      '<div class="fdo-card fdo-card--wide">' +
        '<div class="fdo-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="2" width="14" height="20" rx="2.5"/><path d="M12 7v7M9 11l3 3 3-3"/></svg></div>' +
        '<h3 class="fdo-title" id="ti-title">Add the TAAI Focus app to start</h3>' +
        '<p class="fdo-text">On a phone or tablet, focus sessions run in the TAAI Focus app, so an alert can tell you when each session ends. It takes a few seconds:</p>' +
        tabletInstallStepsHtml() +
        '<p class="fdo-text fdo-small">Already added it? Open <b>TAAI Focus</b> from your ' + (isAppleMobile() ? 'Home Screen' : 'home screen or app list') + '. Your tasks and streak still work right here.</p>' +
        '<div class="fdo-actions">' +
          ((pomoInstallPrompt && !isAppleMobile()) ? '<button type="button" class="pomo-btn pomo-btn-primary ti-install">Install TAAI Focus</button>' : '') +
          '<button type="button" class="pomo-btn ' + ((pomoInstallPrompt && !isAppleMobile()) ? 'pomo-btn-secondary-text' : 'pomo-btn-primary') + ' fdo-ok">Got it</button>' +
        '</div>' +
      '</div>';
    function close() { document.removeEventListener('keydown', onKey); el.remove(); }
    function onKey(e) { if (e.key === 'Escape') close(); }
    el.addEventListener('click', function (e) {
      if (e.target === el || e.target.closest('.fdo-ok')) { close(); return; }
      if (e.target.closest('.ti-install') && pomoInstallPrompt) {
        var pr = pomoInstallPrompt;
        pr.prompt();
        (pr.userChoice || Promise.resolve()).then(function (c) {
          if (c && c.outcome === 'accepted') {
            pomoInstallPrompt = null;
            var card = el.querySelector('.fdo-card');
            if (card) card.innerHTML = '<h3 class="fdo-title">TAAI Focus is installed</h3><p class="fdo-text">Open <b>TAAI Focus</b> from your home screen or app list, press <b>Start</b>, and tap <b>Allow</b> when asked about notifications.</p><div class="fdo-actions"><button type="button" class="pomo-btn pomo-btn-primary fdo-ok">Got it</button></div>';
          }
        }).catch(function () {});
      }
    });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(el);
    var ok = el.querySelector('.ti-install') || el.querySelector('.fdo-ok'); if (ok) ok.focus();
  }

  // Setup checklist inside the TAAI Focus app on a tablet (2026-11-20, "a
  // checklist that pops up again with every step done crossed out"). The
  // browser can't see the Home Screen steps, but the app knows it was
  // installed and opened, so it starts with those two crossed out, then pops
  // up again after signing in and after allowing notifications.
  var APP_SETUP_KEY = 'taai_app_setup_done_v1';
  var appSetupShownOnLoad = false;
  function inTabletApp() { return isTouchScreen() && isStandaloneApp(); }
  function appSetupDoneFlag() { try { return localStorage.getItem(APP_SETUP_KEY) === '1'; } catch (e) { return false; } }
  function appSetupSteps() {
    var n = pomoNotifyState();
    var email = state.student && state.student.email;
    return [
      { label: 'Add TAAI Focus to your ' + (isAppleMobile() ? 'Home Screen' : 'home screen'), done: true },
      { label: 'Open TAAI Focus', done: true },
      { label: email ? 'Signed in as <b>' + escapeHtml(email) + '</b>' : 'Sign in with your email', done: !!email, key: 'signin' },
      { label: n === 'unsupported' ? 'Notifications (your ' + deviceName() + '’s software is too old for them, update it to get them)' : n === 'granted' ? 'Notifications allowed' : 'Allow notifications',
        done: n === 'granted' || n === 'unsupported', key: 'notify' },
    ];
  }
  function showAppSetup(force) {
    if (!inTabletApp()) return;
    if (appSetupDoneFlag() && !force) return;
    var steps = appSetupSteps();
    var doneCount = steps.filter(function (x) { return x.done; }).length;
    var next = steps.filter(function (x) { return !x.done; })[0];
    var el = document.getElementById('app-setup');
    if (!el) {
      el = document.createElement('div');
      el.id = 'app-setup';
      el.className = 'fdo-backdrop';
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-modal', 'true');
      el.setAttribute('aria-labelledby', 'as-title');
      document.body.appendChild(el);
      el.addEventListener('click', onSetupClick);
      document.addEventListener('keydown', onSetupKey);
    }
    var list = '<ol class="as-list">' + steps.map(function (x) {
      var cls = x.done ? 'is-done' : (x === next ? 'is-next' : '');
      return '<li class="' + cls + '"><span class="as-mark" aria-hidden="true">' + (x.done ? '✓' : '') + '</span><span class="as-label">' + x.label + '</span>' +
        (x.done ? '<span class="sr-only"> (done)</span>' : '') + '</li>';
    }).join('') + '</ol>';
    var action = '';
    if (!next) {
      try { localStorage.setItem(APP_SETUP_KEY, '1'); } catch (e) { /* fine */ }
      action = pomo.running
        ? '<p class="fdo-text">Your first session has started. Good luck!</p><div class="fdo-actions"><button type="button" class="pomo-btn pomo-btn-primary as-close">Got it</button></div>'
        : '<p class="fdo-text">Press <b>Start</b> on the timer to begin your first session.</p><div class="fdo-actions"><button type="button" class="pomo-btn pomo-btn-primary as-go">Go to the timer</button></div>';
    } else if (next.key === 'signin') {
      action = '<p class="fdo-text">Next: sign in with the email you use on TAAI (or sign up if you’re new).</p>' +
        '<div class="fdo-actions"><button type="button" class="pomo-btn pomo-btn-primary as-signin">Sign in</button><button type="button" class="pomo-btn pomo-btn-secondary-text as-close">Later</button></div>';
    } else if (pomoNotifyState() === 'denied') {
      action = '<p class="fdo-text">Notifications are turned off. To turn them on: ' + notifyAllowSteps() + '</p>' +
        '<div class="fdo-actions"><button type="button" class="pomo-btn pomo-btn-primary as-recheck">I’ve turned them on, check again</button><button type="button" class="pomo-btn pomo-btn-secondary-text as-close">Later</button></div>';
    } else {
      action = '<p class="fdo-text">Next: allow notifications, so TAAI Focus can tell you when each session ends. Tap the button, then tap <b>Allow</b>.</p>' +
        '<div class="fdo-actions"><button type="button" class="pomo-btn pomo-btn-primary as-allow">Allow notifications</button><button type="button" class="pomo-btn pomo-btn-secondary-text as-close">Later</button></div>';
    }
    el.innerHTML = '<div class="fdo-card fdo-card--wide as-card">' +
      '<h3 class="fdo-title" id="as-title">' + (next ? 'Set up TAAI Focus' : 'You’re all set!') + '</h3>' +
      '<p class="as-count">' + doneCount + ' of ' + steps.length + ' done</p>' +
      '<div class="as-bar"><span style="width:' + Math.round(doneCount / steps.length * 100) + '%"></span></div>' +
      list + action + '</div>';
    var b = el.querySelector('.as-allow, .as-signin, .as-recheck, .as-go, .as-close'); if (b) b.focus();
  }
  function closeAppSetup() {
    var el = document.getElementById('app-setup');
    if (el) el.remove();
    document.removeEventListener('keydown', onSetupKey);
  }
  function onSetupKey(e) { if (e.key === 'Escape') closeAppSetup(); }
  function onSetupClick(e) {
    var el = document.getElementById('app-setup');
    if (e.target === el || e.target.closest('.as-close')) { closeAppSetup(); return; }
    if (e.target.closest('.as-signin')) { closeAppSetup(); pendingPomoStart = true; renderRegisterForm(); return; }
    if (e.target.closest('.as-recheck')) { location.reload(); return; }
    if (e.target.closest('.as-go')) { closeAppSetup(); if (!state.focus) { var fb = document.getElementById('focus-toggle'); if (fb) fb.click(); } return; }
    if (e.target.closest('.as-allow')) {
      try {
        var pr = Notification.requestPermission();
        (pr && pr.then ? pr : Promise.resolve(pomoNotifyState())).then(function () { refreshTabletTip(); showAppSetup(true); });
      } catch (er) { showAppSetup(true); }
    }
  }

  function pomoToggleRun() {
    if (state.pomoElsewhere) return;
    if (!pomo.running && focusStartBlocked()) { showFocusDesktopOnly(); return; }
    if (!pomo.running && tabletNeedsApp()) { showTabletInstall(); return; }
    // Starting (not pausing) waits for fresh data: the rename / freeze
    // gates and synced settings come from the server response.
    if (!pomo.running && state.stale) return;
    if (pomo.running) {
      claimPomoDriver();
      clearTimeout(pomo.timerId);
      pomo.running = false;
      flashPomoRing();
      updatePomoDisplay();
      savePomoActiveState();
      return;
    }

    // Guests can freely browse into Focus Mode and look at the timer/
    // leaderboards (see goToFocusMode) — this is the one action inside it
    // that actually needs a real identity, since an uncredited session
    // (see recordPomodoroCompletion's own guest no-op) would just be
    // wasted effort. Only gates *starting* — Reset/Skip stay available to
    // a guest, same as browsing the rest of the page, since neither
    // creates anything worth losing.
    if (!state.student) {
      pendingPomoStart = true;
      renderRegisterForm();
      return;
    }

    // The notice explaining why is already visible on screen unconditionally
    // whenever this is true (see renderPomoMalpracticeNotice, rendered
    // regardless of any click) — Start just has to actually refuse to do
    // anything while it's up, rather than starting the local timer anyway
    // and only failing invisibly later at the server. pomo-active.js
    // enforces this same freeze server-side too (see its own comment) —
    // this client-side check is what makes it visibly refuse rather than
    // silently do nothing, not the actual security boundary.
    if (pomoIsFrozen()) return;

    // Same reasoning as the freeze check just above — the gate itself
    // (see renderPomoRenameGateHtml, occupying this same clock slot) is
    // already visibly telling them why; Start just has to actually
    // refuse rather than silently start a session that pomo-active.js
    // would reject anyway (see its own needs_rename check).
    if (state.needsRename) return;

    var notifyState = pomoNotifyState();
    // Tablets: notifications are a bonus, never a requirement (iPad Safari
    // has none outside a home-screen app). Ask once if we can, start either way.
    // Tablets (always in the app by now, see tabletNeedsApp): alerts are
    // required like on desktop, except an iPad too old to show them at all
    // (no Notification API in its Home Screen app before iPadOS 16.4).
    if (isTouchScreen() && notifyState === 'unsupported') {
      state.pomoBlockedReason = null;
      pomoActuallyStart();
      updatePomoDisplay();
      return;
    }
    if (notifyState === 'granted') {
      pomoActuallyStart();
      updatePomoDisplay();
      return;
    }
    if (notifyState === 'unsupported' || notifyState === 'denied') {
      // Nothing left to ask — either there's no Notification API at all, or
      // the browser already recorded "denied" and won't re-prompt. Surface
      // why Start didn't do anything instead of silently doing nothing.
      state.pomoBlockedReason = notifyState;
      renderCalendar();
      return;
    }
    // 'default' — this click is the real user gesture the permission
    // prompt requires; requesting it from anywhere else gets auto-denied
    // or silently ignored by modern browsers. Whatever the student decides
    // here, this is what actually presses "Start" on their behalf.
    Notification.requestPermission().then(function (perm) {
      if (perm === 'granted') {
        // Same updatePomoDisplay()-only pattern as the already-granted
        // branch above, not a full renderCalendar() — the card (ring,
        // Start button, everything) is already on screen at this point,
        // so a full re-render here would just replay its .fade-in
        // entrance for no reason.
        pomoActuallyStart();
        updatePomoDisplay();
        // The "you'll be asked to allow" lines are now out of date.
        var fa = document.querySelector('.pomo-first-allow');
        if (fa) fa.outerHTML = macSafariNoteHtml();
        refreshTabletTip();
        if (inTabletApp() && !appSetupDoneFlag()) showAppSetup();
      } else {
        state.pomoBlockedReason = 'denied';
        renderCalendar();
      }
    });
  }

  function pomoReset() {
    claimPomoDriver();
    clearTimeout(pomo.timerId);
    pomo.running = false;
    pomo.mode = 'work';
    pomo.totalSeconds = pomoDurationFor('work');
    pomo.secondsLeft = pomo.totalSeconds;
    flashPomoRing();
    updatePomoDisplay();
    savePomoActiveState();
  }

  function pomoSkip() {
    // A disabled button already suppresses the click that would reach here
    // (see updatePomoDisplay/renderPomodoro), but this mirrors the same
    // belt-and-suspenders discipline pomoToggleRun already applies for its
    // own gates (pomoIsFrozen/state.needsRename) — never trust the DOM
    // alone to be the only thing enforcing a rule the underlying function
    // itself can check for free.
    if (pomo.mode === 'work') return;
    claimPomoDriver();
    ensurePomoAudioCtx(); // real click — Skip can fire a chime even if Start was never pressed
    clearTimeout(pomo.timerId);
    flashPomoRing();
    // fromNow=true — see pomoAdvance: a Skip must always start the next
    // phase fresh from right now, never cascade from a possibly-stale old
    // deadline (that's what pomoTick's own catch-up loop is for).
    pomoAdvance(true);
    if (pomo.running) pomoTick(); // self-schedules its own next tick — see pomoTick
  }

  // Guests have no identity to save durations against — localStorage (see
  // savePomoSettings) is all they get, same as before this existed. For a
  // signed-in student this is what makes a customized setup follow them to
  // a different device/browser instead of only living in the one that
  // saved it (see loadMonth's pomo-settings fetch for the read side).
  function saveRemotePomoSettings() {
    if (!state.student) return;
    api('/pomo-settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: state.student.email, work: pomoSettings.work, shortBreak: pomoSettings.shortBreak, longBreak: pomoSettings.longBreak, cycle: pomoSettings.cycle }),
    }).catch(function () { /* non-critical — localStorage on this device still has it */ });
  }

  // Saves only the ring color to the account (see applyTrackerData's
  // gradient merge). Separate from saveRemotePomoSettings so picking a
  // color never writes durations, and a failure here never touches them.
  function saveRemotePomoGradient() {
    if (!state.student) return;
    api('/pomo-settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: state.student.email, gradient: pomoSettings.gradient }),
    }).catch(function () { /* non-critical, this browser still has it */ });
  }

  // Reads the settings form, clamps/validates, persists, and — only if the
  // timer isn't currently mid-countdown — applies immediately to the
  // current phase. A running timer keeps counting down on the old
  // duration; new settings take effect starting next phase, so changing
  // "Focus minutes" mid-focus-session can't yank time out from under you.
  // The same protection has to cover a PAUSED mid-session timer too, not
  // just a running one — `!pomo.running` alone doesn't distinguish
  // "genuinely idle, safe to recompute" from "paused 5 minutes into a real
  // 25-minute session," so clicking Save (even to change an unrelated
  // field like Short break) used to silently snap a paused Focus countdown
  // right back to its full duration. `secondsLeft === totalSeconds` is
  // the real test — a paused session that's actually consumed any time
  // never has those equal.
  function applyPomoSettings() {
    var work = clampPomoWork(document.getElementById('pomo-set-work').value, pomoSettings.work);
    var shortBreak = clampMinutes(document.getElementById('pomo-set-short').value, pomoSettings.shortBreak, 1, 60);
    var longBreak = clampMinutes(document.getElementById('pomo-set-long').value, pomoSettings.longBreak, 1, 90);
    var cycle = clampMinutes(document.getElementById('pomo-set-cycle').value, pomoSettings.cycle, 1, 12);
    // gradient carried over explicitly — it's not one of this form's own
    // fields (the swatch click handler owns pomoSettings.gradient
    // directly), but this rebuild used to silently drop it, so clicking
    // Save changes reset the ring color back to the default on the very
    // next page load even though nothing here touched it.
    pomoSettings = { work: work, shortBreak: shortBreak, longBreak: longBreak, cycle: cycle, gradient: pomoSettings.gradient };
    savePomoSettings();
    saveRemotePomoSettings();

    document.getElementById('pomo-set-work').value = work;
    document.getElementById('pomo-set-short').value = shortBreak;
    document.getElementById('pomo-set-long').value = longBreak;
    document.getElementById('pomo-set-cycle').value = cycle;

    if (!pomo.running && pomo.secondsLeft === pomo.totalSeconds) {
      pomo.totalSeconds = pomoDurationFor(pomo.mode);
      pomo.secondsLeft = pomo.totalSeconds;
    }
    updatePomoDisplay();

    var panel = document.getElementById('pomo-settings');
    if (panel) panel.hidden = true;
  }

  // The gate shown in place of the real timer until notifications are
  // granted (see renderPomodoro). Not a full-featured card — no settings,
  // no Start/Reset/Skip — since nothing about the timer is usable yet.
  // Only appears after a Start click actually needed notification
  // permission and didn't get it (see pomoToggleRun, which sets
  // state.pomoBlockedReason) — never shown just because permission
  // happens to not be granted yet, so the clock/dots/Start button stay
  // fully visible the whole time, before anyone's clicked anything.
  function renderPomoNotifyNotice() {
    if (!state.pomoBlockedReason) return '';
    var html = '<div class="pomo-notify-notice fade-in" id="pomo-notify-notice">';
    if (state.pomoBlockedReason === 'unsupported') {
      html += '<div class="pomo-gate-title">Focus Timer isn’t available here</div>' +
        '<p class="pomo-gate-body">This browser doesn’t support notifications, which the Focus Timer requires. Try a different browser to use it.</p>';
    } else {
      // requestPermission() can never re-show the prompt once a browser has
      // recorded "denied" for this origin — it just silently returns
      // "denied" again immediately, no dialog, no matter how it's called.
      // Only the student flipping it in their own browser's site settings
      // can undo that, so the instructions have to be specific enough to
      // actually follow rather than a vague "check your settings".
      if (isTouchScreen()) {
        html += '<div class="pomo-gate-title">Turn on alerts to use the timer</div>' +
          '<p class="pomo-gate-body">TAAI Focus needs alerts so you know when each session ends. To turn them on: ' + notifyAllowSteps() + '</p>' +
          '<button class="pomo-btn pomo-btn-primary" id="pomo-gate-reload" type="button">I’ve turned them on, check again</button>';
        return html + '</div>';
      }
      if (isDesktopBrowser()) {
        html += '<div class="pomo-gate-title">Notifications are blocked</div>' +
          '<p class="pomo-gate-body">' + (isMacSafari() ? desktopAlertIntro() : 'Focus mode needs notifications so you know when a session ends, and ' + desktopBrowser().name + ' has them blocked for this site. Here’s how to turn them on:') + '</p>' +
          desktopAlertStepsHtml() +
          '<button class="pomo-btn pomo-btn-primary" id="pomo-gate-reload" type="button">I’ve updated it, reload</button>';
        return html + '</div>';
      }
      html += '<div class="pomo-gate-title">Notifications are blocked</div>' +
        '<p class="pomo-gate-body">Your browser saved a “Block” choice for this site, so it can’t prompt you again automatically. To fix it:</p>' +
        '<ol class="pomo-gate-steps">' +
        '<li>Click the 🔒 or ⓘ icon next to this page’s address (on Safari: the <strong>Safari</strong> menu → Settings → Websites → Notifications)</li>' +
        '<li>Set Notifications for this site to <strong>Allow</strong></li>' +
        '<li>Come back here and reload</li>' +
        '</ol>' +
        '<button class="pomo-btn pomo-btn-primary" id="pomo-gate-reload" type="button">I’ve updated it, reload</button>';
    }
    html += '</div>';
    return html;
  }

  // True only while a real, currently-in-effect freeze is on record — see
  // record_malpractice_incident in schema.sql. Guests always read false
  // (state.malpractice is null for them, see loadMonth), matching that
  // they can't have an account to freeze in the first place.
  function pomoIsFrozen() {
    return !!(state.malpractice && state.malpractice.frozenUntil && new Date(state.malpractice.frozenUntil).getTime() > Date.now());
  }

  // Shown inline alongside the normal timer controls (same spot as
  // renderPomoNotifyNotice, just below Start/Reset/Skip) — not a
  // replacement gate, since only the frozen case actually needs to block
  // anything; the 2-3-incident warning band is informational only, the
  // timer itself stays fully usable underneath it. See
  // record_malpractice_incident's own comment for what each incident
  // count actually means: 1 is silent (nothing shown here at all), 2-3
  // is a warning with no freeze, 4+ is an active freeze.
  // Renders IN PLACE OF the clock/dots/controls (see .pomo-clock-wrap in
  // renderPomodoro, and showMalpracticeGate there) rather than as a small
  // notice sitting below them — a direct request ("can the message come
  // in place of the clock and then you press okay to go back to the
  // clock?"), and also what fixed a real layout bug the earlier
  // below-the-controls version caused: .pomo-today-row .pomodoro-card has
  // no explicit width of its own (relies on shrink-to-fit sizing driven
  // by the ring being the widest thing inside it), and the warning
  // message's long unwrapped sentence became the new widest content,
  // ballooning the whole card and squeezing #today-leaderboard-card down
  // to a sliver — seen directly in a real screenshot. This gate sits
  // inside the same ring-width-constrained card as everything else, so
  // it can't cause that again.
  //
  // Always rendered (never conditionally omitted) — `show` just toggles
  // its `hidden` attribute, the same pattern the settings panel already
  // uses, so dismissing it later is a plain DOM toggle (see the Okay
  // button's click handler in bindCalendarEvents), not something that
  // needs a full re-render.
  //
  // The Okay button only exists for the warning band (2-3 incidents), not
  // an active freeze — there's nothing to "go back to" during a freeze,
  // since Start would still refuse to do anything underneath it (see
  // pomoIsFrozen() in pomoToggleRun) — dismissing would just reveal a
  // clock that doesn't work, which is worse than not dismissing at all.
  // True while the (non-freeze) warning is still worth showing — 2-3
  // incidents AND it hasn't already been dismissed 3 times for this exact
  // incident count. malpractice_incident_count itself never decreases
  // (a permanent record for admin visibility — see schema.sql), but
  // malpractice_warning_ack_count does reset to 0 whenever a genuinely
  // new incident happens, so a fresh incident always gets its own fresh
  // 3-nag budget rather than inheriting an already-exhausted one.
  function pomoMalpracticeWarningActive() {
    return !!(state.malpractice && state.malpractice.incidentCount >= 2 && (state.malpractice.warningAckCount || 0) < 3);
  }

  // Which single thing (if any) currently occupies the clock's gate slot
  // — direct request to reuse that one space for more than the
  // malpractice notice, rather than stacking a second box beside it:
  // "we would want to use the malpractice detected popup space for
  // another notification." Priority order, not independent flags: an
  // active freeze always wins (nothing else matters if Start can't work
  // at all regardless of what else is going on); needs-rename is next —
  // it also blocks Start, but unlike a freeze the student can resolve it
  // right here immediately, so it's worth surfacing over a merely-
  // informational notice; the malpractice warning band never blocks
  // Start at all, so it only gets the slot when nothing more urgent
  // needs it.
  function pomoGateState() {
    if (state.pomoElsewhere) return 'elsewhere';
    if (pomoIsFrozen()) return 'freeze';
    if (state.needsRename) return 'rename';
    if (pomoMalpracticeWarningActive()) return 'warning';
    return null;
  }

  // Kept free of internal terms like "attempts" or "checks" throughout,
  // per direct instruction earlier in this feature's history — showing
  // the real number is a later, separate ask ("make the number of tries
  // visible") and doesn't reopen that one; "tries" reads as plain,
  // human wording, not jargon.
  function pomoRenameGateHintText() {
    // "Discord" links to /discord (the site's single Discord redirect, see
    // netlify.toml), 2026-10-08; em dashes removed from this copy too.
    var discord = '<a class="discord-inline" href="/discord" target="_blank" rel="noopener noreferrer">Discord</a>';
    var n = state.gateTriesLeft;
    if (n === 0) return 'You\'re out of tries for this month. Please reach out to our team on ' + discord + ' for help.';
    if (typeof n === 'number') {
      return 'You have ' + n + ' ' + (n === 1 ? 'try' : 'tries') + ' left this month. If they don\'t work out, reach out to our team on ' + discord + ' for help.';
    }
    // gateTriesLeft not resolved yet (brief window before the tracker-
    // data fetch returns): count-free wording as a harmless fallback.
    return 'Take your time picking a name. If it doesn\'t work out after a few tries, reach out to our team on ' + discord + ' for help.';
  }

  // Please-rename gate — reuses the exact same #pomo-malpractice-gate
  // element id and hide/reveal mechanism as the malpractice notice below
  // (same box, different content depending on pomoGateState), rather
  // than a second parallel gate needing its own separate reveal/dismiss
  // wiring. No Okay/dismiss button, same reasoning as an active freeze —
  // there's nothing to "go back to" while Start is still blocked
  // underneath it (see needsRenameGate() in pomoToggleRun); the rename
  // form itself, submitted successfully, is what clears this (rename.js
  // resets needs_rename server-side as part of the same write — see its
  // own comment).
  function renderPomoRenameGateHtml(show) {
    return '<div class="pomo-malpractice-gate pomo-malpractice-gate--rename" id="pomo-malpractice-gate"' + (show ? '' : ' hidden') + '>' +
      '<div class="pomo-gate-title">✏️ Update your name</div>' +
      // Deliberately NOT "enter your real name" — the system never
      // actually requires real/legal identity, only that the name isn't
      // inappropriate. Framing this as "check/pick something else" is
      // both more accurate and less demanding than implying a real-name
      // requirement that doesn't exist. Also deliberately doesn't quote
      // the actual current name here — while this gate is showing, that
      // name IS the flagged content, and quoting it back would broadcast
      // the exact inappropriate text on screen (see identityDisplayName's
      // own comment for the real report that caught this).
      '<p class="pomo-gate-body">Your current name isn’t usable here. Please pick a different one to keep using Focus sessions.</p>' +
      '<form id="pomo-rename-gate-form" class="rename-form">' +
      '<input id="pomo-rename-gate-input" type="text" maxlength="60" required autocomplete="name" placeholder="Pick a new name"' + (state.gateTriesLeft === 0 ? ' disabled' : '') + '>' +
      // Disabled from the very first paint once gateTriesLeft is known to
      // be 0 (escalated — self-service is genuinely over server-side at
      // that point, rename.js rejects unconditionally), not just after a
      // failed submit — no point letting someone type and click into a
      // guaranteed rejection they can't act on anyway.
      '<button type="submit" class="pomo-btn pomo-btn-primary"' + (state.gateTriesLeft === 0 ? ' disabled' : '') + '><span class="pomo-rename-gate-btn-label">Save</span></button>' +
      '</form>' +
      // Shown every time this gate appears, not just a one-off first-use
      // flag — a plain, always-accurate note is simpler than trying to
      // detect "is this genuinely their first time," and never goes
      // stale. Deliberately avoids internal terms like "attempts" or
      // "checks" — just a warm, human description of what happens. Now
      // shows the real remaining count once known (gateTriesLeft, from
      // tracker-data.js's own GATE_CHECK_LIMIT-aware read), on direct
      // request ("make the number of tries visible") — falls back to the
      // original vaguer wording only for the brief window before that
      // fetch resolves (gateTriesLeft still null).
      // Once out of tries (escalated), this line is the ONLY thing
      // telling the student what to actually do next (reach out on
      // Discord) — a plain muted color read as easy to miss, per direct
      // follow-up on a screenshot. .pomo-gate-hint--urgent only applies
      // at state.gateTriesLeft === 0, so the ordinary "N tries left"
      // wording stays exactly as muted as before.
      '<p class="pomo-gate-hint' + (state.gateTriesLeft === 0 ? ' pomo-gate-hint--urgent' : '') + '">' + pomoRenameGateHintText() + '</p>' +
      (state.pomoRenameGateError ? '<p class="form-error">' + escapeHtml(state.pomoRenameGateError) + '</p>' : '') +
      '</div>';
  }

  function renderPomoMalpracticeGateHtml(show) {
    var gateState = pomoGateState();
    if (!gateState) return '';
    if (gateState === 'rename') return renderPomoRenameGateHtml(show);
    if (gateState === 'elsewhere') return renderPomoElsewhereGateHtml();
    var frozen = gateState === 'freeze';
    var html = '<div class="pomo-malpractice-gate' + (frozen ? ' pomo-malpractice-gate--freeze' : ' pomo-malpractice-gate--warning') + '" id="pomo-malpractice-gate"' + (show ? '' : ' hidden') + '>' +
      '<div class="pomo-gate-title">⚠️ Malpractice Detected</div>';
    if (frozen) {
      var until = new Date(state.malpractice.frozenUntil).toLocaleString();
      html += '<p class="pomo-gate-body">Repeated irregular session timing was detected on this account. Focus sessions are frozen until <strong>' + escapeHtml(until) + '</strong>.</p>';
    } else {
      html += '<p class="pomo-gate-body">Irregular session timing was noticed on this account. Continued attempts may result in Focus sessions being frozen.</p>' +
        '<button class="pomo-btn pomo-btn-primary" id="pomo-malpractice-okay" type="button">Okay</button>';
    }
    html += '</div>';
    return html;
  }

  // One row of the settings panel's stepper controls — label, then a
  // −/+ pair either side of the number field (see .pomo-stepper). Factored
  // out since all four rows (Focus/Short break/Long break/Sessions) are
  // otherwise identical markup differing only in id/min/max/value/unit.
  function pomoStepperRowHtml(label, id, min, max, value, unit) {
    return '<div class="pomo-setting-row"><label for="' + id + '">' + label + '</label>' +
      '<div class="pomo-stepper">' +
      '<button class="pomo-stepper-btn" data-target="' + id + '" data-dir="-1" type="button" aria-label="Decrease ' + label + '">−</button>' +
      '<input type="number" id="' + id + '" min="' + min + '" max="' + max + '" value="' + value + '">' +
      '<button class="pomo-stepper-btn" data-target="' + id + '" data-dir="1" type="button" aria-label="Increase ' + label + '">+</button>' +
      '</div><span>' + unit + '</span></div>';
  }

  // 5 small clickable swatches, one per POMO_GRADIENTS preset — clicking
  // one updates pomoSettings.gradient, saves it, and calls
  // applyPomoGradient() for an immediate live update (see that function's
  // own comment on why this doesn't need a re-render).
  // A plain element with role="button", not a real <button> — the
  // appearance:none fix for the earlier "square inside a circle" report
  // (native button chrome surviving under the circular clip) measured
  // clean in headless Chrome, but the same complaint kept recurring in
  // real Safari, which has its own separate, harder-to-pin native-control
  // rendering quirks for round <button>s (no way to automate real Safari
  // in this environment to chase the exact cause — JavaScript-from-
  // AppleScript is off, and flipping that is a Safari settings change,
  // not something to do unprompted). Sidestepping native control
  // rendering entirely — rather than fighting a second, WebKit-specific
  // version of the same bug — needs role="button"/tabindex/a keydown
  // handler to stay keyboard-accessible (see the swatch click-handler
  // block in bindCalendarEvents for the matching Enter/Space handling).
  // "still squares inside circles" turned out, after three rounds chasing
  // native-control-rendering bugs, to not be a rendering bug at all — the
  // actual ask is "just whole colour balls... no colour shape inside".
  // A first attempt swapped the original 135deg LINEAR gradient (visible
  // diagonal band at 22px) for a RADIAL one centered near the top-left —
  // still wrong, and in fact a clearer version of the same complaint: the
  // radial's own bright center reads as its own distinct highlight/shape
  // inside the ball, just a round one instead of a diagonal one. Any
  // gradient at all risks this at this size — the only way to guarantee
  // zero internal shape is a genuinely flat, single solid color. Uses
  // each preset's middle/signature color (g.colors[1], the same hue
  // already used as that preset's "headline" stop everywhere else) as a
  // plain background, not a gradient at all.
  function pomoGradientSwatchesHtml() {
    var html = '<div class="pomo-setting-row pomo-gradient-row"><label>Ring color</label><div class="pomo-gradient-swatches">';
    POMO_GRADIENTS.forEach(function (g, i) {
      var selected = i === pomoSettings.gradient;
      html += '<span class="pomo-gradient-swatch' + (selected ? ' selected' : '') + '" role="button" tabindex="0" data-gradient-index="' + i + '" aria-label="' + g.name + '" aria-pressed="' + selected + '" style="background:' + g.colors[1] + '"></span>';
    });
    html += '</div></div>';
    return html;
  }

  // Time of day as parts, so AM/PM can be styled smaller; a moon icon from
  // 7 PM to 6 AM and a sun icon otherwise.
  var WALL_MOON = '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"/></svg>';
  var WALL_SUN = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4.2" fill="currentColor" stroke="none"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/></svg>';
  function wallClockParts() {
    var d = new Date(), time = '', period = '';
    try {
      new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit' }).formatToParts(d).forEach(function (p) {
        if (p.type === 'dayPeriod') period += p.value;
        else if (p.type === 'hour' || p.type === 'minute' || p.type === 'literal') time += p.value;
      });
      time = time.trim();
    } catch (e) { time = d.getHours() + ':' + pad(d.getMinutes()); }
    var h = d.getHours();
    return { time: time, period: period.trim(), night: h >= 19 || h < 6 };
  }
  function wallClockText() { var c = wallClockParts(); return c.time + (c.period ? ' ' + c.period : ''); }
  function wallClockInner() {
    var c = wallClockParts();
    return '<span class="pomo-wallclock-icon' + (c.night ? ' is-night' : '') + '">' + (c.night ? WALL_MOON : WALL_SUN) + '</span>' +
      '<span class="pomo-wallclock-time">' + escapeHtml(c.time) + '</span>' +
      (c.period ? '<span class="pomo-wallclock-ampm">' + escapeHtml(c.period) + '</span>' : '');
  }
  function tickWallClock() {
    var el = document.getElementById('pomo-wallclock');
    if (!el) return;
    var t = wallClockText();
    if (el.getAttribute('data-t') !== t) { el.setAttribute('data-t', t); el.setAttribute('aria-label', 'Current time ' + t); el.innerHTML = wallClockInner(); }
  }
  // Wakes once a minute, right as the minute changes, instead of every
  // second; also refreshes when the tab comes back into view (browsers
  // delay timers in background tabs).
  (function scheduleWallClock() {
    tickWallClock();
    setTimeout(scheduleWallClock, 60000 - (Date.now() % 60000) + 50);
  })();
  document.addEventListener('visibilitychange', function () { if (!document.hidden) tickWallClock(); });

  function renderPomodoro() {
    var frac = pomo.totalSeconds > 0 ? pomo.secondsLeft / pomo.totalSeconds : 1;
    var offset = POMO_RING_CIRCUMFERENCE * (1 - frac);
    // Sets the initial --pomo-g1/2/3 values inline (applyPomoGradient
    // updates them live afterward, e.g. when a swatch is picked, without
    // needing a re-render) — read by .pomodoro-time's CSS and, via each
    // <stop>'s own inline style below, the ring's SVG gradient too, so
    // both always agree on the same selected preset.
    var pomoGradPreset = POMO_GRADIENTS[pomoSettings.gradient] || POMO_GRADIENTS[0];
    var pomoGradStyle = '--pomo-g1:' + pomoGradPreset.colors[0] + ';--pomo-g2:' + pomoGradPreset.colors[1] + ';--pomo-g3:' + pomoGradPreset.colors[2] + ';--pomo-glow:' + pomoGradPreset.glow + ';' +
      '--pomo-break-g1:' + pomoGradPreset.breakColors[0] + ';--pomo-break-g2:' + pomoGradPreset.breakColors[1] + ';--pomo-break-glow:' + pomoGradPreset.breakGlow + ';';

    // Whether the clock/dots/controls should start out hidden behind a
    // gate instead — see pomoGateState()/renderPomoMalpracticeGateHtml
    // below (freeze, needs-rename, or the malpractice warning, whichever
    // currently applies — only one at a time occupies this slot). Both
    // blocks are ALWAYS rendered (never conditionally swapped in the
    // HTML string itself), one just starts with the `hidden` attribute —
    // the same always-present-just-toggled pattern the settings panel
    // already uses (see pomo-settings-toggle in bindCalendarEvents), so
    // dismissing the gate later is a plain DOM toggle, not a re-render
    // that would replay this card's .fade-in entrance.
    var showMalpracticeGate = pomoGateState() !== null;

    return '<div class="pomodoro-card fade-in' + (pomo.mode === 'break' ? ' on-break' : '') + '" id="pomo-card" style="' + pomoGradStyle + '">' +
      renderPomoMalpracticeGateHtml(showMalpracticeGate) +
      '<div class="pomo-clock-wrap"' + (showMalpracticeGate ? ' hidden' : '') + '>' +
      '<div class="pomodoro-ring-wrap">' +
      // The real time of day, from the device's clock (2026-11-14), mirroring
      // the settings gear on the ring's other top corner. Kept current by
      // tickWallClock below.
      '<div class="pomo-wallclock" id="pomo-wallclock" role="img" data-t="' + wallClockText() + '" aria-label="Current time ' + wallClockText() + '">' + wallClockInner() + '</div>' +
      // Anchored to the ring itself (a child of ring-wrap, not the card) —
      // sitting on the ring's own top-right edge reads as "settings for
      // this timer" the way a badge on a dial does, rather than floating
      // in the card's corner with a gap of empty space around it.
      // Fullscreen and settings share one pill in the top-right corner,
      // matching the clock pill in the top-left (2026-11-18).
      '<div class="pomo-tools">' +
      '<button class="pomo-zen-open' + (zenSeen() ? '' : ' is-new') + '" id="pomo-zen-open" aria-label="Fullscreen timer" title="Fullscreen timer" type="button">' +
      '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>' +
      '</button>' +
      '<button class="pomo-settings-toggle" id="pomo-settings-toggle" aria-label="Timer settings" title="Timer settings" type="button">' +
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.324.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 0 1 1.37.49l1.296 2.247a1.125 1.125 0 0 1-.26 1.431l-1.003.827c-.293.24-.438.613-.431.992a6.759 6.759 0 0 1 0 .255c-.007.378.138.75.43.99l1.005.828c.424.35.534.954.26 1.43l-1.298 2.247a1.125 1.125 0 0 1-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.57 6.57 0 0 1-.22.128c-.331.183-.581.495-.644.869l-.213 1.28c-.09.543-.56.941-1.11.941h-2.594c-.55 0-1.019-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 0 1-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 0 1-1.369-.49l-1.297-2.247a1.125 1.125 0 0 1 .26-1.431l1.004-.827c.292-.24.437-.613.43-.992a6.932 6.932 0 0 1 0-.255c.007-.378-.138-.75-.43-.99l-1.004-.828a1.125 1.125 0 0 1-.26-1.43l1.297-2.247a1.125 1.125 0 0 1 1.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.087.22-.128.332-.183.582-.495.644-.869l.214-1.281Z"/><path d="M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z"/></svg>' +
      '</button>' +
      '</div>' +
      // Semi-circle gauge — a real 180-degree arc <path> (M <left> A r r 0 0 1
      // <right>), not a full <circle>. viewBox is 200x160 (shorter than the
      // old 200x200 square) since there's no bottom half of a circle to
      // reserve space for any more; the mode label sits inside the dome
      // this leaves, the countdown itself below it (see
      // .pomodoro-mode-wrap/.pomodoro-time-wrap).
      '<svg class="pomodoro-ring" viewBox="0 0 200 160">' +
      // Gradient strokes, not the old flat var(--purple)/var(--green) —
      // reuses the site's own established brand gradient recipe (see
      // .btn-primary/.focus-toggle: pink -> purple -> blue) rather than
      // inventing a new palette. Defined once here since renderPomodoro()
      // itself only ever renders once per page (the #pomo-ring-gradient-*
      // ids would collide if it didn't).
      '<defs>' +
      '<linearGradient id="pomo-ring-gradient-work" x1="0%" y1="0%" x2="100%" y2="100%">' +
      '<stop offset="0%" style="stop-color:var(--pomo-g1)"/><stop offset="55%" style="stop-color:var(--pomo-g2)"/><stop offset="100%" style="stop-color:var(--pomo-g3)"/>' +
      '</linearGradient>' +
      '<linearGradient id="pomo-ring-gradient-break" x1="0%" y1="0%" x2="100%" y2="100%">' +
      '<stop offset="0%" style="stop-color:var(--pomo-break-g1)"/><stop offset="100%" style="stop-color:var(--pomo-break-g2)"/>' +
      '</linearGradient>' +
      '</defs>' +
      pomoTickMarksHtml() +
      '<path class="pomo-ring-track" d="M 25 95 A ' + POMO_RING_R + ' ' + POMO_RING_R + ' 0 0 1 175 95"></path>' +
      '<path class="pomo-ring-progress" id="pomo-ring-progress" d="M 25 95 A ' + POMO_RING_R + ' ' + POMO_RING_R + ' 0 0 1 175 95" ' +
      'stroke-dasharray="' + POMO_RING_CIRCUMFERENCE + '" stroke-dashoffset="' + offset + '"></path>' +
      '</svg>' +
      // Split into two separately-positioned pieces rather than one shared
      // flex column — the mode label sits inside the dome (the space the
      // arc actually encloses), the countdown itself sits below the arc's
      // flat diameter line, in the wide-open area with no dome-narrowing
      // width constraint at all (see .pomodoro-mode-wrap/.pomodoro-time-wrap).
      '<div class="pomodoro-mode-wrap">' +
      '<div class="pomodoro-mode' + (pomo.running ? ' pomo-active' : '') + '" id="pomo-mode">' + (pomo.mode === 'work' ? 'Focus' : 'Break') + '</div>' +
      '</div>' +
      '<div class="pomodoro-time-wrap">' +
      '<div class="pomodoro-time" id="pomo-time">' + formatPomoTime(pomo.secondsLeft) + '</div>' +
      '</div>' +
      '</div>' +
      '<div class="pomodoro-dots" id="pomo-dots">' + (VICE_NIGHT ? pomoStarsHtml() : pomoDotsText()) + '</div>' +
      '<div class="pomodoro-session-label" id="pomo-session-label">' + pomoSessionLabel() + '</div>' +
      '<div class="pomodoro-controls">' +
      '<button id="pomo-reset" class="pomo-btn pomo-btn-secondary" aria-label="Reset" title="Reset">' +
      '<span class="pomo-btn-icon">' + POMO_ICON_RESET + '</span><span class="pomo-btn-label">Reset</span></button>' +
      '<button id="pomo-toggle" class="pomo-btn pomo-btn-primary">' +
      '<span class="pomo-btn-icon" id="pomo-toggle-icon" data-state="' + (pomo.running ? 'pause' : 'play') + '">' + (pomo.running ? POMO_ICON_PAUSE : POMO_ICON_PLAY) + '</span>' +
      '<span class="pomo-btn-label">' + (pomo.running ? 'Pause' : 'Start') + '</span></button>' +
      '<button id="pomo-skip" class="pomo-btn pomo-btn-secondary" aria-label="Skip"' + (pomo.mode === 'work' ? ' disabled title="Skipping a Focus session forfeits it, no credit either way. Only available during breaks."' : ' title="Skip"') + '>' +
      '<span class="pomo-btn-icon">' + POMO_ICON_SKIP + '</span><span class="pomo-btn-label">Skip</span></button>' +
      '</div>' +
      '</div>' + // .pomo-clock-wrap
      (pomoJustSignedUp ? '<p class="pomo-signed-up" id="pomo-signed-up">You\'re signed up. Press <b>Start</b> to begin your first session.</p>' : '') +
      pomoTabletTipHtml() +
      macSafariNoteHtml() +
      renderPomoNotifyNotice() +
      '<div class="pomo-settings" id="pomo-settings" hidden>' +
      '<div class="pomo-settings-header">⚙️ Timer settings</div>' +
      pomoGradientSwatchesHtml() +
      pomoStepperRowHtml('Focus', 'pomo-set-work', 1, POMO_WORK_MAX_MINUTES, pomoSettings.work, 'min') +
      '<p class="pomo-work-max-alert" id="pomo-work-max-alert">⏱️ Max session limit is 120 minutes.</p>' +
      pomoStepperRowHtml('Short break', 'pomo-set-short', 1, 60, pomoSettings.shortBreak, 'min') +
      pomoStepperRowHtml('Long break', 'pomo-set-long', 1, 90, pomoSettings.longBreak, 'min') +
      pomoStepperRowHtml('Sessions / long break', 'pomo-set-cycle', 1, 12, pomoSettings.cycle, '') +
      '<div class="pomo-test-row">' +
      '<button class="pomo-test-sound" id="pomo-test-sound" type="button">🔊 Test sound</button>' +
      '<button class="pomo-test-sound" id="pomo-test-notify" type="button">🔔 Test notification</button>' +
      '</div>' +
      '<p class="pomo-notify-tip" id="pomo-test-notify-status" role="status">Press Test notification to check that session alerts reach you.</p>' +
      '<button class="pomo-btn pomo-btn-primary pomo-settings-save" id="pomo-settings-save" type="button">Save changes</button>' +
      '</div>' +
      '</div>';
  }

  // 12a/1a.../11a/12p/1p.../11p — compact hour-of-day labels.
  function hourLabel12(h) {
    var period = h < 12 ? 'a' : 'p';
    var h12 = h % 12;
    if (h12 === 0) h12 = 12;
    return h12 + period;
  }

  // Batch-wide "when does everyone actually study" histogram — see
  // pomo_hourly_activity in schema.sql / fetchHourlyActivity in
  // lib/supabase.js. Grouped into 8 three-hour buckets rather than 24
  // individual bars — the original per-hour version packed 24 slivers
  // into a ~200px column (each bar only 6-7px wide), which read as noise
  // rather than a chart (direct feedback: "the graph looks terrible").
  // Wider, fewer bars with a real label under every one of them (not
  // just every 3rd, which the 24-bar version needed just to avoid
  // crowding) reads as an actual bar chart at this size.
  // The bucket (0-7) covering right now, by the viewer's own local hour —
  // same "just use the browser's local time" convention todayIso() etc.
  // already rely on for this India-based audience, not a server round
  // trip. Shared by the bars (to mark which one is "now") and the busy
  // meter (which reports on this exact bucket, not the historically
  // busiest one).
  function hourlyCurrentBucketIdx() {
    return Math.floor(new Date().getHours() / 3);
  }

  // The "now" dot (see pomoHourlyActivityHtml) is only ever computed at
  // render time — a tab left open across an hour boundary (this page's
  // own docs already note students keep it open 12-14 hours daily) would
  // keep pointing at whichever bucket was current when the card last
  // fully re-rendered, not the real current one — direct report, a
  // screenshot showing the dot still on an old bar. Patches the DOM in
  // place rather than re-rendering the whole card (same "don't replay
  // a .fade-in ancestor's entrance for a routine update" discipline this
  // page already applies elsewhere), and is a no-op on any render where
  // the bucket hasn't actually changed, not just cosmetically re-adding
  // an already-present class. Piggybacked on applyLiveCountUpdate rather
  // than its own new interval — that function already fires reliably
  // every 60s in BOTH contexts the Today card can appear in (Focus Mode
  // and the plain checklist, via refreshLeaderboard/
  // refreshLastWeekChampions respectively), the same "two existing polls
  // already cover every context" reasoning that already replaced the
  // busy meter's own dedicated poll — up to a minute's staleness on the
  // hour boundary is a non-issue for a display this coarse.
  function refreshHourlyNowIndicator() {
    var cols = document.querySelectorAll('.hourly-activity-bars .hourly-bar-col');
    if (!cols.length) return;
    var nowIdx = hourlyCurrentBucketIdx();
    cols.forEach(function (col, idx) {
      var isNow = col.classList.contains('hourly-bar-col--now');
      var shouldBeNow = idx === nowIdx;
      if (shouldBeNow === isNow) return;
      col.classList.toggle('hourly-bar-col--now', shouldBeNow);
      var label = col.querySelector('.hourly-bar-label');
      if (!label) return;
      var dot = label.querySelector('.hourly-bar-now-dot');
      if (shouldBeNow && !dot) {
        dot = document.createElement('span');
        dot.className = 'hourly-bar-now-dot';
        label.appendChild(dot);
      } else if (!shouldBeNow && dot) {
        dot.remove();
      }
    });
  }

  // 2026-11-18: the "Activity by hour" bars were removed (direct
  // feedback: "the graph is pretty much useless, only the busy meter is
  // useful"; it summed every session since August, so it barely changed).
  // The wrapper and class names stay so the reveal observer and layout
  // keep working; only the busy meter renders now.
  function pomoHourlyActivityHtml() {
    return '<div class="hourly-activity hourly-activity--meter-only">' +
      '<div class="hourly-activity-body">' +
      hourlyBusyMeterHtml() +
      '</div>' +
      '</div>';
  }

  // How many students are in a live focus/break session RIGHT NOW, and
  // where that falls on a Chill<->Intense scale — a genuinely different
  // calculation from the bars above (which are a cumulative, all-time
  // histogram of past completed sessions). state.liveCount comes from
  // fetchLiveCount (lib/supabase.js) via tracker-data.js's initial batch,
  // then via applyLiveCountUpdate — piggybacked on whichever of
  // refreshLeaderboard/refreshLastWeekChampions is already polling every
  // 60s for its own reasons (pomodoro-leaderboard.js/last-week-leaders.js
  // both now carry liveCount alongside their own data), rather than a
  // separate poll of its own — a real-time number, not a static fact, so
  // the marker keeps moving as it changes, unlike the bars (which only
  // change once per session completion anywhere, not worth polling this
  // same card for on its own). applyLiveCountUpdate patches the existing
  // marker element directly rather than regenerating this HTML on every
  // poll tick, see animateHourlyBusyMeter's own comment for why.
  // What counts as "fully Intense" (the right end of the track) is now
  // self-calibrating, not a hardcoded guess — direct request ("can the
  // max be the max of all time encountered, which is updated
  // dynamically and the min be of 0"), after a hand-picked cap (first
  // 10, then 20) kept needing a person to notice it was miscalibrated
  // and manually raise it. state.liveCountMax is the real all-time high
  // (see live_count_stats/update_live_count_max in schema.sql,
  // maintained server-side by fetchLiveCount every time anyone's
  // request checks the live count) — min is always 0, max is whatever
  // the highest concurrent count anyone has ever actually triggered, so
  // the scale adjusts itself as the batch's real usage patterns emerge
  // instead of drifting stale against a fixed number.
  // Once the marker is at least this far toward the Intense end, it gets
  // a 🔥 above it — direct request ("after a certain threshold of busy
  // meter in the intense side can we have a fire emoji"). 70 means
  // solidly past the midpoint, not just barely leaning intense.
  var BUSY_METER_FIRE_THRESHOLD = 70;
  function hourlyMeterMarkerClass(pct) {
    return 'hourly-busy-meter-marker' + (pct >= BUSY_METER_FIRE_THRESHOLD ? ' hourly-busy-meter-marker--fire' : '');
  }
  function hourlyBusyMeterHtml() {
    var liveCount = state.liveCount || 0;
    var liveCountMax = Math.max(state.liveCountMax || 0, liveCount, 1);
    // A single real hour ("3p–4p"), not the bars' own 3-hour bucket
    // range — direct request ("use hourly intervals to calculate not
    // three hourly"). The bars still group by 3 hours for chart
    // readability (see hourlyCurrentBucketIdx/pomoHourlyActivityHtml,
    // unchanged) — that's a display-density concern for 8 vs. 24 bars,
    // a genuinely different question from how precisely this meter
    // should describe "right now".
    var nowHour = new Date().getHours();
    var nowRange = hourLabel12(nowHour) + '–' + hourLabel12((nowHour + 1) % 24);
    var meterPct = Math.round(Math.min(100, (liveCount / liveCountMax) * 100));
    // No live-count/hour-range text at all — direct request ("don't show
    // the no of live users and the hourly interval, just busy meter and
    // the meter"). That data still drives meterPct and the tooltip below
    // (hover-only, not part of the default visible UI), just isn't
    // spelled out as on-page text anymore. Title left-aligned to match
    // .hourly-activity-title above it (was centered — direct feedback:
    // "align the heading properly" — the two titles in this card need to
    // share one alignment, not each pick their own, same lesson already
    // learned once for the leaderboard's column headers). data-meter-pct
    // + a starting left:0% is what animateHourlyBusyMeter (called once
    // after this markup is actually in the DOM) reads to trigger a real
    // CSS transition into place, rather than the marker just appearing
    // already at its final position.
    return '<div class="hourly-busy-meter">' +
      '<div class="hourly-busy-meter-title">Busy meter</div>' +
      '<div class="hourly-busy-meter-track" title="' + escapeAttr(nowRange + ': ' + liveCount + ' students live right now') + '">' +
      '<div class="' + hourlyMeterMarkerClass(meterPct) + '" data-meter-pct="' + meterPct + '" style="left:0%"></div>' +
      '</div>' +
      '<div class="hourly-busy-meter-scale"><span>Chill</span><span>Intense</span></div>' +
      '</div>';
  }

  // Triggers the marker's slide-into-place — separated from the HTML
  // string above because a CSS `transition` (unlike a `@keyframes`
  // animation) only fires on a genuine property change to an
  // already-painted element, not just because the element appeared with
  // that value already set. Called once the hourly-activity section
  // actually scrolls into view (see observeHourlyActivityReveal — a
  // "first visit scroll animation", not the instant this markup lands
  // in the DOM, which could be well below the fold); applyLiveCountUpdate
  // (called from refreshLeaderboard/refreshLastWeekChampions on every
  // poll tick) reuses the exact same marker element rather than this
  // function, since it's never destroyed/recreated, so the transition
  // glides smoothly from wherever it currently sits to the new value
  // instead of resetting to 0 and replaying, which is what made the
  // previous version's poll-driven updates feel janky rather than
  // "flawless".
  function animateHourlyBusyMeter() {
    var marker = document.querySelector('.hourly-busy-meter-marker');
    if (!marker) return;
    var pct = marker.getAttribute('data-meter-pct');
    if (pct === null) return;
    // Double rAF: the first frame lets the browser actually paint the
    // starting left:0% before the second frame changes it — a single
    // rAF can still land in the same paint as the initial render on some
    // browsers, which would skip the transition entirely (the marker
    // would just appear already in its final spot).
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        var el = document.querySelector('.hourly-busy-meter-marker');
        if (el) el.style.left = pct + '%';
      });
    });
  }

  // This same Today card renders in two different places — the plain
  // checklist page, and again inside Focus Mode (.pomo-today-row's
  // sibling, between the timer/leaderboard row and the weekly board).
  // The "Activity by hour" chart + busy meter (pomoHourlyActivityHtml)
  // was dropped from the plain-checklist rendering on direct request
  // ("just the daily task without the extra shenanigan" — that request
  // was about a screenshot of the checklist page specifically), but a
  // follow-up report ("why did you take the busy meter and bar graph
  // away from inside the pomodoro page") made clear Focus Mode's own
  // copy was meant to stay — renderCalendar's Focus Mode call site below
  // passes showHourly=true, the plain-checklist call site doesn't.
  // Drawn flame for the streak chip (2026-10-08, replaced the emoji):
  // amber when the streak is live, grey at 0 (.is-zero).
  var STREAK_FLAME_ICON = '<svg class="today-streak-flame" viewBox="0 0 24 24" aria-hidden="true">' +
    '<path d="M12.5 2.5c.6 3.3 4.5 5.4 4.5 10.2a5 5 0 0 1-10 0c0-2.3 1.1-4 2.4-5.2.2 1.8 1.1 2.9 2.3 3.4.3-3.3-.8-5.6.8-8.4z"/></svg>';
  function renderTodayCard(day, missedBeforeCount, showHourly, isFirstDayPreview) {
    // The student's streak sits on the tag row (2026-10-08, picked over the
    // Focus tile / plan card): next to the tasks that keep it going, and
    // visible on every screen size. id streak-panel for the first-streak
    // confetti; refreshStreak updates .streak-num live.
    var streakHtml = (state.student && !isPreviewingOtherBatch())
      ? '<span class="today-streak' + ((state.streak || 0) ? '' : ' is-zero') + '" id="streak-panel">' + STREAK_FLAME_ICON +
        '<b class="streak-num">' + (state.streak || 0) + '</b><span class="today-streak-label">day streak</span></span>' : '';
    var left = '<div class="today-tag-row"><div class="today-tag">' + (isFirstDayPreview ? 'Day 1' : 'Today') + ' · ' + escapeHtml(batchLabel(effectiveScoutBatch())) + '</div>' + streakHtml + '</div>';
    left += '<div class="today-date">' + dayLabel(day ? day.date : realTodayIso()) + '</div>';
    if (isFirstDayPreview) {
      var daysAway = Math.round((Date.parse(day.date) - Date.parse(todayIso())) / 864e5);
      left += '<p class="today-preview-note">Starts ' + (daysAway === 1 ? 'tomorrow' : 'in ' + daysAway + ' days') + '. Here\'s what\'s first.</p>';
    } else if (!day) {
      left += state.latestScheduledMonth
        ? '<p class="today-empty">Nothing scheduled for today.</p>'
        : '<p class="today-empty"><strong>We are cooking...</strong> The schedule for <strong>' + escapeHtml(batchLabel(effectiveScoutBatch())) + '</strong> will show up here once it\'s ready.</p>';
    } else if (missedBeforeCount > 0) {
      left += '<div class="catchup-warn">⚠️ ' + missedBeforeCount + ' day' + (missedBeforeCount === 1 ? '' : 's') +
        ' incomplete before today. Today’s content builds on those, so consider catching up first.</div>';
    }
    if (day) day.tasks.forEach(function (t) {
      left += taskRowHtml(day.date, t);
    });
    if (!showHourly) {
      return '<div class="today-card fade-in">' + left + '</div>';
    }
    var html = '<div class="today-card-split">';
    html += '<div class="today-card-left">' + left + '</div>';
    html += '<div class="today-card-right">' + pomoHourlyActivityHtml() + '</div>';
    html += '</div>';
    return '<div class="today-card fade-in">' + html + '</div>';
  }

  // One row of a week's timetable (checklist redesign 2026-10-08, "looks too
  // vibe coded"): date column on the left, the day's tasks on the right, no
  // per-day card or collapse. The state shows as a class (complete days
  // dim, missed days get an amber mark, see the CSS) plus a plain "done of
  // total" count, instead of the old "Upcoming"/"Complete"/"Missed" pills
  // (which also wrongly said "Upcoming" on past days for visitors).
  function dayCountLabel(day) {
    var done = day.tasks.filter(function (t) { return t.completed; }).length;
    return done + '/' + day.tasks.length;
  }
  function weekRangeLabel(mondayIso) {
    var a = new Date(mondayIso + 'T00:00:00');
    var b = new Date(a); b.setDate(a.getDate() + 6);
    var mon = function (d) { return d.toLocaleDateString('en-US', { month: 'short' }); };
    return mon(a) + ' ' + a.getDate() + ' to ' + (mon(a) === mon(b) ? '' : mon(b) + ' ') + b.getDate();
  }
  function renderDay(day) {
    var status = dayStatus(day);
    var d = new Date(day.date + 'T00:00:00');
    var body = '';
    day.tasks.forEach(function (t) {
      body += taskRowHtml(day.date, t);
    });
    return '<div class="day fade-in day--' + status + '" data-date="' + day.date + '">' +
      '<div class="day-when">' +
      '<span class="day-wd">' + d.toLocaleDateString('en-US', { weekday: 'short' }) + '</span>' +
      '<span class="day-num">' + d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + '</span>' +
      '<span class="day-count">' + dayCountLabel(day) + '</span>' +
      '</div>' +
      '<div class="day-tasks">' + body + '</div>' +
      '</div>';
  }

  // A task can link to its lesson on the LMS (course-links.js, keyed by
  // batch -> subject -> exact task text). The link sits inside the row's
  // <label>, which browsers don't treat as a checkbox click, so following
  // it never ticks the task.
  var TASK_LINK_ICON = '<svg class="task-link-icon" width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  // LMS lessons, plus TAAI's YouTube lectures (batch D's ML one-shots, 2026-11-15).
  var TASK_LINK_OK = /^https:\/\/(learn\.taai\.live|www\.youtube\.com|youtu\.be)\//;
  function taskLinkFor(t) {
    // Links come from the database (schedule_task_links, via tracker-data)
    // so they change without a redeploy. The static /course-links.js map
    // is only a fallback while the server has none for this batch (e.g.
    // before the table existed).
    var server = state.taskLinks;
    var byBatch = server && Object.keys(server).length
      ? server
      : ((window.SCHEDULE_TASK_LINKS || {})[effectiveScoutBatch() || 'C'] || {});
    var bySubject = byBatch[t.subject] || {};
    var url = bySubject[t.task_text];
    return (typeof url === 'string' && TASK_LINK_OK.test(url)) ? url : null;
  }

  // Keeps the icon glued to the last word so it never wraps onto a line alone.
  function taskLinkTextHtml(text) {
    var cut = text.lastIndexOf(' ');
    var head = cut >= 0 ? text.slice(0, cut + 1) : '';
    var tail = cut >= 0 ? text.slice(cut + 1) : text;
    return escapeHtml(head) + '<span class="task-link-tail">' + escapeHtml(tail) + TASK_LINK_ICON + '</span>';
  }

  var lastTickedRow = null;
  var DISCORD_INVITE_URL = '/discord';
  var DISCORD_ICON_SVG = '<svg width="15" height="15" aria-hidden="true" viewBox="0 0 24 24" fill="currentColor"><path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057c.002.022.015.043.031.057a19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z"/></svg>';
  function isPreviewingOtherBatch() {
    return !!(state.student && effectiveScoutBatch() !== state.student.batch);
  }

  // One fixed colour per subject, so the same subject looks the same
  // everywhere in the checklist. Unknown names get a stable colour from a
  // hash of the name.
  var SUBJECT_COLORS = {
    'Linear Algebra': '#A78BFA', 'Probability': '#60A5FA', 'Statistics': '#34D399',
    'Calculus': '#F472B6', 'Machine Learning': '#FBBF24', 'Python': '#38BDF8',
    'Data Structures': '#FB923C', 'Algorithms': '#F87171', 'DBMS': '#2DD4BF',
    'AI': '#C084FC', 'AI (Logic)': '#C084FC', 'Quiz & Test Series': '#94A3B8',
  };
  var SUBJECT_FALLBACK_COLORS = ['#A78BFA', '#60A5FA', '#34D399', '#F472B6', '#FBBF24', '#38BDF8', '#FB923C', '#2DD4BF'];
  function subjectColor(name) {
    if (SUBJECT_COLORS[name]) return SUBJECT_COLORS[name];
    var h = 0; for (var i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
    return SUBJECT_FALLBACK_COLORS[h % SUBJECT_FALLBACK_COLORS.length];
  }

  function taskRowHtml(date, t) {
    var id = 'task-' + date + '-' + hashKey(t.subject + '|' + t.task_text);
    var link = taskLinkFor(t);
    // A signed-in student previewing another batch can look but not tick:
    // a tick would record progress on a batch they aren't in. (Guests can
    // still tick; that starts sign-up into the batch they're previewing.)
    var locked = isPreviewingOtherBatch();
    var textHtml = link
      ? '<a class="task-link" href="' + escapeAttr(link) + '" target="_blank" rel="noopener" title="' + (/youtu/.test(link) ? 'Watch this lecture on YouTube' : 'Open this lesson on the course') + '">' + taskLinkTextHtml(t.task_text) + '</a>'
      : escapeHtml(t.task_text);
    return '<label class="task-row' + (t.completed ? ' done' : '') + (locked ? ' locked' : '') + '" for="' + id + '"' + (locked ? ' title="Switch to this batch to tick tasks"' : '') + '>' +
      '<input type="checkbox" id="' + id + '" data-date="' + date + '" data-subject="' + escapeAttr(t.subject) + '" data-task="' + escapeAttr(t.task_text) + '"' + (t.completed ? ' checked' : '') + (locked ? ' disabled' : '') + '>' +
      '<span class="task-body"><span class="task-text">' + textHtml + '</span>' +
      '<span class="task-subject"><i class="task-dot" style="background:' + subjectColor(t.subject) + '"></i>' + escapeHtml(t.subject) + '</span></span>' +
      '</label>';
  }

  // Focus Mode integrates with the History API so the browser Back button
  // exits it instead of navigating away from the tracker page entirely — entering
  // pushes a history entry, and leaving (Back button or the Exit focus
  // button, which triggers the same pop) is what flips state.focus back off.
  function enterFocus() {
    state.focus = true;
    saveFocusActive(true);
    history.pushState({ focus: true }, '');
    // Focus Mode is about today, so it always shows the current month's
    // data. Real bug, 2026-10-01: the tracker remembers the last-browsed
    // month (MONTH_STORAGE_KEY), so on the first day of a new month a
    // student still on September got "Nothing scheduled for today" in
    // Focus Mode even though today had tasks. The browsed month comes back
    // on exit (see the popstate handler).
    if (state.month !== currentMonthStr()) {
      state.focusReturnMonth = state.month;
      loadMonth(currentMonthStr());
    } else {
      renderCalendar();
    }
    refreshLeaderboard();
    startLeaderboardTimerTick();
    startLeaderboardPoll();
    stopLastWeekPoll(); // champions card isn't rendered in Focus Mode — nothing to poll for
    setTimeout(checkClubWinner, 700); // the winner popup shows once more in the Pomodoro view
  }

  // Shared by the "Focus mode" toggle button and the top-5 champions card
  // (clicking it also jumps to Focus Mode — see bindCalendarEvents). A
  // guest can freely enter and look around Focus Mode now — the timer,
  // settings, both leaderboards — no sign-up gate here at all; only
  // clicking Start itself asks for one (see pomoToggleRun/pendingPomoStart),
  // the same "let them look, ask only when they act" pattern already used
  // for ticking a task off as a guest (see onTaskToggle).
  function goToFocusMode() {
    if (state.focus) {
      exitFocus();
    } else {
      enterFocus();
    }
  }

  // ── Weekly focus leaderboard — public display names, ranked by focus
  // minutes logged since Monday (resets weekly server-side, see
  // pomodoro-leaderboard.js). Only rendered/fetched in Focus Mode.
  var LEADERBOARD_MEDALS = ['🥇', '🥈', '🥉'];

  // ▲/▼ in its own dedicated column (.rank-move-col, always rendered —
  // see the CSS comment on it) when the rank differs from
  // previous_week_rank (pomodoro-leaderboard.js / tracker-data.js) — a
  // fixed historical reference point (rank at the end of last week)
  // computed server-side, not a client-side "since my last poll"
  // comparison. That earlier version meant two viewers checking at
  // different moments could see different (or no) arrows for the same
  // student, and a viewer's own very first load never had anything to
  // compare against — this is the same for every viewer, always,
  // regardless of when they look. Blank (not omitted) when
  // previous_week_rank is null (no data last week — a new student, or
  // one who didn't use Pomodoro then) or unchanged from this week's
  // rank, same "don't show noise" reasoning as the streak balls'
  // empty-state span.
  // SVG triangle, not the bare Unicode ▲/▼ glyph — a plain text glyph
  // looked flat next to the rest of the board's polish (the streak
  // balls' radial-highlight glow, the Focus/Break pill backgrounds), and
  // an SVG at a fixed viewBox size is also immune to the same kind of
  // cross-font rendering variance that caused the medal-emoji alignment
  // trouble earlier — nothing here depends on how any given system font
  // draws a triangle character.
  var RANK_MOVE_UP_PATH = 'M12 4L21 19H3L12 4Z';
  var RANK_MOVE_DOWN_PATH = 'M12 20L3 5H21L12 20Z';
  // A drop of more than this many positions gets the red "big drop"
  // treatment instead of the ordinary amber — amber alone didn't
  // distinguish "slipped one spot" from "fell off a cliff", and the
  // latter is worth calling out more sharply. Rises don't get an
  // equivalent "big rise" color — climbing is never something to flag
  // as alarming, so green covers every upward move the same way.
  var BIG_DROP_THRESHOLD = 5;
  function rankMovementHtml(currentRank, prevRank) {
    var arrow = '';
    if (prevRank !== undefined && prevRank !== null && prevRank !== currentRank) {
      var up = currentRank < prevRank;
      var path = up ? RANK_MOVE_UP_PATH : RANK_MOVE_DOWN_PATH;
      var cls = up ? 'rank-up' : ((currentRank - prevRank) > BIG_DROP_THRESHOLD ? 'rank-down-big' : 'rank-down');
      arrow = '<span class="rank-move ' + cls + '" title="' +
        (up ? 'Up from #' : 'Down from #') + prevRank + '">' +
        '<svg width="10" height="10" viewBox="0 0 24 24"><path d="' + path + '" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>' +
        '</span>';
    }
    return '<span class="rank-move-col">' + arrow + '</span>';
  }

  // "Live now" dot before a name — is_live comes from pomodoro-
  // leaderboard.js (running=true and that phase's countdown hasn't
  // finished yet, see the comment there). Wrapped in a plain
  // (non-shadowed, non-radius) span that's what actually gets animated,
  // per CLAUDE.md's Chromium DOM-node-leak gotcha: animating transform
  // directly on an element that also carries both box-shadow and
  // border-radius (.live-dot itself, for its glow) leaks detached nodes.
  // .live-dot-slot is always rendered, live or not — omitting it
  // entirely for non-live rows meant every name's text started at a
  // different x depending on whether the row before it had a dot,
  // exactly the same row-to-row misalignment already fixed once for the
  // streak balls (see streakBallsHtml above). A fixed-width slot keeps
  // every name starting at the same offset regardless.
  function liveDotHtml(isLive) {
    var dot = isLive ? '<span class="live-dot-wrap" title="In a focus session right now"><span class="live-dot"></span></span>' : '';
    return '<span class="live-dot-slot">' + dot + '</span>';
  }

  // Streak shown as a row of small balls between the name and minutes
  // columns, rather than the number alone — capped at STREAK_BALLS_CAP so
  // a long streak doesn't blow out the row's width; anything beyond that
  // collapses into a badge after the last ball. Nothing renders for a
  // zero streak (an empty column reads more cleanly than a row of hollow
  // balls for every non-streaking student).
  var STREAK_BALLS_CAP = 5;
  // Tiers scaled to the program's own real length (PROGRAM_LENGTH_DAYS =
  // 180, started Aug 1) rather than arbitrary habit-app numbers — every
  // ball/badge for a given streak was reading identically whether someone
  // was 3 days in or 47 (the real current max, since nobody can be
  // further into a streak than the program itself has run), which is
  // exactly why a top performer's streak didn't feel rewarding: nothing
  // visually distinguished "just started" from "maximum possible right
  // now." Bronze(7)/Silver(30) are reachable early; Gold sits at the
  // program's own halfway point (90, `PROGRAM_LENGTH_DAYS / 2`) — a real
  // milestone, not a round number picked in isolation. **Gold and
  // Silver were briefly swapped the same day** (making the 30d tier
  // gold, since that's where real top performers actually were) **then
  // reverted right after, at direct follow-up request** ("gold should
  // be at a higher day count than silver") — gold sitting at a *lower*
  // threshold than silver breaks the universally-understood Bronze <
  // Silver < Gold ordering, which matters more than which specific tier
  // happens to be reachable today. The original complaint that prompted
  // the swap (silver looking "bleak") was really about the *color
  // quality*, already fixed separately (see the richer silver gradient
  // a few entries up) — reverting the ordering doesn't undo that fix.
  // Diamond at 180 is deliberately exactly the full program length —
  // finishing it without ever breaking streak, the actual hardest
  // achievement this product can recognize, not an arbitrary "high"
  // number.
  var STREAK_TIERS = [
    { min: 180, name: 'diamond' },
    { min: PROGRAM_LENGTH_DAYS / 2, name: 'gold' }, // 90
    { min: 30, name: 'silver' },
    { min: 7, name: 'bronze' },
    { min: 0, name: 'base' },
  ];
  function streakTierFor(streak) {
    for (var i = 0; i < STREAK_TIERS.length; i++) {
      if (streak >= STREAK_TIERS[i].min) return STREAK_TIERS[i].name;
    }
    return 'base';
  }
  var STREAK_TIER_LABELS = { base: 'Starting out', bronze: 'Bronze', gold: 'Gold', silver: 'Silver', diamond: 'Diamond' };
  // Built straight from STREAK_TIERS itself — no separately-maintained
  // list of day ranges to drift out of sync with the actual thresholds
  // if those ever change again (see the tier-swap entry in CLAUDE.md for
  // exactly that happening once already). "?" toggle lives right next
  // to the Streak column header, where the actual confusion was
  // reported ("where is the silver"), rather than a permanently-visible
  // block that would compete with the leaderboard for space on every
  // row — a collapsed popover costs nothing until someone actually
  // wants it.
  function streakLegendHtml() {
    var ascending = STREAK_TIERS.slice().reverse();
    var rows = '';
    for (var i = 0; i < ascending.length; i++) {
      var tier = ascending[i];
      var next = ascending[i + 1];
      var range = next ? (tier.min + '–' + (next.min - 1) + ' days') : (tier.min + '+ days');
      rows += '<div class="streak-legend-row"><span class="streak-ball streak-ball--' + tier.name + '"></span>' +
        '<span class="streak-legend-name">' + STREAK_TIER_LABELS[tier.name] + '</span>' +
        '<span class="streak-legend-range">' + range + '</span></div>';
    }
    return '<div class="streak-legend-popover" id="streak-legend-popover" hidden>' +
      '<div class="streak-legend-title">Streak tiers</div>' + rows + '</div>';
  }
  function streakBallsHtml(streak) {
    if (!streak) return '<span class="leaderboard-streak"></span>';
    var tier = streakTierFor(streak);
    var filled = Math.min(streak, STREAK_BALLS_CAP);
    var balls = '';
    for (var i = 0; i < filled; i++) balls += '<span class="streak-ball streak-ball--' + tier + '"></span>';
    // Plain tier-colored number, no icon — an earlier version paired
    // this with a small flame glyph (the Duolingo/Snapchat pattern) but
    // that read as an unwanted emoji-like decoration rather than a
    // status symbol, per direct feedback ("what is the emoji beside the
    // numbers, i don't like them"). The tier coloring alone still does
    // the actual job (distinguishing this from the old flat gray "+N").
    var overflow = streak > STREAK_BALLS_CAP
      ? '<span class="streak-flame-badge streak-flame-badge--' + tier + '">' + (streak - STREAK_BALLS_CAP) + '</span>'
      : '';
    return '<span class="leaderboard-streak" title="' + streak + ' day streak">' + balls + overflow + '</span>';
  }

  // All-time cumulative-effort milestone badges, shown beside a name on
  // the weekly top-20 board — a different axis from the streak tiers
  // above (consecutive days) and the 🥇🥈🥉 rank medals (this week's
  // placement): total hours ever logged, regardless of streak or rank.
  // Deliberately non-medal emojis (no 🥇🏅🏆-style icons — those already
  // mean "ranking" elsewhere on this same row) escalating from "getting
  // serious" to "elite," on an ascending-difficulty spread in the same
  // spirit as STREAK_TIERS. Real production data at ship time tops out
  // around ~400-450h (the two highest all-time totals), so 100h/250h are
  // genuinely reachable soon, 500h/1000h are real stretch goals over the
  // life of the program, not a cap nobody could ever hit.
  // Stored ascending (unlike STREAK_TIERS' descending order) since
  // effortBadgesHtml renders every earned tier left-to-right, smallest
  // milestone first — a collection, not just the single highest one.
  // Emoji glyphs are gone (see .leaderboard-effort-badge's own CSS
  // comment for the original "illegible blur" problem) but a bare
  // colorless dot went too far the other way — direct follow-up: "can't
  // we have some minimal yet illustrative badges?" Each tier now pairs
  // its own flat background color with a small, clean, single-color
  // inline SVG silhouette (not a font emoji — a hand-authored vector
  // shape stays crisp at any size, unlike a raster/font glyph, which is
  // exactly what broke at 13px in the first place) — same shared-
  // constant-icon pattern this file already uses for the Pomodoro
  // button icons (POMO_ICON_PLAY etc.). Each path is kept deliberately
  // simple (a handful of points, no fine detail) since that's what
  // actually stays legible at badge size, not despite it.
  var EFFORT_ICON_STAR = '<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="12,3 14.06,9.17 20.56,9.22 15.33,13.08 17.29,19.28 12,15.5 6.71,19.28 8.67,13.08 3.44,9.22 9.94,9.17"/></svg>';
  var EFFORT_ICON_FLAME = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12,2 C8,7 6,10 7,14 a5,5 0 0010,0 c1,-4 -1,-7 -5,-12z"/></svg>';
  var EFFORT_ICON_LIGHTNING = '<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="13,2 3,14 12,14 11,22 21,10 12,10"/></svg>';
  var EFFORT_ICON_CROWN = '<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="5,17 3,7 9,11 12,5 15,11 21,7 19,17"/></svg>';
  // `name` is kept for the title/legend text, `key` still drives the CSS
  // class; `icon` is the one of the above shown inside the badge.
  var EFFORT_TIERS = [
    { minHours: 100, name: 'Star', key: 'star', icon: EFFORT_ICON_STAR },
    { minHours: 250, name: 'Flame', key: 'flame', icon: EFFORT_ICON_FLAME },
    { minHours: 500, name: 'Lightning', key: 'lightning', icon: EFFORT_ICON_LIGHTNING },
    { minHours: 1000, name: 'Crown', key: 'crown', icon: EFFORT_ICON_CROWN },
  ];
  // Every earned tier shows, not just the highest — a real report ("all
  // the badges should show") that a student who's already passed 250h
  // shouldn't lose their earlier ⭐ just because they've since earned 🔥
  // too; each is its own small tier-colored chip (was a bare inline
  // emoji with no background at all) rather than one plain glyph. Went
  // through single-badge and row-below-name variants in between (see
  // git history) before landing back here — the Name column was
  // widened and Streak's own column capped down to its real content
  // width (see #leaderboard-card .leaderboard-row's grid-template-
  // columns) specifically to give a multi-badge name real room beside
  // it without crowding, rather than shrinking the badges again.
  function effortBadgesHtml(allTimeMinutes) {
    var hours = (allTimeMinutes || 0) / 60;
    var html = '';
    for (var i = 0; i < EFFORT_TIERS.length; i++) {
      var t = EFFORT_TIERS[i];
      if (hours < t.minHours) break; // tiers are ascending, so nothing further can match either
      html += '<span class="leaderboard-effort-badge leaderboard-effort-badge--' + t.key + '" title="' + t.name + ' milestone: ' + t.minHours + '+ all-time focus hours">' + t.icon + '</span>';
    }
    return html;
  }

  // (Today's Leaders used to show a single highest badge via
  // highestEffortBadgeHtml; removed 2026-10-01 at direct request, so that
  // board shows no badges at all. The weekly board keeps effortBadgesHtml.)


  // Per-badge title attributes are real but not discoverable — the
  // exact same lesson already learned once this session for the
  // all-time-minutes hover ("still nothing on hover," fixed by
  // replacing a bare title with a real popover) — so nobody hovering a
  // badge for the first time has any reason to know what it means or
  // that hovering would even tell them ("nobody would know what
  // achievement badge means what," direct feedback). Same collapsed-
  // by-default "?" toggle pattern as streakLegendHtml just above,
  // built straight from EFFORT_TIERS so a future threshold/color change
  // can't silently drift out of sync with this list.
  function effortLegendHtml() {
    var rows = '';
    for (var i = 0; i < EFFORT_TIERS.length; i++) {
      var t = EFFORT_TIERS[i];
      rows += '<div class="streak-legend-row"><span class="leaderboard-effort-badge leaderboard-effort-badge--' + t.key + '">' + t.icon + '</span>' +
        '<span class="streak-legend-name">' + t.name + '</span>' +
        '<span class="streak-legend-range">' + t.minHours + '+ hrs</span></div>';
    }
    return '<div class="streak-legend-popover" id="effort-legend-popover" hidden>' +
      '<div class="streak-legend-title">All-time effort badges</div>' + rows + '</div>';
  }

  // Status badge ("Focus"/"Break") for a live student's current phase —
  // pomo_status comes straight from pomo_active_session's mode column
  // ('work'|'break', see schema.sql), null for anyone not live. Blank
  // span (not omitted) when null: this is already its own dedicated
  // grid column, so unlike the inline live-dot-in-name case there's no
  // row-to-row alignment risk from leaving it empty.
  // "Xm ago" / "Xh ago" / "Xd ago" — coarse on purpose (rounded to the
  // nearest unit, no seconds granularity), since this only needs to
  // refresh whenever the leaderboard itself does (the smart-poll, see
  // LEADERBOARD_POLL_MS, or a load/action refresh), not tick live like the countdown does.
  function formatLastSeen(epochMs) {
    var diffMin = Math.max(0, Math.round((Date.now() - epochMs) / 60000));
    if (diffMin < 1) return 'just now';
    if (diffMin < 60) return diffMin + 'm ago';
    var diffHr = Math.round(diffMin / 60);
    if (diffHr < 24) return diffHr + 'h ago';
    return Math.round(diffHr / 24) + 'd ago';
  }

  // mode set -> the Focus/Break pill. Otherwise, if there's a
  // pomo_last_seen_at (they've used Pomodoro before, just not right
  // now), show when instead of leaving the column blank — "not live"
  // isn't the same as "never seen", and the latter is more useful at a
  // glance. Genuinely null (never touched Pomodoro at all) stays blank.
  function pomoStatusHtml(mode, lastSeenAt) {
    if (mode) {
      var isWork = mode === 'work';
      return '<span class="leaderboard-status ' + (isWork ? 'pomo-work' : 'pomo-break') + '">' + (isWork ? 'Focus' : 'Break') + '</span>';
    }
    if (lastSeenAt) {
      return '<span class="leaderboard-status pomo-idle" title="Last seen ' + escapeAttr(new Date(lastSeenAt).toLocaleString()) + '">' + formatLastSeen(lastSeenAt) + '</span>';
    }
    return '<span class="leaderboard-status"></span>';
  }

  // "Last seen 1h ago" for the VIEWER'S OWN row is telling them something
  // they already know (they were just there) — real feedback that this is
  // "a useless metric right now" for that specific case. Swapped for a
  // daily pace figure instead, but only there: every other student's own
  // last-seen time stays genuinely useful info about THEM to a viewer
  // checking the board, so this never replaces pomoStatusHtml's idle
  // branch for anyone but the viewer's own row (see the two call sites in
  // renderLeaderboardRows, both gated on r.is_me / this always being the
  // viewer's own gap row). Weekly board only, same reasoning
  // weeklyDaysElapsed's own comment gives — a daily/last-week total
  // doesn't need a "per day" conversion at all.
  //
  // Originally shown ONLY while idle — "Focus"/"Break" during an active
  // phase was judged more useful than a static average, even on your own
  // row. Reversed on direct follow-up ("while using the user knows
  // whether it is focus or break, so why not show the average still?") —
  // a live Focus/Break status for the VIEWER'S OWN row is exactly as
  // redundant as the last-seen time was: they're looking at their own
  // real, live Pomodoro clock on the same page, so this leaderboard row
  // telling them the same fact twice was never adding information. Now
  // shown unconditionally on your own row, live or not — the timer bar
  // is skipped alongside it for the same row (see its call sites), since
  // a live countdown next to a static weekly average would read as two
  // contradicting signals rather than one coherent one.
  function weeklyPaceStatusHtml(totalMinutes) {
    if (!Number.isFinite(totalMinutes)) return '<span class="leaderboard-status"></span>';
    var hoursPerDay = (totalMinutes / 60 / weeklyDaysElapsed()).toFixed(1);
    return '<span class="leaderboard-status pomo-pace" title="Your average pace this week">' + hoursPerDay + 'h/day</span>';
  }

  // Live mm:ss countdown for a live student's current phase — computed
  // fresh from data-phase-end on every tick (tickLeaderboardTimers)
  // rather than a value baked in at render time, since that would
  // already be stale a second later. Blank span (not omitted) when not
  // live, same reasoning as pomoStatusHtml — its own dedicated grid
  // column, so no row-to-row alignment risk from leaving it empty.
  // Renders a small depleting progress bar instead of MM:SS digits — same
  // per-second update cost either way (see tickLeaderboardTimers' own
  // comment), just a CSS width write instead of a textContent write, both
  // negligible for the ~20 rows this ever touches. totalSeconds (the
  // student's own customizable phase length, 1-120min for work — needed
  // because phase_end_at alone can't tell you the *fraction* elapsed, only
  // a countdown) comes from pomo_active_session.total_seconds via
  // fetchLiveStatusByEmail (see pomo_phase_total_seconds there) — falls
  // back to remaining if it's ever missing, so the bar still renders
  // (just starts full) rather than breaking. mode colors the fill to
  // match the ring's own work/break gradient language elsewhere on this
  // page, reusing pomo_status the row already carries.
  // A work bar at 8% and one at 92% used to look identical hue-wise (the
  // fill only ever colored by work/break mode) — no way to tell "about
  // to finish" from "just started" without hovering for the tooltip.
  // Below this threshold, a WORK bar's fill switches to a warm
  // amber->red gradient and gets a slow pulse — opacity-only, no
  // transform/scale, deliberately, per the earlier lesson on this exact
  // page (see the Pomodoro Start/Reset/Skip jitter saga above): animating
  // a small element's size/position is what caused a real pixel-snapping
  // bug there, and this bar is similarly tiny (46x6px) — opacity has no
  // geometry to snap between. **Deliberately excludes break** — a
  // "hurry up" cue makes sense for a focus session about to end, not for
  // a break, which doesn't need urgency pressure at all (direct request:
  // "we don't need urgency for break").
  var LEADERBOARD_TIMER_URGENT_PCT = 10;
  function pomoTimerHtml(phaseEndAt, totalSeconds, mode) {
    if (!phaseEndAt) return '<span class="leaderboard-timer"></span>';
    var remaining = Math.max(0, Math.round((phaseEndAt - Date.now()) / 1000));
    var total = totalSeconds > 0 ? totalSeconds : remaining;
    var pct = total > 0 ? Math.max(0, Math.min(100, (remaining / total) * 100)) : 0;
    var urgent = mode !== 'break' && pct <= LEADERBOARD_TIMER_URGENT_PCT;
    return '<span class="leaderboard-timer' + (mode === 'break' ? ' leaderboard-timer--break' : '') + (urgent ? ' leaderboard-timer--urgent' : '') + '" data-phase-end="' + phaseEndAt + '" data-total="' + total + '" title="' + formatPomoTime(remaining) + ' left">' +
      '<span class="leaderboard-timer-fill" style="width:' + pct.toFixed(1) + '%"></span></span>';
  }

  // Ticks every .leaderboard-timer[data-phase-end] currently in the DOM
  // once a second — re-queried fresh each tick (not a cached element
  // list) so it transparently picks up whatever refreshLeaderboard just
  // rendered, no need to restart the interval on every refresh. Started
  // on entering Focus Mode, stopped on leaving it (see enterFocus/
  // setupFocusHistory) so it doesn't keep ticking against a torn-down
  // leaderboard after Exit Focus.
  var leaderboardTimerTickId = null;
  function tickLeaderboardTimers() {
    var now = Date.now();
    document.querySelectorAll('.leaderboard-timer[data-phase-end]').forEach(function (el) {
      var total = Number(el.dataset.total);
      var remaining = Math.max(0, Math.round((Number(el.dataset.phaseEnd) - now) / 1000));
      var pct = total > 0 ? Math.max(0, Math.min(100, (remaining / total) * 100)) : 0;
      var fill = el.querySelector('.leaderboard-timer-fill');
      if (fill) fill.style.width = pct.toFixed(1) + '%';
      el.title = formatPomoTime(remaining) + ' left';
      // A bar rendered at, say, 40% (not urgent yet) needs to actually
      // gain this class once it ticks down past the threshold while
      // already on screen — pomoTimerHtml() only sets it correctly at
      // the moment of render, which for a row that's been live the whole
      // time this poll cycle is running could be minutes ago. Break rows
      // never get marked urgent (see pomoTimerHtml's own comment) —
      // .leaderboard-timer--break is only ever touched by a full row
      // re-render (refreshLeaderboard), not this per-second tick, so
      // it's a reliable enough signal of current mode for this check.
      var isBreak = el.classList.contains('leaderboard-timer--break');
      el.classList.toggle('leaderboard-timer--urgent', !isBreak && pct <= LEADERBOARD_TIMER_URGENT_PCT);
    });
  }
  function startLeaderboardTimerTick() {
    if (leaderboardTimerTickId) return;
    leaderboardTimerTickId = setInterval(tickLeaderboardTimers, 1000);
  }
  function stopLeaderboardTimerTick() {
    if (!leaderboardTimerTickId) return;
    clearInterval(leaderboardTimerTickId);
    leaderboardTimerTickId = null;
  }

  // Smart refresh for is_live/pomo_status/pomo_phase_end_at while Focus
  // Mode is open — these can go stale between the load/action-triggered
  // refreshes elsewhere (someone else starts, pauses, or finishes a
  // session with nobody here doing anything to trigger a re-fetch).
  // Deliberately reuses the existing /pomodoro-leaderboard endpoint
  // rather than adding a new one — its response is already small
  // (~3KB, confirmed), and a dedicated live-only endpoint would need to
  // either send back student emails (this endpoint intentionally never
  // does, see its own comment) or rely on rank-order position matching
  // the full fetch, which can drift the instant anyone's minutes change
  // mid-poll. Not worth the complexity for a payload that's already tiny.
  //
  // The actual bandwidth-saving lever is visibility, not payload size:
  // polling is paused entirely (the interval is cleared, not just
  // skipped) whenever the tab isn't in the foreground — nobody's
  // watching a backgrounded leaderboard, so there's nothing to gain by
  // keeping it fresh. One immediate refresh fires the moment the tab
  // becomes visible again (rather than waiting up to the full interval)
  // so a long-backgrounded tab catches up right away instead of showing
  // stale live-status for up to a full interval after being refocused.
  // Widened from 30s to 60s 2026-09-06 (see CLAUDE.md's cost-reduction
  // plan) — halves both this endpoint's Netlify compute and its Supabase
  // egress, the single biggest driver of both per the measured breakdown
  // there. Per-second countdown timers in the Pomodoro ring are
  // unaffected, since those already tick client-side from data already
  // fetched, independent of this poll.
  var LEADERBOARD_POLL_MS = 120000; // 2 min (was 60s; 2026-12-16, fewer function runs)
  var leaderboardPollId = null;
  function startLeaderboardPoll() {
    stopLeaderboardPoll();
    if (document.hidden) return; // visibilitychange below starts it once actually visible
    leaderboardPollId = setInterval(refreshLeaderboard, LEADERBOARD_POLL_MS);
  }
  function stopLeaderboardPoll() {
    if (!leaderboardPollId) return;
    clearInterval(leaderboardPollId);
    leaderboardPollId = null;
  }

  // Separate poll for the last-week champions card, which only ever shows
  // on the main checklist (outside Focus Mode) — LEADERBOARD_POLL_MS above
  // only runs while state.focus is true, so without this the card's live
  // dots were a one-time snapshot from whenever the page loaded, never
  // refreshing while someone actually sits on the checklist. Same 60s
  // interval and hidden-tab gating as the Focus Mode poll, but active
  // exactly when that one isn't (see the visibilitychange listener below).
  var LAST_WEEK_POLL_MS = 120000; // 2 min, same as above
  var lastWeekPollId = null;
  function startLastWeekPoll() {
    stopLastWeekPoll();
    if (document.hidden || state.focus) return;
    lastWeekPollId = setInterval(refreshLastWeekChampions, LAST_WEEK_POLL_MS);
  }
  function stopLastWeekPoll() {
    if (!lastWeekPollId) return;
    clearInterval(lastWeekPollId);
    lastWeekPollId = null;
  }

  // The Today card (and therefore the busy meter) renders in BOTH
  // contexts — inside Focus Mode and on the main checklist (see
  // renderCalendar) — unlike LEADERBOARD_POLL_MS/LAST_WEEK_POLL_MS above,
  // each of which only runs in one context or the other. This used to run
  // its own separate 60s poll (a genuinely new always-on background
  // request for every viewer, regardless of context) — folded instead
  // into whichever of those two polls is already running (see
  // pomodoro-leaderboard.js/last-week-leaders.js, which now both carry
  // liveCount alongside their own data), since together they already
  // cover every context the Today card appears in. This patches the
  // SAME marker element in place — what makes the update glide smoothly
  // via CSS transition from wherever it currently sits, instead of
  // regenerating the HTML (which would create a brand-new element with
  // the new position already set, no transition to animate from).
  function applyLiveCountUpdate(liveCountData) {
    // Piggybacks the hour-boundary check onto this same call regardless
    // of whether there's actual liveCountData this time — see
    // refreshHourlyNowIndicator's own comment for why this function
    // specifically (not a new interval) is what keeps it fresh.
    refreshHourlyNowIndicator();
    if (!liveCountData) return;
    state.liveCount = liveCountData.count || 0;
    state.liveCountMax = liveCountData.maxCount || 0;
    refreshZenBoard(); // the phone corner board shows the live count
    var liveCountMax = Math.max(state.liveCountMax, state.liveCount, 1);
    var pct = Math.round(Math.min(100, (state.liveCount / liveCountMax) * 100));
    var el = document.querySelector('.hourly-busy-meter-marker');
    if (el) {
      el.setAttribute('data-meter-pct', pct);
      el.style.left = pct + '%';
      // Same threshold as the initial render (hourlyMeterMarkerClass) —
      // a live update can genuinely cross into/out of "fire" territory
      // as students start/finish sessions, not just at page load.
      el.classList.toggle('hourly-busy-meter-marker--fire', pct >= BUSY_METER_FIRE_THRESHOLD);
    }
  }

  // Standalone endpoint (last-week-leaders.js), not the big tracker-data.js
  // batch — same "small independently-pollable endpoint" pattern already
  // used for streak.js/subject-progress.js/pomo-settings.js, since this is
  // the only piece of page-load data that needs refetching on its own
  // schedule outside the initial load. If #champions-rows isn't in the DOM
  // (the card started with no data at page load — renderLastWeekChampions
  // renders nothing at all in that case), this silently no-ops, same as
  // refreshLeaderboard's #today-leaderboard-rows guard below.
  function refreshLastWeekChampions() {
    var rows = document.getElementById('champions-rows');
    // Not gated on `rows` alone anymore — the busy meter (see
    // applyLiveCountUpdate) also rides on this same poll now, and it can
    // exist even when the champions card has nothing to show yet (no
    // last-week data at all, a real if now-rare early-adoption case).
    if (!rows && !document.querySelector('.hourly-busy-meter-marker')) return;
    var q = state.student ? '?email=' + encodeURIComponent(state.student.email) : '';
    api('/last-week-leaders' + q)
      .then(function (r) {
        noteServerVersion(r.version);
        applyLiveCountUpdate(r.liveCount);
        state.lastWeekLeaders = r.leaders || [];
        state.lastWeekViewerRank = r.viewerRank || null;
        var rowsEl = document.getElementById('champions-rows');
        if (rowsEl) rowsEl.innerHTML = renderLastWeekChampionRows();
        // Same key + narrower condition as the initial-render arming call
        // (renderCalendar) — only an actual top-5 finish, not just any
        // placement at all (see that call's own comment).
        armConfetti('champions-card', 'top5-' + mondayOf(todayIso()),
          state.lastWeekLeaders.some(function (l) { return l.is_me; }));
      })
      .catch(function () { /* non-critical — champions card just stays stale */ });
  }

  // ---- Leaderboard "About" bubble (WhatsApp-style status) ----------------
  // A student's short About (max ABOUT_MAX_LENGTH chars, set via
  // set-about.js, Claude-reviewed before it's ever saved, one change per
  // month) shows as a small chat icon beside their name on the weekly
  // top-20 board; hovering (or tapping) it pops a chat-bubble with the
  // text. Singleton bubble on <body>, delegated listeners bound once from
  // init() — same reasoning as setupAllTimeTooltip: rows are regenerated
  // on every poll, and .leaderboard-name's own overflow:hidden would clip
  // anything positioned inside it.
  // A thought bubble (cloud + two trailing dots), not a chat bubble: used
  // after the badge on Today's Leaders rows (direct request: bigger, more
  // transparent, not colourful, reads as a thought).
  var THOUGHT_ICON_SVG = '<svg viewBox="0 0 22 20" width="18" height="16" aria-hidden="true"><path fill="currentColor" d="M7.2 12.6c-2.6 0-4.7-1.7-4.7-3.9 0-1.8 1.4-3.3 3.3-3.8C6.4 2.7 8.5 1 11 1c2.2 0 4.1 1.3 4.8 3.2 2.3.2 4.2 2 4.2 4.3 0 2.3-2 4.1-4.5 4.1H7.2z"/><circle fill="currentColor" cx="5.6" cy="15.4" r="1.6"/><circle fill="currentColor" cx="2.9" cy="18.1" r="1"/></svg>';
  var THOUGHT_ICON_OUTLINE_SVG = '<svg viewBox="0 0 22 20" width="18" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.5" d="M7.2 12.6c-2.6 0-4.7-1.7-4.7-3.9 0-1.8 1.4-3.3 3.3-3.8C6.4 2.7 8.5 1 11 1c2.2 0 4.1 1.3 4.8 3.2 2.3.2 4.2 2 4.2 4.3 0 2.3-2 4.1-4.5 4.1H7.2z"/><circle fill="none" stroke="currentColor" stroke-width="1.3" cx="5.6" cy="15.4" r="1.4"/><circle fill="currentColor" cx="2.9" cy="18.1" r="1"/></svg>';
  var ABOUT_MAX_LENGTH = 80; // mirrors set-about.js's own cap
  var ABOUT_ICON_SVG = '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path fill="currentColor" d="M8 1.5c-3.6 0-6.5 2.5-6.5 5.6 0 1.7.9 3.2 2.3 4.2L3.3 14l3-1.6c.5.1 1.1.2 1.7.2 3.6 0 6.5-2.5 6.5-5.6S11.6 1.5 8 1.5z"/></svg>';

  // The About column's cell: the text itself, permanently visible as a
  // small chat-bubble chip (truncated with an ellipsis if it doesn't fit;
  // hovering a truncated one shows the full text in the floating bubble).
  // The viewer's own row with no About yet gets a muted "+ Add About"
  // chip instead, which opens the editor — so the column's space is
  // never just dead on their own row.
  function aboutCellHtml(text, isMe) {
    if (text) {
      return '<span class="leaderboard-about"><span class="leaderboard-about-chip" tabindex="0" data-about="' + escapeAttr(text) + '">' + escapeHtml(text) + '</span></span>';
    }
    if (isMe && state.student && !state.needsRename) {
      return '<span class="leaderboard-about"><button type="button" class="leaderboard-about-add" data-about-hint="' + escapeAttr(aboutChangeHint()) + '">+ Add About</button></span>';
    }
    return '<span class="leaderboard-about"></span>';
  }

  // Compact form for Today's Leaders (a narrow card with no room for an
  // About column): a small chat icon after the name; hovering or tapping
  // it shows the text in the same bubble the weekly board uses.
  // Read / unread: an About this viewer hasn't opened yet shows as an
  // OUTLINE cloud; once opened (hover or tap) it becomes FILLED. If that
  // student later posts a different About, it's unread (outline) again.
  // Tracked per browser in localStorage as { displayName: hashOfText }:
  // rows carry no email, and keying by name means a rename simply shows
  // as unread once, which is harmless. The viewer's own About is always
  // filled.
  var ABOUT_SEEN_KEY = 'taai_about_seen_v1';
  function aboutSeenMap() {
    try { return JSON.parse(localStorage.getItem(ABOUT_SEEN_KEY) || '{}') || {}; } catch (e) { return {}; }
  }
  function aboutTextHash(text) {
    var h = 5381;
    for (var i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  }
  function aboutIsRead(name, text) {
    return !!name && aboutSeenMap()[name] === aboutTextHash(text);
  }
  function markAboutRead(el) {
    var name = el.getAttribute('data-about-name');
    var text = el.getAttribute('data-about');
    if (!name || !text || el.classList.contains('is-read')) return;
    var map = aboutSeenMap();
    map[name] = aboutTextHash(text);
    try { localStorage.setItem(ABOUT_SEEN_KEY, JSON.stringify(map)); } catch (e) { /* private mode: just won't persist */ }
    el.classList.add('is-read');
    el.innerHTML = THOUGHT_ICON_SVG;
  }

  function aboutIconHtml(text, name, isMe) {
    if (!text) return '';
    var read = isMe || aboutIsRead(name, text);
    return ' <span class="leaderboard-about-icon' + (read ? ' is-read' : '') + '" role="button" tabindex="0" aria-label="About: ' + escapeAttr(text) + (read ? '' : ' (new)') + '" data-about="' + escapeAttr(text) + '"' + (name && !isMe ? ' data-about-name="' + escapeAttr(name) + '"' : '') + '>' + (read ? THOUGHT_ICON_SVG : THOUGHT_ICON_OUTLINE_SVG) + '</span>';
  }

  // Shown on hover of anything that opens the editor — the once-a-month
  // rule, stated at the moment someone's about to use it.
  // Team penalty (set-about.js / about_banned_until): the About was removed
  // and a new one can't be set for two weeks. The student stays on the
  // leaderboards; only the About is affected.
  function aboutBannedUntilLabel() {
    var v = state.viewerAbout;
    if (!v || v.lockReason !== 'banned' || !v.bannedUntil) return null;
    try { return new Date(v.bannedUntil).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' }); } catch (e) { return null; }
  }
  // Countdown in whole days (direct request: "show them a countdown of the
  // number of days later they can set it up").
  function aboutBanDaysLeft() {
    var v = state.viewerAbout;
    if (!v || v.lockReason !== 'banned' || !v.bannedUntil) return 0;
    return Math.max(1, Math.ceil((new Date(v.bannedUntil).getTime() - Date.now()) / 86400000));
  }
  function aboutBanNote() {
    var until = aboutBannedUntilLabel();
    if (!until) return '';
    var days = aboutBanDaysLeft();
    return 'Your About was removed by the team. You can set a new one in ' + days + ' day' + (days === 1 ? '' : 's') + ' (' + until + ').';
  }
  // First team removal: they may set a new one now; a repeat means a ban.
  var ABOUT_REMOVED_NOTE = 'Your About was removed by the team. You can set a new one now, but if it’s removed again you won’t be able to set an About for 2 weeks.';
  function aboutRemovedByTeam() { return !!(state.viewerAbout && state.viewerAbout.removedByTeam); }
  function aboutNotice() { return aboutBanNote() || (aboutRemovedByTeam() ? ABOUT_REMOVED_NOTE : ''); }
  function aboutChangeHint() {
    if (aboutBannedUntilLabel()) return aboutBanNote();
    if (aboutRemovedByTeam()) return 'Removed by the team. You can set a new one now.';
    if (state.viewerAbout && state.viewerAbout.canChange === false) return '0 changes left this week';
    return '1 change left this week';
  }

  var aboutBubbleEl = null;
  var aboutBubbleAnchor = null;
  function showAboutBubble(target) {
    var text = target.getAttribute('data-about') || target.getAttribute('data-about-hint');
    if (!text) return;
    if (target.classList.contains('leaderboard-about-icon')) markAboutRead(target);
    // A chip whose full text is already visible needs no bubble repeating it.
    if (target.classList.contains('leaderboard-about-chip') && target.scrollWidth <= target.clientWidth) return;
    if (!aboutBubbleEl) {
      aboutBubbleEl = document.createElement('div');
      aboutBubbleEl.className = 'about-bubble';
      aboutBubbleEl.setAttribute('data-clarity-mask', 'true'); // student-written text, kept out of Clarity recordings
      document.body.appendChild(aboutBubbleEl);
    }
    aboutBubbleAnchor = target;
    aboutBubbleEl.textContent = text; // plain text — never innerHTML for student-written content
    aboutBubbleEl.classList.remove('about-bubble--below');
    aboutBubbleEl.classList.add('visible');
    var rect = target.getBoundingClientRect();
    var w = aboutBubbleEl.offsetWidth;
    var h = aboutBubbleEl.offsetHeight;
    // Tail sits at the bubble's bottom-left corner, pointing at the icon.
    var left = rect.left + rect.width / 2 - 14;
    if (left + w > window.innerWidth - 8) left = window.innerWidth - w - 8;
    if (left < 8) left = 8;
    var top = rect.top - h - 22;
    if (top < 8) { top = rect.bottom + 22; aboutBubbleEl.classList.add('about-bubble--below'); }
    aboutBubbleEl.style.left = left + 'px';
    aboutBubbleEl.style.top = top + 'px';
    aboutBubbleEl.style.setProperty('--tail-x', Math.max(10, Math.min(w - 18, rect.left + rect.width / 2 - left - 6)) + 'px');
  }
  function hideAboutBubble() {
    aboutBubbleAnchor = null;
    if (aboutBubbleEl) aboutBubbleEl.classList.remove('visible');
  }
  function setupAboutBubble() {
    document.addEventListener('mouseover', function (e) {
      if (lastPointerTouch) return;
      var t = e.target.closest && e.target.closest('.leaderboard-about-chip, .leaderboard-about-icon, [data-about-hint]');
      if (t) showAboutBubble(t);
    });
    document.addEventListener('mouseout', function (e) {
      if (lastPointerTouch) return;
      var t = e.target.closest && e.target.closest('.leaderboard-about-chip, .leaderboard-about-icon, [data-about-hint]');
      if (t && !t.contains(e.relatedTarget)) hideAboutBubble();
    });
    document.addEventListener('focusin', function (e) {
      if (lastPointerTouch) return; // a tap also focuses the chip; the click handler below owns taps
      var t = e.target.closest && e.target.closest('.leaderboard-about-chip, .leaderboard-about-icon, [data-about-hint]');
      if (t) showAboutBubble(t);
    });
    document.addEventListener('focusout', function (e) {
      if (e.target.closest && e.target.closest('.leaderboard-about-chip, .leaderboard-about-icon, [data-about-hint]')) hideAboutBubble();
    });
    // Tap/click toggles — a touch device has no hover.
    document.addEventListener('click', function (e) {
      if (e.target.closest && e.target.closest('.about-edit-btn, .leaderboard-about-add')) { openAboutEditor(); return; }
      var t = e.target.closest && e.target.closest('.leaderboard-about-chip, .leaderboard-about-icon');
      if (t) {
        if (aboutBubbleAnchor === t && aboutBubbleEl && aboutBubbleEl.classList.contains('visible')) hideAboutBubble();
        else showAboutBubble(t);
        return;
      }
      if (aboutBubbleAnchor) hideAboutBubble();
    });
    // Mouse: any scroll closes it. Touch: the bubble follows its chip, since
    // the browser itself may scroll a just-tapped chip into view (seen in
    // WebKit), and only closes once the chip leaves the screen.
    window.addEventListener('scroll', function () {
      var a = aboutBubbleAnchor;
      if (!a || !lastPointerTouch || !document.body.contains(a)) { hideAboutBubble(); return; }
      var r = a.getBoundingClientRect();
      if (r.bottom < 0 || r.top > window.innerHeight) hideAboutBubble();
      else showAboutBubble(a);
    }, { passive: true });
  }

  function aboutEditButtonLabel() {
    return state.viewerAbout && state.viewerAbout.text ? 'Edit your About' : '+ Add your About';
  }
  function aboutEditButtonHtml(extraClass) {
    if (!state.student || state.needsRename) return '';
    var note = aboutNotice();
    return '<button type="button" class="about-edit-btn' + (extraClass ? ' ' + extraClass : '') + '" data-about-hint="' + escapeAttr(aboutChangeHint()) + '">' + ABOUT_ICON_SVG + '<span class="about-edit-label">' + aboutEditButtonLabel() + '</span></button>' +
      // Always rendered (hidden unless banned) so updateAboutEditButton can
      // reveal it once the leaderboard poll reports the ban.
      '<div class="about-flag-note"' + (note ? '' : ' hidden') + '>' + escapeHtml(note) + '</div>';
  }
  // The card header isn't re-rendered on each poll (only #leaderboard-rows
  // is), so the label is patched in place once real data arrives.
  function updateAboutEditButton() {
    // The button appears on both leaderboard cards (weekly + Today's
    // Leaders), so every copy is patched, not just one.
    var label = aboutEditButtonLabel(), hint = aboutChangeHint();
    var note = aboutNotice();
    Array.prototype.forEach.call(document.querySelectorAll('.about-edit-btn'), function (btn) {
      var l = btn.querySelector('.about-edit-label');
      if (l) l.textContent = label;
      btn.setAttribute('data-about-hint', hint);
    });
    Array.prototype.forEach.call(document.querySelectorAll('.about-flag-note'), function (n) { n.textContent = note; n.hidden = !note; });
  }

  // Editor is a modal on <body>, not inline in the card — the card's rows
  // are regenerated every poll tick, which would wipe a half-typed draft.
  var aboutEditorEl = null;
  function closeAboutEditor() {
    if (aboutEditorEl) { aboutEditorEl.remove(); aboutEditorEl = null; }
    document.removeEventListener('keydown', aboutEditorKeydown);
  }
  function aboutEditorKeydown(e) { if (e.key === 'Escape') closeAboutEditor(); }

  function openAboutEditor() {
    if (!state.student) return;
    closeAboutEditor();
    hideAboutBubble();
    var current = (state.viewerAbout && state.viewerAbout.text) || '';
    var canChange = !state.viewerAbout || state.viewerAbout.canChange !== false;
    var el = document.createElement('div');
    el.className = 'about-modal-backdrop';
    el.setAttribute('data-clarity-mask', 'true');
    el.innerHTML =
      '<div class="about-modal" role="dialog" aria-modal="true" aria-labelledby="about-modal-title">' +
        '<div class="about-modal-title" id="about-modal-title">Your About</div>' +
        (aboutRemovedByTeam() ? '<p class="about-modal-removed">' + ABOUT_REMOVED_NOTE + '</p>' : '') +
        '<p class="about-modal-sub">Shows next to your name on the weekly leaderboard. You can change it <strong>once a week</strong>.</p>' +
        (canChange
          ? '<div class="about-modal-preview"><span class="about-modal-preview-bubble" id="about-preview">' + (current ? escapeHtml(current) : 'Your About will look like this') + '</span></div>' +
            '<textarea id="about-input" class="about-modal-input" maxlength="' + ABOUT_MAX_LENGTH + '" rows="2" placeholder="e.g. 6 hrs a day till GATE 🚀">' + escapeHtml(current) + '</textarea>' +
            '<div class="about-modal-count"><span id="about-count">' + current.length + '</span>/' + ABOUT_MAX_LENGTH + '</div>'
          : (current ? '<div class="about-modal-preview"><span class="about-modal-preview-bubble">' + escapeHtml(current) + '</span></div>' : '') +
            '<p class="about-modal-locked">' + (aboutBanNote() ? escapeHtml(aboutBanNote()) : state.viewerAbout && state.viewerAbout.lockReason === 'tries'
              ? 'You\'re out of tries for this week. You can post an About again on Monday.'
              : 'You\'ve already changed your About this week. You can change it again on Monday.') + '</p>') +
        '<p class="about-modal-error" id="about-error" hidden></p>' +
        '<div class="about-modal-actions">' +
          (current ? '<button type="button" class="about-modal-remove" id="about-remove">Remove</button>' : '') +
          '<span class="about-modal-spacer"></span>' +
          '<button type="button" class="about-modal-cancel" id="about-cancel">' + (canChange ? 'Cancel' : 'Close') + '</button>' +
          (canChange ? '<button type="button" class="pomo-btn pomo-btn-primary about-modal-save" id="about-save">Save</button>' : '') +
        '</div>' +
      '</div>';
    document.body.appendChild(el);
    aboutEditorEl = el;
    document.addEventListener('keydown', aboutEditorKeydown);
    el.addEventListener('mousedown', function (e) { if (e.target === el) closeAboutEditor(); });
    document.getElementById('about-cancel').addEventListener('click', closeAboutEditor);

    var input = document.getElementById('about-input');
    var errEl = document.getElementById('about-error');
    function showError(msg) { errEl.textContent = msg; errEl.hidden = false; }

    if (input) {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
      input.addEventListener('input', function () {
        // Single line only, same as the server's own whitespace collapse.
        if (/\n/.test(input.value)) input.value = input.value.replace(/\n+/g, ' ');
        document.getElementById('about-count').textContent = input.value.length;
        document.getElementById('about-preview').textContent = input.value.trim() || 'Your About will look like this';
        errEl.hidden = true;
      });
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); document.getElementById('about-save').click(); }
      });
    }

    function submit(about, btn, busyLabel) {
      var buttons = el.querySelectorAll('button, textarea');
      Array.prototype.forEach.call(buttons, function (b) { b.disabled = true; });
      var originalLabel = btn.textContent;
      btn.textContent = busyLabel;
      api('/set-about', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: state.student.email, about: about }),
      })
        .then(function (r) {
          state.viewerAbout = { text: r.about || null, canChange: r.canChange !== false };
          updateAboutEditButton();
          closeAboutEditor();
          refreshLeaderboard();
        })
        .catch(function (err) {
          Array.prototype.forEach.call(buttons, function (b) { b.disabled = false; });
          btn.textContent = originalLabel;
          showError(err.message || 'Something went wrong. Please try again.');
          if (err.data && err.data.canChange === false) {
            // Out of tries (or already changed): lock the editor right here
            // instead of letting them keep typing into a form that will refuse.
            state.viewerAbout = Object.assign({}, state.viewerAbout || {}, { canChange: false, lockReason: err.data.lockReason || 'changed' });
            updateAboutEditButton();
            var sb = document.getElementById('about-save'); if (sb) sb.disabled = true;
            var inp = document.getElementById('about-input'); if (inp) inp.disabled = true;
          }
        });
    }

    var saveBtn = document.getElementById('about-save');
    if (saveBtn) saveBtn.addEventListener('click', function () {
      var value = input.value.replace(/\s+/g, ' ').trim();
      if (!value) { showError(current ? 'Use Remove to clear your About.' : 'Type something first.'); return; }
      if (value === current) { closeAboutEditor(); return; }
      submit(value, saveBtn, 'Checking…');
    });
    var removeBtn = document.getElementById('about-remove');
    if (removeBtn) removeBtn.addEventListener('click', function () {
      submit('', removeBtn, 'Removing…');
    });
  }

  function renderLeaderboardRows(animate) {
    if (!state.leaderboard.length) {
      return '<p class="center-note" style="padding:14px 0;">No focus sessions logged yet. Be the first!</p>';
    }
    var rows = state.leaderboard.map(function (r, i) {
      var timeLabel = String(r.total_minutes);
      var rankLabel = LEADERBOARD_MEDALS[i] || (i + 1);
      // Session count isn't shown — it's not a comparable stat once session
      // length is customizable per student (pomoSettings.work, 1-120min);
      // total_minutes already accounts for that correctly and is what
      // actually ranks the list, so it's the only number displayed too.
      return '<div class="leaderboard-row' + (i < 3 ? ' leaderboard-row--top' : '') + (r.is_me ? ' leaderboard-row--me' : '') + (r.is_live ? ' leaderboard-row--live' : '') + leaderboardRowEnterAttrs(animate, i) + '">' +
        '<span class="leaderboard-rank">' + rankLabel + '</span>' +
        rankMovementHtml(i + 1, r.previous_week_rank) +
        '<span class="leaderboard-name"' + allTimeTitleAttr(r.all_time_minutes) + '>' + liveDotHtml(r.is_live) + escapeHtml(r.display_name) + effortBadgesHtml(r.all_time_minutes) + (r.is_me ? ' <span class="leaderboard-you">You</span>' : '') + '</span>' +
        aboutCellHtml(r.about, r.is_me) +
        streakBallsHtml(r.streak) +
        (r.is_me ? weeklyPaceStatusHtml(r.total_minutes) : pomoStatusHtml(r.pomo_status, r.pomo_last_seen_at)) +
        (r.is_me ? pomoTimerHtml(null, null, null) : pomoTimerHtml(r.pomo_phase_end_at, r.pomo_phase_total_seconds, r.pomo_status)) +
        '<span class="leaderboard-time">' + timeLabel + '</span>' +
        '</div>';
    }).join('');
    // A logged-in viewer outside the top 20 (state.leaderboard never
    // contains their row at all — see pomodoro-leaderboard.js) otherwise
    // has zero visibility into their own standing. Shown as a separate
    // "gap + own row" beneath the list instead of folded into it, since
    // their actual rank is nowhere near position 21.
    if (state.viewerRank) {
      rows += '<div class="leaderboard-gap">···</div>' +
        '<div class="leaderboard-row leaderboard-row--me' + (state.viewerRank.is_live ? ' leaderboard-row--live' : '') + leaderboardRowEnterAttrs(animate, state.leaderboard.length) + '">' +
        '<span class="leaderboard-rank">' + state.viewerRank.rank + '</span>' +
        rankMovementHtml(state.viewerRank.rank, state.viewerRank.previous_week_rank) +
        '<span class="leaderboard-name"' + allTimeTitleAttr(state.viewerRank.all_time_minutes) + '>' + liveDotHtml(state.viewerRank.is_live) + 'You' + effortBadgesHtml(state.viewerRank.all_time_minutes) + '</span>' +
        aboutCellHtml(state.viewerRank.about, true) +
        streakBallsHtml(state.viewerRank.streak) +
        weeklyPaceStatusHtml(state.viewerRank.total_minutes) +
        pomoTimerHtml(null, null, null) +
        '<span class="leaderboard-time">' + state.viewerRank.total_minutes + '</span>' +
        '</div>';
    }
    return rows;
  }

  // Tracks whether the top-20 board's rows have already played their entry
  // animation for the current Focus Mode visit — unlike the daily top-10
  // board (whose data is already in hand from the initial tracker-data
  // batch, so its first real render IS the synchronous one), state.leaderboard
  // is only ever populated by refreshLeaderboard()'s async fetch, which
  // enterFocus() kicks off right after rendering the card. So the card's own
  // synchronous first render normally has no data yet (renderLeaderboardRows
  // falls back to its empty-state message) — this flag lets refreshLeaderboard's
  // first resolve (whichever one actually delivers real rows) be the one that
  // animates, while every resolve after that (the routine 30-60s poll) doesn't.
  var leaderboardRowsAnimatedThisVisit = false;

  function renderLeaderboardCard() {
    // Only true here if state.leaderboard already had data BEFORE this
    // render (e.g. re-entering Focus Mode later in the same page visit,
    // after an earlier refreshLeaderboard() already populated it) — marking
    // the flag now stops the refreshLeaderboard() call enterFocus() is about
    // to fire right after this from animating a second time in a row.
    var animateNow = state.leaderboard.length > 0;
    leaderboardRowsAnimatedThisVisit = animateNow;
    return '<div class="leaderboard-card fade-in" id="leaderboard-card" data-clarity-mask="true">' +
      '<div class="leaderboard-title">Weekly leaderboard</div>' +
      '<div class="leaderboard-subtitle">Top 20 by minutes logged · Resets every Monday</div>' +
      aboutEditButtonHtml() +
      // Mirrors each row's exact rank/name/streak/time widths so every
      // label sits directly above its column on every row, not just
      // approximately near it.
      '<div class="leaderboard-columns"><span class="leaderboard-col-rank">Rank</span><span></span>' +
      '<span class="leaderboard-col-name">Name<button type="button" class="streak-legend-toggle" id="effort-legend-toggle" aria-label="What do the badges beside names mean?">?</button>' + effortLegendHtml() + '</span>' +
      '<span class="leaderboard-col-about">About</span>' +
      '<span class="leaderboard-col-streak">Streak<button type="button" class="streak-legend-toggle" id="streak-legend-toggle" aria-label="What do the streak colors mean?">?</button>' + streakLegendHtml() + '</span>' +
      '<span class="leaderboard-col-status">Status</span><span class="leaderboard-col-timer">Timer</span><span class="leaderboard-col-time">Mins</span></div>' +
      '<div id="leaderboard-rows">' + renderLeaderboardRows(animateNow) + '</div>' +
      '</div>';
  }

  // Patches #leaderboard-rows (and #today-leaderboard-rows) in place rather
  // than the whole card, so the card's own .fade-in entrance doesn't
  // replay every time this refreshes. todayLeaders rides along on this
  // same smart-poll instead of getting a poll of its own — see fetchTodayLeaders
  // in pomodoro-leaderboard.js. If #today-leaderboard-rows isn't in the DOM
  // (the card started with no data at page load, per renderTodayLeaders'
  // own empty-state check), this just silently no-ops for it, same as the
  // existing #leaderboard-rows guard — the card only ever appears from a
  // fresh page load, never mid-poll.
  function refreshLeaderboard() {
    var q = state.student ? '?email=' + encodeURIComponent(state.student.email) : '';
    api('/pomodoro-leaderboard' + q)
      .then(function (r) {
        noteServerVersion(r.version);
        applyLiveCountUpdate(r.liveCount);
        state.leaderboard = r.leaderboard || [];
        state.viewerRank = r.viewerRank || null;
        if (r.viewerAbout !== undefined) state.viewerAbout = r.viewerAbout;
        updateAboutEditButton();
        // Rows are about to be regenerated — a bubble anchored to one of
        // them would otherwise be left floating over nothing.
        hideAboutBubble();
        var rows = document.getElementById('leaderboard-rows');
        // See leaderboardRowsAnimatedThisVisit's own comment — this is what
        // actually catches the top-20 board's *first* real population,
        // since renderLeaderboardCard's own sync render almost always still
        // has empty data at that point.
        var shouldAnimateTop20 = !leaderboardRowsAnimatedThisVisit && state.leaderboard.length > 0;
        if (rows) rows.innerHTML = renderLeaderboardRows(shouldAnimateTop20);
        if (shouldAnimateTop20) leaderboardRowsAnimatedThisVisit = true;
        // Armed here, not at the outer card's own render — #leaderboard-card
        // deliberately isn't re-rendered on refresh (only #leaderboard-rows
        // above is, to avoid replaying its .fade-in entrance), so checking
        // placement at render time would see stale/empty data from before
        // this fetch resolved. This fires with the real, current numbers.
        armConfetti('leaderboard-card', 'top20-' + mondayOf(todayIso()),
          state.leaderboard.some(function (l) { return l.is_me; }) || !!state.viewerRank);

        if (r.todayLeaders) {
          state.todayLeaders = r.todayLeaders.leaders || [];
          state.todayViewerRank = r.todayLeaders.viewerRank || null;
          var todayRows = document.getElementById('today-leaderboard-rows');
          // A new day: the board comes back empty, so play the old one out
          // rather than leaving a card with a title and no rows.
          if (todayRows && !state.todayLeaders.length && todayRows.children.length) animateTodayBoardOut();
          else if (todayRows) todayRows.innerHTML = renderTodayLeaderboardRows();
          refreshZenBoard();
          // Same key as the initial-render arming call above (renderCalendar)
          // — see its comment for why these must not be two different keys.
          armConfetti('today-leaderboard-card', 'today-' + todayIso(),
            state.todayLeaders.some(function (l) { return l.is_me; }) || !!state.todayViewerRank);
        }
      })
      .catch(function () { /* non-critical — leaderboard just stays stale */ });
  }

  // minutes is sent for logging only — the server derives the actually-
  // credited amount itself from its own record of the session (see
  // pomodoro-complete.js), keyed by phaseEndAt.
  // Returns a promise that ALWAYS resolves (never rejects, success or
  // failure alike) — pomoTick relies on this to know when it's safe to
  // move on to the next phase without racing this request (see there).
  // Retries twice with backoff, same as savePomoActiveRemote — a real
  // asymmetry, found investigating a student's report of a completed
  // session never showing up: the routine Start/Pause/Reset/Skip sync
  // already retried on failure (its own comment says exactly why — "a
  // dropped request could cost a real student real credit"), but this
  // call, the one thing that actually determines whether a finished
  // session counts at all, had none. A single dropped request or slow
  // cold start on this one POST silently loses the credit forever, with
  // nothing on screen ever indicating it happened — pomoAdvance() still
  // runs either way, so the student sees a completed session, filled
  // dot, and the next phase starting, with no sign anything went wrong.
  // Retrying blindly on any failure (not just network-level) mirrors
  // savePomoActiveRemote's own behavior — a genuine server rejection
  // (an unverifiable session) just fails identically again, wastefully
  // but harmlessly, since api() doesn't preserve status codes to tell
  // the two apart.
  function reportPomoClaimSkipped() {
    if (!state.student) return;
    try {
      fetch('/api/pomo-claim-skipped', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        keepalive: true,
        body: JSON.stringify({
          email: state.student.email,
          phaseEndAt: pomo.phaseEndAt,
          phaseStartedAt: pomo.phaseStartedAt,
          totalSeconds: pomo.totalSeconds,
          clientNow: Date.now(),
        }),
      }).catch(function () {});
    } catch (e) {}
  }

  // Completion claims are saved before sending and only removed once the
  // server answers, so a claim made while offline (wifi dropped as the
  // phase ended) is resent when the connection is back: on the 'online'
  // event, when the tab becomes visible, on page load, and on a backoff
  // timer. Safe to resend: the server re-checks every claim (real time
  // elapsed since it recorded the phase start, matching stored end) and
  // credits each phase once. Dropped on a definite rejection (4xx), so a
  // doomed claim isn't resent forever; kept on network/server errors, up
  // to POMO_CLAIM_MAX_ATTEMPTS sends or POMO_CLAIM_MAX_AGE_MS old.
  var POMO_CLAIMS_KEY = 'taai_pomo_pending_claims_v1';
  var POMO_CLAIM_MAX_AGE_MS = 24 * 60 * 60 * 1000;
  var POMO_CLAIM_MAX_ATTEMPTS = 8;
  var pomoClaimFlush = null;   // the in-flight flush, so two never overlap
  var pomoClaimRetryTimer = null;
  var pomoClaimBackoffMs = 0;
  var pomoSyncHeld = false;    // a state sync was skipped behind a pending claim
  var POMO_CLAIM_TIMEOUT_MS = 15000;
  // Used when localStorage is blocked (some private windows): the claim
  // then only survives this visit, but it's still sent and retried.
  var pomoClaimsMem = null;

  function loadPomoClaims() {
    if (pomoClaimsMem) return pomoClaimsMem.slice();
    try {
      var list = JSON.parse(localStorage.getItem(POMO_CLAIMS_KEY) || '[]');
      return Array.isArray(list) ? list : [];
    } catch (e) { pomoClaimsMem = []; return []; }
  }
  function savePomoClaims(list) {
    if (pomoClaimsMem) { pomoClaimsMem = list.slice(); return; }
    try {
      if (list.length) localStorage.setItem(POMO_CLAIMS_KEY, JSON.stringify(list));
      else localStorage.removeItem(POMO_CLAIMS_KEY);
    } catch (e) {
      pomoClaimsMem = list.slice();
    }
  }
  function hasPendingPomoClaims() {
    return loadPomoClaims().length > 0;
  }

  function flushPomoClaims() {
    if (pomoClaimFlush) return pomoClaimFlush;
    pomoClaimFlush = (function next() {
      var list = loadPomoClaims().filter(function (c) {
        return c && c.email && c.phaseEndAt && Date.now() - (c.savedAt || 0) < POMO_CLAIM_MAX_AGE_MS;
      });
      savePomoClaims(list);
      if (!list.length) return Promise.resolve(true);
      var c = list[0];
      function drop() {
        savePomoClaims(loadPomoClaims().filter(function (x) {
          return !(x.email === c.email && x.phaseEndAt === c.phaseEndAt);
        }));
      }
      // A request caught by the connection dropping mid-flight can hang
      // for minutes; abort it so it's retried instead of holding up every
      // state sync behind it.
      var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, POMO_CLAIM_TIMEOUT_MS) : null;
      return api('/pomodoro-complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: c.email, minutes: c.minutes, phaseEndAt: c.phaseEndAt, clientNow: Date.now() }),
        signal: ctrl ? ctrl.signal : undefined,
      }).then(function (r) { clearTimeout(timer); return r; }, function (err) { clearTimeout(timer); throw err; }).then(function () {
        drop();
        pomoClaimBackoffMs = 0;
        refreshLeaderboard();
        return next();
      }, function (err) {
        if (err && err.status >= 400 && err.status < 500 && err.status !== 401) { drop(); return next(); }
        // Offline or a server error: keep it and try again later. Only a
        // real server error counts toward POMO_CLAIM_MAX_ATTEMPTS; a send
        // that never reached the server (offline, aborted) doesn't, or a
        // long outage, or two tabs retrying, would use up the attempts and
        // drop the claim before the connection is back. POMO_CLAIM_MAX_AGE_MS
        // still bounds those.
        var serverError = !!(err && err.status >= 500);
        var all = loadPomoClaims();
        all.forEach(function (x) {
          if (serverError && x.email === c.email && x.phaseEndAt === c.phaseEndAt) x.attempts = (x.attempts || 0) + 1;
        });
        savePomoClaims(all.filter(function (x) { return (x.attempts || 0) < POMO_CLAIM_MAX_ATTEMPTS; }));
        if (!hasPendingPomoClaims()) return next();
        schedulePomoClaimRetry();
        return false;
      });
    })().then(function (allSent) {
      pomoClaimFlush = null;
      if (allSent && pomoSyncHeld) {
        pomoSyncHeld = false;
        if (pomoStateKnown) savePomoActiveState();
      }
      return allSent;
    });
    return pomoClaimFlush;
  }

  function schedulePomoClaimRetry() {
    if (pomoClaimRetryTimer) return;
    pomoClaimBackoffMs = Math.min(60000, pomoClaimBackoffMs ? pomoClaimBackoffMs * 2 : 2000);
    pomoClaimRetryTimer = setTimeout(function () {
      pomoClaimRetryTimer = null;
      flushPomoClaims();
    }, pomoClaimBackoffMs);
  }

  function recordPomodoroCompletion(minutes, phaseEndAt) {
    // A session restored for a student who hasn't signed in with Google yet
    // (opened before the switch) still belongs to them (state.priorStudent).
    var who = state.student || state.priorStudent;
    if (!who || !who.email) return Promise.resolve(); // guests aren't tracked — no identity to credit
    var list = loadPomoClaims();
    var dup = list.some(function (c) { return c.email === who.email && c.phaseEndAt === phaseEndAt; });
    if (!dup) {
      list.push({ email: who.email, minutes: minutes, phaseEndAt: phaseEndAt, savedAt: Date.now(), attempts: 0 });
      savePomoClaims(list);
    }
    return flushPomoClaims();
  }

  window.addEventListener('online', function () { flushPomoClaims(); });

  // Whenever state.focus becomes true (enterFocus, or the reload restore
  // in init()), it's always paired with a real {focus:true} history entry
  // (pushState or replaceState respectively) — so there's always something
  // valid for the Back button, or this function, to land on.
  function exitFocus() {
    history.back();
  }

  // Deliberately doesn't inspect e.state here (only whether we were in
  // Focus Mode going in) — a same-URL navigation (e.g. clicking "Progress
  // Tracker" in the nav while already on this page) can leave a *stale*
  // {focus:true} state attached to a history entry Chromium reuses/
  // preserves rather than replacing (confirmed empirically), so trusting
  // e.state.focus directly can resurrect Focus Mode from an unrelated,
  // already-exited session once the user hits Back. Since the only way
  // state.focus is ever true is our own code setting it, and the only
  // reason popstate fires while it's true is the user pressing Back,
  // "exit" is the only correct interpretation regardless of what's
  // actually attached to the entry being popped to.
  function setupFocusHistory() {
    window.addEventListener('popstate', function () {
      if (state.focus) {
        state.focus = false;
        saveFocusActive(false);
        stopLeaderboardTimerTick();
        stopLeaderboardPoll();
        if (state.focusReturnMonth) {
          var back = state.focusReturnMonth;
          state.focusReturnMonth = null;
          loadMonth(back);
        } else {
          renderCalendar();
        }
        startLastWeekPoll(); // champions card is back on screen — resume its own poll
      }
    });
  }

  function bindCalendarEvents() {
    document.querySelectorAll('.club-join').forEach(function (b) { b.addEventListener('click', openClubModal); });
    document.querySelectorAll('.club-close').forEach(function (b) {
      b.addEventListener('click', function () {
        try { localStorage.setItem(CLUB_DISMISS_KEY, '1'); } catch (e) {}
        document.querySelectorAll('.club-banner').forEach(function (el) { el.remove(); });
        syncSkyOffset();
        fitSideColSticky();
      });
    });
    syncSkyOffset();
    var batchPicker = document.getElementById('batch-picker-select');
    if (batchPicker) batchPicker.addEventListener('change', function () {
      if (!state.student) {
        // Guest — just browsing, nothing to confirm.
        state.previewBatch = batchPicker.value;
        state.previewChosen = true;
        loadMonth(state.month);
        return;
      }
      // A registered student: picking here is ALWAYS just scouting —
      // free, reversible, zero effect on their real batch/progress/
      // streak, whether they land back on their own batch or a
      // different one. It never sets pendingBatchMigration itself —
      // only the scout banner's own "switch for real" button (below)
      // can start that destructive flow. Clearing any stale pending
      // migration here too, so switching the dropdown again after
      // clicking "switch for real" (but before Confirm/Cancel) correctly
      // drops the now-mismatched warning instead of leaving it pointing
      // at whatever was picked before.
      state.scoutBatch = batchPicker.value;
      state.pendingBatchMigration = null;
      state.batchMigrationError = null;
      loadMonth(state.month);
    });

    var batchScoutBack = document.getElementById('batch-scout-back');
    if (batchScoutBack) batchScoutBack.addEventListener('click', function () {
      state.scoutBatch = null;
      state.pendingBatchMigration = null;
      state.batchMigrationError = null;
      loadMonth(state.month);
    });

    var batchScoutStick = document.getElementById('batch-scout-stick');
    if (batchScoutStick) batchScoutStick.addEventListener('click', function () {
      // The one real trigger for the destructive flow — never the
      // dropdown itself. Holds the currently-scouted batch for
      // confirmation rather than migrating immediately.
      state.pendingBatchMigration = effectiveScoutBatch();
      state.batchMigrationError = null;
      renderCalendar();
    });

    var batchMigrationCancel = document.getElementById('batch-migration-cancel');
    if (batchMigrationCancel) batchMigrationCancel.addEventListener('click', function () {
      state.pendingBatchMigration = null;
      state.batchMigrationError = null;
      renderCalendar();
    });

    var batchMigrationConfirm = document.getElementById('batch-migration-confirm');
    if (batchMigrationConfirm) batchMigrationConfirm.addEventListener('click', function () {
      var target = state.pendingBatchMigration;
      if (!target) return;
      batchMigrationConfirm.disabled = true;
      batchMigrationConfirm.textContent = 'Switching…';
      api('/migrate-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: state.student.email, batch: target }),
      })
        .then(function (updated) {
          writeCookie(updated);
          state.student = updated;
          // Their real batch now IS what was just scouted — back to "not
          // scouting" rather than leaving scoutBatch pointing at a value
          // that's now redundant with state.student.batch.
          state.scoutBatch = null;
          state.pendingBatchMigration = null;
          // Everything schedule-derived changed — a full reload of this
          // month's data, not a patch, same as any other batch switch.
          loadMonth(state.month);
        })
        .catch(function () {
          // Re-render rather than manually patching the button's text
          // back — state.pendingBatchMigration is still set, so this
          // redraws the exact same warning (correctly labeled, via
          // renderBatchMigrationWarning/BATCH_OPTIONS) with the error
          // line now showing, ready to retry.
          state.batchMigrationError = 'Couldn’t switch batches. Please try again.';
          renderCalendar();
        });
    });

    var oldEmailBtn = document.getElementById('old-email');
    if (oldEmailBtn) oldEmailBtn.addEventListener('click', function () { openOldEmailDialog(false); });

    var notYou = document.getElementById('not-you');
    if (notYou) notYou.addEventListener('click', function () {
      // A running session belongs to the account that's signing out: pause
      // it on that account first (it can be resumed after signing back in),
      // then reset the timer here, so nothing keeps counting on a page with
      // no account (2026-11-20, "when I press Not you mid session the
      // session still continues").
      if (pomo.running && !state.pomoElsewhere) {
        clearTimeout(pomo.timerId);
        pomo.running = false;
        pomo.secondsLeft = Math.max(0, Math.round((pomo.phaseEndAt - Date.now()) / 1000));
        savePomoActiveState();
      }
      clearTimeout(pomo.timerId);
      pomo.running = false;
      pomo.mode = 'work';
      pomo.totalSeconds = pomoDurationFor('work');
      pomo.secondsLeft = pomo.totalSeconds;
      pomo.phaseEndAt = null;
      pomo.phaseStartedAt = null;
      state.pomoElsewhere = null;
      shareElsewhere(null);
      try { localStorage.removeItem(POMO_ACTIVE_KEY); } catch (e) { /* fine */ }
      if (typeof zenEl === 'function' && zenEl()) closePomoZen();
      if (authOn()) {
        try { fetch('/api/auth-google', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"action":"signout"}', keepalive: true, credentials: 'same-origin' }).catch(function () {}); } catch (er) {}
        clearAuthHint();
        state.priorStudent = null;
      }
      clearCookie();
      state.student = null;
      loadMonth(state.month);
    });

    var renameToggle = document.getElementById('rename-toggle');
    if (renameToggle) renameToggle.addEventListener('click', function () {
      // Client-side-only convenience check (server is still the real
      // enforcement point — see rename.js) using whatever count/month
      // came back on the LAST successful register/rename response for
      // this student, carried in the cookie. Can be stale across
      // devices (renaming on another device isn't reflected here until
      // this one also renames or re-registers) — acceptable, since it
      // only ever saves an extra click on a form that would fail
      // anyway, it's never the actual boundary. Practically unreachable
      // now that the button itself is `disabled` at 0 left (see
      // renderIdentityLine) — kept as a defensive backstop regardless,
      // same "belt and suspenders" instinct already used elsewhere on
      // this page for a disabled control's click handler. Only checked
      // while NOT gated — while gated, this same click opens the
      // identical form but the server routes it through the gated-
      // resolution branch instead (a different, unrelated cap), so the
      // voluntary-rename limit has nothing to say about it here; the
      // button being disabled at state.gateTriesLeft === 0 (see
      // renderIdentityLine) is that case's own equivalent backstop.
      if (!state.needsRename && voluntaryRenamesLeft() <= 0) {
        state.renameLimitMessage = 'You\'ve used all your renames for this month. You can rename again from the 1st.';
        renderCalendar();
        return;
      }
      state.renaming = true;
      state.renameError = null;
      renderCalendar();
      var input = document.getElementById('rename-input');
      if (input) { input.focus(); input.select(); }
    });

    var renameLimitOk = document.getElementById('rename-limit-ok');
    if (renameLimitOk) renameLimitOk.addEventListener('click', function () {
      state.renameLimitMessage = null;
      renderCalendar();
    });

    var renameCancel = document.getElementById('rename-cancel');
    if (renameCancel) renameCancel.addEventListener('click', function () {
      state.renaming = false;
      state.renameError = null;
      renderCalendar();
    });

    var renameForm = document.getElementById('rename-form');
    if (renameForm) renameForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var input = document.getElementById('rename-input');
      var newName = input.value.trim();
      if (!newName) return;
      var btn = renameForm.querySelector('.rename-save');
      var cancelBtn = document.getElementById('rename-cancel');
      // A real, visible loading state — this now runs a genuine
      // synchronous Claude check as part of the same request (direct
      // follow-up request: "put it to claude check right after rename is
      // done and then let them use the timer" — see rename.js's own
      // comment on its voluntary-rename branch), so it can take a
      // couple of real seconds, not feel instant. Same plain-text
      // "Checking…" treatment, direct DOM writes rather than a
      // renderCalendar() call, as the rename GATE's own equivalent form
      // (pomoRenameGateForm below) already established — no spinner, per
      // earlier direct feedback that an animated one looked broken.
      // Cancel is disabled too: the name is already committed to the
      // server the instant this request is sent, there's nothing left
      // to actually cancel mid-flight.
      btn.disabled = true;
      btn.textContent = 'Checking…';
      input.disabled = true;
      if (cancelBtn) cancelBtn.disabled = true;
      api('/rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: state.student.email, display_name: newName }),
      })
        .then(function (updated) {
          state.student.display_name = updated.display_name;
          // voluntary_rename_count/month only come back on the voluntary
          // (non-gated) path — undefined here means "not applicable"
          // (e.g. a gated resolve), left untouched rather than
          // overwritten with undefined.
          if (updated.voluntary_rename_count != null) state.student.voluntary_rename_count = updated.voluntary_rename_count;
          if (updated.voluntary_rename_month != null) state.student.voluntary_rename_month = updated.voluntary_rename_month;
          writeCookie(state.student);
          state.renaming = false;
          state.renameError = null;
          // The rename itself always saves (see rename.js's own
          // comment) — but the synchronous check that just ran alongside
          // it may have flagged this exact new name, in which case the
          // student walks away from this same click already gated.
          // Setting this one flag is all that's needed: it's what both
          // shows the rename gate in place of the Pomodoro clock
          // (pomoGateState) and blocks Start (pomoToggleRun's own
          // needsRename check) — reusing the exact same machinery every
          // other path into this gate already relies on, nothing new.
          state.needsRename = !!updated.needs_rename;
          if (state.needsRename) {
            // rename.js resets gate_name_check_count to 0 as part of
            // this same write for a freshly-gated student, so a full,
            // fresh count is correct here — see GATE_CHECK_LIMIT_CLIENT's
            // own comment for why this is set explicitly rather than
            // left at whatever stale value state.gateTriesLeft held.
            state.gateTriesLeft = GATE_CHECK_LIMIT_CLIENT;
          }
          renderCalendar();
        })
        .catch(function (err) {
          state.renameError = err.message;
          // A rejection here can only happen via the gated-resolution
          // branch (the voluntary branch never rejects) — mirrors the
          // gate's own form's identical handling so the displayed
          // tries-left count updates live here too, not just there.
          if (err.data && typeof err.data.triesLeft === 'number') {
            state.gateTriesLeft = err.data.triesLeft;
          }
          renderCalendar();
        });
    });

    var focusToggle = document.getElementById('focus-toggle');
    if (focusToggle) focusToggle.addEventListener('click', goToFocusMode);

    // Whole top-5 champions card is clickable, jumping to Focus Mode —
    // only rendered outside Focus Mode to begin with, so there's no
    // exitFocus branch to worry about firing unexpectedly here. Keyboard-
    // reachable too (role="button" tabindex="0" on the element itself),
    // so Enter/Space need to trigger it same as a click.
    var championsCard = document.getElementById('champions-card');
    if (championsCard) {
      championsCard.addEventListener('click', goToFocusMode);
      championsCard.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          goToFocusMode();
        }
      });
    }

    var pomoToggle = document.getElementById('pomo-toggle');
    if (pomoToggle) pomoToggle.addEventListener('click', pomoToggleRun);
    var pomoReset_ = document.getElementById('pomo-reset');
    if (pomoReset_) pomoReset_.addEventListener('click', pomoReset);
    var pomoSkip_ = document.getElementById('pomo-skip');
    if (pomoSkip_) pomoSkip_.addEventListener('click', pomoSkip);

    var pomoSettingsToggle = document.getElementById('pomo-settings-toggle');
    if (pomoSettingsToggle) pomoSettingsToggle.addEventListener('click', function () {
      var panel = document.getElementById('pomo-settings');
      if (!panel) return;
      panel.hidden = !panel.hidden;
      // The panel sits at the very bottom of the card, below the ring,
      // dots, controls, and the permanent notification tip — on a short
      // screen it can open entirely below the fold with nothing on
      // screen visibly changing, leaving no clue it opened at all.
      if (!panel.hidden) panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
    var pomoZenOpen = document.getElementById('pomo-zen-open');
    if (pomoZenOpen) pomoZenOpen.addEventListener('click', openPomoZen);
    var pomoSettingsSave = document.getElementById('pomo-settings-save');
    if (pomoSettingsSave) pomoSettingsSave.addEventListener('click', applyPomoSettings);

    var streakLegendToggle = document.getElementById('streak-legend-toggle');
    var streakLegendPopover = document.getElementById('streak-legend-popover');
    if (streakLegendToggle && streakLegendPopover) {
      streakLegendToggle.addEventListener('click', function (e) {
        e.stopPropagation(); // don't let the immediately-added document listener below close it on the same click that opened it
        streakLegendPopover.hidden = !streakLegendPopover.hidden;
      });
      document.addEventListener('click', function (e) {
        if (!streakLegendPopover.hidden && !streakLegendPopover.contains(e.target) && e.target !== streakLegendToggle) {
          streakLegendPopover.hidden = true;
        }
      });
    }

    // Same toggle-popover pattern as the streak legend just above, for
    // the effort badges beside names — see effortLegendHtml.
    var effortLegendToggle = document.getElementById('effort-legend-toggle');
    var effortLegendPopover = document.getElementById('effort-legend-popover');
    if (effortLegendToggle && effortLegendPopover) {
      effortLegendToggle.addEventListener('click', function (e) {
        e.stopPropagation();
        effortLegendPopover.hidden = !effortLegendPopover.hidden;
      });
      document.addEventListener('click', function (e) {
        if (!effortLegendPopover.hidden && !effortLegendPopover.contains(e.target) && e.target !== effortLegendToggle) {
          effortLegendPopover.hidden = true;
        }
      });
    }

    // Stepper buttons either side of each settings number field (see
    // .pomo-stepper) — clamps to the field's own min/max attributes, then
    // dispatches a real 'input' event rather than just setting .value
    // directly, so the Focus field's real-time 120-minute alert (below)
    // fires the same way it would from typing or the keyboard arrows,
    // not just from Save.
    Array.prototype.forEach.call(document.querySelectorAll('.pomo-stepper-btn'), function (btn) {
      btn.addEventListener('click', function () {
        var input = document.getElementById(btn.getAttribute('data-target'));
        if (!input) return;
        var dir = Number(btn.getAttribute('data-dir'));
        var min = Number(input.min);
        var max = Number(input.max);
        var current = Number(input.value) || 0;
        var next = current + dir;
        if (!isNaN(min)) next = Math.max(min, next);
        if (!isNaN(max)) next = Math.min(max, next);
        input.value = next;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    });

    // Ring color swatches — takes effect immediately (applyPomoGradient,
    // no re-render, so an in-progress phase is untouched) and saves right
    // away rather than waiting for the settings panel's own Save button,
    // since a color pick has no "in-flight" value to validate the way the
    // duration fields do. Swatches are role="button" spans, not real
    // <button>s (see pomoGradientSwatchesHtml's own comment on why), so
    // Enter/Space needs its own handler here — a real <button> would get
    // that for free from the browser.
    function selectPomoGradientSwatch(btn) {
      pomoSettings.gradient = clampPomoGradient(btn.getAttribute('data-gradient-index'));
      savePomoSettings();
      saveRemotePomoGradient();
      applyPomoGradient();
      Array.prototype.forEach.call(document.querySelectorAll('.pomo-gradient-swatch'), function (other) {
        var isSelected = other === btn;
        other.classList.toggle('selected', isSelected);
        other.setAttribute('aria-pressed', isSelected);
      });
    }
    Array.prototype.forEach.call(document.querySelectorAll('.pomo-gradient-swatch'), function (btn) {
      btn.addEventListener('click', function () { selectPomoGradientSwatch(btn); });
      btn.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
          e.preventDefault();
          selectPomoGradientSwatch(btn);
        }
      });
    });

    // Real-time feedback while typing, not just a silent clamp on Save —
    // requested directly after the Save-time-only clamp (applyPomoSettings)
    // turned out to be easy to miss, since nothing visibly happens until
    // you click Save. Fires on every keystroke/spinner click; snaps the
    // field back to 120 immediately (matching what Save would have done
    // anyway) and shows the message for a couple seconds rather than
    // leaving it up indefinitely, so it doesn't linger as stale-looking UI
    // if the student moves on to another field.
    var pomoWorkInput = document.getElementById('pomo-set-work');
    var pomoWorkMaxAlertTimer = null;
    if (pomoWorkInput) pomoWorkInput.addEventListener('input', function () {
      var typed = Number(pomoWorkInput.value);
      if (!isFinite(typed) || typed <= POMO_WORK_MAX_MINUTES) return;
      pomoWorkInput.value = POMO_WORK_MAX_MINUTES;
      var alertEl = document.getElementById('pomo-work-max-alert');
      if (!alertEl) return;
      alertEl.classList.add('visible');
      clearTimeout(pomoWorkMaxAlertTimer);
      pomoWorkMaxAlertTimer = setTimeout(function () { alertEl.classList.remove('visible'); }, 2500);
    });

    var pomoTestSound = document.getElementById('pomo-test-sound');
    if (pomoTestSound) pomoTestSound.addEventListener('click', function () {
      ensurePomoAudioCtx();
      // Previews both, back to back, since there are now two distinct
      // chimes — 700ms covers one chime's own ~0.63s (two tones 0.18s
      // apart, each ringing for 0.45s) before the next one starts.
      playPomoChime('work');
      setTimeout(function () { playPomoChime('break'); }, 700);
    });

    var pomoTestNotify = document.getElementById('pomo-test-notify');
    if (pomoTestNotify) pomoTestNotify.addEventListener('click', function () {
      var out = document.getElementById('pomo-test-notify-status');
      function say(html) { if (out) out.innerHTML = html; }
      function send() {
        try {
          showPomoNotification('Test notification 🔔', {
            body: 'If you can see this, session alerts are working.',
            // A new tag each time: reusing one lets the system quietly
            // replace the last test with no banner at all.
            tag: 'taai-pomo-test-' + Date.now(),
            icon: '/apple-touch-icon.png',
          });
        } catch (e) { /* reported below */ }
        if (isMacSafari()) say('Sent. No notification? Focus mode was designed for desktop browsers like Chrome, and Safari needs a few extra settings, sorry for the hassle:' + desktopAlertStepsHtml());
        else if (isDesktopBrowser()) say('Sent. No notification? Check these:' + desktopAlertStepsHtml());
        else say('Sent. If no notification appeared: ' + notifyDeviceSteps() + '.');
      }
      var st = pomoNotifyState();
      if (st === 'granted') { send(); return; }
      if (st === 'unsupported') {
        say(isAppleMobile() || isTouchScreen()
          ? 'This browser tab can’t show notifications. Tap <b>Share</b>, then <b>Add to Home Screen</b>, and open <b>TAAI Focus</b> from there.'
          : 'This browser can’t show notifications. Try Chrome, Edge, Firefox or Safari.');
        return;
      }
      if (st === 'denied') { say(isMacSafari() ? 'Notifications are blocked for this site. Focus mode was designed for desktop browsers like Chrome, and Safari needs a few extra settings, sorry for the hassle:' + desktopAlertStepsHtml() : isDesktopBrowser() ? 'Notifications are blocked for this site. Here’s how to turn them on:' + desktopAlertStepsHtml() : 'Notifications are blocked for this site. ' + notifyAllowSteps() + ' After that, press Test notification again.'); return; }
      // 'default': this click is the gesture the permission prompt needs.
      say('Your browser is asking whether to allow notifications. Choose <b>Allow</b>.');
      try {
        var pr = Notification.requestPermission(function (perm) { handle(perm); });
        if (pr && pr.then) pr.then(handle);
      } catch (e) { handle(pomoNotifyState()); }
      var handled = false;
      function handle(perm) {
        if (handled) return; handled = true;
        if (perm === 'granted') send();
        else say(isDesktopBrowser() ? 'Notifications weren’t allowed, so session alerts can’t reach you. Here’s how to turn them on:' + desktopAlertStepsHtml() : 'Notifications weren’t allowed, so session alerts can’t reach you. ' + notifyAllowSteps() + ' After that, press Test notification again.');
      }
    });

    var pomoGateReload = document.getElementById('pomo-gate-reload');
    if (pomoGateReload) pomoGateReload.addEventListener('click', function () {
      location.reload();
    });

    // Plain DOM toggle, not a re-render — see renderPomoMalpracticeGateHtml's
    // own comment for why both blocks are always present in the DOM. The
    // gate fades+scales out first (.pomo-malpractice-gate--dismissing,
    // matching its own CSS transition) before actually hiding it and
    // revealing the clock — a plain instant swap read as too abrupt for
    // what's otherwise a deliberate "I acknowledge this" action. Same
    // reduced-motion check already used elsewhere (see animateExamCountdown)
    // rather than relying on a transitionend listener, which would never
    // fire at all once the CSS's own `transition: none` (under reduced
    // motion) removes the animation for it to listen for.
    var pomoMalpracticeOkay = document.getElementById('pomo-malpractice-okay');
    if (pomoMalpracticeOkay) pomoMalpracticeOkay.addEventListener('click', function () {
      var gate = document.getElementById('pomo-malpractice-gate');
      var clock = document.querySelector('.pomo-clock-wrap');
      if (!gate) return;
      // Persisted server-side (not just this dismiss) so the "nag at most
      // 3 times" budget is genuine across page loads/devices, not reset
      // by a reload — see increment_malpractice_warning_ack in schema.sql.
      // Updated locally too, immediately, so a same-session re-entry into
      // Focus Mode (no reload in between) already reflects it without
      // needing to wait on this request or re-fetch tracker-data.
      if (state.malpractice) state.malpractice.warningAckCount = (state.malpractice.warningAckCount || 0) + 1;
      if (state.student) {
        api('/malpractice-ack', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: state.student.email }) })
          .catch(function () { /* non-critical — see malpractice-ack.js's own comment */ });
      }
      var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      function reveal() {
        gate.hidden = true;
        gate.classList.remove('pomo-malpractice-gate--dismissing');
        if (!clock) return;
        if (reduceMotion) { clock.hidden = false; return; }
        // Starts the clock faded/scaled down, THEN reveals it, THEN (a
        // frame later — see the double-rAF comment on
        // animateHourlyBusyMeter for why one rAF alone can still land in
        // the same paint and skip the transition) removes that class so
        // it transitions up to its normal state — a real fade-in
        // coordinated with the gate's own fade-out just before it, not an
        // instant pop the moment `hidden` flips.
        clock.classList.add('pomo-clock-wrap--revealing');
        clock.hidden = false;
        requestAnimationFrame(function () {
          requestAnimationFrame(function () {
            clock.classList.remove('pomo-clock-wrap--revealing');
          });
        });
      }
      if (reduceMotion) { reveal(); return; }
      gate.classList.add('pomo-malpractice-gate--dismissing');
      setTimeout(reveal, 320);
    });

    // The rename gate (see renderPomoRenameGateHtml) resolves itself via
    // a genuine rename, not a dismiss button — a full renderCalendar()
    // on success, same as the top-of-page rename form (renameForm above)
    // rather than the malpractice Okay handler's own plain-DOM-toggle
    // dance: a rename actually changes state.student.display_name,
    // which is shown in more than just this one gate (the identity line
    // at the top of the page), so everywhere needs to pick up the new
    // name at once — a full re-render is the simplest way to guarantee
    // that, and this is a rare, deliberate one-time action, not a
    // routine reveal worth optimizing the .fade-in replay away for.
    var pomoRenameGateForm = document.getElementById('pomo-rename-gate-form');
    if (pomoRenameGateForm) pomoRenameGateForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var input = document.getElementById('pomo-rename-gate-input');
      var newName = input.value.trim();
      if (!newName) return;
      var btn = pomoRenameGateForm.querySelector('.pomo-btn-primary');
      var label = pomoRenameGateForm.querySelector('.pomo-rename-gate-btn-label');
      // A real, visible loading state — this submit is a genuinely
      // synchronous Claude call now (this gate is only ever shown while
      // needs_rename is true, which routes through rename.js's gated-
      // resolution branch, the one path that still checks inline), so it
      // can take a couple of real seconds, not feel instant. Just
      // disabling the button (the previous behavior) gave no visible
      // sign anything was happening during that wait.
      if (btn) btn.disabled = true;
      if (input) input.disabled = true;
      if (label) label.textContent = 'Checking…';
      api('/rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: state.student.email, display_name: newName }),
      })
        .then(function (updated) {
          state.student.display_name = updated.display_name;
          writeCookie(state.student);
          state.needsRename = false;
          state.pomoRenameGateError = null;
          renderCalendar();
        })
        .catch(function (err) {
          state.pomoRenameGateError = err.message;
          // Updates the visible tries-left count (and, once it hits 0,
          // disables Save — see renderPomoRenameGateHtml) from the same
          // rejection response, so the student sees it change in real
          // time as they use up tries, not just on a later page reload.
          if (err.data && typeof err.data.triesLeft === 'number') {
            state.gateTriesLeft = err.data.triesLeft;
          }
          renderCalendar();
        });
    });

    var prev = document.getElementById('prev-month');
    if (prev) prev.addEventListener('click', function () { loadMonth(shiftMonth(state.month, -1)); });

    var next = document.getElementById('next-month');
    if (next) next.addEventListener('click', function () { loadMonth(shiftMonth(state.month, 1)); });

    var heatPanel = document.getElementById('heatmap-panel');
    if (heatPanel) heatPanel.addEventListener('click', function (e) {
      var c = e.target.closest && e.target.closest('button.heatmap-cell');
      if (c) jumpToChecklistDay(c.dataset.date);
    });

    Array.prototype.forEach.call(document.querySelectorAll('.week-label'), function (el) {
      el.addEventListener('click', function () { toggleWeek(el.closest('.week').dataset.week); });
      el.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleWeek(el.closest('.week').dataset.week); }
      });
    });

    Array.prototype.forEach.call(document.querySelectorAll('.task-row input[type="checkbox"]'), function (cb) {
      cb.addEventListener('change', onTaskToggle);
    });
  }

  function toggleWeek(wk) {
    var el = document.querySelector('.week[data-week="' + wk + '"]');
    if (!el) return;
    var wrap = el.querySelector('.week-body-wrap');
    var label = el.querySelector('.week-label');
    var collapsed = state.collapsedWeeks.has(wk);
    if (collapsed) { state.collapsedWeeks.delete(wk); } else { state.collapsedWeeks.add(wk); }
    wrap.classList.toggle('expanded', collapsed);
    label.setAttribute('aria-expanded', String(collapsed));
  }

  function onTaskToggle(e) {
    var cb = e.target;
    var completed = cb.checked;
    // Never act on a view drawn from the local cache: the server may know
    // something newer (e.g. the same task ticked on another device).
    if (state.stale) { cb.checked = !completed; return; }
    if (isPreviewingOtherBatch()) { cb.checked = !completed; return; }
    var date = cb.dataset.date, subject = cb.dataset.subject, taskText = cb.dataset.task;
    var row = cb.closest('.task-row');

    if (!state.student) {
      cb.checked = !completed;
      pendingTask = { date: date, subject: subject, task_text: taskText, completed: completed };
      renderRegisterForm();
      return;
    }

    row.classList.toggle('done', completed);
    cb.disabled = true;

    api('/complete-task', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: state.student.email, date: date, subject: subject, task_text: taskText, completed: completed }),
    })
      .then(function () {
        var day = state.days.find(function (d) { return d.date === date; });
        var task = day && day.tasks.find(function (t) { return t.subject === subject && t.task_text === taskText; });
        if (task) task.completed = completed;
        cb.disabled = false;
        // Where a "+N mark earned" should appear if this tick raises the
        // plan's marks (see refreshPlanProgress): next to the ticked task.
        lastTickedRow = completed ? row : null;
        refreshSubjectProgress();
        patchHeatmapCell(date);
        patchDayStatus(date);
        patchWeekStatus(date);
        refreshCatchupWarn();
        refreshStreak();
      })
      .catch(function () {
        cb.checked = !completed;
        row.classList.toggle('done', !completed);
        cb.disabled = false;
      });
  }

  // ── Utils ───────────────────────────────────────────────────────────
  function escapeHtml(str) {
    return String(str || '').replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function escapeAttr(str) { return escapeHtml(str).replace(/`/g, '&#96;'); }
  function hashKey(str) {
    var h = 0;
    for (var i = 0; i < str.length; i++) { h = ((h << 5) - h + str.charCodeAt(i)) | 0; }
    return Math.abs(h).toString(36);
  }

  // Recompute immediately on returning to the tab, rather than waiting for
  // the next throttled interval tick — a background tab's timer can be
  // delayed by Chrome's intensive throttling, so without this the display
  // would sit stale (or a finished phase wouldn't advance) until whenever
  // the browser next lets the interval fire. Same event also drives the
  // leaderboard's smart-refresh pause/resume (see startLeaderboardPoll) —
  // stopped while backgrounded since nobody's watching it, caught up with
  // one immediate refresh rather than waiting up to LEADERBOARD_POLL_MS
  // the moment it's visible again.
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && hasPendingPomoClaims()) flushPomoClaims();
    if (!document.hidden && pomo.running) pomoTick();
    if (state.focus) {
      if (document.hidden) stopLeaderboardPoll();
      else { refreshLeaderboard(); startLeaderboardPoll(); }
    } else {
      if (document.hidden) stopLastWeekPoll();
      else { refreshLastWeekChampions(); startLastWeekPoll(); }
    }
  });

  // See sendPomoStoppedBeacon above — tells the server a running Pomodoro
  // actually stopped the moment the tab closes, instead of leaving other
  // students' leaderboard view showing this student as live/recently-seen
  // off a stale timestamp until the original phase would have ended.
  window.addEventListener('pagehide', sendPomoStoppedBeacon);

  // Follower tabs mirror the driving tab (see isPomoFollower). The storage
  // event only fires in OTHER tabs, never the one that wrote.
  window.addEventListener('storage', function (e) {
    if (e.key === POMO_SETTINGS_KEY) { pomoSettings = loadPomoSettings(); return; }
    if (e.key !== POMO_ACTIVE_KEY || !e.newValue || !isPomoFollower()) return;
    try { applyPomoActiveState(JSON.parse(e.newValue)); } catch (er) { /* malformed: keep the current state */ }
  });

  // Phones and iPads can open Focus Mode and its fullscreen view to look
  // around (2026-11-19); only starting a session is desktop-only, see
  // focusStartBlocked().

  init();
  setupScrollEffects();
  setupFocusHistory();
})();
