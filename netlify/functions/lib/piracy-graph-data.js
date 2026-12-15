// Loads what the piracy graph is drawn from (used by team-piracy-graph.js and
// the suggested networks in team-piracy-cases.js).
import { fetchAllRows } from './supabase.js';
import { buildGraph } from './piracy-graph.js';
import { loadBrand } from './piracy-brand.js';

export async function loadGraph(s) {
  let ready = true, nodes = [], edges = [];
  try {
    [nodes, edges] = await Promise.all([
      fetchAllRows(() => s.from('piracy_nodes').select('key, tg_id, username, title, kind, subscribers, restricted, score, reasons, read_at, first_seen_at').order('key')),
      fetchAllRows(() => s.from('piracy_edges').select('src, dst, kind, count, sample').order('src').order('dst').order('kind')),
    ]);
  } catch (e) { ready = false; nodes = []; edges = []; }
  const reports = await fetchAllRows(() => s.from('piracy_reports').select('link, kind, status, channel_name, role, first_reported_on, removed_on').order('link'));
  let candidates = [];
  try {
    candidates = await fetchAllRows(() => s.from('piracy_candidates').select('id, link, title, status, score, subscribers, reasons, first_seen_at').order('link'));
  } catch (e) { /* scanner tables not set up */ }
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
  return { ready, graph: buildGraph({ nodes, edges, reports, candidates, members, brand }) };
}
