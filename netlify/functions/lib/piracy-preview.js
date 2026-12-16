// Telegram's public pages for /team > Piracy (2026-12-15), no account needed:
//  - tgPreview(link): a channel's recent posts and files (t.me/s/<name>), so a
//    find can be judged without leaving /team. Most pirate channels switch the
//    preview off; then only the channel page (title, description, members) is shown.
//  - tgChannelId(username, posts): the channel's permanent Telegram id. Post pages
//    (and the preview) carry it in data-view (base64 JSON, "c" = -id), so a
//    username that was handed over to a different channel can be told apart from
//    the same channel renamed.

const UA = 'Mozilla/5.0 (compatible; takedown-check/1.0)';

async function get(url, ms = 6000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { headers: { 'user-agent': UA, 'accept-language': 'en' }, redirect: 'follow', signal: ctrl.signal });
    return { status: res.status, url: res.url, text: await res.text() };
  } finally { clearTimeout(t); }
}

function dec(s) {
  return String(s || '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}
function strip(html) {
  return dec(String(html || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')).replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}
const meta = (html, prop) => dec((html.match(new RegExp('property="' + prop + '" content="([^"]*)"')) || [])[1] || '').trim();

// Telegram ids as the scanner stores them (Telethon's positive channel id).
export function normId(c) {
  const s = String(Math.abs(Number(c)) || '');
  return s.length >= 13 && s.startsWith('100') ? s.slice(3) : s;
}
export function sameId(a, b) {
  if (!a || !b) return false;
  return normId(a) === normId(b);
}
function viewOf(html) {
  const m = String(html).match(/data-view="([^"]+)"/);
  if (!m) return null;
  try {
    const j = JSON.parse(Buffer.from(m[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    return j && j.c ? { id: normId(j.c), post: j.p || null } : null;
  } catch { return null; }
}

export function usernameOf(link) {
  const m = String(link || '').match(/t\.me\/(?:s\/)?([A-Za-z][A-Za-z0-9_]{3,})(?:\/(\d+))?/i);
  if (!m || /^(joinchat|c|addstickers|share|proxy|iv)$/i.test(m[1])) return null;
  return { username: m[1], post: m[2] ? +m[2] : null };
}

function parsePosts(html) {
  const out = [];
  const parts = String(html).split('tgme_widget_message_wrap').slice(1);
  for (const p of parts) {
    const post = (p.match(/data-post="([^"]+)"/) || [])[1];
    if (!post) continue;
    const text = strip((p.match(/tgme_widget_message_text[^>]*>([\s\S]*?)<\/div>/) || [])[1] || '');
    const files = [...p.matchAll(/tgme_widget_message_document_title[^>]*>([^<]*)</g)].map(x => dec(x[1]).trim()).filter(Boolean);
    const sizes = [...p.matchAll(/tgme_widget_message_document_extra[^>]*>([^<]*)</g)].map(x => dec(x[1]).trim());
    const date = (p.match(/datetime="([^"]+)"/) || [])[1] || null;
    const views = dec((p.match(/tgme_widget_message_views">([^<]*)</) || [])[1] || '').trim() || null;
    const media = /tgme_widget_message_(photo|video)/.test(p) ? (/message_video/.test(p) ? 'video' : 'photo') : null;
    out.push({ link: 'https://t.me/' + post, text: text.slice(0, 600), files: files.map((f, i) => sizes[i] ? f + ' (' + sizes[i] + ')' : f), date, views, media });
  }
  return out;
}

export async function tgPreview(link) {
  const u = usernameOf(link);
  if (!u) {
    // Invite links: only the join page (title, members, description).
    const r = await get(link);
    return { kind: 'invite', previewOn: false, title: meta(r.text, 'og:title'), description: meta(r.text, 'og:description'), extra: strip((r.text.match(/tgme_page_extra">([^<]*)</) || [])[1] || ''), posts: [] };
  }
  const r = await get('https://t.me/s/' + u.username);
  const previewOn = /\/s\//.test(r.url) && /tgme_widget_message_wrap/.test(r.text);
  if (previewOn) {
    const counters = [...r.text.matchAll(/counter_value">([^<]*)<\/span> <span class="counter_type">([^<]*)</g)].map(x => dec(x[1]) + ' ' + dec(x[2]));
    const posts = parsePosts(r.text).reverse().slice(0, 12);
    return {
      kind: 'channel', username: u.username, previewOn: true,
      title: meta(r.text, 'og:title'), description: meta(r.text, 'og:description'), extra: counters.join(' · '),
      channelId: (viewOf(r.text) || {}).id || null, posts,
    };
  }
  const page = /tgme_page_extra/.test(r.text) ? r : await get('https://t.me/' + u.username);
  const title = meta(page.text, 'og:title');
  const extra = strip((page.text.match(/tgme_page_extra">([^<]*)</) || [])[1] || '');
  if (/^Telegram: Contact @/i.test(title) && !extra) return { kind: 'channel', username: u.username, previewOn: false, gone: true, posts: [] };
  return {
    kind: 'channel', username: u.username, previewOn: false,
    title, description: meta(page.text, 'og:description'),
    extra: strip((page.text.match(/tgme_page_extra">([^<]*)</) || [])[1] || ''), posts: [],
  };
}

// The permanent id of the channel a username points at now. Tries the preview,
// then known post numbers, then the first few posts. null when nothing answers.
export async function tgChannelId(username, knownPosts = [], deadline = Date.now() + 7000) {
  const tries = [];
  try {
    const r = await get('https://t.me/s/' + username, 5000);
    const v = /\/s\//.test(r.url) ? viewOf(r.text) : null;
    if (v) return { id: v.id, via: 'channel preview' };
  } catch { /* fall through to posts */ }
  const posts = [...new Set(knownPosts.filter(n => Number.isInteger(n) && n > 0))].slice(0, 3).concat([1, 2, 3]);
  for (const n of [...new Set(posts)]) {
    if (Date.now() > deadline) break;
    tries.push(n);
    try {
      const r = await get('https://t.me/' + username + '/' + n + '?embed=1', 4000);
      const v = viewOf(r.text);
      if (v) return { id: v.id, via: 'post ' + n };
    } catch { /* next */ }
  }
  return { id: null, via: null, tried: tries };
}

// Evidence for a notice from one link (2026-12-16, "can't we just give a link
// and it scrapes the channel"): the channel page, then Telegram's public search
// (t.me/s/<name>?q=) for the brand's names, course titles and LMS watermark,
// keeping only posts that actually carry them. Public channels with the
// preview on only; private channels and invites return the join page.
export async function tgGather(link, brand, budgetMs = 8000) {
  const deadline = Date.now() + budgetMs;
  const base = await tgPreview(link);
  if (!base.previewOn || !base.username) return { ...base, matched: [], searched: [] };
  const lc = s => String(s || '').toLowerCase();
  const aliases = (brand.aliases || [brand.name]).filter(Boolean);
  const marks = (brand.lms_marks || []).filter(Boolean);
  const titles = (brand.course_titles || []).filter(t => t && t.length >= 8);
  const people = (brand.people || []).filter(Boolean);
  const terms = [...new Set([...aliases, ...marks, ...people, ...titles.slice(0, 3)])].slice(0, 6);
  const hit = p => {
    const t = lc(p.text + ' ' + (p.files || []).join(' '));
    const why = [];
    aliases.forEach(a => { if (new RegExp('(^|[^a-z0-9])' + lc(a).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^a-z0-9]|$)').test(t)) why.push(a); });
    marks.forEach(m => { if (t.includes(lc(m))) why.push(m + ' watermark'); });
    people.forEach(m => { if (t.includes(lc(m))) why.push(m); });
    titles.forEach(m => { if (t.includes(lc(m))) why.push('"' + m + '"'); });
    return [...new Set(why)];
  };
  const seen = new Map();
  const add = posts => posts.forEach(p => { if (seen.has(p.link)) return; const why = hit(p); if (why.length) seen.set(p.link, { ...p, why }); });
  add(base.posts || []);
  const ms = Math.max(1500, Math.min(5000, deadline - Date.now() - 500));
  const found = await Promise.all(terms.map(q => get('https://t.me/s/' + base.username + '?q=' + encodeURIComponent(q), ms)
    .then(r => parsePosts(r.text)).catch(() => [])));
  found.forEach(add);
  const matched = [...seen.values()].sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))).slice(0, 15);
  return { ...base, posts: undefined, matched, searched: terms };
}
