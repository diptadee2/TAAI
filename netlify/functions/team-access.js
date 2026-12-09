// /team permissions (2026-12-09), see lib/team-access.js.
// GET  -> { me: {email, owner, sections, limited}, sections: [[key,label]],
//          ready, people: {email: [sections]} (owners only) }
// PUT  {email, sections: [...] | null}  (owners only) -> sets one person's
//      sections; null removes them from the list (back to full access).
import { getSupabase, json, requireAdmin } from './lib/supabase.js';
import { TEAM_SECTIONS, SECTION_KEYS, accessFor, getAccessMap, clearAccessCache, isOwner } from './lib/team-access.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function handler(event, context) {
  const auth = requireAdmin(context);
  if (!auth.authorized) return auth.response;
  const supabase = getSupabase();
  const me = await accessFor(auth.user, supabase);

  if (event.httpMethod === 'GET') {
    clearAccessCache();
    const acc = await getAccessMap(supabase);
    const fresh = await accessFor(auth.user, supabase);
    return json(200, { me: fresh, sections: TEAM_SECTIONS, ready: acc.ready, people: fresh.owner ? acc.map : undefined });
  }

  if (event.httpMethod === 'PUT') {
    if (!me.owner) return json(403, { error: 'Only the owner can change who sees what.' });
    let body; try { body = JSON.parse(event.body || '{}'); } catch { return json(400, { error: 'invalid JSON' }); }
    const email = String(body.email || '').trim().toLowerCase();
    if (!EMAIL_RE.test(email)) return json(400, { error: 'Enter a valid email address.' });
    if (isOwner(email)) return json(400, { error: 'Owners always see everything.' });
    const { data: row, error: e1 } = await supabase.from('site_settings').select('team_access').eq('id', 'main').maybeSingle();
    if (e1) return json(500, { error: /team_access/.test(e1.message) ? 'Team access isn\'t set up yet: run the SQL at the end of supabase/schema.sql.' : e1.message });
    const map = Object.assign({}, (row && row.team_access) || {});
    if (body.sections === null) delete map[email];
    else if (Array.isArray(body.sections)) map[email] = [...new Set(body.sections.filter(s => SECTION_KEYS.includes(s)))];
    else return json(400, { error: 'sections must be a list or null' });
    const { error: e2 } = await supabase.from('site_settings').upsert({ id: 'main', team_access: map, updated_at: new Date().toISOString() }, { onConflict: 'id' });
    if (e2) return json(500, { error: e2.message });
    clearAccessCache();
    return json(200, { people: map });
  }

  return json(405, { error: 'method not allowed' });
}
