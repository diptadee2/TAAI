// /team > Piracy > Network (2026-12-12). Section 'piracy'. Read only.
// GET /api/team-piracy-graph -> { ready, graph: { nodes, links, suspects, totals } }
// ready = false until the piracy_nodes / piracy_edges SQL has been run; the
// graph is then drawn from the takedown log and re-upload families alone.
// Only fetched when someone opens the Network tab.
import { getSupabase, json, fetchAllRows } from './lib/supabase.js';
import { requireSection } from './lib/team-access.js';
import { buildGraph } from './lib/piracy-graph.js';
import { loadBrand } from './lib/piracy-brand.js';

export async function handler(event, context) {
  const auth = await requireSection(context, 'piracy');
  if (!auth.authorized) return auth.response;
  if (event.httpMethod !== 'GET') return json(405, { error: 'method not allowed' });
  const s = getSupabase();

  let ready = true, nodes = [], edges = [];
  try {
    [nodes, edges] = await Promise.all([
      fetchAllRows(() => s.from('piracy_nodes').select('key, tg_id, username, title, kind, subscribers, restricted, score, reasons, read_at').order('key')),
      fetchAllRows(() => s.from('piracy_edges').select('src, dst, kind, count, sample').order('src').order('dst').order('kind')),
    ]);
  } catch (e) { ready = false; nodes = []; edges = []; }

  let reports = [], candidates = [];
  try {
    reports = await fetchAllRows(() => s.from('piracy_reports').select('link, kind, status, channel_name, role, first_reported_on, removed_on').order('link'));
  } catch (e) { return json(500, { error: e.message }); }
  try {
    candidates = await fetchAllRows(() => s.from('piracy_candidates').select('id, link, title, status, score, subscribers, reasons').order('link'));
  } catch (e) { /* scanner tables not set up */ }

  try {
    let members = [];
    try {
      const [mem, nets] = await Promise.all([
        fetchAllRows(() => s.from('piracy_network_members').select('network_id, key, link').order('id')),
        fetchAllRows(() => s.from('piracy_networks').select('id, name').order('id')),
      ]);
      const names = new Map(nets.map(n => [n.id, n.name]));
      members = mem.map(m => Object.assign(m, { network_name: names.get(m.network_id) }));
    } catch (e) { /* tables not added yet */ }
    const { brand } = await loadBrand(s);
    return json(200, { ready, graph: buildGraph({ nodes, edges, reports, candidates, members, brand }) });
  } catch (e) {
    return json(500, { error: e.message });
  }
}
