// /team > Piracy > Network (2026-12-12). Section 'piracy'. Read only.
// GET /api/team-piracy-graph -> { ready, graph: { nodes, links, suspects, totals } }
// ready = false until the piracy_nodes / piracy_edges SQL has been run; the
// graph is then drawn from the takedown log and re-upload families alone.
// Only fetched when someone opens the Network tab.
import { getSupabase, json } from './lib/supabase.js';
import { requireSection } from './lib/team-access.js';
import { loadGraph } from './lib/piracy-graph-data.js';

export async function handler(event, context) {
  const auth = await requireSection(context, 'piracy');
  if (!auth.authorized) return auth.response;
  if (event.httpMethod !== 'GET') return json(405, { error: 'method not allowed' });
  try {
    return json(200, await loadGraph(getSupabase()));
  } catch (e) {
    return json(500, { error: e.message });
  }
}
