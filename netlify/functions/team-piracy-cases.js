// /team > Piracy > Action pool (2026-12-13): pirate networks made in /team,
// their members, and saved notice drafts (takedown notices to Telegram, legal
// notices to the person). Admin only, "piracy" section.
//
// GET  -> { ready, networks: [{..., members: [...]}], drafts: [...] }
// POST { action: 'create_network', name, notes, state }
//      { action: 'update_network', id, name?, notes?, state?, hold_reason? }
//      { action: 'delete_network', id }
//      { action: 'add_members', network_id, members: [{ key, kind, label, link, role, note }] }
//      { action: 'update_member', id, role?, note? }
//      { action: 'remove_member', id }
//      { action: 'save_draft', id?, kind, title, network_id, body, status? }
//      { action: 'delete_draft', id }
//      { action: 'accept_suggestion', sig, name, channels: [{ key, title, link }], entities: [{ key, type, label, link }] }
//      { action: 'dismiss_suggestion', sig }
// GET also returns suggestions: groups of pirate channels that share an admin,
// uploader, credit, payment detail or bot (lib/piracy-graph.js suggestNetworks).
// A draft that names anything on hold (lib/piracy-hold.js) is refused.
import { getSupabase, json, fetchAllRows } from './lib/supabase.js';
import { piracyAudit, actorOf } from './lib/piracy-audit.js';
import { requireSection } from './lib/team-access.js';
import { holdConflict } from './lib/piracy-hold.js';
import { loadGraph } from './lib/piracy-graph-data.js';
import { suggestNetworks } from './lib/piracy-graph.js';
import { identityOf } from './lib/piracy-reupload.js';

const keyOfLink = (l) => { const id = identityOf(l); return id && id.startsWith('c:') ? 'tg:' + id.slice(2) : id; };
async function suggestionsFor(s, networks) {
  try {
    let dismissed = [];
    try { dismissed = (await fetchAllRows(() => s.from('piracy_suggestions_dismissed').select('sig').order('sig'))).map(r => r.sig); }
    catch (e) { /* table not added yet */ }
    const { graph } = await loadGraph(s);
    return suggestNetworks(graph, { networks, dismissed, keyOfLink });
  } catch (e) { return []; }
}
const ENTITY_KIND = { person: 'person', bot: 'bot', credit: 'credit', payment: 'payment' };

const STATES = ['pending', 'investigating', 'acting', 'closed'];
const KINDS = ['channel', 'group', 'invite', 'person', 'bot', 'payment', 'cloud', 'credit', 'other'];
const clip = (v, n) => (v == null ? null : String(v).trim().slice(0, n) || null);

export async function handler(event, context) {
  const auth = await requireSection(context, 'piracy');
  if (!auth.authorized) return auth.response;
  const s = getSupabase();
  const who = actorOf(auth);
  try {
    if (event.httpMethod === 'GET') {
      const [networks, members, drafts] = await Promise.all([
        fetchAllRows(() => s.from('piracy_networks').select('*').order('updated_at', { ascending: false })),
        fetchAllRows(() => s.from('piracy_network_members').select('*').order('added_at')),
        fetchAllRows(() => s.from('piracy_drafts').select('*').neq('status', 'discarded').order('updated_at', { ascending: false })),
      ]);
      const by = new Map(networks.map(n => [n.id, Object.assign(n, { members: [] })]));
      for (const m of members) if (by.has(m.network_id)) by.get(m.network_id).members.push(m);
      const suggestions = event.queryStringParameters && event.queryStringParameters.suggest === '0' ? [] : await suggestionsFor(s, networks);
      return json(200, { ready: true, networks, drafts, suggestions });
    }
    if (event.httpMethod !== 'POST') return json(405, { error: 'GET or POST only' });
    let b;
    try { b = JSON.parse(event.body || '{}'); } catch (e) { return json(400, { error: 'Bad request' }); }
    const now = new Date().toISOString();

    if (b.action === 'create_network') {
      const name = clip(b.name, 120);
      if (!name) return json(400, { error: 'Give the network a name.' });
      const state = STATES.includes(b.state) ? b.state : 'pending';
      const { data, error } = await s.from('piracy_networks').insert({ name, notes: clip(b.notes, 4000), state, hold_reason: state === 'investigating' ? clip(b.hold_reason, 1000) : null, created_by: who }).select('*').single();
      if (error) throw error;
      await piracyAudit(s, who, 'network_created', name, { id: data.id, state });
      return json(200, { network: Object.assign(data, { members: [] }) });
    }
    if (b.action === 'update_network') {
      const id = Number(b.id);
      const { data: before } = await s.from('piracy_networks').select('*').eq('id', id).maybeSingle();
      if (!before) return json(404, { error: 'No such network.' });
      const patch = { updated_at: now };
      if (b.name !== undefined) { patch.name = clip(b.name, 120); if (!patch.name) return json(400, { error: 'Give the network a name.' }); }
      if (b.notes !== undefined) patch.notes = clip(b.notes, 4000);
      if (b.state !== undefined) { if (!STATES.includes(b.state)) return json(400, { error: 'Bad state' }); patch.state = b.state; }
      if (b.hold_reason !== undefined) patch.hold_reason = clip(b.hold_reason, 1000);
      if (patch.state && patch.state !== 'investigating' && b.hold_reason === undefined) patch.hold_reason = null;
      const { data, error } = await s.from('piracy_networks').update(patch).eq('id', id).select('*').single();
      if (error) throw error;
      const changed = {};
      Object.keys(patch).filter(k => k !== 'updated_at' && before[k] !== patch[k]).forEach(k => { changed[k] = { from: before[k], to: patch[k] }; });
      await piracyAudit(s, who, 'network_changed', data.name, { id, changed });
      return json(200, { network: data });
    }
    if (b.action === 'delete_network') {
      const id = Number(b.id);
      const { data: before } = await s.from('piracy_networks').select('name').eq('id', id).maybeSingle();
      const { error } = await s.from('piracy_networks').delete().eq('id', id);
      if (error) throw error;
      await piracyAudit(s, who, 'network_deleted', before ? before.name : String(id), { id });
      return json(200, { ok: true });
    }
    if (b.action === 'add_members') {
      const nid = Number(b.network_id);
      const { data: net } = await s.from('piracy_networks').select('id, name').eq('id', nid).maybeSingle();
      if (!net) return json(404, { error: 'No such network.' });
      const rows = (Array.isArray(b.members) ? b.members : []).slice(0, 200).map(m => ({
        network_id: nid, key: clip(m.key, 500), kind: KINDS.includes(m.kind) ? m.kind : 'other', label: clip(m.label, 200),
        link: clip(m.link, 500), role: clip(m.role, 120), note: clip(m.note, 1000), added_by: who,
      })).filter(m => m.key);
      if (!rows.length) return json(400, { error: 'Nothing to add.' });
      const { data, error } = await s.from('piracy_network_members').upsert(rows, { onConflict: 'network_id,key', ignoreDuplicates: true }).select('*');
      if (error) throw error;
      await s.from('piracy_networks').update({ updated_at: now }).eq('id', nid);
      if ((data || []).length) await piracyAudit(s, who, 'network_member_added', net.name, { id: nid, members: data.map(m => m.label || m.key) });
      return json(200, { added: data || [] });
    }
    if (b.action === 'update_member') {
      const patch = {};
      if (b.role !== undefined) patch.role = clip(b.role, 120);
      if (b.note !== undefined) patch.note = clip(b.note, 1000);
      const { data, error } = await s.from('piracy_network_members').update(patch).eq('id', Number(b.id)).select('*').single();
      if (error) throw error;
      return json(200, { member: data });
    }
    if (b.action === 'remove_member') {
      const { data, error } = await s.from('piracy_network_members').delete().eq('id', Number(b.id)).select('network_id, label, key');
      if (error) throw error;
      if (data && data[0]) await piracyAudit(s, who, 'network_member_removed', data[0].label || data[0].key, { network_id: data[0].network_id });
      return json(200, { removed: (data || []).length });
    }
    if (b.action === 'save_draft') {
      const kind = b.kind === 'legal' ? 'legal' : 'takedown';
      const status = ['draft', 'sent', 'discarded'].includes(b.status) ? b.status : 'draft';
      if (!b.body || typeof b.body !== 'object') return json(400, { error: 'Nothing to save.' });
      if (JSON.stringify(b.body).length > 200000) return json(400, { error: 'Draft too long.' });
      if (status !== 'discarded') {
        if (Number(b.network_id)) {
          const { data: net } = await s.from('piracy_networks').select('name, state').eq('id', Number(b.network_id)).maybeSingle();
          if (net && net.state === 'investigating') return json(409, { error: 'The network "' + net.name + '" is under investigation. Release the hold first (Piracy > Action pool).', hold: true });
        }
        const conflict = await holdConflict(s, b.body);
        if (conflict) return json(409, { error: conflict, hold: true });
      }
      const row = { kind, title: clip(b.title, 200), network_id: Number(b.network_id) || null, body: b.body, status, updated_by: who, updated_at: now };
      if (status === 'sent') row.sent_at = now;
      let data, error, before = null;
      if (b.id) {
        ({ data: before } = await s.from('piracy_drafts').select('status').eq('id', Number(b.id)).maybeSingle());
        ({ data, error } = await s.from('piracy_drafts').update(row).eq('id', Number(b.id)).select('*').single());
      } else {
        ({ data, error } = await s.from('piracy_drafts').insert(Object.assign(row, { created_by: who })).select('*').single());
      }
      if (error) throw error;
      // The log records drafts being started, sent or discarded, not every autosave.
      if (!b.id || (before && before.status !== status)) {
        await piracyAudit(s, who, !b.id ? 'draft_created' : status === 'sent' ? 'draft_sent' : status === 'discarded' ? 'draft_discarded' : 'draft_reopened', data.title || kind, { id: data.id, kind, network_id: data.network_id });
      }
      return json(200, { draft: data });
    }
    if (b.action === 'accept_suggestion') {
      const name = clip(b.name, 120);
      if (!name) return json(400, { error: 'Give the network a name.' });
      const chans = (Array.isArray(b.channels) ? b.channels : []).slice(0, 100);
      const ents = (Array.isArray(b.entities) ? b.entities : []).slice(0, 100);
      if (chans.length < 2) return json(400, { error: 'A suggestion needs two or more channels.' });
      const { data: net, error } = await s.from('piracy_networks').insert({ name, notes: clip(b.notes, 4000), state: 'pending', created_by: who }).select('*').single();
      if (error) throw error;
      const rows = chans.map(c => ({ network_id: net.id, key: clip(c.link ? keyOfLink(c.link) || c.key : c.key, 500), kind: String(c.key || '').startsWith('invite:') ? 'invite' : 'channel', label: clip(c.title, 200), link: clip(c.link, 500), added_by: who }))
        .concat(ents.map(e => ({ network_id: net.id, key: clip(e.type === 'person' && e.tgId ? 'user:' + e.tgId : e.key, 500), kind: ENTITY_KIND[e.type] || 'other', label: clip(e.label, 200), link: clip(e.link, 500), note: e.tgId ? 'Telegram ID ' + e.tgId : null, added_by: who })))
        .filter(r => r.key);
      const { data: added, error: e2 } = await s.from('piracy_network_members').upsert(rows, { onConflict: 'network_id,key', ignoreDuplicates: true }).select('*');
      if (e2) throw e2;
      await piracyAudit(s, who, 'network_created', name, { id: net.id, state: 'pending', from_suggestion: true, members: (added || []).map(m => m.label || m.key) });
      return json(200, { network: Object.assign(net, { members: added || [] }) });
    }
    if (b.action === 'dismiss_suggestion') {
      const sig = clip(b.sig, 4000);
      if (!sig) return json(400, { error: 'Bad request' });
      const { error } = await s.from('piracy_suggestions_dismissed').upsert({ sig, by_email: who }, { onConflict: 'sig' });
      if (error) throw error;
      await piracyAudit(s, who, 'suggestion_dismissed', sig.split(',').length + ' channels', { sig });
      return json(200, { ok: true });
    }
    if (b.action === 'delete_draft') {
      const { data, error } = await s.from('piracy_drafts').update({ status: 'discarded', updated_by: who, updated_at: now }).eq('id', Number(b.id)).select('title, kind').single();
      if (error) throw error;
      await piracyAudit(s, who, 'draft_discarded', data.title || data.kind, { id: Number(b.id) });
      return json(200, { ok: true });
    }
    return json(400, { error: 'Unknown action' });
  } catch (e) {
    const missing = /relation .* does not exist|Could not find the table|schema cache/i.test(e.message || '');
    if (event.httpMethod === 'GET' && missing) return json(200, { ready: false, networks: [], drafts: [], suggestions: [] });
    return json(missing ? 409 : 500, { error: missing ? 'Run the new piracy SQL (piracy_networks, piracy_network_members, piracy_drafts) in Supabase first.' : e.message });
  }
}
