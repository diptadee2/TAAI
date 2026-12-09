// /team > Students > Batches (2026-12-04): the batch list as a setting
// (lib/batches.js). GET -> { config, saved, setupError, stats }; PUT { config }.
import { getSupabase, json, requireAdmin, fetchAllRows } from './lib/supabase.js';
import { requireSection, SECTION_KEYS } from './lib/team-access.js';
import { BUILTIN_BATCHES, cleanBatchConfig, forgetBatchConfig } from './lib/batches.js';

export async function handler(event, context) {
  const auth = await requireSection(context, event.httpMethod === 'GET' ? SECTION_KEYS : 'batches');
  if (!auth.authorized) return auth.response;
  const supabase = getSupabase();

  if (event.httpMethod === 'GET') {
    const { data, error } = await supabase.from('site_settings').select('batches').eq('id', 'main').maybeSingle();
    let config = BUILTIN_BATCHES, saved = false;
    if (!error && data && data.batches) { try { config = cleanBatchConfig(data.batches); saved = true; } catch (e) { /* show built-in */ } }
    // Students and loaded schedule per batch, so the team can see what's ready.
    const stats = {};
    try {
      const [students, days] = await Promise.all([
        fetchAllRows(() => supabase.from('students').select('batch')),
        fetchAllRows(() => supabase.from('schedule_days').select('batch, date')),
      ]);
      for (const s of students) { const b = s.batch || 'C'; (stats[b] = stats[b] || { students: 0, days: 0, first: null, last: null }).students++; }
      for (const d of days) {
        const st = (stats[d.batch] = stats[d.batch] || { students: 0, days: 0, first: null, last: null });
        st.days++;
        if (!st.first || d.date < st.first) st.first = d.date;
        if (!st.last || d.date > st.last) st.last = d.date;
      }
    } catch (e) { /* numbers are a nicety */ }
    return json(200, { config, saved, setupError: error ? error.message : null, stats });
  }

  if (event.httpMethod === 'PUT') {
    let body;
    try { body = JSON.parse(event.body || '{}'); } catch { return json(400, { error: 'invalid JSON' }); }
    let config;
    try { config = cleanBatchConfig(body.config); } catch (e) { return json(400, { error: e.message }); }
    const { error } = await supabase.from('site_settings').upsert({ id: 'main', batches: config, updated_at: new Date().toISOString() }, { onConflict: 'id' });
    if (error) {
      if (/batches/.test(error.message)) return json(400, { error: 'Run the one-line SQL for batches first (end of supabase/schema.sql).' });
      return json(500, { error: error.message });
    }
    forgetBatchConfig();
    return json(200, { config });
  }
  return json(405, { error: 'method not allowed' });
}
