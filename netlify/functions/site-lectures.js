// GET    /api/site-lectures                -> list every lecture row
// POST   /api/site-lectures   { ... }       -> create one
// PUT    /api/site-lectures   { id, ... }   -> update one
// DELETE /api/site-lectures?id=...          -> remove one
//
// Backs /team's Site data > Lectures sub-tab — role-gated (see requireAdmin
// in lib/supabase.js) CRUD for site_lectures, which mirrors
// sheets/lectures.csv (video + slides links per subject, read live by
// gate-da-free-notes.html through site-resources-public.js since 2026-10-15).
import { getSupabase, json, requireAdmin, SITE_DATA_SUBJECT_IDS } from './lib/supabase.js';
import { requireSection } from './lib/team-access.js';
import { youtubePublishDate } from './lib/youtube-date.js';

// "Posted on" left blank: use the day the video went public on YouTube.
async function fillPostedOn(row) {
  if (!row.posted_on && row.youtube_url) row.posted_on = await youtubePublishDate(row.youtube_url);
  return row;
}

function sanitizeDate(v) {
  if (typeof v !== 'string') return null;
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}
function sanitizeInt(v) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : null;
}

function validateBody(body) {
  if (!SITE_DATA_SUBJECT_IDS.includes(body.subject)) return 'invalid subject';
  return null;
}

function rowFromBody(body) {
  return {
    subject: body.subject,
    lecture_number: sanitizeInt(body.lecture_number),
    title: body.title || null,
    youtube_url: body.youtube_url || null,
    slides_url: body.slides_url || null,
    posted_on: sanitizeDate(body.posted_on),
    section: body.section === 'practice' ? 'practice' : 'lecture',
    show_date: body.show_date !== 'no' && body.show_date !== false,
  };
}
// Before the section / show_date columns exist (manual SQL), save without them.
// Hiding a date needs the show_date column, so that one is refused instead.
const noSection = (e) => e && /section|show_date/.test(e.message || '') && /column|schema/i.test(e.message || '');
const NEEDS_SQL = 'Hiding the date needs a one-time database update first (show_date column, see the end of supabase/schema.sql).';
function withoutSection(row) { const r = { ...row }; delete r.section; delete r.show_date; return r; }

export async function handler(event, context) {
  const auth = await requireSection(context, 'resources');
  if (!auth.authorized) return auth.response;

  const supabase = getSupabase();

  if (event.httpMethod === 'GET') {
    const { data, error } = await supabase.from('site_lectures').select('*').order('subject', { ascending: true }).order('lecture_number', { ascending: true });
    if (error) return json(500, { error: error.message });
    return json(200, { rows: data });
  }

  if (event.httpMethod === 'POST') {
    let body;
    try { body = JSON.parse(event.body || '{}'); } catch { return json(400, { error: 'invalid JSON' }); }
    const err = validateBody(body);
    if (err) return json(400, { error: err });

    const newRow = await fillPostedOn(rowFromBody(body));
    let { data, error } = await supabase.from('site_lectures').insert(newRow).select().maybeSingle();
    if (noSection(error)) {
      if (newRow.show_date === false && /show_date/.test(error.message)) return json(400, { error: NEEDS_SQL });
      ({ data, error } = await supabase.from('site_lectures').insert(withoutSection(newRow)).select().maybeSingle());
    }
    if (error) return json(500, { error: error.message });
    return json(200, { row: data });
  }

  if (event.httpMethod === 'PUT') {
    let body;
    try { body = JSON.parse(event.body || '{}'); } catch { return json(400, { error: 'invalid JSON' }); }
    if (!body.id) return json(400, { error: 'id is required' });
    const err = validateBody(body);
    if (err) return json(400, { error: err });

    // A new video link loads that video's date, unless the date was also
    // changed by hand in the same edit (then the typed date wins).
    const base = rowFromBody(body);
    const { data: before } = await supabase.from('site_lectures').select('youtube_url, posted_on').eq('id', body.id).maybeSingle();
    if (before && base.youtube_url && base.youtube_url !== before.youtube_url && base.posted_on === before.posted_on) {
      const d = await youtubePublishDate(base.youtube_url);
      if (d) base.posted_on = d;
    }
    const row = { ...(await fillPostedOn(base)), updated_at: new Date().toISOString() };
    let { data, error } = await supabase.from('site_lectures').update(row).eq('id', body.id).select().maybeSingle();
    if (noSection(error)) {
      if (row.show_date === false && /show_date/.test(error.message)) return json(400, { error: NEEDS_SQL });
      ({ data, error } = await supabase.from('site_lectures').update(withoutSection(row)).eq('id', body.id).select().maybeSingle());
    }
    if (error) return json(500, { error: error.message });
    if (!data) return json(404, { error: 'not found' });
    return json(200, { row: data });
  }

  if (event.httpMethod === 'DELETE') {
    const id = event.queryStringParameters?.id;
    if (!id) return json(400, { error: 'id is required' });
    const { error } = await supabase.from('site_lectures').delete().eq('id', id);
    if (error) return json(500, { error: error.message });
    return json(200, { ok: true });
  }

  return json(405, { error: 'method not allowed' });
}
