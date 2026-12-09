// GET  /api/team-schedule?batch=C  -> what's loaded for that batch (dates,
//                                     subject columns, the last few days)
// POST /api/team-schedule {batch, text, publish}
//      -> checks a pasted schedule table and returns a day-by-day preview
//         (new / replaces / unchanged, ticks that would be lost, warnings,
//         errors). With publish: true and no errors, it also loads it.
//
// The /team "Schedule" tab (2026-12-02): the team pastes a PDF plus a
// ready-made prompt into any AI chat, gets back a CSV table, pastes it here,
// checks the preview and publishes. Loading works exactly like
// scripts/load-schedule.mjs: every date in the table is fully replaced for
// that batch (so a cell cleared in a corrected table really disappears) and
// no other date or batch is touched. Admin only.
import { getSupabase, json, requireAdmin, fetchAllRows, todayIST } from './lib/supabase.js';
import { requireSection } from './lib/team-access.js';
import { getBatchConfig, batchTitles } from './lib/batches.js';
import { parseCsv } from './lib/csv.js';

// Subject names the tracker already knows (gate-da-subjects.js plus the
// three extra columns batches use). Anything else is allowed but warned
// about, since it shows as its own row in "Progress by subject".
const KNOWN_SUBJECTS = [
  'Linear Algebra', 'Probability', 'Statistics', 'Calculus', 'Machine Learning', 'AI',
  'DBMS', 'Python', 'Data Structures', 'Algorithms', 'AI (Logic)', 'Quiz & Test Series', 'Revision',
];
const EMPTY_CELL = /^(-|–|—|n\/?a|none|nil|\.)$/i;
const MAX_DAYS = 120;

function cleanCell(v) {
  const s = String(v == null ? '' : v).replace(/\s*\n\s*/g, ' ').replace(/\s+/g, ' ').trim();
  return EMPTY_CELL.test(s) ? '' : s;
}

// DD/MM/YYYY (the format the prompt asks for) or YYYY-MM-DD; rejects dates
// that don't exist (31/02/2027).
function parseDate(v) {
  const s = String(v || '').trim();
  let y, m, d, x;
  if ((x = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/))) { d = +x[1]; m = +x[2]; y = +x[3]; }
  else if ((x = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) { y = +x[1]; m = +x[2]; d = +x[3]; }
  else return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
}

// What the AI chat replies with often has a ``` fence, a line of chatter
// around it, or tabs (pasted from a spreadsheet). Keep just the table.
function readTable(text) {
  let t = String(text || '').replace(/\r/g, '');
  const fence = t.match(/```[a-z]*\n([\s\S]*?)```/i);
  if (fence) t = fence[1];
  const lines = t.split('\n');
  const start = lines.findIndex(l => /^\s*"?date"?\s*[,\t]/i.test(l));
  if (start < 0) return null;
  const body = lines.slice(start).join('\n');
  const rows = lines[start].includes('\t') && !lines[start].includes(',')
    ? body.split('\n').filter(l => l.trim()).map(l => l.split('\t').map(c => c.replace(/^"(.*)"$/, '$1')))
    : parseCsv(body);
  return rows.filter(r => r.some(c => String(c).trim()));
}

async function check(supabase, batch, text) {
  const errors = [], warnings = [];
  const rows = readTable(text);
  if (!rows || rows.length < 2) {
    return { errors: ['Couldn\'t find the table. It must start with a header line beginning "Date", then one line per day.'], warnings, days: [] };
  }
  const header = rows[0].map(cleanCell);
  const cols = [];
  const seen = new Set();
  header.slice(1).forEach((name, i) => {
    if (!name) return;
    if (seen.has(name.toLowerCase())) { errors.push('The subject column "' + name + '" appears twice. Put both tasks in one cell, joined with "; ".'); return; }
    seen.add(name.toLowerCase());
    cols.push({ name, col: i + 1 });
  });
  if (!cols.length) errors.push('The header has no subject columns after "Date".');

  // Subjects this batch already uses (so a column like "Revision" that the
  // batch has had before isn't flagged as new).
  const used = await fetchAllRows(() => supabase.from('schedule_tasks').select('subject').eq('batch', batch));
  const usedSet = new Set(used.map(r => r.subject));
  for (const c of cols) {
    const exact = KNOWN_SUBJECTS.concat([...usedSet]).find(k => k === c.name);
    if (exact) continue;
    const near = KNOWN_SUBJECTS.find(k => k.toLowerCase() === c.name.toLowerCase());
    if (near) { errors.push('Write "' + near + '" exactly (capitals matter), not "' + c.name + '".'); continue; }
    warnings.push('"' + c.name + '" is a new subject column. It will show as its own row in Progress by subject. If it should be one of ' + KNOWN_SUBJECTS.join(', ') + ', rename the column.');
  }

  const days = [];
  const dateSeen = new Set();
  rows.slice(1).forEach((r, i) => {
    const raw = String(r[0] || '').trim();
    const iso = parseDate(raw);
    if (!iso) { errors.push('Line ' + (i + 2) + ': "' + raw + '" isn\'t a date in DD/MM/YYYY form.'); return; }
    if (dateSeen.has(iso)) { errors.push(raw + ' appears twice. One line per day.'); return; }
    dateSeen.add(iso);
    if (r.length > header.length) {
      const extra = r.slice(header.length).map(cleanCell).filter(Boolean);
      if (extra.length) errors.push(raw + ' has more cells than the header has columns (often a comma inside a task that isn\'t wrapped in quotes).');
    }
    const tasks = [];
    for (const c of cols) {
      const v = cleanCell(r[c.col]);
      if (v) tasks.push({ subject: c.name, text: v, position: c.col });
    }
    days.push({ date: iso, tasks });
  });
  if (days.length > MAX_DAYS) errors.push('That\'s ' + days.length + ' days. Publish at most ' + MAX_DAYS + ' at a time.');
  days.sort((a, b) => a.date < b.date ? -1 : 1);
  if (!days.length) return { errors: errors.length ? errors : ['No days found under the header.'], warnings, days };

  const dates = days.map(d => d.date);
  const [existingTasks, existingDays, students] = await Promise.all([
    fetchAllRows(() => supabase.from('schedule_tasks').select('date, subject, task_text, position').eq('batch', batch).in('date', dates).order('position')),
    fetchAllRows(() => supabase.from('schedule_days').select('date').eq('batch', batch).in('date', dates)),
    fetchAllRows(() => supabase.from('students').select('email').eq('batch', batch)),
  ]);
  const studentSet = new Set(students.map(s => s.email));
  const ticks = await fetchAllRows(() => supabase.from('task_progress').select('email, date, subject, task_text').eq('completed', true).in('date', dates));
  const byDate = {};
  existingTasks.forEach(t => (byDate[t.date] = byDate[t.date] || []).push({ subject: t.subject, text: t.task_text }));
  const dayExists = new Set(existingDays.map(d => d.date));

  const today = todayIST();
  let pastNew = 0;
  for (const d of days) {
    const old = byDate[d.date] || [];
    const exists = dayExists.has(d.date) || old.length > 0;
    const key = t => t.subject + '\u0000' + t.text;
    const newKeys = new Set(d.tasks.map(key));
    const same = exists && old.length === d.tasks.length && old.every(t => newKeys.has(key(t)));
    d.status = !exists ? 'new' : same ? 'same' : 'replace';
    if (exists && !same) d.before = old;
    // A tick only lives on while its exact subject + task text is still there.
    const lost = ticks.filter(t => t.date === d.date && studentSet.has(t.email) && !newKeys.has(t.subject + '\u0000' + t.task_text));
    d.lostTicks = lost.length;
    d.lostStudents = new Set(lost.map(t => t.email)).size;
    if (!d.tasks.length) d.rest = true;
    if (d.date < today && d.status === 'new') pastNew++;
  }
  const lostTotal = days.reduce((n, d) => n + d.lostTicks, 0);
  if (lostTotal) warnings.push(lostTotal + ' ticks by students on these dates are on tasks this table removes or rewords. Those students lose them (and possibly their streak). Keep the old task text unless the change is intended.');
  if (pastNew) warnings.push(pastNew + ' new day' + (pastNew === 1 ? ' is' : 's are') + ' in the past. Check the dates (especially the year).');
  const rest = days.filter(d => d.rest).length;
  if (rest) warnings.push(rest + ' day' + (rest === 1 ? ' has' : 's have') + ' no tasks and will show as a rest day.');

  return { errors, warnings, days, columns: cols.map(c => c.name) };
}

async function publish(supabase, batch, days) {
  const dates = days.map(d => d.date);
  const { error: e1 } = await supabase.from('schedule_days').upsert(dates.map(date => ({ date, batch })), { onConflict: 'date,batch' });
  if (e1) throw new Error('schedule_days: ' + e1.message);
  const { error: e2 } = await supabase.from('schedule_tasks').delete().eq('batch', batch).in('date', dates);
  if (e2) throw new Error('schedule_tasks delete: ' + e2.message);
  const rows = [];
  days.forEach(d => d.tasks.forEach(t => rows.push({ date: d.date, subject: t.subject, task_text: t.text, position: t.position, batch })));
  if (rows.length) {
    const { error: e3 } = await supabase.from('schedule_tasks').insert(rows);
    if (e3) throw new Error('schedule_tasks insert: ' + e3.message);
  }
  return rows.length;
}

export async function handler(event, context) {
  const auth = await requireSection(context, 'schedule');
  if (!auth.authorized) return auth.response;
  const supabase = getSupabase();
  const TITLES = batchTitles(await getBatchConfig(supabase));
  const BATCHES = Object.keys(TITLES);

  if (event.httpMethod === 'GET') {
    const batch = (event.queryStringParameters || {}).batch;
    if (!BATCHES.includes(batch)) return json(400, { error: 'unknown batch' });
    try {
      const [days, tasks] = await Promise.all([
        fetchAllRows(() => supabase.from('schedule_days').select('date').eq('batch', batch).order('date')),
        fetchAllRows(() => supabase.from('schedule_tasks').select('date, subject, task_text, position').eq('batch', batch).order('date').order('position')),
      ]);
      // Columns in the order this batch's schedule uses them, most recent first
      // seen last, so the prompt can suggest the same header.
      const firstPos = {};
      tasks.forEach(t => { if (!(t.subject in firstPos) || t.position < firstPos[t.subject]) firstPos[t.subject] = t.position; });
      const subjects = Object.keys(firstPos).sort((a, b) => firstPos[a] - firstPos[b]);
      const lastDate = days.length ? days[days.length - 1].date : null;
      const recentDates = days.slice(-7).map(d => d.date);
      const recent = recentDates.map(date => ({ date, tasks: tasks.filter(t => t.date === date).map(t => ({ subject: t.subject, text: t.task_text })) }));
      return json(200, {
        batch, label: TITLES[batch], batches: TITLES,
        firstDate: days.length ? days[0].date : null, lastDate, dayCount: days.length, taskCount: tasks.length,
        subjects, knownSubjects: KNOWN_SUBJECTS, recent, today: todayIST(),
      });
    } catch (e) {
      return json(500, { error: e.message });
    }
  }

  if (event.httpMethod === 'POST') {
    let body;
    try { body = JSON.parse(event.body || '{}'); } catch { return json(400, { error: 'invalid JSON' }); }
    const batch = body.batch;
    if (!BATCHES.includes(batch)) return json(400, { error: 'unknown batch' });
    if (typeof body.text !== 'string' || !body.text.trim()) return json(400, { error: 'Paste the table first.' });
    if (body.text.length > 200000) return json(400, { error: 'That paste is too long.' });
    try {
      const result = await check(supabase, batch, body.text);
      if (!body.publish) return json(200, result);
      if (result.errors.length) return json(400, Object.assign({ error: 'Fix the errors before publishing.' }, result));
      const changed = result.days.filter(d => d.status !== 'same');
      const taskCount = changed.length ? await publish(supabase, batch, changed) : 0;
      return json(200, Object.assign(result, { published: { days: changed.length, tasks: taskCount, unchanged: result.days.length - changed.length } }));
    } catch (e) {
      return json(500, { error: e.message });
    }
  }

  return json(405, { error: 'method not allowed' });
}
