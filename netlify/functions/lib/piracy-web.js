// Search the web (2026-12-17, after comparing with Bytescare): pirate
// websites, social media posts and look-alike accounts that name the brand,
// found with Claude's web search tool (no search API key of our own; about
// 14 searches a run, roughly $0.15). Manual button only. Each search group is
// one Claude call that runs its searches and sorts every result into
// sells / shares / impersonates / check / ours / other; only the first four are kept,
// and only URLs that really came back from a search (never a URL the model
// wrote by itself). Rows go to piracy_web_finds; the team reviews them in
// Report > Elsewhere on the web.
import { saveHealth } from './piracy-health.js';
import { piracyAudit } from './piracy-audit.js';

const API = 'https://api.anthropic.com/v1/messages';
// Cheap model: it only reads search results and sorts them; a person reviews
// every find before anything is sent.
const MODEL = 'claude-haiku-5-5';
export const WEB_TABLE = 'piracy_web_finds';
export const WEB_KINDS = ['sells', 'shares', 'impersonates', 'check'];

// Social sites searched in the social group (allowed_domains).
// Reddit and Threads block Claude's search (the whole call fails if listed), so they're left out.
const SOCIAL = ['instagram.com', 'facebook.com', 'x.com', 'twitter.com', 'linkedin.com', 'quora.com', 'discord.com', 'discord.gg', 'github.com', 'sharechat.com', 'scribd.com'];

export function hostOf(url) {
  try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; }
}
export function webPlatformOf(url) {
  const h = hostOf(url);
  const is = re => re.test(h);
  if (is(/(^|\.)instagram\.com$/)) return 'instagram';
  if (is(/(^|\.)(facebook\.com|fb\.com|fb\.watch)$/)) return 'facebook';
  if (is(/(^|\.)(x\.com|twitter\.com)$/)) return 'x';
  if (is(/(^|\.)threads\.net$/)) return 'threads';
  if (is(/(^|\.)reddit\.com$|(^|\.)redd\.it$/)) return 'reddit';
  if (is(/(^|\.)linkedin\.com$/)) return 'linkedin';
  if (is(/(^|\.)quora\.com$/)) return 'quora';
  if (is(/(^|\.)(discord\.com|discord\.gg|discordapp\.com|disboard\.org)$/)) return 'discord';
  if (is(/(^|\.)github\.com$|(^|\.)githubusercontent\.com$/)) return 'github';
  if (is(/(^|\.)sharechat\.com$/)) return 'sharechat';
  if (is(/(^|\.)(t\.me|telegram\.me|telegram\.dog)$/)) return 'telegram';
  if (is(/(^|\.)(youtube\.com|youtu\.be)$/)) return 'youtube';
  if (is(/(^|\.)(drive|docs)\.google\.com$/)) return 'gdrive';
  if (is(/(^|\.)mega\.(nz|co\.nz|io)$/)) return 'mega';
  if (is(/terabox|1024tera|terasharelink|teraboxapp/)) return 'terabox';
  if (is(/(^|\.)mediafire\.com$/)) return 'mediafire';
  if (is(/(^|\.)dropbox\.com$/)) return 'dropbox';
  if (is(/(^|\.)pixeldrain\.com$/)) return 'pixeldrain';
  return 'web';
}

// Same page written two ways (http/https, www, tracking bits, trailing slash).
export function normUrl(url) {
  try {
    const u = new URL(String(url).trim());
    u.hash = '';
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid|gclid|igsh|si$|ref$|hl$)/i.test(k)) u.searchParams.delete(k);
    u.hostname = u.hostname.toLowerCase().replace(/^www\./, '');
    u.protocol = 'https:';
    return u.toString().replace(/\/$/, '');
  } catch { return ''; }
}

// Links that are the brand's own: its website (and subdomains), the brand
// profile's own_links (a domain, a page, or a handle like instagram.com/taai),
// its own Telegram channels and YouTube channels.
export function ownMatcher(brand) {
  const site = hostOf(brand.website || '');
  const plat = hostOf(brand.platform_url || '');
  const own = (brand.own_links || []).map(x => String(x).toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '')).filter(Boolean);
  const tg = new Set((brand.own_channels || []).map(x => String(x).toLowerCase().replace(/^@/, '')));
  const yt = (brand.own_youtube || []).map(x => String(x).toLowerCase()).filter(Boolean);
  return function isOwn(url) {
    const h = hostOf(url);
    if (!h) return false;
    for (const d of [site, plat]) if (d && (h === d || h.endsWith('.' + d))) return true;
    const bare = String(url).toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '');
    if (own.some(o => (o.includes('/') ? bare.startsWith(o) && !/[a-z0-9_.-]/.test(bare.charAt(o.length)) : h === o || h.endsWith('.' + o)))) return true;
    if (webPlatformOf(url) === 'telegram') {
      const m = bare.match(/^[^/]+\/(?:s\/)?([a-z0-9_]+)/);
      if (m && tg.has(m[1])) return true;
    }
    if (yt.length && webPlatformOf(url) === 'youtube' && yt.some(c => bare.includes(c))) return true;
    return false;
  };
}

// The searches, built from the brand profile so another brand works too.
export function webQueries(brand) {
  const name = (brand.aliases && brand.aliases[0]) || brand.name;
  const ctx = (brand.context_words || []).join(' ').toUpperCase();
  const what = (name + ' ' + ctx).trim();
  const person = (brand.people || [])[0] || '';
  const course = (brand.search_terms || []).find(t => /-|bundle|tests/i.test(t)) || '';
  const full = brand.full_name && brand.full_name !== name ? brand.full_name.replace(/^[^(]*\(|\)$/g, '') : '';
  return [
    { group: 'sites', label: 'Pirate websites and downloads', queries: [
      what + ' course free download',
      what + ' course telegram link',
      what + ' lectures drive link',
      person ? person + ' ' + ctx + ' lectures free download' : what + ' notes pdf free',
      course ? course + ' free' : what + ' course cheap price',
    ] },
    { group: 'social', label: 'Social media', domains: SOCIAL, queries: [
      what,
      what + ' course free',
      person ? person + ' ' + ctx : name + ' course',
      what + ' telegram',
    ] },
    { group: 'fake', label: 'Look-alike accounts and pages', queries: [
      what + ' official',
      full ? full : name + ' ' + ctx + ' institute',
      what + ' course discount coupon',
      what + ' app',
      name + ' ' + ctx + ' contact whatsapp',
    ] },
  ];
}

function systemPrompt(brand) {
  const name = brand.name;
  return 'You work for the copyright owner of ' + name + (brand.website ? ' (' + brand.website + ')' : '') + ', ' + (brand.about || 'an online course business') + '. ' +
    'You help its anti-piracy team find pages that share or sell ' + name + '\'s paid course without permission, and accounts or pages that pretend to be ' + name + ', so the team can review them and send takedown, search de-listing and impersonation reports. You only list links; you never download or open pirated files.\n\n' +
    'The brand: ' + name + '. Its people: ' + ((brand.people || []).join(', ') || 'none listed') + '. What it sells: ' + (brand.works || brand.content || 'paid courses') + '. ' +
    'Its own website: ' + (brand.website || 'unknown') + '. Its own pages and accounts: ' + [...(brand.own_links || []), ...(brand.own_channels || []).map(c => 't.me/' + c)].join(', ') + '.\n\n' +
    'Sort every search result into exactly one kind:\n' +
    '- sells: offers or sells ' + name + '\'s paid course, lectures, notes or tests (often cheap or "all courses") without being ' + name + '.\n' +
    '- shares: gives away ' + name + '\'s paid material or links to it for free (drive, mega, telegram, torrent, pdf, a repo with its files).\n' +
    '- impersonates: an account, page, channel, app or site that is not ' + name + ' but presents itself as ' + name + ' or its people (name, logo, "official"), for example to sell or collect money.\n' +
    '- check: worth a person\'s look but the page does not prove it: for example a document, repo, file or channel whose title names ' + name + ' or its people and may hold its material, or a channel or group offering "all courses" of this exam. Not for pages that only mention ' + name + ' in passing.\n' +
    '- ours: ' + name + '\'s own website, accounts or listings.\n' +
    '- other: anything else: other coaching brands, genuine reviews, students talking about ' + name + ', news, unrelated pages, or a page that only mentions ' + name + ' in passing.\n' +
    'Be strict: only call something sells, shares or impersonates when the page itself shows it. Free material that ' + name + ' gives away on its own site is not piracy, and neither are copies of ' + name + '\'s own free app on app download sites (APK mirrors): call those other. When unsure, use other.';
}

async function runGroup(apiKey, brand, g, signal) {
  const tool = { type: 'web_search_20250305', name: 'web_search', max_uses: g.queries.length, user_location: { type: 'approximate', country: 'IN' } };
  if (g.domains) tool.allowed_domains = g.domains;
  const r = await fetch(API, {
    method: 'POST', signal,
    headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: MODEL, max_tokens: 8000,
      system: systemPrompt(brand),
      tools: [tool],
      messages: [{ role: 'user', content: 'Run these web searches one by one, exactly as written:\n' + g.queries.map((q, i) => (i + 1) + '. ' + q).join('\n') +
        '\n\nThen reply with only a JSON array, no other text, with one entry for every result you saw: [{"url": "...", "kind": "sells|shares|impersonates|check|ours|other", "about": "one short line on what the page is", "evidence": "a few words from the page that show the kind, or empty"}]' }],
    }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error((j.error && j.error.message) || 'HTTP ' + r.status);
  const seen = new Map(); const ran = [];
  for (const b of j.content || []) {
    if (b.type === 'server_tool_use' && b.input && b.input.query) ran.push(b.input.query);
    if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) {
      for (const x of b.content) if (x && x.url) seen.set(normUrl(x.url), { url: x.url, title: x.title || '' });
    }
  }
  const text = (j.content || []).filter(b => b.type === 'text').map(b => b.text).join('\n');
  let list = [];
  const a = text.indexOf('['), z = text.lastIndexOf(']');
  if (a >= 0 && z > a) { try { list = JSON.parse(text.slice(a, z + 1)); } catch { list = []; } }
  if (!Array.isArray(list)) list = [];
  const out = [];
  for (const x of list) {
    if (!x || typeof x.url !== 'string') continue;
    const hit = seen.get(normUrl(x.url));
    if (!hit) continue; // only URLs a search really returned
    out.push({ url: hit.url, title: String(hit.title || '').slice(0, 300), kind: String(x.kind || 'other'), about: String(x.about || '').slice(0, 300), evidence: String(x.evidence || '').slice(0, 300), group: g.group });
  }
  return { found: out, results: seen.size, ran, searches: (j.usage && j.usage.server_tool_use && j.usage.server_tool_use.web_search_requests) || ran.length, usage: j.usage || {} };
}

// One run: all groups in parallel, then save. Returns a small report (also
// saved to piracy_health.web so Overview and the page can show it).
export async function runWebSearch(supabase, brand, { actor = 'team', timeoutMs = 240000, onRuns = null } = {}) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  const started = new Date().toISOString();
  if (!apiKey) { await saveHealth(supabase, 'web', { at: started, ok: false, why: 'ANTHROPIC_API_KEY is not set in Netlify' }); return null; }
  await saveHealth(supabase, 'web', { at: started, running: true });
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), timeoutMs);
  const isOwn = ownMatcher(brand);
  const groups = webQueries(brand);
  const errors = []; const runs = [];
  await Promise.all(groups.map(g => runGroup(apiKey, brand, g, ctl.signal).then(r => runs.push(Object.assign(r, { group: g.group })), e => errors.push(g.label + ': ' + (e.name === 'AbortError' ? 'took too long' : e.message)))));
  clearTimeout(timer);
  if (onRuns) onRuns(runs);
  const keep = new Map();
  let own = 0, other = 0;
  for (const r of runs) for (const f of r.found) {
    if (!WEB_KINDS.includes(f.kind)) { other++; continue; }
    if (isOwn(f.url)) { own++; continue; }
    if (webPlatformOf(f.url) === 'youtube' && f.kind !== 'impersonates') continue; // videos: Search YouTube covers them
    const k = normUrl(f.url);
    if (!keep.has(k)) keep.set(k, f);
  }
  const queries = groups.map(g => ({ group: g.group, label: g.label, queries: g.queries }));
  const now = new Date().toISOString();
  let added = 0, again = 0;
  if (keep.size) {
    const urls = [...keep.values()].map(f => f.url);
    const { data: old } = await supabase.from(WEB_TABLE).select('url, seen_count, status').in('url', urls);
    const prev = new Map((old || []).map(o => [o.url, o]));
    const rows = [...keep.values()].map(f => {
      const o = prev.get(f.url);
      if (o) again++; else added++;
      return Object.assign({ url: f.url, host: hostOf(f.url), platform: webPlatformOf(f.url), title: f.title, kind: f.kind, about: f.about, evidence: f.evidence, search_group: f.group, last_seen_at: now, seen_count: o ? (o.seen_count || 1) + 1 : 1 }, o ? {} : { status: 'new', first_seen_at: now });
    });
    const { error } = await supabase.from(WEB_TABLE).upsert(rows, { onConflict: 'url' });
    if (error) errors.push('saving: ' + error.message);
  }
  const searches = runs.reduce((a, r) => a + (r.searches || 0), 0);
  const results = runs.reduce((a, r) => a + (r.results || 0), 0);
  const tokens = runs.reduce((a, r) => a + (r.usage.input_tokens || 0) + (r.usage.output_tokens || 0), 0);
  const report = { at: started, done: new Date().toISOString(), ok: !errors.length || runs.length > 0, searches, results, kept: keep.size, added, again, own, other, errors: errors.slice(0, 5), tokens, queries };
  await saveHealth(supabase, 'web', report);
  await piracyAudit(supabase, actor, 'web_searched', searches + ' web searches, ' + keep.size + ' finds', { added, again, errors: errors.length });
  return report;
}
