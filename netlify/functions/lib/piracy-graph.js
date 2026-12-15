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
// pay:<value> is a UPI id, phone, email or payment page seen in sale posts.
const typeOf = (k, kind) => (k.startsWith('pay:') ? 'payment' : k.startsWith('credit:') ? 'credit' : kind === 'bot' || /^u:\w*bot$/i.test(k) ? 'bot' : kind === 'user' || k.startsWith('user:') ? 'person' : 'channel');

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
      inLog: false, statuses: new Set(), runs: null, role: null, first: null, removed: null, find: null, read_at: null, seen: null });
    return all.get(k);
  };
  for (const n of nodes) {
    const x = get(n.key);
    Object.assign(x, { title: n.title || x.title, subs: n.subscribers ?? x.subs, kind: n.kind || x.kind, username: n.username || null, restricted: !!n.restricted,
      score: n.score, reasons: Array.isArray(n.reasons) ? n.reasons : [], read_at: n.read_at || null });
    if (n.first_seen_at) x.seen = String(n.first_seen_at).slice(0, 10);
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
    if (c.first_seen_at) { const d = String(c.first_seen_at).slice(0, 10); if (!x.seen || d < x.seen) x.seen = d; }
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

  // Plain reasons a dot is on the map (2026-12-15), naming who it's tied to.
  const nameOf = (k) => { const y = all.get(k); return y ? (y.title || (y.username ? '@' + y.username : k.startsWith('u:') ? '@' + k.slice(2) : k.startsWith('user:') ? 'a Telegram account' : k.startsWith('invite:') ? 'an invite link' : 'a private channel')) : k; };
  const names = (ks) => { const n = [...new Set([...ks].map(nameOf))]; return n.length <= 3 ? n.join(', ') : n.slice(0, 3).join(', ') + ' and ' + (n.length - 3) + ' more'; };
  const LOG_ST = { reported: 'reported, not checked yet', up: 'still up', removed: 'removed' };
  const FIND_ST = { confirmed: 'You confirmed it as piracy in New finds.', pending: 'You parked it to act on later.', hold: 'You put it on hold for an investigation.' };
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
      || (type === 'payment' && near.length >= 1)
      || (type !== 'channel' && (near.length >= 2 || uploader.has(x.key) || [...(adminOf.get(x.key) || [])].some(c => pirates.has(c))))) state = 'suspect';
    // Tied to 2+ TAAI pirates but no TAAI content seen: the same operators'
    // other brands' piracy (PW, Scaler...). Kept visible, not a suspect.
    else if (type === 'channel' && near.length >= 2) state = 'network';
    else if (near.length) state = 'linked'; // one pirate links to it: often an ordinary channel
    else continue; // not tied to any pirate: noise
    const why = [];
    if (state === 'cleared') why.push('You marked it as not piracy.');
    if (x.inLog) why.push('It\'s in your takedown log (' + [...x.statuses].map(t => LOG_ST[t] || t).join(', ') + ').');
    if (x.networks && x.networks.length) why.push('You added it to the network ' + x.networks.join(', ') + '.');
    if (x.find && FIND_ST[x.find.status]) why.push(FIND_ST[x.find.status]);
    if (x.restricted) why.push('Telegram shows it as removed or blocked.');
    const ev = (x.reasons || []).find(r => hasTaai([r])) || (x.find && (x.find.reasons || []).find(r => hasTaai([r])));
    if (!confirmed(x) && ev) why.push('The scanner saw your content here: ' + ev + '.');
    if (x.find && x.find.status === 'new' && !x.inLog) why.push('It\'s waiting for you in New finds.');
    if (shared.size) why.push('The same person uploaded files here and in ' + names(shared) + '.');
    const sameAs = [...pairs.values()].filter(p => p.kinds.same && (p.a === x.key || p.b === x.key) && pirates.has(p.a === x.key ? p.b : p.a));
    if (sameAs.length) why.push('Looks like the same pirate as ' + names(sameAs.map(p => p.a === x.key ? p.b : p.a)) + (sameAs[0].why ? ' (' + sameAs[0].why + ')' : '') + '.');
    if (type !== 'channel') {
      const up = [...(postedIn.get(x.key) || [])];
      if (uploader.has(x.key)) why.push('Uploaded your files or a sale post in ' + names(up) + '.');
      else if (up.length) why.push('Posted files in ' + names(up) + '.');
      const adm = [...(adminOf.get(x.key) || [])].filter(c => pirates.has(c));
      if (adm.length) why.push('Admin of ' + names(adm) + '.');
      if (type === 'payment' && near.length) why.push('Posted as a payment detail in ' + names(near) + '.');
      if (type === 'credit' && near.length) why.push('Credited as the ripper in ' + names(near) + '.');
    }
    if (state === 'network') why.push('No content of yours seen here, but it\'s tied to ' + near.length + ' of your pirates (' + names(near) + '): likely the same people selling other brands\' courses.');
    else if (state === 'linked' && type === 'channel') why.push('Only one pirate links to it (' + names(near) + '). Often an ordinary channel; shown for context.');
    else if (state === 'linked') why.push(why.length ? 'Tied to only one pirate so far, so not a suspect yet.' : 'Tied to only one pirate so far (' + names(near) + '), so not a suspect yet.');
    else if (near.length && !why.some(w => w.includes(nameOf(near[0])))) why.push('Linked with ' + near.length + ' pirate' + (near.length === 1 ? '' : 's') + ': ' + names(near) + '.');
    out.push({
      why: why.slice(0, 5),
      key: x.key, title: x.title, link: x.link || linkOf(x.key, x.username), username: x.username, type, subs: x.subs, kind: x.kind, state,
      tgId: x.key.startsWith('user:') ? x.key.slice(5) : null, uploads: type !== 'channel' ? [...(postedIn.get(x.key) || [])].length : 0,
      adminOf: [...(adminOf.get(x.key) || [])].filter(c => pirates.has(c)).length,
      sharedUploader: [...shared].length,
      inLog: x.inLog, networks: x.networks || null, statuses: [...x.statuses], runs: x.runs, role: x.role, first: x.first, removed: x.removed,
      score: x.score, reasons: x.reasons.slice(0, 6), find: x.find, read: !!x.read_at, near: near.length,
      // First known date (first report, scanner first saw it, or found), for the map's timeline.
      appeared: [x.first, x.seen].filter(Boolean).sort()[0] || null,
    });
  }
  // Came back: looks like the same pirate as one that was removed, and is itself still up (2026-12-15).
  const stateOf = new Map(out.map(n => [n.key, n.state]));
  for (const n of out) {
    if (n.state === 'removed' || n.state === 'cleared') continue;
    n.cameBack = [...pairs.values()].some(p => p.kinds.same && (p.a === n.key || p.b === n.key) && stateOf.get(p.a === n.key ? p.b : p.a) === 'removed');
  }
  // Too many to draw: keep every pirate and the most-linked suspects.
  const rank = { pirate: 0, suspect: 1, network: 2, removed: 3, cleared: 4, linked: 5 };
  out.sort((a, b) => rank[a.state] - rank[b.state] || b.near - a.near || (b.subs || 0) - (a.subs || 0));
  const kept = out.slice(0, MAX_NODES);
  const keep = new Set(kept.map(n => n.key));
  const links = [...pairs.values()].filter(p => keep.has(p.a) && keep.has(p.b));
  const suspects = kept.filter(n => n.state === 'suspect' && !n.inLog).sort((a, b) => b.near - a.near || (b.score || 0) - (a.score || 0));
  // Who runs them (2026-12-15): people, payment details, ripper credits and bots
  // tied to 2+ pirate or suspect channels by a strong link (admin, uploaded,
  // posted, credited, paid to, bot). Usually one person behind several channels.
  const OP_KINDS = ['admin', 'uploaded', 'posted', 'credited', 'payment', 'bot'];
  const byKeyOut = new Map(kept.map(n => [n.key, n]));
  const operators = [];
  for (const n of kept) {
    if (n.type === 'channel' || n.state === 'cleared') continue;
    const chans = new Map();
    for (const l of links) {
      if (l.a !== n.key && l.b !== n.key) continue;
      const o = byKeyOut.get(l.a === n.key ? l.b : l.a);
      if (!o || o.type !== 'channel' || !['pirate', 'suspect', 'removed'].includes(o.state)) continue;
      const kinds = Object.keys(l.kinds).filter(k => OP_KINDS.includes(k));
      if (kinds.length) chans.set(o.key, kinds);
    }
    if (chans.size < 2) continue;
    const list = [...chans.keys()];
    operators.push({ key: n.key, channels: list, kinds: [...new Set([...chans.values()].flat())],
      up: list.filter(k => byKeyOut.get(k).state === 'pirate').length, removed: list.filter(k => byKeyOut.get(k).state === 'removed').length });
  }
  operators.sort((a, b) => b.up - a.up || b.channels.length - a.channels.length);
  return {
    nodes: kept, links, suspects: suspects.map(n => n.key), operators: operators.slice(0, 60),
    totals: { channels: nodes.length, scanned: nodes.filter(n => n.read_at).length, edges: edges.length, pirates: pirates.size, dropped: out.length - kept.length },
  };
}

// Suggested networks (2026-12-13): pirate and suspect channels that share an
// admin, an uploader, a ripper credit, a payment detail or a little-used bot,
// or that look like the same pirate (re-upload families), grouped together.
// Groups already inside one network, or dismissed in /team, are left out.
// graph = buildGraph() output; networks = [{ id, name, members: [{ key, link }] }].
export function suggestNetworks(graph, { networks = [], dismissed = [], keyOfLink = null } = {}) {
  if (!graph || !graph.nodes) return [];
  const byKey = new Map(graph.nodes.map(n => [n.key, n]));
  const isPir = (n) => n && n.type === 'channel' && (n.state === 'pirate' || n.state === 'suspect');
  const nb = new Map();
  for (const l of graph.links) {
    if (!nb.has(l.a)) nb.set(l.a, []);
    if (!nb.has(l.b)) nb.set(l.b, []);
    nb.get(l.a).push({ k: l.b, l }); nb.get(l.b).push({ k: l.a, l });
  }
  const parent = new Map();
  const find = (x) => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
  const union = (a, b) => { if (!parent.has(a)) parent.set(a, a); if (!parent.has(b)) parent.set(b, b); const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra, rb); };
  const why = [];
  const label = (n) => n.title || (n.username ? '@' + n.username : n.key);
  const STRONG_TIE = new Set(['admin', 'uploaded', 'posted', 'credited', 'payment', 'bot', 'same', 'personal', 'named', 'bio']);
  const ROLE = { same: 'runs it', personal: 'personal channel', named: 'named after them', bio: 'in their bio', admin: 'admin', uploaded: 'uploader', posted: 'posts files', credited: 'credit', payment: 'payment', bot: 'bot', forward: 'forwarded' };
  for (const n of graph.nodes) {
    if (n.type === 'channel') continue;
    const all = (nb.get(n.key) || []);
    // Only ties that say who runs or feeds a channel (an @mention alone doesn't).
    const strong = all.filter(x => Object.keys(x.l.kinds).some(k => STRONG_TIE.has(k)));
    const chans = [...new Set(strong.filter(x => isPir(byKey.get(x.k))).map(x => x.k))];
    if (chans.length < 2) continue;
    // A bot tied to many channels is a common tool, not an operator.
    if (n.type === 'bot' && all.length > 8) continue;
    for (let i = 1; i < chans.length; i++) union(chans[0], chans[i]);
    const kinds = [...new Set(strong.flatMap(x => Object.keys(x.l.kinds).filter(k => STRONG_TIE.has(k))))].map(k => ROLE[k] || k);
    why.push({ chans, text: (n.type === 'payment' ? 'Payment detail ' : n.type === 'credit' ? 'Ripper credit ' : n.type === 'bot' ? 'Bot ' : 'Person ') + label(n) + ' (' + kinds.join(', ') + ') in ' + chans.length + ' channels', entity: { key: n.key, type: n.type, label: label(n), link: n.link || null, tgId: n.tgId || null } });
  }
  for (const l of graph.links) {
    if (l.kinds.same && isPir(byKey.get(l.a)) && isPir(byKey.get(l.b))) {
      union(l.a, l.b);
      why.push({ chans: [l.a, l.b], text: 'Look like the same pirate: ' + label(byKey.get(l.a)) + ' and ' + label(byKey.get(l.b)) + (l.why ? ' (' + l.why + ')' : '') });
    }
  }
  const groups = new Map();
  for (const k of parent.keys()) { const r = find(k); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(k); }
  const kl = keyOfLink || ((x) => x);
  const memberSets = networks.map(nw => ({ id: nw.id, name: nw.name, keys: new Set((nw.members || []).map(m => (m.link && kl(m.link)) || m.key)) }));
  const dis = new Set(dismissed);
  const out = [];
  for (const keys of groups.values()) {
    if (keys.length < 2) continue;
    keys.sort();
    const sig = keys.join(',');
    if (dis.has(sig)) continue;
    if (memberSets.some(m => keys.every(k => m.keys.has(k)))) continue;
    const inNets = memberSets.filter(m => keys.some(k => m.keys.has(k))).map(m => ({ id: m.id, name: m.name }));
    const set = new Set(keys);
    const reasons = why.filter(w => w.chans.some(c => set.has(c)));
    out.push({
      sig, size: keys.length, pirates: keys.filter(k => byKey.get(k).state === 'pirate').length, inNetworks: inNets,
      channels: keys.map(k => { const n = byKey.get(k); return { key: k, title: label(n), link: n.link, state: n.state, subs: n.subs }; }),
      entities: reasons.filter(w => w.entity).map(w => w.entity).slice(0, 12),
      why: reasons.map(w => w.text).slice(0, 8),
    });
  }
  out.sort((a, b) => b.pirates - a.pirates || b.size - a.size);
  return out.slice(0, 15);
}
