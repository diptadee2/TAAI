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
