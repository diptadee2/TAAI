// /team > Marketing > 2 AM winner > "Entries archive" (2026-12-03). Admin only.
// Storage layout and rules: lib/club-archive.js (private bucket, nothing is
// ever overwritten or deleted from here).
//
// GET                                   -> { people: [...with signed file links (1 hour)] }
// GET ?sync=1                           -> copies the saved winner + runners-up rows in first
// POST { action:'save', person }        -> add or update one entry's details
// POST { action:'upload-urls', key, files:[{name,type,kind}] }
//                                       -> signed upload links for full-size files
//                                          (the browser uploads straight to storage,
//                                          so Netlify's 6 MB request limit doesn't apply)
// POST { action:'import', url, month?, year? }
//                                       -> saves a LinkedIn post from its link: full text,
//                                          author picture, every image, and the page itself
// POST { action:'attach', key, files:[{path,kind,name}] }
//                                       -> records uploaded files on the entry
import { getSupabase, json, requireAdmin } from './lib/supabase.js';
import { requireSection } from './lib/team-access.js';
import { ARCHIVE_BUCKET, ensureBucket, readIndex, writeIndex, savePerson, writePersonFiles, archiveClubRow, slug, importLinkedInPost } from './lib/club-archive.js';

const KINDS = ['profile', 'photo', 'screenshot', 'safe', 'other']; // safe: a blurred copy made in /team
const MAX_FILE_BYTES = 50 * 1024 * 1024;

export async function handler(event, context) {
  const auth = await requireSection(context, 'club-winner');
  if (!auth.authorized) return auth.response;
  const s = getSupabase();
  await ensureBucket(s);
  const b = s.storage.from(ARCHIVE_BUCKET);

  if (event.httpMethod === 'GET') {
    if ((event.queryStringParameters || {}).sync) {
      const { data } = await s.from('club_winner').select('id, data');
      for (const r of data || []) await archiveClubRow(s, r.id, r.data);
    }
    const idx = await readIndex(s);
    const paths = idx.people.flatMap(p => (p.files || []).map(f => f.path));
    const urls = {};
    if (paths.length) {
      const { data } = await b.createSignedUrls(paths, 3600);
      (data || []).forEach(u => { if (u.signedUrl) urls[u.path] = u.signedUrl; });
      const { data: dl } = await b.createSignedUrls(paths, 3600, { download: true });
      (dl || []).forEach(u => { if (u.signedUrl) urls[u.path + '#dl'] = u.signedUrl; });
    }
    const people = idx.people
      .map(p => ({ ...p, files: (p.files || []).map(f => ({ ...f, url: urls[f.path] || null, download: urls[f.path + '#dl'] || null })) }))
      .sort((x, y) => (y.year - x.year) || String(y.created_at).localeCompare(String(x.created_at)));
    return json(200, { people, bucket: ARCHIVE_BUCKET });
  }

  if (event.httpMethod !== 'POST') return json(405, { error: 'method not allowed' });
  let body;
  try { body = JSON.parse(event.body || '{}'); } catch { return json(400, { error: 'invalid JSON' }); }

  if (body.action === 'save') {
    try {
      const idx = await readIndex(s);
      const p = await savePerson(s, idx, body.person || {}, 'entry');
      await writeIndex(s, idx);
      return json(200, { key: p.key });
    } catch (e) { return json(400, { error: e.message }); }
  }

  if (body.action === 'import') {
    try {
      const idx = await readIndex(s);
      const r = await importLinkedInPost(s, idx, String(body.url || ''), { month: body.month || undefined, year: Number(body.year) || undefined });
      await writeIndex(s, idx);
      return json(200, r);
    } catch (e) { return json(400, { error: e.message }); }
  }

  const idx = await readIndex(s);
  const p = idx.people.find(x => x.key === body.key);
  if (!p) return json(404, { error: 'that entry is not in the archive' });

  if (body.action === 'upload-urls') {
    const files = Array.isArray(body.files) ? body.files.slice(0, 10) : [];
    const out = [];
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '');
    for (let i = 0; i < files.length; i++) {
      const f = files[i] || {};
      if (!/^(image\/(jpeg|png|webp|heic|heif|gif)|video\/(mp4|quicktime)|application\/pdf)$/.test(String(f.type))) {
        return json(400, { error: (f.name || 'a file') + ': only images, PDFs and MP4/MOV videos can be archived' });
      }
      if (Number(f.size) > MAX_FILE_BYTES) return json(400, { error: (f.name || 'a file') + ' is over 50 MB' });
      const base = String(f.name || 'file').replace(/\.[^.]*$/, '');
      const ext = (String(f.name || '').match(/\.([a-z0-9]{2,5})$/i) || [, 'bin'])[1].toLowerCase();
      const path = p.key + '/originals/' + stamp + '-' + i + '-' + slug(base) + '.' + ext;
      const { data, error } = await b.createSignedUploadUrl(path);
      if (error) return json(500, { error: error.message });
      out.push({ path, url: data.signedUrl, token: data.token });
    }
    return json(200, { uploads: out });
  }

  if (body.action === 'attach') {
    const files = Array.isArray(body.files) ? body.files.slice(0, 10) : [];
    const { data: listed } = await b.list(p.key + '/originals', { limit: 1000 });
    const sizes = {};
    (listed || []).forEach(o => { sizes[p.key + '/originals/' + o.name] = (o.metadata && o.metadata.size) || 0; });
    let added = 0;
    for (const f of files) {
      if (!f || typeof f.path !== 'string' || !f.path.startsWith(p.key + '/originals/')) continue;
      if (!(f.path in sizes)) continue; // upload didn't arrive
      if (p.files.some(x => x.path === f.path)) continue;
      p.files.push({ path: f.path, kind: KINDS.includes(f.kind) ? f.kind : 'other', bytes: sizes[f.path], from: (f.kind === 'safe' ? 'blurred copy' : 'original upload') + (f.name ? ': ' + String(f.name).slice(0, 120) : ''), added_at: new Date().toISOString() });
      added++;
    }
    p.updated_at = new Date().toISOString();
    await writePersonFiles(s, p);
    await writeIndex(s, idx);
    return json(200, { added });
  }

  return json(400, { error: 'unknown action' });
}
