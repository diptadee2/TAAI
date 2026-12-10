// The 2 AM Club archive (2026-12-03, "we want to use the LinkedIn posts as
// marketing later on, store the profile picture, bio, content and pictures
// safely"). Everything lives in the PRIVATE storage bucket "club-archive",
// never in a table row (big images in rows cost us the Supabase egress
// overrun of 2026-11-27):
//
//   index/<time>.json                           list of everyone (newest wins)
//   <month>-<year>/<name>/info.json             that person's details
//   <month>-<year>/<name>/post.txt              their LinkedIn post text
//   <month>-<year>/<name>/profile-<hash>.jpg    pictures from the winner card
//   <month>-<year>/<name>/photo-<hash>.jpg      (shrunk, as saved in /team)
//   <month>-<year>/<name>/originals/<time>-<file>  full-size uploads
//
// Nothing is ever overwritten or deleted by this code: a replaced picture
// gets a new file (its name carries the content hash) and the old one stays,
// listed under "earlier versions". Winners and runners-up are copied here
// every time they're saved in /team > Marketing > 2 AM winner; other entries
// are added by hand in the archive panel below it.
import crypto from 'node:crypto';
import { todayIST } from './supabase.js';

export const ARCHIVE_BUCKET = 'club-archive';
const INDEX = 'index.json';

export function slug(s) {
  return String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'unnamed';
}
export function personKey(month, year, name) {
  return slug(month) + '-' + (Number(year) || Number(todayIST().slice(0, 4))) + '/' + slug(name);
}
function sha(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }

export async function ensureBucket(s) {
  await s.storage.createBucket(ARCHIVE_BUCKET, { public: false }).catch(() => {});
}

// The list of everyone is saved as a NEW file on every change
// (index/<time>.json) and read back from the newest one. Storage can serve
// a just-overwritten file stale for a moment, but a new path can't be stale.
// The last 30 versions are kept, so a bad save can be rolled back.
const INDEX_DIR = 'index';
export async function readIndex(s) {
  const b = s.storage.from(ARCHIVE_BUCKET);
  const { data: list } = await b.list(INDEX_DIR, { limit: 1, sortBy: { column: 'name', order: 'desc' } });
  const path = list && list[0] && list[0].name ? INDEX_DIR + '/' + list[0].name : INDEX; // INDEX: first version (2026-12-03)
  const { data, error } = await b.download(path);
  if (error || !data) return { people: [] };
  try { const j = JSON.parse(await data.text()); return j && Array.isArray(j.people) ? j : { people: [] }; }
  catch { return { people: [] }; }
}
export async function writeIndex(s, idx) {
  const b = s.storage.from(ARCHIVE_BUCKET);
  idx.updated_at = new Date().toISOString();
  const name = idx.updated_at.replace(/[-:.]/g, '') + '-' + crypto.randomBytes(3).toString('hex') + '.json';
  const { error } = await b.upload(INDEX_DIR + '/' + name, JSON.stringify(idx, null, 1), { contentType: 'application/json', upsert: false });
  if (error) throw new Error('could not save the archive list: ' + error.message);
  const { data: all } = await b.list(INDEX_DIR, { limit: 1000, sortBy: { column: 'name', order: 'desc' } });
  const old = (all || []).slice(30).map(o => INDEX_DIR + '/' + o.name);
  if (old.length) await b.remove(old);
}

const TEXT_FIELDS = { name: 80, month: 30, headline: 200, linkedin_url: 500, linkedin_text: 6000, notes: 1000 };

// Merges new details into a person's index entry (creating it if needed)
// and rewrites their info.json + post.txt. Empty incoming text never wipes
// a value that's already there.
export async function savePerson(s, idx, input, source) {
  const name = String(input.name || '').trim().slice(0, 80);
  if (!name) throw new Error('a name is needed');
  const month = String(input.month || '').trim().slice(0, 30) || 'November';
  const year = Number(input.year) || Number(todayIST().slice(0, 4));
  const key = input.key && typeof input.key === 'string' && /^[a-z]+-\d{4}\/[a-z0-9-]+$/.test(input.key)
    ? input.key : personKey(month, year, name);
  let p = idx.people.find(x => x.key === key);
  if (!p) { p = { key, files: [], created_at: new Date().toISOString() }; idx.people.push(p); }
  p.name = name; p.month = month; p.year = year;
  for (const [f, max] of Object.entries(TEXT_FIELDS)) {
    if (f === 'name' || f === 'month') continue;
    const v = typeof input[f] === 'string' ? input[f].trim().slice(0, max) : '';
    // Earlier post text is never lost: a changed or cleared text is kept in
    // text_history (so the copy survives even if the post is deleted or
    // edited on LinkedIn and someone then edits it here).
    if (f === 'linkedin_text' && p[f] && v !== p[f] && (v || input.clear === true)) {
      p.text_history = (p.text_history || []).concat([{ text: p[f], until: new Date().toISOString() }]).slice(-20);
    }
    if (v || input.clear === true) p[f] = v;
    else if (p[f] === undefined) p[f] = '';
  }
  if (p.linkedin_url && !/^https:\/\/([a-z0-9-]+\.)*linkedin\.com\//i.test(p.linkedin_url)) {
    throw new Error('the LinkedIn link must start with https:// and be on linkedin.com');
  }
  if (input.place !== undefined) p.place = [1, 2, 3].includes(Number(input.place)) ? Number(input.place) : null;
  if (input.prize !== undefined) p.prize = Math.max(0, Math.round(Number(input.prize) || 0));
  if (typeof input.consent === 'boolean') { p.consent = input.consent; p.consent_at = input.consent ? new Date().toISOString() : null; }
  p.source = p.source === 'winner' || source === 'winner' ? 'winner' : 'entry';
  p.updated_at = new Date().toISOString();
  await writePersonFiles(s, p);
  return p;
}

export async function writePersonFiles(s, p) {
  const b = s.storage.from(ARCHIVE_BUCKET);
  const info = { ...p, files: p.files.map(f => ({ path: f.path, kind: f.kind, bytes: f.bytes, sha256: f.sha256 || null, from: f.from, current: f.current !== false, added_at: f.added_at })) };
  await b.upload(p.key + '/info.json', JSON.stringify(info, null, 1), { contentType: 'application/json', upsert: true, cacheControl: '0' });
  if (p.linkedin_text) {
    const txt = p.linkedin_text + (p.linkedin_url ? '\n\n' + p.linkedin_url : '') + '\n';
    await b.upload(p.key + '/post.txt', txt, { contentType: 'text/plain; charset=utf-8', upsert: true, cacheControl: '0' });
  }
}

const DATA_URL_RE = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/;

// Stores one data-URL image (from the winner card) under the person, named
// by its content hash so the same picture is stored once and a replaced one
// never overwrites the old. kind: 'profile' | 'photo'.
async function addDataUrlImage(s, p, kind, src) {
  const m = DATA_URL_RE.exec(src || '');
  if (!m) return false;
  const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
  const buf = Buffer.from(m[2], 'base64');
  const hash = sha(buf);
  const path = p.key + '/' + kind + '-' + hash.slice(0, 12) + '.' + ext;
  const known = p.files.find(f => f.path === path);
  if (!known) {
    const { error } = await s.storage.from(ARCHIVE_BUCKET).upload(path, buf, { contentType: 'image/' + m[1], upsert: false });
    if (error && !/exists|duplicate/i.test(error.message)) throw new Error(error.message);
    p.files.push({ path, kind, bytes: buf.length, sha256: hash, from: 'winner card (shrunk)', added_at: new Date().toISOString() });
  }
  return path;
}

// Copies everyone in a saved winner / runners-up row into the archive.
// Returns { archived: [names] }. Called after a successful save in
// team-club-winner.js; never throws (the save itself already succeeded).
export async function archiveClubRow(s, id, data) {
  try {
    if (!data) return { archived: [] };
    const year = Number(todayIST().slice(0, 4));
    const people = id === 'runners'
      ? (data.people || []).map(p => ({ ...p, month: data.month }))
      : [{ ...data, place: 1 }];
    const real = people.filter(p => p && p.name);
    if (!real.length) return { archived: [] };
    await ensureBucket(s);
    const idx = await readIndex(s);
    const done = [];
    for (const w of real) {
      const p = await savePerson(s, idx, {
        name: w.name, month: w.month, year, place: w.place, prize: w.prize,
        headline: w.headline, linkedin_url: w.linkedin_url, linkedin_text: w.linkedin_text,
      }, 'winner');
      const current = new Set();
      if (w.avatar && w.avatar.src) { const path = await addDataUrlImage(s, p, 'profile', w.avatar.src); if (path) current.add(path); }
      for (const ph of (w.photos || [])) { const path = await addDataUrlImage(s, p, 'photo', ph && ph.src); if (path) current.add(path); }
      // Pictures from the card that were since replaced stay, as earlier versions.
      p.files.forEach(f => { if (f.from === 'winner card (shrunk)') f.current = current.has(f.path); });
      await writePersonFiles(s, p);
      done.push(w.name);
    }
    await writeIndex(s, idx);
    return { archived: done };
  } catch (e) {
    return { archived: [], error: e.message };
  }
}

// ── Saving a LinkedIn post from its link (2026-12-03, "i want all the
// entries to be saved") ──────────────────────────────────────────────
// A public LinkedIn post page carries a schema.org SocialMediaPosting block
// with the full text, author name + picture, every image, the date and the
// like/comment counts. We keep that page as it was (post-<id>.html), the
// parsed details (post-<id>.json) and our own copies of every picture, so
// the entry survives even if the post is later edited or deleted. Their
// headline (bio) isn't on the post page and LinkedIn blocks profile pages,
// so that field stays manual.
const LI_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
export function isLinkedInPostUrl(u) {
  return /^https:\/\/([a-z]{2,3}\.|www\.)?linkedin\.com\/(posts|feed\/update|pulse)\//i.test(String(u || '').trim());
}
function unesc(s) {
  return String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}
function assetId(u) { const m = /\/dms\/image\/v2\/([^/]+)\//.exec(u || ''); return m ? m[1] : null; }

export async function fetchLinkedInPost(url) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 8000);
  let res, html;
  try {
    res = await fetch(url.trim(), { headers: { 'User-Agent': LI_UA, 'Accept-Language': 'en-US,en;q=0.9', Accept: 'text/html' }, redirect: 'follow', signal: ctl.signal });
    html = await res.text();
  } catch (e) { throw new Error('LinkedIn did not answer (' + (e.name === 'AbortError' ? 'timed out' : e.message) + ')'); }
  finally { clearTimeout(t); }
  if (res.status !== 200) throw new Error('LinkedIn refused the page (status ' + res.status + '). The post may be deleted or private, or LinkedIn blocked the request.');
  let post = null;
  for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    try { const j = JSON.parse(m[1]); if (j && /SocialMediaPosting|Article/.test(j['@type'])) { post = j; break; } } catch { /* skip */ }
  }
  if (!post || !post.author) throw new Error('could not read the post on that page (it may need a login, or not be a post link)');
  const all = [...html.matchAll(/https:\/\/media\.licdn\.com\/dms\/image\/v2\/[^"'\s)]+/g)].map(m => unesc(m[0]));
  const best = (u, prefer) => { // same picture, biggest version on the page
    const id = assetId(u); if (!id) return u;
    for (const p of prefer) { const hit = all.find(x => assetId(x) === id && x.includes(p)); if (hit) return hit; }
    return u;
  };
  const imgs = [].concat(post.image || [], (post.video && post.video.thumbnailUrl) ? [{ url: post.video.thumbnailUrl }] : [])
    .map(i => (typeof i === 'string' ? i : i && i.url)).filter(Boolean)
    .map(u => best(unesc(u), ['feedshare-image-high-res', 'feedshare-shrink_2048', 'feedshare-shrink_1280', 'feedshare-shrink_800']));
  const seen = new Set();
  // Only real uploads (media.licdn.com/dms/image/v2/<id>/...). When LinkedIn
  // hasn't got the post's pictures ready it lists its own "Posted on
  // LinkedIn" placeholder instead, which has no image ID: skip it, so a
  // later "Save again" brings in the real photo (2026-12-10).
  const images = imgs.filter(u => { const id = assetId(u); if (!id || seen.has(id)) return false; seen.add(id); return true; });
  let av = post.author.image && (post.author.image.url || post.author.image);
  if (av && !assetId(unesc(av))) av = null;
  const stat = (arr, re) => { const x = [].concat(arr || []).find(i => re.test(String(i.interactionType))); return x ? Number(x.userInteractionCount) || 0 : null; };
  const activity = (/activity[-:](\d{10,})/.exec(url) || /(\d{15,})/.exec(post['@id'] || '') || [])[1] || crypto.createHash('sha1').update(url).digest('hex').slice(0, 12);
  return {
    url: (post['@id'] && isLinkedInPostUrl(post['@id'])) ? post['@id'] : url.trim(),
    activity,
    name: String(post.author.name || '').trim(),
    profile_url: post.author.url || '',
    text: String(post.articleBody || post.headline || '').trim(),
    published: post.datePublished || null,
    likes: stat(post.interactionStatistic, /Like/), comments: stat(post.interactionStatistic, /Comment/) ?? (Number(post.commentCount) || null),
    avatar: av ? best(unesc(av), ['profile-displayphoto-scale_400_400', 'profile-displayphoto-shrink_400_400']) : null,
    images,
    html, ld: post,
  };
}

async function addRemoteImage(s, p, kind, url, from) {
  // LinkedIn serves the same picture in several sizes; keep one per image ID.
  const asset = assetId(url);
  const have = asset && p.files.find(f => f.asset === asset);
  if (have) return have.path;
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': LI_UA }, signal: ctl.signal });
    if (!r.ok) return null;
    const type = (r.headers.get('content-type') || 'image/jpeg').split(';')[0];
    const ext = /png/.test(type) ? 'png' : /webp/.test(type) ? 'webp' : /gif/.test(type) ? 'gif' : 'jpg';
    const buf = Buffer.from(await r.arrayBuffer());
    const hash = sha(buf);
    const path = p.key + '/' + kind + '-' + hash.slice(0, 12) + '.' + ext;
    if (!p.files.some(f => f.path === path)) {
      const { error } = await s.storage.from(ARCHIVE_BUCKET).upload(path, buf, { contentType: type, upsert: false });
      if (error && !/exists|duplicate/i.test(error.message)) return null;
      p.files.push({ path, kind, bytes: buf.length, sha256: hash, asset, from, added_at: new Date().toISOString() });
    } else { const f = p.files.find(x => x.path === path); if (f && !f.asset) f.asset = asset; }
    return path;
  } catch { return null; } finally { clearTimeout(t); }
}

// Saves one LinkedIn post into the archive (merging with an entry that
// already has this link, else by author name + the post's month).
// opts: { month, year } to file it under a campaign month instead.
export async function importLinkedInPost(s, idx, url, opts = {}) {
  if (!isLinkedInPostUrl(url)) throw new Error('not a LinkedIn post link');
  const post = await fetchLinkedInPost(url);
  if (!post.name) throw new Error('the post has no author name');
  const d = post.published ? new Date(new Date(post.published).getTime() + 5.5 * 3600e3) : new Date(Date.now() + 5.5 * 3600e3);
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const norm = u => String(u || '').split('?')[0].replace(/\/$/, '').toLowerCase();
  const existing = idx.people.find(p => (p.posts || []).some(x => norm(x.url) === norm(post.url) || norm(x.url) === norm(url))
    || norm(p.linkedin_url) === norm(post.url) || norm(p.linkedin_url) === norm(url));
  const p = await savePerson(s, idx, {
    key: existing ? existing.key : undefined,
    name: existing ? existing.name : post.name,
    month: existing ? existing.month : (opts.month || MONTHS[d.getUTCMonth()]),
    year: existing ? existing.year : (opts.year || d.getUTCFullYear()),
    linkedin_url: post.url, linkedin_text: post.text,
  }, 'entry');
  p.profile_url = post.profile_url || p.profile_url || '';
  const b = s.storage.from(ARCHIVE_BUCKET);
  const stamp = new Date().toISOString();
  // The page as it was, kept for proof (never overwritten: one file per save).
  await b.upload(p.key + '/linkedin/post-' + post.activity + '-' + stamp.replace(/[-:.]/g, '') + '.html', post.html, { contentType: 'text/html; charset=utf-8', upsert: false }).catch(() => {});
  await b.upload(p.key + '/linkedin/post-' + post.activity + '-' + stamp.replace(/[-:.]/g, '') + '.json', JSON.stringify(post.ld, null, 1), { contentType: 'application/json', upsert: false }).catch(() => {});
  let pics = 0;
  if (post.avatar && await addRemoteImage(s, p, 'profile', post.avatar, 'from LinkedIn')) pics++;
  for (const u of post.images) if (await addRemoteImage(s, p, 'photo', u, 'from LinkedIn')) pics++;
  // Placeholders saved before that check (no image ID) step aside once a
  // real picture from LinkedIn is in.
  if (p.files.some(f => f.from === 'from LinkedIn' && f.kind === 'photo' && f.asset)) {
    p.files.forEach(f => { if (f.from === 'from LinkedIn' && f.kind === 'photo' && !f.asset) f.current = false; });
  }
  const prev = (p.posts || []).find(x => norm(x.url) === norm(post.url));
  p.posts = (p.posts || []).filter(x => norm(x.url) !== norm(post.url));
  p.posts.push({ url: post.url, published: post.published, likes: post.likes, comments: post.comments, images: Math.max(post.images.length, prev ? prev.images || 0 : 0), first_saved_at: prev ? (prev.first_saved_at || prev.saved_at) : stamp, saved_at: stamp });
  p.updated_at = stamp;
  await writePersonFiles(s, p);
  return { key: p.key, name: p.name, pictures: pics, images_on_post: post.images.length, text_chars: post.text.length, merged: !!existing };
}
