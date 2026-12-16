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
// The brand's names, people, course titles and LMS watermark in a post's text
// or file names: returns the matches (why).
export function brandMatcher(brand) {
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
  return { terms, hit };
}

// One public post (2026-12-16, automatic clean-up of old scanner guesses):
// t.me/<name>/<id>?embed=1. state: read (text and/or file names), media (a
// photo, video or file with nothing to read), gone (deleted, or the group
// doesn't show posts publicly), error.
export async function tgPost(link) {
  const u = usernameOf(link);
  if (!u || !u.post) return { link, state: 'error' };
  try {
    const r = await get('https://t.me/' + u.username + '/' + u.post + '?embed=1&mode=tme', 5000);
    const h = r.text || '';
    if (r.status !== 200) return { link, state: 'error' };
    if (/tgme_widget_message_error/.test(h) || !/tgme_widget_message[ "_]/.test(h)) return { link, state: 'gone' };
    const text = strip((h.match(/class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/) || [])[1] || '');
    const files = [...h.matchAll(/tgme_widget_message_document_title[^>]*>([^<]*)</g)].map(x => dec(x[1]).trim()).filter(Boolean);
    const video = /tgme_widget_message_(video|roundvideo)|message_media_not_supported|tgme_widget_message_document/.test(h);
    if (!text && !files.length) return { link, state: 'media', video };
    return { link, state: 'read', text: text.slice(0, 2000), files, video };
  } catch { return { link, state: 'error' }; }
}

// Same rules as the scanner's message_kind() (piracy-scanner/scanner.py; keep
// in step): supply (a course file, cloud or bot link, or an offer to sell),
// promo (only the brand's own links and prices), request (asking for it) or chat.
// Hindi / Hinglish (2026-12-16): same lists as scanner.py (OFFER_HI etc.).
const HI = {
  OFFER: [String.raw`bech(na|ne|ni|ta|te|ti|unga|enge|o|rahe|raha|rha|rhe|denge|dunga)|bik\s?(raha|rha|rahe|rhe|rahi|rhi)|sast[aei]\s?(me|mein|mai|price|daam|dam|rate)|kam\s?(price|daam|dam|rate|keemat|kimat)\s?(me|mein|mai|pe|par)|aadh[ae]\s?(price|daam|dam|keemat)|half\s?price|(jis(ko|e|ne)|jin(ko|he))\s?(bhi\s)?[^.\n?]{0,40}?\b(chahiye|chaiye|chahie|lena)|lena\s?(ho|hai|h|he)\s?(to|toh|tho)`, "बेच|बिक रह|सस्त|आधे दाम|(जिसको|जिसे|जिनको)[^.\n?]{0,40}चाहिए|लेना हो तो"],
  PAY: [String.raw`paise\s?(bhej|de|do|daal|dal)\w*|paisa\s?(bhej|de|do)\w*|payment\s?(kar|kr|bhej)\w*|pay\s?(kar|kr)\w*|qr\s?(code\s?)?(scan|bhej)\w*|(lene|kharidne|purchase)\s?(ke\s?liye|keliye|ko|ka)\s?(dm|msg|message|contact|inbox|whatsapp|call)|(dm|msg|message|contact|inbox|whatsapp)\s?(kar|kr)\w*\s?(lene|kharidne)`, "पैसे भेज|पेमेंट|भुगतान|यूपीआई|पेटीएम|फोनपे|गूगल पे|क्यूआर"],
  CONTACT: [String.raw`(dm|msg|message|inbox|contact|whatsapp|call|ping)\s?(kar|kr|kijiye|karein|karen)\w*|personal\s?(me|mein|mai|pe|par)|baat\s?(kar|kr)\w*|number\s?(do|de|par|pe|bhej)\w*|sampark`, "मैसेज|संपर्क|डीएम|इनबॉक्स|व्हाट्सएप|कॉल कर|बात कर"],
  MONEY: [String.raw`paise|paisa|rupaye|rupay|rupiye|rupees?|kharid\w*|bech\w*|payment\s?(kar|kr)\w*`, "पैसे|रुपये|रुपए|खरीद|बेच|पेमेंट|यूपीआई"],
  PRICE: [String.raw`rupaye|rupay|rupiye|rupees?|daam|keemat|kimat`, "रुपये|रुपए|कीमत|दाम|फीस"],
  TESTI: [String.raw`shukriya|dhanyavaa?d|dhanyawaa?d|(select|clear|qualify)\s?ho\s?(gaya|gayi|gya|gyi)|rank\s?(aayi|ayi|aai|aaya|aya)`, "धन्यवाद|शुक्रिया|सिलेक्ट हो|क्लियर हो|रैंक आ"],
};
const SELL_RE = new RegExp('\\b(?:' + HI.OFFER[0] + ')\\b|' + HI.OFFER[1], 'i'); // see SELL_RE in scanner.py
const withHi = (rx, [hi, deva]) => new RegExp(rx.source + '|\\b(?:' + hi + ')\\b|' + deva, rx.flags);
const PRICE_RE = withHi(/(₹|\brs\.?|\binr)\s?\d|\d\s?(₹|\/-|\brs\b|\binr\b)|\bfee\b|\bprice\b/i, HI.PRICE);
const PAY_RE = withHi(/\b(dm\s?(me\s)?(for|to\s(buy|get|purchase))|contact\s?(me|for|on|@)|upi|paytm|g\s?pay|phone\s?pe|whatsapp\s?(me|no|number|on)|payment|pay\s?(now|here|via|on))\b/i, HI.PAY);
const OFFER_RE = withHi(/\b(for\s?sale|selling|sell\s?(kr|kar|kro|karo|ho)|available\s?(here|now|at|in|with)|buy\s?(now|from|here|it)|lowest\s?price|cheapest|all\s?(courses|batches)\s?(available|at|for)|premium\s?(course|batch)es)\b/i, [HI.OFFER[0] + String.raw`|available\s?(hai|h|he)`, HI.OFFER[1] + '|उपलब्ध है']);
const REQUEST_RE = new RegExp('\\b(any\\s?one|anybody|someone|somebody|koi|kisi|kis\\s?ke)\\b[^.\\n]{0,60}\\b(have|has|got|share|send|paas|pass|hai|he|h|dedo|de\\s?do|bhej)\\b'
  + '|\\b(need|needed|i\\s?want|chahiye|chaiye|chahie|chaahiye|milega|milegi|mil\\s?jayega|mil\\s?sakta|bhej\\s?do|bhejo|bhej\\s?dena|send\\s?(me|pls|plz|please)'
  + '|share\\s?(pls|plz|please|kr|kar|karo|krdo|kardo|kro)|(pls|plz|please)\\s?(share|send|dm|provide|help)|dm\\s?(me\\s)?(pls|plz|please)|link\\s?(do|dedo|de\\s?do|pls|plz|chahiye|send)'
  + '|is\\s?there\\s?any|does\\s?any|do\\s?you\\s?have|kya\\s?(kisi|koi)|where\\s?(can|to)\\s?(i\\s)?(get|find|buy))\\b', 'i');
const AMOUNT_RE = new RegExp(/(₹|\brs\.?|\binr)\s?\d|\d\s?(₹|\/-|\brs\b|\binr\b)/i.source + '|\\d\\s?(rupaye|rupay|rupiye|rupees?|रुपये|रुपए|रु)|रु\\.?\\s?\\d', 'i');
const ASK_PRICE_RE = /\b(what'?s|what\s?is|how\s?much|kitne\s?(ka|ki|ke|me|mein)|kitna|price\s?(kya|kitna|\?)|fees?\s?(kya|kitni|\?))/i;
const CLOUD_RE = /https?:\/\/(?:www\.)?((?:drive|docs)\.google\.com|mega\.nz|mega\.co\.nz|(?:[\w-]+\.)?\w*terabox\w*\.com|terasharelink\.com|1024tera\.com|(?:[\w-]+\.)?mediafire\.com|(?:www\.)?dropbox\.com|onedrive\.live\.com|1drv\.ms|gofile\.io|pixeldrain\.com|(?:[\w-]+\.)?diskwala\.com|(?:[\w-]+\.)?streamtape\.com|(?:[\w-]+\.)?doodstream\.com)\//i;
// Official links (2026-12-16): same rule as official_promo() in scanner.py.
// brand.official = { domains, amounts } (officialOf). Pirates take payment in
// private chat, so a "message me" cue or a price that isn't the brand's next to
// the official link still counts as a sale.
const CONTACT_RE = withHi(/\b(dm|d\.m|pm|inbox|ib|msg|ping|text\s?me|message\s?me|contact|whatsapp|wa\.me|call\s?me|reach\s?me|interested)\b/i, HI.CONTACT);
const PHONE_RE = /(?<!\d)(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/;
const AT_RE = /(?<![\w@])@([A-Za-z0-9_]{5,32})/g;
const TME_NAME_RE = /(?:https?:\/\/)?(?:t\.me|telegram\.me)\/([A-Za-z0-9_]{5,32})/gi;
const AMOUNT_RES = [
  /(?:₹|\brs\.?|\binr)\s?(\d[\d,]*(?:\.\d+)?)\s?(k)?/gi,
  /(\d[\d,]*(?:\.\d+)?)\s?(k)\b/gi,
  /(\d[\d,]*(?:\.\d+)?)()\s?(?:₹|\/-|\brs\b|\binr\b|\bonly\b)/gi,
  /(?:\b(?:just|only|at|for|price|fees?)|@)\s?(\d[\d,]{2,}(?:\.\d+)?)\s?(k)?/gi,
  /(\d[\d,]*(?:\.\d+)?)()\s?(?:rupaye|rupay|rupiye|rupees?|रुपये|रुपए|रु)/gi,
  /(?:\b(?:sirf|bas|matra|keval|kewal)|सिर्फ|मात्र|केवल)\s?(\d[\d,]{2,}(?:\.\d+)?)\s?(k)?/gi,
  /(\d[\d,]{2,}(?:\.\d+)?)()\s?(?:(?:me|mein|mai|m)\b|में)/gi,
];
export function amountsIn(text) {
  const out = new Map();
  for (const rx of AMOUNT_RES) {
    for (const m of String(text || '').matchAll(rx)) {
      const v = parseFloat(m[1].replace(/,/g, ''));
      if (!isFinite(v)) continue;
      const k = !!m[2];
      if (!k && v >= 2020 && v <= 2035 && !/₹|rs|inr/i.test(m[0])) continue;
      out.set(m.index + m[0].indexOf(m[1]), k ? v * 1000 : v);
    }
  }
  return [...out.values()];
}
export function officialOf(brand, pricingRows = []) {
  const host = v => String(v || '').replace(/^https?:\/\//, '').split('/')[0].replace(/^www\./, '').toLowerCase();
  const domains = [...new Set([host(brand.website), host(brand.platform_url)].filter(Boolean))];
  const amounts = new Set();
  pricingRows.forEach(r => ['price', 'price_old'].forEach(k => { if (typeof r[k] === 'number' && r[k] > 0) amounts.add(r[k]); }));
  (brand.price_hints || []).forEach(h => amountsIn(String(h)).forEach(v => amounts.add(v)));
  return { domains, amounts: [...amounts], own: (brand.own_channels || []).map(x => String(x).toLowerCase().replace(/^@/, '')) };
}
function officialPromo(text, brand) {
  const o = brand.official;
  if (!o) return null;
  const low = text.toLowerCase();
  const names = [...text.matchAll(TME_NAME_RE)].map(m => m[1].toLowerCase());
  const ats = [...text.matchAll(AT_RE)].map(m => m[1].toLowerCase());
  if (!o.domains.some(d => low.includes(d)) && ![...names, ...ats].some(n => o.own.includes(n))) return null;
  if (CONTACT_RE.test(text) || PHONE_RE.test(text)) return 'sale'; // outside the own channels a "message me" cue is a reseller
  if (ats.some(n => !o.own.includes(n) && !n.endsWith('bot'))) return 'sale';
  const ok = v => o.amounts.some(a => Math.abs(v - a) <= Math.max(50, a * 0.03));
  return amountsIn(text).every(ok) ? 'promo' : 'sale';
}
// Students (2026-12-16): same as TESTI_RE in scanner.py. Outside the brand's own
// channels the official link is mostly students sharing results or testimonials.
const MONEY_RE = withHi(/\b(upi|paytm|g\s?pay|phone\s?pe|payment|pay\s?(now|here|via|on)|buy|purchase)\b/i, HI.MONEY);
const TESTI_RE = withHi(/\b(air\s?\d|all\s?india\s?rank|rank(ed)?\s?\d|\d+\s?marks|scored|cleared|qualified|selected|got\s+(into|admission|a\s?call)|thank(s|\s?you|ful)|grateful|testimonial|my\s+(result|journey|experience)|mentors?|helped\s+me)\b/i, HI.TESTI);
const officialAmountsOnly = (text, brand) => { const o = brand.official; if (!o) return !amountsIn(text).length; return amountsIn(text).every(v => o.amounts.some(a => Math.abs(v - a) <= Math.max(50, a * 0.03))); };
const COURSE_EXT = /\.(mp4|mkv|mov|avi|webm|pdf|zip|rar|7z|pptx?)\b/i;
export function postKind(post, brand) {
  const text = post.text || '';
  const file = (post.files || []).some(f => COURSE_EXT.test(f)) || post.video;
  if (file || CLOUD_RE.test(text)) return 'supply';
  if (TESTI_RE.test(text) && !OFFER_RE.test(text) && !MONEY_RE.test(text) && officialAmountsOnly(text, brand)) return 'student'; // "dm me for strategy" from a student isn't a sale
  if (PAY_RE.test(text)) return 'supply';
  const official = officialPromo(text, brand);
  if (official) return official === 'promo' ? 'promo' : 'supply';
  const words = text.replace(/https?:\/\/\S+/g, ' ');
  if (!AMOUNT_RE.test(text) && !SELL_RE.test(words) && (REQUEST_RE.test(words) || ASK_PRICE_RE.test(words) || words.includes('?'))) return 'request';
  const hints = (brand.price_hints || []).filter(Boolean);
  if (OFFER_RE.test(text) || PRICE_RE.test(text) || hints.some(h => text.toLowerCase().includes(String(h).toLowerCase())) || (MONEY_RE.test(text) && /\b[1-9]\d{2,5}\b|\d\s?k\b/i.test(text))) return 'supply';
  if (/(?:t\.me\/|@)[A-Za-z0-9_]{2,}bot\b/i.test(text)) return 'supply';
  return 'chat';
}

// Verdict on an old scanner guess from its post: remove (a request, chat, or
// nothing of the brand's in a post we can read), keep (the brand's material
// offered or shared), or unknown (deleted, a photo or file with nothing to
// read, or a file / cloud link with no brand name visible).
export function guessVerdict(post, brand, matcher = brandMatcher(brand)) {
  if (!post || post.state !== 'read') return { verdict: 'unknown', why: post && post.state === 'gone' ? 'post deleted or not public' : post && post.state === 'media' ? 'only a photo or file, nothing to read' : 'could not open the post' };
  const kind = postKind(post, brand);
  const hits = matcher.hit(post);
  if (kind === 'supply' && hits.length) return { verdict: 'keep', kind, why: 'shares ' + hits.slice(0, 2).join(', ') };
  if (kind === 'supply' && ((post.files || []).length || post.video || CLOUD_RE.test(post.text || ''))) return { verdict: 'unknown', kind, why: 'a file or link with no brand name visible' };
  return { verdict: 'remove', kind, why: kind === 'promo' ? 'only shares the official link' : kind === 'student' ? 'a student sharing a result or thanks' : kind === 'request' ? 'someone asking' : kind === 'chat' ? 'chat, nothing shared' : 'nothing of ' + (brand.name || 'the brand') + ' in it' };
}

export async function tgGather(link, brand, budgetMs = 8000) {
  const deadline = Date.now() + budgetMs;
  const base = await tgPreview(link);
  if (!base.previewOn || !base.username) return { ...base, matched: [], searched: [] };
  const { terms, hit } = brandMatcher(brand);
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
