// /team > Piracy (2026-11-12). Admin only.
// GET    /api/team-piracy                    -> { rows, signature, terms, candidates, candidatesReady, families, famOf }
//          families: channels that look like the same pirate (lib/piracy-reupload.js),
//          famOf: { <link>: index into families } for every log row and find.
// PATCH  /api/team-piracy {id, candidate:true, status} -> review a scanner find
// PATCH  /api/team-piracy {brand:{...}} -> save the brand profile (site_settings.piracy_brand)
// PATCH  /api/team-piracy {notice:true, id, step, on?, outcome?, ack_ref?, reply?} -> grievance follow-up on a notice
// PATCH  /api/team-piracy {cloud:true, url, status} -> cloud link: new | reported | removed | ignored
// POST   /api/team-piracy {action:'add', notice_label, reported_on, items:[...]}
//          items: { link, kind, scope, channel_name, subscribers, role }
//          Adds or updates one log row per link (a link reported again keeps
//          its row: times_reported +1, last_reported_on / notice_label updated).
// POST   /api/team-piracy {action:'check', ids?} -> runs the Telegram check now
// POST   /api/team-piracy {action:'check_clouds', urls?} -> cloud links still up? (new/reported ones, or urls)
// PATCH  /api/team-piracy {id, status?, notes?}  -> manual status / notes
// DELETE /api/team-piracy?id=<uuid>
import { getSupabase, json, requireAdmin, fetchAllRows } from './lib/supabase.js';
import { requireSection } from './lib/team-access.js';
import { PIRACY_TABLE, checkPiracyLinks, addPiracyItems, piracyIngestKey } from './lib/piracy.js';
import { holdConflict } from './lib/piracy-hold.js';
import { piracyAudit, actorOf } from './lib/piracy-audit.js';
import { buildFamilies, identityOf } from './lib/piracy-reupload.js';
import { loadBrand, cleanBrand, mergeBrand, brandDefaults } from './lib/piracy-brand.js';
import { checkCloudLinks } from './lib/piracy-cloud.js';
import { tgPreview, tgGather, tgPost, guessVerdict, brandMatcher, officialOf } from './lib/piracy-preview.js';
import { verifyPiracyLinks } from './lib/piracy-verify.js';
import { loadHealth, saveHealth } from './lib/piracy-health.js';
import { WEB_TABLE } from './lib/piracy-web.js';

const STATUSES = ['reported', 'up', 'removed', 'moved', 'unchecked'];

// A short version of a link check's result for the audit log.
function summarize(r) {
  if (!r || typeof r !== 'object') return null;
  const out = {};
  for (const k of Object.keys(r)) { const v = r[k]; out[k] = Array.isArray(v) ? v.length : (typeof v === 'object' ? null : v); }
  return out;
}

function todayIST() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}
const clip = (v, n) => (v == null ? null : String(v).trim().slice(0, n) || null);

export async function handler(event, context) {
  const auth = await requireSection(context, 'piracy');
  if (!auth.authorized) return auth.response;
  const supabase = getSupabase();

  if (event.httpMethod === 'GET') {
    const { data, error } = await supabase.from(PIRACY_TABLE).select('*')
      .order('last_reported_on', { ascending: false });
    let signature = null, terms = null, candidates = [], candidatesReady = false;
    try {
      const { data: s } = await supabase.from('site_settings').select('*').eq('id', 'main').maybeSingle();
      signature = (s && s.piracy_signature) || null;
      terms = (s && s.piracy_terms) || null;
    } catch (e) { /* columns not added yet */ }
    try {
      const { data: c, error: cErr } = await supabase.from('piracy_candidates').select('*')
        .order('score', { ascending: false }).limit(500);
      if (!cErr) { candidates = c || []; candidatesReady = true; }
    } catch (e) { /* table not added yet */ }
    // Requests for our courses in pirate groups (2026-12-15): counts only,
    // no names. Last 90 days, a few small columns.
    let requests = [], requestsReady = false;
    try {
      const since = new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10);
      const { data: q, error: qErr } = await supabase.from('piracy_requests').select('channel_key, channel_title, day, course').gte('day', since).limit(5000);
      if (!qErr) { requests = q || []; requestsReady = true; }
    } catch (e) { /* table not added yet */ }
    // Notice register (2026-12-15): one row per notice sent, newest first.
    let notices = [], noticesReady = false;
    try {
      const { data: n, error: nErr } = await supabase.from('piracy_notices')
        .select('id, ref, brand, platform, sent_on, sent_to, method, subject, report_ids, links, reply, reply_on, source, created_by, created_at')
        .order('sent_on', { ascending: false }).order('created_at', { ascending: false }).limit(1000);
      if (!nErr) { notices = n || []; noticesReady = true; }
    } catch (e) { /* table not added yet */ }
    // Grievance follow-up (2026-12-16): acknowledged / resolved / escalated.
    // Own query so the register still loads before these columns exist.
    let noticeTrackReady = false;
    if (noticesReady) {
      try {
        const { data: t, error: tErr } = await supabase.from('piracy_notices')
          .select('id, ack_on, ack_ref, done_on, outcome, escalated_on')
          .order('sent_on', { ascending: false }).order('created_at', { ascending: false }).limit(1000);
        if (!tErr) {
          noticeTrackReady = true;
          const by = {}; (t || []).forEach(x => { by[x.id] = x; });
          notices.forEach(n => { const x = by[n.id]; if (x) Object.assign(n, { ack_on: x.ack_on, ack_ref: x.ack_ref, done_on: x.done_on, outcome: x.outcome, escalated_on: x.escalated_on }); });
        }
      } catch (e) { /* columns not added yet */ }
    }
    let runs = [];
    try {
      // quick = the twice-a-day read of channels that delete their posts (2026-12-17), not a scan.
      let { data: r, error: rErr } = await supabase.from('piracy_scan_runs').select('id, ran_at, duration_s, candidates, lookups, post_searches, term_stats, quick:report->purging->only')
        .order('ran_at', { ascending: false }).limit(60);
      if (rErr) ({ data: r, error: rErr } = await supabase.from('piracy_scan_runs').select('id, ran_at, duration_s, candidates, lookups, post_searches, term_stats')
        .order('ran_at', { ascending: false }).limit(60));
      if (!rErr) runs = (r || []).filter(x => x.quick !== true);
    } catch (e) { /* table not added yet */ }
    let ingested = [], ingestReady = false;
    try {
      const { data: g, error: gErr } = await supabase.from('piracy_ingested').select('*')
        .order('ingested_at', { ascending: false }).limit(10);
      if (!gErr) { ingested = g || []; ingestReady = true; }
    } catch (e) { /* table not added yet */ }
    const ingest = { key: piracyIngestKey(process.env.SUPABASE_SERVICE_KEY), ready: ingestReady, recent: ingested };
    // Saved posts (evidence the scanner kept) and cloud links (2026-12-12).
    // Admin-only and opened by hand: text clipped to keep the answer small.
    let captures = [], clouds = [], cloudsReady = false;
    try {
      const { data: cp, error: cpErr } = await supabase.from('piracy_captures')
        .select('post_link, channel_link, posted_at, captured_at, text, file_name, file_size, sender_username, sender_id, record_sha256, screenshot_path')
        .order('captured_at', { ascending: false }).limit(1500);
      if (!cpErr) captures = (cp || []).map(c => Object.assign(c, { text: (c.text || '').slice(0, 280) }));
    } catch (e) { /* table not added yet */ }
    try {
      const { data: cl, error: clErr } = await supabase.from('piracy_cloud_links').select('*').order('first_seen_at', { ascending: false }).limit(1000);
      if (!clErr) { clouds = cl || []; cloudsReady = true; }
      // Latest "still up?" result per cloud link (2026-12-13), from the shared check history.
      if (cloudsReady && clouds.length) {
        const { data: ck, error: ckErr } = await supabase.from('piracy_link_checks').select('link, status, note, checked_at')
          .not('link', 'like', 'https://t.me/%').order('checked_at', { ascending: false }).limit(3000);
        if (!ckErr) {
          const last = new Map();
          for (const c of ck || []) if (!last.has(c.link)) last.set(c.link, c);
          clouds.forEach(c => { const x = last.get(c.url); if (x) c.check = { status: x.status, note: x.note, at: x.checked_at }; });
        }
      }
    } catch (e) { /* table not added yet */ }
    // Other courses in pirate channels (2026-12-17): grouped by brand here so
    // only a small summary goes to the browser. null until its SQL is run.
    let otherCourses = null;
    try {
      const oc = await fetchAllRows(() => supabase.from('piracy_other_courses')
        .select('brand_key, brand_label, channel_link, channel_title, subscribers, posts, samples, last_seen_at').order('brand_key').order('channel_key'));
      const by = new Map();
      for (const r of oc) {
        const b = by.get(r.brand_key) || { key: r.brand_key, label: r.brand_label || r.brand_key, channels: 0, posts: 0, reach: 0, last: null, top: [] };
        b.channels++; b.posts += r.posts || 0; b.reach += r.subscribers || 0;
        if (!b.last || r.last_seen_at > b.last) b.last = r.last_seen_at;
        b.top.push({ title: r.channel_title, link: r.channel_link, subs: r.subscribers, posts: r.posts, samples: (r.samples || []).slice(0, 3) });
        by.set(r.brand_key, b);
      }
      otherCourses = [...by.values()].map(b => Object.assign(b, { top: b.top.sort((x, y) => (y.posts || 0) - (x.posts || 0)).slice(0, 5) }))
        .sort((a, b) => b.channels - a.channels || b.posts - a.posts);
    } catch (e) { /* table not added yet */ }
    // Channels that delete their own posts on a timer (2026-12-17), from the
    // scanner's watch list. Best effort: needs the auto_delete_s SQL.
    let purgers = [];
    try {
      const { data: pg, error: pgErr } = await supabase.from('piracy_watch').select('key, link, username, tg_id, title, auto_delete_s')
        .gt('auto_delete_s', 0).lte('auto_delete_s', 7 * 86400).limit(500);
      if (!pgErr) purgers = pg || [];
    } catch (e) { /* column not added yet */ }
    // Elsewhere on the web (2026-12-17): finds from "Search the web" and links sent to Google for de-listing.
    let web = [], webReady = false;
    try {
      const { data: wf, error: wfErr } = await supabase.from(WEB_TABLE).select('*').order('first_seen_at', { ascending: false }).limit(1000);
      if (!wfErr) { web = wf || []; webReady = true; }
    } catch (e) { /* table not added yet */ }
    // Search terms the scanner learned from confirmed pirate chats (2026-12-13).
    let learned = [], learnedReady = false;
    try {
      const { data: lt, error: ltErr } = await supabase.from('piracy_learned_terms').select('*').order('learned_at', { ascending: false }).limit(500);
      if (!ltErr) { learned = lt || []; learnedReady = true; }
    } catch (e) { /* table not added yet */ }
    const bp = await loadBrand(supabase);
    const brand = { profile: bp.brand, saved: bp.saved, ready: bp.ready, defaults: brandDefaults() };
    // Unattended jobs (2026-12-17): the scanner's last run and the daily re-check.
    const hl = await loadHealth(supabase);
    const health = { ready: hl.ready, ...(hl.health || {}) };
    if (error) return json(200, { rows: [], signature, terms, candidates, candidatesReady, runs, ingest, brand, error: error.message });
    // Re-upload families: pure computation on what was just read (about 10 ms
    // for 240 log rows), so it can't break the tab: on any error, none.
    let families = [], famOf = {};
    try {
      families = buildFamilies(data || [], candidates);
      const idx = new Map();
      families.forEach((f, i) => f.channels.forEach(c => idx.set(c.id, i)));
      for (const x of [...(data || []), ...candidates]) {
        const i = idx.get(identityOf(x.link));
        if (i !== undefined) famOf[x.link] = i;
      }
    } catch (e) { families = []; famOf = {}; }
    return json(200, { rows: data || [], signature, terms, candidates, candidatesReady, runs, ingest, families, famOf, captures, clouds, cloudsReady, web, webReady, purgers, otherCourses, learned, learnedReady, brand, requests, requestsReady, notices, noticesReady, noticeTrackReady, health });
  }

  let body;
  try { body = JSON.parse(event.body || '{}'); } catch { return json(400, { error: 'invalid JSON' }); }

  if (event.httpMethod === 'POST' && body.action === 'check') {
    try {
      const ids = Array.isArray(body.ids) ? body.ids.slice(0, 200) : null;
      const result = await checkPiracyLinks(supabase, { ids, concurrency: 8, budgetMs: 8000 });
      await piracyAudit(supabase, actorOf(auth), 'links_checked', ids ? ids.length + ' links' : 'all links', { ids, result: summarize(result) });
      return json(200, result);
    } catch (e) { return json(500, { error: e.message }); }
  }

  // A find's recent posts and files from Telegram's public page (2026-12-15).
  if (event.httpMethod === 'POST' && body.action === 'preview') {
    const link = String(body.link || '');
    if (!/^https:\/\/t\.me\//.test(link)) return json(400, { error: 'not a t.me link' });
    try { return json(200, await tgPreview(link)); }
    catch (e) { return json(502, { error: e.name === 'AbortError' ? 'Telegram did not answer in time' : e.message }); }
  }

  // Evidence for a notice from one link (2026-12-16): channel page + public
  // search for the brand's material. Read-only; nothing is stored.
  if (event.httpMethod === 'POST' && body.action === 'gather') {
    const link = String(body.link || '').trim();
    if (!/^https:\/\/t\.me\//.test(link)) return json(400, { error: 'Paste a t.me link' });
    try {
      const bp = await loadBrand(supabase);
      return json(200, await tgGather(link, bp.brand));
    } catch (e) { return json(502, { error: e.name === 'AbortError' ? 'Telegram did not answer in time' : e.message }); }
  }

  // Still-up links checked by the channel's permanent Telegram id (2026-12-15).
  if (event.httpMethod === 'POST' && body.action === 'verify') {
    const ids = Array.isArray(body.ids) ? body.ids.filter(x => typeof x === 'string').slice(0, 12) : [];
    if (!ids.length) return json(400, { error: 'no links' });
    try {
      const r = await verifyPiracyLinks(supabase, ids, { budgetMs: 8000 });
      const tally = {}; r.results.forEach(x => { tally[x.verdict] = (tally[x.verdict] || 0) + 1; });
      await piracyAudit(supabase, actorOf(auth), 'links_verified', r.results.length + ' links', { ids, tally });
      return json(200, r);
    } catch (e) { return json(500, { error: e.message }); }
  }

  // Clean-up (2026-12-15): scanner guesses that came from students asking, not
  // pirates supplying. people: person keys whose "uploaded"/"posted" links go;
  // finds: scanner finds whose price-word reason goes (score -2). Only scanner
  // guesses: the takedown log, networks and reviewed finds are not touched.
  if (event.httpMethod === 'POST' && body.action === 'cleanup_requests') {
    const people = (Array.isArray(body.people) ? body.people : []).filter(k => typeof k === 'string' && /^user:\d+$/.test(k)).slice(0, 200);
    const finds = (Array.isArray(body.finds) ? body.finds : []).filter(x => typeof x === 'string').slice(0, 200);
    if (!people.length && !finds.length) return json(400, { error: 'nothing selected' });
    let edges = 0, fixed = 0;
    try {
      if (people.length) {
        const { data, error } = await supabase.from('piracy_edges').delete().in('src', people).in('kind', ['uploaded', 'posted']).select('src');
        if (error) return json(500, { error: error.message });
        edges = (data || []).length;
      }
      const SALE = 'Sale or price post';
      for (const id of finds) {
        const { data: c } = await supabase.from('piracy_candidates').select('id, status, score, reasons').eq('id', id).maybeSingle();
        if (!c || !['new', 'aside'].includes(c.status) || !Array.isArray(c.reasons)) continue;
        const reasons = c.reasons.filter(r => !String(r).startsWith(SALE));
        if (reasons.length === c.reasons.length) continue;
        const { error } = await supabase.from('piracy_candidates').update({ reasons, score: Math.max(0, (c.score || 0) - 2) }).eq('id', id).eq('status', c.status);
        if (!error) fixed++;
      }
      await piracyAudit(supabase, actorOf(auth), 'scanner_links_cleaned', people.length + ' people, ' + finds.length + ' finds', { people, finds, edges_removed: edges, finds_fixed: fixed });
      return json(200, { ok: true, edges, fixed });
    } catch (e) { return json(500, { error: e.message }); }
  }

  // Automatic clean-up (2026-12-16, "can't the cleanups happen after checking
  // links of infringing messages if they are public, automatically?"): /team
  // sends the Map's clean-up list when the Map opens; each guess's post is read
  // from Telegram's public page and judged (guessVerdict): someone asking, chat
  // or nothing of the brand's = the guess goes; the brand's material shared =
  // kept; deleted / photo-only / unreadable = left for a person. Only scanner
  // guesses, as in cleanup_requests. dry: judge only, change nothing.
  if (event.httpMethod === 'POST' && body.action === 'cleanup_auto') {
    const people = (Array.isArray(body.people) ? body.people : []).filter(k => typeof k === 'string' && /^user:\d+$/.test(k)).slice(0, 200);
    const findIds = (Array.isArray(body.finds) ? body.finds : []).filter(x => typeof x === 'string').slice(0, 50);
    const dry = body.dry === true;
    const deadline = Date.now() + 7000;
    try {
      const brand = { ...(await loadBrand(supabase)).brand };
      const { data: pricing } = await supabase.from('site_pricing').select('price, price_old');
      brand.official = officialOf(brand, pricing || []);
      const matcher = brandMatcher(brand);
      const edges = [];
      for (let i = 0; i < people.length; i += 100) {
        const { data, error } = await supabase.from('piracy_edges').select('src, dst, kind, sample').in('src', people.slice(i, i + 100)).in('kind', ['uploaded', 'posted']);
        if (error) return json(500, { error: error.message });
        edges.push(...(data || []));
      }
      const finds = [];
      if (findIds.length) {
        const { data } = await supabase.from('piracy_candidates').select('id, status, score, reasons, sample_links').in('id', findIds);
        finds.push(...(data || []).filter(c => ['new', 'aside'].includes(c.status)));
      }
      const links = [...new Set([...edges.map(e => e.sample), ...finds.flatMap(c => (Array.isArray(c.sample_links) ? c.sample_links : []).slice(0, 3))].filter(l => /^https:\/\/t\.me\/[A-Za-z]\w{3,31}\/\d+$/.test(l || '')))];
      const posts = {};
      let i = 0;
      const worker = async () => { while (i < links.length && Date.now() < deadline) { const l = links[i++]; posts[l] = await tgPost(l); } };
      await Promise.all(Array.from({ length: 8 }, worker));
      const judge = l => posts[l] ? { link: l, ...guessVerdict(posts[l], brand, matcher) } : null;
      const outPeople = {}, gone = [];
      for (const k of people) {
        const mine = edges.filter(e => e.src === k);
        const rows = mine.map(e => ({ e, v: e.sample ? judge(e.sample) : { link: null, verdict: 'unknown', why: 'no post saved' } }));
        if (rows.some(r => !r.v)) { outPeople[k] = { pending: true }; continue; }
        rows.filter(r => r.v.verdict === 'remove').forEach(r => gone.push(r.e));
        outPeople[k] = { posts: rows.map(r => r.v), removed: rows.filter(r => r.v.verdict === 'remove').length, kept: rows.filter(r => r.v.verdict === 'keep').length, unknown: rows.filter(r => r.v.verdict === 'unknown').length };
      }
      const outFinds = {}, fixFinds = [];
      const SALE = 'Sale or price post';
      for (const c of finds) {
        const ls = (Array.isArray(c.sample_links) ? c.sample_links : []).slice(0, 3).filter(l => /^https:\/\/t\.me\/[A-Za-z]\w{3,31}\/\d+$/.test(l));
        const vs = ls.map(judge);
        if (vs.some(v => !v)) { outFinds[c.id] = { pending: true }; continue; }
        const read = vs.filter(v => v.verdict !== 'unknown');
        const verdict = vs.some(v => v.verdict === 'keep') ? 'keep' : read.length && read.every(v => v.verdict === 'remove') ? 'remove' : 'unknown';
        outFinds[c.id] = { verdict, posts: vs };
        if (verdict === 'remove') fixFinds.push(c);
      }
      let edgesRemoved = 0, fixed = 0;
      if (!dry) {
        for (const e of gone) {
          const { data, error } = await supabase.from('piracy_edges').delete().eq('src', e.src).eq('dst', e.dst).eq('kind', e.kind).select('src');
          if (!error) edgesRemoved += (data || []).length;
        }
        for (const c of fixFinds) {
          const reasons = (c.reasons || []).filter(r => !String(r).startsWith(SALE));
          if (reasons.length === (c.reasons || []).length) continue;
          const { error } = await supabase.from('piracy_candidates').update({ reasons, score: Math.max(0, (c.score || 0) - 2) }).eq('id', c.id).eq('status', c.status);
          if (!error) fixed++;
        }
        if (edgesRemoved || fixed) {
          await piracyAudit(supabase, actorOf(auth), 'scanner_links_cleaned', 'automatic: ' + edgesRemoved + ' links, ' + fixed + ' finds', {
            auto: true, edges_removed: edgesRemoved, finds_fixed: fixed,
            removed: gone.slice(0, 200).map(e => ({ src: e.src, dst: e.dst, kind: e.kind, post: e.sample })),
            finds: fixFinds.map(c => c.id),
          });
        }
      }
      return json(200, { ok: true, dry, people: outPeople, finds: outFinds, edges: edgesRemoved, fixed, read: Object.keys(posts).length, of: links.length });
    } catch (e) { return json(500, { error: e.message }); }
  }

  // Search YouTube (2026-12-17, register phase 2): videos that may be the
  // brand's course uploaded by someone else. Manual button only: 3 searches,
  // about 300 of the 10,000 daily YouTube API units. Nothing is stored; the
  // team reports from the list and "I sent it" logs them in the register.
  if (event.httpMethod === 'POST' && body.action === 'yt_search') {
    const key = process.env.YOUTUBE_API_KEY;
    if (!key) return json(400, { error: 'YOUTUBE_API_KEY is not set in Netlify' });
    const { brand } = await loadBrand(supabase);
    const name = (brand.aliases && brand.aliases[0]) || brand.name;
    const ctx = (brand.context_words || []).join(' ').toUpperCase() || 'course';
    const queries = [name + ' ' + ctx, name + ' course', name + ' lecture'];
    const own = new Set((brand.own_youtube || []).map(x => String(x).trim()));
    const names = [...new Set([...(brand.aliases || []), brand.name, ...(brand.people || [])].filter(Boolean).map(x => String(x).toLowerCase()))];
    const found = new Map(); const errors = [];
    await Promise.all(queries.map(async q => {
      try {
        const u = 'https://www.googleapis.com/youtube/v3/search?' + new URLSearchParams({ part: 'snippet', type: 'video', q, maxResults: '50', regionCode: 'IN', key });
        const r = await fetch(u); const d = await r.json();
        if (!r.ok) throw new Error((d.error && d.error.message) || 'HTTP ' + r.status);
        for (const it of d.items || []) {
          const id = it.id && it.id.videoId, sn = it.snippet || {};
          if (!id || own.has(sn.channelId)) continue;
          const text = ((sn.title || '') + ' ' + (sn.description || '')).toLowerCase();
          const hits = names.filter(n => new RegExp('(^|[^a-z0-9])' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^a-z0-9]|$)').test(text));
          if (!hits.length) continue;
          const x = found.get(id) || { id, url: 'https://www.youtube.com/watch?v=' + id, title: sn.title, channel: sn.channelTitle, channelId: sn.channelId, published: sn.publishedAt, about: (sn.description || '').slice(0, 200), hits, queries: [] };
          x.queries.push(q); found.set(id, x);
        }
      } catch (e) { errors.push(q + ': ' + e.message); }
    }));
    const { data: logged } = await supabase.from(PIRACY_TABLE).select('link, status');
    const inLog = new Map((logged || []).map(r => [r.link, r.status]));
    const videos = [...found.values()].map(v => Object.assign(v, { logged: inLog.get(v.url) || null })).sort((a, b) => String(b.published).localeCompare(String(a.published)));
    await piracyAudit(supabase, actorOf(auth), 'youtube_searched', queries.join(' | '), { videos: videos.length, errors: errors.length });
    return json(200, { videos, queries, errors });
  }

  // Search the web (2026-12-17): starts piracy-web-background.js (Claude web
  // search, 20 to 60 seconds) and returns at once; the page polls the GET for
  // health.web. One run at a time: a run that started under 5 minutes ago and
  // hasn't finished blocks a new one.
  if (event.httpMethod === 'POST' && body.action === 'web_search') {
    if (!process.env.ANTHROPIC_API_KEY) return json(400, { error: 'ANTHROPIC_API_KEY is not set in Netlify' });
    const { health, ready } = await loadHealth(supabase);
    if (!ready) return json(409, { error: 'Run the piracy_health SQL at the end of supabase/schema.sql first.' });
    const { error: tErr } = await supabase.from(WEB_TABLE).select('url').limit(1);
    if (tErr) return json(409, { error: 'Run the piracy_web_finds SQL at the end of supabase/schema.sql first.' });
    const w = (health && health.web) || {};
    if (w.running && Date.now() - Date.parse(w.at) < 5 * 60000) return json(409, { error: 'A web search is already running. It takes about a minute.' });
    const at = new Date().toISOString();
    await saveHealth(supabase, 'web', { at, running: true });
    try {
      const proto = (event.headers && (event.headers['x-forwarded-proto'] || event.headers['X-Forwarded-Proto'])) || 'http';
      const host = event.headers && (event.headers.host || event.headers.Host);
      const r = await fetch(proto + '://' + host + '/.netlify/functions/piracy-web-background', {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-internal-secret': process.env.SUPABASE_SERVICE_KEY || '' },
        body: JSON.stringify({ actor: actorOf(auth) }),
      });
      if (r.status >= 400) throw new Error('could not start the search (HTTP ' + r.status + ')');
    } catch (e) {
      await saveHealth(supabase, 'web', { at, ok: false, why: e.message });
      return json(500, { error: e.message });
    }
    return json(200, { ok: true, at });
  }

  if (event.httpMethod === 'POST' && body.action === 'check_clouds') {
    try {
      const urls = Array.isArray(body.urls) ? body.urls.filter(u => typeof u === 'string' && /^https?:\/\//.test(u)).slice(0, 40) : null;
      const r = await checkCloudLinks(supabase, { urls, budgetMs: 8000, actor: actorOf(auth) });
      await piracyAudit(supabase, actorOf(auth), 'cloud_links_checked', r.checked + ' of ' + r.total + ' cloud links', { up: r.up, removed: r.removed, unchecked: r.unchecked, error: r.error });
      return json(200, r);
    } catch (e) { return json(/piracy_link_checks/.test(e.message) ? 409 : 500, { error: e.message }); }
  }

  if (event.httpMethod === 'POST' && body.action === 'add') {
    if (!Array.isArray(body.items) || !body.items.length) return json(400, { error: 'nothing to add' });
    const conflict = await holdConflict(supabase, body.items.map(i => i && i.link));
    if (conflict) return json(409, { error: conflict, hold: true });
    try {
      const r = await addPiracyItems(supabase, { items: body.items, notice_label: body.notice_label, reported_on: body.reported_on, source: 'team', created_by: actorOf(auth), sent_to: body.sent_to, method: body.method, draft_id: body.draft_id });
      if (r.empty) return json(400, { error: 'no valid links' });
      await piracyAudit(supabase, actorOf(auth), 'log_added', body.notice_label || null, {
        reported_on: body.reported_on || null, added: r.added, updated: r.updated,
        links: body.items.slice(0, 200).map(it => it && it.link).filter(Boolean),
      });
      return json(200, { ok: true, added: r.added, updated: r.updated, noticeRef: r.noticeRef });
    } catch (e) { return json(500, { error: e.message }); }
  }

  // Scanner finds: mark reviewed ('confirmed' once turned into a notice,
  // 'dismissed' when it isn't piracy, 'new' to undo).
  // Brand profile (2026-12-13): only known fields, merged over the defaults
  // when read. Sending {brand:null} goes back to the defaults.
  if (event.httpMethod === 'PATCH' && Object.prototype.hasOwnProperty.call(body, 'brand')) {
    const clean = body.brand === null ? null : cleanBrand(body.brand);
    const before = await loadBrand(supabase);
    const { error } = await supabase.from('site_settings').update({ piracy_brand: clean }).eq('id', 'main');
    if (error) return json(/piracy_brand/.test(error.message) ? 409 : 500, { error: /piracy_brand/.test(error.message) ? 'Run the piracy_brand SQL at the end of supabase/schema.sql first.' : error.message });
    const changed = clean ? Object.keys(clean).filter(k => JSON.stringify(clean[k]) !== JSON.stringify((before.saved || {})[k])) : ['reset'];
    await piracyAudit(supabase, actorOf(auth), 'brand_changed', changed.join(', ').slice(0, 200) || 'no change', { fields: changed });
    return json(200, { ok: true, brand: { profile: mergeBrand(clean), saved: clean, ready: true, defaults: brandDefaults() } });
  }

  // Grievance follow-up on a notice (2026-12-16). India: the Grievance
  // Officer acknowledges (24 h), acts (72 h for removal requests, 15 days at
  // most), and an unresolved complaint can go to the Grievance Appellate
  // Committee within 30 days. step: ack | done | escalated | undo_ack | undo_done | undo_escalated.
  if (event.httpMethod === 'PATCH' && body.notice) {
    const steps = ['ack', 'done', 'escalated', 'undo_ack', 'undo_done', 'undo_escalated'];
    if (!body.id || !steps.includes(body.step)) return json(400, { error: 'id and a valid step required' });
    const on = /^\d{4}-\d{2}-\d{2}$/.test(body.on || '') && body.on <= todayIST() ? body.on : todayIST();
    const patch = body.step === 'ack' ? { ack_on: on, ack_ref: clip(body.ack_ref, 200) || null }
      : body.step === 'done' ? { done_on: on, outcome: ['removed', 'partly', 'refused'].includes(body.outcome) ? body.outcome : 'removed' }
      : body.step === 'escalated' ? { escalated_on: on }
      : body.step === 'undo_ack' ? { ack_on: null, ack_ref: null }
      : body.step === 'undo_done' ? { done_on: null, outcome: null }
      : { escalated_on: null };
    if (typeof body.reply === 'string' && body.reply.trim()) { patch.reply = clip(body.reply, 4000); patch.reply_on = on; }
    const { data: before } = await supabase.from('piracy_notices').select('ref, ack_on, ack_ref, done_on, outcome, escalated_on').eq('id', body.id).maybeSingle();
    const { error } = await supabase.from('piracy_notices').update(patch).eq('id', body.id);
    if (error) return json(/ack_on|done_on|outcome|escalated_on|ack_ref/.test(error.message) ? 409 : 500, { error: /ack_on|done_on|outcome|escalated_on|ack_ref/.test(error.message) ? 'Run the grievance follow-up SQL at the end of supabase/schema.sql first.' : error.message });
    await piracyAudit(supabase, actorOf(auth), 'notice_followup', before ? before.ref : String(body.id), { id: body.id, step: body.step, from: before || null, to: patch });
    return json(200, { ok: true, patch });
  }

  if (event.httpMethod === 'PATCH' && body.cloud) {
    if (!body.url || !['new', 'reported', 'removed', 'ignored'].includes(body.status)) return json(400, { error: 'url and a valid status required' });
    const { data: before } = await supabase.from('piracy_cloud_links').select('status').eq('url', body.url).maybeSingle();
    const { error } = await supabase.from('piracy_cloud_links')
      .update({ status: body.status, reviewed_at: body.status === 'new' ? null : new Date().toISOString() }).eq('url', body.url);
    if (error) return json(500, { error: error.message });
    await piracyAudit(supabase, actorOf(auth), 'cloud_link_reviewed', body.url, { from: before ? before.status : null, to: body.status });
    return json(200, { ok: true });
  }

  // Web finds (2026-12-17): status (reported / not / ours / new), or
  // delist: links sent to Google Search for de-listing (rows are added for
  // links that aren't web finds, such as Telegram links, kind 'delist').
  if (event.httpMethod === 'PATCH' && body.web) {
    const now = new Date().toISOString();
    if (Array.isArray(body.delist)) {
      const urls = [...new Set(body.delist.filter(u => typeof u === 'string' && /^https?:\/\//.test(u)).map(u => u.slice(0, 1000)))].slice(0, 1000);
      if (!urls.length) return json(400, { error: 'no links' });
      const { data: old } = await supabase.from(WEB_TABLE).select('url').in('url', urls);
      const have = new Set((old || []).map(o => o.url));
      const fresh = urls.filter(u => !have.has(u)).map(u => { let h = ''; try { h = new URL(u).hostname.replace(/^www\./, ''); } catch (e) { /* keep empty */ } return { url: u, host: h, platform: /^(t\.me|telegram\.me)$/.test(h) ? 'telegram' : 'web', kind: 'delist', status: 'reported', delisted_at: now }; });
      if (fresh.length) { const { error } = await supabase.from(WEB_TABLE).insert(fresh); if (error) return json(500, { error: error.message }); }
      if (have.size) { const { error } = await supabase.from(WEB_TABLE).update({ delisted_at: now }).in('url', [...have]); if (error) return json(500, { error: error.message }); }
      await piracyAudit(supabase, actorOf(auth), 'search_delisting_sent', urls.length + ' links sent to Google Search', { links: urls.slice(0, 300), to: clip(body.to, 120) || 'Google Search' });
      return json(200, { ok: true, count: urls.length, at: now });
    }
    if (!body.url || !['new', 'reported', 'not', 'ours'].includes(body.status)) return json(400, { error: 'url and a valid status required' });
    const { data: before } = await supabase.from(WEB_TABLE).select('status').eq('url', body.url).maybeSingle();
    const { error } = await supabase.from(WEB_TABLE).update({ status: body.status, reviewed_at: body.status === 'new' ? null : now }).eq('url', body.url);
    if (error) return json(500, { error: error.message });
    await piracyAudit(supabase, actorOf(auth), 'web_find_reviewed', body.url, { from: before ? before.status : null, to: body.status });
    return json(200, { ok: true });
  }

  if (event.httpMethod === 'PATCH' && body.learned) {
    if (!body.term || !['active', 'ignored'].includes(body.status)) return json(400, { error: 'term and a valid status required' });
    const patch = { status: body.status };
    if (body.status === 'active') patch.runs_without_hit = 0;
    const { data: before } = await supabase.from('piracy_learned_terms').select('status').eq('term', body.term).maybeSingle();
    const { error } = await supabase.from('piracy_learned_terms').update(patch).eq('term', body.term);
    if (error) return json(500, { error: error.message });
    await piracyAudit(supabase, actorOf(auth), 'learned_term_reviewed', body.term, { from: before ? before.status : null, to: body.status });
    return json(200, { ok: true });
  }

  if (event.httpMethod === 'PATCH' && body.candidate) {
    // pending = piracy, act later; hold = investigation going on (2026-12-13).
    if (!body.id || !['new', 'pending', 'hold', 'confirmed', 'dismissed', 'aside'].includes(body.status)) return json(400, { error: 'id and a valid status required' });
    const { data: before } = await supabase.from('piracy_candidates').select('*').eq('id', body.id).maybeSingle();
    if (body.status === 'confirmed' && before && before.status === 'hold') return json(409, { error: 'This find is on hold for an investigation. Release the hold first.', hold: true });
    const patch = { status: body.status, reviewed_at: body.status === 'new' ? null : new Date().toISOString() };
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 1000) : null;
    let { error } = await supabase.from('piracy_candidates')
      .update(Object.assign({}, patch, { action_note: note, action_by: ['pending', 'hold'].includes(body.status) ? actorOf(auth) : null, action_at: ['pending', 'hold'].includes(body.status) ? patch.reviewed_at : null })).eq('id', body.id);
    if (error && /action_/.test(error.message)) ({ error } = await supabase.from('piracy_candidates').update(patch).eq('id', body.id)); // columns not added yet
    if (error) return json(500, { error: error.message });
    await piracyAudit(supabase, actorOf(auth), 'find_reviewed', before ? (before.link || before.title || String(body.id)) : String(body.id), {
      id: body.id, from: before ? before.status : null, to: body.status, note: note || undefined,
    });
    return json(200, { ok: true });
  }

  if (event.httpMethod === 'PATCH') {
    if (!body.id) return json(400, { error: 'id required' });
    const patch = {};
    if (typeof body.status === 'string') {
      if (!STATUSES.includes(body.status)) return json(400, { error: 'invalid status' });
      patch.status = body.status;
      patch.removed_on = body.status === 'removed' ? todayIST() : null;
    }
    if (typeof body.notes === 'string') patch.notes = clip(body.notes, 2000);
    if (!Object.keys(patch).length) return json(400, { error: 'nothing to update' });
    const { data: before } = await supabase.from(PIRACY_TABLE).select('*').eq('id', body.id).maybeSingle();
    const { error } = await supabase.from(PIRACY_TABLE).update(patch).eq('id', body.id);
    if (error) return json(500, { error: error.message });
    const was = {};
    if (before) Object.keys(patch).forEach(k => { was[k] = before[k] == null ? null : before[k]; });
    await piracyAudit(supabase, actorOf(auth), 'log_changed', before ? before.link : String(body.id), { id: body.id, from: was, to: patch });
    return json(200, { ok: true });
  }

  if (event.httpMethod === 'DELETE') {
    const id = (event.queryStringParameters || {}).id;
    if (!id) return json(400, { error: 'id required' });
    const { data: before } = await supabase.from(PIRACY_TABLE).select('*').eq('id', id).maybeSingle();
    const { error } = await supabase.from(PIRACY_TABLE).delete().eq('id', id);
    if (error) return json(500, { error: error.message });
    // The whole row is kept in the log, so a deletion can always be traced.
    await piracyAudit(supabase, actorOf(auth), 'log_deleted', before ? before.link : id, { id, row: before || null });
    return json(200, { ok: true });
  }

  return json(405, { error: 'method not allowed' });
}
