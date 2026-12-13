// Piracy network graph (2026-12-12). Joins what the scanner saved
// (piracy_nodes / piracy_edges: every channel it read or saw linked, and who
// forwards from or links to whom) with the takedown log, scanner finds and the
// re-upload families, so /team can draw the network and list suspects:
// channels that never say "TAAI" but sit next to known pirates.
// Pure function, no database access: team-piracy-graph.js feeds it rows.
import { identityOf, buildFamilies } from './piracy-reupload.js';
import { mergeBrand, evidencePrefixes, ownKeys } from './piracy-brand.js';

// The brand's own Telegram (never a pirate or a suspect) and the reasons that
// are evidence of its content come from the brand profile (lib/piracy-brand.js,
// the same profile the scanner uses). Links alone spread into other brands' piracy.
const MAX_NODES = 400;

// Log identities use c:<id> for t.me/c/<id>; the scanner uses tg:<id> (same id).
const toKey = (id) => (id && id.startsWith('c:') ? 'tg:' + id.slice(2) : id);
const linkOf = (k, username) => (username ? 'https://t.me/' + username : k.startsWith('u:') ? 'https://t.me/' + k.slice(2) : k.startsWith('tg:') ? 'https://t.me/c/' + k.slice(3) : k.startsWith('invite:') ? 'https://t.me/+' + k.slice(7) : null);
// person | bot | channel. People are saved by permanent id (user:<id>); a bot
// link is known by its name (every bot username ends in "bot").
// credit:<name> is a ripper's credit ("Ripped by X") seen in captions or on
// video thumbnails: the same credit across channels ties the copies together.
const typeOf = (k, kind) => (k.startsWith('credit:') ? 'credit' : kind === 'bot' || /^u:\w*bot$/i.test(k) ? 'bot' : kind === 'user' || k.startsWith('user:') ? 'person' : 'channel');

export function buildGraph({ nodes = [], edges = [], reports = [], candidates = [], members = [], brand = null }) {
  const B = brand || mergeBrand(null);
  const OWN_KEYS = ownKeys(B);
  const EVIDENCE = evidencePrefixes(B);
  const hasTaai = (reasons) => (reasons || []).some(r => EVIDENCE.some(t => String(r).startsWith(t)));
  const alias = new Map();
  nodes.forEach(n => {
    if (n.key.startsWith('user:')) { if (n.username) alias.set('u:' + n.username.toLowerCase(), n.key); }
    else if (n.tg_id && n.key !== 'tg:' + n.tg_id) alias.set('tg:' + n.tg_id, n.key);
  });
  const canon = (k) => alias.get(k) || k;

  const all = new Map();
  const get = (k) => {
    if (!all.has(k)) all.set(k, { key: k, title: null, link: null, subs: null, kind: null, username: null, restricted: false, score: null, reasons: [],
      inLog: false, statuses: new Set(), runs: null, role: null, first: null, removed: null, find: null, read_at: null });
    return all.get(k);
  };
  for (const n of nodes) {
    const x = get(n.key);
    Object.assign(x, { title: n.title || x.title, subs: n.subscribers ?? x.subs, kind: n.kind || x.kind, username: n.username || null, restricted: !!n.restricted,
      score: n.score, reasons: Array.isArray(n.reasons) ? n.reasons : [], read_at: n.read_at || null });
  }
  for (const r of reports) {
    const k = canon(toKey(identityOf(r.link)));
    if (!k) continue;
    const x = get(k);
    x.inLog = true;
    x.statuses.add(r.status);
    x.link = x.link || (r.link.replace(/\/\d+$/, ''));
    if (r.kind === 'account') { x.runs = r.channel_name || x.runs; x.role = r.role || x.role; }
    else if (r.channel_name && !x.title) x.title = r.channel_name;
    if (r.first_reported_on && (!x.first || r.first_reported_on < x.first)) x.first = r.first_reported_on;
    if (r.status === 'removed' && r.removed_on && (!x.removed || r.removed_on > x.removed)) x.removed = r.removed_on;
  }
  for (const c of candidates) {
    const k = canon(toKey(identityOf(c.link)));
    if (!k) continue;
    const x = get(k);
    x.find = { id: c.id, status: c.status, score: c.score, reasons: c.reasons || [] };
    x.title = x.title || c.title;
    x.link = x.link || c.link;
    if (x.subs == null) x.subs = c.subscribers;
  }

  // Members of pirate networks made in /team (2026-12-13).
  for (const m of members) {
    const k = m.key && /^(user|u|tg|invite):/.test(m.key) ? canon(m.key) : (m.link ? canon(toKey(identityOf(m.link))) : null);
    if (!k || !all.has(k)) continue;
    const x = all.get(k);
    x.inNetwork = true;
    (x.networks || (x.networks = [])).push(m.network_name || 'network');
  }

  // Links: scanner edges, merged per pair, plus "same pirate" from re-upload
  // families (an account that runs both, same name, near-identical username).
  const pairs = new Map();
  const addPair = (a, b, kind, count, sample, why) => {
    a = canon(a); b = canon(b);
    if (a === b || OWN_KEYS.has(a) || OWN_KEYS.has(b)) return;
    get(a); get(b);
    const key = a < b ? a + '|' + b : b + '|' + a;
    if (!pairs.has(key)) pairs.set(key, { a: a < b ? a : b, b: a < b ? b : a, kinds: {}, sample: null, why: null });
    const p = pairs.get(key);
    p.kinds[kind] = (p.kinds[kind] || 0) + (count || 1);
    if (sample && !p.sample) p.sample = sample;
    if (why) p.why = why;
  };
  // Bots as group admins are tools (Rose, SangMata...), not pirates: skipped.
  const botKey = new Set(nodes.filter(n => n.kind === 'bot').map(n => n.key));
  const edgesUsed = edges.filter(e => !(e.kind === 'admin' && (botKey.has(e.src) || /bot$/i.test(e.src))));
  for (const e of edgesUsed) addPair(e.src, e.dst, e.kind, e.count, e.sample);
  try {
    for (const f of buildFamilies(reports, candidates)) {
      for (const w of f.why) addPair(toKey(w.a), toKey(w.b), 'same', 1, null, w.why.join('; '));
    }
  } catch (e) { /* families are extra; the graph stands without them */ }

  // Who uploaded TAAI files (or posted files in a pirate group) where.
  const postedIn = new Map(), uploader = new Set(), adminOf = new Map();
  for (const e of edgesUsed) {
    if (e.kind === 'admin') { const u = canon(e.src); if (!adminOf.has(u)) adminOf.set(u, new Set()); adminOf.get(u).add(canon(e.dst)); continue; }
    if (e.kind !== 'uploaded' && e.kind !== 'posted') continue;
    const u = canon(e.src), c = canon(e.dst);
    if (!postedIn.has(u)) postedIn.set(u, new Set());
    postedIn.get(u).add(c);
    if (e.kind === 'uploaded') uploader.add(u);
  }

  const nb = new Map();
  for (const p of pairs.values()) {
    if (!nb.has(p.a)) nb.set(p.a, new Set());
    if (!nb.has(p.b)) nb.set(p.b, new Set());
    nb.get(p.a).add(p.b); nb.get(p.b).add(p.a);
  }

  // Known pirates (shown red): in the log or a find the team confirmed. The
  // scanner's own high scorers also count when counting a channel's pirate
  // neighbours (as the scanner does), but are drawn as suspects until reviewed.
  const cleared = (x) => !!(x.find && x.find.status === 'dismissed');
  const confirmed = (x) => !OWN_KEYS.has(x.key) && !cleared(x) && (x.inLog || x.inNetwork || (x.find && ['confirmed', 'pending', 'hold'].includes(x.find.status)));
  const taai = (x) => hasTaai(x.reasons) && (x.score || 0) >= 4;
  const pirates = new Set([...all.values()].filter(x => confirmed(x) || (!OWN_KEYS.has(x.key) && !cleared(x) && taai(x) && !x.restricted)).map(x => x.key));

  const out = [];
  for (const x of all.values()) {
    if (OWN_KEYS.has(x.key)) continue;
    const near = [...(nb.get(x.key) || [])].filter(k => pirates.has(k) && k !== x.key);
    const type = typeOf(x.key, x.kind);
    // Looks like a comeback of a known pirate (re-upload families).
    const comeback = [...pairs.values()].some(p => p.kinds.same && (p.a === x.key ? pirates.has(p.b) : p.b === x.key && pirates.has(p.a)));
    // A channel that shares an uploader with a known pirate channel.
    const shared = new Set();
    if (type === 'channel') for (const chans of postedIn.values()) if (chans.has(x.key)) chans.forEach(c => { if (c !== x.key && pirates.has(c)) shared.add(c); });
    let state;
    if (cleared(x)) state = 'cleared';
    else if (confirmed(x)) {
      const st = [...x.statuses];
      state = x.restricted || (st.length && st.every(s => s === 'removed')) ? 'removed' : 'pirate';
    } else if (x.restricted) state = 'removed';
    // Suspect: 2+ pirate neighbours, or the scanner flagged it (score / find).
    // People: uploaded TAAI files or a sale post somewhere, or tied to 2+ pirates.
    // or an admin of a known pirate group.
    // Channels need TAAI evidence (or a shared uploader); people, bots and
    // credits are suspects through their ties to pirates.
    else if ((type === 'channel' && (taai(x) || shared.size || comeback || (x.find && x.find.status === 'new' && !x.read_at && hasTaai(x.find.reasons))))
      || (type !== 'channel' && (near.length >= 2 || uploader.has(x.key) || [...(adminOf.get(x.key) || [])].some(c => pirates.has(c))))) state = 'suspect';
    // Tied to 2+ TAAI pirates but no TAAI content seen: the same operators'
    // other brands' piracy (PW, Scaler...). Kept visible, not a suspect.
    else if (type === 'channel' && near.length >= 2) state = 'network';
    else if (near.length) state = 'linked'; // one pirate links to it: often an ordinary channel
    else continue; // not tied to any pirate: noise
    out.push({
      key: x.key, title: x.title, link: x.link || linkOf(x.key, x.username), username: x.username, type, subs: x.subs, kind: x.kind, state,
      tgId: x.key.startsWith('user:') ? x.key.slice(5) : null, uploads: type !== 'channel' ? [...(postedIn.get(x.key) || [])].length : 0,
      adminOf: [...(adminOf.get(x.key) || [])].filter(c => pirates.has(c)).length,
      sharedUploader: [...shared].length,
      inLog: x.inLog, networks: x.networks || null, statuses: [...x.statuses], runs: x.runs, role: x.role, first: x.first, removed: x.removed,
      score: x.score, reasons: x.reasons.slice(0, 6), find: x.find, read: !!x.read_at, near: near.length,
    });
  }
  // Too many to draw: keep every pirate and the most-linked suspects.
  const rank = { pirate: 0, suspect: 1, network: 2, removed: 3, cleared: 4, linked: 5 };
  out.sort((a, b) => rank[a.state] - rank[b.state] || b.near - a.near || (b.subs || 0) - (a.subs || 0));
  const kept = out.slice(0, MAX_NODES);
  const keep = new Set(kept.map(n => n.key));
  const links = [...pairs.values()].filter(p => keep.has(p.a) && keep.has(p.b));
  const suspects = kept.filter(n => n.state === 'suspect' && !n.inLog).sort((a, b) => b.near - a.near || (b.score || 0) - (a.score || 0));
  return {
    nodes: kept, links, suspects: suspects.map(n => n.key),
    totals: { channels: nodes.length, scanned: nodes.filter(n => n.read_at).length, edges: edges.length, pirates: pirates.size, dropped: out.length - kept.length },
  };
}
