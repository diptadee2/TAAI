// Team to-dos (2026-12-10), rules in lib/team-todos.js.
// GET    ?from=YYYY-MM-DD&to=YYYY-MM-DD&who=<email>|all
//        -> { me, people, openable, todos, overdue }
// POST   { owner_email, title, notes, due_date, visibility } -> { todo }
// PATCH  { id, done? , title?, notes?, due_date?, visibility? } -> { todo }
// DELETE ?id=<id>
// PUT    { email, name, reports_to } | { email, remove: true }  (owners only)
//        -> { people }   sets who reports to whom
// Open to everyone with /team access (requireAdmin): every member has a calendar.
import { getSupabase, json, requireAdmin, todayIST } from './lib/supabase.js';
import { makeRules, norm, VISIBILITIES, superiorsOf } from './lib/team-todos.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const COLS = 'id, owner_email, created_by, title, notes, due_date, done, done_at, done_by, visibility, created_at, updated_at';
const notReady = msg => /team_todos|team_people/.test(String(msg || ''))
  ? "To-dos aren't set up yet: run the SQL at the end of supabase/schema.sql."
  : msg;

async function loadPeople(supabase) {
  const { data, error } = await supabase.from('site_settings').select('team_people').eq('id', 'main').maybeSingle();
  if (error) return { ready: false, people: {} };
  return { ready: true, people: (data && data.team_people) || {} };
}

export async function handler(event, context) {
  const auth = requireAdmin(context);
  if (!auth.authorized) return auth.response;
  const supabase = getSupabase();
  const meEmail = norm(auth.user && auth.user.email);
  if (!meEmail) return json(400, { error: 'Your sign-in has no email address.' });
  const { ready, people } = await loadPeople(supabase);
  const R = makeRules(meEmail, people);
  const q = event.queryStringParameters || {};
  let body = {};
  if (event.body) { try { body = JSON.parse(event.body); } catch { return json(400, { error: 'invalid JSON' }); } }
  const decorate = t => Object.assign({}, t, { can_edit: R.canEdit(t) });

  if (event.httpMethod === 'GET') {
    const from = DATE_RE.test(q.from || '') ? q.from : null;
    const to = DATE_RE.test(q.to || '') ? q.to : null;
    if (!from || !to) return json(400, { error: 'from and to dates are needed' });
    const who = q.who === 'all' ? 'all' : norm(q.who || meEmail);
    if (who !== 'all' && !R.canOpen(who)) return json(403, { error: "You can't open this person's calendar." });
    const today = todayIST();
    let main = supabase.from('team_todos').select(COLS).gte('due_date', from).lte('due_date', to).order('due_date').order('created_at').limit(1000);
    let late = supabase.from('team_todos').select(COLS).eq('done', false).lt('due_date', today).order('due_date').limit(300);
    if (who !== 'all') { main = main.eq('owner_email', who); late = late.eq('owner_email', who); }
    const [a, b] = await Promise.all([main, late]);
    if (a.error) return json(500, { error: notReady(a.error.message) });
    const todos = (a.data || []).filter(R.canSee).map(decorate);
    const overdue = b.error ? [] : (b.data || []).filter(R.canSee).map(decorate);
    return json(200, {
      me: { email: R.me, owner: R.owner, above: superiorsOf(R.me, people) },
      ready, people, openable: R.openable(), todos, overdue, today,
    });
  }

  if (event.httpMethod === 'POST') {
    const owner_email = norm(body.owner_email || meEmail);
    const title = String(body.title || '').trim().slice(0, 200);
    const notes = String(body.notes || '').trim().slice(0, 2000) || null;
    const due_date = String(body.due_date || '');
    const visibility = VISIBILITIES.includes(body.visibility) ? body.visibility : 'up';
    if (!EMAIL_RE.test(owner_email)) return json(400, { error: 'Pick whose calendar this goes on.' });
    if (!title) return json(400, { error: 'Write what needs doing.' });
    if (!DATE_RE.test(due_date)) return json(400, { error: 'Pick a date.' });
    if (!R.canAdd(owner_email, visibility)) {
      return json(403, { error: visibility === 'private' ? 'Only the person themselves can add an "Only me" to-do.' : "You can only add to-dos for yourself and the people below you." });
    }
    const { data, error } = await supabase.from('team_todos')
      .insert({ owner_email, created_by: R.me, title, notes, due_date, visibility }).select(COLS).single();
    if (error) return json(500, { error: notReady(error.message) });
    return json(200, { todo: decorate(data) });
  }

  if (event.httpMethod === 'PATCH' || event.httpMethod === 'DELETE') {
    const id = Number(event.httpMethod === 'DELETE' ? q.id : body.id);
    if (!Number.isInteger(id) || id <= 0) return json(400, { error: 'missing id' });
    const { data: t, error: e1 } = await supabase.from('team_todos').select(COLS).eq('id', id).maybeSingle();
    if (e1) return json(500, { error: notReady(e1.message) });
    if (!t || !R.canSee(t)) return json(404, { error: 'That to-do is gone.' });

    if (event.httpMethod === 'DELETE') {
      if (!R.canEdit(t)) return json(403, { error: 'Only whoever added this (or someone above them) can delete it.' });
      const { error } = await supabase.from('team_todos').delete().eq('id', id);
      if (error) return json(500, { error: error.message });
      return json(200, { ok: true });
    }

    const patch = {};
    if (typeof body.done === 'boolean') {
      patch.done = body.done;
      patch.done_at = body.done ? new Date().toISOString() : null;
      patch.done_by = body.done ? R.me : null;
    }
    const edits = ['title', 'notes', 'due_date', 'visibility'].filter(k => body[k] !== undefined);
    if (edits.length) {
      if (!R.canEdit(t)) return json(403, { error: 'Only whoever added this (or someone above them) can change it. You can still tick it done.' });
      if (body.title !== undefined) { patch.title = String(body.title).trim().slice(0, 200); if (!patch.title) return json(400, { error: 'Write what needs doing.' }); }
      if (body.notes !== undefined) patch.notes = String(body.notes || '').trim().slice(0, 2000) || null;
      if (body.due_date !== undefined) { if (!DATE_RE.test(String(body.due_date))) return json(400, { error: 'Pick a date.' }); patch.due_date = body.due_date; }
      if (body.visibility !== undefined) {
        if (!VISIBILITIES.includes(body.visibility)) return json(400, { error: 'unknown visibility' });
        if (body.visibility === 'private' && norm(t.owner_email) !== R.me) return json(403, { error: 'Only the person themselves can make a to-do "Only me".' });
        if (body.visibility === 'private' && norm(t.created_by) !== R.me) return json(403, { error: 'A to-do someone above you added can\'t be made "Only me".' });
        patch.visibility = body.visibility;
      }
    }
    if (!Object.keys(patch).length) return json(400, { error: 'nothing to change' });
    patch.updated_at = new Date().toISOString();
    const { data, error } = await supabase.from('team_todos').update(patch).eq('id', id).select(COLS).single();
    if (error) return json(500, { error: error.message });
    return json(200, { todo: decorate(data) });
  }

  if (event.httpMethod === 'PUT') {
    if (!R.owner) return json(403, { error: 'Only the owner can set who reports to whom.' });
    if (!ready) return json(500, { error: notReady('team_people') });
    const email = norm(body.email);
    if (!EMAIL_RE.test(email)) return json(400, { error: 'Enter a valid email address.' });
    const map = Object.assign({}, people);
    if (body.remove) {
      delete map[email];
      Object.keys(map).forEach(k => { if (map[k] && norm(map[k].reports_to) === email) map[k] = Object.assign({}, map[k], { reports_to: null }); });
    } else {
      const reports_to = body.reports_to ? norm(body.reports_to) : null;
      if (reports_to && !EMAIL_RE.test(reports_to)) return json(400, { error: 'Pick who they report to.' });
      if (reports_to === email) return json(400, { error: "Someone can't report to themselves." });
      const next = Object.assign({}, map, { [email]: { name: String(body.name || '').trim().slice(0, 60) || null, reports_to } });
      if (reports_to && superiorsOf(reports_to, next).includes(email)) return json(400, { error: 'That would make a loop: ' + reports_to + ' already reports to ' + email + '.' });
      Object.assign(map, next);
    }
    const { error } = await supabase.from('site_settings').upsert({ id: 'main', team_people: map, updated_at: new Date().toISOString() }, { onConflict: 'id' });
    if (error) return json(500, { error: notReady(error.message) });
    return json(200, { people: map });
  }

  return json(405, { error: 'method not allowed' });
}

