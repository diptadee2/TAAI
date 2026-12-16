// /team — Discord scheduled-post control page. Vanilla JS, no React/Babel,
// same "build HTML strings, patch the DOM" style as progress.js, since
// this is an internal tool rather than a marketing page. Gated by Netlify
// Identity (same login already powering the blog CMS at /admin),
// requiring the 'admin' role specifically — see requireAdmin in
// netlify/functions/lib/supabase.js for why that's a real role check and
// not just "any logged-in Identity user".
(function () {
  'use strict';

  var API_BASE = '/api';
  // Local-dev-only — mirrors requireAdmin()'s own NETLIFY_DEV-gated
  // bypass in lib/supabase.js. Netlify Identity can never authenticate
  // against localhost (no real domain to issue a JWT for), so without
  // this, `/team` on localhost is permanently stuck on the login gate
  // with a non-functional "Log in" button — the only way to test
  // anything was previously a throwaway script invoking a function
  // handler() directly, never the real page itself. This can't fire on
  // a real deploy — `location.hostname` is never 'localhost' there.
  var DEV_BYPASS = location.hostname === 'localhost';
  var DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var SOURCE_LABELS = {
    custom: 'Custom message (also used for weekly batch schedules)',
    daily_leader: 'Daily: Top Focus Student',
    daily_leaderboard: 'Daily: Top 3',
    weekly_leaderboard: 'Weekly: Top 5 Leaderboard',
    weekly_batch_trend: 'Weekly: Batch Median Trend',
    monthly_consistency: 'Monthly: Most Consistent Student',
    schedule_runout: 'Daily: Schedule running out (team reminder)',
    weekly_schedule_post: 'Weekly: Post the schedule pictures (team reminder)',
    piracy_status: 'Weekly: Piracy takedown status (team)',
  };
  // Sources whose Body is a plain optional intro line with no
  // placeholders at all — unlike LIST_SOURCES (an intro above a computed
  // medal list) or DEFAULT_BODY_BY_SOURCE (a full template sentence with
  // {{name}}/{{hours}}), this source has no per-entry data to interpolate,
  // just one computed number, so Body is either blank or a plain sentence.
  var PLAIN_INTRO_SOURCES = ['weekly_batch_trend'];
  // Sources whose content is a computed ranked list (medals, multiple
  // names) rather than a single-entity sentence — the Body field doesn't
  // apply to these (there's nothing to fill {{name}}/{{hours}} into), only
  // Title works as an override, same as the list already worked for
  // weekly_leaderboard before this was split out into its own set.
  var LIST_SOURCES = ['daily_leaderboard', 'weekly_leaderboard'];
  // Names come from gate-da-subjects.js (window.GATE_DA_SUBJECTS, loaded
  // before this script — see team/index.html), the single source of truth
  // also used by progress.js's CANONICAL_SUBJECTS, so this dropdown can't
  // drift in spelling from the tracker's own subject list. Per-subject
  // emoji (SUBJECT_EMOJI) used to be prefixed onto this value, since a
  // section's chosen subject IS what gets posted verbatim as each task
  // line's prefix on Discord — removed at explicit request ("remove the
  // emojis from the weekly schedule posts"), so SUBJECT_OPTIONS is now
  // just the plain subject names, unchanged from the canonical list.
  var GATE_DA_SUBJECT_NAMES = window.GATE_DA_SUBJECTS || [
    'Linear Algebra', 'Probability', 'Statistics', 'Calculus',
    'Machine Learning', 'AI', 'DBMS', 'Python', 'Data Structures', 'Algorithms',
  ];
  var SUBJECT_OPTIONS = GATE_DA_SUBJECT_NAMES.slice();
  // site_notes.subject/site_lectures.subject use the same kebab-case ids
  // gate-da-free-notes.html's own notes-data.json already defines for its
  // subject tabs (linear-algebra, machine-learning, ...) — derived here by
  // slugifying GATE_DA_SUBJECT_NAMES rather than a second hardcoded list,
  // since every one of those 10 names slugifies to exactly that id already
  // (confirmed by hand against notes-data.json). The server-side mirror
  // (SITE_DATA_SUBJECT_IDS in lib/supabase.js) can't reach this file's
  // window.GATE_DA_SUBJECTS global, so it stays its own hardcoded copy —
  // keep both in sync if the subject list ever changes.
  var SITE_SUBJECT_OPTIONS = GATE_DA_SUBJECT_NAMES.map(function (name) {
    return { id: name.toLowerCase().replace(/\s+/g, '-'), label: name };
  });
  // The resources page splits Machine Learning into two groups (2026-10-15):
  // relabel the GATE one and add the from-scratch course right after it.
  (function () {
    var i = -1;
    SITE_SUBJECT_OPTIONS.forEach(function (o, k) { if (o.id === 'machine-learning') i = k; });
    if (i < 0) return;
    SITE_SUBJECT_OPTIONS[i] = { id: 'machine-learning', label: 'Machine Learning for GATE DA' };
    SITE_SUBJECT_OPTIONS.splice(i + 1, 0, { id: 'machine-learning-scratch', label: 'Complete Machine Learning from scratch' });
  })();

  // Every real site_pricing id that actually maps to a card rendered
  // somewhere on the live public site — COMBOS[]/INDIVIDUAL[] in
  // gate-da-courses.html, plus the test-series page's own 3 pricing
  // rows — hand-transcribed from those files (same unavoidable "can't
  // share a constant across this file boundary" tradeoff already
  // accepted for SITE_DATA_SUBJECT_IDS/COMBO_OWN_ROW_THRESHOLD). Backs
  // the Pricing form's ID field as a dropdown instead of free text (on
  // request, "the ids should be selectable from a dropdown menu") — a
  // non-technical admin can no longer create a typo'd slug that
  // silently never matches any live card. The two Full Course entries
  // spell out their year in the label, since "Full Course" alone
  // doesn't say which of the two cards a new row is even for.
  var SITE_PRICING_ID_GROUPS = [
    { label: 'Bundled courses', options: [
      { id: 'full-course-2028', label: 'Full Course: 2028 (full-course-2028)' },
      { id: 'full-course', label: 'Full Course: 2027 (full-course)' },
      { id: 'maths-ml-bundle', label: 'Mathematics & ML Bundle (maths-ml-bundle)' },
      { id: 'maths-bundle', label: 'Mathematics Bundle (maths-bundle)' },
    ] },
    { label: 'Individual courses', options: [
      { id: 'statistics', label: 'Statistics (statistics)' },
      { id: 'calculus', label: 'Calculus (calculus)' },
      { id: 'linear-algebra', label: 'Linear Algebra (linear-algebra)' },
      { id: 'probability', label: 'Probability (probability)' },
      { id: 'machine-learning', label: 'Machine Learning (machine-learning)' },
      { id: 'python-programming', label: 'Python Programming (python-programming)' },
      { id: 'artificial-intelligence', label: 'Artificial Intelligence, no Logic (artificial-intelligence)' },
    ] },
    { label: 'Test series', options: [
      { id: 'test-series', label: 'GATE DA Test Series (test-series)' },
      { id: 'test-series-quizzes', label: 'Test Series + Weekly Quizzes (test-series-quizzes)' },
      { id: 'weekly-quizzes', label: 'Weekly Quiz Pack (weekly-quizzes)' },
    ] },
  ];

  // Declarative shape for the three Site data sub-tabs (Pricing/Notes/
  // Lectures) — one config object drives the generic list table, the
  // generic create/edit form, and the generic FormData-based payload
  // reader all three share (renderSiteDataList/-Form/readSiteDataPayload
  // below), instead of three near-identical copies of each. Each field:
  // {name, label, type: 'text'|'number'|'url'|'date'|'select', options?,
  // required?, hint?, lockedOnEdit?} — lockedOnEdit disables the input
  // once editing an existing row (only site_pricing.id needs this: it's
  // the real primary key elsewhere on the site, not safe to silently
  // rename out from under every other consumer via this form).
  var SITE_DATA_RESOURCES = {
    pricing: {
      label: 'Pricing',
      endpoint: '/site-pricing',
      idKey: 'id',
      newRow: { id: '', type: 'individual', name: '', price: '', price_old: '', discount: '', discount_reason: '', discount_deadline: '', validity: '', sold_out_date: '', display_order: 0, enroll_url: '' },
      // No `columns` array — Pricing renders as cards (renderPricingGroups/
      // pricingCardHtml), not the generic table renderSiteDataTable uses
      // for Notes/Lectures, so there's nothing here to define columns for.
      // Grouped into labeled sections (renderSiteDataForm) — same
      // .form-section/.form-section-heading pattern the Announcements
      // form already uses for Destination/Content/etc — so a
      // non-technical admin sees "Basic info / Pricing / Enrollment &
      // dates" instead of one long undifferentiated list of 10 fields.
      fields: [
        { name: 'id', label: 'Course', type: 'select', optionGroups: SITE_PRICING_ID_GROUPS, required: true, lockedOnEdit: true, hint: 'Which course/bundle on the live site this row is for: can\'t be changed once created.', section: 'Basic info' },
        { name: 'type', label: 'Type', type: 'select', options: [{ id: 'combo', label: 'Combo/bundle' }, { id: 'individual', label: 'Individual course' }, { id: 'test-series', label: 'Test series' }], required: true, hint: 'Combo/bundle courses show up under "Bundled courses" below; individual subjects under "Individual courses"; test series under "Test series". Drag a card to reorder within its own group.', section: 'Basic info' },
        { name: 'name', label: 'Display name', type: 'text', required: true, section: 'Basic info' },
        { name: 'price', label: 'Price (₹)', type: 'number', section: 'Pricing' },
        { name: 'price_old', label: 'Old price (₹, optional: shown struck through)', type: 'number', section: 'Pricing' },
        { name: 'discount', label: 'Discount label (optional, e.g. "30% OFF")', type: 'text', section: 'Pricing' },
        { name: 'discount_reason', label: 'Discount reason (optional)', type: 'text', section: 'Pricing' },
        { name: 'discount_deadline', label: 'Discount deadline', type: 'date', section: 'Enrollment & dates' },
        { name: 'validity', label: 'Validity', type: 'date', section: 'Enrollment & dates' },
        // LIVE since 2026-09-23 (see CLAUDE.md's "Site data corner"
        // section) — sets the real "Enrol now" button's destination on
        // the live page. Leaving it blank does NOT make the button
        // unclickable/"Coming Soon" for a course that already has its
        // own built-in link in code (gate-da-courses.html's own c.href)
        // — it just falls back to that. Only a course with no built-in
        // link at all (the 2028 preview card, comingSoon-gated in code,
        // no button rendered regardless of this field) reads as
        // "Coming Soon" — that's driven by the card's own code, not by
        // this field being empty.
        { name: 'enroll_url', label: 'Enrol now link (overrides the button: blank keeps the course\'s existing link)', type: 'url', hint: 'The real enrolment URL (e.g. https://learn.taai.live/learn/batch/GATE-2027/content). Live on taai.live immediately.', section: 'Enrollment & dates' },
        // LIVE since 2026-09-23, same cutover — any combo (bundle) can
        // now have a real sold-out cutover date, not just full-course
        // (that restriction was only ever a /team form limit; the live
        // page's own ComboCard has always supported it generically).
        // Individual/test-series rows don't get this field — only
        // ComboCard reads soldOutDate at all, CourseCard has no such
        // concept.
        { name: 'sold_out_date', label: 'Sold-out date (bundled courses only)', type: 'date', showIf: function (row) { return row.type === 'combo'; }, section: 'Enrollment & dates' },
      ],
    },
    notes: {
      label: 'Notes',
      endpoint: '/site-notes',
      idKey: 'id',
      newRow: { subject: SITE_SUBJECT_OPTIONS[0].id, title: '', description: '', file_url: '', posted_on: '' },
      columns: [
        { name: 'subject', label: 'Subject', format: function (r) { return subjectLabel(r.subject); } },
        { name: 'title', label: 'Title' },
        { name: 'posted_on', label: 'Posted on', format: function (r) { return r.posted_on || '—'; } },
      ],
      fields: [
        { name: 'subject', label: 'Subject', type: 'select', options: SITE_SUBJECT_OPTIONS, required: true },
        { name: 'title', label: 'Title', type: 'text' },
        { name: 'description', label: 'Description (optional)', type: 'text' },
        { name: 'file_url', label: 'PDF file URL', type: 'url', hint: 'A direct link to the downloadable PDF.' },
        { name: 'posted_on', label: 'Posted on', type: 'date' },
        { name: 'show_date', label: 'Show the date on the site', type: 'select', defaultValue: 'yes', options: [{ id: 'yes', label: 'Yes, show it' }, { id: 'no', label: 'No, hide it' }], hint: 'Hide it on older videos or notes so the page doesn\'t look dated. The date is still kept for sorting.' },
      ],
    },
    lectures: {
      label: 'Lectures',
      endpoint: '/site-lectures',
      idKey: 'id',
      newRow: { subject: SITE_SUBJECT_OPTIONS[0].id, section: 'lecture', lecture_number: '', title: '', youtube_url: '', slides_url: '', posted_on: '' },
      columns: [
        { name: 'subject', label: 'Subject', format: function (r) { return subjectLabel(r.subject); } },
        { name: 'lecture_number', label: '#' },
        { name: 'title', label: 'Title' },
        { name: 'posted_on', label: 'Posted on', format: function (r) { return r.posted_on || '—'; } },
      ],
      fields: [
        { name: 'subject', label: 'Subject', type: 'select', options: SITE_SUBJECT_OPTIONS, required: true },
        { name: 'section', label: 'Shows under', type: 'select', options: [{ id: 'lecture', label: 'Lectures' }, { id: 'practice', label: 'Practice (e.g. most expected questions)' }] },
        { name: 'lecture_number', label: 'Lecture #', type: 'number' },
        { name: 'title', label: 'Title', type: 'text' },
        { name: 'youtube_url', label: 'YouTube URL', type: 'url' },
        { name: 'slides_url', label: 'Slides URL (optional)', type: 'url' },
        { name: 'posted_on', label: 'Posted on', type: 'date', hint: 'Filled in from YouTube: the day the video went public. Changing the video link updates it too. A date you type yourself is kept. If YouTube can\'t be reached it stays blank: type it in or save again later.' },
        { name: 'show_date', label: 'Show the date on the site', type: 'select', defaultValue: 'yes', options: [{ id: 'yes', label: 'Yes, show it' }, { id: 'no', label: 'No, hide it' }], hint: 'Hide it on older videos or notes so the page doesn\'t look dated. The date is still kept for sorting.' },
      ],
    },
  };

  function subjectLabel(id) {
    var match = SITE_SUBJECT_OPTIONS.filter(function (s) { return s.id === id; })[0];
    return match ? match.label : id;
  }
  var SCHEDULE_LABELS = { once: 'Once', daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly' };
  // The exact same fallback text resolveScheduledPostEmbed() in
  // lib/supabase.js uses when body is blank — shown pre-filled in the Body
  // box for a new/never-edited post of these two sources, so someone
  // editing it starts from the real current wording instead of an empty
  // box (and has to go dig up what the default even says). Only applies
  // to the single-entity sources — the ranked-list ones (daily_leaderboard,
  // weekly_leaderboard) have no equivalent "default sentence" to show,
  // blank there just means "no intro line," which is itself a valid,
  // common choice. Keep these two strings in sync with lib/supabase.js by
  // hand if that wording ever changes.
  var DEFAULT_BODY_BY_SOURCE = {
    daily_leader: '**{{name}}** logged the most focus time yesterday: **{{hours}}**!',
    monthly_consistency: '**{{name}}** was the most consistent student this month: a **typical day of {{hours}}** of focused study, day after day, all month long.',
  };

  // Direct feedback on a real screenshot: a built-in source's Title box
  // showed completely blank, with no hint anywhere in the box itself that
  // a real default title exists and is what's actually posting right now
  // — only the Body field had this treatment (see DEFAULT_BODY_BY_SOURCE
  // above), and only for 2 of the 5 built-in sources. These 4 are the
  // exact same literal strings resolveScheduledPostEmbed() in
  // lib/supabase.js falls back to (`row.title || '...'`) — keep both
  // copies in sync by hand if that wording ever changes, same maintenance
  // burden DEFAULT_BODY_BY_SOURCE already has. monthly_consistency is
  // deliberately NOT here — its real default title bakes in the CURRENT
  // month's name (`Most Consistent Student — ${label}`), so prefilling a
  // literal value would freeze a future month's post to whatever month
  // happened to be current when someone last saved without noticing —
  // see monthlyConsistencyTitlePlaceholder below for how that one's
  // handled instead (a placeholder, never a real saved value).
  var DEFAULT_TITLE_BY_SOURCE = {
    daily_leader: '🏆 Yesterday\'s Top Focus Session',
    daily_leaderboard: '🏆 Yesterday\'s Top 3',
    weekly_leaderboard: '📅 Weekly Top 5 Leaderboard',
    weekly_batch_trend: '📊 Weekly Batch Trend',
  };

  // A client-side approximation of previousMonthIST()/monthLabel() in
  // lib/supabase.js — good enough for a placeholder PREVIEW (the real
  // computation still only ever happens server-side, at actual post time),
  // not meant to be authoritative. Uses the browser's own local clock
  // rather than round-tripping to the server just to preview a label.
  function previousMonthLabelApprox() {
    var now = new Date();
    var d = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    return d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  }

  // Exactly which {{tokens}} are valid for the currently-selected Source —
  // drives the click-to-insert chips above the Body textarea (see
  // placeholderChipsHtml/bindEvents' .js-insert-placeholder handler).
  // Direct ask: someone non-technical needs to be able to make a small
  // wording change without knowing this curly-brace syntax exists, let
  // alone typing it correctly by hand (a single typo like {{Name}} or
  // {{ name }} just renders literally instead of being replaced — there's
  // no validation catching that server-side). Single-entity sources get
  // {{name}}/{{hours}}; ranked-list sources get one pair per position, up
  // to however many the real post shows (3 for daily, 5 for weekly); every
  // other source (custom, plain-intro) gets none, since neither has any
  // per-entry data to interpolate at all.
  function placeholdersForSource(source) {
    if (LIST_SOURCES.indexOf(source) !== -1) {
      var count = source === 'weekly_leaderboard' ? 5 : 3;
      var ordinals = ['1st', '2nd', '3rd', '4th', '5th'];
      var out = [];
      for (var i = 0; i < count; i++) {
        var suffix = i === 0 ? '' : String(i + 1);
        out.push({ token: '{{name' + suffix + '}}', desc: ordinals[i] + ' place\'s name' });
        out.push({ token: '{{hours' + suffix + '}}', desc: ordinals[i] + ' place\'s hours' });
      }
      return out;
    }
    if (PLAIN_INTRO_SOURCES.indexOf(source) !== -1 || source === 'custom') return [];
    return [{ token: '{{name}}', desc: 'their name' }, { token: '{{hours}}', desc: 'their hours' }];
  }

  function placeholderChipsHtml(source) {
    var placeholders = placeholdersForSource(source);
    if (!placeholders.length) return '';
    return '<div class="placeholder-chips">' +
      '<span class="placeholder-chips-label">Click to insert:</span> ' +
      placeholders.map(function (ph) {
        return '<button type="button" class="chip js-insert-placeholder" data-token="' + escapeHtml(ph.token) + '" title="Inserts ' + escapeHtml(ph.token) + ': ' + escapeHtml(ph.desc) + '">' + escapeHtml(ph.token) + '</button>';
      }).join('') +
    '</div>';
  }

  var state = {
    authorized: false,
    access: null, // /team permissions (team-access.js): { me, sections, ready, people }
    accessUi: { email: '', msg: null, msgType: null, busy: false },
    posts: [],
    editing: null, // the post object being edited, or {} for a new one, or null when the form is closed
    preview: null, // { loading } | { embed } | { embed: null, reason } | { error } | null (not yet previewed)
    testStatus: null, // { loading } | { posted: true } | { posted: false, reason } | { error } | null
    showReference: false,
    showBuiltIn: null, // null = automatic: open when there are no custom posts, else collapsed (see renderPostList)
    renamingWebhook: null, // webhook_url of the channel group currently showing a rename input, or null
    renameStatus: null, // { webhookUrl, saving } | { webhookUrl, error } | null
    tab: 'announcements', // 'announcements' | 'students' — mutually exclusive views, not stacked panels
    dayCard: { batch: 'D', which: 'today', theme: 'auto', date: '', months: {}, loading: false, error: null }, // Day card tab (2026-10-09)
    offerPoster: { which: 'today', mode: 'auto', pricing: null, cutoff: null, loading: false, error: null }, // Offer poster tab (2026-10-18; challenge mode 2026-10-19)
    clubWinner: { loaded: false, loading: false, form: null, saving: false, msg: null, msgType: null, updatedAt: null }, // 2 AM Club winner popup (2026-11-18)
    clubRunners: { loaded: false, loading: false, form: null, saving: false, msg: null, msgType: null }, // 2nd and 3rd place popup (2026-11-19)
    clubArchive: { loaded: false, loading: false, people: [], msg: null, msgType: null, form: null, busy: false, importing: false, importLog: [] }, // private entries archive (2026-12-03)
    students: null, // null = not loaded yet; array once fetched
    studentsLoading: false,
    studentsError: null,
    studentSort: { key: 'total_minutes', dir: 'desc' },
    studentSummary: null,
    studentFilters: { search: '', inactive: '', active: '', minScore: '', joinedFrom: '', joinedTo: '', rankers: '', minStreak: '', flaggedOnly: false, batch: '' }, // active: '' | '7' | '14' | '30' (active within the last N days) // batch: '' | 'C' | 'D'; inactive: '' | '3' | '7' | '14' | '30' | 'never'
    noteSaving: {}, // email -> 'saving' | 'saved' | 'error', transient per-row save feedback
    todo: { month: null, who: 'me', data: null, loaded: false, loading: false, error: null, msg: null, msgType: null, form: null, dayOpen: null, busy: false, peopleOpen: false }, // To-dos (2026-12-10)
    studentsShown: 50, // how many rows of the filtered list are rendered (see STUDENTS_PAGE)
    studentsViewKey: '', // filters+sort last rendered; a change resets studentsShown
    clearBlockStatus: {}, // email -> 'saving' | 'error', transient status for the gate_escalated Clear block/Rename actions
    // Pricing/Notes/Lectures are three independent lists under one Site
    // data tab — rows/editing are keyed by resource type (see
    // SITE_DATA_RESOURCES) rather than three near-identical flat state
    // shapes, same "one config, generic renderer" discipline the resource
    // config object itself follows.
    siteData: {
      subTab: 'pricing', // 'pricing' | 'notes' | 'lectures'
      rows: { pricing: null, notes: null, lectures: null }, // null = not loaded yet
      loading: { pricing: false, notes: false, lectures: false },
      error: { pricing: null, notes: null, lectures: null },
      editing: null, // { type, row } | null
      saving: false,
    },
    // LMS price sync panel on Site data > Pricing (see lib/lms-price-sync.js)
    lmsSync: { data: null, loading: false, checking: false, error: null },
    // Resources page counters on Site data > Notes / Lectures (team-resource-stats.js, 2026-11-08)
    resourceStats: { data: null, loading: false, error: null },
    // A 4th Site data sub-tab (subTab: 'settings') alongside Pricing/Notes/
    // Lectures, but deliberately its own small state/functions rather than
    // shoehorned into SITE_DATA_RESOURCES' generic list-of-rows machinery
    // — there's exactly one settings row, no create/delete, just toggles.
    siteSettings: {
      loaded: false,
      loading: false,
      saving: false,
      error: null,
      hideFinancialAssistance: false,
      scheduleRunout: [],
      runoutSaving: null,
      miniFlt: null, mfltSaving: false, mfltMsg: null, mfltError: null,
      topStrip: null, stripSaving: false, stripMsg: null, stripError: null,
    },
    // Site data > Challenge (2026-10-18): "100 pe 100% off" registrations
    // and the registration cutoff date.
    lastInGroup: {},
    sched: { batch: 'C', info: null, loading: false, error: null, text: '', result: null, checkedText: null, busy: false, msg: null },
    challenge: { loaded: false, loading: false, saving: false, error: null, rows: [], cutoff: null, open: true, msg: null, q: '' },
    // Competitor YouTube monitor (2026-11-24).
    comp: { loaded: false, loading: false, error: null, data: null, period: 3, sort: 'subs', sortDir: -1, vsort: 'views', vchannel: 'all', vkind: 'all', vq: '', vlimit: 40, busy: false, msg: null, msgType: 'ok', view: 'youtube', ideas: {}, ideasBusy: false, ideasErr: null, bestKind: 'video' },
    // Competitor website watcher (2026-11-25), Competitors > Websites.
    web: { loaded: false, loading: false, error: null, data: null, busy: false, msg: null, msgType: 'ok', comp: 'all', kind: 'all', open: {}, details: {}, limit: 60 },
    // Piracy takedown log + notice generator (2026-11-12).
    piracy: { loaded: false, loading: false, error: null, msg: null, rows: [], signature: null, sub: 'home', filter: 'all', q: '', checking: false, saving: false, sigSaving: false, draft: null, candidates: [], candidatesReady: false, runs: [], terms: null, termsSaving: false, foundFilter: 'new',
      ev: { loaded: false, loading: false, error: null, files: [], reports: [], reportsReady: false, unfiled: [], view: 'report', q: '', fetchedAt: 0, open: {},
        checksByKey: {}, checksReady: true, queue: [], queueReady: true, captures: [], capturesReady: false, driveReady: false,
        f: { from: '', to: '', live: 'all', kind: 'all', missing: false }, busy: null, progress: '', msg: null, err: null, verify: null, upload: { open: false } },
      rec: { loaded: false, loading: false, error: null, data: null, view: 'cases', q: '', fetchedAt: 0, open: {} },
      audit: { loaded: false, loading: false, error: null, ready: true, rows: [], verify: null, more: false, q: '' },
      net: { loaded: false, loading: false, error: null, ready: true, graph: null, sel: null, show: 'linked', layout: null, color: 'act', focus: null, depth: 1, picked: {}, until: null, money: false, pickMode: false },
      pool: { loaded: false, loading: false, ready: true, error: null, networks: [], drafts: [], suggestions: [], open: {}, sim: {}, addTo: null, creating: false },
      radar: { loaded: false, loading: false, error: null, data: null, outcome: 'all', reportOpen: false, reportLimit: 60, changesLimit: 30 },
      sel: {}, noticeMode: 'takedown', draftId: null, draftNet: null, draftSavedAt: null, legal: null, legalId: null, legalNet: null },
    msg: null,
    msgType: null,
  };

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function api(path, opts) {
    opts = opts || {};
    var user = window.netlifyIdentity && window.netlifyIdentity.currentUser();
    var tokenPromise = user ? user.jwt() : Promise.resolve(null);
    return tokenPromise.then(function (token) {
      var headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
      if (token) headers.Authorization = 'Bearer ' + token;
      return fetch(API_BASE + path, Object.assign({}, opts, { headers: headers }));
    }).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok) throw new Error(data.error || ('request failed (' + res.status + ')'));
        return data;
      });
    });
  }

  function loadPosts() {
    return api('/team-posts').then(function (data) {
      state.posts = data.posts || [];
      render();
    }).catch(function (err) {
      state.msg = 'Could not load posts: ' + err.message;
      state.msgType = 'error';
      render();
    });
  }

  function formatNextFire(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    return d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) + ' IST';
  }

  // isFirst/isLast are about position within this post's own channel
  // group (see renderPostGroups' dispatch-order sort), not the flat post
  // list — the up/down buttons only ever reorder posts that share a
  // destination, since dispatch_order otherwise has no visible effect
  // (two posts going to different channels never interleave with each
  // other from a viewer's perspective either way).
  // Shows exactly what's currently configured — the raw, literal text
  // (placeholders and markdown shown as-typed, not resolved) — right in
  // the list, so checking current wording no longer requires opening Edit
  // first. Direct ask: "everything should have the current... syntax in
  // the body" visible. A 'custom' post's real content can live in
  // `sections` instead of `body` (a weekly schedule has no body text at
  // all) — summarized as a day/topic count in that case rather than
  // showing blank with no explanation.
  function bodySnippetText(p) {
    if (p.body) return p.body;
    if (p.source === 'custom') {
      var sections = Array.isArray(p.sections) ? p.sections : [];
      var dayCount = sections.reduce(function (n, s) { return n + (Array.isArray(s.rows) ? s.rows.length : 0); }, 0);
      if (dayCount) return '(no body text: ' + sections.length + ' section(s), ' + dayCount + ' day row(s) below)';
      return '(empty: click Edit to add text)';
    }
    if (DEFAULT_BODY_BY_SOURCE[p.source]) return '(using the default wording) ' + DEFAULT_BODY_BY_SOURCE[p.source];
    return '(no intro line: just the computed number/list)';
  }
  function renderPostRow(p, isFirst, isLast) {
    var isBuiltIn = p.source !== 'custom';
    var tagHtml = isBuiltIn
      ? '<span class="tag tag-builtin">' + escapeHtml(SOURCE_LABELS[p.source] || p.source) + '</span>'
      : '<span class="tag tag-custom">Custom</span>';
    var title = p.title || (isBuiltIn ? SOURCE_LABELS[p.source] : '(untitled)');
    var scheduleDesc = SCHEDULE_LABELS[p.schedule_type] + ' at ' + escapeHtml(p.schedule_time) + ' IST';
    if (p.schedule_type === 'weekly') scheduleDesc = DAY_NAMES[p.schedule_day_of_week] + 's, ' + scheduleDesc;
    if (p.schedule_type === 'monthly') scheduleDesc = 'Day ' + p.schedule_day_of_month + ' of month, ' + scheduleDesc;
    if (p.schedule_type === 'once') scheduleDesc = p.schedule_date + ' at ' + escapeHtml(p.schedule_time) + ' IST';
    var bodySnippet = bodySnippetText(p);
    var truncated = bodySnippet.length > 160 ? bodySnippet.slice(0, 160) + '…' : bodySnippet;

    // A built-in post with no custom title would show its source name twice
    // (as the title and as the tag), so its tag just says Built-in.
    if (isBuiltIn && !p.title) tagHtml = '<span class="tag tag-builtin">Built-in</span>';
    // Card layout (2026-10-01, direct request: "in the form of cards like
    // the product page"), reusing the Site data > Pricing card styling
    // (.pricing-card*) so both tabs share one visual language. The next send
    // time takes the spot the price has on a course card. ◀/▶ replace the
    // old ▲/▼ since cards read left to right; same movePost behavior.
    var statusHtml = p.enabled
      ? '<span class="pricing-status pricing-status-live">● Active</span>'
      : '<span class="pricing-status pricing-status-soon">Paused</span>';
    var extras = [];
    if (p.tag_everyone) extras.push('📣 @everyone');
    if (p.extra_mentions) extras.push(escapeHtml(p.extra_mentions));
    return (
      '<div class="pricing-card post-card' + (p.enabled ? '' : ' post-card--paused') + '" data-id="' + p.id + '">' +
        '<div class="pricing-card-head">' +
          '<div class="post-card-titlewrap"><div class="pricing-card-name">' + escapeHtml(title) + '</div>' +
            '<div class="post-card-tags">' + tagHtml + '</div></div>' +
          statusHtml +
        '</div>' +
        '<div class="post-card-next"><span class="post-card-next-label">Next send</span>' +
          '<span class="post-card-next-time">' + (p.enabled ? escapeHtml(formatNextFire(p.next_fire_at)) : 'Paused') + '</span></div>' +
        '<div class="pricing-card-meta"><div><b>Schedule</b> ' + scheduleDesc + '</div>' +
          (extras.length ? '<div><b>Mentions</b> ' + extras.join(' · ') + '</div>' : '') +
        '</div>' +
        '<div class="post-body-snippet" title="' + escapeHtml(bodySnippet) + '">' + escapeHtml(truncated) + '</div>' +
        '<div class="pricing-card-actions">' +
          '<button class="btn btn-small js-edit" data-id="' + p.id + '">Edit</button>' +
          '<button class="btn btn-small js-toggle" data-id="' + p.id + '">' + (p.enabled ? 'Pause' : 'Resume') + '</button>' +
          '<button class="btn btn-small btn-danger js-delete" data-id="' + p.id + '">Delete</button>' +
          '<span class="post-card-order">' +
            '<button class="btn-order js-move-up" data-id="' + p.id + '" title="Send earlier than the card before it, when both are due at the same time"' + (isFirst ? ' disabled' : '') + '>◀</button>' +
            '<button class="btn-order js-move-down" data-id="' + p.id + '" title="Send later than the card after it, when both are due at the same time"' + (isLast ? ' disabled' : '') + '>▶</button>' +
          '</span>' +
        '</div>' +
      '</div>'
    );
  }

  // Same tiebreak discord-dispatch.js's own query uses (dispatch_order,
  // then created_at) — so a group's on-screen order always matches the
  // order posts sharing a fire time would actually go out in, which is
  // the whole point of showing the up/down buttons at all.
  function sortByDispatchOrder(rows) {
    return rows.slice().sort(function (a, b) {
      var orderDiff = (a.dispatch_order || 0) - (b.dispatch_order || 0);
      if (orderDiff !== 0) return orderDiff;
      return (a.created_at || '').localeCompare(b.created_at || '');
    });
  }

  // Distinct webhooks already used by an existing post, newest first —
  // powers the "Load a saved channel" dropdown so a new/edited post can
  // reuse one without retyping/repasting the URL.
  // A Telegram row's webhook_url actually holds its bot's API token, which
  // can be shared across several different chats — unlike a Discord
  // webhook URL, which is already channel-specific by itself. So "the
  // same channel" for grouping/dedup purposes means webhook_url alone for
  // Discord, but webhook_url + telegram_chat_id together for Telegram.
  function channelKey(post) {
    return post.platform === 'telegram' ? 'telegram|' + post.webhook_url + '|' + post.telegram_chat_id : (post.webhook_url || '');
  }

  function getKnownChannels() {
    var seen = {};
    var list = [];
    state.posts.forEach(function (post) {
      var key = channelKey(post);
      if (!key || seen[key]) return;
      seen[key] = true;
      list.push({ key: key, webhook_url: post.webhook_url, channel_name: post.channel_name || null, platform: post.platform || 'discord', telegram_chat_id: post.telegram_chat_id || null });
    });
    return list;
  }

  function channelSelectLabel(c) {
    var tail = c.channel_name || ('…' + c.webhook_url.slice(-10));
    return c.platform === 'telegram' ? '📨 ' + tail : tail;
  }

  // Real gap, direct feedback: this never showed which channel a post
  // ALREADY uses when opened for Edit — always defaulted to "-- Enter a
  // new webhook below --" even when the post's own webhook/chat exactly
  // matches a channel already in the list, same "empty box that should
  // show what's actually there" issue Title/Body just got fixed for.
  // `p` is optional — the "+ New post" flow calls this with nothing, and
  // an unmatched channel (its own key not found among getKnownChannels,
  // e.g. a genuinely new webhook nobody's saved yet) correctly falls back
  // to the same "-- Enter a new webhook --" as before, not a false match.
  function renderChannelSelect(p) {
    var known = getKnownChannels();
    if (!known.length) return '';
    var currentKey = p ? channelKey(p) : '';
    var options = known.map(function (c, i) {
      return '<option value="' + i + '"' + (currentKey && c.key === currentKey ? ' selected' : '') + '>' + escapeHtml(channelSelectLabel(c)) + '</option>';
    }).join('');
    return (
      '<div class="field"><label>Load a saved channel</label>' +
        '<select id="f-channel-select"><option value="">-- Enter a new webhook below --</option>' + options + '</select>' +
        '<div class="field-hint">Fills in the channel name and webhook URL from a post you\'ve already set up: still editable below.</div>' +
      '</div>'
    );
  }

  // Groups the flat post list by channel (falling back to a shortened
  // webhook tail for an unlabeled one) so it's obvious at a glance which
  // Discord channel each post is going to, instead of one undifferentiated
  // list — matters once there's more than one real channel in use.
  // Alphabetical group order, so it's stable across reloads rather than
  // shuffling with next_fire_at.
  // Grouped by webhook_url (the actual channel identity — a post's
  // channel_name is just a display label, and two posts can only ever be
  // "the same channel" if they post to the same place), not by the label
  // text itself — so renaming a channel can unambiguously mean "every
  // post whose webhook_url matches this group", not "every post whose
  // label happened to match the old text" (which breaks if a row was
  // ever left unlabeled or mislabeled).
  function renderPostGroups(posts) {
    if (!posts.length) return '<div class="empty">Nothing here yet.</div>';

    var groups = {};
    var keys = [];
    posts.forEach(function (p) {
      var key = channelKey(p) || '(no destination set)';
      if (!groups[key]) { groups[key] = []; keys.push(key); }
      groups[key].push(p);
    });
    keys.sort(function (a, b) {
      return groupLabel(groups[a]).localeCompare(groupLabel(groups[b]));
    });

    return keys.map(function (key) {
      var rows = sortByDispatchOrder(groups[key]);
      var label = groupLabel(rows);
      var isTelegram = rows[0].platform === 'telegram';
      var isRenaming = state.renamingWebhook === key;
      var headingHtml = isRenaming
        ? (
          '<input type="text" id="rename-input" class="rename-input" value="' + escapeHtml(label) + '">' +
          '<button type="button" class="btn btn-small btn-primary js-rename-save" data-webhook="' + escapeHtml(key) + '">Save</button>' +
          '<button type="button" class="btn btn-small js-rename-cancel">Cancel</button>'
        )
        : (
          (isTelegram ? '📨 ' : '') + escapeHtml(label) + ' <span class="channel-group-count">(' + rows.length + ')</span>' +
          '<button type="button" class="btn btn-small js-rename-start" data-webhook="' + escapeHtml(key) + '" title="Rename this channel everywhere it\'s used">✎</button>'
        );
      return (
        '<div class="card channel-group">' +
          '<div class="channel-group-heading">' + headingHtml + '</div>' +
          (state.renameStatus && state.renameStatus.webhookUrl === key ? renderRenameStatus() : '') +
          '<div class="pricing-cards post-cards">' + rows.map(function (p, i) { return renderPostRow(p, i === 0, i === rows.length - 1); }).join('') + '</div>' +
        '</div>'
      );
    }).join('');
  }

  function groupLabel(rows) {
    var named = rows.filter(function (p) { return p.channel_name; })[0];
    if (named) return named.channel_name;
    var first = rows[0] || {};
    // A Telegram row's webhook_url is its bot's token, not a meaningful
    // per-channel identifier the way a Discord webhook URL's tail is —
    // telegram_chat_id is the actual destination, so that's what an
    // unlabeled Telegram group falls back to showing instead.
    if (first.platform === 'telegram') return first.telegram_chat_id ? '(unlabeled: ' + first.telegram_chat_id + ')' : '(no chat id set)';
    return first.webhook_url ? '(unlabeled: …' + first.webhook_url.slice(-10) + ')' : '(no channel set)';
  }

  function renderRenameStatus() {
    var s = state.renameStatus;
    if (s.saving) return '<div class="field-hint" style="padding:0 0 8px;">Renaming across ' + s.count + ' post(s)…</div>';
    if (s.error) return '<div class="msg msg-error" style="margin:0 0 10px;">' + escapeHtml(s.error) + '</div>';
    return '';
  }

  // Custom posts are the ones actually edited week to week (a schedule
  // post, a one-off announcement); the built-in daily/weekly/monthly
  // leaderboards are "set once, leave alone" by comparison — surfacing
  // both with equal weight meant re-scanning past three untouched rows
  // every time to find the one that actually needed attention. Custom
  // posts get top billing; the recurring ones collapse into their own
  // toggle, closed by default, same pattern as the syntax reference panel.
  function renderPostList() {
    if (!state.posts.length) return '<div class="empty">No scheduled posts yet.</div>';

    var customPosts = state.posts.filter(function (p) { return p.source === 'custom'; });
    var builtInPosts = state.posts.filter(function (p) { return p.source !== 'custom'; });

    // A weekly batch schedule IS a custom post (source: 'custom') with its
    // "Extra sections" table filled in — there's no separate "schedule"
    // concept anywhere in the data model. Reported directly as hard to
    // find: with zero custom posts saved, this section used to render as
    // a bare heading + "Nothing here yet.", no hint that this is where a
    // next-week schedule actually gets created, or that the single global
    // "+ New post" button (elsewhere on the page) is what to click. This
    // button is a second, section-local entry point to the exact same
    // flow (see startNewPost), always visible here regardless of whether
    // state.editing is already open, specifically so it's discoverable
    // from this heading without having to already know to scroll up.
    var customHtml =
      '<div class="post-list-heading-row">' +
        '<h3 class="post-list-heading">Custom announcements</h3>' +
        '<button type="button" class="btn btn-small" id="new-custom-btn">+ New announcement / schedule</button>' +
      '</div>' +
      '<div class="field-hint" style="margin-bottom:10px;">A weekly batch schedule is a Custom message with its "Extra sections" filled in below: pick a Subject and fill in one Date/Topic/Duration row per class.</div>' +
      (customPosts.length ? renderPostGroups(customPosts)
        : '<div class="empty">No announcements or schedules yet: click "+ New announcement / schedule" above to add next week\'s.</div>');

    // With no custom posts, the automatic ones are all there is, so show them
    // instead of an empty-looking page (2026-10-22). The toggle still works.
    var showBuiltIn = state.showBuiltIn === null ? !customPosts.length : state.showBuiltIn;
    var builtInHtml = builtInPosts.length
      ? (
        '<button type="button" class="btn" id="builtin-toggle" style="margin:20px 0 12px;">' +
          (showBuiltIn ? 'Hide' : 'Show') + ' recurring leaderboards (' + builtInPosts.length + ')' +
        '</button>' +
        (showBuiltIn ? renderPostGroups(builtInPosts) : '')
      )
      : '';

    return renderComingUp() + customHtml + builtInHtml;
  }

  // "Coming up": the next few sends across every channel, so "what goes out
  // next, and where" is answered without opening each card (2026-10-22).
  function renderComingUp() {
    var upcoming = state.posts
      .filter(function (p) { return p.enabled && p.next_fire_at; })
      .sort(function (a, b) { return new Date(a.next_fire_at) - new Date(b.next_fire_at); })
      .slice(0, 4);
    var paused = state.posts.filter(function (p) { return !p.enabled; }).length;
    if (!upcoming.length && !paused) return '';
    var items = upcoming.map(function (p) {
      var title = p.title || SOURCE_LABELS[p.source] || p.source;
      var channel = p.channel_name || (p.platform === 'telegram' ? 'Telegram' : 'Discord');
      return '<li><span class="coming-when">' + escapeHtml(formatNextFire(p.next_fire_at)) + '</span>' +
        '<span class="coming-what">' + escapeHtml(title) + '</span><span class="coming-where">' + escapeHtml(channel) + '</span></li>';
    }).join('');
    return '<div class="coming-up"><div class="coming-up-head"><b>Coming up</b>' +
      (paused ? '<span class="field-hint">' + paused + ' paused</span>' : '') + '</div>' +
      (items ? '<ul>' + items + '</ul>' : '<div class="field-hint">Nothing scheduled.</div>') + '</div>';
  }

  function colorToHex(color) {
    return '#' + (Number.isFinite(color) ? color : 0x8b5cf6).toString(16).padStart(6, '0');
  }

  // Converts a day-rows table (what someone actually fills in) into the
  // A repeatable list of {title, day-rows} sections, only shown for
  // source: 'custom'. Unlike the first version of this feature, rows are
  // now the actual persisted data (real `<input type="date">` values, not
  // free text) — needed so the final post can be sorted chronologically
  // and show each date's weekday, which isn't reliably possible from an
  // arbitrary typed string like "Jun 15" (could be "15th June", "6/15",
  // anything). resolveScheduledPostEmbed() in lib/supabase.js merges
  // every section's rows into one date-grouped list (see its comment for
  // why — subjects are labels on each day's line, not separate headings
  // anymore: "the order of mention of everything should be date wise").
  // Each section's content is a Date/Topic/Duration table (matching how
  // the source spreadsheet is already laid out) rather than a free-text
  // box, so someone filling this in doesn't need to know Discord markdown
  // syntax. Keep the "Subject" label short — it repeats on every one of
  // that subject's lines in the final date-grouped post now, not shown
  // once as a heading.
  // Builds the Subject <select>'s options, always including the current
  // value even if it isn't one of SUBJECT_OPTIONS (a blank first row, or
  // free text saved before this became a dropdown) — so opening an
  // existing post never silently swaps its subject to something else on
  // save.
  function subjectOptionsHtml(current) {
    var options = SUBJECT_OPTIONS.slice();
    if (current && options.indexOf(current) === -1) options.unshift(current);
    var placeholder = '<option value=""' + (current ? '' : ' selected') + '>-- choose a subject --</option>';
    return placeholder + options.map(function (name) {
      return '<option value="' + escapeHtml(name) + '"' + (name === current ? ' selected' : '') + '>' + escapeHtml(name) + '</option>';
    }).join('');
  }

  function renderSectionsEditor(p) {
    if (p.source !== 'custom') return '';
    var sections = Array.isArray(p.sections) ? p.sections : [];
    var sectionsHtml = sections.map(function (s, si) {
      var dayRows = Array.isArray(s.rows) && s.rows.length ? s.rows : [{ date: '', task: '', time: '' }];
      var dayRowsHtml = dayRows.map(function (r, ri) {
        return (
          '<tr class="day-row">' +
            '<td><input type="date" class="js-day-date" value="' + escapeHtml(r.date) + '"></td>' +
            '<td><input type="text" class="js-day-task" placeholder="Topic"  value="' + escapeHtml(r.task) + '"></td>' +
            '<td><input type="text" class="js-day-time" placeholder="1h25m" value="' + escapeHtml(r.time) + '"></td>' +
            '<td><button type="button" class="btn btn-small btn-danger js-day-remove" data-section-index="' + si + '" data-row-index="' + ri + '">×</button></td>' +
          '</tr>'
        );
      }).join('');
      return (
        '<div class="section-row" data-index="' + si + '">' +
          '<div class="field"><label>Subject</label><select class="js-section-title">' + subjectOptionsHtml(s.title) + '</select></div>' +
          '<table class="day-table"><thead><tr><th>Date</th><th>Topic</th><th>Duration</th><th></th></tr></thead>' +
          '<tbody>' + dayRowsHtml + '</tbody></table>' +
          '<div style="display:flex;gap:8px;margin-top:8px;">' +
            '<button type="button" class="btn btn-small js-day-add" data-section-index="' + si + '">+ Add day</button>' +
            '<button type="button" class="btn btn-small btn-danger js-section-remove" data-index="' + si + '">Remove section</button>' +
          '</div>' +
        '</div>'
      );
    }).join('');
    return (
      '<div class="form-section">' +
        '<div class="form-section-heading">Extra sections (optional)</div>' +
        '<div class="field-hint" style="margin-bottom:10px;">Pick a Subject from the dropdown, then fill in one row per day; leave Duration blank for entries like a quiz that has none. All sections merge into one date-ordered list in the final post, not shown subject-by-subject.</div>' +
        '<div id="sections-list">' + sectionsHtml + '</div>' +
        '<button type="button" class="btn btn-small" id="f-add-section">+ Add section</button>' +
      '</div>'
    );
  }

  function renderForm(p) {
    var isNew = !p.id;
    var source = p.source || 'custom';
    // Built-in (auto leaderboard) posts: their message content and what data
    // they fetch are managed by the developers, not from /team (direct
    // request 2026-10-01: "editing the text body or the fetch functions ...
    // be removed, the dev can do it" - things should be simple for
    // non-technical people). Channel, mentions, schedule, enable/pause and
    // delete stay editable. readFormPayload sends the stored content back
    // unchanged for these, since a save replaces the whole row.
    var lockedContent = !isNew && source !== 'custom';
    var scheduleType = p.schedule_type || 'daily';

    var scheduleOptions = Object.keys(SCHEDULE_LABELS).map(function (key) {
      return '<option value="' + key + '"' + (key === scheduleType ? ' selected' : '') + '>' + SCHEDULE_LABELS[key] + '</option>';
    }).join('');

    var dayOfWeekOptions = DAY_NAMES.map(function (name, i) {
      return '<option value="' + i + '"' + (p.schedule_day_of_week === i ? ' selected' : '') + '>' + name + '</option>';
    }).join('');

    var isList = LIST_SOURCES.indexOf(source) !== -1;
    var isPlainIntro = PLAIN_INTRO_SOURCES.indexOf(source) !== -1;
    var bodyHint = source === 'custom'
      ? 'The literal message text.'
      : isList
        ? 'Optional intro line shown above the medal list (the list itself always shows regardless). {{name}}/{{hours}} = 1st place, {{name2}}/{{hours2}} = 2nd, {{name3}}/{{hours3}} = 3rd (up to {{name5}}/{{hours5}} for the weekly top 5).'
        : isPlainIntro
          ? 'Optional intro line shown above the trend number (the number itself always shows regardless). No placeholders: plain text only, or leave blank for no intro line.'
          : 'Pre-filled with the current default wording below: edit it directly, or clear the box entirely to fall back to this same default. Supports {{name}} and {{hours}} placeholders.';
    // Only pre-fill when there's no real custom body saved (never overwrite
    // one that is) and only for sources that have a default sentence at
    // all. An empty body is treated the same as null here on purpose —
    // for these two sources blank always means "show the hardcoded
    // default" functionally (see resolveScheduledPostEmbed's `row.body ||
    // DEFAULT`), there's no distinct "truly blank" state to preserve.
    var bodyValue = (p.body != null && p.body !== '') ? p.body : (DEFAULT_BODY_BY_SOURCE[source] || '');
    // A ranked-list/plain-intro source's blank Body is a real, meaningful
    // choice (no intro line, not "use some default sentence") — so unlike
    // bodyValue above, this is a placeholder (grayed hint text INSIDE the
    // empty box, never saved), not a value, so it can't get typed over and
    // accidentally saved as if it were real body text.
    var bodyPlaceholder = !bodyValue
      ? (isList ? 'Leave blank to show just the ranked list below, with no intro line.'
        : isPlainIntro ? 'Leave blank to show just the number, with no intro line.' : '')
      : '';
    var bodyField = '<div class="field"><label>Body</label><textarea name="body" id="f-body"' + (bodyPlaceholder ? ' placeholder="' + escapeHtml(bodyPlaceholder) + '"' : '') + '>' + escapeHtml(bodyValue) + '</textarea>' + placeholderChipsHtml(source) + '<div class="field-hint">' + bodyHint + '</div></div>';

    // Same "show what's actually in use, not a blank box" treatment as
    // Body above — see DEFAULT_TITLE_BY_SOURCE's own comment for why
    // monthly_consistency is a placeholder (dynamic, never safe to bake in
    // as a saved value) while the other 4 built-ins get a real prefilled
    // value (all 4 are fixed strings — saving them verbatim changes
    // nothing about what would have posted anyway).
    var titleValue = p.title || '';
    var titlePlaceholder = '';
    if (!titleValue && source !== 'custom') {
      if (DEFAULT_TITLE_BY_SOURCE[source]) titleValue = DEFAULT_TITLE_BY_SOURCE[source];
      else if (source === 'monthly_consistency') titlePlaceholder = '🏅 Most Consistent Student: ' + previousMonthLabelApprox() + ' (the month name updates itself automatically)';
    }

    var platform = p.platform === 'telegram' ? 'telegram' : 'discord';
    var platformOptions =
      '<option value="discord"' + (platform === 'discord' ? ' selected' : '') + '>Discord</option>' +
      '<option value="telegram"' + (platform === 'telegram' ? ' selected' : '') + '>Telegram</option>';

    // Telegram's Bot API needs two separate things a Discord webhook URL
    // already bundles into one: the bot's own credential (its token,
    // embedded in the API base URL — see postToTelegram/
    // resolveScheduledPostText in lib/supabase.js) and the destination
    // *within* that bot's reach (a chat id/@username it's been added to
    // as admin). "Test" mirrors that: a separate bot-API-URL field for a
    // wholly different test bot if wanted, plus a required separate test
    // chat id — same "never the row's real destination" discipline
    // Discord's Send Test already has.
    var destinationHtml = platform === 'telegram'
      ? (
        '<div class="field"><label>Telegram Bot API URL</label><input type="url" name="webhook_url" placeholder="https://api.telegram.org/bot&lt;YOUR_BOT_TOKEN&gt;" value="' + escapeHtml(p.webhook_url) + '" required><div class="field-hint">From @BotFather: create a bot, copy its token, and use it here as https://api.telegram.org/bot&lt;TOKEN&gt; (with the word "bot" directly before the token, no space). The bot must be added as an admin of the target channel.</div></div>' +
        '<div class="field"><label>Chat ID</label><input type="text" name="telegram_chat_id" placeholder="@your_channel_username or a numeric chat id" value="' + escapeHtml(p.telegram_chat_id) + '" required><div class="field-hint">A public channel\'s @username works directly. A private channel needs its numeric chat id instead (forward a message from it to @userinfobot, or check the bot API\'s getUpdates response, to find it).</div></div>' +
        '<div class="field"><label>Test bot API URL (optional)</label><input type="url" name="test_webhook_url" placeholder="A different bot\'s API URL, only if you want a separate test bot" value="' + escapeHtml(p.test_webhook_url) + '"><div class="field-hint">Leave blank to reuse the same bot above for testing: only the Test Chat ID below needs to actually differ.</div></div>' +
        '<div class="field"><label>Test Chat ID</label><input type="text" name="telegram_test_chat_id" placeholder="A private test channel/chat this bot is also admin of" value="' + escapeHtml(p.telegram_test_chat_id) + '"><div class="field-hint">Never used by the real schedule: only "Send Test" below posts here, on demand. Point this at a private test chat, not the real channel.</div></div>'
      )
      : (
        '<div class="field"><label>Webhook URL</label><input type="url" name="webhook_url" placeholder="https://discord.com/api/webhooks/..." value="' + escapeHtml(p.webhook_url) + '" required></div>' +
        '<div class="field"><label>Test webhook URL (optional)</label><input type="url" name="test_webhook_url" placeholder="A separate test-channel webhook, for the Send Test button below" value="' + escapeHtml(p.test_webhook_url) + '"><div class="field-hint">Never used by the real schedule: only "Send Test" below posts here, on demand. Point this at a private test channel, not the real one.</div></div>'
      );

    return (
      '<div class="card">' +
        '<h2 style="font-size:16px;margin-bottom:16px;">' + (isNew ? 'New scheduled post' : 'Edit scheduled post') + '</h2>' +
        '<form id="post-form"' + (lockedContent ? ' data-locked-content="1"' : '') + '>' +

          '<div class="form-section">' +
            '<div class="form-section-heading">Destination</div>' +
            '<div class="field"><label>Platform</label><select name="platform" id="f-platform">' + platformOptions + '</select></div>' +
            renderChannelSelect(p) +
            '<div class="field"><label>Channel name (for your reference)</label><input type="text" name="channel_name" placeholder="e.g. #announcements" value="' + escapeHtml(p.channel_name) + '"></div>' +
            destinationHtml +
          '</div>' +

          (lockedContent
            ? '<div class="form-section">' +
                '<div class="form-section-heading">Content</div>' +
                '<div class="locked-content-note"><b>' + escapeHtml(SOURCE_LABELS[source] || source) + '</b><br>This message is generated automatically. Its content is managed by the developers.</div>' +
              '</div>'
            : '<div class="form-section">' +
                '<div class="form-section-heading">Content</div>' +
                '<input type="hidden" name="source" value="custom">' +
                '<div class="field"><label>Title (optional)</label><input type="text" name="title" value="' + escapeHtml(titleValue) + '"></div>' +
                bodyField +
                (platform === 'telegram' ? '' : '<div class="field"><label>Card color</label><input type="color" name="color" value="' + colorToHex(p.color) + '"></div>') +
              '</div>') +

          (lockedContent ? '' : renderSectionsEditor(p)) +

          (platform === 'telegram' ? '' :
          '<div class="form-section">' +
            '<div class="form-section-heading">Mentions</div>' +
            '<div class="checkbox-row"><input type="checkbox" id="f-everyone" name="tag_everyone"' + (p.tag_everyone ? ' checked' : '') + '><label for="f-everyone">Tag @everyone</label></div>' +
            '<div class="field"><label>Additional mentions (optional)</label><input type="text" name="extra_mentions" placeholder="@here, or &lt;@&amp;ROLE_ID&gt; for a role, &lt;@USER_ID&gt; for a person" value="' + escapeHtml(p.extra_mentions) + '"><div class="field-hint">Type the exact Discord mention. For a role or person, right-click them in Discord (Developer Mode must be on in Discord\'s settings) and Copy ID, then use &lt;@&amp;THAT_ID&gt; for a role or &lt;@THAT_ID&gt; for a person.</div></div>' +
          '</div>') +

          '<div class="form-section">' +
            '<div class="form-section-heading">Schedule</div>' +
            '<div class="field-row">' +
              '<div class="field"><label>Frequency</label><select name="schedule_type" id="f-schedule-type">' + scheduleOptions + '</select></div>' +
              '<div class="field"><label>Time (IST)</label><input type="time" name="schedule_time" value="' + escapeHtml(p.schedule_time || '10:00') + '" required>' +
              '<div class="field-hint">Posts are checked every 15 minutes (:00, :15, :30, :45), not continuously: a time in between (like 10:31) won\'t fire until the next check after it, so it\'d actually go out at 10:45. Pick a time ending in :00/:15/:30/:45 to fire on the exact minute.</div>' +
              '</div>' +
            '</div>' +
            '<div id="f-schedule-extra">' +
              (scheduleType === 'once' ? '<div class="field"><label>Date</label><input type="date" name="schedule_date" value="' + escapeHtml(p.schedule_date) + '" required><div class="field-hint">Fires exactly once, then pauses itself automatically (shows as "Paused" in the list below: it\'s not deleted, you can still open and resume it).</div></div>' : '') +
              (scheduleType === 'weekly' ? '<div class="field"><label>Day of week</label><select name="schedule_day_of_week">' + dayOfWeekOptions + '</select></div>' : '') +
              (scheduleType === 'monthly' ? '<div class="field"><label>Day of month</label><input type="number" name="schedule_day_of_month" min="1" max="31" value="' + (p.schedule_day_of_month || 1) + '" required></div>' : '') +
            '</div>' +
            '<div class="checkbox-row"><input type="checkbox" id="f-enabled" name="enabled"' + (p.enabled !== false ? ' checked' : '') + '><label for="f-enabled">Enabled</label></div>' +
          '</div>' +

          // Previously only explained inside the "? Syntax reference"
          // panel (collapsed by default) — easy to never see before
          // clicking one of these for the first time. Moved right above
          // the buttons themselves, where the decision "which one do I
          // click" actually happens, not documented elsewhere and hoped
          // someone finds it first.
          '<div class="field-hint" style="margin-top:-6px;">' +
            '<strong>Preview</strong> shows what would post right now: nothing is sent or saved. ' +
            '<strong>Send Test</strong> actually posts, for real, to the Test webhook/chat above (never the real one). ' +
            '<strong>' + (isNew ? 'Create' : 'Save') + '</strong> stores this post\'s settings: it doesn\'t post anything by itself, it just schedules it for its own next fire time.' +
          '</div>' +
          renderPreviewBox() +
          renderTestStatus() +
          '<div class="form-actions">' +
            '<button type="button" class="btn" id="f-preview">Preview</button>' +
            '<button type="button" class="btn btn-test" id="f-send-test">Send Test</button>' +
            '<button type="button" class="btn" id="f-cancel">Cancel</button>' +
            '<button type="submit" class="btn btn-primary">' + (isNew ? 'Create' : 'Save') + '</button>' +
          '</div>' +
        '</form>' +
      '</div>'
    );
  }

  // Lightweight Discord-markdown -> HTML for the preview only (bold,
  // italic, [text](url) links) — not a full parser, just the handful of
  // things these embeds actually use. escapeHtml runs first, so the
  // markdown punctuation surviving it can't reintroduce real HTML.
  function discordMarkdownToHtml(text) {
    var html = escapeHtml(text);
    html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/\*(.+?)\*/g, '<em>$1</em>');
    html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    return html;
  }

  // Renders one embed as a Discord-style card — the username/BOT tag and
  // mention line only appear once, above the first card, same as a real
  // Discord message with multiple stacked embeds.
  function renderPreviewEmbed(embed, isFirst, content) {
    var colorHex = '#' + (embed.color != null ? embed.color.toString(16).padStart(6, '0') : '8b5cf6');
    return (
      '<div class="preview-box" style="border-left-color:' + colorHex + ';margin-top:' + (isFirst ? '0' : '8px') + ';">' +
        (isFirst ? '<div class="preview-username">Department of Propaganda <span class="preview-bot-tag">BOT</span></div>' : '') +
        (isFirst && content ? '<div class="preview-mention">' + escapeHtml(content) + '</div>' : '') +
        (embed.title ? '<div class="preview-title">' + discordMarkdownToHtml(embed.title) + '</div>' : '') +
        (embed.description ? '<div class="preview-description">' + discordMarkdownToHtml(embed.description) + '</div>' : '') +
        (embed.footer && embed.footer.text ? '<div class="preview-footer">' + escapeHtml(embed.footer.text) + '</div>' : '') +
      '</div>'
    );
  }

  // Telegram's response (resolveScheduledPostText) is already the exact
  // HTML sent as parse_mode: 'HTML' — safe to drop straight into the page
  // as-is (it only ever contains the handful of tags
  // discordMarkdownToTelegramHtml introduces, over already-escaped text),
  // so this is a genuinely accurate preview, not a second approximation
  // of Telegram's own rendering.
  function renderTelegramPreview(text) {
    return '<div class="preview-box telegram-preview">' +
      '<div class="preview-username">📨 Telegram bot</div>' +
      '<div class="preview-description">' + text + '</div>' +
    '</div>';
  }

  function renderPreviewBox() {
    if (!state.preview) return '';
    if (state.preview.loading) return '<div class="preview-box"><div class="field-hint">Loading preview…</div></div>';
    if (state.preview.error) return '<div class="preview-box"><div class="msg msg-error" style="margin:0;">' + escapeHtml(state.preview.error) + '</div></div>';

    if (state.preview.platform === 'telegram') {
      if (!state.preview.text) return '<div class="preview-box"><div class="field-hint">' + escapeHtml(state.preview.reason || 'Nothing to preview.') + '</div></div>';
      return renderTelegramPreview(state.preview.text);
    }

    if (!state.preview.embeds || !state.preview.embeds.length) return '<div class="preview-box"><div class="field-hint">' + escapeHtml(state.preview.reason || 'Nothing to preview.') + '</div></div>';

    return state.preview.embeds.map(function (embed, i) {
      return renderPreviewEmbed(embed, i === 0, state.preview.content);
    }).join('');
  }

  function renderTestStatus() {
    if (!state.testStatus) return '';
    if (state.testStatus.loading) return '<div class="msg" style="background:var(--purple-soft);color:var(--purple);">Sending test post…</div>';
    if (state.testStatus.error) return '<div class="msg msg-error">' + escapeHtml(state.testStatus.error) + '</div>';
    if (state.testStatus.posted === false) return '<div class="msg" style="background:var(--amber-soft);color:var(--amber);">' + escapeHtml(state.testStatus.reason || 'Nothing was sent.') + '</div>';
    return '<div class="msg msg-ok">Test post sent: check your test channel.</div>';
  }

  function render() {
    var root = document.getElementById('root');
    var user = window.netlifyIdentity && window.netlifyIdentity.currentUser();

    if (!state.authorized) {
      root.innerHTML =
        '<div class="wrap">' +
          '<div id="gate">' +
            '<h1 style="margin-bottom:10px;">Team Console</h1>' +
            (user
              ? '<p>Signed in' + (user.email ? ' as ' + escapeHtml(user.email) : '') + ', but this account is not authorized for /team.</p>'
              : '<p>Sign in to manage Discord scheduled posts.</p>') +
            '<div style="margin-top:20px;"><button class="btn btn-primary" id="login-btn">' + (user ? 'Switch account' : 'Log in') + '</button></div>' +
          '</div>' +
        '</div>';
      var loginBtn = document.getElementById('login-btn');
      if (loginBtn) loginBtn.addEventListener('click', function () { window.netlifyIdentity.open(); });
      return;
    }

    var msgHtml = state.msg ? '<div class="msg msg-' + (state.msgType === 'error' ? 'error' : 'ok') + '">' + escapeHtml(state.msg) + '</div>' : '';

    var isAnnouncements = state.tab === 'announcements';
    var isStudents = state.tab === 'students';
    var isSiteData = state.tab === 'site-data';
    // Day card and Offer poster share one "Marketing" main tab (2026-10-18,
    // direct request). state.tab still holds the sub-tab ('day-card' or
    // 'offer-poster') so each poster's own loaders keep working unchanged.
    // 2026-12-02 ("aren't there too many tabs"): 8 main tabs became 4 groups,
    // each with its own sub-tabs. state.tab is still the actual section, so
    // every loader/renderer below is unchanged; TAB_GROUPS only decides which
    // main tab is lit and which sub-tabs show under it.
    var curGroup = tabGroupOf(state.tab);
    var curTabs = groupTabsAllowed(curGroup);
    var groupTabs = curTabs.length > 1
      ? '<nav class="tabs subtabs group-tabs" aria-label="' + escapeHtml(TAB_GROUPS[curGroup].label) + '">' +
          curTabs.map(function (t) {
            return '<button class="tab-btn' + (state.tab === t ? ' active' : '') + '" data-tab="' + t + '">' + escapeHtml(TAB_LABELS[t]) + '</button>';
          }).join('') +
        '</nav>'
      : '';
    // Counts right on the tab itself — knowing "there are 12 announcements,
    // 334 students" without having to click in first is a small thing, but
    // it's also the kind of at-a-glance orientation a two-tab page with no
    // other landing content otherwise has zero of. Students' count is
    // blank until actually loaded (null, not 0) rather than showing a
    // misleading "(0)" before the first fetch resolves.
    // 2026-11-25 ("it looks too haphazard"): plain labels with a small count
    // badge, one line each, no emoji. Counts are left out of the main bar
    // (they appeared after loading and pushed the labels onto 2-3 lines);
    // each section shows its own numbers.
    var mainTab = function (key, label, active) {
      return '<button class="tab-btn' + (active ? ' active' : '') + '" data-group="' + key + '">' + label + '</button>';
    };
    var tabsHtml =
      '<nav class="tabs tabs-main" aria-label="Sections">' +
        Object.keys(TAB_GROUPS).filter(function (g) { return groupTabsAllowed(g).length; }).map(function (g) { return mainTab(g, TAB_GROUPS[g].label, g === curGroup); }).join('') +
      '</nav>';

    var actionsHtml = isAnnouncements
      ? ('<button class="btn" id="reference-toggle">' + (state.showReference ? 'Hide syntax reference' : '? Syntax reference') + '</button>' +
         (state.editing ? '' : '<button class="btn btn-primary" id="new-btn">+ New post</button>'))
      // Students has no "create" action (rows come from real registrations,
      // never created here) — a refresh button fills that gap instead, so
      // checking for someone's just-completed session doesn't require
      // switching to Announcements and back (the only way to force a
      // re-fetch before this, since loadStudents() only ever ran once per
      // page visit, on the tab's first click — see bindEvents' tab handler).
      : isStudents
        ? '<button class="btn" id="students-refresh"' + (state.studentsLoading ? ' disabled' : '') + '>↻ Refresh</button>'
        // Site data's own create action is per-sub-tab (Pricing/Notes/
        // Lectures are three independent lists, not one form) — rendered
        // inside renderSiteData() itself, next to its own sub-tab bar,
        // rather than up here where there'd be no way to know which of
        // the three "+ New" should apply to.
        : '';

    var noAccess = state.access && state.access.me && !firstAllowedTab();
    var bodyHtml = !state.access ? '<div class="card"><div class="field-hint">Loading…</div></div>'
      : noAccess ? '<div class="card"><div class="field-hint">You don\'t have access to any part of the team page yet. Ask the owner to give it to you.</div></div>'
      : state.tab === 'access' ? renderAccessPanel()
      : state.tab === 'todos' ? renderTodos()
      : isAnnouncements
      ? ((state.showReference ? renderReference() : '') +
         msgHtml +
         (state.editing ? renderForm(state.editing) : '') +
         renderPostList())
      : isStudents
        ? renderStudents()
        : state.tab === 'day-card'
          ? renderDayCard()
          : state.tab === 'offer-poster'
            ? renderOfferPoster()
          : state.tab === 'club-winner'
            ? renderClubWinner() + renderClubRunners() + renderClubArchive()
            : state.tab === 'schedule'
              ? renderSchedulePanel()
            : state.tab === 'batches'
              ? renderBatchesPanel()
            : state.tab === 'challenge'
              ? renderChallengePanel()
              : state.tab === 'piracy'
                ? renderPiracyPanel()
              : state.tab === 'competitors'
                ? renderCompetitors()
              : (msgHtml + renderSiteData());

    // One bar under the main tabs for every section: its sub-tabs on the
    // left, its buttons on the right (they used to sit in the page header
    // and inside the cards, in a different place per section).
    var subTabsHtml = isSiteData ? '<div class="tabs subtabs">' + renderSiteDataTabs() + '</div>'
      : state.tab === 'piracy' ? renderPiracyTabs()
      : state.tab === 'competitors' ? renderCompetitorsTabs()
      : '';
    if (isSiteData) actionsHtml = siteDataNewButtonHtml();
    var barHtml = subTabsHtml || actionsHtml
      ? '<div class="section-bar"><div class="section-bar-tabs">' + subTabsHtml + '</div><div class="section-bar-actions">' + actionsHtml + '</div></div>'
      : '';

    root.innerHTML =
      '<div class="wrap">' +
        '<header>' +
          '<div><h1>Team Console</h1><div class="sub">' + (DEV_BYPASS ? 'Local dev mode: sign-in skipped' : 'Signed in as ' + escapeHtml(user.email)) + '</div></div>' +
          '<div class="header-actions">' + (canSection('students') ? bellHtml() : '') +
          (DEV_BYPASS ? '' : '<button class="btn" id="logout-btn">Log out</button>') + '</div>' +
        '</header>' +
        (state.access && !noAccess ? tabsHtml + groupTabs + barHtml : '') +
        bodyHtml +
      '</div>';

    // Phones: the tab strips scroll sideways, so bring the selected tab into
    // view (it could sit off-screen, e.g. Piracy past the right edge).
    document.querySelectorAll('.tabs-main, .tabs.subtabs').forEach(function (strip) {
      var act = strip.querySelector('.tab-btn.active');
      if (!act || strip.scrollWidth <= strip.clientWidth + 1) return;
      var off = act.getBoundingClientRect().left - strip.getBoundingClientRect().left + strip.scrollLeft;
      var left = off - (strip.clientWidth - act.offsetWidth) / 2;
      strip.scrollLeft = Math.max(0, Math.min(left, strip.scrollWidth - strip.clientWidth));
    });
    bindEvents();
    if (state.tab === 'day-card') bindDayCard();
    if (state.tab === 'offer-poster') bindOfferPoster();
    if (state.tab === 'piracy') bindPiracy();
    if (state.tab === 'competitors') bindCompetitors();
    if (state.tab === 'club-winner') { bindClubWinner(); bindClubRunners(); bindClubArchive(); }
    if (state.tab === 'schedule') bindSchedule();
    if (state.tab === 'batches') bindBatches();
  }

  // Main tabs are groups (2026-12-02); each section's own key stays in state.tab.
  var TAB_GROUPS = {
    todos: { label: 'To-dos', tabs: ['todos'] },
    students: { label: 'Students', tabs: ['students', 'schedule', 'batches', 'challenge', 'access'] },
    website: { label: 'Website', tabs: ['site-data'] },
    marketing: { label: 'Marketing', tabs: ['announcements', 'day-card', 'offer-poster', 'club-winner'] },
    watch: { label: 'Watch', tabs: ['competitors', 'piracy'] },
  };
  var TAB_LABELS = {
    students: 'Students', schedule: 'Schedule', batches: 'Batches', challenge: 'Challenge', 'site-data': 'Site data',
    announcements: 'Announcements', 'day-card': 'Day card', 'offer-poster': 'Offer poster', 'club-winner': '2 AM winner',
    competitors: 'Competitors', piracy: 'Piracy', access: 'Team access', todos: 'To-dos',
  };
  // Permissions (2026-12-09): which sections each tab needs. Owners see
  // everything; anyone the owner has narrowed sees only their sections; the
  // server checks the same thing on every request (lib/team-access.js).
  var TAB_NEEDS = {
    students: ['students'], schedule: ['schedule'], batches: ['batches'], challenge: ['challenge'],
    'site-data': ['pricing', 'resources', 'settings'], announcements: ['announcements'], 'day-card': ['day-card'],
    'offer-poster': ['offer-poster'], 'club-winner': ['club-winner'], competitors: ['competitors'], piracy: ['piracy'],
  };
  var SITE_SUB_NEEDS = { pricing: 'pricing', notes: 'resources', lectures: 'resources', settings: 'settings' };
  function canSection(sec) {
    var a = state.access;
    if (!a || !a.me) return true;
    return a.me.owner || a.me.sections.indexOf(sec) !== -1;
  }
  function tabAllowed(tab) {
    if (tab === 'access') return !!(state.access && state.access.me && state.access.me.owner);
    if (tab === 'todos') return true; // everyone on the team has their own to-do calendar
    return (TAB_NEEDS[tab] || []).some(canSection);
  }
  function groupTabsAllowed(g) { return TAB_GROUPS[g].tabs.filter(tabAllowed); }
  function firstAllowedTab() {
    for (var g in TAB_GROUPS) { var t = groupTabsAllowed(g); if (t.length) return t[0]; }
    return null;
  }
  function loadAccess() {
    return api('/team-access').then(function (d) { state.access = d; })
      .catch(function () { state.access = { me: null, sections: [], ready: false }; })
      .then(function () {
        if (!tabAllowed(state.tab)) state.tab = firstAllowedTab() || state.tab;
        if (state.tab === 'site-data' && !canSection(SITE_SUB_NEEDS[state.siteData.subTab])) {
          state.siteData.subTab = Object.keys(SITE_SUB_NEEDS).filter(function (k) { return canSection(SITE_SUB_NEEDS[k]); })[0] || 'pricing';
        }
      });
  }
  // First load after sign-in: permissions first, then what the visible tab needs.
  function startTeam() {
    if (state.teamStarted) return;
    state.teamStarted = true;
    render();
    loadAccess().then(function () {
      var t = state.tab; state.tab = null; switchTab(t || 'announcements');
      if (canSection('announcements')) loadPosts();
      refreshBell(); loadBatches(true);
    });
  }
  function tabGroupOf(tab) {
    for (var g in TAB_GROUPS) if (TAB_GROUPS[g].tabs.indexOf(tab) !== -1) return g;
    return 'marketing';
  }
  function switchTab(tab) {
    if (tab === state.tab) return;
    if (!tabAllowed(tab)) return;
    state.tab = tab;
    if (tab === 'site-data' && !canSection(SITE_SUB_NEEDS[state.siteData.subTab])) {
      state.siteData.subTab = Object.keys(SITE_SUB_NEEDS).filter(function (k) { return canSection(SITE_SUB_NEEDS[k]); })[0] || 'pricing';
    }
    if (tab === 'access') { render(); loadAccess().then(render); return; }
    if (tab === 'todos') { state.lastInGroup.todos = 'todos'; loadTodos(); return; }
    state.lastInGroup[tabGroupOf(tab)] = tab;
    if (tab === 'students' && state.students === null) { loadStudents(); return; }
    if (tab === 'site-data' && ensureSiteDataLoaded(state.siteData.subTab)) return;
    if (tab === 'day-card') { render(); loadDayCardMonth(); loadDayCardTemplate(); return; }
    if (tab === 'offer-poster') { render(); loadOfferPoster(); return; }
    if (tab === 'club-winner') { render(); loadClubWinner(); loadClubRunners(); loadClubArchive(); return; }
    if (tab === 'schedule') { render(); if (!state.sched.info && !state.sched.loading) loadSchedule(); return; }
    if (tab === 'batches') { render(); loadBatches(); return; }
    if (tab === 'challenge') { if (!state.challenge.loaded && !state.challenge.loading) { loadChallenge(); return; } render(); return; }
    if (tab === 'piracy') { if (!state.piracy.loaded && !state.piracy.loading) { loadPiracy(); return; } render(); return; }
    if (tab === 'competitors') { if (!state.comp.loaded && !state.comp.loading) { loadCompetitors(); return; } render(); return; }
    render();
  }


  // ── To-dos (2026-12-10): one to-do calendar per team member ─────────
  // Rules live on the server (netlify/functions/lib/team-todos.js); the page
  // only shows what /team-todos returns and the can_edit flag on each item.
  var TODO_VIS = { private: 'Only me', up: 'Me and people above me', team: 'Whole team' };
  var TODO_VIS_SHORT = { private: 'Only me', up: 'Me + above', team: 'Team' };
  var TODO_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function todoIstToday() {
    return new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  }
  function todoYmd(y, m, d) { var dt = new Date(Date.UTC(y, m, d)); return dt.toISOString().slice(0, 10); }
  function todoMonthRange(month) { // month 'YYYY-MM' -> Monday-first grid of dates
    var y = +month.slice(0, 4), m = +month.slice(5, 7) - 1;
    var first = new Date(Date.UTC(y, m, 1)), lead = (first.getUTCDay() + 6) % 7;
    var days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    var cells = Math.ceil((lead + days) / 7) * 7, out = [];
    for (var i = 0; i < cells; i++) out.push(todoYmd(y, m, 1 - lead + i));
    return out;
  }
  function todoName(email) {
    var t = state.todo, d = t.data || {};
    if (d.me && email === d.me.email) return 'Me';
    var p = (d.people || {})[email];
    return (p && p.name) || String(email || '').split('@')[0];
  }
  function loadTodos() {
    var t = state.todo;
    if (!t.month) t.month = todoIstToday().slice(0, 7);
    var grid = todoMonthRange(t.month);
    t.loading = true; render();
    var who = t.who || 'me';
    return api('/team-todos?from=' + grid[0] + '&to=' + grid[grid.length - 1] + (who === 'me' ? '' : '&who=' + encodeURIComponent(who)))
      .then(function (d) { t.data = d; t.loaded = true; t.error = null; })
      .catch(function (e) { t.error = e.message; })
      .then(function () { t.loading = false; render(); });
  }
  function todoItemHtml(x, opts) {
    var d = state.todo.data || {};
    var me = d.me ? d.me.email : '';
    var bits = [];
    if (state.todo.who === 'all' || (opts && opts.showOwner)) bits.push('<span class="td-badge td-who">' + escapeHtml(todoName(x.owner_email)) + '</span>');
    bits.push('<span class="td-badge td-vis-' + x.visibility + '" title="' + escapeHtml(TODO_VIS[x.visibility] || '') + '">' + escapeHtml(TODO_VIS_SHORT[x.visibility] || x.visibility) + '</span>');
    if (x.created_by !== x.owner_email) bits.push('<span class="td-badge td-from">from ' + escapeHtml(x.created_by === me ? 'me' : todoName(x.created_by)) + '</span>');
    if (opts && opts.date) bits.push('<span class="td-badge">' + escapeHtml(x.due_date) + '</span>');
    return '<div class="td-item' + (x.done ? ' is-done' : '') + '" data-td-id="' + x.id + '">' +
      '<label class="td-check"><input type="checkbox" data-td-done="' + x.id + '"' + (x.done ? ' checked' : '') + ' aria-label="Done"></label>' +
      '<div class="td-body"><div class="td-title">' + escapeHtml(x.title) + '</div>' +
      (x.notes ? '<div class="td-notes">' + escapeHtml(x.notes) + '</div>' : '') +
      '<div class="td-meta">' + bits.join('') + (x.done && x.done_by && x.done_by !== x.owner_email ? '<span class="td-badge">ticked by ' + escapeHtml(todoName(x.done_by)) + '</span>' : '') + '</div></div>' +
      (x.can_edit ? '<div class="td-acts"><button type="button" class="btn btn-sm" data-td-edit="' + x.id + '">Edit</button><button type="button" class="btn btn-sm" data-td-del="' + x.id + '">Delete</button></div>' : '') +
    '</div>';
  }
  function todoFormHtml() {
    var t = state.todo, f = t.form, d = t.data || {};
    var me = d.me ? d.me.email : '';
    var people = (d.openable || [me]);
    var forWho = f.owner_email || me;
    var editing = !!f.id;
    var visOpts = ['private', 'up', 'team'].filter(function (v) { return v !== 'private' || (forWho === me && (!editing || f.created_by === me)); });
    return '<div class="td-form card">' +
      '<h3 style="margin:0 0 10px;">' + (editing ? 'Edit to-do' : 'Add a to-do') + '</h3>' +
      '<label class="td-field"><span>What needs doing</span><input type="text" id="td-title" maxlength="200" value="' + escapeHtml(f.title || '') + '"></label>' +
      '<label class="td-field"><span>Notes (optional)</span><textarea id="td-notes" rows="2" maxlength="2000">' + escapeHtml(f.notes || '') + '</textarea></label>' +
      '<div class="td-row">' +
        '<label class="td-field"><span>Date</span><input type="date" id="td-date" value="' + escapeHtml(f.due_date || '') + '"></label>' +
        '<label class="td-field"><span>On whose calendar</span><select id="td-for"' + (editing ? ' disabled' : '') + '>' + people.map(function (e) { return '<option value="' + escapeHtml(e) + '"' + (e === forWho ? ' selected' : '') + '>' + escapeHtml(e === me ? 'Me' : todoName(e) + ' (' + e + ')') + '</option>'; }).join('') + '</select></label>' +
        '<label class="td-field"><span>Who can see it</span><select id="td-vis">' + visOpts.map(function (v) { return '<option value="' + v + '"' + ((f.visibility || 'up') === v ? ' selected' : '') + '>' + escapeHtml(TODO_VIS[v]) + '</option>'; }).join('') + '</select></label>' +
      '</div>' +
      '<div class="td-form-acts"><button type="button" class="btn btn-primary" id="td-save"' + (t.busy ? ' disabled' : '') + '>' + (editing ? 'Save' : 'Add') + '</button><button type="button" class="btn" id="td-cancel">Cancel</button></div>' +
    '</div>';
  }
  function todoPeopleHtml() {
    var d = state.todo.data || {}, people = d.people || {}, ui = state.todo;
    var emails = Object.keys(people).sort();
    var opt = function (sel, self) {
      return '<option value="">Nobody (top)</option>' + emails.filter(function (e) { return e !== self; }).map(function (e) {
        return '<option value="' + escapeHtml(e) + '"' + (e === sel ? ' selected' : '') + '>' + escapeHtml((people[e] && people[e].name) || e) + '</option>';
      }).join('');
    };
    var rows = emails.map(function (e) {
      var p = people[e] || {};
      return '<div class="td-person" data-tdp="' + escapeHtml(e) + '">' +
        '<input type="text" class="td-p-name" placeholder="Name" value="' + escapeHtml(p.name || '') + '" maxlength="60">' +
        '<span class="td-p-email">' + escapeHtml(e) + '</span>' +
        '<label class="td-p-rep">reports to <select class="td-p-to">' + opt(p.reports_to || '', e) + '</select></label>' +
        '<button type="button" class="btn btn-sm js-tdp-save">Save</button><button type="button" class="btn btn-sm js-tdp-rm">Remove</button></div>';
    }).join('');
    return '<details class="card td-people"' + (ui.peopleOpen ? ' open' : '') + '><summary><b>People and who reports to whom</b> <span class="field-hint">(only you, the owner, see this)</span></summary>' +
      '<p class="field-hint">Someone sees and can add to-dos for everyone below them. Owners are above everyone. Anyone not listed here still has their own calendar.</p>' +
      '<div class="td-person td-person-new"><input type="text" id="tdp-name" placeholder="Name" maxlength="60"><input type="email" id="tdp-email" placeholder="their /team sign-in email">' +
      '<label class="td-p-rep">reports to <select id="tdp-to">' + opt('', '') + '</select></label><button type="button" class="btn btn-sm btn-primary" id="tdp-add">Add</button></div>' +
      (rows || '<div class="field-hint">Nobody added yet.</div>') + '</details>';
  }
  function renderTodos() {
    readTodoForm(); // keep typed text when something else re-renders
    var t = state.todo, d = t.data;
    var msg = t.msg ? '<div class="msg ' + (t.msgType === 'error' ? 'msg-error' : 'msg-ok') + '">' + escapeHtml(t.msg) + '</div>' : '';
    if (t.error) return '<div class="card"><div class="msg msg-error">' + escapeHtml(t.error) + '</div></div>';
    if (!d) return '<div class="card"><div class="field-hint">Loading…</div></div>';
    var today = d.today || todoIstToday();
    var grid = todoMonthRange(t.month);
    var byDay = {};
    (d.todos || []).forEach(function (x) { (byDay[x.due_date] = byDay[x.due_date] || []).push(x); });
    var me = d.me.email;
    var whoSel = '<select id="td-who" aria-label="Whose calendar">' +
      '<option value="me"' + (!t.who || t.who === 'me' ? ' selected' : '') + '>My calendar</option>' +
      (d.openable || []).filter(function (e) { return e !== me; }).map(function (e) { return '<option value="' + escapeHtml(e) + '"' + (t.who === e ? ' selected' : '') + '>' + escapeHtml(todoName(e)) + '</option>'; }).join('') +
      '<option value="all"' + (t.who === 'all' ? ' selected' : '') + '>Everyone I can see</option></select>';
    var y = +t.month.slice(0, 4), m = +t.month.slice(5, 7) - 1;
    var head = '<div class="td-head">' + whoSel +
      '<div class="td-nav"><button type="button" class="btn btn-sm" data-td-month="-1" aria-label="Previous month">‹</button><b>' + TODO_MONTHS[m] + ' ' + y + '</b><button type="button" class="btn btn-sm" data-td-month="1" aria-label="Next month">›</button>' +
      '<button type="button" class="btn btn-sm" data-td-month="0">Today</button></div>' +
      '<button type="button" class="btn btn-primary" id="td-new">+ Add to-do</button>' + (t.loading ? '<span class="field-hint">Loading…</span>' : '') + '</div>';
    var overdue = (d.overdue || []).filter(function (x) { return x.due_date < today; });
    var overdueHtml = overdue.length ? '<div class="td-overdue"><b>Overdue (' + overdue.length + ')</b>' + overdue.map(function (x) { return todoItemHtml(x, { date: true }); }).join('') + '</div>' : '';
    var cells = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(function (w) { return '<div class="td-wd">' + w + '</div>'; }).join('') +
      grid.map(function (day) {
        var items = byDay[day] || [];
        var open = items.filter(function (x) { return !x.done; }).length;
        var cls = 'td-day' + (day.slice(0, 7) !== t.month ? ' is-out' : '') + (day === today ? ' is-today' : '') + (day === t.dayOpen ? ' is-sel' : '') + (day < today && open ? ' is-late' : '');
        return '<button type="button" class="' + cls + '" data-td-day="' + day + '" aria-label="' + day + ', ' + items.length + ' to-dos">' +
          '<span class="td-dn">' + (+day.slice(8)) + '</span>' +
          '<span class="td-chips">' + items.slice(0, 3).map(function (x) { return '<span class="td-chip' + (x.done ? ' is-done' : '') + ' td-vis-' + x.visibility + '">' + escapeHtml(x.title) + '</span>'; }).join('') +
          (items.length > 3 ? '<span class="td-more">+' + (items.length - 3) + ' more</span>' : '') + '</span>' +
          (items.length ? '<span class="td-dot">' + (open || '✓') + '</span>' : '') + '</button>';
      }).join('');
    var dayPanel = '';
    if (t.dayOpen) {
      var list = byDay[t.dayOpen] || [];
      var dd = new Date(t.dayOpen + 'T00:00:00Z');
      dayPanel = '<div class="card td-daypanel"><div class="td-dp-head"><b>' + dd.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }) + '</b>' +
        '<button type="button" class="btn btn-sm" data-td-add-on="' + t.dayOpen + '">+ Add on this day</button></div>' +
        (list.length ? list.map(function (x) { return todoItemHtml(x); }).join('') : '<div class="field-hint">Nothing on this day.</div>') + '</div>';
    }
    var rules = '<details class="td-rules"><summary>Who sees what</summary><ul>' +
      '<li><b>Only me</b>: just the person whose calendar it is. Only they can add one.</li>' +
      '<li><b>Me and people above me</b> (the default): that person, whoever added it, and everyone above them up to the owner.</li>' +
      '<li><b>Whole team</b>: everyone who can open this page.</li>' +
      '<li>You can add to-dos to your own calendar and to anyone below you. Anyone who can see a to-do can tick it done.</li>' +
      '<li>Only whoever added a to-do, or someone above them, can edit or delete it, so a task from your manager stays until they change it.</li></ul></details>';
    return msg + (t.form ? todoFormHtml() : '') +
      '<div class="card td-card">' + head + overdueHtml + '<div class="td-grid">' + cells + '</div>' + rules + '</div>' +
      dayPanel + (d.me.owner ? todoPeopleHtml() : '');
  }
  function todoFind(id) {
    var d = state.todo.data || {};
    return (d.todos || []).concat(d.overdue || []).filter(function (x) { return String(x.id) === String(id); })[0];
  }
  function todoSay(m, type) { state.todo.msg = m; state.todo.msgType = type || 'ok'; }
  function bindTodos() {
    var t = state.todo;
    var who = document.getElementById('td-who');
    if (who) who.addEventListener('change', function () { t.who = who.value; t.dayOpen = null; t.form = null; t.msg = null; loadTodos(); });
    document.querySelectorAll('[data-td-month]').forEach(function (b) {
      b.addEventListener('click', function () {
        var step = +b.getAttribute('data-td-month');
        if (!step) t.month = todoIstToday().slice(0, 7);
        else { var y = +t.month.slice(0, 4), m = +t.month.slice(5, 7) - 1 + step; t.month = todoYmd(y, m, 1).slice(0, 7); }
        t.dayOpen = null; loadTodos();
      });
    });
    document.querySelectorAll('[data-td-day]').forEach(function (b) {
      b.addEventListener('click', function () { var d = b.getAttribute('data-td-day'); t.dayOpen = t.dayOpen === d ? null : d; render(); });
    });
    var openForm = function (date) {
      var d = t.data || {}, me = d.me ? d.me.email : '';
      var forWho = t.who && t.who !== 'me' && t.who !== 'all' ? t.who : me;
      t.form = { title: '', notes: '', due_date: date || t.dayOpen || d.today || todoIstToday(), owner_email: forWho, visibility: 'up' };
      t.msg = null; render();
      var el = document.getElementById('td-title'); if (el) { el.focus(); el.scrollIntoView({ block: 'center' }); }
    };
    var nb = document.getElementById('td-new'); if (nb) nb.addEventListener('click', function () { openForm(); });
    document.querySelectorAll('[data-td-add-on]').forEach(function (b) { b.addEventListener('click', function () { openForm(b.getAttribute('data-td-add-on')); }); });
    var forSel = document.getElementById('td-for');
    if (forSel) forSel.addEventListener('change', function () { t.form.owner_email = forSel.value; readTodoForm(); render(); });
    var cancel = document.getElementById('td-cancel'); if (cancel) cancel.addEventListener('click', function () { t.form = null; render(); });
    var save = document.getElementById('td-save');
    if (save) save.addEventListener('click', function () {
      readTodoForm();
      var f = t.form; t.busy = true; render();
      var req = f.id
        ? api('/team-todos', { method: 'PATCH', body: JSON.stringify({ id: f.id, title: f.title, notes: f.notes, due_date: f.due_date, visibility: f.visibility }) })
        : api('/team-todos', { method: 'POST', body: JSON.stringify({ owner_email: f.owner_email, title: f.title, notes: f.notes, due_date: f.due_date, visibility: f.visibility }) });
      req.then(function () { todoSay(f.id ? 'Saved.' : 'Added to ' + (f.owner_email === t.data.me.email ? 'your' : todoName(f.owner_email) + '\'s') + ' calendar.'); t.form = null; t.dayOpen = f.due_date; if (f.due_date.slice(0, 7) !== t.month) t.month = f.due_date.slice(0, 7); })
        .catch(function (e) { todoSay(e.message, 'error'); })
        .then(function () { t.busy = false; loadTodos(); });
    });
    document.querySelectorAll('[data-td-done]').forEach(function (c) {
      c.addEventListener('change', function () {
        var x = todoFind(c.getAttribute('data-td-done')); if (!x) return;
        x.done = c.checked; render();
        api('/team-todos', { method: 'PATCH', body: JSON.stringify({ id: x.id, done: c.checked }) })
          .then(function (r) { Object.assign(x, r.todo); render(); })
          .catch(function (e) { x.done = !c.checked; todoSay(e.message, 'error'); render(); });
      });
    });
    document.querySelectorAll('[data-td-edit]').forEach(function (b) {
      b.addEventListener('click', function () {
        var x = todoFind(b.getAttribute('data-td-edit')); if (!x) return;
        t.form = { id: x.id, title: x.title, notes: x.notes || '', due_date: x.due_date, owner_email: x.owner_email, created_by: x.created_by, visibility: x.visibility };
        t.msg = null; render();
        var el = document.getElementById('td-title'); if (el) el.scrollIntoView({ block: 'center' });
      });
    });
    document.querySelectorAll('[data-td-del]').forEach(function (b) {
      b.addEventListener('click', function () {
        var x = todoFind(b.getAttribute('data-td-del')); if (!x) return;
        if (!confirm('Delete "' + x.title + '"?')) return;
        api('/team-todos?id=' + x.id, { method: 'DELETE' }).then(function () { todoSay('Deleted.'); }).catch(function (e) { todoSay(e.message, 'error'); }).then(loadTodos);
      });
    });
    var pp = document.querySelector('.td-people');
    if (pp) pp.addEventListener('toggle', function () { t.peopleOpen = pp.open; });
    var putPerson = function (body, okMsg) {
      api('/team-todos', { method: 'PUT', body: JSON.stringify(body) })
        .then(function (r) { t.data.people = r.people; todoSay(okMsg); return loadTodos(); })
        .catch(function (e) { todoSay(e.message, 'error'); render(); });
    };
    var add = document.getElementById('tdp-add');
    if (add) add.addEventListener('click', function () {
      var email = (document.getElementById('tdp-email').value || '').trim().toLowerCase();
      putPerson({ email: email, name: document.getElementById('tdp-name').value, reports_to: document.getElementById('tdp-to').value || null }, 'Added ' + email + '.');
    });
    document.querySelectorAll('.td-person[data-tdp]').forEach(function (row) {
      var email = row.getAttribute('data-tdp');
      row.querySelector('.js-tdp-save').addEventListener('click', function () {
        putPerson({ email: email, name: row.querySelector('.td-p-name').value, reports_to: row.querySelector('.td-p-to').value || null }, 'Saved ' + email + '.');
      });
      row.querySelector('.js-tdp-rm').addEventListener('click', function () {
        if (!confirm('Remove ' + email + ' from the list? Their to-dos stay; anyone reporting to them moves to the top.')) return;
        putPerson({ email: email, remove: true }, 'Removed ' + email + '.');
      });
    });
  }
  function readTodoForm() {
    var f = state.todo.form; if (!f) return;
    var g = function (id) { var el = document.getElementById(id); return el ? el.value : undefined; };
    if (g('td-title') !== undefined) f.title = g('td-title');
    if (g('td-notes') !== undefined) f.notes = g('td-notes');
    if (g('td-date') !== undefined) f.due_date = g('td-date');
    if (g('td-vis') !== undefined) f.visibility = g('td-vis');
    var d = state.todo.data || {};
    if (f.visibility === 'private' && f.owner_email !== (d.me && d.me.email)) f.visibility = 'up';
  }

  // ── Team access (2026-12-09, owners only) ───────────────────────────
  var ACCESS_GROUPS = [
    ['Students', ['students', 'schedule', 'batches', 'challenge']],
    ['Website', ['pricing', 'resources', 'settings']],
    ['Marketing', ['announcements', 'day-card', 'offer-poster', 'club-winner']],
    ['Watch', ['competitors', 'piracy']],
  ];
  function accessLabel(k) {
    var l = (state.access && state.access.sections) || [];
    for (var i = 0; i < l.length; i++) if (l[i][0] === k) return l[i][1];
    return k;
  }
  function accessPersonHtml(email, secs, isNew) {
    return '<div class="acc-person" data-acc-email="' + escapeHtml(email) + '">' +
      '<div class="acc-head"><b>' + escapeHtml(email) + '</b>' + (isNew ? '<span class="field-hint"> new</span>' : '') + '</div>' +
      ACCESS_GROUPS.map(function (g) {
        return '<div class="acc-group"><span class="acc-glabel">' + g[0] + '</span>' + g[1].map(function (k) {
          return '<label class="acc-check"><input type="checkbox" value="' + k + '"' + (secs.indexOf(k) !== -1 ? ' checked' : '') + '> ' + escapeHtml(accessLabel(k)) + '</label>';
        }).join('') + '</div>';
      }).join('') +
      '<div class="acc-actions"><button type="button" class="btn btn-primary btn-sm js-acc-save">Save</button>' +
      (isNew ? '<button type="button" class="btn btn-sm js-acc-cancel">Cancel</button>' : '<button type="button" class="btn btn-sm js-acc-remove">Remove limits (full access)</button>') + '</div></div>';
  }
  function renderAccessPanel() {
    var a = state.access || {}, ui = state.accessUi;
    if (!a.me || !a.me.owner) return '<div class="card"><div class="field-hint">Only the owner can change who sees what.</div></div>';
    var msg = ui.msg ? '<div class="msg ' + (ui.msgType === 'error' ? 'msg-error' : 'msg-ok') + '">' + escapeHtml(ui.msg) + '</div>' : '';
    if (!a.ready) msg += '<div class="msg msg-error">Team access isn\'t set up yet: run the SQL at the end of supabase/schema.sql. Until then everyone keeps full access.</div>';
    var people = a.people || {};
    var emails = Object.keys(people).sort();
    var list = emails.map(function (e) { return accessPersonHtml(e, people[e] || [], false); }).join('');
    if (ui.adding) list = accessPersonHtml(ui.adding, [], true) + list;
    return '<div class="card">' + msg +
      '<p class="field-hint" style="margin-top:0;">Choose what each person sees on this page, by the email they sign in with. Anyone not listed here sees everything, as before. You (the owner) always see everything. Changes apply within about a minute.</p>' +
      '<div class="acc-add"><input type="email" id="acc-email" placeholder="their sign-in email" value="' + escapeHtml(ui.email || '') + '"><button type="button" class="btn" id="acc-add-btn">Add person</button></div>' +
      (list || '<div class="field-hint">Nobody is limited yet.</div>') + '</div>';
  }
  function bindAccessPanel() {
    var ui = state.accessUi;
    var add = document.getElementById('acc-add-btn');
    if (add) add.addEventListener('click', function () {
      var e = (document.getElementById('acc-email').value || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) { ui.msg = 'Enter a valid email address.'; ui.msgType = 'error'; render(); return; }
      if (state.access.people && state.access.people[e]) { ui.msg = e + ' is already in the list below.'; ui.msgType = 'error'; render(); return; }
      ui.adding = e; ui.email = ''; ui.msg = null; render();
    });
    document.querySelectorAll('.acc-person').forEach(function (box) {
      var email = box.getAttribute('data-acc-email');
      var send = function (sections, okMsg) {
        box.querySelectorAll('button').forEach(function (b) { b.disabled = true; });
        api('/team-access', { method: 'PUT', body: JSON.stringify({ email: email, sections: sections }) }).then(function (d) {
          state.access.people = d.people; ui.adding = null; ui.msg = okMsg; ui.msgType = 'ok'; render();
        }).catch(function (e) { ui.msg = e.message; ui.msgType = 'error'; render(); });
      };
      var save = box.querySelector('.js-acc-save');
      if (save) save.addEventListener('click', function () {
        var secs = [].slice.call(box.querySelectorAll('input[type=checkbox]:checked')).map(function (c) { return c.value; });
        send(secs, 'Saved. ' + email + ' now sees ' + (secs.length ? secs.map(accessLabel).join(', ') : 'nothing') + '.');
      });
      var rm = box.querySelector('.js-acc-remove');
      if (rm) rm.addEventListener('click', function () {
        if (!confirm('Give ' + email + ' full access again?')) return;
        send(null, email + ' has full access again.');
      });
      var cancel = box.querySelector('.js-acc-cancel');
      if (cancel) cancel.addEventListener('click', function () { ui.adding = null; render(); });
    });
  }

  // ── Schedule (2026-12-02) ────────────────────────────────────────────
  // Load a batch's schedule without a developer: copy the prompt below into
  // any AI chat together with the schedule PDF, paste its reply here, check
  // the preview, publish. team-schedule.js does the checking and loading
  // (same rules as scripts/load-schedule.mjs).
  var SCHED_WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var SCHED_MO = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function schedDate(iso, withDay) {
    if (!iso) return '';
    var p = iso.split('-'), d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]));
    return (withDay ? SCHED_WD[d.getUTCDay()] + ', ' : '') + (+p[2]) + ' ' + SCHED_MO[+p[1] - 1] + ' ' + p[0];
  }
  function loadSchedule() {
    var sc = state.sched;
    sc.loading = true; sc.error = null;
    var batch = sc.batch;
    return api('/team-schedule?batch=' + encodeURIComponent(batch)).then(function (d) {
      if (sc.batch === batch) sc.info = d;
    }).catch(function (e) { sc.error = e.message; })
      .then(function () { sc.loading = false; if (state.tab === 'schedule') render(); });
  }
  function schedPrompt(info) {
    var year = (info.today || '').slice(0, 4) || String(new Date().getFullYear());
    var known = info.knownSubjects || [];
    var order = known.slice();
    (info.subjects || []).forEach(function (k) { if (order.indexOf(k) === -1) order.push(k); });
    var recent = (info.recent || []).map(function (d) {
      return schedDate(d.date) + ': ' + (d.tasks.length ? d.tasks.map(function (t) { return '[' + t.subject + '] ' + t.text; }).join(' | ') : '(no tasks)');
    }).join('\n');
    return [
      'Turn the attached study schedule into a CSV table for our progress tracker.',
      'Reply with ONLY the CSV, inside one ```csv code block. No other text.',
      '',
      'Batch: ' + info.label + '. The dates are in ' + year + ' (if the schedule runs past December, January onwards is ' + (+year + 1) + ').',
      '',
      'FORMAT',
      '- First line is the header: "Date", then one column per subject. Use only these exact column names, only the ones this schedule needs, in this order:',
      '  ' + order.map(function (x) { return '"' + x + '"'; }).join(', '),
      '- Then one line per date in the schedule, oldest first. Dates as DD/MM/YYYY.',
      '- Put every cell in double quotes. A double quote inside a task is written twice ("").',
      '- One cell = that subject\'s work for that day. If a subject has two items on the same day, put both in one cell joined with "; ".',
      '- Leave a cell empty ("") when there is nothing for that subject that day, and for placeholders such as "-", "Break", "Buffer / Catch up day", "Extra time for ...".',
      '- Include a line for every date shown, even if all its cells are empty.',
      '',
      'WHICH COLUMN',
      '- Quizzes, practice quizzes, tests and mocks go in "Quiz & Test Series".',
      '- Reasoning under uncertainty (RUU), Bayes nets, variable elimination, search and other AI topics go in "AI". Propositional or first-order logic goes in "AI (Logic)".',
      '- Revision of one subject goes in that subject\'s column (e.g. "LA Rev (Day 3/10)" goes in "Linear Algebra"). Revision of everything goes in "Revision".',
      '- If the PDF combines subjects in one column (e.g. "Calculus & AI"), split each task into its own subject\'s column using its prefix.',
      '',
      'TASK TEXT',
      '- Copy it as written. Only drop a subject prefix the column already says, such as "Calc:", "LA", "PY", "RUU:", "AI:", "Stats".',
      '- Keep notes like "(Calc Done!)" or "(Mod 3 Done)".',
      '- Do not invent, reorder, merge or reword tasks. Use a plain hyphen in ranges ("1-3", not "1–3").',
      '',
      info.lastDate
        ? 'Already loaded for this batch: ' + schedDate(info.firstDate) + ' to ' + schedDate(info.lastDate) + '. Its latest days, to keep naming consistent:\n' + recent
        : 'Nothing is loaded for this batch yet.'
    ].join('\n');
  }
  function schedDayHtml(d) {
    var pill = d.status === 'new' ? '<span class="sch-pill sch-new">New</span>'
      : d.status === 'same' ? '<span class="sch-pill sch-same">Unchanged</span>'
      : '<span class="sch-pill sch-rep">Replaces</span>';
    var list = function (tasks) {
      return tasks.length ? '<ul class="sch-tasks">' + tasks.map(function (t) {
        return '<li><b>' + escapeHtml(t.subject) + '</b> ' + escapeHtml(t.text) + '</li>';
      }).join('') + '</ul>' : '<div class="field-hint">No tasks (rest day)</div>';
    };
    return '<div class="sch-day sch-day--' + d.status + '">' +
      '<div class="sch-day-head"><span class="sch-date">' + escapeHtml(schedDate(d.date, true)) + '</span>' + pill +
        (d.lostTicks ? '<span class="sch-pill sch-lost">' + d.lostTicks + ' tick' + (d.lostTicks === 1 ? '' : 's') + ' lost (' + d.lostStudents + ' student' + (d.lostStudents === 1 ? '' : 's') + ')</span>' : '') +
      '</div>' + list(d.tasks) +
      (d.before ? '<details class="sch-before"><summary>What it replaces</summary>' + list(d.before) + '</details>' : '') +
    '</div>';
  }
  function renderSchedulePanel() {
    var sc = state.sched, info = sc.info;
    var batches = (info && info.batches) || { C: '180 Days Batch C', D: '120 Days - 70 Marks' };
    var picker = '<div class="sch-batches" role="group" aria-label="Batch">' + Object.keys(batches).map(function (b) {
      return '<button type="button" class="btn' + (b === sc.batch ? ' btn-primary' : '') + '" data-sched-batch="' + b + '">' + escapeHtml(batches[b]) + '</button>';
    }).join('') + '</div>';
    if (sc.error && !info) return '<div class="card">' + picker + '<div class="msg msg-error">' + escapeHtml(sc.error) + '</div></div>';
    if (!info || info.batch !== sc.batch) return '<div class="card">' + picker + '<div class="field-hint">Loading…</div></div>';
    var r = sc.result, stale = r && sc.checkedText !== sc.text;
    var counts = r && r.days ? r.days.reduce(function (a, d) { a[d.status] = (a[d.status] || 0) + 1; return a; }, {}) : {};
    var canPublish = r && !stale && !r.errors.length && r.days.length && (counts.new || counts.replace);
    var preview = '';
    if (r && !stale) {
      preview =
        (r.errors.length ? '<div class="msg msg-error"><b>Fix these first:</b><ul>' + r.errors.map(function (e) { return '<li>' + escapeHtml(e) + '</li>'; }).join('') + '</ul></div>' : '') +
        (r.warnings.length ? '<div class="msg sch-warn"><b>Check:</b><ul>' + r.warnings.map(function (e) { return '<li>' + escapeHtml(e) + '</li>'; }).join('') + '</ul></div>' : '') +
        (r.days.length ? '<div class="sch-summary">' + r.days.length + ' day' + (r.days.length === 1 ? '' : 's') + ', ' + schedDate(r.days[0].date) + ' to ' + schedDate(r.days[r.days.length - 1].date) + ': ' +
          [counts.new ? counts.new + ' new' : '', counts.replace ? counts.replace + ' replaced' : '', counts.same ? counts.same + ' unchanged' : ''].filter(Boolean).join(', ') + '</div>' +
          '<div class="sch-days">' + r.days.map(schedDayHtml).join('') + '</div>' : '') +
        '<div class="sch-actions"><button type="button" class="btn btn-primary" id="sched-publish"' + (canPublish && !sc.busy ? '' : ' disabled') + '>' + (sc.busy === 'publish' ? 'Publishing…' : 'Publish to the tracker') + '</button>' +
          (r.days.length && !r.errors.length && !(counts.new || counts.replace) ? '<span class="field-hint">Nothing to publish: every day is already loaded exactly like this.</span>' : '') + '</div>';
    }
    return '<div class="card sch">' +
      picker +
      '<div class="sch-status">' + (info.lastDate
        ? 'Loaded: <b>' + escapeHtml(schedDate(info.firstDate)) + '</b> to <b>' + escapeHtml(schedDate(info.lastDate)) + '</b> (' + info.dayCount + ' days, ' + info.taskCount + ' tasks).'
        : 'Nothing loaded for this batch yet.') + '</div>' +
      (sc.msg ? '<div class="msg msg-ok">' + escapeHtml(sc.msg) + '</div>' : '') +
      (sc.error ? '<div class="msg msg-error">' + escapeHtml(sc.error) + '</div>' : '') +
      '<h3 class="sch-step"><span>1</span>Copy this prompt into an AI chat</h3>' +
      '<div class="field-hint">Open ChatGPT, Gemini or Claude, attach the schedule PDF (or a screenshot of it), paste this prompt and send.</div>' +
      '<textarea id="sched-prompt" class="sch-prompt" readonly rows="8">' + escapeHtml(schedPrompt(info)) + '</textarea>' +
      '<button type="button" class="btn" id="sched-copy">Copy prompt</button>' +
      '<h3 class="sch-step"><span>2</span>Paste its reply here</h3>' +
      '<textarea id="sched-text" class="sch-input" rows="9" placeholder="&quot;Date&quot;,&quot;Calculus&quot;,&quot;AI&quot;,&quot;Quiz &amp; Test Series&quot;&#10;&quot;04/12/2026&quot;,&quot;Optimisation Part 1&quot;,&quot;&quot;,&quot;&quot;">' + escapeHtml(sc.text) + '</textarea>' +
      '<button type="button" class="btn btn-primary" id="sched-check"' + (sc.busy ? ' disabled' : '') + '>' + (sc.busy === 'check' ? 'Checking…' : 'Check') + '</button>' +
      (stale ? '<span class="field-hint" style="margin-left:10px;">Changed since the last check. Press Check again.</span>' : '') +
      (r ? '<h3 class="sch-step"><span>3</span>Check the preview, then publish</h3>' + preview : '') +
      '<div class="field-hint sch-foot">Publishing replaces those dates for this batch only (other dates and the other batch are untouched). The tracker shows it within about 5 minutes. Ticks stay as long as a task\'s subject and text don\'t change.</div>' +
    '</div>';
  }
  function bindSchedule() {
    var sc = state.sched;
    document.querySelectorAll('[data-sched-batch]').forEach(function (b) {
      b.addEventListener('click', function () {
        var v = b.getAttribute('data-sched-batch'); if (v === sc.batch) return;
        sc.batch = v; sc.info = null; sc.result = null; sc.checkedText = null; sc.msg = null; sc.error = null;
        render(); loadSchedule();
      });
    });
    var cp = document.getElementById('sched-copy'), pr = document.getElementById('sched-prompt');
    if (cp && pr) cp.addEventListener('click', function () {
      var done = function () { cp.textContent = 'Copied'; setTimeout(function () { cp.textContent = 'Copy prompt'; }, 1500); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(pr.value).then(done, function () { pr.select(); document.execCommand('copy'); done(); });
      else { pr.select(); document.execCommand('copy'); done(); }
    });
    var ta = document.getElementById('sched-text');
    if (ta) ta.addEventListener('input', function () {
      var wasFresh = sc.result && sc.checkedText === sc.text;
      sc.text = ta.value;
      if (wasFresh) { var pos = ta.selectionStart; render(); var t2 = document.getElementById('sched-text'); if (t2) { t2.focus(); t2.setSelectionRange(pos, pos); } }
    });
    var send = function (publish) {
      sc.busy = publish ? 'publish' : 'check'; sc.msg = null; sc.error = null; render();
      var text = sc.text;
      return api('/team-schedule', { method: 'POST', body: JSON.stringify({ batch: sc.batch, text: text, publish: !!publish }) })
        .then(function (d) {
          sc.result = d; sc.checkedText = text;
          if (publish && d.published) {
            sc.msg = 'Published ' + d.published.days + ' day' + (d.published.days === 1 ? '' : 's') + ' (' + d.published.tasks + ' tasks) for ' + (sc.info ? sc.info.label : sc.batch) + '. Students see it within about 5 minutes.';
            sc.text = ''; sc.result = null; sc.checkedText = null;
            return loadSchedule();
          }
        })
        .catch(function (e) { sc.error = e.message; })
        .then(function () { sc.busy = false; if (state.tab === 'schedule') render(); });
    };
    var ck = document.getElementById('sched-check');
    if (ck) ck.addEventListener('click', function () { if (!sc.text.trim()) { sc.error = 'Paste the AI\'s reply first.'; render(); return; } send(false); });
    var pb = document.getElementById('sched-publish');
    if (pb) pb.addEventListener('click', function () {
      var r = sc.result; if (!r) return;
      var rep = r.days.filter(function (d) { return d.status === 'replace'; }).length;
      var lost = r.days.reduce(function (n, d) { return n + d.lostTicks; }, 0);
      var label = sc.info ? sc.info.label : sc.batch;
      var q = 'Publish ' + r.days.filter(function (d) { return d.status !== 'same'; }).length + ' days to ' + label + '?' +
        (rep ? '\n\n' + rep + ' already-loaded day' + (rep === 1 ? ' is' : 's are') + ' replaced.' : '') +
        (lost ? '\n' + lost + ' student tick' + (lost === 1 ? '' : 's') + ' will be lost.' : '');
      if (confirm(q)) send(true);
    });
  }

  // ── Competitors (2026-11-24) ─────────────────────────────────────────
  // YouTube numbers for TAAI and competitor channels, recorded every 12 hours
  // by yt-monitor.js (lib/yt-monitor.js). Everything below is worked out in
  // the browser from the last 30 days of videos and 35 days of channel stats.
  function loadCompetitors() {
    var c = state.comp;
    c.loading = true; c.error = null; render();
    api('/team-competitors').then(function (d) {
      c.data = d; c.loaded = true; c.loading = false;
      c.error = d.ready === false ? d.error : null;
      render();
    }).catch(function (e) { c.loading = false; c.loaded = true; c.error = e.message; render(); });
  }
  function cmpMedian(a) {
    a = a.filter(function (x) { return x != null; }).sort(function (x, y) { return x - y; });
    if (!a.length) return null;
    var m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : Math.round((a[m - 1] + a[m]) / 2);
  }
  function cmpNum(n) {
    if (n == null) return '-';
    if (n >= 10000000) return (n / 10000000).toFixed(n >= 100000000 ? 0 : 1) + ' Cr';
    if (n >= 100000) return (n / 100000).toFixed(n >= 1000000 ? 0 : 1) + ' L';
    if (n >= 1000) return (n / 1000).toFixed(n >= 10000 ? 0 : 1) + 'K';
    return String(Math.round(n));
  }
  function cmpAgo(iso) {
    var h = (Date.now() - Date.parse(iso)) / 3600000;
    if (h < 1) return 'just now';
    if (h < 24) return Math.floor(h) + 'h ago';
    var d = Math.floor(h / 24);
    return d + ' day' + (d === 1 ? '' : 's') + ' ago';
  }
  function cmpRows() {
    var c = state.comp, d = c.data, now = Date.now(), from = now - c.period * 86400000;
    var startDay = new Date(from + 5.5 * 3600000).toISOString().slice(0, 10);
    return d.channels.filter(function (ch) { return ch.active; }).map(function (ch) {
      var st = d.stats.filter(function (x) { return x.channel_id === ch.channel_id; });
      var last = st[st.length - 1] || null;
      var before = st.filter(function (x) { return x.taken_on <= startDay; }).pop() || null;
      var base = before || st[0] || null;
      var vids = d.videos.filter(function (v) { return v.channel_id === ch.channel_id && Date.parse(v.published_at) >= from; });
      var longf = vids.filter(function (v) { return v.kind !== 'short'; });
      var shorts = vids.filter(function (v) { return v.kind === 'short'; });
      var views = vids.reduce(function (a, v) { return a + (v.views || 0); }, 0);
      var eng = vids.filter(function (v) { return v.views; });
      var engV = eng.reduce(function (a, v) { return a + v.views; }, 0);
      var engL = eng.reduce(function (a, v) { return a + (v.likes || 0) + (v.comments || 0); }, 0);
      var top = vids.slice().sort(function (a, b) { return (b.views || 0) - (a.views || 0); })[0] || null;
      return {
        ch: ch,
        name: ch.label || ch.title || ch.handle,
        subs: last ? last.subscribers : null,
        gained: last && base && base.taken_on !== last.taken_on && last.subscribers != null && base.subscribers != null ? last.subscribers - base.subscribers : null,
        gainedSince: before ? null : (base ? base.taken_on : null),
        uploads: vids.length, nLong: longf.filter(function (v) { return v.kind !== 'live'; }).length, nLive: vids.filter(function (v) { return v.kind === 'live'; }).length, nShort: shorts.length,
        views: views,
        medLong: cmpMedian(longf.map(function (v) { return v.views; })),
        medShort: cmpMedian(shorts.map(function (v) { return v.views; })),
        med24: cmpMedian(longf.map(function (v) { return v.views_24h; })),
        eng: engV ? engL / engV * 100 : null,
        top: top
      };
    });
  }
  var CMP_COLS = [
    ['name', 'Channel'], ['subs', 'Subs'], ['gained', 'Gained'], ['uploads', 'Uploads'], ['views', 'Views'],
    ['medLong', 'Median / video'], ['medShort', 'Median / Short'], ['med24', 'Median day 1'], ['eng', 'Engagement']
  ];
  function renderCompetitorsTabs() {
    var v = state.comp.view;
    return '<div class="tabs subtabs">' + [['youtube', 'YouTube'], ['insights', 'Insights'], ['market', 'Whole market'], ['courses', 'Courses'], ['season', 'Through the year'], ['web', 'Websites']].map(function (x) {
      return '<button type="button" class="tab-btn' + (v === x[0] ? ' active' : '') + '" data-cmpview="' + x[0] + '">' + x[1] + '</button>';
    }).join('') + '</div>';
  }
  function renderCompetitors() {
    return state.comp.view === 'web' ? renderWebWatch() : state.comp.view === 'insights' ? renderCmpInsightsTab() : state.comp.view === 'season' ? renderCmpSeason() : state.comp.view === 'market' ? renderCmpMarket() : state.comp.view === 'courses' ? renderCmpCourses() : renderCmpYoutube();
  }
  function renderCmpYoutube() {
    var c = state.comp, d = c.data;
    if (c.loading && !c.loaded) return '<div class="card"><div class="field-hint">Loading…</div></div>';
    if (c.error && !d) return '<div class="card"><div class="msg msg-error">' + escapeHtml(c.error) + '</div></div>';
    if (!d || d.ready === false) return '<div class="card"><div class="msg msg-error">Not set up yet: the developer needs to run the competitor monitor SQL first.' + (c.error ? ' (' + escapeHtml(c.error) + ')' : '') + '</div></div>';
    var rows = cmpRows();
    var k = c.sort, dir = c.sortDir;
    rows.sort(function (a, b) {
      if (k === 'name') return dir * String(a.name).localeCompare(String(b.name));
      var x = a[k], y = b[k];
      if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1;
      return dir * (x - y);
    });
    var best = {};
    ['subs', 'gained', 'uploads', 'views', 'medLong', 'medShort', 'med24', 'eng'].forEach(function (key) {
      var vals = rows.map(function (r) { return r[key]; }).filter(function (v) { return v != null; });
      best[key] = vals.length ? Math.max.apply(null, vals) : null;
    });
    var run = d.lastRun;
    var head = '<div class="cmp-head">' +
      '<div class="field-hint">' + (d.keyReady
        ? 'Numbers from the YouTube API, recorded every 12 hours.'
        : 'Running on YouTube\'s public feeds: only each channel\'s latest 15 videos, and no subscriber or comment counts. Add the YouTube API key in Netlify for the full picture.') +
        (run ? ' Last update ' + escapeHtml(cmpAgo(run.ran_at)) + (run.error ? ' (some channels failed: ' + escapeHtml(run.error) + ')' : '') + '.' : ' No data recorded yet: press Refresh now.') + '</div>' +
      '<div class="cmp-head-actions">' +
        '<div class="tabs cmp-period">' + [[1, '24 hours'], [3, '3 days'], [7, '7 days'], [30, '30 days']].map(function (p) {
          return '<button type="button" class="tab-btn' + (c.period === p[0] ? ' active' : '') + '" data-cmpperiod="' + p[0] + '">' + p[1] + '</button>';
        }).join('') + '</div>' +
        '<button type="button" class="btn" id="cmp-refresh"' + (c.busy ? ' disabled' : '') + '>' + (c.busy ? 'Updating…' : '↻ Refresh now') + '</button>' +
      '</div></div>';
    var table = '<div class="students-table-wrap"><table class="students-table cmp-table"><thead><tr>' +
      CMP_COLS.map(function (col) {
        return '<th class="' + (col[0] === k ? 'sorted' : '') + '" data-cmpsort="' + col[0] + '">' + escapeHtml(col[1]) + (col[0] === 'gained' || col[0] === 'uploads' || col[0] === 'views' ? ' <span class="cmp-per">(' + (c.period === 1 ? '24h' : c.period + 'd') + ')</span>' : '') + (col[0] === k ? (dir < 0 ? ' ↓' : ' ↑') : '') + '</th>';
      }).join('') + '</tr></thead><tbody>' +
      rows.map(function (r) {
        var cell = function (key, txt) { return '<td class="cmp-n' + (r[key] != null && r[key] === best[key] && rows.length > 1 ? ' cmp-best' : '') + '">' + txt + '</td>'; };
        return '<tr class="' + (r.ch.is_us ? 'cmp-us' : '') + '">' +
          '<td class="cmp-ch">' + (r.ch.thumbnail ? '<img src="' + escapeHtml(r.ch.thumbnail) + '" alt="" loading="lazy">' : '<span class="cmp-av">' + escapeHtml(String(r.name).charAt(0)) + '</span>') +
            '<div><a href="https://www.youtube.com/' + (r.ch.handle ? '@' + escapeHtml(r.ch.handle) : 'channel/' + escapeHtml(r.ch.channel_id)) + '" target="_blank" rel="noopener">' + escapeHtml(r.name) + '</a>' + (r.ch.is_us ? ' <span class="cmp-you">You</span>' : '') +
            (r.ch.handle ? '<div class="field-hint">@' + escapeHtml(r.ch.handle) + '</div>' : '') + '</div></td>' +
          cell('subs', cmpNum(r.subs)) +
          cell('gained', r.gained == null ? '-' : (r.gained > 0 ? '+' : '') + cmpNum(r.gained) + (r.gainedSince ? '<div class="field-hint">since ' + escapeHtml(pirFmtDate(r.gainedSince)) + '</div>' : '')) +
          cell('uploads', r.uploads + '<div class="field-hint">' + r.nLong + ' video' + (r.nLong === 1 ? '' : 's') + ' · ' + r.nShort + ' short' + (r.nShort === 1 ? '' : 's') + (r.nLive ? ' · ' + r.nLive + ' live' : '') + '</div>') +
          cell('views', cmpNum(r.views)) + cell('medLong', cmpNum(r.medLong)) + cell('medShort', cmpNum(r.medShort)) + cell('med24', cmpNum(r.med24)) +
          cell('eng', r.eng == null ? '-' : r.eng.toFixed(1)) +
        '</tr>';
      }).join('') + '</tbody></table></div>' +
      '<div class="field-hint" style="margin-top:8px;">Uploads, Views and the medians count only videos published in the chosen period. Median / video and Median / Short are the middle view counts of those uploads. Median day 1 is the views a video had about 24 hours after going up, so new and old videos compare fairly; it fills in as the monitor runs. Engagement is likes plus comments per 100 views. The best value in each column is highlighted.</div>';
    return '<div class="card">' +
      (c.msg ? '<div class="msg ' + (c.msgType === 'error' ? 'msg-error' : 'msg-ok') + '">' + escapeHtml(c.msg) + '</div>' : '') +
      head + table + renderCmpInsights() + renderCmpVideos() + renderCmpChannels() +
    '</div>';
  }
  // ── Best videos / what's working / ideas (2026-11-25) ──────────────
  // "Not organized like which video performed the best in which time and
  // what kind of videos we can make". A video is measured against its own
  // channel's usual views for that format (median of the channel's videos
  // over 30 days, at least a day old): 3.0× means three times what that
  // channel normally gets, so a small channel's hit isn't buried under a big
  // channel's ordinary upload.
  var CMP_TOPICS = [
    ['Exam strategy and time left', /last \d+ (days|months)|strategy|roadmap|\bplan\b|time (kam|left)|panic|revision|how to (prepare|crack|study)|preparation tips|kaise kare/i],
    ['Mock tests and PYQs', /mock|test series|pyq|previous year|practice question|most expected/i],
    ['Marks, rank and cutoffs', /marks|cutoff|cut-off|\brank\b|\bair\b|score|percentile/i],
    ['Jobs, PSUs and careers', /psu|recruitment|\bjobs?\b|placement|salary|career|bhel|nsic|scientist|isro|drdo|product compan/i],
    ['IIT, M.Tech and abroad', /\biit|m\.?tech|iisc|abroad|admission/i],
    ['Toppers and stories', /topper|story|felicitation|interview|journey|success/i],
    ['General Aptitude', /aptitude/i],
    ['Subject lectures', /lecture|one shot|\b\d{1,2}\s*[:|]|\b0\d\b|algorithm|data structure|probability|statistic|linear algebra|calculus|machine learning|\bml\b|artificial intelligence|\bai\b|dbms|python|network|operating system|compiler|theory of computation|digital|inference/i],
    ['Motivation and mindset', /motivat|mindset|focus|discipline|reels|mistake|reality|tier-?3|don'?t|study smarter|faster/i]
  ];
  function cmpScored(periodDays) {
    var c = state.comp, d = c.data, now = Date.now(), period = periodDays || c.period, from = now - period * 86400000;
    var names = {}; d.channels.forEach(function (ch) { names[ch.channel_id] = ch; });
    // Up to 3 days (2026-11-25, "3 day trending topics"): a 1-day-old video
    // hasn't had time to collect its views, so short windows compare views
    // per day with the channel's usual views per day instead of totals.
    var perDay = period <= 3;
    var val = function (v) { var age = Math.max(1, (now - Date.parse(v.published_at)) / 86400000); return perDay ? (v.views || 0) / age : (v.views || 0); };
    // Per day, a new video is compared with the channel's other recent ones
    // (1 to 7 days old): month-old videos' daily views have faded, which made
    // ordinary new uploads look like 15× hits. Too few recent ones: all 30 days.
    var groups = {}, recent = {};
    d.videos.forEach(function (v) {
      var age = now - Date.parse(v.published_at);
      if (age < 86400000) return;
      var k = v.channel_id + '|' + (v.kind || 'video'); (groups[k] = groups[k] || []).push(val(v));
      if (age <= 7 * 86400000) (recent[k] = recent[k] || []).push(val(v));
    });
    if (perDay) Object.keys(recent).forEach(function (k) { if (recent[k].length >= 3) groups[k] = recent[k]; });
    var base = {}; Object.keys(groups).forEach(function (k) { base[k] = cmpMedian(groups[k]); });
    return d.videos.filter(function (v) { return Date.parse(v.published_at) >= from && names[v.channel_id] && names[v.channel_id].active; }).map(function (v) {
      var b = base[v.channel_id + '|' + (v.kind || 'video')];
      var age = (now - Date.parse(v.published_at)) / 86400000;
      return { v: v, ch: names[v.channel_id], score: b ? val(v) / b : null, age: age, settled: age >= 1 };
    });
  }
  function cmpX(x) { return x == null ? '-' : (x >= 10 ? Math.round(x) : x.toFixed(1)) + '×'; }
  function cmpBestRow(r, i) {
    var v = r.v;
    return '<a class="cmp-best-row' + (r.ch.is_us ? ' is-us' : '') + '" href="https://www.youtube.com/' + (v.kind === 'short' ? 'shorts/' : 'watch?v=') + escapeHtml(v.video_id) + '" target="_blank" rel="noopener">' +
      '<span class="cmp-best-n">' + (i + 1) + '</span>' +
      '<img loading="lazy" alt="" src="https://i.ytimg.com/vi/' + escapeHtml(v.video_id) + '/mqdefault.jpg">' +
      '<span class="cmp-best-body"><b>' + escapeHtml(v.title) + '</b><span class="field-hint">' + escapeHtml(r.ch.label || r.ch.title) + (r.ch.is_us ? ' (you)' : '') + ' · ' + escapeHtml(cmpAgo(v.published_at)) + ' · ' + cmpNum(v.views) + ' views</span></span>' +
      '<span class="cmp-x' + (r.score >= 2 ? ' is-hot' : r.score < 1 ? ' is-cold' : '') + '" title="Views compared with this channel\'s usual for this format">' + cmpX(r.score) + '</span></a>';
  }
  function renderCmpInsights() {
    var c = state.comp, per = c.period === 1 ? '24 hours' : c.period + ' days';
    var rows = cmpScored(), ranked = rows.filter(function (r) { return r.settled && r.score != null; });
    var best = function (kinds) {
      return ranked.filter(function (r) { return kinds.indexOf(r.v.kind || 'video') !== -1; }).sort(function (a, b) { return b.score - a.score; }).slice(0, 8);
    };
    var kind = c.bestKind;
    var list = best(kind === 'short' ? ['short'] : ['video', 'live']);
    var fresh = rows.filter(function (r) { return !r.settled; }).length;
    var bestHtml = '<h3 class="cmp-h">Best videos in the last ' + per + '</h3>' +
      '<div class="field-hint" style="margin-bottom:10px;">' + (c.period <= 3
        ? 'Ranked by views per day against each channel\'s usual for that format, so a video posted yesterday competes fairly with one from three days ago: 3.0× means it is pulling three times the daily views that channel normally gets. '
        : 'Ranked by views against each channel\'s usual for that format: 3.0× means three times the views that channel normally gets, so a small channel\'s hit counts as much as a big channel\'s. ') + (fresh ? fresh + ' video' + (fresh === 1 ? ' is' : 's are') + ' under a day old and not ranked yet.' : '') + '</div>' +
      '<div class="tabs subtabs" style="margin-bottom:10px;"><button type="button" class="tab-btn' + (kind !== 'short' ? ' active' : '') + '" data-cmpbest="video">Videos</button><button type="button" class="tab-btn' + (kind === 'short' ? ' active' : '') + '" data-cmpbest="short">Shorts</button></div>' +
      (list.length ? '<div class="cmp-best-list">' + list.map(cmpBestRow).join('') + '</div>' : '<div class="field-hint">Nothing to rank in this period yet' + (c.period === 1 ? ': try 7 days.' : '.') + '</div>');
    // Topics: each video goes to the first topic its title matches.
    var topics = CMP_TOPICS.map(function (t) { return { name: t[0], re: t[1], rows: [] }; });
    var other = { name: 'Other', rows: [] };
    ranked.filter(function (r) { return !r.ch.is_us; }).forEach(function (r) {
      var t = topics.filter(function (x) { return x.re.test(r.v.title); })[0] || other; t.rows.push(r);
    });
    var trows = topics.concat([other]).filter(function (t) { return t.rows.length; }).map(function (t) {
      t.med = cmpMedian(t.rows.map(function (r) { return Math.round(r.score * 100); })) / 100;
      t.top = t.rows.slice().sort(function (a, b) { return b.score - a.score; })[0];
      return t;
    }).sort(function (a, b) { return b.med - a.med; });
    var topicsHtml = '<h3 class="cmp-h">What\'s working in the last ' + per + ' <span class="field-hint">competitor videos, grouped by title</span></h3>' +
      (trows.length ? '<table class="web-ptable cmp-topics"><thead><tr><th>Topic</th><th class="web-pr">Videos</th><th class="web-pr">Typical</th><th>Best one</th></tr></thead><tbody>' + trows.map(function (t) {
        return '<tr><td><b>' + escapeHtml(t.name) + '</b></td><td class="web-pr">' + t.rows.length + '</td><td class="web-pr"><span class="cmp-x' + (t.med >= 1.5 ? ' is-hot' : t.med < 1 ? ' is-cold' : '') + '">' + cmpX(t.med) + '</span></td>' +
          '<td class="cmp-topic-best"><a href="https://www.youtube.com/' + (t.top.v.kind === 'short' ? 'shorts/' : 'watch?v=') + escapeHtml(t.top.v.video_id) + '" target="_blank" rel="noopener">' + escapeHtml(t.top.v.title) + '</a><span class="field-hint"> · ' + escapeHtml(t.top.ch.label || t.top.ch.title) + ' · ' + cmpX(t.top.score) + '</span></td></tr>';
      }).join('') + '</tbody></table><div class="field-hint" style="margin-top:6px;">Typical is the middle score of the topic\'s videos: above 1.0× the topic beats channels\' usual, below 1.0× it does worse.</div>'
        : '<div class="field-hint">Not enough settled videos in this period yet.</div>');
    return bestHtml + topicsHtml + renderCmpIdeas();
  }
  function renderCmpIdeas() {
    var c = state.comp, per = c.period === 1 ? '24 hours' : c.period + ' days';
    var doc = c.ideas[c.period];
    var btn = '<button type="button" class="btn btn-primary" id="cmp-ideas"' + (c.ideasBusy ? ' disabled' : '') + '>' + (c.ideasBusy ? 'Thinking… (about a minute)' : (doc && !doc.error ? '↻ New ideas from the last ' + per : '✨ Suggest videos from the last ' + per)) + '</button>';
    var body = '';
    if (doc === undefined) body = '<div class="field-hint">Loading…</div>';
    else if (doc && doc.error) body = '<div class="msg msg-error">Couldn\'t make ideas: ' + escapeHtml(doc.error) + '</div>';
    else if (doc) {
      body = '<div class="field-hint">Made ' + escapeHtml(cmpAgo(doc.generatedAt)) + ' from ' + doc.videosConsidered + ' competitor videos by Claude. Check facts before you publish.</div>' +
        '<p class="cmp-ideas-sum">' + escapeHtml(doc.summary) + '</p>' +
        '<div class="cmp-ideas">' + (doc.ideas || []).map(function (it) {
          return '<div class="cmp-idea"><div class="cmp-idea-top"><span class="cmp-idea-fmt">' + escapeHtml(it.format) + '</span><b>' + escapeHtml(it.title) + '</b></div>' +
            '<div class="cmp-idea-hook">“' + escapeHtml(it.hook) + '”</div>' +
            '<div class="cmp-idea-why">' + escapeHtml(it.why) + '</div>' +
            ((it.based_on || []).length ? '<div class="field-hint">Based on: ' + it.based_on.map(escapeHtml).join(' · ') + '</div>' : '') + '</div>';
        }).join('') + '</div>' +
        ((doc.working || []).length ? '<details class="cmp-working"><summary>What Claude saw working (' + doc.working.length + ')</summary>' + doc.working.map(function (w) {
          return '<div class="cmp-work"><b>' + escapeHtml(w.pattern) + '</b><div class="field-hint">' + escapeHtml(w.evidence) + '</div></div>';
        }).join('') + '</details>' : '');
    } else body = '<div class="field-hint">No ideas for this period yet. Press the button: Claude reads the competitor videos of the last ' + per + ', finds what beat their usual, and suggests GATE DA videos TAAI could make, each with a title, opening line and the evidence.</div>';
    return '<div class="cmp-ideas-card"><div class="cmp-ideas-head"><h3 class="cmp-h" style="margin:0;">Video ideas for TAAI</h3>' + btn + '</div>' +
      (c.ideasErr ? '<div class="msg msg-error">' + escapeHtml(c.ideasErr) + '</div>' : '') + body + '</div>';
  }
  function loadCmpIdeas(days) {
    var c = state.comp;
    if (c.ideas[days] !== undefined) return;
    api('/team-competitors?ideas=' + days).then(function (r) { c.ideas[days] = r.ideas || null; render(); }).catch(function () { c.ideas[days] = null; render(); });
  }
  function cmpMakeIdeas() {
    var c = state.comp, days = c.period;
    c.ideasBusy = true; c.ideasErr = null; render();
    api('/team-competitors', { method: 'POST', body: JSON.stringify({ action: 'ideas', days: days }) }).then(function (r) {
      var since = Date.parse(r.at) - 5000, tries = 0;
      (function poll() {
        tries++;
        api('/team-competitors?ideas=' + days).then(function (x) {
          var doc = x.ideas;
          if (doc && Date.parse(doc.generatedAt) >= since) { c.ideas[days] = doc; c.ideasBusy = false; render(); return; }
          if (tries >= 40) { c.ideasBusy = false; c.ideasErr = 'Still working after 3 minutes. Reload the page in a bit.'; render(); return; }
          setTimeout(poll, 5000);
        }).catch(function () { if (tries < 40) setTimeout(poll, 5000); else { c.ideasBusy = false; render(); } });
      })();
    }).catch(function (e) { c.ideasBusy = false; c.ideasErr = e.message; render(); });
  }
  function renderCmpVideos() {
    var c = state.comp, d = c.data, now = Date.now(), from = now - c.period * 86400000;
    var names = {}; d.channels.forEach(function (ch) { names[ch.channel_id] = ch; });
    var q = (c.vq || '').toLowerCase();
    var list = d.videos.filter(function (v) {
      if (Date.parse(v.published_at) < from) return false;
      if (!names[v.channel_id] || !names[v.channel_id].active) return false;
      if (c.vchannel !== 'all' && v.channel_id !== c.vchannel) return false;
      if (c.vkind !== 'all' && (v.kind || 'video') !== c.vkind) return false;
      if (q && String(v.title).toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
    var perDay = function (v) { return (v.views || 0) / Math.max(1, (now - Date.parse(v.published_at)) / 86400000); }; // under a day old counts as one day, so a 10-hour-old video isn't scaled up
    var sorters = {
      views: function (a, b) { return (b.views || 0) - (a.views || 0); },
      perday: function (a, b) { return perDay(b) - perDay(a); },
      first: function (a, b) { return (b.views_24h == null ? -1 : b.views_24h) - (a.views_24h == null ? -1 : a.views_24h); },
      comments: function (a, b) { return (b.comments || 0) - (a.comments || 0); },
      newest: function (a, b) { return Date.parse(b.published_at) - Date.parse(a.published_at); }
    };
    list.sort(sorters[c.vsort] || sorters.views);
    var shown = list.slice(0, c.vlimit);
    var opt = function (v, l, cur) { return '<option value="' + v + '"' + (cur === v ? ' selected' : '') + '>' + l + '</option>'; };
    return '<h3 class="cmp-h">All videos <span class="field-hint">' + list.length + ' in the last ' + (c.period === 1 ? '24 hours' : c.period + ' days') + '</span></h3>' +
      '<div class="chal-toolbar cmp-vtools">' +
        '<select id="cmp-vchannel">' + opt('all', 'All channels', c.vchannel) + d.channels.filter(function (ch) { return ch.active; }).map(function (ch) { return opt(ch.channel_id, escapeHtml(ch.label || ch.title), c.vchannel); }).join('') + '</select>' +
        '<select id="cmp-vkind">' + opt('all', 'All types', c.vkind) + opt('video', 'Videos', c.vkind) + opt('short', 'Shorts', c.vkind) + opt('live', 'Live streams', c.vkind) + '</select>' +
        '<select id="cmp-vsort">' + opt('views', 'Most views', c.vsort) + opt('perday', 'Most views per day', c.vsort) + opt('first', 'Most first-day views', c.vsort) + opt('comments', 'Most comments', c.vsort) + opt('newest', 'Newest', c.vsort) + '</select>' +
        '<input type="search" id="cmp-vq" placeholder="Search titles" value="' + escapeHtml(c.vq || '') + '">' +
      '</div>' +
      (shown.length ? '<div class="cmp-vlist">' + shown.map(function (v) {
        var ch = names[v.channel_id];
        return '<a class="cmp-v' + (ch.is_us ? ' cmp-v-us' : '') + '" href="https://www.youtube.com/' + (v.kind === 'short' ? 'shorts/' : 'watch?v=') + escapeHtml(v.video_id) + '" target="_blank" rel="noopener">' +
          '<span class="cmp-vthumb' + (v.kind === 'short' ? ' is-short' : '') + '"><img loading="lazy" alt="" src="https://i.ytimg.com/vi/' + escapeHtml(v.video_id) + '/mqdefault.jpg">' +
            (v.kind === 'short' ? '<i>Short</i>' : v.kind === 'live' ? '<i>Live</i>' : v.duration_s ? '<i>' + (v.duration_s >= 3600 ? Math.floor(v.duration_s / 3600) + ':' + String(Math.floor(v.duration_s / 60) % 60).padStart(2, '0') : Math.floor(v.duration_s / 60)) + ':' + String(v.duration_s % 60).padStart(2, '0') + '</i>' : '') + '</span>' +
          '<span class="cmp-vbody"><b>' + escapeHtml(v.title) + '</b>' +
            '<span class="field-hint">' + escapeHtml(ch.label || ch.title) + (ch.is_us ? ' (you)' : '') + ' · ' + escapeHtml(cmpAgo(v.published_at)) + '</span>' +
            '<span class="cmp-vstats"><span><b>' + cmpNum(v.views) + '</b> views</span><span><b>' + cmpNum(perDay(v)) + '</b>/day</span>' +
              (v.views_24h != null ? '<span><b>' + cmpNum(v.views_24h) + '</b> first day</span>' : '') +
              (v.likes != null ? '<span><b>' + cmpNum(v.likes) + '</b> likes</span>' : '') +
              (v.comments != null ? '<span><b>' + cmpNum(v.comments) + '</b> comments</span>' : '') + '</span>' +
          '</span></a>';
      }).join('') + '</div>' + (list.length > shown.length ? '<button type="button" class="btn" id="cmp-more" style="margin-top:10px;">Show more (' + (list.length - shown.length) + ' left)</button>' : '')
      : '<div class="field-hint">No videos match.</div>');
  }
  function renderCmpChannels() {
    var c = state.comp, d = c.data;
    return '<details class="cmp-manage"><summary>Channels monitored (' + d.channels.filter(function (ch) { return ch.active; }).length + ')</summary>' +
      '<div class="cmp-chlist">' + d.channels.map(function (ch) {
        return '<div class="cmp-chrow' + (ch.active ? '' : ' is-off') + '"><span>' + escapeHtml(ch.label || ch.title) + (ch.handle ? ' <span class="field-hint">@' + escapeHtml(ch.handle) + '</span>' : '') + (ch.active ? '' : ' <span class="field-hint">(stopped)</span>') + '</span>' +
          (ch.is_us ? '<span class="field-hint">your channel</span>' : '<button type="button" class="btn btn-small js-cmp-toggle" data-id="' + escapeHtml(ch.channel_id) + '" data-on="' + (ch.active ? '1' : '0') + '">' + (ch.active ? 'Stop monitoring' : 'Monitor again') + '</button>') + '</div>';
      }).join('') + '</div>' +
      '<div class="chal-toolbar" style="margin-top:12px;"><input type="text" id="cmp-add-input" placeholder="Channel link or @handle"><input type="text" id="cmp-add-label" placeholder="Short name (optional)"><button type="button" class="btn btn-primary" id="cmp-add"' + (c.busy ? ' disabled' : '') + '>Add channel</button></div>' +
      '<div class="field-hint">A new channel shows up after the next update (press Refresh now to update straight away). Stopping keeps its past numbers.</div>' +
    '</details>';
  }

  // ── Through the year (2026-11-25) ─────────────────────────────────────
  // "Next year, what kind of videos run well at which time of the year."
  // Every video 30+ days old (team-competitors.js ?season=1), grouped by the
  // calendar month it went up in, any year. A video's score is its views
  // against the same channel's videos of the same format published within
  // 45 days either side of it, so a video is only compared with ones of a
  // similar age: monitored videos stop at about 30 days of views, the ones
  // loaded with "Load the past 12 months" have their views to date.
  var SEASON_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var SEASON_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  // What the GATE year usually looks like in each month (typical pattern, dates move every year).
  var SEASON_NOTES = [
    'Last weeks before GATE: revision, admit cards, mocks', 'GATE exam month', 'Answer keys, results and scorecards',
    'IIT / IISc M.Tech and MS applications, COAP', 'Admission rounds and offers', 'Admissions close, new batches start',
    'Fresh start for the next GATE', 'GATE registration opens', 'Registration, syllabus and strategy',
    'Registration closes, first full revisions', 'Mock tests and final stretch begins', 'Revision and full-length mocks'
  ];
  // ── Insights tab (2026-11-27): alerts, topic gaps, posting times,
  // subscriber growth, thumbnail wall, what students ask in comments. All
  // worked out in the browser from the data the YouTube tab already loads,
  // plus small extra reads (?alerts, ?growth ~2 KB, ?comments).
  function insState() {
    var c = state.comp;
    c.ins = c.ins || { gapDays: 30, wallDays: 7, wallKind: 'video', cdays: 7, comments: {}, alerts: null, growth: null, loaded: false };
    return c.ins;
  }
  function loadCmpInsights() {
    var c = state.comp, I = insState();
    if (!c.loaded && !c.loading) loadCompetitors();
    if (I.loading || I.loaded) return;
    I.loading = true;
    Promise.all([
      api('/team-competitors?alerts=1').catch(function () { return { sent: [] }; }),
      api('/team-competitors?growth=1').catch(function () { return { growth: [] }; })
    ]).then(function (r) { I.alerts = r[0].sent || []; I.growth = r[1].growth || []; I.loading = false; I.loaded = true; render(); });
    loadCmpComments(I.cdays);
  }
  function loadCmpComments(days) {
    var I = insState();
    if (I.comments[days] !== undefined) return;
    api('/team-competitors?comments=' + days).then(function (r) { I.comments[days] = r.comments || null; render(); }).catch(function () { I.comments[days] = null; render(); });
  }
  function insWeekdayHourIST(iso) {
    var d = new Date(Date.parse(iso) + 5.5 * 3600000);
    return { wd: (d.getUTCDay() + 6) % 7, h: d.getUTCHours() };
  }
  var INS_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  var INS_BLOCKS = [[6, 9, '6-9 AM'], [9, 12, '9-12'], [12, 15, '12-3 PM'], [15, 18, '3-6'], [18, 21, '6-9 PM'], [21, 24, '9-12'], [0, 6, 'Night']];
  function insBlock(h) { for (var i = 0; i < INS_BLOCKS.length; i++) if (h >= INS_BLOCKS[i][0] && h < INS_BLOCKS[i][1]) return i; return 6; }
  function insVideoLink(id, kind) { return 'https://www.youtube.com/' + (kind === 'short' ? 'shorts/' : 'watch?v=') + id; }
  function renderCmpInsightsTab() {
    var c = state.comp, I = insState(), d = c.data;
    if ((c.loading && !c.loaded) || !I.loaded) return '<div class="card"><div class="field-hint">Loading…</div></div>';
    if (!d || d.ready === false) return '<div class="card"><div class="msg msg-error">Not set up yet: the developer needs to run the competitor monitor SQL first.</div></div>';
    return '<div class="card">' +
      (I.msg ? '<div class="msg ' + (I.msgType === 'error' ? 'msg-error' : 'msg-ok') + '">' + escapeHtml(I.msg) + '</div>' : '') +
      insAlertsHtml() + insGapsHtml() + insWhenHtml() + insGrowthHtml() + insWallHtml() + insCommentsHtml() +
    '</div>';
  }
  // 1. Breakout alerts already sent to Discord.
  function insAlertsHtml() {
    var I = insState(), list = (I.alerts || []).slice(0, 15);
    return '<h3 class="cmp-h" style="margin-top:0;">🔥 Breakout alerts</h3>' +
      '<div class="field-hint" style="margin-bottom:10px;">After every 12-hourly update, a competitor video that is 3 to 48 hours old, about the exam, has 1,000+ views and is pulling 3× or more its channel\'s usual daily views is added here. Every Monday at 9 AM the week\'s list goes to the team reminders channel on Discord as one message (top 10).</div>' +
      (list.length ? '<div class="ins-alerts">' + list.map(function (a) {
        return '<a class="ins-alert" href="' + escapeHtml(insVideoLink(a.video_id, a.kind)) + '" target="_blank" rel="noopener">' +
          '<img loading="lazy" alt="" src="https://i.ytimg.com/vi/' + escapeHtml(a.video_id) + '/mqdefault.jpg">' +
          '<span><b>' + escapeHtml(a.title) + '</b><span class="field-hint">' + escapeHtml(a.channel) + ' · ' + cmpNum(a.views) + ' views when spotted · ' + escapeHtml(cmpAgo(a.at)) +
          (a.posted ? ' · sent to Discord' : a.postError ? ' · not sent: ' + escapeHtml(a.postError) : ' · goes out Monday') + '</span></span>' +
          '<span class="cmp-x is-hot">' + a.score + '×</span></a>';
      }).join('') + '</div>' : '<div class="field-hint">None yet. The first ones arrive with the next update after this goes live.</div>');
  }
  // 3. Topic gaps: which topics each channel covered, and where competitors
  // are getting views on something TAAI hasn't posted about.
  function insGapsHtml() {
    var c = state.comp, I = insState(), days = I.gapDays, d = c.data, now = Date.now(), from = now - days * 86400000;
    var chans = d.channels.filter(function (ch) { return ch.active; });
    var rows = cmpScored(30).filter(function (r) { return r.settled; });
    if (days > 30) {
      if (!(c.season && c.season.loaded)) { if (!(c.season && c.season.loading)) setTimeout(loadCmpSeason, 0); return insGapsShell('<div class="field-hint">Loading older videos…</div>'); }
      seasonScored().forEach(function (r) {
        if (r.v.t >= from && r.ch.active) rows.push({ v: { channel_id: r.v.channel_id, title: r.v.title, kind: r.v.kind }, ch: r.ch, score: r.score, settled: true });
      });
    }
    var T = CMP_TOPICS.map(function (t, i) { return { name: t[0], i: i, by: {}, scores: [], us: 0, them: 0 }; });
    T.push({ name: 'Everything else', i: CMP_TOPICS.length, by: {}, scores: [], us: 0, them: 0 });
    rows.forEach(function (r) {
      var t = T[seasonTopic(r.v.title || '')];
      t.by[r.v.channel_id] = (t.by[r.v.channel_id] || 0) + 1;
      if (r.ch.is_us) t.us++; else { t.them++; if (r.score != null) t.scores.push(r.score); }
    });
    T.forEach(function (t) { t.med = t.scores.length >= 3 ? cmpMedian(t.scores.map(function (x) { return Math.round(x * 100); })) / 100 : null; t.gap = t.them >= 3 && t.us === 0 && t.i < CMP_TOPICS.length; });
    T.sort(function (a, b) { return (b.gap - a.gap) || ((b.med || 0) - (a.med || 0)); });
    var us = chans.filter(function (ch) { return ch.is_us; }), them = chans.filter(function (ch) { return !ch.is_us; });
    var cols = us.concat(them);
    var table = '<div class="students-table-wrap"><table class="students-table ins-gaps"><thead><tr><th>Topic</th><th title="Median score of competitor videos on this topic">Works?</th>' +
      cols.map(function (ch) { return '<th class="' + (ch.is_us ? 'ins-us' : '') + '">' + escapeHtml(ch.label || ch.title) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      T.map(function (t) {
        return '<tr class="' + (t.gap ? 'ins-gap-row' : '') + '"><td><b>' + escapeHtml(t.name) + '</b>' + (t.gap ? ' <span class="ins-gap-tag">Gap</span>' : '') + '</td>' +
          '<td class="cmp-n"><span class="cmp-x' + (t.med >= 1.2 ? ' is-hot' : t.med != null && t.med < 0.8 ? ' is-cold' : '') + '">' + (t.med == null ? '-' : cmpX(t.med)) + '</span></td>' +
          cols.map(function (ch) { var n = t.by[ch.channel_id] || 0; return '<td class="cmp-n' + (ch.is_us ? ' ins-us' : '') + (n ? '' : ' ins-zero') + '">' + (n || '·') + '</td>'; }).join('') + '</tr>';
      }).join('') + '</tbody></table></div>' +
      '<div class="field-hint" style="margin-top:8px;">Videos per topic per channel (topics are guessed from titles). "Works?" is how competitor videos on that topic usually did against their own channel\'s normal views. <b>Gap</b> = at least 3 competitor videos and none from TAAI.</div>';
    return insGapsShell(table);
  }
  function insGapsShell(inner) {
    var I = insState();
    return '<div class="ins-sec-head"><h3 class="cmp-h">Topic gaps</h3><div class="tabs cmp-period">' + [[30, '30 days'], [90, '90 days']].map(function (p) {
      return '<button type="button" class="tab-btn' + (I.gapDays === p[0] ? ' active' : '') + '" data-insgap="' + p[0] + '">' + p[1] + '</button>';
    }).join('') + '</div></div>' + inner;
  }
  // 4. When they post (IST), and which posting times do best.
  function insWhenHtml() {
    var c = state.comp, d = c.data;
    var chans = d.channels.filter(function (ch) { return ch.active; });
    var rows = cmpScored(30);
    var per = chans.map(function (ch) {
      var vids = rows.filter(function (r) { return r.v.channel_id === ch.channel_id && r.v.kind !== 'short'; });
      var shorts = rows.filter(function (r) { return r.v.channel_id === ch.channel_id && r.v.kind === 'short'; }).length;
      var wd = [0, 0, 0, 0, 0, 0, 0], bl = INS_BLOCKS.map(function () { return 0; });
      vids.forEach(function (r) { var t = insWeekdayHourIST(r.v.published_at); wd[t.wd]++; bl[insBlock(t.h)]++; });
      var top = function (arr, names) { var m = Math.max.apply(null, arr); return m ? names[arr.indexOf(m)] : '-'; };
      return { ch: ch, perWeek: vids.length / (30 / 7), shortsWeek: shorts / (30 / 7), day: top(wd, INS_DAYS), block: top(bl, INS_BLOCKS.map(function (b) { return b[2]; })) };
    }).sort(function (a, b) { return b.perWeek - a.perWeek; });
    var grid = INS_DAYS.map(function () { return INS_BLOCKS.map(function () { return []; }); });
    rows.forEach(function (r) {
      if (r.ch.is_us || !r.settled || r.score == null || r.v.kind === 'short') return;
      var t = insWeekdayHourIST(r.v.published_at); grid[t.wd][insBlock(t.h)].push(r.score);
    });
    var cell = function (arr) {
      if (arr.length < 2) return '<td class="ins-heat ins-heat-0">' + (arr.length ? '<span class="field-hint">1</span>' : '') + '</td>';
      var m = cmpMedian(arr.map(function (x) { return Math.round(x * 100); })) / 100;
      var lvl = m >= 1.5 ? 4 : m >= 1.15 ? 3 : m >= 0.85 ? 2 : 1;
      return '<td class="ins-heat ins-heat-' + lvl + '" title="' + arr.length + ' videos, typically ' + cmpX(m) + ' their usual">' + cmpX(m) + '<span>' + arr.length + '</span></td>';
    };
    return '<h3 class="cmp-h">When they post</h3>' +
      '<div class="students-table-wrap"><table class="students-table ins-when"><thead><tr><th>Channel</th><th>Videos / week</th><th>Shorts / week</th><th>Usual day</th><th>Usual time (IST)</th></tr></thead><tbody>' +
      per.map(function (p) {
        return '<tr class="' + (p.ch.is_us ? 'cmp-us' : '') + '"><td>' + escapeHtml(p.ch.label || p.ch.title) + (p.ch.is_us ? ' <span class="cmp-you">You</span>' : '') + '</td><td class="cmp-n">' + p.perWeek.toFixed(1) + '</td><td class="cmp-n">' + p.shortsWeek.toFixed(1) + '</td><td>' + p.day + '</td><td>' + p.block + '</td></tr>';
      }).join('') + '</tbody></table></div>' +
      '<div class="field-hint" style="margin:14px 0 6px;">Which posting times did best: competitor videos (not Shorts) of the last 30 days by the day and time they went up, each cell showing how they did against their own channel\'s usual and how many there were. Green is better than usual.</div>' +
      '<div class="students-table-wrap"><table class="ins-heatmap"><thead><tr><th></th>' + INS_BLOCKS.map(function (b) { return '<th>' + b[2] + '</th>'; }).join('') + '</tr></thead><tbody>' +
      INS_DAYS.map(function (dn, i) { return '<tr><th>' + dn + '</th>' + grid[i].map(cell).join('') + '</tr>'; }).join('') + '</tbody></table></div>';
  }
  // 6. Subscriber growth: daily counts the monitor records.
  function insGrowthHtml() {
    var c = state.comp, I = insState(), d = c.data;
    var names = {}; d.channels.forEach(function (ch) { names[ch.channel_id] = ch; });
    var by = {};
    (I.growth || []).forEach(function (r) { if (names[r[0]] && names[r[0]].active) (by[r[0]] = by[r[0]] || []).push({ day: r[1], subs: r[2] }); });
    var ids = Object.keys(by);
    var days = {}; ids.forEach(function (id) { by[id].forEach(function (p) { days[p.day] = 1; }); });
    var dayList = Object.keys(days).sort();
    var head = '<h3 class="cmp-h">Subscriber growth</h3>';
    if (dayList.length < 2) return head + '<div class="field-hint">Recorded once a day since the monitor started; the chart appears after two days of data.</div>';
    var gainIn = function (pts, n) {
      var last = pts[pts.length - 1], cut = new Date(Date.parse(last.day) - n * 86400000).toISOString().slice(0, 10);
      var base = null; pts.forEach(function (p) { if (p.day <= cut) base = p; });
      if (!base) base = pts[0];
      return base === last ? null : { gain: last.subs - base.subs, pct: base.subs ? (last.subs - base.subs) / base.subs * 100 : null, since: base.day };
    };
    var colors = ['#7C3AED', '#DB2777', '#2563EB', '#059669', '#D97706', '#0891B2', '#DC2626', '#4F46E5', '#65A30D', '#9333EA', '#EA580C', '#0D9488'];
    var series = ids.map(function (id, i) { return { ch: names[id], pts: by[id], color: names[id].is_us ? '#111' : colors[i % colors.length] }; });
    // % change since each channel's first recorded day, so big and small channels share one chart.
    var W = 640, H = 220, padL = 44, padB = 22, padT = 10, x0 = Date.parse(dayList[0]), x1 = Date.parse(dayList[dayList.length - 1]) || x0 + 1;
    var maxP = 0.5, minP = 0;
    series.forEach(function (s) { var b = s.pts[0].subs; s.pts.forEach(function (p) { p.pct = b ? (p.subs - b) / b * 100 : 0; maxP = Math.max(maxP, p.pct); minP = Math.min(minP, p.pct); }); });
    var X = function (day) { return padL + (Date.parse(day) - x0) / Math.max(1, x1 - x0) * (W - padL - 10); };
    var Y = function (p) { return padT + (maxP - p) / Math.max(0.01, maxP - minP) * (H - padT - padB); };
    var ticks = [minP, (minP + maxP) / 2, maxP];
    var svg = '<svg class="ins-growth-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Subscriber growth">' +
      ticks.map(function (t) { return '<line x1="' + padL + '" x2="' + (W - 10) + '" y1="' + Y(t) + '" y2="' + Y(t) + '" class="ins-grid"/><text x="' + (padL - 6) + '" y="' + (Y(t) + 4) + '" text-anchor="end" class="ins-axis">' + (t >= 0 ? '+' : '') + t.toFixed(t >= 10 ? 0 : 1) + '%</text>'; }).join('') +
      '<text x="' + padL + '" y="' + (H - 4) + '" class="ins-axis">' + escapeHtml(pirFmtDate(dayList[0])) + '</text><text x="' + (W - 10) + '" y="' + (H - 4) + '" text-anchor="end" class="ins-axis">' + escapeHtml(pirFmtDate(dayList[dayList.length - 1])) + '</text>' +
      series.map(function (s) { return '<polyline fill="none" stroke="' + s.color + '" stroke-width="' + (s.ch.is_us ? 3 : 2) + '" points="' + s.pts.map(function (p) { return X(p.day).toFixed(1) + ',' + Y(p.pct).toFixed(1); }).join(' ') + '"/>'; }).join('') + '</svg>';
    var table = series.map(function (s) {
      var last = s.pts[s.pts.length - 1], g7 = gainIn(s.pts, 7), g30 = gainIn(s.pts, 30);
      var f = function (g) { return g ? (g.gain >= 0 ? '+' : '') + cmpNum(g.gain) + (g.pct != null ? ' <span class="field-hint">(' + (g.pct >= 0 ? '+' : '') + g.pct.toFixed(2) + '%)</span>' : '') : '-'; };
      return { s: s, last: last, g7: g7, row: '<tr class="' + (s.ch.is_us ? 'cmp-us' : '') + '"><td><span class="ins-swatch" style="background:' + s.color + '"></span>' + escapeHtml(s.ch.label || s.ch.title) + '</td><td class="cmp-n">' + cmpNum(last.subs) + '</td><td class="cmp-n">' + f(g7) + '</td><td class="cmp-n">' + f(g30) + '</td></tr>' };
    }).sort(function (a, b) { return ((b.g7 && b.g7.pct) || 0) - ((a.g7 && a.g7.pct) || 0); });
    return head + '<div class="ins-growth">' + svg + '</div>' +
      '<div class="students-table-wrap"><table class="students-table"><thead><tr><th>Channel</th><th>Subscribers</th><th>Last 7 days</th><th>Last 30 days</th></tr></thead><tbody>' + table.map(function (t) { return t.row; }).join('') + '</tbody></table></div>' +
      '<div class="field-hint" style="margin-top:6px;">Lines show % growth since each channel\'s first recorded day (TAAI in black), so a small and a big channel can be compared. YouTube rounds public subscriber counts, so small channels move in steps. Data since ' + escapeHtml(pirFmtDate(dayList[0])) + '.</div>';
  }
  // 7. Thumbnail wall: the competitor videos that beat their usual the most.
  function insWallHtml() {
    var I = insState(), now = Date.now(), from = now - I.wallDays * 86400000;
    var list = cmpScored(30).filter(function (r) {
      return !r.ch.is_us && r.settled && r.score != null && Date.parse(r.v.published_at) >= from && (I.wallKind === 'short' ? r.v.kind === 'short' : r.v.kind !== 'short');
    }).sort(function (a, b) { return b.score - a.score; }).slice(0, 24);
    return '<div class="ins-sec-head"><h3 class="cmp-h">Thumbnail wall</h3><div class="ins-sec-tools">' +
      '<div class="tabs cmp-period">' + [['video', 'Videos'], ['short', 'Shorts']].map(function (p) { return '<button type="button" class="tab-btn' + (I.wallKind === p[0] ? ' active' : '') + '" data-inswallk="' + p[0] + '">' + p[1] + '</button>'; }).join('') + '</div>' +
      '<div class="tabs cmp-period">' + [[7, '7 days'], [30, '30 days']].map(function (p) { return '<button type="button" class="tab-btn' + (I.wallDays === p[0] ? ' active' : '') + '" data-inswall="' + p[0] + '">' + p[1] + '</button>'; }).join('') + '</div></div></div>' +
      '<div class="field-hint" style="margin-bottom:10px;">The competitor thumbnails behind the videos that most beat their channel\'s usual views: look for what they share (faces, text size, colours, numbers).</div>' +
      (list.length ? '<div class="ins-wall">' + list.map(function (r) {
        return '<a class="ins-thumb' + (r.v.kind === 'short' ? ' is-short' : '') + '" href="' + escapeHtml(insVideoLink(r.v.video_id, r.v.kind)) + '" target="_blank" rel="noopener" title="' + escapeHtml(r.v.title) + '">' +
          '<img loading="lazy" alt="" src="https://i.ytimg.com/vi/' + escapeHtml(r.v.video_id) + '/' + (r.v.kind === 'short' ? 'hqdefault' : 'mqdefault') + '.jpg">' +
          '<span class="ins-thumb-x">' + cmpX(r.score) + '</span><span class="ins-thumb-cap">' + escapeHtml(r.ch.label || r.ch.title) + ' · ' + cmpNum(r.v.views) + '</span></a>';
      }).join('') + '</div>' : '<div class="field-hint">No settled competitor videos in this period yet.</div>');
  }
  // 5. What students ask in competitor comments (Claude, on button press).
  function insCommentsHtml() {
    var I = insState(), days = I.cdays, doc = I.comments[days];
    var per = days === 1 ? '24 hours' : days + ' days';
    var btn = '<button type="button" class="btn btn-primary" id="ins-comments"' + (I.cBusy ? ' disabled' : '') + '>' + (I.cBusy ? 'Reading comments… (about a minute)' : (doc && !doc.error ? '↻ Read again' : '💬 Read their comments')) + '</button>';
    var body;
    if (doc === undefined) body = '<div class="field-hint">Loading…</div>';
    else if (doc && doc.error) body = '<div class="msg msg-error">Couldn\'t read comments: ' + escapeHtml(doc.error) + '</div>';
    else if (doc) {
      var kinds = { question: 'Questions', complaint: 'Complaints', request: 'Requests', praise: 'What they like' };
      body = '<div class="field-hint">Read ' + escapeHtml(cmpAgo(doc.generatedAt)) + ': ' + doc.comments + ' comments on ' + (doc.videos || []).length + ' competitor videos, grouped by Claude. Quotes are real comments.</div>' +
        '<p class="cmp-ideas-sum">' + escapeHtml(doc.summary) + '</p>' +
        '<div class="ins-cgroups">' + (doc.groups || []).slice().sort(function (a, b) { return b.mentions - a.mentions; }).map(function (g) {
          return '<div class="ins-cg ins-cg-' + escapeHtml(g.kind) + '"><div class="ins-cg-top"><span class="ins-cg-kind">' + escapeHtml(kinds[g.kind] || g.kind) + '</span><b>' + escapeHtml(g.theme) + '</b><span class="field-hint">~' + g.mentions + ' comments</span></div>' +
            (g.examples || []).map(function (e) { return '<div class="ins-cg-q">“' + escapeHtml(e) + '”</div>'; }).join('') +
            '<div class="ins-cg-angle"><b>For TAAI:</b> ' + escapeHtml(g.taai_angle) + '</div></div>';
        }).join('') + '</div>' +
        ((doc.videos || []).length ? '<details class="cmp-working"><summary>Videos read (' + doc.videos.length + ')</summary>' + doc.videos.map(function (v) { return '<div class="field-hint"><a href="https://www.youtube.com/watch?v=' + escapeHtml(v.video_id) + '" target="_blank" rel="noopener">' + escapeHtml(v.title) + '</a> · ' + escapeHtml(v.channel) + '</div>'; }).join('') + '</details>' : '');
    } else body = '<div class="field-hint">Press the button: it reads up to 40 top comments on each of the 15 competitor videos that did best in the last ' + per + ' and groups the repeated questions, complaints and requests, with how TAAI could answer each. Runs only when pressed (one Claude call).</div>';
    return '<div class="cmp-ideas-card"><div class="cmp-ideas-head"><h3 class="cmp-h" style="margin:0;">What students ask in their comments</h3><div class="ins-sec-tools">' +
      '<div class="tabs cmp-period">' + [[7, '7 days'], [30, '30 days']].map(function (p) { return '<button type="button" class="tab-btn' + (days === p[0] ? ' active' : '') + '" data-inscdays="' + p[0] + '">' + p[1] + '</button>'; }).join('') + '</div>' + btn + '</div></div>' +
      (I.cErr ? '<div class="msg msg-error">' + escapeHtml(I.cErr) + '</div>' : '') + body + '</div>';
  }
  function insReadComments() {
    var I = insState(), days = I.cdays;
    I.cBusy = true; I.cErr = null; render();
    api('/team-competitors', { method: 'POST', body: JSON.stringify({ action: 'comments', days: days }) }).then(function (r) {
      var since = Date.parse(r.at) - 5000, tries = 0;
      (function poll() {
        tries++;
        api('/team-competitors?comments=' + days).then(function (x) {
          var doc = x.comments;
          if (doc && Date.parse(doc.generatedAt) >= since) { I.comments[days] = doc; I.cBusy = false; render(); return; }
          if (tries >= 40) { I.cBusy = false; I.cErr = 'Still working after 3 minutes. Reload the page in a bit.'; render(); return; }
          setTimeout(poll, 5000);
        }).catch(function () { if (tries < 40) setTimeout(poll, 5000); else { I.cBusy = false; render(); } });
      })();
    }).catch(function (e) { I.cBusy = false; I.cErr = e.message; render(); });
  }
  function bindCmpInsights() {
    var I = insState();
    document.querySelectorAll('[data-insgap]').forEach(function (b) { b.addEventListener('click', function () { I.gapDays = +b.getAttribute('data-insgap'); render(); }); });
    document.querySelectorAll('[data-inswall]').forEach(function (b) { b.addEventListener('click', function () { I.wallDays = +b.getAttribute('data-inswall'); render(); }); });
    document.querySelectorAll('[data-inswallk]').forEach(function (b) { b.addEventListener('click', function () { I.wallKind = b.getAttribute('data-inswallk'); render(); }); });
    document.querySelectorAll('[data-inscdays]').forEach(function (b) { b.addEventListener('click', function () { I.cdays = +b.getAttribute('data-inscdays'); loadCmpComments(I.cdays); render(); }); });
    var cb = document.getElementById('ins-comments');
    if (cb) cb.addEventListener('click', insReadComments);
  }
  // 2. Price history and sale calendar (Websites tab): every saved snapshot's
  // offers; a plan's price is followed over time and each change listed.
  function loadWebHistory() {
    var w = state.web;
    if (w.hist || w.histLoading) return;
    w.histLoading = true;
    api('/team-web-watch?history=1').then(function (r) { w.hist = r.history || []; w.histLoading = false; render(); }).catch(function (e) { w.hist = []; w.histErr = e.message; w.histLoading = false; render(); });
  }
  function renderWebHistory(comps) {
    var w = state.web, d = w.data;
    if (!w.hist) { setTimeout(loadWebHistory, 0); return '<details class="cmp-manage" open><summary>Price history and sales</summary><div class="field-hint">Loading…</div></details>'; }
    var pageById = {}; d.pages.forEach(function (p) { pageById[p.id] = p; });
    var tracks = {};
    w.hist.forEach(function (snap) {
      var p = pageById[snap.page_id]; if (!p) return;
      if (w.comp !== 'all' && p.competitor !== w.comp) return;
      (snap.offers || []).forEach(function (o) {
        if (o.v !== 2 || o.source === 'text' || o.price == null) return;
        var k = p.competitor + '|' + [String(o.product).replace(/\s*\([^)]*\)/g, ''), o.plan, o.validity].join('|').toLowerCase();
        var t = tracks[k] = tracks[k] || { comp: p.competitor, o: o, pts: [] };
        var last = t.pts[t.pts.length - 1];
        if (!last || last.price !== o.price || last.mrp !== o.mrp) t.pts.push({ at: snap.taken_at, price: o.price, mrp: o.mrp, cur: webCur(o) });
        t.o = o;
      });
    });
    var events = [];
    Object.keys(tracks).forEach(function (k) {
      var t = tracks[k];
      for (var i = 1; i < t.pts.length; i++) {
        var a = t.pts[i - 1], b = t.pts[i];
        if (a.price === b.price) continue;
        if (a.cur !== b.cur) continue; // a rupee reading vs a dollar one is not a price change
        events.push({ t: t, at: b.at, from: a.price, to: b.price, mrp: b.mrp, cur: b.cur, pct: a.price ? (b.price - a.price) / a.price * 100 : null });
      }
    });
    events.sort(function (a, b) { return Date.parse(b.at) - Date.parse(a.at); });
    var firstSnap = w.hist.length ? w.hist[0].taken_at : null;
    var monthOf = function (iso) { return new Date(Date.parse(iso) + 5.5 * 3600000).toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }); };
    var byMonth = {}, order = [];
    events.forEach(function (e) { var m = monthOf(e.at); if (!byMonth[m]) { byMonth[m] = []; order.push(m); } byMonth[m].push(e); });
    var body = events.length ? order.map(function (m) {
      return '<div class="web-dayh">' + escapeHtml(m) + '</div>' + byMonth[m].map(function (e) {
        var o = e.t.o, detail = [o.plan, o.validity].filter(Boolean).join(' · ');
        var down = e.to < e.from;
        return '<div class="ins-pchg"><span class="ins-pdate">' + escapeHtml(pirFmtDate(new Date(Date.parse(e.at) + 5.5 * 3600000).toISOString().slice(0, 10))) + '</span>' +
          '<span class="ins-pwho"><b>' + escapeHtml(e.t.comp) + '</b> · ' + escapeHtml(o.product) + (detail ? ' <span class="field-hint">(' + escapeHtml(detail) + ')</span>' : '') + '</span>' +
          '<span class="ins-pmove ' + (down ? 'is-down' : 'is-up') + '">' + webRupees(e.from, e.cur) + ' → <b>' + webRupees(e.to, e.cur) + '</b>' + (e.pct != null ? ' (' + (down ? '' : '+') + e.pct.toFixed(0) + '%)' : '') + (down ? ' sale' : ' up') + '</span></div>';
      }).join('');
    }).join('') : '<div class="field-hint">No price changes recorded yet' + (firstSnap ? ' since ' + escapeHtml(pirFmtDate(firstSnap.slice(0, 10))) : '') + '. Prices are checked twice a day; every rise and drop will be listed here by month, so over the year this becomes their sale calendar (Diwali, New Year, results day).</div>';
    var changed = Object.keys(tracks).filter(function (k) { return tracks[k].pts.length > 1; }).length;
    return '<details class="cmp-manage" open><summary>Price history and sales</summary>' +
      '<div class="field-hint" style="margin:6px 0 8px;">Every change in what they charge, newest first, grouped by month. ' + Object.keys(tracks).length + ' plans followed' + (changed ? ', ' + changed + ' changed' : '') + '. Drops are marked as sales.</div>' +
      (w.histErr ? '<div class="msg msg-error">' + escapeHtml(w.histErr) + '</div>' : '') + body + '</details>';
  }
  function loadCmpSeason() {
    var c = state.comp;
    c.season = c.season || {};
    c.season.loading = true; render();
    api('/team-competitors?season=1').then(function (d) {
      c.season.data = d; c.season.loading = false; c.season.loaded = true; c.season.error = d.ready === false ? d.error : null; render();
    }).catch(function (e) { c.season.loading = false; c.season.loaded = true; c.season.error = e.message; render(); });
  }
  function seasonScored() {
    var c = state.comp, d = c.season.data;
    if (c.season.cache && c.season.cache.d === d) return c.season.cache.rows;
    var names = {}; d.channels.forEach(function (ch) { names[ch.channel_id] = ch; });
    var vids = d.videos.map(function (a) { return { channel_id: a[0], kind: a[1], date: a[2], t: Date.parse(a[2]), views: a[3] || 0, title: a[4] || '', video_id: a[5] }; })
      .filter(function (v) { return names[v.channel_id]; });
    var groups = {};
    vids.forEach(function (v) { var k = v.channel_id + '|' + v.kind; (groups[k] = groups[k] || []).push(v); });
    var W = 45 * 86400000;
    var rows = [];
    Object.keys(groups).forEach(function (k) {
      var g = groups[k].sort(function (a, b) { return a.t - b.t; });
      var lo = 0, hi = 0;
      g.forEach(function (v) {
        while (g[lo].t < v.t - W) lo++;
        while (hi < g.length && g[hi].t <= v.t + W) hi++;
        var near = g.slice(lo, hi).map(function (x) { return x.views; });
        var base = near.length >= 4 ? cmpMedian(near) : null;
        rows.push({ v: v, ch: names[v.channel_id], score: base ? v.views / base : null, month: +v.date.slice(5, 7) - 1, year: +v.date.slice(0, 4) });
      });
    });
    c.season.cache = { d: d, rows: rows };
    return rows;
  }
  function seasonTopic(title) {
    for (var i = 0; i < CMP_TOPICS.length; i++) if (CMP_TOPICS[i][1].test(title)) return i;
    return CMP_TOPICS.length;
  }
  function renderCmpSeason() {
    var c = state.comp, S = c.season || {}, d = S.data;
    if (!S.loaded) return '<div class="card"><div class="field-hint">Loading…</div></div>';
    if (S.error && !d) return '<div class="card"><div class="msg msg-error">' + escapeHtml(S.error) + '</div></div>';
    if (!d || d.ready === false) return '<div class="card"><div class="msg msg-error">Not set up yet' + (S.error ? ': ' + escapeHtml(S.error) : '') + '</div></div>';
    var all = seasonScored();
    var kind = S.kind || 'video';
    var rows = all.filter(function (r) { return r.score != null && (kind === 'short' ? r.v.kind === 'short' : r.v.kind !== 'short'); });
    var theirs = rows.filter(function (r) { return !r.ch.is_us; });
    var perMonth = SEASON_MONTHS.map(function (_, m) { return all.filter(function (r) { return r.month === m; }).length; });
    var m = S.month != null ? S.month : (new Date(Date.now() + 5.5 * 3600000).getUTCMonth() + 1) % 12;
    var years = {}; all.forEach(function (r) { years[r.year] = 1; });
    var first = all.length ? all.reduce(function (a, r) { return r.v.t < a.v.t ? r : a; }) : null;
    var last = all.length ? all.reduce(function (a, r) { return r.v.t > a.v.t ? r : a; }) : null;
    var bf = d.lastBackfill;
    var head = '<div class="field-hint" style="margin-bottom:12px;">' +
      (all.length ? escapeHtml(all.length.toLocaleString('en-IN')) + ' videos from ' + escapeHtml(pirFmtDate(first.v.date)) + ' to ' + escapeHtml(pirFmtDate(last.v.date)) + '. ' : 'No videos old enough yet. ') +
      'Each video is scored against the same channel\'s videos of the same format posted within about six weeks of it, so 2.0× means it got twice what that channel was getting at that time. Videos join this view once they are 30 days old, and every year the months fill in more.</div>' +
      '<div class="season-load">' +
        (bf && !bf.error ? '<span class="field-hint">The past 12 months were loaded ' + escapeHtml(cmpAgo(bf.ran_at)) + ' (' + bf.videos + ' videos added).</span>' :
          '<span class="field-hint">' + (bf && bf.error ? 'Last load had a problem: ' + escapeHtml(bf.error) + '. ' : '') + 'Monitoring started in November 2026, so most months are empty until you load what the channels posted over the past year.</span>') +
        (d.keyReady ? '<button type="button" class="btn" id="season-backfill"' + (S.busy ? ' disabled' : '') + '>' + (S.busy ? 'Loading the past year… (a few minutes)' : (bf && !bf.error ? '↻ Load again' : 'Load the past 12 months')) + '</button>' : '<span class="field-hint">Needs the YouTube API key.</span>') +
      '</div>' + (S.msg ? '<div class="msg ' + (S.msgType === 'error' ? 'msg-error' : 'msg-ok') + '">' + escapeHtml(S.msg) + '</div>' : '');
    var monthsBar = '<div class="season-months">' + SEASON_MONTHS.map(function (name, i) {
      return '<button type="button" class="season-m' + (i === m ? ' active' : '') + (perMonth[i] ? '' : ' is-empty') + '" data-seasonm="' + i + '"><b>' + name + '</b><span>' + (perMonth[i] ? perMonth[i] : '-') + '</span></button>';
    }).join('') + '</div>';
    var kindTabs = '<div class="tabs subtabs" style="margin:10px 0;"><button type="button" class="tab-btn' + (kind !== 'short' ? ' active' : '') + '" data-seasonkind="video">Videos</button><button type="button" class="tab-btn' + (kind === 'short' ? ' active' : '') + '" data-seasonkind="short">Shorts</button></div>';
    // The picked month
    var inM = theirs.filter(function (r) { return r.month === m; });
    var topics = CMP_TOPICS.map(function (t) { return { name: t[0], rows: [] }; }).concat([{ name: 'Other', rows: [] }]);
    inM.forEach(function (r) { topics[seasonTopic(r.v.title)].rows.push(r); });
    var trows = topics.filter(function (t) { return t.rows.length; }).map(function (t) {
      t.med = cmpMedian(t.rows.map(function (r) { return Math.round(r.score * 100); })) / 100;
      t.top = t.rows.slice().sort(function (a, b) { return b.score - a.score; })[0];
      return t;
    }).sort(function (a, b) { return b.med - a.med; });
    var link = function (v) { return 'https://www.youtube.com/' + (v.kind === 'short' ? 'shorts/' : 'watch?v=') + escapeHtml(v.video_id); };
    var when = function (r) { return SEASON_MONTHS[r.month] + ' ' + r.year; };
    var monthHtml = '<h3 class="cmp-h">' + SEASON_FULL[m] + ' <span class="field-hint">' + escapeHtml(SEASON_NOTES[m]) + '</span></h3>' +
      (trows.length ? '<table class="web-ptable cmp-topics"><thead><tr><th>Topic</th><th class="web-pr">Posted</th><th class="web-pr">Typical</th><th>Best one</th></tr></thead><tbody>' + trows.map(function (t) {
        return '<tr><td><b>' + escapeHtml(t.name) + '</b></td><td class="web-pr">' + t.rows.length + '</td><td class="web-pr"><span class="cmp-x' + (t.med >= 1.5 ? ' is-hot' : t.med < 1 ? ' is-cold' : '') + '">' + cmpX(t.med) + '</span></td>' +
          '<td class="cmp-topic-best"><a href="' + link(t.top.v) + '" target="_blank" rel="noopener">' + escapeHtml(t.top.v.title) + '</a><span class="field-hint"> · ' + escapeHtml(t.top.ch.label || t.top.ch.title) + ' · ' + when(t.top) + ' · ' + cmpX(t.top.score) + '</span></td></tr>';
      }).join('') + '</tbody></table>' : '<div class="field-hint">No competitor ' + (kind === 'short' ? 'Shorts' : 'videos') + ' from ' + SEASON_FULL[m] + ' yet' + (perMonth[m] ? ' in this format.' : (d.keyReady ? ': load the past 12 months above.' : '.')) + '</div>');
    var best = inM.slice().sort(function (a, b) { return b.score - a.score; }).slice(0, 10);
    if (best.length) monthHtml += '<h3 class="cmp-h">Best in ' + SEASON_FULL[m] + '</h3><div class="cmp-best-list">' + best.map(function (r, i) {
      return '<a class="cmp-best-row" href="' + link(r.v) + '" target="_blank" rel="noopener"><span class="cmp-best-n">' + (i + 1) + '</span>' +
        '<img loading="lazy" alt="" src="https://i.ytimg.com/vi/' + escapeHtml(r.v.video_id) + '/mqdefault.jpg">' +
        '<span class="cmp-best-body"><b>' + escapeHtml(r.v.title) + '</b><span class="field-hint">' + escapeHtml(r.ch.label || r.ch.title) + ' · ' + escapeHtml(pirFmtDate(r.v.date)) + ' · ' + cmpNum(r.v.views) + ' views</span></span>' +
        '<span class="cmp-x' + (r.score >= 2 ? ' is-hot' : r.score < 1 ? ' is-cold' : '') + '">' + cmpX(r.score) + '</span></a>';
    }).join('') + '</div>';
    var ours = rows.filter(function (r) { return r.ch.is_us && r.month === m; });
    if (ours.length) monthHtml += '<div class="field-hint" style="margin-top:8px;">Your ' + (kind === 'short' ? 'Shorts' : 'videos') + ' in ' + SEASON_FULL[m] + ': ' + ours.length + ', typically ' + cmpX(cmpMedian(ours.map(function (r) { return Math.round(r.score * 100); })) / 100) + '.</div>';
    // Topic × month grid
    var grid = topics.map(function (t, ti) {
      var cells = SEASON_MONTHS.map(function (_, mi) {
        var rs = theirs.filter(function (r) { return r.month === mi && seasonTopic(r.v.title) === ti; });
        return { n: rs.length, med: rs.length >= 3 ? cmpMedian(rs.map(function (r) { return Math.round(r.score * 100); })) / 100 : null };
      });
      return { name: t.name, cells: cells, n: cells.reduce(function (a, x) { return a + x.n; }, 0) };
    }).filter(function (t) { return t.n; });
    var gridHtml = '<h3 class="cmp-h">Topics through the year <span class="field-hint">competitor ' + (kind === 'short' ? 'Shorts' : 'videos') + ', typical score per month (3 or more videos)</span></h3>' +
      (grid.length ? '<div class="students-table-wrap"><table class="season-grid"><thead><tr><th>Topic</th>' + SEASON_MONTHS.map(function (n, i) { return '<th class="' + (i === m ? 'is-sel' : '') + '" data-seasonm="' + i + '">' + n + '</th>'; }).join('') + '</tr></thead><tbody>' +
        grid.map(function (t) {
          return '<tr><td><b>' + escapeHtml(t.name) + '</b></td>' + t.cells.map(function (x, i) {
            var cls = x.med == null ? 'is-none' : x.med >= 1.5 ? 'is-hot' : x.med >= 1.1 ? 'is-warm' : x.med < 0.8 ? 'is-cold' : '';
            return '<td class="' + cls + (i === m ? ' is-sel' : '') + '" title="' + x.n + ' video' + (x.n === 1 ? '' : 's') + '">' + (x.med == null ? (x.n ? '<span class="field-hint">' + x.n + '</span>' : '') : cmpX(x.med)) + '</td>';
          }).join('') + '</tr>';
        }).join('') +
        '<tr class="season-total"><td>Posted</td>' + SEASON_MONTHS.map(function (_, i) { var n = theirs.filter(function (r) { return r.month === i; }).length; return '<td class="' + (i === m ? 'is-sel' : '') + '">' + (n || '') + '</td>'; }).join('') + '</tr>' +
        '</tbody></table></div><div class="field-hint" style="margin-top:6px;">Green: that topic beats channels\' usual in that month; grey numbers are months with only 1 or 2 videos (too few to judge). Tap a month to see it above.</div>'
        : '<div class="field-hint">Nothing yet.</div>');
    return '<div class="card">' + head + monthsBar + kindTabs + monthHtml + gridHtml + '</div>';
  }
  function seasonBackfill() {
    var c = state.comp, S = c.season;
    S.busy = true; S.msg = null; render();
    api('/team-competitors', { method: 'POST', body: JSON.stringify({ action: 'backfill' }) }).then(function (r) {
      var since = Date.parse(r.at) - 5000, tries = 0;
      (function poll() {
        tries++;
        api('/team-competitors?season=1').then(function (d) {
          var bf = d.lastBackfill;
          if (bf && Date.parse(bf.ran_at) >= since) {
            S.data = d; S.cache = null; S.busy = false; S.msgType = bf.error ? 'error' : 'ok';
            S.msg = bf.error ? 'Loaded ' + bf.videos + ' videos, with problems: ' + bf.error : 'Loaded ' + bf.videos + ' videos from the past year (' + bf.units + ' API units).';
            render(); return;
          }
          if (tries >= 90) { S.busy = false; S.msgType = 'error'; S.msg = 'Still loading after 9 minutes. Reload the page in a bit.'; render(); return; }
          setTimeout(poll, 6000);
        }).catch(function () { if (tries < 90) setTimeout(poll, 6000); else { S.busy = false; render(); } });
      })();
    }).catch(function (e) { S.busy = false; S.msg = e.message; S.msgType = 'error'; render(); });
  }

  // ── Whole market (2026-11-25) ─────────────────────────────────────────
  // "A general idea about GATE CSE and GATE DA except our competitors and what
  // is working." Once a day yt-market.js searches YouTube for GATE CSE / DA
  // videos of the last 30 days from any channel (lib/yt-market.js); the
  // channels already tracked here (TAAI included) are left out.
  function loadCmpMarket() {
    var c = state.comp;
    c.market = c.market || { exam: 'all', period: 30, kind: 'video' };
    c.market.loading = true; render();
    api('/team-competitors?market=1').then(function (d) {
      c.market.data = d; c.market.loading = false; c.market.loaded = true; c.market.error = null; render();
    }).catch(function (e) { c.market.loading = false; c.market.loaded = true; c.market.error = e.message; render(); });
  }
  var MKT_EXAMS = [['all', 'GATE CSE + DA'], ['cse', 'GATE CSE'], ['da', 'GATE DA']];
  // Mirrors marketRelevant()/examOf() in netlify/functions/lib/yt-market.js
  // (title only here, which also cleans scans saved before the server filter).
  var MKT_DA = /\bDA\b|\bDS\s*&?\s*AI\b|\bDSAI\b|data science/;
  var MKT_DA_I = /data science/i, MKT_CSE = /\bCSE?\b|\bCS\s*[\/&-]?\s*IT\b|\bCSIT\b/, MKT_CSE_I = /computer science/i;
  var MKT_EXAMW = /\bGATE\s*['’]?\s*(20\d\d|\d\d)\b|\b(exam|preparation|prep|strategy|syllabus|IIT|M\.?\s?Tech|AIR|rank|mock|PYQs?|marks?|score|cutoff|lectures?|one\s*shot|topper|revision|test series|weightage|paper|admit card|result|crack|admission|PhD|PSU|aspirants?|worth it)\b/i;
  var MKT_OTHER = /\b(EE|ECE|EC|ME|CE|ESE|IES|AAI|JE|AE|ICAR|SSC|RRB|DSSSB|TGT|PGT)\b/;
  var MKT_OTHER_I = /\b(Civil|Mechanical|Electrical|Electronics|Chemical|Instrumentation|Signals|Control Systems?|Network Theory|Thermodynamics|Fluid Mechanics|Surveying|Agriculture|Biotechnology|Physics|Chemistry)\b/i;
  function mktExamOf(t) {
    var da = MKT_DA.test(t) || MKT_DA_I.test(t), cse = MKT_CSE.test(t) || MKT_CSE_I.test(t);
    return da && cse ? 'both' : da ? 'da' : cse ? 'cse' : 'gate';
  }
  function mktRelevant(v) {
    var t = v.title || '';
    if (!/\bGATE\b/.test(t)) return false;
    var ex = mktExamOf(t);
    if (ex === 'gate' && !MKT_EXAMW.test(t)) return false;
    if ((MKT_OTHER.test(t) || MKT_OTHER_I.test(t)) && ex === 'gate') return false;
    return true;
  }
  function mktRows() {
    var M = state.comp.market, d = M.data, mk = d.market, now = Date.now();
    var tracked = {}; (d.tracked || []).forEach(function (id) { tracked[id] = 1; });
    var from = now - M.period * 86400000;
    return mk.videos.filter(function (v) {
      if (tracked[v.channel_id] || Date.parse(v.published_at) < from) return false;
      if (!mktRelevant(v)) return false;
      // Exam from the title; scans saved before 2026-11-27 matched a lowercase
      // "da" in descriptions, so only their CSE tag is trusted as a fallback.
      var ex = mktExamOf(v.title || '');
      if (ex === 'gate' && v.exam === 'cse') ex = 'cse';
      if (M.exam === 'cse' && ex !== 'cse' && ex !== 'both') return false;
      if (M.exam === 'da' && ex !== 'da' && ex !== 'both') return false;
      return M.kind === 'short' ? v.kind === 'short' : v.kind !== 'short';
    }).map(function (v) {
      var ch = mk.channels[v.channel_id] || {};
      var age = Math.max(1, (now - Date.parse(v.published_at)) / 86400000);
      return { v: v, ch: ch, perDay: (v.views || 0) / age, ratio: ch.subs ? (v.views || 0) / ch.subs : null };
    });
  }
  function mktVideoRow(r, i, badge) {
    var v = r.v;
    return '<a class="cmp-best-row" href="https://www.youtube.com/' + (v.kind === 'short' ? 'shorts/' : 'watch?v=') + escapeHtml(v.id) + '" target="_blank" rel="noopener">' +
      '<span class="cmp-best-n">' + (i + 1) + '</span>' +
      '<img loading="lazy" alt="" src="https://i.ytimg.com/vi/' + escapeHtml(v.id) + '/mqdefault.jpg">' +
      '<span class="cmp-best-body"><b>' + escapeHtml(v.title) + '</b><span class="field-hint">' + escapeHtml(r.ch.title || 'Unknown channel') + (r.ch.subs != null ? ' (' + cmpNum(r.ch.subs) + ' subs)' : '') + ' · ' + escapeHtml(cmpAgo(v.published_at)) + ' · ' + cmpNum(v.views) + ' views</span></span>' +
      badge + '</a>';
  }
  function renderCmpMarket() {
    var c = state.comp, M = c.market || {}, d = M.data;
    if (!M.loaded) return '<div class="card"><div class="field-hint">Loading…</div></div>';
    if (M.error && !d) return '<div class="card"><div class="msg msg-error">' + escapeHtml(M.error) + '</div></div>';
    var mk = d && d.market;
    var scanBtn = d && d.keyReady ? '<button type="button" class="btn" id="mkt-scan"' + (M.busy ? ' disabled' : '') + '>' + (M.busy ? 'Scanning… (under a minute)' : '↻ Scan now') + '</button>' : '<span class="field-hint">Needs the YouTube API key.</span>';
    var msg = M.msg ? '<div class="msg ' + (M.msgType === 'error' ? 'msg-error' : 'msg-ok') + '">' + escapeHtml(M.msg) + '</div>' : '';
    if (!mk) return '<div class="card">' + msg + '<div class="season-load"><span class="field-hint">Every day this searches YouTube for GATE CSE and GATE DA videos from the last 30 days, from every channel except the ones you already track, so you can see what is working across the whole space. No scan yet.</span>' + scanBtn + '</div></div>';
    var rows = mktRows();
    var chans = {}; rows.forEach(function (r) { chans[r.v.channel_id] = 1; });
    var head = '<div class="season-load"><span class="field-hint">' + rows.length + ' ' + (M.kind === 'short' ? 'Shorts' : 'videos') + ' from ' + Object.keys(chans).length + ' channels that you don\'t track, found by YouTube searches for GATE CSE and GATE DA (' + mk.queries.length + ' searches, most viewed first, Indian results). Scanned ' + escapeHtml(cmpAgo(mk.scannedAt)) + '.' + (mk.errors && mk.errors.length ? ' Some searches failed: ' + escapeHtml(mk.errors.join('; ')) : '') + '</span>' + scanBtn + '</div>' + msg;
    var filters = '<div class="mkt-filters">' +
      '<div class="tabs subtabs">' + MKT_EXAMS.map(function (x) { return '<button type="button" class="tab-btn' + (M.exam === x[0] ? ' active' : '') + '" data-mktexam="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</div>' +
      '<div class="tabs subtabs">' + [[7, '7 days'], [30, '30 days']].map(function (x) { return '<button type="button" class="tab-btn' + (M.period === x[0] ? ' active' : '') + '" data-mktperiod="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</div>' +
      '<div class="tabs subtabs"><button type="button" class="tab-btn' + (M.kind !== 'short' ? ' active' : '') + '" data-mktkind="video">Videos</button><button type="button" class="tab-btn' + (M.kind === 'short' ? ' active' : '') + '" data-mktkind="short">Shorts</button></div>' +
    '</div>';
    if (!rows.length) return '<div class="card">' + head + filters + '<div class="field-hint">Nothing found for this filter.</div></div>';
    var link = function (v) { return 'https://www.youtube.com/' + (v.kind === 'short' ? 'shorts/' : 'watch?v=') + escapeHtml(v.id); };
    // Topics, by typical views per day; "vs audience" is views compared with the channel's subscribers.
    var topics = CMP_TOPICS.map(function (t) { return { name: t[0], rows: [] }; }).concat([{ name: 'Other', rows: [] }]);
    rows.forEach(function (r) { topics[seasonTopic(r.v.title)].rows.push(r); });
    var trows = topics.filter(function (t) { return t.rows.length; }).map(function (t) {
      t.med = cmpMedian(t.rows.map(function (r) { return r.perDay; }));
      var ratios = t.rows.map(function (r) { return r.ratio == null ? null : Math.round(r.ratio * 1000); }).filter(function (x) { return x != null; });
      t.ratio = ratios.length ? cmpMedian(ratios) / 1000 : null;
      t.top = t.rows.slice().sort(function (a, b) { return b.perDay - a.perDay; })[0];
      return t;
    }).sort(function (a, b) { return b.med - a.med; });
    var topicHtml = '<h3 class="cmp-h">What\'s working <span class="field-hint">grouped by title, best first</span></h3>' +
      '<table class="web-ptable cmp-topics"><thead><tr><th>Topic</th><th class="web-pr">Videos</th><th class="web-pr">Views / day</th><th>Best one</th></tr></thead><tbody>' + trows.map(function (t) {
        return '<tr><td><b>' + escapeHtml(t.name) + '</b>' + (t.ratio != null ? '<div class="field-hint">typically ' + (t.ratio >= 1 ? cmpX(t.ratio) + ' their subscribers' : Math.round(t.ratio * 100) + '% of their subscribers') + '</div>' : '') + '</td><td class="web-pr">' + t.rows.length + '</td><td class="web-pr"><b>' + cmpNum(t.med) + '</b></td>' +
          '<td class="cmp-topic-best"><a href="' + link(t.top.v) + '" target="_blank" rel="noopener">' + escapeHtml(t.top.v.title) + '</a><span class="field-hint"> · ' + escapeHtml(t.top.ch.title || '') + ' · ' + cmpNum(t.top.v.views) + ' views</span></td></tr>';
      }).join('') + '</tbody></table>' +
      '<div class="field-hint" style="margin-top:6px;">Views / day is the middle value for the topic\'s videos (views since upload, divided by days online). Under the topic: how those views compare with each channel\'s subscribers.</div>';
    var top = rows.slice().sort(function (a, b) { return b.perDay - a.perDay; }).slice(0, 12);
    var topHtml = '<h3 class="cmp-h">Most watched <span class="field-hint">by views per day</span></h3><div class="cmp-best-list">' + top.map(function (r, i) {
      return mktVideoRow(r, i, '<span class="cmp-x">' + cmpNum(r.perDay) + '/day</span>');
    }).join('') + '</div>';
    var small = rows.filter(function (r) { return r.ch.subs != null && r.ch.subs >= 500 && r.ch.subs <= 200000 && r.ratio >= 0.3; })
      .sort(function (a, b) { return b.ratio - a.ratio; }).slice(0, 10);
    var smallHtml = '<h3 class="cmp-h">Beating their size <span class="field-hint">channels under 2 L subscribers whose video reached far more people than usual</span></h3>' +
      (small.length ? '<div class="cmp-best-list">' + small.map(function (r, i) {
        return mktVideoRow(r, i, '<span class="cmp-x' + (r.ratio >= 1 ? ' is-hot' : '') + '" title="Views compared with the channel\'s subscribers">' + (r.ratio >= 1 ? cmpX(r.ratio) : Math.round(r.ratio * 100) + '%') + ' subs</span>');
      }).join('') + '</div><div class="field-hint" style="margin-top:6px;">A video whose views pass the channel\'s own subscriber count was pushed by YouTube to new people: the topic or title did the work, not the channel\'s size.</div>' : '<div class="field-hint">None in this filter.</div>');
    // Channels
    var byCh = {};
    rows.forEach(function (r) { var k = r.v.channel_id; (byCh[k] = byCh[k] || { id: k, ch: r.ch, rows: [], views: 0 }); byCh[k].rows.push(r); byCh[k].views += r.v.views || 0; });
    var chList = Object.keys(byCh).map(function (k) { return byCh[k]; }).sort(function (a, b) { return b.views - a.views; }).slice(0, 15);
    var chHtml = '<h3 class="cmp-h">Channels getting views <span class="field-hint">not tracked yet</span></h3>' +
      '<div class="students-table-wrap"><table class="students-table mkt-ch"><thead><tr><th>Channel</th><th class="cmp-n">Subs</th><th class="cmp-n">Videos</th><th class="cmp-n">Views</th><th></th></tr></thead><tbody>' + chList.map(function (x) {
        var best = x.rows.slice().sort(function (a, b) { return (b.v.views || 0) - (a.v.views || 0); })[0];
        return '<tr><td class="cmp-ch">' + (x.ch.thumbnail ? '<img src="' + escapeHtml(x.ch.thumbnail) + '" alt="" loading="lazy">' : '<span class="cmp-av">' + escapeHtml(String(x.ch.title || '?').charAt(0)) + '</span>') +
          '<div><a href="https://www.youtube.com/' + (x.ch.handle ? '@' + escapeHtml(x.ch.handle) : 'channel/' + escapeHtml(x.id)) + '" target="_blank" rel="noopener">' + escapeHtml(x.ch.title || x.id) + '</a><div class="field-hint">Top: ' + escapeHtml(best.v.title) + '</div></div></td>' +
          '<td class="cmp-n">' + cmpNum(x.ch.subs) + '</td><td class="cmp-n">' + x.rows.length + '</td><td class="cmp-n">' + cmpNum(x.views) + '</td>' +
          '<td><button type="button" class="btn btn-sm js-mkt-track" data-id="' + escapeHtml(x.id) + '" data-label="' + escapeHtml(x.ch.title || '') + '">+ Track</button></td></tr>';
      }).join('') + '</tbody></table></div><div class="field-hint" style="margin-top:6px;">+ Track adds the channel to the YouTube tab, so its videos are recorded from the next update and it drops out of this list.</div>';
    return '<div class="card">' + head + filters + topicHtml + topHtml + smallHtml + chHtml + '</div>';
  }
  // Courses (2026-12-09): one shots, crash courses, marathons, revisions and
  // full courses on GATE DA subjects from any channel, tracked ones included
  // (lib/yt-market.js courseInfo(); scanned with the daily market scan).
  var CRS_SUBJECTS = [['all', 'Whole DA syllabus'], ['prob', 'Probability & Statistics'], ['la', 'Linear Algebra'], ['calc', 'Calculus & Optimization'], ['ml', 'Machine Learning'], ['ai', 'AI'], ['dbms', 'DBMS'], ['dsa', 'DS & Algorithms'], ['python', 'Python'], ['apt', 'Aptitude']];
  var CRS_FORMATS = [['oneshot', 'One shot'], ['crash', 'Crash course'], ['marathon', 'Marathon'], ['revision', 'Revision'], ['full', 'Full course']];
  function crsLabel(list, k) { for (var i = 0; i < list.length; i++) if (list[i][0] === k) return list[i][1]; return k; }
  function crsDur(s) { if (s == null) return ''; var h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60); return h ? h + 'h ' + (m < 10 ? '0' : '') + m + 'm' : m + 'm'; }
  function crsRows() {
    var M = state.comp.market, d = M.data, mk = d.market, now = Date.now();
    var tracked = {}, us = {}; (d.tracked || []).forEach(function (id) { tracked[id] = 1; }); (d.us || []).forEach(function (id) { us[id] = 1; });
    var from = now - (M.cPeriod || 90) * 86400000;
    return (mk.courses || []).filter(function (v) {
      if (Date.parse(v.published_at) < from) return false;
      if (M.cSubject && M.cSubject !== 'any' && v.subjects.indexOf(M.cSubject) < 0) return false;
      if (M.cFormat && M.cFormat !== 'any' && v.formats.indexOf(M.cFormat) < 0) return false;
      return true;
    }).map(function (v) {
      var age = Math.max(1, (now - Date.parse(v.published_at)) / 86400000);
      return { v: v, ch: mk.channels[v.channel_id] || {}, perDay: (v.views || 0) / age, age: age, us: !!us[v.channel_id], tracked: !!tracked[v.channel_id] };
    }).sort(function (a, b) { return b.perDay - a.perDay; });
  }
  function crsRow(r, i) {
    var v = r.v;
    var tags = v.formats.map(function (f) { return '<span class="crs-tag crs-f">' + escapeHtml(crsLabel(CRS_FORMATS, f)) + '</span>'; }).join('') +
      v.subjects.map(function (x) { return '<span class="crs-tag">' + escapeHtml(crsLabel(CRS_SUBJECTS, x)) + '</span>'; }).join('') +
      (v.exam === 'cse' ? '<span class="crs-tag crs-cse">GATE CSE</span>' : v.exam === 'both' ? '<span class="crs-tag crs-cse">CSE + DA</span>' : '') +
      (v.live ? '<span class="crs-tag">Live</span>' : '') + (r.age <= 7 ? '<span class="crs-tag crs-new">New</span>' : '');
    var who = r.us ? ' <span class="crs-you">You</span>' : r.tracked ? ' <span class="crs-tag">Tracked</span>' : '';
    return '<a class="cmp-best-row" href="https://www.youtube.com/watch?v=' + escapeHtml(v.id) + '" target="_blank" rel="noopener">' +
      '<span class="cmp-best-n">' + (i + 1) + '</span>' +
      '<img loading="lazy" alt="" src="https://i.ytimg.com/vi/' + escapeHtml(v.id) + '/mqdefault.jpg">' +
      '<span class="cmp-best-body"><b>' + escapeHtml(v.title) + '</b><span class="crs-tags">' + tags + '</span><span class="field-hint">' + escapeHtml(r.ch.title || 'Unknown channel') + who + ' · ' + escapeHtml(cmpAgo(v.published_at)) + ' · ' + crsDur(v.duration_s) + ' · ' + cmpNum(v.views) + ' views</span></span>' +
      '<span class="cmp-x">' + cmpNum(r.perDay) + '/day</span></a>';
  }
  function renderCmpCourses() {
    var c = state.comp, M = c.market || {}, d = M.data;
    if (!M.loaded) return '<div class="card"><div class="field-hint">Loading…</div></div>';
    if (M.error && !d) return '<div class="card"><div class="msg msg-error">' + escapeHtml(M.error) + '</div></div>';
    var mk = d && d.market;
    var scanBtn = d && d.keyReady ? '<button type="button" class="btn" id="mkt-scan"' + (M.busy ? ' disabled' : '') + '>' + (M.busy ? 'Scanning… (under a minute)' : '↻ Scan now') + '</button>' : '<span class="field-hint">Needs the YouTube API key.</span>';
    var msg = M.msg ? '<div class="msg ' + (M.msgType === 'error' ? 'msg-error' : 'msg-ok') + '">' + escapeHtml(M.msg) + '</div>' : '';
    var intro = 'One shots, crash courses, marathons, revisions and full courses on GATE DA subjects, from every channel (yours and the ones you track included). GATE CSE courses count only when the subject is also in GATE DA, like DBMS, Probability or Algorithms; OS or Networks never do. At least 20 minutes long, from the last 90 days, scanned daily.';
    if (!mk || !mk.courses) return '<div class="card">' + msg + '<div class="season-load"><span class="field-hint">' + intro + ' The first course scan runs with tomorrow morning\'s market scan, or press Scan now.</span>' + scanBtn + '</div></div>';
    M.cSubject = M.cSubject || 'any'; M.cFormat = M.cFormat || 'any'; M.cPeriod = M.cPeriod || 90;
    var rows = crsRows();
    var head = '<div class="season-load"><span class="field-hint">' + intro + ' Scanned ' + escapeHtml(cmpAgo(mk.scannedAt)) + '.</span>' + scanBtn + '</div>' + msg;
    var sel = function (id, cur, list, anyLabel) {
      return '<select id="' + id + '" class="crs-sel"><option value="any">' + anyLabel + '</option>' + list.map(function (x) { return '<option value="' + x[0] + '"' + (cur === x[0] ? ' selected' : '') + '>' + escapeHtml(x[1]) + '</option>'; }).join('') + '</select>';
    };
    var filters = '<div class="mkt-filters">' + sel('crs-subject', M.cSubject, CRS_SUBJECTS, 'All subjects') + sel('crs-format', M.cFormat, CRS_FORMATS, 'All formats') +
      '<div class="tabs subtabs">' + [[30, '30 days'], [90, '90 days']].map(function (x) { return '<button type="button" class="tab-btn' + (M.cPeriod === x[0] ? ' active' : '') + '" data-crsperiod="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</div></div>';
    // By subject: how many courses, from how many channels, the best one, and whether TAAI has one.
    var all = (mk.courses || []).filter(function (v) { return Date.parse(v.published_at) >= Date.now() - M.cPeriod * 86400000; });
    var usIds = {}; (d.us || []).forEach(function (id) { usIds[id] = 1; });
    var subjHtml = '<h3 class="cmp-h">By subject <span class="field-hint">last ' + M.cPeriod + ' days</span></h3><table class="web-ptable cmp-topics"><thead><tr><th>Subject</th><th class="web-pr">Courses</th><th class="web-pr">Channels</th><th>Most watched</th><th>TAAI</th></tr></thead><tbody>' +
      CRS_SUBJECTS.map(function (sj) {
        var list = all.filter(function (v) { return v.subjects.indexOf(sj[0]) >= 0; });
        if (!list.length) return '<tr><td><b>' + escapeHtml(sj[1]) + '</b></td><td class="web-pr">0</td><td class="web-pr">0</td><td class="field-hint">None found</td><td></td></tr>';
        var chs = {}; list.forEach(function (v) { chs[v.channel_id] = 1; });
        var best = list.slice().sort(function (a, b) { return (b.views || 0) - (a.views || 0); })[0];
        var ours = list.filter(function (v) { return usIds[v.channel_id]; }).length;
        return '<tr><td><b>' + escapeHtml(sj[1]) + '</b></td><td class="web-pr">' + list.length + '</td><td class="web-pr">' + Object.keys(chs).length + '</td>' +
          '<td class="cmp-topic-best"><a href="https://www.youtube.com/watch?v=' + escapeHtml(best.id) + '" target="_blank" rel="noopener">' + escapeHtml(best.title) + '</a><span class="field-hint"> · ' + escapeHtml((mk.channels[best.channel_id] || {}).title || '') + ' · ' + cmpNum(best.views) + ' views</span></td>' +
          '<td>' + (ours ? '<span class="crs-tag crs-new">' + ours + '</span>' : '<span class="crs-tag crs-cse">None</span>') + '</td></tr>';
      }).join('') + '</tbody></table>';
    var fresh = rows.filter(function (r) { return r.age <= 7; });
    var freshHtml = '<h3 class="cmp-h">New this week <span class="field-hint">published in the last 7 days</span></h3>' +
      (fresh.length ? '<div class="cmp-best-list">' + fresh.slice(0, 10).map(crsRow).join('') + '</div>' : '<div class="field-hint">Nothing new this week for this filter.</div>');
    var listHtml = '<h3 class="cmp-h">All courses <span class="field-hint">' + rows.length + ', by views per day</span></h3>' +
      (rows.length ? '<div class="cmp-best-list">' + rows.slice(0, M.cShow || 30).map(crsRow).join('') + '</div>' + (rows.length > (M.cShow || 30) ? '<button type="button" class="btn btn-sm" id="crs-more" style="margin-top:8px;">Show 30 more</button>' : '') : '<div class="field-hint">Nothing found for this filter.</div>');
    return '<div class="card">' + head + filters + subjHtml + freshHtml + listHtml + '</div>';
  }
  function bindCmpCourses() {
    var M = state.comp.market;
    var scan = document.getElementById('mkt-scan'); if (scan) scan.addEventListener('click', mktScan);
    if (!M) return;
    var s1 = document.getElementById('crs-subject'); if (s1) s1.addEventListener('change', function () { M.cSubject = s1.value; M.cShow = 30; render(); });
    var s2 = document.getElementById('crs-format'); if (s2) s2.addEventListener('change', function () { M.cFormat = s2.value; M.cShow = 30; render(); });
    document.querySelectorAll('[data-crsperiod]').forEach(function (b) { b.addEventListener('click', function () { M.cPeriod = +b.getAttribute('data-crsperiod'); render(); }); });
    var more = document.getElementById('crs-more'); if (more) more.addEventListener('click', function () { M.cShow = (M.cShow || 30) + 30; render(); });
  }
  function mktScan() {
    var M = state.comp.market;
    M.busy = true; M.msg = null; render();
    var before = M.data && M.data.market ? Date.parse(M.data.market.scannedAt) : 0;
    api('/team-competitors', { method: 'POST', body: JSON.stringify({ action: 'market' }) }).then(function () {
      var tries = 0;
      (function poll() {
        tries++;
        api('/team-competitors?market=1').then(function (d) {
          if (d.market && Date.parse(d.market.scannedAt) > before) {
            M.data = d; M.busy = false; M.msgType = 'ok';
            M.msg = 'Scanned: ' + d.market.videos.length + ' videos' + (d.market.courses ? ' and ' + d.market.courses.length + ' courses' : '') + ' from ' + Object.keys(d.market.channels).length + ' channels (' + d.market.units + ' API units).';
            render(); return;
          }
          if (tries >= 40) { M.busy = false; M.msgType = 'error'; M.msg = 'Still scanning after 2 minutes. Reload the page in a bit.'; render(); return; }
          setTimeout(poll, 3000);
        }).catch(function () { if (tries < 40) setTimeout(poll, 3000); else { M.busy = false; render(); } });
      })();
    }).catch(function (e) { M.busy = false; M.msg = e.message; M.msgType = 'error'; render(); });
  }
  function cmpPost(body, okMsg) {
    var c = state.comp;
    c.busy = true; c.msg = null; render();
    return api('/team-competitors', { method: 'POST', body: JSON.stringify(body) }).then(function (r) {
      c.busy = false; c.msg = typeof okMsg === 'function' ? okMsg(r) : okMsg; c.msgType = 'ok';
      loadCompetitors();
    }).catch(function (e) { c.busy = false; c.msg = e.message; c.msgType = 'error'; render(); });
  }
  // Refresh runs in the background (2026-11-25: as a normal request it ran
  // past Netlify's ~10s limit and the button stuck on "Updating…"). Start
  // it, then re-read every 4 seconds until a run newer than the click shows
  // up, for at most 3 minutes.
  function cmpRefreshNow() {
    var c = state.comp;
    c.busy = true; c.msg = null; render();
    api('/team-competitors', { method: 'POST', body: JSON.stringify({ action: 'refresh' }) }).then(function (r) {
      var since = Date.parse(r.at) - 5000, tries = 0;
      (function poll() {
        tries++;
        api('/team-competitors').then(function (d) {
          var run = d.lastRun;
          if (run && Date.parse(run.ran_at) >= since) {
            c.data = d; c.busy = false; c.msgType = run.error ? 'error' : 'ok';
            c.msg = 'Updated ' + run.channels + ' channels and ' + run.videos + ' videos' + (run.source === 'rss' ? ' (public feeds only: no YouTube API key)' : '') + (run.error ? '. Problems: ' + run.error : '.');
            render(); return;
          }
          if (tries >= 45) { c.busy = false; c.msgType = 'error'; c.msg = 'Still updating after 3 minutes. Reload the page in a bit to see the new numbers.'; render(); return; }
          setTimeout(poll, 4000);
        }).catch(function () { if (tries < 45) setTimeout(poll, 4000); else { c.busy = false; render(); } });
      })();
    }).catch(function (e) { c.busy = false; c.msg = e.message; c.msgType = 'error'; render(); });
  }
  function bindCompetitors() {
    var c = state.comp;
    document.querySelectorAll('[data-cmpview]').forEach(function (b) {
      b.addEventListener('click', function () {
        c.view = b.getAttribute('data-cmpview');
        if (c.view === 'web' && !state.web.loaded && !state.web.loading) { loadWebWatch(); return; }
        if (c.view === 'season' && !(c.season && (c.season.loaded || c.season.loading))) { loadCmpSeason(); return; }
        if ((c.view === 'market' || c.view === 'courses') && !(c.market && (c.market.loaded || c.market.loading))) { loadCmpMarket(); return; }
        if (c.view === 'insights') { loadCmpInsights(); render(); return; }
        render();
      });
    });
    if (c.view === 'web') { bindWebWatch(); return; }
    if (c.view === 'insights') { bindCmpInsights(); return; }
    if (c.view === 'courses') { bindCmpCourses(); return; }
    if (c.view === 'market') {
      var M = c.market;
      document.querySelectorAll('[data-mktexam]').forEach(function (b) { b.addEventListener('click', function () { M.exam = b.getAttribute('data-mktexam'); render(); }); });
      document.querySelectorAll('[data-mktperiod]').forEach(function (b) { b.addEventListener('click', function () { M.period = +b.getAttribute('data-mktperiod'); render(); }); });
      document.querySelectorAll('[data-mktkind]').forEach(function (b) { b.addEventListener('click', function () { M.kind = b.getAttribute('data-mktkind'); render(); }); });
      var scan = document.getElementById('mkt-scan');
      if (scan) scan.addEventListener('click', mktScan);
      document.querySelectorAll('.js-mkt-track').forEach(function (b) {
        b.addEventListener('click', function () {
          b.disabled = true; b.textContent = 'Adding…';
          api('/team-competitors', { method: 'POST', body: JSON.stringify({ action: 'add', input: b.getAttribute('data-id'), label: b.getAttribute('data-label') }) }).then(function () {
            M.msg = 'Now tracking ' + b.getAttribute('data-label') + '. It shows in the YouTube tab after the next update.'; M.msgType = 'ok';
            if (M.data) M.data.tracked = (M.data.tracked || []).concat([b.getAttribute('data-id')]);
            render(); loadCompetitors();
          }).catch(function (e) { M.msg = e.message; M.msgType = 'error'; render(); });
        });
      });
      return;
    }
    if (c.view === 'season') {
      document.querySelectorAll('[data-seasonm]').forEach(function (b) { b.addEventListener('click', function () { c.season.month = +b.getAttribute('data-seasonm'); render(); }); });
      document.querySelectorAll('[data-seasonkind]').forEach(function (b) { b.addEventListener('click', function () { c.season.kind = b.getAttribute('data-seasonkind'); render(); }); });
      var bfb = document.getElementById('season-backfill');
      if (bfb) bfb.addEventListener('click', seasonBackfill);
      return;
    }
    document.querySelectorAll('[data-cmpperiod]').forEach(function (b) { b.addEventListener('click', function () { c.period = +b.getAttribute('data-cmpperiod'); c.vlimit = 40; render(); }); });
    document.querySelectorAll('[data-cmpsort]').forEach(function (th) {
      th.addEventListener('click', function () {
        var key = th.getAttribute('data-cmpsort');
        if (c.sort === key) c.sortDir = -c.sortDir; else { c.sort = key; c.sortDir = key === 'name' ? 1 : -1; }
        render();
      });
    });
    var refresh = document.getElementById('cmp-refresh');
    if (refresh) refresh.addEventListener('click', cmpRefreshNow);
    document.querySelectorAll('[data-cmpbest]').forEach(function (b) { b.addEventListener('click', function () { c.bestKind = b.getAttribute('data-cmpbest'); render(); }); });
    var ideasBtn = document.getElementById('cmp-ideas');
    if (ideasBtn) ideasBtn.addEventListener('click', cmpMakeIdeas);
    if (c.loaded && c.data && c.data.ready !== false) loadCmpIdeas(c.period);
    [['cmp-vchannel', 'vchannel'], ['cmp-vkind', 'vkind'], ['cmp-vsort', 'vsort']].forEach(function (p) {
      var el = document.getElementById(p[0]);
      if (el) el.addEventListener('change', function () { c[p[1]] = el.value; c.vlimit = 40; render(); });
    });
    var vq = document.getElementById('cmp-vq');
    if (vq) {
      vq.addEventListener('change', function () { c.vq = vq.value.trim(); render(); });
      vq.addEventListener('keydown', function (e) { if (e.key === 'Enter') { c.vq = vq.value.trim(); render(); } });
    }
    var more = document.getElementById('cmp-more');
    if (more) more.addEventListener('click', function () { c.vlimit += 40; render(); });
    document.querySelectorAll('.js-cmp-toggle').forEach(function (b) {
      b.addEventListener('click', function () {
        var on = b.getAttribute('data-on') === '1';
        cmpPost({ action: on ? 'remove' : 'restore', channel_id: b.getAttribute('data-id') }, on ? 'Stopped monitoring that channel.' : 'Monitoring that channel again.');
      });
    });
    var add = document.getElementById('cmp-add');
    if (add) add.addEventListener('click', function () {
      var input = document.getElementById('cmp-add-input').value.trim();
      if (!input) return;
      cmpPost({ action: 'add', input: input, label: document.getElementById('cmp-add-label').value.trim() }, function (r) { return r.existed ? 'Already in the list, monitoring it.' : 'Added. Press Refresh now to fetch its numbers.'; });
    });
  }

  // ── Competitor websites (2026-11-25) ─────────────────────────────────
  // Their course pages are read twice a day by web-monitor.js
  // (lib/web-monitor.js): prices and offers, text added or removed, and new
  // pages in a sitemap. This shows what changed, today's prices and the list
  // of pages watched.
  var WEB_KINDS = {
    price: ['💰', 'Price'], offer_new: ['🆕', 'New offer'], offer_gone: ['❌', 'Offer removed'], text: ['✏️', 'Text'],
    title: ['🏷️', 'Title'], page_new: ['📄', 'New page'], page_gone: ['🗑️', 'Page removed'], error: ['⚠️', 'Problem']
  };
  var WEB_KIND_FILTERS = { all: null, price: ['price'], offers: ['offer_new', 'offer_gone'], text: ['text', 'title'], pages: ['page_new', 'page_gone'], error: ['error'] };
  var WEB_EXTRACTORS = [['text', 'Any page (text and ₹ prices)'], ['gfg', 'GeeksforGeeks course list'], ['pw', 'PW batch list'], ['sitemap', 'Sitemap (new and removed pages)']];
  function loadWebWatch() {
    var w = state.web;
    w.loading = true; w.error = null; render();
    api('/team-web-watch').then(function (d) {
      w.data = d; w.loaded = true; w.loading = false; w.error = d.ready === false ? d.error : null; render();
    }).catch(function (e) { w.loading = false; w.loaded = true; w.error = e.message; render(); });
  }
  function webDay(iso) {
    return new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(iso));
  }
  function webTime(iso) {
    return new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
  }
  function webRupees(n, cur) { cur = cur || '₹'; return n == null ? '-' : cur + Number(n).toLocaleString(cur === '₹' ? 'en-IN' : 'en-US'); }
  // GfG serves prices in the visitor's currency, and the checks run on
  // Netlify's US servers, so its prices are in dollars (cents give old
  // readings away: 119.98). Rupee prices never have cents.
  function webCur(o) { return (o && o.currency) || (o && o.price != null && o.price % 1 !== 0 ? '$' : '₹'); }
  // "At a glance" (2026-11-27, "a brief overview of what changed"): per
  // competitor, the period's price cuts and rises, new and removed offers,
  // and text edits, from the same cleaned feed (no noise, no minor edits).
  function renderWebGlance(d, pages, comps) {
    var w = state.web, days = w.glance || 7, from = Date.now() - days * 86400000;
    var dayOf = function (iso) { return pirFmtDate(new Date(Date.parse(iso) + 5.5 * 3600000).toISOString().slice(0, 10)); };
    var by = {};
    d.changes.forEach(function (c) {
      var p = pages[c.page_id];
      if (!p || c.noise || c.minor || Date.parse(c.detected_at) < from) return;
      var g = by[p.competitor] = by[p.competitor] || { cuts: [], rises: [], added: [], removed: [], text: 0, textPages: {}, days: {} };
      g.days[dayOf(c.detected_at)] = 1;
      if (c.kind === 'price' && c.price) (c.price.to < c.price.from ? g.cuts : g.rises).push(c.price);
      else if (c.kind === 'offer_new') g.added.push(c.offer || { name: c.summary.replace(/^New: /, '') });
      else if (c.kind === 'offer_gone') g.removed.push(c.offer || { name: c.summary.replace(/^Gone: /, '') });
      else if (c.kind === 'text' || c.kind === 'title') { g.text++; g.textPages[p.label || p.url] = 1; }
    });
    var pct = function (x) { return x.from ? Math.round(Math.abs(x.to - x.from) / x.from * 100) : null; };
    var priceLine = function (arr, word) {
      var ps = arr.map(pct).filter(function (v) { return v != null; });
      var lo = Math.min.apply(null, ps), hi = Math.max.apply(null, ps);
      var range = !ps.length ? '' : lo === hi ? ' by ' + hi + '%' : ' by ' + lo + '-' + hi + '%';
      var ex = arr[0];
      return word + ' ' + arr.length + ' price' + (arr.length === 1 ? '' : 's') + range + ' (e.g. ' + escapeHtml(ex.name) + ': ' + webRupees(ex.from, ex.cur) + ' → ' + webRupees(ex.to, ex.cur) + ')';
    };
    var names = function (arr) { return arr.slice(0, 3).map(function (o) { return escapeHtml(o.name); }).join('; ') + (arr.length > 3 ? ' and ' + (arr.length - 3) + ' more' : ''); };
    var active = comps.filter(function (c) { return by[c]; });
    var quiet = comps.filter(function (c) { return !by[c]; });
    var problems = d.pages.filter(function (p) { return p.active && p.last_error; });
    var body = active.map(function (c) {
      var g = by[c], bits = [];
      if (g.cuts.length) bits.push('<span class="web-down">' + priceLine(g.cuts, 'Cut') + '</span>');
      if (g.rises.length) bits.push('<span class="web-up">' + priceLine(g.rises, 'Raised') + '</span>');
      if (g.added.length) bits.push('New: ' + names(g.added));
      if (g.removed.length) bits.push('Removed: ' + names(g.removed));
      if (g.text) bits.push('Wording changed on ' + Object.keys(g.textPages).map(escapeHtml).join(', '));
      var when = Object.keys(g.days);
      return '<div class="web-glance-row"><b>' + escapeHtml(c) + '</b><span class="field-hint"> · ' + escapeHtml(when.length > 2 ? when.length + ' days' : when.join(', ')) + '</span><ul>' + bits.map(function (b) { return '<li>' + b + '</li>'; }).join('') + '</ul></div>';
    }).join('');
    var usd = d.changes.some(function (c) { return !c.noise && c.price && c.price.cur && c.price.cur !== '₹' && Date.parse(c.detected_at) >= from; });
    return '<div class="web-glance"><div class="ins-sec-head" style="margin-top:0;"><h3 class="cmp-h">At a glance</h3><div class="tabs cmp-period">' +
      [[7, '7 days'], [30, '30 days'], [90, '90 days']].map(function (x) { return '<button type="button" class="tab-btn' + (days === x[0] ? ' active' : '') + '" data-webglance="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</div></div>' +
      (active.length ? body : '<div class="field-hint">Nothing changed on their pages in the last ' + days + ' days.</div>') +
      (active.length && quiet.length ? '<div class="field-hint" style="margin-top:6px;">No changes: ' + quiet.map(escapeHtml).join(', ') + '.</div>' : '') +
      (problems.length ? '<div class="field-hint web-glance-prob">⚠️ Couldn\'t read: ' + problems.map(function (p) { return escapeHtml(p.competitor + ' ' + (p.label || '')) + ' (' + escapeHtml(p.last_error) + ')'; }).join('; ') + '</div>' : '') +
      (usd ? '<div class="field-hint" style="margin-top:6px;">GfG shows prices in US dollars to our checker (it runs on servers outside India); the % changes are the same in rupees.</div>' : '') +
      '</div>';
  }
  function renderWebWatch() {
    var w = state.web, d = w.data;
    if (w.loading && !w.loaded) return '<div class="card"><div class="field-hint">Loading…</div></div>';
    if (!d || d.ready === false) return '<div class="card"><div class="msg msg-error">Not set up yet: the developer needs to run the website watcher SQL first.' + (w.error ? ' (' + escapeHtml(w.error) + ')' : '') + '</div></div>';
    var pages = {}; d.pages.forEach(function (p) { pages[p.id] = p; });
    var comps = []; d.pages.forEach(function (p) { if (comps.indexOf(p.competitor) === -1) comps.push(p.competitor); });
    var lastCheck = d.pages.reduce(function (a, p) { return p.last_checked_at && (!a || p.last_checked_at > a) ? p.last_checked_at : a; }, null);
    var head = '<div class="cmp-head"><div class="field-hint">Their course pages are read twice a day. Prices, new or removed offers, text changes and new pages show up below.' +
      (lastCheck ? ' Last check ' + escapeHtml(cmpAgo(lastCheck)) + '.' : ' Not checked yet: press Check now.') + '</div>' +
      '<div class="cmp-head-actions"><button type="button" class="btn" id="web-check"' + (w.busy ? ' disabled' : '') + '>' + (w.busy ? 'Checking…' : '↻ Check now') + '</button></div></div>';
    var opt = function (v, l, cur) { return '<option value="' + escapeHtml(v) + '"' + (cur === v ? ' selected' : '') + '>' + escapeHtml(l) + '</option>'; };
    var kinds = WEB_KIND_FILTERS[w.kind];
    var hiddenNoise = 0, hiddenMinor = 0;
    var list = d.changes.filter(function (c) {
      var p = pages[c.page_id];
      if (!p) return false;
      if (c.noise) { hiddenNoise++; return false; }
      if (c.minor && !w.showMinor) { hiddenMinor++; return false; }
      if (w.comp !== 'all' && p.competitor !== w.comp) return false;
      if (kinds && kinds.indexOf(c.kind) === -1) return false;
      return true;
    });
    var shown = list.slice(0, w.limit), lastDay = null;
    var feed = shown.map(function (c) {
      var p = pages[c.page_id], k = WEB_KINDS[c.kind] || ['•', c.kind];
      var day = webDay(c.detected_at), dh = '';
      if (day !== lastDay) { dh = '<div class="web-day">' + escapeHtml(day) + '</div>'; lastDay = day; }
      var canOpen = c.kind === 'text' || c.kind === 'title';
      var det = w.details[c.id], open = w.open[c.id];
      var body = '';
      if (open) {
        if (!det) body = '<div class="field-hint">Loading…</div>';
        else if (det.error) body = '<div class="msg msg-error">' + escapeHtml(det.error) + '</div>';
        else {
          var x = det.detail || {};
          if (c.kind === 'title') body = '<div class="web-diff"><div class="web-del">' + escapeHtml(x.from || '') + '</div><div class="web-add">' + escapeHtml(x.to || '') + '</div></div>';
          else body = '<div class="web-diff">' + (x.added || []).map(function (l) { return '<div class="web-add">' + escapeHtml(l) + '</div>'; }).join('') +
            (x.removed || []).map(function (l) { return '<div class="web-del">' + escapeHtml(l) + '</div>'; }).join('') + '</div>';
        }
      }
      return dh + '<div class="web-chg web-k-' + escapeHtml(c.kind) + '">' +
        '<span class="web-ico" title="' + escapeHtml(k[1]) + '">' + k[0] + '</span>' +
        '<div class="web-chg-main"><div class="web-chg-top"><span class="web-comp">' + escapeHtml(p.competitor) + '</span> · <a href="' + escapeHtml(p.url) + '" target="_blank" rel="noopener">' + escapeHtml(p.label || p.url) + '</a><span class="field-hint"> · ' + escapeHtml(webTime(c.detected_at)) + '</span></div>' +
        '<div class="web-sum">' + (c.price ? escapeHtml(c.price.name) + ': ' + webRupees(c.price.from, c.price.cur) + ' → <b>' + webRupees(c.price.to, c.price.cur) + '</b>' +
          (c.price.from ? ' <span class="' + (c.price.to < c.price.from ? 'web-down' : 'web-up') + '">(' + (c.price.to < c.price.from ? '' : '+') + Math.round((c.price.to - c.price.from) / c.price.from * 100) + '%)</span>' : '') : escapeHtml(c.summary)) +
          (c.minor ? ' <span class="web-minor">minor</span>' : '') + '</div>' +
        (canOpen ? '<button type="button" class="link-btn js-web-open" data-id="' + c.id + '">' + (open ? 'Hide' : 'Show what changed') + '</button>' : '') + body +
        '</div></div>';
    }).join('');
    var hiddenNote = (hiddenNoise || hiddenMinor) ? '<div class="field-hint web-hidden-note">' +
      (hiddenNoise ? hiddenNoise + ' unreliable entr' + (hiddenNoise === 1 ? 'y' : 'ies') + ' hidden (bad reads, rating counts, menus). ' : '') +
      (hiddenMinor ? '<button type="button" class="link-btn" id="web-minor">Show ' + hiddenMinor + ' minor edit' + (hiddenMinor === 1 ? '' : 's') + '</button>' : (w.showMinor ? '<button type="button" class="link-btn" id="web-minor">Hide minor edits</button>' : '')) + '</div>' : '';
    var changes = renderWebGlance(d, pages, comps) + '<h3 class="cmp-h">What changed <span class="field-hint">last 90 days</span></h3>' +
      '<div class="chal-toolbar cmp-vtools"><select id="web-comp">' + opt('all', 'All competitors', w.comp) + comps.map(function (c) { return opt(c, c, w.comp); }).join('') + '</select>' +
      '<select id="web-kind">' + opt('all', 'All changes', w.kind) + opt('price', 'Prices', w.kind) + opt('offers', 'New and removed offers', w.kind) + opt('text', 'Text', w.kind) + opt('pages', 'New and removed pages', w.kind) + opt('error', 'Problems', w.kind) + '</select></div>' +
      hiddenNote + (shown.length ? '<div class="web-feed">' + feed + '</div>' + (list.length > shown.length ? '<button type="button" class="btn" id="web-more" style="margin-top:10px;">Show more (' + (list.length - shown.length) + ' left)</button>' : '')
        : '<div class="field-hint">Nothing yet. Each page\'s first check is its starting point; changes show up from the next check on.</div>');
    return '<div class="card">' +
      (w.msg ? '<div class="msg ' + (w.msgType === 'error' ? 'msg-error' : 'msg-ok') + '">' + escapeHtml(w.msg) + '</div>' : '') +
      head + changes + renderWebPrices(pages, comps) + renderWebHistory(comps) + renderWebPages(comps) + '</div>';
  }
  // One table per competitor: each course / batch with its plan and
  // validity, the price they charge, the struck-out price and % off. The same
  // plan shown on several of their pages is listed once. Prices only guessed
  // from page text (no data on the page) are kept apart, folded away.
  function renderWebPrices(pages, comps) {
    var w = state.web, d = w.data;
    var blocks = comps.filter(function (c) { return w.comp === 'all' || w.comp === c; }).map(function (comp) {
      var seen = {}, rows = [], rough = [];
      d.pages.forEach(function (p) {
        if (p.competitor !== comp || !p.active || !d.offers[p.id]) return;
        d.offers[p.id].list.forEach(function (o) {
          if (o.v !== 2) return;
          if (o.source === 'text') { rough.push({ o: o, p: p }); return; }
          // "GATE DA 2027 Core (Till Feb 2027)" and "GATE DA 2027 Core" at the same price are one plan.
          var k = [String(o.product).replace(/\s*\([^)]*\)/g, ''), o.plan, o.price].join('|').toLowerCase();
          if (seen[k]) { if (!seen[k].o.validity && o.validity) seen[k].o = o; return; }
          seen[k] = { o: o, p: p }; rows.push(seen[k]);
        });
      });
      if (!rows.length && !rough.length) return '';
      var row = function (r) {
        var o = r.o, off = o.price && o.mrp && o.mrp > o.price ? Math.round((1 - o.price / o.mrp) * 100) : null;
        var detail = [o.plan, o.validity].filter(Boolean).join(' · ');
        return '<tr><td><div class="web-prod">' + (o.url ? '<a href="' + escapeHtml(o.url) + '" target="_blank" rel="noopener">' + escapeHtml(o.product) + '</a>' : escapeHtml(o.product)) + '</div>' +
          (detail ? '<div class="web-plan">' + escapeHtml(detail) + '</div>' : '') + '</td>' +
          '<td class="web-pr">' + (o.price ? '<b>' + webRupees(o.price, webCur(o)) + '</b>' : o.price === 0 ? '<b>Free</b>' : '<span class="field-hint">Not listed</span>') +
          (o.mrp ? '<div class="web-mrp"><s>' + webRupees(o.mrp, webCur(o)) + '</s>' + (off ? ' <span class="web-off">' + off + '% off</span>' : '') + '</div>' : '') + '</td></tr>';
      };
      var srcPages = []; rows.forEach(function (r) { if (srcPages.indexOf(r.p) === -1) srcPages.push(r.p); });
      return '<div class="web-pcomp"><div class="web-pcomp-h"><b>' + escapeHtml(comp) + '</b><span class="field-hint"> · from ' + srcPages.map(function (p) { return '<a href="' + escapeHtml(p.url) + '" target="_blank" rel="noopener">' + escapeHtml(p.label || p.url) + '</a>'; }).join(', ') + '</span></div>' +
        (rows.length ? '<table class="web-ptable"><thead><tr><th>Course / batch and plan</th><th class="web-pr">Price</th></tr></thead><tbody>' + rows.map(row).join('') + '</tbody></table>' : '') +
        (rough.length ? '<details class="web-rough"><summary>' + rough.length + ' other price mention' + (rough.length === 1 ? '' : 's') + ' found in page text (no course data on those pages)</summary><table class="web-ptable"><tbody>' + rough.map(row).join('') + '</tbody></table></details>' : '') +
      '</div>';
    }).join('');
    return '<details class="cmp-manage" open><summary>Their prices now</summary>' +
      '<div class="field-hint" style="margin-top:6px;">The price each competitor charges today, read from their own course data: GATE Wallah and GfG batch lists, GO Classes course plans, The ML Hub\'s published plans. Struck-out is their listed MRP. GO Classes and The ML Hub say their prices include GST.</div>' +
      (blocks || '<div class="field-hint">No prices read yet: press Check now.</div>') + '</details>';
  }
  function renderWebPages(comps) {
    var w = state.web, d = w.data;
    var kindLabel = {}; WEB_EXTRACTORS.forEach(function (x) { kindLabel[x[0]] = x[1]; });
    return '<details class="cmp-manage"><summary>Pages watched (' + d.pages.filter(function (p) { return p.active; }).length + ')</summary>' +
      '<div class="cmp-chlist">' + d.pages.map(function (p) {
        return '<div class="cmp-chrow' + (p.active ? '' : ' is-off') + '"><span><b>' + escapeHtml(p.competitor) + '</b> · <a href="' + escapeHtml(p.url) + '" target="_blank" rel="noopener">' + escapeHtml(p.label || p.url) + '</a>' +
          '<span class="field-hint"> · ' + escapeHtml(kindLabel[p.extractor] || p.extractor) +
          (p.last_checked_at ? ' · checked ' + escapeHtml(cmpAgo(p.last_checked_at)) + (p.last_count != null ? ' · ' + p.last_count + (p.extractor === 'sitemap' ? ' pages' : ' prices') : '') : ' · not checked yet') + '</span>' +
          (p.last_error ? '<span class="web-err"> ⚠️ ' + escapeHtml(p.last_error) + '</span>' : '') + (p.active ? '' : ' <span class="field-hint">(stopped)</span>') + '</span>' +
          '<span class="web-row-btns">' + (p.active ? '<button type="button" class="btn btn-small js-web-checkone" data-id="' + p.id + '"' + (w.busy ? ' disabled' : '') + '>Check</button>' : '') +
          '<button type="button" class="btn btn-small js-web-toggle" data-id="' + p.id + '" data-on="' + (p.active ? '1' : '0') + '">' + (p.active ? 'Stop' : 'Watch again') + '</button></span></div>';
      }).join('') + '</div>' +
      '<div class="web-add-form">' +
        '<input type="text" id="web-add-comp" list="web-comp-list" placeholder="Whose page (e.g. GO Classes)"><datalist id="web-comp-list">' + comps.map(function (c) { return '<option value="' + escapeHtml(c) + '">'; }).join('') + '</datalist>' +
        '<input type="text" id="web-add-label" placeholder="Short name (optional)">' +
        '<input type="url" id="web-add-url" placeholder="https://… page link">' +
        '<select id="web-add-kind">' + WEB_EXTRACTORS.map(function (x) { return '<option value="' + x[0] + '">' + escapeHtml(x[1]) + '</option>'; }).join('') + '</select>' +
        '<input type="text" id="web-add-match" placeholder="Only names containing (optional)">' +
        '<button type="button" class="btn btn-primary" id="web-add"' + (w.busy ? ' disabled' : '') + '>Add page</button>' +
      '</div>' +
      '<div class="field-hint">A new page is read once straight away to get its starting point. "Only names containing" is for course lists and sitemaps, e.g. DA or gate-da. Some sites (Unacademy) block automated visits and can\'t be watched. Stopping keeps the history.</div>' +
    '</details>';
  }
  function webPost(body, okMsg) {
    var w = state.web;
    w.busy = true; w.msg = null; render();
    return api('/team-web-watch', { method: 'POST', body: JSON.stringify(body) }).then(function (r) {
      w.busy = false; w.msg = typeof okMsg === 'function' ? okMsg(r) : okMsg; w.msgType = 'ok';
      loadWebWatch();
    }).catch(function (e) { w.busy = false; w.msg = e.message; w.msgType = 'error'; render(); });
  }
  function webCheckMsg(r) {
    return 'Checked ' + r.checked + ' page' + (r.checked === 1 ? '' : 's') + (r.changed ? ', ' + r.changed + ' with changes' : ', no changes') +
      (r.skipped ? '. ' + r.skipped + ' left for the next run' : '') + (r.error ? '. Problems: ' + r.error : '.');
  }
  // All pages are read in the background (see cmpRefreshNow); wait until
  // every active page has been checked since the click, at most 3 minutes.
  function webCheckAll() {
    var w = state.web;
    w.busy = true; w.msg = null; render();
    api('/team-web-watch', { method: 'POST', body: JSON.stringify({ action: 'check' }) }).then(function (r) {
      var since = Date.parse(r.at) - 5000, tries = 0;
      (function poll() {
        tries++;
        api('/team-web-watch').then(function (d) {
          var act = d.pages.filter(function (p) { return p.active; });
          var done = act.filter(function (p) { return p.last_checked_at && Date.parse(p.last_checked_at) >= since; });
          if (done.length === act.length || tries >= 45) {
            var changes = (d.changes || []).filter(function (c) { return Date.parse(c.detected_at) >= since && c.kind !== 'error'; }).length;
            var failed = done.filter(function (p) { return p.last_error; });
            w.data = d; w.busy = false; w.msgType = failed.length || done.length < act.length ? 'error' : 'ok';
            w.msg = done.length < act.length ? 'Still checking after 3 minutes (' + done.length + ' of ' + act.length + ' pages done). Reload the page in a bit.'
              : 'Checked ' + act.length + ' pages: ' + (changes ? changes + ' change' + (changes === 1 ? '' : 's') + ' found' : 'no changes') + (failed.length ? '. Could not read: ' + failed.map(function (p) { return p.label || p.url; }).join(', ') : '.');
            render(); return;
          }
          setTimeout(poll, 4000);
        }).catch(function () { if (tries < 45) setTimeout(poll, 4000); else { w.busy = false; render(); } });
      })();
    }).catch(function (e) { w.busy = false; w.msg = e.message; w.msgType = 'error'; render(); });
  }
  function bindWebWatch() {
    var w = state.web;
    var chk = document.getElementById('web-check');
    if (chk) chk.addEventListener('click', webCheckAll);
    [['web-comp', 'comp'], ['web-kind', 'kind']].forEach(function (p) {
      var el = document.getElementById(p[0]);
      if (el) el.addEventListener('change', function () { w[p[1]] = el.value; w.limit = 60; render(); });
    });
    document.querySelectorAll('[data-webglance]').forEach(function (b) { b.addEventListener('click', function () { state.web.glance = +b.getAttribute('data-webglance'); render(); }); });
    var minorBtn = document.getElementById('web-minor');
    if (minorBtn) minorBtn.addEventListener('click', function () { state.web.showMinor = !state.web.showMinor; render(); });
    var more = document.getElementById('web-more');
    if (more) more.addEventListener('click', function () { w.limit += 60; render(); });
    document.querySelectorAll('.js-web-open').forEach(function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-id');
        w.open[id] = !w.open[id];
        if (w.open[id] && !w.details[id]) {
          api('/team-web-watch?change=' + encodeURIComponent(id)).then(function (r) { w.details[id] = r.change || { error: 'Not found' }; render(); })
            .catch(function (e) { w.details[id] = { error: e.message }; render(); });
        }
        render();
      });
    });
    document.querySelectorAll('.js-web-checkone').forEach(function (b) {
      b.addEventListener('click', function () { webPost({ action: 'check', id: b.getAttribute('data-id') }, webCheckMsg); });
    });
    document.querySelectorAll('.js-web-toggle').forEach(function (b) {
      b.addEventListener('click', function () {
        var on = b.getAttribute('data-on') === '1';
        webPost({ action: on ? 'remove' : 'restore', id: b.getAttribute('data-id') }, on ? 'Stopped watching that page.' : 'Watching that page again.');
      });
    });
    var add = document.getElementById('web-add');
    if (add) add.addEventListener('click', function () {
      var url = document.getElementById('web-add-url').value.trim();
      var comp = document.getElementById('web-add-comp').value.trim();
      if (!url || !comp) { w.msg = 'Fill in whose page it is and its link.'; w.msgType = 'error'; render(); return; }
      webPost({ action: 'add', url: url, competitor: comp, label: document.getElementById('web-add-label').value.trim(), extractor: document.getElementById('web-add-kind').value, match: document.getElementById('web-add-match').value.trim() },
        function (r) { return r.existed ? 'Already in the list, watching it.' : 'Added and read once' + (r.check && r.check.error ? ', but: ' + r.check.error : '.'); });
    });
  }

  // ── 2 AM Club winner popup (2026-11-18) ──────────────────────────────
  // Name, up to two photos (desk setup + LinkedIn picture), prize and the
  // LinkedIn post. Between the two dates (IST) every tracker visitor sees it
  // once, with confetti. Photos are shrunk in the browser to a JPEG of at
  // most 1400px before saving. Preview opens the real tracker popup with
  // the form as it is now (kept in this browser only), saved or not.
  function cwDefaultForm() {
    return { enabled: false, name: '', month: 'December', prize: 3000, linkedin_text: '', linkedin_url: '', headline: '', avatar: null, show_from: '', show_until: '',
      photos: [{ src: '', caption: 'Desk setup' }, { src: '', caption: 'LinkedIn post' }] };
  }
  function loadClubWinner() {
    var cw = state.clubWinner;
    if (cw.loaded || cw.loading) return;
    cw.loading = true; render();
    api('/team-club-winner').then(function (d) {
      var f = cwDefaultForm();
      if (d.winner) {
        Object.keys(f).forEach(function (k) { if (k !== 'photos' && d.winner[k] !== undefined && d.winner[k] !== null) f[k] = d.winner[k]; });
        (d.winner.photos || []).forEach(function (p, i) { if (i < 2) f.photos[i] = { src: p.src || '', caption: p.caption || '' }; });
      }
      cw.form = f; cw.savedEnabled = !!f.enabled; cw.updatedAt = d.updated_at; cw.loaded = true;
      if (f.show_from) f.show_from = ''; // start dates aren't used any more (manual only)
    }).catch(function (e) {
      cw.form = cwDefaultForm(); cw.loaded = true;
      cw.msg = /club_winner/.test(e.message) ? 'The club_winner table doesn\'t exist yet. Run the SQL at the end of supabase/schema.sql, then reload. You can still fill this in and Preview it.' : 'Could not load: ' + e.message;
      cw.msgType = 'error';
    }).then(function () { cw.loading = false; if (state.tab === 'club-winner') render(); });
  }
  function cwStatus(f) {
    // Manual only: live from the moment it's switched on and saved; the
    // optional date only stops it (2026-11-21).
    if (!f.enabled) return { cls: 'off', text: 'Off: nobody sees it' };
    if (f.show_until && dcTodayIST() > f.show_until) return { cls: 'off', text: 'Ended on ' + dcPretty(f.show_until) };
    return { cls: 'live', text: 'Live on the tracker' + (f.show_until ? ', stops after ' + dcPretty(f.show_until) : ', until you switch it off') };
  }
  function dcPretty(iso) {
    if (!iso) return '';
    var d = new Date(iso + 'T00:00:00');
    return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  }
  function renderClubWinner() {
    var cw = state.clubWinner;
    if (!cw.loaded) return '<p class="hint">Loading…</p>';
    var f = cw.form, st = cwStatus(f);
    var photoHtml = f.photos.map(function (p, i) {
      return '<div class="cw-photo-slot">' +
        '<div class="cw-photo-label">' + (i === 0 ? 'Photo 1 (shown big)' : 'Photo 2 (optional)') + '</div>' +
        (p.src ? '<img class="cw-thumb" src="' + escapeHtml(p.src) + '" alt="">' : '<div class="cw-thumb cw-thumb-empty">No photo</div>') +
        '<div class="cw-photo-actions">' +
          '<label class="btn btn-sm">' + (p.src ? 'Replace' : 'Upload') + '<input type="file" accept="image/*" data-cw-photo="' + i + '" hidden></label>' +
          (p.src ? '<button type="button" class="btn btn-sm" data-cw-blur="' + i + '">Blur parts</button>' : '') +
          (p.src ? '<button type="button" class="btn btn-sm" data-cw-remove="' + i + '">Remove</button>' : '') +
        '</div>' +
        '<div class="field"><input type="text" class="cw-cap" data-cw-cap="' + i + '" maxlength="80" placeholder="Caption (optional)" value="' + escapeHtml(p.caption || '') + '"></div>' +
      '</div>';
    }).join('');
    return '<div class="cw-panel">' +
      '<p class="hint">The winners popup on the progress tracker. It only goes out when you switch it on and press Save (you\'ll be asked to confirm); then everyone who opens the tracker sees it (signed in or not), with fireworks. Nothing is ever published by a date on its own.</p>' +
      '<div class="cw-status cw-status-' + st.cls + '">' + escapeHtml(st.text) + '</div>' +
      (cw.msg ? '<div class="msg msg-' + (cw.msgType === 'error' ? 'error' : 'ok') + '">' + escapeHtml(cw.msg) + '</div>' : '') +
      '<div class="cw-grid">' +
        '<label class="field cw-field"><span>Winner\'s name</span><input type="text" id="cw-name" maxlength="80" value="' + escapeHtml(f.name) + '" placeholder="As it should appear"></label>' +
        '<label class="field cw-field"><span>Month</span><input type="text" id="cw-month" maxlength="30" value="' + escapeHtml(f.month) + '"></label>' +
        '<label class="field cw-field"><span>Prize (₹)</span><input type="number" id="cw-prize" min="0" step="1" value="' + escapeHtml(f.prize) + '"></label>' +
        '<label class="field cw-field"><span>Stop showing after (optional)</span><input type="date" id="cw-until" value="' + escapeHtml(f.show_until) + '"></label>' +
      '</div>' +
      '<div class="cw-photos-row">' + photoHtml + '</div>' +
      // Used only by the downloadable LinkedIn-post image (2026-11-21).
      '<div class="cw-avatar-row">' +
        (f.avatar && f.avatar.src ? '<img class="cw-avatar" src="' + escapeHtml(f.avatar.src) + '" alt="">' : '<div class="cw-avatar cw-avatar-empty">' + escapeHtml(cwInitials(f.name)) + '</div>') +
        '<div class="cw-avatar-body">' +
          '<div class="cw-photo-label">Profile picture (for the LinkedIn-post image)</div>' +
          '<div class="cw-photo-actions">' +
            '<label class="btn btn-sm">' + (f.avatar && f.avatar.src ? 'Replace' : 'Upload') + '<input type="file" accept="image/*" id="cw-avatar-file" hidden></label>' +
            (f.avatar && f.avatar.src ? '<button type="button" class="btn btn-sm" id="cw-avatar-remove">Remove</button>' : '') +
          '</div>' +
          '<label class="field cw-field"><span>Their LinkedIn headline (optional)</span><input type="text" id="cw-headline" maxlength="120" value="' + escapeHtml(f.headline || '') + '" placeholder="e.g. GATE DA 2027 aspirant | B.Tech CSE"></label>' +
        '</div>' +
      '</div>' +
      '<label class="field cw-field cw-wide"><span>LinkedIn post text</span><textarea id="cw-text" rows="7" maxlength="3000" placeholder="Paste the winner\'s LinkedIn post">' + escapeHtml(f.linkedin_text) + '</textarea></label>' +
      '<label class="field cw-field cw-wide"><span>LinkedIn post link</span><input type="url" id="cw-url" maxlength="500" value="' + escapeHtml(f.linkedin_url) + '" placeholder="https://www.linkedin.com/posts/..."></label>' +
      '<label class="cw-switch"><input type="checkbox" id="cw-enabled"' + (f.enabled ? ' checked' : '') + '> <span>Live: everyone who opens the tracker sees it (takes effect when you press Save)</span></label>' +
      '<div class="cw-actions-row">' +
        '<button type="button" class="btn" id="cw-preview">Preview on the tracker ↗</button>' +
        '<span class="cw-dl"><select id="cw-download-style" aria-label="Image style"><option value="linkedin">LinkedIn post</option><option value="classic">Classic card</option></select><select id="cw-download-size" aria-label="Image size"><option value="square">Square 1:1 (YouTube, Instagram)</option><option value="portrait">Portrait 4:5 (Instagram, LinkedIn)</option></select><button type="button" class="btn" id="cw-download">Download PNG</button></span>' +
        '<button type="button" class="btn btn-primary" id="cw-save"' + (cw.saving ? ' disabled' : '') + '>' + (cw.saving ? 'Saving…' : 'Save') + '</button>' +
      '</div>' +
    '</div>';
  }
  function cwReadForm() {
    var f = state.clubWinner.form;
    var v = function (id) { var el = document.getElementById(id); return el ? el.value : ''; };
    f.name = v('cw-name'); f.month = v('cw-month'); f.prize = Number(v('cw-prize')) || 0;
    f.show_from = ''; f.show_until = v('cw-until');
    f.linkedin_text = v('cw-text'); f.linkedin_url = v('cw-url').trim();
    if (document.getElementById('cw-headline')) f.headline = v('cw-headline');
    var en = document.getElementById('cw-enabled'); f.enabled = !!(en && en.checked);
    document.querySelectorAll('[data-cw-cap]').forEach(function (el) { f.photos[+el.getAttribute('data-cw-cap')].caption = el.value; });
    return f;
  }
  // Shrinks an uploaded image to a JPEG data URL of at most 1400px on its
  // longest side, lowering quality if it's still too big to store.
  // Blur tool (2026-12-10): drag boxes over anything readable on a laptop or
  // phone screen in a 2 AM Club photo (our video DRM watermark shows the
  // student's email/phone) and those areas are pixelated with big blocks
  // (plain blur can sometimes be undone; big blocks can't). What you see is
  // what gets saved. Resolves with a canvas, or null if cancelled.
  function blurEditor(src) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.crossOrigin = 'anonymous';
      img.onerror = function () { reject(new Error('Could not open that picture for blurring.')); };
      img.onload = function () {
        var W = img.naturalWidth, H = img.naturalHeight, boxes = [], drag = null;
        var block = Math.max(12, Math.round(Math.max(W, H) / 70));
        var ov = document.createElement('div');
        ov.className = 'blur-ov';
        ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', 'Blur parts of the photo');
        ov.innerHTML = '<div class="blur-box">' +
          '<div class="blur-head"><b>Blur parts of the photo</b><span>Drag a tight box over just the text that identifies someone: the email or phone number watermark on the video, a name, an address bar. Check the whole screen, the watermark can sit anywhere on the video.</span></div>' +
          '<div class="blur-stage"><canvas class="blur-canvas"></canvas></div>' +
          '<div class="blur-foot"><span class="blur-count"></span>' +
            '<button type="button" class="btn btn-sm" data-b="undo">Undo</button>' +
            '<button type="button" class="btn btn-sm" data-b="clear">Clear</button>' +
            '<span class="blur-gap"></span>' +
            '<button type="button" class="btn btn-sm" data-b="cancel">Cancel</button>' +
            '<button type="button" class="btn btn-sm btn-primary" data-b="save">Save blurred photo</button></div></div>';
        document.body.appendChild(ov);
        var cv = ov.querySelector('canvas'), ctx = cv.getContext('2d');
        cv.width = W; cv.height = H;
        function pixelate(b) {
          var x = Math.max(0, Math.round(b.x)), y = Math.max(0, Math.round(b.y));
          var w = Math.min(W - x, Math.round(b.w)), h = Math.min(H - y, Math.round(b.h));
          if (w < 2 || h < 2) return;
          // Blocks follow the box: half the shorter side, so a tight box over
          // one line of text gets two rows of blocks (unreadable) and nothing
          // around it is touched. Upscaled smoothly so it reads as a soft
          // smudge, not a mosaic; the detail is gone either way.
          var bk = Math.max(4, Math.min(block, Math.round(Math.min(w, h) / 2)));
          var sw = Math.max(1, Math.ceil(w / bk)), sh = Math.max(1, Math.ceil(h / bk));
          var t = document.createElement('canvas'); t.width = sw; t.height = sh;
          var tx = t.getContext('2d'); tx.imageSmoothingEnabled = true;
          tx.drawImage(cv, x, y, w, h, 0, 0, sw, sh);
          ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
          ctx.imageSmoothingEnabled = true;
          ctx.drawImage(t, 0, 0, sw, sh, x, y, w, h);
          ctx.restore();
        }
        function draw() {
          ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
          ctx.drawImage(img, 0, 0, W, H);
          boxes.forEach(pixelate);
          if (drag && drag.w > 0 && drag.h > 0) {
            ctx.save(); ctx.lineWidth = Math.max(2, W / 400); ctx.setLineDash([ctx.lineWidth * 4, ctx.lineWidth * 3]);
            ctx.strokeStyle = '#ffd400'; ctx.strokeRect(drag.x, drag.y, drag.w, drag.h); ctx.restore();
          }
          ov.querySelector('.blur-count').textContent = boxes.length ? boxes.length + ' area' + (boxes.length === 1 ? '' : 's') + ' blurred' : 'Nothing blurred yet';
        }
        function pt(e) {
          var r = cv.getBoundingClientRect();
          return { x: Math.min(W, Math.max(0, (e.clientX - r.left) * W / r.width)), y: Math.min(H, Math.max(0, (e.clientY - r.top) * H / r.height)) };
        }
        cv.addEventListener('pointerdown', function (e) {
          e.preventDefault(); cv.setPointerCapture(e.pointerId);
          var p = pt(e); drag = { x0: p.x, y0: p.y, x: p.x, y: p.y, w: 0, h: 0 };
        });
        cv.addEventListener('pointermove', function (e) {
          if (!drag) return;
          var p = pt(e);
          drag.x = Math.min(drag.x0, p.x); drag.y = Math.min(drag.y0, p.y);
          drag.w = Math.abs(p.x - drag.x0); drag.h = Math.abs(p.y - drag.y0);
          draw();
        });
        function end() {
          if (!drag) return;
          // a tiny drag (a tap) isn't a box
          if (drag.w > W / 100 && drag.h > H / 100) boxes.push({ x: drag.x, y: drag.y, w: drag.w, h: drag.h });
          drag = null; draw();
        }
        cv.addEventListener('pointerup', end);
        cv.addEventListener('pointercancel', end);
        function close(out) { document.removeEventListener('keydown', onKey); ov.remove(); resolve(out); }
        function onKey(e) { if (e.key === 'Escape') close(null); }
        document.addEventListener('keydown', onKey);
        ov.querySelector('[data-b="undo"]').addEventListener('click', function () { boxes.pop(); draw(); });
        ov.querySelector('[data-b="clear"]').addEventListener('click', function () { boxes = []; draw(); });
        ov.querySelector('[data-b="cancel"]').addEventListener('click', function () { close(null); });
        ov.querySelector('[data-b="save"]').addEventListener('click', function () {
          if (!boxes.length) { ov.querySelector('.blur-count').textContent = 'Drag over a part first'; return; }
          drag = null; draw(); close(cv);
        });
        draw();
      };
      img.src = src;
    });
  }
  // Blurred photo as a data URL that fits the winner card's size limit.
  function blurToDataUrl(cv) {
    var q = 0.88, out = cv.toDataURL('image/jpeg', q);
    while (out.length > 1300000 && q > 0.4) { q -= 0.1; out = cv.toDataURL('image/jpeg', q); }
    if (out.length > 1300000) throw new Error('The blurred photo is too large; upload a smaller one.');
    return out;
  }
  function cwShrink(file, maxSide) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () {
        var max = maxSide || 1400, w = img.naturalWidth, h = img.naturalHeight, k = Math.min(1, max / Math.max(w, h));
        var c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
        var x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        var q = 0.85, out = c.toDataURL('image/jpeg', q);
        while (out.length > 1300000 && q > 0.4) { q -= 0.1; out = c.toDataURL('image/jpeg', q); }
        if (out.length > 1300000) reject(new Error('That image is too large even after shrinking.')); else resolve(out);
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('That file isn\'t an image the browser can read.')); };
      img.src = url;
    });
  }
  // Both 2 AM panels sit on one page and every render() rebuilds both from
  // state, so read both before re-rendering (2026-11-19: uploading a 2nd-place
  // photo used to wipe an unsaved 1st-place name).
  function cwReadBoth() {
    if (state.clubWinner.loaded && state.clubWinner.form && document.getElementById('cw-name')) cwReadForm();
    if (state.clubRunners.loaded && state.clubRunners.form && document.getElementById('cr-month')) crReadForm();
  }
  function cwPayload(f) {
    return { enabled: f.enabled, name: f.name.trim(), month: f.month.trim(), prize: f.prize, linkedin_text: f.linkedin_text, linkedin_url: f.linkedin_url,
      headline: (f.headline || '').trim(), avatar: f.avatar && f.avatar.src ? { src: f.avatar.src } : null,
      show_from: f.show_from, show_until: f.show_until, photos: f.photos.filter(function (p) { return p.src; }) };
  }
  function bindClubWinner() {
    var cw = state.clubWinner;
    if (!cw.loaded) return;
    document.querySelectorAll('[data-cw-photo]').forEach(function (input) {
      input.addEventListener('change', function () {
        var i = +input.getAttribute('data-cw-photo'), file = input.files && input.files[0];
        if (!file) return;
        cwReadBoth();
        cwShrink(file).then(function (src) { cw.form.photos[i].src = src; cw.msg = null; render(); })
          .catch(function (e) { cw.msg = e.message; cw.msgType = 'error'; render(); });
      });
    });
    var avIn = document.getElementById('cw-avatar-file');
    if (avIn) avIn.addEventListener('change', function () {
      var file = avIn.files && avIn.files[0]; if (!file) return;
      cwReadBoth();
      cwShrink(file, 400).then(function (src) { cw.form.avatar = { src: src }; cw.msg = null; render(); })
        .catch(function (e) { cw.msg = e.message; cw.msgType = 'error'; render(); });
    });
    var avRm = document.getElementById('cw-avatar-remove');
    if (avRm) avRm.addEventListener('click', function () { cwReadBoth(); cw.form.avatar = null; render(); });
    document.querySelectorAll('[data-cw-blur]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var i = +btn.getAttribute('data-cw-blur');
        cwReadBoth();
        blurEditor(cw.form.photos[i].src).then(function (cv) {
          if (!cv) return;
          cw.form.photos[i].src = blurToDataUrl(cv);
          cw.msg = 'Blurred. Press Save to keep it.'; cw.msgType = 'ok'; render();
        }).catch(function (e) { cw.msg = e.message; cw.msgType = 'error'; render(); });
      });
    });
    document.querySelectorAll('[data-cw-remove]').forEach(function (btn) {
      btn.addEventListener('click', function () { cwReadBoth(); cw.form.photos[+btn.getAttribute('data-cw-remove')].src = ''; render(); });
    });
    cwBindDownload('cw-download', 'winner', cw);
    var prev = document.getElementById('cw-preview');
    if (prev) prev.addEventListener('click', function () { cwOpenPreview(cw); });
    var save = document.getElementById('cw-save');
    if (save) save.addEventListener('click', function () {
      cwReadBoth(); var f = cwPayload(state.clubWinner.form);
      // Publishing is a deliberate act: confirm when this save turns it on.
      if (f.enabled && !cw.savedEnabled && !window.confirm('Publish the 2 AM Club announcement now?\n\nEveryone who opens the progress tracker will see it from now on.')) return;
      cw.saving = true; cw.msg = null; render();
      api('/team-club-winner', { method: 'PUT', body: JSON.stringify({ winner: f }) }).then(function (d) {
        cw.savedEnabled = f.enabled;
        cw.updatedAt = d.updated_at; cw.msg = 'Saved. ' + cwStatus(cw.form).text + '.' + cwArchiveNote(d); cw.msgType = 'ok'; state.clubArchive.loaded = false; loadClubArchive();
      }).catch(function (e) { cw.msg = 'Could not save: ' + e.message; cw.msgType = 'error'; })
        .then(function () { cw.saving = false; render(); });
    });
  }

  // ── Downloadable PNG of the celebration cards (2026-11-19) ─────────
  // "a downloadable png of the celebratory card to post on our other
  // socials": 1080x1350 (4:5), same night-sky look as the tracker popup.
  // Drawn from the form as it is now (saved or not). Photos are cropped
  // to 16:9 from the centre, like the popup.
  function cwLoadImg(src) {
    return new Promise(function (resolve) {
      if (!src) { resolve(null); return; }
      var im = new Image(); im.onload = function () { resolve(im); }; im.onerror = function () { resolve(null); }; im.src = src;
    });
  }
  function cwCover(ctx, im, x, y, w, h, r) {
    ctx.save(); dcRoundRect(ctx, x, y, w, h, r); ctx.clip();
    ctx.fillStyle = '#0b0b18'; ctx.fillRect(x, y, w, h);
    if (im) {
      var k = Math.max(w / im.naturalWidth, h / im.naturalHeight), dw = im.naturalWidth * k, dh = im.naturalHeight * k;
      ctx.drawImage(im, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
    }
    ctx.restore();
    ctx.save(); dcRoundRect(ctx, x, y, w, h, r); ctx.strokeStyle = 'rgba(255,255,255,0.14)'; ctx.lineWidth = 2; ctx.stroke(); ctx.restore();
  }
  function cwFit(ctx, text, weight, size, maxW, min) {
    while (size > min) { ctx.font = weight + ' ' + size + 'px Poppins, system-ui, sans-serif'; if (ctx.measureText(text).width <= maxW) break; size -= 2; }
    ctx.font = weight + ' ' + size + 'px Poppins, system-ui, sans-serif';
    return size;
  }
  function cwGradText(ctx, text, cx, y, colors) {
    var w = ctx.measureText(text).width, g = ctx.createLinearGradient(cx - w / 2, 0, cx + w / 2, 0);
    colors.forEach(function (c, i) { g.addColorStop(i / (colors.length - 1), c); });
    ctx.fillStyle = g; ctx.fillText(text, cx, y);
  }
  function cwGoldText(ctx, text, cx, y, size) {
    var g = ctx.createLinearGradient(0, y - size, 0, y);
    g.addColorStop(0, '#FFF7D6'); g.addColorStop(0.35, '#FDE68A'); g.addColorStop(1, '#F59E0B');
    ctx.fillStyle = g; ctx.fillText(text, cx, y);
  }
  function cwBackground(ctx, W, H) {
    var g = ctx.createLinearGradient(0, 0, W * 0.6, H);
    g.addColorStop(0, '#221a4a'); g.addColorStop(0.55, '#120f2c'); g.addColorStop(1, '#08091c');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    var seed = 7; var rnd = function () { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (var i = 0; i < 90; i++) {
      var x = rnd() * W, y = rnd() * H, r = rnd() * 1.6 + 0.6;
      ctx.globalAlpha = 0.25 + rnd() * 0.55; ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    // crescent moon, top right: drawn on its own small canvas (disc minus an
    // offset disc), then placed with a soft glow.
    var mc = document.createElement('canvas'); mc.width = 120; mc.height = 120;
    var mx = mc.getContext('2d');
    mx.fillStyle = '#f3e5b5'; mx.beginPath(); mx.arc(60, 60, 38, 0, Math.PI * 2); mx.fill();
    mx.globalCompositeOperation = 'destination-out'; mx.beginPath(); mx.arc(78, 46, 34, 0, Math.PI * 2); mx.fill();
    ctx.save(); ctx.shadowColor = 'rgba(243,229,181,0.55)'; ctx.shadowBlur = 28; ctx.drawImage(mc, W - 180, 50); ctx.restore();
  }
  function cwTag(ctx, text, cx, y) {
    ctx.font = '700 26px Poppins, system-ui, sans-serif';
    var w = ctx.measureText(text).width + 56, h = 56;
    dcRoundRect(ctx, cx - w / 2, y, w, h, 28); ctx.fillStyle = 'rgba(251,191,36,0.12)'; ctx.fill();
    ctx.strokeStyle = 'rgba(251,191,36,0.5)'; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = '#FBBF24'; ctx.fillText(text, cx, y + 37);
  }
  function cwFooter(ctx, W, H) {
    // just the site address (2026-11-21: the "free progress tracker" pitch was removed on request)
    ctx.font = '600 26px Poppins, system-ui, sans-serif'; ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.fillText('taai.live', W / 2, H - 56);
  }
  function cwInitials(name) {
    var parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    return ((parts[0] || '?')[0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
  }
  // Wraps text (keeping line breaks) to lines of at most maxW; returns at
  // most maxLines lines and whether anything was cut.
  function cwWrap(ctx, text, maxW, maxLines) {
    var out = [], cut = false;
    var paras = String(text || '').replace(/\r/g, '').split('\n');
    for (var p = 0; p < paras.length; p++) {
      var words = paras[p].split(/\s+/).filter(Boolean), line = '';
      if (!words.length) { if (out.length && out[out.length - 1] !== '') out.push(''); continue; }
      for (var i = 0; i < words.length; i++) {
        var t = line ? line + ' ' + words[i] : words[i];
        if (ctx.measureText(t).width <= maxW || !line) line = t;
        else { out.push(line); line = words[i]; }
      }
      out.push(line);
    }
    while (out.length && out[out.length - 1] === '') out.pop();
    // maxLines counts text lines only; blank lines between paragraphs are free (drawn as a small gap)
    for (var n = 0, k = 0; k < out.length; k++) { if (out[k] !== '') n++; if (n > maxLines) { out = out.slice(0, k); cut = true; break; } }
    while (out.length && out[out.length - 1] === '') { out.pop(); cut = true; }
    return { lines: out, cut: cut };
  }
  // The winner's post drawn as a LinkedIn-style post on the night sky
  // (2026-11-21, "a mockup of the LinkedIn post with the person's profile
  // pic in the corner and some of the pictures they shared"). No LinkedIn
  // logo and no made-up reaction counts.
  function cwDrawLinkedIn(ctx, W, H, data, photos, avatar, sq, month) {
    var P = 60, cx = W / 2;
    var sans = '-apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
    ctx.textAlign = 'center';
    // 1st place, or 2nd/3rd (2026-11-21: one image per place, same style)
    var place = data.place || 1, ord = { 1: '1st', 2: '2nd', 3: '3rd' }[place] || '1st';
    var defHeadline = place === 1 ? 'Winner, The 2 AM Club · ' + month : ord + ' place, The 2 AM Club · ' + month;
    cwTag(ctx, 'THE 2 AM CLUB · ' + month.toUpperCase() + (place === 1 ? ' WINNER' : ' · ' + ord.toUpperCase() + ' PLACE'), cx, 44);
    cwFit(ctx, 'Congratulations, ' + data.name + '!', 800, sq ? 52 : 58, W - 2 * P, 32);
    var head = 'Congratulations, ' + data.name + '!';
    cwGradText(ctx, head, cx, sq ? 204 : 218, ['#FF7FB7', '#A78BFA', '#4D8BFF']);
    // no prize money in the image (2026-11-21, direct request)
    ctx.font = '500 28px Poppins, system-ui, sans-serif'; ctx.fillStyle = 'rgba(255,255,255,0.78)';
    ctx.fillText(place === 1 ? 'Winner of The 2 AM Club for ' + month : ord + ' place in The 2 AM Club for ' + month, cx, sq ? 248 : 266);
    ctx.textAlign = 'left';
    // the post card
    var x = P, y = sq ? 280 : 304, w = W - 2 * P, bottom = H - 100, h = bottom - y, pad = 34;
    ctx.save(); ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = 40; ctx.shadowOffsetY = 14;
    dcRoundRect(ctx, x, y, w, h, 22); ctx.fillStyle = '#fff'; ctx.fill(); ctx.restore();
    ctx.save(); dcRoundRect(ctx, x, y, w, h, 22); ctx.clip();
    // header: profile picture in the corner, name, headline, "posted" line
    var av = 92, ax = x + pad, ay = y + pad;
    ctx.save(); ctx.beginPath(); ctx.arc(ax + av / 2, ay + av / 2, av / 2, 0, Math.PI * 2); ctx.clip();
    if (avatar) {
      var k = Math.max(av / avatar.naturalWidth, av / avatar.naturalHeight), dw = avatar.naturalWidth * k, dh = avatar.naturalHeight * k;
      ctx.drawImage(avatar, ax + (av - dw) / 2, ay + (av - dh) / 2, dw, dh);
    } else {
      var g = ctx.createLinearGradient(ax, ay, ax + av, ay + av); g.addColorStop(0, '#A78BFA'); g.addColorStop(1, '#4D8BFF');
      ctx.fillStyle = g; ctx.fillRect(ax, ay, av, av);
      ctx.fillStyle = '#fff'; ctx.font = '700 36px ' + sans; ctx.textAlign = 'center'; ctx.fillText(cwInitials(data.name), ax + av / 2, ay + av / 2 + 13); ctx.textAlign = 'left';
    }
    ctx.restore();
    var tx = ax + av + 20, tw = x + w - pad - tx;
    ctx.fillStyle = '#191919'; cwFitSans(ctx, data.name, 700, 32, tw, 22, sans); ctx.fillText(data.name, tx, ay + 34);
    ctx.fillStyle = '#666666'; ctx.font = '400 23px ' + sans;
    var hl = data.headline || defHeadline;
    while (ctx.measureText(hl).width > tw && hl.length > 4) hl = hl.slice(0, -2);
    if (hl !== (data.headline || defHeadline)) hl = hl.replace(/\s*\S?$/, '') + '…';
    ctx.fillText(hl, tx, ay + 66);
    ctx.fillStyle = '#8a8a8a'; ctx.font = '400 21px ' + sans; ctx.fillText('Posted on LinkedIn', tx, ay + 94);
    // post text
    var textTop = ay + av + 26, lh = 34;
    ctx.font = '400 25px ' + sans; ctx.fillStyle = '#191919';
    var maxLines = photos.filter(Boolean).length ? (sq ? 3 : 5) : (sq ? 11 : 15);
    var wr = cwWrap(ctx, data.linkedin_text || '', w - 2 * pad, maxLines), lines = wr.lines;
    var yy = textTop + 25 - lh, lastY = textTop;
    for (var i = 0; i < lines.length; i++) {
      var ln = lines[i];
      yy += (i && lines[i - 1] === '') ? lh * 0.45 : lh; // blank line between paragraphs = a small gap
      if (ln === '') continue;
      lastY = yy;
      if (i === lines.length - 1 && wr.cut) {
        var more = '…see more', mw = ctx.measureText(more).width;
        if (/\s/.test(ln)) ln = ln.replace(/\s+\S*$/, ''); // the next word was cut: drop it whole
        while (ln && ctx.measureText(ln).width + mw + 8 > w - 2 * pad) ln = ln.replace(/\s*\S+$/, '');
        ctx.fillStyle = '#191919'; ctx.fillText(ln.replace(/\s+$/, ''), x + pad, yy);
        ctx.fillStyle = '#666666'; ctx.fillText(more, x + pad + ctx.measureText(ln.replace(/\s+$/, '')).width + 6, yy);
      } else { ctx.fillStyle = '#191919'; ctx.fillText(ln, x + pad, yy); }
    }
    var textEnd = lines.length ? lastY + 18 : textTop;
    // their photos, edge to edge like a feed post
    var barH = 66, imgTop = textEnd + 14, imgBot = bottom - barH, ims = photos.filter(Boolean);
    if (ims.length && imgBot - imgTop > 120) {
      if (ims.length === 1) cwCoverPlain(ctx, ims[0], x, imgTop, w, imgBot - imgTop);
      else { var half = (w - 4) / 2; cwCoverPlain(ctx, ims[0], x, imgTop, half, imgBot - imgTop); cwCoverPlain(ctx, ims[1], x + half + 4, imgTop, half, imgBot - imgTop); }
    }
    // action bar (labels only, no counts)
    ctx.fillStyle = '#e8e8e8'; ctx.fillRect(x + pad, bottom - barH, w - 2 * pad, 2);
    ctx.fillStyle = '#5e5e5e'; ctx.font = '600 23px ' + sans; ctx.textAlign = 'center';
    ['Like', 'Comment', 'Repost', 'Send'].forEach(function (lab, j) { ctx.fillText(lab, x + w * (j + 0.5) / 4, bottom - 22); });
    ctx.restore();
    ctx.textAlign = 'center';
  }
  function cwCoverPlain(ctx, im, x, y, w, h) {
    ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
    ctx.fillStyle = '#f2f2f2'; ctx.fillRect(x, y, w, h);
    var k = Math.max(w / im.naturalWidth, h / im.naturalHeight), dw = im.naturalWidth * k, dh = im.naturalHeight * k;
    // tall phone photos keep their upper part (the screen / desk), not the middle
    var oy = dh > h ? (h - dh) * 0.32 : (h - dh) / 2;
    ctx.drawImage(im, x + (w - dw) / 2, y + oy, dw, dh);
    ctx.restore();
  }
  function cwFitSans(ctx, text, weight, size, maxW, min, fam) {
    while (size > min) { ctx.font = weight + ' ' + size + 'px ' + fam; if (ctx.measureText(text).width <= maxW) break; size -= 2; }
    ctx.font = weight + ' ' + size + 'px ' + fam;
  }
  function cwGoldTextLeft(ctx, text, x, y, size) {
    var g = ctx.createLinearGradient(0, y - size, 0, y);
    g.addColorStop(0, '#FFF7D6'); g.addColorStop(0.35, '#FDE68A'); g.addColorStop(1, '#F59E0B');
    ctx.fillStyle = g; ctx.fillText(text, x, y);
  }
  function cwExportPng(kind, size, style) {
    var sq = size === 'square';
    // kind 'runner:N' = one of the other places (slot N) as its own LinkedIn-post image
    var personIdx = /^runner:(\d)$/.test(kind) ? +kind.slice(7) : -1;
    var li = personIdx >= 0 || (kind !== 'runners' && style === 'linkedin');
    // Square 1:1 for YouTube community / Instagram, portrait 4:5 for feeds (2026-11-19).
    var W = 1080, H = sq ? 1080 : 1350, P = 72;
    var L = sq
      ? { tag: 118, l1: 228, l2: 316, sub: 368, box: 398, boxH: 140, amt: 78, photo: 566, photoMax: 410, rTop: 400, one: 560, nameY2: 300 }
      : { tag: 178, l1: 318, l2: 418, sub: 478, box: 520, boxH: 168, amt: 92, photo: 724, photoMax: 9999, rTop: 530, one: 640, nameY2: 410 };
    var c = document.createElement('canvas'); c.width = W; c.height = H;
    var ctx = c.getContext('2d');
    cwReadBoth();
    var data = kind === 'runners' ? crPayload(state.clubRunners.form) : cwPayload(state.clubWinner.form);
    if (personIdx >= 0) {
      var rf = crPayload(state.clubRunners.form);
      data = Object.assign({ month: rf.month, place: CR_SLOTS[personIdx].place }, rf.people[personIdx]);
    }
    var month = (data.month || '').trim();
    var people = kind === 'runners' ? data.people.map(function (p, i) { return Object.assign({ place: CR_SLOTS[i].place }, p); }).filter(function (p) { return p.name; }) : null;
    if (kind === 'runners' && !people.length) return Promise.reject(new Error('Add 2nd place\'s name first.'));
    if (kind !== 'runners' && !data.name) return Promise.reject(new Error('Add the winner\'s name first.'));
    var srcs = kind === 'runners' ? people.map(function (p) { return p.photos[0] && p.photos[0].src; })
      : li ? data.photos.map(function (p) { return p.src; }).concat([data.avatar && data.avatar.src])
      : [(data.photos[0] || {}).src];
    var fontsReady = document.fonts && document.fonts.load
      ? Promise.all(['800 80px Poppins', '700 26px Poppins', '600 30px Poppins', '500 26px Poppins'].map(function (f) { return document.fonts.load(f); })).catch(function () {})
      : Promise.resolve();
    if (!dcLogo) { dcLogo = new Image(); dcLogo.src = '/logo.webp'; }
    var logoReady = dcLogo.complete ? Promise.resolve() : new Promise(function (r) { dcLogo.onload = r; dcLogo.onerror = r; });
    return Promise.all([fontsReady, logoReady, Promise.all(srcs.map(cwLoadImg))]).then(function (res) {
      var imgs = res[2];
      cwBackground(ctx, W, H);
      if (dcLogo.complete && dcLogo.naturalWidth) ctx.drawImage(dcLogo, 104, 68, 150, 80, P, P - 4, 64 * 150 / 80, 64);
      ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      var cx = W / 2;
      if (li) {
        cwDrawLinkedIn(ctx, W, H, data, imgs.slice(0, imgs.length - 1), imgs[imgs.length - 1], sq, month);
      } else if (kind !== 'runners') {
        cwTag(ctx, 'THE 2 AM CLUB · ' + month.toUpperCase() + ' WINNER', cx, L.tag);
        ctx.font = '700 54px Poppins, system-ui, sans-serif'; ctx.fillStyle = '#fff'; ctx.fillText('Congratulations,', cx, L.l1);
        cwFit(ctx, data.name + '!', 800, 92, W - 2 * P, 48);
        cwGradText(ctx, data.name + '!', cx, L.l2, ['#FF7FB7', '#A78BFA', '#4D8BFF']);
        ctx.font = '500 32px Poppins, system-ui, sans-serif'; ctx.fillStyle = 'rgba(255,255,255,0.75)';
        ctx.fillText('Winner of The 2 AM Club for ' + month, cx, L.sub);
        // no prize box any more (2026-11-21): the photo takes its place
        var ph = Math.min(Math.round((W - 2 * P) * 9 / 16), L.photoMax + (L.photo - L.box)), pw = Math.round(ph * 16 / 9);
        if (pw > W - 2 * P) { pw = W - 2 * P; ph = Math.round(pw * 9 / 16); }
        cwCover(ctx, imgs[0], cx - pw / 2, L.box + 10, pw, ph, 30);
      } else {
        var two = people.length > 1, n = people.length;
        cwTag(ctx, 'THE 2 AM CLUB · ' + month.toUpperCase(), cx, L.tag);
        ctx.font = '700 56px Poppins, system-ui, sans-serif'; ctx.fillStyle = '#fff';
        ctx.fillText('Congratulations to our', cx, L.l1);
        ctx.font = '800 76px Poppins, system-ui, sans-serif';
        cwGradText(ctx, two ? 'runners-up!' : 'runner-up!', cx, L.nameY2 + (sq ? 0 : 0), ['#FF7FB7', '#A78BFA', '#4D8BFF']);
        ctx.font = '500 32px Poppins, system-ui, sans-serif'; ctx.fillStyle = 'rgba(255,255,255,0.75)';
        var n2 = people.filter(function (p) { return p.place === 2; }).length, has3 = people.some(function (p) { return p.place === 3; });
        var placesTxt = (n2 > 1 ? 'Two 2nd places' : n2 ? '2nd place' : '') + (has3 ? (n2 ? ' and 3rd place' : '3rd place') : '');
        ctx.fillText(placesTxt + ' in The 2 AM Club for ' + month, cx, L.sub - (sq ? 0 : 6));
        var gap = n > 2 ? 24 : 32, cw = two ? (W - 2 * P - (n - 1) * gap) / n : L.one;
        var phh0 = Math.round((cw - 32) * 9 / 16), cardH0 = 16 + phh0 + 156;
        // centre the cards in the space between the subtitle and the footer
        var areaTop = L.sub + 40, areaBot = H - 110, top = Math.round(areaTop + Math.max(0, (areaBot - areaTop - cardH0) / 2));
        people.forEach(function (p, i) {
          var x = two ? P + i * (cw + gap) : cx - cw / 2, ccx = x + cw / 2, phh = phh0;
          var cardH = cardH0;
          dcRoundRect(ctx, x, top, cw, cardH, 30); ctx.fillStyle = 'rgba(255,255,255,0.05)'; ctx.fill();
          ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.lineWidth = 2; ctx.stroke();
          cwCover(ctx, imgs[i], x + 16, top + 16, cw - 32, phh, 22);
          var y = top + 16 + phh;
          ctx.font = '700 26px Poppins, system-ui, sans-serif'; ctx.fillStyle = p.place === 2 ? '#E5E7EB' : '#F0B27A';
          ctx.fillText((p.place === 2 ? '2ND' : '3RD') + ' PLACE', ccx, y + 58);
          cwFit(ctx, p.name, 800, n > 2 ? 38 : 46, cw - 40, 22);
          cwGradText(ctx, p.name, ccx, y + 118, ['#FF7FB7', '#A78BFA', '#4D8BFF']);
          // no prize money in the image (2026-11-21)
        });
      }
      cwFooter(ctx, W, H);
      return new Promise(function (resolve, reject) {
        c.toBlob(function (blob) {
          if (!blob) { reject(new Error('Could not make the image.')); return; }
          var a = document.createElement('a'); a.href = URL.createObjectURL(blob);
          var slug = String(data.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
          a.download = (personIdx >= 0 ? 'taai-2am-club-' + ({ 2: '2nd', 3: '3rd' }[data.place] || '2nd') + '-place-' + slug
            : kind === 'runners' ? 'taai-2am-club-runners-up' : li ? 'taai-2am-club-winner-linkedin' : 'taai-2am-club-winner') + (sq ? '-square' : '-portrait') + '.png';
          document.body.appendChild(a); a.click(); a.remove();
          setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
          resolve(c);
        }, 'image/png');
      });
    });
  }
  function cwBindDownload(btnId, kind, st) {
    var btn = document.getElementById(btnId);
    if (!btn) return;
    btn.addEventListener('click', function () {
      btn.disabled = true;
      var sel = document.getElementById(btnId + '-size'), sty = document.getElementById(btnId + '-style');
      cwExportPng(kind, sel ? sel.value : 'square', sty ? sty.value : 'classic').catch(function (e) { st.msg = e.message; st.msgType = 'error'; render(); })
        .then(function () { btn.disabled = false; });
    });
  }

  // ── Other places: 2nd, another 2nd, 3rd (2026-11-21, design B) ──────
  // Shown in the SAME popup as 1st place, side by side, and published
  // together under 1st place's switch and dates (no switch here). Each
  // place is a full LinkedIn-style post: profile picture, headline, post
  // text, up to two photos. Leave a place empty if there's nobody yet;
  // saving later shows the announcement again to everyone.
  // Popup order (2026-12-04): 'w' = 1st place (the panel above), 'r0'-'r2' =
  // the three places below. Any order, each can be left out.
  var CR_ORDER_DEFAULT = ['w', 'r0', 'r1', 'r2'];
  function crFixOrder(o) {
    var out = (Array.isArray(o) ? o : []).filter(function (k) { return CR_ORDER_DEFAULT.indexOf(k) !== -1; });
    CR_ORDER_DEFAULT.forEach(function (k) { if (out.indexOf(k) === -1) out.push(k); });
    return out.filter(function (k, i) { return out.indexOf(k) === i; });
  }
  var CR_SLOTS = [{ place: 2, label: '🥈 2nd place', prize: 2000 }, { place: 2, label: '🥈 2nd place (another)', prize: 2000 }, { place: 3, label: '🥉 3rd place', prize: 1000 }]; // December prizes (2026-12-04)
  function crEmptyPerson(i) {
    return { place: CR_SLOTS[i].place, name: '', prize: CR_SLOTS[i].prize, linkedin_url: '', headline: '', linkedin_text: '', avatar: null, photos: [{ src: '' }, { src: '' }] };
  }
  function crDefaultForm() {
    return { month: 'November', note: '', order: CR_ORDER_DEFAULT.slice(), hidden: [], people: CR_SLOTS.map(function (_, i) { return crEmptyPerson(i); }) };
  }
  function loadClubRunners() {
    var cr = state.clubRunners;
    if (cr.loaded || cr.loading) return;
    cr.loading = true;
    api('/team-club-winner?slot=runners').then(function (d) {
      var f = crDefaultForm(), r = d.runners;
      if (r) {
        if (r.month) f.month = r.month;
        f.note = r.note || '';
        f.order = crFixOrder(r.order);
        f.hidden = Array.isArray(r.hidden) ? r.hidden.slice() : (r.only === true ? ['w'] : []);
        var two = 0;
        (r.people || []).forEach(function (p) {
          var i = p.place === 3 ? 2 : two++;
          if (i > 2) return;
          var ph = (p.photos && p.photos.length ? p.photos : (p.photo ? [p.photo] : [])).slice(0, 2);
          f.people[i] = { place: CR_SLOTS[i].place, name: p.name || '', prize: p.prize || 0, linkedin_url: p.linkedin_url || '', headline: p.headline || '',
            linkedin_text: p.linkedin_text || '', avatar: p.avatar || null, photos: [ph[0] || { src: '' }, ph[1] || { src: '' }] };
        });
      }
      cr.form = f; cr.loaded = true;
    }).catch(function (e) {
      cr.form = crDefaultForm(); cr.loaded = true;
      cr.msg = 'Could not load: ' + e.message; cr.msgType = 'error';
    }).then(function () { cr.loading = false; if (state.tab === 'club-winner') render(); });
  }
  // "What the popup shows": everyone entered (1st place included), each
  // can be shown or left out, in any order.
  function crOrderHtml(f) {
    var w = state.clubWinner.form || {};
    var rows = crFixOrder(f.order).map(function (k, idx, arr) {
      var name, label;
      if (k === 'w') { name = (w.name || '').trim(); label = '🥇 1st place'; }
      else { var i = +k.slice(1); name = (f.people[i].name || '').trim(); label = CR_SLOTS[i].label; }
      var shown = (f.hidden || []).indexOf(k) === -1;
      return '<div class="cr-ord-row' + (name ? '' : ' is-empty') + (shown ? '' : ' is-off') + '">' +
        '<label class="cr-ord-show"><input type="checkbox" data-cr-show="' + k + '"' + (shown ? ' checked' : '') + (name ? '' : ' disabled') + '> ' +
        '<span class="cr-ord-label">' + label + '</span> <b>' + (name ? escapeHtml(name) : 'empty') + '</b></label>' +
        '<span class="cr-ord-btns"><button type="button" class="btn btn-sm" data-cr-up="' + k + '"' + (idx ? '' : ' disabled') + ' aria-label="Move up">▲</button>' +
        '<button type="button" class="btn btn-sm" data-cr-down="' + k + '"' + (idx < arr.length - 1 ? '' : ' disabled') + ' aria-label="Move down">▼</button></span>' +
      '</div>';
    }).join('');
    return '<div class="cr-order"><div class="cw-photo-label">What the popup shows, in this order</div>' +
      '<div class="hint" style="margin:2px 0 8px;">Tick who appears and move them up or down. E.g. for places announced later, untick the ones already announced. The switch on 1st place still turns the whole announcement on and off.</div>' + rows + '</div>';
  }
  function renderClubRunners() {
    var cr = state.clubRunners;
    if (!cr.loaded) return '';
    var f = cr.form;
    var main = state.clubWinner.loaded && state.clubWinner.form ? cwStatus(state.clubWinner.form).text : '';
    var people = f.people.map(function (p, i) {
      var filled = p.name || p.linkedin_text || (p.avatar && p.avatar.src) || p.photos.some(function (x) { return x.src; });
      return '<div class="cr-slot">' +
        '<div class="cr-slot-head"><span class="cw-photo-label">' + CR_SLOTS[i].label + '</span>' +
          '<span class="cr-slot-btns">' + (p.name ? '<button type="button" class="btn btn-sm" data-cr-dl="' + i + '" title="LinkedIn-post style image of this place, in the size picked below">Download image</button>' : '') +
          (filled ? '<button type="button" class="btn btn-sm" data-cr-clear="' + i + '">Clear this place</button>' : '') + '</span></div>' +
        '<div class="cw-grid">' +
          '<label class="field cw-field"><span>Name</span><input type="text" data-cr-name="' + i + '" maxlength="80" value="' + escapeHtml(p.name) + '" placeholder="' + (i === 0 ? 'As it should appear' : 'Leave empty if nobody yet') + '"></label>' +
          '<label class="field cw-field"><span>Prize (₹)</span><input type="number" data-cr-prize="' + i + '" min="0" step="1" value="' + escapeHtml(p.prize) + '"></label>' +
        '</div>' +
        '<div class="cw-avatar-row">' +
          (p.avatar && p.avatar.src ? '<img class="cw-avatar" src="' + escapeHtml(p.avatar.src) + '" alt="">' : '<span class="cw-avatar cw-avatar-empty">' + escapeHtml(p.name.trim() ? cwInitials(p.name) : '?') + '</span>') +
          '<div class="cw-avatar-body"><span class="cw-photo-label">Profile picture</span><div class="cw-photo-actions">' +
            '<label class="btn btn-sm">' + (p.avatar && p.avatar.src ? 'Replace' : 'Upload') + '<input type="file" accept="image/*" data-cr-avatar="' + i + '" hidden></label>' +
            (p.avatar && p.avatar.src ? '<button type="button" class="btn btn-sm" data-cr-avremove="' + i + '">Remove</button>' : '') +
          '</div></div>' +
        '</div>' +
        '<label class="field cw-field"><span>Their LinkedIn headline (optional)</span><input type="text" data-cr-headline="' + i + '" maxlength="120" value="' + escapeHtml(p.headline) + '"></label>' +
        '<label class="field cw-field"><span>LinkedIn post text</span><textarea data-cr-text="' + i + '" rows="4" maxlength="3000" placeholder="Paste their LinkedIn post">' + escapeHtml(p.linkedin_text) + '</textarea></label>' +
        '<label class="field cw-field"><span>LinkedIn post link</span><input type="url" data-cr-url="' + i + '" maxlength="500" value="' + escapeHtml(p.linkedin_url) + '" placeholder="https://www.linkedin.com/posts/..."></label>' +
        '<div class="cr-photos">' + p.photos.map(function (ph, j) {
          return '<div class="cr-photo">' +
            (ph.src ? '<img class="cw-thumb" src="' + escapeHtml(ph.src) + '" alt="">' : '<div class="cw-thumb cw-thumb-empty">Photo ' + (j + 1) + '</div>') +
            '<div class="cw-photo-actions"><label class="btn btn-sm">' + (ph.src ? 'Replace' : 'Upload') + '<input type="file" accept="image/*" data-cr-photo="' + i + ':' + j + '" hidden></label>' +
            (ph.src ? '<button type="button" class="btn btn-sm" data-cr-blur="' + i + ':' + j + '">Blur</button>' : '') +
            (ph.src ? '<button type="button" class="btn btn-sm" data-cr-remove="' + i + ':' + j + '">Remove</button>' : '') + '</div>' +
          '</div>';
        }).join('') + '</div>' +
      '</div>';
    }).join('');
    return '<div class="cw-panel cr-panel">' +
      '<h3 class="cr-head">Other places: 2nd, another 2nd, 3rd</h3>' +
      '<p class="hint">Shown in the same popup as 1st place, everyone side by side, and published together with it: only 1st place\'s switch above publishes it (' + escapeHtml(main || 'set above') + '). Leave a place empty if there\'s nobody in it yet. Saving a change while it\'s live shows the announcement again to everyone, so add a later winner (e.g. on the 30th) and Save.</p>' +
      (cr.msg ? '<div class="msg msg-' + (cr.msgType === 'error' ? 'error' : 'ok') + '">' + escapeHtml(cr.msg) + '</div>' : '') +
      '<div class="cw-grid">' +
        '<label class="field cw-field"><span>Month</span><input type="text" id="cr-month" maxlength="30" value="' + escapeHtml(f.month) + '"></label>' +
        '<label class="field cw-field"><span>"Still to come" note (optional)</span><input type="text" id="cr-note" maxlength="120" value="' + escapeHtml(f.note) + '" placeholder="e.g. One more 2nd place, announced on Nov 30"></label>' +
      '</div>' +
      crOrderHtml(f) +
      '<div class="cr-slots">' + people + '</div>' +
      '<div class="cw-actions-row">' +
        '<button type="button" class="btn" id="cr-preview">Preview everyone on the tracker ↗</button>' +
        '<span class="cw-dl"><select id="cr-download-size" aria-label="Image size"><option value="square">Square 1:1 (YouTube, Instagram)</option><option value="portrait">Portrait 4:5 (Instagram, LinkedIn)</option></select><button type="button" class="btn" id="cr-download">Download PNG</button></span>' +
        '<button type="button" class="btn btn-primary" id="cr-save"' + (cr.saving ? ' disabled' : '') + '>' + (cr.saving ? 'Saving…' : 'Save') + '</button>' +
      '</div>' +
    '</div>';
  }
  function crReadForm() {
    var f = state.clubRunners.form;
    var v = function (id) { var el = document.getElementById(id); return el ? el.value : ''; };
    f.month = v('cr-month'); f.note = v('cr-note');

    var each = function (attr, fn) { document.querySelectorAll('[' + attr + ']').forEach(function (el) { fn(f.people[+el.getAttribute(attr)], el); }); };
    each('data-cr-name', function (p, el) { p.name = el.value; });
    each('data-cr-prize', function (p, el) { p.prize = Number(el.value) || 0; });
    each('data-cr-url', function (p, el) { p.linkedin_url = el.value.trim(); });
    each('data-cr-headline', function (p, el) { p.headline = el.value; });
    each('data-cr-text', function (p, el) { p.linkedin_text = el.value; });
    return f;
  }
  function crPayload(f) {
    return { month: f.month.trim(), note: (f.note || '').trim(), order: crFixOrder(f.order), hidden: (f.hidden || []).slice(),
      people: f.people.map(function (p) {
        return { slot: f.people.indexOf(p), name: p.name.trim(), prize: p.prize, linkedin_url: p.linkedin_url, headline: (p.headline || '').trim(), linkedin_text: p.linkedin_text || '',
          avatar: p.avatar && p.avatar.src ? { src: p.avatar.src } : null,
          photos: p.photos.filter(function (x) { return x.src; }).map(function (x) { return { src: x.src }; }) };
      }) };
  }
  // Both panels' Preview buttons open the whole announcement (1st place plus
  // the other places) from the unsaved forms.
  function cwOpenPreview(st) {
    cwReadBoth();
    var w = cwPayload(state.clubWinner.form);
    if (!w.name) { st.msg = 'Add 1st place\'s name to preview.'; st.msgType = 'error'; render(); return; }
    var r = state.clubRunners.loaded && state.clubRunners.form ? crPayload(state.clubRunners.form) : null;
    try {
      localStorage.setItem('taai_club_winner_preview', JSON.stringify(w));
      if (r) localStorage.setItem('taai_club_runners_preview', JSON.stringify(r)); else localStorage.removeItem('taai_club_runners_preview');
    } catch (e) { st.msg = 'Preview needs the photos to fit in this browser\'s storage; try smaller photos.'; st.msgType = 'error'; render(); return; }
    window.open('/gate-da-progress-tracker?winner-preview', '_blank', 'noopener');
  }
  function bindClubRunners() {
    var crf = state.clubRunners.form;
    document.querySelectorAll('[data-cr-show]').forEach(function (el) {
      el.addEventListener('change', function () {
        cwReadBoth();
        var k = el.getAttribute('data-cr-show'), h = crf.hidden || (crf.hidden = []);
        var at = h.indexOf(k);
        if (el.checked && at !== -1) h.splice(at, 1);
        if (!el.checked && at === -1) h.push(k);
        render();
      });
    });
    ['up', 'down'].forEach(function (dir) {
      document.querySelectorAll('[data-cr-' + dir + ']').forEach(function (btn) {
        btn.addEventListener('click', function () {
          cwReadBoth();
          var o = crFixOrder(crf.order), k = btn.getAttribute('data-cr-' + dir), i = o.indexOf(k), j = dir === 'up' ? i - 1 : i + 1;
          if (j < 0 || j >= o.length) return;
          o[i] = o[j]; o[j] = k; crf.order = o;
          render();
        });
      });
    });
    var cr = state.clubRunners;
    if (!cr.loaded) return;
    var fail = function (e) { cr.msg = e.message; cr.msgType = 'error'; render(); };
    document.querySelectorAll('[data-cr-photo]').forEach(function (input) {
      input.addEventListener('change', function () {
        var ij = input.getAttribute('data-cr-photo').split(':'), file = input.files && input.files[0];
        if (!file) return;
        cwReadBoth();
        // smaller than 1st place's photos: up to six photos go in one save
        cwShrink(file, 1100).then(function (src) { cr.form.people[+ij[0]].photos[+ij[1]] = { src: src }; cr.msg = null; render(); }).catch(fail);
      });
    });
    document.querySelectorAll('[data-cr-avatar]').forEach(function (input) {
      input.addEventListener('change', function () {
        var i = +input.getAttribute('data-cr-avatar'), file = input.files && input.files[0];
        if (!file) return;
        cwReadBoth();
        cwShrink(file, 400).then(function (src) { cr.form.people[i].avatar = { src: src }; cr.msg = null; render(); }).catch(fail);
      });
    });
    document.querySelectorAll('[data-cr-blur]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var ij = btn.getAttribute('data-cr-blur').split(':'), ph = cr.form.people[+ij[0]].photos[+ij[1]];
        cwReadBoth();
        blurEditor(ph.src).then(function (cv) {
          if (!cv) return;
          ph.src = blurToDataUrl(cv);
          cr.msg = 'Blurred. Press Save to keep it.'; cr.msgType = 'ok'; render();
        }).catch(fail);
      });
    });
    document.querySelectorAll('[data-cr-remove]').forEach(function (btn) {
      btn.addEventListener('click', function () { var ij = btn.getAttribute('data-cr-remove').split(':'); cwReadBoth(); cr.form.people[+ij[0]].photos[+ij[1]] = { src: '' }; render(); });
    });
    document.querySelectorAll('[data-cr-avremove]').forEach(function (btn) {
      btn.addEventListener('click', function () { cwReadBoth(); cr.form.people[+btn.getAttribute('data-cr-avremove')].avatar = null; render(); });
    });
    document.querySelectorAll('[data-cr-clear]').forEach(function (btn) {
      btn.addEventListener('click', function () { var i = +btn.getAttribute('data-cr-clear'); cwReadBoth(); cr.form.people[i] = crEmptyPerson(i); render(); });
    });
    cwBindDownload('cr-download', 'runners', cr);
    document.querySelectorAll('[data-cr-dl]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        btn.disabled = true;
        var sel = document.getElementById('cr-download-size');
        cwExportPng('runner:' + btn.getAttribute('data-cr-dl'), sel ? sel.value : 'square', 'linkedin')
          .catch(function (e) { cr.msg = e.message; cr.msgType = 'error'; render(); })
          .then(function () { btn.disabled = false; });
      });
    });
    var prev = document.getElementById('cr-preview');
    if (prev) prev.addEventListener('click', function () { cwOpenPreview(cr); });
    var save = document.getElementById('cr-save');
    if (save) save.addEventListener('click', function () {
      cwReadBoth(); var f = crPayload(state.clubRunners.form);
      cr.saving = true; cr.msg = null; render();
      api('/team-club-winner?slot=runners', { method: 'PUT', body: JSON.stringify({ runners: f }) }).then(function (d) {
        cr.msg = 'Saved. Shown with 1st place: ' + (state.clubWinner.form ? cwStatus(state.clubWinner.form).text : 'see above') + '.' + cwArchiveNote(d); cr.msgType = 'ok'; state.clubArchive.loaded = false; loadClubArchive();
      }).catch(function (e) { cr.msg = 'Could not save: ' + e.message; cr.msgType = 'error'; })
        .then(function () { cr.saving = false; render(); });
    });
  }

  // ── 2 AM Club entries archive (2026-12-03) ─────────────────────────
  // "we want to use the LinkedIn posts as marketing later on": a private
  // copy of everyone's profile picture, headline, post text and photos.
  // Winners are copied in on every save above; other entries are added
  // here, with full-size files uploaded straight to private storage
  // (team-club-archive.js, lib/club-archive.js). Nothing here deletes or
  // overwrites a file.
  var CA_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function cwArchiveNote(d) {
    var a = d && d.archive;
    if (!a) return '';
    if (a.error) return ' (Could not copy into the archive: ' + a.error + '.)';
    return a.archived && a.archived.length ? ' Copied into the archive.' : '';
  }
  function loadClubArchive() {
    var ca = state.clubArchive;
    if (ca.loaded || ca.loading) return;
    ca.loading = true;
    api('/team-club-archive').then(function (d) { ca.people = d.people || []; ca.loaded = true; })
      .catch(function (e) { ca.loaded = true; ca.msg = 'Could not load the archive: ' + e.message; ca.msgType = 'error'; })
      .then(function () { ca.loading = false; if (state.tab === 'club-winner') { cwReadBoth(); render(); } });
  }
  function caBlankForm(p) {
    var now = new Date(Date.now() + 5.5 * 3600 * 1000);
    p = p || {};
    return { key: p.key || '', name: p.name || '', month: p.month || CA_MONTHS[now.getUTCMonth()], year: p.year || now.getUTCFullYear(),
      headline: p.headline || '', linkedin_url: p.linkedin_url || '', linkedin_text: p.linkedin_text || '', notes: p.notes || '', consent: !!p.consent };
  }
  function caIsImage(path) { return /\.(jpe?g|png|webp|gif)$/i.test(path); }
  function caFileHtml(f, key) {
    var nm = f.path.split('/').pop();
    var label = f.kind === 'profile' ? 'Profile picture' : f.kind === 'photo' ? 'Photo' : f.kind === 'screenshot' ? 'Screenshot' : f.kind === 'safe' ? 'Blurred, safe to publish' : 'File';
    var sz = f.bytes ? (f.bytes > 1048576 ? (f.bytes / 1048576).toFixed(1) + ' MB' : Math.round(f.bytes / 1024) + ' KB') : '';
    return '<div class="ca-file' + (f.kind === 'safe' ? ' ca-file-safe' : '') + '">' +
      (caIsImage(f.path) && f.url ? '<a href="' + escapeHtml(f.url) + '" target="_blank" rel="noopener"><img src="' + escapeHtml(f.url) + '" alt="" loading="lazy"></a>' : '<div class="ca-file-icon">' + escapeHtml((nm.split('.').pop() || '').toUpperCase()) + '</div>') +
      '<div class="ca-file-meta"><b>' + label + '</b><span>' + escapeHtml((f.from || '') + (sz ? ' · ' + sz : '')) + '</span>' +
      (f.download ? '<a class="btn btn-sm" href="' + escapeHtml(f.download) + '">Download</a>' : '') +
      (key && f.url && caIsImage(f.path) && (f.kind === 'photo' || f.kind === 'screenshot') ? '<button type="button" class="btn btn-sm" data-ca-blur="' + escapeHtml(key) + '" data-ca-blur-path="' + escapeHtml(f.path) + '">Make blurred copy</button>' : '') +
      '</div></div>';
  }
  // What an entry still lacks (2026-12-10). Permission comes first: without
  // it nothing of theirs goes on the site.
  function caMissing(p) {
    var cur = (p.files || []).filter(function (f) { return f.current !== false; });
    var has = function (kind) { return cur.some(function (f) { return f.kind === kind; }); };
    var out = [];
    if (!p.consent) out.push('permission to use');
    if (!has('profile')) out.push('profile picture');
    if (!String(p.headline || '').trim()) out.push('headline');
    if (!p.linkedin_url) out.push('LinkedIn link');
    if (!String(p.linkedin_text || '').trim()) out.push('post text');
    if (!has('photo')) out.push('photos');
    if (!has('screenshot')) out.push('full-post screenshot');
    return out;
  }
  function caMissingHtml(p) {
    var m = caMissing(p);
    return m.length ? '<div class="ca-missing"><b>Missing:</b> ' + m.map(function (x, i) { return '<span' + (i === 0 && x === 'permission to use' ? ' class="ca-missing-key"' : '') + '>' + escapeHtml(x) + '</span>'; }).join('') + '</div>'
      : '<div class="ca-missing ca-missing-none">All details in</div>';
  }
  function caPersonHtml(p) {
    var ca = state.clubArchive;
    var cur = (p.files || []).filter(function (f) { return f.current !== false; });
    var old = (p.files || []).filter(function (f) { return f.current === false; });
    var av = cur.filter(function (f) { return f.kind === 'profile' && f.url; }).pop();
    var place = p.place ? ['', '1st place', '2nd place', '3rd place'][p.place] : 'Entry';
    var busy = ca.busy === p.key;
    return '<div class="ca-person">' +
      '<div class="ca-head">' +
        (av ? '<img class="cw-avatar" src="' + escapeHtml(av.url) + '" alt="">' : '<div class="cw-avatar cw-avatar-empty">' + escapeHtml(cwInitials(p.name)) + '</div>') +
        '<div class="ca-head-text"><div class="ca-name">' + escapeHtml(p.name) + ' <span class="ca-place' + (p.place ? ' ca-place-win' : '') + '">' + place + '</span></div>' +
          (p.headline ? '<div class="ca-headline">' + escapeHtml(p.headline) + '</div>' : '') +
          '<div class="ca-tags"><span class="ca-consent ' + (p.consent ? 'ok' : 'no') + '">' + (p.consent ? 'Permission to use: yes' : 'Permission to use: not recorded') + '</span>' +
          (p.linkedin_url ? '<a href="' + escapeHtml(p.linkedin_url) + '" target="_blank" rel="noopener">LinkedIn post ↗</a>' : '') + '</div>' +
          caMissingHtml(p) +
        '</div>' +
        '<div class="ca-actions"><button type="button" class="btn btn-sm" data-ca-edit="' + escapeHtml(p.key) + '">Edit details</button>' +
          '<label class="btn btn-sm' + (busy ? ' is-disabled' : '') + '">' + (busy ? 'Uploading…' : 'Add files') + '<input type="file" multiple accept="image/*,application/pdf,video/mp4,video/quicktime" data-ca-add="' + escapeHtml(p.key) + '" hidden' + (busy ? ' disabled' : '') + '></label></div>' +
      '</div>' +
      ((p.posts || []).length ? '<div class="ca-li">' + p.posts.map(function (x) {
          return '<span>Saved from LinkedIn ' + escapeHtml(caWhen(x.saved_at)) + (x.published ? ' · posted ' + escapeHtml(caWhen(x.published)) : '') +
            (x.likes != null ? ' · ' + x.likes + ' likes' : '') + (x.comments != null ? ' · ' + x.comments + ' comments' : '') + '</span>' +
            '<button type="button" class="btn btn-sm" data-ca-resave="' + escapeHtml(x.url) + '">' + (ca.importing === x.url ? 'Saving…' : 'Save again') + '</button>';
        }).join('') + '</div>' : '') +
      (p.linkedin_text ? '<details class="ca-post"><summary>Post text (' + p.linkedin_text.length + ' characters)</summary><pre>' + escapeHtml(p.linkedin_text) + '</pre><button type="button" class="btn btn-sm" data-ca-copy="' + escapeHtml(p.key) + '">Copy text</button></details>' : '') +
      (p.text_history && p.text_history.length ? '<details class="ca-post"><summary>Earlier post text (' + p.text_history.length + ')</summary>' + p.text_history.slice().reverse().map(function (h) { return '<pre>' + escapeHtml(h.text) + '</pre>'; }).join('') + '</details>' : '') +
      (p.notes ? '<div class="ca-notes">' + escapeHtml(p.notes) + '</div>' : '') +
      (cur.length ? '<div class="ca-files">' + cur.map(function (f) { return caFileHtml(f, p.key); }).join('') + '</div>' : '<p class="hint">No pictures yet.</p>') +
      (old.length ? '<details class="ca-old"><summary>Earlier versions (' + old.length + ')</summary><div class="ca-files">' + old.map(caFileHtml).join('') + '</div></details>' : '') +
    '</div>';
  }
  function caFormHtml(f) {
    var ca = state.clubArchive;
    var opt = CA_MONTHS.map(function (m) { return '<option' + (m === f.month ? ' selected' : '') + '>' + m + '</option>'; }).join('');
    return '<div class="ca-form">' +
      '<h4>' + (f.key ? 'Edit ' + escapeHtml(f.name) : 'Add an entry') + '</h4>' +
      '<div class="cw-grid">' +
        '<label class="field cw-field"><span>Name</span><input type="text" id="ca-name" maxlength="80" value="' + escapeHtml(f.name) + '"' + (f.key ? ' readonly' : '') + '></label>' +
        '<label class="field cw-field"><span>Month</span><select id="ca-month"' + (f.key ? ' disabled' : '') + '>' + opt + '</select></label>' +
        '<label class="field cw-field"><span>Year</span><input type="number" id="ca-year" min="2026" max="2100" value="' + escapeHtml(f.year) + '"' + (f.key ? ' readonly' : '') + '></label>' +
      '</div>' +
      '<label class="field cw-field cw-wide"><span>LinkedIn post link</span><input type="url" id="ca-url" maxlength="500" value="' + escapeHtml(f.linkedin_url) + '" placeholder="https://www.linkedin.com/posts/..."></label>' +
      '<label class="field cw-field cw-wide"><span>Their LinkedIn headline (bio)</span><input type="text" id="ca-headline" maxlength="200" value="' + escapeHtml(f.headline) + '"></label>' +
      '<label class="field cw-field cw-wide"><span>Post text</span><textarea id="ca-text" rows="6" maxlength="6000">' + escapeHtml(f.linkedin_text) + '</textarea></label>' +
      '<label class="field cw-field cw-wide"><span>Notes (only the team sees these)</span><input type="text" id="ca-notes" maxlength="1000" value="' + escapeHtml(f.notes) + '" placeholder="e.g. great desk photo, asked on Dec 3"></label>' +
      (f.key ? '' :
        '<div class="cw-grid">' +
          '<label class="field cw-field"><span>Profile picture (full size)</span><input type="file" id="ca-avatar" accept="image/*"></label>' +
          '<label class="field cw-field"><span>Photos + a screenshot of the full post (full size, several allowed)</span><input type="file" id="ca-photos" multiple accept="image/*,application/pdf,video/mp4,video/quicktime"></label>' +
        '</div>') +
      '<label class="cw-switch"><input type="checkbox" id="ca-consent"' + (f.consent ? ' checked' : '') + '> <span>They said we can use their post and photos in our marketing</span></label>' +
      '<div class="cw-actions-row"><button type="button" class="btn" id="ca-cancel">Cancel</button><button type="button" class="btn btn-primary" id="ca-save"' + (ca.busy ? ' disabled' : '') + '>' + (ca.busy ? 'Saving…' : 'Save to the archive') + '</button></div>' +
    '</div>';
  }
  function renderClubArchive() {
    var ca = state.clubArchive;
    var groups = {}, order = [];
    ca.people.forEach(function (p) { var g = p.month + ' ' + p.year; if (!groups[g]) { groups[g] = []; order.push(g); } groups[g].push(p); });
    order.forEach(function (g) { groups[g].sort(function (a, b) { return (a.place || 9) - (b.place || 9) || a.name.localeCompare(b.name); }); });
    return '<div class="cw-panel cr-panel ca-panel">' +
      '<h3 class="cr-head">Entries archive (private)</h3>' +
      '<p class="hint">A safe copy of each entry for marketing later: profile picture, LinkedIn headline, post text and photos. Winners above are copied in every time they\'re saved; add any other entry here with its full-size pictures. These are our own copies, so they stay even if the person deletes or edits their post on LinkedIn (add a screenshot of the full post too). Files sit in private storage that only the team can open (download links last an hour), and nothing here is ever overwritten or deleted. Before using someone\'s post or photos in an ad, ask them and tick the permission box.</p>' +
      (ca.msg ? '<div class="msg msg-' + (ca.msgType === 'error' ? 'error' : 'ok') + '">' + escapeHtml(ca.msg) + '</div>' : '') +
      '<div class="ca-import">' +
        '<h4>Save entries from LinkedIn</h4>' +
        '<p class="hint">Paste the link of every entry\'s LinkedIn post, one per line (or all at once, any separator). Each one is saved with its full text, every picture, the author\'s profile picture, and a copy of the page as it was. Links already in the archive are saved again (new pictures are added, earlier text is kept). LinkedIn doesn\'t let us search the hashtag, so the links have to come from you: the tags on TAAI\'s page and the #The2AMClub hashtag.</p>' +
        '<textarea id="ca-links" rows="4" placeholder="https://www.linkedin.com/posts/...\nhttps://www.linkedin.com/posts/..."' + (ca.importing ? ' disabled' : '') + '></textarea>' +
        '<div class="cw-actions-row"><button type="button" class="btn btn-primary" id="ca-import"' + (ca.importing ? ' disabled' : '') + '>' + (ca.importing ? 'Saving…' : 'Save these posts') + '</button></div>' +
        (ca.importLog.length ? '<ul class="ca-log">' + ca.importLog.map(function (l) { return '<li class="' + (l.ok ? 'ok' : l.ok === false ? 'bad' : '') + '">' + escapeHtml(l.text) + '</li>'; }).join('') + '</ul>' : '') +
      '</div>' +
      (ca.form ? caFormHtml(ca.form) : '<div><button type="button" class="btn" id="ca-new">+ Add an entry by hand</button></div>') +
      (ca.loaded && ca.people.length ? (function () {
        var tally = {}, n = 0;
        ca.people.forEach(function (p) { var m = caMissing(p); if (m.length) n++; m.forEach(function (x) { tally[x] = (tally[x] || 0) + 1; }); });
        var keys = Object.keys(tally);
        return '<div class="ca-gaps">' + (n ? '<b>' + n + ' of ' + ca.people.length + ' entries have gaps:</b> ' + keys.map(function (k) { return escapeHtml(k) + ' (' + tally[k] + ')'; }).join(', ') : '<b>Every entry has all its details.</b>') + '</div>';
      })() : '') +
      (!ca.loaded ? '<p class="hint">Loading…</p>' : !ca.people.length ? '<p class="hint">Nobody in the archive yet.</p>' :
        order.map(function (g) { return '<div class="ca-group"><div class="ca-group-head">' + escapeHtml(g) + ' · ' + groups[g].length + '</div>' + groups[g].map(caPersonHtml).join('') + '</div>'; }).join('')) +
    '</div>';
  }
  function caReadForm() {
    var f = state.clubArchive.form;
    if (!f || !document.getElementById('ca-name')) return f;
    var v = function (id) { var el = document.getElementById(id); return el ? el.value : ''; };
    f.name = v('ca-name').trim(); f.month = v('ca-month') || f.month; f.year = Number(v('ca-year')) || f.year;
    f.linkedin_url = v('ca-url').trim(); f.headline = v('ca-headline'); f.linkedin_text = v('ca-text'); f.notes = v('ca-notes');
    f.consent = !!(document.getElementById('ca-consent') || {}).checked;
    return f;
  }
  // Uploads files straight to private storage (signed links), then records them.
  function caUpload(key, items) {
    if (!items.length) return Promise.resolve(0);
    return api('/team-club-archive', { method: 'POST', body: JSON.stringify({ action: 'upload-urls', key: key,
      files: items.map(function (it) { return { name: it.file.name, type: it.file.type, size: it.file.size, kind: it.kind }; }) }) })
      .then(function (d) {
        return Promise.all(d.uploads.map(function (u, i) {
          return fetch(u.url, { method: 'PUT', headers: { 'Content-Type': items[i].file.type || 'application/octet-stream' }, body: items[i].file })
            .then(function (r) { if (!r.ok) throw new Error(items[i].file.name + ' did not upload (' + r.status + ')'); });
        })).then(function () {
          return api('/team-club-archive', { method: 'POST', body: JSON.stringify({ action: 'attach', key: key,
            files: d.uploads.map(function (u, i) { return { path: u.path, kind: items[i].kind, name: items[i].file.name }; }) }) });
        }).then(function (r) { return r.added; });
      });
  }
  function caWhen(iso) {
    if (!iso) return '';
    return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
  }
  // One request per link (each fetch + picture copy takes a few seconds).
  function caImportLinks(urls) {
    var ca = state.clubArchive;
    ca.importLog = urls.map(function (u) { return { url: u, text: 'Waiting: ' + u }; });
    var i = 0, saved = 0;
    function next() {
      if (i >= urls.length) { ca.importing = false; caReload(saved + ' of ' + urls.length + ' post' + (urls.length === 1 ? '' : 's') + ' saved.', saved === urls.length ? 'ok' : 'error'); return; }
      var u = urls[i], row = ca.importLog[i]; ca.importing = u; row.text = 'Saving: ' + u; cwReadBoth(); render();
      api('/team-club-archive', { method: 'POST', body: JSON.stringify({ action: 'import', url: u }) }).then(function (r) {
        saved++; row.ok = true;
        row.text = r.name + ': saved ' + r.text_chars + ' characters and ' + r.pictures + ' picture' + (r.pictures === 1 ? '' : 's') + (r.merged ? ' (already in the archive, updated)' : '');
      }).catch(function (e) { row.ok = false; row.text = u + ': ' + e.message; })
        .then(function () { i++; next(); });
    }
    next();
  }
  function caFileKind(file, fallback) { return /^image\//.test(file.type) ? fallback : 'other'; }
  function caReload(msg, type) {
    var ca = state.clubArchive;
    ca.msg = msg; ca.msgType = type; ca.loaded = false; ca.busy = false;
    cwReadBoth(); render(); loadClubArchive();
  }
  function bindClubArchive() {
    var ca = state.clubArchive;
    var ib = document.getElementById('ca-import');
    if (ib) ib.addEventListener('click', function () {
      var raw = (document.getElementById('ca-links') || {}).value || '';
      var urls = [], seen = {};
      (raw.match(/https:\/\/[^\s<>"']+/g) || []).forEach(function (u) {
        u = u.replace(/[),.;]+$/, '');
        if (/linkedin\.com\/(posts|feed\/update|pulse)\//i.test(u) && !seen[u]) { seen[u] = 1; urls.push(u); }
      });
      if (!urls.length) { ca.msg = 'No LinkedIn post links found. They look like https://www.linkedin.com/posts/...'; ca.msgType = 'error'; cwReadBoth(); render(); return; }
      ca.msg = null; caImportLinks(urls);
    });
    document.querySelectorAll('[data-ca-resave]').forEach(function (b) {
      b.addEventListener('click', function () { if (!ca.importing) caImportLinks([b.getAttribute('data-ca-resave')]); });
    });
    var nb = document.getElementById('ca-new');
    if (nb) nb.addEventListener('click', function () { cwReadBoth(); ca.form = caBlankForm(); ca.msg = null; render(); });
    var cancel = document.getElementById('ca-cancel');
    if (cancel) cancel.addEventListener('click', function () { cwReadBoth(); ca.form = null; render(); });
    document.querySelectorAll('[data-ca-edit]').forEach(function (b) {
      b.addEventListener('click', function () {
        var p = ca.people.filter(function (x) { return x.key === b.getAttribute('data-ca-edit'); })[0];
        if (!p) return; cwReadBoth(); ca.form = caBlankForm(p); ca.msg = null; render();
        var el = document.querySelector('.ca-form'); if (el) el.scrollIntoView({ block: 'center' });
      });
    });
    document.querySelectorAll('[data-ca-copy]').forEach(function (b) {
      b.addEventListener('click', function () {
        var p = ca.people.filter(function (x) { return x.key === b.getAttribute('data-ca-copy'); })[0];
        if (p && navigator.clipboard) navigator.clipboard.writeText(p.linkedin_text).then(function () { b.textContent = 'Copied'; setTimeout(function () { b.textContent = 'Copy text'; }, 1500); });
      });
    });
    // Blurred copy: the original stays untouched; the copy is added next to
    // it as "Blurred, safe to publish".
    document.querySelectorAll('[data-ca-blur]').forEach(function (b) {
      b.addEventListener('click', function () {
        var key = b.getAttribute('data-ca-blur'), path = b.getAttribute('data-ca-blur-path');
        var p = ca.people.filter(function (x) { return x.key === key; })[0];
        var f = p && (p.files || []).filter(function (x) { return x.path === path; })[0];
        if (!f || !f.url || ca.busy) return;
        blurEditor(f.url).then(function (cv) {
          if (!cv) return null;
          return new Promise(function (res) { cv.toBlob(res, 'image/jpeg', 0.9); }).then(function (blob) {
            if (!blob) throw new Error('Could not make the blurred picture.');
            var base = path.split('/').pop().replace(/\.[^.]*$/, '').replace(/^\d{8}T\d{6}-\d+-/, '');
            var file = new File([blob], base + '-blurred.jpg', { type: 'image/jpeg' });
            ca.busy = key; cwReadBoth(); render();
            return caUpload(key, [{ file: file, kind: 'safe' }]).then(function () { caReload('Blurred copy saved next to the original.', 'ok'); });
          });
        }).catch(function (e) { ca.busy = false; ca.msg = e.message; ca.msgType = 'error'; cwReadBoth(); render(); });
      });
    });
    document.querySelectorAll('[data-ca-add]').forEach(function (inp) {
      inp.addEventListener('change', function () {
        var files = Array.prototype.slice.call(inp.files || []);
        if (!files.length) return;
        var key = inp.getAttribute('data-ca-add');
        cwReadBoth(); caReadForm(); ca.busy = key; ca.msg = null; render();
        caUpload(key, files.map(function (f) { return { file: f, kind: caFileKind(f, 'photo') }; }))
          .then(function (n) { caReload(n + ' file' + (n === 1 ? '' : 's') + ' added.', 'ok'); })
          .catch(function (e) { caReload('Could not add the files: ' + e.message, 'error'); });
      });
    });
    var save = document.getElementById('ca-save');
    if (save) save.addEventListener('click', function () {
      cwReadBoth(); var f = caReadForm();
      if (!f.name) { ca.msg = 'Add their name.'; ca.msgType = 'error'; render(); return; }
      var items = [];
      var av = document.getElementById('ca-avatar'), ph = document.getElementById('ca-photos');
      if (av && av.files && av.files[0]) items.push({ file: av.files[0], kind: 'profile' });
      if (ph && ph.files) Array.prototype.forEach.call(ph.files, function (file) { items.push({ file: file, kind: caFileKind(file, 'photo') }); });
      ca.busy = true; ca.msg = null; render();
      api('/team-club-archive', { method: 'POST', body: JSON.stringify({ action: 'save', person: { key: f.key || undefined, name: f.name, month: f.month, year: f.year,
        headline: f.headline, linkedin_url: f.linkedin_url, linkedin_text: f.linkedin_text, notes: f.notes, consent: f.consent, clear: !!f.key } }) })
        .then(function (d) { return caUpload(d.key, items); })
        .then(function (n) { ca.form = null; caReload('Saved to the archive' + (n ? ' with ' + n + ' file' + (n === 1 ? '' : 's') : '') + '.', 'ok'); })
        .catch(function (e) { ca.busy = false; ca.msg = 'Could not save: ' + e.message; ca.msgType = 'error'; render(); });
    });
  }

  // ── Day card (2026-10-09) ────────────────────────────────────────────
  // A 1:1 (1080x1080) image of one day's tasks for a batch, for marketing
  // posts ("screenshots of the current day tasks or the next day of the
  // 120 days 70 marks batch"). Reads the same public /api/tracker-data the
  // tracker uses (guest view, ?batch=), so it always matches the live
  // schedule. Drawn straight onto a <canvas> (no library) and downloaded
  // as PNG. Day numbers follow the tracker's own badge rules.
  var DC_SUBJECT_COLORS = {
    'Linear Algebra': '#A78BFA', 'Probability': '#60A5FA', 'Statistics': '#34D399',
    'Calculus': '#F472B6', 'Machine Learning': '#FBBF24', 'Python': '#38BDF8',
    'Data Structures': '#FB923C', 'Algorithms': '#F87171', 'DBMS': '#2DD4BF',
    'AI': '#C084FC', 'AI (Logic)': '#C084FC', 'Quiz & Test Series': '#94A3B8',
  };
  // From the batch setting (Students > Batches) once loaded.
  var DC_BATCHES = {
    D: { label: '120 Days - 70 Marks', length: 120 },
    C: { label: '180 Days Batch C', length: 180 },
  };
  function dcBatch(id) {
    var b = teamBatch(id);
    if (b) return { label: b.title || b.label, length: b.days, count: b.count, start: b.start, examDate: b.examDate || DC_EXAM_DATE, targetMarks: b.targetMarks || 0 };
    return Object.assign({ count: id === 'D' ? 'exam' : 'start', start: DC_C_START, examDate: DC_EXAM_DATE, targetMarks: id === 'D' ? 70 : 85 }, DC_BATCHES[id] || DC_BATCHES.C);
  }
  var DC_EXAM_DATE = '2027-02-06';
  var DC_C_START = '2026-08-01';

  function dcTodayIST() {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  }
  function dcAddDays(iso, n) {
    var d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
  }
  function dcDiffDays(a, b) { return Math.round((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 864e5); }
  function dcSelectedDate() {
    var dc = state.dayCard, today = dcTodayIST();
    if (dc.which === 'tomorrow') return dcAddDays(today, 1);
    if (dc.which === 'custom' && dc.date) return dc.date;
    return today;
  }
  function dcDayNumber(batch, iso) {
    var b = dcBatch(batch);
    if (b.count === 'exam') return Math.min(b.length, Math.max(0, b.length + 1 - Math.max(0, dcDiffDays(b.examDate, iso)))); // same rule as the tracker badge: Oct 9 = Day 1
    return Math.max(0, dcDiffDays(iso, b.start || DC_C_START) + 1);
  }
  function dcMonthKey(batch, iso) { return batch + ':' + iso.slice(0, 7); }

  function loadDayCardMonth() {
    var dc = state.dayCard, iso = dcSelectedDate(), key = dcMonthKey(dc.batch, iso);
    if (dc.months[key] || dc.loading) { drawDayCard(); return; }
    dc.loading = true; dc.error = null; render();
    fetch('/api/tracker-data?month=' + iso.slice(0, 7) + '&batch=' + encodeURIComponent(dc.batch))
      .then(function (r) { if (!r.ok) throw new Error('Could not load the schedule (' + r.status + ')'); return r.json(); })
      .then(function (d) { dc.months[key] = (d.schedule && d.schedule.days) || []; })
      .catch(function (e) { dc.error = e.message; })
      .then(function () { dc.loading = false; render(); });
  }

  function dcTasksFor(batch, iso) {
    var days = state.dayCard.months[dcMonthKey(batch, iso)];
    if (!days) return null;
    var day = days.filter(function (d) { return d.date === iso; })[0];
    return day ? day.tasks.slice().sort(function (a, b) { return a.position - b.position; }) : [];
  }

  // Caption prompt (2026-10-09, replaced the Claude-API "Generate caption"
  // button: "give me a prompt for the caption, I will generate it somewhere
  // else ... with a copyable button, filled in every day"). Built from the
  // same day as the picture; paste it into any AI chat. The facts and rules
  // are the ones the team agreed for these captions.
  // The prompt is a template (2026-10-09, "keep the prompt editable even
  // after deployment"): the saved one lives in site_settings.
  // daycard_prompt_template (edited below the prompt), the default is this
  // constant. {{placeholders}} are filled from the selected day.
  var DC_PROMPT_PLACEHOLDERS = ['batch_label', 'day_line', 'tasks', 'target_marks', 'day_length', 'roadmap_link', 'course_link'];
  var DC_DEFAULT_PROMPT = [
    'Write a short social media caption (Instagram / LinkedIn / WhatsApp channel) for TAAI, a GATE DA (Data Science and AI) exam-prep brand in India. It goes with an image of one day from TAAI\'s free "{{batch_label}}" roadmap. The image already shows the day\'s tasks, the day counter and the offer, so don\'t list the tasks again.',
    '',
    'This post: {{day_line}}.',
    'The day\'s tasks (for context only):',
    '{{tasks}}',
    '',
    'Facts you may use (use nothing else):',
    '- The roadmap is free, on TAAI\'s progress tracker. It\'s a day-by-day roadmap aimed at {{target_marks}} marks in GATE DA 2027.',
    '- By Day {{day_length}} you\'ll have done the lectures, revision, quizzes and tests, so there\'s less to worry about before the real exam.',
    '- GATE DA 2026: 49.67 marks got AIR 768 and an M.Tech in AI for Sustainability at IIT Kanpur (General category).',
    '- "100 pe 100% off" on the GATE 2028 Full Course: get an AIR under 100 in GATE DA 2027 and TAAI refunds the full GATE 2028 course fee, and you keep full access to the course. This is for students of that course; never say or imply the free roadmap earns it.',
    '',
    'Voice: sounds like a real person (a mentor or fellow aspirant) typing quickly, not a brand. Plain, direct, a little cheeky is fine. Short sentences. No corporate words (journey, unlock, elevate, game-changer, dive in), no "Here\'s what...", no exclamation spam.',
    '',
    'Structure:',
    '1. Start the caption with the 🔴 emoji followed by the campaign name "100 pe 100% off", then an intriguing first line that makes someone stop scrolling.',
    '2. One or two short lines about the roadmap and the offer.',
    '3. These two links, each on its own line, exactly:',
    '   Roadmap (free): {{roadmap_link}}',
    '   Course: {{course_link}}',
    '4. At most 3 hashtags on the last line.',
    '',
    'Rules:',
    '- Under 50 words before the links.',
    '- Always call it a "roadmap", never a "plan".',
    '- Never invent prices, deadlines, ranks, student numbers, results, quotes, or claims about how long or hard a day is.',
    '- Never call a future day "today".',
    '- No em dashes or en dashes. Apart from the opening 🔴, at most 1 emoji.',
    '- Output only the caption.',
  ].join('\n');

  // One-off festival touches (2026-10-19, "do tomorrow's post with Dussehra
  // context, just tomorrow"): keyed by the POST date, so they show only on
  // that day's Day card / Offer poster and their caption prompts. Add a date
  // here for another festival; past dates simply never match again.
  var FESTIVALS = {
    '2026-10-20': {
      tag: 'HAPPY DUSSEHRA',
      prompt: 'This post goes out on Dussehra (Vijayadashami), the festival of good winning over evil. Keep the required opening, then make the first line a short, warm Dussehra wish tied in lightly to studying (for example: burn your backlog along with Ravan, or a fresh start on an auspicious day). Keep it respectful: no jokes about religion. All facts and rules above still apply.',
    },
  };
  function festivalFor(iso) { return FESTIVALS[iso] || null; }
  function withFestivalPrompt(text, iso) {
    var f = festivalFor(iso);
    return f ? text + '\n\nFestival context for this post:\n- ' + f.prompt : text;
  }
  // Orange bordered tag beside the logo (logo ends at about x = 177).
  function drawFestivalTag(ctx, iso, P, MONO) {
    var f = festivalFor(iso); if (!f) return;
    ctx.font = '600 22px ' + MONO;
    var x = P + 125, y = P + 2, w = ctx.measureText(f.tag).width + 36, h = 50;
    ctx.fillStyle = '#111111'; ctx.fillRect(x + 5, y + 5, w, h);
    ctx.fillStyle = '#FDBA74'; ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = '#111111'; ctx.lineWidth = 3; ctx.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3);
    ctx.fillStyle = '#111111'; ctx.textBaseline = 'middle'; ctx.fillText(f.tag, x + 18, y + 26); ctx.textBaseline = 'alphabetic';
  }

  function dcPromptValues(batch, iso, tasks) {
    var dayNum = dcDayNumber(batch, iso), len = dcBatch(batch).length, today = dcTodayIST();
    var when = iso === today ? 'today' : iso === dcAddDays(today, 1) ? 'tomorrow' : new Date(iso + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
    return {
      batch_label: dcBatch(batch).label,
      day_line: (dayNum > 0 ? 'Day ' + dayNum + ' of ' + len : 'before Day 1') + ', which is ' + when,
      tasks: (tasks || []).map(function (t) { return '- ' + t.subject + ': ' + dcCleanTask(t.task_text); }).join('\n') || '- (nothing scheduled)',
      target_marks: String(dcBatch(batch).targetMarks || ''),
      day_length: String(len),
      // No ?batch=: visitors without an account already land on 120 Days -
      // 70 Marks by default (2026-10-09, direct request).
      roadmap_link: 'https://taai.live/gate-da-progress-tracker',
      course_link: 'https://taai.live/gate-da-courses',
    };
  }
  function dcCaptionPrompt(batch, iso, tasks) {
    var tpl = state.dayCard.template || DC_DEFAULT_PROMPT;
    var vals = dcPromptValues(batch, iso, tasks);
    return withFestivalPrompt(tpl.replace(/\{\{\s*(\w+)\s*\}\}/g, function (m, k) { return Object.prototype.hasOwnProperty.call(vals, k) ? vals[k] : m; }), iso);
  }
  function loadDayCardTemplate() {
    var dc = state.dayCard;
    if (dc.templateLoaded) return;
    dc.templateLoaded = true;
    api('/site-settings').then(function (d) { dc.template = (d.row && d.row.daycard_prompt_template) || null; })
      .catch(function () { dc.template = null; })
      .then(function () { if (state.tab === 'day-card') render(); });
  }

  function renderDayCard() {
    var dc = state.dayCard, iso = dcSelectedDate();
    if (!dc.themeRestored) { dc.themeRestored = true; try { var saved = localStorage.getItem('taai_daycard_theme'); if (saved === 'auto' || DC_THEMES.some(function (t) { return t.id === saved; })) dc.theme = saved; } catch (e) {} }
    var tasks = dcTasksFor(dc.batch, iso);
    var opt = function (v, label, cur) { return '<option value="' + v + '"' + (v === cur ? ' selected' : '') + '>' + label + '</option>'; };
    var status = dc.error ? '<div class="msg msg-error">' + escapeHtml(dc.error) + '</div>'
      : dc.loading || tasks === null ? '<div class="sub">Loading the schedule…</div>'
      : !tasks.length ? '<div class="msg msg-error">Nothing is scheduled for ' + escapeHtml(dcBatch(dc.batch).label) + ' on ' + escapeHtml(iso) + '.</div>'
      : '';
    return '<div class="card daycard">' +
      '<div class="daycard-controls">' +
        '<label class="field">Batch<select id="dc-batch">' + teamBatchList().map(function (b) { return opt(b.id, (b.title || b.label) + (b.live ? '' : ' (hidden)'), dc.batch); }).join('') + '</select></label>' +
        '<label class="field">Day<select id="dc-which">' + opt('today', 'Today', dc.which) + opt('tomorrow', 'Tomorrow', dc.which) + opt('custom', 'Pick a date', dc.which) + '</select></label>' +
        (dc.which === 'custom' ? '<label class="field">Date<input type="date" id="dc-date" value="' + escapeHtml(dc.date || dcTodayIST()) + '"></label>' : '') +
        '<div class="field daycard-theme-field">Colour<div class="daycard-themes" role="radiogroup" aria-label="Colour scheme">' +
          '<button type="button" class="daycard-theme daycard-theme--auto' + (dc.theme === 'auto' ? ' selected' : '') + '" data-theme="auto" role="radio" aria-checked="' + (dc.theme === 'auto') + '" title="Changes every day (Day 1 Violet, Day 2 Ocean, ...)">Auto</button>' +
          DC_THEMES.map(function (t) { return '<button type="button" class="daycard-theme' + (dc.theme === t.id ? ' selected' : '') + '" data-theme="' + t.id + '" role="radio" aria-checked="' + (dc.theme === t.id) + '" title="' + t.name + '" aria-label="' + t.name + '" style="background:' + t.accent + '"></button>'; }).join('') +
        '</div></div>' +
        '<button class="btn btn-primary" id="dc-download"' + (tasks && tasks.length ? '' : ' disabled') + '>Download PNG</button>' +
      '</div>' +
      status +
      '<div class="daycard-preview"><canvas id="daycard-canvas" width="1080" height="1080"></canvas></div>' +
      '<div class="sub">1080 × 1080, ' + escapeHtml(dcThemeFor(dc.theme, dcDayNumber(dc.batch, iso)).name) + (dc.theme === 'auto' ? ' (Auto: changes every day)' : '') + '. Task text comes straight from the live schedule.</div>' +
      '<div class="daycard-caption">' +
        '<div class="daycard-caption-head"><strong>Caption prompt</strong>' +
          '<button class="btn btn-primary" id="dc-prompt-copy"' + (tasks && tasks.length ? '' : ' disabled') + '>Copy prompt</button>' +
        '</div>' +
        '<div class="sub">Filled in for the day above. You can edit it here before copying; paste it into any AI chat to get the caption.</div>' +
        '<textarea id="dc-prompt-text" rows="16">' + escapeHtml(tasks && tasks.length ? dcCaptionPrompt(dc.batch, iso, tasks) : '') + '</textarea>' +
        '<div class="daycard-caption-head"><span class="sub">' + (dc.template ? 'Using your saved template.' : 'Using the built-in template.') + '</span>' +
          '<button class="btn" id="dc-tpl-toggle">' + (dc.editingTemplate ? 'Close editor' : 'Edit template') + '</button>' +
        '</div>' +
        (dc.editingTemplate
          ? '<div class="sub">Placeholders filled in for each day: ' + DC_PROMPT_PLACEHOLDERS.map(function (k) { return '<code>{{' + k + '}}</code>'; }).join(' ') + '. Saved for everyone on /team, no deploy needed.</div>' +
            '<textarea id="dc-tpl-text" rows="22">' + escapeHtml(dc.templateDraft != null ? dc.templateDraft : (dc.template || DC_DEFAULT_PROMPT)) + '</textarea>' +
            '<div class="daycard-caption-head">' +
              (dc.templateMsg ? '<span class="sub">' + escapeHtml(dc.templateMsg) + '</span>' : '<span></span>') +
              '<button class="btn" id="dc-tpl-reset"' + (dc.templateSaving ? ' disabled' : '') + '>Reset to default</button>' +
              '<button class="btn btn-primary" id="dc-tpl-save"' + (dc.templateSaving ? ' disabled' : '') + '>' + (dc.templateSaving ? 'Saving…' : 'Save template') + '</button>' +
            '</div>'
          : '') +
      '</div>' +
    '</div>';
  }

  function bindDayCard() {
    var dc = state.dayCard;
    var b = document.getElementById('dc-batch');
    if (b) b.addEventListener('change', function () { dc.batch = b.value; render(); loadDayCardMonth(); });
    var w = document.getElementById('dc-which');
    if (w) w.addEventListener('change', function () { dc.which = w.value; if (dc.which === 'custom' && !dc.date) dc.date = dcTodayIST(); render(); loadDayCardMonth(); });
    var d = document.getElementById('dc-date');
    if (d) d.addEventListener('change', function () { if (d.value) { dc.date = d.value; render(); loadDayCardMonth(); } });
    Array.prototype.forEach.call(document.querySelectorAll('.daycard-theme'), function (btn) {
      btn.addEventListener('click', function () { dc.theme = btn.getAttribute('data-theme'); try { localStorage.setItem('taai_daycard_theme', dc.theme); } catch (e) {} render(); });
    });
    var dl = document.getElementById('dc-download');
    if (dl) dl.addEventListener('click', function () {
      var c = document.getElementById('daycard-canvas'); if (!c) return;
      var iso = dcSelectedDate();
      c.toBlob(function (blob) {
        var a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'taai-' + (dc.batch === 'D' ? '120-days' : 'batch-' + dc.batch.toLowerCase()) + '-' + iso + '.png';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
      }, 'image/png');
    });
    var tt = document.getElementById('dc-tpl-toggle');
    if (tt) tt.addEventListener('click', function () { dc.editingTemplate = !dc.editingTemplate; dc.templateMsg = null; dc.templateDraft = null; render(); });
    var saveTpl = function (value) {
      var ta2 = document.getElementById('dc-tpl-text'); if (ta2) dc.templateDraft = ta2.value;
      dc.templateSaving = true; dc.templateMsg = null; render();
      api('/site-settings', { method: 'PUT', body: JSON.stringify({ daycard_prompt_template: value }) })
        .then(function (d) { dc.template = (d.row && d.row.daycard_prompt_template) || null; dc.templateDraft = null; dc.templateMsg = value ? 'Saved.' : 'Back to the built-in template.'; })
        .catch(function (e) { dc.templateMsg = 'Could not save: ' + e.message; })
        .then(function () { dc.templateSaving = false; render(); });
    };
    var ts = document.getElementById('dc-tpl-save');
    if (ts) ts.addEventListener('click', function () {
      var v = (document.getElementById('dc-tpl-text') || {}).value || '';
      saveTpl(v.trim() === DC_DEFAULT_PROMPT.trim() ? '' : v);
    });
    var tr = document.getElementById('dc-tpl-reset');
    if (tr) tr.addEventListener('click', function () { if (confirm('Reset the caption prompt to the built-in template?')) saveTpl(''); });
    var cp = document.getElementById('dc-prompt-copy');
    if (cp) cp.addEventListener('click', function () {
      var ta = document.getElementById('dc-prompt-text'); if (!ta) return;
      var done = function () { cp.textContent = 'Copied'; setTimeout(function () { cp.textContent = 'Copy prompt'; }, 1500); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(ta.value).then(done, function () { ta.select(); document.execCommand('copy'); done(); });
      else { ta.select(); document.execCommand('copy'); done(); }
    });
    drawDayCard();
  }

  // Colour schemes for the Day card (2026-10-09: "5 different colour schemes
  // for day after day"). 'auto' rotates them by day number so consecutive
  // posts look different; any one can also be picked. The gold offer panel
  // and the 70-marks medal stay gold in every scheme (that's the offer's
  // own colour).
  var DC_THEMES = [
    { id: 'violet', name: 'Violet', bg: '#0d0a1c', glow: '139,92,246', accent: '#A78BFA', deep: '#8B5CF6', soft: '#C4B5FD', light: '#E9D5FF', pillText: '#E9E2FF' },
    { id: 'ocean', name: 'Ocean', bg: '#061320', glow: '14,165,233', accent: '#38BDF8', deep: '#0EA5E9', soft: '#7DD3FC', light: '#E0F2FE', pillText: '#E0F2FE' },
    { id: 'emerald', name: 'Emerald', bg: '#04140f', glow: '16,185,129', accent: '#34D399', deep: '#10B981', soft: '#6EE7B7', light: '#D1FAE5', pillText: '#D1FAE5' },
    { id: 'rose', name: 'Rose', bg: '#1a0812', glow: '244,63,94', accent: '#FB7185', deep: '#F43F5E', soft: '#FDA4AF', light: '#FFE4E6', pillText: '#FFE4E6' },
    { id: 'midnight', name: 'Midnight', bg: '#070b1f', glow: '99,102,241', accent: '#818CF8', deep: '#6366F1', soft: '#A5B4FC', light: '#E0E7FF', pillText: '#E0E7FF' },
  ];
  function dcThemeFor(choice, dayNum) {
    if (choice && choice !== 'auto') { for (var i = 0; i < DC_THEMES.length; i++) if (DC_THEMES[i].id === choice) return DC_THEMES[i]; }
    var n = Math.max(1, dayNum || 1);
    return DC_THEMES[(n - 1) % DC_THEMES.length];
  }
  function dcHexA(hex, a) {
    var h = hex.replace('#', ''); return 'rgba(' + parseInt(h.slice(0, 2), 16) + ',' + parseInt(h.slice(2, 4), 16) + ',' + parseInt(h.slice(4, 6), 16) + ',' + a + ')';
  }

  var dcLogo = null;
  function dcWrap(ctx, text, maxW) {
    var words = String(text).split(/\s+/), lines = [], line = '';
    words.forEach(function (wd) {
      var t = line ? line + ' ' + wd : wd;
      if (ctx.measureText(t).width > maxW && line) { lines.push(line); line = wd; } else line = t;
    });
    if (line) lines.push(line);
    return lines;
  }
  function dcRoundRect(ctx, x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  function dcCleanTask(t) { return String(t || '').replace(/\s*\(Done\)\s*$/i, ''); }

  // The card is a full pitch (2026-10-09: "all the relevant info about the
  // 100 pe 100% off offer as well, and the day counter and the marks etc,
  // make it a convincing pitch"): day badge, plan + date, three stat chips
  // (target marks, days to GATE, free), the day's tasks (font steps down
  // to fit), then the gold challenge panel and the footer link.
  function drawDayCard() {
    var c = document.getElementById('daycard-canvas'); if (!c) return;
    var dc = state.dayCard, iso = dcSelectedDate(), tasks = dcTasksFor(dc.batch, iso);
    if (!dcLogo) { dcLogo = new Image(); dcLogo.onload = function () { drawDayCard(); }; dcLogo.src = '/logo.webp'; }
    var FONT = '"Poppins", "Geist", system-ui, sans-serif';
    // Layout follows the ads-create brief (concept A, "Countdown"): a giant
    // day number is the hook, two stat boxes, the tasks, then the gold
    // offer panel. Always "roadmap", never "plan".
    // Neo-brutalist poster (2026-10-15, "can the schedule poster be in neo brutalism form"): cream page,
    // 4px black borders, hard offset shadows, flat colour blocks, same content and layout as before.
    // The colour picker / Auto rotation now picks the flat pastel of the day-number block and journey bar.
    var MONO = '"Geist Mono", ui-monospace, monospace';
    var go = function () {
      var ctx = c.getContext('2d'), S = 1080, P = 72, INK = '#111111', PAPER = '#FFF4D6', YEL = '#FDE047';
      ctx.textBaseline = 'alphabetic'; ctx.lineJoin = 'miter'; ctx.lineCap = 'butt';
      var TH = dcThemeFor(dc.theme, dcDayNumber(dc.batch, iso)), FILL = TH.soft;
      // Flat bordered box with a hard offset shadow.
      var box = function (x, y, w, h, fill, sh, shCol, bw) {
        sh = sh == null ? 8 : sh; bw = bw || 4;
        if (sh) { ctx.fillStyle = shCol || INK; ctx.fillRect(x + sh, y + sh, w, h); }
        ctx.fillStyle = fill; ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = INK; ctx.lineWidth = bw; ctx.strokeRect(x + bw / 2, y + bw / 2, w - bw, h - bw);
      };
      ctx.fillStyle = PAPER; ctx.fillRect(0, 0, S, S);
      ctx.fillStyle = 'rgba(17,17,17,0.09)';
      for (var gx = 18; gx < S; gx += 36) for (var gy = 18; gy < S; gy += 36) { ctx.beginPath(); ctx.arc(gx, gy, 1.6, 0, Math.PI * 2); ctx.fill(); }

      var dayNum = dcDayNumber(dc.batch, iso), len = dcBatch(dc.batch).length;
      var today = dcTodayIST();
      var which = iso === today ? "Today's roadmap" : iso === dcAddDays(today, 1) ? "Tomorrow's roadmap" : 'Roadmap';
      var dateShort = new Date(iso + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).replace(/^(\w+) /, '$1, ');

      // Header: logo + yellow batch tag.
      if (dcLogo && dcLogo.complete && dcLogo.naturalWidth) ctx.drawImage(dcLogo, 104, 68, 150, 80, P, P - 2, 56 * 150 / 80, 56);
      ctx.font = '700 25px ' + FONT;
      var pill = dcBatch(dc.batch).label, pw = ctx.measureText(pill).width + 40;
      box(S - P - pw - 6, P, pw, 54, YEL, 6);
      ctx.fillStyle = INK; ctx.textBaseline = 'middle'; ctx.fillText(pill, S - P - pw - 6 + 20, P + 28); ctx.textBaseline = 'alphabetic';
      drawFestivalTag(ctx, iso, P, MONO);

      // Hero: day number in a flat colour block (left), "done before the exam" box (right).
      var heroTop = 172, hbW = 500, hbH = 250;
      box(P, heroTop, hbW, hbH, FILL, 10);
      ctx.fillStyle = INK; ctx.font = '500 26px ' + MONO;
      ctx.fillText(dayNum > 0 ? 'DAY' : 'STARTING', P + 30, heroTop + 50);
      var numText = dayNum > 0 ? String(dayNum) : 'soon';
      ctx.font = '800 150px ' + FONT; ctx.fillText(numText, P + 24, heroTop + 190);
      var nw = ctx.measureText(numText).width;
      if (dayNum > 0) { ctx.font = '600 40px ' + FONT; ctx.fillStyle = 'rgba(17,17,17,0.6)'; ctx.fillText('/ ' + len, P + 24 + nw + 10, heroTop + 190); }
      // date strip as a black tag across the bottom of the block
      ctx.fillStyle = INK; ctx.fillRect(P, heroTop + hbH - 46, hbW, 46);
      ctx.fillStyle = PAPER; ctx.font = '600 23px ' + FONT; ctx.textBaseline = 'middle';
      ctx.fillText(which + ' · ' + dateShort, P + 26, heroTop + hbH - 22); ctx.textBaseline = 'alphabetic';

      var bx = P + hbW + 40, by0 = heroTop, bw3 = S - P - bx - 10, bh3 = hbH;
      box(bx, by0, bw3, bh3, '#FFFFFF', 10);
      ctx.fillStyle = INK; ctx.font = '500 21px ' + MONO;
      ctx.fillText('DONE BEFORE THE EXAM', bx + 26, by0 + 46);
      ['Lectures', 'Revision', 'Quizzes', 'Tests'].forEach(function (lbl, i3) {
        var cx2 = bx + 26, ly2 = by0 + 92 + i3 * 40;
        ctx.fillStyle = '#BEF264'; ctx.fillRect(cx2, ly2 - 24, 28, 28);
        ctx.strokeStyle = INK; ctx.lineWidth = 3; ctx.strokeRect(cx2 + 1.5, ly2 - 22.5, 25, 25);
        ctx.lineWidth = 3.5; ctx.lineCap = 'square'; ctx.beginPath(); ctx.moveTo(cx2 + 7, ly2 - 10); ctx.lineTo(cx2 + 12, ly2 - 5); ctx.lineTo(cx2 + 21, ly2 - 17); ctx.stroke(); ctx.lineCap = 'butt';
        ctx.fillStyle = INK; ctx.font = '600 26px ' + FONT; ctx.fillText(lbl, cx2 + 42, ly2);
      });

      // Offer panel + footer from the bottom up.
      var footY = S - P + 4;
      var panelH = 214, panelY = footY - 44 - panelH;

      // Journey track: bordered bar filled to this day, square "you are here" marker, square marks badge.
      var trackY = heroTop + hbH + 66, badgeS = 92, badgeX = S - P - badgeS - 8, barX0 = P, barX1 = badgeX - 26, barH = 26;
      var frac = Math.max(0.02, Math.min(1, dayNum / len));
      box(barX0, trackY - barH / 2, barX1 - barX0, barH, '#FFFFFF', 5, null, 3);
      var fx = barX0 + (barX1 - barX0) * frac;
      ctx.fillStyle = FILL; ctx.fillRect(barX0 + 3, trackY - barH / 2 + 3, Math.max(4, fx - barX0 - 3), barH - 6);
      for (var m = 30; m < len; m += 30) { var mx = barX0 + (barX1 - barX0) * (m / len); ctx.fillStyle = INK; ctx.fillRect(mx - 1.5, trackY - barH / 2, 3, barH); }
      ctx.fillStyle = YEL; ctx.fillRect(fx - 15, trackY - 15, 30, 30); ctx.strokeStyle = INK; ctx.lineWidth = 4; ctx.strokeRect(fx - 13, trackY - 13, 26, 26);
      ctx.font = '500 20px ' + MONO; ctx.fillStyle = INK;
      var hereLbl = dayNum > 0 ? 'YOU ARE HERE · DAY ' + dayNum : 'DAY 1 IS COMING';
      var hlw = ctx.measureText(hereLbl).width;
      ctx.fillText(hereLbl, Math.min(Math.max(barX0, fx - hlw / 2), barX1 - hlw), trackY + 48);
      var goalLbl = 'DAY ' + len; ctx.fillText(goalLbl, barX1 - ctx.measureText(goalLbl).width, trackY - 26);
      box(badgeX, trackY - badgeS / 2, badgeS, badgeS, YEL, 6);
      ctx.fillStyle = INK; ctx.textAlign = 'center';
      ctx.font = '800 38px ' + FONT; ctx.fillText(String(dcBatch(dc.batch).targetMarks || ''), badgeX + badgeS / 2, trackY + 8);
      ctx.font = '500 14px ' + MONO; ctx.fillText('MARKS', badgeX + badgeS / 2, trackY + 30);
      ctx.textAlign = 'left';

      // Tasks between the track and the panel: subject first and big with a bordered colour square,
      // lecture detail smaller beside it (or below it when both don't fit).
      var top = trackY + 76, bottom = panelY - 26;
      var list = tasks || [];
      var rowX = P + 46, rowW = S - P - rowX;
      var sizes = [[42, 28], [40, 27], [38, 26], [36, 25], [34, 24], [32, 23], [30, 22]], pick = sizes[sizes.length - 1];
      var layoutRow = function (t, sz) {
        ctx.font = '700 ' + sz[0] + 'px ' + FONT; var sw = ctx.measureText(t.subject).width;
        ctx.font = '500 ' + sz[1] + 'px ' + FONT; var detail = dcCleanTask(t.task_text), dw = ctx.measureText(detail).width;
        var inline = sw + 22 + dw <= rowW;
        return { sw: sw, detail: detail, inline: inline, h: inline ? sz[0] + 22 : sz[0] + 10 + sz[1] + 22 };
      };
      for (var k = 0; k < sizes.length; k++) {
        var hs = 0;
        list.forEach(function (t) { hs += layoutRow(t, sizes[k]).h; });
        if (top + hs <= bottom) { pick = sizes[k]; break; }
      }
      var ty = top;
      list.forEach(function (t) {
        var col = DC_SUBJECT_COLORS[t.subject] || '#A78BFA';
        var L = layoutRow(t, pick), base = ty + pick[0];
        var sq = 24, sqY = base - pick[0] * 0.34 - sq / 2;
        ctx.fillStyle = col; ctx.fillRect(P, sqY, sq, sq); ctx.strokeStyle = INK; ctx.lineWidth = 3; ctx.strokeRect(P + 1.5, sqY + 1.5, sq - 3, sq - 3);
        ctx.fillStyle = INK; ctx.font = '700 ' + pick[0] + 'px ' + FONT; ctx.fillText(t.subject, rowX, base);
        ctx.font = '500 ' + pick[1] + 'px ' + FONT; ctx.fillStyle = '#3A3A3A';
        var detail = L.detail; while (ctx.measureText(detail).width > rowW && detail.length > 4) detail = detail.slice(0, -2) + '…';
        if (L.inline) ctx.fillText(detail, rowX + L.sw + 22, base);
        else ctx.fillText(detail, rowX, base + 10 + pick[1]);
        ty += L.h;
      });
      if (!list.length) {
        ctx.fillStyle = '#3A3A3A'; ctx.font = '500 30px ' + FONT;
        ctx.fillText(tasks === null ? 'Loading…' : 'Nothing scheduled for this day.', P, top + 36);
      }

      // Offer panel: black block with a yellow hard shadow.
      box(P, panelY, S - 2 * P - 10, panelH, INK, 10, YEL);
      var px = P + 34;
      ctx.font = '700 22px ' + FONT;
      var tag = '100 pe 100% off', tw = ctx.measureText(tag).width + 28;
      ctx.fillStyle = YEL; ctx.fillRect(px, panelY + 26, tw, 38);
      ctx.fillStyle = INK; ctx.textBaseline = 'middle'; ctx.fillText(tag, px + 14, panelY + 45); ctx.textBaseline = 'alphabetic';
      ctx.font = '600 22px ' + FONT; ctx.fillStyle = 'rgba(255,244,214,0.85)';
      ctx.fillText('on the GATE 2028 Full Course', px + tw + 16, panelY + 53);
      ctx.font = '700 40px ' + FONT; ctx.fillStyle = '#FFFFFF';
      ctx.fillText('AIR under 100 in GATE DA 2027', px, panelY + 110);
      ctx.fillStyle = YEL; ctx.fillText('= 100% of your fee back.', px, panelY + 156);
      ctx.font = '500 21px ' + FONT; ctx.fillStyle = 'rgba(255,255,255,0.7)';
      ctx.fillText('You keep full access. Last year, 65 marks got AIR 90.', px, panelY + 193);

      // Footer: line + yellow-highlighted URL.
      ctx.font = '600 26px ' + FONT; ctx.fillStyle = INK;
      ctx.fillText('Follow the free roadmap, a task every day', P, footY);
      ctx.font = '700 26px ' + FONT;
      var url = 'taai.live', uw = ctx.measureText(url).width;
      ctx.fillStyle = YEL; ctx.fillRect(S - P - uw - 16, footY - 30, uw + 16, 40);
      ctx.fillStyle = INK; ctx.fillText(url, S - P - uw - 8, footY);
    };
    if (document.fonts && document.fonts.load) {
      Promise.all(['800 150px Poppins', '700 38px Poppins', '600 30px Poppins', '500 26px Poppins', '500 21px "Geist Mono"'].map(function (f) { return document.fonts.load(f); })).then(go, go);
    } else go();
  }

  // ── Offer poster (2026-10-18) ─────────────────────────────────────────
  // "Super early bird is expiring" poster: a countdown to the GATE 2028
  // Full Course offer deadline that asks people to fill the "100 pe 100%
  // off" challenge form (taai.live/challenge), plus a copyable caption
  // prompt. Price and deadline come live from /api/site-pricing-public
  // (full-course-2028); the challenge cutoff from /api/challenge-register.
  // OP_NEXT_PRICE mirrors netlify/functions/pricing-2028-cutover.js (the
  // automatic switch after Oct 20): update both together.
  var OP_COURSE_ID = 'full-course-2028';
  var OP_NEXT_PRICE = 11999;
  var OP_CHALLENGE_LINK = 'https://taai.live/challenge';
  var OP_COURSE_LINK = 'https://taai.live/gate-da-courses';

  function loadOfferPoster() {
    var op = state.offerPoster;
    loadOfferPosterTemplate();
    if (op.pricing || op.loading) { drawOfferPoster(); return; }
    op.loading = true; op.error = null; render();
    Promise.all([
      fetch('/api/site-pricing-public').then(function (r) { if (!r.ok) throw new Error('pricing ' + r.status); return r.json(); }),
      fetch('/api/challenge-register').then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }),
    ]).then(function (res) {
      var rows = (res[0] && res[0].rows) || {};
      op.pricing = rows[OP_COURSE_ID] || {};
      op.cutoff = (res[1] && res[1].cutoff) || '2027-01-04';
    }).catch(function (e) { op.error = 'Could not load the course price: ' + e.message; })
      .then(function () { op.loading = false; if (state.tab === 'offer-poster') render(); });
  }

  function opPostDate() { var t = dcTodayIST(); return state.offerPoster.which === 'tomorrow' ? dcAddDays(t, 1) : t; }
  // Days left counting the post date itself: deadline day = 1 ("Last day").
  function opDaysLeft() {
    var pr = state.offerPoster.pricing;
    if (!pr || !pr.discount_deadline) return null;
    return dcDiffDays(String(pr.discount_deadline).slice(0, 10), opPostDate()) + 1;
  }
  function opRupees(n) { return '₹' + Number(n).toLocaleString('en-IN'); }
  function opDate(iso, withYear) {
    return new Date(iso + 'T00:00:00+05:30').toLocaleDateString('en-US', withYear ? { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'Asia/Kolkata' } : { month: 'short', day: 'numeric', timeZone: 'Asia/Kolkata' });
  }
  // Two posters (2026-10-19, "after the offer ends we still have to circulate
  // the registration link poster; it can't show the previous lower price"):
  // 'offer' = super early bird countdown; 'challenge' = registration countdown
  // to the challenge cutoff, current price only, no old/next price. 'auto'
  // shows the offer poster while the offer runs, the challenge one after.
  function opOfferActive() { var l = opDaysLeft(); return !!state.offerPoster.pricing && l != null && l >= 1; }
  function opMode() { var m = state.offerPoster.mode; return m === 'auto' ? (opOfferActive() ? 'offer' : 'challenge') : m; }
  function opCutoffLeft() { var c = state.offerPoster.cutoff; return c ? dcDiffDays(c, opPostDate()) + 1 : null; }
  function opReady() {
    var op = state.offerPoster;
    if (!op.pricing) return false;
    if (opMode() === 'offer') return opOfferActive();
    var cl = opCutoffLeft(); return cl != null && cl >= 1;
  }

  // Editable caption template (2026-10-19, "make all the prompts editable"):
  // stored in site_settings.offer_prompt_template (NULL = this built-in
  // default), {{placeholders}} filled for the chosen post day.
  var OP_PROMPT_PLACEHOLDERS = ['post_date', 'when_line', 'price', 'offer_end', 'next_price_date', 'next_price', 'challenge_cutoff', 'challenge_link', 'course_link', 'roadmap_link'];
  var OP_DEFAULT_PROMPT = [
    'Write a short social media caption (Instagram / LinkedIn / WhatsApp channel) for TAAI, a GATE DA (Data Science and AI) exam-prep brand in India. It goes with a poster that already shows the countdown, the prices and the challenge, so keep the caption short and don\'t repeat everything.',
    '',
    'Goal: get people to enrol in the GATE 2028 Full Course before the super early bird offer ends, and then fill the "100 pe 100% off" challenge form.',
    '',
    'This post goes out on {{post_date}}: {{when_line}}.',
    '',
    'Facts you may use (use nothing else):',
    '- Super early bird price of the GATE 2028 Full Course: {{price}} until {{offer_end}}. From {{next_price_date}} it goes up to {{next_price}}.',
    '- "100 pe 100% off": get an AIR under 100 in GATE DA 2027 and TAAI refunds your full GATE 2028 course fee, and you keep full access to the course.',
    '- To be eligible you must enrol in the GATE 2028 Full Course and fill the challenge form by {{challenge_cutoff}}. Only a GATE DA 2027 result counts.',
    '- GATE DA 2026: 65 marks got AIR 90.',
    '- Why TAAI can offer this: we are a small, independent team with no investors to answer to, so we get to celebrate merit by refunding the students who earn it. (A light, friendly tone is fine here.)',
    '- The course also prepares you for GATE DA 2028 and includes 5 portfolio projects (machine learning, computer vision, LLMs).',
    '- TAAI\'s day-by-day roadmap to GATE DA 2027 is free for everyone on the progress tracker (the last link). Mention it only briefly.',
    '',
    'Voice: sounds like a real person (a mentor) typing quickly, not a brand. Plain, direct, urgent but honest. Short sentences. No corporate words (journey, unlock, elevate, game-changer, dive in), no "Here\'s what...", no exclamation spam.',
    '',
    'Structure:',
    '1. Start with the 🔴 emoji followed by "100 pe 100% off", then a first line about the deadline that makes someone stop scrolling.',
    '2. One or two short lines: the price going up, and the challenge.',
    '3. A clear call to action to fill the challenge form after enrolling.',
    '4. These three links, each on its own line, exactly:',
    '   Challenge form: {{challenge_link}}',
    '   Course: {{course_link}}',
    '   Free roadmap: {{roadmap_link}}',
    '5. At most 3 hashtags on the last line.',
    '',
    'Rules:',
    '- Under 60 words before the links.',
    '- Create urgency only from the real deadline and price rise. Never invent seat limits, numbers of students, other deadlines, results, ranks or quotes.',
    '- Never say the refund is guaranteed or that filling the form alone earns it.',
    '- No em dashes or en dashes. Apart from the opening 🔴, at most 1 emoji.',
    '- Output only the caption.',
  ].join('\n');

  var OP_CHALLENGE_PROMPT = [
    'Write a short social media caption (Instagram / LinkedIn / WhatsApp channel) for TAAI, a GATE DA (Data Science and AI) exam-prep brand in India. It goes with a poster that already shows the challenge, the registration deadline and the steps, so keep the caption short and don\'t repeat everything.',
    '',
    'Goal: get people to enrol in the GATE 2028 Full Course and fill the "100 pe 100% off" challenge form before registration closes.',
    '',
    'This post goes out on {{post_date}}: {{when_line}}.',
    '',
    'Facts you may use (use nothing else):',
    '- "100 pe 100% off": get an AIR under 100 in GATE DA 2027 and TAAI refunds your full GATE 2028 course fee, and you keep full access to the course.',
    '- To be eligible you must enrol in the GATE 2028 Full Course and fill the challenge form by {{challenge_cutoff}}. Only a GATE DA 2027 result counts.',
    '- The GATE 2028 Full Course covers both GATE DA 2027 and 2028, and content for 65+ marks of GATE DA 2027 unlocks the day you join. Its price is {{price}}.',
    '- GATE DA 2026: 65 marks got AIR 90.',
    '- Why TAAI can offer this: we are a small, independent team with no investors to answer to, so we get to celebrate merit by refunding the students who earn it. (A light, friendly tone is fine here.)',
    '- The course includes 5 portfolio projects (machine learning, computer vision, LLMs).',
    '- TAAI\'s day-by-day roadmap to GATE DA 2027 is free for everyone on the progress tracker (the last link). Mention it only briefly.',
    '',
    'Voice: sounds like a real person (a mentor) typing quickly, not a brand. Plain, direct, a little bold. Short sentences. No corporate words (journey, unlock, elevate, game-changer, dive in), no "Here\'s what...", no exclamation spam.',
    '',
    'Structure:',
    '1. Start with the 🔴 emoji followed by "100 pe 100% off", then a first line about the challenge that makes someone stop scrolling.',
    '2. One or two short lines: what the challenge is and the registration deadline.',
    '3. A clear call to action to enrol in the course and fill the challenge form.',
    '4. These three links, each on its own line, exactly:',
    '   Challenge form: {{challenge_link}}',
    '   Course: {{course_link}}',
    '   Free roadmap: {{roadmap_link}}',
    '5. At most 3 hashtags on the last line.',
    '',
    'Rules:',
    '- Under 60 words before the links.',
    '- Do not mention any offer, discount, early bird price or price rise.',
    '- Never invent seat limits, numbers of students, other deadlines, results, ranks or quotes.',
    '- Never say the refund is guaranteed or that filling the form alone earns it.',
    '- No em dashes or en dashes. Apart from the opening 🔴, at most 1 emoji.',
    '- Output only the caption.',
  ].join('\n');

  function opPromptValues() {
    var op = state.offerPoster, pr = op.pricing, left = opDaysLeft();
    var deadline = pr.discount_deadline ? String(pr.discount_deadline).slice(0, 10) : opPostDate();
    var cl = opCutoffLeft();
    var challengeWhen = cl <= 1 ? 'challenge registration closes TONIGHT (' + opDate(op.cutoff, true) + ')'
      : cl === 2 ? 'challenge registration closes TOMORROW (' + opDate(op.cutoff, true) + ')'
      : cl + ' days are left to register for the challenge, counting today (it closes ' + opDate(op.cutoff, true) + ')';
    return {
      post_date: new Date(opPostDate() + 'T00:00:00+05:30').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' }),
      when_line: opMode() === 'challenge' ? challengeWhen : left <= 1 ? 'today is the LAST day of the offer (it ends tonight, ' + opDate(deadline) + ')'
        : left === 2 ? 'the offer ends TOMORROW (' + opDate(deadline) + ', 11:59 PM)'
        : left + ' days are left in the offer, counting today (it ends ' + opDate(deadline) + ')',
      price: opRupees(pr.price),
      offer_end: opDate(deadline),
      next_price_date: opDate(dcAddDays(deadline, 1)),
      next_price: opRupees(OP_NEXT_PRICE),
      challenge_cutoff: opDate(op.cutoff, true),
      challenge_link: OP_CHALLENGE_LINK,
      course_link: OP_COURSE_LINK,
      roadmap_link: 'https://taai.live/gate-da-progress-tracker',
    };
  }
  function opDefaultPrompt() { return opMode() === 'challenge' ? OP_CHALLENGE_PROMPT : OP_DEFAULT_PROMPT; }
  function opSavedTemplate() { var op = state.offerPoster; return opMode() === 'challenge' ? op.challengeTemplate : op.template; }
  function opCaptionPrompt() {
    var tpl = opSavedTemplate() || opDefaultPrompt(), vals = opPromptValues();
    return withFestivalPrompt(tpl.replace(/\{\{\s*(\w+)\s*\}\}/g, function (m, k) { return Object.prototype.hasOwnProperty.call(vals, k) ? vals[k] : m; }), opPostDate());
  }
  function loadOfferPosterTemplate() {
    var op = state.offerPoster;
    if (op.templateLoaded) return;
    op.templateLoaded = true;
    api('/site-settings').then(function (d) { op.template = (d.row && d.row.offer_prompt_template) || null; op.challengeTemplate = (d.row && d.row.challenge_prompt_template) || null; })
      .catch(function () { op.template = null; op.challengeTemplate = null; })
      .then(function () { if (state.tab === 'offer-poster') render(); });
  }

  function renderOfferPoster() {
    var op = state.offerPoster, left = opDaysLeft(), mode = op.pricing ? opMode() : null, cl = opCutoffLeft();
    var ready = opReady();
    var opt = function (v, label) { return '<option value="' + v + '"' + (v === op.which ? ' selected' : '') + '>' + label + '</option>'; };
    var mopt = function (v, label) { return '<option value="' + v + '"' + (v === op.mode ? ' selected' : '') + '>' + label + '</option>'; };
    var status = op.error ? '<div class="msg msg-error">' + escapeHtml(op.error) + '</div>'
      : op.loading || !op.pricing ? '<div class="sub">Loading the offer…</div>'
      : mode === 'offer' && !opOfferActive() ? '<div class="msg msg-error">The super early bird offer isn\'t running on the post day. Pick "Challenge registration" (or Auto) to make the registration poster instead.</div>'
      : mode === 'challenge' && (cl == null || cl < 1) ? '<div class="msg msg-error">Challenge registration closed on ' + escapeHtml(opDate(op.cutoff, true)) + '. Change the cutoff in the Challenge tab if it moved.</div>'
      : '';
    var countdownNote = !ready ? '' : mode === 'offer'
      ? ' Early bird poster. Countdown: ' + (left === 1 ? 'offer ends today' : left === 2 ? 'offer ends tomorrow' : left + ' days left') + ' on the post day.'
      : ' Challenge poster: current price only, no offer. Countdown: ' + (cl === 1 ? 'registration closes today' : cl === 2 ? 'closes tomorrow' : cl + ' days left to register') + ' on the post day.';
    return '<div class="card daycard">' +
      '<div class="daycard-controls">' +
        '<label class="field">Poster<select id="op-mode">' + mopt('auto', 'Auto (offer, then challenge)') + mopt('offer', 'Early bird offer') + mopt('challenge', 'Challenge registration') + '</select></label>' +
        '<label class="field">Post day<select id="op-which">' + opt('today', 'Today') + opt('tomorrow', 'Tomorrow') + '</select></label>' +
        '<button class="btn btn-primary" id="op-download"' + (ready ? '' : ' disabled') + '>Download PNG</button>' +
      '</div>' +
      status +
      '<div class="daycard-preview"><canvas id="offer-canvas" width="1080" height="1080"></canvas></div>' +
      '<div class="sub">1080 × 1080. Price, offer deadline and challenge cutoff come live from Site data.' + countdownNote + '</div>' +
      '<div class="daycard-caption">' +
        '<div class="daycard-caption-head"><strong>Caption prompt</strong>' +
          '<button class="btn btn-primary" id="op-prompt-copy"' + (ready ? '' : ' disabled') + '>Copy prompt</button>' +
        '</div>' +
        '<div class="sub">Filled in for the post day above. You can edit it here before copying; paste it into any AI chat to get the caption.</div>' +
        '<textarea id="op-prompt-text" rows="18">' + escapeHtml(ready ? opCaptionPrompt() : '') + '</textarea>' +
        '<div class="daycard-caption-head"><span class="sub">' + (mode === 'challenge' ? 'Challenge poster prompt. ' : 'Early bird poster prompt. ') + (opSavedTemplate() ? 'Using your saved template.' : 'Using the built-in template.') + '</span>' +
          '<button class="btn" id="op-tpl-toggle">' + (op.editingTemplate ? 'Close editor' : 'Edit template') + '</button>' +
        '</div>' +
        (op.editingTemplate
          ? '<div class="sub">Placeholders filled in for each post day: ' + OP_PROMPT_PLACEHOLDERS.map(function (k) { return '<code>{{' + k + '}}</code>'; }).join(' ') + '. Saved for everyone on /team, no deploy needed.</div>' +
            '<textarea id="op-tpl-text" rows="22">' + escapeHtml(op.templateDraft != null ? op.templateDraft : (opSavedTemplate() || opDefaultPrompt())) + '</textarea>' +
            '<div class="daycard-caption-head">' +
              (op.templateMsg ? '<span class="sub">' + escapeHtml(op.templateMsg) + '</span>' : '<span></span>') +
              '<button class="btn" id="op-tpl-reset"' + (op.templateSaving ? ' disabled' : '') + '>Reset to default</button>' +
              '<button class="btn btn-primary" id="op-tpl-save"' + (op.templateSaving ? ' disabled' : '') + '>' + (op.templateSaving ? 'Saving…' : 'Save template') + '</button>' +
            '</div>'
          : '') +
      '</div>' +
    '</div>';
  }

  function bindOfferPoster() {
    var op = state.offerPoster;
    var w = document.getElementById('op-which');
    if (w) w.addEventListener('change', function () { op.which = w.value; render(); });
    var md = document.getElementById('op-mode');
    if (md) md.addEventListener('change', function () { op.mode = md.value; op.editingTemplate = false; op.templateDraft = null; op.templateMsg = null; render(); });
    var dl = document.getElementById('op-download');
    if (dl) dl.addEventListener('click', function () {
      var c = document.getElementById('offer-canvas'); if (!c) return;
      c.toBlob(function (blob) {
        var a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'taai-' + (opMode() === 'challenge' ? 'challenge' : 'early-bird') + '-' + opPostDate() + '.png';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
      }, 'image/png');
    });
    var tt = document.getElementById('op-tpl-toggle');
    if (tt) tt.addEventListener('click', function () { op.editingTemplate = !op.editingTemplate; op.templateMsg = null; op.templateDraft = null; render(); });
    var saveTpl = function (value) {
      var ta2 = document.getElementById('op-tpl-text'); if (ta2) op.templateDraft = ta2.value;
      op.templateSaving = true; op.templateMsg = null; render();
      var key = opMode() === 'challenge' ? 'challenge_prompt_template' : 'offer_prompt_template';
      var body = {}; body[key] = value;
      api('/site-settings', { method: 'PUT', body: JSON.stringify(body) })
        .then(function (d) { if (key === 'challenge_prompt_template') op.challengeTemplate = (d.row && d.row.challenge_prompt_template) || null; else op.template = (d.row && d.row.offer_prompt_template) || null; op.templateDraft = null; op.templateMsg = value ? 'Saved.' : 'Back to the built-in template.'; })
        .catch(function (e) { op.templateMsg = 'Could not save: ' + e.message; })
        .then(function () { op.templateSaving = false; render(); });
    };
    var ts = document.getElementById('op-tpl-save');
    if (ts) ts.addEventListener('click', function () {
      var v = (document.getElementById('op-tpl-text') || {}).value || '';
      saveTpl(v.trim() === opDefaultPrompt().trim() ? '' : v);
    });
    var tr = document.getElementById('op-tpl-reset');
    if (tr) tr.addEventListener('click', function () { if (confirm('Reset the caption prompt to the built-in template?')) saveTpl(''); });
    var cp = document.getElementById('op-prompt-copy');
    if (cp) cp.addEventListener('click', function () {
      var ta = document.getElementById('op-prompt-text'); if (!ta) return;
      var done = function () { cp.textContent = 'Copied'; setTimeout(function () { cp.textContent = 'Copy prompt'; }, 1500); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(ta.value).then(done, function () { ta.select(); document.execCommand('copy'); done(); });
      else { ta.select(); document.execCommand('copy'); done(); }
    });
    drawOfferPoster();
  }

  function drawOfferPoster() {
    var c = document.getElementById('offer-canvas'); if (!c) return;
    var op = state.offerPoster;
    if (!dcLogo) { dcLogo = new Image(); dcLogo.onload = function () { drawOfferPoster(); }; dcLogo.src = '/logo.webp'; }
    var FONT = '"Poppins", "Geist", system-ui, sans-serif', MONO = '"Geist Mono", ui-monospace, monospace';
    var go = function () {
      var ctx = c.getContext('2d'), S = 1080, P = 72, INK = '#111111', PAPER = '#FFF4D6', YEL = '#FDE047';
      ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
      var box = function (x, y, w, h, fill, sh, shCol, bw) {
        sh = sh == null ? 8 : sh; bw = bw || 4;
        if (sh) { ctx.fillStyle = shCol || INK; ctx.fillRect(x + sh, y + sh, w, h); }
        ctx.fillStyle = fill; ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = INK; ctx.lineWidth = bw; ctx.strokeRect(x + bw / 2, y + bw / 2, w - bw, h - bw);
      };
      ctx.fillStyle = PAPER; ctx.fillRect(0, 0, S, S);
      ctx.fillStyle = 'rgba(17,17,17,0.09)';
      for (var gx = 18; gx < S; gx += 36) for (var gy = 18; gy < S; gy += 36) { ctx.beginPath(); ctx.arc(gx, gy, 1.6, 0, Math.PI * 2); ctx.fill(); }

      var pr = op.pricing, left = opDaysLeft();
      if (!pr || !opReady()) {
        ctx.fillStyle = INK; ctx.font = '600 34px ' + FONT;
        ctx.fillText(op.loading || !pr ? 'Loading…' : opMode() === 'offer' ? 'The super early bird offer has ended.' : 'Challenge registration has closed.', P, S / 2);
        return;
      }
      var foot = function () {
        var footY = S - P + 4;
        ctx.font = '600 28px ' + FONT; ctx.fillStyle = INK; ctx.textAlign = 'left';
        ctx.fillText('Fill the form at', P, footY);
        ctx.font = '800 34px ' + FONT;
        var url = 'taai.live/challenge', uw = ctx.measureText(url).width, ux = P + 236;
        ctx.fillStyle = YEL; ctx.fillRect(ux - 10, footY - 36, uw + 20, 48);
        ctx.strokeStyle = INK; ctx.lineWidth = 3; ctx.strokeRect(ux - 8.5, footY - 34.5, uw + 17, 45);
        ctx.fillStyle = INK; ctx.fillText(url, ux, footY);
      };
      var steps = function (stY, s1, s2) {
        var stH = 108, gap = 28, stW = (S - 2 * P - 10 - gap) / 2;
        [['1', s1[0], s1[1]], ['2', s2[0], s2[1]]].forEach(function (st, i) {
          var sx = P + i * (stW + gap);
          box(sx, stY, stW, stH, i === 1 ? YEL : '#FFFFFF', 6);
          ctx.fillStyle = INK; ctx.fillRect(sx + 20, stY + 24, 56, 56);
          ctx.fillStyle = PAPER; ctx.font = '800 34px ' + FONT; ctx.textAlign = 'center'; ctx.fillText(st[0], sx + 48, stY + 64); ctx.textAlign = 'left';
          ctx.fillStyle = INK; ctx.font = '700 27px ' + FONT; ctx.fillText(st[1], sx + 96, stY + 50);
          ctx.font = '500 21px ' + FONT; ctx.fillStyle = '#3A3A3A'; ctx.fillText(st[2], sx + 96, stY + 82);
        });
      };

      if (opMode() === 'challenge') {
        // Challenge registration poster (2026-10-19): no offer, no old or
        // next price; countdown to the registration cutoff instead.
        var cl = opCutoffLeft();
        if (dcLogo && dcLogo.complete && dcLogo.naturalWidth) ctx.drawImage(dcLogo, 104, 68, 150, 80, P, P - 2, 56 * 150 / 80, 56);
        ctx.font = '500 22px ' + MONO;
        var ctag = '100 PE 100% OFF · GATE 2028 FULL COURSE', ctw = ctx.measureText(ctag).width + 36;
        ctx.fillStyle = INK; ctx.fillRect(S - P - ctw, P + 2, ctw, 50);
        ctx.fillStyle = PAPER; ctx.textBaseline = 'middle'; ctx.fillText(ctag, S - P - ctw + 18, P + 28); ctx.textBaseline = 'alphabetic';
        drawFestivalTag(ctx, opPostDate(), P, MONO);

        var hT = 168, hW = 540, hH = 300;
        box(P, hT, hW, hH, '#C4B5FD', 10);
        ctx.fillStyle = INK; ctx.font = '500 24px ' + MONO; ctx.fillText('AIR UNDER 100 IN GATE DA 2027', P + 32, hT + 52);
        ctx.font = '800 150px ' + FONT; ctx.fillText('100%', P + 24, hT + 186);
        ctx.font = '800 38px ' + FONT; ctx.fillText('OF YOUR FEE BACK', P + 32, hT + 234);
        ctx.fillStyle = INK; ctx.fillRect(P, hT + hH - 48, hW, 48);
        ctx.fillStyle = PAPER; ctx.font = '600 24px ' + FONT; ctx.textBaseline = 'middle';
        ctx.fillText('And you keep the full course.', P + 28, hT + hH - 24); ctx.textBaseline = 'alphabetic';

        var rx = P + hW + 40, rw = S - P - rx - 10;
        box(rx, hT, rw, hH, '#FFFFFF', 10);
        ctx.fillStyle = INK; ctx.font = '500 20px ' + MONO; ctx.fillText('REGISTER BY', rx + 28, hT + 50);
        ctx.font = '800 64px ' + FONT; ctx.fillText(opDate(op.cutoff), rx + 26, hT + 122);
        ctx.font = '700 30px ' + FONT; ctx.fillText(op.cutoff.slice(0, 4), rx + 28, hT + 162);
        var chip = cl === 1 ? 'Closes TODAY' : cl === 2 ? 'Closes TOMORROW' : cl + ' days left';
        ctx.font = '800 26px ' + FONT;
        var chw = ctx.measureText(chip).width + 28;
        ctx.fillStyle = cl <= 2 ? '#FCA5A5' : '#F9A8D4'; ctx.fillRect(rx + 26, hT + 196, chw, 46);
        ctx.strokeStyle = INK; ctx.lineWidth = 3; ctx.strokeRect(rx + 27.5, hT + 197.5, chw - 3, 43);
        ctx.fillStyle = INK; ctx.textBaseline = 'middle'; ctx.fillText(chip, rx + 40, hT + 220); ctx.textBaseline = 'alphabetic';

        var pY = hT + hH + 48, pH = 214;
        box(P, pY, S - 2 * P - 10, pH, INK, 10, YEL);
        var qx = P + 34;
        ctx.font = '700 22px ' + FONT;
        var t2 = 'GATE 2028 Full Course', t2w = ctx.measureText(t2).width + 28;
        ctx.fillStyle = YEL; ctx.fillRect(qx, pY + 26, t2w, 38);
        ctx.fillStyle = INK; ctx.textBaseline = 'middle'; ctx.fillText(t2, qx + 14, pY + 45); ctx.textBaseline = 'alphabetic';
        ctx.font = '700 40px ' + FONT; ctx.fillStyle = '#FFFFFF';
        ctx.fillText('Covers GATE DA 2027 and 2028.', qx, pY + 110);
        ctx.fillStyle = YEL; ctx.fillText('65+ marks of content from day one.', qx, pY + 156);
        ctx.font = '500 21px ' + FONT; ctx.fillStyle = 'rgba(255,255,255,0.7)';
        ctx.fillText('Last year, 65 marks got AIR 90.', qx, pY + 193);

        steps(pY + pH + 44, ['Enrol in the course', 'at ' + opRupees(pr.price)], ['Fill the challenge form', 'by ' + opDate(op.cutoff, true)]);
        foot();
        return;
      }
      var deadline = String(pr.discount_deadline).slice(0, 10);
      var last = left === 1;

      // Header: logo + black tag.
      if (dcLogo && dcLogo.complete && dcLogo.naturalWidth) ctx.drawImage(dcLogo, 104, 68, 150, 80, P, P - 2, 56 * 150 / 80, 56);
      ctx.font = '500 22px ' + MONO;
      var tag = 'SUPER EARLY BIRD · GATE 2028 FULL COURSE', tgw = ctx.measureText(tag).width + 36;
      ctx.fillStyle = INK; ctx.fillRect(S - P - tgw, P + 2, tgw, 50);
      ctx.fillStyle = PAPER; ctx.textBaseline = 'middle'; ctx.fillText(tag, S - P - tgw + 18, P + 28); ctx.textBaseline = 'alphabetic';
      drawFestivalTag(ctx, opPostDate(), P, MONO);

      // Hero: the countdown (urgency colour) + price box.
      var heroTop = 168, hbW = 540, hbH = 300;
      var HOT = last ? '#FCA5A5' : left === 2 ? '#FDBA74' : '#F9A8D4';
      box(P, heroTop, hbW, hbH, HOT, 10);
      ctx.fillStyle = INK; ctx.font = '500 26px ' + MONO;
      // The last two days read "OFFER ENDS TODAY / TOMORROW" (2026-10-19,
      // direct request), earlier days "ONLY N DAYS LEFT".
      var endsWord = last ? 'TODAY' : left === 2 ? 'TOMORROW' : null;
      ctx.fillText(endsWord ? 'OFFER ENDS' : 'ONLY', P + 32, heroTop + 54);
      if (endsWord) {
        var fsz = 136;
        ctx.font = '800 ' + fsz + 'px ' + FONT;
        while (ctx.measureText(endsWord).width > hbW - 56 && fsz > 60) { fsz -= 4; ctx.font = '800 ' + fsz + 'px ' + FONT; }
        ctx.fillText(endsWord, P + 26, heroTop + 158 + fsz * 0.34);
      } else {
        ctx.font = '800 190px ' + FONT; ctx.fillText(String(left), P + 24, heroTop + 222);
        var nw = ctx.measureText(String(left)).width;
        ctx.font = '800 54px ' + FONT; ctx.fillText('DAYS', P + 24 + nw + 24, heroTop + 150);
        ctx.fillText('LEFT', P + 24 + nw + 24, heroTop + 208);
      }
      ctx.fillStyle = INK; ctx.fillRect(P, heroTop + hbH - 48, hbW, 48);
      ctx.fillStyle = PAPER; ctx.font = '600 24px ' + FONT; ctx.textBaseline = 'middle';
      ctx.fillText('Offer ends ' + opDate(deadline) + ', 11:59 PM', P + 28, heroTop + hbH - 24); ctx.textBaseline = 'alphabetic';

      var bx = P + hbW + 40, bw2 = S - P - bx - 10;
      box(bx, heroTop, bw2, hbH, '#FFFFFF', 10);
      ctx.fillStyle = INK; ctx.font = '500 20px ' + MONO; ctx.fillText('NOW', bx + 28, heroTop + 50);
      ctx.font = '800 64px ' + FONT; ctx.fillText(opRupees(pr.price), bx + 26, heroTop + 120);
      ctx.font = '500 20px ' + MONO; ctx.fillStyle = 'rgba(17,17,17,0.65)';
      ctx.fillText('FROM ' + opDate(dcAddDays(deadline, 1)).toUpperCase() + ' IT GOES UP TO', bx + 28, heroTop + 172);
      ctx.font = '700 44px ' + FONT; ctx.fillStyle = '#B91C1C';
      ctx.fillText(opRupees(OP_NEXT_PRICE), bx + 26, heroTop + 222);
      ctx.font = '700 22px ' + FONT;
      var save = 'Save ' + opRupees(OP_NEXT_PRICE - pr.price), sw2 = ctx.measureText(save).width + 24;
      ctx.fillStyle = '#BEF264'; ctx.fillRect(bx + 26, heroTop + 244, sw2, 36);
      ctx.strokeStyle = INK; ctx.lineWidth = 3; ctx.strokeRect(bx + 27.5, heroTop + 245.5, sw2 - 3, 33);
      ctx.fillStyle = INK; ctx.textBaseline = 'middle'; ctx.fillText(save, bx + 38, heroTop + 263); ctx.textBaseline = 'alphabetic';

      // Challenge panel: black block with a yellow hard shadow.
      var panelY = heroTop + hbH + 48, panelH = 214;
      box(P, panelY, S - 2 * P - 10, panelH, INK, 10, YEL);
      var px = P + 34;
      ctx.font = '700 22px ' + FONT;
      var ptag = '100 pe 100% off', ptw = ctx.measureText(ptag).width + 28;
      ctx.fillStyle = YEL; ctx.fillRect(px, panelY + 26, ptw, 38);
      ctx.fillStyle = INK; ctx.textBaseline = 'middle'; ctx.fillText(ptag, px + 14, panelY + 45); ctx.textBaseline = 'alphabetic';
      ctx.font = '600 22px ' + FONT; ctx.fillStyle = 'rgba(255,244,214,0.85)';
      ctx.fillText('the GATE DA 2027 challenge', px + ptw + 16, panelY + 53);
      ctx.font = '700 40px ' + FONT; ctx.fillStyle = '#FFFFFF';
      ctx.fillText('AIR under 100 in GATE DA 2027', px, panelY + 110);
      ctx.fillStyle = YEL; ctx.fillText('= 100% of your fee back.', px, panelY + 156);
      ctx.font = '500 21px ' + FONT; ctx.fillStyle = 'rgba(255,255,255,0.7)';
      ctx.fillText('You keep the course. Last year, 65 marks got AIR 90.', px, panelY + 193);

      // Two steps.
      var stY = panelY + panelH + 44, stH = 108, gap = 28, stW = (S - 2 * P - 10 - gap) / 2;
      [['1', 'Enrol in the course', 'at ' + opRupees(pr.price) + ' by ' + opDate(deadline)], ['2', 'Fill the challenge form', 'by ' + opDate(op.cutoff, true)]].forEach(function (st, i) {
        var sx = P + i * (stW + gap);
        box(sx, stY, stW, stH, i === 1 ? YEL : '#FFFFFF', 6);
        ctx.fillStyle = INK; ctx.fillRect(sx + 20, stY + 24, 56, 56);
        ctx.fillStyle = PAPER; ctx.font = '800 34px ' + FONT; ctx.textAlign = 'center'; ctx.fillText(st[0], sx + 48, stY + 64); ctx.textAlign = 'left';
        ctx.fillStyle = INK; ctx.font = '700 27px ' + FONT; ctx.fillText(st[1], sx + 96, stY + 50);
        ctx.font = '500 21px ' + FONT; ctx.fillStyle = '#3A3A3A'; ctx.fillText(st[2], sx + 96, stY + 82);
      });

      // Footer: the form link.
      var footY = S - P + 4;
      ctx.font = '600 28px ' + FONT; ctx.fillStyle = INK;
      ctx.fillText('Fill the form at', P, footY);
      ctx.font = '800 34px ' + FONT;
      var url = 'taai.live/challenge', uw = ctx.measureText(url).width;
      var ux = P + 236;
      ctx.fillStyle = YEL; ctx.fillRect(ux - 10, footY - 36, uw + 20, 48);
      ctx.strokeStyle = INK; ctx.lineWidth = 3; ctx.strokeRect(ux - 8.5, footY - 34.5, uw + 17, 45);
      ctx.fillStyle = INK; ctx.fillText(url, ux, footY);
    };
    if (document.fonts && document.fonts.load) {
      Promise.all(['800 190px Poppins', '700 40px Poppins', '600 28px Poppins', '500 21px Poppins', '500 22px "Geist Mono"'].map(function (f) { return document.fonts.load(f); })).then(go, go);
    } else go();
  }

  // A persistent, always-current reference for anyone creating a post —
  // lives here (not a one-off doc elsewhere) specifically so it can't
  // drift out of sync with the actual placeholder/mention logic below.
  function renderReference() {
    return (
      '<div class="card reference-card">' +
        '<h2 style="font-size:15px;margin-bottom:12px;">Syntax reference</h2>' +

        '<div class="ref-section"><div class="ref-heading">Sources</div>' +
          '<div class="ref-row"><strong>Custom message</strong>: whatever you type in Title/Body, posted as-is. No live data. Optionally add "Extra sections" below the Body: one per subject, each a Date/Topic/Duration table. All subjects\' rows merge into one date-ordered list in the final post (grouped by day, with the weekday shown), not shown subject-by-subject: everything still posts as a single card.</div>' +
          '<div class="ref-row"><strong>Daily: Top Focus Student</strong>: yesterday\'s single top student. Body fully replaces the default sentence if set.</div>' +
          '<div class="ref-row"><strong>Daily: Top 3</strong> / <strong>Weekly: Top 5 Leaderboard</strong>: a computed, freshly-ranked list every time it fires. Body (if set) is an intro line shown ABOVE the medal list: the list itself always shows regardless, you can\'t remove it.</div>' +
          '<div class="ref-row"><strong>Weekly: Batch Median Trend</strong>: a separate post from the Top 5 leaderboard (schedule it a few minutes after that one so it lands as a follow-up message). Reports whether the whole active cohort\'s median focus time rose or fell vs. the week before: one computed number, no ranked list.</div>' +
          '<div class="ref-row"><strong>Monthly: Most Consistent Student</strong>: reports on the month that just closed, ranked by median daily minutes (not average). Body fully replaces the default sentence if set.</div>' +
        '</div>' +

        '<div class="ref-section"><div class="ref-heading">Body placeholders</div>' +
          '<div class="ref-row">Single-student sources (Daily Top Focus Student, Monthly Consistency): <code>{{name}}</code> and <code>{{hours}}</code> only.</div>' +
          '<div class="ref-row">Ranked-list sources (Daily Top 3, Weekly Top 5): <code>{{name}}</code>/<code>{{hours}}</code> = 1st place, <code>{{name2}}</code>/<code>{{hours2}}</code> = 2nd, <code>{{name3}}</code>/<code>{{hours3}}</code> = 3rd, up through <code>{{name5}}</code>/<code>{{hours5}}</code> on the weekly one. An unused one (e.g. <code>{{name4}}</code> on a top-3 post) just renders blank.</div>' +
          '<div class="ref-row">Weekly: Batch Median Trend: no placeholders: Body, if set, is just a plain intro line shown above the number.</div>' +
          '<div class="ref-row">Custom messages: no placeholders: Body is posted exactly as typed.</div>' +
        '</div>' +

        '<div class="ref-section"><div class="ref-heading">Mentions</div>' +
          '<div class="ref-row"><strong>Tag @everyone</strong> checkbox: pings the whole server.</div>' +
          '<div class="ref-row"><strong>Additional mentions</strong> field: free text for anything else: <code>@here</code> for online members only, <code>&lt;@&amp;ROLE_ID&gt;</code> to ping a role, <code>&lt;@USER_ID&gt;</code> to ping one person. Both fields combine (e.g. @everyone + a role ping both fire together).</div>' +
          '<div class="ref-row">Getting an ID: in Discord, turn on Developer Mode (User Settings → Advanced), then right-click a role or person → Copy ID.</div>' +
        '</div>' +

        '<div class="ref-section"><div class="ref-heading">Other fields</div>' +
          '<div class="ref-row"><strong>Channel name</strong>: just a label for this list, purely for telling rows apart at a glance. Doesn\'t affect where the post actually goes: that\'s the Webhook URL.</div>' +
          '<div class="ref-row"><strong>Load a saved channel</strong>: picks from webhooks already used by an existing post and fills in the Channel name/Webhook URL fields for you. Still just a starting point: edit either field afterward if needed.</div>' +
          '<div class="ref-row"><strong>Preview</strong> button: shows exactly what would post right now, using real live data, before you save. Doesn\'t post anything or save your changes.</div>' +
          '<div class="ref-row"><strong>Send Test</strong> button: actually posts a real message right now, to whatever\'s in the "Test webhook URL" field above it (never the real Webhook URL, and never saves your changes). Point that at a private test channel so you can see the real rendered message in an actual Discord client before trusting it with the real one.</div>' +
          '<div class="ref-row"><strong>Once</strong> schedule: fires exactly one time at the date/time you set, then automatically pauses itself (doesn\'t delete, just switches to disabled).</div>' +
          '<div class="ref-row"><strong>▲/▼ buttons</strong> on each post: set which post fires first when two posts in the same channel are due at the same time (e.g. the weekly leaderboard before the weekly trend post). Only matters within one channel; has no effect on posts going to a different destination.</div>' +
          '<div class="ref-row"><strong>Posts are checked every 15 minutes</strong> (:00/:15/:30/:45), not continuously: a Time that doesn\'t land exactly on one of those fires at the next check after it, not the minute you typed.</div>' +
        '</div>' +
      '</div>'
    );
  }

  function formatHours(minutes) {
    return (minutes / 60).toFixed(1) + 'h';
  }

  var STUDENT_COLUMNS = [
    { key: 'display_name', label: 'Name' },
    { key: 'batch', label: 'Batch' },
    { key: 'score', label: 'Score' },
    { key: 'created_at', label: 'Joined' },
    { key: 'last_active', label: 'Last active' },
    { key: 'week_minutes', label: 'This week' },
    { key: 'last30_minutes', label: 'Last 30 days' },
    { key: 'total_minutes', label: 'All-time' },
    { key: 'consistency_minutes', label: 'Consistency' },
    { key: 'streak', label: 'Streak' },
    { key: 'progress_pct', label: 'Course progress' },
    { key: 'tasks_completed', label: 'Tasks done' },
  ];
  var STUDENT_BATCH_LABELS = { C: 'Batch C', D: '120 Days' };
  // Short names for the Students list, from the batch setting once loaded.
  function studentBatchLabel(id) {
    var b = teamBatch(id);
    if (!b) return STUDENT_BATCH_LABELS[id] || id;
    return STUDENT_BATCH_LABELS[id] || b.label;
  }
  var STUDENTS_PAGE = 50; // rows rendered at once; "Show more" adds another page

  // Search matches name or email (case-insensitive substring). "Inactive"
  // is a days_inactive threshold computed server-side (team-students.js,
  // against the same IST "today" every other date calc here uses) rather
  // than redone client-side — 'never' is its own bucket (days_inactive
  // null, distinct from a real large number) for a student who
  // registered but never logged a session at all. Filters narrow the
  // table only. The summary cards follow the Batch filter alone (since
  // 2026-10-26, so the new 120 Days batch can be read on its own), and
  // ignore the other filters so they stay a big-picture read.
  function filteredStudents() {
    var f = state.studentFilters;
    var search = f.search.trim().toLowerCase();
    var minStreak = f.minStreak !== '' ? Number(f.minStreak) : null;
    return (state.students || []).filter(function (s) {
      if (search && s.display_name.toLowerCase().indexOf(search) === -1 && s.email.toLowerCase().indexOf(search) === -1) return false;
      if (minStreak != null && s.streak < minStreak) return false;
      if (f.flaggedOnly && !s.needs_rename) return false;
      if (f.minScore && (s.score || 0) < Number(f.minScore)) return false;
      // Joined date in IST, compared as YYYY-MM-DD with the date inputs.
      var joinedDay = s.created_at ? new Date(new Date(s.created_at).getTime() + 5.5 * 3600000).toISOString().slice(0, 10) : '';
      if (f.joinedFrom && joinedDay < f.joinedFrom) return false;
      if (f.joinedTo && joinedDay > f.joinedTo) return false;
      if (f.rankers === 'hide' && s.rankers_batch) return false;
      if (f.rankers === 'only' && !s.rankers_batch) return false;
      if (f.batch && (s.batch || 'C') !== f.batch) return false;
      // "Active in last N days": last session today or within the N-1 days before.
      if (f.active && !(s.days_inactive != null && s.days_inactive < Number(f.active))) return false;
      if (f.inactive === 'never') return s.days_inactive == null;
      if (f.inactive) return s.days_inactive != null && s.days_inactive >= Number(f.inactive);
      return true;
    });
  }

  function sortedStudents() {
    var key = state.studentSort.key;
    var dir = state.studentSort.dir === 'asc' ? 1 : -1;
    return filteredStudents().slice().sort(function (a, b) {
      var av = a[key], bv = b[key];
      if (av == null) av = key === 'display_name' ? '' : -Infinity;
      if (bv == null) bv = key === 'display_name' ? '' : -Infinity;
      if (av < bv) return -1 * dir;
      if (av > bv) return 1 * dir;
      return 0;
    });
  }

  // Green/amber/red purely by recency, same three-bucket vocabulary as
  // the tracker's own day-status pill (complete/pending/missed) —
  // familiar rather than inventing a fourth color scheme.
  function inactivityClass(daysInactive) {
    if (daysInactive == null) return 'inactivity-never';
    if (daysInactive <= 2) return 'inactivity-fresh';
    if (daysInactive <= 6) return 'inactivity-warm';
    return 'inactivity-cold';
  }
  function joinedLabel(iso) {
    if (!iso) return '-';
    var d = new Date(iso);
    return isNaN(d) ? '-' : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
  }
  function lastActiveLabel(s) {
    if (s.days_inactive == null) return 'Never';
    if (s.days_inactive === 0) return 'Today';
    if (s.days_inactive === 1) return 'Yesterday';
    return s.days_inactive + 'd ago';
  }

  // A dedicated Students view for spotting high performers (default sort:
  // most all-time focus hours first) and students who've dropped off (sort
  // by Last active to see who's gone quiet), plus a free-text Notes field
  // per student purely for the team's own reference — see the `notes`
  // column added to `students` in schema.sql.
  // Summary cards use state.studentSummary (computed server-side over the
  // FULL roster) rather than deriving from state.students client-side, so
  // these numbers stay stable as the true "state of the class" regardless
  // of whatever search/filter is currently narrowing the table below.
  // Same numbers team-students.js puts in its summary, recomputed here over
  // the selected batch's students only (all students when no batch picked).
  function batchSummary() {
    var b = state.studentFilters.batch;
    if (!b) return state.studentSummary;
    var rows = (state.students || []).filter(function (r) { return (r.batch || 'C') === b; });
    var n = rows.length, avg = function (k) { return n ? Math.round(rows.reduce(function (a, r) { return a + (r[k] || 0); }, 0) / n) : 0; };
    return {
      total_students: n,
      active_this_week: rows.filter(function (r) { return r.week_minutes > 0; }).length,
      inactive_7d: rows.filter(function (r) { return r.days_inactive != null && r.days_inactive >= 7; }).length,
      never_active: rows.filter(function (r) { return r.days_inactive == null; }).length,
      avg_progress_pct: avg('progress_pct'),
      avg_consistency_minutes: avg('consistency_minutes'),
      needs_rename_flagged: rows.filter(function (r) { return r.needs_rename; }).length,
      gate_escalated_count: rows.filter(function (r) { return r.gate_escalated; }).length,
    };
  }

  function renderStudentSummary() {
    var sum = batchSummary();
    if (!sum) return '';
    var cards = [
      { label: state.studentFilters.batch ? (studentBatchLabel(state.studentFilters.batch) || 'Batch') + ' students' : 'Students', value: sum.total_students },
      { label: 'Active this week', value: sum.active_this_week + ' / ' + sum.total_students },
      { label: 'Inactive 7+ days', value: sum.inactive_7d, warn: sum.inactive_7d > 0 },
      { label: 'Never logged in', value: sum.never_active, warn: sum.never_active > 0 },
      { label: 'Avg. course progress', value: sum.avg_progress_pct + '%' },
      { label: 'Avg. consistency', value: formatHours(sum.avg_consistency_minutes) + '/day' },
      { label: 'Flagged names', value: sum.needs_rename_flagged, warn: sum.needs_rename_flagged > 0 },
      { label: 'Blocked (needs clear)', value: sum.gate_escalated_count, warn: sum.gate_escalated_count > 0 },
    ];
    return '<div class="students-summary">' + cards.map(function (c) {
      return '<div class="students-summary-card' + (c.warn ? ' warn' : '') + '"><div class="students-summary-value">' + c.value + '</div><div class="students-summary-label">' + escapeHtml(c.label) + '</div></div>';
    }).join('') + '</div>';
  }

  // Ranker's batch tag (2026-10-26): students already picked into the
  // ranker's batch, so the team can hide them and not shortlist them again.
  function renderRankersCell(s) {
    var busy = state.rankersSaving && state.rankersSaving[s.email];
    return '<div class="rankers-cell">' + (s.rankers_batch ? '<span class="rankers-badge" title="' + escapeHtml(s.rankers_batch_at ? 'Added ' + joinedLabel(s.rankers_batch_at) : '') + '">🏅 Ranker\'s batch</span>' : '') +
      '<button type="button" class="linkish js-rankers" data-email="' + escapeHtml(s.email) + '" data-on="' + (s.rankers_batch ? '0' : '1') + '"' + (busy ? ' disabled' : '') + '>' + (busy ? 'Saving…' : s.rankers_batch ? 'Remove from ranker\'s batch' : '+ Add to ranker\'s batch') + '</button></div>';
  }

  function renderStudentFilters() {
    var f = state.studentFilters;
    var inactiveOptions = [
      ['', 'Any'], ['3', '3+ days'], ['7', '7+ days'], ['14', '14+ days'], ['30', '30+ days'], ['never', 'Never active'],
    ].map(function (o) {
      return '<option value="' + o[0] + '"' + (f.inactive === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
    }).join('');
    // One-click view for picking high performers (2026-10-26): Batch C,
    // students already in the ranker's batch hidden, best score first.
    var hpOn = f.batch === 'C' && f.rankers === 'hide' && state.studentSort.key === 'score' && state.studentSort.dir === 'desc';
    return (
      '<div class="hp-row"><button type="button" class="btn hp-btn' + (hpOn ? ' is-on' : '') + '" id="student-hp" aria-pressed="' + hpOn + '">⭐ High performers' + (hpOn ? ' ✓' : '') + '</button>' +
        '<span class="field-hint">' + (hpOn ? 'Showing Batch C, best first. Click again to go back to all students.' : 'Batch C students ranked best first, for picking the ranker\'s batch.') + '</span></div>' +
      (hpOn ? '<div class="hp-explain"><b>How the score (out of 100) is worked out</b>' +
        '<ul><li><b>Course progress, 40 points:</b> how many of the tasks due so far they have ticked.</li>' +
        '<li><b>Showing up regularly, 40 points:</b> half for how many of the batch\'s study days, from its first day, they ticked at least one task, half for their usual daily focus time on the timer over the last 45 days (a typical day of 2 hours or more gets full marks; days with no study count as zero). Days before someone joined count as missed, so a late joiner can\'t outscore students who have been steady for months.</li>' +
        '<li><b>Streak, 20 points:</b> their best run of days in a row (it doesn\'t need to be going now), plus a little for their current run.</li>' +
        '<li><b>Joined early but behind, up to −15 points:</b> if they have done less than half the tasks, they lose points depending on how long they have been in the batch and how far behind they are. Someone in from day one with almost nothing done loses close to 15; someone who joined recently loses little or nothing. Shown in red under the score.</li>' +
        '<li><b>Gone quiet, up to −10 points:</b> if they haven\'t ticked a task or used the focus timer for 7 days or more, they lose 3 points, rising to 10 points after a month away.</li></ul>' +
        '<p>The small line under each score shows these: progress · days ticked · usual focus time a day · best streak. Students already added to the ranker\'s batch are left out, so each person is only picked once.</p></div>' : '') +
      '<div class="students-filters">' +
        '<input type="text" id="student-search" placeholder="Search name or email…" value="' + escapeHtml(f.search) + '">' +
        '<label>Batch <select id="student-batch-filter">' +
          [['', 'All']].concat(teamBatchList().map(function (b) { return [b.id, studentBatchLabel(b.id)]; })).map(function (o) {
            return '<option value="' + o[0] + '"' + (f.batch === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
          }).join('') + '</select></label>' +
        '<label>Active in last <select id="student-active-filter">' +
          [['', 'Any'], ['7', '7 days'], ['14', '14 days'], ['30', '30 days']].map(function (o) {
            return '<option value="' + o[0] + '"' + (f.active === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
          }).join('') + '</select></label>' +
        '<label>Inactive for <select id="student-inactive-filter">' + inactiveOptions + '</select></label>' +
        '<label>Joined from <input type="date" id="student-joined-from" value="' + escapeHtml(f.joinedFrom || '') + '"></label>' +
        '<label>to <input type="date" id="student-joined-to" value="' + escapeHtml(f.joinedTo || '') + '"></label>' +
        '<label>Min score <input type="number" min="0" max="100" id="student-min-score" placeholder="0" value="' + escapeHtml(f.minScore || '') + '" style="width:64px;"></label>' +
        '<label>Ranker\'s batch <select id="student-rankers-filter">' +
          [['', 'Any'], ['hide', 'Hide tagged'], ['only', 'Only tagged']].map(function (o) {
            return '<option value="' + o[0] + '"' + ((f.rankers || '') === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
          }).join('') + '</select></label>' +
        '<label>Min streak <input type="number" min="0" id="student-min-streak" placeholder="0" value="' + escapeHtml(f.minStreak) + '" style="width:64px;"></label>' +
        '<label><input type="checkbox" id="student-flagged-only"' + (f.flaggedOnly ? ' checked' : '') + '> 🚩 Flagged names only</label>' +
        ((f.search || f.inactive || f.active || f.minScore || f.joinedFrom || f.joinedTo || f.rankers || f.minStreak !== '' || f.flaggedOnly || f.batch) ? '<button type="button" class="btn btn-small" id="student-filter-clear">Clear filters</button>' : '') +
      '</div>'
    );
  }

  // The Last Active dot (inactivityClass) has never had a legend anywhere
  // on this page — color alone doesn't say what green/amber/red/gray each
  // mean without guessing or reading inactivityClass's own source. Built
  // from the exact same class names/thresholds that color the real dots
  // (not a separately-typed description), so it can't silently drift out
  // of sync if those thresholds ever change.
  function renderInactivityLegend() {
    var items = [
      ['inactivity-fresh', '≤2 days'],
      ['inactivity-warm', '3-6 days'],
      ['inactivity-cold', '7+ days'],
      ['inactivity-never', 'Never active'],
    ];
    return '<div class="inactivity-legend">' + items.map(function (item) {
      return '<span class="inactivity-legend-item"><span class="inactivity-dot ' + item[0] + '"></span>' + item[1] + '</span>';
    }).join('') + '</div>';
  }

  // The flag badge itself is read-only — no admin flag/unflag action
  // (see CLAUDE.md's "Name moderation" section: dropped at direct
  // request, "delegate everything to claude"). needs_rename is set/
  // cleared entirely by Claude (name-check-scan.js's nightly pass,
  // rename.js's own check when a gated student tries to resolve it)
  // with zero human step in that loop — this just shows what Claude has
  // already decided, for visibility, not for the team to act on.
  //
  // gate_escalated is different — added later, on direct request for a
  // real /team clear/rename action once a student has burned all 3
  // gated attempts this month and is genuinely stuck (see
  // team-clear-name-check.js). This IS a human step, deliberately: the
  // whole point of escalating is "self-service is over, a person needs
  // to look at this."
  function renderNameFlagCell(s) {
    var html = '';
    if (s.needs_rename) {
      html += '<div class="name-flag-badge" title="' + escapeHtml(s.name_check_reason || '') + '">🚩 Flagged by Claude</div>';
    }
    if (s.gate_escalated) {
      var status = state.clearBlockStatus[s.email];
      var working = status === 'saving';
      html += '<div class="name-flag-badge name-flag-badge--escalated">⛔ Blocked: needs manual clear</div>';
      html += '<div class="name-clear-actions">' +
        '<input type="text" class="js-clear-rename-input" data-email="' + escapeHtml(s.email) + '" placeholder="New name (optional)">' +
        '<button type="button" class="btn btn-small js-clear-rename" data-email="' + escapeHtml(s.email) + '"' + (working ? ' disabled' : '') + '>' + (working ? 'Working…' : 'Rename') + '</button>' +
        '<button type="button" class="btn btn-small js-clear-block" data-email="' + escapeHtml(s.email) + '"' + (working ? ' disabled' : '') + '>Clear block</button>' +
        '</div>';
      if (status === 'error') html += '<div class="field-hint" style="color:#f87171;">Action failed: try again.</div>';
    }
    // Advisory-only — see schema.sql's own comment on name_review_note.
    // Shown regardless of needs_rename/gate_escalated above, since the
    // whole point is surfacing a name Claude itself judged fine on its
    // own but that shares a word with another account's flagged history.
    // No action buttons here, deliberately — nothing to clear, just a
    // prompt to look and decide by hand.
    if (s.name_review_note) {
      html += '<div class="name-flag-badge name-flag-badge--review" title="' + escapeHtml(s.name_review_note) + '">👀 Worth a look</div>';
    }
    return html;
  }

  // Bell (2026-12-04): old-email requests waiting for the team. A request
  // counts until it's approved or rejected in Students > Account requests.
  function bellHtml() {
    var n = state.accountPending || 0;
    return '<button type="button" class="bell-btn' + (n ? ' has-new' : '') + '" id="bell-btn" aria-label="' + (n ? n + ' old-email request' + (n === 1 ? '' : 's') + ' waiting' : 'No requests waiting') + '" title="' + (n ? n + ' old-email request' + (n === 1 ? '' : 's') + ' waiting' : 'No requests waiting') + '">' +
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>' +
      (n ? '<span class="bell-count">' + n + '</span>' : '') + '</button>';
  }
  function refreshBell() {
    if (!state.authorized || !state.access || !canSection('students')) return;
    api('/team-accounts?count=1').then(function (d) {
      var n = d && typeof d.pending === 'number' ? d.pending : 0;
      if (n !== state.accountPending) { state.accountPending = n; render(); }
    }).catch(function () {});
  }
  setInterval(function () { if (!document.hidden) refreshBell(); }, 2 * 60 * 1000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) refreshBell(); });
  document.addEventListener('click', function (e) {
    if (!e.target.closest || !e.target.closest('#bell-btn')) return;
    if (typeof switchTab === 'function') switchTab('students'); else { state.tab = 'students'; render(); }
    if (!state.accounts) loadAccounts();
    setTimeout(function () { var c = document.querySelector('.acc-card'); if (c) c.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 400);
  });

  // ── Batches (2026-12-04) ──────────────────────────────────────────────
  // The batch list as a setting (netlify/functions/lib/batches.js): names,
  // day counter, marks target, live or hidden, and which batch visitors see
  // first. Saved to site_settings.batches; the tracker picks it up within
  // about a minute, no deploy.
  state.batches = { loaded: false, loading: false, config: null, draft: null, stats: {}, saved: false, setupError: null, msg: '', msgType: '', busy: false };
  function teamBatchList() {
    var c = state.batches.config;
    if (c && c.batches) return c.batches;
    return [{ id: 'C', label: 'Batch C', title: '180 Days Batch C', days: 180, live: true }, { id: 'D', label: '120 Days - 70 Marks', title: '120 Days - 70 Marks', days: 120, live: true }];
  }
  function teamBatch(id) { var c = state.batches.config; return c && c.batches ? c.batches.filter(function (b) { return b.id === id; })[0] || null : null; }
  function loadBatches(quiet) {
    var bt = state.batches;
    if (bt.loading) return;
    bt.loading = true;
    if (!quiet) render();
    api('/team-batches').then(function (d) {
      bt.config = d.config; bt.stats = d.stats || {}; bt.saved = d.saved; bt.setupError = d.setupError;
      bt.draft = JSON.parse(JSON.stringify(d.config)); bt.loaded = true;
    }).catch(function (e) { bt.msg = e.message; bt.msgType = 'error'; })
      .then(function () { bt.loading = false; render(); });
  }
  function nextBatchLetter() {
    var used = (state.batches.draft.batches || []).map(function (b) { return b.id; });
    for (var c = 69; c <= 90; c++) { var L = String.fromCharCode(c); if (used.indexOf(L) === -1) return L; }
    return '';
  }
  function batchStatsLine(id) {
    var st = state.batches.stats[id];
    if (!st) return 'No students and no schedule yet';
    return st.students + ' student' + (st.students === 1 ? '' : 's') + ' · ' +
      (st.days ? 'schedule ' + st.first + ' to ' + st.last + ' (' + st.days + ' days)' : 'no schedule loaded yet');
  }
  function renderBatchesPanel() {
    var bt = state.batches;
    if (!bt.loaded) return '<div class="card"><div class="field-hint">' + (bt.msg ? escapeHtml(bt.msg) : 'Loading…') + '</div></div>';
    var d = bt.draft;
    var cards = d.batches.map(function (b, i) {
      var isNew = !(bt.config.batches || []).some(function (x) { return x.id === b.id; });
      var f = function (label, html, hint) { return '<label class="field">' + label + html + (hint ? '<span class="field-hint">' + hint + '</span>' : '') + '</label>'; };
      return '<div class="card bt-card' + (b.live ? '' : ' is-hidden') + '" data-i="' + i + '">' +
        '<div class="bt-head"><div><b>' + escapeHtml(b.title || b.label || 'New batch') + '</b> <span class="bt-code">code ' + escapeHtml(b.id) + '</span>' +
          '<div class="field-hint">' + escapeHtml(batchStatsLine(b.id)) + '</div></div>' +
          '<label class="bt-live"><input type="checkbox" data-k="live"' + (b.live ? ' checked' : '') + '> Live</label></div>' +
        '<div class="bt-grid">' +
          (isNew ? f('Code', '<input data-k="id" maxlength="1" value="' + escapeHtml(b.id) + '">', 'One letter. Can’t be changed after saving.') : '') +
          f('Name in the batch picker', '<input data-k="label" maxlength="40" value="' + escapeHtml(b.label) + '">') +
          f('Heading on the tracker', '<input data-k="title" maxlength="60" value="' + escapeHtml(b.title) + '">') +
          f('Length (days)', '<input data-k="days" type="number" min="1" max="400" value="' + escapeHtml(b.days) + '">') +
          f('Day counter', '<select data-k="count"><option value="start"' + (b.count !== 'exam' ? ' selected' : '') + '>Counts up from a start date</option><option value="exam"' + (b.count === 'exam' ? ' selected' : '') + '>Ends on exam day</option></select>') +
          (b.count === 'exam'
            ? f('Exam date', '<input data-k="examDate" type="date" value="' + escapeHtml(b.examDate || '') + '">', 'Day ' + escapeHtml(b.days) + ' is the day before.')
            : f('Day 1', '<input data-k="start" type="date" value="' + escapeHtml(b.start || '') + '">')) +
          f('First month of its schedule', '<input data-k="scheduleStart" type="month" placeholder="YYYY-MM" value="' + escapeHtml(b.scheduleStart || '') + '">', 'The calendar won’t go earlier than this.') +
          f('Target marks', '<input data-k="targetMarks" type="number" min="0" max="100" value="' + escapeHtml(b.targetMarks || '') + '">', 'Shows the progress card with marks. Leave empty for just the day counter.') +
          f('Note after the marks', '<input data-k="marksNote" maxlength="40" value="' + escapeHtml(b.marksNote || '') + '">', 'Optional, e.g. +15 marks aptitude') +
        '</div>' +
        '<label class="bt-default"><input type="radio" name="bt-default" value="' + escapeHtml(b.id) + '"' + (d.guestDefault === b.id ? ' checked' : '') + (b.live ? '' : ' disabled') + '> Visitors without an account see this batch first</label>' +
        (isNew ? '<button type="button" class="btn btn-small btn-ghost bt-remove">Remove</button>' : '') +
      '</div>';
    }).join('');
    var dirty = JSON.stringify(d) !== JSON.stringify(bt.config);
    return '<div class="card bt-intro"><h2 style="font-size:16px;margin:0 0 6px;">Batches</h2>' +
      '<div class="field-hint">Changes reach the tracker within about a minute, no deploy needed. To launch a new batch: add it here with <b>Live</b> off and save, load its schedule in the Schedule tab, check it at <b>taai.live/gate-da-progress-tracker?batch=CODE</b> (only people with the link see a hidden batch), then switch <b>Live</b> on and save. A batch switched live for the first time also becomes what visitors without an account see first (pick another below before saving if you don’t want that). Students can only sign up to or switch into live batches.</div>' +
      (bt.setupError && !bt.saved ? '<div class="msg msg-error" style="margin-top:10px;">Saving needs one database line first: run <code>ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS batches JSONB;</code> in the Supabase SQL editor.</div>' : '') +
      '</div>' + cards +
      '<div class="bt-actions"><button type="button" class="btn" id="bt-add">+ Add a batch</button>' +
      '<span class="bt-msg ' + (bt.msgType === 'error' ? 'is-error' : '') + '">' + escapeHtml(bt.msg || (dirty ? 'Unsaved changes' : '')) + '</span>' +
      (dirty ? '<button type="button" class="btn btn-ghost" id="bt-reset">Undo changes</button>' : '') +
      '<button type="button" class="btn btn-primary" id="bt-save"' + (dirty && !bt.busy ? '' : ' disabled') + '>' + (bt.busy ? 'Saving…' : 'Save') + '</button></div>';
  }
  function bindBatches() {
    var bt = state.batches;
    if (!bt.loaded) return;
    var root = document.getElementById('root');
    Array.prototype.forEach.call(root.querySelectorAll('.bt-card'), function (card) {
      var b = bt.draft.batches[+card.getAttribute('data-i')];
      Array.prototype.forEach.call(card.querySelectorAll('[data-k]'), function (el) {
        el.addEventListener(el.tagName === 'SELECT' || el.type === 'checkbox' ? 'change' : 'input', function () {
          var k = el.getAttribute('data-k');
          var v = el.type === 'checkbox' ? el.checked : el.value;
          if (k === 'id') v = String(v).toUpperCase();
          if (k === 'days' || k === 'targetMarks') v = v === '' ? 0 : Number(v);
          b[k] = v;
          if (k === 'live' && !v && bt.draft.guestDefault === b.id) {
            // Back to the saved default if it's still live, else the first live batch.
            var savedDef = bt.config.guestDefault;
            var liveIds = bt.draft.batches.filter(function (x) { return x.live; }).map(function (x) { return x.id; });
            bt.draft.guestDefault = liveIds.indexOf(savedDef) !== -1 ? savedDef : (liveIds[0] || '');
          }
          // A batch going live for the first time becomes what visitors see
          // first (2026-12-05: "the next batch should be the new default for
          // guest users"). The radio below can still pick another before saving.
          if (k === 'live' && v) { var was = teamBatch(b.id); if (!(was && was.live)) bt.draft.guestDefault = b.id; }
          bt.msg = ''; bt.msgType = '';
          if (el.tagName === 'SELECT' || el.type === 'checkbox') render();
          else { var m = root.querySelector('.bt-msg'); if (m) m.textContent = 'Unsaved changes'; var sv = document.getElementById('bt-save'); if (sv) sv.disabled = false; }
        });
      });
      var rm = card.querySelector('.bt-remove');
      if (rm) rm.addEventListener('click', function () { bt.draft.batches.splice(+card.getAttribute('data-i'), 1); render(); });
    });
    Array.prototype.forEach.call(root.querySelectorAll('input[name="bt-default"]'), function (r) {
      r.addEventListener('change', function () { bt.draft.guestDefault = r.value; render(); });
    });
    var add = document.getElementById('bt-add');
    if (add) add.addEventListener('click', function () {
      var L = nextBatchLetter();
      if (!L) return;
      bt.draft.batches.push({ id: L, label: '', title: '', days: 120, count: 'start', start: '', examDate: null, scheduleStart: '', targetMarks: 0, marksNote: '', live: false });
      render();
    });
    var reset = document.getElementById('bt-reset');
    if (reset) reset.addEventListener('click', function () { bt.draft = JSON.parse(JSON.stringify(bt.config)); bt.msg = ''; render(); });
    var save = document.getElementById('bt-save');
    if (save) save.addEventListener('click', function () {
      var goingLive = bt.draft.batches.filter(function (b) { var old = teamBatch(b.id); return b.live && !(old && old.live); });
      var newDef = goingLive.filter(function (b) { return b.id === bt.draft.guestDefault; })[0];
      if (goingLive.length && !confirm('Make ' + goingLive.map(function (b) { return b.title || b.label; }).join(', ') + ' live? Students will see it in the batch picker and can join it.' +
        (newDef ? ' Visitors without an account will see ' + (newDef.title || newDef.label) + ' first.' : ''))) return;
      bt.busy = true; render();
      api('/team-batches', { method: 'PUT', body: JSON.stringify({ config: bt.draft }) }).then(function (r) {
        bt.config = r.config; bt.draft = JSON.parse(JSON.stringify(r.config)); bt.saved = true; bt.setupError = null;
        bt.msg = 'Saved. The tracker shows it within about a minute.'; bt.msgType = '';
        state.sched.info = null;
      }).catch(function (e) { bt.msg = e.message; bt.msgType = 'error'; })
        .then(function () { bt.busy = false; render(); });
    });
  }

  // ── Account requests (Google sign-in, 2026-12-04) ─────────────────────
  // "I used a different email before" requests from students, plus likely
  // duplicate accounts. Approving moves the newer account's progress into
  // the older one (team-accounts.js); nothing is deleted.
  function loadAccounts(withMatches) {
    state.accountsLoading = true;
    if (withMatches) { state.accMatchesBusy = true; render(); }
    var keepMatches = state.accounts && state.accounts.matches;
    api('/team-accounts' + (withMatches ? '?matches=1' : '')).then(function (d) {
      if (!withMatches && keepMatches && d) {
        // Keep the last scan on screen, minus pairs already merged.
        d.matches = keepMatches;
        Object.keys(state.accounts.accounts || {}).forEach(function (k) { if (!d.accounts[k]) d.accounts[k] = state.accounts.accounts[k]; });
      }
      state.accounts = d; state.accountsLoading = false; state.accMatchesBusy = false;
      if (d && d.requests) state.accountPending = d.requests.length;
      render();
    }).catch(function (err) {
      state.accounts = { error: err.message }; state.accountsLoading = false; state.accMatchesBusy = false; render();
    });
  }
  function accLine(a, email) {
    if (!a) return '<div class="acc-who"><b>' + escapeHtml(email) + '</b><div class="field-hint">No account with this email</div></div>';
    return '<div class="acc-who"><b>' + escapeHtml(a.display_name || '') + '</b> <span class="field-hint">' + escapeHtml(a.email) + '</span>' +
      '<div class="field-hint">' + formatHours(a.all_time_minutes || 0) + ' focus · ' + (a.ticks || 0) + ' ticks · streak ' + (a.current_streak || 0) +
      ' · joined ' + joinedLabel(a.created_at) + ' · last active ' + (a.last_active || 'never') +
      (a.google_email ? ' · Google: ' + escapeHtml(a.google_email) : '') + '</div></div>';
  }
  function renderAccountRequests() {
    var d = state.accounts;
    if (!d) return '';
    if (d.error) return '<div class="card"><div class="msg msg-error" style="margin:0;">Account requests: ' + escapeHtml(d.error) + '</div></div>';
    if (!d.setup) return '<div class="card"><div class="field-hint">Account requests need the Google sign-in SQL (end of supabase/schema.sql): ' + escapeHtml(d.setupError || '') + '</div></div>';
    var A = d.accounts || {};
    var busy = state.accBusy || {};
    var reqs = (d.requests || []).map(function (r) {
      var b = busy['r' + r.id];
      return '<div class="acc-row">' +
        '<div class="acc-pair"><div><div class="acc-label">Signed in now as</div>' + accLine(A[r.account_email], r.account_email) + '</div>' +
        '<div class="acc-arrow" aria-hidden="true">→ moves into →</div>' +
        '<div><div class="acc-label">Says their progress is on</div>' + accLine(A[r.old_email], r.old_email) + '</div></div>' +
        '<div class="acc-actions"><span class="field-hint">Asked ' + joinedLabel(r.created_at) + '</span>' +
        (b ? '<span class="field-hint">' + escapeHtml(b) + '</span>' :
          '<button type="button" class="btn btn-small btn-primary js-acc" data-act="approve" data-id="' + escapeHtml(r.id) + '">Approve: move progress</button>' +
          '<button type="button" class="btn btn-small btn-ghost js-acc" data-act="reject" data-id="' + escapeHtml(r.id) + '">Reject</button>') +
        '</div></div>';
    }).join('');
    var matches = (d.matches || []).map(function (m) {
      var key = 'm' + m.newer + '|' + m.older, b = busy[key];
      return '<div class="acc-row">' +
        '<div class="acc-pair"><div><div class="acc-label">Newer account</div>' + accLine(A[m.newer], m.newer) + '</div>' +
        '<div class="acc-arrow" aria-hidden="true">' + escapeHtml(m.why) + '</div>' +
        '<div><div class="acc-label">Older account with progress</div>' + accLine(A[m.older], m.older) + '</div></div>' +
        '<div class="acc-actions">' + (b ? '<span class="field-hint">' + escapeHtml(b) + '</span>' :
          '<button type="button" class="btn btn-small js-acc" data-act="merge" data-from="' + escapeHtml(m.newer) + '" data-to="' + escapeHtml(m.older) + '">Same person: move newer into older</button>') +
        '</div></div>';
    }).join('');
    var decided = (d.decided || []).slice(0, 8).map(function (r) {
      return '<div class="field-hint">' + escapeHtml(r.status) + ': ' + escapeHtml(r.account_email) + ' → ' + escapeHtml(r.old_email) + (r.decided_by ? ' (' + escapeHtml(r.decided_by) + ')' : '') + '</div>';
    }).join('');
    var scanBtn = '<button type="button" class="btn btn-small" id="acc-scan"' + (state.accMatchesBusy ? ' disabled' : '') + '>' + (state.accMatchesBusy ? 'Checking…' : (d.matches ? 'Check again' : 'Check for duplicates')) + '</button>';
    var scanned = d.matches !== null && d.matches !== undefined;
    return '<div class="card acc-card">' +
      '<h2 style="font-size:16px;margin:0 0 4px;">Account requests</h2>' +
      '<div class="field-hint" style="margin-bottom:10px;">Students who signed in with Google under a different email than before. Approving moves the newer account’s ticks and focus time into the older account, and their Google sign-in opens the older account from then on. Nothing is deleted.</div>' +
      (reqs || '<div class="field-hint">No pending requests.</div>') +
      '<div class="acc-scan-row"><div><h3 class="acc-sub" style="margin:0;">Possibly the same person' + (scanned ? ' (' + d.matches.length + ')' : '') + '</h3>' +
        '<div class="field-hint">Looks for new accounts (last 60 days) that resemble an older account with progress: the same email on another domain, an email a letter or two off, or the same name. Only merge if you’re sure, e.g. after asking them.</div></div>' + scanBtn + '</div>' +
      (scanned ? (matches || '<div class="field-hint">No likely duplicates found.</div>') : '') +
      (decided ? '<details class="acc-decided"><summary>Recently decided</summary>' + decided + '</details>' : '') +
      '</div>';
  }
  document.addEventListener('click', function (e) {
    if (e.target.closest && e.target.closest('#acc-scan')) { loadAccounts(true); return; }
    var b = e.target.closest && e.target.closest('.js-acc');
    if (!b) return;
    var act = b.getAttribute('data-act');
    var body, key;
    if (act === 'merge') {
      var from = b.getAttribute('data-from'), to = b.getAttribute('data-to');
      if (!confirm('Move all progress from ' + from + ' into ' + to + '?\n\n' + from + ' will then open ' + to + ' when they sign in with Google. Nothing is deleted.')) return;
      body = { action: 'merge', from: from, to: to }; key = 'm' + from + '|' + to;
    } else {
      var id = b.getAttribute('data-id');
      if (act === 'approve' && !confirm('Move this student’s progress into their older account?')) return;
      body = { id: id, action: act }; key = 'r' + id;
    }
    state.accBusy = state.accBusy || {};
    state.accBusy[key] = act === 'reject' ? 'Rejecting…' : 'Moving progress…';
    render();
    api('/team-accounts', { method: 'POST', body: JSON.stringify(body) }).then(function (r) {
      var res = r && r.result;
      state.accBusy[key] = act === 'reject' ? 'Rejected' : ('Done: ' + (res ? res.ticks + ' ticks, ' + Math.round((res.minutes || 0) / 60 * 10) / 10 + 'h moved' : 'moved'));
      render();
      setTimeout(function () {
        state.accBusy[key] = null;
        if (act === 'merge' && state.accounts && state.accounts.matches) {
          state.accounts.matches = state.accounts.matches.filter(function (m) { return m.newer !== body.from; });
        }
        loadAccounts(); loadStudents();
      }, 2500);
    }).catch(function (err) {
      state.accBusy[key] = null;
      alert('Couldn’t do that: ' + err.message);
      render();
    });
  });

  function renderStudents() {
    if (state.studentsLoading) return '<div class="card"><div class="field-hint">Loading students…</div></div>';
    if (state.studentsError) return '<div class="card"><div class="msg msg-error" style="margin:0;">' + escapeHtml(state.studentsError) + '</div></div>';
    if (!state.students || !state.students.length) return '<div class="card"><div class="empty">No students registered yet.</div></div>';

    // The active column's real ▲/▼ direction is unmistakable already, but
    // every OTHER column only ever hinted "this is clickable" via a hover
    // color change — invisible until you happen to mouse over it. A faint,
    // always-visible ↕ on the inactive columns is the same "this sorts"
    // signal a hover gives, just not gated on already knowing to hover.
    var headerHtml = STUDENT_COLUMNS.map(function (col) {
      var active = state.studentSort.key === col.key;
      var arrow = active ? (state.studentSort.dir === 'asc' ? ' ▲' : ' ▼') : ' <span class="sort-hint">↕</span>';
      return '<th class="js-sort" data-key="' + col.key + '">' + escapeHtml(col.label) + arrow + '</th>';
    }).join('') + '<th>Notes</th>';

    var visible = sortedStudents();
    var viewKey = JSON.stringify([state.studentFilters, state.studentSort]);
    if (viewKey !== state.studentsViewKey) { state.studentsViewKey = viewKey; state.studentsShown = STUDENTS_PAGE; }
    var shown = visible.slice(0, state.studentsShown);
    var rowsHtml = shown.map(function (s) {
      var saveState = state.noteSaving[s.email] || '';
      return (
        '<tr data-email="' + escapeHtml(s.email) + '">' +
          '<td class="students-name-cell"><div class="students-name">' + escapeHtml(s.display_name) + '</div><div class="field-hint"><a href="mailto:' + escapeHtml(s.email) + '">' + escapeHtml(s.email) + '</a></div>' + renderNameFlagCell(s) + renderRankersCell(s) + '</td>' +
          '<td><span class="batch-chip batch-chip-' + escapeHtml(s.batch || 'C') + '">' + escapeHtml(studentBatchLabel(s.batch || 'C')) + '</span></td>' +
          '<td class="nowrap" title="' + escapeHtml('Progress ' + (s.due_progress_pct || 0) + '% · days ticked ' + (s.tick_day_pct || 0) + '% · usual focus time ' + formatHours(s.focus_median_45_minutes || 0) + '/day (last 45 days)' + (s.score_penalty ? ' · −' + s.score_penalty + ' joined early but behind' : '') + (s.inactive_penalty ? ' · −' + s.inactive_penalty + ' not active for ' + (s.days_inactive == null ? 'ever' : s.days_inactive + ' days') : '') + ' · longest streak ' + (s.longest_streak || 0) + ' · current ' + s.streak) + '"><b class="score-num">' + (s.score || 0) + '</b><div class="field-hint score-parts">' + (s.due_progress_pct || 0) + '% · ' + (s.tick_day_pct || 0) + '% · ' + formatHours(s.focus_median_45_minutes || 0) + '/day · ' + (s.longest_streak || 0) + 'd' + (s.score_penalty ? ' <span class="score-penalty">−' + s.score_penalty + ' joined early, behind</span>' : '') + (s.inactive_penalty ? ' <span class="score-penalty">−' + s.inactive_penalty + ' ' + (s.days_inactive == null ? 'never active' : 'quiet ' + s.days_inactive + 'd') + '</span>' : '') + '</div></td>' +
          '<td class="nowrap">' + joinedLabel(s.created_at) + '</td>' +
          '<td class="nowrap"><span class="inactivity-dot ' + inactivityClass(s.days_inactive) + '"></span>' + lastActiveLabel(s) + '</td>' +
          '<td>' + formatHours(s.week_minutes) + '</td>' +
          '<td>' + formatHours(s.last30_minutes || 0) + '</td>' +
          '<td>' + formatHours(s.total_minutes) + '</td>' +
          '<td class="nowrap">' + formatHours(s.consistency_minutes) + '/day</td>' +
          '<td>' + s.streak + '</td>' +
          '<td><div class="progress-cell"><span class="progress-bar"><span style="width:' + s.progress_pct + '%"></span></span>' + s.progress_pct + '%</div></td>' +
          '<td>' + s.tasks_completed + '</td>' +
          '<td class="students-notes-cell">' +
            '<input type="text" class="js-note-input note-input' + (saveState ? ' is-' + saveState : '') + '" data-email="' + escapeHtml(s.email) + '" value="' + escapeHtml(s.notes) + '" placeholder="Add a note" maxlength="500" title="Enter or click away to save">' +
          '</td>' +
        '</tr>'
      );
    }).join('');
    var moreLeft = visible.length - shown.length;
    var moreHtml = moreLeft > 0
      ? '<div class="students-more"><button type="button" class="btn" id="students-more">Show ' + Math.min(STUDENTS_PAGE, moreLeft) + ' more</button>' +
        '<button type="button" class="btn btn-ghost" id="students-all">Show all ' + visible.length + '</button>' +
        '<span class="field-hint">Showing ' + shown.length + ' of ' + visible.length + '</span></div>'
      : '';

    var countLabel = visible.length === state.students.length
      ? 'Students (' + state.students.length + ')'
      : 'Students (' + visible.length + ' of ' + state.students.length + ')';

    return (
      renderAccountRequests() +
      '<div class="card students-card">' +
        renderStudentSummary() +
        '<div class="students-head"><h2 style="font-size:16px;margin:0;">' + countLabel + '</h2>' +
          (visible.length ? '<button type="button" class="btn btn-small" id="students-csv">Download CSV (' + visible.length + ')</button>' : '') + '</div>' +
        renderStudentFilters() +
        renderInactivityLegend() +
        '<div class="field-hint" style="margin:10px 0;">Click a column to sort. Score (0-100) = 40% progress on tasks due so far + 40% consistency (batch study days ticked from the batch\'s first day, and usual daily focus time over the last 45 days, 2h+ = full; days before joining count as missed) + 20% streak (mostly the longest ever), compared within each batch, minus up to 15 for students in the batch a long time with under half the tasks done, and up to 10 for no tick or focus session in 7+ days; the small line under it shows progress · days ticked · usual focus a day · longest streak. Consistency = median daily focus time this month, counting quiet days as zero. Course progress = tasks done out of everything scheduled so far for that student\'s batch. Notes save when you press Enter or click away.</div>' +
        (visible.length ? '<div class="students-table-wrap"><table class="students-table"><thead><tr>' + headerHtml + '</tr></thead><tbody>' + rowsHtml + '</tbody></table></div>' + moreHtml
          : '<div class="empty">No students match the current filters.</div>') +
      '</div>'
    );
  }

  // ── Site data (Pricing / Notes / Lectures) ─────────────────────────
  // Admin-editable storage for data that today lives in a published
  // Google Sheet CSV, read live by gate-da-courses.html/
  // gate-da-test-series.html/index.html (pricing) and
  // gate-da-free-notes.html (notes, lectures) — see CLAUDE.md's "Site
  // data corner" section. The live pages are NOT reading from here yet;
  // this tab only manages the new Supabase-backed copy.

  function loadSiteData(type) {
    var sd = state.siteData;
    sd.loading[type] = true;
    sd.error[type] = null;
    render();
    var endpoint = SITE_DATA_RESOURCES[type].endpoint;
    api(endpoint).then(function (data) {
      sd.rows[type] = data.rows || [];
      sd.loading[type] = false;
      render();
    }).catch(function (err) {
      sd.loading[type] = false;
      sd.error[type] = err.message;
      render();
    });
  }

  function loadResourceStats() {
    var rs = state.resourceStats;
    rs.loading = true; rs.error = null;
    render();
    api('/team-resource-stats').then(function (data) {
      rs.data = data; rs.loading = false; render();
    }).catch(function (err) {
      rs.loading = false; rs.error = err.message; render();
    });
    api('/team-resource-leads').then(function (d) { rs.leads = d; render(); }).catch(function (e) { rs.leads = { ready: false, error: e.message }; render(); });
  }

  // One-time survey answers from the Resources page (2026-11-27). Labels
  // mirror the survey card in gate-da-free-notes.html.
  var RES_SURVEY = [
    ['sv_year', 'Year', [['y2', '2nd year or earlier'], ['y3', '3rd year'], ['final', 'Final year'], ['grad', 'Graduated, working'], ['full', 'Preparing full-time']]],
    ['sv_gate', 'Preparing for', [['da27', 'GATE DA 2027'], ['da28', 'GATE DA 2028'], ['cse', 'GATE CSE'], ['both', 'GATE CSE and DA'], ['jobs', 'Job interviews (DS/AI)'], ['undecided', 'Not decided']]],
    ['sv_src', 'Found us via', [['youtube', 'YouTube'], ['telegram', 'Telegram'], ['whatsapp', 'WhatsApp group'], ['friend', 'A friend'], ['google', 'Google'], ['reddit', 'Reddit'], ['discord', 'Discord (no longer asked)', 1], ['other', 'Other']]]
  ];
  function resSurveyHtml(sv) {
    var done = sv.sv_done || {};
    var ans = (done.answered || {}).total || 0, skip = (done.skipped || {}).total || 0;
    var head = '<div class="res-survey-head"><b>Who uses the page</b><span class="field-hint"> · one-time survey before the first download or video: ' + ans + ' answered' + (skip ? ', ' + skip + ' skipped (an early version allowed skipping)' : '') + '</span></div>';
    if (!ans) return '<div class="res-survey">' + head + '<div class="field-hint" style="margin:0;">No answers yet. Each new visitor is asked once, right before their first PDF, video or slides.</div></div>';
    return '<div class="res-survey">' + head + '<div class="res-survey-grid">' + RES_SURVEY.map(function (q) {
      var data = Object.assign({}, sv[q[0]] || {}), typed = [];
      Object.keys(data).forEach(function (k) {
        if (k.indexOf('other:') !== 0) return;
        typed.push({ t: k.slice(6), n: data[k].total || 0 });
        data.other = { total: ((data.other || {}).total || 0) + (data[k].total || 0) };
        delete data[k];
      });
      typed.sort(function (a, b) { return b.n - a.n; });
      var tot = q[2].reduce(function (a, o) { return a + ((data[o[0]] || {}).total || 0); }, 0);
      var rows = q[2].map(function (o) { return { label: o[1], n: (data[o[0]] || {}).total || 0, old: o[2] }; }).filter(function (r) { return !r.old || r.n; }).sort(function (a, b) { return b.n - a.n; });
      return '<div class="res-sq"><div class="res-sq-title">' + escapeHtml(q[1]) + ' <span class="field-hint">(' + tot + ')</span></div>' + rows.map(function (r) {
        var pc = tot ? Math.round(r.n / tot * 100) : 0;
        return '<div class="res-sq-row"><span class="res-sq-label">' + escapeHtml(r.label) + '</span><span class="res-sq-bar"><i style="width:' + pc + '%"></i></span><span class="res-sq-n">' + r.n + (tot ? ' · ' + pc + '%' : '') + '</span></div>';
      }).join('') + (typed.length ? '<div class="res-sq-typed">"Other" answers: ' + typed.slice(0, 12).map(function (x) { return escapeHtml(x.t) + (x.n > 1 ? ' (' + x.n + ')' : ''); }).join(', ') + (typed.length > 12 ? ' and ' + (typed.length - 12) + ' more' : '') + '</div>' : '') + '</div>';
    }).join('') + '</div></div>';
  }
  // Emails left at the end of the survey (2026-11-27): "Want a discount code
  // sent to you?". Answers shown with each, a "code sent" tick, CSV download.
  function resLabel(kind, v) {
    if (!v) return '';
    if (v.indexOf('other:') === 0) return 'Other: ' + v.slice(6);
    var q = RES_SURVEY.filter(function (x) { return x[0] === kind; })[0];
    var o = q && q[2].filter(function (x) { return x[0] === v; })[0];
    return o ? o[1] : v;
  }
  function resLeadsHtml(L) {
    var head = '<div class="res-survey-head" style="margin-top:18px;"><b>Emails for a discount code</b>';
    if (!L) return '<div class="res-survey">' + head + '</div><div class="field-hint" style="margin:0;">Loading…</div></div>';
    if (L.ready === false) return '<div class="res-survey">' + head + '</div><div class="field-hint" style="margin:0;">Not set up yet: the resource_leads table is missing (run the SQL at the end of supabase/schema.sql). ' + escapeHtml(L.error || '') + '</div></div>';
    var rows = L.leads || [], sent = rows.filter(function (r) { return r.sent_at; }).length;
    head += '<span class="field-hint"> · ' + rows.length + ' left their email' + (rows.length ? ', ' + sent + ' sent a code' : '') + '</span>' +
      (rows.length ? ' <button type="button" class="btn btn-small" id="res-leads-csv">Download CSV</button>' : '') + '</div>';
    if (!rows.length) return '<div class="res-survey">' + head + '<div class="field-hint" style="margin:0;">None yet. People who answer the survey can leave their email to be sent a discount code; they show up here with their answers.</div></div>';
    return '<div class="res-survey">' + head + '<div class="students-table-wrap"><table class="students-table res-leads"><thead><tr><th>Email</th><th>Year</th><th>Preparing for</th><th>Found us via</th><th>Left on</th><th>Code sent</th></tr></thead><tbody>' +
      rows.map(function (r) {
        return '<tr><td><a href="mailto:' + escapeHtml(r.email) + '">' + escapeHtml(r.email) + '</a></td><td>' + escapeHtml(resLabel('sv_year', r.year)) + '</td><td>' + escapeHtml(resLabel('sv_gate', r.prep)) + '</td><td>' + escapeHtml(resLabel('sv_src', r.source)) + '</td>' +
          '<td>' + escapeHtml(fmtPostedOn(new Date(Date.parse(r.created_at) + 5.5 * 3600000).toISOString().slice(0, 10))) + '</td>' +
          '<td><label class="res-sent"><input type="checkbox" class="js-lead-sent" data-email="' + escapeHtml(r.email) + '"' + (r.sent_at ? ' checked' : '') + '> ' + (r.sent_at ? 'Sent' : 'Not yet') + '</label></td></tr>';
      }).join('') + '</tbody></table></div></div>';
  }
  function resLeadsCsv() {
    var rows = (state.resourceStats.leads || {}).leads || [];
    var q = function (v) { v = String(v == null ? '' : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var csv = ['Email,Year,Preparing for,Found us via,Left on (IST),Code sent'].concat(rows.map(function (r) {
      return [r.email, resLabel('sv_year', r.year), resLabel('sv_gate', r.prep), resLabel('sv_src', r.source), new Date(Date.parse(r.created_at) + 5.5 * 3600000).toISOString().slice(0, 16).replace('T', ' '), r.sent_at ? 'yes' : 'no'].map(q).join(',');
    })).join('\n');
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = 'taai-free-notes-emails.csv';
    document.body.appendChild(a); a.click(); a.remove();
  }
  // Downloads and plays across the whole page (2026-11-28, "downloads and
  // videos played and all the metrics"): totals, a daily chart, per subject,
  // and the most used items. Titles come from the Notes and Lectures lists.
  var RES_KINDS = [['note', 'PDF downloads', '#A78BFA'], ['play', 'Video plays', '#F87171'], ['slides', 'Slides downloads', '#60A5FA']];
  function resActionsHtml(d) {
    var A = d.actions || {}, z = { total: 0, d7: 0, d30: 0, today: 0 };
    ['notes', 'lectures'].forEach(function (t) { if (state.siteData.rows[t] === null && !state.siteData.loading[t]) setTimeout(function () { ensureSiteDataLoaded(t); }, 0); });
    var h = '<div class="res-survey"><div class="res-survey-head"><b>Downloads and plays</b></div>';
    h += '<div class="res-atable-wrap"><table class="students-table res-atable"><thead><tr><th></th><th>Today</th><th>7 days</th><th>30 days</th><th>All time</th></tr></thead><tbody>' +
      RES_KINDS.map(function (k) { var c = A[k[0]] || z; return '<tr><td><i class="res-dot" style="background:' + k[2] + '"></i>' + k[1] + '</td><td>' + c.today + '</td><td>' + c.d7 + '</td><td>' + c.d30 + '</td><td><b>' + c.total + '</b></td></tr>'; }).join('');
    var v = d.visits || z, all = function (key) { return RES_KINDS.reduce(function (s, k) { return s + ((A[k[0]] || z)[key] || 0); }, 0); };
    var per = function (key) { var n = v[key] || 0; return n ? (all(key) / n).toFixed(1) : '–'; };
    h += '<tr class="res-arow-sum"><td>Per visit</td><td>' + per('today') + '</td><td>' + per('d7') + '</td><td>' + per('d30') + '</td><td>' + per('total') + '</td></tr></tbody></table></div>';
    // daily stacked bars
    var days = d.actionsDaily || [], max = Math.max.apply(null, days.map(function (x) { return x.note + x.play + x.slides; }).concat([1]));
    h += '<div class="res-vbars res-abars" aria-label="Downloads and plays per day, last 30 days">' + days.map(function (x) {
      var t = x.note + x.play + x.slides;
      return '<span class="res-abar" style="height:' + Math.max(2, Math.round(t / max * 100)) + '%" title="' + escapeHtml(fmtPostedOn(x.day) + ': ' + x.note + ' PDF, ' + x.play + ' plays, ' + x.slides + ' slides') + '">' +
        RES_KINDS.map(function (k) { return x[k[0]] ? '<i style="flex:' + x[k[0]] + ';background:' + k[2] + '"></i>' : ''; }).join('') + '</span>';
    }).join('') + '</div><div class="res-alegend">' + RES_KINDS.map(function (k) { return '<span><i class="res-dot" style="background:' + k[2] + '"></i>' + k[1] + '</span>'; }).join('') + '<span class="field-hint" style="margin:0;">per day, last 30 days</span></div>';
    // items with titles
    var rows = [], items = d.items || {};
    [['notes', state.siteData.rows.notes], ['lectures', state.siteData.rows.lectures]].forEach(function (p) {
      (p[1] || []).forEach(function (r) {
        var it = items[String(r.id).toLowerCase()] || {};
        var kinds = p[0] === 'notes' ? ['note'] : ['play', 'slides'];
        var tot = 0, w = 0; kinds.forEach(function (k) { tot += (it[k] || z).total; w += (it[k] || z).d7; });
        rows.push({ title: r.title || '(untitled)', subject: r.subject, type: p[0] === 'notes' ? 'PDF note' : (r.section === 'practice' ? 'Practice video' : 'Lecture'), it: it, kinds: kinds, total: tot, d7: w });
      });
    });
    if (!state.siteData.rows.notes || !state.siteData.rows.lectures) return h + '<div class="field-hint">Loading titles…</div></div>';
    // per subject
    var subj = {};
    rows.forEach(function (r) { var s = subj[r.subject] = subj[r.subject] || { note: 0, play: 0, slides: 0, items: 0 }; s.items++; r.kinds.forEach(function (k) { s[k] += (r.it[k] || z).total; }); });
    var sk = Object.keys(subj).sort(function (a, b) { var A2 = subj[a], B2 = subj[b]; return (B2.note + B2.play + B2.slides) - (A2.note + A2.play + A2.slides); });
    h += '<div class="res-survey-head" style="margin-top:18px;"><b>By subject</b><span class="field-hint"> · all time</span></div><div class="res-atable-wrap"><table class="students-table res-atable"><thead><tr><th>Subject</th><th>Items</th><th>PDF</th><th>Plays</th><th>Slides</th><th>Total</th></tr></thead><tbody>' +
      sk.map(function (k) { var s = subj[k]; return '<tr><td>' + escapeHtml(subjectLabel(k)) + '</td><td>' + s.items + '</td><td>' + s.note + '</td><td>' + s.play + '</td><td>' + s.slides + '</td><td><b>' + (s.note + s.play + s.slides) + '</b></td></tr>'; }).join('') + '</tbody></table></div>';
    // all items, most used first
    rows.sort(function (a, b) { return b.total - a.total || b.d7 - a.d7; });
    var shown = state.resourceStats.showAllItems ? rows : rows.slice(0, 10);
    h += '<div class="res-survey-head" style="margin-top:18px;"><b>Most used</b><span class="field-hint"> · ' + (function (n) { return n ? n + ' of ' + rows.length + ' items not used yet' : 'all ' + rows.length + ' items used at least once'; })(rows.filter(function (r) { return !r.total; }).length) + '</span></div><div class="res-atable-wrap"><table class="students-table res-atable res-aitems"><thead><tr><th>Item</th><th>Subject</th><th>7 days</th><th>All time</th></tr></thead><tbody>' +
      shown.map(function (r) {
        var bits = r.kinds.map(function (k) { var c = (r.it[k] || z).total; return c ? c + ' ' + (k === 'note' ? 'download' : k === 'play' ? 'play' : 'slides download') + (c === 1 ? '' : 's') : ''; }).filter(Boolean).join(', ');
        return '<tr><td><b>' + escapeHtml(r.title) + '</b><span class="field-hint" style="display:block;margin:0;">' + escapeHtml(r.type) + (bits ? ' · ' + escapeHtml(bits) : '') + '</span></td><td>' + escapeHtml(subjectLabel(r.subject)) + '</td><td>' + r.d7 + '</td><td><b>' + r.total + '</b></td></tr>';
      }).join('') + '</tbody></table></div>' +
      (rows.length > 10 ? '<button type="button" class="btn btn-small" id="res-items-all" style="margin-top:10px;">' + (state.resourceStats.showAllItems ? 'Show top 10' : 'Show all ' + rows.length) + '</button>' : '');
    return h + '</div>';
  }

  // Visits summary shown above Notes and Lectures.
  function renderResourceStatsPanel() {
    var rs = state.resourceStats;
    var refresh = '<button type="button" class="btn btn-small" id="res-stats-refresh"' + (rs.loading ? ' disabled' : '') + '>' + (rs.loading ? 'Loading…' : 'Refresh') + '</button>';
    var body;
    if (rs.error) body = '<div class="msg msg-error">' + escapeHtml(rs.error) + '</div>';
    else if (!rs.data) body = '<div class="field-hint" style="margin:0;">Loading counts…</div>';
    else if (rs.data.ready === false) body = '<div class="field-hint" style="margin:0;">Counting isn\'t set up yet (the resource_stats table is missing). ' + escapeHtml(rs.data.error || '') + '</div>';
    else {
      var v = rs.data.visits;
      var nv = rs.data.newVisitors || { total: 0, d7: 0, d30: 0, today: 0 };
      var max = Math.max.apply(null, v.daily.map(function (d) { return d.count; }).concat([1]));
      var bars = v.daily.map(function (d) {
        var f = Math.min(d.fresh || 0, d.count);
        return '<span class="res-vbar" style="height:' + Math.max(2, Math.round(d.count / max * 100)) + '%" title="' + escapeHtml(fmtPostedOn(d.day) + ': ' + d.count + ' visit' + (d.count === 1 ? '' : 's') + ', ' + f + ' new') + '">' +
          (f ? '<span class="res-vbar-new" style="height:' + Math.round(f / Math.max(d.count, 1) * 100) + '%"></span>' : '') + '</span>';
      }).join('');
      var stat = function (n, f, label) { return '<div class="res-vstat"><b>' + n.toLocaleString('en-IN') + '</b><span>' + label + '</span><em>' + f.toLocaleString('en-IN') + ' new</em></div>'; };
      body = '<div class="res-vstats">' + stat(v.today, nv.today, 'visits today') + stat(v.d7, nv.d7, 'last 7 days') + stat(v.d30, nv.d30, 'last 30 days') + stat(v.total, nv.total, 'all time') + '</div>' +
        '<div class="res-vbars" aria-label="Visits per day, last 30 days">' + bars + '</div>' +
        '<div class="field-hint" style="margin:6px 0 0;">Visits per day, last 30 days; the brighter part of each bar is new visitors. A visit counts once per browser tab; a new visitor is a browser opening the page for the first time (a new phone, another browser or cleared site data counts again). Downloads and plays count once per item per 10 minutes.' + (rs.data.firstDay ? ' Counting started ' + escapeHtml(fmtPostedOn(rs.data.firstDay)) + '.' : '') + '</div>';
      body += resActionsHtml(rs.data);
    }
    if (rs.data && rs.data.ready !== false) body += resSurveyHtml(rs.data.survey || {}) + resLeadsHtml(rs.leads);
    return '<section class="pricing-group res-stats-panel"><div class="res-section-head"><div class="pricing-group-heading">Resources page: visits, downloads and plays</div>' + refresh + '</div>' + body + '</section>';
  }

  // "12 downloads · 3 this week" line on a note/lecture card.
  function resourceCountsHtml(type, id) {
    var d = state.resourceStats.data;
    if (!d || d.ready === false) return '';
    var it = (d.items || {})[String(id || '').toLowerCase()] || {};
    var part = function (k, noun) {
      var c = it[k] || { total: 0, d7: 0 };
      return '<span><b>' + c.total + '</b> ' + noun + (c.total === 1 ? '' : 's') + (c.d7 ? ' · ' + c.d7 + ' this week' : '') + '</span>';
    };
    var parts = type === 'notes' ? [part('note', 'download')] : [part('play', 'play'), part('slides', 'slides download')];
    return '<div class="res-counts">' + parts.join('') + '</div>';
  }

  function loadLmsSync(runNow) {
    var ls = state.lmsSync;
    if (runNow) ls.checking = true; else ls.loading = true;
    ls.error = null;
    render();
    api('/lms-price-check', runNow ? { method: 'POST' } : {}).then(function (data) {
      ls.data = data;
      ls.loading = false;
      ls.checking = false;
      // A check can change prices; reload the cards so they show it.
      if (runNow && data.sync && data.sync.summary && data.sync.summary.applied) loadSiteData('pricing');
      else render();
    }).catch(function (err) {
      ls.loading = false;
      ls.checking = false;
      ls.error = err.message;
      render();
    });
  }

  function fmtRupee(n) { return n == null ? '—' : '₹' + Number(n).toLocaleString('en-IN'); }
  function fmtAgo(iso) {
    if (!iso) return 'never';
    var mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return mins + ' min ago';
    var h = Math.round(mins / 60);
    if (h < 48) return h + ' h ago';
    return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  }

  function renderLmsSyncPanel() {
    var ls = state.lmsSync;
    var d = ls.data;
    var btn = '<button class="btn btn-secondary btn-sm" id="lms-check-now"' + (ls.checking ? ' disabled' : '') + '>' + (ls.checking ? 'Checking…' : 'Check LMS now') + '</button>';
    var head = '<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">' +
      '<div style="font-weight:600;">LMS price sync</div>' + btn + '</div>' +
      '<div class="field-hint" style="margin:6px 0 10px;">Every 15 minutes the site checks each course\'s price on learn.taai.live. When the LMS price changes, the site\'s price follows. A price you set here stays until the LMS price changes again. Once a course\'s discount deadline has passed, the price you set here is final: LMS changes are shown but not applied (clear the deadline, or set a new one, to follow the LMS again).</div>';
    var body;
    if (ls.error) body = '<div class="msg msg-error">' + escapeHtml(ls.error) + '</div>';
    else if (!d) body = '<div class="field-hint">Loading…</div>';
    else if (!d.available) body = '<div class="msg msg-error">Not set up yet: the lms_price_sync tables need to be created in Supabase (see the end of supabase/schema.sql).</div>';
    else {
      var pricing = state.siteData.rows.pricing || [];
      var nameOf = {}, siteOf = {};
      pricing.forEach(function (r) { nameOf[r.id] = r.name; siteOf[r.id] = r.price; });
      var lines = ['<div class="field-hint">Last checked: ' + escapeHtml(fmtAgo(d.lastRun && d.lastRun.checked_at)) + (d.lastRun && d.lastRun.note ? ' (' + escapeHtml(d.lastRun.note) + ')' : '') + '</div>'];
      var deadlineOf = {};
      pricing.forEach(function (r) { deadlineOf[r.id] = r.discount_deadline; });
      var todayStr = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10); // IST
      var postDiscount = function (id) { return !!deadlineOf[id] && todayStr > String(deadlineOf[id]).slice(0, 10); };
      var allDiffs = (d.courses || []).filter(function (c) { return c.lms_price != null && siteOf[c.id] != null && c.lms_price !== siteOf[c.id]; });
      var kept = allDiffs.filter(function (c) { return postDiscount(c.id); });
      var diffs = allDiffs.filter(function (c) { return !postDiscount(c.id); });
      if (kept.length) {
        lines.push('<div style="margin-top:8px;font-size:13px;">Discount period over, site price kept (the LMS hasn\'t been updated to match yet):</div><ul style="margin:4px 0 0 18px;font-size:13px;">' +
          kept.map(function (c) { return '<li>' + escapeHtml(nameOf[c.id] || c.id) + ': site ' + fmtRupee(siteOf[c.id]) + ', LMS ' + fmtRupee(c.lms_price) + '</li>'; }).join('') + '</ul>');
      }
      if (diffs.length) {
        lines.push('<div style="margin-top:8px;font-size:13px;">Different from the LMS right now (left as is; they\'ll follow the next LMS change, or edit them below):</div><ul style="margin:4px 0 0 18px;font-size:13px;">' +
          diffs.map(function (c) { return '<li>' + escapeHtml(nameOf[c.id] || c.id) + ': site ' + fmtRupee(siteOf[c.id]) + ', LMS ' + fmtRupee(c.lms_price) + '</li>'; }).join('') + '</ul>');
      }
      var held = (d.courses || []).filter(function (c) { return c.status === 'held'; });
      if (held.length) {
        lines.push('<div class="msg msg-error" style="margin-top:8px;">' + held.map(function (c) { return escapeHtml((nameOf[c.id] || c.id) + ': ' + (c.note || 'held')); }).join('<br>') + '</div>');
      }
      var unavailable = (d.courses || []).filter(function (c) { return c.status === 'unavailable'; });
      if (unavailable.length) {
        lines.push('<div class="field-hint" style="margin-top:8px;">Not readable on the LMS (private or not found): ' + unavailable.map(function (c) { return escapeHtml(nameOf[c.id] || c.id); }).join(', ') + '</div>');
      }
      if (d.log && d.log.length) {
        lines.push('<div style="margin-top:10px;font-size:13px;font-weight:600;">Recent LMS price changes</div><ul style="margin:4px 0 0 18px;font-size:13px;">' +
          d.log.slice(0, 8).map(function (e) {
            var what = e.status === 'applied' ? 'site updated ' + fmtRupee(e.site_old) + ' → ' + fmtRupee(e.site_new)
              : e.status === 'matched' ? 'site already matched'
              : e.status === 'held' ? 'not applied (check it)'
              : e.status === 'kept' ? 'site price kept (discount period over)'
              : 'not applied';
            return '<li>' + escapeHtml((e.course_name || e.course_id) + ': LMS ' + fmtRupee(e.lms_old) + ' → ' + fmtRupee(e.lms_new) + ', ' + what + ' · ' + fmtAgo(e.created_at)) + '</li>';
          }).join('') + '</ul>');
      }
      body = lines.join('');
    }
    return '<div class="pricing-group" style="border:1px solid var(--line);border-radius:12px;padding:14px 16px;margin-bottom:18px;">' + head + body + '</div>';
  }

  // ── Site settings (a 5th, non-list sub-tab — see the state comment
  // above) ────────────────────────────────────────────────────────────
  // Currently just one toggle (hide the homepage's financial-assistance
  // CTA card), but built as {row-fetch, single PUT} rather than a
  // one-off special case, so a second toggle later is just another
  // field on the same row + another switch in renderSiteSettingsPanel().

  function loadSiteSettings() {
    var ss = state.siteSettings;
    ss.loading = true;
    ss.error = null;
    render();
    api('/site-settings').then(function (data) {
      ss.hideFinancialAssistance = !!(data.row && data.row.hide_financial_assistance);
      ss.clubBannerOn = !!(data.row && data.row.club_banner_on);
      ss.clubBannerReady = !!(data.row && 'club_banner_on' in data.row);
      ss.scheduleRunout = data.scheduleRunout || [];
      ss.miniFlt = (data.row && data.row.mini_flt) || MINI_FLT_DEFAULT;
      ss.topStrip = (data.row && data.row.top_strip) || TOP_STRIP_DEFAULT;
      ss.loaded = true;
      ss.loading = false;
      render();
    }).catch(function (err) {
      ss.loading = false;
      ss.error = err.message;
      render();
    });
  }

  // Optimistic: flips the switch immediately, reverts it if the save
  // actually fails — the same instant-feeling toggle UX as a native
  // settings page, rather than making the admin wait on a round-trip to
  // see the switch move.
  function saveSiteSettingsToggle(field, value) {
    var ss = state.siteSettings;
    var prev = ss[field];
    ss[field] = value;
    ss.saving = true;
    ss.error = null;
    render();
    var payload = {};
    var COLUMNS = { hideFinancialAssistance: 'hide_financial_assistance', clubBannerOn: 'club_banner_on' };
    payload[COLUMNS[field] || field] = value;
    api('/site-settings', { method: 'PUT', body: JSON.stringify(payload) }).then(function (data) {
      ss.hideFinancialAssistance = !!(data.row && data.row.hide_financial_assistance);
      ss.clubBannerOn = !!(data.row && data.row.club_banner_on);
      ss.saving = false;
      render();
    }).catch(function (err) {
      ss[field] = prev;
      ss.saving = false;
      ss.error = err.message;
      render();
    });
  }

  // "No more schedule coming" for one batch: stores that batch's current last
  // schedule date (or clears it), then re-reads the panel so the status updates.
  function saveScheduleRunoutOff(batch, lastDate, on) {
    var ss = state.siteSettings;
    var payload = { schedule_reminder_off: {} };
    payload.schedule_reminder_off[batch] = on ? lastDate : null;
    ss.runoutSaving = batch; ss.error = null;
    render();
    api('/site-settings', { method: 'PUT', body: JSON.stringify(payload) }).then(function () {
      return api('/site-settings');
    }).then(function (data) {
      ss.scheduleRunout = data.scheduleRunout || [];
      ss.runoutSaving = null;
      render();
    }).catch(function (err) {
      ss.runoutSaving = null; ss.error = err.message;
      render();
    });
  }

  function scheduleRunoutHtml() {
    var ss = state.siteSettings;
    var list = ss.scheduleRunout || [];
    if (!list.length) return '';
    var fmt = function (d) { return new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }); };
    var addDays = function (d, n) { var t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
    var rows = list.map(function (b) {
      if (!b.lastDate) return '';
      var left = b.daysLeft;
      var leftText = left > 1 ? left + ' days left' : left === 1 ? 'ends tomorrow' : left === 0 ? 'ends today' : 'ran out ' + (-left) + ' day' + (left === -1 ? '' : 's') + ' ago';
      var status = b.off ? 'Reminders off: marked "no more schedule coming".'
        : left <= 5 ? 'Reminding @team and @owner every day until the next schedule is loaded.'
        : 'Reminders start on ' + fmt(addDays(b.lastDate, -5)) + ' (5 days before it runs out).';
      var id = 'runout-off-' + b.batch;
      return '<div class="site-setting-row">' +
        '<div class="site-setting-info">' +
          '<div class="site-setting-title">' + escapeHtml(b.label) + ': no more schedule coming</div>' +
          '<div class="field-hint">Last scheduled day: ' + escapeHtml(fmt(b.lastDate)) + ' (' + escapeHtml(leftText) + '). ' + escapeHtml(status) + '</div>' +
        '</div>' +
        '<label class="site-setting-switch' + (ss.runoutSaving === b.batch ? ' is-saving' : '') + '" for="' + id + '">' +
          '<input type="checkbox" id="' + id + '" data-runout-batch="' + escapeHtml(b.batch) + '" data-runout-last="' + escapeHtml(b.lastDate) + '"' + (b.off ? ' checked' : '') + (ss.runoutSaving ? ' disabled' : '') + '>' +
          '<span class="site-setting-switch-track"></span>' +
        '</label>' +
      '</div>';
    }).join('');
    return '<h3 style="margin:28px 0 6px;font-size:16px;">Schedule run-out reminders</h3>' +
      '<div class="field-hint" style="margin-bottom:10px;">From 5 days before a batch\'s loaded schedule ends, a daily Discord post tags @team and @owner. Switch a batch on below if no more schedule will be uploaded for it. Loading a newer schedule turns its reminders back on by itself.</div>' +
      rows;
  }

  // Shared by both places a Site data sub-tab can become the active one
  // (the top-level "site-data" tab click, and clicking a sub-tab button
  // itself) — dispatches to whichever loader this type actually needs,
  // and reports back whether a load was kicked off (so the caller knows
  // whether to skip its own render(), since the loader already renders).
  function ensureSiteDataLoaded(type) {
    if (type === 'settings') {
      if (state.siteSettings.loaded || state.siteSettings.loading) return false;
      loadSiteSettings();
      return true;
    }
    if (type === 'pricing' && !state.lmsSync.data && !state.lmsSync.loading) loadLmsSync(false);
    if ((type === 'notes' || type === 'lectures') && !state.resourceStats.data && !state.resourceStats.loading) loadResourceStats();
    if (state.siteData.rows[type] !== null) return false;
    loadSiteData(type);
    return true;
  }

  // "+ New note" / "+ New lecture" in the section bar (none for Pricing,
  // Settings, or while a form is open).
  function siteDataNewButtonHtml() {
    var sd = state.siteData, type = sd.subTab;
    var editingThis = sd.editing && sd.editing.type === type ? sd.editing.row : null;
    if (editingThis || type === 'pricing' || type === 'settings') return '';
    return '<button class="btn btn-primary" id="sitedata-new">' + SITE_DATA_NEW_LABEL[type] + '</button>';
  }
  function renderSiteDataTabs() {
    var html = Object.keys(SITE_DATA_RESOURCES).filter(function (type) { return canSection(SITE_SUB_NEEDS[type]); }).map(function (type) {
      var cfg = SITE_DATA_RESOURCES[type];
      var active = state.siteData.subTab === type;
      var rows = state.siteData.rows[type];
      var countLabel = rows ? ' <span class="tab-count">' + rows.length + '</span>' : '';
      return '<button class="tab-btn' + (active ? ' active' : '') + '" data-sitetab="' + type + '">' + cfg.label + countLabel + '</button>';
    }).join('');
 var settingsActive = state.siteData.subTab === 'settings';
    if (canSection('settings')) html += '<button class="tab-btn' + (settingsActive ? ' active' : '') + '" data-sitetab="settings">Settings</button>';
    return html;
  }

  // Mirrors the real threshold gate-da-courses.html's own COMBOS.map()
  // uses (getsOwnRow = c.comingSoon && COMBOS.length > 3) — kept in sync
  // by hand, same "can't share a constant across this boundary" tradeoff
  // already accepted elsewhere in this codebase (e.g. SITE_DATA_SUBJECT_IDS
  // vs notes-data.json). Purely informational here — reordering the cards
  // themselves is handled separately (see the drag-and-drop block below),
  // and IS live now, but the row-count threshold that decides whether the
  // featured card gets its own row is still a fixed number gate-da-
  // courses.html computes itself, not something this order controls.
  var COMBO_OWN_ROW_THRESHOLD = 3;

  function renderSiteDataList(type) {
    var sd = state.siteData;
    if (sd.loading[type]) return '<div class="field-hint">Loading…</div>';
    if (sd.error[type]) return '<div class="msg msg-error">' + escapeHtml(sd.error[type]) + '</div>';
    var rows = sd.rows[type];
    if (!rows || !rows.length) {
      return type === 'pricing'
        ? '<div class="empty">No pricing rows yet: these are added directly (with their matching course card), not through this page.</div>'
        : '<div class="empty">No rows yet. Click "+ New' + (type === 'notes' ? ' note' : ' lecture') + '" above to add one.</div>';
    }
    return type === 'pricing' ? renderLmsSyncPanel() + renderPricingGroups(rows) : renderResourceStatsPanel() + renderResourceSections(type, rows);
  }

  // Notes and Lectures as cards, one section per subject in the same order as the
  // Resources page's tabs (2026-10-22, was a flat table). Each section has its own
  // "+ Add" that opens the form with that subject already picked. Subjects with
  // nothing yet are listed at the end as quick-add chips instead of empty boxes.
  function ytId(url) {
    var m = String(url || '').match(/(?:v=|youtu\.be\/|embed\/|shorts\/)([\w-]{11})/);
    return m ? m[1] : null;
  }
  function fmtPostedOn(d) {
    if (!d) return '';
    var dt = new Date(String(d).slice(0, 10) + 'T00:00:00');
    return isNaN(dt) ? String(d) : dt.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  }
  function resourceCardHtml(type, r) {
    var actions = '<div class="pricing-card-actions">' + siteDataRowActionsHtml(type, r.id) + '</div>';
    var date = r.posted_on ? '<div class="res-card-date">' + escapeHtml(fmtPostedOn(r.posted_on)) + (r.show_date === false ? ' <span class="res-date-hidden">hidden on site</span>' : '') + '</div>' : '';
    if (type === 'lectures') {
      var vid = ytId(r.youtube_url);
      var thumb = vid
        ? '<a class="res-thumb" href="' + escapeHtml(r.youtube_url) + '" target="_blank" rel="noopener" title="Open on YouTube"><img src="https://i.ytimg.com/vi/' + vid + '/mqdefault.jpg" alt="" loading="lazy"><span class="res-play">▶</span></a>'
        : '<div class="res-thumb res-thumb-missing">' + (r.youtube_url ? 'Not a YouTube link' : 'No video link') + '</div>';
      var links = [];
      if (r.youtube_url) links.push('<a href="' + escapeHtml(r.youtube_url) + '" target="_blank" rel="noopener">Video ↗</a>');
      if (r.slides_url) links.push('<a href="' + escapeHtml(r.slides_url) + '" target="_blank" rel="noopener">Slides ↗</a>');
      else links.push('<span class="res-missing">No slides</span>');
      return '<div class="pricing-card res-card">' + thumb +
        '<div class="res-card-body">' +
          (r.section === 'practice' ? '<div class="res-kicker">Practice</div>' : r.lecture_number != null && r.lecture_number !== '' ? '<div class="res-kicker">Lecture ' + escapeHtml(r.lecture_number) + '</div>' : '') +
          '<div class="pricing-card-name">' + escapeHtml(r.title || '(untitled)') + '</div>' + date +
          '<div class="res-links">' + links.join('') + '</div>' + resourceCountsHtml(type, r.id) +
        '</div>' + actions + '</div>';
    }
    return '<div class="pricing-card res-card">' +
      '<div class="res-card-body">' +
        '<div class="res-kicker">PDF note</div>' +
        '<div class="pricing-card-name">' + escapeHtml(r.title || '(untitled)') + '</div>' +
        (r.description ? '<div class="res-desc">' + escapeHtml(r.description) + '</div>' : '') + date +
        '<div class="res-links">' + (r.file_url ? '<a href="' + escapeHtml(r.file_url) + '" target="_blank" rel="noopener">Open PDF ↗</a>' : '<span class="res-missing">No file link</span>') + '</div>' + resourceCountsHtml(type, r.id) +
      '</div>' + actions + '</div>';
  }
  function renderResourceSections(type, rows) {
    var bySubject = {};
    rows.forEach(function (r) { (bySubject[r.subject] = bySubject[r.subject] || []).push(r); });
    var order = SITE_SUBJECT_OPTIONS.map(function (o) { return o.id; });
    Object.keys(bySubject).forEach(function (k) { if (order.indexOf(k) < 0) order.push(k); });
    var noun = type === 'notes' ? 'note' : 'lecture';
    var sortRows = function (list) {
      return list.slice().sort(function (a, b) {
        if (type === 'lectures') {
          var an = Number(a.lecture_number), bn = Number(b.lecture_number);
          if (!isNaN(an) && !isNaN(bn) && an !== bn) return an - bn;
        }
        return String(b.posted_on || '').localeCompare(String(a.posted_on || ''));
      });
    };
    var sections = order.filter(function (id) { return bySubject[id]; }).map(function (id) {
      var list = sortRows(bySubject[id]);
      return '<section class="pricing-group res-section">' +
        '<div class="res-section-head"><div class="pricing-group-heading">' + escapeHtml(subjectLabel(id)) +
          ' <span class="field-hint" style="margin:0;font-weight:500;">' + list.length + ' ' + noun + (list.length === 1 ? '' : 's') + '</span></div>' +
          '<button type="button" class="btn btn-small js-res-add" data-subject="' + escapeHtml(id) + '">+ Add ' + noun + '</button></div>' +
        '<div class="pricing-cards res-cards">' + list.map(function (r) { return resourceCardHtml(type, r); }).join('') + '</div>' +
      '</section>';
    }).join('');
    var empty = SITE_SUBJECT_OPTIONS.filter(function (o) { return !bySubject[o.id]; });
    var emptyHtml = empty.length
      ? '<div class="res-empty"><span class="field-hint" style="margin:0;">No ' + noun + 's yet:</span>' +
        empty.map(function (o) { return '<button type="button" class="res-empty-chip js-res-add" data-subject="' + escapeHtml(o.id) + '">+ ' + escapeHtml(o.label) + '</button>'; }).join('') + '</div>'
      : '';
    return sections + emptyHtml;
  }

  // Edit/Delete — shared by every plain sitedata-table row (Notes,
  // Lectures) and, minus Delete, every pricing card too, so Edit's own
  // markup never drifts between the two layouts.
  //
  // showDelete defaults true for Notes/Lectures, but pricing cards
  // always pass false — removed on direct request, after it became
  // clear Delete here was actively misleading: only a course's ORDER is
  // wired to the live page, not its existence, so deleting a site_pricing
  // row never actually takes a course off taai.live — the card keeps
  // rendering from its own hardcoded entry in gate-da-courses.html
  // regardless, just demoted to the end of its group once it has no
  // display_order left to sort by. An admin clicking Delete expecting
  // to remove a course would get exactly that wrong impression, with
  // no error to catch it. Actually removing a course is still a code
  // change (deleting its COMBOS/INDIVIDUAL entry), not a /team action —
  // see CLAUDE.md's "Site data corner" section.
  function siteDataRowActionsHtml(type, id, showDelete) {
    var deleteHtml = showDelete === false ? '' : ' <button class="btn btn-small btn-danger js-sitedata-delete" data-sitetype="' + type + '" data-id="' + escapeHtml(id) + '">Delete</button>';
    return '<button class="btn btn-small js-sitedata-edit" data-sitetype="' + type + '" data-id="' + escapeHtml(id) + '">Edit</button>' + deleteHtml;
  }

  // One course as a scannable card — name/status up top, the price
  // that's actually the point front and center, then only whichever
  // dates/labels are actually set (no "—" placeholders for a non-
  // technical admin to puzzle over). Built to replace the old flat
  // 9-column table, which needed horizontal scroll and showed mostly
  // dashes for any course without every field filled in.
  //
  // dragGroup/draggable: whole-card mouse drag-and-drop reordering (see
  // bindPricingCardDrag below), replacing the old ▲/▼ buttons on request
  // ("the reordering should be done by dragging with mouse and not
  // buttons") — dragGroup scopes a drag to its own group ('combo' or
  // 'individual', matching renderPricingGroups' own split) so a card
  // can never be dropped into the wrong section; draggable is false for
  // a lone card in a group of 1, where there's nothing to reorder against.
  function pricingCardHtml(row, dragGroup, draggable) {
    // Deliberately "link set" / "no link set", not "Live"/"Coming Soon"
    // — corrected 2026-09-23 alongside the live cutover, since /team has
    // no way to know from this field alone whether a course is actually
    // purchasable. enroll_url only OVERRIDES the live page's Enrol Now
    // button destination; leaving it blank falls back to that course's
    // own built-in link in code, which may well already be live — it
    // does NOT mean "Coming Soon" the way the old label implied. The
    // 2028 preview card reads "No enrol link set" here too, correctly,
    // but is only actually gated to Coming Soon by its own comingSoon
    // flag in code, not by this field.
    var statusHtml = row.enroll_url
      ? '<span class="pricing-status pricing-status-live">● Enrol link set</span>'
      : '<span class="pricing-status pricing-status-soon">No enrol link set</span>';
    var soldOutHtml = row.sold_out_date
      ? '<div class="pricing-soldout-note">🔒 Sold-out cutover: ' + escapeHtml(row.sold_out_date) + ' <span class="field-hint" style="margin:0;">(live on taai.live)</span></div>'
      : '';
    var priceHtml = row.price != null
      ? '<span class="pricing-card-price-main">₹' + escapeHtml(row.price) + '</span>' + (row.price_old != null ? '<span class="pricing-card-price-old">₹' + escapeHtml(row.price_old) + '</span>' : '')
      : '<span class="pricing-card-price-none">No price set</span>';
    var discountHtml = row.discount ? '<span class="pricing-card-discount">' + escapeHtml(/^\d+(\.\d+)?$/.test(String(row.discount).trim()) ? row.discount + '% off' : row.discount) + (row.discount_reason ? ' · ' + escapeHtml(row.discount_reason) : '') + '</span>' : '';
    var metaRows = [];
    if (row.validity) metaRows.push('<div><b>Valid until</b> ' + escapeHtml(row.validity) + '</div>');
    if (row.discount_deadline) metaRows.push('<div><b>Discount ends</b> ' + escapeHtml(row.discount_deadline) + '</div>');
    var metaHtml = metaRows.length ? '<div class="pricing-card-meta">' + metaRows.join('') + '</div>' : '';
    var dragAttrs = draggable
      ? ' draggable="true" data-drag-id="' + escapeHtml(row.id) + '" data-drag-group="' + dragGroup + '"'
      : '';
    var dragHandleHtml = draggable ? '<div class="pricing-card-drag-handle" title="Drag to reorder">⠿</div>' : '';
    return (
      '<div class="pricing-card' + (draggable ? ' pricing-card--draggable' : '') + '"' + dragAttrs + '>' +
        dragHandleHtml +
        '<div class="pricing-card-head">' +
          '<div><div class="pricing-card-name">' + escapeHtml(row.name || row.id) + '</div><div class="pricing-card-id">' + escapeHtml(row.id) + '</div></div>' +
          statusHtml +
        '</div>' +
        '<div class="pricing-card-price">' + priceHtml + '</div>' +
        discountHtml +
        metaHtml +
        soldOutHtml +
        '<div class="pricing-card-actions">' + siteDataRowActionsHtml('pricing', row.id, false) + '</div>' +
      '</div>'
    );
  }

  // Three genuinely separate groups — "Bundled courses" (combo),
  // "Individual courses" (individual subjects only), "Test series" — each
  // with its own drag-reorder order space. Test series used to share the
  // "Individual courses" group/order with real subjects; split out on
  // direct correction ("test series is separate") — a test-series plan
  // isn't a subject course, so it shouldn't compete for position against
  // them, or be silently renumbered whenever a subject card moves.
  function renderPricingGroups(rows) {
    var comboRows = rows.filter(function (r) { return r.type === 'combo'; });
    var individualRows = rows.filter(function (r) { return r.type === 'individual'; });
    var testSeriesRows = rows.filter(function (r) { return r.type === 'test-series'; });

    var comboHintHtml = '';
    if (comboRows.length) {
      var ownRow = comboRows.length > COMBO_OWN_ROW_THRESHOLD;
      comboHintHtml = '<div class="pricing-group-hint">' +
        (ownRow
          ? 'On the live page, the featured bundle currently gets its own full-width row above the rest (4+ bundled courses).'
          : 'On the live page, the featured bundle currently sits in the plain grid with the others (3 or fewer bundled courses).') +
        (comboRows.length > 1 ? ' Drag a card by its ⠿ handle to reorder: this order is live on taai.live.' : '') +
        '</div>';
    }
    var individualHintHtml = individualRows.length > 1
      ? '<div class="pricing-group-hint">Drag a card by its ⠿ handle to reorder: this order is live on taai.live.</div>'
      : '';
    var testSeriesHintHtml = testSeriesRows.length > 1
      ? '<div class="pricing-group-hint">Drag a card by its ⠿ handle to reorder: admin-only preview for now, the test series page doesn\'t read this order yet.</div>'
      : '';

    // dragGroup is a plain string key ('combo'/'individual'/'test-series')
    // scoping a drag to its own section (see pricingCardHtml/
    // bindPricingCardDrag) — a card can never be dropped into another
    // group.
    function groupHtml(title, groupRows, hintHtml, dragGroup) {
      if (!groupRows.length) return '';
      var draggable = groupRows.length > 1;
      return (
        '<div class="pricing-group">' +
          '<div class="pricing-group-heading">' + escapeHtml(title) + ' <span class="pricing-group-count">(' + groupRows.length + ')</span></div>' +
          hintHtml +
          '<div class="pricing-cards" data-drag-group="' + dragGroup + '">' + groupRows.map(function (r) { return pricingCardHtml(r, dragGroup, draggable); }).join('') + '</div>' +
        '</div>'
      );
    }

    return (
      groupHtml('Bundled courses', comboRows, comboHintHtml, 'combo') +
      groupHtml('Individual courses', individualRows, individualHintHtml, 'individual') +
      groupHtml('Test series', testSeriesRows, testSeriesHintHtml, 'test-series')
    );
  }

  // Plain click-to-sort-free table — still used for Notes/Lectures,
  // which are short enough (few columns, no grouping/status logic
  // needed) that the card treatment above would be overkill.
  function renderSiteDataTable(type, rows) {
    var cfg = SITE_DATA_RESOURCES[type];
    var headerHtml = cfg.columns.map(function (col) { return '<th>' + escapeHtml(col.label) + '</th>'; }).join('') + '<th></th>';
    var rowsHtml = rows.map(function (r) {
      var cellsHtml = cfg.columns.map(function (col) {
        var val = col.format ? col.format(r) : (r[col.name] == null ? '—' : r[col.name]);
        return '<td>' + escapeHtml(val) + '</td>';
      }).join('');
      var id = r[cfg.idKey];
      return '<tr>' + cellsHtml + '<td style="white-space:nowrap;">' + siteDataRowActionsHtml(type, id) + '</td></tr>';
    }).join('');
    return '<div class="students-table-wrap"><table class="students-table sitedata-table"><thead><tr>' + headerHtml + '</tr></thead><tbody>' + rowsHtml + '</tbody></table></div>';
  }

  function siteDataFieldHtml(field, row, isEdit) {
    var value = row[field.name] == null ? '' : row[field.name];
    if (value === true) value = 'yes'; else if (value === false) value = 'no';
    if (value === '' && field.defaultValue != null) value = field.defaultValue;
    var disabled = (isEdit && field.lockedOnEdit) ? ' disabled' : '';
    var required = field.required ? ' required' : '';
    var inputHtml;
    if (field.type === 'select') {
      var optionHtml = function (opt) {
        return '<option value="' + escapeHtml(opt.id) + '"' + (opt.id === value ? ' selected' : '') + '>' + escapeHtml(opt.label) + '</option>';
      };
      var options;
      if (field.optionGroups) {
        // Grouped <optgroup>s (e.g. site_pricing's ID field — Bundled
        // courses / Individual courses / Test series) instead of one
        // flat list, so the dropdown itself communicates the same
        // combo-vs-individual split the rest of this page draws. A
        // blank leading placeholder forces an explicit real choice for
        // a brand-new row (newRow's own id starts '') rather than
        // silently defaulting to the first real option.
        options = (!isEdit ? '<option value="" disabled' + (value ? '' : ' selected') + '>Choose a course…</option>' : '') +
          field.optionGroups.map(function (g) {
            return '<optgroup label="' + escapeHtml(g.label) + '">' + g.options.map(optionHtml).join('') + '</optgroup>';
          }).join('');
      } else {
        options = field.options.map(optionHtml).join('');
      }
      inputHtml = '<select name="' + field.name + '"' + disabled + required + '>' + options + '</select>';
    } else if (field.type === 'number') {
      inputHtml = '<input type="number" name="' + field.name + '" value="' + escapeHtml(value) + '"' + disabled + required + '>';
    } else if (field.type === 'date') {
      inputHtml = '<input type="date" name="' + field.name + '" value="' + escapeHtml(value) + '"' + disabled + required + '>';
    } else if (field.type === 'url') {
      inputHtml = '<input type="url" name="' + field.name + '" value="' + escapeHtml(value) + '"' + disabled + required + '>';
    } else {
      inputHtml = '<input type="text" name="' + field.name + '" value="' + escapeHtml(value) + '"' + disabled + required + '>';
    }
    // A locked field's disabled input never submits via FormData — a
    // hidden mirror keeps its real value flowing through to the payload
    // (see readSiteDataPayload) without the input itself being editable.
    var lockedMirror = (isEdit && field.lockedOnEdit) ? '<input type="hidden" name="' + field.name + '" value="' + escapeHtml(value) + '">' : '';
    return '<div class="field"><label>' + escapeHtml(field.label) + '</label>' + inputHtml + lockedMirror + (field.hint ? '<div class="field-hint">' + escapeHtml(field.hint) + '</div>' : '') + '</div>';
  }

  function renderSiteDataForm(type, row) {
    var cfg = SITE_DATA_RESOURCES[type];
    var isEdit = !!row[cfg.idKey];
    // showIf (optional per field) — e.g. sold_out_date only makes sense
    // on the full-course pricing row; every other row just skips
    // rendering the input entirely rather than showing an always-blank,
    // meaningless field.
    var applicableFields = cfg.fields.filter(function (f) { return !f.showIf || f.showIf(row); });
    // Optional per-field `section` (only pricing uses this so far) groups
    // the form the same way the Announcements form already groups
    // Destination/Content/etc — .form-section/.form-section-heading, see
    // team/index.html. A resource with no sectioned fields (Notes,
    // Lectures — short enough already) falls back to one flat list,
    // unchanged from before.
    var fieldsHtml;
    if (applicableFields.some(function (f) { return f.section; })) {
      var order = [];
      var bySection = {};
      applicableFields.forEach(function (f) {
        var sec = f.section || 'Details';
        if (!bySection[sec]) { bySection[sec] = []; order.push(sec); }
        bySection[sec].push(f);
      });
      fieldsHtml = order.map(function (sec) {
        return '<div class="form-section"><div class="form-section-heading">' + escapeHtml(sec) + '</div>' +
          bySection[sec].map(function (f) { return siteDataFieldHtml(f, row, isEdit); }).join('') +
        '</div>';
      }).join('');
    } else {
      fieldsHtml = applicableFields.map(function (f) { return siteDataFieldHtml(f, row, isEdit); }).join('');
    }
    return (
      '<div class="card form-card">' +
        '<h2 style="font-size:16px;margin-bottom:14px;">' + (isEdit ? 'Edit ' : 'New ') + SITE_DATA_SINGULAR[type] + '</h2>' +
        '<form id="sitedata-form">' +
          fieldsHtml +
          '<div class="form-actions">' +
            '<button type="button" class="btn" id="sitedata-cancel">Cancel</button>' +
            '<button type="submit" class="btn btn-primary"' + (state.siteData.saving ? ' disabled' : '') + '>' + (state.siteData.saving ? 'Saving…' : (isEdit ? 'Save' : 'Create')) + '</button>' +
          '</div>' +
        '</form>' +
      '</div>'
    );
  }

  // Plain-language intro per sub-tab, shown instead of a generic
  // "Admin-editable copy of the X data" line — written for someone who's
  // never seen a database table, explaining in one sentence what this
  // list is and whether it's actually live yet.
  var SITE_DATA_INTRO = {
    pricing: 'Every course, bundle, and test series shown on the site: its price, discount, validity, sold-out date, enrolment link, and order. Grouped below into Bundled courses, Individual courses, and Test series.',
    notes: 'Downloadable PDF notes, organized by subject.',
    lectures: 'Video lectures and their slides, organized by subject.',
    settings: 'Site-wide switches for what shows on taai.live.',
  };
  // Pricing went live 2026-09-23 and Notes/Lectures on 2026-10-15 (the
  // Resources page reads them via /api/site-resources-public; the Google
  // Sheet is no longer used). Kept as a
  // per-type sentence rather than one blanket line so this stays
  // accurate if/when Notes/Lectures ever get their own cutover later.
  var SITE_DATA_LIVE_NOTE = {
    pricing: 'Changes here go live on taai.live immediately: no deploy needed.',
    notes: 'Changes here show on the taai.live Resources page within about a minute. No deploy needed.',
    lectures: 'Changes here show on the taai.live Resources page within about a minute. No deploy needed.',
    settings: 'Changes here go live on taai.live immediately: no deploy needed.',
  };
  var SITE_DATA_NEW_LABEL = { pricing: '+ New course', notes: '+ New note', lectures: '+ New lecture' };
  var SITE_DATA_SINGULAR = { pricing: 'course', notes: 'note', lectures: 'lecture' };

  function renderSiteData() {
    var sd = state.siteData;
    var type = sd.subTab;
    var editingThis = sd.editing && sd.editing.type === type ? sd.editing.row : null;
    // No "+ New course" for Pricing — removed on direct request ("we
    // will add them from here to both courses page and team page"): a
    // genuinely new course always needs its own hardcoded card added to
    // gate-da-courses.html/gate-da-test-series.html first (see the ID
    // dropdown's own comment — SITE_PRICING_ID_GROUPS only ever lists
    // ids that already have a real card to attach to), so creating one
    // is a deliberate two-step, code-first action, not a one-click /team
    // form. Notes/Lectures have no such constraint and keep their own
    // "+ New" button. Settings has no rows to create at all.
    var showNewButton = type !== 'pricing' && type !== 'settings';

    return (
      '<div class="card">' +
        '<div class="field-hint" style="margin-bottom:16px;">' + SITE_DATA_INTRO[type] + ' ' + SITE_DATA_LIVE_NOTE[type] + '</div>' +
        (type === 'settings' ? renderSiteSettingsPanel() : (editingThis ? renderSiteDataForm(type, editingThis) : renderSiteDataList(type))) +
      '</div>'
    );
  }


  // Free All India Mini FLT promo (2026-11-23). Copy of
  // netlify/functions/lib/mini-flt.js's MINI_FLT_DEFAULT, shown until a value
  // has been saved.
  var MINI_FLT_DEFAULT = {
    enabled: true,
    name: 'Mini AIMT 2',
    full: false,
    topics: ['ML', 'AI', 'DSA', 'Calculus', 'Aptitude'],
    url: 'https://learn.taai.live/learn/Mini-AIMT---2',
    minutes: 90,
    questions: 32,
    marks: 50,
    until: '2026-12-15'
  };

  function miniFltPanelHtml() {
    var ss = state.siteSettings;
    var m = ss.miniFlt || MINI_FLT_DEFAULT;
    var dis = ss.mfltSaving ? ' disabled' : '';
    return '<h3 style="margin:28px 0 6px;font-size:16px;">Free test promo (AIMT)</h3>' +
      '<div class="field-hint" style="margin-bottom:10px;">The free test popup (once per browser on the home page, and once on the progress tracker after the 2 AM Club winners), the card on the test series page, and the top strip when it\'s set to show the free test. Change the name, syllabus, link and length when a new test goes live: a new link shows the popup once more to everyone. Changes show on the site within about a minute.</div>' +
      (ss.mfltError ? '<div class="msg msg-error">' + escapeHtml(ss.mfltError) + '</div>' : '') +
      (ss.mfltMsg ? '<div class="msg msg-ok">' + escapeHtml(ss.mfltMsg) + '</div>' : '') +
      '<div class="site-setting-row">' +
        '<div class="site-setting-info"><div class="site-setting-title">Show the free test promo</div>' +
        '<div class="field-hint">Switch off to hide it everywhere, for example between tests.</div></div>' +
        '<label class="site-setting-switch" for="mflt-enabled"><input type="checkbox" id="mflt-enabled"' + (m.enabled ? ' checked' : '') + dis + '><span class="site-setting-switch-track"></span></label>' +
      '</div>' +
      '<div class="field" style="margin-top:12px;"><label for="mflt-name">Test name</label>' +
        '<input type="text" id="mflt-name" maxlength="30" value="' + escapeHtml(m.name || 'Mini FLT') + '" style="max-width:220px"' + dis + '>' +
        '<div class="field-hint">"Mini FLT" keeps the Mini FLT wording. Write "AIMT 1" or "Mini AIMT 1" and the site says "All India (Mini) Mock Test 1".</div></div>' +
      '<label style="display:flex;gap:8px;align-items:center;margin-top:12px;font-size:14px;"><input type="checkbox" id="mflt-full"' + (m.full ? ' checked' : '') + dis + '> Full GATE DA syllabus (the subjects box below is then ignored)</label>' +
      '<div class="field" style="margin-top:12px;"><label for="mflt-topics">Syllabus (subjects in the test)</label>' +
        '<input type="text" id="mflt-topics" value="' + escapeHtml((m.topics || []).join(', ')) + '"' + dis + '>' +
        '<div class="field-hint">Separate with commas, up to 6. Example: Linear Algebra, Python, Machine Learning</div></div>' +
      '<div class="field" style="margin-top:12px;"><label for="mflt-url">Test link</label>' +
        '<input type="url" id="mflt-url" value="' + escapeHtml(m.url || '') + '"' + dis + '>' +
        '<div class="field-hint">Must start with https://learn.taai.live/</div></div>' +
      '<div class="field" style="margin-top:12px;"><label for="mflt-minutes">Test length (minutes)</label>' +
        '<input type="number" id="mflt-minutes" min="10" max="300" step="1" value="' + escapeHtml(String(m.minutes || 90)) + '" style="max-width:140px"' + dis + '>' +
        '<div class="field-hint">Shown as "a 90-minute paper" and "90 min".</div></div>' +
      '<div class="field" style="margin-top:12px;display:flex;gap:16px;flex-wrap:wrap;"><div><label for="mflt-questions">Questions (optional)</label>' +
        '<input type="number" id="mflt-questions" min="1" max="200" step="1" value="' + escapeHtml(m.questions ? String(m.questions) : '') + '" style="max-width:120px"' + dis + '></div>' +
        '<div><label for="mflt-marks">Marks (optional)</label>' +
        '<input type="number" id="mflt-marks" min="1" max="300" step="1" value="' + escapeHtml(m.marks ? String(m.marks) : '') + '" style="max-width:120px"' + dis + '></div>' +
        '<div class="field-hint" style="flex-basis:100%">With questions filled in, the card shows questions, marks and minutes.</div></div>' +
      '<div class="field" style="margin-top:12px;"><label for="mflt-until">Last day (optional)</label>' +
        '<input type="date" id="mflt-until" value="' + escapeHtml(m.until || '') + '" style="max-width:180px"' + dis + '>' +
        '<div class="field-hint">Shows "Open till ..." and hides everything after 11:59 PM that day.</div></div>' +
      '<div style="margin-top:12px;display:flex;gap:10px;flex-wrap:wrap;">' +
        '<button type="button" class="btn btn-primary" id="mflt-save"' + dis + '>' + (ss.mfltSaving ? 'Saving…' : 'Save free test promo') + '</button>' +
        '<a class="btn" id="mflt-open" href="' + escapeHtml(m.url || '#') + '" target="_blank" rel="noopener">Open test link</a>' +
      '</div>';
  }

  function saveMiniFlt() {
    var ss = state.siteSettings;
    var val = {
      enabled: document.getElementById('mflt-enabled').checked,
      name: document.getElementById('mflt-name').value.trim() || 'Mini FLT',
      full: document.getElementById('mflt-full').checked,
      topics: document.getElementById('mflt-topics').value.split(',').map(function (t) { return t.trim(); }).filter(Boolean),
      url: document.getElementById('mflt-url').value.trim(),
      minutes: Number(document.getElementById('mflt-minutes').value) || 90,
      questions: Number(document.getElementById('mflt-questions').value) || null,
      marks: Number(document.getElementById('mflt-marks').value) || null,
      until: document.getElementById('mflt-until').value || null,
    };
    ss.miniFlt = val; ss.mfltSaving = true; ss.mfltError = null; ss.mfltMsg = null;
    render();
    api('/site-settings', { method: 'PUT', body: JSON.stringify({ mini_flt: val }) }).then(function (data) {
      ss.miniFlt = (data.row && data.row.mini_flt) || val;
      ss.mfltSaving = false; ss.mfltMsg = 'Saved. The site shows it within about a minute.';
      render();
    }).catch(function (err) {
      ss.mfltSaving = false;
      ss.mfltError = /mini_flt/.test(err.message) ? 'The database column for this isn\'t set up yet (run the SQL at the end of supabase/schema.sql). Until then the site shows the built-in default.' : err.message;
      render();
    });
  }

  // The rolling strip at the top of the pages (2026-11-23). Copy of
  // netlify/functions/lib/mini-flt.js's TOP_STRIP_DEFAULT.
  var TOP_STRIP_DEFAULT = { enabled: true, mode: 'mini_flt', message: '', button: '', url: '', style: 'light' };
  function topStripPanelHtml() {
    var ss = state.siteSettings;
    var t = ss.topStrip || TOP_STRIP_DEFAULT;
    var dis = ss.stripSaving ? ' disabled' : '';
    var custom = t.mode === 'custom';
    return '<h3 style="margin:28px 0 6px;font-size:16px;">Top strip</h3>' +
      '<div class="field-hint" style="margin-bottom:10px;">The rolling strip at the very top of every main page and the progress tracker (dark there). Show the free test, or your own announcement. Changes show on the site within about a minute.</div>' +
      (ss.stripError ? '<div class="msg msg-error">' + escapeHtml(ss.stripError) + '</div>' : '') +
      (ss.stripMsg ? '<div class="msg msg-ok">' + escapeHtml(ss.stripMsg) + '</div>' : '') +
      '<div class="site-setting-row">' +
        '<div class="site-setting-info"><div class="site-setting-title">Show the top strip</div>' +
        '<div class="field-hint">Off: no strip, the thin scroll bar is back.</div></div>' +
        '<label class="site-setting-switch" for="strip-enabled"><input type="checkbox" id="strip-enabled"' + (t.enabled ? ' checked' : '') + dis + '><span class="site-setting-switch-track"></span></label>' +
      '</div>' +
      '<div class="field" style="margin-top:12px;"><label for="strip-mode">What it shows</label>' +
        '<select id="strip-mode"' + dis + '>' +
          '<option value="mini_flt"' + (custom ? '' : ' selected') + '>The free test (from the setting above; a tap opens its card)</option>' +
          '<option value="custom"' + (custom ? ' selected' : '') + '>My own announcement (a tap goes to the link)</option>' +
        '</select></div>' +
      '<div id="strip-custom-fields"' + (custom ? '' : ' hidden') + '>' +
        '<div class="field" style="margin-top:12px;"><label for="strip-message">Message</label>' +
          '<input type="text" id="strip-message" maxlength="200" value="' + escapeHtml(t.message || '') + '"' + dis + '>' +
          '<div class="field-hint">The line that scrolls, up to 200 characters. Example: GATE 2028 Full Course early bird price ends Sunday</div></div>' +
        '<div class="field" style="margin-top:12px;"><label for="strip-button">Button text (optional)</label>' +
          '<input type="text" id="strip-button" maxlength="30" value="' + escapeHtml(t.button || '') + '" style="max-width:260px"' + dis + '>' +
          '<div class="field-hint">Up to 30 characters, e.g. See the offer</div></div>' +
        '<div class="field" style="margin-top:12px;"><label for="strip-url">Link</label>' +
          '<input type="text" id="strip-url" value="' + escapeHtml(t.url || '') + '"' + dis + '>' +
          '<div class="field-hint">A full link (https://…) or a page on this site like /gate-da-courses. Other websites open in a new tab.</div></div>' +
      '</div>' +
      '<div class="field" style="margin-top:12px;"><label for="strip-style">Style on the main pages</label>' +
        '<select id="strip-style" style="max-width:260px"' + dis + '>' +
          '<option value="light"' + (t.style === 'dark' ? '' : ' selected') + '>Yellow</option>' +
          '<option value="dark"' + (t.style === 'dark' ? ' selected' : '') + '>Dark</option>' +
        '</select><div class="field-hint">The progress tracker always uses the dark one.</div></div>' +
      '<div style="margin-top:12px;"><button type="button" class="btn btn-primary" id="strip-save"' + dis + '>' + (ss.stripSaving ? 'Saving…' : 'Save top strip') + '</button></div>';
  }

  function saveTopStrip() {
    var ss = state.siteSettings;
    var val = {
      enabled: document.getElementById('strip-enabled').checked,
      mode: document.getElementById('strip-mode').value,
      message: document.getElementById('strip-message').value.trim(),
      button: document.getElementById('strip-button').value.trim(),
      url: document.getElementById('strip-url').value.trim(),
      style: document.getElementById('strip-style').value,
    };
    ss.topStrip = val; ss.stripSaving = true; ss.stripError = null; ss.stripMsg = null;
    render();
    api('/site-settings', { method: 'PUT', body: JSON.stringify({ top_strip: val }) }).then(function (data) {
      ss.topStrip = (data.row && data.row.top_strip) || val;
      ss.stripSaving = false; ss.stripMsg = 'Saved. The site shows it within about a minute.';
      render();
    }).catch(function (err) {
      ss.stripSaving = false;
      ss.stripError = /top_strip/.test(err.message) ? 'The database column for this isn\'t set up yet (run the SQL at the end of supabase/schema.sql). Until then the strip shows the free test.' : err.message;
      render();
    });
  }

  function renderSiteSettingsPanel() {
    var ss = state.siteSettings;
    if (ss.loading && !ss.loaded) return '<div class="field-hint">Loading…</div>';
    var errorHtml = ss.error ? '<div class="msg msg-error">' + escapeHtml(ss.error) + '</div>' : '';
    var checked = ss.hideFinancialAssistance;
    return (
      errorHtml +
      '<div class="site-setting-row">' +
        '<div class="site-setting-info">' +
          '<div class="site-setting-title">Hide the "Can\'t afford it right now?" card</div>' +
          '<div class="field-hint">Hides the financial-assistance section near the bottom of the homepage. Nothing else on the page changes: the mobile "Take a Trial" bar stays as-is.</div>' +
        '</div>' +
        '<label class="site-setting-switch' + (ss.saving ? ' is-saving' : '') + '" for="setting-hide-financial-assistance">' +
          '<input type="checkbox" id="setting-hide-financial-assistance" data-setting-field="hideFinancialAssistance"' + (checked ? ' checked' : '') + (ss.saving ? ' disabled' : '') + '>' +
          '<span class="site-setting-switch-track"></span>' +
        '</label>' +
      '</div>' +
      '<div class="site-setting-row">' +
        '<div class="site-setting-info">' +
          '<div class="site-setting-title">Show the 2 AM Club banner on the tracker</div>' +
          '<div class="field-hint">The "We want to celebrate your 2 AMs" card for signed-in students, on the checklist and in Focus mode. Shows on the site within about a minute of switching. It also stops by itself after Dec 31.' +
          (ss.clubBannerReady ? '' : ' <b>Not set up yet:</b> run the SQL at the end of supabase/schema.sql first.') + '</div>' +
        '</div>' +
        '<label class="site-setting-switch' + (ss.saving ? ' is-saving' : '') + '" for="setting-club-banner">' +
          '<input type="checkbox" id="setting-club-banner" data-setting-field="clubBannerOn"' + (ss.clubBannerOn ? ' checked' : '') + (ss.saving ? ' disabled' : '') + '>' +
          '<span class="site-setting-switch-track"></span>' +
        '</label>' +
      '</div>' +
      miniFltPanelHtml() +
      topStripPanelHtml() +
      scheduleRunoutHtml()
    );
  }

  // ── Site data > Challenge ────────────────────────────────────────────
  function loadChallenge() {
    var ch = state.challenge;
    ch.loading = true; ch.error = null;
    render();
    api('/team-challenge').then(function (data) {
      ch.rows = data.rows || [];
      ch.cutoff = data.cutoff;
      ch.open = !!data.open;
      ch.error = data.error || null;
      ch.loaded = true; ch.loading = false;
      render();
    }).catch(function (err) { ch.loading = false; ch.error = err.message; render(); });
  }

  function saveChallengeCutoff(value) {
    var ch = state.challenge;
    ch.saving = true; ch.error = null; ch.msg = null;
    render();
    api('/site-settings', { method: 'PUT', body: JSON.stringify({ challenge_cutoff: value }) }).then(function () {
      ch.saving = false; ch.msg = 'Cutoff saved.';
      ch.loaded = false;
      loadChallenge();
    }).catch(function (err) { ch.saving = false; ch.error = err.message; render(); });
  }

  function deleteChallengeRow(id, name) {
    if (!window.confirm('Delete the challenge registration for ' + name + '? They will be able to submit the form again.')) return;
    var ch = state.challenge;
    api('/team-challenge?id=' + encodeURIComponent(id), { method: 'DELETE' }).then(function () {
      ch.rows = ch.rows.filter(function (r) { return r.id !== id; });
      ch.msg = 'Deleted.';
      render();
    }).catch(function (err) { ch.error = err.message; render(); });
  }

  function fmtIstDateTime(iso) {
    if (!iso) return '';
    return new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' IST';
  }

  function chalRowText(r) {
    return [r.full_name, r.email, r.phone, r.gate_enrollment_id, r.upi_id].join(' ').toLowerCase();
  }
  function renderChallengePanel() {
    var ch = state.challenge;
    if (ch.loading && !ch.loaded) return '<div class="card"><div class="field-hint">Loading…</div></div>';
    var rowsHtml = ch.rows.length ? (
      '<div class="chal-toolbar">' +
        '<input type="search" id="chal-search" placeholder="Search name, email, phone, GATE ID or UPI" value="' + escapeHtml(ch.q || '') + '">' +
        '<button type="button" class="btn" id="chal-csv">Download CSV</button>' +
      '</div>' +
      '<div class="students-table-wrap"><table class="students-table sitedata-table chal-table"><thead><tr>' +
        '<th>Name</th><th>Email</th><th>Mobile</th><th>GATE enrollment ID</th><th>Date of birth</th><th>GATE application</th><th>UPI ID</th><th>Submitted</th><th></th>' +
      '</tr></thead><tbody>' +
      ch.rows.map(function (r) {
        var hide = ch.q && chalRowText(r).indexOf(ch.q.toLowerCase()) === -1;
        return '<tr data-chal-text="' + escapeHtml(chalRowText(r)) + '"' + (hide ? ' hidden' : '') + '>' +
          '<td>' + escapeHtml(r.full_name) + '</td>' +
          '<td><a href="mailto:' + escapeHtml(r.email) + '">' + escapeHtml(r.email) + '</a></td>' +
          '<td>' + escapeHtml(r.phone) + '</td>' +
          '<td><code>' + escapeHtml(r.gate_enrollment_id) + '</code></td>' +
          '<td>' + escapeHtml(String(r.dob || '')) + '</td>' +
          '<td>' + (r.registration_pdf_url ? '<a href="' + escapeHtml(r.registration_pdf_url) + '" target="_blank" rel="noopener noreferrer">Open PDF ↗</a>' : '<span class="field-hint">None</span>') + '</td>' +
          '<td><code>' + escapeHtml(r.upi_id || '') + '</code></td>' +
          '<td>' + escapeHtml(fmtIstDateTime(r.submitted_at)) + '</td>' +
          '<td><button class="btn btn-small btn-danger js-chal-delete" data-id="' + escapeHtml(r.id) + '" data-name="' + escapeHtml(r.full_name) + '">Delete</button></td>' +
        '</tr>';
      }).join('') +
      '</tbody></table></div>'
    ) : '<div class="field-hint">No registrations yet.</div>';
    return (
      '<div class="card">' +
      '<div class="field-hint" style="margin-bottom:12px;">Students who filled the "100 pe 100% off" challenge form. Their details are locked; deleting a row lets them submit again (only do that when they emailed about a genuine mistake). Check each PDF opens, and check their course purchase date on learn.taai.live.</div>' +
      (ch.error ? '<div class="msg msg-error">' + escapeHtml(ch.error) + '</div>' : '') +
      (ch.msg ? '<div class="msg msg-ok">' + escapeHtml(ch.msg) + '</div>' : '') +
      '<div class="chal-stats">' +
        '<div class="chal-stat"><b>' + ch.rows.length + '</b><span>registered</span></div>' +
        '<div class="chal-stat"><b>' + (ch.open ? 'Open' : 'Closed') + '</b><span>form status</span></div>' +
        '<div class="chal-stat"><b>' + escapeHtml(ch.cutoff || '') + '</b><span>cutoff (11:59 PM IST)</span></div>' +
      '</div>' +
      '<h3 style="margin:18px 0 10px;font-size:15px;">Registrations</h3>' +
      rowsHtml +
      '<h3 style="margin:26px 0 4px;font-size:15px;">Settings</h3>' +
      '<div class="site-setting-row chal-cutoff-row">' +
        '<div class="site-setting-info">' +
          '<div class="site-setting-title">Registration cutoff</div>' +
          '<div class="field-hint">The form closes at 11:59 PM IST on this date. It should be the GATE DA 2027 admit card day (4 Jan 2027 on gate2027.iitm.ac.in as of 18 Oct 2026). Change it if IIT Madras moves that date. Clear it to go back to 4 Jan 2027.</div>' +
        '</div>' +
        '<form id="chal-cutoff-form" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">' +
          '<input type="date" name="cutoff" value="' + escapeHtml(ch.cutoff || '') + '"' + (ch.saving ? ' disabled' : '') + '>' +
          '<button type="submit" class="btn btn-primary"' + (ch.saving ? ' disabled' : '') + '>' + (ch.saving ? 'Saving…' : 'Save') + '</button>' +
        '</form>' +
      '</div>' +
      '<div class="site-setting-row chal-cutoff-row">' +
        '<div class="site-setting-info">' +
          '<div class="site-setting-title">Form link</div>' +
          '<div class="field-hint">Opens the courses page with the registration form already open. Share it anywhere.</div>' +
        '</div>' +
        '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">' +
          '<code>https://taai.live/challenge</code>' +
          '<button type="button" class="btn" id="chal-copy-link">Copy link</button>' +
        '</div>' +
      '</div>' +
      '</div>'
    );
  }

  function downloadChallengeCsv() {
    var cols = ['full_name', 'email', 'phone', 'gate_enrollment_id', 'dob', 'registration_pdf_url', 'upi_id', 'submitted_at'];
    var esc = function (v) { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var lines = [cols.join(',')].concat(state.challenge.rows.map(function (r) { return cols.map(function (k) { return esc(r[k]); }).join(','); }));
    var blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'challenge-registrations-' + dcTodayIST() + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  }

  function readSiteDataPayload(type, form) {
    var cfg = SITE_DATA_RESOURCES[type];
    var fd = new FormData(form);
    var payload = {};
    cfg.fields.forEach(function (f) {
      var raw = (fd.get(f.name) || '').toString().trim();
      payload[f.name] = raw === '' ? null : raw;
    });
    return payload;
  }

  // Pricing drag-and-drop reorder — see the "bindPricingCardDrag()" call
  // site in bindEvents() for why this replaced the old ▲/▼ buttons.
  // Module-level (not nested in bindEvents) since bindEvents() re-runs
  // and rebinds fresh listeners on every render anyway — no state needs
  // to survive a render here, `pricingDrag` only lives for the duration
  // of one physical drag gesture.
  //
  // Rebuilt (2026-09-23) after a real report that the first version —
  // which physically moved the dragged card in the DOM on every
  // dragover, Trello-style — felt "finnicky" and sometimes dropped a
  // card with nothing changing at all. Root cause: moving the node live
  // reflows the grid under the cursor mid-drag, which can shift the
  // very geometry the next dragover's before/after check depends on,
  // and in the worst case can make the browser lose track of a valid
  // drop target entirely (silently rejecting the drop — no error, no
  // visible change, exactly the reported symptom). Fixed by never
  // touching the DOM during the drag itself: dragover only tracks
  // where the drop WOULD land (`pricingDrag.overId`/`overBefore`) and
  // paints a lightweight border highlight on the hovered card, over a
  // grid whose geometry never moves underneath the cursor. The actual
  // reorder is computed once, on drop, from the still-untouched
  // original DOM order plus that tracked target.
  var pricingDrag = { id: null, group: null, overId: null, overBefore: null };

  function clearPricingDropIndicator() {
    document.querySelectorAll('.pricing-card--drop-before, .pricing-card--drop-after').forEach(function (el) {
      el.classList.remove('pricing-card--drop-before', 'pricing-card--drop-after');
    });
  }

  function bindPricingCardDrag() {
    document.querySelectorAll('.pricing-card[draggable="true"]').forEach(function (card) {
      card.addEventListener('dragstart', function (e) {
        pricingDrag.id = card.getAttribute('data-drag-id');
        pricingDrag.group = card.getAttribute('data-drag-group');
        pricingDrag.overId = null;
        pricingDrag.overBefore = null;
        card.classList.add('pricing-card--dragging');
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          // Firefox refuses to start a real drag without setData called.
          try { e.dataTransfer.setData('text/plain', pricingDrag.id); } catch (err) { /* ignore */ }
        }
      });
      card.addEventListener('dragend', function () {
        card.classList.remove('pricing-card--dragging');
        clearPricingDropIndicator();
        pricingDrag.id = null;
        pricingDrag.group = null;
      });
      card.addEventListener('dragover', function (e) {
        if (!pricingDrag.id || card.getAttribute('data-drag-group') !== pricingDrag.group) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        if (card.getAttribute('data-drag-id') === pricingDrag.id) return;
        var targetId = card.getAttribute('data-drag-id');
        var rect = card.getBoundingClientRect();
        var before = (e.clientY - rect.top) < rect.height / 2;
        if (pricingDrag.overId === targetId && pricingDrag.overBefore === before) return; // unchanged — skip the class churn
        clearPricingDropIndicator();
        card.classList.add(before ? 'pricing-card--drop-before' : 'pricing-card--drop-after');
        pricingDrag.overId = targetId;
        pricingDrag.overBefore = before;
      });
      card.addEventListener('drop', function (e) {
        e.preventDefault();
        applyPricingDrop();
      });
    });

    // Hovering the group's own empty grid space (not directly over
    // another card — the trailing gap past the last card, or gutters
    // between cards) means "drop at the end" — overId stays null, which
    // applyPricingDrop() below treats as append. Checked via e.target
    // (not e.currentTarget) specifically so a dragover that bubbled up
    // from a child card — already handled by that card's own listener
    // above — doesn't get double-processed here.
    document.querySelectorAll('.pricing-cards[data-drag-group]').forEach(function (container) {
      container.addEventListener('dragover', function (e) {
        if (!pricingDrag.id || e.target !== container || container.getAttribute('data-drag-group') !== pricingDrag.group) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        if (pricingDrag.overId !== null) { clearPricingDropIndicator(); pricingDrag.overId = null; pricingDrag.overBefore = null; }
      });
      container.addEventListener('drop', function (e) {
        if (!pricingDrag.id || e.target !== container || container.getAttribute('data-drag-group') !== pricingDrag.group) return;
        e.preventDefault();
        applyPricingDrop();
      });
    });
  }

  // Computes the final order from the ORIGINAL, never-mutated-during-
  // drag DOM order plus wherever pricingDrag ended up tracking as the
  // drop target, then persists it. `overId === null` means "no specific
  // card was hovered" (dropped on the empty grid area, or never moved
  // off the card it started on) — append to the end.
  function applyPricingDrop() {
    var group = pricingDrag.group;
    var draggedId = pricingDrag.id;
    var overId = pricingDrag.overId;
    var overBefore = pricingDrag.overBefore;
    clearPricingDropIndicator();
    if (!group || !draggedId) return;
    var container = document.querySelector('.pricing-cards[data-drag-group="' + group + '"]');
    if (!container) return;
    var ids = Array.prototype.map.call(container.querySelectorAll('.pricing-card[data-drag-id]'), function (el) {
      return el.getAttribute('data-drag-id');
    });
    var fromIndex = ids.indexOf(draggedId);
    if (fromIndex === -1) return;
    ids.splice(fromIndex, 1);
    if (overId === null) {
      ids.push(draggedId);
    } else {
      var targetIndex = ids.indexOf(overId);
      if (targetIndex === -1) ids.push(draggedId);
      else ids.splice(overBefore ? targetIndex : targetIndex + 1, 0, draggedId);
    }
    commitPricingOrder(group, ids);
  }

  // Only rows whose display_order actually changed get written, so a
  // drop that lands back where it started (or never moved off its own
  // starting card) costs zero requests.
  function commitPricingOrder(group, ids) {
    var rows = state.siteData.rows.pricing || [];
    var byId = {};
    rows.forEach(function (r) { byId[r.id] = r; });
    var writes = [];
    ids.forEach(function (id, i) {
      var row = byId[id];
      if (row && (row.display_order || 0) !== i) {
        writes.push(api('/site-pricing', { method: 'PUT', body: JSON.stringify(Object.assign({}, row, { display_order: i })) }));
      }
    });
    if (!writes.length) return;
    Promise.all(writes)
      .then(function () { return loadSiteData('pricing'); })
      .catch(function (err) { state.msg = err.message; state.msgType = 'error'; render(); });
  }

  // Price/old price/discount are three independent fields with nothing
  // relating them — direct report: "does the discount percentage auto
  // calculate the price?" (no), followed by "yes" to adding a real
  // auto-calculated/auto-checked field, then a direct follow-up asking
  // for the reverse too ("if we give the discounted price, can you
  // auto calculate the discount percentage?" — already true; "if
  // discount is given, [can] price [be] auto calculated" — wasn't yet).
  // Rather than force `discount` into a pure computed number (it's also
  // used as free custom text, e.g. "SAVE BIG", not just a %), this adds
  // a live BIDIRECTIONAL hint under the field instead, computed from
  // whichever two of {price, price_old, discount} are already filled:
  // price+old price known, discount empty → offers to fill discount;
  // discount+old price known, price empty → offers to fill price; all
  // three present → match/mismatch check. Purely a client-side
  // authoring aid — doesn't change what's stored or validated
  // server-side, `discount` stays free text there.
  function bindPricingDiscountCheck() {
    if (state.siteData.subTab !== 'pricing') return;
    var form = document.getElementById('sitedata-form');
    if (!form) return;
    var priceEl = form.querySelector('input[name="price"]');
    var priceOldEl = form.querySelector('input[name="price_old"]');
    var discountEl = form.querySelector('input[name="discount"]');
    if (!priceEl || !priceOldEl || !discountEl) return;

    var hintEl = document.createElement('div');
    hintEl.id = 'discount-calc-hint';
    hintEl.className = 'field-hint';
    discountEl.insertAdjacentElement('afterend', hintEl);

    function update() {
      var price = parseInt(priceEl.value, 10);
      var priceOld = parseInt(priceOldEl.value, 10);
      var discountRaw = discountEl.value.trim();
      var priceValid = Number.isFinite(price);
      var priceOldValid = Number.isFinite(priceOld) && priceOld > 0;
      var enteredPct = discountRaw === '' ? null : parseFloat(discountRaw);
      // Same isNaN() rule gate-da-courses.html's own ComboCard already
      // uses to decide whether `discount` is a plain number (append "%
      // off") or custom text (show as-is) — matching it here so this
      // check agrees with what actually renders live.
      var enteredIsNumeric = discountRaw !== '' && !isNaN(discountRaw);

      hintEl.className = 'field-hint';
      hintEl.innerHTML = '';
      if (!priceOldValid) return;

      if (priceValid && priceOld > price) {
        // Forward: price + old price known → check/offer discount.
        var computedPct = Math.round((priceOld - price) / priceOld * 100);
        if (discountRaw === '') {
          hintEl.innerHTML = 'Price implies <strong>' + computedPct + '% off</strong>: <button type="button" class="chip" id="discount-fill-btn">Use ' + computedPct + '%</button>';
          document.getElementById('discount-fill-btn').addEventListener('click', function () {
            discountEl.value = String(computedPct);
            update();
          });
        } else if (enteredIsNumeric && Math.round(enteredPct) === computedPct) {
          hintEl.classList.add('field-hint--ok');
          hintEl.textContent = '✓ Matches the price math (' + computedPct + '% off).';
        } else if (enteredIsNumeric) {
          hintEl.classList.add('field-hint--warn');
          hintEl.textContent = '⚠ Doesn\'t match the price math: price implies ' + computedPct + '% off, this field says ' + enteredPct + '%.';
        } else {
          hintEl.innerHTML = 'Price implies <strong>' + computedPct + '% off</strong> (this field has custom text, not a plain %: nothing to check it against).';
        }
      } else if (!priceValid && enteredIsNumeric && enteredPct > 0 && enteredPct < 100) {
        // Reverse: discount % + old price known, price still blank →
        // offer to fill price. Only kicks in while price is genuinely
        // empty — once a real price is typed, the forward branch above
        // takes over and treats that price as the thing to check the
        // discount against, not the other way around.
        var computedPrice = Math.round(priceOld * (1 - enteredPct / 100));
        hintEl.innerHTML = enteredPct + '% off ₹' + priceOld.toLocaleString('en-IN') + ' is <strong>₹' + computedPrice.toLocaleString('en-IN') + '</strong>: <button type="button" class="chip" id="price-fill-btn">Use ₹' + computedPrice + '</button>';
        document.getElementById('price-fill-btn').addEventListener('click', function () {
          priceEl.value = String(computedPrice);
          update();
        });
      }
    }

    priceEl.addEventListener('input', update);
    priceOldEl.addEventListener('input', update);
    discountEl.addEventListener('input', update);
    update();
  }

  function loadStudents() {
    if (!state.accountsLoading) loadAccounts();
    state.studentsLoading = true;
    state.studentsError = null;
    render();
    api('/team-students').then(function (data) {
      state.students = data.students || [];
      state.studentSummary = data.summary || null;
      state.studentsLoading = false;
      render();
    }).catch(function (err) {
      state.studentsError = err.message;
      state.studentsLoading = false;
      render();
    });
  }

  // ── Piracy (2026-11-12) ───────────────────────────────────────────────
  // Log of every Telegram link reported in a takedown notice, its live
  // status (piracy-check.js looks at Telegram's public pages daily), and a
  // notice generator that fills the team's agreed notice format. Notices are
  // copied and sent by a person; nothing is emailed from here.
  // Brand profile (2026-12-13): who is being protected. /team > Piracy >
  // Settings; defaults in netlify/functions/lib/piracy-brand-default.json,
  // sent with GET /api/team-piracy. Notices, the legal notice, case packs and
  // the scanner all use it, so nothing below names the brand directly.
  function pirB() {
    var b = state.piracy && state.piracy.brand && state.piracy.brand.profile;
    return b || { name: '[brand]', full_name: '[brand]', owner_name: '[name]', owner_title: '[title]', email: '', website: '', platform_url: '', content: 'paid course content', works: '', about: '', address: '', lms_name: 'LMS', people: [], courses: [], search_terms: [] };
  }
  function pirCourses() { return (pirB().courses || []).concat([['', 'No specific course (all courses)']]); }
  function pirDefaultSignature() { var b = pirB(); return 'Best regards,\n' + b.owner_name + '\n' + b.owner_title + '\n' + b.full_name + (b.email ? '\nEmail: ' + b.email : ''); }
  var PIR_STATUS = {
    reported: ['Not checked yet', 'pir-st-wait'],
    up: ['Still up', 'pir-st-up'],
    removed: ['Removed', 'pir-st-removed'],
    moved: ['Name taken by another channel', 'pir-st-moved'],
    unchecked: ["Private, can't check", 'pir-st-private'],
  };
  var PIR_DRAFT_KEY = 'taai_piracy_draft_v1';

  function pirToday() {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  }
  function pirFmtDate(d) {
    if (!d) return '';
    return new Date(d + 'T00:00:00Z').toLocaleDateString('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
  }
  function pirNewSection() {
    return { name: '', link: '', subs: '', scope: 'whole', messages: '', nature: '', accounts: '', actAccounts: true };
  }
  function pirNewDraft() {
    return { label: pirFmtDate(pirToday()) + ' notice', kind: 'Distribution', description: '', course: pirCourses()[0][0], sections: [pirNewSection()] };
  }
  function pirLoadDraft() {
    var p = state.piracy;
    try {
      var meta = JSON.parse(localStorage.getItem(PIR_DRAFT_KEY + '_meta') || 'null');
      if (meta) { p.draftId = meta.id || null; p.draftNet = meta.net || null; }
      var lg = JSON.parse(localStorage.getItem('taai_pir_legal') || 'null');
      if (lg && lg.body) { p.legal = lg.body; p.legalId = lg.id || null; p.legalNet = lg.net || null; }
    } catch (e) {}
    try { var d = JSON.parse(localStorage.getItem(PIR_DRAFT_KEY) || 'null'); if (d && d.sections && d.sections.length) return d; } catch (e) {}
    return pirNewDraft();
  }
  // Saves the takedown draft in this browser and, once it is a saved draft
  // (Action pool), on the server a moment after typing stops.
  function pirSaveDraft(localOnly) {
    var p = state.piracy;
    try {
      localStorage.setItem(PIR_DRAFT_KEY, JSON.stringify(p.draft));
      localStorage.setItem(PIR_DRAFT_KEY + '_meta', JSON.stringify({ id: p.draftId, net: p.draftNet }));
    } catch (e) {}
    if (!localOnly) pirAutosave();
  }

  // Same rules as lib/piracy.js normalizeTgLink / tgKey (kept in sync by hand).
  function pirNorm(raw) {
    var s = String(raw || '').trim();
    if (!s) return '';
    // Other platforms (2026-12-15): kept as the link, minus tracking bits.
    if (/^https?:\/\//i.test(s) && !/^https?:\/\/(www\.)?(t\.me|telegram\.me|telegram\.dog)\//i.test(s)) {
      return s.replace(/^http:/i, 'https:').replace(/[?&](utm_[a-z]+|si|usp|feature)=[^&#]*/g, '').replace(/\?&/, '?').replace(/\?$/, '').replace(/\/+$/, '');
    }
    var bot = s.match(/^-100(\d{6,})$/);
    if (bot) return 'https://t.me/c/' + bot[1];
    if (/^\d{8,}$/.test(s)) return 'https://t.me/c/' + s;
    if (s.charAt(0) === '@') s = 'https://t.me/' + s.slice(1);
    s = s.replace(/^(https?:\/\/)?(www\.)?(t\.me|telegram\.me|telegram\.dog)\//i, 'https://t.me/');
    if (!/^https:\/\/t\.me\//.test(s)) { if (/^[A-Za-z0-9_+]/.test(s)) s = 'https://t.me/' + s; else return ''; }
    s = s.replace(/[?#].*$/, '').replace(/\/+$/, '');
    s = s.replace(/^https:\/\/t\.me\/s\//, 'https://t.me/').replace(/^https:\/\/t\.me\/joinchat\//, 'https://t.me/+');
    return s;
  }
  var PIR_PLATFORM = { telegram: 'Telegram', gdrive: 'Google Drive', mega: 'Mega', terabox: 'TeraBox', mediafire: 'MediaFire', dropbox: 'Dropbox', pixeldrain: 'Pixeldrain', youtube: 'YouTube', web: 'Website', mixed: 'Several platforms' };
  function pirKey(link) {
    var s = pirNorm(link);
    var m = s.match(/^https:\/\/t\.me\/([A-Za-z0-9_]{4,})(\/\d+)?$/);
    if (m && m[1] !== 'c') return 'https://t.me/' + m[1].toLowerCase() + (m[2] || '');
    return s;
  }
  function pirType(link) {
    if (/^https:\/\/t\.me\/c\//.test(link)) return 'private';
    if (/^https:\/\/t\.me\/\+/.test(link)) return 'invite';
    if (/^https:\/\/t\.me\/[A-Za-z0-9_]+\/\d+$/.test(link)) return 'message';
    return 'channel';
  }
  function pirLines(text) {
    return String(text || '').split(/[\n,]+/).map(function (l) { return l.trim(); }).filter(Boolean);
  }
  // "https://t.me/x – uploader", "@x - seller", "@x: admin", "@x uploader"
  function pirAccounts(text) {
    return String(text || '').split('\n').map(function (l) { return l.trim(); }).filter(Boolean).map(function (l) {
      var m = l.match(/^(\S+)\s*(?:[–—:-]\s*|\s+)(.*)$/);
      var link = pirNorm((m ? m[1] : l).replace(/[:–—,;-]+$/, ''));
      return link ? { link: link, role: (m ? m[2] : '').trim() } : null;
    }).filter(Boolean);
  }
  function pirPrivateId(link) { var m = link.match(/^https:\/\/t\.me\/c\/(\d+)/); return m ? m[1] : null; }

  function pirChannelRef(sec) {
    var link = pirNorm(sec.link);
    var subs = parseInt(String(sec.subs || '').replace(/[^\d]/g, ''), 10);
    var subsTxt = subs > 0 ? subs.toLocaleString('en-IN') + ' subscribers' : '';
    var id = link ? pirPrivateId(link) : null;
    if (id) return (sec.name || 'Private channel') + ' (private channel, ID: ' + id + (subsTxt ? ', ' + subsTxt : '') + ')';
    if (!link) return sec.name || '[channel]';
    return (sec.name ? sec.name + ' – ' : '') + link + (subsTxt ? ' (' + subsTxt + ')' : '');
  }

  // Builds the notice in the team's agreed format (see the "TAAI Telegram
  // Takedown Notices – Context & Log" doc) and lists warnings.
  function pirBuildNotice(draft, rows) {
    var secs = draft.sections.filter(function (s) { return s.link || s.messages || s.name; });
    var multi = secs.length > 1;
    var where = function (i) { return multi ? 'under section ' + (i + 1) : 'below'; };
    var requests = [];
    var blocks = [];
    var anyWhole = false, anyMsgs = false;
    secs.forEach(function (sec, i) {
      var ref = pirChannelRef(sec);
      var msgs = pirLines(sec.messages).map(pirNorm).filter(Boolean);
      var accts = pirAccounts(sec.accounts);
      var b = [];
      if (multi) b.push((i + 1) + '. ' + (sec.name || pirNorm(sec.link) || 'Channel ' + (i + 1)).toUpperCase());
      if (sec.scope === 'whole') {
        anyWhole = true;
        requests.push('Remove the channel ' + ref + ' in its entirety, as it consists of ' + pirB().name + '\'s paid course content.');
        b.push('INFRINGING CHANNEL\n' + (pirNorm(sec.link) || ref));
        if (msgs.length) b.push('SAMPLE INFRINGING MESSAGES\nThe entire channel consists of ' + pirB().name + '\'s paid course content. The following messages are provided as representative samples only and are not an exhaustive list:\n' + msgs.map(function (m) { return '- ' + m; }).join('\n'));
      } else if (sec.scope === 'suspected') {
        requests.push('Review the suspected channel ' + ref + ' and remove it if it distributes ' + pirB().name + '\'s paid course content.');
        b.push('SUSPECTED CHANNEL\n' + (pirNorm(sec.link) || ref) + (msgs.length ? '\n' + msgs.map(function (m) { return '- ' + m; }).join('\n') : ''));
      } else {
        anyMsgs = true;
        requests.push('Remove the infringing message' + (msgs.length === 1 ? '' : 's') + ' listed ' + where(i) + '.');
        b.push('INFRINGING MESSAGE' + (msgs.length === 1 ? '' : 'S') + '\n' + (msgs.length ? msgs.map(function (m) { return '- ' + m; }).join('\n') : '[message links]'));
      }
      b.push('CHANNEL\n' + ref);
      if (sec.nature) b.push('NATURE OF INFRINGEMENT\n' + sec.nature.trim());
      if (accts.length) {
        b.push('ASSOCIATED ACCOUNT' + (accts.length === 1 ? '' : 'S') + '\n' + accts.map(function (a) { return '- ' + a.link + (a.role ? ' – ' + a.role : ''); }).join('\n'));
        if (sec.actAccounts && sec.scope === 'whole') requests.push('Take appropriate action against the account' + (accts.length === 1 ? '' : 's') + ' listed ' + where(i) + ', which run, upload to or sell through this channel.');
      }
      blocks.push(b.join('\n\n'));
    });
    var removeWhat = anyWhole && anyMsgs ? 'channels and messages' : anyWhole ? (secs.filter(function (s) { return s.scope === 'whole'; }).length > 1 ? 'channels' : 'channel') : anyMsgs ? 'messages' : 'content';
    var desc = String(draft.description || '').trim().replace(/[.\s]+$/, '');
    var subject = 'Copyright and Trademark Infringement Notice – Unauthorized ' + draft.kind + ' of ' + pirB().name + ' Paid Course Content on Telegram';
    var body = [
      'Dear Grievance Officer,',
      'I am ' + pirB().owner_name + ', ' + pirB().owner_title + ' of ' + pirB().full_name + ', and I own the rights to the educational content and trademark associated with ' + pirB().name + '.',
      'It has come to our attention that ' + (desc || '[describe what the channel(s) are doing]') + ' without our authorization.',
      'We are therefore submitting this as a formal notice of copyright and trademark infringement and request that Telegram:\n' + requests.map(function (r, i) { return (i + 1) + '. ' + r; }).join('\n'),
    ].concat(blocks).concat([
      'ORIGINAL ' + pirB().name.toUpperCase() + ' CONTENT\nOur legitimate educational content is available through our official learning platform: ' + (pirB().platform_url || pirB().website || '[link]') + (draft.course ? '\nSpecific course: ' + draft.course : ''),
      'SUPPORTING DOCUMENTATION\nWe have attached relevant documentation establishing our rights and authority, including:\n- Trademark documentation.\n- Copyright and ownership documentation.\n- Proof of ownership of the original educational content.\n- Screenshots of the reported messages.',
      'We request that you treat this communication as a formal infringement notice and remove the identified ' + removeWhat + ' promptly.',
      'We would also appreciate written confirmation once the content has been removed.',
      'Should you require any additional information or verification of our ownership, I am available to provide it. Our educational content is hosted and delivered through ' + pirB().lms_name + ', our Learning Management System (LMS) provider, and their legal team can assist with coordination and verification where necessary.',
      'Thank you for your prompt attention to this matter.',
      state.piracy.signature || pirDefaultSignature(),
    ]).join('\n\n');

    // Warnings: already reported, look-alike characters in invite codes,
    // messages from a different channel than the section's.
    var warnings = [];
    var byKey = {};
    (rows || []).forEach(function (r) { byKey[pirKey(r.link)] = r; });
    var seen = {}, held = pirHeld(), heldHits = [];
    secs.forEach(function (sec, i) {
      var chan = pirNorm(sec.link);
      var all = [chan].concat(pirLines(sec.messages).map(pirNorm)).concat(pirAccounts(sec.accounts).map(function (a) { return a.link; })).filter(Boolean);
      all.forEach(function (l) {
        var k = pirKey(l);
        if (seen[k]) return; seen[k] = true;
        var hw = pirHeldWhy(l, held);
        if (hw) { heldHits.push(l); warnings.unshift({ type: 'hold', text: l + ' is on hold: ' + hw + '. Take it out of this notice, or release the hold first.' }); }
        var r = byKey[k];
        if (r) warnings.push({ type: 'dup', text: l + ' was already reported on ' + pirFmtDate(r.last_reported_on) + (r.notice_label ? ' (' + r.notice_label + ')' : '') + (r.times_reported > 1 ? ', ' + r.times_reported + ' times' : '') + '. Status: ' + (PIR_STATUS[r.status] || [r.status])[0] + '.' });
        if (pirType(l) === 'invite' && /[lI]/.test(l.slice(15))) warnings.push({ type: 'invite', text: l + ' contains l or I. They look identical in screenshots and invite links are case-sensitive, so copy the link rather than retyping it.' });
      });
      var chanUser = (chan.match(/^https:\/\/t\.me\/(c\/\d+|[A-Za-z0-9_]+)$/) || [])[1];
      if (chanUser) pirLines(sec.messages).map(pirNorm).forEach(function (m) {
        var mu = (m.match(/^https:\/\/t\.me\/(c\/\d+|[A-Za-z0-9_]+)\/\d+$/) || [])[1];
        if (mu && mu.toLowerCase() !== chanUser.toLowerCase()) warnings.push({ type: 'mismatch', text: (multi ? 'Section ' + (i + 1) + ': ' : '') + m + ' is from a different channel than ' + chan + '.' });
      });
      if (sec.scope === 'whole' && !pirLines(sec.messages).length) warnings.push({ type: 'hint', text: (multi ? 'Section ' + (i + 1) + ': ' : '') + 'add 3 to 5 sample message links so Telegram can see the content quickly.' });
    });
    if (!desc) warnings.push({ type: 'hint', text: 'Fill in the "It has come to our attention that…" sentence.' });
    return { subject: subject, body: body, warnings: warnings, sections: secs, held: heldHits };
  }

  function pirLogItems(draft) {
    var items = [];
    draft.sections.forEach(function (sec) {
      var chan = pirNorm(sec.link);
      var subs = parseInt(String(sec.subs || '').replace(/[^\d]/g, ''), 10) || null;
      if (chan) items.push({ link: chan, kind: pirType(chan) === 'message' ? 'message' : pirType(chan), scope: sec.scope, channel_name: sec.name, subscribers: subs });
      pirLines(sec.messages).map(pirNorm).filter(Boolean).forEach(function (m) {
        items.push({ link: m, kind: pirType(m) === 'private' ? 'private' : 'message', scope: sec.scope, channel_name: sec.name });
      });
      pirAccounts(sec.accounts).forEach(function (a) { items.push({ link: a.link, kind: 'account', scope: 'account', role: a.role, channel_name: sec.name }); });
    });
    return items;
  }

  function loadPiracy() {
    var p = state.piracy;
    p.loading = true; p.error = null;
    render();
    api('/team-piracy').then(function (data) {
      p.rows = data.rows || [];
      p.signature = data.signature || null;
      p.terms = data.terms || null;
      p.candidates = data.candidates || [];
      p.candidatesReady = !!data.candidatesReady;
      p.runs = data.runs || [];
      p.health = data.health || {};
      p.ingest = data.ingest || null;
      p.families = data.families || [];
      p.captures = data.captures || [];
      p.requests = data.requests || []; p.requestsReady = !!data.requestsReady; p.notices = data.notices || []; p.noticesReady = !!data.noticesReady; p.noticeTrackReady = !!data.noticeTrackReady;
      p.clouds = data.clouds || [];
      p.cloudsReady = !!data.cloudsReady;
      p.learned = data.learned || [];
      p.learnedReady = !!data.learnedReady;
      p.brand = data.brand || null;
      p.famOf = data.famOf || {};
      p.error = data.error || null;
      p.loaded = true; p.loading = false;
      render();
    }).catch(function (err) { p.loading = false; p.error = err.message; render(); });
  }

  function pirLastChecked(rows) {
    var t = null;
    rows.forEach(function (r) { if (r.checked_at && (!t || r.checked_at > t)) t = r.checked_at; });
    return t;
  }

  // Gmail auto-log (2026-11-13): an Apps Script in the support@taai.live
  // mailbox sends every notice emailed out to piracy-ingest.js, which logs
  // its links. This panel shows the script (with the key filled in) and the
  // last emails it logged.
  function pirAppsScript(key) {
    return [
      '// ' + pirB().name + ' takedown auto-log. Runs inside the separate Gmail you BCC on notices.',
      '// Sends every notice BCC\'d from ' + (pirB().email || '[your email]') + ' to ' + location.host + '/team > Piracy.',
      "var ENDPOINT = '" + location.origin + "/api/piracy-ingest';",
      "var KEY = '" + key + "';",
      "var SEARCH = 'from:" + (pirB().email || '[your email]') + " (subject:infringement OR subject:takedown) newer_than:14d';",
      '',
      'function logTakedownNotices() {',
      '  var props = PropertiesService.getScriptProperties();',
      '  GmailApp.search(SEARCH, 0, 50).forEach(function (thread) {',
      '    thread.getMessages().forEach(function (m) {',
      "      if (m.getFrom().toLowerCase().indexOf('telegram') !== -1) return; // Telegram's replies",
      '      var id = m.getId();',
      '      if (props.getProperty(id)) return;',
      '      var res = UrlFetchApp.fetch(ENDPOINT, {',
      "        method: 'post', contentType: 'application/json', muteHttpExceptions: true,",
      '        payload: JSON.stringify({ key: KEY, messageId: id, subject: m.getSubject(),',
      '          sentAt: m.getDate().toISOString(), body: m.getPlainBody() })',
      '      });',
      "      if (res.getResponseCode() === 200) props.setProperty(id, '1');",
      '    });',
      '  });',
      '}',
      '',
      '// Run this once: logs recent notices now, then checks every 15 minutes.',
      'function setup() {',
      '  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });',
      "  ScriptApp.newTrigger('logTakedownNotices').timeBased().everyMinutes(15).create();",
      '  logTakedownNotices();',
      '}',
    ].join('\n');
  }

  function renderPiracyIngest() {
    var g = state.piracy.ingest;
    if (!g) return '';
    var recent = (g.recent || []);
    var status = !g.ready
      ? '<div class="msg msg-error">Not set up yet: the developer needs to run the piracy_ingested SQL first.</div>'
      : recent.length
        ? '<div class="field-hint" style="margin-bottom:8px;">Last emails logged:</div><ul class="pir-ingest-list">' + recent.map(function (r) {
            return '<li><b>' + escapeHtml(pirFmtDate(r.sent_on)) + '</b> ' + escapeHtml(r.subject || '(no subject)') +
              ' <span class="field-hint">' + r.links + ' link' + (r.links === 1 ? '' : 's') + (r.added ? ', ' + r.added + ' new' : '') + '</span></li>';
          }).join('') + '</ul>'
        : '<div class="field-hint">Nothing logged from Gmail yet.</div>';
    return '<details class="pir-ingest">' +
      '<summary>📧 Auto-log notices by BCC' + (recent.length ? ' <span class="pir-ingest-on">On</span>' : ' <span class="field-hint">not set up yet</span>') + '</summary>' +
      '<div class="pir-ingest-body">' +
        status +
        '<p>Write the notice anywhere (Claude chat is fine), send it from ' + escapeHtml(pirB().email || 'your support email') + ' with "Infringement" or "Takedown" in the subject, and <b>BCC the log inbox</b>. Within 15 minutes every Telegram link in it is added to this log. The script only reads that separate inbox, never the official mailbox, and only mail from support@taai.live. The same email is never counted twice.</p>' +
        '<p><b>One-time setup (5 minutes):</b></p>' +
        '<ol>' +
          '<li>Create a new Gmail account just for this, e.g. taai.takedown.log@gmail.com, and stay signed in to it.</li>' +
          '<li>Open <a href="https://script.google.com/home/projects/create" target="_blank" rel="noopener noreferrer">script.google.com</a> as that account (it opens a new project).</li>' +
          '<li>Delete what\'s in the editor and paste the script below. Name the project "' + escapeHtml(pirB().name) + ' takedown log".</li>' +
          '<li>Choose <b>setup</b> in the function menu at the top and press <b>Run</b>. Allow access to Gmail when Google asks (click Advanced, then Go to ' + escapeHtml(pirB().name) + ' takedown log).</li>' +
          '<li>From now on, BCC that address on every takedown notice you send.</li>' +
        '</ol>' +
        '<div class="pir-ingest-copy"><button type="button" class="btn btn-small" id="pir-ingest-copy">Copy script</button><span class="field-hint">Keep it private: the key lets anyone add links to this log.</span></div>' +
        '<textarea readonly class="pir-ingest-script" id="pir-ingest-script" rows="10">' + escapeHtml(pirAppsScript(g.key)) + '</textarea>' +
      '</div>' +
    '</details>';
  }

  // Re-upload families (2026-12-12): channels that look like the same pirate,
  // worked out by lib/piracy-reupload.js on every load of this tab.
  function pirFamChip(link) {
    var p = state.piracy, i = (p.famOf || {})[link];
    var f = i === undefined ? null : (p.families || [])[i];
    if (!f) return '';
    var n = f.channels.length - 1;
    return '<button type="button" class="ev-chip pir-fam-chip js-pir-fam" data-fam="' + i + '" title="Looks like the same pirate as ' + n + ' other link' + (n === 1 ? '' : 's') + ' in the log">🔁 Same pirate as ' + n + ' other' + (n === 1 ? '' : 's') + '</button>';
  }
  function pirFamWhy(f, id) {
    var seen = {}, out = [];
    f.why.forEach(function (w) {
      if (id && w.a !== id && w.b !== id) return;
      w.why.forEach(function (x) { if (!seen[x]) { seen[x] = 1; out.push(x); } });
    });
    return out;
  }
  function pirFamWho(id) {
    return id.indexOf('u:') === 0 ? '@' + id.slice(2) : id.indexOf('c:') === 0 ? 'private channel ' + id.slice(2) : 'invite link';
  }
  function renderPirFamilies() {
    var p = state.piracy, fams = p.families || [];
    if (!fams.length) return '<div class="field-hint">No links in the log look like the same pirate yet.</div>';
    var kindLabel = { account: 'Account', channel: 'Channel' };
    return '<div class="field-hint" style="margin:0 0 12px;line-height:1.6;">Links that look like the same pirate: same name, same or near-identical username, or an account in the log that runs both. Worked out automatically, so open the links and check before you say so in a notice. "Came back" means one of them was opened on or after another was removed.</div>' +
      fams.map(function (f, i) {
        var cb = f.came_back;
        var head = cb
          ? '<span class="pir-st pir-st-up">Came back</span> ' + escapeHtml(pirFamWho(cb.channel)) + ' showed up after ' + escapeHtml(cb.after.map(pirFamWho).join(', ')) + (cb.after.length > 1 ? ' were' : ' was') + ' removed on ' + escapeHtml(pirFmtDate(cb.removed_on))
          : f.channels.length + ' links' + (f.still_up.length ? ', ' + f.still_up.length + ' still up' : ', none still up');
        return '<div class="pir-fam' + (p.famFocus === i ? ' is-focus' : '') + '" id="pir-fam-' + i + '">' +
          '<div class="pir-fam-head">' + head + '</div>' +
          '<ol class="pir-fam-list">' + f.channels.map(function (c) {
            var st = c.statuses.filter(function (x) { return x.indexOf('find:') !== 0; });
            var stHtml = st.map(function (x) { var t = PIR_STATUS[x] || [x, '']; return '<span class="pir-st ' + t[1] + '">' + escapeHtml(t[0]) + '</span>'; }).join(' ');
            if (c.sources.indexOf('scanner') !== -1) stHtml += ' <span class="field-hint">found by the scanner</span>';
            return '<li>' +
              '<div><a href="' + escapeHtml(c.link) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(c.link.replace('https://', '')) + '</a>' +
                (c.runs ? '<div class="field-hint">' + escapeHtml(c.role ? c.role.charAt(0).toUpperCase() + c.role.slice(1) : 'Account') + ' of ' + escapeHtml(c.runs) + '</div>'
                  : c.names.length ? '<div class="pir-name">' + escapeHtml(c.names[0]) + '</div>' : '') + '</div>' +
              '<div class="pir-fam-meta">' + stHtml +
                '<div class="field-hint">' + (c.first ? 'first reported ' + escapeHtml(pirFmtDate(c.first)) : '') + (c.removed ? ', removed ' + escapeHtml(pirFmtDate(c.removed)) : '') + '</div></div>' +
            '</li>';
          }).join('') + '</ol>' +
          '<details class="pir-fam-why"><summary>Why we think it\'s the same pirate</summary><ul>' +
            f.why.map(function (w) { return '<li>' + escapeHtml(pirFamWho(w.a)) + ' and ' + escapeHtml(pirFamWho(w.b)) + ': ' + escapeHtml(w.why.join('; ')) + '</li>'; }).join('') +
          '</ul></details>' +
        '</div>';
      }).join('');
  }

  function renderPiracyLog() {
    var p = state.piracy;
    var rows = p.rows.slice();
    var counts = { up: 0, removed: 0, unchecked: 0, moved: 0, reported: 0 };
    rows.forEach(function (r) { counts[r.status] = (counts[r.status] || 0) + 1; });
    var order = { up: 0, moved: 1, reported: 2, unchecked: 3, removed: 4 };
    var q = (p.q || '').toLowerCase();
    var fams = p.families || [], famOf = p.famOf || {};
    var cameBack = fams.filter(function (f) { return f.came_back; }).length;
    rows = rows.filter(function (r) {
      if (p.filter === 'families') return false;
      if (p.filter !== 'all' && r.status !== p.filter) return false;
      if (p.platform && (r.platform || 'telegram') !== p.platform) return false;
      if (q && [r.ref, r.link, r.channel_name, r.role, r.notice_label, r.notes].join(' ').toLowerCase().indexOf(q) === -1) return false;
      return true;
    }).sort(function (a, b) {
      return (order[a.status] - order[b.status]) || String(b.last_reported_on).localeCompare(String(a.last_reported_on));
    });
    var last = pirLastChecked(p.rows);
    var kindLabel = { channel: 'Channel', message: 'Message', invite: 'Invite link', private: 'Private', account: 'Account', file: 'File', folder: 'Folder', video: 'Video', page: 'Page' };
    // 50 at a time (2026-11-25): the whole log at once made this tab
    // over 20,000px tall.
    var total = rows.length, limit = p.logLimit || 50;
    rows = rows.slice(0, limit);
    var open = p.lkOpen || (p.lkOpen = {});
    var table = rows.length ? (
      '<ul class="lk-list">' + rows.map(function (r) {
        var st = PIR_STATUS[r.status] || [r.status, ''], isOpen = !!open[r.id];
        var evN = evForLink(r.link).length;
        return '<li class="lk' + (isOpen ? ' open' : '') + '">' +
          '<button type="button" class="lk-row js-lk" data-id="' + escapeHtml(r.id) + '" aria-expanded="' + isOpen + '">' +
            '<span class="pir-st ' + st[1] + '">' + escapeHtml(st[0]) + '</span>' +
            '<span class="lk-name">' + escapeHtml(r.channel_name || r.link.replace('https://', '')) + '</span>' +
            '<span class="lk-meta">' + escapeHtml(kindLabel[r.kind] || r.kind) + ' · ' + escapeHtml(pirFmtDate(r.last_reported_on)) + (r.times_reported > 1 ? ' ×' + r.times_reported : '') + '</span>' +
            '<span class="lk-ref">' + escapeHtml(r.ref || '') + '</span>' +
          '</button>' +
          (isOpen ? '<div class="lk-body">' +
            '<a href="' + escapeHtml(r.link) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(r.link.replace('https://', '')) + '</a>' +
            '<div class="field-hint">' + [
              (r.platform || 'telegram') !== 'telegram' ? escapeHtml(PIR_PLATFORM[r.platform] || r.platform) : '',
              r.scope === 'whole' ? 'whole channel' : r.scope === 'suspected' ? 'suspected' : '',
              r.role ? escapeHtml(r.role) : '',
              r.subscribers ? Number(r.subscribers).toLocaleString('en-IN') + ' subscribers' : '',
              'first reported ' + escapeHtml(pirFmtDate(r.first_reported_on || r.last_reported_on)),
              r.notice_label ? 'notice: ' + escapeHtml(r.notice_label) : '',
              r.removed_on ? 'removed ' + escapeHtml(pirFmtDate(r.removed_on)) : '',
            ].filter(Boolean).join(' · ') + '</div>' +
            (r.check_note && r.status !== 'reported' ? '<div class="field-hint">Last check: ' + escapeHtml(r.check_note) + '</div>' : '') +
            '<div class="lk-acts">' +
              (r.status !== 'removed' && r.kind !== 'account' ? '<button class="btn btn-small btn-primary js-pir-again" data-id="' + escapeHtml(r.id) + '">Report again</button>' : '') +
              (evN ? '<button type="button" class="ev-chip js-pir-ev" data-link="' + escapeHtml(r.link) + '">📎 ' + evN + ' screenshot' + (evN === 1 ? '' : 's') + '</button>' : '') +
              pirFamChip(r.link) +
              '<button class="btn btn-small btn-ghost lk-del js-pir-delete" data-id="' + escapeHtml(r.id) + '" data-link="' + escapeHtml(r.link) + '">Delete</button>' +
            '</div></div>' : '') +
        '</li>';
      }).join('') + '</ul>' +
      (total > rows.length ? '<div class="list-more"><button type="button" class="btn" id="pir-more">Show 50 more</button><span class="field-hint">Showing ' + rows.length + ' of ' + total + '</span></div>' : '')
    ) : '<div class="field-hint">' + (p.rows.length ? 'Nothing matches.' : 'No links logged yet. They are added when you mark a notice sent.') + '</div>';
    if (p.filter === 'families') table = renderPirFamilies();
    var num = function (n, key, label) {
      return '<button type="button" class="pg-num' + (p.filter === key ? ' on' : '') + '" data-lkf="' + key + '"><b>' + n + '</b> ' + label + '</button>';
    };
    var sum = num(p.rows.length, 'all', 'links reported') + ': ' + num(counts.removed, 'removed', 'removed') + ', ' + num(counts.up, 'up', 'still up') + ', ' +
      num(counts.unchecked, 'unchecked', 'private') + (cameBack ? ', ' + num(fams.length, 'families', 'same pirate, new channel') : '') + '.' +
      (last ? ' <span class="field-hint">Last checked ' + escapeHtml(fmtIstDateTime(last)) + '.</span>' : '');
    return pirHead('All links', sum,
        '<button type="button" class="btn btn-primary" id="pir-check"' + (p.checking ? ' disabled' : '') + '>' + (p.checking ? 'Checking Telegram…' : 'Check all now') + '</button>',
        renderPiracyIngest() + '<div class="field-hint">A weekly summary can go to Discord: add an Announcements post with the "Piracy takedown status" source.</div>') +
      '<div class="chal-toolbar">' +
        '<select id="pir-filter" aria-label="Show">' +
          [['all', 'All'], ['up', 'Still up'], ['removed', 'Removed'], ['moved', 'Name taken by another channel'], ['unchecked', 'Private'], ['reported', 'Not checked yet'], ['families', 'Same pirate, new channel (' + fams.length + ')']].map(function (o) {
            return '<option value="' + o[0] + '"' + (p.filter === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
          }).join('') +
        '</select>' +
        (function () {
          var plats = {}; p.rows.forEach(function (r) { var k = r.platform || 'telegram'; plats[k] = (plats[k] || 0) + 1; });
          if (Object.keys(plats).length < 2) return '';
          return '<select id="pir-platform" aria-label="Platform"><option value="">All platforms</option>' + Object.keys(plats).map(function (k) { return '<option value="' + k + '"' + (p.platform === k ? ' selected' : '') + '>' + escapeHtml(PIR_PLATFORM[k] || k) + ' (' + plats[k] + ')</option>'; }).join('') + '</select>';
        })() +
        '<input type="search" id="pir-search" placeholder="Search case ID, link, channel, account or notice" value="' + escapeHtml(p.q || '') + '">' +
      '</div>' +
      table;
  }

  function pirFieldHtml(i, key, label, val, opts) {
    opts = opts || {};
    var attrs = ' data-pir-sec="' + i + '" data-pir-key="' + key + '"';
    var input = opts.textarea
      ? '<textarea rows="' + (opts.rows || 3) + '"' + attrs + ' placeholder="' + escapeHtml(opts.ph || '') + '">' + escapeHtml(val) + '</textarea>'
      : '<input type="text"' + attrs + ' value="' + escapeHtml(val) + '" placeholder="' + escapeHtml(opts.ph || '') + '">';
    return '<label class="pir-field' + (opts.wide ? ' pir-wide' : '') + '"><span>' + label + '</span>' + input + (opts.hint ? '<span class="field-hint">' + opts.hint + '</span>' : '') + '</label>';
  }

  // ── One link in, evidence out (2026-12-16, "can't we just give a link and it
  // scrapes the channel ... if the link is public and scrapable, otherwise we
  // will give the inputs ourselves"). Three sources, merged: Telegram's public
  // page (name, members, id; matching posts when the preview is on), what the
  // scanner saved for that link (posts and files it read with its account),
  // and the find itself (reasons, sample posts, files). Read-only.
  function pirGather(link) {
    var p = state.piracy, k = pirKey(link);
    var cand = p.candidates.filter(function (c) { return pirKey(c.link) === k; })[0] || null;
    var logged = p.rows.filter(function (r) { return pirKey(r.link) === k; })[0] || null;
    var caps = (p.captures || []).filter(function (c) { return pirKey(c.channel_link) === k; });
    return api('/team-piracy', { method: 'POST', body: JSON.stringify({ action: 'gather', link: link }) })
      .catch(function (err) { return { error: err.message }; })
      .then(function (g) {
        var posts = [], files = [], why = [], seen = {};
        var addPost = function (l, date) { if (l && !seen[l]) { seen[l] = 1; posts.push({ link: l, date: date || null }); } };
        var addFile = function (f) { f = String(f || '').replace(/\s*\([^)]*\)$/, '').trim(); if (f && files.indexOf(f) === -1) files.push(f); };
        (g.matched || []).forEach(function (m) { addPost(m.link, m.date); (m.files || []).forEach(addFile); (m.why || []).forEach(function (w) { if (why.indexOf(w) === -1) why.push(w); }); });
        caps.forEach(function (c) { addPost(c.post_link, c.posted_at); addFile(c.file_name); });
        if (cand) { (cand.sample_links || []).forEach(function (l) { addPost(l); }); (cand.file_names || []).forEach(addFile); }
        var members = String(g.extra || '').split('·')[0].trim();
        var subs = (members.match(/^([\d\s.,]+[KM]?)/i) || [])[1];
        return {
          link: link, error: g.error || null, gone: !!g.gone, isPublic: !!g.previewOn, kind: g.kind === 'invite' ? 'invite' : (cand && cand.kind) || (/members/.test(members) ? 'group' : 'channel'),
          name: (cand && cand.title) || g.title || (g.username ? '@' + g.username : link.replace('https://', '')),
          members: members, subs: subs ? subs.replace(/\s/g, '').replace(/,/g, '') : (cand && cand.subscribers ? String(cand.subscribers) : ''),
          channelId: g.channelId || (logged && logged.channel_tg_id) || null,
          posts: posts.slice(0, 12), files: files.slice(0, 8), why: why, reasons: cand && Array.isArray(cand.reasons) ? cand.reasons : [],
          fromPublic: (g.matched || []).length, fromScanner: caps.length + (cand && cand.sample_links ? cand.sample_links.length : 0), logged: logged,
        };
      });
  }
  // From New finds / Parked: open the legal notice and add each link.
  function pirLegalFor(links) {
    var p = state.piracy;
    if (!p.legal) p.legal = pirNewLegal();
    if (!p.legal.v) p.legal = pirLegalUpgrade(p.legal);
    p.menuOpen = {}; p.sub = 'notice'; p.noticeMode = 'legal'; p.msg = null; render(); window.scrollTo(0, 0);
    return links.reduce(function (pr, l) { return pr.then(function () { return pirAddByLink(l, 'legal'); }); }, Promise.resolve());
  }
  function pirGatherFound(ev) { return ev.posts.length > 0 || ev.files.length > 0 || ev.reasons.length > 0; }
  function pirGatherNature(ev) {
    var b = pirB();
    var s = 'Distributes ' + b.name + '\'s paid course material' + (ev.files.length ? ', including files such as ' + ev.files.slice(0, 3).map(function (f) { return '"' + f + '"'; }).join(', ') : '') +
      (ev.why.length ? '; its posts carry ' + ev.why.slice(0, 3).join(', ') : '') + (ev.members ? ', to ' + ev.members : '') + '.';
    if (!ev.files.length && !ev.why.length && ev.reasons.length) s = ev.reasons.slice(0, 3).join('. ') + '.';
    return s;
  }
  function pirGatherSummary(ev) {
    if (ev.error) return 'Could not read Telegram (' + ev.error + ').' + (pirGatherFound(ev) ? ' Used what the scanner had.' : ' Fill it in by hand.');
    if (ev.gone) return 'This link no longer opens on Telegram (removed or renamed).' + (pirGatherFound(ev) ? ' Used what the scanner saved before.' : '');
    var src = [];
    if (ev.fromPublic) src.push(ev.fromPublic + ' post' + (ev.fromPublic === 1 ? '' : 's') + ' with our material on its public page');
    if (ev.fromScanner) src.push(ev.fromScanner + ' post' + (ev.fromScanner === 1 ? '' : 's') + ' the scanner saved');
    if (src.length) return 'Found ' + src.join(' and ') + '.';
    if (ev.reasons.length) return 'No posts of ours were saved for it (the scanner flagged it because: ' + ev.reasons[0] + '). Add the post links yourself.';
    return (ev.isPublic ? 'Its public page has nothing of ours in the recent posts, and the scanner has nothing on it.' : 'It is private (Telegram shows only its name' + (ev.members ? ' and size' : '') + '), and the scanner has nothing on it.') + ' Add the post links and why it is piracy yourself.';
  }
  // The paste box at the top of both notice forms.
  function renderPirLinkBox(mode) {
    var g = state.piracy.gather || {};
    return '<div class="pg-box"><label class="pg-label" for="pg-link">Paste a channel, group or invite link</label>' +
      '<div class="pg-row"><input type="url" id="pg-link" inputmode="url" autocomplete="off" placeholder="https://t.me/…" value="' + escapeHtml(g.link || '') + '"' + (g.busy ? ' disabled' : '') + '>' +
      '<button type="button" class="btn btn-primary" id="pg-go" data-mode="' + mode + '"' + (g.busy ? ' disabled' : '') + '>' + (g.busy ? 'Reading the channel…' : 'Add it') + '</button></div>' +
      (g.msg ? '<div class="pg-msg' + (g.warn ? ' warn' : '') + '">' + escapeHtml(g.msg) + '</div>' : '<div class="field-hint">We read its public page and add what the scanner already saved. If it is private and we have nothing on it, you fill it in.</div>') + '</div>';
  }
  function pirAddByLink(link, mode, quiet) {
    var p = state.piracy;
    link = pirNorm(String(link || '').trim());
    p.gather = { link: link };
    if (!/^https:\/\/t\.me\//.test(link)) { p.gather = { link: link, msg: 'Paste a Telegram link (https://t.me/…).', warn: true }; if (!quiet) render(); return Promise.resolve(); }
    var held = pirHeldWhy(link);
    if (held) { p.gather = { link: link, msg: 'This one is on hold (' + held + '). Release the hold first.', warn: true }; if (!quiet) render(); return Promise.resolve(); }
    var already = mode === 'legal' ? (p.legal.channels || []).some(function (x) { return String(x.links || '').split('\n').some(function (l) { return pirKey(l) === pirKey(link); }); })
      : p.draft.sections.some(function (x) { return x.link && pirKey(x.link) === pirKey(link); });
    if (already) { p.gather = { link: '', msg: 'That channel is already in this notice.', warn: true }; if (!quiet) render(); return Promise.resolve(); }
    p.gather.busy = true; if (!quiet) render();
    return pirGather(link).then(function (ev) {
      var found = pirGatherFound(ev);
      if (mode === 'legal') {
        var l = p.legal, rows = l.channels = l.channels || [];
        rows.push({ name: ev.name, meta: [ev.kind === 'invite' ? 'Private invite link' : ev.isPublic ? 'Public ' + ev.kind : 'Private ' + ev.kind, ev.channelId ? 'ID ' + ev.channelId : '', ev.members ? ev.members + ' (' + pirFmtDate(pirToday()) + ')' : ''].filter(Boolean).join(' | '),
          detail: pirGatherNature(ev), links: [link].concat(ev.posts.map(function (x) { return x.link; })).join('\n') });
        (p.lgOpen = p.lgOpen || {})[rows.length - 1] = !ev.posts.length;
        if (ev.logged && ev.logged.status === 'removed') l.repeat = l.repeat || false;
        pirLegalAutosave();
      } else {
        var d = p.draft;
        d.sections = d.sections.filter(function (x) { return x.link || x.name || x.nature; });
        var sec = pirNewSection();
        sec.name = ev.name; sec.link = link; sec.subs = ev.subs; sec.scope = ev.kind === 'invite' ? 'suspected' : 'whole';
        sec.messages = ev.posts.map(function (x) { return x.link; }).join('\n'); sec.nature = found ? pirGatherNature(ev) : '';
        d.sections.push(sec);
        p.secOpen = {}; if (!ev.posts.length) p.secOpen[d.sections.length - 1] = true;
        pirSaveDraft();
      }
      p.gather = { link: '', msg: '"' + ev.name + '" added. ' + pirGatherSummary(ev), warn: !ev.posts.length };
      render();
    });
  }

  // Report page (2026-12-16, "can be better organized and more intuitive"):
  // three numbered parts in the order of the work. 1 the channels, each a
  // one-line row you open only to edit; the notice-wide wording folded away.
  // 2 send it: copy subject and text, where to email it. 3 mark it sent.
  function renderPiracyNotice() {
    var p = state.piracy;
    var d = p.draft, open = p.secOpen || (p.secOpen = {});
    var filled = d.sections.filter(function (x) { return x.link; }).length;
    var secs = d.sections.map(function (sec, i) {
      var isOpen = open[i] !== undefined ? open[i] : !sec.link;
      return '<div class="rp-sec' + (isOpen ? ' open' : '') + '" data-sec="' + i + '">' +
        '<button type="button" class="rp-sec-top js-rp-sec" data-sec="' + i + '" aria-expanded="' + isOpen + '"><span class="rp-sec-n">' + (i + 1) + '</span><span class="rp-sec-sum" id="pir-sec-sum-' + i + '">' + pirSecSummary(sec) + '</span>' +
          '<span class="rp-sec-edit">' + (isOpen ? 'Done' : 'Edit') + '</span></button>' +
        (isOpen ? '<div class="pir-grid rp-sec-body">' +
          pirFieldHtml(i, 'name', 'Channel name', sec.name, { ph: 'e.g. ' + pirB().name + ' - Latest Course 2027' }) +
          pirFieldHtml(i, 'link', 'Channel link or private ID', sec.link, { ph: 'e.g. https://t.me/PirateChannel or -1002230080912' }) +
          pirFieldHtml(i, 'subs', 'Subscribers', sec.subs, { ph: 'e.g. 1255' }) +
          '<label class="pir-field"><span>What to ask for</span><select data-pir-sec="' + i + '" data-pir-key="scope">' +
            [['whole', 'Remove the whole channel'], ['messages', 'Remove just these messages'], ['suspected', 'Suspected: ask Telegram to review']].map(function (o) {
              return '<option value="' + o[0] + '"' + (sec.scope === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
            }).join('') + '</select></label>' +
          pirFieldHtml(i, 'messages', sec.scope === 'whole' ? 'Sample message links' : 'Message links', sec.messages, { textarea: true, wide: true, ph: 'One link per line, e.g.\nhttps://t.me/c/4492823345/640', hint: 'For a private channel, copy the message link (it looks like https://t.me/c/ID/123).' }) +
          pirFieldHtml(i, 'nature', 'Why it is piracy (nature of infringement)', sec.nature, { textarea: true, wide: true, ph: 'e.g. Distributes ' + pirB().name + '\'s paid lectures and PDFs, uses the ' + pirB().name + ' logo as its profile picture, posts viewed 2,000+ times.', hint: 'The scanner wrote a first draft. Rewrite it in your own words: the ' + escapeHtml(pirB().name) + ' logo or name, file names, prices, views and subscribers.' }) +
          pirFieldHtml(i, 'accounts', 'Accounts behind it', sec.accounts, { textarea: true, wide: true, rows: 2, ph: 'e.g. https://t.me/DincForge – uploader\nhttps://t.me/Piratedman01 – seller' }) +
          (sec.scope === 'whole' ? '<label class="pir-check pir-wide"><input type="checkbox" data-pir-sec="' + i + '" data-pir-key="actAccounts"' + (sec.actAccounts ? ' checked' : '') + '> Ask Telegram to act against these accounts too</label>' : '') +
          '<div class="pir-wide rp-sec-actions"><button type="button" class="btn btn-small js-pir-sec-remove" data-i="' + i + '">Remove this channel</button></div>' +
        '</div>' : '') + '</div>';
    }).join('');
    var part = function (n, title, hint, body, dim) {
      return '<section class="rp-part' + (dim ? ' dim' : '') + '"><div class="rp-part-h"><span class="rp-part-n">' + n + '</span><div><div class="rp-part-t">' + title + '</div>' + (hint ? '<div class="field-hint">' + hint + '</div>' : '') + '</div></div>' + body + '</section>';
    };
    // 2026-12-16 ("can the ui under the report section be better"): the
    // channels confirmed in Review are offered here, inside step 1, and an
    // untouched blank channel is not shown as an open form.
    var blank = function (x) { return !['name', 'link', 'subs', 'messages', 'nature', 'accounts'].some(function (k) { return String(x[k] || '').trim(); }); };
    var allBlank = d.sections.every(blank) && !Object.keys(open).some(function (k) { return open[k]; });
    var inDraft = {}; d.sections.forEach(function (x) { if (x.link) inDraft[pirKey(x.link)] = 1; });
    var ready = p.candidates.filter(function (x) { return x.status === 'pending' && !inDraft[pirKey(x.link)]; });
    var readyBox = ready.length ? '<div class="rp-ready"><div><b>' + ready.length + ' channel' + (ready.length === 1 ? '' : 's') + ' you confirmed in Review ' + (ready.length === 1 ? 'is' : 'are') + ' ready</b>' +
        '<ul>' + ready.slice(0, 6).map(function (x) { return '<li>' + escapeHtml(x.title || x.link.replace('https://', '')) + '</li>'; }).join('') + (ready.length > 6 ? '<li>and ' + (ready.length - 6) + ' more</li>' : '') + '</ul>' +
        (filled ? '<div class="field-hint">This starts a new notice with ' + (ready.length === 1 ? 'it' : 'them') + '. The one below is kept under Saved notices.</div>' : '') + '</div>' +
        '<button type="button" class="btn btn-primary" id="pir-draft-ready">' + (filled ? 'Start a notice with ' + (ready.length === 1 ? 'it' : 'them') : 'Add ' + (ready.length === 1 ? 'it' : 'them') + ' to this notice') + '</button></div>' : '';
    var one = part(1, 'Check the channels', filled ? filled + ' channel' + (filled === 1 ? '' : 's') + ' in this notice. Open one to check it.' : 'Paste a link, or start with the channels you confirmed in Review.',
      renderPirLinkBox('takedown') +
      (filled ? '' : readyBox) +
      (d.sections.length && !allBlank ? '<div class="rp-secs">' + secs + '</div>' : '') +
      '<div class="rp-row"><button type="button" class="btn btn-small" id="pir-add-sec">+ Add one by hand</button>' +
      (filled ? '<button type="button" class="linklike" id="pir-clear">Start over with an empty notice</button>' : '') + '</div>' +
      '<details class="rp-more"><summary>Notice wording <span class="field-hint">name, subject, opening line, course, signature</span></summary>' +
        '<div class="pir-grid">' +
          '<label class="pir-field"><span>Notice name (for the log)</span><input type="text" data-pir-top="label" value="' + escapeHtml(d.label) + '"></label>' +
          '<label class="pir-field"><span>Subject: unauthorized…</span><select data-pir-top="kind">' +
            ['Distribution', 'Promotion', 'Sale', 'Distribution and Sale'].map(function (k) { return '<option' + (d.kind === k ? ' selected' : '') + '>' + k + '</option>'; }).join('') +
          '</select></label>' +
          '<label class="pir-field pir-wide"><span>"It has come to our attention that…"</span><textarea rows="2" data-pir-top="description" placeholder="the Telegram channels listed below are distributing ' + escapeHtml(pirB().name) + '\'s paid courses for free and selling them for ₹1,000">' + escapeHtml(d.description) + '</textarea><span class="field-hint">"…without our authorization." is added after it.</span></label>' +
          '<label class="pir-field pir-wide"><span>Course to point to</span><select data-pir-top="course">' +
            pirCourses().map(function (c) { return '<option value="' + escapeHtml(c[0]) + '"' + (d.course === c[0] ? ' selected' : '') + '>' + escapeHtml(c[1]) + '</option>'; }).join('') +
          '</select></label>' +
          '<label class="pir-field pir-wide"><span>Signature (shared by the whole team)</span><textarea id="pir-sig-text" rows="6">' + escapeHtml(p.signature || pirDefaultSignature()) + '</textarea></label>' +
          '<div class="pir-wide"><button type="button" class="btn btn-small" id="pir-sig-save"' + (p.sigSaving ? ' disabled' : '') + '>' + (p.sigSaving ? 'Saving…' : 'Save signature') + '</button></div>' +
        '</div></details>' +
      (filled ? readyBox : ''));
    return '<div class="rp">' + one + '<div id="pir-out">' + renderPiracyPreview() + '</div></div>';
  }

  function renderPiracyPreview() {
    var p = state.piracy;
    var n = pirBuildNotice(p.draft, p.rows);
    var w = n.warnings.length ? '<div class="pir-warnings">' + n.warnings.map(function (x) {
      return '<div class="pir-warn pir-warn-' + x.type + '">' + (x.type === 'dup' ? '🔁 ' : x.type === 'invite' ? '⚠️ ' : x.type === 'mismatch' ? '⚠️ ' : x.type === 'hold' ? '⛔ ' : '💡 ') + escapeHtml(x.text) + '</div>';
    }).join('') + '</div>' : '';
    var ready = n.sections.length > 0;
    var part = pirPart;
    if (n.held && n.held.length) return part(2, 'Send it', '', w + '<div class="pool-hold">This notice names ' + n.held.length + ' link' + (n.held.length === 1 ? '' : 's') + ' on hold for an investigation, so it can\'t be sent or logged. Remove ' + (n.held.length === 1 ? 'it' : 'them') + ' from the notice, or release the hold under Investigate.</div>');
    if (!ready) return part(2, 'Send it', 'Add a channel above first.', '', true) + part(3, 'Mark it sent', '', '', true);
    var to = pirB().notice_to || 'grievance-in@telegram.org';
    var two = part(2, 'Send it', 'From ' + escapeHtml(pirB().email || 'support@taai.live') + ', as one email.',
      w +
      '<ol class="rp-send">' +
        '<li><span>Email it to <b>' + to + '</b></span><button type="button" class="btn btn-small" id="rp-copy-to" data-to="' + to + '">Copy address</button></li>' +
        '<li><span>Paste the subject</span><button type="button" class="btn btn-small" data-pir-copy="subject">Copy subject</button></li>' +
        '<li><span>Paste the notice as the email text</span><button type="button" class="btn btn-small btn-primary" data-pir-copy="body">Copy notice</button></li>' +
        '<li><span>Attach the screenshots and your proof of ownership, then send</span></li>' +
      '</ol>' +
      '<details class="rp-more"><summary>Read the notice before sending</summary>' +
        '<textarea readonly class="pir-out-subject" id="pir-subject">' + escapeHtml(n.subject) + '</textarea>' +
        '<textarea readonly class="pir-out-body" id="pir-body">' + escapeHtml(n.body) + '</textarea>' +
      '</details>');
    var three = part(3, 'Mark it sent', 'The links go into the log with a case ID, and Follow up checks whether Telegram removed them.',
      '<button type="button" class="btn btn-primary" id="pir-log-add"' + (p.saving ? ' disabled' : '') + '>' + (p.saving ? 'Adding…' : 'I sent it: add these ' + n.sections.length + ' to the log') + '</button>');
    return two + three;
  }


  // Four tabs in the order the work goes (2026-12-13): Review (scanner
  // finds) -> Act (parked finds, saved notices, writing a notice) ->
  // Takedowns (the log and its evidence) -> Cases (pirate networks, imported
  // case records, the map). Activity and Settings sit to the right.
  // Regrouped 2026-12-15 to follow the work: Inbox (finds to judge) -> Notices
  // (write and send) -> Takedowns (did it work?) -> Investigate (who is behind it).
  // Piracy is organised around the routine (2026-12-16, "too overwhelming,
  // we need an established workflow"): Workflow = the 3 steps you repeat
  // after a scan (Review, Report, Follow up) plus an Overview that says what
  // to do next; Records = what clients and lawyers get; Investigate = the
  // deeper tools. Parked finds and saved notices hang off their step.
  // Tabs ARE the routine (2026-12-16, "restructure the piracy page tabs based
  // on workflow" / "it still doesn't make sense"): Overview, then the four
  // steps in order, each page living under exactly one step. History and
  // Settings sit apart on the right.
  var PIR_GROUPS = [
    { key: 'home', label: 'Overview', subs: [['home', 'Overview']] },
    { key: 'find', n: 1, label: 'Find', subs: [['radar', 'Scan and this week'], ['network', 'Connections'], ['cases', 'Pirate groups']] },
    { key: 'review', n: 2, label: 'Review', subs: [['found', 'New finds'], ['pool', 'Parked']] },
    { key: 'report', n: 3, label: 'Report', subs: [['notice', 'Takedown to Telegram'], ['legal', 'Legal notice to pirates'], ['drafts', 'Saved notices'], ['evidence', 'Proof']] },
    { key: 'follow', n: 4, label: 'Follow up', subs: [['stillup', 'Replies and still up'], ['sent', 'Notices sent'], ['log', 'All links'], ['results', 'Results']] },
  ];
  function pirGroupOf(sub) {
    for (var i = 0; i < PIR_GROUPS.length; i++) {
      var g = PIR_GROUPS[i];
      if (g.subs.some(function (s) { return s[0] === sub; }) || (g.hidden || []).indexOf(sub) !== -1) return g;
    }
    return null;
  }
  // Where the routine stands: one place for the numbers the Overview, the
  // step bar and the tab badge use.
  function pirFlow() {
    var p = state.piracy;
    var lastRun = (p.runs || []).reduce(function (a, r) { return r.ran_at && (!a || r.ran_at > a) ? r.ran_at : a; }, null);
    var scanDays = lastRun ? Math.floor((Date.now() - Date.parse(lastRun)) / 86400000) : null;
    return {
      lastRun: lastRun, scanDays: scanDays,
      fresh: p.candidates.filter(function (c) { return c.status === 'new'; }).length,
      ready: p.candidates.filter(function (c) { return c.status === 'pending'; }).length,
      parked: p.candidates.filter(function (c) { return c.status === 'hold'; }).length,
      drafts: ((p.pool && p.pool.drafts) || []).filter(function (d) { return d.status === 'draft'; }).length,
      up: pirStillUpRows().length,
      upSteps: (function () { var t = pirToday(), c = { wait: 0, again: 0, gac: 0, legal: 0 }; pirStillUpRows().forEach(function (r) { c[pirUpStep(r, t)]++; }); return c; })(),
      cameBack: (p.families || []).filter(function (f) { return f.came_back; }).length,
      lastCheck: pirLastChecked(p.rows),
      total: p.rows.length,
      removed: p.rows.filter(function (r) { return r.status === 'removed'; }).length,
      waiting: p.noticeTrackReady ? pirTrackedNotices().filter(function (n) { return pirNoticeState(n).open; }).length : 0,
      late: p.noticeTrackReady ? pirTrackedNotices().filter(function (n) { var st = pirNoticeState(n); return st.open && st.late; }).length : 0,
    };
  }
  // One plain line per page (2026-12-16, "intuitive for even a layman"):
  // what the page is for and when to open it.
  var PIR_WHAT = {
    home: 'Start here. It tells you the one thing to do next.',
    found: 'The scanner found channels that might be sharing our courses. Look at each one and answer yes or no.',
    pool: 'Finds you put aside: to report later, or kept quiet while someone investigates.',
    notice: 'Ask Telegram to remove the channels: write the takedown email, send it from the support mailbox, then mark it sent here.',
    legal: 'A formal notice to the pirates themselves: stop, delete everything and confirm, or face legal action. Separate from the takedown to Telegram; send either or both.',
    drafts: 'Takedown emails and legal notices you started and saved.',
    stillup: 'After sending: note Telegram\'s replies, and report again anything that is still up.',
    log: 'Every link we have ever reported, and whether it is still up. Tap a row for details.',
    sent: 'Every takedown email we sent, with its ID and what Telegram did about it.',
    evidence: 'Screenshots and videos that prove the piracy, kept safe for a lawyer or the police.',
    results: 'How well takedowns are working: how many were removed and how fast.',
    cases: 'Channels run by the same people, grouped so we can act on all of them at once.',
    network: 'A picture of which pirate channels and people are linked to each other.',
    radar: 'Run a scan to look for new pirate channels, and see what changed in the last 7 days.',
    activity: 'A record of everything anyone did here, with who and when. It cannot be edited.',
    settings: 'Who we protect, where notices go, and what words the scanner searches for. Rarely needs changing.',
  };
  function renderPiracyTabs() {
    var p = state.piracy;
    if (p.sub === 'records') p.sub = 'cases';
    var f = pirFlow(), g = pirGroupOf(p.sub);
    var badge = {
      find: f.scanDays === null || f.scanDays >= 3 ? 'scan due' : '',
      review: f.fresh ? f.fresh + ' new' : f.parked ? f.parked + ' parked' : '',
      report: f.ready ? f.ready + ' ready' : f.drafts ? f.drafts + ' saved' : '',
      follow: f.late ? f.late + ' late' : f.up ? f.up + ' still up' : f.waiting ? f.waiting + ' waiting' : '',
    };
    var steps = '<nav class="pir-steps pir-steps-top" aria-label="Takedown steps">' + PIR_GROUPS.map(function (x, i) {
      var on = g === x, c = badge[x.key], done = x.n && !c;
      if (!x.n) return '<button type="button" class="pir-step pir-step-home' + (on ? ' on' : '') + '" data-pirtab="home"' + (on ? ' aria-current="page"' : '') + '>Overview</button>';
      return '<span class="pir-step-arrow" aria-hidden="true">›</span><button type="button" class="pir-step' + (on ? ' on' : '') + (done ? ' done' : '') + '" data-pirtab="' + x.subs[0][0] + '" data-pirgroup="' + x.key + '"' + (on ? ' aria-current="page"' : '') + '>' +
        '<span class="pir-step-n">' + (done ? '✓' : x.n) + '</span>' + x.label + (c ? ' <span class="pir-step-c">' + escapeHtml(c) + '</span>' : '') + '</button>';
    }).join('') + '</nav>';
    var side = '<div class="pir-side-links"><button type="button" class="linklike' + (p.sub === 'activity' ? ' on' : '') + '" data-pirtab="activity">History</button><button type="button" class="linklike' + (p.sub === 'settings' ? ' on' : '') + '" data-pirtab="settings">Settings</button></div>';
    var second = g && g.subs.length > 1 ? '<div class="pir-subswitch">' + g.subs.map(function (x) {
      var on = x[0] === 'legal' ? p.sub === 'notice' && p.noticeMode === 'legal' : x[0] === 'notice' ? p.sub === 'notice' && p.noticeMode !== 'legal' : p.sub === x[0];
      return '<button type="button" class="' + (on ? 'active' : '') + '" data-pirtab="' + x[0] + '">' + x[1] + '</button>';
    }).join('') + '</div>' : '';
    var wk = p.sub === 'notice' && p.noticeMode === 'legal' ? 'legal' : p.sub;
    var what = PIR_WHAT[wk] ? '<div class="pg-what"><span aria-hidden="true">ⓘ</span> ' + escapeHtml(PIR_WHAT[wk]) + '</div>' : '';
    return '<div class="pir-topnav">' + steps + '</div><div class="pir-subrow">' + (second || '<span></span>') + side + '</div>' + what;
  }
  // Overview: the routine as a checklist, the next step highlighted.
  function renderPirHome() {
    var p = state.piracy;
    if (!p.loaded) return '<div class="field-hint">Loading…</div>';
    var f = pirFlow(), sc = (p.scan && p.scan.data) || {};
    var ago = function (d) { return d === null ? 'never' : d < 1 ? 'today' : d === 1 ? 'yesterday' : d + ' days ago'; };
    var steps = [
      { key: 'scan', title: 'Find', todo: f.scanDays === null || f.scanDays >= 3,
        text: 'Last scan ' + ago(f.scanDays) + '.' + (f.scanDays !== null && f.scanDays < 3 ? ' Nothing to do until the next scan.' : ' Run one to look for new pirate channels.'),
        btn: null, extra: renderPirScanCtl() || '<span class="field-hint">Loading the scanner…</span>' },
      { key: 'found', title: 'Review new finds', todo: f.fresh > 0,
        text: f.fresh ? f.fresh + ' find' + (f.fresh === 1 ? '' : 's') + ' to look at, one at a time: is it piracy, yes or no?' : 'Nothing new to review.',
        btn: f.fresh ? ['found', 'Start reviewing'] : null,
        side: f.parked ? ['pool', f.parked + ' on hold'] : null },
      { key: 'notice', title: 'Send the takedown notice', todo: f.ready > 0,
        text: f.ready ? f.ready + ' confirmed pirate channel' + (f.ready === 1 ? ' is' : 's are') + ' ready. They go into one notice to Telegram.' : f.drafts ? 'Nothing new is ready. ' + f.drafts + ' saved notice' + (f.drafts === 1 ? ' was' : 's were') + ' never sent.' : 'Nothing ready to report.',
        btn: f.ready ? ['draft-ready', 'Write the notice'] : f.drafts ? ['drafts', 'Open saved notices'] : null },
      { key: 'stillup', title: 'Follow up', todo: f.up > 0 || f.late > 0,
        text: (f.waiting ? f.waiting + ' notice' + (f.waiting === 1 ? ' is' : 's are') + ' with the Grievance Officer' + (f.late ? ', ' + f.late + ' past a deadline' : '') + '. ' : '') +
          (f.up ? f.up + ' reported link' + (f.up === 1 ? ' is' : 's are') + ' still up' + (f.cameBack ? ' and ' + f.cameBack + ' came back after removal' : '') + '.' +
            (function () { var u = f.upSteps, b = [u.again && u.again + ' to report again', u.gac && u.gac + ' to escalate', u.legal && u.legal + ' for a legal notice'].filter(Boolean); return b.length ? ' Next: ' + b.join(', ') + '.' : ''; })()
            : 'Every reported link that can be checked is down.'),
        btn: f.up || f.waiting ? ['stillup', f.late ? 'Follow up now' : 'Open follow up'] : null,
        side: f.cameBack ? ['log:families', f.cameBack + ' came back'] : null },
    ];
    var next = steps.filter(function (x) { return x.todo; })[0];
    var rows = steps.map(function (x, i) {
      var isNext = x === next;
      var btn = x.btn ? '<button type="button" class="btn ' + (isNext ? 'btn-primary' : 'btn-small') + '" ' + (x.btn[0] === 'draft-ready' ? 'id="pir-draft-ready"' : 'data-pirgo="' + x.btn[0] + '"') + '>' + escapeHtml(x.btn[1]) + '</button>' : '';
      return '<li class="pir-flow-row' + (isNext ? ' next' : '') + (x.todo ? '' : ' done') + '">' +
        '<span class="pir-flow-n">' + (x.todo ? i + 1 : '✓') + '</span>' +
        '<div class="pir-flow-body"><div class="pir-flow-title">' + escapeHtml(x.title) + (isNext ? ' <span class="pir-flow-tag">Do this next</span>' : '') + '</div>' +
        '<div class="pir-flow-text">' + escapeHtml(x.text) + (x.side ? ' <button type="button" class="linklike" data-pirgo="' + x.side[0] + '">' + escapeHtml(x.side[1]) + ' ›</button>' : '') + '</div>' +
        (x.extra ? '<div class="pir-flow-extra">' + x.extra + '</div>' : '') + '</div>' +
        (btn ? '<div class="pir-flow-btn">' + btn + '</div>' : '') + '</li>';
    }).join('');
    var pct = f.total ? Math.round(f.removed / f.total * 100) : 0;
    return pirHealthHtml() + '<h3 class="cmp-h" style="margin-top:0;">' + (next ? 'Your takedown routine' : 'All caught up') + '</h3>' +
      '<div class="field-hint" style="margin:-4px 0 14px;">' + (next ? 'Go top to bottom. The highlighted step is the next thing to do.' : 'Nothing needs doing right now. Run a scan when you want fresh finds.') + '</div>' +
      '<ol class="pir-flow">' + rows + '</ol>' +
      '<details class="pir-sig pir-howto"><summary>New here? How this works</summary><div class="pir-howto-body">' +
        '<ol>' +
          '<li><b>Find.</b> A scanner reads Telegram and lists channels that might be sharing our paid courses. It never reports anything by itself.</li>' +
          '<li><b>Review.</b> You look at each find and answer: is it really our course? Only a yes goes further.</li>' +
          '<li><b>Report.</b> The page writes the takedown email for you. You copy it into the support mailbox, attach the proof, send it to Telegram\'s Grievance Officer, and press "I sent it".</li>' +
          '<li><b>Follow up.</b> Telegram must reply within 24 hours and remove the content within 72 hours (15 days at most). Note each reply here. If nothing happens, escalate to the Grievance Appellate Committee (a government body) within 30 days, and report again whatever is still up.</li>' +
        '</ol>' +
        '<div class="pir-howto-words"><b>Words used here</b><ul>' +
          '<li><b>Find</b>: a channel the scanner thinks may be pirating. Not confirmed until you say yes.</li>' +
          '<li><b>Notice</b>: the takedown email we send. Each gets an ID with the date and time it was sent and a random part, like TAAI-N-20261216-1432-K7Q2.</li>' +
          '<li><b>Case ID</b>: the ID of one reported link, like TAAI-TG-00042. Use it when talking to a lawyer.</li>' +
          '<li><b>Still up</b>: the link still works. <b>Removed</b>: Telegram took it down. <b>Private</b>: we can\'t see inside, so it can\'t be checked.</li>' +
          '<li><b>Proof (evidence)</b>: screenshots and videos, stored so nobody can change them without it showing.</li>' +
          '<li><b>Pirate group</b>: several channels run by the same people.</li>' +
          '<li><b>On hold</b>: someone is investigating, so no notice may be sent yet (the page blocks it).</li>' +
        '</ul></div>' +
      '</div></details>' +
      '<div class="pir-flow-sum">So far ' + f.total + ' links reported, ' + f.removed + ' removed (' + pct + '%).' +
      (f.lastCheck ? ' Links last checked ' + escapeHtml(pirFmtDate(new Date(f.lastCheck).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }))) + '.' : '') +
      ' <button type="button" class="linklike" data-pirtab="results">See results ›</button></div>';
  }
  // Health of the unattended jobs (2026-12-17): a failed or overdue scan and
  // the daily re-check of reported links. Problems first, in plain words with
  // the fix; when all is well, one quiet line.
  function pirHealthHtml() {
    var p = state.piracy, h = p.health || {}, f = pirFlow(), warn = [], ok = [];
    var when = function (t) { return t ? fmtIstDateTime(t) : ''; };
    var sc = h.scan;
    if (sc && sc.ok === false && (!f.lastRun || Date.parse(sc.at) > Date.parse(f.lastRun))) {
      var why = String(sc.why || 'it stopped with an error').trim().replace(/\.+$/, '');
      var fix = /logged in|session|auth/i.test(why) ? 'The scanner\'s Telegram login has expired. On the Mac, open piracy-scanner and run login.py, then scan again (on GitHub, also update the TG_SESSION secret).'
        : /github|secret/i.test(why) ? 'The scan button on GitHub isn\'t set up yet. Use the Mac for now, or follow "Connect this button" under Find.'
        : /flood|wait/i.test(why) ? 'Telegram asked the scanner to slow down. Wait a few hours, then scan again.'
        : 'Try the scan again. If it fails again, send the message above to whoever looks after the scanner.';
      var known = !/^Try the scan again/.test(fix);
      warn.push('<b>The last scan failed</b> (' + escapeHtml(when(sc.at)) + (sc.by ? ', on ' + escapeHtml(sc.by) : '') + '). ' + (known ? escapeHtml(fix) : 'It said: "' + escapeHtml(why) + '". ' + escapeHtml(fix)));
    }
    if (f.scanDays !== null && f.scanDays >= 7) warn.push('<b>No scan for ' + f.scanDays + ' days.</b> New pirate channels are only found when a scan runs.');
    var auto = (pirB().auto || {}).recheck !== false, rc = h.recheck;
    if (!auto) warn.push('<b>Reported links are not re-checked by themselves.</b> <button type="button" class="linklike" data-pirtab="settings">Turn it on in Settings ›</button>');
    else if (rc && rc.at && !rc.off && Date.now() - Date.parse(rc.at) > 2.5 * 86400000) warn.push('<b>The daily re-check of reported links last ran ' + escapeHtml(when(rc.at)) + '.</b> It should run every morning; check the site\'s scheduled functions in Netlify.');
    else if (rc && rc.at && !rc.off) ok.push('Reported links re-checked by themselves every morning: last ' + escapeHtml(when(rc.at)) + ', ' + (rc.checked || 0) + ' checked' + (rc.removed ? ', ' + rc.removed + ' removed' : '') + (rc.up ? ', ' + rc.up + ' still up' : '') + '.');
    else if (auto) ok.push('Reported links are re-checked by themselves every morning, 3, 7, 14 and 30 days after a notice.' + (h.ready === false ? '' : ' No run yet.'));
    if (!warn.length && !ok.length) return '';
    return '<div class="pir-health' + (warn.length ? ' bad' : '') + '">' + warn.map(function (t) { return '<div class="pir-health-row bad">' + t + '</div>'; }).join('') +
      ok.map(function (t) { return '<div class="pir-health-row">' + t + '</div>'; }).join('') + '</div>';
  }
  // Every confirmed find goes into one notice (Overview's "Write the notice"
  // and the Review step's tray), then they count as reported.
  function pirReadyBanner() {
    var p = state.piracy, inDraft = {};
    ((p.draft && p.draft.sections) || []).forEach(function (x) { if (x.link) inDraft[pirKey(x.link)] = 1; });
    var n = p.candidates.filter(function (x) { return x.status === 'pending' && !inDraft[pirKey(x.link)]; }).length;
    if (!n) return '';
    return '<div class="pir-ready-banner"><span><b>' + n + '</b> confirmed pirate channel' + (n === 1 ? ' is' : 's are') + ' waiting to be reported.</span><button type="button" class="btn btn-primary btn-small" id="pir-draft-ready">Put ' + (n === 1 ? 'it' : 'them') + ' in this notice</button></div>';
  }
  function pirDraftReady() {
    var p = state.piracy, ready = p.candidates.filter(function (x) { return x.status === 'pending'; });
    if (!ready.length) return;
    pirStartTakedown(pirSectionsFor(ready.map(memberFromCandidate)), pirFmtDate(pirToday()) + ' notice (' + ready.length + ' channel' + (ready.length === 1 ? '' : 's') + ')').then(function () {
      if (p.sub === 'notice') Promise.all(ready.map(function (x) { return pirSetCandStatus(x.id, 'confirmed', null).catch(function () {}); })).then(function () { if (p.sub === 'notice') render(); });
    });
  }
  // Cases: pirate networks made in /team, then the imported case records.
  function renderPiracyCases() {
    var p = state.piracy, c = p.pool;
    var nSug = (c.suggestions || []).length;
    var html = pirHead('Pirate groups', c.networks.length + ' network' + (c.networks.length === 1 ? '' : 's') + ' of channels run by the same people' + (nSug ? ', and ' + nSug + ' more the scanner thinks belong together' : '') + '. Act on a whole network at once: one notice, one legal notice, one case pack.',
      '<button type="button" class="btn btn-primary" id="pool-new-net"' + (c.ready ? '' : ' disabled') + '>+ New network</button>');
    if (!c.loaded) html += '<div class="field-hint">Loading…</div>';
    else if (!c.ready) html += '<div class="msg msg-error">Networks need the piracy_networks SQL at the end of supabase/schema.sql.</div>';
    if (c.creating) html += '<div class="ev-upload"><label>Name<input id="pool-net-name" placeholder="e.g. Batman / Educator679 ring"></label><label>Notes<textarea id="pool-net-notes" rows="2" placeholder="Who they are, how they operate, what we know"></textarea></label>' +
      '<label class="ev-check"><input type="checkbox" id="pool-net-hold"> Investigation going on: put on hold</label>' +
      '<div class="ev-actions"><button type="button" class="btn btn-primary" id="pool-net-create">Create</button><button type="button" class="btn" id="pool-net-cancel">Cancel</button></div></div>';
    if (c.loaded) html += c.networks.length ? c.networks.map(renderPoolNetwork).join('') : '<div class="field-hint">No pirate groups yet. Use "Add to network" on a find, on Connections, or "+ New network".</div>';
    if (c.loaded && (c.suggestions || []).length) {
      html += '<h3 class="cmp-h" style="margin:26px 0 4px;">Suggested networks <span class="field-hint">' + c.suggestions.length + '</span></h3>' +
        '<div class="field-hint" style="margin:0 0 10px;">Pirate and suspect channels that share an admin, an uploader, a ripper credit, a payment detail or a bot, or look like the same pirate. Check them on Connections before accepting.</div>' +
        c.suggestions.map(function (g, i) {
          return '<div class="pool-suggest"><div class="pool-suggest-chans">' + g.channels.map(function (x) {
            return '<a href="' + escapeHtml(x.link || '#') + '" target="_blank" rel="noopener noreferrer" class="pool-suggest-chan"><i style="background:' + (NET_STATE[x.state] || ['', '#888'])[1] + '"></i>' + escapeHtml(x.title) + '</a>';
          }).join('') + '</div>' +
            '<ul class="pir-reasons">' + g.why.map(function (t) { return '<li>' + escapeHtml(t) + '</li>'; }).join('') + '</ul>' +
            (g.inNetworks.length ? '<div class="field-hint">Some are already in: ' + escapeHtml(g.inNetworks.map(function (n) { return n.name; }).join(', ')) + '</div>' : '') +
            '<div class="pool-net-foot"><button type="button" class="btn btn-small btn-primary js-sug-accept" data-i="' + i + '">Create network</button>' +
            (g.inNetworks.length ? '<button type="button" class="btn btn-small js-sug-add" data-i="' + i + '">Add to a network…</button>' : '') +
            '<button type="button" class="linklike js-sug-dismiss" data-i="' + i + '">Not related</button></div></div>';
        }).join('');
    }
    html += '<details class="pir-sig" style="margin-top:22px;"' + (state.piracy.recOpen ? ' open' : '') + ' id="pir-rec-fold"><summary>Imported case records</summary><div style="margin-top:10px;">' + renderPiracyRecords() + '</div></details>';
    return html;
  }
  function renderPiracyPanel() {
    var p = state.piracy;
    if (!p.draft) p.draft = pirLoadDraft();
    if (p.loading && !p.loaded) return '<div class="card"><div class="field-hint">Loading…</div></div>';
    return '<div class="card">' +
      (p.error ? '<div class="msg msg-error">' + escapeHtml(p.error) + '</div>' : '') +
      (p.msg ? '<div class="msg msg-ok">' + escapeHtml(p.msg) + '</div>' : '') +
      (p.sub === 'notice' ? renderNoticeHead() + (p.noticeMode === 'legal' ? renderPiracyLegal() : renderPiracyNotice()) : p.sub === 'home' ? renderPirHome() : p.sub === 'pool' ? renderPiracyPool('finds') : p.sub === 'drafts' ? renderPiracyPool('drafts') : p.sub === 'sent' ? renderPirSent() : p.sub === 'stillup' ? renderPirStillUp() : p.sub === 'results' ? renderPirResults() : p.sub === 'found' ? renderPiracyFound() : p.sub === 'radar' ? renderPiracyRadar() : p.sub === 'evidence' ? renderPiracyEvidence() : p.sub === 'cases' ? renderPiracyCases() : p.sub === 'settings' ? renderPirSettings() : p.sub === 'activity' ? renderPiracyActivity() : p.sub === 'network' ? renderPiracyNetwork() : renderPiracyLog()) +
      renderPirNetPicker() +
    '</div>';
  }

  // ── Action pool, pirate networks and saved drafts (2026-12-13) ─────────
  // team-piracy-cases.js. Finds can be parked: "pending" (piracy, act later)
  // or "hold" (investigation going on). Networks group channels, people, bots,
  // payment IDs and cloud links; their state can be "investigating" too. Held
  // items can't go into a takedown or legal notice (the server refuses too).
  var NET_STATES = { pending: ['Yet to act', '#d97706'], investigating: ['Investigation: on hold', '#7c3aed'], acting: ['Action taken', '#2563eb'], closed: ['Closed', '#78716c'] };
  var MEMBER_KINDS = { channel: 'Channel', group: 'Group', invite: 'Invite link', person: 'Person', bot: 'Bot', payment: 'Payment ID', cloud: 'Cloud link', credit: 'Ripper credit', other: 'Other' };
  function loadPiracyCases() {
    var c = state.piracy.pool;
    c.loading = true;
    return api('/team-piracy-cases').then(function (d) {
      c.ready = d.ready !== false; c.networks = d.networks || []; c.drafts = d.drafts || []; c.suggestions = d.suggestions || []; c.loaded = true; c.loading = false; render();
    }).catch(function (err) { c.loading = false; c.loaded = true; c.error = err.message; render(); });
  }
  function casesApi(body) { return api('/team-piracy-cases', { method: 'POST', body: JSON.stringify(body) }); }
  // Everything on hold: pirKey(link) -> why.
  function pirHeld() {
    var p = state.piracy, held = {};
    p.candidates.forEach(function (c) { if (c.status === 'hold') held[pirKey(c.link)] = 'the find "' + (c.title || c.link) + '" is on hold' + (c.action_note ? ' (' + c.action_note + ')' : ''); });
    p.pool.networks.forEach(function (n) {
      if (n.state !== 'investigating') return;
      n.members.forEach(function (m) { if (m.link && /t\.me\//.test(m.link)) held[pirKey(m.link)] = 'the network "' + n.name + '" is under investigation'; });
    });
    return held;
  }
  function pirHeldWhy(link, held) {
    held = held || pirHeld();
    var k = pirKey(link); if (!k) return null;
    return held[k] || held[k.replace(/^(https:\/\/t\.me\/(?:c\/\d+|[^\/]+)).*$/, '$1')] || null;
  }
  function pirCandByKey() {
    var m = {}; state.piracy.candidates.forEach(function (c) { m[pirKey(c.link)] = c; }); return m;
  }
  function pirNetworksOf(link) {
    var k = pirKey(link);
    return state.piracy.pool.networks.filter(function (n) { return n.members.some(function (m) { return m.link && pirKey(m.link) === k; }); });
  }
  function memberFromCandidate(c) {
    return { key: pirKey(c.link), kind: c.kind === 'invite' ? 'invite' : c.kind === 'group' ? 'group' : 'channel', label: c.title || c.username || c.link.replace('https://', ''), link: c.link };
  }
  function memberFromNode(x) {
    var kind = x.type === 'person' ? 'person' : x.type === 'bot' ? 'bot' : x.type === 'credit' ? 'credit' : x.type === 'payment' ? 'payment' : (x.kind === 'group' ? 'group' : x.key.indexOf('invite:') === 0 ? 'invite' : 'channel');
    return { key: x.link ? pirKey(x.link) : x.key, kind: kind, label: netLabel(x), link: x.link || null, note: x.tgId && kind === 'person' ? 'Telegram ID ' + x.tgId : null };
  }
  // Typed by hand in a network: a Telegram link or @handle, a UPI ID, an email, a cloud link.
  function memberFromText(text, kind, role) {
    var t = String(text || '').trim(); if (!t) return null;
    var tgKinds = ['channel', 'group', 'invite', 'person', 'bot'];
    if (kind === 'payment') return { key: 'pay:' + t.toLowerCase(), kind: 'payment', label: t, role: role };
    if (/t\.me\//i.test(t) || /^@[A-Za-z]/.test(t) || (/^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(t) && tgKinds.indexOf(kind) !== -1)) {
      var link = pirNorm(t);
      return { key: pirKey(link), kind: tgKinds.indexOf(kind) !== -1 ? kind : 'channel', label: t.replace(/^https?:\/\//, ''), link: link, role: role };
    }
    if (/^https?:\/\//i.test(t)) return { key: 'cloud:' + t, kind: kind === 'other' ? 'other' : 'cloud', label: t.replace(/^https?:\/\//, '').slice(0, 80), link: t, role: role };
    if (/^[\w.-]+@[A-Za-z]+$/.test(t)) return { key: 'pay:' + t.toLowerCase(), kind: 'payment', label: t, role: role };
    if (/^[\w.+-]+@[\w-]+\.[\w.]+$/.test(t)) return { key: 'mail:' + t.toLowerCase(), kind: 'other', label: t, role: role || 'email' };
    return { key: 'other:' + t.toLowerCase(), kind: kind || 'other', label: t, role: role };
  }

  // Takedown notice sections for a set of members (channels become sections;
  // people and bots are the associated accounts of every section).
  function pirSectionsFor(members) {
    var byKey = pirCandByKey();
    var people = members.filter(function (m) { return (m.kind === 'person' || m.kind === 'bot') && m.link; });
    var accounts = people.map(function (m) { return m.link + (m.role ? ' – ' + m.role : m.kind === 'bot' ? ' – bot' : ''); }).join('\n');
    return members.filter(function (m) { return m.link && /t\.me\//.test(m.link) && ['channel', 'group', 'invite'].indexOf(m.kind) !== -1; }).map(function (m) {
      var c = byKey[pirKey(m.link)], sec = pirNewSection();
      sec.name = (c && c.title) || m.label || '';
      sec.link = m.link;
      sec.subs = c && c.subscribers ? String(c.subscribers) : '';
      sec.scope = m.kind === 'invite' ? 'suspected' : 'whole';
      sec.messages = c && Array.isArray(c.sample_links) ? c.sample_links.join('\n') : '';
      sec.nature = c && Array.isArray(c.reasons) && c.reasons.length ? c.reasons.join('. ') + '.' : (m.note || '');
      sec.accounts = accounts;
      return sec;
    });
  }
  // Opens a new saved takedown draft (keeps any unsaved one as a saved draft first).
  function pirStartTakedown(sections, title, networkId) {
    var p = state.piracy, held = pirHeld();
    var blocked = sections.filter(function (s) { return pirHeldWhy(s.link, held); });
    if (blocked.length) { p.error = blocked.length + ' of these ' + (blocked.length === 1 ? 'is' : 'are') + ' on hold (' + pirHeldWhy(blocked[0].link, held) + '). Release the hold first, or leave ' + (blocked.length === 1 ? 'it' : 'them') + ' out.'; render(); return Promise.resolve(); }
    if (!sections.length) { p.error = 'Nothing to put in a takedown notice: add a Telegram channel, group or invite link first.'; render(); return Promise.resolve(); }
    var d = pirNewDraft();
    d.label = title || d.label;
    d.description = (sections.length > 1 ? 'the Telegram channels listed below are' : 'the Telegram channel listed below is') + ' distributing ' + pirB().name + '\'s ' + pirB().content;
    d.sections = sections;
    return pirKeepUnsaved().then(function () {
      return casesApi({ action: 'save_draft', kind: 'takedown', title: d.label, network_id: networkId || null, body: d });
    }).then(function (res) {
      p.draft = d; p.draftId = res.draft.id; p.draftNet = networkId || null; p.draftSavedAt = res.draft.updated_at; pirSaveDraft(true);
      p.pool.drafts.unshift(res.draft);
      p.noticeMode = 'takedown'; p.sub = 'notice'; p.error = null;
      p.msg = 'Notice drafted with ' + sections.length + ' channel' + (sections.length === 1 ? '' : 's') + '. Open each one to check why it is piracy, then send it.';
      render(); window.scrollTo(0, 0);
    }).catch(function (err) { p.error = err.message; render(); });
  }
  // A notice being written without a saved draft is saved before another is opened.
  function pirKeepUnsaved() {
    var p = state.piracy, d = p.draft;
    if (p.draftId || !d || !d.sections.some(function (s) { return s.link || s.messages; })) return Promise.resolve();
    return casesApi({ action: 'save_draft', kind: 'takedown', title: d.label || 'Unsaved notice', body: d }).then(function (res) { p.pool.drafts.unshift(res.draft); })
      .catch(function () { /* held or offline: it stays in this browser */ });
  }
  var pirDraftTimer = null;
  function pirAutosave() {
    var p = state.piracy;
    if (!p.draftId) return;
    clearTimeout(pirDraftTimer);
    pirDraftTimer = setTimeout(function () {
      casesApi({ action: 'save_draft', id: p.draftId, kind: 'takedown', title: p.draft.label, network_id: p.draftNet, body: p.draft }).then(function (res) {
        p.draftSavedAt = res.draft.updated_at; p.draftErr = null;
        p.pool.drafts = p.pool.drafts.map(function (x) { return x.id === res.draft.id ? res.draft : x; });
        var el = document.getElementById('pir-draft-saved'); if (el) el.textContent = 'Saved ' + fmtIstDateTime(res.draft.updated_at);
      }).catch(function (err) { p.draftErr = err.message; var el = document.getElementById('pir-draft-saved'); if (el) { el.textContent = 'Not saved: ' + err.message; el.style.color = '#dc2626'; } });
    }, 1500);
  }
  var pirLegalTimer = null;
  function pirLegalAutosave() {
    var p = state.piracy;
    clearTimeout(pirLegalTimer);
    try { localStorage.setItem('taai_pir_legal', JSON.stringify({ id: p.legalId, net: p.legalNet, body: p.legal })); } catch (e) {}
    if (!p.legalId) return;
    pirLegalTimer = setTimeout(function () {
      casesApi({ action: 'save_draft', id: p.legalId, kind: 'legal', title: p.legal.title, network_id: p.legalNet, body: p.legal }).then(function (res) {
        p.pool.drafts = p.pool.drafts.map(function (x) { return x.id === res.draft.id ? res.draft : x; });
        var el = document.getElementById('pir-legal-saved'); if (el) { el.textContent = 'Saved ' + fmtIstDateTime(res.draft.updated_at); el.style.color = ''; }
      }).catch(function (err) { var el = document.getElementById('pir-legal-saved'); if (el) { el.textContent = 'Not saved: ' + err.message; el.style.color = '#dc2626'; } });
    }, 1500);
  }
  function pirOpenDraft(d) {
    var p = state.piracy;
    if (d.kind === 'legal') {
      p.legal = pirLegalUpgrade(d.body); p.legalId = d.id; p.legalNet = d.network_id; p.noticeMode = 'legal';
      try { localStorage.setItem('taai_pir_legal', JSON.stringify({ id: p.legalId, net: p.legalNet, body: p.legal })); } catch (e) {}
      p.sub = 'notice'; p.msg = null; render(); window.scrollTo(0, 0); return;
    }
    pirKeepUnsaved().then(function () {
      p.draft = Object.assign(pirNewDraft(), d.body || {}); if (!p.draft.sections || !p.draft.sections.length) p.draft.sections = [pirNewSection()];
      p.draftId = d.id; p.draftNet = d.network_id; p.draftSavedAt = d.updated_at; pirSaveDraft(true);
      p.noticeMode = 'takedown'; p.sub = 'notice'; p.msg = null; render(); window.scrollTo(0, 0);
    });
  }

  // ── Legal notice (cease and desist to the person). A plain draft for a
  // lawyer to check: blanks in [brackets] where we don't know something.
  // Legal notice to the pirates (2026-12-16): the format of TAAI's own
  // "Formal Copyright Enforcement Notice" (Drushta network, 6 Dec 2026):
  // letterhead, six numbered sections, then Schedule A (people, channels,
  // dated posts, the Neetu Singh precedent). Separate from the takedown
  // notice to Telegram; either can be sent without the other. Everything
  // case-specific lives in the draft (piracy_drafts), never in code.
  function pirNewLegal() {
    var b = pirB();
    return { v: 2, title: 'Legal notice ' + pirFmtDate(pirToday()), date: pirToday(), targets: '', course: b.legal_course || '', courseDesc: b.legal_course_desc || '', fee: b.legal_fee || '',
      through: '', extent: '', repeat: false, hours: '24', takedown: '', takedownOn: pirToday(), disclose: '',
      people: [], channels: [], events: [], precedent: true, replyTo: b.email || '' };
  }
  // Drafts saved before 2026-12-16 had free-text lists; keep what they said.
  function pirLegalUpgrade(body) {
    var l = Object.assign(pirNewLegal(), body || {});
    if (body && !body.v) {
      var lines = function (t) { return String(t || '').split('\n').map(function (x) { return x.trim(); }).filter(Boolean); };
      l.people = lines(body.to).map(function (x) { return { role: x, detail: '' }; });
      l.channels = lines(body.accounts).map(function (x) { return { name: x.replace(/^https?:\/\//, ''), meta: '', detail: '', links: x }; });
      l.events = lines(body.facts).map(function (x) { var m = x.match(/^([^:]{4,30}):\s*(.*)$/); return { when: m ? m[1] : '', where: '', summary: m ? m[2] : x, links: '' }; });
      if (lines(body.payments).length) l.people.push({ role: 'Payment IDs used', detail: lines(body.payments).join(', ') });
      l.v = 2;
    }
    ['people', 'channels', 'events'].forEach(function (k) { if (!Array.isArray(l[k])) l[k] = []; });
    return l;
  }
  function pirLegalFromNetwork(n) {
    var p = state.piracy, l = pirNewLegal(), byLog = {};
    p.rows.forEach(function (r) { byLog[pirKey(r.link)] = r; });
    var byCand = pirCandByKey();
    l.title = 'Legal notice: ' + n.name;
    var chans = n.members.filter(function (m) { return ['channel', 'group', 'invite'].indexOf(m.kind) !== -1; });
    l.people = n.members.filter(function (m) { return ['person', 'bot', 'payment'].indexOf(m.kind) !== -1 || m.key.indexOf('mail:') === 0; }).map(function (m) {
      return { role: (m.role ? m.role.charAt(0).toUpperCase() + m.role.slice(1) + ' ' : '') + (m.kind === 'payment' ? 'payment ID' : m.kind === 'bot' ? 'bot' : '') + (m.label ? ' "' + m.label + '"' : ''), detail: (m.link || m.label || '') + (m.note ? '. ' + m.note : '') };
    });
    l.channels = chans.map(function (m) {
      var c = m.link && byCand[pirKey(m.link)], r = m.link && byLog[pirKey(m.link)];
      return { name: (c && c.title) || m.label || '', meta: (MEMBER_KINDS[m.kind] || m.kind) + (c && c.subscribers ? ' | ' + Number(c.subscribers).toLocaleString('en-IN') + ' members (' + pirFmtDate(String(c.first_seen_at).slice(0, 10)) + ')' : ''),
        detail: (c ? 'Found sharing ' + pirB().name + ' content.' : '') + (r ? ' Reported to Telegram ' + pirFmtDate(r.first_reported_on || r.last_reported_on) + (r.status === 'removed' ? '; removed.' : r.status === 'up' ? '; still up when last checked.' : '.') : ''),
        links: [m.link].concat(c && Array.isArray(c.sample_links) ? c.sample_links.slice(0, 4) : []).filter(Boolean).join('\n') };
    });
    l.targets = chans.slice(0, 3).map(function (m) { return m.label || m.link; }).join(' / ');
    l.through = chans.length ? 'the Telegram channel' + (chans.length > 1 ? 's' : '') + ' ' + chans.slice(0, 3).map(function (m) { return '"' + (m.label || m.link) + '"' + (m.link ? ' (' + m.link + ')' : ''); }).join(', ') : '';
    l.takedown = chans.map(function (m) { return m.link; }).filter(Boolean).join('\n');
    var gone = chans.some(function (m) { var r = m.link && byLog[pirKey(m.link)]; return r && r.status === 'removed'; });
    l.repeat = gone;
    return l;
  }
  // One model, two renderings (plain text and the printable letter).
  function pirLegalDoc(l) {
    var b = pirB(), name = b.name, lines = function (t) { return String(t || '').split('\n').map(function (x) { return x.trim(); }).filter(Boolean); };
    var longDate = function (iso) { var m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? (+m[3]) + ' ' + ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][+m[2] - 1] + ' ' + m[1] : pirFmtDate(iso); };
    var date = longDate(l.date || pirToday()), hours = String(l.hours || '24').trim() || '24';
    var course = l.course || '[course]', fee = l.fee || '[official fee]';
    var td = lines(l.takedown), tdList = td.length ? td.join(', ').replace(/, ([^,]*)$/, (td.length > 2 ? ',' : '') + ' and $1') : '';
    var people = (l.people || []).filter(function (x) { return x.role || x.detail; });
    var chans = (l.channels || []).filter(function (x) { return x.name || x.detail || x.links; });
    var evs = (l.events || []).filter(function (x) { return x.when || x.summary || x.links; });
    var firstLink = function (x) { return lines(x.links)[0] || ''; };
    var autoTargets = chans.slice(0, 3).map(function (x) { return (/private/i.test(x.meta || '') ? 'Private ' : '') + 'Channel "' + (x.name || firstLink(x)) + '"' + ((x.meta || '').match(/ID \d+/) ? ' ' + (x.meta.match(/ID \d+/) || [''])[0] : ''); }).join(' / ');
    var autoThrough = chans.length ? 'the Telegram channel' + (chans.length > 1 ? 's' : '') + ' ' + chans.slice(0, 4).map(function (x) { var fl = firstLink(x); return '"' + (x.name || fl) + '"' + (fl && fl !== x.name ? ' (' + fl + ')' : ''); }).join(', ').replace(/, ([^,]*)$/, ' and $1') : '';
    var targets = String(l.targets || '').trim() || autoTargets;
    var subject = 'Unauthorized extraction, reproduction, and continued distribution of ' + name + ' copyrighted material' + (targets ? ' (' + targets + ')' : '') + ' and notice of intended legal action';
    var where = (b.lms_name ? b.lms_name + ' at ' : '') + (b.platform_url || b.website || '[course platform]');
    var intro = 'This communication concerns the unauthorized extraction, reproduction, and continued public distribution of ' + name + '\'s copyrighted paid "' + course + '"' + (l.courseDesc ? ' (' + l.courseDesc + ', hosted exclusively on ' + where + ')' : ' (hosted exclusively on ' + where + ')') +
      ' through ' + (String(l.through || '').trim() || autoThrough || '[the channels and groups named in Schedule A]') + '. Relevant digital evidence, including channel IDs, invite links, pinned message links, message post references, and unedited screenshots, has been compiled and preserved. A preliminary inventory is attached as Schedule A.';
    var sec = [];
    sec.push({ h: 'Demand for Compensation and Recovery of Damages', p: [name + '\'s ' + course + ' carries an official fee of ' + fee + ', and ' + (String(l.extent || '').trim().replace(/\.$/, '') || 'the course has been pirated and distributed without authorization through the channels and groups listed in Schedule A') + (l.repeat ? ', continuing a documented pattern of distributing replacement pirated channels after prior copyright removals by Telegram' : '') + '. ' +
      name + ' intends to seek full recovery of commercial damages calculated against the full course value and subscriber reach, accounts of profits or benefits derived from unauthorized distribution, applicable legal costs, injunctive relief, and other remedies available under law through appropriate civil proceedings.'] });
    sec.push({ h: 'Criminal Provisions', p: ['Section 63 of the Copyright Act, 1957 makes knowing infringement of copyright a cognizable and non-bailable criminal offence punishable with imprisonment for a term of **not less than six months, extending up to three years**, and a fine of **not less than INR 50,000, extending up to INR 2,00,000**. Section 63A provides for enhanced penalties for second or subsequent convictions, carrying imprisonment for a term of **not less than one year, extending up to three years**, and a fine of **not less than INR 1,00,000, extending up to INR 2,00,000**. ' +
      (l.repeat ? 'Creating and promoting replacement distribution channels for paid educational courses following prior copyright takedowns establishes knowing and repeated infringement and will be placed before the investigating authorities.' : 'Knowing infringement of paid educational courses will be placed before the investigating authorities.')] });
    sec.push({ h: 'Civil Remedies', p: ['Section 55 of the Copyright Act, 1957 allows a copyright owner to seek civil remedies including injunctions, damages, delivery up of infringing copies, and accounts of profits, subject to applicable legal requirements. ' + name + ' intends to pursue all available remedies through the competent court against the account holders, channel creators, and group administrators responsible.'] });
    sec.push({ h: 'Takedown and Further Escalation', p: [(tdList ? tdList + (td.length > 1 ? ' are' : ' is') + ' scheduled for takedown reporting to Telegram\'s Grievance Officer on ' + (l.takedownOn ? longDate(l.takedownOn) : date) + '. ' : '') +
      'If full compliance is not confirmed within **' + hours + ' hours of receipt of this notice**, or if any further mirror, backup, or replacement channels are created, ' + name + ' intends to initiate civil and criminal proceedings and submit a formal cybercrime complaint and FIR request before the competent authorities, seeking mandatory disclosure from Telegram of the subscriber registration records, linked mobile numbers, IP logs, and device identifiers for ' +
      (String(l.disclose || '').trim() || 'the accounts, channel owners, and group administrators named in Schedule A') + ', without further notice.'] });
    sec.push({ h: 'Immediate Cessation and Compliance Confirmation', p: ['Within **' + hours + ' hours of receipt of this notice**, you are required to:'], list: [
      'Permanently cease all unauthorized extraction, reproduction, circulation, and public promotion of ' + name + ' copyrighted course material and unauthorized use of the ' + name + ' name, logo, and promotional banners.',
      'Delete all infringing videos, PDFs, posts, pinned messages, and invite links across ' + (tdList || 'the channels and groups named in Schedule A') + ', and any other private, mirror, backup, or replacement channels or groups.',
      'Refrain from establishing, administering, pinning, or promoting any replacement channels or groups for ' + name + ' material.'],
      box: '**Compliance Confirmation:** To confirm compliance and avoid immediate escalation, send written confirmation to ' + name + '\'s ' + (b.legal_dept || 'Legal & Compliance Department') + ' at **' + (l.replyTo || b.email || '[email]') + '** with the subject line "Compliance Confirmation: Copyright Enforcement Notice (' + date + ')". Any further activity identified after the ' + hours + '-hour window will be documented and incorporated into legal proceedings.' });
    sec.push({ h: 'Evidence Inventory', p: ['Schedule A catalogues preliminary digital references compiled from documented channel and group records. Account attribution and assessment of involvement are subject to verification; the inventory and underlying preserved screenshots and server logs may be relied upon in takedown requests, police complaints, or legal proceedings as appropriate.'] });
    var sched = [], letter = 0, L = function () { return String.fromCharCode(65 + letter++); };
    if (people.length) sched.push({ h: L() + '. Group Administrators & Channel Operators Identified', cols: ['Identified Role / Handle', 'Telegram Account / Group Reference'], rows: people.map(function (x) { return [x.role || '', x.detail || '']; }) });
    if (chans.length) sched.push({ h: L() + '. ' + (chans.length > 1 ? 'Distribution Channels' : 'Distribution Channel'), cols: ['Channel / Identifier', 'Documented References & Activity'], rows: chans.map(function (x) { return [(x.name || '') + (x.meta ? '\n' + x.meta : ''), (x.detail || ''), lines(x.links)]; }) });
    if (evs.length) sched.push({ h: L() + '. Public Promotion & Repeat Infringement History', cols: ['Date & Place', 'Preserved Record Summary'], rows: evs.map(function (x) { return [(x.when || '') + (x.where ? '\n' + x.where : ''), x.summary || '', lines(x.links)]; }) });
    if (l.precedent) sched.push({ h: L() + '. Legal Precedent Referenced', prec: { t: 'Neetu Singh & Anr. v. Telegram FZ LLC & Ors.', p: 'Delhi High Court, CS (COMM) 282/2020, judgment dated 30 August 2022. The Court directed disclosure of identifying details of specified infringing channels/operators in the context of the proceedings. This reference does not imply that ' + name + ' has obtained a comparable court order.', link: 'https://indiankanoon.org/doc/37566066/' } });
    return { b: b, date: date, subject: subject, intro: intro, sec: sec, sched: sched,
      foot: name + ' | Copyright Enforcement Notice (' + date + ')',
      sign: [(b.full_name || name) + ' | ' + (b.legal_dept || 'Legal & Compliance Department'), 'Email: ' + (l.replyTo || b.email || '')],
      issued: 'Issued by ' + name + '\'s ' + (b.legal_dept || 'Legal & Compliance Department') + '. This communication is a formal pre-litigation notice and is not a court order.',
      close: 'This inventory records digital references identified and compiled in connection with suspected unauthorized extraction, reproduction, and distribution of ' + name + '\'s copyrighted materials. These records, together with original unedited screenshots and server logs, are being preserved for evidentiary documentation and may be relied upon in support of takedown requests and appropriate civil or criminal proceedings.' };
  }
  function pirBuildLegal(l) {
    var d = pirLegalDoc(l), plain = function (t) { return String(t).replace(/\*\*/g, ''); }, out = [];
    out.push(d.b.name + ' | ' + (d.b.legal_dept || 'Legal & Compliance Department').toUpperCase(), 'FORMAL COPYRIGHT ENFORCEMENT NOTICE', 'Date: ' + d.date, 'Subject: ' + d.subject, d.intro);
    d.sec.forEach(function (s, i) {
      out.push((i + 1) + '. ' + s.h + '\n' + s.p.map(plain).join('\n') + (s.list ? '\n' + s.list.map(function (x) { return '- ' + plain(x); }).join('\n') : '') + (s.box ? '\n\n' + plain(s.box) : ''));
    });
    out.push(d.sign.join('\n') + '\n' + d.issued);
    if (d.sched.length) {
      out.push('SCHEDULE A • ' + d.date.toUpperCase() + '\nPRELIMINARY DIGITAL EVIDENCE INVENTORY\nEvidence compiled from identified Telegram channel and public group records. Account attribution and assessment of involvement are subject to further verification.');
      d.sched.forEach(function (s) {
        if (s.prec) { out.push(s.h + '\n' + s.prec.t + '\n' + s.prec.p + '\n' + s.prec.link); return; }
        out.push(s.h + '\n' + s.rows.map(function (r) { return '* ' + r[0].replace(/\n/g, ' | ') + '\n  ' + r[1] + (r[2] && r[2].length ? '\n  ' + r[2].join('\n  ') : ''); }).join('\n\n'));
      });
      out.push(d.close);
    }
    return out.join('\n\n');
  }
  function pirLegalHtml(l) {
    var d = pirLegalDoc(l), e = escapeHtml, md = function (t) { return e(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(https?:\/\/[^\s<,)]+)/g, '$1'); };
    var nl = function (t) { return e(t).replace(/\n/g, '<br>'); };
    var css = '@page{size:A4;margin:18mm 16mm 20mm}*{box-sizing:border-box}body{font:11pt/1.55 -apple-system,"Segoe UI",Helvetica,Arial,sans-serif;color:#1f2937;margin:0;padding:24px;max-width:820px;margin:0 auto}' +
      '.lh{display:flex;align-items:center;gap:14px;border-bottom:3px solid #1e293b;padding-bottom:10px;margin-bottom:22px}.lh img{height:44px;width:auto}.lh .t{font:700 15pt/1.2 Georgia,serif;letter-spacing:.06em;color:#1e293b}.lh .s{color:#475569;font-size:10pt}' +
      '.ti{border-left:5px solid #9f1239;padding:2px 0 2px 16px;margin-bottom:20px}.ti h1{font:700 21pt/1.2 Georgia,serif;color:#1e293b;margin:0 0 12px}.ti table td{vertical-align:top;padding:2px 14px 2px 0;font-size:10.5pt}.ti table td:first-child{font-weight:700;white-space:nowrap}' +
      'h2{font:700 13.5pt/1.3 Georgia,serif;color:#1e293b;border-bottom:1px solid #e2e8f0;padding-bottom:4px;margin:20px 0 8px;page-break-after:avoid}p{margin:0 0 8px}ul{margin:6px 0 10px;padding-left:22px}li{margin-bottom:5px}' +
      '.box{border-left:4px solid #1e293b;background:#f8fafc;padding:10px 14px;margin:12px 0;font-size:10.5pt}.sign{border-top:1px solid #cbd5e1;margin-top:22px;padding-top:12px}.sign b{font:700 11.5pt Georgia,serif;color:#1e293b}.sign i{color:#475569;font-size:10pt}' +
      '.sch{border-top:3px solid #1e293b;margin-top:26px;padding-top:14px;page-break-before:always}.sch .k{color:#9f1239;font-weight:700;letter-spacing:.08em;font-size:10pt}.sch h1{font:700 18pt/1.2 Georgia,serif;color:#1e293b;margin:4px 0 6px}.sch .n{color:#475569;font-size:10pt;border-bottom:1px solid #cbd5e1;padding-bottom:10px}' +
      'h3{font:700 12.5pt Georgia,serif;color:#1e293b;margin:18px 0 8px}table.g{width:100%;border-collapse:collapse;font-size:10pt;page-break-inside:auto}table.g th{background:#1e293b;color:#fff;text-align:left;padding:8px 10px}table.g td{border:1px solid #cbd5e1;padding:8px 10px;vertical-align:top}table.g td:first-child{width:34%;font-weight:700;color:#334155}table.g tr{page-break-inside:avoid}.mono{font-family:ui-monospace,Menlo,monospace;font-size:9.5pt;display:block;margin-top:4px;word-break:break-all}' +
      '.prec{background:#f8fafc;border:1px solid #cbd5e1;padding:12px 14px}.prec b{font:700 11pt Georgia,serif}.close{color:#475569;font-size:10pt;border-top:1px solid #cbd5e1;margin-top:18px;padding-top:10px}.ft{color:#64748b;font-size:9pt;border-top:1px solid #cbd5e1;margin-top:26px;padding-top:6px}' +
      '.bar{position:sticky;top:0;background:#fffbeb;border:1px solid #fcd34d;padding:8px 12px;margin:-8px 0 18px;font-size:10pt;display:flex;gap:10px;align-items:center;justify-content:space-between}.bar button{font:inherit;padding:6px 12px;cursor:pointer}@media print{.bar{display:none}body{padding:0}}';
    var h = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>' + e(d.foot) + '</title><style>' + css + '</style></head><body>' +
      '<div class="bar"><span>Check every line, then print and choose "Save as PDF".</span><button onclick="window.print()">Print / Save as PDF</button></div>' +
      '<div class="lh">' + (d.b.logo ? '<img src="' + e(d.b.logo) + '" alt="">' : '') + '<div><div class="t">' + e(d.b.name) + ' | ' + e((d.b.legal_dept || 'Legal & Compliance Department').toUpperCase()) + '</div><div class="s">' + e(d.b.legal_tagline || '') + '</div></div></div>' +
      '<div class="ti"><h1>FORMAL COPYRIGHT ENFORCEMENT NOTICE</h1><table><tr><td>Date:</td><td>' + e(d.date) + '</td></tr><tr><td>Subject:</td><td>' + e(d.subject) + '</td></tr></table></div>' +
      '<p>' + md(d.intro) + '</p>' +
      d.sec.map(function (s, i) { return '<h2>' + (i + 1) + '. ' + e(s.h) + '</h2>' + s.p.map(function (x) { return '<p>' + md(x) + '</p>'; }).join('') + (s.list ? '<ul>' + s.list.map(function (x) { return '<li>' + md(x) + '</li>'; }).join('') + '</ul>' : '') + (s.box ? '<div class="box">' + md(s.box) + '</div>' : ''); }).join('') +
      '<div class="sign"><b>' + e(d.sign[0]) + '</b><br>' + e(d.sign[1]) + '<br><i>' + e(d.issued) + '</i></div>';
    if (d.sched.length) {
      h += '<div class="sch"><div class="k">SCHEDULE A • ' + e(d.date.toUpperCase()) + '</div><h1>PRELIMINARY DIGITAL EVIDENCE INVENTORY</h1><div class="n">Evidence compiled from identified Telegram channel and public group records. Account attribution and assessment of involvement are subject to further verification.</div>' +
        d.sched.map(function (s) {
          if (s.prec) return '<h3>' + e(s.h) + '</h3><div class="prec"><b>' + e(s.prec.t) + '</b><p>' + e(s.prec.p) + '</p><span class="mono">' + e(s.prec.link) + '</span></div>';
          return '<h3>' + e(s.h) + '</h3><table class="g"><tr><th>' + e(s.cols[0]) + '</th><th>' + e(s.cols[1]) + '</th></tr>' + s.rows.map(function (r) {
            return '<tr><td>' + nl(r[0]) + '</td><td>' + nl(r[1]) + (r[2] && r[2].length ? r[2].map(function (x) { return '<span class="mono">' + e(x) + '</span>'; }).join('') : '') + '</td></tr>';
          }).join('') + '</table>';
        }).join('') + '<div class="close">' + e(d.close) + '</div></div>';
    }
    return h + '<div class="ft">' + e(d.foot) + '</div></body></html>';
  }

  // Similar pirates: graph neighbours (same pirate, uploaders, admins,
  // forwards, comment groups) and re-upload families of the given members.
  var SIM_KINDS = { same: 4, uploaded: 3, posted: 2, admin: 3, forward: 2, comments: 2, invite: 1, bio: 2, personal: 2, named: 2, credited: 2, link: 1 };
  function pirSimilar(members) {
    var p = state.piracy, g = p.net.graph;
    var have = {}; members.forEach(function (m) { have[m.key] = 1; if (m.link) have[pirKey(m.link)] = 1; });
    var out = {}, add = function (key, node, why, w, cand) {
      var o = out[key] || (out[key] = { key: key, node: node, cand: cand, why: [], score: 0 });
      if (o.why.indexOf(why) === -1) o.why.push(why);
      o.score += w;
    };
    if (g) {
      var byKey = {}, byLink = {};
      g.nodes.forEach(function (x) { byKey[x.key] = x; if (x.link) byLink[pirKey(x.link)] = x; });
      var mine = {};
      members.forEach(function (m) { var x = byKey[m.key] || (m.link && byLink[pirKey(m.link)]); if (x) mine[x.key] = x; });
      g.links.forEach(function (l) {
        [[l.a, l.b], [l.b, l.a]].forEach(function (pr) {
          if (!mine[pr[0]] || mine[pr[1]]) return;
          var x = byKey[pr[1]]; if (!x || x.state === 'cleared' || x.state === 'removed') return;
          var kinds = Array.isArray(l.kinds) ? l.kinds : l.kinds ? Object.keys(l.kinds) : [l.kind];
          var w = 0; kinds.forEach(function (k) { w = Math.max(w, SIM_KINDS[k] || 0); });
          if (!w || (w < 2 && x.state !== 'pirate')) return;
          var k = x.link ? pirKey(x.link) : x.key;
          if (have[k] || have[x.key]) return;
          add(k, x, kinds.map(function (kk) { return NET_KIND[kk] || kk; }).join(', ') + ' (' + netLabel(mine[pr[0]]) + ')', w + (x.state === 'pirate' ? 1 : 0));
        });
      });
    }
    (p.families || []).forEach(function (f) {
      var hit = f.channels.filter(function (c) { return have[pirKey(c.link)]; })[0];
      if (!hit) return;
      f.channels.forEach(function (c) { var k = pirKey(c.link); if (!have[k]) add(k, null, 'same pirate: looks like a re-upload of ' + hit.link.replace('https://', ''), 4); });
    });
    var byCand = pirCandByKey();
    return Object.keys(out).map(function (k) { var o = out[k]; o.cand = byCand[k]; return o; }).sort(function (a, b) { return b.score - a.score; }).slice(0, 15);
  }

  function renderPiracyPool(part) {
    var p = state.piracy, c = p.pool;
    if (!c.loaded) return '<div class="field-hint">Loading…</div>';
    var parked = p.candidates.filter(function (x) { return x.status === 'pending'; }).concat(p.candidates.filter(function (x) { return x.status === 'hold'; }));
    var nDrafts = c.drafts.filter(function (d) { return d.status === 'draft'; }).length;
    var html = part === 'drafts' ? pirHead('Saved notices', !c.drafts.length ? 'Notices you started and saved for later show here.' : nDrafts + ' not sent yet' + (c.drafts.length > nDrafts ? ', ' + (c.drafts.length - nDrafts) + ' sent (kept for the record)' : '') + '.', '<button type="button" class="btn btn-primary" data-pirtab="notice">Write a notice</button>') : pirHead('Parked', parked.length + ' find' + (parked.length === 1 ? '' : 's') + ' to act on later or held for an investigation.') + '<div class="field-hint" style="margin:0 0 12px;">Piracy to act on later and investigations on hold. Pirate networks are under Investigate. Anything on hold can\'t go into a notice or the takedown log until the hold is released.</div>';
    if (!c.ready) html += '<div class="msg msg-error">Networks and saved drafts need three new tables: run the piracy_networks, piracy_network_members and piracy_drafts SQL (and the piracy_candidates columns above it) at the end of supabase/schema.sql.</div>';
    // Parked finds: act later, then on hold
    var findRow = function (x) {
      var nets = pirNetworksOf(x.link), held = x.status === 'hold';
      return '<li>' + (held ? '<span class="pool-sel pool-sel-gap" aria-hidden="true"></span>' : '<label class="pool-sel"><input type="checkbox" class="js-pir-sel" data-id="' + escapeHtml(x.id) + '"' + (p.sel[x.id] ? ' checked' : '') + ' aria-label="Select ' + escapeHtml(x.title || x.link) + '"></label>') +
        '<div class="pool-li-body"><div class="pool-li-top"><a href="' + escapeHtml(x.link) + '" target="_blank" rel="noopener"><b>' + escapeHtml(x.title || x.link.replace('https://', '')) + '</b></a> ' +
          (held ? '<span class="ev-live" style="--c:#7c3aed">On hold</span>' : '<span class="ev-live" style="--c:#d97706">Act later</span>') + '</div>' +
        '<div class="field-hint">' + escapeHtml(x.link.replace('https://', '')) + ' · score ' + x.score + (x.action_by ? ' · ' + (held ? 'held' : 'parked') + ' by ' + escapeHtml(x.action_by) + (x.action_at ? ' ' + escapeHtml(fmtIstDateTime(x.action_at)) : '') : '') + (nets.length ? ' · in ' + escapeHtml(nets.map(function (n) { return n.name; }).join(', ')) : '') + '</div>' +
        (x.action_note ? '<div class="pool-note">' + escapeHtml(x.action_note) + '</div>' : '') +
        '<div class="pool-actions">' + (held
          ? '<button type="button" class="btn btn-small js-pir-cand" data-id="' + escapeHtml(x.id) + '" data-status="pending">Release hold</button>'
          : '<button type="button" class="btn btn-small js-pir-one-takedown" data-id="' + escapeHtml(x.id) + '">Draft takedown</button><button type="button" class="btn btn-small js-pir-cand" data-id="' + escapeHtml(x.id) + '" data-status="hold">On hold</button>') +
          '<button type="button" class="btn btn-small js-pir-addnet" data-id="' + escapeHtml(x.id) + '">Add to network…</button></div></div></li>';
    };
    if (part !== 'drafts') html += '<details class="ev-group pool-sec" data-poolsec="finds"' + (c.open.finds !== false ? ' open' : '') + '><summary><span>Parked finds</span><span class="field-hint">' + parked.length + '</span></summary><div class="ev-rep-body">' +
      (parked.length ? renderPirSelBar() + '<ul class="pool-list">' + parked.map(findRow).join('') + '</ul>' : '<div class="field-hint">Nothing parked. In Found, press "Act later" or "On hold" on a find.</div>') + '</div></details>';
    // Saved notices
    var dList = c.drafts.filter(function (d) { return d.status === 'draft'; }).concat(c.drafts.filter(function (d) { return d.status !== 'draft'; }));
    if (part === 'drafts') html += '<div class="pool-drafts">';
    else if (part !== 'finds') html += '<details class="ev-group pool-sec" data-poolsec="drafts" style="margin-top:18px;"' + (c.open.drafts !== false ? ' open' : '') + '><summary><span>Saved notices</span><span class="field-hint">' + (nDrafts ? nDrafts + ' draft' + (nDrafts === 1 ? '' : 's') : '') + '</span></summary><div class="ev-rep-body">';
    if (part !== 'finds') html +=
      (dList.length ? '<ul class="pool-list">' + dList.map(function (d) {
        var net = c.networks.filter(function (n) { return n.id === d.network_id; })[0];
        return '<li><div class="pool-li-body"><div class="pool-li-top"><span class="ev-live" style="--c:' + (d.kind === 'legal' ? '#7c3aed' : '#2563eb') + '">' + (d.kind === 'legal' ? 'Legal' : 'Takedown') + '</span> <b>' + escapeHtml(d.title || 'Untitled') + '</b>' +
          (d.status === 'sent' ? ' <span class="ev-live" style="--c:#16a34a">Sent ' + escapeHtml(fmtIstDateTime(d.sent_at)) + '</span>' : '') + '</div>' +
          '<div class="field-hint">' + (net ? escapeHtml(net.name) + ' · ' : '') + 'updated ' + escapeHtml(fmtIstDateTime(d.updated_at)) + (d.updated_by ? ' by ' + escapeHtml(d.updated_by) : '') + '</div></div>' +
          '<div class="pool-row-acts"><button type="button" class="btn btn-small' + (d.status === 'draft' ? ' btn-primary' : '') + ' js-pool-open" data-id="' + d.id + '">' + (d.status === 'draft' ? 'Open and send' : 'Open') + '</button>' +
          (d.status === 'draft' ? '<button type="button" class="linklike js-pool-sent" data-id="' + d.id + '">I already sent it</button>' : '') +
          '<button type="button" class="linklike js-pool-discard" data-id="' + d.id + '">' + (d.status === 'draft' ? 'Delete' : 'Remove') + '</button></div></li>';
      }).join('') + '</ul>' : '<div class="pool-empty">Nothing saved. When you write a notice and press "Save for later", or draft one from a pirate group or from ticked finds, it waits here until you send it.</div>') +
      (part === 'drafts' ? '</div>' : '</div></details>');
    return html;
  }
  function renderPoolNetwork(n) {
    var p = state.piracy, c = p.pool, st = NET_STATES[n.state] || [n.state, '#888'];
    var sim = c.sim[n.id], held = n.state === 'investigating';
    var chans = n.members.filter(function (m) { return ['channel', 'group', 'invite'].indexOf(m.kind) !== -1 && m.link; }).length;
    var byLog = {}; p.rows.forEach(function (r) { byLog[pirKey(r.link)] = r; });
    return '<details class="ev-group ev-report pool-net" data-poolnet="' + n.id + '"' + (c.open['n' + n.id] ? ' open' : '') + '>' +
      '<summary><span>' + escapeHtml(n.name) + '<span class="ev-rep-req"><span class="ev-live" style="--c:' + st[1] + '">' + st[0] + '</span> · ' + n.members.length + ' member' + (n.members.length === 1 ? '' : 's') + ' · updated ' + escapeHtml(fmtIstDateTime(n.updated_at)) + '</span></span></summary>' +
      '<div class="ev-rep-body">' +
        (held ? '<div class="pool-hold">On hold for an investigation' + (n.hold_reason ? ': ' + escapeHtml(n.hold_reason) : '') + '. Nothing in this network can go into a notice or the log until the hold is released.</div>' : '') +
        '<textarea class="pool-notes-box js-pool-notes" data-id="' + n.id + '" rows="2" aria-label="Notes" placeholder="Notes: who they are, how they operate, what we know">' + escapeHtml(n.notes || '') + '</textarea>' +
        (n.members.length ? '<ul class="pool-members">' + n.members.map(function (m) {
          var r = m.link ? byLog[pirKey(m.link)] : null;
          return '<li><span class="ev-live" style="--c:#78716c">' + escapeHtml(MEMBER_KINDS[m.kind] || m.kind) + '</span> ' +
            (m.link ? '<a href="' + escapeHtml(m.link) + '" target="_blank" rel="noopener">' + escapeHtml(m.label || m.link) + '</a>' : '<b>' + escapeHtml(m.label || m.key) + '</b>') +
            ' <button type="button" class="linklike pool-role js-pool-role" data-id="' + m.id + '" title="Change role">' + (m.role ? escapeHtml(m.role) : '+ role') + '</button>' +
            (m.note ? ' <span class="field-hint">· ' + escapeHtml(m.note) + '</span>' : '') +
            (r ? ' <span class="field-hint">· log: ' + escapeHtml((PIR_STATUS[r.status] || [r.status])[0]) + '</span>' : '') +
            ' <button type="button" class="linklike pool-x js-pool-rm" data-id="' + m.id + '" aria-label="Remove ' + escapeHtml(m.label || m.key) + '" title="Remove">×</button></li>';
        }).join('') + '</ul>' : '<div class="field-hint">No members yet.</div>') +
        '<div class="pool-add"><input class="js-pool-add-text" data-id="' + n.id + '" placeholder="Add: t.me link, @handle, UPI ID, email or cloud link" aria-label="Add a member">' +
          '<select class="js-pool-add-kind" data-id="' + n.id + '" aria-label="Kind"><option value="">Kind: auto</option>' + Object.keys(MEMBER_KINDS).map(function (k) { return '<option value="' + k + '">' + MEMBER_KINDS[k] + '</option>'; }).join('') + '</select>' +
          '<button type="button" class="btn btn-small js-pool-add" data-id="' + n.id + '">Add</button></div>' +
        (sim === 'loading' ? '<div class="field-hint" style="margin-top:10px;">Looking for similar pirates…</div>' : Array.isArray(sim) ? '<div class="ev-sub" style="margin-top:12px;">Similar pirates</div>' + (sim.length ? '<ul class="pool-members">' + sim.map(function (o, i) {
            var label = o.node ? netLabel(o.node) : (o.cand && o.cand.title) || o.key.replace('https://', '');
            var link = (o.node && o.node.link) || (/^https:/.test(o.key) ? o.key : null);
            var stt = o.node ? (NET_STATE[o.node.state] || [o.node.state])[0] : o.cand ? o.cand.status : '';
            return '<li>' + (link ? '<a href="' + escapeHtml(link) + '" target="_blank" rel="noopener" title="' + escapeHtml(link.replace('https://', '')) + '">' + escapeHtml(label) + '</a>' : '<b>' + escapeHtml(label) + '</b>') +
              ' <span class="field-hint">· ' + escapeHtml((stt ? stt + ' · ' : '') + o.why.slice(0, 2).join('; ')) + '</span> <button type="button" class="linklike js-pool-sim-add" data-id="' + n.id + '" data-i="' + i + '">+ add</button></li>';
          }).join('') + '</ul><button type="button" class="btn btn-small js-pool-sim-all" data-id="' + n.id + '" style="margin-top:6px;">Add all ' + sim.length + '</button>' : '<div class="field-hint">Nothing linked to these members yet. The scanner adds links as it reads more chats.</div>') : '') +
        '<div class="pool-net-foot">' +
          '<button type="button" class="btn btn-small btn-primary js-pool-takedown" data-id="' + n.id + '"' + (held || !chans ? ' disabled' : '') + '>Draft takedown' + (chans ? ' (' + chans + ')' : '') + '</button>' +
          '<button type="button" class="btn btn-small js-pool-legal" data-id="' + n.id + '"' + (held ? ' disabled' : '') + '>Draft legal notice</button>' +
          (Array.isArray(sim) || sim === 'loading' ? '' : '<button type="button" class="btn btn-small js-pool-sim" data-id="' + n.id + '">Find similar pirates</button>') +
          '<select class="pool-state js-pool-state" data-id="' + n.id + '" aria-label="Network status">' + Object.keys(NET_STATES).map(function (k) { return '<option value="' + k + '"' + (k === n.state ? ' selected' : '') + '>' + NET_STATES[k][0] + '</option>'; }).join('') + '</select>' +
          '<span class="pool-net-more"><button type="button" class="linklike js-pool-rename" data-id="' + n.id + '">rename</button><button type="button" class="linklike js-pool-del" data-id="' + n.id + '">delete</button></span>' +
        '</div>' +
      '</div></details>';
  }
  // Bar shown when finds are ticked (Found and Act later share the selection).
  function renderPirSelBar() {
    var p = state.piracy, ids = Object.keys(p.sel).filter(function (k) { return p.sel[k]; });
    if (!ids.length) return '';
    return '<div class="pir-selbar"><b>' + ids.length + ' selected</b>' +
      '<button type="button" class="btn btn-small btn-primary" id="pir-sel-takedown">Draft one takedown notice</button>' +
      '<button type="button" class="btn btn-small" id="pir-sel-legal">Legal notice to them</button>' +
      '<button type="button" class="btn btn-small" id="pir-sel-net">Add to network…</button>' +
      '<button type="button" class="btn btn-small" id="pir-sel-later">Act later</button>' +
      '<button type="button" class="btn btn-small" id="pir-sel-clear">Clear</button></div>';
  }
  // "Add to network" picker (overlay).
  function renderPirNetPicker() {
    var p = state.piracy, a = p.pool.addTo;
    if (!a) return '';
    return '<div class="pir-modal" id="pir-modal"><div class="pir-modal-box" role="dialog" aria-modal="true" aria-label="Add to a pirate network">' +
      '<div class="pir-name">Add ' + (a.members.length === 1 ? escapeHtml(a.members[0].label || a.members[0].key) : a.members.length + ' items') + ' to a pirate network</div>' +
      (p.pool.ready ? '' : '<div class="msg msg-error">Run the piracy_networks SQL first.</div>') +
      '<label>Network<select id="pir-pick-net">' + p.pool.networks.map(function (n) { return '<option value="' + n.id + '">' + escapeHtml(n.name) + ' (' + (NET_STATES[n.state] || [n.state])[0] + ')</option>'; }).join('') + '<option value="new"' + (p.pool.networks.length ? '' : ' selected') + '>+ New network…</option></select></label>' +
      '<label id="pir-pick-new-wrap"' + (p.pool.networks.length ? ' hidden' : '') + '>New network name<input id="pir-pick-new" placeholder="e.g. Batman / Educator679 ring"></label>' +
      '<label>Role (optional)<input id="pir-pick-role" placeholder="uploader, seller, admin, mirror…"></label>' +
      '<label class="ev-check"><input type="checkbox" id="pir-pick-hold"> Investigation going on: put the network on hold</label>' +
      '<div class="ev-actions"><button type="button" class="btn btn-primary" id="pir-pick-go"' + (p.pool.ready ? '' : ' disabled') + '>Add</button><button type="button" class="btn" id="pir-pick-cancel">Cancel</button></div>' +
      '<div class="field-hint" id="pir-pick-msg"></div></div></div>';
  }
  function pirOpenPicker(members) { state.piracy.pool.addTo = { members: members }; render(); }
  function bindPirNetPicker() {
    var p = state.piracy, a = p.pool.addTo;
    if (!a) return;
    var sel = document.getElementById('pir-pick-net'), wrap = document.getElementById('pir-pick-new-wrap');
    sel.addEventListener('change', function () { wrap.hidden = sel.value !== 'new'; });
    var close = function () { p.pool.addTo = null; render(); };
    document.getElementById('pir-pick-cancel').addEventListener('click', close);
    document.getElementById('pir-modal').addEventListener('click', function (e) { if (e.target.id === 'pir-modal') close(); });
    document.getElementById('pir-pick-go').addEventListener('click', function () {
      var role = document.getElementById('pir-pick-role').value.trim(), hold = document.getElementById('pir-pick-hold').checked;
      var msg = document.getElementById('pir-pick-msg');
      var members = a.members.map(function (m) { return Object.assign({}, m, { role: m.role || role || null }); });
      var go = sel.value === 'new'
        ? casesApi({ action: 'create_network', name: document.getElementById('pir-pick-new').value, state: hold ? 'investigating' : 'pending' }).then(function (r) { p.pool.networks.unshift(r.network); return r.network; })
        : Promise.resolve(p.pool.networks.filter(function (n) { return String(n.id) === sel.value; })[0]);
      this.disabled = true;
      go.then(function (net) {
        return (hold && net.state !== 'investigating' ? casesApi({ action: 'update_network', id: net.id, state: 'investigating' }).then(function (r) { net.state = r.network.state; }) : Promise.resolve()).then(function () {
          return casesApi({ action: 'add_members', network_id: net.id, members: members });
        }).then(function (r) {
          net.members = net.members.concat(r.added || []);
          p.pool.addTo = null; p.pool.open['n' + net.id] = true;
          p.msg = (r.added || []).length + ' added to "' + net.name + '"' + ((r.added || []).length < members.length ? ' (the rest were already in it)' : '') + '.';
          render();
        });
      }).catch(function (err) { msg.textContent = err.message; msg.style.color = '#dc2626'; document.getElementById('pir-pick-go').disabled = false; });
    });
  }
  function pirSetCandStatus(id, status, note) {
    var p = state.piracy;
    return api('/team-piracy', { method: 'PATCH', body: JSON.stringify({ id: id, candidate: true, status: status, note: note || null }) }).then(function () {
      p.candidates.forEach(function (c) { if (c.id === id) { c.status = status; c.action_note = note || null; c.action_at = new Date().toISOString(); c.action_by = 'you'; } });
      delete p.sel[id];
    });
  }
  function pirAskHold() {
    var note = window.prompt('On hold for an investigation. What is going on? (optional, only the team sees this)', '');
    return note === null ? null : note.trim();
  }
  function bindPirCommon() {
    var p = state.piracy;
    document.querySelectorAll('.js-pir-sel').forEach(function (b) {
      b.addEventListener('change', function () { p.sel[b.getAttribute('data-id')] = b.checked; render(); });
    });
    var selIds = function () { return Object.keys(p.sel).filter(function (k) { return p.sel[k]; }); };
    var cands = function (ids) { return p.candidates.filter(function (c) { return ids.indexOf(c.id) !== -1; }); };
    var on = function (id, fn) { var el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
    on('pir-sel-clear', function () { p.sel = {}; render(); });
    on('pir-sel-takedown', function () {
      var list = cands(selIds());
      pirStartTakedown(pirSectionsFor(list.map(memberFromCandidate)), pirFmtDate(pirToday()) + ' notice (' + list.length + ' channels)').then(function () {
        if (p.draftId) list.forEach(function (c) { p.sel[c.id] = false; });
      });
    });
    on('pir-sel-net', function () { pirOpenPicker(cands(selIds()).map(memberFromCandidate)); });
    on('pir-sel-legal', function () { var links = cands(selIds()).map(function (c) { return c.link; }); state.piracy.sel = {}; pirLegalFor(links); });
    on('pir-sel-later', function () {
      Promise.all(selIds().map(function (id) { return pirSetCandStatus(id, 'pending'); })).then(render).catch(function (err) { p.error = err.message; render(); });
    });
    document.querySelectorAll('.js-pir-cand').forEach(function (b) {
      b.addEventListener('click', function () {
        var st = b.getAttribute('data-status'), note = null;
        if (st === 'hold') { note = pirAskHold(); if (note === null) return; }
        b.disabled = true;
        pirSetCandStatus(b.getAttribute('data-id'), st, note).then(render).catch(function (err) { p.error = err.message; render(); });
      });
    });
    document.querySelectorAll('.js-pir-addnet').forEach(function (b) {
      b.addEventListener('click', function () { var c = cands([b.getAttribute('data-id')])[0]; if (c) pirOpenPicker([memberFromCandidate(c)]); });
    });
    document.querySelectorAll('.js-pir-one-takedown').forEach(function (b) {
      b.addEventListener('click', function () { var c = cands([b.getAttribute('data-id')])[0]; if (c) pirStartTakedown(pirSectionsFor([memberFromCandidate(c)]), (c.title || 'Channel') + ' takedown'); });
    });
    bindPirNetPicker();
  }
  function bindPiracyPool() {
    var p = state.piracy, c = p.pool;
    var net = function (id) { return c.networks.filter(function (n) { return String(n.id) === String(id); })[0]; };
    var fail = function (err) { p.error = err.message; render(); };
    var each = function (sel, fn) { document.querySelectorAll(sel).forEach(function (b) { b.addEventListener('click', function () { fn(b); }); }); };
    document.querySelectorAll('[data-poolsec]').forEach(function (d) { d.addEventListener('toggle', function () { c.open[d.getAttribute('data-poolsec')] = d.open; }); });
    document.querySelectorAll('[data-poolnet]').forEach(function (d) { d.addEventListener('toggle', function () { c.open['n' + d.getAttribute('data-poolnet')] = d.open; }); });
    var nn = document.getElementById('pool-new-net');
    if (nn) nn.addEventListener('click', function () { c.creating = true; render(); });
    var sug = function (b) { return (c.suggestions || [])[Number(b.getAttribute('data-i'))]; };
    each('.js-sug-accept', function (b) {
      var g = sug(b); if (!g) return;
      var name = window.prompt('Name for this network', (g.channels[0] && g.channels[0].title ? g.channels[0].title : 'New') + ' ring');
      if (name === null || !name.trim()) return;
      b.disabled = true;
      casesApi({ action: 'accept_suggestion', sig: g.sig, name: name.trim(), notes: 'From a suggestion: ' + g.why.join('; '), channels: g.channels, entities: g.entities })
        .then(function (r) { c.networks.unshift(r.network); c.suggestions = c.suggestions.filter(function (x) { return x !== g; }); c.open['n' + r.network.id] = true; p.msg = 'Network "' + r.network.name + '" made with ' + r.network.members.length + ' members.'; render(); }).catch(fail);
    });
    each('.js-sug-add', function (b) {
      var g = sug(b); if (!g) return;
      pirOpenPicker(g.channels.map(function (x) { return { key: x.link ? pirKey(x.link) : x.key, kind: String(x.key).indexOf('invite:') === 0 ? 'invite' : 'channel', label: x.title, link: x.link || null }; })
        .concat(g.entities.map(function (e) { return { key: e.type === 'person' && e.tgId ? 'user:' + e.tgId : e.key, kind: e.type === 'person' ? 'person' : e.type, label: e.label, link: e.link || null }; })));
    });
    each('.js-sug-dismiss', function (b) {
      var g = sug(b); if (!g) return;
      if (!window.confirm('Hide this suggestion? It comes back only if the group of channels changes.')) return;
      casesApi({ action: 'dismiss_suggestion', sig: g.sig }).then(function () { c.suggestions = c.suggestions.filter(function (x) { return x !== g; }); render(); }).catch(fail);
    });
    var nc = document.getElementById('pool-net-cancel');
    if (nc) nc.addEventListener('click', function () { c.creating = false; render(); });
    var cr = document.getElementById('pool-net-create');
    if (cr) cr.addEventListener('click', function () {
      cr.disabled = true;
      casesApi({ action: 'create_network', name: document.getElementById('pool-net-name').value, notes: document.getElementById('pool-net-notes').value, state: document.getElementById('pool-net-hold').checked ? 'investigating' : 'pending' })
        .then(function (r) { c.networks.unshift(r.network); c.creating = false; c.open['n' + r.network.id] = true; render(); }).catch(fail);
    });
    each('.js-pool-open', function (b) { var d = c.drafts.filter(function (x) { return String(x.id) === b.getAttribute('data-id'); })[0]; if (d) pirOpenDraft(d); });
    each('.js-pool-sent', function (b) {
      var d = c.drafts.filter(function (x) { return String(x.id) === b.getAttribute('data-id'); })[0]; if (!d) return;
      if (!window.confirm('Mark "' + (d.title || 'this draft') + '" as sent?' + (d.kind === 'takedown' ? ' To have its links tracked in the log, open it and use "Sent it: add these links to the log" instead.' : ''))) return;
      casesApi({ action: 'save_draft', id: d.id, kind: d.kind, title: d.title, network_id: d.network_id, body: d.body, status: 'sent' }).then(function (r) {
        c.drafts = c.drafts.map(function (x) { return x.id === d.id ? r.draft : x; });
        var n = net(d.network_id);
        return n && n.state === 'pending' ? casesApi({ action: 'update_network', id: n.id, state: 'acting' }).then(function (rr) { n.state = rr.network.state; }) : null;
      }).then(render).catch(fail);
    });
    each('.js-pool-discard', function (b) {
      if (!window.confirm('Discard this draft?')) return;
      var id = Number(b.getAttribute('data-id'));
      casesApi({ action: 'delete_draft', id: id }).then(function () {
        c.drafts = c.drafts.filter(function (x) { return x.id !== id; });
        if (p.draftId === id) { p.draftId = null; } if (p.legalId === id) { p.legalId = null; }
        render();
      }).catch(fail);
    });
    document.querySelectorAll('.js-pool-notes').forEach(function (t) {
      t.addEventListener('change', function () { var n = net(t.getAttribute('data-id')); casesApi({ action: 'update_network', id: n.id, notes: t.value }).then(function (r) { n.notes = r.network.notes; }).catch(fail); });
    });
    each('.js-pool-add', function (b) {
      var id = b.getAttribute('data-id'), q = function (cls) { return document.querySelector(cls + '[data-id="' + id + '"]'); };
      var m = memberFromText(q('.js-pool-add-text').value, q('.js-pool-add-kind').value, null);
      if (!m) return;
      var n = net(id);
      casesApi({ action: 'add_members', network_id: n.id, members: [m] }).then(function (r) { n.members = n.members.concat(r.added || []); delete c.sim[n.id]; render(); }).catch(fail);
    });
    each('.js-pool-rm', function (b) {
      var id = Number(b.getAttribute('data-id'));
      casesApi({ action: 'remove_member', id: id }).then(function () { c.networks.forEach(function (n) { n.members = n.members.filter(function (m) { return m.id !== id; }); }); render(); }).catch(fail);
    });
    each('.js-pool-role', function (b) {
      var id = Number(b.getAttribute('data-id')), m = null;
      c.networks.forEach(function (n) { n.members.forEach(function (x) { if (x.id === id) m = x; }); });
      var role = window.prompt('Role (uploader, seller, admin, mirror…)', (m && m.role) || ''); if (role === null) return;
      casesApi({ action: 'update_member', id: id, role: role }).then(function (r) { m.role = r.member.role; render(); }).catch(fail);
    });
    each('.js-pool-sim', function (b) {
      var n = net(b.getAttribute('data-id'));
      c.sim[n.id] = 'loading'; render();
      var ready = p.net.graph ? Promise.resolve() : api('/team-piracy-graph').then(function (d) { p.net.graph = d.graph || null; p.net.ready = d.ready !== false; p.net.loaded = true; });
      ready.then(function () { c.sim[n.id] = pirSimilar(n.members); render(); }).catch(function (err) { c.sim[n.id] = []; fail(err); });
    });
    var simMember = function (o) {
      if (o.node) return memberFromNode(o.node);
      if (o.cand) return memberFromCandidate(o.cand);
      return { key: o.key, kind: 'channel', label: o.key.replace('https://', ''), link: /^https:/.test(o.key) ? o.key : null };
    };
    var addSim = function (n, list) {
      casesApi({ action: 'add_members', network_id: n.id, members: list.map(simMember) }).then(function (r) { n.members = n.members.concat(r.added || []); c.sim[n.id] = pirSimilar(n.members); render(); }).catch(fail);
    };
    each('.js-pool-sim-add', function (b) { var n = net(b.getAttribute('data-id')); addSim(n, [c.sim[n.id][+b.getAttribute('data-i')]]); });
    each('.js-pool-sim-all', function (b) { var n = net(b.getAttribute('data-id')); addSim(n, c.sim[n.id]); });
    each('.js-pool-takedown', function (b) { var n = net(b.getAttribute('data-id')); pirStartTakedown(pirSectionsFor(n.members), 'Takedown: ' + n.name, n.id); });
    each('.js-pool-legal', function (b) {
      var n = net(b.getAttribute('data-id')), l = pirLegalFromNetwork(n);
      casesApi({ action: 'save_draft', kind: 'legal', title: l.title, network_id: n.id, body: l }).then(function (r) { c.drafts.unshift(r.draft); pirOpenDraft(r.draft); }).catch(fail);
    });
    document.querySelectorAll('.js-pool-state').forEach(function (b) { b.addEventListener('change', function () {
      var n = net(b.getAttribute('data-id')), st = b.value, reason;
      if (st === 'investigating') { reason = pirAskHold(); if (reason === null) { b.value = n.state; return; } }
      if (n.state === 'investigating' && st !== 'investigating' && !window.confirm('Release the hold on "' + n.name + '"? Notices can then be drafted for it.')) { b.value = n.state; return; }
      casesApi({ action: 'update_network', id: n.id, state: st, hold_reason: st === 'investigating' ? reason : undefined }).then(function (r) { Object.assign(n, r.network); render(); }).catch(fail);
    }); });
    each('.js-pool-rename', function (b) {
      var n = net(b.getAttribute('data-id')), name = window.prompt('Network name', n.name); if (!name) return;
      casesApi({ action: 'update_network', id: n.id, name: name }).then(function (r) { n.name = r.network.name; render(); }).catch(fail);
    });
    each('.js-pool-del', function (b) {
      var n = net(b.getAttribute('data-id'));
      if (!window.confirm('Delete the network "' + n.name + '"? Its members list goes; the finds, log entries and evidence stay.')) return;
      casesApi({ action: 'delete_network', id: n.id }).then(function () { c.networks = c.networks.filter(function (x) { return x !== n; }); render(); }).catch(fail);
    });
  }

  // Notice tab head: takedown / legal switch and the saved-draft line.
  // Report page header (2026-12-16): what you're writing, whether it's
  // saved, and the side doors (saved notices, a legal notice instead).
  // Shared page pieces (2026-12-16, "do it for every step and every page"):
  // each page opens with a title, one sentence and one main button, extras
  // folded under More; workflow steps are numbered parts like Report.
  function pirPart(num, title, hint, body, dim) {
    return '<section class="rp-part' + (dim ? ' dim' : '') + '"><div class="rp-part-h"><span class="rp-part-n">' + num + '</span><div><div class="rp-part-t">' + title + '</div>' + (hint ? '<div class="field-hint">' + hint + '</div>' : '') + '</div></div>' + (body || '') + '</section>';
  }
  function pirHead(title, sum, primary, more) {
    return '<div class="pg-head"><div class="pg-head-t"><h3 class="cmp-h">' + title + '</h3>' + (sum ? '<div class="pg-sum">' + sum + '</div>' : '') + '</div>' +
      (primary || more ? '<div class="pg-act">' + (primary || '') + (more ? '<details class="pg-more"><summary>More</summary><div class="pg-more-menu">' + more + '</div></details>' : '') + '</div>' : '') + '</div>';
  }
  function renderNoticeHead() {
    var p = state.piracy, legal = p.noticeMode === 'legal';
    var saved = legal
      ? (p.legalId ? '<span id="pir-legal-saved" class="field-hint">Saved, saves as you type</span>' : '<span class="field-hint">Not saved yet</span><button type="button" class="btn btn-small" id="pir-legal-save">Save for later</button>')
      : (p.draftId ? '<span id="pir-draft-saved" class="field-hint">Saved' + (p.draftSavedAt ? ' ' + escapeHtml(fmtIstDateTime(p.draftSavedAt)) : '') + ', saves as you type</span>' : '<span class="field-hint">Only in this browser</span><button type="button" class="btn btn-small" id="pir-draft-save">Save for later</button>');
    return '<div class="rp-head"><div><h3 class="cmp-h" style="margin:0;">' + (legal ? 'Legal notice to the pirates' : 'Takedown notice to Telegram') + '</h3><div class="rp-saved">' + saved + '</div></div></div>';
  }
  // One channel's line when its section is folded.
  function pirSecSummary(sec) {
    var scope = { whole: 'Remove the whole channel', messages: 'Remove these messages', suspected: 'Ask Telegram to review' }[sec.scope] || '';
    var missing = !sec.link ? 'add the link' : !String(sec.nature || '').trim() ? 'add why it is piracy' : '';
    return '<span class="rp-sec-name">' + escapeHtml(sec.name || sec.link || 'New channel') + '</span>' +
      '<span class="rp-sec-meta">' + (sec.link ? escapeHtml(sec.link.replace(/^https?:\/\//, '')) : '') + (sec.subs ? ' · ' + escapeHtml(String(sec.subs)) + ' subscribers' : '') + ' · ' + scope + '</span>' +
      (missing ? '<span class="rp-sec-miss">To do: ' + missing + '</span>' : '');
  }
  function renderPiracyLegal() {
    var p = state.piracy;
    if (!p.legal) p.legal = pirNewLegal();
    if (!p.legal.v) p.legal = pirLegalUpgrade(p.legal);
    var l = p.legal, net = p.pool.networks.filter(function (n) { return n.id === p.legalNet; })[0];
    var held = net && net.state === 'investigating';
    var fld = function (key, label, rows, ph, hint, wide) {
      return '<label class="pir-field' + (wide === false ? '' : ' pir-wide') + '"><span>' + label + '</span>' + (rows ? '<textarea rows="' + rows + '" data-legal="' + key + '" placeholder="' + escapeHtml(ph || '') + '">' + escapeHtml(l[key] || '') + '</textarea>' : '<input type="' + (key === 'date' || key === 'takedownOn' ? 'date' : 'text') + '" data-legal="' + key + '" value="' + escapeHtml(l[key] || '') + '" placeholder="' + escapeHtml(ph || '') + '">') + (hint ? '<span class="field-hint">' + hint + '</span>' : '') + '</label>';
    };
    var chk = function (key, label) { return '<label class="pir-check pir-wide"><input type="checkbox" data-legal-chk="' + key + '"' + (l[key] ? ' checked' : '') + '> ' + label + '</label>'; };
    var ROWS = {
      people: { t: 'People and accounts', add: '+ Add a person or account', f: [['role', 'Role and name', 0, 'e.g. Group admin "PirateName"'], ['detail', 'Account, group and what they did', 2, 'e.g. Admin of https://t.me/SomeGroup; posted and pinned the invite link to the pirate channel on 6 December 2026 at 5:10 PM.']] },
      channels: { t: '', add: '+ Add one by hand', f: [['name', 'Channel name', 0, 'e.g. TAAI'], ['meta', 'Type, ID and size', 0, 'e.g. Private Channel | ID 1234567890 | 64 subscribers (6 December 2026)'], ['detail', 'What it shares', 2, 'e.g. Distributes our paid lectures in full, with our logo and course banner.'], ['links', 'Invite and message links (one per line)', 3, 'https://t.me/+invite\nhttps://t.me/c/1234567890/719']] },
      events: { t: 'Dated posts (pinned promotion, earlier leaks)', add: '+ Add a dated post', f: [['when', 'Date and time', 0, 'e.g. 6 December 2026 (5:10 PM)'], ['where', 'Where', 0, 'e.g. Public group name (3,702 members)'], ['summary', 'What was posted', 2, 'e.g. The admin posted and pinned "For TAAI Join <invite link>".'], ['links', 'Post links (one per line)', 2, 'https://t.me/SomeGroup/78286']] },
    };
    var rowsHtml = function (k) {
      var R = ROWS[k], list = l[k] || [];
      var open = p.lgOpen || (p.lgOpen = {});
      return '<div class="lg-list">' + (R.t ? '<div class="lg-list-h">' + R.t + ' <span class="field-hint">' + (list.length || 'none yet') + '</span></div>' : '') +
        list.map(function (x, i) {
          if (k === 'channels' && (x.name || x.links) && !open[i]) {
            var nl = String(x.links || '').split('\n').filter(function (t) { return t.trim(); }).length;
            return '<div class="lg-row lg-fold"><button type="button" class="rp-sec-top" data-lgopen="' + i + '"><span class="rp-sec-n">' + (i + 1) + '</span><span class="rp-sec-sum"><span class="rp-sec-name">' + escapeHtml(x.name || 'Channel') + '</span><span class="rp-sec-meta">' + escapeHtml([x.meta, nl ? nl + ' link' + (nl === 1 ? '' : 's') : ''].filter(Boolean).join(' · ')) + '</span>' +
              (!String(x.detail || '').trim() || nl < 2 ? '<span class="rp-sec-miss">To do: ' + (nl < 2 ? 'add post links' : 'say what it shares') + '</span>' : '') + '</span><span class="rp-sec-edit">Edit</span></button></div>';
          }
          return '<div class="lg-row">' + (k === 'channels' ? '<button type="button" class="linklike lg-done" data-lgopen="' + i + '">Done</button>' : '') + '<div class="pir-grid">' + R.f.map(function (f) {
            var v = escapeHtml(x[f[0]] || ''), a = ' data-lrow="' + k + '" data-li="' + i + '" data-lk="' + f[0] + '" placeholder="' + escapeHtml(f[3]) + '"';
            return '<label class="pir-field' + (f[2] ? ' pir-wide' : '') + '"><span>' + f[1] + '</span>' + (f[2] ? '<textarea rows="' + f[2] + '"' + a + '>' + v + '</textarea>' : '<input type="text"' + a + ' value="' + v + '">') + '</label>';
          }).join('') + '</div><button type="button" class="linklike lg-del" data-ldel="' + k + '" data-li="' + i + '">Remove</button></div>';
        }).join('') +
        '<button type="button" class="btn btn-small" data-ladd="' + k + '">' + R.add + '</button></div>';
    };
    var nets = p.pool.networks || [];
    var one = pirPart(1, 'The pirate channels', (l.channels || []).length ? (l.channels.length + ' channel' + (l.channels.length === 1 ? '' : 's') + ' in Schedule A. Open one to check it.') : 'Paste each channel\'s link. Everything we can read is filled in for you.',
      renderPirLinkBox('legal') + rowsHtml('channels') +
      (nets.length ? '<div class="lg-net"><select id="legal-net" aria-label="Pirate group"><option value="">Or fill in from a pirate group…</option>' + nets.map(function (n) { return '<option value="' + n.id + '"' + (n.id === p.legalNet ? ' selected' : '') + '>' + escapeHtml(n.name) + '</option>'; }).join('') + '</select>' +
        (net ? '<button type="button" class="btn" id="legal-fill">Fill in from "' + escapeHtml(net.name) + '"</button>' : '') + '</div>' : '') +
      (held ? '<div class="pool-hold">"' + escapeHtml(net.name) + '" is on hold for an investigation. Release the hold before sending this notice.</div>' : ''));
    var two = pirPart(2, 'Anything else you know', 'Optional. Empty parts are left out of the notice.',
      rowsHtml('people') + rowsHtml('events') +
      chk('repeat', 'They came back after an earlier takedown (adds the repeat-infringement lines)') +
      chk('precedent', 'Cite Neetu Singh v. Telegram (Delhi High Court, 2022): Telegram was ordered to disclose who ran infringing channels') +
      '<details class="rp-more"><summary>Wording <span class="field-hint">written from the channels; change only if you want to</span></summary><div class="pir-grid">' +
        fld('targets', 'Who, in a few words (goes in the subject)', 0, 'Leave empty to use the channel names') +
        fld('through', 'How they share it (finishes the sentence "…through")', 2, 'Leave empty to list the channels') +
        fld('extent', 'How much was pirated and how widely (finishes "…carries an official fee of ' + escapeHtml(l.fee || '…') + ', and")', 2, 'e.g. the entire course (numbered up to lesson [700]) has been pirated and promoted via pinned posts to over 3,700 group members') +
      '</div></details>');
    var three = pirPart(3, 'Deadline and takedown', '',
      '<div class="pir-grid">' +
        fld('hours', 'Hours they get to comply', 0, '24', '', false) + fld('date', 'Date on the notice', 0, '', '', false) +
        fld('takedown', 'Links we are also reporting to Telegram (one per line, optional)', 3, 'https://t.me/SomeGroup\nhttps://t.me/SomeGroup/78286', 'The notice says these are being reported to Telegram\'s Grievance Officer. Leave empty if you are only sending this legal notice.') +
        fld('takedownOn', 'Reported to Telegram on', 0, '', '', false) + fld('replyTo', 'Email for their compliance reply', 0, '', '', false) +
        fld('disclose', 'Whose details we will ask Telegram to disclose (optional)', 2, 'Leave empty for "the accounts, channel owners, and group administrators named in Schedule A"') +
      '</div>' +
      '<details class="rp-more"><summary>Course and fee <span class="field-hint">' + escapeHtml([l.course, l.fee].filter(Boolean).join(', ')) + '</span></summary><div class="pir-grid">' +
        fld('course', 'Course pirated', 0, '', '', false) + fld('fee', 'Official fee', 0, '', '', false) + fld('courseDesc', 'What it contains', 0, '') + fld('title', 'Name of this draft (for Saved notices)', 0, '') +
      '</div><div class="field-hint">Letterhead, logo and the department name are in Settings.</div></details>');
    var four = pirPart(4, 'Send it', 'Make the PDF, then send it to them on Telegram and by email if you have one.',
      (held ? '' : '<div class="rp-row"><button type="button" class="btn btn-primary" id="legal-print">Open the notice (print or save as PDF)</button><button type="button" class="btn" id="legal-copy">Copy as text</button><button type="button" class="btn" id="legal-dl">Download (.txt)</button></div>' +
        '<details class="rp-more"><summary>Read it as text</summary><textarea readonly class="pir-out-body" id="legal-body">' + escapeHtml(pirBuildLegal(l)) + '</textarea></details>' +
        '<div class="field-hint">This is TAAI\'s own notice format. Get a lawyer to read it before sending one against a new kind of case.</div>' +
        (p.legalId ? '<div class="rp-row" style="margin-top:10px;"><button type="button" class="btn" id="legal-sent">I sent it: mark as sent</button></div>' : '<div class="field-hint">Press "Save for later" at the top to keep it and to mark it sent later.</div>')));
    return '<div class="rp lg">' + one + two + three + four + '</div>';
  }
  function bindPiracyNoticeHead() {
    var p = state.piracy;
    document.querySelectorAll('[data-noticemode]').forEach(function (b) { b.addEventListener('click', function () { p.noticeMode = b.getAttribute('data-noticemode'); render(); }); });
    var tp = document.getElementById('pir-to-pool'); if (tp) tp.addEventListener('click', function () { p.sub = 'drafts'; render(); window.scrollTo(0, 0); });
    var ds = document.getElementById('pir-draft-save');
    if (ds) ds.addEventListener('click', function () {
      ds.disabled = true;
      casesApi({ action: 'save_draft', kind: 'takedown', title: p.draft.label, body: p.draft }).then(function (r) {
        p.draftId = r.draft.id; p.draftSavedAt = r.draft.updated_at; p.pool.drafts.unshift(r.draft); pirSaveDraft(true); p.msg = 'Saved. Find it under Notices > Saved.'; render();
      }).catch(function (err) { p.error = err.message; render(); });
    });
    var ls = document.getElementById('pir-legal-save');
    if (ls) ls.addEventListener('click', function () {
      ls.disabled = true;
      casesApi({ action: 'save_draft', kind: 'legal', title: p.legal.title, network_id: p.legalNet, body: p.legal }).then(function (r) {
        p.legalId = r.draft.id; p.pool.drafts.unshift(r.draft); pirLegalAutosave(); p.msg = 'Saved. Find it under Notices > Saved.'; render();
      }).catch(function (err) { p.error = err.message; render(); });
    });
    var pgGo = document.getElementById('pg-go'), pgIn = document.getElementById('pg-link');
    if (pgGo && pgIn) {
      var go = function () { pirAddByLink(pgIn.value, pgGo.getAttribute('data-mode')); };
      pgGo.addEventListener('click', go);
      pgIn.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); go(); } });
    }
    if (p.noticeMode !== 'legal') return;
    document.querySelectorAll('[data-lgopen]').forEach(function (b) { b.addEventListener('click', function () { var o = p.lgOpen = p.lgOpen || {}, i = b.getAttribute('data-lgopen'); o[i] = !o[i]; render(); }); });
    var refresh = function () { var t = document.getElementById('legal-body'); if (t) t.value = pirBuildLegal(p.legal); pirLegalAutosave(); };
    document.querySelectorAll('[data-legal]').forEach(function (el) { el.addEventListener('input', function () { p.legal[el.getAttribute('data-legal')] = el.value; refresh(); }); });
    document.querySelectorAll('[data-legal-chk]').forEach(function (el) { el.addEventListener('change', function () { p.legal[el.getAttribute('data-legal-chk')] = el.checked; refresh(); }); });
    document.querySelectorAll('[data-lrow]').forEach(function (el) { el.addEventListener('input', function () { var row = (p.legal[el.getAttribute('data-lrow')] || [])[+el.getAttribute('data-li')]; if (row) { row[el.getAttribute('data-lk')] = el.value; refresh(); } }); });
    document.querySelectorAll('[data-ladd]').forEach(function (b) { b.addEventListener('click', function () { var k = b.getAttribute('data-ladd'); (p.legal[k] = p.legal[k] || []).push({}); pirLegalAutosave(); render(); }); });
    document.querySelectorAll('[data-ldel]').forEach(function (b) { b.addEventListener('click', function () { var list = p.legal[b.getAttribute('data-ldel')] || [], i = +b.getAttribute('data-li'), x = list[i]; if (x && Object.keys(x).some(function (k) { return String(x[k] || '').trim(); }) && !window.confirm('Remove this row?')) return; list.splice(i, 1); pirLegalAutosave(); render(); }); });
    var ln = document.getElementById('legal-net');
    if (ln) ln.addEventListener('change', function () { p.legalNet = Number(ln.value) || null; pirLegalAutosave(); render(); });
    var lf = document.getElementById('legal-fill');
    if (lf) lf.addEventListener('click', function () {
      var n = p.pool.networks.filter(function (x) { return x.id === p.legalNet; })[0]; if (!n) return;
      var has = (p.legal.people || []).length || (p.legal.channels || []).length || (p.legal.events || []).length || p.legal.targets;
      if (has && !window.confirm('Replace who it is against and the evidence tables with what "' + n.name + '" has?')) return;
      var fresh = pirLegalFromNetwork(n);
      ['targets', 'through', 'people', 'channels', 'takedown', 'repeat'].forEach(function (k) { p.legal[k] = fresh[k]; });
      if (!(p.legal.events || []).length) p.legal.events = fresh.events;
      pirLegalAutosave(); render();
    });
    var lpr = document.getElementById('legal-print');
    if (lpr) lpr.addEventListener('click', function () {
      var w = window.open('', '_blank');
      if (!w) { p.error = 'The browser blocked the new tab. Allow pop-ups for this page and press again.'; render(); return; }
      w.document.open(); w.document.write(pirLegalHtml(p.legal)); w.document.close();
    });
    var lc = document.getElementById('legal-copy');
    if (lc) lc.addEventListener('click', function () { var t = document.getElementById('legal-body'); if (t) { t.value = pirBuildLegal(p.legal); pirCopy('legal-body', lc); } });
    var ld = document.getElementById('legal-dl');
    if (ld) ld.addEventListener('click', function () {
      var a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([pirBuildLegal(p.legal)], { type: 'text/plain' }));
      a.download = (p.legal.title || 'legal-notice').replace(/[^\w -]+/g, '').trim().replace(/\s+/g, '-') + '.txt';
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
    });
    var lsent = document.getElementById('legal-sent');
    if (lsent) lsent.addEventListener('click', function () {
      if (!window.confirm('Mark this legal notice as sent?')) return;
      casesApi({ action: 'save_draft', id: p.legalId, kind: 'legal', title: p.legal.title, network_id: p.legalNet, body: p.legal, status: 'sent' }).then(function (r) {
        p.pool.drafts = p.pool.drafts.map(function (x) { return x.id === r.draft.id ? r.draft : x; });
        var n = p.pool.networks.filter(function (x) { return x.id === p.legalNet; })[0];
        p.msg = 'Marked as sent ' + fmtIstDateTime(r.draft.sent_at) + '.';
        p.legal = pirNewLegal(); p.legalId = null; p.legalNet = null; try { localStorage.removeItem('taai_pir_legal'); } catch (e) {}
        return n && n.state === 'pending' ? casesApi({ action: 'update_network', id: n.id, state: 'acting' }).then(function (rr) { n.state = rr.network.state; }) : null;
      }).then(render).catch(function (err) { p.error = err.message; render(); });
    });
  }

  // ── Records (2026-12-05) ────────────────────────────────────────────────
  // The anti-piracy records export: cases (one per pirate / network) with their
  // accounts and UPI IDs, takedowns, notices, evidence, leaked Learnyst IDs and
  // FIR bundles. PRIVATE bucket "piracy-records" (scripts/import-piracy-
  // records.mjs), served by team-piracy-records.js with links that last an hour.
  function loadPiracyRecords() {
    var r = state.piracy.rec;
    r.loading = true; r.error = null;
    api('/team-piracy-records').then(function (data) {
      r.data = data.ready ? data : null; r.error = data.ready ? null : (data.error || 'No records imported yet');
      r.loaded = true; r.loading = false; r.fetchedAt = Date.now(); render();
    }).catch(function (err) { r.loading = false; r.loaded = true; r.error = err.message; render(); });
  }
  function recLinks(text) {
    return escapeHtml(text || '').replace(/https?:\/\/t\.me\/[^\s,;)"']+/g, function (u) { return '<a href="' + u + '" target="_blank" rel="noopener">' + u + '</a>'; });
  }
  function recMatch(row, q) {
    if (!q) return true;
    return Object.keys(row).some(function (k) { return String(row[k] == null ? '' : row[k]).toLowerCase().indexOf(q) !== -1; });
  }
  function recFileCard(path, extra) {
    var d = state.piracy.rec.data, f = (d.files || {})[path];
    if (!f) return '';
    return evCardHtml(Object.assign({ path: path, type: f.type, url: f.url, download: f.download, sha256: f.sha256, bytes: f.bytes, stored: f.stored, drive_link: f.drive_link, drive_locked: f.drive_locked }, extra || {}));
  }
  function recEvidenceCard(e) {
    return recFileCard(e.file, { target: e.target, captured_on: e.date_captured, what: e.description, links: e.links });
  }
  function recDocLink(path, label) {
    var d = state.piracy.rec.data, f = (d.files || {})[path];
    if (!f) return escapeHtml(label || '');
    var href = f.url ? evOpenUrl(f.url) : f.drive_link;
    return href ? '<a href="' + escapeHtml(href) + '" target="_blank" rel="noopener">' + escapeHtml(label || path.split('/').pop()) + '</a>' + (f.download ? ' <a class="field-hint" href="' + escapeHtml(f.download) + '">(download)</a>' : '') : escapeHtml(label || '');
  }
  function recTable(head, rows) {
    if (!rows.length) return '<div class="field-hint">None.</div>';
    return '<div class="students-table-wrap"><table class="students-table pir-table rec-table"><thead><tr>' + head.map(function (h) { return '<th>' + h + '</th>'; }).join('') + '</tr></thead><tbody>' + rows.join('') + '</tbody></table></div>';
  }
  function recTakedownRows(list) {
    return list.map(function (t) {
      return '<tr><td>' + escapeHtml(t.takedown_id) + '</td><td>' + escapeHtml(t.target || '') + '<div class="field-hint">' + recLinks(t.channel_link_or_id) + '</div></td>' +
        '<td><span class="rec-st rec-st-' + escapeHtml(String(t.status || '').toLowerCase()) + '">' + escapeHtml(t.status || '') + '</span></td>' +
        '<td>' + escapeHtml(t.request || '') + '</td><td>' + escapeHtml(t.date_drafted ? pirFmtDate(t.date_drafted) : '') + '</td>' +
        '<td class="rec-wide">' + recLinks(t.infringing_links) + (t.notes ? '<div class="field-hint">' + escapeHtml(t.notes) + '</div>' : '') + '</td>' +
        '<td>' + escapeHtml(t.telegram_outcome || '') + '</td></tr>';
    });
  }
  function recAccountRows(list) {
    return list.map(function (a) {
      return '<tr><td>' + recLinks(a.account) + '</td><td>' + escapeHtml(a.role || '') + '</td><td>' + escapeHtml(a.suspected_links || '') + '</td><td class="rec-wide">' + escapeHtml(a.key_evidence || '') + '</td></tr>';
    });
  }
  function recNoticeRows(list) {
    return list.map(function (n) {
      return '<tr><td>' + recDocLink(n.file, n.notice_id) + '</td><td>' + escapeHtml(n.date_sent ? pirFmtDate(n.date_sent) : '') + '</td><td class="rec-wide">' + recLinks(n.covers) + '</td><td>' + escapeHtml(n.telegram_outcome || '') + '</td></tr>';
    });
  }
  function renderPiracyRecords() {
    var r = state.piracy.rec;
    if (!r.loaded) return '<div class="field-hint">Loading records…</div>';
    if (r.error) return '<div class="msg msg-error">' + escapeHtml(r.error) + '</div>';
    var d = r.data, q = (r.q || '').trim().toLowerCase();
    var tds = d.takedowns || [], removed = tds.filter(function (t) { return /removed/i.test(t.status || ''); }).length;
    var head =
      '<div class="pir-summary"><b>' + (d.cases || []).length + '</b> cases · <b>' + tds.length + '</b> takedowns (' + removed + ' removed) · <b>' + (d.accounts || []).length + '</b> accounts and UPI IDs · <b>' + (d.evidence || []).length + '</b> evidence files</div>' +
      '<div class="field-hint" style="margin:12px 0;">These records name individuals and carry payment IDs. Admin only: stored in private storage, never on the public site, and links here stop working after an hour. Imported ' + escapeHtml(d.imported_at ? new Date(d.imported_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '') + ' IST.</div>' +
      '<div class="tabs ev-view-tabs rec-view-tabs">' + [['cases', 'By case'], ['takedowns', 'Takedowns'], ['accounts', 'Accounts'], ['notices', 'Notices'], ['learnyst', 'Learnyst IDs']].map(function (v) {
        return '<button type="button" class="tab-btn' + (r.view === v[0] ? ' active' : '') + '" data-recview="' + v[0] + '">' + v[1] + '</button>';
      }).join('') + '</div>' +
      '<div class="chal-toolbar"><input type="search" id="rec-search" placeholder="Search name, account, UPI, link or note" value="' + escapeHtml(r.q || '') + '">' + (r.q ? '<button type="button" class="btn" id="rec-clear">Show all</button>' : '') + '</div>';
    if (r.view === 'takedowns') return head + recTable(['#', 'Target', 'Status', 'Request', 'Drafted', 'Infringing links', 'Telegram outcome'], recTakedownRows(tds.filter(function (t) { return recMatch(t, q); })));
    if (r.view === 'accounts') return head + recTable(['Account / UPI', 'Role', 'Suspected links', 'Key evidence'], recAccountRows((d.accounts || []).filter(function (a) { return recMatch(a, q); })));
    if (r.view === 'notices') return head + recTable(['Notice', 'Sent', 'Covers', 'Telegram outcome'], recNoticeRows((d.notices || []).filter(function (n) { return recMatch(n, q); })));
    if (r.view === 'learnyst') return head + recTable(['Identifier', 'File', 'Where seen', 'Linked account', 'Seen'], (d.learnyst_ids || []).filter(function (l) { return recMatch(l, q); }).map(function (l) {
      return '<tr><td class="ev-hash">' + escapeHtml(l.identifier || '') + '</td><td>' + escapeHtml(l.file || '') + '</td><td>' + escapeHtml(l.where_seen || '') + '</td><td>' + escapeHtml(l.linked_account || '') + '</td><td>' + escapeHtml(l.date_seen ? pirFmtDate(l.date_seen) : '') + '</td></tr>';
    }));
    var cases = (d.cases || []).filter(function (c) {
      if (!q) return true;
      var id = c.case_id;
      return recMatch(c, q) || (d.accounts || []).concat(tds, d.evidence || []).some(function (x) { return x.case_id === id && recMatch(x, q); });
    });
    if (!cases.length) return head + '<div class="field-hint">Nothing matches.</div>';
    return head + cases.map(function (c) {
      var id = c.case_id;
      var acc = (d.accounts || []).filter(function (a) { return a.case_id === id; });
      var tk = tds.filter(function (t) { return t.case_id === id; });
      var ev = (d.evidence || []).filter(function (e) { return e.case_id === id; });
      var nt = (d.notices || []).filter(function (n) { return String(n.case_ids || '').split(/[;,]\s*/).indexOf(id) !== -1; });
      var fir = (d.fir_bundles || []).filter(function (f) { return f.case_id === id; });
      var open = !!q || r.open[id];
      return '<details class="ev-group ev-report" data-reccase="' + escapeHtml(id) + '"' + (open ? ' open' : '') + '>' +
        '<summary><span>' + escapeHtml(c.name || id) + (c.status ? ' <span class="field-hint">· ' + escapeHtml(c.status) + '</span>' : '') + '</span><span class="field-hint">' + tk.length + ' takedowns · ' + ev.length + ' files</span></summary>' +
        '<div class="rec-case">' +
          '<div class="rec-facts"><div><b>Accounts</b> ' + escapeHtml(c.accounts || '-') + '</div>' + (c.upi_ids ? '<div><b>UPI IDs</b> ' + escapeHtml(c.upi_ids) + '</div>' : '') +
          (fir.length ? '<div><b>FIR bundle</b> ' + fir.map(function (f) { return recDocLink(f.file, f.title); }).join(', ') + '</div>' : '') + '</div>' +
          packFormHtml(id) +
          (acc.length ? '<h4>Accounts</h4>' + recTable(['Account / UPI', 'Role', 'Suspected links', 'Key evidence'], recAccountRows(acc)) : '') +
          (tk.length ? '<h4>Takedowns</h4>' + recTable(['#', 'Target', 'Status', 'Request', 'Drafted', 'Infringing links', 'Telegram outcome'], recTakedownRows(tk)) : '') +
          (nt.length ? '<h4>Notices</h4>' + recTable(['Notice', 'Sent', 'Covers', 'Telegram outcome'], recNoticeRows(nt)) : '') +
          (ev.length ? '<h4>Evidence</h4><div class="ev-grid ev-grid-flush">' + (open ? ev.map(recEvidenceCard).join('') : '') + '</div>' : '') +
        '</div></details>';
    }).join('');
  }
  function bindPiracyRecords() {
    var rf = document.getElementById('pir-rec-fold');
    if (rf) rf.addEventListener('toggle', function () { state.piracy.recOpen = rf.open; });
    var r = state.piracy.rec;
    if (!r.loading && (!r.loaded || Date.now() - r.fetchedAt > 50 * 60 * 1000)) loadPiracyRecords();
    document.querySelectorAll('[data-recview]').forEach(function (b) { b.addEventListener('click', function () { r.view = b.getAttribute('data-recview'); render(); }); });
    var se = document.getElementById('rec-search');
    if (se) {
      var apply = function () { var v = se.value.trim(); if (v === r.q) return; r.q = v; render(); };
      se.addEventListener('change', apply);
      se.addEventListener('keydown', function (e) { if (e.key === 'Enter') apply(); });
    }
    var cl = document.getElementById('rec-clear');
    if (cl) cl.addEventListener('click', function () { r.q = ''; render(); });
    bindCasePack();
    document.querySelectorAll('[data-reccase]').forEach(function (el) {
      el.addEventListener('toggle', function () {
        var id = el.getAttribute('data-reccase'), was = !!r.open[id];
        r.open[id] = el.open;
        if (el.open && !was) render();
      });
    });
  }

  // ── Case pack (2026-12-11) ──────────────────────────────────────────────
  // One click per case: a ZIP with everything about one pirate, ready to hand
  // to a lawyer or to an AI chat that drafts the FIR / complaint / notice.
  // Built entirely in this browser from the records already loaded (files come
  // through the same signed, hour-long links as the previews), so nothing new
  // is stored anywhere. Every file's SHA-256 is re-checked on the way in.
  // Files over ~5 MB (videos, big PDFs) can't pass through and are listed with
  // their Google Drive link instead.
  var PACK_KINDS = {
    fir: 'An FIR complaint to the police station',
    cyber: 'A complaint on the National Cyber Crime Reporting Portal (cybercrime.gov.in) / to the cyber cell',
    notice: 'A legal notice to the person (cease and desist)'
  };
  function packState(id) {
    var r = state.piracy.rec; r.pack = r.pack || {};
    if (!r.pack[id]) {
      var saved = {}; try { saved = JSON.parse(localStorage.getItem('taai_case_pack') || '{}'); } catch (e) {}
      r.pack[id] = { open: false, kind: saved.kind || 'fir', where: saved.where || '', who: saved.who || '' };
    }
    return r.pack[id];
  }
  function packFormHtml(id) {
    var p = packState(id);
    var head = '<div class="rec-pack"><button type="button" class="btn btn-small" data-packtoggle="' + escapeHtml(id) + '">' + (p.open ? 'Close' : 'Make a case pack (ZIP) for the police or a lawyer') + '</button>';
    if (!p.open) return head + '</div>';
    return head +
      '<div class="rec-pack-form">' +
        '<div class="field-hint">Everything about this case in one ZIP: a summary, the evidence list with fingerprints, the screenshots, our notices, and step-by-step instructions to get an AI to draft the document. Takes a minute.</div>' +
        '<label>What do you want drafted?<select data-packf="kind">' + Object.keys(PACK_KINDS).map(function (k) { return '<option value="' + k + '"' + (p.kind === k ? ' selected' : '') + '>' + escapeHtml(PACK_KINDS[k]) + '</option>'; }).join('') + '</select></label>' +
        '<label>Where will it be filed? <span class="field-hint">(police station or cyber cell, city, state; leave blank if not decided)</span><input type="text" data-packf="where" value="' + escapeHtml(p.where) + '" placeholder="e.g. Cyber Crime Police Station, Bengaluru, Karnataka"></label>' +
        '<label>Who is filing it? <span class="field-hint">(name, role, company name and address, phone, email; remembered on this computer only; leave blank to fill in later)</span><textarea rows="3" data-packf="who" placeholder="e.g. Full name, Founder, company name, registered address, phone, email">' + escapeHtml(p.who) + '</textarea></label>' +
        '<button type="button" class="btn btn-primary" data-packgo="' + escapeHtml(id) + '">Download the ZIP</button>' +
        '<div class="field-hint rec-pack-msg" data-packmsg="' + escapeHtml(id) + '"></div>' +
      '</div></div>';
  }
  function bindCasePack() {
    document.querySelectorAll('[data-packtoggle]').forEach(function (b) {
      b.addEventListener('click', function () { var p = packState(b.getAttribute('data-packtoggle')); p.open = !p.open; render(); });
    });
    document.querySelectorAll('.rec-pack-form').forEach(function (form) {
      var id = form.querySelector('[data-packgo]').getAttribute('data-packgo'), p = packState(id);
      form.querySelectorAll('[data-packf]').forEach(function (el) {
        el.addEventListener('input', function () { p[el.getAttribute('data-packf')] = el.value; });
        el.addEventListener('change', function () { p[el.getAttribute('data-packf')] = el.value; });
      });
      var go = form.querySelector('[data-packgo]');
      go.addEventListener('click', function () {
        if (go.disabled) return;
        try { localStorage.setItem('taai_case_pack', JSON.stringify({ kind: p.kind, where: p.where, who: p.who })); } catch (e) {}
        var msg = form.querySelector('[data-packmsg]');
        go.disabled = true;
        buildCasePack(id, p, function (t) { msg.textContent = t; }).then(function (res) {
          go.disabled = false;
          msg.textContent = 'Done: ' + res.name + ' is in your Downloads. ' + res.note;
        }).catch(function (err) { go.disabled = false; msg.textContent = 'Could not make the pack: ' + (err && err.message || err) + '. Reload the page and try again.'; });
      });
    });
  }

  // Minimal ZIP writer (stored, no compression: screenshots are already
  // compressed). UTF-8 names.
  var CRC_TABLE = null;
  function crc32(u8) {
    if (!CRC_TABLE) { CRC_TABLE = new Uint32Array(256); for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; CRC_TABLE[n] = c >>> 0; } }
    var crc = 0xFFFFFFFF;
    for (var i = 0; i < u8.length; i++) crc = CRC_TABLE[(crc ^ u8[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }
  function makeZip(entries) {
    var enc = new TextEncoder(), parts = [], central = [], offset = 0, now = new Date();
    var dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    var dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    entries.forEach(function (e) {
      var name = enc.encode(e.name), data = typeof e.data === 'string' ? enc.encode(e.data) : e.data, crc = crc32(data);
      var h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
      h.setUint16(10, dosTime, true); h.setUint16(12, dosDate, true); h.setUint32(14, crc, true);
      h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
      parts.push(new Uint8Array(h.buffer), name, data);
      var c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
      c.setUint16(12, dosTime, true); c.setUint16(14, dosDate, true); c.setUint32(16, crc, true);
      c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true);
      c.setUint32(42, offset, true);
      central.push(new Uint8Array(c.buffer), name);
      offset += 30 + name.length + data.length;
    });
    var cdSize = central.reduce(function (a, b) { return a + b.length; }, 0);
    var end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
    end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
    return new Blob(parts.concat(central, [new Uint8Array(end.buffer)]), { type: 'application/zip' });
  }
  function sha256Hex(u8) {
    return crypto.subtle.digest('SHA-256', u8).then(function (b) { return Array.prototype.map.call(new Uint8Array(b), function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''); });
  }
  function packSafe(t) { return String(t || '').replace(/[\\/:*?"<>|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80); }
  function packCsv(rows) {
    return '﻿' + rows.map(function (r) { return r.map(function (v) { var t = v == null ? '' : String(v); return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; }).join(','); }).join('\r\n') + '\r\n';
  }
  // Every filled-in field of a record row, as "Label: value" lines.
  function packFields(row, skip) {
    return Object.keys(row).filter(function (k) { return (skip || []).indexOf(k) === -1 && row[k] != null && String(row[k]).trim() !== ''; })
      .map(function (k) { return '  ' + k.replace(/_/g, ' ').replace(/^./, function (c) { return c.toUpperCase(); }).replace(/\bUpi\b|\bupi\b/g, 'UPI').replace(/\bids\b/g, 'IDs').replace(/\bid\b/g, 'ID') + ': ' + String(row[k]).replace(/\s*\n\s*/g, ' '); }).join('\n');
  }
  function buildCasePack(id, p, say) {
    var d = state.piracy.rec.data;
    if (!d) return Promise.reject(new Error('records are not loaded'));
    if (Date.now() - (state.piracy.rec.fetchedAt || 0) > 50 * 60 * 1000) return Promise.reject(new Error('the download links have expired'));
    var c = (d.cases || []).filter(function (x) { return x.case_id === id; })[0];
    if (!c) return Promise.reject(new Error('case not found'));
    var acc = (d.accounts || []).filter(function (a) { return a.case_id === id; });
    var tk = (d.takedowns || []).filter(function (t) { return t.case_id === id; });
    var ev = (d.evidence || []).filter(function (e) { return e.case_id === id; });
    var nt = (d.notices || []).filter(function (n) { return String(n.case_ids || '').split(/[;,]\s*/).indexOf(id) !== -1; });
    var fir = (d.fir_bundles || []).filter(function (f) { return f.case_id === id; });
    var accNames = acc.map(function (a) { return String(a.account || '').toLowerCase().trim(); }).filter(Boolean);
    var ly = (d.learnyst_ids || []).filter(function (l) {
      var la = String(l.linked_account || '').toLowerCase();
      return l.case_id === id || (la && accNames.some(function (a) { return la.indexOf(a) !== -1 || a.indexOf(la) !== -1; }));
    });
    var files = d.files || {};
    var nowIST = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' IST';
    var caseName = c.name || id;

    // Every file to pull: evidence (numbered E01...), then notices, then earlier FIR bundles.
    var jobs = [];
    ev.forEach(function (e, i) {
      var num = 'E' + ('0' + (i + 1)).slice(-2), f = files[e.file] || {}, base = String(e.file || '').split('/').pop(), ext = (base.match(/\.[\w]+$/) || [''])[0];
      jobs.push({ group: 'evidence', num: num, path: e.file, f: f, row: e, zipName: 'evidence/' + num + ' - ' + packSafe(base.replace(/\.[\w]+$/, '')) + ext });
    });
    nt.forEach(function (n) { if (n.file) { var f = files[n.file] || {}; jobs.push({ group: 'notice', path: n.file, f: f, row: n, zipName: 'our notices/' + packSafe(n.file.split('/').pop()) }); } });
    fir.forEach(function (x) { if (x.file) { var f = files[x.file] || {}; jobs.push({ group: 'fir', path: x.file, f: f, row: x, zipName: 'earlier FIR bundle/' + packSafe(x.file.split('/').pop()) }); } });

    var entries = [], big = [], mismatched = 0, done = 0;
    var seq = Promise.resolve();
    jobs.forEach(function (j) {
      seq = seq.then(function () {
        say('Fetching files: ' + (++done) + ' of ' + jobs.length + '…');
        if (!j.f.download && !j.f.url) { j.status = 'in Google Drive only (too big to include)'; big.push(j); return; }
        return fetch(j.f.download || j.f.url, { credentials: 'same-origin' }).then(function (res) {
          if (!res.ok) throw new Error('HTTP ' + res.status);
          return res.arrayBuffer();
        }).then(function (buf) {
          var u8 = new Uint8Array(buf);
          return sha256Hex(u8).then(function (h) {
            j.sha = h;
            j.status = !j.f.sha256 ? 'included (no fingerprint on record)' : h === String(j.f.sha256).toLowerCase() ? 'included, fingerprint matches' : 'included, FINGERPRINT DOES NOT MATCH';
            if (j.f.sha256 && h !== String(j.f.sha256).toLowerCase()) mismatched++;
            entries.push({ name: j.zipName, data: u8 });
          });
        }).catch(function () { j.status = 'could not be downloaded, open it in Google Drive'; big.push(j); });
      });
    });
    return seq.then(function () {
      say('Writing the ZIP…');
      var evJobs = jobs.filter(function (j) { return j.group === 'evidence'; });
      // 04 Evidence list
      var list = [['Evidence no.', 'File in this pack', 'Captured on', 'What it shows', 'Target', 'Link(s)', 'SHA-256 fingerprint (recorded at capture)', 'Size (bytes)', 'Status in this pack', 'Google Drive link']];
      evJobs.forEach(function (j) {
        list.push([j.num, entries.some(function (e) { return e.name === j.zipName; }) ? j.zipName : '(not in pack, see Drive link)', j.row.date_captured || '', j.row.description || '', j.row.target || '', j.row.links || '', j.f.sha256 || '', j.f.bytes || '', j.status, j.f.drive_link || '']);
      });
      // 03 Case summary
      var S = [];
      S.push('CASE SUMMARY: ' + caseName);
      S.push('Prepared from ' + pirB().name + ' anti-piracy records on ' + nowIST + '. Case reference: ' + id + '.');
      S.push('');
      S.push('1. THE CASE');
      S.push(packFields(c, ['case_id']) || '  (no details)');
      S.push('');
      S.push('2. ACCOUNTS AND PAYMENT IDS LINKED TO THIS PERSON (' + acc.length + ')');
      S.push(acc.length ? acc.map(function (a, i) { return (i + 1) + '.\n' + packFields(a, ['case_id']); }).join('\n') : '  None recorded.');
      S.push('');
      S.push('3. LEAKED COURSE ACCOUNT IDS (LEARNYST) SEEN IN THEIR COPIES (' + ly.length + ')');
      S.push(ly.length ? ly.map(function (l, i) { return (i + 1) + '.\n' + packFields(l, ['case_id']); }).join('\n') : '  None recorded.');
      S.push('');
      S.push('4. TAKEDOWN REQUESTS WE FILED (' + tk.length + ')');
      S.push(tk.length ? tk.slice().sort(function (a, b) { return String(a.date_drafted || '').localeCompare(String(b.date_drafted || '')); }).map(function (t, i) { return (i + 1) + '.\n' + packFields(t, ['case_id']); }).join('\n') : '  None recorded.');
      S.push('');
      S.push('5. NOTICES WE SENT (' + nt.length + ')');
      S.push(nt.length ? nt.map(function (n, i) { return (i + 1) + '.\n' + packFields(n, ['case_ids']); }).join('\n') : '  None recorded.');
      S.push('');
      S.push('6. EVIDENCE (' + evJobs.length + ' files, full list in "04 Evidence list.csv")');
      S.push(evJobs.length ? evJobs.map(function (j) { return '  ' + j.num + ' (' + (j.row.date_captured || 'date unknown') + '): ' + (j.row.description || j.row.target || j.zipName) + (j.row.links ? ' [' + j.row.links + ']' : ''); }).join('\n') : '  None recorded.');
      if (fir.length) { S.push(''); S.push('7. EARLIER FIR BUNDLE(S) FOR THIS CASE'); S.push(fir.map(function (x) { return packFields(x, ['case_id']); }).join('\n')); }
      // 02 Instructions for the AI
      var kindText = PACK_KINDS[p.kind] || PACK_KINDS.fir;
      var P = [
        'INSTRUCTIONS FOR THE AI',
        '',
        'You are helping ' + pirB().name + ' (' + (pirB().about || 'an online education company') + (pirB().website ? ', website ' + pirB().website.replace(/^https?:\/\//, '') : '') + ') prepare a legal document about one person who has been pirating our paid course content.',
        '',
        'Document to draft: ' + kindText + '.',
        'Where it will be filed: ' + (p.where.trim() || '[NOT DECIDED YET: leave a clear blank for it]'),
        'Complainant (who is filing):',
        (p.who.trim() || '[NOT GIVEN YET: leave clear blanks for name, role, company, address, phone and email]'),
        '',
        'Attached files:',
        '- "03 Case summary.txt": everything we have recorded about this person: their accounts and payment (UPI) IDs, leaked course account IDs, the takedown requests and notices we sent and what happened.',
        '- "04 Evidence list.csv": every piece of evidence, numbered E01, E02 and so on, with the date it was captured, what it shows, the links, and its SHA-256 fingerprint recorded at capture time.',
        '- Screenshots from the "evidence" folder, named by evidence number. Read them.',
        '',
        'Rules:',
        '1. Use only facts that are in the attached files or that I tell you in this chat. Never invent names, dates, amounts, links, numbers or events.',
        '2. Every factual statement must point to its evidence number, for example "(see E03)".',
        '3. Where a fact is needed but missing, write a clear placeholder like [AMOUNT LOST] and list it in a "Questions before filing" section at the end.',
        '4. Write in plain, formal English suited to Indian police and courts. Keep it factual and calm, not emotional.',
        '5. Suggest the legal provisions that apply (for example under the Copyright Act 1957, including section 65A if our access protection was bypassed, the Information Technology Act 2000, and the Bharatiya Nyaya Sanhita 2023 if there was cheating or selling for money). Mark them clearly as "to be confirmed by our lawyer".',
        '6. Do not give the person\'s details to anyone and do not search the internet about them; work only from these files.',
        '',
        'Please produce, in this order:',
        'A. The ' + (p.kind === 'notice' ? 'legal notice' : 'complaint') + ', with: who we are and what we own; who the accused is (every account, username and payment ID); a dated timeline of what they did; how it harms us (loss of sales, our content given away or sold); the steps we already took (takedowns, notices) and the result; the legal provisions; and what we ask for' + (p.kind === 'notice' ? ' (stop immediately, remove all copies, deadline to reply).' : ' (register the case, investigate, identify the person behind these accounts and payment IDs, have the content removed).'),
        'B. An "Annexure: list of evidence" table built from "04 Evidence list.csv" (evidence number, date, what it shows, SHA-256 fingerprint).',
        p.kind === 'notice' ? '' : 'C. A draft certificate for the electronic evidence under section 63 of the Bharatiya Sakshya Adhiniyam 2023 (earlier section 65B of the Indian Evidence Act), describing how the screenshots were captured and stored, and that the fingerprints show the files are unchanged since capture.',
        (p.kind === 'notice' ? 'C' : 'D') + '. "Questions before filing": everything you need from me or that a lawyer should check.',
        '',
        'Before writing, briefly tell me what you understood about the case in 5 lines, then write the full draft.'
      ].filter(function (x, i, a) { return x !== '' || a[i - 1] !== ''; });
      // 01 Read me first
      var R = [
        'READ ME FIRST',
        '',
        'This folder has everything about one case: ' + caseName + '.',
        'Made on ' + nowIST + '. It names real people and payment IDs: keep it private. Do not post it, forward it in groups, or upload it to a free AI account.',
        '',
        'HOW TO GET THE DRAFT',
        '1. Unzip this file (double-click it). You get this folder.',
        '2. Open claude.ai in your browser, signed in with the team\'s paid account. Start a new chat.',
        '3. Drag these files into the chat box:',
        '     02 Instructions for the AI.txt',
        '     03 Case summary.txt',
        '     04 Evidence list.csv',
        '     and the pictures in the "evidence" folder (if the chat says too many files, add the first 15; the list still covers all of them).',
        '4. Type: Please follow the instructions in "02 Instructions for the AI.txt".  Then press Enter.',
        '5. It will write the draft and list questions at the end. Answer the questions in the same chat and ask it to update the draft.',
        '6. Copy the final draft into a Word or Google Doc.',
        '7. A lawyer must read it before anything is filed or sent.',
        '',
        'WHEN FILING',
        '- Print the evidence pictures with "04 Evidence list.csv" as the index (E01, E02 ...). The police or lawyer may also want the files on a pen drive: copy this whole folder.',
        '- The SHA-256 fingerprint in the list proves a file has not been changed since it was captured. This pack checked every file again: ' + (mismatched ? mismatched + ' file(s) did NOT match. Tell the tech team before using them.' : 'all included files match.'),
        big.length ? '- Some files were too big to put in this ZIP (videos or big PDFs). They are listed in "05 Files in Google Drive.txt". Download them from Drive if needed.' : null,
        fir.length ? '- An earlier FIR bundle for this case is in the "earlier FIR bundle" folder.' : null
      ].filter(function (x) { return x !== null; });
      var zipEntries = [
        { name: '01 READ ME FIRST.txt', data: R.join('\r\n') + '\r\n' },
        { name: '02 Instructions for the AI.txt', data: P.join('\r\n') + '\r\n' },
        { name: '03 Case summary.txt', data: S.join('\r\n') + '\r\n' },
        { name: '04 Evidence list.csv', data: packCsv(list) }
      ];
      if (big.length) zipEntries.push({ name: '05 Files in Google Drive.txt', data: ['These files are not in the ZIP. Open each link while signed in to the Google account the evidence folder is shared with.', ''].concat(big.map(function (j) { return (j.num ? j.num + ' ' : '') + String(j.path).split('/').pop() + '\r\n  ' + (j.f.drive_link || '(no Drive link recorded)') + '\r\n  SHA-256: ' + (j.f.sha256 || '-'); })).join('\r\n') + '\r\n' });
      var blob = makeZip(zipEntries.concat(entries));
      var name = pirB().name + ' case pack - ' + packSafe(caseName) + ' - ' + new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()) + '.zip';
      api('/team-piracy-audit', { method: 'POST', body: JSON.stringify({ what: 'case_pack_exported', target: caseName + ' (' + id + ')', detail: {
        zip: name, kind: p.kind, files: jobs.map(function (j) { return { file: String(j.path || '').split('/').pop(), evidence_no: j.num || null, sha256: j.sha || null, recorded_sha256: j.f.sha256 || null, status: j.status }; }),
        mismatched: mismatched, not_included: big.length } }) }).catch(function () {});
      var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 60000);
      return { name: name, note: (mismatched ? mismatched + ' file(s) did not match their fingerprint, see the READ ME. ' : '') + (big.length ? big.length + ' big file(s) are listed with Drive links. ' : '') + 'Open "01 READ ME FIRST.txt" inside it.' };
    });
  }

  // ── Activity (2026-12-12) ───────────────────────────────────────────────
  // The piracy audit and custody log (piracy_audit, append-only and
  // hash-chained in the database): who changed the takedown log or reviewed
  // finds, every evidence file opened or downloaded, every case pack.
  var AUDIT_LABELS = {
    log_added: 'Added links to the takedown log', log_changed: 'Changed a takedown log entry', log_deleted: 'Deleted a takedown log entry',
    links_checked: 'Checked links on Telegram', find_reviewed: 'Reviewed a scanner find', notice_auto_logged: 'Notice auto-logged from Gmail', notice_followup: 'Updated a notice\'s follow-up',
    evidence_list_loaded: 'Loaded the evidence list', records_loaded: 'Loaded the records', evidence_opened: 'Opened an evidence file',
    evidence_downloaded: 'Downloaded an evidence file', case_pack_exported: 'Exported a case pack',
    evidence_links_checked: 'Checked reported links (Evidence)', evidence_capture_requested: 'Asked for a screenshot', evidence_capture_cancelled: 'Cancelled a screenshot request',
    evidence_verified: 'Verified evidence fingerprints', evidence_uploaded: 'Added an evidence file', cloud_link_reviewed: 'Reviewed a cloud link',
    learned_term_reviewed: 'Changed a learned search term',
    network_created: 'Created a pirate network', network_changed: 'Changed a pirate network', network_deleted: 'Deleted a pirate network',
    network_member_added: 'Added to a pirate network', network_member_removed: 'Removed from a pirate network',
    draft_created: 'Started a notice draft', draft_sent: 'Marked a notice as sent', draft_discarded: 'Discarded a notice draft', draft_reopened: 'Reopened a notice draft'
  , brand_changed: 'Brand profile changed', cloud_links_checked: 'Cloud links checked', links_verified: 'Checked still-up links by Telegram ID', scan_started: 'Started a Telegram scan', scanner_links_cleaned: 'Removed scanner guesses (students asking, not pirates)'};
  // Network (2026-12-12): who forwards from, links to or looks like whom
  // (team-piracy-graph.js, lib/piracy-graph.js). Drawn with a small force
  // layout in the browser, no library.
  var NET_STATE = { pirate: ['Pirate, still up', '#ef4444'], removed: ['Removed or blocked', '#6b7280'], suspect: ['Suspect (linked with pirates)', '#f59e0b'], cleared: ['Marked not piracy', '#94a3b8'], network: ['Same operators, other brands', '#78716c'], linked: ['Linked with one pirate', '#a8a29e'] };
  var NET_KIND = { same: 'same pirate', forward: 'forwarded posts', link: 'links or @mentions', invite: 'invite link', bot: 'links to this bot', uploaded: 'uploaded the brand\'s files or a sale post here', posted: 'posted files here',
    comments: 'its comment group', admin: 'admin of this group', bio: 'linked in their bio', personal: 'their personal channel', named: 'channel named after them',
    credited: 'credited in a caption or on a video thumbnail', payment: 'payment detail in its posts' };
  var NET_TYPE = { person: 'Person', bot: 'Bot', channel: 'Channel or group', credit: 'Ripper credit', payment: 'Payment detail' };
  function loadPiracyNetwork() {
    var n = state.piracy.net;
    n.loading = true; n.error = null;
    api('/team-piracy-graph').then(function (d) {
      n.graph = d.graph || null; n.ready = d.ready !== false; n.layout = null; n.loaded = true; n.loading = false; render();
    }).catch(function (err) { n.loading = false; n.loaded = true; n.error = err.message; render(); });
  }
  function netLabel(x) {
    if (x.type === 'credit') return '"' + (x.title || x.key.slice(7)) + '"';
    if (x.type === 'payment') return '₹ ' + (x.title || x.key.slice(4));
    if (x.type === 'person' || x.type === 'bot') return x.title || (x.username ? '@' + x.username : x.key.indexOf('u:') === 0 ? '@' + x.key.slice(2) : 'Telegram ID ' + x.tgId);
    return x.title || (x.key.indexOf('u:') === 0 ? '@' + x.key.slice(2) : x.key.indexOf('tg:') === 0 ? 'Private channel ' + x.key.slice(3) : 'Invite link');
  }
  // show: 'linked' (default: channels with at least one link), 'live'
  // (linked pirates still up and suspects), 'all' (also lone channels).
  // focus: one node and everything up to depth steps from it (2026-12-15).
  function netVisible(g, show, focus, depth) {
    if (focus) {
      var near = {}, front = {}; near[focus] = front[focus] = 1;
      for (var d = 0; d < (depth || 1); d++) {
        var nxt = {};
        g.links.forEach(function (l) {
          if (front[l.a] && !near[l.b]) { near[l.b] = nxt[l.b] = 1; }
          if (front[l.b] && !near[l.a]) { near[l.a] = nxt[l.a] = 1; }
        });
        front = nxt;
      }
      return { nodes: g.nodes.filter(function (x) { return near[x.key]; }), links: g.links.filter(function (l) { return near[l.a] && near[l.b]; }) };
    }
    var ok = function (x) { return show === 'live' ? (x.state === 'pirate' || x.state === 'suspect') : true; };
    var keep = {}; g.nodes.forEach(function (x) { if (ok(x)) keep[x.key] = 1; });
    var links = g.links.filter(function (l) { return keep[l.a] && keep[l.b]; });
    if (show !== 'all') { var has = {}; links.forEach(function (l) { has[l.a] = has[l.b] = 1; }); keep = has; }
    return { nodes: g.nodes.filter(function (x) { return keep[x.key]; }), links: links };
  }
  // Colour by what to do (2026-12-15). until: a date on the timeline; a
  // channel removed after that date was still up then.
  var NET_ACT = { reup: ['Reported, not removed yet: chase it', '#dc2626'], todo: ['To check and report', '#f59e0b'], parked: ['Parked, on hold or in a network', '#8b5cf6'],
    gone: ['Removed or blocked', '#9ca3af'], cleared: ['Marked not piracy', '#cbd5e1'], context: ['Context only (other brands, one link)', '#d6d3d1'] };
  function netAct(x, until) {
    var st = x.state === 'removed' && until && x.removed && x.removed > until ? 'pirate' : x.state;
    if (st === 'removed') return 'gone';
    if (st === 'cleared') return 'cleared';
    if (st === 'pirate') return x.inLog ? 'reup' : 'parked';
    if (st === 'suspect') return x.find && (x.find.status === 'pending' || x.find.status === 'hold') ? 'parked' : 'todo';
    return 'context';
  }
  function netFill(x, mode, until) {
    if (mode === 'state') return (NET_STATE[until && x.state === 'removed' && x.removed && x.removed > until ? 'pirate' : x.state] || ['', '#888'])[1];
    return NET_ACT[netAct(x, until)][1];
  }
  function netDay(iso, add) { var d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + (add || 0)); return d.toISOString().slice(0, 10); }
  function netDays(a, b) { return Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000); }
  function netLayout(nodes, links) {
    var N = nodes.length, idx = {}, P = [];
    nodes.forEach(function (x, i) { idx[x.key] = i; var a = i * 2.39996, r = 14 * Math.sqrt(i + 1); P.push({ x: r * Math.cos(a), y: r * Math.sin(a), dx: 0, dy: 0 }); });
    var L = links.map(function (l) { return [idx[l.a], idx[l.b]]; });
    var ITER = N > 250 ? 180 : 260;
    for (var it = 0; it < ITER; it++) {
      var t = 8 * (1 - it / ITER) + 0.5;
      for (var i = 0; i < N; i++) { P[i].dx = -P[i].x * 0.03; P[i].dy = -P[i].y * 0.03; }
      for (i = 0; i < N; i++) for (var j = i + 1; j < N; j++) {
        var dx = P[i].x - P[j].x, dy = P[i].y - P[j].y, d2 = dx * dx + dy * dy || 0.01;
        if (d2 > 40000) continue;
        var f = 700 / d2; P[i].dx += dx * f; P[i].dy += dy * f; P[j].dx -= dx * f; P[j].dy -= dy * f;
      }
      L.forEach(function (e) {
        var a = P[e[0]], b = P[e[1]], dx = b.x - a.x, dy = b.y - a.y, d = Math.sqrt(dx * dx + dy * dy) || 0.01, f = (d - 34) * 0.06 / d;
        a.dx += dx * f; a.dy += dy * f; b.dx -= dx * f; b.dy -= dy * f;
      });
      P.forEach(function (q) { var m = Math.sqrt(q.dx * q.dx + q.dy * q.dy) || 1, s2 = Math.min(m, t) / m; q.x += q.dx * s2; q.y += q.dy * s2; });
    }
    var out = {}; nodes.forEach(function (x, i) { out[x.key] = { x: P[i].x, y: P[i].y }; });
    return out;
  }
  // Clean-up (2026-12-15): scanner guesses that may be students asking or
  // sharing unrelated files, not pirates. People tied to channels only by
  // "posted/uploaded" (no admin, credit or payment tie), and finds that are
  // "strong" only because a post mentioned a price. Nothing in the log or a
  // network is listed.
  function netCleanupList(g) {
    var p = state.piracy, byKey = {}; g.nodes.forEach(function (x) { byKey[x.key] = x; });
    var people = g.nodes.filter(function (x) { return x.type === 'person' && /^user:\d+$/.test(x.key) && !x.inLog && !(x.networks && x.networks.length) && x.state !== 'cleared'; })
      .map(function (x) {
        var ls = g.links.filter(function (l) { return l.a === x.key || l.b === x.key; });
        var weak = ls.filter(function (l) { return l.kinds.posted || l.kinds.uploaded; });
        if (!weak.length || ls.some(function (l) { return l.kinds.admin || l.kinds.credited || l.kinds.payment; })) return null;
        return { x: x, weak: weak.map(function (l) { return { o: byKey[l.a === x.key ? l.b : l.a], sample: l.sample }; }) };
      }).filter(Boolean)
      .sort(function (a, b) { return (b.x.state === 'suspect') - (a.x.state === 'suspect') || b.weak.length - a.weak.length; });
    var SALE = 'Sale or price post';
    var finds = (p.candidates || []).filter(function (c) {
      var r = Array.isArray(c.reasons) ? c.reasons : [];
      return (c.status === 'new' || c.status === 'aside') && r.some(function (t) { return String(t).indexOf(SALE) === 0; }) && pirIsStrong(c) && !pirIsStrong({ reasons: r.filter(function (t) { return String(t).indexOf(SALE) !== 0; }) });
    });
    return { people: people, finds: finds };
  }
  // Automatic first pass (2026-12-16): when the Map opens, the server reads each
  // guess's post on Telegram's public page and removes the ones that are clearly
  // someone asking, chat, or nothing of the brand's (team-piracy cleanup_auto).
  // Real uploads are kept and drop off this list; what couldn't be read stays
  // for a person, with the reason. Once per browser session.
  function netAutoClean(g) {
    var p = state.piracy, n = p.net;
    if (n.autoState) return;
    var KEY = 'taai_pir_autoclean';
    try { if (sessionStorage.getItem(KEY)) { n.autoState = 'skip'; return; } } catch (e) {}
    var cl = netCleanupList(g);
    if (!cl.people.length && !cl.finds.length) return;
    n.autoState = 'running';
    var res = { people: {}, finds: {} }, tot = { edges: 0, fixed: 0 };
    var round = function (people, finds, tries) {
      return api('/team-piracy', { method: 'POST', body: JSON.stringify({ action: 'cleanup_auto', people: people, finds: finds }) }).then(function (r) {
        tot.edges += r.edges || 0; tot.fixed += r.fixed || 0;
        Object.keys(r.people || {}).forEach(function (k) { if (!r.people[k].pending) res.people[k] = r.people[k]; });
        Object.keys(r.finds || {}).forEach(function (k) { if (!r.finds[k].pending) res.finds[k] = r.finds[k]; });
        var pp = people.filter(function (k) { return !res.people[k]; }), pf = finds.filter(function (k) { return !res.finds[k]; });
        if ((pp.length || pf.length) && tries < 4) return round(pp, pf, tries + 1);
      });
    };
    round(cl.people.map(function (r) { return r.x.key; }), cl.finds.map(function (c) { return c.id; }), 1).then(function () {
      try { sessionStorage.setItem(KEY, String(Date.now())); } catch (e) {}
      n.autoState = 'done'; n.auto = { people: res.people, finds: res.finds, edges: tot.edges, fixed: tot.fixed };
      if (tot.edges || tot.fixed) { n.loaded = false; n.graph = null; n.layout = null; n.vb = null; loadPiracy(); } else render();
    }).catch(function (err) { n.autoState = 'error'; n.autoErr = err.message; render(); });
  }
  function netAutoWhy(link) {
    var a = state.piracy.net.auto, out = '';
    if (!a || !link) return '';
    Object.keys(a.people).forEach(function (k) { (a.people[k].posts || []).forEach(function (q) { if (q.link === link && q.verdict === 'unknown') out = q.why; }); });
    return out;
  }
  function renderNetCleanup(g) {
    var n = state.piracy.net, cl = netCleanupList(g);
    if (!n.autoState && (cl.people.length || cl.finds.length)) setTimeout(function () { netAutoClean(g); }, 0);
    if (n.autoState === 'running') return '<div class="net-clean-banner"><span>Reading the posts behind ' + (cl.people.length + cl.finds.length) + ' scanner guesses on Telegram to clear the ones that are only people asking or chatting…</span></div>';
    var a = n.auto;
    if (a) {
      cl.people = cl.people.filter(function (r) { var v = a.people[r.x.key]; return !(v && v.kept); });
      cl.finds = cl.finds.filter(function (c) { var v = a.finds[c.id]; return !(v && v.verdict === 'keep'); });
    }
    var total = cl.people.length + cl.finds.length;
    var kept = a ? Object.keys(a.people).filter(function (k) { return a.people[k].kept; }).length : 0;
    var did = a && (a.edges || a.fixed || kept) ? '<span class="net-clean-auto">Checked automatically: ' +
      [a.edges ? a.edges + ' guess' + (a.edges === 1 ? '' : 'es') + ' removed (people asking, chatting or posting other things)' : '', a.fixed ? a.fixed + ' price-only find' + (a.fixed === 1 ? '' : 's') + ' made weaker' : '', kept ? kept + ' real uploader' + (kept === 1 ? '' : 's') + ' kept' : ''].filter(Boolean).join(', ') + '.</span>' : '';
    if (n.autoState === 'error') did = '<span class="net-clean-auto">The automatic check didn\'t finish (' + escapeHtml(n.autoErr || 'error') + '). You can still review them by hand.</span>';
    if (!total) return did ? '<div class="net-clean-banner"><span>' + did + '</span></div>' : '';
    if (!n.cleanOpen) return '<div class="net-clean-banner"><span>' + did + (did ? ' ' : '') + '<b>' + total + '</b> ' + (a ? 'couldn\'t be checked automatically (post deleted, only a photo or file, or no name on it). They may be students asking or sharing unrelated files, not pirates.' : 'may be students asking or sharing unrelated files, not pirates (saved before the scanner could tell the difference).') + '</span><button type="button" class="btn btn-small" id="net-clean-open">Review them</button></div>';
    var sel = n.cleanSel || (n.cleanSel = {}), nSel = Object.keys(sel).filter(function (k) { return sel[k]; }).length;
    var sus = cl.people.filter(function (r) { return r.x.state === 'suspect'; }), grey = cl.people.filter(function (r) { return r.x.state !== 'suspect'; });
    if (sel['grey']) nSel += grey.length - 1;
    return '<div class="net-clean">' +
      '<div class="net-clean-head"><b>Check these scanner guesses</b><button type="button" class="linklike" id="net-clean-close">Close</button></div>' +
      '<div class="field-hint">Open the post. If it was a student asking, or a file that isn\'t a ' + escapeHtml(pirB().name) + ' course, tick it and remove the guess. Real sellers stay. Your takedown log, networks and reviewed finds aren\'t touched, and the next scan only saves real supply.</div>' +
      (sus.length ? '<h4 class="pir-group">People shown as suspects (' + sus.length + ')</h4><ul class="net-clean-list">' + sus.map(function (r) {
        var k = 'p:' + r.x.key;
        return '<li><label class="ev-check"><input type="checkbox" class="js-clean" data-k="' + escapeHtml(k) + '"' + (sel[k] ? ' checked' : '') + '> <b>' + escapeHtml(netLabel(r.x)) + '</b>' + (r.x.state === 'suspect' ? ' <span class="net-back-tag">suspect</span>' : '') + '</label>' +
          '<div class="field-hint">Posted in ' + r.weak.map(function (w) { return escapeHtml(w.o ? netLabel(w.o) : '?') + (w.sample ? ' (<a href="' + escapeHtml(w.sample) + '" target="_blank" rel="noopener noreferrer">open the post</a>' + (netAutoWhy(w.sample) ? ': ' + escapeHtml(netAutoWhy(w.sample)) : '') + ')' : ''); }).join(', ') + '</div></li>';
      }).join('') + '</ul>' : '') +
      (grey.length ? '<ul class="net-clean-list"><li><label class="ev-check"><input type="checkbox" class="js-clean" data-k="grey"' + (sel.grey ? ' checked' : '') + '> <b>' + grey.length + ' more people</b> shown in grey, each only for posting a file in a pirate group</label><div class="field-hint">Not suspects, just clutter on the map. Removing them tidies the map; anyone who really uploads ' + escapeHtml(pirB().name) + ' files comes back on the next scan.</div></li></ul>' : '') +
      (cl.finds.length ? '<h4 class="pir-group">Finds marked strong only because of a price word (' + cl.finds.length + ')</h4><ul class="net-clean-list">' + cl.finds.map(function (c) {
        var k = 'f:' + c.id, s1 = (Array.isArray(c.sample_links) ? c.sample_links : [])[0];
        return '<li><label class="ev-check"><input type="checkbox" class="js-clean" data-k="' + escapeHtml(k) + '"' + (sel[k] ? ' checked' : '') + '> <b>' + escapeHtml(c.title || c.link) + '</b></label>' +
          '<div class="field-hint"><a href="' + escapeHtml(c.link) + '" target="_blank" rel="noopener noreferrer">open the channel</a>' + (s1 ? ' · <a href="' + escapeHtml(s1) + '" target="_blank" rel="noopener noreferrer">a matching post</a>' : '') + '. Ticking it drops only the price reason; the find stays in New finds as a weaker match.</div></li>';
      }).join('') + '</ul>' : '') +
      '<div class="net-clean-foot"><button type="button" class="btn btn-small" id="net-clean-all">Tick all</button><button type="button" class="btn btn-small btn-primary" id="net-clean-go"' + (nSel ? '' : ' disabled') + '>Remove ' + nSel + ' guess' + (nSel === 1 ? '' : 'es') + '</button><span class="field-hint" id="net-clean-msg"></span></div>' +
    '</div>';
  }
  function bindNetCleanup() {
    var p = state.piracy, n = p.net;
    var on = function (id, fn) { var el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
    on('net-clean-open', function () { n.cleanOpen = true; render(); });
    on('net-clean-close', function () { n.cleanOpen = false; render(); });
    on('net-clean-all', function () { n.cleanSel = n.cleanSel || {}; document.querySelectorAll('.js-clean').forEach(function (b) { n.cleanSel[b.getAttribute('data-k')] = true; }); render(); });
    document.querySelectorAll('.js-clean').forEach(function (b) { b.addEventListener('change', function () { n.cleanSel = n.cleanSel || {}; n.cleanSel[b.getAttribute('data-k')] = b.checked; render(); }); });
    on('net-clean-go', function () {
      var keys = Object.keys(n.cleanSel || {}).filter(function (k) { return n.cleanSel[k]; });
      var people = keys.filter(function (k) { return k.indexOf('p:') === 0; }).map(function (k) { return k.slice(2); });
      if (n.cleanSel.grey) netCleanupList(n.graph).people.forEach(function (r) { if (r.x.state !== 'suspect' && people.indexOf(r.x.key) === -1) people.push(r.x.key); });
      var finds = keys.filter(function (k) { return k.indexOf('f:') === 0; }).map(function (k) { return k.slice(2); });
      var nGuess = people.length + finds.length;
      if (!window.confirm('Remove ' + nGuess + ' scanner guess' + (nGuess === 1 ? '' : 'es') + '? People lose their "posted/uploaded" links; finds lose the price reason. This is recorded in Activity.')) return;
      var b = document.getElementById('net-clean-go'); b.disabled = true; b.textContent = 'Removing…';
      api('/team-piracy', { method: 'POST', body: JSON.stringify({ action: 'cleanup_requests', people: people, finds: finds }) }).then(function (r) {
        p.msg = 'Removed ' + (r.edges || 0) + ' links from ' + people.length + ' people and fixed ' + (r.fixed || 0) + ' find' + (r.fixed === 1 ? '' : 's') + '.';
        n.cleanSel = {}; n.cleanOpen = false; n.loaded = false; n.graph = null; n.layout = null; n.vb = null;
        loadPiracy();
      }).catch(function (err) { b.disabled = false; b.textContent = 'Remove'; var m = document.getElementById('net-clean-msg'); if (m) m.textContent = err.message; });
    });
  }
  function renderPiracyNetwork() {
    var n = state.piracy.net;
    if (!n.loaded) { if (!n.loading) setTimeout(loadPiracyNetwork, 0); return '<div class="field-hint">Loading the network…</div>'; }
    if (n.error) return '<div class="msg error">' + escapeHtml(n.error) + '</div>';
    var g = n.graph, tot = g.totals || {};
    var byKey = {}; g.nodes.forEach(function (x) { byKey[x.key] = x; });
    var counts = { pirate: 0, removed: 0, suspect: 0, cleared: 0, linked: 0, network: 0 }, act = { reup: 0, todo: 0, parked: 0, gone: 0, cleared: 0, context: 0 };
    g.nodes.forEach(function (x) { counts[x.state]++; act[netAct(x)]++; });
    var suspects = g.suspects.map(function (k) { return byKey[k]; }).filter(Boolean);
    var ops = (g.operators || []).filter(function (o) { return byKey[o.key]; });
    var pays = g.nodes.filter(function (x) { return x.type === 'payment'; });
    var back = g.nodes.filter(function (x) { return x.cameBack; }).length;
    var mode = n.color || 'act', picked = Object.keys(n.picked || {}).filter(function (k) { return byKey[k]; });
    var dates = g.nodes.map(function (x) { return x.appeared; }).filter(Boolean).sort();
    var t0 = dates[0], today = pirToday(), span = t0 ? Math.max(1, netDays(t0, today)) : 0;
    var tv = n.until && t0 ? Math.min(span, Math.max(0, netDays(t0, n.until))) : span;
    var legend = mode === 'state'
      ? Object.keys(NET_STATE).map(function (k) { return '<span><i style="background:' + NET_STATE[k][1] + '"></i>' + escapeHtml(NET_STATE[k][0]) + '</span>'; }).join('')
      : Object.keys(NET_ACT).map(function (k) { return '<span><i style="background:' + NET_ACT[k][1] + '"></i>' + escapeHtml(NET_ACT[k][0]) + '</span>'; }).join('');
    var opLabel = function (o) { var x = byKey[o.key]; return netLabel(x); };
    return (
      (!n.ready ? '<div class="msg" style="margin-bottom:12px;">The network tables aren\'t set up yet, so this only shows the takedown log and "same pirate" links. Run the <code>piracy_nodes</code> / <code>piracy_edges</code> SQL at the end of <code>supabase/schema.sql</code>, then the scanner fills in who forwards from and links to whom.</div>' : '') +
      renderNetCleanup(g) +
      pirHead('Connections', '<b>' + act.reup + '</b> reported but not removed yet, <b>' + act.todo + '</b> to check' + (back ? ', <b>' + back + '</b> look like a comeback' : '') + (ops.length ? ', <b>' + ops.length + '</b> ' + (ops.length === 1 ? 'person or detail' : 'people or details') + ' behind several channels' : '') + '. Click a dot to see why it\'s there.') +
      '<details class="net-help"><summary>How to read the map</summary>' + '<div class="net-legend" style="margin:8px 0;">' + legend + '<span><i class="ring"></i>came back</span>' +
        '<span><i class="sq"></i>person</span><span><i class="dm"></i>bot</span><span><i class="tri"></i>ripper credit</span>' +
        '<span><i class="ln ln-same"></i>same pirate</span><span><i class="ln ln-uploaded"></i>uploaded</span><span><i class="ln ln-forward"></i>forwarded</span><span><i class="ln ln-link"></i>link</span></div>' + '<div class="field-hint" style="line-height:1.6;">Circles are Telegram channels, groups and invites; squares are people (kept by their permanent Telegram ID, so a rename doesn\'t hide them); diamonds are bots, often "file store" bots that hand out the videos; triangles are ripper credits ("Ripped by X", read from captions and video thumbnails); hexagons are payment details. Lines mean one forwarded posts from the other, linked to it, or looks like the same pirate. A ring around a dot means it looks like the same pirate as a channel that was removed: it came back. A <b>suspect</b> isn\'t in the log yet but has ' + escapeHtml(pirB().name) + ' content, shares an uploader with a pirate, looks like a comeback of one, or (for people, bots and credits) is tied to pirates. <b>Same operators, other brands</b> are channels the same pirates run for other companies\' courses. Open and check before you report anything; a link alone isn\'t proof. Click a dot for details; Shift or Ctrl + click (or "Tap to select" on a phone) picks several to act on together. Drag to move, scroll or pinch to zoom.</div></details>' +
      '<div class="chal-toolbar net-tools">' +
        '<input type="search" id="net-search" list="net-names" placeholder="Find a channel, person or @name" value="' + escapeHtml(n.q || '') + '" aria-label="Find on the map">' +
        '<datalist id="net-names">' + g.nodes.map(function (x) { return '<option value="' + escapeHtml(netLabel(x)) + '">'; }).join('') + '</datalist>' +
        '<details class="net-opts" id="net-opts"' + (n.optsOpen ? ' open' : '') + '><summary>Options</summary><div class="net-opts-body">' +
        (n.focus ? '' : '<select id="net-show" aria-label="What to show">' + [['linked', 'Channels with links'], ['live', 'Only pirates still up and suspects'], ['all', 'Everything, also channels with no links']].map(function (o) { return '<option value="' + o[0] + '"' + (n.show === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select>') +
        '<select id="net-color" aria-label="Colour by"><option value="act"' + (mode === 'act' ? ' selected' : '') + '>Colour by what to do</option><option value="state"' + (mode === 'state' ? ' selected' : '') + '>Colour by status</option></select>' +
        '<label class="ev-check net-money-t"><input type="checkbox" id="net-money"' + (n.money ? ' checked' : '') + '> Follow the money (' + pays.length + ')</label>' +
        '<label class="ev-check"><input type="checkbox" id="net-pickmode"' + (n.pickMode ? ' checked' : '') + '> Tap to select</label>' +
        '<button type="button" class="btn" id="net-reload">↻ Reload</button>' +
        '</div></details>' +
      '</div>' +
      (n.focus && byKey[n.focus] ? '<div class="net-focusbar">Focused on <b>' + escapeHtml(netLabel(byKey[n.focus])) + '</b>, showing ' +
        '<select id="net-depth" aria-label="How far out"><option value="1"' + (n.depth === 2 ? '' : ' selected') + '>what it\'s linked with</option><option value="2"' + (n.depth === 2 ? ' selected' : '') + '>two steps out</option></select>' +
        '<button type="button" class="btn btn-small" id="net-unfocus">Show the whole map</button></div>' : '') +
      (n.money ? '<div class="net-focusbar net-moneybar">' + (pays.length ? 'Payment details (UPI, phone, email, payment pages) and the channels that posted them are lit up.' : 'No payment details found yet. The scanner saves UPI IDs, phone numbers next to pay words, emails and payment pages it reads in pirate posts; they show here when it finds some.') + '</div>' : '') +
      (picked.length ? '<div class="net-pickbar"><b>' + picked.length + ' selected</b>' +
        '<button type="button" class="btn btn-small btn-primary" id="net-pick-takedown">Draft takedown</button>' +
        '<button type="button" class="btn btn-small" id="net-pick-net">Add to network…</button>' +
        '<button type="button" class="btn btn-small" id="net-pick-legal">Draft legal notice</button>' +
        '<button type="button" class="btn btn-small" id="net-pick-clear">Clear</button>' +
        '<span class="field-hint">For a case pack for police or a lawyer, add them to a network, then Records.</span></div>' : '') +
      '<div class="net-legend net-legend-mini">' + (mode === 'state' ? '' : ['reup', 'todo', 'parked', 'gone'].map(function (k) { return '<span><i style="background:' + NET_ACT[k][1] + '"></i>' + escapeHtml(NET_ACT[k][0].replace(/:.*$/, '')) + '</span>'; }).join('')) + '<span><i class="ring"></i>came back</span></div>' +
      '<div class="net-wrap' + (n.full ? ' net-full' : '') + '" id="net-wrap"><div class="net-box" id="net-box"></div>' +
        '<div class="net-boxbtns"><button type="button" class="btn btn-small" id="net-fit" title="Show the whole drawing">Fit</button><button type="button" class="btn btn-small" id="net-fullbtn">' + (n.full ? '✕ Close full screen' : '⤢ Full screen') + '</button></div><div class="net-info" id="net-info"><div class="field-hint">Click a dot to see the channel, why it\'s here and what it\'s linked with.</div></div></div>' +
      (t0 ? '<div class="net-time"><button type="button" class="btn btn-small" id="net-play" aria-label="Play the timeline">' + (n.playing ? '❚❚ Pause' : '▶ Play') + '</button>' +
        '<input type="range" id="net-until" min="0" max="' + span + '" value="' + tv + '" aria-label="Show the map as it was on a date">' +
        '<span id="net-until-l" class="net-time-l">' + (tv >= span ? 'Today' : escapeHtml(pirFmtDate(netDay(t0, tv)))) + '</span></div>' +
        '<div class="field-hint" style="margin-top:2px;">Drag back in time to see how the network grew (first report or first seen by the scanner); channels removed later show as still up on that date.</div>' : '') +
      (n.money && pays.length ? '<h3 class="net-h">Payment details (' + pays.length + ')</h3><ul class="net-oplist">' + pays.map(function (x) {
          var chans = g.links.filter(function (l) { return (l.a === x.key || l.b === x.key); }).map(function (l) { return byKey[l.a === x.key ? l.b : l.a]; }).filter(Boolean);
          return '<li><button type="button" class="linklike js-net-pick" data-key="' + escapeHtml(x.key) + '"><span class="net-dot" style="background:' + netFill(x, mode) + '"></span>' + escapeHtml(netLabel(x)) + '</button>' +
            '<span class="field-hint"> in ' + chans.length + ' channel' + (chans.length === 1 ? '' : 's') + ': ' + escapeHtml(chans.slice(0, 4).map(netLabel).join(', ')) + (chans.length > 4 ? '…' : '') + '</span>' +
            '<button type="button" class="btn btn-small js-net-focus" data-key="' + escapeHtml(x.key) + '">Focus</button></li>';
        }).join('') + '</ul>' : '') +
      '<h3 class="net-h">Who runs them (' + ops.length + ')</h3>' +
      (ops.length ? '<div class="field-hint" style="margin-bottom:6px;">People, payment details, ripper credits and bots tied to two or more pirate or suspect channels as admin, uploader, poster, credit, payment or bot. Usually one person behind several channels: the best target for a legal notice.</div><ul class="net-oplist">' + ops.map(function (o) {
          var x = byKey[o.key];
          return '<li><button type="button" class="linklike js-net-pick" data-key="' + escapeHtml(o.key) + '"><span class="net-dot" style="background:' + netFill(x, mode) + '"></span>' + escapeHtml(opLabel(o)) + '</button>' +
            '<span class="field-hint"> ' + escapeHtml(NET_TYPE[x.type] || '') + ' · ' + o.channels.length + ' channels (' + o.up + ' still up, ' + o.removed + ' removed) · ' + escapeHtml(o.kinds.map(function (k) { return NET_KIND[k] || k; }).join(', ')) + '</span>' +
            '<span class="net-opbtns"><button type="button" class="btn btn-small js-net-focus" data-key="' + escapeHtml(o.key) + '">Focus</button>' +
            '<button type="button" class="btn btn-small js-net-oppick" data-key="' + escapeHtml(o.key) + '">Select with channels</button></span></li>';
        }).join('') + '</ul>' : '<div class="field-hint">Nobody tied to two or more pirate channels yet. This fills in as the scanner reads admins, uploaders, credits and payment details.</div>') +
      '<h3 class="net-h">Suspects not in the log (' + suspects.length + ')</h3>' +
      (suspects.length ? '<div class="students-table-wrap"><table class="students-table sitedata-table"><thead><tr><th>Who</th><th>Type</th><th>Linked pirates</th><th>Members</th><th>Scanner</th><th></th></tr></thead><tbody>' +
        suspects.map(function (x) {
          return '<tr><td><div class="pir-name">' + escapeHtml(netLabel(x)) + (x.cameBack ? ' <span class="net-back-tag">came back</span>' : '') + '</div>' + (x.why && x.why.length ? '<div class="field-hint net-why-row">' + escapeHtml(x.why.filter(function (w) { return w.indexOf('New finds') === -1; })[0] || x.why[0]) + '</div>' : '') + (x.link ? '<a href="' + escapeHtml(x.link) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(String(x.link).replace('https://', '')) + '</a>' : '<span class="field-hint">' + (x.type === 'credit' ? 'seen in captions or on thumbnails' : x.type === 'payment' ? 'seen in sale posts' : 'no public username') + '</span>') + '</td>' +
            '<td>' + escapeHtml(NET_TYPE[x.type] || '') + '</td>' +
            '<td>' + x.near + (x.sharedUploader ? '<div class="field-hint">same uploader as ' + x.sharedUploader + '</div>' : '') + (x.uploads ? '<div class="field-hint">posted in ' + x.uploads + '</div>' : '') + '</td><td>' + (x.subs ? Number(x.subs).toLocaleString('en-IN') : '-') + '</td>' +
            '<td>' + (x.find ? escapeHtml({ 'new': 'In Found', confirmed: 'Confirmed', dismissed: 'Not piracy', pending: 'Parked', hold: 'On hold', aside: 'Set aside' }[x.find.status] || x.find.status) : x.type !== 'channel' ? '-' : x.read ? 'Read, score ' + (x.score || 0) : 'Not read yet') + '</td>' +
            '<td class="net-rowbtns"><button type="button" class="btn btn-small js-net-pick" data-key="' + escapeHtml(x.key) + '">Show</button><button type="button" class="btn btn-small js-net-focus" data-key="' + escapeHtml(x.key) + '">Focus</button></td></tr>';
        }).join('') + '</tbody></table></div>'
        : '<div class="field-hint">' + (n.ready ? 'None yet. They appear after the scanner has read channels that known pirates link to.' : 'None yet: suspects come from the scanner\'s network data.') + '</div>') +
      (tot.dropped ? '<div class="field-hint" style="margin-top:8px;">' + tot.dropped + ' more weakly linked channels are left out of the drawing.</div>' : '')
    );
  }
  function netInfoHtml(x, g) {
    var n = state.piracy.net, mode = n.color || 'act';
    var byKey = {}; g.nodes.forEach(function (y) { byKey[y.key] = y; });
    var links = g.links.filter(function (l) { return l.a === x.key || l.b === x.key; });
    var st = mode === 'state' ? (NET_STATE[x.state] || [x.state, '#888']) : NET_ACT[netAct(x)];
    var op = (g.operators || []).filter(function (o) { return o.key === x.key; })[0];
    var runBy = (g.operators || []).filter(function (o) { return o.channels.indexOf(x.key) !== -1; });
    var picked = n.picked && n.picked[x.key];
    return '<div class="pir-name" style="font-size:15px;">' + escapeHtml(netLabel(x)) + '</div>' +
      (x.link ? '<a href="' + escapeHtml(x.link) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(String(x.link).replace('https://', '')) + '</a>' : '') +
      '<div class="field-hint">' + escapeHtml(NET_TYPE[x.type] || '') + (x.username && x.type !== 'channel' ? ' · @' + escapeHtml(x.username) : '') +
        (x.tgId ? ' · Telegram ID ' + escapeHtml(x.tgId) + ' (stays the same if they rename)' : '') + '</div>' +
      '<div class="net-actions">' +
        '<button type="button" class="btn btn-small" id="net-focus-this">' + (n.focus === x.key ? 'Focused' : 'Focus on this') + '</button>' +
        '<button type="button" class="btn btn-small" id="net-pick-this">' + (picked ? 'Unselect' : 'Select') + '</button>' +
        (links.length ? '<button type="button" class="btn btn-small" id="net-pick-near">Select with linked</button>' : '') +
      '</div>' +
      '<div style="margin:6px 0;"><span class="net-dot" style="background:' + st[1] + '"></span> ' + escapeHtml(st[0]) + '</div>' +
      (x.why && x.why.length ? '<div class="net-why"><b>Why it\'s on the map</b><ul>' + x.why.map(function (w) { return '<li>' + escapeHtml(w) + '</li>'; }).join('') + '</ul></div>' : '') +
      (x.cameBack ? '<div class="msg net-back-msg">Came back: looks like the same pirate as a channel that was removed. Report it with the old link as history.</div>' : '') +
      (op ? '<div class="field-hint"><b>Behind ' + op.channels.length + ' channels</b> (' + op.up + ' still up, ' + op.removed + ' removed).</div>' : '') +
      (runBy.length ? '<div class="field-hint">Run by or tied to: ' + runBy.map(function (o) { return '<button type="button" class="linklike js-net-pick" data-key="' + escapeHtml(o.key) + '">' + escapeHtml(netLabel(byKey[o.key])) + '</button>'; }).join(', ') + '</div>' : '') +
      (x.adminOf ? '<div class="field-hint">Admin of ' + x.adminOf + ' known pirate group' + (x.adminOf === 1 ? '' : 's') + '.</div>' : '') +
      (x.sharedUploader ? '<div class="field-hint">Shares an uploader with ' + x.sharedUploader + ' known pirate channel' + (x.sharedUploader === 1 ? '' : 's') + '.</div>' : '') +
      (x.runs ? '<div class="field-hint">' + escapeHtml(x.role ? x.role.charAt(0).toUpperCase() + x.role.slice(1) : 'Account') + ' of ' + escapeHtml(x.runs) + '</div>' : '') +
      (x.inLog ? '<div class="field-hint">In the log: ' + escapeHtml(x.statuses.map(function (s) { return (PIR_STATUS[s] || [s])[0]; }).join(', ')) + (x.first ? ', first reported ' + escapeHtml(pirFmtDate(x.first)) : '') + (x.removed ? ', removed ' + escapeHtml(pirFmtDate(x.removed)) : '') + '</div>' : '<div class="field-hint">Not in the log.' + (x.appeared ? ' First seen ' + escapeHtml(pirFmtDate(x.appeared)) + '.' : '') + '</div>') +
      (x.find ? '<div class="field-hint">Scanner find: ' + escapeHtml({ 'new': 'waiting for review in New finds', confirmed: 'turned into a notice', dismissed: 'marked not piracy', pending: 'parked to act later', hold: 'on hold for investigation', aside: 'set aside' }[x.find.status] || x.find.status) + '</div>' : '') +
      (x.subs ? '<div class="field-hint">' + Number(x.subs).toLocaleString('en-IN') + ' members</div>' : '') +
      (x.reasons && x.reasons.length ? '<details class="net-scan"><summary>What the scanner saw (' + x.reasons.length + ')</summary><ul class="pir-reasons">' + x.reasons.map(function (r) { return '<li>' + escapeHtml(pirHuman(r)) + '</li>'; }).join('') + '</ul></details>' : '') +
      '<div style="margin-top:8px;font-weight:600;">Linked with ' + links.length + '</div>' +
      '<ul class="net-links">' + links.map(function (l) {
        var o = byKey[l.a === x.key ? l.b : l.a]; if (!o) return '';
        var kinds = Object.keys(l.kinds).map(function (k) { return NET_KIND[k] || k; }).join(', ');
        return '<li><button type="button" class="linklike js-net-pick" data-key="' + escapeHtml(o.key) + '"><span class="net-dot" style="background:' + netFill(o, mode) + '"></span>' + escapeHtml(netLabel(o)) + '</button>' +
          '<div class="field-hint">' + escapeHtml(kinds) + (l.why ? ': ' + escapeHtml(l.why) : '') + (l.sample ? ' · <a href="' + escapeHtml(l.sample) + '" target="_blank" rel="noopener noreferrer">post</a>' : '') + '</div></li>';
      }).join('') + '</ul>' +
      (x.find && x.find.status === 'new' ? '<button type="button" class="btn btn-small" id="net-to-found" style="margin-top:8px;">Review it in New finds</button>' : '') +
      (x.networks && x.networks.length ? '<div class="field-hint" style="margin-top:6px;">In network' + (x.networks.length > 1 ? 's' : '') + ': ' + escapeHtml(x.networks.join(', ')) + '</div>' : '') +
      '<button type="button" class="btn btn-small" id="net-to-pool" style="margin-top:8px;">Add to network…</button>';
  }
  function bindPiracyNetwork() {
    var p = state.piracy, n = p.net;
    if (!n.picked) n.picked = {};
    var $ = function (id) { return document.getElementById(id); };
    var on = function (id, ev, fn) { var el = $(id); if (el) el.addEventListener(ev, fn); };
    var stopPlay = function () { if (n.timer) { clearInterval(n.timer); n.timer = null; } n.playing = false; };
    var refocus = function (key) { stopPlay(); n.focus = key; n.depth = n.depth || 1; n.layout = null; n.vb = null; if (key) n.sel = key; render(); };
    on('net-show', 'change', function () { n.show = $('net-show').value; n.layout = null; n.vb = null; render(); });
    on('net-color', 'change', function () { n.color = $('net-color').value; render(); });
    on('net-money', 'change', function () { n.money = $('net-money').checked; render(); });
    on('net-pickmode', 'change', function () { n.pickMode = $('net-pickmode').checked; });
    on('net-depth', 'change', function () { n.depth = +$('net-depth').value; n.layout = null; n.vb = null; render(); });
    on('net-unfocus', 'click', function () { refocus(null); });
    bindNetCleanup();
    on('net-fullbtn', 'click', function () { n.full = !n.full; n.vb = null; document.body.classList.toggle('net-noscroll', !!n.full); render(); });
    on('net-fit', 'click', function () { n.vb = null; render(); });
    if (!window.__netEsc) { window.__netEsc = true; document.addEventListener('keydown', function (e) { var nn = state.piracy && state.piracy.net; if (e.key === 'Escape' && nn && nn.full) { nn.full = false; nn.vb = null; document.body.classList.remove('net-noscroll'); render(); } }); }
    if (!n.full || state.tab !== 'piracy' || p.sub !== 'network') document.body.classList.remove('net-noscroll');
    var oo = $('net-opts'); if (oo) oo.addEventListener('toggle', function () { n.optsOpen = oo.open; });
    if (!window.__netOptsClose) { window.__netOptsClose = true; document.addEventListener('pointerdown', function (e) { var d = document.getElementById('net-opts'); if (d && d.open && !d.contains(e.target)) { d.open = false; } }); }
    on('net-reload', 'click', function () { stopPlay(); n.loaded = false; n.graph = null; n.vb = null; n.layout = null; render(); });
    var box = $('net-box');
    if (!box || !n.graph) return;
    var g = n.graph, byKey = {}; g.nodes.forEach(function (x) { byKey[x.key] = x; });
    var mode = n.color || 'act';
    // Search: pick a match on the map, or focus on it when it isn't drawn.
    var se = $('net-search');
    if (se) {
      var find = function () {
        var q = se.value.trim().toLowerCase().replace(/^@/, ''); n.q = se.value.trim();
        if (!q) return;
        var score = function (x) { var l = netLabel(x).toLowerCase(), u = (x.username || '').toLowerCase(); return l === q || u === q ? 3 : l.indexOf(q) === 0 || u.indexOf(q) === 0 ? 2 : l.indexOf(q) !== -1 || u.indexOf(q) !== -1 || x.key.toLowerCase().indexOf(q) !== -1 ? 1 : 0; };
        var best = g.nodes.map(function (x) { return [score(x), x]; }).filter(function (a) { return a[0]; }).sort(function (a, b) { return b[0] - a[0]; })[0];
        if (!best) { se.setCustomValidity('Nothing on the map matches'); se.reportValidity(); return; }
        se.setCustomValidity('');
        if (pos && pos[best[1].key]) select(best[1].key, true); else refocus(best[1].key);
      };
      // Enter, or picking a suggestion from the list (not on blur, which would
      // redraw the details panel under a click).
      var labels = {}; g.nodes.forEach(function (x) { labels[netLabel(x)] = 1; });
      se.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); find(); } });
      se.addEventListener('input', function (e) { se.setCustomValidity(''); if (labels[se.value] && (!e.inputType || e.inputType === 'insertReplacementText')) find(); });
    }
    // Selection actions.
    var pickedNodes = function () { return Object.keys(n.picked).map(function (k) { return byKey[k]; }).filter(Boolean); };
    on('net-pick-clear', 'click', function () { n.picked = {}; render(); });
    on('net-pick-takedown', 'click', function () {
      var members = pickedNodes().map(memberFromNode);
      pirStartTakedown(pirSectionsFor(members), 'Takedown: ' + members.length + ' from the map');
    });
    on('net-pick-net', 'click', function () { pirOpenPicker(pickedNodes().map(memberFromNode)); });
    on('net-pick-legal', 'click', function () {
      var members = pickedNodes().map(memberFromNode), held = pirHeld();
      var blocked = members.filter(function (m) { return m.link && pirHeldWhy(m.link, held); });
      if (blocked.length) { p.error = blocked.length + ' of these ' + (blocked.length === 1 ? 'is' : 'are') + ' on hold (' + pirHeldWhy(blocked[0].link, held) + '). Release the hold first, or leave ' + (blocked.length === 1 ? 'it' : 'them') + ' out.'; render(); return; }
      var l = pirLegalFromNetwork({ name: members.length + ' from the map', members: members });
      casesApi({ action: 'save_draft', kind: 'legal', title: l.title, network_id: null, body: l }).then(function (r) { p.pool.drafts.unshift(r.draft); pirOpenDraft(r.draft); }).catch(function (err) { p.error = err.message; render(); });
    });
    var vis = netVisible(g, n.show, n.focus && byKey[n.focus] ? n.focus : null, n.depth);
    if (!vis.nodes.length) { box.innerHTML = '<div class="field-hint" style="padding:16px;">Nothing to draw yet.</div>'; return; }
    if (!n.layout) n.layout = netLayout(vis.nodes, vis.links);
    var pos = n.layout;
    var xs = vis.nodes.map(function (x) { return pos[x.key].x; }), ys = vis.nodes.map(function (x) { return pos[x.key].y; });
    var minX = Math.min.apply(null, xs) - 40, minY = Math.min.apply(null, ys) - 30, w = Math.max.apply(null, xs) - minX + 40, h = Math.max.apply(null, ys) - minY + 30;
    var vb = n.vb || [minX, minY, w, h];
    var rad = function (x) { return 4 + Math.min(7, Math.log10((x.subs || 0) + 1) * 2); };
    var kindOf = function (l) { return l.kinds.same ? 'same' : l.kinds.admin ? 'admin' : l.kinds.uploaded ? 'uploaded' : l.kinds.credited ? 'credited' : l.kinds.payment ? 'payment' : l.kinds.forward ? 'forward' : l.kinds.bot ? 'bot' : l.kinds.invite ? 'invite' : l.kinds.posted ? 'posted' : 'link'; };
    var shape = function (x, r) {
      var f = netFill(x, mode, n.until);
      if (x.type === 'person') return '<rect class="ns" x="' + (-r).toFixed(1) + '" y="' + (-r).toFixed(1) + '" width="' + (2 * r).toFixed(1) + '" height="' + (2 * r).toFixed(1) + '" rx="1.5" fill="' + f + '"/>';
      if (x.type === 'credit') { var t2 = (r * 1.35).toFixed(1); return '<polygon class="ns" points="0,-' + t2 + ' ' + t2 + ',' + (r * 0.9).toFixed(1) + ' -' + t2 + ',' + (r * 0.9).toFixed(1) + '" fill="' + f + '"/>'; }
      if (x.type === 'payment') { var hh = (r * 1.15).toFixed(1); return '<polygon class="ns" points="-' + hh + ',-' + (r * 0.6).toFixed(1) + ' 0,-' + hh + ' ' + hh + ',-' + (r * 0.6).toFixed(1) + ' ' + hh + ',' + (r * 0.6).toFixed(1) + ' 0,' + hh + ' -' + hh + ',' + (r * 0.6).toFixed(1) + '" fill="' + f + '"/>'; }
      if (x.type === 'bot') { var d = (r * 1.3).toFixed(1); return '<polygon class="ns" points="0,-' + d + ' ' + d + ',0 0,' + d + ' -' + d + ',0" fill="' + f + '"/>'; }
      return '<circle class="ns" r="' + r.toFixed(1) + '" fill="' + f + '"/>';
    };
    // Money trail: payment details and the channels tied to them.
    var money = {};
    if (n.money) g.links.forEach(function (l) { var a = byKey[l.a], b = byKey[l.b]; if ((a && a.type === 'payment') || (b && b.type === 'payment') || l.kinds.payment) { money[l.a] = money[l.b] = 1; } });
    box.innerHTML = '<svg id="net-svg" class="' + (n.money ? 'money' : '') + '" viewBox="' + vb.join(' ') + '" preserveAspectRatio="xMidYMid meet">' +
      vis.links.map(function (l) { var a = pos[l.a], b = pos[l.b]; return '<line class="nl nl-' + kindOf(l) + (money[l.a] && money[l.b] ? ' mon' : '') + '" data-a="' + escapeHtml(l.a) + '" data-b="' + escapeHtml(l.b) + '" x1="' + a.x.toFixed(1) + '" y1="' + a.y.toFixed(1) + '" x2="' + b.x.toFixed(1) + '" y2="' + b.y.toFixed(1) + '"/>'; }).join('') +
      vis.nodes.map(function (x) {
        var q = pos[x.key], r = rad(x), lab = x.key === n.focus || x.state === 'suspect' || (x.state === 'pirate' && (x.near >= 2 || (x.subs || 0) >= 300)) || (n.money && x.type === 'payment');
        return '<g class="nn nn-' + x.state + (n.picked[x.key] ? ' picked' : '') + (money[x.key] ? ' mon' : '') + '" data-key="' + escapeHtml(x.key) + '" transform="translate(' + q.x.toFixed(1) + ' ' + q.y.toFixed(1) + ')">' +
          (x.cameBack ? '<circle class="nring" r="' + (r + 3.2).toFixed(1) + '"/>' : '') +
          (n.picked[x.key] ? '<circle class="npick" r="' + (r + 5.5).toFixed(1) + '"/>' : '') +
          shape(x, r) +
          (lab ? '<text x="' + (r + 3).toFixed(1) + '" y="3.5">' + escapeHtml(netLabel(x).slice(0, 22)) + '</text>' : '') +
          '<title>' + escapeHtml(netLabel(x)) + (x.cameBack ? ' (came back)' : '') + (x.why && x.why.length ? '\n' + escapeHtml(x.why.join('\n')) : '') + '</title></g>';
      }).join('') + '</svg>';
    var svg = $('net-svg');
    var info = $('net-info');
    // Timeline: hide what wasn't known yet on that date; recolour removals.
    var dates = g.nodes.map(function (x) { return x.appeared; }).filter(Boolean).sort(), t0 = dates[0];
    function applyTime() {
      var u = n.until;
      svg.querySelectorAll('.nn').forEach(function (el) {
        var x = byKey[el.getAttribute('data-key')], hide = !!(u && x.appeared && x.appeared > u);
        el.classList.toggle('later', hide);
        var s = el.querySelector('.ns'); if (s) s.setAttribute('fill', netFill(x, mode, u));
        var ring = el.querySelector('.nring'); if (ring) ring.style.display = u && u < today ? 'none' : '';
      });
      svg.querySelectorAll('.nl').forEach(function (el) {
        var a = byKey[el.getAttribute('data-a')], b = byKey[el.getAttribute('data-b')];
        el.classList.toggle('later', !!(u && ((a.appeared && a.appeared > u) || (b.appeared && b.appeared > u))));
      });
      var lab = $('net-until-l'); if (lab) lab.textContent = u ? pirFmtDate(u) : 'Today';
    }
    var today = pirToday(), sl = $('net-until');
    var setUntil = function (v) { var span = +sl.max; n.until = v >= span ? null : netDay(t0, v); applyTime(); };
    if (sl) {
      sl.addEventListener('input', function () { stopPlay(); var pb = $('net-play'); if (pb) pb.textContent = '▶ Play'; setUntil(+sl.value); });
      on('net-play', 'click', function () {
        var pb = $('net-play');
        if (n.playing) { stopPlay(); pb.textContent = '▶ Play'; return; }
        var span = +sl.max, step = Math.max(1, Math.round(span / 80)), v = +sl.value >= span ? 0 : +sl.value;
        n.playing = true; pb.textContent = '❚❚ Pause';
        n.timer = setInterval(function () {
          if (!document.body.contains(sl) || p.sub !== 'network') { stopPlay(); return; }
          v = Math.min(span, v + step); sl.value = v; setUntil(v);
          if (v >= span) { stopPlay(); pb.textContent = '▶ Play'; }
        }, 110);
      });
      if (n.until) applyTime();
    }
    function pickToggle(keys, onOff) {
      keys.forEach(function (k) { if (onOff === false || (onOff == null && n.picked[k])) delete n.picked[k]; else n.picked[k] = 1; });
      render();
    }
    function select(key, center) {
      var x = byKey[key]; if (!x) return;
      n.sel = key;
      var near = {}; near[key] = 1;
      g.links.forEach(function (l) { if (l.a === key) near[l.b] = 1; if (l.b === key) near[l.a] = 1; });
      svg.classList.add('has-sel');
      svg.querySelectorAll('.nn').forEach(function (el) { var k = el.getAttribute('data-key'); el.classList.toggle('on', !!near[k]); el.classList.toggle('sel', k === key); });
      svg.querySelectorAll('.nl').forEach(function (l) { l.classList.toggle('on', l.getAttribute('data-a') === key || l.getAttribute('data-b') === key); });
      info.innerHTML = netInfoHtml(x, g);
      info.querySelectorAll('.js-net-pick').forEach(function (b) { b.addEventListener('click', function () { var k = b.getAttribute('data-key'); if (pos[k]) select(k, true); else refocus(k); }); });
      var tf = $('net-to-found');
      if (tf) tf.addEventListener('click', function () { p.sub = 'found'; p.foundFilter = 'new'; render(); window.scrollTo(0, 0); });
      var tpool = $('net-to-pool');
      if (tpool) tpool.addEventListener('click', function () { pirOpenPicker([memberFromNode(x)]); });
      var fo = $('net-focus-this');
      if (fo) fo.addEventListener('click', function () { if (n.focus !== key) refocus(key); });
      var pt = $('net-pick-this');
      if (pt) pt.addEventListener('click', function () { pickToggle([key]); });
      var pn = $('net-pick-near');
      if (pn) pn.addEventListener('click', function () { pickToggle(Object.keys(near), true); });
      if (center && pos[key]) { var zw = Math.min(vb[2], 320), zh = vb[3] * zw / vb[2]; vb = [pos[key].x - zw / 2, pos[key].y - zh / 2, zw, zh]; setVb(); }
    }
    function setVb() { n.vb = vb; svg.setAttribute('viewBox', vb.map(function (v) { return v.toFixed(1); }).join(' ')); }
    // Pan (drag) and zoom (wheel, pinch). A tap without movement selects;
    // Shift/Ctrl/Cmd + click, or "Tap to select", adds to the selection.
    var pts = {}, start = null, moved = false;
    function scale() { var r = svg.getBoundingClientRect(); return Math.max(vb[2] / r.width, vb[3] / r.height); }
    function zoom(f, cx, cy) {
      var r = svg.getBoundingClientRect(), s0 = scale();
      var wx = vb[0] + (cx - r.left) * s0 + (vb[2] - r.width * s0) / 2, wy = vb[1] + (cy - r.top) * s0 + (vb[3] - r.height * s0) / 2;
      var nw = Math.min(Math.max(vb[2] * f, 60), 6000), k = nw / vb[2];
      vb = [wx - (wx - vb[0]) * k, wy - (wy - vb[1]) * k, nw, vb[3] * k]; setVb();
    }
    svg.addEventListener('wheel', function (e) { e.preventDefault(); zoom(e.deltaY > 0 ? 1.15 : 1 / 1.15, e.clientX, e.clientY); }, { passive: false });
    svg.addEventListener('pointerdown', function (e) {
      pts[e.pointerId] = { x: e.clientX, y: e.clientY };
      start = { vb: vb.slice(), x: e.clientX, y: e.clientY, d: null }; moved = false;
      var ids = Object.keys(pts); if (ids.length === 2) { var a = pts[ids[0]], b = pts[ids[1]]; start.d = Math.hypot(a.x - b.x, a.y - b.y); }
      svg.setPointerCapture(e.pointerId);
    });
    svg.addEventListener('pointermove', function (e) {
      if (!pts[e.pointerId] || !start) return;
      pts[e.pointerId] = { x: e.clientX, y: e.clientY };
      var ids = Object.keys(pts);
      if (ids.length === 2 && start.d) {
        var a = pts[ids[0]], b = pts[ids[1]], d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d > 0) { vb = start.vb.slice(); zoom(start.d / d, (a.x + b.x) / 2, (a.y + b.y) / 2); }
        moved = true; return;
      }
      var dx = e.clientX - start.x, dy = e.clientY - start.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) moved = true;
      if (moved) { var s0 = scale(); vb = [start.vb[0] - dx * s0, start.vb[1] - dy * s0, vb[2], vb[3]]; setVb(); }
    });
    function up(e) {
      var wasTap = !moved && Object.keys(pts).length === 1;
      delete pts[e.pointerId];
      if (wasTap) {
        var hit = document.elementFromPoint(e.clientX, e.clientY);
        var el = hit && hit.closest ? hit.closest('.nn') : null;
        if (el && !el.classList.contains('later')) {
          var k = el.getAttribute('data-key');
          if (e.shiftKey || e.ctrlKey || e.metaKey || n.pickMode) { n.sel = k; pickToggle([k]); }
          else select(k, false);
        }
      }
      if (!Object.keys(pts).length) start = null;
    }
    svg.addEventListener('pointerup', up);
    svg.addEventListener('pointercancel', function (e) { delete pts[e.pointerId]; start = null; });
    document.querySelectorAll('.net-oplist .js-net-pick, table .js-net-pick').forEach(function (b) {
      b.addEventListener('click', function () { var k = b.getAttribute('data-key'); if (pos[k]) { select(k, true); box.scrollIntoView({ block: 'nearest' }); } else { refocus(k); } });
    });
    document.querySelectorAll('.js-net-focus').forEach(function (b) { b.addEventListener('click', function () { refocus(b.getAttribute('data-key')); window.scrollTo(0, 0); }); });
    document.querySelectorAll('.js-net-oppick').forEach(function (b) {
      b.addEventListener('click', function () { var o = (g.operators || []).filter(function (q) { return q.key === b.getAttribute('data-key'); })[0]; if (o) pickToggle([o.key].concat(o.channels), true); });
    });
    if (n.sel && byKey[n.sel] && pos[n.sel]) select(n.sel, !!(n.focus && n.sel === n.focus && !n.vb));
  }

  function loadPiracyAudit(older) {
    var a = state.piracy.audit;
    a.loading = true; a.error = null;
    var last = a.rows.length ? a.rows[a.rows.length - 1].seq : 0;
    api('/team-piracy-audit' + (older && last ? '?before=' + last : '')).then(function (d) {
      a.ready = d.ready !== false; a.error = d.ready === false ? null : (d.error || null);
      a.rows = older ? a.rows.concat(d.rows || []) : (d.rows || []);
      if (!older) a.verify = d.verify || null;
      a.more = !!d.more; a.loaded = true; a.loading = false; render();
    }).catch(function (err) { a.loading = false; a.loaded = true; a.error = err.message; render(); });
  }
  function auditSummary(r) {
    var d = r.detail || {};
    if (r.action === 'log_changed' && d.from && d.to) return Object.keys(d.to).map(function (k) { return k + ': ' + (d.from[k] == null ? '-' : d.from[k]) + ' → ' + (d.to[k] == null ? '-' : d.to[k]); }).join(', ');
    if (r.action === 'find_reviewed' || r.action === 'learned_term_reviewed') return (d.from || '-') + ' → ' + (d.to || '-') + (d.note ? ' · ' + d.note : '');
    if (r.action === 'network_member_added') return (d.members || []).join(', ');
    if (r.action === 'network_changed') return Object.keys(d.changed || {}).map(function (k) { return k + ': ' + (d.changed[k].from || '-') + ' → ' + (d.changed[k].to || '-'); }).join('; ');
    if (/^draft_/.test(r.action)) return d.kind === 'legal' ? 'legal notice' : 'takedown notice';
    if (r.action === 'log_added' || r.action === 'notice_auto_logged') return (d.added || 0) + ' added, ' + (d.updated || 0) + ' updated' + (d.links ? ' (' + d.links.length + ' links)' : '');
    if (r.action === 'case_pack_exported') return (d.files ? d.files.length : 0) + ' files' + (d.mismatched ? ', ' + d.mismatched + ' fingerprint mismatch' : '') + (d.zip ? ' · ' + d.zip : '');
    if (r.action === 'evidence_opened' || r.action === 'evidence_downloaded') return d.via === 'drive' ? 'sent to Google Drive (large file)' : '';
    if (r.action === 'scanner_links_cleaned') return (d.edges_removed || 0) + ' links removed from ' + (d.people ? d.people.length : 0) + ' people, ' + (d.finds_fixed || 0) + ' finds fixed';
    if (r.action === 'evidence_list_loaded') return (d.files || 0) + ' files';
    if (r.action === 'records_loaded') return (d.cases || 0) + ' cases';
    if (r.action === 'evidence_links_checked') return (d.links || 0) + ' links: ' + (d.up || 0) + ' up, ' + (d.removed || 0) + ' removed' + (d.queued ? ', ' + d.queued + ' queued for a screenshot' : '');
    if (r.action === 'evidence_capture_requested') return (d.links ? d.links.length : 0) + ' links';
    if (r.action === 'evidence_verified') return (d.ok || 0) + ' of ' + (d.files || 0) + ' match' + (d.problems && d.problems.length ? ' · ' + d.problems.join('; ') : '');
    if (r.action === 'evidence_uploaded') return (d.bytes ? Math.round(d.bytes / 1024).toLocaleString('en-IN') + ' KB · ' : '') + 'SHA-256 ' + String(d.sha256 || '').slice(0, 16) + '…' + (d.report ? ' · report #' + d.report.n : '');
    return '';
  }
  function renderPiracyActivity() {
    var a = state.piracy.audit;
    if (!a.loaded) return '<div class="field-hint">Loading activity…</div>';
    if (!a.ready) return '<div class="msg msg-error">The activity log isn\'t set up yet: run the "Piracy audit and custody log" SQL at the end of supabase/schema.sql in the Supabase SQL editor.</div>';
    var v = a.verify, q = (a.q || '').trim().toLowerCase();
    var head = pirHead('History', (v && !v.error && !v.first_bad_seq ? 'Every action is recorded and the chain is intact.' : 'Every change, evidence opening and export, with who and when (IST).'), '<button type="button" class="btn btn-primary" id="aud-reload"' + (a.loading ? ' disabled' : '') + '>' + (a.loading ? 'Checking…' : 'Refresh and re-check') + '</button>', '<div class="field-hint">Every change to the takedown log and scanner finds, and every evidence file opened, downloaded or exported, with who and when (IST). Entries can\'t be edited or deleted, and each one is chained to the one before it by a fingerprint, so any change to past entries shows up below.</div>') +
      (v && !v.error ? (v.first_bad_seq
          ? '<div class="msg msg-error"><b>Chain broken at entry #' + escapeHtml(String(v.first_bad_seq)) + '.</b> An entry from there on was changed or removed outside this page. Tell the owner.</div>'
          : '<div class="msg msg-ok">Chain intact: all ' + Number(v.total || 0).toLocaleString('en-IN') + ' entries unchanged since they were written. Latest fingerprint <span class="ev-hash">' + escapeHtml(String(v.last_hash || '').slice(0, 16)) + '…</span></div>')
        : v && v.error ? '<div class="msg msg-error">Could not check the chain: ' + escapeHtml(v.error) + '</div>' : '') +
      '<div class="chal-toolbar"><input type="search" id="aud-search" placeholder="Search who, what, file or link" value="' + escapeHtml(a.q || '') + '"></div>';
    if (a.error) head += '<div class="msg msg-error">' + escapeHtml(a.error) + '</div>';
    var rows = a.rows.filter(function (r) { return !q || [r.actor, r.action, AUDIT_LABELS[r.action], r.target, JSON.stringify(r.detail || '')].join(' ').toLowerCase().indexOf(q) !== -1; });
    if (!rows.length) return head + '<div class="field-hint">' + (a.rows.length ? 'Nothing matches.' : 'Nothing recorded yet.') + '</div>';
    var fmt = function (iso) { return new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' }); };
    return head + '<div class="students-table-wrap"><table class="students-table pir-table aud-table"><thead><tr><th>#</th><th>When (IST)</th><th>Who</th><th>What</th><th>On</th><th>Details</th></tr></thead><tbody>' +
      rows.map(function (r) {
        return '<tr><td>' + escapeHtml(String(r.seq)) + '</td><td class="aud-when">' + escapeHtml(fmt(r.at)) + '</td><td>' + escapeHtml(r.actor || '') + '</td>' +
          '<td>' + escapeHtml(AUDIT_LABELS[r.action] || r.action) + '</td><td class="rec-wide">' + escapeHtml(r.target || '') + '</td>' +
          '<td class="rec-wide">' + escapeHtml(auditSummary(r)) + (r.detail ? '<details class="aud-raw"><summary>All details</summary><pre>' + escapeHtml(JSON.stringify(r.detail, null, 1)) + '</pre><div class="ev-hash">Entry fingerprint ' + escapeHtml(r.row_hash || '') + '</div></details>' : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>' +
      (a.more ? '<button type="button" class="btn" id="aud-more" style="margin-top:12px;"' + (a.loading ? ' disabled' : '') + '>Load older entries</button>' : '');
  }
  function bindPiracyActivity() {
    var a = state.piracy.audit;
    if (!a.loaded && !a.loading) loadPiracyAudit(false);
    var rl = document.getElementById('aud-reload'); if (rl) rl.addEventListener('click', function () { loadPiracyAudit(false); render(); });
    var mo = document.getElementById('aud-more'); if (mo) mo.addEventListener('click', function () { loadPiracyAudit(true); render(); });
    var se = document.getElementById('aud-search');
    if (se) {
      var apply = function () { var v = se.value.trim(); if (v === a.q) return; a.q = v; render(); };
      se.addEventListener('change', apply);
      se.addEventListener('keydown', function (e) { if (e.key === 'Enter') apply(); });
    }
  }

  // ── Evidence (2026-11-24) ───────────────────────────────────────────────
  // Screenshots kept for possible legal action, in the PRIVATE storage bucket
  // "piracy-evidence" (uploaded unchanged by scripts/upload-piracy-evidence.mjs
  // with a SHA-256 fingerprint per file). team-piracy-evidence.js gives signed
  // links that last an hour, so they're re-fetched after 50 minutes.
  function loadPiracyEvidence() {
    var ev = state.piracy.ev;
    ev.loading = true; ev.error = null;
    api('/team-piracy-evidence').then(function (data) {
      ev.files = data.files || []; ev.error = data.ready === false ? null : (data.error || null);
      ev.reports = data.reports || []; ev.reportsReady = !!data.reportsReady; ev.unfiled = data.unfiled || [];
      ev.checksByKey = {}; Object.keys(data.checks || {}).forEach(function (k) { ev.checksByKey[pirKey(k)] = data.checks[k]; });
      ev.checksReady = data.checksReady !== false; ev.queue = data.queue || []; ev.queueReady = data.queueReady !== false;
      ev.captures = data.captures || []; ev.capturesReady = !!data.capturesReady; ev.driveReady = !!data.driveReady;
      ev.loaded = true; ev.loading = false; ev.fetchedAt = Date.now();
      render();
    }).catch(function (err) { ev.loading = false; ev.loaded = true; ev.error = err.message; render(); });
  }
  // The index's "Link(s)" column in its own shorthand: "https://t.me/x/55,70",
  // "https://t.me/c/123/700-728", "https://t.me/c/123/2/4-17". Returns pirKey()s.
  function evKeys(links) {
    var out = [], prev = null;
    String(links || '').split(/\s+·\s+|,/).forEach(function (tok) {
      tok = tok.trim().replace(/^\//, '');
      if (!tok) return;
      var url;
      if (/^(https?:\/\/)?(t\.me|telegram\.me)\//i.test(tok)) url = pirNorm(tok);
      else if (/^\d+(-\d+)?$/.test(tok) && prev) url = prev.replace(/\/\d+(-\d+)?$/, '') + '/' + tok;
      else return;
      prev = url;
      var r = url.match(/^(.*\/)(\d+)-(\d+)$/);
      if (r) { for (var n = +r[2]; n <= +r[3] && n - +r[2] < 300; n++) out.push(pirKey(r[1] + n)); }
      else out.push(pirKey(url));
    });
    return out;
  }
  function evRoot(k) { var m = k.match(/^(https:\/\/t\.me\/c\/\d+|https:\/\/t\.me\/[^\/]+)/); return m ? m[1] : k; }
  // Screenshots that back up one logged link: the same link, or (for a whole
  // channel / account) anything from that channel.
  function evForLink(link) {
    var key = pirKey(link);
    if (!key) return [];
    var isRoot = evRoot(key) === key;
    return state.piracy.ev.files.filter(function (f) {
      if (!f._keys) f._keys = evKeys(f.links);
      return f._keys.some(function (k) { return k === key || (isRoot && evRoot(k) === key) || evRoot(key) === k; });
    });
  }
  function evName(path) { return path.split('/').pop(); }
  function evNetwork(f) { return f.path.indexOf('/') === -1 ? 'Combined files' : f.path.split('/')[0].replace(/^\d+_/, '').replace(/-/g, ' '); }
  // A person opening the file (not a thumbnail): the custody log records it (2026-12-12).
  function evOpenUrl(u) { return u + (u.indexOf('?') === -1 ? '?' : '&') + 'open=1'; }
  function evDownloadUrl(f) { return f.url + (f.url.indexOf('?') === -1 ? '?' : '&') + 'download=' + encodeURIComponent(evName(f.path)); }
  // Escapes text and turns every web link in it (http(s)://..., or a bare
  // t.me/... link) into a link that opens in a new tab.
  function pirLinkify(text) {
    var s = String(text || ''), out = '', last = 0, m;
    var re = /(?:https?:\/\/|\b(?:t\.me|telegram\.me)\/)[^\s,;<>"')\]]+/gi;
    while ((m = re.exec(s))) {
      var u = m[0].replace(/[.:!?]+$/, '');
      var href = /^https?:/i.test(u) ? u : 'https://' + u;
      out += escapeHtml(s.slice(last, m.index)) + '<a href="' + escapeHtml(href) + '" target="_blank" rel="noopener">' + escapeHtml(u) + '</a>';
      last = m.index + u.length;
    }
    return out + escapeHtml(s.slice(last));
  }
  function evCardHtml(f) {
    var isImg = /^image\//.test(f.type || '');
    var inDrive = f.stored === 'drive' && f.drive_link && !f.url;
    var driveBtn = f.stored === 'drive' && f.drive_link ? '<a class="btn btn-small" href="' + escapeHtml(f.drive_link) + '" target="_blank" rel="noopener">In Drive</a>' : '';
    return '<div class="ev-card">' +
      (inDrive
        ? '<a class="ev-thumb ev-doc ev-drive" href="' + escapeHtml(f.drive_link) + '" target="_blank" rel="noopener"><span class="ev-drive-play" aria-hidden="true">▶</span><span>' + (/^video\//.test(f.type || '') ? 'Video' : f.type === 'application/pdf' ? 'PDF' : 'File') + ' in Google Drive</span></a>'
        : f.url
        ? (isImg ? '<a class="ev-thumb" data-evlb="' + escapeHtml(f.path) + '" href="' + escapeHtml(evOpenUrl(f.url)) + '" target="_blank" rel="noopener"><img loading="lazy" src="' + escapeHtml(f.url) + '" alt="' + escapeHtml((f.target || evName(f.path)) + ', ' + (f.what || 'screenshot')) + '"></a>'
                 : /^video\//.test(f.type || '')
                   ? '<video class="ev-thumb ev-video" controls preload="metadata" playsinline src="' + escapeHtml(f.url) + '"></video>'
                   : '<a class="ev-thumb ev-doc" href="' + escapeHtml(evOpenUrl(f.url)) + '" target="_blank" rel="noopener">' + (f.type === 'application/pdf' ? 'PDF' : 'FILE') + '</a>')
        : '<div class="ev-thumb ev-doc">?</div>') +
      '<div class="ev-meta">' +
        '<div class="ev-title">' + escapeHtml(f.target ? f.target.replace(/_/g, ' ') : evName(f.path)) + '</div>' +
        '<div class="field-hint">Captured ' + escapeHtml(f.captured_on ? pirFmtDate(f.captured_on) : 'date unknown') + (f.bytes ? ' · ' + Math.round(f.bytes / 1024).toLocaleString('en-IN') + ' KB' : '') + '</div>' +
        (f.what ? '<div class="ev-what">' + pirLinkify(f.what) + '</div>' : '') +
        (f.links ? '<div class="ev-links">' + pirLinkify(f.links) + '</div>' : '') +
        '<div class="ev-hash" title="SHA-256 fingerprint of the original file">SHA-256 ' + escapeHtml(f.sha256 || '') + '</div>' +
        (f.uploaded_by ? '<div class="field-hint">Added from /team by ' + escapeHtml(f.uploaded_by) + (f.report ? ' for report #' + f.report.n : '') + '</div>' : '') +
        (function () { var v = state.piracy.ev.verify, r = v && v.results[f.path]; return r ? '<div class="' + (r === 'ok' ? 'ev-ok' : 'ev-bad') + '">' + (r === 'ok' ? '✓ ' : '⚠ ') + escapeHtml(EV_VERIFY[r] || r) + (r === 'ok' && v.at ? ' in Drive, checked ' + escapeHtml(fmtIstDateTime(v.at)) : '') + '</div>' : ''; })() +
        (inDrive ? '<div class="field-hint">Stored in Google Drive' + (f.drive_locked ? ', marked read-only' : '') + '. Checked against this fingerprint when uploaded.</div><div class="ev-actions"><a class="btn btn-small" href="' + escapeHtml(f.drive_link) + '" target="_blank" rel="noopener">Open in Google Drive</a></div>'
          : f.url ? '<div class="ev-actions"><a class="btn btn-small" href="' + escapeHtml(evOpenUrl(f.url)) + '" target="_blank" rel="noopener">Open</a><a class="btn btn-small" href="' + escapeHtml(f.download || evDownloadUrl(f)) + '">Download</a>' + driveBtn + '</div>' : '') +
      '</div>' +
    '</div>';
  }
  function evFiltered() {
    var ev = state.piracy.ev, q = (ev.q || '').trim();
    if (!q) return ev.files;
    if (/t\.me\//i.test(q)) {
      var hits = evForLink(q);
      if (hits.length) return hits;
    }
    var ql = q.toLowerCase();
    return ev.files.filter(function (f) { return [f.path, f.network, f.target, f.links, f.what, f.captured_on, f.sha256].join(' ').toLowerCase().indexOf(ql) !== -1; });
  }
  // ── Evidence tools (2026-12-13): "Still up?" checks, the capture queue,
  // uploads from the browser, fingerprint checks against Drive, the scanner's
  // saved posts, filters and a full-size viewer.
  var EV_LIVE = {
    up: ['Still up', '#dc2626'], moved: ['Still up, renamed', '#dc2626'], removed: ['Removed', '#16a34a'],
    unchecked: ['Private, can\'t check', '#78716c'], error: ['Check failed', '#d97706'], none: ['Not checked yet', '#a1a1aa']
  };
  var EV_KINDS = { whole: [/whole|channel|group/i, 'Whole channel or group'], messages: [/message/i, 'Messages'], account: [/suspend|account/i, 'Accounts'], review: [/review/i, 'Review'] };
  var EV_VERIFY = { ok: 'Matches its fingerprint', changed: 'DOES NOT MATCH its fingerprint', trashed: 'In the Drive bin', missing: 'Missing from Drive', no_checksum: 'Drive gave no fingerprint', not_in_drive: 'Not in Drive, not checked', unknown: 'Not in the list', error: 'Could not check' };
  function evLogIndex() {
    var p = state.piracy, ev = p.ev;
    if (ev._logFor !== p.rows) { ev._log = {}; (p.rows || []).forEach(function (r) { if (r.checked_at && r.status !== 'reported') ev._log[pirKey(r.link)] = r; }); ev._logFor = p.rows; }
    return ev._log;
  }
  // Latest known state of one link: from Evidence checks, or the Log's daily check.
  function evLinkState(link) {
    var ev = state.piracy.ev, k = pirKey(link);
    var c = ev.checksByKey[k], row = evLogIndex()[k], best = null;
    if (c) best = { status: c.status, note: c.note, at: c.at, history: c.history || [] };
    if (row && (!best || row.checked_at > best.at)) best = { status: row.status, note: row.check_note, at: row.checked_at, history: best ? best.history : [], fromLog: true };
    if (!best && pirType(k) === 'private') best = { status: 'unchecked', note: 'Private channel, can\'t be checked from outside', history: [] };
    return best;
  }
  function evReportLive(r) {
    var o = { up: 0, removed: 0, priv: 0, none: 0, total: (r.all || []).length };
    (r.all || []).forEach(function (l) {
      var st = evLinkState(l), s = st ? st.status : 'none';
      if (s === 'up' || s === 'moved') o.up++; else if (s === 'removed') o.removed++; else if (s === 'unchecked') o.priv++; else o.none++;
    });
    o.state = o.up ? 'up' : o.none ? 'none' : o.removed ? 'removed' : 'private';
    return o;
  }
  function evLiveChip(s) { var x = EV_LIVE[s] || EV_LIVE.none; return '<span class="ev-live" style="--c:' + x[1] + '">' + escapeHtml(x[0]) + '</span>'; }
  function evIstDay(iso) { return iso ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(iso)) : ''; }
  function evInRange(day) {
    var f = state.piracy.ev.f;
    if (!f.from && !f.to) return true;
    if (!day) return false;
    return (!f.from || day >= f.from) && (!f.to || day <= f.to);
  }
  function evOpenQueue() { return state.piracy.ev.queue.filter(function (q) { return !q.done_at; }); }
  function evQueueFor(link) { var k = pirKey(link); return state.piracy.ev.queue.filter(function (q) { return pirKey(q.link) === k; }); }
  function evPublicLinks(r) { return (r.all || []).filter(function (l) { return pirType(l) !== 'private'; }); }
  // Links the capture script can screenshot: public ones, and private posts through Telegram Web.
  function evCapLinks(r) { return (r.all || []).filter(function (l) { return pirType(l) !== 'private' || /^https:\/\/t\.me\/c\/\d+\/\d+/.test(l); }); }
  function evHistoryText(st) {
    var h = (st && st.history) || [];
    if (h.length < 2) return '';
    var ups = h.filter(function (x) { return x.status === 'up' || x.status === 'moved'; });
    if (ups.length === h.length) return 'still up on all ' + h.length + ' checks since ' + pirFmtDate(evIstDay(h[h.length - 1].at));
    return ups.length + ' of the last ' + h.length + ' checks found it up';
  }
  function evNetKey(link) {
    var k = pirKey(link), m;
    if ((m = k.match(/^https:\/\/t\.me\/c\/(\d+)/))) return 'tg:' + m[1];
    if ((m = k.match(/^https:\/\/t\.me\/\+([\w-]+)/))) return 'invite:' + m[1];
    if ((m = k.match(/^https:\/\/t\.me\/([A-Za-z0-9_]+)/))) return 'u:' + m[1].toLowerCase();
    return null;
  }

  function renderPiracyEvidence() {
    var ev = state.piracy.ev, f = ev.f;
    if (!ev.loaded) return '<div class="field-hint">Loading evidence…</div>';
    if (ev.error) return '<div class="msg msg-error">' + escapeHtml(ev.error) + '</div>';
    if (!ev.files.length && !ev.reports.length) return '<div class="field-hint">No evidence stored yet.</div>';
    var nets = {}; ev.files.forEach(function (x) { if (x.path.indexOf('/') !== -1) nets[evNetwork(x)] = 1; });
    var dates = ev.files.map(function (x) { return x.captured_on; }).filter(Boolean).sort();
    var live = ev.reports.map(evReportLive);
    var stillUp = live.filter(function (o) { return o.up; }).length;
    var missing = ev.reports.filter(function (r) { return !r.files.length; }).length;
    var waiting = evOpenQueue().length;
    var v = ev.verify;
    var busy = !!ev.busy;
    var view = ev.view === 'scanner' && !ev.capturesReady ? 'report' : ev.view;
    var html =
      pirHead('Proof (evidence)', '<b>' + ev.files.length + '</b> screenshots and files from <b>' + Object.keys(nets).length + '</b> pirate groups' +
          (dates.length ? ', captured ' + escapeHtml(pirFmtDate(dates[0])) + ' to ' + escapeHtml(pirFmtDate(dates[dates.length - 1])) : '') + '.' +
          (ev.reportsReady && view !== 'report' ? ' ' + stillUp + ' report' + (stillUp === 1 ? ' has' : 's have') + ' a link still up, ' + missing + ' ha' + (missing === 1 ? 's' : 've') + ' no proof yet.' : '') +
          (ev.queueReady && waiting ? ' ' + waiting + ' waiting for a screenshot.' : ''),
        ev.checksReady && ev.queueReady ? '<button type="button" class="btn btn-primary" id="ev-add"' + (busy || !ev.driveReady ? ' disabled' : '') + '>+ Add evidence</button>' : '',
        (ev.checksReady && ev.queueReady ?
          (ev.reportsReady ? '<button type="button" class="btn" id="ev-check-all"' + (busy || !ev.checksReady ? ' disabled' : '') + '>' + (ev.busy === 'check' ? 'Checking…' : 'Still up? Check all links') + '</button>' : '') +
          '<button type="button" class="btn" id="ev-verify-all"' + (busy || !ev.driveReady ? ' disabled' : '') + '>' + (ev.busy === 'verify' ? 'Checking fingerprints…' : 'Check no file was changed') + '</button>' : '') +
        '<button type="button" class="btn" id="ev-csv">Download the file list (CSV)</button>' +
        '<div class="field-hint">Kept for legal action. The original files are stored unchanged in private storage, never on the public site. Links here stop working after an hour. Each file\'s SHA-256 fingerprint was recorded when it was stored, so anyone can check later that it hasn\'t been edited.</div>') +
      (ev.msg ? '<div class="msg msg-ok">' + escapeHtml(ev.msg) + '</div>' : '') +
      (ev.err ? '<div class="msg msg-error">' + escapeHtml(ev.err) + '</div>' : '') +
      (!ev.checksReady || !ev.queueReady ? '<div class="msg msg-error">"Still up?" checks and "Capture now" need two new tables: run the piracy_link_checks and piracy_capture_queue SQL at the end of supabase/schema.sql in the Supabase SQL editor.</div>' : '') +
      '<div class="field-hint" id="ev-progress">' + escapeHtml(ev.progress || '') + '</div>' +
      (v && !v.running && v.total ? evVerifySummary() : '') +
      (ev.upload.open ? renderEvUpload() : '') +
      (waiting ? renderEvQueue() : '') +
      '<div class="tabs ev-view-tabs">' +
        (ev.reportsReady ? '<button type="button" class="tab-btn' + (view === 'report' ? ' active' : '') + '" data-evview="report">By report</button>' : '') +
        '<button type="button" class="tab-btn' + (view === 'network' || !ev.reportsReady && view === 'report' ? ' active' : '') + '" data-evview="network">By network</button>' +
        (ev.capturesReady ? '<button type="button" class="tab-btn' + (view === 'scanner' ? ' active' : '') + '" data-evview="scanner">Scanner posts (' + ev.captures.length + ')</button>' : '') +
      '</div>' +
      '<div class="chal-toolbar">' +
        '<input type="search" id="ev-search" placeholder="Search channel, account, link, date or description" value="' + escapeHtml(ev.q || '') + '">' +
        (ev.q ? '<button type="button" class="btn" id="ev-clear">Show all</button>' : '') +
      '</div>' +
      '<details class="pir-more"' + ((f.from || f.to || f.live !== 'all' || f.kind !== 'all' || f.missing) ? ' open' : '') + '><summary>Filters' + ((f.from || f.to || f.live !== 'all' || f.kind !== 'all' || f.missing) ? ' (on)' : '') + '</summary>' +
      '<div class="ev-filters">' +
        '<label>From <input type="date" id="ev-from" value="' + escapeHtml(f.from) + '"></label>' +
        '<label>To <input type="date" id="ev-to" value="' + escapeHtml(f.to) + '"></label>' +
        (view === 'report' && ev.reportsReady ?
          '<label>Live status <select id="ev-live">' + [['all', 'All'], ['up', 'A link still up'], ['removed', 'All checked links removed'], ['none', 'Not checked yet']].map(function (o) { return '<option value="' + o[0] + '"' + (f.live === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>' +
          '<label>Request <select id="ev-kind"><option value="all">All</option>' + Object.keys(EV_KINDS).map(function (k) { return '<option value="' + k + '"' + (f.kind === k ? ' selected' : '') + '>' + EV_KINDS[k][1] + '</option>'; }).join('') + '</select></label>' +
          '<label class="ev-check"><input type="checkbox" id="ev-missing"' + (f.missing ? ' checked' : '') + '> Only reports without evidence</label>' : '') +
        (f.from || f.to || f.live !== 'all' || f.kind !== 'all' || f.missing ? '<button type="button" class="btn btn-small" id="ev-f-clear">Clear filters</button>' : '') +
      '</div>' +
      '</details>';
    if (view === 'scanner') return html + renderEvScanner();
    if (view === 'report' && ev.reportsReady) return html + renderEvReports();
    var files = evFiltered().filter(function (x) { return evInRange(x.captured_on); });
    var groups = {}, order = [];
    files.forEach(function (x) { var g = evNetwork(x); if (!groups[g]) { groups[g] = []; order.push(g); } groups[g].push(x); });
    order.sort(function (a, b) { return (a === 'Combined files') - (b === 'Combined files') || groups[b].length - groups[a].length; });
    var openAll = !!(ev.q || '').trim() || !!(f.from || f.to);
    return html + (files.length ? order.map(function (g) {
      var open = openAll || ev.open[g];
      return '<details class="ev-group" data-evgroup="' + escapeHtml(g) + '"' + (open ? ' open' : '') + '>' +
        '<summary><span>' + escapeHtml(g) + '</span><span class="field-hint">' + groups[g].length + ' file' + (groups[g].length === 1 ? '' : 's') + '</span></summary>' +
        '<div class="ev-grid">' + groups[g].sort(function (a, b) { return String(a.captured_on).localeCompare(String(b.captured_on)) || a.path.localeCompare(b.path); }).map(evCardHtml).join('') + '</div>' +
      '</details>';
    }).join('') : '<div class="field-hint" style="margin-top:12px;">Nothing matches.</div>');
  }
  function evVerifySummary() {
    var v = state.piracy.ev.verify, bad = Object.keys(v.results).filter(function (p) { return v.results[p] !== 'ok'; });
    var when = v.at ? ' (checked ' + fmtIstDateTime(v.at) + ')' : '';
    if (!bad.length) return '<div class="msg msg-ok">All ' + v.total + ' files in Google Drive match the fingerprints recorded when they were stored' + escapeHtml(when) + '. Drive works out each fingerprint itself from the bytes it holds.</div>';
    return '<div class="msg msg-error"><b>' + bad.length + ' of ' + v.total + ' files need a look' + escapeHtml(when) + ':</b><ul class="ev-badlist">' +
      bad.map(function (p) { return '<li>' + escapeHtml(p) + ': ' + escapeHtml(EV_VERIFY[v.results[p]] || v.results[p]) + '</li>'; }).join('') + '</ul></div>';
  }
  function renderEvQueue() {
    var open = evOpenQueue();
    var why = { manual: 'asked for', missing: 'report had no evidence', still_up: 'still up after the notice' };
    return '<details class="ev-group ev-queue"' + (state.piracy.ev.open.queue ? ' open' : '') + ' data-evgroup="queue"><summary><span>Waiting for a screenshot</span><span class="field-hint">' + open.length + ' link' + (open.length === 1 ? '' : 's') + '</span></summary>' +
      '<div class="ev-rep-body"><div class="field-hint" style="margin-bottom:8px;">Taken the next time the capture script runs on the laptop: <code>node --env-file=.env scripts/capture-piracy-evidence.mjs</code>. Each screenshot carries the link and the time, and goes under its report.</div><ul class="ev-livelist">' +
      open.map(function (q) {
        return '<li><a href="' + escapeHtml(q.link) + '" target="_blank" rel="noopener">' + escapeHtml(q.link.replace('https://', '')) + '</a>' +
          '<span class="field-hint"> · ' + escapeHtml(why[q.reason] || q.reason) + (q.report_n ? ' · report #' + q.report_n : '') + ' · ' + escapeHtml(fmtIstDateTime(q.requested_at)) + '</span>' +
          (q.id ? ' <button type="button" class="linklike js-ev-unqueue" data-id="' + q.id + '">Cancel</button>' : '') + '</li>';
      }).join('') + '</ul></div></details>';
  }
  function renderEvUpload() {
    var u = state.piracy.ev.upload, reps = state.piracy.ev.reports;
    return '<div class="ev-upload">' +
      '<div class="pir-name">Add evidence</div>' +
      '<div class="field-hint">Screenshots, screen recordings or PDFs, up to 500 MB each. This computer works out each file\'s SHA-256 fingerprint before sending; Google Drive works out its own from what arrives, and if they differ nothing is kept. Files go into "TAAI Piracy Evidence/Uploaded" in Drive, marked read-only, and the upload goes in the Activity log.</div>' +
      '<label>Files<input type="file" id="ev-up-file" multiple accept="image/*,video/*,application/pdf,.txt,.json,.mkv,.mov"></label>' +
      '<label>What it shows (required)<textarea id="ev-up-what" rows="2" placeholder="e.g. ' + escapeHtml(pirB().name) + ' lecture 7 posted in the channel, with the sale message">' + escapeHtml(u.what || '') + '</textarea></label>' +
      '<label>Telegram link(s)<input id="ev-up-links" value="' + escapeHtml(u.links || '') + '" placeholder="https://t.me/channel/123"></label>' +
      '<label>Channel or account name<input id="ev-up-target" value="' + escapeHtml(u.target || '') + '"></label>' +
      '<div class="ev-up-row"><label>Captured on<input type="date" id="ev-up-date" value="' + escapeHtml(u.date || pirToday()) + '"></label>' +
      '<label>For report<select id="ev-up-report"><option value="">Not for one report</option>' + reps.map(function (r) { return '<option value="' + r.n + '"' + (String(u.report || '') === String(r.n) ? ' selected' : '') + '>#' + r.n + ' · ' + escapeHtml((r.date || '') + ' · ' + (r.channel || '').slice(0, 40)) + '</option>'; }).join('') + '</select></label></div>' +
      '<div class="ev-actions"><button type="button" class="btn btn-primary" id="ev-up-go">Upload</button><button type="button" class="btn" id="ev-up-cancel">Cancel</button></div>' +
      '<div class="field-hint" id="ev-up-progress"></div>' +
    '</div>';
  }
  function renderEvScanner() {
    var ev = state.piracy.ev, q = (ev.q || '').trim().toLowerCase(), byPath = evByPath();
    var list = ev.captures.filter(function (c) {
      if (!evInRange(evIstDay(c.captured_at))) return false;
      return !q || [c.post_link, c.channel_link, c.channel_title, c.text, c.file_name, c.sender_username, c.sender_id, c.fwd_from, c.record_sha256].join(' ').toLowerCase().indexOf(q) !== -1;
    });
    var intro = '<div class="field-hint" style="margin:12px 0 0;">Posts with ' + escapeHtml(pirB().name) + ' content the scanner read through a Telegram account, saved the first time it saw them and never overwritten: text, file name and exact size, views, who posted, where it was forwarded from, and a SHA-256 of the record. Public ones are screenshotted by the capture script.</div>';
    if (!list.length) return intro + '<div class="field-hint" style="margin-top:12px;">' + (ev.captures.length ? 'Nothing matches.' : 'No posts saved yet. They come with the next scanner run.') + '</div>';
    var groups = {}, order = [];
    list.forEach(function (c) { var k = pirKey(c.channel_link || c.post_link); if (!groups[k]) { groups[k] = []; order.push(k); } groups[k].push(c); });
    order.sort(function (a, b) { return groups[b].length - groups[a].length; });
    return intro + order.map(function (k) {
      var g = groups[k], first = g[0], key = 'sc:' + k;
      var shots = g.filter(function (c) { return byPath[c.screenshot_path]; }).length;
      return '<details class="ev-group ev-report" data-evgroup="' + escapeHtml(key) + '"' + (q || ev.open[key] ? ' open' : '') + '>' +
        '<summary><span>' + escapeHtml(first.channel_title || k.replace('https://', '')) + '<span class="ev-rep-req">' + escapeHtml(k.replace('https://', '')) + '</span></span><span class="field-hint">' + g.length + ' post' + (g.length === 1 ? '' : 's') + (shots ? ', ' + shots + ' screenshotted' : '') + '</span></summary>' +
        '<div class="ev-rep-body"><ul class="ev-scan">' + g.map(function (c) {
          var shot = byPath[c.screenshot_path];
          return '<li>' +
            (shot && shot.url ? '<button type="button" class="ev-scan-thumb" data-evlb="' + escapeHtml(shot.path) + '" title="View the screenshot"><img loading="lazy" src="' + escapeHtml(shot.url) + '" alt="Screenshot of ' + escapeHtml(c.post_link) + '"></button>' : '') +
            '<div class="ev-scan-body"><a href="' + escapeHtml(c.post_link) + '" target="_blank" rel="noopener">' + escapeHtml(c.post_link.replace('https://', '')) + '</a>' +
            (c.posted_at ? '<span class="field-hint"> · posted ' + escapeHtml(fmtIstDateTime(c.posted_at)) + '</span>' : '') +
            (c.file_name ? '<div>' + escapeHtml(c.file_name) + (c.file_size ? ' <span class="field-hint">(' + Number(c.file_size).toLocaleString('en-IN') + ' bytes' + (c.duration_s ? ', ' + Math.round(c.duration_s / 60) + ' min' : '') + ')</span>' : '') + '</div>' : '') +
            '<div class="field-hint">' + [c.views != null ? Number(c.views).toLocaleString('en-IN') + ' views' : '', c.sender_username || c.sender_id ? 'posted by ' + (c.sender_username ? '@' + c.sender_username : 'Telegram ID ' + c.sender_id) : '', c.fwd_from ? 'forwarded from ' + c.fwd_from : ''].filter(Boolean).map(escapeHtml).join(' · ') + '</div>' +
            (c.text ? '<div class="ev-scan-text">' + pirLinkify(c.text) + '</div>' : '') +
            '<div class="ev-hash">Saved ' + escapeHtml(fmtIstDateTime(c.captured_at)) + ' · record SHA-256 ' + escapeHtml(c.record_sha256 || '-') + '</div>' +
            '<div class="field-hint">' + (shot ? 'Screenshot in Evidence: ' + escapeHtml(shot.path) : c.screenshot_path === 'gone' ? 'Deleted before the screenshot; the saved record is kept' : c.screenshot_path === 'private' ? 'Private post: record only (Telegram\'s public page can\'t show it)' : 'Not screenshotted yet: run the capture script') + '</div>' +
            '</div></li>';
        }).join('') + '</ul></div></details>';
    }).join('');
  }
  // ── By report: one group per row of the takedown log (reports.csv), with
  // the screenshots the server matched to it (team-piracy-evidence.js).
  function evReportMatches(r, q) {
    if (!q) return true;
    var byPath = evByPath();
    if (/t\.me\//i.test(q)) {
      var hits = evForLink(q).map(function (f) { return f.path; });
      if (r.files.some(function (pth) { return hits.indexOf(pth) !== -1; })) return true;
    }
    var ql = q.toLowerCase();
    var text = [r.date, r.channel, r.status, r.request, r.channel_link, r.links, r.accounts, r.notes, r.network, r.evidence].join(' ');
    r.files.forEach(function (pth) { var f = byPath[pth]; if (f) text += ' ' + [f.path, f.target, f.what, f.links, f.sha256].join(' '); });
    return text.toLowerCase().indexOf(ql) !== -1;
  }
  function evByPath() {
    var ev = state.piracy.ev;
    if (!ev._byPath || ev._byPathFor !== ev.files) { ev._byPath = {}; ev.files.forEach(function (f) { ev._byPath[f.path] = f; }); ev._byPathFor = ev.files; }
    return ev._byPath;
  }
  function evIso(r) { return r.iso || ''; }
  function evReportText(r) {
    var byPath = evByPath();
    var lines = [
      pirB().name + ' takedown report #' + r.n,
      'Date drafted: ' + (r.date || '-'),
      'Channel / group: ' + (r.channel || '-'),
      'Status: ' + (r.status || '-'),
      'Request: ' + (r.request || '-'),
      'Channel link / ID: ' + (r.channel_link || '-'),
      'Infringing links: ' + (r.links || '-'),
      'Associated accounts: ' + (r.accounts || '-'),
      'Network / operator: ' + (r.network || '-'),
      'Notes: ' + (r.notes || '-'),
      'Evidence remarks: ' + (r.evidence || '-'),
      '',
      'Screenshots (' + r.files.length + '), stored unchanged in ' + pirB().name + '\'s private evidence storage:'
    ];
    r.files.forEach(function (pth, i) {
      var f = byPath[pth] || { path: pth };
      lines.push('', (i + 1) + '. ' + evName(pth), '   Captured: ' + (f.captured_on || '-'), '   Shows: ' + (f.what || '-'), '   Links: ' + (f.links || '-'), '   SHA-256: ' + (f.sha256 || '-'));
    });
    return lines.join('\n') + '\n';
  }
  function renderEvReports() {
    var ev = state.piracy.ev, f = ev.f, q = (ev.q || '').trim(), byPath = evByPath();
    var list = ev.reports.filter(function (r) {
      if (!evReportMatches(r, q)) return false;
      if ((f.from || f.to) && !evInRange(evIso(r))) return false;
      if (f.missing && r.files.length) return false;
      if (f.kind !== 'all' && !EV_KINDS[f.kind][0].test(r.request || '')) return false;
      if (f.live !== 'all') { var lv = evReportLive(r); if (f.live === 'up' ? !lv.up : f.live === 'none' ? !lv.none : lv.state !== 'removed') return false; }
      return true;
    });
    var withFiles = ev.reports.filter(function (r) { return r.files.length; }).length;
    var filtered = list.length !== ev.reports.length;
    // Newest first, with one-tap filters for what needs doing (2026-12-16).
    list = list.slice().reverse();
    var nUp = ev.reports.filter(function (r) { return evReportLive(r).up; }).length;
    var nNo = ev.reports.length - withFiles;
    var qf = f.missing ? 'missing' : f.live === 'up' && !f.missing ? 'up' : f.live === 'all' && !f.missing ? 'all' : '';
    var chip = function (k, label, n, warn) { return '<button type="button" class="ev-q' + (qf === k ? ' on' : '') + (warn && n ? ' warn' : '') + '" data-evq="' + k + '" aria-pressed="' + (qf === k) + '">' + label + ' <b>' + n + '</b></button>'; };
    var html = '<div class="ev-qrow">' + chip('all', 'All reports', ev.reports.length) + chip('up', 'A link still up', nUp, true) + chip('missing', 'No proof yet', nNo, true) + '</div>' +
      '<div class="field-hint ev-qhint">Newest first' + (filtered ? ' · ' + list.length + ' shown' : '') + '. Open a report to see its links and screenshots, check if it is still up, or add proof. ' +
        '<span class="ev-how" title="A screenshot is filed under a report when it shows one of the report\'s message links, when it was added or captured for that report here, or (for a channel, invite or account page) when it was captured the same day.">How screenshots are matched</span></div>';
    if (!list.length) return html + '<div class="field-hint" style="margin-top:12px;">Nothing matches.</div>';
    var openAll = !!q;
    var evTotal = list.length, evLimit = ev.repLimit || 25;
    if (!q) list = list.slice(0, evLimit);
    html += '<div class="ev-replist">' + list.map(function (r) {
      var key = 'r' + r.n;
      var open = openAll || ev.open[key];
      var lv = evReportLive(r);
      var meta = [['Request', r.request], ['Status', r.status], ['Channel link / ID', r.channel_link], ['Infringing links', r.links], ['Associated accounts', r.accounts], ['Network / operator', r.network], ['Notes', r.notes], ['Evidence remarks', r.evidence]]
        .filter(function (m) { return m[1]; })
        .map(function (m) { return '<dt>' + escapeHtml(m[0]) + '</dt><dd>' + pirLinkify(m[1]) + '</dd>'; }).join('');
      var cards = r.files.map(function (pth) {
        var x = byPath[pth]; if (!x) return '';
        var later = evIso(r) && x.captured_on && x.captured_on > evIso(r);
        var earlier = evIso(r) && x.captured_on && x.captured_on < evIso(r);
        return '<div class="ev-card-wrap">' + (later ? '<div class="ev-when">Captured later, ' + escapeHtml(pirFmtDate(x.captured_on)) + '</div>' : earlier ? '<div class="ev-when">From an earlier report, ' + escapeHtml(pirFmtDate(x.captured_on)) + '</div>' : '') + evCardHtml(x) + '</div>';
      }).join('');
      var liveTxt = [lv.up ? lv.up + ' still up' : '', lv.removed ? lv.removed + ' removed' : '', lv.none ? lv.none + ' not checked' : '', lv.priv ? lv.priv + ' private' : ''].filter(Boolean).join(' · ');
      var pub = evPublicLinks(r);
      return '<details class="ev-group ev-report" data-evgroup="' + key + '"' + (open ? ' open' : '') + '>' +
        '<summary><span><span class="ev-rep-n">#' + r.n + '</span> ' + escapeHtml(r.date || 'Undated') + ' · ' + escapeHtml(r.channel || '(no name)') +
          '<span class="ev-rep-req">' + escapeHtml(r.request || '') + (liveTxt ? ' · <span class="ev-rep-live ev-rep-' + lv.state + '">' + escapeHtml(liveTxt) + '</span>' : '') + '</span></span>' +
          '<span class="field-hint">' + (r.files.length ? r.files.length + ' screenshot' + (r.files.length === 1 ? '' : 's') : '<span class="ev-none">No proof yet</span>') + '</span></summary>' +
        '<div class="ev-rep-body">' +
          '<dl class="ev-rep-meta">' + meta + '</dl>' +
          (r.all && r.all.length ? '<div class="ev-sub">Links now</div><ul class="ev-livelist">' + r.all.map(function (l) {
            var st = evLinkState(l), qs = evQueueFor(l), qOpen = qs.filter(function (x) { return !x.done_at; })[0], qDone = qs.filter(function (x) { return x.done_at; })[0];
            var hist = st && !st.fromLog ? evHistoryText(st) : '';
            return '<li>' + evLiveChip(st ? st.status : 'none') + ' <a href="' + escapeHtml(l) + '" target="_blank" rel="noopener">' + escapeHtml(l.replace('https://', '')) + '</a>' +
              (st && st.at ? '<span class="field-hint"> · ' + escapeHtml(st.note || '') + ', checked ' + escapeHtml(fmtIstDateTime(st.at)) + (st.fromLog ? ' (link check)' : '') + (hist ? ' · ' + escapeHtml(hist) : '') + '</span>' : '') +
              (qOpen ? '<span class="ev-waiting"> · waiting for a screenshot</span>' : qDone ? '<span class="field-hint"> · ' + (qDone.result === 'captured' ? 'screenshot taken ' : qDone.result === 'gone' ? 'gone when the screenshot was tried ' : qDone.result + ' ') + escapeHtml(fmtIstDateTime(qDone.done_at)) + '</span>' : '') +
              '</li>';
          }).join('') + '</ul>' : '') +
          '<div class="ev-actions ev-rep-actions">' +
            (pub.length ? '<button type="button" class="btn btn-small js-ev-check" data-n="' + r.n + '"' + (ev.busy || !ev.checksReady ? ' disabled' : '') + '>Still up? Check now</button>' : '') +
            (evCapLinks(r).length ? '<button type="button" class="btn btn-small js-ev-capture" data-n="' + r.n + '"' + (ev.busy || !ev.queueReady ? ' disabled' : '') + '>📸 Capture now</button>' : '') +
            '<button type="button" class="btn btn-small js-ev-add" data-n="' + r.n + '"' + (ev.busy || !ev.driveReady ? ' disabled' : '') + '>+ Add evidence</button>' +
            '<button type="button" class="btn btn-small js-ev-rep-dl" data-n="' + r.n + '">⬇ Report summary (text)</button>' +
            (r.all && r.all.length ? '<button type="button" class="btn btn-small js-ev-to-log" data-n="' + r.n + '">Open in Log</button>' : '') +
            (r.all && r.all.some(evNetKey) ? '<button type="button" class="btn btn-small js-ev-to-net" data-n="' + r.n + '">Open in Network</button>' : '') +
          '</div>' +
          (cards ? '<div class="ev-grid ev-grid-flush">' + cards + '</div>' : '<div class="field-hint">No screenshot in storage matches this report.' + (evCapLinks(r).length ? ' "Capture now" queues its links for the capture script (private posts are taken in Telegram Web once it is logged in); invite links need a screenshot by hand ("Add evidence").' : '') + '</div>') +
        '</div>' +
      '</details>';
    }).join('') + '</div>';
    if (list.length < evTotal) html += '<div class="list-more"><button type="button" class="btn" id="ev-rep-more">Show 25 more</button><span class="field-hint">Showing ' + list.length + ' of ' + evTotal + '</span></div>';
    if (ev.unfiled.length && !q && !filtered) {
      html += '<details class="ev-group" data-evgroup="unfiled"' + (ev.open.unfiled ? ' open' : '') + '><summary><span>Not matched to any report</span><span class="field-hint">' + ev.unfiled.length + '</span></summary>' +
        '<div class="ev-grid">' + ev.unfiled.map(function (pth) { return byPath[pth] ? evCardHtml(byPath[pth]) : ''; }).join('') + '</div></details>';
    }
    return html;
  }
  function evProgress(t) { state.piracy.ev.progress = t; var el = document.getElementById('ev-progress'); if (el) el.textContent = t; }
  function evReport(n) { return state.piracy.ev.reports.filter(function (x) { return String(x.n) === String(n); })[0]; }
  function evMergeCheck(r, at) {
    var ev = state.piracy.ev, k = pirKey(r.link), old = ev.checksByKey[k];
    if (r.status === 'error' && /out of time/.test(r.note || '')) return;
    ev.checksByKey[k] = { status: r.status, note: r.note, at: at, history: [{ status: r.status, at: at }].concat(old ? old.history || [] : []).slice(0, 8) };
  }
  // jobs: [{ links, n, iso }], one per report. Links already checked in this run are skipped.
  function evRunChecks(jobs) {
    var ev = state.piracy.ev, seen = {}, batches = [];
    jobs.forEach(function (j) {
      var todo = j.links.filter(function (l) { var k = pirKey(l); if (seen[k]) return false; seen[k] = 1; return true; });
      for (var i = 0; i < todo.length; i += 16) batches.push({ links: todo.slice(i, i + 16), n: j.n, iso: j.iso });
    });
    var total = Object.keys(seen).length, done = 0, up = 0, removed = 0, queued = 0, failed = 0;
    if (!total) { ev.msg = 'No public links to check (private channels can\'t be checked from outside).'; render(); return Promise.resolve(); }
    ev.busy = 'check'; ev.msg = null; ev.err = null; render();
    evProgress('Checking ' + total + ' link' + (total === 1 ? '' : 's') + ' on Telegram…');
    var chain = Promise.resolve();
    batches.forEach(function (b) {
      chain = chain.then(function () {
        return api('/team-piracy-evidence', { method: 'POST', body: JSON.stringify({ action: 'check', links: b.links, report_n: b.n, report_date: b.iso }) }).then(function (res) {
          (res.results || []).forEach(function (r) {
            evMergeCheck(r, res.at);
            if (r.status === 'up' || r.status === 'moved') up++; else if (r.status === 'removed') removed++; else if (r.status === 'error') failed++;
          });
          (res.queued || []).forEach(function (q) { ev.queue.unshift(q); queued++; });
          done += b.links.length;
          evProgress('Checked ' + done + ' of ' + total + '…');
        });
      });
    });
    return chain.then(function () {
      ev.busy = null; evProgress('');
      ev.msg = 'Checked ' + total + ' link' + (total === 1 ? '' : 's') + ': ' + up + ' still up, ' + removed + ' removed' + (failed ? ', ' + failed + ' could not be checked' : '') + '.' +
        (queued ? ' ' + queued + ' still-up link' + (queued === 1 ? ' was' : 's were') + ' queued for a dated screenshot (taken when the capture script runs).' : '');
      render();
    }).catch(function (err) { ev.busy = null; evProgress(''); ev.err = err.message; render(); });
  }
  function evQueueCapture(r) {
    var ev = state.piracy.ev, links = evCapLinks(r);
    ev.busy = 'queue'; ev.msg = null; ev.err = null; render();
    return api('/team-piracy-evidence', { method: 'POST', body: JSON.stringify({ action: 'queue', links: links, report_n: r.n, report_date: r.iso, reason: r.files.length ? 'manual' : 'missing' }) }).then(function (res) {
      (res.added || []).forEach(function (q) { ev.queue.unshift(q); });
      ev.busy = null;
      ev.msg = (res.added || []).length ? (res.added.length + ' link' + (res.added.length === 1 ? '' : 's') + ' of report #' + r.n + ' queued for a screenshot. They\'re taken the next time the capture script runs.') : 'Those links are already waiting for a screenshot.';
      render();
    }).catch(function (err) { ev.busy = null; ev.err = err.message; render(); });
  }
  function evVerifyAll() {
    var ev = state.piracy.ev, paths = ev.files.filter(function (x) { return x.drive_id; }).map(function (x) { return x.path; });
    ev.busy = 'verify'; ev.msg = null; ev.err = null;
    ev.verify = { running: true, total: paths.length, results: {}, at: null };
    render();
    var chain = Promise.resolve(), done = 0;
    for (var i = 0; i < paths.length; i += 40) (function (batch) {
      chain = chain.then(function () {
        return api('/team-piracy-evidence', { method: 'POST', body: JSON.stringify({ action: 'verify', paths: batch }) }).then(function (res) {
          if (res.error) throw new Error(res.error);
          (res.results || []).forEach(function (r) { ev.verify.results[r.path] = r.result; });
          ev.verify.at = res.at; done += batch.length;
          evProgress('Checked ' + done + ' of ' + paths.length + ' files against Google Drive…');
        });
      });
    })(paths.slice(i, i + 40));
    return chain.then(function () { ev.verify.running = false; ev.busy = null; evProgress(''); render(); })
      .catch(function (err) { ev.verify.running = false; ev.busy = null; evProgress(''); ev.err = err.message; render(); });
  }
  var EV_EXT_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic', mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', pdf: 'application/pdf', txt: 'text/plain', json: 'application/json' };
  function evB64(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function evUpload() {
    var ev = state.piracy.ev, u = ev.upload;
    var input = document.getElementById('ev-up-file'), prog = document.getElementById('ev-up-progress'), go = document.getElementById('ev-up-go');
    var say = function (t, bad) { if (prog) { prog.textContent = t; prog.style.color = bad ? '#dc2626' : ''; } };
    u.what = document.getElementById('ev-up-what').value.trim();
    u.links = document.getElementById('ev-up-links').value.trim();
    u.target = document.getElementById('ev-up-target').value.trim();
    u.date = document.getElementById('ev-up-date').value;
    u.report = document.getElementById('ev-up-report').value;
    var files = Array.prototype.slice.call(input.files || []);
    if (!files.length) return say('Pick at least one file.', true);
    if (!u.what) return say('Say what the file shows.', true);
    if (!(window.crypto && crypto.subtle)) return say('This browser can\'t work out fingerprints here. Use Chrome, Safari or Firefox on https.', true);
    var big = files.filter(function (x) { return x.size > 500 * 1024 * 1024; })[0];
    if (big) return say(big.name + ' is over 500 MB.', true);
    var rep = u.report ? evReport(u.report) : null;
    go.disabled = true; ev.busy = 'upload';
    var added = 0, i = 0;
    function one() {
      if (i >= files.length) return Promise.resolve();
      var file = files[i++], label = (files.length > 1 ? '(' + i + ' of ' + files.length + ') ' : '') + file.name;
      say(label + ': working out the fingerprint…');
      var type = file.type || EV_EXT_TYPES[(file.name.split('.').pop() || '').toLowerCase()] || '';
      return file.arrayBuffer().then(function (buf) {
        return crypto.subtle.digest('SHA-256', buf).then(function (h) {
          var sha = Array.prototype.map.call(new Uint8Array(h), function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
          return api('/team-piracy-evidence-upload', { method: 'POST', body: JSON.stringify({
            action: 'start', name: file.name, type: type, bytes: file.size, sha256: sha, what: u.what, links: u.links, target: u.target, captured_on: u.date,
            report: rep ? { n: rep.n, iso: rep.iso, network: rep.network } : null }) }).then(function (st) {
            var bytes = new Uint8Array(buf);
            function send(off) {
              var end = Math.min(off + st.chunk, bytes.length);
              say(label + ': sending ' + Math.round(off / bytes.length * 100) + '%…');
              return api('/team-piracy-evidence-upload', { method: 'POST', body: JSON.stringify({ action: 'chunk', token: st.token, offset: off, data: evB64(bytes.subarray(off, end)) }) }).then(function (res) {
                if (res.done) { added++; return res.entry; }
                return send(res.next > off ? res.next : end);
              });
            }
            return send(0);
          });
        });
      }).then(one);
    }
    one().then(function () {
      ev.busy = null;
      ev.upload = { open: false };
      ev.msg = added + ' file' + (added === 1 ? '' : 's') + ' added to the evidence. Google Drive\'s fingerprint matched the one worked out on this computer' + (added === 1 ? '' : ' for each') + '.';
      loadPiracyEvidence();
    }).catch(function (err) {
      ev.busy = null; go.disabled = false;
      say((added ? added + ' added, then: ' : '') + err.message, true);
    });
  }

  // Full-size viewer for screenshots: arrow keys, swipe, Esc. Shows the copy
  // the thumbnail already loaded; each image shown is still recorded in the
  // custody log as an open (ping=1), like "Open" does.
  function evLightbox(paths, start) {
    var byPath = evByPath();
    var list = paths.map(function (p) { return byPath[p]; }).filter(function (x) { return x && x.url && /^image\//.test(x.type || ''); });
    if (!list.length) return;
    var i = Math.max(0, list.indexOf(byPath[paths[start]])), logged = {};
    var box = document.createElement('div');
    box.className = 'ev-lb'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', 'Evidence viewer');
    document.body.appendChild(box);
    var prevOverflow = document.body.style.overflow; document.body.style.overflow = 'hidden';
    function close() { document.removeEventListener('keydown', key); box.remove(); document.body.style.overflow = prevOverflow; }
    function move(d) { i = (i + d + list.length) % list.length; show(); }
    function key(e) { if (e.key === 'Escape') close(); else if (e.key === 'ArrowRight') move(1); else if (e.key === 'ArrowLeft') move(-1); }
    function show() {
      var f = list[i];
      box.innerHTML = '<div class="ev-lb-bar"><span class="ev-lb-n">' + (i + 1) + ' / ' + list.length + '</span><span class="ev-lb-title">' + escapeHtml(f.target ? f.target.replace(/_/g, ' ') : evName(f.path)) + '</span>' +
        '<a class="btn btn-small" href="' + escapeHtml(evOpenUrl(f.url)) + '" target="_blank" rel="noopener">New tab</a><button type="button" class="btn btn-small ev-lb-x" aria-label="Close">✕</button></div>' +
        '<div class="ev-lb-stage">' + (list.length > 1 ? '<button type="button" class="ev-lb-nav ev-lb-prev" aria-label="Previous">‹</button>' : '') +
        '<img src="' + escapeHtml(f.url) + '" alt="' + escapeHtml(f.what || evName(f.path)) + '">' +
        (list.length > 1 ? '<button type="button" class="ev-lb-nav ev-lb-next" aria-label="Next">›</button>' : '') + '</div>' +
        '<div class="ev-lb-cap">' + (f.what ? pirLinkify(f.what) + '<br>' : '') + 'Captured ' + escapeHtml(f.captured_on ? pirFmtDate(f.captured_on) : 'date unknown') + ' · <span class="ev-hash">SHA-256 ' + escapeHtml(f.sha256 || '') + '</span></div>';
      if (!logged[f.path]) { logged[f.path] = 1; fetch(evOpenUrl(f.url) + '&ping=1', { cache: 'no-store' }).catch(function () {}); }
      box.querySelector('.ev-lb-x').addEventListener('click', close);
      var pv = box.querySelector('.ev-lb-prev'), nx = box.querySelector('.ev-lb-next');
      if (pv) pv.addEventListener('click', function () { move(-1); });
      if (nx) nx.addEventListener('click', function () { move(1); });
      box.querySelector('.ev-lb-x').focus();
    }
    var sx = null;
    box.addEventListener('pointerdown', function (e) { sx = e.clientX; });
    box.addEventListener('pointerup', function (e) { if (sx != null && Math.abs(e.clientX - sx) > 50 && list.length > 1) move(e.clientX < sx ? 1 : -1); sx = null; });
    box.addEventListener('click', function (e) { if (e.target === box || e.target.classList.contains('ev-lb-stage')) close(); });
    document.addEventListener('keydown', key);
    show();
  }

  function bindPiracyEvidence() {
    var evMore = document.getElementById('ev-rep-more');
    if (evMore) evMore.addEventListener('click', function () { state.piracy.ev.repLimit = (state.piracy.ev.repLimit || 25) + 25; render(); });
    var p = state.piracy, ev = p.ev;
    var search = document.getElementById('ev-search');
    if (search) {
      search.addEventListener('change', function () { ev.q = search.value.trim(); render(); });
      search.addEventListener('keydown', function (e) { if (e.key === 'Enter') { ev.q = search.value.trim(); render(); } });
    }
    document.querySelectorAll('[data-evview]').forEach(function (b) {
      b.addEventListener('click', function () { ev.view = b.getAttribute('data-evview'); render(); });
    });
    var bindVal = function (id, prop, ev2) { var el = document.getElementById(id); if (el) el.addEventListener(ev2 || 'change', function () { ev.f[prop] = el.type === 'checkbox' ? el.checked : el.value; render(); }); };
    document.querySelectorAll('[data-evq]').forEach(function (b) { b.addEventListener('click', function () {
      var k = b.getAttribute('data-evq'), ff = state.piracy.ev.f;
      ff.missing = k === 'missing'; ff.live = k === 'up' ? 'up' : 'all'; state.piracy.ev.repLimit = 25; render();
    }); });
    bindVal('ev-from', 'from'); bindVal('ev-to', 'to'); bindVal('ev-live', 'live'); bindVal('ev-kind', 'kind'); bindVal('ev-missing', 'missing');
    var fc = document.getElementById('ev-f-clear');
    if (fc) fc.addEventListener('click', function () { ev.f = { from: '', to: '', live: 'all', kind: 'all', missing: false }; render(); });
    var ca = document.getElementById('ev-check-all');
    if (ca) ca.addEventListener('click', function () {
      evRunChecks(ev.reports.map(function (r) { return { links: evPublicLinks(r), n: r.n, iso: r.iso }; }));
    });
    var va = document.getElementById('ev-verify-all');
    if (va) va.addEventListener('click', evVerifyAll);
    var add = document.getElementById('ev-add');
    if (add) add.addEventListener('click', function () { ev.upload = { open: true }; ev.msg = null; render(); });
    var upGo = document.getElementById('ev-up-go');
    if (upGo) upGo.addEventListener('click', evUpload);
    var upX = document.getElementById('ev-up-cancel');
    if (upX) upX.addEventListener('click', function () { ev.upload = { open: false }; render(); });
    document.querySelectorAll('.js-ev-check').forEach(function (b) {
      b.addEventListener('click', function () { var r = evReport(b.getAttribute('data-n')); if (r) evRunChecks([{ links: evPublicLinks(r), n: r.n, iso: r.iso }]); });
    });
    document.querySelectorAll('.js-ev-capture').forEach(function (b) {
      b.addEventListener('click', function () { var r = evReport(b.getAttribute('data-n')); if (r) evQueueCapture(r); });
    });
    document.querySelectorAll('.js-ev-add').forEach(function (b) {
      b.addEventListener('click', function () {
        var r = evReport(b.getAttribute('data-n')); if (!r) return;
        ev.upload = { open: true, report: r.n, links: [r.channel_link, r.links].filter(Boolean).join(', '), target: r.channel || '' };
        ev.msg = null; render(); window.scrollTo(0, 0);
      });
    });
    document.querySelectorAll('.js-ev-unqueue').forEach(function (b) {
      b.addEventListener('click', function () {
        var id = Number(b.getAttribute('data-id'));
        b.disabled = true;
        api('/team-piracy-evidence', { method: 'POST', body: JSON.stringify({ action: 'unqueue', id: id }) }).then(function () {
          ev.queue = ev.queue.filter(function (q) { return q.id !== id; }); render();
        }).catch(function (err) { ev.err = err.message; render(); });
      });
    });
    document.querySelectorAll('.js-ev-to-log').forEach(function (b) {
      b.addEventListener('click', function () {
        var r = evReport(b.getAttribute('data-n')); if (!r) return;
        p.sub = 'log'; p.filter = 'all'; p.q = evRoot(r.all[0]).replace('https://', ''); p.msg = null; render(); window.scrollTo(0, 0);
      });
    });
    document.querySelectorAll('.js-ev-to-net').forEach(function (b) {
      b.addEventListener('click', function () {
        var r = evReport(b.getAttribute('data-n')); if (!r) return;
        var keys = r.all.map(evNetKey).filter(Boolean), g = p.net.graph, key = keys[0];
        if (g) { var have = {}; g.nodes.forEach(function (x) { have[x.key] = 1; }); key = keys.filter(function (k) { return have[k]; })[0]; }
        if (g && !key) { ev.msg = 'None of report #' + r.n + '\'s channels are in the network graph yet (the scanner adds channels it reads).'; render(); return; }
        p.net.sel = key; p.net.show = 'all'; p.net.layout = null; p.sub = 'network'; render(); window.scrollTo(0, 0);
      });
    });
    document.querySelectorAll('.js-ev-rep-dl').forEach(function (b) {
      b.addEventListener('click', function () {
        var r = evReport(b.getAttribute('data-n'));
        if (!r) return;
        var a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([evReportText(r)], { type: 'text/plain' }));
        a.download = 'taai-takedown-report-' + r.n + (r.iso ? '-' + r.iso : '') + '.txt';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
      });
    });
    // Full-size viewer: a plain click on a screenshot (Ctrl/Cmd-click still opens a tab).
    document.querySelectorAll('[data-evlb]').forEach(function (el) {
      el.addEventListener('click', function (e) {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
        e.preventDefault();
        var all = Array.prototype.map.call(document.querySelectorAll('[data-evlb]'), function (x) { return x.getAttribute('data-evlb'); });
        var seen = {}, uniq = all.filter(function (x) { if (seen[x]) return false; seen[x] = 1; return true; });
        evLightbox(uniq, uniq.indexOf(el.getAttribute('data-evlb')));
      });
    });
    var clear = document.getElementById('ev-clear');
    if (clear) clear.addEventListener('click', function () { ev.q = ''; render(); });
    document.querySelectorAll('[data-evgroup]').forEach(function (d) {
      d.addEventListener('toggle', function () { if (!(ev.q || '').trim()) ev.open[d.getAttribute('data-evgroup')] = d.open; });
    });
    var csv = document.getElementById('ev-csv');
    if (csv) csv.addEventListener('click', function () {
      var cols = ['path', 'sha256', 'bytes', 'captured_on', 'network', 'target', 'links', 'what', 'uploaded_at'];
      var q = function (v) { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
      var text = cols.join(',') + '\n' + ev.files.map(function (f) { return cols.map(function (c) { return q(f[c]); }).join(','); }).join('\n') + '\n';
      var a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
      a.download = 'taai-piracy-evidence-fingerprints-' + pirToday() + '.csv';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
    });
  }
  function pirRefreshPreview() {
    var out = document.getElementById('pir-out');
    if (out) { out.innerHTML = renderPiracyPreview(); bindPiracyPreview(); }
  }

  function pirCopy(id, btn) {
    var ta = document.getElementById(id);
    if (!ta) return;
    var done = function () { var t = btn.textContent; btn.textContent = 'Copied ✓'; setTimeout(function () { btn.textContent = t; }, 1600); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(ta.value).then(done, function () { ta.select(); document.execCommand('copy'); done(); });
    else { ta.select(); document.execCommand('copy'); done(); }
  }

  function bindPiracyPreview() {
    document.querySelectorAll('[data-pir-copy]').forEach(function (btn) {
      btn.addEventListener('click', function () { pirCopy(btn.getAttribute('data-pir-copy') === 'subject' ? 'pir-subject' : 'pir-body', btn); });
    });
    var copyTo = document.getElementById('rp-copy-to');
    if (copyTo) copyTo.addEventListener('click', function () {
      var t = copyTo.getAttribute('data-to'), done = function () { copyTo.textContent = 'Copied ✓'; setTimeout(function () { copyTo.textContent = 'Copy address'; }, 1600); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done, function () {}); 
    });
    var add = document.getElementById('pir-log-add');
    if (add) add.addEventListener('click', function () {
      var p = state.piracy;
      var items = pirLogItems(p.draft);
      if (!items.length) return;
      p.saving = true; p.error = null; p.msg = null;
      pirRefreshPreview();
      api('/team-piracy', { method: 'POST', body: JSON.stringify({ action: 'add', notice_label: p.draft.label, reported_on: pirToday(), items: items, draft_id: p.draftId || null, sent_to: pirB().notice_to || 'grievance-in@telegram.org', method: 'email' }) }).then(function (res) {
        p.saving = false;
        p.msg = (res.noticeRef ? 'Notice ' + res.noticeRef + ' recorded. ' : '') + 'Added to the log: ' + res.added + ' new link' + (res.added === 1 ? '' : 's') + (res.updated ? ', ' + res.updated + ' already there (marked reported again)' : '') + '. Checking them on Telegram now…';
        var sentKeys = {}; items.forEach(function (it) { sentKeys[pirKey(it.link)] = 1; });
        var sentDraft = p.draftId, sentNet = p.draftNet, sentBody = p.draft;
        p.candidates.forEach(function (c) {
          if (sentKeys[pirKey(c.link)] && (c.status === 'new' || c.status === 'pending')) {
            c.status = 'confirmed';
            api('/team-piracy', { method: 'PATCH', body: JSON.stringify({ id: c.id, candidate: true, status: 'confirmed' }) }).catch(function () {});
          }
        });
        if (sentDraft) casesApi({ action: 'save_draft', id: sentDraft, kind: 'takedown', title: sentBody.label, network_id: sentNet, body: sentBody, status: 'sent' }).then(function (r) {
          p.pool.drafts = p.pool.drafts.map(function (x) { return x.id === r.draft.id ? r.draft : x; });
        }).catch(function () {});
        p.pool.networks.forEach(function (n) {
          if (n.state === 'pending' && (n.id === sentNet || n.members.some(function (m) { return m.link && sentKeys[pirKey(m.link)]; })))
            casesApi({ action: 'update_network', id: n.id, state: 'acting' }).then(function (r) { n.state = r.network.state; }).catch(function () {});
        });
        p.draft = pirNewDraft(); p.draftId = null; p.draftNet = null; pirSaveDraft(true);
        p.sub = 'stillup';
        return api('/team-piracy').then(function (data) {
          p.rows = data.rows || [];
          if (data.notices) { p.notices = data.notices; p.noticesReady = !!data.noticesReady; p.noticeTrackReady = !!data.noticeTrackReady; }
          render();
          return pirRunCheck();
        });
      }).catch(function (err) { p.saving = false; p.error = err.message; render(); });
    });
  }

  function pirRunCheck() {
    var p = state.piracy;
    p.checking = true; render();
    return api('/team-piracy', { method: 'POST', body: JSON.stringify({ action: 'check' }) }).then(function (res) {
      p.msg = 'Checked ' + res.checked + ' link' + (res.checked === 1 ? '' : 's') + ': ' + res.removed + ' removed, ' + res.up + ' still up' +
        (res.newlyRemoved && res.newlyRemoved.length ? '. Newly removed: ' + res.newlyRemoved.length : '') +
        (res.skipped ? '. ' + res.skipped + ' not checked (ran out of time), press again' : '') + '.';
      return api('/team-piracy');
    }).then(function (data) {
      p.checking = false; p.rows = data.rows || []; render();
    }).catch(function (err) { p.checking = false; p.error = err.message; render(); });
  }

  function bindPiracy() {
    var p = state.piracy;
    document.querySelectorAll('[data-pirgo]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var go = btn.getAttribute('data-pirgo').split(':');
        p.sub = go[0]; p.msg = null;
        if (go[0] === 'log') { p.filter = go[1] || 'all'; p.q = ''; }
        if (go[0] === 'found') p.foundFilter = 'new';
        render();
      });
    });
    document.querySelectorAll('.js-pir-more').forEach(function (btn) {
      btn.addEventListener('click', function () { var id = btn.getAttribute('data-id'); p.moreOpen = p.moreOpen || {}; p.moreOpen[id] = !p.moreOpen[id]; render(); });
    });
    document.querySelectorAll('.js-pir-showweak').forEach(function (btn) {
      btn.addEventListener('click', function () { p.showWeak = true; render(); });
    });
    document.querySelectorAll('[data-pirtab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var t = btn.getAttribute('data-pirtab');
        if (t === 'legal') { t = 'notice'; p.noticeMode = 'legal'; } else if (t === 'notice') p.noticeMode = 'takedown';
        p.sub = t; p.msg = null; render(); window.scrollTo(0, 0);
      });
    });
    var draftReady = document.getElementById('pir-draft-ready');
    if (draftReady) draftReady.addEventListener('click', pirDraftReady);
    if (!p.ev.loading && (!p.ev.loaded || (p.sub === 'evidence' && Date.now() - p.ev.fetchedAt > 50 * 60 * 1000))) loadPiracyEvidence();
    if (!p.pool.loading && !p.pool.loaded) loadPiracyCases();
    if (!(p.scan && (p.scan.loading || p.scan.loaded))) loadPirScan();
    var runBtn = document.getElementById('pir-scan-run');
    if (runBtn) runBtn.addEventListener('click', function () {
      if (!(p.scan && p.scan.data && p.scan.data.configured)) { p.scan.help = !p.scan.help; render(); return; }
      if (!window.confirm('Start a Telegram scan on GitHub now? It takes 20 to 45 minutes and uses the scanner\'s Telegram account.')) return;
      var sc = p.scan; sc.starting = true; sc.error = null; render();
      api('/team-piracy-scan', { method: 'POST', body: '{}' }).then(function () {
        sc.starting = false;
        setTimeout(loadPirScan, 4000);
      }).catch(function (err) { sc.starting = false; sc.error = err.message; render(); });
    });
    bindPirCommon();
    if (p.sub === 'pool' || p.sub === 'drafts' || p.sub === 'cases') bindPiracyPool();
    if (p.sub === 'stillup') bindPirStillUp();
    if (p.sub === 'found') bindPirFoundExtras();
    var rqd = document.getElementById('pir-req-days');
    if (rqd) rqd.addEventListener('change', function () { p.reqDays = +rqd.value; render(); });
    if (p.sub === 'settings') bindPirSettings();
    if (p.sub === 'radar') { if (!p.radar.loading && (!p.radar.loaded || Date.now() - (p.radar.fetchedAt || 0) > 5 * 60 * 1000)) loadPiracyRadar(); if (p.radar.loaded) bindPiracyRadar(); }
    if (p.sub === 'notice') bindPiracyNoticeHead();
    document.querySelectorAll('.js-pir-ev').forEach(function (b) {
      b.addEventListener('click', function () { p.sub = 'evidence'; p.ev.q = b.getAttribute('data-link'); p.msg = null; render(); window.scrollTo(0, 0); });
    });
    document.querySelectorAll('.js-ev-open-scanner').forEach(function (b) {
      b.addEventListener('click', function () { p.sub = 'evidence'; p.ev.view = 'scanner'; p.ev.q = b.getAttribute('data-link'); p.msg = null; render(); window.scrollTo(0, 0); });
    });
    var cc = document.getElementById('pir-cloud-check');
    if (cc) cc.addEventListener('click', function () {
      p.cloudChecking = true; p.error = null; render();
      api('/team-piracy', { method: 'POST', body: JSON.stringify({ action: 'check_clouds' }) }).then(function (r) {
        var byUrl = {}; (r.results || []).forEach(function (x) { byUrl[x.url] = x; });
        var at = new Date().toISOString();
        (p.clouds || []).forEach(function (c) { var x = byUrl[c.url]; if (!x) return; c.check = { status: x.status, note: x.note, at: at }; if (x.status === 'removed' && (c.status === 'new' || c.status === 'reported')) c.status = 'removed'; });
        p.cloudChecking = false;
        p.msg = 'Checked ' + r.checked + ' of ' + r.total + ' cloud links: ' + r.up + ' still up, ' + r.removed + ' removed, ' + r.unchecked + " can't be confirmed" + (r.error ? ', ' + r.error + ' failed' : '') + (r.checked < r.total ? '. Press again for the rest.' : '.');
        render();
      }).catch(function (err) { p.cloudChecking = false; p.error = err.message; render(); });
    });
    var cf = document.getElementById('pir-cloud-filter');
    if (cf) cf.addEventListener('change', function () { p.cloudFilter = cf.value; render(); });
    document.querySelectorAll('.js-pir-cloud').forEach(function (b) {
      b.addEventListener('click', function () {
        var url = b.getAttribute('data-url'), st = b.getAttribute('data-status');
        b.disabled = true;
        api('/team-piracy', { method: 'PATCH', body: JSON.stringify({ cloud: true, url: url, status: st }) }).then(function () {
          (p.clouds || []).forEach(function (c) { if (c.url === url) c.status = st; });
          render();
        }).catch(function (err) { b.disabled = false; alert(err.message); });
      });
    });
    document.querySelectorAll('.js-pir-fam').forEach(function (b) {
      b.addEventListener('click', function () {
        var i = Number(b.getAttribute('data-fam'));
        p.sub = 'log'; p.filter = 'families'; p.famFocus = i; p.msg = null; render();
        var el = document.getElementById('pir-fam-' + i);
        if (el) el.scrollIntoView({ block: 'center' });
      });
    });
    if (p.sub === 'evidence') bindPiracyEvidence();
    if (p.sub === 'cases') bindPiracyRecords();
    if (p.sub === 'activity') bindPiracyActivity();
    if (p.sub === 'network') bindPiracyNetwork();
    document.querySelectorAll('.js-lk').forEach(function (b) { b.addEventListener('click', function () { var id = b.getAttribute('data-id'); p.lkOpen = p.lkOpen || {}; p.lkOpen[id] = !p.lkOpen[id]; render(); }); });
    document.querySelectorAll('[data-lkf]').forEach(function (b) { b.addEventListener('click', function () { var k = b.getAttribute('data-lkf'); p.filter = p.filter === k && k !== 'all' ? 'all' : k; p.famFocus = null; p.logLimit = 50; render(); }); });
    var filter = document.getElementById('pir-filter');
    if (filter) filter.addEventListener('change', function () { p.filter = filter.value; p.famFocus = null; p.logLimit = 50; render(); });
    var sentQ = document.getElementById('pir-sent-q');
    if (sentQ) sentQ.addEventListener('keydown', function (e) { if (e.key === 'Enter') { p.sentQ = sentQ.value.trim(); render(); } });
    if (sentQ) sentQ.addEventListener('change', function () { if (sentQ.value.trim() === (p.sentQ || '')) return; p.sentQ = sentQ.value.trim(); render(); });
    bindNoticeTrack();
    var sentMore = document.getElementById('pir-sent-more');
    if (sentMore) sentMore.addEventListener('click', function () { p.sentLimit = (p.sentLimit || 50) + 50; render(); });
    var platSel = document.getElementById('pir-platform');
    if (platSel) platSel.addEventListener('change', function () { p.platform = platSel.value; p.logLimit = 50; render(); });
    var search = document.getElementById('pir-search');
    if (search) search.addEventListener('change', function () { if (search.value.trim() === (p.q || '')) return; p.q = search.value.trim(); p.logLimit = 50; render(); });
    if (search) search.addEventListener('keydown', function (e) { if (e.key === 'Enter') { p.q = search.value.trim(); p.logLimit = 50; render(); } });
    var pirMore = document.getElementById('pir-more');
    if (pirMore) pirMore.addEventListener('click', function () { p.logLimit = (p.logLimit || 50) + 50; render(); });
    var ingestCopy = document.getElementById('pir-ingest-copy');
    if (ingestCopy) ingestCopy.addEventListener('click', function () { pirCopy('pir-ingest-script', ingestCopy); });
    var check = document.getElementById('pir-check');
    if (check) check.addEventListener('click', function () { p.msg = null; p.error = null; pirRunCheck(); });
    document.querySelectorAll('.js-pir-delete').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (!window.confirm('Remove ' + btn.getAttribute('data-link') + ' from the log?')) return;
        var id = btn.getAttribute('data-id');
        api('/team-piracy?id=' + encodeURIComponent(id), { method: 'DELETE' }).then(function () {
          p.rows = p.rows.filter(function (r) { return r.id !== id; }); p.msg = 'Removed from the log.'; render();
        }).catch(function (err) { p.error = err.message; render(); });
      });
    });
    document.querySelectorAll('.js-pir-again').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var r = p.rows.filter(function (x) { return x.id === btn.getAttribute('data-id'); })[0];
        if (!r) return;
        var sec = pirNewSection();
        sec.name = r.channel_name || '';
        if (r.kind === 'message' || /^https:\/\/t\.me\/c\/\d+\/\d+$/.test(r.link)) {
          sec.scope = 'messages'; sec.messages = r.link;
          sec.link = r.link.replace(/\/\d+$/, '');
        } else { sec.link = r.link; sec.scope = r.scope === 'suspected' ? 'suspected' : 'whole'; }
        if (r.subscribers) sec.subs = String(r.subscribers);
        var blank = p.draft.sections.length === 1 && !p.draft.sections[0].link && !p.draft.sections[0].messages;
        if (blank) p.draft.sections = [sec]; else p.draft.sections.push(sec);
        pirSaveDraft();
        p.sub = 'notice'; p.msg = null; render();
      });
    });

    document.querySelectorAll('[data-pir-top]').forEach(function (el) {
      var ev = el.tagName === 'SELECT' ? 'change' : 'input';
      el.addEventListener(ev, function () { p.draft[el.getAttribute('data-pir-top')] = el.value; pirSaveDraft(); pirRefreshPreview(); });
    });
    document.querySelectorAll('[data-pir-sec]').forEach(function (el) {
      var i = +el.getAttribute('data-pir-sec'); var key = el.getAttribute('data-pir-key');
      var ev = el.tagName === 'SELECT' || el.type === 'checkbox' ? 'change' : 'input';
      el.addEventListener(ev, function () {
        p.draft.sections[i][key] = el.type === 'checkbox' ? el.checked : el.value;
        pirSaveDraft();
        if (key === 'scope') render(); else pirRefreshPreview();
        var sum = document.getElementById('pir-sec-sum-' + i);
        if (sum && /^(name|link|subs|nature)$/.test(key)) sum.innerHTML = pirSecSummary(p.draft.sections[i]);
      });
    });
    document.querySelectorAll('.js-pir-sec-remove').forEach(function (btn) {
      btn.addEventListener('click', function () { p.draft.sections.splice(+btn.getAttribute('data-i'), 1); p.secOpen = {}; pirSaveDraft(); render(); });
    });
    var addSec = document.getElementById('pir-add-sec');
    if (addSec) addSec.addEventListener('click', function () { var lastS = p.draft.sections[p.draft.sections.length - 1]; if (!lastS || lastS.link || lastS.name || lastS.nature) p.draft.sections.push(pirNewSection()); (p.secOpen = p.secOpen || {})[p.draft.sections.length - 1] = true; pirSaveDraft(); render(); });
    document.querySelectorAll('.js-rp-sec').forEach(function (b) {
      b.addEventListener('click', function () {
        var i = +b.getAttribute('data-sec'), o = p.secOpen = p.secOpen || {};
        o[i] = b.getAttribute('aria-expanded') !== 'true'; render();
      });
    });
    var clear = document.getElementById('pir-clear');
    if (clear) clear.addEventListener('click', function () {
      if (!window.confirm('Clear this draft and start a new notice?')) return;
      p.draft = pirNewDraft(); p.draftId = null; p.draftNet = null; pirSaveDraft(true); render();
    });
    var sigSave = document.getElementById('pir-sig-save');
    if (sigSave) sigSave.addEventListener('click', function () {
      var t = document.getElementById('pir-sig-text').value;
      p.sigSaving = true; p.error = null; render();
      api('/site-settings', { method: 'PUT', body: JSON.stringify({ piracy_signature: t }) }).then(function () {
        p.sigSaving = false; p.signature = t.trim() || null; p.msg = 'Signature saved.'; render();
      }).catch(function (err) { p.sigSaving = false; p.error = err.message; render(); });
    });
    bindPiracyPreview();
    bindPiracyFound();
  }

  // ── Settings (2026-12-13): the brand profile, search terms and what the
  // scanner learned. Profile fields left as they are keep the built-in
  // defaults (lib/piracy-brand-default.json).
  var BRAND_FORM = [
    ['Who you are (goes into takedown and legal notices)', [
      ['name', 'Short name', 'text', 'As pirates and students write it, e.g. TAAI'],
      ['full_name', 'Full name', 'text', ''],
      ['owner_name', 'Who signs notices', 'text', ''],
      ['owner_title', 'Their title', 'text', 'Proprietor, Founder, Director…'],
      ['email', 'Email for notices and replies', 'text', ''],
      ['notice_to', 'Telegram Grievance Officer (India) email, where notices go', 'text', 'grievance-in@telegram.org'],
      ['website', 'Website', 'text', ''],
      ['platform_url', 'Where paying students watch the course', 'text', ''],
      ['lms_name', 'Course platform (LMS) name', 'text', ''],
      ['content', 'What is pirated, in a few words', 'text', 'paid course content'],
      ['works', 'What you own (for the legal notice)', 'area', ''],
      ['about', 'One line about the business (for case packs)', 'text', ''],
      ['address', 'Address (for the legal notice)', 'area', ''],
      ['legal_dept', 'Legal notice: issued by (department)', 'text', 'Legal & Compliance Department'],
      ['legal_tagline', 'Legal notice: line under the letterhead', 'text', 'Copyright Enforcement & Intellectual Property Protection'],
      ['logo', 'Legal notice: logo image link', 'text', 'https://taai.live/logo.webp'],
      ['legal_course', 'Legal notice: course usually pirated', 'text', 'Full Course 2027'],
      ['legal_course_desc', 'Legal notice: what that course contains', 'text', '700+ full-length lecture videos, PDFs, and study material'],
      ['legal_fee', 'Legal notice: its official fee', 'text', 'INR 25,000 + GST'],
      ['courses', 'Courses to pick from in a notice (one per line: Name | link)', 'courses', ''],
    ]],
    ['How the scanner recognises your content', [
      ['aliases', 'Brand names (one per line; disguised spellings like T*AI are caught automatically)', 'list', ''],
      ['people', 'Teachers or founders whose names pirates use', 'list', ''],
      ['context_words', 'Words that appear near your name (exam, subject), to catch disguised spellings safely', 'list', ''],
      ['course_titles', 'Course and lesson titles that are yours (scored only next to your name)', 'list', ''],
      ['file_words', 'Words in your file names, searched inside suspicious chats', 'list', ''],
      ['lms_marks', 'Watermark text your course platform puts in file names (e.g. lyst)', 'list', ''],
      ['price_hints', 'Price words for your courses (e.g. 25k)', 'list', ''],
      ['own_channels', 'Your own Telegram usernames (never flagged)', 'list', ''],
      ['other_brands', 'Other coaching brands (a chat sharing several is a piracy hub)', 'list', ''],
    ]],
  ];
  function renderPirSettings() {
    var p = state.piracy, br = p.brand || {}, b = br.profile || pirB();
    var val = function (f) {
      var v = b[f[0]];
      if (f[2] === 'courses') return (v || []).map(function (c) { return c[1] + (c[0] ? ' | ' + c[0] : ''); }).join('\n');
      return Array.isArray(v) ? v.join('\n') : (v || '');
    };
    var field = function (f) {
      var v = val(f), rows = f[2] === 'text' ? 0 : Math.min(8, Math.max(2, v.split('\n').length));
      return '<label class="pir-field pir-wide"><span>' + escapeHtml(f[1]) + '</span>' + (rows ? '<textarea rows="' + rows + '" data-brand="' + f[0] + '" data-brand-kind="' + f[2] + '" placeholder="' + escapeHtml(f[3]) + '">' + escapeHtml(v) + '</textarea>'
        : '<input type="text" data-brand="' + f[0] + '" data-brand-kind="text" value="' + escapeHtml(v) + '" placeholder="' + escapeHtml(f[3]) + '">') + '</label>';
    };
    return pirHead('Settings', 'Who is protected, where notices go, and what the scanner looks for.') + '<div class="field-hint" style="margin:0 0 12px;">Who is being protected and how their content is recognised. The scanner, notices, legal notices and case packs all read this, so another brand can use the same tools by changing it here.</div>' +
      '<label class="pir-auto"><input type="checkbox" id="pir-auto-recheck"' + ((b.auto || {}).recheck !== false ? ' checked' : '') + (br.ready === false || p.brandSaving ? ' disabled' : '') + '> <span><b>Check reported links by themselves</b><br><span class="field-hint">Every morning, each link we reported and that isn\'t removed yet is checked 3, 7, 14 and 30 days after its notice, then every 14 days while it stays up. Only public pages are read; no scanning.</span></span></label>' +
      (br.ready === false ? '<div class="msg msg-error">Saving needs one new column: run the piracy_brand line at the end of supabase/schema.sql. Until then the built-in profile below is used.</div>' : '') +
      BRAND_FORM.map(function (sec, i) {
        return '<details class="ev-group pool-sec"' + (i === 0 || p.brandOpen === i ? ' open' : '') + '><summary><span>' + escapeHtml(sec[0]) + '</span></summary><div class="ev-rep-body"><div class="pir-grid">' + sec[1].map(field).join('') + '</div></div></details>';
      }).join('') +
      '<div class="ev-actions" style="margin:12px 0 22px;"><button type="button" class="btn btn-primary" id="brand-save"' + (br.ready === false || p.brandSaving ? ' disabled' : '') + '>' + (p.brandSaving ? 'Saving…' : 'Save profile') + '</button>' +
        (br.saved ? '<button type="button" class="btn" id="brand-reset">Back to the built-in profile</button>' : '') +
        '<span class="field-hint">' + (br.saved ? 'Saved profile in use.' : 'Built-in profile in use.') + ' The scanner uses changes from its next run.</span></div>' +
      '<details class="pir-sig"><summary>Search terms</summary>' +
        '<textarea id="pir-terms-text" rows="10" placeholder="' + escapeHtml(pirDefaultTerms().join('\n')) + '">' + escapeHtml(p.terms || '') + '</textarea>' +
        '<div style="display:flex;gap:8px;margin-top:8px;"><button type="button" class="btn btn-primary" id="pir-terms-save"' + (p.termsSaving ? ' disabled' : '') + '>' + (p.termsSaving ? 'Saving…' : 'Save search terms') + '</button></div>' +
        '<div class="field-hint">One per line. Leave empty to use the list shown in grey. Course names, odd lesson titles and the ways pirates disguise "' + escapeHtml(b.name) + '" work best. Used from the next run.</div>' +
      '</details>' +
      renderPiracyTermStats().replace('<details class="pir-sig" style="margin-top:18px;" open>', '<details class="pir-sig" style="margin-top:18px;">') +
      renderPirLearned();
  }
  function bindPirSettings() {
    var p = state.piracy;
    var collect = function () {
      var out = {};
      document.querySelectorAll('[data-brand]').forEach(function (el) {
        var k = el.getAttribute('data-brand'), kind = el.getAttribute('data-brand-kind'), v = el.value;
        if (kind === 'list') out[k] = v.split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
        else if (kind === 'courses') out[k] = v.split('\n').map(function (x) { var i = x.lastIndexOf('|'); return i === -1 ? ['', x.trim()] : [x.slice(i + 1).trim(), x.slice(0, i).trim()]; }).filter(function (c) { return c[1]; });
        else out[k] = v.trim();
      });
      return out;
    };
    var send = function (brand) {
      p.brandSaving = true; p.error = null; render();
      api('/team-piracy', { method: 'PATCH', body: JSON.stringify({ brand: brand }) }).then(function (r) {
        p.brandSaving = false; p.brand = r.brand; p.msg = brand ? 'Profile saved.' : 'Back to the built-in profile.'; render();
      }).catch(function (err) { p.brandSaving = false; p.error = err.message; render(); });
    };
    var sv = document.getElementById('brand-save');
    if (sv) sv.addEventListener('click', function () {
      var b = collect();
      if (!b.name) { p.error = 'The short name is needed.'; render(); return; }
      if (!b.aliases || !b.aliases.length) b.aliases = [b.name];
      send(b);
    });
    var ar = document.getElementById('pir-auto-recheck');
    if (ar) ar.addEventListener('change', function () {
      var saved = Object.assign({}, (p.brand && p.brand.saved) || {});
      saved.auto = Object.assign({}, saved.auto || {}, { recheck: ar.checked });
      if (!saved.name) saved.name = pirB().name;
      send(saved);
    });
    var rs = document.getElementById('brand-reset');
    if (rs) rs.addEventListener('click', function () { if (window.confirm('Go back to the built-in profile? Your saved changes are removed.')) send(null); });
  }

  // Scanner finds (piracy-scanner/scanner.py writes piracy_candidates).
  function pirDefaultTerms() { return pirB().search_terms || []; }

  // Posts the scanner saved as evidence for a channel (piracy_captures).
  function pirSavedPosts(link) {
    var p = state.piracy, k = pirKey(link);
    var list = (p.captures || []).filter(function (c) { return pirKey(c.channel_link) === k; });
    if (!list.length) return '';
    var shot = list.filter(function (c) { return c.screenshot_path && /\.png$/.test(c.screenshot_path); }).length;
    return '<details class="pir-saved"><summary>🗂 ' + list.length + ' post' + (list.length === 1 ? '' : 's') + ' saved as evidence' + (shot ? ' (' + shot + ' screenshotted, in Evidence)' : '') + '</summary>' +
      '<button type="button" class="linklike js-ev-open-scanner" data-link="' + escapeHtml(k) + '">Open in Evidence ›</button><ul>' +
      list.map(function (c) {
        return '<li><a href="' + escapeHtml(c.post_link) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(c.post_link.replace('https://t.me/', '')) + '</a>' +
          (c.posted_at ? ' · posted ' + escapeHtml(fmtIstDateTime(c.posted_at)) : '') +
          (c.file_name ? '<div class="field-hint">' + escapeHtml(c.file_name) + (c.file_size ? ' (' + Number(c.file_size).toLocaleString('en-IN') + ' bytes)' : '') + '</div>' : '') +
          (c.sender_username || c.sender_id ? '<div class="field-hint">Posted by ' + escapeHtml(c.sender_username ? '@' + c.sender_username : 'Telegram ID ' + c.sender_id) + '</div>' : '') +
          (c.text ? '<div class="field-hint">' + escapeHtml(c.text.slice(0, 200)) + '</div>' : '') +
          '<div class="field-hint">Saved ' + escapeHtml(fmtIstDateTime(c.captured_at)) + ' · SHA-256 ' + escapeHtml(String(c.record_sha256 || '').slice(0, 16)) + '…' +
            (c.screenshot_path === 'gone' ? ' · deleted before the screenshot' : c.screenshot_path === 'private' ? ' · private post, record only' : '') + '</div></li>';
      }).join('') + '</ul></details>';
  }
  // Where to report each kind of cloud link.
  // Google's form is the one for Drive and Docs links; other services have
  // their own copyright / DMCA pages (open the service's site footer).
  var CLOUD_REPORT = { 'drive.google.com': 'https://support.google.com/legal/answer/3110420', 'docs.google.com': 'https://support.google.com/legal/answer/3110420' };
  function cloudReportUrl(host) { return CLOUD_REPORT[host] || null; }
  function renderPirClouds() {
    var p = state.piracy;
    if (!p.cloudsReady) return '';
    var f = p.cloudFilter || 'new';
    var counts = { 'new': 0, reported: 0, removed: 0, ignored: 0 };
    (p.clouds || []).forEach(function (c) { counts[c.status] = (counts[c.status] || 0) + 1; });
    var list = (p.clouds || []).filter(function (c) { return c.status === f; });
    return '<h3 style="margin:26px 0 6px;font-size:16px;">Cloud links (' + (p.clouds || []).length + ')</h3>' +
      '<div class="field-hint" style="margin-bottom:8px;">Google Drive, Mega, TeraBox and similar links found in pirate posts. Each one can be reported to that service as well as to Telegram (Google Drive: the Report form button; others: the copyright or DMCA page linked in the service\'s site footer). Open it first: it may be dead or not ' + escapeHtml(pirB().name) + '\'s.</div>' +
      '<div class="chal-toolbar"><select id="pir-cloud-filter">' + [['new', 'New'], ['reported', 'Reported'], ['removed', 'Removed'], ['ignored', 'Not ours / dead']].map(function (o) {
        return '<option value="' + o[0] + '"' + (f === o[0] ? ' selected' : '') + '>' + o[1] + ' (' + (counts[o[0]] || 0) + ')</option>';
      }).join('') + '</select>' +
        (counts['new'] + counts.reported ? '<button type="button" class="btn" id="pir-cloud-check"' + (p.cloudChecking ? ' disabled' : '') + '>' + (p.cloudChecking ? 'Checking…' : 'Still up? Check new and reported') + '</button>' : '') + '</div>' +
      '<div class="field-hint" style="margin:-4px 0 8px;">Checked from outside when you press the check button: Google Drive, Mega, MediaFire, Dropbox and pixeldrain can be confirmed; a removed link moves to Removed by itself. TeraBox and others can\'t be confirmed from outside.</div>' +
      (list.length ? '<div class="students-table-wrap"><table class="students-table sitedata-table"><thead><tr><th>Link</th><th>Found in</th><th>First seen</th><th></th></tr></thead><tbody>' +
        list.map(function (c) {
          var rep2 = cloudReportUrl(c.host);
          return '<tr><td class="pir-link-cell"><div class="pir-name">' + escapeHtml(c.host) + '</div><a href="' + escapeHtml(c.url) + '" target="_blank" rel="noopener noreferrer nofollow">' + escapeHtml(c.url.replace(/^https?:\/\//, '').slice(0, 70)) + '</a>' +
              (c.snippet ? '<div class="field-hint">' + escapeHtml(c.snippet.slice(0, 140)) + '</div>' : '') + '</td>' +
            '<td>' + escapeHtml(c.channel_title || '') + '<div class="field-hint"><a href="' + escapeHtml(c.post_link || c.channel_link) + '" target="_blank" rel="noopener noreferrer">post</a></div></td>' +
            '<td>' + escapeHtml(fmtIstDateTime(c.first_seen_at)) + (c.check ? '<div class="field-hint"><span class="ev-live" style="--c:' + ({ up: '#dc2626', removed: '#16a34a' }[c.check.status] || '#78716c') + '">' + escapeHtml({ up: 'Still up', removed: 'Removed', unchecked: "Can't confirm", error: 'Check failed' }[c.check.status] || c.check.status) + '</span> ' + escapeHtml(fmtIstDateTime(c.check.at)) + '<br>' + escapeHtml(c.check.note || '') + '</div>' : '') + '</td>' +
            '<td class="pir-actions">' + (rep2 ? '<a class="btn btn-small" href="' + rep2 + '" target="_blank" rel="noopener noreferrer">Report form</a>' : '') +
              [['reported', 'Reported'], ['removed', 'Removed'], ['ignored', 'Not ours'], ['new', 'Back to new']].filter(function (o) { return o[0] !== c.status; }).map(function (o) {
                return '<button type="button" class="btn btn-small js-pir-cloud" data-url="' + escapeHtml(c.url) + '" data-status="' + o[0] + '">' + o[1] + '</button>';
              }).join('') + '</td></tr>';
        }).join('') + '</tbody></table></div>' : '<div class="field-hint">None.</div>');
  }

  // ── Radar (2026-12-13): the weekly summary, the last scan's report, the
  // watch list (due and overdue), changes, payment details and re-uploads
  // after a notice. team-piracy-radar.js, read only, loaded when opened.
  var RADAR_OUT = { find: ['Find', '#ef4444'], clean: ['Nothing found', '#6b7280'], gone: ['Gone', '#a8a29e'], blocked: ['Blocked by Telegram', '#78716c'], 'private': ['Private', '#7c3aed'], error: ['Failed', '#d97706'], invite: ['Invite peeked', '#2563eb'] };
  var RADAR_FIELD = { title: 'Name', username: 'Username', subscribers: 'Members', about: 'Description', admins: 'Admins', bots: 'New bots linked', gone: 'Gone', blocked: 'Blocked', invite: 'Invite link' };
  var RADAR_PRIO = { high: ['Daily', '#ef4444'], normal: ['Every 3 days', '#f59e0b'], low: ['Weekly', '#6b7280'] };
  function loadPiracyRadar() {
    var r = state.piracy.radar;
    r.loading = true; r.error = null;
    api('/team-piracy-radar').then(function (d) { r.data = d; r.fetchedAt = Date.now(); r.loaded = true; r.loading = false; render(); })
      .catch(function (err) { r.loading = false; r.loaded = true; r.error = err.message; render(); });
  }
  function radarDays(dates) {
    var shown = dates.slice(-10).map(function (d) { return pirFmtDate(d).replace(/ \d{4}$/, ''); });
    return (dates.length > 10 ? (dates.length - 10) + ' earlier, then ' : '') + shown.join(', ');
  }
  function radarChip(pair) { return '<span class="radar-chip" style="--c:' + pair[1] + '">' + escapeHtml(pair[0]) + '</span>'; }
  function radarLink(link, title) {
    return '<div class="pir-name">' + escapeHtml(title || (link || '').replace('https://', '')) + '</div>' + (link ? '<a href="' + escapeHtml(link) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(String(link).replace('https://', '')) + '</a>' : '');
  }
  function renderPiracyRadar() {
    var p = state.piracy, r = p.radar, d = r.data;
    if (!r.loaded) return '<div class="field-hint">Loading…</div>';
    if (r.error) return '<div class="msg msg-error">' + escapeHtml(r.error) + '</div>';
    var html = '';
    if (!d.ready) html += '<div class="msg msg-error">Run the radar SQL at the end of supabase/schema.sql (piracy_watch, piracy_changes, piracy_payments, piracy_suggestions_dismissed, piracy_scan_runs.report). Until then this page shows only what is already saved.</div>';
    var w = d.week || {};
    var stat = function (n, label, tone) { return '<div class="radar-stat' + (n && tone ? ' radar-' + tone : '') + '"><b>' + Number(n || 0).toLocaleString('en-IN') + '</b><span>' + escapeHtml(label) + '</span></div>'; };
    var bits = [[w.new_finds, 'new find', 'new finds'], [w.reuploads, 'upload again after a notice', 'uploads again after a notice'], [w.still_up, 'reported link still up', 'reported links still up'], [w.new_payments, 'new payment detail', 'new payment details'], [w.changes, 'change in pirate channels', 'changes in pirate channels'], [w.overdue, 'watched channel overdue', 'watched channels overdue']]
      .filter(function (x) { return x[0]; }).map(function (x) { return '<b>' + Number(x[0]).toLocaleString('en-IN') + '</b> ' + (x[0] === 1 ? x[1] : x[2]); });
    html += (renderPirScanCtl() ? '<div class="pir-scan-top">' + renderPirScanCtl() + '</div>' : '');
    html += pirHead('This week', 'Last 7 days: ' + Number(w.scans || 0) + ' scan' + (w.scans === 1 ? '' : 's') + (bits.length ? ', ' + bits.join(', ') : ', nothing new') + '.' + (((w.set_aside || 0) + (w.held || 0)) ? ' <span class="field-hint">' + ((w.set_aside || 0) + (w.held || 0)) + ' set aside or held by the scanner.</span>' : ''));
    if (w.top_finds && w.top_finds.length) html += '<div class="field-hint" style="margin:-4px 0 14px;">New finds: ' + w.top_finds.map(function (c) { return '<a href="' + escapeHtml(c.link) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(c.title || c.link) + '</a> (' + c.score + (c.status !== 'new' ? ', ' + escapeHtml(c.status === 'dismissed' ? 'not piracy' : c.status === 'aside' ? 'set aside' : c.status) : '') + ')'; }).join(' · ') + '</div>';

    // Re-uploads after a takedown notice.
    var ru = d.reuploads || [];
    html += '<h3 class="cmp-h">Uploaded again after our notice <span class="field-hint">' + ru.length + '</span></h3>';
    html += ru.length ? '<div class="students-table-wrap"><table class="students-table sitedata-table pir-table"><thead><tr><th>Channel</th><th>Reported</th><th>Brand posts after it, by date</th></tr></thead><tbody>' + ru.map(function (x) {
      return '<tr><td>' + radarLink(x.link, x.title) + '</td><td>' + escapeHtml(pirFmtDate(x.reported_on)) + '<div class="field-hint">' + escapeHtml((PIR_STATUS[x.status] || [x.status])[0]) + '</div></td><td>' + escapeHtml(radarDays(x.dates)) + '<div class="field-hint">' + x.posts + ' post' + (x.posts === 1 ? '' : 's') + (x.recent ? ', ' + x.recent + ' this week' : '') + ' · saved as evidence</div></td></tr>';
    }).join('') + '</tbody></table></div><div class="field-hint" style="margin:6px 0 0;">Every brand post the scanner sees in a known pirate channel is saved with its date (Report > Proof), so this is a dated record for a follow-up notice or a complaint.</div>'
      : '<div class="field-hint">None seen. The scanner records it when a reported channel posts brand files again.</div>';

    // Last scan report.
    var run = d.run, rep = run && run.report;
    html += '<h3 class="cmp-h" style="margin-top:24px;">Last scan</h3>';
    if (!run) html += '<div class="field-hint">No scan yet.</div>';
    else {
      html += '<div class="pir-summary">' + escapeHtml(fmtIstDateTime(run.ran_at)) + ' · ' + Math.round((run.duration_s || 0) / 60) + ' min · ' + (run.candidates || 0) + ' finds · ' + (run.lookups || 0) + ' lookups' +
        (rep ? ' · ' + (rep.calls || 0) + ' Telegram calls' + (rep.preview ? ' · ' + (rep.preview.channels || 0) + ' channels searched through the web preview (' + (rep.preview.saved || 0) + ' account searches saved)' : '') +
          (rep.unread_count ? ' · <b>' + rep.unread_count + ' channels left unread</b> (limit reached)' : '') : '') +
        (rep && rep.stop ? '<div class="pool-hold" style="margin-top:6px;">Stopped early: ' + escapeHtml(rep.stop) + '</div>' : '') + '</div>';
      if (!rep) html += '<div class="field-hint">This scan has no report (it ran before the radar, or the radar SQL is not run yet).</div>';
      else {
        var rows = rep.channels || [], f = r.outcome || 'all';
        var cnt = {}; rows.forEach(function (x) { cnt[x.outcome] = (cnt[x.outcome] || 0) + 1; });
        var vis = rows.filter(function (x) { return f === 'all' || x.outcome === f; });
        html += '<details class="pir-more radar-report"' + (r.reportOpen ? ' open' : '') + ' id="radar-report"><summary>Every channel it looked at (' + rows.length + '): ' + Object.keys(RADAR_OUT).filter(function (k) { return cnt[k]; }).map(function (k) { return cnt[k] + ' ' + RADAR_OUT[k][0].replace(/^(Find|Nothing|Gone|Private|Failed|Invite)/, function (m) { return m.toLowerCase(); }); }).join(', ') + '</summary>' +
          '<div class="chal-toolbar"><select id="radar-outcome"><option value="all">All (' + rows.length + ')</option>' + Object.keys(RADAR_OUT).filter(function (k) { return cnt[k]; }).map(function (k) { return '<option value="' + k + '"' + (f === k ? ' selected' : '') + '>' + RADAR_OUT[k][0] + ' (' + cnt[k] + ')</option>'; }).join('') + '</select></div>' +
          '<div class="students-table-wrap"><table class="students-table sitedata-table pir-table"><thead><tr><th>Channel</th><th>Why it was read</th><th>Result</th><th>Cost</th></tr></thead><tbody>' +
          vis.slice(0, r.reportLimit || 60).map(function (x) {
            var bits = [];
            if (x.score) bits.push('score ' + x.score);
            if (x.incremental) bits.push((x.new_posts || 0) + ' new post' + (x.new_posts === 1 ? '' : 's'));
            else if (x.posts != null) bits.push(x.posts + ' posts read');
            if (x.brand_posts) bits.push(x.brand_posts + ' brand post' + (x.brand_posts === 1 ? '' : 's'));
            if (x.payments) bits.push(x.payments + ' payment detail' + (x.payments === 1 ? '' : 's'));
            if (x.deep) bits.push('read deeply');
            return '<tr><td>' + radarLink(x.link, x.title) + '</td><td>' + escapeHtml(x.via || '') + '</td><td>' + radarChip(RADAR_OUT[x.outcome] || [x.outcome, '#6b7280']) + (bits.length || x.note ? '<div class="field-hint">' + escapeHtml(bits.join(' · ') + (x.note ? (bits.length ? ' · ' : '') + x.note : '')) + '</div>' : '') + '</td>' +
              '<td class="field-hint">' + (x.calls != null ? x.calls + ' call' + (x.calls === 1 ? '' : 's') : '') + (x.web ? ', ' + x.web + ' web' : '') + (x.ms ? '<br>' + (x.ms / 1000).toFixed(0) + 's' : '') + '</td></tr>';
          }).join('') + '</tbody></table></div>' +
          (vis.length > (r.reportLimit || 60) ? '<button type="button" class="btn btn-small" id="radar-report-more" style="margin-top:8px;">Show more</button>' : '') +
          ((rep.unread || []).length ? '<details class="pir-more" style="margin-top:10px;"><summary>' + rep.unread_count + ' left unread</summary><div class="field-hint">' + rep.unread.map(function (u) { return '<a href="' + escapeHtml(u.link) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(u.title || u.link) + '</a> (' + escapeHtml(u.via || '') + ')'; }).join(' · ') + '</div></details>' : '') +
          '</details>';
        var extra = [];
        if (rep.payments && !rep.payments.qr_on) extra.push('payment QR codes not read (opencv not installed for the scanner)');
        if (rep.set_aside && rep.set_aside.length) extra.push(rep.set_aside.length + ' weak finds set aside');
        if (rep.held && rep.held.length) extra.push(rep.held.length + ' new finds put on hold (tied to an investigation)');
        if (rep.network_adds && rep.network_adds.length) extra.push(rep.network_adds.length + ' payment details added to networks: ' + rep.network_adds.map(function (a) { return a.value + ' to ' + a.network; }).join(', '));
        if (extra.length) html += '<div class="field-hint">' + escapeHtml(extra.join(' · ')) + '</div>';
      }
    }

    // Watch list.
    var wl = d.watch || { counts: {}, due: [] }, c = wl.counts || {};
    html += '<h3 class="cmp-h" style="margin-top:24px;">Watch list <span class="field-hint">' + (c.total || 0) + '</span></h3>' +
      '<div class="field-hint" style="margin:0 0 8px;">Each scan you run re-reads the known pirates that are due: at most daily (in the log and still up, confirmed, parked or in a network), every 3 days (' + escapeHtml(pirB().name) + ' evidence seen), weekly (removed, blocked, or quiet for 3 reads). After the first full read only new posts are read. ' +
        (c.high || 0) + ' daily, ' + (c.normal || 0) + ' every 3 days, ' + (c.low || 0) + ' weekly' + (c.gone ? ', ' + c.gone + ' gone' : '') + '.</div>';
    var due = wl.due || [];
    html += due.length ? '<details class="pir-more"' + (wl.overdue ? ' open' : '') + '><summary>' + due.length + ' due for the next scan' + (wl.overdue ? ', ' + wl.overdue + ' overdue by a day or more' : '') + '</summary><div class="students-table-wrap"><table class="students-table sitedata-table pir-table"><thead><tr><th>Channel</th><th>How often</th><th>Last read</th></tr></thead><tbody>' +
      due.slice(0, 100).map(function (x) {
        return '<tr><td>' + radarLink(x.link, x.title) + '<div class="field-hint">' + escapeHtml(x.reason || '') + '</div></td><td>' + radarChip(RADAR_PRIO[x.priority] || [x.priority, '#6b7280']) + (x.late_days ? '<div class="field-hint" style="color:#f59e0b;">' + x.late_days + ' day' + (x.late_days === 1 ? '' : 's') + ' late</div>' : '') + '</td>' +
          '<td>' + (x.last_read_at ? escapeHtml(fmtIstDateTime(x.last_read_at)) + (x.last_new_posts != null ? '<div class="field-hint">' + x.last_new_posts + ' new posts, ' + (x.last_brand_posts || 0) + ' brand</div>' : '') : 'Not read yet') + '</td></tr>';
      }).join('') + '</tbody></table></div></details>' : '<div class="field-hint">Nothing due.</div>';

    // Changes.
    var ch = d.changes || [];
    html += '<h3 class="cmp-h" style="margin-top:24px;">Changes in pirate channels <span class="field-hint">last 30 days, ' + ch.length + '</span></h3>';
    html += ch.length ? '<div class="radar-changes">' + ch.slice(0, r.changesLimit || 30).map(function (x) {
      return '<div class="radar-change"><span class="field-hint">' + escapeHtml(fmtIstDateTime(x.at)) + '</span> <b>' + escapeHtml(x.title || x.link || x.key) + '</b>' + (x.link ? ' <a href="' + escapeHtml(x.link) + '" target="_blank" rel="noopener noreferrer">open</a>' : '') + '<div>' + escapeHtml(RADAR_FIELD[x.field] || x.field) + ': ' +
        (x.old ? '<s>' + escapeHtml(String(x.old).slice(0, 160)) + '</s> → ' : '') + escapeHtml(String(x.new || '').slice(0, 200)) + '</div></div>';
    }).join('') + '</div>' + (ch.length > (r.changesLimit || 30) ? '<button type="button" class="btn btn-small" id="radar-changes-more">Show more</button>' : '')
      : '<div class="field-hint">None yet. Renames, username changes, big member jumps, new admins and new bots of watched channels show here.</div>';

    // Payment details.
    var pays = d.payments || [];
    var PK = { upi: 'UPI', phone: 'Phone', email: 'Email', paylink: 'Payment page' };
    html += '<h3 class="cmp-h" style="margin-top:24px;">Payment details seen in pirate posts <span class="field-hint">' + pays.length + '</span></h3>';
    html += pays.length ? '<div class="students-table-wrap"><table class="students-table sitedata-table pir-table"><thead><tr><th>Detail</th><th>Where</th><th>Seen</th><th></th></tr></thead><tbody>' + pays.slice(0, 100).map(function (x, i) {
      var chans = Array.isArray(x.channels) ? x.channels : [];
      return '<tr><td><b class="radar-pay">' + escapeHtml(x.value) + '</b><div class="field-hint">' + escapeHtml(PK[x.kind] || x.kind) + (x.from_qr ? ', from a QR code' : '') + '</div>' + (x.context ? '<div class="field-hint radar-ctx">' + escapeHtml(x.context.slice(0, 160)) + '</div>' : '') + '</td>' +
        '<td>' + chans.slice(0, 4).map(function (c2) { return '<a href="' + escapeHtml(c2.link) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(c2.title || c2.link) + '</a>'; }).join('<br>') + (chans.length > 4 ? '<div class="field-hint">+' + (chans.length - 4) + ' more</div>' : '') + (x.sample_post ? '<div class="field-hint"><a href="' + escapeHtml(x.sample_post) + '" target="_blank" rel="noopener noreferrer">the post</a></div>' : '') + '</td>' +
        '<td>' + x.seen_count + '×<div class="field-hint">first ' + escapeHtml(fmtIstDateTime(x.first_seen_at)) + '</div></td>' +
        '<td><button type="button" class="btn btn-small js-radar-pay" data-i="' + i + '">Add to network…</button></td></tr>';
    }).join('') + '</tbody></table></div><div class="field-hint" style="margin-top:6px;">Found in posts of channels with ' + escapeHtml(pirB().name) + ' content or known pirates. A detail seen in a channel that is already in a network is added to that network by itself. Useful for a payment-provider complaint or a police case; check each one by hand first.</div>'
      : '<div class="field-hint">None yet. UPI IDs, phone numbers next to pay/contact words, emails, payment pages and payment QR codes in pirate posts show here.</div>';

    var auto = d.auto || [];
    if (auto.length) html += '<h3 class="cmp-h" style="margin-top:24px;">Sorted by the scanner this week <span class="field-hint">' + auto.length + '</span></h3><div class="radar-changes">' + auto.map(function (x) {
      return '<div class="radar-change"><b>' + escapeHtml(x.title || x.link) + '</b> ' + radarChip(x.status === 'hold' ? ['On hold', '#7c3aed'] : x.status === 'aside' ? ['Set aside', '#6b7280'] : [x.status, '#6b7280']) + '<div class="field-hint">' + escapeHtml(x.note || '') + '</div></div>';
    }).join('') + '<div class="field-hint">Change any of these in Review (filter "Set aside" or "On hold").</div></div>';
    return html;
  }
  function bindPiracyRadar() {
    var p = state.piracy, r = p.radar;
    var rr = document.getElementById('radar-report');
    if (rr) rr.addEventListener('toggle', function () { r.reportOpen = rr.open; });
    var ro = document.getElementById('radar-outcome');
    if (ro) ro.addEventListener('change', function () { r.outcome = ro.value; r.reportLimit = 60; r.reportOpen = true; render(); });
    var rm = document.getElementById('radar-report-more');
    if (rm) rm.addEventListener('click', function () { r.reportLimit = (r.reportLimit || 60) + 100; render(); });
    var cm = document.getElementById('radar-changes-more');
    if (cm) cm.addEventListener('click', function () { r.changesLimit = (r.changesLimit || 30) + 100; render(); });
    document.querySelectorAll('.js-radar-pay').forEach(function (b) {
      b.addEventListener('click', function () {
        var x = (r.data.payments || [])[Number(b.getAttribute('data-i'))]; if (!x) return;
        pirOpenPicker([{ key: 'pay:' + String(x.value).toLowerCase(), kind: 'payment', label: x.value, note: (x.kind === 'upi' ? 'UPI' : x.kind) + ' seen in ' + (x.channels || []).map(function (c) { return c.link; }).slice(0, 3).join(', ') }]);
      });
    });
  }


  // ── Still up, Results, find previews, keyboard (2026-12-15) ───────────────
  function pirDaysBetween(a, b) { return a && b ? Math.round((Date.parse(b) - Date.parse(a)) / 86400000) : null; }
  function pirStillUpRows() { return state.piracy.rows.filter(function (r) { return r.status === 'up'; }); }
  // What the last "still up?" check said about who owns the username now.
  function pirIdBadge(r) {
    var n = r.check_note || '';
    if (r.status === 'moved') return ['Username reused', '#d97706', 'The username now belongs to a different channel: the pirate left it.'];
    if (/^Same channel/.test(n)) return ['Same channel', '#16a34a', 'Checked by its permanent Telegram ID.'];
    if (/Telegram ID recorded/.test(n)) return ['ID recorded', '#2563eb', 'Its Telegram ID is saved now; the next check compares it.'];
    if (/accounts have no public posts/.test(n)) return ['Account', '#6b7280', 'Accounts can only be checked by their page.'];
    if (/Not verified by Telegram ID/.test(n)) return ['Not verified', '#6b7280', 'No public post to read its Telegram ID from; only the title was compared.'];
    return ['Not checked by ID', '#6b7280', 'Press "Check by Telegram ID".'];
  }
  // Escalation steps for links still up (2026-12-17, "3" from the robustness
  // list). Each still-up link sits on one step, by how long ago it was
  // reported and how often:
  //   wait   reported under 3 days ago (Telegram has 72 hours)
  //   again  reported once, 3+ days ago: report it again
  //   gac    reported 2+ times and first reported 15+ days ago: report again
  //          copying dmca@ / abuse@ and appeal the notice to the GAC
  //   legal  first reported 30+ days ago, or reported 3+ times: a legal
  //          notice to the pirate (and a case pack)
  var PIR_UP_STEPS = [
    ['wait', 'Waiting for Telegram', 'Reported less than 3 days ago. Telegram has 72 hours to remove them; nothing to do yet.'],
    ['again', 'Report again', 'Reported once and still up after 3 days. Put them in a new notice that says they were reported before.'],
    ['gac', 'Escalate', 'Reported more than once and still up after 15 days. Report again with dmca@telegram.org and abuse@telegram.org copied, and appeal the open notice to the Grievance Appellate Committee (step 1 above).'],
    ['legal', 'Legal notice to the pirate', 'Still up a month after the first report, or reported 3+ times. Telegram is not acting: send the pirate a legal notice and keep the case pack ready.'],
  ];
  function pirUpStep(r, today) {
    var d = pirDaysBetween(r.last_reported_on, today), first = pirDaysBetween(r.first_reported_on || r.last_reported_on, today), t = r.times_reported || 1;
    if (d != null && d < 3) return 'wait';
    if ((first != null && first >= 30) || t >= 3) return 'legal';
    if (t >= 2 && first != null && first >= 15) return 'gac';
    return 'again';
  }
  function renderPirStillUp() {
    var p = state.piracy, u = p.up || (p.up = { sel: {} });
    var today = pirToday();
    var all = pirStillUpRows();
    var reused = p.rows.filter(function (r) { return r.status === 'moved'; });
    var groups = {}; PIR_UP_STEPS.forEach(function (x) { groups[x[0]] = []; });
    all.slice().sort(function (a, b) { return String(a.first_reported_on || a.last_reported_on).localeCompare(String(b.first_reported_on || b.last_reported_on)); })
      .forEach(function (r) { groups[pirUpStep(r, today)].push(r); });
    var nAct = groups.again.length + groups.gac.length + groups.legal.length;
    var nOpen = p.noticeTrackReady ? pirTrackedNotices().filter(function (n) { return pirNoticeState(n).open; }).length : 0;
    var auto = (pirB().auto || {}).recheck !== false;
    var html = pirPart(1, 'Notices with the Grievance Officer' + (nOpen ? ' <span class="nt-count">' + nOpen + '</span>' : ''),
        'They acknowledge within 24 hours and remove within 72 hours (15 days at most). Unresolved after that: escalate to the <a href="https://gac.gov.in" target="_blank" rel="noopener noreferrer">Grievance Appellate Committee</a> within 30 days.',
        renderPirGrievance()) +
      pirPart(2, 'Check which links are still up', all.length ? all.length + ' reported link' + (all.length === 1 ? ' looks' : 's look') + ' up.' + (auto ? ' They are also re-checked by themselves every morning.' : '') + ' The check compares each channel\'s permanent Telegram ID, so a username another channel took over is not re-reported.' : 'No reported link is still up.',
        all.length ? '<div class="rp-row">' +
          '<button type="button" class="btn' + (auto ? '' : ' btn-primary') + '" id="pir-up-verify"' + (u.running ? ' disabled' : '') + '>' + (u.running ? 'Checking ' + u.done + ' of ' + u.total + '…' : 'Check all ' + all.length + ' now') + '</button>' +
        '</div>' + (u.result ? '<div class="msg msg-ok" style="margin-top:10px;">' + escapeHtml(u.result) + '</div>' : '') : '', !all.length) +
      pirPart(3, 'Next step for each link still up', nAct ? nAct + ' link' + (nAct === 1 ? ' needs' : 's need') + ' action. Each moves to the next step the longer it stays up.' : all.length ? 'All are still inside Telegram\'s 72 hours.' : '',
        all.length ? '<div class="up-steps">' + PIR_UP_STEPS.map(function (st, i) {
          var rows = groups[st[0]];
          if (!rows.length) return '';
          var open = u.open && u.open[st[0]] !== undefined ? u.open[st[0]] : st[0] !== 'wait';
          var btn = st[0] === 'wait' ? '' : st[0] === 'legal'
            ? '<button type="button" class="btn btn-small btn-primary js-up-step" data-step="legal">Write a legal notice for ' + (rows.length === 1 ? 'it' : 'these ' + rows.length) + '</button>'
            : '<button type="button" class="btn btn-small btn-primary js-up-step" data-step="' + st[0] + '">Report ' + (rows.length === 1 ? 'it' : 'these ' + rows.length) + ' again</button>' +
              (st[0] === 'gac' ? '<a class="btn btn-small" href="https://gac.gov.in" target="_blank" rel="noopener noreferrer">Appeal at gac.gov.in</a>' : '');
          return '<section class="up-step up-step-' + st[0] + '"><button type="button" class="up-step-head js-up-fold" data-step="' + st[0] + '" aria-expanded="' + open + '">' +
              '<span class="up-step-n">' + (i + 1) + '</span><span class="up-step-t">' + escapeHtml(st[1]) + '</span><span class="nt-count">' + rows.length + '</span><span class="up-step-caret" aria-hidden="true">' + (open ? '▾' : '▸') + '</span></button>' +
            (open ? '<div class="up-step-body"><div class="field-hint">' + escapeHtml(st[2]) + '</div>' + (btn ? '<div class="rp-row up-step-btns">' + btn + '</div>' : '') +
              '<ul class="lk-list up-list">' + rows.map(function (r) {
                var b = pirIdBadge(r), upd = pirDaysBetween(r.first_reported_on || r.last_reported_on, today);
                return '<li class="lk"><div class="up-row">' +
                  '<span class="up-main"><a class="lk-name" href="' + escapeHtml(r.link) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(r.channel_name || r.link.replace('https://', '')) + '</a>' +
                    '<span class="lk-meta">' + escapeHtml(r.link.replace('https://', '')) + ' · ' + escapeHtml(({ channel: 'channel', message: 'message', invite: 'invite link', account: 'account' })[r.kind] || r.kind) + (r.times_reported > 1 ? ' · reported ' + r.times_reported + ' times' : '') + '</span></span>' +
                  '<span class="up-side"><span class="up-days"><b>' + (upd == null ? '?' : upd) + '</b> days up</span>' +
                  '<span class="ev-live" style="--c:' + b[1] + '" title="' + escapeHtml(b[2] + (r.check_note ? '. ' + r.check_note : '')) + '">' + escapeHtml(b[0]) + '</span></span>' +
                '</div></li>';
              }).join('') + '</ul></div>' : '') + '</section>';
        }).join('') + '</div>' : '<div class="field-hint">Nothing to report again.</div>', !nAct);
    if (reused.length) html += '<details class="pir-sig" style="margin-top:6px;"><summary>' + reused.length + ' username' + (reused.length === 1 ? '' : 's') + ' now used by a different channel</summary>' +
      '<div class="field-hint" style="margin:8px 0;">The pirate left these usernames and another channel took them. Nothing to re-report.</div>' +
      '<ul class="pir-up-list">' + reused.map(function (r) {
        return '<li><span class="pool-sel pool-sel-gap" aria-hidden="true"></span><div class="pir-up-main"><div class="pir-name">' + escapeHtml(r.channel_name || r.link.replace('https://', '')) + '</div><a href="' + escapeHtml(r.link) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(r.link.replace('https://', '')) + '</a>' +
          '<div class="field-hint">' + escapeHtml(r.check_note || '') + '</div></div></li>';
      }).join('') + '</ul></details>';
    html += '<details class="pir-sig" style="margin-top:6px;"><summary>Other ways to get them removed</summary><ul class="pir-reasons">' +
      '<li>Report the channel inside the Telegram app too (the channel menu, then Report).</li>' +
      '<li>Files on Google Drive, Mega, Dropbox and other sites: use that site\'s own copyright form (cloud links are under Review > New finds).</li>' +
      '<li>A pirate that keeps coming back: put it in a network under Find > Pirate groups and build a case pack for a lawyer or the police.</li></ul></details>';
    return html;
  }
  function bindPirStillUp() {
    var p = state.piracy, u = p.up;
    document.querySelectorAll('.js-up-fold').forEach(function (b) {
      b.addEventListener('click', function () { (u.open = u.open || {})[b.getAttribute('data-step')] = b.getAttribute('aria-expanded') !== 'true'; render(); });
    });
    var stepRows = function (step) { var today = pirToday(); return pirStillUpRows().filter(function (r) { return pirUpStep(r, today) === step; }); };
    var on = function (id, fn) { var el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
    document.querySelectorAll('.js-up-step').forEach(function (b) {
      b.addEventListener('click', function () {
        var step = b.getAttribute('data-step'), rows = stepRows(step);
        if (step === 'legal') { pirLegalFor(rows.map(function (r) { return r.link; })); return; }
        var nAcc = rows.filter(function (r) { return r.kind === 'account'; }).length;
        rows = rows.filter(function (r) { return r.kind !== 'account'; });
        if (!rows.length) { p.msg = 'These are personal accounts: Telegram doesn\'t take notices for accounts. Report each one inside the Telegram app (open it, the menu, then Report).'; render(); return; }
        var secs = rows.map(function (r) {
          var sec = pirNewSection();
          sec.name = r.channel_name || '';
          if (r.kind === 'message' || /^https:\/\/t\.me\/c\/\d+\/\d+$/.test(r.link)) { sec.scope = 'messages'; sec.messages = r.link; sec.link = r.link.replace(/\/\d+$/, ''); }
          else { sec.link = r.link; sec.scope = r.scope === 'suspected' ? 'suspected' : 'whole'; }
          if (r.subscribers) sec.subs = String(r.subscribers);
          return sec;
        });
        var blank = p.draft.sections.length === 1 && !p.draft.sections[0].link && !p.draft.sections[0].messages;
        p.draft.sections = blank ? secs : p.draft.sections.concat(secs);
        pirSaveDraft();
        p.sub = 'notice'; p.noticeMode = 'takedown';
        p.msg = rows.length + ' still-up link' + (rows.length === 1 ? '' : 's') + ' added to the notice. Say that they were reported before and are still up.' +
          (step === 'gac' ? ' Also copy dmca@telegram.org and abuse@telegram.org on this email, and appeal the earlier notice at gac.gov.in.' : '') +
          (nAcc ? ' ' + nAcc + ' personal account' + (nAcc === 1 ? ' was' : 's were') + ' left out: report ' + (nAcc === 1 ? 'it' : 'them') + ' inside the Telegram app.' : '');
        render(); window.scrollTo(0, 0);
      });
    });
    on('pir-up-verify', function () {
      var ids = pirStillUpRows().filter(function (r) { return tgOk(r.link); }).map(function (r) { return r.id; });
      if (!ids.length) return;
      u.running = true; u.done = 0; u.total = ids.length; u.result = null; render();
      var tally = {};
      var next = function (i) {
        if (i >= ids.length) {
          u.running = false;
          u.result = 'Checked ' + u.done + ': ' + [['same', 'same channel'], ['reused', 'username reused'], ['recorded', 'ID recorded'], ['unverified', 'not verifiable'], ['removed', 'removed'], ['error', 'no answer']].filter(function (x) { return tally[x[0]]; }).map(function (x) { return tally[x[0]] + ' ' + x[1]; }).join(', ') + '.';
          render(); return;
        }
        var batch = ids.slice(i, i + 10);
        api('/team-piracy', { method: 'POST', body: JSON.stringify({ action: 'verify', ids: batch }) }).then(function (r) {
          (r.results || []).forEach(function (x) {
            var row = p.rows.filter(function (y) { return y.id === x.id; })[0];
            var key = x.status === 'removed' ? 'removed' : x.verdict;
            tally[key] = (tally[key] || 0) + 1;
            if (row && x.verdict !== 'error') { row.status = x.status; row.check_note = x.note; row.checked_at = new Date().toISOString(); if (x.status === 'removed' && !row.removed_on) row.removed_on = pirToday(); }
          });
          u.done += batch.length; render(); next(i + 10);
        }).catch(function (err) { u.running = false; p.error = err.message; render(); });
      };
      next(0);
    });
    function tgOk(link) { return /^https:\/\/t\.me\/(?!\+|joinchat)/.test(link); }
  }

  function renderPirResults() {
    var p = state.piracy, rows = p.rows, today = pirToday();
    if (!rows.length) return '<div class="field-hint">No takedowns logged yet.</div>';
    var c = { removed: 0, up: 0, moved: 0, unchecked: 0, reported: 0 };
    rows.forEach(function (r) { c[r.status] = (c[r.status] || 0) + 1; });
    var decided = c.removed + c.up;
    var rate = decided ? Math.round(c.removed / decided * 100) : null;
    var days = rows.filter(function (r) { return r.status === 'removed' && r.removed_on; }).map(function (r) { return pirDaysBetween(r.first_reported_on || r.last_reported_on, r.removed_on); }).filter(function (d) { return d != null && d >= 0; }).sort(function (a, b) { return a - b; });
    var median = days.length ? days[Math.floor(days.length / 2)] : null;
    var buckets = [['Within 3 days', 0, 3], ['4 to 7 days', 4, 7], ['8 to 14 days', 8, 14], ['15 to 30 days', 15, 30], ['Over 30 days', 31, 1e9]].map(function (b) { return [b[0], days.filter(function (d) { return d >= b[1] && d <= b[2]; }).length]; });
    var maxB = Math.max.apply(null, buckets.map(function (b) { return b[1]; }).concat([1]));
    var kinds = [['channel', 'Whole channels'], ['message', 'Single posts'], ['invite', 'Invite links'], ['account', 'Accounts'], ['private', 'Private']];
    var byKind = kinds.map(function (k) {
      var rs = rows.filter(function (r) { return r.kind === k[0]; });
      var rm = rs.filter(function (r) { return r.status === 'removed'; }).length, upN = rs.filter(function (r) { return r.status === 'up'; }).length;
      var ds = rs.filter(function (r) { return r.status === 'removed' && r.removed_on; }).map(function (r) { return pirDaysBetween(r.first_reported_on || r.last_reported_on, r.removed_on); }).filter(function (d) { return d != null && d >= 0; }).sort(function (a, b) { return a - b; });
      return { label: k[1], n: rs.length, removed: rm, up: upN, rate: rm + upN ? Math.round(rm / (rm + upN) * 100) : null, median: ds.length ? ds[Math.floor(ds.length / 2)] : null };
    }).filter(function (k) { return k.n; });
    var months = {};
    rows.forEach(function (r) { var m = String(r.first_reported_on || r.last_reported_on || '').slice(0, 7); if (!m) return; months[m] = months[m] || { n: 0, removed: 0 }; months[m].n++; if (r.status === 'removed') months[m].removed++; });
    var mKeys = Object.keys(months).sort();
    var maxM = Math.max.apply(null, mKeys.map(function (k) { return months[k].n; }).concat([1]));
    var longest = pirStillUpRows().slice().sort(function (a, b) { return String(a.first_reported_on || a.last_reported_on).localeCompare(String(b.first_reported_on || b.last_reported_on)); }).slice(0, 5);
    var cameBack = (p.families || []).filter(function (f) { return f.came_back; }).length;
    var again = rows.filter(function (r) { return r.times_reported > 1; });
    var mName = function (k) { return new Date(k + '-01T00:00:00Z').toLocaleDateString('en-IN', { timeZone: 'UTC', month: 'short', year: 'numeric' }); };
    return pirHead('Results', (rate == null ? 'No checked links yet.' : '<b>' + rate + '%</b> of checked links were removed') + (median == null ? '' : ', usually within <b>' + median + ' day' + (median === 1 ? '' : 's') + '</b>') + '. ' + c.removed + ' removed, ' + c.up + ' still up' + (cameBack ? ', ' + cameBack + ' pirate' + (cameBack === 1 ? '' : 's') + ' came back' : '') + '.') +
      '<div class="field-hint" style="margin:8px 0 0;">Removal time counts from the first report to the first check that found the link gone, so it is an upper bound: checks only run when you press them. ' + c.unchecked + ' private links can\'t be checked from outside and ' + (c.moved || 0) + ' usernames were taken by other channels; they are left out of the rate.</div>' +
      '<div class="pir-res-grid">' +
        '<div class="pir-res-box"><h4 class="pir-group">How long removals took</h4>' + buckets.map(function (b) {
          return '<div class="pir-bar-row"><span>' + b[0] + '</span><div class="pir-bar"><i style="width:' + Math.round(b[1] / maxB * 100) + '%"></i></div><b>' + b[1] + '</b></div>';
        }).join('') + '</div>' +
        '<div class="pir-res-box"><h4 class="pir-group">Reported per month</h4>' + mKeys.map(function (k) {
          var m = months[k];
          return '<div class="pir-bar-row"><span>' + escapeHtml(mName(k)) + '</span><div class="pir-bar"><i style="width:' + Math.round(m.n / maxM * 100) + '%"></i><i class="ok" style="width:' + Math.round(m.removed / maxM * 100) + '%"></i></div><b>' + m.removed + '/' + m.n + '</b></div>';
        }).join('') + '<div class="field-hint">Green: removed so far, out of all reported that month.</div></div>' +
      '</div>' +
      '<h4 class="pir-group">What works best</h4>' +
      '<div class="students-table-wrap"><table class="students-table pir-table"><thead><tr><th>Reported as</th><th>Links</th><th>Removed</th><th>Still up</th><th>Removal rate</th><th>Typical days</th></tr></thead><tbody>' +
        byKind.map(function (k) { return '<tr><td>' + k.label + '</td><td>' + k.n + '</td><td>' + k.removed + '</td><td>' + k.up + '</td><td>' + (k.rate == null ? '–' : k.rate + '%') + '</td><td>' + (k.median == null ? '–' : k.median) + '</td></tr>'; }).join('') +
      '</tbody></table></div>' +
      (longest.length ? '<h4 class="pir-group">Up the longest</h4><ul class="pir-reasons">' + longest.map(function (r) {
        return '<li><a href="' + escapeHtml(r.link) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(r.channel_name || r.link.replace('https://', '')) + '</a> · ' + pirDaysBetween(r.first_reported_on || r.last_reported_on, today) + ' days since first report' + (r.times_reported > 1 ? ', reported ' + r.times_reported + ' times' : '') + '</li>';
      }).join('') + '</ul><button type="button" class="btn btn-small" data-pirgo="stillup">Open Still up ›</button>' : '') +
      '<div class="field-hint" style="margin-top:14px;">' + again.length + ' link' + (again.length === 1 ? ' was' : 's were') + ' reported more than once; ' + again.filter(function (r) { return r.status === 'removed'; }).length + ' of those are now removed.</div>' +
      renderPirRequests();
  }
  // Students asking for our courses in pirate groups (2026-12-15): counts only.
  // Notices > Sent (2026-12-15): the notice register. One line per notice
  // with its ID, where it went and how many links it named; open one to see
  // the links and their case IDs and current status.
  // Grievance follow-up (2026-12-16). In India the notice goes to the
  // platform's Grievance Officer (IT Rules 2021): they acknowledge within
  // 24 hours, act on a removal request within 72 hours (15 days at most),
  // and an unresolved complaint can be taken to the Grievance Appellate
  // Committee (gac.gov.in) within 30 days.
  function pirAddDays(d, n) { return new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10); }
  function pirNoticeState(n) {
    var today = pirToday(), sent = n.sent_on;
    var ackDue = pirAddDays(sent, 1), rmDue = pirAddDays(sent, 3), lastDue = pirAddDays(sent, 15);
    var gacBy = pirAddDays(n.outcome === 'refused' && n.done_on ? n.done_on : lastDue, 30);
    var st = { ackDue: ackDue, rmDue: rmDue, lastDue: lastDue, gacBy: gacBy, open: !n.done_on, late: false };
    if (n.done_on) {
      st.key = 'done';
      st.chip = n.outcome === 'refused' ? 'Refused' : n.outcome === 'partly' ? 'Partly removed' : 'Removed';
      st.text = (n.outcome === 'refused' ? 'They refused on ' : n.outcome === 'partly' ? 'They removed some on ' : 'They confirmed removal on ') + pirFmtDate(n.done_on) + '.' +
        (n.outcome !== 'removed' && !n.escalated_on && today <= gacBy ? ' You can escalate to the Grievance Appellate Committee until ' + pirFmtDate(gacBy) + '.' : '') +
        (n.escalated_on ? ' Escalated to the GAC on ' + pirFmtDate(n.escalated_on) + '.' : '');
      st.open = n.outcome !== 'removed' && !n.escalated_on && today <= gacBy;
      return st;
    }
    if (n.escalated_on) { st.key = 'escalated'; st.chip = 'With the GAC'; st.text = 'Escalated to the Grievance Appellate Committee on ' + pirFmtDate(n.escalated_on) + '. Waiting for their decision.'; return st; }
    if (today > lastDue) { st.key = 'gac'; st.late = true; st.chip = 'Overdue'; st.text = 'No resolution in 15 days. Escalate to the Grievance Appellate Committee by ' + pirFmtDate(gacBy) + '.'; return st; }
    if (!n.ack_on) {
      st.key = 'ack'; st.late = today > ackDue; st.chip = st.late ? 'No acknowledgement' : 'Sent';
      st.text = st.late ? 'They should have acknowledged by ' + pirFmtDate(ackDue) + '. Send a reminder, or mark it if they did.' : 'Waiting for their acknowledgement, due by ' + pirFmtDate(ackDue) + '.';
      return st;
    }
    st.key = 'rm'; st.late = today > rmDue; st.chip = st.late ? 'Removal late' : 'Acknowledged';
    st.text = 'Acknowledged ' + pirFmtDate(n.ack_on) + (n.ack_ref ? ' (their ref ' + n.ack_ref + ')' : '') + '. ' +
      (st.late ? 'Removal was due by ' + pirFmtDate(rmDue) + '; the rules allow up to ' + pirFmtDate(lastDue) + '.' : 'Removal due by ' + pirFmtDate(rmDue) + '.');
    return st;
  }
  function pirTrackedNotices() {
    var p = state.piracy;
    return (p.notices || []).filter(function (n) { return n.source !== 'backfill' || n.ack_on || n.done_on || n.escalated_on; });
  }
  function renderNoticeTrack(n) {
    var p = state.piracy, st = pirNoticeState(n), f = p.nf && p.nf.id === n.id ? p.nf : null;
    if (!p.noticeTrackReady) return '';
    var btn = function (step, label, primary, outcome) {
      return '<button type="button" class="btn btn-small' + (primary ? ' btn-primary' : '') + '" data-nt="' + step + '" data-nid="' + escapeHtml(n.id) + '"' + (outcome ? ' data-out="' + outcome + '"' : '') + '>' + label + '</button>';
    };
    var main = '', more = [];
    if (st.key === 'ack') { main = btn('ack', 'They acknowledged', true); more = [btn('done', 'They removed them', false, 'removed'), btn('done', 'They refused', false, 'refused')]; }
    else if (st.key === 'rm') { main = btn('done', 'They confirmed removal', true, 'removed'); more = [btn('done', 'Only some removed', false, 'partly'), btn('done', 'They refused', false, 'refused'), btn('escalated', 'I escalated to the GAC')]; }
    else if (st.key === 'gac') { main = btn('escalated', 'I escalated to the GAC', true); more = [btn('done', 'They removed them after all', false, 'removed'), btn('done', 'They refused', false, 'refused')]; }
    else if (st.key === 'escalated') { main = btn('done', 'Resolved: removed', true, 'removed'); more = [btn('done', 'Still refused', false, 'refused'), btn('undo_escalated', 'Undo escalation')]; }
    else if (st.key === 'done') { if (st.open) main = btn('escalated', 'I escalated to the GAC', false); more = [btn('undo_done', 'Undo')]; }
    if (n.ack_on && st.key !== 'ack') more.push(btn('undo_ack', 'Undo acknowledgement'));
    var form = '';
    if (f) {
      var what = f.step === 'ack' ? 'They acknowledged' : f.step === 'escalated' ? 'Escalated to the GAC' : f.outcome === 'refused' ? 'They refused' : f.outcome === 'partly' ? 'Only some removed' : 'They confirmed removal';
      form = '<div class="nt-form"><b>' + what + '</b>' +
        '<label>On <input type="date" id="nt-on" value="' + escapeHtml(f.on || pirToday()) + '" max="' + pirToday() + '"></label>' +
        (f.step === 'ack' ? '<label>Their reference or ticket number (if any) <input type="text" id="nt-ref" maxlength="200" value="' + escapeHtml(f.ref || '') + '"></label>' : '') +
        (f.step === 'escalated' ? '' : '<label>Paste their reply (optional, kept with the notice) <textarea id="nt-reply" rows="3" maxlength="4000">' + escapeHtml(f.reply || '') + '</textarea></label>') +
        (f.error ? '<div class="msg msg-error">' + escapeHtml(f.error) + '</div>' : '') +
        '<div class="nt-form-btns"><button type="button" class="btn btn-primary btn-small" id="nt-save"' + (f.saving ? ' disabled' : '') + '>' + (f.saving ? 'Saving…' : 'Save') + '</button><button type="button" class="btn btn-ghost btn-small" id="nt-cancel">Cancel</button></div></div>';
    }
    return '<div class="nt' + (st.late ? ' late' : '') + '"><div class="nt-text">' + escapeHtml(st.text) + '</div>' +
      (f ? form : '<div class="nt-btns">' + main + (more.length ? '<details class="nt-more"><summary>Other answer</summary><div>' + more.join('') + '</div></details>' : '') + '</div>') +
      (n.reply ? '<details class="nt-reply"><summary>Their reply' + (n.reply_on ? ', ' + escapeHtml(pirFmtDate(n.reply_on)) : '') + '</summary><pre>' + escapeHtml(n.reply) + '</pre></details>' : '') + '</div>';
  }
  function renderPirGrievance() {
    var p = state.piracy;
    if (!p.noticesReady) return '';
    if (!p.noticeTrackReady) return '<div class="field-hint">To follow each notice with the Grievance Officer (acknowledged, removed, escalated), run the grievance follow-up SQL at the end of supabase/schema.sql.</div>';
    var byId = {}; p.rows.forEach(function (r) { byId[r.id] = r; });
    var open = pirTrackedNotices().filter(function (n) { return pirNoticeState(n).open; });
    if (!open.length) return '<div class="field-hint">No notice is waiting on Telegram. A notice shows here once you mark it sent.</div>';
    return '<ul class="nt-list">' + open.map(function (n) {
        var st = pirNoticeState(n), reps = (n.report_ids || []).map(function (id) { return byId[id]; }).filter(Boolean);
        var removed = reps.filter(function (r) { return r.status === 'removed'; }).length;
        return '<li><div class="nt-head"><b>' + escapeHtml(n.ref || '(no ID)') + '</b><span class="nt-chip' + (st.late ? ' late' : '') + '">' + escapeHtml(st.chip) + '</span>' +
          '<span class="field-hint">Sent ' + escapeHtml(pirFmtDate(n.sent_on)) + ' · ' + (n.links || []).length + ' link' + ((n.links || []).length === 1 ? '' : 's') + (reps.length ? ' · ' + removed + ' down now' : '') + '</span></div>' +
          renderNoticeTrack(n) + '</li>';
      }).join('') + '</ul>';
  }

  function bindNoticeTrack() {
    var p = state.piracy;
    document.querySelectorAll('[data-nt]').forEach(function (b) {
      b.addEventListener('click', function () {
        var step = b.getAttribute('data-nt'), id = b.getAttribute('data-nid');
        if (/^undo_/.test(step)) return pirNoticeSave({ id: id, step: step });
        p.nf = { id: id, step: step, outcome: b.getAttribute('data-out') || null, on: pirToday() };
        if (p.sub === 'sent') p.sentOpen = id;
        render();
      });
    });
    var save = document.getElementById('nt-save');
    if (save) save.addEventListener('click', function () {
      var f = p.nf, on = document.getElementById('nt-on'), ref = document.getElementById('nt-ref'), reply = document.getElementById('nt-reply');
      f.on = on && on.value || pirToday(); f.ref = ref ? ref.value : ''; f.reply = reply ? reply.value : '';
      pirNoticeSave({ id: f.id, step: f.step, outcome: f.outcome, on: f.on, ack_ref: f.ref, reply: f.reply });
    });
    var cancel = document.getElementById('nt-cancel');
    if (cancel) cancel.addEventListener('click', function () { p.nf = null; render(); });
  }
  function pirNoticeSave(body) {
    var p = state.piracy;
    if (p.nf) { p.nf.saving = true; p.nf.error = null; render(); }
    api('/team-piracy', { method: 'PATCH', body: JSON.stringify(Object.assign({ notice: true }, body)) }).then(function (res) {
      var n = (p.notices || []).filter(function (x) { return x.id === body.id; })[0];
      if (n) Object.assign(n, res.patch || {});
      if (p.sub === 'sent') p.sentOpen = body.id;
      p.nf = null; render();
    }).catch(function (err) {
      if (p.nf) { p.nf.saving = false; p.nf.error = err.message; } else p.error = err.message;
      render();
    });
  }

  function renderPirSent() {
    var p = state.piracy;
    if (!p.noticesReady) return '<div class="field-hint">The notice register shows after the register SQL (end of supabase/schema.sql) is run. Every notice then gets an ID like ' + escapeHtml(String(pirB().name || 'TAAI').toUpperCase().replace(/[^A-Z0-9]/g, '') + '-N-20261216-1432-K7Q2') + ' (sent date and time, then a random part) and every link a case ID.</div>';
    var list = p.notices || [];
    if (!list.length) return '<div class="field-hint">No notices recorded yet. A notice is recorded when its links are added to the log.</div>';
    var byId = {}; p.rows.forEach(function (r) { byId[r.id] = r; });
    var q = (p.sentQ || '').toLowerCase();
    var shown = list.filter(function (n) { return !q || [n.ref, n.sent_to, n.subject, (n.links || []).join(' ')].join(' ').toLowerCase().indexOf(q) !== -1; });
    var srcLabel = { team: 'from /team', gmail: 'Gmail auto-log', backfill: 'from the old log' };
    var totalLinks = list.reduce(function (s, n) { return s + (n.links || []).length; }, 0);
    var waitingN = p.noticeTrackReady ? pirTrackedNotices().filter(function (n) { return pirNoticeState(n).open; }).length : 0;
    return pirHead('Notices sent', list.length + ' notice' + (list.length === 1 ? '' : 's') + ' sent, naming ' + totalLinks + ' link' + (totalLinks === 1 ? '' : 's') + ' in all.' + (waitingN ? ' ' + waitingN + ' still with the Grievance Officer.' : ''),
        waitingN ? '<button type="button" class="btn btn-primary" data-pirtab="stillup">Follow up</button>' : '') +
      '<div class="chal-toolbar" style="margin-bottom:10px;"><input type="search" id="pir-sent-q" placeholder="Search notice ID, recipient or link" value="' + escapeHtml(p.sentQ || '') + '"></div>' +
      '<div class="pir-sent-list">' + shown.slice(0, p.sentLimit || 50).map(function (n) {
        var reps = (n.report_ids || []).map(function (id) { return byId[id]; }).filter(Boolean);
        var removed = reps.filter(function (r) { return r.status === 'removed'; }).length;
        return '<details class="pir-sent"' + (p.nf && p.nf.id === n.id || p.sentOpen === n.id ? ' open' : '') + '><summary><b>' + escapeHtml(n.ref || '(no ID)') + '</b> <span>' + escapeHtml(pirFmtDate(n.sent_on)) + '</span> <span>' + escapeHtml(PIR_PLATFORM[n.platform] || n.platform || '') + '</span>' +
          '<span class="field-hint">' + (n.links || []).length + ' link' + ((n.links || []).length === 1 ? '' : 's') + (reps.length ? ', ' + removed + ' removed' : '') + '</span>' +
          (p.noticeTrackReady && (n.source !== 'backfill' || n.ack_on || n.done_on || n.escalated_on) ? '<span class="nt-chip' + (pirNoticeState(n).late ? ' late' : '') + '">' + escapeHtml(pirNoticeState(n).chip) + '</span>' : '') + '</summary>' +
          '<div class="pir-sent-body"><div class="field-hint">' + (n.sent_to ? 'To ' + escapeHtml(n.sent_to) + ' · ' : '') + escapeHtml(n.subject || '') + ' · ' + escapeHtml(srcLabel[n.source] || n.source || '') + (n.created_by && n.source === 'team' ? ' by ' + escapeHtml(n.created_by) : '') + '</div>' +
          (n.source !== 'backfill' || n.ack_on || n.done_on || n.escalated_on ? renderNoticeTrack(n) : '') +
          '<ul class="pir-sent-links">' + (reps.length ? reps.map(function (r) {
            return '<li><code>' + escapeHtml(r.ref || '') + '</code> <a href="' + escapeHtml(r.link) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(r.channel_name || r.link) + '</a> <span class="pir-st pir-st-' + escapeHtml(r.status || '') + '">' + escapeHtml(r.status || '') + '</span></li>';
          }).join('') : (n.links || []).map(function (l) { return '<li><a href="' + escapeHtml(l) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(l) + '</a></li>'; }).join('')) + '</ul></div></details>';
      }).join('') + '</div>' +
      (shown.length > (p.sentLimit || 50) ? '<button type="button" class="btn btn-ghost" id="pir-sent-more">Show more</button>' : '');
  }

  function renderPirRequests() {
    var p = state.piracy, head = '<h4 class="pir-group">Asked for in pirate groups</h4>';
    if (!p.requestsReady) return head + '<div class="field-hint">Shows after the piracy_requests SQL (end of supabase/schema.sql) is run and the next scan. Counts students asking for ' + escapeHtml(pirB().name) + '\'s courses, without names.</div>';
    var days = p.reqDays || 30, since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
    var rows = (p.requests || []).filter(function (r) { return r.day >= since; });
    var pick = '<select id="pir-req-days" aria-label="Period">' + [[30, 'last 30 days'], [90, 'last 90 days']].map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === days ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select>';
    if (!rows.length) return head + '<div class="field-hint">No requests seen in the ' + (days === 30 ? 'last 30 days' : 'last 90 days') + '. ' + pick + '</div>';
    var byCourse = {}, byGroup = {};
    rows.forEach(function (r) {
      var c = byCourse[r.course] || (byCourse[r.course] = { n: 0, g: {} }); c.n++; c.g[r.channel_key] = 1;
      var g = byGroup[r.channel_key] || (byGroup[r.channel_key] = { n: 0, title: r.channel_title || r.channel_key }); g.n++;
    });
    var cs = Object.keys(byCourse).sort(function (a, b) { return byCourse[b].n - byCourse[a].n; });
    var gs = Object.keys(byGroup).sort(function (a, b) { return byGroup[b].n - byGroup[a].n; }).slice(0, 5);
    var max = byCourse[cs[0]].n;
    var cap = function (t) { return t === 'course not named' ? 'Course not named' : t.replace(/\b\w/g, function (x) { return x.toUpperCase(); }); };
    return head + '<div class="field-hint" style="margin-bottom:8px;">' + rows.length + ' request' + (rows.length === 1 ? '' : 's') + ' from students in ' + Object.keys(byGroup).length + ' group' + (Object.keys(byGroup).length === 1 ? '' : 's') + ', ' + pick + '. Only counts are kept, never who asked, so these people are never treated as pirates.</div>' +
      '<div class="pir-res-grid"><div class="pir-res-box">' + cs.map(function (k) {
        return '<div class="pir-bar-row"><span>' + escapeHtml(cap(k)) + '</span><div class="pir-bar"><i style="width:' + Math.round(byCourse[k].n / max * 100) + '%"></i></div><b>' + byCourse[k].n + '</b></div>';
      }).join('') + '</div>' +
      '<div class="pir-res-box"><div class="field-hint" style="margin-bottom:6px;">Where students ask most (pirates sell where students ask)</div><ul class="pir-reasons">' + gs.map(function (k) { return '<li>' + escapeHtml(byGroup[k].title) + ': ' + byGroup[k].n + '</li>'; }).join('') + '</ul></div></div>';
  }

  // Inline channel preview on a find (Telegram's public page, via team-piracy 'preview').
  function renderPirPreview(c) {
    var p = state.piracy, v = (p.previews || {})[c.id];
    if (!v) return '';
    if (v.loading) return '<div class="pir-prev field-hint">Loading the channel from Telegram…</div>';
    if (v.error) return '<div class="pir-prev"><div class="msg msg-error">' + escapeHtml(v.error) + '</div></div>';
    var d = v.data || {};
    if (d.gone) return '<div class="pir-prev field-hint">Telegram shows nothing at this username now: the channel was removed, or it changed its username.</div>';
    return '<div class="pir-prev"><div class="pir-prev-head"><b>' + escapeHtml(d.title || '') + '</b>' + (d.extra ? ' <span class="field-hint">' + escapeHtml(d.extra) + '</span>' : '') + '</div>' +
      (d.description ? '<div class="pir-prev-desc">' + escapeHtml(d.description.slice(0, 400)) + '</div>' : '') +
      (d.previewOn ? (d.posts.length ? '<ul class="pir-prev-posts">' + d.posts.map(function (x) {
        return '<li><div class="field-hint">' + (x.date ? escapeHtml(fmtIstDateTime(x.date)) : '') + (x.views ? ' · ' + escapeHtml(x.views) + ' views' : '') + (x.media ? ' · ' + x.media : '') +
          ' · <a href="' + escapeHtml(x.link) + '" target="_blank" rel="noopener noreferrer">open</a></div>' +
          (x.files.length ? '<div class="pir-prev-files">' + x.files.map(function (f) { return '<span>📄 ' + escapeHtml(f) + '</span>'; }).join('') + '</div>' : '') +
          (x.text ? '<div class="pir-prev-text">' + escapeHtml(x.text.length > 260 ? x.text.slice(0, 260) + '…' : x.text) + '</div>' : '') + '</li>';
      }).join('') + '</ul>' : '<div class="field-hint">No posts on the public page.</div>')
        : '<div class="field-hint">' + (d.kind === 'invite' ? 'Private invite link: only its join page can be seen from outside.' : 'This channel hides its posts from the web preview. Open it in Telegram to see them (o).') + '</div>') +
      '</div>';
  }
  function bindPirFoundExtras() {
    var p = state.piracy;
    p.previews = p.previews || {};
    document.querySelectorAll('.js-pir-preview').forEach(function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-id'), c = p.candidates.filter(function (x) { return x.id === id; })[0];
        if (!c) return;
        // In the list, a preview opens its row (the one-at-a-time view
        // preloads previews, so a closed row may already have one).
        var row = b.closest('.fr');
        if (row) { p.fopen = p.fopen || {}; p.menuOpen = {}; if (!p.fopen[id]) { p.fopen[id] = true; if (p.previews[id]) { render(); return; } } }
        if (p.previews[id] && !p.previews[id].loading) { delete p.previews[id]; render(); return; }
        p.previews[id] = { loading: true }; render();
        api('/team-piracy', { method: 'POST', body: JSON.stringify({ action: 'preview', link: c.link }) })
          .then(function (d) { p.previews[id] = { data: d }; render(); })
          .catch(function (err) { p.previews[id] = { error: err.message }; render(); });
      });
    });
    document.querySelectorAll('.js-pir-strong-draft').forEach(function (b) {
      b.addEventListener('click', function () {
        var held = pirHeld();
        var list = p.candidates.filter(function (c) { return c.status === 'new' && pirIsStrong(c) && !pirHeldWhy(c.link, held); });
        if (!list.length) return;
        pirStartTakedown(pirSectionsFor(list.map(memberFromCandidate)), pirFmtDate(pirToday()) + ' notice (' + list.length + ' channels)');
      });
    });
    if (!window.__pirKeys) {
      window.__pirKeys = true;
      document.addEventListener('keydown', function (e) {
        var p = state.piracy;
        if (state.tab !== 'piracy' || p.sub !== 'found' || e.metaKey || e.ctrlKey || e.altKey) return;
        var t = e.target, tag = t && t.tagName;
        if (t && (t.isContentEditable || tag === 'TEXTAREA' || tag === 'SELECT' || (tag === 'INPUT' && t.type !== 'checkbox'))) return;
        if (e.key === ' ' && (tag === 'INPUT' || tag === 'BUTTON' || tag === 'A')) return;
        if (document.getElementById('pir-modal')) return;
        var cards = Array.prototype.slice.call(document.querySelectorAll('.pir-found[data-id]'));
        if (!cards.length) return;
        var idx = -1;
        cards.forEach(function (c, i) { if (c.getAttribute('data-id') === p.kfocus) idx = i; });
        var focus = function (i) {
          p.kfocus = cards[i].getAttribute('data-id');
          cards.forEach(function (c, j) { c.classList.toggle('kfocus', j === i); });
          cards[i].scrollIntoView({ block: 'center' });
        };
        var k = e.key;
        if (k === 'j' || k === 'k') { e.preventDefault(); focus(idx < 0 ? 0 : Math.max(0, Math.min(cards.length - 1, idx + (k === 'j' ? 1 : -1)))); return; }
        if (idx < 0) return;
        var card = cards[idx];
        var press = function (sel, moveOn) {
          var b = card.querySelector(sel);
          if (!b || b.disabled) return;
          e.preventDefault();
          if (moveOn) { var nx = cards[idx + 1] || cards[idx - 1]; p.kfocus = nx ? nx.getAttribute('data-id') : null; }
          b.click();
        };
        if (k === 'p') press('.js-pir-preview');
        else if (k === 'o') { var a = card.querySelector('.pir-found-main a'); if (a) { e.preventDefault(); window.open(a.href, '_blank', 'noopener'); } }
        else if (k === 'd') press('.js-pir-found-draft');
        else if (k === 'l') press('.js-pir-cand[data-status="pending"]', true);
        else if (k === 'h') press('.js-pir-cand[data-status="hold"]', true);
        else if (k === 'x') press('.js-pir-found-status[data-status="dismissed"]', true);
        else if (k === 'n') press('.js-pir-addnet');
        else if (k === ' ') { var cb = card.querySelector('.js-pir-sel'); if (cb) { e.preventDefault(); cb.click(); } }
      });
    }
  }

  // Strong = the brand's own files or a sale post (shared by Found and the Today strip).
  function pirIsStrong(c) {
    var STRONG = [pirB().name ? 'Same file as a ' + pirB().name + ' file' : null, (pirB().lms_name || 'Learnyst') + ' file names', 'Sale or price post', 'Private invite link whose name mentions'].filter(Boolean);
    return (Array.isArray(c.reasons) ? c.reasons : []).some(function (r) { return STRONG.some(function (t) { return String(r).indexOf(t) === 0; }); });
  }
  // Scanner reasons name private invites and people by raw ids (invite:AbC.., user:123..):
  // say what they are instead, and count them (2026-12-15).
  function pirHuman(text) {
    var s = String(text), m = s.match(/^(.*?:\s)(.*)$/);
    if (m && /(^|,\s*)(invite:|user:\d)/.test(m[2])) {
      var named = [], inv = 0, acc = 0;
      m[2].split(/,\s*/).forEach(function (x) { if (/^invite:/.test(x)) inv++; else if (/^user:\d+$/.test(x)) acc++; else named.push(x); });
      if (inv) named.push(inv === 1 ? 'a private invite link' : inv + ' private invite links');
      if (acc) named.push(acc === 1 ? 'an account' : acc + ' accounts');
      return m[1] + named.join(', ');
    }
    return s.replace(/\binvite:[\w-]+/g, 'a private invite link').replace(/\buser:\d+/g, 'an account');
  }
  // Chips on a find: strong reasons first, repeats of one kind folded ("Same file as a TAAI
  // file seen before (x.pdf)" x9 -> one chip with x9), at most n.
  function pirTopReasons(reasons, n) {
    var strong = function (r) { return pirIsStrong({ reasons: [r] }); };
    var groups = [], byKey = {};
    reasons.forEach(function (r) {
      var t = pirHuman(r), key = t.replace(/\s*\(.*$/, '');
      if (byKey[key]) { byKey[key].n++; return; }
      byKey[key] = { key: key, text: t, n: 1, strong: strong(r) };
      groups.push(byKey[key]);
    });
    return groups.map(function (g, i) { return { g: g, i: i }; })
      .sort(function (a, b) { return (b.g.strong - a.g.strong) || a.i - b.i; })
      .slice(0, n).map(function (x) { return x.g.n > 1 ? x.g.key + ' ×' + x.g.n : x.g.text; });
  }
  // "Today" strip at the top of Piracy (2026-12-15): what needs doing, each item opens its list.
  function renderPirToday() {
    var p = state.piracy;
    if (!p.loaded) return '';
    var up = p.rows.filter(function (r) { return r.status === 'up'; }).length;
    var cameBack = (p.families || []).filter(function (f) { return f.came_back; }).length;
    var parked = p.candidates.filter(function (c) { return c.status === 'pending' || c.status === 'hold'; }).length;
    var lastRun = (p.runs || []).reduce(function (a, r) { return r.ran_at && (!a || r.ran_at > a) ? r.ran_at : a; }, null);
    var lastCheck = pirLastChecked(p.rows);
    var items = [
      ['stillup', up + ' reported link' + (up === 1 ? '' : 's') + ' still up', up > 0],
    ];
    var savedN = ((p.pool && p.pool.drafts) || []).filter(function (d) { return d.status === 'draft'; }).length;
    if (cameBack) items.push(['log:families', cameBack + ' came back after removal', true]);
    if (parked) items.push(['pool', parked + ' parked to act on', true]);
    if (savedN) items.push(['drafts', savedN + ' saved notice' + (savedN === 1 ? '' : 's') + ' not sent', true]);
    return '<div class="pir-today"><div class="pir-today-items">' + items.map(function (x) {
      return '<button type="button" class="pir-today-item' + (x[2] ? ' hot' : '') + '" data-pirgo="' + x[0] + '">' + escapeHtml(x[1]) + ' ›</button>';
    }).join('') + '</div>' +
      renderPirScanCtl() +
      '<div class="pir-today-meta" title="Scans and checks run only when you start them.">Last scan ' + (lastRun ? (function (d) { return d < 1 ? 'today' : d === 1 ? 'yesterday' : d + ' days ago'; })(Math.floor((Date.now() - Date.parse(lastRun)) / 86400000)) : 'never') +
      ' · links checked ' + (lastCheck ? escapeHtml(pirFmtDate(new Date(lastCheck).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }))) : 'never') + '</div></div>';
  }
  // "Run a scan" (2026-12-15): starts the scanner on GitHub through team-piracy-scan.js.
  function renderPirScanCtl() {
    var p = state.piracy, sc = p.scan || {};
    if (!sc.loaded) return '';
    var d = sc.data || {}, run = (d.runs || [])[0], active = run && run.status !== 'completed';
    var state_ = '';
    if (active) state_ = 'Scan ' + (run.status === 'queued' ? 'queued' : 'running') + ' on GitHub since ' + escapeHtml(fmtIstDateTime(run.created_at)) + '. New finds show here when it ends (20 to 45 min).';
    else if (d.lock) state_ = 'A scan is running on ' + escapeHtml(d.lock.by) + ' since ' + escapeHtml(fmtIstDateTime(d.lock.at)) + '.';
    else if (run && run.event === 'workflow_dispatch') {
      var scanned = d.lastScan && d.lastScan.ran_at && Date.parse(d.lastScan.ran_at) >= Date.parse(run.created_at);
      state_ = run.conclusion !== 'success' ? 'The last scan on GitHub ' + escapeHtml(run.conclusion || 'stopped') + '.'
        : scanned ? 'The last scan on GitHub finished ' + escapeHtml(fmtIstDateTime(run.updated_at)) + ' with ' + d.lastScan.candidates + ' finds.'
        : 'The last GitHub run ended without scanning: its Telegram secrets (TG_SESSION etc.) are not set up on GitHub yet.';
    }
    // Always visible (2026-12-16, "i don't find any scan for pirated content
    // manual button"): when the GitHub connection isn't set up, the button
    // opens the steps instead of hiding.
    var btn = '<button type="button" class="btn btn-primary" id="pir-scan-run"' + (d.configured && (active || d.lock || sc.starting) ? ' disabled' : '') + ' aria-expanded="' + !!sc.help + '">' +
      (sc.starting ? 'Starting…' : active ? 'Scan running…' : 'Scan for pirated content') + '</button>';
    var help = !d.configured && sc.help ? '<div class="pir-scan-help">' +
      '<b>This button isn\'t connected to the scanner yet.</b> Until it is, run a scan on the Mac:' +
      '<ol><li>Open the <code>piracy-scanner</code> folder in the TAAI project.</li><li>Double-click <code>run-scanner.command</code>. It takes 20 to 45 minutes.</li><li>When it says "Done", come back here: new finds show under Review.</li></ol>' +
      '<details class="pir-sig"><summary>Connect this button (one time, for whoever manages GitHub and Netlify)</summary><ol>' +
        '<li>On GitHub, make a fine-grained token for the taai2025/TAAI repository with "Actions: Read and write".</li>' +
        '<li>In Netlify > Site configuration > Environment variables, add it as <code>GITHUB_SCAN_TOKEN</code>, then redeploy.</li>' +
        '<li>In GitHub > the repository > Settings > Secrets and variables > Actions, add the scanner\'s Telegram login: <code>TG_API_ID</code>, <code>TG_API_HASH</code>, <code>TG_SESSION</code>, plus <code>SUPABASE_URL</code>, <code>SUPABASE_SERVICE_KEY</code> and <code>ANTHROPIC_API_KEY</code> (see piracy-scanner/README.md).</li>' +
        '<li>After that this button starts a scan on GitHub, and the page shows when it is running and when it ends.</li></ol></details></div>' : '';
    return '<div class="pir-scan">' + btn +
      (state_ ? '<span class="field-hint">' + state_ + (run && run.url && (active || run.event === 'workflow_dispatch') ? ' <a href="' + escapeHtml(run.url) + '" target="_blank" rel="noopener noreferrer">GitHub ›</a>' : '') + '</span>' : '') +
      (sc.error ? '<span class="msg msg-error">' + escapeHtml(sc.error) + '</span>' : '') + (d.ghError ? '<span class="field-hint">' + escapeHtml(d.ghError) + '</span>' : '') + '</div>' + help;
  }
  function loadPirScan() {
    var p = state.piracy, sc = p.scan || (p.scan = {});
    sc.loading = true;
    return api('/team-piracy-scan').then(function (d) {
      var wasActive = sc.data && (sc.data.runs || [])[0] && sc.data.runs[0].status !== 'completed';
      var nowActive = (d.runs || [])[0] && d.runs[0].status !== 'completed';
      sc.data = d; sc.loaded = true; sc.loading = false;
      if (wasActive && !nowActive) loadPiracy(); else if (state.tab === 'piracy') render();
      clearTimeout(sc.timer);
      if (nowActive || d.lock) sc.timer = setTimeout(function () { if (state.tab === 'piracy' && !document.hidden) loadPirScan(); else sc.loaded = false; }, 30000);
    }).catch(function (err) { sc.loading = false; sc.loaded = true; sc.data = { configured: false }; sc.error = err.message; if (state.tab === 'piracy') render(); });
  }

  // ── New finds, one at a time (2026-12-15, "too many buttons") ──────────
  // One find, what Telegram shows for it, one question and three answers.
  // "Yes" parks it as piracy (status pending) in a "Ready to report" tray;
  // one button drafts a single notice for the whole tray.
  function pirReviewQueue() {
    var p = state.piracy, skip = p.revSkip || {};
    var all = p.candidates.filter(function (c) { return c.status === 'new'; })
      .map(function (c, i) { return { c: c, i: i, s: pirIsStrong(c) }; })
      .sort(function (a, b) { return (b.s - a.s) || a.i - b.i; }).map(function (x) { return x.c; });
    return { all: all, todo: all.filter(function (c) { return !skip[c.id]; }), skipped: all.filter(function (c) { return skip[c.id]; }) };
  }
  function pirReviewCurrent() {
    var p = state.piracy, q = pirReviewQueue();
    return q.todo.filter(function (x) { return x.id === p.revId; })[0] || q.todo[0] || null;
  }
  function renderPirReview(tail) {
    var p = state.piracy, q = pirReviewQueue(), c = pirReviewCurrent();
    var ready = p.candidates.filter(function (x) { return x.status === 'pending'; });
    if (c) p.revId = c.id;
    var undo = p.revLast ? '<div class="rv-undo">' + escapeHtml(p.revLast.text) + ' <button type="button" class="linklike" id="rv-undo">Undo</button></div>' : '';
    var tray = ready.length ? '<div class="rv-tray"><span><b>' + ready.length + '</b> ready to report</span>' +
      '<button type="button" class="btn btn-primary btn-small" id="rv-draft">Draft one notice for ' + (ready.length === 1 ? 'it' : 'all ' + ready.length) + '</button>' +
      '<button type="button" class="linklike" data-pirgo="pool">See them</button></div>' : '';
    if (!c) {
      return tray + undo + '<div class="rv-done">' + (q.all.length
        ? '<b>All done.</b> You skipped ' + q.skipped.length + '. <button type="button" class="btn btn-small" id="rv-reskip">Go through the skipped ones</button>'
        : '<b>Nothing new to review.</b> New finds show up here after a scan.') +
        (ready.length ? '<div class="rv-next">Next step: <button type="button" class="btn btn-primary btn-small" id="rv-draft-next">Write the notice for ' + ready.length + ' ›</button></div>'
          : '<div class="rv-next">Next step: <button type="button" class="btn btn-small" data-pirtab="stillup">Follow up ›</button></div>') + '</div>' + tail;
    }
    var strong = pirIsStrong(c), reasons = Array.isArray(c.reasons) ? c.reasons : [];
    var famLine = (function () {
      var i = (p.famOf || {})[c.link], f = i === undefined ? null : (p.families || [])[i];
      if (!f) return '';
      var others = f.channels.filter(function (x) { return x.find_id !== c.id; }), gone = others.filter(function (x) { return x.removed; });
      return '<div class="rv-back">' + (gone.length ? '<b>Came back.</b> Same pirate as ' + escapeHtml(gone.map(function (x) { return pirFamWho(x.id); }).join(', ')) + ', which was removed ' + escapeHtml(pirFmtDate(gone[gone.length - 1].removed)) + '.'
        : '<b>Same pirate</b> as ' + escapeHtml(others.map(function (x) { return pirFamWho(x.id); }).join(', ')) + '.') + '</div>';
    })();
    var done = p.revDone || 0, left = q.todo.length;
    return tray + undo +
      '<div class="rv-top"><span class="rv-count">' + left + ' left' + (q.skipped.length ? ', ' + q.skipped.length + ' skipped' : '') + '</span><span class="rv-bar"><i style="width:' + Math.round(100 * done / (done + left + q.skipped.length || 1)) + '%"></i></span>' +
        '<button type="button" class="linklike js-rv-list">See all as a list</button></div>' +
      '<div class="rv-card" id="rv-card" data-id="' + escapeHtml(c.id) + '">' +
        '<span class="rv-kind' + (strong ? ' strong' : '') + '">' + (strong ? 'Strong evidence' : 'Weaker match') + '</span>' +
        '<h3 class="rv-title">' + escapeHtml(c.title || c.username || c.link) + '</h3>' +
        '<div class="rv-meta"><a href="' + escapeHtml(c.link) + '" target="_blank" rel="noopener noreferrer">Open in Telegram ↗</a>' +
          (c.subscribers ? ' · ' + Number(c.subscribers).toLocaleString('en-IN') + ' members' : '') + '</div>' +
        famLine +
        '<div class="rv-why"><b>Why it was flagged</b><ul>' + pirTopReasons(reasons, 3).map(function (r) { return '<li>' + escapeHtml(r) + '</li>'; }).join('') + '</ul></div>' +
        (/^https:\/\/t\.me\//.test(c.link) ? (renderPirPreview(c) || '<div class="pir-prev field-hint">Loading the channel from Telegram…</div>') : '') +
        '<div class="rv-q">Is this sharing ' + escapeHtml(pirB().name) + '\'s courses?</div>' +
        '<div class="rv-actions">' +
          '<button type="button" class="btn btn-primary rv-big" id="rv-yes">Yes, it\'s piracy</button>' +
          '<button type="button" class="btn rv-big" id="rv-no">No</button>' +
          '<button type="button" class="btn rv-big rv-skip" id="rv-skip">Not sure, skip</button>' +
        '</div>' +
        '<details class="rv-more"><summary>More options</summary><div class="rv-more-body">' +
          '<button type="button" class="btn btn-small js-pir-found-draft" data-id="' + escapeHtml(c.id) + '">Report only this one now</button>' +
          '<button type="button" class="btn btn-small js-pir-cand" data-id="' + escapeHtml(c.id) + '" data-status="hold">Hold for an investigation</button>' +
          '<button type="button" class="btn btn-small js-pir-addnet" data-id="' + escapeHtml(c.id) + '">Add to a network</button>' +
          (reasons.length > 3 ? '<ul class="pir-reasons">' + reasons.map(function (r) { return '<li>' + escapeHtml(pirHuman(r)) + '</li>'; }).join('') + '</ul>' : '') +
          '<div class="field-hint">Found ' + escapeHtml(fmtIstDateTime(c.first_seen_at)) + (c.found_via ? ' · ' + escapeHtml(c.found_via) : '') + ' · score ' + c.score + '</div>' +
        '</div></details>' +
        '<div class="rv-keys">Keys: <kbd>y</kbd> yes · <kbd>n</kbd> no · <kbd>s</kbd> skip · <kbd>o</kbd> open · <kbd>u</kbd> undo</div>' +
      '</div>' + tail;
  }
  function bindPirReview() {
    var p = state.piracy, card = document.getElementById('rv-card');
    p.previews = p.previews || {};
    var byId = function (id) { return p.candidates.filter(function (x) { return x.id === id; })[0]; };
    var loadPrev = function (c) {
      if (!c || p.previews[c.id] || !/^https:\/\/t\.me\//.test(c.link)) return;
      p.previews[c.id] = { loading: true };
      api('/team-piracy', { method: 'POST', body: JSON.stringify({ action: 'preview', link: c.link }) })
        .then(function (d) { p.previews[c.id] = { data: d }; if (p.revId === c.id) render(); })
        .catch(function (err) { p.previews[c.id] = { error: err.message }; if (p.revId === c.id) render(); });
    };
    var on = function (id, fn) { var el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
    document.querySelectorAll('.js-rv-list').forEach(function (b) { b.addEventListener('click', function () { p.foundView = 'list'; render(); }); });
    on('rv-reskip', function () { p.revSkip = {}; p.revId = null; render(); });
    on('rv-undo', function () {
      var l = p.revLast; if (!l) return;
      p.revLast = null;
      if (l.skip) { delete (p.revSkip || {})[l.id]; p.revId = l.id; render(); return; }
      pirSetCandStatus(l.id, 'new', null).then(function () { p.revDone = Math.max(0, (p.revDone || 1) - 1); p.revId = l.id; render(); }).catch(function (err) { p.error = err.message; render(); });
    });
    on('rv-draft', pirDraftReady);
    on('rv-draft-next', pirDraftReady);
    if (!card) return;
    var c = byId(card.getAttribute('data-id'));
    loadPrev(c);
    var q = pirReviewQueue(), next = q.todo[q.todo.indexOf(c) + 1];
    loadPrev(next); // ready before you get there
    var name = function () { return '"' + (c.title || c.link).slice(0, 40) + '"'; };
    var answer = function (status, text) {
      card.classList.add('rv-going');
      p.revId = next ? next.id : null;
      pirSetCandStatus(c.id, status, null).then(function () { p.revDone = (p.revDone || 0) + 1; p.revLast = { id: c.id, text: text }; render(); })
        .catch(function (err) { p.revId = c.id; p.error = err.message; render(); });
    };
    on('rv-yes', function () { answer('pending', name() + ' added to Ready to report.'); });
    on('rv-no', function () { answer('dismissed', name() + ' marked not piracy.'); });
    on('rv-skip', function () { (p.revSkip = p.revSkip || {})[c.id] = 1; p.revId = next ? next.id : null; p.revLast = { id: c.id, skip: true, text: name() + ' skipped for now.' }; render(); });
    if (!window.__pirRevKeys) {
      window.__pirRevKeys = true;
      document.addEventListener('keydown', function (e) {
        if (state.tab !== 'piracy' || state.piracy.sub !== 'found' || e.metaKey || e.ctrlKey || e.altKey) return;
        var t = e.target, tag = t && t.tagName;
        if (t && (t.isContentEditable || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'INPUT')) return;
        if (document.getElementById('pir-modal') || !document.getElementById('rv-card') && e.key !== 'u') return;
        var map = { y: 'rv-yes', n: 'rv-no', x: 'rv-no', s: 'rv-skip', u: 'rv-undo' };
        if (e.key === 'o') { var a = document.querySelector('#rv-card .rv-meta a'); if (a) { e.preventDefault(); window.open(a.href, '_blank', 'noopener'); } return; }
        var b = map[e.key] && document.getElementById(map[e.key]);
        if (b && !b.disabled) { e.preventDefault(); b.click(); }
      });
    }
  }

  function renderPiracyFound() {
    var p = state.piracy;
    if (!p.candidatesReady) {
      return '<div class="field-hint" style="font-size:14px;line-height:1.6;">The Telegram scanner isn\'t set up yet. You run it when you want, logged into a spare Telegram account, and lists channels that look like they share ' + escapeHtml(pirB().name) + ' courses here, for you to review. Setup steps are in <code>piracy-scanner/README.md</code> in the code (ask the developer). It also needs the <code>piracy_candidates</code> SQL run once.</div>';
    }
    var inLog = {};
    p.rows.forEach(function (r) { inLog[pirKey(r.link)] = r; });
    var strongOf = pirIsStrong;
    var list = p.candidates.filter(function (c) { return c.status === p.foundFilter; })
      .map(function (c, i) { return { c: c, i: i, s: strongOf(c) }; })
      .sort(function (a, b) { return (b.s - a.s) || a.i - b.i; }).map(function (x) { return x.c; });
    var counts = { 'new': 0, pending: 0, hold: 0, confirmed: 0, dismissed: 0, aside: 0 };
    p.candidates.forEach(function (c) { counts[c.status] = (counts[c.status] || 0) + 1; });
    var cardOf = function (c) {
      var logged = inLog[pirKey(c.link)];
      var reasons = Array.isArray(c.reasons) ? c.reasons : [];
      var samples = Array.isArray(c.sample_links) ? c.sample_links : [];
      var files = Array.isArray(c.file_names) ? c.file_names : [];
      var nets = pirNetworksOf(c.link), heldWhy = pirHeldWhy(c.link);
      var selectable = c.status === 'new' || c.status === 'pending';
      // One line per find (2026-12-16, "see all as list ... can be better and
      // easier"); tap the name to open the rest. Report it / Not piracy and
      // the More menu stay in the row so the keyboard keys keep working.
      var fam = (function () {
        var i = (p.famOf || {})[c.link], f = i === undefined ? null : (p.families || [])[i];
        if (!f || logged) return null;
        var me = f.channels.filter(function (x) { return x.find_id === c.id; })[0];
        var others = f.channels.filter(function (x) { return x !== me; });
        var gone = others.filter(function (x) { return x.removed; });
        return { i: i, f: f, me: me, others: others, gone: gone };
      })();
      var isOpen = !!(p.fopen && p.fopen[c.id]);
      var strong = strongOf(c);
      var tags = (strong ? '<span class="fr-tag fr-strong">Strong</span>' : '<span class="fr-tag">Check</span>') +
        (fam && fam.gone.length ? '<span class="fr-tag fr-back">Came back</span>' : '') +
        (logged ? '<span class="fr-tag fr-dup">Already reported</span>' : '') +
        (heldWhy ? '<span class="fr-tag fr-hold">On hold</span>' : '');
      var why = pirTopReasons(reasons, 1)[0] || '';
      var menuOpen = !!(p.menuOpen && p.menuOpen[c.id]);
      var preview = /^https:\/\/t\.me\//.test(c.link) ? '<button type="button" class="btn btn-small js-pir-preview" data-id="' + escapeHtml(c.id) + '" title="Recent posts and files from Telegram\'s public page (p)">' + (isOpen && (p.previews || {})[c.id] ? 'Hide preview' : 'Preview posts') + '</button>' : '';
      var actions = c.status === 'new'
        ? '<button class="btn btn-primary btn-small js-pir-found-draft" data-id="' + escapeHtml(c.id) + '"' + (heldWhy ? ' disabled' : '') + ' title="It is piracy: put it in a takedown notice (d)">Report it</button>' +
          '<button class="btn btn-small js-pir-found-status" data-id="' + escapeHtml(c.id) + '" data-status="dismissed" title="(x)">Not piracy</button>' +
          '<span class="pir-menu"><button type="button" class="btn btn-small js-pir-menu" data-id="' + escapeHtml(c.id) + '" aria-expanded="' + menuOpen + '" aria-label="More for ' + escapeHtml(c.title || c.link) + '">More ▾</button>' +
            '<span class="pir-menu-pop"' + (menuOpen ? '' : ' hidden') + '>' + preview +
              '<button class="btn btn-small js-pir-cand" data-id="' + escapeHtml(c.id) + '" data-status="pending" title="It is piracy; report it later (l)">Piracy, report later</button>' +
              '<button class="btn btn-small js-pir-cand" data-id="' + escapeHtml(c.id) + '" data-status="hold" title="Investigation going on: no notice until released (h)">On hold: investigation</button>' +
              '<button class="btn btn-small js-pir-addnet" data-id="' + escapeHtml(c.id) + '" title="(n)">Add to a pirate group…</button>' +
              '<button class="btn btn-small js-pir-legal" data-id="' + escapeHtml(c.id) + '">Legal notice to them</button>' +
            '</span></span>'
        : c.status === 'pending'
        ? '<button class="btn btn-primary btn-small js-pir-found-draft" data-id="' + escapeHtml(c.id) + '"' + (heldWhy ? ' disabled' : '') + '>Report it now</button>' +
          '<button class="btn btn-small js-pir-cand" data-id="' + escapeHtml(c.id) + '" data-status="hold">On hold</button>' +
          '<button class="btn btn-small js-pir-addnet" data-id="' + escapeHtml(c.id) + '">Add to a pirate group…</button>' +
          '<button class="btn btn-small js-pir-found-status" data-id="' + escapeHtml(c.id) + '" data-status="new">Back to New</button>'
        : c.status === 'hold'
        ? '<button class="btn btn-small js-pir-cand" data-id="' + escapeHtml(c.id) + '" data-status="pending">Release hold</button>' +
          '<button class="btn btn-small js-pir-addnet" data-id="' + escapeHtml(c.id) + '">Add to a pirate group…</button>'
        : (c.status === 'confirmed' ? '<button class="btn btn-small js-pir-addnet" data-id="' + escapeHtml(c.id) + '">Add to a pirate group…</button>' : '') +
          '<button class="btn btn-small js-pir-found-status" data-id="' + escapeHtml(c.id) + '" data-status="new">Back to New</button>' +
          (c.status === 'aside' ? '<button class="btn btn-small js-pir-found-status" data-id="' + escapeHtml(c.id) + '" data-status="dismissed">Not piracy</button>' : '');
      var body = '';
      if (isOpen) {
        var capN = (p.captures || []).filter(function (x) { return pirKey(x.channel_link) === pirKey(c.link); }).length;
        body = '<div class="fr-body">' +
          (heldWhy ? '<div class="pool-hold">On hold: ' + escapeHtml(heldWhy) + '. No notice can be drafted or logged for it until the hold is released.</div>' : '') +
          (nets.length ? '<div class="field-hint">In pirate group' + (nets.length > 1 ? 's' : '') + ': ' + escapeHtml(nets.map(function (n) { return n.name + ' (' + (NET_STATES[n.state] || [n.state])[0] + ')'; }).join(', ')) + '</div>' : '') +
          ((c.status === 'pending' || c.status === 'aside') && c.action_note ? '<div class="pool-note">' + escapeHtml(c.action_note) + '</div>' : '') +
          (logged ? '<div class="pir-warn pir-warn-dup">Already in the log: reported ' + escapeHtml(pirFmtDate(logged.last_reported_on)) + ', ' + escapeHtml((PIR_STATUS[logged.status] || [logged.status])[0]) + '.</div>' : '') +
          (fam ? '<div class="pir-warn pir-warn-dup" title="Why: ' + escapeHtml(pirFamWhy(fam.f, fam.me && fam.me.id).join('; ')) + '">' +
            (fam.gone.length ? '<b>Came back.</b> Same pirate as ' + escapeHtml(fam.gone.map(function (x) { return pirFamWho(x.id); }).join(', ')) + ', removed ' + escapeHtml(pirFmtDate(fam.gone[fam.gone.length - 1].removed)) + '.'
              : '<b>Same pirate</b> as ' + escapeHtml(fam.others.map(function (x) { return pirFamWho(x.id); }).join(', ')) + ', already in the log.') +
            ' <button type="button" class="linklike js-pir-fam" data-fam="' + fam.i + '">See why</button></div>' : '') +
          '<div class="fr-sec"><b>Why it was flagged</b><ul class="pir-reasons">' + reasons.map(function (r) { return '<li>' + escapeHtml(pirHuman(r)) + '</li>'; }).join('') + '</ul></div>' +
          (samples.length ? '<div class="field-hint">Posts: ' + samples.map(function (l) { return '<a href="' + escapeHtml(l) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(l.replace(/^https:\/\/t\.me\//, '')) + '</a>'; }).join(' · ') + '</div>' : '') +
          (files.length ? '<div class="field-hint">Files: ' + files.map(escapeHtml).join(' · ') + '</div>' : '') +
          (c.found_via ? '<div class="field-hint">How it was found: ' + escapeHtml(c.found_via) + '</div>' : '') +
          '<div class="field-hint">Match score ' + c.score + ' (4 or more is shown) · found ' + escapeHtml(fmtIstDateTime(c.first_seen_at)) + (capN ? ' · ' + capN + ' post' + (capN === 1 ? '' : 's') + ' saved as proof' : '') + '</div>' +
          pirSavedPosts(c.link) +
          (preview && c.status !== 'new' ? '<div class="fr-row-acts">' + preview + '</div>' : '') +
          renderPirPreview(c) + '</div>';
      }
      return '<div class="pir-found fr' + (isOpen ? ' open' : '') + (c.status === 'hold' ? ' pir-found-held' : '') + (p.kfocus === c.id ? ' kfocus' : '') + '" data-id="' + escapeHtml(c.id) + '">' +
        '<div class="fr-row">' +
          (selectable ? '<label class="pool-sel fr-sel" title="Select"><input type="checkbox" class="js-pir-sel" data-id="' + escapeHtml(c.id) + '"' + (p.sel[c.id] ? ' checked' : '') + ' aria-label="Select ' + escapeHtml(c.title || c.link) + '"></label>' : '<span class="fr-sel"></span>') +
          '<div class="fr-main">' +
            '<button type="button" class="fr-open js-fr-open" data-id="' + escapeHtml(c.id) + '" aria-expanded="' + isOpen + '">' +
              '<span class="fr-name">' + escapeHtml(c.title || c.username || c.link) + '</span>' + tags + '</button>' +
            '<div class="fr-meta pir-found-main"><a href="' + escapeHtml(c.link) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(c.link.replace('https://', '')) + ' ↗</a>' +
              (c.subscribers ? ' · ' + Number(c.subscribers).toLocaleString('en-IN') + ' members' : '') + (why ? ' · ' + escapeHtml(why) : '') + '</div>' +
          '</div>' +
          '<div class="fr-acts pir-found-actions">' + actions + '</div>' +
        '</div>' + body +
      '</div>';
    };
    var strongList = list.filter(strongOf), weakList = list.filter(function (c) { return !strongOf(c); });
    var grouped = p.foundFilter === 'new' && strongList.length && weakList.length;
    var rows = function (arr) { return '<div class="fr-list">' + arr.map(cardOf).join('') + '</div>'; };
    var cards = !list.length ? '<div class="field-hint">' + (p.foundFilter === 'new' ? 'Nothing new to review. Run a scan under Find to look for more.' : 'None.') + '</div>'
      : !grouped ? rows(list)
      : '<h4 class="pir-group fr-group">Strong evidence <span>' + strongList.length + '</span></h4><div class="field-hint pir-group-hint">Our own files or a sale post. Start here.</div>' + rows(strongList) +
        '<h4 class="pir-group fr-group">Check these first <span>' + weakList.length + '</span></h4><div class="field-hint pir-group-hint">Matched on names, words or links to known pirates only. Open the link and look before answering.</div>' + rows(weakList);
    // 2026-12-15: no status dropdown. New finds is the page; parked ones live
    // in Parked; the reviewed ones are small links at the bottom.
    var FF = { confirmed: 'Turned into a notice', dismissed: 'Marked not piracy', aside: 'Set aside by the scanner (weak, 7+ days old)' };
    var viewing = p.foundFilter !== 'new' && FF[p.foundFilter] ? p.foundFilter : null;
    var nPark = (counts.pending || 0) + (counts.hold || 0);
    var also = '<div class="pir-found-also">Already reviewed: ' + Object.keys(FF).map(function (k) {
        return '<button type="button" class="linklike js-pir-ff" data-ff="' + k + '">' + escapeHtml(FF[k].replace(/ \(.*$/, '')) + ' (' + (counts[k] || 0) + ')</button>';
      }).join(' · ') + (nPark ? ' · <button type="button" class="linklike" data-pirgo="pool">Parked (' + nPark + ')</button>' : '') + '</div>';
    var clouds = (function () {
      var cl = renderPirClouds(); if (!cl) return '';
      var nNew = (p.clouds || []).filter(function (c) { return c.status === 'new'; }).length;
      return '<details class="pir-clouds-d" id="pir-clouds-d"' + (p.cloudsOpen ? ' open' : '') + '><summary>Cloud links found in pirate posts (' + (p.clouds || []).length + (nNew ? ', ' + nNew + ' new' : '') + ')</summary>' + cl.replace(/^<h3[^>]*>.*?<\/h3>/, '') + '</details>';
    })();
    if (!viewing && p.foundView !== 'list') return renderPirReview(also + clouds);
    return (
      (viewing ? '<div class="pir-found-viewing"><button type="button" class="btn btn-small js-pir-ff" data-ff="new">‹ Back to new finds</button> <b>' + escapeHtml(FF[viewing]) + '</b> (' + (counts[viewing] || 0) + ')</div>'
        : pirHead('New finds', list.length + ' to look at' + (strongList.length ? ': <b>' + strongList.length + '</b> with strong evidence, ' + weakList.length + ' to check' : '') + '. Tap a name to see why it was flagged. Tick several to act on them together.',
            (strongList.length && p.foundFilter === 'new' ? '<button type="button" class="btn btn-primary js-pir-strong-draft">Report all ' + strongList.length + ' strong ones</button>' : '') +
            '<button type="button" class="btn js-rv-one">One at a time</button>',
            '<div class="field-hint"><b>Keyboard</b>: <kbd>j</kbd>/<kbd>k</kbd> next/previous · <kbd>p</kbd> preview · <kbd>o</kbd> open · <kbd>d</kbd> report · <kbd>x</kbd> not piracy · <kbd>l</kbd> report later · <kbd>h</kbd> hold · <kbd>n</kbd> pirate group · <kbd>space</kbd> select</div>')) +
      renderPirSelBar() +
      cards +
      (viewing ? '' : also) +
      clouds
    );
  }

  // Terms the scanner learned by itself from TAAI posts in confirmed pirate
  // chats (piracy_learned_terms, 2026-12-13).
  function renderPirLearned() {
    var p = state.piracy, list = p.learned || [];
    var head = '<details class="pir-sig" style="margin-top:18px;"' + (p.learnedOpen ? ' open' : '') + ' id="pir-learned"><summary>Learned search terms' + (list.length ? ' (' + list.filter(function (t) { return t.status === 'active'; }).length + ' in use)' : '') + '</summary>' +
      '<div class="field-hint" style="margin:8px 0;">The scanner learns these by itself: distinctive file names and hashtags of ' + escapeHtml(pirB().name) + ' posts in chats confirmed as piracy (in the takedown log, or marked "Confirmed" here). It searches them inside suspicious chats on later runs, and retires any term that finds nothing for 6 runs in a row. Stop any that look wrong.</div>';
    if (!p.learnedReady) return head + '<div class="field-hint">Not set up yet: run the piracy_learned_terms SQL at the end of supabase/schema.sql.</div></details>';
    if (!list.length) return head + '<div class="field-hint">Nothing learned yet. Terms come from the next scanner runs.</div></details>';
    var label = { active: 'In use', retired: 'Retired (no hits)', ignored: 'Stopped' };
    return head + '<div class="students-table-wrap"><table class="students-table sitedata-table pir-table"><thead><tr><th>Term</th><th>Learned from</th><th>Hits</th><th>State</th><th></th></tr></thead><tbody>' +
      list.map(function (t) {
        return '<tr><td><b>' + escapeHtml(t.term) + '</b><div class="field-hint">' + escapeHtml(t.kind === 'hashtag' ? 'hashtag' : 'file name') + ', ' + escapeHtml(fmtIstDateTime(t.learned_at)) + '</div></td>' +
          '<td>' + (t.source ? '<a href="' + escapeHtml(t.source) + '" target="_blank" rel="noopener">' + escapeHtml(t.source.replace('https://t.me/', '')) + '</a>' : '-') + '</td>' +
          '<td>' + Number(t.hits || 0).toLocaleString('en-IN') + (t.last_hit_at ? '<div class="field-hint">last ' + escapeHtml(fmtIstDateTime(t.last_hit_at)) + '</div>' : '') + '</td>' +
          '<td>' + escapeHtml(label[t.status] || t.status) + (t.status === 'active' && t.runs_without_hit ? '<div class="field-hint">' + t.runs_without_hit + ' run' + (t.runs_without_hit === 1 ? '' : 's') + ' without a hit</div>' : '') + '</td>' +
          '<td>' + (t.status === 'active' ? '<button type="button" class="btn btn-small js-pir-learned" data-term="' + escapeHtml(t.term) + '" data-status="ignored">Stop using</button>'
            : '<button type="button" class="btn btn-small js-pir-learned" data-term="' + escapeHtml(t.term) + '" data-status="active">Use again</button>') + '</td></tr>';
      }).join('') + '</tbody></table></div></details>';
  }
  // Which search terms find things: totals over every scanner run
  // (piracy_scan_runs) plus how the channels each term matched were judged
  // (piracy_candidates.matched_terms + status).
  function renderPiracyTermStats() {
    var p = state.piracy;
    if (!p.runs.length) return '';
    var current = (p.terms || pirDefaultTerms().join('\n')).split('\n').map(function (t) { return t.trim(); }).filter(function (t) { return t && t.charAt(0) !== '#'; });
    var stats = {};
    function get(t) { return stats[t] || (stats[t] = { runs: 0, name: 0, posts: 0, inside: 0, finds: 0, confirmed: 0, dismissed: 0, last: null }); }
    current.forEach(get);
    p.runs.forEach(function (run, i) {
      Object.keys(run.term_stats || {}).forEach(function (t) {
        var x = run.term_stats[t] || {}; var st = get(t);
        st.runs++; st.name += x.name || 0; st.posts += x.posts || 0; st.inside += x.inside || 0;
        if (i === 0) st.last = (x.name || 0) + (x.posts || 0) + (x.inside || 0);
      });
    });
    p.candidates.forEach(function (c) {
      (Array.isArray(c.matched_terms) ? c.matched_terms : []).forEach(function (t) {
        var st = get(t); st.finds++;
        if (c.status === 'confirmed') st.confirmed++;
        if (c.status === 'dismissed') st.dismissed++;
      });
    });
    var rows = Object.keys(stats).map(function (t) { return [t, stats[t]]; }).sort(function (a, b) {
      return (b[1].confirmed - a[1].confirmed) || (b[1].finds - a[1].finds) || ((b[1].name + b[1].posts + b[1].inside) - (a[1].name + a[1].posts + a[1].inside));
    });
    var last = p.runs[0];
    return '<details class="pir-sig" style="margin-top:18px;" open><summary>Which search terms work</summary>' +
      '<div class="field-hint" style="margin-bottom:8px;">' + p.runs.length + ' scan' + (p.runs.length === 1 ? '' : 's') + ' so far. Last: ' + escapeHtml(fmtIstDateTime(last.ran_at)) + ', ' + (last.candidates || 0) + ' matching channels, ' + (last.post_searches || 0) + ' public post searches used. "Piracy" counts finds you turned into a notice. Terms that find nothing after several scans can go; put the best ones at the top of the list (the first 5 also search all public posts).</div>' +
      '<div class="students-table-wrap"><table class="students-table sitedata-table pir-table"><thead><tr>' +
        '<th>Search term</th><th title="Channels and posts this term returned, all scans">Results</th><th title="Matching channels this term surfaced or matched">Finds</th><th>Piracy</th><th>Not piracy</th><th title="Results in the last scan">Last scan</th>' +
      '</tr></thead><tbody>' +
      rows.map(function (r) {
        var st = r[1]; var inList = current.indexOf(r[0]) !== -1;
        return '<tr' + (inList ? '' : ' style="opacity:.55"') + '><td>' + escapeHtml(r[0]) + (inList ? '' : ' <span class="field-hint">(removed)</span>') + '</td>' +
          '<td>' + (st.name + st.posts + st.inside) + '</td><td>' + st.finds + '</td><td><b>' + st.confirmed + '</b></td><td>' + st.dismissed + '</td>' +
          '<td>' + (st.last == null ? '–' : st.last) + '</td></tr>';
      }).join('') +
      '</tbody></table></div></details>';
  }

  function bindPiracyFound() {
    var p = state.piracy;
    bindPirReview();
    document.querySelectorAll('.js-fr-open').forEach(function (b) { b.addEventListener('click', function () { var id = b.getAttribute('data-id'); p.fopen = p.fopen || {}; p.fopen[id] = !p.fopen[id]; render(); }); });
    document.querySelectorAll('.js-rv-one').forEach(function (b) { b.addEventListener('click', function () { p.foundView = null; render(); window.scrollTo(0, 0); }); });
    document.querySelectorAll('.js-pir-ff').forEach(function (b) { b.addEventListener('click', function () { p.foundFilter = b.getAttribute('data-ff'); p.kfocus = null; render(); window.scrollTo(0, 0); }); });
    document.querySelectorAll('.js-pir-legal').forEach(function (b) { b.addEventListener('click', function () {
      var c = p.candidates.filter(function (x) { return x.id === b.getAttribute('data-id'); })[0]; if (!c) return;
      pirLegalFor([c.link]);
    }); });
    document.querySelectorAll('.js-pir-menu').forEach(function (b) {
      b.addEventListener('click', function () { var id = b.getAttribute('data-id'); p.menuOpen = p.menuOpen || {}; var was = p.menuOpen[id]; p.menuOpen = {}; if (!was) p.menuOpen[id] = true; render(); });
    });
    var cd = document.getElementById('pir-clouds-d');
    if (cd) cd.addEventListener('toggle', function () { p.cloudsOpen = cd.open; });
    function setStatus(id, status) {
      return api('/team-piracy', { method: 'PATCH', body: JSON.stringify({ id: id, candidate: true, status: status }) }).then(function () {
        p.candidates.forEach(function (c) { if (c.id === id) c.status = status; });
      });
    }
    document.querySelectorAll('.js-pir-found-status').forEach(function (btn) {
      btn.addEventListener('click', function () {
        setStatus(btn.getAttribute('data-id'), btn.getAttribute('data-status')).then(render).catch(function (err) { p.error = err.message; render(); });
      });
    });
    document.querySelectorAll('.js-pir-found-draft').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var c = p.candidates.filter(function (x) { return x.id === btn.getAttribute('data-id'); })[0];
        if (!c) return;
        var why = pirHeldWhy(c.link);
        if (why) { p.error = 'On hold: ' + why + '.'; render(); return; }
        var sec = pirNewSection();
        sec.name = c.title || '';
        sec.link = c.link;
        sec.subs = c.subscribers ? String(c.subscribers) : '';
        sec.scope = c.kind === 'invite' ? 'suspected' : 'whole';
        sec.messages = (Array.isArray(c.sample_links) ? c.sample_links : []).join('\n');
        sec.nature = (Array.isArray(c.reasons) ? c.reasons : []).join('. ') + '.';
        var blank = p.draft.sections.length === 1 && !p.draft.sections[0].link && !p.draft.sections[0].messages;
        if (blank) p.draft.sections = [sec]; else p.draft.sections.push(sec);
        pirSaveDraft();
        setStatus(c.id, 'confirmed').catch(function () {});
        p.sub = 'notice'; p.msg = 'Added to the notice draft. Check the details and rewrite "Nature of infringement" in your own words.'; render();
      });
    });
    var ld = document.getElementById('pir-learned');
    if (ld) ld.addEventListener('toggle', function () { p.learnedOpen = ld.open; });
    document.querySelectorAll('.js-pir-learned').forEach(function (b) {
      b.addEventListener('click', function () {
        var term = b.getAttribute('data-term'), st = b.getAttribute('data-status');
        b.disabled = true;
        api('/team-piracy', { method: 'PATCH', body: JSON.stringify({ learned: true, term: term, status: st }) }).then(function () {
          (p.learned || []).forEach(function (t) { if (t.term === term) { t.status = st; if (st === 'active') t.runs_without_hit = 0; } });
          render();
        }).catch(function (err) { p.error = err.message; render(); });
      });
    });
    var ts = document.getElementById('pir-terms-save');
    if (ts) ts.addEventListener('click', function () {
      var t = document.getElementById('pir-terms-text').value;
      p.termsSaving = true; p.error = null; render();
      api('/site-settings', { method: 'PUT', body: JSON.stringify({ piracy_terms: t }) }).then(function () {
        p.termsSaving = false; p.terms = t.trim() || null; p.msg = 'Search terms saved.'; render();
      }).catch(function (err) { p.termsSaving = false; p.error = err.message; render(); });
    });
  }

  function bindEvents() {
    var referenceToggle = document.getElementById('reference-toggle');
    if (referenceToggle) referenceToggle.addEventListener('click', function () {
      state.showReference = !state.showReference;
      render();
    });

    var studentsRefreshBtn = document.getElementById('students-refresh');
    if (studentsRefreshBtn) studentsRefreshBtn.addEventListener('click', function () { loadStudents(); });

    var builtinToggle = document.getElementById('builtin-toggle');
    if (builtinToggle) builtinToggle.addEventListener('click', function () {
      var shown = state.showBuiltIn === null
        ? !state.posts.some(function (p) { return p.source === 'custom'; })
        : state.showBuiltIn;
      state.showBuiltIn = !shown;
      render();
    });

    document.querySelectorAll('.js-rename-start').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.renamingWebhook = btn.getAttribute('data-webhook');
        state.renameStatus = null;
        render();
        var input = document.getElementById('rename-input');
        if (input) { input.focus(); input.select(); }
      });
    });

    var renameCancelBtn = document.querySelector('.js-rename-cancel');
    if (renameCancelBtn) renameCancelBtn.addEventListener('click', function () {
      state.renamingWebhook = null;
      render();
    });

    document.querySelectorAll('.js-rename-save').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var webhookUrl = btn.getAttribute('data-webhook');
        var input = document.getElementById('rename-input');
        var newLabel = input ? input.value.trim() : '';
        var matching = state.posts.filter(function (p) { return channelKey(p) === webhookUrl; });
        state.renameStatus = { webhookUrl: webhookUrl, saving: true, count: matching.length };
        render();
        Promise.all(matching.map(function (post) {
          var payload = Object.assign({}, post, { channel_name: newLabel || null });
          return api('/team-posts', { method: 'PUT', body: JSON.stringify(payload) });
        })).then(function () {
          state.renamingWebhook = null;
          state.renameStatus = null;
          state.msg = 'Renamed to "' + newLabel + '" across ' + matching.length + ' post(s).';
          state.msgType = 'ok';
          return loadPosts();
        }).catch(function (err) {
          state.renameStatus = { webhookUrl: webhookUrl, error: err.message };
          render();
        });
      });
    });

    document.querySelectorAll('.tab-btn').forEach(function (btn) {
      var tab = btn.getAttribute('data-tab');
      // The Site data sub-tab buttons (Pricing/Notes/Lectures) reuse this
      // same .tab-btn class for identical styling but carry data-sitetab
      // instead — skip those here, they get their own handler below.
      if (!tab) return;
      btn.addEventListener('click', function () { switchTab(tab); });
    });

    if (state.tab === 'access') bindAccessPanel();
    if (state.tab === 'todos') bindTodos();
    document.querySelectorAll('[data-sitetab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var type = btn.getAttribute('data-sitetab');
        if (type === state.siteData.subTab) return;
        state.siteData.subTab = type;
        state.siteData.editing = null;
        if (ensureSiteDataLoaded(type)) return;
        render();
      });
    });

    document.querySelectorAll('[data-runout-batch]').forEach(function (input) {
      input.addEventListener('change', function () {
        saveScheduleRunoutOff(input.getAttribute('data-runout-batch'), input.getAttribute('data-runout-last'), input.checked);
      });
    });

    var stripSave = document.getElementById('strip-save');
    if (stripSave) stripSave.addEventListener('click', saveTopStrip);
    var stripMode = document.getElementById('strip-mode');
    if (stripMode) stripMode.addEventListener('change', function () {
      var f = document.getElementById('strip-custom-fields'); if (f) f.hidden = stripMode.value !== 'custom';
    });
    var mfltSave = document.getElementById('mflt-save');
    if (mfltSave) mfltSave.addEventListener('click', saveMiniFlt);

    document.querySelectorAll('[data-setting-field]').forEach(function (input) {
      input.addEventListener('change', function () {
        saveSiteSettingsToggle(input.getAttribute('data-setting-field'), input.checked);
      });
    });

    document.querySelectorAll('[data-group]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var g = btn.getAttribute('data-group');
        if (g === tabGroupOf(state.tab)) return;
        var allowed = groupTabsAllowed(g);
        switchTab(state.lastInGroup[g] && allowed.indexOf(state.lastInGroup[g]) !== -1 ? state.lastInGroup[g] : allowed[0]);
      });
    });


    var chalSearch = document.getElementById('chal-search');
    if (chalSearch) chalSearch.addEventListener('input', function () {
      var q = chalSearch.value.trim().toLowerCase();
      state.challenge.q = q;
      document.querySelectorAll('tr[data-chal-text]').forEach(function (tr) { tr.hidden = !!q && tr.getAttribute('data-chal-text').indexOf(q) === -1; });
    });
    var chalCsv = document.getElementById('chal-csv');
    if (chalCsv) chalCsv.addEventListener('click', downloadChallengeCsv);
    var chalCopy = document.getElementById('chal-copy-link');
    if (chalCopy) chalCopy.addEventListener('click', function () {
      var url = 'https://taai.live/challenge';
      var done = function () { chalCopy.textContent = 'Copied'; setTimeout(function () { chalCopy.textContent = 'Copy link'; }, 1600); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done, function () { window.prompt('Copy this link:', url); });
      else window.prompt('Copy this link:', url);
    });

    var chalCutoffForm = document.getElementById('chal-cutoff-form');
    if (chalCutoffForm) chalCutoffForm.addEventListener('submit', function (e) {
      e.preventDefault();
      saveChallengeCutoff((new FormData(chalCutoffForm).get('cutoff') || '').toString());
    });
    document.querySelectorAll('.js-chal-delete').forEach(function (btn) {
      btn.addEventListener('click', function () { deleteChallengeRow(btn.getAttribute('data-id'), btn.getAttribute('data-name')); });
    });

    var resStatsBtn = document.getElementById('res-stats-refresh');
    if (resStatsBtn) resStatsBtn.addEventListener('click', loadResourceStats);
    var resAllBtn = document.getElementById('res-items-all');
    if (resAllBtn) resAllBtn.addEventListener('click', function () { state.resourceStats.showAllItems = !state.resourceStats.showAllItems; render(); });
    var leadsCsv = document.getElementById('res-leads-csv');
    if (leadsCsv) leadsCsv.addEventListener('click', resLeadsCsv);
    document.querySelectorAll('.js-lead-sent').forEach(function (cb) {
      cb.addEventListener('change', function () {
        var email = cb.getAttribute('data-email'), on = cb.checked;
        var L = state.resourceStats.leads, row = L && (L.leads || []).filter(function (r) { return r.email === email; })[0];
        cb.disabled = true;
        api('/team-resource-leads', { method: 'POST', body: JSON.stringify({ email: email, sent: on }) }).then(function () {
          if (row) row.sent_at = on ? new Date().toISOString() : null; render();
        }).catch(function (e) { cb.checked = !on; cb.disabled = false; alert('Could not save: ' + e.message); });
      });
    });

    var lmsCheckBtn = document.getElementById('lms-check-now');
    if (lmsCheckBtn) lmsCheckBtn.addEventListener('click', function () { loadLmsSync(true); });

    document.querySelectorAll('.js-res-add').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var type = state.siteData.subTab;
        var row = Object.assign({}, SITE_DATA_RESOURCES[type].newRow, { subject: btn.getAttribute('data-subject') });
        if (type === 'lectures') {
          // Next lecture number in that subject, so it's one less thing to type.
          var nums = (state.siteData.rows.lectures || []).filter(function (r) { return r.subject === row.subject; })
            .map(function (r) { return Number(r.lecture_number) || 0; });
          row.lecture_number = nums.length ? Math.max.apply(null, nums) + 1 : 1;
        }
        state.siteData.editing = { type: type, row: row };
        render();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });

    var sitedataNewBtn = document.getElementById('sitedata-new');
    if (sitedataNewBtn) sitedataNewBtn.addEventListener('click', function () {
      var type = state.siteData.subTab;
      state.siteData.editing = { type: type, row: Object.assign({}, SITE_DATA_RESOURCES[type].newRow) };
      render();
    });

    var sitedataCancelBtn = document.getElementById('sitedata-cancel');
    if (sitedataCancelBtn) sitedataCancelBtn.addEventListener('click', function () {
      state.siteData.editing = null;
      render();
    });

    document.querySelectorAll('.js-sitedata-edit').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var type = btn.getAttribute('data-sitetype');
        var id = btn.getAttribute('data-id');
        var idKey = SITE_DATA_RESOURCES[type].idKey;
        var row = (state.siteData.rows[type] || []).filter(function (r) { return String(r[idKey]) === id; })[0];
        if (!row) return;
        state.siteData.editing = { type: type, row: row };
        render();
      });
    });

    document.querySelectorAll('.js-sitedata-delete').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var type = btn.getAttribute('data-sitetype');
        var id = btn.getAttribute('data-id');
        var cfg = SITE_DATA_RESOURCES[type];
        if (!confirm('Delete this ' + SITE_DATA_SINGULAR[type] + '? This can\'t be undone.')) return;
        api(cfg.endpoint + '?id=' + encodeURIComponent(id), { method: 'DELETE' }).then(function () {
          return loadSiteData(type);
        }).catch(function (err) {
          state.msg = err.message;
          state.msgType = 'error';
          render();
        });
      });
    });

    // Whole-card mouse drag-and-drop reordering, replacing the old ▲/▼
    // buttons on direct request ("the reordering should be done by
    // dragging with mouse and not buttons"). Native HTML5 drag events,
    // no library — see bindPricingCardDrag's own comment for how it
    // tracks the intended drop position without touching the DOM until
    // the actual drop, and why. Scoped per data-drag-group ('combo'/
    // 'individual'/'test-series', see renderPricingGroups) so a card
    // can only ever be reordered within its own section, never dragged
    // across into another one.
    bindPricingCardDrag();
    bindPricingDiscountCheck();

    var sitedataForm = document.getElementById('sitedata-form');
    if (sitedataForm) sitedataForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var type = state.siteData.editing.type;
      var cfg = SITE_DATA_RESOURCES[type];
      var isEdit = !!state.siteData.editing.row[cfg.idKey];
      var payload = readSiteDataPayload(type, sitedataForm);
      if (isEdit) payload[cfg.idKey] = state.siteData.editing.row[cfg.idKey];
      // display_order has no form input of its own (only dragging a
      // card in the list ever sets it, see bindPricingCardDrag) — an
      // edit carries the existing value through unchanged, same "don't
      // let an unrelated field edit silently reset it" discipline
      // dispatch_order already needs for scheduled_posts. A brand NEW
      // row appends to the END of its own type's group (combo/
      // individual/test-series each their own order space — exact type
      // match, matching renderPricingGroups' three-way split) rather
      // than defaulting to 0, which would otherwise silently jump every
      // new course to the front.
      if (type === 'pricing') {
        if (isEdit) {
          payload.display_order = state.siteData.editing.row.display_order || 0;
        } else {
          var siblings = (state.siteData.rows.pricing || []).filter(function (r) { return r.type === payload.type; });
          var maxOrder = siblings.reduce(function (m, r) { return Math.max(m, r.display_order || 0); }, -1);
          payload.display_order = maxOrder + 1;
        }
      }
      state.siteData.saving = true;
      render();
      api(cfg.endpoint, { method: isEdit ? 'PUT' : 'POST', body: JSON.stringify(payload) })
        .then(function () {
          state.siteData.saving = false;
          state.siteData.editing = null;
          state.msg = isEdit ? 'Saved.' : 'Created.';
          state.msgType = 'ok';
          return loadSiteData(type);
        })
        .catch(function (err) {
          state.siteData.saving = false;
          state.msg = err.message;
          state.msgType = 'error';
          render();
        });
    });

    document.querySelectorAll('.js-sort').forEach(function (th) {
      th.addEventListener('click', function () {
        var key = th.getAttribute('data-key');
        if (state.studentSort.key === key) {
          state.studentSort.dir = state.studentSort.dir === 'asc' ? 'desc' : 'asc';
        } else {
          state.studentSort = { key: key, dir: key === 'display_name' ? 'asc' : 'desc' };
        }
        render();
      });
    });

    // render() replaces #root's whole innerHTML (see above), which would
    // normally drop focus/cursor position out from under someone mid-
    // keystroke in the search box — re-focus + restore the cursor after
    // each re-render specifically for the two free-typing filter inputs
    // (search, min streak); the <select> doesn't need this, a dropdown
    // has no mid-interaction cursor state to lose.
    function refocusFilterInput(id, cursorPos) {
      var el = document.getElementById(id);
      if (el) { el.focus(); if (typeof cursorPos === 'number') el.setSelectionRange(cursorPos, cursorPos); }
    }
    var searchInput = document.getElementById('student-search');
    if (searchInput) searchInput.addEventListener('input', function () {
      var pos = searchInput.selectionStart;
      state.studentFilters.search = searchInput.value;
      render();
      refocusFilterInput('student-search', pos);
    });
    var inactiveFilter = document.getElementById('student-inactive-filter');
    if (inactiveFilter) inactiveFilter.addEventListener('change', function () {
      state.studentFilters.inactive = inactiveFilter.value;
      render();
    });
    var activeFilter = document.getElementById('student-active-filter');
    if (activeFilter) activeFilter.addEventListener('change', function () {
      state.studentFilters.active = activeFilter.value;
      render();
    });
    var hpBtn = document.getElementById('student-hp');
    if (hpBtn) hpBtn.addEventListener('click', function () {
      var on = hpBtn.getAttribute('aria-pressed') === 'true';
      if (on) {
        state.studentFilters = { search: '', inactive: '', active: '', minScore: '', joinedFrom: '', joinedTo: '', rankers: '', minStreak: '', flaggedOnly: false, batch: '' };
        state.studentSort = { key: 'total_minutes', dir: 'desc' };
      } else {
        state.studentFilters = { search: '', inactive: '', active: '', minScore: '', rankers: 'hide', minStreak: '', flaggedOnly: false, batch: 'C' };
        state.studentSort = { key: 'score', dir: 'desc' };
      }
      render();
    });
    var minScoreInput = document.getElementById('student-min-score');
    if (minScoreInput) minScoreInput.addEventListener('input', function () {
      var pos = minScoreInput.selectionStart;
      state.studentFilters.minScore = minScoreInput.value;
      render();
      refocusFilterInput('student-min-score', pos);
    });
    ['student-joined-from', 'student-joined-to'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('change', function () { state.studentFilters[id === 'student-joined-from' ? 'joinedFrom' : 'joinedTo'] = el.value; render(); });
    });
    var rankersFilter = document.getElementById('student-rankers-filter');
    if (rankersFilter) rankersFilter.addEventListener('change', function () { state.studentFilters.rankers = rankersFilter.value; render(); });
    document.querySelectorAll('.js-rankers').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var email = btn.getAttribute('data-email'), on = btn.getAttribute('data-on') === '1';
        var st = (state.students || []).filter(function (x) { return x.email === email; })[0];
        if (!st) return;
        if (!on && !confirm('Remove ' + st.display_name + ' from the ranker\'s batch?')) return;
        state.rankersSaving = state.rankersSaving || {};
        state.rankersSaving[email] = true; render();
        api('/team-students', { method: 'PATCH', body: JSON.stringify({ email: email, rankers_batch: on }) }).then(function () {
          st.rankers_batch = on; st.rankers_batch_at = on ? new Date().toISOString() : null;
        }).catch(function (err) { alert('Couldn\'t save: ' + err.message); }).then(function () {
          delete state.rankersSaving[email]; render();
        });
      });
    });
    var minStreakInput = document.getElementById('student-min-streak');
    if (minStreakInput) minStreakInput.addEventListener('input', function () {
      var pos = minStreakInput.selectionStart;
      state.studentFilters.minStreak = minStreakInput.value;
      render();
      refocusFilterInput('student-min-streak', pos);
    });
    var flaggedOnlyCheckbox = document.getElementById('student-flagged-only');
    if (flaggedOnlyCheckbox) flaggedOnlyCheckbox.addEventListener('change', function () {
      state.studentFilters.flaggedOnly = flaggedOnlyCheckbox.checked;
      render();
    });
    var filterClearBtn = document.getElementById('student-filter-clear');
    if (filterClearBtn) filterClearBtn.addEventListener('click', function () {
      state.studentFilters = { search: '', inactive: '', active: '', minScore: '', joinedFrom: '', joinedTo: '', rankers: '', minStreak: '', flaggedOnly: false, batch: '' };
      render();
    });

    // Notes save on Enter or when the field loses focus, only if the text changed.
    // Feedback is a border colour on the field itself (see .note-input.is-*), patched
    // in place so a save never re-renders the table under the cursor.
    function saveNote(input) {
      var email = input.getAttribute('data-email');
      var notes = input.value;
      var st = (state.students || []).filter(function (x) { return x.email === email; })[0];
      if (!st || (st.notes || '') === notes) return;
      var mark = function (cls) {
        state.noteSaving[email] = cls;
        input.classList.remove('is-saving', 'is-saved', 'is-error');
        if (cls) input.classList.add('is-' + cls);
      };
      mark('saving');
      api('/team-students', { method: 'PATCH', body: JSON.stringify({ email: email, notes: notes }) })
        .then(function () {
          st.notes = notes; mark('saved');
          setTimeout(function () { if (state.noteSaving[email] === 'saved') mark(''); }, 1800);
        })
        .catch(function () { mark('error'); });
    }
    document.querySelectorAll('.js-note-input').forEach(function (input) {
      input.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });
      input.addEventListener('blur', function () { saveNote(input); });
    });
    var batchFilter = document.getElementById('student-batch-filter');
    if (batchFilter) batchFilter.addEventListener('change', function () {
      state.studentFilters.batch = batchFilter.value;
      render();
    });
    var moreBtn = document.getElementById('students-more');
    if (moreBtn) moreBtn.addEventListener('click', function () { state.studentsShown += STUDENTS_PAGE; render(); });
    var allBtn = document.getElementById('students-all');
    if (allBtn) allBtn.addEventListener('click', function () { state.studentsShown = Infinity; render(); });
    var csvBtn = document.getElementById('students-csv');
    if (csvBtn) csvBtn.addEventListener('click', function () {
      var cols = ['display_name', 'email', 'batch', 'created_at', 'last_active', 'days_inactive', 'score', 'due_progress_pct', 'tick_day_pct', 'focus_median_45_minutes', 'longest_streak', 'score_penalty', 'inactive_penalty', 'rankers_batch', 'week_minutes', 'last30_minutes', 'total_minutes', 'consistency_minutes', 'streak', 'progress_pct', 'tasks_completed', 'needs_rename', 'notes'];
      var head = ['Name', 'Email', 'Batch', 'Joined', 'Last active', 'Days inactive', 'Score', 'Progress to date %', 'Days ticked %', 'Usual focus a day, last 45d (min)', 'Longest streak', 'Early-joiner penalty', 'Inactivity penalty', 'In ranker\'s batch', 'This week (min)', 'Last 30 days (min)', 'All-time (min)', 'Consistency (min/day)', 'Streak', 'Course progress %', 'Tasks done', 'Name flagged', 'Notes'];
      var cell = function (v) {
        if (v == null) return '';
        v = String(v);
        if (/^[=+\-@]/.test(v)) v = "'" + v; // keep spreadsheets from running a cell as a formula
        return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
      };
      var lines = [head.join(',')].concat(sortedStudents().map(function (st) {
        return cols.map(function (c) { return cell(c === 'batch' ? studentBatchLabel(st.batch || 'C') : st[c]); }).join(',');
      }));
      var blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'taai-students-' + new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10) + '.csv'; // IST date
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    });

    function clearNameCheckBlock(email, newDisplayName) {
      state.clearBlockStatus[email] = 'saving';
      render();
      api('/team-clear-name-check', { method: 'POST', body: JSON.stringify({ email: email, new_display_name: newDisplayName || undefined }) })
        .then(function (data) {
          delete state.clearBlockStatus[email];
          var s = (state.students || []).filter(function (x) { return x.email === email; })[0];
          if (s) {
            s.gate_escalated = false;
            if (data.student) {
              if (data.student.display_name) s.display_name = data.student.display_name;
              if ('needs_rename' in data.student) s.needs_rename = data.student.needs_rename;
            }
          }
          render();
        })
        .catch(function () { state.clearBlockStatus[email] = 'error'; render(); });
    }

    document.querySelectorAll('.js-clear-block').forEach(function (btn) {
      btn.addEventListener('click', function () {
        clearNameCheckBlock(btn.getAttribute('data-email'), null);
      });
    });

    document.querySelectorAll('.js-clear-rename').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var email = btn.getAttribute('data-email');
        var input = document.querySelector('.js-clear-rename-input[data-email="' + email + '"]');
        var newName = input ? input.value.trim() : '';
        clearNameCheckBlock(email, newName);
      });
    });

    function startNewPost(overrides) {
      state.editing = Object.assign({ schedule_type: 'daily', schedule_time: '10:00', enabled: true }, overrides);
      state.preview = null;
      state.testStatus = null;
      state.msg = null;
      render();
    }
    var newBtn = document.getElementById('new-btn');
    if (newBtn) newBtn.addEventListener('click', function () { startNewPost(); });
    var newCustomBtn = document.getElementById('new-custom-btn');
    if (newCustomBtn) newCustomBtn.addEventListener('click', function () {
      // Explicit source + one blank section pre-added (rather than
      // leaving the writer to also click "+ Add section" first) — this
      // button's whole purpose is "start a schedule," so get them
      // straight to a fillable Date/Topic/Duration row.
      startNewPost({ source: 'custom', sections: [{ title: '', rows: [{ date: '', task: '', time: '' }] }] });
    });

    var logoutBtn = document.getElementById('logout-btn');
    if (logoutBtn) logoutBtn.addEventListener('click', function () { window.netlifyIdentity.logout(); });

    document.querySelectorAll('.js-edit').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var id = btn.getAttribute('data-id');
        var post = state.posts.filter(function (p) { return p.id === id; })[0];
        if (post) { state.editing = Object.assign({}, post); state.preview = null; state.testStatus = null; state.msg = null; render(); }
      });
    });

    document.querySelectorAll('.js-delete').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var id = btn.getAttribute('data-id');
        if (!confirm('Delete this scheduled post? This cannot be undone.')) return;
        api('/team-posts?id=' + encodeURIComponent(id), { method: 'DELETE' })
          .then(function () { state.msg = 'Deleted.'; state.msgType = 'ok'; return loadPosts(); })
          .catch(function (err) { state.msg = err.message; state.msgType = 'error'; render(); });
      });
    });

    document.querySelectorAll('.js-toggle').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var id = btn.getAttribute('data-id');
        var post = state.posts.filter(function (p) { return p.id === id; })[0];
        if (!post) return;
        var updated = Object.assign({}, post, { enabled: !post.enabled });
        api('/team-posts', { method: 'PUT', body: JSON.stringify(updated) })
          .then(function () { state.msg = updated.enabled ? 'Resumed.' : 'Paused.'; state.msgType = 'ok'; return loadPosts(); })
          .catch(function (err) { state.msg = err.message; state.msgType = 'error'; render(); });
      });
    });

    // Swaps this post's dispatch_order with whichever neighbor it's
    // moving past, within its own channel group (same sort discord-
    // dispatch.js itself uses) — a straight swap rather than a full
    // renumber, so moving one post never disturbs any other pair's
    // relative order.
    function movePost(id, direction) {
      var post = state.posts.filter(function (p) { return p.id === id; })[0];
      if (!post) return;
      var groupRows = sortByDispatchOrder(state.posts.filter(function (p) { return channelKey(p) === channelKey(post); }));
      var index = groupRows.findIndex(function (p) { return p.id === id; });
      var neighborIndex = index + direction;
      if (neighborIndex < 0 || neighborIndex >= groupRows.length) return;
      var neighbor = groupRows[neighborIndex];
      var postOrder = post.dispatch_order || 0;
      var neighborOrder = neighbor.dispatch_order || 0;
      // Identical dispatch_order (the common default-0 case) swapping to
      // the same value would be a no-op — nudge apart by 1 in the
      // intended direction instead of a plain swap, so the move always
      // actually takes effect on the very first click.
      var newPostOrder = postOrder === neighborOrder ? postOrder + direction : neighborOrder;
      var newNeighborOrder = postOrder === neighborOrder ? neighborOrder : postOrder;
      Promise.all([
        api('/team-posts', { method: 'PUT', body: JSON.stringify(Object.assign({}, post, { dispatch_order: newPostOrder })) }),
        api('/team-posts', { method: 'PUT', body: JSON.stringify(Object.assign({}, neighbor, { dispatch_order: newNeighborOrder })) }),
      ])
        .then(function () { return loadPosts(); })
        .catch(function (err) { state.msg = err.message; state.msgType = 'error'; render(); });
    }
    document.querySelectorAll('.js-move-up').forEach(function (btn) {
      btn.addEventListener('click', function () { movePost(btn.getAttribute('data-id'), -1); });
    });
    document.querySelectorAll('.js-move-down').forEach(function (btn) {
      btn.addEventListener('click', function () { movePost(btn.getAttribute('data-id'), 1); });
    });

    var sourceSelect = document.getElementById('f-source');
    if (sourceSelect) sourceSelect.addEventListener('change', function () {
      // Real bug, caught from testing, not assumed away: renderForm()
      // prefills Title/Body with the OLD source's default text as a real
      // `value` (see DEFAULT_TITLE_BY_SOURCE/DEFAULT_BODY_BY_SOURCE) — if
      // that's left untouched and syncEditingFromForm() runs as-is right
      // before the source actually changes, it captures that prefilled
      // default as if it were genuinely typed content, and it then keeps
      // carrying over through every subsequent source switch (confirmed:
      // switching daily_leaderboard → weekly_leaderboard → custom left
      // "Yesterday's Top 3" stuck in Title the whole way, and eventually
      // the OTHER source's stale Body default too). Clearing any field
      // that still exactly matches its OWN source's untouched default —
      // right before syncing, using the source this change is leaving —
      // means sync only ever captures genuinely user-edited text, so the
      // new source's own default correctly takes over instead.
      var oldSource = state.editing.source || 'custom';
      var titleInput = document.querySelector('#post-form [name="title"]');
      if (titleInput && titleInput.value === (DEFAULT_TITLE_BY_SOURCE[oldSource] || ' ')) titleInput.value = '';
      var bodyTextarea = document.getElementById('f-body');
      if (bodyTextarea && bodyTextarea.value === (DEFAULT_BODY_BY_SOURCE[oldSource] || ' ')) bodyTextarea.value = '';
      syncEditingFromForm();
      state.editing.source = sourceSelect.value;
      state.preview = null;
      state.testStatus = null;
      render();
      document.getElementById('f-source').focus();
    });

    // Splices the token in at wherever the cursor/selection currently is
    // (replacing a selection rather than just appending after it) instead
    // of always appending to the end — the whole point is behaving like a
    // normal "insert at cursor" action, not a fixed append. Doesn't use
    // document.execCommand('insertText', ...) (deprecated, inconsistent
    // undo-stack behavior across browsers) — a plain value splice plus a
    // real 'input' event dispatch (so anything that might listen for
    // changes, now or later, still sees one) is simpler and reliable.
    document.querySelectorAll('.js-insert-placeholder').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var textarea = document.getElementById('f-body');
        if (!textarea) return;
        var token = btn.getAttribute('data-token');
        var start = textarea.selectionStart;
        var end = textarea.selectionEnd;
        var before = textarea.value.slice(0, start);
        var after = textarea.value.slice(end);
        textarea.value = before + token + after;
        var cursor = start + token.length;
        textarea.focus();
        textarea.setSelectionRange(cursor, cursor);
        textarea.dispatchEvent(new Event('input', { bubbles: true }));
      });
    });

    var addSectionBtn = document.getElementById('f-add-section');
    if (addSectionBtn) addSectionBtn.addEventListener('click', function () {
      syncEditingFromForm();
      state.editing.sections.push({ title: '', rows: [{ date: '', task: '', time: '' }] });
      render();
    });

    document.querySelectorAll('.js-section-remove').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var idx = Number(btn.getAttribute('data-index'));
        syncEditingFromForm();
        state.editing.sections.splice(idx, 1);
        render();
      });
    });

    document.querySelectorAll('.js-day-add').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var si = Number(btn.getAttribute('data-section-index'));
        syncEditingFromForm();
        state.editing.sections[si].rows.push({ date: '', task: '', time: '' });
        render();
      });
    });

    document.querySelectorAll('.js-day-remove').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var si = Number(btn.getAttribute('data-section-index'));
        var ri = Number(btn.getAttribute('data-row-index'));
        syncEditingFromForm();
        state.editing.sections[si].rows.splice(ri, 1);
        if (!state.editing.sections[si].rows.length) state.editing.sections[si].rows.push({ date: '', task: '', time: '' });
        render();
      });
    });

    var scheduleTypeSelect = document.getElementById('f-schedule-type');
    if (scheduleTypeSelect) scheduleTypeSelect.addEventListener('change', function () {
      syncEditingFromForm();
      state.editing.schedule_type = scheduleTypeSelect.value;
      render();
      document.getElementById('f-schedule-type').focus();
    });

    var platformSelect = document.getElementById('f-platform');
    if (platformSelect) platformSelect.addEventListener('change', function () {
      syncEditingFromForm();
      state.editing.platform = platformSelect.value;
      state.preview = null;
      render();
      document.getElementById('f-platform').focus();
    });

    var channelSelect = document.getElementById('f-channel-select');
    if (channelSelect) channelSelect.addEventListener('change', function () {
      if (channelSelect.value === '') return; // "Enter a new webhook below" — leave fields as they are
      var known = getKnownChannels()[Number(channelSelect.value)];
      if (!known) return;
      var currentPlatform = (document.querySelector('#post-form [name="platform"]') || {}).value || 'discord';
      if (known.platform !== currentPlatform) {
        // Switching platform changes which fields even exist in the DOM
        // (Telegram's Chat ID field isn't rendered at all under Discord),
        // so this one case needs a real re-render — sync first (same as
        // the schedule-type/platform handlers above) so Title/Body/
        // whatever else was already typed survives it.
        syncEditingFromForm();
        state.editing.platform = known.platform;
        state.editing.webhook_url = known.webhook_url;
        state.editing.channel_name = known.channel_name || state.editing.channel_name;
        state.editing.telegram_chat_id = known.telegram_chat_id || '';
        state.preview = null;
        render();
        return;
      }
      // Same platform as already selected — patch the inputs directly
      // rather than going through state.editing + render(), since a full
      // re-render rebuilds the form from state.editing alone, which
      // doesn't have anything typed into Title/Body yet (those only sync
      // back on submit) — re-rendering here would silently wipe out
      // whatever else was already filled in.
      var webhookInput = document.querySelector('#post-form [name="webhook_url"]');
      var channelNameInput = document.querySelector('#post-form [name="channel_name"]');
      var chatIdInput = document.querySelector('#post-form [name="telegram_chat_id"]');
      if (webhookInput) webhookInput.value = known.webhook_url;
      if (channelNameInput && known.channel_name) channelNameInput.value = known.channel_name;
      if (chatIdInput && known.telegram_chat_id) chatIdInput.value = known.telegram_chat_id;
    });

    var cancelBtn = document.getElementById('f-cancel');
    if (cancelBtn) cancelBtn.addEventListener('click', function () { state.editing = null; state.preview = null; state.testStatus = null; render(); });

    var previewBtn = document.getElementById('f-preview');
    if (previewBtn) previewBtn.addEventListener('click', function () {
      var payload = readFormPayload(document.getElementById('post-form'));
      state.preview = { loading: true };
      render();
      api('/team-posts?preview=1', { method: 'POST', body: JSON.stringify(payload) })
        .then(function (data) { state.preview = data; render(); })
        .catch(function (err) { state.preview = { error: err.message }; render(); });
    });

    var sendTestBtn = document.getElementById('f-send-test');
    if (sendTestBtn) sendTestBtn.addEventListener('click', function () {
      var payload = readFormPayload(document.getElementById('post-form'));
      if (payload.platform === 'telegram') {
        if (!payload.test_webhook_url && !payload.webhook_url) {
          state.testStatus = { error: 'Fill in "Telegram Bot API URL" (or a separate "Test bot API URL") above first.' };
          render();
          return;
        }
        if (!payload.telegram_test_chat_id) {
          state.testStatus = { error: 'Fill in "Test Chat ID" above first.' };
          render();
          return;
        }
      } else if (!payload.test_webhook_url) {
        state.testStatus = { error: 'Fill in "Test webhook URL" above first.' };
        render();
        return;
      }
      if (!confirm('This will actually post a real message right now. Continue?')) return;
      state.testStatus = { loading: true };
      render();
      api('/team-posts?test=1', { method: 'POST', body: JSON.stringify(payload) })
        .then(function (data) { state.testStatus = data; render(); })
        .catch(function (err) { state.testStatus = { error: err.message }; render(); });
    });

    var form = document.getElementById('post-form');
    if (form) form.addEventListener('submit', function (e) {
      e.preventDefault();
      var payload = readFormPayload(form);
      payload.id = state.editing.id;
      var isNew = !payload.id;
      api('/team-posts', { method: isNew ? 'POST' : 'PUT', body: JSON.stringify(payload) })
        .then(function () {
          state.editing = null;
          state.preview = null;
          state.testStatus = null;
          state.msg = isNew ? 'Created.' : 'Saved.';
          state.msgType = 'ok';
          return loadPosts();
        })
        .catch(function (err) { state.msg = err.message; state.msgType = 'error'; render(); });
    });
  }

  // Reads the current Sections editor rows straight from the DOM — used
  // both for form submission and to preserve in-progress edits across a
  // re-render triggered by Add/Remove card (state.editing.sections is
  // only otherwise updated on submit, same as every other field here).
  // rows (real date values + task + time) are the only thing persisted —
  // resolveScheduledPostEmbed() does the date-grouping/formatting from
  // this raw data server-side, so there's no derived markdown text to
  // keep in sync here.
  function readSectionsFromDom(scope) {
    return Array.prototype.map.call((scope || document).querySelectorAll('.section-row'), function (row) {
      var dayRows = Array.prototype.map.call(row.querySelectorAll('.day-row'), function (dr) {
        return {
          date: dr.querySelector('.js-day-date').value,
          task: dr.querySelector('.js-day-task').value,
          time: dr.querySelector('.js-day-time').value,
        };
      });
      return {
        title: row.querySelector('.js-section-title').value,
        rows: dayRows,
      };
    });
  }

  // dispatch_order has no form input of its own — it's only ever set via
  // the ▲/▼ buttons on the post list (see movePost), never typed. Read
  // straight from state.editing (unaffected by whatever's on the form)
  // rather than defaulting to 0 here, or saving any OTHER field through
  // the normal form/Save button would silently reset a post's custom
  // order back to 0 — a real bug caught before shipping the up/down
  // buttons, not a hypothetical one: this function is what both the
  // final Submit and every mid-edit syncEditingFromForm() call route
  // through, and neither has any other way to know the post's order.
  function readFormPayload(form) {
    var fd = new FormData(form);
    var locked = form.getAttribute('data-locked-content') === '1';
    var e = state.editing || {};
    var payload = {
      source: fd.get('source') || 'custom',
      dispatch_order: state.editing.dispatch_order || 0,
      platform: fd.get('platform') === 'telegram' ? 'telegram' : 'discord',
      channel_name: (fd.get('channel_name') || '').trim(),
      webhook_url: (fd.get('webhook_url') || '').trim(),
      test_webhook_url: (fd.get('test_webhook_url') || '').trim(),
      telegram_chat_id: (fd.get('telegram_chat_id') || '').trim(),
      telegram_test_chat_id: (fd.get('telegram_test_chat_id') || '').trim(),
      title: (fd.get('title') || '').trim(),
      body: (fd.get('body') || '').trim(),
      color: parseInt((fd.get('color') || '#8b5cf6').replace('#', ''), 16),
      sections: readSectionsFromDom(form),
      tag_everyone: fd.get('tag_everyone') === 'on',
      extra_mentions: (fd.get('extra_mentions') || '').trim(),
      schedule_type: fd.get('schedule_type'),
      schedule_time: fd.get('schedule_time'),
      schedule_date: fd.get('schedule_date') || null,
      schedule_day_of_week: fd.get('schedule_day_of_week') != null ? Number(fd.get('schedule_day_of_week')) : null,
      schedule_day_of_month: fd.get('schedule_day_of_month') != null ? Number(fd.get('schedule_day_of_month')) : null,
      enabled: fd.get('enabled') === 'on',
    };
    if (locked) {
      // Content isn't in the form for built-in posts (see renderForm), so
      // carry the stored values through unchanged.
      payload.source = e.source;
      payload.title = e.title || '';
      payload.body = e.body || '';
      payload.color = e.color;
      payload.sections = e.sections || null;
    }
    return payload;
  }

  // Merges every current field's value from the live DOM into
  // state.editing — needed before any handler that calls render() for a
  // reason other than form submission (changing Source/Frequency, or
  // adding/removing a card or day row), since renderForm() rebuilds the
  // whole form from state.editing alone. Without this, state.editing only
  // has whatever it started with (empty, for a new post) plus whichever
  // single field a given handler happens to set directly — so a
  // re-render would silently blank out anything else already typed
  // (Title, Body, webhook, other cards' content, etc.). Confirmed as a
  // real bug this way, not just a theoretical risk: typing a header
  // Title/Body then clicking "+ Add day" emptied them straight back out
  // before this existed.
  function syncEditingFromForm() {
    var form = document.getElementById('post-form');
    if (form) Object.assign(state.editing, readFormPayload(form));
  }

  function init() {
    if (DEV_BYPASS) {
      state.authorized = true;
      startTeam();
      return;
    }
    if (!window.netlifyIdentity) {
      document.getElementById('root').innerHTML = '<div class="wrap"><div id="gate"><p>Netlify Identity failed to load.</p></div></div>';
      return;
    }
    function applyIdentityUser(user) {
      var roles = (user && user.app_metadata && user.app_metadata.roles) || [];
      state.authorized = roles.indexOf('admin') !== -1;
      render();
      if (state.authorized) startTeam();
    }

    // A real, reported bug: signing in with a genuinely-authorized admin
    // account still briefly showed "not authorized for /team" (sometimes
    // with a blank email too), self-correcting only on a manual page
    // refresh. The user object netlifyIdentity's own 'init'/'login'
    // events hand over — especially right after the Google OAuth
    // redirect completes, or right after a role was just granted in the
    // Netlify dashboard — can be a stale or not-yet-fully-resolved
    // snapshot (missing app_metadata.roles it should have). Applying
    // that snapshot immediately (below) is still correct for the common
    // case, but user.jwt(true) then forces a real token refresh against
    // the server, re-resolving app_metadata from the actual source of
    // truth — re-applying whatever THAT returns silently corrects a
    // stale first snapshot instead of leaving the person stuck looking
    // unauthorized until they think to reload themselves.
    function applyIdentityUserAndRefresh(user) {
      applyIdentityUser(user);
      if (user && typeof user.jwt === 'function') {
        user.jwt(true).then(function () {
          applyIdentityUser(window.netlifyIdentity.currentUser());
        }).catch(function () { /* keep whatever the initial snapshot already said */ });
      }
    }

    window.netlifyIdentity.on('init', applyIdentityUserAndRefresh);
    window.netlifyIdentity.on('login', applyIdentityUserAndRefresh);
    window.netlifyIdentity.on('logout', function () {
      state.authorized = false;
      state.posts = [];
      state.access = null; state.teamStarted = false;
      render();
    });
    window.netlifyIdentity.init();
  }

  init();
})();
