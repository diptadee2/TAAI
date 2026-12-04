// Batches as a setting (2026-12-04): the list of batches, their names, day
// counter, marks target and whether students can see/join them, edited in
// /team > Students > Batches and stored in site_settings.batches (JSONB), so
// a new batch can go live without a deploy. The built-in list below is what
// the site used before (C and D) and is used until something is saved, or if
// the setting can't be read.
//
// Each batch: { id: one capital letter (stored on students/schedule rows,
// never shown), label: name in the batch picker, title: heading on the
// tracker, days: program length, count: 'start' (Day 1 = start date) or
// 'exam' (counts up to examDate: Day <days> is the day before the exam), start: Day 1 for
// 'start', scheduleStart: first month with a schedule (YYYY-MM),
// targetMarks / marksNote: the plan card, live: shown and joinable }.
// guestDefault: the batch a visitor without an account sees first.

export const BUILTIN_BATCHES = {
  guestDefault: 'D',
  batches: [
    { id: 'C', label: 'Batch C', title: '180 Days Batch C', days: 180, count: 'start', start: '2026-08-01', examDate: null, scheduleStart: '2026-08', targetMarks: 85, marksNote: '+15 marks aptitude', live: true },
    { id: 'D', label: '120 Days - 70 Marks', title: '120 Days - 70 Marks', days: 120, count: 'exam', start: null, examDate: '2027-02-06', scheduleStart: '2026-10', targetMarks: 70, marksNote: '', live: true },
  ],
};

export const DEFAULT_EXAM_DATE = '2027-02-06'; // GATE DA 2027
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-\d{2}$/;
const str = (v, max) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);

// Validates a whole config. Throws a plain-language error for /team.
export function cleanBatchConfig(raw) {
  if (!raw || !Array.isArray(raw.batches)) throw new Error('No batches given.');
  const seen = new Set();
  const batches = raw.batches.map((b, i) => {
    const id = str(b.id, 1).toUpperCase();
    if (!/^[A-Z]$/.test(id)) throw new Error('Batch ' + (i + 1) + ': the code must be one letter, A to Z.');
    if (seen.has(id)) throw new Error('Two batches use the code ' + id + '.');
    seen.add(id);
    const label = str(b.label, 40);
    if (!label) throw new Error('Batch ' + id + ': give it a name.');
    const title = str(b.title, 60) || label;
    const days = Math.round(Number(b.days));
    if (!(days >= 1 && days <= 400)) throw new Error('Batch ' + id + ': length must be 1 to 400 days.');
    const count = b.count === 'exam' ? 'exam' : 'start';
    const start = DATE.test(String(b.start || '')) ? String(b.start) : null;
    if (count === 'start' && !start) throw new Error('Batch ' + id + ': pick the date of Day 1.');
    let scheduleStart = MONTH.test(String(b.scheduleStart || '')) ? String(b.scheduleStart) : (start ? start.slice(0, 7) : null);
    if (!scheduleStart) throw new Error('Batch ' + id + ': pick the first month of its schedule.');
    const t = Number(b.targetMarks);
    const targetMarks = Number.isFinite(t) && t > 0 ? Math.min(100, Math.round(t)) : 0;
    const examDate = DATE.test(String(b.examDate || '')) ? String(b.examDate) : DEFAULT_EXAM_DATE;
    return { id, label, title, days, count, start: count === 'start' ? start : null, examDate: count === 'exam' ? examDate : null, scheduleStart, targetMarks, marksNote: str(b.marksNote, 40), live: b.live !== false };
  });
  for (const must of ['C', 'D']) if (!seen.has(must)) throw new Error('Batch ' + must + ' has students and can’t be removed. Hide it instead (switch off "Live").');
  const guestDefault = str(raw.guestDefault, 1).toUpperCase();
  const def = batches.find((b) => b.id === guestDefault);
  if (!def) throw new Error('Pick which batch visitors see first.');
  if (!def.live) throw new Error('The batch visitors see first has to be live.');
  return { guestDefault, batches };
}

let cache = null, cacheAt = 0;
const TTL = 60 * 1000;
// Other on/off settings from the same row, read in the same query
// (2026-12-05: the 2 AM Club banner on the tracker, switched in /team).
let flags = { clubBannerOn: false };

// The saved config, or the built-in one. Cached for a minute per server.
export async function getBatchConfig(supabase) {
  if (cache && Date.now() - cacheAt < TTL) return cache;
  let cfg = BUILTIN_BATCHES;
  try {
    // select('*') so a column that doesn't exist yet can't fail the query.
    const { data, error } = await supabase.from('site_settings').select('*').eq('id', 'main').maybeSingle();
    if (!error && data) flags = { clubBannerOn: data.club_banner_on === true };
    if (!error && data && data.batches) cfg = cleanBatchConfig(data.batches);
  } catch (e) { /* not set up yet, or bad data: keep the built-in list */ }
  cache = cfg; cacheAt = Date.now();
  return cfg;
}
export function forgetBatchConfig() { cache = null; }
// The flags read alongside the batch list (call after getBatchConfig).
export function siteFlags() { return flags; }

export const liveBatchIds = (cfg) => cfg.batches.filter((b) => b.live).map((b) => b.id);
export const allBatchIds = (cfg) => cfg.batches.map((b) => b.id);
export function batchTitles(cfg) {
  const out = {};
  for (const b of cfg.batches) out[b.id] = b.title;
  return out;
}
// A batch a new student can join: the one asked for if it's live, else the
// visitor default.
export function joinableBatch(cfg, asked) {
  const id = String(asked || '').toUpperCase();
  return liveBatchIds(cfg).includes(id) ? id : cfg.guestDefault;
}
