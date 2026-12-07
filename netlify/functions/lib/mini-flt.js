// Free test promo (2026-11-23 as the Mini FLT; since 2026-12-06 AIMT 1,
// All India Mock Test 1; the name is a setting). One settings object, stored in
// site_settings.mini_flt (JSONB) and edited in /team > Site data > Settings.
// Shown as a banner on the test series page and home page, and as a strip on
// the progress tracker. DEFAULT is used until the column exists or nothing has
// been saved; keep it in sync with the copies in gate-da-test-series.html,
// index.html and progress.js.
export const MINI_FLT_DEFAULT = {
  enabled: true,
  name: 'Mini FLT',
  full: false,
  topics: ['Linear Algebra', 'Python', 'Machine Learning'],
  url: 'https://learn.taai.live/learn/home/Mixed-Subject-Wise-Test/section/766425/lesson/4936517?embedPlayer=1&disableLessonChange=true&visitorFlow=true',
  minutes: 90,
};

// Returns { value } or { error }.
export function cleanMiniFlt(raw) {
  if (!raw || typeof raw !== 'object') return { error: 'invalid mini FLT settings' };
  const enabled = raw.enabled === true;
  const topics = (Array.isArray(raw.topics) ? raw.topics : [])
    .map(t => String(t == null ? '' : t).replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  if (topics.length > 6) return { error: 'at most 6 topics' };
  if (topics.some(t => t.length > 40)) return { error: 'each topic must be 40 characters or fewer' };
  const url = String(raw.url || '').trim();
  if (url && !/^https:\/\/learn\.taai\.live\//.test(url)) return { error: 'the test link must start with https://learn.taai.live/' };
  if (url.length > 600) return { error: 'the test link is too long' };
  // full: the whole GATE DA syllabus (2026-12-06, for AIMT); no topics needed.
  const full = raw.full === true;
  if (enabled && !full && !topics.length) return { error: 'add at least one topic before switching it on' };
  if (enabled && !url) return { error: 'add the test link before switching it on' };
  // Test length (2026-11-23), shown as "90-minute paper" / "90 min". Older
  // saved values have none: 90.
  let minutes = raw.minutes == null || raw.minutes === '' ? 90 : Number(raw.minutes);
  if (!Number.isInteger(minutes) || minutes < 10 || minutes > 300) return { error: 'test length must be a whole number of minutes, 10 to 300' };
  // Test name (2026-12-06, for AIMT 1, All India Mock Test 1). Older saved
  // values have none: 'Mini FLT', so the live site keeps the Mini FLT wording
  // until the name is changed in /team.
  const name = String(raw.name == null ? '' : raw.name).replace(/\s+/g, ' ').trim() || 'Mini FLT';
  if (name.length > 30) return { error: 'the test name must be 30 characters or fewer' };
  // Questions and marks (2026-12-07, Mini AIMT 1: 32 questions, 50 marks),
  // optional; shown on the card when set.
  const count = (v, max, what) => {
    if (v == null || v === '') return { v: null };
    const x = Number(v);
    if (!Number.isInteger(x) || x < 1 || x > max) return { error: what + ' must be a whole number from 1 to ' + max };
    return { v: x };
  };
  const q = count(raw.questions, 200, 'questions'); if (q.error) return { error: q.error };
  const mk = count(raw.marks, 300, 'marks'); if (mk.error) return { error: mk.error };
  // Last day (2026-12-07, Mini AIMT 1 till Dec 10): optional YYYY-MM-DD (IST).
  // After that day everything hides by itself.
  const until = String(raw.until || '').trim() || null;
  if (until && !/^\d{4}-\d{2}-\d{2}$/.test(until)) return { error: 'the last day must be a date' };
  return { value: { enabled, name, full, topics, url, minutes, questions: q.v, marks: mk.v, until } };
}

// What the public endpoint returns, from a site_settings row (or null).
export function publicMiniFlt(row) {
  if (!row || !Object.prototype.hasOwnProperty.call(row, 'mini_flt') || row.mini_flt == null) return MINI_FLT_DEFAULT;
  const c = cleanMiniFlt(row.mini_flt);
  const v = c.value || MINI_FLT_DEFAULT;
  // Past its last day (IST): switched off.
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  return v.until && today > v.until ? Object.assign({}, v, { enabled: false }) : v;
}

// The rolling strip at the top of the pages (2026-11-23), stored in
// site_settings.top_strip (JSONB, manual SQL in schema.sql). mode 'mini_flt':
// built from the Mini FLT setting, a tap opens the Mini FLT card. mode
// 'custom': your own message + button text + link, a tap goes to the link.
// style 'light' (yellow) or 'dark' on the main pages; the tracker is always dark.
export const TOP_STRIP_DEFAULT = { enabled: true, mode: 'mini_flt', message: '', button: '', url: '', style: 'light' };

export function cleanTopStrip(raw) {
  if (!raw || typeof raw !== 'object') return { error: 'invalid strip settings' };
  const enabled = raw.enabled === true;
  const mode = raw.mode === 'custom' ? 'custom' : 'mini_flt';
  const style = raw.style === 'dark' ? 'dark' : 'light';
  const message = String(raw.message || '').replace(/\s+/g, ' ').trim();
  const button = String(raw.button || '').replace(/\s+/g, ' ').trim();
  const url = String(raw.url || '').trim();
  if (message.length > 200) return { error: 'the message must be 200 characters or fewer' };
  if (button.length > 30) return { error: 'the button text must be 30 characters or fewer' };
  if (url && !/^https:\/\//.test(url) && !/^\/[^/]/.test(url)) return { error: 'the link must start with https:// or be a page on this site like /gate-da-courses' };
  if (url.length > 600) return { error: 'the link is too long' };
  if (enabled && mode === 'custom' && !message) return { error: 'add the message before switching the strip on' };
  if (enabled && mode === 'custom' && !url) return { error: 'add the link before switching the strip on' };
  return { value: { enabled, mode, message, button, url, style } };
}

export function publicTopStrip(row) {
  if (!row || !Object.prototype.hasOwnProperty.call(row, 'top_strip') || row.top_strip == null) return TOP_STRIP_DEFAULT;
  const c = cleanTopStrip(row.top_strip);
  return c.value || TOP_STRIP_DEFAULT;
}
