// GET    /api/site-notes                 -> list every note row
// POST   /api/site-notes   { ... }        -> create one
// PUT    /api/site-notes   { id, ... }    -> update one
// DELETE /api/site-notes?id=...           -> remove one
//
// Backs /team's Site data > Notes sub-tab — role-gated (see requireAdmin
// in lib/supabase.js) CRUD for site_notes, which mirrors sheets/notes.csv
// (downloadable PDF notes per subject, read live by
// gate-da-free-notes.html through site-resources-public.js since 2026-10-15).
import { getSupabase, json, requireAdmin, SITE_DATA_SUBJECT_IDS } from './lib/supabase.js';
import { requireSection } from './lib/team-access.js';

function sanitizeDate(v) {
  if (typeof v !== 'string') return null;
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}

function validateBody(body) {
  if (!SITE_DATA_SUBJECT_IDS.includes(body.subject)) return 'invalid subject';
  return null;
}

function rowFromBody(body) {
  return {
    subject: body.subject,
    title: body.title || null,
    description: body.description || null,
    file_url: body.file_url || null,
    posted_on: sanitizeDate(body.posted_on),
    show_date: body.show_date !== 'no' && body.show_date !== false,
  };
}
// Before the show_date column exists (manual SQL), save without it, unless
// the date is being hidden (that needs the column).
const noShowDate = (e) => e && /show_date/.test(e.message || '') && /column|schema/i.test(e.message || '');
const NEEDS_SQL = 'Hiding the date needs a one-time database update first (show_date column, see the end of supabase/schema.sql).';
function withoutShowDate(row) { const r = { ...row }; delete r.show_date; return r; }

export async function handler(event, context) {
  const auth = await requireSection(context, 'resources');
  if (!auth.authorized) return auth.response;

  const supabase = getSupabase();

  if (event.httpMethod === 'GET') {
    const { data, error } = await supabase.from('site_notes').select('*').order('subject', { ascending: true }).order('posted_on', { ascending: false });
    if (error) return json(500, { error: error.message });
    return json(200, { rows: data });
  }

  if (event.httpMethod === 'POST') {
    let body;
    try { body = JSON.parse(event.body || '{}'); } catch { return json(400, { error: 'invalid JSON' }); }
    const err = validateBody(body);
    if (err) return json(400, { error: err });

    const newRow = rowFromBody(body);
    let { data, error } = await supabase.from('site_notes').insert(newRow).select().maybeSingle();
    if (noShowDate(error)) {
      if (newRow.show_date === false) return json(400, { error: NEEDS_SQL });
      ({ data, error } = await supabase.from('site_notes').insert(withoutShowDate(newRow)).select().maybeSingle());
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

    const row = { ...rowFromBody(body), updated_at: new Date().toISOString() };
    let { data, error } = await supabase.from('site_notes').update(row).eq('id', body.id).select().maybeSingle();
    if (noShowDate(error)) {
      if (row.show_date === false) return json(400, { error: NEEDS_SQL });
      ({ data, error } = await supabase.from('site_notes').update(withoutShowDate(row)).eq('id', body.id).select().maybeSingle());
    }
    if (error) return json(500, { error: error.message });
    if (!data) return json(404, { error: 'not found' });
    return json(200, { row: data });
  }

  if (event.httpMethod === 'DELETE') {
    const id = event.queryStringParameters?.id;
    if (!id) return json(400, { error: 'id is required' });
    const { error } = await supabase.from('site_notes').delete().eq('id', id);
    if (error) return json(500, { error: error.message });
    return json(200, { ok: true });
  }

  return json(405, { error: 'method not allowed' });
}
