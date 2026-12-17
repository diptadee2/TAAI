// "Still up?" with identity (2026-12-15): a reported t.me username can be given
// up and taken by an unrelated channel, so "the page still loads" doesn't mean
// the pirate is still there. For each logged link this checks the page (removed?
// title?) and then compares the channel's permanent Telegram id now with the one
// we know: piracy_reports.channel_tg_id (saved on the first verified check) or the
// scanner's piracy_nodes.tg_id for that username.
//   same id      -> still the pirate (even if renamed): status up
//   other id     -> username reused by a different channel: status moved
//   no id known  -> the id seen now is saved for next time (title check only)
//   no id found  -> title check only, marked "not verified"
import { PIRACY_TABLE, checkTgLink, tgLinkType } from './piracy.js';
import { tgChannelId, usernameOf, sameId } from './piracy-preview.js';

function todayIST() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}

export async function verifyPiracyLinks(supabase, ids, { budgetMs = 8000, concurrency = 5 } = {}) {
  const started = Date.now();
  let hasIdCol = true;
  let { data: rows, error } = await supabase.from(PIRACY_TABLE).select('id, link, kind, status, expected_title, removed_on, channel_tg_id').in('id', ids);
  if (error && /channel_tg_id/.test(error.message)) {
    hasIdCol = false;
    ({ data: rows, error } = await supabase.from(PIRACY_TABLE).select('id, link, kind, status, expected_title, removed_on').in('id', ids));
  }
  if (error) throw new Error(error.message);

  const names = [...new Set(rows.map(r => (usernameOf(r.link) || {}).username).filter(Boolean).map(n => n.toLowerCase()))];
  const nodeId = {}, postsOf = {};
  if (names.length) {
    const { data: nodes } = await supabase.from('piracy_nodes').select('username, tg_id').or(names.map(n => 'username.ilike.' + n).join(','));
    (nodes || []).forEach(n => { if (n.username && n.tg_id) nodeId[n.username.toLowerCase()] = String(n.tg_id); });
    const { data: caps } = await supabase.from('piracy_captures').select('post_link').or(names.map(n => 'post_link.ilike.*t.me/' + n + '/*').join(','));
    (caps || []).forEach(c => { const u = usernameOf(c.post_link); if (u && u.post) (postsOf[u.username.toLowerCase()] ||= []).push(u.post); });
    const { data: msgs } = await supabase.from(PIRACY_TABLE).select('link').eq('kind', 'message').or(names.map(n => 'link.ilike.*t.me/' + n + '/*').join(','));
    (msgs || []).forEach(m => { const u = usernameOf(m.link); if (u && u.post) (postsOf[u.username.toLowerCase()] ||= []).push(u.post); });
  }

  const results = [];
  const queue = rows.slice();
  const today = todayIST();
  async function one(row) {
    const deadline = started + budgetMs;
    const base = await checkTgLink(row.link, row.expected_title, 6000, deadline);
    const u = usernameOf(row.link);
    let verdict = 'unverified', note = base.note, status = base.status, idNow = null, patchId = null;
    if (base.status === 'error') { results.push({ id: row.id, link: row.link, verdict: 'error', note: base.note }); return; }
    if ((base.status === 'up' || base.status === 'moved') && u && tgLinkType(row.link) !== 'private' && Date.now() < deadline) {
      const lc = u.username.toLowerCase();
      const known = row.channel_tg_id || nodeId[lc] || null;
      const r = await tgChannelId(u.username, [u.post].concat(postsOf[lc] || []), deadline);
      idNow = r.id;
      if (idNow && known) {
        if (sameId(idNow, known)) {
          verdict = 'same'; status = 'up';
          note = 'Same channel (Telegram ID matches' + (base.status === 'moved' ? ', renamed to "' + base.title + '"' : '') + ')';
        } else {
          verdict = 'reused'; status = 'moved';
          note = 'Username now belongs to a different channel (Telegram ID changed)' + (base.title ? ': "' + base.title + '"' : '');
        }
      } else if (idNow) {
        verdict = 'recorded'; patchId = idNow;
        note = (base.status === 'moved' ? base.note : 'Still up') + '. Telegram ID recorded, later checks compare it';
      } else {
        note = row.kind === 'account'
          ? 'Account still up (accounts have no public posts to check by Telegram ID)'
          : (base.status === 'moved' ? base.note + '. ' : 'Still up. ') + 'Not verified by Telegram ID (no public post to read it from), title check only';
      }
      if (!row.channel_tg_id && known && verdict === 'same') patchId = known;
    }
    if (base.postGone && status === 'up') note = 'Post deleted, but the channel is still up. ' + note;
    const patch = { status, check_note: note, checked_at: new Date().toISOString() };
    if (base.subscribers != null && status === 'up') patch.subscribers = base.subscribers;
    if (verdict === 'same' && base.title) patch.expected_title = base.title;
    if (status === 'removed' && row.status !== 'removed') patch.removed_on = row.removed_on || today;
    if (status === 'up' && row.status === 'removed') patch.removed_on = null;
    if (patchId && hasIdCol) patch.channel_tg_id = patchId;
    let { error: e1 } = await supabase.from(PIRACY_TABLE).update(patch).eq('id', row.id);
    if (e1 && /channel_tg_id/.test(e1.message)) { delete patch.channel_tg_id; hasIdCol = false; ({ error: e1 } = await supabase.from(PIRACY_TABLE).update(patch).eq('id', row.id)); }
    results.push({ id: row.id, link: row.link, verdict, status, note, error: e1 ? e1.message : undefined });
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
    while (queue.length && Date.now() - started < budgetMs) await one(queue.shift());
  }));
  return { results, unchecked: queue.map(r => r.id), idColumn: hasIdCol };
}
